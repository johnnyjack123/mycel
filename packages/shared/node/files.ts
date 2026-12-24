import { chmod, open, statfs, type FileHandle } from 'node:fs/promises' // fsguard: allow(the four calls the guard has no operation for, each checked by it first)
import { dirname, join, resolve } from 'node:path'
import { setTimeout } from 'node:timers'
import { FsGuardError, Guard, type DirEntry, type Metadata, type OpenMode, type PermsInput } from 'fsguard'

// Every file the two servers touch, through one guard (fsguard): it refuses whatever lies outside the folders opened
// here, or is reached through a link leading out of them, and lets each folder be used only the way it was opened for.
// A path built wrong - from an id, a name in a vault, a setting left empty - then fails instead of reading, writing or
// deleting somewhere else on the machine.
//
// What the guard does not do by itself is done here, once: a file replaced while it is read (`steady`), a folder synced
// to the disk, a private file, a folder removed without holding the process up.

export type { FileHandle }

/** Reading, writing, replacing and deleting: what a folder of a server's own needs. */
export const OWN_FOLDER: PermsInput = ['read', 'create', 'modify', 'delete', 'rename']

/** Never the servers' to touch, wherever they lie: a repository, settings with secrets, private keys. */
export const NEVER = ['.git', '.env', '*.key', '*.pem']

const guard = new Guard()
/** The folders opened, by the path they were named by: the guard's name for each, and where it really lies. */
const roots = new Map<string, { name: string; path: string }>()

/**
 * The path the guard knows a folder by. A data folder may itself be a link, to another disk say; what lies below it is
 * found through it, but the link's own path is a place outside - so an opened folder is named by where it lies.
 */
function placeOf(path: string): string {
  return roots.get(resolve(path))?.path ?? path
}

/**
 * Opens a folder, made if it is missing, for what `perms` say. Opened again it is looked at anew: the guard knows a
 * folder by its identity on the disk, and one deleted and made again is another one.
 */
export function openFolder(path: string, perms: PermsInput, deny: readonly string[] = []): void {
  const at = resolve(path)
  const known = roots.get(at)
  if (known !== undefined) {
    guard.removeRoot(known.name)
    roots.delete(at)
  }
  const name = guard.addRoot(at, perms, { create: perms !== 'read-only', deny })
  roots.set(at, { name, path: guard.listRoots().find((root) => root.name === name)?.path ?? at })
}

/** Reads one text file outside the folders opened, by the folder it lies in, which is closed again at once. */
export function readTextBeside(folder: string, name: string): string | null {
  const root = guard.addRoot(folder, 'read-only', { name: `once:${name}` })
  try {
    return guard.readTextSync(guard.join(root, name))
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  } finally {
    guard.removeRoot(root)
  }
}

/** Whether an operation failed because there is no such file or folder - never for one the guard refused. */
export function isMissing(error: unknown): boolean {
  return error instanceof FsGuardError && error.code === 'not-found'
}

/** Whether something is in the way: made meanwhile by someone else, or there before. */
export function isTaken(error: unknown): boolean {
  return error instanceof FsGuardError && error.code === 'already-exists'
}

/** How long a file may be in someone else's hands before that is an error. */
const STEADY_MS = 2_000

/**
 * The guard refuses a file that is no longer the one it checked a moment before - and here files are replaced whole all
 * the time: the command line reads the accounts the server is just writing. And Windows refuses one another process has
 * open. Both pass: the operation is made again, which every one given here can be, failing before it changed anything.
 */
function passes(error: unknown): boolean {
  if (!(error instanceof FsGuardError)) return false
  if (error.code === 'race-detected') return true
  return process.platform === 'win32' && error.code === 'io-error' && (error.errno === 'EPERM' || error.errno === 'EACCES' || error.errno === 'EBUSY')
}

async function steady<T>(work: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + STEADY_MS
  for (;;) {
    try {
      return await work()
    } catch (error) {
      if (!passes(error) || Date.now() > deadline) throw error
      await new Promise((again) => setTimeout(again, 5 + Math.random() * 20))
    }
  }
}

export function readBytes(path: string): Promise<Buffer> {
  return steady(() => guard.read(path))
}

export async function readText(path: string): Promise<string> {
  return (await readBytes(path)).toString('utf8')
}

/** A file's content, or null when there is none of that name. */
export async function readIfThere(path: string): Promise<Buffer | null> {
  try {
    return await readBytes(path)
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
}

/** A JSON file's value, or null when there is none; one that does not parse throws. */
export async function readJsonIfThere<T>(path: string): Promise<T | null> {
  const raw = await readIfThere(path)
  return raw === null ? null : (JSON.parse(raw.toString('utf8')) as T)
}

/** What lies in a folder, sorted by name; none when there is no such folder. */
export async function entriesOf(dir: string): Promise<DirEntry[]> {
  try {
    const found = await steady(() => guard.listDir(placeOf(dir)))
    return found.map((entry) => ({ ...entry, path: join(dir, entry.name) }))
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
}

export async function namesIn(dir: string): Promise<string[]> {
  return (await entriesOf(dir)).map((entry) => entry.name)
}

export function exists(path: string): Promise<boolean> {
  return guard.exists(placeOf(path))
}

/** An entry's kind, size and time, in whole milliseconds; null when there is none. A link is not followed. */
export async function lookAt(path: string): Promise<Metadata | null> {
  try {
    return await guard.metadata(placeOf(path))
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
}

export interface FileState {
  size: number
  /** With its fractions of a millisecond, which `lookAt` drops: what tells two writes apart. */
  mtimeMs: number
  ino: number
}

/** What tells whether a file changed; null when there is none. */
export async function stateOf(path: string): Promise<FileState | null> {
  let handle: FileHandle
  try {
    handle = await openFile(path)
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
  try {
    const { size, mtimeMs, ino } = await handle.stat()
    return { size, mtimeMs, ino }
  } finally {
    await handle.close()
  }
}

/** `r` reads, `x` makes a file that must not be there, `a` appends, `r+` changes one that is, `w` writes from the start. */
export function openFile(path: string, mode: OpenMode = 'r'): Promise<FileHandle> {
  return steady(() => guard.open(path, mode))
}

/** Reads a file in pieces, for hashing one too large to hold. */
export async function* piecesOf(path: string): AsyncGenerator<Buffer> {
  const handle = await openFile(path)
  try {
    for await (const piece of handle.createReadStream({ autoClose: false })) yield piece as Buffer
  } finally {
    await handle.close()
  }
}

/** Moves a file or folder over what is there, or to a name that is free. */
export function replace(from: string, to: string): Promise<void> {
  return steady(() => guard.rename(from, to, { overwrite: true }))
}

/** Moves a file or folder to a name nobody has; false when somebody has it. */
export async function moveIfFree(from: string, to: string): Promise<boolean> {
  try {
    await steady(() => guard.rename(from, to))
    return true
  } catch (error) {
    if (isTaken(error)) return false
    throw error
  }
}

/** Deletes a file. Whether there was one. */
export async function removeFile(path: string): Promise<boolean> {
  try {
    await steady(() => guard.deleteFile(path))
    return true
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
}

/** Deletes a folder nothing is in. */
export function removeEmptyFolder(path: string): Promise<void> {
  return steady(() => guard.deleteDir(path))
}

/**
 * More than the guard deletes in one call unasked, on purpose: what goes here is an account, a vault or its cache, whose
 * size is its owner's, and it goes by a record that says so - never by how much there is.
 */
const TREE = { maxFiles: 5_000_000, maxBytes: Number.MAX_SAFE_INTEGER, missingOk: true } as const

/**
 * Deletes a folder with everything in it. The guard walks a folder in one go, nothing else running meanwhile; taken
 * folder by folder from the innermost, a large vault holds no connection up.
 */
export async function removeTree(path: string): Promise<void> {
  if ((await lookAt(path))?.kind === 'dir') {
    for (const entry of await entriesOf(path)) if (entry.kind === 'dir') await removeTree(entry.path)
  }
  await steady(() => guard.deleteTree(path, TREE))
}

/** Makes a folder and whatever above it is missing. The folders made, the topmost first. */
export async function makeFolder(path: string): Promise<string[]> {
  const missing: string[] = []
  for (let at = resolve(path); !(await exists(at)); at = dirname(at)) missing.unshift(at)
  if (missing.length > 0) await steady(() => guard.createDir(path, { parents: true, existOk: true }))
  return missing
}

/** The same for this process's user alone; one that is there keeps the rights it has. */
export async function makePrivateFolder(path: string): Promise<void> {
  for (const made of await makeFolder(path)) {
    guard.check('create_dir', made)
    await chmod(made, 0o700) // fsguard: allow(the guard makes folders without a choice of rights; the path is checked right before)
  }
}

let temps = 0

/** A name beside `path` for what is not finished; nothing reads a name ending so. */
export function tempBeside(path: string): string {
  temps += 1
  return `${path}.${process.pid}.${temps}.tmp`
}

export interface WriteOptions {
  /** On the disk before the file is replaced; the folder is the caller's to sync. */
  sync?: boolean
  /** The file's rights, set while it is still empty. Without them, those of a new file. */
  mode?: number
}

/** Writes a file of another name beside `path` and hands it over; gone again when anything of it failed. */
export async function writeBeside<T>(path: string, data: string | Uint8Array, options: WriteOptions, place: (temp: string) => Promise<T>): Promise<T> {
  const temp = tempBeside(path)
  try {
    const handle = await openFile(temp, 'x')
    try {
      if (options.mode !== undefined) await handle.chmod(options.mode)
      await handle.writeFile(data)
      if (options.sync) await handle.sync()
    } finally {
      await handle.close()
    }
    return await place(temp)
  } catch (error) {
    await removeFile(temp).catch(() => undefined)
    throw error
  }
}

/** Replaces a file whole: whoever reads it has the old content or the new one, never a part of either. */
export function writeWhole(path: string, data: string | Uint8Array, options: WriteOptions = {}): Promise<void> {
  return writeBeside(path, data, options, (temp) => replace(temp, path))
}

/**
 * Makes a file's name in its folder durable: one made or renamed is in its folder only once the folder is synced.
 * Windows cannot open a folder to sync it, and needs nothing of the kind.
 */
export async function syncFolder(dir: string): Promise<void> {
  guard.check('list_dir', placeOf(dir))
  if (process.platform === 'win32') return
  const handle = await open(dir, 'r') // fsguard: allow(a folder opened only to be synced; the guard opens files alone, and swallows a sync that failed)
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

/** How many bytes are free where a folder lies. */
export async function freeBytes(dir: string): Promise<number> {
  guard.check('metadata', placeOf(dir))
  const stats = await statfs(dir) // fsguard: allow(the free space of a disk is no file; the path is checked right before)
  return stats.bavail * stats.bsize
}

/** Throws unless a path may be written into: for one handed to another program - restic -, which the guard cannot watch. */
export function checkHandedOver(path: string): void {
  guard.check('create_dir', placeOf(path))
}

/**
 * Whether this process can write into a folder - opened for `perms`, or a folder `inside` it: a file made in it and
 * removed. Null when it can, else why not. `perms` may leave deleting out: the file made here is the one thing it is
 * granted for.
 */
export async function writableFolder(folder: string, perms: PermsInput, deny: readonly string[] = [], inside = folder): Promise<string | null> {
  const probe = async (): Promise<void> => {
    await makeFolder(inside)
    const file = resolve(inside, `.mycel-probe-${process.pid}`)
    if (!(await guard.exists(file))) await (await openFile(file, 'x')).close()
    const grant = guard.grant(file, ['delete'])
    try {
      await steady(() => guard.deleteFile(file))
    } finally {
      grant.revoke()
    }
  }
  try {
    // Opened anew only when it has to be: something else may be at work in it.
    if (roots.has(resolve(folder)) && (await probe().then(() => true, () => false))) return null
    openFolder(folder, perms, deny)
    await probe()
    return null
  } catch (error) {
    return `cannot write into ${inside}: ${error instanceof Error ? error.message : String(error)}`
  }
}
