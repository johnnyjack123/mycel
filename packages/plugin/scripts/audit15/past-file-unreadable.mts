// Audit 15, L1: the Time Machine goes on past a file it cannot write, take away or put back (1.1.15) - and still stops at
// one it cannot *read*, where that file was moved since the moment.
//
// A program can hold a file so that nobody else reads it either. Read where it lies now, to stand at the place it had then,
// it throws in `writeStructure` (`currentText(from)`, `currentBytes(from)`), outside `step`: the whole moment ends there. The
// notes keep saying what they say now, under the past's time, as in the thirteenth audit's L2. *Abort* works as ever.
//
//   1 the document was not moved: the moment is shown, but for that one (for comparison)
//   2 it was moved into another folder since
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit15/past-file-unreadable.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, failures, PLUGIN_DIR, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')
const { TimeMachineSession } = await import('../../src/history/TimeMachine.js')
const { PastFiles } = await import('../../src/history/PastFiles.js')
const { Blobs } = await import('../../src/sync/Blobs.js')

const root = mkdtempSync(join(tmpdir(), 'audit15-unreadable-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit15-unreadable-secret-of-32-characters' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const NOTES = 6
const name = (n: number): string => `Note ${n}.md`

/** Files another program holds for itself alone. */
const held = new Set<string>()
function holding(device: Device): void {
  const vault = device.vault as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
  for (const method of ['read', 'readBinary', 'modify', 'modifyBinary', 'delete', 'rename']) {
    const original = vault[method]
    vault[method] = async (...args: unknown[]) => {
      const { path } = args[0] as { path: string }
      if (held.has(path)) throw new Error(`EBUSY: resource busy or locked, open '${path}'`)
      return original.apply(vault, args)
    }
  }
}

async function round(n: number, what: string, moved: boolean): Promise<void> {
  console.log(`\n--- ${n} ${what}`)
  held.clear()
  const start: Record<string, string | Uint8Array> = { 'Letters/Offer.docx': new Uint8Array(300).fill(7), 'Archive/Old.md': 'old\n' }
  for (let i = 0; i < NOTES; i += 1) start[name(i)] = `note ${i}\n`
  const device = new Device(`olga${n}${run}`, true, start)
  // The document is made around the gate here; one the harness's Android fault emptied would be left alone, rightly.
  device.vault.androidFaults(null)
  holding(device)
  try {
    check(await device.boot(), 'the device starts')
    await delay(1_500)
    const moment = Date.now()
    await delay(300)
    for (const file of device.vault.getMarkdownFiles()) await device.vault.modify(file, `${device.vault.text(file.path)}written since\n`)
    if (moved) await device.vault.rename(device.vault.file('Letters/Offer.docx'), 'Archive/Offer.docx')
    await delay(2_500)

    const store = device.store!
    const keys = device.keys!
    const blobs = new Blobs(device.api, keys)
    const scope = { kind: 'vault' } as const
    const session = await TimeMachineSession.load(
      scope,
      {
        api: device.api,
        vaultId: keys.vaultId,
        indexCrypto: keys.indexCrypto(),
        noteCrypto: (docId: string) => keys.noteCrypto(docId, { owned: true, folder: true, owner: null }),
        download: (hash: string) => blobs.download(hash),
        backups: null
      } as never,
      { notes: store.allEntries(), files: device.attachments!.allEntries(), placeOf: () => undefined, isExcluded: () => false, folderOwner: () => null, readOnly: () => false } as never,
      { vault: device.gatedVault as never, choice: 'change', includeBackups: false, fileLimit: Number.POSITIVE_INFINITY, marks: [{ at: moment, label: 'before' }] } as never
    )
    await device.shutdown({ keepViews: true } as never)
    const files = await PastFiles.begin(device.gatedVault as never, device.pluginAdapter as never, PLUGIN_DIR, { scope, lockId: null, vaultId: keys.vaultId })
    session.attach(files)
    held.add(moved ? 'Archive/Offer.docx' : 'Letters/Offer.docx')
    const failed = await session.moveToMark(moment).then(
      () => null,
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    )
    const since = device.vault.getMarkdownFiles().filter((file) => device.vault.text(file.path)?.includes('since')).map((file) => file.path)
    check(failed === null && since.length === 0, 'EXPECTED SAFE: every note is shown as it was', { failed, stillAsNow: since, saidNotToFollow: session.stuck })

    held.clear()
    const report = await session.restore()
    await files.finish()
    const back = device.vault.getMarkdownFiles().every((file) => device.vault.text(file.path)?.includes('since'))
    check(report.failed.length === 0 && back && device.vault.attachmentPaths().join() === (moved ? 'Archive/Offer.docx' : 'Letters/Offer.docx'), 'and *Abort* puts every file back', { report, files: device.vault.attachmentPaths() })
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    held.clear()
    await device.shutdown().catch(() => undefined)
  }
}

await round(1, 'a document another program holds for itself, where it was then', false)
await round(2, 'the same, moved since', true)
await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
