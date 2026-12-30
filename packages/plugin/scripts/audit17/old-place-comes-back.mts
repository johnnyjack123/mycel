// Audit 17: a shared folder moved while Obsidian was closed ends the share of every note in it, once its old place is a folder
// again by the time the person answers.
//
// Where the folder went is told from the answers in the window of `Moves`, and only when nothing of the folder is left at its
// old place (`Folders.findMovedFolders`, `stayed`). But Mycel itself makes the old place anew: a note somebody added to the
// folder meanwhile is pulled to it at the start, before the window opens, and so is a note deleted by mistake that is brought
// back first. The folder then counts as one that stayed, and each note answered "Moved here - keep this place" as one its
// owner took out of it (`Folders.renamed`, `moveOut`).
//
//  1. for comparison: "Team" moved into "Work" while closed, one note deleted; the others answered first, then that one brought back;
//  2. the same, "Bring it back" pressed first;
//  3. "Team" moved into "Work" while closed; Pia added a note to it meanwhile;
//  4. as 3, but the note was made on the owner's own other device.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit17/old-place-comes-back.mts [1-4]
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit17-old-place-co-'))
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

/** The notes that moved are still the shared folder's. */
async function stillShared({ mac, windows, pia }: Scene, notes: string[]): Promise<void> {
  const inIt = windows.index!.live().filter(({ entry }) => entry.folder !== undefined && notes.some((name) => entry.path.endsWith(`/${name}`)))
  check(inIt.length === notes.length, 'EXPECTED SAFE: every note that moved is still in the shared folder', inIt.map(({ entry }) => entry.path))
  check(await arrives(windows, 'Work/Team/Hub.md', pia), 'EXPECTED SAFE: what the owner writes into one of them still reaches Pia')
  check(place(mac) === 'Work/Team', 'EXPECTED SAFE: the shared folder is where it was moved to', place(mac))
}

for (const first of ['here', 'back'] as const) {
  await round(`one note of it deleted too, ${first === 'here' ? 'the others answered first, for comparison' : '"Bring it back" pressed first'}`, TEAM, async (scene) => {
    const { windows } = scene
    await windows.shutdown()
    await windows.vault.renameFolder('Team', 'Work/Team')
    await windows.vault.trash(windows.vault.file('Work/Team/Log.md'))
    check(await windows.boot(), 'Obsidian starts again on the Windows computer')
    await delay(1_000)
    await press(windows, first)
    await delay(2_000)
    await press(windows, first === 'here' ? 'back' : 'here')
    // Since 1.1.18 a note is asked about only once its folder was: "Bring it back" is offered now.
    if (first === 'back') await press(windows, 'back')
    await delay(4_000)
    await stillShared(scene, ['Hub.md', 'Plan.md'])
  })
}

for (const who of ['pia', 'mac'] as const) {
  await round(`a note added to it meanwhile ${who === 'pia' ? 'by Pia' : "on the owner's Mac"}`, TEAM, async (scene) => {
    const { windows } = scene
    await windows.shutdown()
    await windows.vault.renameFolder('Team', 'Work/Team')
    const there = who === 'pia' ? files(scene.pia)[0].replace(/\/[^/]*$/, '') : 'Team'
    await scene[who].vault.userCreate(`${there}/News.md`, 'something new\n')
    check(await eventually(() => files(scene.mac).includes('Team/News.md') && files(scene.pia).some((path) => path.endsWith('/News.md'))), 'the new note is with both')
    check(await windows.boot(), 'Obsidian starts again on the Windows computer')
    await delay(1_000)
    console.log(`      before any answer: ${files(windows).join(' | ')}`)
    await press(windows, 'here')
    await delay(4_000)
    await stillShared(scene, ['Hub.md', 'Log.md', 'Plan.md'])
  })
}

await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
