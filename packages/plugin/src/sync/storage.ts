import { log } from '../log.js'

// The device's IndexedDB can be closed under the plugin. iOS ends the process holding every page's databases when
// memory runs short while Obsidian waits in the background (WebKit bugs 277615, 309386); each connection is closing
// from then on, every write throws "The database connection is closing", and often nothing opens again until the page -
// Obsidian - starts anew. Mycel keeps its outboxes, log positions and documents there: written to a closed connection,
// nothing was kept, and an iPad joining a vault stopped half way without a word but "see the console" (1.0.9).
//
// Every connection the plugin opens is watched here. One closed by anyone but the plugin is a loss: the sync is built
// anew, as a restart of Obsidian would, or the person is told to restart Obsidian. What was written meanwhile is not
// lost: a change made here is in its file, which the next start merges three ways; one from the server is read again
// from the log position kept last; and the loss is noticed at the first write that fails, before any other.

type Listener = (reason: string) => void

function describe(error: unknown): string {
  if (error && typeof error === 'object') {
    const { name, message } = error as { name?: unknown; message?: unknown }
    if (typeof message === 'string' && message) return typeof name === 'string' && name ? `${name}: ${message}` : message
  }
  return String(error)
}

export class StorageWatch {
  private readonly open = new Set<IDBDatabase>()
  private readonly listeners = new Set<Listener>()
  private lostWith: string | null = null

  /** Why the databases were lost; null while they work. */
  get lost(): string | null {
    return this.lostWith
  }

  /** A connection of the plugin's, watched until the plugin closes it (`release`) or someone deletes its database. */
  watch(db: IDBDatabase): void {
    this.open.add(db)
    // Only a connection closed by anyone but its page gets one (the spec's "forced" closing).
    db.addEventListener('close', () => {
      if (this.open.delete(db)) this.lose(`the system closed the database ${db.name}`)
    })
    // Deleted - a disconnect, a vault deleted on the server -: the plugin lets go, as it means to.
    const theirs = db.onversionchange
    db.onversionchange = (event) => {
      this.open.delete(db)
      theirs?.call(db, event)
    }
  }

  /** Closed by the plugin: no loss. */
  release(db: IDBDatabase): void {
    this.open.delete(db)
  }

  /**
   * Whether every connection watched still takes a transaction: asked when a write failed and when Obsidian comes back to
   * the foreground. WebKit does not always say "close"; a transaction refused on a connection the plugin did not close
   * is the same loss.
   */
  check(): boolean {
    if (this.lostWith !== null) return false
    for (const db of this.open) {
      const names = db.objectStoreNames
      const store = names.length > 0 ? names.item(0) : null
      if (!store) continue
      try {
        db.transaction(store, 'readonly')
      } catch (error) {
        this.lose(`the database ${db.name} is closing: ${describe(error)}`)
        return false
      }
    }
    return true
  }

  /** A database of the plugin's would not open: nothing of the sync works without it. */
  openFailed(name: string, error: unknown): void {
    this.lose(`opening the database ${name} failed: ${describe(error)}`)
  }

  /** Told after the current call stack, never inside it: a loss is often found inside a Yjs transaction or an editor's update. */
  onLost(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** The sync stopped and starts again: what it opens next is watched afresh. */
  reset(): void {
    this.lostWith = null
    this.open.clear()
  }

  private lose(reason: string): void {
    if (this.lostWith !== null) return
    this.lostWith = reason
    log.error(`Mycel lost its databases on this device: ${reason}`)
    queueMicrotask(() => {
      for (const listener of Array.from(this.listeners)) {
        try {
          listener(reason)
        } catch (error) {
          log.error('reacting to the lost databases failed', error)
        }
      }
    })
  }
}

/** The plugin's: every database it opens is IndexedDB of the one page Obsidian is. */
export const storageWatch = new StorageWatch()

const PROBE_NAME = 'mycel-probe'

/**
 * Whether IndexedDB opens a database at all within `timeoutMs`: null if it does, otherwise why not. Asked before the sync
 * starts. A database that never answers left the start waiting for good, with nothing said.
 */
export function probeStorage(factory: IDBFactory | undefined, timeoutMs: number): Promise<string | null> {
  if (!factory) return Promise.resolve('this device has no IndexedDB')
  return new Promise((resolve) => {
    let settled = false
    const finish = (problem: string | null): void => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      resolve(problem)
    }
    const timer = window.setTimeout(() => finish(`opening a database took longer than ${Math.round(timeoutMs / 1000)} seconds`), timeoutMs)
    let request: IDBOpenDBRequest
    try {
      request = factory.open(PROBE_NAME)
    } catch (error) {
      finish(describe(error))
      return
    }
    request.onsuccess = () => {
      request.result.close()
      // Nothing of it stays behind; it held nothing.
      try {
        factory.deleteDatabase(PROBE_NAME)
      } catch {
        // A probe left over is empty and harmless.
      }
      finish(null)
    }
    request.onerror = () => finish(describe(request.error))
  })
}
