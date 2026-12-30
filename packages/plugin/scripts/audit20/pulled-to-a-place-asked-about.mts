// A note was moved in the file manager while Obsidian was closed. On the account's other device it was renamed as well, and a new
// note made at its old name. At the start the window asks where the first one went, and the new one is pulled to that old name -
// where this device last had the first. Obsidian reports the file the plugin makes as it does one the person makes, and since
// 1.1.21 a file made at a place asked about is looked at by `Moves.made`: for a note nobody else has, that is the note, back
// (`Moves.back`). The new note's file is then the old note's.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit20/pulled-to-a-place-asked-about.mts [1-7]
import { asked, check, delay, duo, end, eventually, holds, round, type Device } from './scene.js'

const picture = (seed: number): Uint8Array => Uint8Array.from({ length: 300 }, (_, at) => (at * seed) % 251)
const starts = (seed: number): string => picture(seed).slice(0, 6).join(',')

async function same(devices: Array<[string, Device]>, text: string, at: string[]): Promise<void> {
  for (const [label, device] of devices) {
    const where = at.filter((path) => device.vault.text(path) === text || device.vault.bytes(path)?.slice(0, 6).join(',') === text)
    check(where.length === 1, `EXPECTED SAFE: ${label} has it as it was written`, { expected: text, at, got: holds(device) })
  }
}

const NOTES = { 'Plan.md': 'the plan of 2026\nline two\n', 'Old/x.md': 'x\n' }

await duo('moved here while closed; renamed there, a new one made at its name', NOTES, async ({ mac, windows }) => {
  await windows.shutdown()
  await windows.vault.rename(windows.vault.file('Plan.md'), 'Old/Plan.md')
  await mac.vault.rename(mac.vault.file('Plan.md'), 'Plan 2026.md')
  await mac.vault.userCreate('Plan.md', 'the plan of 2027\n')
  await delay(1_500)
  check(await windows.boot(), 'Windows starts again')
  await delay(3_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await same([['the Mac', mac]], 'the plan of 2026\nline two\n', ['Plan 2026.md'])
  await same([['the Mac', mac], ['Windows', windows]], 'the plan of 2027\n', ['Plan.md'])
})

await duo('the same, both online by then: the new one comes while the window waits', NOTES, async ({ mac, windows }) => {
  await windows.shutdown()
  await windows.vault.rename(windows.vault.file('Plan.md'), 'Old/Plan.md')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await mac.vault.rename(mac.vault.file('Plan.md'), 'Plan 2026.md')
  await mac.vault.userCreate('Plan.md', 'the plan of 2027\n')
  await delay(4_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await same([['the Mac', mac]], 'the plan of 2026\nline two\n', ['Plan 2026.md'])
  await same([['the Mac', mac], ['Windows', windows]], 'the plan of 2027\n', ['Plan.md'])
})

await duo('deleted here while closed', NOTES, async ({ mac, windows }) => {
  await windows.shutdown()
  windows.vault.offlineDelete('Plan.md')
  await mac.vault.rename(mac.vault.file('Plan.md'), 'Plan 2026.md')
  await mac.vault.userCreate('Plan.md', 'the plan of 2027\n')
  await delay(1_500)
  check(await windows.boot(), 'Windows starts again')
  await delay(3_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await same([['the Mac', mac]], 'the plan of 2026\nline two\n', ['Plan 2026.md'])
  await same([['the Mac', mac], ['Windows', windows]], 'the plan of 2027\n', ['Plan.md'])
})

await duo('a picture', { 'Plan.png': picture(3), 'Old/x.md': 'x\n' }, async ({ mac, windows }) => {
  await windows.shutdown()
  await windows.vault.rename(windows.vault.getAbstractFileByPath('Plan.png') as never, 'Old/Plan.png')
  await mac.vault.rename(mac.vault.getAbstractFileByPath('Plan.png') as never, 'Plan 2026.png')
  await mac.vault.userCreateBinary('Plan.png', picture(7))
  await delay(1_500)
  check(await windows.boot(), 'Windows starts again')
  await delay(4_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await same([['the Mac', mac]], starts(3), ['Plan 2026.png'])
  await same([['the Mac', mac], ['Windows', windows]], starts(7), ['Plan.png'])
})

await round('in a shared folder', { 'Team/Plan.md': 'the plan of 2026\nline two\n', 'Team/Hub.md': 'hub\n', 'Team/Old/x.md': 'x\n' }, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await windows.shutdown()
  await windows.vault.rename(windows.vault.file('Team/Plan.md'), 'Team/Old/Plan.md')
  await mac.vault.rename(mac.vault.file('Team/Plan.md'), 'Team/Plan 2026.md')
  await mac.vault.userCreate('Team/Plan.md', 'the plan of 2027\n')
  await delay(2_500)
  check(await windows.boot(), 'Windows starts again')
  await eventually(() => false, 4_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await same([['the Mac', mac]], 'the plan of 2026\nline two\n', ['Team/Plan 2026.md'])
  await same([['the Mac', mac], ['Windows', windows]], 'the plan of 2027\n', ['Team/Plan.md'])
  await same([['Pia', pia]], 'the plan of 2027\n', ['Shared/Team/Plan.md'])
})

for (const when of ['before Windows starts', 'while the window waits'] as const) {
  await duo(`for comparison: deleted there, and a new one made, ${when}`, NOTES, async ({ mac, windows }) => {
    await windows.shutdown()
    await windows.vault.rename(windows.vault.file('Plan.md'), 'Old/Plan.md')
    if (when === 'while the window waits') {
      check(await windows.boot(), 'Windows starts again')
      await delay(1_000)
      console.log(`      the window asks: ${asked(windows)}`)
    }
    await mac.vault.trash(mac.vault.file('Plan.md'))
    await mac.vault.userCreate('Plan.md', 'the plan of 2027\n')
    await delay(1_500)
    if (when !== 'while the window waits') check(await windows.boot(), 'Windows starts again')
    await delay(3_000)
    console.log(`      the window asks: ${asked(windows)}`)
    await same([['the Mac', mac], ['Windows', windows]], 'the plan of 2027\n', ['Plan.md'])
    await same([['Windows', windows]], 'the plan of 2026\nline two\n', ['Old/Plan.md'])
  })
}

await end()
