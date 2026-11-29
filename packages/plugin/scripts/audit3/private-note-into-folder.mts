// Audit 3, finding: H3's other half (audit 2: "the same holds for an incoming shared folder landing
// on a folder an offline device has notes in") was not fixed. The fix sets aside a file that lies
// where someone else's note is (`setAsideFor`); a file in an accepted folder's place where the
// folder has no note is "created" by the start's scan (`DocStore.syncFile` -> `index.ensure`, an id
// from the folder's scheme) and `Folders.created` adds it to the folder at once - shared with the
// folder's owner and everyone in it, without the window a note moved in gets (`MoveInModal`).
// Here: a device that joins the vault (merging, as the joining window offers) with a private note
// in a folder whose name a writable folder someone shared with the account also took.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit3/private-note-into-folder.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, Device, eventually, finish, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit3-private-folder-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit3-private-folder-secret-of-32-chars' }),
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
  check(await eventually(() => desk.vault.text('Shared/Proj/Plan.md') === 'the plan\n', 15_000), 'the person takes in the folder, writable, at Shared/Proj', desk.vault.paths())

  // Another device of the person's - a laptop never synced, with a private note in a folder of that name - joins.
  const laptop = new Device(desk.username, false, { 'Shared/Proj/Salary.md': 'PRIVATE: my salary is 4711\n' })
  devices.push(laptop)
  laptop.joinAnswer = 'merge'
  // The window closed without an answer: the note stays where it is, unshared. The other device of the person's, which
  // sees the note in the folder's place too, asks as well once the laptop had its moment - and is not answered either.
  laptop.moveInAnswer = null
  desk.moveInAnswer = null
  check(await laptop.boot(), 'the laptop joins the vault, merging')
  console.log('      asked about moving a note into the folder:', laptop.askedMoveIn.length > 0 ? laptop.askedMoveIn.join(', ') : 'never')
  check(await eventually(() => laptop.askedMoveIn.includes('Shared/Proj/Salary.md'), 15_000), 'EXPECTED SAFE: the laptop asks before the note goes into the folder (FAILS = it goes in unasked)')
  await eventually(() => colleague.vault.text('Proj/Salary.md') !== undefined, 8_000)
  console.log("      the colleague's vault:", colleague.vault.paths().join(', '), '- asked on the desk:', desk.askedMoveIn.join(', ') || 'never')
  check(laptop.vault.text('Shared/Proj/Salary.md') === 'PRIVATE: my salary is 4711\n', 'and the note stays on the laptop as it was')
  check(colleague.vault.text('Proj/Salary.md') === undefined, 'EXPECTED SAFE: the private note does not reach the colleague unasked (FAILS = shared into their folder)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
