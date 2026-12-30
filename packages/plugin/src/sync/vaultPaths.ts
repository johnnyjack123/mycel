import { TFolder, type TAbstractFile, type Vault } from 'obsidian'
import { pathKey } from '@mycel/shared'

// A name's key, kept while the file keeps its name: a first sync asks for every note it creates, and a folder of
// thousands asked anew for every name in it took seconds.
const keys = new WeakMap<TAbstractFile, { name: string; key: string }>()

function keyOf(file: TAbstractFile): string {
  const known = keys.get(file)
  if (known && known.name === file.name) return known.key
  const key = pathKey(file.name)
  keys.set(file, { name: file.name, key })
  return key
}

/**
 * What lies at `path` in the vault - or at a path Windows, macOS and most phones take for the same one: `plan.md`
 * where `Plan.md` lies, `notes/plan.md` in `Notes/`, the same letters composed otherwise (audit 2, L10). Obsidian
 * looks a path up by its letters, so every "is it free" took such a name for free. `except` is the one file that
 * may hold it - a file being renamed by its case alone.
 */
export function vaultFind(vault: Vault, path: string, except?: string): TAbstractFile | null {
  const exact = vault.getAbstractFileByPath(path)
  if (exact) return exact.path === except ? null : exact
  // A test's stand-in for Obsidian may have no root to walk from: the letters are all it can tell then.
  let here: TAbstractFile | null = typeof vault.getRoot === 'function' ? vault.getRoot() : null
  const segments = path.split('/')
  for (let n = 0; n < segments.length; n += 1) {
    if (!(here instanceof TFolder)) return null
    const key = pathKey(segments[n])
    const last = n === segments.length - 1
    here = here.children.find((child) => keyOf(child) === key && !(last && child.path === except)) ?? null
  }
  return here
}

/** Whether `path` is taken in the vault, by its letters or as a case-insensitive device sees it. */
export function vaultHolds(vault: Vault, path: string, except?: string): boolean {
  return vaultFind(vault, path, except) !== null
}

/**
 * What a folder is called elsewhere, told by what lies in it: of each pair the first path is below `folder`, the second
 * is the same note's or file's on the other side, and the folder is as many steps up from both. What most of them say,
 * `folder` itself when as many say that; undefined when none is in it. A guess, good enough to name what is shown or
 * locked - never to say where a shared folder is: private notes went out by that (audit 15, M2, M3).
 */
function folderElsewhere(folder: string, pairs: Iterable<readonly [string, string]>): string | undefined {
  const names = new Map<string, number>()
  for (const [path, other] of pairs) {
    if (!path.startsWith(`${folder}/`)) continue
    const steps = path.slice(folder.length + 1).split('/').length
    const name = other.split('/').slice(0, -steps).join('/')
    if (name) names.set(name, (names.get(name) ?? 0) + 1)
  }
  let best: { path: string; count: number } | undefined
  for (const [path, count] of names) if (!best || count > best.count || (count === best.count && path === folder)) best = { path, count }
  return best?.path
}

/** The notes and files of the vault by the index, and where each lies on this device - elsewhere when this one could not give it its name. */
export interface Placed {
  notes: Array<{ docId: string; entry: { path: string; deletedAt?: number } }>
  files: Array<{ fileId: string; entry: { path: string; deletedAt?: number } }>
  placeOf: (id: string) => string | undefined
}

type Scope = { kind: 'vault' } | { kind: 'folder'; path: string } | { kind: 'note'; path: string }

function scopeBy<T extends Scope>(scope: T, pairs: Array<readonly [string, string]>): T {
  if (scope.kind === 'vault') return scope
  const path = scope.kind === 'note' ? pairs.find(([from]) => from === scope.path)?.[1] : folderElsewhere(scope.path, pairs)
  return path === undefined ? scope : { ...scope, path }
}

function placedPairs({ notes, files, placeOf }: Placed): Array<readonly [string, string]> {
  return [...notes.map(({ docId, entry }) => ({ id: docId, entry })), ...files.map(({ fileId, entry }) => ({ id: fileId, entry }))].flatMap(({ id, entry }) =>
    entry.deletedAt ? [] : [[entry.path, placeOf(id) ?? entry.path] as const]
  )
}

/** A note or folder of this device by the name the account's devices know it by: a record and a lock are read on all of them. */
export function scopeInIndex<T extends Scope>(scope: T, placed: Placed): T {
  return scopeBy(scope, placedPairs(placed).map(([path, here]) => [here, path] as const))
}

/** A note or folder named by the account's devices, where it lies on this one. */
export function scopeHere<T extends Scope>(scope: T, placed: Placed): T {
  return scopeBy(scope, placedPairs(placed))
}
