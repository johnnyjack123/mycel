// Audit 17: a note of a shared folder deleted before the folder's document reached this device comes back on every device.
//
// `Folders.deleted` marks the note in the folder's document as this device has it, and says "deleted for everyone". Where the
// document does not hold the note yet, `FolderIndex.markDeleted` does nothing. The account's other device leaves such a delete to
// the one that made it for `decideMs` (`undecided`), and then takes it for one never decided on: the note is live again.
//
// It takes little: a folder shared without history moves to a new epoch, the sharing device can now and then not sign its first
// change to the document at that moment, and offers it again only after `UNSIGNED_RETRY_MS`, five seconds. This made
// `scripts/audit16/deleted-while-closed.mts`, round 4, fail about one time in eight. Whether it happens is up to a race, so six
// folders are shared, and any one is enough; the third round refuses that first signature once itself.
//
//  1. for comparison: the note deleted on the other device six seconds after the folder was shared;
//  2. as soon as that device has heard of the folder;
//  3. the same with one folder, the sharing device's first change to the folder's document not signed at the first try. Here a
//     delete is left to its device for longer than that change waits, as on a device (30 s and 5 s).
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit17/delete-comes-back.mts [1-3]
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')
const { VaultSocket } = await import('../../src/sync/VaultSocket.js')

const root = mkdtempSync(join(tmpdir(), 'audit17-delete-comes-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit17-secret-of-at-least-32-characters' }),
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
const news = (device: Device): string => device.folderNews.map(({ kind }) => kind).join(', ') || 'none'

/** Buttons pressed in the window of moves nobody saw: `here` for "Moved here - keep this place", `deleted`, `back` for "Bring it back". */
async function press(device: Device, what: 'here' | 'deleted' | 'back', only = /./): Promise<void> {
  const moves = device.sync!.moves!
  for (const question of moves.waiting) {
    const [candidate] = question.candidates
    if (!only.test(question.path) || (what === 'here') !== Boolean(candidate)) continue
    const outcome = await moves.answer(question, what === 'here' ? { kind: 'moved', to: candidate.path, keep: 'here' } : { kind: what })
    console.log(`      window: ${question.path}: ${outcome.text}`)
  }
}

/** Whether what is written into a note on one device arrives on another. */
async function arrives(from: Device, path: string, to: Device): Promise<boolean> {
  const word = Math.random().toString(36).slice(2, 10)
  await from.vault.modify(from.vault.file(path), `${from.vault.text(path)}${word}\n`)
  return eventually(() => files(to).some((at) => to.vault.text(at)?.includes(word)), 6_000)
}

/** Two people made contacts of each other. */
async function meet(one: Device, other: Device): Promise<void> {
  await other.contacts!.redeem(await one.contacts!.createCode())
  await eventually(() => one.contacts?.name(other.accountId) !== undefined && other.contacts?.name(one.accountId) !== undefined)
  await delay(500)
}

interface Scene {
  mac: Device
  windows: Device
  pia: Device
}

const only = process.argv[2]
let count = 0

async function round(name: string, notes: Record<string, string>, act: (scene: Scene) => Promise<void>): Promise<void> {
  count += 1
  if (only && only !== String(count)) return
  console.log(`\n--- ${count}: ${name}`)
  const mac = new Device(`olga${count}${run}`, true, notes as never)
  const windows = new Device(`olga${count}${run}`, false)
  const pia = new Device(`pia${count}${run}`, true)
  const devices = [mac, windows, pia]
  for (const device of devices) device.vault.androidFaults(null)
  if (count === 3) for (const device of devices) device.folderDecideMs = 8_000
  try {
    for (const device of devices) check(await device.boot(), 'a device starts')
    await meet(mac, pia)
    await mac.folders!.share('Team', pia.accountId, 'write', false)
    const team = Object.keys(notes).filter((path) => path.startsWith('Team/')).length
    check(await eventually(() => files(pia).length === team && files(windows).length === Object.keys(notes).length, 20_000), 'the shared folder "Team" is on all three', files(pia))
    await delay(1_500)
    await act({ mac, windows, pia })
    console.log(`      Windows ${files(windows).join(' | ')}\n      Mac ${files(mac).join(' | ')}\n      Pia ${files(pia).join(' | ')}`)
    console.log(`      the folder's place: ${place(mac) || '(none: its share ended)'}; news: Windows ${news(windows)}; Mac ${news(mac)}; Pia ${news(pia)}`)
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of devices) await device.shutdown().catch(() => undefined)
  }
}

const notes: Record<string, string> = { 'Team/Hub.md': 'hub\n', 'Team/Log.md': 'log\n' }
const FOLDERS = [1, 2, 3, 4, 5, 6].map((n) => `Folder ${n}`)
for (const folder of FOLDERS) Object.assign(notes, { [`${folder}/Keep ${folder}.md`]: 'keep\n', [`${folder}/Drop ${folder}.md`]: 'drop\n' })

for (const wait of [6_000, 0]) {
  await round(`a note deleted on the owner's other device ${wait > 0 ? 'six seconds after its folder was shared, for comparison' : 'right after its folder was shared'}`, notes, async ({ mac, windows, pia }) => {
    const back: string[] = []
    for (const folder of FOLDERS) {
      const path = `${folder}/Drop ${folder}.md`
      const named = eventually(() => windows.index!.live().some(({ entry }) => entry.path === path && entry.folder !== undefined), 10_000)
      await mac.folders!.share(folder, pia.accountId, 'write', false)
      check(await named, `the Windows computer has heard that "${folder}" is shared`)
      await delay(wait)
      await windows.vault.trash(windows.vault.file(path))
      await delay(4_000)
      if (files(windows).includes(path) || files(mac).includes(path)) back.push(path)
    }
    check(back.length === 0, 'EXPECTED SAFE: every note deleted is gone', back)
    check(windows.folderNews.filter(({ kind }) => kind === 'deleted').length === FOLDERS.length, 'each was said to be deleted for everyone', news(windows))
  })
}

await round('the same with one folder, whose first change is not signed at the first try', notes, async ({ mac, windows, pia }) => {
  // The first device to open the folder's document is the one sharing it: `null` is what `KeyRing` answers where the server
  // still names the epoch before the share's.
  const proto = VaultSocket.prototype as unknown as { register(room: string, doc: unknown, options: { crypto: { pack(...rest: unknown[]): Promise<unknown> } }): unknown }
  const register = proto.register
  let refused = 0
  let room = ''
  proto.register = function (at, doc, options) {
    if (at.startsWith('fld:') && !room) {
      room = at
      const pack = options.crypto.pack.bind(options.crypto)
      options.crypto.pack = async (...rest) => (refused++ === 0 ? null : pack(...rest))
    }
    return register.call(this, at, doc, options)
  }
  try {
    const path = 'Folder 1/Drop Folder 1.md'
    const named = eventually(() => windows.index!.live().some(({ entry }) => entry.path === path && entry.folder !== undefined), 10_000)
    await mac.folders!.share('Folder 1', pia.accountId, 'write', false)
    check(await named, 'the Windows computer has heard that "Folder 1" is shared')
    await windows.vault.trash(windows.vault.file(path))
    await delay(14_000)
    check(refused > 1, 'the first change was refused once and then sent', refused)
    check(windows.folderNews.some(({ kind }) => kind === 'deleted'), 'the Windows computer said the note was deleted for everyone', news(windows))
    check(!files(windows).includes(path) && !files(mac).includes(path), 'EXPECTED SAFE: the note deleted is gone', files(windows))
  } finally {
    proto.register = register
  }
})

await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
