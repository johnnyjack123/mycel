// Notes and files moved or deleted while the sync was stopped on a device (1.0.7, `sync/Moves.ts`, docs/MOVES.md): found
// at the start by name and asked about, held meanwhile - nothing pulled back, nothing taken in -, then carried out as the
// event that never came: one note at the place chosen, merged three ways; deleted for everyone; brought back. And the same
// matching in the window of a device new to the vault. Besides, renames and deletes another device made, that no note
// comes back from (1.1.12): made while this one was off, or as something is written at the old place. And a shared folder
// gone as a whole, asked about once (1.1.18). The server runs in this process, on a port and in a directory of its own.
//
//   npm run test:moves
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, PLUGIN_DIR, useServer } from './harness.mjs'

const { loadConfig } = await import('../../server/src/config.js')
const { startServer } = await import('../../server/src/server.js')
const { alikeLines } = await import('../src/sync/Moves.js')

const root = mkdtempSync(join(tmpdir(), 'oc-moves-selftest-'))
const server = await startServer(
  loadConfig({
    HOST: '127.0.0.1',
    PORT: '0',
    MYCEL_DATA_DIR: root,
    MYCEL_REGISTRATION: 'open',
    MYCEL_JWT_SECRET: 'moves-selftest-secret-of-32-characters!'
  }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const name = `mv${run}`
const PIC = new Uint8Array([7, 7, 7, 1, 2, 3])
const PLAN = 'Plan\nfirst step\nsecond step\nthird step\n'
const devices: Device[] = []

/** The live notes of a device's index whose name is `name`, by path. */
const notesNamed = (device: Device, file: string): string[] =>
  (device.index?.live() ?? []).filter(({ entry }) => entry.path.endsWith(`/${file}`) || entry.path === file).map(({ entry }) => entry.path).sort()
const has = (device: Device, path: string): boolean => device.vault.getAbstractFileByPath(path) !== null
const textOf = (device: Device, path: string): string | undefined => device.vault.text(path)

async function folder(device: Device, path: string): Promise<void> {
  if (!device.vault.getAbstractFileByPath(path)) await device.vault.createFolder(path)
}

/** What the sync does not see: the device stopped, the file moved as a file manager would. */
async function moveUnseen(device: Device, from: string, to: string): Promise<void> {
  const file = device.vault.getAbstractFileByPath(from)
  if (!file) throw new Error(`${from} is not there`)
  await device.vault.rename(file as never, to)
}

/**
 * Notes renamed and deleted on another device, with an account of its own next to everything below. A start read the
 * files before it carried out the renames, and took each file at its old place for a new note: it came back there,
 * on every device.
 */
async function elsewhere(): Promise<void> {
  const account = `el${run}`
  const D = new Device(account, true, {
    'Off.md': 'off\n',
    'Off, written.md': 'one\ntwo\n',
    'This.md': 'this\n',
    'That.md': 'that\n',
    'Folder/In it.md': 'in it\n',
    'off.png': PIC,
    'Late.md': 'one\n',
    'Written.md': 'one\n',
    'Dropped.md': 'one\n',
    'Dropped 2.md': 'one\n'
  })
  const E = new Device(account, false, {})
  devices.push(D, E)
  check((await D.boot()) && (await E.boot()), 'elsewhere: two devices start')
  const places = (device: Device): string => [...device.vault.paths(), ...device.vault.attachmentPaths()].sort().join(' | ')
  const same = async (expected: string, what: string): Promise<void> => {
    check(await eventually(() => places(D) === expected && places(E) === expected, 10_000), what, [places(D), places(E)])
    // A note taken for new comes back a moment later.
    await delay(700)
    check(places(D) === expected && places(E) === expected, `${what}, and it stays so`, [places(D), places(E)])
  }
  check(await eventually(() => places(E) === places(D) && textOf(E, 'Off, written.md') === 'one\ntwo\n'), 'elsewhere: with the same vault')
  await delay(500)

  await E.shutdown()
  await D.vault.rename(D.vault.file('Off.md'), 'Off 2.md')
  await D.vault.rename(D.vault.file('Off, written.md'), 'Off, written 2.md')
  await D.vault.rename(D.vault.file('off.png'), 'off 2.png')
  await D.vault.rename(D.vault.file('This.md'), 'Aside.md')
  await D.vault.rename(D.vault.file('That.md'), 'This.md')
  await D.vault.rename(D.vault.file('Aside.md'), 'That.md')
  await folder(D, 'Elsewhere')
  await D.vault.rename(D.vault.file('Folder/In it.md'), 'Elsewhere/In it.md')
  E.vault.offlineWrite('Off, written.md', 'one\ntwo\nwritten while off\n')
  await delay(500)
  check(await E.boot(), 'elsewhere: the other device starts again, after renames it did not see')
  await same(
    'Dropped 2.md | Dropped.md | Elsewhere/In it.md | Late.md | Off 2.md | Off, written 2.md | That.md | This.md | Written.md | off 2.png',
    'renamed while a device was off: once on each, at the new places'
  )
  check([D, E].every((device) => textOf(device, 'This.md') === 'that\n' && textOf(device, 'That.md') === 'this\n'), 'two that swapped their names have swapped them')
  check(
    await eventually(() => [D, E].every((device) => textOf(device, 'Off, written 2.md') === 'one\ntwo\nwritten while off\n')),
    'and what was written into one meanwhile is in it',
    [textOf(D, 'Off, written 2.md'), textOf(E, 'Off, written 2.md')]
  )

  /** The next call of a method a moment later, and `before` in that moment: the index is ahead of the files. */
  const late = (target: object, method: string, before: () => Promise<void> | void): void => {
    const methods = target as Record<string, (...args: unknown[]) => Promise<unknown>>
    const real = methods[method]?.bind(target)
    methods[method] = async (...args) => {
      delete methods[method]
      await before()
      await delay(300)
      return real?.(...args)
    }
  }
  // The plugin's own write, reported by Obsidian only once the index has moved the note on.
  late(E.vault, 'rename', () => void E.store?.onModify(E.vault.file('Late.md')))
  await D.vault.rename(D.vault.file('Late.md'), 'Late 2.md')
  await same(
    'Dropped 2.md | Dropped.md | Elsewhere/In it.md | Late 2.md | Off 2.md | Off, written 2.md | That.md | This.md | Written.md | off 2.png',
    'a write reported at the old place while the rename arrives: no second note'
  )
  late(E.vault, 'rename', () => E.vault.modify(E.vault.file('Written.md'), 'one\nwritten meanwhile\n'))
  await D.vault.rename(D.vault.file('Written.md'), 'Written 2.md')
  check(
    await eventually(() => [D, E].every((device) => textOf(device, 'Written 2.md') === 'one\nwritten meanwhile\n' && !has(device, 'Written.md'))),
    'and what the person wrote there in that moment goes along',
    [textOf(D, 'Written 2.md'), textOf(E, 'Written 2.md'), places(E)]
  )
  late(E.fileManager, 'trashFile', () => void E.store?.onModify(E.vault.file('Dropped.md')))
  await D.vault.trash(D.vault.file('Dropped.md'))
  await same(
    'Dropped 2.md | Elsewhere/In it.md | Late 2.md | Off 2.md | Off, written 2.md | That.md | This.md | Written 2.md | off 2.png',
    'the same as a delete arrives: the note stays gone'
  )
  late(E.vault, 'read', () => E.vault.modify(E.vault.file('Dropped 2.md'), 'one\nwritten meanwhile\n'))
  await D.vault.trash(D.vault.file('Dropped 2.md'))
  check(
    await eventually(() => [D, E].every((device) => textOf(device, 'Dropped 2.md') === 'one\nwritten meanwhile\n')),
    'written into while the delete arrives: the note stays, with what was written, on both',
    [textOf(D, 'Dropped 2.md'), textOf(E, 'Dropped 2.md')]
  )
}

/**
 * A start stopped before the server answered - Mycel updated, or its sync restarted, right after Obsidian started (1.2.0,
 * found in Obsidian itself). What the device had agreed on was read only once the index had come, and the stop saved it
 * unread: moves were no longer asked about, and notes deleted elsewhere came back for everyone.
 */
async function cutShort(): Promise<void> {
  const account = `cs${run}`
  const D = new Device(account, true, { 'Stays.md': 'stays\n', 'Goes.md': 'goes\n', 'goes.png': PIC, 'Old/Moved.md': 'one\ntwo\nthree\n', 'Old/moved.png': new Uint8Array([4, 4, 4, 9]) })
  const E = new Device(account, false, {})
  devices.push(D, E)
  const places = (device: Device): string => [...device.vault.paths(), ...device.vault.attachmentPaths()].sort().join(' | ')
  check((await D.boot()) && (await E.boot()), 'cut short: two devices start')
  check(await eventually(() => places(E) === places(D)), 'cut short: with the same vault', [places(D), places(E)])
  await delay(700)
  await D.shutdown()
  await E.vault.trash(E.vault.file('Goes.md'))
  await E.vault.trash(E.vault.file('goes.png'))
  await folder(D, 'New')
  await moveUnseen(D, 'Old/Moved.md', 'New/Moved.md')
  await moveUnseen(D, 'Old/moved.png', 'New/moved.png')
  await delay(700)

  // But for what was deleted elsewhere: one of these starts may get as far as carrying that out.
  const agreed = async (): Promise<string> => {
    const read = async (file: string): Promise<string[]> => Object.values(JSON.parse(await D.pluginAdapter.read(`${PLUGIN_DIR}/${file}`)) as Record<string, { path: string }>).map(({ path }) => path)
    return [...(await read('state.json')), ...(await read('attachments.json'))].filter((path) => !/^goes/i.test(path)).sort().join(' | ')
  }
  const before = await agreed()
  // Stopped as soon as it began, and a little further on each time.
  for (const after of [0, 0, 1, 3, 10]) {
    const last = D.sync
    const starting = D.boot().catch(() => false)
    while (D.sync === last) await new Promise((resolve) => setImmediate(resolve))
    if (after > 0) await delay(after)
    await D.shutdown()
    await starting
  }
  check((await agreed()) === before, 'cut short: a start stopped before the index came leaves what the device had agreed on', [before, await agreed()])

  D.moveAnswer = (question) => (question.candidates[0] ? { kind: 'moved', to: question.candidates[0].path, keep: 'here' } : null)
  check(await D.boot(), 'cut short: the device starts for good')
  check(D.moveQuestions.at(-1)?.length === 2, 'cut short: and asks about the note and the picture moved meanwhile', D.moveQuestions.at(-1))
  await D.movesSettled
  const expected = 'New/Moved.md | New/moved.png | Stays.md'
  check(await eventually(() => places(D) === expected && places(E) === expected, 10_000), 'cut short: moved on both, and nothing deleted came back', [places(D), places(E)])
  await delay(700)
  check(places(D) === expected && places(E) === expected, 'cut short: and it stays so', [places(D), places(E)])
}

/**
 * Names one device gives that the other cannot (audit 12, M2): `What now?.md`, made on a Mac, is none on Windows or
 * Android. The note and the file keep their old name there and go on syncing; renamed there, they are renamed for everyone.
 */
async function names(): Promise<void> {
  const account = `nm${run}`
  const mac = new Device(account, true, { 'What now.md': 'one\n', 'Plan.md': 'plan\n', 'pic.png': PIC, 'Gone.md': 'gone\n' })
  const windows = new Device(account, false, {})
  devices.push(mac, windows)
  const refused = /[?:]/
  const vault = windows.vault as unknown as Record<string, (...args: never[]) => Promise<unknown>>
  let tries = 0
  for (const [method, at] of [['rename', 1], ['create', 0], ['createBinary', 0], ['createFolder', 0]] as const) {
    const real = vault[method]?.bind(windows.vault) as (...args: unknown[]) => Promise<unknown>
    vault[method] = (async (...args: unknown[]) => {
      if (!refused.test(String(args[at]))) return real(...args)
      tries += 1
      throw new Error(`EINVAL: invalid argument, ${method} '${String(args[at])}'`)
    }) as never
  }
  const { notices } = await import('../src/notices.js')
  const told = (words: string): number => notices.list().filter((entry) => entry.text.includes(words)).length
  const places = (device: Device): string => [...device.vault.paths(), ...device.vault.attachmentPaths()].sort().join(' | ')
  check((await mac.boot()) && (await windows.boot()), 'names: two devices start')
  check(await eventually(() => places(windows) === places(mac) && textOf(windows, 'Gone.md') === 'gone\n'), 'names: with the same vault')
  await delay(500)

  await mac.vault.rename(mac.vault.file('What now.md'), 'What now?.md')
  await mac.vault.rename(mac.vault.file('pic.png'), 'Pic: one.png')
  await mac.vault.rename(mac.vault.file('Gone.md'), 'Gone?.md')
  check(
    await eventually(() => told('2 notes were renamed on another device to names this device could not give') === 1 && told('"pic.png" was renamed to "Pic: one.png"') === 1),
    'names this device cannot give: said once, those of one moment together (audit 13)',
    notices.list().map((entry) => entry.text).filter((text) => text.includes('could not give'))
  )
  await windows.vault.userWrite('What now.md', 'one\nwritten on Windows\n')
  check(await eventually(() => textOf(mac, 'What now?.md') === 'one\nwritten on Windows\n'), 'the note syncs on under its old name: out', textOf(mac, 'What now?.md'))
  await mac.vault.userWrite('What now?.md', 'one\nwritten on Windows\nand on the Mac\n')
  check(await eventually(() => textOf(windows, 'What now.md') === 'one\nwritten on Windows\nand on the Mac\n'), 'and in', textOf(windows, 'What now.md'))
  const [out, back] = [new Uint8Array([1, 2, 3, 4]), new Uint8Array([4, 3, 2, 1, 0])]
  await windows.vault.userWriteBinary('pic.png', out)
  check(await eventually(() => String(mac.vault.bytes('Pic: one.png')) === String(out)), 'the picture too: out', mac.vault.bytes('Pic: one.png'))
  await mac.vault.userWriteBinary('Pic: one.png', back)
  check(await eventually(() => String(windows.vault.bytes('pic.png')) === String(back)), 'and in', windows.vault.bytes('pic.png'))
  check(windows.store?.noteState(windows.vault.file('What now.md') as never) === 'synced', 'its cloud says so', windows.store?.noteState(windows.vault.file('What now.md') as never))

  // The old name given to another note meanwhile: that one has to come here too.
  await mac.vault.userCreate('What now.md', 'another note\n')
  check(
    await eventually(() => textOf(windows, 'What now.md') === 'another note\n' && (textOf(windows, 'What now 2.md') ?? '').includes('and on the Mac')),
    'another note takes the old name: the one here makes way, and both are here',
    places(windows)
  )
  await delay(700)
  check(places(mac) === 'Gone?.md | Pic: one.png | Plan.md | What now.md | What now?.md', 'which is no rename for anyone else', places(mac))

  const before = tries
  await windows.shutdown()
  windows.vault.offlineWrite('What now 2.md', 'one\nwritten on Windows\nand on the Mac\nwhile off\n')
  check(await windows.boot(), 'names: the device starts again')
  check(await eventually(() => (textOf(mac, 'What now?.md') ?? '').endsWith('while off\n')), 'and what was written into the note while it was off arrives', textOf(mac, 'What now?.md'))
  await delay(700)
  check(places(windows) === 'Gone.md | Plan.md | What now 2.md | What now.md | pic.png', 'nothing twice after the start', places(windows))
  check(tries - before <= 6, 'and the rename is not tried again and again', tries - before)

  // Moved, and then deleted, while Mycel was not running: found by the name they have here (audit 13, L1).
  const macHas = places(mac)
  const unseen = async (what: string, change: () => Promise<void>, answer: Device['moveAnswer']): Promise<void> => {
    await windows.shutdown()
    await change()
    windows.moveAnswer = answer
    const asked = windows.moveOutcomes.length
    check(await windows.boot(), `${what}: the device starts`)
    await windows.movesSettled
    check(windows.moveOutcomes.slice(asked).length === 2 && windows.moveOutcomes.slice(asked).every((outcome) => outcome.ok), `${what}: both are asked about, and it is carried out`, [
      windows.moveQuestions.at(-1),
      windows.moveOutcomes.slice(asked)
    ])
    await delay(700)
    check(places(mac) === macHas, `${what}: no rename for anyone else`, places(mac))
    check(places(windows) === 'Gone.md | Plan.md | What now 2.md | What now.md | pic.png', `${what}: back under the names they have here`, places(windows))
  }
  const aside = async (): Promise<void> => {
    await folder(windows, 'Aside')
    for (const file of ['What now 2.md', 'pic.png']) await moveUnseen(windows, file, `Aside/${file}`)
  }
  await unseen("moved, the server's place kept", aside, (question) => (question.candidates[0] ? { kind: 'moved', to: question.candidates[0].path, keep: 'server' } : null))
  await unseen(
    'deleted, and brought back',
    async () => {
      for (const file of ['What now 2.md', 'pic.png']) await windows.vault.delete(windows.vault.getAbstractFileByPath(file) as never)
    },
    () => ({ kind: 'back' })
  )
  windows.moveAnswer = () => null

  // Renamed or deleted here, it is so for everyone.
  await windows.vault.rename(windows.vault.file('What now 2.md'), 'What then.md')
  await windows.vault.rename(windows.vault.file('pic.png'), 'picture.png')
  await windows.vault.trash(windows.vault.file('Gone.md'))
  check(
    await eventually(() => [mac, windows].every((device) => places(device) === 'Plan.md | What now.md | What then.md | picture.png')),
    'renamed and deleted on this device, they are so on the other',
    [places(mac), places(windows)]
  )
  // And the other device gives a name this one can give after all.
  await mac.vault.rename(mac.vault.file('Plan.md'), 'Plan?.md')
  await delay(700)
  await mac.vault.rename(mac.vault.file('Plan?.md'), 'Plans.md')
  await eventually(() => places(windows) === places(mac))
  await delay(700)
  check([mac, windows].every((device) => places(device) === 'Plans.md | What now.md | What then.md | picture.png'), 'a name both can give is followed again', [places(mac), places(windows)])
}

/**
 * Shared folders gone from their place while Obsidian was closed: asked about once, before their notes, and carried out as
 * said (M9). An owner with two devices, and Pia, who may write in what they share.
 */
async function sharedFolders(): Promise<void> {
  const mac = new Device(`sf${run}`, true, { 'Work/Private.md': 'private\n' })
  const windows = new Device(`sf${run}`, false, {})
  const pia = new Device(`sfpia${run}`, true, {})
  devices.push(mac, windows, pia)
  const what = (text: string): string => `shared folder: ${text}`
  for (const device of [mac, windows, pia]) check(await device.boot(), what('a device starts'))
  await pia.contacts!.redeem(await mac.contacts!.createCode())
  check(await eventually(() => Boolean(mac.contacts?.name(pia.accountId) && pia.contacts?.name(mac.accountId))), what('the two are contacts'))

  const placeOf = (device: Device, folderId: string): string | undefined => device.index!.liveFolders().find((each) => each.folderId === folderId)?.folder.path
  const reaches = (device: Device, ending: string, text?: string): boolean =>
    device.vault.paths().some((path) => path.endsWith(ending) && (text === undefined || (textOf(device, path) ?? '').includes(text)))
  /** What is written on one device arrives on another, in the note it was written into. */
  const arrives = async (from: Device, path: string, to: Device): Promise<boolean> => {
    const word = Math.random().toString(36).slice(2, 10)
    await from.vault.userWrite(path, `${textOf(from, path)}${word}\n`)
    return eventually(() => reaches(to, path.slice(path.lastIndexOf('/')), word), 10_000)
  }
  const share = async (path: string, names: string[]): Promise<string> => {
    await folder(mac, path)
    for (const each of names) await mac.vault.userCreate(`${path}/${each}.md`, `${each}\n`)
    check(await eventually(() => names.every((each) => has(windows, `${path}/${each}.md`)), 15_000), what(`"${path}" is on the owner's other device`))
    await mac.folders!.share(path, pia.accountId, 'write', false)
    check(await eventually(() => names.every((each) => reaches(pia, `/${each}.md`)), 20_000), what(`"${path}" is shared`), pia.vault.paths())
    await delay(1_500)
    return mac.index!.liveFolders().find(({ folder: { path: at } }) => at === path)!.folderId
  }
  const asked = (device: Device): import('../src/sync/Moves.js').FolderQuestion[] => device.sync!.moves!.folders
  const answer = async (device: Device, folderId: string, given: import('../src/sync/Moves.js').FolderAnswer): Promise<void> => {
    const question = asked(device).find((each) => each.folderId === folderId)
    const outcome = question ? await device.sync!.moves!.answerFolder(question, given) : null
    check(outcome?.ok === true, what(`the answer "${given.kind}" is carried out`), outcome ?? asked(device))
    await delay(1_000)
  }

  // Moved, and somebody added a note before the owner started again: pulled into the old place, it had every other note
  // leave the share.
  const team = await share('Team', ['Hub', 'Log'])
  await mac.shutdown()
  await mac.vault.renameFolder('Team', 'Work/Team')
  await pia.vault.userCreate('Shared/Team/News.md', 'news\n')
  check(await eventually(() => has(windows, 'Team/News.md'), 15_000), what('a note is added to it meanwhile'))
  check(await mac.boot(), what('moved into another folder, the device starts again'))
  await delay(1_500)
  check(
    asked(mac).length === 1 && asked(mac)[0].count === 2 && asked(mac)[0].candidates[0]?.path === 'Work/Team' && asked(mac)[0].candidates[0].found.size === 2 && asked(mac)[0].candidates[0].others === 0,
    what('it is asked about once, with where its notes were found'),
    asked(mac)
  )
  check(mac.sync!.moves!.waiting.length === 0, what('and none of its notes by itself'), mac.sync!.moves!.waiting)
  check(!has(mac, 'Team/News.md') && !mac.vault.hasFolder('Team'), what('nothing is pulled into the old place meanwhile'), mac.vault.paths())
  await answer(mac, team, { kind: 'moved', to: 'Work/Team', keep: 'here' })
  check(
    await eventually(() => has(mac, 'Work/Team/News.md') && ['Hub', 'Log', 'News'].every((each) => has(windows, `Work/Team/${each}.md`) && !has(windows, `Team/${each}.md`)), 15_000),
    what('it is there now on both devices, with the note added meanwhile'),
    [mac.vault.paths(), windows.vault.paths()]
  )
  check(placeOf(mac, team) === 'Work/Team' && placeOf(windows, team) === 'Work/Team', what('and so is its record'))
  check((await arrives(mac, 'Work/Team/Hub.md', pia)) && (await arrives(pia, 'Shared/Team/Log.md', mac)), what('every note of it is still shared, both ways'))
  check(!reaches(pia, 'Private.md'), what('and nothing around it is'), pia.vault.paths())

  // One note deleted, the others gone too: one "Deleted" first ended the share of all.
  await mac.shutdown()
  await mac.vault.trashFolder('Work/Team')
  check(await mac.boot(), what('gone altogether, the device starts again'))
  check(asked(mac)[0]?.candidates.length === 0 && asked(mac)[0].count === 3, what('it is asked about as gone'), asked(mac))
  await answer(mac, team, { kind: 'apart' })
  const waiting = mac.sync!.moves!.waiting
  check(waiting.length === 3 && waiting.every((each) => each.folderId === team), what('"Ask about each note" asks about each'), waiting)
  for (const each of [...waiting].sort((a, b) => Number(b.path.endsWith('Log.md')) - Number(a.path.endsWith('Log.md')))) {
    const outcome = await mac.sync!.moves!.answer(each, { kind: each.path.endsWith('Log.md') ? 'deleted' : 'back' })
    check(outcome.ok, what(`${each.path} is answered about`), outcome)
    await delay(800)
  }
  check(await eventually(() => !reaches(pia, '/Log.md') && !has(windows, 'Work/Team/Log.md'), 15_000), what('the one deleted is deleted for everyone'), pia.vault.paths())
  check(has(mac, 'Work/Team/Hub.md') && placeOf(mac, team) === 'Work/Team' && (await arrives(mac, 'Work/Team/Hub.md', pia)), what('the others are back, and still shared'), mac.vault.paths())

  // Two that moved, one to the other's old name: their records became one.
  const crew = await share('Crew', ['Rota'])
  await mac.shutdown()
  await mac.vault.renameFolder('Crew', 'Crew 2026')
  await mac.vault.renameFolder('Work/Team', 'Crew')
  check(await mac.boot(), what('two renamed, one to the name of the other, the device starts again'))
  check(asked(mac).length === 2, what('both are asked about'), asked(mac))
  // The one whose old name the other took, last: the order that mixed them.
  await answer(mac, team, { kind: 'moved', to: 'Crew', keep: 'here' })
  await answer(mac, crew, { kind: 'moved', to: 'Crew 2026', keep: 'here' })
  check(
    await eventually(() => [mac, windows].every((device) => placeOf(device, team) === 'Crew' && placeOf(device, crew) === 'Crew 2026' && has(device, 'Crew/Hub.md') && has(device, 'Crew 2026/Rota.md')), 15_000),
    what('each is at its own new place, on both devices'),
    [mac.vault.paths(), windows.vault.paths()]
  )
  check((await arrives(mac, 'Crew/Hub.md', pia)) && (await arrives(mac, 'Crew 2026/Rota.md', pia)), what('and both are still shared'))

  // Into a private folder that holds something else.
  await mac.shutdown()
  await mac.vault.rename(mac.vault.file('Crew 2026/Rota.md'), 'Work/Rota.md')
  await mac.vault.trashFolder('Crew 2026')
  check(await mac.boot(), what('its note put into a private folder, the device starts again'))
  check(asked(mac)[0]?.candidates[0]?.path === 'Work' && asked(mac)[0].candidates[0].others === 1, what('what else is in there is counted'), asked(mac))
  await answer(mac, crew, { kind: 'moved', to: 'Work', keep: 'server' })
  check(await eventually(() => has(mac, 'Crew 2026/Rota.md') && !has(mac, 'Work/Rota.md')), what('"Put it back" moves it back'), mac.vault.paths())
  check(placeOf(mac, crew) === 'Crew 2026' && (await arrives(mac, 'Crew 2026/Rota.md', pia)) && !reaches(pia, 'Private.md'), what('and it is shared as before'))

  // A member's copy.
  await pia.shutdown()
  await pia.vault.renameFolder('Shared/Team', 'Mine')
  check(await pia.boot(), what("a member's copy moved, their device starts again"))
  check(asked(pia)[0]?.foreign === true, what('they are asked too'), asked(pia))
  await answer(pia, team, { kind: 'moved', to: 'Mine', keep: 'here' })
  await pia.vault.userCreate('Mine/From Pia.md', 'from Pia\n')
  check(await eventually(() => has(mac, 'Crew/From Pia.md'), 15_000), what('and what they add there reaches the owner'), mac.vault.paths())
  await pia.shutdown()
  await pia.vault.trashFolder('Mine')
  check(await pia.boot(), what('deleted by the member, their device starts again'))
  await answer(pia, team, { kind: 'deleted' })
  check(pia.index!.folder(team)?.leftAt !== undefined && has(mac, 'Crew/Hub.md') && has(windows, 'Crew/Hub.md'), what('they left it, and nobody else lost anything'), mac.vault.paths())

  // Deleted by its owner.
  await mac.shutdown()
  await mac.vault.trashFolder('Crew 2026')
  check(await mac.boot(), what('deleted by its owner, the device starts again'))
  await answer(mac, crew, { kind: 'deleted' })
  check(await eventually(() => !has(windows, 'Crew 2026/Rota.md') && placeOf(windows, crew) === undefined, 15_000), what('it is gone on their other device'), windows.vault.paths())
  check(reaches(pia, '/Rota.md') && mac.folderNews.some((news) => news.kind === 'folder-deleted'), what('everyone else keeps a copy, and the owner hears so'), pia.vault.paths())
}

const beside = Promise.all([
  sharedFolders().catch((error: unknown) => check(false, 'shared folder: ran to the end', error instanceof Error ? error.stack : String(error))),
  elsewhere().catch((error: unknown) => check(false, 'elsewhere: ran to the end', error instanceof Error ? error.stack : String(error))),
  names().catch((error: unknown) => check(false, 'names: ran to the end', error instanceof Error ? error.stack : String(error))),
  cutShort().catch((error: unknown) => check(false, 'cut short: ran to the end', error instanceof Error ? error.stack : String(error)))
])

try {
  // --- the line percentage -----------------------------------------------------------
  check(alikeLines('a\nb\nc\n', 'a\nb\nc\n') === 1, 'two texts alike are 100 % alike')
  check(Math.abs(alikeLines('a\nb\nc\nd\n', 'a\nb\nc\nx\n') - 0.75) < 1e-9, 'one line of four changed: 75 %', alikeLines('a\nb\nc\nd\n', 'a\nb\nc\nx\n'))
  check(alikeLines('a\nb\n', 'x\ny\n') === 0, 'nothing in common: 0 %')

  // --- two devices of one account ------------------------------------------------------
  const A = new Device(name, true, {
    'Projects/Plan.md': PLAN,
    'Inbox/Idea.md': 'an idea\n',
    'Inbox/Keep.md': 'keep me\n',
    'Topics/Same.md': 'same\nname\nhere\n',
    'pic.png': PIC
  })
  devices.push(A)
  check(await A.boot(), 'the first device starts and uploads its vault')
  const B = new Device(name, false, {})
  devices.push(B)
  check(await B.boot(), 'the second device starts')
  // Their texts, not only the files: a note pulled before its first frame arrived is created empty, and an edit written
  // over that empty file is merged against an empty base - both sides kept, as any merge would (CI, 2026-12-08).
  check(
    await eventually(() => textOf(B, 'Projects/Plan.md') === PLAN && has(B, 'pic.png') && textOf(B, 'Topics/Same.md') === 'same\nname\nhere\n', 15_000),
    'and has every note and file'
  )
  const planId = A.index?.docIdForPath('Projects/Plan.md')
  const picId = A.attachmentIndex?.idForPath('pic.png')
  check(A.moveQuestions.length === 0 && B.moveQuestions.length === 0, 'nothing moved: nobody is asked')

  // --- a note moved while the sync was stopped -----------------------------------------------
  await A.shutdown()
  await folder(A, 'Archive')
  await moveUnseen(A, 'Projects/Plan.md', 'Archive/Plan.md')
  A.moveAnswer = (question) => (question.candidates[0] ? { kind: 'moved', to: question.candidates[0].path, keep: 'here' } : null)
  check(await A.boot(), 'the device starts again')
  const first = A.moveQuestions[0] ?? []
  check(
    first.length === 1 && first[0]?.path === 'Projects/Plan.md' && first[0].candidates.length === 1 && first[0].candidates[0]?.path === 'Archive/Plan.md' && first[0].candidates[0].alike === 1,
    'it asks about the note gone from its place, with the file of its name here, 100 % alike',
    first
  )
  check(first[0]?.changedAt !== null && typeof first[0]?.candidates[0]?.changedAt === 'number', 'with when each side last changed', first[0])
  await A.movesSettled
  check(A.moveOutcomes.at(-1)?.ok === true, 'keeping this place is carried out', A.moveOutcomes.at(-1))
  check(A.index?.docIdForPath('Archive/Plan.md') === planId && !A.index?.docIdForPath('Projects/Plan.md'), 'the same note, renamed - its id and history kept')
  check(!has(A, 'Projects/Plan.md') && textOf(A, 'Archive/Plan.md') === PLAN, 'nothing pulled back at the old place here')
  check(
    await eventually(() => has(B, 'Archive/Plan.md') && !has(B, 'Projects/Plan.md'), 15_000),
    'the other device moves its copy as a rename - no second note',
    notesNamed(B, 'Plan.md')
  )
  check(notesNamed(B, 'Plan.md').join() === 'Archive/Plan.md', 'one note of that name in the index', notesNamed(B, 'Plan.md'))

  // --- moved and edited while stopped, edited on the other device meanwhile -----------------------------------
  await A.shutdown()
  check(await eventually(() => textOf(B, 'Archive/Plan.md') === PLAN && B.store?.noteState(B.vault.getAbstractFileByPath('Archive/Plan.md') as never) === 'synced', 15_000), 'the other device agrees on the text first')
  const onB = B.vault.getAbstractFileByPath('Archive/Plan.md')
  await B.vault.modify(onB as never, `${PLAN}fourth step, from the other device\n`)
  check(await eventually(() => B.store?.noteState(onB as never) === 'synced', 15_000), 'the other device sends its edit')
  await folder(A, 'Done')
  await moveUnseen(A, 'Archive/Plan.md', 'Done/Plan.md')
  await A.vault.modify(A.vault.getAbstractFileByPath('Done/Plan.md') as never, PLAN.replace('first step', 'first step, done here'))
  check(await A.boot(), 'the device starts again')
  await A.movesSettled
  const merged = textOf(A, 'Done/Plan.md') ?? ''
  check(
    A.moveOutcomes.at(-1)?.ok === true && merged.includes('first step, done here') && merged.includes('fourth step, from the other device') && !merged.includes('first step\n'),
    "merged three ways against the text both last agreed on: this device's edit and the other's, nothing twice",
    merged
  )
  check(
    await eventually(() => has(B, 'Done/Plan.md') && textOf(B, 'Done/Plan.md') === merged, 15_000),
    'the other device follows: the move and the merged text',
    textOf(B, 'Done/Plan.md')
  )

  // --- the server's place, and when each version changed ---------------------------------------
  await A.shutdown()
  await folder(A, 'Elsewhere')
  await moveUnseen(A, 'Done/Plan.md', 'Elsewhere/Plan.md')
  await A.vault.modify(A.vault.getAbstractFileByPath('Elsewhere/Plan.md') as never, merged.replace('third step', 'third step, changed here'))
  const onB2 = B.vault.getAbstractFileByPath('Done/Plan.md')
  await B.vault.modify(onB2 as never, merged.replace('third step', 'third step, changed there'))
  check(await eventually(() => B.store?.noteState(onB2 as never) === 'synced', 15_000), 'the other device sends a change of the same line')
  A.moveAnswer = (question) => (question.candidates[0] ? { kind: 'moved', to: question.candidates[0].path, keep: 'server' } : null)
  const reviewsBefore = A.reviews.length
  check(await A.boot(), 'the device starts again')
  await A.movesSettled
  check(A.moveOutcomes.at(-1)?.ok === true && has(A, 'Done/Plan.md') && !has(A, 'Elsewhere/Plan.md'), "keeping the server's place moves the file back", A.moveOutcomes.at(-1))
  check(A.index?.docIdForPath('Done/Plan.md') === planId, 'the note stays where the index has it')
  const both = textOf(A, 'Done/Plan.md') ?? ''
  check(both.includes('third step, changed here') && both.includes('third step, changed there'), 'a line changed on both sides keeps both', both)
  const review = A.reviews.slice(reviewsBefore).find((r) => r.docId === planId) as { mineAt?: number; theirsAt?: number } | undefined
  check(
    review !== undefined && typeof review.mineAt === 'number' && typeof review.theirsAt === 'number',
    '"Compare versions" gets the note, with when each version last changed (M8)',
    review
  )

  // --- deleted while stopped; brought back ------------------------------------------------------
  await A.shutdown()
  await A.vault.delete(A.vault.getAbstractFileByPath('Inbox/Idea.md') as never)
  await A.vault.delete(A.vault.getAbstractFileByPath('Inbox/Keep.md') as never)
  A.moveAnswer = (question) => (question.path === 'Inbox/Idea.md' ? { kind: 'deleted' } : question.path === 'Inbox/Keep.md' ? { kind: 'back' } : null)
  check(await A.boot(), 'the device starts again')
  const gone = A.moveQuestions.at(-1) ?? []
  check(
    gone.map((q) => q.path).sort().join() === 'Inbox/Idea.md,Inbox/Keep.md' && gone.every((q) => q.candidates.length === 0),
    'it asks about both notes gone without a file of their name: probably deleted (M7)',
    gone
  )
  await A.movesSettled
  const ideaId = B.index?.docIdForPath('Inbox/Idea.md')
  check(A.moveOutcomes.slice(-2).every((outcome) => outcome.ok), 'both answers carried out', A.moveOutcomes.slice(-2))
  check(Boolean(ideaId && A.index?.entry(ideaId)?.deletedAt), 'deleted: a tombstone, restorable from the trash')
  check(await eventually(() => !has(B, 'Inbox/Idea.md'), 15_000), 'and the other device moves it to the trash')
  check(textOf(A, 'Inbox/Keep.md') === 'keep me\n' && has(B, 'Inbox/Keep.md'), 'brought back: the note is here again, and stays on the other device')

  // --- two files of one name; "Later" holds both --------------------------------------------------
  await A.shutdown()
  await folder(A, 'One')
  await folder(A, 'Two')
  await moveUnseen(A, 'Topics/Same.md', 'One/Same.md')
  await A.vault.create('Two/Same.md', 'another\nnote\nentirely\n')
  A.moveAnswer = () => null
  check(await A.boot(), 'the device starts again')
  const two = A.moveQuestions.at(-1)?.[0]
  check(
    two?.candidates.map((c) => c.path).join() === 'One/Same.md,Two/Same.md' && two.candidates[0]?.alike === 1 && (two.candidates[1]?.alike ?? 1) < 0.5,
    'two files of its name: both listed, the most alike first, the other below 50 %',
    two?.candidates
  )
  await A.movesSettled
  await new Promise((resolve) => setTimeout(resolve, 1_500))
  check(!has(A, 'Topics/Same.md'), 'unanswered, the note is not pulled back to its old place')
  check(!A.index?.docIdForPath('One/Same.md') && !A.index?.docIdForPath('Two/Same.md'), 'nor is either file taken in as a note')
  check(!has(B, 'One/Same.md') && !has(B, 'Two/Same.md') && has(B, 'Topics/Same.md'), 'so the other device has nothing twice')
  const moves = A.sync?.moves
  if (moves) {
    moves.saw('Two/Same.md')
    const again = await moves.find()
    check(
      again[0]?.candidates.map((c) => c.path).join() === 'One/Same.md',
      'a path a vault event named in this session - carried out by its own event - is never taken for a move',
      again[0]?.candidates
    )
  }

  await A.shutdown()
  A.moveAnswer = (question) => (question.path === 'Topics/Same.md' ? { kind: 'moved', to: 'One/Same.md', keep: 'here' } : null)
  check(await A.boot(), 'the device starts again')
  check(A.moveQuestions.at(-1)?.[0]?.path === 'Topics/Same.md', 'and asks again')
  await A.movesSettled
  check(A.moveOutcomes.at(-1)?.ok === true && Boolean(A.index?.docIdForPath('One/Same.md')), 'the one chosen is the note')
  check(await eventually(() => Boolean(A.index?.docIdForPath('Two/Same.md')), 10_000), 'the other becomes a note of its own')
  check(
    await eventually(() => has(B, 'One/Same.md') && has(B, 'Two/Same.md') && !has(B, 'Topics/Same.md'), 15_000),
    'and the other device has both, the old place gone'
  )

  // --- a picture moved ---------------------------------------------------------------------
  await A.shutdown()
  await folder(A, 'Images')
  await moveUnseen(A, 'pic.png', 'Images/pic.png')
  A.moveAnswer = (question) => (question.kind === 'file' && question.candidates[0] ? { kind: 'moved', to: question.candidates[0].path, keep: 'here' } : null)
  check(await A.boot(), 'the device starts again')
  const picture = A.moveQuestions.at(-1)?.find((q) => q.kind === 'file')
  check(picture?.path === 'pic.png' && picture.candidates[0]?.path === 'Images/pic.png' && picture.candidates[0].alike === 1, 'a picture moved: asked, its content the same', picture)
  await A.movesSettled
  check(A.moveOutcomes.at(-1)?.ok === true && A.attachmentIndex?.idForPath('Images/pic.png') === picId, 'kept here: the same file, renamed', A.moveOutcomes.at(-1))
  check(await eventually(() => has(B, 'Images/pic.png') && !has(B, 'pic.png'), 15_000), 'and the other device moves it too')

  // --- a device new to the vault, its note in another folder (case c) ----------------------------------------
  const C = new Device(name, false, { 'Moved/Plan.md': `${both}a line only the new device has\n`, 'Own.md': 'its own\n' })
  devices.push(C)
  C.joinAnswer = 'merge'
  C.joinMoveAnswer = (question) => (question.candidates[0] ? { kind: 'moved', to: question.candidates[0].path, keep: 'here' } : null)
  check(await C.boot(), 'a device new to the vault starts')
  const plan = C.joinPlans[0]
  const pair = plan?.moves.find((q) => q.path === 'Done/Plan.md')
  check(
    pair !== undefined && pair.candidates[0]?.path === 'Moved/Plan.md' && (pair.candidates[0].alike ?? 0) > 0.8 && (pair.candidates[0].alike ?? 1) < 1,
    'its window lists the note only the server has at one place and only this vault at another, with how alike',
    plan?.moves
  )
  check(plan?.moves.length === 1, 'and nothing else: a name only one side has is no move', plan?.moves)
  // No path in common, but one note moved: the same vault, reorganized - not "almost nothing in common".
  check(plan?.kind === 'related', 'a pair moved counts as in common', plan?.kind)
  check(C.index?.docIdForPath('Moved/Plan.md') === planId && !has(C, 'Done/Plan.md'), "taken for the same note at this vault's place: the server's note renamed, nothing pulled at the old place")
  check(
    await eventually(() => has(A, 'Moved/Plan.md') && !has(A, 'Done/Plan.md') && (textOf(A, 'Moved/Plan.md') ?? '').includes('a line only the new device has'), 15_000),
    'the other devices move it, and get the line the new device added',
    textOf(A, 'Moved/Plan.md')
  )
} catch (error) {
  check(false, 'the self-test ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  await beside
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
