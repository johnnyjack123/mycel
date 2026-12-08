// Notes and files moved or deleted while the sync was stopped on a device (1.0.7, `sync/Moves.ts`, docs/MOVES.md): found
// at the start by name and asked about, held meanwhile - nothing pulled back, nothing taken in -, then carried out as the
// event that never came: one note at the place chosen, merged three ways; deleted for everyone; brought back. And the same
// matching in the window of a device new to the vault. The server runs in this process, on a port and in a directory of
// its own.
//
//   npm run test:moves
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, Device, eventually, finish, useServer } from './harness.mjs'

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
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
