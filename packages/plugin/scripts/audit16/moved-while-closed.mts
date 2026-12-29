// Audit 16: a shared folder renamed with the file manager while Obsidian was closed is no longer followed (1.1.15 did).
//
// The notes that moved are told once the person answered in the window of `Moves`; the folder's record then follows them
// (`Folders.findMovedFolders`). Two things 1.1.16 added stand in the way, and nothing says so:
//  - `othersIn` takes a note the folder got since for a sign that something else lay there. Written before the question is
//    answered - "Later", and on with the work -, it is older than the answer, so the folder is "another one";
//  - `rememberPlaces` lets go of the place of a folder under a kept name at the start, before the person was asked: it is no
//    folder any more, and nothing is pending yet.
//
//  1. for comparison: "Team" renamed "Crew" while closed, answered at once;
//  2. answered after a note was made in "Crew";
//  3. "Team" on the Windows computer, "Team?" everywhere else, renamed "Crew" while closed, answered at once.
//
// Since 1.1.18 the window asks about the folder itself first.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit16/moved-while-closed.mts [1-3]
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit16-moved-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit16-moved-secret-of-32-characters--' }),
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

const only = process.argv[2]
let count = 0

async function round(name: string, options: { note?: boolean; kept?: boolean }): Promise<void> {
  count += 1
  if (only && only !== String(count)) return
  console.log(`\n--- ${count}: ${name}`)
  const mac = new Device(`olga${count}${run}`, true, { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'plan\n' } as never)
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
    if (options.kept) {
      await mac.vault.renameFolder('Team', 'Team?')
      check(await eventually(() => place(windows) === 'Team?'), 'renamed "Team?" on the Mac', place(windows))
      await delay(2_500)
      console.log(`      Windows: ${files(windows).join(' | ')}`)
    }

    await windows.shutdown()
    await windows.vault.renameFolder('Team', 'Crew')
    check(await windows.boot(), 'Obsidian starts again on the Windows computer')
    await delay(1_000)
    // Whatever it asks about notes in the folder: they belong there.
    windows.moveInAnswer = 'share'
    if (options.note) {
      await windows.vault.userCreate('Crew/Before.md', 'made before the answer\n')
      await delay(1_500)
    }
    const moves = windows.sync!.moves!
    console.log(`      asked about: ${[...(moves.folders ?? []), ...moves.waiting].map(({ path }) => path).join(', ')}`)
    for (const question of moves.folders ?? []) {
      const [candidate] = question.candidates
      if (candidate) await moves.answerFolder(question, { kind: 'moved', to: candidate.path, keep: 'here' })
    }
    for (const question of moves.waiting) {
      const [candidate] = question.candidates
      if (candidate) await moves.answer(question, { kind: 'moved', to: candidate.path, keep: 'here' })
    }
    await delay(3_000)
    check(place(mac) === 'Crew', 'EXPECTED SAFE: the shared folder is where it was moved to', place(mac))
    await windows.vault.userCreate('Crew/After.md', 'made after the answer\n')
    const reached = await eventually(() => files(pia).some((path) => path.endsWith('/After.md')), 6_000)
    check(reached, 'EXPECTED SAFE: a note made in it afterwards reaches Pia', files(pia))
    console.log(`      Windows ${files(windows).join(' | ')}\n      Mac ${files(mac).join(' | ')}\n      Pia ${files(pia).join(' | ')}`)
    console.log(`      news: Windows ${news(windows)}, Mac ${news(mac)}; asked about as moved in: ${windows.askedMoveIn.join(', ') || 'nothing'}`)

    // And once more: does a restart mend it?
    await windows.shutdown()
    check(await windows.boot(), 'and once more')
    await delay(3_000)
    console.log(`      after another start: the folder's place ${place(windows)}; Pia ${files(pia).join(' | ')}; asked: ${windows.askedMoveIn.join(', ') || 'nothing'}; news: ${news(windows)}`)
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of devices) await device.shutdown().catch(() => undefined)
  }
}

await round('"Team" renamed "Crew" while Obsidian was closed, answered at once, for comparison', {})
await round('the same, answered after a note was made in "Crew"', { note: true })
await round('"Team", which is "Team?" everywhere else, renamed "Crew" while Obsidian was closed', { kept: true })

await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
