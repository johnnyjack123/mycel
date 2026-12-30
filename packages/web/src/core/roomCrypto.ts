import { docRoom, folderRoom, type FolderTie } from '@mycel/shared'
import {
  aesKey,
  epochKeyContext,
  folderKeys,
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
import { LinkRefusedError, type LinkSession } from './session.js'

/** How long before the keys are asked for again for an epoch the link had none of. */
const ASK_AGAIN_MS = 2_000
/** Presence older or newer than this is dropped: sent again, it would show a caret where nobody is any more. */
const PRESENCE_SKEW_MS = 30 * 60 * 1000

/**
 * The keys sealed to a link for its own room - a note's, or a shared folder's (1.0.10): an epoch's key only when the
 * room's owner - as the link's bundle names them - sealed it to this link and signed it, never on the server's word
 * (invariant 32, the guest's side).
 */
export class SealedKeys {
  private sealed: Record<string, string> = {}
  private ties: Record<string, FolderTie> = {}
  private readonly opened = new Map<string, Promise<Bytes | null>>()
  private asking: Promise<void> | null = null
  private readonly askedAt = new Map<number, number>()
  /** Requests for keys that got no answer so far (`RoomCrypto.unanswered`). */
  unanswered = 0

  constructor(
    private readonly session: LinkSession,
    readonly room: string
  ) {}

  /** Reads the keys sealed to the link; true when that brought anything new. */
  async load(): Promise<boolean> {
    const response = await this.session.keysOf(this.room)
    const before = JSON.stringify([this.sealed, this.ties])
    this.sealed = { ...response.keys }
    this.ties = { ...(response.ties ?? {}) }
    return JSON.stringify([this.sealed, this.ties]) !== before
  }

  async refresh(): Promise<boolean> {
    try {
      return await this.load()
    } catch (error) {
      this.failed(error)
      return false
    }
  }

  private failed(error: unknown): void {
    if (!(error instanceof LinkRefusedError)) this.unanswered += 1
  }

  tie(epoch: number): FolderTie | null {
    return this.ties[String(epoch)] ?? null
  }

  learn(epoch: number, tie: FolderTie | null): void {
    if (tie) this.ties[String(epoch)] = tie
  }

  /** The raw key of an epoch; null when the owner sealed none to this link, or its signature does not hold. */
  async raw(epoch: number): Promise<Bytes | null> {
    // An epoch the link has no key of yet: the owner moved the room on and sealed it the next one - asked for, once a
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

  private askFor(epoch: number): Promise<void> {
    const now = Date.now()
    if (now - (this.askedAt.get(epoch) ?? 0) < ASK_AGAIN_MS) return this.asking ?? Promise.resolve()
    this.askedAt.set(epoch, now)
    this.asking ??= this.load()
      .then(() => undefined)
      .catch((error: unknown) => {
        this.failed(error)
        // Not answered is not asked: the next try asks again.
        this.askedAt.delete(epoch)
      })
      .finally(() => {
        this.asking = null
      })
    return this.asking
  }

  private async open(epoch: number, value: string): Promise<Bytes | null> {
    const { bundle } = this.session
    const signed = splitSealed(value)
    // Signed by the owner the bundle names, for this room, this epoch and this link - or not taken at all.
    if (!signed || signed.signer !== bundle.owner) return null
    if (!(await verifySealed(bundle.ownerSigningKey, this.room, epoch, this.session.linkId, signed))) return null
    return unseal(this.session.sealing.privateKey, this.session.sealing.publicKey, signed.sealed, epochKeyContext(this.room, epoch))
  }

  /**
   * The owner's certificate that this link may write in an epoch of this room, which came sealed with the epoch's key;
   * null for a link that may only read, and while the key of that epoch has not come. Read only from a key that opened:
   * its signature covers the certificate.
   */
  async cert(epoch: number): Promise<WriterCert | null> {
    if (this.session.role !== 'write' || !(await this.raw(epoch))) return null
    const cert = splitSealed(this.sealed[String(epoch)] ?? '')?.cert
    return cert ? { signingKey: this.session.signing.publicKey, signature: fromBase64(cert) } : null
  }
}

/**
 * Someone else's caret in a room, drawn only for whom the page can tell: the owner the bundle names, by their signature,
 * and anyone the owner certified to write - in the room, or in the folder its epoch belongs to - under the name they gave.
 */
async function checkPresenceIn(session: LinkSession, room: string, epoch: number, tie: FolderTie | null, plaintext: Uint8Array): Promise<CheckedPresence | null> {
  const { bundle } = session
  const presence = unpackFrame(plaintext)
  if (!presence || presence.author === session.linkId || Math.abs(Date.now() - presence.authorTs) > PRESENCE_SKEW_MS) return null
  let key: Bytes | null = null
  if (presence.author === bundle.owner) key = bundle.ownerSigningKey
  else if (presence.cert) {
    const certified =
      (tie !== null && (await verifyWriterCert(bundle.ownerSigningKey, folderRoom(tie.folder), tie.epoch, presence.author, presence.cert))) ||
      (await verifyWriterCert(bundle.ownerSigningKey, room, epoch, presence.author, presence.cert))
    if (certified) key = presence.cert.signingKey
  }
  if (!key || !(await verifyPresence(key, room, epoch, presence))) return null
  return presence.author === bundle.owner
    ? { author: presence.author, name: null, mark: 'owner', update: presence.update }
    : { author: presence.author, name: null, update: presence.update }
}

/**
 * The keys of a note shared through a link (1.1). Frames are taken by the rule every device and the backup server apply
 * (`frameVerdict`), with the owner's key from the bundle.
 */
export class LinkRoomCrypto implements RoomCrypto {
  readonly self: string
  private readonly keys: SealedKeys
  private readonly aes = new Map<string, Promise<CryptoKey>>()

  constructor(
    private readonly session: LinkSession,
    readonly room: string
  ) {
    this.self = session.linkId
    this.keys = new SealedKeys(session, room)
  }

  /** Reads the keys sealed to the link; true when that brought anything new. */
  load(): Promise<boolean> {
    return this.keys.load()
  }

  async key(epoch: number): Promise<CryptoKey | null> {
    const raw = await this.keys.raw(epoch)
    if (!raw) return null
    const name = `${epoch}|${Array.from(raw.subarray(0, 8)).join('.')}`
    let found = this.aes.get(name)
    if (!found) {
      found = aesKey(raw)
      this.aes.set(name, found)
    }
    return found
  }

  learn(epoch: number, tie: FolderTie | null): void {
    this.keys.learn(epoch, tie)
  }

  refresh(): Promise<boolean> {
    return this.keys.refresh()
  }

  unanswered(): number {
    return this.keys.unanswered
  }

  /** A change of the guest's, signed with the link's own key and the owner's certificate; null while it may not write. */
  async pack(epoch: number, authorTs: number, update: Uint8Array): Promise<Bytes | null> {
    const cert = await this.keys.cert(epoch)
    if (!cert) return null
    return packSignedFrame(this.session.signing.privateKey, this.room, epoch, this.self, cert, authorTs, update)
  }

  check(kind: 'frame' | 'snapshot', _seq: number, epoch: number, frame: OpenedFrame): Promise<FrameVerdict> {
    const { bundle } = this.session
    return frameVerdict(bundle.ownerSigningKey, bundle.owner, this.room, epoch, this.keys.tie(epoch), kind, frame)
  }

  /** The guest's caret, signed as a change is; a guest who may only read sends none, as a reader sends none. */
  async packPresence(epoch: number, update: Uint8Array): Promise<Bytes | null> {
    const cert = await this.keys.cert(epoch)
    if (!cert) return null
    return packSignedPresence(this.session.signing.privateKey, this.room, epoch, this.self, cert, Date.now(), update)
  }

  checkPresence(epoch: number, plaintext: Uint8Array): Promise<CheckedPresence | null> {
    return checkPresenceIn(this.session, this.room, epoch, this.keys.tie(epoch), plaintext)
  }
}

/**
 * A shared folder's keys as its link holds them (1.0.10): one per folder epoch, sealed to the link by the owner. The
 * folder room's own key, every note's key in an epoch it spent in the folder (`folderKeys.doc`), and the key the ids of
 * new notes derive under (`folderKeys.ids`) all come from it, as they do on every device in the folder.
 */
export class LinkFolderKeys {
  readonly sealed: SealedKeys
  private readonly derived = new Map<string, Promise<Bytes>>()

  constructor(
    private readonly session: LinkSession,
    readonly folderId: string
  ) {
    this.sealed = new SealedKeys(session, folderRoom(folderId))
  }

  load(): Promise<boolean> {
    return this.sealed.load()
  }

  private async derive(epoch: number, name: string, make: (folderKey: Bytes) => Promise<Bytes>): Promise<Bytes | null> {
    const raw = await this.sealed.raw(epoch)
    if (!raw) return null
    const id = `${epoch}|${name}|${Array.from(raw.subarray(0, 8)).join('.')}`
    let found = this.derived.get(id)
    if (!found) {
      found = make(raw)
      this.derived.set(id, found)
    }
    return found
  }

  /** The folder room's key in a folder epoch. */
  room(epoch: number): Promise<Bytes | null> {
    return this.derive(epoch, 'room', (folderKey) => folderKeys.room(folderKey))
  }

  /** A note's key in its epoch `epoch`, which belongs to folder epoch `folderEpoch`. */
  note(docId: string, epoch: number, folderEpoch: number): Promise<Bytes | null> {
    return this.derive(folderEpoch, `doc:${docId}:${epoch}`, (folderKey) => folderKeys.doc(folderKey, docId, epoch))
  }

  /** The key the ids of notes created in the folder derive under, in a folder epoch. */
  ids(epoch: number): Promise<Bytes | null> {
    return this.derive(epoch, 'ids', (folderKey) => folderKeys.ids(folderKey))
  }

  /** The owner's certificate that this link may write in the folder in an epoch - and in every note of it then. */
  cert(epoch: number): Promise<WriterCert | null> {
    return this.sealed.cert(epoch)
  }
}

/** The folder room itself, read and - for a link that may edit - written as a writer of the folder writes it. */
export class LinkFolderCrypto implements RoomCrypto {
  readonly self: string
  readonly room: string

  constructor(
    private readonly session: LinkSession,
    private readonly keys: LinkFolderKeys
  ) {
    this.self = session.linkId
    this.room = folderRoom(keys.folderId)
  }

  async key(epoch: number): Promise<CryptoKey | null> {
    const raw = await this.keys.room(epoch)
    return raw ? aesKey(raw) : null
  }

  learn(): void {
    // The folder room's epochs belong to no other room.
  }

  refresh(): Promise<boolean> {
    return this.keys.sealed.refresh()
  }

  unanswered(): number {
    return this.keys.sealed.unanswered
  }

  async pack(epoch: number, authorTs: number, update: Uint8Array): Promise<Bytes | null> {
    const cert = await this.keys.cert(epoch)
    if (!cert) return null
    return packSignedFrame(this.session.signing.privateKey, this.room, epoch, this.self, cert, authorTs, update)
  }

  check(kind: 'frame' | 'snapshot', _seq: number, epoch: number, frame: OpenedFrame): Promise<FrameVerdict> {
    const { bundle } = this.session
    return frameVerdict(bundle.ownerSigningKey, bundle.owner, this.room, epoch, null, kind, frame)
  }
}

/**
 * A note in a folder shared through a link: its key in each epoch derives from the folder's key of the folder epoch
 * that epoch belongs to (its tie, invariant 28) - never from a tie to any other folder. The guest writes in it under
 * the folder's certificate, as a writer of the folder does.
 */
export class LinkFolderNoteCrypto implements RoomCrypto {
  readonly self: string
  readonly room: string
  /** The epochs of the note and the folder epochs they belong to, as the server says them. */
  private readonly ties: SealedKeys
  private readonly aes = new Map<string, Promise<CryptoKey>>()

  constructor(
    private readonly session: LinkSession,
    private readonly folder: LinkFolderKeys,
    readonly docId: string
  ) {
    this.self = session.linkId
    this.room = docRoom(docId)
    this.ties = new SealedKeys(session, this.room)
  }

  /** Reads which folder epoch each of the note's epochs belongs to. */
  async load(): Promise<void> {
    await this.ties.load()
  }

  /** The folder epoch the note's epoch belongs to; null when the server says none, or another folder's. */
  private tieOf(epoch: number): FolderTie | null {
    const tie = this.ties.tie(epoch)
    return tie && tie.folder === this.folder.folderId ? tie : null
  }

  async key(epoch: number): Promise<CryptoKey | null> {
    let tie = this.tieOf(epoch)
    if (!tie) {
      await this.ties.refresh()
      tie = this.tieOf(epoch)
    }
    if (!tie) return null
    const raw = await this.folder.note(this.docId, epoch, tie.epoch)
    if (!raw) return null
    const name = `${epoch}|${tie.epoch}`
    let found = this.aes.get(name)
    if (!found) {
      found = aesKey(raw)
      this.aes.set(name, found)
    }
    return found
  }

  learn(epoch: number, tie: FolderTie | null): void {
    if (tie && tie.folder === this.folder.folderId) this.ties.learn(epoch, tie)
  }

  async refresh(): Promise<boolean> {
    const ties = await this.ties.refresh()
    const keys = await this.folder.sealed.refresh()
    return ties || keys
  }

  unanswered(): number {
    return this.ties.unanswered + this.folder.sealed.unanswered
  }

  private async cert(epoch: number): Promise<WriterCert | null> {
    const tie = this.tieOf(epoch)
    return tie ? this.folder.cert(tie.epoch) : null
  }

  async pack(epoch: number, authorTs: number, update: Uint8Array): Promise<Bytes | null> {
    const cert = await this.cert(epoch)
    if (!cert) return null
    return packSignedFrame(this.session.signing.privateKey, this.room, epoch, this.self, cert, authorTs, update)
  }

  check(kind: 'frame' | 'snapshot', _seq: number, epoch: number, frame: OpenedFrame): Promise<FrameVerdict> {
    const { bundle } = this.session
    return frameVerdict(bundle.ownerSigningKey, bundle.owner, this.room, epoch, this.tieOf(epoch), kind, frame)
  }

  async packPresence(epoch: number, update: Uint8Array): Promise<Bytes | null> {
    const cert = await this.cert(epoch)
    if (!cert) return null
    return packSignedPresence(this.session.signing.privateKey, this.room, epoch, this.self, cert, Date.now(), update)
  }

  checkPresence(epoch: number, plaintext: Uint8Array): Promise<CheckedPresence | null> {
    return checkPresenceIn(this.session, this.room, epoch, this.tieOf(epoch), plaintext)
  }
}
