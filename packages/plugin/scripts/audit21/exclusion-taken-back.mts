// Not a finding: an exclusion taken back. What the account still has in there comes to every device again, what one of them deleted
// in there too - no device told the account of that -, and something of a device's own that came to lie there under one of those
// names in the meantime is a note of its own: read into the account's, it would go to whoever that one is shared with.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/exclusion-taken-back.mts [1-2]
import { check, delay, duo, end, eventually, exclude, files, holds, move, news, picture, round, says, starts, trash } from './scene.js'

const base = { 'Photo.png': picture(3), 'Note.md': 'note\n', 'C.md': 'c\n', 'Archive/x.md': 'x\n' }
const archived = ['Archive/Photo.png', 'Archive/Note.md']

await duo('taken back, and both start again', base, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Photo.png', 'Archive/Photo.png')
  await move(mac, 'Note.md', 'Archive/Note.md')
  await eventually(() => archived.every((path) => files(windows).includes(path)), 6_000)
  await delay(800)
  for (const path of archived) await trash(windows, path)
  await windows.vault.userCreate('Archive/New.md', 'made in the archive on Windows\n')
  await mac.vault.userWrite('Archive/Note.md', 'note\nwritten in the archive on the Mac\n')
  await delay(2_000)
  for (const device of [mac, windows]) exclude(device)
  // Counts from the next start, as it always did.
  for (const device of [mac, windows]) {
    await device.shutdown()
    check(await device.boot(), 'a device starts again')
  }
  check(await eventually(() => archived.every((path) => files(windows).includes(path)), 10_000), 'EXPECTED: what was deleted in there on Windows is there again', files(windows))
  check(archived.every((path) => files(mac).includes(path)), 'EXPECTED SAFE: and on the Mac still', files(mac))
  check(await eventually(() => says(windows, 'written in the archive on the Mac'), 10_000), 'EXPECTED: with what was written there meanwhile', holds(windows))
  check(await eventually(() => says(mac, 'made in the archive on Windows'), 10_000), 'EXPECTED: and what was new there on Windows is on the Mac', holds(mac))
})

await round('taken back by a member who has a private note where a shared one is in their archive', { 'Plan.md': 'the plan\n', 'Own.md': 'own\n' }, async ({ mac, pia }) => {
  const docId = mac.index!.docIdForPath('Plan.md') as string
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  check(await eventually(() => files(pia).some((path) => path.endsWith('Plan.md')), 15_000), 'Pia has the note', files(pia))
  exclude(pia, 'Archive/**')
  await pia.vault.createFolder('Archive')
  await move(pia, files(pia).find((path) => path.endsWith('Plan.md')) as string, 'Archive/Plan.md')
  await delay(1_000)
  await trash(pia, 'Archive/Plan.md')
  await delay(500)
  await pia.vault.userCreate('Archive/Plan.md', 'nobody is to read this\n')
  await delay(500)
  exclude(pia)
  await pia.shutdown()
  check(await pia.boot(), 'Pia starts again')
  await delay(6_000)
  check(!says(mac, 'nobody is to read this'), 'EXPECTED SAFE: her private note does not go to the owner of the shared one', holds(mac))
  check(says(pia, 'nobody is to read this') && says(pia, 'the plan'), 'EXPECTED SAFE: she has both', holds(pia))
  console.log(`      asked: ${pia.askedMoveIn.join(', ') || 'nothing'}; news: ${news(pia)}`)
})

await end()
