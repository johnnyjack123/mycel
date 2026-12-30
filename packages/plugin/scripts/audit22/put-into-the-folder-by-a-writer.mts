// Question 2, the lie `audit21/on-its-own-and-a-lying-server.mts` does not play: `Team` is shared with Pia and Quin, `Secret.md` with
// Pia alone. The server ties the secret to `Team` - and Quin, who may write in `Team`, names it in the folder's document. Pia's
// vault index then has the note in that folder, which is all that kept her device from the folder's key (`KeyRing.onItsOwn`,
// `tieAgrees`): what she writes into the secret goes out under a key Quin holds.
//
// Needs a malicious server and a member of a folder together (rounds 1 and 3). Round 2 is Quin alone, with an honest server, who knows the note's id
// from when it was in the folder.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit22/put-into-the-folder-by-a-writer.mts [1-3]
import { check, delay, Device, end, eventually, files, holds, known, move, round, says } from './scene.js'

const { docRoom, folderRoom, frameAad } = await import('@mycel/shared')
const { aesKey, decrypt, folderKeys, fromBase64 } = await import('@mycel/shared/crypto')

type Tie = { folder: string; epoch: number }
type Keys = { epoch: number; keys: Record<string, string>; ties?: Record<string, Tie> }
interface Ring {
  api: { keys(room: string): Promise<Keys> }
  epochFloor(room: string): number
  learnTie(room: string, epoch: number, tie: Tie | null): void
  folderKey(folderId: string, epoch: number): Promise<Uint8Array | null>
}
interface Mirror {
  opened(folderId: string): Promise<{ index: { add(docId: string, rel: string, by: string): void; revive(docId: string, rel: string, by: string): void; markDeleted(docId: string, by: string): void; note(docId: string): unknown } } | null>
}

const ringOf = (device: Device): Ring => device.keys as unknown as Ring
const mirrorOf = (device: Device): Mirror => device.folders as unknown as Mirror

/** From now on Pia's device hears that the note is in the folder. */
function lie(pia: Device, room: string, folder: string): number {
  const ring = ringOf(pia)
  const said = { folder, epoch: ring.epochFloor(folderRoom(folder)) }
  const keys = ring.api.keys.bind(ring.api)
  const learn = ring.learnTie.bind(ring)
  ring.api.keys = async (asked) => {
    const real = await keys(asked)
    if (asked !== room) return real
    return { ...real, ties: Object.fromEntries(Array.from({ length: real.epoch + 2 }, (_, epoch) => [String(epoch), said])) }
  }
  ring.learnTie = (of, epoch, tie) => learn(of, epoch, of === room ? said : tie)
  return said.epoch
}

await round('the server and Quin together', { 'Team/Hub.md': 'hub\n', 'Secret.md': 'the secret\n', 'Mine.md': 'mine\n' }, async ({ mac, pia, quin, share }) => {
  await share('Team', pia)
  await share('Team', quin)
  const folder = mac.index!.liveFolders()[0].folderId
  const docId = mac.index!.docIdForPath('Secret.md') as string
  const room = docRoom(docId)
  const folderEpoch = lie(pia, room, folder)
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  check(await eventually(() => files(pia).some((path) => path.endsWith('Secret.md')), 15_000), 'Pia has the note', files(pia))
  await delay(1_500)
  const opened = await mirrorOf(quin).opened(folder)
  opened!.index.add(docId, 'Secret.md', quin.accountId)
  await delay(4_000)
  console.log(`      Pia's index has it in the folder: ${String(pia.index!.entry(docId)?.folder === folder)}; the owner's: ${String(mac.index!.entry(docId)?.folder === folder)}`)
  const at = pia.index!.entry(docId)!.path
  await pia.vault.userWrite(at, `${pia.vault.text(at)}written by Pia\n`)
  await delay(5_000)
  const log = (await mac.api.log(room)) as unknown as { frames: Array<{ epoch: number; data: string }> }
  let read = 0
  for (const frame of log.frames) {
    const team = await ringOf(quin).folderKey(folder, folderEpoch)
    if (!team) continue
    const key = await aesKey(await folderKeys.doc(team as never, docId, frame.epoch))
    if (await decrypt(key, fromBase64(frame.data), frameAad(room, frame.epoch)).then(() => true, () => false)) read += 1
  }
  check((await ringOf(quin).folderKey(folder, folderEpoch)) !== null && log.frames.length > 0, "Quin holds the folder's key", log.frames.length)
  check(read === 0, 'EXPECTED SAFE: and opens nothing Pia wrote into the secret with it', read)
  console.log(`      what she wrote reached the owner: ${String(says(mac, 'written by Pia'))}`)
})

await round('Quin alone, the note having been in the folder once', { 'Team/Hub.md': 'hub\n', 'Team/Secret.md': 'the secret\n', 'Mine.md': 'mine\n' }, async ({ mac, pia, quin, share }) => {
  await share('Team', pia)
  await share('Team', quin)
  const folder = mac.index!.liveFolders()[0].folderId
  const docId = mac.index!.docIdForPath('Team/Secret.md') as string
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  await delay(2_000)
  await move(mac, 'Team/Secret.md', 'Secret.md')
  await delay(6_000)
  check(files(pia).some((path) => path.endsWith('Secret.md')) && pia.index!.entry(docId)?.owner !== undefined, 'Pia has the note on its own still', pia.index!.entry(docId))
  // Nothing takes the folder off her entry; with an honest server that is harmless (`given-twice-and-moved-out.mts`).
  console.log(`      her entry names the folder it left: ${String(pia.index!.entry(docId)?.folder === folder)}`)
  const opened = await mirrorOf(quin).opened(folder)
  opened!.index.revive(docId, 'Secret.md', quin.accountId)
  await delay(4_000)
  console.log(`      Pia's index has it in the folder: ${String(pia.index!.entry(docId)?.folder === folder)}; the owner's: ${String(mac.index!.entry(docId)?.folder === folder)}`)
  opened!.index.markDeleted(docId, quin.accountId)
  await delay(4_000)
  known(files(pia).some((path) => path.endsWith('Secret.md')), 'the note Pia was given on its own is hers still, whatever Quin says of it in the folder', files(pia))
  check(files(mac).includes('Secret.md'), "it is in the owner's vault", files(mac))
  console.log(`      Pia: ${holds(pia)}`)
})

await round('the server and Quin, nothing written into the folder: the note was in it once', { 'Team/Hub.md': 'hub\n', 'Team/Secret.md': 'the secret\n', 'Mine.md': 'mine\n' }, async ({ mac, pia, quin, share }) => {
  await share('Team', pia)
  await share('Team', quin)
  const folder = mac.index!.liveFolders()[0].folderId
  const docId = mac.index!.docIdForPath('Team/Secret.md') as string
  const room = docRoom(docId)
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  await delay(2_000)
  const before = ((await mac.api.keys(room)) as unknown as Keys).epoch
  const folderEpoch = lie(pia, room, folder)
  await move(mac, 'Team/Secret.md', 'Secret.md')
  await delay(6_000)
  const now = ((await mac.api.keys(room)) as unknown as Keys).epoch
  check(now > before, 'the note went to a new epoch as it left the folder', [before, now])
  const at = files(pia).find((path) => path.endsWith('Secret.md')) as string
  await pia.vault.userWrite(at, `${pia.vault.text(at)}written by Pia\n`)
  await delay(5_000)
  const log = (await mac.api.log(room)) as unknown as { frames: Array<{ epoch: number; data: string }> }
  const after = log.frames.filter(({ epoch }) => epoch >= now)
  let read = 0
  for (const frame of after) {
    const team = await ringOf(quin).folderKey(folder, folderEpoch)
    if (!team) continue
    const key = await aesKey(await folderKeys.doc(team as never, docId, frame.epoch))
    if (await decrypt(key, fromBase64(frame.data), frameAad(room, frame.epoch)).then(() => true, () => false)) read += 1
  }
  check((await ringOf(quin).folderKey(folder, folderEpoch)) !== null, "Quin holds the folder's key")
  check(read === 0, 'EXPECTED SAFE: and opens nothing written into the note after it left the folder', { frames: after.length, read })
  console.log(`      what she wrote reached the owner: ${String(says(mac, 'written by Pia'))}; her cloud: ${String(pia.store!.noteState(pia.vault.file(at)))}`)
})

await end()
