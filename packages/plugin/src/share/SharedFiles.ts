import { TFile, getLinkpath, type App } from 'obsidian'
import { Notice } from '../notices.js'
import * as Y from 'yjs'
import { NOTE_ATTACHMENTS_FIELD, NOTE_SHARE_FIELD, docRoom, isCanvasPath, isFilePath, vaultPathProblem, type AttachmentEntry, type IndexEntry, type SharedAttachment } from '@mycel/shared'
import type { ConnectApi } from '../account/api.js'
import type { SharedBase } from '../sync/AttachmentIndex.js'
import type { AttachmentStore } from '../sync/AttachmentStore.js'
import type { DocHandle } from '../sync/DocHandle.js'
import type { DocStore } from '../sync/DocStore.js'
import { docHolds, writeOf } from '../sync/FolderIndex.js'
import { numbered } from '../sync/renames.js'
import { vaultHolds } from '../sync/vaultPaths.js'
import { mergeBases, mergedCards, versionStep, versionsHeld } from './sharedVersion.js'
import { log } from '../log.js'

// The files a shared note embeds or links travel with it, both ways. The
// note's own document carries a list: for each link, the content's hash and
// where it lies, with the key to read it - encrypted with the note, so
// everyone in the note can read it and nobody else.
//
// For each link this device keeps a base, the version it last saw its file
// and the list agree on, and the rules of step 1 apply: whoever changed it,
// the other side follows - if the list's version replaced this one knowingly;
// changed on both sides, both are kept. What comes in is copied into this
// vault's own store and is a file of the vault like any other.

export interface SharedFilesOptions {
  /** The share folder; files that come in go below `<folder>/Attachments`. */
  folder: () => string
  syncTimeoutMs: number
  /**
   * How long a link no list names and no claim of this account's covers waits
   * before this device says so in its log: the claim of a link just typed
   * comes a moment after the text.
   */
  claimDelayMs: number
  /**
   * Whether this account typed a link to `ref` in the note, as its signed
   * claim says (`LinkClaims`). Only then does a file of this vault go to
   * everyone in the note for it.
   */
  claimed: (docId: string, ref: string) => boolean
  /**
   * Notes of shared folders: whether their files outside the folder go along
   * is the folder's choice, and a link to a file of the folder travels with the
   * folder - it must not come in twice.
   */
  folders?: {
    linkedFilesOf(docId: string): boolean | null
    linksIntoFolder(docId: string, ref: string, target: string | null): boolean
  }
}

/** What naming this vault's blobs in a list takes; the key ring in the plugin. */
export interface SharedFileKeys {
  readonly accountId: string
  readonly vaultId: string
  blobId(hash: string): Promise<string>
  blobKeyForShare(blobId: string): Promise<string>
}

const ORIGIN = 'shared-files'
const RESCHEDULE_MS = 300

export function attachmentsShared(doc: Y.Doc): boolean {
  return doc.getMap(NOTE_SHARE_FIELD).get('attachments') === true
}

/** The owner's choice for the note; everyone in it reads the same document. */
export function setAttachmentsShared(doc: Y.Doc, shared: boolean): void {
  if (attachmentsShared(doc) === shared) return
  doc.transact(() => doc.getMap(NOTE_SHARE_FIELD).set('attachments', shared), ORIGIN)
}

/** A link to a file that is not a note: something with an extension other than `.md`. */
function isFileRef(ref: string): boolean {
  const name = ref.slice(ref.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 && name.slice(dot + 1).toLowerCase() !== 'md'
}

function safeSegment(name: string): string {
  return name.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim() || 'Shared note'
}

interface Note {
  docId: string
  file: TFile
  handle: DocHandle
  list: Y.Map<SharedAttachment>
  room: string
  isOwner: boolean
  canWrite: boolean
  refs: Set<string>
}

export class SharedFiles {
  private readonly timers = new Map<string, number>()
  private readonly running = new Map<string, Promise<void>>()
  /** `${docId}:${ref}` -> when this device first saw that link with no list entry. */
  private readonly unlisted = new Map<string, number>()
  private readonly watched = new WeakSet<Y.Doc>()
  /** Notes whose last pass found no file, neither linked nor listed. */
  private readonly without = new Set<string>()
  private readonly warned = new Set<string>()
  /** `${docId}:${ref}`: links whose file this device may share (`approve`). */
  private readonly approved = new Set<string>()
  /** `${docId}:${ref}`: links left alone here, said once in the log. */
  private readonly leftAlone = new Set<string>()
  private stopped = false
  private ready = false

  constructor(
    private readonly app: App,
    private readonly store: DocStore,
    private readonly attachments: AttachmentStore,
    private readonly api: ConnectApi,
    private readonly keys: SharedFileKeys,
    private readonly options: SharedFilesOptions
  ) {
    attachments.onLocalChange((change) => this.onLocalChange(change))
  }

  start(): void {
    if (this.stopped) return
    this.ready = true
    this.letGo()
    this.scheduleAll()
  }

  /**
   * The files of notes whose share with this account ended are its own from then on, as the notes are. Left tied to them, as
   * before 1.1.21, what the person changed in a picture they had kept went to the owner once the note was shared with them again.
   */
  letGo(): void {
    this.attachments.letGoOfNotes((docId) => {
      const note = this.store.entry(docId)
      return Boolean(note?.deletedAt && note.forkedTo)
    })
  }

  stop(): void {
    this.stopped = true
    for (const timer of this.timers.values()) window.clearTimeout(timer)
    this.timers.clear()
  }

  /**
   * Every note shared either way. Cheap to call often: each note is debounced, and one without files that is not open stays
   * closed - it was opened every minute for nothing. A change to it, here or elsewhere, schedules it by itself.
   */
  scheduleAll(): void {
    for (const { docId } of this.store.sharedEntries()) {
      if (this.without.has(docId) && !this.store.isLoaded(docId)) {
        const file = this.store.fileFor(docId)
        if (file && this.refsOf(file).size === 0) continue
      }
      this.schedule(docId)
    }
  }

  /** A note's text changed: its links may have. */
  noteChanged(file: TFile): void {
    const docId = this.store.docIdForPath(file.path)
    const entry = docId ? this.store.entry(docId) : undefined
    if (docId && entry && (entry.shared || entry.owner)) this.schedule(docId)
  }

  schedule(docId: string, delayMs = RESCHEDULE_MS): void {
    if (!this.ready || this.stopped) return
    const previous = this.timers.get(docId)
    if (previous !== undefined) window.clearTimeout(previous)
    this.timers.set(
      docId,
      window.setTimeout(() => {
        this.timers.delete(docId)
        void this.run(docId)
      }, delayMs)
    )
  }

  /** One pass per note at a time; a pass asked for meanwhile runs after it. */
  run(docId: string): Promise<void> {
    const previous = this.running.get(docId) ?? Promise.resolve()
    const next = previous
      .then(() => this.sync(docId))
      .catch((error: unknown) => log.warn(`syncing the files of a shared note failed`, error))
    this.running.set(docId, next)
    void next.then(() => {
      if (this.running.get(docId) === next) this.running.delete(docId)
    })
    return next
  }

  /** Lets the note's list wake this up when another device changes it. */
  private watch(docId: string, doc: Y.Doc): void {
    if (this.watched.has(doc)) return
    this.watched.add(doc)
    doc.getMap(NOTE_ATTACHMENTS_FIELD).observe((event) => {
      if (event.transaction.origin !== ORIGIN) this.schedule(docId)
    })
    doc.getMap(NOTE_SHARE_FIELD).observe(() => this.schedule(docId))
  }

  /** The files a note embeds or links that would go along with it: how many, how large. */
  summary(file: TFile): { count: number; bytes: number } {
    let count = 0
    let bytes = 0
    for (const ref of this.refsOf(file)) {
      const target = this.app.metadataCache.getFirstLinkpathDest(ref, file.path)
      const known = target ? this.attachments.fileAt(target.path) : null
      if (!known) continue
      count += 1
      bytes += known.entry.size
    }
    return { count, bytes }
  }

  /** The links of a note that point at files, not notes, as Obsidian reports them. */
  private refsOf(file: TFile): Set<string> {
    const cache = this.app.metadataCache.getFileCache(file)
    const refs = new Set<string>()
    for (const link of [...(cache?.embeds ?? []), ...(cache?.links ?? [])]) {
      let ref = getLinkpath(link.link)
      try {
        ref = decodeURI(ref)
      } catch {
        // Not URL-encoded after all.
      }
      if (!isFileRef(ref)) continue
      const target = this.app.metadataCache.getFirstLinkpathDest(ref, file.path)
      if (target && target.extension === 'md') continue
      refs.add(ref)
    }
    return refs
  }

  private async sync(docId: string): Promise<void> {
    if (this.stopped || !this.attachments.isReady) return
    const entry = this.store.entry(docId)
    if (!entry || entry.deletedAt || !(entry.shared || entry.owner)) return
    const file = this.store.fileFor(docId)
    if (!file) return
    // Kept open for the whole pass: it uploads and downloads between reading the note's list and writing into it.
    await this.store.using(docId, (handle) => this.syncOpen(docId, entry, file, handle))
  }

  private async syncOpen(docId: string, entry: IndexEntry, file: TFile, handle: DocHandle): Promise<void> {
    this.without.delete(docId)
    this.watch(docId, handle.doc)
    // Unknown is not empty (invariant 1): nothing is done against a list the
    // server has not sent.
    if (!(await handle.whenRemoteReady(this.options.syncTimeoutMs)) || handle.pristine) return
    const byFolder = this.options.folders?.linkedFilesOf(docId) ?? null
    if (byFolder === false || (byFolder === null && !attachmentsShared(handle.doc))) return
    const isOwner = !entry.owner
    const refs = this.refsOf(file)
    if (refs.size === 0 && handle.doc.getMap(NOTE_ATTACHMENTS_FIELD).size === 0) {
      this.without.add(docId)
      return
    }
    if (byFolder !== null) {
      for (const ref of Array.from(refs)) {
        const target = this.app.metadataCache.getFirstLinkpathDest(ref, file.path)
        if (this.options.folders?.linksIntoFolder(docId, ref, target?.path ?? null)) refs.delete(ref)
      }
    }
    const note: Note = {
      docId,
      file,
      handle,
      list: handle.doc.getMap<SharedAttachment>(NOTE_ATTACHMENTS_FIELD),
      room: docRoom(docId),
      isOwner,
      canWrite: isOwner || entry.role === 'write',
      refs
    }
    // Links first, then what the list holds beyond them - so a renamed link
    // finds the file that came in under its old name before that one goes.
    const order = [...note.refs, ...Array.from(note.list.keys()).filter((ref) => !note.refs.has(ref))]
    for (const ref of order) {
      if (this.stopped) return
      try {
        await this.syncRef(note, ref)
      } catch (error) {
        log.warn(`${note.file.path}: the file behind ${ref} could not be synced`, error)
      }
    }
  }

  /**
   * The file this vault has for a link: one that came in for it, the one this
   * device last agreed on, or the one the link resolves to.
   */
  private localFor(note: Note, ref: string): { fileId: string; entry: AttachmentEntry } | null {
    const delivered = this.attachments.delivered(note.docId, ref)
    if (delivered) return delivered
    const base = this.attachments.sharedBase(note.docId, ref)
    if (base) {
      const known = this.attachments.fileAt(base.path)
      if (known) return known
    }
    const target = this.app.metadataCache.getFirstLinkpathDest(ref, note.file.path)
    return target && target.extension !== 'md' ? this.attachments.fileAt(target.path) : null
  }

  private async syncRef(note: Note, ref: string): Promise<void> {
    const { docId } = note
    if (this.attachments.isDeclined(docId, ref)) return
    const listed = note.list.get(ref)
    const base = this.attachments.sharedBase(docId, ref)
    const local = this.localFor(note, ref)

    if (!note.refs.has(ref)) {
      // The link left the note. Whoever received the file keeps it; there is
      // no remote delete. A writer drops it from the list.
      if (listed && note.canWrite && (listed.by === this.keys.accountId || note.isOwner)) {
        note.handle.doc.transact(() => note.list.delete(ref), ORIGIN)
        const stillNamed = Array.from(note.list.values()).some((other) => other.blob === listed.blob && other.account === listed.account)
        if (!stillNamed) {
          await this.api.attachBlobs(note.room, { detach: [{ account: listed.account, vault: listed.vault, blob: listed.blob }] })
        }
        log.info(`${note.file.path}: ${ref} is no longer linked; no longer shared`)
      }
      this.attachments.setSharedBase(docId, ref, null)
      return
    }
    // The base comes with the vault index, apart from the note: another device of this account put in a version, and
    // its frame for the note is still on its way here. Decided against the older list, it put that version in twice.
    if (base?.write && !docHolds(note.handle.doc, base.write)) return

    if (!listed) {
      if (!local || !note.canWrite) return
      const key = `${docId}:${ref}`
      // A link is text anyone who may write in the note can type: one naming a
      // file of this vault - `![[passport.pdf]]` - had every such device hand
      // its own file of that name to everyone in the note, unasked. A file goes
      // out only for a link this account typed - here, or on another of its
      // devices, as its signed claim says -, one in the note when it was
      // shared from here, or one the user said yes to. A link someone else
      // typed means a file of theirs, and nobody here is asked about it.
      if (this.options.claimed(docId, ref)) this.approved.add(key)
      if (!this.approved.has(key)) {
        const seen = this.unlisted.get(key) ?? Date.now()
        this.unlisted.set(key, seen)
        const waited = Date.now() - seen
        if (waited < this.options.claimDelayMs) {
          this.schedule(docId, this.options.claimDelayMs - waited + 50)
          return
        }
        if (!this.leftAlone.has(key)) {
          this.leftAlone.add(key)
          log.info(`${note.file.path}: ${ref} names ${local.entry.path} of this vault, but this account did not type the link; not shared`)
        }
        return
      }
      await this.publish(note, ref, local, undefined)
      return
    }
    this.unlisted.delete(`${docId}:${ref}`)

    if (!local) {
      // Nothing here for this link yet.
      await this.deliver(note, ref, listed)
      return
    }
    const had = this.attachments.hadBefore(local.fileId, listed.hash) || (base?.holds ?? []).includes(listed.hash)
    const unseen = this.attachments.unseen(local.fileId, base)
    const next = versionStep(local.entry.hash, base, listed, had, unseen !== null)
    switch (next.step) {
      case 'agree':
        this.agree(note, ref, listed, local.entry.path)
        return
      case 'wait':
        // The list holds this vault's write and names the version it replaced all the same: lost to a set made at the
        // same moment, and put in again.
        if (base?.write && note.canWrite) await this.publish(note, ref, local, listed.hash)
        return
      case 'unrelated':
        // Only a file of this vault's own that happens to share the name: the note's file comes in next to it.
        if (!local.entry.via) {
          await this.deliver(note, ref, listed)
          return
        }
        break
      case 'adopt':
        // Changed here after all, while this waited for the file: the next pass weighs that.
        if (!(await this.attachments.adopt(local.fileId, listed, note.room))) return
        log.info(`${note.file.path}: ${ref} changed in the shared note`)
        this.agree(note, ref, listed, local.entry.path)
        return
      case 'publish':
        // A reader's change stays here; the next version from the list meets it as a conflict.
        if (note.canWrite) await this.publish(note, ref, local, next.prev)
        return
      case 'keep-both':
        if (await this.merge(note, ref, local, listed, mergeBases(base, listed, had, unseen ?? undefined))) return
        break
    }
    if (await this.keepAside(note, ref, local.fileId, listed)) this.agree(note, ref, listed, local.entry.path)
  }

  /**
   * A canvas changed here and in the note, merged where it is known what both were made from (1.1.6): this vault
   * then agrees on the list's version, which the merge knew, and someone who may write puts the merge into the list in
   * its place. A reader's merge stays here, as a reader's change does. False when both are to be kept as two files.
   * `from`: what both were made from (`mergeBases`).
   */
  private async merge(
    note: Note,
    ref: string,
    local: { fileId: string; entry: AttachmentEntry },
    listed: SharedAttachment,
    from: string[]
  ): Promise<boolean> {
    if (from.length === 0 || !isCanvasPath(local.entry.path)) return false
    const merged = await this.attachments.mergeShared(local.fileId, listed, note.room, from)
    if (merged.kind === 'cannot') return false
    if (merged.kind === 'moved') return true
    this.agree(note, ref, listed, local.entry.path, merged.hash)
    const now = this.attachments.entryOf(local.fileId)
    if (note.canWrite && now && merged.hash !== listed.hash) await this.publish(note, ref, { fileId: local.fileId, entry: now }, listed.hash, local.entry.hash)
    if (merged.conflicts > 0) {
      new Notice(
        `${ref} was changed here and in the shared note "${note.file.basename}", and the changes are merged. ${mergedCards(merged.conflicts)}`,
        12_000
      )
    }
    return true
  }

  /**
   * The user's yes for one link - or, without `ref`, for every link the note
   * has now: it is being shared from here, with what it shows. A yes for one
   * link comes from a notice of before 0.9.11, which still works from the
   * notification center.
   */
  approve(docId: string, ref?: string): void {
    if (ref !== undefined) {
      this.approved.add(`${docId}:${ref}`)
    } else {
      const file = this.store.fileFor(docId)
      // Not what the file of a note in an excluded folder links to: written there, it is in no one else's note.
      if (file && !this.store.isExcluded(file.path)) for (const link of this.refsOf(file)) this.approved.add(`${docId}:${link}`)
    }
    this.schedule(docId)
  }

  /** `into`: this vault's version that came of merging the list's into it. */
  private agree(note: Note, ref: string, listed: SharedAttachment, path: string, into?: string): void {
    this.attachments.setSharedBase(note.docId, ref, this.agreed(note, ref, listed, path, into))
    this.checkResolves(note, ref, path)
  }

  /**
   * This vault agrees on the list's version: the one it replaced and the write that put it there go with the base - and
   * when it is this vault's own, the version it replaced in turn, which a write lost later brings back (`wait`).
   */
  private agreed(note: Note, ref: string, listed: SharedAttachment, path: string, into?: string): SharedBase {
    const current = this.attachments.sharedBase(note.docId, ref)
    const again = current?.hash === listed.hash
    const base: SharedBase = again && current.prev !== undefined ? { hash: listed.hash, path, prev: current.prev } : { hash: listed.hash, path }
    if (typeof listed.prev === 'string') base.parent = listed.prev
    const merged = into ?? (again ? current.into : undefined)
    if (merged !== undefined) base.into = merged
    const holds = versionsHeld(listed.prev, listed.holds, again ? current.holds : undefined).filter((held) => held !== listed.hash)
    if (holds.length > 0) base.holds = holds
    const write = writeOf(note.list, ref)
    if (write) base.write = write
    return base
  }

  /**
   * The list names this vault's file for the link; the server lets the others read it first. `merged`: the version of
   * this vault's a merge took in besides `prev`.
   */
  private async publish(note: Note, ref: string, local: { fileId: string; entry: AttachmentEntry }, prev: string | undefined, merged?: string): Promise<void> {
    const { hash, size, path } = local.entry
    // What it was made from: the version the list replaced, the one merged in, what this vault agreed on and what that held.
    const was = this.attachments.sharedBase(note.docId, ref)
    const holds = versionsHeld(prev, merged, was?.hash, was?.holds).filter((held) => held !== hash)
    const blob = await this.keys.blobId(hash)
    await this.api.attachBlobs(note.room, { attach: [{ account: this.keys.accountId, vault: this.keys.vaultId, blob }] })
    const key = await this.keys.blobKeyForShare(blob)
    // Another device of the account changed the file or agreed on another version while this waited: the next pass weighs
    // that (as `FolderFiles.publishNow`) - unless the list names nothing for the link: that pass would end here again.
    const agreed = this.attachments.sharedBase(note.docId, ref)
    const live = note.list.has(ref)
    if (this.attachments.entryOf(local.fileId)?.hash !== hash || agreed?.hash !== was?.hash || (live && this.attachments.unseen(local.fileId, agreed))) {
      this.schedule(note.docId)
      return
    }
    const listed: SharedAttachment = {
      account: this.keys.accountId,
      vault: this.keys.vaultId,
      blob,
      key,
      hash,
      size,
      updatedAt: Date.now(),
      by: this.keys.accountId
    }
    if (local.entry.saved) listed.saved = local.entry.saved
    if (prev) listed.prev = prev
    if (holds.length > 0) listed.holds = holds
    note.handle.doc.transact(() => note.list.set(ref, listed), ORIGIN)
    const base: SharedBase = prev ? { hash, path, prev } : { hash, path }
    if (holds.length > 0) base.holds = holds
    const write = writeOf(note.list, ref)
    if (write) base.write = write
    this.attachments.setSharedBase(note.docId, ref, base)
    log.info(`${note.file.path}: shares ${path} as ${ref}, ${size} bytes`)
  }

  private async deliver(note: Note, ref: string, listed: SharedAttachment): Promise<void> {
    // A link renamed in the note: the file that came in under the old name
    // follows, rather than coming in twice.
    for (const [other, entry] of note.list.entries()) {
      if (other === ref || note.refs.has(other) || entry.hash !== listed.hash) continue
      const moved = this.attachments.delivered(note.docId, other)
      if (!moved) continue
      const path = this.deliveryPath(note, ref)
      if (path === null) return
      this.attachments.reroute(moved.fileId, { docId: note.docId, ref }, path)
      this.attachments.setSharedBase(note.docId, other, null)
      this.attachments.setSharedBase(note.docId, ref, this.agreed(note, ref, listed, path))
      log.info(`${note.file.path}: ${other} was renamed to ${ref}; the file follows`)
      return
    }
    const path = this.deliveryPath(note, ref)
    if (path === null) return
    const fileId = await this.attachments.deliver(path, listed, note.room, { docId: note.docId, ref })
    if (fileId) this.attachments.setSharedBase(note.docId, ref, this.agreed(note, ref, listed, path))
  }

  /**
   * `<share folder>/Attachments/<link>`: Obsidian finds a file by the end of
   * its path, so the link resolves as written. For everyone, the owner too:
   * whatever comes in through a share lands in one place.
   */
  private deliveryPath(note: Note, ref: string): string | null {
    const root = [this.options.folder().replace(/^\/+|\/+$/g, ''), 'Attachments'].filter(Boolean).join('/')
    // The link is written by anyone who may write in the note. A backslash is
    // a separator on Windows - `..\..\x` passed a filter of `/` segments -, and a
    // hidden name is nothing Obsidian lists: both made one segment each, and
    // what does not make a plain segment then goes.
    const clean = ref
      .split(/[/\\]/)
      .map((segment) => segment.replace(/^[. ]+|[. ]+$/g, ''))
      .filter(Boolean)
      .join('/')
    const taken = (path: string): boolean => vaultHolds(this.app.vault, path) || Boolean(this.attachments.fileAt(path))
    const first = `${root}/${clean}`
    if (!isFilePath(first)) {
      log.error(`${note.file.path}: the link ${JSON.stringify(ref)} makes no file path (${vaultPathProblem(first) ?? 'a note'}); its file is left out`)
      return null
    }
    if (!taken(first)) return first
    const second = `${root}/${safeSegment(note.file.basename)}/${clean}`
    let path = second
    for (let n = 2; taken(path); n += 1) path = numbered(second, n)
    return path
  }

  /** False when the file changed on another device meanwhile, and the next pass weighs that. */
  private async keepAside(note: Note, ref: string, fileId: string, listed: SharedAttachment): Promise<boolean> {
    const { moved, path } = await this.attachments.keepAsideAndAdopt(fileId, listed, note.room)
    if (path !== null) {
      new Notice(
        `${ref} was changed here and in the shared note "${note.file.basename}". Both are kept: this vault's version is ${path.slice(path.lastIndexOf('/') + 1)}.`,
        12_000
      )
    }
    return !moved
  }

  /** A file of the user's own with the same name may win the link; links are never rewritten, so say so. */
  private checkResolves(note: Note, ref: string, path: string): void {
    const target = this.app.metadataCache.getFirstLinkpathDest(ref, note.file.path)
    const key = `${note.docId}:${ref}`
    if (!target || target.path === path || this.warned.has(key)) return
    this.warned.add(key)
    log.warn(`${note.file.path}: ${ref} resolves to ${target.path} here, not to the shared ${path}`)
    new Notice(`In "${note.file.basename}", ${ref} shows ${target.path} on this device - a file of the same name. The shared one is ${path}.`, 12_000)
  }

  /**
   * Deleting a file a shared note brings is leaving that file: no device of
   * the account fetches or follows it again, the others keep theirs, and the
   * note stays shared. Bringing it back from the trash rejoins.
   */
  private onLocalChange(change: { kind: 'deleted' | 'restored'; entry: AttachmentEntry }): void {
    const links = change.entry.via ? [change.entry.via] : this.attachments.sharedAt(change.entry.path)
    for (const { docId, ref } of links) {
      if (change.kind === 'deleted') {
        this.attachments.decline(docId, ref)
        log.info(`${change.entry.path}: deleted here, so this account leaves ${ref} of a shared note`)
      } else {
        this.attachments.undecline(docId, ref)
        this.schedule(docId)
      }
    }
  }
}
