// Audit 4, finding: L1's fix (0.9.35) caps what an epoch the server names does to the floor at a jump past the
// highest epoch this device has *proof* of - and a frame of the account's own counts as proof. The device writes
// under whatever epoch the server names (`caughtUp` sets `cursor.epoch`; `epochHolds` asks only for the floor, and
// an own note's key derives for any epoch), so a server that names an epoch has the owner's own device sign a frame
// under it, which proves it to the account's other devices (`checkFrame` -> `prove`), which lets the next named epoch
// another 1023 further, and so on. Once the server is honest again - restored from a copy taken before - the floor
// stands more than a jump past its epoch: `catchUpEpoch` is refused, and nothing is written in the note again, on any
// device of the account, a new one included (the floor is in the account's settings).
//
// The lying server is played by editing the room's `meta.json` while the server is stopped; the honest one by
// restoring the data folder as it was before.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit4/epoch-floor-creep.mts
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const { docRoom } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit4-epoch-creep-'))
const live = join(root, 'live')
let port = 0
async function serve() {
  const started = await startServer(
    loadConfig({ HOST: '127.0.0.1', PORT: String(port), MYCEL_DATA_DIR: live, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit4-epoch-creep-secret-of-32-chars-xx' }),
    { logger: false, paceMs: 0, maxFailures: 1_000 }
  )
  port = started.port
  useServer(`ws://127.0.0.1:${port}`)
  return started
}
let server = await serve()

/** Every `meta.json` below the data folder whose room is `room`. */
function metaFiles(dir: string, room: string, found: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) metaFiles(path, room, found)
    else if (name === 'meta.json' && (JSON.parse(readFileSync(path, 'utf8')) as { room?: string }).room === room) found.push(path)
  }
  return found
}
async function lieAbout(room: string, epoch: number): Promise<void> {
  await server.close()
  for (const path of metaFiles(live, room)) {
    const meta = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    meta.epoch = epoch
    writeFileSync(path, JSON.stringify(meta, null, 2))
  }
  server = await serve()
}

const name = `ec${Date.now().toString(36)}`
const devices: Device[] = []
try {
  const desk = new Device(name, true, { 'Plan.md': 'plan\n' })
  const phone = new Device(name, false)
  devices.push(desk, phone)
  check((await desk.boot()) && (await phone.boot()), 'the desk and the phone of one account start')
  const docId = desk.index?.docIdForPath('Plan.md') as string
  const room = docRoom(docId)
  check(await eventually(() => phone.vault.text('Plan.md') === 'plan\n', 15_000), 'the note is on both')
  await desk.shutdown()
  await phone.shutdown()
  // The honest server, as a backup has it.
  await server.close()
  cpSync(live, join(root, 'backup'), { recursive: true })
  server = await serve()

  // Round 1: the server names epoch 1023 - within a jump of the desk's proof (none). The desk writes under it.
  await lieAbout(room, 1023)
  check((await desk.boot()) && (await phone.boot()), 'both start against the lying server')
  await desk.vault.userWrite('Plan.md', 'plan\nwritten under the epoch the server named\n')
  check(await eventually(() => phone.vault.text('Plan.md') === 'plan\nwritten under the epoch the server named\n', 15_000), "the phone applies the desk's frame of epoch 1023")
  const secrets = (device: Device): Map<string, string> => (device as unknown as { secretMap: Map<string, string> }).secretMap
  await delay(1_000)
  console.log(`      the phone's proof for the note: ${secrets(phone).get(`mycel:epoch-proven:${room}`)}; the floor: ${phone.keys?.epochFloor(room)}`)
  await desk.shutdown()
  await phone.shutdown()

  // Round 2: the server names 2046 - within a jump of the phone's proof now.
  await lieAbout(room, 2046)
  check(await phone.boot(), 'the phone starts against the lying server')
  // The note opened - in an editor, or by any change: its room is caught up, and the server names its epoch.
  const view = phone.open('Plan.md')
  await eventually(() => (phone.keys?.epochFloor(room) ?? 0) >= 2046, 10_000)
  phone.close(view)
  await delay(2_000)
  console.log(`      the phone's floor for the note: ${phone.keys?.epochFloor(room)}`)
  await phone.shutdown()

  // The server is honest again: restored from the copy taken before.
  await server.close()
  rmSync(live, { recursive: true, force: true })
  cpSync(join(root, 'backup'), live, { recursive: true })
  server = await serve()
  // The phone, which heard the server last, comes back first.
  phone.recoveryAnswer = 'device'
  check(await phone.boot(), 'the phone starts against the restored, honest server')
  await phone.recovery?.settled().catch(() => undefined)
  const view2 = phone.open('Plan.md')
  await delay(3_000)
  phone.close(view2)
  console.log(`      the phone's floor for the note: ${phone.keys?.epochFloor(room)}; the server's epoch: ${(await phone.api.members(docId)).epoch}`)
  const moved = await phone.sharing?.catchUpEpoch(docId).then(
    () => 'returned',
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )
  console.log(`      catchUpEpoch: ${moved}; the server's epoch for the note: ${(await phone.api.members(docId)).epoch}`)
  await phone.vault.userWrite('Plan.md', `${phone.vault.text('Plan.md') ?? ''}typed once the server is honest\n`)
  const sent = await eventually(async () => (await phone.sync?.notYetSent(1_000)) === null, 15_000)
  console.log(`      the phone's new line reaches the server: ${sent}`)
  check(sent, 'EXPECTED SAFE: once the server is honest, the note syncs again (FAILS = blocked for good by a floor the server crept up)')
  // The floor is in the account's settings: the desk inherits it.
  desk.recoveryAnswer = 'device'
  check(await desk.boot(), 'the desk starts too')
  await desk.recovery?.settled().catch(() => undefined)
  await eventually(() => (desk.keys?.epochFloor(room) ?? 0) >= 2046, 10_000)
  console.log(`      the desk's floor for the note: ${desk.keys?.epochFloor(room)}`)
  await desk.vault.userWrite('Plan.md', `${desk.vault.text('Plan.md') ?? ''}typed on the desk\n`)
  const deskSent = await eventually(() => (phone.vault.text('Plan.md') ?? '').includes('typed on the desk'), 15_000)
  console.log(`      the desk's new line reaches the phone: ${deskSent}; the server's epoch: ${(await desk.api.members(docId)).epoch}; unsent on the desk: ${JSON.stringify(await desk.sync?.notYetSent(1_000))}`)
  check(deskSent, 'EXPECTED SAFE: the desk writes in the note (FAILS = blocked there too)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
