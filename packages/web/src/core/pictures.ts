import type { SharedAttachment } from '@mycel/shared'
import { aesKey, concat, contentHash, decryptBlobChunk, fromBase64, type Bytes } from '@mycel/shared/crypto'
import { PictureMissingError, blobChunkOf, blobInfoOf, type LinkSession } from './session.js'

// Pictures in a share (L5, 1.0.10): shown, never uploaded. Their content lies encrypted in the store of whoever put it
// into the note or folder; the note's or folder's own list names it with its key, and the server hands it to a link only
// through that room (`?room=`, `canReadBlob`). Nothing of a picture comes from anywhere else: the page's policy allows
// pictures from `blob:` addresses alone, made here from what was decrypted.

/** The largest picture a page reads into memory; anything larger is shown as its name. */
export const PICTURE_MAX_BYTES = 25 * 1024 * 1024

const TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml'
}

/** The type a picture is shown as, by its name; null for anything the page does not show. */
export function pictureType(path: string): string | null {
  const dot = path.lastIndexOf('.')
  if (dot < 0 || dot < path.lastIndexOf('/')) return null
  return TYPES[path.slice(dot + 1).toLowerCase()] ?? null
}

export class PictureTooLargeError extends Error {
  constructor(size: number) {
    super(`The picture is ${Math.ceil(size / (1024 * 1024))} MB - too large to show here.`)
  }
}

/** Pictures read through one room, each content once. */
export class Pictures {
  private readonly cache = new Map<string, Promise<Bytes>>()

  constructor(
    private readonly session: LinkSession,
    readonly room: string
  ) {}

  /** A picture's content, decrypted and checked against the hash the list gives: the key alone proves nothing of it. */
  content(source: SharedAttachment): Promise<Bytes> {
    const name = `${source.account}/${source.vault}/${source.blob}|${source.hash}`
    let found = this.cache.get(name)
    if (!found) {
      found = this.fetch(source)
      this.cache.set(name, found)
      // Not there yet is not never: asked again the next time it is shown.
      found.catch(() => this.cache.delete(name))
    }
    return found
  }

  private async fetch(source: SharedAttachment): Promise<Bytes> {
    if (typeof source.size === 'number' && source.size > PICTURE_MAX_BYTES) throw new PictureTooLargeError(source.size)
    const info = await blobInfoOf(this.session, source, this.room)
    if (!info.complete) throw new PictureMissingError('The picture is still being uploaded.')
    if (info.size > PICTURE_MAX_BYTES) throw new PictureTooLargeError(info.size)
    const key = await aesKey(fromBase64(source.key))
    const parts: Bytes[] = []
    for (let index = 0; index < info.count; index += 1) {
      const chunk = await blobChunkOf(this.session, source, index, this.room)
      parts.push(await decryptBlobChunk(key, chunk, source.blob, index, info.count))
    }
    const data = concat(...parts)
    if ((await contentHash(data)) !== source.hash) throw new Error('The picture does not match what the share says it is.')
    return data
  }
}
