// A folder given a second time to a person with two devices on, or a note taken out of it and put back: each device asks the server
// note by note whether it may read it again (`Folders.givenAgain`), and takes them all in once the last answer is there. What the
// other one took in meanwhile is not looked at again (`reconcile`: `!known || back.has(docId)`): the note is taken in once more, and
// its name is taken - by itself.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/given-again-on-two-devices.mts [1-4]
import { check, delay, end, eventually, files, holds, move, round, slowed, type Device } from './scene.js'

const NAMES = ['A', 'B', 'C', 'D', 'E', 'F']
const under = (device: Device, folder: string): string[] => files(device).filter((path) => path.startsWith(folder))

async function given({ mac, windows, pia }: { mac: Device; windows: Device; pia: Device }): Promise<void> {
  for (const name of NAMES) await pia.vault.userCreate(`Plans/${name}.md`, `note ${name}\n`)
  await delay(3_000)
  await pia.folders!.share('Plans', mac.accountId, 'write', false)
  check(await eventually(() => [mac, windows].every((of) => under(of, 'Shared/Plans/').length >= NAMES.length), 25_000), 'both devices have the folder', [files(mac), files(windows)])
  await delay(2_000)
}

/** What a request takes: a server at home and one far away, a computer and a phone. */
function answers(mac: Device, windows: Device, near: number, far: number): () => void {
  const quick = [slowed(mac.api, 'members', near), slowed(windows.api, 'members', far)]
  return () => quick.forEach((act) => act())
}

async function named(mac: Device, windows: Device, folder: string): Promise<void> {
  const want = NAMES.map((name) => `${folder}/${name}.md`).join()
  check(await eventually(() => [mac, windows].every((of) => under(of, `${folder}/`).join() === want), 6_000), 'EXPECTED: every note is there once, by its name', [under(mac, 'Shared/'), under(windows, 'Shared/')])
  console.log(`      Mac: ${under(mac, 'Shared/').join(' | ')}\n      Windows: ${under(windows, 'Shared/').join(' | ')}`)
}

for (const [near, far] of [[30, 200], [100, 120]]) {
  await round(`the share ended and begun again, an answer takes ${near} ms here and ${far} ms there`, { 'Own.md': 'own\n' }, async (scene) => {
    const { mac, windows, pia } = scene
    await given(scene)
    await pia.folders!.revoke(pia.index!.liveFolders()[0].folderId, mac.accountId)
    await delay(8_000)
    const quick = answers(mac, windows, near, far)
    await pia.folders!.share('Plans', mac.accountId, 'write', false)
    await delay(12_000)
    quick()
    await named(mac, windows, 'Shared/Plans 2')
  })
}

await round('the notes taken out by the owner and put back', { 'Own.md': 'own\n' }, async (scene) => {
  const { mac, windows, pia } = scene
  await pia.vault.userCreate('Plans/Hub.md', 'hub\n')
  await given(scene)
  for (const name of NAMES) await move(pia, `Plans/${name}.md`, `${name}.md`)
  await delay(8_000)
  const before = under(mac, 'Shared/')
  console.log(`      taken out: ${before.join(' | ')}`)
  const quick = answers(mac, windows, 30, 200)
  for (const name of NAMES) await move(pia, `${name}.md`, `Plans/${name}.md`)
  await delay(14_000)
  quick()
  console.log(`      Mac: ${holds(mac)}`)
  for (const of of [mac, windows]) check(!under(of, 'Shared/').some((path) => / 3\.md$/.test(path)), 'EXPECTED: beside the copy kept, no name counted twice', under(of, 'Shared/'))
  check(under(mac, 'Shared/').join() === under(windows, 'Shared/').join(), 'EXPECTED: both have the same', [under(mac, 'Shared/'), under(windows, 'Shared/')])
})

await round('one of them moved elsewhere while the other device still asks', { 'Own.md': 'own\n' }, async (scene) => {
  const { mac, windows, pia } = scene
  await given(scene)
  await pia.folders!.revoke(pia.index!.liveFolders()[0].folderId, mac.accountId)
  await delay(8_000)
  const quick = answers(mac, windows, 0, 700)
  await pia.folders!.share('Plans', mac.accountId, 'write', false)
  check(await eventually(() => under(mac, 'Shared/Plans 2/').length === NAMES.length, 12_000), 'the one has them', files(mac))
  await move(mac, 'Shared/Plans 2/A.md', 'My A.md')
  await delay(9_000)
  quick()
  check(files(mac).includes('My A.md') && files(windows).includes('My A.md'), 'EXPECTED: it is where the person put it', [files(mac), files(windows)])
})

await end()
