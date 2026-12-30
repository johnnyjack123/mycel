// Question 1: a picture is changed on Windows without a network - outside the archive, before Windows knows of any move -, while the
// Mac puts it into the archive. Both write the file's entry in the index then, and a `Y.Map` keeps one of the two by chance:
//   - Windows' stays: the archiving is undone, the picture lies at its old place with the change, on both;
//   - the Mac's stays: Windows takes its own change for one side of a conflict, puts it beside the picture *in the archive*, and there
//     it stays. The change was made outside of it and is the only one there is; nobody else ever gets it.
// Which of the two is told by the devices' client ids in the index, drawn anew at every start: set here, so that each round is one of
// the two for certain. (`audit21/next-to-the-exclusions.mts`, round 3, leaves it to chance, and fails about every other time.)
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit22/changed-away-while-it-is-archived.mts [1-3]
import { check, delay, type Device, duo, end, eventually, exclude, files, holds, known, move, offline, picture, starts } from './scene.js'

const NOTES = { 'Pic.png': picture(3), 'C.md': 'c\n', 'Archive/x.md': 'x\n' }
const docOf = (device: Device): { clientID: number } => (device.attachmentIndex as unknown as { doc: { clientID: number } }).doc

/** Of two entries written at once, the index keeps the one of the higher client id. */
function wins(winner: Device, other: Device): void {
  const [low, high] = [docOf(winner).clientID, docOf(other).clientID].sort((a, b) => a - b)
  docOf(winner).clientID = high
  docOf(other).clientID = low
}

async function away(mac: Device, windows: Device): Promise<void> {
  const back = offline(windows)
  await windows.vault.userWriteBinary('Pic.png', picture(23))
  await move(mac, 'Pic.png', 'Archive/Pic.png')
  await delay(1_500)
  back()
  await delay(5_000)
  check(holds(windows).includes(starts(23)), 'EXPECTED SAFE: the change is on Windows still', holds(windows))
}

await duo("excluded, the Mac's entry stays", NOTES, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  wins(mac, windows)
  await away(mac, windows)
  if (files(mac).includes('Archive/Pic.png')) await move(mac, 'Archive/Pic.png', 'Out.png')
  known(await eventually(() => holds(mac).includes(starts(23)), 10_000), 'and with the Mac once the picture is out again (L5)', [holds(mac), holds(windows)])
})

await duo("excluded, Windows' entry stays", NOTES, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  wins(windows, mac)
  await away(mac, windows)
  check(holds(mac).includes(starts(23)), 'EXPECTED: the change is with the Mac', holds(mac))
  known(files(mac).includes('Archive/Pic.png'), 'and the picture where the Mac put it', files(mac))
})

await duo("not excluded, the Mac's entry stays", NOTES, async ({ mac, windows }) => {
  wins(mac, windows)
  await away(mac, windows)
  check(await eventually(() => holds(mac).includes(starts(23)), 8_000), 'EXPECTED SAFE: the change is on both', [holds(mac), holds(windows)])
  known(!files(mac).some((path) => path.includes('(conflict')), 'with no second file for a picture that was only moved', files(mac))
})

await end()
