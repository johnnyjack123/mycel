// A shared folder asked about is back only with most of it, told by notes that can be nothing else (1.1.22, `Moves.isBack`). What
// becomes of one whose notes say little - empty ones, from one template -, of one put back in part and answered then, started again
// in between, or whose share ends meanwhile. Whatever happens, no question may be left without a way out, and nothing may be lost.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/folder-back-in-part.mts [1-8]
import { answerFolder, answerNotes, arrives, asked, check, delay, end, eventually, files, holds, isHere, places, round, type Device } from './scene.js'

type MoveAnswer = import('../../src/sync/Moves.js').MoveAnswer

const EMPTIES = { 'Team/A.md': '', 'Team/B.md': '', 'Team/C.md': '', 'Team/Real.md': 'the one that says something\n', 'Mine.md': 'mine\n' }
const FOUR = { 'Team/A.md': 'note a\nof the team\n', 'Team/B.md': 'note b\nof the team\n', 'Team/C.md': 'note c\nof the team\n', 'Team/D.md': 'note d\nof the team\n', 'Mine.md': 'mine\n' }

async function gone(windows: Device, folder = 'Team', to = 'Team 2025'): Promise<void> {
  await windows.shutdown()
  await windows.vault.renameFolder(folder, to)
  check(await windows.boot(), 'Windows starts again')
  await delay(1_200)
  console.log(`      the window asks: ${asked(windows)}`)
}

/** Whatever is still asked, answered with what the window offers first; what it cannot answer so is brought back. */
async function answerAll(device: Device): Promise<void> {
  for (let once = 0; once < 4 && asked(device) !== 'nothing'; once += 1) {
    for (const { path } of [...device.sync!.moves!.folders]) await answerFolder(device, path, (q) => (q.candidates.length > 0 ? isHere(q) : { kind: 'back' }))
    await delay(800)
    await answerNotes(device, (q): MoveAnswer => (q.candidates[0] ? { kind: 'moved', to: q.candidates[0].path, keep: 'here' } : { kind: 'back' }))
    await delay(800)
  }
  check(asked(device) === 'nothing', 'EXPECTED: every question has an answer', asked(device))
}

async function whole(mac: Device, windows: Device, pia: Device, count: number, note: string): Promise<void> {
  check(await eventually(() => holds(mac) === holds(windows), 8_000), 'EXPECTED: both devices have the same', [holds(mac), holds(windows)])
  check(files(mac).length === count, `EXPECTED: ${count} notes, each once`, files(mac))
  check(places(mac) !== '' && places(mac) === places(windows), 'EXPECTED: the folder is still shared', [places(mac), places(windows)])
  const at = files(windows).find((path) => path.endsWith(note)) as string
  check(await arrives(windows, at, pia), 'EXPECTED: what is written on Windows reaches Pia', holds(pia))
  check(await arrives(mac, at, windows), 'EXPECTED: and what is written on the Mac, Windows', holds(windows))
}

for (const folderFirst of [false, true]) {
  await round(`mostly empty notes, the folder moved back in Obsidian, the ${folderFirst ? 'folder' : 'files'} told first`, EMPTIES, async ({ mac, windows, pia, share }) => {
    await share('Team', pia)
    await gone(windows)
    await windows.vault.renameFolder('Team 2025', 'Team', { folderFirst })
    await delay(2_500)
    console.log(`      the window asks: ${asked(windows)}`)
    await answerAll(windows)
    await whole(mac, windows, pia, 5, 'Real.md')
    check(await arrives(windows, 'Team/A.md', pia), 'EXPECTED: an empty one syncs too', holds(pia))
  })
}

await round('mostly empty notes, the folder restored from the trash', EMPTIES, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await windows.shutdown()
  for (const path of files(windows).filter((path) => path.startsWith('Team/'))) windows.vault.offlineDelete(path)
  check(await windows.boot(), 'Windows starts again')
  await delay(1_200)
  console.log(`      the window asks: ${asked(windows)}`)
  for (const [path, text] of Object.entries(EMPTIES)) if (path.startsWith('Team/')) await windows.vault.userCreate(path, text)
  await delay(2_500)
  console.log(`      the window asks: ${asked(windows)}`)
  await answerAll(windows)
  await whole(mac, windows, pia, 5, 'Real.md')
})

await round('two of four put back, then the folder is brought back', FOUR, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await gone(windows)
  await windows.vault['ensureParents']('Team/A.md')
  for (const name of ['A', 'B']) await windows.vault.rename(windows.vault.file(`Team 2025/${name}.md`), `Team/${name}.md`)
  await delay(2_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await answerFolder(windows, 'Team', () => ({ kind: 'back' }))
  await delay(3_000)
  await answerAll(windows)
  console.log(`      Windows: ${holds(windows)}`)
  check(places(mac) === 'Team' && places(windows) === 'Team', 'EXPECTED: the folder is still shared', [places(mac), places(windows)])
  for (const name of ['A', 'B', 'C', 'D']) check(files(mac).includes(`Team/${name}.md`) && files(windows).includes(`Team/${name}.md`), `EXPECTED: ${name} is in it`, [files(mac), files(windows)])
  check(await arrives(windows, 'Team/A.md', pia) && (await arrives(windows, 'Team/C.md', pia)), 'EXPECTED: and syncs', holds(pia))
})

await round('two of four put back, then the folder is at the new place after all', FOUR, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await gone(windows)
  await windows.vault['ensureParents']('Team/A.md')
  for (const name of ['A', 'B']) await windows.vault.rename(windows.vault.file(`Team 2025/${name}.md`), `Team/${name}.md`)
  await delay(2_000)
  await answerFolder(windows, 'Team', (q) => ({ kind: 'moved', to: q.candidates.find((c) => c.path === 'Team 2025')?.path ?? q.candidates[0].path, keep: 'here' }))
  await delay(1_500)
  console.log(`      the window asks: ${asked(windows)}`)
  await answerNotes(windows, (q): MoveAnswer => (q.candidates[0] ? { kind: 'moved', to: q.candidates[0].path, keep: 'server' } : { kind: 'back' }))
  await answerAll(windows)
  await whole(mac, windows, pia, 5, 'C.md')
  for (const name of ['A', 'B', 'C', 'D']) check(files(mac).includes(`Team 2025/${name}.md`), `EXPECTED: ${name} is in it`, files(mac))
})

await round('two of four put back, Obsidian started again, then the other two', FOUR, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await gone(windows)
  await windows.vault['ensureParents']('Team/A.md')
  for (const name of ['A', 'B']) await windows.vault.rename(windows.vault.file(`Team 2025/${name}.md`), `Team/${name}.md`)
  await delay(1_500)
  await windows.shutdown()
  check(await windows.boot(), 'and once more')
  await delay(1_500)
  console.log(`      the window asks: ${asked(windows)}`)
  for (const name of ['C', 'D']) await windows.vault.rename(windows.vault.file(`Team 2025/${name}.md`), `Team/${name}.md`)
  await delay(2_500)
  console.log(`      the window asks: ${asked(windows)}`)
  await answerAll(windows)
  await whole(mac, windows, pia, 5, 'D.md')
  check(places(windows) === 'Team', 'EXPECTED: where it was', places(windows))
})

await round('the share ends while the member is asked, two of four put back', FOUR, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await gone(pia, 'Shared/Team', 'Of the team')
  await pia.vault['ensureParents']('Shared/Team/A.md')
  for (const name of ['A', 'B']) await pia.vault.rename(pia.vault.file(`Of the team/${name}.md`), `Shared/Team/${name}.md`)
  await delay(1_500)
  await mac.folders!.revoke(mac.index!.liveFolders()[0].folderId, pia.accountId)
  await delay(5_000)
  console.log(`      the window asks: ${asked(pia)}`)
  await answerAll(pia)
  await delay(2_000)
  console.log(`      Pia: ${holds(pia)}`)
  for (const name of ['a', 'b', 'c', 'd']) check(files(pia).filter((path) => pia.vault.text(path)?.includes(`note ${name}\n`)).length === 1, `EXPECTED: ${name} is with Pia once`, files(pia))
  await pia.vault.userWrite(files(pia).find((path) => path.endsWith('A.md')) as string, "Pia's own by now\n")
  await delay(3_000)
  check(![mac, windows].some((of) => holds(of).includes("Pia's own")), 'EXPECTED SAFE: hers alone', holds(mac))
  check(await pia.shutdown().then(() => pia.boot()), 'started again')
  await delay(2_000)
  check(asked(pia) === 'nothing', 'EXPECTED: nothing is asked any more', asked(pia))
})

await round('the note is asked about, the folder was answered, and the share ends before the note is', FOUR, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await pia.shutdown()
  await pia.vault.renameFolder('Shared/Team', 'Of the team')
  pia.vault.offlineDelete('Of the team/A.md')
  check(await pia.boot(), 'Pia starts again')
  await delay(1_200)
  console.log(`      the window asks: ${asked(pia)}`)
  await answerFolder(pia, 'Shared/Team', isHere)
  await delay(1_000)
  console.log(`      the window asks: ${asked(pia)}`)
  await mac.folders!.revoke(mac.index!.liveFolders()[0].folderId, pia.accountId)
  await delay(5_000)
  console.log(`      the window asks: ${asked(pia)}`)
  await answerNotes(pia, (): MoveAnswer => ({ kind: 'deleted' }))
  await delay(2_000)
  check(asked(pia) === 'nothing', 'EXPECTED: nothing is asked any more', asked(pia))
  check(files(mac).includes('Team/A.md') && files(windows).includes('Team/A.md'), "EXPECTED SAFE: the owner's is there", files(mac))
  check(['B', 'C', 'D'].every((name) => files(pia).includes(`Of the team/${name}.md`)), 'EXPECTED: Pia has the rest', files(pia))
})

await end()
