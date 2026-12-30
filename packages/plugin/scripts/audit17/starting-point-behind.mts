// Audit 17: someone a note or folder is shared with, without its history, can miss a change for good, and with it every later
// change that builds on it.
//
// Sharing without history hands over a starting point: the document's state, and the log position it stands for. The state is
// read first, then signed and encrypted, and only then the position is read (`Sharing.shareNote`, `makeLink`,
// `Folders.startingPointOf`, `folderStart`). A frame of another device applied in between is counted as part of the starting
// point and is not in it. The server compares the position with its log, finds it at the head, and takes it. The new member's
// device asks for the frames after it, and never for that one.
//
// Here the signing is held until one line from the owner's other device has arrived: on a device it takes a few milliseconds.
//
//  1. for comparison: the line written right after the share;
//  2. a note shared to write;
//  3. a note shared to read, Pia's plugin started again afterwards;
//  4. for comparison: a note shared with its history;
//  5. a note shared through a link, read by a guest;
//  6. a folder: the line written into a note of it;
//  7. a folder: a note deleted in it at that moment.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit17/starting-point-behind.mts [1-7]
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { docRoom, folderRoom } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')
const { LinkSession, linkFromAddress } = await import('../../../web/src/core/session.js')
const { OpenShare } = await import('../../../web/src/core/share.js')
const { linkAddress } = await import('@mycel/shared')

const root = mkdtempSync(join(tmpdir(), 'audit17-starting-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_LINKS: 'on', MYCEL_JWT_SECRET: 'audit17-secret-of-at-least-32-characters' }),
  { logger: false, paceMs: 0 }
)
const base = `http://127.0.0.1:${server.port}`
const socketBase = `ws://127.0.0.1:${server.port}`
useServer(socketBase)

const run = Date.now().toString(36)
const files = (device: Device): string[] => device.vault.getMarkdownFiles().map((file) => file.path).sort()
const at = (device: Device, name: string): string | undefined => files(device).find((path) => path.endsWith(name))
const text = (device: Device, name: string): string => device.vault.text(at(device, name) ?? '') ?? '(no such note)'
const append = (device: Device, name: string, line: string): Promise<void> =>
  device.vault.modify(device.vault.file(at(device, name) as string), `${text(device, name)}${line}\n`)
/** The keys a device signs and seals with, whose signing step is held. */
type Ring = { packAsOwner(room: string, ...rest: unknown[]): Promise<unknown> }
const ringOf = (device: Device): Ring => (device.sharing as unknown as { keys: Ring }).keys

interface Scene {
  mac: Device
  windows: Device
  pia: Device
}

/** Holds the first signature of a room's starting point on a device until `meanwhile` is done. */
function during(device: Device, room: () => string, meanwhile: () => Promise<void>): () => boolean {
  const ring = ringOf(device)
  const pack = ring.packAsOwner.bind(ring)
  let done = false
  ring.packAsOwner = async (at, ...rest) => {
    if (!done && at === room()) {
      done = true
      await meanwhile()
    }
    return pack(at, ...rest)
  }
  return () => done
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
  for (const device of devices) (device.vault as unknown as { androidFaults?(share: null): void }).androidFaults?.(null)
  try {
    for (const device of devices) check(await device.boot(), 'a device starts')
    await pia.contacts!.redeem(await mac.contacts!.createCode())
    await eventually(() => mac.contacts?.name(pia.accountId) !== undefined && pia.contacts?.name(mac.accountId) !== undefined)
    check(await eventually(() => files(windows).length === Object.keys(notes).length), 'both devices of the owner have the notes', files(windows))
    await delay(1_000)
    await act({ mac, windows, pia })
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of devices) await device.shutdown().catch(() => undefined)
  }
}

const NOTES = { 'Plan.md': 'first line\n' }

/** The line written on the Windows computer, applied on the Mac before its starting point goes on. */
async function lineMeanwhile({ mac, windows }: Scene, name: string): Promise<void> {
  await append(windows, name, 'written meanwhile')
  check(await eventually(() => text(mac, name).includes('written meanwhile'), 5_000), 'a line written on the Windows computer is on the Mac before the starting point goes out')
}

/** What the other side has now, and what of the later changes. */
async function whatArrives({ mac, windows }: Scene, name: string, theirs: () => string): Promise<void> {
  check(await eventually(() => theirs().includes('written meanwhile'), 5_000), 'EXPECTED SAFE: that line is with the one it was shared with', theirs())
  await append(windows, name, 'later, on the Windows computer')
  await delay(500)
  await append(mac, name, 'later, on the Mac')
  check(await eventually(() => theirs().includes('later, on the Windows computer'), 5_000), 'EXPECTED SAFE: what is written on that computer later arrives', theirs())
  check(await eventually(() => theirs().includes('later, on the Mac'), 5_000), 'EXPECTED SAFE: what is written on the Mac later arrives', theirs())
}

for (const [name, role, withHistory, meanwhile] of [
  ['a note shared, the line written right after, for comparison', 'write', false, false],
  ['a note shared to write', 'write', false, true],
  ['a note shared to read', 'read', false, true],
  ['a note shared with its history, for comparison', 'write', true, true]
] as const) {
  await round(name, NOTES, async (scene) => {
    const { mac, windows, pia } = scene
    const docId = mac.index!.live().find(({ entry }) => entry.path === 'Plan.md')!.docId
    const held = during(mac, () => (meanwhile ? docRoom(docId) : ''), () => lineMeanwhile(scene, 'Plan.md'))
    const writing = withHistory ? lineMeanwhile(scene, 'Plan.md') : Promise.resolve()
    await mac.sharing!.share(docId, pia.accountId, role, withHistory)
    await writing
    check(held() === (meanwhile && !withHistory), 'the starting point was held as meant', held())
    if (!meanwhile) await append(windows, 'Plan.md', 'written meanwhile')
    check(await eventually(() => at(pia, 'Plan.md') !== undefined && text(pia, 'Plan.md').includes('first line'), 10_000), 'the note is with Pia', files(pia))
    await whatArrives(scene, 'Plan.md', () => text(pia, 'Plan.md'))
    console.log(`      the note's cloud: Olga "${mac.store!.noteState(mac.vault.file(at(mac, 'Plan.md') as string) as never)}", Pia "${pia.store!.noteState(pia.vault.file(at(pia, 'Plan.md') as string) as never)}"`)
    if (role === 'write') {
      await append(pia, 'Plan.md', 'from Pia')
      check(await eventually(() => text(mac, 'Plan.md').includes('from Pia'), 5_000), 'what Pia writes arrives with the owner', text(mac, 'Plan.md'))
      await delay(1_000)
    } else {
      await pia.shutdown()
      check(await pia.boot(), "Pia's plugin starts again")
      await delay(3_000)
    }
    check(text(pia, 'Plan.md') === text(mac, 'Plan.md'), 'EXPECTED SAFE: in the end both have the same text', { olga: text(mac, 'Plan.md'), pia: text(pia, 'Plan.md') })
  })
}

await round('a note shared through a link', NOTES, async (scene) => {
  const { mac } = scene
  const docId = mac.index!.live().find(({ entry }) => entry.path === 'Plan.md')!.docId
  during(mac, () => docRoom(docId), () => lineMeanwhile(scene, 'Plan.md'))
  const made = await mac.sharing!.makeLink(docId, 'read', null, 'for the printer')
  const url = new URL(linkAddress(base, made.linkId, made.secret))
  const found = await linkFromAddress(url.pathname, url.hash)
  const session = await LinkSession.open(base, found!.keys, (address, init) => fetch(address, init))
  const share = await OpenShare.open(session, socketBase, {})
  await share.synced
  await whatArrives(scene, 'Plan.md', () => (share as unknown as { text: { toString(): string } }).text.toString())
  share.close()
})

const TEAM = { 'Team/Plan.md': 'first line\n', 'Team/Log.md': 'log\n' }

await round('a folder shared, the line written into a note of it', TEAM, async (scene) => {
  const { mac, pia } = scene
  const docId = mac.index!.live().find(({ entry }) => entry.path === 'Team/Plan.md')!.docId
  during(mac, () => docRoom(docId), () => lineMeanwhile(scene, 'Plan.md'))
  await mac.folders!.share('Team', pia.accountId, 'write', false)
  check(await eventually(() => at(pia, 'Plan.md') !== undefined && text(pia, 'Plan.md').includes('first line'), 10_000), 'the note is with Pia', files(pia))
  await whatArrives(scene, 'Plan.md', () => text(pia, 'Plan.md'))
})

await round('a folder shared, a note deleted in it at that moment', TEAM, async (scene) => {
  const { mac, windows, pia } = scene
  const folderOf = (device: Device): string | undefined => device.index!.liveFolders()[0]?.folderId
  const holds = (device: Device): string => JSON.stringify((device.folders as unknown as { open: Map<string, { index: { all(): unknown } }> }).open.get(folderOf(mac) as string)?.index.all() ?? [])
  // A folder whose log is still empty gets no starting point: its first change has to be out before one is made.
  const folders = mac.folders as unknown as { startingPoints(...args: unknown[]): Promise<void> }
  const startingPoints = folders.startingPoints.bind(folders)
  folders.startingPoints = async (...args) => {
    await eventually(() => holds(windows).includes('Log.md'), 10_000)
    return startingPoints(...args)
  }
  const held = during(
    mac,
    () => folderRoom(folderOf(mac) ?? ''),
    async () => {
      check(await eventually(() => holds(windows).includes('Log.md'), 10_000), 'the Windows computer has the folder')
      await windows.vault.trash(windows.vault.file('Team/Log.md'))
      check(await eventually(() => holds(mac).includes('deletedAt'), 10_000), 'the delete is on the Mac before the starting point goes out')
    }
  )
  await mac.folders!.share('Team', pia.accountId, 'write', false)
  check(held(), 'the starting point was held as meant')
  check(await eventually(() => at(pia, 'Plan.md') !== undefined, 10_000), 'the folder is with Pia', files(pia))
  await delay(3_000)
  check(at(pia, 'Log.md') === undefined, 'EXPECTED SAFE: the note deleted for everyone is not with Pia', files(pia))
  await windows.vault.userCreate('Team/From Windows.md', 'new\n')
  check(await eventually(() => at(pia, 'From Windows.md') !== undefined, 5_000), 'EXPECTED SAFE: a note made on the Windows computer later arrives', files(pia))
  await mac.vault.userCreate('Team/From the Mac.md', 'new\n')
  check(await eventually(() => at(pia, 'From the Mac.md') !== undefined, 5_000), 'EXPECTED SAFE: a note made on the Mac later arrives', files(pia))
})

await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
