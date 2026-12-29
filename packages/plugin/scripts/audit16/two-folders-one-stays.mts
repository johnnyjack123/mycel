// Audit 16: a rollback in which a shared folder has to stay lets another shared folder move onto it.
//
// `Rollback.planFolders` sees to it that no two shared folders end in one place - as planned. Applying the plan, a folder
// whose place cannot be made on this device stays where it is (`staying`, 1.1.16), and the others go on by the plan: one that
// goes back to the very place that folder should have left is moved there all the same.
//
// "Alpha?" (Mac only) and "Beta" are both shared with Pia. Beta became "Gamma", then "Alpha?" became "Beta". Rolled back on the
// Windows computer to before that, "Alpha?" cannot be made, and both records say "Beta".
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit16/two-folders-one-stays.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit16-two-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit16-two-folders-secret-of-32-chars-' }),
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
const places = (device: Device): string[] =>
  device
    .index!.liveFolders()
    .map(({ folder }) => folder.path)
    .sort()

const mac = new Device(`olga${run}`, true, { 'Alpha?/A1.md': 'a1\n', 'Alpha?/A2.md': 'a2\n', 'Beta/B1.md': 'b1\n', 'Beta/B2.md': 'b2\n' } as never)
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
  for (const folder of ['Alpha?', 'Beta']) await mac.folders!.share(folder, pia.accountId, 'write', false)
  check(await eventually(() => files(pia).length === 4, 20_000), 'both shared folders are with Pia', files(pia))
  await delay(1_500)
  const before = Date.now()
  await delay(500)
  await mac.vault.renameFolder('Beta', 'Gamma')
  check(await eventually(() => places(windows).includes('Gamma')), '"Beta" became "Gamma"', places(windows))
  await delay(2_000)
  await mac.vault.renameFolder('Alpha?', 'Beta')
  check(await eventually(() => files(windows).length === 4 && places(windows).join() === 'Beta,Gamma', 20_000), '"Alpha?" became "Beta"', files(windows))
  await delay(2_500)

  windows.moveInAnswer = null
  mac.moveInAnswer = null
  const plan = await windows.rollback.plan(before)
  console.log(`      the plan: folders ${JSON.stringify(plan.folders?.map(({ from, to }) => `${from} -> ${to}`))}; leaving ${JSON.stringify(plan.leaving)}`)
  const outcome = await windows.rollback.apply(plan, { backups: [{ label: 'NAS', ok: true }] } as never)
  await delay(4_000)
  console.log(`      what it said: ${outcome.problems.join('; ')}`)
  console.log(`      the folders' places: Windows ${places(windows).join(', ')}; Mac ${places(mac).join(', ')}`)
  check(new Set(places(windows)).size === 2, 'EXPECTED SAFE: the two shared folders are not in one place', places(windows))

  const before2 = files(pia).length
  await windows.vault.userCreate('Beta/Later.md', 'from Olga\n')
  await delay(4_000)
  const got = files(pia).filter((path) => path.endsWith('/Later.md'))
  console.log(`      a note made in "Beta" afterwards: with Pia as ${got.join(', ') || '(nowhere)'} (${before2} notes before)`)
  await windows.vault.trashFolder('Beta')
  await delay(4_000)
  console.log(`      "Beta" deleted then: places ${places(windows).join(', ') || '(none)'}; Pia's news ${JSON.stringify(pia.folderNews.map(({ kind }) => kind))}`)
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
