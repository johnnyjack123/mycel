import type { DataAdapter } from 'obsidian'
import { log } from '../log.js'
import { emptyFolder } from '../pluginFolder.js'
import type { LocalFileChange } from './AttachmentStore.js'
import type { LocalChange } from './DocStore.js'
import type { MoveAnswer } from './Moves.js'

// Per-device bookkeeping that must not travel through the CRDT: what this
// machine last agreed on with the shared document.

export interface FileState {
  path: string
  /** `stat` of the file as we last saw it agree with the document. */
  mtime: number
  size: number
  /**
   * Where the note's log stood then, with nothing of this device's unsent: a start that finds the
   * file as it was then and nothing unsent since (`isUnsent`) only watches the note from there
   * instead of opening it (0.9.15). Absent: the note is opened, as before.
   */
  seq?: number
  /** The fingerprint of the frame at `seq`: a seq alone names no place in a log (invariant 19). */
  hash?: string
  /**
   * `seq` was recorded since 0.9.35. Before, a note's place could lie past frames passed over for good (audit 3,
   * H1): a place without this mark is opened once, and its cursor reads such a log again (`LocalCursor.load`).
   */
  framesOnly?: boolean
  /**
   * Another file lies at its place, and the person is still asked where this one went (`Moves`): for the next start, to
   * which that file, written in meanwhile, would be a change of this one (audit 19, M1). Gone once the two agree again.
   */
  displaced?: boolean
  /**
   * Renamed here, in Obsidian, to a place the person is still asked about (`Moves`): where its file lies until that is
   * answered. Forgotten over a restart, the window said that this one was most likely deleted (audit 20, L2).
   */
  waitsAt?: string
}

/**
 * An attachment as this device last saw its file and the index agree: the
 * base. A file whose hash still equals it is unchanged here, so whatever the
 * index says now came from elsewhere - the same test notes make with their
 * base text.
 */
export interface AttachmentState extends FileState {
  hash: string
  /**
   * What a canvas's agreed content was made from (1.1.12, `AttachmentIndex.mergeBases`). The index says so too, until
   * another device's entry written at the same moment takes the place of this one's.
   */
  from?: string[]
  /**
   * A canvas's view saved over the agreed content moments after this device wrote that (`AttachmentStore.staleSave`),
   * made from this version or a later one, and the save is not taken in yet. For a restart in between.
   */
  over?: string
}

/**
 * How this device first met a vault on the server (`Joining`). `before`: it had synced the
 * vault before there was such a record. Not `done`: the choice was being carried out when the
 * device stopped, and the next start carries it on without asking again.
 */
export interface JoinRecord {
  at: number
  /** `here`: this vault overwrote the server (0.9.33). */
  choice: 'merge' | 'server' | 'here' | 'before'
  done: boolean
  /** The copy of the whole vault made before anything was changed. */
  backup?: string
  /**
   * What the person said of the pairs moved, most likely (1.0.7): a choice carried on after a restart places them too.
   * Without them, a device stopped half way kept every pair as two notes (1.0.9).
   */
  moves?: Array<{ id: string; answer: MoveAnswer }>
}

const STATE_FILE = 'state.json'
const ATTACHMENTS_FILE = 'attachments.json'
const CLEARED_FILE = 'cleared.json'
const UNSENT_FILE = 'unsent.json'
const JOINED_FILE = 'joined.json'
const TOMBSTONES_FILE = 'tombstones.json'
const FOLDERS_FILE = 'folders.json'
const WEIGH_FILE = 'to-weigh.json'
/** In `folders.json`, before a folder's id: it is gone from the place named, and the person is still asked where it is. */
const ASKED = 'asked:'
const BASE_DIR = 'base'
const SAVE_DEBOUNCE_MS = 1_000

/** Changes made in shared folders and not weighed yet, as `Folders` gathers them. */
export interface ToWeigh {
  notes: LocalChange[]
  files: LocalFileChange[]
  folders: FolderEvent[]
  /** When they began, and the notes and files in shared folders then. */
  since: number
  had: string[]
}

/** Obsidian's word that a folder was renamed or deleted here. */
export type FolderEvent = { kind: 'renamed'; from: string; to: string } | { kind: 'deleted'; path: string }

export class StateStore {
  private readonly entries = new Map<string, FileState>()
  /** path -> docId, for the question which note this device last knew at a path. */
  private readonly notePaths = new Map<string, string>()
  private readonly attachments = new Map<string, AttachmentState>()
  /** path -> fileId, for the scan's question which file this device knows a path as. */
  private readonly attachmentPaths = new Map<string, string>()
  /** Purged notes whose local copy this device has cleared - never opened, and so made, again. */
  private readonly cleared = new Set<string>()
  /**
   * Notes with changes of this device's the server has not acknowledged: written before the
   * outbox's first piece is (`markUnsent`), so a start after a crash opens each and sends them.
   */
  private readonly unsent = new Set<string>()
  /** That list could not be read: any note may have changes waiting. */
  private unsentUnknown = false
  /** By vault id. */
  private readonly joins = new Map<string, JoinRecord>()
  /** When this device first saw each deleted note or file (`seenDeleted`). */
  private readonly tombstones = new Map<string, number>()
  /** Where each shared folder last lay on this device, by its id (`Folders.placeHere`). */
  private readonly folders = new Map<string, string>()
  /** Where each shared folder lay that is gone from there, until the person said where it is (`Moves`), by its id. */
  private readonly askedFolders = new Map<string, string>()
  private leftToWeigh: ToWeigh | null = null
  /** What `to-weigh.json` is to say, for the write already in line. */
  private weighs: (() => ToWeigh | null) | null = null
  private saveTimer: number | null = null
  private writes: Promise<void> = Promise.resolve()
  private closed = false
  private loading: Promise<void> | null = null
  /** Whether the files were read to the end. Until then nothing is saved: what is not known yet would replace what is. */
  private loaded = false

  constructor(
    private readonly adapter: DataAdapter,
    private readonly root: string
  ) {}

  private path(...parts: string[]): string {
    return [this.root, ...parts].join('/')
  }

  /**
   * What this device agreed on with every vault, and how it met them - gone, so the next
   * start meets the vault as a new device would (*Disconnect this vault*, `sync/Disconnect.ts`).
   * Only while no store is open on it.
   */
  static async forget(adapter: DataAdapter, root: string): Promise<void> {
    for (const file of [STATE_FILE, ATTACHMENTS_FILE, CLEARED_FILE, UNSENT_FILE, JOINED_FILE, TOMBSTONES_FILE, FOLDERS_FILE, WEIGH_FILE]) {
      const path = `${root}/${file}`
      if (await adapter.exists(path)) await adapter.remove(path)
    }
    const base = `${root}/${BASE_DIR}`
    if (!(await adapter.exists(base))) return
    const emptied = await emptyFolder(adapter, base, true)
    if (emptied.failed > 0) throw new Error(`${emptied.failed} base text(s) of this device could not be removed`)
  }

  private async ensureDir(path: string): Promise<void> {
    if (await this.adapter.exists(path)) return
    try {
      await this.adapter.mkdir(path)
    } catch {
      // A concurrent create is fine; anything else surfaces on the next write.
    }
  }

  /** Once: read again, the file's older picture would replace what was recorded since. */
  load(): Promise<void> {
    this.loading ??= this.read().catch((error: unknown) => {
      this.loading = null
      throw error
    })
    return this.loading
  }

  private async read(): Promise<void> {
    await this.ensureDir(this.root)
    for (const [name, into] of [
      [STATE_FILE, this.entries],
      [ATTACHMENTS_FILE, this.attachments]
    ] as const) {
      const file = this.path(name)
      if (!(await this.adapter.exists(file))) continue
      try {
        const parsed = JSON.parse(await this.adapter.read(file)) as Record<string, AttachmentState>
        for (const [id, state] of Object.entries(parsed)) {
          if (state && typeof state.path === 'string') into.set(id, state)
        }
      } catch (error) {
        log.error(`the local state file ${name} is unreadable, starting fresh`, error)
      }
    }
    for (const [docId, state] of this.entries) this.notePaths.set(state.path, docId)
    for (const [fileId, state] of this.attachments) this.attachmentPaths.set(state.path, fileId)
    for (const [name, into] of [
      [CLEARED_FILE, this.cleared],
      [UNSENT_FILE, this.unsent]
    ] as const) {
      const file = this.path(name)
      if (!(await this.adapter.exists(file))) continue
      try {
        const ids = JSON.parse(await this.adapter.read(file)) as unknown
        if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string') into.add(id)
      } catch (error) {
        // Unread, every note counts as possibly unsent: none is left unopened at the start.
        if (name === UNSENT_FILE) this.unsentUnknown = true
        log.error(`the local state file ${name} is unreadable, starting fresh`, error)
      }
    }
    const tombstones = this.path(TOMBSTONES_FILE)
    if (await this.adapter.exists(tombstones)) {
      try {
        const parsed = JSON.parse(await this.adapter.read(tombstones)) as Record<string, unknown>
        for (const [id, at] of Object.entries(parsed)) if (typeof at === 'number') this.tombstones.set(id, at)
      } catch (error) {
        // Unread, every delete counts as seen now: what goes is let go of later, never sooner.
        log.error(`the local state file ${TOMBSTONES_FILE} is unreadable, starting fresh`, error)
      }
    }
    const folders = this.path(FOLDERS_FILE)
    if (await this.adapter.exists(folders)) {
      try {
        const parsed = JSON.parse(await this.adapter.read(folders)) as Record<string, unknown>
        for (const [id, path] of Object.entries(parsed)) {
          if (typeof path !== 'string') continue
          if (id.startsWith(ASKED)) this.askedFolders.set(id.slice(ASKED.length), path)
          else this.folders.set(id, path)
        }
      } catch (error) {
        // Unread, a shared folder under another name here counts as not here: nothing follows it, nothing of it ends.
        log.error(`the local state file ${FOLDERS_FILE} is unreadable, starting fresh`, error)
      }
    }
    const weigh = this.path(WEIGH_FILE)
    if (await this.adapter.exists(weigh)) {
      try {
        const parsed = JSON.parse(await this.adapter.read(weigh)) as ToWeigh | null
        if (parsed && [parsed.notes, parsed.files, parsed.folders, parsed.had].every(Array.isArray)) this.leftToWeigh = parsed
      } catch (error) {
        // Unread, they count as never decided on: a note deleted comes back, a new name stays this vault's.
        log.error(`the local state file ${WEIGH_FILE} is unreadable, starting fresh`, error)
      }
    }
    const joined = this.path(JOINED_FILE)
    if (await this.adapter.exists(joined)) {
      try {
        const parsed = JSON.parse(await this.adapter.read(joined)) as Record<string, JoinRecord>
        for (const [vaultId, record] of Object.entries(parsed)) {
          if (record && typeof record.at === 'number' && typeof record.done === 'boolean') this.joins.set(vaultId, record)
        }
      } catch (error) {
        // Unread, the vault is compared once more before it syncs: asking again loses nothing.
        log.error(`the local state file ${JOINED_FILE} is unreadable, starting fresh`, error)
      }
    }
    this.loaded = true
  }

  joinOf(vaultId: string): JoinRecord | undefined {
    return this.joins.get(vaultId)
  }

  /** Written at once and waited for: what a start after a crash carries on from. */
  setJoin(vaultId: string, record: JoinRecord): Promise<void> {
    this.joins.set(vaultId, record)
    if (this.closed) return this.writes
    this.writes = this.writes
      .then(async () => {
        await this.ensureDir(this.root)
        await this.adapter.write(this.path(JOINED_FILE), JSON.stringify(Object.fromEntries(this.joins)))
      })
      .catch((error) => log.error('writing how this device joined the vault failed', error))
    return this.writes
  }

  /**
   * When this device first saw a note or file deleted - now, the first time it is asked. A delete's own
   * time is the deleting device's clock: one running 45 days behind had every other device purge the
   * note at its next pass, out of every trash (audit 2, L1). The retention counts from the later of the two.
   */
  seenDeleted(id: string, now = Date.now()): number {
    const seen = this.tombstones.get(id)
    if (seen !== undefined) return seen
    this.tombstones.set(id, now)
    this.scheduleSave()
    return now
  }

  /** A note or file purged, or back: its first sight no longer matters. */
  forgetDeleted(id: string): void {
    if (this.tombstones.delete(id)) this.scheduleSave()
  }

  folderPlace(folderId: string): string | undefined {
    return this.folders.get(folderId)
  }

  /** Undefined: it lies nowhere here any more. */
  setFolderPlace(folderId: string, path: string | undefined): void {
    if (this.folders.get(folderId) === path) return
    if (path === undefined) this.folders.delete(folderId)
    else this.folders.set(folderId, path)
    this.scheduleSave()
  }

  /**
   * Where a shared folder lay that the person is still asked about. Told from its record alone, one that made room for another
   * was looked for at the free name it got, found nowhere after a restart, and no longer asked about as a whole (audit 18, M5).
   */
  askedPlace(folderId: string): string | undefined {
    return this.askedFolders.get(folderId)
  }

  /** Undefined: answered. */
  setAskedPlace(folderId: string, path: string | undefined): void {
    if (this.askedFolders.get(folderId) === path) return
    if (path === undefined) this.askedFolders.delete(folderId)
    else this.askedFolders.set(folderId, path)
    this.scheduleSave()
  }

  /** Lets go of the places of every other folder: their share ended. */
  keepFolderPlaces(live: Set<string>): void {
    for (const folderId of Array.from(this.folders.keys())) if (!live.has(folderId)) this.setFolderPlace(folderId, undefined)
    for (const folderId of Array.from(this.askedFolders.keys())) if (!live.has(folderId)) this.setAskedPlace(folderId, undefined)
  }

  /** What the last run did not get to weigh. */
  toWeigh(): ToWeigh | null {
    return this.leftToWeigh
  }

  /**
   * What is still to be weighed, written at once and read off when written: a folder deleted is an event per note. Kept in
   * memory alone, a delete made right before Obsidian was closed was undone, and a rename never arrived (audit 19, L3).
   */
  keepToWeigh(what: () => ToWeigh | null): void {
    if (this.closed || this.weighs !== null) return
    this.weighs = what
    this.writes = this.writes
      .then(async () => {
        const now = this.weighs?.() ?? null
        this.weighs = null
        await this.ensureDir(this.root)
        await this.adapter.write(this.path(WEIGH_FILE), JSON.stringify(now))
      })
      .catch((error) => log.error('writing what is still to be weighed in shared folders failed', error))
  }

  isUnsent(docId: string): boolean {
    return this.unsentUnknown || this.unsent.has(docId)
  }

  /** Whether the note is named in the list of unsent notes - not merely possibly unsent, the list being unreadable. */
  namedUnsent(docId: string): boolean {
    return this.unsent.has(docId)
  }

  /**
   * Written at once, and waited for: the outbox's first piece goes to the disk only after this.
   * In line with every other write of these files, or an older save landing later took it away.
   */
  markUnsent(docId: string): Promise<void> {
    if (this.unsent.has(docId) || this.closed) return this.writes
    this.unsent.add(docId)
    this.writes = this.writes
      .then(async () => {
        await this.ensureDir(this.root)
        await this.adapter.write(this.path(UNSENT_FILE), JSON.stringify(Array.from(this.unsent)))
      })
      .catch((error) => log.error('writing the list of unsent notes failed', error))
    return this.writes
  }

  /** Everything acknowledged: said with the next save, a moment late at worst - which only opens the note once more. */
  clearUnsent(docId: string): void {
    if (!this.unsent.delete(docId)) return
    this.scheduleSave()
  }

  isCleared(docId: string): boolean {
    return this.cleared.has(docId)
  }

  markCleared(docId: string): void {
    if (this.cleared.has(docId)) return
    this.cleared.add(docId)
    this.scheduleSave()
  }

  attachment(fileId: string): AttachmentState | undefined {
    return this.attachments.get(fileId)
  }

  /** The file this device last knew at `path`, live or deleted since. */
  attachmentAt(path: string): string | undefined {
    return this.attachmentPaths.get(path)
  }

  setAttachment(fileId: string, state: AttachmentState): void {
    const previous = this.attachments.get(fileId)
    if (previous && this.attachmentPaths.get(previous.path) === fileId) this.attachmentPaths.delete(previous.path)
    this.attachments.set(fileId, state)
    this.attachmentPaths.set(state.path, fileId)
    this.scheduleSave()
  }

  forgetAttachment(fileId: string): void {
    const previous = this.attachments.get(fileId)
    if (!previous) return
    if (this.attachmentPaths.get(previous.path) === fileId) this.attachmentPaths.delete(previous.path)
    this.attachments.delete(fileId)
    this.scheduleSave()
  }

  get(docId: string): FileState | undefined {
    return this.entries.get(docId)
  }

  /** The note this device last knew at `path`, wherever the index has it by now. */
  docAt(path: string): string | undefined {
    return this.notePaths.get(path)
  }

  set(docId: string, state: FileState): void {
    const previous = this.entries.get(docId)
    if (previous && this.notePaths.get(previous.path) === docId) this.notePaths.delete(previous.path)
    this.entries.set(docId, state)
    this.notePaths.set(state.path, docId)
    this.scheduleSave()
  }

  forget(docId: string): void {
    const previous = this.entries.get(docId)
    if (previous && this.notePaths.get(previous.path) === docId) this.notePaths.delete(previous.path)
    this.entries.delete(docId)
    this.scheduleSave()
    void this.adapter.remove(this.path(BASE_DIR, `${docId}.md`)).catch(() => undefined)
  }

  /** A folder of the vault goes by another name: with it everything this device last knew in it. */
  folderMoved(from: string, to: string): void {
    const inFolder = (path: string): boolean => path.startsWith(`${from}/`)
    for (const [docId, state] of Array.from(this.entries)) if (inFolder(state.path)) this.set(docId, { ...state, path: `${to}${state.path.slice(from.length)}` })
    for (const [fileId, state] of Array.from(this.attachments)) {
      if (inFolder(state.path)) this.setAttachment(fileId, { ...state, path: `${to}${state.path.slice(from.length)}` })
    }
  }

  docIds(): string[] {
    return Array.from(this.entries.keys())
  }

  fileIds(): string[] {
    return Array.from(this.attachments.keys())
  }

  isDisplaced(id: string): boolean {
    return (this.entries.get(id) ?? this.attachments.get(id))?.displaced === true
  }

  /** Written at once: a start after a crash must know. */
  setDisplaced(ids: string[], displaced: boolean): void {
    let changed = false
    for (const id of ids) {
      const known: FileState | undefined = this.entries.get(id) ?? this.attachments.get(id)
      if (!known || this.isDisplaced(id) === displaced) continue
      if (displaced) known.displaced = true
      else delete known.displaced
      changed = true
    }
    if (changed && ids.length > 0) void this.flush()
  }

  waitsAt(id: string): string | undefined {
    return (this.entries.get(id) ?? this.attachments.get(id))?.waitsAt
  }

  /** Written at once, as `setDisplaced`. */
  setWaitsAt(id: string, path: string | null): void {
    const known: FileState | undefined = this.entries.get(id) ?? this.attachments.get(id)
    if (!known || known.waitsAt === (path ?? undefined)) return
    if (path === null) delete known.waitsAt
    else known.waitsAt = path
    void this.flush()
  }

  /** Every other one is where it was, or answered about. */
  keepWaiting(ids: Set<string>): void {
    for (const id of [...this.entries.keys(), ...this.attachments.keys()]) if (!ids.has(id)) this.setWaitsAt(id, null)
  }

  /** Those found so at this start; every other one is not. */
  keepDisplaced(ids: Set<string>): void {
    this.setDisplaced([...this.entries.keys(), ...this.attachments.keys()].filter((id) => !ids.has(id)), false)
  }

  private scheduleSave(): void {
    if (this.closed) return
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null
      void this.flush()
    }, SAVE_DEBOUNCE_MS)
  }

  /**
   * Final save. Nothing is written after this: a restart has already loaded
   * the file into a new instance, and a late save from this one would
   * overwrite it with an older picture.
   */
  async close(): Promise<void> {
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer)
    this.saveTimer = null
    await this.flush()
    this.closed = true
  }

  flush(): Promise<void> {
    if (this.closed || !this.loaded) return this.writes
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer)
    this.saveTimer = null
    this.writes = this.writes
      .then(async () => {
        await this.ensureDir(this.root)
        await this.adapter.write(this.path(STATE_FILE), JSON.stringify(Object.fromEntries(this.entries)))
        await this.adapter.write(this.path(ATTACHMENTS_FILE), JSON.stringify(Object.fromEntries(this.attachments)))
        await this.adapter.write(this.path(CLEARED_FILE), JSON.stringify(Array.from(this.cleared)))
        await this.adapter.write(this.path(UNSENT_FILE), JSON.stringify(Array.from(this.unsent)))
        await this.adapter.write(this.path(TOMBSTONES_FILE), JSON.stringify(Object.fromEntries(this.tombstones)))
        await this.adapter.write(this.path(FOLDERS_FILE), JSON.stringify(Object.fromEntries([...this.folders, ...Array.from(this.askedFolders, ([id, path]) => [`${ASKED}${id}`, path] as const)])))
      })
      .catch((error) => {
        log.error('writing the local state failed', error)
      })
    return this.writes
  }

  /**
   * The text this device last saw file and document agree on. Without it a
   * reconcile cannot tell "the other side added this" from "I deleted this",
   * and guessing wrong is exactly how edits disappear.
   */
  async baseText(docId: string): Promise<string | null> {
    const file = this.path(BASE_DIR, `${docId}.md`)
    if (!(await this.adapter.exists(file))) return null
    try {
      return await this.adapter.read(file)
    } catch {
      return null
    }
  }

  async setBaseText(docId: string, text: string): Promise<void> {
    await this.ensureDir(this.root)
    await this.ensureDir(this.path(BASE_DIR))
    await this.adapter.write(this.path(BASE_DIR, `${docId}.md`), text)
  }

  async dropBaseText(docId: string): Promise<void> {
    const file = this.path(BASE_DIR, `${docId}.md`)
    if (await this.adapter.exists(file)) await this.adapter.remove(file)
  }
}
