// Audit 9, finding: audit 8 L3's fix (`Contacts.redeem`, 0.9.44) refuses other keys for a contact pinned already unless
// this account marked them replaced. But a contact's replacement is marked only on their signed word in the inbox
// (`Contacts.replaced`), checked against the signing key pinned for them - and the server keeps only the newest of their
// notices: every `replaced` it delivers first deletes whatever waits from that account (`ContactStore.replaced`). A
// contact who replaces their keys twice while this account's devices are away leaves one notice, signed with the key of
// their first replacement, which this account never pinned: dropped as unsigned, the contact is never marked replaced.
//
// Before 0.9.44 a code from them, entered at their entry (the card asks for exactly that), pinned their new keys and the
// two were connected again. Now that code is refused ("who did not replace theirs"), and a code from here is refused on
// their side as ever (`handleRequest`, audit 1 P5). Nothing syncs between the two, either way, until this account removes
// the contact - which ends every share between them. Meanwhile this account's Contacts shows them connected.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit9/replaced-twice-contact-locked-out.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit9-replaced-twice-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit9-replaced-twice-secret-of-32-chars' }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const devices: Device[] = []
try {
  const anna = new Device(`anna${run}`, true, { 'Shared.md': 'shared\n' })
  const carl = new Device(`carl${run}`, true, { 'Hers.md': 'hers\n' })
  devices.push(anna, carl)
  check((await anna.boot()) && (await carl.boot()), 'two accounts start')
  const code = await (anna.contacts as NonNullable<typeof anna.contacts>).createCode()
  await carl.contacts?.redeem(code)
  await eventually(async () => (await carl.contacts?.processInbox()) !== undefined && (await anna.contacts?.processInbox()) !== undefined)
  check(await eventually(() => anna.contacts?.isContact(carl.accountId) === true && carl.contacts?.isContact(anna.accountId) === true, 15_000), 'they are contacts')
  const shared = anna.index?.docIdForPath('Shared.md') as string
  await anna.sharing?.share(shared, carl.accountId, 'write', true)
  check(await eventually(() => carl.vault.text('Shared/Shared.md') === 'shared\n', 15_000), 'Anna shares a note with Carl to write')

  // Carl is away. Anna replaces every key - and again, a few days later (the first one broke off, or she still was not sure).
  await carl.shutdown()
  await anna.shutdown()
  await anna.replaceKeys('an entirely new horse, battery and staple')
  check(await anna.boot(), 'Anna replaces every key and starts again')
  await anna.shutdown()
  await anna.replaceKeys('a third horse, battery and staple')
  check(await anna.boot(), 'and replaces them once more while Carl is still away')
  const waiting = (await carl.api.contactInbox()).items.filter((item) => item.kind === 'replaced' && item.from === anna.accountId)
  console.log(`      Carl's inbox holds ${waiting.length} notice(s) of Anna's replacement - the server dropped the first with the second`)

  // Carl comes back.
  check(await carl.boot(), 'Carl starts again')
  await carl.contacts?.processInbox()
  await delay(500)
  console.log(
    `      Carl marked Anna replaced: ${carl.contacts?.isReplaced(anna.accountId)}; Carl's Contacts says of Anna: ${carl.contacts?.unconfirmed(anna.accountId, carl.keysReplacedAt) ?? 'connected'}; Anna's says of Carl: ${anna.contacts?.unconfirmed(carl.accountId, anna.keysReplacedAt) ?? 'connected'}`
  )
  await anna.vault.userWrite('Shared.md', 'shared\nafter both replacements\n')
  await delay(3_000)
  check(carl.vault.text('Shared/Shared.md') === 'shared\n', "as expected while unconfirmed: nothing Anna writes under her new keys reaches Carl")

  // Anna's card asks for a new friend code. She makes one for Carl; he enters it at her entry.
  const forCarl = await (anna.contacts as NonNullable<typeof anna.contacts>).createCode(Date.now(), carl.accountId)
  const carlTakes = await carl.contacts?.redeem(forCarl, Date.now(), anna.accountId).then(
    () => 'taken',
    (error: Error) => error.message
  )
  console.log(`      Carl enters Anna's code: ${carlTakes}`)
  // Or the other way round: Carl makes one, Anna enters it at his entry.
  const forAnna = await (carl.contacts as NonNullable<typeof carl.contacts>).createCode(Date.now(), anna.accountId)
  const annaTakes = await anna.contacts?.redeem(forAnna, Date.now(), carl.accountId).then(
    () => 'taken',
    (error: Error) => error.message
  )
  await eventually(async () => (await carl.contacts?.processInbox()) !== undefined && (await anna.contacts?.processInbox()) !== undefined)
  await delay(1_000)
  await carl.contacts?.processInbox()
  await anna.contacts?.processInbox()
  console.log(
    `      Anna enters Carl's code: ${annaTakes}; afterwards Carl's Contacts says of Anna: ${carl.contacts?.unconfirmed(anna.accountId, carl.keysReplacedAt) ?? 'connected'}, Anna's says of Carl: ${anna.contacts?.unconfirmed(carl.accountId, anna.keysReplacedAt) ?? 'connected'}`
  )
  const connected = await eventually(() => carl.vault.text('Shared/Shared.md') === 'shared\nafter both replacements\n', 15_000)
  console.log(`      Carl's copy of the shared note: ${JSON.stringify(carl.vault.text('Shared/Shared.md'))}`)
  check(
    connected,
    "EXPECTED SAFE: a code exchanged between the two connects them again without removing the contact - Anna's new keys pinned, the shared note syncs (FAILS = finding reproduced)"
  )
  check(
    connected || (anna.contacts?.unconfirmed(carl.accountId, anna.keysReplacedAt) ?? null) !== null,
    'EXPECTED SAFE: while nothing syncs between them, neither side shows the other as connected (FAILS = finding reproduced)'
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
