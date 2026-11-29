// Audit 4, finding: H4's fix (0.9.35) gives a note a start's scan finds in a writable folder's place an id of the
// vault's own and asks before it goes into the folder - but the note's room is created in the folder all the same.
// `Folders.roomFolder` names the folder for any note whose *path* lies in its place (`entry.folder ??
// this.placeOf(entry.path)`), so the note's handle subscribes with that folder and the server makes the room the
// folder owner's, in their vault and in their folder (`claimInFolder`) - before anyone answered. The note's own
// key may not write there (`tieAgrees`: the index has it in no folder), so nothing of it is ever sent: the person's
// other devices never get it, whatever they answer, and the folder's owner owns the private note's room for good.
//
// Here: the colleague's `Proj` taken in to write at `Shared/Proj`; the person's laptop joins with
// `Shared/Proj/Salary.md` and answers "move it back out".
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit4/found-note-room-to-folder-owner.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const { docRoom } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit4-found-room-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit4-found-room-secret-of-32-chars-xx' }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const devices: Device[] = []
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

  const laptop = new Device(desk.username, false, { 'Shared/Proj/Salary.md': 'PRIVATE: my salary is 4711\n' })
  devices.push(laptop)
  laptop.joinAnswer = 'merge'
  laptop.moveInAnswer = 'back'
  desk.moveInAnswer = 'back'
  check(await laptop.boot(), 'the laptop joins the vault, merging')
  check(await eventually(() => laptop.askedMoveIn.includes('Shared/Proj/Salary.md'), 15_000), 'the laptop asks before the note goes into the folder')
  await delay(3_000)
  const path = laptop.vault.paths().find((each) => each.endsWith('Salary.md')) as string
  const docId = laptop.index?.docIdForPath(path) as string
  console.log(`      the note is at ${path} now, ${docId?.slice(0, 8)}…, in the folder by the index: ${laptop.index?.entry(docId)?.folder !== undefined}`)

  // Whose the note's room is on the server: the colleague lists the rooms they own in their vault.
  const owned = (await colleague.api.ownedRooms(colleague.keys?.vaultId as string)).rooms.map((each) => each.room)
  const theirs = owned.includes(docRoom(docId))
  console.log(`      the private note's room is owned by the colleague: ${theirs}`)
  check(!theirs, "EXPECTED SAFE: a note nobody shared stays the person's own on the server (FAILS = the folder owner owns it)")

  // And the person's other device never gets it.
  const reached = await eventually(() => desk.vault.text(path) === 'PRIVATE: my salary is 4711\n', 20_000)
  console.log(`      the desk has ${path}: ${JSON.stringify(desk.vault.text(path))}; unsent on the laptop: ${JSON.stringify(await laptop.sync?.notYetSent(1_000))}`)
  check(reached, "EXPECTED SAFE: the person's other device gets the note (FAILS = it never syncs)")

  // Answered "share", a found note still goes into the folder - copied in, the colleague's from then on.
  const phone = new Device(desk.username, false, { 'Shared/Proj/Team.md': 'for the team\n' })
  devices.push(phone)
  phone.joinAnswer = 'merge'
  phone.moveInAnswer = 'share'
  laptop.moveInAnswer = null
  desk.moveInAnswer = null
  check(await phone.boot(), 'a phone joins the vault with a note in the folder')
  check(await eventually(() => phone.askedMoveIn.includes('Shared/Proj/Team.md'), 15_000), 'the phone asks before the note goes into the folder')
  check(await eventually(() => colleague.vault.text('Proj/Team.md') === 'for the team\n', 30_000), 'answered "share", the found note reaches the colleague in the folder')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
