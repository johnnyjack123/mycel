// Question 1, the same as `private-text-in-an-archived-shared-note.mts` for files: a picture and a canvas of a shared folder that lies in
// the archive, drawn on there; Pia then changes hers.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit22/drawn-on-in-the-archive.mts [1-3]
import { check, delay, duo, end, exclude, files, holds, known, move, offline, picture, round, says, starts } from './scene.js'

const card = (id: string, text: string): object => ({ id, type: 'text', text, x: 0, y: 0, width: 100, height: 50 })
const canvas = (...cards: object[]): Uint8Array => new TextEncoder().encode(JSON.stringify({ nodes: cards, edges: [] }))
const reads = (device: Parameters<typeof files>[0], text: string): boolean =>
  files(device).some((path) => path.endsWith('.canvas') && new TextDecoder().decode(device.vault.bytes(path)).includes(text))

await round('a picture of a shared folder in the archive', { 'Team/A.md': 'a\n', 'Team/Pic.png': picture(3), 'Archive/x.md': 'x\n' }, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Team', 'Archive/Team')
  await delay(6_000)
  await mac.vault.userWriteBinary('Archive/Team/Pic.png', picture(19))
  await delay(3_000)
  check(!holds(pia).includes(starts(19)), 'drawn in the archive it is with nobody', holds(pia))
  await pia.vault.userWriteBinary('Shared/Team/Pic.png', picture(23))
  await delay(7_000)
  check(!holds(pia).includes(starts(19)), 'EXPECTED: what was drawn in the archive is not with Pia after she drew', holds(pia))
  check(!holds(windows).includes(starts(19)), "EXPECTED: nor on the owner's other device", holds(windows))
  check(holds(mac).includes(starts(19)), 'it is here still', holds(mac))
})

await round('a canvas of a shared folder in the archive', { 'Team/A.md': 'a\n', 'Team/Board.canvas': canvas(card('one', 'first')), 'Archive/x.md': 'x\n' }, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Team', 'Archive/Team')
  await delay(6_000)
  await mac.vault.userWriteBinary('Archive/Team/Board.canvas', canvas(card('one', 'first'), card('two', 'nobody else is to read')))
  await delay(3_000)
  check(!reads(pia, 'nobody else'), 'drawn in the archive it is with nobody')
  await pia.vault.userWriteBinary('Shared/Team/Board.canvas', canvas(card('one', 'first'), card('three', 'of Pia')))
  await delay(7_000)
  check(!reads(pia, 'nobody else'), 'EXPECTED: what was drawn in the archive is not with Pia after she drew')
  check(!reads(windows, 'nobody else'), "EXPECTED: nor on the owner's other device")
  check(reads(mac, 'nobody else'), 'it is here still')
})

await duo("an own picture in the archive, changed on the Mac there; Windows' own change made without a network before comes in", { 'Pic.png': picture(3), 'Note.md': 'one\n\ntwo\n', 'Archive/x.md': 'x\n' }, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  const back = offline(windows)
  await windows.vault.userWriteBinary('Pic.png', picture(23))
  await windows.vault.userWrite('Note.md', 'one\n\ntwo\n\nof Windows\n')
  await move(mac, 'Pic.png', 'Archive/Pic.png')
  await move(mac, 'Note.md', 'Archive/Note.md')
  await delay(500)
  await mac.vault.userWriteBinary('Archive/Pic.png', picture(19))
  await mac.vault.userWrite('Archive/Note.md', 'one\n\ntwo\n\nof the Mac, in the archive\n')
  await delay(1_500)
  back()
  await delay(7_000)
  check(holds(mac).includes(starts(19)) && says(mac, 'of the Mac'), "the Mac's are there", holds(mac))
  check(holds(windows).includes(starts(23)) && says(windows, 'of Windows'), "Windows' are there", holds(windows))
  // Between one person's own devices, and only as an older change comes in: said, no failure.
  known(!holds(windows).includes(starts(19)) && !says(windows, 'of the Mac'), "the Mac's, made in the archive, are not on Windows", holds(windows))
})

await end()
