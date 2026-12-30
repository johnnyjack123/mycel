import { Notice } from '../notices.js'
import { changedAt, folderRoom, isCanvasPath, isFilePath, portablePathProblem, type AttachmentEntry, type FolderFile, type FolderWrite, type VaultFolder } from '@mycel/shared'
import { deriveFileId, type Bytes } from '@mycel/shared/crypto'
import type { ConnectApi } from '../account/api.js'
import type { SharedBase } from '../sync/AttachmentIndex.js'
import type { AttachmentStore } from '../sync/AttachmentStore.js'
import type { FolderIndex } from '../sync/FolderIndex.js'
import { numbered, renameNames } from '../sync/renames.js'
import { mergeBases, mergedCards, versionStep, versionsHeld } from './sharedVersion.js'
import { log } from '../log.js'

// The files of a shared folder (docs/PHASE7.md, E8): every file inside it
// belongs to it and lies at the same place for everyone. The folder's
// document names each one's current content, in the store of whoever put that
// version there; every vault copies it into its own store and keeps it as a
// file of its own, linked to the folder's (`AttachmentEntry.folder`). The rules
// are the ones files of a shared note follow (`SharedFiles`, invariants 23 and
// 24): a base per file per vault, the version each entry replaced, both kept
// when both sides changed, and readers never publish.

/** What sharing a folder's files takes of the key ring. */
export interface FolderFileKeys {
  readonly accountId: string
  readonly vaultId: string
  blobId(hash: string): Promise<string>
  blobKeyForShare(blobId: string): Promise<string>
  folderIdKey(folderId: string, epoch: number): Promise<Bytes | null>
  fileId(path: string, generation: number): Promise<string>
}

/** What a folder's pass leaves alone for now (`reconcile`). */
export interface FileWaits {
  pending(fileId: string): boolean
  undecided(deletedAt: number, deciding?: boolean): boolean
}

function joinPath(mount: string, rel: string): string {
  return mount ? `${mount}/${rel}` : rel
}

function inside(path: string, mount: string): boolean {
  return path.startsWith(`${mount}/`)
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/** The versions a decision about a canvas weighed, by the first letters of their hashes: no text, and it tells the race. */
function versionsText(here: string, base: SharedBase | undefined, listed: FolderFile, had: boolean): string {
  const short = (hash: string | undefined): string => (hash === undefined ? '-' : hash.slice(0, 8))
  const list = (hashes: string[] | undefined): string => (hashes ?? []).map(short).join(',')
  const agreed = base ? `${short(base.hash)} (prev ${short(base.prev)}, parent ${short(base.parent)}, holds ${list(base.holds)})` : 'none'
  const holds = Array.isArray(listed.holds) ? list(listed.holds.filter((held): held is string => typeof held === 'string')) : ''
  return `here ${short(here)}, agreed ${agreed}, the folder's ${short(listed.hash)} (prev ${short(typeof listed.prev === 'string' ? listed.prev : undefined)}, holds ${holds}), had before: ${had ? 'yes' : 'no'}`
}

/** A base with the write to the folder's document it agrees with, where the document names one. */
function withWrite(base: SharedBase, write: FolderWrite | undefined): SharedBase {
  return write ? { ...base, write } : base
}

/** `photo.png` -> `photo 2.png`. */
export class FolderFiles {
  private readonly publishing = new Map<string, Promise<void>>()

  constructor(
    private readonly attachments: AttachmentStore,
    private readonly api: ConnectApi,
    private readonly keys: FolderFileKeys,
    /** Whether a path holds anything in this vault. `except`: the file's own path, when it is renamed by its case alone. */
    private readonly taken: (path: string, except?: string) => boolean,
    /** Whether a file this vault let go of in a folder it only reads stays away. */
    private readonly declined: (folderId: string, file: string) => boolean,
    /** The folder's epoch as this device has it, for the ids of new files. */
    private readonly folderEpoch: (folderId: string) => number,
    /** Several changes of the vault index as one. */
    private readonly together: (act: () => void) => void
  ) {}

  get ready(): boolean {
    return this.attachments.isReady
  }

  private freePlace(path: string): string {
    if (!this.taken(path)) return path
    let n = 2
    while (this.taken(numbered(path, n))) n += 1
    return numbered(path, n)
  }

  /** The id a new file of the folder gets: the same for everyone in it, from its path in the folder. */
  private async nextFileId(folderId: string, fi: FolderIndex, rel: string): Promise<string> {
    const idKey = await this.keys.folderIdKey(folderId, this.folderEpoch(folderId))
    const derive = (generation: number): Promise<string> =>
      idKey ? deriveFileId(idKey, rel, generation) : this.keys.fileId(`${folderId}/${rel}`, generation)
    let fileId = await derive(0)
    for (let generation = 1; fi.hasFile(fileId); generation += 1) fileId = await derive(generation)
    return fileId
  }

  /**
   * Names this vault's file in the folder: its content stays in this vault's
   * store - the index names only content the server holds (invariant 23) -,
   * attached to the folder's room so everyone in it may read it. One at a
   * time per file: two at once would each take a new id for it.
   */
  async publish(folderId: string, fi: FolderIndex, fileId: string, rel: string, prev?: string, merged?: string): Promise<void> {
    const previous = this.publishing.get(fileId) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(() => this.publishNow(folderId, fi, fileId, rel, prev, merged))
    this.publishing.set(fileId, next)
    try {
      await next
    } finally {
      if (this.publishing.get(fileId) === next) this.publishing.delete(fileId)
    }
  }

  /** `merged`: the version of this vault's a merge took in besides `prev`. */
  private async publishNow(folderId: string, fi: FolderIndex, fileId: string, rel: string, prev?: string, merged?: string): Promise<void> {
    const entry = this.attachments.entryOf(fileId)
    if (!entry || entry.deletedAt) return
    const began = entry.folder?.id === folderId ? this.attachments.folderBase(folderId, entry.folder.file)?.hash : undefined
    const blob = await this.keys.blobId(entry.hash)
    await this.api.attachBlobs(folderRoom(folderId), { attach: [{ account: this.keys.accountId, vault: this.keys.vaultId, blob }] })
    const file = entry.folder?.id === folderId ? entry.folder.file : await this.nextFileId(folderId, fi, rel)
    // Another device of the account changed the file or agreed on another version while this waited: the next pass weighs
    // that. Put in all the same, it went out as made from a version it never saw (audit 12, M1). Not where the folder has
    // it deleted: nobody's version is there to protect, no pass would weigh it otherwise, and it was held back for good,
    // shown as synced (audit 13, L3) - unless what this vault agreed on moved on meanwhile, as in a shared note's files.
    const stands = fi.file(file)
    const live = stands !== undefined && !stands.deletedAt
    const agreed = this.attachments.folderBase(folderId, file)
    const movedOn = entry.folder?.id === folderId && agreed?.hash !== began
    if (this.attachments.entryOf(fileId)?.hash !== entry.hash || movedOn || (live && this.attachments.unseen(fileId, agreed))) {
      log.info(`${entry.path}: changed on another device while it was put into its folder; weighed again`)
      return
    }
    const listed: FolderFile = {
      path: rel,
      account: this.keys.accountId,
      vault: this.keys.vaultId,
      blob,
      key: await this.keys.blobKeyForShare(blob),
      hash: entry.hash,
      size: entry.size,
      updatedAt: Date.now(),
      by: this.keys.accountId
    }
    if (entry.saved) listed.saved = entry.saved
    if (prev) listed.prev = prev
    // What it was made from: the version the folder's replaced, the one merged in, what this vault agreed on and what
    // that held.
    const was = this.attachments.folderBase(folderId, file)
    const holds = versionsHeld(prev, merged, was?.hash, was?.holds).filter((held) => held !== entry.hash)
    if (holds.length > 0) listed.holds = holds
    // The link first: another device of the account that learnt of the file
    // from the folder before its link would take it for new and fetch it twice.
    this.attachments.setFolderLink(fileId, { id: folderId, file })
    fi.setFile(file, listed)
    const base: SharedBase = prev ? { hash: entry.hash, path: rel, prev } : { hash: entry.hash, path: rel }
    if (holds.length > 0) base.holds = holds
    this.attachments.setFolderBase(folderId, file, withWrite(base, fi.fileWrite(file)))
    log.info(`${entry.path}: shares its ${prev ? 'new version' : 'content'} in its folder, ${entry.size} bytes`)
  }

  private readonly refused = new Set<string>()

  /** A file the folder names under a path no vault may hold: left out, and said once. */
  private refusePath(folderId: string, file: string, path: unknown): void {
    const key = `${folderId}:${file}:${String(path)}`
    if (this.refused.has(key)) return
    this.refused.add(key)
    log.error(`a shared folder names a file at ${JSON.stringify(String(path))}: ${portablePathProblem(path) ?? 'not a file'}; left out`)
  }

  /** Every file of this vault's own inside a folder that is not in it yet - when the folder is first shared. */
  async publishAll(folderId: string, fi: FolderIndex, mount: string, stays: (entry: AttachmentEntry) => boolean): Promise<number> {
    if (!this.ready) return 0
    let published = 0
    for (const { fileId } of this.attachments.liveFiles()) {
      // As it is by now: deleted or taken out while the ones before it went in, it does not go along.
      const entry = this.attachments.entryOf(fileId)
      if (!entry || entry.deletedAt || !inside(entry.path, mount) || entry.folder || entry.via || stays(entry)) continue
      await this.publish(folderId, fi, fileId, entry.path.slice(mount.length + 1))
      published += 1
    }
    return published
  }

  /**
   * Brings this vault's files in line with the folder's: new ones come in,
   * renames follow where the file still lies where the folder had it, new
   * versions come in or go out, a delete for everyone is applied as a delete
   * from another device. `waits.pending`: files whose change here is still
   * being weighed - nothing is decided about them; `waits.undecided`: a
   * delete in this vault another device may still be weighing.
   */
  async reconcile(folderId: string, folder: VaultFolder, fi: FolderIndex, waits: FileWaits, members: Set<string> | null): Promise<void> {
    if (!this.ready) return
    const mount = folder.path
    const write = !folder.owner || folder.role === 'write'
    const room = folderRoom(folderId)
    const all = fi.allFiles()
    const step = async (which: typeof all): Promise<void> => {
      for (const { fileId: file, entry: listed } of which) {
        try {
          await this.reconcileOne(folderId, folder, fi, file, listed, { mount, write, room, waits })
        } catch (error) {
          log.warn(`${joinPath(mount, listed.path)}: following the folder's file failed`, error)
        }
      }
    }
    await step(all.filter(({ entry }) => entry.deletedAt))
    const live = all.filter(({ entry }) => !entry.deletedAt)
    this.followNames(folderId, fi, mount, waits, live)
    await step(live)
    if (!folder.owner && members) await this.adoptLeftovers(folderId, fi, members)
  }

  /** The files that go by another name in the folder by now, as its notes (`Folders.followNames`). */
  private followNames(folderId: string, fi: FolderIndex, mount: string, waits: FileWaits, live: Array<{ fileId: string; entry: FolderFile }>): void {
    const waiting = live.flatMap(({ fileId: file, entry: listed }) => {
      const local = this.attachments.linked(folderId, file)
      const base = this.attachments.folderBase(folderId, file)
      if (!local || local.entry.deletedAt || listed.leftAt || !base || base.path === listed.path || waits.pending(local.fileId)) return []
      if (!isFilePath(listed.path) || portablePathProblem(listed.path) !== null || (base.write && !fi.holds(base.write))) return []
      if (this.declined(folderId, file) || local.entry.path !== joinPath(mount, base.path)) return []
      const said = Math.max(listed.updatedAt, changedAt(local.entry.updatedAt, base.followed))
      const follow = (): void => {
        this.attachments.renameFromFolder(local.fileId, joinPath(mount, listed.path))
        const at = this.attachments.entryOf(local.fileId)?.updatedAt
        this.attachments.setFolderBase(folderId, file, { ...base, path: listed.path, ...(at === undefined ? {} : { followed: { at, said } }) })
      }
      return [{ from: local.entry.path, to: joinPath(mount, listed.path), follow }]
    })
    renameNames(waiting, this.taken, this.together)
  }

  private async reconcileOne(
    folderId: string,
    folder: VaultFolder,
    fi: FolderIndex,
    file: string,
    listed: FolderFile,
    context: { mount: string; write: boolean; room: string; waits: FileWaits }
  ): Promise<void> {
    const { mount, write, room, waits } = context
    // Written by anyone who may write in the folder: a path that climbs out of
    // it or names something hidden would put their file anywhere here.
    if (!isFilePath(listed.path) || portablePathProblem(listed.path) !== null) {
      this.refusePath(folderId, file, listed.path)
      return
    }
    const local = this.attachments.linked(folderId, file)
    if (local && waits.pending(local.fileId)) return
    const base = this.attachments.folderBase(folderId, file)
    // The base comes with the vault index, apart from the folder's document:
    // another device of this account renamed the file or put in a version, and
    // its frame for the folder is still on its way here. Taken for the folder's
    // word, the older document moved the file back on every device of the account.
    if (base?.write && !fi.holds(base.write)) return
    if (listed.leftAt) {
      // Taken out of the folder by its owner: what this vault has stays its own.
      if (local) this.attachments.setFolderLink(local.fileId, null)
      this.attachments.setFolderBase(folderId, file, null)
      return
    }
    if (listed.deletedAt) {
      if (!local || local.entry.deletedAt) return
      const changedHere = base !== undefined && local.entry.hash !== base.hash
      // Changed or brought back from the trash here after the delete - on
      // another device of the account, whose index may arrive before the
      // folder's document does: it stays, for everyone from someone who may
      // write, as this vault's own otherwise.
      const since = changedAt(local.entry.updatedAt, base?.followed) > listed.deletedAt
      if (since && write) {
        if (changedHere) await this.publish(folderId, fi, local.fileId, base?.path ?? listed.path, listed.hash)
        else fi.reviveFile(file, base?.path ?? listed.path, this.keys.accountId)
        return
      }
      if (since || changedHere) {
        this.attachments.setFolderLink(local.fileId, null)
        this.attachments.setFolderBase(folderId, file, null)
        return
      }
      this.attachments.deleteFromFolder(local.fileId)
      return
    }
    if (this.declined(folderId, file)) return
    // With the version the folder's replaced, as its writer said - what a canvas both changed is merged against -, and
    // when it is this vault's own, the version it replaced in turn, which a write lost later brings back (1.1.6).
    // `into`: this vault's version that came of merging the folder's into it.
    // What this vault only did as the folder says: `following` names its file once it did (`Followed`).
    const said = local && !local.entry.deletedAt ? Math.max(listed.updatedAt, changedAt(local.entry.updatedAt, base?.followed)) : listed.updatedAt
    const did = (fileId: string): Pick<SharedBase, 'followed'> => {
      const at = this.attachments.entryOf(fileId)?.updatedAt
      return at === undefined ? {} : { followed: { at, said } }
    }
    // Another file of the folder has its place here: it follows once that one went (`followNames`).
    const place = joinPath(mount, listed.path)
    const isHeld = local?.entry.path !== place && this.attachments.fileAt(place)?.entry.folder?.id === folderId
    const rel = base !== undefined && local?.entry.path === joinPath(mount, base.path) && isHeld ? base.path : listed.path
    const agreed = (into?: string, following?: string): SharedBase => {
      const current = this.attachments.folderBase(folderId, file)
      const again = current?.hash === listed.hash
      const agreed: SharedBase = { hash: listed.hash, path: rel }
      if (again && current.prev !== undefined) agreed.prev = current.prev
      if (typeof listed.prev === 'string') agreed.parent = listed.prev
      const merged = into ?? (again ? current.into : undefined)
      if (merged !== undefined) agreed.into = merged
      const holds = versionsHeld(listed.prev, listed.holds, again ? current.holds : undefined).filter((held) => held !== listed.hash)
      if (holds.length > 0) agreed.holds = holds
      if (following !== undefined) Object.assign(agreed, did(following))
      else if (current?.followed) agreed.followed = current.followed
      return withWrite(agreed, fi.fileWrite(file))
    }
    if (!local) {
      const there = this.attachments.fileAt(joinPath(mount, listed.path))
      if (there && !there.entry.folder && there.entry.hash === listed.hash) {
        // This vault's own file, put into the folder on another of its devices
        // whose link is still on its way: the same file, not a second one.
        this.attachments.setFolderLink(there.fileId, { id: folderId, file })
        this.attachments.setFolderBase(folderId, file, agreed())
        return
      }
      const path = this.freePlace(joinPath(mount, listed.path))
      const fileId = await this.attachments.deliverFromFolder(path, listed, room, { id: folderId, file })
      if (fileId) this.attachments.setFolderBase(folderId, file, agreed(undefined, fileId))
      return
    }
    if (local.entry.deletedAt) {
      // Brought back in the folder - or a delete here never decided on. Its
      // own place, which its file may still hold, unless another took it.
      if (waits.undecided(local.entry.deletedAt, local.entry.deciding)) return
      const own = local.entry.path === place && this.attachments.fileAt(place) === null
      this.attachments.reviveFromFolder(local.fileId, own ? place : this.freePlace(place))
      if (base) this.attachments.setFolderBase(folderId, file, { ...base, ...did(local.fileId) })
      return
    }
    const now = this.attachments.entryOf(local.fileId) as AttachmentEntry
    const agree = (into?: string): void => this.attachments.setFolderBase(folderId, file, agreed(into))
    const had = this.attachments.hadBefore(local.fileId, listed.hash) || (base?.holds ?? []).includes(listed.hash)
    const unseen = this.attachments.unseen(local.fileId, base)
    const next = versionStep(now.hash, base, listed, had, unseen !== null)
    if (isCanvasPath(now.path) && base?.hash !== listed.hash && (next.step === 'agree' || next.step === 'adopt' || next.step === 'wait')) {
      log.info(`${now.path}: ${next.step} ${write ? 'by a writer' : 'by a reader'} - ${versionsText(now.hash, base, listed, had)}`)
    }
    switch (next.step) {
      case 'agree':
        agree()
        return
      case 'wait':
        // The folder's document holds this vault's write (checked above) and names the version it replaced all the
        // same: lost to a set made at the same moment, and put in again (1.1.6).
        if (base?.write && write) await this.publish(folderId, fi, local.fileId, listed.path, listed.hash)
        return
      case 'adopt':
        // Changed here after all, while this waited for the file: the next pass weighs that.
        if (!(await this.attachments.adopt(local.fileId, listed, room))) return
        this.attachments.setFolderBase(folderId, file, agreed(undefined, local.fileId))
        return
      case 'publish':
        // A reader's change stays here; the next version meets it as a conflict.
        if (write) await this.publish(folderId, fi, local.fileId, listed.path, next.prev)
        return
      case 'keep-both':
      case 'unrelated': {
        // A canvas is merged where it is known what both were made from (1.1.6): this vault then agrees on the
        // folder's version, which the merge knew, and someone who may write puts the merge into the folder in its
        // place. A reader's merge stays here, as a reader's change does.
        const from = mergeBases(base, listed, had, unseen ?? undefined)
        if (from.length === 0 && isCanvasPath(now.path)) log.info(`${now.path}: changed here and in its folder, and no version both were made from is known`)
        const merged = from.length > 0 && isCanvasPath(now.path) ? await this.attachments.mergeShared(local.fileId, listed, room, from) : null
        if (merged?.kind === 'moved') return
        if (merged?.kind === 'merged') {
          log.info(`${now.path}: merged ${write ? 'by a writer' : 'by a reader'} - ${versionsText(now.hash, base, listed, had)}`)
          agree(merged.hash)
          if (write && merged.hash !== listed.hash) await this.publish(folderId, fi, local.fileId, listed.path, listed.hash, now.hash)
          if (merged.conflicts > 0) {
            new Notice(`${listed.path} was changed here and in the shared folder ${baseName(mount)}, and the changes are merged. ${mergedCards(merged.conflicts)}`, 12_000)
          }
          return
        }
        if (isCanvasPath(now.path)) log.info(`${now.path}: kept twice ${write ? 'by a writer' : 'by a reader'} - ${versionsText(now.hash, base, listed, had)}`)
        if (await this.keepAside(local.fileId, listed, room, mount)) agree()
      }
    }
  }

  /**
   * Both kept: the copy is a file new here, and goes into the folder as one
   * (`Folders.createdFile`) when this account may write. False when the file changed on another device meanwhile.
   */
  private async keepAside(fileId: string, listed: FolderFile, room: string, mount: string): Promise<boolean> {
    const { moved, path } = await this.attachments.keepAsideAndAdopt(fileId, listed, room)
    if (path !== null) {
      new Notice(
        `${listed.path} was changed here and in the shared folder ${baseName(mount)}. Both are kept: this vault's version is ${baseName(path)}.`,
        12_000
      )
    }
    return !moved
  }

  /**
   * Content in the store of someone no longer in the folder: the owner names
   * its own copy instead - every vault copies what comes in into its own store,
   * so the owner has it - and the server may let go of theirs.
   */
  private async adoptLeftovers(folderId: string, fi: FolderIndex, members: Set<string>): Promise<void> {
    for (const { fileId: file, entry: listed } of fi.allFiles()) {
      if (listed.deletedAt || listed.leftAt || listed.account === this.keys.accountId || members.has(listed.account)) continue
      const local = this.attachments.linked(folderId, file)
      if (!local || local.entry.deletedAt || local.entry.hash !== listed.hash) continue
      const blob = await this.keys.blobId(listed.hash)
      await this.api.attachBlobs(folderRoom(folderId), { attach: [{ account: this.keys.accountId, vault: this.keys.vaultId, blob }] })
      fi.setFile(file, { ...listed, account: this.keys.accountId, vault: this.keys.vaultId, blob, key: await this.keys.blobKeyForShare(blob) })
      log.info(`${local.entry.path}: its content now lies in the folder owner's store`)
    }
  }

  /** A file renamed inside its folder by someone who may write: the folder's path for it follows. */
  renamedWithin(folderId: string, fi: FolderIndex, fileId: string, rel: string): void {
    const link = this.attachments.entryOf(fileId)?.folder
    if (!link || link.id !== folderId) return
    fi.renameFile(link.file, rel, this.keys.accountId)
    const base = this.attachments.folderBase(folderId, link.file)
    if (base) this.attachments.setFolderBase(folderId, link.file, withWrite({ ...base, path: rel }, fi.fileWrite(link.file)))
  }

  /** The owner took a file out of the folder: everyone keeps what they have. */
  movedOut(folderId: string, fi: FolderIndex, fileId: string): void {
    const link = this.attachments.entryOf(fileId)?.folder
    if (!link || link.id !== folderId) return
    fi.markFileLeft(link.file, this.keys.accountId)
    this.attachments.setFolderLink(fileId, null)
    this.attachments.setFolderBase(folderId, link.file, null)
  }

  /** Deleted here by someone who may write: deleted for everyone. Returns the folder's id for it. */
  deleted(folderId: string, fi: FolderIndex, fileId: string): string | null {
    const link = this.attachments.entryOf(fileId)?.folder
    if (!link || link.id !== folderId) return null
    fi.markFileDeleted(link.file, this.keys.accountId)
    return link.file
  }
}
