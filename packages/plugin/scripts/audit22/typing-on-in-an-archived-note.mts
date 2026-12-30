// Question 1. A note stands open in an editor and is dragged into an excluded folder, then written on in, as one does with a note one
// is looking at. Its editor stays bound to the note: every keystroke goes on to the owner's other device - and to Pia, if it is
// shared with her -, though "only moving a note in or out reaches the others". Opened again in the archive it is bound to none.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit22/typing-on-in-an-archived-note.mts [1-3]
import { check, delay, duo, end, eventually, exclude, files, holds, move, round, says } from './scene.js'

const NOTES = { 'Plan.md': 'line one\n\nline two\n', 'Archive/x.md': 'x\n' }

await duo('a private note, open while it is moved', NOTES, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  const editor = mac.open('Plan.md')
  await delay(1_000)
  await move(mac, 'Plan.md', 'Archive/Plan.md')
  await delay(2_000)
  editor.type('typed in the archive\n')
  await delay(3_000)
  check(mac.vault.text('Archive/Plan.md')?.includes('typed in the archive') === true, 'it is in the file here', holds(mac))
  check(!says(windows, 'typed in the archive'), "EXPECTED: what is typed in the archive stays on this device", holds(windows))
})

await round('a note shared with Pia, open while it is moved', NOTES, async ({ mac, windows, pia }) => {
  const docId = mac.index!.docIdForPath('Plan.md') as string
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  check(await eventually(() => files(pia).some((path) => path.endsWith('Plan.md')), 15_000), 'Pia has the note', files(pia))
  await delay(1_500)
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  const editor = mac.open('Plan.md')
  await delay(1_000)
  await move(mac, 'Plan.md', 'Archive/Plan.md')
  await delay(2_000)
  editor.type('typed in the archive\n')
  await delay(3_000)
  check(!says(pia, 'typed in the archive'), 'EXPECTED: what is typed in the archive is not with Pia', holds(pia))
  console.log(`      the cloud on the Mac: ${String(mac.store!.noteState(mac.vault.file('Archive/Plan.md')))}`)
})

await duo('opened in the archive', NOTES, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Plan.md', 'Archive/Plan.md')
  await delay(2_000)
  const editor = mac.open('Archive/Plan.md')
  await delay(1_000)
  editor.type('typed in the archive\n')
  await delay(3_000)
  check(!says(windows, 'typed in the archive'), 'what is typed in the archive stays on this device', holds(windows))
})

await end()
