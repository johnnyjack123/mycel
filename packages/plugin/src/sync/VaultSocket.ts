import * as Y from 'yjs'
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates
} from 'y-protocols/awareness'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import { CLOSE_LINK_ENDED, CLOSE_SIGNED_OUT, CLOSE_VAULT_DELETED, MUX, awarenessAad, frameAad, snapshotAad, socketProtocols, type FolderTie, type Notice, type NotifyKind } from '@mycel/shared'
import { bytes, concat, decrypt, encrypt, sha256, toHex, unpackFrame, utf8, type Bytes, type FrameVerdict, type OpenedFrame } from '@mycel/shared/crypto'
import type { HistoryEntry } from './History.js'
import { log } from '../log.js'

// One WebSocket carries every document of the vault, end-to-end encrypted.
// The server keeps an ordered log per room and cannot read it, so there is no
// state-vector exchange any more: a client asks for everything after the last
// frame it has, and sends what it changed until the server has acknowledged it.

const RECONNECT_BASE_MS = 1_000
const RECONNECT_MAX_MS = 30_000
// Keystrokes arriving this close together travel as one frame.
const SEND_DELAY_MS = 40
// Notes named per `watch` message.
const WATCH_BATCH = 1_000
// A room with a frame there was no key for is caught up again this much later, times the tries.
const STALL_RETRY_MS = 2_000
const STALL_TRIES = 3
// A change this device may not sign yet is offered again this much later.
const UNSIGNED_RETRY_MS = 5_000
// A change the server had no room for is offered again this much later.
const FULL_RETRY_MS = 60_000

/** Keys of one room, by epoch. Null: this device may not read that epoch. */
export interface RoomCrypto {
  /** The account this device writes as: its own frames keep the time they carry (`changeTime`). */
  self?: string
  key(epoch: number): Promise<CryptoKey | null>
  /**
   * Every key of this room derives from this account's own: a frame its key does not open is damaged, or nobody's,
   * never one whose key is still to come. Absent: a key may come later.
   */
  derived?: boolean
  /**
   * What the server said the epoch it is in belongs to: a shared folder's
   * epoch, whose key the note's derives from, or none. Told before anything
   * is sent under that epoch.
   */
  learn?(epoch: number, tie: FolderTie | null): void
  /** A frame did not open with the key given: ask what the epochs belong to. True when that changed something. */
  refresh?(): Promise<boolean>
  /** How many requests for keys got no answer so far: a key not had meanwhile may still be this account's. */
  unanswered?(): number
  /**
   * The plaintext of what this device sends, signed by its account. Null
   * while it may not sign yet - a writer whose certificate has not come: the
   * change waits rather than go out unsigned. `key`: what it is encrypted with
   * next, had from `key` before; null too when that is no longer the one to write with.
   */
  pack(epoch: number, authorTs: number, update: Uint8Array, key?: CryptoKey): Promise<Bytes | null>
  /**
   * Whether this device may encrypt anything under the epoch's key - false
   * while the server ties it to a folder this vault does not have the note in.
   * Absent: always.
   */
  mayEncrypt?(epoch: number): Promise<boolean>
  /**
   * Whether a frame or snapshot read from the log is taken: its author may
   * write here and signed it. `unknown`: a key this device does not have yet -
   * the room is caught up again later. `forged`: dropped.
   */
  check(kind: 'frame' | 'snapshot', seq: number, epoch: number, frame: OpenedFrame): Promise<FrameVerdict>
  /** Presence this device sends, signed by its account; null: not sent. Absent: sent as it is. */
  packPresence?(epoch: number, update: Uint8Array, key?: CryptoKey): Promise<Bytes | null>
  /**
   * Presence read: whose it is, when its signature holds and this device can
   * tell - its own account, a contact, a writer the owner certified -, and the
   * name to show for them; null drops it. Absent: taken as it is.
   */
  checkPresence?(epoch: number, plaintext: Uint8Array): Promise<CheckedPresence | null>
}

export interface CheckedPresence {
  author: string
  /** What this account calls them; null: the name they gave. */
  name: string | null
  /**
   * What this device knows them as besides, shown after the name: `guest` for someone who came through a link (1.1), with
   * the owner's label of it on the owner's devices; `owner` on a guest's page. Absent: a guest's own word that they
   * are one (`user.guest`), which proves nothing but is shown all the same.
   */
  mark?: string
  update: Uint8Array
}

/** How much of a name someone typed is shown before a mark (`CheckedPresence.mark`) is added. */
const MARKED_NAME_MAX = 40

/** The rule itself is `frameVerdict` in `shared/crypto`, the backup server's too. */
export type { FrameVerdict }

/** How long after its author's time a frame of someone else's may reach the server and still keep that time. */
export const AUTHOR_LAG_MS = 60 * 60 * 1000

/**
 * When a change counts as made, for the history and the Time Machine. The
 * author's clock, signed inside the frame - the server's could be faked, and
 * re-uploaded history would scramble it. But someone else's clock only down to
 * an hour before the server took the frame: a writer could otherwise date a
 * change back as far as they liked, into every moment a rollback went back
 * to. Later is the server's to make anyway - it can hold a frame back. This
 * account's own devices are taken at their word: one offline for a week sends
 * a week of changes at once, and history uploaded again carries its old times.
 */
export function changeTime(frame: Pick<OpenedFrame, 'author' | 'authorTs'>, serverTs: number, self: string | undefined): number {
  if (self !== undefined && frame.author === self) return frame.authorTs
  return Math.max(frame.authorTs, serverTs - AUTHOR_LAG_MS)
}

/** Where a room's position in the log and its unacknowledged changes are kept. */
export interface RoomCursor {
  /** The last frame applied. */
  lastSeq: number
  /**
   * Fingerprint of what the server sent as `lastSeq`. Seq numbers alone do
   * not tell one log from another: a server restored from a backup numbers
   * its new frames from where the backup ended, so a device that was away
   * would take them for frames it has and skip them.
   */
  lastHash: string | null
  /**
   * Fingerprint of what that frame says - author, time, change. Compared
   * only when its bytes differ: replacing an account's keys writes every
   * frame anew, and the log is still the one this device knew.
   */
  lastContent: string | null
  /** The epoch `lastHash` was made under, where it is a snapshot's; absent for one kept before 1.1.24. */
  snapshotEpoch?: number
  /**
   * The server's log turned out not to be the one this device knew. Nothing
   * is sent until the user decided whose state is right - or a restored
   * server would be overwritten, or a lost one filled with half a state.
   */
  held: boolean
  /** When this room was last caught up with a log it recognised. */
  syncedAt: number
  /** The epoch new frames are encrypted under. */
  epoch: number
  /**
   * The highest epoch of a frame applied, or sent and acknowledged: no later frame of an honest log is below it
   * (audit 2, M10). Never a snapshot's: it is sealed under the epoch of its making, and the frames after it may
   * be older (audit 3, H1). Absent: 0.
   */
  lastEpoch?: number
  /**
   * Where this device stood in a log it reads again from its start (audit 3's H1, read again once): that frame is
   * compared as `lastSeq`'s would be, until the room caught up. Dropped with the place, a server restored while the
   * device was away was taken unasked at the first start of 0.9.35 (audit 4, L1).
   */
  recheck?: LogPlace | null
  /** The payload waiting for its acknowledgement. */
  sending: Uint8Array | null
  /** Whether changes made since that payload was sent wait in the outbox. */
  readonly hasOutbox: boolean
  /**
   * A change made here, into the outbox - and stored at once: the document is,
   * and an outbox saved later than it could lose that edit to a crash in
   * between - stored locally, never sent (invariant 15).
   */
  enqueue(update: Uint8Array): void
  /** Everything the outbox holds, as one payload, taken out of it; null when it holds nothing. */
  takeOutbox(): Uint8Array | null
  dropOutbox(): void
  /** Called after every change; debounce inside. `urgent` stores at once. */
  persist(urgent?: boolean): void
}

/** A frame of a log as this device saw it: its seq and both fingerprints (`RoomCursor.lastHash`, `lastContent`). */
export interface LogPlace {
  seq: number
  hash: string
  content: string | null
  /** As `RoomCursor.snapshotEpoch`. */
  snapshotEpoch?: number
}

/** Where this device left a note's log: its last frame's seq and fingerprint. */
interface WatchedPlace {
  seq: number
  hash: string | null
}

export function memoryCursor(): RoomCursor {
  let outbox: Uint8Array[] = []
  return {
    lastSeq: 0,
    lastHash: null,
    lastContent: null,
    held: false,
    syncedAt: 0,
    epoch: 0,
    lastEpoch: 0,
    sending: null,
    get hasOutbox() {
      return outbox.length > 0
    },
    enqueue: (update) => {
      outbox.push(update)
    },
    takeOutbox: () => {
      if (outbox.length === 0) return null
      const merged = Y.mergeUpdates(outbox)
      outbox = []
      return merged
    },
    dropOutbox: () => {
      outbox = []
    },
    persist: () => undefined
  }
}

export interface RoomOptions {
  crypto: RoomCrypto
  cursor: RoomCursor
  awareness?: Awareness | null
  /** The server refuses changes; they stay out of the outbox. */
  readOnly?: boolean
  /** Every change seen, received or acknowledged, for the device's own history. */
  history?: ((entry: HistoryEntry) => void) | null
  /** Whether a room the server does not have is created. Only for rooms this account owns. */
  create?: boolean
  /** A missing note is created in this shared folder, owned by the folder's owner. */
  folder?: string | null
}

export interface SocketHandlers {
  notify?(kind: NotifyKind, payload: Notice): void
  /** Access to a room was taken away - also answered to a later subscribe. */
  revoked?(room: string): void
  denied?(room: string, reason: string): void
  /**
   * The server's log of a room is not the one this device knew - it lost
   * data or was rolled back. The room is caught up with what the server has,
   * merged into the local state, and held until `keepLocal` or a reset.
   */
  diverged?(room: string): void
  /**
   * The server closed the socket because its token no longer holds. The
   * socket waits until `reconnect` - the token may simply be one this device
   * replaced a moment ago, or the device was signed out.
   */
  signedOut?(): void
  /** The vault was deleted on the server (0.9.24): the socket stays closed, retrying is no use. */
  vaultDeleted?(): void
  /** A link's socket: the link was revoked or ran out (1.1). The socket stays closed. */
  linkEnded?(): void
  /** A push was refused because the vault is locked - this device may not have heard of the lock yet. */
  locked?(): void
  /** A push or a new room was refused: the room's owner has used up what the server lets them store. */
  full?(room: string): void
}

/** `unreadable`: the frame to compare came, but no key opened it - the log is neither confirmed nor refuted. */
type Verification = 'none' | 'pending' | 'match' | 'mismatch' | 'unreadable'

async function fingerprint(data: Uint8Array): Promise<string> {
  return toHex(await sha256(bytes(data))).slice(0, 32)
}

/**
 * What a frame says - its author, its time and its change -, by which the
 * cursor knows it again: not its ciphertext, which replacing an account's keys
 * writes anew. Only a key holder can make it, so a server cannot fake it.
 */
function frameContent(frame: OpenedFrame): Uint8Array {
  return concat(utf8(`${frame.author}|${frame.authorTs}|`), frame.update)
}

/** The folder epoch a `caughtUp` or `rekey` says the room's epoch belongs to; none: the note's own. */
function readTie(decoder: decoding.Decoder): FolderTie | null {
  if (!decoding.hasContent(decoder)) return null
  const folder = decoding.readVarString(decoder)
  return { folder, epoch: decoding.readVarUint(decoder) }
}

interface Registration {
  room: string
  doc: Y.Doc
  options: RoomOptions
  synced: boolean
  markSynced: () => void
  whenSynced: Promise<void>
  /** Incoming messages of this room, applied strictly in order. */
  chain: Promise<void>
  inflight: number | null
  /** What is in flight: its author time, payload, fingerprint and epoch, for the ack. */
  inflightFrame: { authorTs: number; payload: Uint8Array; hash: string; content: string; epoch: number } | null
  /** Old changes sent again after the server lost them, each as its own frame. */
  replay: HistoryEntry[]
  /** The author time of a replayed change being sent, so its history keeps its time. */
  sendingTs: number | null
  /** How many payloads of this device the server took since the room was registered. */
  acknowledged: number
  /** Whether the frame the cursor ends at came back unchanged in this catch-up. */
  verify: { seq: number; hash: string | null; content: string | null; snapshotEpoch?: number; state: Verification }
  sendTimer: number | null
  /**
   * A push being signed and encrypted. One at a time: a second one, started
   * while the first awaited its keys, sent a payload acknowledged meanwhile
   * again, took the slot of the change after it - and its acknowledgement
   * cleared that change, never sent (found by the benchmark, 0.9.11).
   */
  preparing: boolean
  /** How many were present when last logged; presence is logged when that changes. */
  present: number
  /** Presence client id -> the account whose signature first named it; nobody else speaks for it. */
  presenceAuthors: Map<number, string>
  dead: boolean
  /** Waiting to catch up again after a frame there was no key for (`stall`): until when nothing more is applied. */
  stallTimer: number | null
  stalls: number
  /**
   * The place in the log of a frame put off (`stall`), until it came again. The place this device stands at does not move
   * past it before, whatever does come: a later frame, or this device's own change acknowledged (audit 18, M1).
   */
  putOff: number | null
  onDocUpdate: (update: Uint8Array, origin: unknown) => void
  onAwarenessUpdate: (changes: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => void
}

export type SocketStatus = 'connecting' | 'connected' | 'disconnected'

/**
 * When a connection counts as gone (0.9.41, the user: within ten seconds): nothing heard for `idleMs` asks the server
 * (`MUX.ping`), and no answer within `answerMs` ends the connection. A network gone without a word - the Wi-Fi away,
 * the router's line down - left the socket open for minutes, the device saying "synced" meanwhile.
 */
export interface Liveness {
  idleMs: number
  answerMs: number
}

export const DESKTOP_LIVENESS: Liveness = { idleMs: 5_000, answerMs: 5_000 }
/** A phone asks a third as often: every message keeps its radio awake (the user, 2026-12-04: 15 s). */
export const PHONE_LIVENESS: Liveness = { idleMs: 15_000, answerMs: 10_000 }
/** A connection not open after this long is given up and tried again: one begun while offline waits for good. */
const CONNECT_TIMEOUT_MS = 10_000
/** A connection lost for want of an answer waits twice as long on the next one, up to this many times as long. */
const MAX_PATIENCE = 16
/** Up this long, a connection has shown its answers come: the patience starts afresh. */
const PATIENCE_RESET_MS = 60_000

const never = new Promise<void>(() => undefined)

export class VaultSocket {
  private ws: WebSocket | null = null
  private readonly registrations = new Map<string, Registration>()
  private readonly statusListeners = new Set<(status: SocketStatus) => void>()
  private retries = 0
  private reconnectTimer: number | null = null
  private closed = false
  private nextRef = 1
  /** Requests for a room's keys that failed outright (`unanswered`). */
  private keysFailed = 0
  private applying: number | null = null
  /** The vault is locked for this device (`docs/TIMEMACHINE.md`): what it writes waits. */
  private locked = false
  /** The id of the rollback's lock this device holds, named to the server on every connection. */
  private lockId: string | null = null
  /** Notes this device knows up to a place and does not hold open (`MUX.watch`), named again on every connection. */
  private readonly watched = new Map<string, WatchedPlace>()
  /** Watched since the last message: sent together, a start lets go of hundreds of notes at once. */
  private readonly toWatch = new Map<string, WatchedPlace>()
  private readonly toUnwatch = new Set<string>()
  private watchTimer: number | null = null
  private readonly changedListeners = new Set<(room: string, headSeq: number) => void>()
  /** Closed by the server on purpose - signed out, the vault deleted: only `reconnect` opens it again, never the network coming back. */
  private parked = false
  /** When the open connection last brought anything, and when it was asked whether it is still there (`MUX.ping`). */
  private heardAt = 0
  private askedAt: number | null = null
  private sentBefore = 0
  private tickAt = 0
  private livenessTimer: number | null = null
  private connectTimer: number | null = null
  private openedSocket: WebSocket | null = null
  private pingUnknown = false
  /**
   * How many times as long as `answerMs` an answer may take: doubled after each connection lost for want of one. An
   * answer waits behind whatever the server sends before it, and on a slow line a large snapshot took longer than the
   * wait - the connection was given up, the snapshot sent again, and given up again, for good.
   */
  private patience = 1
  /**
   * Counts the connections that ended. What a connection delivered is applied in each room's chain, one by one; whatever
   * of it still waits there when the connection ends is dropped - the next one asks for it again from where the room
   * stands. Applied, the last connection's `caughtUp` was taken for the next one's answer, and the room held as another
   * log, its person asked whether the server lost data (audit 8, M3).
   */
  private connection = 0
  /** Every `MUX.ping` of this connection without its answer yet, in the order sent - which is the order of the answers. */
  private trips: { at: number; done: (answered: boolean) => void }[] = []
  /** When the last ping that was answered was sent: until then, at least, the server was there. */
  private provenAt = 0
  private readonly network: { online: () => void; offline: () => void } | null

  constructor(
    private readonly serverUrl: string,
    private readonly vaultId: string,
    private readonly token: () => string,
    private readonly handlers: SocketHandlers = {},
    private readonly liveness: Liveness | null = DESKTOP_LIVENESS,
    /** `link`: a link's guest in a browser (1.1), whose socket is `/link/<linkId>` - `vaultId` names the link. */
    private readonly route: 'vault' | 'link' = 'vault'
  ) {
    // What the system says of its network is quicker still, when it knows: a cable pulled, the Wi-Fi off.
    const target = typeof window !== 'undefined' && typeof window.addEventListener === 'function' ? window : null
    this.network = target
      ? {
          online: () => this.networkBack(),
          offline: () => {
            if (this.ws) this.lose(this.ws, 'the device went offline')
          }
        }
      : null
    if (target && this.network) {
      target.addEventListener('online', this.network.online)
      target.addEventListener('offline', this.network.offline)
    }
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN
  }

  onStatus(listener: (status: SocketStatus) => void): () => void {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }

  private emit(status: SocketStatus): void {
    for (const listener of this.statusListeners) listener(status)
  }

  /** The token goes as a subprotocol (`socketProtocols`), never into the URL a proxy logs. */
  private url(): string {
    const base = this.serverUrl.replace(/\/+$/, '')
    return `${base}/${this.route}/${encodeURIComponent(this.vaultId)}`
  }

  connect(): void {
    if (this.closed || this.ws) return
    this.emit('connecting')
    let socket: WebSocket
    try {
      socket = new WebSocket(this.url(), socketProtocols(this.token()))
    } catch (error) {
      log.error('opening the vault socket failed', error)
      this.scheduleReconnect()
      return
    }
    socket.binaryType = 'arraybuffer'
    this.ws = socket
    this.connectTimer = window.setTimeout(() => {
      this.connectTimer = null
      if (socket.readyState === WebSocket.CONNECTING) this.lose(socket, `no connection after ${CONNECT_TIMEOUT_MS / 1000} s`)
    }, CONNECT_TIMEOUT_MS)

    socket.onopen = () => {
      if (this.ws !== socket) return
      this.retries = 0
      this.openedSocket = socket
      log.info(`connected to ${this.serverUrl}, ${this.registrations.size} room(s)`)
      this.watchLiveness(socket)
      this.emit('connected')
      // Before anything is pushed: the server handles a connection's messages in order.
      if (this.lockId) this.sendHoldLock(this.lockId)
      for (const registration of this.registrations.values()) {
        registration.putOff = null
        this.catchUpAgain(registration)
      }
      // What changed in the notes let go while the connection was down is announced now.
      this.toUnwatch.clear()
      this.toWatch.clear()
      this.sendWatch(Array.from(this.watched))
    }
    socket.onmessage = (event: MessageEvent) => {
      if (this.ws !== socket) return
      this.heardAt = Date.now()
      this.askedAt = null
      this.receive(new Uint8Array(event.data as ArrayBuffer))
    }
    socket.onclose = (event: CloseEvent) => this.closedWith(socket, event.code, event.reason)
    socket.onerror = () => {
      // `onclose` always follows, which is where the reconnect lives.
      socket.close()
    }
  }

  private closedWith(socket: WebSocket, code: number, reason: string): void {
    // A connection given up on (`lose`) is no longer this one's to report.
    if (this.ws !== socket) return
    this.connection += 1
    this.stopLiveness()
    // Not even opened: the network is down, not slow - the next connection is judged as quickly as ever.
    if (this.openedSocket !== socket) this.patience = 1
    const signedOut = code === CLOSE_SIGNED_OUT && this.handlers.signedOut !== undefined
    const deleted = code === CLOSE_VAULT_DELETED
    const linkEnded = code === CLOSE_LINK_ENDED
    if (!this.closed) {
      log.info(`disconnected (${code}${reason ? ` ${reason}` : ''})${signedOut || deleted || linkEnded ? '' : `, retry ${this.retries + 1}`}`)
    }
    this.ws = null
    this.parked = signedOut || deleted || linkEnded
    for (const registration of this.registrations.values()) this.resetSync(registration)
    this.endTrips()
    this.emit('disconnected')
    // Retrying with the same token would only be closed again.
    if (signedOut && !this.closed) this.handlers.signedOut?.()
    else if (deleted) {
      if (!this.closed) {
        log.warn('the vault was deleted on the server: nothing syncs any more')
        this.handlers.vaultDeleted?.()
      }
    } else if (linkEnded) {
      if (!this.closed) this.handlers.linkEnded?.()
    } else this.scheduleReconnect()
  }

  /**
   * Gives a connection up without waiting for it to close: a network gone quietly closes nothing for minutes. What
   * was in flight is sent again on the next one, as after any close.
   */
  private lose(socket: WebSocket, why: string): void {
    if (this.ws !== socket) return
    socket.onopen = null
    socket.onmessage = null
    socket.onclose = null
    socket.onerror = null
    try {
      socket.close()
    } catch {
      // Closing a socket that never opened may throw; it is let go of either way.
    }
    this.closedWith(socket, 1006, why)
  }

  private watchLiveness(socket: WebSocket): void {
    if (this.connectTimer !== null) window.clearTimeout(this.connectTimer)
    this.connectTimer = null
    const live = this.liveness
    if (!live) return
    const openedAt = Date.now()
    this.heardAt = openedAt
    this.askedAt = null
    this.sentBefore = 0
    this.tickAt = openedAt
    const step = Math.max(100, Math.min(1_000, Math.floor(Math.min(live.idleMs, live.answerMs) / 4)))
    this.livenessTimer = window.setInterval(() => {
      if (this.ws !== socket || socket.readyState !== WebSocket.OPEN) return
      const now = Date.now()
      // Timers held back - the machine asleep, the app in the background, the thread busy: nothing is judged on time
      // that passed unseen, since what arrived meanwhile may still wait to be read. Asked afresh instead.
      const unseen = now - this.tickAt > step * 4
      this.tickAt = now
      if (unseen) {
        this.askedAt = null
        this.heardAt = now - live.idleMs
      }
      if (now - openedAt >= PATIENCE_RESET_MS) this.patience = 1
      // Something long on its way out: as long as it moves, the connection is there - an answer queues behind it.
      const sending = socket.bufferedAmount
      if (sending > 0 && sending < this.sentBefore) {
        this.heardAt = now
        this.askedAt = null
      }
      this.sentBefore = sending
      if (this.askedAt !== null) {
        if (now - this.askedAt >= live.answerMs * this.patience) {
          this.patience = Math.min(this.patience * 2, MAX_PATIENCE)
          this.lose(socket, `no answer from the server within ${Math.round((now - this.askedAt) / 1000)} s`)
        }
        return
      }
      if (now - this.heardAt >= live.idleMs) {
        this.askedAt = now
        this.ping(() => undefined)
      }
    }, step)
  }

  private ping(done: (answered: boolean) => void): void {
    this.trips.push({ at: Date.now(), done })
    this.send((encoder) => {
      encoding.writeVarUint(encoder, MUX.ping)
      encoding.writeVarString(encoder, '')
    })
  }

  private pingAnswered(): void {
    const trip = this.trips.shift()
    if (!trip) return
    this.provenAt = trip.at
    trip.done(true)
  }

  private endTrips(): void {
    this.provenAt = 0
    for (const trip of this.trips.splice(0)) trip.done(false)
  }

  /**
   * Whether this device holds all the server has of a room, asked of the server now - or `withinMs` ago at the longest.
   * A connection over a network gone quietly looks open and the room caught up for as long as `Liveness` takes to notice;
   * false only once it did then. The server sends in order: what it had of the room before it answered is here.
   */
  async confirm(room: string, withinMs = 0): Promise<boolean> {
    if (!this.connected || !this.isSynced(room)) return false
    const recent = withinMs > 0 && Date.now() - this.provenAt <= withinMs
    if (!recent && !(await new Promise<boolean>((resolve) => this.ping(resolve)))) return false
    await this.registrations.get(room)?.chain
    return this.connected && this.isSynced(room)
  }

  private stopLiveness(): void {
    if (this.livenessTimer !== null) window.clearInterval(this.livenessTimer)
    this.livenessTimer = null
    if (this.connectTimer !== null) window.clearTimeout(this.connectTimer)
    this.connectTimer = null
  }

  /**
   * The system says its network is back: connected again at once rather than after the backoff, which reached half a
   * minute. A connection that still looks open is asked at once - the network it ran over may be another one now.
   */
  private networkBack(): void {
    if (this.closed || this.parked) return
    if (this.ws) {
      if (this.ws.readyState === WebSocket.OPEN && this.askedAt === null) this.heardAt = 0
      return
    }
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    this.retries = 0
    this.connect()
  }

  /**
   * Everything after a reconnect is waited for again: an old, resolved
   * promise would report a state as known that the server has not confirmed
   * since. What was in flight is sent again once caught up.
   */
  private resetSync(registration: Registration): void {
    registration.inflight = null
    if (registration.sendTimer !== null) window.clearTimeout(registration.sendTimer)
    registration.sendTimer = null
    if (!registration.synced) return
    registration.synced = false
    registration.whenSynced = new Promise<void>((resolve) => {
      registration.markSynced = resolve
    })
  }

  /**
   * Connects again after `signedOut`. With a token known to hold, at once: the
   * close was no failure to back off from, and waiting the backoff left the
   * device offline for a second after its own password change. Otherwise -
   * the server could not be asked - after the backoff, as any retry.
   */
  reconnect(tokenHolds = true): void {
    this.parked = false
    if (!tokenHolds) {
      this.scheduleReconnect()
      return
    }
    if (this.closed || this.ws) return
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    this.retries = 0
    this.connect()
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer !== null) return
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** this.retries, RECONNECT_MAX_MS)
    this.retries += 1
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null
      this.connect()
    }, delay)
  }

  /**
   * Whether the vault is locked for this device: nothing is sent while it is,
   * and everything kept goes out once it ends. The server refuses it anyway.
   */
  setLocked(locked: boolean): void {
    if (locked === this.locked) return
    this.locked = locked
    log.info(locked ? 'the vault is locked: what is written here waits' : 'the vault is unlocked: sending what waited')
    if (!locked) for (const registration of this.registrations.values()) this.scheduleSend(registration)
  }

  get isLocked(): boolean {
    return this.locked
  }

  /** This device holds the rollback's lock and writes under it; null when it let go. */
  holdLock(id: string | null): void {
    this.lockId = id
    if (id) this.sendHoldLock(id)
  }

  private sendHoldLock(id: string): void {
    this.send((encoder) => {
      encoding.writeVarUint(encoder, MUX.holdLock)
      encoding.writeVarString(encoder, '')
      encoding.writeVarString(encoder, id)
    })
  }

  private send(write: (encoder: encoding.Encoder) => void): void {
    if (!this.connected) return
    const encoder = encoding.createEncoder()
    write(encoder)
    try {
      this.ws?.send(encoding.toUint8Array(encoder))
    } catch (error) {
      log.error('sending on the vault socket failed', error)
    }
  }

  /** Asks for the room from where this device stands, at once: a frame put off comes again with the rest. */
  private catchUpAgain(registration: Registration): void {
    if (registration.stallTimer !== null) window.clearTimeout(registration.stallTimer)
    registration.stallTimer = null
    registration.stalls = 0
    this.subscribe(registration)
  }

  /**
   * Asks for one frame more than needed: the one the cursor ends at. It has
   * to come back exactly as this device saw it, or the server's log is not
   * the one the cursor points into.
   */
  private subscribe(registration: Registration): void {
    const cursor = registration.options.cursor
    const lastSeq = cursor.lastSeq
    const recheck = cursor.recheck && lastSeq < cursor.recheck.seq ? cursor.recheck : null
    registration.verify = recheck
      ? { seq: recheck.seq, hash: recheck.hash, content: recheck.content, snapshotEpoch: recheck.snapshotEpoch, state: 'pending' }
      : lastSeq > 0 && cursor.lastHash
        ? { seq: lastSeq, hash: cursor.lastHash, content: cursor.lastContent, snapshotEpoch: cursor.snapshotEpoch, state: 'pending' }
        : { seq: 0, hash: null, content: null, state: 'none' }
    this.send((encoder) => {
      encoding.writeVarUint(encoder, MUX.subscribe)
      encoding.writeVarString(encoder, registration.room)
      encoding.writeVarUint(encoder, registration.verify.state === 'pending' && !recheck ? lastSeq - 1 : lastSeq)
      encoding.writeVarUint(encoder, registration.options.create === false ? 0 : 1)
      const folder = registration.options.folder
      if (folder && registration.options.create !== false) encoding.writeVarString(encoder, folder)
    })
  }

  /** Whether the frame the cursor ends at came back with the same bytes; null when they differ and only what it says can tell. */
  private sameBytes(registration: Registration, seq: number, hash: string): boolean | null {
    const verify = registration.verify
    if (verify.state !== 'pending' || seq !== verify.seq) return null
    if (hash === verify.hash) {
      verify.state = 'match'
      return true
    }
    // Without what the frame said, the bytes are all there is to go by.
    if (verify.content === null) verify.state = 'mismatch'
    return false
  }

  /**
   * The frame this device stood on came back in bytes the key of its epoch does not open, in a room whose keys derive
   * from this account's own: damaged on the server's disk, or written there by nobody - not the log this device knew.
   * Taken for a key still to come, the room waited for it for good, and with the index nothing synced (audit 6, L3).
   */
  private async damaged(registration: Registration, epoch: number): Promise<boolean> {
    return registration.options.crypto.derived === true && (await registration.options.crypto.key(epoch).catch(() => null)) !== null
  }

  private otherLog(registration: Registration, seq: number): boolean {
    return registration.verify.state === 'mismatch' && seq >= registration.verify.seq
  }

  /** Other bytes, same content: written anew under replaced keys, still the log this device knew. */
  private sameContent(registration: Registration, seq: number, content: string | null): void {
    const verify = registration.verify
    if (verify.state !== 'pending' || seq !== verify.seq) return
    if (content === null) verify.state = 'unreadable'
    else verify.state = content === verify.content ? 'match' : 'mismatch'
  }

  // --- incoming ------------------------------------------------------------------

  /** A message of the current connection, applied in its room's order - and dropped if that connection ended meanwhile. */
  private enqueue(registration: Registration, task: () => Promise<void>): void {
    const connection = this.connection
    registration.chain = registration.chain.then(() => (connection === this.connection ? task() : undefined)).catch((error) => {
      log.error(`handling a message for ${registration.room} failed`, error)
    })
  }

  private receive(message: Uint8Array): void {
    if (message.length === 0) return
    const decoder = decoding.createDecoder(message)
    const type = decoding.readVarUint(decoder)

    if (type === MUX.notify) {
      const kind = decoding.readVarString(decoder) as NotifyKind
      try {
        this.handlers.notify?.(kind, JSON.parse(decoding.readVarString(decoder)) as Notice)
      } catch (error) {
        log.error('a notification could not be read', error)
      }
      return
    }
    if (type === MUX.error) {
      const error = decoding.readVarString(decoder)
      // A server before 0.9.41 answers `ping` so - an answer all the same.
      if (error === `unknown message type ${MUX.ping}`) {
        if (!this.pingUnknown) log.info('the server answers pings as unknown: a version before 0.9.41')
        this.pingUnknown = true
        this.pingAnswered()
        return
      }
      log.error(`server error: ${error}`)
      return
    }
    if (type === MUX.pong) {
      this.pingAnswered()
      return
    }

    const room = decoding.readVarString(decoder)
    if (type === MUX.changed) {
      const headSeq = decoding.readVarUint(decoder)
      // Any change of place counts: further on, behind - a log restored from a copy -, or another frame at
      // the same seq (0.9.15). Taking only "further on" left a restored log unnoticed until a frame landed.
      if (!this.watched.has(room)) return
      for (const listener of this.changedListeners) listener(room, headSeq)
      return
    }
    const registration = this.registrations.get(room)
    if (!registration) return

    switch (type) {
      case MUX.frame: {
        const seq = decoding.readVarUint(decoder)
        // The server's clock: someone else's change counts as made no earlier than an hour before it (`changeTime`).
        const serverTs = decoding.readVarUint(decoder)
        const epoch = decoding.readVarUint(decoder)
        const data = decoding.readVarUint8Array(decoder)
        this.enqueue(registration, () => this.applyFrame(registration, seq, epoch, data, serverTs))
        return
      }
      case MUX.snapshot: {
        const uptoSeq = decoding.readVarUint(decoder)
        const epoch = decoding.readVarUint(decoder)
        const data = decoding.readVarUint8Array(decoder)
        this.enqueue(registration, () => this.applySnapshot(registration, uptoSeq, epoch, data))
        return
      }
      case MUX.caughtUp: {
        decoding.readVarUint(decoder) // headSeq
        const epoch = decoding.readVarUint(decoder)
        const tie = readTie(decoder)
        this.enqueue(registration, async () => {
          registration.options.crypto.learn?.(epoch, tie)
          const cursor = registration.options.cursor
          const verify = registration.verify
          if (verify.state === 'unreadable') {
            // No key opened the frame the cursor ends at - the owner replaced
            // theirs, say, and has not sealed the new ones to this account
            // yet. Whether the log is the one this device knew is not known:
            // nothing is sent, and the room is caught up again once a key comes.
            log.info(`${registration.room}: the frame at #${verify.seq} does not open yet; waiting for its key`)
            return
          }
          if (verify.state === 'pending' || verify.state === 'mismatch') {
            // The frame the cursor ends at is gone or different. Everything the
            // server has is fetched and merged in - nothing local is dropped -
            // and the room waits for the user's decision.
            log.warn(`${registration.room}: the server's log is not the one this device knew (${verify.state} at #${verify.seq}); holding it`)
            cursor.held = true
            cursor.lastSeq = 0
            cursor.lastHash = null
            cursor.recheck = null
            // Another log, read from its start: its epochs from the first.
            cursor.lastEpoch = 0
            cursor.persist(true)
            registration.putOff = null
            this.subscribe(registration)
            return
          }
          cursor.epoch = epoch
          if (!cursor.held) cursor.syncedAt = Date.now()
          // The place it was read again from came back as this device saw it, or lies behind it already.
          if (cursor.recheck && cursor.lastSeq >= cursor.recheck.seq) cursor.recheck = null
          cursor.persist()
          if (!registration.synced) {
            registration.synced = true
            registration.markSynced()
          }
          this.announcePresence(registration)
          if (cursor.held) {
            this.handlers.diverged?.(registration.room)
            return
          }
          this.scheduleSend(registration)
        })
        return
      }
      case MUX.ack: {
        const ref = decoding.readVarUint(decoder)
        const seq = decoding.readVarUint(decoder)
        this.enqueue(registration, async () => {
          if (registration.inflight !== ref) return
          const cursor = registration.options.cursor
          const frame = registration.inflightFrame
          registration.inflight = null
          registration.inflightFrame = null
          registration.sendingTs = null
          // Only what was acknowledged leaves: never a change taken up meanwhile.
          if (!frame || cursor.sending === frame.payload) cursor.sending = null
          registration.acknowledged += 1
          // Everything the server sent before this acknowledgement has been
          // applied - the chain keeps that order - so nothing below seq is missing.
          // Unless a frame was put off: then this change comes again behind it, and
          // counts then. Counted now, that frame was never asked for again, nothing its
          // writer wrote later could be shown here, and nobody was told (audit 18, M1).
          if (registration.putOff !== null) {
            cursor.persist()
            this.scheduleSend(registration)
            return
          }
          if (seq > cursor.lastSeq) {
            cursor.lastSeq = seq
            cursor.lastHash = frame?.hash ?? null
            cursor.lastContent = frame?.content ?? null
            // The epoch the frame went under, not the room's now: a rekey may have moved it meanwhile.
            if (frame) cursor.lastEpoch = Math.max(cursor.lastEpoch ?? 0, frame.epoch)
          }
          if (frame) registration.options.history?.({ authorTs: frame.authorTs, update: frame.payload })
          cursor.persist()
          this.scheduleSend(registration)
        })
        return
      }
      case MUX.awareness: {
        const epoch = decoding.readVarUint(decoder)
        const data = decoding.readVarUint8Array(decoder)
        void this.applyAwareness(registration, epoch, data)
        return
      }
      case MUX.rekey: {
        const epoch = decoding.readVarUint(decoder)
        const tie = readTie(decoder)
        this.enqueue(registration, async () => {
          registration.options.crypto.learn?.(epoch, tie)
          registration.options.cursor.epoch = epoch
          registration.options.cursor.persist()
          // A push under the old epoch was refused and will never be
          // acknowledged; send it again under the new one.
          registration.inflight = null
          // A new epoch often comes with keys this device lacked: what it could
          // not open before is asked for again, before anything after it moves
          // the cursor past it.
          if (registration.stalls > 0 || registration.verify.state === 'unreadable') {
            this.catchUpAgain(registration)
            return
          }
          // What could not be signed under the epoch before can be now, and never waits out its retry: a folder just shared
          // moves on at once, and its first change reached the account's other devices five seconds late (audit 17, L4).
          if (registration.sendTimer !== null) window.clearTimeout(registration.sendTimer)
          registration.sendTimer = null
          this.scheduleSend(registration)
        })
        return
      }
      case MUX.locked: {
        const ref = decoding.readVarUint(decoder)
        this.enqueue(registration, async () => {
          if (registration.inflight !== ref) return
          // Not taken: it stays in `sending`, and goes again once the lock ends.
          registration.inflight = null
          registration.inflightFrame = null
          if (!this.locked) {
            this.setLocked(true)
            this.handlers.locked?.()
          }
        })
        return
      }
      case MUX.full: {
        const ref = decoding.readVarUint(decoder)
        this.enqueue(registration, async () => {
          if (registration.inflight !== ref) return
          // Not taken: it stays in `sending`, as offline, and is offered again later.
          registration.inflight = null
          registration.inflightFrame = null
          log.warn(`${room}: the server has no room for it - its owner used up their storage; kept here`)
          this.handlers.full?.(room)
          if (registration.sendTimer === null) {
            registration.sendTimer = window.setTimeout(() => {
              registration.sendTimer = null
              this.scheduleSend(registration)
            }, FULL_RETRY_MS)
          }
        })
        return
      }
      case MUX.revoked:
        log.info(`${room}: access ended (${decoding.readVarString(decoder)})`)
        registration.dead = true
        this.handlers.revoked?.(room)
        return
      case MUX.denied: {
        const reason = decoding.readVarString(decoder)
        // Missing is not final: the server lost a note someone else owns, and
        // it may come back once they reconnect. Full neither: there may be room
        // later. Both asked again on every connect.
        if (reason === 'full') {
          log.warn(`the server has no room for ${room}: its owner used up their storage`)
          this.handlers.full?.(room)
          return
        }
        if (reason !== 'missing') registration.dead = true
        log.error(`the server refused ${room}: ${reason}`)
        this.handlers.denied?.(room, reason)
        return
      }
      default:
        return
    }
  }

  /**
   * Every room that met a frame there was no key for, caught up again: keys
   * may have come - a contact who replaced theirs was confirmed again.
   */
  retryStalled(): number {
    let retried = 0
    for (const registration of this.registrations.values()) {
      if (registration.dead || (registration.stalls === 0 && registration.verify.state !== 'unreadable')) continue
      if (this.connected) this.catchUpAgain(registration)
      retried += 1
    }
    return retried
  }

  /**
   * A frame there was no key for - one sealed by a contact whose signing key
   * was not pinned yet, say: nothing after it is applied either, and the room
   * is caught up again a little later. Applied anyway, the frames after it
   * moved the cursor past it and it was never asked for again. Given up after
   * a few tries, as before: an epoch this device may not read must not hold
   * up the rest - but never for want of an answer (`unanswered`: how many
   * requests had none before this frame), when nobody said so.
   * `at`: the frame's place in the log; null for the one the cursor ends at.
   */
  private stall(registration: Registration, at: number | null, unanswered: number): void {
    if (registration.stallTimer !== null) return
    if (registration.stalls >= STALL_TRIES && this.unanswered(registration) === unanswered) return
    registration.putOff = at
    registration.stalls += 1
    registration.stallTimer = window.setTimeout(() => {
      registration.stallTimer = null
      if (this.registrations.get(registration.room) !== registration || !this.connected || registration.dead) return
      log.info(`${registration.room}: catching up again for a frame there was no key for`)
      this.subscribe(registration)
    }, STALL_RETRY_MS * Math.min(registration.stalls, STALL_TRIES))
  }

  private unanswered(registration: Registration): number {
    return this.keysFailed + (registration.options.crypto.unanswered?.() ?? 0)
  }

  /**
   * Whether what comes from the log at `seq` is passed over while a frame is put off. The server is asked for that one
   * again, and for everything behind it; what it had sent already when it heard that is behind it, too.
   */
  private passedOver(registration: Registration, seq: number): boolean {
    if (registration.stallTimer !== null) return true
    if (registration.putOff === null) return false
    if (seq > registration.putOff) return true
    if (seq === registration.putOff) registration.putOff = null
    return false
  }

  /**
   * The plaintext; null when there is no key for the epoch yet. Throws when
   * the key there is does not open it, asked for again once.
   */
  private async open(registration: Registration, epoch: number, data: Uint8Array, aad: string): Promise<Uint8Array | null> {
    const crypto = registration.options.crypto
    const key = await crypto.key(epoch).catch(() => {
      this.keysFailed += 1
      return null
    })
    if (!key) {
      log.error(`no key for ${registration.room} epoch ${epoch}`)
      return null
    }
    try {
      return await decrypt(key, data, aad)
    } catch (error) {
      // The note spent that epoch in a shared folder this device has not heard
      // of yet, or its owner sealed its keys anew.
      if (!crypto.refresh || !(await crypto.refresh())) throw error
      const again = await crypto.key(epoch)
      if (!again) return null
      return decrypt(again, data, aad)
    }
  }

  /** `open`, where a key that does not fit counts as none - for the frame the cursor ends at, which is only compared. */
  private async openToCompare(registration: Registration, epoch: number, data: Uint8Array, aad: string): Promise<Uint8Array | null> {
    try {
      return await this.open(registration, epoch, data, aad)
    } catch {
      return null
    }
  }

  private async applyFrame(registration: Registration, seq: number, epoch: number, data: Uint8Array, serverTs: number): Promise<void> {
    const cursor = registration.options.cursor
    const hash = await fingerprint(data)
    // Other bytes than this device saw: only what the frame says can tell, once it is open.
    const comparing = this.sameBytes(registration, seq, hash) === false && registration.verify.state === 'pending'
    // Another log from the compared frame on: nothing of it moves the cursor before the room is held (`caughtUp`), or a
    // connection lost in between forgot the difference.
    if (this.otherLog(registration, seq)) return
    // The catch-up and the live stream can overlap by a frame or two, and the
    // catch-up starts one frame early on purpose: that one is only compared.
    if ((seq <= cursor.lastSeq && !comparing) || this.passedOver(registration, seq)) return
    const unanswered = this.unanswered(registration)
    const aad = frameAad(registration.room, epoch)
    const plaintext = comparing ? await this.openToCompare(registration, epoch, data, aad) : await this.open(registration, epoch, data, aad)
    if (registration.dead) return
    // Unreadable: leave lastSeq where it is, so the next catch-up brings it again.
    if (!plaintext) {
      if (comparing && (await this.damaged(registration, epoch))) {
        registration.verify.state = 'mismatch'
        return
      }
      if (comparing) this.sameContent(registration, seq, null)
      this.stall(registration, comparing ? null : seq, unanswered)
      return
    }
    const frame = unpackFrame(plaintext)
    const content = await fingerprint(frame ? frameContent(frame) : plaintext)
    if (comparing) this.sameContent(registration, seq, content)
    if (seq <= cursor.lastSeq || this.otherLog(registration, seq)) return
    const verdict = frame ? await registration.options.crypto.check('frame', seq, epoch, frame) : 'forged'
    if (registration.dead) return
    if (verdict === 'unknown') {
      this.stall(registration, seq, unanswered)
      return
    }
    registration.stalls = 0
    if (verdict === 'forged' || !frame) {
      // Passed over for good: asked for again, it would be the same frame.
      log.error(`${registration.room}: frame #${seq} is not signed by someone who may write here; dropped`)
    } else if (epoch < (cursor.lastEpoch ?? 0)) {
      // A frame under an epoch the room had left: an honest server answers such a push with `rekey` and never
      // stores it. Stored all the same, someone removed or made a reader went on writing under the key they
      // kept (audit 2, M10).
      log.error(`${registration.room}: frame #${seq} is of epoch ${epoch}, which the room had left for ${cursor.lastEpoch}; dropped`)
    } else {
      log.debug(`${registration.room}: frame #${seq}, ${frame.update.length} B, epoch ${epoch}`)
      const madeAt = changeTime(frame, serverTs, registration.options.crypto.self)
      this.applyRemote(registration.doc, frame.update, madeAt)
      registration.options.history?.({ authorTs: madeAt, update: frame.update })
      cursor.lastEpoch = Math.max(cursor.lastEpoch ?? 0, epoch)
    }
    cursor.lastSeq = seq
    cursor.lastHash = hash
    cursor.lastContent = content
    cursor.persist()
  }

  /**
   * When the change being applied was made, by its author's clock - for the
   * observers of a document while it applies, null otherwise. A file written
   * because of it carries that time, not the time it arrived.
   */
  get applyingAuthorTs(): number | null {
    return this.applying
  }

  private applyRemote(doc: Y.Doc, update: Uint8Array, authorTs: number): void {
    this.applying = authorTs
    try {
      Y.applyUpdate(doc, update, this)
    } finally {
      this.applying = null
    }
  }

  private async applySnapshot(registration: Registration, uptoSeq: number, epoch: number, data: Uint8Array): Promise<void> {
    const verify = registration.verify
    // Folded up to or past where this device stood: the frames it knew are
    // inside, and can no longer be compared one by one. Folded exactly at its
    // last frame is the common case - a note nobody touched for longer than
    // the retention - and taking that for another server held every old
    // note and asked about each of them. Only a snapshot this device already
    // stood on is compared, against itself - unless it was made anew under
    // another epoch: a note or folder shared again without history starts its
    // members from a new snapshot of the same state, under the new key, and a
    // member who had stood on the first one was asked whether the server lost
    // data. A server restored from a backup hands back its snapshot as it was.
    // Another epoch than the one it stood on, not than the room's: a member online
    // while someone else was given the note heard of the new epoch at once, and was
    // asked at the next connection (audit 22, M4). Not known, it is not asked.
    const reKeyed = uptoSeq === verify.seq && verify.hash?.startsWith('snapshot:') === true && epoch !== verify.snapshotEpoch
    const folded = uptoSeq > verify.seq || (uptoSeq === verify.seq && !verify.hash?.startsWith('snapshot:')) || reKeyed
    const hash = `snapshot:${await fingerprint(data)}`
    let comparing = false
    if (verify.state === 'pending' && folded) verify.state = 'match'
    else comparing = this.sameBytes(registration, uptoSeq, hash) === false && verify.state === 'pending'
    // A snapshot past a frame put off has it folded in.
    if (registration.stallTimer === null && registration.putOff !== null && uptoSeq >= registration.putOff) registration.putOff = null
    const unanswered = this.unanswered(registration)
    const aad = snapshotAad(registration.room, epoch)
    const plaintext = comparing ? await this.openToCompare(registration, epoch, data, aad) : await this.open(registration, epoch, data, aad)
    if (registration.dead) return
    const snapshot = plaintext ? unpackFrame(plaintext) : null
    const content = plaintext ? `snapshot:${await fingerprint(snapshot ? frameContent(snapshot) : plaintext)}` : null
    if (comparing && !plaintext && (await this.damaged(registration, epoch))) {
      registration.verify.state = 'mismatch'
      return
    }
    if (comparing) this.sameContent(registration, uptoSeq, content)
    if (!plaintext || !content) {
      // Only the frame the cursor ends at, which nothing confirmed, is asked for again.
      if (registration.verify.state === 'unreadable') this.stall(registration, null, unanswered)
      return
    }
    const verdict = snapshot ? await registration.options.crypto.check('snapshot', uptoSeq, epoch, snapshot) : 'forged'
    if (verdict === 'unknown') {
      this.stall(registration, uptoSeq > registration.options.cursor.lastSeq ? uptoSeq : null, unanswered)
      return
    }
    if (verdict === 'forged' || !snapshot) {
      log.error(`${registration.room}: a snapshot up to #${uptoSeq} is not signed by its owner; dropped`)
      return
    }
    this.applyRemote(registration.doc, snapshot.update, snapshot.authorTs)
    registration.options.history?.({ authorTs: snapshot.authorTs, update: snapshot.update })
    const cursor = registration.options.cursor
    if (uptoSeq >= cursor.lastSeq) {
      cursor.lastSeq = uptoSeq
      cursor.lastHash = hash
      cursor.lastContent = content
      cursor.snapshotEpoch = epoch
      // Not `lastEpoch`: a snapshot is sealed under the room's epoch when it was made, and the frames after it,
      // younger than the retention, may be of older ones - a rotation within it. Taken for a place in the log, it
      // dropped every honest frame after it on a device reading from before it (audit 3, H1).
    }
    cursor.persist()
  }

  private async applyAwareness(registration: Registration, epoch: number, data: Uint8Array): Promise<void> {
    const awareness = registration.options.awareness
    if (!awareness) {
      log.debug(`${registration.room}: presence received for a room that shows none`)
      return
    }
    try {
      const plaintext = await this.open(registration, epoch, data, awarenessAad(registration.room, epoch))
      if (!plaintext || registration.options.awareness !== awareness) {
        log.debug(`${registration.room}: presence under epoch ${epoch} dropped`)
        return
      }
      const crypto = registration.options.crypto
      let update: Uint8Array | null = plaintext
      if (crypto.checkPresence) {
        const checked = await crypto.checkPresence(epoch, plaintext)
        if (!checked) {
          log.debug(`${registration.room}: presence nobody this device can tell signed; dropped`)
          return
        }
        update = this.presenceOf(registration, awareness, checked)
      }
      if (!update || registration.options.awareness !== awareness) return
      const known = new Set(awareness.getStates().keys())
      applyAwarenessUpdate(awareness, update, this)
      // Someone new in the note hears this device at once, once: left to its renewal, a guest opening a link drew the
      // owner's caret only up to 15 seconds later (1.0.17). Each newcomer is answered by everyone once, and answers
      // them in turn - who is known already answers nothing, so it ends there.
      const newcomer = Array.from(awareness.getStates().keys()).some((client) => client !== awareness.clientID && !known.has(client))
      if (newcomer) this.announcePresence(registration)
      // Every client renews its presence every 15 seconds; only who comes and goes is news.
      const present = awareness.getStates().size
      if (present !== registration.present) log.debug(`${registration.room}: ${present} present, epoch ${epoch}`)
      registration.present = present
    } catch (error) {
      log.warn(`presence for ${registration.room} could not be read`, error)
    }
  }

  /**
   * What of a signed presence update its signer may say: their own clients
   * only - a client id another account named first stays that account's, and
   * this device's own is its own -, each naming the signer as its user, under
   * the name this device knows them by. An update in y-protocols' format:
   * count, then client id, clock and state as JSON each.
   */
  private presenceOf(registration: Registration, awareness: Awareness, checked: CheckedPresence): Uint8Array | null {
    const kept: Array<{ clientId: number; clock: number; json: string }> = []
    try {
      const decoder = decoding.createDecoder(checked.update)
      const count = decoding.readVarUint(decoder)
      for (let index = 0; index < count; index += 1) {
        const clientId = decoding.readVarUint(decoder)
        const clock = decoding.readVarUint(decoder)
        const json = decoding.readVarString(decoder)
        if (clientId === awareness.clientID) continue
        const speaker = registration.presenceAuthors.get(clientId)
        if (speaker !== undefined && speaker !== checked.author) continue
        const state = JSON.parse(json) as { user?: Record<string, unknown> } | null
        if (state !== null) {
          if (!state.user || typeof state.user !== 'object' || state.user.id !== checked.author) continue
          if (checked.name !== null) state.user.name = checked.name
          // A contact is shown by the name this account gave them, never by their own word of being a guest.
          const mark = checked.mark ?? (checked.name === null && state.user.guest === true ? 'guest' : null)
          if (mark !== null) {
            const given = typeof state.user.name === 'string' ? state.user.name.trim().slice(0, MARKED_NAME_MAX) : ''
            state.user.name = `${given || 'Someone'} · ${mark}`
          }
        }
        registration.presenceAuthors.set(clientId, checked.author)
        kept.push({ clientId, clock, json: JSON.stringify(state) })
      }
    } catch (error) {
      log.debug(`${registration.room}: a presence update could not be read`, error)
      return null
    }
    if (kept.length === 0) return null
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, kept.length)
    for (const entry of kept) {
      encoding.writeVarUint(encoder, entry.clientId)
      encoding.writeVarUint(encoder, entry.clock)
      encoding.writeVarString(encoder, entry.json)
    }
    return encoding.toUint8Array(encoder)
  }

  // --- outgoing ------------------------------------------------------------------

  private scheduleSend(registration: Registration): void {
    const cursor = registration.options.cursor
    if (this.locked || registration.dead || registration.options.readOnly || !registration.synced || cursor.held) return
    // The push in flight or being made comes back to this when it is done.
    if (registration.inflight !== null || registration.preparing || registration.sendTimer !== null) return
    if (!cursor.sending && !cursor.hasOutbox && registration.replay.length === 0) return
    registration.sendTimer = window.setTimeout(() => {
      registration.sendTimer = null
      void this.sendNext(registration).catch((error) => {
        log.error(`sending ${registration.room} failed`, error)
      })
    }, SEND_DELAY_MS)
  }

  private async sendNext(registration: Registration): Promise<void> {
    const cursor = registration.options.cursor
    if (!this.connected || !registration.synced || registration.inflight !== null || registration.preparing || registration.dead || cursor.held) return
    registration.preparing = true
    try {
      await this.preparePush(registration)
    } finally {
      registration.preparing = false
    }
  }

  private async preparePush(registration: Registration): Promise<void> {
    const cursor = registration.options.cursor
    if (!cursor.sending) {
      const taken = cursor.takeOutbox()
      if (taken) {
        cursor.sending = taken
      } else {
        const replayed = registration.replay.shift()
        if (!replayed) return
        cursor.sending = replayed.update
        registration.sendingTs = replayed.authorTs
      }
      // Not at once: the pieces it took stay on the disk until it is written in their place.
      cursor.persist()
    }
    const payload = cursor.sending
    const authorTs = registration.sendingTs ?? Date.now()
    const epoch = cursor.epoch
    const key = await registration.options.crypto.key(epoch)
    if (!key) {
      log.error(`no key to send ${registration.room} under epoch ${epoch}`)
      return
    }
    const plaintext = await registration.options.crypto.pack(epoch, authorTs, payload, key)
    if (!plaintext) {
      // Kept until this device may sign it here; tried again a little later - at once when the room moved on meanwhile.
      if (registration.sendTimer === null) {
        registration.sendTimer = window.setTimeout(
          () => {
            registration.sendTimer = null
            this.scheduleSend(registration)
          },
          cursor.epoch === epoch ? UNSIGNED_RETRY_MS : SEND_DELAY_MS
        )
      }
      return
    }
    const data = await encrypt(key, plaintext, frameAad(registration.room, epoch))
    const hash = await fingerprint(data)
    const sent = unpackFrame(plaintext)
    const content = await fingerprint(sent ? frameContent(sent) : plaintext)
    if (this.registrations.get(registration.room) !== registration || !this.connected || registration.inflight !== null) return
    const ref = this.nextRef
    this.nextRef += 1
    registration.inflight = ref
    registration.inflightFrame = { authorTs, payload, hash, content, epoch }
    log.debug(`${registration.room}: push ${ref}, ${payload.length} B, epoch ${epoch}`)
    this.send((encoder) => {
      encoding.writeVarUint(encoder, MUX.push)
      encoding.writeVarString(encoder, registration.room)
      encoding.writeVarUint(encoder, ref)
      encoding.writeVarUint(encoder, epoch)
      encoding.writeVarUint8Array(encoder, data)
    })
  }

  private announcePresence(registration: Registration): void {
    const awareness = registration.options.awareness
    if (!awareness?.getLocalState()) return
    void this.sendAwareness(registration, encodeAwarenessUpdate(awareness, [awareness.clientID]))
  }

  private async sendAwareness(registration: Registration, update: Uint8Array): Promise<void> {
    if (!this.connected || !registration.synced || registration.dead) {
      log.debug(`${registration.room}: presence not sent (${this.connected ? (registration.dead ? 'room ended' : 'not caught up') : 'offline'})`)
      return
    }
    const epoch = registration.options.cursor.epoch
    // Where a caret is, is text too: never under an epoch moved back, or a folder's key the index does not agree with.
    if ((await registration.options.crypto.mayEncrypt?.(epoch)) === false) return
    const key = await registration.options.crypto.key(epoch)
    if (!key) {
      log.warn(`${registration.room}: no key to send presence under epoch ${epoch}`)
      return
    }
    const crypto = registration.options.crypto
    const plaintext = crypto.packPresence ? await crypto.packPresence(epoch, update, key) : bytes(update)
    if (!plaintext || !this.connected) return
    const data = await encrypt(key, plaintext, awarenessAad(registration.room, epoch))
    this.send((encoder) => {
      encoding.writeVarUint(encoder, MUX.awareness)
      encoding.writeVarString(encoder, registration.room)
      encoding.writeVarUint(encoder, epoch)
      encoding.writeVarUint8Array(encoder, data)
    })
  }

  // --- watching notes without holding them open (0.9.2) ---------------------------

  /**
   * Hears when the log of a note this device let go is anywhere else than at
   * `seq`, with the frame `hash` names there (its fingerprint, as the cursor
   * keeps it). Only a hint: the note is caught up - and checked, invariant 19 -
   * the normal way once it is opened again.
   */
  watch(room: string, seq: number, hash: string | null = null): void {
    const place = { seq, hash }
    this.watched.set(room, place)
    this.toUnwatch.delete(room)
    this.toWatch.set(room, place)
    this.scheduleWatch()
  }

  /** Held open again, or gone: its subscription, if any, says the rest. */
  unwatch(room: string): void {
    if (!this.watched.delete(room)) return
    this.toWatch.delete(room)
    this.toUnwatch.add(room)
    this.scheduleWatch()
  }

  isWatched(room: string): boolean {
    return this.watched.has(room)
  }

  onChanged(listener: (room: string, headSeq: number) => void): () => void {
    this.changedListeners.add(listener)
    return () => this.changedListeners.delete(listener)
  }

  private scheduleWatch(): void {
    if (this.watchTimer !== null) return
    this.watchTimer = window.setTimeout(() => {
      this.watchTimer = null
      if (this.toUnwatch.size > 0) this.sendUnwatch(Array.from(this.toUnwatch))
      if (this.toWatch.size > 0) this.sendWatch(Array.from(this.toWatch))
      this.toUnwatch.clear()
      this.toWatch.clear()
    }, SEND_DELAY_MS)
  }

  private sendWatch(entries: Array<[string, WatchedPlace]>): void {
    for (let start = 0; start < entries.length; start += WATCH_BATCH) {
      const batch = entries.slice(start, start + WATCH_BATCH)
      this.send((encoder) => {
        encoding.writeVarUint(encoder, MUX.watch)
        encoding.writeVarString(encoder, '')
        encoding.writeVarUint(encoder, batch.length)
        for (const [room, { seq }] of batch) {
          encoding.writeVarString(encoder, room)
          encoding.writeVarUint(encoder, seq)
        }
        // The fingerprints after the entries, in their order: a server before 0.9.15 reads past them.
        for (const [, { hash }] of batch) encoding.writeVarString(encoder, hash ?? '')
      })
    }
  }

  private sendUnwatch(rooms: string[]): void {
    for (let start = 0; start < rooms.length; start += WATCH_BATCH) {
      const batch = rooms.slice(start, start + WATCH_BATCH)
      this.send((encoder) => {
        encoding.writeVarUint(encoder, MUX.unwatch)
        encoding.writeVarString(encoder, '')
        encoding.writeVarUint(encoder, batch.length)
        for (const room of batch) encoding.writeVarString(encoder, room)
      })
    }
  }

  // --- registrations -------------------------------------------------------------

  register(room: string, doc: Y.Doc, options: RoomOptions): Promise<void> {
    const existing = this.registrations.get(room)
    if (existing) return existing.whenSynced

    let markSynced: () => void = () => undefined
    const whenSynced = new Promise<void>((resolve) => {
      markSynced = resolve
    })

    const registration: Registration = {
      room,
      doc,
      options: { ...options, awareness: options.awareness ?? null },
      synced: false,
      markSynced,
      whenSynced,
      chain: Promise.resolve(),
      inflight: null,
      inflightFrame: null,
      replay: [],
      sendingTs: null,
      acknowledged: 0,
      verify: { seq: 0, hash: null, content: null, state: 'none' },
      sendTimer: null,
      preparing: false,
      present: 0,
      presenceAuthors: new Map(),
      dead: false,
      stallTimer: null,
      stalls: 0,
      putOff: null,
      onDocUpdate: (update, origin) => {
        // What this socket applied came from the server already.
        if (origin === this || registration.options.readOnly) return
        registration.options.cursor.enqueue(update)
        this.scheduleSend(registration)
      },
      onAwarenessUpdate: (changes, origin) => {
        const awareness = registration.options.awareness
        if (origin === this || !awareness) return
        const changed = changes.added.concat(changes.updated, changes.removed)
        if (changed.length === 0) return
        void this.sendAwareness(registration, encodeAwarenessUpdate(awareness, changed))
      }
    }

    doc.on('update', registration.onDocUpdate)
    registration.options.awareness?.on('update', registration.onAwarenessUpdate)
    this.registrations.set(room, registration)

    if (this.connected) this.subscribe(registration)
    else this.connect()
    return whenSynced
  }

  /** Starts or stops exchanging presence for a registered room - a note becoming shared while open. */
  setAwareness(room: string, awareness: Awareness | null): void {
    const registration = this.registrations.get(room)
    if (!registration || registration.options.awareness === awareness) return
    const previous = registration.options.awareness
    if (previous) {
      // Announce the departure while the listener is still attached, or the
      // others keep showing a caret that is no longer there.
      removeAwarenessStates(previous, [previous.clientID], 'unshare')
      previous.off('update', registration.onAwarenessUpdate)
    }
    registration.options.awareness = awareness
    if (awareness) {
      awareness.on('update', registration.onAwarenessUpdate)
      this.announcePresence(registration)
    }
  }

  /** Whether a room waits for the user to decide whose state is right. */
  isHeld(room: string): boolean {
    return this.registrations.get(room)?.options.cursor.held ?? false
  }

  /** When a room was last caught up with a log this device recognised; 0 if never. */
  syncedAtOf(room: string): number {
    return this.registrations.get(room)?.options.cursor.syncedAt ?? 0
  }

  /**
   * This device's state is right: all of it goes to the server - the whole
   * document first, so nothing is missing there even if sending stops half
   * way, then the old changes one by one with their own times, for the
   * history.
   */
  keepLocal(room: string, history: HistoryEntry[] = []): void {
    const registration = this.registrations.get(room)
    if (!registration || !registration.options.cursor.held) return
    const cursor = registration.options.cursor
    cursor.held = false
    cursor.enqueue(Y.encodeStateAsUpdate(registration.doc))
    registration.replay = history.slice()
    this.scheduleSend(registration)
  }

  setReadOnly(room: string, readOnly: boolean): void {
    const registration = this.registrations.get(room)
    if (!registration) return
    registration.options.readOnly = readOnly
    if (readOnly) {
      // Nothing of it would be accepted.
      registration.options.cursor.sending = null
      registration.options.cursor.dropOutbox()
      registration.options.cursor.persist()
    } else {
      this.scheduleSend(registration)
    }
  }

  unregister(room: string): void {
    const registration = this.registrations.get(room)
    if (!registration) return
    registration.dead = true
    if (registration.sendTimer !== null) window.clearTimeout(registration.sendTimer)
    registration.doc.off('update', registration.onDocUpdate)
    const awareness = registration.options.awareness
    if (awareness) {
      removeAwarenessStates(awareness, [awareness.clientID], 'unregister')
      awareness.off('update', registration.onAwarenessUpdate)
    }
    this.registrations.delete(room)
    this.send((encoder) => {
      encoding.writeVarUint(encoder, MUX.unsubscribe)
      encoding.writeVarString(encoder, room)
    })
  }

  isSynced(room: string): boolean {
    return this.registrations.get(room)?.synced ?? false
  }

  /** Whether every local change of a room has been acknowledged. */
  isSettled(room: string): boolean {
    const cursor = this.registrations.get(room)?.options.cursor
    return !cursor || (!cursor.sending && !cursor.hasOutbox)
  }

  /**
   * Tells, asked again and again, whether what this device wrote in a room by now is acknowledged - whatever it wrote
   * since: while many files went up, the vault index was never settled, and nothing could be shared (1.2.2). The outbox
   * goes out as one payload, after the one on its way. Never true of a room let go of meanwhile.
   */
  sentByNow(room: string): () => boolean {
    const registration = this.registrations.get(room)
    if (!registration) return () => false
    const { cursor } = registration.options
    const enough = registration.acknowledged + (cursor.sending ? 1 : 0) + (cursor.hasOutbox ? 1 : 0)
    return () => !registration.dead && (registration.acknowledged >= enough || (!cursor.sending && !cursor.hasOutbox))
  }

  /** Whether every room this device writes into has everything it wrote confirmed. */
  allSettled(): boolean {
    for (const room of this.registrations.keys()) if (!this.isSettled(room)) return false
    return true
  }

  epochOf(room: string): number {
    return this.registrations.get(room)?.options.cursor.epoch ?? 0
  }

  lastSeqOf(room: string): number {
    return this.registrations.get(room)?.options.cursor.lastSeq ?? 0
  }

  /** The fingerprint of the last frame of a registered room's log this device applied; null for none. */
  lastHashOf(room: string): string | null {
    return this.registrations.get(room)?.options.cursor.lastHash ?? null
  }

  /**
   * Resolves once the server's state of a registered room has arrived since
   * the last (re)connect. An unregistered room never resolves: its state is
   * unknown, and callers race this against a timeout.
   */
  whenSynced(room: string): Promise<void> {
    return this.registrations.get(room)?.whenSynced ?? never
  }

  destroy(): void {
    this.closed = true
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.stopLiveness()
    if (this.network) {
      window.removeEventListener('online', this.network.online)
      window.removeEventListener('offline', this.network.offline)
    }
    for (const room of Array.from(this.registrations.keys())) this.unregister(room)
    this.statusListeners.clear()
    this.changedListeners.clear()
    if (this.watchTimer !== null) window.clearTimeout(this.watchTimer)
    this.watchTimer = null
    this.watched.clear()
    this.ws?.close()
    this.ws = null
    this.endTrips()
  }
}
