// What reaches a device in another order than usual, none of it lost before, but all of it waiting for the next change to come.
// The server answers for one note later than a device waits for it, the connection standing: a note made there stayed on that
// device, one made elsewhere did not come - until something else changed, or a restart. And a note renamed and written in at
// once elsewhere: its new text looked for the file at the new place, where the rename had not put it yet, and was not written.
// And a link typed to a note the people in the note lack: signed for longer than the question waits, it was not asked about.
// Seen on a loaded machine while the findings of the eighteenth audit were fixed; as old as the vault index.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit18/answered-late.mts [1-4]
import { slowed } from '../harness.mjs'
import { check, delay, end, eventually, files, round, type Scene } from './scene.js'

type Device = Scene['mac']
const NOTES = { 'A/a.md': 'a\n', 'b.md': 'b\n' }

/** The harness waits four seconds for the server's state of a note (`syncTimeoutMs`). */
const LATE_MS = 5_000

/** From now on the server hears of a note new to this device only so much later. */
function answeredLate(device: Device): void {
  const socket = (device as unknown as { socket: object }).socket
  const known = new Set((socket as { registrations: Map<string, unknown> }).registrations.keys())
  slowed(socket, 'subscribe', LATE_MS, (registration: { room: string }) => registration.room.startsWith('doc:') && !known.has(registration.room))
}

await round('a note made on a device the server answers late', NOTES, async ({ mac, windows }) => {
  answeredLate(windows)
  await windows.vault.userCreate('New.md', 'made on Windows\n')
  await delay(LATE_MS)
  check(await eventually(() => mac.vault.text('New.md') === 'made on Windows\n', 5_000), 'EXPECTED SAFE: the other device gets it, with nothing else changing', files(mac))
})

await round('a note made elsewhere, on a device the server answers late', NOTES, async ({ mac, windows }) => {
  answeredLate(mac)
  await windows.vault.userCreate('New.md', 'made on Windows\n')
  await delay(LATE_MS)
  check(await eventually(() => mac.vault.text('New.md') === 'made on Windows\n', 5_000), 'EXPECTED SAFE: it comes, with nothing else changing', files(mac))
})

await round('renamed and written in at once, the text here before the rename is carried out', NOTES, async ({ mac, windows }) => {
  slowed(mac.store, 'applyRemoteIndexChanges', 1_000)
  await windows.vault.rename(windows.vault.file('b.md'), 'A/b.md')
  await windows.vault.userWrite('A/b.md', 'b\nwritten after the rename\n')
  await eventually(() => files(mac).includes('A/b.md'), 6_000)
  check(await eventually(() => mac.vault.text('A/b.md') === 'b\nwritten after the rename\n', 5_000), 'EXPECTED SAFE: the note says there what was written', mac.vault.text('A/b.md'))
})

await round('a link to a note of one\'s own, signed for longer than the question about it waits', NOTES, async ({ mac, share, pia }) => {
  await share('A', pia)
  slowed((mac.linkClaims as unknown as { keys: object }).keys, 'claimLink', 3_000)
  await mac.vault.userWrite('A/a.md', 'a\nsee [[b]]\n')
  check(
    await eventually(() => mac.linkQuestions.some((question) => question.targetPath === 'b.md'), 10_000),
    'EXPECTED SAFE: it is asked about, with nothing else typed',
    mac.linkQuestions.map((question) => question.targetPath)
  )
})

await end()
