// Every attack of one audit (docs/AUDIT<N>.md), one after another: each script prints FAIL
// while its attack works and exits non-zero then. One at a time - the development machine is
// short of memory, and several scripts start servers of their own.
//
//   npm run test:audit2      node scripts/test-audit.mjs 2
//   npm run test:audit3      node scripts/test-audit.mjs 3
//   (scripts that need restic read MYCEL_RESTIC; without it, they are skipped)
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const audit = process.argv[2]
if (!audit || !/^\d+$/.test(audit)) {
  console.log('usage: node scripts/test-audit.mjs <number of the audit>')
  process.exit(2)
}
const ORDINALS = { 2: 'second', 3: 'third', 4: 'fourth', 5: 'fifth', 6: 'sixth', 7: 'seventh', 8: 'eighth', 9: 'ninth' }
const which = ORDINALS[audit] ?? `${audit}th`
// Scripts that cannot skip themselves without restic.
const NEEDS_RESTIC = new Set(['restic-snapshot-id-injection.mts'])

const root = join(import.meta.dirname, '..')
const runs = []
for (const pkg of ['server', 'backup', 'plugin']) {
  const dir = join(root, 'packages', pkg, 'scripts', `audit${audit}`)
  if (!existsSync(dir)) continue
  for (const name of readdirSync(dir).filter((file) => file.endsWith('.mts')).sort()) {
    if (NEEDS_RESTIC.has(name) && !process.env.MYCEL_RESTIC) {
      console.log(`skipped ${pkg}/${name}: MYCEL_RESTIC is not set`)
      continue
    }
    runs.push({ pkg, name })
  }
}
if (runs.length === 0) {
  console.log(`no scripts of audit ${audit} found`)
  process.exit(1)
}

const failed = []
for (const { pkg, name } of runs) {
  const script = `scripts/audit${audit}/${name}`
  const args = pkg === 'plugin' ? ['tsx', '--tsconfig', 'scripts/tsconfig.json', script] : ['tsx', script]
  console.log(`\n=== ${pkg}/${name}`)
  const result = spawnSync('npx', args, { cwd: join(root, 'packages', pkg), stdio: 'inherit', shell: process.platform === 'win32' })
  if (result.status !== 0) failed.push(`${pkg}/${name}`)
}
console.log(failed.length === 0 ? `\nevery attack of the ${which} audit was refused (${runs.length})` : `\n${failed.length} attack(s) work again: ${failed.join(', ')}`)
process.exit(failed.length === 0 ? 0 : 1)
