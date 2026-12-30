// Question 1, whole folders in and out of the archive: with a leftover, a device closed meanwhile, deleted or moved by hand while
// Obsidian was closed, and Obsidian naming only the folder when one is deleted.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit22/folders-in-and-out-of-the-archive.mts [1-6]
import { asked, check, delay, duo, end, eventually, exclude, files, holds, known, move, picture, says, starts } from './scene.js'

const NOTES = { 'Projects/A.md': 'a\n', 'Projects/B.md': 'b\n', 'Projects/Pic.png': picture(3), 'C.md': 'c\n', 'Archive/x.md': 'x\n' }

await duo('Windows closed meanwhile, with something of its own at one of the places', NOTES, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await windows.vault.userCreate('Archive/Projects/A.md', 'own a\n')
  await delay(500)
  await windows.shutdown()
  await move(mac, 'Projects', 'Archive/Projects')
  await delay(3_000)
  check(await windows.boot(), 'Windows starts again')
  await delay(4_000)
  console.log(`      Windows, archived: ${holds(windows)}; asked: ${asked(windows)}`)
  check(says(windows, 'own a'), 'its own is there', holds(windows))
  await move(mac, 'Archive/Projects', 'Projects')
  check(await eventually(() => ['Projects/A.md', 'Projects/B.md', 'Projects/Pic.png'].every((path) => files(windows).includes(path)), 10_000), 'EXPECTED: the folder is out on Windows, whole', files(windows))
  check(windows.vault.text('Archive/Projects/A.md') === 'own a\n' && windows.vault.text('Projects/A.md') === 'a\n', 'its own stays in the archive, each with its text', holds(windows))
  check(!says(mac, 'own a'), 'and comes to nobody', holds(mac))
})

await duo('deleted on Windows by hand while Obsidian was closed, then taken out on the Mac', NOTES, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Projects', 'Archive/Projects')
  await eventually(() => files(windows).includes('Archive/Projects/Pic.png') && files(windows).includes('Archive/Projects/A.md'), 8_000)
  await delay(1_000)
  await windows.shutdown()
  for (const path of ['Archive/Projects/A.md', 'Archive/Projects/B.md', 'Archive/Projects/Pic.png']) windows.vault.offlineDelete(path)
  await move(mac, 'Archive/Projects', 'Projects')
  await delay(3_000)
  check(await windows.boot(), 'Windows starts again')
  await delay(5_000)
  console.log(`      asked on Windows: ${asked(windows)}`)
  check(files(windows).includes('Projects/Pic.png'), 'the picture is on Windows again', files(windows))
  known(['Projects/A.md', 'Projects/B.md'].every((path) => files(windows).includes(path)), 'and so are the notes, without a question (L1)', files(windows))
  check(['Projects/A.md', 'Projects/B.md', 'Projects/Pic.png'].every((path) => files(mac).includes(path)), 'and on the Mac', files(mac))
})

await duo('edited on Windows by another app while it was closed and the folder was archived', NOTES, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await delay(500)
  await windows.shutdown()
  windows.vault.offlineWrite('Projects/A.md', 'a\nwritten while closed\n')
  windows.vault.offlineWriteBinary('Projects/Pic.png', picture(11))
  await move(mac, 'Projects', 'Archive/Projects')
  await delay(3_000)
  check(await windows.boot(), 'Windows starts again')
  await delay(5_000)
  console.log(`      Windows: ${holds(windows)}; asked: ${asked(windows)}`)
  check(says(windows, 'written while closed') && holds(windows).includes(starts(11)), 'both edits are on Windows', holds(windows))
  await move(mac, 'Archive/Projects', 'Projects')
  check(await eventually(() => says(mac, 'written while closed') && holds(mac).includes(starts(11)), 10_000), 'EXPECTED: out again, both are on the Mac', holds(mac))
})

await duo('the archived folder deleted on Windows, Obsidian naming only the folder; one of that name made and moved out', NOTES, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Projects', 'Archive/Projects')
  await eventually(() => files(windows).includes('Archive/Projects/Pic.png') && files(windows).includes('Archive/Projects/A.md'), 8_000)
  await delay(1_000)
  await windows.vault.trashFolder('Archive/Projects', { filesReported: false })
  await delay(1_000)
  await windows.vault.userCreate('Archive/Projects/A.md', 'another a\n')
  await windows.vault.userCreateBinary?.('Archive/Projects/Pic.png', picture(17))
  await delay(1_000)
  await move(windows, 'Archive/Projects/A.md', 'Mine.md')
  await delay(4_000)
  check(await eventually(() => mac.vault.text('Mine.md') === 'another a\n', 6_000), 'EXPECTED: the new one is a note of its own on the Mac', holds(mac))
  check(mac.vault.text('Archive/Projects/A.md') === 'a\n', 'EXPECTED: the archived one is where it was', holds(mac))
})

await duo('moved into the archive by hand on Windows while Obsidian was closed', NOTES, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await delay(500)
  await windows.shutdown()
  windows.vault.offlineDelete('C.md')
  windows.vault.offlineWrite('Archive/C.md', 'c\n')
  check(await windows.boot(), 'Windows starts again')
  await delay(4_000)
  console.log(`      asked on Windows: ${asked(windows)}`)
  check(files(mac).includes('C.md') && files(windows).includes('Archive/C.md'), 'nothing is gone before the person answered', [files(mac), files(windows)])
})

await duo('moved in on one device and out on the other within the same moment, and a delete right after it is out', NOTES, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Projects', 'Archive/Projects')
  await eventually(() => files(windows).includes('Archive/Projects/Pic.png') && files(windows).includes('Archive/Projects/A.md'), 8_000)
  await delay(1_000)
  await move(windows, 'Archive/Projects', 'Back')
  await windows.vault.trash(windows.vault.file('Back/A.md'))
  await windows.vault.trash(windows.vault.file('Back/Pic.png'))
  await delay(6_000)
  const gone = (path: string): boolean => !files(mac).includes(path) && !files(windows).includes(path)
  check(gone('Back/A.md') && gone('Back/Pic.png') && !says(mac, 'a\n'), 'EXPECTED: a delete outside is a delete everywhere', [files(mac), files(windows)])
  check(files(mac).includes('Back/B.md') && files(windows).includes('Back/B.md'), 'the rest is out on both', [files(mac), files(windows)])
})

await end()
