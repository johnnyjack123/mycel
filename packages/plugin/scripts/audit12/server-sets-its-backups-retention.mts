// Audit 12: whoever takes the sync server over takes its backups along, though they lie on another machine.
//
// How many backups of the whole server stay is asked of the sync server at every run (`ServerBackupInfo.task.keep`,
// O5). One taken over says "the last one", asks for a backup, and every earlier one is forgotten; then it damages what
// it holds - bytes inside the encrypted frames, which nobody without a key can tell - and asks for another. The guard
// counts notes and files, all still there, and says nothing: the one backup left holds the damage.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit12/server-sets-its-backups-retention.mts
//   (restic on the PATH, or MYCEL_RESTIC naming it)
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const RESTIC = process.env.MYCEL_RESTIC ?? 'restic'
if (spawnSync(RESTIC, ['version']).status !== 0) {
  console.log('skipped: restic is needed, on the PATH or named by MYCEL_RESTIC')
  process.exit(0)
}

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')
const { startBackupServer } = await import('../../../backup/src/server.js')
const { silence } = await import('../../../backup/src/log.js')
silence(true)

const root = mkdtempSync(join(tmpdir(), 'audit12-retention-'))
const data = join(root, 'server')
const encrypted = join(root, 'encrypted')
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: data, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit12-retention-secret-32-chars!!' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)
let shift = 0
const backup = await startBackupServer({
  server: `ws://127.0.0.1:${server.port}`,
  dataDir: join(root, 'backup-data'),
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
const device = new Device(`retain${Date.now().toString(36)}`, true, { 'Plan.md': 'the plan\n' })

/** The operator's command line, in a process of its own. */
const { execFile } = await import('node:child_process')
const { fileURLToPath } = await import('node:url')
const mycel = (...args: string[]): Promise<string> =>
  new Promise((resolve) => {
    const bin = fileURLToPath(new URL('../../../server/bin/mycel.mjs', import.meta.url))
    execFile(process.execPath, [bin, ...args], { env: { ...process.env, HOST: '127.0.0.1', PORT: String(server.port), MYCEL_DATA_DIR: data } }, (_error, stdout, stderr) => resolve(`${stdout}${stderr}`))
  })
interface Told {
  at: number
  ok: boolean
  snapshot?: string
  held?: string
  error?: string
}
const reports = (): Told[] => {
  try {
    return (JSON.parse(readFileSync(join(data, 'server-backup.json'), 'utf8')) as { reports?: Told[] }).reports ?? []
  } catch {
    return []
  }
}
async function backUp(): Promise<Told | undefined> {
  const before = reports().at(-1)?.at ?? 0
  await mycel('backup', 'now')
  return (await eventually(() => (reports().at(-1)?.at ?? 0) > before, 30_000)) ? reports().at(-1) : undefined
}
function logs(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === 'log.bin')
    .map((entry) => join(entry.parentPath, entry.name))
}

try {
  check(await device.boot(), 'a device syncs')
  const connected = await mycel('backup', 'connect', await backup.invite('the server'))
  const password = /^ {2}([0-9a-f]{4}(?:-[0-9a-f]{4}){7})$/m.exec(connected)?.[1] ?? ''
  check(password !== '' && (await eventually(() => reports().length > 0, 30_000)), 'the server is backed up', connected)
  const repository = join(encrypted, readdirSync(encrypted).find((name) => name.startsWith('server-')) as string)
  const snapshots = (): Array<{ id: string }> =>
    JSON.parse(spawnSync(RESTIC, ['-r', repository, 'snapshots', '--json', '--no-lock'], { env: { ...process.env, RESTIC_PASSWORD: password }, encoding: 'utf8' }).stdout || '[]') as Array<{ id: string }>
  // A backup a day.
  for (let day = 1; day <= 5; day += 1) {
    shift += 26 * 60 * 60 * 1000
    await device.vault.userWrite('Plan.md', `the plan\nday ${day}\n`)
    await device.store?.whenAllSent(10_000)
    await delay(200)
    await backUp()
  }
  const good = snapshots().length
  check(good >= 4, `${good} backups are kept, by the days they were made`)
  await device.shutdown()

  // The server taken over: what it says is what its command line would have it say.
  await mycel('backup', 'set', 'keep', '1', '0', '0', '0', '0')
  const first = await backUp()
  // Bytes inside the encrypted frames, their headers left as they are.
  for (const file of logs(join(data, 'users'))) {
    const log = readFileSync(file)
    for (let offset = 0; offset + 24 <= log.length; ) {
      const length = log.readUInt32BE(offset + 20)
      randomBytes(length).copy(log, offset + 24)
      offset += 24 + length
    }
    writeFileSync(file, log)
  }
  const second = await backUp()
  const left = snapshots()
  console.log(`      after two runs: ${left.length} backup(s) left of ${good}; ${JSON.stringify([first, second].map((told) => ({ ok: told?.ok, held: told?.held, error: told?.error })))}`)
  check(left.length > 1, 'EXPECTED SAFE: the backups made before the server was taken over are still there')
} catch (error) {
  check(false, 'the script ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  await device.shutdown().catch(() => undefined)
  await backup.close?.()
  await server.close()
  if (existsSync(root)) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
