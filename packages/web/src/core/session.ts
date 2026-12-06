import {
  API,
  LINK_PAGE,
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
}>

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

export class LinkSession {
  private tokenValue: string
  private tokenUntil: number
  private renewing: Promise<void> | null = null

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
    const issued = await signIn(base, keys, http)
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
    return new LinkSession(base, http, keys, bundle, issued.room, role, issued.expires, issued, sealing, signing)
  }

  /** The token as it stands; renewed in the background once it nears its end. */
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
      .finally(() => {
        this.renewing = null
      })
    return this.renewing
  }

  /** The keys of the room sealed to this link, by epoch, and what the room's epochs belong to. */
  async keysOf(room: string): Promise<KeysResponse> {
    const ask = (): ReturnType<Http> =>
      this.http(`${this.base}${API.keys}/${encodeURIComponent(room)}`, { headers: { authorization: `Bearer ${this.tokenValue}` } })
    let response = await ask().catch((error: unknown) => {
      throw new LinkUnreachableError(error instanceof Error ? error.message : String(error))
    })
    if (response.status === 401) {
      await this.renew()
      response = await ask()
    }
    if (response.status === 401 || response.status === 403 || response.status === 404) throw new LinkRefusedError()
    if (response.status !== 200) throw new LinkUnreachableError(`status ${response.status}`)
    const keys = (await response.json()) as KeysResponse
    if (!keys || typeof keys !== 'object' || typeof keys.epoch !== 'number' || !keys.keys || typeof keys.keys !== 'object') {
      throw new Error('The server answered with something that is no list of keys.')
    }
    return keys
  }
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
