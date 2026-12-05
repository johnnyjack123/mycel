// Audit 10, finding: audit 9 M1's fix is "the server keeps every `replaced` word". It keeps an account's earlier notices
// in its contacts' inboxes when it replaces its keys again - but `ContactStore.replaced` still deletes the replacing
// account's *own* inbox whole (`delete data.inbox[account]`), and with it the signed word of every contact who replaced
// their keys while this account's devices were away or not syncing. That word is no sealed introduction: it is signed
// with the contact's previous key, which this account still has pinned, and stays checkable after the replacement. Lost,
// this account never marks the contact replaced: its replacement seals every share anew to the contact's previous keys -
// the ones a thief may hold - and the two are in audit 9 M1's state, a code from this account refused on the contact's
// side, a code from the contact taken only through the new question (`NewKeysModal`).
//
// *Replace all keys* stops the sync first and does not read the inbox (`main.ts` `replaceAllKeys`); a device that has
// not processed it yet - the sync paused, a device still choosing how it joins the vault, or the replacement made first
// thing after a holiday - replaces with the contact's word unread.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit10/own-replacement-drops-contacts-word.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit10-own-replacement-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit10-own-replacement-secret-of-32-ch' }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const devices: Device[] = []
try {
  const anna = new Device(`anna${run}`, true, { 'Shared.md': 'shared\n' })
  const carl = new Device(`carl${run}`, true, { 'His.md': 'his\n' })
  devices.push(anna, carl)
  check((await anna.boot()) && (await carl.boot()), 'two accounts start')
  await carl.contacts?.redeem(await (anna.contacts as NonNullable<typeof anna.contacts>).createCode())
  await eventually(async () => {
    await anna.contacts?.processInbox()
    await carl.contacts?.processInbox()
    return anna.contacts?.isContact(carl.accountId) === true && carl.contacts?.isContact(anna.accountId) === true
  }, 15_000)
  const shared = anna.index?.docIdForPath('Shared.md') as string
  await anna.sharing?.share(shared, carl.accountId, 'write', true)
  check(await eventually(() => carl.vault.text('Shared/Shared.md') === 'shared\n', 15_000), 'Anna shares a note with Carl to write')

  // Anna's devices are away. Carl's laptop was stolen: he replaces every key. His signed word waits in Anna's inbox.
  await anna.shutdown()
  await carl.shutdown()
  await carl.replaceKeys('carl has an entirely new horse and battery')
  check(await carl.boot(), 'Carl replaces every key and starts again')
  const fromCarl = async (): Promise<number> => (await anna.api.contactInbox()).items.filter((item) => item.kind === 'replaced' && item.from === carl.accountId).length
  check((await fromCarl()) === 1, "Carl's signed notice waits in Anna's inbox")

  // Anna, back, replaces her own keys too before her sync read the inbox (it stops the sync first, as the plugin does).
  await anna.replaceKeys('anna also has a new horse, battery and staple')
  console.log(`      after Anna's own replacement Anna's inbox holds ${await fromCarl()} notice(s) of Carl's`)
  check(await anna.boot(), 'Anna starts again')
  await anna.contacts?.processInbox()
  await carl.contacts?.processInbox()
  await delay(1_000)
  console.log(
    `      Anna marked Carl replaced: ${anna.contacts?.isReplaced(carl.accountId)}; Anna's Contacts says of Carl: ${anna.contacts?.unconfirmed(carl.accountId, anna.keysReplacedAt) ?? 'connected'}; Carl's says of Anna: ${carl.contacts?.unconfirmed(anna.accountId, carl.keysReplacedAt) ?? 'connected'}`
  )
  check(
    anna.contacts?.isReplaced(carl.accountId) === true,
    "EXPECTED SAFE: a contact's signed word that they replaced their keys survives this account replacing its own - Anna marks Carl replaced and seals nothing to his previous keys (FAILS = finding reproduced)"
  )

  // The ways back. Anna's card asks for a code; she makes one for Carl, who enters it at her entry.
  const forCarl = await (anna.contacts as NonNullable<typeof anna.contacts>).createCode(Date.now(), carl.accountId)
  const carlTakes = await carl.contacts?.redeem(forCarl, Date.now(), anna.accountId).then(
    () => 'taken',
    (error: Error) => error.message
  )
  await delay(500)
  await anna.contacts?.processInbox()
  await carl.contacts?.processInbox()
  await delay(500)
  console.log(
    `      Carl enters Anna's code: ${carlTakes}; then Anna's Contacts says of Carl: ${anna.contacts?.unconfirmed(carl.accountId, anna.keysReplacedAt) ?? 'connected'}, Carl's says of Anna: ${carl.contacts?.unconfirmed(anna.accountId, carl.keysReplacedAt) ?? 'connected'} - Anna's device dropped his redemption, nobody told`
  )
  // Carl's code, entered by Anna: asked (`NewKeysError`), taken once she says so.
  const forAnna = await (carl.contacts as NonNullable<typeof carl.contacts>).createCode(Date.now(), anna.accountId)
  const asked = await anna.contacts?.redeem(forAnna, Date.now(), carl.accountId).then(
    () => 'taken unasked',
    (error: Error) => error.name
  )
  if (asked === 'NewKeysError') await anna.contacts?.redeem(forAnna, Date.now(), carl.accountId, true)
  await eventually(async () => {
    await carl.contacts?.processInbox()
    await anna.contacts?.processInbox()
    return (anna.contacts?.unconfirmed(carl.accountId, anna.keysReplacedAt) ?? null) === null
  }, 15_000)
  console.log(
    `      Anna enters Carl's code: ${asked}, then taken as she chose; Anna's Contacts says of Carl: ${anna.contacts?.unconfirmed(carl.accountId, anna.keysReplacedAt) ?? 'connected'}, Carl's says of Anna: ${carl.contacts?.unconfirmed(anna.accountId, carl.keysReplacedAt) ?? 'connected'}`
  )
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
