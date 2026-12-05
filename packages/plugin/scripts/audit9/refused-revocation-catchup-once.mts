// Audit 9, finding: audit 8 M2's fix starts the catch-up the moment a revocation is refused (`Folders.revoke`,
// `Sharing.revoke`: `void this.catchUpEpoch(id, true)`), so the floors `revoking` raised do not leave the folder's notes
// unwritable. But it is tried once. A catch-up that fails - its own request refused or unanswered: the reverse proxy
// that answered the revocation 502 answers the next request so too, a network that dropped the revocation's answer drops
// the next one - is logged, and nothing asks again until the server names the epoch on a new connection
// (`learnEpoch`). On a connection that stays up, that is the stall of audit 8 M2 in full: every note of the folder
// unwritable, what is typed unsent, nobody told - on every device of the owner, through the epoch record.
//
// Here the revocation is refused as in audit 8's script (the person left meanwhile), and the catch-up's first request
// fails once, as a proxy's 502 would; everything after it works.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit9/refused-revocation-catchup-once.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { docRoom, folderRoom } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit9-catchup-once-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit9-catchup-once-secret-of-32-chars!!' }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
useServer(`ws://127.0.0.1:${server.port}`)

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

  // The dialog lists the contact; meanwhile the contact leaves.
  await member.folders?.detach(folderId)
  check(await eventually(async () => !(await owner.api.folderState(folderId)).members.some((each) => each.account === member.accountId), 10_000), 'the contact left the folder')
  await delay(1_000)

  // The first request after the refusal fails once - a proxy's 502 -, everything after it works.
  const api = owner.api as unknown as { folderState: (id: string) => Promise<unknown>; revokeFolder: (...args: unknown[]) => Promise<unknown> }
  const realState = api.folderState.bind(api)
  const realRevoke = api.revokeFolder.bind(api)
  let refusedYet = false
  let failedOnce = false
  api.revokeFolder = async (...args: unknown[]) => {
    try {
      return await realRevoke(...args)
    } finally {
      refusedYet = true
    }
  }
  api.folderState = async (id: string) => {
    if (refusedYet && !failedOnce) {
      failedOnce = true
      throw new Error('502 Bad Gateway (the proxy, for a moment)')
    }
    return realState(id)
  }
  let refused = ''
  await owner.folders?.revoke(folderId, member.accountId).catch((error: unknown) => {
    refused = error instanceof Error ? error.message : String(error)
  })
  await delay(2_000)
  delete (api as { folderState?: unknown }).folderState
  delete (api as { revokeFolder?: unknown }).revokeFolder
  console.log(
    `      refused: "${refused}"; the catch-up's request failed once: ${failedOnce}; the folder at ${(await owner.api.folderState(folderId)).epoch}, the owner's floor ${owner.keys?.epochFloor(fld)}; the plan at ${(await owner.api.members(planId)).epoch}, its floor ${owner.keys?.epochFloor(room)}`
  )
  check(refused !== '' && failedOnce, 'the revocation is refused, and the catch-up it starts meets one failed request')

  // The owner goes on writing in the folder's notes, connected all along.
  const at = (await owner.api.log(room)).headSeq
  const view = owner.open('Team/Plan.md')
  await delay(1_000)
  view.type('written after the refused removal\n')
  const landed = await eventually(async () => (await owner.api.log(room)).headSeq > at, 30_000)
  console.log(`      after 30 s connected: landed ${landed}; the socket connected ${owner.socket?.connected}; the folder at ${(await owner.api.folderState(folderId)).epoch}, the owner's floor ${owner.keys?.epochFloor(fld)}`)
  check(landed, "EXPECTED SAFE: a catch-up that failed once is tried again - the folder moves on and what is typed reaches the server without waiting for a new connection (FAILS = finding reproduced)")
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
