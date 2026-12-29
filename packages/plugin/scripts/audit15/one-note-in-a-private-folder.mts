// Audit 15, M1 and M2: a shared folder that is not on this device, and one note of it that lies in a private folder here.
//
// The owner's shared folder is called `Team?` on a Mac. A Windows computer cannot make that folder: the notes made in it on
// the Mac never arrive there. A note that lay in `Inbox` on both, and was moved into `Team?` on the Mac, keeps its place on
// the Windows computer: `Inbox/Idea.md` (`KeptNames`). It is the only note of the folder there, so `Folders.placeHere`
// (1.1.15) goes by it alone:
//  - where the other notes of `Inbox` are newer than the folder's record, they "say nothing", and `Inbox` counts as the
//    shared folder: moved, shared and deleted with it;
//  - where they are older, `placeHere` answers with the record's place, which is no folder here - and one note deleted then
//    still counts as the whole shared folder deleted (`goneFolders`), what 1.1.15 said it had ended.
//
// Rounds 2, 5, 7 and 8 are M1, 3, 4 and 6 are M2, and 1 is for comparison. 7 needs no odd name: a member who keeps the
// folder's notes elsewhere, on a computer that never had the folder. In 8 and 9 the folder does lie here, under the name it
// kept, and is outvoted by what the owner made in it since: renamed there, its record stays behind (audit 14, M1).
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit15/one-note-in-a-private-folder.mts [1-9]
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit15-one-note-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit15-one-note-secret-of-32-characters' }),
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

interface Scene {
  mac: Device
  windows: Device
  pia: Device
  karl: Device | null
}

const only = process.argv[2]
let count = 0

/** `older`: the private notes of `Inbox` were there before the folder was shared. */
async function round(name: string, options: { folder?: string; older: boolean; karl?: boolean }, act: (scene: Scene) => Promise<void>): Promise<void> {
  count += 1
  if (only && only !== String(count)) return
  console.log(`\n--- ${count}: ${name}`)
  const folder = options.folder ?? 'Team?'
  const mac = new Device(`olga${count}${run}`, true, {
    [`${folder}/Hub.md`]: 'hub\n',
    [`${folder}/Log.md`]: 'log\n',
    'Inbox/Idea.md': 'idea\n',
    'Done/Diary.md': 'a private note\n',
    ...(options.older ? { 'Inbox/Bank.md': 'bank\n', 'Inbox/Doctor.md': 'doctor\n' } : {})
  } as never)
  const windows = refusing(new Device(`olga${count}${run}`, false))
  const pia = new Device(`pia${count}${run}`, true)
  const karl = options.karl ? new Device(`karl${count}${run}`, true) : null
  const devices = [mac, windows, pia, ...(karl ? [karl] : [])]
  // Files are made around the gate here: one the harness's Android fault emptied would be held, which is not looked at.
  for (const device of devices) device.vault.androidFaults(null)
  try {
    for (const device of devices) check(await device.boot(), 'a device starts')
    for (const other of [pia, ...(karl ? [karl] : [])]) {
      const code = await mac.contacts!.createCode()
      await other.contacts!.redeem(code)
      await eventually(() => mac.contacts?.name(other.accountId) !== undefined && other.contacts?.name(mac.accountId) !== undefined)
    }
    await delay(500)
    await mac.folders!.share(folder, pia.accountId, 'write', false)
    check(await eventually(() => files(pia).length === 2, 20_000), 'the shared folder is with Pia', files(pia))
    await delay(1_500)
    // Everyday life after that: new notes come into the inbox, and one of its notes goes into the shared folder.
    if (!options.older) {
      await windows.vault.userCreate('Inbox/Bank.md', 'bank\n')
      await windows.vault.userCreate('Inbox/Doctor.md', 'doctor\n')
      await eventually(() => mac.vault.text('Inbox/Doctor.md') === 'doctor\n')
    }
    await mac.vault.rename(mac.vault.file('Inbox/Idea.md'), `${folder}/Idea.md`)
    check(await eventually(() => files(pia).some((path) => path.endsWith('/Idea.md')), 20_000), 'a note of "Inbox" moved into it on the Mac is with Pia', files(pia))
    await delay(2_500)
    console.log(`      Windows: ${files(windows).join(' | ')}; the folder's place in the index: ${place(windows)}`)
    await act({ mac, windows, pia, karl })
    console.log(`      afterwards: Windows ${files(windows).join(' | ')}\n                  Mac ${files(mac).join(' | ')}\n                  Pia ${files(pia).join(' | ')}`)
    console.log(`      the folder's place: ${place(mac) || '(none: its share ended)'}; news: Windows ${news(windows)}, Mac ${news(mac)}, Pia ${news(pia)}`)
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of devices) await device.shutdown().catch(() => undefined)
  }
}

/** Whether what the owner writes into the folder on the Mac still reaches Pia. */
async function stillShared({ mac, pia }: Scene, folder: string): Promise<void> {
  check(place(mac) === folder, 'EXPECTED SAFE: the shared folder is still shared, where it was', place(mac) || '(none: its share ended)')
  const hub = files(mac).find((path) => path.endsWith('/Hub.md')) as string
  await mac.vault.modify(mac.vault.file(hub), 'hub\nmore from Olga\n')
  const reached = await eventually(() => files(pia).some((path) => pia.vault.text(path)?.includes('more from Olga')), 6_000)
  check(reached, 'EXPECTED SAFE: what the owner writes into it still reaches Pia', files(pia))
}

const deleteIdea = async (scene: Scene, folder: string): Promise<void> => {
  const idea = files(scene.windows).find((path) => path.endsWith('/Idea.md')) as string
  await scene.windows.vault.trash(scene.windows.vault.file(idea))
  await delay(4_000)
  await stillShared(scene, folder)
}

// --- M1: the one note deleted
await round('a folder every device can name: the note is deleted, for comparison', { folder: 'Team', older: true }, (scene) => deleteIdea(scene, 'Team'))
await round('"Team?": the note is deleted from "Inbox" on the Windows computer, its other notes older than the share', { older: true }, (scene) => deleteIdea(scene, 'Team?'))

// --- M2: the inbox taken for the shared folder
await round('"Team?": the note is moved from "Inbox" to "Done" there, the other notes of "Inbox" newer', { older: false }, async (scene) => {
  const { mac, windows, pia } = scene
  await windows.vault.rename(windows.vault.file('Inbox/Idea.md'), 'Done/Idea.md')
  await delay(4_000)
  check(place(mac) === 'Team?', 'EXPECTED SAFE: the shared folder stays where it is', place(mac))
  check(files(mac).includes('Team?/Hub.md'), 'EXPECTED SAFE: and so do its notes on the Mac', files(mac))
  const asked = windows.askedMoveIn.length
  await windows.vault.userCreate('Done/Secret.md', 'nobody else should read this\n')
  await delay(4_000)
  check(!files(pia).some((path) => path.endsWith('/Secret.md')), `EXPECTED SAFE: a private note made in "Done" afterwards does not reach Pia (asked first: ${windows.askedMoveIn.length > asked})`, files(pia))
})
await round('"Team?": "Inbox" is renamed there', { older: false }, async (scene) => {
  const { mac, windows, pia } = scene
  windows.moveInAnswer = null
  mac.moveInAnswer = null
  await windows.vault.renameFolder('Inbox', 'Eingang')
  await delay(4_000)
  check(place(mac) === 'Team?' && files(mac).includes('Team?/Hub.md'), 'EXPECTED SAFE: the shared folder stays where it is', { place: place(mac), mac: files(mac) })
  await windows.vault.userCreate('Eingang/Secret.md', 'nobody else should read this\n')
  await delay(4_000)
  check(!files(pia).some((path) => path.endsWith('/Secret.md')), 'EXPECTED SAFE: a private note made in it afterwards does not reach Pia', files(pia))
})
await round('"Team?": "Inbox" is deleted there', { older: false }, async (scene) => {
  await scene.windows.vault.trashFolder('Inbox')
  await delay(4_000)
  await stillShared(scene, 'Team?')
})
await round('"Team?": "Inbox" is shared with someone else there', { older: false, karl: true }, async ({ windows, karl }) => {
  await windows.folders!.share('Inbox', karl!.accountId, 'read', false)
  await delay(5_000)
  check(!files(karl!).some((path) => /\/(Hub|Log)\.md$/.test(path)), 'EXPECTED SAFE: Karl gets none of the notes shared with Pia', files(karl!))
  check(files(karl!).some((path) => path.endsWith('/Bank.md')), 'EXPECTED SAFE: Karl gets the notes of "Inbox"', files(karl!))
})

// --- M1 without any odd name: a member who keeps the notes elsewhere, on a computer that never had the folder itself
count += 1
if (!only || only === String(count)) {
  console.log(`\n--- ${count}: a member put both notes of the folder elsewhere, and deletes one on a new computer of theirs`)
  const olga = new Device(`olga${count}${run}`, true, { 'Team/Hub.md': 'hub\n', 'Team/Log.md': 'log\n' } as never)
  const pia = new Device(`pia${count}${run}`, true)
  const laptop = new Device(`pia${count}${run}`, false)
  const devices = [olga, pia, laptop]
  for (const device of devices) device.vault.androidFaults(null)
  try {
    for (const device of [olga, pia]) check(await device.boot(), 'a device starts')
    await pia.contacts!.redeem(await olga.contacts!.createCode())
    await eventually(() => olga.contacts?.name(pia.accountId) !== undefined && pia.contacts?.name(olga.accountId) !== undefined)
    await delay(500)
    await olga.folders!.share('Team', pia.accountId, 'write', false)
    check(await eventually(() => files(pia).length === 2, 20_000), 'the shared folder is with Pia', files(pia))
    await delay(1_000)
    await pia.vault.createFolder('Projects')
    for (const name of ['Hub.md', 'Log.md']) await pia.vault.rename(pia.vault.file(`Shared/Team/${name}`), `Projects/${name}`)
    await delay(2_500)
    check(await laptop.boot(), 'a device starts')
    check(await eventually(() => files(laptop).length === 2, 20_000), 'on her new laptop both lie where she put them', files(laptop))
    await delay(2_000)
    await laptop.vault.trash(laptop.vault.file('Projects/Hub.md'))
    await delay(4_000)
    check(place(pia) === 'Shared/Team', 'EXPECTED SAFE: she is still in the shared folder', place(pia) || '(left)')
    await olga.vault.modify(olga.vault.file('Team/Log.md'), 'log\nmore from Olga\n')
    check(
      await eventually(() => files(pia).some((path) => pia.vault.text(path)?.includes('more from Olga')), 6_000),
      'EXPECTED SAFE: what Olga writes into the other note still reaches her',
      files(pia)
    )
    console.log(`      Olga ${files(olga).join(' | ')}\n      Pia  ${files(pia).join(' | ')}; news: laptop ${news(laptop)}, Olga ${news(olga)}`)
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of devices) await device.shutdown().catch(() => undefined)
  }
}

// --- M1 where the shared folder does lie here, under the name it kept: more made in it here than it holds, then renamed again
for (const what of ['deleted', 'renamed'] as const) {
  count += 1
  if (only && only !== String(count)) continue
  console.log(`\n--- ${count}: "Team" became "Team?" and later "Team 2026?" on the Mac; ${what === 'deleted' ? 'one of its notes is deleted' : '"Team" is renamed to "Crew"'} on the Windows computer`)
  const mac = new Device(`olga${count}${run}`, true, { 'Team/Hub.md': 'hub\n', 'Team/Log.md': 'log\n' } as never)
  const windows = refusing(new Device(`olga${count}${run}`, false))
  const pia = new Device(`pia${count}${run}`, true)
  const devices = [mac, windows, pia]
  for (const device of devices) device.vault.androidFaults(null)
  try {
    for (const device of devices) check(await device.boot(), 'a device starts')
    await pia.contacts!.redeem(await mac.contacts!.createCode())
    await eventually(() => mac.contacts?.name(pia.accountId) !== undefined && pia.contacts?.name(mac.accountId) !== undefined)
    await delay(500)
    await mac.folders!.share('Team', pia.accountId, 'write', false)
    check(await eventually(() => files(pia).length === 2 && files(windows).length === 2, 20_000), 'the shared folder is on all three', files(pia))
    await delay(1_500)
    await mac.vault.renameFolder('Team', 'Team?')
    check(await eventually(() => place(windows) === 'Team?'), 'named "Team?" on the Mac')
    await delay(2_000)
    for (const name of ['Mine 1.md', 'Mine 2.md', 'Mine 3.md']) await windows.vault.userCreate(`Team/${name}`, 'mine\n')
    await delay(2_000)
    await mac.vault.renameFolder('Team?', 'Team 2026?')
    check(await eventually(() => place(windows) === 'Team 2026?'), 'and "Team 2026?" later')
    await delay(2_000)
    console.log(`      Windows: ${files(windows).join(' | ')}`)
    if (what === 'deleted') await windows.vault.trash(windows.vault.file('Team/Log.md'))
    else await windows.vault.renameFolder('Team', 'Crew')
    await delay(4_000)
    await stillShared({ mac, windows, pia, karl: null }, what === 'deleted' ? 'Team 2026?' : 'Crew')
    console.log(`      afterwards: Windows ${files(windows).join(' | ')}\n                  Mac ${files(mac).join(' | ')}\n                  Pia ${files(pia).join(' | ')}`)
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of devices) await device.shutdown().catch(() => undefined)
  }
}

await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
