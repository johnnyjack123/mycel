// Audit 3, L7: "others may have written" (audit 2, H2) asked only this account's record of roles - the `written:` mark
// set since 0.9.33 and the roles now. A writer through a folder the note has left, or one removed before 0.9.33 kept
// that mark, went uncounted: sharing the note again claimed their links as this account's and approved the files they
// name. Now every frame of someone else's found in one of this account's rooms, signed and taken, marks it written.
//
// Here the record is taken away after sharing - as a device of 0.9.32 left it once the writer was removed -, and the
// writer's next frame must mark the note all the same.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit3/others-wrote-unrecorded.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, Device, eventually, finish, useServer } from '../harness.mjs'

const { docRoom } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit3-others-wrote-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit3-others-wrote-secret-of-32-chars' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const devices: Device[] = []
try {
  const victor = new Device(`vic${run}`, true, { 'Notes/Together.md': 'notes\n' })
  const mallory = new Device(`mal${run}`, true, { 'Own.md': 'own\n' })
  devices.push(victor, mallory)
  check((await victor.boot()) && (await mallory.boot()), 'the owner and a writer start')
  const code = await (mallory.contacts as NonNullable<typeof mallory.contacts>).createCode()
  await victor.contacts?.redeem(code)
  check(await eventually(() => mallory.contacts?.isContact(victor.accountId) === true && victor.contacts?.isContact(mallory.accountId) === true, 15_000), 'they are contacts')
  const docId = victor.index?.docIdForPath('Notes/Together.md') as string
  const room = docRoom(docId)
  await victor.sharing?.share(docId, mallory.accountId, 'write', true)
  check(await eventually(() => mallory.vault.text('Shared/Together.md') === 'notes\n', 15_000), 'the note is shared with the writer')

  // The record as a device before 0.9.33 left it: no role written down any more, no mark.
  const settings = victor.settings as unknown as { map: { delete(key: string): void }; doc: { transact(fn: () => void, origin: string): void } }
  settings.doc.transact(() => {
    settings.map.delete(`written:${room}`)
    settings.map.delete(`role:${room}|${mallory.accountId}`)
  }, 'local')
  check(victor.settings?.othersMayHaveWritten(room) === false, 'the record knows of no writer')

  await mallory.vault.userWrite('Shared/Together.md', 'notes\n![[passport.pdf]]\n')
  check(await eventually(async () => (await victor.store?.handle(docId))?.text().includes('passport.pdf') === true, 15_000), "the writer's change reaches the owner")
  check(
    await eventually(() => victor.settings?.othersMayHaveWritten(room) === true, 10_000),
    "EXPECTED SAFE: the writer's frame marks the note written (FAILS = sharing it again would take their link for the owner's)"
  )
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
