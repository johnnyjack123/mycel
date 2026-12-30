// Audit 14: the Time Machine goes on past a file it cannot *write* (1.1.14), and still stops at one it cannot take away
// or put back.
//
// `TimeMachineSession.put` marks a file another program holds - a document open in Word: Windows lets it be read, not
// written, renamed or deleted - and goes on. Three writes do not go through it: a file of now that the moment does not
// have, taken away (`writeStructure`: `files.show(path, null)`), one that holds the same at two moments (`showOriginal`
// there), and every file on the way back to *Now* (`show`).
//
//   1 a document made after the moment and open in Word: the whole moment is not shown, as before 1.1.14
//   2 one that was there then, with other content: the moment is shown, but for that one; back at *Now*, every file after
//     it still holds the past, under "Now", and none is said to show the past any more. New in 1.1.14: before, the files
//     after it were not written in the first place. The first of the files in the vault's order is the one held here.
//
// *Abort* puts every file back in both, once the document is closed.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit14/past-file-held.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, failures, PLUGIN_DIR, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')
const { TimeMachineSession } = await import('../../src/history/TimeMachine.js')
const { PastFiles } = await import('../../src/history/PastFiles.js')
const { Blobs } = await import('../../src/sync/Blobs.js')

const root = mkdtempSync(join(tmpdir(), 'audit14-held-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit14-held-secret-of-at-least-32-characters' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const NOTES = 8
const name = (n: number): string => `Note ${n}.md`
const DOCUMENTS = 4
const document = (n: number): string => `Letter ${n}.docx`
const fill = (n: number): ArrayBuffer => new Uint8Array(300).fill(n).buffer as ArrayBuffer

/** Files another program holds: they read, and nothing else. */
const held = new Set<string>()
function holding(device: Device): void {
  const vault = device.vault as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
  for (const method of ['modify', 'modifyBinary', 'delete', 'rename']) {
    const original = vault[method]
    vault[method] = async (...args: unknown[]) => {
      const { path } = args[0] as { path: string }
      if (held.has(path)) throw new Error(`EBUSY: resource busy or locked, open '${path}'`)
      return original.apply(vault, args)
    }
  }
}

async function round(n: number, what: string, before: boolean): Promise<void> {
  console.log(`\n--- ${n} ${what}`)
  held.clear()
  const start: Record<string, string | Uint8Array> = {}
  for (let i = 0; i < NOTES; i += 1) start[name(i)] = `note ${i}\n`
  for (let i = 0; i < DOCUMENTS && before; i += 1) start[document(i)] = new Uint8Array(fill(10 + i))
  const device = new Device(`olga${n}${run}`, true, start)
  // The documents are made around the gate here; one the harness's Android fault emptied would be left alone, rightly.
  device.vault.androidFaults(null)
  holding(device)
  try {
    check(await device.boot(), 'the device starts')
    await delay(1_500)
    const moment = Date.now()
    await delay(300)
    for (const file of device.vault.getMarkdownFiles()) await device.vault.modify(file, `${device.vault.text(file.path)}written since\n`)
    for (let i = 0; i < DOCUMENTS; i += 1) {
      if (before) await device.vault.modifyBinary(device.vault.file(document(i)), fill(20 + i), { mtime: Date.now() })
      else await device.vault.createBinary(document(i), fill(20 + i))
    }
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
    const open = device.attachments ? '' : (session as unknown as { now: { files: Array<{ entry: { path: string } }> } }).now.files[0].entry.path
    held.add(open)
    console.log(`      open in the other program: ${open}`)
    const step = (going: Promise<unknown>): Promise<string | null> => going.then(() => null, (error: unknown) => (error instanceof Error ? error.message : String(error)))
    /** What says what it says now: the notes written in since, the documents with their content of now. */
    const since = (): string[] => [
      ...device.vault.getMarkdownFiles().filter((file) => device.vault.text(file.path)?.includes('since')).map((file) => file.path),
      ...device.vault.attachmentPaths().filter((path) => (device.vault.bytes(path)?.[0] ?? 0) >= 20)
    ]

    const failed = await step(session.moveToMark(moment))
    check(failed === null && since().join() === open, 'EXPECTED SAFE: every note and file is shown as it was, but for the document held', { failed, stillAsNow: since(), marked: session.items.filter((item) => item.unreadable) })

    const back = await step(session.moveTo(session.positions.length - 1))
    const paths = [...device.vault.getMarkdownFiles().map((file) => file.path), ...device.vault.attachmentPaths()]
    const past = paths.filter((path) => !since().includes(path))
    check(paths.length === NOTES + DOCUMENTS && past.length === 0, 'EXPECTED SAFE: back at "Now", every note and file is as it is now', {
      at: session.describe(),
      failed: back,
      showingThePast: past,
      saidToShowIt: paths.filter((path) => session.showsPast(path)).length
    })

    // The document closed, *Abort* puts back what is left.
    held.clear()
    const report = await session.restore()
    await files.finish()
    check(report.failed.length === 0 && since().length === NOTES + DOCUMENTS, 'and *Abort* puts every file back', report)
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    held.clear()
    await device.shutdown().catch(() => undefined)
  }
}

await round(1, 'documents made since the moment, one open in another program', false)
await round(2, 'documents that were others then, one open in another program', true)
await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
