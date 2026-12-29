// Audit 13: the Time Machine and a rollback on a device with one note under a kept name.
//
// 1.1.13 lets a device go on syncing a note whose new name it cannot give, under the old one. The Time Machine and the
// rollback go by the index's path all the same:
//
//   - `TimeMachine.fillContents` writes the moment shown into `What now?.md`, which this device cannot make. The write
//     throws, and with it goes everything still in the queue: the notes behind it stay as they are now, under a strip that
//     says they are the past.
//   - `Rollback.copy` names the copy it makes first after that path, `.../rollbacks/<time>/What now?.md`: the whole
//     rollback - *Restore this version* of the vault - stops there, nothing done.
//   - and one back to before the rename finds the place taken (`Rollback.moveAll`): by the note's own file.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit13/kept-name-in-the-past.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, PLUGIN_DIR, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')
const { TimeMachineSession } = await import('../../src/history/TimeMachine.js')
const { PastFiles } = await import('../../src/history/PastFiles.js')
const { LockSeal, lockNonce } = await import('../../src/sync/VaultLock.js')
const { Blobs } = await import('../../src/sync/Blobs.js')

const root = mkdtempSync(join(tmpdir(), 'audit13-past-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit13-kept-names-secret-of-32-characters' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const NOTES = 12
const name = (n: number): string => `Note ${String(n).padStart(2, '0')}.md`
const start: Record<string, string> = { 'What now.md': 'the plan\n' }
for (let n = 0; n < NOTES; n += 1) start[name(n)] = `note ${n}\n`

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

const mac = new Device(`olga${run}`, true, start)
const windows = refusing(new Device(`olga${run}`, false))
windows.rollbackClockMarginMs = 0

try {
  for (const device of [mac, windows]) check(await device.boot(), 'a device starts')
  check(await eventually(() => windows.vault.getMarkdownFiles().length === NOTES + 1, 10_000), 'both have the notes')
  await delay(1_500)
  const beforeRename = Date.now()
  await delay(300)
  await mac.vault.rename(mac.vault.file('What now.md'), 'What now?.md')
  await delay(2_000)
  check(windows.vault.text('What now.md') === 'the plan\n', 'the Windows computer keeps the old name')
  const afterRename = Date.now()
  await delay(300)
  for (const file of mac.vault.getMarkdownFiles()) await mac.vault.modify(file, `${mac.vault.text(file.path)}written since\n`)
  check(await eventually(() => windows.vault.getMarkdownFiles().every((file) => windows.vault.text(file.path)?.includes('since')), 10_000), 'every note was written in since, and reached it')
  await delay(1_500)

  // The rollback, a moment after the rename and one before it.
  const ok = { label: 'NAS', ok: true }
  const say = (error: unknown): string => (error instanceof Error ? error.message : String(error))
  const there = await windows.rollback.plan(afterRename)
  const outcome = await windows.rollback.apply(there, { backups: [ok] } as never).catch((error: unknown) => ({ problems: [`it stopped: ${say(error)}`] }))
  await delay(1_500)
  const rolledBack = windows.vault.getMarkdownFiles().filter((file) => !windows.vault.text(file.path)?.includes('since')).length
  check(outcome.problems.length === 0 && rolledBack === NOTES + 1, 'EXPECTED SAFE: a rollback on the Windows computer goes through', { rolledBack, of: NOTES + 1, problems: outcome.problems })

  // The Time Machine on the Windows computer, opened as `TimeMachineControl` does, at the same moment.
  const look = async (): Promise<{ failed: string | null; still: string[]; unreadable: string[]; report: { failed: unknown[] } }> => {
    const store = windows.store!
    const keys = windows.keys!
    const notes = store.allEntries()
    const places = new Map(notes.map(({ docId }) => [docId, store.pathOf(docId)]))
    const blobs = new Blobs(windows.api, keys)
    const scope = { kind: 'vault' } as const
    const session = await TimeMachineSession.load(
      scope,
      {
        api: windows.api,
        vaultId: keys.vaultId,
        indexCrypto: keys.indexCrypto(),
        noteCrypto: (docId: string) => keys.noteCrypto(docId, { owned: true, folder: true, owner: null }),
        download: (hash: string) => blobs.download(hash),
        backups: null
      } as never,
      { notes, files: [], placeOf: (id: string) => places.get(id), isExcluded: () => false, folderOwner: () => null, readOnly: () => false } as never,
      { vault: windows.gatedVault as never, choice: 'change', includeBackups: false, fileLimit: Number.POSITIVE_INFINITY, marks: [{ at: afterRename, label: 'before' }] } as never
    )
    const sealed = await new LockSeal(keys.settingsCrypto(), keys.vaultId).seal({ what: 'the test', device: 'windows', nonce: lockNonce(), scope })
    const lock = await windows.ownLocks.take(windows.api, keys.vaultId, 'preview', sealed, () => undefined)
    await windows.shutdown({ keepViews: true } as never)
    const files = await PastFiles.begin(windows.gatedVault as never, windows.pluginAdapter as never, PLUGIN_DIR, { scope, lockId: lock.id, vaultId: keys.vaultId })
    session.attach(files)
    const failed = await session.moveToMark(afterRename).then(
      () => null,
      (error: unknown) => say(error)
    )
    const still = windows.vault.getMarkdownFiles().filter((file) => windows.vault.text(file.path)?.includes('since')).map((file) => file.path)
    const unreadable = session.items.filter((item) => item.unreadable).map((item) => `${item.pathThen}: ${item.unreadable}`)
    const report = await session.restore()
    await files.finish()
    await lock.release()
    return { failed, still, unreadable, report }
  }
  const { failed, still, report } = await look()
  check(failed === null && still.length === 0, 'EXPECTED SAFE: the Time Machine shows every note as it was, the one under its kept name too', { failed, stillAsNow: still.length, of: NOTES + 1 })
  check(report.failed.length === 0 && windows.vault.getMarkdownFiles().length === NOTES + 1, 'and every file is put back', report)

  await windows.boot()
  await delay(2_000)
  const back = await windows.rollback.plan(beforeRename)
  back.notes = back.notes.filter((note) => note.move).map((note) => ({ ...note, text: undefined }))
  const moved = await windows.rollback.apply(back, { backups: [ok] } as never).catch((error: unknown) => ({ problems: [`it stopped: ${say(error)}`] }))
  await delay(1_500)
  check(mac.vault.text('What now.md') !== undefined, 'EXPECTED SAFE: a rollback to before the rename gives the note its old name again', { problems: moved.problems, mac: mac.vault.getMarkdownFiles().map((file) => file.path).filter((path) => path.startsWith('What')) })

  // Its name now is one the computer can give, the one it had then is not: that note is marked, the others are shown.
  const again = await look()
  check(
    again.failed === null && again.still.length === 0 && again.unreadable.join() === 'What now?.md: could not be written on this device',
    'EXPECTED SAFE: a name of then this computer cannot give is marked, and every other note is shown as it was',
    again
  )
  check(again.report.failed.length === 0 && windows.vault.getMarkdownFiles().length === NOTES + 1, 'and every file is put back again', again.report)
} catch (error) {
  check(false, 'the script ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of [mac, windows]) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
