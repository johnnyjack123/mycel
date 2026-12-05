// Audit 10, finding: audit 9 M1's fix has the server keep every `replaced` notice of an account when it replaces its
// keys again (`ContactStore.replaced` drops only its requests and replies). Before 0.9.45 each replacement deleted the
// account's earlier items in every inbox, so one account held at most one notice in a contact's inbox, whatever it did.
// Now every replacement adds one more to each contact's inbox - and an inbox holds at most `MAX_INBOX` (200) items,
// evicting the oldest, whoever they are from (`deliver`). Replacing keys needs only the current login key: the server
// cannot tell a real replacement from random key material, `/auth/replace/done` ends one at once, and a success counts
// nothing against the sign-in throttle. So any contact can, with a script, push every other item out of a contact's
// inbox while that contact's devices are away - the signed word of *another* contact who really replaced their keys
// included: this account then never marks that contact replaced, keeps trusting their old keys, and shows them
// connected while nothing syncs (audit 9 M1's state, now reachable on purpose). Pending requests from new contacts go
// the same way.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit10/replaced-notices-flood-inbox.mts
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit10-flood-inbox-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit10-flood-inbox-secret-of-32-chars!' }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
useServer(`ws://127.0.0.1:${server.port}`)
const base = `http://127.0.0.1:${server.port}`
const b64 = (bytes: number): string => randomBytes(bytes).toString('base64')

async function post(path: string, token: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const response = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
  return { status: response.status, json: (await response.json().catch(() => ({}))) as Record<string, unknown> }
}

const run = Date.now().toString(36)
const devices: Device[] = []
try {
  const anna = new Device(`anna${run}`, true, { 'Shared.md': 'shared\n' })
  const carl = new Device(`carl${run}`, true, { 'Hers.md': 'hers\n' })
  const mallory = new Device(`mal${run}`, true, { 'Mine.md': 'mine\n' })
  devices.push(anna, carl, mallory)
  check((await anna.boot()) && (await carl.boot()) && (await mallory.boot()), 'three accounts start')
  await carl.contacts?.redeem(await (anna.contacts as NonNullable<typeof anna.contacts>).createCode())
  await carl.contacts?.redeem(await (mallory.contacts as NonNullable<typeof mallory.contacts>).createCode())
  await eventually(async () => {
    for (const device of devices) await device.contacts?.processInbox()
    return anna.contacts?.isContact(carl.accountId) === true && mallory.contacts?.isContact(carl.accountId) === true
  }, 15_000)
  check(carl.contacts?.isContact(anna.accountId) === true && carl.contacts?.isContact(mallory.accountId) === true, 'Carl is a contact of Anna and of Mallory')
  const shared = anna.index?.docIdForPath('Shared.md') as string
  await anna.sharing?.share(shared, carl.accountId, 'write', true)
  check(await eventually(() => carl.vault.text('Shared/Shared.md') === 'shared\n', 15_000), 'Anna shares a note with Carl to write')

  // Carl is away. Anna's laptop was stolen: she replaces every key, once. Her signed word lands in Carl's inbox.
  await carl.shutdown()
  await anna.shutdown()
  await anna.replaceKeys('an entirely new horse, battery and staple')
  check(await anna.boot(), 'Anna replaces every key and starts again')
  const fromAnna = async (): Promise<number> => (await carl.api.contactInbox()).items.filter((item) => item.kind === 'replaced' && item.from === anna.accountId).length
  check((await fromAnna()) === 1, "Anna's signed notice waits in Carl's inbox")

  // Mallory, also Carl's contact, replaces her keys once the ordinary way - and then again and again with a script:
  // random key material, the login key of the replacement before, `done` right after each.
  const api = mallory.api as unknown as { replaceKeys: (request: Record<string, unknown>) => Promise<unknown> }
  const original = api.replaceKeys.bind(mallory.api)
  let captured: Record<string, unknown> | null = null
  api.replaceKeys = async (request) => {
    captured = request
    return original(request)
  }
  await mallory.shutdown()
  await mallory.replaceKeys('mallory has a new horse and battery too', false)
  const first = captured as unknown as { newLoginKey: string; kdfVersion: number; vaults: Record<string, unknown>; replacing: { id: string } }
  let token = mallory.accessToken
  check((await post('/auth/replace/done', token, { id: first.replacing.id })).status === 200, 'Mallory ends her first replacement')
  let loginKey = first.newLoginKey
  const vaultIds = Object.keys(first.vaults)
  const started = Date.now()
  let refused = 0
  for (let index = 0; index < 205; index += 1) {
    const next = b64(32)
    const id = randomBytes(16).toString('hex')
    const answer = await post('/auth/replace', token, {
      loginKey,
      newLoginKey: next,
      kdfVersion: first.kdfVersion,
      publicKey: b64(65),
      wrappedPrivateKey: b64(48),
      wrappedAccountSecret: b64(48),
      signingPublicKey: b64(65),
      wrappedSigningKey: b64(48),
      recovery: { recoveryKey: b64(32), wrappedPrivateKey: b64(48), wrappedAccountSecret: b64(48) },
      vaults: Object.fromEntries(vaultIds.map((vaultId) => [vaultId, { sealedName: b64(32), wrappedKey: b64(48) }])),
      replacing: { id, startedAt: Date.now(), wrappedSecret: b64(48), signingPublicKey: b64(65), vaults: Object.fromEntries(vaultIds.map((vaultId) => [vaultId, b64(48)])) },
      announcement: { at: Date.now(), signature: b64(64) }
    })
    if (answer.status !== 200) {
      refused += 1
      continue
    }
    token = answer.json.token as string
    loginKey = next
    await post('/auth/replace/done', token, { id })
  }
  const inbox = (await carl.api.contactInbox()).items
  console.log(
    `      ${205 - refused} replacements by Mallory in ${Date.now() - started} ms (replace and done paced at 1 s each on a real server: about seven minutes), ${refused} refused; Carl's inbox: ${inbox.length} items, ${inbox.filter((item) => item.from === mallory.accountId).length} from Mallory, ${await fromAnna()} from Anna`
  )

  // Carl comes back.
  check(await carl.boot(), 'Carl starts again')
  await carl.contacts?.processInbox()
  await delay(500)
  const annaUnconfirmed = carl.contacts?.unconfirmed(anna.accountId, carl.keysReplacedAt) ?? 'connected'
  console.log(`      Carl marked Anna replaced: ${carl.contacts?.isReplaced(anna.accountId)}; Carl's Contacts says of Anna: ${annaUnconfirmed}`)
  check(
    (await fromAnna()) === 1 || carl.contacts?.isReplaced(anna.accountId) === true,
    "EXPECTED SAFE: another contact's notices cannot push Anna's signed word out of Carl's inbox - Carl marks Anna replaced and stops trusting her old keys (FAILS = finding reproduced)"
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
