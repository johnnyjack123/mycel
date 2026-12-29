// Audit 12: a note whose rename a device cannot follow is no longer synced there, and nothing says so.
//
// Since 1.1.12 a file at a place the index no longer has a note at is left alone while this device last knew one there
// that another device moved (`DocStore.movedOn`): its rename is taken to be on its way. Where it cannot be carried out
// - `What now?.md`, made on a Mac or an iPad, is no name Windows or Android can write -, it stays on its way for good:
// what is written into the note on this device is never sent, and nothing comes in, after a restart either. Before, the
// file was taken for a note of its own: a second note, but one that synced.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit12/rename-not-followed.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit12-rename-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit12-rename-secret-of-32-characters' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const mac = new Device(`rename${run}`, true, { 'What now.md': 'the plan\n' })
const windows = new Device(`rename${run}`, false)
const { rename, create } = windows.vault
windows.vault.rename = (async (file, path) => {
  if (path.includes('?')) throw new Error(`EINVAL: invalid argument, rename '${file.path}' -> '${path}'`)
  return rename.call(windows.vault, file, path)
}) as typeof rename
windows.vault.create = (async (path, ...rest) => {
  if (path.includes('?')) throw new Error(`EINVAL: invalid argument, open '${path}'`)
  return create.call(windows.vault, path, ...rest)
}) as typeof create
const text = (device: Device, path: string): string => {
  try {
    return device.vault.text(path) ?? ''
  } catch {
    return ''
  }
}
const everything = (device: Device): string => device.vault.getMarkdownFiles().map((file) => `${file.path}: ${JSON.stringify(text(device, file.path))}`).join(' | ')

try {
  check(await mac.boot(), 'the Mac starts')
  check(await windows.boot(), 'the Windows computer starts')
  check(await eventually(() => text(windows, 'What now.md') === 'the plan\n'), 'the note is on both')
  await mac.vault.rename(mac.vault.file('What now.md'), 'What now?.md')
  await delay(1_500)
  console.log(`      Windows: ${everything(windows)}`)
  await windows.vault.modify(windows.vault.file('What now.md'), 'the plan\nwritten on Windows\n')
  const arrived = (): boolean => mac.vault.getMarkdownFiles().some((file) => text(mac, file.path).includes('written on Windows'))
  check(await eventually(arrived, 5_000), 'EXPECTED SAFE: what is written on the Windows computer reaches the Mac, in this note or another')
  console.log(`      the note there: ${windows.store?.noteState(windows.vault.file('What now.md') as never) ?? '?'}`)
  await windows.shutdown()
  check(await windows.boot(), 'the Windows computer starts again')
  check(await eventually(arrived, 5_000), 'EXPECTED SAFE: or once the Windows computer starts again')
  console.log(`      Mac: ${everything(mac)}\n      Windows: ${everything(windows)}`)
} catch (error) {
  check(false, 'the script ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of [mac, windows]) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
