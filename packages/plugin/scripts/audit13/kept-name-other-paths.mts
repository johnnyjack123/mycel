// Audit 13: three paths by which a note or file under a kept name becomes two, for everyone who has it.
//
// 1.1.13 lets a device go on syncing a note or file whose new name it cannot give, under the old one (`KeptNames`). What
// still asks the index alone, or the name alone, where such a one lies:
//
//   1 a shared folder moved on that device, Obsidian naming the folder before its files: `followFolderRename` moves the
//     record and every entry in it, and the picture's own event then finds nothing at its old place - a note is found by
//     what the device last knew there (`DocStore.onItsWay`), a file is not (`AttachmentStore.onRename`). It is taken for
//     a new one, beside the one already there.
//   2 a share that ends: `DocStore.forkInto` looks for the file at the index's path, finds none, and tries to give it the
//     name it cannot have - or leaves it, a file nobody knows.
//   3 one moved while Obsidian was closed there: `Moves.find` matches by the index's name alone, so `What now?.md` is
//     said to be gone, and `Plans/What now.md` is a new note.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit13/kept-name-other-paths.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit13-kept-names-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit13-kept-names-secret-of-32-characters' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)

/** A vault that refuses `?` in names, as Windows does. */
function refusing(device: Device): Device {
  const vault = device.vault as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
  for (const name of ['rename', 'create', 'createBinary', 'createFolder']) {
    const original = vault[name]
    vault[name] = async (...args: unknown[]) => {
      const path = String(name === 'rename' ? args[1] : args[0])
      if (path.includes('?')) throw new Error(`EINVAL: invalid argument, ${name} '${path}'`)
      return original.apply(vault, args)
    }
  }
  return device
}
const files = (device: Device): string[] => [...device.vault.getMarkdownFiles().map((file) => file.path), ...device.vault.attachmentPaths()].sort()
const only = process.argv[2]

async function connect(a: Device, b: Device): Promise<void> {
  const code = await a.contacts!.createCode()
  await b.contacts!.redeem(code)
  await eventually(() => a.contacts?.name(b.accountId) !== undefined && b.contacts?.name(a.accountId) !== undefined)
  await delay(500)
}

async function round(n: number, name: string, body: (all: { mac: Device; windows: Device; pia: Device }) => Promise<void>, start: Record<string, unknown>): Promise<void> {
  if (only && only !== String(n)) return
  console.log(`\n--- ${n} ${name}`)
  const mac = new Device(`olga${n}${run}`, true, start as never)
  const windows = refusing(new Device(`olga${n}${run}`, false))
  const pia = new Device(`pia${n}${run}`, true, { 'Trip.md': 'the trip\n' })
  try {
    for (const device of [mac, windows, pia]) await device.boot()
    await body({ mac, windows, pia })
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of [mac, windows, pia]) await device.shutdown().catch(() => undefined)
  }
}

await round(1, 'a shared folder with a picture under a kept name, moved', async ({ mac, windows, pia }) => {
  await connect(mac, pia)
  await mac.folders!.share('Team', pia.accountId, 'write', false)
  await eventually(() => files(pia).length === 3 && files(windows).length === 2, 20_000)
  await delay(1_500)
  await mac.vault.rename(mac.vault.file('Team/plan now.png'), 'Team/plan now?.png')
  await delay(2_000)
  check(files(windows).includes('Team/plan now.png'), 'the Windows computer keeps the old name', files(windows))
  await windows.vault.renameFolder('Team', 'Work/Team', { folderFirst: true })
  await delay(5_000)
  const pictures = (device: Device): string[] => files(device).filter((path) => path.includes('plan now'))
  check(pictures(mac).length === 1 && pictures(pia).length === 1, 'EXPECTED SAFE: the picture is one file still', { windows: pictures(windows), mac: pictures(mac), pia: pictures(pia) })
}, { 'Team/Hub.md': 'hub\n', 'Team/plan now.png': new Uint8Array(300).fill(7) })

await round(2, "someone else's note under a kept name, its share ended", async ({ mac, windows, pia }) => {
  await connect(pia, mac)
  await pia.sharing!.share(pia.store!.docIdForPath('Trip.md') as string, mac.accountId, 'write', { history: true } as never)
  await eventually(() => files(mac).some((path) => path.endsWith('Trip.md')) && files(windows).some((path) => path.endsWith('Trip.md')), 20_000)
  const at = files(mac).find((path) => path.endsWith('Trip.md')) as string
  await mac.vault.rename(mac.vault.file(at), at.replace('Trip', 'Trip?'))
  await delay(2_000)
  check(files(windows).includes(at), 'the Windows computer keeps the old name', files(windows))
  await pia.sharing!.revoke(pia.store!.docIdForPath('Trip.md') as string, mac.accountId)
  await delay(6_000)
  await windows.shutdown()
  await windows.boot()
  await delay(4_000)
  const trips = (device: Device): string[] => files(device).filter((path) => path.includes('Trip'))
  check(trips(mac).length === 1 && trips(windows).length === 1, 'EXPECTED SAFE: the note carries on as one', { windows: trips(windows), mac: trips(mac) })
}, { 'Hub.md': 'hub\n' })

await round(3, 'a note under a kept name, moved while Obsidian was closed', async ({ mac, windows }) => {
  await eventually(() => files(windows).length === 2, 10_000)
  await mac.vault.rename(mac.vault.file('What now.md'), 'What now?.md')
  await delay(2_000)
  check(files(windows).includes('What now.md'), 'the Windows computer keeps the old name', files(windows))
  await windows.shutdown()
  await windows.vault.rename(windows.vault.file('What now.md'), 'Plans/What now.md')
  windows.moveAnswer = (question) => (question.candidates.length > 0 ? ({ kind: 'moved', to: question.candidates[0].path, keep: 'here' } as never) : null)
  await windows.boot()
  await delay(4_000)
  const asked = windows.moveQuestions.flat().map((question) => ({ path: question.path, candidates: question.candidates.map((candidate) => candidate.path) }))
  check(files(mac).filter((path) => path.includes('What now')).length === 1, 'EXPECTED SAFE: the note is one note still', { mac: files(mac), windows: files(windows), asked })
}, { 'What now.md': 'the plan\n', 'Plans/Hub.md': 'hub\n' })

await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
