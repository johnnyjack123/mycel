import * as Y from 'yjs'
import { Awareness } from 'y-protocols/awareness'
import {
  CONTENT_FIELD,
  NOTE_ATTACHMENTS_FIELD,
  docRoom,
  pathKey,
  portablePathProblem,
  roomKind,
  roomSubject,
  type FolderFile,
  type SharedAttachment
} from '@mycel/shared'
import { deriveDocId } from '@mycel/shared/crypto'
import { VaultSocket, memoryCursor, type RoomCursor, type SocketStatus } from '../../../plugin/src/sync/VaultSocket.js'
import { FolderIndex } from '../../../plugin/src/sync/FolderIndex.js'
import { LinkFolderCrypto, LinkFolderKeys, LinkFolderNoteCrypto, LinkRoomCrypto } from './roomCrypto.js'
import { Pictures } from './pictures.js'
import { LinkRefusedError, LinkUnreachableError, type LinkSession } from './session.js'
import { memoryStorage, type RoomStorage, type StoredRoom } from './storage.js'

/** Who the guest is to the others: the name they typed and a colour, both kept in this browser. */
export interface GuestIdentity {
  name: string
  color: string
}

/** What a guest's page needs to know of its connection. */
export interface ShareEvents {
  status?: (status: SocketStatus) => void
  /** The link was revoked or ran out: the socket stays closed. */
  ended?: () => void
  /** The server took the room's keys away from the link - the same for the guest. */
  revoked?: () => void
  /**
   * The server holds another log of a room than this browser stood on - restored from a backup, most likely (invariant
   * 19). Nothing of the guest's is sent until they chose: their version as Markdown, then the server's (1.0.10).
   */
  diverged?: (room: string) => void
}

/**
 * Reads a room's keys before it is subscribed. Offline, the room opens from what the browser keeps and its keys are
 * asked for with its first frame; refused, the link ended, and the room is shown as kept, connected to nothing.
 */
async function loadKeys(load: () => Promise<unknown>, events: ShareEvents): Promise<boolean> {
  try {
    await load()
    return true
  } catch (error) {
    if (error instanceof LinkUnreachableError) return true
    if (error instanceof LinkRefusedError) {
      events.ended?.()
      return false
    }
    throw error
  }
}

/**
 * A note shared through a link, live: its document as the room's log builds it, through the plugin's own
 * `VaultSocket` on the link's socket (`/link/<linkId>`). A link that may edit sends the guest's changes and caret,
 * signed with the link's key under the owner's certificate; one that may only read sends nothing, and sees the carets
 * of those who write.
 */
export class OpenShare {
  readonly doc = new Y.Doc()
  readonly text: Y.Text
  readonly socket: VaultSocket
  readonly crypto: LinkRoomCrypto
  /** The carets of everyone in the note the page can tell (`LinkRoomCrypto.checkPresence`), and the guest's own. */
  readonly awareness: Awareness
  /** The pictures the note's list names (`SharedFiles`), read through the note. */
  readonly pictures: Pictures
  private stored: StoredRoom | null = null
  private cursor: RoomCursor = memoryCursor()
  private syncedOnce: Promise<void> = Promise.resolve()
  /** The note as this browser had it when it last met the server: what the guest is offered should the log be another. */
  private before = ''

  private constructor(
    readonly session: LinkSession,
    socketBase: string,
    events: ShareEvents
  ) {
    this.text = this.doc.getText(CONTENT_FIELD)
    this.awareness = new Awareness(this.doc)
    this.pictures = new Pictures(session, session.room)
    this.crypto = new LinkRoomCrypto(session, session.room)
    this.socket = linkSocket(session, socketBase, events, () => this.socket, () => void this.stored?.keepVersion(this.before))
    // While held the document holds both versions: the guest's stays the one from before.
    this.socket.onStatus((status) => {
      if (status === 'connected' && !this.cursor.held) this.before = this.text.toString()
    })
  }

  /** Resolved once the room caught up with the server for the first time. */
  get synced(): Promise<void> {
    return this.syncedOnce
  }

  get mayEdit(): boolean {
    return this.session.role === 'write'
  }

  /** Whether anything the guest wrote has not reached the server yet - kept in the browser meanwhile, where it can be. */
  get unsent(): boolean {
    return this.cursor.hasOutbox || this.cursor.sending !== null
  }

  /** Whether what the guest types survives the page: false where the browser keeps nothing, and the page asks before it is left. */
  get persisted(): boolean {
    return this.stored?.persisted ?? false
  }

  /** Whether the note waits for the guest's choice: the server holds another log than this browser stood on. */
  get held(): boolean {
    return this.cursor.held
  }

  /**
   * Whether this browser holds the note as the server sent it before: then it is shown at once, offline too. Never an
   * empty document the server has not sent yet (invariant 10).
   */
  get known(): boolean {
    return this.cursor.syncedAt > 0
  }

  /** The note as the guest had it before the server's other log was merged into it. */
  get guestVersion(): string {
    return this.before
  }

  /** The server's version is taken: what this browser held of the note goes, and the page opens it anew. */
  async takeServers(): Promise<void> {
    this.socket.unregister(this.session.room)
    await this.stored?.clear()
  }

  /** Who the guest is to the others in the note - shown on their carets, marked as a guest wherever that is known. */
  introduce(identity: GuestIdentity): void {
    introduceIn(this.awareness, this.session.linkId, identity)
  }

  /**
   * The file a link in the note's text names, from the note's own list (`SharedFiles`): only what its owner chose to
   * share along with it. `target` as the link is written, `![[target]]`.
   */
  attachment(target: string): SharedAttachment | null {
    const value = this.doc.getMap<SharedAttachment>(NOTE_ATTACHMENTS_FIELD).get(target)
    return sharedAttachment(value) ? value : null
  }

  /**
   * Opens the link's note: its keys read first - a frame under an epoch without one waits -, then the room subscribed.
   * `socketBase` is the server's WebSocket address, `wss://host`.
   */
  static async open(session: LinkSession, socketBase: string, events: ShareEvents = {}, storage: RoomStorage = memoryStorage): Promise<OpenShare> {
    if (roomKind(session.room) !== 'doc') throw new Error('This link is a folder\'s: open it as one.')
    const share = new OpenShare(session, socketBase, events)
    share.stored = await storage.open(session.room, share.doc)
    share.cursor = share.stored.cursor
    share.before = (share.cursor.held ? await share.stored.keptVersion() : null) ?? share.text.toString()
    if (!(await loadKeys(() => share.crypto.load(), events))) return share
    share.syncedOnce = share.socket.register(session.room, share.doc, {
      crypto: share.crypto,
      cursor: share.cursor,
      readOnly: !share.mayEdit,
      awareness: share.awareness
    })
    return share
  }

  /** Lets go of the note; what the browser keeps of it is written first. */
  async close(): Promise<void> {
    this.awareness.destroy()
    this.socket.destroy()
    await this.stored?.close()
    this.doc.destroy()
  }
}

function introduceIn(awareness: Awareness, linkId: string, identity: GuestIdentity): void {
  awareness.setLocalStateField('user', {
    id: linkId,
    name: identity.name,
    color: identity.color,
    colorLight: `${identity.color}33`,
    guest: true
  })
}

/** An entry of a list someone else wrote: only an object naming a store, a blob, its key and its hash is one. */
function sharedAttachment(value: unknown): value is SharedAttachment {
  if (!value || typeof value !== 'object') return false
  const entry = value as Partial<SharedAttachment>
  return (
    typeof entry.account === 'string' &&
    typeof entry.vault === 'string' &&
    typeof entry.blob === 'string' &&
    typeof entry.key === 'string' &&
    typeof entry.hash === 'string'
  )
}

/** Why a path a guest typed cannot name a note in the folder; null when it can. */
export function notePathProblem(path: string): string | null {
  if (!path.toLowerCase().endsWith('.md')) return 'a note\'s name ends in .md'
  const problem = portablePathProblem(path)
  return problem === null ? null : `The name has ${problem}.`
}

/** A note of a shared folder, open in the page. */
export class OpenFolderNote {
  readonly doc = new Y.Doc()
  readonly text: Y.Text
  readonly awareness: Awareness
  cursor: RoomCursor = memoryCursor()
  stored: StoredRoom | null = null
  readonly crypto: LinkFolderNoteCrypto
  readonly room: string
  synced: Promise<void> = Promise.resolve()
  /** The note as this browser had it when it last met the server (`OpenShare.guestVersion`). */
  before = ''

  constructor(
    session: LinkSession,
    keys: LinkFolderKeys,
    readonly docId: string
  ) {
    this.room = docRoom(docId)
    this.text = this.doc.getText(CONTENT_FIELD)
    this.awareness = new Awareness(this.doc)
    this.crypto = new LinkFolderNoteCrypto(session, keys, docId)
  }

  get unsent(): boolean {
    return this.cursor.hasOutbox || this.cursor.sending !== null
  }

  get held(): boolean {
    return this.cursor.held
  }

  /** Whether this browser holds the note as the server sent it before (`OpenShare.known`). */
  get known(): boolean {
    return this.cursor.syncedAt > 0
  }

  async destroy(): Promise<void> {
    this.awareness.destroy()
    await this.stored?.close()
    this.doc.destroy()
  }
}

/** A note or picture of the folder as the page lists it: its path relative to the folder. */
export interface FolderItem {
  id: string
  path: string
}

/**
 * A shared folder opened through its link (1.0.10): the folder's own document - which notes and files are in it, and
 * where - live, and each note opened on its own when the guest picks it, all over the link's one socket. A link that may
 * edit makes new notes, renames and moves them, as a writer of the folder does; it deletes nothing (L4). Every path the
 * folder's document names was written by someone else and is checked before it is shown (invariant 31).
 */
export class OpenFolder {
  readonly folderId: string
  readonly index: FolderIndex
  readonly socket: VaultSocket
  readonly keys: LinkFolderKeys
  readonly pictures: Pictures
  private readonly crypto: LinkFolderCrypto
  private stored: StoredRoom | null = null
  private cursor: RoomCursor = memoryCursor()
  private readonly notes = new Map<string, OpenFolderNote>()
  private syncedOnce: Promise<void> = Promise.resolve()

  private constructor(
    readonly session: LinkSession,
    socketBase: string,
    private readonly events: ShareEvents,
    private readonly storage: RoomStorage
  ) {
    this.folderId = roomSubject(session.room)
    this.index = new FolderIndex(this.folderId)
    this.keys = new LinkFolderKeys(session, this.folderId)
    this.crypto = new LinkFolderCrypto(session, this.keys)
    this.pictures = new Pictures(session, session.room)
    this.socket = linkSocket(session, socketBase, events, () => this.socket, (room) => {
      const note = this.notes.get(roomSubject(room))
      if (note) void note.stored?.keepVersion(note.before)
    })
    this.socket.onStatus((status) => {
      if (status !== 'connected') return
      for (const note of this.notes.values()) if (!note.held) note.before = note.text.toString()
    })
  }

  static async open(session: LinkSession, socketBase: string, events: ShareEvents = {}, storage: RoomStorage = memoryStorage): Promise<OpenFolder> {
    if (roomKind(session.room) !== 'fld') throw new Error('This link is a note\'s: open it as one.')
    const folder = new OpenFolder(session, socketBase, events, storage)
    folder.stored = await storage.open(session.room, folder.index.doc)
    folder.cursor = folder.stored.cursor
    if (!(await loadKeys(() => folder.keys.load(), events))) return folder
    folder.syncedOnce = folder.socket.register(session.room, folder.index.doc, {
      crypto: folder.crypto,
      cursor: folder.cursor,
      readOnly: !folder.mayEdit
    })
    void folder.sendKept()
    return folder
  }

  /** Notes the guest wrote in on an earlier visit, and that never reached the server: opened, so they are sent. */
  private async sendKept(): Promise<void> {
    for (const room of await this.storage.unsent().catch(() => [])) {
      if (roomKind(room) !== 'doc') continue
      const docId = roomSubject(room)
      if (this.index.note(docId)) await this.openNote(docId).catch(() => undefined)
    }
  }

  /** Whether what the guest types survives the page (`OpenShare.persisted`). */
  get persisted(): boolean {
    return this.stored?.persisted ?? false
  }

  /** Whether this browser holds the folder as the server sent it before (`OpenShare.known`). */
  get known(): boolean {
    return this.cursor.syncedAt > 0
  }

  /** The folder's notes whose changes have not reached the server yet, open in the page. */
  unsentNotes(): OpenFolderNote[] {
    return Array.from(this.notes.values()).filter((note) => note.unsent)
  }

  /** The folder's rooms that wait for the guest's choice - the folder's own, and every note of it open. */
  held(): Array<{ room: string; note: OpenFolderNote | null }> {
    const held: Array<{ room: string; note: OpenFolderNote | null }> = []
    if (this.cursor.held) held.push({ room: this.session.room, note: null })
    for (const note of this.notes.values()) if (note.held) held.push({ room: note.room, note })
    return held
  }

  /** The server's version is taken wherever it holds another log: what this browser held there goes. */
  async takeServers(): Promise<void> {
    for (const { room, note } of this.held()) {
      this.socket.unregister(room)
      await (note ? note.stored : this.stored)?.clear()
    }
  }

  get synced(): Promise<void> {
    return this.syncedOnce
  }

  get mayEdit(): boolean {
    return this.session.role === 'write'
  }

  /** Whether anything the guest wrote - in the folder or a note of it - has not reached the server yet. */
  get unsent(): boolean {
    if (this.cursor.hasOutbox || this.cursor.sending !== null) return true
    for (const note of this.notes.values()) if (note.unsent) return true
    return false
  }

  /** The folder's notes, by their path in it; a path no device could hold is left out. */
  noteList(): FolderItem[] {
    return this.index
      .live()
      .filter(({ entry }) => notePathProblem(entry.path) === null)
      .map(({ docId, entry }) => ({ id: docId, path: entry.path }))
      .sort((a, b) => a.path.localeCompare(b.path))
  }

  /** The folder's files that are no notes - pictures and everything else -, by their path in it. */
  fileList(): Array<FolderItem & { entry: FolderFile }> {
    return this.index
      .allFiles()
      .filter(({ entry }) => !entry.deletedAt && !entry.leftAt && portablePathProblem(entry.path) === null && sharedAttachment(entry))
      .map(({ fileId, entry }) => ({ id: fileId, path: entry.path, entry }))
      .sort((a, b) => a.path.localeCompare(b.path))
  }

  /**
   * The file a link in a note names, as Obsidian finds it: the path relative to the note's folder or to the shared
   * folder, else the one file of that name - the nearest to the note when there are several.
   */
  resolveFile(target: string, notePath: string): FolderFile | null {
    const files = this.fileList()
    const clean = target.split('#')[0].split('|')[0].trim().replace(/^\.\//, '')
    if (!clean) return null
    const dir = notePath.includes('/') ? notePath.slice(0, notePath.lastIndexOf('/') + 1) : ''
    const key = (path: string): string => pathKey(path)
    for (const candidate of [`${dir}${clean}`, clean]) {
      const found = files.find((file) => key(file.path) === key(candidate))
      if (found) return found.entry
    }
    const name = key(clean.slice(clean.lastIndexOf('/') + 1))
    const named = files.filter((file) => key(file.path.slice(file.path.lastIndexOf('/') + 1)) === name)
    named.sort((a, b) => Number(!a.path.startsWith(dir)) - Number(!b.path.startsWith(dir)) || a.path.length - b.path.length)
    return named[0]?.entry ?? null
  }

  /**
   * The note a link in `notePath` names (`[[Other]]`, `[[Sub/Other#Heading]]`, `[x](Other.md)`), as Obsidian finds it:
   * by its path beside the note or from the folder's top, else the note of that name nearest the linking one.
   */
  resolveNote(target: string, notePath: string): FolderItem | null {
    const notes = this.noteList()
    let clean = target.split('#')[0].split('|')[0].trim().replace(/^\.\//, '')
    if (!clean) return null
    if (!/\.md$/i.test(clean)) clean = `${clean}.md`
    const dir = notePath.includes('/') ? notePath.slice(0, notePath.lastIndexOf('/') + 1) : ''
    for (const candidate of [`${dir}${clean}`, clean]) {
      const found = notes.find((note) => pathKey(note.path) === pathKey(candidate))
      if (found) return found
    }
    const name = pathKey(clean.slice(clean.lastIndexOf('/') + 1))
    const named = notes.filter((note) => pathKey(note.path.slice(note.path.lastIndexOf('/') + 1)) === name)
    named.sort((a, b) => Number(!a.path.startsWith(dir)) - Number(!b.path.startsWith(dir)) || a.path.length - b.path.length)
    return named[0] ?? null
  }

  /** Whether a path in the folder holds a note or a file already, as a device that ignores case sees it. */
  taken(path: string, except?: string): boolean {
    const wanted = pathKey(path)
    return [...this.noteList(), ...this.fileList()].some((item) => item.id !== except && pathKey(item.path) === wanted)
  }

  /** Opens one of the folder's notes; resolved once it caught up with the server. */
  async openNote(docId: string): Promise<OpenFolderNote> {
    const existing = this.notes.get(docId)
    if (existing) return existing
    if (!this.index.note(docId)) throw new Error('The folder has no such note.')
    const note = new OpenFolderNote(this.session, this.keys, docId)
    this.notes.set(docId, note)
    try {
      note.stored = await this.storage.open(note.room, note.doc)
      note.cursor = note.stored.cursor
      note.before = (note.cursor.held ? await note.stored.keptVersion() : null) ?? note.text.toString()
      if (!(await loadKeys(() => note.crypto.load(), this.events))) return note
    } catch (error) {
      this.notes.delete(docId)
      void note.destroy()
      throw error
    }
    note.synced = this.socket.register(note.room, note.doc, {
      crypto: note.crypto,
      cursor: note.cursor,
      readOnly: !this.mayEdit,
      awareness: note.awareness
    })
    return note
  }

  /**
   * Lets go of a note the guest no longer looks at - unless something of theirs in it waits for the server, which it
   * then keeps sending.
   */
  closeNote(docId: string): void {
    const note = this.notes.get(docId)
    if (!note || note.unsent) return
    this.socket.unregister(note.room)
    this.notes.delete(docId)
    void note.destroy()
  }

  /**
   * A new note at `path` in the folder, made as a writer of the folder makes one: its id derived under the folder's
   * key of the epoch it is in (invariant 5, the first generation the folder never had), its room made on the server in
   * the folder - its owner's -, and then named in the folder's document, so nobody looks for a room not there yet.
   */
  async createNote(path: string): Promise<string> {
    if (!this.mayEdit) throw new Error('This link may only read.')
    const problem = notePathProblem(path)
    if (problem) throw new Error(problem)
    if (this.taken(path)) throw new Error('The folder has something of that name already.')
    // Its room is made on the server before the folder names it: offline it could not be, and the name would wait for a
    // note nobody can open.
    if (!this.socket.connected) throw new Error('A new note can be made once the page is online again.')
    const epoch = this.socket.epochOf(this.session.room)
    const ids = await this.keys.ids(epoch)
    if (!ids) throw new Error('The folder\'s key is not here yet.')
    let generation = 0
    let docId = await deriveDocId(ids, path, generation)
    while (this.index.has(docId)) {
      generation += 1
      docId = await deriveDocId(ids, path, generation)
    }
    const note = new OpenFolderNote(this.session, this.keys, docId)
    this.notes.set(docId, note)
    note.stored = await this.storage.open(note.room, note.doc)
    note.cursor = note.stored.cursor
    note.synced = this.socket.register(note.room, note.doc, {
      crypto: note.crypto,
      cursor: note.cursor,
      readOnly: false,
      awareness: note.awareness,
      create: true,
      folder: this.folderId
    })
    await note.synced
    this.index.add(docId, path, this.session.linkId)
    return docId
  }

  /** Renames or moves a note inside the folder, as a writer of the folder does. */
  rename(docId: string, path: string): void {
    if (!this.mayEdit) throw new Error('This link may only read.')
    const problem = notePathProblem(path)
    if (problem) throw new Error(problem)
    if (this.taken(path, docId)) throw new Error('The folder has something of that name already.')
    this.index.rename(docId, path, this.session.linkId)
  }

  /** Who the guest is to the others, in every note they have open. */
  introduce(note: OpenFolderNote, identity: GuestIdentity): void {
    introduceIn(note.awareness, this.session.linkId, identity)
  }

  /** Lets go of the folder and its notes; what the browser keeps of them is written first. */
  async close(): Promise<void> {
    this.socket.destroy()
    const notes = Array.from(this.notes.values())
    this.notes.clear()
    await Promise.all(notes.map((note) => note.destroy()))
    await this.stored?.close()
    this.index.destroy()
  }
}

/** The link's one socket: signed in anew when its token ran out, and ended for good when the link did. */
function linkSocket(session: LinkSession, socketBase: string, events: ShareEvents, self: () => VaultSocket, held: (room: string) => void): VaultSocket {
  const socket = new VaultSocket(
    socketBase,
    session.linkId,
    () => session.token(),
    {
      // The token ran out while the page was away, or the page opened offline with none: signed in anew with the
      // link's key, then connected again. Refused, the link ended; not reached, it is tried again in a while.
      signedOut: () => signInAgain(session, self, events),
      linkEnded: () => events.ended?.(),
      revoked: (room) => {
        if (room === session.room) events.revoked?.()
      },
      diverged: (room) => {
        held(room)
        events.diverged?.(room)
      }
    },
    undefined,
    'link'
  )
  session.onRefused(() => events.ended?.())
  if (events.status) socket.onStatus(events.status)
  return socket
}

/** How long a sign-in that did not reach the server waits before it is tried again. */
const SIGN_IN_AGAIN_MS = 10_000

function signInAgain(session: LinkSession, socket: () => VaultSocket, events: ShareEvents): void {
  session.renew().then(
    () => socket().reconnect(true),
    (error: unknown) => {
      if (error instanceof LinkRefusedError) events.ended?.()
      else window.setTimeout(() => signInAgain(session, socket, events), SIGN_IN_AGAIN_MS)
    }
  )
}

