import { TFile, getLinkpath, type App } from 'obsidian'
import { Notice } from '../notices.js'
import { canvasShown, isCanvasPath, mergeCanvas, pathKey, sameCanvas, savedTime, type AttachmentEntry, type AttachmentVersion, type SharedAttachment } from '@mycel/shared'
import { contentHash, type Bytes } from '@mycel/shared/crypto'
import { ApiError } from '../account/api.js'
import type { AttachmentIndex, SharedBase } from './AttachmentIndex.js'
import { BlobMissing, type Blobs } from './Blobs.js'
import { matchesGlob } from './glob.js'
import { besides, KeptNames, keptNameNotice, numbered, renameInRounds, StuckDeletes, stuckDeleteNotice, type PendingRename } from './renames.js'
import { vaultFind, vaultHolds } from './vaultPaths.js'
import type { AsLast } from './DocStore.js'
import type { AttachmentState, StateStore } from './StateStore.js'
import type { EmptyReads } from './EmptyReads.js'
import type { FolderCase } from './folderCase.js'
import { log } from '../log.js'

// Every file of the vault that is not a note. Unlike a note, the file is the
// source of truth here and the server's copy an immutable blob of one of its
// versions. What keeps that safe is the base - the version this device last
// saw file and index agree on - and three rules:
//
// - An entry names only content the server has confirmed: upload, then index.
// - A file is overwritten or trashed only while it still has the content it
//   was read with - checked right before, never assumed from earlier - and
//   only once the server holds that content: the blob is the backup.
// - Without a base, or when both sides changed, both are kept - as two files.
//
// mtime and size only ever save work: an unchanged stat lets the scan skip a
// file. They never decide anything. A canvas that saved again while its
// previous version was being uploaded looked unchanged that way, and its
// newest content was never sent.

export interface AttachmentOptions {
  excludeGlobs: string[]
  /** Larger files come only when a note needs them; null fetches everything. */
  downloadLimitBytes: number | null
  /** How long a file must stay unchanged before it is taken in: programs write in pieces. */
  settleMs: number
  /** The same for a canvas, which Obsidian writes in one go: someone may be watching it on another device. */
  canvasSettleMs: number
  /** How often the vault is compared against what was last agreed, for changes no event reported. */
  rescanMs: number
  /**
   * A version that was current for less than this keeps no content after a
   * clean-up: a file a program rewrites every few seconds would otherwise
   * fill the server. Its record stays as the file's lineage.
   */
  minVersionAgeMs: number
}

/** A file of this vault in the trash. */
export interface DeletedFile {
  fileId: string
  path: string
  deletedAt: number
  size: number
}

/** A file a link points at that is not in the vault: on the server only, or in the trash. */
export interface EmbedTarget {
  fileId: string
  path: string
  hash: string
  size: number
  deleted: boolean
}

/** An earlier content of a file, still on the server. */
export interface FileVersion {
  hash: string
  size: number
  /** When it became current, and when it was replaced. */
  since: number
  at: number
}

export type AttachmentSyncState = 'synced' | 'unsent' | 'waiting' | 'local' | 'untracked'

/**
 * What the user did to a file on this device, from Obsidian's events: what a
 * shared folder decides from, as it does for notes (`LocalChange`).
 */
export type LocalFileChange =
  /**
   * `found`: a scan came across it, no event said it was made here - a folder asks before it takes it in. `madeIn`: the shared
   * folder it was made in, not told of it yet (`Folders.gather`).
   */
  | { kind: 'created'; fileId: string; path: string; found?: boolean; madeIn?: string }
  /** `lay`: where it lay here, which for one under a name of its own is not where the index had it. `unseen`: as a note's (`LocalChange`). */
  | { kind: 'renamed'; fileId: string; from: string; lay: string; to: string; unseen?: boolean; madeIn?: string }
  | { kind: 'deleted'; fileId: string; path: string; unseen?: boolean }

export interface Transfers {
  uploads: number
  downloads: number
}

interface Stat {
  mtime: number
  size: number
}

/** A file's content as read, with the stat it had while being read. */
interface Read {
  data: Bytes
  hash: string
  stat: Stat
}

/** What an entry's content was made from: one version, or two that were merged. */
function madeFrom(entry: AttachmentEntry): string[] {
  return [entry.prev, entry.merged].filter((parent) => parent !== undefined)
}

/** A file this device wrote another device's version into. */
interface Written {
  at: number
  /** Of a canvas open here: what the file held in the last moments, the oldest first, and until when; the last is what it holds. */
  versions: Array<{ hash: string; data: Bytes; until: number | null }>
  /**
   * Saved here within `STALE_SAVE_MS`, and not taken in yet. On a slow network, or with none, that can take far longer
   * than those seconds, and what was saved over the other device's version then counted as an edit of it: its cards
   * were gone as if deleted here.
   */
  saved: boolean
  /** Its view put back exactly what it held before, and was written over once more. */
  putBack: boolean
}

// Fewer than notes: each one can be a large file in memory.
const CONCURRENCY = 4
const RETRY_MS = 30_000
const STOP_DRAIN_MS = 2_000
// A view that had the file open may save what it held right after another
// device's version was written into it. Obsidian saves an edited view about
// 2 s after the last change; this leaves room for that.
const STALE_SAVE_MS = 5_000
const DAY_MS = 24 * 60 * 60 * 1000
// Content copied in from a shared note or folder is kept this long, up to this much in all, for writing its file.
const COPIED_KEEP_MS = 60_000
const COPIED_KEEP_BYTES = 16 * 1024 * 1024
// Content no file names is let go of only after this long untouched, whatever the retention.
const UNNAMED_MIN_DAYS = 7
// How long after trashing a file for another device's delete its delete event is still taken for that.
const TRASH_EVENT_MS = 2_000

/** `stem (label)ext`, or `stem (label n)ext` from the second on. */
function stamp(when: Date): string {
  return `${when.getFullYear()}-${two(when.getMonth() + 1)}-${two(when.getDate())} ${two(when.getHours())}${two(when.getMinutes())}`
}

function parentOf(path: string): string {
  const slash = path.lastIndexOf('/')
  return slash < 0 ? '' : path.slice(0, slash)
}

/** What tells a file written into from one left as it was. */
function asLeft(file: TFile): string {
  return `${file.stat.mtime}:${file.stat.size}`
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function buffer(data: Bytes): ArrayBuffer {
  return data.slice().buffer
}

function two(value: number): string {
  return value.toString().padStart(2, '0')
}

/** A canvas's text, or null when it is no UTF-8 - nothing the merge can read. */
function utf8(data: Bytes): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return null
  }
}

/**
 * What became of a canvas this vault and a share both changed (`mergeShared`). `cannot`: nothing to merge by - the
 * version both were made from cannot be had, or a side is no canvas -, and both are kept as two files; `moved`: it
 * changed here meanwhile, and the next pass decides anew.
 */
export type SharedMerge = { kind: 'merged'; hash: string; conflicts: number } | { kind: 'cannot' } | { kind: 'moved' }

/** `name (conflict 2026-10-10 1432).png`, next to the original. */
function conflictName(path: string, when: Date, n: number): string {
  return besides(path, `conflict ${stamp(when)}`, n)
}

/**
 * How much file content is in memory at once. Obsidian reads a file whole and
 * WebCrypto hashes it whole, so four large videos side by side could take a
 * phone down. A file larger than the budget runs on its own.
 */
const MEMORY_BUDGET = 64 * 1024 * 1024

class Budget {
  private used = 0
  private readonly waiting: Array<() => void> = []

  constructor(private readonly limit: number) {}

  async run<T>(bytes: number, task: () => Promise<T>): Promise<T> {
    const need = Math.min(Math.max(bytes, 1), this.limit)
    while (this.used > 0 && this.used + need > this.limit) await new Promise<void>((resolve) => this.waiting.push(resolve))
    this.used += need
    try {
      return await task()
    } finally {
      this.used -= need
      for (const wake of this.waiting.splice(0)) wake()
    }
  }
}

export class AttachmentStore {
  private readonly memory = new Budget(MEMORY_BUDGET)
  private readonly locks = new Map<string, Promise<void>>()
  private readonly settling = new Map<string, number>()
  private readonly tooLarge = new Set<string>()
  private readonly listeners = new Set<() => void>()
  private readonly localListeners = new Set<(change: { kind: 'deleted' | 'restored'; entry: AttachmentEntry }) => void>()
  private readonly fileListeners = new Set<(change: LocalFileChange) => void>()
  /** Renames and deletes that happened before the index arrived. */
  private readonly early: Array<() => Promise<void>> = []
  private readonly transfers: Transfers = { uploads: 0, downloads: 0 }
  /** By file: what this device wrote over just now, taking another device's version - see `staleSave`. */
  private readonly written = new Map<string, Written>()
  /** Files being written over right now, by path: the event of that is no save made here. */
  private readonly overwriting = new Set<string>()
  /** Files left on the server for another file's name but for its case - said once each. */
  private readonly clashed = new Set<string>()
  /** Files being created from the server, by `pathKey`. */
  private readonly creating = new Map<string, string>()

  /**
   * Whether another file here, or one being created, has this name but for its case: created, it may open that file
   * on Windows, macOS or a phone (audit 2, L10). Left on the server, said once.
   */
  private clashes(path: string): boolean {
    const other = vaultFind(this.app.vault, path)?.path ?? this.creating.get(pathKey(path))
    if (other === undefined) return false
    if (!this.clashed.has(path)) log.error(`${path}: not created - ${other} has its name but for the case, which this device may take for one file`)
    this.clashed.add(path)
    return true
  }
  /** Content copied in from someone else's store just now, by hash, for the file written from it next. */
  private readonly copied = new Map<string, Bytes>()
  /** Names a file waits at while two swap names (`followRenames`); nothing may take one for a file of its own. */
  private readonly aside = new Set<string>()
  /** Paths this device is moving to the trash for a delete made elsewhere: their delete event is no delete made here. */
  private readonly trashing = new Set<string>()
  /**
   * What a move nobody saw waits on until the person answered (`Moves`, docs/MOVES.md): files gone from their place,
   * never fetched again meanwhile, and files of their name here by `pathKey`, never taken in. Whether there is one.
   */
  private readonly heldMoves = new Set<string>()
  private readonly heldMovePaths = new Set<string>()
  /** Of those held, files at whose place lies another one by now, as for notes (`DocStore.displaced`). */
  private readonly displaced = new Set<string>()
  /** Deletes made here on their way into the index, as for notes (`DocStore.leavingPaths`). */
  private readonly leavingPaths = new Map<string, Promise<void>>()
  private folderCase: FolderCase | null = null
  /** As the notes' (`DocStore.holdFolder`). */
  private readonly heldFolders = new Set<string>()
  /** Files another device gave a name this one cannot, as notes have them (`DocStore`). */
  private readonly oldNames = new KeptNames(
    (fileId) => this.indexedPath(fileId),
    (fileId) => this.state.attachment(fileId)?.path,
    () => void this.applyRemoteChanges(),
    (names) => void new Notice(keptNameNotice(names, 'files'), 15_000)
  )
  /** Files deleted on another device that this one cannot move to the trash. */
  private readonly stuck = new StuckDeletes(
    () => this.applyRemoteChanges(),
    (path) => void new Notice(stuckDeleteNotice(path), 15_000)
  )
  private applying: Promise<void> = Promise.resolve()
  private scanning: Promise<void> | null = null
  private retryTimer: number | null = null
  private rescanTimer: number | null = null
  private ready = false
  private stopped = false
  private markStarted: () => void = () => undefined
  private readonly started = new Promise<void>((resolve) => {
    this.markStarted = resolve
  })

  constructor(
    private readonly app: App,
    private readonly index: AttachmentIndex,
    private readonly state: StateStore,
    private readonly blobs: Blobs,
    private options: AttachmentOptions
  ) {}

  setOptions(options: AttachmentOptions): void {
    this.options = options
  }

  /**
   * The largest file the server takes, as it said; null until it did. Not one of the host's options: the session asks
   * the server for it before anything counts files (`SyncSession.loadLimits`) - known only once the attachments
   * started, every file seemed larger, and a device new to the vault counted none of its pictures (1.0.5).
   */
  private fileLimit: number | null = null

  get maxFileBytes(): number | null {
    return this.fileLimit
  }

  setMaxFileBytes(bytes: number): void {
    this.fileLimit = bytes
  }

  get isReady(): boolean {
    return this.ready && !this.stopped
  }

  /** Fires whenever an upload or download starts or ends. */
  onTransfer(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  activeTransfers(): Transfers {
    return { ...this.transfers }
  }

  trackedCount(): number {
    return this.index.live().length
  }

  isExcluded(path: string): boolean {
    return this.options.excludeGlobs.some((pattern) => pattern && matchesGlob(path, pattern))
  }

  private exists(file: TFile): boolean {
    return this.app.vault.getAbstractFileByPath(file.path) === file
  }

  private tracks(file: TFile): boolean {
    return this.isReady && file.extension !== 'md' && !this.isExcluded(file.path) && this.exists(file)
  }

  private withLock<T>(fileId: string, task: () => Promise<T>): Promise<T> {
    const run = (this.locks.get(fileId) ?? Promise.resolve()).then(task)
    const tail = run.then(
      () => undefined,
      () => undefined
    )
    this.locks.set(fileId, tail)
    void tail.then(() => {
      if (this.locks.get(fileId) === tail) this.locks.delete(fileId)
    })
    return run
  }

  /**
   * Every operation on one file: its lock, then room in memory for about
   * `bytes`. Always in that order, and never nested - an operation waiting
   * for another file's lock while holding memory could wait forever.
   */
  private guarded<T>(fileId: string, bytes: number, task: () => Promise<T>): Promise<T> {
    return this.withLock(fileId, () => this.memory.run(bytes, task))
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
          this.failed(error)
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker))
  }

  /** Offline or a blob not there yet: the next pass tries again. */
  private indexedPath(fileId: string): string | undefined {
    const entry = this.index.entry(fileId)
    return entry && !entry.deletedAt ? entry.path : undefined
  }

  /** Where a file lies here: where the index has it, but for one this device could not give its new name. */
  pathOf(fileId: string): string | undefined {
    return this.oldNames.placeOf(fileId) ?? this.indexedPath(fileId)
  }

  /** Where this device last had a file, wherever the index has it by now; undefined for one it never had. */
  lastAt(fileId: string): string | undefined {
    return this.state.attachment(fileId)?.path
  }

  /** The file a path of this vault is, by the same rule. */
  private idAt(path: string): string | undefined {
    const fileId = this.oldNames.idAt(path) ?? this.index.idForPath(path)
    return fileId !== undefined && this.displaced.has(fileId) ? undefined : fileId
  }

  /** A file this device has no more: what it agreed on, and the name it kept here. */
  private forget(fileId: string): void {
    this.state.forgetAttachment(fileId)
    this.oldNames.drop(fileId)
    this.stuck.drop(fileId)
  }

  fileFor(fileId: string): TFile | null {
    const path = this.displaced.has(fileId) ? undefined : this.pathOf(fileId)
    const file = path === undefined || this.isAnothers(fileId, path) ? null : this.app.vault.getAbstractFileByPath(path)
    return file instanceof TFile ? file : null
  }

  private failed(error: unknown): void {
    if (error instanceof ApiError && error.status === 0) log.debug('attachment transfer postponed: the server is not reachable')
    // Signed out elsewhere - a password change, a recovery, 2FA turned on. Said
    // once where the device learns it; not a failure of this transfer.
    else if (error instanceof ApiError && error.status === 401) log.info('attachment transfer stopped: this device is signed out')
    else if (error instanceof BlobMissing) log.warn(error.message)
    else log.error('syncing an attachment failed', error)
    this.scheduleRetry()
  }

  private scheduleRetry(): void {
    if (this.stopped || this.retryTimer !== null) return
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null
      void this.resume()
    }, RETRY_MS)
  }

  private async transfer<T>(kind: keyof Transfers, task: () => Promise<T>): Promise<T> {
    this.transfers[kind] += 1
    for (const listener of this.listeners) listener()
    try {
      return await task()
    } finally {
      this.transfers[kind] -= 1
      for (const listener of this.listeners) listener()
    }
  }

  private upload(data: Bytes, hash: string): Promise<void> {
    return this.transfer('uploads', () => this.blobs.upload(data, hash))
  }

  private download(hash: string): Promise<Bytes> {
    // Copied in from someone's shared note or folder a moment ago: the same bytes, not fetched twice.
    const copied = this.copied.get(hash)
    if (copied) {
      this.copied.delete(hash)
      return Promise.resolve(copied)
    }
    return this.transfer('downloads', () => this.blobs.download(hash))
  }

  /**
   * File and index agree on `hash`. `stat` must be the one the file had when
   * that content was read or written - not the one it has by now, which may
   * belong to a newer save.
   */
  private agree(fileId: string, path: string, stat: Stat, hash: string, from?: string[]): void {
    const state: AttachmentState = { path, mtime: stat.mtime, size: stat.size, hash }
    if (isCanvasPath(path)) {
      const entry = this.index.entry(fileId)
      const made = from ?? (entry?.hash === hash ? madeFrom(entry) : [])
      if (made.length > 0) state.from = made
      // Of two entries written at the same moment one is gone: a version that was only ever in that one is known here
      // alone, and what is made from it could no longer be told to come from what both devices had.
      const before = this.state.attachment(fileId)
      if (before && before.hash !== hash && before.size >= 0) this.index.recordLost(fileId, before.hash, before.size, before.mtime, before.from ?? [])
    }
    this.state.setAttachment(fileId, state)
  }

  /** Where a file that reads as empty though it held content is held (invariant 37). */
  watchEmpty(emptyReads: EmptyReads): void {
    this.emptyReads = emptyReads
  }

  private emptyReads: EmptyReads | null = null

  /** Whether file and entry last agreed on no content at all: a file that reads as empty then is. */
  agreedEmpty(path: string): boolean {
    const fileId = this.state.attachmentAt(path)
    return fileId !== undefined && this.state.attachment(fileId)?.size === 0
  }

  /** A file held as read empty reads whole again, or is meant to be empty: taken up as an event would. */
  recheckEmpty(path: string): void {
    const file = this.app.vault.getAbstractFileByPath(path)
    if (file instanceof TFile && !this.stopped) this.settle(file)
  }

  /**
   * The content with the stat it had while being read; null if it changed meanwhile - or if it reads as empty where
   * it held content when last agreed on: Android reports a file written new as empty now and then, and taken as an
   * edit the emptiness replaced the file on every device (invariant 37). Held then, until it reads whole again
   * (`EmptyReads`), it is neither sent nor written into: what lies behind the emptiness may be newer than its base.
   */
  private async read(file: TFile): Promise<Read | null> {
    const overwritten = this.overwritten.delete(file.path)
    const stat = { mtime: file.stat.mtime, size: file.stat.size }
    const data = new Uint8Array(await this.app.vault.readBinary(file))
    if (file.stat.mtime !== stat.mtime || file.stat.size !== stat.size || data.length !== stat.size) return null
    if (data.length === 0 && (!overwritten || this.emptyReads?.writtenOverToo) && this.heldEmpty(file)) return null
    return { data, hash: await contentHash(data), stat }
  }

  private heldEmpty(file: TFile): boolean {
    const fileId = this.state.attachmentAt(file.path)
    const known = fileId ? this.state.attachment(fileId) : undefined
    return Boolean(known && known.size > 0 && this.emptyReads?.hold(file.path, 'file'))
  }

  /** A read that came back with nothing: again once settled - unless it is held as read empty, which says when. */
  private readAgain(file: TFile): void {
    if (!this.emptyReads?.holds(file.path)) this.settle(file)
  }

  /** Whether the file still has what was read: by its stat, or failing that by its content. */
  private async stillHolds(file: TFile, read: Read): Promise<boolean> {
    if (this.stopped || !this.exists(file)) return false
    if (file.stat.mtime === read.stat.mtime && file.stat.size === read.stat.size) return true
    const now = await this.read(file)
    return now !== null && now.hash === read.hash
  }

  /** Whether the scan may skip the file: it looks exactly as when this device last agreed on it. */
  private looksUnchanged(file: TFile, fileId = this.state.attachmentAt(file.path)): boolean {
    if (!fileId) return false
    const known = this.state.attachment(fileId)
    const entry = this.index.entry(fileId)
    return Boolean(
      known &&
        entry &&
        !entry.deletedAt &&
        known.path === file.path &&
        entry.hash === known.hash &&
        known.mtime === file.stat.mtime &&
        known.size === file.stat.size
    )
  }

  /** Whether a view on this device shows the file - and may save what it holds. */
  private isOpen(file: TFile): boolean {
    let open = false
    this.app.workspace?.iterateAllLeaves((leaf) => {
      if ((leaf.view as { file?: TFile | null }).file === file) open = true
    })
    return open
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

  // --- lifecycle ------------------------------------------------------------------

  /** Runs once the vault index has arrived: without it, nothing here is known. */
  async start(): Promise<void> {
    if (this.stopped || this.ready) return
    this.ready = true
    this.markStarted()
    for (const replay of this.early.splice(0)) await replay()
    this.forgetArchived()
    // Deletes before the scan, which would otherwise take a file another
    // device deleted for one that is new here.
    await this.applyDeletes()
    await this.scan()
    await this.applyRemoteChanges()
    log.info(`attachments: ${this.index.live().length} known, ${this.index.deleted().length} deleted`)
    await this.heal()
    // Not every write reaches a plugin as an event; this catches what did not.
    this.rescanTimer = window.setInterval(() => void this.scan(), this.options.rescanMs)
  }

  /**
   * After the connection came back: whatever could not be sent or fetched
   * meanwhile - and whatever the server lost, since a server that comes back
   * may be one restored from a backup.
   */
  async resume(): Promise<void> {
    if (!this.isReady) return
    await this.scan()
    await this.applyRemoteChanges()
    await this.heal()
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.oldNames.stop()
    this.stuck.stop()
    this.copied.clear()
    for (const timer of this.settling.values()) window.clearTimeout(timer)
    this.settling.clear()
    if (this.retryTimer !== null) window.clearTimeout(this.retryTimer)
    this.retryTimer = null
    if (this.rescanTimer !== null) window.clearInterval(this.rescanTimer)
    this.rescanTimer = null
    await Promise.race([
      Promise.all(Array.from(this.locks.values())),
      new Promise((resolve) => window.setTimeout(resolve, STOP_DRAIN_MS))
    ])
    this.listeners.clear()
  }

  /** As the notes' (`DocStore.forgetArchived`). */
  private forgetArchived(): void {
    for (const fileId of this.state.fileIds()) {
      const path = this.state.attachment(fileId)?.path
      if (path !== undefined && this.isExcluded(path) && !this.app.vault.getAbstractFileByPath(path)) this.forget(fileId)
    }
  }

  /** Every file that does not look as last agreed. One scan at a time. */
  private scan(): Promise<void> {
    if (this.scanning) return this.scanning
    const run = async (): Promise<void> => {
      if (!this.isReady) return
      const files = this.app.vault
        .getFiles()
        .filter((file) => file.extension !== 'md' && !this.isExcluded(file.path) && !this.looksUnchanged(file))
      await this.pool(files, (file) => this.syncLocal(file))
    }
    this.scanning = run().finally(() => {
      this.scanning = null
    })
    return this.scanning
  }

  /**
   * Uploads again what the server lost. A device that holds a file with the
   * content its entry names can always put that content back.
   */
  async heal(): Promise<number> {
    const held = new Map<string, string>()
    for (const { fileId, entry } of this.index.live()) {
      const known = this.state.attachment(fileId)
      if (known && known.hash === entry.hash && known.path === this.pathOf(fileId)) held.set(entry.hash, fileId)
    }
    if (held.size === 0) return 0
    let missing: string[]
    try {
      missing = await this.blobs.missing(Array.from(held.keys()))
    } catch (error) {
      this.failed(error)
      return 0
    }
    let healed = 0
    for (const hash of missing) {
      const fileId = held.get(hash) as string
      await this.guarded(fileId, this.state.attachment(fileId)?.size ?? 0, async () => {
        const known = this.state.attachment(fileId)
        const file = known ? this.app.vault.getAbstractFileByPath(known.path) : null
        if (!(file instanceof TFile)) return
        const data = new Uint8Array(await this.app.vault.readBinary(file))
        if ((await contentHash(data)) !== hash) return
        await this.upload(data, hash)
        healed += 1
      }).catch((error: unknown) => this.failed(error))
    }
    if (healed > 0) log.info(`attachments: uploaded ${healed} the server had lost`)
    return healed
  }

  // --- this device ----------------------------------------------------------------

  onCreate(file: TFile): void {
    this.overwritten.delete(file.path)
    this.settle(file)
  }

  onModify(file: TFile): void {
    this.overwritten.add(file.path)
    const fileId = this.state.attachmentAt(file.path) ?? ''
    const [written, known] = [this.written.get(fileId), this.state.attachment(fileId)]
    if (written && Date.now() - written.at < STALE_SAVE_MS && this.isOpen(file) && !this.overwriting.has(file.path)) {
      written.saved = true
      const oldest = written.versions[0]?.hash
      if (known && oldest !== undefined && known.over === undefined) this.state.setAttachment(fileId, { ...known, over: oldest })
    }
    this.settle(file)
  }

  /**
   * Files Obsidian reported written over since they were last read: one that reads as empty then was emptied -
   * Android's fault is a file written new (`heldEmpty`).
   */
  private readonly overwritten = new Set<string>()

  /**
   * Files an event told of that could not be taken in at once - no network. Taken for found by the scan that did, a picture the
   * person had just put into a shared folder was asked about, and until then went to nobody (audit 21, O3).
   */
  private readonly madeHere = new Set<string>()

  /** Files that came into an excluded folder with something put into them before, as they lay then (`renameTo`): that still goes out. */
  private readonly outside = new Map<string, string>()

  /**
   * Whether what a file in an excluded folder holds was put into it there: this device's alone, neither sent nor written
   * over, as a note's text is (`DocStore.keptApart`).
   */
  private keptApart(fileId: string, file: TFile, hash: string): boolean {
    return this.isExcluded(file.path) && hash !== this.state.attachment(fileId)?.hash && this.outside.get(fileId) !== asLeft(file)
  }

  private settle(file: TFile): void {
    if (!this.tracks(file)) return
    const path = file.path
    const previous = this.settling.get(path)
    if (previous !== undefined) window.clearTimeout(previous)
    this.settling.set(
      path,
      window.setTimeout(() => {
        this.settling.delete(path)
        void this.syncLocal(file, true).catch((error: unknown) => {
          // Tried again by a scan: made here all the same, not found.
          if (this.state.attachmentAt(path) === undefined) this.madeHere.add(path)
          this.failed(error)
        })
      }, isCanvasPath(path) ? this.options.canvasSettleMs : this.options.settleMs)
    )
  }

  /**
   * Brings one file into agreement with the index. `event`: an event said
   * its content changed, so it is read whatever its stat says.
   */
  async syncLocal(file: TFile, event = false): Promise<void> {
    // A scan that comes before the event told a moment ago is taken in: the file was made here, not found. Taken for found,
    // the person was asked about a file they had just put in a shared folder (`Folders.createdFile`).
    const changed = event || this.settling.has(file.path)
    for (let leaving = this.leavingAt(file.path); leaving; leaving = this.leavingAt(file.path)) await leaving
    if (!this.tracks(file) || this.aside.has(file.path) || this.heldMovePaths.has(pathKey(file.path))) return
    const path = file.path
    if (this.leftToItsDelete(file, changed)) return
    const known = this.idAt(path)
    // Another's, or asked about: that one is gone from there, and only the person says whether this is it (`DocStore.syncFile`).
    if (known !== undefined && (this.isAnothers(known, path) || this.heldMoves.has(known))) return
    const fileId = known ?? this.state.attachmentAt(path) ?? (await this.index.nextId(path))
    const bytes = Math.max(file.stat.size, this.index.entry(fileId)?.size ?? 0)
    await this.guarded(fileId, bytes, () => this.takeIn(fileId, file, path, changed || this.madeHere.has(path)))
    if (this.state.attachmentAt(path) !== undefined) this.madeHere.delete(path)
  }

  /** Whether another device deleted or renamed the file lying here, and this one has not carried that out yet (`DocStore.movedOn`). */
  movedOn(path: string): boolean {
    const here = this.state.attachmentAt(path)
    return here !== undefined && this.index.entry(here) !== undefined && this.pathOf(here) !== path
  }

  /** Whether the file at the place of one is still that other one's (`DocStore.isAnothers`). */
  private isAnothers(fileId: string, path: string): boolean {
    if (this.state.attachmentAt(path) === fileId) return false
    return this.isExcluded(path) || this.movedOn(path) || (this.oldNames.idAt(path) ?? fileId) !== fileId || this.liesElsewhere(fileId, path)
  }

  /** Whether this device's file of it still lies where it was, its rename to `path` to be carried out (`DocStore.liesElsewhere`). */
  private liesElsewhere(fileId: string, path: string): boolean {
    const lies = this.state.attachment(fileId)?.path
    return lies !== undefined && lies !== path && this.app.vault.getAbstractFileByPath(lies) instanceof TFile
  }

  /** The file lying at a path, by what this device last had there (`DocStore.lyingAt`). */
  private lyingAt(path: string): string | undefined {
    const had = this.state.attachmentAt(path)
    if (!this.isExcluded(path) && (had === undefined || !this.movedOn(path))) return this.idAt(path)
    return had !== undefined && this.displaced.has(had) ? undefined : had
  }

  /** As a note's (`DocStore.movedTo`, `nameAt`). */
  private movedTo(path: string, oldPath: string): string | undefined {
    const there = this.index.idForPath(path)
    const isIt = there !== undefined && (!this.isExcluded(path) || [path, oldPath].includes(this.state.attachment(there)?.path ?? ''))
    return isIt ? there : this.lyingAt(oldPath)
  }

  private nameAt(fileId: string, path: string): string {
    const indexed = this.indexedPath(fileId)
    const there = this.isExcluded(path) && indexed !== path && this.index.pathTaken(path) && (indexed === undefined || pathKey(indexed) !== pathKey(path))
    return there ? this.freeBeside(path) : path
  }

  /** The first free name beside one that is taken. */
  private freeBeside(path: string): string {
    let free = numbered(path, 2)
    for (let n = 3; vaultHolds(this.app.vault, free) || this.index.pathTaken(free); n += 1) free = numbered(path, n)
    return free
  }

  private leavingAt(path: string): Promise<void> | undefined {
    return this.leavingPaths.get(pathKey(path))
  }

  /**
   * Whether the file here is one deleted elsewhere that this device could not move to the trash: its delete is tried again
   * by itself (`StuckDeletes`) - at once when it was written into since, which keeps it.
   */
  private leftToItsDelete(file: TFile, changed: boolean): boolean {
    const had = this.state.attachmentAt(file.path)
    if (had === undefined || !this.stuck.has(had)) return false
    const known = this.state.attachment(had)
    if (changed || known?.mtime !== file.stat.mtime || known.size !== file.stat.size) {
      this.stuck.hurry(had)
      // Not waited for: a pass may be what asked.
      void this.applyRemoteChanges()
    }
    return true
  }

  private async takeIn(fileId: string, file: TFile, path: string, changed = false): Promise<void> {
    if (this.stopped || file.path !== path || !this.exists(file)) return
    // A live entry appeared at this path while this waited: the file is
    // that one's now, and is taken in under its id - after this lock is let go.
    const claimant = this.idAt(path)
    if (claimant && claimant !== fileId && !this.index.entry(fileId)) {
      this.settle(file)
      return
    }
    if (!changed && this.looksUnchanged(file, fileId)) return
    // Not known yet: nothing is decided about the file, and the next scan takes it in.
    if (this.fileLimit === null) return
    if (file.stat.size > this.fileLimit) {
      if (!this.tooLarge.has(path)) log.warn(`${path}: ${file.stat.size} bytes, larger than the server takes; it stays on this device`)
      this.tooLarge.add(path)
      return
    }
    this.tooLarge.delete(path)

    const read = await this.read(file)
    if (!read) {
      // Written to while being read: the write's own event brings it back.
      this.readAgain(file)
      return
    }
    const { data, hash } = read
    const known = this.state.attachment(fileId)
    let entry = this.index.entry(fileId)
    const base = known?.hash ?? null
    // Unchanged here: whatever the index says now came from elsewhere - if it
    // came from someone who knew this version. Of two writes racing, one is
    // simply gone from the index, and its device must not take the other
    // one's word for it.
    const unchanged = base !== null && hash === base && this.index.replaced(fileId, base)
    entry = this.index.entry(fileId)
    if (entry?.deletedAt) {
      if (hash === entry.hash || unchanged) {
        await this.applyDelete(fileId)
        return
      }
    } else if (entry?.hash === hash) {
      // What this device wrote itself, read again: nothing was saved over it.
      const written = this.written.get(fileId)
      if (written) written.saved = false
      this.agree(fileId, path, read.stat, hash)
      return
    } else if (entry && unchanged) {
      await this.replace(fileId, file, entry, read)
      return
    }

    if (this.keptApart(fileId, file, hash)) return
    // Changed here, or never agreed: the content goes to the server before
    // the index names it.
    await this.upload(data, hash)
    entry = this.index.entry(fileId)
    if (this.stopped || !this.exists(file) || file.path !== path) return
    if (!entry) {
      const known = this.index.idForPath(path)
      const id = await this.index.add(path, hash, data.length)
      if (id !== fileId && this.index.entry(id)?.hash !== hash) {
        // Another device registered this path meanwhile, with other content.
        this.settle(file)
        return
      }
      this.agree(id, path, read.stat, hash)
      log.info(`${path}: new attachment, ${data.length} bytes`)
      if (!known) this.created(id, path, !changed)
      return
    }
    if (entry.deletedAt) {
      this.index.revive(fileId, path, hash, data.length)
      this.agree(fileId, path, read.stat, hash)
      log.info(`${path}: deleted elsewhere but changed here, kept`)
      new Notice(`${nameOf(path)} was deleted on another device but changed here, so it was kept.`, 10_000)
      return
    }
    if (entry.hash === hash) {
      this.agree(fileId, path, read.stat, hash)
      return
    }
    if (base !== null && entry.hash === base) {
      const written = this.staleSave(fileId, file)
      const from = written ? this.shownBy(written, read) : (known?.over ?? base)
      // Made from the other device's version after all, as a canvas's cards tell (1.1.12), it is an edit like any other.
      if (from !== base) {
        await this.settleStale(fileId, file, read, entry, from)
        return
      }
      this.written.delete(fileId)
      this.index.setContent(fileId, entry.hash, hash, data.length, read.stat.mtime)
      this.agree(fileId, path, read.stat, hash)
      log.debug(`${path}: changed here, ${data.length} bytes`)
      return
    }
    await this.conflict(fileId, file, read, entry)
  }

  private async reviveLocal(fileId: string, file: TFile, read: Read): Promise<void> {
    await this.upload(read.data, read.hash)
    if (this.stopped || !this.exists(file)) return
    this.index.revive(fileId, file.path, read.hash, read.data.length)
    this.agree(fileId, file.path, read.stat, read.hash)
    log.info(`${file.path}: deleted elsewhere but changed here, kept`)
    new Notice(`${file.name} was deleted on another device but changed here, so it was kept.`, 10_000)
  }

  /** A file new in this vault, made on this device - by the user, or as the second of two versions kept. */
  private created(fileId: string, path: string, found = false): void {
    for (const listener of this.fileListeners) listener(found ? { kind: 'created', fileId, path, found } : { kind: 'created', fileId, path })
  }

  private freeConflictPath(path: string, when: Date): string {
    let candidate = conflictName(path, when, 1)
    for (let n = 2; vaultHolds(this.app.vault, candidate) || this.index.pathTaken(candidate); n += 1) {
      candidate = conflictName(path, when, n)
    }
    return candidate
  }

  /**
   * Writes another device's version into a file, remembering when, and of a canvas what it held and holds now - see
   * `staleSave`. `was`: what the file held; `from`: what the version was made from, which the index may no longer say by
   * the time the file is written.
   */
  private async overwrite(fileId: string, file: TFile, data: Bytes, hash: string, was: Read | null, from: string[]): Promise<void> {
    this.overwriting.add(file.path)
    try {
      await this.app.vault.modifyBinary(file, buffer(data))
    } finally {
      this.overwriting.delete(file.path)
    }
    const now = Date.now()
    const canvas = isCanvasPath(file.path)
    const before = this.written.get(fileId)
    const lately = before !== undefined && (before.saved || now - before.at < STALE_SAVE_MS)
    const written: Written = { at: now, versions: [], saved: false, putBack: lately && before.putBack }
    if (was && canvas) {
      // Whatever the view may still show: it can lag by more than one version.
      const recent = (before?.versions ?? []).filter((version) => (before?.saved || now - (version.until ?? now) < STALE_SAVE_MS) && version.hash !== was.hash)
      written.versions = [...recent, { hash: was.hash, data: was.data, until: now }, { hash, data, until: null }]
    }
    // Opened only later, a view shows what the file holds then: what it saves is an edit of that.
    if (canvas && !this.isOpen(file)) this.written.delete(fileId)
    else this.written.set(fileId, written)
    this.agree(fileId, file.path, { mtime: file.stat.mtime, size: data.length }, hash, from)
  }

  /**
   * Both sides changed the file - or there is no base to tell. This device's
   * version becomes a file of its own next to it; the path takes the index's.
   * The other version is fetched first: if that fails nothing has changed,
   * and trying again later does not leave a second copy behind. And the
   * file must still hold what was read - a save while this downloaded is
   * newer than the copy would be, and overwriting it lost it.
   */
  private async conflict(fileId: string, file: TFile, read: Read, entry: AttachmentEntry): Promise<void> {
    const theirs = await this.download(entry.hash)
    if (!(await this.stillHolds(file, read))) {
      this.settle(file)
      return
    }
    const known = this.state.attachment(fileId)
    const written = this.staleSave(fileId, file)
    const from = (written ? this.shownBy(written, read) : known?.over) ?? known?.hash
    if (from !== undefined && (await this.mergeCanvasInto(fileId, file, read, entry, theirs, from))) return
    const copyPath = this.freeConflictPath(file.path, new Date())
    const copy = await this.app.vault.createBinary(copyPath, buffer(read.data))
    const copyId = await this.index.add(copyPath, read.hash, read.data.length)
    this.agree(copyId, copyPath, { mtime: copy.stat.mtime, size: read.data.length }, read.hash)
    // Never agreed on: a file of this vault's own that lay where one of a shared folder is, asked about before anyone there
    // gets it (audit 22, M2).
    this.created(copyId, copyPath, known === undefined)
    // Saved in the moment the copy took: that save is a change of its own,
    // and gets a copy of its own rather than being overwritten.
    if (!(await this.stillHolds(file, read))) {
      this.settle(file)
      return
    }
    await this.overwrite(fileId, file, theirs, entry.hash, read, madeFrom(entry))
    log.error(`${file.path}: two versions kept - changed here and elsewhere; this device's version is ${copyPath}`)
    new Notice(`${file.name} was changed here and on another device. Both are kept: this device's version is ${nameOf(copyPath)}.`, 12_000)
  }

  /**
   * A canvas changed here and elsewhere, merged card by card (`mergeCanvas`, the user's rules) against the last version
   * both were made from (`AttachmentIndex.mergeBases`): the merge takes the file and the index, and both versions it was
   * made from stay in the file's version history. `from`: the version this device's was made from. False when there is
   * nothing to merge by - no such version can be had, or a side is no canvas -: both are kept as two files then, as
   * every other file is.
   */
  private async mergeCanvasInto(fileId: string, file: TFile, read: Read, entry: AttachmentEntry, theirs: Bytes, from: string): Promise<boolean> {
    if (!isCanvasPath(file.path)) return false
    const known = this.state.attachment(fileId)
    const before = known?.hash === from ? (known.from ?? []) : []
    const base = await this.canvasBase(file.path, this.index.mergeBases(fileId, from, before))
    if (base === null) {
      log.warn(`${file.path}: changed here and elsewhere, and no version both were made from can be read - both are kept`)
      return false
    }
    const [here, there] = [utf8(read.data), utf8(theirs)]
    const [mineAt, theirsAt] = [read.stat.mtime, savedTime(entry)]
    const result = here !== null && there !== null ? mergeCanvas(base, here, there, { mineAt, theirsAt }) : null
    if (!result || here === null || there === null) {
      log.warn(`${file.path}: changed here and elsewhere, and one of them is no canvas this can merge - both are kept`)
      return false
    }
    // Nothing the merge added to one of the two: that one as it is. Written anew, an open canvas would be read again
    // for nothing, and two devices merging the same would go on replacing each other's order of the cards.
    const data = sameCanvas(result.text, there) ? theirs : sameCanvas(result.text, here) ? read.data : new TextEncoder().encode(result.text)
    const hash = await contentHash(data)
    // The index names only what the server holds (invariant 23).
    await this.upload(data, hash)
    // Changed again here or there while this merged: decided anew, from what is there then.
    if (this.index.entry(fileId)?.hash !== entry.hash || !(await this.stillHolds(file, read))) {
      this.settle(file)
      return true
    }
    const parents = hash === entry.hash ? madeFrom(entry) : [entry.hash, ...(hash === read.hash ? [] : [read.hash])]
    if (hash === read.hash) {
      this.agree(fileId, file.path, read.stat, hash, parents)
      this.written.delete(fileId)
    } else await this.overwrite(fileId, file, data, hash, read, parents)
    const mineFrom = from === read.hash ? before : [from]
    const over = { hash: read.hash, size: read.data.length, since: read.stat.mtime, from: mineFrom }
    // Another version came in while the merge was written into the file: the index keeps that one, and the merge, which
    // the file holds, is merged with it next. Named as replaced by a merge that never had it, a card drawn on the other
    // device in that moment was gone on both (audit 12, H1).
    if (!this.index.setMerged(fileId, entry.hash, hash, data.length, Math.max(mineAt, theirsAt), over)) {
      if (read.hash !== hash) this.index.recordLost(fileId, read.hash, read.data.length, read.stat.mtime, mineFrom)
      log.info(`${file.path}: changed again elsewhere while two versions were merged - merged once more`)
      this.settle(file)
      return true
    }
    if (result.conflicts > 0) {
      log.error(`${file.path}: changed here and elsewhere, merged; ${result.conflicts} card(s) changed in the same lines on both keep both versions of those lines`)
      new Notice(
        `${file.name} was changed here and on another device, and the changes are merged. ${result.conflicts === 1 ? 'One card' : `${result.conflicts} cards`} changed in the same place on both keep both versions of their text, one under the other.`,
        12_000
      )
    } else log.info(`${file.path}: changed here and elsewhere, merged card by card`)
    return true
  }

  /** The first of these versions the server still has, as text. One it cannot be asked for now is no reason to take an older one. */
  private async canvasBase(path: string, versions: string[]): Promise<string | null> {
    for (const hash of versions) {
      try {
        const text = utf8(await this.download(hash))
        if (text !== null) return text
      } catch (error) {
        if (error instanceof ApiError) throw error
        log.info(`${path}: a version both were made from cannot be had (${error instanceof Error ? error.message : String(error)})`)
      }
    }
    return null
  }

  /**
   * A view showing the file saved what it held, just after another device's
   * version was written into it - that version would be gone without anyone
   * having seen it.
   */
  private staleSave(fileId: string, file: TFile): Written | null {
    const written = this.written.get(fileId)
    return written && (written.saved || (Date.now() - written.at < STALE_SAVE_MS && this.isOpen(file))) ? written : null
  }

  /** The version of a canvas an open view was made from when it saved what was read (`canvasShown`); undefined for any other file. */
  private shownBy(written: Written, read: Read): string | undefined {
    const texts = written.versions.map((version) => utf8(version.data) ?? '')
    const saved = utf8(read.data)
    return texts.length === 0 || saved === null ? undefined : written.versions[canvasShown(texts, saved)]?.hash
  }

  /**
   * What an open view saved over another device's version, written into the file moments before (`staleSave`): a canvas
   * is merged with the version it was saved over (1.1.12), `from` being what the view was made from; any other file is
   * kept twice. So is a canvas whose view puts back exactly what it held a second time: merged again and again, the two
   * would go on for ever.
   */
  private async settleStale(fileId: string, file: TFile, read: Read, entry: AttachmentEntry, from: string | undefined): Promise<void> {
    const same = from === read.hash
    const written = this.written.get(fileId)
    if (from !== undefined && !(same && written?.putBack)) {
      const theirs = await this.download(entry.hash)
      if (!(await this.stillHolds(file, read))) {
        this.settle(file)
        return
      }
      if (written) written.putBack = same
      if (await this.mergeCanvasInto(fileId, file, read, entry, theirs, from)) return
    }
    await this.keepTheirsAside(fileId, file, read, entry)
  }

  /**
   * Keeps the other device's version next to the file, and this device's at
   * the path - not the other way round: writing into the open view again
   * would only make it save once more.
   */
  private async keepTheirsAside(fileId: string, file: TFile, read: Read, entry: AttachmentEntry): Promise<void> {
    const theirs = await this.download(entry.hash)
    if (!(await this.stillHolds(file, read)) || this.index.entry(fileId)?.hash !== entry.hash) {
      this.settle(file)
      return
    }
    const copyPath = this.freeConflictPath(file.path, new Date())
    const copy = await this.app.vault.createBinary(copyPath, buffer(theirs))
    const copyId = await this.index.add(copyPath, entry.hash, theirs.length)
    this.agree(copyId, copyPath, { mtime: copy.stat.mtime, size: theirs.length }, entry.hash)
    this.created(copyId, copyPath)
    this.written.delete(fileId)
    // Yet another version came in while the copy was written: decided anew, against that one.
    if (!this.index.setContent(fileId, entry.hash, read.hash, read.data.length, read.stat.mtime)) {
      this.settle(file)
      return
    }
    this.agree(fileId, file.path, read.stat, read.hash)
    log.error(`${file.path}: two versions kept - saved by its open view over another device's version, which is ${copyPath}`)
    new Notice(
      `${file.name} was saved here just as another device's version arrived. Both are kept: the other version is ${nameOf(copyPath)}.`,
      12_000
    )
  }

  /**
   * The index's version into the file, taken as agreed: the person chose the server's state over
   * this vault's (`Joining`). Its backup is the copy of the whole vault made first - not the
   * server, as for every other overwrite (invariant 23). False when it could not be had; the
   * file is then kept twice, as ever.
   */
  async takeServerVersion(path: string): Promise<boolean> {
    const fileId = this.index.idForPath(path)
    const entry = fileId ? this.index.entry(fileId) : undefined
    const file = this.app.vault.getAbstractFileByPath(path)
    if (!fileId || !entry || entry.deletedAt || !(file instanceof TFile)) return false
    try {
      return await this.guarded(fileId, entry.size, async () => {
        if (this.stopped || !this.exists(file)) return false
        await this.overwrite(fileId, file, await this.download(entry.hash), entry.hash, null, madeFrom(entry))
        log.info(`${path}: took the server's version, ${entry.size} bytes`)
        return true
      })
    } catch (error) {
      log.warn(`${path}: the server's version could not be fetched`, error)
      return false
    }
  }

  /**
   * This vault's version over the server's (joining, "Overwrite the server", 0.9.33): the server's
   * taken for the version this device last agreed on, so the scan finds the file changed here and
   * sends it as a new version naming the server's as the one it replaced - which stays among the
   * versions (invariant 24).
   */
  serverAsBase(path: string): boolean {
    const fileId = this.index.idForPath(path)
    const entry = fileId ? this.index.entry(fileId) : undefined
    if (!fileId || !entry || entry.deletedAt) return false
    // Not as agreed in time or size: the scan reads it.
    this.state.setAttachment(fileId, { path, mtime: 0, size: -1, hash: entry.hash })
    log.info(`${path}: this vault's version goes over the server's`)
    return true
  }

  /** The index's version into a file that still has the base's content. */
  private async replace(fileId: string, file: TFile, entry: AttachmentEntry, read: Read): Promise<void> {
    if (!(await this.blobs.keep(read.hash))) await this.upload(read.data, read.hash)
    const data = await this.download(entry.hash)
    // Changed while this was downloading: that change gets its own turn.
    if (!(await this.stillHolds(file, read))) {
      this.settle(file)
      return
    }
    await this.overwrite(fileId, file, data, entry.hash, read, madeFrom(entry))
    log.info(`${file.path}: changed on another device, ${data.length} bytes`)
  }

  /** `lay`: where the file lay here, when `oldPath` is where the index had it; `unseen`: answered about later (`takeMove`). */
  async onRename(file: TFile, oldPath: string, lay = oldPath, unseen = false): Promise<void> {
    if (this.stopped) return
    if (!this.ready) {
      this.early.push(() => this.onRename(file, oldPath, lay, unseen))
      return
    }
    if (file.extension === 'md') {
      // An attachment renamed into a note is no longer an attachment.
      if (this.index.idForPath(oldPath)) await this.onDelete(oldPath)
      return
    }
    // Deleted a moment ago, the file that lay there is not the one moved there now.
    const leaving = this.leavingAt(file.path) ?? this.leavingAt(oldPath)
    if (leaving) {
      await leaving
      await this.onRename(file, oldPath, lay, unseen)
      return
    }
    // Moved out of another's way by `followRenames`, which keeps the state itself.
    if (this.aside.has(file.path)) return
    // Out of the way of another file, under a name of its own here (`makeWay`): nobody's rename.
    if (this.oldNames.idAt(file.path)) return
    // Too large under its old name, it is read again under the new one.
    this.tooLarge.delete(oldPath)
    this.madeHere.delete(oldPath)
    // The new path first, for the reason notes look it up first: a rename this
    // device applied for another one arrives here too.
    // And the old one by whose file lay there: a picture under a name of its own here, taken for a new one, came into a
    // shared folder a second time when the folder moved (audit 13, L1).
    const fileId = this.movedTo(file.path, oldPath)
    if (!fileId || this.indexedPath(fileId) === undefined) {
      if (fileId) this.letGo(fileId, oldPath)
      this.settle(file)
      return
    }
    const from = this.indexedPath(fileId) ?? oldPath
    const to = this.nameAt(fileId, file.path)
    const renamed = this.index.rename(fileId, to)
    this.oldNames.drop(fileId)
    const known = this.state.attachment(fileId)
    if (known) this.state.setAttachment(fileId, { ...known, path: file.path })
    if (renamed) for (const listener of this.fileListeners) listener({ kind: 'renamed', fileId, from, lay, to, ...(unseen ? { unseen } : {}) })
    if (to !== file.path) void this.applyRemoteChanges()
    // Out of an excluded folder it syncs, with what was written there.
    else if (this.isExcluded(oldPath)) this.settle(file)
  }

  async onDelete(path: string): Promise<void> {
    if (this.stopped) return
    if (!this.ready) {
      this.early.push(() => this.onDelete(path))
      return
    }
    const timer = this.settling.get(path)
    if (timer !== undefined) window.clearTimeout(timer)
    this.settling.delete(path)
    this.tooLarge.delete(path)
    this.madeHere.delete(path)
    // This device carrying out a delete made elsewhere. Brought back on another
    // device meanwhile, the entry at this path is live again - and taking this
    // event for a delete made here deleted it once more, for everyone in its
    // shared folder.
    if (this.trashing.delete(path)) return
    // Another delete from there is still on its way into the index: this file came to lie there after it (`DocStore.onDelete`).
    for (let leaving = this.leavingAt(path); leaving; leaving = this.leavingAt(path)) await leaving
    if (this.stopped) return
    const fileId = this.lyingAt(path)
    if (!fileId) return
    const indexed = this.indexedPath(fileId)
    if (indexed === undefined) this.letGo(fileId, path)
    else if (this.isExcluded(path) || this.isExcluded(indexed)) {
      // This device's alone, and so is its delete, as a note's.
      log.info(`${path}: deleted here, in an excluded folder; the other devices keep theirs`)
      this.forget(fileId)
    } else await this.remove(fileId, path)
  }

  /** A file deleted on another device, gone from its place by hand here: that delete is carried out. */
  private letGo(fileId: string, path: string): void {
    log.info(`${path}: deleted on another device, and out of its place here by hand`)
    this.forget(fileId)
    // The one that has its name by now can come here.
    void this.applyRemoteChanges()
  }

  /** `path`: where the file lay; `unseen`: no event told, the person answered about it later (`deleteUnseen`). */
  private async remove(fileId: string, path: string, unseen = false): Promise<void> {
    const entry = this.index.entry(fileId)
    const key = pathKey(path)
    const leaving = this.withLock(fileId, async () => {
      this.index.markDeleted(fileId)
      this.state.seenDeleted(fileId)
      this.forget(fileId)
    })
    const gone = leaving.catch(() => undefined)
    this.leavingPaths.set(key, gone)
    try {
      await leaving
    } finally {
      if (this.leavingPaths.get(key) === gone) this.leavingPaths.delete(key)
    }
    log.info(`${path}: attachment deleted here`)
    if (entry) for (const listener of this.localListeners) listener({ kind: 'deleted', entry })
    for (const listener of this.fileListeners) listener({ kind: 'deleted', fileId, path, ...(unseen ? { unseen } : {}) })
  }

  /** Obsidian may report only the folder; whatever lay in it is deleted too. */
  async onDeleteFolder(path: string): Promise<void> {
    if (this.stopped) return
    if (!this.ready) {
      this.early.push(() => this.onDeleteFolder(path))
      return
    }
    const prefix = `${path}/`
    for (const { fileId } of this.index.live()) {
      const at = this.pathOf(fileId)
      if (at?.startsWith(prefix) && !this.app.vault.getAbstractFileByPath(at)) await this.onDelete(at)
    }
  }

  // --- other devices -----------------------------------------------------------------

  /** What other devices changed in the index. One pass at a time. */
  applyRemoteChanges(): Promise<void> {
    this.applying = this.applying.then(async () => {
      if (!this.isReady) return
      try {
        await this.resolveDuplicates()
        await this.applyDeletes()
        await this.follow()
        await this.pullMissing()
      } catch (error) {
        log.error('applying attachment changes failed', error)
      }
    })
    return this.applying
  }

  /**
   * Two ids that ended up at one path, from a rename racing between devices.
   * The sorted-first keeps it; another with the same content goes, one with
   * other content moves next to it - so no device has to pick a winner.
   */
  private async resolveDuplicates(): Promise<void> {
    for (const { path, fileIds } of this.index.duplicatePaths()) {
      const [winnerId, ...losers] = fileIds as [string, ...string[]]
      const winner = this.index.entry(winnerId)
      for (const loserId of losers) {
        const loser = this.index.entry(loserId)
        if (!winner || !loser) continue
        if (loser.hash === winner.hash) {
          this.index.markDeleted(loserId)
          continue
        }
        let target = conflictName(path, new Date(loser.updatedAt), 1)
        for (let n = 2; this.index.idForPath(target) || this.app.vault.getAbstractFileByPath(target); n += 1) {
          target = conflictName(path, new Date(loser.updatedAt), n)
        }
        this.index.rename(loserId, target)
        log.info(`${path}: two files claimed it; one moved to ${target}`)
      }
    }
  }

  private async applyDeletes(): Promise<void> {
    this.stuck.revived((id) => this.indexedPath(id) !== undefined)
    for (const { fileId } of this.index.deleted()) {
      if (this.stopped) return
      // Its retention counts from here at the latest (L1).
      this.state.seenDeleted(fileId)
      const known = this.state.attachment(fileId)
      if (!known || this.stuck.waits(fileId)) continue
      if (this.displaced.has(fileId)) {
        this.releaseMoves([fileId], [])
        this.forget(fileId)
        continue
      }
      await this.guarded(fileId, known.size, () => this.applyDelete(fileId)).catch((error: unknown) => this.failed(error))
    }
  }

  /**
   * Deleted elsewhere. Only a file that still has the content this device
   * agreed on goes - and only if whoever deleted it had seen that content -
   * and only once the server holds it. Anything else is kept, for every
   * device.
   */
  private async applyDelete(fileId: string): Promise<void> {
    const known = this.state.attachment(fileId)
    const entry = this.index.entry(fileId)
    if (!known || !entry?.deletedAt) return
    const file = this.app.vault.getAbstractFileByPath(known.path)
    // Of whichever file this device last had there, as for a note.
    if (this.state.attachmentAt(known.path) !== fileId || !(file instanceof TFile)) {
      this.forget(fileId)
      return
    }
    // The same content under another id at the same path: nothing to delete.
    const claimant = this.index.idForPath(known.path)
    if (claimant && claimant !== fileId && this.index.entry(claimant)?.hash === known.hash && !this.state.attachment(claimant)) {
      this.state.setAttachment(claimant, known)
      this.forget(fileId)
      return
    }
    const read = await this.read(file)
    if (!read) {
      this.readAgain(file)
      return
    }
    const seen = read.hash === entry.hash || this.index.replaced(fileId, read.hash)
    if (this.keptApart(fileId, file, read.hash)) {
      log.info(`${file.path}: deleted elsewhere but changed here, in an excluded folder; kept as this device's alone`)
      new Notice(`${file.name} was deleted on another device but changed here, so it was kept.`, 10_000)
      this.forget(fileId)
      return
    }
    if (read.hash !== known.hash || !seen) {
      // Revived with this device's content.
      await this.reviveLocal(fileId, file, read)
      return
    }
    if (!(await this.blobs.keep(read.hash))) await this.upload(read.data, read.hash)
    if (!(await this.stillHolds(file, read))) {
      this.settle(file)
      return
    }
    // Brought back while this made sure of the content - from the trash, on
    // another device: the delete no longer stands.
    if (!this.index.entry(fileId)?.deletedAt) {
      this.settle(file)
      return
    }
    const path = file.path
    this.trashing.add(path)
    try {
      await this.app.fileManager.trashFile(file)
    } catch (error) {
      if (this.exists(file)) {
        // Known as the deleted one's until it went, as a note is (`StuckDeletes`).
        this.trashing.delete(path)
        log[this.stuck.has(fileId) ? 'debug' : 'error'](`${path}: deleted on another device, and moving it to the trash here failed; tried again`, error)
        this.stuck.failed(fileId, path)
        return
      }
    }
    // Obsidian reports the delete while trashing it, or a moment after.
    window.setTimeout(() => this.trashing.delete(path), TRASH_EVENT_MS)
    this.forget(fileId)
    log.info(`${path}: attachment deleted on another device, moved to the trash here`)
    // Made there in the meantime, and taken for the deleted one's until now.
    const next = this.app.vault.getAbstractFileByPath(path)
    if (next instanceof TFile && next !== file) this.settle(next)
  }

  /** Renames and new content for files this device has. */
  private async follow(): Promise<void> {
    await this.followRenames()
    const changed = this.index.live().filter(({ fileId, entry }) => {
      const known = this.state.attachment(fileId)
      return known && !this.displaced.has(fileId) && (known.path !== entry.path || known.hash !== entry.hash || this.outside.has(fileId))
    })
    await this.pool(changed, ({ fileId, entry }) =>
      this.guarded(fileId, Math.max(entry.size, this.state.attachment(fileId)?.size ?? 0), () => this.followOne(fileId))
    )
  }

  /**
   * Renames other devices made, before anything else, in rounds as notes do:
   * followed singly, two files that swapped names stayed where they were
   * (`renameInRounds`).
   */
  private async followRenames(): Promise<void> {
    do {
      const pending = this.index.live().flatMap(({ fileId, entry }) => {
        const known = this.state.attachment(fileId)
        // Into an excluded folder too, as a note is: left behind, it was deleted or renamed here as the one archived there,
        // which went to the trash on the other device (audit 20, M3).
        const follows = known && known.path !== entry.path && !this.oldNames.waits(fileId) && !this.displaced.has(fileId) && !this.heldMoves.has(fileId)
        return follows ? [{ id: fileId, at: known.path, to: entry.path }] : []
      })
      await this.archiveBeside(pending)
      for (const item of pending) await this.freePlace(item)
      await renameInRounds(pending, {
        taken: (path) => Boolean(this.app.vault.getAbstractFileByPath(path)),
        claimed: (path) => Boolean(this.idAt(path)),
        move: (fileId, to, aside) =>
          this.withLock(fileId, () => this.renameTo(fileId, to, aside)).catch((error: unknown) => {
            this.failed(error)
            return false
          }),
        stopped: () => this.stopped
      })
    } while (await this.makeWay())
  }

  /**
   * A file nobody knew, where another is to come, makes way as a note does (`DocStore.freePlace`), and is a file of its own
   * there - or goes to the trash where it is the same, whose content the server holds.
   */
  private async freePlace(item: PendingRename): Promise<void> {
    const { to } = item
    const there = this.app.vault.getAbstractFileByPath(to)
    if (!(there instanceof TFile) || this.state.attachmentAt(to) !== undefined || !this.liesElsewhere(item.id, to)) return
    if (this.heldMovePaths.has(pathKey(to)) || this.aside.has(to)) return
    const same = there.stat.size > 0 && !this.isOpen(there) ? await this.read(there) : null
    if (this.stopped || !this.exists(there) || there.path !== to) return
    if (same && same.hash === this.index.entry(item.id)?.hash) {
      this.trashing.add(to)
      try {
        await this.app.fileManager.trashFile(there)
        log.info(`${to}: the same as the file that comes here from ${item.at}; moved to the trash for it`)
      } catch (error) {
        log.error(`${to}: moving it out of the same file's place failed; tried again with the next change`, error)
        if (this.exists(there)) this.trashing.delete(to)
      }
      window.setTimeout(() => this.trashing.delete(to), TRASH_EVENT_MS)
      return
    }
    let target = besides(to, 'own copy', 1)
    for (let n = 2; vaultHolds(this.app.vault, target) || this.index.pathTaken(target); n += 1) target = besides(to, 'own copy', n)
    // Before the rename: its event would find the file that is to come there.
    this.aside.add(target)
    try {
      await this.app.vault.rename(there, target)
    } catch (error) {
      this.aside.delete(target)
      log.error(`${to}: moving it out of another file's place failed`, error)
      return
    }
    log.warn(`${to}: a file of this vault lay where another one is to come; kept as ${target}`)
    new Notice(`A file of yours lay where another one, moved on another device, comes to lie: yours is now "${target}".`, 15_000)
    window.setTimeout(() => {
      this.aside.delete(target)
      void this.syncLocal(there).catch((error: unknown) => this.failed(error))
    }, TRASH_EVENT_MS)
  }

  /** Files moved into an excluded folder elsewhere where this device has something of its own at that name (`DocStore.archiveBeside`). */
  private async archiveBeside(pending: PendingRename[]): Promise<void> {
    for (const item of pending.slice()) {
      const there = this.isExcluded(item.to) ? vaultFind(this.app.vault, item.to, item.at) : null
      if (!there || pending.some(({ at }) => at === there.path)) continue
      pending.splice(pending.indexOf(item), 1)
      await this.withLock(item.id, async () => {
        const file = this.app.vault.getAbstractFileByPath(item.at)
        if (this.stopped || this.state.attachment(item.id)?.path !== item.at || !(file instanceof TFile) || this.indexedPath(item.id) !== item.to) return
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

  /** A file under an old name here goes to a free one once the index gives that name to another (`DocStore.makeWay`). */
  private async makeWay(): Promise<boolean> {
    let moved = false
    for (const { id, at } of this.oldNames.inTheWay((path) => this.index.idForPath(path))) {
      if (this.stopped) return false
      moved =
        (await this.withLock(id, async () => {
          const known = this.state.attachment(id)
          const file = this.app.vault.getAbstractFileByPath(at)
          if (!known || !(file instanceof TFile) || this.oldNames.placeOf(id) !== at) return false
          const free = this.freeBeside(at)
          // Before the rename, whose event must find it.
          this.oldNames.moved(id, free)
          this.state.setAttachment(id, { ...known, path: free })
          try {
            await this.app.vault.rename(file, free)
          } catch (error) {
            this.oldNames.moved(id, at)
            this.state.setAttachment(id, known)
            log.error(`${at}: moving it out of another file's way failed`, error)
            return false
          }
          log.info(`${at}: another file has this name now; the one here lies at ${free}`)
          return true
        })) || moved
    }
    return moved
  }

  /** Moves a file where the index has it - or, `aside`, out of another's way for a moment. */
  private async renameTo(fileId: string, target: string, aside = false): Promise<boolean> {
    if (!aside) await this.folderCase?.follow(parentOf(target))
    const known = this.state.attachment(fileId)
    // Along with its folder.
    if (!aside && known?.path === target && this.app.vault.getAbstractFileByPath(target) instanceof TFile) return true
    const file = known ? this.app.vault.getAbstractFileByPath(known.path) : null
    if (!known || !(file instanceof TFile) || this.app.vault.getAbstractFileByPath(target)) return false
    if (!aside && this.index.entry(fileId)?.path !== target) return false
    try {
      await this.ensureFolder(parentOf(target))
      // Before the rename: its event must find the name taken already.
      if (aside) this.aside.add(target)
      else this.aside.delete(known.path)
      // Not `fileManager.renameFile`: links travel inside the notes (invariant 22).
      await this.app.vault.rename(file, target)
    } catch (error) {
      if (aside) {
        this.aside.delete(target)
        throw error
      }
      const first = this.oldNames.placeOf(fileId) === undefined
      this.oldNames.failed(fileId, known.path, target)
      log[first ? 'error' : 'debug'](`renaming ${known.path} to ${target} failed; it keeps its name here`, error)
      return false
    }
    this.oldNames.drop(fileId)
    this.state.setAttachment(fileId, { ...known, path: target })
    if (this.isExcluded(target) && !this.isExcluded(known.path) && (file.stat.mtime !== known.mtime || file.stat.size !== known.size)) this.outside.set(fileId, asLeft(file))
    log.info(aside ? `${known.path}: out of the way at ${target}, two files swap names` : `${known.path}: renamed on another device to ${target}`)
    return true
  }

  private async followOne(fileId: string): Promise<void> {
    const entry = this.index.entry(fileId)
    const known = this.state.attachment(fileId)
    if (!entry || entry.deletedAt || !known || this.stopped) return
    // Asked about: moved or deleted while Mycel was not running (`Moves`), and what lies there now is another one.
    if (this.heldMoves.has(fileId)) return
    let file = this.app.vault.getAbstractFileByPath(known.path)
    if (!(file instanceof TFile)) {
      // Gone here without this device noticing - deleted while Obsidian was
      // closed. Like a note, it is fetched again rather than deleted everywhere.
      this.state.forgetAttachment(fileId)
      if (!this.isExcluded(entry.path)) await this.pull(fileId, true, known.path)
      return
    }
    if (known.path !== entry.path && !this.oldNames.waits(fileId)) {
      if (this.app.vault.getAbstractFileByPath(entry.path)) log.warn(`${known.path}: renamed elsewhere to ${entry.path}, which is taken here`)
      else await this.renameTo(fileId, entry.path)
      file = this.app.vault.getAbstractFileByPath(this.state.attachment(fileId)?.path ?? '')
    }
    if (!(file instanceof TFile) || (entry.hash === known.hash && !this.outside.has(fileId))) return
    await this.takeIn(fileId, file, file.path)
    // Not before: with no network it is sent later.
    this.outside.delete(fileId)
  }

  /** Whether a file of this size stays on this device: larger than the server takes. */
  staysLocal(size: number): boolean {
    if (this.fileLimit === null) throw new Error("the server's file limit is not known yet")
    return size > this.fileLimit
  }

  /**
   * The files that stay on this device because the server takes none so large, the largest first - for the settings:
   * otherwise only the log and the file's cloud told which they are. Only this device knows its own.
   */
  keptHere(): Array<{ path: string; size: number }> {
    const limit = this.fileLimit
    if (limit === null) return []
    const kept: Array<{ path: string; size: number }> = []
    for (const path of [...this.tooLarge]) {
      const file = this.app.vault.getAbstractFileByPath(path)
      // Gone, excluded or small enough since - the server's limit raised -: the next scan takes it in.
      if (!(file instanceof TFile) || !this.tracks(file) || file.stat.size <= limit) {
        this.tooLarge.delete(path)
        continue
      }
      kept.push({ path, size: file.stat.size })
    }
    return kept.sort((a, b) => b.size - a.size || a.path.localeCompare(b.path))
  }

  // --- moves nobody saw (`Moves`, docs/MOVES.md) ------------------------------------

  /** Resolves once the store started: a move is carried out only then. */
  whenStarted(): Promise<void> {
    return this.started
  }

  /** `displaced`: of `fileIds`, those with another file at their place. */
  holdMoves(fileIds: string[], paths: string[], displaced: string[] = []): void {
    for (const fileId of fileIds) this.heldMoves.add(fileId)
    for (const path of paths) this.heldMovePaths.add(pathKey(path))
    for (const fileId of displaced) this.displaced.add(fileId)
    this.state.setDisplaced(displaced, true)
  }

  /** As a note's (`DocStore.isHeldPath`). */
  isHeldPath(path: string): boolean {
    return this.heldMovePaths.has(pathKey(path))
  }

  setFolderCase(folderCase: FolderCase): void {
    this.folderCase = folderCase
  }

  /** As a note's (`DocStore.recased`). */
  recased(fileId: string, change: { from: string; lay: string; to: string; told: boolean }): void {
    const known = this.state.attachment(fileId)
    if (known) this.state.setAttachment(fileId, { ...known, path: change.to })
    if (!change.told) return
    const { from, lay, to } = change
    this.early.push(async () => {
      for (const listener of this.fileListeners) listener({ kind: 'renamed', fileId, from, lay, to, unseen: true })
    })
  }

  /** As a note's (`DocStore.isDisplaced`, `wasDisplaced`, `liveAt`, `asLast`). */
  isDisplaced(fileId: string): boolean {
    return this.displaced.has(fileId)
  }

  wasDisplaced(fileId: string): boolean {
    return this.state.isDisplaced(fileId)
  }

  liveAt(path: string): string | undefined {
    const fileId = this.lyingAt(path)
    return fileId !== undefined && this.indexedPath(fileId) !== undefined ? fileId : undefined
  }

  async asLast(fileId: string, file: TFile): Promise<AsLast> {
    const known = this.state.attachment(fileId)
    if (!known || known.size !== file.stat.size) return 'other'
    if ((await contentHash(new Uint8Array(await this.app.vault.readBinary(file)))) !== known.hash) return 'other'
    return known.size === 0 || this.index.live().some(({ fileId: other, entry }) => other !== fileId && entry.hash === known.hash) ? 'alike' : 'itself'
  }

  /** As a note's (`DocStore.isMissing`). */
  isMissing(fileId: string): boolean {
    return this.heldMoves.has(fileId)
  }

  releaseMoves(fileIds: string[], paths: string[]): void {
    for (const fileId of fileIds) {
      this.heldMoves.delete(fileId)
      this.displaced.delete(fileId)
    }
    this.state.setDisplaced(fileIds, false)
    for (const path of paths) this.heldMovePaths.delete(pathKey(path))
  }

  holdFolder(folderId: string): void {
    this.heldFolders.add(folderId)
  }

  releaseFolder(folderId: string): void {
    this.heldFolders.delete(folderId)
  }

  /** A file of a shared folder found where the person said the folder went, as a note is (`DocStore.foundAt`). */
  async foundAt(fileId: string, file: TFile): Promise<boolean> {
    const entry = this.index.entry(fileId)
    if (!this.isReady || !entry || entry.deletedAt || !this.exists(file)) return false
    await this.withLock(fileId, async () => {
      const known = this.state.attachment(fileId)
      if (known) this.state.setAttachment(fileId, { ...known, path: file.path })
    })
    this.releaseMoves([fileId], [file.path])
    if (file.path !== entry.path && !this.app.vault.getAbstractFileByPath(entry.path)) await this.withLock(fileId, async () => this.renameTo(fileId, entry.path))
    if (this.idAt(file.path) === fileId) await this.syncLocal(file, true)
    return true
  }

  /** A file's content as the server has it, for a picture shown beside the one here. */
  async serverBytes(fileId: string): Promise<Uint8Array | null> {
    const entry = this.index.entry(fileId)
    return entry && !entry.deletedAt ? this.download(entry.hash) : null
  }

  /**
   * A move Obsidian never reported, confirmed by the person: `here` carries out the rename event that never came,
   * `server` moves the file back to where the index has it. Then the file is taken in against its base (invariant 24):
   * changed here and elsewhere, both are kept. False when the entry or the place is no longer as asked.
   */
  async takeMove(fileId: string, file: TFile, keep: 'here' | 'server'): Promise<boolean> {
    const entry = this.index.entry(fileId)
    if (!this.isReady || !entry || entry.deletedAt || !this.exists(file)) return false
    const at = file.path
    const from = entry.path
    const lay = this.state.attachment(fileId)?.path ?? from
    const displaced = this.displaced.has(fileId)
    if (displaced && at === from && at === lay) {
      this.releaseMoves([fileId], [at])
      await this.syncLocal(file, true)
      return true
    }
    if (vaultHolds(this.app.vault, from) && !(displaced && keep === 'here')) return false
    if (keep === 'here' && this.index.pathTaken(at)) return false
    this.releaseMoves([fileId], [at])
    if (keep === 'here') {
      await this.onRename(file, from, lay, true)
    } else {
      const moved = await this.withLock(fileId, async () => {
        if (this.stopped || vaultHolds(this.app.vault, from) || !this.exists(file)) return false
        await this.ensureFolder(parentOf(from))
        // Not `fileManager.renameFile`: links travel inside the notes (invariant 22).
        try {
          await this.app.vault.rename(file, from)
        } catch (error) {
          // A name this device cannot give: back where it lay here, as for a note.
          if (lay === from || vaultHolds(this.app.vault, lay)) throw error
          await this.ensureFolder(parentOf(lay))
          // Before the rename: its event must find the file.
          this.oldNames.failed(fileId, lay, from)
          await this.app.vault.rename(file, lay).catch((again: unknown) => {
            this.oldNames.drop(fileId)
            throw again
          })
        }
        const known = this.state.attachment(fileId)
        if (known) this.state.setAttachment(fileId, { ...known, path: file.path })
        return true
      })
      if (!moved) return false
    }
    log.info(`${at}: the file of ${from}, moved while Mycel was not running; kept at ${file.path}`)
    await this.syncLocal(file, true)
    return true
  }

  /** A file deleted while Mycel was not running, confirmed by the person: the delete event that never came. Its content stays a version, restorable. */
  async deleteUnseen(fileId: string): Promise<boolean> {
    const entry = this.index.entry(fileId)
    if (!this.isReady || !entry || entry.deletedAt) return false
    if (vaultHolds(this.app.vault, entry.path) && !this.displaced.has(fileId)) return false
    const lay = this.lastAt(fileId) ?? entry.path
    this.releaseMoves([fileId], [])
    await this.remove(fileId, lay, true)
    return Boolean(this.index.entry(fileId)?.deletedAt)
  }

  /** A file gone here, fetched again from the server. */
  async bringBack(fileId: string): Promise<boolean> {
    const entry = this.index.entry(fileId)
    if (!this.isReady || !entry || entry.deletedAt) return false
    // Another file lies there: no place to bring it back to.
    if (this.displaced.has(fileId) && vaultHolds(this.app.vault, entry.path)) return false
    const lay = this.state.attachment(fileId)?.path
    this.releaseMoves([fileId], [])
    this.state.forgetAttachment(fileId)
    await this.guarded(fileId, entry.size, () => this.pull(fileId, true, lay))
    return this.fileFor(fileId) !== null
  }

  /** Whether this device leaves a file of this size on the server rather than download it: above its limit (10 MB on a phone). */
  leavesOnServer(size: number): boolean {
    const limit = this.options.downloadLimitBytes
    return limit !== null && size > limit
  }

  private async pullMissing(): Promise<void> {
    const limit = this.options.downloadLimitBytes
    const missing = this.index
      .live()
      .filter(({ fileId, entry }) => !this.state.attachment(fileId) && !this.isExcluded(entry.path) && (limit === null || entry.size <= limit))
    await this.pool(missing, async ({ fileId, entry }) => {
      const existing = this.app.vault.getAbstractFileByPath(entry.path)
      // The same path here already: the scan takes it in, agreeing or keeping both.
      if (existing instanceof TFile) await this.syncLocal(existing)
      else if (!existing) await this.guarded(fileId, entry.size, () => this.pull(fileId))
    })
  }

  /** Creates the file of an entry this device does not have. */
  /** `lay`: where the file lay here before, its place when this device cannot give it the index's name. */
  private async pull(fileId: string, again = false, lay?: string): Promise<void> {
    const entry = this.index.entry(fileId)
    if (!entry || entry.deletedAt || this.stopped || this.state.attachment(fileId)) return
    if (entry.folder && this.heldFolders.has(entry.folder.id)) return
    if (this.app.vault.getAbstractFileByPath(entry.path) || this.clashes(entry.path)) return
    const data = await this.download(entry.hash)
    const now = this.index.entry(fileId)
    if (this.stopped || !now || now.deletedAt || now.path !== entry.path || this.app.vault.getAbstractFileByPath(entry.path)) return
    await this.ensureFolder(parentOf(entry.path))
    if (this.clashes(entry.path)) return
    const key = pathKey(entry.path)
    this.creating.set(key, entry.path)
    let file: TFile
    try {
      file = await this.app.vault.createBinary(entry.path, buffer(data)).catch(async (error: unknown) => {
        if (lay === undefined || lay === entry.path || [entry.path, lay].some((at) => vaultHolds(this.app.vault, at)) || this.index.pathTaken(lay)) throw error
        await this.ensureFolder(parentOf(lay))
        this.creating.set(pathKey(lay), lay)
        // Before the file is there: its event must find it.
        this.oldNames.failed(fileId, lay, entry.path)
        return this.app.vault.createBinary(lay, buffer(data)).catch((failure: unknown) => {
          this.oldNames.drop(fileId)
          throw failure
        })
      })
    } finally {
      this.creating.delete(key)
      if (lay !== undefined) this.creating.delete(pathKey(lay))
    }
    this.agree(fileId, file.path, { mtime: file.stat.mtime, size: data.length }, entry.hash)
    log.info(`${file.path}: ${again ? 'fetched again' : 'created from the server'}, ${data.length} bytes`)
  }

  // --- on request ------------------------------------------------------------------

  /**
   * Files a note embeds or links that this device left on the server - over
   * its download limit. Matched the way Obsidian resolves a link: the whole
   * path, the end of it, or the name.
   */
  async fetchFor(note: TFile): Promise<number> {
    if (!this.isReady) return 0
    const cache = this.app.metadataCache.getFileCache(note)
    const links = new Set([...(cache?.embeds ?? []), ...(cache?.links ?? [])].map((link) => getLinkpath(link.link)))
    const wanted = new Set<string>()
    for (const link of links) {
      if (!link || this.app.metadataCache.getFirstLinkpathDest(link, note.path)) continue
      for (const { fileId, entry } of this.index.live()) {
        if (this.state.attachment(fileId) || this.isExcluded(entry.path)) continue
        if (entry.path === link || entry.path.endsWith(`/${link}`) || nameOf(entry.path) === link) wanted.add(fileId)
      }
    }
    let fetched = 0
    await this.pool(Array.from(wanted), async (fileId) => {
      await this.guarded(fileId, this.index.entry(fileId)?.size ?? 0, () => this.pull(fileId))
      if (this.state.attachment(fileId)) fetched += 1
    })
    if (fetched > 0) log.info(`${note.path}: fetched ${fetched} attachment(s) it needs`)
    return fetched
  }

  /** Everything still on the server only, whatever the download limit says. */
  async fetchAll(): Promise<number> {
    if (!this.isReady) return 0
    const missing = this.index
      .live()
      .filter(({ fileId, entry }) => !this.state.attachment(fileId) && !this.isExcluded(entry.path) && !this.app.vault.getAbstractFileByPath(entry.path))
    let fetched = 0
    await this.pool(missing, async ({ fileId, entry }) => {
      await this.guarded(fileId, entry.size, () => this.pull(fileId))
      if (this.state.attachment(fileId)) fetched += 1
    })
    return fetched
  }

  // --- files of shared notes ------------------------------------------------------------
  //
  // What comes in through a shared note is copied into this vault's own store
  // and named in its index like any other file - so everything above holds
  // for it unchanged: downloading, healing, versions, the trash, cleaning up.
  // The price is the server holding it once per account.

  /** The live file at a path, as the index has it. */
  fileAt(path: string): { fileId: string; entry: AttachmentEntry } | null {
    const fileId = this.idAt(path)
    const entry = fileId ? this.index.entry(fileId) : undefined
    return fileId && entry ? { fileId, entry } : null
  }

  delivered(docId: string, ref: string): { fileId: string; entry: AttachmentEntry } | null {
    return this.index.delivered(docId, ref) ?? null
  }

  isDeclined(docId: string, ref: string): boolean {
    return this.index.isDeclined(docId, ref)
  }

  sharedBase(docId: string, ref: string): SharedBase | undefined {
    return this.index.sharedBase(docId, ref)
  }

  setSharedBase(docId: string, ref: string, base: SharedBase | null): void {
    this.index.setSharedBase(docId, ref, base)
  }

  sharedAt(path: string): Array<{ docId: string; ref: string }> {
    return this.index.sharedAt(path)
  }

  letGoOfNotes(over: (docId: string) => boolean): void {
    this.index.letGoOfNotes(over)
  }

  /** What a file's version here is known to come from, when it never saw the one a share's base names; null otherwise. */
  unseen(fileId: string, base: SharedBase | undefined): string[] | null {
    return base && this.index.unseen(fileId, base) ? this.index.lineage(fileId) : null
  }

  decline(docId: string, ref: string): void {
    this.index.decline(docId, ref)
  }

  undecline(docId: string, ref: string): void {
    this.index.undecline(docId, ref)
  }

  /** Fires when the user deletes a file here, or brings one back from the trash. */
  onLocalChange(listener: (change: { kind: 'deleted' | 'restored'; entry: AttachmentEntry }) => void): () => void {
    this.localListeners.add(listener)
    return () => this.localListeners.delete(listener)
  }

  /** Fires for every file the user creates, renames or deletes here. */
  onLocalFileChange(listener: (change: LocalFileChange) => void): () => void {
    this.fileListeners.add(listener)
    return () => this.fileListeners.delete(listener)
  }

  // --- files of shared folders --------------------------------------------------------
  // A shared folder's files are files of this vault like any other, copied into
  // its own store; the link says which file of which folder each one is.

  /** This vault's file for a shared folder's file. */
  linked(folderId: string, file: string): { fileId: string; entry: AttachmentEntry } | null {
    return this.index.linked(folderId, file) ?? null
  }

  setFolderLink(fileId: string, folder: AttachmentEntry['folder'] | null): void {
    this.index.setFolderLink(fileId, folder)
  }

  folderBase(folderId: string, file: string): SharedBase | undefined {
    return this.index.folderBase(folderId, file)
  }

  setFolderBase(folderId: string, file: string, base: SharedBase | null): void {
    this.index.setFolderBase(folderId, file, base)
  }

  /** Every live file of this vault. */
  liveFiles(): Array<{ fileId: string; entry: AttachmentEntry }> {
    return this.index.live()
  }

  /** Every deleted one the vault remembers. */
  tombstones(): Array<{ fileId: string; entry: AttachmentEntry }> {
    return this.index.deleted()
  }

  /** A shared folder's file deleted for everyone: deleted here as a delete from another device is (`applyDelete`). */
  deleteFromFolder(fileId: string): void {
    this.index.markDeleted(fileId)
    this.state.seenDeleted(fileId)
  }

  setDeciding(fileId: string, deciding: boolean): void {
    this.index.setDeciding(fileId, deciding)
  }

  /** A shared folder's file renamed there: the index moves it, and the file follows (`followRenames`). */
  renameFromFolder(fileId: string, path: string): void {
    this.index.rename(fileId, path)
  }

  /** A shared folder's file brought back for everyone: back here too, the file pulled again. */
  reviveFromFolder(fileId: string, path: string): void {
    const entry = this.index.entry(fileId)
    if (!entry?.deletedAt) return
    this.index.revive(fileId, path, entry.hash, entry.size)
  }

  /**
   * A shared folder's file, new here: copied into this vault's store, then
   * named at `path` with its link to the folder. Null if the path was taken
   * meanwhile.
   */
  async deliverFromFolder(path: string, source: SharedAttachment, room: string, link: NonNullable<AttachmentEntry['folder']>): Promise<string | null> {
    if (!this.isReady) return null
    return this.guarded(await this.index.nextId(path), source.size, async () => {
      if (this.index.idForPath(path) || this.app.vault.getAbstractFileByPath(path)) return null
      await this.copyIn(source, room)
      const fileId = await this.index.add(path, source.hash, source.size, undefined, link)
      log.info(`${path}: came in through a shared folder, ${source.size} bytes`)
      return fileId
    })
  }

  /** Content in someone else's store, named by a shared note, copied into this vault's. */
  private async copyIn(source: SharedAttachment, room: string): Promise<void> {
    if (await this.blobs.keep(source.hash)) return
    const data = await this.transfer('downloads', () => this.blobs.downloadFrom(source, room))
    await this.upload(data, source.hash)
    // The file is written from it next (`pull`); kept a moment, all of them together within a budget.
    let kept = 0
    for (const bytes of this.copied.values()) kept += bytes.length
    if (kept + data.length <= COPIED_KEEP_BYTES) {
      this.copied.set(source.hash, data)
      window.setTimeout(() => this.copied.delete(source.hash), COPIED_KEEP_MS)
    }
  }

  /**
   * A file a shared note brings, new here: copied into this vault's store,
   * then named at `path`. Every device of the account fetches it from there,
   * within its download limit. Null if the path was taken meanwhile.
   */
  async deliver(path: string, source: SharedAttachment, room: string, via: { docId: string; ref: string }): Promise<string | null> {
    if (!this.isReady) return null
    return this.guarded(await this.index.nextId(path), source.size, async () => {
      if (this.index.idForPath(path) || this.app.vault.getAbstractFileByPath(path)) return null
      await this.copyIn(source, room)
      const fileId = await this.index.add(path, source.hash, source.size, via)
      log.info(`${path}: came in through a shared note, ${source.size} bytes`)
      return fileId
    })
  }

  /** A delivered file whose link was renamed in the note: it follows, rather than coming in twice. */
  reroute(fileId: string, via: { docId: string; ref: string }, path: string): void {
    this.index.reroute(fileId, via)
    if (!this.app.vault.getAbstractFileByPath(path) && !this.index.idForPath(path)) this.index.rename(fileId, path)
  }

  /**
   * A shared note's newer version of a file here, which replaced the one this
   * vault has knowingly: into this vault's store, then the file takes it -
   * on every device, the way any change from elsewhere arrives. Only while the
   * index still names the version it replaced (`source.prev`): the caller
   * decided before this lock was its, and a change made here meanwhile - the
   * scan taking in a version written while away - would count as replaced
   * knowingly (`replaced`), so the file took the other version over it and
   * kept no copy. False then: nothing changed, and the next pass sees both.
   */
  async adopt(fileId: string, source: SharedAttachment, room: string): Promise<boolean> {
    const replaces = (): boolean => {
      const entry = this.index.entry(fileId)
      return entry !== undefined && !entry.deletedAt && source.prev !== undefined && entry.hash === source.prev
    }
    return this.guarded(fileId, source.size, async () => {
      if (!replaces()) return false
      await this.copyIn(source, room)
      // Another device of the account may have changed it while this copied.
      if (!replaces()) return false
      return this.index.setContent(fileId, source.prev as string, source.hash, source.size, savedTime(source))
    })
  }

  /**
   * Both this vault and the shared note changed a file: this vault's version
   * is kept as a file of its own next to it, the note's takes the file. The
   * copy's content is on the server already; only the index has to name it.
   * `path`: where the copy went, null when none was needed. `moved`: the file changed on another device meanwhile, and
   * the next pass weighs that.
   */
  async keepAsideAndAdopt(fileId: string, source: SharedAttachment, room: string): Promise<{ moved: boolean; path: string | null }> {
    const entry = this.index.entry(fileId)
    if (!entry || entry.deletedAt) return { moved: true, path: null }
    return this.guarded(fileId, Math.max(entry.size, source.size), async () => {
      const current = this.index.entry(fileId)
      if (!current || current.deletedAt) return { moved: true, path: null }
      // Another device of the account got there first.
      if (current.hash === source.hash) return { moved: false, path: null }
      await this.copyIn(source, room)
      // Named by when the version was made: two devices of the account that decide the same at once make one copy.
      const copyPath = this.freeConflictPath(current.path, new Date(current.updatedAt))
      const copyId = await this.index.setContentKeeping(fileId, current.hash, copyPath, source.hash, source.size, savedTime(source))
      if (copyId === null) return { moved: true, path: null }
      this.created(copyId, copyPath)
      log.error(`${current.path}: two versions kept - changed here and in a shared note; this vault's version is ${copyPath}`)
      return { moved: false, path: copyPath }
    })
  }

  /**
   * A canvas this vault and a shared note or folder both changed, merged card by card against `base`, the version
   * both were made from (`mergeCanvas`, `mergeBases`; 1.1.6) - instead of `keepAsideAndAdopt`. The merge takes the
   * file on every device of the account, and both versions it came from stay in its version history; whoever writes
   * then puts it into the list. Of two devices of the account merging at once, both make the same file: the same
   * three versions and times give the same merge.
   */
  async mergeShared(fileId: string, source: SharedAttachment, room: string, bases: string[]): Promise<SharedMerge> {
    const entry = this.index.entry(fileId)
    if (!entry || entry.deletedAt || !isCanvasPath(entry.path)) return { kind: 'cannot' }
    // The list names a version this file had before: merged against anything but the one it was made from, what both
    // have would come twice (the lines of a card both changed, kept one under the other; `mergeBases`).
    if (this.index.replaced(fileId, source.hash) && (bases.length === 0 || bases.some((base) => base !== source.prev))) {
      log.info(`${entry.path}: changed here and in a share, whose version this file had before - not merged`)
      return { kind: 'cannot' }
    }
    const mine = entry.hash
    const holds = (): boolean => {
      const now = this.index.entry(fileId)
      return now !== undefined && !now.deletedAt && now.hash === mine
    }
    return this.guarded(fileId, (entry.size + source.size) * 2, async () => {
      if (!holds()) return { kind: 'moved' }
      // Theirs into this vault's store first: the version history names it (invariant 23).
      await this.copyIn(source, room)
      const [mineData, theirsData] = [await this.download(mine), await this.download(source.hash)]
      // The first version both were made from that this vault's store has: one only named may never have come here.
      const was = await this.canvasBase(entry.path, bases)
      if (was === null) {
        log.warn(`${entry.path}: changed here and in a share, and no version both were made from can be had - both are kept`)
        return { kind: 'cannot' }
      }
      const [here, there] = [utf8(mineData), utf8(theirsData)]
      const [mineAt, theirsAt] = [savedTime(entry), savedTime(source)]
      const result = here !== null && there !== null ? mergeCanvas(was, here, there, { mineAt, theirsAt }) : null
      if (!result) {
        log.warn(`${entry.path}: changed here and in a share, and one of them is no canvas this can merge - both are kept`)
        return { kind: 'cannot' }
      }
      const data = new TextEncoder().encode(result.text)
      const hash = await contentHash(data)
      if (!(await this.blobs.keep(hash))) await this.upload(data, hash)
      // Changed here meanwhile, on another device of the account: the next pass weighs that.
      if (!holds()) return { kind: 'moved' }
      this.index.setMerged(fileId, mine, hash, data.length, Math.max(mineAt, theirsAt), { hash: source.hash, size: theirsData.length, since: theirsAt })
      if (result.conflicts > 0) {
        log.error(`${entry.path}: changed here and in a share, merged; ${result.conflicts} card(s) changed in the same lines on both keep both versions of those lines`)
      } else log.info(`${entry.path}: changed here and in a share, merged card by card`)
      return { kind: 'merged', hash, conflicts: result.conflicts }
    })
  }

  // --- the trash and earlier versions -------------------------------------------------

  /** Files of this vault deleted since `since` whose content the server still keeps, newest first. */
  deletedFiles(since: number): DeletedFile[] {
    return this.index
      .deleted()
      .filter(({ fileId, entry }) => !entry.purgedAt && Math.max(entry.deletedAt as number, this.state.seenDeleted(fileId)) >= since)
      .map(({ fileId, entry }) => ({ fileId, path: entry.path, deletedAt: entry.deletedAt as number, size: entry.size }))
      .sort((a, b) => b.deletedAt - a.deletedAt)
  }

  /**
   * Brings a deleted file back - here and, through the index, on every
   * device - at its path, or next to whatever took that meanwhile. Null while
   * its content cannot be fetched: the file follows once the server answers.
   */
  async restoreDeleted(fileId: string): Promise<TFile | null> {
    const entry = this.index.entry(fileId)
    if (!this.isReady || !entry?.deletedAt || entry.purgedAt) return null
    let path = entry.path
    for (let n = 1; vaultHolds(this.app.vault, path) || this.index.pathTaken(path); n += 1) path = besides(entry.path, 'restored', n)
    await this.guarded(fileId, entry.size, async () => {
      this.index.revive(fileId, path, entry.hash, entry.size)
      this.state.forgetAttachment(fileId)
      await this.pull(fileId).catch((error: unknown) => this.failed(error))
    })
    log.info(`${entry.path}: restored from the trash${path === entry.path ? '' : ` as ${path}`}`)
    for (const listener of this.localListeners) listener({ kind: 'restored', entry })
    const file = this.app.vault.getAbstractFileByPath(path)
    return file instanceof TFile ? file : null
  }

  /**
   * What a link in a note points at when no file in the vault answers it: a
   * file this device left on the server, or one in the trash - the newest
   * deleted first. Matched the way Obsidian resolves a link.
   */
  embedTarget(link: string): EmbedTarget | null {
    if (!this.isReady || !link) return null
    const matches = (path: string): boolean => path === link || path.endsWith(`/${link}`) || nameOf(path) === link
    const live = this.index.live().find(({ entry }) => matches(entry.path) && !this.app.vault.getAbstractFileByPath(entry.path))
    if (live) return { fileId: live.fileId, path: live.entry.path, hash: live.entry.hash, size: live.entry.size, deleted: false }
    const deleted = this.index
      .deleted()
      .filter(({ entry }) => !entry.purgedAt && matches(entry.path))
      .sort((a, b) => (b.entry.deletedAt ?? 0) - (a.entry.deletedAt ?? 0))[0]
    if (!deleted) return null
    return { fileId: deleted.fileId, path: deleted.entry.path, hash: deleted.entry.hash, size: deleted.entry.size, deleted: true }
  }

  /** Whether the file is one this store syncs and the index knows. */
  knows(file: TFile): boolean {
    return this.isReady && file.extension !== 'md' && Boolean(this.idAt(file.path))
  }

  /**
   * Where one file stands, for the cloud in the status bar: `unsent` while it
   * is not taken in as it is now, `waiting` while another device's version is
   * on its way, `local` when the server does not take a file that large.
   */
  fileState(file: TFile): AttachmentSyncState {
    if (!this.tracks(file)) return 'untracked'
    if (this.tooLarge.has(file.path)) return 'local'
    // Another device moved or deleted what lies there, and this one has not followed yet.
    if (this.movedOn(file.path)) return 'waiting'
    const fileId = this.state.attachmentAt(file.path)
    if (!fileId || this.locks.has(fileId) || this.settling.has(file.path)) return 'unsent'
    if (this.looksUnchanged(file, fileId)) return 'synced'
    const known = this.state.attachment(fileId)
    const entry = this.index.entry(fileId)
    const asAgreed = known && known.path === file.path && known.mtime === file.stat.mtime && known.size === file.stat.size
    return asAgreed && entry && !entry.deletedAt && entry.hash !== known.hash ? 'waiting' : 'unsent'
  }

  /** Earlier contents of a file that the server keeps, newest first. */
  versionsOf(file: TFile, since = 0): FileVersion[] {
    const fileId = this.idAt(file.path)
    const entry = fileId ? this.index.entry(fileId) : undefined
    if (!fileId || !entry) return []
    return this.index
      .versions(fileId)
      .filter(
        (version) =>
          version.hash !== entry.hash && !version.purgedAt && version.at >= since && version.at - version.since >= this.options.minVersionAgeMs
      )
      .map(({ hash, size, since: from, at }) => ({ hash, size, since: from, at }))
  }

  /** One version's content, for a preview. */
  contentOf(hash: string): Promise<Bytes> {
    return this.download(hash)
  }

  /**
   * Makes an earlier version current again. An edit like any other: what the
   * file holds now becomes a version in turn, and every device follows.
   */
  async restoreVersion(file: TFile, hash: string): Promise<void> {
    const fileId = this.idAt(file.path)
    const entry = fileId ? this.index.entry(fileId) : undefined
    if (!fileId || !entry) throw new Error('This file is not synced.')
    await this.guarded(fileId, Math.max(entry.size, file.stat.size), async () => {
      const read = await this.read(file)
      if (!read) throw new Error('The file is being written; try again in a moment.')
      const known = this.state.attachment(fileId)?.hash
      let over = this.index.entry(fileId)?.hash ?? ''
      // What it holds now - perhaps a change not taken in yet - becomes a
      // version first, so the restore replaces nothing that is not kept. A file only behind the index holds none.
      if (read.hash !== over && read.hash !== known) {
        await this.upload(read.data, read.hash)
        // Changed on another device too: which of the two stays is decided first, as for every file.
        if (over !== known || !this.index.setContent(fileId, over, read.hash, read.data.length, read.stat.mtime)) {
          this.settle(file)
          throw new Error('The file was changed here and on another device; try again in a moment.')
        }
        over = read.hash
      }
      const data = await this.download(hash)
      if (!(await this.stillHolds(file, read)) || this.index.entry(fileId)?.hash !== over) throw new Error('The file changed meanwhile; try again.')
      await this.app.vault.modifyBinary(file, buffer(data))
      // Another device's version came in while this was written: the file holds a change made here now, and both are weighed.
      if (this.index.setContent(fileId, over, hash, data.length)) this.agree(fileId, file.path, { mtime: file.stat.mtime, size: data.length }, hash)
      else this.settle(file)
    })
    log.info(`${file.path}: an earlier version restored`)
  }

  /** An earlier version as a file of its own, next to the file. */
  async saveVersionCopy(file: TFile, version: FileVersion): Promise<TFile> {
    const data = await this.download(version.hash)
    const label = `version ${stamp(new Date(version.since || version.at))}`
    let path = besides(file.path, label, 1)
    for (let n = 2; vaultHolds(this.app.vault, path) || this.index.pathTaken(path); n += 1) path = besides(file.path, label, n)
    const copy = await this.app.vault.createBinary(path, buffer(data))
    // The content is on the server already; only the index has to name it.
    await this.guarded(await this.index.nextId(path), data.length, async () => {
      const id = await this.index.add(path, version.hash, data.length)
      if (this.index.entry(id)?.hash === version.hash) this.agree(id, path, { mtime: copy.stat.mtime, size: data.length }, version.hash)
    })
    log.info(`${file.path}: an earlier version saved as ${path}`)
    return copy
  }

  // --- rolling back ------------------------------------------------------------------
  // As with notes, a rollback trashes, moves, brings back and replaces files
  // the way a person would, and every device follows.

  /** Every entry of the index, live and deleted. */
  allEntries(): Array<{ fileId: string; entry: AttachmentEntry }> {
    return [...this.index.live(), ...this.index.deleted()]
  }

  entryOf(fileId: string): AttachmentEntry | undefined {
    return this.index.entry(fileId)
  }

  /** Whether a content is one this file had before and was replaced here. */
  hadBefore(fileId: string, hash: string): boolean {
    return this.index.replaced(fileId, hash)
  }

  /** Which of these contents the server no longer has. */
  missingContents(hashes: string[]): Promise<string[]> {
    return hashes.length === 0 ? Promise.resolve([]) : this.blobs.missing(hashes)
  }

  /** What this device holds of a file, for a rollback's copy; null when it is on the server only. */
  async currentBytes(fileId: string): Promise<Bytes | null> {
    const file = this.fileFor(fileId)
    return file ? new Uint8Array(await this.app.vault.readBinary(file)) : null
  }

  /**
   * A file that did not exist at the moment rolled back to goes to the trash -
   * once the server holds what it holds now, so the trash brings that back
   * (invariant 23).
   */
  async trashFile(fileId: string): Promise<void> {
    const entry = this.index.entry(fileId)
    if (!entry || entry.deletedAt) return
    const file = this.fileFor(fileId)
    await this.guarded(fileId, file ? file.stat.size : 0, async () => {
      if (file) {
        const read = await this.read(file)
        if (!read) throw new Error(`${entry.path} is being written; try again in a moment`)
        if (!(await this.blobs.keep(read.hash))) await this.upload(read.data, read.hash)
        const named = this.index.setContent(fileId, entry.hash, read.hash, read.data.length, read.stat.mtime)
        if (!named || !(await this.stillHolds(file, read)) || this.index.entry(fileId)?.hash !== read.hash) throw new Error(`${entry.path} changed meanwhile; try again`)
      }
      this.index.markDeleted(fileId)
      this.state.seenDeleted(fileId)
      this.forget(fileId)
      // Its delete event then finds nothing left to do.
      if (file) await this.app.fileManager.trashFile(file)
    })
    log.info(`${entry.path}: moved to the trash by a rollback`)
    for (const listener of this.localListeners) listener({ kind: 'deleted', entry })
  }

  /** Moves a file back, with `vault.rename` (invariant 22). */
  async moveFile(fileId: string, path: string): Promise<void> {
    const entry = this.index.entry(fileId)
    if (!entry || entry.deletedAt || entry.path === path) return
    const file = this.fileFor(fileId)
    if (!file || file.path === path) {
      const from = entry.path
      this.index.rename(fileId, path)
      if (file) for (const listener of this.fileListeners) listener({ kind: 'renamed', fileId, from, lay: path, to: path })
      return
    }
    const from = file.path
    await this.ensureFolder(parentOf(path))
    await this.app.vault.rename(file, path)
    await this.onRename(file, from)
  }

  /** Brings a deleted file back with the content it had then, at `path` or next to it. Returns where it went. */
  async reviveFile(fileId: string, path: string, hash: string, size: number): Promise<string | null> {
    const entry = this.index.entry(fileId)
    if (!entry) return null
    if (!entry.deletedAt) return entry.path
    let target = path
    for (let n = 1; vaultHolds(this.app.vault, target) || this.index.pathTaken(target); n += 1) target = besides(path, 'restored', n)
    await this.guarded(fileId, size, async () => {
      this.index.revive(fileId, target, hash, size)
      this.state.forgetAttachment(fileId)
      await this.pull(fileId)
    })
    for (const listener of this.localListeners) listener({ kind: 'restored', entry })
    return target
  }

  /**
   * Content only a backup still had, put back into the vault's store - checked
   * against the hash it is named by - so an entry can name it again.
   */
  async uploadContent(data: Bytes, hash: string): Promise<void> {
    if ((await contentHash(data)) !== hash) throw new Error(`the content does not match its hash ${hash.slice(0, 12)}`)
    await this.memory.run(data.length, () => this.upload(data, hash))
  }

  /**
   * A file a backup holds that the vault knows under no name any more: written
   * into the vault, where it is taken in like any new file. Returns where it
   * went - next to its old place when that is taken.
   */
  async createFile(path: string, data: Bytes, hash: string): Promise<string> {
    if ((await contentHash(data)) !== hash) throw new Error(`the content does not match its hash ${hash.slice(0, 12)}`)
    let target = path
    for (let n = 1; vaultHolds(this.app.vault, target) || this.index.pathTaken(target); n += 1) target = besides(path, 'restored', n)
    await this.ensureFolder(parentOf(target))
    await this.app.vault.createBinary(target, buffer(data))
    return target
  }

  /**
   * A file's content as it was - like restoring a version: what it holds now
   * stays a version of its own. A file this device left on the server only
   * changes in the index; it comes with the new content when it is needed.
   */
  async setFileContent(fileId: string, hash: string, size: number): Promise<void> {
    const entry = this.index.entry(fileId)
    if (!entry || entry.deletedAt) return
    const file = this.fileFor(fileId)
    if (file) await this.restoreVersion(file, hash)
    else this.index.setContent(fileId, entry.hash, hash, size)
  }

  /**
   * Lets the server go of content nothing needs any more: files deleted
   * longer ago than the retention, versions older than it, and versions that
   * were current only briefly. Any device of the account may run it. Only
   * what the server confirms gone leaves the index; what it kept for now is
   * asked about again next time, so nothing is forgotten while it still
   * takes up room. Returns how many contents went.
   */
  async cleanUp(retentionDays: number, now = Date.now()): Promise<number> {
    if (!this.isReady || retentionDays <= 0) return 0
    const cutoff = now - retentionDays * DAY_MS
    const needed = new Set<string>()
    const expiredFiles: Array<{ fileId: string; hash: string }> = []
    for (const { entry } of this.index.live()) needed.add(entry.hash)
    for (const hash of this.index.canvasBases()) needed.add(hash)
    for (const { fileId, entry } of this.index.deleted()) {
      if (entry.purgedAt) continue
      // From the later of the delete and this device first seeing it: a deleting device's clock behind purged at once (audit 2, L1).
      if (Math.max(entry.deletedAt as number, this.state.seenDeleted(fileId)) >= cutoff) needed.add(entry.hash)
      else expiredFiles.push({ fileId, hash: entry.hash })
    }
    const expiredVersions: AttachmentVersion[] = []
    const briefVersions: AttachmentVersion[] = []
    for (const version of this.index.versions()) {
      if (version.at < cutoff) expiredVersions.push(version)
      else if (version.at - version.since >= this.options.minVersionAgeMs) needed.add(version.hash)
      else if (!version.purgedAt) briefVersions.push(version)
    }
    const candidates = new Set(
      [...expiredFiles, ...expiredVersions.filter((version) => !version.purgedAt), ...briefVersions]
        .map(({ hash }) => hash)
        .filter((hash) => !needed.has(hash))
    )
    const kept = candidates.size > 0 ? await this.blobs.purge(Array.from(candidates)) : new Set<string>()
    for (const { fileId, hash } of expiredFiles) if (!kept.has(hash)) this.index.markPurged(fileId)
    for (const version of expiredVersions) if (!kept.has(version.hash)) this.index.dropVersion(version.fileId, version.hash)
    for (const version of briefVersions) {
      if (candidates.has(version.hash) && !kept.has(version.hash)) this.index.markVersionPurged(version.fileId, version.hash)
    }
    const gone = Array.from(candidates).filter((hash) => !kept.has(hash)).length
    if (gone > 0) log.info(`attachments: let go of ${gone} content(s) nothing needs any more`)
    return gone + (await this.letGoOfUnnamed(retentionDays, now))
  }

  /**
   * Content in this vault's store that no file names: uploaded, and then a
   * crash, a stop or a delete before its entry was written - the order
   * invariant 23 demands leaves that behind - and uploads that never ended.
   * Only what was untouched for longer than the retention, and never less than
   * a week: another device may have uploaded it a moment ago and name it next,
   * and reusing content touches it (`Blobs.keep`).
   */
  private async letGoOfUnnamed(retentionDays: number, now: number): Promise<number> {
    const listing = await this.blobs.list()
    const cutoff = now - Math.max(retentionDays, UNNAMED_MIN_DAYS) * DAY_MS
    const old = [...listing.blobs, ...listing.uploads].filter((blob) => blob.touchedAt < cutoff)
    if (old.length === 0) return 0
    const named = new Set<string>()
    for (const hash of this.index.namedHashes()) named.add(await this.blobs.idOf(hash))
    const unnamed = old.map((blob) => blob.id).filter((id) => !named.has(id))
    if (unnamed.length === 0) return 0
    const kept = await this.blobs.purgeIds(unnamed)
    const gone = unnamed.filter((id) => !kept.has(id)).length
    if (gone > 0) log.info(`attachments: let go of ${gone} content(s) no file ever named`)
    return gone
  }
}
