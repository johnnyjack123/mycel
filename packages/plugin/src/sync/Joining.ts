import { TFile, type App } from 'obsidian'
import { contentHash } from '@mycel/shared/crypto'
import { pathKey, type AttachmentEntry } from '@mycel/shared'
import { contentSince, type AttachmentIndex } from './AttachmentIndex.js'
import type { AttachmentStore } from './AttachmentStore.js'
import type { BackupStore } from './BackupStore.js'
import type { DocStore } from './DocStore.js'
import { matchMoves, nameKey, type Gone, type MoveAnswer, type MoveQuestion } from './Moves.js'
import { baselessMerge } from './Reconciler.js'
import type { JoinRecord, StateStore } from './StateStore.js'
import type { VaultIndex } from './VaultIndex.js'
import { vaultHolds } from './vaultPaths.js'
import { log } from '../log.js'

// A device meeting a vault on the server for the first time - a new device, another
// server, another vault name - agreed on nothing with it: no base for a note, no hash for
// a file. Merging can then only keep both sides (invariant 3): safe, and often a mess - an
// older copy of the vault brings back every line and every note deleted since. So before
// anything of the vault is touched, the two are compared path by path, and the person
// chooses (invariant 34): merge both, take the server's state, or - when the server's state
// went wrong - overwrite the server with this vault (0.9.33) - after a copy of every file of
// this vault in the plugin's folder, whatever is chosen.

/** What the comparison makes of the two; the window words its options by it. */
export type JoinKind =
  /** Neither has anything: nothing to ask. */
  | 'empty'
  /** The vault on the server is empty: this one goes up. */
  | 'upload'
  /** This vault is empty: everything comes down. */
  | 'download'
  /** Everything this vault has, the server has alike. */
  | 'same'
  /** The same vault in another state, most likely. */
  | 'related'
  /** Hardly a path in common: another vault, or one Obsidian has just made. */
  | 'unrelated'

/** `here`: this vault overwrites the server (0.9.33). */
export type JoinChoice = 'merge' | 'server' | 'here' | 'later'
export type JoinStage = 'compare' | 'backup' | 'apply'

/** Paths of notes or of files, by how the two sides hold them. */
// Types, not interfaces: a type is indexable, so `Object.values` knows every list is one of paths.
export type JoinSide = {
  same: string[]
  different: string[]
  /** On both, but the server's copy could not be had in time: not compared. */
  unknown: string[]
  onlyHere: string[]
  onlyThere: string[]
}

/**
 * What "Merge both" makes of the notes that differ (`notes.different`) - none of them has a
 * base, so each keeps every line of both sides (invariant 3). Told apart before anything is
 * merged, so the window can say how much merges by itself and how much is worth a look.
 */
export type JoinMerges = {
  /** The server's version holds every line of this vault's: the note becomes the server's. */
  server: string[]
  /** This vault's version holds every line of the server's: the note stays as it is here. */
  here: string[]
  /** Each side has lines of its own: the note holds both, passage by passage. */
  both: string[]
}

export interface JoinPlan {
  kind: JoinKind
  notes: JoinSide
  /** The notes that differ, by what merging them makes of them. */
  merges: JoinMerges
  files: JoinSide
  /**
   * Files only the server has that this device leaves there - larger than it downloads. Neither missing
   * here nor anything to overwrite: counted as only the server's, a phone overwriting the server deleted
   * every large file everywhere (audit 2, M1).
   */
  heldBack: string[]
  /**
   * Notes and files only the server has that this device leaves there because a file here has the name but for its
   * case or composition - one file on Windows, macOS and most phones. Counted as only the server's, overwriting the
   * server deleted them everywhere (audit 3, L4).
   */
  clashing: string[]
  /** What the copy made first holds: every file of this vault. */
  backup: { files: number; bytes: number }
  /**
   * Notes and files only the server has whose name a note or file only this vault has bears: moved, most likely (case
   * c of docs/MOVES.md). Only those with a candidate.
   */
  moves: MoveQuestion[]
  /** When each note or file that differs last changed here (its file) and on the server (null: not known) - M8. */
  times: Record<string, { here: number; there: number | null }>
}

/** The person's choice, with what they said about each move (by the question's id); a plain choice says nothing of them. */
export interface JoinDecision {
  choice: JoinChoice
  moves: Array<{ id: string; answer: MoveAnswer }>
}

function parentOf(path: string): string {
  const slash = path.lastIndexOf('/')
  return slash < 0 ? '' : path.slice(0, slash)
}

export type JoinResult =
  | {
      ok: true
      choice: 'merge' | 'server' | 'here'
      /** The folder the copy of the vault went to; null for a vault that had nothing. */
      backup: string | null
      /** Notes and files that took the server's version - overwriting the server: whose version here goes over the server's. */
      taken: number
      /** Notes and files only this vault had, moved to the trash - overwriting the server: only the server had, deleted there. */
      trashed: number
      /**
       * Notes and files the server's version could not be had for - overwriting the server, also
       * those someone else shared or a shared folder holds: merged, as ever.
       */
      notTaken: string[]
      /** Notes that differed and are merged as the sync reaches them, each marked in the explorer until looked at. */
      merging: number
      /** Carried on after the device stopped while carrying it out. */
      resumed: boolean
    }
  | {
      ok: false
      problem: string
      /** The choice was recorded before it failed: the next start carries it on. Otherwise nothing was changed. */
      resumes?: boolean
    }

/** Carrying out the person's choice failed; the joining window said so already. */
export class JoinStopped extends Error {}

/** The person, as far as joining goes: the plugin's window, or a test. */
export interface JoinHost {
  /** Called often while comparing, copying, carrying out. */
  progress(stage: JoinStage, done: number, total: number): void
  ask(plan: JoinPlan): Promise<JoinChoice | JoinDecision>
  finished(result: JoinResult): void
  /** Nothing to compare: the device synced the vault before, or neither side has anything. */
  skipped?(reason: 'before' | 'empty'): void
}

export interface JoiningParts {
  app: App
  vaultId: string
  index: VaultIndex
  attachmentIndex: AttachmentIndex
  store: DocStore
  attachments: AttachmentStore
  state: StateStore
  backups: BackupStore
  host: JoinHost
  /** The delete event of a file this moves to the trash is no delete made here. */
  leaving(path: string): void
  /** The device joining, worth a mark in the Time Machine: the moment before it is where to go back to (0.9.29). */
  marked?(event: { kind: 'joined'; at: number; choice: string }): void
}

const CONCURRENCY = 8
/** Fewer paths in common than this share of the smaller side: another vault, most likely. */
const UNRELATED_SHARE = 0.1
/** How many paths a result names that could not be taken; the log has them all. */
const NAMED_MAX = 50

function side(): JoinSide {
  return { same: [], different: [], unknown: [], onlyHere: [], onlyThere: [] }
}

async function pool<T>(items: T[], stopped: () => boolean, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async (): Promise<void> => {
    while (!stopped() && next < items.length) {
      const item = items[next]
      next += 1
      await task(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker))
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class Joining {
  private postponed = false
  private stopped = false

  constructor(private readonly parts: JoiningParts) {}

  /** The person chose "Not now", or the copy failed: nothing is touched until asked again. */
  get waiting(): boolean {
    return this.postponed
  }

  /** Asked again - the command, the notice's button. */
  again(): void {
    this.postponed = false
  }

  stop(): void {
    this.stopped = true
  }

  /**
   * Whether the store may start. A device that met this vault before goes on; one new to it
   * compares, asks and carries out the choice first. False: nothing of the vault was touched.
   */
  async decide(): Promise<boolean> {
    const { state, vaultId } = this.parts
    const record = state.joinOf(vaultId)
    if (record?.done) {
      this.parts.host.skipped?.('before')
      return true
    }
    if (record) return this.carryOn(record)
    // Synced before there was a record: every note and file it agreed on is its base.
    if (this.knownBefore()) {
      await state.setJoin(vaultId, { at: Date.now(), choice: 'before', done: true })
      log.info('this device synced the vault before: no comparison')
      this.parts.host.skipped?.('before')
      return true
    }
    if (this.postponed) return false
    const plan = await this.compare()
    if (this.stopped) return false
    log.info(
      `compared with the server: ${plan.kind}; notes ${this.counts(plan.notes)} (merging: ${plan.merges.server.length} take the server's, ${plan.merges.here.length} stay, ${plan.merges.both.length} keep both); files ${this.counts(plan.files)}`
    )
    if (plan.kind === 'empty') {
      await state.setJoin(vaultId, { at: Date.now(), choice: 'merge', done: true })
      this.parts.host.skipped?.('empty')
      return true
    }
    const asked = await this.parts.host.ask(plan)
    if (this.stopped) return false
    const decision: JoinDecision = typeof asked === 'string' ? { choice: asked, moves: [] } : asked
    let choice = decision.choice
    if (choice === 'later') {
      log.info('joining the vault: not now')
      this.postponed = true
      return false
    }
    // An empty vault over the server would delete all of it there: never offered, never done.
    if (choice === 'here' && plan.kind === 'download') {
      log.warn('joining: an empty vault does not overwrite the server; merged instead')
      choice = 'merge'
    }
    let backup: string | null = null
    if (plan.backup.files > 0) {
      try {
        backup = await this.copyVault()
      } catch (error) {
        log.error('copying the vault before joining failed; nothing was changed', error)
        this.postponed = true
        this.parts.host.finished({ ok: false, problem: `The copy of this vault could not be made: ${message(error)}` })
        return false
      }
      if (this.stopped) return false
      log.info(`the vault copied to ${backup} before joining`)
    }
    const started: JoinRecord = {
      at: Date.now(),
      choice,
      done: false,
      ...(backup ? { backup } : {}),
      ...(decision.moves.length > 0 ? { moves: decision.moves } : {})
    }
    let recorded = false
    try {
      await state.setJoin(vaultId, started)
      recorded = true
      // A mark for the Time Machine: failing, it must not stop the join it marks - it did, on an iPad whose databases
      // the system had closed, and the device never joined (1.0.9).
      try {
        this.parts.marked?.({ kind: 'joined', at: started.at, choice })
      } catch (error) {
        log.warn('marking the moment before joining failed', error)
      }
      await this.placeMoves(plan, decision.moves)
      if (this.stopped) return false
      return await this.apply(started, plan, false)
    } catch (error) {
      if (this.stopped) return false
      throw this.interrupted(error, recorded)
    }
  }

  /**
   * Carrying out the choice failed. Said in the window, which was left waiting before (1.0.9): the start fails with it.
   * Once the choice is recorded the next start carries it on, without asking again.
   */
  private interrupted(error: unknown, recorded: boolean): JoinStopped {
    log.error('carrying out the choice of how this vault joins failed', error)
    const problem = `Joining stopped: ${message(error)}`
    this.parts.host.finished({ ok: false, problem, resumes: recorded })
    return new JoinStopped(problem)
  }

  /**
   * The moves the person took for the same note or file (M5), after the copy and before the choice: each pair becomes one
   * path both sides have - the index's entry renamed to this vault's place, or the file here moved to the server's -,
   * which the choice then treats as any path that differs. A crash after this leaves them so, and the comparison carried
   * on finds them that way.
   */
  private async placeMoves(plan: JoinPlan, moves: JoinDecision['moves']): Promise<void> {
    const { app, index, attachmentIndex, store } = this.parts
    // A file here taken for two of the server's: only the first becomes it, or two entries would name one path.
    const used = new Set<string>()
    for (const { id, answer } of moves) {
      if (this.stopped) return
      const question = plan.moves.find((q) => q.id === id)
      const candidate = answer.kind === 'moved' ? question?.candidates.find((c) => c.path === answer.to) : undefined
      if (!question || !candidate || answer.kind !== 'moved') continue
      if (used.has(pathKey(candidate.path))) {
        log.warn(`${candidate.path}: taken for two of the server's; ${question.path} stays apart`)
        continue
      }
      used.add(pathKey(candidate.path))
      const file = app.vault.getAbstractFileByPath(candidate.path)
      if (!(file instanceof TFile)) continue
      let path = candidate.path
      try {
        if (answer.keep === 'here') {
          if (question.kind === 'note') index.rename(id, path)
          else attachmentIndex.rename(id, path)
        } else {
          if (vaultHolds(app.vault, question.path)) {
            log.warn(`${candidate.path}: not moved to ${question.path}, which is taken here`)
            continue
          }
          await store.makeFolder(parentOf(question.path))
          // Not `fileManager.renameFile`: the server's notes link to it there already.
          await app.vault.rename(file, question.path)
          path = question.path
        }
      } catch (error) {
        log.warn(`${candidate.path}: placing it as ${question.path} failed; both kept`, error)
        continue
      }
      const side = question.kind === 'note' ? plan.notes : plan.files
      side.onlyHere = side.onlyHere.filter((p) => p !== candidate.path)
      side.onlyThere = side.onlyThere.filter((p) => p !== question.path)
      ;(candidate.alike === 1 ? side.same : side.different).push(path)
      log.info(`joining: ${candidate.path} and the server's ${question.path} are one ${question.kind}, at ${path}`)
    }
  }

  /** The device stopped while carrying out a choice: the rest of it, without asking again. */
  private async carryOn(record: JoinRecord): Promise<boolean> {
    log.info(`carrying on joining the vault (${record.choice}) where the device stopped`)
    try {
      const plan = await this.compare()
      if (this.stopped) return false
      // The pairs taken for one note or file: those placed before the stop are one path now and no question any more.
      if (record.moves && record.moves.length > 0) await this.placeMoves(plan, record.moves)
      if (this.stopped) return false
      return await this.apply(record, plan, true)
    } catch (error) {
      if (this.stopped) return false
      throw this.interrupted(error, true)
    }
  }

  private async apply(record: JoinRecord, plan: JoinPlan, resumed: boolean): Promise<boolean> {
    const { state, vaultId, host, store } = this.parts
    store.metAtJoining([...plan.notes.same, ...plan.notes.different, ...plan.notes.unknown])
    let taken = 0
    let trashed = 0
    const notTaken: string[] = []
    if (record.choice === 'server' || record.choice === 'here') {
      const outcome = record.choice === 'server' ? await this.takeServers(plan) : await this.overwriteServer(plan)
      if (this.stopped) return false
      ;({ taken, trashed } = outcome)
      notTaken.push(...outcome.notTaken)
    }
    // Any other text found where a note of this account's with other people in it is stays out of that note (`isForeign`).
    store.mergeAsChosen(record.choice === 'server' || record.choice === 'here' ? notTaken : [...plan.notes.different, ...plan.notes.unknown])
    // What the choice recorded - the server's versions taken for bases - on the disk before the join counts as done: a
    // crash in between left files without a base, kept twice (audit 2, L5).
    await state.flush()
    await state.setJoin(vaultId, { ...record, done: true })
    if (record.choice === 'here') {
      if (notTaken.length > 0) log.warn(`joining: ${notTaken.length} not overwritten on the server, merged instead: ${notTaken.join(', ')}`)
      log.info(`joined the vault: overwriting the server, ${taken} go up in this vault's version, ${trashed} deleted on the server`)
    } else {
      if (notTaken.length > 0) log.warn(`joining: the server's version could not be had for ${notTaken.length}, merged instead: ${notTaken.join(', ')}`)
      log.info(`joined the vault: ${record.choice}, ${taken} taken from the server, ${trashed} to the trash`)
    }
    host.finished({
      ok: true,
      choice: record.choice === 'server' || record.choice === 'here' ? record.choice : 'merge',
      backup: record.backup ?? null,
      taken,
      trashed,
      notTaken: notTaken.slice(0, NAMED_MAX),
      merging: record.choice === 'merge' ? plan.notes.different.length + plan.notes.unknown.length : 0,
      resumed
    })
    return true
  }

  /**
   * This vault becomes the server's: what differs takes the server's version, written over
   * the file - a note or file the server has is never deleted here, whose delete event would
   * be a delete made here, for everyone -, and what only this vault has goes to the trash.
   */
  private async takeServers(plan: JoinPlan): Promise<{ taken: number; trashed: number; notTaken: string[] }> {
    const { app, store, attachments, host } = this.parts
    const notes = [...plan.notes.different, ...plan.notes.unknown]
    const files = plan.files.different
    const only = [...plan.notes.onlyHere, ...plan.files.onlyHere]
    const total = notes.length + files.length + only.length
    let done = 0
    let taken = 0
    const notTaken: string[] = []
    const tick = (): void => {
      done += 1
      host.progress('apply', done, total)
    }
    host.progress('apply', 0, total)
    await pool(notes, () => this.stopped, async (path) => {
      const ok = await store.takeServerText(path).catch((error: unknown) => {
        log.warn(`${path}: taking the server's version failed`, error)
        return false
      })
      if (ok) taken += 1
      else notTaken.push(path)
      tick()
    })
    for (const path of files) {
      if (this.stopped) break
      if (await attachments.takeServerVersion(path)) taken += 1
      else notTaken.push(path)
      tick()
    }
    let trashed = 0
    for (const path of only) {
      if (this.stopped) break
      const file = app.vault.getAbstractFileByPath(path)
      if (file instanceof TFile) {
        try {
          this.parts.leaving(path)
          await app.fileManager.trashFile(file)
          trashed += 1
          log.info(`${path}: only this vault had it, moved to the trash`)
        } catch (error) {
          log.warn(`${path}: moving it to the trash failed; it stays and goes up`, error)
          notTaken.push(path)
        }
      }
      tick()
    }
    return { taken, trashed, notTaken: notTaken.sort() }
  }

  /**
   * The server becomes this vault (the user's wish of 2026-11-13, built 0.9.33: for when the
   * server's state went wrong). What differs takes this vault's version as an edit made here: the
   * server's is taken for the base both last agreed on, backed up first, and the start sends this
   * vault's against it - three ways, so what another device writes meanwhile stays. What only the
   * server has is deleted there as a delete made here: restorable from the trash and the history,
   * and carried out on the other devices only where nothing changed since. Notes and files someone
   * else shared and those of shared folders are merged as ever: overwriting them overwrote other
   * people's work, deleting them deleted it for everyone in the folder.
   */
  private async overwriteServer(plan: JoinPlan): Promise<{ taken: number; trashed: number; notTaken: string[] }> {
    const { store, attachments, index, attachmentIndex, host } = this.parts
    const notes = [...plan.notes.different, ...plan.notes.unknown]
    const files = plan.files.different
    const total = notes.length + files.length + plan.notes.onlyThere.length + plan.files.onlyThere.length
    let done = 0
    let taken = 0
    let trashed = 0
    const notTaken: string[] = []
    const tick = (): void => {
      done += 1
      host.progress('apply', done, total)
    }
    host.progress('apply', 0, total)
    const ownNote = (path: string): string | null => {
      const docId = index.docIdForPath(path)
      const entry = docId ? index.entry(docId) : undefined
      // Not a note this account shares with others either: overwritten, what they wrote in it went for them too (L5).
      return docId && entry && !entry.deletedAt && !entry.owner && !entry.folder && !entry.shared ? docId : null
    }
    const ownFile = (path: string): string | null => {
      const fileId = attachmentIndex.idForPath(path)
      const entry = fileId ? attachmentIndex.entry(fileId) : undefined
      return fileId && entry && !entry.deletedAt && !entry.via && !entry.folder ? fileId : null
    }
    await pool(notes, () => this.stopped, async (path) => {
      const ok =
        ownNote(path) !== null &&
        (await store.serverAsBase(path).catch((error: unknown) => {
          log.warn(`${path}: taking the server's version for the base failed`, error)
          return false
        }))
      if (ok) taken += 1
      else notTaken.push(path)
      tick()
    })
    for (const path of files) {
      if (this.stopped) break
      if (ownFile(path) !== null && attachments.serverAsBase(path)) taken += 1
      else notTaken.push(path)
      tick()
    }
    for (const path of plan.notes.onlyThere) {
      if (this.stopped) break
      const docId = ownNote(path)
      if (docId) {
        index.markDeleted(docId)
        trashed += 1
        log.info(`${path}: only the server had it, deleted there`)
      } else {
        notTaken.push(path)
      }
      tick()
    }
    for (const path of plan.files.onlyThere) {
      if (this.stopped) break
      const fileId = ownFile(path)
      if (fileId) {
        attachmentIndex.markDeleted(fileId)
        trashed += 1
        log.info(`${path}: only the server had it, deleted there`)
      } else {
        notTaken.push(path)
      }
      tick()
    }
    return { taken, trashed, notTaken: notTaken.sort() }
  }

  /** Whether this device agreed on any note or file of this vault before - a start before 0.9.19. */
  private knownBefore(): boolean {
    const { index, attachmentIndex, state } = this.parts
    return (
      [...index.live(), ...index.deleted()].some(({ docId }) => state.get(docId) !== undefined) ||
      [...attachmentIndex.live(), ...attachmentIndex.deleted()].some(({ fileId }) => state.attachment(fileId) !== undefined)
    )
  }

  /** Both sides, path by path. Reads only: nothing of the vault or the server changes. */
  private async compare(): Promise<JoinPlan> {
    const { app, store, attachments, index, attachmentIndex, host } = this.parts
    const notesHere = app.vault.getMarkdownFiles().filter((file) => !store.isExcluded(file.path))
    // A file larger than the server takes never syncs: it is no file of the vault on the server's side, and taking the
    // server's version trashed it as only this vault's (audit 2, L7).
    const filesHere = app.vault.getFiles().filter((file) => file.extension !== 'md' && !attachments.isExcluded(file.path) && !attachments.staysLocal(file.stat.size))
    // What the start would pull, and nothing else: an entry no file will be made for is not "there".
    const notesThere = new Map<string, string>()
    for (const { docId, entry } of index.live()) {
      if (entry.path.endsWith('.md') && !store.isExcluded(entry.path)) notesThere.set(entry.path, docId)
    }
    const filesThere = new Map<string, AttachmentEntry>()
    for (const { entry } of attachmentIndex.live()) if (!attachments.isExcluded(entry.path)) filesThere.set(entry.path, entry)

    const notes = side()
    const files = side()
    const merges: JoinMerges = { server: [], here: [], both: [] }
    const times: JoinPlan['times'] = {}
    const notesBoth: Array<{ file: TFile; docId: string }> = []
    for (const file of notesHere) {
      const docId = notesThere.get(file.path)
      if (docId) notesBoth.push({ file, docId })
      else notes.onlyHere.push(file.path)
    }
    const notePaths = new Set(notesHere.map((file) => file.path))
    const clashing: string[] = []
    for (const path of notesThere.keys()) {
      if (notePaths.has(path)) continue
      if (vaultHolds(app.vault, path)) clashing.push(path)
      else notes.onlyThere.push(path)
    }
    const filesBoth: Array<{ file: TFile; entry: AttachmentEntry }> = []
    for (const file of filesHere) {
      const entry = filesThere.get(file.path)
      if (entry) filesBoth.push({ file, entry })
      else files.onlyHere.push(file.path)
    }
    const filePaths = new Set(filesHere.map((file) => file.path))
    const heldBack: string[] = []
    for (const [path, entry] of filesThere) {
      if (filePaths.has(path)) continue
      if (attachments.leavesOnServer(entry.size)) heldBack.push(path)
      else if (vaultHolds(app.vault, path)) clashing.push(path)
      else files.onlyThere.push(path)
    }

    const total = notesBoth.length + filesBoth.length
    let done = 0
    const tick = (): void => {
      done += 1
      host.progress('compare', done, total)
    }
    host.progress('compare', 0, total)
    await pool(notesBoth, () => this.stopped, async ({ file, docId }) => {
      try {
        const there = await store.serverText(docId)
        const here = there === null ? null : await app.vault.read(file)
        if (there !== here) times[file.path] = { here: file.stat.mtime, there: await store.lastChange(docId) }
        if (there === null || here === null) notes.unknown.push(file.path)
        else if (there === here) notes.same.push(file.path)
        else {
          notes.different.push(file.path)
          merges[baselessMerge(here, there).holds].push(file.path)
        }
      } catch (error) {
        log.warn(`${file.path}: comparing it with the server failed`, error)
        notes.unknown.push(file.path)
      }
      tick()
    })
    // One at a time: a file is read whole to hash it.
    for (const { file, entry } of filesBoth) {
      if (this.stopped) break
      try {
        const same = file.stat.size === entry.size && (await contentHash(new Uint8Array(await app.vault.readBinary(file)))) === entry.hash
        ;(same ? files.same : files.different).push(file.path)
        if (!same) times[file.path] = { here: file.stat.mtime, there: contentSince(entry) ?? entry.updatedAt }
      } catch (error) {
        log.warn(`${file.path}: comparing it with the server failed`, error)
        files.different.push(file.path)
      }
      tick()
    }
    for (const list of [notes, files, merges]) for (const paths of Object.values(list)) paths.sort()
    heldBack.sort()
    clashing.sort()

    // Only the server's of a name only this vault has is read: a vault coming down whole has nothing to match.
    const names = new Set([...notes.onlyHere, ...files.onlyHere].map(nameKey))
    const gone: Gone[] = []
    for (const path of notes.onlyThere) {
      const docId = notesThere.get(path)
      if (docId && names.has(nameKey(path))) gone.push({ kind: 'note', id: docId, path, foreign: Boolean(index.entry(docId)?.owner) })
    }
    for (const path of files.onlyThere) {
      const fileId = attachmentIndex.idForPath(path)
      if (fileId && names.has(nameKey(path))) gone.push({ kind: 'file', id: fileId, path })
    }
    const fresh = [...notes.onlyHere, ...files.onlyHere].flatMap((path) => {
      const file = app.vault.getAbstractFileByPath(path)
      return file instanceof TFile ? [file] : []
    })
    const moves =
      gone.length === 0 || this.stopped ? [] : (await matchMoves({ app, store, attachmentIndex }, gone, fresh)).filter((q) => q.candidates.length > 0)

    const here = notesHere.length + filesHere.length
    const there = notesThere.size + filesThere.size
    // A pair moved most likely is in common too: a vault reorganized into other folders is still the same vault.
    const common = notesBoth.length + filesBoth.length + moves.length
    const apart = notes.different.length + notes.unknown.length + notes.onlyHere.length + files.different.length + files.onlyHere.length
    const kind: JoinKind =
      here === 0 && there === 0
        ? 'empty'
        : there === 0
          ? 'upload'
          : here === 0
            ? 'download'
            : apart === 0
              ? 'same'
              : common < UNRELATED_SHARE * Math.min(here, there)
                ? 'unrelated'
                : 'related'
    const everything = app.vault.getFiles()
    return {
      kind,
      notes,
      merges,
      files,
      heldBack,
      clashing,
      backup: { files: everything.length, bytes: everything.reduce((sum, file) => sum + file.stat.size, 0) },
      moves,
      times
    }
  }

  /** Every file of the vault, excluded ones too: the copy is of the vault, not of what syncs. */
  private copyVault(): Promise<string> {
    const { app, backups, host } = this.parts
    const paths = app.vault.getFiles().map((file) => file.path)
    return backups.copyVault(
      paths,
      async (path) => {
        const file = app.vault.getAbstractFileByPath(path)
        return file instanceof TFile ? app.vault.readBinary(file) : null
      },
      (done, total) => host.progress('backup', done, total)
    )
  }

  private counts(side: JoinSide): string {
    return `${side.same.length} same, ${side.different.length} different, ${side.unknown.length} unknown, ${side.onlyHere.length} only here, ${side.onlyThere.length} only there`
  }
}
