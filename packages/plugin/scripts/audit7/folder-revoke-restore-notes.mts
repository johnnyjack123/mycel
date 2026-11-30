// Audit 7, finding: invariant 33 for the notes of a shared folder. Revoking a member of a folder moves the folder room to
// a new epoch, and every note in it too - the notes with members of their own by the device (`Folders.rotationFor`,
// `moved` raises their floor), every other note by the server alone (`moveNote`: its epoch plus one, tied to the folder's
// new epoch). The revoking device's floor rises for the folder room, but for a note without members of its own - most
// notes of a folder - only if the note is open somewhere and hears the server's `rekey`. A note let go for memory, as
// most are (`maxLoadedDocuments`, "every note live"), keeps the floor of the epoch before the revocation. And nothing
// compares a note's tie with the folder room's floor: an epoch tied to a folder epoch the device has left behind is
// written under, its key derived from that folder epoch's key - which the revoked member holds.
//
// So the honest server restored from a backup taken before the revocation - the case invariant 33 exists for - has the
// owner's device go on writing into the folder's notes under the folder epoch before the revocation. The folder room is
// behind its floor, and its catch-up stops on the member the restored server lists again (`UnknownMembersError`); a note
// let go at the revocation is not behind its own floor and is written under at once; a note open then is caught up
// (`Sharing.catchUpEpoch`) - tied to the folder epoch the server names (`nextTie`), the one before the revocation. The
// revoked member, a member again on the restored server, reads both through the server's ordinary API with the folder
// key they kept. Nobody lies.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit7/folder-revoke-restore-notes.mts
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const Y = await import('yjs')
const { docRoom, folderRoom, frameAad, CONTENT_FIELD } = await import('@mycel/shared')
const { aesKey, decrypt, epochKeyContext, folderKeys, fromBase64, splitSealed, unpackFrame, unseal } = await import('@mycel/shared/crypto')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit7-folder-revoke-restore-'))
const live = join(root, 'live')
let port = 0
async function serve() {
  const started = await startServer(
    loadConfig({ HOST: '127.0.0.1', PORT: String(port), MYCEL_DATA_DIR: live, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit7-folder-revoke-restore-secret-32-chars' }),
    { logger: false, paceMs: 0, maxFailures: 1_000 }
  )
  port = started.port
  useServer(`ws://127.0.0.1:${port}`)
  return started
}
let server = await serve()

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
  await owner.folders?.share('Team', member.accountId, 'read', true)
  check(await eventually(() => member.vault.text('Shared/Team/Plan.md') === 'plan for the team\n', 15_000), 'the folder Team is shared with the contact, to read')
  const folderId = owner.index?.liveFolders().find(({ folder }) => folder.path === 'Team')?.folderId as string
  const docId = owner.index?.docIdForPath('Team/Plan.md') as string
  const room = docRoom(docId)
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
  // The plan let go for memory, as any note not touched for a while: watched, not open.
  await (owner.store as unknown as { dropHandle(docId: string, clear: boolean, watch: boolean): Promise<void> }).dropHandle(docId, false, true)
  check(await eventually(() => owner.socket?.isWatched(room) === true, 5_000), 'the plan is let go: watched, not open')
  const planBefore = (await owner.api.members(docId)).epoch
  const folderBefore = (await owner.api.folderState(folderId)).epoch

  // The owner revokes the member: the folder and every note in it move on.
  await owner.folders?.revoke(folderId, member.accountId)
  const planAfter = (await owner.api.members(docId)).epoch
  const folderAfter = (await owner.api.folderState(folderId)).epoch
  console.log(
    `      revoked: the folder ${folderBefore} -> ${folderAfter} (the owner's floor ${owner.keys?.epochFloor(fld)}), the plan ${planBefore} -> ${planAfter} (the owner's floor ${owner.keys?.epochFloor(room)})`
  )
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
  await delay(2_000)
  // The owner writes in both notes: the plan, let go at the revocation, and the agenda, open then.
  const agendaId = owner.index?.docIdForPath('Team/Agenda.md') as string
  const write = async (path: string, docOf: string, line: string): Promise<boolean> => {
    const at = (await owner.api.log(docRoom(docOf))).headSeq
    const view = owner.open(path)
    await delay(1_500)
    view.type(line)
    const landed = await eventually(async () => (await owner.api.log(docRoom(docOf))).headSeq > at, 20_000)
    owner.close(view)
    const now = await owner.api.log(docRoom(docOf))
    console.log(
      `      ${path}: new frames by epoch ${JSON.stringify(now.frames.filter((frame) => frame.seq > at).map((frame) => frame.epoch))}, ties ${JSON.stringify((await owner.api.keys(docRoom(docOf))).ties)}; the owner's floor ${owner.keys?.epochFloor(docRoom(docOf))}`
    )
    return landed
  }
  const planAt = (await owner.api.log(docRoom(docId))).headSeq
  const agendaAt = (await owner.api.log(docRoom(agendaId))).headSeq
  const planLanded = await write('Team/Plan.md', docId, 'written after the revocation - for nobody else\n')
  const agendaLanded = await write('Team/Agenda.md', agendaId, 'agenda written after the revocation - for nobody else\n')
  console.log(`      the folder: the owner's floor ${owner.keys?.epochFloor(fld)}, the server's ${(await owner.api.folderState(folderId)).epoch}; the member the restored server lists asked about: ${owner.unknownMembers.length > 0}`)
  // Fixed (0.9.39): nothing is written under the folder epoch before the revocation - the notes wait for their folder,
  // what was typed kept as unsent. The owner deals with the member the restored server lists, as its window asks: takes
  // them out again. The folder and every note in it move on, and what waited goes out.
  console.log(`      written meanwhile: the plan ${planLanded}, the agenda ${agendaLanded}`)
  check(
    !planLanded && !agendaLanded,
    'EXPECTED SAFE: while the folder waits, nothing is written under the folder epoch the revoked member holds (FAILS = finding reproduced)'
  )
  await owner.folders?.revoke(folderId, member.accountId)
  check(
    await eventually(
      async () => (await owner.api.log(docRoom(docId))).headSeq > planAt && (await owner.api.log(docRoom(agendaId))).headSeq > agendaAt,
      30_000
    ),
    "once the folder moved on, the owner's lines in both notes reach the server"
  )

  // The revoked member - a member again on the restored server - reads through the ordinary API with the keys they kept.
  type Theirs = {
    log(room: string): Promise<{ frames: Array<{ seq: number; epoch: number; data: string }> }>
    keys(room: string): Promise<{ keys: Record<string, string>; ties?: Record<string, { folder: string; epoch: number }> }>
  }
  const theirs = member.api as unknown as Theirs
  const keysOf = member.sync?.unlocked as unknown as { privateKey: CryptoKey; publicKey: Uint8Array }
  // Their token: they sign in again, as any device of theirs would.
  check(await member.boot().then(() => true, () => false), 'the revoked member starts against the restored server')
  // Taken out again (above), the server answers them `revoked` - they read nothing at all, which is the point.
  const sealedFolder = (await theirs.keys(fld).catch(() => ({ keys: {} as Record<string, string> }))).keys
  const readAs = async (docOf: string): Promise<string> => {
    const noteRoom = docRoom(docOf)
    const sealedNote = (await theirs.keys(noteRoom)).keys
    const ties = (await theirs.keys(noteRoom)).ties ?? {}
    const doc = new Y.Doc()
    let raw = ''
    for (const frame of (await theirs.log(noteRoom)).frames) {
      const tie = ties[String(frame.epoch)]
      // An epoch the note spent in the folder opens with the folder epoch's key; one before it, with the note's own key
      // the share with history sealed to them.
      const value = tie ? sealedFolder[String(tie.epoch)] : sealedNote[String(frame.epoch)]
      const parts = value ? splitSealed(value) : null
      if (!parts) continue
      const opened = await unseal(keysOf.privateKey, keysOf.publicKey, parts.sealed, tie ? epochKeyContext(fld, tie.epoch) : epochKeyContext(noteRoom, frame.epoch)).catch(() => null)
      if (!opened) continue
      const key = tie ? await folderKeys.doc(opened, docOf, frame.epoch) : opened
      const plain = await decrypt(await aesKey(key), fromBase64(frame.data), frameAad(noteRoom, frame.epoch)).catch(() => null)
      const content = plain ? unpackFrame(plain) : null
      if (!content) continue
      Y.applyUpdate(doc, content.update)
      raw += new TextDecoder().decode(content.update)
    }
    return doc.getText(CONTENT_FIELD).toString() || raw
  }
  const plan = await readAs(docId).catch(() => '')
  const agenda = await readAs(agendaId).catch(() => '')
  console.log(`      the folder epochs whose keys the revoked member holds: ${JSON.stringify(Object.keys(sealedFolder))}`)
  console.log(`      what they read of the plan: ${JSON.stringify(plan)}`)
  console.log(`      what they read of the agenda: ${JSON.stringify(agenda)}`)
  check(!plan.includes('after the revocation'), 'EXPECTED SAFE: a member revoked from a folder reads nothing written in a note let go at the time (FAILS = finding reproduced)')
  check(!agenda.includes('after the revocation'), 'EXPECTED SAFE: nor in a note open at the time, caught up after the restore (FAILS = finding reproduced)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
