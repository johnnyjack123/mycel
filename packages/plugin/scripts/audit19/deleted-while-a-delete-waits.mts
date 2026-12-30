// A delete waits for whatever is being done with the note or file: a note made or opened over a network
// that went quiet - on a phone it takes 25 seconds until that is noticed - for five seconds, a file for as long as its upload takes. Since 1.1.20 a rename onto its name waits for the delete (`leavingPaths`). A second
// delete at that name does not: it is taken for the first one's once more, and the rename then puts what was thrown away last into
// the index, alive, with no file. It comes back, on every device - and a note made at that name next is an edit of it: its text
// takes the place of that note's, in that note's history, for whoever that note is shared with.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit19/deleted-while-a-delete-waits.mts [1-6]
import { check, delay, duo, end, eventually, files, goneQuiet, holds, offline, type Device } from './scene.js'

// A file gone while it is read: in Obsidian a line in its console.
process.on('unhandledRejection', () => undefined)

const NOTES = { 'Draft.md': 'a draft\nof the plan\n', 'Hub.md': 'hub\n' }

/** A note begun and thrown away; the draft given its name, and thrown away too. */
async function tidiedUp(device: Device, network = false): Promise<void> {
  const pause = 300
  if (!network) goneQuiet(device)
  await device.vault.userCreate('Plan.md', 'the pl')
  await delay(pause)
  await device.vault.trash(device.vault.file('Plan.md'))
  await delay(pause)
  await device.vault.rename(device.vault.file('Draft.md'), 'Plan.md')
  await delay(pause)
  await device.vault.trash(device.vault.file('Plan.md'))
}

async function gone(mac: Device, windows: Device): Promise<void> {
  await delay(6_000)
  const live = [...mac.index!.live(), ...mac.attachmentIndex!.live()].map(({ entry }) => entry.path).sort()
  check(live.join() === 'Hub.md', 'EXPECTED SAFE: neither is in the index any more', live)
  check(files(windows).join() === 'Hub.md', 'EXPECTED SAFE: neither is on Windows', holds(windows))
  await mac.shutdown()
  check(await mac.boot(), 'the Mac starts again')
  await delay(3_000)
  check(files(mac).join() === 'Hub.md', 'EXPECTED SAFE: neither comes back on the Mac', holds(mac))
}

await duo('for comparison: with a network', NOTES, async ({ mac, windows }) => {
  await tidiedUp(mac, true)
  await gone(mac, windows)
})

await duo('over a network gone quiet', NOTES, async ({ mac, windows }) => {
  await tidiedUp(mac)
  await delay(12_000)
  await gone(mac, windows)
})

await duo('and another note made there', NOTES, async ({ mac, windows }) => {
  const draft = mac.index!.docIdForPath('Draft.md')
  await tidiedUp(mac)
  await delay(500)
  await mac.vault.userCreate('Plan.md', 'something else entirely\n')
  check(await eventually(() => windows.vault.text('Plan.md') === 'something else entirely\n', 15_000), 'the note made there arrives', holds(windows))
  check(mac.index!.docIdForPath('Plan.md') !== draft, 'EXPECTED SAFE: it is a note of its own, not the draft thrown away')
})

await duo('and another note made there, the draft written in on the other device', NOTES, async ({ mac, windows }) => {
  const away = offline(windows)
  await windows.vault.userWrite('Draft.md', 'a draft\nof the plan\nand a line from Windows\n')
  await tidiedUp(mac)
  await delay(500)
  await mac.vault.userCreate('Plan.md', 'something else entirely\n')
  await delay(14_000)
  away()
  await delay(8_000)
  check(mac.vault.text('Plan.md') === 'something else entirely\n', 'EXPECTED SAFE: the note made there says what was written into it', holds(mac))
})

const PDF = (n: number): Uint8Array => new Uint8Array([37, 80, 68, 70, n])

/** Its content on its way to the server, as a large one's is for a while. */
function uploading(device: Device, path: string, ms: number): void {
  const store = device.attachments as unknown as { withLock(id: string, work: () => Promise<unknown>): Promise<unknown> }
  void store.withLock(device.attachmentIndex!.idForPath(path)!, () => delay(ms))
}

const REPORTS = { 'Report.pdf': PDF(1), 'Report v2.pdf': PDF(2), 'Hub.md': 'hub\n' }

await duo('files, the first one still being uploaded', REPORTS, async ({ mac, windows }) => {
  uploading(mac, 'Report.pdf', 3_000)
  await mac.vault.trash(mac.vault.file('Report.pdf'))
  await delay(300)
  await mac.vault.rename(mac.vault.file('Report v2.pdf'), 'Report.pdf')
  await delay(300)
  await mac.vault.trash(mac.vault.file('Report.pdf'))
  await gone(mac, windows)
})

await duo('files: only renamed, while another device changes something', REPORTS, async ({ mac, windows }) => {
  uploading(mac, 'Report.pdf', 4_000)
  await mac.vault.trash(mac.vault.file('Report.pdf'))
  await delay(300)
  await mac.vault.rename(mac.vault.file('Report v2.pdf'), 'Report.pdf')
  await windows.vault.userCreate('Else.md', 'else\n')
  await delay(9_000)
  for (const [name, device] of [['the Mac', mac], ['Windows', windows]] as const) check(files(device).join() === 'Else.md,Hub.md,Report.pdf', `EXPECTED SAFE: one report on ${name}`, holds(device))
})

await end()
