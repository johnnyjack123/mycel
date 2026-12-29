import * as Y from 'yjs'
import {
  BACKUP_SERVER_KEY,
  BACKUP_TASK_KEY,
  SETTINGS_FIELD,
  backupSettingsText,
  type BackupServerSetting,
  type BackupTaskSetting,
  type ShareRole
} from '@mycel/shared'

// Settings that must be the same on every device of an account travel in a
// document of their own, next to the vault index. History retention above
// all: compaction is client-driven, so a device with a shorter setting would
// silently prune for all the others. Per-device settings stay in data.json.

export interface SharedSettings {
  excludeGlobs: string[]
  historyRetentionDays: number
  backupRetentionDays: number
  /** Where notes other people share with this account land. Only a default. */
  sharedFolder: string
}

export const DEFAULT_SHARED_SETTINGS: SharedSettings = {
  excludeGlobs: [],
  historyRetentionDays: 30,
  backupRetentionDays: 14,
  sharedFolder: 'Shared'
}

/** How the user answered the last time a server turned out to have other data than a device. */
export interface RecoveryDecision {
  /** `device`: what the devices had is right. `server`: the server was restored on purpose. */
  choice: 'device' | 'server'
  at: number
}

const RECOVERY_KEY = 'recovery'
const ROLE_KEY = 'role:'
/** A room someone was ever given to write in: kept after their role goes (audit 2, H2). */
const WRITTEN_KEY = 'written:'
const EPOCH_KEY = 'epoch:'
/** The epoch a member's access to a room began - 0 for a share with history (audit 5, M1). */
const SINCE_KEY = 'since:'
const LINK_ASKED_KEY = 'linkAsked:'
/** `shareLink:<linkId>`: a link this account made to a note or folder (1.1, `docs/PHASE9.md`). */
const SHARE_LINK_KEY = 'shareLink:'

/**
 * A link this account made. Only a link recorded here is sealed a room's keys or given a writer's certificate - the
 * server listing one is not enough (invariant 32) -, and the secret is kept so the link can be copied again (Q4).
 */
export interface ShareLinkRecord {
  linkId: string
  room: string
  role: ShareRole
  made: number
  /** null: never. The server refuses the link from then on. */
  expires: number | null
  /** What the owner calls it in the share dialog; empty for none. */
  label: string
  /** The link's secret, base64url: the part after the `#`. */
  secret: string
  /** Its public sealing key, raw, base64: every key of the room is sealed to it. */
  publicKey: string
  /** Its public signing key, raw, base64: a writer's certificate names it. */
  signingKey: string
  /**
   * The account's own public signing key when the link was made, raw, base64 (1.0.21). *Replace all keys* replaces it,
   * and with it ends every link made before: their secrets lay in the settings whoever took them may have read
   * (audit 11, M1). Missing on links made before 1.0.21, which the time of the last replacement decides instead.
   */
  signer?: string
}

function shareLinkRecord(value: unknown): ShareLinkRecord | null {
  if (!value || typeof value !== 'object') return null
  const link = value as Partial<ShareLinkRecord>
  const texts = [link.linkId, link.room, link.label, link.secret, link.publicKey, link.signingKey]
  if (!texts.every((text) => typeof text === 'string')) return null
  if (link.role !== 'read' && link.role !== 'write') return null
  if (typeof link.made !== 'number' || (link.expires !== null && typeof link.expires !== 'number')) return null
  if (link.signer !== undefined && typeof link.signer !== 'string') return null
  return link as ShareLinkRecord
}

/**
 * Whether a link this account recorded was made under the keys it holds now: one made before *Replace all keys* is over
 * (audit 11, M1) - sealed nothing, never listed as the account's, and its record dropped. `signer`: the account's public
 * signing key now, base64; `replacedAt`: when its keys were last replaced, for a record made before 1.0.21 named none.
 */
export function linkUnderKeys(link: ShareLinkRecord, signer: string, replacedAt: number | null): boolean {
  if (link.signer !== undefined) return link.signer === signer
  return replacedAt === null || link.made > replacedAt
}

/** Someone this account shares with. Their keys are pinned when the contact is made. */
export interface Contact {
  accountId: string
  /** The name they gave; empty until their device answered. */
  name: string
  /** What this account calls them, if it renamed them. */
  localName?: string
  publicKey: string
  signingKey: string
  addedAt: number
  /**
   * When the server said they replaced every key: nothing is sealed to them
   * or taken in their name until a new friend code confirmed them again.
   */
  replacedAt?: number
  /** Their keys were confirmed anew: what is shared with them waits to be sealed anew to them. */
  renewNeeded?: number
  /**
   * When a friend code last went between the two, either way (0.9.41): this account's keys replaced after it, they
   * know the ones before, and nothing shared between the two syncs until the next. `addedAt` before 0.9.41.
   */
  confirmedAt?: number
}

/** A code this account handed out; its secret opens the redemption. */
export interface ContactCode {
  secret: string
  createdAt: number
  expiresAt: number
  usedBy?: string
  /** Made for a contact to confirm the two anew (0.9.41): a label, nothing more - like any code, whoever has it can redeem it. */
  for?: string
  /**
   * Deleted before anyone redeemed it. Kept, like a used code, so a
   * redemption the server let through anyway is still refused.
   */
  revokedAt?: number
}

/** A code this account redeemed, waiting for the other side to answer with its name. */
export interface PendingContact {
  secret: string
  owner: string
  publicKey: string
  signingKey: string
  requestedAt: number
}

/** `rollback:<id>`: one rollback of the vault or a folder, or one note restored from the Time Machine. */
export interface RollbackRecord {
  id: string
  /** When it began, before it changed anything: undoing it rolls back to just before this. */
  startedAt: number
  /** The moment it rolled back to. */
  to: number
  /** '' for the whole vault; the note's path for a note. */
  folder: string
  /** A note restored on its own, its path in `folder`; absent for the vault or a folder. */
  kind?: 'note'
  /** That note's id: its path here, and later, may be another. */
  docId?: string
  /** `running` on a record whose device went away meanwhile: it broke off. */
  state: 'running' | 'done' | 'failed'
  notes: number
  files: number
  finishedAt?: number
  error?: string
}

const ROLLBACK_KEY = 'rollback:'
// The notification center lists them, notes restored included (0.8.16).
const ROLLBACKS_KEPT = 50

/** `review:<id>`: a note whose two versions wait to be put together, on any device of the account (0.9.29). */
const REVIEW_KEY = 'review:'

/**
 * `event:<id>`: something worth finding again in the Time Machine, which marks the moment
 * before it (0.9.29): a merge that kept two versions, "Compare versions" applied, a device
 * joining the vault, the answer when the server had other data, a share begun or ended.
 */
const EVENT_KEY = 'event:'
const EVENTS_KEPT = 300

export type MarkKind = 'merged' | 'compared' | 'joined' | 'recovery' | 'shared' | 'share-ended'
const MARK_KINDS: readonly string[] = ['merged', 'compared', 'joined', 'recovery', 'shared', 'share-ended']

export interface MarkEvent {
  id: string
  kind: MarkKind
  /** Taken before it changed anything: the mark is the moment just before. */
  at: number
  /** The device it happened on, by its name then. */
  device: string
  docId?: string
  /** The note's path then - or the folder's, for a folder's share. */
  path?: string
  /** A shared folder rather than a note. */
  folder?: boolean
  /** A device joining: `merge` or `server`; the server's other data: `device` or `server`. */
  choice?: string
}

function markEvent(value: unknown): MarkEvent | null {
  if (!value || typeof value !== 'object') return null
  const event = value as Partial<MarkEvent>
  if (typeof event.id !== 'string' || typeof event.at !== 'number' || typeof event.device !== 'string') return null
  if (typeof event.kind !== 'string' || !MARK_KINDS.includes(event.kind)) return null
  for (const text of [event.docId, event.path, event.choice]) if (text !== undefined && typeof text !== 'string') return null
  if (event.folder !== undefined && typeof event.folder !== 'boolean') return null
  return event as MarkEvent
}

/** What the settings hold of a review; its shape is `Review`'s (`Reviews.ts`), checked as it is read. */
export interface StoredReview {
  id: string
  docId: string
  path: string
  at: number
  kind: 'no-base' | 'conflict'
  mine: string
  theirs: string
  merged: string
  device?: string
  deviceId?: string
  /** When each version last changed (1.0.7). */
  mineAt?: number
  theirsAt?: number
}

function storedReview(value: unknown): StoredReview | null {
  if (!value || typeof value !== 'object') return null
  const review = value as Partial<StoredReview>
  const texts = [review.id, review.docId, review.path, review.mine, review.theirs, review.merged]
  if (!texts.every((text) => typeof text === 'string') || typeof review.at !== 'number') return null
  if (review.kind !== 'no-base' && review.kind !== 'conflict') return null
  if (review.device !== undefined && typeof review.device !== 'string') return null
  if (review.deviceId !== undefined && typeof review.deviceId !== 'string') return null
  // A time that is no time is left out, never the review: it only says when.
  const { mineAt, theirsAt, ...rest } = review as StoredReview
  const time = (at: unknown): at is number => typeof at === 'number' && Number.isFinite(at)
  return { ...rest, ...(time(mineAt) ? { mineAt } : {}), ...(time(theirsAt) ? { theirsAt } : {}) }
}

// One key per entry, so two devices adding different contacts at once do not
// overwrite each other the way one shared object would.
const CONTACT = 'contact:'
const CODE = 'code:'
const PENDING = 'pending:'

function stringList(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === 'string') ? (value) : null
}

function wholeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
}

export class AccountSettings {
  readonly doc = new Y.Doc()
  private readonly map: Y.Map<unknown>
  private readonly listeners = new Set<(settings: SharedSettings, remote: boolean) => void>()

  constructor() {
    this.map = this.doc.getMap<unknown>(SETTINGS_FIELD)
    this.map.observe((event) => {
      const current = this.get()
      const remote = event.transaction.origin !== 'local'
      for (const listener of this.listeners) listener(current, remote)
    })
  }

  /** Whether any device ever stored a setting. */
  get empty(): boolean {
    return this.map.size === 0
  }

  get(): SharedSettings {
    const defaults = DEFAULT_SHARED_SETTINGS
    const folder = this.map.get('sharedFolder')
    return {
      excludeGlobs: stringList(this.map.get('excludeGlobs')) ?? defaults.excludeGlobs,
      historyRetentionDays: wholeNumber(this.map.get('historyRetentionDays')) ?? defaults.historyRetentionDays,
      backupRetentionDays: wholeNumber(this.map.get('backupRetentionDays')) ?? defaults.backupRetentionDays,
      sharedFolder: typeof folder === 'string' ? folder : defaults.sharedFolder
    }
  }

  set(patch: Partial<SharedSettings>): void {
    this.doc.transact(() => {
      for (const [key, value] of Object.entries(patch)) {
        if (value !== undefined) this.map.set(key, value)
      }
    }, 'local')
  }

  /**
   * Kept in this document because it is encrypted like everything else: a
   * server that could fake "the user chose the server" could make every
   * device roll back.
   */
  recoveryDecision(): RecoveryDecision | null {
    const value = this.map.get(RECOVERY_KEY) as Partial<RecoveryDecision> | undefined
    if (!value || (value.choice !== 'device' && value.choice !== 'server') || typeof value.at !== 'number') return null
    return { choice: value.choice, at: value.at }
  }

  decideRecovery(decision: RecoveryDecision): void {
    this.doc.transact(() => this.map.set(RECOVERY_KEY, decision), 'local')
  }

  /**
   * Who may write in a note or folder of this account's, as this account
   * decided it: the writers' certificates are issued by this record, not by
   * the server's word - which could make a reader a writer at the next
   * rotation. Null where nothing is recorded.
   */
  shareRole(room: string, account: string): ShareRole | null {
    const value = this.map.get(`${ROLE_KEY}${room}|${account}`)
    return value === 'read' || value === 'write' ? value : null
  }

  setShareRole(room: string, account: string, role: ShareRole | null): void {
    this.put(`${ROLE_KEY}${room}|${account}`, role)
    if (role === null) this.put(`${SINCE_KEY}${room}|${account}`, null)
    if (role === 'write') this.put(`${WRITTEN_KEY}${room}`, true)
  }

  /**
   * The epoch from which this account gave someone a room - 0 with its history -, as this account recorded it: renewing
   * their keys seals nothing before it, whatever the server lists them as holding. Null where nothing is recorded.
   */
  shareSince(room: string, account: string): number | null {
    return wholeNumber(this.map.get(`${SINCE_KEY}${room}|${account}`)) ?? null
  }

  /**
   * The starts in these rooms of everyone this account gave none of them on its own - only through a folder - go, of
   * `accounts` alone when named: one pass over the settings and one change. Per note, ending a folder of thousands of
   * notes read the whole map for each and wrote three changes apiece, seconds of a blocked window (audit 9, L3).
   */
  forgetStarts(rooms: Iterable<string>, accounts?: readonly string[]): void {
    const wanted = new Set(rooms)
    const only = accounts ? new Set(accounts) : null
    const gone: string[] = []
    this.map.forEach((value, key) => {
      if (!key.startsWith(SINCE_KEY) || value === null || value === undefined) return
      const rest = key.slice(SINCE_KEY.length)
      const bar = rest.lastIndexOf('|')
      if (bar < 0) return
      const room = rest.slice(0, bar)
      const account = rest.slice(bar + 1)
      if (wanted.has(room) && (!only || only.has(account)) && this.shareRole(room, account) === null) gone.push(key)
    })
    if (gone.length === 0) return
    this.doc.transact(() => {
      for (const key of gone) this.map.delete(key)
    }, 'local')
  }

  /** Where someone's access to a room began; given again, the earlier of the two counts (history is never taken back). */
  setShareSince(room: string, account: string, epoch: number): void {
    const before = this.shareSince(room, account)
    if (before === null || epoch < before) this.put(`${SINCE_KEY}${room}|${account}`, epoch)
  }

  /** Someone else's frame was found in the room, signed and taken (`KeyRing.onOthersWrote`). */
  markWritten(room: string): void {
    if (this.map.get(`${WRITTEN_KEY}${room}`) !== true) this.put(`${WRITTEN_KEY}${room}`, true)
  }

  /**
   * Whether anyone but this account may have written in a room: someone was given it to write in,
   * now or before. What it holds is then not this account's word alone - a link in it nobody claimed
   * may be theirs (audit 2, H2).
   */
  othersMayHaveWritten(room: string): boolean {
    if (this.map.get(`${WRITTEN_KEY}${room}`) === true) return true
    const prefix = `${ROLE_KEY}${room}|`
    for (const [key, value] of this.map.entries()) if (key.startsWith(prefix) && value === 'write') return true
    return false
  }

  /**
   * The highest epoch any device of this vault knew a room in. Kept here so a
   * device that was away when a note moved on does not write under the earlier
   * key because the server says so: someone who left holds that one.
   */
  epochFloor(room: string): number {
    return wholeNumber(this.map.get(`${EPOCH_KEY}${room}`)) ?? 0
  }

  raiseEpochFloor(room: string, epoch: number): void {
    if (epoch <= this.epochFloor(room)) return
    this.doc.transact(() => this.map.set(`${EPOCH_KEY}${room}`, epoch), 'local')
  }

  /**
   * Whether this account was asked, on any of its devices, if a note of its own
   * that a link in a shared note names goes to the people there. Asked once:
   * a no stays a no, and the question stays in the notification center.
   */
  linkAsked(note: string, target: string): boolean {
    return this.map.has(`${LINK_ASKED_KEY}${note}|${target}`)
  }

  markLinkAsked(note: string, target: string): void {
    this.doc.transact(() => this.map.set(`${LINK_ASKED_KEY}${note}|${target}`, Date.now()), 'local')
  }

  /** The links this account made, to one room when named, the newest first. */
  shareLinks(room?: string): ShareLinkRecord[] {
    const found: ShareLinkRecord[] = []
    this.map.forEach((value, key) => {
      if (!key.startsWith(SHARE_LINK_KEY)) return
      const link = shareLinkRecord(value)
      if (link && link.linkId === key.slice(SHARE_LINK_KEY.length) && (room === undefined || link.room === room)) found.push(link)
    })
    return found.sort((a, b) => b.made - a.made)
  }

  shareLink(linkId: string): ShareLinkRecord | null {
    const link = shareLinkRecord(this.map.get(`${SHARE_LINK_KEY}${linkId}`))
    return link && link.linkId === linkId ? link : null
  }

  setShareLink(linkId: string, link: ShareLinkRecord | null): void {
    this.put(`${SHARE_LINK_KEY}${linkId}`, link)
  }

  /** What a backup server reads for its route, as it writes it down too. */
  backupSettingsText(routeId: string): string {
    return backupSettingsText(this.map.entries(), routeId)
  }

  private entries<T>(prefix: string): T[] {
    const found: T[] = []
    this.map.forEach((value, key) => {
      if (key.startsWith(prefix) && value && typeof value === 'object') found.push(value as T)
    })
    return found
  }

  private put(key: string, value: unknown): void {
    this.doc.transact(() => {
      if (value === null) this.map.delete(key)
      else this.map.set(key, value)
    }, 'local')
  }

  contacts(): Contact[] {
    return this.entries<Contact>(CONTACT)
  }

  contact(accountId: string): Contact | null {
    return (this.map.get(`${CONTACT}${accountId}`) as Contact | undefined) ?? null
  }

  setContact(accountId: string, contact: Contact | null): void {
    this.put(`${CONTACT}${accountId}`, contact)
  }

  codes(): Array<{ codeId: string; code: ContactCode }> {
    const found: Array<{ codeId: string; code: ContactCode }> = []
    this.map.forEach((value, key) => {
      if (key.startsWith(CODE) && value && typeof value === 'object') found.push({ codeId: key.slice(CODE.length), code: value as ContactCode })
    })
    return found
  }

  code(codeId: string): ContactCode | null {
    return (this.map.get(`${CODE}${codeId}`) as ContactCode | undefined) ?? null
  }

  setCode(codeId: string, code: ContactCode | null): void {
    this.put(`${CODE}${codeId}`, code)
  }

  pending(codeId: string): PendingContact | null {
    return (this.map.get(`${PENDING}${codeId}`) as PendingContact | undefined) ?? null
  }

  setPending(codeId: string, pending: PendingContact | null): void {
    this.put(`${PENDING}${codeId}`, pending)
  }

  // The vault's backups: its backup server, and the task it carries out -
  // where the repository lies, how long it keeps backups, how often, and
  // whether a decrypted copy is kept too. The backup server reads these with
  // its backup key.

  backupServers(): BackupServerSetting[] {
    return this.entries<BackupServerSetting>(BACKUP_SERVER_KEY)
  }

  setBackupServer(routeId: string, server: BackupServerSetting | null): void {
    this.put(`${BACKUP_SERVER_KEY}${routeId}`, server)
  }

  backupTask(routeId: string): BackupTaskSetting | null {
    const task = this.map.get(`${BACKUP_TASK_KEY}${routeId}`) as BackupTaskSetting | undefined
    return task && typeof task === 'object' && task.server === routeId ? task : null
  }

  setBackupTask(routeId: string, task: BackupTaskSetting | null): void {
    this.put(`${BACKUP_TASK_KEY}${routeId}`, task)
  }

  /** A task whose backup server was taken off with it kept - after every key was replaced - for the next one invited. */
  orphanedBackupTask(): BackupTaskSetting | null {
    const servers = new Set(this.backupServers().map((server) => server.routeId))
    return this.entries<BackupTaskSetting>(BACKUP_TASK_KEY).find((task) => typeof task.server === 'string' && !servers.has(task.server)) ?? null
  }

  // Every rollback of the vault, kept before it changes anything: every device
  // shows it, and undoing it rolls the same place back to just before it.

  rollbacks(): RollbackRecord[] {
    return this.entries<RollbackRecord>(ROLLBACK_KEY).sort((a, b) => b.startedAt - a.startedAt)
  }

  setRollback(record: RollbackRecord): void {
    this.doc.transact(() => {
      this.map.set(`${ROLLBACK_KEY}${record.id}`, record)
      for (const old of this.rollbacks().slice(ROLLBACKS_KEPT)) this.map.delete(`${ROLLBACK_KEY}${old.id}`)
    }, 'local')
  }

  // The notes whose two versions wait to be put together: here, every device of the
  // account shows them and any of them can do it - before 0.9.29 they lay in the plugin
  // folder of the device where the versions met, and only it could.

  reviews(): StoredReview[] {
    const found: StoredReview[] = []
    this.map.forEach((value, key) => {
      if (!key.startsWith(REVIEW_KEY)) return
      const review = storedReview(value)
      if (review && key === `${REVIEW_KEY}${review.id}`) found.push(review)
    })
    return found
  }

  setReview(review: StoredReview): void {
    this.put(`${REVIEW_KEY}${review.id}`, review)
  }

  deleteReview(id: string): void {
    if (this.map.has(`${REVIEW_KEY}${id}`)) this.put(`${REVIEW_KEY}${id}`, null)
  }

  /** This device's name, which every event it records carries. */
  private recorder = 'a device'

  recordAs(device: string): void {
    this.recorder = device
  }

  /** Every event worth a mark in the Time Machine, the newest first. */
  events(): MarkEvent[] {
    const found: MarkEvent[] = []
    this.map.forEach((value, key) => {
      if (!key.startsWith(EVENT_KEY)) return
      const event = markEvent(value)
      if (event && key === `${EVENT_KEY}${event.id}`) found.push(event)
    })
    return found.sort((a, b) => b.at - a.at)
  }

  /** Records one, made on this device; the oldest beyond the last few hundred go. */
  addEvent(event: Omit<MarkEvent, 'id' | 'device'>): void {
    const id = `${event.at.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    this.doc.transact(() => {
      this.map.set(`${EVENT_KEY}${id}`, { ...event, id, device: this.recorder } satisfies MarkEvent)
      for (const old of this.events().slice(EVENTS_KEPT)) this.map.delete(`${EVENT_KEY}${old.id}`)
    }, 'local')
  }

  /** Told whenever a review comes, changes or goes - here or on another device. */
  onReviews(listener: () => void): () => void {
    const observe = (event: Y.YMapEvent<unknown>): void => {
      for (const key of event.keysChanged) {
        if (typeof key === 'string' && key.startsWith(REVIEW_KEY)) {
          listener()
          return
        }
      }
    }
    this.map.observe(observe)
    return () => this.map.unobserve(observe)
  }

  /** `remote`: the change came from another device - or from this device's copy as it loaded. */
  onChange(listener: (settings: SharedSettings, remote: boolean) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  destroy(): void {
    this.listeners.clear()
    this.doc.destroy()
  }
}
