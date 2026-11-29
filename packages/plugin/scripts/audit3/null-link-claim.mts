// Audit 3, L6 (the other half of audit 2's L2): anyone who writes in a note writes its map of link claims. One `null`
// there - which an honest device never writes - made `LinkClaims.settle` throw on every device that holds the note, and
// no link typed into it was claimed again: its files never went along. Entries that are no claim are passed over now.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit3/null-link-claim.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const { NOTE_LINKS_FIELD } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit3-null-claim-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit3-null-claim-secret-of-32-chars' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const devices: Device[] = []
try {
  const victor = new Device(`vic${run}`, true, { 'Notes/Together.md': 'notes for mallory\n', 'Notes/Other.md': 'other\n' })
  const mallory = new Device(`mal${run}`, true, { 'Own.md': 'own\n' })
  devices.push(victor, mallory)
  check((await victor.boot()) && (await mallory.boot()), 'the owner and a writer start')
  const code = await (mallory.contacts as NonNullable<typeof mallory.contacts>).createCode()
  await victor.contacts?.redeem(code)
  check(await eventually(() => mallory.contacts?.isContact(victor.accountId) === true && victor.contacts?.isContact(mallory.accountId) === true, 15_000), 'they are contacts')
  const docId = victor.index?.docIdForPath('Notes/Together.md') as string
  await victor.sharing?.share(docId, mallory.accountId, 'write', true)
  check(await eventually(() => mallory.vault.text('Shared/Together.md') === 'notes for mallory\n', 15_000), 'the note is shared with the writer')

  // Straight into the document: a claim that is none.
  const theirs = await mallory.store?.handle(docId)
  theirs?.doc.transact(() => theirs.doc.getMap(NOTE_LINKS_FIELD).set('0:0', null), 'attack')
  check(
    await eventually(async () => (await victor.store?.handle(docId))?.doc.getMap(NOTE_LINKS_FIELD).has('0:0') === true, 15_000),
    "the writer's null reaches the owner"
  )

  await victor.vault.userWrite('Notes/Together.md', 'notes for mallory\nsee [[Other]]\n')
  const mine = async (): Promise<boolean> => {
    const claims = (await victor.store?.handle(docId))?.doc.getMap(NOTE_LINKS_FIELD)
    return Array.from(claims?.values() ?? []).some((claim) => claim !== null && typeof claim === 'object' && (claim as { account?: string }).account === victor.accountId)
  }
  await delay(1_000)
  check(await eventually(mine, 15_000), 'EXPECTED SAFE: the link the owner types is claimed all the same (FAILS = claiming stops at the null)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
