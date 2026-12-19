import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, lstat, mkdir, readFile, readdir, rename, rm, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { RESTORE_FOLDER, RESTORE_MANIFEST, SERVER_STATE, isServerBackupPath, type ServerRestoreManifest } from '@mycel/shared'
import { createDurable, syncDir } from './durable.js'
import { print } from './print.js'

// A state of the whole server put back (`docs/SERVERBACKUP.md`): the operator lays the folder the backup server made
// into the data folder as `restore`, and the next start takes it - checked whole first, before anything is moved and
// before anything of the data is read. What the server had is moved aside, never deleted.

const JOURNAL = 'restoring.json'

interface Journal {
  /** The folder what the server had goes to. */
  aside: string
  /** What the restored state has at its top; of the rest the server had, nothing stays. */
  tops: string[]
}

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false
  )

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

async function hashOf(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** Throws unless every file the manifest names is there as it was written. */
async function verify(folder: string, manifest: ServerRestoreManifest): Promise<void> {
  if (manifest.format !== 1 || !Array.isArray(manifest.files)) throw new Error(`${RESTORE_MANIFEST} is of another version`)
  const listed = new Set(manifest.files.map((file) => file.path))
  if (!listed.has('server.json') || !listed.has('accounts.json')) throw new Error(`${RESTORE_MANIFEST} names no server.json and accounts.json`)
  for (const file of manifest.files) {
    if (!isServerBackupPath(file.path)) throw new Error(`${file.path} is no file of a server`)
    const path = join(folder, file.path)
    const found = await lstat(path).catch(() => null)
    if (!found?.isFile()) throw new Error(`${file.path} is missing`)
    if (found.size !== file.size || (await hashOf(path)) !== file.sha256) throw new Error(`${file.path} is not as it was backed up`)
  }
}

/**
 * Puts a state back that lies in the data folder, or carries on where a start before was cut off. Whether one was.
 * Throws when it is not whole: the server then does not start, since devices would go on with the state about to go.
 */
export async function applyRestore(dataDir: string, now = Date.now()): Promise<boolean> {
  const folder = join(dataDir, RESTORE_FOLDER)
  const journalFile = join(dataDir, JOURNAL)
  let journal = await readJson<Journal>(journalFile)
  if (!journal) {
    const inside = await readdir(folder).catch(() => [])
    if (inside.length === 0) return false
    print(`[mycel] ${folder} holds a state to restore; checking it`)
    try {
      const manifest = await readJson<ServerRestoreManifest>(join(folder, RESTORE_MANIFEST))
      if (!manifest) throw new Error(`it has no ${RESTORE_MANIFEST}: take the folder "restore" that "mycel-backup server-restore" made, as it is`)
      await verify(folder, manifest)
    } catch (error) {
      throw new Error(
        `${folder} cannot be restored: ${error instanceof Error ? error.message : String(error)}. Nothing was changed. Copy it again, or take the folder away to start with the data as it is.`
      )
    }
    const tops: string[] = []
    for (const top of SERVER_STATE) if (await exists(join(folder, top))) tops.push(top)
    journal = { aside: `before-restore-${new Date(now).toISOString().slice(0, 19).replace(/[:T]/g, '-')}`, tops }
    await createDurable(journalFile, JSON.stringify(journal, null, 2))
  }

  const aside = join(dataDir, journal.aside)
  await mkdir(aside, { recursive: true })
  for (const top of SERVER_STATE) {
    const place = join(dataDir, top)
    const restored = join(folder, top)
    // Named by the journal and no longer in the folder: it is in its place already.
    if (journal.tops.includes(top) && !(await exists(restored))) continue
    if (await exists(place)) await rename(place, join(aside, top))
    if (journal.tops.includes(top)) await rename(restored, place)
  }
  await syncDir(aside)
  await syncDir(dataDir)
  // The manifest before the journal: a folder that cannot be removed must not be taken for a state to restore again.
  await rm(join(folder, RESTORE_MANIFEST), { force: true })
  await unlink(journalFile)
  await syncDir(dataDir)
  await rm(folder, { recursive: true, force: true }).catch((error: unknown) => console.warn(`[mycel] ${folder} could not be removed; remove it by hand`, error))
  print(`[mycel] the state from the backup is in place; what the server had before lies in ${aside} - delete it once everything is as it should be`)
  return true
}
