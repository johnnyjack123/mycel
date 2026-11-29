// Audit 6, finding: 0.9.37's H1 fix asks for "the whole index" before *Replace all keys* writes a note anew - the
// index room listed, and every item of its log opened and signed. It cannot ask for the whole *log*: the server picks
// which items it hands over, and every item it ever stored opens and is signed. Handing over the log as it stood at an
// earlier moment - a prefix, every item genuine - makes the replacement decide by an earlier state of the account's own
// records, and both of the records it decides by are such logs:
//   A - the settings room, as it stood before the account revoked someone: their role (`shareRole`) and where their
//       access began (`shareSince`) are back, `recipient` takes them, and every key of the note - the new ones, under
//       which its whole history, also what was written after the revocation, is written anew - is sealed to them;
//   B - the index room, as it stood before a note was moved out of a shared folder: the note is "in" the folder again,
//       the folder's member is a recipient through the folder's role, and every key of the note is sealed to them -
//       also of the epochs after it left the folder.
// The server only has to list the person as holder of the note's epochs (`whole.keys`) and, for B, name the folder.
// Nothing of it is forged: every item the replacement reads was written by the account itself.
//
// The "server" is a wrapper around the victim's API calls (`wholeLog`, `rewrite`), as in audit 5's
// `replace-keys-unnamed-room.mts`; the sealed keys are taken from the rewrite request and opened with the other
// person's private key, then the rewritten frames read.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit6/replace-keys-replayed-records.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, Device, eventually, finish, useServer } from '../harness.mjs'

const Y = await import('yjs')
const { docRoom, frameAad, indexRoom, settingsRoom, CONTENT_FIELD } = await import('@mycel/shared')
const { aesKey, decrypt, epochKeyContext, fromBase64, splitSealed, unpackFrame, unseal } = await import('@mycel/shared/crypto')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit6-replace-replayed-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit6-replace-replayed-secret-of-32-chars' }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const devices: Device[] = []

type Whole = {
  epoch: number
  headSeq: number
  keys: Record<string, number[]>
  members: string[]
  folder?: string
  frames: Array<{ seq: number; epoch: number; data: string }>
  snapshots: Array<{ uptoSeq: number; epoch: number; data: string }>
}
type Request = {
  keys: Record<string, Record<string, string>>
  frames: Array<{ seq: number; data: string }>
  rotation?: { epoch: number; keys: Record<string, string>; folderEpoch?: number }
}
type Api = {
  wholeLog(room: string): Promise<Whole>
  rewrite(room: string, request: Request): Promise<unknown>
}

async function pair(tag: string, files: Record<string, string>): Promise<{ victim: Device; other: Device }> {
  const victim = new Device(`vic${tag}${run}`, true, files)
  const other = new Device(`oth${tag}${run}`, true, { 'Own.md': 'own\n' })
  devices.push(victim, other)
  check((await victim.boot()) && (await other.boot()), `${tag}: the victim and a contact start`)
  const code = await (other.contacts as NonNullable<typeof other.contacts>).createCode()
  await victim.contacts?.redeem(code)
  check(await eventually(() => other.contacts?.isContact(victim.accountId) === true && victim.contacts?.isContact(other.accountId) === true, 15_000), `${tag}: they are contacts`)
  check(await eventually(async () => (await victim.sync?.notYetSent(1_000)) === null, 15_000), `${tag}: the notes are on the server`)
  return { victim, other }
}

const allSent = async (device: Device): Promise<boolean> => eventually(async () => (await device.sync?.notYetSent(1_000)) === null, 15_000)

/**
 * The lying server: `replay` is handed over as it stood at `upTo` (every item genuine), `room` lists `other` as holding
 * every epoch (and, for B, lies in `folder`). Whatever the attacker server keeps for itself - keys for someone the honest
 * server below has no record of, a rotation it would refuse - is taken out of what goes on to the honest server.
 */
async function replaceUnder(victim: Device, other: Device, replay: string, upTo: number, room: string, folder: string | undefined): Promise<string> {
  const api = victim.api as unknown as Api
  const wholeLog = api.wholeLog.bind(api)
  const rewrite = api.rewrite.bind(api)
  api.wholeLog = async (asked) => {
    const whole = await wholeLog(asked)
    if (asked === replay) {
      return { ...whole, headSeq: upTo, frames: whole.frames.filter((frame) => frame.seq <= upTo), snapshots: whole.snapshots.filter((snapshot) => snapshot.uptoSeq <= upTo) }
    }
    if (asked !== room) return whole
    const every = Array.from({ length: whole.epoch + 1 }, (_value, epoch) => epoch)
    return { ...whole, ...(folder ? { folder } : {}), keys: { ...whole.keys, [other.accountId]: every }, members: [...whole.members, other.accountId] }
  }
  let captured: { keys: Record<string, string>; next: { epoch: number; key: string } | null; frames: Array<{ seq: number; data: string }> } | null = null
  api.rewrite = async (asked, request) => {
    // The replayed room: the attacker server takes the rewrite of the part it handed over.
    if (asked === replay) return undefined
    if (asked === room) {
      const nextKey = request.rotation?.keys[other.accountId]
      captured = {
        keys: request.keys[other.accountId] ?? {},
        next: request.rotation && nextKey ? { epoch: request.rotation.epoch, key: nextKey } : null,
        frames: request.frames
      }
      const { [other.accountId]: _taken, ...keys } = request.keys
      let rotation = request.rotation
      if (rotation) {
        const { [other.accountId]: _next, ...rest } = rotation.keys
        rotation = folder ? undefined : { ...rotation, keys: rest }
      }
      return rewrite(asked, { ...request, keys, rotation } as Request)
    }
    return rewrite(asked, request)
  }

  await victim.shutdown()
  const stopped = await victim.replaceKeys(`an entirely new horse, battery and staple ${room.slice(4, 10)}`).then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )
  api.wholeLog = wholeLog
  api.rewrite = rewrite
  console.log('      the replacement:', stopped ?? 'went through')
  const got = captured as typeof captured
  const sealed = got ? Object.entries(got.keys) : []
  console.log(`      keys of the note sealed to them: ${sealed.length}${got?.next ? `, and the next epoch ${got.next.epoch}` : ''}`)
  if (!got || sealed.length === 0) return ''
  const keysOf = other.sync?.unlocked as unknown as { privateKey: CryptoKey; publicKey: Uint8Array }
  const doc = new Y.Doc()
  for (const [epoch, value] of sealed) {
    const parts = splitSealed(value)
    if (!parts) continue
    const raw = await unseal(keysOf.privateKey, keysOf.publicKey, parts.sealed, epochKeyContext(room, Number(epoch))).catch(() => null)
    if (!raw) continue
    const key = await aesKey(raw)
    for (const frame of got.frames) {
      const opened = await decrypt(key, fromBase64(frame.data), frameAad(room, Number(epoch))).catch(() => null)
      const content = opened ? unpackFrame(opened) : null
      if (content) Y.applyUpdate(doc, content.update)
    }
  }
  return doc.getText(CONTENT_FIELD).toString()
}

try {
  // --- A: the settings as they stood before the revocation --------------------------------------------------------
  {
    console.log('\n  A: the settings room handed over as it stood before the account revoked someone')
    const { victim, other } = await pair('A', { 'Diary.md': 'written while it was shared\n' })
    const docId = victim.index?.docIdForPath('Diary.md') as string
    const room = docRoom(docId)
    const set = settingsRoom(victim.sync?.vault.vaultId as string)
    await victim.sharing?.share(docId, other.accountId, 'read', true)
    check(await eventually(() => other.vault.text('Shared/Diary.md') === 'written while it was shared\n', 15_000), 'A: the diary is shared with the contact, to read')
    check(await allSent(victim), "A: the victim's record of the share is on the server")
    const beforeRevoke = (await victim.api.wholeLog(set)).headSeq
    await victim.sharing?.revoke(docId, other.accountId)
    await victim.vault.userWrite('Diary.md', 'written while it was shared\nwritten after the revocation - for nobody else\n')
    check(await allSent(victim), "A: the revocation and the victim's next line are on the server")
    check(victim.settings?.shareRole(room, other.accountId) === null, 'A: this account records the contact as revoked')
    const read = await replaceUnder(victim, other, set, beforeRevoke, room, undefined)
    console.log('      what the revoked contact reads of the diary:', JSON.stringify(read))
    check(!read.includes('after the revocation'), 'A: EXPECTED SAFE: a revoked person gets no key of the note from a replacement (FAILS = finding reproduced)')
  }

  // --- B: the index as it stood before the note left the shared folder ----------------------------------------------
  {
    console.log('\n  B: the index room handed over as it stood before a note was moved out of a shared folder')
    const { victim, other } = await pair('B', { 'Team/Agenda.md': 'agenda\n', 'Team/Plan.md': 'plan for the team\n' })
    await victim.folders?.share('Team', other.accountId, 'read', false)
    const folderId = victim.index?.liveFolders().find(({ folder }) => folder.path === 'Team')?.folderId as string
    check(await eventually(() => other.vault.text('Shared/Team/Plan.md') === 'plan for the team\n', 15_000), 'B: the folder Team is shared with the contact, to read')
    const docId = victim.index?.docIdForPath('Team/Plan.md') as string
    const room = docRoom(docId)
    const idx = indexRoom(victim.sync?.vault.vaultId as string)
    check(await allSent(victim), "B: the victim's index is on the server")
    const beforeMove = (await victim.api.wholeLog(idx)).headSeq
    await victim.vault.rename(victim.vault.file('Team/Plan.md'), 'Plan.md')
    check(await eventually(() => victim.index?.entry(docId)?.folder === undefined && victim.folderNews.some((news) => news.kind === 'moved-out'), 15_000), 'B: the victim moves the plan out of the folder; it leaves the share')
    await victim.vault.userWrite('Plan.md', 'plan for the team\nwritten after it left the folder - for nobody else\n')
    check(await allSent(victim), "B: the victim's next line is on the server")
    const read = await replaceUnder(victim, other, idx, beforeMove, room, folderId)
    console.log('      what the folder member reads of the plan:', JSON.stringify(read))
    check(!read.includes('after it left'), 'B: EXPECTED SAFE: a note out of the folder gets none of its keys to the folder member from a replacement (FAILS = finding reproduced)')
  }
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
