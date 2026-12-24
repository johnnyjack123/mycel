// What both servers do with files goes through one layer over fsguard (`shared/node/files.ts`). This proves what it is
// there for: nothing outside the folders opened is read, written or deleted, each folder only the way it was opened
// for - and that what the layer adds holds: a file replaced while it is read, a tree larger than the guard's limit.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  NEVER,
  OWN_FOLDER,
  checkHandedOver,
  entriesOf,
  lookAt,
  makeFolder,
  moveIfFree,
  openFile,
  openFolder,
  readBytes,
  readIfThere,
  readJsonIfThere,
  readText,
  readTextBeside,
  removeFile,
  removeTree,
  replace,
  stateOf,
  syncFolder,
  writableFolder,
  writeWhole
} from '@mycel/shared/files'
import { REPOSITORIES, openAllFolders } from '../../backup/src/folders.js'
import { createDurable, openDataFolder } from '../src/durable.js'
import { applyRestore } from '../src/serverRestore.js'

let failures = 0
function check(ok: boolean, what: string, details?: unknown): void {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (ok) return
  failures += 1
  if (details !== undefined) console.log('     ', details)
}

/** The guard's code for a refusal, `none` when nothing was refused. */
async function code(work: () => unknown): Promise<string> {
  try {
    await work()
    return 'none'
  } catch (error) {
    return String((error as { code?: unknown }).code ?? error)
  }
}

async function refused(expected: string, what: string, tries: Record<string, () => unknown>): Promise<void> {
  const other: Record<string, string> = {}
  for (const [name, work] of Object.entries(tries)) {
    const found = await code(work)
    if (found !== expected) other[name] = found
  }
  check(Object.keys(other).length === 0, `${what}: ${expected}`, other)
}

const root = mkdtempSync(join(tmpdir(), 'mycel-files-selftest-'))
try {
  const data = join(root, 'data')
  const outside = join(root, 'outside')
  mkdirSync(join(outside, 'folder'), { recursive: true })
  const secret = join(outside, 'secret.txt')
  writeFileSync(secret, 'untouched')
  writeFileSync(join(outside, 'folder', 'kept.txt'), 'untouched')
  const untouched = (): boolean =>
    readFileSync(secret, 'utf8') === 'untouched' && readdirSync(outside).sort().join() === 'folder,secret.txt' && readdirSync(join(outside, 'folder')).join() === 'kept.txt'

  await refused('outside-roots', 'before a folder is opened, nothing is reached', { read: () => readBytes(join(data, 'a')), make: () => makeFolder(data) })
  openDataFolder(data)
  await writeWhole(join(data, 'inside.txt'), 'mine')

  const attempts = (path: (name: string) => string): Record<string, () => unknown> => ({
    read: () => readBytes(path('secret.txt')),
    'read if there': () => readIfThere(path('secret.txt')),
    state: () => stateOf(path('secret.txt')),
    look: () => lookAt(path('secret.txt')),
    list: () => entriesOf(path('folder')),
    write: () => writeWhole(path('secret.txt'), 'overwritten'),
    create: () => createDurable(path('new.txt'), 'new'),
    open: () => openFile(path('secret.txt'), 'w'),
    folder: () => makeFolder(path('made')),
    'move there': () => replace(join(data, 'inside.txt'), path('moved.txt')),
    'move away': () => moveIfFree(path('secret.txt'), join(data, 'stolen.txt')),
    remove: () => removeFile(path('secret.txt')),
    tree: () => removeTree(path('folder')),
    sync: () => syncFolder(path('folder')),
    'hand over': () => checkHandedOver(path('folder'))
  })
  await refused('outside-roots', 'a path outside', attempts((name) => join(outside, name)))
  await refused('outside-roots', 'a path leading out with ..', attempts((name) => `${data}/../outside/${name}`))
  symlinkSync(outside, join(data, 'link'), 'junction')
  await refused('outside-roots', 'a path through a link leading out', attempts((name) => join(data, 'link', name)))
  check(untouched() && readFileSync(join(data, 'inside.txt'), 'utf8') === 'mine', 'and nothing out there changed')

  // An account's folder with a link in it: what the link leads to stays.
  mkdirSync(join(data, 'users', 'account', 'vault'), { recursive: true })
  writeFileSync(join(data, 'users', 'account', 'vault', 'log.bin'), 'x')
  symlinkSync(outside, join(data, 'users', 'account', 'link'), 'junction')
  await removeTree(join(data, 'users', 'account'))
  check(!existsSync(join(data, 'users', 'account')) && untouched(), 'a folder deleted with a link in it takes the link, never what it leads to')

  await refused('denied-by-pattern', 'what no server has any business with, in its own folder', {
    env: () => writeWhole(join(data, '.env'), 'x'),
    key: () => readBytes(join(data, 'tls', 'server.key')),
    git: () => makeFolder(join(data, '.git'))
  })

  const pages = join(root, 'web')
  mkdirSync(join(pages, 'icons'), { recursive: true })
  writeFileSync(join(pages, 'index.html'), 'page')
  openFolder(pages, 'read-only')
  await refused('permission-missing', 'a folder opened to be read', {
    write: () => writeWhole(join(pages, 'index.html'), 'x'),
    remove: () => removeFile(join(pages, 'index.html')),
    tree: () => removeTree(join(pages, 'icons'))
  })
  check((await readText(join(pages, 'index.html'))) === 'page', 'is read')

  writeFileSync(join(outside, '.env'), 'A=1')
  check(readTextBeside(outside, '.env') === 'A=1' && readTextBeside(outside, 'none') === null, 'one file beside is read')
  rmSync(join(outside, '.env'))
  check((await code(() => readBytes(secret))) === 'outside-roots', 'and its folder is closed again')

  // The backup server's folders.
  const backup = { dataDir: join(root, 'b-data'), encryptedRoot: join(root, 'encrypted'), decryptedRoot: join(root, 'decrypted'), workDir: join(root, 'work') }
  openAllFolders(backup)
  const repository = join(backup.encryptedRoot, 'a'.repeat(32))
  check((await writableFolder(backup.encryptedRoot, REPOSITORIES, [], repository)) === null && readdirSync(repository).length === 0, 'a repository folder is tried out, and nothing of that is left in it')
  writeFileSync(join(repository, 'config'), 'restic')
  await refused('permission-missing', "a repository is restic's alone", {
    remove: () => removeFile(join(repository, 'config')),
    tree: () => removeTree(repository),
    write: () => writeWhole(join(repository, 'config'), 'x'),
    change: () => openFile(join(repository, 'config'), 'r+')
  })
  check(readFileSync(join(repository, 'config'), 'utf8') === 'restic', 'and stays whole')
  mkdirSync(join(backup.dataDir, 'rclone'))
  writeFileSync(join(backup.dataDir, 'rclone', 'rclone.conf'), 'remotes')
  await refused('denied-by-pattern', "the operator's remotes", { read: () => readBytes(join(backup.dataDir, 'rclone', 'rclone.conf')) })
  await writeWhole(join(backup.decryptedRoot, 'server.key'), 'a note of that name')
  check((await readText(join(backup.decryptedRoot, 'server.key'))) === 'a note of that name', 'a decrypted copy holds whatever its vault does')

  // A state to restore that is a link to somewhere else is not taken.
  const restoring = join(root, 'restoring')
  openDataFolder(restoring)
  symlinkSync(outside, join(restoring, 'restore'), 'junction')
  await applyRestore(restoring).catch(() => undefined)
  check(untouched(), 'a restore folder leading somewhere else changes nothing there')

  // A data folder that is a link itself, to another disk say, is where it leads.
  const disk = join(root, 'disk')
  mkdirSync(disk)
  const linked = join(root, 'linked')
  symlinkSync(disk, linked, 'junction')
  openDataFolder(linked)
  await makeFolder(join(linked, 'users', 'a'))
  await syncFolder(linked)
  await createDurable(join(linked, 'users', 'a', 'one'), '1')
  const listed = [...(await entriesOf(linked)), ...(await entriesOf(join(linked, 'users', 'a')))].map((entry) => entry.path)
  check(
    listed.join() === [join(linked, 'users'), join(linked, 'users', 'a', 'one')].join() && existsSync(join(disk, 'users', 'a', 'one')) && (await writableFolder(linked, OWN_FOLDER)) === null,
    'a data folder that is itself a link is used where it leads',
    listed
  )

  // What the layer adds.
  const busy = join(data, 'accounts.json')
  await writeWhole(busy, JSON.stringify({ round: 0, fill: 'x'.repeat(50_000) }))
  let writing = true
  const writer = (async () => {
    for (let round = 1; round <= 200; round += 1) await writeWhole(busy, JSON.stringify({ round, fill: 'x'.repeat(50_000) }))
    writing = false
  })()
  let reads = 0
  let broken = 0
  while (writing) {
    const read = await readJsonIfThere<{ round: number }>(busy).catch(() => null)
    if (read === null) broken += 1
    reads += 1
  }
  await writer
  check(broken === 0 && reads > 0, 'a file replaced all the time is read whole every time', { reads, broken })

  const races = await Promise.all(Array.from({ length: 8 }, (_value, index) => createDurable(join(data, 'server.json'), `by ${index}`)))
  check(races.filter(Boolean).length === 1, 'of several making the same file one does', races)
  check(readdirSync(data).every((name) => !name.endsWith('.tmp')), 'and no unfinished file is left', readdirSync(data))

  if (process.platform !== 'win32') {
    await createDurable(join(data, 'jwt-secret'), 'x', 0o600)
    check((statSync(join(data, 'jwt-secret')).mode & 0o777) === 0o600, 'a private file is private')
  }

  const large = join(data, 'large')
  mkdirSync(large)
  for (let index = 0; index < 10_050; index += 1) writeFileSync(join(large, `${index}`), '')
  await removeTree(large)
  check(!existsSync(large), "a folder of more files than the guard's limit goes")
  await removeTree(large)
  check((await readIfThere(join(large, '1'))) === null && NEVER.length > 0 && OWN_FOLDER.length > 0, 'and one that is gone already is no error')

  // A folder deleted and made again is another one, opened anew.
  rmSync(data, { recursive: true })
  openDataFolder(data)
  await writeWhole(join(data, 'again.txt'), 'x')
  check(existsSync(join(data, 'again.txt')), 'a folder made again is opened again')
} finally {
  rmSync(root, { recursive: true, force: true })
}
console.log(failures === 0 ? '\nALL OK' : `\n${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
