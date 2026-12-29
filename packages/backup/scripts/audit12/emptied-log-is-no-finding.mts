// Audit 12: a room whose log came out empty or is gone passes the check of the sync server's data.
//
// `checkServerState` holds the retention of the whole server's backup when something of the data is damaged. A log cut
// to nothing - what a file system repaired after a power cut leaves of a file - or missing altogether is no finding of
// it, though the room's metadata names no snapshot that would hold what the log did: the run says "0 damaged", and the
// backups that still hold the notes go by their policy.
//
//   cd packages/backup && npx tsx scripts/audit12/emptied-log-is-no-finding.mts
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openFolder } from '@mycel/shared/files'
import { checkServerState } from '../../src/serverState.js'

const root = mkdtempSync(join(tmpdir(), 'audit12-log-'))
openFolder(root, 'read-only')
const id = (letter: string): string => letter.repeat(32)
const frame = (seq: number): Buffer => {
  const content = Buffer.alloc(100, seq)
  const head = Buffer.alloc(24)
  head.writeBigUInt64BE(BigInt(seq), 0)
  head.writeUInt32BE(1, 16)
  head.writeUInt32BE(content.length, 20)
  return Buffer.concat([head, content])
}
function room(letter: string, log: Buffer | null): string {
  const dir = `users/${id('a')}/${id('b')}/notes/${id(letter)}`
  mkdirSync(join(root, dir), { recursive: true })
  // As the server writes it for a note with frames and no snapshot: `oldestFrameTs` says that there are some.
  writeFileSync(join(root, dir, 'meta.json'), JSON.stringify({ room: `doc:${id(letter)}`, owner: id('a'), vaultId: id('b'), epoch: 1, createdAt: 1, members: {}, snapshots: [], compactedUpTo: 0, oldestFrameTs: 1 }))
  if (log) writeFileSync(join(root, dir, 'log.bin'), log)
  return dir
}

for (const name of ['accounts.json', 'server.json']) writeFileSync(join(root, name), '{}')

const failed: string[] = []
const check = (ok: boolean, what: string, got?: unknown): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}${ok ? '' : `\n      got: ${JSON.stringify(got)}`}`)
  if (!ok) failed.push(what)
}
try {
  const whole = Buffer.concat([1, 2, 3].map(frame))
  room('1', whole)
  check((await checkServerState(root)).findings.length === 0, 'a whole log is no finding')
  const torn = room('2', Buffer.concat([whole.subarray(0, 124), Buffer.alloc(200)]))
  check((await checkServerState(root)).findings.some((found) => found.path.startsWith(torn)), 'a log with zeros in its middle is one')
  for (const [letter, log, how] of [
    ['3', Buffer.alloc(0), 'a log cut to nothing'],
    ['4', null, 'a log that is gone']
  ] as const) {
    const dir = room(letter, log)
    const { findings } = await checkServerState(root)
    check(findings.some((found) => found.path.startsWith(dir)), `EXPECTED SAFE: ${how} is a finding, where the room's metadata names nothing else that holds its frames`, findings.map((found) => found.path))
  }
} finally {
  rmSync(root, { recursive: true, force: true })
}
console.log(failed.length === 0 ? '\nALL PASS' : `\n${failed.length} FAILED: ${failed.join(', ')}`)
process.exitCode = failed.length === 0 ? 0 : 1
