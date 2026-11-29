// Audit 4, finding H1: *Replace all keys* stops for good on a note's folder, and - carried on at every start
// before anything syncs (`carryOnReplacement`) - so does all sync on every device of the account.
//
// Three paths, each its own scenario, each with nothing but the shared folder in it:
//   A. A writer in one of the person's shared folders subscribes once to any room id with that folder
//      (`claimInFolder`): the server makes a room owned by the folder's owner, in their vault, in the folder.
//      No folder document and no index names it. `sameTies` throws ("ties epoch 0 to a folder this vault does
//      not have the note in", since 0.9.33), and 0.9.35's `sealKeys` check would throw right after it.
//   B. No attacker, the new check alone (0.9.35, H2's fix): a note deleted inside a shared folder keeps `folder`
//      on its tombstone (`markDeleted`; `setFolderOf` skips tombstones), while ending the folder's share clears
//      `meta.folder` of every note on the server (`endFolder`). Until the note is purged - 30 days by default,
//      never with a retention of 0 - `sealKeys` throws "the server has the note in no folder, this vault's
//      index in the folder ...".
//   C. No attacker (since 0.9.33, left by 0.9.35's H3 fix, which promised "nothing to stop at"): a note that
//      once was in a shared folder and left it - moved out, or the folder's share ended. The replacement's rings
//      keep no epoch floor (`memoryStore`, no epoch record), so `noteCrypto.check` takes every past epoch tied to
//      the folder for "the epoch the room is in or later" and answers `unknown` - and `open` throws on it: "a key
//      or certificate of #1 cannot be had".
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit4/replace-keys-folder-mismatch.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { check, Device, eventually, finish, useServer } from '../harness.mjs'

const Y = await import('yjs')
const { docRoom } = await import('@mycel/shared')
const { memoryCursor } = await import('../../src/sync/VaultSocket.js')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit4-replace-mismatch-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit4-replace-mismatch-secret-of-32-chars' }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const devices: Device[] = []
const failed = (error: unknown): string => (error instanceof Error ? error.message : String(error))

async function scenario(
  name: string,
  files: Record<string, string>,
  act: (owner: Device, contact: Device, folderId: string) => Promise<void>
): Promise<void> {
  console.log(`\n  ${name}`)
  const owner = new Device(`own${name[0]}${run}`, true, { ...files, 'Private.md': 'mine\n' })
  const contact = new Device(`con${name[0]}${run}`, true, { 'Own.md': 'own\n' })
  devices.push(owner, contact)
  check((await owner.boot()) && (await contact.boot()), 'the owner and a contact start')
  const code = await (contact.contacts as NonNullable<typeof contact.contacts>).createCode()
  await owner.contacts?.redeem(code)
  check(await eventually(() => contact.contacts?.isContact(owner.accountId) === true && owner.contacts?.isContact(contact.accountId) === true, 15_000), 'they are contacts')
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null), 'the notes are on the server')
  await owner.folders?.share('Team', contact.accountId, 'write', false)
  const folderId = owner.index?.liveFolders().find(({ folder }) => folder.path === 'Team')?.folderId as string
  const first = Object.keys(files)[0] as string
  check(typeof folderId === 'string' && (await eventually(() => contact.vault.text(`Shared/${first}`) === files[first], 20_000)), 'the folder Team is shared with the contact, to write')

  await act(owner, contact, folderId)
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null, 15_000), "the owner's index is on the server")

  await owner.shutdown()
  const replaced = await owner.replaceKeys('an entirely new horse, battery and staple').then(
    () => null,
    (error: unknown) => failed(error)
  )
  console.log('      the replacement:', replaced ?? 'went through')
  check(replaced === null, `${name[0]}: EXPECTED SAFE: Replace all keys completes (FAILS = finding reproduced)`)
  // What every later start does: the replacement first, nothing syncs before it.
  const started = await owner.boot().then(
    (ok) => (ok ? null : 'did not start'),
    (error: unknown) => failed(error)
  )
  console.log('      the next start:', started ?? 'started and syncs')
  check(started === null, `${name[0]}: EXPECTED SAFE: the next start syncs (FAILS = all sync stopped for good)`)
  if (replaced !== null || started !== null) return
  // Written anew, not kept as it was: a device that never held the keys before reads every note from the server.
  const fresh = new Device(owner.username, false)
  fresh.password = 'an entirely new horse, battery and staple'
  devices.push(fresh)
  const expected = Object.fromEntries(
    ['Private.md', ...Object.keys(files)].map((path) => [path, owner.vault.text(path)] as const).filter(([, text]) => typeof text === 'string')
  )
  check(await fresh.boot(), `${name[0]}: a new device of the owner signs in with the new password`)
  check(
    await eventually(() => Object.entries(expected).every(([path, text]) => fresh.vault.text(path) === text), 30_000),
    `${name[0]}: and reads every note of the owner's from the server, written anew (${Object.keys(expected).join(', ')})`
  )
}

try {
  await scenario('A: a writer makes one room in the folder', { 'Team/Agenda.md': 'agenda\n' }, async (_owner, contact, folderId) => {
    // One subscribe, as any writer's device may send: a room id of its choosing, created in the folder.
    const socket = contact.socket as NonNullable<typeof contact.socket>
    const planted = randomBytes(16).toString('hex')
    const crypto = { self: contact.accountId, key: async () => null, pack: async () => null, check: async () => 'forged' as const }
    await Promise.race([
      socket.register(docRoom(planted), new Y.Doc(), { crypto, cursor: memoryCursor(), create: true, folder: folderId }),
      new Promise((resolve) => setTimeout(resolve, 5_000))
    ])
    socket.unregister(docRoom(planted))
    console.log(`      the contact made ${planted.slice(0, 8)}… in the folder; no folder document names it`)
  })

  await scenario('B: the folder\'s only note deleted, then the folder no longer shared', { 'Team/Old.md': 'old\n' }, async (owner, _contact, folderId) => {
    const docId = owner.index?.docIdForPath('Team/Old.md') as string
    await owner.vault.trash(owner.vault.file('Team/Old.md'))
    check(await eventually(() => owner.index?.entry(docId)?.deletedAt !== undefined, 10_000), 'Team/Old.md is in the trash')
    await owner.folders?.end(folderId)
    check(await eventually(() => owner.index?.folder(folderId)?.endedAt !== undefined, 10_000), "the folder's share ended")
    console.log(`      the tombstone of Team/Old.md still names the folder: ${owner.index?.entry(docId)?.folder === folderId}`)
  })

  await scenario('C: a folder shared, then no longer shared', { 'Team/Agenda.md': 'agenda\n' }, async (owner, _contact, folderId) => {
    await owner.folders?.end(folderId)
    check(await eventually(() => owner.index?.folder(folderId)?.endedAt !== undefined, 10_000), "the folder's share ended")
    const docId = owner.index?.docIdForPath('Team/Agenda.md') as string
    console.log(`      Team/Agenda.md is in no folder now: ${owner.index?.entry(docId)?.folder === undefined}`)
  })
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
