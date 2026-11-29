// Audit 4, finding: H1's migration (0.9.35) turns invariant 19 off for a room's first catch-up. A cursor 0.9.33 or
// 0.9.34 left past epoch 0 is reset in `LocalCursor.load` - `lastSeq`, and with it `lastHash` and `lastContent`, the
// two fingerprints of its last frame. `subscribe` then asks for nothing to compare (`verify: none`), so a log that is
// not the one the device knew - a server restored from a backup while the device was away, or one rolled back on
// purpose - is taken without a word: no hold, no question (`Recovery`), and the device goes on writing into the
// shorter log, every later change of its own built on frames the server no longer has.
//
// Two phones of one account, away while the server is restored from an older copy. Both stood on the same frame of
// a note at epoch 1. The second's cursor is left as 0.9.34 wrote it (no `framesOnly`): the first is held and asks,
// the second is not.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit4/migration-skips-divergence.mts
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, PLUGIN_DIR, useServer } from '../harness.mjs'

const { docRoom } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit4-migration-'))
const live = join(root, 'live')
let port = 0
async function serve(dataDir: string) {
  const started = await startServer(
    loadConfig({ HOST: '127.0.0.1', PORT: String(port), MYCEL_DATA_DIR: dataDir, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit4-migration-secret-of-32-characters' }),
    { logger: false, paceMs: 0, maxFailures: 1_000 }
  )
  port = started.port
  useServer(`ws://127.0.0.1:${port}`)
  return started
}
let server = await serve(live)

/** A note's cursor as a device keeps it. */
function storeOf(device: Device): Map<string, string> | undefined {
  const meta = (device.locals as unknown as { meta: Map<string, Map<string, string>> }).meta
  const name = Array.from(meta.keys()).find((key) => key.endsWith(`/${theDoc}`))
  return name ? meta.get(name) : undefined
}
function cursorOf(device: Device): Record<string, unknown> {
  return JSON.parse(storeOf(device)?.get('cursor') ?? '{}') as Record<string, unknown>
}
/** The cursor as 0.9.33 or 0.9.34 left it: without `framesOnly`, and the note's place in `state.json` likewise. */
async function asOld(device: Device): Promise<void> {
  const adapter = device.pluginAdapter
  const file = `${PLUGIN_DIR}/state.json`
  if (await adapter.exists(file)) {
    const states = JSON.parse(await adapter.read(file)) as Record<string, Record<string, unknown>>
    if (states[theDoc]) delete states[theDoc].framesOnly
    await adapter.write(file, JSON.stringify(states))
  }
  const cursor = cursorOf(device)
  console.log(`      the cursor: lastSeq ${String(cursor.lastSeq)}, lastEpoch ${String(cursor.lastEpoch)}, framesOnly ${String(cursor.framesOnly)}`)
  delete cursor.framesOnly
  storeOf(device)?.set('cursor', JSON.stringify(cursor))
}
let theDoc = ''

const run = Date.now().toString(36)
const devices: Device[] = []
try {
  const desk = new Device(`own${run}`, true, { 'Note.md': 'first\n' })
  const contact = new Device(`con${run}`, true, { 'Own.md': 'own\n' })
  devices.push(desk, contact)
  check((await desk.boot()) && (await contact.boot()), 'the owner and a contact start')
  const phoneHeld = new Device(`own${run}`, false, {})
  const phoneMigrated = new Device(`own${run}`, false, {})
  const phoneHonest = new Device(`own${run}`, false, {})
  devices.push(phoneHeld, phoneMigrated, phoneHonest)
  check((await phoneHeld.boot()) && (await phoneMigrated.boot()) && (await phoneHonest.boot()), "the owner's three phones start")
  const code = await (contact.contacts as NonNullable<typeof contact.contacts>).createCode()
  await desk.contacts?.redeem(code)
  check(await eventually(() => desk.contacts?.isContact(contact.accountId) === true && contact.contacts?.isContact(desk.accountId) === true, 15_000), 'they are contacts')

  // The note moves to epoch 1 - shared once and revoked - and is written under it.
  const docId = desk.index?.docIdForPath('Note.md') as string
  theDoc = docId
  const room = docRoom(docId)
  await desk.sharing?.share(docId, contact.accountId, 'write', true)
  check(await eventually(() => contact.vault.text('Shared/Note.md') === 'first\n', 15_000), 'shared with the contact')
  await desk.sharing?.revoke(docId, contact.accountId)
  await desk.vault.userWrite('Note.md', 'first\nunder epoch 1\n')
  check(
    await eventually(() => phoneHeld.vault.text('Note.md') === 'first\nunder epoch 1\n' && phoneMigrated.vault.text('Note.md') === 'first\nunder epoch 1\n', 20_000),
    'both phones have the line written under epoch 1'
  )
  // A backup of the server is taken; the desk writes on and both phones get it; then they go away and the server
  // is restored from the backup - without the frame both phones stand on.
  await server.close()
  const backup = join(root, 'backup')
  cpSync(live, backup, { recursive: true })
  server = await serve(live)
  const later = 'first\nunder epoch 1\nafter the backup\n'
  await desk.vault.userWrite('Note.md', later)
  check(
    await eventually(() => phoneHeld.vault.text('Note.md') === later && phoneMigrated.vault.text('Note.md') === later, 20_000),
    "both phones have the desk's line written after the backup"
  )
  // A third phone as 0.9.34 left it, back to the same server: the log it knew, read again from its start, unasked.
  check(await eventually(() => phoneHonest.vault.text('Note.md') === later, 20_000), 'the third phone has it too')
  await delay(1_000)
  await phoneHonest.shutdown()
  await asOld(phoneHonest)
  phoneHonest.recoveryAnswer = null
  check(await phoneHonest.boot(), 'the third phone, as 0.9.34 left it, comes back to the same server')
  check(await eventually(() => phoneHonest.socket?.isSynced(room) === true, 20_000), 'and catches up with the note')
  await delay(2_000)
  check(phoneHonest.asked === 0 && phoneHonest.socket?.isHeld(room) !== true, 'without a question: the log is the one it knew', { asked: phoneHonest.asked })
  await phoneHonest.shutdown()
  check(cursorOf(phoneHonest).recheck === undefined && Number(cursorOf(phoneHonest).lastSeq) > 0, 'and its place stands again, nothing left to compare')
  await delay(1_000)
  await phoneHeld.shutdown()
  await phoneMigrated.shutdown()
  await desk.shutdown()
  await server.close()
  rmSync(live, { recursive: true, force: true })
  cpSync(backup, live, { recursive: true })
  server = await serve(live)

  // The second phone as 0.9.34 left it: its cursor without `framesOnly`.
  await asOld(phoneMigrated)

  phoneHeld.recoveryAnswer = null
  phoneMigrated.recoveryAnswer = null
  check((await phoneHeld.boot()) && (await phoneMigrated.boot()), 'both phones come back to the restored server')
  await eventually(() => phoneHeld.asked > 0, 20_000)
  await delay(3_000)
  const heldA = phoneHeld.socket?.isHeld(room) === true
  const heldB = phoneMigrated.socket?.isHeld(room) === true
  console.log(`      the phone 0.9.35 left: asked ${phoneHeld.asked}, held ${heldA}`)
  console.log(`      the phone 0.9.34 left: asked ${phoneMigrated.asked}, held ${heldB}`)
  check(phoneHeld.asked > 0 && heldA, 'the phone whose cursor 0.9.35 wrote notices the restored log and holds the note')
  check(phoneMigrated.asked > 0 && heldB, "EXPECTED SAFE: the phone 0.9.34 left notices it too (FAILS = invariant 19 off at the update's first start)")

  // And it writes on into the restored log, its own earlier frames gone from it.
  await phoneMigrated.vault.userWrite('Note.md', `${phoneMigrated.vault.text('Note.md') ?? ''}typed on the phone\n`)
  const sent = await eventually(async () => (await phoneMigrated.sync?.notYetSent(1_000)) === null, 10_000)
  console.log(`      the 0.9.34 phone's new line sent into the restored log: ${sent}`)
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
