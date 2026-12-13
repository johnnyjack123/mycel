import { docRoom, folderRoom, type LinkInfo, type ShareMember, type ShareRole } from '@mycel/shared'
import type { VaultIndex } from '../sync/VaultIndex.js'
import { log } from '../log.js'
import type { Folders } from './Folders.js'
import type { Sharing } from './Sharing.js'

/** A note or folder shared with someone: this account's own, or someone else's shared into this vault. */
export interface SharedItem {
  kind: 'note' | 'folder'
  /** The docId of a note, the folderId of a folder. */
  id: string
  path: string
  /** Whose it is when it is someone else's; null for this account's own. */
  owner: string | null
  /** What this account may do with someone else's; null for its own. */
  role: ShareRole | null
}

/** Who has one of this account's own shares, as the server lists them. */
export interface ShareAccess {
  members: ShareMember[]
  links: LinkInfo[]
}

function byPath(a: SharedItem, b: SharedItem): number {
  return a.path.localeCompare(b.path, undefined, { sensitivity: 'base', numeric: true })
}

/**
 * Everything of this vault that is shared, from the vault index alone: what this account shares, then what others
 * share with it, folders and notes each by path. A note in a shared folder is the folder's and not listed of its own -
 * its people are the folder's (1.0.18).
 */
export function sharedItems(index: VaultIndex): { mine: SharedItem[]; theirs: SharedItem[] } {
  const mine: SharedItem[] = []
  const theirs: SharedItem[] = []
  for (const { folderId, folder } of index.liveFolders()) {
    const item: SharedItem = { kind: 'folder', id: folderId, path: folder.path, owner: folder.owner ?? null, role: folder.owner ? (folder.role ?? 'read') : null }
    ;(folder.owner ? theirs : mine).push(item)
  }
  for (const { docId, entry } of index.live()) {
    if (entry.folder) continue
    if (entry.owner) theirs.push({ kind: 'note', id: docId, path: entry.path, owner: entry.owner, role: entry.role ?? 'read' })
    else if (entry.shared) mine.push({ kind: 'note', id: docId, path: entry.path, owner: null, role: null })
  }
  const order = (items: SharedItem[]): SharedItem[] => [...items.filter((item) => item.kind === 'folder').sort(byPath), ...items.filter((item) => item.kind === 'note').sort(byPath)]
  return { mine: order(mine), theirs: order(theirs) }
}

/** Who has one of this account's own shares, as the server lists them - people, and links where the server has any. */
export async function accessOf(item: SharedItem, sharing: Sharing, folders: Folders | null): Promise<ShareAccess> {
  if (item.kind === 'folder' && !folders) throw new Error('Mycel is not connected yet.')
  const members = item.kind === 'note' ? (await sharing.members(item.id)).members : ((await folders?.members(item.id))?.members ?? [])
  let links: LinkInfo[] = []
  try {
    if (await sharing.linkBase()) links = (await sharing.linksOf(item.kind === 'note' ? docRoom(item.id) : folderRoom(item.id))).listed
  } catch (error) {
    log.warn(`${item.path}: listing its links failed`, error)
  }
  return { members, links }
}

function day(time: number): string {
  return new Date(time).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

/** "Anna can edit, Ben can read. A link to read, ends 5 Jan 2027." - who has one of this account's shares. */
export function describeAccess(access: ShareAccess, nameOf: (account: string) => string, now = Date.now()): string {
  const parts: string[] = []
  if (access.members.length > 0) {
    const people = [...access.members]
      .map((member) => ({ name: nameOf(member.account), role: member.role }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
      .map((member) => `${member.name} can ${member.role === 'write' ? 'edit' : 'read'}`)
    parts.push(`${people.join(', ')}.`)
  }
  if (access.links.length > 0) {
    const links = [...access.links]
      .sort((a, b) => b.made - a.made)
      .map((link) => {
        const end = link.expires === null ? 'never ends' : link.expires <= now ? `ended ${day(link.expires)}` : `ends ${day(link.expires)}`
        return `to ${link.role === 'write' ? 'edit' : 'read'}, ${end}`
      })
    parts.push(links.length === 1 ? `A link ${links[0]}.` : `${links.length} links: ${links.join('; ')}.`)
  }
  return parts.length > 0 ? parts.join(' ') : 'Nobody else has it any more.'
}

/** "Anna's - you can edit." - someone else's share in this vault. */
export function describeSharedWithMe(item: SharedItem, nameOf: (account: string) => string): string {
  const owner = item.owner ? nameOf(item.owner) : 'Someone'
  return `${owner}'s - you can ${item.role === 'write' ? 'edit' : 'only read'}.`
}
