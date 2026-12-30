// `Archive/` is excluded for the whole account: what lies in it is each device's own. Windows has a picture and a note of its own
// there, `Photo.png` and `Note.md`, that no other device ever saw. On the Mac a picture and a note of those names are moved into
// the archive. Since 1.1.22 a file follows into an excluded folder as a note does - where its place is free. Here it is not, so the
// old one stays behind on Windows, known as the archived one's: deleted there, the one on the Mac goes to the trash (audit 20, M3,
// once more, and for notes as well). And what Windows had in its archive from the start is taken for the Mac's by its place alone.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/name-taken-in-an-excluded-folder.mts [1-4]
import { check, delay, duo, end, eventually, exclude, files, holds, move, picture, starts, trash, type Device } from './scene.js'

const base = { 'Photo.png': picture(3), 'Note.md': 'note\n', 'C.md': 'c\n', 'Archive/x.md': 'x\n' }

/** Both names taken in Windows' own archive, then given on the Mac. */
async function archived({ mac, windows }: { mac: Device; windows: Device }): Promise<void> {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await windows.vault.userCreateBinary('Archive/Photo.png', picture(17))
  await windows.vault.userCreate('Archive/Note.md', 'of Windows alone\n')
  await delay(500)
  await move(mac, 'Photo.png', 'Archive/Photo.png')
  await move(mac, 'Note.md', 'Archive/Note.md')
  await delay(2_500)
  console.log(`      Windows after the move: ${holds(windows)}`)
}

await duo('the leftovers deleted on Windows', base, async (scene) => {
  await archived(scene)
  const { mac, windows } = scene
  for (const path of ['Photo.png', 'Note.md']) if (files(windows).includes(path)) await trash(windows, path)
  await delay(4_000)
  check(files(mac).includes('Archive/Photo.png'), 'EXPECTED SAFE: the picture archived on the Mac is still there', files(mac))
  check(files(mac).includes('Archive/Note.md'), 'EXPECTED SAFE: the note archived on the Mac is still there', files(mac))
  check(holds(windows).includes(starts(17)) && holds(windows).includes('of Windows alone'), 'Windows still has its own two', holds(windows))
})

await duo("Windows' own two in the archive deleted", base, async (scene) => {
  await archived(scene)
  const { mac, windows } = scene
  await trash(windows, 'Archive/Photo.png')
  await trash(windows, 'Archive/Note.md')
  await delay(4_000)
  check(files(mac).includes('Archive/Photo.png'), 'EXPECTED SAFE: the picture archived on the Mac is still there', files(mac))
  check(files(mac).includes('Archive/Note.md'), 'EXPECTED SAFE: the note archived on the Mac is still there', files(mac))
})

await duo('the leftovers renamed on Windows', base, async (scene) => {
  await archived(scene)
  const { mac, windows } = scene
  if (files(windows).includes('Photo.png')) await move(windows, 'Photo.png', 'Photo old.png')
  if (files(windows).includes('Note.md')) await move(windows, 'Note.md', 'Note old.md')
  await delay(4_000)
  check(files(mac).includes('Archive/Photo.png'), 'EXPECTED SAFE: the picture archived on the Mac is still in the archive', files(mac))
  check(files(mac).includes('Archive/Note.md'), 'EXPECTED SAFE: the note archived on the Mac is still in the archive', files(mac))
})

await duo('a new picture and a new note under the old names', base, async (scene) => {
  await archived(scene)
  const { mac, windows } = scene
  await mac.vault.userCreateBinary('Photo.png', picture(11))
  await mac.vault.userCreate('Note.md', 'a new note\n')
  check(await eventually(() => holds(windows).includes(starts(11)), 6_000), 'EXPECTED: the new picture comes to Windows', holds(windows))
  check(await eventually(() => holds(windows).includes('a new note'), 6_000), 'EXPECTED: the new note comes to Windows', holds(windows))
})

await end()
