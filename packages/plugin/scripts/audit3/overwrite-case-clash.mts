// Audit 3, L4: a device leaves a note on the server when a file here has its name but for the case (0.9.34) - one file
// on Windows, macOS and most phones. "Overwrite the server with this vault" counted such a note as only the server's
// and deleted it for everyone. It is left on the server now, named apart in the joining window (`clashing`).
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit3/overwrite-case-clash.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit3-overwrite-case-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit3-overwrite-case-secret-of-32-chars' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const name = `oc${Date.now().toString(36)}`
const devices: Device[] = []
try {
  // A Linux desktop holds both; the fake vault, like Linux, keeps them apart.
  const linux = new Device(name, true, { 'Plan.md': 'the plan\n', 'plan.md': 'a different plan\n' })
  devices.push(linux)
  check(await linux.boot(), 'the desktop with Plan.md and plan.md starts')
  check(await eventually(async () => (await linux.sync?.notYetSent(1_000)) === null), 'and both went up')

  // A phone with a Plan.md of its own meets the vault and overwrites the server with what it has.
  const phone = new Device(name, false, { 'Plan.md': 'the plan\nas the phone has it\n' })
  devices.push(phone)
  phone.joinAnswer = 'here'
  check(await phone.boot(), 'the phone joins, overwriting the server')
  const plan = phone.joinPlans.at(-1)
  console.log('      plan:', JSON.stringify({ onlyThere: plan?.notes.onlyThere, clashing: plan?.clashing }))
  check(
    plan !== undefined && !plan.notes.onlyThere.includes('plan.md') && plan.clashing.includes('plan.md'),
    'EXPECTED SAFE: the comparison names plan.md as left on the server for its name, not as only the server has',
    plan
  )
  const result = phone.joinResults.at(-1)
  check(result?.ok === true && result.trashed === 0, 'EXPECTED SAFE: overwriting deletes nothing the phone only left on the server', result)
  await delay(3_000)
  const kept = await eventually(() => linux.vault.text('plan.md') === 'a different plan\n', 5_000)
  check(kept, 'EXPECTED SAFE: the desktop keeps plan.md (FAILS = deleted everywhere by the phone that could not hold it)', linux.vault.paths())
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
