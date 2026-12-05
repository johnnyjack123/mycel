// Audit 8, finding: audit 7 L3's fix (`KeyRing.revoking`, 0.9.39) raises the floor of a folder room and of every note in
// it - and the account's epoch record, which every device of the account follows - *before* the revocation is sent. Its
// comment says: "refused, the room is behind its floor and caught up past it". But a catch-up starts only when the server
// names an epoch below the floor (`learnEpoch` -> `onEpochBehind`), which it does on a subscribe or a `rekey` - not on a
// connection that stays up. So a revocation the server refuses leaves every note of the folder unwritable on every device
// of the owner until their next connection: what is typed waits unsent, nobody is told why.
//
// The ordinary way to a refusal: the folder's dialog lists its members as they were when it opened; the person left
// meanwhile (detached, or deleted the folder), or another device of the owner removed them first, or a first attempt went
// through and its answer was lost (a proxy's timeout on a large folder - every note is in the rotation since 0.9.39) and
// the owner tried again. The server answers 404 "not a member" - after the floors went up.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit8/refused-revocation-stalls-folder.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { docRoom, folderRoom } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit8-refused-revocation-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit8-refused-revocation-secret-32-chars' }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
useServer(`ws://127.0.0.1:${server.port}`)
const win = (globalThis as unknown as { window: Window & typeof globalThis }).window

const run = Date.now().toString(36)
const devices: Device[] = []
try {
  const owner = new Device(`own${run}`, true, { 'Team/Agenda.md': 'agenda\n', 'Team/Plan.md': 'plan for the team\n' })
  const member = new Device(`mem${run}`, true, { 'Own.md': 'own\n' })
  devices.push(owner, member)
  check((await owner.boot()) && (await member.boot()), 'the owner and a contact start')
  const code = await (member.contacts as NonNullable<typeof member.contacts>).createCode()
  await owner.contacts?.redeem(code)
  check(await eventually(() => member.contacts?.isContact(owner.accountId) === true && owner.contacts?.isContact(member.accountId) === true, 15_000), 'they are contacts')
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null, 15_000), 'the notes are on the server')
  await owner.folders?.share('Team', member.accountId, 'write', false)
  check(await eventually(() => member.vault.text('Shared/Team/Plan.md') === 'plan for the team\n', 15_000), 'the folder Team is shared with the contact')
  const folderId = owner.index?.liveFolders().find(({ folder }) => folder.path === 'Team')?.folderId as string
  const planId = owner.index?.docIdForPath('Team/Plan.md') as string
  const fld = folderRoom(folderId)
  const room = docRoom(planId)
  await delay(1_000)

  // The owner's dialog lists the contact; meanwhile the contact makes their own copy and leaves.
  const listed = (await owner.api.folderState(folderId)).members.map((each) => each.account)
  check(listed.includes(member.accountId), 'the dialog lists the contact')
  await member.folders?.detach(folderId)
  check(await eventually(async () => !(await owner.api.folderState(folderId)).members.some((each) => each.account === member.accountId), 10_000), 'the contact left the folder')
  await delay(1_000)

  // "Remove", from the dialog as it was drawn.
  const before = { folder: (await owner.api.folderState(folderId)).epoch, plan: (await owner.api.members(planId)).epoch }
  let refused = ''
  const refusedAt = Date.now()
  await owner.folders?.revoke(folderId, member.accountId).catch((error: unknown) => {
    refused = error instanceof Error ? error.message : String(error)
  })
  const after = { folder: (await owner.api.folderState(folderId)).epoch, plan: (await owner.api.members(planId)).epoch }
  console.log(`      the server refused: "${refused}"; the folder at ${after.folder} (was ${before.folder}), the owner's floor ${owner.keys?.epochFloor(fld)}; the plan at ${after.plan}, the owner's floor ${owner.keys?.epochFloor(room)}`)
  check(refused !== '', 'the server refuses the removal of someone no longer in the folder')

  // The owner goes on writing in the folder's notes, connected all along.
  const at = (await owner.api.log(room)).headSeq
  const view = owner.open('Team/Plan.md')
  await delay(1_000)
  view.type('written after the refused removal\n')
  const landed = await eventually(async () => (await owner.api.log(room)).headSeq > at, 30_000)
  console.log(`      after 30 s connected: landed ${landed}; unsent ${(await owner.sync?.notYetSent(500)) !== null}; the socket connected ${owner.socket?.connected}`)
  check(landed, 'EXPECTED SAFE: a refused revocation leaves the folder\'s notes writable - what is typed reaches the server (FAILS = finding reproduced)')

  // What brings it back: the server naming the epoch again, on a new connection - but not within a minute of the refusal,
  // while the refused rotation still counts as waiting for its answer (`KeyRing.rotating`): that catch-up is skipped, and
  // nothing asks again until the next connection.
  const reconnect = (): void => {
    win.dispatchEvent(new win.Event('offline'))
    win.dispatchEvent(new win.Event('online'))
  }
  reconnect()
  const soon = await eventually(async () => (await owner.api.log(room)).headSeq > at, 20_000)
  console.log(`      a reconnect within the minute: landed ${soon}; the folder at ${(await owner.api.folderState(folderId)).epoch}, the owner's floor ${owner.keys?.epochFloor(fld)}`)
  check(soon, 'EXPECTED SAFE: at the latest, the next connection moves the folder on and what waited goes out (FAILS = finding reproduced)')
  await delay(Math.max(0, refusedAt + 65_000 - Date.now()))
  reconnect()
  const later = await eventually(async () => (await owner.api.log(room)).headSeq > at, 30_000)
  console.log(`      a reconnect after the minute: landed ${later}; the folder at ${(await owner.api.folderState(folderId)).epoch}, the owner's floor ${owner.keys?.epochFloor(fld)}`)
  owner.close(view)
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
