// A note and a picture are asked about on Windows - moved to `Old/` in the file manager with Obsidian closed - while the Mac gives
// them another name. Nothing asked about follows a rename (1.1.22); whichever answer is given then, it must come to an end: the
// note at one place on both devices, and syncing. And a place somebody else's file has by then.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/renamed-elsewhere-while-asked.mts [1-6]
import { answerNotes, arrives, asked, check, delay, duo, end, eventually, files, holds, move, picture, starts, type Device } from './scene.js'

type MoveAnswer = import('../../src/sync/Moves.js').MoveAnswer

const NOTES = { 'Plan.md': 'the plan of 2026\nline two\n', 'Plan.png': picture(3), 'Diary.md': 'a day in my life\n', 'Old/x.md': 'x\n' }

async function asking(windows: Device): Promise<void> {
  await windows.shutdown()
  await windows.vault.rename(windows.vault.file('Plan.md'), 'Old/Plan.md')
  await windows.vault.rename(windows.vault.getAbstractFileByPath('Plan.png') as never, 'Old/Plan.png')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
}

const same = (mac: Device, windows: Device): boolean => holds(mac) === holds(windows)

for (const [name, give, want] of [
  ['moved, this place', (to: string): MoveAnswer => ({ kind: 'moved', to, keep: 'here' }), ['Old/Plan.md', 'Old/Plan.png']],
  ['moved, the server\'s place', (to: string): MoveAnswer => ({ kind: 'moved', to, keep: 'server' }), ['New/Plan 2026.md', 'New/Plan 2026.png']],
  ['deleted', (): MoveAnswer => ({ kind: 'deleted' }), null],
  ['brought back', (): MoveAnswer => ({ kind: 'back' }), ['New/Plan 2026.md', 'New/Plan 2026.png']]
] as const) {
  await duo(`renamed on the Mac while asked about, then: ${name}`, NOTES, async ({ mac, windows }) => {
    await asking(windows)
    await move(mac, 'Plan.md', 'New/Plan 2026.md').catch(async () => {
      await mac.vault.createFolder('New')
      await move(mac, 'Plan.md', 'New/Plan 2026.md')
    })
    await move(mac, 'Plan.png', 'New/Plan 2026.png')
    await delay(2_500)
    console.log(`      the window asks: ${asked(windows)}`)
    await answerNotes(windows, (q) => (q.candidates.length > 0 ? give(q.candidates[0].path) : give('')))
    await delay(4_000)
    console.log(`      the window asks: ${asked(windows)}`)
    check(asked(windows) === 'nothing', 'EXPECTED: nothing is asked any more', asked(windows))
    check(await eventually(() => same(mac, windows), 6_000), 'EXPECTED: both have the same', [holds(mac), holds(windows)])
    if (want) {
      for (const path of want) check(files(mac).includes(path) && files(windows).includes(path), `EXPECTED: ${path} is where the answer put it`, files(mac))
      const note = want[0]
      check(await arrives(windows, note, mac), 'EXPECTED: what is written on Windows arrives')
      check(await arrives(mac, note, windows), 'EXPECTED: and the other way')
      await mac.vault.userWriteBinary(want[1], picture(9))
      check(await eventually(() => holds(windows).includes(starts(9)), 6_000), 'EXPECTED: the picture changed on the Mac arrives', holds(windows))
    } else check(!files(mac).some((path) => path.includes('Plan 2026')), 'EXPECTED: gone on the Mac', files(mac))
  })
}

await duo('renamed on the Mac to a name that is taken on Windows by the time of the answer', NOTES, async ({ mac, windows }) => {
  await asking(windows)
  await windows.vault.userCreate('Later.md', 'made on Windows\n')
  await windows.vault.userCreateBinary('Later.png', picture(11))
  await move(mac, 'Plan.md', 'Later.md').catch(() => undefined)
  await move(mac, 'Plan.png', 'Later.png').catch(() => undefined)
  await delay(3_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await answerNotes(windows, () => ({ kind: 'back' }))
  await delay(4_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await answerNotes(windows, (q) => (q.candidates[0] ? { kind: 'moved', to: q.candidates[0].path, keep: 'here' } : { kind: 'back' }))
  await delay(4_000)
  check(asked(windows) === 'nothing', 'EXPECTED: nothing is asked any more', asked(windows))
  check(await eventually(() => same(mac, windows), 8_000), 'EXPECTED: both have the same', [holds(mac), holds(windows)])
  for (const text of ['the plan of 2026', 'made on Windows', starts(3), starts(11)]) {
    check([mac, windows].every((of) => holds(of).includes(text)), `EXPECTED SAFE: ${text} is on both`, [holds(mac), holds(windows)])
  }
})

await duo('another one put at the place on Windows, and that place given to a new one on the Mac', NOTES, async ({ mac, windows }) => {
  await asking(windows)
  await windows.vault.rename(windows.vault.file('Diary.md'), 'Plan.md')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await move(mac, 'Plan.md', 'Plan 2026.md')
  await mac.vault.userCreate('Plan.md', 'the plan of 2027\n')
  await delay(3_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await answerNotes(windows, (q) => {
    const to = q.candidates.find(({ path }) => path.startsWith('Old/'))?.path
    return to === undefined ? null : { kind: 'moved', to, keep: 'here' }
  })
  await delay(5_000)
  console.log(`      the window asks: ${asked(windows)}`)
  check(asked(windows) === 'nothing', 'EXPECTED: nothing is asked any more', asked(windows))
  check(await eventually(() => same(mac, windows), 8_000), 'EXPECTED: both have the same', [holds(mac), holds(windows)])
  for (const text of ['the plan of 2026', 'the plan of 2027', 'a day in my life', starts(3)]) {
    check([mac, windows].every((of) => holds(of).includes(text)), `EXPECTED SAFE: ${text} is on both`, [holds(mac), holds(windows)])
  }
})

await end()
