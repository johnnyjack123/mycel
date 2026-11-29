// Audit 3, finding: the L10 fix (0.9.33, `portablePathProblem` in `shared/src/paths.ts`) refuses
// every name that *begins* with a Windows device name. The pattern is
// `/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(..*)?$/i`: the unescaped `.` after the group matches any
// character, so not only `CON.png` but `Contacts.md`, `Concepts/`, `Console.md`, `Contract.pdf`,
// `Content/`, `Config.md`, `Nullstellen.md`, `Auxiliary.md`, `com1x` are "a name Windows keeps for a
// device". `Folders.reconcile` and `FolderFiles.reconcileOne` skip every such entry of a shared
// folder's document, on every device: members never receive those notes and files (or anything
// below such a subfolder), and nobody follows their renames or deletes - silently, a log line.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit3/device-name-regex.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, Device, eventually, finish, useServer } from '../harness.mjs'

const { portablePathProblem } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

for (const name of ['Contacts.md', 'Concepts/Idea.md', 'Console.md', 'Contract.pdf', 'Nullstellen.md', 'Auxiliary.md']) {
  console.log(`      portablePathProblem(${JSON.stringify(name)}): ${portablePathProblem(name)}`)
}
check(portablePathProblem('Contacts.md') === null, 'EXPECTED SAFE: "Contacts.md" is a name Windows holds (FAILS = refused as a device name)')

const root = mkdtempSync(join(tmpdir(), 'audit3-device-names-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit3-device-names-secret-of-32-chars' }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const devices: Device[] = []
try {
  const owner = new Device(`own${run}`, true, {
    'Work/Plan.md': 'plan\n',
    'Work/Contacts.md': 'everyone on the project\n',
    'Work/Concepts/Idea.md': 'an idea\n'
  })
  const member = new Device(`mem${run}`, true, { 'Mine.md': 'mine\n' })
  devices.push(owner, member)
  check((await owner.boot()) && (await member.boot()), 'the owner and a member start')
  const code = await (owner.contacts as NonNullable<typeof owner.contacts>).createCode()
  await member.contacts?.redeem(code)
  check(await eventually(() => owner.contacts?.isContact(member.accountId) === true && member.contacts?.isContact(owner.accountId) === true, 15_000), 'they are contacts')
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null), "the owner's notes are on the server")

  await owner.folders?.share('Work', member.accountId, 'write', true)
  check(await eventually(() => member.vault.text('Shared/Work/Plan.md') === 'plan\n', 15_000), 'the member receives the shared folder', member.vault.paths())
  await eventually(() => member.vault.text('Shared/Work/Contacts.md') !== undefined && member.vault.text('Shared/Work/Concepts/Idea.md') !== undefined, 6_000)
  console.log('      the member has:', member.vault.paths().join(', '))
  check(member.vault.text('Shared/Work/Contacts.md') === 'everyone on the project\n', 'EXPECTED SAFE: the member receives Work/Contacts.md (FAILS = left out as a device name)')
  check(member.vault.text('Shared/Work/Concepts/Idea.md') === 'an idea\n', 'EXPECTED SAFE: the member receives Work/Concepts/Idea.md (FAILS = left out as a device name)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
