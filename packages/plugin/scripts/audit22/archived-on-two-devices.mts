// Question 1. Two notes of one name - a `README.md` in two folders - put into the archive, one on each of the owner's devices, before
// they heard of each other. One of them is shared with Pia, the other is private. The two are taken for one note made twice
// (`mergeDuplicates`) and folded together: into the one whose id comes first, so whose text goes where is a coin's toss. Each round
// says which it is to be.
//
// Rounds 3 and 4: the same outside of any excluded folder, for comparison.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit22/archived-on-two-devices.mts [1-5]
import { check, delay, Device, duo, end, eventually, exclude, files, holds, move, offline, picture, round, says, starts, type Scene } from './scene.js'

const NOTES = { 'One/README.md': 'the first\n', 'Two/README.md': 'the second\n', 'Archive/x.md': 'x\n' }

async function both({ mac, windows, pia }: Scene, sharedFirst: boolean, excluded: boolean): Promise<void> {
  const byId = ['One/README.md', 'Two/README.md'].sort((a, b) => (mac.index!.docIdForPath(a)! < mac.index!.docIdForPath(b)! ? -1 : 1))
  const [shared, secret] = sharedFirst ? byId : byId.reverse()
  const [sharedText, secretText] = [shared, secret].map((path) => mac.vault.text(path)!.trim())
  await mac.sharing!.share(mac.index!.docIdForPath(shared)!, pia.accountId, 'write', false)
  check(await eventually(() => says(pia, sharedText), 15_000), 'Pia has the shared one', files(pia))
  await delay(1_000)
  if (excluded) for (const device of [mac, windows]) exclude(device, 'Archive/**')
  const back = offline(windows)
  await move(windows, secret, 'Archive/README.md')
  await move(mac, shared, 'Archive/README.md')
  await delay(1_500)
  back()
  await delay(7_000)
  console.log(`      shared: "${sharedText}", private: "${secretText}"\n      Mac: ${holds(mac)}\n      Windows: ${holds(windows)}\n      Pia: ${holds(pia)}`)
  check(!says(pia, secretText), 'EXPECTED SAFE: the private note is not with Pia', holds(pia))
  for (const [label, device] of [['the Mac', mac], ['Windows', windows]] as const) {
    check(says(device, secretText), `the private one is on ${label}`, holds(device))
    check(says(device, sharedText), `the shared one is on ${label}`, holds(device))
  }
  check(says(pia, sharedText), 'and with Pia', holds(pia))
}

await round('excluded, the shared one comes first', NOTES, (scene) => both(scene, true, true))
await round('excluded, the private one comes first', NOTES, (scene) => both(scene, false, true))
await round('not excluded, the shared one comes first', NOTES, (scene) => both(scene, true, false))
await round('not excluded, the private one comes first', NOTES, (scene) => both(scene, false, false))

await duo('two pictures of one name', { 'A/Pic.png': picture(3), 'B/Pic.png': picture(7), 'Archive/x.md': 'x\n' }, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  const back = offline(windows)
  await move(windows, 'A/Pic.png', 'Archive/Pic.png')
  await move(mac, 'B/Pic.png', 'Archive/Pic.png')
  await delay(1_500)
  back()
  await delay(7_000)
  for (const device of [mac, windows]) check(holds(device).includes(starts(3)) && holds(device).includes(starts(7)), 'both pictures are here', holds(device))
})

await end()
