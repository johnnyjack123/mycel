// The whole sync server backed up and restored on a real host with the published images, driven over ssh: what
// `test:server-backup` checks in one process, here with Docker, both operators' commands and devices on another machine.
//
//   MYCEL_E2E_SSH=<ssh host> MYCEL_E2E_DIR=<folder there> MYCEL_E2E_URL=ws://<host>:<port> npm run e2e:server-backup
//
// The folder is a test installation: docker-compose.yml of the sync server, and in backup-server/ that of a backup
// server. NEVER a server anyone uses: it is stopped and set back to a backup, and what was written since is gone from it.
import { execFile } from 'node:child_process'
import { check, Device, eventually, finish, useServer } from './harness.mjs'

const { MYCEL_E2E_SSH: host, MYCEL_E2E_DIR: dir, MYCEL_E2E_URL: url } = process.env
if (!host || !dir || !url || !/^\/[\w./-]+$/.test(dir)) {
  console.log('MYCEL_E2E_SSH, MYCEL_E2E_DIR (an absolute path) and MYCEL_E2E_URL name the test installation')
  process.exit(1)
}

function ssh(command: string): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    execFile('ssh', ['-o', 'BatchMode=yes', host as string, `cd '${dir}' && ${command}`], { maxBuffer: 1 << 24 }, (error, stdout, stderr) =>
      resolve({ code: error ? Number(error.code ?? 1) : 0, out: `${stdout}${stderr}` })
    )
  })
}
const BACKUP = 'docker compose --project-directory backup-server -f backup-server/docker-compose.backup.yml -p mycel_temp_backup'
const mycel = (args: string): ReturnType<typeof ssh> => ssh(`docker compose exec -T mycel mycel ${args}`)
const mycelBackup = (args: string): ReturnType<typeof ssh> => ssh(`${BACKUP} exec -T mycel-backup mycel-backup ${args}`)

interface Report {
  at: number
  ok: boolean
  unchanged?: boolean
  snapshot?: string
  error?: string
}
/** What the backup server reported so far - the reports alone: the file holds a key's hash too. */
async function reports(): Promise<Report[]> {
  const read = `JSON.stringify(JSON.parse(require("fs").readFileSync("/data/server-backup.json","utf8")).reports)`
  const { code, out } = await ssh(`docker compose exec -T mycel node -p '${read}'`)
  return code === 0 ? (JSON.parse(out) as Report[]) : []
}
async function nextReport(after: number): Promise<Report | undefined> {
  let found: Report | undefined
  await eventually(async () => Boolean((found = (await reports()).find((report) => report.at > after))), 150_000)
  return found
}
const newest = async (): Promise<number> => (await reports()).at(-1)?.at ?? 0
async function backUpNow(): Promise<Report | undefined> {
  const before = await newest()
  await mycel('backup now')
  return nextReport(before)
}
let last = Date.now()
const step = (name: string): void => {
  console.log(`\n== ${name} (+${Math.round((Date.now() - last) / 1000)} s)`)
  last = Date.now()
}

useServer(url)
const name = `e2e${Date.now().toString(36)}`
const picture = new Uint8Array(300_000).map((_, i) => (i * 31 + (i >> 8)) % 256)
const NOTE = 'written before the backup\n'

/** Without Android's fault: the suites have it, here it would only blur what the restore did. */
function device(signUp: boolean, files: Record<string, string | Uint8Array> = {}): Device {
  const made = new Device(name, signUp, files)
  made.vault.androidFaults(null)
  return made
}

step('a device with a new account')
const invite = /Invite code: (\S+)/.exec((await mycel('invite')).out)?.[1]
check(Boolean(invite), 'the sync server makes an invite code')
const A = device(true, { 'Note.md': NOTE, 'Folder/Second.md': 'second\n', 'Picture.png': picture })
type Register = (username: string, password: string, invite?: string) => Promise<unknown>
const session = (A as unknown as { session: { register: Register } }).session
const register = session.register.bind(session)
session.register = (username, password) => register(username, password, invite)
check(await A.boot(), 'signs in and starts')
const sent = async (): Promise<boolean> => (await A.store?.whenAllSent(20_000)) ?? false
check(await sent(), 'and sends its notes')
const held = async (device: Device, note: string): Promise<boolean> =>
  eventually(() => device.vault.text('Note.md') === note && device.vault.text('Folder/Second.md') === 'second\n' && Buffer.from(device.vault.bytes('Picture.png') ?? []).equals(Buffer.from(picture)), 30_000)
const B = device(false)
check((await B.boot()) && (await held(B, NOTE)), 'another device has the notes and the picture')

step('connecting the backup server')
if ((await mycel('backup status')).out.includes('Backed up by')) {
  console.log('connected already; a backup of its own')
  check(Boolean((await backUpNow())?.ok), 'a backup with the notes goes well')
} else {
  const made = /^ {2}(\S+(?:-\S+)+)$/m.exec((await mycelBackup('invite e2e')).out)?.[1]
  check(Boolean(made), 'the backup server makes an invitation')
  const wrong = await mycel('backup connect AAAAA-AAAAA-AAAAA-AAAAA-AAAAA-AAAAA')
  check(wrong.code !== 0, 'a wrong invitation is refused', wrong.out)
  const connected = await mycel(`backup connect ${made ?? ''}`)
  check(connected.code === 0 && connected.out.includes('The password of its repository'), 'the sync server connects with it', connected.out)
  const first = await nextReport(0)
  check(Boolean(first?.ok && first.snapshot), 'the first backup starts by itself and goes well', first)
}

step('a backup with nothing changed, the settings')
check(Boolean((await backUpNow())?.unchanged), 'nothing changed: nothing stored')
for (const [set, says] of [
  ['at 03:30 Europe/Berlin', '03:30 (Europe/Berlin)'],
  ['every 24', 'every 24'],
  ['keep 3 7 5 12 3', '3'],
  ['check 10', '10']
] as const) {
  const { code, out } = await mycel(`backup set ${set}`)
  check(code === 0 && out.includes(says), `backup set ${set}`, out)
}

step('a change, backed up')
const kept = `${NOTE}and changed before the last backup\n`
await A.vault.userWrite('Note.md', kept)
check((await eventually(() => B.vault.text('Note.md') === kept, 15_000)) && (await sent()), 'the change arrives')
const good = await backUpNow()
check(Boolean(good?.ok && good.snapshot && !good.unchanged), 'and is backed up', good)
const status = await mycel('backup status')
console.log(status.out)
check(status.code === 0 && !/FAILED|DAMAGED|WARNING/.test(status.out), 'the status reports no trouble')
const checked = await mycelBackup('server-check')
check(checked.code === 0 && checked.out.includes('restores whole'), 'the whole repository reads and restores', checked.out)

step('something is lost, the server restored')
await A.vault.userCreate('Late.md', 'written after the backup\n')
check(await eventually(() => B.vault.text('Late.md') !== undefined, 15_000), 'a note written after the backup arrives')
await sent()
await B.shutdown()
const laid = await mycelBackup(`server-restore ${good?.snapshot?.slice(0, 8) ?? ''}`)
const folder = /^ {2}(.*restored\/[\w.:-]+\/restore)\s*$/m.exec(laid.out)?.[1]
console.log(laid.out)
check(Boolean(folder), 'the backup is laid out', laid.out)
const from = `backup-server/encrypted-vaults/${folder?.slice(folder.indexOf('restored/')) ?? 'missing'}`
const put = await ssh(`docker compose stop mycel && cp -a '${from}' data/restore && docker compose start mycel`)
check(put.code === 0, 'and copied into the stopped server, which starts again', put.out)
const up = await eventually(async () => (await ssh(`docker compose exec -T mycel node -e 'fetch("http://127.0.0.1:1234/health").then(r=>process.exit(r.ok?0:1),()=>process.exit(1))'`)).code === 0, 60_000)
check(up, 'the server answers')
const after = await ssh('ls data')
check(!/^restore$/m.test(after.out) && /^before-restore-/m.test(after.out), 'the restored state is in place, the old one aside', after.out)

step('the devices after the restore')
const C = device(false)
check((await C.boot()) && (await held(C, kept)), 'a new device gets every note and the picture as backed up')
A.recoveryAnswer = 'device'
check(await eventually(() => A.vault.text('Note.md') === kept && A.vault.text('Late.md') !== undefined && C.vault.text('Late.md') !== undefined, 40_000), 'the device that was further on brings its later note back')
check(Boolean((await backUpNow())?.ok), 'the next backup goes well')

step('cleaning up')
await A.shutdown()
await C.shutdown()
check((await mycel(`user remove ${A.accountId}`)).code === 0, 'the test account is removed')
if (folder) await ssh(`rm -r '${from.replace(/\/restore$/, '')}'`)
console.log('The state before the restore stays in data/before-restore-…')
finish()
