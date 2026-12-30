import { MAX_EPOCH_JUMP, docRoom, folderRoom, indexRoom, settingsRoom, tiesAscend, type FolderTie, type KeysResponse, type LinkClaim } from '@mycel/shared'
import {
  aesKey,
  blobIdFor,
  deriveDocId,
  deriveFileId,
  deriveFolderId,
  epochKeyContext,
  folderKeys,
  frameVerdict,
  fromBase64,
  fromUtf8,
  packSignedFrame,
  packSignedPresence,
  seal,
  signLinkClaim,
  signSealed,
  signWriterCert,
  splitSealed,
  titleContext,
  toBase64,
  unpackFrame,
  unseal,
  utf8,
  vaultKeys,
  verifyLinkClaim,
  verifyPresence,
  verifySealed,
  verifyWriterCert,
  type Bytes,
  type OpenedFrame,
  type WriterCert
} from '@mycel/shared/crypto'
import type { CheckedPresence, FrameVerdict, RoomCrypto } from '../sync/VaultSocket.js'
import type { ConnectApi } from './api.js'
import type { OpenVault, SecretStore, Unlocked } from './Session.js'
import { log } from '../log.js'

const SEALED_PREFIX = 'mycel:sealed:'
const TIES_PREFIX = 'mycel:ties:'
const FLOOR_PREFIX = 'mycel:epoch:'
/** How long a rotation this device chose is kept for the server's answer, and how long it holds back a catch-up. */
const PROPOSAL_KEPT_MS = 10 * 60_000
const ROTATION_WAIT_MS = 60_000

/** The highest epoch of a room this device has proof of (`provenEpoch`). */
const PROVEN_PREFIX = 'mycel:epoch-proven:'
/** How far a presence update's time may lie from this device's clock. */
const PRESENCE_SKEW_MS = 30 * 60 * 1000

/** Where the account keeps the highest epoch any of its devices knew a room in: its settings document. */
export interface EpochRecord {
  floor(room: string): number
  raise(room: string, epoch: number): void
}

/**
 * Which of a note's epochs it spent in a shared folder, and with which folder
 * epoch: those keys derive from the folder's. Every epoch up to `upTo` that is
 * not named is the note's own; a null entry is one known to be its own.
 */
interface KnownTies {
  ties: Record<string, FolderTie | null>
  upTo: number
}

/** Someone a key is sealed to: their account, and their sealing key as pinned. */
export interface Recipient {
  account: string
  publicKey: Bytes
  /**
   * Someone who may write gets the owner's certificate with the key, over
   * their signing key - without one, nobody takes what they write.
   */
  writer?: { signingKey: Bytes } | null
}

/** How a note's keys are found. */
export interface NoteKeyPlace {
  /** This vault owns the note: its own epochs derive from the vault key. */
  owned: boolean
  /**
   * The note is or was in a shared folder, as far as this device knows. An
   * epoch whose tie is unknown is then asked for before a key is derived;
   * otherwise the note's own key is tried and the server asked only when it
   * does not fit.
   */
  folder?: boolean
}

export interface NoteKeyOptions extends NoteKeyPlace {
  /**
   * Who owns the note: null for this account. Its frames are signed on the way
   * out and checked against it on the way in. As a function it is asked at
   * every frame: a note copied into someone else's folder becomes theirs after
   * it was opened.
   */
  owner: string | null | (() => string | null)
}

/**
 * Every key this vault uses. The owner's keys are derived from the vault key
 * and never stored; keys of notes other people shared arrive sealed to this
 * account and are kept sealed on the device, so they work offline.
 */
export class KeyRing {
  private readonly keys = new Map<string, Promise<CryptoKey>>()
  private readonly sealedByRoom = new Map<string, Record<string, string>>()
  /** The epoch a room was last said to be tied wrongly in, so the log says it once. */
  private readonly toldTie = new Map<string, number>()
  /** Of others' notes, by epoch and folder epoch: whether their owner sealed this account another key than the folder's (`sealedApart`). */
  private readonly apart = new Map<string, boolean>()
  /** Epochs of others' notes the server was asked for a sealed key of, once each. */
  private readonly askedSealed = new Set<string>()
  /** Epochs of others' notes read under a folder's key while this vault's index does not have the note in it (`onItsOwn`). */
  private readonly readByFolder = new Set<string>()
  private readonly tiesByRoom = new Map<string, KnownTies>()
  /** Raw folder keys, by `${folderId}#${epoch}`: notes' keys derive from them. */
  private readonly folderKeyCache = new Map<string, Promise<Bytes | null>>()
  private blobIdKey: Promise<Bytes> | null = null
  /** Whether a shared folder is one of this vault's own; set once the vault index is there. */
  private ownsFolder: (folderId: string) => boolean = () => false
  /** A contact's signing key, as pinned; null for anyone else. */
  private signerKey: (account: string) => Bytes | null = () => null
  private roomOwner: (room: string) => string | null = () => null
  private noteFolder: ((docId: string) => string | null) | null = null
  /** room -> the highest epoch this device knew it in, kept in `secrets` once above 0. */
  private readonly floors = new Map<string, number>()
  /** room -> the highest epoch this device has proof of (`provenEpoch`), kept in `secrets` once above 0. */
  private readonly proven = new Map<string, number>()
  private epochRecord: EpochRecord | null = null
  private behind: ((room: string, epoch: number, floor: number) => void) | null = null
  /** Rooms already reported as moved back, so the log says it once per epoch. */
  private readonly toldBehind = new Map<string, number>()
  /**
   * room -> epoch -> a rotation this device chose (`nextEpoch`), until the server answers it: whether it counts as proof
   * - only a step from an epoch already proven (audit 5, L1) - and whether it raises the floor - not a catch-up's. Every
   * one is kept: with one per room, a catch-up the server started while a revocation waited took the slot, and the floor
   * never reached the revocation (audit 6, M2).
   */
  private readonly proposed = new Map<string, Map<number, { proves: boolean; raises: boolean; at: number }>>()
  /** Notes tied to a folder epoch below the folder's floor, so the log says it once per epoch. */
  private readonly toldFolderBehind = new Map<string, number>()
  /** Rooms whose server named an epoch too far past any proven, so the log says it once per epoch. */
  private readonly toldUnproven = new Map<string, number>()
  private othersWroteListener: ((room: string) => void) | null = null
  /** Rooms already told as written in by someone else, once per run. */
  private readonly toldWritten = new Set<string>()

  constructor(
    private readonly vault: OpenVault,
    private readonly account: Unlocked,
    private readonly api: ConnectApi,
    private readonly secrets: SecretStore
  ) {}

  /** Tells which shared folders this vault owns: their keys are derived, everyone else's arrive sealed. */
  setFolderOwnership(owns: (folderId: string) => boolean): void {
    this.ownsFolder = owns
  }

  /** Where the signing keys of contacts come from: the contact list. */
  setSigners(resolve: (account: string) => Bytes | null): void {
    this.signerKey = resolve
  }

  /**
   * Whose a room is, as this vault's own index records it - the one account
   * that seals its keys. Null where the index does not know the room.
   */
  setRoomOwners(resolve: (room: string) => string | null): void {
    this.roomOwner = resolve
  }

  /** Which shared folder a note lies in, as this vault's own index has it; null for none. */
  setNoteFolders(resolve: (docId: string) => string | null): void {
    this.noteFolder = resolve
  }

  // --- epochs only go forward ------------------------------------------------------
  // A device follows the epoch the server says a room is in. A server moving a room
  // back - working with someone revoked, who holds the earlier epochs' keys - would
  // have new text written under a key that person still has. No device writes under
  // an epoch below the highest one it, any device of its vault, or a key sealed to
  // this account knew; the owner's device moves the room past it (`onEpochBehind`),
  // and everyone else waits for that.

  /** The account's own record of epochs, which every device of the vault reads. */
  setEpochRecord(record: EpochRecord): void {
    this.epochRecord = record
  }

  /**
   * Told when a frame or snapshot of one of this account's rooms turns out to be someone else's, signed and taken: they
   * wrote there, whatever this account's record of roles says now. A writer through a folder the note left, or one
   * removed before 0.9.33 recorded writers, went uncounted, and sharing the note again claimed their links (audit 3, L7).
   */
  onOthersWrote(listener: (room: string) => void): void {
    this.othersWroteListener = listener
  }

  /** Told when the server names an epoch below the floor: the owner's device moves the room on. */
  onEpochBehind(listener: (room: string, epoch: number, floor: number) => void): void {
    this.behind = listener
  }

  /** The highest epoch this account is known to have seen a room in. */
  epochFloor(room: string): number {
    let local = this.floors.get(room)
    if (local === undefined) {
      const saved = Number(this.secrets.load(`${FLOOR_PREFIX}${room}`) ?? '0')
      local = Number.isInteger(saved) && saved > 0 ? saved : 0
      this.floors.set(room, local)
    }
    // Sealed keys count once their signature held (`raiseFloor` from `fetchKeys` and `openSealed`): counted as the server
    // listed them, an epoch of 2^53 named by it blocked writing in the room for good (audit 2, L10).
    return Math.max(local, this.epochRecord?.floor(room) ?? 0)
  }

  /**
   * The epoch a room moves to next: past the server's, and past every one known here - but from no server's epoch further
   * than this device may write under (`writable`). Where the server is further, it refuses the step. Once the server
   * names it, the floor rises to it, however far past proof: a rotation of this account's - a revocation - is never
   * gone back from. It counts as proof only as a step from an epoch proven: the server starts a catch-up by naming an
   * epoch below a floor it raised itself, and a catch-up to past that floor, taken for proof, let it creep the floor a
   * jump per round (audit 5, L1).
   *
   * `catchUp`: the server went back below the floor - the room moves one past it, and no floor rises (a catch-up the
   * server starts creeps nothing then). Never to the floor itself: keys are sealed up to the floor - a renewal, a share
   * with history -, and one sealed at a floor the server raised was the key a catch-up then wrote under (audit 7, M1).
   */
  nextEpoch(room: string, serverEpoch: number, catchUp = false): number {
    const floor = this.epochFloor(room)
    const next = catchUp && serverEpoch < floor ? floor + 1 : Math.max(Math.min(serverEpoch, this.writable(room)), floor) + 1
    const now = Date.now()
    const open = this.proposed.get(room) ?? new Map<number, { proves: boolean; raises: boolean; at: number }>()
    for (const [epoch, proposal] of open) if (now - proposal.at > PROPOSAL_KEPT_MS) open.delete(epoch)
    // A catch-up raises no floor - nobody is removed by it, and the server starts it: each one a step past the floor let
    // it creep, a note of a folder one past its own with every catch-up of the folder (audit 6, L1).
    open.set(next, { proves: next - 1 <= this.provenEpoch(room), raises: !catchUp, at: now })
    this.proposed.set(room, open)
    return next
  }

  /** The proposal for exactly this epoch, taken out: the server answered it. */
  private answered(room: string, epoch: number): { proves: boolean; raises: boolean } | null {
    const open = this.proposed.get(room)
    const proposal = open?.get(epoch)
    if (!open || !proposal) return null
    open.delete(epoch)
    if (open.size === 0) this.proposed.delete(room)
    return proposal
  }

  /**
   * The server took a rotation this device chose (`nextEpoch`): the floor rises to its epoch at once, also for a room
   * not open here - a revocation is never gone back from, though the server never names the epoch on the socket.
   */
  moved(room: string, epoch: number): void {
    const proposal = this.answered(room, epoch)
    if (proposal?.raises) this.raiseFloor(room, epoch, proposal.proves)
    else if (proposal?.proves) this.prove(room, epoch)
  }

  /**
   * A revocation about to be sent: the floor rises to its epoch before the request. Raised only once the server answered,
   * a server holding the answer past the time a proposal is kept - or a restart in between - left the floor below the
   * revocation (audit 7, L3). Until the server names the epoch nothing is written under the one before; refused, the
   * room is behind its floor and caught up past it.
   */
  revoking(room: string, epoch: number): void {
    if (Number.isSafeInteger(epoch) && epoch > this.epochFloor(room)) this.raiseFloor(room, epoch, false)
  }

  /**
   * A revocation refused, or not answered: its proposal goes, the floor `revoking` raised stays, and the room is caught up
   * past it at once. Kept, the proposal held every catch-up back for a minute, and nothing asked again: every note of a
   * folder stayed unwritable until a reconnect (audit 8, M2).
   */
  refused(room: string): void {
    // Every rotation of the room this device waits on, not one epoch: a retry, or a rotation whose making failed after its
    // epoch was proposed, left one behind that held the catch-up back all the same (audit 9, L2).
    const open = this.proposed.get(room)
    if (!open) return
    for (const [epoch, proposal] of open) if (proposal.raises) open.delete(epoch)
    if (open.size === 0) this.proposed.delete(room)
  }

  /**
   * Whether a rotation of the room this device chose - not a catch-up - waits for the server's answer: no catch-up
   * meanwhile (audit 6, M2). A catch-up whose request failed holds nothing back: tried again, it takes its place.
   */
  rotating(room: string): boolean {
    const now = Date.now()
    for (const proposal of this.proposed.get(room)?.values() ?? []) if (proposal.raises && now - proposal.at < ROTATION_WAIT_MS) return true
    return false
  }

  /** The epoch this account knows a room in, once the server's word for it was taken as any epoch it names. */
  knownEpoch(room: string, serverEpoch: number): number {
    if (Number.isSafeInteger(serverEpoch) && serverEpoch >= 0) this.learnEpoch(room, serverEpoch)
    return this.epochFloor(room)
  }

  /**
   * The highest epoch this device writes under: the floor, or a jump past the highest it has proof of. Under any epoch
   * the server named, its frames - its own signature - proved that epoch to the account's other devices, whose floor then
   * rose a jump further, round after round, until no jump the server takes reached past it (audit 4, L2).
   */
  private writable(room: string): number {
    // One past the floor too: where a catch-up of a folder moved a note that was not behind, raising no floor.
    return Math.max(this.epochFloor(room) + 1, this.provenEpoch(room) + MAX_EPOCH_JUMP - 1)
  }

  /** Whether the server's epoch for a room is one this device may write under. */
  private epochHolds(room: string, epoch: number): boolean {
    const floor = this.epochFloor(room)
    if (epoch >= floor && epoch <= this.writable(room)) return true
    if (epoch >= floor) {
      if (this.toldUnproven.get(room) !== epoch) {
        this.toldUnproven.set(room, epoch)
        log.warn(`${room}: the server says epoch ${epoch}, more than a jump past any this device has proof of (${this.provenEpoch(room)}); nothing is written under it`)
      }
      return false
    }
    if (this.toldBehind.get(room) !== epoch) {
      this.toldBehind.set(room, epoch)
      log.error(`${room}: the server says epoch ${epoch}, but this account knew epoch ${floor}; nothing is written under the earlier key`)
    }
    return false
  }

  /**
   * The highest epoch of a room this device has proof of: a key of it sealed under its owner's signature, or a frame or
   * snapshot of it whose signature held - nothing the server can make up. Kept apart from the floor, which also rises
   * with what the server names (`learnEpoch`), and never raised by that.
   */
  private provenEpoch(room: string): number {
    let proven = this.proven.get(room)
    if (proven === undefined) {
      const saved = Number(this.secrets.load(`${PROVEN_PREFIX}${room}`) ?? '0')
      proven = Number.isInteger(saved) && saved > 0 ? saved : 0
      this.proven.set(room, proven)
    }
    return proven
  }

  private prove(room: string, epoch: number): void {
    if (!Number.isSafeInteger(epoch) || epoch <= this.provenEpoch(room)) return
    this.proven.set(room, epoch)
    this.secrets.save(`${PROVEN_PREFIX}${room}`, String(epoch))
  }

  /** An epoch known for certain - a key of it sealed to this account under its owner's signature: the floor rises to it. */
  private raiseFloor(room: string, epoch: number, proven = true): void {
    if (proven) this.prove(room, epoch)
    if (epoch <= this.epochFloor(room)) return
    this.floors.set(room, epoch)
    this.secrets.save(`${FLOOR_PREFIX}${room}`, String(epoch))
    this.epochRecord?.raise(room, epoch)
  }

  /**
   * The epochs a member renewed after replacing their keys is sealed: those the server lists them as holding, and every
   * one since the newest of them up to the room's epoch, which a replacement made while they were left out of it (audit
   * 4, M2) - but none past the floor and none before their access began as this account recorded it (`since`), the list
   * and the range alike. Sealed at the server's word, an epoch before a share without history gave them what it
   * withheld, and one the room never reached opened what was written there once they were revoked (audit 5, M1). The
   * server's epoch for the room raises the floor first, as any it names (`learnEpoch`): a note not open here since it
   * last moved is known up to where it stands.
   */
  renewalEpochs(room: string, held: number[], roomEpoch: number | undefined, since: number | null): number[] {
    if (held.length === 0) return []
    if (roomEpoch !== undefined && Number.isSafeInteger(roomEpoch) && roomEpoch >= 0) this.learnEpoch(room, roomEpoch)
    const floor = this.epochFloor(room)
    const newest = Math.max(...held)
    const candidates = new Set(held)
    if (roomEpoch !== undefined && Number.isSafeInteger(roomEpoch)) {
      for (let epoch = newest + 1; epoch <= Math.min(roomEpoch, newest + MAX_EPOCH_JUMP); epoch += 1) candidates.add(epoch)
    }
    return [...candidates]
      .filter((epoch) => Number.isSafeInteger(epoch) && epoch >= 0 && epoch <= floor && (since === null || epoch >= since))
      .sort((a, b) => a - b)
  }

  /**
   * A whole log read at once (*Replace all keys*): the epoch the room stands in, below which a folder's tie is the note's
   * past. Without it every past epoch counted as the current one, and a note that ever left a shared folder stopped the
   * replacement, and all sync, for good (audit 4, H1).
   */
  standsIn(room: string, epoch: number): void {
    this.raiseFloor(room, epoch, false)
  }

  /**
   * What the server said a room's epoch is: the floor rises with it - but only so far past what this device has proof
   * of that the owner can still move the room past the floor in one jump the server takes. Named 1025 past it once, the
   * floor stood where no jump reached, and the room was blocked for good on every device of the account (audit 3, L1).
   * An epoch below the floor is reported.
   */
  private learnEpoch(room: string, epoch: number): void {
    // The epoch this device moved the room to itself, taken - from one proven, its own decision the server cannot have made.
    const proposal = this.answered(room, epoch)
    if (proposal?.raises) this.raiseFloor(room, epoch, proposal.proves)
    else if (proposal?.proves) this.prove(room, epoch)
    const floor = this.epochFloor(room)
    if (epoch > floor) {
      const proven = this.provenEpoch(room)
      if (epoch > proven + MAX_EPOCH_JUMP - 1) {
        if (this.toldUnproven.get(room) !== epoch) {
          this.toldUnproven.set(room, epoch)
          log.warn(`${room}: the server says epoch ${epoch}, more than a jump past any this device has proof of (${proven}); not taken for the floor`)
        }
        return
      }
      this.raiseFloor(room, epoch, false)
      return
    }
    if (epoch < floor) {
      this.epochHolds(room, epoch)
      this.behind?.(room, epoch, floor)
    }
  }

  /**
   * Whether this device may encrypt a note's epoch under the folder key the
   * server tied it to: only when its own index has the note in that folder.
   * The server's word alone decided before - tying a private note to a folder
   * had its text written under a key everyone in that folder holds. A server
   * merely ahead of the index (a note that just joined) only makes it wait.
   */
  private tieAgrees(docId: string, tie: FolderTie | null): boolean {
    if (!tie) return true
    if (this.folderBehind(docId, tie)) return false
    if (!this.noteFolder) return true
    if (this.noteFolder(docId) === tie.folder) return true
    log.warn(`${docRoom(docId)}: the server ties it to the folder ${tie.folder}, which this vault does not have it in; nothing written under that key`)
    return false
  }

  /**
   * The folder epoch a note's key derives from is part of its epoch: tied to one below the folder's floor, the note was
   * written under a key someone revoked from the folder holds - a server restored from before the revocation, or one
   * that never named the notes' new epochs (audit 7, H1). The note waits for its folder to move on.
   */
  private folderBehind(docId: string, tie: FolderTie): boolean {
    const folderFloor = this.epochFloor(folderRoom(tie.folder))
    if (tie.epoch >= folderFloor) return false
    if (this.toldFolderBehind.get(docRoom(docId)) !== tie.epoch) {
      this.toldFolderBehind.set(docRoom(docId), tie.epoch)
      log.error(`${docRoom(docId)}: tied to epoch ${tie.epoch} of the folder ${tie.folder}, which this account knew in epoch ${folderFloor}; nothing written under that key until the folder moves on`)
    }
    return true
  }

  /**
   * Someone else's note in a folder of theirs, as the server says, and in none here: given to this account on its own. Only
   * its owner's word counts for it then, the key they sealed for that epoch. The index can never have it in a folder that
   * is not shared with this account, and waiting for that, nothing the person wrote ever left their device (audit 21, O1).
   */
  private onItsOwn(docId: string, tie: FolderTie | null, options: NoteKeyPlace): tie is FolderTie {
    return tie !== null && !options.owned && this.noteFolder !== null && this.noteFolder(docId) !== tie.folder
  }

  /**
   * Whether the owner of a note sealed this account another key for an epoch than the one of the folder the server ties it
   * to. For an honest server the two are the same; another one says that the note is not in that folder - also where this
   * vault's index has it there: anyone who may write in the folder can name it in the folder's document, and nothing took
   * the folder off a note that had left it. Written by the index and the server alone, its text went to everyone in that
   * folder (audit 22, M5). `ask`: before something is written, for a sealed key not here yet. Null: no answer.
   */
  private async sealedApart(docId: string, epoch: number, tie: FolderTie | null, options: NoteKeyPlace, ask: boolean): Promise<boolean | null> {
    if (!tie || options.owned) return false
    const room = docRoom(docId)
    const id = `${room}#${epoch}#${tie.folder}.${tie.epoch}`
    const known = this.apart.get(id)
    if (known !== undefined) return known
    if (this.sealed(room)[String(epoch)] === undefined) {
      if (!ask) return false
      if (!this.askedSealed.has(`${room}#${epoch}`)) {
        if ((await this.fetchKeys(room)) === null) return null
        this.askedSealed.add(`${room}#${epoch}`)
      }
      if (this.sealed(room)[String(epoch)] === undefined) return false
    }
    const [given, folderKey] = [await this.sealedKeyOf(room, epoch), await this.folderKey(tie.folder, tie.epoch)]
    if (!given || !folderKey) return false
    const derived = await folderKeys.doc(folderKey, docId, epoch)
    const apart = given.length !== derived.length || given.some((byte, at) => byte !== derived[at])
    if (apart) log.warn(`${room}: the server ties epoch ${epoch} to the folder ${tie.folder}, and its owner sealed another key for it; written and read under that one`)
    this.apart.set(id, apart)
    return apart
  }

  /**
   * The key its owner sealed for an epoch of a note given on its own; null when there is none. And none for an epoch this
   * device already took the folder's key for: a push holding that one must not be let through by this one arriving.
   */
  private async givenKey(docId: string, epoch: number): Promise<CryptoKey | null> {
    const room = docRoom(docId)
    const id = `${room}#${epoch}#given`
    const byFolder = (): boolean => this.readByFolder.has(`${room}#${epoch}`)
    if (byFolder()) return null
    const existing = this.keys.get(id)
    if (existing) return existing
    const raw = await this.sealedKeyOf(room, epoch)
    return raw && !byFolder() ? this.cached(id, () => Promise.resolve(raw)) : null
  }

  /**
   * Under which tie something is written into a note: null for its own key. Undefined for not at all - a folder this vault
   * does not have it in, or one behind its floor. `key`: the one handed out for it; the folder's, had before this device
   * knew of the one sealed to it, is none to write with.
   */
  private async writtenUnder(docId: string, epoch: number, options: NoteKeyPlace, key?: CryptoKey): Promise<FolderTie | null | undefined> {
    if (!this.epochHolds(docRoom(docId), epoch)) return undefined
    const tie = await this.tieOf(docId, epoch, options)
    const apart = await this.sealedApart(docId, epoch, tie, options, true)
    if (apart === null) return undefined
    const alone = tie !== null && (apart || this.onItsOwn(docId, tie, options))
    const given = alone && (apart || !this.folderBehind(docId, tie)) ? await this.givenKey(docId, epoch) : null
    if (given) return key === undefined || key === given ? null : undefined
    if (apart) return undefined
    return this.tieAgrees(docId, tie) ? tie : undefined
  }

  /**
   * A key sealed to this account, opened only with its sealer's signature:
   * this account's own, or a contact's whose signing key is pinned.
   * A server handing out a key of its own - and frames under it - would
   * otherwise have this device read what it wrote as the owner's.
   */
  private async openSealed(room: string, epoch: number, value: string): Promise<Bytes | null> {
    const signed = await this.sealedHolds(room, epoch, value)
    if (!signed) return null
    this.raiseFloor(room, epoch)
    try {
      return await unseal(this.account.privateKey, this.account.publicKey, signed.sealed, epochKeyContext(room, epoch))
    } catch {
      // Sealed to the key this account had before it replaced its keys: the owner seals it anew once they confirmed the new one.
      log.info(`${room}: the key of epoch ${epoch} is sealed to a key this account no longer has`)
      return null
    }
  }

  /** A sealed key whose signature holds - its owner's, as pinned -, or null, said why in the log. */
  private async sealedHolds(room: string, epoch: number, value: string): Promise<NonNullable<ReturnType<typeof splitSealed>> | null> {
    const signed = splitSealed(value)
    if (!signed) {
      log.warn(`${room}: the key of epoch ${epoch} carries no signature; not taken`)
      return null
    }
    // Only a room's owner seals its keys. Any contact's signature was taken
    // before: a server could hand this device a key a contact working with it
    // sealed, and have everything written here go out under that key.
    const owner = this.roomOwner(room)
    if (owner !== null && signed.signer !== owner) {
      log.error(`${room}: the key of epoch ${epoch} was sealed by ${signed.signer.slice(0, 8)}, not by the owner ${owner.slice(0, 8)}; not taken`)
      return null
    }
    const signerKey = this.signerPublicKey(signed.signer)
    if (!signerKey) {
      log.warn(`${room}: the key of epoch ${epoch} was sealed by ${signed.signer.slice(0, 8)}, whose signing key this account does not know`)
      return null
    }
    if (!(await verifySealed(signerKey, room, epoch, this.account.accountId, signed))) {
      log.error(`${room}: the signature on the key of epoch ${epoch} does not hold; not taken`)
      return null
    }
    return signed
  }

  /** A sealed epoch key of `room`: the one kept here, or - when that does not open - the server's, which the owner may have sealed anew. */
  private async sealedKeyOf(room: string, epoch: number): Promise<Bytes | null> {
    const kept = this.sealed(room)[String(epoch)]
    const opened = kept ? await this.openSealed(room, epoch, kept) : null
    if (opened) return opened
    const fetched = (await this.fetchSealed(room))[String(epoch)]
    return fetched && fetched !== kept ? this.openSealed(room, epoch, fetched) : null
  }

  /** A key sealed for `recipient`, signed by this account as the one who sealed it - with a writer's certificate for one who may write. */
  private async sealFor(room: string, epoch: number, recipient: Recipient, key: Bytes): Promise<string> {
    const signing = this.account.signing
    const sealed = await seal(recipient.publicKey, key, epochKeyContext(room, epoch))
    const cert = recipient.writer ? await signWriterCert(signing.privateKey, room, epoch, recipient.account, recipient.writer.signingKey) : undefined
    return signSealed(signing.privateKey, this.account.accountId, room, epoch, recipient.account, sealed, cert)
  }

  // --- signed frames --------------------------------------------------------------
  // Every frame is signed by its author inside the encryption. Whoever is not the
  // room's owner adds the owner's certificate that they may write there, which
  // came with their key. A frame is taken only when its author is the owner, or
  // holds such a certificate; and its signature holds.

  private readonly certsAsked = new Set<string>()

  /** The signing key of an account: this one's own, or a contact's as pinned. */
  private signerPublicKey(account: string): Bytes | null {
    return account === this.account.accountId ? this.account.signing.publicKey : this.signerKey(account)
  }

  /** This account's certificate to write in a room in an epoch, from the key it came with; asked for once when missing. */
  private async ownCert(scopeRoom: string, scopeEpoch: number): Promise<WriterCert | null> {
    const signing = this.account.signing
    const find = (): WriterCert | null => {
      const value = this.sealed(scopeRoom)[String(scopeEpoch)]
      const cert = value ? splitSealed(value)?.cert : undefined
      return cert ? { signingKey: signing.publicKey, signature: fromBase64(cert) } : null
    }
    const found = find()
    if (found) return found
    const id = `${scopeRoom}#${scopeEpoch}`
    if (this.certsAsked.has(id)) return null
    this.certsAsked.add(id)
    await this.fetchKeys(scopeRoom)
    return find()
  }

  /** Signs what this device writes in a room; null while it may not - a writer whose certificate has not come. */
  private async packFor(room: string, epoch: number, owner: string, tie: FolderTie | null, authorTs: number, update: Uint8Array): Promise<Bytes | null> {
    const signing = this.account.signing
    let cert: WriterCert | null = null
    if (owner !== this.account.accountId) {
      cert = (tie ? await this.ownCert(folderRoom(tie.folder), tie.epoch) : null) ?? (await this.ownCert(room, epoch))
      if (!cert) {
        log.warn(`${room}: no certificate to write under epoch ${epoch} yet; what was written here waits`)
        return null
      }
    }
    return packSignedFrame(signing.privateKey, room, epoch, this.account.accountId, cert, authorTs, update)
  }

  // --- signed presence -------------------------------------------------------------
  // A caret is shown only for someone this device can tell: this account, a
  // contact by their pinned key, or a writer the owner certified - a reader none
  // of them knows is not drawn. And never under another account's id.

  /** Presence this device sends in a note, signed by its account; a writer adds their certificate. */
  private async presenceFor(room: string, epoch: number, owner: string, tie: FolderTie | null, update: Uint8Array): Promise<Bytes> {
    const me = this.account.accountId
    const cert = owner === me ? null : ((tie ? await this.ownCert(folderRoom(tie.folder), tie.epoch) : null) ?? (await this.ownCert(room, epoch)))
    return packSignedPresence(this.account.signing.privateKey, room, epoch, me, cert, Date.now(), update)
  }

  /** Whose a presence update is, and the name to show; null when no signature this device can check holds. */
  private async checkPresenceOf(room: string, epoch: number, owner: string, tie: FolderTie | null, plaintext: Uint8Array): Promise<CheckedPresence | null> {
    const presence = unpackFrame(plaintext)
    // Old presence sent again shows a caret where nobody is any more.
    if (!presence || Math.abs(Date.now() - presence.authorTs) > PRESENCE_SKEW_MS) return null
    const author = presence.author
    const pinned = this.signerPublicKey(author)
    let key = pinned
    if (!key && presence.cert) {
      const ownerKey = this.signerPublicKey(owner)
      if (!ownerKey) return null
      const certified =
        (tie !== null && (await verifyWriterCert(ownerKey, folderRoom(tie.folder), tie.epoch, author, presence.cert))) ||
        (await verifyWriterCert(ownerKey, room, epoch, author, presence.cert))
      if (certified) key = presence.cert.signingKey
    }
    if (!key || !(await verifyPresence(key, room, epoch, presence))) return null
    if (pinned) return { author, name: this.contactName(author), update: presence.update }
    // A guest who came through a link this account made: marked as one, with the label it gave the link - the only name
    // anyone vouches for (1.1). Anyone else certified shows the name they gave.
    const label = owner === this.account.accountId ? this.linkLabel(author) : null
    if (label !== null) return { author, name: null, mark: label ? `guest (${label})` : 'guest', update: presence.update }
    return { author, name: null, update: presence.update }
  }

  /** What this account calls a contact; null for anyone else. */
  private contactName: (account: string) => string | null = () => null

  /** Where contacts' names come from: the contact list. A caret shows that name, not the one its sender chose. */
  setNames(resolve: (account: string) => string | null): void {
    this.contactName = resolve
  }

  /** The label this account gave a link it made, '' for none; null for anything that is no link of its own. */
  private linkLabel: (linkId: string) => string | null = () => null

  /** Where the labels of this account's links come from: its records of them (`AccountSettings.shareLink`). */
  setLinkLabels(resolve: (linkId: string) => string | null): void {
    this.linkLabel = resolve
  }

  /** A snapshot or starting point this account makes of a room of its own, signed as its owner. */
  packAsOwner(room: string, epoch: number, authorTs: number, update: Uint8Array): Promise<Bytes> {
    return packSignedFrame(this.account.signing.privateKey, room, epoch, this.account.accountId, null, authorTs, update)
  }

  /** This account's word that it typed a link into a shared note, and what the link means in its vault. */
  async claimLink(note: string, anchor: string, ref: string, target: string): Promise<LinkClaim> {
    const account = this.account.accountId
    return { ref, account, target, signature: await signLinkClaim(this.account.signing.privateKey, note, anchor, ref, account, target) }
  }

  /** Whether a link's claim holds: signed by this account or a contact. Anyone else's is nobody's, as a caret of theirs is. */
  async checkLinkClaim(note: string, anchor: string, claim: LinkClaim): Promise<boolean> {
    const key = typeof claim.account === 'string' ? this.signerPublicKey(claim.account) : null
    if (!key || typeof claim.ref !== 'string' || typeof claim.target !== 'string' || typeof claim.signature !== 'string') return false
    return verifyLinkClaim(key, note, anchor, claim.ref, claim.account, claim.target, claim.signature)
  }

  /** This account's certificate, as a room's owner, that `account` may write there with `signingKey` in an epoch. */
  async certFor(room: string, epoch: number, account: string, signingKey: Bytes): Promise<WriterCert> {
    return { signingKey, signature: fromBase64(await signWriterCert(this.account.signing.privateKey, room, epoch, account, signingKey)) }
  }

  /** Whether a frame or snapshot read from a room's log is taken (`RoomCrypto.check`). */
  private async checkFrame(
    room: string,
    epoch: number,
    owner: string,
    tie: FolderTie | null,
    kind: 'frame' | 'snapshot',
    frame: OpenedFrame
  ): Promise<FrameVerdict> {
    const verdict = await frameVerdict(this.signerPublicKey(owner), owner, room, epoch, tie, kind, frame)
    if (verdict === 'ok') {
      // Opened under the epoch's key and signed by someone else who may write there: the epoch is no word of the server's.
      // This account's own signature is none: its devices write under whatever epoch the server names (audit 4, L2).
      if (frame.author !== this.account.accountId) this.prove(room, epoch)
      if (owner === this.account.accountId && frame.author !== owner && !this.toldWritten.has(room)) {
        this.toldWritten.add(room)
        this.othersWroteListener?.(room)
      }
    }
    return verdict
  }

  get username(): string {
    return this.account.username
  }

  get vaultId(): string {
    return this.vault.vaultId
  }

  get accountId(): string {
    return this.account.accountId
  }

  /** This account's signing key, public half. */
  get signingPublicKey(): Bytes {
    return this.account.signing.publicKey
  }

  /** A note's id in this vault: stable on every device, unguessable elsewhere. */
  docId(path: string, generation: number): Promise<string> {
    return deriveDocId(this.vault.key, path, generation)
  }

  /** An attachment's id in this vault, derived like a note's. */
  fileId(path: string, generation: number): Promise<string> {
    return deriveFileId(this.vault.key, path, generation)
  }

  /** The name of the blob holding this content, in this vault's store. */
  blobId(hash: string): Promise<string> {
    this.blobIdKey ??= vaultKeys.blobId(this.vault.key)
    return this.blobIdKey.then((key) => blobIdFor(key, hash))
  }

  /** The key of one blob of this vault. */
  blobKey(blobId: string): Promise<CryptoKey> {
    return this.cached(`blob:${blobId}`, () => vaultKeys.blob(this.vault.key, blobId))
  }

  /**
   * The same key, base64, to put into a shared note's attachment list - the
   * only place a blob key ever leaves the vault, encrypted under the note's key.
   */
  async blobKeyForShare(blobId: string): Promise<string> {
    return toBase64(await vaultKeys.blob(this.vault.key, blobId))
  }

  private cached(id: string, make: () => Promise<Bytes>): Promise<CryptoKey> {
    let key = this.keys.get(id)
    if (!key) {
      key = make().then(aesKey)
      this.keys.set(id, key)
      key.catch(() => this.keys.delete(id))
    }
    return key
  }

  indexCrypto(): RoomCrypto {
    const room = indexRoom(this.vault.vaultId)
    return this.ownRoomCrypto(room, (epoch) => (epoch === 0 ? this.cached(room, () => vaultKeys.index(this.vault.key)) : Promise.resolve(null)))
  }

  settingsCrypto(): RoomCrypto {
    const room = settingsRoom(this.vault.vaultId)
    return this.ownRoomCrypto(room, (epoch) => (epoch === 0 ? this.cached(room, () => vaultKeys.settings(this.vault.key)) : Promise.resolve(null)))
  }

  /** A room only this account ever reads or writes: signed by it, taken only from it. */
  private ownRoomCrypto(room: string, key: RoomCrypto['key']): RoomCrypto {
    const me = this.account.accountId
    return {
      self: me,
      key,
      derived: true,
      pack: (epoch, authorTs, update) => this.packFor(room, epoch, me, null, authorTs, update),
      check: (kind, _seq, epoch, frame) => this.checkFrame(room, epoch, me, null, kind, frame)
    }
  }

  // --- notes ---------------------------------------------------------------------
  // A note's epoch has the note's own key - derived from the owner's vault key,
  // sealed to everyone else - unless the note spent it in a shared folder: then
  // the key derives from that folder epoch's key, which the folder's members
  // hold. One place decides which, for every use of a note's keys.

  /**
   * The raw key of an epoch a note already has. `owned` and `folder` as in
   * `noteCrypto`; null when this account cannot read that epoch.
   */
  async noteKey(docId: string, epoch: number, options: NoteKeyPlace = { owned: true }): Promise<Bytes | null> {
    const tie = await this.tieOf(docId, epoch, options)
    return this.noteKeyUnder(docId, epoch, tie, options.owned)
  }

  /**
   * The raw key of a note's epoch under a known tie - also for an epoch about
   * to begin, which a note in a folder takes from the folder's current epoch.
   */
  async noteKeyUnder(docId: string, epoch: number, tie: FolderTie | null, owned = true): Promise<Bytes | null> {
    if (tie) {
      const folderKey = await this.folderKey(tie.folder, tie.epoch)
      if (folderKey) return folderKeys.doc(folderKey, docId, epoch)
      // Not in that folder, yet given the note on its own: sealed like any other.
    } else if (owned) {
      return vaultKeys.doc(this.vault.key, docId, epoch)
    }
    return this.sealedKeyOf(docRoom(docId), epoch)
  }

  /** The raw key of one epoch of a note this vault owns. */
  async ownDocKey(docId: string, epoch: number): Promise<Bytes> {
    const key = await this.noteKey(docId, epoch, { owned: true })
    if (!key) throw new Error(`no key for epoch ${epoch} of ${docId}`)
    return key
  }

  /**
   * A note's keys, for the socket and everything reading its log. The socket
   * tells it which folder epoch the current epoch belongs to (`learn`) before
   * anything is sent under it, and asks again (`refresh`) when a frame does not
   * open with the key it was given.
   */
  noteCrypto(docId: string, options: NoteKeyOptions): RoomCrypto {
    const room = docRoom(docId)
    const given = options.owner
    const ownerOf = (): string => (typeof given === 'function' ? given() : given) ?? this.account.accountId
    const self = this.account.accountId
    return {
      self,
      // Asked when it matters: the sync names the owner by a function, and a note copied into someone's folder becomes
      // theirs. Fixed at creation, no live note of the sync was ever taken for one whose keys derive here (audit 7, L1).
      get derived(): boolean {
        return options.owned === true && ownerOf() === self
      },
      key: async (epoch) => {
        const tie = await this.tieOf(docId, epoch, options)
        const alone = tie !== null && (this.onItsOwn(docId, tie, options) || (await this.sealedApart(docId, epoch, tie, options, false)) === true)
        const given = alone ? await this.givenKey(docId, epoch) : null
        if (given) return given
        // Not sealed to this account, it can only be read, with the folder's key where this device has that.
        if (alone && !(await this.folderKey(tie.folder, tie.epoch))) return null
        const id = `${room}#${epoch}#${tie ? `${tie.folder}.${tie.epoch}` : 'own'}`
        const raw = this.keys.has(id) ? null : await this.noteKeyUnder(docId, epoch, tie, options.owned)
        // Sealed to it after all, meanwhile.
        const late = alone ? this.keys.get(`${room}#${epoch}#given`) : undefined
        if (late) return late
        const key = raw ? this.cached(id, () => Promise.resolve(raw)) : this.keys.get(id)
        if (alone && key) this.readByFolder.add(`${room}#${epoch}`)
        return key ?? null
      },
      learn: (epoch, tie) => {
        this.learnTie(room, epoch, tie)
        this.learnEpoch(room, epoch)
      },
      refresh: async () => {
        const before = this.keyState(room)
        await this.fetchKeys(room)
        let changed = this.keyState(room) !== before
        for (const folder of new Set(Object.values(this.knownTies(room).ties).map((tie) => tie?.folder))) {
          if (folder) changed = (await this.refreshFolder(folder)) || changed
        }
        if (changed) this.forgetKeys(room)
        return changed
      },
      unanswered: () => this.unanswered,
      pack: async (epoch, authorTs, update, key) => {
        const tie = await this.writtenUnder(docId, epoch, options, key)
        return tie === undefined ? null : this.packFor(room, epoch, ownerOf(), tie, authorTs, update)
      },
      mayEncrypt: async (epoch) => (await this.writtenUnder(docId, epoch, options)) !== undefined,
      packPresence: async (epoch, update, key) => {
        const tie = await this.writtenUnder(docId, epoch, options, key)
        return tie === undefined ? null : this.presenceFor(room, epoch, ownerOf(), tie, update)
      },
      checkPresence: async (epoch, plaintext) => this.checkPresenceOf(room, epoch, ownerOf(), await this.tieOf(docId, epoch, options), plaintext),
      check: async (kind, _seq, epoch, frame) => {
        const tie = await this.tieOf(docId, epoch, options)
        // A note of this account's is read under a folder's key only when this vault's index has it in that folder -
        // for the epoch the room is in and later ones; an earlier epoch's tie is the note's past, which the index no
        // longer tells. Tied by the server's word alone, a folder's writer wrote into a private note (audit 2, M9). Not
        // taken yet, never dropped: a note that just joined a folder is read once the index has it there. Someone
        // else's note may lie in a folder of theirs this account is not in - shared with it on its own.
        if (options.owned && tie && epoch >= this.epochFloor(room) && this.noteFolder && this.noteFolder(docId) !== tie.folder) {
          if (this.toldTie.get(room) !== epoch) {
            this.toldTie.set(room, epoch)
            log.warn(`${room}: the server ties epoch ${epoch} to the folder ${tie.folder}, which this vault does not have it in; not read until it does`)
          }
          return 'unknown'
        }
        const verdict = await this.checkFrame(room, epoch, ownerOf(), tie, kind, frame)
        if (verdict !== 'forged' || !frame.cert) return verdict
        // The certificate may be the folder's, for an epoch this device has not heard was a folder's -
        // a note a writer made in the folder a moment ago: asked once before it is dropped.
        await this.fetchKeys(room)
        const learned = this.knownTies(room).ties[String(epoch)] ?? null
        if (options.owned && learned && epoch >= this.epochFloor(room) && this.noteFolder && this.noteFolder(docId) !== learned.folder) return 'unknown'
        return learned ? this.checkFrame(room, epoch, ownerOf(), learned, kind, frame) : verdict
      }
    }
  }

  ownDocCrypto(docId: string): RoomCrypto {
    return this.noteCrypto(docId, { owned: true, owner: null })
  }

  /** Keys of a note `owner` shared with this account: sealed to it, fetched when an epoch is missing. */
  sharedDocCrypto(docId: string, owner: string): RoomCrypto {
    return this.noteCrypto(docId, { owned: false, owner })
  }

  /**
   * Keys of a share that ended, from what the server kept for this account.
   * Nothing is fetched or stored: the room is no longer this account's to read.
   * A note of a shared folder comes with the folder's keys this account held.
   * What was kept is checked as the live note was, against its owner.
   */
  endedDocCrypto(
    docId: string,
    sealed: Record<string, string>,
    folder: { id: string; keys: Record<string, string>; epochs: Record<string, number> } | undefined,
    owner: string
  ): RoomCrypto {
    const room = docRoom(docId)
    return {
      self: this.account.accountId,
      // Nothing is written into a share that ended.
      pack: async () => null,
      check: (kind, _seq, epoch, frame) => {
        const folderEpoch = folder?.epochs[String(epoch)]
        const tie = folder && folderEpoch !== undefined ? { folder: folder.id, epoch: folderEpoch } : null
        return this.checkFrame(room, epoch, owner, tie, kind, frame)
      },
      key: async (epoch) => {
        const folderEpoch = folder?.epochs[String(epoch)]
        const sealedFolderKey = folderEpoch === undefined ? undefined : folder?.keys[String(folderEpoch)]
        if (folder && folderEpoch !== undefined && sealedFolderKey) {
          const folderKey = await this.openSealed(folderRoom(folder.id), folderEpoch, sealedFolderKey)
          return folderKey ? aesKey(await folderKeys.doc(folderKey, docId, epoch)) : null
        }
        const known = sealed[String(epoch)] ?? this.sealed(room)[String(epoch)]
        if (!known) return null
        const raw = await this.openSealed(room, epoch, known)
        return raw ? aesKey(raw) : null
      }
    }
  }

  // --- shared folders ------------------------------------------------------------

  /** A shared folder's id in this vault, derived like a note's. */
  folderId(path: string, generation: number): Promise<string> {
    return deriveFolderId(this.vault.key, path, generation)
  }

  /**
   * The raw key of a folder epoch: derived for a folder of this vault's,
   * sealed to this account for someone else's. Null when it never got it.
   */
  folderKey(folderId: string, epoch: number): Promise<Bytes | null> {
    const id = `${folderId}#${epoch}`
    let key = this.folderKeyCache.get(id)
    if (!key) {
      key = this.makeFolderKey(folderId, epoch)
      this.folderKeyCache.set(id, key)
      // Not got yet is not never: asked again next time.
      void key.then((found) => {
        if (!found) this.folderKeyCache.delete(id)
      }, () => this.folderKeyCache.delete(id))
    }
    return key
  }

  private async makeFolderKey(folderId: string, epoch: number): Promise<Bytes | null> {
    if (this.ownsFolder(folderId)) return vaultKeys.folder(this.vault.key, folderId, epoch)
    return this.sealedKeyOf(folderRoom(folderId), epoch)
  }

  /** What this device knows of a room's keys: the folder epochs its epochs belong to, and the keys sealed to it. */
  private keyState(room: string): string {
    return JSON.stringify([this.knownTies(room).ties, this.sealed(room)])
  }

  /** Lets go of the keys opened or derived for a room: its owner sealed them anew - after replacing its own. */
  private forgetKeys(room: string): void {
    for (const known of [this.keys, this.apart]) for (const id of Array.from(known.keys())) if (id.startsWith(`${room}#`)) known.delete(id)
  }

  /** A folder's keys asked for again; true when they changed, and what was derived from them is let go of. */
  private async refreshFolder(folderId: string): Promise<boolean> {
    const room = folderRoom(folderId)
    const before = this.keyState(room)
    await this.fetchKeys(room)
    if (this.keyState(room) === before) return false
    for (const id of Array.from(this.folderKeyCache.keys())) if (id.startsWith(`${folderId}#`)) this.folderKeyCache.delete(id)
    this.forgetKeys(room)
    // Every note's key in the folder derives from its keys.
    for (const known of [this.keys, this.apart]) for (const id of Array.from(known.keys())) if (id.includes(`#${folderId}.`)) known.delete(id)
    return true
  }

  /** The folder room's own keys; its frames signed and checked against `owner` (null: this account). */
  folderRoomCrypto(folderId: string, owner: string | null): RoomCrypto {
    const room = folderRoom(folderId)
    const ownerId = owner ?? this.account.accountId
    return {
      self: this.account.accountId,
      derived: owner === null,
      refresh: () => this.refreshFolder(folderId),
      key: async (epoch) => {
        const id = `${room}#${epoch}`
        const existing = this.keys.get(id)
        if (existing) return existing
        const folderKey = await this.folderKey(folderId, epoch)
        return folderKey ? this.cached(id, () => folderKeys.room(folderKey)) : null
      },
      learn: (epoch) => this.learnEpoch(room, epoch),
      unanswered: () => this.unanswered,
      pack: async (epoch, authorTs, update) => (this.epochHolds(room, epoch) ? this.packFor(room, epoch, ownerId, null, authorTs, update) : null),
      mayEncrypt: async (epoch) => this.epochHolds(room, epoch),
      check: (kind, _seq, epoch, frame) => this.checkFrame(room, epoch, ownerId, null, kind, frame)
    }
  }

  /** The key ids of notes and files created in the folder are derived under, in a folder epoch. */
  async folderIdKey(folderId: string, epoch: number): Promise<Bytes | null> {
    const folderKey = await this.folderKey(folderId, epoch)
    return folderKey ? folderKeys.ids(folderKey) : null
  }

  /** A folder epoch's key sealed for someone it is shared with, signed. */
  async sealFolderKeys(folderId: string, epochs: number[], recipient: Recipient): Promise<Record<string, string>> {
    const room = folderRoom(folderId)
    const sealed: Record<string, string> = {}
    for (const epoch of epochs) {
      const key = await this.folderKey(folderId, epoch)
      if (!key) throw new Error(`no key for epoch ${epoch} of the folder`)
      sealed[String(epoch)] = await this.sealFor(room, epoch, recipient, key)
    }
    return sealed
  }

  // --- ties ----------------------------------------------------------------------

  private knownTies(room: string): KnownTies {
    let known = this.tiesByRoom.get(room)
    if (!known) {
      known = { ties: {}, upTo: -1 }
      try {
        const saved = JSON.parse(this.secrets.load(`${TIES_PREFIX}${room}`) ?? 'null') as KnownTies | null
        if (saved && typeof saved.upTo === 'number' && saved.ties) known = saved
      } catch {
        // Asked again when needed.
      }
      this.tiesByRoom.set(room, known)
    }
    return known
  }

  private saveTies(room: string, known: KnownTies): void {
    this.tiesByRoom.set(room, known)
    // A note never in a folder keeps nothing on the device.
    if (Object.values(known.ties).some((tie) => tie !== null)) this.secrets.save(`${TIES_PREFIX}${room}`, JSON.stringify(known))
  }

  /**
   * Takes what the server said about the epoch it is in: a tie that goes
   * backwards is refused (`tiesAscend`) - it would have this device encrypt
   * under a key someone revoked still holds.
   */
  private learnTie(room: string, epoch: number, tie: FolderTie | null): void {
    const known = this.knownTies(room)
    const current = known.ties[String(epoch)]
    if (current === tie || (current && tie && current.folder === tie.folder && current.epoch === tie.epoch)) return
    const ties = { ...known.ties, [String(epoch)]: tie }
    if (!tiesAscend(Object.fromEntries(Object.entries(ties).filter(([, value]) => value !== null)) as Record<string, FolderTie>)) {
      log.error(`${room}: the server tied epoch ${epoch} to an earlier folder epoch; refused`)
      return
    }
    this.saveTies(room, { ties, upTo: known.upTo })
  }

  /** The folder epoch an epoch of a note of this account's belongs to, as known or as the server says; null for its own key. */
  ownNoteTie(docId: string, epoch: number): Promise<FolderTie | null> {
    return this.tieOf(docId, epoch, { owned: true, folder: true })
  }

  /** The shared folder this vault's index has a note in; null for none, or before the index is known. */
  indexFolder(docId: string): string | null {
    return this.noteFolder?.(docId) ?? null
  }

  /** Whether this vault's index has the note in the folder a tie names - or the tie names none. */
  indexHasTie(docId: string, tie: FolderTie | null): boolean {
    return !tie || !this.noteFolder || this.noteFolder(docId) === tie.folder
  }

  /** Which folder epoch a note's epoch belongs to, if any - asked of the server when it matters and is unknown. */
  private async tieOf(docId: string, epoch: number, options: NoteKeyPlace): Promise<FolderTie | null> {
    const room = docRoom(docId)
    const known = this.knownTies(room)
    const tie = known.ties[String(epoch)]
    if (tie !== undefined) return tie
    if (epoch <= known.upTo) return null
    // A note of this vault's never seen in a folder: its own key, and the
    // server is asked only if that does not fit (`refresh`) - not once for
    // every note of the vault.
    if (options.owned && !options.folder) return null
    await this.fetchKeys(room)
    return this.knownTies(room).ties[String(epoch)] ?? null
  }

  /** Requests for keys that failed, so far (`RoomCrypto.unanswered`). */
  private unanswered = 0

  private async fetchKeys(room: string): Promise<KeysResponse | null> {
    try {
      const response = await this.api.keys(room)
      const merged = { ...this.sealed(room), ...response.keys }
      this.sealedByRoom.set(room, merged)
      if (Object.keys(response.keys).length > 0) this.secrets.save(`${SEALED_PREFIX}${room}`, JSON.stringify(merged))
      // The newest epoch sealed to this account, once its signature holds, is one it knew (invariant 33).
      const newest = Math.max(-1, ...Object.keys(response.keys).map((epoch) => Number(epoch)).filter(Number.isSafeInteger))
      if (newest > this.epochFloor(room) && (await this.sealedHolds(room, newest, response.keys[String(newest)]))) this.raiseFloor(room, newest)
      if (!tiesAscend(response.ties ?? {})) {
        log.error(`${room}: the server's folder epochs go backwards; refused`)
        return response
      }
      // The server's word for every epoch up to its current one; a tie
      // announced since, for a later epoch, stays.
      const known = this.knownTies(room)
      const later = Object.entries(known.ties).filter(([epoch]) => Number(epoch) > response.epoch)
      const ties: Record<string, FolderTie | null> = { ...Object.fromEntries(later), ...(response.ties ?? {}) }
      this.saveTies(room, { ties, upTo: Math.max(known.upTo, response.epoch) })
      return response
    } catch (error) {
      this.unanswered += 1
      log.warn(`fetching the keys of ${room} failed`, error)
      return null
    }
  }

  private sealed(room: string): Record<string, string> {
    let known = this.sealedByRoom.get(room)
    if (!known) {
      try {
        known = JSON.parse(this.secrets.load(`${SEALED_PREFIX}${room}`) ?? '{}') as Record<string, string>
      } catch {
        known = {}
      }
      this.sealedByRoom.set(room, known)
    }
    return known
  }

  private async fetchSealed(room: string): Promise<Record<string, string>> {
    await this.fetchKeys(room)
    return this.sealed(room)
  }

  /** Forgets what this device knows about a note it no longer has access to. */
  forgetShared(docId: string): void {
    const room = docRoom(docId)
    this.sealedByRoom.delete(room)
    this.secrets.save(`${SEALED_PREFIX}${room}`, null)
    this.tiesByRoom.delete(room)
    this.secrets.save(`${TIES_PREFIX}${room}`, null)
    this.floors.delete(room)
    this.secrets.save(`${FLOOR_PREFIX}${room}`, null)
    this.forgetKeys(room)
  }

  /**
   * Epoch keys of an owned note, sealed for someone it is shared with. `next`:
   * an epoch about to begin, with the folder epoch it will belong to - the
   * server does not know it yet.
   */
  async sealEpochKeys(
    docId: string,
    epochs: number[],
    recipient: Recipient,
    next?: { epoch: number; tie: FolderTie | null }
  ): Promise<Record<string, string>> {
    const room = docRoom(docId)
    const sealed: Record<string, string> = {}
    for (const epoch of epochs) {
      const key =
        next && epoch === next.epoch
          ? await this.noteKeyUnder(docId, epoch, next.tie)
          : await this.noteKey(docId, epoch, { owned: true, folder: true })
      if (!key) throw new Error(`no key for epoch ${epoch} of ${docId}`)
      sealed[String(epoch)] = await this.sealFor(room, epoch, recipient, key)
    }
    return sealed
  }

  /**
   * A note's or folder's title sealed for someone it is shared with, signed by
   * this account as the sharer. Anyone can seal to a public key: unsigned, the
   * server chose the name a share landed under (0.9.9).
   */
  async sealTitle(id: string, title: string, recipient: Recipient): Promise<string> {
    const sealed = await seal(recipient.publicKey, utf8(title), titleContext(id))
    return signSealed(this.account.signing.privateKey, this.account.accountId, titleContext(id), 0, recipient.account, sealed)
  }

  /** The title `owner` sealed for this account; empty when it is not theirs or does not open - the share then lands under a plain name. */
  async openTitle(id: string, value: string, owner: string): Promise<string> {
    const signed = splitSealed(value)
    const ownerKey = this.signerPublicKey(owner)
    if (!signed || signed.signer !== owner || !ownerKey || !(await verifySealed(ownerKey, titleContext(id), 0, this.account.accountId, signed))) {
      log.warn(`the title of ${id} is not signed by its owner ${owner.slice(0, 8)}; a plain name is used`)
      return ''
    }
    try {
      return fromUtf8(await unseal(this.account.privateKey, this.account.publicKey, signed.sealed, titleContext(id)))
    } catch {
      return ''
    }
  }

  static publicKey(encoded: string): Bytes {
    return fromBase64(encoded)
  }
}
