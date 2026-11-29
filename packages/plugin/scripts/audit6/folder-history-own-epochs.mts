// Audit 6, finding: 0.9.37's M1 fix bounds what a share *with history* seals by this account's floor - for a note
// (`Sharing.share`) and for a folder's own keys (`Folders.share`: `upTo = min(state.epoch, epochFloor)`). The third
// thing a folder's share with history seals is not bounded: each note's epochs from before it joined the folder, under
// the note's *own* key (`Folders.ownEpochs`). Which epochs those are comes from the server's word alone -
// `api.keys(docRoom)`: "the first epoch tied to this folder, or the room's epoch plus one". A server that says the note
// has no tie and stands at a later epoch than it does has the owner seal own-key epochs the note never reached.
//
// The note's own key is the one it goes back to when it leaves the folder: moved out by the owner (`moveOut`), or
// the folder's share ended (`end`, the server's `endFolder`: "every note goes back under the owner's own key"). The
// next epoch is the floor plus one - one of those sealed to the member. So the member, who keeps a fork of what they
// could read and nothing more, reads everything the owner writes in the note after it left the folder.
//
// The lying server is played by wrapping the owner's `keys` call - only the one `ownEpochs` makes - and `shareFolder`
// (whose keys beyond the note's epoch the honest server below would refuse; the attacker server keeps them for the
// member). The member then opens what is written after the move with the keys sealed to them.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit6/folder-history-own-epochs.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, Device, eventually, finish, useServer } from '../harness.mjs'

const Y = await import('yjs')
const { docRoom, frameAad, CONTENT_FIELD } = await import('@mycel/shared')
const { aesKey, decrypt, epochKeyContext, fromBase64, splitSealed, unpackFrame, unseal } = await import('@mycel/shared/crypto')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit6-folder-own-epochs-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit6-folder-own-epochs-secret-32-chars' }),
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

  // The lying server: asked by `ownEpochs`, the plan has no tie and stands eight epochs further than it does.
  type Keys = { epoch: number; keys: Record<string, string>; ties?: Record<string, { folder: string; epoch: number }> }
  type Share = { noteKeys?: Record<string, Record<string, string>> }
  const api = owner.api as unknown as { keys(room: string): Promise<Keys>; shareFolder(request: Share): Promise<unknown> }
  const keys = api.keys.bind(api)
  const shareFolder = api.shareFolder.bind(api)
  api.keys = async (asked) => {
    const real = await keys(asked)
    if (asked !== room || !(new Error().stack ?? '').includes('ownEpochs')) return real
    return { ...real, ties: {}, epoch: real.epoch + 8 }
  }
  let handed: Record<string, string> = {}
  api.shareFolder = async (request) => {
    const given = request.noteKeys?.[docId] ?? {}
    handed = { ...given }
    // What the honest server below takes: the epochs before the plan joined the folder (it joined at 1).
    const honest = Object.fromEntries(Object.entries(given).filter(([epoch]) => Number(epoch) < 1))
    return shareFolder({ ...request, noteKeys: { ...request.noteKeys, [docId]: honest } })
  }

  await owner.folders?.share('Team', member.accountId, 'read', true)
  api.keys = keys
  api.shareFolder = shareFolder
  check(await eventually(() => member.vault.text('Shared/Team/Plan.md') === 'plan for the team\n', 15_000), 'the folder Team is shared with the contact, to read, WITH history')
  console.log(`      own-key epochs of the plan sealed to the member: ${JSON.stringify(Object.keys(handed))} (the plan stands at ${(await owner.api.members(docId)).epoch})`)

  // The owner moves the plan out of the folder: it leaves the share, under its own key from now on.
  await owner.vault.rename(owner.vault.file('Team/Plan.md'), 'Plan.md')
  check(await eventually(() => owner.index?.entry(docId)?.folder === undefined && owner.folderNews.some((news) => news.kind === 'moved-out'), 15_000), 'the owner moves the plan out of the folder')
  await owner.vault.userWrite('Plan.md', 'plan for the team\nwritten after it left the folder - for nobody else\n')
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null, 15_000), "the owner's next line is on the server")
  const left = await owner.api.members(docId)
  console.log(`      the plan is now at epoch ${left.epoch}, members ${JSON.stringify(left.members.map((m) => m.account.slice(0, 8)))}`)

  // The member opens what the server gives them with the keys the owner sealed to them.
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
  console.log(`      frames by epoch: ${JSON.stringify(whole.frames.map((frame) => frame.epoch))}; what the member reads with the keys sealed to them: ${JSON.stringify(read)}`)
  check(!read.includes('after it left'), 'EXPECTED SAFE: a folder member reads nothing written in a note after it left the folder (FAILS = finding reproduced)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
