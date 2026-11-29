// Audit 6, finding: 0.9.37's H1 fix stops *Replace all keys* before any note is written when an item of the vault
// index does not open or is signed by nobody. A replacement that stops is carried on at every start, on every device
// of the account, before anything syncs (`carryOnReplacement`: "nothing syncs until they are"). An index item that does
// not open is not only an attacker's: one damaged on the honest server's disk - the server keeps no checksum of a frame
// (`decodeFrames`) - stops it the same way, every time, for good. Audit 3 (H3) had settled exactly that for every
// other room: "whatever no key opens ... keeps its bytes - never thrown away, and never a reason to stop". The account
// is then without sync on every device until someone removes the frame from the server by hand.
//
// The damage is made on the honest server's disk: one byte of the first frame of the index room's `log.bin` flipped
// while the server is stopped.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit6/replace-keys-damaged-index-item.mts
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const { indexRoom } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit6-damaged-index-'))
let port = 0
async function serve() {
  const started = await startServer(
    loadConfig({ HOST: '127.0.0.1', PORT: String(port), MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit6-damaged-index-secret-of-32-chars-x' }),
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

const name = `dmg${Date.now().toString(36)}`
const devices: Device[] = []
try {
  const desk = new Device(name, true, { 'Plan.md': 'plan\n', 'Notes.md': 'notes\n' })
  devices.push(desk)
  check(await desk.boot(), 'the desk starts')
  check(await eventually(async () => (await desk.sync?.notYetSent(1_000)) === null, 15_000), 'the notes are on the server')
  const idx = indexRoom(desk.sync?.vault.vaultId as string)
  await delay(500)
  await desk.shutdown()

  // One byte of one index frame damaged on the server's disk.
  await server.close()
  const log = join(dirname(metaFiles(root, idx)[0] as string), 'log.bin')
  const bytes = readFileSync(log)
  const length = bytes.readUInt32BE(20)
  bytes[24 + length - 1] = (bytes[24 + length - 1] as number) ^ 1
  writeFileSync(log, bytes)
  server = await serve()
  console.log(`      one byte of the index's first frame (${length} B) flipped on the server's disk`)

  const replaced = await desk.replaceKeys('an entirely new horse, battery and staple').then(
    () => 'went through',
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )
  console.log(`      the replacement: ${replaced}`)
  // Every start carries it on before anything syncs - this device's and any other's.
  const again = await desk.boot().then(
    (started) => (started ? 'started and syncs' : 'did not start'),
    (error: unknown) => `stopped: ${error instanceof Error ? error.message : String(error)}`
  )
  console.log(`      the desk's next start: ${again}`)
  const phone = new Device(name, false)
  devices.push(phone)
  phone.password = desk.password
  const phoneStart = await phone.boot().then(
    (started) => (started ? 'started and syncs' : 'did not start'),
    (error: unknown) => `stopped: ${error instanceof Error ? error.message : String(error)}`
  )
  console.log(`      a phone of the account signing in: ${phoneStart}`)
  check(again === 'started and syncs' && phoneStart === 'started and syncs', 'EXPECTED SAFE: one damaged frame of the index does not stop the account syncing for good (FAILS = finding reproduced)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
