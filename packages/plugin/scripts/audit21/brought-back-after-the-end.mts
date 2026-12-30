// A picture deleted while it was shared, the share ended, and the picture brought back from the trash: the person's own by then, as
// everything they kept is. Files in the trash are not let go with the share (`Folders.letFilesGo`, `AttachmentIndex.letGoOfNotes`:
// `live()` alone), so this one is still tied to it - and once the person is given the folder or the note again, what they have made
// of their picture goes to its owner and everyone in it.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/brought-back-after-the-end.mts [1-3]
import { check, delay, end, eventually, files, holds, picture, round, starts, trash, type Device } from './scene.js'

const change = async (device: Device, path: string, seed: number): Promise<void> => {
  await device.vault.modifyBinary(device.vault.getAbstractFileByPath(path) as never, picture(seed).slice().buffer as ArrayBuffer)
}
const idAt = (device: Device, path: string): string => device.attachments!.liveFiles().find(({ entry }) => entry.path === path)!.fileId

/** Brought back from the trash and changed; then `again`, and changed once more. */
async function hers(pia: Device, owners: Device[], id: string, again: () => Promise<void>): Promise<void> {
  const back = (await pia.attachments!.restoreDeleted(id))?.path as string
  await delay(1_500)
  await change(pia, back, 13)
  await delay(1_500)
  check(holds(pia).includes(`${back}="${starts(13)}"`), 'Pia has it back as her own, and changed it', holds(pia))
  check(!owners.some((of) => holds(of).includes(starts(13))), 'EXPECTED SAFE: which reached nobody', holds(owners[0]))
  await again()
  await delay(6_000)
  await change(pia, back, 15)
  await delay(4_000)
  console.log(`      Pia: ${holds(pia)}`)
  check(!owners.some((of) => [13, 15].some((seed) => holds(of).includes(starts(seed)))), 'EXPECTED SAFE: what is hers does not go to the owner once the share is begun again', holds(owners[0]))
  check(holds(pia).includes(`${back}="${starts(15)}"`), 'EXPECTED SAFE: and she keeps it', holds(pia))
}

const FOLDER = { 'Plans/Hub.md': 'hub\n', 'Plans/P.png': picture(5), 'Mine.md': 'mine\n' }
for (const restarted of [false, true]) {
  await round(`a shared folder's${restarted ? ', Obsidian started again before it is brought back' : ''}`, FOLDER, async ({ mac, windows, pia, share }) => {
    await share('Plans', pia)
    const id = idAt(pia, 'Shared/Plans/P.png')
    await trash(pia, 'Shared/Plans/P.png')
    check(await eventually(() => !files(mac).includes('Plans/P.png'), 8_000), 'deleted for everyone', files(mac))
    await mac.folders!.revoke(mac.index!.liveFolders()[0].folderId, pia.accountId)
    await delay(5_000)
    if (restarted) check(await pia.shutdown().then(() => pia.boot()), 'Pia starts again')
    await hers(pia, [mac, windows], id, async () => {
      await mac.folders!.share('Plans', pia.accountId, 'write', false)
      check(await eventually(() => pia.index!.liveFolders().length === 1, 15_000), 'the folder is given again')
    })
  })
}

await round("a shared note's", { 'One.md': 'one\n![[me.png]]\n', 'me.png': picture(5) }, async ({ mac, windows, pia }) => {
  const docId = mac.index!.docIdForPath('One.md') as string
  await mac.sharing!.share(docId, pia.accountId, 'write', false, true)
  check(await eventually(() => files(pia).includes('Shared/One.md') && files(pia).some((path) => path.endsWith('me.png')), 20_000), 'Pia has it, and the picture', files(pia))
  await delay(1_500)
  const at = files(pia).find((path) => path.endsWith('me.png')) as string
  const id = idAt(pia, at)
  await trash(pia, at)
  await delay(2_000)
  await mac.sharing!.revoke(docId, pia.accountId)
  await delay(4_000)
  await hers(pia, [mac, windows], id, async () => {
    await mac.sharing!.share(docId, pia.accountId, 'write', false, true)
    check(await eventually(() => pia.index!.entry(docId)?.deletedAt === undefined, 15_000), 'the note is given again')
  })
})

await end()
