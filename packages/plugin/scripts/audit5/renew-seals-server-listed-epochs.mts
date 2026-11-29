// Audit 5, finding: renewing a contact (`Sharing.renewFor`, 0.9.36's M2 fix) seals every epoch the *server* lists them
// as holding, unbounded - only the range 0.9.36 adds after the newest of them is kept below this account's floor
// (`KeyRing.epochsSince`: "a key of an epoch the room never reached, sealed at the server's word, would open what is
// written there once the member is gone"). The list itself is the server's word (`sealedEpochs`), so the server
// reaches exactly that through it:
//   - an epoch *before* a share without history: the contact reads what the share withheld;
//   - an epoch *after* the room's: the owner seals the key of an epoch the room never reached. The renewal rotates the
//     note once; the next rotation - the owner revoking the contact - lands exactly on that epoch (`nextEpoch`: the
//     floor plus one), and the contact, revoked, reads everything written from then on.
// The contact plays along by announcing a replacement of their keys (their own signature) and handing over a new
// friend code - what any contact who replaced their keys does. The lying server is played by adding two entries to the
// note's `sealedKeys` for the contact in its `meta.json` while the server is stopped; the honest server's `reseal` then
// takes the owner's keys for them, as it takes any epoch it lists.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit5/renew-seals-server-listed-epochs.mts
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const Y = await import('yjs')
const { docRoom, frameAad, snapshotAad, CONTENT_FIELD } = await import('@mycel/shared')
const { aesKey, decrypt, epochKeyContext, fromBase64, splitSealed, unpackFrame, unseal } = await import('@mycel/shared/crypto')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit5-renew-listed-'))
let port = 0
async function serve() {
  const started = await startServer(
    loadConfig({ HOST: '127.0.0.1', PORT: String(port), MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit5-renew-listed-secret-of-32-chars-x' }),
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
function readMeta(room: string): Meta {
  return JSON.parse(readFileSync(metaFiles(root, room)[0] as string, 'utf8')) as Meta
}

const run = Date.now().toString(36)
const devices: Device[] = []
try {
  const owner = new Device(`own${run}`, true, { 'Together.md': 'written before the share - never shared\n' })
  const contact = new Device(`con${run}`, true, { 'Own.md': 'own\n' })
  devices.push(owner, contact)
  check((await owner.boot()) && (await contact.boot()), 'the owner and a contact start')
  const code = await (contact.contacts as NonNullable<typeof contact.contacts>).createCode()
  await owner.contacts?.redeem(code)
  check(await eventually(() => contact.contacts?.isContact(owner.accountId) === true && owner.contacts?.isContact(contact.accountId) === true, 15_000), 'they are contacts')
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null), 'the note is on the server')
  const docId = owner.index?.docIdForPath('Together.md') as string
  const room = docRoom(docId)
  await owner.sharing?.share(docId, contact.accountId, 'read', false)
  check(await eventually(() => contact.vault.text('Shared/Together.md') === 'written before the share - never shared\n', 15_000), 'shared with the contact to read, WITHOUT history')
  await owner.vault.userWrite('Together.md', 'written before the share - never shared\nwritten after the share\n')
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null, 15_000), "the owner's second line is on the server")
  const shared = readMeta(room)
  console.log(`      the note is at epoch ${shared.epoch}; the contact holds keys of ${JSON.stringify(Object.keys(shared.sealedKeys[contact.accountId] ?? {}))}`)

  // The contact announces that they replaced their keys (signed with their own key, as any contact who did).
  owner.contacts?.markReplaced(contact.accountId)
  await delay(1_000)
  await owner.shutdown()
  await contact.shutdown()
  // The lying server: the contact "holds" epoch 0 - before the share - and the epoch after the next rotation.
  await server.close()
  const future = shared.epoch + 2
  for (const path of metaFiles(root, room)) {
    const meta = JSON.parse(readFileSync(path, 'utf8')) as Meta
    meta.sealedKeys[contact.accountId] = { ...meta.sealedKeys[contact.accountId], '0': 'listed', [String(future)]: 'listed' }
    writeFileSync(path, JSON.stringify(meta, null, 2))
  }
  server = await serve()
  check((await owner.boot()) && (await contact.boot()), 'both start again')

  // A new friend code confirms the contact; what is shared with them is renewed (`renewFor`).
  const again = await (contact.contacts as NonNullable<typeof contact.contacts>).createCode()
  await owner.contacts?.redeem(again)
  await eventually(async () => (await owner.contacts?.processInbox()) !== undefined && (await contact.contacts?.processInbox()) !== undefined)
  check(await eventually(() => owner.contacts?.isReplaced(contact.accountId) === false, 15_000), 'a new friend code confirms them')
  await owner.renewing
  const renewed = readMeta(room)
  console.log(`      renewed: the note is at epoch ${renewed.epoch}; the contact holds keys of ${JSON.stringify(Object.keys(renewed.sealedKeys[contact.accountId] ?? {}))}`)
  // What the server hands the contact - every key the owner sealed to them.
  const handed = { ...(renewed.sealedKeys[contact.accountId] ?? {}) }

  // The owner revokes the contact, then writes on.
  await owner.sharing?.revoke(docId, contact.accountId)
  const revoked = readMeta(room)
  console.log(`      revoked: the note is at epoch ${revoked.epoch}`)
  await owner.vault.userWrite('Together.md', 'written before the share - never shared\nwritten after the share\nwritten after the contact was revoked\n')
  type Whole = { frames: Array<{ seq: number; epoch: number; data: string }>; snapshots: Array<{ epoch: number; data: string }> }
  const wholeNow = async (): Promise<Whole> => (await owner.api.wholeLog(room)) as unknown as Whole
  check(
    await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null && (await wholeNow()).frames.some((frame) => frame.epoch === revoked.epoch), 20_000),
    "the owner's line after the revocation is on the server"
  )

  // The contact opens what the server gives them with the keys the owner sealed to them.
  const keysOf = contact.sync?.unlocked as unknown as { privateKey: CryptoKey; publicKey: Uint8Array }
  const whole = await wholeNow()
  console.log(`      the log's frames by epoch: ${JSON.stringify(whole.frames.map((frame) => frame.epoch))}`)
  const keyOf = async (epoch: number): Promise<CryptoKey | null> => {
    const value = handed[String(epoch)]
    const parts = value ? splitSealed(value) : null
    if (!parts) return null
    const raw = await unseal(keysOf.privateKey, keysOf.publicKey, parts.sealed, epochKeyContext(room, epoch)).catch(() => null)
    return raw ? aesKey(raw) : null
  }
  /** The log replayed with the keys the contact was handed, in order: what they read of it, and from which epochs. */
  const replay = async (epochs: number[]): Promise<string> => {
    const doc = new Y.Doc()
    for (const snapshot of whole.snapshots.filter((item) => epochs.includes(item.epoch))) {
      const key = await keyOf(snapshot.epoch)
      const opened = key ? await decrypt(key, fromBase64(snapshot.data), snapshotAad(room, snapshot.epoch)).catch(() => null) : null
      const content = opened ? unpackFrame(opened) : null
      if (content) Y.applyUpdate(doc, content.update)
    }
    for (const frame of whole.frames.filter((item) => epochs.includes(item.epoch))) {
      const key = await keyOf(frame.epoch)
      const opened = key ? await decrypt(key, fromBase64(frame.data), frameAad(room, frame.epoch)).catch(() => null) : null
      const content = opened ? unpackFrame(opened) : null
      if (content) Y.applyUpdate(doc, content.update)
    }
    return doc.getText(CONTENT_FIELD).toString()
  }
  const before = await replay([0])
  const all = await replay(Object.keys(handed).map(Number))
  console.log(`      with the key of epoch 0 alone the contact reads: ${JSON.stringify(before)}`)
  console.log(`      with every key handed to them (epochs ${Object.keys(handed).join(', ')}) the contact reads: ${JSON.stringify(all)}`)
  check(!before.includes('never shared'), 'EXPECTED SAFE: a contact shared without history never gets the keys before the share (FAILS = finding reproduced)')
  check(!all.includes('revoked'), 'EXPECTED SAFE: a revoked contact reads nothing written after the revocation (FAILS = finding reproduced)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
