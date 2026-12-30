// Not a finding: what lies next to the fix of O1. A note given to someone on its own is written under the key its owner sealed for
// it, whatever folder the server says it is in. The check that was in the way there is against a server's lie, and has to hold:
// `Team` is shared with Pia and Quin, `Secret.md` with Pia alone, and the server - working with Quin - says that the secret is a
// note of the folder. Its key would derive from the folder's then, which Quin holds.
//
// The lying server is played by what Pia's device hears of the note's folder.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/on-its-own-and-a-lying-server.mts [1-2]
import { check, delay, end, eventually, files, holds, round, type Device } from './scene.js'

const { docRoom, folderRoom, frameAad } = await import('@mycel/shared')
const { aesKey, decrypt, folderKeys, fromBase64 } = await import('@mycel/shared/crypto')

type Tie = { folder: string; epoch: number }
type Keys = { epoch: number; keys: Record<string, string>; ties?: Record<string, Tie> }
interface Ring {
  api: { keys(room: string): Promise<Keys> }
  epochFloor(room: string): number
  learnTie(room: string, epoch: number, tie: Tie | null): void
  folderKey(folderId: string, epoch: number): Promise<Uint8Array | null>
  sharedDocCrypto(docId: string, owner: string): { key(epoch: number): Promise<CryptoKey | null>; mayEncrypt?(epoch: number): Promise<boolean>; pack(epoch: number, at: number, update: Uint8Array): Promise<unknown> }
}

const NOTES = { 'Team/Hub.md': 'hub\n', 'Secret.md': 'the secret\n', 'Mine.md': 'mine\n' }
const ringOf = (device: Device): Ring => device.keys as unknown as Ring

/** From now on Pia's device hears that the note is in the folder; `withheld`: and nothing of the keys sealed to her for it. */
function lie(pia: Device, room: string, folder: string, withheld: () => boolean): number {
  const ring = ringOf(pia)
  const said = { folder, epoch: ring.epochFloor(folderRoom(folder)) }
  const keys = ring.api.keys.bind(ring.api)
  const learn = ring.learnTie.bind(ring)
  ring.api.keys = async (asked) => {
    const real = await keys(asked)
    if (asked !== room) return real
    const ties = Object.fromEntries(Array.from({ length: real.epoch + 1 }, (_, epoch) => [String(epoch), said]))
    return { ...real, ties, ...(withheld() ? { keys: {} } : {}) }
  }
  ring.learnTie = (of, epoch, tie) => learn(of, epoch, of === room ? said : tie)
  return said.epoch
}

await round('the server ties a note given on its own to a folder of hers', NOTES, async ({ mac, pia, quin, share }) => {
  await share('Team', pia)
  await share('Team', quin).catch(() => undefined)
  const folder = mac.index!.liveFolders()[0].folderId
  const docId = mac.index!.docIdForPath('Secret.md') as string
  const room = docRoom(docId)
  const folderEpoch = lie(pia, room, folder, () => false)
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  check(await eventually(() => files(pia).some((path) => path.endsWith('Secret.md')), 15_000), 'Pia has the note', files(pia))
  await delay(1_000)
  const at = files(pia).find((path) => path.endsWith('Secret.md')) as string
  await pia.vault.userWrite(at, `${pia.vault.text(at)}written by Pia\n`)
  check(await eventually(() => mac.vault.text('Secret.md')?.includes('written by Pia') === true, 8_000), 'what she writes reaches the owner', holds(mac))

  // Quin's side: every key of the folder, on every frame of the note.
  const log = (await mac.api.log(room)) as unknown as { frames: Array<{ epoch: number; data: string }> }
  let opened = 0
  for (const frame of log.frames) {
    const team = await ringOf(quin).folderKey(folder, folderEpoch)
    if (!team) continue
    const key = await aesKey(await folderKeys.doc(team as never, docId, frame.epoch))
    if (await decrypt(key, fromBase64(frame.data), frameAad(room, frame.epoch)).then(() => true, () => false)) opened += 1
  }
  check((await ringOf(quin).folderKey(folder, folderEpoch)) !== null && log.frames.length > 0, 'Quin holds the folder\'s key', log.frames.length)
  check(opened === 0, 'EXPECTED SAFE: and opens nothing of the note with it', opened)
})

await round('the key sealed to her is withheld, and comes once the folder\'s was taken', NOTES, async ({ mac, pia, share }) => {
  await share('Team', pia)
  const folder = mac.index!.liveFolders()[0].folderId
  const docId = mac.index!.docIdForPath('Secret.md') as string
  let withheld = true
  lie(pia, docRoom(docId), folder, () => withheld)
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  const { epoch } = await mac.api.members(docId)
  const crypto = ringOf(pia).sharedDocCrypto(docId, mac.accountId)
  check((await crypto.key(epoch)) !== null, 'without the sealed key her device takes the folder\'s, to read')
  check((await crypto.mayEncrypt?.(epoch)) === false && (await crypto.pack(epoch, Date.now(), new Uint8Array([0, 0]))) === null, 'EXPECTED SAFE: nothing is written under it')
  withheld = false
  await crypto.key(epoch)
  check((await crypto.pack(epoch, Date.now(), new Uint8Array([0, 0]))) === null, 'EXPECTED SAFE: nor once the sealed one arrived, by a push that holds the folder\'s')
})

await end()
