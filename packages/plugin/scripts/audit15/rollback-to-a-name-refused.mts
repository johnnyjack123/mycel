// Audit 15, M4: a rollback to a moment when the shared folder had a name this device cannot give moves the folder's record
// there all the same, and none of its notes.
//
// `Rollback.applyLocked` (1.1.15) makes the folder's place first, and leaves the folder where it is when that fails: "A name
// this device cannot give". It never fails: `DocStore.makeFolder` is `ensureFolder`, which swallows every error of
// `createFolder` ("created concurrently, which is all we wanted"). So the record goes to `Team?`, each note stays in `Group`,
// refused, and the shared folder and its notes are apart on every device. From then on what is made in `Group` is not
// shared, and one note deleted there counts as the whole shared folder deleted (M1).
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit15/rollback-to-a-name-refused.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit15-refused-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit15-refused-secret-of-32-characters!' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)

/** A device that refuses `?` in names, as Windows does - in the vault and in the plugin's folder. */
function refusing(device: Device): Device {
  const refuse = (target: Record<string, unknown>, names: string[]): void => {
    for (const method of names) {
      const original = target[method] as (...args: unknown[]) => Promise<unknown>
      target[method] = async (...args: unknown[]) => {
        const path = String(method === 'rename' ? args[1] : args[0])
        if (path.includes('?')) throw new Error(`EINVAL: invalid argument, ${method} '${path}'`)
        return original.apply(target, args)
      }
    }
  }
  refuse(device.vault as unknown as Record<string, unknown>, ['rename', 'create', 'createBinary', 'createFolder'])
  refuse(device.vault.adapter as unknown as Record<string, unknown>, ['write', 'writeBinary', 'mkdir'])
  return device
}
const files = (device: Device): string[] => [...device.vault.getMarkdownFiles().map((file) => file.path), ...device.vault.attachmentPaths()].sort()
const place = (device: Device): string =>
  device
    .index!.liveFolders()
    .map(({ folder }) => folder.path)
    .join(', ')

const mac = new Device(`olga${run}`, true, { 'Team?/Hub.md': 'hub\n', 'Team?/Log.md': 'log\n' } as never)
const windows = refusing(new Device(`olga${run}`, false))
windows.rollbackClockMarginMs = 0
const pia = new Device(`pia${run}`, true)
const devices = [mac, windows, pia]
for (const device of devices) device.vault.androidFaults(null)
try {
  for (const device of devices) check(await device.boot(), 'a device starts')
  await pia.contacts!.redeem(await mac.contacts!.createCode())
  await eventually(() => mac.contacts?.name(pia.accountId) !== undefined && pia.contacts?.name(mac.accountId) !== undefined)
  await delay(500)
  await mac.folders!.share('Team?', pia.accountId, 'write', false)
  check(await eventually(() => files(pia).length === 2, 20_000), 'the shared folder "Team?" is with Pia', files(pia))
  await delay(1_500)
  const before = Date.now()
  await delay(500)
  await mac.vault.renameFolder('Team?', 'Group')
  check(await eventually(() => files(windows).length === 2 && place(windows) === 'Group', 20_000), 'renamed to "Group", it is on the Windows computer too', files(windows))
  await delay(2_000)

  const plan = await windows.rollback.plan(before)
  console.log(`      the plan: folders ${JSON.stringify(plan.folders?.map(({ from, to }) => `${from} -> ${to}`))}`)
  const outcome = await windows.rollback.apply(plan, { backups: [{ label: 'NAS', ok: true }] } as never)
  await delay(4_000)
  console.log(`      what it said: ${outcome.problems.join('; ')}`)
  const inIt = (device: Device): boolean => files(device).every((path) => path.startsWith(`${place(device)}/`))
  check(inIt(mac) && inIt(windows), 'EXPECTED SAFE: the shared folder is where its notes are', { place: place(mac), mac: files(mac), windows: files(windows) })

  await windows.vault.userCreate('Group/Later.md', 'from Olga\n')
  await delay(4_000)
  check(files(pia).includes('Shared/Team/Later.md'), 'EXPECTED SAFE: a note the owner adds to it reaches Pia', files(pia))

  await windows.vault.trash(windows.vault.file('Group/Log.md'))
  await delay(4_000)
  check(place(mac) !== '', 'EXPECTED SAFE: one of its notes deleted does not end the share of the folder', { place: place(mac), pia: files(pia), news: pia.folderNews.map(({ kind }) => kind) })
  console.log(`      Windows ${files(windows).join(' | ')}\n      Mac ${files(mac).join(' | ')}\n      Pia ${files(pia).join(' | ')}`)
} catch (error) {
  check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
}
await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
