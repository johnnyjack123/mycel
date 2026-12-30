// A note is deleted, and another one gets its place - a new one of that name, or one moved there: an old README.md thrown away
// and the new one put in, an "Untitled" deleted and the next one made. A device that was away hears of both at once. It took the
// file it still had at that place, the deleted note's, for the other note's: the deleted text was merged into the new note, on
// every device, and a note moved there said what the deleted one had said. With both devices on and the second step made at
// once - a plugin does that - the note that took the place never reached the others at all. Found while the findings of the
// eighteenth audit were fixed; as old as the vault index.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit18/another-one-in-its-place.mts [1-8]
import { check, delay, end, eventually, files, round, type Scene } from './scene.js'

type Device = Scene['mac']
const picture = (seed: number): Uint8Array => Uint8Array.from({ length: 300 }, (_, at) => (at * seed) % 251)
const NOTES = { 'A/README.md': 'the old one\nsecond line\n', 'B/README.md': 'another one\n', 'C.md': 'c\n' }

/** What a device has, a text or the first bytes of a picture. */
const holds = (device: Device): string => files(device).map((path) => `${path}=${device.vault.text(path) ?? device.vault.bytes(path)?.slice(0, 6).join(',')}`).join(' | ')

async function same(scene: Scene, expected: Record<string, string>): Promise<void> {
  const want = Object.keys(expected).sort().map((path) => `${path}=${expected[path]}`).join(' | ')
  for (const [name, device] of [['Windows', scene.windows], ['the Mac', scene.mac]] as const) {
    check(await eventually(() => holds(device) === want, 8_000), `EXPECTED SAFE: ${name} has what was left`, { expected: want, got: holds(device) })
  }
}

/** Deleted and replaced on Windows, the Mac away or not. */
async function replaced({ mac, windows }: Scene, away: boolean, put: () => Promise<unknown>, meanwhile?: () => void): Promise<void> {
  if (away) await mac.shutdown()
  meanwhile?.()
  const old = windows.vault.getAbstractFileByPath('A/README.md') ?? windows.vault.getAbstractFileByPath('A/pic.png')
  await windows.vault.trash(old as never)
  if (away) await delay(1_000)
  await put()
  await delay(1_500)
  if (away) check(await mac.boot(), 'the Mac starts again')
}

for (const away of [true, false]) {
  const when = away ? 'the other device away' : 'at once, both devices on'
  await round(`another note moved there, ${when}`, NOTES, async (scene) => {
    const { vault } = scene.windows
    await replaced(scene, away, () => vault.rename(vault.file('B/README.md'), 'A/README.md'))
    await same(scene, { 'A/README.md': 'another one\n', 'C.md': 'c\n' })
  })
  await round(`a new note made there, ${when}`, NOTES, async (scene) => {
    await replaced(scene, away, () => scene.windows.vault.userCreate('A/README.md', 'brand new\n'))
    await same(scene, { 'A/README.md': 'brand new\n', 'B/README.md': 'another one\n', 'C.md': 'c\n' })
  })
}

await round('the deleted one changed on the device that was away', NOTES, async (scene) => {
  await replaced(scene, true, () => scene.windows.vault.userCreate('A/README.md', 'brand new\n'), () => scene.mac.vault.offlineWrite('A/README.md', 'the old one\nand more\n'))
  await same(scene, { 'A/README.md': 'brand new\n', 'A/README 2.md': 'the old one\nand more\n', 'B/README.md': 'another one\n', 'C.md': 'c\n' })
})

await round('pictures', { 'A/pic.png': picture(3), 'B/pic.png': picture(7), 'C.md': 'c\n' }, async (scene) => {
  const { vault } = scene.windows
  await replaced(scene, true, () => vault.rename(vault.getAbstractFileByPath('B/pic.png') as never, 'A/pic.png'))
  await same(scene, { 'A/pic.png': picture(7).slice(0, 6).join(','), 'C.md': 'c\n' })
})

await round('a picture in a shared folder', { 'A/pic.png': picture(3), 'A/a.md': 'a\n', 'B/pic.png': picture(7) }, async (scene) => {
  const { pia, windows, share } = scene
  await share('A', pia)
  await pia.shutdown()
  await replaced(scene, true, () => windows.vault.userCreateBinary('A/pic.png', picture(11)))
  check(await pia.boot(), 'Pia starts again')
  const [mine, private_] = [picture(11), picture(7)].map((bytes) => bytes.slice(0, 6).join(','))
  await same(scene, { 'A/a.md': 'a\n', 'A/pic.png': mine, 'B/pic.png': private_ })
  check(await eventually(() => holds(pia) === `Shared/A/a.md=a\n | Shared/A/pic.png=${mine}`, 8_000), 'EXPECTED SAFE: and so does Pia', holds(pia))
})

await round('in a shared folder', NOTES, async (scene) => {
  const { mac, pia, windows, share } = scene
  await share('A', pia)
  await pia.shutdown()
  await replaced(scene, true, () => windows.vault.userCreate('A/README.md', 'brand new\n'))
  check(await pia.boot(), 'Pia starts again')
  await same(scene, { 'A/README.md': 'brand new\n', 'B/README.md': 'another one\n', 'C.md': 'c\n' })
  check(await eventually(() => holds(pia) === 'Shared/A/README.md=brand new\n', 8_000), 'EXPECTED SAFE: and so does Pia', holds(pia))
  check(mac.index!.liveFolders().length === 1, 'EXPECTED SAFE: the folder is shared as before')
})

await end()
