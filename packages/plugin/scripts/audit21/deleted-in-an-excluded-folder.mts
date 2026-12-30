// "Not synced: what the exclude globs match", and since 1.1.22 "a file moved into an excluded folder on one device is moved there on
// the others, and nothing of it syncs from then on" (docs/PHASE4.md). A delete there does: the archive is emptied on the laptop, to
// have the room, and the pictures archived go to the trash on every other device. Up to 1.1.21 a picture moved into the archive
// was not on the laptop there at all.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/deleted-in-an-excluded-folder.mts [1-3]
import { check, delay, duo, end, eventually, exclude, files, move, picture, trash } from './scene.js'

const base = { 'Photo.png': picture(3), 'Note.md': 'note\n', 'C.md': 'c\n', 'Archive/x.md': 'x\n' }

await duo('archived on the Mac, deleted in the archive on Windows', base, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Photo.png', 'Archive/Photo.png')
  await move(mac, 'Note.md', 'Archive/Note.md')
  await eventually(() => files(windows).includes('Archive/Photo.png') && files(windows).includes('Archive/Note.md'), 6_000)
  await delay(800)
  for (const path of ['Archive/Photo.png', 'Archive/Note.md']) if (files(windows).includes(path)) await trash(windows, path)
  await delay(4_000)
  check(files(mac).includes('Archive/Photo.png'), 'EXPECTED: the picture archived on the Mac is still there', files(mac))
  check(files(mac).includes('Archive/Note.md'), 'EXPECTED: the note archived on the Mac is still there', files(mac))
})

await duo('on both before the exclusion was made, deleted on Windows', { 'Archive/Photo.png': picture(3), 'Archive/Note.md': 'note\n', 'C.md': 'c\n' }, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await trash(windows, 'Archive/Photo.png')
  await trash(windows, 'Archive/Note.md')
  await delay(4_000)
  check(files(mac).includes('Archive/Photo.png'), 'EXPECTED: the picture on the Mac is still there', files(mac))
  check(files(mac).includes('Archive/Note.md'), 'EXPECTED: the note on the Mac is still there', files(mac))
})

await duo('archived on the Mac, the whole archive deleted on Windows', base, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Photo.png', 'Archive/Photo.png')
  await eventually(() => files(windows).includes('Archive/Photo.png'), 6_000)
  await delay(800)
  await windows.vault.trashFolder('Archive')
  await delay(4_000)
  check(files(mac).includes('Archive/Photo.png'), 'EXPECTED: the picture archived on the Mac is still there', files(mac))
})

await end()
