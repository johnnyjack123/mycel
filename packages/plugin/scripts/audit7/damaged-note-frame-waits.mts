// Audit 7, finding: 0.9.38 (audit 6, L3) holds a room "whose keys derive from the account's own (`RoomCrypto.derived`:
// the index, the settings, own notes and folders)" as another log when the frame a device stood on comes back in bytes
// its key does not open - instead of waiting for a key that never comes. For a note it does not: `KeyRing.noteCrypto`
// sets `derived: options.owned === true && given === null`, and the sync's notes (`SyncSession`, `docCrypto`) pass the
// owner as a function (`owner: () => index.entry(docId)?.owner ?? null`), never `null`. So a note of one's own is never
// `derived` on the socket, and the frame a device stood on, damaged on the server's disk, still reads as "a key still to
// come": the note waits for it for good on every device that stood there - nothing it writes is sent, nobody is asked.
//
// The damage is made on the honest server's disk, as in audit 6's script for the index: one byte of the note's last
// frame flipped in its `log.bin` while the server is stopped.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit7/damaged-note-frame-waits.mts
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const { docRoom } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit7-damaged-note-'))
let port = 0
async function serve() {
  const started = await startServer(
    loadConfig({ HOST: '127.0.0.1', PORT: String(port), MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit7-damaged-note-secret-of-32-chars-xx' }),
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

const name = `dmn${Date.now().toString(36)}`
const devices: Device[] = []
try {
  const desk = new Device(name, true, { 'Plan.md': 'plan\n', 'Notes.md': 'notes\n' })
  devices.push(desk)
  check(await desk.boot(), 'the desk starts')
  check(await eventually(async () => (await desk.sync?.notYetSent(1_000)) === null, 15_000), 'the notes are on the server')
  const docId = desk.index?.docIdForPath('Plan.md') as string
  const room = docRoom(docId)
  await delay(500)
  await desk.shutdown()

  // One byte of the plan's last frame - the one the desk stands on - damaged on the server's disk.
  await server.close()
  const log = join(dirname(metaFiles(root, room)[0] as string), 'log.bin')
  const bytes = readFileSync(log)
  let offset = 0
  let last = -1
  while (offset + 24 <= bytes.length) {
    last = offset
    offset += 24 + bytes.readUInt32BE(offset + 20)
  }
  const length = bytes.readUInt32BE(last + 20)
  bytes[last + 24 + length - 1] = (bytes[last + 24 + length - 1] as number) ^ 1
  writeFileSync(log, bytes)
  server = await serve()
  console.log(`      one byte of the plan's last frame (#${Number(bytes.readBigUInt64BE(last))}, ${length} B) flipped on the server's disk`)

  desk.recoveryAnswer = 'device'
  check(await desk.boot(), 'the desk starts again')
  const view = desk.open('Plan.md')
  await delay(1_500)
  view.type('typed after the damage\n')
  const head = async (): Promise<number> => (await desk.api.log(room)).headSeq
  const sent = await eventually(async () => (await head()) > 1, 25_000)
  desk.close(view)
  console.log(`      the plan's log on the server ends at #${await head()}; the file says ${JSON.stringify(desk.vault.text('Plan.md'))}, the note ${JSON.stringify(desk.docText('Plan.md') ?? null)}; asked whether the server lost data: ${desk.asked} time(s); the plan held: ${desk.socket?.isHeld(room)}`)
  check(sent || desk.asked > 0, 'EXPECTED SAFE: a note whose frame the desk stood on is damaged is held as another log and asked about, not left waiting for a key for good (FAILS = finding reproduced)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
