// Audit 17: a member's copy of a shared folder, moved while Obsidian was closed, is followed nowhere, and nothing says so.
//
// `Folders.findMovedFolders` passes over folders of someone else. With Obsidian open their record follows the folder's rename
// event; for a move answered about later there is none, and the new notice (`not-followed`) is the owner's alone.
//
//  1. for comparison: Pia moves her copy with Obsidian open;
//  2. while Obsidian was closed.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit17/member-moved-while-closed.mts [1-2]
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit17-member-moved-'))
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

for (const closed of [false, true]) {
  await round(`Pia moves her copy of the folder${closed ? ' while Obsidian was closed' : ' with Obsidian open, for comparison'}`, { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'plan\n' }, async ({ mac, pia }) => {
    const there = files(pia)[0].replace(/\/[^/]*$/, '')
    if (closed) await pia.shutdown()
    await pia.vault.renameFolder(there, 'Work/Team')
    if (closed) check(await pia.boot(), 'Obsidian starts again on her computer')
    await delay(1_000)
    if (closed) await press(pia, 'here')
    await delay(3_000)
    await pia.vault.userCreate('Work/Team/From Pia.md', 'from pia\n')
    const reached = await eventually(() => files(mac).some((path) => path.endsWith('/From Pia.md')), 6_000)
    check(reached || pia.folderNews.some(({ kind }) => kind === 'not-followed'), 'EXPECTED SAFE: a note she makes in it reaches Olga, or Pia hears that it does not', news(pia))
    await mac.vault.userCreate('Team/From Olga.md', 'from olga\n')
    await delay(3_000)
  })
}

await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
