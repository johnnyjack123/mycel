import type { FolderTie } from '@mycel/shared'
import {
  aesKey,
  epochKeyContext,
  frameVerdict,
  fromBase64,
  packSignedFrame,
  packSignedPresence,
  splitSealed,
  unpackFrame,
  unseal,
  verifyPresence,
  verifySealed,
  verifyWriterCert,
  type Bytes,
  type FrameVerdict,
  type OpenedFrame,
  type WriterCert
} from '@mycel/shared/crypto'
import type { CheckedPresence, RoomCrypto } from '../../../plugin/src/sync/VaultSocket.js'
import type { LinkSession } from './session.js'

/** How long before the keys are asked for again for an epoch the link had none of. */
const ASK_AGAIN_MS = 2_000
/** Presence older or newer than this is dropped: sent again, it would show a caret where nobody is any more. */
const PRESENCE_SKEW_MS = 30 * 60 * 1000

/**
 * The keys of one room as a link's guest holds them (1.1): an epoch's key only when the room's owner - as the link's
 * bundle names them - sealed it to this link and signed it, never on the server's word (invariant 32, the guest's
 * side). Frames are taken by the rule every device and the backup server apply (`frameVerdict`), with the owner's
 * key from the bundle.
 */
export class LinkRoomCrypto implements RoomCrypto {
  readonly self: string
  private sealed: Record<string, string> = {}
  private ties: Record<string, FolderTie> = {}
  private readonly opened = new Map<string, Promise<CryptoKey | null>>()

  constructor(
    private readonly session: LinkSession,
    readonly room: string
  ) {
    this.self = session.linkId
  }

  /** Reads the keys sealed to the link; true when that brought anything new. */
  async load(): Promise<boolean> {
    const response = await this.session.keysOf(this.room)
    const before = JSON.stringify([this.sealed, this.ties])
    this.sealed = { ...response.keys }
    this.ties = { ...(response.ties ?? {}) }
    return JSON.stringify([this.sealed, this.ties]) !== before
  }

  async key(epoch: number): Promise<CryptoKey | null> {
    // An epoch the link has no key of yet: the owner moved the note on and sealed it the next one - asked for, once a
    // while at most, as a device asks for a key sealed to it.
    if (this.sealed[String(epoch)] === undefined) await this.askFor(epoch)
    const value = this.sealed[String(epoch)]
    if (value === undefined) return null
    // Kept by what was sealed, so a key sealed anew is opened anew.
    const name = `${epoch}|${value}`
    let found = this.opened.get(name)
    if (!found) {
      found = this.open(epoch, value).catch(() => null)
      this.opened.set(name, found)
    }
    return found
  }

  private asking: Promise<void> | null = null
  private readonly askedAt = new Map<number, number>()

  private askFor(epoch: number): Promise<void> {
    const now = Date.now()
    if (now - (this.askedAt.get(epoch) ?? 0) < ASK_AGAIN_MS) return this.asking ?? Promise.resolve()
    this.askedAt.set(epoch, now)
    this.asking ??= this.load()
      .then(() => undefined)
      .catch(() => undefined)
      .finally(() => {
        this.asking = null
      })
    return this.asking
  }

  private async open(epoch: number, value: string): Promise<CryptoKey | null> {
    const { bundle } = this.session
    const signed = splitSealed(value)
    // Signed by the owner the bundle names, for this room, this epoch and this link - or not taken at all.
    if (!signed || signed.signer !== bundle.owner) return null
    if (!(await verifySealed(bundle.ownerSigningKey, this.room, epoch, this.session.linkId, signed))) return null
    const raw: Bytes = await unseal(this.session.sealing.privateKey, this.session.sealing.publicKey, signed.sealed, epochKeyContext(this.room, epoch))
    return aesKey(raw)
  }

  learn(epoch: number, tie: FolderTie | null): void {
    if (tie) this.ties[String(epoch)] = tie
  }

  async refresh(): Promise<boolean> {
    try {
      return await this.load()
    } catch {
      return false
    }
  }

  /**
   * The owner's certificate that this link may write in an epoch, which came sealed with the epoch's key; null for a
   * link that may only read, and while the key of that epoch has not come. Read only from a key that opened: its
   * signature covers the certificate.
   */
  private async certFor(epoch: number): Promise<WriterCert | null> {
    if (this.session.role !== 'write' || !(await this.key(epoch))) return null
    const cert = splitSealed(this.sealed[String(epoch)] ?? '')?.cert
    return cert ? { signingKey: this.session.signing.publicKey, signature: fromBase64(cert) } : null
  }

  /** A change of the guest's, signed with the link's own key and the owner's certificate; null while it may not write. */
  async pack(epoch: number, authorTs: number, update: Uint8Array): Promise<Bytes | null> {
    const cert = await this.certFor(epoch)
    if (!cert) return null
    return packSignedFrame(this.session.signing.privateKey, this.room, epoch, this.self, cert, authorTs, update)
  }

  check(kind: 'frame' | 'snapshot', _seq: number, epoch: number, frame: OpenedFrame): Promise<FrameVerdict> {
    const { bundle } = this.session
    return frameVerdict(bundle.ownerSigningKey, bundle.owner, this.room, epoch, this.ties[String(epoch)] ?? null, kind, frame)
  }

  /** The guest's caret, signed as a change is; a guest who may only read sends none, as a reader sends none. */
  async packPresence(epoch: number, update: Uint8Array): Promise<Bytes | null> {
    const cert = await this.certFor(epoch)
    if (!cert) return null
    return packSignedPresence(this.session.signing.privateKey, this.room, epoch, this.self, cert, Date.now(), update)
  }

  /**
   * Someone else's caret, drawn only for whom this page can tell: the owner the bundle names, by their signature, and
   * anyone the owner certified to write - under the name they gave, the owner marked as such.
   */
  async checkPresence(epoch: number, plaintext: Uint8Array): Promise<CheckedPresence | null> {
    const { bundle } = this.session
    const presence = unpackFrame(plaintext)
    if (!presence || presence.author === this.self || Math.abs(Date.now() - presence.authorTs) > PRESENCE_SKEW_MS) return null
    let key: Bytes | null = null
    if (presence.author === bundle.owner) key = bundle.ownerSigningKey
    else if (presence.cert && (await verifyWriterCert(bundle.ownerSigningKey, this.room, epoch, presence.author, presence.cert))) key = presence.cert.signingKey
    if (!key || !(await verifyPresence(key, this.room, epoch, presence))) return null
    return presence.author === bundle.owner
      ? { author: presence.author, name: null, mark: 'owner', update: presence.update }
      : { author: presence.author, name: null, update: presence.update }
  }
}
