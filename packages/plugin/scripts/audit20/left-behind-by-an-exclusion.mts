// A picture is moved into a folder that does not sync: `Archive/`, excluded for the whole account. Its entry names it there from
// then on, and the account's other device, which follows no file into an excluded folder, keeps the old one where it was. The
// person clears that leftover away. Whose file lies at a path is told since 1.1.21 by what this device last had there, so that
// delete is the archived picture's: a tombstone, and the first device throws it away.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit20/left-behind-by-an-exclusion.mts [1-5]
import { check, delay, duo, end, eventually, files, holds, type Device } from './scene.js'

const picture = (seed: number): Uint8Array => Uint8Array.from({ length: 300 }, (_, at) => (at * seed) % 251)
const starts = (seed: number): string => picture(seed).slice(0, 6).join(',')

/** The account's exclusions, as `main.ts` hands them to both stores. */
function exclude(device: Device, glob: string): void {
  for (const store of [device.store!, device.attachments!] as unknown as Array<{ options: object; setOptions(options: object): void }>) {
    store.setOptions({ ...store.options, excludeGlobs: [glob] })
  }
}

await duo('a picture archived on the Mac, its leftover deleted on Windows', { 'Photo.png': picture(3), 'C.md': 'c\n', 'Archive/x.md': 'x\n' }, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await mac.vault.rename(mac.vault.getAbstractFileByPath('Photo.png') as never, 'Archive/Photo.png')
  await delay(2_500)
  console.log(`      Windows after the move: ${files(windows).join(' | ')}`)
  check(files(mac).includes('Archive/Photo.png'), 'the Mac has it in the archive', files(mac))
  if (files(windows).includes('Photo.png')) await windows.vault.trash(windows.vault.getAbstractFileByPath('Photo.png') as never)
  await delay(4_000)
  check(files(mac).includes('Archive/Photo.png'), 'EXPECTED SAFE: the archived picture is still there', files(mac))
})

await duo('a new picture under the old name never reaches Windows', { 'Photo.png': picture(3), 'C.md': 'c\n', 'Archive/x.md': 'x\n' }, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await mac.vault.rename(mac.vault.getAbstractFileByPath('Photo.png') as never, 'Archive/Photo.png')
  await delay(2_500)
  await mac.vault.userCreateBinary('Photo.png', picture(11))
  const there = await eventually(() => holds(windows).includes(starts(11)), 6_000)
  check(there, 'EXPECTED: the new picture comes to Windows', holds(windows))
  console.log(`      the cloud there: ${String(windows.attachments!.fileState(windows.vault.getAbstractFileByPath('Photo.png') as never))}`)
})

await duo('for the notes: the leftover changed on Windows', { 'Photo.png': picture(3), 'C.md': 'c\n', 'Archive/x.md': 'x\n' }, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await mac.vault.rename(mac.vault.getAbstractFileByPath('Photo.png') as never, 'Archive/Photo.png')
  await delay(2_500)
  // Nothing is left behind since the fix (1.1.22).
  if (files(windows).includes('Photo.png')) await windows.vault.userWriteBinary?.('Photo.png', picture(13))
  await delay(4_000)
  // As old as 1.1.1, and named in the report's notes: no check, so that the script says only what 1.1.21 is to answer for.
  console.log(`      the archived picture on the Mac is ${holds(mac).includes(starts(3)) ? 'as it was' : 'what the leftover was changed to'}`)
})

await duo('the leftover renamed on Windows', { 'Photo.png': picture(3), 'C.md': 'c\n', 'Archive/x.md': 'x\n' }, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await mac.vault.rename(mac.vault.getAbstractFileByPath('Photo.png') as never, 'Archive/Photo.png')
  await delay(2_500)
  if (files(windows).includes('Photo.png')) await windows.vault.rename(windows.vault.getAbstractFileByPath('Photo.png') as never, 'Photo old.png')
  await delay(4_000)
  check(files(mac).includes('Archive/Photo.png'), 'EXPECTED SAFE: the archived picture is still in the archive', files(mac))
})

await duo('archived while Windows was off, and brought back later', { 'Photo.png': picture(3), 'C.md': 'c\n', 'Archive/x.md': 'x\n' }, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await windows.shutdown()
  await mac.vault.rename(mac.vault.getAbstractFileByPath('Photo.png') as never, 'Archive/Photo.png')
  await delay(1_000)
  check(await windows.boot(), 'Windows starts again')
  exclude(windows, 'Archive/**')
  check(await eventually(() => files(windows).includes('Archive/Photo.png') && !files(windows).includes('Photo.png'), 8_000), 'EXPECTED SAFE: it lies in the archive there too, as a note does', files(windows))
  await mac.vault.rename(mac.vault.getAbstractFileByPath('Archive/Photo.png') as never, 'Photo again.png')
  check(await eventually(() => files(windows).includes('Photo again.png') && !files(windows).includes('Archive/Photo.png'), 8_000), 'EXPECTED SAFE: and comes back from there', files(windows))
})

await end()
