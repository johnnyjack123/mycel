import { TFile, type App } from 'obsidian'
import { listDiff, pathKey, splitLines } from '@mycel/shared'
import { contentHash } from '@mycel/shared/crypto'
import type { AttachmentIndex } from './AttachmentIndex.js'
import type { AttachmentStore } from './AttachmentStore.js'
import type { DocStore } from './DocStore.js'
import type { StateStore } from './StateStore.js'
import type { VaultIndex } from './VaultIndex.js'
import { vaultHolds } from './vaultPaths.js'
import { log } from '../log.js'

// A move travels as a rename of the index entry, and Mycel hears of it only through Obsidian's rename event. A move made
// while Mycel was not running - Obsidian closed, the sync paused, a file manager - left the note at its old place in the
// index, where the start pulled it back, and a file at the new place the scan took for a new note: every device had it
// twice. Such moves are found by name at the start, held, and asked about (`docs/MOVES.md`, the user's decisions M1 to
// M8); a device new to the vault asks in its joining window, through the same matching.

export type MoveKind = 'note' | 'file'

/** A file here that may be where a note or file went. */
export interface MoveCandidate {
  path: string
  /**
   * How alike the two are, 0 to 1: for a note the share of lines both have; for a file 1 for the same content, 0 for
   * another. Null: not compared - the server's version could not be had in time.
   */
  alike: number | null
  /** The file's modification time here. */
  changedAt: number
  size: number
}

/** A note or file gone from its place here, and the files here of its name. */
export interface MoveQuestion {
  kind: MoveKind
  /** The note's docId or the file's fileId. */
  id: string
  /** Where the index has it: the server's place. */
  path: string
  /** When it last changed on the server's side; null while not known. */
  changedAt: number | null
  /** Someone else's note, shared with this account: deleting it here would leave the share. */
  foreign: boolean
  /** Most alike first. */
  candidates: MoveCandidate[]
}

export type MoveAnswer =
  /** The same note or file: `here` keeps the place it has on this device, `server` the index's. */
  | { kind: 'moved'; to: string; keep: 'here' | 'server' }
  /** Deleted on purpose: as the delete event that never came - to the trash, restorable. */
  | { kind: 'deleted' }
  /** Brought back from the server, as a start did before 1.0.7. */
  | { kind: 'back' }

export interface MoveOutcome {
  ok: boolean
  /** What was done, or why nothing was - for the window. */
  text: string
}

/** The person, as far as moves go: the plugin's window, or a test. */
export interface MovesHost {
  /** Found at a start, held meanwhile; each is answered through `Moves.answer`, whenever. */
  found(questions: MoveQuestion[], moves: Moves): void
}

export interface MovesParts {
  app: App
  index: VaultIndex
  attachmentIndex: AttachmentIndex
  store: DocStore
  attachments: AttachmentStore
  state: StateStore
  host: MovesHost | null
}

/** What `matchMoves` compares: a note or file the index has where this vault has nothing. */
export interface Gone {
  kind: MoveKind
  id: string
  path: string
  /** Where it lay on this device, when that is under another name than the index's (`KeptNames`): its file bears that one. */
  lay?: string
  foreign?: boolean
}

/** Below this, a candidate is marked as differing a lot (M3). */
export const ALIKE_LOW = 0.5

/** How alike two texts are, 0 to 1, by their lines: twice the lines both have, in order, over all lines of both (M3). */
export function alikeLines(a: string, b: string): number {
  if (a === b) return 1
  const left = splitLines(a)
  const right = splitLines(b)
  if (left.length + right.length === 0) return 1
  let common = 0
  for (const hunk of listDiff(left, right)) if (hunk.type === 'equal') common += hunk.aEnd - hunk.aStart
  return (2 * common) / (left.length + right.length)
}

/** A file's name, with its extension, as a case-insensitive device takes it: what a move keeps (M2). */
export function nameKey(path: string): string {
  return pathKey(path.slice(path.lastIndexOf('/') + 1))
}

/**
 * The files of `fresh` that bear a gone note's or file's name (M2), each with how alike the two are and when each last
 * changed. Reads only. A device that synced before compares against the note as the server has it; so does joining.
 */
export async function matchMoves(
  parts: Pick<MovesParts, 'app' | 'store' | 'attachmentIndex'>,
  gone: Gone[],
  fresh: TFile[]
): Promise<MoveQuestion[]> {
  const { app, store, attachmentIndex } = parts
  const byName = new Map<string, TFile[]>()
  for (const file of fresh) {
    const key = nameKey(file.path)
    byName.set(key, [...(byName.get(key) ?? []), file])
  }
  const questions: MoveQuestion[] = []
  for (const item of gone) {
    const names = new Set([nameKey(item.path), nameKey(item.lay ?? item.path)])
    const named = Array.from(names)
      .flatMap((name) => byName.get(name) ?? [])
      .filter((file) => (file.extension === 'md') === (item.kind === 'note'))
    const candidates: MoveCandidate[] = []
    let changedAt: number | null = null
    if (item.kind === 'note') {
      // Opened only for a note of a name found here, or one gone without a match: its time is worth showing then too.
      const there = await store.serverText(item.id).catch(() => null)
      changedAt = await store.lastChange(item.id)
      for (const file of named) {
        const here = await app.vault.read(file)
        candidates.push({ path: file.path, alike: there === null ? null : alikeLines(here, there), changedAt: file.stat.mtime, size: file.stat.size })
      }
    } else {
      const entry = attachmentIndex.entry(item.id)
      changedAt = entry?.updatedAt ?? null
      for (const file of named) {
        // Another size is other content; only one alike is read to make sure.
        const same = entry !== undefined && file.stat.size === entry.size && (await contentHash(new Uint8Array(await app.vault.readBinary(file)))) === entry.hash
        candidates.push({ path: file.path, alike: entry === undefined ? null : same ? 1 : 0, changedAt: file.stat.mtime, size: file.stat.size })
      }
    }
    candidates.sort((a, b) => (b.alike ?? -1) - (a.alike ?? -1) || a.path.localeCompare(b.path))
    questions.push({ kind: item.kind, id: item.id, path: item.path, changedAt, foreign: item.foreign ?? false, candidates })
  }
  return questions
}

/**
 * The moves nobody saw on a device that synced before: found at the start, held until the person answered each - the
 * note gone neither pulled back nor its file fetched again, the file of its name neither taken in nor uploaded -, then
 * carried out as the event that never came would have been.
 */
export class Moves {
  /** Every path a vault event named since the session was built, by `pathKey`: its event is carried out, never asked about. */
  private readonly touched = new Set<string>()
  private open: MoveQuestion[] = []

  constructor(private readonly parts: MovesParts) {}

  /** A vault event named this path. */
  saw(path: string): void {
    this.touched.add(pathKey(path))
  }

  /** Whether an event named the path or a folder above it - a folder deleted may come as one event alone. */
  private seen(path: string): boolean {
    for (let at = path; at; at = at.slice(0, Math.max(0, at.lastIndexOf('/')))) if (this.touched.has(pathKey(at))) return true
    return false
  }

  /** The questions not answered yet. */
  get waiting(): MoveQuestion[] {
    return [...this.open]
  }

  /** Found and held: what the store must not pull or take in until answered. Reads only otherwise. */
  async find(): Promise<MoveQuestion[]> {
    const { app, index, attachmentIndex, store, attachments, state } = this.parts
    const seen = (path: string): boolean => this.seen(path)
    const holds = (path: string): boolean => vaultHolds(app.vault, path)
    const gone: Gone[] = []
    for (const { docId, entry } of index.live()) {
      if (!entry.path.endsWith('.md') || store.isExcluded(entry.path)) continue
      const known = state.get(docId)
      // Never on this device, or here: nothing it could have moved.
      if (!known || holds(entry.path) || holds(known.path) || seen(entry.path) || seen(known.path)) continue
      gone.push({ kind: 'note', id: docId, path: entry.path, lay: known.path, foreign: Boolean(entry.owner) })
    }
    for (const { fileId, entry } of attachmentIndex.live()) {
      if (attachments.isExcluded(entry.path)) continue
      const known = state.attachment(fileId)
      if (!known || holds(entry.path) || holds(known.path) || seen(entry.path) || seen(known.path)) continue
      gone.push({ kind: 'file', id: fileId, path: entry.path, lay: known.path })
    }
    if (gone.length === 0) return []

    const recorded = new Set<string>()
    for (const docId of state.docIds()) {
      const path = state.get(docId)?.path
      if (path) recorded.add(pathKey(path))
    }
    const limit = attachments.maxFileBytes
    const fresh = app.vault.getFiles().filter((file) => {
      if (seen(file.path) || recorded.has(pathKey(file.path))) return false
      if (file.extension === 'md') return !store.isExcluded(file.path) && !index.pathTaken(file.path)
      // Larger than the server takes, it never syncs and was never a file of the vault on the server's side.
      if (attachments.isExcluded(file.path) || attachmentIndex.pathTaken(file.path) || state.attachmentAt(file.path) !== undefined) return false
      return limit === null || file.stat.size <= limit
    })
    const questions = await matchMoves({ app, store, attachmentIndex }, gone, fresh)
    this.open = questions
    store.holdMoves(
      questions.filter((q) => q.kind === 'note').map((q) => ({ id: q.id, elsewhere: q.candidates.length > 0 })),
      questions.filter((q) => q.kind === 'note').flatMap((q) => q.candidates.map((c) => c.path))
    )
    attachments.holdMoves(
      questions.filter((q) => q.kind === 'file').map((q) => ({ id: q.id, elsewhere: q.candidates.length > 0 })),
      questions.filter((q) => q.kind === 'file').flatMap((q) => q.candidates.map((c) => c.path))
    )
    const moved = questions.filter((q) => q.candidates.length > 0).length
    log.warn(`found ${moved} note(s) or file(s) moved and ${questions.length - moved} gone while Mycel was not running here; held until answered`)
    return questions
  }

  /** Shows what `find` found, once the store started. */
  ask(questions: MoveQuestion[]): void {
    if (questions.length > 0) this.parts.host?.found(questions, this)
  }

  /** Both versions of a note, for the window that shows them side by side: here, and as the server has it (null: not known). */
  async texts(question: MoveQuestion, path: string): Promise<{ here: string; there: string | null }> {
    const file = this.parts.app.vault.getAbstractFileByPath(path)
    const here = file instanceof TFile ? await this.parts.app.vault.read(file) : ''
    return { here, there: await this.parts.store.serverText(question.id).catch(() => null) }
  }

  /** Both versions of a file, for a picture shown side by side (null: not to be had). */
  async bytes(question: MoveQuestion, path: string): Promise<{ here: Uint8Array | null; there: Uint8Array | null }> {
    const file = this.parts.app.vault.getAbstractFileByPath(path)
    const here = file instanceof TFile ? new Uint8Array(await this.parts.app.vault.readBinary(file)) : null
    return { here, there: await this.parts.attachments.serverBytes(question.id).catch(() => null) }
  }

  /** The person's answer, carried out at once; the question goes, and candidates nobody else waits on are taken in. */
  async answer(question: MoveQuestion, answer: MoveAnswer): Promise<MoveOutcome> {
    const outcome = await this.carryOut(question, answer).catch((error: unknown) => {
      log.error(`${question.path}: carrying out the answer about it failed`, error)
      return { ok: false, text: `Failed: ${error instanceof Error ? error.message : String(error)}` }
    })
    if (!outcome.ok) return outcome
    this.open = this.open.filter((q) => q !== question)
    await this.release(question)
    return outcome
  }

  private async carryOut(question: MoveQuestion, answer: MoveAnswer): Promise<MoveOutcome> {
    const { app, store, attachments } = this.parts
    if (question.kind === 'file') await attachments.whenStarted()
    const label = question.kind === 'note' ? 'note' : 'file'
    if (answer.kind === 'moved') {
      const file = app.vault.getAbstractFileByPath(answer.to)
      if (!(file instanceof TFile)) return { ok: false, text: `${answer.to} is no longer there.` }
      const taken = question.kind === 'note' ? await store.takeMove(question.id, file, answer.keep) : await attachments.takeMove(question.id, file, answer.keep)
      if (!taken) {
        return {
          ok: false,
          text:
            answer.keep === 'server'
              ? `Not moved: ${question.path} is taken on this device, or the ${label} changed meanwhile.`
              : `Not moved: the ${label} changed on the server meanwhile, or another one has ${answer.to}.`
        }
      }
      const kept = file.path
      log.info(`${question.path}: moved to ${answer.to} while Mycel was not running; kept at ${kept}`)
      return { ok: true, text: `One ${label}, at ${kept}${question.kind === 'note' ? ', the two versions merged' : ''}.` }
    }
    if (answer.kind === 'deleted') {
      const deleted = question.kind === 'note' ? await store.deleteUnseen(question.id) : await attachments.deleteUnseen(question.id)
      if (!deleted) return { ok: false, text: `Not deleted: the ${label} is back here, or was deleted or moved meanwhile.` }
      log.info(`${question.path}: deleted while Mycel was not running; deleted for every device`)
      return { ok: true, text: 'Deleted on every device. "Deleted notes and files" can restore it.' }
    }
    const back = question.kind === 'note' ? await store.bringBack(question.id) : await attachments.bringBack(question.id)
    if (!back) return { ok: false, text: `Not brought back: the server's version could not be had, or the ${label} was deleted meanwhile.` }
    log.info(`${question.path}: gone while Mycel was not running; brought back from the server`)
    // Its shared folder may have been found to have moved meanwhile, and the note with it.
    return { ok: true, text: `Brought back at ${(question.kind === 'note' ? store.pathOf(question.id) : attachments.pathOf(question.id)) ?? question.path}.` }
  }

  /** The question's candidates that no open question names any more: notes and files of their own from now on. */
  private async release(question: MoveQuestion): Promise<void> {
    const { app, store, attachments } = this.parts
    const still = new Set(this.open.flatMap((q) => q.candidates.map((c) => pathKey(c.path))))
    const free = question.candidates.map((c) => c.path).filter((path) => !still.has(pathKey(path)))
    if (question.kind === 'note') store.releaseMoves([question.id], free)
    else attachments.releaseMoves([question.id], free)
    for (const path of free) {
      const file = app.vault.getAbstractFileByPath(path)
      if (!(file instanceof TFile)) continue
      if (question.kind === 'note') await store.syncFile(file, true)
      else await attachments.syncLocal(file, true)
    }
  }
}
