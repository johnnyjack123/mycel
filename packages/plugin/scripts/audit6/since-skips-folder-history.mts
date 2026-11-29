// Audit 6, finding: 0.9.37 records, per room, where someone's access began (`AccountSettings.shareSince`) - and
// *Replace all keys* reseals a holder only if every epoch the server lists for them lies at or after it; otherwise "they
// keep the keys they held" and get nothing sealed anew (`KeyReplacement.sealKeys`). But a note's own keys reach a
// person two ways: shared on its own (recorded on the note's room), and through a folder shared with its history
// (`Folders.share`: the note's epochs from before it joined the folder, sealed on the *note's* room, recorded on the
// folder's). A note shared on its own without history and in a folder shared with history - "reached both ways, the
// higher role counts" - has its start recorded at the direct share's epoch, while the person legitimately holds the
// epochs before it. An honest server lists them; the replacement takes them for keys "this account never gave them",
// skips the person entirely, and writes the whole note anew under keys they never get: their devices can no longer
// read its history from the server - a new device of theirs, or the copy they keep when the share ends, comes out
// without what was written before the folder.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit6/since-skips-folder-history.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const { docRoom } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit6-since-folder-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit6-since-folder-secret-of-32-chars-xx' }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const devices: Device[] = []
try {
  const owner = new Device(`own${run}`, true, { 'Plan.md': 'written before anything was shared\n', 'Team/Agenda.md': 'agenda\n' })
  const member = new Device(`mem${run}`, true, { 'Own.md': 'own\n' })
  devices.push(owner, member)
  check((await owner.boot()) && (await member.boot()), 'the owner and a contact start')
  const code = await (member.contacts as NonNullable<typeof member.contacts>).createCode()
  await owner.contacts?.redeem(code)
  check(await eventually(() => member.contacts?.isContact(owner.accountId) === true && owner.contacts?.isContact(member.accountId) === true, 15_000), 'they are contacts')
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null, 15_000), 'the notes are on the server')
  const docId = owner.index?.docIdForPath('Plan.md') as string
  const room = docRoom(docId)

  // The folder Team shared with the contact, with its history; the plan moved into it - its history before goes along.
  await owner.vault.rename(owner.vault.file('Plan.md'), 'Team/Plan.md')
  await delay(1_000)
  await owner.folders?.share('Team', member.accountId, 'read', true)
  check(await eventually(() => member.vault.text('Shared/Team/Plan.md') === 'written before anything was shared\n', 15_000), 'the folder Team, the plan in it, is shared with the contact WITH history')
  // The plan shared with them on its own as well, without history - to write in it, say.
  await owner.sharing?.share(docId, member.accountId, 'write', false)
  await owner.vault.userWrite('Team/Plan.md', 'written before anything was shared\nwritten in the folder\n')
  check(await eventually(() => member.vault.text('Shared/Team/Plan.md') === 'written before anything was shared\nwritten in the folder\n', 15_000), 'the contact has the plan both ways, and reads what is written')
  const listed = (await owner.api.sealedEpochs(room)).members[member.accountId] ?? []
  console.log(`      the contact holds the plan's keys of epochs ${JSON.stringify(listed)}; this account records their start at ${owner.settings?.shareSince(room, member.accountId)}`)
  // Before the replacement, a new device of the contact's reads the whole plan from the server.
  const tablet = new Device(member.username, false)
  devices.push(tablet)
  tablet.password = member.password
  check(await tablet.boot(), "before the replacement, a new device of the contact's starts")
  check(
    await eventually(() => (tablet.vault.text('Shared/Team/Plan.md') ?? '').startsWith('written before anything was shared'), 15_000),
    'and reads the plan with its history',
    tablet.vault.text('Shared/Team/Plan.md')
  )
  await tablet.shutdown()

  // The owner replaces every key; what the replacement seals to the contact is taken from the rewrite.
  const api = owner.api as unknown as { rewrite(room: string, request: { keys: Record<string, Record<string, string>> }): Promise<unknown> }
  const rewrite = api.rewrite.bind(api)
  let resealed: string[] | null = null
  api.rewrite = async (asked, request) => {
    if (asked === room) resealed = Object.keys(request.keys[member.accountId] ?? {})
    return rewrite(asked, request)
  }
  await owner.shutdown()
  const outcome = await owner.replaceKeys('an entirely new horse, battery and staple').then(
    () => 'went through',
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )
  api.rewrite = rewrite
  console.log(`      the replacement: ${outcome}; the plan's keys sealed anew to the contact: ${JSON.stringify(resealed)}`)
  check(resealed !== null && (resealed as string[]).length > 0, 'EXPECTED SAFE: a member who holds keys this account gave them is sealed them anew (FAILS = finding reproduced)')

  // The contact confirms the owner's new keys with a new friend code, as every contact of someone who replaced theirs
  // does: until then their devices take nothing signed with the new keys (Contacts.markReplaced), by design.
  check(await owner.boot(), 'the owner starts again')
  const again = await (owner.contacts as NonNullable<typeof owner.contacts>).createCode()
  await member.contacts?.redeem(again)
  await eventually(async () => (await owner.contacts?.processInbox()) !== undefined && (await member.contacts?.processInbox()) !== undefined)
  check(await eventually(() => member.contacts?.isReplaced(owner.accountId) === false, 15_000), "a new friend code confirms the owner's new keys")
  await delay(2_000)

  // A new device of the contact reads the plan from the server.
  await member.shutdown()
  const phone = new Device(member.username, false)
  devices.push(phone)
  phone.password = member.password
  check(await phone.boot(), "a new device of the contact's starts")
  await eventually(() => phone.vault.text('Shared/Team/Plan.md') !== undefined, 15_000)
  await delay(3_000)
  console.log(`      the plan on the contact's new device: ${JSON.stringify(phone.vault.text('Shared/Team/Plan.md'))}`)
  check(
    (phone.vault.text('Shared/Team/Plan.md') ?? '').startsWith('written before anything was shared'),
    "EXPECTED SAFE: the contact's new device reads the plan's history (FAILS = held back from them for good)"
  )
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
