// Audit 14: the Time Machine of one note or one folder that lies here under a name it kept, and what is done from it.
//
// Since 1.1.14 the Time Machine goes by where notes lie on this device (`TimeMachineSession`: `nowByPath`, `placed`). What
// is done from it goes by the index's path still:
//
//   1 *Restore just this note* records the note as `What now?.md` (`restoreNoteFromPast`: `store.entry(docId).path`), and its
//     *Undo…* opens the Time Machine at that path (`openBefore`, `recordScope`), where nothing lies here: it does not
//     open, and the moment before the restore is not among the note's marks (`rollbackMarks`) - on this device.
//   2 *Restore this version* of the folder `Team` hands `Team` to the rollback (`applyAt`, `Rollback.plan`), which looks
//     for notes the index has below `Team`: it has them below `Team?`.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit14/time-machine-of-a-kept-name.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, PLUGIN_DIR, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')
const { TimeMachineSession, recordPlace, rollbackMarks } = await import('../../src/history/TimeMachine.js')
const { PastFiles } = await import('../../src/history/PastFiles.js')
const { Blobs } = await import('../../src/sync/Blobs.js')

const root = mkdtempSync(join(tmpdir(), 'audit14-scope-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit14-scope-secret-of-at-least-32-characters' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)

/** A device that refuses `?` in names, as Windows does - in the vault and in the plugin's folder. */
function refusing(device: Device): Device {
  const refuse = (target: Record<string, unknown>, names: string[]): void => {
    for (const method of names) {
      const original = target[method] as (...args: unknown[]) => Promise<unknown>
      target[method] = async (...args: unknown[]) => {
        const path = String(method === 'rename' ? args[1] : args[0])
        if (path.includes('?')) throw new Error(`EINVAL: invalid argument, ${method} '${path}'`)
        return original.apply(target, args)
      }
    }
  }
  refuse(device.vault as unknown as Record<string, unknown>, ['rename', 'create', 'createBinary', 'createFolder'])
  refuse(device.vault.adapter as unknown as Record<string, unknown>, ['write', 'writeBinary', 'mkdir'])
  return device
}

const mac = new Device(`olga${run}`, true, { 'What now.md': 'the plan\n', 'Team/Hub.md': 'hub\n', 'Team/Log.md': 'log\n', 'Other.md': 'other\n' })
const windows = refusing(new Device(`olga${run}`, false))
windows.rollbackClockMarginMs = 0
// Files are made around the gate here: one the harness's Android fault emptied would be held, which is not looked at.
for (const device of [mac, windows]) device.vault.androidFaults(null)
const say = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** What the sync knows, as `prepareTimeMachine` hands it over. */
function placed(): never {
  const store = windows.store!
  const notes = store.allEntries()
  const places = new Map(notes.map(({ docId }) => [docId, store.pathOf(docId)]))
  return { notes, files: [], placeOf: (id: string) => places.get(id), isExcluded: () => false, folderOwner: () => null, readOnly: () => false } as never
}

/** The session as `TimeMachineControl.open` loads it. */
async function load(scope: unknown, marks: Array<{ at: number; label: string }>): Promise<Awaited<ReturnType<typeof TimeMachineSession.load>>> {
  const keys = windows.keys!
  const blobs = new Blobs(windows.api, keys)
  return TimeMachineSession.load(
    scope as never,
    {
      api: windows.api,
      vaultId: keys.vaultId,
      indexCrypto: keys.indexCrypto(),
      noteCrypto: (docId: string) => keys.noteCrypto(docId, { owned: true, folder: true, owner: null }),
      download: (hash: string) => blobs.download(hash),
      backups: null
    } as never,
    placed(),
    { vault: windows.gatedVault as never, choice: 'change', includeBackups: false, fileLimit: Number.POSITIVE_INFINITY, marks } as never
  )
}

try {
  for (const device of [mac, windows]) check(await device.boot(), 'a device starts')
  check(await eventually(() => windows.vault.getMarkdownFiles().length === 4, 10_000), 'both have the notes')
  await delay(1_500)
  await mac.vault.rename(mac.vault.file('What now.md'), 'What now?.md')
  await mac.vault.renameFolder('Team', 'Team?')
  await delay(3_000)
  check(windows.vault.text('What now.md') === 'the plan\n' && windows.vault.text('Team/Hub.md') === 'hub\n', 'the Windows computer keeps the old names', windows.vault.getMarkdownFiles().map((file) => file.path))
  const moment = Date.now()
  await delay(300)
  for (const file of mac.vault.getMarkdownFiles()) await mac.vault.modify(file, `${mac.vault.text(file.path)}written since\n`)
  check(await eventually(() => windows.vault.getMarkdownFiles().every((file) => windows.vault.text(file.path)?.includes('since')), 10_000), 'every note was written in since, and reached it')
  await delay(1_500)

  // 1: the note, opened from its file; restored, the record `restoreNoteFromPast` writes, and its *Undo…*.
  const here = { kind: 'note', path: 'What now.md' } as const
  const opened = await load(here, []).then((session) => session.noteId, (error: unknown) => `it did not open: ${say(error)}`)
  check(typeof opened === 'string' && !opened.startsWith('it did not'), "EXPECTED SAFE: the Time Machine of the note opens from its file", opened)
  const docId = windows.store!.docIdForPath('What now.md') as string
  const record = { id: 'aa', startedAt: Date.now(), to: moment, folder: windows.store!.entry(docId)?.path, kind: 'note', state: 'done', notes: 1, files: 0 } as never
  const undo = await load(recordPlace(record, placed()), rollbackMarks([record], recordPlace(record, placed()), placed())).then(() => 'opened', (error: unknown) => `it did not open: ${say(error)}`)
  check(undo === 'opened', 'EXPECTED SAFE: Undo… of a restore of it opens', undo)
  check(rollbackMarks([record], here as never, placed()).length === 1, 'EXPECTED SAFE: and the moment before the restore is among its marks', rollbackMarks([record], here as never, placed()))

  // 2: the folder. What the Time Machine shows of it, and what the rollback it hands over to would do.
  const scope = { kind: 'folder', path: 'Team' } as const
  const plan = await windows.rollback.plan(moment, 'Team')
  const session = await load(scope, [{ at: moment, label: 'before' }])
  await windows.shutdown({ keepViews: true } as never)
  const files = await PastFiles.begin(windows.gatedVault as never, windows.pluginAdapter as never, PLUGIN_DIR, { scope, lockId: null, vaultId: 'v' } as never)
  session.attach(files)
  await session.moveToMark(moment)
  const shown = ['Team/Hub.md', 'Team/Log.md'].filter((path) => !windows.vault.text(path)?.includes('since'))
  const report = await session.restore()
  await files.finish()
  check(report.failed.length === 0, 'every file is put back', report)
  console.log(`      shown as they were: ${shown.join(', ') || 'none'}; the rollback of "Team" would write: ${plan.notes.map((note) => note.pathThen).join(', ') || 'nothing'}`)
  check(plan.notes.length === shown.length && shown.length === 2, 'EXPECTED SAFE: Restore this version of the folder brings back what is shown', { shown, plan: plan.notes.map((note) => note.pathThen) })
} catch (error) {
  check(false, 'the script ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of [mac, windows]) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
