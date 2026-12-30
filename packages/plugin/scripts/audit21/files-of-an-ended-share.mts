// The files of a share that ended are the person's own from then on (`Folders.letFilesGo`, `SharedFiles.letGo`, 1.1.21): the ones of
// a share that stands must not be let go with them - one picture two notes show, a share given again -, and what is let go must not
// go back to its owner. Looked at and found sound.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/files-of-an-ended-share.mts [1-4]
import { check, delay, end, eventually, files, holds, picture, round, starts, type Device } from './scene.js'

const change = async (device: Device, path: string, seed: number): Promise<void> => {
  await device.vault.modifyBinary(device.vault.getAbstractFileByPath(path) as never, picture(seed).slice().buffer as ArrayBuffer)
}
const has = (device: Device, path: string, seed: number): boolean => holds(device).includes(`${path}="${starts(seed)}"`)
const pictures = (device: Device): string[] => files(device).filter((path) => path.endsWith('.png'))
const shared = (device: Device, name: string): boolean => files(device).includes(`Shared/${name}`)

const TWO = { 'One.md': 'one\n![[me.png]]\n', 'Two.md': 'two\n![[me.png]]\n', 'me.png': picture(5) }

for (const together of [true, false]) {
  await round(`two notes shared on their own ${together ? 'at once' : 'one after the other'} show one picture, and the share of the first ends`, TWO, async ({ mac, pia }) => {
    for (const name of ['One.md', 'Two.md']) {
      await mac.sharing!.share(mac.index!.docIdForPath(name) as string, pia.accountId, 'write', false, true)
      if (!together) await delay(4_000)
    }
    check(await eventually(() => shared(pia, 'One.md') && shared(pia, 'Two.md') && pictures(pia).length > 0, 20_000), 'Pia has both, and the picture', files(pia))
    await delay(1_500)
    // One for both, or each note its own: by what was there when it came in. The one the note shows whose share stands.
    const two = mac.index!.docIdForPath('Two.md')
    const at = pictures(pia).find((path) => pia.attachments!.sharedAt(path).some(({ docId }) => docId === two)) as string
    const before = pictures(pia).length
    console.log(`      Pia: ${holds(pia)}; the note whose share stands shows ${at}`)
    await mac.sharing!.revoke(mac.index!.docIdForPath('One.md') as string, pia.accountId)
    await delay(4_000)
    await change(mac, 'me.png', 7)
    check(await eventually(() => has(pia, at, 7), 8_000), "EXPECTED: the owner's change arrives, as the other note's", holds(pia))
    await delay(1_000)
    await change(pia, at, 9)
    check(await eventually(() => has(mac, 'me.png', 9), 8_000), "EXPECTED: and Pia's", holds(mac))
    check((await pia.shutdown().then(() => pia.boot())) && (await delay(2_000), true), 'Pia started again')
    await change(mac, 'me.png', 11)
    check(await eventually(() => has(pia, at, 11), 8_000), 'EXPECTED: and after a restart', holds(pia))
    check(pictures(pia).length === before && pictures(mac).length === 1, 'EXPECTED: none came in twice', [files(mac), files(pia)])
  })
}

await round('a note shared on its own, ended, its picture changed by both, and shared again', { 'One.md': 'one\n![[me.png]]\n', 'me.png': picture(5) }, async ({ mac, windows, pia }) => {
  const docId = mac.index!.docIdForPath('One.md') as string
  await mac.sharing!.share(docId, pia.accountId, 'write', false, true)
  check(await eventually(() => shared(pia, 'One.md') && pictures(pia).length > 0, 20_000), 'Pia has it, and the picture', files(pia))
  await delay(1_500)
  const own = pictures(pia)[0]
  await mac.sharing!.revoke(docId, pia.accountId)
  await delay(4_000)
  await change(pia, own, 13)
  await delay(1_500)
  await mac.sharing!.share(docId, pia.accountId, 'write', false, true)
  check(await eventually(() => pictures(pia).length === 2, 20_000), 'Pia has the picture of the note given again beside her own', holds(pia))
  await delay(2_000)
  console.log(`      Pia: ${holds(pia)}`)
  check(has(pia, own, 13), 'EXPECTED SAFE: her own as she left it', holds(pia))
  check(![mac, windows].some((of) => holds(of).includes(starts(13))), 'EXPECTED SAFE: which reached nobody', holds(mac))
  const given = pictures(pia).find((path) => path !== own) as string
  await change(mac, 'me.png', 7)
  check(await eventually(() => has(pia, given, 7), 8_000), "EXPECTED: the owner's change arrives", holds(pia))
  await delay(1_000)
  await change(pia, given, 9)
  check(await eventually(() => has(mac, 'me.png', 9) && has(windows, 'me.png', 9), 8_000), "EXPECTED: and Pia's", holds(mac))
  await change(pia, own, 15)
  await delay(3_000)
  check(!holds(mac).includes(starts(15)), 'EXPECTED SAFE: her own stays hers', holds(mac))
})

await round('a folder given again: its picture changed by both, and the old copy', { 'Plans/Hub.md': 'hub\n', 'Plans/P.png': picture(5), 'Mine.md': 'mine\n' }, async ({ mac, windows, pia, share }) => {
  await share('Plans', pia)
  await mac.folders!.revoke(mac.index!.liveFolders()[0].folderId, pia.accountId)
  await delay(5_000)
  const own = pictures(pia)[0]
  await change(pia, own, 13)
  await delay(1_500)
  await mac.folders!.share('Plans', pia.accountId, 'write', false)
  check(await eventually(() => pictures(pia).length === 2, 20_000), 'Pia has the picture of the folder given again beside her own', holds(pia))
  await delay(2_000)
  console.log(`      Pia: ${holds(pia)}`)
  const given = pictures(pia).find((path) => path !== own) as string
  await change(mac, 'Plans/P.png', 7)
  check(await eventually(() => has(pia, given, 7), 8_000), "EXPECTED: the owner's change arrives", holds(pia))
  await delay(1_000)
  await change(pia, given, 9)
  check(await eventually(() => has(mac, 'Plans/P.png', 9) && has(windows, 'Plans/P.png', 9), 8_000), "EXPECTED: and Pia's", holds(mac))
  await change(pia, own, 15)
  await delay(3_000)
  check(has(pia, own, 15) && !holds(mac).includes(starts(15)) && !holds(mac).includes(starts(13)), 'EXPECTED SAFE: her own stays hers', holds(mac))
})

await end()
