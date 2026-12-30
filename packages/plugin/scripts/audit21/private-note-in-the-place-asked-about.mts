// `Plan.md` was moved to `Old/` in the file manager with Obsidian closed on Windows, and is asked about; nobody else has it, it is
// private. `Diary.md` is renamed to `Plan.md` in Obsidian meanwhile, and Obsidian is started again before the window is answered.
// What the twentieth audit's L2 was fixed for, a note shared on its own or in a shared folder, holds after a restart; whether the
// same holds for one of the person's own is asked here.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/private-note-in-the-place-asked-about.mts [1-2]
import { answerNotes, asked, check, delay, duo, end, eventually, holds, move, picture, starts } from './scene.js'

const NOTES = { 'Plan.md': 'the plan of 2026\nline two\n', 'Diary.md': 'a day in my life\n', 'Old/x.md': 'x\n' }


await duo('notes: another one renamed to its place, started again, then "moved here"', NOTES, async ({ mac, windows }) => {
  const [plan, diary] = [mac.index!.docIdForPath('Plan.md'), mac.index!.docIdForPath('Diary.md')]
  await windows.shutdown()
  await windows.vault.rename(windows.vault.file('Plan.md'), 'Old/Plan.md')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await windows.vault.rename(windows.vault.file('Diary.md'), 'Plan.md')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await windows.shutdown()
  check(await windows.boot(), 'and once more')
  await delay(2_500)
  console.log(`      the window asks: ${asked(windows)}`)
  console.log(`      Mac: ${holds(mac)}`)
  const wrong = windows.sync!.moves!.waiting.filter((q) => q.path === 'Diary.md' && q.candidates.length === 0)
  check(wrong.length === 0, 'EXPECTED: the window does not take the note renamed for one deleted', asked(windows))
  check(mac.vault.text('Plan.md') === NOTES['Plan.md'], "EXPECTED: the plan is not made the diary on the Mac before anything is answered", holds(mac))
  await answerNotes(windows, (q) => (q.path === 'Plan.md' ? { kind: 'moved', to: 'Old/Plan.md', keep: 'here' } : null))
  await delay(2_500)
  console.log(`      the window asks: ${asked(windows)}`)
  check(mac.index!.docIdForPath('Old/Plan.md') === plan && mac.index!.docIdForPath('Plan.md') === diary, 'EXPECTED: each is the note it was, with its history', {
    old: mac.index!.docIdForPath('Old/Plan.md') === plan,
    diary: mac.index!.docIdForPath('Plan.md') === diary
  })
  const want = `Old/Plan.md="the plan of 2026\\nline two\\n" | Old/x.md="x\\n" | Plan.md="a day in my life\\n"`
  check(await eventually(() => holds(mac) === want && holds(windows) === want, 4_000), 'EXPECTED: both have everything where it was put', { mac: holds(mac), windows: holds(windows) })
})

await duo('pictures: the same', { 'Plan.png': picture(3), 'Diary.png': picture(7), 'Old/x.md': 'x\n' }, async ({ mac, windows }) => {
  await windows.shutdown()
  await move(windows, 'Plan.png', 'Old/Plan.png')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  await move(windows, 'Diary.png', 'Plan.png')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await windows.shutdown()
  check(await windows.boot(), 'and once more')
  await delay(2_500)
  console.log(`      the window asks: ${asked(windows)}`)
  console.log(`      Mac: ${holds(mac)}`)
  const wrong = windows.sync!.moves!.waiting.filter((q) => q.path === 'Diary.png' && q.candidates.length === 0)
  check(wrong.length === 0, 'EXPECTED: the window does not take the picture renamed for one deleted', asked(windows))
  await answerNotes(windows, (q) => (q.path === 'Plan.png' ? { kind: 'moved', to: 'Old/Plan.png', keep: 'here' } : null))
  await delay(2_500)
  const want = `Old/Plan.png="${starts(3)}" | Old/x.md="x\\n" | Plan.png="${starts(7)}"`
  check(await eventually(() => holds(mac) === want && holds(windows) === want, 4_000), 'EXPECTED: both have everything where it was put', { mac: holds(mac), windows: holds(windows) })
})

await end()
