import * as Y from 'yjs'
import { CONTENT_FIELD } from '@mycel/shared'
import { LocalCursor, openIndexedDb, type LocalStore } from '../../../plugin/src/sync/DocHandle.js'
import { memoryCursor, type RoomCursor } from '../../../plugin/src/sync/VaultSocket.js'

// What a guest's browser keeps of each room a link opened (1.0.10, L8): its document, its outbox and its place in the
// log with both fingerprints - the plugin's own `LocalCursor` and y-indexeddb, as a device keeps them. A change typed
// here is in the browser before it counts (invariant 15), so a page closed or offline loses nothing, and a page
// reloaded without a network opens from what it holds. Kept decrypted, as the guest was given it (docs/PHASE9.md, "What
// this does not protect against"), until *Remove from this browser*.

/** A room as this browser keeps it; in memory alone where the browser keeps nothing. */
export interface StoredRoom {
  cursor: RoomCursor
  /** Whether what is typed survives the page: false in memory, where the page asks before it is left. */
  persisted: boolean
  /**
   * Writes what the cursor holds and closes the room's database; what it holds stays. Before the document is destroyed:
   * y-indexeddb closes the database with it, and the outbox written after that would be lost.
   */
  close(): Promise<void>
  /** Deletes what this browser holds of the room - the server's version is taken instead. */
  clear(): Promise<void>
  /**
   * The guest's version of a note, kept when the server turned out to hold another log: once caught up, the document
   * holds both, and a page reloaded meanwhile would offer that.
   */
  keepVersion(text: string): Promise<void>
  keptVersion(): Promise<string | null>
}

/** Where a link's rooms are kept: per room, its document read in before anything is asked of the server. */
export interface RoomStorage {
  open(room: string, doc: Y.Doc): Promise<StoredRoom>
  /** The rooms this browser holds changes of that never reached the server: they are opened, so they are sent. */
  unsent(): Promise<string[]>
}

/** Nothing kept: the tests, and a browser that refuses its storage. */
export const memoryStorage: RoomStorage = {
  open: () =>
    Promise.resolve({
      cursor: memoryCursor(),
      persisted: false,
      close: () => Promise.resolve(),
      clear: () => Promise.resolve(),
      keepVersion: () => Promise.resolve(),
      keptVersion: () => Promise.resolve(null)
    }),
  unsent: () => Promise.resolve([])
}

/** Where a room keeps the guest's version while the server holds another log. */
const VERSION_KEY = 'guest-version'

/** The database a link's room is kept in. One per room, so a room is deleted on its own. */
export function roomDatabase(linkId: string, room: string): string {
  return `mycel-guest/${linkId}/${room}`
}

/**
 * The rooms of one link in this browser's IndexedDB. `known.remember` is told every room opened, so *Remove from this
 * browser* finds them all without asking the browser to list its databases, which not every browser can.
 */
export function browserStorage(linkId: string, known: { rooms(): string[]; remember(room: string): void }): RoomStorage {
  return {
    async unsent() {
      const found: string[] = []
      for (const room of known.rooms()) if ((await readKept(linkId, room))?.unsent) found.push(room)
      return found
    },
    async open(room, doc) {
      let store: LocalStore | null = null
      try {
        store = openIndexedDb(roomDatabase(linkId, room), doc)
        known.remember(room)
        await store.whenSynced
        const cursor = await LocalCursor.load(store)
        const opened = store
        return {
          cursor,
          persisted: true,
          close: async () => {
            await cursor.flush().catch(() => undefined)
            await opened.destroy()
          },
          clear: () => opened.clear(),
          keepVersion: (text) => opened.set(VERSION_KEY, text).catch(() => undefined),
          keptVersion: () => opened.get(VERSION_KEY).catch(() => null)
        }
      } catch {
        // A private window, a full disk, a browser that keeps nothing: the page goes on in memory and says so.
        if (store) void store.destroy()
        return memoryStorage.open(room, doc)
      }
    }
  }
}

/** What this browser holds of a room it is not showing: its text and whether anything typed in it never reached the server. */
export interface KeptRoom {
  text: string
  unsent: boolean
}

/** Reads a room's database without connecting it to anything; null when the browser holds none. */
export async function readKept(linkId: string, room: string): Promise<{ doc: Y.Doc; unsent: boolean } | null> {
  const doc = new Y.Doc()
  let store: LocalStore | null = null
  try {
    store = openIndexedDb(roomDatabase(linkId, room), doc)
    await store.whenSynced
    const cursor = await LocalCursor.load(store)
    return { doc, unsent: cursor.hasOutbox || cursor.sending !== null }
  } catch {
    doc.destroy()
    return null
  } finally {
    if (store) await store.destroy()
  }
}

/** A note's kept text, and whether it holds anything unsent. */
export async function readKeptNote(linkId: string, room: string): Promise<KeptRoom | null> {
  const kept = await readKept(linkId, room)
  if (!kept) return null
  const text = kept.doc.getText(CONTENT_FIELD).toString()
  kept.doc.destroy()
  return { text, unsent: kept.unsent }
}

/** Deletes a room's database. A page holding it open would block this; the list of shares holds none. */
export function deleteKept(linkId: string, room: string, factory: IDBFactory = indexedDB): Promise<void> {
  return new Promise((resolve) => {
    const request = factory.deleteDatabase(roomDatabase(linkId, room))
    request.onsuccess = () => resolve()
    request.onerror = () => resolve()
    request.onblocked = () => resolve()
  })
}
