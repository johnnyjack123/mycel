// Question 1. A note shared with Pia is put into an excluded folder by its owner, who writes on in it: "what is in them reaches none
// of your other devices", and nobody else. Pia then changes her copy, which has nothing to do with what the owner wrote.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit22/private-text-in-an-archived-shared-note.mts [1-6]
import { check, delay, duo, end, eventually, exclude, files, holds, move, round, says } from './scene.js'

const NOTES = { 'Plan.md': 'line one\n\nline two\n\nline three\n', 'Archive/x.md': 'x\n' }

await round('an own note shared with Pia, archived, written on in the archive; Pia writes', NOTES, async ({ mac, windows, pia }) => {
  const docId = mac.index!.docIdForPath('Plan.md') as string
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  check(await eventually(() => files(pia).some((path) => path.endsWith('Plan.md')), 15_000), 'Pia has the note', files(pia))
  await delay(1_500)
  const at = files(pia).find((path) => path.endsWith('Plan.md')) as string
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Plan.md', 'Archive/Plan.md')
  await delay(2_000)
  await mac.vault.userWrite('Archive/Plan.md', `${mac.vault.text('Archive/Plan.md')}\nwhat nobody else is to read\n`)
  await delay(3_000)
  check(!says(windows, 'what nobody else') && !says(pia, 'what nobody else'), 'written in the archive it is with nobody', [holds(windows), holds(pia)])
  await pia.vault.userWrite(at, `${pia.vault.text(at)}\nPia adds a line\n`)
  await delay(5_000)
  check(!says(pia, 'what nobody else'), "EXPECTED: what was written in the archive is not with Pia after she wrote", holds(pia))
  check(!says(windows, 'what nobody else'), "EXPECTED: nor on the owner's other device", holds(windows))
})

await round('the same, the Mac restarted before Pia writes', NOTES, async ({ mac, windows, pia }) => {
  const docId = mac.index!.docIdForPath('Plan.md') as string
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  check(await eventually(() => files(pia).some((path) => path.endsWith('Plan.md')), 15_000), 'Pia has the note', files(pia))
  await delay(1_500)
  const at = files(pia).find((path) => path.endsWith('Plan.md')) as string
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Plan.md', 'Archive/Plan.md')
  await delay(2_000)
  await mac.vault.userWrite('Archive/Plan.md', `${mac.vault.text('Archive/Plan.md')}\nwhat nobody else is to read\n`)
  await delay(500)
  await mac.shutdown()
  await mac.boot()
  await delay(3_000)
  await pia.vault.userWrite(at, `${pia.vault.text(at)}\nPia adds a line\n`)
  await delay(5_000)
  check(!says(pia, 'what nobody else'), "EXPECTED: what was written in the archive is not with Pia after she wrote", holds(pia))
  check(!says(windows, 'what nobody else'), "EXPECTED: nor on the owner's other device", holds(windows))
})

await round("a note of a shared folder, the whole folder archived; Pia writes", { 'Team/A.md': 'a one\n\na two\n', 'Team/B.md': 'b\n', 'Archive/x.md': 'x\n' }, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  const at = files(pia).find((path) => path.endsWith('A.md')) as string
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Team', 'Archive/Team')
  await delay(6_000)
  check(files(mac).includes('Archive/Team/A.md') && mac.index!.liveFolders().length === 1, 'the folder is archived, its share goes on', files(mac))
  await mac.vault.userWrite('Archive/Team/A.md', `${mac.vault.text('Archive/Team/A.md')}\nwhat nobody else is to read\n`)
  await delay(3_000)
  await pia.vault.userWrite(at, `${pia.vault.text(at)}\nPia adds a line\n`)
  await delay(5_000)
  check(!says(pia, 'what nobody else'), "EXPECTED: what was written in the archive is not with Pia after she wrote", holds(pia))
  check(!says(windows, 'what nobody else'), "EXPECTED: nor on the owner's other device", holds(windows))
})

await duo("an own note, unshared: archived, written on in on both devices", NOTES, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Plan.md', 'Archive/Plan.md')
  await delay(2_500)
  await mac.vault.userWrite('Archive/Plan.md', `${mac.vault.text('Archive/Plan.md')}\nof the Mac\n`)
  await windows.vault.userWrite('Archive/Plan.md', `${windows.vault.text('Archive/Plan.md')}\nof Windows\n`)
  await delay(4_000)
  check(!says(windows, 'of the Mac') && !says(mac, 'of Windows'), 'each keeps its own', [holds(mac), holds(windows)])
})

await round('Pia archives the note she was given and writes in it; the owner writes', NOTES, async ({ mac, windows, pia }) => {
  const docId = mac.index!.docIdForPath('Plan.md') as string
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  check(await eventually(() => files(pia).some((path) => path.endsWith('Plan.md')), 15_000), 'Pia has the note', files(pia))
  await delay(1_500)
  exclude(pia, 'Archive/**')
  await pia.vault.createFolder('Archive')
  await move(pia, files(pia).find((path) => path.endsWith('Plan.md')) as string, 'Archive/Plan.md')
  await delay(1_000)
  await pia.vault.userWrite('Archive/Plan.md', `${pia.vault.text('Archive/Plan.md')}\nwhat Pia thinks of it\n`)
  await delay(2_000)
  check(!says(mac, 'what Pia thinks'), 'written in her archive it is with nobody', holds(mac))
  await mac.vault.userWrite('Plan.md', `${mac.vault.text('Plan.md')}\nthe owner adds a line\n`)
  await delay(5_000)
  check(!says(mac, 'what Pia thinks') && !says(windows, 'what Pia thinks'), 'EXPECTED: what Pia wrote in her archive is not with the owner', [holds(mac), holds(windows)])
})

await round('the owner shortens the archived one; Pia writes', NOTES, async ({ mac, windows, pia }) => {
  const docId = mac.index!.docIdForPath('Plan.md') as string
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  check(await eventually(() => files(pia).some((path) => path.endsWith('Plan.md')), 15_000), 'Pia has the note', files(pia))
  await delay(1_500)
  const at = files(pia).find((path) => path.endsWith('Plan.md')) as string
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Plan.md', 'Archive/Plan.md')
  await delay(2_000)
  await mac.vault.userWrite('Archive/Plan.md', 'line one\n')
  await delay(3_000)
  check(says(pia, 'line three'), 'Pia has it whole still', holds(pia))
  await pia.vault.userWrite(at, `${pia.vault.text(at)}\nPia adds a line\n`)
  await delay(5_000)
  check(says(pia, 'line two') && says(pia, 'line three') && says(pia, 'Pia adds a line'), 'EXPECTED: nothing of hers is gone after she wrote', holds(pia))
})

await end()
