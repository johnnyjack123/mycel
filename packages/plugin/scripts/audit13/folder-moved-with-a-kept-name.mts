// Audit 13: a shared folder moved on a device where one of its notes keeps an old name is no longer told as moving.
//
// Since 1.1.13 a note whose new name this device cannot give keeps the old one here (`KeptNames`), and a rename made here
// is told as one from where the *index* has the note (`DocStore.onRename`: `from`), `Team/What now?.md`, not from where it
// lay here, `Team/What now.md`. A shared folder moving is told by where each note lay here (invariant 29,
// `Folders.findMovedFolders`): that note's `from` and `to` no longer end alike, and one such note is enough for the whole
// folder to count as "some of its notes went elsewhere". Obsidian does not always report the folder itself; where it does
// not, the shared folder's record then stays at the old place, for good.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit13/folder-moved-with-a-kept-name.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit13-folder-moved-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit13-folder-moved-secret-of-32-chars' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)

/** A vault that refuses `?` in names, as Windows does. */
function refusing(device: Device): Device {
  const { rename, create } = device.vault
  device.vault.rename = (async (file, path) => {
    if (path.includes('?')) throw new Error(`EINVAL: invalid argument, rename '${file.path}' -> '${path}'`)
    return rename.call(device.vault, file, path)
  }) as typeof rename
  device.vault.create = (async (path, ...rest) => {
    if (path.includes('?')) throw new Error(`EINVAL: invalid argument, open '${path}'`)
    return create.call(device.vault, path, ...rest)
  }) as typeof create
  return device
}
const notes = (device: Device): string[] => device.vault.getMarkdownFiles().map((file) => file.path).sort()

async function round(name: string, renamed: 'What now.md' | 'plan.png' | null): Promise<void> {
  console.log(`\n--- ${name}`)
  const mac = new Device(`olga${name.length}${run}`, true, { 'Team/What now.md': 'the plan\n', 'Team/Hub.md': 'hub\n', 'Team/Log.md': 'log\n', 'Team/plan.png': new Uint8Array([1, 2, 3, 4]) })
  const windows = refusing(new Device(`olga${name.length}${run}`, false))
  const pia = new Device(`pia${name.length}${run}`, true)
  const devices = [mac, windows, pia]
  try {
    for (const device of devices) check(await device.boot(), 'a device starts')
    const code = await mac.contacts!.createCode()
    await pia.contacts!.redeem(code)
    await eventually(() => mac.contacts?.name(pia.accountId) !== undefined && pia.contacts?.name(mac.accountId) !== undefined)
    await delay(500)
    await mac.folders!.share('Team', pia.accountId, 'write', false)
    check(await eventually(() => notes(pia).length === 3 && notes(windows).length === 3, 20_000), 'the folder is on all three devices', { pia: notes(pia), windows: notes(windows) })
    await delay(1_500)
    if (renamed) {
      const at = `Team/${renamed}`
      await eventually(() => windows.vault.getAbstractFileByPath(at) !== null)
      await mac.vault.rename(mac.vault.file(at), at.replace('.', '?.'))
      await delay(2_000)
      check(windows.vault.getAbstractFileByPath(at) !== null, 'the Windows computer keeps the old name')
    }
    // The owner moves the whole folder in Obsidian on the Windows computer, which reports the files alone.
    await windows.vault.renameFolder('Team', 'Work/Team', { folderEvent: false })
    await delay(4_000)
    const place = (device: Device): string => device.index!.liveFolders().map(({ folder }) => folder.path).join(', ')
    check(place(windows) === 'Work/Team', 'EXPECTED SAFE: the shared folder is told to have moved', { windows: place(windows), mac: place(mac), notes: notes(windows) })
    // Pia adds a note: it belongs beside the others.
    await pia.vault.create('Shared/Team/New.md', 'from Pia\n')
    await delay(3_000)
    check(notes(windows).includes('Work/Team/New.md'), 'EXPECTED SAFE: a note Pia adds lands in the folder where it lies now', { windows: notes(windows), mac: notes(mac) })
    // The owner moves the folder on.
    await windows.vault.renameFolder('Work/Team', 'Archive/Team', { folderEvent: true })
    await delay(4_000)
    await windows.vault.create('Archive/Team/Later.md', 'from Olga\n')
    await windows.vault.modify(windows.vault.file('Archive/Team/Hub.md'), 'hub\nchanged by Olga\n')
    await delay(4_000)
    check(notes(pia).includes('Shared/Team/Later.md'), 'EXPECTED SAFE: a note the owner adds to the folder reaches Pia', { pia: notes(pia) })
    check((pia.vault.text('Shared/Team/Hub.md') ?? '').includes('changed by Olga'), 'EXPECTED SAFE: what the owner writes in the folder reaches Pia')
    console.log(`      Windows: ${notes(windows).join(' | ')}\n      Mac:     ${notes(mac).join(' | ')}\n      Pia:     ${notes(pia).join(' | ')}`)
    console.log(`      the folder's place: Windows ${place(windows)}, Mac ${place(mac)}; asked to move in: ${JSON.stringify(windows.askedMoveIn)}`)
    await windows.shutdown()
    check(await windows.boot(), 'the Windows computer starts again')
    await delay(4_000)
    console.log(`      after a restart - Windows: ${notes(windows).join(' | ')}; news ${JSON.stringify(windows.folderNews)}`)
  } catch (error) {
    check(false, 'the script ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of devices) await device.shutdown().catch(() => undefined)
  }
}

await round('no kept name, for comparison', null)
await round('one note under a kept name', 'What now.md')
await round('one picture under a kept name', 'plan.png')
await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
