// The whole sync server backed up by a backup server and restored (docs/SERVERBACKUP.md): a sync server and a backup
// server in this process, real devices, a real restic, and both operators' commands as the images have them.
//
//   npm run test:server-backup            (restic on the PATH, or MYCEL_RESTIC naming it)
import { execFile, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { check, delay, Device, eventually, failures, finish, useServer } from './harness.mjs'

const { loadConfig } = await import('../../server/src/config.js')
const { startServer } = await import('../../server/src/server.js')
const { RoomLog, decodeFrames, readRoomFiles, roomDir } = await import('../../server/src/log.js')
const { openDataFolder } = await import('../../server/src/durable.js')
const { applyRestore } = await import('../../server/src/serverRestore.js')
const { askWithInvite } = await import('../../server/src/backupLink.js')
const { startBackupServer } = await import('../../backup/src/server.js')
const { ServerClient, ServerMirror } = await import('../../backup/src/serverMirror.js')
const { silence } = await import('../../backup/src/log.js')
const { API, SERVER_BACKUP, SERVER_STATE, docRoom, isServerBackupPath } = await import('@mycel/shared')
type RoomMeta = import('../../server/src/log.js').RoomMeta

const RESTIC = process.env.MYCEL_RESTIC ?? 'restic'
const probe = spawnSync(RESTIC, ['version'], { encoding: 'utf8' })
if (probe.status !== 0) {
  console.log(`FAIL: restic is needed: put it on the PATH or name it in MYCEL_RESTIC (tried "${RESTIC}")`)
  process.exit(1)
}
console.log(`using ${probe.stdout.trim()}`)
silence(true)

const HOUR = 60 * 60 * 1000
const root = mkdtempSync(join(tmpdir(), 'oc-server-backup-selftest-'))
const run = Date.now().toString(36)
const SERVER_BIN = fileURLToPath(new URL('../../server/bin/mycel.mjs', import.meta.url))
const BACKUP_BIN = fileURLToPath(new URL('../../backup/bin/mycel-backup.mjs', import.meta.url))
let port = 0

async function serve(dataDir: string) {
  const started = await startServer(loadConfig({ HOST: '127.0.0.1', PORT: String(port), MYCEL_DATA_DIR: dataDir, MYCEL_REGISTRATION: 'open' }), { logger: false, paceMs: 0, maxFailures: 1_000 })
  port = started.port
  useServer(`ws://127.0.0.1:${port}`)
  return started
}

interface Ran {
  code: number
  out: string
}

/** A command as its image has it, in a process of its own: the servers here go on meanwhile. */
function command(bin: string, args: string[], env: Record<string, string>): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(process.execPath, [bin, ...args], { env: { ...process.env, ...env } }, (error, stdout, stderr) => {
      resolve({ code: error ? Number(error.code ?? 1) : 0, out: `${stdout}${stderr}` })
    })
  })
}

const data = join(root, 'server')
const backupData = join(root, 'backup-data')
const encrypted = join(root, 'encrypted')
const mycel = (args: string[], dataDir = data): Promise<Ran> => command(SERVER_BIN, args, { HOST: '127.0.0.1', PORT: String(port), MYCEL_DATA_DIR: dataDir })
const mycelBackup = (...args: string[]): Promise<Ran> => command(BACKUP_BIN, args, { MYCEL_BACKUP_DATA: backupData, MYCEL_BACKUP_ENCRYPTED: encrypted, MYCEL_RESTIC: RESTIC })

/** Every file below a folder, by its path relative to it. */
function filesBelow(dir: string): Map<string, Buffer> {
  const found = new Map<string, Buffer>()
  if (!existsSync(dir)) return found
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    // One being written that moment: Windows lets nobody else read it, and it is nobody's state yet.
    if (!entry.isFile() || entry.name.endsWith('.tmp')) continue
    const path = join(entry.parentPath, entry.name)
    found.set(relative(dir, path).split('\\').join('/'), readFileSync(path))
  }
  return found
}

/** What of a data folder is the server's state. */
const stateOf = (dir: string): Map<string, Buffer> => new Map(Array.from(filesBelow(dir)).filter(([path]) => isServerBackupPath(path)))

function differences(actual: Map<string, Buffer>, expected: Map<string, Buffer>): string[] {
  const found: string[] = []
  for (const [path, content] of expected) if (!actual.get(path)?.equals(content)) found.push(`${actual.has(path) ? 'differs' : 'missing'}: ${path}`)
  for (const path of actual.keys()) if (!expected.has(path)) found.push(`extra: ${path}`)
  return found
}

const failed = async (task: () => Promise<unknown>): Promise<string> =>
  task().then(
    () => '',
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )

// --- which files are given out, and written ---------------------------------------------
{
  const a = 'a'.repeat(32)
  const b = 'b'.repeat(32)
  const c = 'c'.repeat(32)
  const taken = [
    'accounts.json',
    'contacts.json',
    'server.json',
    `users/${a}/${b}/index/meta.json`,
    `users/${a}/${b}/settings/log.bin`,
    `users/${a}/${b}/notes/${c}/snap-12.bin`,
    `users/${a}/${b}/folders/${c}/log.bin`,
    `users/${a}/${b}/blobs/${c}`,
    `users/${a}/${b}/blobs/${c}.json`,
    `users/${a}/forks/${c}.json`,
    `users/${a}/forks/${c}.log.json`
  ]
  const refused = [
    'jwt-secret',
    'server-backup.json',
    'server.lock',
    'locks.json',
    '.env',
    '../accounts.json',
    '/etc/passwd',
    'users/../jwt-secret',
    `users/${a}/../../jwt-secret`,
    `users/${a}/${b}/blobs/../../../../jwt-secret`,
    `users/${a}/${b}/blobs/.upload/${c}`,
    `users/${a}/${b}/notes/${c}/../../../../../jwt-secret`,
    `users/${a}/${b}/notes/..\\..\\jwt-secret/meta.json`,
    `users/${a}/${b}/notes/${c}/snap-1.bin.12.1.tmp`,
    `users/${a}/${b}/index/extra/meta.json`,
    `users/${a}/forks/${c}`,
    `C:/${a}`,
    ''
  ]
  check(taken.every(isServerBackupPath), 'every kind of file the server keeps is part of its state', taken.filter((path) => !isServerBackupPath(path)))
  check(!refused.some(isServerBackupPath) && !isServerBackupPath(undefined) && !isServerBackupPath(['accounts.json']), 'nothing else is, the secret that signs tokens least of all', refused.filter(isServerBackupPath))
}

// --- a room read while it is written and compacted ---------------------------------------
{
  const meta = {
    room: docRoom('d'.repeat(32)),
    owner: 'a'.repeat(32),
    vaultId: 'b'.repeat(32),
    epoch: 1,
    createdAt: 1,
    members: {},
    snapshots: [],
    compactedUpTo: 0,
    oldestFrameTs: null
  } as unknown as RoomMeta
  const dir = join(root, 'one-room')
  openDataFolder(dir)
  const room = await RoomLog.create(dir, meta)
  const folder = relative(dir, roomDir(dir, meta)).split('\\').join('/')
  let writing = true
  const writer = (async () => {
    for (let round = 0; round < 60; round += 1) {
      const appends = Array.from({ length: 5 }, () => room.append(1, new Uint8Array(200).fill(round)))
      if (round % 3 === 2) void room.compact(room.writtenSeq, 1, new Uint8Array(400).fill(round))
      await Promise.all(appends)
    }
    writing = false
  })()
  let reads = 0
  const broken: string[] = []
  while (writing) {
    const read = await readRoomFiles(dir, folder)
    if (!read) throw new Error('the room is gone')
    reads += 1
    const files = new Map(read.files.map((file) => [file.name, file.data]))
    const said = JSON.parse((files.get('meta.json') as Buffer).toString('utf8')) as RoomMeta
    const log = files.get('log.bin') ?? Buffer.alloc(0)
    const { frames, bytes } = decodeFrames(log)
    const after = frames.filter((frame) => frame.seq > said.compactedUpTo)
    if (bytes !== log.length) broken.push('a torn frame')
    if (after.length > 0 && after[0].seq !== said.compactedUpTo + 1) broken.push(`folded up to ${said.compactedUpTo}, the log begins at ${after[0].seq}`)
    for (const snapshot of said.snapshots) if (!files.has(`snap-${snapshot.uptoSeq}.bin`)) broken.push(`no snapshot ${snapshot.uptoSeq}`)
  }
  await writer
  check(reads > 20 && broken.length === 0, `a room read ${reads} times while it is written and compacted is whole every time`, broken.slice(0, 5))
}

// --- a restore cut off anywhere -----------------------------------------------------------
{
  const { createHash } = await import('node:crypto')
  const a = 'a'.repeat(32)
  const old = new Map([
    ['accounts.json', 'old accounts'],
    ['contacts.json', 'old contacts'],
    ['server.json', 'old id'],
    [`users/${a}/forks/${'1'.repeat(32)}.json`, 'old fork']
  ])
  // Without contacts: a server that had none yet. What the server had of it must not stay beside the restored rest.
  const restored = new Map([
    ['accounts.json', 'restored accounts'],
    ['server.json', 'restored id'],
    [`users/${a}/forks/${'2'.repeat(32)}.json`, 'restored fork']
  ])
  const write = (dir: string, files: Map<string, string>): void => {
    for (const [path, text] of files) {
      mkdirSync(join(dir, path, '..'), { recursive: true })
      writeFileSync(join(dir, path), text)
    }
  }
  const prepare = (name: string): string => {
    const dir = join(root, name)
    write(dir, old)
    openDataFolder(dir)
    writeFileSync(join(dir, 'jwt-secret'), 'kept')
    write(join(dir, 'restore'), restored)
    const files = Array.from(restored, ([path, text]) => ({ path, size: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') }))
    writeFileSync(join(dir, 'restore', 'restore.json'), JSON.stringify({ format: 1, serverId: a, takenAt: 1, files }))
    return dir
  }
  const whole = (dir: string): string[] => {
    const aside = readdirSync(dir).find((name) => name.startsWith('before-restore-'))
    const text = (files: Map<string, Buffer>): Map<string, Buffer> => new Map(Array.from(files).filter(([path]) => isServerBackupPath(path)))
    return [
      ...differences(text(filesBelow(dir)), new Map(Array.from(restored, ([path, content]) => [path, Buffer.from(content)]))),
      ...differences(filesBelow(join(dir, aside ?? 'none')), new Map(Array.from(old, ([path, content]) => [path, Buffer.from(content)]))).map((found) => `aside, ${found}`),
      ...(readFileSync(join(dir, 'jwt-secret'), 'utf8') === 'kept' ? [] : ['the token secret went']),
      ...(existsSync(join(dir, 'restoring.json')) || existsSync(join(dir, 'restore')) ? ['something of the restore is left'] : [])
    ]
  }
  const plain = prepare('restore-plain')
  check((await applyRestore(plain)) && whole(plain).length === 0, 'a state put back takes the place of everything the server had, which is moved aside', whole(plain))
  check(!(await applyRestore(plain)), 'and the next start has nothing left to restore')

  // Every step in between, as a start cut off there left it.
  const journal = JSON.stringify({ aside: 'before-restore-cut', tops: SERVER_STATE.filter((top) => top !== 'contacts.json') })
  const steps: Array<[string, (dir: string) => void]> = [['the journal written', (dir) => writeFileSync(join(dir, 'restoring.json'), journal)]]
  for (const top of SERVER_STATE) {
    steps.push([`${top} moved aside`, (dir) => (mkdirSync(join(dir, 'before-restore-cut'), { recursive: true }), renameSync(join(dir, top), join(dir, 'before-restore-cut', top)))])
    if (top !== 'contacts.json') steps.push([`${top} in place`, (dir) => renameSync(join(dir, 'restore', top), join(dir, top))])
  }
  steps.push(['its list gone', (dir) => rmSync(join(dir, 'restore', 'restore.json'))])
  const wrong: string[] = []
  for (let cut = 1; cut <= steps.length; cut += 1) {
    const dir = prepare(`restore-cut-${cut}`)
    for (const [, step] of steps.slice(0, cut)) step(dir)
    const carried = await applyRestore(dir)
    if (!carried || whole(dir).length > 0) wrong.push(`${steps[cut - 1][0]}: ${whole(dir).join(', ')}`)
  }
  check(wrong.length === 0, `a restore cut off after any of its ${steps.length} steps is carried on at the next start`, wrong)

  const damaged = async (name: string, damage: (dir: string) => void): Promise<string> => {
    const dir = prepare(name)
    damage(dir)
    const before = filesBelow(dir)
    const reason = await failed(() => applyRestore(dir))
    return reason !== '' && differences(filesBelow(dir), before).length === 0 ? reason : `NOT REFUSED OR CHANGED: ${reason}`
  }
  const missing = await damaged('restore-missing', (dir) => rmSync(join(dir, 'restore', 'users'), { recursive: true }))
  check(/forks\/2+\.json is missing/.test(missing), 'a state with a file missing is refused, and nothing changed', missing)
  const changed = await damaged('restore-changed', (dir) => writeFileSync(join(dir, 'restore', 'accounts.json'), 'restored accountz'))
  check(/accounts\.json is not as it was backed up/.test(changed), 'so is one with a file changed', changed)
  const outside = await damaged('restore-outside', (dir) => {
    const file = join(dir, 'restore', 'restore.json')
    const manifest = JSON.parse(readFileSync(file, 'utf8')) as { files: Array<{ path: string }> }
    manifest.files[0].path = '../jwt-secret'
    manifest.files.push({ path: 'accounts.json' }, { path: 'server.json' })
    writeFileSync(file, JSON.stringify(manifest))
  })
  check(/no file of a server/.test(outside), 'and one whose list names a file outside', outside)
  const noList = await damaged('restore-no-list', (dir) => rmSync(join(dir, 'restore', 'restore.json')))
  check(/has no restore\.json/.test(noList), 'and a folder that is no backup', noList)
}

// --- a real server, its devices, and a backup server ------------------------------------
const picture = new Uint8Array(300_000).map((_byte, index) => (index * 7 + 3) & 255)
let server = await serve(data)
let shift = 0
const backupServer = await startBackupServer({
  server: `ws://127.0.0.1:${port}`,
  dataDir: backupData,
  encryptedRoot: encrypted,
  decryptedRoot: join(root, 'decrypted'),
  workDir: join(root, 'ram'),
  resticBinary: RESTIC,
  name: 'the NAS',
  version: '9.9.9',
  tickMs: 200,
  watchMs: 200,
  now: () => Date.now() + shift
})

const A1 = new Device(`anna${run}`, true, { 'One.md': 'first\n', 'Shared.md': 'shared\n', 'Pictures/photo.png': picture })
const A2 = new Device(`anna${run}`, false)
const B = new Device(`ben${run}`, true, { 'Hers.md': 'hers\n' })
const devices = [A1, A2, B]

interface Report {
  at: number
  ok: boolean
  error?: string
  snapshot?: string
  unchanged?: boolean
  added?: number
  held?: string
  checks?: import('@mycel/shared').ServerBackupChecks
}
const reports = (dataDir = data): Report[] => {
  try {
    return (JSON.parse(readFileSync(join(dataDir, 'server-backup.json'), 'utf8')) as { reports?: Report[] }).reports ?? []
  } catch {
    // written at this moment
    return []
  }
}
/** Asks for a backup as the operator does, and waits for how it went. */
async function backUp(dataDir = data): Promise<Report | undefined> {
  const before = reports(dataDir).at(-1)?.at ?? 0
  const asked = await mycel(['backup', 'now'], dataDir)
  if (asked.code !== 0) throw new Error(`asking for a backup failed: ${asked.out}`)
  // Never the one from before: nothing new is its own answer. And the first one after it, not the newest: with the clock
  // moved on a run the schedule made due can follow right behind, and found the week's checks done (CI, 1.1.8).
  return (await eventually(() => (reports(dataDir).at(-1)?.at ?? 0) > before, 30_000)) ? reports(dataDir).find((report) => report.at > before) : undefined
}
const settled = async (): Promise<void> => {
  for (const device of devices) await device.store?.whenAllSent(10_000)
  await delay(300)
}

try {
  check((await A1.boot()) && (await A2.boot()) && (await B.boot()), 'two accounts start, one with two devices')
  const code = await A1.contacts?.createCode()
  await B.contacts?.redeem(code as string)
  check(await eventually(() => Boolean(A1.contacts?.publicKey(B.accountId)) && Boolean(B.contacts?.publicKey(A1.accountId)), 15_000), 'and are contacts')
  await A1.sharing?.share(A1.index?.docIdForPath('Shared.md') as string, B.accountId, 'write', true)
  check(await eventually(() => B.vault.text('Shared/Shared.md') === 'shared\n', 15_000), 'a note is shared')
  check(await eventually(() => A2.vault.text('One.md') === 'first\n' && A2.vault.bytes('Pictures/photo.png')?.length === picture.length, 15_000), 'the second device has everything')
  await settled()

  // --- connecting ------------------------------------------------------------------------
  const none = await mycel(['backup', 'status'])
  check(none.code === 0 && /No backup server is connected/.test(none.out), 'the status says when nobody backs the server up', none.out)
  const typo = await mycel(['backup', 'connect', 'ABCD-EFGH'])
  check(typo.code === 1 && /not an invitation/.test(typo.out), 'a mistyped invitation is said so', typo.out)

  const invitation = await backupServer.invite('the server')
  // Someone invited for a vault of theirs, with a key they made up: the sync server takes no such key.
  const pretended = await failed(() => askWithInvite(`ws://127.0.0.1:${port}`, 'f'.repeat(64), invitation, 'connect-server', { grant: {} }, 5_000))
  check(pretended !== '', 'the relay takes nobody for the server who is not its command line', pretended)
  const tokenOf = (device: Device): string => (device as unknown as { token: string }).token
  const foreign = await failed(() =>
    askWithInvite(`ws://127.0.0.1:${port}`, tokenOf(B), invitation, 'connect-server', { grant: { serverId: JSON.parse(readFileSync(join(data, 'server.json'), 'utf8')).serverId as string, key: 'f'.repeat(64) } }, 10_000)
  )
  check(/does not take that key/.test(foreign), 'someone with an invitation cannot connect the server without its key', foreign)

  const connected = await mycel(['backup', 'connect', invitation])
  const password = /^ {2}([0-9a-f]{4}(?:-[0-9a-f]{4}){7})$/m.exec(connected.out)?.[1] ?? ''
  check(connected.code === 0 && /Connected to "the NAS"/.test(connected.out) && password !== '', 'the same invitation then connects the whole server, and the password is shown', connected.out)
  const serverId = (JSON.parse(readFileSync(join(data, 'server.json'), 'utf8')) as { serverId: string }).serverId
  const again = await mycel(['backup', 'connect', invitation])
  check(again.code === 1, 'an invitation works once', again.out)
  check(await eventually(() => reports().length > 0, 30_000) && reports()[0].ok, 'the first backup starts by itself, though another connection just failed', reports())

  const mirror = join(backupData, 'servers', serverId, 'state')
  check(differences(stateOf(mirror), stateOf(data)).length === 0 && filesBelow(mirror).size === stateOf(data).size, 'the copy there holds every file of the server, and nothing else', differences(filesBelow(mirror), stateOf(data)))
  check(!Array.from(filesBelow(join(backupData, 'servers')).values()).some((content) => content.includes(readFileSync(join(data, 'jwt-secret')))), 'the secret that signs tokens never left the server')
  const status = await mycel(['backup', 'status'])
  check(/Backed up by "the NAS" \(9\.9\.9\)/.test(status.out) && /last backup .*: ok/.test(status.out) && !/WARNING/.test(status.out), 'the status says how it went', status.out)
  const there = await mycelBackup('server-backups')
  const firstSnapshot = reports()[0].snapshot as string
  check(there.code === 0 && there.out.includes(firstSnapshot.slice(0, 8)), 'and the backup server lists it', there.out)
  check((await mycelBackup('status')).out.includes(`sync server ${serverId}`), "its own status names the server too")

  // --- what the key opens -------------------------------------------------------------------
  const key = (JSON.parse(readFileSync(join(backupData, 'servers', serverId, 'connection.json'), 'utf8')) as { key: string }).key
  const http = `http://127.0.0.1:${port}`
  const ask = async (path: string, token: string | null, init: RequestInit = {}): Promise<number> => {
    const response = await fetch(`${http}${path}`, { ...init, headers: token === null ? {} : { authorization: `Bearer ${token}` } })
    await response.arrayBuffer()
    return response.status
  }
  const routes = Object.values(SERVER_BACKUP)
  const strangers = await Promise.all(routes.flatMap((path) => [ask(path, null), ask(path, tokenOf(A1)), ask(path, 'f'.repeat(64)), ask(path, '')]))
  check(strangers.every((found) => found === 401 || found === 404) && strangers.filter((found) => found === 401).length >= 16, 'nobody without the key reads anything, signed in or not', strangers)
  check((await ask(SERVER_BACKUP.info, key)) === 200, 'the key opens it')
  const elsewhere = await Promise.all([API.vaults, API.account, API.compactable, `${API.log}/${encodeURIComponent(docRoom(A1.index?.docIdForPath('One.md') as string))}`, API.backupRooms].map((path) => ask(path, key)))
  check(elsewhere.every((found) => found === 401 || found === 404), 'and no other route', elsewhere)
  const paths = ['jwt-secret', '../server/jwt-secret', 'server-backup.json', `users/${A1.accountId}/../../jwt-secret`, '', 'server.lock'].map((path) => `${SERVER_BACKUP.file}?path=${encodeURIComponent(path)}`)
  const dirs = ['', '..', 'users', `users/${A1.accountId}`, `users/${A1.accountId}/../..`].map((dir) => `${SERVER_BACKUP.room}?dir=${encodeURIComponent(dir)}`)
  const odd = await Promise.all([...paths, ...dirs, `${SERVER_BACKUP.file}?path=accounts.json&path=jwt-secret`].map((path) => ask(path, key)))
  check(odd.every((found) => found === 400), 'a path that is none of the state is refused', odd)
  check(
    (await failed(() => askWithInvite(`ws://127.0.0.1:${port}`, key, invitation, 'info', {}, 5_000))) !== '' && !(await failed(() => fetch(`${http}${SERVER_BACKUP.info}`).then((response) => response.text()))),
    'nor does the relay take it once the connection stands'
  )

  // --- nothing changed, something changed, while devices write -----------------------------
  const unchanged = await backUp()
  check(unchanged?.ok === true && unchanged.unchanged === true && unchanged.snapshot === firstSnapshot, 'nothing changed: no new backup, the last one holds the server', unchanged)

  // The sync server gone just as a backup ended: told afterwards, as of then.
  {
    const tell = ServerClient.prototype.report
    let refused = 0
    ServerClient.prototype.report = async () => {
      refused += 1
      throw new Error('the server is away')
    }
    const before = reports().length
    await mycel(['backup', 'now'])
    await eventually(() => refused >= 3, 20_000)
    const ended = Date.now()
    const silent = reports().length === before
    await delay(1_500)
    ServerClient.prototype.report = tell
    check(silent && (await eventually(() => reports().length === before + 1, 10_000)) && (reports().at(-1)?.at ?? Infinity) < ended, 'a backup the server could not be told about is told later, once, with the time it ended', [refused, ended, reports().at(-1)])
  }

  let typing = true
  let text = 'first\n'
  const typist = (async () => {
    for (let line = 0; typing; line += 1) {
      text += `line ${line}\n`
      await A1.vault.userWrite('One.md', text)
      await delay(30)
    }
  })()
  const during = await backUp()
  typing = false
  await typist
  check(during?.ok === true && during.unchanged !== true, 'a backup while a device writes goes through', during)
  await A1.vault.userCreate('Two.md', 'second\n')
  check(await eventually(() => A2.vault.text('One.md') === text && A2.vault.text('Two.md') === 'second\n', 15_000), 'and the devices notice nothing of it')
  await settled()
  const good = await backUp()
  check(good?.ok === true && differences(stateOf(mirror), stateOf(data)).length === 0, 'the next one holds what was written since', [good, differences(stateOf(mirror), stateOf(data))])

  // --- the copy damaged, the accounts changing meanwhile --------------------------------------
  {
    const blob = Array.from(stateOf(mirror).keys()).find((path) => /blobs\/[0-9a-f]+$/.test(path)) as string
    truncateSync(join(mirror, blob), 100)
    writeFileSync(join(mirror, 'stray.bin'), 'left over')
    rmSync(join(mirror, 'contacts.json'))
    const healed = await backUp()
    check(healed?.ok === true && differences(filesBelow(mirror), stateOf(data)).length === 0, 'a copy cut short, missing or left over there is put right before it is backed up', [healed, differences(filesBelow(mirror), stateOf(data))])
    rmSync(join(backupData, 'servers', serverId, 'index.json'))
    writeFileSync(join(mirror, 'users', 'stray.bin'), 'left over')
    const relisted = await backUp()
    check(relisted?.ok === true && differences(filesBelow(mirror), stateOf(data)).length === 0, 'and so is one whose list was lost', [relisted, differences(filesBelow(mirror), stateOf(data))])

    /** The client, its answers about the accounts changed as a test says. */
    const restless = (changes: number): InstanceType<typeof ServerClient> & { asked: number } => {
      const client = new ServerClient(`ws://127.0.0.1:${port}`, key) as InstanceType<typeof ServerClient> & { asked: number }
      const info = client.info.bind(client)
      client.asked = 0
      client.info = async () => {
        client.asked += 1
        return { ...(await info()), accounts: `state ${Math.min(client.asked, changes)}` }
      }
      return client
    }
    for (const own of ['restless', 'escaping']) openDataFolder(join(root, own))
    const twice = restless(3)
    await new ServerMirror(join(root, 'restless'), twice).pull()
    check(twice.asked === 4, 'accounts that changed during a pass mean another one: keys and rooms belong together', twice.asked)
    const never = await failed(() => new ServerMirror(join(root, 'restless'), restless(Infinity)).pull())
    check(/changed during each/.test(never), 'and no backup is made of a state that never settled', never)
    const key2 = new ServerClient(`ws://127.0.0.1:${port}`, key)
    key2.rooms = async () => [{ dir: '../../escape', tag: 'x' }]
    const escape = await failed(() => new ServerMirror(join(root, 'escaping'), key2).pull())
    check(/a room that is none/.test(escape) && !existsSync(join(root, 'escape')), 'a server naming a folder outside is refused', escape)
  }

  // --- the schedule ----------------------------------------------------------------------------
  check((await mycel(['backup', 'set', 'every', 'often'])).code === 1 && (await mycel(['backup', 'set', 'at', '25:00'])).code === 1 && (await mycel(['backup', 'set', 'at', '03:00', 'Nowhere/Town'])).code === 1, 'a schedule that is none is refused')
  const set = await mycel(['backup', 'set', 'every', '6'])
  check(set.code === 0 && /every 6 hour/.test(set.out), 'the schedule is set on the sync server', set.out)
  const count = reports().length
  shift = 5 * HOUR
  await delay(1_000)
  check(reports().length === count, 'nothing runs before it is due')
  shift = 6.1 * HOUR
  check(await eventually(() => reports().length > count, 30_000) && reports().at(-1)?.ok === true, 'and a backup when it is, by itself', reports().at(-1))

  // --- much of the server lost ---------------------------------------------------------------
  // Kept: the last one only, so a run that lets go of old backups shows at once - of those older than a month, whatever
  // the server says (audit 12, M3).
  check((await mycel(['backup', 'set', 'keep', '1', '0', '0', '0', '0'])).code === 0, 'how many backups stay is set there too')
  await A1.vault.userWrite('Two.md', 'second\nmore\n')
  await settled()
  const kept = await backUp()
  const states = async (): Promise<string[]> => Array.from((await mycelBackup('server-backups')).out.matchAll(/^ {2}([0-9a-f]{8}) {2}/gm), (match) => match[1])
  const young = await states()
  check(kept?.ok === true && young.length > 1 && young.includes(kept.snapshot?.slice(0, 8) ?? ''), 'none younger than a month is let go of, though the server keeps the last one only', [kept, young])
  await A1.vault.userWrite('Two.md', 'second\nmore\nand more\n')
  await settled()
  /** Every backup made so far a month older, as restic dates them: by the computer's clock, not the one shifted here. */
  const aMonthOlder = (): Map<string, string> => {
    const restic = (...args: string[]): string => {
      const ran = spawnSync(RESTIC, args, {
        encoding: 'utf8',
        env: { ...process.env, RESTIC_REPOSITORY: join(encrypted, `server-${serverId}`), RESTIC_PASSWORD: password, RESTIC_CACHE_DIR: join(root, 'own-cache') }
      })
      if (ran.status !== 0) throw new Error(`restic ${args[0]}: ${ran.stderr}`)
      return ran.stdout
    }
    const renamed = new Map<string, string>()
    for (const { id, time } of JSON.parse(restic('snapshots', '--json')) as Array<{ id: string; time: string }>) {
      const at = new Date(Date.parse(time) - 31 * 24 * HOUR).toISOString().slice(0, 19).replace('T', ' ')
      const made = /saved new snapshot ([0-9a-f]{8})/.exec(restic('rewrite', '--forget', '--new-time', at, id))?.[1]
      if (!made) throw new Error(`restic gave ${id} no other date`)
      renamed.set(id.slice(0, 8), made)
    }
    return renamed
  }
  aMonthOlder()
  const later = await backUp()
  let intactId = later?.snapshot?.slice(0, 8) ?? ''
  check(later?.ok === true && (await states()).join() === intactId, 'and a month later the earlier ones are', [later, await states()])
  for (const device of devices) await device.shutdown()
  await server.close()
  const intact = join(root, 'intact')
  cpSync(data, intact, { recursive: true })
  for (const account of readdirSync(join(data, 'users'))) {
    for (const vault of readdirSync(join(data, 'users', account)).filter((name) => name !== 'forks')) rmSync(join(data, 'users', account, vault, 'notes'), { recursive: true, force: true })
  }
  server = await serve(data)
  const lost = await backUp()
  check(lost?.ok === true && /0 notes \(\d+ in the week before\)/.test(lost.held ?? ''), 'a server that lost most of its notes is backed up, and says so', lost)
  check((await states()).includes(intactId), 'and the backup from before the loss stays, whatever the schedule keeps', await states())
  check(/NO EARLIER BACKUP IS LET GO OF/.test((await mycel(['backup', 'status'])).out), 'the status says it as loudly')
  intactId = aMonthOlder().get(intactId) ?? ''
  const still = await backUp()
  check(/0 notes/.test(still?.held ?? '') && intactId !== '' && (await states()).includes(intactId), 'so it does after every backup until confirmed, a month later too', still)

  // --- restoring on the same server ------------------------------------------------------------
  const laidOut = await mycelBackup('server-restore', intactId)
  const folder = /^ {2}(.*restore)$/m.exec(laidOut.out)?.[1]?.trim() ?? ''
  check(laidOut.code === 0 && existsSync(join(folder, 'restore.json')), 'a state is laid out to restore', laidOut.out)
  check((await mycelBackup('server-restore', 'ffffffff')).code === 1 && (await mycelBackup('server-restore', '--target=/')).code === 1, 'and only one that is there')
  await server.close()
  const secret = readFileSync(join(data, 'jwt-secret'), 'utf8')
  cpSync(folder, join(data, 'restore'), { recursive: true })
  rmSync(join(data, 'restore', 'contacts.json'))
  const incomplete = await failed(() => serve(data))
  check(/contacts\.json is missing/.test(incomplete) && existsSync(join(data, 'restore', 'accounts.json')), 'a server given half a state does not start, and says what is missing', incomplete)
  cpSync(join(folder, 'contacts.json'), join(data, 'restore', 'contacts.json'))
  server = await serve(data)
  check(differences(stateOf(data), stateOf(intact)).length === 0, 'the server has every file it had before the loss', differences(stateOf(data), stateOf(intact)).slice(0, 5))
  check(readFileSync(join(data, 'jwt-secret'), 'utf8') === secret && !existsSync(join(data, 'restore')) && readdirSync(data).some((name) => name.startsWith('before-restore-')), 'its token secret stayed, and what it had lies aside')
  check((await A1.boot()) && (await A2.boot()) && (await B.boot()), 'every device comes back, still signed in')
  await A1.vault.userWrite('Two.md', 'second\nmore\nafter the restore\n')
  check(await eventually(() => A2.vault.text('Two.md') === 'second\nmore\nafter the restore\n', 15_000), 'and they go on syncing')
  await B.vault.userWrite('Shared/Shared.md', 'shared\nby ben\n')
  check(await eventually(() => A1.vault.text('Shared.md') === 'shared\nby ben\n', 15_000), 'the shared note too')
  check(A1.asked + A2.asked + B.asked === 0, 'nobody is asked anything: the state was the last one they saw', [A1.asked, A2.asked, B.asked])
  await settled()
  const confirm = await mycelBackup('server-confirm')
  aMonthOlder()
  const confirmed = await backUp()
  check(confirm.code === 0 && confirmed?.ok === true && confirmed.held === undefined && (await states()).join() === confirmed.snapshot?.slice(0, 8), 'once confirmed, old backups are let go of again', [confirmed, await states()])

  // --- the backup server itself lost: its repository, the password shown, and restic alone -----------
  {
    const bare = join(root, 'bare')
    const byHand = spawnSync(RESTIC, ['restore', '--target', bare, 'latest:/state'], {
      encoding: 'utf8',
      env: { ...process.env, RESTIC_REPOSITORY: join(encrypted, `server-${serverId}`), RESTIC_PASSWORD: password, RESTIC_CACHE_DIR: join(root, 'own-cache') }
    })
    check(byHand.status === 0 && differences(filesBelow(bare), stateOf(data)).length === 0, 'with the repository and its password alone, restic lays out the server as a data folder', [byHand.stderr, differences(filesBelow(bare), stateOf(data)).slice(0, 5)])
  }

  // --- restoring a state older than what the devices have ----------------------------------------
  await A1.vault.userWrite('One.md', `${text}after the backup\n`)
  await A1.vault.userCreate('Three.md', 'after the backup\n')
  check(await eventually(() => A2.vault.text('Three.md') === 'after the backup\n' && A2.vault.text('One.md') === `${text}after the backup\n`, 15_000), 'a device writes on after the backup')
  await settled()
  A1.recoveryAnswer = 'device'
  const older = await mycelBackup('server-restore', confirmed?.snapshot?.slice(0, 8) as string)
  const olderFolder = /^ {2}(.*restore)$/m.exec(older.out)?.[1]?.trim() ?? ''
  await A2.shutdown()
  await B.shutdown()
  await server.close()
  // A whole new machine: nothing but the restored state.
  const fresh = join(root, 'fresh')
  mkdirSync(fresh)
  cpSync(olderFolder, join(fresh, 'restore'), { recursive: true })
  server = await serve(fresh)
  check(readFileSync(join(fresh, 'jwt-secret'), 'utf8') !== secret, 'a new machine makes a token secret of its own')
  check(await eventually(() => A1.signedOut === 1, 20_000), 'so a device there is signed out', A1.signedOut)
  // What signing in again does on the device: the same account, its notes and its place in every log kept.
  ;(A1 as unknown as { secretMap: Map<string, string> }).secretMap.clear()
  check(await A1.boot(), 'and signs in again with its name and password')
  check(await eventually(() => A1.asked > 0, 20_000), 'it notices the older state, and asks', A1.asked)
  await A1.recovery?.settled()
  const A3 = new Device(`anna${run}`, false)
  devices.push(A3)
  check(await A3.boot(), 'a new device signs in to the new machine')
  check(
    await eventually(() => A3.vault.text('One.md') === `${text}after the backup\n` && A3.vault.text('Three.md') === 'after the backup\n' && A3.vault.text('Two.md') === 'second\nmore\nafter the restore\n', 20_000),
    'and has the backup and what the first device wrote since, each once',
    A3.vault.paths().map((path) => [path, (A3.vault.text(path) ?? '').slice(-40)])
  )
  check(await eventually(() => Buffer.from(A3.vault.bytes('Pictures/photo.png') ?? []).equals(Buffer.from(picture)), 15_000), 'the picture as well')

  // --- connecting the new machine, ending it, the repository from before ---------------------------
  check(/No backup server is connected/.test((await mycel(['backup', 'status'], fresh)).out), 'the new machine has no backup server yet')
  const reconnected = await mycel(['backup', 'connect', await backupServer.invite('again')], fresh)
  check(reconnected.code === 0 && /carries on with the repository it had/.test(reconnected.out) && reconnected.out.includes(password), 'connected again, it carries on with the repository it had', reconnected.out)
  check((await eventually(() => reports(fresh).length > 0, 30_000)) && reports(fresh)[0].ok && (await states()).length > 0, 'and is backed up', reports(fresh))
  const off = await mycel(['backup', 'off'], fresh)
  const keyNow = (JSON.parse(readFileSync(join(backupData, 'servers', serverId, 'connection.json'), 'utf8')) as { key: string }).key
  check(off.code === 0 && keyNow !== key && (await ask(SERVER_BACKUP.info, keyNow)) === 401 && (await ask(SERVER_BACKUP.info, key)) === 401, 'ended on the sync server, the key opens nothing any more', off.out)
  const forgotten = await mycelBackup('server-disconnect')
  check(forgotten.code === 0 && forgotten.out.includes(password) && !existsSync(join(backupData, 'servers', serverId, 'connection.json')) && existsSync(join(encrypted, `server-${serverId}`)), 'forgotten on the backup server, the backups stay, and their password is told', forgotten.out)
  await eventually(() => backupServer.servers.connected.length === 0, 5_000)
  const code3 = await backupServer.invite('third')
  const without = await mycel(['backup', 'connect', code3], fresh)
  check(without.code === 1 && /under another password/.test(without.out), 'connecting again asks for the password of that repository', without.out)
  const withIt = await mycel(['backup', 'connect', code3, password], fresh)
  check(withIt.code === 0 && /carries on/.test(withIt.out), 'and the same invitation goes on working with it', withIt.out)
  check((await eventually(() => reports(fresh).length > 0, 30_000)) && reports(fresh)[0].ok, 'the server is backed up again', reports(fresh))
  check(statSync(join(fresh, 'server-backup.json')).size > 0 && !readFileSync(join(fresh, 'server-backup.json'), 'utf8').includes((JSON.parse(readFileSync(join(backupData, 'servers', serverId, 'connection.json'), 'utf8')) as { key: string }).key), 'the sync server keeps the key as a hash alone')

  // --- the checks ---------------------------------------------------------------------------------
  const checksNow = (): Report['checks'] => reports(fresh).filter((report) => report.checks).at(-1)?.checks
  const first = checksNow()
  check(
    first?.percent === 10 && first.state?.whole === true && first.state.errors === 0 && first.structure?.ok === true && first.data?.ok === true && first.data.part === 1 && first.data.parts === 10,
    "a first backup looks at all of the server's data, checks the repository and reads the first of ten parts of it",
    first
  )
  const logFile = join(backupData, 'logs', `server-${serverId}.log`)
  const logLines = (): string[] => readFileSync(logFile, 'utf8').split('\n').filter(Boolean)
  check(
    logLines().length > 5 && logLines().every((line) => /^\d{4}-\d\d-\d\dT[\d:.]+Z (INFO |WARN |ERROR) \S/.test(line)) && logLines().some((line) => / INFO  backup [0-9a-f]{8} made/.test(line)),
    'every backup and check is a line of its own in the log, its level in capitals for grep',
    logLines().slice(-6)
  )
  const statusText = (await mycel(['backup', 'status'], fresh)).out
  check(/checked +10 % a week, all of it every 10 weeks/.test(statusText) && /read whole +part 1 of 10 .*: ok; first round: 1 of 10 parts read/.test(statusText) && /data here +looked at .*\(all of it\): nothing damaged/.test(statusText), 'the sync server shows how the checks went', statusText)

  check((await mycel(['backup', 'set', 'check', '7'], fresh)).code === 1, 'a share that does not divide the data into parts is refused')
  const half = await mycel(['backup', 'set', 'check', '50'], fresh)
  check(half.code === 0 && /50 % a week, all of it every 2 weeks/.test(half.out), 'the share each check reads is set on the sync server', half.out)
  shift += 7.1 * 24 * HOUR
  const week1 = await backUp(fresh)
  check(week1?.checks?.data?.part === 1 && week1.checks.data.parts === 2 && week1.checks.data.ok && !week1.checks.data.lastRound && week1.checks.state?.whole === true, 'a week on, another share starts the parts again from the first', week1?.checks)
  shift += 7.1 * 24 * HOUR
  const week2 = await backUp(fresh)
  check(week2?.checks?.data?.part === 2 && week2.checks.data.ok && week2.checks.data.lastRound !== undefined && week2.checks.data.lastRound.from === week1?.checks?.data?.at, 'and the week after reads the second: all of it has been read once', week2?.checks)
  const daily = await backUp(fresh)
  check(daily?.checks?.data?.at === week2?.checks?.data?.at, 'between two weeks no part is read')

  const whole = await mycelBackup('server-check')
  check(whole.code === 0 && /All of it reads as it was stored, and backup [0-9a-f]{8} restores whole/.test(whole.out), 'a full check reads all of the repository and restores the newest backup whole', whole.out)
  check(logLines().some((line) => / INFO  full check: every piece of the repository read/.test(line)) && !existsSync(join(backupData, 'servers', serverId, 'check-restore')), 'it says so in the log, and leaves nothing behind')
  const withFull = await backUp(fresh)
  check(withFull?.checks?.full?.ok === true && /full check +.*: ok/.test((await mycel(['backup', 'status'], fresh)).out), 'and the sync server hears of it with the next backup')

  // A note's log on the sync server damaged in its middle: what follows the break, the server would drop.
  const benVault = readdirSync(join(fresh, 'users', B.accountId)).find((name) => name !== 'forks') as string
  const benNote = readdirSync(join(fresh, 'users', B.accountId, benVault, 'notes'))[0]
  const damagedLog = join(fresh, 'users', B.accountId, benVault, 'notes', benNote, 'log.bin')
  const logBytes = readFileSync(damagedLog)
  logBytes.writeUInt32BE(0xffffffff, 20)
  writeFileSync(damagedLog, logBytes)
  const damaged = await backUp(fresh)
  check(
    damaged?.ok === true && damaged.checks?.state?.errors === 1 && /1 file\(s\) of the server's data are damaged/.test(damaged.held ?? ''),
    'a room damaged on the sync server is backed up as it is, named, and no earlier backup is let go of',
    damaged
  )
  check(logLines().some((line) => line.includes(`ERROR server data: users/${B.accountId}/${benVault}/notes/${benNote}/log.bin the log breaks at byte 0`)), 'the log names it as an error', logLines().filter((line) => line.includes('ERROR')))
  check(/DAMAGED/.test((await mycel(['backup', 'status'], fresh)).out), 'and so does the status on the sync server')
  const stillHeld = await backUp(fresh)
  check(stillHeld?.checks?.state?.errors === 1 && /damaged/.test(stillHeld.held ?? ''), 'it stays named while it is not looked at again', stillHeld)
  const failedWhole = await mycelBackup('server-check')
  check(failedWhole.code === 1 && /DAMAGED +users\//.test(failedWhole.out), 'a full check finds it in the backup too', failedWhole.out)
  await mycelBackup('server-confirm')
  const known = await backUp(fresh)
  check(known?.held === undefined && known?.checks?.state?.errors === 1, 'confirmed, it holds no backup any more, and is still reported', known)

  // The repository itself damaged: a byte of a pack file turned.
  const packs: string[] = []
  const walkPacks = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walkPacks(join(dir, entry.name))
      else packs.push(join(dir, entry.name))
    }
  }
  walkPacks(join(encrypted, `server-${serverId}`, 'data'))
  const pack = packs.sort((a, b) => statSync(b).size - statSync(a).size)[0]
  const packBytes = readFileSync(pack)
  packBytes[Math.floor(packBytes.length / 2)] ^= 0xff
  // restic writes its packs read-only, on Linux.
  chmodSync(pack, 0o644)
  writeFileSync(pack, packBytes)
  const broken = await mycelBackup('server-check')
  check(broken.code === 1 && /FAILED/.test(broken.out) && logLines().some((line) => / ERROR full check failed/.test(line)), 'a repository with a byte turned fails the full check, and the log says what restic found', [broken.out, logLines().filter((line) => line.includes('ERROR')).slice(-4)])
} catch (error) {
  console.error(error)
  failures.push('the test broke off')
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await backupServer.close().catch(() => undefined)
  await server.close().catch(() => undefined)
  await delay(200)
  rmSync(root, { recursive: true, force: true, maxRetries: 5 })
}
finish()
