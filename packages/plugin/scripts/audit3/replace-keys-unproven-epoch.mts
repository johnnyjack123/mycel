// Audit 3, finding: H4's fix (0.9.33) holds only while an epoch has something its key opens.
// `KeyReplacement.room` drops a frame no key opens as an empty change only when another item of
// the same epoch opens with that key (`proven`); an epoch with nothing else in it stops the
// replacement: "nothing of epoch N opens with its key ... nothing of it was changed". A writer
// learns of every new epoch at once (`rekey`, `caughtUp`) and may push any bytes under the current
// one - the server checks only the epoch's number. Right after the owner rotates the note (a role
// changed, someone revoked, a contact renewed) and before anyone writes in it again, one push of
// random bytes is the only item of the epoch: *Replace all keys* stops at it on every start, and
// with it all sync of the account (main.ts: "nothing syncs until they are") - H4 again.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit3/replace-keys-unproven-epoch.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, Device, eventually, finish, useServer } from '../harness.mjs'

const { docRoom, MUX } = await import('@mycel/shared')
const encoding = await import('lib0/encoding')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit3-replace-unproven-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit3-replace-unproven-secret-32-chars' }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const NEXT = 'an entirely new horse, battery and staple'
const devices: Device[] = []
try {
  const victim = new Device(`vic${run}`, true, { 'Notes/Together.md': 'our notes\n', 'Mine.md': 'mine\n' })
  const writer = new Device(`wri${run}`, true, { 'Own.md': 'own\n' })
  devices.push(victim, writer)
  check((await victim.boot()) && (await writer.boot()), 'the victim and a contact start')
  const code = await (writer.contacts as NonNullable<typeof writer.contacts>).createCode()
  await victim.contacts?.redeem(code)
  check(await eventually(() => writer.contacts?.isContact(victim.accountId) === true && victim.contacts?.isContact(writer.accountId) === true, 15_000), 'they are contacts')
  const docId = victim.index?.docIdForPath('Notes/Together.md') as string
  const room = docRoom(docId)
  await victim.sharing?.share(docId, writer.accountId, 'read', true)
  check(await eventually(() => writer.vault.text('Shared/Together.md') === 'our notes\n', 15_000), 'the victim shares a note with the contact, to read')

  // The owner lets the contact write: the note moves to a new epoch, and nobody has written in it yet.
  await victim.sharing?.setRole(docId, writer.accountId, 'write')
  const epoch = (await victim.api.members(docId)).epoch
  console.log(`      the note's epoch now: ${epoch}`)

  // The writer pushes 64 random bytes under that epoch, first.
  const message = encoding.createEncoder()
  encoding.writeVarUint(message, MUX.push)
  encoding.writeVarString(message, room)
  encoding.writeVarUint(message, 987_654)
  encoding.writeVarUint(message, epoch)
  encoding.writeVarUint8Array(message, crypto.getRandomValues(new Uint8Array(64)))
  const ws = (writer.socket as unknown as { ws: { send(data: Uint8Array): void } }).ws
  ws.send(encoding.toUint8Array(message))
  check(await eventually(async () => (await victim.api.wholeLog(room)).frames.some((frame) => frame.epoch === epoch), 10_000), 'the server stored the bytes as the only frame of the new epoch')

  // Later the victim suspects a theft and replaces every key.
  await victim.shutdown()
  let stopped: string | null = null
  try {
    await victim.replaceKeys(NEXT)
  } catch (error) {
    stopped = error instanceof Error ? error.message : String(error)
  }
  console.log('      the replacement says:', stopped)
  check(stopped === null, 'EXPECTED SAFE: the replacement completes (FAILS = it stops at the frame, as H4 did)')
  let again: string | null = null
  try {
    await victim.boot()
  } catch (error) {
    again = error instanceof Error ? error.message : String(error)
  }
  console.log('      the next start says:', again)
  check(again === null, 'EXPECTED SAFE: the next start syncs again (FAILS = it meets the same frame again, nothing syncs)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
