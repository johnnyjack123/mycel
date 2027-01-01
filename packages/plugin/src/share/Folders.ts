import { TFile, TFolder, type App } from 'obsidian'
import * as Y from 'yjs'
import {
  changedAt,
  docRoom,
  folderRoom,
  isNotePath,
  pathKey,
  portablePathProblem,
  roomKind,
  roomSubject,
  snapshotAad,
  type FolderNote,
  type FolderNotice,
  type FolderRotation,
  type FolderStateResponse,
  type FolderTie,
  type ForkReason,
  type IncomingFolder,
  type IndexEntry,
  type NoteRotation,
  type NotifyKind,
  type ShareRole,
  type VaultFolder
} from '@mycel/shared'
import { aesKey, deriveDocId, encrypt, toBase64 } from '@mycel/shared/crypto'
import { ApiError, type ConnectApi } from '../account/api.js'
import type { KeyRing } from '../account/KeyRing.js'
import { LocalCursor, type DocHandle, type LocalStore, type OpenLocalStore } from '../sync/DocHandle.js'
import type { AttachmentStore, LocalFileChange } from '../sync/AttachmentStore.js'
import type { DocStore, LocalChange } from '../sync/DocStore.js'
import { FolderIndex } from '../sync/FolderIndex.js'
import { renameNames } from '../sync/renames.js'
import type { FolderEvent, ToWeigh } from '../sync/StateStore.js'
import { vaultFind, vaultHolds } from '../sync/vaultPaths.js'
import { FolderFiles } from './FolderFiles.js'
import { linkedFiles, linkedOutside, type ForeignLink, type LinkedNote } from './LinkedNotes.js'
import type { IdScheme, VaultIndex } from '../sync/VaultIndex.js'
import type { ShareLinkRecord } from '../sync/AccountSettings.js'
import type { VaultSocket } from '../sync/VaultSocket.js'
import { REFUSED_CATCH_UP_MS, type Sharing } from './Sharing.js'
import { log } from '../log.js'

// Shared folders on this device (docs/PHASE7.md). Each folder is a room of
// its own holding where its notes are, relative to the folder; this mirrors it
// into the vault index below the folder's place in this vault - the folder
// itself for its owner, the copy someone accepted for everyone else - and the
// other way round. What reaches everyone is decided by the device where it
// happened, from Obsidian's events, once they settled: a folder renamed or
// deleted arrives as an event per file, and must not be taken for its notes
// moving out or being deleted one by one.

const STALE_RETRIES = 5
const STALE_WAIT_MS = 300
/** How long sharing a folder waits until this account's other devices can learn of it: every note of it is marked at once. */
const FOLDER_TOLD_MS = 30_000
/** How often a folder notes wait for is asked about again (`recheckWaiting`). */
const WAITING_RECHECK_MS = 30_000
/**
 * How long a delete is left to the device it was made on when that one stopped before telling the folder (`deciding`): it
 * tells once it runs again. After that it is taken for one that never does, and the note comes back.
 */
const LEFT_OPEN_MS = 24 * 60 * 60_000

/** A folder the server names in an epoch below the one this account knows it in: nothing is written under its key yet. */
export class FolderBehindError extends Error {
  constructor() {
    super('The shared folder waits to move on past an epoch the server went back from; nothing goes into it until then.')
    this.name = 'FolderBehindError'
  }
}

export interface FoldersOptions {
  /** Where folders others share land. */
  shareFolder: () => string
  syncTimeoutMs: number
  /** Accept incoming folders into this vault without asking - true when the account has one vault. */
  autoAccept: () => boolean
  /** How long the events of one move or delete are gathered before it is weighed. */
  settleMs: number
  /**
   * How long another device of the account may take to weigh a delete it
   * made: a delete in the vault index the folder does not know of is undone
   * only once it is older than that.
   */
  decideMs: number
  /** A link someone else typed: the notes a note moved in links to go along only through links of this account's. */
  foreignLink?: ForeignLink
  /** A folder's share begun or ended, worth a mark in the Time Machine at the moment before it (0.9.29). */
  marked?: (event: { kind: 'shared' | 'share-ended'; at: number; path: string; folder: true }) => void
}

/** An existing note moved into a shared folder: it goes into the share only once someone said so. */
export interface MoveInQuestion {
  folderId: string
  /** The folder's name and where the note lies now. */
  folderPath: string
  path: string
  /** Who would see it. */
  people: string[]
  /** Files outside the folder the note embeds or links, which would go along with it. */
  files: string[]
  /**
   * Notes outside the folder it reaches through links, which can go along once
   * - shared on their own, staying where they are (E8).
   */
  linked: LinkedNote[]
  /** Of everyone in the folder, how many are not contacts here: a note can only be shared with a contact. */
  strangers: number
  /** Someone else's folder: the note is copied in, and becomes theirs. */
  copy: boolean
  /** Where "Move it back" puts it: where it came from, or the top of the vault. */
  backTo: string
  /** Resolves when the question no longer stands - answered on another device, the note moved again. */
  moot: Promise<void>
}

export interface MoveInAnswer {
  choice: 'share' | 'back'
  /** Share the notes it links to as well, with everyone in the folder. */
  withLinked: boolean
}

/** A note of the owner's lies outside its shared folder, still shared there - after a crash in between. */
export interface OutsideQuestion {
  folderId: string
  folderPath: string
  path: string
  people: string[]
  moot: Promise<void>
}

export interface FolderPrompts {
  moveIn(question: MoveInQuestion): Promise<MoveInAnswer | null>
  outside(question: OutsideQuestion): Promise<'end' | 'back' | null>
}

/** What a device says about folders, as a notice or in the log. */
export type FolderNews =
  | { kind: 'deleted'; folderPath: string; names: string[]; people: string[]; batch: DeletedBatch }
  | { kind: 'moved-out'; path: string; people: string[] }
  | { kind: 'stays-yours'; folderPath: string; path: string }
  | { kind: 'not-yours'; path: string; owner: string }
  | { kind: 'accepted'; path: string; owner: string }
  | { kind: 'ended'; path: string; owner: string; kept: number; reason?: ForkReason }
  /** For the owner: someone the folder is shared with left it. */
  | { kind: 'left'; path: string; who: string }
  /** The notes a note moved into a folder links to went along. */
  | { kind: 'linked'; path: string; shared: number; failed: number; people: string[] }
  /** A note moved in was not shared: its folder waits to move past an epoch the server went back from. */
  | { kind: 'waits'; path: string; folderPath: string }
  /**
   * A note or file put into a shared folder that lies here as `here`, under another name than its own: not shared.
   * `emptied`: nothing of the shared folder was left in it, so it is this vault's own from now on.
   */
  | { kind: 'other-name'; path: string; folderPath: string; here: string; emptied: boolean }
  /** The owner's folder deleted here, so its share ended. */
  | { kind: 'folder-deleted'; path: string; people: string[] }

/** A note or file of a shared folder moved here: from where it lay to where it is, `rel` its path in the folder. */
interface FolderStep {
  folderId: string
  rel: string
  from: string
  to: string
}

interface OpenFolder {
  index: FolderIndex
  local: LocalStore
  cursor: LocalCursor
}

/** What a delete for everyone in a shared folder took: enough to bring it back, from a notice or later from the notification center. */
export interface DeletedBatch {
  folderId: string
  names: string[]
  docIds: Array<{ docId: string; path: string }>
  files: Array<{ file: string; path: string }>
}

/** A path inside a shared folder of this vault: which folder, and where in it. */
export interface FolderPlace {
  folderId: string
  folder: VaultFolder
  mount: string
  rel: string
}

function joinPath(mount: string, rel: string): string {
  return mount ? `${mount}/${rel}` : rel
}

function inside(path: string, mount: string): boolean {
  return path.startsWith(`${mount}/`)
}

/** The shared folder a file was made in and which was not told of it yet, for the change that follows. */
function madeIn(change: LocalChange | LocalFileChange): { madeIn?: string } {
  return 'madeIn' in change && change.madeIn !== undefined ? { madeIn: change.madeIn } : {}
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

function safeName(name: string): string {
  // No leading or trailing dots: a hidden folder is nothing Obsidian lists.
  return (
    name
      .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[. ]+|[. ]+$/g, '')
      .slice(0, 120) || 'Shared folder'
  )
}

export class Folders {
  private readonly open = new Map<string, OpenFolder>()
  private readonly opening = new Map<string, Promise<OpenFolder | null>>()
  private readonly work = new Map<string, Promise<void>>()
  private readonly pending = new Map<string, LocalChange>()
  private readonly pendingFiles = new Map<string, LocalFileChange>()
  /** Who is in each of this vault's folders, as the server said lately: whose stores the folder's files may lie in. */
  private readonly memberCache = new Map<string, { at: number; accounts: Set<string> }>()
  private readonly files: FolderFiles | null = null
  /** Folders a folder-level event named, deleted or renamed, while their notes' events settle. */
  private readonly folderEvents: FolderEvent[] = []
  private readonly asking = new Set<string>()
  /** Notes whose window was closed without an answer: not asked again until the next start. */
  private readonly dismissed = new Set<string>()
  /**
   * Notes moved into a folder of this vault while it waits to move past an epoch the server went back from, by folder:
   * told once and not asked again until the folder moved on. Asked at every pass, each "share" refused, and nobody told
   * (audit 9, L1).
   */
  private readonly waiting = new Map<string, string>()
  /** Folders whose pass waits until this device's own changes are weighed. */
  private readonly later = new Set<string>()
  /** Folders whose first pass since opening is still to come: the one that looks for what a crash left. */
  private readonly fresh = new Set<string>()
  private readonly toldReader = new Set<string>()
  private readonly toldOtherName = new Set<string>()
  /**
   * Shared folders gone from their place while Mycel was not running, until the person said where they are (`Moves`):
   * nothing on this device lies in one meanwhile, whatever is at its place by now.
   */
  private readonly missing = new Set<string>()
  /** Shared folders the person said were deleted, while that is carried out: their notes' deletes are the folder's. */
  private readonly saidGone = new Set<string>()
  /** Shared folders the person just said, on this device, are at their place: this one asks about what else lies there. */
  private readonly placed = new Set<string>()
  /** When this device first came across a note or file, for those new to it since the sync started here. */
  private readonly arrived = new Map<string, number>()
  /** What is being decided about right now (`decide`): changes no longer pending, and not carried out yet. */
  private weighing: Array<LocalChange | LocalFileChange> = []
  private weighingFolders: FolderEvent[] = []
  /** Those of them no folder was told of yet, and who waits for that (`untilTold`). */
  private readonly untold = new Set<LocalChange | LocalFileChange>()
  private readonly toldWaiters = new Set<() => void>()
  private readonly mootWaiters = new Set<(stopping?: boolean) => void>()
  private readonly peopleCache = new Map<string, { at: number; names: string[]; strangers: number }>()
  /** Folders this device is leaving or keeping as its own: their end is no news here. */
  private readonly parting = new Map<string, 'leave' | 'detach'>()
  /** Notes and files asked about as moved in the moment their event came: not asked again once the move settled. */
  private readonly askedEarly = new Set<string>()
  private settleTimer: number | null = null
  private allTimer: number | null = null
  /** Until the folders' places are looked at again after the index changed: a note put into one is told first (`sayOtherName`). */
  private placesTimer: number | null = null
  /** Folders whose pass comes back once a delete another device made had time to be weighed: the timer, and when it is due. */
  private readonly rechecks = new Map<string, { timer: number; at: number }>()
  /**
   * Deleted here for everyone before the folder's document named them: by the folder's id for the note or file, the
   * folder and this vault's id. Marked there once it does.
   */
  private readonly early = new Map<string, { folderId: string; id: string; kind: 'note' | 'file' }>()
  /** When the changes being gathered began: a note placed in a folder after that is a newcomer. */
  private batchStart = 0
  /** The notes and files in shared folders then, by id: by the time an entry was last written, one renamed since by someone else was a newcomer, too. */
  private batchHad = new Set<string>()
  private deciding: Promise<void> = Promise.resolve()
  private unwatch: Array<() => void> = []
  private stopped = false
  private started = false

  constructor(
    private readonly app: App,
    private readonly api: ConnectApi,
    private readonly keys: KeyRing,
    private readonly store: DocStore,
    private readonly index: VaultIndex,
    private readonly socket: VaultSocket,
    private readonly openLocal: OpenLocalStore,
    private readonly sharing: Sharing,
    private readonly options: FoldersOptions,
    private readonly prompts: FolderPrompts,
    private readonly news: (news: FolderNews) => void,
    private readonly attachments: AttachmentStore | null = null
  ) {
    // Before the vault is scanned: a note new in a shared folder takes its id
    // from the folder, and the keys of this vault's folders are derived.
    keys.setFolderOwnership((folderId) => {
      const folder = index.folder(folderId)
      return folder !== undefined && !folder.owner
    })
    keys.setNoteFolders((docId) => index.entry(docId)?.folder ?? null)
    // Who seals the keys of a note or folder: its owner, as this vault's index has it.
    keys.setRoomOwners((room) => {
      const subject = roomSubject(room)
      if (roomKind(room) === 'fld') {
        const folder = index.folder(subject)
        return folder ? (folder.owner ?? keys.accountId) : null
      }
      if (roomKind(room) === 'doc') {
        const entry = index.entry(subject)
        return entry ? (entry.owner ?? keys.accountId) : null
      }
      return null
    })
    index.setIdScheme((path) => this.idScheme(path))
    // These two are heard after a stop as well: a delete waits for a copy of the note, and may be told only then.
    store.onLocalChange((change) => this.onLocal(change))
    if (attachments) {
      this.files = new FolderFiles(
        attachments,
        api,
        keys,
        (path, except) => this.taken(path, except) || attachments.fileAt(path) !== null,
        (folderId, file) => this.index.isDeclined(this.fileDeclinedKey(folderId, file)),
        (folderId) => this.folderEpoch(folderId),
        (act) => this.index.together(act)
      )
      attachments.onLocalFileChange((change) => this.onLocalFile(change))
      this.unwatch.push(
        attachments.onLocalChange((change) => {
          const link = change.entry.folder
          if (change.kind !== 'restored' || !link) return
          void this.restoredFile(link).catch((error: unknown) => log.warn('bringing a file back into its shared folder failed', error))
        })
      )
    }
  }

  /**
   * A file of a shared folder brought back from this vault's trash. One a
   * reader let go of follows the folder again. One deleted for everyone comes
   * back for everyone from someone who may write - the folder's pass would
   * otherwise delete it again at once - and stays a reader's own.
   */
  private async restoredFile(link: { id: string; file: string }): Promise<void> {
    this.index.undecline(this.fileDeclinedKey(link.id, link.file))
    const opened = await this.opened(link.id)
    const folder = this.index.folder(link.id)
    const listed = opened?.index.file(link.file)
    const local = this.attachments?.linked(link.id, link.file)
    if (opened && folder && listed?.deletedAt && local && !local.entry.deletedAt) {
      if (this.mayWrite(folder)) {
        const place = this.placeOf(local.entry.path)
        opened.index.reviveFile(link.file, place?.folderId === link.id ? place.rel : listed.path, this.keys.accountId)
        log.info(`${local.entry.path}: brought back for everyone in its shared folder`)
      } else {
        this.attachments?.setFolderLink(local.fileId, null)
        this.attachments?.setFolderBase(link.id, link.file, null)
      }
    }
    await this.schedule(link.id)
  }

  /** Every folder's pass, after this vault's files changed: their new versions go out from there. */
  scheduleAll(): void {
    if (this.allTimer) window.clearTimeout(this.allTimer)
    this.allTimer = window.setTimeout(() => {
      this.allTimer = null
      for (const folderId of this.open.keys()) void this.schedule(folderId)
    }, 300)
  }

  /**
   * Whether the files a note of a shared folder links outside the folder go
   * along, as a shared note's do: the folder's choice. Null for a note in no
   * shared folder.
   */
  linkedFilesOf(docId: string): boolean | null {
    const folderId = this.index.entry(docId)?.folder
    const fi = folderId ? this.open.get(folderId)?.index : undefined
    return fi ? fi.linkedFiles : null
  }

  /** The folder's choice about files linked outside it, for the share dialog; null for a folder not shared yet. */
  linkedFilesAt(path: string): boolean | null {
    const shared = this.folderAt(path)
    const fi = shared ? this.open.get(shared.folderId)?.index : undefined
    return fi ? fi.linkedFiles : null
  }

  /** Whether a link of a note in a shared folder is to a file of that folder - which travels with the folder already. */
  linksIntoFolder(docId: string, ref: string, target: string | null): boolean {
    const folderId = this.index.entry(docId)?.folder
    const folder = folderId ? this.index.folder(folderId) : undefined
    const fi = folderId ? this.open.get(folderId)?.index : undefined
    if (!folderId || !folder || !fi) return false
    if (target && inside(target, folder.path)) return true
    return fi.allFiles().some(({ entry }) => !entry.deletedAt && !entry.leftAt && (entry.path === ref || entry.path.endsWith(`/${ref}`) || baseName(entry.path) === ref))
  }

  /** Opens every shared folder of the vault, once the vault index is there. */
  start(): void {
    if (this.stopped || this.started) return
    this.started = true
    this.letFilesGo()
    this.takeUp()
    this.rememberPlaces()
    this.unwatch.push(
      this.index.onFoldersChange(() => {
        this.rememberPlaces()
        void this.openAll()
      })
    )
    this.unwatch.push(
      this.index.onChange(() => {
        this.placesTimer ??= window.setTimeout(() => {
          this.placesTimer = null
          this.rememberPlaces()
        }, 1_000)
        this.wakeMoot()
      })
    )
    void this.openAll()
  }

  /**
   * What was changed in shared folders right before the last run stopped, weighed now as it would have been then. Forgotten,
   * a note deleted came back for everyone, and a renamed one kept its old name for the others for good (audit 19, L3).
   */
  private takeUp(): void {
    const left = this.store.toWeigh()
    const [notes, files, folders] = [Array.from(this.pending.values()), Array.from(this.pendingFiles.values()), this.folderEvents.splice(0)]
    this.pending.clear()
    this.pendingFiles.clear()
    if (left) {
      this.batchStart = left.since
      this.batchHad = new Set([...left.had, ...this.batchHad])
      // Anything of it back by now, restored on another device: no folder was deleted.
      const isBack =
        left.notes.some((change) => change.kind === 'deleted' && this.index.pathFor(change.docId) !== undefined) ||
        left.files.some((change) => change.kind === 'deleted' && this.attachments?.entryOf(change.fileId)?.deletedAt === undefined)
      this.folderEvents.push(...left.folders.filter((event) => event.kind !== 'deleted' || !isBack))
      log.info(`${left.notes.length + left.files.length} change(s) in shared folders from right before the last stop are weighed now`)
    }
    for (const change of [...(left?.notes ?? []), ...notes]) this.gather(this.pending, change.docId, change)
    for (const change of [...(left?.files ?? []), ...files]) this.gather(this.pendingFiles, change.fileId, change)
    this.folderEvents.push(...folders)
    if (this.isWeighing()) this.scheduleDecide()
  }

  /** Whether anything made here is still to be weighed. */
  private isWeighing(): boolean {
    return this.settleTimer !== null || this.pending.size > 0 || this.pendingFiles.size > 0 || this.folderEvents.length > 0
  }

  /** What is still to be weighed, for the next run should this one stop first. */
  private toWeigh(): ToWeigh | null {
    // Not taken up yet, what the last run left comes along.
    const left = this.started ? null : this.store.toWeigh()
    const all = [...this.weighing, ...this.pending.values(), ...this.pendingFiles.values()]
    const folders = [...(left?.folders ?? []), ...this.weighingFolders, ...this.folderEvents]
    if (!left && all.length === 0 && folders.length === 0) return null
    return {
      notes: [...(left?.notes ?? []), ...all.filter((change): change is LocalChange => 'docId' in change)],
      files: [...(left?.files ?? []), ...all.filter((change): change is LocalFileChange => 'fileId' in change)],
      folders,
      since: left?.since ?? this.batchStart,
      had: Array.from(new Set([...(left?.had ?? []), ...this.batchHad]))
    }
  }

  async stop(): Promise<void> {
    this.stopped = true
    if (this.settleTimer) window.clearTimeout(this.settleTimer)
    if (this.allTimer) window.clearTimeout(this.allTimer)
    if (this.placesTimer) window.clearTimeout(this.placesTimer)
    for (const { timer } of this.rechecks.values()) window.clearTimeout(timer)
    this.rechecks.clear()
    this.early.clear()
    for (const unwatch of this.unwatch.splice(0)) unwatch()
    this.wakeMoot(true)
    this.wakeTold()
    for (const folderId of Array.from(this.open.keys())) await this.close(folderId)
  }

  // --- where things are ----------------------------------------------------------

  /** The innermost shared folder of this vault a path lies in. */
  placeOf(path: string): FolderPlace | null {
    let best: FolderPlace | null = null
    for (const { folderId, folder } of this.index.liveFolders()) {
      if (!inside(path, folder.path) || this.missing.has(folderId)) continue
      if (best && best.mount.length >= folder.path.length) continue
      best = { folderId, folder, mount: folder.path, rel: path.slice(folder.path.length + 1) }
    }
    return best
  }

  /** The live shared folder whose place is exactly this path - or that lies there on this device (`placeHere`). */
  folderAt(path: string): { folderId: string; folder: VaultFolder } | null {
    const live = this.index.liveFolders().filter(({ folderId }) => !this.missing.has(folderId))
    return live.find(({ folder }) => folder.path === path) ?? live.find(({ folderId, folder }) => this.placeHere(folderId, folder) === path) ?? null
  }

  /**
   * Where a shared folder lies on this device: where its record has it - or, called on another device what this one
   * cannot call it (`Team?` on Windows), where it last lay here, under the name it kept. Looked for at its record's place
   * alone, a folder renamed here was not told as moving and every share in it ended (audit 14, M1). Remembered, never
   * concluded from where its notes lie: one note of it kept in a private `Inbox` made that the shared folder, and what was
   * written there afterwards reached the others unasked (audit 15, M2). They only take a place away: with other things in
   * it and nothing of the folder it is a private one by now, begun in the empty folder left behind (audit 16, M1). Its
   * record's place for one that is not here.
   */
  private placeHere(folderId: string, folder: VaultFolder): string {
    const last = this.isFolder(folder.path) ? undefined : this.store.folderPlace(folderId)
    if (last === undefined || this.holdsAt(folderId, last) === 'others') return folder.path
    // Another shared folder's by now: whose it is, its record says.
    const taken = this.index.liveFolders().some((other) => {
      if (other.folderId === folderId) return false
      const at = this.isFolder(other.folder.path) ? other.folder.path : (this.store.folderPlace(other.folderId) ?? other.folder.path)
      return at === last || inside(at, last) || inside(last, at)
    })
    return taken ? folder.path : last
  }

  /** What lies at a place of this device: something of the shared folder, only other notes and files, or nothing. */
  private holdsAt(folderId: string, place: string): 'folder' | 'others' | 'nothing' {
    const came = this.cameFrom([...this.weighing, ...this.pending.values(), ...this.pendingFiles.values()])
    for (const [id, lay] of came) {
      const of = this.index.entry(id)?.folder ?? this.attachments?.entryOf(id)?.folder?.id
      if (of === folderId && inside(lay, place)) return 'folder'
    }
    // Asked about: it lay there, and only the person says where it is.
    if (this.missing.has(folderId)) return 'folder'
    if (this.liveIn(folderId).some(({ lay, gone }) => !gone && lay !== undefined && inside(lay, place))) return 'folder'
    const isOther = (of: string | undefined, path: string, lay: string | undefined): boolean =>
      of !== folderId && (inside(path, place) || (lay !== undefined && inside(lay, place)))
    const others =
      this.index.live().some(({ docId, entry }) => isOther(entry.folder, entry.path, came.get(docId) ?? this.store.lastAt(docId))) ||
      (this.attachments?.liveFiles() ?? []).some(({ fileId, entry }) =>
        isOther(entry.folder?.id, entry.path, came.get(fileId) ?? this.attachments?.lastAt(fileId))
      )
    return others ? 'others' : 'nothing'
  }

  /** Every shared folder's place on this device. */
  private placesHere(): Map<string, string> {
    return new Map(this.index.liveFolders().map(({ folderId, folder }) => [folderId, this.placeHere(folderId, folder)]))
  }

  /**
   * Remembers where each shared folder lies here (`placeHere`), for when another device calls it what this one cannot.
   * One that lies nowhere here any more, with nothing made here still to be weighed, is let go of: a folder made later
   * under that name is a private one, and so is one that holds only other things by now. Not while the person is asked
   * where it went (`Moves`): renamed while Obsidian was closed, it was then followed nowhere (audit 16, L1).
   */
  private rememberPlaces(): void {
    if (this.stopped) return
    const live = this.index.liveFolders()
    const settled = !this.isWeighing() && this.weighing.length === 0
    for (const { folderId, folder } of live) {
      if (this.missing.has(folderId)) continue
      const last = this.store.folderPlace(folderId)
      if (this.isFolder(folder.path)) this.store.setFolderPlace(folderId, folder.path)
      else if (settled && last !== undefined) {
        const holds = this.holdsAt(folderId, last)
        if (holds === 'others' || (holds === 'nothing' && !this.isFolder(last))) this.store.setFolderPlace(folderId, undefined)
      }
    }
    if (this.started) this.store.keepFolderPlaces(new Set(live.map(({ folderId }) => folderId)))
  }

  /** A folder made here, by hand or for a note that came: a shared one accepted lies here from then on. */
  onFolderMade(path: string): void {
    if (this.index.liveFolders().some(({ folder }) => folder.path === path)) this.rememberPlaces()
  }

  /** What the index calls the folder at a path of this device: another name only for a shared folder that kept its own here. */
  private namedAt(path: string): string {
    return this.folderAt(path)?.folder.path ?? path
  }

  /** Where the shared folders of this vault lie on this device, for their marks in the explorer. */
  marks(): Array<{ path: string; own: boolean }> {
    const places = this.placesHere()
    return this.index
      .liveFolders()
      .filter(({ folderId }) => !this.missing.has(folderId))
      .map(({ folderId, folder }) => ({ path: places.get(folderId) ?? folder.path, own: !folder.owner }))
  }

  /**
   * A note or file put into a shared folder that lies here under another name: by the index it is in a folder of that
   * name, which nobody shares. Said, once a folder: before, nothing did (audit 14, L3). The first one put where nothing of
   * the shared folder was left makes it this vault's own, which is said too.
   */
  private sayOtherName(path: string): void {
    for (const { folderId, folder } of this.index.liveFolders()) {
      const here = this.isFolder(folder.path) || this.missing.has(folderId) ? undefined : this.store.folderPlace(folderId)
      if (here === undefined || !inside(path, here)) continue
      const emptied = this.holdsAt(folderId, here) === 'others'
      const told = `${folderId}:${emptied ? 'emptied' : 'kept'}`
      if (this.toldOtherName.has(told) || (!emptied && this.placeHere(folderId, folder) !== here)) continue
      this.toldOtherName.add(told)
      log.info(`${path}: not in the shared folder ${folder.path}, which lies here as ${here}`)
      this.news({ kind: 'other-name', path, folderPath: folder.path, here, emptied })
      return
    }
  }

  // --- gone from its place while Mycel was not running (`Moves`, docs/MOVES.md) ---------
  // The person says where a shared folder is, once and as a whole, and it is carried out as said. Concluded from what they
  // said of its notes one by one, each round of auditing found another order of answers that ended its share.

  /** Where a shared folder lay on this device, as far as it knows: one still asked about, where it was gone from. */
  layAt(folderId: string): string | null {
    const folder = this.index.folder(folderId)
    return folder ? (this.store.askedPlace(folderId) ?? this.placeOnRecord(folderId, folder)) : null
  }

  private placeOnRecord(folderId: string, folder: VaultFolder): string {
    return this.isFolder(folder.path) ? folder.path : (this.store.folderPlace(folderId) ?? folder.path)
  }

  /** Asked about: nothing on this device lies in it until answered. `lay`: where it lay, null once it is not asked about any more. */
  setMissing(folderId: string, lay: string | null): void {
    if (lay === null) this.missing.delete(folderId)
    else this.missing.add(folderId)
    this.store.setAskedPlace(folderId, lay ?? undefined)
  }

  /** A shared folder whose name changed by its letters' case alone while Mycel was not running: the same place to most devices. */
  recased(folderId: string, to: string): void {
    const old = this.index.folder(folderId)?.path
    if (old === undefined || old === to) return
    this.moveWhole(folderId, to)
    this.store.setFolderPlace(folderId, to)
    log.info(`${old}: the shared folder is called ${to} here since Mycel last ran; so it is everywhere now`)
  }

  /**
   * The person said where it is: its record moves there with the place of every note and file in it, before any file is
   * taken for one (`DocStore.foundAt`) - nothing is left to be told as moving. Returns why not, or null.
   */
  movedTo(folderId: string, to: string): string | null {
    const folder = this.index.folder(folderId)
    if (!folder || folder.endedAt || folder.leftAt) return 'it is no longer shared'
    const old = folder.path
    if (to !== old) {
      const there = this.index.liveFolders().find((other) => other.folderId !== folderId && other.folder.path === to)
      if (there && !this.missing.has(there.folderId)) return `another shared folder lies at ${to}`
      // Gone from there itself, and still asked about: under a free name until answered, on every device. Two records at
      // one place made the two folders one, and what was written for the one's people went to the other's (audit 17, M3).
      if (there) {
        this.moveWhole(there.folderId, this.freeFolderPath(to))
        this.store.setFolderPlace(there.folderId, undefined)
      }
      this.moveWhole(folderId, to, true)
      // Shared folders in it go along, but for those asked about themselves.
      for (const inner of this.index.liveFolders()) {
        if (inside(inner.folder.path, old) && !this.missing.has(inner.folderId) && !this.isFolder(inner.folder.path)) {
          this.moveWhole(inner.folderId, `${to}${inner.folder.path.slice(old.length)}`, true)
        }
      }
    } else this.moveWhole(folderId, to, true)
    this.setMissing(folderId, null)
    this.saidGone.delete(folderId)
    this.placed.add(folderId)
    this.rememberPlaces()
    log.info(`${old}: the shared folder is at ${to}, the person said`)
    return null
  }

  /** `placed`: the person said it is there. */
  private moveWhole(folderId: string, to: string, placed = false): void {
    const folder = this.index.folder(folderId)
    if (!folder) return
    const now = Date.now()
    this.index.setFolder(folderId, { ...folder, path: to, updatedAt: now, ...(placed ? { placedAt: now } : {}) })
    for (const { docId, entry } of this.index.live()) {
      if (entry.folder === folderId && inside(entry.path, folder.path)) this.index.rename(docId, `${to}${entry.path.slice(folder.path.length)}`)
    }
    for (const { fileId, entry } of this.attachments?.liveFiles() ?? []) {
      if (entry.folder?.id === folderId && inside(entry.path, folder.path)) this.attachments?.renameFromFolder(fileId, `${to}${entry.path.slice(folder.path.length)}`)
    }
  }

  /** The person said it is still where it was: a folder is there again, for what comes back. False: none can be. */
  async staysAt(folderId: string): Promise<boolean> {
    const folder = this.index.folder(folderId)
    if (!folder) return false
    // Not where it was asked about: another folder the person placed there may have made it leave that place (`movedTo`).
    if (!(await this.store.makeFolder(this.placeOnRecord(folderId, folder))) && !(await this.store.makeFolder(folder.path))) return false
    this.setMissing(folderId, null)
    this.saidGone.delete(folderId)
    this.rememberPlaces()
    return true
  }

  /**
   * The person said it was deleted: `remove` deletes what this vault still has of it, and its share ends - someone
   * else's is left. False, with nothing done, while the server cannot be reached.
   */
  async deletedWhole(folderId: string, remove: () => Promise<void>): Promise<boolean> {
    if (!(await this.ready(folderId))) return false
    // Kept should the server fail now: a note's delete would be taken for one meant for everyone.
    this.saidGone.add(folderId)
    await remove()
    await this.folderGone(folderId)
    this.setMissing(folderId, null)
    this.saidGone.delete(folderId)
    return true
  }

  /** The shared folders this vault owns. */
  ownFolderIds(): string[] {
    return this.index
      .liveFolders()
      .filter(({ folder }) => !folder.owner)
      .map(({ folderId }) => folderId)
  }

  mayWrite(folder: VaultFolder): boolean {
    return !folder.owner || folder.role === 'write'
  }

  /**
   * The folder a missing note is created in on the server - one this account may write in, and only the one the index
   * has the note in: a note made in a folder has it from its creation on (`created`, sent in the same frame), a note
   * copied in from before its handle opens (`copyIn`). By its place, a note a scan found there went to the folder's
   * owner before anyone was asked, and answered "move it back out" never synced again (audit 4, M1) - and a list of
   * found notes held in memory forgot it at a restart before the room was made (audit 5, L2).
   */
  roomFolder(_docId: string, entry: IndexEntry | undefined): string | null {
    if (!entry) return null
    const folderId = entry.folder
    const folder = folderId ? this.index.folder(folderId) : undefined
    if (!folderId || !folder || folder.endedAt || folder.leftAt || !this.mayWrite(folder)) return null
    // Someone else's note lying in the folder stays theirs.
    if (entry.owner && entry.owner !== (folder.owner ?? this.keys.accountId)) return null
    return folderId
  }

  folderEpoch(folderId: string): number {
    return this.socket.epochOf(folderRoom(folderId))
  }

  /** The folder's epoch as the server has it now. */
  async currentEpoch(folderId: string): Promise<number> {
    return (await this.api.folderState(folderId)).epoch
  }

  private idScheme(path: string): IdScheme | null {
    const place = this.placeOf(path)
    if (!place || !this.mayWrite(place.folder)) return null
    return {
      derive: async (generation) => {
        const key = await this.keys.folderIdKey(place.folderId, this.folderEpoch(place.folderId))
        return key ? deriveDocId(key, place.rel, generation) : null
      },
      taken: (docId) => this.open.get(place.folderId)?.index.has(docId) ?? false
    }
  }

  private isFolder(path: string): boolean {
    return this.app.vault.getAbstractFileByPath(path) instanceof TFolder
  }

  /**
   * Whether a path holds anything - a file, or a note this vault knows there -, also as a case-insensitive device
   * sees it (audit 2, L10). `except`: the note's own path, when it moves by its case alone.
   */
  private taken(path: string, except?: string): boolean {
    if (this.index.pathTaken(path, except)) return true
    // Not by a file about to go: a note new in the folder where one was just deleted came to its members as "X 2".
    return vaultHolds(this.app.vault, path, except) && !this.store.movedOn(path) && !this.attachments?.movedOn(path)
  }

  /** The path itself, or the first free one next to it - a file keeping its extension. */
  private freePlace(path: string): string {
    if (!this.taken(path)) return path
    const dot = path.lastIndexOf('.')
    const split = dot > path.lastIndexOf('/') + 1 ? dot : path.length
    const stem = path.slice(0, split)
    const extension = path.slice(split)
    let candidate = `${stem} 2${extension}`
    for (let n = 3; this.taken(candidate); n += 1) candidate = `${stem} ${n}${extension}`
    return candidate
  }

  private freeFolderPath(path: string): string {
    // An empty folder is free: what a folder deleted on another device of this
    // account leaves behind here - the same folder shared again took "X 2".
    const used = (candidate: string): boolean => {
      const there = vaultFind(this.app.vault, candidate)
      const empty = there instanceof TFolder && !this.app.vault.getFiles().some((file) => inside(file.path, there.path))
      return (there !== null && !empty) || this.index.liveFolders().some(({ folder }) => pathKey(folder.path) === pathKey(candidate))
    }
    if (!used(path)) return path
    let candidate = `${path} 2`
    for (let n = 3; used(candidate); n += 1) candidate = `${path} ${n}`
    return candidate
  }

  // --- the folder rooms ----------------------------------------------------------

  private async openAll(): Promise<void> {
    if (this.stopped) return
    const live = new Set(this.index.liveFolders().map(({ folderId }) => folderId))
    for (const folderId of live) if (!this.open.has(folderId)) void this.opened(folderId)
    for (const folderId of Array.from(this.open.keys())) if (!live.has(folderId)) await this.close(folderId)
  }

  /** The folder's document, kept on the device and joined to its room. */
  private opened(folderId: string): Promise<OpenFolder | null> {
    const open = this.open.get(folderId)
    if (open) return Promise.resolve(open)
    const pending = this.opening.get(folderId)
    if (pending) return pending
    const opening = this.openFolder(folderId).finally(() => this.opening.delete(folderId))
    this.opening.set(folderId, opening)
    return opening
  }

  private async openFolder(folderId: string): Promise<OpenFolder | null> {
    const folder = this.index.folder(folderId)
    if (!folder || folder.endedAt || folder.leftAt || this.stopped) return null
    const index = new FolderIndex(folderId)
    const local = this.openLocal(`mycel/${this.keys.vaultId}/fld-${folderId}`, index.doc)
    await local.whenSynced
    const cursor = await LocalCursor.load(local)
    const still = this.index.folder(folderId)
    if (this.stopped || !still || still.endedAt || still.leftAt) {
      await cursor.flush()
      await local.destroy()
      index.destroy()
      return null
    }
    const opened: OpenFolder = { index, local, cursor }
    this.open.set(folderId, opened)
    this.fresh.add(folderId)
    void this.socket.register(folderRoom(folderId), index.doc, {
      crypto: this.keys.folderRoomCrypto(folderId, folder.owner ?? null),
      cursor,
      create: !folder.owner,
      readOnly: !this.mayWrite(folder)
    })
    index.onChange(() => {
      this.wakeMoot()
      void this.schedule(folderId)
    })
    void this.schedule(folderId)
    return opened
  }

  private async close(folderId: string): Promise<void> {
    const opened = this.open.get(folderId)
    if (!opened) return
    this.open.delete(folderId)
    this.socket.unregister(folderRoom(folderId))
    await opened.cursor.flush()
    await opened.local.destroy()
    opened.index.destroy()
  }

  /** Whether the folder's document is what the server has: nothing is decided against one it never sent. */
  private async ready(folderId: string): Promise<OpenFolder | null> {
    const opened = await this.opened(folderId)
    if (!opened) return null
    const room = folderRoom(folderId)
    if (this.socket.isSynced(room)) return opened
    const synced = await Promise.race([
      this.socket.whenSynced(room).then(() => true),
      delay(this.options.syncTimeoutMs).then(() => false)
    ])
    return synced ? opened : null
  }

  /** One pass per folder at a time; a pass asked for meanwhile runs after it. */
  schedule(folderId: string): Promise<void> {
    const previous = this.work.get(folderId) ?? Promise.resolve()
    const next = previous.then(() => this.reconcile(folderId)).catch((error: unknown) => log.error('following a shared folder failed', error))
    this.work.set(folderId, next)
    return next
  }

  /** Waits until every folder's pending pass is done - and the decisions about local changes. */
  async settled(): Promise<void> {
    await this.deciding
    await Promise.all(Array.from(this.work.values()))
  }

  // --- from the folder into the vault ----------------------------------------------

  /**
   * Brings the vault in line with the folder's document: notes new in it
   * come in, renames follow where the note still lies where the folder had
   * it, a delete for everyone is applied as a delete from another device.
   */
  private async reconcile(folderId: string): Promise<void> {
    if (this.stopped || !this.store.ready) return
    // While this device's own moves and deletes settle, the folder may be
    // between two places: a note coming in now would land at the old one and
    // bring the folder back there.
    if (this.isWeighing()) {
      this.later.add(folderId)
      return
    }
    const opened = await this.ready(folderId)
    const back = opened ? await this.givenAgain(folderId, opened.index) : new Set<string>()
    const folder = this.index.folder(folderId)
    if (this.stopped || !opened || !folder || folder.endedAt || folder.leftAt) return
    const fi = opened.index
    const mount = folder.path
    const write = this.mayWrite(folder)
    const me = this.keys.accountId
    if (!folder.owner && !fi.name) fi.setName(baseName(mount))
    if (write) this.deleteEarly(folderId, fi)

    const listed = fi.all().filter(({ docId, entry }) => {
      if (this.pending.has(docId) || this.asking.has(docId)) return false
      // Written by anyone who may write in the folder: a path that climbs out
      // of it, names something hidden or is no note would put their text anywhere here.
      if (isNotePath(entry.path) && portablePathProblem(entry.path) === null) return true
      this.refusePath(folderId, docId, entry.path)
      return false
    })
    // What is gone first, then what goes by another name: either's place may be another one's by now.
    for (const { docId, entry } of listed) {
      const known = this.index.entry(docId)
      if (entry.leftAt || !entry.deletedAt || !known || known.deletedAt || known.folder !== folderId) continue
      // Changed here after it was deleted elsewhere: it stays, for everyone. Taken over from the folder is no such
      // change: a device new to it brought back what was deleted at that moment (1.1.19).
      if (write && changedAt(known.updatedAt, known.followed) > entry.deletedAt) fi.revive(docId, this.relOf(known.path, mount) ?? entry.path, me)
      else this.index.markDeleted(docId)
    }
    const live = listed.filter(({ docId, entry }) => !entry.leftAt && !entry.deletedAt && !this.isDeclined(folderId, docId))
    this.followNames(folderId, folder, fi, live)
    for (const { docId, entry } of live) {
      const known = this.index.entry(docId)
      const target = joinPath(mount, entry.path)
      // Asked note by note, and another device of the account may have taken it in meanwhile: taken in once more, it was
      // `A 2.md` everywhere (audit 21, L1).
      if (!known || (back.has(docId) && known.forkedTo)) {
        this.index.adopt(docId, this.freePlace(target), {
          shared: true,
          owner: folder.owner,
          role: folder.role,
          folder: folderId,
          folderPath: entry.path,
          folderWrite: fi.noteWrite(docId),
          said: entry.updatedAt
        })
        continue
      }
      if (known.forkedTo || known.purgedAt) continue
      // Where the vault index has the note in the folder comes apart from the
      // folder's document: another device of this account renamed it there,
      // and its frame for the folder is still on its way here. Taken for the
      // folder's word, the older document moved the note back on every device
      // of the account.
      if (known.folder === folderId && known.folderWrite && !fi.holds(known.folderWrite)) continue
      // A note this vault knows is the folder's to move, revive or re-own only
      // when it is in this folder - or the folder owner's own note, shared on
      // its own, now joining it. Anyone in a folder could otherwise name any
      // note they know the id of - one this account shared with them - and
      // take it over here: hand it to the folder's owner, then delete it for
      // everyone.
      if (known.folder !== folderId && !(folder.owner && known.owner === folder.owner && known.folder === undefined)) {
        this.refuseForeign(folderId, docId)
        continue
      }
      if (known.deletedAt) {
        // Restored in the folder - or a delete here that was never decided on.
        if (this.undecided(folderId, known.deletedAt, known.deciding)) continue
        this.index.revive(docId, this.freePlace(target))
        this.index.setFolderOf(docId, { id: folderId, path: entry.path, owner: folder.owner, role: folder.role, said: entry.updatedAt })
        continue
      }
      const following = known.folderPath === undefined ? known.path === target : known.path === joinPath(mount, known.folderPath)
      if (known.folder !== folderId || known.folderPath !== entry.path || (folder.owner && known.role !== this.roleOf(known, folder))) {
        const said = Math.max(entry.updatedAt, changedAt(known.updatedAt, known.followed))
        // Another note of the folder has its place here: it follows once that one went (`followNames`).
        const waits = following && known.path !== target && known.folderPath !== undefined && this.taken(target, known.path) && this.heldInFolder(folderId, target)
        if (waits && known.role === this.roleOf(known, folder)) continue
        if (following && known.path !== target && !this.taken(target, known.path)) this.index.rename(docId, target)
        this.index.setFolderOf(docId, {
          id: folderId,
          path: waits ? known.folderPath as string : entry.path,
          owner: folder.owner,
          role: this.roleOf(known, folder),
          write: waits ? known.folderWrite : fi.noteWrite(docId),
          said
        })
      }
    }
    if (this.files) {
      const waits = {
        pending: (fileId: string): boolean => this.pendingFiles.has(fileId),
        undecided: (deletedAt: number, deciding?: boolean): boolean => this.undecided(folderId, deletedAt, deciding)
      }
      await this.files.reconcile(folderId, folder, fi, waits, await this.membersOf(folderId, folder))
    }
    // Asked about: none of its notes lies in it, and none left it.
    if (this.missing.has(folderId)) return
    const first = this.fresh.delete(folderId)
    if (!write) return
    this.tellForgotten(folderId, fi)
    this.checkStrays(folderId, folder, fi, first)
  }

  /**
   * The notes of a folder that go by another name in it by now: in rounds, as one's new name may still be another's old one
   * here, and those that swapped names at once. Taken as they were listed, the first found its place held, counted as
   * followed all the same, and kept its old name here for good - and what was new at a name given up came in as `Plan 2.md`
   * (1.1.21).
   */
  private followNames(folderId: string, folder: VaultFolder, fi: FolderIndex, live: Array<{ docId: string; entry: FolderNote }>): void {
    const waiting = live.flatMap(({ docId, entry }) => {
      const known = this.index.entry(docId)
      if (!known || known.deletedAt || known.folder !== folderId || known.folderPath === undefined || known.folderPath === entry.path) return []
      if (known.folderWrite && !fi.holds(known.folderWrite)) return []
      // Put elsewhere here: it stays there.
      if (known.path !== joinPath(folder.path, known.folderPath)) return []
      const said = Math.max(entry.updatedAt, changedAt(known.updatedAt, known.followed))
      const follow = (): void => {
        this.index.rename(docId, joinPath(folder.path, entry.path))
        this.index.setFolderOf(docId, { id: folderId, path: entry.path, owner: folder.owner, role: this.roleOf(known, folder), write: fi.noteWrite(docId), said })
      }
      return [{ from: known.path, to: joinPath(folder.path, entry.path), follow }]
    })
    renameNames(waiting, (to, from) => this.taken(to, from), (act) => this.index.together(act))
  }

  /**
   * Notes of someone else's folder whose share with this account ended, and that it may read again: the person was given the
   * folder a second time, or its owner took a note out and put it back, here or in another folder. Each comes in as a note
   * new to this vault, beside the copy kept, as one shared on its own again does. Left out as ended for good, the folder
   * given again stayed empty (1.1.21).
   * Asked of the server: the folder may still name a note whose share ended a moment ago.
   */
  private async givenAgain(folderId: string, fi: FolderIndex): Promise<Set<string>> {
    const back = new Set<string>()
    const owner = this.index.folder(folderId)?.owner
    if (!owner) return back
    for (const { docId } of fi.live()) {
      const known = this.index.entry(docId)
      if (!known?.forkedTo || known.purgedAt || known.owner !== owner || this.isDeclined(folderId, docId)) continue
      try {
        await this.api.members(docId)
        if (this.index.entry(docId)?.forkedTo) back.add(docId)
      } catch (error) {
        // Not reachable: asked with the next pass, for this one and the rest.
        if (!(error instanceof ApiError)) break
        log.debug(`${known.path}: named by the shared folder ${folderId}, and not to be read: ${error.message}`)
      }
    }
    return back
  }

  /** Whether a live note of a folder has a path here, by its letters regardless of case. */
  private heldInFolder(folderId: string, path: string): boolean {
    return this.index.live().some(({ entry }) => entry.folder === folderId && pathKey(entry.path) === pathKey(path))
  }

  /**
   * What was deleted here while the folder's document did not name it yet, deleted there now. A folder just shared is
   * known from the vault's index first; marked in a document without the note, the delete said nothing, and another device
   * of the account brought the note back for everyone (audit 17, L4).
   */
  private deleteEarly(folderId: string, fi: FolderIndex): void {
    for (const [inFolder, early] of this.early) {
      if (early.folderId !== folderId) continue
      const note = early.kind === 'note'
      if (!(note ? fi.note(inFolder) : fi.file(inFolder))) continue
      this.early.delete(inFolder)
      // Restored here meanwhile: it stays.
      if (!(note ? this.index.entry(early.id)?.deletedAt : this.attachments?.entryOf(early.id)?.deletedAt)) continue
      if (note) fi.markDeleted(inFolder, this.keys.accountId)
      else fi.markFileDeleted(inFolder, this.keys.accountId)
    }
  }

  private readonly refused = new Set<string>()

  /** A note the folder names under a path no vault may hold: left out, and said once. */
  private refusePath(folderId: string, docId: string, path: unknown): void {
    const key = `${folderId}:${docId}:${String(path)}`
    if (this.refused.has(key)) return
    this.refused.add(key)
    log.error(`a shared folder names a note at ${JSON.stringify(String(path))}: ${portablePathProblem(path) ?? 'not a note'}; left out`)
  }

  /** The folder names a note of this vault's that is not in it: left alone, and said once. */
  private refuseForeign(folderId: string, docId: string): void {
    const key = `${folderId}:${docId}:foreign`
    if (this.refused.has(key)) return
    this.refused.add(key)
    log.error(`a shared folder names ${docId}, a note of this vault that is not in it; left alone`)
  }

  /**
   * A delete in the vault index that the folder does not know of: the device
   * it was made on may still be weighing it (invariant 29) - this one would
   * otherwise bring the note back before that one says it is gone for
   * everyone. Undone only once it had time; the folder's pass comes back then.
   * `deciding`: that device said it has yet to tell the folder.
   */
  private undecided(folderId: string, deletedAt: number, deciding = false): boolean {
    const at = deletedAt + (deciding ? LEFT_OPEN_MS : this.options.decideMs)
    const wait = at - Date.now()
    if (wait <= 0) return false
    const before = this.rechecks.get(folderId)
    if (before && before.at <= at) return true
    if (before) window.clearTimeout(before.timer)
    const timer = window.setTimeout(() => {
      this.rechecks.delete(folderId)
      void this.schedule(folderId)
    }, wait + 50)
    this.rechecks.set(folderId, { timer, at })
    return true
  }

  /** Who is in one of this vault's folders - asked of the server at most once a minute; null for someone else's folder. */
  private async membersOf(folderId: string, folder: VaultFolder): Promise<Set<string> | null> {
    if (folder.owner) return null
    const cached = this.memberCache.get(folderId)
    if (cached && Date.now() - cached.at < 60_000) return cached.accounts
    try {
      const state = await this.api.folderState(folderId)
      const accounts = new Set(state.members.map((member) => member.account))
      this.memberCache.set(folderId, { at: Date.now(), accounts })
      return accounts
    } catch {
      return null
    }
  }

  private fileDeclinedKey(folderId: string, file: string): string {
    return `folderfile:${folderId}:${file}`
  }

  private relOf(path: string, mount: string): string | null {
    return inside(path, mount) ? path.slice(mount.length + 1) : null
  }

  /** Someone else's folder: its role, or - for a note shared on its own as well - the higher of the two. */
  private roleOf(entry: IndexEntry, folder: VaultFolder): ShareRole | undefined {
    if (!folder.owner) return undefined
    if (entry.folder !== undefined || !entry.owner) return folder.role
    return entry.role === 'write' || folder.role === 'write' ? 'write' : 'read'
  }

  /**
   * Notes the folder and this vault disagree about with nobody deciding:
   * asked about, never guessed. A note of this account's own lying in the
   * folder without being in it was moved in - on another device of the
   * account, or before a crash. A note of the owner's that is in the folder
   * but lies outside it can only be a crash between its move and the
   * decision, so that is looked for once, when the folder opens: while
   * another device of the owner moves the folder, its notes lie outside for
   * a moment.
   */
  private checkStrays(folderId: string, folder: VaultFolder, fi: FolderIndex, first: boolean): void {
    const mount = folder.path
    // Placed here by the person's word a moment ago (`movedTo`): this device asks about what else lies there, at once.
    const asks = this.placed.delete(folderId)
    // Any other device of the account leaves it to that one, whenever the note was last written.
    const waits = (updatedAt: number): boolean => !asks && this.undecided(folderId, Math.max(updatedAt, folder.placedAt ?? 0))
    // A note that carries on a former note of the folder - its share ended - is
    // not a note moved in.
    const forks = this.index.forks()
    // What lay in the folder when it was shared goes in with the share, which
    // may still be at it here or on another device: never a note moved in.
    const before = (updatedAt: number): boolean => this.cameWithShare(folder, updatedAt)
    for (const { docId, entry } of this.index.live()) {
      if (this.pending.has(docId) || this.asking.has(docId) || this.dismissed.has(docId) || forks.has(docId) || before(entry.updatedAt)) continue
      const waitsFor = this.waiting.get(docId)
      if (waitsFor === folderId) {
        this.recheckWaiting(folderId)
        continue
      }
      // Let go only once it no longer lies in the folder it waits for: cleared by every other folder's pass, it was told
      // about again at nearly every change of a vault with two shared folders (audit 10, L3).
      if (waitsFor !== undefined && this.placeOf(entry.path)?.folderId !== waitsFor) this.waiting.delete(docId)
      const there = inside(entry.path, mount) && this.placeOf(entry.path)?.folderId === folderId
      if (there && !entry.folder && !entry.owner && !fi.isIn(docId) && !this.store.isExcluded(entry.path)) {
        // Moved in a moment ago on another device of the account: that device asks, as a
        // delete is left to its device. Asked here too, it was copied into the folder twice
        // (0.9.11); after a crash this device asks once the moment has passed.
        if (waits(entry.updatedAt)) continue
        void this.askMoveIn(this.placeOf(entry.path) as FolderPlace, docId, null).catch((error: unknown) => log.error(`${entry.path}: asking about it failed`, error))
      } else if (first && !folder.owner && entry.folder === folderId && !there) {
        const note = fi.note(docId)
        if (note && !note.leftAt && !note.deletedAt) void this.askOutside(folderId, docId, entry.path)
      }
    }
    // A file is published from the device it was created on, a moment after
    // the vault index names it: another device of the account takes one lying
    // in the folder without being in it for moved in only when it starts.
    if (!(first || asks) || !this.attachments?.isReady) return
    for (const { fileId, entry } of this.attachments.liveFiles()) {
      const key = `file:${fileId}`
      if (entry.folder || entry.via || before(entry.updatedAt) || this.pendingFiles.has(fileId) || this.asking.has(key) || this.dismissed.has(key)) continue
      const place = this.placeOf(entry.path)
      if (place?.folderId !== folderId || this.attachments.isExcluded(entry.path)) continue
      // Taken out of the folder by its owner, and kept here: nobody moved it in (audit 21, O2).
      if (folder.owner && fi.allFiles().some(({ entry: listed }) => listed.leftAt !== undefined && listed.path === place.rel)) continue
      if (folder.placedAt !== undefined && waits(entry.updatedAt)) {
        // Looked at again once that moment passed.
        this.fresh.add(folderId)
        continue
      }
      void this.askMoveInFile(place, fileId, null)
    }
  }

  /**
   * Whether something in a shared folder lay in it when it was shared, by when it was last written. Not since the person said
   * the folder is where private things lay: older than the share or not, they were never part of it (audit 18, L1).
   */
  private cameWithShare(folder: VaultFolder, updatedAt: number): boolean {
    return folder.placedAt === undefined && folder.sharedAt !== undefined && updatedAt <= folder.sharedAt
  }

  private beginBatch(): void {
    if (this.pending.size > 0 || this.pendingFiles.size > 0) return
    this.batchStart = Date.now()
    this.batchHad = new Set([
      ...this.index.live().flatMap(({ docId, entry }) => (entry.folder ? [docId] : [])),
      ...(this.attachments?.liveFiles() ?? []).flatMap(({ fileId, entry }) => (entry.folder ? [fileId] : []))
    ])
  }

  // --- from the vault into the folder ----------------------------------------------

  private onLocal(change: LocalChange): void {
    if (change.kind === 'created') {
      if (this.stopped) return
      this.arrived.set(change.docId, Date.now())
      if (!this.created(change)) return
    }
    this.beginBatch()
    this.gather(this.pending, change.docId, change)
    if (change.kind === 'deleted' && this.pending.has(change.docId) && this.decidesHere(this.index.entry(change.docId)?.folder)) this.index.setDeciding(change.docId, true)
    this.scheduleDecide()
    if (change.kind === 'renamed' && !this.stopped) this.askEarly(change)
  }

  /** Whether a delete in a folder is one for everyone in it, which this device is to tell. */
  private decidesHere(folderId: string | undefined): boolean {
    const folder = folderId ? this.index.folder(folderId) : undefined
    return folder !== undefined && !folder.endedAt && !folder.leftAt && this.mayWrite(folder)
  }

  /** One more change of a note or file whose changes are still to be weighed: they count as one. */
  private gather<C extends LocalChange | LocalFileChange>(pending: Map<string, C>, id: string, change: C): void {
    const before = pending.get(id)
    if (before?.kind === 'renamed' && change.kind === 'renamed') pending.set(id, { ...change, from: before.from, lay: before.lay, ...madeIn(before) })
    // New, and the folder not told yet: told where it is by then, and never of one gone again.
    else if (before?.kind === 'created' && change.kind === 'renamed' && this.placeOf(before.path)?.folderId === this.placeOf(change.to)?.folderId) {
      pending.set(id, { ...before, path: change.to })
    } else if (before?.kind === 'created' && change.kind === 'deleted') pending.delete(id)
    // With its folder, say: that one's place is another by now, and the note is told it as new there (`renamed`).
    else pending.set(id, before?.kind === 'created' && change.kind === 'renamed' ? { ...change, ...madeIn(before) } : change)
  }

  /**
   * Whether a place is one something here was deleted at, or renamed from, with its folder not told yet. What is new there
   * goes into the folder after that: told at once, the folder had two at one name, and everyone else put the new one beside
   * the old, as `Plan 2.md`, for good (audit 19, L2).
   */
  private isGivenUp(path: string): boolean {
    const key = pathKey(path)
    return [...this.untold, ...this.pending.values(), ...this.pendingFiles.values()].some((change) =>
      this.givesUp(change).some((place) => place !== undefined && pathKey(place) === key)
    )
  }

  /** Where something deleted or renamed here lay, and where its folder still has it: renamed first, its delete names only the last place. */
  private givesUp(change: LocalChange | LocalFileChange): Array<string | undefined> {
    if (change.kind === 'created') return []
    const lay = change.kind === 'deleted' ? [change.path] : [change.from, change.lay]
    if ('docId' in change) {
      const entry = this.index.entry(change.docId)
      return [...lay, this.placeIn(entry?.folder, entry?.folderPath)]
    }
    const link = this.attachments?.entryOf(change.fileId)?.folder
    return [...lay, link && this.placeIn(link.id, this.attachments?.folderBase(link.id, link.file)?.path)]
  }

  private placeIn(folderId: string | undefined, rel: string | undefined): string | undefined {
    const folder = folderId === undefined ? undefined : this.index.folder(folderId)
    return folder && rel !== undefined ? joinPath(folder.path, rel) : undefined
  }

  /**
   * Waits until the folder was told what gave a place up here (`isGivenUp`). Something moved there from outside and shared
   * at once went in first, and was `Plan 2.md` for everyone else for good.
   */
  private async untilTold(path: string): Promise<void> {
    while (!this.stopped && this.isGivenUp(path)) await new Promise<void>((resolve) => this.toldWaiters.add(resolve))
  }

  private wakeTold(): void {
    const waiters = Array.from(this.toldWaiters)
    this.toldWaiters.clear()
    for (const wake of waiters) wake()
  }

  /**
   * A note moved into a shared folder from outside it is asked about at once,
   * not once the move's events settled: it cannot be part of the folder
   * itself moving, which moves only notes already in it - and waiting for
   * that made the window come seconds after the note was dropped there.
   */
  private askEarly(change: Extract<LocalChange, { kind: 'renamed' }>): void {
    const entry = this.index.entry(change.docId)
    const to = this.placeOf(change.to)
    if (!entry || entry.deletedAt || entry.folder || !to || this.placeOf(change.from)?.folderId === to.folderId) return
    this.askedEarly.add(change.docId)
    this.ask(to, change)
  }

  private onLocalFile(change: LocalFileChange): void {
    if (change.kind === 'created') {
      if (this.stopped) return
      this.arrived.set(change.fileId, Date.now())
      const place = this.placeOf(change.path)
      if (change.found || !place || !this.mayWrite(place.folder) || !this.isGivenUp(change.path)) {
        void this.createdFile(change).catch((error: unknown) => log.error(`${change.path}: sharing it in its folder failed`, error))
        return
      }
      this.beginBatch()
      this.gather(this.pendingFiles, change.fileId, { ...change, madeIn: place.folderId })
      this.scheduleDecide()
      return
    }
    this.beginBatch()
    this.gather(this.pendingFiles, change.fileId, change)
    if (change.kind === 'deleted' && this.pendingFiles.has(change.fileId) && this.decidesHere(this.attachments?.entryOf(change.fileId)?.folder?.id)) {
      this.attachments?.setDeciding(change.fileId, true)
    }
    this.scheduleDecide()
    if (change.kind !== 'renamed' || this.stopped) return
    // Asked at once, as a note is (`askEarly`).
    const entry = this.attachments?.entryOf(change.fileId)
    const to = this.placeOf(change.to)
    if (!entry || entry.deletedAt || entry.folder || !to || this.placeOf(change.from)?.folderId === to.folderId) return
    // Made in a shared folder a moment ago: `renamedFile` says whose it is once the events settled - the folder may be what moved.
    const made = this.pendingFiles.get(change.fileId)
    if (made?.kind === 'renamed' && made.madeIn !== undefined) return
    this.askedEarly.add(`file:${change.fileId}`)
    this.ask(to, change)
  }

  /** A file new on this device: in a folder this account writes in, it goes into the folder at once - found by a scan, once asked (audit 3, H4). */
  private async createdFile(change: Extract<LocalFileChange, { kind: 'created' }>): Promise<void> {
    const place = this.placeOf(change.path)
    if (!place) this.sayOtherName(change.path)
    if (!place || !this.files) return
    if (change.found) {
      await this.askMoveInFile(place, change.fileId, null)
      return
    }
    const { folderId, folder } = place
    if (!this.mayWrite(folder)) {
      if (!this.toldReader.has(folderId)) {
        this.toldReader.add(folderId)
        this.news({ kind: 'stays-yours', folderPath: folder.path, path: change.path })
      }
      return
    }
    const opened = await this.ready(folderId)
    if (opened) await this.files.publish(folderId, opened.index, change.fileId, place.rel)
  }

  /** Obsidian renamed a folder: a shared folder's place follows at once. */
  onFolderRenamed(from: string, to: string): void {
    if (this.stopped) return
    this.followFolderRename(from, to, this.placesHere())
    this.folderEvents.push({ kind: 'renamed', from, to })
    this.scheduleDecide()
  }

  /** Obsidian deleted a folder: weighed with the deletes of its notes. */
  onFolderDeleted(path: string): void {
    if (this.stopped) return
    this.folderEvents.push({ kind: 'deleted', path })
    this.scheduleDecide()
  }

  /** A folder renamed: the shared folders at it or in it move. One that lies here under another name than its record's (`here`) takes that. */
  private followFolderRename(from: string, to: string, here?: Map<string, string>): void {
    for (const { folderId, folder } of this.index.liveFolders()) {
      if (this.missing.has(folderId)) continue
      const lay = [here?.get(folderId) ?? folder.path, folder.path].find((path) => path === from || inside(path, from))
      if (lay !== undefined && this.isHere(folderId, lay)) this.moveFolder(folderId, folder, `${to}${lay.slice(from.length)}`)
    }
  }

  /**
   * Whether the folder lying at a shared one's place is that one. In an excluded folder only something of it there says so:
   * what is deleted there is this device's alone and goes on elsewhere, and what is made there nobody hears of. Taken for
   * it by its name, a private folder moved out of the archive was the shared one from then on, for everyone in that
   * (audit 22, M3).
   */
  private isHere(folderId: string, place: string): boolean {
    return !this.isExcludedFolder(place) || this.holdsAt(folderId, place) === 'folder'
  }

  private isExcludedFolder(place: string): boolean {
    return this.store.isExcluded(joinPath(place, 'note.md'))
  }

  /**
   * A shared folder moved: its record follows, and so does any note of it
   * that another device of the account placed at the old place meanwhile.
   */
  private moveFolder(folderId: string, folder: VaultFolder, now: string): void {
    const old = folder.path
    this.index.setFolder(folderId, { ...folder, path: now, updatedAt: Date.now() })
    for (const { docId, entry } of this.index.live()) {
      if (entry.folder === folderId && entry.folderPath !== undefined && entry.path === joinPath(old, entry.folderPath)) {
        this.index.rename(docId, joinPath(now, entry.folderPath))
      }
    }
    for (const { fileId, entry } of this.attachments?.liveFiles() ?? []) {
      const rel = entry.folder?.id === folderId ? this.attachments?.folderBase(folderId, entry.folder.file)?.path : undefined
      if (rel !== undefined && entry.path === joinPath(old, rel)) this.attachments?.renameFromFolder(fileId, joinPath(now, rel))
    }
  }

  /**
   * A rollback is about to put shared folders of this account back where they were, note by note: their records go
   * first, and each note then moves within its folder. Told from the moves alone it was a folder left empty, its notes
   * gone elsewhere one by one, and every share in it ended (audit 14, M2).
   */
  rolledBack(moves: Array<{ folderId: string; from: string; to: string }>): void {
    for (const { folderId, from, to } of moves) {
      const folder = this.index.folder(folderId)
      if (this.stopped || !folder || folder.owner || folder.endedAt || folder.leftAt || folder.path !== from) continue
      log.info(`${from}: the shared folder goes back to ${to} with a rollback`)
      this.index.setFolder(folderId, { ...folder, path: to, updatedAt: Date.now() })
    }
  }

  /**
   * Where each note or file of a shared folder went in these renames, with its
   * path in the folder - what a folder moving as a whole is told from. By where
   * it lay here: from where the index had one whose new name this device cannot
   * give, the folder counted as not moved, and every share in it ended (audit
   * 13, M1). One that got its name back without moving says nothing, nor does what
   * the person answered about later, one note at a time (`Moves`).
   */
  private folderMoves(changes: LocalChange[], fileChanges: LocalFileChange[]): FolderStep[] {
    const moves: FolderStep[] = []
    for (const change of changes) {
      if (change.kind !== 'renamed' || change.unseen || change.lay === change.to) continue
      const entry = this.index.entry(change.docId)
      if (entry?.folder && entry.folderPath !== undefined) moves.push({ folderId: entry.folder, rel: entry.folderPath, from: change.lay, to: change.to })
    }
    for (const change of fileChanges) {
      if (change.kind !== 'renamed' || change.unseen || change.lay === change.to) continue
      const link = this.attachments?.entryOf(change.fileId)?.folder
      const rel = link ? this.attachments?.folderBase(link.id, link.file)?.path : undefined
      if (link && rel !== undefined) moves.push({ folderId: link.id, rel, from: change.lay, to: change.to })
    }
    return moves
  }

  private scheduleDecide(): void {
    this.store.keepToWeigh(() => this.toWeigh())
    if (this.stopped) return
    if (this.settleTimer) window.clearTimeout(this.settleTimer)
    this.settleTimer = window.setTimeout(() => {
      this.settleTimer = null
      this.deciding = this.deciding.then(() => this.decide()).catch((error: unknown) => log.error('weighing changes in a shared folder failed', error))
    }, this.options.settleMs)
  }

  /**
   * A note new on this device: in a folder this account writes in, it is the folder's from its first frame. One a
   * scan found there - written while the sync stood still, brought by a device meeting the vault - is asked about, as
   * a note moved in is: taken in at once, a private note lying where someone's folder lands went to them (audit 3, H4).
   * True: the folder is told of it with what is weighed next (`isGivenUp`).
   */
  private created(change: Extract<LocalChange, { kind: 'created' }>): boolean {
    const place = this.placeOf(change.path)
    if (!place) {
      this.sayOtherName(change.path)
      return false
    }
    if (change.found) {
      void this.askMoveIn(place, change.docId, null).catch((error: unknown) => log.error(`${change.path}: asking about it failed`, error))
      return false
    }
    const { folderId, folder } = place
    if (!this.mayWrite(folder)) {
      if (!this.toldReader.has(folderId)) {
        this.toldReader.add(folderId)
        this.news({ kind: 'stays-yours', folderPath: folder.path, path: change.path })
      }
      return false
    }
    this.index.setFolderOf(change.docId, { id: folderId, path: place.rel, owner: folder.owner, role: folder.role })
    if (this.isGivenUp(change.path)) return true
    void this.opened(folderId).then((opened) => opened?.index.add(change.docId, place.rel, this.keys.accountId))
    return false
  }

  /** A note or file new in a shared folder since the changes now weighed began: told where it lies by now. */
  private async tellCreated(change: Extract<LocalChange | LocalFileChange, { kind: 'created' }>): Promise<void> {
    if ('fileId' in change) await this.createdFile(change)
    else await this.tellNew(change.docId)
  }

  /**
   * Names a note of a shared folder in the folder's document, which does not have it yet - at the place it has in it by the
   * vault's index where it lies elsewhere here by now, or the folder is asked about itself. Told only that it was renamed,
   * the document ignored it: nobody else ever got the note, and its cloud said synced (audit 20, M4).
   */
  private async tellNew(docId: string): Promise<void> {
    const entry = this.index.entry(docId)
    const folder = entry?.folder === undefined ? undefined : this.index.folder(entry.folder)
    if (!entry?.folder || entry.deletedAt || !folder || folder.endedAt || folder.leftAt || !this.mayWrite(folder)) return
    const place = this.placeOf(entry.path)
    const rel = place?.folderId === entry.folder ? place.rel : entry.folderPath
    const opened = await this.opened(entry.folder)
    if (opened && rel !== undefined && !opened.index.has(docId)) opened.index.add(docId, rel, this.keys.accountId)
  }

  /**
   * Notes of this vault that are in a folder which never heard of them, whatever came in between: told now, once the device
   * that made them had time to. One whose name the folder has for another waits longer, that one's delete or rename may be
   * still to be told (`to-weigh.json`).
   */
  private tellForgotten(folderId: string, fi: FolderIndex): void {
    for (const { docId, entry } of this.index.live()) {
      if (entry.folder !== folderId || entry.folderPath === undefined || entry.folderWrite || fi.has(docId)) continue
      if (this.pending.has(docId) || this.asking.has(docId) || this.undecided(folderId, entry.updatedAt, fi.docIdForPath(entry.folderPath) !== undefined)) continue
      log.warn(`${entry.path}: in a shared folder that was never told of it; told now`)
      fi.add(docId, entry.folderPath, this.keys.accountId)
    }
  }

  private async decide(): Promise<void> {
    // Before the start nothing says what is a shared folder; gathered until then (`takeUp`).
    if (this.stopped || !this.started) return
    // A folder not open yet could be told nothing: a delete right after the start came to nothing, and was undone.
    await Promise.allSettled(this.index.liveFolders().map(({ folderId }) => this.opened(folderId)))
    if (this.stopped || this.settleTimer !== null) return
    const changes = Array.from(this.pending.values())
    this.pending.clear()
    const fileChanges = Array.from(this.pendingFiles.values())
    this.pendingFiles.clear()
    const folderEvents = this.folderEvents.splice(0)
    this.weighing = [...changes, ...fileChanges]
    this.weighingFolders = folderEvents
    for (const change of this.weighing) this.untold.add(change)
    try {
      await this.weigh(changes, fileChanges, folderEvents)
    } finally {
      this.untold.clear()
      this.wakeTold()
      // Stopped meanwhile, what became of each is not known: weighed again by the next run, where it changes nothing twice.
      if (!this.stopped) {
        this.weighing = []
        this.weighingFolders = []
        this.store.keepToWeigh(() => this.toWeigh())
      }
    }
    this.rememberPlaces()
    if (this.isWeighing()) return
    for (const folderId of Array.from(this.later)) {
      this.later.delete(folderId)
      void this.schedule(folderId)
    }
  }

  private async weigh(changes: LocalChange[], fileChanges: LocalFileChange[], folderEvents: FolderEvent[]): Promise<void> {
    const here = this.placesHere()
    this.findMovedFolders(this.folderMoves(changes, fileChanges), this.cameFrom([...changes, ...fileChanges]), here)
    this.followKept(folderEvents, here)
    const gone = this.goneFolders(changes, fileChanges, folderEvents, here)
    const whole = new Set([...gone, ...this.saidGone])
    const deleted = new Map<string, DeletedBatch>()
    // What was deleted first, what is new last: a name given up may be another one's by now.
    const order = ['deleted', 'renamed', 'created']
    for (const change of [...changes, ...fileChanges].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))) {
      try {
        if (change.kind === 'created') await this.tellCreated(change)
        else if ('docId' in change) {
          if (change.kind === 'renamed') await this.renamed(change, here)
          else this.deleted(change, whole, deleted)
        } else if (change.kind === 'renamed') await this.renamedFile(change, here)
        else this.deletedFile(change, whole, deleted)
      } catch (error) {
        log.error(`${change.kind === 'renamed' ? change.to : change.path}: changing it in its shared folder failed`, error)
      }
      this.untold.delete(change)
      this.wakeTold()
    }
    for (const change of changes) if (change.kind === 'deleted') this.index.setDeciding(change.docId, false)
    for (const change of fileChanges) if (change.kind === 'deleted') this.attachments?.setDeciding(change.fileId, false)
    for (const batch of deleted.values()) await this.announceDeleted(batch)
    for (const folderId of gone) {
      try {
        await this.folderGone(folderId)
      } catch (error) {
        log.error('ending the share of a deleted folder failed', error)
      }
    }
  }

  /**
   * A shared folder whose notes all turned up together somewhere else, each
   * at its place in the folder, was moved or renamed - even when Obsidian's
   * event for the folder itself never came. What still lies at the old place
   * may only be a newcomer another device of the account put there meanwhile;
   * an old place left empty is a folder that stayed while its notes went. So
   * is one whose notes went into a folder that was there before, or into one
   * of its own: they were put there, and what else that folder holds stays
   * nobody's but the person's.
   * `here`: where each shared folder lay on this device (`placeHere`); `came`: where what moved lay here before.
   */
  private findMovedFolders(moves: FolderStep[], came: Map<string, string>, here: Map<string, string>): void {
    for (const { folderId, folder } of this.index.liveFolders()) {
      if (folder.owner || this.missing.has(folderId)) continue
      const mount = here.get(folderId) ?? folder.path
      const targets = new Set<string>()
      const odd: string[] = []
      for (const move of moves) {
        if (move.folderId !== folderId) continue
        // Where it lay in the folder here, not where the folder has it: a note that lies
        // elsewhere than the folder has it - `Hub 2.md`, its name taken - moves along all the
        // same, and taken for one gone elsewhere it ended every share of a folder moving (0.9.11).
        const rel = inside(move.from, mount) ? move.from.slice(mount.length + 1) : null
        if (rel === null || !move.to.endsWith(`/${rel}`)) {
          targets.add('')
          odd.push(`${move.from} -> ${move.to} (in the folder: ${move.rel})`)
          continue
        }
        targets.add(move.to.slice(0, move.to.length - rel.length - 1))
      }
      if (targets.size === 0) continue
      const moved = targets.size === 1 ? (Array.from(targets)[0]) : ''
      if (!moved || !this.isFolder(moved)) {
        if (targets.size > 1) log.info(`${folder.path}: some of its notes went elsewhere than the rest (${odd.slice(0, 3).join('; ')}); not the folder moving`)
        continue
      }
      if (moved === mount || inside(moved, mount)) {
        log.info(`${folder.path}: its notes went into ${moved}, a folder of its own; not the folder moving`)
        continue
      }
      const others = this.othersIn(moved, folderId, mount, came)
      if (others.length > 0) {
        log.info(`${folder.path}: its notes went to ${moved}, which holds ${others.slice(0, 3).join(', ')}; not the folder moving`)
        continue
      }
      // In a folder under another name here, only what lies in it here stays: the index also has in it what this device
      // could never create, and what kept its place elsewhere. Nor does one that is gone here, and asked about, or - the
      // folder gone from here - one that never came: a file too large for this device.
      const stays = (lay: string | undefined): boolean =>
        mount === folder.path ? lay !== undefined || this.isFolder(mount) : lay !== undefined && inside(lay, mount)
      const stayed = this.liveIn(folderId)
        .filter(({ id, entry, lay, gone }) => inside(entry.path, folder.path) && this.batchHad.has(id) && !gone && stays(lay))
        .map(({ entry }) => entry.path)
      const leftEmpty = this.isFolder(mount) && !this.app.vault.getFiles().some((file) => inside(file.path, mount))
      if (stayed.length > 0 || leftEmpty) {
        // Said, so that a move taken for notes leaving one by one can be told apart afterwards.
        const why = leftEmpty ? 'its old place is left empty' : `${stayed.slice(0, 3).join(', ')} stayed`
        log.info(`${folder.path}: its notes went to ${moved}, but ${why}; not the folder moving`)
        continue
      }
      log.info(`${folder.path}: the shared folder moved to ${moved}`)
      // This one and those in it, not whatever has its path by now: of two that moved at once, one to the other's old
      // place, the second took the first along, and the two were one (audit 17, M3).
      for (const other of this.index.liveFolders()) {
        if (other.folderId === folderId) this.moveFolder(folderId, other.folder, moved)
        else if (inside(other.folder.path, folder.path) && !this.isFolder(other.folder.path)) {
          this.moveFolder(other.folderId, other.folder, `${moved}${other.folder.path.slice(folder.path.length)}`)
        }
      }
      here.set(folderId, moved)
    }
  }

  /** The live notes and files of a shared folder: where each last lay here, and whether it is gone and still asked about (`Moves`). */
  private liveIn(folderId: string): Array<{ id: string; entry: { path: string }; lay: string | undefined; gone: boolean }> {
    const { attachments, store } = this
    const notes = this.index
      .live()
      .filter(({ entry }) => entry.folder === folderId)
      .map(({ docId, entry }) => ({ id: docId, entry, lay: store.lastAt(docId), gone: store.isMissing(docId) }))
    const files = (attachments?.liveFiles() ?? [])
      .filter(({ entry }) => entry.folder?.id === folderId)
      .map(({ fileId, entry }) => ({ id: fileId, entry, lay: attachments?.lastAt(fileId), gone: attachments?.isMissing(fileId) ?? false }))
    return [...notes, ...files]
  }

  /** Where each note and file renamed or deleted here lay before. */
  private cameFrom(changes: Array<LocalChange | LocalFileChange>): Map<string, string> {
    const came = new Map<string, string>()
    for (const change of changes) {
      const id = 'docId' in change ? change.docId : change.fileId
      if (change.kind !== 'created' && !came.has(id)) came.set(id, change.kind === 'renamed' ? change.lay : change.path)
    }
    return came
  }

  /**
   * What a folder the notes of a shared one went to holds besides them: neither come along from `mount` with them, nor
   * new on this device since these changes began. Taken for the shared folder moving, a private folder was the
   * shared one from then on - so what was there before counts however this device came to know it: a vault connected a
   * moment ago, a note written while Obsidian was closed (audit 16, M3).
   */
  private othersIn(place: string, folderId: string, mount: string, came: Map<string, string>): string[] {
    const others: string[] = []
    const look = (id: string, path: string, of: string | undefined): void => {
      if (of === folderId || !inside(path, place) || (this.arrived.get(id) ?? 0) >= this.batchStart) return
      const from = came.get(id)
      if (from === undefined || !inside(from, mount)) others.push(path)
    }
    for (const { docId, entry } of this.index.live()) look(docId, this.store.pathOf(docId) ?? entry.path, entry.folder)
    for (const { fileId, entry } of this.attachments?.liveFiles() ?? []) look(fileId, this.attachments?.pathOf(fileId) ?? entry.path, entry.folder?.id)
    return others
  }

  /**
   * Obsidian's events of folders renamed, for a shared folder under another name here whose record did not follow at
   * once: before the vault index was there, nothing could tell where it lay.
   */
  private followKept(events: FolderEvent[], here: Map<string, string>): void {
    for (const event of events) {
      if (event.kind !== 'renamed') continue
      for (const { folderId, folder } of this.index.liveFolders()) {
        const lay = here.get(folderId) ?? folder.path
        if (this.missing.has(folderId) || lay === folder.path || this.isFolder(folder.path) || (lay !== event.from && !inside(lay, event.from))) continue
        if (!this.isHere(folderId, lay)) continue
        const now = `${event.to}${lay.slice(event.from.length)}`
        this.moveFolder(folderId, folder, now)
        here.set(folderId, now)
      }
    }
  }

  /**
   * Shared folders deleted as a whole: their notes' and files' deletes are the folder's, not each its own. Only by what
   * lay in the folder here: one that never came to this device, or whose notes someone keeps elsewhere, counted as
   * deleted with any one of its notes, and its share ended for everyone (audit 15, M1). Nor does the empty folder left
   * here under the name it kept say anything: what is in it by now, this device could never create. Nor a delete the
   * person answered about later, which is that note's alone - of the folder they are asked by itself (`Moves`): one note
   * deleted while Obsidian was closed ended its share for everyone (audit 16, M2; audit 17, M2).
   */
  private goneFolders(
    changes: LocalChange[],
    fileChanges: LocalFileChange[],
    events: FolderEvent[],
    here: Map<string, string>
  ): Set<string> {
    const gone = new Set<string>()
    for (const { folderId, folder } of this.index.liveFolders()) {
      const mount = here.get(folderId) ?? folder.path
      if (this.isFolder(mount) || this.missing.has(folderId)) continue
      // In an excluded folder it is this device's alone, as its notes are: deleted there, it goes on everywhere else.
      if (this.isExcludedFolder(mount)) continue
      const lay = mount === folder.path && this.store.folderPlace(folderId) === mount
      const named = lay && events.some((event) => event.kind === 'deleted' && (event.path === mount || inside(mount, event.path)))
      const went = (change: LocalChange | LocalFileChange): boolean =>
        change.kind === 'deleted' && !change.unseen && inside(change.path, mount)
      // Back by now, restored elsewhere before this was weighed: nothing of the folder went.
      const isGone = (entry: { deletedAt?: number } | undefined, of: string | undefined): boolean => of === folderId && entry?.deletedAt !== undefined
      const notesWent = changes.some((change) => went(change) && isGone(this.index.entry(change.docId), this.index.entry(change.docId)?.folder))
      const filesWent = fileChanges.some((change) => {
        const entry = went(change) ? this.attachments?.entryOf(change.fileId) : undefined
        return isGone(entry, entry?.folder?.id)
      })
      if (named || notesWent || filesWent) gone.add(folderId)
    }
    return gone
  }

  private async renamed(change: Extract<LocalChange, { kind: 'renamed' }>, here: Map<string, string>): Promise<void> {
    const entry = this.index.entry(change.docId)
    if (!entry || entry.deletedAt || entry.path !== change.to) return
    const to = this.placeOf(change.to)
    if (entry.folder) {
      const folderId = entry.folder
      const folder = this.index.folder(folderId)
      // Asked about, nothing here says where the folder is, nor so that one of it left it.
      if (!folder || folder.endedAt || folder.leftAt || this.missing.has(folderId)) return
      if (to?.folderId === folderId) {
        // Within its folder - or back into it after lying elsewhere.
        if (this.mayWrite(folder)) {
          const opened = await this.opened(folderId)
          // Unknown to it, the note is new there - or the folder's document is still on its way, and may say that it is gone.
          if (opened && !opened.index.has(change.docId) && this.socket.connected) await this.ready(folderId)
          if (opened?.index.has(change.docId)) opened.index.rename(change.docId, to.rel, this.keys.accountId)
          else await this.tellNew(change.docId)
          this.index.setFolderOf(change.docId, {
            id: folderId,
            path: to.rel,
            owner: folder.owner,
            role: this.roleOf(entry, folder),
            write: opened?.index.noteWrite(change.docId)
          })
        }
        return
      }
      // Out of its folder. For its owner that ends its share there (E2.2);
      // for anyone else it only lies elsewhere now (E2.3).
      if (folder.owner) {
        await this.tellNew(change.docId)
        return
      }
      if (!this.isFolder(here.get(folderId) ?? folder.path)) return
      await this.moveOut(folderId, change.docId)
      if (to) this.ask(to, change)
      return
    }
    // Into a folder from outside it; a note moved about inside one it is not
    // in - one that carries on after its share ended - stays as it is.
    if (this.askedEarly.delete(change.docId)) return
    if (!to) this.sayOtherName(change.to)
    else if (this.placeOf(change.from)?.folderId !== to.folderId) this.ask(to, change)
  }

  /** Asks about something moved into a folder. Never waited for: what else was changed here is told the folders before the answer. */
  private ask(place: FolderPlace, change: Extract<LocalChange | LocalFileChange, { kind: 'renamed' }>): void {
    const asked = 'docId' in change ? this.askMoveIn(place, change.docId, change.lay) : this.askMoveInFile(place, change.fileId, change.lay)
    void asked.catch((error: unknown) => log.error(`${change.to}: asking about it failed`, error))
  }

  private deleted(change: Extract<LocalChange, { kind: 'deleted' }>, gone: Set<string>, deleted: Map<string, DeletedBatch>): void {
    const entry = this.index.entry(change.docId)
    const folderId = entry?.folder
    // Live again: changed or restored on another device before this was weighed, and it stays.
    if (!entry?.deletedAt || !folderId || gone.has(folderId)) return
    const folder = this.index.folder(folderId)
    const opened = this.open.get(folderId)
    if (!folder || folder.endedAt || folder.leftAt || !opened) return
    if (!this.mayWrite(folder)) {
      // A reader lets go of it for their account; restoring it from the trash brings it back.
      this.decline(folderId, change.docId)
      log.info(`${change.path}: deleted here, so this account lets go of it in its shared folder`)
      return
    }
    if (opened.index.note(change.docId)) opened.index.markDeleted(change.docId, this.keys.accountId)
    else this.early.set(change.docId, { folderId, id: change.docId, kind: 'note' })
    const batch = this.batchOf(deleted, folderId)
    batch.names.push(baseName(change.path).replace(/\.md$/, ''))
    // By the index's path, which *Undo* measures against the folder's.
    batch.docIds.push({ docId: change.docId, path: entry.path })
    log.info(`${change.path}: deleted for everyone in its shared folder`)
  }

  private batchOf(deleted: Map<string, DeletedBatch>, folderId: string): DeletedBatch {
    let batch = deleted.get(folderId)
    if (!batch) {
      batch = { folderId, names: [], docIds: [], files: [] }
      deleted.set(folderId, batch)
    }
    return batch
  }

  private async announceDeleted(batch: DeletedBatch): Promise<void> {
    const folder = this.index.folder(batch.folderId)
    if (!folder) return
    this.news({ kind: 'deleted', folderPath: folder.path, names: batch.names, people: await this.peopleOf(batch.folderId), batch })
  }

  /** Brings back what a delete for everyone took, for everyone - its notice's *Undo*. */
  async undoDeleted({ folderId, docIds, files }: DeletedBatch): Promise<void> {
    const folder = this.index.folder(folderId)
    if (!folder) throw new Error('the folder is no longer shared here')
    const opened = await this.opened(folderId)
    const mount = folder.path
    for (const { docId, path } of docIds) {
      opened?.index.revive(docId, this.relOf(path, mount) ?? baseName(path), this.keys.accountId)
    }
    for (const { file, path } of files) {
      opened?.index.reviveFile(file, this.relOf(path, mount) ?? baseName(path), this.keys.accountId)
    }
    await this.schedule(folderId)
  }

  // --- files -------------------------------------------------------------------------
  // The same decisions as for notes; what a file does in the folder is
  // `FolderFiles`'.

  private async renamedFile(change: Extract<LocalFileChange, { kind: 'renamed' }>, here: Map<string, string>): Promise<void> {
    const entry = this.attachments?.entryOf(change.fileId)
    if (!entry || entry.deletedAt || entry.path !== change.to || !this.files) return
    const to = this.placeOf(change.to)
    const link = entry.folder
    if (link) {
      const folder = this.index.folder(link.id)
      const opened = await this.opened(link.id)
      if (!folder || folder.endedAt || folder.leftAt || !opened || this.missing.has(link.id)) return
      if (to?.folderId === link.id) {
        if (this.mayWrite(folder)) this.files.renamedWithin(link.id, opened.index, change.fileId, to.rel)
        return
      }
      // Out of its folder: the owner takes it out for everyone, anyone else only puts it elsewhere.
      if (folder.owner || !this.isFolder(here.get(link.id) ?? folder.path)) return
      this.files.movedOut(link.id, opened.index, change.fileId)
      log.info(`${change.to}: left its shared folder`)
      if (to) this.ask(to, change)
      return
    }
    if (this.askedEarly.delete(`file:${change.fileId}`)) return
    // Made in it a moment ago, and moved with it before it was told.
    if (change.madeIn !== undefined && to?.folderId === change.madeIn) await this.createdFile({ kind: 'created', fileId: change.fileId, path: change.to })
    else if (!to) this.sayOtherName(change.to)
    else if (this.placeOf(change.from)?.folderId !== to.folderId) this.ask(to, change)
  }

  private deletedFile(change: Extract<LocalFileChange, { kind: 'deleted' }>, gone: Set<string>, deleted: Map<string, DeletedBatch>): void {
    const entry = this.attachments?.entryOf(change.fileId)
    const link = entry?.folder
    if (!entry?.deletedAt || !link || gone.has(link.id) || !this.files) return
    const folder = this.index.folder(link.id)
    const opened = this.open.get(link.id)
    if (!folder || folder.endedAt || folder.leftAt || !opened) return
    if (!this.mayWrite(folder)) {
      this.index.decline(this.fileDeclinedKey(link.id, link.file))
      log.info(`${change.path}: deleted here, so this account lets go of it in its shared folder`)
      return
    }
    const file = this.files.deleted(link.id, opened.index, change.fileId)
    if (!file) return
    if (!opened.index.file(file)) this.early.set(file, { folderId: link.id, id: change.fileId, kind: 'file' })
    const batch = this.batchOf(deleted, link.id)
    batch.names.push(baseName(change.path))
    batch.files.push({ file, path: entry.path })
    log.info(`${change.path}: deleted for everyone in its shared folder`)
  }

  /** An existing file moved into a shared folder: shared only once asked, as a note is. */
  private async askMoveInFile(place: FolderPlace, fileId: string, from: string | null): Promise<void> {
    const key = `file:${fileId}`
    const entry = this.attachments?.entryOf(fileId)
    if (!entry || entry.deletedAt || this.asking.has(key) || !this.files) return
    const { folderId, folder } = place
    if (!this.mayWrite(folder)) {
      if (!this.toldReader.has(folderId)) {
        this.toldReader.add(folderId)
        this.news({ kind: 'stays-yours', folderPath: folder.path, path: entry.path })
      }
      return
    }
    this.asking.add(key)
    try {
      const opened = await this.ready(folderId)
      if (!opened) return
      const path = entry.path
      const stands = (): boolean => {
        const now = this.attachments?.entryOf(fileId)
        return Boolean(now && !now.deletedAt && now.path === path && !now.folder)
      }
      const audience = await this.audienceOf(folderId)
      const answer = await this.prompts.moveIn({
        folderId,
        folderPath: folder.path,
        path,
        people: audience.names,
        files: [],
        linked: [],
        strangers: audience.strangers,
        copy: false,
        backTo: this.backTarget(path, from),
        moot: this.moot(stands)
      })
      if (answer?.choice === 'share') await this.untilTold(path)
      if (this.stopped || !stands()) return
      if (answer === null) this.dismissed.add(key)
      if (answer?.choice === 'share') await this.files.publish(folderId, opened.index, fileId, place.rel)
      else if (answer?.choice === 'back') await this.moveBack(path, from)
    } finally {
      this.asking.delete(key)
    }
  }

  // --- moving in and out -----------------------------------------------------------

  /**
   * Everyone else the folder is shared with, as names: contacts by theirs,
   * the others - members a participant does not know - counted. Remembered a
   * minute, so the window asking about a note moved in opens without waiting
   * for the server.
   */
  private async peopleOf(folderId: string): Promise<string[]> {
    return (await this.audienceOf(folderId)).names
  }

  /** `peopleOf`, and how many of them are not contacts here. */
  private async audienceOf(folderId: string): Promise<{ names: string[]; strangers: number }> {
    const cached = this.peopleCache.get(folderId)
    if (cached && Date.now() - cached.at < 60_000) return cached
    try {
      const state = await this.api.folderState(folderId)
      const others = state.members.map((member) => member.account)
      if (state.owner !== this.keys.accountId) others.unshift(state.owner)
      const names: string[] = []
      let strangers = 0
      for (const account of others) {
        if (account === this.keys.accountId) continue
        const name = this.sharing.knownName(account)
        if (name) names.push(name)
        else strangers += 1
      }
      if (strangers > 0) names.push(`${strangers} more ${strangers === 1 ? 'person' : 'people'}`)
      const audience = { at: Date.now(), names, strangers }
      this.peopleCache.set(folderId, audience)
      return audience
    } catch {
      return cached ?? { names: [], strangers: 0 }
    }
  }

  /** The notes outside the folder a note moved into it reaches through links. */
  private linkedAlong(folder: VaultFolder, path: string): LinkedNote[] {
    const note = this.app.vault.getAbstractFileByPath(path)
    if (!(note instanceof TFile)) return []
    return linkedOutside(this.app.metadataCache, this.store, [note], folder.path, (account) => this.sharing.nameOf(account), this.options.foreignLink)
  }

  /**
   * Shares the notes a note moved into a folder links to with everyone in the
   * folder who is a contact here - once, as a note shared on its own (E8): each
   * stays where it is, and lands in the others' share folder. Everyone gets the
   * access they have in the folder, the owner to edit; without the history, as
   * the note itself went in.
   */
  private async shareAlong(folderId: string, path: string, linked: LinkedNote[]): Promise<void> {
    if (!linked.some((note) => note.docId)) return
    const state = await this.api.folderState(folderId)
    const people = state.members.map((member) => ({ account: member.account, role: member.role }))
    if (state.owner !== this.keys.accountId) people.unshift({ account: state.owner, role: 'write' })
    const files = this.open.get(folderId)?.index.linkedFiles
    const names: string[] = []
    let shared = 0
    let failed = 0
    for (const { account, role } of people) {
      const name = account === this.keys.accountId ? null : this.sharing.knownName(account)
      if (!name) continue
      const outcome = await this.sharing.shareLinked(linked, account, role, false, files)
      names.push(name)
      shared = Math.max(shared, outcome.shared + outcome.had)
      failed += outcome.failed
    }
    log.info(`${path}: ${shared} note(s) it links to shared along with ${names.length} person(s), ${failed} failed`)
    if (names.length > 0) this.news({ kind: 'linked', path, shared, failed, people: names })
  }

  /** The files a note embeds or links outside its folder that go along with it - the folder's choice. */
  private filesAlong(folderId: string, path: string): string[] {
    const fi = this.open.get(folderId)?.index
    const folder = this.index.folder(folderId)
    const note = this.app.vault.getAbstractFileByPath(path)
    if (!fi?.linkedFiles || !folder || !(note instanceof TFile)) return []
    return linkedFiles(this.app.metadataCache, note)
      .map((file) => file.path)
      .filter((file) => !inside(file, folder.path) && !this.attachments?.isExcluded(file))
  }

  /** Resolves once `stands` turns false - something changed elsewhere that answered the question. */
  private moot(stands: () => boolean): Promise<void> {
    return new Promise((resolve) => {
      const check = (stopping = false): void => {
        if (!stopping && stands()) return
        this.mootWaiters.delete(check)
        resolve()
      }
      this.mootWaiters.add(check)
    })
  }

  private wakeMoot(stopping = false): void {
    for (const check of Array.from(this.mootWaiters)) check(stopping)
  }

  /** Whether the server names a folder of this vault in an epoch below the one this account knows it in; unknown counts as no. */
  private async folderBehind(folderId: string): Promise<boolean> {
    const state = await this.api.folderState(folderId).catch(() => null)
    return state !== null && state.epoch < this.keys.epochFloor(folderRoom(folderId))
  }

  /** A note moved into a folder that waits: told once, and left until the folder moved on (`recheckWaiting`). */
  private waits(docId: string, folderId: string, path: string, folderPath: string): void {
    if (this.waiting.get(docId) === folderId) return
    this.waiting.set(docId, folderId)
    log.warn(`${path}: not shared - its folder ${folderPath} waits to move past an epoch the server went back from`)
    this.news({ kind: 'waits', path, folderPath })
  }

  private readonly rechecked = new Map<string, number>()

  /** Asks the server, at most twice a minute per folder, whether a folder notes wait for moved on; asks about them then. */
  private recheckWaiting(folderId: string): void {
    const now = Date.now()
    if (now - (this.rechecked.get(folderId) ?? 0) < WAITING_RECHECK_MS) return
    this.rechecked.set(folderId, now)
    void this.folderBehind(folderId).then((behind) => {
      if (!behind) this.movedOn(folderId)
    })
  }

  /** A folder moved past the epoch it waited at: the notes moved in meanwhile are asked about again. */
  private movedOn(folderId: string): void {
    let any = false
    for (const [docId, waitsFor] of this.waiting) {
      if (waitsFor !== folderId) continue
      this.waiting.delete(docId)
      any = true
    }
    if (any) void this.schedule(folderId)
  }

  /** An existing note in a shared folder that is not in it: shared only once asked (E2.1, E7.2). */
  private async askMoveIn(place: FolderPlace, docId: string, from: string | null): Promise<void> {
    const entry = this.index.entry(docId)
    if (!entry || entry.deletedAt || this.asking.has(docId)) return
    const { folderId, folder } = place
    if (entry.owner) {
      this.news({ kind: 'not-yours', path: entry.path, owner: this.sharing.nameOf(entry.owner) })
      return
    }
    if (!this.mayWrite(folder)) {
      if (!this.toldReader.has(folderId)) {
        this.toldReader.add(folderId)
        this.news({ kind: 'stays-yours', folderPath: folder.path, path: entry.path })
      }
      return
    }
    // Taken before anything is awaited: the same move may ask from two places.
    this.asking.add(docId)
    try {
      const opened = await this.ready(folderId)
      if (!opened || opened.index.isIn(docId)) return
      // Its own folder waiting to move on takes nothing in: said once, before a "share" that could only be refused.
      if (!folder.owner && (await this.folderBehind(folderId))) {
        this.waits(docId, folderId, entry.path, folder.path)
        return
      }
      const path = entry.path
      const audience = await this.audienceOf(folderId)
      const linked = this.linkedAlong(folder, path)
      const answer = await this.prompts.moveIn({
        folderId,
        folderPath: folder.path,
        path,
        people: audience.names,
        files: this.filesAlong(folderId, path),
        linked,
        strangers: audience.strangers,
        copy: Boolean(folder.owner),
        backTo: this.backTarget(path, from),
        moot: this.moot(() => {
          const now = this.index.entry(docId)
          return Boolean(now && !now.deletedAt && now.path === path && !opened.index.isIn(docId))
        })
      })
      if (answer?.choice === 'share') await this.untilTold(path)
      const now = this.index.entry(docId)
      if (this.stopped || !now || now.deletedAt || now.path !== path || opened.index.isIn(docId)) return
      // Closed without an answer: it stays here, unshared, until asked again after a restart.
      if (answer === null) this.dismissed.add(docId)
      if (answer?.choice === 'share') {
        if (folder.owner) await this.copyIn(this.placeOf(path) as FolderPlace, docId)
        else {
          try {
            await this.join(folderId, docId)
          } catch (error) {
            // The server named the folder behind its floor only now.
            if (!(error instanceof FolderBehindError)) throw error
            this.waits(docId, folderId, path, folder.path)
            return
          }
        }
        if (answer.withLinked) {
          // The note is in the folder by now: what goes along is a matter of its own.
          await this.shareAlong(folderId, path, linked).catch((error: unknown) => log.error(`${path}: sharing the notes it links to failed`, error))
        }
      } else if (answer?.choice === 'back') {
        await this.moveBack(path, from)
      }
    } finally {
      this.asking.delete(docId)
    }
  }

  private async askOutside(folderId: string, docId: string, path: string): Promise<void> {
    if (this.asking.has(docId)) return
    // Still outside the folder, wherever the folder is by now.
    const outside = (): boolean => {
      const entry = this.index.entry(docId)
      const folder = this.index.folder(folderId)
      return Boolean(entry && !entry.deletedAt && entry.path === path && entry.folder === folderId && folder && !inside(path, folder.path))
    }
    this.asking.add(docId)
    try {
      const folder = this.index.folder(folderId) as VaultFolder
      const answer = await this.prompts.outside({
        folderId,
        folderPath: folder.path,
        path,
        people: await this.peopleOf(folderId),
        moot: this.moot(outside)
      })
      if (!outside()) return
      if (answer === null) this.dismissed.add(docId)
      if (answer === 'end') await this.moveOut(folderId, docId)
      else if (answer === 'back') {
        const rel = this.index.entry(docId)?.folderPath
        const now = this.index.folder(folderId)
        if (rel && now) await this.moveBack(path, joinPath(now.path, rel))
      }
    } finally {
      this.asking.delete(docId)
    }
  }

  /**
   * Where "Move it back" puts a note or file: where it came from, or - come into the folder some other way, written
   * there while the sync stood still - the top of the vault. The window names it: in a large vault nobody found it.
   */
  private backTarget(path: string, from: string | null): string {
    if (from && !this.taken(from)) return from
    return this.freePlace(this.placeOf(path) ? baseName(path) : path)
  }

  /** Moves a note back where it came from, as the user would: links rewritten along. */
  private async moveBack(path: string, to: string | null): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path)
    if (!(file instanceof TFile)) return
    const target = this.backTarget(path, to)
    const parent = target.includes('/') ? target.slice(0, target.lastIndexOf('/')) : ''
    if (parent && !this.app.vault.getAbstractFileByPath(parent)) await this.app.vault.createFolder(parent)
    await this.app.fileManager.renameFile(file, target)
    log.info(`${path}: moved back out of the shared folder, to ${target}`)
  }

  /** The note as it stands now, encrypted under the key of an epoch about to begin. */
  private startingPoint(docId: string, epoch: number, tie: FolderTie | null): Promise<{ uptoSeq: number; data: string }> {
    return this.store.using(docId, (handle) => this.startingPointOf(handle, docId, epoch, tie))
  }

  private async startingPointOf(handle: DocHandle, docId: string, epoch: number, tie: FolderTie | null): Promise<{ uptoSeq: number; data: string }> {
    if (!(await handle.whenRemoteReady(this.options.syncTimeoutMs))) throw new Error('The server is not reachable.')
    // What this device sent last is counted by the server before its seq comes
    // back: the starting point reaches it only once it is acknowledged.
    await this.store.whenSent(docId, this.options.syncTimeoutMs)
    // Never under a folder epoch below the one this account knows the folder in, as `tieAgrees` for every frame: a server
    // restored from before a revocation had a note moved in written whole under the key the revoked member kept (audit 8, M1).
    if (tie && tie.epoch < this.keys.epochFloor(folderRoom(tie.folder))) throw new FolderBehindError()
    const raw = await this.keys.noteKeyUnder(docId, epoch, tie)
    if (!raw) throw new Error('The key of the shared folder is not here yet.')
    const { uptoSeq, update } = handle.startingState()
    const state = await this.keys.packAsOwner(docRoom(docId), epoch, Date.now(), update)
    const data = await encrypt(await aesKey(raw), state, snapshotAad(docRoom(docId), epoch))
    return { uptoSeq, data: toBase64(data) }
  }

  /** The note's next key sealed for its own members - with certificates for its writers. */
  private async sealForMembers(docId: string, members: string[], epoch: number, tie: FolderTie | null): Promise<Record<string, string>> {
    const keys: Record<string, string> = {}
    for (const [member, key] of await this.sharing.memberKeys(members.map((account) => ({ account })), { kind: 'note', docId })) {
      keys[member] = (await this.keys.sealEpochKeys(docId, [epoch], key, { epoch, tie }))[String(epoch)]
    }
    return keys
  }

  /** Retries what the server refused because something moved meanwhile. */
  private async retrying(task: () => Promise<void>): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await task()
        return
      } catch (error) {
        if (error instanceof ApiError && error.status === 409 && attempt < STALE_RETRIES) {
          await delay(STALE_WAIT_MS)
          continue
        }
        throw error
      }
    }
  }

  /** Where in a folder a note of this vault's own lies; null for one deleted, or lying elsewhere. */
  private relIn(folderId: string, docId: string): string | null {
    const entry = this.index.entry(docId)
    const place = entry && !entry.deletedAt && !entry.owner ? this.placeOf(entry.path) : null
    return place?.folderId === folderId ? place.rel : null
  }

  /**
   * A note of the owner's joins its folder; its history there starts now. Sharing a large folder takes minutes, and what was
   * listed at its beginning may be deleted by now, or taken out: asked before, and once more when it is in. A note deleted
   * joined all the same, and the folder could not be shared without history any more (audit 19, L5).
   */
  private async join(folderId: string, docId: string): Promise<void> {
    const marked = await this.sharing.giving(docId, () => this.joinGiven(folderId, docId))
    if (marked) await this.sharing.askWhoHasIt(docId)
  }

  /** Whether the note was marked as shared and then did not join. */
  private async joinGiven(folderId: string, docId: string): Promise<boolean> {
    let joined = false
    let told = false
    await this.retrying(async () => {
      if (this.relIn(folderId, docId) === null) return
      let state = await this.folderToJoin(folderId)
      // Whoever has the folder reads the note as soon as it is in: that it is shared reaches this account's other devices
      // first, as for a note given on its own (1.2.2).
      if (!told && (state.members.length > 0 || this.sharing.hasLinks(folderRoom(folderId)))) {
        await this.sharing.markShared(docId)
        told = true
        if (this.relIn(folderId, docId) === null) return
        state = await this.folderToJoin(folderId)
      }
      const members = await this.api.members(docId)
      const epoch = this.keys.nextEpoch(docRoom(docId), members.epoch)
      const tie: FolderTie = { folder: folderId, epoch: state.epoch }
      const keys = await this.sealForMembers(docId, members.members.map((member) => member.account), epoch, tie)
      const snapshot = state.members.length > 0 ? await this.startingPoint(docId, epoch, tie) : undefined
      await this.api.joinFolderNote(folderId, { docId, epoch, folderEpoch: state.epoch, keys, snapshot })
      this.keys.moved(docRoom(docId), epoch)
      joined = true
    })
    const opened = await this.opened(folderId)
    const rel = this.relIn(folderId, docId)
    const path = this.index.entry(docId)?.path ?? docId
    if (rel === null) {
      if (joined) await this.leaveRoom(folderId, docId)
      log.info(`${path}: deleted or taken out while it was to join its shared folder; it does not`)
      return told
    }
    opened?.index.add(docId, rel, this.keys.accountId)
    this.index.setFolderOf(docId, { id: folderId, path: rel })
    log.info(`${path}: joined its shared folder`)
    return false
  }

  /**
   * A folder as the server has it, for a note to join. Nothing joins one behind its floor - not its key sealed to the
   * note's members either (audit 8, M1). The folder moves on once its owner's device has caught it up; the note is asked
   * about again then.
   */
  private async folderToJoin(folderId: string): Promise<FolderStateResponse> {
    const state = await this.api.folderState(folderId)
    if (state.epoch < this.keys.epochFloor(folderRoom(folderId))) throw new FolderBehindError()
    return state
  }

  /** Whether the server has a note of this vault's own in the shared folder it lies in: whoever has the folder has it then. */
  async hasOnServer(docId: string): Promise<boolean> {
    const entry = this.index.entry(docId)
    const place = entry && !entry.deletedAt && !entry.owner ? this.placeOf(entry.path) : null
    if (!place || place.folder.owner) return false
    return ((await this.api.folderState(place.folderId)).notes ?? []).some((note) => note.docId === docId)
  }

  /** The server lets a note out of its folder, under a key of its own again. */
  private async leaveRoom(folderId: string, docId: string): Promise<void> {
    await this.retrying(async () => {
      const members = await this.api.members(docId)
      const epoch = this.keys.nextEpoch(docRoom(docId), members.epoch)
      const keys = await this.sealForMembers(docId, members.members.map((member) => member.account), epoch, null)
      await this.api.leaveFolderNote(folderId, { docId, rotation: { epoch, keys } })
      this.keys.moved(docRoom(docId), epoch)
    })
  }

  /**
   * Notes the server has in a folder of this vault's that the vault has not, deleted or lying elsewhere: out of it. No
   * device makes a starting point for one, so nobody could be given the folder without its history (audit 19, L5).
   */
  private async letGoOfStrays(folderId: string, fi: FolderIndex): Promise<void> {
    for (const { docId } of (await this.api.folderState(folderId)).notes ?? []) {
      const entry = this.index.entry(docId)
      if (!entry || entry.owner || entry.folder === folderId || this.relIn(folderId, docId) !== null) continue
      if (entry.deletedAt) fi.markDeleted(docId, this.keys.accountId)
      else fi.markLeft(docId, this.keys.accountId)
      await this.leaveRoom(folderId, docId)
      log.warn(`${entry.path}: the server had it in the shared folder ${folderId}, this vault does not; taken out`)
    }
  }

  /**
   * A note of a participant's own moved into someone else's folder: copied in
   * as a new note of the folder - the owner's - without its history. Its own
   * note ends, and the account's other devices fold what they hold into the
   * copy (`DocStore.forkInto`).
   */
  private async copyIn(place: FolderPlace, docId: string): Promise<void> {
    const path = joinPath(place.mount, place.rel)
    const target = await this.index.nextId(path)
    const folder = { id: place.folderId, path: place.rel, owner: place.folder.owner, role: place.folder.role }
    // In the folder by the index before its handle opens: its room is made in the folder by that alone (`roomFolder`).
    await this.store.forkInto(docId, target, () => this.index.setFolderOf(target, folder))
    this.index.setFolderOf(target, folder)
    const opened = await this.opened(place.folderId)
    opened?.index.add(target, place.rel, this.keys.accountId)
    log.info(`${path}: copied into its shared folder`)
  }

  /** The owner takes a note out of its folder: everyone who had it only through the folder keeps it as their own. */
  private async moveOut(folderId: string, docId: string): Promise<void> {
    const people = await this.peopleOf(folderId)
    try {
      await this.leaveRoom(folderId, docId)
    } catch (error) {
      // Out already: this device stopped before it recorded so.
      if (!(error instanceof ApiError && error.status === 404)) throw error
    }
    const opened = await this.opened(folderId)
    opened?.index.markLeft(docId, this.keys.accountId)
    this.index.setFolderOf(docId, null)
    this.sharing.forgetFolderStarts([docId])
    const path = this.index.entry(docId)?.path ?? docId
    log.info(`${path}: left its shared folder`)
    this.news({ kind: 'moved-out', path, people })
  }

  // --- declined notes ----------------------------------------------------------------

  private declinedKey(folderId: string, docId: string): string {
    return `folder:${folderId}:${docId}`
  }

  isDeclined(folderId: string, docId: string): boolean {
    return this.index.isDeclined(this.declinedKey(folderId, docId))
  }

  private decline(folderId: string, docId: string): void {
    this.index.decline(this.declinedKey(folderId, docId))
  }

  /** A note a reader let go of, brought back from their trash: it follows the folder again. */
  async undecline(folderId: string, docId: string): Promise<void> {
    this.index.undecline(this.declinedKey(folderId, docId))
    const entry = this.index.entry(docId)
    if (entry?.deletedAt) this.index.revive(docId, this.freePlace(entry.path))
    await this.schedule(folderId)
  }

  /**
   * Notes of someone else's folders that can be brought back, for the trash:
   * the ones this account let go of as a reader, and - for a writer - the
   * ones deleted for everyone, whose room the owner still keeps. The owner's
   * own are in the trash already, as notes of the vault.
   */
  trashItems(since: number): Array<{ folderId: string; docId: string; path: string; deletedAt: number }> {
    const found: Array<{ folderId: string; docId: string; path: string; deletedAt: number }> = []
    for (const { docId, entry } of this.index.deleted()) {
      const folderId = entry.folder
      const folder = folderId ? this.index.folder(folderId) : undefined
      if (!folderId || !folder?.owner || folder.endedAt || folder.leftAt || entry.forkedTo || entry.purgedAt) continue
      const deletedAt = entry.deletedAt as number
      if (deletedAt < since) continue
      const inFolder = this.open.get(folderId)?.index.note(docId)
      const restorable = this.isDeclined(folderId, docId) || (this.mayWrite(folder) && inFolder?.deletedAt !== undefined && !inFolder.leftAt)
      if (restorable) found.push({ folderId, docId, path: entry.path, deletedAt })
    }
    return found.sort((a, b) => b.deletedAt - a.deletedAt)
  }

  /** Brings a note of someone else's folder back from the trash - for everyone, when it was deleted for everyone. */
  async restore(folderId: string, docId: string): Promise<void> {
    if (this.isDeclined(folderId, docId)) {
      await this.undecline(folderId, docId)
      return
    }
    const opened = await this.ready(folderId)
    const folder = this.index.folder(folderId)
    const note = opened?.index.note(docId)
    if (!opened || !folder || !note) throw new Error('The server is not reachable.')
    opened.index.revive(docId, note.path, this.keys.accountId)
    await this.schedule(folderId)
  }

  // --- sharing a folder ----------------------------------------------------------------

  /** The folder of this vault at a path, made a shared folder if it is not one yet. */
  private async ownFolder(path: string): Promise<string> {
    const existing = this.folderAt(path)
    if (existing) {
      if (existing.folder.owner) throw new Error('This folder was shared with you; only its owner shares it.')
      return existing.folderId
    }
    for (const { folder } of this.index.liveFolders()) {
      if (inside(path, folder.path) || inside(folder.path, path)) {
        throw new Error('A folder inside a shared folder, or holding one, cannot be shared on its own.')
      }
    }
    let generation = 0
    let folderId = await this.keys.folderId(path, generation)
    while (this.index.hasFolder(folderId)) {
      generation += 1
      folderId = await this.keys.folderId(path, generation)
    }
    const now = Date.now()
    this.index.setFolder(folderId, { path, updatedAt: now, sharedAt: now })
    const opened = await this.ready(folderId)
    if (!opened) throw new Error('The server is not reachable.')
    opened.index.setName(baseName(path))
    return folderId
  }

  /**
   * Whether something lying in a folder goes in as the folder is shared - for the first time since `at` - or shared again:
   * then only what a share cut off left behind. What else lies there was moved in, and is asked about: taken along with
   * the next person, private notes nobody had answered about went to everyone (audit 18, L1).
   */
  private goesAlong(folderId: string, at: number, updatedAt: number): boolean {
    const folder = this.index.folder(folderId)
    return folder !== undefined && ((folder.sharedAt ?? 0) >= at || this.cameWithShare(folder, updatedAt))
  }

  /** The notes of this vault's own in a folder shared at `at`, not in it yet. */
  private notesToJoin(folderId: string, path: string, fi: FolderIndex, at: number): string[] {
    const found: string[] = []
    for (const { docId, entry } of this.index.live()) {
      // One the folder has as deleted or taken out, and this vault still as in it, is a change on its way here.
      if (!inside(entry.path, path) || entry.owner || fi.isIn(docId) || (entry.folder === folderId && fi.has(docId))) continue
      if (entry.folder ? entry.folder !== folderId : !this.goesAlong(folderId, at, entry.updatedAt)) continue
      if (this.placeOf(entry.path)?.folderId !== folderId || this.store.isExcluded(entry.path)) continue
      found.push(docId)
    }
    return found
  }

  /** Every note and file of a folder shared at `at` goes into it. */
  private async takeIn(folderId: string, path: string, fi: FolderIndex, at: number, progress: (done: number, total: number) => void): Promise<void> {
    const joining = this.notesToJoin(folderId, path, fi, at)
    let done = 0
    for (const docId of joining) {
      await this.join(folderId, docId)
      done += 1
      progress(done, joining.length)
    }
    await this.letGoOfStrays(folderId, fi)
    if (!this.files || !this.attachments) return
    const attachments = this.attachments
    const published = await this.files.publishAll(folderId, fi, path, (entry) => attachments.isExcluded(entry.path) || !this.goesAlong(folderId, at, entry.updatedAt))
    if (published > 0) log.info(`${path}: ${published} file(s) went into the shared folder`)
  }

  /** What sharing the folder at `path` would take along, for the dialog. */
  preview(lies: string): { notes: number; others: string[]; nested: boolean; shared: boolean } {
    const path = this.namedAt(lies)
    const others = this.index
      .live()
      .filter(({ entry }) => inside(entry.path, path) && entry.owner && entry.folder === undefined)
      .map(({ entry }) => entry.path)
    const nested = this.index
      .liveFolders()
      .some(({ folder }) => folder.path !== path && (inside(path, folder.path) || inside(folder.path, path)))
    const notes = this.index.live().filter(({ entry }) => inside(entry.path, path) && !entry.owner).length
    return { notes, others, nested, shared: this.folderAt(path) !== null }
  }

  /**
   * Shares the folder at `path` with someone - or again, with new access.
   * With history they read every note from where it is in the folder;
   * without, the folder moves to a new epoch and each room gets a starting
   * point first, and `progress` says how far that is.
   */
  async share(
    lies: string,
    account: string,
    role: ShareRole,
    withHistory: boolean,
    progress: (done: number, total: number) => void = () => undefined,
    /** Whether the files its notes link outside it go along, as a shared note's do; unchanged when left out. */
    linkedFiles?: boolean
  ): Promise<void> {
    const at = Date.now()
    const path = this.namedAt(lies)
    const recipientKey = this.sharing.recipient(account, role)
    const folderId = await this.ownFolder(path)
    const opened = await this.ready(folderId)
    if (!opened) throw new Error('The server is not reachable.')
    if (linkedFiles !== undefined) opened.index.setLinkedFiles(linkedFiles)
    await this.takeIn(folderId, path, opened.index, at, progress)
    // Shared from here with the files its notes link outside it: those the links show now go along.
    if (opened.index.linkedFiles) {
      for (const { docId, entry } of this.index.live()) if (inside(entry.path, path)) this.sharing.approveFilesOf(docId, folderId)
    }
    // That the folder and its notes are shared reaches this account's other devices first, as for a note (1.2.1).
    await this.sharing.devicesKnow(FOLDER_TOLD_MS)
    const title = await this.keys.sealTitle(folderId, opened.index.name || baseName(path), recipientKey)
    const wasWriter = this.sharing.roleOf(folderRoom(folderId), account) === 'write'
    let since = 0
    const historyFrom: string[] = []
    if (withHistory) {
      await this.retrying(async () => {
        const state = await this.api.folderState(folderId)
        // Up to the epoch this account knows the folder in, never the server's number alone (audit 5, M1).
        const upTo = Math.min(state.epoch, this.keys.epochFloor(folderRoom(folderId)))
        const keys = await this.keys.sealFolderKeys(folderId, Array.from({ length: upTo + 1 }, (_value, epoch) => epoch), recipientKey)
        const noteKeys: Record<string, Record<string, string>> = {}
        for (const note of this.ownNotesIn(folderId, state)) {
          if (note.since !== 0) continue
          const own = await this.ownEpochs(note.docId, folderId)
          if (own.length > 0) noteKeys[note.docId] = await this.keys.sealEpochKeys(note.docId, own, recipientKey)
          // Their access to the note's own history begins at its start too: recorded on the folder alone, a note also
          // shared with them on its own, without history, had them skipped by every renewal (audit 6, L4).
          if (own.length > 0) historyFrom.push(note.docId)
        }
        await this.api.shareFolder({ folderId, account, role, withHistory: true, title, keys, noteKeys })
      })
    } else {
      await this.rotate(folderId)
      await this.startingPoints(folderId, progress)
      await this.retrying(async () => {
        const state = await this.api.folderState(folderId)
        const missing = [state.start, ...(state.notes ?? []).map((note) => note.start)].some((start) => start === null)
        if (missing) await this.startingPoints(folderId, progress)
        const keys = await this.keys.sealFolderKeys(folderId, [state.epoch], recipientKey)
        await this.api.shareFolder({ folderId, account, role, withHistory: false, title, keys })
        since = state.epoch
      })
    }
    this.sharing.recordRole(folderRoom(folderId), account, role)
    this.sharing.recordSince(folderRoom(folderId), account, since)
    for (const docId of new Set(historyFrom)) this.sharing.recordSince(docRoom(docId), account, 0)
    // Shared again to read, with history: the certificate they hold for the current epoch has to stop counting.
    if (wasWriter && role === 'read' && withHistory) await this.rotate(folderId)
    log.info(`${path}: shared with ${account} to ${role}, ${withHistory ? 'with' : 'without'} history`)
    this.options.marked?.({ kind: 'shared', at, path, folder: true })
  }

  /**
   * The notes the server lists in a folder of this vault's that this vault's
   * own index puts there too. The server's list alone decided before: listing
   * a private note of the owner's as in the folder had its keys sealed to the
   * next person the folder was shared with, and its text written as a starting
   * point under the folder's key.
   */
  private ownNotesIn(folderId: string, state: FolderStateResponse): NonNullable<FolderStateResponse['notes']> {
    return (state.notes ?? []).filter((note) => {
      const entry = this.index.entry(note.docId)
      if (entry && !entry.owner && entry.folder === folderId) return true
      log.error(`the server lists ${note.docId} in the shared folder ${folderId}, which this vault does not; left out`)
      return false
    })
  }

  /** A note's epochs before it joined the folder - the ones the folder's key does not open. */
  private async ownEpochs(docId: string, folderId: string): Promise<number[]> {
    const response = await this.api.keys(docRoom(docId))
    const tied = Object.entries(response.ties ?? {})
      .filter(([, tie]) => tie.folder === folderId)
      .map(([epoch]) => Number(epoch))
    const first = tied.length > 0 ? Math.min(...tied) : response.epoch + 1
    // None past the epoch this account knows the note in: named by the server, an own epoch the note never reached was
    // sealed, and the note leaving the folder later went on under it (audit 6, M1).
    const upTo = Math.min(first - 1, this.keys.knownEpoch(docRoom(docId), response.epoch))
    return Array.from({ length: Math.max(0, upTo + 1) }, (_value, epoch) => epoch)
  }

  /**
   * The folder and every note in it to a new epoch, sealed for everyone who stays. `leaving`: a member revoked, or a
   * link (`{ linkId }`, 1.0.10) - nobody leaves at a plain rotation.
   */
  private async rotate(folderId: string, leaving?: string | { linkId: string }, catchUp = false): Promise<FolderRotation> {
    let used: FolderRotation | null = null
    await this.retrying(async () => {
      const state = await this.api.folderState(folderId)
      let rotation: FolderRotation
      try {
        rotation = await this.rotationFor(folderId, state, leaving, catchUp)
        if (leaving) {
          this.keys.revoking(folderRoom(folderId), rotation.epoch)
          for (const [docId, note] of Object.entries(rotation.notes)) this.keys.revoking(docRoom(docId), note.epoch)
          if (typeof leaving === 'string') await this.api.revokeFolder(folderId, { account: leaving, rotation })
          else await this.api.revokeLink({ room: folderRoom(folderId), linkId: leaving.linkId, folderRotation: rotation })
        } else await this.api.rotateFolder(folderId, rotation)
      } catch (error) {
        // A revocation's proposals go, so the catch-up `revoke` starts is not held back by them (audit 8, M2) - also when
        // making the rotation failed after its epochs were proposed (audit 9, L2).
        if (leaving) {
          this.keys.refused(folderRoom(folderId))
          for (const note of state.notes ?? []) this.keys.refused(docRoom(note.docId))
        }
        throw error
      }
      this.keys.moved(folderRoom(folderId), rotation.epoch)
      for (const [docId, note] of Object.entries(rotation.notes)) this.keys.moved(docRoom(docId), note.epoch)
      used = rotation
    })
    return used as unknown as FolderRotation
  }

  /** Folders being moved past an epoch the server went back from. */
  private readonly catchingUp = new Set<string>()
  /** Folders moved past such an epoch in this run: once, as a note's (`Sharing.catchUpEpoch`). */
  private readonly caughtUp = new Set<string>()

  /**
   * The server says a folder of this vault's is in an epoch below one this
   * account knew it in: nothing is written under it (`KeyRing`), and it moves
   * on, every note along, as at any rotation.
   */
  /** Whether it is past the floor now - caught up, or never behind; false when it could not be moved on, or waits. */
  async catchUpEpoch(folderId: string, refused = false): Promise<boolean> {
    const folder = this.index.folder(folderId)
    if (!folder || folder.owner) return true
    if (this.catchingUp.has(folderId)) return false
    if (this.keys.rotating(folderRoom(folderId))) {
      log.info(`${folder.path}: a rotation of it waits for the server's answer; not caught up meanwhile`)
      return false
    }
    // A revocation refused is this device's own, as a note's (`Sharing.catchUpEpoch`): not once a run (audit 8, M2).
    if (!refused && this.caughtUp.has(folderId)) {
      log.warn(`${folder.path}: the server went back below its epoch again; not moved on again before the next start`)
      return false
    }
    this.catchingUp.add(folderId)
    try {
      const state = await this.api.folderState(folderId)
      if (state.epoch >= this.keys.epochFloor(folderRoom(folderId))) {
        this.movedOn(folderId)
        return true
      }
      await this.rotate(folderId, undefined, true)
      this.caughtUp.add(folderId)
      log.info(`${this.index.folder(folderId)?.path ?? folderId}: moved on past the epoch the server went back from`)
      this.movedOn(folderId)
      return true
    } catch (error) {
      log.error(`${this.index.folder(folderId)?.path ?? folderId}: moving it past the epoch the server went back from failed`, error)
      return false
    } finally {
      this.catchingUp.delete(folderId)
    }
  }

  /**
   * A revocation refused: the folder moved past the floor it raised, tried again until it went through. Tried once, a
   * catch-up that failed - a proxy's 502 - left every note of the folder unwritable until a new connection (audit 9, L2).
   */
  private async catchUpRefused(folderId: string): Promise<void> {
    for (const wait of [0, ...REFUSED_CATCH_UP_MS]) {
      if (wait > 0) await delay(wait)
      if (this.stopped) return
      if (await this.catchUpEpoch(folderId, true)) return
    }
    log.error(`${this.index.folder(folderId)?.path ?? folderId}: not moved on after the refused revocation; tried again at the next connection`)
  }

  private async rotationFor(folderId: string, state: FolderStateResponse, leaving?: string | { linkId: string }, catchUp = false): Promise<FolderRotation> {
    const epoch = this.keys.nextEpoch(folderRoom(folderId), state.epoch, catchUp)
    const staying = state.members.filter((member) => member.account !== leaving)
    const exceptLink = typeof leaving === 'object' ? leaving.linkId : undefined
    const keys: Record<string, string> = {}
    for (const [member, key] of await this.sharing.memberKeys(staying, { kind: 'folder', folderId }, exceptLink)) {
      keys[member] = (await this.keys.sealFolderKeys(folderId, [epoch], key))[String(epoch)]
    }
    const notes: Record<string, NoteRotation> = {}
    for (const note of this.ownNotesIn(folderId, state)) {
      // Every note, those without members of their own too: left to the server, their floor rose only where a device
      // had them open, and a note let go went on under the folder epoch before a revocation (audit 7, H1).
      // A note's links are its own key holders too (1.1): the server refuses a rotation without their keys.
      if (note.members.length === 0 && !this.sharing.hasLinks(docRoom(note.docId))) {
        notes[note.docId] = { epoch: this.keys.nextEpoch(docRoom(note.docId), note.epoch, catchUp), keys: {} }
        continue
      }
      const next = this.keys.nextEpoch(docRoom(note.docId), note.epoch, catchUp)
      notes[note.docId] = { epoch: next, keys: await this.sealForMembers(note.docId, note.members, next, { folder: folderId, epoch }) }
    }
    return { epoch, keys, notes }
  }

  /** A starting point in its current epoch for every room of the folder that lacks one. */
  private async startingPoints(folderId: string, progress: (done: number, total: number) => void): Promise<void> {
    const state = await this.api.folderState(folderId)
    const rooms = [
      ...(state.start === null ? [folderRoom(folderId)] : []),
      ...this.ownNotesIn(folderId, state)
        .filter((note) => note.start === null)
        .map((note) => docRoom(note.docId))
    ]
    let done = 0
    for (const room of rooms) {
      await this.retrying(async () => {
        if (roomKind(room) === 'fld') await this.folderStart(folderId)
        else {
          const docId = roomSubject(room)
          // Taken out since they were listed: nobody of the folder reads it.
          if (this.index.entry(docId)?.folder !== folderId) return
          const keys = await this.api.keys(room)
          const tie = keys.ties?.[String(keys.epoch)] ?? null
          // Written under the folder's key only for this folder's own epoch, never one the server names elsewhere.
          if (tie && tie.folder !== folderId) throw new Error(`the server ties ${docId} to another folder`)
          const point = await this.startingPoint(docId, keys.epoch, tie)
          await this.api.startSnapshot(room, { epoch: keys.epoch, uptoSeq: point.uptoSeq, data: point.data })
        }
      })
      done += 1
      progress(done, rooms.length)
    }
  }

  private async folderStart(folderId: string): Promise<void> {
    const opened = await this.ready(folderId)
    if (!opened) throw new Error('The server is not reachable.')
    const room = folderRoom(folderId)
    const epoch = this.socket.epochOf(room)
    const key = await this.keys.folderRoomCrypto(folderId, null).key(epoch)
    if (!key) throw new Error('The key of the shared folder is not here yet.')
    // Both at once, as `DocHandle.startingState`: the other devices write the folder's name in just now.
    const uptoSeq = this.socket.lastSeqOf(room)
    const update = Y.encodeStateAsUpdate(opened.index.doc)
    const state = await this.keys.packAsOwner(room, epoch, Date.now(), update)
    const data = await encrypt(key, state, snapshotAad(room, epoch))
    await this.api.startSnapshot(room, { epoch, uptoSeq, data: toBase64(data) })
  }

  /**
   * A member confirmed anew after they replaced their keys: the folder keys
   * they hold sealed anew to their new one, and the folder with every note in
   * it to a new epoch (as `Sharing.renewFor` does for a note).
   */
  async renewFor(account: string): Promise<void> {
    for (const folderId of this.ownFolderIds()) {
      const room = folderRoom(folderId)
      const sealed = await this.api.sealedEpochs(room)
      const epochs = this.keys.renewalEpochs(room, sealed.members[account] ?? [], sealed.epoch, this.sharing.sinceOf(room, account))
      if (epochs.length === 0) continue
      const recipient = (await this.sharing.memberKeys([{ account }], { kind: 'folder', folderId })).get(account)
      if (!recipient) continue
      await this.api.reseal({ room, keys: { [account]: await this.keys.sealFolderKeys(folderId, epochs, recipient) } })
      await this.rotate(folderId)
      log.info(`${this.index.folder(folderId)?.path ?? folderId}: sealed anew to ${account.slice(0, 8)}'s new keys`)
    }
  }

  /**
   * This vault's notes in a folder of its own, those in the trash too: restored and later shared on their own, a deleted
   * note kept the start a folder gave someone revoked from it (audit 9, L4).
   */
  private ownNotesOf(folderId: string): string[] {
    return [...this.index.live(), ...this.index.deleted()].filter(({ entry }) => entry.folder === folderId && !entry.owner).map(({ docId }) => docId)
  }

  async revoke(folderId: string, account: string): Promise<void> {
    try {
      await this.rotate(folderId, account)
    } catch (error) {
      // The floors stand past the server's epochs, the folder's and every note's: moved past them now, or nothing in the
      // folder is written until a reconnect more than a minute later names them (audit 8, M2). Taken after all - the
      // answer lost -, the catch-up finds the folder there and does nothing.
      void this.catchUpRefused(folderId)
      throw error
    }
    this.sharing.recordRole(folderRoom(folderId), account, null)
    // Where their access to a note's history began went with the folder too, unless the note is theirs on its own: kept,
    // a later share of the note without history renewed every epoch the server listed (audit 7, L2).
    this.sharing.forgetFolderStarts(this.ownNotesOf(folderId), [account])
    log.info(`${this.index.folder(folderId)?.path ?? folderId}: access of ${account} revoked`)
  }

  /**
   * Shares the folder at `path` through a link (1.0.10, `docs/PHASE9.md`): a member without an account, always without
   * history (Q1). Made a shared folder first if it is none yet - every note and file of it in it -, then moved to a new
   * epoch with a starting point in every room, as for a share without history; the link gets the key of that epoch
   * alone, and every later one by the account's record of it (`Sharing.memberKeys`).
   */
  async makeLink(
    lies: string,
    role: ShareRole,
    expires: number | null,
    label: string,
    progress: (done: number, total: number) => void = () => undefined
  ): Promise<ShareLinkRecord> {
    const at = Date.now()
    const path = this.namedAt(lies)
    const folderId = await this.ownFolder(path)
    const opened = await this.ready(folderId)
    if (!opened) throw new Error('The server is not reachable.')
    await this.takeIn(folderId, path, opened.index, at, () => undefined)
    await this.sharing.devicesKnow(FOLDER_TOLD_MS)
    const room = folderRoom(folderId)
    const { record, bundle, access, recipient } = await this.sharing.prepareLink(room, role, expires, label, opened.index.name || baseName(path), at)
    try {
      await this.rotate(folderId)
      await this.startingPoints(folderId, progress)
      await this.retrying(async () => {
        const state = await this.api.folderState(folderId)
        const missing = [state.start, ...(state.notes ?? []).map((note) => note.start)].some((start) => start === null)
        if (missing) await this.startingPoints(folderId, progress)
        const keys = await this.keys.sealFolderKeys(folderId, [state.epoch], recipient)
        await this.api.makeLink({ room, linkId: record.linkId, role, expires, access, bundle, keys })
      })
    } catch (error) {
      this.sharing.forgetLink(record.linkId)
      throw error
    }
    log.info(`${path}: shared through a link to ${role}, ${expires === null ? 'never ending' : `until ${new Date(expires).toISOString()}`}`)
    this.options.marked?.({ kind: 'shared', at, path, folder: true })
    return record
  }

  /** Ends a folder's link: the folder and every note in it move to an epoch the link never gets, its guests disconnected. */
  async revokeLink(folderId: string, linkId: string): Promise<void> {
    try {
      await this.rotate(folderId, { linkId })
    } catch (error) {
      // The server knows no such link: revoked from another device, or never taken - the record goes, so the catch-up seals
      // it nothing. Either way the floors stand past the server's epochs and the folder moves past them (as `revoke`).
      const gone = error instanceof ApiError && error.status === 404
      if (gone) this.sharing.forgetLink(linkId)
      void this.catchUpRefused(folderId)
      if (gone) return
      throw error
    }
    this.sharing.forgetLink(linkId)
    log.info(`${this.index.folder(folderId)?.path ?? folderId}: a link to it revoked`)
  }

  /**
   * Changes what someone may do in the folder, which moves to a new epoch
   * whose key carries their certificate or not - as a note's role does.
   */
  async setRole(folderId: string, account: string, role: ShareRole): Promise<void> {
    this.sharing.recordRole(folderRoom(folderId), account, role)
    if (role === 'read') await this.api.setFolderRole(folderId, { account, role })
    await this.rotate(folderId)
    if (role === 'write') await this.api.setFolderRole(folderId, { account, role })
  }

  members(folderId: string): Promise<FolderStateResponse> {
    return this.api.folderState(folderId)
  }

  /** The owner ends the share for everyone; each keeps the folder as their own. */
  async end(folderId: string): Promise<void> {
    const at = Date.now()
    await this.retrying(async () => {
      const state = await this.api.folderState(folderId)
      const notes: Record<string, NoteRotation> = {}
      for (const note of state.notes ?? []) {
        if (note.members.length === 0 && !this.sharing.hasLinks(docRoom(note.docId))) continue
        const next = this.keys.nextEpoch(docRoom(note.docId), note.epoch)
        notes[note.docId] = { epoch: next, keys: await this.sealForMembers(note.docId, note.members, next, null) }
      }
      await this.api.endFolder(folderId, { notes })
    })
    // The server ended the folder's links with it (1.0.10): their records would only be listed as links no longer there.
    this.sharing.forgetLinksOf(folderRoom(folderId))
    this.sharing.forgetFolderStarts(this.ownNotesOf(folderId))
    this.finish(folderId, 'endedAt')
    const path = this.index.folder(folderId)?.path ?? folderId
    log.info(`${path}: no longer shared`)
    this.options.marked?.({ kind: 'share-ended', at, path, folder: true })
  }

  /** The vault's record of a folder whose share is over, and its notes no longer in it. */
  private finish(folderId: string, how: 'endedAt' | 'leftAt'): void {
    const folder = this.index.folder(folderId)
    if (!folder) return
    this.index.setFolder(folderId, { ...folder, [how]: Date.now(), updatedAt: Date.now() })
    for (const { docId, entry } of this.index.live()) {
      if (entry.folder === folderId && !entry.owner) this.index.setFolderOf(docId, null)
    }
    this.letFilesGo()
  }

  /**
   * Files of shared folders whose share is over are this vault's own. Left linked - as every version before 1.1.21 did -, one
   * stayed behind when its owner shared the folder anew, and what a former member had changed in the copy they kept went to
   * everyone once they were given the folder again.
   */
  private letFilesGo(): void {
    // Those in the trash too: brought back, one was the share's again (audit 21, L4).
    for (const { fileId, entry } of [...(this.attachments?.liveFiles() ?? []), ...(this.attachments?.tombstones() ?? [])]) {
      const folder = entry.folder && this.index.folder(entry.folder.id)
      if (!entry.folder || !folder || (!folder.endedAt && !folder.leftAt)) continue
      this.attachments?.setFolderLink(fileId, null)
      this.attachments?.setFolderBase(entry.folder.id, entry.folder.file, null)
    }
  }

  /** The folder itself was deleted here: its owner ends the share (E4.3), anyone else leaves it. */
  private async folderGone(folderId: string): Promise<void> {
    const folder = this.index.folder(folderId)
    if (!folder || folder.endedAt || folder.leftAt) return
    if (!folder.owner) {
      const people = await this.peopleOf(folderId)
      await this.end(folderId)
      if (people.length > 0) this.news({ kind: 'folder-deleted', path: folder.path, people })
      return
    }
    await this.leave(folderId)
  }

  // --- someone else's folders ------------------------------------------------------------

  /** A member leaves a folder and keeps nothing of it; notes they placed elsewhere carry on as their own. */
  async leave(folderId: string): Promise<void> {
    // The server's word that the share ended can come before its answer, and is no news here.
    this.parting.set(folderId, 'leave')
    try {
      await this.api.leaveFolder(folderId)
    } finally {
      this.parting.delete(folderId)
    }
    this.finish(folderId, 'leftAt')
    await this.close(folderId)
    for (const { docId, entry } of this.index.live()) {
      if (entry.folder === folderId) await this.keepOrFork(docId)
    }
    log.info(`${this.index.folder(folderId)?.path ?? folderId}: left`)
  }

  /** A member keeps the whole folder as their own and leaves it. */
  async detach(folderId: string): Promise<void> {
    // The dialog that asked says so itself.
    this.parting.set(folderId, 'detach')
    try {
      await this.api.detachFolder(folderId)
      await this.ended(folderId)
    } finally {
      this.parting.delete(folderId)
    }
  }

  /**
   * The share of someone else's folder ended - revoked, ended by its owner,
   * detached, the owner's account removed: every note of it carries on as
   * this vault's own, where it lies (invariant 20). A note shared on its own
   * as well stays shared that way.
   */
  async ended(folderId: string): Promise<void> {
    const parting = this.parting.get(folderId)
    const folder = this.index.folder(folderId)
    if (parting === 'leave' || !folder?.owner || folder.endedAt || folder.leftAt) return
    const at = Date.now()
    this.options.marked?.({ kind: 'share-ended', at, path: folder.path, folder: true })
    this.index.setFolder(folderId, { ...folder, endedAt: Date.now(), updatedAt: Date.now() })
    this.letFilesGo()
    await this.close(folderId)
    let kept = 0
    let reason: ForkReason | undefined
    for (const { docId, entry } of this.index.live()) {
      if (entry.folder !== folderId) continue
      await this.keepOrFork(docId)
      reason ??= this.sharing.endReason(docId)
      kept += 1
    }
    log.info(`${folder.path}: the share of the folder with ${folder.owner} ended, ${kept} note(s) kept`)
    // Deleted on another device of this account, nothing is kept: the notice must not say otherwise.
    if (!parting) this.news({ kind: 'ended', path: folder.path, owner: this.sharing.nameOf(folder.owner), kept, reason })
  }

  private async keepOrFork(docId: string): Promise<void> {
    try {
      await this.api.members(docId)
      // Still shared on its own: no longer the folder's.
      this.index.setFolderOf(docId, null)
    } catch {
      await this.sharing.endShare(docId)
    }
  }

  /** Accepts every folder waiting, if this vault may without asking. Returns how many still wait. */
  async checkIncoming(): Promise<number> {
    const { folders } = await this.api.incomingFolders()
    if (!this.options.autoAccept()) return folders.length
    for (const incoming of folders) {
      // As a note's: someone whose keys this device does not know yet waits for their record.
      if (!this.sharing.knowsSigner(incoming.owner)) {
        log.info(`the folder ${incoming.folderId}: shared by ${incoming.owner.slice(0, 8)}, whose keys this device does not know yet; taken in once it does`)
        continue
      }
      try {
        await this.accept(incoming)
      } catch (error) {
        log.error(`accepting the folder ${incoming.folderId} failed`, error)
      }
    }
    return 0
  }

  incoming(): Promise<IncomingFolder[]> {
    return this.api.incomingFolders().then((response) => response.folders)
  }

  async accept(incoming: IncomingFolder): Promise<string> {
    const existing = this.index.folder(incoming.folderId)
    let path = existing && !existing.endedAt && !existing.leftAt ? existing.path : null
    if (!path) {
      const title = (await this.keys.openTitle(incoming.folderId, incoming.title, incoming.owner)) || 'Shared folder'
      const root = this.options.shareFolder().replace(/^\/+|\/+$/g, '')
      path = this.freeFolderPath(joinPath(root, safeName(title)))
      this.index.setFolder(incoming.folderId, { path, owner: incoming.owner, role: incoming.role, updatedAt: Date.now() })
    }
    await this.api.acceptFolder(incoming.folderId, this.keys.vaultId)
    if (!this.app.vault.getAbstractFileByPath(path)) await this.ensureFolder(path)
    await this.opened(incoming.folderId)
    log.info(`${path}: a folder shared by ${incoming.owner} to ${incoming.role}, added`)
    this.news({ kind: 'accepted', path, owner: this.sharing.nameOf(incoming.owner) })
    return path
  }

  private async ensureFolder(path: string): Promise<void> {
    if (!path || this.app.vault.getAbstractFileByPath(path)) return
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
    await this.ensureFolder(parent)
    try {
      await this.app.vault.createFolder(path)
    } catch {
      // Created meanwhile, which is all we wanted.
    }
  }

  async onNotify(kind: NotifyKind, notice: FolderNotice): Promise<void> {
    switch (kind) {
      case 'folder-added':
        await this.checkIncoming()
        return
      case 'folder-changed': {
        const folder = this.index.folder(notice.folderId)
        this.peopleCache.delete(notice.folderId)
        if (notice.left && folder && !folder.owner) {
          this.news({ kind: 'left', path: folder.path, who: this.sharing.nameOf(notice.left) })
        }
        if (notice.role && folder?.owner && folder.role !== notice.role) {
          this.index.setFolder(notice.folderId, { ...folder, role: notice.role, updatedAt: Date.now() })
          this.socket.setReadOnly(folderRoom(notice.folderId), notice.role === 'read')
          await this.schedule(notice.folderId)
        }
        return
      }
      case 'folder-removed':
        await this.ended(notice.folderId)
        return
      default:
        return
    }
  }

  /** The server ended this account's access to a folder room. */
  onRevoked(room: string): Promise<void> {
    return this.ended(roomSubject(room))
  }

  /** Before a contact goes: every folder shared with them ends for them, theirs are left. */
  async endWith(account: string): Promise<void> {
    for (const { folderId, folder } of this.index.liveFolders()) {
      try {
        if (folder.owner === account) await this.detach(folderId)
        else if (!folder.owner && (await this.api.folderState(folderId)).members.some((member) => member.account === account)) {
          await this.revoke(folderId, account)
        }
      } catch (error) {
        log.error(`ending the folder ${folderId} with ${account} failed`, error)
      }
    }
  }

  /** The folder a note of this vault is in, and whether this account owns it. */
  folderOf(docId: string): { folderId: string; folder: VaultFolder } | null {
    const folderId = this.index.entry(docId)?.folder
    const folder = folderId ? this.index.folder(folderId) : undefined
    return folderId && folder && !folder.endedAt && !folder.leftAt ? { folderId, folder } : null
  }

  /** The epoch a note's next key is taken from, for single shares of notes in a folder. */
  nextTie(folderId: string): Promise<number> {
    return this.currentEpoch(folderId)
  }

  /** Whether this account's share of a folder ended, was left or is being kept as its own. */
  over(folderId: string): boolean {
    const folder = this.index.folder(folderId)
    return this.parting.has(folderId) || Boolean(folder?.endedAt || folder?.leftAt)
  }

  /** The folder's document as this device has it. */
  documentOf(folderId: string): FolderIndex | undefined {
    return this.open.get(folderId)?.index
  }
}
