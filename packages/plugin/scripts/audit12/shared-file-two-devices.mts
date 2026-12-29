// Audit 12: a version someone else put into a shared folder is replaced by an owner's version that never saw it, when
// the owner has two devices.
//
// The base of a shared folder's file - what vault and folder last agreed on - belongs to the vault, not to a device: it
// lies in the vault's index, in a map of its own beside the entry (`folderBases`). One device of the owner takes the
// other person's new version S: it writes the entry (S) and the base (S). The owner's other device saves the same file
// at that moment and writes the entry (H, made from the version before). A `Y.Map` keeps one of the two entries, by
// client - H, in half of all pairs of devices -, and both devices keep the base S beside it. That reads as "S was agreed
// on, and changed here to H" (`versionStep`: `publish`, `prev` = S): H goes into the folder as made from S, and the
// other person's device, which has S unchanged, takes it. Nobody merged the two, and nobody was asked.
//
// The people save at the same moment, a little earlier or later each time; nothing else is arranged but which device's
// write the index keeps, and that the owner's second device is some way from the server.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit12/shared-file-two-devices.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { canvasCard, canvasCards, canvasFile, check, delay, Device, eventually, failures, slowed, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit12-two-devices-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit12-two-devices-secret-of-32-chars' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const STEPS = Number(process.env.STEPS ?? 16)
const STEP_MS = Number(process.env.STEP_MS ?? 40)
const LATENCY = Number(process.env.LATENCY ?? 60)
const base = [canvasCard('n0', 'Ideas', 0)]
const files: Record<string, string | Uint8Array> = { 'X/Plan.md': 'plan\n' }
for (let n = 0; n < STEPS; n += 1) {
  files[`X/board ${n}.canvas`] = canvasFile(base)
  files[`X/photo ${n}.bin`] = new Uint8Array(400).fill(n)
}

const run = Date.now().toString(36)
const O1 = new Device(`olga${run}`, true, files as never)
const O2 = new Device(`olga${run}`, false)
const P = new Device(`pia${run}`, true)
const devices = [O1, O2, P]
const all = (device: Device, start: string): string[] => device.vault.attachmentPaths().filter((path) => path.slice(path.lastIndexOf('/') + 1).startsWith(start))
const same = (a: Uint8Array | undefined, b: Uint8Array | undefined): boolean => a !== undefined && b !== undefined && Buffer.from(a).equals(Buffer.from(b))

try {
  for (const device of devices) check(await device.boot(), 'a device starts')
  const code = await O1.contacts!.createCode()
  await P.contacts!.redeem(code)
  await eventually(() => O1.contacts?.name(P.accountId) !== undefined && P.contacts?.name(O1.accountId) !== undefined)
  await delay(500)
  await O1.folders!.share('X', P.accountId, 'write', false, undefined, true)
  const last = `photo ${STEPS - 1}.bin`
  check(await eventually(() => P.vault.bytes(`Shared/X/${last}`) !== undefined && O2.vault.bytes(`X/${last}`) !== undefined, 30_000), 'the folder is on all three devices')
  await delay(2_000)

  // Of two writes at the same moment a `Y.Map` keeps the one with the higher client id: random, so here the second device's.
  const docOf = (device: Device): { clientID: number } => (device.attachmentIndex as unknown as { doc: { clientID: number } }).doc
  if (docOf(O1).clientID > docOf(O2).clientID) {
    const high = docOf(O1).clientID
    docOf(O1).clientID = docOf(O2).clientID
    docOf(O2).clientID = high
  }
  const ws = (O2.socket as unknown as { ws: { send(data: Uint8Array): void } }).ws
  const send = ws.send.bind(ws)
  ws.send = (data: Uint8Array) => void setTimeout(() => send(data), LATENCY)
  for (const call of ['putBlobChunk', 'blobChunk', 'attachBlobs']) slowed(O2.api, call as never, LATENCY)

  const lost: string[] = []
  for (let n = 0; n < STEPS; n += 1) {
    const wait = n * STEP_MS
    const board = `board ${n}.canvas`
    const photo = `photo ${n}.bin`
    const theirs = new Uint8Array(400).fill(100 + n)
    const mine = new Uint8Array(400).fill(200 - n)
    const now = { mtime: Date.now() }
    // Pia saves; the owner's second device `wait` later.
    await P.vault.modifyBinary(P.vault.file(`Shared/X/${board}`), canvasFile([...base, canvasCard('pia', 'Pia adds', 900)]).buffer as never, now)
    await P.vault.modifyBinary(P.vault.file(`Shared/X/${photo}`), theirs.buffer as never, now)
    await delay(wait)
    if (!canvasCards(O2.vault.bytes(`X/${board}`)).some((card) => card.id === 'pia')) {
      await O2.vault.modifyBinary(O2.vault.file(`X/${board}`), canvasFile([...canvasCards(O2.vault.bytes(`X/${board}`)), canvasCard('olga', 'Olga adds', 1200)]).buffer as never, { mtime: Date.now() })
    }
    const sawTheirs = same(O2.vault.bytes(`X/${photo}`), theirs)
    if (!sawTheirs) await O2.vault.modifyBinary(O2.vault.file(`X/${photo}`), mine.buffer as never, { mtime: Date.now() })
    await delay(3_500)
    const cards = (id: string): boolean => devices.some((device) => all(device, `board ${n}`).some((path) => canvasCards(device.vault.bytes(path)).some((card) => card.id === id)))
    const kept = devices.some((device) => all(device, `photo ${n}`).some((path) => same(device.vault.bytes(path), theirs)))
    const gone = [...(cards('pia') ? [] : ["Pia's card"]), ...(kept ? [] : ["Pia's photo"])]
    if (gone.length > 0) lost.push(`${wait} ms apart: ${gone.join(' and ')}`)
    console.log(`      ${wait} ms apart: ${gone.length === 0 ? 'both sides kept' : `GONE on every device: ${gone.join(' and ')}`}`)
  }
  check(lost.length === 0, `EXPECTED SAFE: saved within the same moment by the owner's second device and by someone else, nothing is gone`, lost)
} catch (error) {
  check(false, 'the script ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
