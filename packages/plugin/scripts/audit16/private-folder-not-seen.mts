// Audit 16: the notes of a shared folder put into a private one, and the empty folder deleted at once, can still read as the
// shared folder moving there - 1.1.16 stopped it (`Folders.othersIn`) only for private notes it saw being made.
//
// `othersIn` leaves out every note a scan found (`Folders.found`): "no sign that the folder they lie in was there before".
// Found by a scan is every note of a vault in the session that first connected it, and every note another program wrote while
// Obsidian was closed. Kept until the plugin stops, which on a computer can be weeks.
//
//  1. for comparison: the private folder's note made in Obsidian, as `test:folders` has it;
//  2. the private folder was in the vault when it was first connected;
//  3. its note was written while Obsidian was closed, by another program.
//
// Two seconds on a device lie between the last note moved and the folder deleted (`FOLDER_SETTLE_MS`), 0.3 here; a plugin that
// removes empty folders needs no more.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit16/private-folder-not-seen.mts [1-3]
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit16-found-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit16-found-secret-of-32-characters--' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const files = (device: Device): string[] => [...device.vault.getMarkdownFiles().map((file) => file.path), ...device.vault.attachmentPaths()].sort()
const place = (device: Device): string =>
  device
    .index!.liveFolders()
    .map(({ folder }) => folder.path)
    .join(', ')

const only = process.argv[2]
let count = 0

async function round(name: string, bill: 'made' | 'there' | 'closed'): Promise<void> {
  count += 1
  if (only && only !== String(count)) return
  console.log(`\n--- ${count}: ${name}`)
  const olga = new Device(`olga${count}${run}`, true, {
    'Choir/Alto.md': 'alto\n',
    'Choir/Bass.md': 'bass\n',
    ...(bill === 'there' ? { 'Papers/Bill.md': 'a bill\n' } : {})
  } as never)
  const pia = new Device(`pia${count}${run}`, true)
  const devices = [olga, pia]
  for (const device of devices) device.vault.androidFaults(null)
  try {
    for (const device of devices) check(await device.boot(), 'a device starts')
    if (bill === 'made') await olga.vault.userCreate('Papers/Bill.md', 'a bill\n')
    if (bill === 'closed') {
      await olga.shutdown()
      await olga.vault.userCreate('Papers/Bill.md', 'a bill\n')
      check(await olga.boot(), 'a device starts')
    }
    await pia.contacts!.redeem(await olga.contacts!.createCode())
    await eventually(() => olga.contacts?.name(pia.accountId) !== undefined && pia.contacts?.name(olga.accountId) !== undefined)
    await delay(500)
    await olga.folders!.share('Choir', pia.accountId, 'write', false)
    check(await eventually(() => files(pia).length === 2, 20_000), 'the shared folder "Choir" is with Pia', files(pia))
    await delay(1_500)
    olga.moveInAnswer = null
    for (const note of ['Alto.md', 'Bass.md']) await olga.vault.rename(olga.vault.file(`Choir/${note}`), `Papers/${note}`)
    await olga.vault.trashFolder('Choir')
    await delay(3_000)
    check(place(olga) !== 'Papers', 'EXPECTED SAFE: the private folder "Papers" is not the shared one', place(olga) || '(none: its share ended)')
    await olga.vault.userCreate('Papers/Private.md', 'nobody else should read this\n')
    await delay(3_000)
    check(!files(pia).some((path) => path.endsWith('/Private.md')), `EXPECTED SAFE: a note made in it afterwards does not reach Pia (asked first: ${olga.askedMoveIn.includes('Papers/Private.md')})`, files(pia))
    console.log(`      Olga ${files(olga).join(' | ')}\n      Pia  ${files(pia).join(' | ')}\n      asked about as moved in: ${olga.askedMoveIn.join(', ') || 'nothing'}`)
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of devices) await device.shutdown().catch(() => undefined)
  }
}

await round('the note in "Papers" made in Obsidian, for comparison', 'made')
await round('"Papers" in the vault when it was first connected', 'there')
await round('the note in "Papers" written while Obsidian was closed', 'closed')

await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
