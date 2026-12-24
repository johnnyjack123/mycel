import { dirname, join } from 'node:path'
import { setTimeout, setInterval, clearInterval } from 'node:timers'
import { NEVER, OWN_FOLDER, isTaken, lookAt, makeFolder, moveIfFree, openFile, openFolder, removeFile, syncFolder as syncDir, writeBeside, writeWhole } from '@mycel/shared/files'
import { print } from './print.js'

export { syncDir }

/** The data folder, the server's own whole - all the server and its command line ever write into. */
export function openDataFolder(dataDir: string): void {
  openFolder(dataDir, OWN_FOLDER, NEVER)
}

// Writes that survive a power cut. A write the server answered for - a frame it
// acknowledged, an account it registered - is on the disk, not in the
// operating system's cache: a Pi's SD card keeps a write in that cache for
// seconds, and an acknowledged frame lost there was already dropped from the
// device's outbox.

/** Creates a folder and whatever above it is missing, each one's name made durable in its parent. */
export async function ensureDir(dir: string): Promise<void> {
  for (const made of await makeFolder(dir)) await syncDir(dirname(made))
}

/**
 * Replaces a file whole: the new content synced under another name, then
 * renamed over the old one, then the folder synced. A crash leaves the old
 * file or the new one, never a part of either.
 */
export async function writeDurable(path: string, data: string | Uint8Array): Promise<void> {
  await writeWhole(path, data, { sync: true })
  await syncDir(dirname(path))
}

/**
 * Creates a file that must not exist yet, whole or not at all - `server.json`,
 * which every account's salt depends on: written in place, a crash left a file
 * that never parsed again. False when it existed.
 */
export async function createDurable(path: string, data: string | Uint8Array, mode?: number): Promise<boolean> {
  const made = await writeBeside(path, data, { sync: true, mode }, async (temp) => {
    if (await moveIfFree(temp, path)) return true
    await removeFile(temp)
    return false
  })
  if (made) await syncDir(dirname(path))
  return made
}

/** Appends to a file and returns once it is on the disk. `created`: the file is new, so its folder is synced too. */
export async function appendDurable(path: string, data: Uint8Array, created: boolean): Promise<void> {
  const handle = await openFile(path, 'a')
  try {
    await handle.appendFile(data)
    await handle.datasync()
  } finally {
    await handle.close()
  }
  if (created) await syncDir(dirname(path))
}

/** Cuts a file back to `length` bytes, durably. */
export async function truncateDurable(path: string, length: number): Promise<void> {
  const handle = await openFile(path, 'r+')
  try {
    await handle.truncate(length)
    await handle.sync()
  } finally {
    await handle.close()
  }
}

export interface FileLockOptions {
  /** A lock untouched for this long belongs to a holder that crashed. */
  staleMs?: number
  /** How long to wait for another holder before giving up. */
  waitMs?: number
}

const LOCK_STALE_MS = 30_000
const LOCK_WAIT_MS = 10_000
const LOCK_POLL_MS = 25

/** Makes the file only if there is none; false while one is there - or, on Windows, still being deleted. */
async function createExclusive(path: string): Promise<boolean> {
  try {
    // One that appears between the guard's look and its making is looked at again, and is then there.
    const handle = await openFile(path, 'x')
    try {
      await handle.writeFile(`${process.pid} ${new Date().toISOString()}\n`)
    } finally {
      await handle.close()
    }
    return true
  } catch (error) {
    if (isTaken(error)) return false
    throw error
  }
}

async function ageOf(path: string): Promise<number | null> {
  const found = await lookAt(path)
  return found ? Date.now() - found.modified.getTime() : null
}

/** Sets a lock's time to now: its holder is still there. */
async function touch(path: string): Promise<void> {
  const handle = await openFile(path, 'r+')
  try {
    const now = new Date()
    await handle.utimes(now, now)
  } finally {
    await handle.close()
  }
}

/**
 * Takes the lock file, or says how long the one there was untouched (null:
 * none to be seen - try again at once). One older than `staleMs` is a crashed
 * holder's, and is removed by one process alone: under a takeover lock of its
 * own, checked again there. Removed by whoever found it stale, two processes
 * finding it at once each removed it - the later one the fresh lock the first
 * had just made - and both held it.
 */
async function tryLock(path: string, staleMs: number, stopped: string): Promise<{ taken: true } | { taken: false; age: number | null }> {
  if (await createExclusive(path)) return { taken: true }
  const age = await ageOf(path)
  if (age === null || age <= staleMs) return { taken: false, age }
  const takeover = `${path}.takeover`
  if (!(await createExclusive(takeover))) {
    // A process that crashed while taking over; nothing takes as long.
    const left = await ageOf(takeover)
    if (left !== null && left > staleMs) await removeFile(takeover).catch(() => undefined)
    return { taken: false, age }
  }
  try {
    const again = await ageOf(path)
    if (again !== null && again > staleMs) {
      console.warn(`[mycel] ${path} was left by ${stopped}; taken over`)
      await removeFile(path).catch(() => undefined)
    }
  } finally {
    await removeFile(takeover).catch(() => undefined)
  }
  return (await createExclusive(path)) ? { taken: true } : { taken: false, age: null }
}

/**
 * Runs `task` holding a lock file shared by every process on this data folder -
 * the server and the admin CLI both change `accounts.json`; each read it,
 * changed it and wrote it back, and one change could undo the other's. Taken by
 * creating the file exclusively; one older than `staleMs` is a crashed
 * holder's and is taken over. By age, not by process id: in a container the
 * id after a restart is the same small number.
 */
export async function withFileLock<T>(path: string, task: () => Promise<T>, options: FileLockOptions = {}): Promise<T> {
  const staleMs = options.staleMs ?? LOCK_STALE_MS
  const deadline = Date.now() + (options.waitMs ?? LOCK_WAIT_MS)
  for (;;) {
    if ((await tryLock(path, staleMs, 'a process that stopped')).taken) break
    if (Date.now() > deadline) throw new Error(`${path} is held by another process`)
    await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS))
  }
  try {
    return await task()
  } finally {
    await removeFile(path).catch(() => undefined)
  }
}

const SERVER_LOCK_BEAT_MS = 10_000
const SERVER_LOCK_STALE_MS = 30_000

export interface ServerLock {
  release(): Promise<void>
}

/**
 * The one server on a data folder: `server.lock`, kept fresh every ten
 * seconds. Two servers on one folder would each write rooms the other holds
 * in memory. A lock nobody kept fresh for half a minute was left by a server
 * that stopped without letting go - a container killed and started again -
 * and is waited out and taken over; one kept fresh means another server runs,
 * and this one does not start.
 */
export async function takeServerLock(dataDir: string, beatMs = SERVER_LOCK_BEAT_MS, staleMs = SERVER_LOCK_STALE_MS): Promise<ServerLock> {
  const path = join(dataDir, 'server.lock')
  const deadline = Date.now() + staleMs + beatMs
  for (;;) {
    const tried = await tryLock(path, staleMs, 'a server that stopped')
    if (tried.taken) break
    if (Date.now() > deadline) {
      throw new Error(`another server runs on ${dataDir} (${path} is kept fresh); stop it first`)
    }
    if (tried.age !== null) print(`[mycel] ${path} exists; waiting to see whether its server still runs`)
    await new Promise((resolve) => setTimeout(resolve, Math.min(1_000, staleMs)))
  }
  const beat = setInterval(() => {
    void touch(path).catch((error: unknown) => console.error(`[mycel] keeping ${path} fresh failed`, error))
  }, beatMs)
  beat.unref()
  return {
    async release() {
      clearInterval(beat)
      await removeFile(path).catch(() => undefined)
    }
  }
}
