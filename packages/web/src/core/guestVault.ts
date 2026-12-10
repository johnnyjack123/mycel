import type { ShareRole } from '@mycel/shared'
import type { KeptSignIn } from './session.js'

// The guest vault (L10): every link opened in this browser, kept in the browser alone - no account on the server, and
// nothing of it ever sent there but each link's access key at sign-in. Its secrets let a reload or the list at `/s/`
// open a share again without the address it came from.

export interface GuestLink {
  linkId: string
  /** The link's secret as it stands after the `#`. */
  secret: string
  /** The note's or folder's name as its owner's bundle says it. */
  title: string
  room: string
  role: ShareRole
  addedAt: number
  openedAt: number
  /** When the server said the link ended: kept until the guest removes it, so they know what happened. */
  endedAt?: number
  /** What the last sign-in handed out, the bundle sealed as the server keeps it: opens the link again offline (1.0.10). */
  signIn?: KeptSignIn
  /** The rooms of the link this browser keeps (`core/storage.ts`), so removing the link finds them all. */
  rooms?: string[]
}

const DATABASE = 'mycel-guest'
const STORE = 'links'

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('the browser refused its storage'))
  })
}

function valid(value: unknown): value is GuestLink {
  if (!value || typeof value !== 'object') return false
  const link = value as Partial<GuestLink>
  return (
    typeof link.linkId === 'string' &&
    typeof link.secret === 'string' &&
    typeof link.title === 'string' &&
    typeof link.room === 'string' &&
    (link.role === 'read' || link.role === 'write') &&
    typeof link.addedAt === 'number' &&
    typeof link.openedAt === 'number'
  )
}

export class GuestVault {
  private constructor(private readonly db: IDBDatabase) {}

  static async open(factory: IDBFactory = indexedDB): Promise<GuestVault> {
    const request = factory.open(DATABASE, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'linkId' })
    }
    return new GuestVault(await done(request))
  }

  private store(mode: IDBTransactionMode): IDBObjectStore {
    return this.db.transaction(STORE, mode).objectStore(STORE)
  }

  async list(): Promise<GuestLink[]> {
    const all = (await done(this.store('readonly').getAll())) as unknown[]
    return all.filter(valid).sort((a, b) => b.openedAt - a.openedAt)
  }

  async get(linkId: string): Promise<GuestLink | null> {
    const found = (await done(this.store('readonly').get(linkId))) as unknown
    return valid(found) ? found : null
  }

  async put(link: GuestLink): Promise<void> {
    await done(this.store('readwrite').put(link))
  }

  async remove(linkId: string): Promise<void> {
    await done(this.store('readwrite').delete(linkId))
  }

  close(): void {
    this.db.close()
  }
}
