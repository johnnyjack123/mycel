// What lies next to the two findings about excluded folders: files followed into one (1.1.22) and out again.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/next-to-the-exclusions.mts [1-8]
import { check, delay, duo, end, eventually, exclude, files, holds, move, offline, picture, round, starts } from './scene.js'

const base = { 'Photo.png': picture(3), 'C.md': 'c\n', 'Archive/x.md': 'x\n' }

await duo('archived and changed at once, then taken back out by the other device', base, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Photo.png', 'Archive/Photo.png')
  await mac.vault.userWriteBinary('Archive/Photo.png', picture(19))
  await delay(2_500)
  check(files(windows).includes('Archive/Photo.png'), 'it is in the archive on Windows', files(windows))
  await move(windows, 'Archive/Photo.png', 'Out.png')
  check(await eventually(() => holds(mac).includes(starts(19)) && holds(windows).includes(starts(19)), 8_000), 'the change made in the archive is on both', [holds(mac), holds(windows)])
})

await duo('changed on both in the archive, then taken back out', base, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Photo.png', 'Archive/Photo.png')
  await delay(2_500)
  await mac.vault.userWriteBinary('Archive/Photo.png', picture(19))
  await windows.vault.userWriteBinary('Archive/Photo.png', picture(23))
  await delay(1_000)
  await move(windows, 'Archive/Photo.png', 'Out.png')
  check(await eventually(() => [mac, windows].every((device) => holds(device).includes(starts(19)) && holds(device).includes(starts(23))), 10_000), 'both versions are on both', [holds(mac), holds(windows)])
})

await duo('changed on Windows without a network while it is archived on the Mac', base, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  // Both write the picture's entry, and the index keeps the one of the higher client id: Windows', so that the round says the
  // same every time. The other order is `audit22/changed-away-while-it-is-archived.mts` (audit 22, L5).
  const docs = [mac, windows].map((device) => (device.attachmentIndex as unknown as { doc: { clientID: number } }).doc)
  const [low, high] = docs.map((doc) => doc.clientID).sort((a, b) => a - b)
  docs[0].clientID = low
  docs[1].clientID = high
  const back = offline(windows)
  await windows.vault.userWriteBinary('Photo.png', picture(23))
  await move(mac, 'Photo.png', 'Archive/Photo.png')
  await delay(1_500)
  back()
  await delay(4_000)
  check(holds(windows).includes(starts(23)), 'the change is on Windows still', holds(windows))
  console.log(`      Mac: ${holds(mac)}`)
  const at = files(mac).find((path) => path.endsWith('Photo.png'))!
  await move(mac, at, 'Out.png')
  check(await eventually(() => holds(mac).includes(starts(23)), 8_000), 'and reaches the Mac once it is out again', [holds(mac), holds(windows)])
})

await duo('two in the archive swap names with one outside', { ...base, 'Archive/B.png': picture(7) }, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Archive/B.png', 'Tmp.png')
  await move(mac, 'Photo.png', 'Archive/B.png')
  await move(mac, 'Tmp.png', 'Photo.png')
  check(await eventually(() => holds(mac) === holds(windows), 8_000), 'both have the same', [holds(mac), holds(windows)])
  check(holds(windows).includes(`Archive/B.png="${starts(3)}"`) && holds(windows).includes(`Photo.png="${starts(7)}"`), 'each at its place', holds(windows))
})

const team = { 'Team/A.md': 'a\n![[Pic.png]]\n', 'Team/Pic.png': picture(5), 'Own.md': 'own\n', 'Archive/x.md': 'x\n' }

await round("a member takes the folder's picture into their own excluded folder, and it is changed by the owner", team, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  const at = files(pia).find((path) => path.endsWith('Team/Pic.png'))!
  exclude(pia, 'Archive/**')
  await pia.vault.createFolder('Archive')
  await move(pia, at, 'Archive/Pic.png')
  await delay(3_000)
  check(files(mac).includes('Team/Pic.png') && files(windows).includes('Team/Pic.png'), "it stays in the owner's folder", files(mac))
  await mac.vault.userWriteBinary('Team/Pic.png', picture(29))
  await delay(4_000)
  check(holds(windows).includes(starts(29)), "the owner's other device has the change", holds(windows))
  console.log(`      Pia: ${holds(pia)}`)
  await pia.vault.userWriteBinary('Archive/Pic.png', picture(31))
  await delay(3_000)
  check(!holds(mac).includes(starts(31)), "what Pia draws in her excluded folder reaches nobody's folder", holds(mac))
  await move(pia, 'Archive/Pic.png', at)
  await delay(4_000)
  console.log(`      Pia: ${holds(pia)}`)
  console.log(`      Mac: ${holds(mac)}`)
  check([mac, windows, pia].every((device) => holds(device).includes(starts(31))), 'moved back in, her version is with everyone', [holds(mac), holds(pia)])
  check(holds(mac) === holds(windows), 'the owner\'s devices have the same', [holds(mac), holds(windows)])
})

await round('the owner takes a picture out of the shared folder into an excluded one', team, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Team/Pic.png', 'Archive/Pic.png')
  await delay(5_000)
  check(files(windows).includes('Archive/Pic.png') && !files(windows).includes('Team/Pic.png'), 'it is in the archive on Windows too', files(windows))
  check(holds(pia).includes(starts(5)), 'Pia keeps hers', holds(pia))
  const at = files(pia).find((path) => path.endsWith('Pic.png'))!
  await pia.vault.userWriteBinary(at, picture(37))
  await delay(4_000)
  check(!holds(mac).includes(starts(37)) && !holds(windows).includes(starts(37)), 'hers is her own from then on', [holds(mac), holds(windows)])
  await move(windows, 'Archive/Pic.png', 'Team/Pic.png')
  await delay(5_000)
  console.log(`      asked on Windows: ${windows.askedMoveIn.join(', ') || 'nothing'}`)
  check(files(mac).includes('Team/Pic.png'), "back in the folder on the owner's devices", files(mac))
})

await round("a shared note's picture moved into an excluded folder by who it was given to", { 'N.md': 'n\n![[Pic.png]]\n', 'Pic.png': picture(5), 'Archive/x.md': 'x\n' }, async ({ mac, windows, pia }) => {
  const note = mac.store!.docIdForPath('N.md')!
  await mac.sharing!.share(note, pia.accountId, 'write', false, true).catch((error: unknown) => console.log(String(error)))
  await delay(5_000)
  const at = files(pia).find((path) => path.endsWith('Pic.png'))
  check(at !== undefined, 'the picture is with Pia', files(pia))
  if (!at) return
  exclude(pia, 'Archive/**')
  await pia.vault.createFolder('Archive')
  await move(pia, at, 'Archive/Pic.png')
  await delay(3_000)
  await mac.vault.userWriteBinary('Pic.png', picture(29))
  await delay(4_000)
  check(files(pia).filter((path) => path.endsWith('.png')).length === 1, 'Pia has it once', files(pia))
  check(holds(windows).includes(starts(29)), 'the change is on Windows', holds(windows))
  console.log(`      Pia: ${holds(pia)}`)
})

await duo('archived on a device that has the exclusion, the other hears of it later and draws on meanwhile', base, async ({ mac, windows }) => {
  exclude(mac, 'Archive/**')
  await move(mac, 'Photo.png', 'Archive/Photo.png')
  await delay(2_500)
  await windows.vault.userWriteBinary('Archive/Photo.png', picture(23))
  await delay(2_500)
  console.log(`      Mac: ${holds(mac)}`)
  check(holds(windows).includes(starts(23)), "Windows' drawing is there", holds(windows))
  await mac.vault.userWriteBinary('Archive/Photo.png', picture(41))
  await delay(1_000)
  await windows.vault.userWriteBinary('Archive/Photo.png', picture(43))
  await delay(3_000)
  check(holds(mac).includes(starts(41)), "what was drawn on the Mac is not written over", holds(mac))
  exclude(windows, 'Archive/**')
})

await end()
