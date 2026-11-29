// Audit 3, L8: a backup task's check runs one after another with every other check on the backup server, and restic
// had no time limit: a location that accepts and never answers - here a REST server that takes the connection and
// says nothing - held every later check up until a restart. The check now gives up after its time (`CHECK_TIMEOUT_MS`,
// two minutes; three seconds here), restic killed.
//
//   cd packages/backup
//   MYCEL_RESTIC="$HOME/tools/restic/restic_0.19.1_windows_amd64.exe" npx tsx scripts/audit3/check-never-answers.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Restic } from '../../src/restic.js'

const binary = process.env.MYCEL_RESTIC
const failures: string[] = []
function check(ok: boolean, label: string, detail?: unknown): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${label}`)
  if (!ok) {
    failures.push(label)
    if (detail !== undefined) console.log('      got:', JSON.stringify(detail))
  }
}

if (!binary) {
  console.log('MYCEL_RESTIC is not set: skipped')
} else {
  const scratch = mkdtempSync(join(tmpdir(), 'audit3-check-silent-'))
  const held: Socket[] = []
  const silent = createServer((socket) => {
    held.push(socket)
    socket.on('error', () => undefined)
  })
  await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve))
  const port = (silent.address() as { port: number }).port
  try {
    // 127.0.0.1 is the backup server's own network: allowed here, as `MYCEL_BACKUP_ALLOW_HOSTS` would.
    const restic = new Restic(binary, join(scratch, 'cache'), 'audit3', new Set(['127.0.0.1']))
    const started = Date.now()
    const outcome = await restic.ensureRepo({ repository: `rest:http://127.0.0.1:${port}/repo`, password: 'a password' }, 3_000).then(
      () => 'answered',
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    )
    const took = Date.now() - started
    console.log(`      the check: ${outcome}, after ${took} ms`)
    check(outcome.includes('did not answer') && took < 20_000, 'EXPECTED SAFE: a location that never answers is given up after the time a check may take (FAILS = it waits for good)', outcome)
  } finally {
    for (const socket of held) socket.destroy()
    silent.close()
    rmSync(scratch, { recursive: true, force: true })
  }
}
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
