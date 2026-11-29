// Audit 3, finding: the 0.9.34 hold for "more unreadable" (`moreUnreadable`, audit 2 M6) compares
// each run with the run before, and every run that is not held moves the count it compares with
// (`state.incomplete = incomplete` in `runBackup`). A sync server that makes nine more notes
// unreadable per run - a snapshot that covers the cached last frame but opens with no key, a blob
// withheld - is never held: after a hundred runs 900 notes are empty or missing in every new
// backup, while the retention forgets the good ones. The shrink guard learned this lesson in 0.9.13
// (`guardReference`: the most of the week, "measured by the last, a loss split over two runs went
// through"); the unreadable count did not.
//
// The decision is `decideRetention` (run.ts, 0.9.35), which `runBackup` calls: this script runs it over a series of
// runs, a vault of 1000 notes and the default guard and floor.
//
//   cd packages/backup && npx tsx scripts/audit3/unreadable-ratchet.mts
import { decideRetention, type RetentionState } from '../../src/run.js'

const failures: string[] = []
function check(ok: boolean, label: string, detail?: unknown): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${label}`)
  if (!ok) {
    failures.push(label)
    if (detail !== undefined) console.log('      got:', JSON.stringify(detail))
  }
}

const guard = 50
const floor = 10
const notes = 1000
const state: RetentionState = { followed: [] }
let held = 0
let unreadable = 0
for (let run = 0; run < 100; run += 1) {
  const at = run * 60 * 60 * 1000
  // The first run after updating counts what was unreadable all along (none); then nine more each hour.
  unreadable = run === 0 ? 0 : unreadable + 9
  decideRetention(state, { at, live: { notes, files: 0 }, incomplete: unreadable, diverged: 0, guard, floor, acceptShrink: false })
  if (state.retentionHeld) held += 1
  state.followed?.push({ at, notes, files: 0 })
}
console.log(`      after 100 hourly runs: ${unreadable} of ${notes} notes unreadable in the newest backup; runs that held the retention: ${held}`)
check(held > 0, 'EXPECTED SAFE: the retention is held long before 900 notes are unreadable (FAILS = never held; the good backups go)')
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
