// Question 1: an exclusion made while things lie there already, one device knowing of it before the other, and taken back.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit22/an-exclusion-that-comes-late.mts [1-5]
import { arrives, check, delay, duo, end, eventually, exclude, files, holds, known, move, picture, says, starts } from './scene.js'

const NOTES = { 'Archive/Plan.md': 'the plan\n', 'Archive/Pic.png': picture(3), 'C.md': 'c\n' }

await duo('the Mac knows it already and deletes there, Windows not yet and writes on', NOTES, async ({ mac, windows }) => {
  exclude(mac, 'Archive/**')
  await mac.vault.trash(mac.vault.file('Archive/Plan.md'))
  await mac.vault.trash(mac.vault.file('Archive/Pic.png'))
  await delay(3_000)
  check(files(windows).includes('Archive/Plan.md') && files(windows).includes('Archive/Pic.png'), 'EXPECTED SAFE: what the Mac deleted in its archive is on Windows still', files(windows))
  await windows.vault.userWrite('Archive/Plan.md', 'the plan\nof Windows\n')
  await delay(2_000)
  exclude(windows, 'Archive/**')
  await delay(1_000)
  check(says(windows, 'of Windows'), 'with what was written on Windows', holds(windows))
  check(!files(mac).includes('Archive/Plan.md'), 'and nothing of it comes back into the archive of the Mac', files(mac))
  check(await arrives(windows, 'C.md', mac), 'the rest syncs', holds(mac))
})

await duo('Windows does not know it yet and deletes there, the Mac does', NOTES, async ({ mac, windows }) => {
  exclude(mac, 'Archive/**')
  await mac.vault.userWrite('Archive/Plan.md', 'the plan\nof the Mac\n')
  await delay(500)
  await windows.vault.trash(windows.vault.file('Archive/Plan.md'))
  await windows.vault.trash(windows.vault.file('Archive/Pic.png'))
  await delay(4_000)
  check(says(mac, 'of the Mac'), 'EXPECTED SAFE: what was written in the archive of the Mac is there still', holds(mac))
  known(files(mac).includes('Archive/Pic.png'), 'and the picture, unchanged since', files(mac))
})

await duo('made while they lie there, each written in on both, and taken back', NOTES, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await mac.vault.userWrite('Archive/Plan.md', 'the plan\nof the Mac\n')
  await windows.vault.userWrite('Archive/Plan.md', 'the plan\nof Windows\n')
  await mac.vault.userWriteBinary('Archive/Pic.png', picture(19))
  await windows.vault.userWriteBinary('Archive/Pic.png', picture(23))
  await delay(1_500)
  check(!says(mac, 'of Windows') && !says(windows, 'of the Mac'), 'each has its own', [holds(mac), holds(windows)])
  for (const device of [mac, windows]) {
    await device.shutdown()
    device.excludeGlobs = []
  }
  check(await mac.boot(), 'the Mac starts again, without it')
  check(await windows.boot(), 'Windows too')
  check(await eventually(() => [mac, windows].every((device) => says(device, 'of the Mac') && says(device, 'of Windows')), 15_000), 'EXPECTED SAFE: both lines are on both', [holds(mac), holds(windows)])
  check(await eventually(() => [mac, windows].every((device) => holds(device).includes(starts(19)) && holds(device).includes(starts(23))), 10_000), 'EXPECTED SAFE: and both pictures', [files(mac), files(windows)])
})

await duo('deleted on Windows while excluded, taken back on the Mac first', NOTES, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await windows.vault.trashFolder('Archive')
  await mac.vault.userWrite('Archive/Plan.md', 'the plan\nof the Mac\n')
  await delay(2_000)
  await mac.shutdown()
  mac.excludeGlobs = []
  check(await mac.boot(), 'the Mac starts again, without it')
  await delay(4_000)
  check(files(windows).every((path) => !path.startsWith('Archive/')), 'nothing comes into the archive of Windows while it is one', files(windows))
  await windows.shutdown()
  windows.excludeGlobs = []
  check(await windows.boot(), 'Windows starts again, without it')
  await delay(5_000)
  check(says(mac, 'of the Mac') && files(mac).includes('Archive/Pic.png'), 'EXPECTED SAFE: the Mac has both', holds(mac))
  check(says(windows, 'of the Mac') && files(windows).includes('Archive/Pic.png'), 'EXPECTED: and Windows again', holds(windows))
})

await duo('only Windows has it; the Mac moves in, out and deletes', { ...NOTES, 'Out.md': 'out\n' }, async ({ mac, windows }) => {
  exclude(windows, 'Archive/**')
  await windows.vault.userCreate('Archive/Out.md', 'something of Windows\n')
  await delay(500)
  await move(mac, 'Out.md', 'Archive/Out.md')
  await delay(3_000)
  check(says(windows, 'something of Windows') && !says(mac, 'something of Windows'), 'EXPECTED SAFE: what Windows has of its own at that place is its own', [holds(mac), holds(windows)])
  await mac.vault.trash(mac.vault.file('Archive/Out.md'))
  await delay(3_000)
  check(says(windows, 'something of Windows'), 'EXPECTED SAFE: and is not deleted with the one of the Mac', holds(windows))
  await move(mac, 'Archive/Plan.md', 'Plan.md')
  check(await eventually(() => files(windows).includes('Plan.md'), 8_000), 'moved out, it is out on Windows', files(windows))
  check(await arrives(mac, 'Plan.md', windows), 'and syncs', holds(windows))
})

await end()
