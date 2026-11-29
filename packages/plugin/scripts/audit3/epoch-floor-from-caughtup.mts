// Audit 3, finding: L10's fix (0.9.33) closed one door of "a server naming epoch 2^53 blocks
// writing in that room for good" - sealed keys raise the floor only once signed - but not the
// direct one: `KeyRing.learnEpoch`, called with the epoch of every `caughtUp` and `rekey` the
// server sends (`noteCrypto().learn`, `folderRoomCrypto().learn`), raises the floor to whatever
// number it names, saves it on the device and in the account's settings (`raiseEpochFloor`), which
// every device of the account reads. Once the server is honest again, the owner's device tries to
// move the room past the floor (`catchUpEpoch`), and the server refuses any jump above 1024
// (`MAX_EPOCH_JUMP`, lowered from 2^20 in 0.9.33): nothing is written in that note again, on any
// device of the account, a new one included.
//
// The malicious `caughtUp` is played by calling the note's `learn` with the epoch it would carry -
// exactly what `VaultSocket` does with it.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit3/epoch-floor-from-caughtup.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const { docRoom } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit3-epoch-floor-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit3-epoch-floor-secret-of-32-chars!!' }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const name = `ef${Date.now().toString(36)}`
const devices: Device[] = []
try {
  const desk = new Device(name, true, { 'Plan.md': 'plan\n' })
  devices.push(desk)
  check(await desk.boot(), 'the desktop starts')
  const docId = desk.index?.docIdForPath('Plan.md') as string
  const room = docRoom(docId)
  check(await eventually(async () => (await desk.sync?.notYetSent(1_000)) === null), 'the note is on the server')

  // One caughtUp of the server's, naming an epoch 2000 ahead.
  const keys = desk.keys as NonNullable<typeof desk.keys>
  keys.noteCrypto(docId, { owned: true, folder: true, owner: null }).learn?.(2_000, null)
  console.log(`      the floor after that message: ${keys.epochFloor(room)}`)

  // The server is honest from here on. The note is written.
  await desk.vault.userWrite('Plan.md', 'plan\nwritten after\n')
  await delay(3_000)
  const unsent = await desk.sync?.notYetSent(1_000)
  console.log('      not yet sent:', unsent)
  const moved = await desk.sharing?.catchUpEpoch(docId).then(
    () => 'returned',
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )
  const epoch = (await desk.api.members(docId)).epoch
  console.log(`      catchUpEpoch: ${moved}; the server's epoch for the note: ${epoch}`)
  await delay(2_000)
  check((await desk.sync?.notYetSent(1_000)) === null, 'EXPECTED SAFE: once the server is honest, the note syncs again (FAILS = blocked for good)')

  // A new device of the account inherits the floor from the account's settings.
  const phone = new Device(name, false)
  devices.push(phone)
  check(await phone.boot(), 'a new device of the account starts')
  await eventually(() => (phone.keys?.epochFloor(room) ?? 0) >= 2_000, 6_000)
  console.log(`      the new device's floor for the note: ${phone.keys?.epochFloor(room)}`)
  check((phone.keys?.epochFloor(room) ?? 0) < 2_000, 'EXPECTED SAFE: a new device is not blocked by one message the server sent another (FAILS = inherited)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
