// Audit 6, finding: 0.9.37's L1 fix lets a catch-up move a room to its floor, never past it, and lets no rotation of
// this device prove an epoch unless it steps from one proven - so a server can no longer creep a floor with the
// owner's automatic catch-up. A folder's catch-up (`Folders.catchUpEpoch`) moves the folder room to its floor, but every
// note of the folder with members of its own is moved by `nextEpoch(…, note.epoch, catchUp)` - and a note the server
// names at or above its floor is not "behind": it goes one past the epoch the server named (up to a jump past proof),
// and `moved` raises its floor there, unproven. The server starts that catch-up whenever it names the folder room
// below its floor, once a run:
//   run 1: the folder below its floor, the note named a jump past its proof - the note's floor ends a jump past proof;
//   run 2: the folder below its floor again - the note's floor one further.
// Restored from a copy taken before - the usual end of a compromise - the honest server is more than a jump below the
// note's floor: its catch-up is refused (409) and nothing is written in the note again, on any device of the account.
// Audit 5 accepted this for rotations the user makes ("more than one rotation of the user's"); here nobody does
// anything but start Obsidian twice.
//
// The lying server is played by editing `meta.json` between restarts, the honest one by restoring the data folder.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit6/folder-catchup-creeps-notes.mts
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const { docRoom, folderRoom } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit6-folder-creep-'))
const live = join(root, 'live')
let port = 0
async function serve() {
  const started = await startServer(
    loadConfig({ HOST: '127.0.0.1', PORT: String(port), MYCEL_DATA_DIR: live, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit6-folder-creep-secret-of-32-chars-x' }),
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
const epochOf = (room: string): number => (JSON.parse(readFileSync(metaFiles(live, room)[0] as string, 'utf8')) as { epoch: number }).epoch
async function lie(epochs: Record<string, number>): Promise<void> {
  await server.close()
  for (const [room, epoch] of Object.entries(epochs)) {
    for (const path of metaFiles(live, room)) {
      const meta = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
      writeFileSync(path, JSON.stringify({ ...meta, epoch }, null, 2))
    }
  }
  server = await serve()
}

const run = Date.now().toString(36)
const devices: Device[] = []
try {
  const desk = new Device(`desk${run}`, true, { 'Team/Agenda.md': 'agenda\n', 'Team/Plan.md': 'plan\n' })
  const other = new Device(`oth${run}`, true, { 'Own.md': 'own\n' })
  devices.push(desk, other)
  check((await desk.boot()) && (await other.boot()), 'the desk and a contact start')
  const code = await (other.contacts as NonNullable<typeof other.contacts>).createCode()
  await desk.contacts?.redeem(code)
  check(await eventually(() => other.contacts?.isContact(desk.accountId) === true && desk.contacts?.isContact(other.accountId) === true, 15_000), 'they are contacts')
  check(await eventually(async () => (await desk.sync?.notYetSent(1_000)) === null, 15_000), 'the notes are on the server')
  await desk.folders?.share('Team', other.accountId, 'write', false)
  const folderId = desk.index?.liveFolders().find(({ folder }) => folder.path === 'Team')?.folderId as string
  const docId = desk.index?.docIdForPath('Team/Plan.md') as string
  // The folder first: a note reached both ways lands where it arrived first, and the share of the plan on its own
  // arriving before the folder put it at Shared/Plan.md (seen in CI).
  check(await eventually(() => other.vault.text('Shared/Team/Plan.md') === 'plan\n', 20_000), 'the folder is shared with the contact')
  // The plan is also shared with the contact on its own.
  await desk.sharing?.share(docId, other.accountId, 'write', false)
  await delay(2_000)
  check(other.vault.text('Shared/Team/Plan.md') === 'plan\n', 'and the plan on its own as well')
  const room = docRoom(docId)
  const fld = folderRoom(folderId)
  // The contact writes in it: their signed frame is the desk's proof of the epoch the plan is in.
  await other.vault.userWrite('Shared/Team/Plan.md', 'plan\nfrom the contact\n')
  check(await eventually(() => desk.vault.text('Team/Plan.md') === 'plan\nfrom the contact\n', 15_000), "the contact's line reaches the desk")
  await delay(1_000)
  await desk.shutdown()
  await other.shutdown()
  const secrets = (device: Device): Map<string, string> => (device as unknown as { secretMap: Map<string, string> }).secretMap
  const state = (): string => `the plan's floor ${desk.keys?.epochFloor(room)}, proof ${secrets(desk).get(`mycel:epoch-proven:${room}`) ?? 0}; the folder's floor ${desk.keys?.epochFloor(fld)}`
  const planAt = epochOf(room)
  const folderAt = epochOf(fld)
  console.log(`      the plan is at epoch ${planAt}, the folder at ${folderAt}`)
  // The honest server, as a backup has it.
  await server.close()
  cpSync(live, join(root, 'backup'), { recursive: true })
  server = await serve()

  // Run 1: the folder below its floor, the plan named a jump past what the desk has proof of.
  const proof = Number(secrets(desk).get(`mycel:epoch-proven:${room}`) ?? 0)
  const folderFloor = desk.keys?.epochFloor(fld) as number
  await lie({ [fld]: folderFloor - 1, [room]: proof + 1023 })
  check(await desk.boot(), 'run 1: the desk starts against the lying server')
  await eventually(async () => epochOf(fld) >= folderFloor && epochOf(room) > proof + 1023, 15_000)
  await delay(1_500)
  console.log(`      run 1, nobody typing: the server has the folder at ${epochOf(fld)}, the plan at ${epochOf(room)}; ${state()}`)
  await desk.shutdown()

  // Run 2: the folder below its floor again.
  await lie({ [fld]: (desk.keys?.epochFloor(fld) as number) - 1 })
  check(await desk.boot(), 'run 2: the desk starts against the lying server again')
  const before = epochOf(room)
  await eventually(async () => epochOf(room) > before, 15_000)
  await delay(1_500)
  console.log(`      run 2, nobody typing: the server has the plan at ${epochOf(room)}; ${state()}`)
  await desk.shutdown()

  // The server is honest again: restored from the copy taken before.
  await server.close()
  rmSync(live, { recursive: true, force: true })
  cpSync(join(root, 'backup'), live, { recursive: true })
  server = await serve()
  desk.recoveryAnswer = 'device'
  check(await desk.boot(), 'the desk starts against the restored, honest server')
  await desk.recovery?.settled().catch(() => undefined)
  const view = desk.open('Team/Plan.md')
  await delay(3_000)
  view.type('typed once the server is honest\n')
  await delay(1_000)
  desk.close(view)
  console.log(`      restored: the server has the plan at ${epochOf(room)}; ${state()}`)
  const sent = await eventually(async () => (await desk.sync?.notYetSent(1_000)) === null, 15_000)
  console.log(`      the desk reports unsent: ${JSON.stringify(await desk.sync?.notYetSent(1_000))}`)
  check(sent, 'EXPECTED SAFE: once the server is honest, the plan syncs again (FAILS = blocked for good by a floor the folder catch-up crept up)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
