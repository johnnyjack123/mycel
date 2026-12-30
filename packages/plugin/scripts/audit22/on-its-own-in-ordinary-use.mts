// Question 2, ordinary use. `Plans` is shared with Quin, a note of it - `Plans/Plan.md` - with Pia alone; then the folder and the
// note go through everything that moves their epochs, with Pia here, away, restarted, or holding what she has not sent yet. Each
// time: does what she writes arrive, does she hear of the owner's, and what does her cloud say?
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit22/on-its-own-in-ordinary-use.mts [1-16]
import { check, delay, Device, end, eventually, files, holds, known, move, offline, round, says, type Scene } from './scene.js'

const NOTES = { 'Plans/Hub.md': 'hub\n', 'Plans/Plan.md': 'the plan\n', 'Mine.md': 'mine\n', 'Other/O.md': 'o\n' }
const at = (pia: Device): string => files(pia).find((path) => /Plan[^/]*\.md$/.test(path)) as string
const id = (mac: Device): string => mac.index!.live().find(({ entry }) => entry.path.endsWith('Plan.md'))!.docId
const folderId = (mac: Device): string => mac.index!.liveFolders().find(({ folder }) => folder.path.endsWith('Plans'))!.folderId
let words = 0

/** What each writes arrives at the other - and the cloud of who wrote says so, one way or the other. */
async function both({ mac, pia }: Scene, what: string): Promise<void> {
  for (const [who, from, to, path] of [['Pia', pia, mac, at(pia)], ['the owner', mac, pia, files(mac).find((each) => each.endsWith('Plan.md')) as string]] as const) {
    words += 1
    const word = `word${words}`
    if (!path) {
      check(false, `${what}: the note is with ${who}`, files(from))
      continue
    }
    await from.vault.userWrite(path, `${from.vault.text(path)}${word}\n`)
    const arrived = await eventually(() => says(to, word), 9_000)
    await delay(400)
    const cloud = String(from.store!.noteState(from.vault.file(path)))
    check(arrived, `${what}: what ${who} writes arrives (cloud: ${cloud})`, holds(to))
    if (!arrived) check(cloud !== 'synced', `${what}: and the cloud does not call it synced`, cloud)
  }
}

async function given(scene: Scene, role: 'read' | 'write' = 'write'): Promise<void> {
  const { mac, pia } = scene
  await mac.sharing!.share(id(mac), pia.accountId, role, false)
  check(await eventually(() => at(pia) !== undefined, 15_000), 'Pia has the note', files(pia))
  await delay(1_000)
}

/** The owner writes a line, so that nobody's place in the log is a starting point any more: `a-second-person-given-the-note.mts` is about that. */
async function lineOf({ mac, pia }: Scene): Promise<void> {
  words += 1
  const path = files(mac).find((each) => each.endsWith('Plan.md')) as string
  await mac.vault.userWrite(path, `${mac.vault.text(path)}line${words}\n`)
  await eventually(() => says(pia, `line${words}`), 8_000)
}

/** Pia writes with no network, something happens to the folder or the note, and she comes back. */
async function meanwhile(scene: Scene, what: string, act: () => Promise<void>): Promise<void> {
  const { mac, pia } = scene
  words += 1
  const word = `away${words}`
  const back = offline(pia)
  await pia.vault.userWrite(at(pia), `${pia.vault.text(at(pia))}${word}\n`)
  await delay(800)
  await act()
  await delay(1_000)
  back()
  check(await eventually(() => says(mac, word), 10_000), `${what}: what Pia wrote away arrives (cloud: ${String(pia.store!.noteState(pia.vault.file(at(pia))))})`, holds(mac))
  await both(scene, `${what}, after it`)
}

await round('given before the folder is shared, which the note then joins', NOTES, async (scene) => {
  await given(scene)
  await both(scene, 'before')
  await scene.share('Plans', scene.quin)
  await both(scene, 'the note in the folder')
  await scene.mac.folders!.revoke(folderId(scene.mac), scene.quin.accountId)
  await delay(1_500)
  await both(scene, 'Quin revoked')
})

await round('given out of the folder; Pia away while the note joins, Quin is revoked and given again', NOTES, async (scene) => {
  const { mac, quin } = scene
  await given(scene)
  await meanwhile(scene, 'the note joined the folder', () => mac.folders!.share('Plans', quin.accountId, 'write', false).then(() => undefined))
  await meanwhile(scene, 'Quin revoked', () => mac.folders!.revoke(folderId(mac), quin.accountId))
  await meanwhile(scene, 'Quin given it again', () => mac.folders!.share('Plans', quin.accountId, 'read', false).then(() => undefined))
})

await round('Pia restarted: written while closed, the folder rotated meanwhile', NOTES, async (scene) => {
  const { mac, pia, quin, share } = scene
  await share('Plans', quin)
  await given(scene)
  await both(scene, 'at first')
  await pia.shutdown()
  pia.vault.offlineWrite(at(pia), `${pia.vault.text(at(pia))}while closed\n`)
  await mac.folders!.setRole(folderId(mac), quin.accountId, 'read')
  await delay(1_000)
  check(await pia.boot(), 'Pia starts again')
  check(await eventually(() => says(mac, 'while closed'), 10_000), 'what was written while closed arrives', holds(mac))
  await both(scene, 'after the start')
  await pia.shutdown()
  check(await pia.boot(), 'and again')
  await both(scene, 'after a second start')
})

await round('given the folder too, then taken out of it, the note kept', NOTES, async (scene) => {
  const { mac, pia, quin, share } = scene
  await share('Plans', quin)
  await given(scene)
  await mac.folders!.share('Plans', pia.accountId, 'write', false)
  check(await eventually(() => files(pia).some((path) => path.endsWith('Hub.md')), 15_000), 'and the folder', files(pia))
  await delay(2_500)
  await both(scene, 'both ways')
  await meanwhile(scene, 'taken out of the folder', () => mac.folders!.revoke(folderId(mac), pia.accountId))
})

await round('the folder first, the note on its own then, and the folder taken again', NOTES, async (scene) => {
  const { mac, pia, quin, share } = scene
  await share('Plans', quin)
  await share('Plans', pia)
  await mac.sharing!.share(id(mac), pia.accountId, 'write', false)
  await delay(2_500)
  await both(scene, 'both ways')
  await mac.folders!.revoke(folderId(mac), pia.accountId)
  await delay(5_000)
  await both(scene, 'the note alone')
  await pia.shutdown()
  check(await pia.boot(), 'Pia starts again')
  await both(scene, 'after a start')
})

await round('both, and the note taken: the folder is left', NOTES, async (scene) => {
  const { mac, pia, quin, share } = scene
  await share('Plans', quin)
  await given(scene)
  await mac.folders!.share('Plans', pia.accountId, 'write', false)
  check(await eventually(() => files(pia).some((path) => path.endsWith('Hub.md')), 15_000), 'and the folder', files(pia))
  await delay(2_500)
  await lineOf(scene)
  await meanwhile(scene, 'the note taken', () => mac.sharing!.revoke(id(mac), pia.accountId))
})

await round("the folder's share ended, the note kept", NOTES, async (scene) => {
  const { mac, quin, share } = scene
  await share('Plans', quin)
  await given(scene)
  await both(scene, 'at first')
  await meanwhile(scene, "the folder's share ended", () => mac.folders!.end(folderId(mac)))
  await meanwhile(scene, 'the folder shared again', () => mac.folders!.share('Plans', quin.accountId, 'write', false).then(() => undefined))
})

await round('the note moved out of the folder, and into another shared one', NOTES, async (scene) => {
  const { mac, quin, share } = scene
  await share('Plans', quin)
  await share('Other', quin)
  await given(scene)
  await meanwhile(scene, 'the note moved out', async () => {
    await move(mac, 'Plans/Plan.md', 'Plan.md')
    await delay(4_000)
  })
  await meanwhile(scene, 'and into another shared folder', async () => {
    await move(mac, 'Plan.md', 'Other/Plan.md')
    await delay(5_000)
  })
})

await round('read only at first, then to write, then read only again', NOTES, async (scene) => {
  const { mac, pia, quin, share } = scene
  await share('Plans', quin)
  await given(scene, 'read')
  await mac.vault.userWrite('Plans/Plan.md', 'the plan\nof the owner\n')
  check(await eventually(() => says(pia, 'of the owner'), 8_000), "she reads the owner's", holds(pia))
  await mac.sharing!.setRole(id(mac), pia.accountId, 'write')
  await delay(2_000)
  await both(scene, 'to write now')
  await mac.sharing!.setRole(id(mac), pia.accountId, 'read')
  await delay(2_000)
  await pia.vault.userWrite(at(pia), `${pia.vault.text(at(pia))}not hers to write\n`)
  await delay(3_000)
  check(!says(mac, 'not hers to write'), 'nothing of a reader arrives', holds(mac))
  await mac.sharing!.setRole(id(mac), pia.accountId, 'write')
  await delay(2_000)
  await both(scene, 'to write once more')
})

await round('someone else the note is given to is taken out of it again', NOTES, async (scene) => {
  const { mac, quin, share } = scene
  await share('Plans', quin)
  await given(scene)
  await mac.sharing!.share(id(mac), quin.accountId, 'write', false)
  await delay(2_000)
  await lineOf(scene)
  await meanwhile(scene, "Quin's own share of the note ended", () => mac.sharing!.revoke(id(mac), quin.accountId))
})

await round("the owner's other device rotates, the first one is away", NOTES, async (scene) => {
  const { mac, windows, quin, share } = scene
  await share('Plans', quin)
  await given(scene)
  await delay(2_000)
  const back = offline(mac)
  await windows.folders!.revoke(folderId(windows), quin.accountId)
  await delay(1_000)
  back()
  await delay(3_000)
  await both(scene, "rotated by the owner's other device")
})

await round('the folder in reach of Pia as a reader, the note to write', NOTES, async (scene) => {
  const { mac, pia, quin, share } = scene
  await share('Plans', quin)
  await share('Plans', pia, 'read')
  await mac.sharing!.share(id(mac), pia.accountId, 'write', false)
  await delay(3_000)
  await lineOf(scene)
  known(pia.index!.entry(id(mac))?.role === 'write', 'she may write it - "reached both ways, the higher role counts" (L2)', pia.index!.entry(id(mac))?.role)
})

await round('the note to write first, then the folder as a reader', NOTES, async (scene) => {
  const { mac, pia, quin, share } = scene
  await share('Plans', quin)
  await given(scene)
  await mac.folders!.share('Plans', pia.accountId, 'read', false)
  await delay(4_000)
  await lineOf(scene)
  known(pia.index!.entry(id(mac))?.role === 'write', 'she may write it still (L2)', pia.index!.entry(id(mac))?.role)
  await mac.folders!.revoke(folderId(mac), quin.accountId)
  await delay(4_000)
  await pia.shutdown()
  check(await pia.boot(), 'Pia starts again')
  await delay(3_000)
  known(pia.index!.entry(id(mac))?.role === 'write', 'and after a rotation and a start (L2)', pia.index!.entry(id(mac))?.role)
})

await round('the note as a reader, the folder to write', NOTES, async (scene) => {
  const { mac, pia, quin, share } = scene
  await share('Plans', quin)
  await given(scene, 'read')
  await mac.folders!.share('Plans', pia.accountId, 'write', false)
  await delay(4_000)
  await both(scene, 'the higher role counts')
  await meanwhile(scene, 'the folder taken: a reader still', () => mac.folders!.revoke(folderId(mac), quin.accountId))
})

await round("written into a folder's note while its keys do not come", NOTES, async (scene) => {
  const { mac, pia, quin, share } = scene
  await share('Plans', quin)
  await given(scene)
  // The keys are asked for and not answered for a while, as behind a proxy that fails.
  const api = pia.keys as unknown as { api: { keys(room: string): Promise<unknown> } }
  const real = api.api.keys.bind(api.api)
  let fails = true
  api.api.keys = async (room: string) => {
    if (fails) throw new Error('502')
    return real(room)
  }
  await mac.folders!.revoke(folderId(mac), quin.accountId)
  await delay(1_000)
  await pia.vault.userWrite(at(pia), `${pia.vault.text(at(pia))}while no key came\n`)
  await delay(4_000)
  console.log(`      cloud meanwhile: ${String(pia.store!.noteState(pia.vault.file(at(pia))))}`)
  fails = false
  // Not tried again by itself (`VaultSocket.preparePush`, "no key to send"): with the next change, or the next connection.
  known(await eventually(() => says(mac, 'while no key came'), 10_000), 'it arrives once the keys come, with nothing else happening', holds(mac))
  await both(scene, 'after it')
  check(says(mac, 'while no key came'), 'EXPECTED: with the next change at the latest', holds(mac))
})

await round('written away, the folder given to her as a reader meanwhile', NOTES, async (scene) => {
  const { mac, pia, quin, share } = scene
  await share('Plans', quin)
  await given(scene)
  await lineOf(scene)
  const back = offline(pia)
  await pia.vault.userWrite(at(pia), `${pia.vault.text(at(pia))}written away\n`)
  await delay(800)
  await mac.folders!.share('Plans', pia.accountId, 'read', false)
  await delay(1_000)
  back()
  check(await eventually(() => says(mac, 'written away'), 10_000), 'what Pia wrote away arrives', holds(mac))
  await delay(3_000)
  await pia.shutdown()
  pia.vault.offlineWrite(at(pia), `${pia.vault.text(at(pia))}written while closed\n`)
  check(await pia.boot(), 'Pia starts again')
  await delay(6_000)
  console.log(`      written while closed: with the owner ${String(says(mac, 'written while closed'))}, in her note ${String(says(pia, 'written while closed'))}, cloud ${String(pia.store!.noteState(pia.vault.file(at(pia))))}`)
})

await end()
