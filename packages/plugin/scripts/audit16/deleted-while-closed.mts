// Audit 16: one note of a shared folder deleted while Obsidian was closed can still end the share of the whole folder.
//
// `Folders.goneFolders` (1.1.16) counts a delete only when the note "lay in the folder here": `inside(change.path, mount)`.
// For a delete Obsidian reported that is where the file lay. For one nobody saw - the file removed while Obsidian was closed,
// and "Deleted" pressed in the window of `Moves` - `DocStore.deleteUnseen` tells the *index's* path, wherever the file lay.
// And the folder counts as gone when it is no folder at its record's place.
//
//  1. for comparison: a note deleted unseen, the folder where it always was;
//  2. no odd name: the whole folder moved into another with the file manager, and one of its notes deleted there. The window
//     offers "All: keep this device's places" for the notes that moved; the one deleted is still open then, and counts as one
//     that stayed (`findMovedFolders`), so the folder's record does not follow. "Deleted" on the last card then ends the share;
//  3. the way of the fifteenth audit's M1, by another door: `Team?` cannot be made on the Windows computer, its one note there
//     lies in `Inbox`, and is deleted while Obsidian is closed;
//  4. as 2, "Deleted" pressed first, the moved notes still waiting for their answer.
//
// Since 1.1.18 the window asks about the folder itself first, in 2 and 4, and about its notes once that is answered: "all"
// says there that it is where its notes were found, and "Deleted" is offered for the one note only afterwards.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit16/deleted-while-closed.mts [1-4]
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit16-unseen-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit16-unseen-secret-of-32-characters-' }),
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
const place = (device: Device): string =>
  device
    .index!.liveFolders()
    .map(({ folder }) => folder.path)
    .join(', ')
const news = (device: Device): string => JSON.stringify(device.folderNews.map(({ kind }) => kind))

/** A button pressed in the window: `deleted`, or `all` for "All: keep this device's places". */
async function press(device: Device, what: 'all' | 'deleted'): Promise<void> {
  const moves = device.sync!.moves!
  for (const question of what === 'all' ? (moves.folders ?? []) : []) {
    const [candidate] = question.candidates
    if (candidate) console.log(`      window: the folder ${question.path}: ${(await moves.answerFolder(question, { kind: 'moved', to: candidate.path, keep: 'here' })).text}`)
  }
  for (const question of moves.waiting) {
    const [candidate] = question.candidates
    if (what === 'all' ? !candidate : candidate) continue
    const outcome = await moves.answer(question, what === 'all' ? { kind: 'moved', to: candidate.path, keep: 'here' } : { kind: 'deleted' })
    console.log(`      window: ${question.path}: ${outcome.text}`)
  }
}

interface Scene {
  mac: Device
  windows: Device
  pia: Device
}

const only = process.argv[2]
let count = 0

async function round(name: string, notes: Record<string, string>, folder: string, act: (scene: Scene) => Promise<void>): Promise<void> {
  count += 1
  if (only && only !== String(count)) return
  console.log(`\n--- ${count}: ${name}`)
  const mac = new Device(`olga${count}${run}`, true, notes as never)
  const windows = refusing(new Device(`olga${count}${run}`, false))
  const pia = new Device(`pia${count}${run}`, true)
  const devices = [mac, windows, pia]
  for (const device of devices) device.vault.androidFaults(null)
  try {
    for (const device of devices) check(await device.boot(), 'a device starts')
    await pia.contacts!.redeem(await mac.contacts!.createCode())
    await eventually(() => mac.contacts?.name(pia.accountId) !== undefined && pia.contacts?.name(mac.accountId) !== undefined)
    await delay(500)
    await mac.folders!.share(folder, pia.accountId, 'write', false)
    check(await eventually(() => files(pia).length === 3, 20_000), 'the shared folder is with Pia', files(pia))
    await delay(2_000)
    await act({ mac, windows, pia })
    console.log(`      afterwards: Windows ${files(windows).join(' | ')}\n                  Mac ${files(mac).join(' | ')}\n                  Pia ${files(pia).join(' | ')}`)
    console.log(`      the folder's place: ${place(mac) || '(none: its share ended)'}; news: Windows ${news(windows)}, Mac ${news(mac)}, Pia ${news(pia)}`)
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of devices) await device.shutdown().catch(() => undefined)
  }
}

/** Whether what the owner writes into the folder on the Mac still reaches Pia. */
async function stillShared({ mac, pia }: Scene): Promise<void> {
  check(place(mac) !== '', 'EXPECTED SAFE: the folder is still shared', place(mac) || '(none: its share ended)')
  const hub = files(mac).find((path) => path.endsWith('/Hub.md')) as string
  await mac.vault.modify(mac.vault.file(hub), 'hub\nmore from Olga\n')
  const reached = await eventually(() => files(pia).some((path) => pia.vault.text(path)?.includes('more from Olga')), 6_000)
  check(reached, 'EXPECTED SAFE: what the owner writes into it still reaches Pia', files(pia))
}

const TEAM = { 'Team/Hub.md': 'hub\n', 'Team/Log.md': 'log\n', 'Team/Plan.md': 'plan\n', 'Work/Mine.md': 'a private note\n' }

await round('one note deleted while Obsidian was closed, for comparison', TEAM, 'Team', async (scene) => {
  const { windows } = scene
  await windows.shutdown()
  await windows.vault.trash(windows.vault.file('Team/Log.md'))
  check(await windows.boot(), 'Obsidian starts again on the Windows computer')
  await delay(1_000)
  await press(windows, 'deleted')
  await delay(3_000)
  await stillShared(scene)
})

await round('the folder moved into "Work" while Obsidian was closed, and one note of it deleted', TEAM, 'Team', async (scene) => {
  const { windows } = scene
  await windows.shutdown()
  await windows.vault.renameFolder('Team', 'Work/Team')
  await windows.vault.trash(windows.vault.file('Work/Team/Log.md'))
  check(await windows.boot(), 'Obsidian starts again on the Windows computer')
  await delay(1_000)
  await press(windows, 'all')
  await delay(3_000)
  console.log(`      after "All: keep this device's places": the folder's place ${place(windows)}`)
  check(place(windows) !== '', 'the folder is still shared then')
  await press(windows, 'deleted')
  await delay(3_000)
  await stillShared(scene)
})

await round('"Team?": its one note on the Windows computer, in "Inbox", deleted while Obsidian was closed', { 'Team?/Hub.md': 'hub\n', 'Team?/Log.md': 'log\n', 'Team?/Plan.md': 'plan\n', 'Inbox/Idea.md': 'idea\n', 'Inbox/Bank.md': 'bank\n' }, 'Team?', async (scene) => {
  const { mac, windows, pia } = scene
  await mac.vault.rename(mac.vault.file('Inbox/Idea.md'), 'Team?/Idea.md')
  check(await eventually(() => files(pia).length === 4, 20_000), 'a note of "Inbox" moved into it on the Mac is with Pia', files(pia))
  await delay(2_500)
  console.log(`      Windows: ${files(windows).join(' | ')}`)
  await windows.shutdown()
  await windows.vault.trash(windows.vault.file('Inbox/Idea.md'))
  check(await windows.boot(), 'Obsidian starts again on the Windows computer')
  await delay(1_000)
  await press(windows, 'deleted')
  await delay(3_000)
  await stillShared(scene)
})

await round('as 2, "Deleted" pressed before the others are answered', TEAM, 'Team', async (scene) => {
  const { windows } = scene
  await windows.shutdown()
  await windows.vault.renameFolder('Team', 'Work/Team')
  await windows.vault.trash(windows.vault.file('Work/Team/Log.md'))
  check(await windows.boot(), 'Obsidian starts again on the Windows computer')
  await delay(1_000)
  await press(windows, 'deleted')
  await delay(3_000)
  console.log(`      after "Deleted": the folder's place ${place(windows) || '(none: its share ended)'}`)
  await press(windows, 'all')
  await delay(3_000)
  await press(windows, 'deleted')
  await delay(3_000)
  await stillShared(scene)
})

await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
