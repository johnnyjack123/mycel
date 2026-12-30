import * as Y from 'yjs'
import {
  ATTACHMENTS_FIELD,
  DECLINED_FIELD,
  FOLDER_BASES_FIELD,
  SHARED_BASES_FIELD,
  VERSIONS_FIELD,
  isCanvasPath,
  pathKey,
  type AttachmentEntry,
  type AttachmentVersion,
  type Followed,
  type FolderWrite,
  type SavedAt
} from '@mycel/shared'

/** The content a file of a shared note had when this vault last agreed with the note's list, and where. */
export interface SharedBase {
  hash: string
  path: string
  /**
   * When this vault put its version into the list: the list's version it
   * replaced. Base and list travel apart; a list still showing this one has
   * not caught up yet, and is no news.
   */
  prev?: string
  /**
   * When this vault took the list's version: the one that version replaced, as
   * its writer said (its `prev`). Someone who put in their version at the same
   * moment as that one made theirs from it too, and a canvas both changed is
   * merged against it (1.1.6).
   */
  parent?: string
  /** Earlier versions the agreed one holds, as the list's entry and earlier agreements on it said (1.1.6). */
  holds?: string[]
  /**
   * When the list's version was merged into this vault's: the version of this vault's that came of it, which has seen
   * the list's whatever its own record says (`unseen`) - one that held everything of it already stays as it was, and
   * names nothing new it was made from (1.1.16).
   */
  into?: string
  /** The vault's entry was last written only to do as the folder says (1.1.19, as `IndexEntry.followed`). */
  followed?: Followed
  /**
   * The write to the folder's document - or, since 1.1.6, to a shared note's
   * list - this base agrees with. Base and document travel apart; a document
   * that does not hold it yet is behind this vault, and nothing is decided
   * against it.
   */
  write?: FolderWrite
}

function sameBase(a: SharedBase | undefined, b: SharedBase): boolean {
  return (
    a?.hash === b.hash &&
    a.path === b.path &&
    a.prev === b.prev &&
    a.parent === b.parent &&
    a.into === b.into &&
    a.followed?.at === b.followed?.at &&
    a.followed?.said === b.followed?.said &&
    (a.holds ?? []).join() === (b.holds ?? []).join() &&
    sameWrite(a.write, b.write)
  )
}

function sameWrite(a: FolderWrite | undefined, b: FolderWrite | undefined): boolean {
  return a?.client === b?.client && a?.clock === b?.clock
}

// The files of a vault that are not notes, in the same index document as the
// notes - so they travel, persist and recover with it - but in maps of their
// own. Identity is the file id, as a note's is its document id: a rename
// keeps it, and a delete is a tombstone.

/** How a path and a generation become a file id. */
export type DeriveFileId = (path: string, generation: number) => Promise<string>

/** The entry without its tombstone. */
function live(entry: AttachmentEntry): AttachmentEntry {
  const { deletedAt: _deletedAt, purgedAt: _purgedAt, deciding: _deciding, ...rest } = entry
  return rest
}

/** Since when a file has the content it has; null when an entry from before 1.1.20 does not say. */
export function contentSince(entry: AttachmentEntry): number | null {
  const said = entry.since?.hash === entry.hash ? entry.since.at : entry.saved?.hash === entry.hash ? entry.saved.at : null
  return typeof said === 'number' && Number.isFinite(said) ? said : null
}

/** The entry with other content: what it was made from and when it was saved are the new content's alone. */
function renewed(entry: AttachmentEntry, hash: string, size: number, now: number, savedAt: number): AttachmentEntry {
  const { merged: _merged, saved: _saved, ...rest } = entry
  const next: AttachmentEntry = { ...rest, hash, size, prev: entry.hash, updatedAt: now, since: { hash, at: now } }
  // Only a canvas is ever merged by it. Never later than now: a file can carry any time.
  if (isCanvasPath(entry.path)) next.saved = { hash, at: Math.min(savedAt, now) } satisfies SavedAt
  return next
}

export class AttachmentIndex {
  private readonly files: Y.Map<AttachmentEntry>
  private readonly versionMap: Y.Map<AttachmentVersion>
  private readonly declinedMap: Y.Map<{ at: number }>
  private readonly sharedMap: Y.Map<SharedBase>
  private readonly folderMap: Y.Map<SharedBase>
  private readonly byPath = new Map<string, string>()
  /** Every live path by `pathKey`: what a case-insensitive device takes for one file. */
  private readonly byKey = new Set<string>()
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly doc: Y.Doc,
    private readonly derive: DeriveFileId
  ) {
    this.files = doc.getMap<AttachmentEntry>(ATTACHMENTS_FIELD)
    this.versionMap = doc.getMap<AttachmentVersion>(VERSIONS_FIELD)
    this.declinedMap = doc.getMap<{ at: number }>(DECLINED_FIELD)
    this.sharedMap = doc.getMap<SharedBase>(SHARED_BASES_FIELD)
    this.folderMap = doc.getMap<SharedBase>(FOLDER_BASES_FIELD)
    this.files.observe(() => {
      this.rebuild()
      for (const listener of this.listeners) listener()
    })
    // What another device of the account agreed on with a share says something of the entry beside it (`unseen`).
    for (const bases of [this.sharedMap, this.folderMap]) {
      bases.observe((event) => {
        if (!event.transaction.local) for (const listener of this.listeners) listener()
      })
    }
    this.rebuild()
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private rebuild(): void {
    this.byPath.clear()
    this.byKey.clear()
    // Sorted, so when two ids claim one path every device takes the same one.
    const ids = Array.from(this.files.keys()).sort()
    for (const fileId of ids) {
      const entry = this.files.get(fileId)
      if (!entry || entry.deletedAt) continue
      if (!this.byPath.has(entry.path)) this.byPath.set(entry.path, fileId)
      this.byKey.add(pathKey(entry.path))
    }
  }

  idForPath(path: string): string | undefined {
    return this.byPath.get(path)
  }

  /** Whether a live file has `path` - or a path a case-insensitive device takes for it (audit 2, L10). For finding a free name. */
  pathTaken(path: string): boolean {
    return this.byKey.has(pathKey(path))
  }

  entry(fileId: string): AttachmentEntry | undefined {
    return this.files.get(fileId)
  }

  live(): Array<{ fileId: string; entry: AttachmentEntry }> {
    const result: Array<{ fileId: string; entry: AttachmentEntry }> = []
    this.files.forEach((entry, fileId) => {
      if (!entry.deletedAt) result.push({ fileId, entry })
    })
    return result
  }

  /**
   * Every content the index names anywhere: files live or deleted and what
   * each replaced, versions, and the bases of shared notes' and shared
   * folders' files. Content none of them names is no file's.
   */
  namedHashes(): Set<string> {
    const named = new Set<string>()
    this.files.forEach((entry) => {
      if (entry.purgedAt) return
      named.add(entry.hash)
      if (entry.prev) named.add(entry.prev)
    })
    this.versionMap.forEach((version) => {
      if (!version.purgedAt) named.add(version.hash)
    })
    for (const bases of [this.sharedMap, this.folderMap]) {
      bases.forEach((base) => {
        named.add(base.hash)
        if (base.prev) named.add(base.prev)
        if (base.parent) named.add(base.parent)
      })
    }
    return named
  }

  /**
   * What the next merge of a shared note's or folder's canvas is made against (1.1.6): each base, the version of the
   * list it replaced, and the one the list's version it took had replaced. A version current for minutes keeps no
   * content after a clean-up, and a canvas two people draw on goes back and forth that fast.
   */
  canvasBases(): Set<string> {
    const hashes = new Set<string>()
    for (const bases of [this.sharedMap, this.folderMap]) {
      bases.forEach((base) => {
        if (!isCanvasPath(base.path)) return
        hashes.add(base.hash)
        if (base.prev) hashes.add(base.prev)
        if (base.parent) hashes.add(base.parent)
      })
    }
    return hashes
  }

  deleted(): Array<{ fileId: string; entry: AttachmentEntry }> {
    const result: Array<{ fileId: string; entry: AttachmentEntry }> = []
    this.files.forEach((entry, fileId) => {
      if (entry.deletedAt) result.push({ fileId, entry })
    })
    return result
  }

  /** Live ids sharing a path with another one, sorted; the first of each keeps it. */
  duplicatePaths(): Array<{ path: string; fileIds: string[] }> {
    const byPath = new Map<string, string[]>()
    for (const { fileId, entry } of this.live()) {
      const ids = byPath.get(entry.path)
      if (ids) ids.push(fileId)
      else byPath.set(entry.path, [fileId])
    }
    return Array.from(byPath, ([path, fileIds]) => ({ path, fileIds: fileIds.sort() })).filter(({ fileIds }) => fileIds.length > 1)
  }

  /**
   * The id a new file at this path gets: the first generation the index does
   * not know, for the reason notes do it (`VaultIndex.ensure`) - the id a
   * path derives usually belongs to an earlier file that moved or went.
   */
  async nextId(path: string): Promise<string> {
    let fileId = await this.derive(path, 0)
    for (let generation = 1; this.files.has(fileId); generation += 1) fileId = await this.derive(path, generation)
    return fileId
  }

  /**
   * Registers a new file whose content the server holds. A path the index
   * already has keeps its entry - the caller decides what that means - and
   * its id is returned.
   */
  async add(path: string, hash: string, size: number, via?: AttachmentEntry['via'], folder?: AttachmentEntry['folder']): Promise<string> {
    const existing = this.idForPath(path)
    if (existing) return existing
    const fileId = await this.nextId(path)
    const raced = this.idForPath(path)
    if (raced) return raced
    const now = Date.now()
    const entry: AttachmentEntry = { path, hash, size, updatedAt: now, since: { hash, at: now } }
    if (via) entry.via = via
    if (folder) entry.folder = folder
    this.doc.transact(() => this.files.set(fileId, entry), 'local')
    return fileId
  }

  // --- files of shared folders -------------------------------------------------------

  /** The file of this vault that is a shared folder's file - live or deleted. */
  linked(folderId: string, file: string): { fileId: string; entry: AttachmentEntry } | undefined {
    let found: { fileId: string; entry: AttachmentEntry } | undefined
    this.files.forEach((entry, fileId) => {
      if (entry.folder?.id !== folderId || entry.folder.file !== file) return
      // A live one before a tombstone.
      if (!found || (found.entry.deletedAt && !entry.deletedAt)) found = { fileId, entry }
    })
    return found
  }

  /** Makes a file of this vault a shared folder's file, or - null - an ordinary one again. */
  setFolderLink(fileId: string, folder: AttachmentEntry['folder'] | null): void {
    const entry = this.files.get(fileId)
    if (!entry) return
    if (folder ? entry.folder?.id === folder.id && entry.folder.file === folder.file : !entry.folder) return
    const next: AttachmentEntry = { ...entry }
    if (folder) next.folder = folder
    else delete next.folder
    this.doc.transact(() => this.files.set(fileId, next), 'local')
  }

  /** What this vault last agreed with a shared folder's file: its content, and its path relative to the folder. */
  folderBase(folderId: string, file: string): SharedBase | undefined {
    return this.folderMap.get(`${folderId}:${file}`)
  }

  setFolderBase(folderId: string, file: string, base: SharedBase | null): void {
    const key = `${folderId}:${file}`
    const current = this.folderMap.get(key)
    if (base ? sameBase(current, base) : !current) return
    this.doc.transact(() => {
      if (base) this.folderMap.set(key, base)
      else this.folderMap.delete(key)
    }, 'local')
  }

  /** The live file that came in through this note for this link. */
  delivered(docId: string, ref: string): { fileId: string; entry: AttachmentEntry } | undefined {
    return this.live().find(({ entry }) => entry.via?.docId === docId && entry.via.ref === ref)
  }

  /** Points a delivered file at another link of the same note: the link was renamed. */
  reroute(fileId: string, via: NonNullable<AttachmentEntry['via']>): void {
    const entry = this.files.get(fileId)
    if (!entry) return
    this.doc.transact(() => this.files.set(fileId, { ...entry, via, updatedAt: Date.now() }), 'local')
  }

  /**
   * A file of a shared note as this vault last agreed with the note's list:
   * the content, and the file that holds it. The vault's, not a device's -
   * every device of the account decides the same from it.
   */
  sharedBase(docId: string, ref: string): SharedBase | undefined {
    return this.sharedMap.get(`${docId}:${ref}`)
  }

  setSharedBase(docId: string, ref: string, base: SharedBase | null): void {
    const key = `${docId}:${ref}`
    const current = this.sharedMap.get(key)
    if (base ? sameBase(current, base) : !current) return
    this.doc.transact(() => {
      if (base) this.sharedMap.set(key, base)
      else this.sharedMap.delete(key)
    }, 'local')
  }

  /** Nothing ties a file of this vault to a note whose share is over any more (`SharedFiles.letGo`). */
  letGoOfNotes(over: (docId: string) => boolean): void {
    this.doc.transact(() => {
      // Those in the trash too: brought back, one was the share's again (audit 21, L4).
      for (const { fileId, entry } of [...this.live(), ...this.deleted()]) {
        if (!entry.via || !over(entry.via.docId)) continue
        const { via: _via, ...own } = entry
        this.files.set(fileId, own)
      }
      for (const key of Array.from(this.sharedMap.keys())) if (over(key.slice(0, key.indexOf(':')))) this.sharedMap.delete(key)
    }, 'local')
  }

  /** The links of shared notes whose file this vault keeps at `path`. */
  sharedAt(path: string): Array<{ docId: string; ref: string }> {
    const found: Array<{ docId: string; ref: string }> = []
    this.sharedMap.forEach((base, key) => {
      if (base.path !== path) return
      const cut = key.indexOf(':')
      found.push({ docId: key.slice(0, cut), ref: key.slice(cut + 1) })
    })
    return found
  }

  // A file of a shared note this account let go of: no device of it fetches
  // or follows that link of that note again, until the file is restored.
  isDeclined(docId: string, ref: string): boolean {
    return this.declinedMap.has(`${docId}:${ref}`)
  }

  decline(docId: string, ref: string): void {
    if (this.isDeclined(docId, ref)) return
    this.doc.transact(() => this.declinedMap.set(`${docId}:${ref}`, { at: Date.now() }), 'local')
  }

  undecline(docId: string, ref: string): void {
    if (!this.isDeclined(docId, ref)) return
    this.doc.transact(() => this.declinedMap.delete(`${docId}:${ref}`), 'local')
  }

  private recordVersion(fileId: string, entry: AttachmentEntry, now: number): void {
    // Not known: long enough to be kept. Taken for new, the server is asked to delete it for good.
    const version: AttachmentVersion = { fileId, hash: entry.hash, size: entry.size, since: contentSince(entry) ?? 0, at: now }
    if (isCanvasPath(entry.path)) {
      if (entry.prev) version.prev = entry.prev
      if (entry.merged) version.merged = entry.merged
    }
    this.keepVersion(version)
  }

  /** A version's record; what an earlier one said it was made from stays when this one does not know. */
  private keepVersion(version: AttachmentVersion): void {
    const key = `${version.fileId}:${version.hash}`
    const before = this.versionMap.get(key)
    if (!version.prev && before?.prev) version.prev = before.prev
    if (!version.merged && before?.merged) version.merged = before.merged
    // Restored, and changed again a moment later: it does not count as one of a moment for that.
    if (before && !before.purgedAt && before.since < version.since) version.since = before.since
    this.versionMap.set(key, version)
  }

  /**
   * A version of this device's that the index lost to one written at the same moment (`mergeBases`): recorded, so what is
   * made from it is still known to come from what it came from.
   */
  recordLost(fileId: string, hash: string, size: number, since: number, from: string[]): void {
    if (this.files.get(fileId)?.hash === hash || this.versionMap.has(`${fileId}:${hash}`)) return
    const version: AttachmentVersion = { fileId, hash, size, since, at: Date.now(), lost: true }
    if (from[0]) version.prev = from[0]
    if (from[1]) version.merged = from[1]
    this.doc.transact(() => this.keepVersion(version), 'local')
  }

  /**
   * New content for a file, in place of `over`: the version the caller decided against. False, and nothing written, when
   * the index names another by now, or the file is deleted: that one came in while the caller waited for a disk or the
   * network, and written over it would count as replaced knowingly - gone on every device (audit 12, H1). `savedAt`:
   * when it was saved, if not just now.
   */
  setContent(fileId: string, over: string, hash: string, size: number, savedAt = Date.now()): boolean {
    const entry = this.files.get(fileId)
    if (!entry || entry.deletedAt) return false
    if (entry.hash === hash) return true
    if (entry.hash !== over) return false
    const now = Date.now()
    this.doc.transact(() => {
      this.recordVersion(fileId, entry, now)
      this.files.set(fileId, renewed(entry, hash, size, now, savedAt))
    }, 'local')
    return true
  }

  /**
   * As `setContent`, the version replaced kept as a file of its own at `copyPath` - both in one write, so no version comes
   * in between. The copy's id; null when the index names another version by now, or the place is taken.
   */
  async setContentKeeping(fileId: string, over: string, copyPath: string, hash: string, size: number, savedAt: number): Promise<string | null> {
    const copyId = await this.nextId(copyPath)
    const entry = this.files.get(fileId)
    if (!entry || entry.deletedAt || entry.hash !== over || this.pathTaken(copyPath) || this.files.has(copyId)) return null
    const now = Date.now()
    this.doc.transact(() => {
      this.files.set(copyId, { path: copyPath, hash: entry.hash, size: entry.size, updatedAt: now, since: { hash: entry.hash, at: now } })
      this.recordVersion(fileId, entry, now)
      this.files.set(fileId, renewed(entry, hash, size, now, savedAt))
    }, 'local')
    return copyId
  }

  /**
   * Two versions of a file merged into one (a canvas, `mergeCanvas`): the one the index names and `other`, which it
   * never named - this device's, or a shared note's or folder's (1.1.6). Both stay in the version history,
   * restorable; the merge names the index's as what it replaced, so every device that has that one takes the merge as
   * news - and the one that made it, since it made it. `other.from`: what that one was made from, where this vault
   * knows; `savedAt`: the later of the two's times, which the next merge weighs. `over`: the index's version merged; false,
   * and nothing written, when the index names another by now (as `setContent`).
   */
  setMerged(fileId: string, over: string, hash: string, size: number, savedAt: number, other: { hash: string; size: number; since: number; from?: string[] }): boolean {
    const entry = this.files.get(fileId)
    if (!entry || entry.deletedAt || entry.hash !== over) return false
    const now = Date.now()
    this.doc.transact(() => {
      if (other.hash !== hash && other.hash !== entry.hash) {
        const version: AttachmentVersion = { fileId, hash: other.hash, size: other.size, since: other.since, at: now }
        if (other.from?.[0]) version.prev = other.from[0]
        if (other.from?.[1]) version.merged = other.from[1]
        this.keepVersion(version)
      }
      if (entry.hash === hash) return
      this.recordVersion(fileId, entry, now)
      const next = renewed(entry, hash, size, now, savedAt)
      if (other.hash !== hash && other.hash !== entry.hash) next.merged = other.hash
      this.files.set(fileId, next)
    }, 'local')
    return true
  }

  /** `hash` and every version it was made from, as far as the index still says, the nearest first. */
  private madeFrom(fileId: string, hash: string, known: string[] = []): string[] {
    // A set hands out what is added while it is walked, in that order, and nothing twice: content that came back would
    // lead round in circles.
    const found = new Set([hash])
    const entry = this.files.get(fileId)
    for (const at of found) {
      const version = this.versionMap.get(`${fileId}:${at}`)
      const parents = [entry?.hash === at ? entry : undefined, version].flatMap((of) => [of?.prev, of?.merged])
      for (const parent of at === hash ? [...parents, ...known] : parents) if (parent) found.add(parent)
    }
    return Array.from(found)
  }

  /** The version the index names and every one it was made from, as far as the index still says. */
  lineage(fileId: string): string[] {
    const entry = this.files.get(fileId)
    return entry ? this.madeFrom(fileId, entry.hash) : []
  }

  /**
   * Whether the version the index names never saw the one this vault and a share last agreed on (audit 12, M1). The two
   * lie in maps of their own: one device of the account took someone else's version - entry and base -, another saved its
   * own at that moment, and of the two entries the index kept the second, beside the base of the first. Told by what the
   * base's version was made from: this one comes from that as well, and not from the base's. Without such a trace -
   * records go with the retention, and older ones name nothing - it is taken to come from it, as ever.
   */
  unseen(fileId: string, base: SharedBase): boolean {
    const entry = this.files.get(fileId)
    if (!entry || entry.hash === base.hash) return false
    // Merged with it, and its own again: taken for one that never saw it, it was held back, and every later change with it.
    if (base.into !== undefined && this.lineage(fileId).includes(base.into)) return false
    const older = [base.parent, base.prev, ...(base.holds ?? [])].filter((hash) => hash !== undefined)
    // Only a canvas's records name what a version was made from.
    if (isCanvasPath(entry.path)) {
      const from = this.lineage(fileId)
      if (!from.includes(base.hash) && older.some((hash) => from.includes(hash))) return true
    }
    return !this.replaced(fileId, base.hash) && older.some((hash) => this.replaced(fileId, hash))
  }

  /**
   * The versions a canvas changed here can be merged against (1.1.12): those both this device's and the index's were
   * made from, the best first. `from`: the one this device's was made from; `known`: what that replaced, as only this
   * device may know - of two versions written into the index at the same moment one is simply gone from it. Merged
   * against its own version that nobody else ever had, every card of that version counted as deleted by the other side.
   */
  mergeBases(fileId: string, from: string, known: string[]): string[] {
    const entry = this.files.get(fileId)
    if (!entry) return []
    const theirs = this.madeFrom(fileId, entry.hash)
    const mine = new Set(this.madeFrom(fileId, from, known))
    if (from !== entry.hash && theirs.includes(from)) return [from, ...theirs.filter((hash) => mine.has(hash) && hash !== from && hash !== entry.hash)]
    const both = theirs.filter((hash) => mine.has(hash))
    // The last ones first: those none of the others was made from.
    let last: string[] = []
    const older = new Set<string>()
    for (const hash of both) {
      if (older.has(hash)) continue
      const before = this.madeFrom(fileId, hash).slice(1)
      last = [...last.filter((other) => !before.includes(other)), hash]
      for (const other of before) older.add(other)
    }
    if (both.length > 0) return [...last, ...both.filter((hash) => !last.includes(hash))]
    // A version of before 1.1.12 names nothing it was made from; replaced knowingly, it is one theirs was made from.
    return from !== entry.hash && this.replaced(fileId, from) ? [from] : []
  }

  /** Whether this content was the file's once and was replaced by someone who knew it. */
  replaced(fileId: string, hash: string): boolean {
    const entry = this.files.get(fileId)
    if (entry?.prev === hash) return true
    const version = this.versionMap.get(`${fileId}:${hash}`)
    if (!version) return false
    return !version.lost || (entry !== undefined && this.madeFrom(fileId, entry.hash).includes(hash))
  }

  /** True when the path changed. */
  rename(fileId: string, path: string): boolean {
    const entry = this.files.get(fileId)
    if (!entry || entry.path === path) return false
    this.doc.transact(() => this.files.set(fileId, { ...entry, path, updatedAt: Date.now() }), 'local')
    return true
  }

  markDeleted(fileId: string): void {
    const entry = this.files.get(fileId)
    if (!entry || entry.deletedAt) return
    this.doc.transact(() => this.files.set(fileId, { ...entry, deletedAt: Date.now(), updatedAt: Date.now() }), 'local')
  }

  /** As a note's (`VaultIndex.setDeciding`). */
  setDeciding(fileId: string, deciding: boolean): void {
    const entry = this.files.get(fileId)
    if (!entry?.deletedAt || (entry.deciding === true) === deciding) return
    const { deciding: _deciding, ...rest } = entry
    this.doc.transact(() => this.files.set(fileId, deciding ? { ...rest, deciding } : rest), 'local')
  }

  /** Brings a tombstone back with the content this device has. */
  revive(fileId: string, path: string, hash: string, size: number): void {
    const entry = this.files.get(fileId)
    if (!entry) return
    const now = Date.now()
    this.doc.transact(() => {
      if (entry.hash !== hash) this.recordVersion(fileId, entry, now)
      this.files.set(fileId, entry.hash === hash ? { ...live(entry), path, prev: entry.hash, updatedAt: now } : { ...renewed(live(entry), hash, size, now, now), path })
    }, 'local')
  }

  /** The server let go of a deleted file's content; no device offers it for restoring any more. */
  markPurged(fileId: string): void {
    const entry = this.files.get(fileId)
    if (!entry?.deletedAt || entry.purgedAt) return
    this.doc.transact(() => this.files.set(fileId, { ...entry, purgedAt: Date.now(), updatedAt: Date.now() }), 'local')
  }

  /** A version's content is gone; its record stays, as the file's lineage. */
  markVersionPurged(fileId: string, hash: string): void {
    const key = `${fileId}:${hash}`
    const version = this.versionMap.get(key)
    if (!version || version.purgedAt) return
    this.doc.transact(() => this.versionMap.set(key, { ...version, purgedAt: Date.now() }), 'local')
  }

  /** A version past the retention, record and all. */
  dropVersion(fileId: string, hash: string): void {
    const key = `${fileId}:${hash}`
    if (!this.versionMap.has(key)) return
    this.doc.transact(() => this.versionMap.delete(key), 'local')
  }

  versions(fileId?: string): AttachmentVersion[] {
    const found: AttachmentVersion[] = []
    this.versionMap.forEach((version) => {
      if (!fileId || version.fileId === fileId) found.push(version)
    })
    return found.sort((a, b) => b.at - a.at)
  }

  destroy(): void {
    this.listeners.clear()
  }
}
