// Audit 14: a shared folder renamed on the Mac, and that rename rolled back on a Windows computer.
//
// Rolling back moves each note and file (`Rollback.moveAll`), and the folder's own record follows because all of them turned
// up together elsewhere (`Folders.findMovedFolders`). To a name the computer could not give, `Team?`, its notes never left
// `Team/` there: moved back, each is told with `lay` equal to `to`, and `folderMoves` leaves those out (1.1.14).
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit14/rollback-of-a-kept-folder.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit14-rollback-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit14-rollback-secret-of-32-characters' }),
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
const place = (device: Device): string => device.index!.liveFolders().map(({ folder }) => folder.path).join(', ')
let count = 0

async function round(name: string, macName: string): Promise<void> {
  count += 1
  console.log(`\n--- ${name}`)
  const mac = new Device(`olga${count}${run}`, true, { 'Team/Hub.md': 'hub\n', 'Team/Log.md': 'log\n', 'Team/plan.png': new Uint8Array(300).fill(7) } as never)
  const windows = refusing(new Device(`olga${count}${run}`, false))
  windows.rollbackClockMarginMs = 0
  const pia = new Device(`pia${count}${run}`, true)
  const devices = [mac, windows, pia]
  // Files are made around the gate here: one the harness's Android fault emptied would be held, which is not looked at.
  for (const device of devices) device.vault.androidFaults(null)
  try {
    for (const device of devices) check(await device.boot(), 'a device starts')
    const code = await mac.contacts!.createCode()
    await pia.contacts!.redeem(code)
    await eventually(() => mac.contacts?.name(pia.accountId) !== undefined && pia.contacts?.name(mac.accountId) !== undefined)
    await delay(500)
    await mac.folders!.share('Team', pia.accountId, 'write', false)
    check(await eventually(() => files(pia).length === 3 && files(windows).length === 3, 20_000), 'the folder is on all three devices', { pia: files(pia), windows: files(windows) })
    await delay(1_500)
    const before = Date.now()
    await delay(300)
    await mac.vault.renameFolder('Team', macName)
    await delay(4_000)
    check(place(windows) === macName, 'the folder has its new name in the index', place(windows))

    const plan = await windows.rollback.plan(before)
    const outcome = await windows.rollback.apply(plan, { backups: [{ label: 'NAS', ok: true }] } as never)
    await delay(5_000)
    check(outcome.problems.length === 0 && files(mac).join() === 'Team/Hub.md,Team/Log.md,Team/plan.png', 'rolled back to before the rename, the notes are at their old place', { problems: outcome.problems, mac: files(mac) })
    check(place(windows) === 'Team' && place(mac) === 'Team', 'EXPECTED SAFE: and so is the shared folder', { windows: place(windows), mac: place(mac) })

    await windows.vault.create('Team/Later.md', 'from Olga\n')
    await pia.vault.create('Shared/Team/New.md', 'from Pia\n')
    await delay(4_000)
    check(files(pia).includes('Shared/Team/Later.md'), 'EXPECTED SAFE: a note the owner adds to the folder reaches Pia', files(pia))
    check(files(windows).includes('Team/New.md') && files(mac).includes('Team/New.md'), 'EXPECTED SAFE: a note Pia adds reaches the folder', { windows: files(windows), mac: files(mac) })
    await mac.vault.rename(mac.vault.file('Team/Hub.md'), 'Team/Start.md')
    await delay(4_000)
    await mac.vault.modify(mac.vault.file('Team/Start.md'), 'hub\nchanged by Olga\n')
    await delay(4_000)
    const reached = files(pia).some((path) => pia.vault.text(path)?.includes('changed by Olga'))
    check(reached, 'EXPECTED SAFE: a note renamed in it is still shared', { pia: files(pia) })
    console.log(`      the folder's place: Windows ${place(windows)}, Mac ${place(mac)}; news: Mac ${JSON.stringify(mac.folderNews.map((news) => news.kind))}, Windows ${JSON.stringify(windows.folderNews.map((news) => news.kind))}`)
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of devices) await device.shutdown().catch(() => undefined)
  }
}

await round('a name the computer can give, for comparison', 'Group')
await round('a name it cannot give', 'Team?')
await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
