// As old as 1.1.1, found beside what this audit was to look at: a note in a folder shared with Quin is shared on its own with Pia, to
// edit. She reads everything; nothing she writes ever leaves her device. The note's key belongs to an epoch of the folder's, and a
// device writes under such a key only where its own index has the note in that folder (`KeyRing.tieAgrees`) - Pia's cannot: the
// folder was never shared with her, or no longer is.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/shared-on-its-own-out-of-a-shared-folder.mts [1-2]
import { arrives, check, delay, end, eventually, files, holds, round, type Device } from './scene.js'

const NOTES = { 'Plans/Hub.md': 'hub\n', 'Plans/Plan.md': 'the plan\n', 'Mine.md': 'mine\n' }

async function both(mac: Device, pia: Device): Promise<void> {
  const at = files(pia).find((path) => path.endsWith('Plan.md')) as string
  check(await arrives(mac, 'Plans/Plan.md', pia), 'what the owner writes reaches Pia', holds(pia))
  check(await arrives(pia, at, mac, 8_000), 'EXPECTED: what Pia writes reaches the owner', holds(mac))
  console.log(`      Pia's cloud: ${String(pia.store!.noteState(pia.vault.file(at)))}`)
}

await round('the folder is shared with Quin, the note with Pia', NOTES, async ({ mac, pia, quin, share }) => {
  await share('Plans', quin)
  const docId = mac.index!.docIdForPath('Plans/Plan.md') as string
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  check(await eventually(() => files(pia).some((path) => path.endsWith('Plan.md')), 15_000), 'Pia has the note', files(pia))
  await delay(1_500)
  await both(mac, pia)
})

await round('the note is shared with Pia, then the folder as well, and she is taken out of the folder', NOTES, async ({ mac, pia }) => {
  const docId = mac.index!.docIdForPath('Plans/Plan.md') as string
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  check(await eventually(() => files(pia).some((path) => path.endsWith('Plan.md')), 15_000), 'Pia has the note', files(pia))
  await delay(1_500)
  await mac.folders!.share('Plans', pia.accountId, 'write', false)
  check(await eventually(() => files(pia).some((path) => path.endsWith('Hub.md')), 15_000), 'and the folder', files(pia))
  await delay(2_500)
  await mac.folders!.revoke(mac.index!.liveFolders()[0].folderId, pia.accountId)
  await delay(6_000)
  check((await mac.api.members(docId)).members.length === 1, 'the note is still shared with her on its own')
  await both(mac, pia)
})

await end()
