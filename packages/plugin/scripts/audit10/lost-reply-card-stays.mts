// Audit 10, finding: audit 9 M1's fix sets `confirmedAt` only when the other side answered (`handleReply`), so the card
// "You replaced all your keys, and Carl still knows the ones before" now goes only with Carl's reply. But the reply is
// sent once: `handleRequest` pins the redeemer and then sends it, and a reply that fails (a proxy's 502, the network
// gone for a moment) throws into `processInbox`, which marks the request done like an unreadable one - nothing sends it
// again. Carl's device has taken Anna's new keys, the shares sync both ways, and Anna's card says for good "Not
// connected ... Nothing you share with each other syncs" (before 0.9.45 the redemption itself cleared it).
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit10/lost-reply-card-stays.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit10-lost-reply-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit10-lost-reply-secret-of-32-chars!!' }),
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

  // Anna replaces every key; Carl hears it the ordinary way.
  await anna.shutdown()
  await anna.replaceKeys('an entirely new horse, battery and staple')
  check(await anna.boot(), 'Anna replaces every key and starts again')
  check(await eventually(async () => (await carl.contacts?.processInbox()) !== undefined && carl.contacts?.isReplaced(anna.accountId) === true, 15_000), 'Carl marks Anna replaced')
  console.log(`      Anna's Contacts says of Carl: ${anna.contacts?.unconfirmed(carl.accountId, anna.keysReplacedAt) ?? 'connected'}`)

  // Carl sends Anna a code; she enters it at his entry. Carl's device takes it - and its reply fails once.
  const api = carl.api as unknown as { replyContact: (request: unknown) => Promise<unknown> }
  const reply = api.replyContact.bind(carl.api)
  let failed = 0
  api.replyContact = async (request) => {
    if (failed === 0) {
      failed += 1
      throw new Error('HTTP 502 (the proxy, for a moment)')
    }
    return reply(request)
  }
  const forAnna = await (carl.contacts as NonNullable<typeof carl.contacts>).createCode(Date.now(), anna.accountId)
  // Each device reads its inbox when the server says something waits there, as the plugin does - no extra passes here,
  // which would read the same request a second time before the first marked it done.
  await anna.contacts?.redeem(forAnna, Date.now(), carl.accountId)
  await eventually(() => failed === 1, 15_000)
  await delay(3_000)
  check(failed === 1, "Carl's reply failed once")
  check(carl.contacts?.isReplaced(anna.accountId) === false, "Carl's device took the redemption: Anna's new keys pinned")
  await anna.vault.userWrite('Shared.md', 'shared\nafter the code\n')
  const syncs = await eventually(() => carl.vault.text('Shared/Shared.md') === 'shared\nafter the code\n', 20_000)
  check(syncs, 'and the shared note syncs between them again')
  await delay(2_000)
  const card = anna.contacts?.unconfirmed(carl.accountId, anna.keysReplacedAt) ?? null
  console.log(`      afterwards Anna's Contacts says of Carl: ${card ?? 'connected'} - "Not connected ... Nothing you share with each other syncs"`)
  check(
    !syncs || card === null,
    'EXPECTED SAFE: once both sides took the code and the shares sync, neither card says they are not connected (FAILS = finding reproduced)'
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
