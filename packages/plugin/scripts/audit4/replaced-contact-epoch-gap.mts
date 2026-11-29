// Audit 4, finding: M3's fix (0.9.35) leaves a contact marked replaced out of the rotation *Replace all keys*
// makes (`rotation.keys` without them, which the server now takes), and `Sharing.renewFor` - once they are
// confirmed - reseals only the epochs the server lists them as holding, then rotates once more. The epoch the
// replacement began is sealed to them never: everything written under it is unreadable for them for good. Their
// device passes those frames over once the next epoch's frames come (`stall`, then `lastSeq` moves on), and Yjs
// holds every later change of the same author back as long as it waits for the missing ones - so the contact
// stops receiving that author's text from the replacement on, silently, after the renewal too.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit4/replaced-contact-epoch-gap.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const { docRoom } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit4-replaced-gap-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit4-replaced-gap-secret-of-32-chars-x' }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const devices: Device[] = []
try {
  const owner = new Device(`own${run}`, true, { 'Together.md': 'our notes\n', 'Team/Agenda.md': 'agenda\n' })
  const contact = new Device(`con${run}`, true, { 'Own.md': 'own\n' })
  devices.push(owner, contact)
  check((await owner.boot()) && (await contact.boot()), 'the owner and a contact start')
  const code = await (contact.contacts as NonNullable<typeof contact.contacts>).createCode()
  await owner.contacts?.redeem(code)
  check(await eventually(() => contact.contacts?.isContact(owner.accountId) === true && owner.contacts?.isContact(contact.accountId) === true, 15_000), 'they are contacts')
  const docId = owner.index?.docIdForPath('Together.md') as string
  await owner.sharing?.share(docId, contact.accountId, 'write', true)
  check(await eventually(() => contact.vault.text('Shared/Together.md') === 'our notes\n', 15_000), 'the note is shared with the contact, to write')
  // And a folder: its epoch is the one the replacement moves on, every note's in it with it.
  await owner.folders?.share('Team', contact.accountId, 'write', false)
  check(await eventually(() => contact.vault.text('Shared/Team/Agenda.md') === 'agenda\n', 20_000), 'the folder Team is shared with the contact, to write')

  // The contact says they replaced their keys; the owner's device marks them (as on their signed word).
  owner.contacts?.markReplaced(contact.accountId)
  await delay(2_000)
  await owner.shutdown()
  const stopped = await owner.replaceKeys('an entirely new horse, battery and staple').then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )
  check(stopped === null, 'the owner replaces every key, the contact left out', stopped)
  const after = (await owner.api.members(docId)) as { epoch: number }
  console.log(`      the note is at epoch ${after.epoch} now; sealed to the contact: ${JSON.stringify(((await owner.api.sealedEpochs(docRoom(docId))) as { members: Record<string, number[]> }).members[contact.accountId] ?? [])}`)

  // Life goes on before the new friend code is exchanged: the owner writes.
  check(await owner.boot(), 'the owner starts again')
  await owner.vault.userWrite('Together.md', 'our notes\nwritten before the contact was confirmed\n')
  await owner.vault.userWrite('Team/Agenda.md', 'agenda\nbefore\n')
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null, 15_000), "the owner's line is on the server")

  // A new friend code confirms them; what is shared with them is renewed (`renewFor`).
  const again = await (contact.contacts as NonNullable<typeof contact.contacts>).createCode()
  await owner.contacts?.redeem(again)
  await eventually(async () => (await owner.contacts?.processInbox()) !== undefined && (await contact.contacts?.processInbox()) !== undefined)
  check(await eventually(() => owner.contacts?.isReplaced(contact.accountId) === false, 15_000), 'a new friend code confirms them')
  await owner.renewing
  const renewed = (await owner.api.members(docId)) as { epoch: number }
  console.log(`      renewed: the note is at epoch ${renewed.epoch}; sealed to the contact: ${JSON.stringify(((await owner.api.sealedEpochs(docRoom(docId))) as { members: Record<string, number[]> }).members[contact.accountId] ?? [])}`)
  await owner.vault.userWrite('Together.md', 'our notes\nwritten before the contact was confirmed\nand after\n')
  await owner.vault.userWrite('Team/Agenda.md', 'agenda\nbefore\nafter\n')
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null, 15_000), "the owner's second line is on the server")

  const reached = await eventually(() => contact.vault.text('Shared/Together.md') === 'our notes\nwritten before the contact was confirmed\nand after\n', 30_000)
  console.log('      what the contact has:', JSON.stringify(contact.vault.text('Shared/Together.md')))
  check(reached, 'EXPECTED SAFE: the contact, confirmed again, reads everything the owner wrote (FAILS = text lost to them for good)')
  const inFolder = await eventually(() => contact.vault.text('Shared/Team/Agenda.md') === 'agenda\nbefore\nafter\n', 30_000)
  console.log('      what the contact has in the folder:', JSON.stringify(contact.vault.text('Shared/Team/Agenda.md')))
  check(inFolder, 'EXPECTED SAFE: and everything written in the shared folder (FAILS = the folder epoch skipped)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
