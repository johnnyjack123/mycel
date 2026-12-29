// Rolling a vault back to a moment, against real devices and a sync server in
// this process: the plan from the history, the gate before anything changes,
// the copy, the changes as every device follows them, a note shared with
// someone, one someone shares in, undoing a rollback, a folder alone, and a
// history compacted past the moment.
//
//   npm run test:rollback
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, finish, slowed, useServer } from './harness.mjs'

const { loadConfig } = await import('../../server/src/config.js')
const { startServer } = await import('../../server/src/server.js')
const { IndexOutOfReach, Rollback, RollbackRefused } = await import('../src/sync/Rollback.js')
const { RoomHistory } = await import('../src/history/RoomHistory.js')
const { NoteHistory } = await import('../src/history/NoteHistory.js')
const { VaultTimeline } = await import('../src/history/Timeline.js')
const { ApiError } = await import('../src/account/api.js')
const { docRoom } = await import('@mycel/shared')

const root = mkdtempSync(join(tmpdir(), 'oc-rollback-selftest-'))
const run = Date.now().toString(36)
const server = await startServer(
  loadConfig({
    HOST: '127.0.0.1',
    PORT: '0',
    MYCEL_DATA_DIR: join(root, 'server'),
    MYCEL_REGISTRATION: 'open',
    MYCEL_JWT_SECRET: 'rollback-selftest-secret-of-32-characters'
  }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const same = (a: Uint8Array | undefined, b: Uint8Array | undefined): boolean => a !== undefined && b !== undefined && Buffer.from(a).equals(Buffer.from(b))
const photo = bytes('photo, as it was '.repeat(200))
const photoLater = bytes('photo, painted over '.repeat(200))
const alt = bytes('another picture '.repeat(150))
const moving = bytes('a picture that moves '.repeat(120))
const one = bytes('picture one '.repeat(90))
const two = bytes('picture two '.repeat(95))

const A1 = new Device(`anna${run}`, true, {
  'Welcome.md': 'hello\n',
  'Projects/Plan.md': 'the plan\n',
  'Projects/Old.md': 'old\n',
  'Keep/Untouched.md': 'untouched\n',
  'Ideas.md': 'ideas\n',
  'A.md': 'I am A\n',
  'B.md': 'I am B\n',
  'Bilder/Foto.png': photo,
  'Bilder/Alt.png': alt,
  'Bilder/Move.png': moving,
  'Bilder/One.png': one,
  'Bilder/Two.png': two
})
const A2 = new Device(`anna${run}`, false)
const B = new Device(`ben${run}`, true)
const devices = [A1, A2, B]
const ok = { label: 'NAS', ok: true }

/** The vault as one device has it, notes and files. */
function snapshot(device: Device): Map<string, string> {
  const found = new Map<string, string>()
  for (const path of device.vault.paths()) found.set(path, device.vault.text(path) ?? '')
  for (const path of device.vault.attachmentPaths()) found.set(path, Buffer.from(device.vault.bytes(path) ?? new Uint8Array()).toString('base64'))
  return found
}

function sameVault(a: Map<string, string>, b: Map<string, string>, prefix = ''): string[] {
  const differ: string[] = []
  for (const [path, content] of a) if (path.startsWith(prefix) && b.get(path) !== content) differ.push(path)
  for (const path of b.keys()) if (path.startsWith(prefix) && !a.has(path)) differ.push(`extra ${path}`)
  return differ
}

try {
  for (const device of devices) check(await device.boot(), `${device.username} starts`)
  // A's second device hears of B's share before A's settings bring B as a contact - the order CI
  // came to (0.9.11): it took the share in under a plain name, with keys that did not open, gave up
  // on them, and its name won on both devices.
  let release = (): void => undefined
  const settingsHeld = new Promise<void>((resolve) => {
    release = resolve
  })
  const unhold = slowed(A2.socket, 'applyFrame', settingsHeld, (registration: { room: string }) => registration.room.startsWith('set:'))
  const code = await (A1.contacts as NonNullable<typeof A1.contacts>).createCode()
  await B.contacts?.redeem(code)
  check(await eventually(() => B.contacts?.name(A1.accountId) !== undefined && A1.contacts?.name(B.accountId) !== undefined), 'A and B are contacts')
  await B.vault.userCreate('From Ben.md', 'written by ben\n')
  check(await eventually(() => B.docText('From Ben.md') === 'written by ben\n'), 'B writes a note')
  const fromBen = B.index?.docIdForPath('From Ben.md') as string
  // And it gets there first: A's first device, which knows B, asks for its shares a moment later.
  const unslow = slowed(A1.api, 'incoming', 2_000)
  await B.sharing?.share(fromBen, A1.accountId, 'write', true)
  check(await eventually(() => A1.vault.text('Shared/From Ben.md') === 'written by ben\n', 15_000), "B's note is shared into A's vault", A1.vault.paths())
  unslow()
  const tries = (): number => (A2.socket as unknown as { registrations: Map<string, { stalls: number }> }).registrations.get(docRoom(fromBen))?.stalls ?? 0
  check(await eventually(() => tries() >= 3, 30_000), "A's second device, not knowing B yet, gives up on the note's keys", tries())
  // Its last try comes six seconds after the third: past it, nothing of its own asks again.
  await delay(7_000)
  check(!A2.vault.paths().some((path) => path.startsWith('Shared/') && path !== 'Shared/From Ben.md'), 'and takes the share in under no name of its own', A2.vault.paths())
  release()
  unhold()
  check(await eventually(() => A2.vault.text('Shared/From Ben.md') === 'written by ben\n', 15_000), 'once B is known there, the note opens', A2.vault.paths())
  check(A1.vault.text('Shared/From Ben.md') === 'written by ben\n' && !A1.vault.paths().includes('Shared/Shared note.md'), 'under its own name on both devices', A1.vault.paths())
  await A1.sharing?.share(A1.index?.docIdForPath('Projects/Plan.md') as string, B.accountId, 'write', true)
  check(await eventually(() => B.vault.text('Shared/Plan.md') === 'the plan\n', 15_000), "and A's plan into B's")
  check(
    await eventually(() => A2.vault.text('Welcome.md') === 'hello\n' && same(A2.vault.bytes('Bilder/Move.png'), moving) && A2.vault.text('Shared/From Ben.md') === 'written by ben\n', 15_000),
    "A's second device has the whole vault"
  )
  await delay(100)
  const before = snapshot(A1)
  const T = Date.now()
  await delay(100)

  // --- what happens after the moment ----------------------------------------------------------
  await A1.vault.userWrite('Welcome.md', 'hello, changed\n')
  await A1.vault.userCreate('New.md', 'a new note\n')
  await A1.vault.trash(A1.vault.file('Projects/Old.md'))
  await A1.vault.userWrite('Projects/Plan.md', 'the plan, changed\n')
  await A1.vault.createFolder('Archive')
  await A1.vault.rename(A1.vault.file('Ideas.md'), 'Archive/Ideas.md')
  await A1.vault.rename(A1.vault.file('A.md'), 'swap.md')
  await A1.vault.rename(A1.vault.file('B.md'), 'A.md')
  await A1.vault.rename(A1.vault.file('swap.md'), 'B.md')
  await A1.vault.userWriteBinary('Bilder/Foto.png', photoLater)
  await A1.vault.trash(A1.vault.file('Bilder/Alt.png'))
  await A1.vault.userCreateBinary('Bilder/New.png', bytes('came later '.repeat(80)))
  await A1.vault.createFolder('Other')
  await A1.vault.rename(A1.vault.file('Bilder/Move.png'), 'Other/Move.png')
  await A1.vault.rename(A1.vault.file('Bilder/One.png'), 'Bilder/swap.png')
  await A1.vault.rename(A1.vault.file('Bilder/Two.png'), 'Bilder/One.png')
  await A1.vault.rename(A1.vault.file('Bilder/swap.png'), 'Bilder/Two.png')
  await B.vault.userWrite('From Ben.md', 'written by ben, and more\n')
  // A folder Ben shares with A after the moment: its note and its file are Ben's to roll back.
  await B.vault.userCreate('Team/Agenda.md', 'agenda\n')
  await B.vault.userCreateBinary('Team/team.png', bytes('the team '.repeat(70)))
  check(await eventually(() => B.docText('Team/Agenda.md') === 'agenda\n'), 'B has a folder with a note and a picture')
  await B.folders?.share('Team', A1.accountId, 'write', false)
  const afterChanges = (device: Device): boolean =>
    device.vault.text('Welcome.md') === 'hello, changed\n' &&
    device.vault.text('New.md') === 'a new note\n' &&
    device.vault.text('Projects/Old.md') === undefined &&
    device.vault.text('Archive/Ideas.md') === 'ideas\n' &&
    device.vault.text('A.md') === 'I am B\n' &&
    same(device.vault.bytes('Bilder/Foto.png'), photoLater) &&
    device.vault.bytes('Bilder/Alt.png') === undefined &&
    device.vault.bytes('Bilder/New.png') !== undefined &&
    same(device.vault.bytes('Other/Move.png'), moving) &&
    same(device.vault.bytes('Bilder/One.png'), two) &&
    same(device.vault.bytes('Bilder/Two.png'), one) &&
    device.vault.text('Shared/From Ben.md') === 'written by ben, and more\n' &&
    device.vault.text('Shared/Team/Agenda.md') === 'agenda\n' &&
    device.vault.bytes('Shared/Team/team.png') !== undefined
  check(await eventually(() => afterChanges(A1) && afterChanges(A2), 20_000), 'A changes notes and files - edits, a new one, a deleted one, renames, swaps - and both devices agree, the swaps included')
  check(await eventually(() => B.vault.text('Shared/Plan.md') === 'the plan, changed\n', 15_000), 'B sees the change of the shared plan')
  await delay(500)
  const changed = snapshot(A1)

  // --- the plan ---------------------------------------------------------------------------------
  const rollback = A1.rollback
  const progress: Array<[number, number]> = []
  const plan = await rollback.plan(T, '', (done, of) => progress.push([done, of]))
  const note = (path: string): (typeof plan.notes)[number] | undefined => plan.notes.find((entry) => entry.pathThen === path || entry.pathNow === path)
  const file = (path: string): (typeof plan.files)[number] | undefined => plan.files.find((entry) => entry.pathThen === path || entry.pathNow === path)
  check(note('Welcome.md')?.text === true && note('Welcome.md')?.textThen === 'hello\n', 'the plan gives a note its text then')
  check(note('New.md')?.trash === true, 'trashes a note that did not exist then')
  check(note('Projects/Old.md')?.revive === true, 'brings back one deleted since')
  check(note('Ideas.md')?.move === true && note('Ideas.md')?.pathNow === 'Archive/Ideas.md', 'moves back one renamed since')
  check(note('A.md')?.move === true && note('B.md')?.move === true, 'and two that swapped names')
  check(note('Projects/Plan.md')?.shared === true && note('Projects/Plan.md')?.text === true, 'names a note shared with others among them')
  check(!note('Keep/Untouched.md') && !plan.notes.some((entry) => entry.pathNow?.startsWith('Shared/')), 'leaves out what did not change, and what someone else shares in')
  check(plan.foreignKept >= 1 && plan.outOfReach.length === 0, 'counts what others share as left alone; nothing is out of reach', { foreignKept: plan.foreignKept, outOfReach: plan.outOfReach })
  check(
    !note('Shared/Team/Agenda.md') && !file('Shared/Team/team.png'),
    "leaves someone else's shared folder alone, its files too",
    plan.files.filter((entry) => (entry.pathNow ?? entry.pathThen)?.startsWith('Shared/'))
  )
  check(file('Bilder/Foto.png')?.content === true, 'gives a file its content then')
  check(file('Bilder/Alt.png')?.revive === true && file('Bilder/New.png')?.trash === true, 'brings back a file deleted since and trashes one that came later')
  check(file('Bilder/Move.png')?.move === true && file('Bilder/One.png')?.move === true, 'and moves back one that moved, and two that swapped')
  check(progress.length > 1 && progress.at(-1)?.[0] === progress.at(-1)?.[1], 'and says how far reading the history got')
  check(snapshot(A1).size === changed.size && sameVault(changed, snapshot(A1)).length === 0, 'planning changes nothing')

  // --- the Time Machine's timeline -------------------------------------------------------------------
  {
    const keys = A1.keys as NonNullable<typeof A1.keys>
    const timeline = await VaultTimeline.load({ api: A1.api, vaultId: keys.vaultId, indexCrypto: keys.indexCrypto() })
    const livePaths = (past: ReturnType<typeof timeline.stateAt>): string[] =>
      [...past.notes.values(), ...past.files.values()]
        .filter((entry) => !entry.deletedAt)
        .map((entry) => entry.path)
        .sort()
    const sorted = (paths: Iterable<string>): string[] => Array.from(paths).sort()
    check(JSON.stringify(livePaths(timeline.stateAt(T))) === JSON.stringify(sorted(before.keys())), 'the timeline knows every note and file the vault had at a moment', {
      then: livePaths(timeline.stateAt(T)),
      before: sorted(before.keys())
    })
    const ticks = timeline.ticks()
    const latest = ticks.at(-1) as NonNullable<(typeof ticks)[number]>
    check(
      ticks.length === 1 && latest.last >= T && JSON.stringify(livePaths(timeline.stateAt(latest.at))) === JSON.stringify(sorted(changed.keys())),
      "changes less than five minutes apart are one tick, which shows the vault after them",
      { ticks, at: livePaths(timeline.stateAt(latest.at)), now: sorted(changed.keys()) }
    )
    const fine = timeline.ticks('', 1)
    check(
      fine.length > 1 && fine.every((tick, i) => tick.last <= tick.at && (i === 0 || (fine[i - 1] as typeof tick).at < tick.from)),
      'with a shorter pause there are more ticks, in order, each showing the state after its changes and before the next',
      fine
    )
    const archive = timeline.ticks('Archive', 1)
    // The server's times of a note's edits are rounded down to the minute, and here it moved in within the minute of the moment.
    check(
      archive.some((tick) => tick.from > T) && archive.every((tick) => tick.last >= T - (T % 60_000)),
      "a folder's ticks are when something in it changed - here a note moved in after the moment",
      archive
    )
    check(timeline.ticks('Keep', 1).every((tick) => tick.last < T), 'and a folder nothing changed in since has no tick after it')
    const ideas = A1.index?.docIdForPath('Archive/Ideas.md') as string
    check(timeline.pathAt(ideas, T) === 'Ideas.md' && timeline.pathAt(ideas, Date.now()) === 'Archive/Ideas.md', 'it knows where a note was at a moment')
    const welcome = A1.index?.docIdForPath('Welcome.md') as string
    // To the minute: the server's times say no more.
    check(timeline.editedAfter(welcome, T) && !timeline.editedAfter(welcome, Date.now() + 120_000), "and, from the server's minutes, whether a note was edited after it")

    const history = new NoteHistory(A1.api, docRoom(welcome), keys.ownDocCrypto(welcome), 1)
    await history.load()
    const texts = [history.textAtTime(T), history.textAtTime(Date.now()), history.textAtTime(T)]
    check(texts.join('|') === 'hello\n|hello, changed\n|hello\n', "a note's text at a moment, forward and back again", texts)
    const noteTicks = history.ticks()
    check(
      noteTicks.length >= 2 && history.textAtTime((noteTicks.at(-1) as (typeof noteTicks)[number]).at) === 'hello, changed\n',
      "a note's ticks are its versions, the last one its text now",
      noteTicks
    )
    history.destroy()
  }
  {
    // The server lists the notes it saw change since the moment; the others stayed
    // where they were and are not read. Same clock here, so no margin for it.
    A1.rollbackClockMarginMs = 0
    const listed: Array<[number, number]> = []
    const lean = await A1.rollback.plan(T, '', (done, of) => listed.push([done, of]))
    A1.rollbackClockMarginMs = undefined
    const shape = (p: typeof plan): string =>
      JSON.stringify({
        notes: p.notes.map((entry) => [entry.docId, entry.pathThen, entry.pathNow, entry.trash, entry.revive, entry.move, entry.text, entry.textThen]),
        files: p.files.map((entry) => [entry.fileId, entry.trash, entry.revive, entry.move, entry.content]),
        outOfReach: p.outOfReach.length
      })
    const readAll = progress.at(-1)?.[1] ?? 0
    const readLean = listed.at(-1)?.[1] ?? 0
    check(shape(lean) === shape(plan) && readLean < readAll, 'the same plan, reading only the notes the server saw change since', { readAll, readLean })
  }

  // --- the gate -------------------------------------------------------------------------------------
  const refused = await rollback.apply(plan, { backups: [{ label: 'NAS', ok: false, error: 'the disk is full' }] }).then(
    () => null,
    (error: unknown) => error
  )
  check(refused instanceof RollbackRefused && /NAS/.test((refused as Error).message), 'a backup that failed stops the rollback', refused)
  check(sameVault(changed, snapshot(A1)).length === 0 && A1.settings?.rollbacks().length === 0, 'before anything changes or is recorded')
  const servers = { servers: () => [{ routeId: 'r', label: 'NAS' }], backUpFresh: async () => ({ ok: true }) }
  const backups = await rollback.backUpFirst(servers)
  check(backups.length === 1 && backups[0]?.ok === true, 'a fresh backup on every backup server comes first')

  // --- rolling back -----------------------------------------------------------------------------------
  const steps: string[] = []
  const outcome = await rollback.apply(plan, { backups }, (message) => steps.push(message))
  check(outcome.problems.length === 0 && outcome.record.state === 'done', 'the rollback goes through', outcome.problems)
  const asBefore = (device: Device): string[] =>
    sameVault(before, snapshot(device)).filter(
      (path) => !path.includes('Shared/From Ben.md') && !path.startsWith('extra Shared/Team/') && !path.startsWith('extra Archive') && !path.startsWith('extra Other')
    )
  check(await eventually(() => asBefore(A1).length === 0, 15_000), 'the vault is as it was then - notes, names, files', asBefore(A1))
  check(A1.vault.text('Shared/From Ben.md') === 'written by ben, and more\n', "what someone else shares in stays as it is now")
  check(await eventually(() => asBefore(A2).length === 0 && A2.vault.text('Shared/From Ben.md') === 'written by ben, and more\n', 20_000), 'the other device follows', asBefore(A2))
  check(await eventually(() => B.vault.text('Shared/Plan.md') === 'the plan\n', 15_000), 'and so does the person the plan is shared with')
  check(await eventually(() => B.vault.text('From Ben.md') === 'written by ben, and more\n'), "and B's own note is untouched")
  {
    const copied = A1.vault.adapter
    const dir = outcome.copy
    check(
      copied.files.get(`${dir}/Welcome.md`) === 'hello, changed\n' &&
        copied.files.get(`${dir}/New.md`) === 'a new note\n' &&
        same(copied.binaries.get(`${dir}/Bilder/Foto.png`), photoLater) &&
        copied.files.get(`${dir}/rollback.json`)?.includes('"to"') === true,
      'the copy in the plugin folder holds what changed and what went, as it was before',
      Array.from(copied.files.keys()).filter((key) => key.startsWith(dir))
    )
  }
  check(A1.trash?.list().some((item) => item.path === 'New.md') === true, 'the note that came later is in the trash, restorable')
  check(await eventually(() => A2.settings?.rollbacks()[0]?.state === 'done'), 'and every device sees the rollback recorded')
  check(steps.some((step) => step.startsWith('Copying')) && steps.some((step) => step.startsWith('Changing')), 'it says what it is doing')

  // --- undoing it ----------------------------------------------------------------------------------------
  await delay(300)
  const record = A1.settings?.rollbacks()[0] as NonNullable<ReturnType<NonNullable<typeof A1.settings>['rollbacks']>[number]>
  const undoPlan = await A1.rollback.plan(record.startedAt - 1)
  const undone = await A1.rollback.apply(undoPlan, { backups })
  const asChanged = (device: Device): string[] =>
    sameVault(changed, snapshot(device)).filter((path) => !path.startsWith('extra Projects/Old (') && !path.includes('Shared/From Ben.md'))
  check(undone.problems.length === 0, 'undoing the rollback goes through', undone.problems)
  check(await eventually(() => asChanged(A1).length === 0, 15_000), 'and the vault is as it was before the rollback', asChanged(A1))
  check(await eventually(() => asChanged(A2).length === 0, 20_000), 'on every device', asChanged(A2))

  // --- a folder alone ---------------------------------------------------------------------------------------
  await delay(100)
  const T2 = Date.now()
  await delay(100)
  await A1.vault.userWrite('Projects/Plan.md', 'the plan, changed again\n')
  await A1.vault.userCreate('Projects/Later.md', 'later\n')
  await A1.vault.userWrite('Welcome.md', 'hello, outside the folder\n')
  check(await eventually(() => A2.vault.text('Projects/Later.md') === 'later\n' && A2.vault.text('Welcome.md') === 'hello, outside the folder\n', 15_000), 'A changes notes in a folder and outside it')
  await delay(300)
  const folderPlan = await A1.rollback.plan(T2, 'Projects')
  check(
    folderPlan.notes.every((entry) => (entry.pathNow ?? entry.pathThen ?? '').startsWith('Projects/')) && folderPlan.notes.length === 2,
    'rolling back a folder plans only what lies in it',
    folderPlan.notes.map((entry) => entry.pathNow)
  )
  await A1.rollback.apply(folderPlan, { backups: [ok] })
  check(
    await eventually(() => A1.vault.text('Projects/Plan.md') === 'the plan, changed\n' && A1.vault.text('Projects/Later.md') === undefined),
    'its notes go back'
  )
  check(A1.vault.text('Welcome.md') === 'hello, outside the folder\n', 'and nothing outside it changes')

  // --- written after the lock was taken: kept (0.8.16) -------------------------------------------------------
  {
    await A1.vault.userCreate('Lines/Lines.md', 'one\ntwo\nthree\n')
    check(await eventually(() => A2.vault.text('Lines/Lines.md') === 'one\ntwo\nthree\n', 15_000), 'A writes a note of three lines')
    await delay(300)
    const T4 = Date.now()
    await delay(300)
    await A1.vault.userWrite('Lines/Lines.md', 'one\nTWO\nthree\n')
    check(await eventually(() => A2.vault.text('Lines/Lines.md') === 'one\nTWO\nthree\n', 15_000), 'and changes it')
    await delay(300)
    // The Time Machine locks the vault here; the other device lifts the lock and writes on.
    const lockedAt = Date.now()
    await delay(300)
    await A2.vault.userWrite('Lines/Lines.md', 'one\nTWO\nthree\nfour, after the lock\n')
    check(await eventually(() => A1.vault.text('Lines/Lines.md') === 'one\nTWO\nthree\nfour, after the lock\n', 15_000), 'the other device writes after the lock was taken')
    await delay(300)
    const linesPlan = await A1.rollback.plan(T4, 'Lines', undefined, lockedAt)
    const planned = linesPlan.notes.find((entry) => entry.pathNow === 'Lines/Lines.md')
    check(planned?.textThen === 'one\ntwo\nthree\n' && planned.textBase === 'one\nTWO\nthree\n', 'the plan knows what the note said then and when the lock was taken', planned)
    const kept = await A1.rollback.apply(linesPlan, { backups: [ok] })
    check(
      kept.merged.includes('Lines/Lines.md') && (await eventually(() => A1.vault.text('Lines/Lines.md') === 'one\ntwo\nthree\nfour, after the lock\n')),
      'the rollback takes back what came before the lock and keeps what was written after it',
      { merged: kept.merged, text: A1.vault.text('Lines/Lines.md') }
    )
    check(await eventually(() => A2.vault.text('Lines/Lines.md') === 'one\ntwo\nthree\nfour, after the lock\n', 15_000), 'everywhere')
  }

  // --- the Time Machine after a restore ----------------------------------------------------------------------
  {
    const keys = A1.keys as NonNullable<typeof A1.keys>
    const store = A1.store as NonNullable<typeof A1.store>
    const welcome = A1.index?.docIdForPath('Welcome.md') as string
    await store.restore(welcome, 'hello\n')
    check(
      (await store.currentText(welcome)) === 'hello\n' && A1.vault.text('Welcome.md') === 'hello, outside the folder\n',
      'right after a restore, what a note says now is the restored text, before its file follows'
    )
    check(await eventually(() => A1.vault.text('Welcome.md') === 'hello\n'), 'which it then does')
    check(await store.whenSent(welcome, 10_000), 'the restore reaches the server')
    const history = new NoteHistory(A1.api, docRoom(welcome), keys.ownDocCrypto(welcome), 1)
    await history.load()
    const timeline = await VaultTimeline.load({ api: A1.api, vaultId: keys.vaultId, indexCrypto: keys.indexCrypto() })
    check(
      timeline.editedAfter(welcome, T) && history.textAtTime(T) === (await store.currentText(welcome)),
      "restored to what it said at a moment, the note took changes since by the server's minutes, and its text then is its text now",
      { then: history.textAtTime(T), now: await store.currentText(welcome) }
    )
    const ticks = history.ticks()
    check(
      history.textAtTime((ticks.at(-1) as (typeof ticks)[number]).at) === history.latestText() && history.latestText() === 'hello\n',
      "the newest of a note's ticks is what it says now"
    )
    // A change of the note's document that leaves its text alone.
    const handle = await store.handle(welcome)
    await delay(10)
    handle.doc.getMap('selftest').set('touched', true)
    check(await store.whenSent(welcome, 10_000), "a change beside the note's text reaches the server")
    await history.load()
    check(history.ticks().length === ticks.length, 'and is no version of its own: the text stayed as it was', { before: ticks, after: history.ticks() })
    history.destroy()
  }

  // --- a history compacted past the moment ----------------------------------------------------------------------
  await delay(300)
  const T3 = Date.now()
  await delay(100)
  await A1.vault.userWrite('Keep/Untouched.md', 'touched at last\n')
  check(await eventually(() => A2.vault.text('Keep/Untouched.md') === 'touched at last\n'), 'A edits one more note')
  await delay(300)
  const untouched = A1.index?.docIdForPath('Keep/Untouched.md') as string
  const compactor = A1.compactor as unknown as { compact(room: string, cutoff: number): Promise<boolean> }
  const compactingAt = Date.now()
  check(await compactor.compact(docRoom(untouched), Date.now() + 1_000), "the owner's device compacts that note's history")
  const history = await RoomHistory.load(A1.api, docRoom(untouched), (A1.keys as NonNullable<typeof A1.keys>).ownDocCrypto(untouched))
  // The edit came 300 ms before the compaction.
  check(history.reach > T3 && history.reach < compactingAt - 200, "the snapshot carries the time of the newest change it holds, not when it was made", { reach: history.reach, T3, compactingAt })
  const partly = await A1.rollback.plan(T3)
  check(partly.outOfReach.some((entry) => entry.path === 'Keep/Untouched.md'), 'a rollback to before it finds that note out of reach', partly.outOfReach)
  const notWithout = await A1.rollback.apply(partly, { backups: [ok] }).then(
    () => null,
    (error: unknown) => error
  )
  check(notWithout instanceof RollbackRefused, 'and goes on only when the person agrees to leave it as it is')
  const without = await A1.rollback.apply(partly, { backups: [ok], withoutOutOfReach: true })
  check(without.problems.length === 0 && A1.vault.text('Keep/Untouched.md') === 'touched at last\n', 'then it leaves that note alone')

  // --- a shared folder renamed, and rolled back (audit 14, M2) -------------------------------------
  // Taken for a folder left empty by its notes going one by one, every share in it ended with it.
  {
    await A1.vault.userCreate('Crew/Hub.md', 'hub\n')
    await A1.vault.userCreate('Crew/Log.md', 'log\n')
    await A1.vault.userCreateBinary('Crew/plan.png', bytes('crew plan '.repeat(60)))
    await A1.vault.userCreate('Crew idea.md', 'an idea\n')
    check(await eventually(() => A1.docText('Crew/Log.md') === 'log\n' && A2.vault.text('Crew idea.md') === 'an idea\n'), 'folder: one with two notes and a picture')
    await delay(500)
    const unshared = Date.now()
    await delay(300)
    await A1.vault.renameFolder('Crew', 'Band')
    check(await eventually(() => A2.vault.text('Band/Log.md') === 'log\n'), 'folder: renamed')
    await A1.folders?.share('Band', B.accountId, 'write', false)
    const theirs = (path: string): boolean => {
      const id = B.index?.docIdForPath(path)
      return id !== undefined && B.index?.entry(id)?.owner === A1.accountId
    }
    check(await eventually(() => theirs('Shared/Band/Hub.md') && theirs('Shared/Band/Log.md') && B.vault.bytes('Shared/Band/plan.png') !== undefined, 20_000), 'folder: and shared with B', B.vault.paths())
    await delay(1_000)
    const then = Date.now()
    await delay(300)
    await A1.vault.rename(A1.vault.file('Crew idea.md'), 'Band/Idea.md')
    check(await eventually(() => theirs('Shared/Band/Idea.md'), 15_000), 'folder: a note moved into it since')
    await A1.vault.renameFolder('Band', 'Group')
    check(await eventually(() => A2.vault.text('Group/Idea.md') === 'an idea\n'), 'folder: and the folder renamed again')
    await delay(1_000)
    const place = (device: Device): string | undefined => device.index?.liveFolders().find(({ folder }) => !folder.owner)?.folder.path

    A1.rollbackClockMarginMs = 0
    const back = await A1.rollback.plan(then)
    check(JSON.stringify(back.folders.map(({ from, to }) => [from, to])) === '[["Group","Band"]]', 'folder: a rollback says that it moves back', back.folders)
    check(back.leaving.join() === 'Group/Idea.md', 'folder: and which note leaves it, its share ending', back.leaving)
    const alone = await A1.rollback.plan(then, 'Group')
    check(alone.folders[0]?.to === 'Band' && alone.leaving.join() === 'Group/Idea.md', 'folder: rolled back alone, the same', { folders: alone.folders, leaving: alone.leaving })
    const part = await A1.rollback.plan(then, 'Archive')
    check(part.folders.length === 0 && part.leaving.length === 0, 'folder: a rollback of another folder moves it nowhere', part.folders)
    const news = A1.folderNews.length
    const started = Date.now() - 1
    const done = await A1.rollback.apply(back, { backups: [ok] })
    check(done.problems.length === 0 && place(A1) === 'Band' && A1.vault.text('Crew idea.md') === 'an idea\n', 'folder: rolled back', { problems: done.problems, place: place(A1), paths: A1.vault.paths() })
    check(await eventually(() => place(A2) === 'Band' && A2.vault.text('Band/Hub.md') === 'hub\n'), 'folder: on the other device too', place(A2))
    check(await eventually(() => B.index?.docIdForPath('Shared/Band/Idea.md') === undefined || !theirs('Shared/Band/Idea.md'), 15_000), 'folder: the note that was not in it then is shared no more')
    await delay(2_000)
    check(theirs('Shared/Band/Hub.md') && theirs('Shared/Band/Log.md'), 'folder: the others are, as before', { theirs: B.vault.paths(), news: A1.folderNews.slice(news) })
    await A2.vault.userCreate('Band/Later.md', 'later\n')
    await B.vault.userCreate('Shared/Band/From B.md', 'from b\n')
    check(await eventually(() => B.vault.text('Shared/Band/Later.md') === 'later\n' && A1.vault.text('Band/From B.md') === 'from b\n', 15_000), 'folder: and what either adds reaches the other', { a: A1.vault.paths(), b: B.vault.paths() })

    const undo = await A1.rollback.plan(started)
    check(JSON.stringify(undo.folders.map(({ from, to }) => [from, to])) === '[["Band","Group"]]', 'folder: the rollback undone moves it once more', undo.folders)
    const before = await A1.rollback.plan(unshared)
    check(
      before.folders.length === 0 && before.leaving.includes('Band/Hub.md') && before.leaving.includes('Band/Log.md'),
      'folder: back to before it was shared, it goes nowhere, and its notes leaving it are named',
      { folders: before.folders, leaving: before.leaving }
    )

    // A private folder at its old place would be a shared one from then on (audit 15, M3).
    await A1.vault.renameFolder('Band', 'Quartet')
    await delay(1_000)
    await A1.vault.userCreate('Band/Mine.md', 'mine alone\n')
    await delay(1_000)
    const over = await A1.rollback.plan(then, 'Quartet')
    check(over.folders.length === 0 && over.leaving.includes('Quartet/Hub.md'), 'folder: nor does it go onto a private one made at its old place', { folders: over.folders, leaving: over.leaving })
    const whole = await A1.rollback.plan(then)
    check(JSON.stringify(whole.folders.map(({ from, to }) => [from, to])) === '[["Quartet","Band"]]', 'folder: unless what is private there goes with the rollback', whole.folders)

    await A1.vault.trash(A1.vault.file('Band/Mine.md'))
    await A1.vault.userCreate('Band/Other.md', 'another band\n')
    await A1.folders?.share('Band', B.accountId, 'write', false)
    check(await eventually(() => B.vault.paths().some((path) => path.endsWith('/Other.md')), 15_000), 'folder: another one shared, where it was once', B.vault.paths())
    const clash = await A1.rollback.plan(then, 'Quartet')
    check(clash.folders.length === 0 && clash.leaving.includes('Quartet/Hub.md'), 'folder: two never go to one place: it stays, and its notes leaving it are named', { folders: clash.folders, leaving: clash.leaving })
    A1.rollbackClockMarginMs = undefined
  }

  await A1.vault.userCreate('Newest.md', 'the newest\n')
  check(await eventually(() => A2.vault.text('Newest.md') === 'the newest\n'), 'and adds a note, which changes the index')
  await delay(300)
  const everything = A1.compactor as unknown as { run(): Promise<number> }
  A1.retentionDays = 1e-9
  check((await everything.run()) > 0, 'the whole history compacted')
  const outOfReach = await A1.rollback.plan(T3).then(
    () => null,
    (error: unknown) => error
  )
  check(outOfReach instanceof IndexOutOfReach && (outOfReach as InstanceType<typeof IndexOutOfReach>).reach > T3, 'a moment before the index history says how far it reaches instead', outOfReach)
} catch (error) {
  check(false, 'the scenario ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close().catch(() => undefined)
  await delay(100)
  if (failures.length === 0) rmSync(root, { recursive: true, force: true })
  else console.log(`kept for a look: ${root}`)
}

finish()
