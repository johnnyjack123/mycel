import { join } from '@mycel/shared/builtins'
import { BLOB_CHUNK_BYTES, BLOB_CHUNK_OVERHEAD, type FolderTie, type LogFrame, type LogSnapshot } from '@mycel/shared'
import { makeFolder, namesIn, openFile, readJsonIfThere, removeFile, replace, writeWhole } from '@mycel/shared/files'

// What the backup server keeps of a vault between runs: the ciphertext, as
// the sync server has it. Without it every run would download every
// attachment again - restic needs the whole vault each time - and with it a
// run fetches only what changed. Nothing here is readable without the keys.
//
//   rooms/<kind>_<id>.json   a room's log: a starting snapshot, the frames after it, sealed keys
//   blobs/<blobId>           a blob's chunks end to end, as the sync server stores them
//   blobs/<blobId>.json      its chunk count and size, written last

export interface CachedRoom {
  room: string
  owner: string
  /** The sync server's tag when this was fetched; another tag means the log changed. */
  tag: string
  epoch: number
  headSeq: number
  snapshot: LogSnapshot | null
  frames: LogFrame[]
  /** Epoch -> that epoch's key sealed to the account, for notes others own. */
  sealed: Record<string, string>
  /** The note's epochs spent in a shared folder: their keys derive from the folder's. */
  ties?: Record<string, FolderTie>
  /** For a folder someone else owns: folder id -> folder epoch -> its key sealed to the account. */
  folderKeys?: Record<string, Record<string, string>>
  /**
   * The sync server no longer lists the room for this vault - a share that
   * ended, or a note purged. Kept as it was until the index stops naming it.
   */
  held?: boolean
}

export interface CachedBlob {
  count: number
  size: number
}

const CHUNK_CIPHER = BLOB_CHUNK_BYTES + BLOB_CHUNK_OVERHEAD

function roomFile(room: string): string {
  return `${room.replace(':', '_')}.json`
}

/** The seq and data of the last frame the cache has, or null when it holds a snapshot at most. */
export function lastFrame(cached: CachedRoom): LogFrame | null {
  return cached.frames[cached.frames.length - 1] ?? null
}

export class Cache {
  private readonly roomsDir: string
  private readonly blobsDir: string

  constructor(root: string) {
    this.roomsDir = join(root, 'rooms')
    this.blobsDir = join(root, 'blobs')
  }

  room(room: string): Promise<CachedRoom | null> {
    return readJsonIfThere<CachedRoom>(join(this.roomsDir, roomFile(room)))
  }

  async saveRoom(cached: CachedRoom): Promise<void> {
    await makeFolder(this.roomsDir)
    await writeWhole(join(this.roomsDir, roomFile(cached.room)), JSON.stringify(cached))
  }

  async deleteRoom(room: string): Promise<void> {
    await removeFile(join(this.roomsDir, roomFile(room)))
  }

  /** Every room the cache holds, by name. */
  async rooms(): Promise<string[]> {
    return (await namesIn(this.roomsDir))
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.slice(0, -'.json'.length).replace('_', ':'))
  }

  blob(blobId: string): Promise<CachedBlob | null> {
    return readJsonIfThere<CachedBlob>(join(this.blobsDir, `${blobId}.json`))
  }

  async blobs(): Promise<string[]> {
    return (await namesIn(this.blobsDir)).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -'.json'.length))
  }

  /**
   * Stores a blob chunk by chunk as `fetch` hands them out, in order. The
   * record comes last: a blob without one was cut short and is fetched again.
   */
  async putBlob(blobId: string, count: number, fetchChunk: (index: number) => Promise<Uint8Array>): Promise<CachedBlob> {
    await makeFolder(this.blobsDir)
    const part = join(this.blobsDir, `${blobId}.part`)
    const handle = await openFile(part, 'w')
    let size = 0
    try {
      for (let index = 0; index < count; index += 1) {
        const chunk = await fetchChunk(index)
        await handle.appendFile(chunk)
        size += chunk.length
      }
    } finally {
      await handle.close()
    }
    await replace(part, join(this.blobsDir, blobId))
    const record: CachedBlob = { count, size }
    await writeWhole(join(this.blobsDir, `${blobId}.json`), JSON.stringify(record))
    return record
  }

  /** One encrypted chunk, as the sync server handed it out. */
  async blobChunk(blobId: string, index: number, record: CachedBlob): Promise<Uint8Array> {
    const offset = index * CHUNK_CIPHER
    const length = Math.min(CHUNK_CIPHER, record.size - offset)
    const handle = await openFile(join(this.blobsDir, blobId))
    try {
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await handle.read(buffer, 0, length, offset)
      if (bytesRead !== length) throw new Error(`the cached blob ${blobId} is damaged`)
      return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    } finally {
      await handle.close()
    }
  }

  async deleteBlob(blobId: string): Promise<void> {
    await removeFile(join(this.blobsDir, `${blobId}.json`))
    await removeFile(join(this.blobsDir, blobId))
  }
}
