// Audit 3, finding: L1's fix (0.9.33, `StateStore.seenDeleted`) counts the retention from the
// later of a delete's time and the moment this device first saw it - both by this device's clock.
// It holds for a deleting device whose clock is behind. It does not hold for a purging device whose
// clock moves ahead after it saw the delete (a clock set by hand, a VM resumed, a phone's clock
// fixed the wrong way): its next trash pass takes every note deleted within the last weeks for
// expired and asks the server to delete its room and whole history - out of every trash, on every
// device. The server takes the purge on the device's word.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit3/clock-ahead-purge.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const { docRoom } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit3-clock-ahead-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit3-clock-ahead-secret-of-32-chars!!' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const DAY = 24 * 60 * 60 * 1000
const name = `ca${Date.now().toString(36)}`
const devices: Device[] = []
try {
  const desk = new Device(name, true, { 'Thesis.md': 'chapter one\n', 'Other.md': 'other\n' })
  devices.push(desk)
  check(await desk.boot(), 'the desktop starts')
  const laptop = new Device(name, false)
  devices.push(laptop)
  check(await laptop.boot(), 'the laptop starts')
  check(await eventually(() => laptop.vault.text('Thesis.md') === 'chapter one\n'), 'it has the note')
  const docId = desk.index?.docIdForPath('Thesis.md') as string

  // Deleted on the desktop a moment ago, both clocks right; the laptop sees it.
  await desk.vault.trash(desk.vault.file('Thesis.md'))
  check(await eventually(() => laptop.index?.entry(docId)?.deletedAt !== undefined && laptop.vault.text('Thesis.md') === undefined), 'the delete reaches the laptop')
  check(laptop.trash?.list().some((item) => item.id === docId) === true, 'and it is in the trash, to restore for 30 days')

  // The laptop's clock then runs 45 days ahead, and its trash pass comes. The server here runs in this process, on the
  // same clock: the laptop is answered with the time a server of its own would have, which its health names (0.9.35).
  const realNow = Date.now
  const api = laptop.api as unknown as { serverNow(): Promise<number | null> }
  const named = await api.serverNow()
  check(typeof named === 'number' && Math.abs(named - realNow()) < 60_000, "the server's health names its time", named)
  const asked = api.serverNow.bind(api)
  api.serverNow = async () => ((await asked()) === null ? null : realNow())
  Date.now = () => realNow() + 45 * DAY
  try {
    await laptop.sync?.compact()
    await delay(500)
  } finally {
    Date.now = realNow
  }
  const still = await desk.api.wholeLog(docRoom(docId)).then(() => true, () => false)
  check(still, "EXPECTED SAFE: a note deleted a moment ago keeps its room and history on the server (FAILS = purged by the laptop's clock)")
  check(desk.trash?.list().some((item) => item.id === docId) === true, 'EXPECTED SAFE: and stays in the trash of the desktop (FAILS = gone from every trash)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
