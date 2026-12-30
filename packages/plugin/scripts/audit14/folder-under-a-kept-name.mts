// Audit 14: a shared folder that has a name this device cannot give, renamed or moved on this device, is no longer told
// as moving (1.1.14; 1.1.13 told it).
//
// The owner names a shared folder `Team?` on a Mac. A Windows computer cannot: every note in it keeps its place there,
// `Team/...` (`KeptNames`), and the notice says that renaming one here renames it on every device. The folder's record is
// the index's, `Team?`. Since 1.1.14 a folder moving is told by where each note lay *here* (`Folders.folderMoves`: `lay`),
// and `findMovedFolders` measures that against the record's path: `Team/Hub.md` does not lie in `Team?`, so no note of the
// folder counts as having lain in it, and the folder as not moved. Obsidian's event for the folder does not help either:
// it names `Team`, and no record has that path (`followFolderRename`). By `from`, the index's place, it was told.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit14/folder-under-a-kept-name.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit14-folder-name-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit14-folder-name-secret-of-32-chars' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)

/** A vault that refuses `?` in names, as Windows does. */
function refusing(device: Device): Device {
  const vault = device.vault as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
  for (const name of ['rename', 'create', 'createBinary', 'createFolder']) {
    const original = vault[name]
    vault[name] = async (...args: unknown[]) => {
      const path = String(name === 'rename' ? args[1] : args[0])
      if (path.includes('?')) throw new Error(`EINVAL: invalid argument, ${name} '${path}'`)
      return original.apply(vault, args)
    }
  }
  return device
}
const files = (device: Device): string[] => [...device.vault.getMarkdownFiles().map((file) => file.path), ...device.vault.attachmentPaths()].sort()
const place = (device: Device): string => device.index!.liveFolders().map(({ folder }) => folder.path).join(', ')
const text = (device: Device, end: string): string => files(device).filter((path) => path.endsWith(end)).map((path) => device.vault.text(path) ?? '').join('|')
let count = 0

async function round(name: string, macName: string, folderEvent: boolean): Promise<void> {
  count += 1
  console.log(`\n--- ${name}`)
  const mac = new Device(`olga${count}${run}`, true, { 'Team/Hub.md': 'hub\n', 'Team/Log.md': 'log\n', 'Team/plan.png': new Uint8Array(300).fill(7) } as never)
  const windows = refusing(new Device(`olga${count}${run}`, false))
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
    await mac.vault.renameFolder('Team', macName)
    await delay(4_000)
    check(place(windows) === macName, 'the folder has its new name in the index', place(windows))
    const here = macName.includes('?') ? 'Team' : macName
    check(files(windows).every((path) => path.startsWith(`${here}/`)), `on the Windows computer it lies at ${here}`, files(windows))

    // What the notice proposes: renamed there, to a name every device can give.
    await windows.vault.renameFolder(here, 'Crew', { folderEvent })
    await delay(5_000)
    check(place(windows) === 'Crew' && place(mac) === 'Crew', 'EXPECTED SAFE: the shared folder is told to have moved', { windows: place(windows), mac: place(mac), notes: files(windows) })

    await windows.vault.create('Crew/Later.md', 'from Olga\n')
    await pia.vault.create('Shared/Team/New.md', 'from Pia\n')
    await delay(4_000)
    check(files(pia).includes('Shared/Team/Later.md'), 'EXPECTED SAFE: a note the owner adds to the folder reaches Pia', files(pia))
    check(files(windows).includes('Crew/New.md'), 'EXPECTED SAFE: a note Pia adds reaches the folder where it lies now', { windows: files(windows), mac: files(mac) })

    // The owner goes on on the Mac: one note there gets another name.
    const hub = files(mac).find((path) => path.endsWith('/Hub.md')) as string
    await mac.vault.rename(mac.vault.file(hub), hub.replace('Hub.md', 'Start.md'))
    await delay(4_000)
    const start = files(mac).find((path) => path.endsWith('/Start.md')) as string
    await mac.vault.modify(mac.vault.file(start), 'hub\nchanged by Olga\n')
    await delay(4_000)
    check(/changed by Olga/.test(`${text(pia, 'Hub.md')}${text(pia, 'Start.md')}`), 'EXPECTED SAFE: a note renamed in it is still shared', { pia: files(pia), news: mac.folderNews.map((news) => news.kind) })
    console.log(`      Windows: ${files(windows).join(' | ')}\n      Mac:     ${files(mac).join(' | ')}\n      Pia:     ${files(pia).join(' | ')}`)
    console.log(`      the folder's place: Windows ${place(windows)}, Mac ${place(mac)}; news: Mac ${JSON.stringify(mac.folderNews.map((news) => news.kind))}, Windows ${JSON.stringify(windows.folderNews.map((news) => news.kind))}`)
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of devices) await device.shutdown().catch(() => undefined)
  }
}

await round('a name the computer can give, for comparison', 'Group', true)
await round('a name it cannot give, renamed there, Obsidian naming the folder too', 'Team?', true)
await round('the same, Obsidian naming the files alone', 'Team?', false)
await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
