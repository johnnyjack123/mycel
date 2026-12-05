// Audit 8, finding: audit 7 H1's fix keeps a note from being written under a folder epoch below the folder room's floor -
// `KeyRing.tieAgrees` for `pack`, `mayEncrypt` and presence, and `Sharing.nextTie` for a note's own rotations. A note
// that *joins* a folder goes another way: `Folders.join` ties it to the folder epoch the server names (`state.epoch`) and
// writes the whole note as its starting point (`startingPoint`: `noteKeyUnder` + `packAsOwner`, no floor, no tie check)
// under that folder epoch's key. So the case H1 was about - the honest server restored from a backup taken before a
// member was revoked from the folder - is open again for every existing note the owner moves into the folder while the
// folder waits to move on (its catch-up stops on the member the restored server lists again, and a window asks): the
// note's whole text goes to the server under the folder key the revoked member kept, and the restored server hands it
// to them through its ordinary API. Nobody lies.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit8/move-in-under-revoked-folder-key.mts
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const Y = await import('yjs')
const { docRoom, folderRoom, frameAad, snapshotAad, CONTENT_FIELD } = await import('@mycel/shared')
const { aesKey, decrypt, epochKeyContext, folderKeys, fromBase64, splitSealed, unpackFrame, unseal } = await import('@mycel/shared/crypto')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit8-move-in-revoked-'))
const live = join(root, 'live')
let port = 0
async function serve() {
  const started = await startServer(
    loadConfig({ HOST: '127.0.0.1', PORT: String(port), MYCEL_DATA_DIR: live, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit8-move-in-revoked-secret-of-32-chars' }),
    { logger: false, paceMs: 0, maxFailures: 1_000 }
  )
  port = started.port
  useServer(`ws://127.0.0.1:${port}`)
  return started
}
let server = await serve()

const DIARY = 'my private diary - moved into the folder after the revocation, for nobody but the folder as it is now\n'
const run = Date.now().toString(36)
const devices: Device[] = []
try {
  const owner = new Device(`own${run}`, true, { 'Team/Agenda.md': 'agenda\n', 'Team/Plan.md': 'plan for the team\n', 'Diary.md': DIARY })
  const member = new Device(`mem${run}`, true, { 'Own.md': 'own\n' })
  devices.push(owner, member)
  check((await owner.boot()) && (await member.boot()), 'the owner and a contact start')
  const code = await (member.contacts as NonNullable<typeof member.contacts>).createCode()
  await owner.contacts?.redeem(code)
  check(await eventually(() => member.contacts?.isContact(owner.accountId) === true && owner.contacts?.isContact(member.accountId) === true, 15_000), 'they are contacts')
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null, 15_000), 'the notes are on the server')
  await owner.folders?.share('Team', member.accountId, 'read', false)
  check(await eventually(() => member.vault.text('Shared/Team/Plan.md') === 'plan for the team\n', 15_000), 'the folder Team is shared with the contact, to read')
  const folderId = owner.index?.liveFolders().find(({ folder }) => folder.path === 'Team')?.folderId as string
  const diaryId = owner.index?.docIdForPath('Diary.md') as string
  const fld = folderRoom(folderId)
  await delay(1_000)

  // Last night's backup of the server.
  await owner.shutdown()
  await member.shutdown()
  await server.close()
  cpSync(live, join(root, 'backup'), { recursive: true })
  server = await serve()
  check(await owner.boot(), 'the owner starts again')
  await delay(1_000)

  // The owner removes the contact from the folder.
  await owner.folders?.revoke(folderId, member.accountId)
  console.log(`      revoked: the folder at ${(await owner.api.folderState(folderId)).epoch}, the owner's floor ${owner.keys?.epochFloor(fld)}`)
  await delay(1_500)
  await owner.shutdown()

  // The server breaks and is restored from last night's backup - before the revocation.
  await server.close()
  rmSync(live, { recursive: true, force: true })
  cpSync(join(root, 'backup'), live, { recursive: true })
  server = await serve()
  owner.recoveryAnswer = 'device'
  check(await owner.boot(), 'the owner starts against the restored server')
  await owner.recovery?.settled().catch(() => undefined)
  await delay(3_000)
  console.log(
    `      the folder: the server's epoch ${(await owner.api.folderState(folderId)).epoch}, the owner's floor ${owner.keys?.epochFloor(fld)}; the window about the member the restored server lists: ${owner.unknownMembers.length > 0}`
  )

  // Meanwhile the owner moves an existing note into the folder and says yes when asked.
  owner.moveInAnswer = 'share'
  await owner.vault.rename(owner.vault.file('Diary.md'), 'Team/Diary.md')
  const joined = await eventually(async () => {
    const keys = await owner.api.keys(docRoom(diaryId)).catch(() => null)
    return Boolean(keys && Object.values(keys.ties ?? {}).some((tie) => tie.folder === folderId))
  }, 20_000)
  const ties = (await owner.api.keys(docRoom(diaryId))).ties
  console.log(`      the diary joined the folder: ${joined}; its ties ${JSON.stringify(ties)}; asked about moving it in: ${owner.askedMoveIn.includes('Team/Diary.md')}`)

  // The revoked contact, a member again on the restored server, reads through the ordinary API with the keys they kept.
  type Theirs = {
    log(room: string): Promise<{ snapshot: { uptoSeq: number; epoch: number; data: string } | null; frames: Array<{ seq: number; epoch: number; data: string }> }>
    keys(room: string): Promise<{ keys: Record<string, string>; ties?: Record<string, { folder: string; epoch: number }> }>
  }
  check(await member.boot().then(() => true, () => false), 'the revoked member starts against the restored server')
  const theirs = member.api as unknown as Theirs
  const keysOf = member.sync?.unlocked as unknown as { privateKey: CryptoKey; publicKey: Uint8Array }
  const sealedFolder = (await theirs.keys(fld).catch(() => ({ keys: {} as Record<string, string> }))).keys
  const room = docRoom(diaryId)
  const noteTies = (await theirs.keys(room).catch(() => ({ keys: {}, ties: {} }))).ties ?? {}
  const keyFor = async (epoch: number): Promise<CryptoKey | null> => {
    const tie = noteTies[String(epoch)]
    const value = tie ? sealedFolder[String(tie.epoch)] : undefined
    const parts = value ? splitSealed(value) : null
    if (!tie || !parts) return null
    const opened = await unseal(keysOf.privateKey, keysOf.publicKey, parts.sealed, epochKeyContext(fld, tie.epoch)).catch(() => null)
    return opened ? aesKey(await folderKeys.doc(opened, diaryId, epoch)) : null
  }
  const doc = new Y.Doc()
  const log = await theirs.log(room).catch(() => ({ snapshot: null, frames: [] }))
  if (log.snapshot) {
    const key = await keyFor(log.snapshot.epoch)
    const plain = key ? await decrypt(key, fromBase64(log.snapshot.data), snapshotAad(room, log.snapshot.epoch)).catch(() => null) : null
    const content = plain ? unpackFrame(plain) : null
    if (content) Y.applyUpdate(doc, content.update)
  }
  for (const frame of log.frames) {
    const key = await keyFor(frame.epoch)
    const plain = key ? await decrypt(key, fromBase64(frame.data), frameAad(room, frame.epoch)).catch(() => null) : null
    const content = plain ? unpackFrame(plain) : null
    if (content) Y.applyUpdate(doc, content.update)
  }
  const read = doc.getText(CONTENT_FIELD).toString()
  console.log(`      the folder epochs whose keys the revoked member holds: ${JSON.stringify(Object.keys(sealedFolder))}`)
  console.log(`      what they read of the diary: ${JSON.stringify(read)}`)
  check(!read.includes('private diary'), 'EXPECTED SAFE: a note moved into the folder after a revocation is never written under the folder key the revoked member kept (FAILS = finding reproduced)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
