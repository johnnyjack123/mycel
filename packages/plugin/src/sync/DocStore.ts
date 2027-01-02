import { TFile, TFolder, type App } from 'obsidian'
import { Notice } from '../notices.js'
import * as Y from 'yjs'
import {
  applyTextEdits,
  docRoom,
  indexRoom,
  pathKey,
  roomSubject,
  textEdits,
  threeWayMerge,
  type CollabUser,
  type IndexEntry,
  type ShareRole
} from '@mycel/shared'
import { additiveEdits, reconcile, type ReconcileOutcome } from './Reconciler.js'
import { matchesGlob } from './glob.js'
import { ALIKE_LOW, alikeLines } from './Moves.js'
import { FORK_ORIGIN, RESTORE_ORIGIN, SYNC_ORIGIN } from './origin.js'
import { seedUpdate } from './seed.js'
import { KeptNames, keptNameNotice, numbered, renameInRounds, StuckDeletes, stuckDeleteNotice, type PendingRename } from './renames.js'
import { memoryHistory, type HistoryEntry, type HistoryStore } from './History.js'
import type { BackupStore } from './BackupStore.js'
import type { EmptyReads } from './EmptyReads.js'
import type { FolderCase } from './folderCase.js'
import type { Review, ReviewKind } from './Reviews.js'
import { DocHandle, LocalCursor, openIndexedDb, type LocalStore, type OpenLocalStore } from './DocHandle.js'
import type { FileState, StateStore, ToWeigh } from './StateStore.js'
import type { VaultIndex } from './VaultIndex.js'
import { vaultFind, vaultHolds } from './vaultPaths.js'
import type { RoomCrypto, VaultSocket } from './VaultSocket.js'
import { log } from '../log.js'

/**
 * Notes a device holds open at once, a phone as a computer (the user, 2026-12-24). Every note syncs whether it is open or
 * not: one let go is watched, and opened for a moment when it changes.
 */
export const NOTES_HELD_OPEN = 20

export interface DocStoreOptions {
  vaultId: string
  user: CollabUser
  excludeGlobs: string[]
  maxLoadedDocuments: number
  syncTimeoutMs: number
  writeDebounceMs: number
}

/** Where the store gets its keys; the account's key ring in the plugin. */
export interface DocAccess {
  indexCrypto: RoomCrypto
  /** Derived for a note this vault owns, sealed for one someone else owns. */
  docCrypto(docId: string, entry: IndexEntry | undefined): RoomCrypto
  /**
   * The shared folder a note lies in that this account may write in: a note
   * the server does not have yet is created there, owned by the folder's owner.
   */
  roomFolder?(docId: string, entry: IndexEntry | undefined): string | null
}

/**
 * What the user did to a note on this device, from Obsidian's events - not
 * what this device did to follow another one. A shared folder decides from
 * these what reaches everyone in it.
 */
/**
 * What a file put where a note or file was says of being it: another one; the same to the letter, but as an empty note says
 * the same as every empty one, or one made from a template as the next (audit 20, M1); or what only that one last said.
 */
export type AsLast = 'other' | 'alike' | 'itself'

export type LocalChange =
  /**
   * `found`: a scan came across the file, no event said it was made here - written while the sync stood still, or
   * brought by a device meeting the vault. A folder asks before it takes it in (audit 3, H4).
   */
  | { kind: 'created'; docId: string; path: string; found?: boolean }
  /**
   * `from`: where the index had it; `lay`: where it lay here, which differs under a name of its own here (`KeptNames`).
   * `unseen`: no event said so, the person answered about it later (`Moves`), one note at a time - which says nothing of
   * the folder it was in.
   */
  | { kind: 'renamed'; docId: string; from: string; lay: string; to: string; unseen?: boolean }
  /** `path`: where it lay here. */
  | { kind: 'deleted'; docId: string; path: string; unseen?: boolean }

export type NoteSyncState = 'synced' | 'unsent' | 'waiting' | 'held' | 'untracked'

/** A note of this vault in the trash. */
export interface DeletedNote {
  docId: string
  path: string
  deletedAt: number
}

/** A note someone shared with this account. */
export interface AcceptedShare {
  docId: string
  owner: string
  role: ShareRole
  title: string
}

// Enough to hide the round trip per note, few enough not to flood the socket
// or IndexedDB on a vault of thousands.
const CONCURRENCY = 8
// Beyond the limit with nothing to let go yet - every note still sending: tried again this much later.
const EVICT_AGAIN_MS = 2_000
// How long a write of ours is recognised when it comes back as a file event
// or as Obsidian reloading an open editor.
const OWN_WRITE_TTL_MS = 10_000
// Upper bound on how long stopping waits for running file operations, so
// unloading the plugin never hangs on a server that stopped answering.
const STOP_DRAIN_MS = 2_000
// Texts remembered per note with an editor. A save lags the editor by
// seconds, not by hundreds of changes.
const HELD_TEXTS = 512
// How long after trashing a note for another device's delete its delete event is still taken for that.
const TRASH_EVENT_MS = 2_000

/** How old the server's last answer may be to count for a file that was found, not made just now (`indexProven`). */
const PROOF_MS = 1_000

/** Length and a 53-bit hash (cyrb53): tells texts apart without keeping them. */
function fingerprint(text: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 2654435761)
    h2 = Math.imul(h2 ^ code, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return `${text.length}:${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`
}

/** `extra` folded into `base` without removing anything already there. */
function mergeAdditively(base: string, extra: string): string {
  let result = base
  const edits = additiveEdits(base, extra)
  for (let i = edits.length - 1; i >= 0; i -= 1) {
    const edit = edits[i]
    if (!edit) continue
    result = result.slice(0, edit.from) + edit.insert + result.slice(edit.to)
  }
  return result
}

function parentOf(path: string): string {
  const slash = path.lastIndexOf('/')
  return slash < 0 ? '' : path.slice(0, slash)
}

function safeFileName(title: string): string {
  const cleaned = title.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim()
  return cleaned.length > 0 ? cleaned.slice(0, 120) : 'Shared note'
}

export class DocStore {
  private readonly handles = new Map<string, DocHandle>()
  private readonly lastUsed = new Map<string, number>()
  private readonly pinned = new Set<string>()
  /** Notes something works with right now, and how many do (`keep`). */
  private readonly kept = new Map<string, number>()
  private readonly editorOwned = new Set<string>()
  private readonly writeTimers = new Map<string, number>()
  /** Per note, when the changes its file has yet to show were made elsewhere; null when one was made here. */
  private readonly changedAt = new Map<string, number | null>()
  private readonly inFlight = new Map<string, Promise<DocHandle>>()
  /** Notes being let go: opened again only once their database has written its cursor. */
  private readonly closing = new Map<string, Promise<void>>()
  /**
   * Notes let go whose log moved on since (`MUX.changed`), being caught up -
   * at most `CONCURRENCY` at once, the way the start does.
   */
  private readonly stale = new Set<string>()
  private readonly catchingUp = new Set<string>()
  private readonly refreshedListeners = new Set<(docId: string) => void>()
  private unwatchChanged: (() => void) | null = null
  private evictTimer: number | null = null
  // One file operation per document at a time. The scan, vault events, remote
  // changes and an editor binding all reach the same note concurrently, and
  // two reconciles interleaving on one note is how text gets applied twice.
  private readonly locks = new Map<string, Promise<void>>()
  private readonly ownWrites = new Map<string, { text: string; timer: number }>()
  /**
   * The texts a note's document held while an editor was bound to it, as
   * fingerprints. Obsidian saves that editor whenever it likes, so its file
   * holds one of them, usually a few keystrokes behind. Rebinding while
   * someone typed on another device took such a save for an edit made here,
   * and merging it against an older base wrapped both in conflict markers.
   */
  private readonly held = new Map<string, Set<string>>()
  /** Documents whose file and document have agreed at least once this session. */
  private readonly agreed = new Set<string>()
  /**
   * Names a note waits at while two swap names (`applyRemoteRenames`). The
   * index does not know them; a scan or rename event taking one for a note of
   * its own would make a second note of it.
   */
  private readonly aside = new Set<string>()
  /** Paths this device is moving to the trash for a delete made elsewhere: their delete event is no delete made here. */
  private readonly trashing = new Set<string>()
  /**
   * What a move nobody saw waits on until the person answered (`Moves`, docs/MOVES.md): notes gone from their place,
   * never pulled back meanwhile, and files of their name here by `pathKey`, never taken in - either would make the note
   * twice on every device.
   */
  private readonly heldMoves = new Set<string>()
  private readonly heldMovePaths = new Set<string>()
  /**
   * Of those held, notes at whose place lies another file by now (`Moves.findDisplaced`): the file there is not theirs,
   * whatever the index says, and nothing of the note is read from it, written into it or told by it.
   */
  private readonly displaced = new Set<string>()
  /** Deletes made here on their way into the index, by the note's path (`pathKey`): what comes to lie there waits for them. */
  private readonly leavingPaths = new Map<string, Promise<void>>()
  /** Gives the folders above a path the letters' case another device gave them. */
  private folderCase: FolderCase | null = null
  /** Shared folders gone from their place, asked about as a whole (`Moves`): none of their notes come here meanwhile. */
  private readonly heldFolders = new Set<string>()
  /** Per note, the author's time of the newest change its document took since it was opened - for the windows. */
  private readonly lastChanged = new Map<string, number>()
  private readonly readyListeners = new Set<() => void>()
  private readonly openedListeners = new Set<(docId: string, handle: DocHandle) => void>()
  private readonly leaveListeners = new Set<(docId: string) => void>()
  private readonly localListeners = new Set<(change: LocalChange) => void>()
  private readonly reviewListeners = new Set<(review: Omit<Review, 'id'>) => void>()
  /** Renames and deletes that happened before the index arrived. */
  private readonly early: Array<() => Promise<void>> = []
  private indexWork: Promise<void> = Promise.resolve()
  private indexStore: LocalStore | null = null
  private indexCursor: LocalCursor | null = null
  private indexReady = false
  private stopped = false
  private shownInEditor: (path: string) => boolean = () => false
  /** Notes another device gave a name this one cannot: each goes on syncing under the name it has here. */
  private readonly oldNames = new KeptNames(
    (docId) => this.index.pathFor(docId),
    (docId) => this.state.get(docId)?.path,
    () => void this.applyRemoteIndexChanges(),
    (names) => void new Notice(keptNameNotice(names, 'notes'), 15_000)
  )
  /** Notes deleted on another device whose file this one cannot move to the trash. */
  private readonly stuck = new StuckDeletes(
    () => this.applyRemoteIndexChanges(),
    (path) => void new Notice(stuckDeleteNotice(path), 15_000)
  )
  /**
   * Notes whose document took changes while this device had no file at their place to write them into: another device moved
   * them on, and the rename was still to be carried out. Written once it is (`arrived`): before, the file kept the old
   * text, shown as synced, until the note was opened again (audit 19, M5).
   */
  private readonly unwritten = new Set<string>()
  /** An editor asked for a note whose place still holds another's file (`settle`): asked again once that one went. */
  private refusedEditor = false

  constructor(
    private readonly app: App,
    private readonly socket: VaultSocket,
    private readonly index: VaultIndex,
    private readonly state: StateStore,
    private readonly backups: BackupStore,
    private options: DocStoreOptions,
    private readonly access: DocAccess,
    private readonly openLocal: OpenLocalStore = openIndexedDb,
    private readonly history: HistoryStore = memoryHistory()
  ) {}

  setOptions(options: DocStoreOptions): void {
    this.options = options
  }

  get ready(): boolean {
    return this.indexReady && !this.stopped
  }

  /** Fires once the vault index has arrived and notes can be bound to editors. */
  onReady(listener: () => void): () => void {
    this.readyListeners.add(listener)
    return () => this.readyListeners.delete(listener)
  }

  isExcluded(path: string): boolean {
    return this.options.excludeGlobs.some((pattern) => pattern && matchesGlob(path, pattern))
  }

  private tracks(file: TFile): boolean {
    return this.ready && file.extension === 'md' && !this.isExcluded(file.path) && this.exists(file)
  }

  /**
   * Whether the file is still in the vault. An editor keeps its file object
   * after the note was deleted underneath it; syncing that registered the
   * note again, and it came back - empty - on every device.
   */
  private exists(file: TFile): boolean {
    return this.app.vault.getAbstractFileByPath(file.path) === file
  }

  isShared(docId: string): boolean {
    return this.index.isShared(docId)
  }

  /** Every note of this vault that is shared, either way. */
  sharedEntries(): Array<{ docId: string; entry: IndexEntry }> {
    return this.index.live().filter(({ entry }) => entry.shared || entry.owner)
  }

  /** Someone else owns the note and shared it with this account to read only. */
  isReadOnly(docId: string): boolean {
    const entry = this.index.entry(docId)
    return Boolean(entry?.owner) && entry?.role === 'read'
  }

  /** Fires when a note someone else owns is deleted here: that is leaving the share. */
  onLocalChange(listener: (change: LocalChange) => void): () => void {
    this.localListeners.add(listener)
    return () => this.localListeners.delete(listener)
  }

  private told(change: LocalChange): void {
    for (const listener of this.localListeners) listener(change)
  }

  onLeave(listener: (docId: string) => void): () => void {
    this.leaveListeners.add(listener)
    return () => this.leaveListeners.delete(listener)
  }

  /** Keeps a document loaded while it is open in an editor. */
  pin(docId: string): void {
    this.pinned.add(docId)
  }

  unpin(docId: string): void {
    this.pinned.delete(docId)
  }

  /**
   * Keeps a note from being let go until the function returned is called. Whoever goes on with a handle after waiting for
   * anything needs it: a change made to a note let go meanwhile reaches neither its database nor the server.
   */
  keep(docId: string): () => void {
    this.kept.set(docId, (this.kept.get(docId) ?? 0) + 1)
    let done = false
    return () => {
      if (done) return
      done = true
      const left = (this.kept.get(docId) ?? 1) - 1
      if (left > 0) this.kept.set(docId, left)
      else this.kept.delete(docId)
    }
  }

  /** Works with an open note, kept open until the work is done. */
  async using<T>(docId: string, work: (handle: DocHandle) => Promise<T>): Promise<T> {
    const release = this.keep(docId)
    try {
      return await work(await this.handleFor(docId))
    } finally {
      release()
    }
  }

  /**
   * While an editor is bound to a note, Obsidian owns the file: it saves the
   * buffer the binding keeps in step with the document. Writing the file
   * ourselves as well made Obsidian reload the open editor, which the binding
   * then read back as a user edit - a loop that doubled the text on every pass.
   */
  setEditorOwned(docId: string, owned: boolean): void {
    if (owned) {
      this.editorOwned.add(docId)
      const handle = this.handles.get(docId)
      if (handle && !handle.isDestroyed) this.hold(docId, handle.text())
      return
    }
    if (!this.editorOwned.delete(docId)) return
    // The editor is gone, so anything it never got round to saving is ours
    // to write out now.
    this.scheduleWrite(docId)
  }

  isEditorOwned(docId: string): boolean {
    return this.editorOwned.has(docId)
  }

  /**
   * Which notes an editor shows, bound or not. Such a note is Obsidian's to
   * write even while no binding of this store holds it - after sync restarted
   * under it, or when Obsidian showed it before the plugin started.
   */
  watchEditors(shown: (path: string) => boolean): void {
    this.shownInEditor = shown
  }

  /** Where a file that reads as empty though it held text is held (invariant 37). */
  watchEmpty(emptyReads: EmptyReads): void {
    this.emptyReads = emptyReads
  }

  private emptyReads: EmptyReads | null = null

  /** Whether file and note last agreed on no text at all: a file that reads as empty then is. */
  async agreedEmpty(path: string): Promise<boolean> {
    const docId = this.idAt(path)
    return docId !== undefined && (await this.state.baseText(docId)) === ''
  }

  /**
   * Notes held as read empty (`heldEmpty`): once the file reads text again, what it holds may not be an edit of the
   * text last agreed on - another app's file, or what was typed into an editor that showed the emptiness -, and is
   * kept beside the note's own text, merged without a base (invariant 3).
   */
  private readonly wasEmpty = new Set<string>()

  /**
   * A file that reads as empty where file and note last agreed on text, while the note has text: not an edit -
   * Android reports a file written new as empty now and then (`EmptyReads`, invariant 37). Held until it reads
   * whole again, or until the person says it is meant to be empty. Unless Obsidian reported it written over
   * (`overwritten`, a modify event): Android's fault is a file written new, a file written over comes out whole -
   * emptied by another app or a plugin while Obsidian ran, it is emptied. On Android even then: an app that saves
   * by writing a new file and renaming it over the old one is reported so too (`writtenOverToo`, audit 12, L5).
   */
  private async heldEmpty(docId: string, file: TFile, local: string, remote: string, overwritten: boolean): Promise<boolean> {
    if (local.length > 0 || remote.length === 0 || !this.emptyReads || (overwritten && !this.emptyReads.writtenOverToo)) return false
    if (!(await this.baseFor(docId))) return false
    if (!this.emptyReads.hold(file.path, 'note')) return false
    this.wasEmpty.add(docId)
    return true
  }

  /** A note held as read empty reads whole again, or is meant to be empty: taken up as an event would. */
  async recheckEmpty(path: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path)
    if (file instanceof TFile && !this.stopped) await this.syncFile(file)
  }

  /** No editor shows the note at this path any more: what its file missed meanwhile is written now. */
  editorClosed(path: string): void {
    const docId = this.idAt(path)
    if (docId && this.handles.has(docId)) this.scheduleWrite(docId)
  }

  /** What `heldBefore` knows, for the store that takes over this vault after a restart of sync. */
  heldTexts(): Map<string, Set<string>> {
    return new Map(Array.from(this.held, ([docId, texts]) => [docId, new Set(texts)]))
  }

  /**
   * The texts the previous store of this vault held. Without them the saves
   * Obsidian made from an editor bound before the restart looked like edits
   * made here (invariant 25).
   */
  inheritHeld(held: Map<string, Set<string>>): void {
    for (const [docId, texts] of held) {
      for (const print of texts) {
        let own = this.held.get(docId)
        if (!own) {
          own = new Set()
          this.held.set(docId, own)
        }
        own.add(print)
      }
    }
  }

  private hold(docId: string, text: string): void {
    let texts = this.held.get(docId)
    if (!texts) {
      texts = new Set()
      this.held.set(docId, texts)
    }
    const print = fingerprint(text)
    // Re-added, so it is the newest again.
    texts.delete(print)
    texts.add(print)
    if (texts.size > HELD_TEXTS) texts.delete(texts.values().next().value as string)
  }

  /**
   * Whether the document held exactly this text while an editor was bound to
   * it: a file or an editor showing it is an older copy of the document, not
   * an edit, whatever the base says.
   */
  heldBefore(docId: string, text: string): boolean {
    return this.held.get(docId)?.has(fingerprint(text)) === true
  }

  private withLock<T>(docId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(docId) ?? Promise.resolve()
    const run = previous.then(task)
    const tail = run.then(
      () => undefined,
      () => undefined
    )
    this.locks.set(docId, tail)
    void tail.then(() => {
      if (this.locks.get(docId) === tail) this.locks.delete(docId)
    })
    return run
  }

  // --- own writes ------------------------------------------------------------

  private rememberOwnWrite(docId: string, text: string): void {
    const previous = this.ownWrites.get(docId)
    if (previous) window.clearTimeout(previous.timer)
    const timer = window.setTimeout(() => {
      if (this.ownWrites.get(docId)?.timer === timer) this.ownWrites.delete(docId)
    }, OWN_WRITE_TTL_MS)
    this.ownWrites.set(docId, { text, timer })
  }

  /**
   * The text this device wrote to the note's file within the last few seconds.
   * It comes back as a modify event, and Obsidian may reload it into an editor
   * that is bound by then; neither is an edit.
   */
  recentWrite(docId: string): string | null {
    return this.ownWrites.get(docId)?.text ?? null
  }

  private async writeFile(docId: string, file: TFile, text: string, fromRemote = false): Promise<void> {
    this.rememberOwnWrite(docId, text)
    const mtime = fromRemote ? await this.remoteChangeTime(docId) : null
    this.changedAt.delete(docId)
    await this.app.vault.modify(file, text, mtime === null ? undefined : { mtime })
  }

  /**
   * Remembers when the changes a file has yet to show were made: by their
   * author's clock when they came from another device, as unknown when made
   * here. A plugin that stamps a note's frontmatter on every change - *Update
   * time on Edit* - took the moment another device's edit arrived for an edit
   * made here, stamped it, and sent its stamp back.
   */
  private noteChangeTime(docId: string, authorTs: number | null): void {
    const known = this.changedAt.get(docId)
    if (authorTs === null || known === null) this.changedAt.set(docId, null)
    else this.changedAt.set(docId, Math.max(known ?? 0, authorTs))
  }

  /**
   * When the changes a file is about to show were made elsewhere, never in the future; null when any was made here. A note
   * read before - let go since, or in an earlier run - says it by its last change: a phone new to a vault reads every note to
   * compare and holds few of them, and its files came with the time they were written, for a plugin that stamps what
   * changed to stamp a hundred of them anew on every device (1.2.3).
   */
  private async remoteChangeTime(docId: string): Promise<number | null> {
    const noted = this.changedAt.get(docId)
    const at = noted === undefined ? await this.lastChange(docId) : noted
    return at === null ? null : Math.min(at, Date.now())
  }

  // --- lifecycle -------------------------------------------------------------

  /**
   * The index is kept on the device like every note, so a rename or delete
   * made offline survives a restart and is sent once the server answers.
   */
  private async registerIndex(): Promise<void> {
    if (this.indexStore) return
    const store = this.openLocal(`mycel/${this.options.vaultId}/idx`, this.index.doc)
    this.indexStore = store
    await store.whenSynced
    this.indexCursor = await LocalCursor.load(store)
    void this.socket.register(indexRoom(this.options.vaultId), this.index.doc, {
      crypto: this.access.indexCrypto,
      cursor: this.indexCursor
    })
  }

  /**
   * The vault index from the server, with nothing of the vault touched yet: a device new to
   * the vault compares the two first (`Joining`). False when it did not come in time.
   */
  async openIndex(): Promise<boolean> {
    await this.state.load()
    await this.registerIndex()
    this.unwatchChanged ??= this.socket.onChanged((room) => this.remoteChanged(room))
    // Without the server's index we do not know which document a file belongs
    // to. Minting ids anyway would create a second document per note, so a
    // failure here has to stop the scan rather than guess.
    const indexSynced = await Promise.race([
      this.socket.whenSynced(indexRoom(this.options.vaultId)).then(() => true),
      new Promise<boolean>((resolve) =>
        window.setTimeout(() => resolve(false), this.options.syncTimeoutMs)
      )
    ])
    if (!indexSynced) log.warn('the vault index did not sync; waiting for the server')
    return indexSynced
  }

  async start(): Promise<boolean> {
    if (!(await this.openIndex())) return false
    log.info(`vault index arrived: ${this.index.live().length} notes, ${this.index.deleted().length} deleted`)
    this.indexReady = true
    // Made while Obsidian was closed, or before the state was read: known before the scan gets to it, since renamed or
    // deleted until then it took another device's note of its name along.
    this.waiting.clear()
    for (const { path } of this.app.vault.getMarkdownFiles()) {
      if (this.neverMet(path) && !this.isExcluded(path)) this.waiting.set(pathKey(path), { path, found: true })
    }
    for (const replay of this.early.splice(0)) await replay()
    this.forgetArchived()
    for (const listener of this.readyListeners) listener()

    // Deletes before the scan: the scan would otherwise find the file of a note
    // another device deleted and bring it back. And renames: it would take the
    // file at the old place for a new note, and every note renamed while this
    // device was off came back there, on every device (1.1.12).
    await this.applyRemoteDeletes()
    await this.applyRemoteRenames()
    await this.scanVault()
    await this.applyRemoteIndexChanges()
    return true
  }

  /**
   * What lay in an excluded folder here and was deleted while Mycel was not running: this device's alone, as its delete is
   * (`onDelete`). Known on, a file of its own made at that name later was taken for the archived note, and moved it.
   */
  private forgetArchived(): void {
    for (const docId of this.state.docIds()) {
      const path = this.state.get(docId)?.path
      if (path !== undefined && this.isExcluded(path) && !this.app.vault.getAbstractFileByPath(path)) this.forget(docId)
    }
  }

  /** Resolves when the vault index arrives, however long that takes. */
  whenIndexSynced(): Promise<void> {
    return this.socket.whenSynced(indexRoom(this.options.vaultId))
  }

  /**
   * Catches up after the connection came back: notes that could not be
   * settled while the server was unreachable, and whatever the index gained
   * in the meantime.
   */
  async resume(): Promise<void> {
    if (!this.ready) return
    const unsettled = this.app.vault.getMarkdownFiles().filter((file) => {
      if (this.isExcluded(file.path)) return false
      const docId = this.idAt(file.path)
      return !docId || !this.agreed.has(docId)
    })
    await this.pool(unsettled, (file) => this.syncFile(file, true))
    await this.applyRemoteIndexChanges()
  }

  /** Whether this device knows what the others have in the vault by now: connected, and the index caught up since. */
  private get indexCurrent(): boolean {
    return this.socket.connected && this.socket.isSynced(indexRoom(this.options.vaultId))
  }

  /**
   * The same, asked of the server: a connection gone quietly looks open for up to half a minute (`Liveness`), and a note made
   * in that time got its id from the path alone. `recent`: an answer a second old will do - a scan asks for file after file.
   */
  private async indexProven(recent: boolean): Promise<boolean> {
    return this.indexCurrent && (await this.socket.confirm(indexRoom(this.options.vaultId), recent ? PROOF_MS : 0)) && !this.stopped
  }

  /**
   * Files this device never agreed on with anyone, until it did: each is a file and nothing else, whatever note the index
   * has at its place by then. Deleted or renamed, that note was deleted for everyone, or became this file (1.2.3). By
   * `pathKey`; `found`: it was not made where it lies, so in a shared folder it is asked about.
   */
  private readonly waiting = new Map<string, { path: string; found: boolean }>()
  /** Notes this device registered since it started: their entries are its own, and go with their files. */
  private readonly registered = new Set<string>()
  /**
   * Places where vault and server had a note each as this device joined: compared, and what becomes of them chosen by the
   * person - the same note, if not agreed on yet. Without it, a device that lost its connection while it joined took a
   * delete or a rename made meanwhile for one of a file nobody knew, and it was undone.
   */
  private readonly met = new Set<string>()

  metAtJoining(paths: string[]): void {
    for (const path of paths) this.met.add(path)
  }

  private neverMet(path: string): boolean {
    return this.state.docAt(path) === undefined && !this.met.has(path)
  }

  /** Whether a note made here waits to be taken in: it is in its file alone so far, and in no outbox. */
  get waitingFiles(): boolean {
    return Array.from(this.waiting.values()).some(({ path }) => {
      const file = this.app.vault.getAbstractFileByPath(path)
      return file instanceof TFile && !this.isExcluded(path)
    })
  }

  private awaitingIndex = false

  /** What waits for the index to be current is looked at again then, on this connection or the next. */
  private whenIndexCurrent(): void {
    if (this.awaitingIndex) return
    this.awaitingIndex = true
    void this.whenIndexSynced().then(async () => {
      this.awaitingIndex = false
      if (this.stopped) return
      await this.resume()
      // A note shown in an editor can be bound now.
      for (const listener of this.readyListeners) listener()
    }).catch((error: unknown) => log.error('looking at the notes again once the index was there failed', error))
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.unwatchChanged?.()
    this.unwatchChanged = null
    this.refreshedListeners.clear()
    if (this.evictTimer !== null) window.clearTimeout(this.evictTimer)
    this.evictTimer = null
    if (this.duplicatesTimer !== null) window.clearTimeout(this.duplicatesTimer)
    this.duplicatesTimer = null
    this.oldNames.stop()
    this.stuck.stop()
    for (const timer of this.writeTimers.values()) window.clearTimeout(timer)
    this.writeTimers.clear()
    this.changedAt.clear()
    // Let file operations already under way record their outcome. Saving the
    // state before a pull finished forgot that this device has the note, and
    // a delete from elsewhere was then no longer applied to it.
    await Promise.race([
      Promise.all(Array.from(this.locks.values())),
      new Promise((resolve) => window.setTimeout(resolve, STOP_DRAIN_MS))
    ])
    for (const { timer } of this.ownWrites.values()) window.clearTimeout(timer)
    this.ownWrites.clear()
    for (const handle of this.handles.values()) await handle.destroy()
    this.handles.clear()
    this.readyListeners.clear()
    this.leaveListeners.clear()
    this.socket.unregister(indexRoom(this.options.vaultId))
    try {
      await this.indexCursor?.flush()
      await this.indexStore?.destroy()
    } catch (error) {
      log.error('closing the local index failed', error)
    }
    await this.state.close()
  }

  private async pool<T>(items: T[], task: (item: T) => Promise<void>): Promise<void> {
    let next = 0
    const worker = async (): Promise<void> => {
      while (!this.stopped && next < items.length) {
        const item = items[next]
        next += 1
        try {
          await task(item)
        } catch (error) {
          log.error('syncing a note failed', error)
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker))
  }

  // --- document lifecycle ----------------------------------------------------

  private touch(docId: string): void {
    this.lastUsed.set(docId, Date.now())
  }

  async handleFor(docId: string): Promise<DocHandle> {
    // In flight first: the handle is in the map before its local state has
    // loaded, and a second caller must not see that empty document.
    const pending = this.inFlight.get(docId)
    if (pending) return pending
    const existing = this.handles.get(docId)
    if (existing && !existing.isDestroyed) {
      this.touch(docId)
      return existing
    }

    const creation = (async () => {
      // Being let go: its database first writes its cursor, or the second
      // opening read the one before and asked for frames it already had.
      await this.closing.get(docId)
      this.socket.unwatch(docRoom(docId))
      const handle = new DocHandle(
        docId,
        this.options.vaultId,
        this.socket,
        this.options.user,
        {
          shared: this.isShared(docId),
          readOnly: this.isReadOnly(docId),
          crypto: this.access.docCrypto(docId, this.index.entry(docId)),
          history: this.history,
          owned: !this.index.entry(docId)?.owner,
          folder: this.access.roomFolder?.(docId, this.index.entry(docId)) ?? null,
          unsent: { mark: () => this.state.markUnsent(docId), clear: () => this.state.clearUnsent(docId) }
        },
        this.openLocal
      )
      this.handles.set(docId, handle)
      this.touch(docId)
      await handle.open()
      for (const listener of this.openedListeners) {
        try {
          listener(docId, handle)
        } catch (error) {
          log.warn(`${docId}: a listener to its opening failed`, error)
        }
      }
      handle.ytext.observe((_event, transaction) => {
        if (this.editorOwned.has(docId)) this.hold(docId, handle.text())
        const at = transaction.origin === this.socket ? this.socket.applyingAuthorTs : Date.now()
        if (at !== null) this.lastChanged.set(docId, Math.max(this.lastChanged.get(docId) ?? 0, at))
        if (transaction.origin === SYNC_ORIGIN) return
        this.noteChangeTime(docId, transaction.origin === this.socket ? this.socket.applyingAuthorTs : null)
        this.scheduleWrite(docId)
      })
      return handle
    })()

    this.inFlight.set(docId, creation)
    try {
      return await creation
    } finally {
      this.inFlight.delete(docId)
      void this.evict()
    }
  }

  /**
   * Releases the least recently used documents, to hold no more than the
   * limit in memory. A note let go is watched instead (0.9.2): the server
   * says when its log moves on, and it is caught up then (`remoteChanged`).
   * Never one whose last change the server has not acknowledged - it would
   * be stored here and not sent until opened again -, nor one held for the
   * user's decision about a server that lost data.
   */
  private async evict(): Promise<void> {
    const limit = Math.max(this.options.maxLoadedDocuments, this.pinned.size + 1)
    if (this.handles.size <= limit) return
    const candidates = Array.from(this.handles.keys())
      .filter((docId) => this.mayLetGo(docId))
      .map((docId) => ({ docId, used: this.lastUsed.get(docId) ?? 0 }))
      .sort((a, b) => a.used - b.used)

    for (const { docId, used } of candidates) {
      if (this.handles.size <= limit) break
      // Asked again: letting go of the ones before it took a while, and an editor may have opened it since, or someone typed.
      if (!this.handles.has(docId) || !this.mayLetGo(docId) || (this.lastUsed.get(docId) ?? 0) !== used) continue
      await this.dropHandle(docId, false, true)
    }
    // Notes still sending, or writing their files, are let go once they are done.
    if (this.handles.size > limit && this.evictTimer === null && !this.stopped) {
      this.evictTimer = window.setTimeout(() => {
        this.evictTimer = null
        void this.evict()
      }, EVICT_AGAIN_MS)
    }
  }

  private mayLetGo(docId: string): boolean {
    const room = docRoom(docId)
    return (
      !this.pinned.has(docId) &&
      !this.kept.has(docId) &&
      !this.inFlight.has(docId) &&
      !this.writeTimers.has(docId) &&
      !this.locks.has(docId) &&
      !this.editorOwned.has(docId) &&
      !this.closing.has(docId) &&
      this.socket.isSettled(room) &&
      !this.socket.isHeld(room)
    )
  }

  /** `watch`: the note was only let go for memory, and is watched from now on; otherwise it is gone. */
  private async dropHandle(docId: string, clearLocal = false, watch = false): Promise<void> {
    const timer = this.writeTimers.get(docId)
    if (timer !== undefined) window.clearTimeout(timer)
    this.writeTimers.delete(docId)
    this.changedAt.delete(docId)
    const handle = this.handles.get(docId)
    const room = docRoom(docId)
    const seq = this.socket.lastSeqOf(room)
    const hash = this.socket.lastHashOf(room)
    this.handles.delete(docId)
    this.lastUsed.delete(docId)
    this.held.delete(docId)
    if (!handle) {
      if (!watch) this.socket.unwatch(room)
      return
    }
    const closed = handle.destroy(clearLocal).finally(() => {
      if (this.closing.get(docId) === closed) this.closing.delete(docId)
    })
    this.closing.set(docId, closed)
    await closed
    if (watch && !this.stopped && !this.handles.has(docId) && !this.inFlight.has(docId)) this.socket.watch(room, seq, hash)
    else if (!watch) this.socket.unwatch(room)
  }

  /**
   * The log of a note this device let go moved on: it is caught up the normal
   * way - loaded, its file reconciled (invariants 1, 7, 8 and 10 as ever) -
   * and let go again once the limit needs the room.
   */
  private remoteChanged(room: string): void {
    if (this.stopped || !this.ready || !room.startsWith('doc:')) return
    const docId = roomSubject(room)
    const entry = this.index.entry(docId)
    if (!entry || entry.deletedAt || this.handles.has(docId) || this.inFlight.has(docId)) return
    this.stale.add(docId)
    this.catchUpStale()
  }

  private catchUpStale(): void {
    while (!this.stopped && this.catchingUp.size < CONCURRENCY) {
      const docId = Array.from(this.stale).find((candidate) => !this.catchingUp.has(candidate))
      if (!docId) return
      this.catchingUp.add(docId)
      void this.catchUp(docId)
        .catch((error: unknown) => log.error(`catching up ${this.index.pathFor(docId) ?? docId} failed`, error))
        .finally(() => {
          this.catchingUp.delete(docId)
          this.stale.delete(docId)
          this.catchUpStale()
        })
    }
  }

  private async catchUp(docId: string): Promise<void> {
    let file = this.fileFor(docId)
    if (!file) {
      await this.handleFor(docId)
      // Its rename may have been carried out while it opened.
      file = this.fileFor(docId)
      if (!file) this.missed(docId)
    }
    if (file) await (this.tracks(file) ? this.syncFile(file) : this.handleFor(docId))
    log.debug(`${this.index.pathFor(docId) ?? docId}: caught up after another device changed it`)
    for (const listener of this.refreshedListeners) listener(docId)
  }

  /** What the note says now found no file at its place to go into; one this device never had is pulled, as ever. */
  private missed(docId: string): void {
    if (this.state.get(docId)) this.unwritten.add(docId)
  }

  /** A note's file lies at its place now: what it was to say meanwhile goes into it. */
  private arrived(docId: string): void {
    if (!this.unwritten.delete(docId)) return
    if (this.handles.has(docId)) this.scheduleWrite(docId)
    else this.catchUpSoon(docId)
  }

  private catchUpSoon(docId: string): void {
    this.stale.add(docId)
    this.catchUpStale()
  }

  /** A note let go was caught up because another device changed it - its shared files may have changed too. */
  onRefreshed(listener: (docId: string) => void): () => void {
    this.refreshedListeners.add(listener)
    return () => this.refreshedListeners.delete(listener)
  }

  // --- a server that lost data or was rolled back ---------------------------------

  /** This device is right: its whole note goes to the server again, with its history. */
  async keepLocal(docId: string): Promise<void> {
    const room = docRoom(docId)
    this.socket.keepLocal(room, await this.history.entries(room))
  }

  /**
   * The server is right - it was restored on purpose. This device's text is
   * backed up, its copy of the note dropped and fetched again from the
   * server; the file then follows. A note the server does not have at all is
   * seeded again from the file, so nothing that exists here disappears.
   */
  async adoptServer(docId: string): Promise<void> {
    await this.withLock(docId, async () => {
      const file = this.fileFor(docId)
      const path = file?.path ?? this.index.pathFor(docId) ?? docId
      const text = file && this.exists(file) ? await this.app.vault.read(file) : (this.handles.get(docId)?.text() ?? '')
      if (text.length > 0) await this.backups.write(path, 'local', text)
      await this.dropHandle(docId, true)
    })
    const file = this.fileFor(docId)
    if (file && this.exists(file)) await this.syncFile(file)
  }

  // --- a device new to the vault (`Joining`) ---------------------------------------

  /** What the server's copy of a note says, its file left alone; null while that is not known. */
  async serverText(docId: string): Promise<string | null> {
    return this.using(docId, async (handle) => ((await handle.whenRemoteReady(this.options.syncTimeoutMs)) ? handle.text() : null))
  }

  /**
   * The server's version into the file, taken as agreed: the person chose the server's state
   * over this vault's, a copy of the whole vault made first. False while the server's copy is
   * not known - the note is merged then, as ever.
   */
  async takeServerText(path: string): Promise<boolean> {
    const docId = this.index.docIdForPath(path)
    const file = this.app.vault.getAbstractFileByPath(path)
    if (!docId || !(file instanceof TFile)) return false
    return this.withLock(docId, async () => {
      if (this.stopped || !this.exists(file)) return false
      const handle = await this.handleFor(docId)
      if (!(await handle.whenRemoteReady(this.options.syncTimeoutMs))) return false
      const text = handle.text()
      if ((await this.app.vault.read(file)) !== text) await this.writeFile(docId, file, text, true)
      await this.recordAgreement(docId, file, text)
      log.info(`${path}: took the server's version, ${text.length} chars`)
      return true
    })
  }

  /**
   * This vault's version over the server's (joining, "Overwrite the server", 0.9.33): the server's
   * text taken for the base file and note last agreed on, so the start finds the file changed here
   * and sends it as an edit - merged three ways against that base, so what another device writes
   * meanwhile stays. The server's text is backed up first (invariant 2); the history keeps it too.
   * False while the server's copy is not known: the note is merged then, as ever.
   */
  async serverAsBase(path: string): Promise<boolean> {
    const docId = this.index.docIdForPath(path)
    const file = this.app.vault.getAbstractFileByPath(path)
    if (!docId || !(file instanceof TFile)) return false
    return this.withLock(docId, async () => {
      if (this.stopped || !this.exists(file)) return false
      const handle = await this.handleFor(docId)
      if (!(await handle.whenRemoteReady(this.options.syncTimeoutMs))) return false
      const text = handle.text()
      if (text.length > 0) await this.backups.write(path, 'remote', text)
      await this.state.setBaseText(docId, text)
      // Not as agreed in time or size: the start reads the file, and finds it changed.
      this.state.set(docId, { path, mtime: 0, size: -1 })
      log.info(`${path}: this vault's version goes over the server's, the server's ${text.length} chars backed up`)
      return true
    })
  }

  /** When a note last changed, by its author's clock: since it was opened, else the newest change this device kept; null: not known. */
  async lastChange(docId: string): Promise<number | null> {
    const seen = this.lastChanged.get(docId)
    if (seen !== undefined) return seen
    const entries = await this.history.entries(docRoom(docId)).catch(() => [])
    return entries.at(-1)?.authorTs ?? null
  }

  /** A folder and those above it, for a place a note is put at. False: it is not there - a name this device cannot give, say. */
  async makeFolder(path: string): Promise<boolean> {
    await this.ensureFolder(path)
    return this.app.vault.getAbstractFileByPath(path) instanceof TFolder
  }

  /** Where a shared folder last lay on this device; undefined for one that never did. */
  folderPlace(folderId: string): string | undefined {
    return this.state.folderPlace(folderId)
  }

  setFolderPlace(folderId: string, path: string | undefined): void {
    this.state.setFolderPlace(folderId, path)
  }

  /** Changes in shared folders the last run did not get to weigh (`StateStore.toWeigh`). */
  toWeigh(): ToWeigh | null {
    return this.state.toWeigh()
  }

  keepToWeigh(what: () => ToWeigh | null): void {
    this.state.keepToWeigh(what)
  }

  /** Where a shared folder lay that the person is still asked about (`StateStore.askedPlace`). */
  askedPlace(folderId: string): string | undefined {
    return this.state.askedPlace(folderId)
  }

  setAskedPlace(folderId: string, path: string | undefined): void {
    this.state.setAskedPlace(folderId, path)
  }

  keepFolderPlaces(live: Set<string>): void {
    this.state.keepFolderPlaces(live)
  }

  // --- moves nobody saw (`Moves`, docs/MOVES.md) ------------------------------------

  /** `displaced`: of `docIds`, those with another file at their place. */
  holdMoves(docIds: string[], paths: string[], displaced: string[] = []): void {
    for (const docId of docIds) this.heldMoves.add(docId)
    for (const path of paths) this.heldMovePaths.add(pathKey(path))
    for (const docId of displaced) this.displaced.add(docId)
    this.state.setDisplaced(displaced, true)
  }

  /** Whether the file at a path is asked about: nobody's yet. */
  isHeldPath(path: string): boolean {
    return this.heldMovePaths.has(pathKey(path))
  }

  setFolderCase(folderCase: FolderCase): void {
    this.folderCase = folderCase
  }

  /**
   * A note whose file changed its place by the letters' case alone while nobody looked, the index told already: the folder it
   * is shared in hears of it once the store runs.
   */
  recased(docId: string, change: { from: string; lay: string; to: string; told: boolean }): void {
    const known = this.state.get(docId)
    if (known) this.state.set(docId, { ...known, path: change.to })
    if (!change.told) return
    const { from, lay, to } = change
    this.early.push(() => Promise.resolve(this.told({ kind: 'renamed', docId, from, lay, to, unseen: true })))
  }

  /** Whether another file lies at the place of a note that is asked about; `wasDisplaced`: so it was when last asked, before this start. */
  isDisplaced(docId: string): boolean {
    return this.displaced.has(docId)
  }

  wasDisplaced(docId: string): boolean {
    return this.state.isDisplaced(docId)
  }

  /** The live note whose file lies at a path here. */
  liveAt(path: string): string | undefined {
    const docId = this.lyingAt(path)
    return docId !== undefined && this.index.pathFor(docId) !== undefined ? docId : undefined
  }

  /** What a file says of being the note, by what this device last agreed on for it. */
  async asLast(docId: string, file: TFile): Promise<AsLast> {
    const base = await this.baseFor(docId)
    if (base === null || base !== (await this.app.vault.read(file))) return 'other'
    if (base.trim() === '') return 'alike'
    for (const { docId: other } of this.index.live()) {
      if (other !== docId && this.state.get(other)?.size === file.stat.size && (await this.state.baseText(other)) === base) return 'alike'
    }
    return 'itself'
  }

  /** Whether a note is gone from its place since nobody looked, and not answered about yet. */
  isMissing(docId: string): boolean {
    return this.heldMoves.has(docId)
  }

  releaseMoves(docIds: string[], paths: string[]): void {
    for (const docId of docIds) {
      this.heldMoves.delete(docId)
      this.displaced.delete(docId)
    }
    this.state.setDisplaced(docIds, false)
    for (const path of paths) this.heldMovePaths.delete(pathKey(path))
  }

  /**
   * Nothing of a shared folder is pulled while the person is asked where it went: a note somebody else added made its old
   * place a folder again, and every note that had moved then left its share (audit 17, M1).
   */
  holdFolder(folderId: string): void {
    this.heldFolders.add(folderId)
  }

  releaseFolder(folderId: string): void {
    this.heldFolders.delete(folderId)
  }

  private isHeld(docId: string): boolean {
    const folderId = this.index.entry(docId)?.folder
    return this.heldMoves.has(docId) || (folderId !== undefined && this.heldFolders.has(folderId))
  }

  /**
   * A note of a shared folder found where the person said the folder went: the index names it there already
   * (`Folders.movedTo`), so its file is taken for it, and the two reconciled as `takeMove` does.
   */
  async foundAt(docId: string, file: TFile): Promise<boolean> {
    const to = this.index.pathFor(docId)
    if (!this.ready || !to || this.index.entry(docId)?.deletedAt || !this.exists(file)) return false
    await this.withLock(docId, async () => {
      const known = this.state.get(docId)
      if (known) this.state.set(docId, { ...known, path: file.path })
    })
    this.releaseMoves([docId], [file.path])
    // Under another name than the index's, which this device could not give: tried again, or kept once more.
    if (file.path !== to) await this.followRename(docId, to)
    if (this.idAt(file.path) === docId) await this.syncFile(file)
    return true
  }

  /**
   * A move Obsidian never reported, confirmed by the person. `here` carries out the rename event that never came;
   * `server` moves the file back to where the index has the note. Then file and note are reconciled - three ways against
   * the base this device agreed on, so what was written on both sides stays. False when the note or the place is no
   * longer as asked.
   */
  async takeMove(docId: string, file: TFile, keep: 'here' | 'server'): Promise<boolean> {
    const from = this.index.pathFor(docId)
    if (!this.ready || !from || this.index.entry(docId)?.deletedAt || !this.exists(file)) return false
    const at = file.path
    const lay = this.state.get(docId)?.path ?? from
    const displaced = this.displaced.has(docId)
    if (displaced && at === from && at === lay) {
      // The file at its place is the note after all, changed while nobody looked.
      this.releaseMoves([docId], [at])
      await this.syncFile(file)
      return true
    }
    if (vaultHolds(this.app.vault, from) && !(displaced && keep === 'here')) return false
    if (keep === 'here' && this.index.pathTaken(at)) return false
    this.releaseMoves([docId], [at])
    if (keep === 'here') {
      await this.onRename(file, from, lay, true)
    } else {
      const moved = await this.withLock(docId, async () => {
        if (this.stopped || vaultHolds(this.app.vault, from) || !this.exists(file)) return false
        await this.ensureFolder(parentOf(from))
        // Not `fileManager.renameFile`: nothing rewrote the links when the file moved, so nothing needs rewriting back.
        try {
          await this.app.vault.rename(file, from)
        } catch (error) {
          // A name this device cannot give: back where it lay here, under the name it had.
          if (lay === from || vaultHolds(this.app.vault, lay)) throw error
          await this.ensureFolder(parentOf(lay))
          // Before the rename: its event must find the note.
          this.oldNames.failed(docId, lay, from)
          await this.app.vault.rename(file, lay).catch((again: unknown) => {
            this.oldNames.drop(docId)
            throw again
          })
        }
        const known = this.state.get(docId)
        if (known) this.state.set(docId, { ...known, path: file.path })
        return true
      })
      if (!moved) return false
    }
    log.info(`${at}: the note of ${from}, moved while Mycel was not running; kept at ${file.path}`)
    await this.syncFile(file)
    return true
  }

  /**
   * A note deleted while Mycel was not running, confirmed by the person: the delete event that never came - a tombstone,
   * restorable from the trash -, the text this device holds backed up first (invariant 2).
   */
  async deleteUnseen(docId: string): Promise<boolean> {
    const path = this.index.pathFor(docId)
    if (!this.ready || !path || this.index.entry(docId)?.deletedAt) return false
    if (vaultHolds(this.app.vault, path) && !this.displaced.has(docId)) return false
    const text = await this.serverText(docId).catch(() => null)
    if (text) await this.backups.write(path, 'remote', text)
    const lay = this.lastAt(docId) ?? path
    this.releaseMoves([docId], [])
    await this.remove(docId, lay, true)
    return Boolean(this.index.entry(docId)?.deletedAt)
  }

  /** A note gone here, brought back from the server as a start did before 1.0.7. */
  async bringBack(docId: string): Promise<boolean> {
    const path = this.index.pathFor(docId)
    if (!this.ready || !path || this.index.entry(docId)?.deletedAt) return false
    // Another file lies there: no place to bring it back to.
    if (this.displaced.has(docId) && vaultHolds(this.app.vault, path)) return false
    this.releaseMoves([docId], [])
    await this.withLock(docId, () => this.pull(docId))
    return this.fileFor(docId) !== null
  }

  private forget(docId: string): void {
    this.state.forget(docId)
    this.agreed.delete(docId)
    this.oldNames.drop(docId)
    this.stuck.drop(docId)
    this.unwritten.delete(docId)
  }

  // --- file <-> document -----------------------------------------------------

  /** Where a note lies here: where the index has it, but for one this device could not give its new name. */
  pathOf(docId: string): string | undefined {
    return this.oldNames.placeOf(docId) ?? this.index.pathFor(docId)
  }

  /** Where this device last had a note's file, wherever the index has the note by now; undefined for one it never had. */
  lastAt(docId: string): string | undefined {
    return this.state.get(docId)?.path
  }

  /** The note a path of this vault is, by the same rule. */
  private idAt(path: string): string | undefined {
    const docId = this.oldNames.idAt(path) ?? this.ofTwo(path) ?? this.index.docIdForPath(path)
    return docId !== undefined && this.displaced.has(docId) ? undefined : docId
  }

  /** With two notes at one path, until they are one or one has moved aside: the one whose file this device has there. */
  private ofTwo(path: string): string | undefined {
    const had = this.state.docAt(path)
    return had !== undefined && this.index.pathFor(had) === path ? had : undefined
  }

  /**
   * The note whose file lies at a path of this vault: one another device moved on or deleted whose file has not followed
   * yet, whoever has its name in the index by now, else the one the index has there. By the index alone, deleting such a
   * file by hand deleted the note that had taken its name, and renaming it renamed that one, everywhere (audit 19, M3).
   */
  private lyingAt(path: string): string | undefined {
    const had = this.state.docAt(path)
    // What lies in an excluded folder is each device's own: the index only says what others have there. By it alone, a note
    // of this device's deleted there was deleted on the one that had archived another of that name (audit 21, M1).
    if (!this.isExcluded(path) && (had === undefined || !this.movedOn(path))) return this.idAt(path)
    return had !== undefined && this.displaced.has(had) ? undefined : had
  }

  /** The note a rename moved: the one the index has at its new place, for a rename this device carries out - else whose file lay at the old one. */
  private movedTo(path: string, oldPath: string): string | undefined {
    const there = this.index.docIdForPath(path)
    // In an excluded folder that may be another device's alone, of the same name.
    const isIt = there !== undefined && (!this.isExcluded(path) || [path, oldPath].includes(this.state.get(there)?.path ?? ''))
    return isIt ? there : this.lyingAt(oldPath)
  }

  /** The name a note moved to `path` gets in the index: one beside it, where another device has a note of its own at that name in an excluded folder. */
  private nameAt(docId: string, path: string): string {
    const there = this.isExcluded(path) && this.index.pathFor(docId) !== path && this.index.pathTaken(path, this.index.pathFor(docId))
    return there ? this.freeBeside(path) : path
  }

  /** The first free name beside one that is taken. */
  private freeBeside(path: string): string {
    let free = numbered(path, 2)
    for (let n = 3; vaultHolds(this.app.vault, free) || this.index.pathTaken(free); n += 1) free = numbered(path, n)
    return free
  }

  /** The file a note has here, if any - not another's that has yet to leave its place. */
  fileFor(docId: string): TFile | null {
    const path = this.pathOf(docId)
    if (!path || this.displaced.has(docId) || this.isAnothers(docId, path)) return null
    const file = this.app.vault.getAbstractFileByPath(path)
    return file instanceof TFile ? file : null
  }

  private scheduleWrite(docId: string): void {
    if (this.stopped || this.editorOwned.has(docId)) return
    const existing = this.writeTimers.get(docId)
    if (existing !== undefined) window.clearTimeout(existing)
    const timer = window.setTimeout(() => {
      this.writeTimers.delete(docId)
      void this.withLock(docId, () => this.writeToFile(docId))
    }, this.options.writeDebounceMs)
    this.writeTimers.set(docId, timer)
  }

  /** Projects the document onto disk. The document is the source of truth. */
  private async writeToFile(docId: string): Promise<void> {
    // Checked again here: an editor may have claimed the note since this was
    // scheduled, and from then on Obsidian is the only writer. And not before the
    // start: a device new to the vault reads notes to compare while nothing may be
    // written yet (`Joining`), and the start's scan reconciles every file anyway.
    if (this.stopped || !this.indexReady || this.editorOwned.has(docId)) return
    const handle = this.handles.get(docId)
    if (!handle) return
    const file = this.fileFor(docId)
    if (!file) {
      this.missed(docId)
      return
    }
    // An editor shows it, not bound yet: its binding brings the document in
    // (`settleShown`); written now, the reload would drop what is being typed.
    if (this.shownInEditor(file.path)) return
    const text = handle.text()
    try {
      const current = await this.app.vault.read(file)
      if (current === text) {
        await this.recordAgreement(docId, file, text)
        return
      }
      const base = await this.baseFor(docId)
      if (this.keptApart(file.path, current, base)) return
      // A plain overwrite is only safe for a note that agreed with its
      // document this session, and whose file has not changed since. Anything
      // else - a document whose state was never confirmed, a file edit not yet
      // taken in - goes through the reconcile, which knows how to keep both.
      if (
        !this.agreed.has(docId) ||
        (current !== base && current !== this.recentWrite(docId) && !this.heldBefore(docId, current))
      ) {
        await this.reconcileFile(docId, file)
        return
      }
      // A note emptied elsewhere keeps a copy here, always: on a device that was away the emptying came through
      // here or through the reconcile by timing alone, and only the reconcile kept one (1.0.15).
      if (text.length === 0) await this.backups.write(file.path, 'local', current)
      await this.writeFile(docId, file, text, true)
      await this.recordAgreement(docId, file, text)
    } catch (error) {
      log.error(`writing ${file.path} failed`, error)
    }
  }

  /**
   * Whether what a file in an excluded folder says was written there: this device's alone, neither sent nor written over.
   * The next change from anywhere else had it merged into the note, and so on every device and with everyone the note is
   * shared with (audit 22, M1). Out of the folder again, it is merged three ways from where file and note last agreed.
   */
  private keptApart(path: string, text: string, base: string | null): boolean {
    return this.isExcluded(path) && text !== base
  }

  /**
   * Remembers that file and document say the same thing. This snapshot is what
   * a later reconcile uses to tell an addition from a deletion.
   */
  private async recordAgreement(docId: string, file: TFile, text: string): Promise<void> {
    await this.state.setBaseText(docId, text)
    this.state.set(docId, { path: file.path, mtime: file.stat.mtime, size: file.stat.size, ...this.checkpoint(docId) })
    this.agreed.add(docId)
    this.waiting.delete(pathKey(file.path))
    this.met.delete(file.path)
  }

  /**
   * Where the note's log stands, when that is all there is to it: caught up, nothing of this
   * device's unsent or held. A start that finds its file unchanged watches the note from there
   * (`restsAtStart`); without it, the note is opened as ever.
   */
  private checkpoint(docId: string): { seq?: number; hash?: string; framesOnly?: boolean } {
    const room = docRoom(docId)
    if (!this.socket.isSynced(room) || !this.socket.isSettled(room) || this.socket.isHeld(room)) return {}
    const hash = this.socket.lastHashOf(room)
    const seq = this.socket.lastSeqOf(room)
    return hash ? { seq, hash, framesOnly: true } : { seq, framesOnly: true }
  }

  baseText(docId: string): Promise<string | null> {
    return this.baseFor(docId)
  }

  /**
   * The last text file and note agreed on. A note that carries on one whose
   * share ended starts from that one's: the device that forked moves the base
   * along (`forkInto`), but on another device of the account the new note can
   * be reconciled first - the index change arrived between the remote deletes
   * and the scan -, and without a base its file was merged as a union, the
   * words changed meanwhile kept twice.
   */
  private async baseFor(docId: string): Promise<string | null> {
    const own = await this.state.baseText(docId)
    if (own !== null) return own
    for (const { docId: earlier, entry } of this.index.deleted()) {
      if (entry.forkedTo !== docId || !this.state.get(earlier)) continue
      const inherited = await this.state.baseText(earlier)
      if (inherited !== null) return inherited
    }
    return null
  }

  private applyToDocument(handle: DocHandle, target: string): void {
    const edits = textEdits(handle.text(), target)
    if (edits.length === 0) return
    handle.doc.transact(() => applyTextEdits(handle.ytext, edits), SYNC_ORIGIN)
  }

  /**
   * Fills an empty document from its file with the insertion every device
   * derives alike (`seed.ts`), and returns what the document says afterwards.
   * Whatever arrived while this waited stays: with no base to tell additions
   * from deletions, only a union is safe - replacing it, as before, deleted it.
   */
  private seedDocument(handle: DocHandle, text: string): string {
    const current = handle.text()
    if (current === text) return text
    if (current.length > 0) {
      this.applyToDocument(handle, mergeAdditively(current, text))
      return handle.text()
    }
    Y.applyUpdate(handle.doc, seedUpdate(handle.docId, text), SYNC_ORIGIN)
    // A seed applied and deleted before is a no-op in Yjs. `reconcile` seeds
    // only documents that never carried anything, so that should not happen -
    // but if it did, the file's text would silently not get in.
    if (handle.text() !== text) this.applyToDocument(handle, text)
    return handle.text()
  }

  /**
   * Brings one note into agreement. Everything that can lose text funnels
   * through here, and every branch that can delete takes a backup first.
   */
  async syncFile(file: TFile, found = false, overwritten = false): Promise<void> {
    // Asked again each time: what came to lie there after the first may be on its way out by now too.
    for (let leaving = this.leavingAt(file.path); leaving; leaving = this.leavingAt(file.path)) await leaving
    if (!this.tracks(file) || this.aside.has(file.path) || this.heldMovePaths.has(pathKey(file.path))) return
    const path = file.path
    const kept = (docId: string | undefined): boolean => {
      if (docId ? this.isAnothers(docId, path) : this.movedOn(path) || this.creating.has(pathKey(path))) return true
      // Asked about, it is gone from there: a file at its place is not it before the person said so.
      return docId !== undefined && this.heldMoves.has(docId)
    }
    let known = this.idAt(path)
    if (kept(known)) return
    // A file this device never agreed on, while it does not know what the others made - the index not caught up -, is a file
    // and nothing else until it does. By its path alone it got the id of the note another device made there meanwhile, and
    // back online the two were one: a private one went to everyone the other was shared with by then (1.2.3). Nor is the
    // note there its own before: half an index names a note and does not say yet who else has it. In a shared folder, made
    // here, it is the folder's people's either way, and theirs made at its place the same note.
    if (!known || !(this.state.get(known) || this.agreed.has(known))) {
      found ||= this.waiting.get(pathKey(path))?.found === true
      if (known || found || !(await this.index.isFolders(path))) {
        // Before the server is asked: renamed or deleted while it answers, the note it named by then was.
        if (!known || !(this.registered.has(known) || this.met.has(path))) this.waiting.set(pathKey(path), { path, found })
        if (!(await this.indexProven(known !== undefined || found))) {
          this.whenIndexCurrent()
          return
        }
        // Renamed meanwhile, its event went on with it.
        if (!this.tracks(file) || file.path !== path) return
        known = this.idAt(path)
        if (kept(known)) return
      }
    }
    let created = false
    // A note found, not made here, takes an id of the vault's own even in a shared folder's place: it is the folder's
    // only once asked, and an id of the folder's scheme would make it the folder's room from its first frame.
    const docId =
      known ??
      (await this.index.ensure(
        path,
        () => {
          created = true
        },
        found
      ))
    if (!known && (file.path !== path || !this.exists(file))) {
      // Deleted or renamed while its id was being derived. An entry left at
      // that path would be pulled straight back in as a note of its own.
      if (this.index.pathFor(docId) === path) this.index.markDeleted(docId)
      if (this.exists(file)) await this.syncFile(file, found)
      return
    }
    if (created) {
      this.registered.add(docId)
      this.waiting.delete(pathKey(path))
    }
    // Before the note is loaded: a note new in a shared folder is the folder's from its first frame.
    if (created) this.told(found ? { kind: 'created', docId, path, found } : { kind: 'created', docId, path })
    await this.withLock(docId, () => this.reconcileFile(docId, file, overwritten))
  }

  /**
   * Whether the file here is a note's that another device renamed or deleted, and this one has not carried that out yet:
   * its rename or delete is on its way (`applyRemoteIndexChanges`) and takes along what was written here meanwhile.
   * Taken for a note new here - this device's own write into it reported a moment after the index moved on is enough -,
   * the note came back at its old place, on every device (1.1.12).
   */
  movedOn(path: string): boolean {
    const docId = this.state.docAt(path)
    return docId !== undefined && this.index.entry(docId) !== undefined && this.pathOf(docId) !== path
  }

  /**
   * Whether the file at the place of a note is still the one another note had there: deleted or moved away on another device,
   * where this one took its name since, and not carried out here yet. Taken for the note's own, the text of the one deleted
   * came back in the other - merged into a new note, or in place of what a note moved there said, on every device (1.1.20).
   * So with one that keeps an old name here and is still to make way (`KeptNames`).
   */
  private isAnothers(docId: string, path: string): boolean {
    if (this.state.docAt(path) === docId) return false
    return this.isExcluded(path) || this.movedOn(path) || (this.oldNames.idAt(path) ?? docId) !== docId || this.liesElsewhere(docId, path)
  }

  /**
   * Whether the file this device has of a note still lies where it was, its rename to `path` to be carried out: what lies at
   * `path` is a file nobody knew, never the note. Taken for it, a private file replaced the text of a shared note, for
   * everyone who has it (audit 22, M2).
   */
  private liesElsewhere(docId: string, path: string): boolean {
    const lies = this.state.get(docId)?.path
    return lies !== undefined && lies !== path && this.app.vault.getAbstractFileByPath(lies) instanceof TFile
  }

  private leavingAt(path: string): Promise<void> | undefined {
    return this.leavingPaths.get(pathKey(path))
  }

  /**
   * Settles a note that is about to be shown in an editor. Resolves to its
   * document id once file and document agree, or null while that cannot be
   * established - the server has never been reached for an empty document.
   */
  async settle(file: TFile): Promise<string | null> {
    if (!this.tracks(file)) return null
    await this.syncFile(file)
    const docId = this.idAt(file.path)
    // The file another note left there, not gone yet: bound to the one that has its name now, what was typed into the old
    // text went into the new note, on every device (audit 19, M4).
    if (docId ? this.isAnothers(docId, file.path) : this.movedOn(file.path)) {
      this.refusedEditor = true
      return null
    }
    if (!docId || !this.agreed.has(docId)) return null
    // The editor binds to it next: the last to be let go, not the first.
    this.touch(docId)
    return docId
  }

  /** Notes waited for in vain (`answeredInTime`), looked at again once the server answers. */
  private readonly answersLate = new WeakSet<DocHandle>()

  /**
   * Whether the server's state of a note is known, waited for no longer than `syncTimeoutMs`. Answered only after that, the
   * note is looked at again by itself: nothing else would have, the connection standing, and a note made here stayed here,
   * one made elsewhere away, until the next change to it or to the index (1.1.20). Offline, the reconnect does it (`resume`).
   */
  private async answeredInTime(docId: string, handle: DocHandle): Promise<boolean> {
    if (await handle.whenRemoteReady(this.options.syncTimeoutMs)) return true
    if (this.socket.connected && !this.answersLate.has(handle)) {
      this.answersLate.add(handle)
      void this.socket.whenSynced(docRoom(docId)).then(async () => {
        this.answersLate.delete(handle)
        if (this.stopped || this.handles.get(docId) !== handle) return
        const file = this.fileFor(docId)
        if (file) await this.syncFile(file, true)
        else if (!this.isExcluded(this.index.pathFor(docId) ?? '')) await this.withLock(docId, () => this.pull(docId))
        // Shown in an editor, it can be bound now.
        for (const listener of this.readyListeners) listener()
      }).catch((error: unknown) => log.error(`${docId}: looking at it again once the server answered failed`, error))
    }
    return false
  }

  /**
   * Whether what is here of a note the server did not answer for is the note: all of it (`DocHandle.whole`), and not behind
   * where its file agreed with it last - what the system had not written yet when it ended Obsidian is missing here.
   */
  private holdsWhole(docId: string, handle: DocHandle): boolean {
    const agreed = this.state.get(docId)
    const behind = agreed?.framesOnly === true && agreed.seq !== undefined && handle.lastSeq < agreed.seq
    return handle.text().length > 0 && handle.whole && !behind
  }

  /**
   * What became of a file `pull` was making when Obsidian ended: nothing was agreed on yet, only what it was made of is
   * known. `torn`: the beginning of that, written no further - or nothing of it, which is not a file read as empty that
   * may hold something newer (`heldEmpty`): nobody wrote it but this device. `other`: not that file - its base is no base,
   * and goes, or all of the note would count as deleted in whatever lies there. Null: the file made, edited since or not.
   */
  private async unfinished(docId: string, local: string): Promise<'torn' | 'other' | null> {
    if (this.state.get(docId)) return null
    const made = await this.state.baseText(docId)
    if (made === null || made === local || this.index.deleted().some(({ entry }) => entry.forkedTo === docId)) return null
    if (made.startsWith(local)) return 'torn'
    if (alikeLines(made, local) >= ALIKE_LOW) return null
    await this.state.dropBaseText(docId)
    return 'other'
  }

  /** `outside`: the file came into an excluded folder just now, with something written into it before (`followRename`). */
  private async reconcileFile(docId: string, file: TFile, overwritten = false, outside = false): Promise<void> {
    // The index may have moved the note on while this waited for the lock,
    // or the file may be gone.
    if (this.stopped || this.pathOf(docId) !== file.path || !this.exists(file) || this.isAnothers(docId, file.path)) return
    // Asked again below, once the server answered: written there meanwhile, it is the folder's.
    const apart = async (text: string): Promise<boolean> => !outside && this.isExcluded(file.path) && this.keptApart(file.path, text, await this.baseFor(docId))
    if (this.isExcluded(file.path) && (await apart(await this.app.vault.read(file)))) return
    const handle = await this.handleFor(docId)

    if (this.editorOwned.has(docId)) {
      // The editor and the document are kept identical keystroke by
      // keystroke, and Obsidian writes the file from that editor. The file is
      // at best a slightly older copy of the same text; merging it back in
      // is what duplicated everything typed since it was saved.
      // A save the document has moved past is still an agreement: the text
      // both held, which a later merge has to take as its base.
      const local = await this.app.vault.read(file)
      if (local === handle.text() || this.heldBefore(docId, local)) await this.recordAgreement(docId, file, local)
      return
    }
    if (this.shownInEditor(file.path)) {
      await this.settleShown(docId, file, handle, overwritten)
      return
    }

    const remoteKnown = await this.answeredInTime(docId, handle)
    const local = await this.app.vault.read(file)
    const remote = handle.text()

    // Not reaching the server means the document state is unknown. Seeding or
    // merging against it could duplicate the note or delete the other side's
    // work, so only an exact match is safe to act on. Half of it here is as unknown as none.
    if (!remoteKnown && !this.holdsWhole(docId, handle)) {
      if (local.length > 0) {
        log.warn(`server unreachable, leaving ${file.path} untouched`)
      }
      return
    }
    if (await apart(local)) return
    const wasEmpty = this.wasEmpty.delete(docId)

    if (local === remote) {
      await this.recordAgreement(docId, file, local)
      return
    }
    if ((await this.unfinished(docId, local)) === 'torn') {
      if (local.length > 0) await this.backups.write(file.path, 'local', local)
      await this.writeFile(docId, file, remote, true)
      await this.recordAgreement(docId, file, remote)
      log.info(`${file.path}: only its beginning was written when Obsidian ended, written whole`)
      return
    }
    if (await this.heldEmpty(docId, file, local, remote, overwritten)) return

    if (this.isReadOnly(docId)) {
      // Someone else's note, shared to read. The server refuses changes from
      // here, so the file follows the document; what was edited locally is
      // kept as a backup rather than silently diverging.
      await this.backups.write(file.path, 'local', local)
      await this.writeFile(docId, file, remote)
      await this.recordAgreement(docId, file, remote)
      return
    }

    // A file Obsidian saved from an editor that has since let go: the
    // document went on from that text, so that is where file and document
    // last agreed - whatever base was recorded before.
    let base = this.heldBefore(docId, local) ? local : await this.baseFor(docId)
    if (wasEmpty && local.length > 0 && base !== null && local !== base) {
      log.info(`${file.path}: read as empty before, now other than where file and note last agreed - merged without a base, both kept`)
      base = null
    }
    // Someone else's note where this device holds a file it never agreed on: two notes, never one. Merged
    // without a base, the file's text went into their document - a private note of the person's, made on a
    // device that was offline while another of theirs accepted the share at that path (audit 2, H3).
    // A note never written yet is this device's own new one in their folder - a writer's: it seeds as ever.
    if (base === null && !this.agreed.has(docId) && this.isForeign(docId, file.path, handle, wasEmpty)) {
      // Read as empty it may hold something after all (invariant 37): moved as it is, never written over.
      if (local.length === 0) {
        if (await this.giveWay(file, docId)) await this.pull(docId)
        return
      }
      await this.setAsideFor(docId, file, local, remote, this.index.entry(docId)?.folder ?? null)
      return
    }
    this.toMerge.delete(file.path)
    const outcome = reconcile({ base, local, remote, pristine: handle.pristine })
    await this.applyOutcome(docId, file, handle, local, remote, base, outcome)
  }

  /**
   * Whether the text in the place of a note is another note's: one this device never agreed on there, and the note goes to
   * other people - someone else's, or this account's own with others in it. Merged without a base it went to all of them
   * (audit 2, H3; the own ones audit 22, M2). Not where the person chose to merge the two as this device joined the vault.
   */
  private isForeign(docId: string, path: string, handle: DocHandle, wasEmpty: boolean): boolean {
    const entry = this.index.entry(docId)
    if (handle.pristine || !entry) return false
    if (entry.owner) return true
    return entry.shared === true && this.state.docAt(path) !== docId && !wasEmpty && !this.toMerge.has(path)
  }

  /** Notes the person chose to merge with the server's as this device joined the vault, by path, until they are. */
  private readonly toMerge = new Set<string>()

  mergeAsChosen(paths: string[]): void {
    for (const path of paths) this.toMerge.add(path)
  }

  /**
   * A file out of the place of a note that is not it, renamed to a name of its own, where it becomes a note of its own -
   * the editor showing it goes along, which `setAsideFor` would write under.
   */
  private async giveWay(file: TFile, docId: string): Promise<boolean> {
    const path = file.path
    // Its new name may be another device's note's by now.
    if (!this.indexCurrent) {
      this.whenIndexCurrent()
      return false
    }
    const target = this.asidePath(path, this.index.entry(docId)?.folder ?? null)
    let own: string | null = null
    try {
      await this.ensureFolder(parentOf(target))
      // Before the rename, whose event must find it: by its old place alone it was the note's that has this name.
      own = await this.index.ensure(target, undefined, true)
      this.registered.add(own)
      this.waiting.delete(pathKey(path))
      await this.app.vault.rename(file, target)
    } catch (error) {
      if (own !== null) this.index.markDeleted(own)
      log.error(`${path}: moving it out of another note's place failed`, error)
      return false
    }
    this.told({ kind: 'created', docId: own, path: target, found: true })
    this.setAside(docId, path, target)
    void this.syncFile(file, true)
      .then(() => {
        for (const listener of this.readyListeners) listener()
      })
      .catch((error: unknown) => log.error(`syncing ${target} failed`, error))
    return true
  }

  private setAside(docId: string, path: string, target: string): void {
    log.warn(`${path}: a note of this vault lay where another note is; kept as ${target}, nothing of it went into that one`)
    const entry = this.index.entry(docId)
    const [there, went] = entry?.owner ? ['a note shared with you', 'to them'] : entry?.shared ? ['a note you share', 'to anyone'] : ['another note', 'into that one']
    new Notice(`A note of yours lay where ${there} is: yours is now "${target}", and nothing of it went ${went}.`, 15_000)
  }

  /** The file goes to a name of its own, a note of this account's; the note others have takes its place. */
  private async setAsideFor(docId: string, file: TFile, local: string, remote: string, folder: string | null): Promise<void> {
    await this.backups.write(file.path, 'local', local)
    const target = this.asidePath(file.path, folder)
    await this.ensureFolder(parentOf(target))
    await this.app.vault.create(target, local)
    await this.writeFile(docId, file, remote, true)
    await this.recordAgreement(docId, file, remote)
    this.setAside(docId, file.path, target)
  }

  /**
   * A free name beside `path` for a note of this account's that stood in another's way - outside the shared folder
   * `folder` when it lies in one: inside, it would be the folder's, shared with everyone in it. So too where the note is
   * only on its way into the folder it lies in (1.2.2).
   */
  private asidePath(path: string, folder: string | null = null): string {
    const root = (folder ? this.index.folder(folder) : this.index.liveFolders().find(({ folder: shared }) => path.startsWith(`${shared.path}/`))?.folder)?.path
    const placed = root && (path === root || path.startsWith(`${root}/`)) ? `${parentOf(root) ? `${parentOf(root)}/` : ''}${path.slice(path.lastIndexOf('/') + 1)}` : path
    const stem = placed.endsWith('.md') ? placed.slice(0, -3) : placed
    let candidate = `${stem} (own copy).md`
    for (let n = 2; vaultHolds(this.app.vault, candidate) || this.index.pathTaken(candidate); n += 1) candidate = `${stem} (own copy ${n}).md`
    return candidate
  }

  /**
   * A note shown in an editor no binding of this store holds yet. What the
   * user sees and types into is the buffer; the file lags it, and writing the
   * file made Obsidian reload the editor and drop whatever was typed since its
   * last save - when sync restarted under an open note. The binding merges
   * buffer and document as it binds (`resolveEditorEdits`, backups first).
   * Here the server's state is only made known, and an empty document seeded
   * the way every device seeds it (invariant 18); the file is left alone.
   */
  private async settleShown(docId: string, file: TFile, handle: DocHandle, overwritten = false): Promise<void> {
    const remoteKnown = await this.answeredInTime(docId, handle)
    const local = await this.app.vault.read(file)
    if (!remoteKnown && !this.holdsWhole(docId, handle)) {
      if (local.length > 0) log.warn(`server unreachable, leaving ${file.path} untouched`)
      return
    }
    // Written no further than its beginning, that is what file and note agree on: the rest was never deleted in it, and
    // merged without a base the line it ends in stood there twice, half of it and whole.
    if (local !== handle.text() && (await this.unfinished(docId, local)) === 'torn') await this.state.setBaseText(docId, local)
    // An empty one too: what was typed since is in the editor alone until Obsidian saves it, and went to them by the binding.
    if (!this.agreed.has(docId) && local !== handle.text() && this.isForeign(docId, file.path, handle, this.wasEmpty.has(docId)) && (await this.baseFor(docId)) === null) {
      if (await this.giveWay(file, docId)) await this.pull(docId)
      return
    }
    if (handle.pristine && handle.text().length === 0 && local.length > 0 && !this.isReadOnly(docId)) this.seedDocument(handle, local)
    if (handle.text() === local) await this.recordAgreement(docId, file, local)
    // Read as empty: never bound meanwhile - the binding would take the empty editor for everything deleted.
    else if (await this.heldEmpty(docId, file, local, handle.text(), overwritten)) return
    else {
      // Read whole again, other than the note: kept beside it in the document, which the binding brings into the
      // editor - still showing the emptiness it read, a buffer `resolveEditorEdits` does not take for an edit.
      if (this.wasEmpty.has(docId) && local.length > 0) await this.keepBeside(docId, file, handle, local)
      // Not an agreement of file and document - the base stays where they last
      // agreed, which is what the binding merges against - but the note may be bound. And it is the note from here on: an
      // editor that has all of it already saves nothing, and deleted then, the note came back on every device.
      this.agreed.add(docId)
      this.waiting.delete(pathKey(file.path))
    }
  }

  /** What a file read whole again holds, merged into the document without a base: nothing of either side goes. */
  private async keepBeside(docId: string, file: TFile, handle: DocHandle, local: string): Promise<void> {
    const remote = handle.text()
    const outcome = reconcile({ base: null, local, remote, pristine: handle.pristine })
    if (outcome.kind === 'agree' || outcome.kind === 'adopt-remote') return
    const text = outcome.kind === 'merge' ? outcome.text : local
    await this.backups.captureBoth(file.path, local, remote)
    this.applyToDocument(handle, text)
    log.info(`${file.path}: read whole again, other than the note - both kept in it`)
    if (outcome.kind === 'merge') this.review(docId, file.path, 'no-base', local, remote, text, Date.now(), { mine: file.stat.mtime, theirs: this.lastChanged.get(docId) ?? null })
  }

  private async applyOutcome(
    docId: string,
    file: TFile,
    handle: DocHandle,
    local: string,
    remote: string,
    base: string | null,
    outcome: ReconcileOutcome
  ): Promise<void> {
    // Before anything is written: when each version last changed, for "Compare versions" (M8).
    const times = { mine: file.stat.mtime, theirs: this.lastChanged.get(docId) ?? null }
    if (outcome.kind === 'agree') log.debug(`${file.path}: file and note agree`)
    else {
      const detail = outcome.kind === 'merge' ? ` (${outcome.additiveOnly ? 'no common base, union' : `${outcome.conflicts} conflict(s)`})` : ''
      log.info(`${file.path}: ${outcome.kind}${detail}, file ${local.length} chars, note ${remote.length}, base ${base === null ? 'none' : `${base.length}`}`)
    }
    switch (outcome.kind) {
      case 'agree':
        await this.recordAgreement(docId, file, local)
        return

      case 'seed': {
        const text = this.seedDocument(handle, local)
        if (text !== local) await this.writeFile(docId, file, text)
        await this.recordAgreement(docId, file, text)
        return
      }

      case 'adopt-local':
        this.applyToDocument(handle, local)
        await this.recordAgreement(docId, file, local)
        return

      case 'adopt-remote': {
        // Text this device wrote itself a moment ago needs no copy, nor does a
        // save the document went on from, and while someone types elsewhere
        // every write is superseded by the next one - a backup each time
        // would bury the real ones. A note emptied elsewhere keeps its copy all the same, as `writeToFile` (1.0.15).
        const emptied = remote.length === 0 && local.length > 0
        if (emptied || !(local === base && (local === this.recentWrite(docId) || this.heldBefore(docId, local)))) {
          await this.backups.write(file.path, 'local', local)
        }
        const before = Date.now()
        await this.writeFile(docId, file, remote, local === base)
        await this.recordAgreement(docId, file, remote)
        // Without a base, this device's version was only a part of the other
        // one - nothing of it was lost, but the other side's lines came in
        // unasked. Worth a look like any merge of two unrelated versions.
        if (base === null && local.length > 0) this.review(docId, file.path, 'no-base', local, remote, remote, before, times)
        return
      }

      case 'merge': {
        await this.backups.captureBoth(file.path, local, remote)
        await this.backups.write(file.path, 'merged', outcome.text)
        const before = Date.now()
        this.applyToDocument(handle, outcome.text)
        await this.writeFile(docId, file, outcome.text)
        await this.recordAgreement(docId, file, outcome.text)
        this.announceMerge(file, outcome)
        if (outcome.additiveOnly || outcome.conflicts > 0) {
          this.review(docId, file.path, outcome.additiveOnly ? 'no-base' : 'conflict', local, remote, outcome.text, before, times)
        }
        return
      }
    }
  }

  private announceMerge(file: TFile, outcome: ReconcileOutcome & { kind: 'merge' }): void {
    if (outcome.conflicts > 0) {
      new Notice(
        `${file.basename}: ${outcome.conflicts} conflicting change(s) kept side by side. Choose what to keep with "Compare versions" in the note's menu.`,
        10_000
      )
    } else if (outcome.additiveOnly) {
      new Notice(
        `${file.basename} differed between your devices, so both versions were kept. Choose what to keep with "Compare versions" in the note's menu.`,
        10_000
      )
    }
  }

  /**
   * Edits made in an editor before it was bound - typed while the note was
   * still being settled. Returns the text editor and document both take on;
   * the caller applies it to both at once. `released`: what editor and
   * document said when this editor last let go of the note - where they
   * last agreed, and so the base, rather than whatever the file last agreed on.
   */
  async resolveEditorEdits(docId: string, local: string, remote: string, released: string | null = null): Promise<string> {
    const file = this.fileFor(docId)
    const path = file?.path ?? this.index.pathFor(docId) ?? docId
    if (this.heldBefore(docId, local)) return remote
    // The editor showed the note while its file read as empty (invariant 37): an empty buffer is that emptiness,
    // whatever else it holds was typed into it, and is kept beside the note's text.
    const wasEmpty = this.wasEmpty.delete(docId)
    if (wasEmpty && local.length === 0) return remote
    const base = wasEmpty ? null : (released ?? (await this.baseFor(docId)))
    if (this.isReadOnly(docId)) {
      if (local !== base) await this.backups.write(path, 'local', local)
      return remote
    }
    const pristine = this.handles.get(docId)?.pristine ?? false
    const outcome = reconcile({ base, local, remote, pristine })
    if (outcome.kind !== 'agree') {
      const detail = outcome.kind === 'merge' ? ` (${outcome.additiveOnly ? 'no common base, union' : `${outcome.conflicts} conflict(s)`})` : ''
      log.info(
        `${path}: editor held text the note did not; ${outcome.kind}${detail}, editor ${local.length} chars, note ${remote.length}, base ${base === null ? 'none' : `${base.length}${released === null ? '' : ', from the editor'}`}`
      )
    }
    switch (outcome.kind) {
      case 'agree':
        return remote
      case 'seed':
      case 'adopt-local':
        return local
      case 'adopt-remote':
        if (local !== base) await this.backups.write(path, 'local', local)
        // As `applyOutcome` for a file: without a base, the editor's version was only a part of the
        // other one, whose lines came in unasked. Left out here, a note open while its device joined
        // was the one such note not listed to look at (0.9.31).
        if (base === null && local.length > 0) this.review(docId, path, 'no-base', local, remote, remote, Date.now(), { mine: Date.now(), theirs: this.lastChanged.get(docId) ?? null })
        return remote
      case 'merge':
        await this.backups.captureBoth(path, local, remote)
        await this.backups.write(path, 'merged', outcome.text)
        if (file) this.announceMerge(file, outcome)
        if (outcome.additiveOnly || outcome.conflicts > 0) {
          // The caller writes it into editor and document after this.
          this.review(docId, path, outcome.additiveOnly ? 'no-base' : 'conflict', local, remote, outcome.text, Date.now(), { mine: Date.now(), theirs: this.lastChanged.get(docId) ?? null })
        }
        return outcome.text
    }
  }

  /** Two versions were kept side by side; the user may want to choose. */
  onReview(listener: (review: Omit<Review, 'id'>) => void): () => void {
    this.reviewListeners.add(listener)
    return () => this.reviewListeners.delete(listener)
  }

  /**
   * `at`: taken before the merge was written - the Time Machine marks the moment before it (0.9.29). `times`: when each
   * version last changed, shown above it (1.0.7).
   */
  private review(
    docId: string,
    path: string,
    kind: ReviewKind,
    mine: string,
    theirs: string,
    merged: string,
    at: number,
    times: { mine: number | null; theirs: number | null }
  ): void {
    if (mine === theirs) return
    // An error: not that anything failed, but someone has to look at it.
    log.error(`${path}: two versions kept (${kind}); choose with "Compare versions"`)
    const when = { ...(times.mine === null ? {} : { mineAt: times.mine }), ...(times.theirs === null ? {} : { theirsAt: times.theirs }) }
    for (const listener of this.reviewListeners) listener({ docId, path, at, kind, mine, theirs, merged, ...when })
  }

  /**
   * The user chose what a note that was merged should say. Backed up first.
   * If the note changed since the merge, the choice is merged into what it
   * says now, keeping both where the two disagree, rather than overwriting it.
   */
  async applyReview(docId: string, merged: string, chosen: string): Promise<'applied' | 'merged'> {
    return this.withLock(docId, async () => {
      const handle = await this.handleFor(docId)
      const current = handle.text()
      const path = this.index.pathFor(docId) ?? docId
      await this.backups.write(path, 'local', current)
      const target = current === merged ? chosen : threeWayMerge(merged, current, chosen, { markers: false }).text
      const edits = textEdits(current, target)
      // Not from the file: the file follows, like a restore.
      if (edits.length > 0) handle.doc.transact(() => applyTextEdits(handle.ytext, edits), RESTORE_ORIGIN)
      log.info(`${path}: review applied${current === merged ? '' : ', merged into what the note said since'}`)
      return current === merged ? 'applied' : 'merged'
    })
  }

  // --- vault events ----------------------------------------------------------

  async onModify(file: TFile): Promise<void> {
    // A note being created from the server, written again by the gate (`wholeWrites`, Android): the pull records what
    // it wrote once it is whole. Taken up here, the index may already have moved the note on - renamed meanwhile -,
    // and the file at its old place was taken for a note new here, and the note came back there on every device.
    if (this.creating.has(pathKey(file.path))) return
    // On its way to the trash, deleted elsewhere: taken for a note new here, it came back on every device.
    if (this.trashing.has(file.path)) return
    const had = this.state.docAt(file.path)
    if (had !== undefined && this.stuck.has(had)) {
      // Deleted elsewhere and still here, and written into: kept, as any note changed after its delete.
      this.stuck.hurry(had)
      await this.applyRemoteIndexChanges()
      return
    }
    if (had !== undefined && this.isExcluded(file.path)) await this.savedLate(had, file)
    else await this.syncFile(file, false, true)
  }

  /**
   * A file saved in an excluded folder with exactly what its note says: the save of an editor that let go as the note was
   * moved there, of what had gone out before. Not known as agreed on, it counted as written in the folder.
   */
  private savedLate(docId: string, file: TFile): Promise<void> {
    return this.withLock(docId, async () => {
      const handle = this.handles.get(docId)
      if (this.stopped || !handle || !this.exists(file) || this.state.docAt(file.path) !== docId) return
      const text = await this.app.vault.read(file)
      if (text === handle.text()) await this.recordAgreement(docId, file, text)
    })
  }

  async onCreate(file: TFile): Promise<void> {
    // Being made by this device from the server (`onModify`): renamed elsewhere before it was whole, it was taken for a
    // note new here, and came back under its first name on every device.
    if (this.creating.has(pathKey(file.path))) return
    if (!this.ready) {
      // The start's scan takes it in. Until then no note the index has there by now is what it is.
      if (!this.stopped && file.extension === 'md' && this.state.docAt(file.path) === undefined) {
        this.waiting.set(pathKey(file.path), { path: file.path, found: true })
      }
      return
    }
    await this.syncFile(file)
  }

  /** `lay`: where the file lay here, when `oldPath` is where the index had it; `unseen`: answered about later (`takeMove`). */
  async onRename(file: TFile, oldPath: string, lay = oldPath, unseen = false): Promise<void> {
    if (this.stopped) return
    if (this.waiting.delete(pathKey(oldPath))) {
      // No note yet, so none was renamed: the one the index has at its old place by now is another device's.
      if (file.extension === 'md') {
        if (this.neverMet(file.path)) this.waiting.set(pathKey(file.path), { path: file.path, found: true })
        await this.syncFile(file, true)
      }
      if (this.ready) await this.applyRemoteIndexChanges()
      return
    }
    if (file.extension !== 'md') {
      // A note renamed into another kind of file is no longer a note. Left
      // in the index, it would be pulled back in at its old path, next to
      // the file it became.
      if (oldPath.endsWith('.md')) await this.onDelete(oldPath)
      return
    }
    if (!this.ready) {
      // Lost, the index would keep the old path and the old note would be
      // pulled back in next to the renamed one.
      this.early.push(() => {
        this.unmetAt(oldPath)
        return this.onRename(file, oldPath, lay, unseen)
      })
      return
    }
    // Deleted a moment ago, the note that lay there is not the one moved there now.
    const leaving = this.leavingAt(file.path) ?? this.leavingAt(oldPath)
    if (leaving) {
      await leaving
      await this.onRename(file, oldPath, lay, unseen)
      return
    }
    // Moved out of another's way by `applyRemoteRenames`, which keeps the state itself.
    if (this.aside.has(file.path)) return
    // Out of the way of another note, under a name of its own here (`makeWay`): nobody's rename.
    if (this.oldNames.idAt(file.path)) return
    // Its editor lets go at once: bound on, every keystroke in the excluded folder went out (audit 22, M1).
    if (this.isExcluded(file.path)) for (const listener of this.readyListeners) listener()
    // Not `tracks`: moving a note into an excluded folder still moves it. Left
    // at the old path in the index, it would be pulled back in right there.
    //
    // The new path first. When the index already has a note there, this is a
    // rename it asked for - from another device - and the old path may by now
    // belong to a different note, which looking it up first used to move too.
    const docId = this.movedTo(file.path, oldPath)
    if (!docId || this.index.pathFor(docId) === undefined) {
      // Deleted elsewhere, its file not gone yet: the person keeps it, as a note of its own.
      if (docId) this.letGo(docId, oldPath)
      // A file the sync did not know moved here - out of an excluded folder, say: found, as one moved in is asked about.
      await this.syncFile(file, true)
      return
    }
    // The identity is the document, not the path, so a rename is a rename -
    // not a delete plus a new note that has lost its history.
    const from = this.index.pathFor(docId) ?? oldPath
    const to = this.nameAt(docId, file.path)
    const renamed = this.index.rename(docId, to)
    this.oldNames.drop(docId)
    const known = this.state.get(docId)
    if (known) this.state.set(docId, { ...known, path: file.path })
    // Never agreed on yet: in an excluded folder nothing else says that this file is the note.
    else if (this.isExcluded(file.path)) this.state.set(docId, { path: file.path, mtime: 0, size: 0 })
    this.arrived(docId)
    if (renamed) this.told({ kind: 'renamed', docId, from, lay, to, ...(unseen ? { unseen } : {}) })
    if (to !== file.path) void this.applyRemoteIndexChanges()
    // It syncs from here on, and so does what was written in the excluded folder - and its editor binds again.
    else if (this.isExcluded(oldPath)) {
      await this.syncFile(file)
      for (const listener of this.readyListeners) listener()
    }
  }

  /** What lay at a place renamed or deleted before the store was ready, by what is known now that it is. */
  private unmetAt(path: string): void {
    if (this.neverMet(path)) this.waiting.set(pathKey(path), { path, found: true })
  }

  async onDelete(path: string): Promise<void> {
    if (this.stopped) return
    const waited = this.waiting.delete(pathKey(path))
    if (!this.ready) {
      // Lost, the note would be pulled back in from the index.
      if (!waited) {
        this.early.push(() => {
          this.unmetAt(path)
          return this.onDelete(path)
        })
      }
      return
    }
    // This device carrying out a delete made elsewhere. Brought back on another
    // device meanwhile, the note at this path is live again - and taking this
    // event for a delete made here deleted it once more, everywhere.
    if (this.trashing.delete(path)) return
    if (waited) {
      // No note yet, so none was deleted: the one the index has there by now is another device's, and can come.
      await this.applyRemoteIndexChanges()
      return
    }
    // Another delete from there is still on its way into the index: this file came to lie there after it. Taken for the
    // same note, the one that had come there stayed in the index and was brought back (audit 19, L1).
    for (let leaving = this.leavingAt(path); leaving; leaving = this.leavingAt(path)) await leaving
    if (this.stopped) return
    const docId = this.lyingAt(path)
    if (!docId) return
    const indexed = this.index.pathFor(docId)
    if (indexed === undefined) this.letGo(docId, path)
    else if (this.isExcluded(path) || this.isExcluded(indexed)) {
      // This device's alone, and so is its delete: an archive emptied here was emptied on every device (audit 21, M2).
      log.info(`${path}: deleted here, in an excluded folder; the other devices keep theirs`)
      this.forget(docId)
    } else await this.remove(docId, path)
  }

  /** The file of a note deleted on another device, gone from its place by hand here: that delete is carried out. */
  private letGo(docId: string, path: string): void {
    log.info(`${path}: deleted on another device, and out of its place here by hand`)
    this.forget(docId)
    // The note that has its name by now can come here.
    void this.applyRemoteIndexChanges()
  }

  /** A note deleted here. `path`: where its file lay; `unseen`: no event told, the person answered about it later (`deleteUnseen`). */
  private async remove(docId: string, path: string, unseen = false): Promise<void> {
    const foreign = Boolean(this.index.entry(docId)?.owner)
    const key = pathKey(path)
    const leaving = this.withLock(docId, async () => {
      const handle = this.handles.get(docId)
      if (handle) {
        // Keep a copy: a delete that arrives on another device is irreversible
        // there unless the text survives somewhere.
        await this.backups.write(path, 'local', handle.text())
        await this.dropHandle(docId)
      }
      this.index.markDeleted(docId)
      this.state.seenDeleted(docId)
      this.forget(docId)
    })
    // Never failing for those who only wait for it.
    const gone = leaving.catch(() => undefined)
    this.leavingPaths.set(key, gone)
    try {
      await leaving
    } finally {
      if (this.leavingPaths.get(key) === gone) this.leavingPaths.delete(key)
    }
    this.told({ kind: 'deleted', docId, path, ...(unseen ? { unseen } : {}) })
    log.info(`${path}: deleted here${foreign ? ', leaving its share' : ''}`)
    // Deleting a note someone else owns only removes it from this vault. The
    // document stays theirs; this account just leaves the share.
    if (foreign) for (const listener of this.leaveListeners) listener(docId)
  }

  /**
   * Whatever the index still holds under a deleted folder. Obsidian may report
   * only the folder, and a note left live in the index would be pulled back.
   */
  async onDeleteFolder(path: string): Promise<void> {
    if (this.stopped) return
    if (!this.ready) {
      this.early.push(() => this.onDeleteFolder(path))
      return
    }
    const prefix = `${path}/`
    for (const { docId } of this.index.live()) {
      const at = this.pathOf(docId)
      if (at?.startsWith(prefix) && !this.app.vault.getAbstractFileByPath(at)) await this.onDelete(at)
    }
  }

  // --- remote index changes --------------------------------------------------

  /** Applies what other devices changed in the index. Runs one pass at a time. */
  applyRemoteIndexChanges(): Promise<void> {
    this.indexWork = this.indexWork.then(async () => {
      if (!this.ready) return
      try {
        // An entry from the other device may only now reveal that both
        // adopted the same file independently.
        await this.mergeDuplicates()
        await this.applyRemoteDeletes()
        await this.applyRemoteRenames()
        await this.pullMissing()
        this.applySharing()
        if (this.refusedEditor) {
          this.refusedEditor = false
          for (const listener of this.readyListeners) listener()
        }
      } catch (error) {
        log.error('applying index changes failed', error)
      }
    })
    return this.indexWork
  }

  /**
   * Folds documents that ended up claiming the same file into one. Without
   * this each device keeps syncing its own copy and the two never meet, which
   * looks exactly like sync being broken.
   */
  private async mergeDuplicates(): Promise<void> {
    const duplicates = this.index.duplicatePaths()
    if (duplicates.length === 0) return
    // Change by change, the index says a note is there before it says that others have it too: a private note was folded
    // into one shared a moment later in the same log (1.2.3). So not before all of it is known.
    if (!this.indexCurrent) {
      this.whenIndexCurrent()
      return
    }
    for (const duplicate of duplicates) {
      const { path } = duplicate
      // Notes of different people - or of different shared folders - at one path are different notes: folded
      // together, one's text went into another's document (audit 2, H3). The group of the id every device
      // sorts first keeps the path; every other moves aside, to a name of its own, the same on every device.
      // So is one this account shares on its own from any other: folded into it, a private one went to its people - and what
      // lies in an excluded folder, where a name says nothing: archived on two devices, they are two notes (audit 22, M2).
      const placeOf = (docId: string): string => {
        const entry = this.index.entry(docId)
        const alone = this.isExcluded(path) || (entry?.folder === undefined && (entry?.shared === true || entry?.owner !== undefined))
        return alone ? docId : `${entry?.owner ?? ''}|${entry?.folder ?? ''}`
      }
      const keeping = placeOf(duplicate.docIds[0])
      for (const other of duplicate.docIds.filter((docId) => placeOf(docId) !== keeping)) await this.moveAside(other, path)
      const docIds = duplicate.docIds.filter((docId) => placeOf(docId) === keeping)
      if (docIds.length < 2) continue
      const [winnerId, ...losers] = docIds as [string, ...string[]]
      let folded = false
      await this.withLock(winnerId, async () => {
        const known = async (docId: string, handle: DocHandle): Promise<boolean> =>
          (await handle.whenRemoteReady(this.options.syncTimeoutMs)) || this.holdsWhole(docId, handle)
        const winner = await this.handleFor(winnerId)
        if (!(await known(winnerId, winner))) return this.duplicatesLater(path)

        for (const loserId of losers) {
          const text = await this.using(loserId, async (loser) => ((await known(loserId, loser)) ? loser.text() : null))
          if (text === null) {
            this.duplicatesLater(path)
            continue
          }
          if (text.length > 0 && text !== winner.text()) {
            // Additive: the duplicate may hold edits nobody else has.
            await this.backups.write(path, 'local', text)
            this.applyToDocument(winner, mergeAdditively(winner.text(), text))
          }
          // The file here is the one folded in - unless the other's still lies where it was, its rename to come: that one is its.
          const mine = this.state.docAt(path) === loserId && !this.liesElsewhere(winnerId, path)
          this.index.markDeleted(loserId)
          await this.dropHandle(loserId)
          this.forget(loserId)
          if (mine) {
            // What was written in it since is an edit of that text, not another version.
            await this.state.setBaseText(winnerId, text)
            this.state.set(winnerId, { path, mtime: 0, size: -1 })
            folded = true
          }
          log.info(`merged a duplicate of ${path}`)
        }
      })
      if (!folded) continue
      const file = this.app.vault.getAbstractFileByPath(path)
      if (file instanceof TFile) await this.syncFile(file, true)
      // An editor showing it is bound to the note it is now.
      for (const listener of this.readyListeners) listener()
    }
  }

  private duplicatesTimer: number | null = null

  /** Two notes at one path are folded together only once all of both is known: with half of one, the rest came in twice. */
  private duplicatesLater(path: string): void {
    log.info(`${path}: two notes lie here, and not all of them has arrived yet`)
    if (this.duplicatesTimer !== null || !this.socket.connected) return
    this.duplicatesTimer = window.setTimeout(() => {
      this.duplicatesTimer = null
      if (!this.stopped) void this.applyRemoteIndexChanges()
    }, 2 * this.options.syncTimeoutMs)
  }

  /** A note out of another's way at `path`: renamed to a name of its own, its file along with it where this device has it. */
  private async moveAside(docId: string, path: string): Promise<void> {
    await this.withLock(docId, async () => {
      if (this.index.pathFor(docId) !== path) return
      // Outside any shared folder one of them lies in.
      const folder = this.index.entry(docId)?.folder ?? this.index.entry(this.index.docIdForPath(path) ?? '')?.folder ?? null
      const target = this.asidePath(path, folder)
      const agreed = this.state.get(docId)?.path === path
      this.index.rename(docId, target)
      const file = this.app.vault.getAbstractFileByPath(path)
      if (agreed && file instanceof TFile && this.exists(file)) {
        await this.ensureFolder(parentOf(target))
        await this.app.vault.rename(file, target)
      }
      log.warn(`${path}: two different notes lay here; ${docId.slice(0, 8)} moved to ${target}`)
    })
  }

  private async applyRemoteDeletes(): Promise<void> {
    for (const docId of this.stuck.revived((id) => this.index.pathFor(id) !== undefined)) this.catchUpSoon(docId)
    for (const { docId, entry } of this.index.deleted()) {
      if (this.stopped) return
      // Its retention counts from here at the latest (L1).
      this.state.seenDeleted(docId)
      if (!this.state.get(docId) || this.stuck.waits(docId)) continue
      if (entry.forkedTo) {
        // Another device ended the share and carries the note on; what this
        // one held goes into it instead of away.
        await this.forkInto(docId, entry.forkedTo)
        continue
      }
      await this.withLock(docId, () => this.applyRemoteDelete(docId, entry))
    }
  }

  private async applyRemoteDelete(docId: string, entry: IndexEntry): Promise<void> {
    // Only a file this device has seen agree with that document is known to
    // be the note that was deleted. Anything else is not ours to remove.
    const known = this.state.get(docId)
    if (!known || !this.index.entry(docId)?.deletedAt) return
    if (this.displaced.has(docId)) {
      this.releaseMoves([docId], [])
      this.forget(docId)
      return
    }
    const file = this.app.vault.getAbstractFileByPath(known.path)
    // The file of whichever note this device last had there: one that took the name elsewhere has none here yet.
    if (this.state.docAt(known.path) !== docId || !(file instanceof TFile)) {
      this.forget(docId)
      return
    }
    const local = await this.app.vault.read(file)
    const base = await this.state.baseText(docId)
    // An edit made here and not sent yet is a change here too: a device offline agrees with its own document
    // at once, so its file looked unchanged, the note went to the trash and the edit stayed in its outbox for
    // good (audit 2, M2).
    const unsent = this.state.namedUnsent(docId) || !this.socket.isSettled(docRoom(docId))
    if (base === null || local !== base || unsent) {
      new Notice(`${file.basename} was deleted on another device but changed here, so it was kept.`, 10_000)
      if (this.isExcluded(known.path)) {
        // Brought back for every device, it took along what was written in the excluded folder.
        log.info(`${known.path}: deleted elsewhere but changed here, in an excluded folder; kept as this device's alone`)
        await this.dropHandle(docId)
        this.forget(docId)
        return
      }
      // Changed here after this device last agreed with the document. A
      // delete elsewhere does not get to discard that, so the note stays -
      // for every device.
      log.info(`${known.path}: deleted elsewhere but changed here, kept`)
      await this.keepRevived(docId, known, file)
      // What was written while the delete was on its way (`movedOn`).
      void this.syncFile(file).catch((error: unknown) => log.error(`syncing ${known.path} failed`, error))
      return
    }
    // Once, however often it is tried: what it holds is what was agreed on.
    if (!this.stuck.has(docId)) await this.backups.write(known.path, 'local', local)
    await this.dropHandle(docId)
    // Brought back while the copy was made - from the trash, on another
    // device: the delete no longer stands.
    if (!this.index.entry(docId)?.deletedAt) {
      this.catchUpSoon(docId)
      return
    }
    const path = known.path
    this.trashing.add(path)
    try {
      await this.app.fileManager.trashFile(file)
    } catch (error) {
      if (this.exists(file)) {
        // Known as the deleted note's until it went: forgotten first, as before 1.1.21, it came back (`StuckDeletes`).
        this.trashing.delete(path)
        log[this.stuck.has(docId) ? 'debug' : 'error'](`${path}: deleted on another device, and moving it to the trash here failed; tried again`, error)
        this.stuck.failed(docId, path)
        return
      }
    }
    // Obsidian reports the delete while trashing it, or a moment after.
    window.setTimeout(() => this.trashing.delete(path), TRASH_EVENT_MS)
    this.forget(docId)
    log.info(`${path}: deleted on another device, moved to the trash here`)
    // Made there in the meantime, and taken for the deleted one's until now.
    const next = this.app.vault.getAbstractFileByPath(path)
    if (next instanceof TFile && next !== file) void this.syncFile(next).catch((error: unknown) => log.error(`syncing ${path} failed`, error))
  }

  /** A note deleted elsewhere is live again where it lies - or beside, when another note has its name by now. */
  private async keepRevived(docId: string, known: FileState, file: TFile): Promise<void> {
    const claimant = this.index.docIdForPath(known.path)
    if (claimant === undefined || claimant === docId) {
      this.index.revive(docId, known.path)
      return
    }
    const free = this.freeBeside(known.path)
    // Before the rename, whose event must find it.
    this.index.revive(docId, free)
    this.state.set(docId, { ...known, path: free })
    try {
      await this.app.vault.rename(file, free)
    } catch (error) {
      // Tried again with the other renames.
      this.state.set(docId, known)
      log.error(`${known.path}: moving it beside the note that has its name now failed`, error)
    }
  }

  /** Renames other devices made, in rounds, two that swapped names via a free one (`renameInRounds`, `aside`). */
  private async applyRemoteRenames(): Promise<void> {
    do {
      const pending = this.index.live().flatMap(({ docId, entry }) => {
        const known = this.state.get(docId)
        // Asked about, it is not what lies where it was: another device's new note there took its next name (audit 20, M2).
        const follows = known && known.path !== entry.path && !this.oldNames.waits(docId) && !this.displaced.has(docId) && !this.heldMoves.has(docId)
        return follows ? [{ id: docId, at: known.path, to: entry.path }] : []
      })
      await this.archiveBeside(pending)
      for (const item of pending) await this.freePlace(item)
      await renameInRounds(pending, {
        taken: (path) => Boolean(this.app.vault.getAbstractFileByPath(path)),
        claimed: (path) => Boolean(this.idAt(path)),
        move: (docId, to, aside) => this.followRename(docId, to, aside),
        stopped: () => this.stopped
      })
    } while (await this.makeWay())
  }

  /**
   * A note is to come to a place where a file lies that nobody knew - made while Mycel was not running, or in a folder that
   * was excluded until now: that file makes way. Left there, the note stayed where it was, and the file was taken for it.
   * One that says the same goes to the trash: a share that ended and began again at once leaves such, written here a moment
   * ago, and as a note of its own each went to the folder's people as a second one.
   */
  private async freePlace(item: PendingRename): Promise<void> {
    const there = this.app.vault.getAbstractFileByPath(item.to)
    if (!(there instanceof TFile) || this.state.docAt(item.to) !== undefined || !this.liesElsewhere(item.id, item.to)) return
    // Asked about, waiting for a moment, or being made here just now.
    if (this.heldMovePaths.has(pathKey(item.to)) || this.aside.has(item.to) || this.creating.has(pathKey(item.to))) return
    await this.withLock(item.id, async () => {
      if (this.stopped || this.index.pathFor(item.id) !== item.to || !this.exists(there) || there.path !== item.to) return
      const own = this.app.vault.getAbstractFileByPath(item.at)
      const text = await this.app.vault.read(there)
      // Read as empty it may hold something after all (invariant 37).
      const same = text !== '' && own instanceof TFile && !this.shownInEditor(item.to) && (await this.app.vault.read(own)) === text
      if (!same) {
        await this.giveWay(there, item.id)
        return
      }
      await this.backups.write(item.to, 'local', text)
      this.trashing.add(item.to)
      try {
        await this.app.fileManager.trashFile(there)
        log.info(`${item.to}: said what the note does that comes here from ${item.at}; moved to the trash for it`)
      } catch (error) {
        log.error(`${item.to}: moving it out of the same note's place failed; tried again with the next change`, error)
        if (this.exists(there)) this.trashing.delete(item.to)
      }
      window.setTimeout(() => this.trashing.delete(item.to), TRASH_EVENT_MS)
    })
  }

  /**
   * Notes another device moved into an excluded folder where this one has something of its own at that name: each goes beside
   * it, and is this device's alone from then on. Left where it was, it stayed known as the archived one, whose place it never
   * got: deleted or renamed here, so was the one archived there, and no new note could come to its old name (audit 21, M1).
   */
  private async archiveBeside(pending: PendingRename[]): Promise<void> {
    for (const item of pending.slice()) {
      const there = this.isExcluded(item.to) ? vaultFind(this.app.vault, item.to, item.at) : null
      if (!there || pending.some(({ at }) => at === there.path)) continue
      pending.splice(pending.indexOf(item), 1)
      await this.withLock(item.id, async () => {
        const file = this.app.vault.getAbstractFileByPath(item.at)
        if (this.stopped || this.state.get(item.id)?.path !== item.at || !(file instanceof TFile) || this.index.pathFor(item.id) !== item.to) return
        const place = this.isExcluded(item.at) ? item.at : this.freeBeside(item.to)
        if (place !== item.at) {
          // Before the rename: its event is none of a person's.
          this.aside.add(place)
          window.setTimeout(() => this.aside.delete(place), TRASH_EVENT_MS)
          try {
            await this.ensureFolder(parentOf(place))
            await this.app.vault.rename(file, place)
          } catch (error) {
            this.aside.delete(place)
            log.error(`${item.at}: moving it to ${place} failed; tried again with the next change`, error)
            return
          }
        }
        this.forget(item.id)
        log.info(`${item.at}: moved to ${item.to} on another device, where this one has a file of its own; it lies at ${place}`)
      })
    }
  }

  /**
   * A note under an old name here goes to a free one once the index gives that name to another note: that one could never
   * come here otherwise. A name of this device's alone, which nobody else hears of. True when one moved.
   */
  private async makeWay(): Promise<boolean> {
    let moved = false
    for (const { id, at } of this.oldNames.inTheWay((path) => this.index.docIdForPath(path))) {
      if (this.stopped) return false
      moved =
        (await this.withLock(id, async () => {
          const known = this.state.get(id)
          const file = this.app.vault.getAbstractFileByPath(at)
          if (!known || !(file instanceof TFile) || this.oldNames.placeOf(id) !== at) return false
          const free = this.freeBeside(at)
          // Before the rename, whose event must find it.
          this.oldNames.moved(id, free)
          this.state.set(id, { ...known, path: free })
          try {
            await this.app.vault.rename(file, free)
          } catch (error) {
            this.oldNames.moved(id, at)
            this.state.set(id, known)
            log.error(`${at}: moving it out of another note's way failed`, error)
            return false
          }
          log.info(`${at}: another note has this name now; the one here lies at ${free}`)
          return true
        })) || moved
    }
    return moved
  }

  /** Moves a note's file where the index has it - or, `aside`, out of another's way for a moment. */
  private followRename(docId: string, target: string, aside = false): Promise<boolean> {
    return this.withLock(docId, async () => {
      if (!aside) await this.folderCase?.follow(parentOf(target))
      const known = this.state.get(docId)
      // Along with its folder.
      if (!aside && known?.path === target && this.app.vault.getAbstractFileByPath(target) instanceof TFile) {
        this.arrived(docId)
        return true
      }
      const current = known ? this.app.vault.getAbstractFileByPath(known.path) : null
      if (!known || !(current instanceof TFile) || this.app.vault.getAbstractFileByPath(target)) return false
      if (!aside && this.index.pathFor(docId) !== target) return false
      try {
        await this.ensureFolder(parentOf(target))
        // Before the rename: its event must find the name taken already.
        if (aside) this.aside.add(target)
        else this.aside.delete(known.path)
        // Not `fileManager.renameFile`: that rewrites the links to the note
        // in other notes, which the renaming device has already done - and
        // sent along with those notes. Both edits arriving concurrently put
        // every rewritten link in twice.
        await this.app.vault.rename(current, target)
        this.oldNames.drop(docId)
        this.state.set(docId, { ...known, path: target })
        // What the note was to say here meanwhile found no file at its place by the index, and was not written.
        if (!aside) this.arrived(docId)
        // Written at the old place while the rename was on its way (`movedOn`).
        if (!aside && (current.stat.mtime !== known.mtime || current.stat.size !== known.size)) {
          const outside = this.isExcluded(target) && !this.isExcluded(known.path)
          const settled = outside ? this.withLock(docId, () => this.reconcileFile(docId, current, false, true)) : this.syncFile(current)
          void settled.catch((error: unknown) => log.error(`syncing ${target} failed`, error))
        }
        log.info(aside ? `${known.path}: out of the way at ${target}, two notes swap names` : `${known.path}: renamed on another device to ${target}`)
        return true
      } catch (error) {
        if (aside) {
          this.aside.delete(target)
          log.error(`renaming ${known.path} to ${target} failed`, error)
          return false
        }
        const first = this.oldNames.placeOf(docId) === undefined
        this.oldNames.failed(docId, known.path, target)
        log[first ? 'error' : 'debug'](`renaming ${known.path} to ${target} failed; it keeps its name here`, error)
        // What was written into it while the rename was on its way (`movedOn`).
        if (first) {
          this.unwritten.delete(docId)
          void this.syncFile(current).catch((failure: unknown) => log.error(`syncing ${known.path} failed`, failure))
        }
        return false
      }
    })
  }

  /** Creates the files of notes that exist in the index but not in this vault. */
  private async pullMissing(): Promise<void> {
    const missing = this.index
      .live()
      .filter(
        ({ docId, entry }) =>
          entry.path.endsWith('.md') &&
          !this.isExcluded(entry.path) &&
          !this.isHeld(docId) &&
          !this.app.vault.getAbstractFileByPath(entry.path)
      )
    await this.pool(missing, ({ docId }) => this.withLock(docId, () => this.pull(docId)))
  }

  private async pull(docId: string): Promise<void> {
    const path = this.index.pathFor(docId)
    if (!path || this.stopped || this.isHeld(docId) || this.app.vault.getAbstractFileByPath(path)) return
    // Here already, under a name this device could give it.
    if (this.fileFor(docId) || this.clashes(docId, path)) return
    // Another note stays at this path: this one goes into it, or aside, and is fetched where it lies then (1.2.3).
    if (this.index.docIdForPath(path) !== docId) return
    const handle = await this.handleFor(docId)
    const remoteKnown = await this.answeredInTime(docId, handle)
    // Unknown, not empty. Tried again once the server answers, or with the next index change or reconnect.
    if (!remoteKnown && !this.holdsWhole(docId, handle)) return
    if (this.index.pathFor(docId) !== path || this.app.vault.getAbstractFileByPath(path)) return

    const text = handle.text()
    await this.ensureFolder(parentOf(path))
    // Asked again right before: another note of a name a case apart may have been created meanwhile, or be under way.
    if (this.clashes(docId, path)) return
    const key = pathKey(path)
    const lay = this.state.get(docId)?.path
    this.creating.set(key, path)
    const unknown = !this.state.get(docId)
    try {
      this.rememberOwnWrite(docId, text)
      // What the file is made of, before it is there: ended in between, a start found a file nothing was agreed on for, and
      // kept both versions of every line anything had changed in it since (1.2.3, `unfinished`).
      if (unknown) await this.state.setBaseText(docId, text)
      const mtime = await this.remoteChangeTime(docId)
      this.changedAt.delete(docId)
      const times = mtime === null ? undefined : { mtime }
      const file = await this.app.vault.create(path, text, times).catch(async (error: unknown) => {
        // A name this device cannot give, of a note it had under another: back where that one lay.
        if (lay === undefined || lay === path || [path, lay].some((at) => vaultHolds(this.app.vault, at)) || this.index.pathTaken(lay)) throw error
        await this.ensureFolder(parentOf(lay))
        this.creating.set(pathKey(lay), lay)
        // Before the file is there: its event must find the note.
        this.oldNames.failed(docId, lay, path)
        return this.app.vault.create(lay, text, times).catch((again: unknown) => {
          this.oldNames.drop(docId)
          throw again
        })
      })
      await this.recordAgreement(docId, file, text)
      log.info(`${file.path}: created from the server, ${text.length} chars`)
      // Renamed or deleted elsewhere while it was being made: nothing was here yet to carry that out on.
      if (this.index.pathFor(docId) !== path && !this.stopped) {
        window.setTimeout(() => void this.applyRemoteIndexChanges().catch((error: unknown) => log.error(`${path}: following it failed`, error)), 0)
      }
    } catch (error) {
      if (unknown && !this.state.get(docId)) await this.state.dropBaseText(docId)
      throw error
    } finally {
      this.creating.delete(key)
      if (lay !== undefined) this.creating.delete(pathKey(lay))
    }
  }

  private readonly clashed = new Set<string>()
  /** Notes being created from the server, by `pathKey`. */
  private readonly creating = new Map<string, string>()

  /**
   * Whether the index has a note at a name another file here holds but for its case (`plan.md` beside `Plan.md`), or
   * one being created: Windows, macOS and most phones take the two for one file, so it stays on the server rather
   * than open the other one (audit 2, L10) - said once. The note's own file, renamed by its case elsewhere, is no
   * clash: the rename moves it.
   */
  private clashes(docId: string, path: string): boolean {
    const other = vaultFind(this.app.vault, path)?.path ?? this.creating.get(pathKey(path))
    if (other === undefined) return false
    if (other !== this.state.get(docId)?.path) this.clash(path, other)
    return true
  }

  private clash(path: string, other: string): void {
    if (this.clashed.has(path)) return
    this.clashed.add(path)
    log.error(`${path}: not created - ${other} has its name but for the case, which this device may take for one file`)
    new Notice(`Mycel: "${path}" is not created on this device - "${other}" has the same name but for its case, and this device may take the two for one file. Rename one of them.`)
  }

  private async ensureFolder(path: string): Promise<void> {
    if (!path || this.app.vault.getAbstractFileByPath(path)) return
    await this.ensureFolder(parentOf(path))
    try {
      await this.app.vault.createFolder(path)
    } catch {
      // Created concurrently, which is all we wanted.
    }
  }

  /** Presence and write access of loaded notes follow their index entries. */
  private applySharing(): void {
    for (const [docId, handle] of this.handles) {
      handle.setShared(this.isShared(docId))
      handle.setReadOnly(this.isReadOnly(docId))
    }
  }

  // --- sharing ---------------------------------------------------------------

  share(docId: string, shared: boolean): void {
    this.index.setShared(docId, shared)
    this.applySharing()
  }

  setShareRole(docId: string, role: ShareRole): void {
    this.index.setRole(docId, role)
    this.applySharing()
  }

  /**
   * Adds a note someone shared into this vault, under `folder`, and resolves
   * to its file. An id the index already knows just resolves to that file.
   */
  async acceptShare(share: AcceptedShare, folder: string): Promise<TFile | null> {
    if (!this.ready) return null
    let path = this.index.pathFor(share.docId)
    // An id this index knows as someone else's - a note of this account's own in the trash, or another owner's - is
    // never taken over: adopted, a share the server named took the place of a deleted note of one's own (audit 2, L4).
    const known = this.index.entry(share.docId)
    if (known && known.owner !== share.owner) {
      log.error(`a share of ${share.docId.slice(0, 8)} names an id this vault knows as ${known.owner ? 'another owner\'s' : 'its own'}; not taken`)
      return null
    }
    if (!path) {
      path = this.freePath(folder, share.title)
      // Taken over is no change made here; when it was changed, a folder it is in says.
      this.index.adopt(share.docId, path, { shared: true, owner: share.owner, role: share.role, said: 0 })
    }
    this.applySharing()
    await this.withLock(share.docId, () => this.pull(share.docId))
    const file = this.app.vault.getAbstractFileByPath(path)
    return file instanceof TFile ? file : null
  }

  /** The id a new note at `path` would get. */
  nextDocId(path: string): Promise<string> {
    return this.index.nextId(path)
  }

  private localName(docId: string): string {
    return `mycel/${this.options.vaultId}/${docId}`
  }

  /**
   * Everything this device holds of a note as Yjs state - unsent edits
   * included - from the loaded document or the one stored on the device.
   * Never the server's: this is for a share that ended, where the server no
   * longer answers. Null when the device holds nothing.
   */
  async localState(docId: string, clear = false): Promise<Uint8Array | null> {
    const handle = this.handles.get(docId)
    if (handle && !handle.isDestroyed) {
      const state = handle.pristine ? null : Y.encodeStateAsUpdate(handle.doc)
      if (clear) await this.dropHandle(docId, true)
      return state
    }
    const doc = new Y.Doc()
    const store = this.openLocal(this.localName(docId), doc)
    try {
      await store.whenSynced
      return doc.store.clients.size === 0 ? null : Y.encodeStateAsUpdate(doc)
    } finally {
      await (clear ? store.clear() : store.destroy())
      doc.destroy()
    }
  }

  /** The changes of a note this device kept, decrypted, oldest first. */
  historyOf(docId: string): Promise<HistoryEntry[]> {
    return this.history.entries(docRoom(docId))
  }

  /**
   * A note someone else owned carries on as this vault's own under
   * `newDocId`, because its share ended. The file stays where it is. What this
   * device holds of the old note goes in as the Yjs state it is - the new note
   * was built from the same changes, so a second device doing this after the
   * first adds its unsent edits and duplicates nothing. Both index changes go
   * out together, so another device sees the path taken by the new note in the
   * same breath as the old one's tombstone, and does not trash the file.
   */
  async forkInto(docId: string, newDocId: string, registered?: () => void): Promise<TFile | null> {
    const moved = await this.withLock(docId, async () => {
      // Looked up under the lock: the end of a share arrives as a message, a
      // notice and an index change, and whichever comes second finds it done.
      const current = this.index.pathFor(docId)
      const path = current ?? this.index.pathFor(newDocId)
      const known = this.state.get(docId)
      if (!current && !known) return null
      // Asked about where it went (`Moves`): so is the note that carries on, or it was pulled to the old place besides, and
      // what was found stayed held until a restart (audit 18, L3).
      const held = this.heldMoves.has(docId)
      if (held) this.holdMoves([newDocId], [], this.displaced.has(docId) ? [newDocId] : [])
      // Where the note lies here, which under a name of its own (`KeptNames`) is not where the index has it.
      const lies = [current ? this.pathOf(docId) : path, known?.path].find((at) => at && this.app.vault.getAbstractFileByPath(at) instanceof TFile)
      const file = lies ? this.app.vault.getAbstractFileByPath(lies) : null
      // Bound to an editor, the note runs ahead of its file: Obsidian saves
      // what was typed a moment later. The file is then an older version of
      // the note, not a second side to merge with it - which duplicated text.
      const base =
        this.editorOwned.has(docId) && file instanceof TFile ? await this.app.vault.read(file) : await this.state.baseText(docId)
      const state = await this.localState(docId, true)
      // Not `forget`: the name it kept here goes on with the new note, once the index has that one.
      this.state.forget(docId)
      this.agreed.delete(docId)
      if (held && known) this.state.set(newDocId, { path: known.path, mtime: known.mtime, size: known.size })
      await this.history.clear(docRoom(docId))
      if (current) this.index.replace(docId, newDocId, current)
      this.oldNames.handOver(docId, newDocId)
      // What the new note's entry carries besides, before anything opens it - a shared folder it is copied into.
      registered?.()
      // This device may still hold the note where it last had it: a rename
      // that came just before - a note moved into someone's shared folder and
      // copied in there at once - was not applied here yet. The file is this
      // note, so it moves along; left behind, it became a note of its own.
      if (!held && !current && known && path && known.path !== path && this.pathOf(newDocId) === path && !this.app.vault.getAbstractFileByPath(path)) {
        const left = this.app.vault.getAbstractFileByPath(known.path)
        if (left instanceof TFile) {
          try {
            await this.ensureFolder(parentOf(path))
            await this.app.vault.rename(left, path)
          } catch (error) {
            // A name this device cannot give: the note carries on under the one it has here.
            this.oldNames.failed(newDocId, known.path, path)
            log.error(`renaming ${known.path} to ${path} failed; it keeps its name here`, error)
          }
        }
      }
      // The last text file and note agreed on stays the base: a file that
      // lags the note, or was edited meanwhile, still merges three ways.
      if (path && base !== null && (await this.state.baseText(newDocId)) === null) await this.state.setBaseText(newDocId, base)
      return { path, state }
    })
    if (!moved?.path) return null
    const { path, state } = moved
    log.info(`${path}: the share ended; carries on as ${newDocId.slice(0, 8)}, ${state ? `${state.length} B held here` : 'nothing held here'}`)
    if (state) {
      await this.withLock(newDocId, async () => {
        const handle = await this.handleFor(newDocId)
        await handle.whenRemoteReady(this.options.syncTimeoutMs)
        Y.applyUpdate(handle.doc, state, FORK_ORIGIN)
      })
    }
    const file = this.fileFor(newDocId)
    // A note this device never pulled comes in with the index like any other.
    if (!file) return null
    await this.syncFile(file)
    return file
  }

  // --- the trash --------------------------------------------------------------

  /** Whether a tombstone is one of this vault's own notes the server still keeps. */
  private isTrashed(entry: IndexEntry): boolean {
    return Boolean(entry.deletedAt) && !entry.owner && !entry.forkedTo && !entry.purgedAt
  }

  /** Notes of this vault deleted since `since` and still restorable, newest first. */
  deletedNotes(since: number): DeletedNote[] {
    return this.index
      .deleted()
      .filter(({ docId, entry }) => this.isTrashed(entry) && this.deletedSince(docId, entry) >= since)
      .map(({ docId, entry }) => ({ docId, path: entry.path, deletedAt: entry.deletedAt as number }))
      .sort((a, b) => b.deletedAt - a.deletedAt)
  }

  /** When the retention of a deleted note begins: its delete, or this device first seeing it, whichever is later (`StateStore.seenDeleted`). */
  private deletedSince(docId: string, entry: IndexEntry): number {
    return Math.max(entry.deletedAt as number, this.state.seenDeleted(docId))
  }

  /** Deleted before `before`: what the server may let go of. */
  expiredDeleted(before: number): DeletedNote[] {
    return this.index
      .deleted()
      .filter(({ docId, entry }) => this.isTrashed(entry) && this.deletedSince(docId, entry) < before)
      .map(({ docId, entry }) => ({ docId, path: entry.path, deletedAt: entry.deletedAt as number }))
  }

  /**
   * Brings a deleted note back, from its document - on this device and,
   * through the index, on every other one. Its old place may have been taken
   * meanwhile; it then comes back next to it. Null while its text cannot be
   * had: the file follows once the server answers.
   */
  async restoreDeleted(docId: string): Promise<TFile | null> {
    const entry = this.index.entry(docId)
    if (!entry || !this.isTrashed(entry)) return null
    const path = this.freeRestorePath(entry.path)
    log.info(`${entry.path}: restored from the trash${path === entry.path ? '' : ` as ${path}`}`)
    await this.withLock(docId, async () => {
      this.index.revive(docId, path)
      await this.pull(docId)
    })
    const file = this.app.vault.getAbstractFileByPath(path)
    return file instanceof TFile ? file : null
  }

  private freeRestorePath(path: string): string {
    const taken = (candidate: string): boolean => vaultHolds(this.app.vault, candidate) || this.index.pathTaken(candidate)
    if (!taken(path)) return path
    const stem = path.replace(/\.md$/, '')
    let candidate = `${stem} (restored).md`
    for (let n = 2; taken(candidate); n += 1) candidate = `${stem} (restored ${n}).md`
    return candidate
  }

  /** The server let go of a deleted note: this device does too, and none offers it for restoring any more. */
  async forgetDeleted(docId: string): Promise<void> {
    await this.withLock(docId, async () => {
      await this.localState(docId, true)
      await this.history.clear(docRoom(docId))
      this.index.markPurged(docId)
    })
    this.state.markCleared(docId)
    this.state.forgetDeleted(docId)
  }

  /**
   * Clears what this device still holds of notes another device of the
   * account purged: their database and their history. The purging device
   * clears its own copy; the others had dropped the note without clearing it
   * and would never open its database again. Once per note - remembered, so
   * no database is opened, and so made, again. Its text was backed up when its
   * file went to the trash (invariant 2). Returns how many were cleared.
   */
  async clearPurged(): Promise<number> {
    if (!this.ready) return 0
    let cleared = 0
    for (const { docId, entry } of this.index.deleted()) {
      if (!entry.purgedAt || this.state.isCleared(docId) || this.handles.has(docId)) continue
      await this.withLock(docId, async () => {
        await this.localState(docId, true)
        await this.history.clear(docRoom(docId))
      })
      this.state.markCleared(docId)
      cleared += 1
    }
    if (cleared > 0) log.info(`cleared the local copies of ${cleared} note(s) purged on another device`)
    return cleared
  }

  /**
   * Rolls the live document back to `text`; it travels like any other edit.
   * What it said goes into a backup first: the history can undo the restore
   * only as long as it keeps that far back (invariant 2).
   */
  async restore(docId: string, text: string): Promise<void> {
    await this.using(docId, async (handle) => {
      const current = handle.text()
      if (current !== text && current.length > 0) await this.backups.write(this.index.pathFor(docId) ?? docId, 'local', current)
      const edits = textEdits(handle.text(), text)
      if (edits.length > 0) handle.doc.transact(() => applyTextEdits(handle.ytext, edits), RESTORE_ORIGIN)
    })
  }

  // --- rolling back -----------------------------------------------------------
  // A rollback changes nothing in a way of its own: it trashes, moves, brings
  // back and edits notes as a person would, so every device follows and the
  // rollback itself becomes history that can be rolled back.

  /** Every entry of the index, live and deleted. */
  allEntries(): Array<{ docId: string; entry: IndexEntry }> {
    return [...this.index.live(), ...this.index.deleted()]
  }

  /** Whether anything at all lies at this path in the vault. */
  pathTaken(path: string): boolean {
    return this.app.vault.getAbstractFileByPath(path) !== null
  }

  /**
   * What a note says on this device now: its file, or failing that its loaded
   * document; null for neither. The document where it is ahead of the file - a
   * change still to be written, or an editor Obsidian saves when it likes: a
   * restore read back from the file showed the text it had just replaced.
   */
  async currentText(docId: string): Promise<string | null> {
    const handle = this.handles.get(docId)
    const loaded = handle && !handle.isDestroyed && !this.inFlight.has(docId) ? handle : null
    if (loaded && (this.writeTimers.has(docId) || this.editorOwned.has(docId))) return loaded.text()
    const file = this.fileFor(docId)
    if (file && this.exists(file)) return this.app.vault.read(file)
    return loaded ? loaded.text() : null
  }

  /** Resolves once every change of the note this device made reached the server, or after `timeoutMs`. */
  whenSent(docId: string, timeoutMs: number): Promise<boolean> {
    return this.whenRoomSent(docRoom(docId), timeoutMs)
  }

  /** The same for the vault index: notes and files added, moved, deleted. */
  whenIndexSent(timeoutMs: number): Promise<boolean> {
    return this.whenRoomSent(indexRoom(this.options.vaultId), timeoutMs)
  }

  /** Resolves once the server holds what this device wrote into the vault index by now, or after `timeoutMs`. */
  whenIndexHeard(timeoutMs: number): Promise<boolean> {
    return this.whenSettled(this.socket.sentByNow(indexRoom(this.options.vaultId)), timeoutMs)
  }

  /** The same for everything this device wrote: a rollback's notes, files and index. */
  whenAllSent(timeoutMs: number): Promise<boolean> {
    return this.whenSettled(() => this.socket.allSettled(), timeoutMs)
  }

  private whenRoomSent(room: string, timeoutMs: number): Promise<boolean> {
    return this.whenSettled(() => this.socket.isSettled(room), timeoutMs)
  }

  /** False once the sync stops: its rooms are let go of then, which looks like nothing left to send (1.2.2). */
  private async whenSettled(settled: () => boolean, timeoutMs: number): Promise<boolean> {
    const until = Date.now() + timeoutMs
    while (!this.stopped && !settled()) {
      if (Date.now() >= until) return false
      await new Promise((resolve) => window.setTimeout(resolve, 100))
    }
    return !this.stopped
  }

  /** A note that did not exist at the moment rolled back to goes to the trash, here and everywhere. */
  async trashNote(docId: string): Promise<void> {
    const path = this.pathOf(docId)
    if (!path) return
    const file = this.fileFor(docId)
    // The index first: the file's delete event then finds nothing left to do.
    await this.remove(docId, path)
    if (file) await this.app.fileManager.trashFile(file)
  }

  /** Moves a note back, its file too where this device has it - with `vault.rename`, as another device's rename (invariant 22). */
  async moveNote(docId: string, path: string): Promise<void> {
    const indexed = this.index.pathFor(docId)
    if (!indexed || indexed === path) return
    const file = this.fileFor(docId)
    if (!file || file.path === path) {
      this.index.rename(docId, path)
      // Back to the name it kept here: no file moves, but its shared folder hears of it as of any move.
      if (file) this.told({ kind: 'renamed', docId, from: indexed, lay: path, to: path })
      return
    }
    const from = file.path
    await this.ensureFolder(parentOf(path))
    await this.app.vault.rename(file, path)
    // The rename event does the same; whichever comes second finds it done.
    await this.onRename(file, from)
  }

  /** Brings a deleted note back at `path`, or next to it when that is taken. Returns where it went. */
  async reviveNote(docId: string, path: string): Promise<string | null> {
    const entry = this.index.entry(docId)
    if (!entry) return null
    if (!entry.deletedAt) return entry.path
    const target = this.freeRestorePath(path)
    await this.withLock(docId, async () => {
      this.index.revive(docId, target)
      await this.pull(docId)
    })
    return target
  }

  /**
   * A note a backup holds that the vault knows under no name any more: a new
   * file, which becomes a note like any other the moment it is created.
   * Returns where it went - next to its old place when that is taken.
   */
  async createNote(path: string, text: string): Promise<string> {
    const target = this.freeRestorePath(path)
    await this.ensureFolder(parentOf(target))
    await this.app.vault.create(target, text)
    return target
  }

  /**
   * A note's text as it was, as an edit - like restoring a version, so it
   * travels and can be undone. Worked out only against the document the
   * server sent: edits computed against a stale copy would let in again what
   * came after (invariant 1).
   */
  async rollBackText(docId: string, text: string, base?: string): Promise<'restored' | 'merged'> {
    return this.rewind(docId, text, base ?? null, false)
  }

  /**
   * One note back to its text at a moment, from the Time Machine: what it says
   * now goes into a backup first, and the server's state is waited for, as for a
   * rollback. `base` as there.
   */
  async restoreFromPast(docId: string, text: string, base: string | null): Promise<'restored' | 'merged'> {
    return this.rewind(docId, text, base, true)
  }

  /**
   * `base`: what the note said when the vault was locked for this. Written in
   * after that all the same - the lock lifted on another device, someone in a
   * shared note - it is merged with the text then, both kept where the two
   * disagree, rather than overwritten (0.8.16). Without one, or with nothing
   * written since, the note says exactly `text`.
   */
  private async rewind(docId: string, text: string, base: string | null, backUp: boolean): Promise<'restored' | 'merged'> {
    return this.withLock(docId, async () => {
      const handle = await this.handleFor(docId)
      if (!(await handle.whenRemoteReady(this.options.syncTimeoutMs))) {
        throw new Error(`the server did not send ${this.index.pathFor(docId) ?? docId}`)
      }
      const current = handle.text()
      const path = this.index.pathFor(docId) ?? docId
      if (backUp && current !== text && current.length > 0) await this.backups.write(path, 'local', current)
      const merged = base !== null && current !== base
      const target = merged ? threeWayMerge(base, current, text, { markers: false }).text : text
      const edits = textEdits(current, target)
      if (edits.length > 0) handle.doc.transact(() => applyTextEdits(handle.ytext, edits), RESTORE_ORIGIN)
      if (merged) log.info(`${path}: written in after the lock was taken - merged into the text restored`)
      return merged ? 'merged' : 'restored'
    })
  }

  /** A loaded note's handle. Work that waits for anything in between goes through `using`. */
  handle(docId: string): Promise<DocHandle> {
    return this.handleFor(docId)
  }

  entry(docId: string): IndexEntry | undefined {
    return this.index.entry(docId)
  }

  docIdForPath(path: string): string | undefined {
    return this.idAt(path)
  }

  /**
   * A title may carry folders: a note shared along with one that links to it
   * lands at the link's path, so the link resolves here too. Nothing climbs
   * out of the share folder.
   */
  private freePath(folder: string, title: string): string {
    // Leading and trailing dots go too: a hidden name is nothing Obsidian lists, and `.. ` is `..` on Windows.
    const segments = title
      .split(/[/\\]/)
      .map((segment) => segment.replace(/^[. ]+|[. ]+$/g, ''))
      .filter((segment) => segment !== '')
    const name = (segments.length > 0 ? segments : [title]).map(safeFileName).join('/')
    const prefix = folder.replace(/^\/+|\/+$/g, '')
    const at = (suffix: string): string => `${prefix ? `${prefix}/` : ''}${name}${suffix}.md`
    let candidate = at('')
    for (let n = 2; vaultHolds(this.app.vault, candidate) || this.index.pathTaken(candidate); n += 1) {
      candidate = at(` ${n}`)
    }
    return candidate
  }

  // --- startup scan ----------------------------------------------------------

  /**
   * Every note, at the start: opened and reconciled - unless it is as this device left it, which
   * is then only watched (`restsAtStart`). Opening each was most of a start's work, a database per
   * note on a phone (`docs/PERFORMANCE.md`, 0.9.15).
   */
  private async scanVault(): Promise<void> {
    const files = this.app.vault.getMarkdownFiles().filter((file) => !this.isExcluded(file.path))
    const opened = files.filter((file) => !this.restsAtStart(file))
    if (opened.length < files.length) log.info(`${files.length - opened.length} note(s) as this device left them - watched, not opened; ${opened.length} opened`)
    await this.pool(opened, (file) => this.syncFile(file, true))
  }

  /**
   * A note left as it was: its file as when file and note last agreed, with the log's place
   * then known, and nothing of this device's unsent since - in no list of unsent notes, which
   * names it before the outbox's first piece is stored. Watched from that place, it is opened
   * the moment its log is elsewhere - another device wrote, or the server lost or went back -,
   * when an editor shows it, or when its file changes (invariant 23: the stat only lets work be
   * skipped, and a file that differs is read). Anything else is opened as ever.
   */
  private restsAtStart(file: TFile): boolean {
    const docId = this.idAt(file.path)
    const entry = docId ? this.index.entry(docId) : undefined
    if (!docId || !entry || entry.deletedAt || this.handles.has(docId) || this.inFlight.has(docId)) return false
    const known = this.state.get(docId)
    if (known?.seq === undefined || known.framesOnly !== true || known.path !== file.path || known.mtime !== file.stat.mtime || known.size !== file.stat.size) return false
    if (this.state.isUnsent(docId) || this.shownInEditor(file.path)) return false
    this.agreed.add(docId)
    this.socket.watch(docRoom(docId), known.seq, known.hash ?? null)
    return true
  }

  /**
   * Where one note stands, for the cloud in the status bar: `unsent` while
   * this device holds something the server has not confirmed - edits in the
   * outbox, a file change not taken in yet, a note not registered yet;
   * `waiting` while the server's state is not known (offline, catching up);
   * `held` while a server that lost data waits for the user's decision.
   */
  noteState(file: TFile): NoteSyncState {
    if (!this.ready || file.extension !== 'md' || this.isExcluded(file.path) || !this.exists(file)) return 'untracked'
    const docId = this.idAt(file.path)
    // Another device moved or deleted what lies there, and this one has not followed yet.
    if (docId ? this.isAnothers(docId, file.path) : this.movedOn(file.path)) return 'waiting'
    if (!docId || this.waiting.has(pathKey(file.path))) return 'unsent'
    const room = docRoom(docId)
    if (this.socket.isHeld(room)) return 'held'
    if (!this.socket.isSettled(room) || this.writeTimers.has(docId) || this.locks.has(docId) || this.inFlight.has(docId)) {
      return 'unsent'
    }
    // Not loaded: it agreed with the server when it was let go, everything sent;
    // and the server says when its log moved on since (`stale`).
    if (!this.handles.has(docId)) return this.agreed.has(docId) && !this.stale.has(docId) && !this.unwritten.has(docId) ? 'synced' : 'waiting'
    if (!this.socket.isSynced(room)) return 'waiting'
    return this.agreed.has(docId) || this.editorOwned.has(docId) ? 'synced' : 'unsent'
  }

  loadedCount(): number {
    return this.handles.size
  }

  isLoaded(docId: string): boolean {
    return this.handles.has(docId)
  }

  /** Fires for every note opened, once its local state is in and before anything else of this store reacts to its edits. */
  onOpened(listener: (docId: string, handle: DocHandle) => void): () => void {
    this.openedListeners.add(listener)
    return () => this.openedListeners.delete(listener)
  }

  trackedCount(): number {
    return this.index.live().length
  }

  sharedCount(): number {
    return this.index.live().filter(({ entry }) => entry.shared === true).length
  }
}
