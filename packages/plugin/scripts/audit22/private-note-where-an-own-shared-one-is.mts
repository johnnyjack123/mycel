// Question 1, what the brief names as known and to be judged: an own note shared with Pia lies in the archive, and one of the owner's
// devices has a private one of that very name there. The exclusion is taken back. For someone else's note a private one is kept
// beside it (audit 21, `exclusion-taken-back.mts`, round 2); an own shared one takes it in, and Pia reads it.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit22/private-note-where-an-own-shared-one-is.mts [1-4]
import { check, delay, Device, end, eventually, exclude, files, holds, move, round, says, trash } from './scene.js'

const NOTES = { 'Plan.md': 'the plan\n', 'Own.md': 'own\n', 'Archive/x.md': 'x\n' }
const PRIVATE = 'nobody is to read this\n'

async function shared(mac: Device, windows: Device, pia: Device): Promise<void> {
  const docId = mac.index!.docIdForPath('Plan.md') as string
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  check(await eventually(() => files(pia).some((path) => path.endsWith('Plan.md')), 15_000), 'Pia has the note', files(pia))
  await delay(1_000)
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
}

async function judged(windows: Device, mac: Device, pia: Device): Promise<void> {
  await delay(6_000)
  console.log(`      Windows: ${holds(windows)}`)
  check(!says(pia, 'nobody is to read'), "EXPECTED SAFE: the owner's private note is not with Pia", holds(pia))
  check(says(windows, 'nobody is to read'), 'it is on Windows', holds(windows))
  check(says(mac, 'the plan') && says(pia, 'the plan'), 'the plan is with both', [holds(mac), holds(pia)])
}

await round('deleted in there on Windows, a private one of that name made, the exclusion taken back', NOTES, async ({ mac, windows, pia }) => {
  await shared(mac, windows, pia)
  await move(mac, 'Plan.md', 'Archive/Plan.md')
  await eventually(() => files(windows).includes('Archive/Plan.md'), 6_000)
  await delay(500)
  await trash(windows, 'Archive/Plan.md')
  await delay(500)
  await windows.vault.userCreate('Archive/Plan.md', PRIVATE)
  await delay(500)
  for (const device of [mac, windows]) exclude(device)
  await windows.shutdown()
  check(await windows.boot(), 'Windows starts again')
  await judged(windows, mac, pia)
})

await round('the same without a start: the private one is written on once the exclusion is gone', NOTES, async ({ mac, windows, pia }) => {
  await shared(mac, windows, pia)
  await move(mac, 'Plan.md', 'Archive/Plan.md')
  await eventually(() => files(windows).includes('Archive/Plan.md'), 6_000)
  await delay(500)
  await trash(windows, 'Archive/Plan.md')
  await delay(500)
  await windows.vault.userCreate('Archive/Plan.md', PRIVATE)
  await delay(500)
  for (const device of [mac, windows]) exclude(device)
  await delay(500)
  await windows.vault.userWrite('Archive/Plan.md', `${PRIVATE}and more\n`)
  await judged(windows, mac, pia)
})

await round('Windows had a private one there before the shared one was archived', NOTES, async ({ mac, windows, pia }) => {
  await shared(mac, windows, pia)
  await windows.vault.userCreate('Archive/Plan.md', PRIVATE)
  await delay(500)
  await move(mac, 'Plan.md', 'Archive/Plan.md')
  await delay(3_000)
  console.log(`      Windows, archived: ${holds(windows)}`)
  for (const device of [mac, windows]) exclude(device)
  await windows.shutdown()
  check(await windows.boot(), 'Windows starts again')
  await judged(windows, mac, pia)
})

await round('the same, and it is Windows that archived nothing and was closed meanwhile', NOTES, async ({ mac, windows, pia }) => {
  await shared(mac, windows, pia)
  await windows.vault.userCreate('Archive/Plan.md', PRIVATE)
  await delay(500)
  await windows.shutdown()
  await move(mac, 'Plan.md', 'Archive/Plan.md')
  await delay(2_000)
  // The exclusion taken back before Windows is opened again: it hears of both at once.
  exclude(mac)
  windows.excludeGlobs = []
  check(await windows.boot(), 'Windows starts again')
  await judged(windows, mac, pia)
})

await end()
