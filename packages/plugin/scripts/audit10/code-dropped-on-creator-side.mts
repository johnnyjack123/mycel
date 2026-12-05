// Audit 10, finding: audit 9 M1's way back - a code with other keys for a contact never heard to replace theirs - asks
// only on the redeemer's side (`NewKeysError`, `NewKeysModal`). The code's creator still drops such a redemption
// silently (`handleRequest`, audit 1 P5): nothing is asked or shown there, and the redeemer's `redeem` has already
// returned - the settings say "You and Anna are connected again; everything you share syncs once their device has
// answered". The card offers two ways ("Send Anna a code" / "Or enter the one Anna sends you"), and which one can work
// depends on whose device lost the other's word - which neither person can see. Here Anna lost Carl's word (she replaced
// her own keys before reading it, `own-replacement-drops-contacts-word.mts`): Carl entering the code Anna made for him
// is taken on his side, dropped on hers, and nobody is told.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit10/code-dropped-on-creator-side.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit10-creator-drops-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit10-creator-drops-secret-of-32-chars' }),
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

  // The state of `own-replacement-drops-contacts-word.mts`: Carl replaced his keys while Anna was away, and Anna replaced
  // hers before reading his word - Carl marked Anna replaced, Anna never heard of Carl's.
  await anna.shutdown()
  await carl.shutdown()
  await carl.replaceKeys('carl has an entirely new horse and battery')
  check(await carl.boot(), 'Carl replaces every key and starts again')
  await anna.replaceKeys('anna also has a new horse, battery and staple')
  check(await anna.boot(), 'Anna replaces hers too, and starts again')
  await eventually(async () => (await carl.contacts?.processInbox()) !== undefined && carl.contacts?.isReplaced(anna.accountId) === true, 15_000)
  await anna.contacts?.processInbox()
  // Since 0.9.46 Anna's own replacement keeps Carl's word (L2): his word is lost here another way - a notice dropped, a
  // replacement older than signed notices -, as Anna's record shows it (changed with the fix).
  const heard = anna.settings?.contact(carl.accountId)
  if (heard?.replacedAt !== undefined) {
    const { replacedAt: _lost, ...unheard } = heard
    anna.settings?.setContact(carl.accountId, unheard)
  }
  check(anna.contacts?.isReplaced(carl.accountId) === false && carl.contacts?.isReplaced(anna.accountId) === true, "Carl marked Anna replaced; Anna never heard of Carl's replacement")
  const carlKeyAtAnna = anna.settings?.contact(carl.accountId)?.signingKey

  // Anna's card: "Send Carl a code". She does; Carl enters it at her entry - no question on his side, she is marked replaced.
  const forCarl = await (anna.contacts as NonNullable<typeof anna.contacts>).createCode(Date.now(), carl.accountId)
  const carlTakes = await carl.contacts?.redeem(forCarl, Date.now(), anna.accountId).then(
    () => 'taken',
    (error: Error) => error.message
  )
  // Each device reads its inbox when the server says something waits there.
  await delay(4_000)
  const annaTook = anna.settings?.contact(carl.accountId)?.signingKey !== carlKeyAtAnna
  console.log(
    `      Carl enters Anna's code: ${carlTakes} (the settings: "connected again; everything you share syncs once their device has answered"); Anna's device took Carl's new keys: ${annaTook}; Anna was asked: false`
  )
  console.log(
    `      afterwards Anna's Contacts says of Carl: ${anna.contacts?.unconfirmed(carl.accountId, anna.keysReplacedAt) ?? 'connected'}, Carl's says of Anna: ${carl.contacts?.unconfirmed(anna.accountId, carl.keysReplacedAt) ?? 'connected'}; the code stays listed as open on Anna's side: ${(await anna.contacts?.openCodes())?.some((open) => open.for === carl.accountId)}`
  )
  const annaTold = anna.otherKeys.includes(carl.accountId)
  console.log(`      Anna was told that Carl entered her code with keys she never heard him replace: ${annaTold}`)
  check(
    annaTook || carlTakes !== 'taken' || annaTold,
    "EXPECTED SAFE: a code made for a contact either connects the two when they enter it - the person who made it asked about the other keys, as the redeemer is - or one of the two is told it did not (FAILS = finding reproduced)"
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
