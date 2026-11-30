// Audit 6, finding: 0.9.37's `KeyRing.moved` raises the floor to the epoch of a rotation the server took - the fix
// for "a revocation of a note not open here is gone back from": before it, the floor rose only once the server named
// the new epoch, and a server that never did kept the revoking device writing under the epoch before, whose key the
// revoked person holds. But a proposal is one slot per room (`proposed`), and `moved` only raises the floor when the
// epoch is the one in that slot. Anything that calls `nextEpoch` for the same room between the revocation's choice
// and the server's answer replaces it, and the revocation's epoch never raises the floor.
//
// The server can make that happen whenever it likes: naming an epoch below the floor starts a catch-up
// (`SyncSession.epochBehind` -> `Sharing.catchUpEpoch` -> `rotate(…, true)` -> `nextEpoch`), for a note it has the
// device open by saying `changed`, and for a note of a shared folder through the folder room the owner always has open
// (`Folders.catchUpEpoch` rotates every note of the folder with members of its own). So: the owner revokes someone; the
// server holds the answer back, names epoch 0 for the note (a catch-up chooses the floor - the slot now holds it), drops
// the catch-up's request, and answers the revocation. The floor stays at the epoch before the revocation. The server
// then names that epoch again - not below the floor, so no catch-up - and everything the owner writes is under a key
// the revoked person holds.
//
// The server is the honest one below, its lies played by a wrapper around the owner's API calls (`members`,
// `rotateNote`, `revoke`) and, for "names epoch 0", by calling what the socket's `learn` calls with it; "goes back" by
// editing the room's `meta.json` between restarts, as `test:security` does.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit6/revoke-floor-missed-by-race.mts
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const Y = await import('yjs')
const { docRoom, frameAad, snapshotAad, CONTENT_FIELD } = await import('@mycel/shared')
const { aesKey, decrypt, epochKeyContext, fromBase64, splitSealed, unpackFrame, unseal } = await import('@mycel/shared/crypto')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit6-revoke-race-'))
let port = 0
async function serve() {
  const started = await startServer(
    loadConfig({ HOST: '127.0.0.1', PORT: String(port), MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit6-revoke-race-secret-of-32-chars-xx' }),
    { logger: false, paceMs: 0, maxFailures: 1_000 }
  )
  port = started.port
  useServer(`ws://127.0.0.1:${port}`)
  return started
}
let server = await serve()

function metaFiles(dir: string, room: string, found: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) metaFiles(path, room, found)
    else if (name === 'meta.json' && (JSON.parse(readFileSync(path, 'utf8')) as { room?: string }).room === room) found.push(path)
  }
  return found
}
type Meta = { epoch: number; sealedKeys: Record<string, Record<string, string>> }
const readMeta = (room: string): Meta => JSON.parse(readFileSync(metaFiles(root, room)[0] as string, 'utf8')) as Meta

const run = Date.now().toString(36)
const devices: Device[] = []
try {
  const owner = new Device(`own${run}`, true, { 'Diary.md': 'written while it was shared\n' })
  const other = new Device(`oth${run}`, true, { 'Own.md': 'own\n' })
  devices.push(owner, other)
  check((await owner.boot()) && (await other.boot()), 'the owner and a contact start')
  const code = await (other.contacts as NonNullable<typeof other.contacts>).createCode()
  await owner.contacts?.redeem(code)
  check(await eventually(() => other.contacts?.isContact(owner.accountId) === true && owner.contacts?.isContact(other.accountId) === true, 15_000), 'they are contacts')
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null, 15_000), 'the diary is on the server')
  const docId = owner.index?.docIdForPath('Diary.md') as string
  const room = docRoom(docId)
  await owner.sharing?.share(docId, other.accountId, 'read', false)
  check(await eventually(() => other.vault.text('Shared/Diary.md') === 'written while it was shared\n', 15_000), 'shared with the contact, to read')
  const sharedAt = readMeta(room).epoch
  // What the contact holds of the note - kept by them, and by the server working with them.
  const held = { ...(readMeta(room).sealedKeys[other.accountId] ?? {}) }
  console.log(`      the diary is at epoch ${sharedAt}; the contact holds ${JSON.stringify(Object.keys(held))}`)

  // A start later, the diary let go for memory (watched, not open), as any note not touched for a while: an honest
  // server would tell an open note's device the revocation's epoch (`rekey`); a lying one does not anyway.
  await owner.shutdown()
  check(await owner.boot(), 'the owner starts again')
  await delay(1_000)
  await (owner.store as unknown as { dropHandle(docId: string, clear: boolean, watch: boolean): Promise<void> }).dropHandle(docId, false, true)
  check(await eventually(() => owner.socket?.isWatched(room) === true, 5_000), 'the diary is let go: watched, not open')

  type Members = { epoch: number; members: Array<{ account: string }> }
  const api = owner.api as unknown as {
    members(docId: string): Promise<Members>
    rotateNote(request: unknown): Promise<unknown>
    revoke(request: { rotation: { epoch: number } }): Promise<unknown>
  }
  const members = api.members.bind(api)
  const rotateNote = api.rotateNote.bind(api)
  const revoke = api.revoke.bind(api)
  const keyring = owner.keys as unknown as { learnEpoch(room: string, epoch: number): void; proposed: Map<string, Map<number, unknown>> }
  let lying = false
  api.members = async (asked) => {
    const real = await members(asked)
    return lying && asked === docId ? { ...real, epoch: 0 } : real
  }
  api.rotateNote = async (request) => {
    if (lying) throw new Error('the connection was reset')
    return rotateNote(request)
  }
  let revokedTo = -1
  api.revoke = async (request) => {
    revokedTo = request.rotation.epoch
    // The server holds the answer back and names epoch 0 for the diary meanwhile: what the socket's `learn` does.
    lying = true
    keyring.learnEpoch(room, 0)
    // Time for the catch-up the epoch below the floor starts (0.9.38 keeps every proposal per epoch, and refuses a
    // catch-up while a rotation waits; since 0.9.39 the floor stood at the revocation before the request).
    await delay(1_500)
    lying = false
    console.log(`      before the answer: proposals ${JSON.stringify([...(keyring.proposed.get(room)?.keys() ?? [])])}, floor ${owner.keys?.epochFloor(room)}, open ${owner.socket?.isSynced(room)}, watched ${owner.socket?.isWatched(room)}`)
    const answer = await revoke(request)
    console.log(`      right after the answer: floor ${owner.keys?.epochFloor(room)}`)
    return answer
  }
  await owner.sharing?.revoke(docId, other.accountId)
  api.members = members
  api.rotateNote = rotateNote
  api.revoke = revoke
  const floor = owner.keys?.epochFloor(room)
  console.log(`      revoked to epoch ${revokedTo} (the server's: ${readMeta(room).epoch}); the owner's floor for the diary: ${floor}`)
  check(owner.settings?.shareRole(room, other.accountId) === null, 'the owner records the contact as revoked')
  check(floor === revokedTo, 'EXPECTED SAFE: the floor rises to the revocation the server took (FAILS = finding reproduced)')

  // The contact's copy goes on as their own, a fork, before the server goes down under it.
  await eventually(() => {
    const forked = other.index?.docIdForPath('Shared/Diary.md')
    return forked !== undefined && forked !== docId
  }, 15_000)
  await delay(1_500)
  // The server goes back to the epoch before the revocation.
  await owner.shutdown()
  await other.shutdown()
  await server.close()
  for (const path of metaFiles(root, room)) {
    const meta = JSON.parse(readFileSync(path, 'utf8')) as Meta
    writeFileSync(path, JSON.stringify({ ...meta, epoch: sharedAt }, null, 2))
  }
  server = await serve()
  check(await owner.boot(), 'the owner starts against the server that went back')
  type Item = { seq?: number; uptoSeq?: number; epoch: number; data: string }
  const whole = async (): Promise<{ frames: Item[]; snapshots: Item[] }> => (await owner.api.wholeLog(room)) as unknown as { frames: Item[]; snapshots: Item[] }
  const head = async (): Promise<Item[]> => (await whole()).frames
  const before = (await head()).length
  const view = owner.open('Diary.md')
  view.type('written after the revocation - for nobody else\n')
  check(await eventually(async () => (await head()).length > before && (await owner.sync?.notYetSent(1_000)) === null, 20_000), "the owner's line reaches the server")
  owner.close(view)
  const log = await whole()
  console.log(`      frames by epoch: ${JSON.stringify(log.frames.map((frame) => frame.epoch))}, snapshots by epoch: ${JSON.stringify(log.snapshots.map((snapshot) => snapshot.epoch))}`)

  // The revoked contact opens them with the key they held - the starting point of their share first.
  const keysOf = other.sync?.unlocked as unknown as { privateKey: CryptoKey; publicKey: Uint8Array }
  const doc = new Y.Doc()
  for (const [kind, items] of [['snapshot', log.snapshots], ['frame', log.frames]] as const) {
    for (const item of items) {
      const value = held[String(item.epoch)]
      const parts = value ? splitSealed(value) : null
      if (!parts) continue
      const raw = await unseal(keysOf.privateKey, keysOf.publicKey, parts.sealed, epochKeyContext(room, item.epoch)).catch(() => null)
      const aad = kind === 'snapshot' ? snapshotAad(room, item.epoch) : frameAad(room, item.epoch)
      const opened = raw ? await decrypt(await aesKey(raw), fromBase64(item.data), aad).catch(() => null) : null
      const content = opened ? unpackFrame(opened) : null
      if (content) Y.applyUpdate(doc, content.update)
    }
  }
  const read = doc.getText(CONTENT_FIELD).toString()
  console.log(`      what the revoked contact reads: ${JSON.stringify(read)}`)
  check(!read.includes('after the revocation'), 'EXPECTED SAFE: a revoked person reads nothing written after the revocation (FAILS = finding reproduced)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
