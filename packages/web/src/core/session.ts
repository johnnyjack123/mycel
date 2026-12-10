import {
  API,
  LINK_PAGE,
  type BlobInfo,
  type KeysResponse,
  type LinkSessionResponse,
  type LinkSignInRequest,
  type ShareRole
} from '@mycel/shared'
import {
  decodeLinkSecret,
  importPrivateKey,
  importSigningKey,
  linkKeys,
  openLinkBundle,
  publicKeyOf,
  toBase64,
  type Bytes,
  type LinkBundle,
  type LinkKeys
} from '@mycel/shared/crypto'

// A link's guest (1.1, docs/PHASE9.md): what the link's secret opens. The secret never leaves the page - only the
// access key derived from it goes to the server, which keeps its hash; the bundle the server hands back is sealed under
// another key from the secret, and names the room's owner, whose signature every key and frame is checked against.

/** The page's fetch, or the tests'. */
export type Http = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  status: number
  json(): Promise<unknown>
  arrayBuffer(): Promise<ArrayBuffer>
}>

/** Where a picture's content lies: in its writer's store, named in a shared note's or folder's list. */
export interface BlobSource {
  account: string
  vault: string
  blob: string
}

/** Refused at sign-in: no such link, the wrong key, or one that ended - the server says them alike. */
export class LinkRefusedError extends Error {
  constructor() {
    super('This link does not work (any more): its owner revoked it, or its time ran out.')
  }
}

export class LinkUnreachableError extends Error {
  constructor(detail: string) {
    super(`The server is not reachable (${detail}).`)
  }
}

export interface AddressedLink {
  linkId: string
  secret: Bytes
  keys: LinkKeys
}

/** A link's id and secret, from the page's address: `/s/<linkId>#<secret>`. Null for anything else. */
export async function linkFromAddress(pathname: string, hash: string): Promise<AddressedLink | null> {
  const match = new RegExp(`^${LINK_PAGE}([0-9a-f]{32})/?$`).exec(pathname)
  const secret = decodeLinkSecret(hash.replace(/^#/, ''))
  if (!match || !secret) return null
  const keys = await linkKeys(secret)
  // The id in the path is the secret's own: a path with another one was put together, or mistyped.
  return keys.linkId === match[1] ? { linkId: keys.linkId, secret, keys } : null
}

/** How long before a token runs out it is renewed. */
const RENEW_BEFORE_MS = 5 * 60 * 1000

/** What a sign-in handed out that opens the link again without one: kept in the guest vault, offline (1.0.10, L8). */
export interface KeptSignIn {
  room: string
  role: ShareRole
  expires: number | null
  /** The bundle as the server keeps it, sealed under a key from the secret: it opens only with the link. */
  bundle: string
}

export class LinkSession {
  private tokenValue: string
  private tokenUntil: number
  private renewing: Promise<void> | null = null
  private readonly refusedListeners = new Set<() => void>()
  /** The server refused the link at its last sign-in: it ended. */
  refused = false

  private constructor(
    private readonly base: string,
    private readonly http: Http,
    readonly keys: LinkKeys,
    readonly bundle: LinkBundle,
    readonly room: string,
    readonly role: ShareRole,
    readonly expires: number | null,
    issued: LinkSessionResponse,
    /** The link's own sealing key, both halves: every key of the room is sealed to it. */
    readonly sealing: { privateKey: CryptoKey; publicKey: Bytes },
    /** What the guest signs with, should the link let them write. */
    readonly signing: { privateKey: CryptoKey; publicKey: Bytes }
  ) {
    this.tokenValue = issued.token
    this.tokenUntil = Date.now() + issued.expiresIn * 1000
  }

  get linkId(): string {
    return this.keys.linkId
  }

  /** Signs in with the link's access key, and opens the bundle the server keeps for it. */
  static async open(base: string, keys: LinkKeys, http: Http): Promise<LinkSession> {
    return LinkSession.from(base, keys, http, await signIn(base, keys, http))
  }

  /**
   * The link opened from what a sign-in handed out before, without a network: the bundle opens with the secret alone.
   * It has no token; the first request or connection signs in, once the server can be reached.
   */
  static resume(base: string, keys: LinkKeys, http: Http, kept: KeptSignIn): Promise<LinkSession> {
    return LinkSession.from(base, keys, http, { ...kept, token: '', expiresIn: 0 })
  }

  /** What this sign-in keeps for opening the link offline next time. */
  get kept(): KeptSignIn {
    return { room: this.room, role: this.issuedRole, expires: this.expires, bundle: this.sealedBundle }
  }

  private static async from(base: string, keys: LinkKeys, http: Http, issued: LinkSessionResponse): Promise<LinkSession> {
    const bundle = await openLinkBundle(keys, issued.bundle)
    // A bundle that does not open, or names another room than the server says, is not this link's.
    if (!bundle || bundle.room !== issued.room) throw new Error('What the server holds for this link does not open with it.')
    const sealing = {
      privateKey: await importPrivateKey(bundle.sealingKey),
      publicKey: await publicKeyOf(bundle.sealingKey, 'identity')
    }
    const signing = {
      privateKey: await importSigningKey(bundle.signingKey),
      publicKey: await publicKeyOf(bundle.signingKey, 'signing')
    }
    // The role is the bundle's, which the owner wrote, never the server's alone: the server only refuses more.
    const role: ShareRole = bundle.role === 'write' && issued.role === 'write' ? 'write' : 'read'
    const session = new LinkSession(base, http, keys, bundle, issued.room, role, issued.expires, issued, sealing, signing)
    session.issuedRole = issued.role
    session.sealedBundle = issued.bundle
    return session
  }

  private issuedRole: ShareRole = 'read'
  private sealedBundle = ''

  /** Whether the session holds a token: false for one resumed offline that has not reached the server yet. */
  get signedIn(): boolean {
    return this.tokenValue !== ''
  }

  /** Told once when the server refuses the link at a sign-in: revoked, or its time ran out. */
  onRefused(listener: () => void): () => void {
    if (this.refused) listener()
    this.refusedListeners.add(listener)
    return () => this.refusedListeners.delete(listener)
  }

  /** The token as it stands; renewed in the background once it nears its end, or got once the server answers. */
  token(): string {
    if (Date.now() > this.tokenUntil - RENEW_BEFORE_MS) void this.renew().catch(() => undefined)
    return this.tokenValue
  }

  /** A fresh token, signing in again: the socket was closed for an old one, or it ran out. */
  renew(): Promise<void> {
    this.renewing ??= signIn(this.base, this.keys, this.http)
      .then((issued) => {
        this.tokenValue = issued.token
        this.tokenUntil = Date.now() + issued.expiresIn * 1000
      })
      .catch((error: unknown) => {
        if (error instanceof LinkRefusedError && !this.refused) {
          this.refused = true
          for (const listener of this.refusedListeners) listener()
        }
        throw error
      })
      .finally(() => {
        this.renewing = null
      })
    return this.renewing
  }

  /** A GET with the link's token, signed in anew once when the token ran out - or first, resumed offline. */
  private async get(path: string): Promise<Awaited<ReturnType<Http>>> {
    if (!this.signedIn) await this.renew()
    const ask = (): ReturnType<Http> => this.http(`${this.base}${path}`, { headers: { authorization: `Bearer ${this.tokenValue}` } })
    let response = await ask().catch((error: unknown) => {
      throw new LinkUnreachableError(error instanceof Error ? error.message : String(error))
    })
    if (response.status === 401) {
      await this.renew()
      response = await ask()
    }
    return response
  }

  /** A GET the link's token may make - its keys and its pictures, nothing else takes it. */
  read(path: string): Promise<Awaited<ReturnType<Http>>> {
    return this.get(path)
  }

  /** The keys of the room sealed to this link, by epoch, and what the room's epochs belong to. */
  async keysOf(room: string): Promise<KeysResponse> {
    const response = await this.get(`${API.keys}/${encodeURIComponent(room)}`)
    if (response.status === 401 || response.status === 403 || response.status === 404) throw new LinkRefusedError()
    if (response.status !== 200) throw new LinkUnreachableError(`status ${response.status}`)
    const keys = (await response.json()) as KeysResponse
    if (!keys || typeof keys !== 'object' || typeof keys.epoch !== 'number' || !keys.keys || typeof keys.keys !== 'object') {
      throw new Error('The server answered with something that is no list of keys.')
    }
    return keys
  }
}

/** A picture the server does not hand out: gone, not uploaded whole yet, or named by no room this link reaches. */
export class PictureMissingError extends Error {}

function blobPath(source: BlobSource, rest: string, room: string): string {
  const at = [source.account, source.vault, source.blob].map(encodeURIComponent).join('/')
  return `${API.blobs}/${at}${rest}?room=${encodeURIComponent(room)}`
}

/** What the server has of a picture's content, read through `room` - the note or folder whose list names it. */
export async function blobInfoOf(session: LinkSession, source: BlobSource, room: string): Promise<BlobInfo> {
  const response = await session.read(blobPath(source, '', room))
  if (response.status === 403 || response.status === 404) throw new PictureMissingError('The picture is not on the server.')
  if (response.status !== 200) throw new LinkUnreachableError(`status ${response.status}`)
  const info = (await response.json()) as BlobInfo
  if (!info || typeof info.count !== 'number' || typeof info.complete !== 'boolean') throw new Error('The server answered with something else.')
  return info
}

/** One encrypted chunk of a picture's content. */
export async function blobChunkOf(session: LinkSession, source: BlobSource, index: number, room: string): Promise<Uint8Array> {
  const response = await session.read(blobPath(source, `/${index}`, room))
  if (response.status === 403 || response.status === 404) throw new PictureMissingError('The picture is not on the server.')
  if (response.status !== 200) throw new LinkUnreachableError(`status ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

async function signIn(base: string, keys: LinkKeys, http: Http): Promise<LinkSessionResponse> {
  const request: LinkSignInRequest = { linkId: keys.linkId, accessKey: toBase64(keys.accessKey) }
  let response: Awaited<ReturnType<Http>>
  try {
    response = await http(`${base}${API.linkSignIn}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request)
    })
  } catch (error) {
    throw new LinkUnreachableError(error instanceof Error ? error.message : String(error))
  }
  // 404 too: a server that does not share through links (any more) answers so.
  if (response.status === 401 || response.status === 403 || response.status === 404) throw new LinkRefusedError()
  if (response.status === 429) throw new Error('Too many attempts from this network. Try again in a few minutes.')
  if (response.status !== 200) throw new LinkUnreachableError(`status ${response.status}`)
  const issued = (await response.json()) as LinkSessionResponse
  if (!issued || typeof issued.token !== 'string' || typeof issued.bundle !== 'string' || typeof issued.room !== 'string') {
    throw new Error('The server answered the sign-in with something else.')
  }
  return issued
}
