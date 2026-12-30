// Every attack of one audit or several (docs/AUDIT<N>.md): each script prints FAIL while its attack works and exits
// non-zero then. One at a time unless MYCEL_AT_ONCE says more: the development machine is short of memory, and several
// scripts start servers of their own. Most of their time is waiting, so CI runs four at once.
//
//   npm run test:audit2                                node scripts/test-audit.mjs 2
//   MYCEL_AT_ONCE=4 node scripts/test-audit.mjs 2 8 9  the attacks of three audits, four at once
//   (scripts that need restic read MYCEL_RESTIC; without it, they are skipped)
import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const audits = process.argv.slice(2)
const atOnce = Number(process.env.MYCEL_AT_ONCE ?? 1)
if (audits.length === 0 || audits.some((audit) => !/^\d+$/.test(audit)) || !Number.isInteger(atOnce) || atOnce < 1) {
  console.log('usage: [MYCEL_AT_ONCE=<how many at once>] node scripts/test-audit.mjs <number of the audit>…')
  process.exit(2)
}
// Scripts that cannot skip themselves without restic.
const NEEDS_RESTIC = new Set(['restic-snapshot-id-injection.mts'])

const root = join(import.meta.dirname, '..')
const runs = []
for (const audit of audits) {
  const before = runs.length
  for (const pkg of ['server', 'backup', 'plugin']) {
    const dir = join(root, 'packages', pkg, 'scripts', `audit${audit}`)
    if (!existsSync(dir)) continue
    for (const name of readdirSync(dir).filter((file) => file.endsWith('.mts')).sort()) {
      if (NEEDS_RESTIC.has(name) && !process.env.MYCEL_RESTIC) {
        console.log(`skipped ${pkg}/audit${audit}/${name}: MYCEL_RESTIC is not set`)
        continue
      }
      runs.push({ pkg, script: `scripts/audit${audit}/${name}`, label: `${pkg}/audit${audit}/${name}` })
    }
  }
  if (runs.length === before) {
    console.log(`no scripts of audit ${audit} found`)
    process.exit(1)
  }
}

/** Runs one script to its end. Several at once would mix their lines, so each is then printed whole when it is done. */
function run({ pkg, script, label }) {
  const args = pkg === 'plugin' ? ['tsx', '--tsconfig', 'scripts/tsconfig.json', script] : ['tsx', script]
  const started = Date.now()
  const alone = atOnce === 1
  if (alone) console.log(`\n=== ${label}`)
  return new Promise((resolve) => {
    const child = spawn('npx', args, {
      cwd: join(root, 'packages', pkg),
      stdio: alone ? 'inherit' : ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32'
    })
    const output = []
    child.stdout?.on('data', (chunk) => output.push(chunk))
    child.stderr?.on('data', (chunk) => output.push(chunk))
    child.on('error', (error) => output.push(Buffer.from(String(error))))
    // Also after an error; a script that never started counts as failed.
    child.on('close', (code) => {
      if (!alone) console.log(`\n=== ${label}\n${Buffer.concat(output).toString('utf8').trimEnd()}`)
      console.log(`${label}: ${code === 0 ? 'refused' : 'FAILED'} (${Math.round((Date.now() - started) / 1000)} s)`)
      resolve(code === 0)
    })
  })
}

const failed = []
let next = 0
async function worker() {
  while (next < runs.length) {
    const each = runs[next++]
    if (!(await run(each))) failed.push(each.label)
  }
}
await Promise.all(Array.from({ length: Math.min(atOnce, runs.length) }, worker))

const which = audits.length === 1 ? `audit ${audits[0]}` : `audits ${audits.join(', ')}`
console.log(failed.length === 0 ? `\nevery attack of ${which} was refused (${runs.length})` : `\n${failed.length} attack(s) work again: ${failed.join(', ')}`)
process.exitCode = failed.length === 0 ? 0 : 1
