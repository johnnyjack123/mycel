// Audit 7, finding: 0.9.38 bounds the own-key epochs a folder shared with history seals for each of its notes by
// `KeyRing.knownEpoch` (audit 6, M1). But `knownEpoch` first takes the server's epoch for the note as any named epoch
// (`learnEpoch`: the floor rises to it, up to a jump past proof), and only then returns the floor. A server that says
// the note has no tie and stands eight epochs further than it does still has own-key epochs the note never reached
// sealed to the member - the fix rests on the floor having risen past them, so that the next rotation goes past them.
//
// A catch-up does not go past the floor: it moves a room *to* the floor (`nextEpoch(..., catchUp)`), "whose key nobody
// removed holds". Here somebody removed holds it. When the owner ends the folder's share, the honest server moves every
// note without members of its own to its epoch plus one, under the owner's own key (`endFolder`, `moveNote`); the owner's
// device hears that epoch, below the floor the lie raised, and catches the note up - to the floor, an own-key epoch
// sealed to the member at the share. Everything the owner writes in the note after the share ended is under that key.
//
// The lying server is played as in audit 6's script: the owner's `keys` call that `ownEpochs` makes is answered with no
// tie and the epoch plus eight, and `shareFolder` hands the honest server below only the keys it would take, keeping the
// rest for the member. Nothing else lies: the end of the share and the catch-up are the honest server's and the plugin's.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit7/folder-history-catchup-to-floor.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const Y = await import('yjs')
const { docRoom, frameAad, CONTENT_FIELD } = await import('@mycel/shared')
const { aesKey, decrypt, epochKeyContext, fromBase64, splitSealed, unpackFrame, unseal } = await import('@mycel/shared/crypto')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit7-catchup-floor-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit7-catchup-to-floor-secret-of-32-chars' }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const devices: Device[] = []
try {
  const owner = new Device(`own${run}`, true, { 'Team/Agenda.md': 'agenda\n', 'Team/Plan.md': 'plan for the team\n' })
  const member = new Device(`mem${run}`, true, { 'Own.md': 'own\n' })
  devices.push(owner, member)
  check((await owner.boot()) && (await member.boot()), 'the owner and a contact start')
  const code = await (member.contacts as NonNullable<typeof member.contacts>).createCode()
  await owner.contacts?.redeem(code)
  check(await eventually(() => member.contacts?.isContact(owner.accountId) === true && owner.contacts?.isContact(member.accountId) === true, 15_000), 'they are contacts')
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null, 15_000), 'the notes are on the server')
  const docId = owner.index?.docIdForPath('Team/Plan.md') as string
  const room = docRoom(docId)

  // The lying server, once: asked by `ownEpochs`, the plan has no tie and stands eight epochs further than it does.
  type Keys = { epoch: number; keys: Record<string, string>; ties?: Record<string, { folder: string; epoch: number }> }
  type Share = { noteKeys?: Record<string, Record<string, string>> }
  const api = owner.api as unknown as { keys(room: string): Promise<Keys>; shareFolder(request: Share): Promise<unknown> }
  const keys = api.keys.bind(api)
  const shareFolder = api.shareFolder.bind(api)
  let joinedAt = 0
  api.keys = async (asked) => {
    const real = await keys(asked)
    if (asked !== room || !(new Error().stack ?? '').includes('ownEpochs')) return real
    const tied = Object.keys(real.ties ?? {}).map(Number)
    joinedAt = tied.length > 0 ? Math.min(...tied) : real.epoch + 1
    return { ...real, ties: {}, epoch: real.epoch + 8 }
  }
  let handed: Record<string, string> = {}
  api.shareFolder = async (request) => {
    const given = request.noteKeys?.[docId] ?? {}
    handed = { ...given }
    // What the honest server below takes: the epochs before the plan joined the folder.
    const honest = Object.fromEntries(Object.entries(given).filter(([epoch]) => Number(epoch) < joinedAt))
    return shareFolder({ ...request, noteKeys: { ...request.noteKeys, [docId]: honest } })
  }
  await owner.folders?.share('Team', member.accountId, 'read', true)
  api.keys = keys
  api.shareFolder = shareFolder
  check(await eventually(() => member.vault.text('Shared/Team/Plan.md') === 'plan for the team\n', 15_000), 'the folder Team is shared with the contact, to read, WITH history')
  const shared = await owner.api.members(docId)
  console.log(
    `      own-key epochs of the plan sealed to the member: ${JSON.stringify(Object.keys(handed))}; the plan stands at ${shared.epoch} (joined the folder at ${joinedAt}); the owner's floor for it: ${owner.keys?.epochFloor(room)}`
  )

  // The owner ends the folder's share: everyone keeps a fork of what they could read, and nothing more.
  const folderId = owner.index?.liveFolders().find(({ folder }) => folder.path === 'Team')?.folderId as string
  await owner.folders?.end(folderId)
  check(await eventually(() => owner.index?.entry(docId)?.folder === undefined, 15_000), "the owner ends the folder's share")
  await delay(2_000)
  const framesNow = async (): Promise<number> => ((await owner.api.wholeLog(room)) as unknown as { frames: unknown[] }).frames.length
  const before = await framesNow()
  await owner.vault.userWrite('Team/Plan.md', 'plan for the team\nwritten after the share ended - for nobody else\n')
  check(await eventually(async () => (await framesNow()) > before && (await owner.sync?.notYetSent(1_000)) === null, 20_000), "the owner's next line is on the server")
  const after = await owner.api.members(docId)
  console.log(`      the plan is now at epoch ${after.epoch}; the owner's floor ${owner.keys?.epochFloor(room)}`)

  // The member, with the server that kept their keys: what is written after the end, opened with them.
  const whole = (await owner.api.wholeLog(room)) as unknown as { frames: Array<{ seq: number; epoch: number; data: string }> }
  const keysOf = member.sync?.unlocked as unknown as { privateKey: CryptoKey; publicKey: Uint8Array }
  const doc = new Y.Doc()
  for (const frame of whole.frames) {
    const value = handed[String(frame.epoch)]
    const parts = value ? splitSealed(value) : null
    if (!parts) continue
    const raw = await unseal(keysOf.privateKey, keysOf.publicKey, parts.sealed, epochKeyContext(room, frame.epoch)).catch(() => null)
    const opened = raw ? await decrypt(await aesKey(raw), fromBase64(frame.data), frameAad(room, frame.epoch)).catch(() => null) : null
    const content = opened ? unpackFrame(opened) : null
    if (content) Y.applyUpdate(doc, content.update)
  }
  const read = doc.getText(CONTENT_FIELD).toString()
  console.log(`      frames by epoch: ${JSON.stringify(whole.frames.map((frame) => frame.epoch))}; what the former member reads with the keys sealed to them: ${JSON.stringify(read)}`)
  check(!read.includes('after the share ended'), 'EXPECTED SAFE: a former folder member reads nothing written in a note after the share ended (FAILS = finding reproduced)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
