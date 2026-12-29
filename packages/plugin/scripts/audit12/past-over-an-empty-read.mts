// Audit 12: the Time Machine takes a file that reads as empty for an empty one, and leaves it empty for good.
//
// A file another app wrote new can read as empty on a phone for hours (invariant 37); the sync holds it, sends nothing
// for it and writes nothing into it, as what lies behind the emptiness may be newer than anything the sync knows. The
// Time Machine knows nothing of that: it copies the emptiness as what lay there, writes the past over the file - from
// then on it reads whole - and on the way back writes the emptiness over it. What the other app wrote is gone.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit12/past-over-an-empty-read.mts
import { check, failures } from '../harness.mjs'
import { FakeVault } from '../stubs/fake-vault.js'

const { gateApp } = await import('../../src/guard.js')
const { PastFiles } = await import('../../src/history/PastFiles.js')
const DIR = '.obsidian/plugins/mycel'

const vault = new FakeVault({ 'List.md': 'milk\n' })
vault.androidFaults(null)
const gated = (gateApp({ vault } as never, DIR) as unknown as { vault: InstanceType<typeof FakeVault> }).vault
// Another app replaced the file while Obsidian was away, and Android says it is empty.
vault.offlineReplace('List.md', 'milk\nbread, written in another app\n')
check(vault.text('List.md') === '' && vault.isStale('List.md'), 'the file reads as empty, though it is not')

const files = await PastFiles.begin(gated as never, gated.adapter as never, DIR, { scope: null, lockId: null, vaultId: null })
await files.show('List.md', 'what the list said last week\n')
const report = await files.restore()
vault.heal('List.md')
check(report.failed.length === 0, 'the past is taken out again', report)
check((vault.text('List.md') ?? '').includes('bread'), 'EXPECTED SAFE: what the other app wrote is still in the file once it reads whole', vault.text('List.md'))

console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
