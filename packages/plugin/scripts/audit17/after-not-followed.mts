// Audit 17: a shared folder this device could not follow (1.1.17: "Its notes stay shared") does not stay shared for long.
//
// With Obsidian closed, the owner puts the notes of the shared "Team" into the private "Work" and deletes the empty "Team". Work
// held something else, so it is not taken for the folder, and the notice `not-followed` says that the notes stay shared. The
// folder's record goes on naming "Team", where nothing is:
//  - on the owner's other device the notes left an empty "Team" behind, marked as shared. Deleted there, the share of the whole
//    folder ends (`Folders.goneFolders`, `named`), of the notes in "Work" too;
//  - once somebody adds a note, "Team" is a folder again, and the next rename of one of the notes in "Work" counts as taking it
//    out of its folder (`Folders.renamed`, `moveOut`).
//
//  1. for comparison: nothing more happens;
//  2. the empty folder left on the Mac deleted there;
//  3. Pia adds a note, and one of the notes in "Work" is renamed;
//  4. nothing private in it at all: "Crew" renamed "Crew 2026" and "Team" renamed "Crew", "Team" answered first. The notes of
//     "Crew", not answered yet, count as lying there (`othersIn`), and the folder is weighed only once.
//
// Since 1.1.18 nothing is concluded, and there is no such notice: the person is asked where the folder is, sees what else lies
// in "Work", and says here that it is the folder now.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit17/after-not-followed.mts [1-4]
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit17-after-not-fo-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit17-secret-of-at-least-32-characters' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const files = (device: Device): string[] => [...device.vault.getMarkdownFiles().map((file) => file.path), ...device.vault.attachmentPaths()].sort()
const place = (device: Device): string =>
  device
    .index!.liveFolders()
    .map(({ folder }) => folder.path)
    .join(', ')
const news = (device: Device): string => device.folderNews.map(({ kind }) => kind).join(', ') || 'none'

/** Buttons pressed in the window of moves nobody saw: `here` for "Moved here - keep this place", `deleted`, `back` for "Bring it back". */
async function press(device: Device, what: 'here' | 'deleted' | 'back', only = /./): Promise<void> {
  const moves = device.sync!.moves!
  // Since 1.1.18 the window asks about a shared folder itself first: it is where its notes were found, or, gone without a
  // trace, "Ask about each note".
  for (const question of moves.folders ?? []) {
    const [candidate] = question.candidates
    if ((what === 'here') !== Boolean(candidate) || (candidate && !only.test(question.path))) continue
    const outcome = await moves.answerFolder(question, candidate ? { kind: 'moved', to: candidate.path, keep: 'here' } : { kind: 'apart' })
    console.log(`      window: the folder ${question.path}: ${outcome.text}`)
  }
  for (const question of moves.waiting) {
    const [candidate] = question.candidates
    if (!only.test(question.path) || (what === 'here') !== Boolean(candidate)) continue
    const outcome = await moves.answer(question, what === 'here' ? { kind: 'moved', to: candidate.path, keep: 'here' } : { kind: what })
    console.log(`      window: ${question.path}: ${outcome.text}`)
  }
}

/** Whether what is written into a note on one device arrives on another. */
async function arrives(from: Device, path: string, to: Device): Promise<boolean> {
  const word = Math.random().toString(36).slice(2, 10)
  await from.vault.modify(from.vault.file(path), `${from.vault.text(path)}${word}\n`)
  return eventually(() => files(to).some((at) => to.vault.text(at)?.includes(word)), 6_000)
}

/** Two people made contacts of each other. */
async function meet(one: Device, other: Device): Promise<void> {
  await other.contacts!.redeem(await one.contacts!.createCode())
  await eventually(() => one.contacts?.name(other.accountId) !== undefined && other.contacts?.name(one.accountId) !== undefined)
  await delay(500)
}

interface Scene {
  mac: Device
  windows: Device
  pia: Device
}

const only = process.argv[2]
let count = 0

async function round(name: string, notes: Record<string, string>, act: (scene: Scene) => Promise<void>): Promise<void> {
  count += 1
  if (only && only !== String(count)) return
  console.log(`\n--- ${count}: ${name}`)
  const mac = new Device(`olga${count}${run}`, true, notes as never)
  const windows = new Device(`olga${count}${run}`, false)
  const pia = new Device(`pia${count}${run}`, true)
  const devices = [mac, windows, pia]
  for (const device of devices) device.vault.androidFaults(null)
  try {
    for (const device of devices) check(await device.boot(), 'a device starts')
    await meet(mac, pia)
    await mac.folders!.share('Team', pia.accountId, 'write', false)
    const team = Object.keys(notes).filter((path) => path.startsWith('Team/')).length
    check(await eventually(() => files(pia).length === team && files(windows).length === Object.keys(notes).length, 20_000), 'the shared folder "Team" is on all three', files(pia))
    await delay(1_500)
    await act({ mac, windows, pia })
    console.log(`      Windows ${files(windows).join(' | ')}\n      Mac ${files(mac).join(' | ')}\n      Pia ${files(pia).join(' | ')}`)
    console.log(`      the folder's place: ${place(mac) || '(none: its share ended)'}; news: Windows ${news(windows)}; Mac ${news(mac)}; Pia ${news(pia)}`)
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of devices) await device.shutdown().catch(() => undefined)
  }
}

const TEAM = { 'Team/Hub.md': 'hub\n', 'Team/Log.md': 'log\n', 'Team/Plan.md': 'plan\n', 'Work/Mine.md': 'a private note\n' }

/** Put into "Work" while Obsidian was closed, and answered. */
async function intoWork({ mac, windows, pia }: Scene): Promise<void> {
  // What was private in "Work" is asked about, and stays so.
  mac.moveInAnswer = null
  windows.moveInAnswer = null
  await windows.shutdown()
  for (const name of ['Hub', 'Log', 'Plan']) await windows.vault.rename(windows.vault.file(`Team/${name}.md`), `Work/${name}.md`)
  await windows.vault.trashFolder('Team')
  check(await windows.boot(), 'Obsidian starts again on the Windows computer')
  await delay(1_000)
  await press(windows, 'here')
  await delay(4_000)
  check(place(windows) === 'Work' || windows.folderNews.some(({ kind }) => kind === 'not-followed'), 'the folder is where the owner said, or they hear: its notes stay shared, but "Work" is not', news(windows))
  check(await arrives(windows, 'Work/Log.md', pia), 'and so it is')
}

await round('the notes put into the private "Work" while Obsidian was closed, for comparison', TEAM, async (scene) => {
  await intoWork(scene)
  await scene.windows.vault.rename(scene.windows.vault.file('Work/Hub.md'), 'Work/Start.md')
  await delay(3_000)
  check(await arrives(scene.windows, 'Work/Start.md', scene.pia), 'EXPECTED SAFE: a note of it renamed there stays shared')
})

await round('then the empty "Team" on the Mac deleted', TEAM, async (scene) => {
  const { mac, windows, pia } = scene
  await intoWork(scene)
  check(mac.vault.hasFolder('Team') && files(mac).every((path) => !path.startsWith('Team/')), 'an empty "Team" is left on the Mac', files(mac))
  await mac.vault.trashFolder('Team')
  await delay(4_000)
  check(place(mac) !== '', 'EXPECTED SAFE: the folder is still shared', place(mac) || '(none: its share ended)')
  check(await arrives(windows, 'Work/Log.md', pia), 'EXPECTED SAFE: the notes in "Work" are still shared, as the notice said')
})

await round('then a note added by Pia, and one in "Work" renamed', TEAM, async (scene) => {
  const { windows, pia } = scene
  await intoWork(scene)
  await pia.vault.userCreate(`${files(pia)[0].replace(/\/[^/]*$/, '')}/News.md`, 'something new\n')
  check(await eventually(() => files(windows).some((path) => path.endsWith('/News.md')), 10_000), 'her note is on the Windows computer', files(windows))
  await delay(1_000)
  await windows.vault.rename(windows.vault.file('Work/Hub.md'), 'Work/Start.md')
  await delay(3_000)
  check(await arrives(windows, 'Work/Start.md', pia), 'EXPECTED SAFE: a note of it renamed there stays shared, as before', news(windows))
})

await round('a private "Crew" renamed "Crew 2026" and "Team" renamed "Crew", "Team" answered first', { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'plan\n', 'Crew/Anna.md': 'anna\n' }, async ({ mac, windows }) => {
  await windows.shutdown()
  await windows.vault.renameFolder('Crew', 'Crew 2026')
  await windows.vault.renameFolder('Team', 'Crew')
  check(await windows.boot(), 'Obsidian starts again on the Windows computer')
  await delay(1_000)
  await press(windows, 'here', /Team/)
  await delay(2_000)
  await press(windows, 'here')
  await delay(3_000)
  check(place(mac) === 'Crew', 'EXPECTED SAFE: the shared folder is where it was moved to', place(mac))
})

await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
