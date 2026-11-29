// Audit 5, finding: 0.9.36's M1 fix keeps a found note's room this vault's only through `Folders.found`, a set in
// memory, while the room is made on the server only at the note's first subscribe. A device that found the note
// without reaching the server - started offline, on a train; the window asking about the note left open - and that
// starts again before it connects knows the note from its index and finds nothing: no `created` change, nothing in
// `found`, and `roomFolder` falls back to the note's place. Its handle subscribes with the folder, and the server makes
// the room the folder owner's (`claimInFolder`) - before the window, which `checkStrays` opens again, is answered.
// From there it is audit 4's M1 as it was: answered "move it back out", the note's own key may not write in a room
// the server ties to the folder (`tieAgrees`), nothing of it is sent, the person's other device never gets it, and the
// folder's owner owns the private note's room for good.
//
// Offline is played by dropping the laptop's subscribe for that one note while it first runs (the rest of its sync,
// its index included, reaches the server as usual; the desk is shut down meanwhile, so it does not open the note).
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit5/found-note-restart.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const { docRoom } = await import('@mycel/shared')
const { VaultSocket } = await import('../../src/sync/VaultSocket.js')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit5-found-restart-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit5-found-restart-secret-of-32-chars' }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const devices: Device[] = []
const PATH = 'Shared/Proj/Salary.md'
try {
  const colleague = new Device(`col${run}`, true, { 'Proj/Plan.md': 'the plan\n' })
  const desk = new Device(`me${run}`, true, { 'Mine.md': 'mine\n' })
  devices.push(colleague, desk)
  check((await colleague.boot()) && (await desk.boot()), 'a colleague and the person start')
  const code = await (colleague.contacts as NonNullable<typeof colleague.contacts>).createCode()
  await desk.contacts?.redeem(code)
  check(await eventually(() => colleague.contacts?.isContact(desk.accountId) === true && desk.contacts?.isContact(colleague.accountId) === true, 15_000), 'they are contacts')
  check(await eventually(async () => (await colleague.sync?.notYetSent(1_000)) === null), "the colleague's notes are on the server")
  await colleague.folders?.share('Proj', desk.accountId, 'write', true)
  check(await eventually(() => desk.vault.text('Shared/Proj/Plan.md') === 'the plan\n', 15_000), 'the person takes in the folder, writable, at Shared/Proj')
  await desk.shutdown()

  // The laptop joins with a private note lying in the folder's place - and its subscribe for that note never leaves.
  const laptop = new Device(desk.username, false, { [PATH]: 'PRIVATE: my salary is 4711\n' })
  devices.push(laptop)
  laptop.joinAnswer = 'merge'
  laptop.moveInAnswer = null
  let offline = true
  const proto = VaultSocket.prototype as unknown as { subscribe(registration: { room: string }): void }
  const subscribe = proto.subscribe
  proto.subscribe = function (this: unknown, registration: { room: string }): void {
    const docId = laptop.index?.docIdForPath(PATH)
    if (offline && this === laptop.socket && docId && registration.room === docRoom(docId)) return
    subscribe.call(this, registration)
  }
  check(await laptop.boot(), 'the laptop joins the vault, merging')
  check(await eventually(() => laptop.askedMoveIn.includes(PATH), 15_000), 'the laptop asks before the note goes into the folder; the window stays open')
  const docId = laptop.index?.docIdForPath(PATH) as string
  console.log(`      ${PATH} is ${docId.slice(0, 8)}…, an id of the vault's own; in the folder by the index: ${laptop.index?.entry(docId)?.folder !== undefined}`)
  await delay(1_000)
  await laptop.shutdown()

  // Online again, and Obsidian started anew: the window comes back (`checkStrays`), answered "move it back out".
  offline = false
  laptop.moveInAnswer = 'back'
  check(await laptop.boot(), 'the laptop starts again, online')
  await eventually(() => laptop.vault.text(PATH) === undefined, 15_000)
  await delay(3_000)
  const path = laptop.vault.paths().find((each) => each.endsWith('Salary.md')) as string
  console.log(`      the note is at ${path} now; in the folder by the index: ${laptop.index?.entry(docId)?.folder !== undefined}`)

  const owned = (await colleague.api.ownedRooms(colleague.keys?.vaultId as string)).rooms.map((each) => each.room)
  const theirs = owned.includes(docRoom(docId))
  console.log(`      the private note's room is owned by the colleague: ${theirs}`)
  check(!theirs, "EXPECTED SAFE: a note nobody shared stays the person's own on the server (FAILS = the folder owner owns it)")

  check(await desk.boot(), 'the desk starts')
  const reached = await eventually(() => desk.vault.text(path) === 'PRIVATE: my salary is 4711\n', 20_000)
  console.log(`      the desk has ${path}: ${JSON.stringify(desk.vault.text(path))}; unsent on the laptop: ${JSON.stringify(await laptop.sync?.notYetSent(1_000))}`)
  check(reached, "EXPECTED SAFE: the person's other device gets the note (FAILS = it never syncs)")
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
