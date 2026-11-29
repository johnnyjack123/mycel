// Audit 3, finding: *Replace all keys* seals to a contact this account knows replaced their keys.
// A contact marked replaced (`Contacts.markReplaced`, on their signed word since 0.9.34) is to get
// nothing sealed and nothing taken in their name until a new friend code confirmed them - their old
// keys may be the thief's. `Sharing.memberKeys` stops at them (`replacedMessage`); `KeyReplacement.
// recipient` does not ask: every key of a note shared with them is sealed anew to their *old* public
// key, and the rotation gives the old signing key a writer's certificate for the new epoch.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit3/replace-keys-to-replaced-contact.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const { docRoom } = await import('@mycel/shared')
const { epochKeyContext, splitSealed, unseal } = await import('@mycel/shared/crypto')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit3-replace-replaced-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit3-replace-replaced-secret-of-32-chars' }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const devices: Device[] = []
try {
  const victim = new Device(`vic${run}`, true, { 'Together.md': 'our notes\n' })
  const contact = new Device(`con${run}`, true, { 'Own.md': 'own\n' })
  devices.push(victim, contact)
  check((await victim.boot()) && (await contact.boot()), 'the victim and a contact start')
  const code = await (contact.contacts as NonNullable<typeof contact.contacts>).createCode()
  await victim.contacts?.redeem(code)
  check(await eventually(() => contact.contacts?.isContact(victim.accountId) === true && victim.contacts?.isContact(contact.accountId) === true, 15_000), 'they are contacts')
  const docId = victim.index?.docIdForPath('Together.md') as string
  const room = docRoom(docId)
  await victim.sharing?.share(docId, contact.accountId, 'write', true)
  check(await eventually(() => contact.vault.text('Shared/Together.md') === 'our notes\n', 15_000), 'the note is shared with the contact, to write')
  // The contact's keys the victim pinned: what a thief of the contact's old keys would hold.
  const oldKeys = contact.sync?.unlocked as unknown as { privateKey: CryptoKey; publicKey: Uint8Array }

  // The contact says, signed, that they replaced every key; the victim's device marks them.
  victim.contacts?.markReplaced(contact.accountId)
  check(victim.contacts?.isReplaced(contact.accountId) === true, 'the victim knows the contact replaced their keys')
  const shareAgain = await victim.sharing?.share(docId, contact.accountId, 'write', true).then(
    () => 'shared',
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )
  console.log('      sharing with them now:', shareAgain)
  // The settings - the role given, the mark - on the server before the device stops: the replacement reads them there.
  await delay(2_000)

  let captured: { keys: Record<string, string>; rotation?: { epoch: number; keys: Record<string, string> } } | null = null
  const api = victim.api as unknown as { rewrite(room: string, request: { keys: Record<string, Record<string, string>>; rotation?: { epoch: number; keys: Record<string, string> } }): Promise<unknown> }
  const rewrite = api.rewrite.bind(api)
  api.rewrite = async (asked, request) => {
    if (asked === room) captured = { keys: request.keys[contact.accountId] ?? {}, rotation: request.rotation }
    return rewrite(asked, request)
  }
  await victim.shutdown()
  const stopped = await victim.replaceKeys('an entirely new horse, battery and staple').then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )
  console.log('      the replacement:', stopped ?? 'went through')
  const sealed = captured ? Object.entries((captured as { keys: Record<string, string> }).keys) : []
  let opened = 0
  for (const [epoch, value] of sealed) {
    const parts = splitSealed(value)
    if (!parts) continue
    const raw = await unseal(oldKeys.privateKey, oldKeys.publicKey, parts.sealed, epochKeyContext(room, Number(epoch))).catch(() => null)
    if (raw) opened += 1
  }
  const rotated = (captured as { rotation?: { keys: Record<string, string> } } | null)?.rotation?.keys[contact.accountId] !== undefined
  console.log(`      keys sealed to the contact's old key: ${sealed.length}, opened with it: ${opened}; the next epoch sealed to them: ${rotated}`)
  check(opened === 0 && !rotated, "EXPECTED SAFE: nothing is sealed to a contact who replaced their keys (FAILS = their old key, maybe a thief's, gets every key of the note)")
  check(stopped === null, 'the replacement goes through, the contact left out', stopped)

  // Confirmed again - a new friend code, as after every replacement -, what is shared with the contact is renewed and
  // they read on (`renewFor`, from the epochs they still hold).
  check(await victim.boot(), 'the victim starts again')
  const again = await (contact.contacts as NonNullable<typeof contact.contacts>).createCode()
  await victim.contacts?.redeem(again)
  await eventually(async () => (await victim.contacts?.processInbox()) !== undefined && (await contact.contacts?.processInbox()) !== undefined)
  check(
    await eventually(() => victim.contacts?.isReplaced(contact.accountId) === false && contact.contacts?.isReplaced(victim.accountId) === false, 15_000),
    'a new friend code confirms both'
  )
  await victim.renewing
  await victim.vault.userWrite('Together.md', 'our notes\nafter the replacement\n')
  check(
    await eventually(() => contact.vault.text('Shared/Together.md') === 'our notes\nafter the replacement\n', 20_000),
    'and the contact reads what is written after it',
    contact.vault.text('Shared/Together.md')
  )
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
