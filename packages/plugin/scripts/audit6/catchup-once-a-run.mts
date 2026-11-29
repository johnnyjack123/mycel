// Audit 6, finding: 0.9.37 lets a catch-up run once a run per note and folder (`Sharing.caughtUp`,
// `Folders.caughtUp`), so a server cannot start one round after round. The note is marked *before* the rotation is
// tried, and a failed rotation never takes the mark off: the server just restored from a backup - the very case the
// catch-up exists for - drops one request, or answers it with an error, and the note stays behind its floor for the
// rest of the run. Nothing is written in it (`KeyRing.epochHolds`), nothing is tried again ("not moved on again before
// the next start"), and what is typed waits, reported as unsent, until Obsidian is started again. Before 0.9.37 the
// next time the server named the epoch - every reconnect - tried again.
//
// "The server went back" is played as `test:security` plays it, by editing the room's `meta.json` between restarts;
// the one failed request by a wrapper around the owner's `rotateNote`.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit6/catchup-once-a-run.mts
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const { docRoom } = await import('@mycel/shared')
const { ApiError } = await import('../../src/account/api.js')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit6-catchup-once-'))
let port = 0
async function serve() {
  const started = await startServer(
    loadConfig({ HOST: '127.0.0.1', PORT: String(port), MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit6-catchup-once-secret-of-32-chars-x' }),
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

const run = Date.now().toString(36)
const devices: Device[] = []
try {
  const desk = new Device(`desk${run}`, true, { 'Plan.md': 'plan\n' })
  const other = new Device(`oth${run}`, true, { 'Own.md': 'own\n' })
  devices.push(desk, other)
  check((await desk.boot()) && (await other.boot()), 'the desk and a contact start')
  const code = await (other.contacts as NonNullable<typeof other.contacts>).createCode()
  await desk.contacts?.redeem(code)
  check(await eventually(() => other.contacts?.isContact(desk.accountId) === true && desk.contacts?.isContact(other.accountId) === true, 15_000), 'they are contacts')
  check(await eventually(async () => (await desk.sync?.notYetSent(1_000)) === null, 15_000), 'the plan is on the server')
  const docId = desk.index?.docIdForPath('Plan.md') as string
  const room = docRoom(docId)
  await desk.sharing?.share(docId, other.accountId, 'read', false)
  check(await eventually(() => other.vault.text('Shared/Plan.md') === 'plan\n', 15_000), 'shared with the contact, to read')
  const floor = desk.keys?.epochFloor(room) as number
  console.log(`      the plan is at epoch ${floor}`)
  await delay(1_000)
  await desk.shutdown()
  await other.shutdown()

  // The server went back - restored from a copy taken before the share.
  await server.close()
  for (const path of metaFiles(root, room)) {
    const meta = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    writeFileSync(path, JSON.stringify({ ...meta, epoch: floor - 1 }, null, 2))
  }
  server = await serve()

  // Just restarted, it drops the first rotation it is sent.
  const api = desk.api as unknown as { rotateNote(request: unknown): Promise<unknown> }
  const rotateNote = api.rotateNote.bind(api)
  let dropped = 0
  api.rotateNote = async (request) => {
    if (dropped === 0) {
      dropped += 1
      throw new ApiError(0, 'fetch failed')
    }
    return rotateNote(request)
  }
  check(await desk.boot(), 'the desk starts against the server that went back')
  const view = desk.open('Plan.md')
  check(await eventually(() => dropped > 0, 15_000), 'the plan opens; its catch-up starts, and its request is dropped')
  await delay(1_000)
  console.log(`      the server's epoch: ${(await desk.api.members(docId)).epoch}, the desk's floor: ${desk.keys?.epochFloor(room)}`)

  // The server answers everything from now on. The desk writes.
  view.type('typed once the server answers again\n')
  await delay(1_500)
  desk.close(view)
  // Every reconnect names the epoch again: as when the connection drops for a moment.
  desk.socket?.reconnect()
  await delay(2_000)
  await desk.sharing?.catchUpEpoch(docId)
  const sent = await eventually(async () => (await desk.sync?.notYetSent(1_000)) === null, 15_000)
  console.log(`      the server's epoch now: ${(await desk.api.members(docId)).epoch}; the desk reports unsent: ${JSON.stringify(await desk.sync?.notYetSent(1_000))}`)
  check(sent, 'EXPECTED SAFE: once the server answers, the note is moved on and syncs again in the same run (FAILS = held until the next start)')

  await desk.shutdown()
  check(await desk.boot(), 'the desk starts again')
  const after = await eventually(async () => (await desk.sync?.notYetSent(1_000)) === null, 20_000)
  console.log(`      after a restart: the server's epoch ${(await desk.api.members(docId)).epoch}; sent: ${after}`)
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
