// Not a finding: what lies next to the fixes of M1 and M2. What is in an excluded folder is each device's own, whatever the
// account has at that place; a delete there says nothing to anybody else, and nothing of anybody else's is read into it.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/more-about-the-exclusions.mts [1-7]
import { check, delay, duo, end, eventually, exclude, files, holds, move, news, picture, round, says, starts, trash } from './scene.js'

const base = { 'Photo.png': picture(3), 'Note.md': 'note\n', 'C.md': 'c\n', 'Archive/x.md': 'x\n' }
const archived = ['Archive/Photo.png', 'Archive/Note.md']

await duo('another note and picture archived under names the other device has in its archive', base, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Photo.png', 'Archive/Photo.png')
  await move(mac, 'Note.md', 'Archive/Note.md')
  await eventually(() => archived.every((path) => files(windows).includes(path)), 6_000)
  await delay(800)
  for (const path of archived) await trash(windows, path)
  await windows.vault.userCreateBinary('Photo.png', picture(11))
  await windows.vault.userCreate('Note.md', 'the second note\n')
  check(await eventually(() => holds(mac).includes('the second note') && holds(mac).includes(starts(11)), 8_000), 'a new note and picture under the old names reach the Mac', holds(mac))
  await move(windows, 'Photo.png', 'Archive/Photo.png')
  await move(windows, 'Note.md', 'Archive/Note.md')
  await delay(4_000)
  for (const [what, text] of [['the first note', '"note\\n'], ['the second note', 'the second note'], ['the first picture', starts(3)], ['the second picture', starts(11)]]) {
    check(holds(mac).includes(text), `EXPECTED SAFE: ${what} is on the Mac`, holds(mac))
  }
  check(!files(mac).some((path) => ['Photo.png', 'Note.md'].includes(path)), 'EXPECTED: both of the second went into its archive', files(mac))
  check(holds(windows).includes('the second note') && holds(windows).includes(starts(11)), 'EXPECTED SAFE: and Windows has them still', holds(windows))
})

await duo('deleted in the archive while Obsidian was closed, then something of its own under those names, moved out', base, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Photo.png', 'Archive/Photo.png')
  await move(mac, 'Note.md', 'Archive/Note.md')
  await eventually(() => archived.every((path) => files(windows).includes(path)), 6_000)
  await delay(800)
  await windows.shutdown()
  for (const path of archived) await trash(windows, path)
  check(await windows.boot(), 'Windows starts again')
  await delay(1_500)
  check(archived.every((path) => files(mac).includes(path)), 'EXPECTED SAFE: the Mac keeps what was deleted on Windows', files(mac))
  await windows.vault.userCreateBinary('Archive/Photo.png', picture(17))
  await windows.vault.userCreate('Archive/Note.md', 'of Windows alone\n')
  await delay(500)
  await move(windows, 'Archive/Photo.png', 'Photo.png')
  await move(windows, 'Archive/Note.md', 'Note.md')
  await delay(4_000)
  check(archived.every((path) => files(mac).includes(path)), 'EXPECTED SAFE: what the Mac archived stays in its archive', files(mac))
  check(holds(mac).includes('"note\\n') && holds(mac).includes(starts(3)), 'EXPECTED SAFE: as it was', holds(mac))
  check(says(mac, 'of Windows alone') && holds(mac).includes(starts(17)), 'EXPECTED: and what was moved out on Windows is new there', holds(mac))
})

await duo('deleted in the archive on one device, taken out of it on the other', base, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Photo.png', 'Archive/Photo.png')
  await move(mac, 'Note.md', 'Archive/Note.md')
  await eventually(() => archived.every((path) => files(windows).includes(path)), 6_000)
  await delay(800)
  for (const path of archived) await trash(windows, path)
  await delay(800)
  await move(mac, 'Archive/Photo.png', 'Back.png')
  await move(mac, 'Archive/Note.md', 'Back.md')
  check(await eventually(() => holds(windows).includes(`Back.png="${starts(3)}"`) && windows.vault.text('Back.md') === 'note\n', 8_000), 'EXPECTED: both are on Windows again', holds(windows))
  await windows.vault.userWrite('Back.md', 'note\nand more\n')
  check(await eventually(() => mac.vault.text('Back.md') === 'note\nand more\n', 8_000), 'EXPECTED: and sync', holds(mac))
})

await duo('written in the archive, then taken out of it', base, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Note.md', 'Archive/Note.md')
  await eventually(() => files(windows).includes('Archive/Note.md'), 6_000)
  await delay(800)
  await windows.vault.userWrite('Archive/Note.md', 'note\nwritten in the archive on Windows\n')
  await delay(1_000)
  check(!says(mac, 'written in the archive'), 'nothing written there reaches the Mac', holds(mac))
  await move(windows, 'Archive/Note.md', 'Note.md')
  check(await eventually(() => mac.vault.text('Note.md') === 'note\nwritten in the archive on Windows\n', 8_000), 'EXPECTED: out of it, it syncs again, and so does what was written', holds(mac))
})

const team = { 'Team/A.md': 'a\n', 'Team/B.md': 'b\n', 'Own.md': 'own\n' }

await round("the owner's shared folder put into the archive and deleted there", team, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await windows.vault.createFolder('Archive')
  await windows.vault.renameFolder('Team', 'Archive/Team')
  check(await eventually(() => files(mac).includes('Archive/Team/A.md'), 8_000), 'the folder is in the archive on both', files(mac))
  await delay(1_500)
  await windows.vault.trashFolder('Archive/Team')
  await delay(6_000)
  check(['Archive/Team/A.md', 'Archive/Team/B.md'].every((path) => files(mac).includes(path)), 'EXPECTED SAFE: the Mac has its notes still', files(mac))
  check(files(pia).filter((path) => /Team\/[AB]\.md$/.test(path)).length === 2, 'EXPECTED SAFE: and so has Pia', files(pia))
  check(news(pia) === 'accepted' && mac.index!.liveFolders().length === 1, 'EXPECTED SAFE: the share goes on', news(pia))
})

await round('a member has a private note where a shared one was in their archive', { 'Plan.md': 'the plan\n', 'Own.md': 'own\n' }, async ({ mac, pia }) => {
  const docId = mac.index!.docIdForPath('Plan.md') as string
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  check(await eventually(() => files(pia).some((path) => path.endsWith('Plan.md')), 15_000), 'Pia has the note', files(pia))
  await delay(1_000)
  exclude(pia, 'Archive/**')
  await pia.vault.createFolder('Archive')
  await move(pia, files(pia).find((path) => path.endsWith('Plan.md')) as string, 'Archive/Plan.md')
  await delay(1_000)
  await trash(pia, 'Archive/Plan.md')
  await pia.vault.userCreate('Archive/Plan.md', 'nobody is to read this\n')
  await delay(500)
  await mac.vault.userWrite('Plan.md', 'the plan\nchanged by its owner\n')
  await delay(4_000)
  check(pia.vault.text('Archive/Plan.md') === 'nobody is to read this\n', "EXPECTED SAFE: the owner's change does not go into her private note", holds(pia))
  check(!says(mac, 'nobody is to read this'), 'EXPECTED SAFE: nor her text to the owner', holds(mac))
  check((await mac.api.members(docId)).members.length === 1, 'EXPECTED: she is in the note still')
})

await duo('two in the archive renamed there', base, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Photo.png', 'Archive/Photo.png')
  await move(mac, 'Note.md', 'Archive/Note.md')
  await eventually(() => archived.every((path) => files(windows).includes(path)), 6_000)
  await windows.vault.userCreate('Archive/Old.md', 'of Windows alone\n')
  await delay(800)
  await move(mac, 'Archive/Note.md', 'Archive/Old.md')
  await move(mac, 'Archive/Photo.png', 'Archive/Old.png')
  await delay(3_000)
  check(windows.vault.text('Archive/Old.md') === 'of Windows alone\n' && holds(windows).includes('"note\\n') && holds(windows).includes(starts(3)), 'EXPECTED SAFE: Windows has all three', holds(windows))
  for (const path of files(windows).filter((path) => /Archive\/(Note|Old)\.md/.test(path))) await trash(windows, path)
  await delay(3_000)
  check(mac.vault.text('Archive/Old.md') === 'note\n', 'EXPECTED SAFE: and deleting there deletes nothing on the Mac', holds(mac))
})

await end()
