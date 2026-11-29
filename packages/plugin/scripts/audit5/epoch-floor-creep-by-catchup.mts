// Audit 5, finding: 0.9.36's L2 fix lets "a rotation this device chose" prove its epoch once the server names it
// (`KeyRing.proposed`). But the epoch the device chooses is the server's: `nextEpoch` takes the floor - which the
// server raises by naming an epoch (up to a jump past proof, `learnEpoch`) - plus one, and the rotation is started by
// the server too: an epoch named *below* the floor makes the owner's device move the room on by itself
// (`SyncSession.epochBehind` -> `Sharing.catchUpEpoch` -> `rotate`). So, with nobody doing anything:
//   1. the server names proven + 1023: the floor rises to it (not proof);
//   2. the server names one epoch less: "behind" - the device rotates to the floor plus one, the server takes it and
//      names it, and that epoch is now *proven* - a jump past the proof before;
//   and round after round from there. Restored from a copy taken before - the usual end of a compromise - the honest
//   server is more than a jump below the floor after a single round: `catchUpEpoch` is refused (409) and nothing is
//   written in the note again, on any device of the account (the floor is in its settings). Audit 4's L2 needed the
//   account's other device and two rounds; this needs one device, one round, and no one to type.
//
// The lying server is played by editing the room's `meta.json` while the server is stopped (the rotation is taken by
// the honest code: a jump of two), the honest one by restoring the data folder as it was before.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit5/epoch-floor-creep-by-catchup.mts
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const { docRoom } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit5-epoch-catchup-'))
const live = join(root, 'live')
let port = 0
async function serve() {
  const started = await startServer(
    loadConfig({ HOST: '127.0.0.1', PORT: String(port), MYCEL_DATA_DIR: live, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit5-epoch-catchup-secret-of-32-chars-x' }),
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
async function lieAbout(room: string, epoch: number): Promise<void> {
  await server.close()
  for (const path of metaFiles(live, room)) {
    const meta = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    meta.epoch = epoch
    writeFileSync(path, JSON.stringify(meta, null, 2))
  }
  server = await serve()
}

const name = `cu${Date.now().toString(36)}`
const devices: Device[] = []
try {
  const desk = new Device(name, true, { 'Plan.md': 'plan\n' })
  devices.push(desk)
  check(await desk.boot(), 'the desk starts')
  const docId = desk.index?.docIdForPath('Plan.md') as string
  const room = docRoom(docId)
  check(await eventually(async () => (await desk.sync?.notYetSent(1_000)) === null, 15_000), 'the note is on the server')
  await desk.shutdown()
  // The honest server, as a backup has it: the note at epoch 0.
  await server.close()
  cpSync(live, join(root, 'backup'), { recursive: true })
  server = await serve()
  const secrets = (device: Device): Map<string, string> => (device as unknown as { secretMap: Map<string, string> }).secretMap
  const state = (): string => `floor ${desk.keys?.epochFloor(room)}, proof ${secrets(desk).get(`mycel:epoch-proven:${room}`) ?? 0}`

  // 1. The server names 1023 - a jump past the proof (none): the floor rises to it.
  await lieAbout(room, 1023)
  check(await desk.boot(), 'the desk starts against the lying server')
  let view = desk.open('Plan.md')
  await eventually(() => (desk.keys?.epochFloor(room) ?? 0) >= 1023, 10_000)
  desk.close(view)
  await delay(1_000)
  console.log(`      the server named 1023: ${state()}`)
  await desk.shutdown()

  // 2. The server names 1022 - below the floor: the desk moves the room on by itself, and proves what it chose.
  await lieAbout(room, 1022)
  check(await desk.boot(), 'the desk starts against the lying server again')
  view = desk.open('Plan.md')
  await eventually(async () => (await desk.api.members(docId)).epoch > 1023, 15_000)
  await delay(2_000)
  desk.close(view)
  console.log(`      the server named 1022: the desk moved the note to ${(await desk.api.members(docId)).epoch} by itself; ${state()}`)
  await desk.shutdown()

  // The server is honest again: restored from the copy taken before.
  await server.close()
  rmSync(live, { recursive: true, force: true })
  cpSync(join(root, 'backup'), live, { recursive: true })
  server = await serve()
  desk.recoveryAnswer = 'device'
  check(await desk.boot(), 'the desk starts against the restored, honest server')
  await desk.recovery?.settled().catch(() => undefined)
  view = desk.open('Plan.md')
  await delay(3_000)
  desk.close(view)
  console.log(`      restored: the server's epoch ${(await desk.api.members(docId)).epoch}; ${state()}`)
  const moved = await desk.sharing?.catchUpEpoch(docId).then(
    () => 'returned',
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )
  console.log(`      catchUpEpoch: ${moved}; the server's epoch for the note: ${(await desk.api.members(docId)).epoch}`)
  await desk.vault.userWrite('Plan.md', `${desk.vault.text('Plan.md') ?? ''}typed once the server is honest\n`)
  const framesNow = async (): Promise<number> => ((await desk.api.wholeLog(room)) as unknown as { frames: unknown[] }).frames.length
  const before = await framesNow()
  const sent = await eventually(async () => (await desk.sync?.notYetSent(1_000)) === null && (await framesNow()) > before, 15_000)
  console.log(`      the desk's new line reaches the server: ${sent} (frames in the log: ${before} -> ${await framesNow()}; the desk reports unsent: ${JSON.stringify(await desk.sync?.notYetSent(1_000))})`)
  check(sent, 'EXPECTED SAFE: once the server is honest, the note syncs again (FAILS = blocked for good by a floor the server crept up)')
  // The floor is in the account's settings: a new device of the account inherits it.
  const phone = new Device(name, false)
  devices.push(phone)
  phone.recoveryAnswer = 'device'
  check(await phone.boot(), 'a new phone of the account starts')
  await eventually(() => (phone.keys?.epochFloor(room) ?? 0) > 1023, 10_000)
  await phone.vault.userWrite('Plan.md', `${phone.vault.text('Plan.md') ?? ''}typed on the phone\n`)
  const phoneBefore = await framesNow()
  const phoneSent = await eventually(async () => (await phone.sync?.notYetSent(1_000)) === null && (await framesNow()) > phoneBefore, 15_000)
  console.log(`      the phone's floor: ${phone.keys?.epochFloor(room)}; its new line reaches the server: ${phoneSent}; the phone reports unsent: ${JSON.stringify(await phone.sync?.notYetSent(1_000))}`)
  check(phoneSent, 'EXPECTED SAFE: a new device writes in the note (FAILS = blocked there too)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
