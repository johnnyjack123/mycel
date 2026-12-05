// Replacing every key of an account (`docs/PHASE8.md`, S2) with real devices:
// two of the account's own and a contact who shares with it both ways. The
// server runs in this process, on a port and in a directory of its own, never
// near the user's.
//
//   npm run test:replace
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from './harness.mjs'

const { VAULT_DELETE_GRACE_MS, docRoom, frameAad } = await import('@mycel/shared')
type InboxItem = import('@mycel/shared').InboxItem
const { contentHash, decrypt, fromBase64 } = await import('@mycel/shared/crypto')
const { KeyRing } = await import('../src/account/KeyRing.js')
const { NoteHistory } = await import('../src/history/NoteHistory.js')
const { Blobs } = await import('../src/sync/Blobs.js')
const { loadConfig } = await import('../../server/src/config.js')
const { startServer } = await import('../../server/src/server.js')

type Ring = InstanceType<typeof KeyRing>

const root = mkdtempSync(join(tmpdir(), 'oc-replace-selftest-'))
const server = await startServer(
  loadConfig({
    HOST: '127.0.0.1',
    PORT: '0',
    MYCEL_DATA_DIR: root,
    MYCEL_REGISTRATION: 'open',
    MYCEL_JWT_SECRET: 'replace-selftest-secret-of-32-characters'
  }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const binary = (seed: number, length = 5_000): Uint8Array => new Uint8Array(length).map((_byte, index) => (index * seed + 11) & 255)
const same = (a: Uint8Array | null | undefined, b: Uint8Array): boolean => Boolean(a) && Buffer.from(a as Uint8Array).equals(Buffer.from(b))

async function befriend(a: Device, b: Device): Promise<void> {
  const code = await (a.contacts as NonNullable<typeof a.contacts>).createCode()
  await b.contacts?.redeem(code)
  await eventually(async () => (await b.contacts?.processInbox()) !== undefined && (await a.contacts?.processInbox()) !== undefined)
}

/** Whether every frame of a note on the server opens under a key ring's keys for it. */
async function opensWith(device: Device, ring: Ring, docId: string): Promise<{ frames: number; opened: number }> {
  const room = docRoom(docId)
  const whole = await device.api.wholeLog(room)
  let opened = 0
  for (const frame of whole.frames) {
    const key = await ring.ownDocCrypto(docId).key(frame.epoch)
    if (!key) continue
    try {
      await decrypt(key, fromBase64(frame.data), frameAad(room, frame.epoch))
      opened += 1
    } catch {
      // Not under this ring's key.
    }
  }
  return { frames: whole.frames.length, opened }
}

const run = Date.now().toString(36)
const NEXT = 'an entirely new horse, battery and staple'
const picture = binary(5)
const A1 = new Device(`anna${run}`, true, { 'Mine.md': 'mine\n', 'Shared.md': 'shared\n', 'pic.png': picture, 'Projects/Plan.md': 'plan\n' })
const A2 = new Device(`anna${run}`, false)
const C = new Device(`carl${run}`, true, { 'Hers.md': 'hers\n' })
const devices = [A1, A2, C]
try {
  check((await A1.boot()) && (await A2.boot()) && (await C.boot()), 'two devices of one account and a contact start')
  check(
    await eventually(() => A2.vault.text('Mine.md') === 'mine\n' && same(A2.vault.bytes('pic.png'), picture)),
    'the second device has the notes and the file'
  )
  await befriend(A1, C)
  const shared = A1.index?.docIdForPath('Shared.md') as string
  await A1.sharing?.share(shared, C.accountId, 'write', true)
  check(await eventually(() => C.vault.text('Shared/Shared.md') === 'shared\n'), 'C has the note A shared to write')
  await C.vault.userWrite('Shared/Shared.md', 'shared\nby carl\n')
  check(await eventually(() => A1.vault.text('Shared.md') === 'shared\nby carl\n'), 'and what C writes reaches A')
  const hers = C.index?.docIdForPath('Hers.md') as string
  await C.sharing?.share(hers, A1.accountId, 'read', true)
  check(
    await eventually(() => A1.vault.text('Shared/Hers.md') === 'hers\n' && A2.vault.text('Shared/Hers.md') === 'hers\n'),
    'A has the note C shared to read, on both devices'
  )
  await A1.vault.userWrite('Mine.md', 'mine\nsecond version\n')
  check(await eventually(() => A2.vault.text('Mine.md') === 'mine\nsecond version\n'), 'A2 follows an edit')
  await A1.folders?.share('Projects', C.accountId, 'write', true)
  check(await eventually(() => C.vault.text('Shared/Projects/Plan.md') === 'plan\n', 15_000), 'C has the folder A shared to write')

  // --- the server's word alone ----------------------------------------------------------
  // A replacement only ever makes a contact trust less - but on the server's word alone, it held every share with
  // them until a new friend code (audit 2, M11). Only the word signed with the key pinned for them counts.
  {
    const contactsC = C.contacts as NonNullable<typeof C.contacts>
    const inbox = (contactsC as unknown as { api: { contactInbox: () => Promise<{ items: InboxItem[] }> } }).api
    const forged = (signature?: string): InboxItem => ({ id: `forged-${signature ?? 'none'}`, kind: 'replaced', from: A1.accountId, codeId: '', sealed: '', at: Date.now(), signedAt: Date.now(), signature })
    inbox.contactInbox = async () => ({ items: [forged(), forged('MEUCIQ' + 'A'.repeat(90))] })
    try {
      await contactsC.processInbox()
    } finally {
      delete (inbox as { contactInbox?: unknown }).contactInbox
    }
    check(!contactsC.isReplaced(A1.accountId), "the server saying A replaced its keys, unsigned or signed by nobody A was, changes nothing")
  }

  // --- every key replaced ---------------------------------------------------------------
  const before = A1.keys as Ring
  const oldRecovery = A1.recoveryCode as string
  const mine = A1.index?.docIdForPath('Mine.md') as string
  const hash = await contentHash(picture)
  await A1.shutdown()
  await A1.replaceKeys(NEXT)
  check(await eventually(() => A2.signedOut === 1 && !A2.signedIn), 'A replaces every key, and its other device is signed out')
  check(
    await eventually(() => C.contacts?.isReplaced(A1.accountId) === true),
    "the contact's device hears of it, and takes nothing in A's name meanwhile"
  )
  check(!A1.replacing, 'the vaults are written anew, and the keys before let go of')
  check(await A1.boot(), 'A starts again under the new keys')
  // Listed as ever, the contact looked connected on both sides while nothing synced between them (0.9.41).
  check(
    C.contacts?.unconfirmed(A1.accountId, C.keysReplacedAt) === 'theirs' &&
      A1.keysReplacedAt !== null &&
      A1.contacts?.unconfirmed(C.accountId, A1.keysReplacedAt) === 'ours',
    "both sides say they are not connected: C because A replaced its keys, A because C still knows the ones before",
    { c: C.contacts?.unconfirmed(A1.accountId, C.keysReplacedAt), a: A1.contacts?.unconfirmed(C.accountId, A1.keysReplacedAt), at: A1.keysReplacedAt }
  )
  check(A1.vault.text('Mine.md') === 'mine\nsecond version\n' && same(A1.vault.bytes('pic.png'), picture), 'its notes and files are as they were')
  const after = A1.keys as Ring
  const withBefore = await opensWith(A1, before, mine)
  const withAfter = await opensWith(A1, after, mine)
  check(
    withBefore.frames > 0 && withBefore.opened === 0 && withAfter.opened === withAfter.frames,
    'on the server, nothing of a note opens with the keys before, all of it with the new ones',
    { withBefore, withAfter }
  )
  const history = new NoteHistory(A1.api, docRoom(mine), after.ownDocCrypto(mine), 1)
  await history.load()
  check(
    history.versions().some((version) => history.textAt(version.seq) === 'mine\n') && history.unreadable === 0,
    'and its history reads as before, under the new keys'
  )
  check(!(await new Blobs(A1.api, before).has(hash)) && (await new Blobs(A1.api, after).has(hash)), "the file's content is on the server under the new key only")
  check(await new Device(`anna${run}`, false).boot().then(() => false, () => true), 'the password before signs nobody in')
  check(await new Device('', false).recover(oldRecovery, `anna${run}`, 'yet another horse, battery and staple').then(() => false, () => true), 'nor does the recovery code before')
  check(typeof A1.recoveryCode === 'string' && A1.recoveryCode !== oldRecovery, 'a new recovery code came with the keys')

  A2.password = NEXT
  check(await A2.boot(), 'A2 signs in with the new password')
  await A2.vault.userWrite('Mine.md', 'mine\nsecond version\nfrom A2\n')
  check(await eventually(() => A1.vault.text('Mine.md') === 'mine\nsecond version\nfrom A2\n'), 'and both devices sync as before')
  check(A1.asked === 0 && A2.asked === 0, 'nobody was asked whether the server lost data: the logs written anew are still theirs')

  // --- the contact, until confirming A again ----------------------------------------------
  await A1.vault.userWrite('Shared.md', 'shared\nby carl\nafter the replacement\n')
  await delay(1_500)
  check(C.vault.text('Shared/Shared.md') === 'shared\nby carl\n', "C takes nothing A writes under the new keys before confirming A again")
  const refused = await C.sharing?.share(hers, A1.accountId, 'write', true).then(
    () => 'shared',
    (error: Error) => error.message
  )
  check(refused?.includes('replaced their keys') === true, 'and seals nothing to A meanwhile', refused)

  // The code made from the contact's entry, for them: the entry is updated, the name given to them kept.
  C.contacts?.rename(A1.accountId, 'Anna from work')
  const forC = await (A1.contacts as NonNullable<typeof A1.contacts>).createCode(Date.now(), C.accountId)
  check(
    (await A1.contacts?.openCodes())?.some((open) => open.code === forC && open.for === C.accountId) === true,
    'a code made to connect a contact again says whom it is for'
  )
  // Entered in the field at a contact's entry (0.9.42): only their code is taken there - anyone else's would add
  // someone new where the person meant to connect again - and a code refused there is not spent.
  const refusedThere = await C.contacts?.redeem(forC, Date.now(), 'f'.repeat(32)).then(
    () => 'taken',
    (error: Error) => error.message
  )
  check(
    refusedThere?.includes('from someone else') === true && (await A1.contacts?.openCodes())?.some((open) => open.code === forC) === true,
    "a code entered at another contact's entry is refused there, and stays open",
    refusedThere
  )
  // A's word of the replacement may never have reached C (0.9.45, audit 9, M1): then A's code, with keys C does not know,
  // is not taken unasked - nothing sent, the code still open - and taken once the person says it is from A.
  const contactNow = C.settings?.contact(A1.accountId)
  if (contactNow) {
    const { replacedAt: _lost, ...unheard } = contactNow
    C.settings?.setContact(A1.accountId, unheard)
  }
  const askedFirst = await C.contacts?.redeem(forC, Date.now(), A1.accountId).then(
    () => 'taken',
    (error: Error) => error.name
  )
  check(
    askedFirst === 'NewKeysError' && (await A1.contacts?.openCodes())?.some((open) => open.code === forC) === true,
    "a code with other keys for a contact never heard to replace theirs is not taken unasked, and stays open",
    askedFirst
  )
  await C.contacts?.redeem(forC, Date.now(), A1.accountId, true)
  await eventually(async () => (await C.contacts?.processInbox()) !== undefined && (await A1.contacts?.processInbox()) !== undefined)
  await C.renewing
  check(C.contacts?.isReplaced(A1.accountId) === false, "a new friend code confirms A's new keys")
  check(
    C.contacts?.unconfirmed(A1.accountId, C.keysReplacedAt) === null &&
      A1.contacts?.unconfirmed(C.accountId, A1.keysReplacedAt) === null &&
      C.contacts?.list().filter((contact) => contact.accountId === A1.accountId).length === 1 &&
      C.contacts?.name(A1.accountId) === 'Anna from work',
    'and both sides are connected again - one entry, the name C gave A kept'
  )
  check(
    await eventually(() => C.vault.text('Shared/Shared.md') === 'shared\nby carl\nafter the replacement\n', 15_000),
    "A's note opens for C again, with what A wrote meanwhile",
    C.vault.text('Shared/Shared.md')
  )
  await C.vault.userWrite('Hers.md', 'hers\nafter\n')
  check(
    await eventually(() => A1.vault.text('Shared/Hers.md') === 'hers\nafter\n' && A2.vault.text('Shared/Hers.md') === 'hers\nafter\n', 15_000),
    "C's note, sealed anew to A's new key, opens for A's devices again",
    { a1: A1.vault.text('Shared/Hers.md'), a2: A2.vault.text('Shared/Hers.md') }
  )
  await C.vault.userWrite('Shared/Shared.md', 'shared\nby carl\nafter the replacement\nand by carl again\n')
  check(
    await eventually(() => A1.vault.text('Shared.md') === 'shared\nby carl\nafter the replacement\nand by carl again\n'),
    "and C writes into A's note again, certified anew"
  )
  const theirs = new NoteHistory(C.api, docRoom(shared), (C.keys as Ring).sharedDocCrypto(shared, A1.accountId), 1)
  await theirs.load()
  check(
    theirs.versions().some((version) => theirs.textAt(version.seq) === 'shared\n'),
    "C reads the note's history from before, written anew"
  )
  await A1.vault.userWrite('Projects/Plan.md', 'plan\nafter the replacement\n')
  check(
    await eventually(() => C.vault.text('Shared/Projects/Plan.md') === 'plan\nafter the replacement\n', 15_000),
    "the shared folder, written anew and moved to a new epoch, opens for C as well",
    C.vault.text('Shared/Projects/Plan.md')
  )
  await C.vault.userWrite('Shared/Projects/Plan.md', 'plan\nafter the replacement\nand carl\n')
  check(
    await eventually(() => A1.vault.text('Projects/Plan.md') === 'plan\nafter the replacement\nand carl\n', 15_000),
    'and C writes in it again'
  )

  // --- a replacement that broke off right after the server took the keys -------------------
  const THIRD = 'a third horse, battery and staple'
  await A1.shutdown()
  await A1.replaceKeys(THIRD, false)
  check(A1.replacing, 'A replaces its keys again, and its device stops before writing the vaults anew')
  check(await eventually(() => A2.signedOut === 2 && !A2.signedIn), 'A2 is signed out again')
  A2.password = THIRD
  check(await A2.boot(), 'A2 signs in with the newest password, and writes the vaults anew itself')
  check(!A2.replacing, 'the replacement is done')
  const newest = A2.keys as Ring
  const byNewest = await opensWith(A2, newest, mine)
  check(byNewest.frames > 0 && byNewest.opened === byNewest.frames, 'everything opens with the newest keys', byNewest)
  check(await A1.boot(), 'A1, starting again, finds the replacement done')
  await A1.vault.userWrite('Mine.md', 'mine\nafter the second replacement\n')
  check(await eventually(() => A2.vault.text('Mine.md') === 'mine\nafter the second replacement\n'), 'and both sync as before')

  // --- not confirmed, and then the vault deleted on the server --------------------------------
  // The device run of 2026-12-04: the keys replaced, the contact not confirming them, then the vault deleted and its
  // week over. What the contact wrote meanwhile reached nobody - and stays theirs when the shares end.
  check(await eventually(() => C.contacts?.isReplaced(A1.accountId) === true), "C hears of A's newest keys, and waits for a new friend code")
  const sharedBefore = C.vault.text('Shared/Shared.md') as string
  const planBefore = C.vault.text('Shared/Projects/Plan.md') as string
  await C.vault.userWrite('Shared/Shared.md', `${sharedBefore}written while waiting\n`)
  await C.vault.userWrite('Shared/Projects/Plan.md', `${planBefore}written while waiting\n`)
  await delay(1_500)
  check(!A1.vault.text('Shared.md')?.includes('written while waiting'), "what C writes meanwhile does not reach A")
  const sharedDoc = C.index?.docIdForPath('Shared/Shared.md') as string
  const planDoc = C.index?.docIdForPath('Shared/Projects/Plan.md') as string
  check(C.sharing?.ownerVaultDeleted(sharedDoc) === null, 'nothing says the vault of A is deleted while it is not')
  await A1.deleteVault()
  check(await eventually(() => A1.vaultDeletions > 0), 'A deletes the vault on the server, and its device hears so')
  await A1.shutdown()
  await A2.shutdown()
  // A red cloud said nothing of why (the device run of 2026-12-04): told, and shown on each note, until it is cleared.
  check(
    await eventually(() => C.sharing?.ownerVaultDeleted(sharedDoc) !== null && C.sharing?.ownerVaultDeleted(planDoc) !== null),
    "C hears that A deleted the vault its shared note and folder are in - the folder's notes too",
    C.ownerVaultNews
  )
  const told = C.sharing?.ownerVaultDeleted(sharedDoc)
  check(
    told?.owner === A1.accountId && told.purgeAt - told.deletedAt === VAULT_DELETE_GRACE_MS && C.ownerVaultNews.length >= 2,
    'with when it goes for good, said once for the note and the folder',
    { told, news: C.ownerVaultNews.length }
  )
  const newsBefore = C.ownerVaultNews.length
  await C.sharing?.checkOwnerVaults()
  check(C.ownerVaultNews.length === newsBefore, 'asked again, it is no news')
  await server.sweep(Date.now() + VAULT_DELETE_GRACE_MS + 60_000)
  const ownCopy = (path: string): boolean => {
    const docId = C.index?.docIdForPath(path)
    const entry = docId ? C.index?.entry(docId) : undefined
    return entry !== undefined && !entry.deletedAt && entry.owner === undefined && C.vault.text(path)?.endsWith('written while waiting\n') === true
  }
  check(
    await eventually(() => ownCopy('Shared/Shared.md') && ownCopy('Shared/Projects/Plan.md'), 20_000),
    "its week over, the shares end and C keeps each note as its own, with what it wrote while waiting",
    { shared: C.vault.text('Shared/Shared.md'), plan: C.vault.text('Shared/Projects/Plan.md') }
  )
  await C.vault.userWrite('Shared/Shared.md', `${C.vault.text('Shared/Shared.md')}and after\n`)
  check(await eventually(() => C.socket?.allSettled() === true, 15_000), 'and C syncs on: nothing it wrote is left waiting')
} catch (error) {
  check(false, 'the scenario ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown()
  await server.close()
  rmSync(root, { recursive: true, force: true })
}

finish()
