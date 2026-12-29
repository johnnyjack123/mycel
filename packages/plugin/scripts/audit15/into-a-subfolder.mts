// Audit 15, L2: every note of a shared folder tidied into a subfolder of it is taken for the folder itself moving there - or
// not, by the millisecond. The same in 1.1.14.
//
// `Folders.findMovedFolders` tells a folder moving by all its notes turning up together somewhere else, each at its place in
// it. A subfolder of the folder is somewhere else, too: `Group/Hub.md` to `Group/Old/Hub.md` reads as `Group` having moved
// to `Group/Old`. What stopped it, where it was stopped, is chance: the first note moved still lies in `Group` by its path, and
// counts as one that stayed when its entry was written in an earlier millisecond than the batch began. So the round is run
// several times. No odd name is needed.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit15/into-a-subfolder.mts [rounds, 6]
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit15-subfolder-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit15-subfolder-secret-of-32-characters' }),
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
let count = 0

async function round(notes: string[]): Promise<void> {
  count += 1
  console.log(`\n--- ${count}: a shared folder with ${notes.join(', ')}, all moved into its subfolder "Old"`)
  const olga = new Device(`olga${count}${run}`, true, Object.fromEntries(notes.map((name) => [`Group/${name}`, `${name}\n`])) as never)
  const pia = new Device(`pia${count}${run}`, true)
  const devices = [olga, pia]
  for (const device of devices) device.vault.androidFaults(null)
  try {
    for (const device of devices) check(await device.boot(), 'a device starts')
    await pia.contacts!.redeem(await olga.contacts!.createCode())
    await eventually(() => olga.contacts?.name(pia.accountId) !== undefined && pia.contacts?.name(olga.accountId) !== undefined)
    await delay(500)
    await olga.folders!.share('Group', pia.accountId, 'write', false)
    check(await eventually(() => files(pia).length === notes.length, 20_000), 'the shared folder is with Pia', files(pia))
    await delay(2_000)
    await olga.vault.createFolder('Group/Old')
    for (const name of notes) await olga.vault.rename(olga.vault.file(`Group/${name}`), `Group/Old/${name}`)
    await delay(4_000)
    check(place(olga) === 'Group', 'EXPECTED SAFE: the shared folder is still "Group"', place(olga))
    await olga.vault.userCreate('Group/New.md', 'new\n')
    await delay(4_000)
    check(files(pia).includes('Shared/Group/New.md'), 'EXPECTED SAFE: a note made in it afterwards reaches Pia', files(pia))
    check(files(pia).includes(`Shared/Group/Old/${notes[0]}`), 'EXPECTED SAFE: she has the others in the subfolder as well', files(pia))
    console.log(`      Olga ${files(olga).join(' | ')}\n      Pia  ${files(pia).join(' | ')}`)
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of devices) await device.shutdown().catch(() => undefined)
  }
}

const rounds = Number(process.argv[2] ?? 6)
for (let n = 0; n < rounds; n += 1) await round(n % 2 === 0 ? ['Hub.md'] : ['Hub.md', 'Log.md', 'Plan.md'])
await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
