// Audit 17: two shared folders renamed while Obsidian was closed, one of them to the name the other had, become one.
//
// `Folders.findMovedFolders` goes through the shared folders one after the other and moves each record by its path
// (`followFolderRename(folder.path, moved)`): every record lying at that path moves. "Team" is taken to "Crew" first; then "Crew"
// is taken to "Crew 2026", and "Team", whose record lies at "Crew" by now, goes along. With Obsidian open each rename is told in
// its order, and both arrive where they belong.
//
//  1. for comparison: "Team", shared first, renamed "Team 2026", and "Crew" renamed "Team";
//  2. "Crew" renamed "Crew 2026", and "Team" renamed "Crew";
//  3. the two swapped.
//
// "Team" is shared with Pia, "Crew" with Quin. Every question of a window about notes moved in is left open.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit17/two-shared-folders-renamed.mts [1-3]
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit17-two-shared-f-'))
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

const NOTES = { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'plan\n', 'Crew/Anna.md': 'anna\n', 'Crew/Bert.md': 'bert\n' }

async function twoFolders(name: string, renames: Array<[string, string]>, team: string, crew: string): Promise<void> {
  await round(name, NOTES, async ({ mac, windows, pia }) => {
    const quin = new Device(`quin${count}${run}`, true)
    quin.vault.androidFaults(null)
    try {
      check(await quin.boot(), 'a device starts')
      await meet(mac, quin)
      await mac.folders!.share('Crew', quin.accountId, 'write', false)
      check(await eventually(() => files(quin).length === 2, 20_000), 'the shared folder "Crew" is with Quin', files(quin))
      await delay(1_500)
      mac.moveInAnswer = null
      windows.moveInAnswer = null
      await windows.shutdown()
      for (const [from, to] of renames) await windows.vault.renameFolder(from, to)
      check(await windows.boot(), 'Obsidian starts again on the Windows computer')
      await delay(1_000)
      await press(windows, 'here')
      await delay(4_000)
      check(place(mac).split(', ').sort().join(', ') === [team, crew].sort().join(', '), `EXPECTED SAFE: the shared folders are "${team}" and "${crew}"`, place(mac))
      for (const [folder, who, whose] of [
        [team, pia, 'Pia'],
        [crew, quin, 'Quin']
      ] as const) {
        const other = who === pia ? quin : pia
        const note = folder === team ? 'Hub.md' : 'Anna.md'
        const at = files(windows).find((path) => path.endsWith(`/${note}`)) as string
        check(at === `${folder}/${note}`, `EXPECTED SAFE: ${note} lies where it was put, in "${folder}"`, at)
        check(await arrives(windows, at, who), `EXPECTED SAFE: what is written into ${note} still reaches ${whose}`)
        await windows.vault.userCreate(`${folder}/For ${whose}.md`, `for ${whose} alone\n`)
        await delay(3_000)
        check(files(who).some((path) => path.endsWith(`/For ${whose}.md`)), `EXPECTED SAFE: a note made in "${folder}" reaches ${whose}`, files(who))
        check(!files(other).some((path) => path.endsWith(`/For ${whose}.md`)), 'EXPECTED SAFE: and not the other one', files(other))
      }
      console.log(`      Quin ${files(quin).join(' | ')}\n      asked about as moved in: ${windows.askedMoveIn.join(', ') || 'nothing'}`)
    } finally {
      await quin.shutdown().catch(() => undefined)
    }
  })
}

await twoFolders('"Team" renamed "Team 2026" and "Crew" renamed "Team", for comparison', [['Team', 'Team 2026'], ['Crew', 'Team']], 'Team 2026', 'Team')
await twoFolders('"Crew" renamed "Crew 2026" and "Team" renamed "Crew"', [['Crew', 'Crew 2026'], ['Team', 'Crew']], 'Crew', 'Crew 2026')
await twoFolders('the two swapped', [['Crew', 'Between'], ['Team', 'Crew'], ['Between', 'Team']], 'Crew', 'Team')

await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
