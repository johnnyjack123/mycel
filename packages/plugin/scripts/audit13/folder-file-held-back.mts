// Audit 13: a file of a shared folder, changed on one device of its owner after someone else changed and deleted it, is
// held back from the folder for good, without a word.
//
// 1.1.13 publishes nothing into a shared folder for an entry that never saw the version the vault's base names
// (`AttachmentIndex.unseen`, in `FolderFiles.publishNow`), so that the next pass takes it for a conflict. A file the
// folder's list has as deleted meets no such pass: `reconcileOne` takes "changed here since the delete" to `publish`,
// which refuses, and nothing changes on any later pass - the entry never comes to have seen that version. The file goes
// on syncing between the owner's devices, says nothing, and nobody else in the folder ever gets it or a later edit.
//
// It takes an owner's device whose connection has gone quiet (a laptop woken, a network changed: up to 10 s, 25 on a
// phone, while its requests go through). Meanwhile the other person saves the file and deletes it, and the owner saves it
// there after that, its request to the folder still under way when the connection is back. And of the two entries the
// index keeps that device's, as in every second pair. All four are arranged here. 1.1.12 brought the file back for
// everyone.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit13/folder-file-held-back.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, slowed, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit13-held-back-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit13-held-back-secret-of-32-characters' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const fill = (n: number): Uint8Array => new Uint8Array(300).fill(n)
const what = (device: Device): string => device.vault.attachmentPaths().sort().map((path) => `${path}=${device.vault.bytes(path)?.[0]}`).join(' | ') || '(no file)'
const save = (device: Device, path: string, n: number): Promise<void> => device.vault.modifyBinary(device.vault.file(path), fill(n).buffer as never, { mtime: Date.now() })
const O1 = new Device(`olga${run}`, true, { 'X/Plan.md': 'plan\n', 'X/photo.bin': fill(1) } as never)
const O2 = new Device(`olga${run}`, false)
const P = new Device(`pia${run}`, true)
const devices = [O1, O2, P]
const show = (when: string): void => console.log(`      ${when}: Olga 1 ${what(O1)}; Olga 2 ${what(O2)}; Pia ${what(P)}`)

try {
  for (const device of devices) check(await device.boot(), 'a device starts')
  const code = await O1.contacts!.createCode()
  await P.contacts!.redeem(code)
  await eventually(() => O1.contacts?.name(P.accountId) !== undefined && P.contacts?.name(O1.accountId) !== undefined)
  await delay(500)
  await O1.folders!.share('X', P.accountId, 'write', false, undefined, true)
  check(await eventually(() => P.vault.bytes('Shared/X/photo.bin') !== undefined && O2.vault.bytes('X/photo.bin') !== undefined, 30_000), 'the folder is on all three devices')
  await delay(2_000)
  // Of two writes made apart a `Y.Map` keeps the one with the higher client id: random, so here the second device's.
  const docOf = (device: Device): { clientID: number } => (device.attachmentIndex as unknown as { doc: { clientID: number } }).doc
  if (docOf(O1).clientID > docOf(O2).clientID) {
    const high = docOf(O1).clientID
    docOf(O1).clientID = docOf(O2).clientID
    docOf(O2).clientID = high
  }
  // The second device's connection goes quiet: nothing in, nothing out, until it notices and connects again.
  const ws = (O2.socket as unknown as { ws: { send(data: Uint8Array): void; onmessage: unknown } }).ws
  ws.send = () => undefined
  ws.onmessage = () => undefined
  await save(P, 'Shared/X/photo.bin', 50)
  check(await eventually(() => O1.vault.bytes('X/photo.bin')?.[0] === 50, 4_000), "Pia's version reached the owner's first device")
  await P.fileManager.trashFile(P.vault.file('Shared/X/photo.bin'))
  check(await eventually(() => O1.vault.bytes('X/photo.bin') === undefined, 6_000), "Pia's delete reached it too")
  // Its request to put the version into the folder is still under way when the connection is back.
  const quick = slowed(O2.api, 'attachBlobs', 12_000)
  await save(O2, 'X/photo.bin', 200)
  await delay(20_000)
  quick()
  show('connected again')
  const reached = (n: number): boolean => P.vault.attachmentPaths().some((path) => P.vault.bytes(path)?.[0] === n)
  check(reached(200), 'EXPECTED SAFE: the file changed after its delete is back for everyone in the folder', what(P))
  if (O2.vault.bytes('X/photo.bin')) await save(O2, 'X/photo.bin', 201)
  await delay(4_000)
  for (const device of devices) await device.shutdown()
  for (const device of devices) await device.boot()
  await delay(6_000)
  show('changed once more, and every device restarted')
  const entry = O2.attachmentIndex!.live()[0]?.entry
  check(reached(201) || !entry?.folder, "EXPECTED SAFE: a later edit reaches them, or the file is no longer the folder's", { pia: what(P), link: entry?.folder !== undefined, state: O2.vault.bytes('X/photo.bin') ? O2.attachments!.fileState(O2.vault.file('X/photo.bin')) : null })
} catch (error) {
  check(false, 'the script ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
