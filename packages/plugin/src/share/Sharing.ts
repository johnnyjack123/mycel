import { type TFile } from 'obsidian'
import { Notice } from '../notices.js'
import * as Y from 'yjs'
import {
  NOTE_SHARE_FIELD,
  docRoom,
  folderRoom,
  frameAad,
  roomKind,
  roomSubject,
  snapshotAad,
  type FolderTie,
  type ForkReason,
  type ForkResponse,
  type IncomingShare,
  type LinkInfo,
  type NotifyKind,
  type OwnerVaultDeleted,
  type Rotation,
  type ShareMembersResponse,
  type ShareNotice,
  type ShareRole
} from '@mycel/shared'
import {
  aesKey,
  decrypt,
  encodeLinkSecret,
  encrypt,
  fromBase64,
  generateIdentity,
  generateSigningKeys,
  linkAccessHash,
  linkKeys,
  newLinkSecret,
  sealLinkBundle,
  toBase64,
  unpackFrame,
  type Bytes
} from '@mycel/shared/crypto'
import type { ShareLinkRecord } from '../sync/AccountSettings.js'
import { ApiError, type ConnectApi } from '../account/api.js'
import type { KeyRing, Recipient } from '../account/KeyRing.js'
import type { DocStore } from '../sync/DocStore.js'
import { entryKey, type HistoryEntry } from '../sync/History.js'
import type { Contacts } from './Contacts.js'
import type { LinkedNote } from './LinkedNotes.js'
import { setAttachmentsShared } from './SharedFiles.js'
import { log } from '../log.js'

/** The waits between tries to move a folder or note past a revocation the server refused (`catchUpRefused`). */
export const REFUSED_CATCH_UP_MS = [2_000, 5_000, 15_000, 30_000, 60_000, 120_000, 300_000]

// Sharing a note with a person, and everything that follows from it: the
// keys they get, the epoch that moves when someone loses access, and what
// happens to a copy when a share ends.

export interface SharingOptions {
  /** Where accepted shares land. */
  folder: () => string
  syncTimeoutMs: number
  /** Accept incoming shares into this vault without asking - true when the account has one vault. */
  autoAccept: () => boolean
  /**
   * The current epoch of a shared folder of this vault's: a note in it takes
   * the key of every new epoch from there.
   */
  folderEpoch?: (folderId: string) => Promise<number>
  /** Whether this account's share of a folder is over; the folder announces that for its notes. */
  folderOver?: (folderId: string) => boolean
  /**
   * Whether the account's settings - its contacts - have come from the server
   * since the start; false when they did not arrive in time. Without it the
   * contacts on the device are taken as all there are.
   */
  contactsReady?: () => Promise<boolean>
  /** The server listed members who are not contacts: said in a window over everything. */
  unknownMembers?: (accounts: string[], place: MemberPlace) => void
  /** This account's own record of who may write where: writers' certificates follow it, never the server's word. */
  roles: {
    get(room: string, account: string): ShareRole | null
    set(room: string, account: string, role: ShareRole | null): void
    /** Whether anyone but this account may have written in the room (`AccountSettings.othersMayHaveWritten`). */
    written?(room: string): boolean
    /** The epoch from which this account gave someone the room (`AccountSettings.shareSince`). */
    since?(room: string, account: string): number | null
    setSince?(room: string, account: string, epoch: number): void
    /** The folder-derived starts in these rooms go (`AccountSettings.forgetStarts`). */
    forgetStarts?(rooms: Iterable<string>, accounts?: readonly string[]): void
  }
  /** A note is shared from here with its files: the files its links show now may go along (`SharedFiles.approve`). */
  approveFiles?: (docId: string) => void
  /** A share with this account ended, and its note carries on as this vault's own: so do its files (`SharedFiles.letGo`). */
  letFilesGo?: () => void
  /** A note is shared from here: the links it holds that nobody claimed are this account's (`LinkClaims.claimAll`). */
  claimLinks?: (docId: string) => Promise<void>
  /** A share begun or ended, worth a mark in the Time Machine at the moment before it (0.9.29). */
  marked?: (event: { kind: 'shared' | 'share-ended'; at: number; docId: string; path: string }) => void
  /**
   * The links this account made (1.1, `AccountSettings.shareLinks`): a room's keys are sealed to a link only when it is
   * recorded here, never on the server's word that it exists (invariant 32).
   */
  links?: {
    /** A room's links; every room's without one. */
    list(room?: string): ShareLinkRecord[]
    set(linkId: string, link: ShareLinkRecord | null): void
  }
  /** Revokes a link to a shared folder of this vault's: the folder and its notes move on (`Folders.revokeLink`, 1.0.10). */
  revokeFolderLink?: (folderId: string, linkId: string) => Promise<void>
  /** Whether the server has a note of this vault's own in the shared folder it lies in. */
  folderHas?: (docId: string) => Promise<boolean>
  /** Owners' vaults deleted that this device had not heard of: said once (0.9.41). */
  ownerVaultNews?: (rooms: OwnerVaultDeleted[]) => void
  /** What `ownerVaultDeleted` says changed: whatever shows it is drawn again. */
  ownerVaultsChanged?: () => void
}

/** A note or a folder of this account's, whose members a new key is sealed to. */
export type MemberPlace = { kind: 'note'; docId: string } | { kind: 'folder'; folderId: string }

/**
 * The server listed members who are not contacts. Sharing adds contacts
 * only, and removing a contact ends every share between the two, so such a
 * member comes from the server - or from a contact removed whose shares did
 * not all end. Nothing is sealed for them, and so nothing moves.
 */
export class UnknownMembersError extends Error {
  constructor(
    readonly accounts: string[],
    readonly place: MemberPlace
  ) {
    super(
      `The server lists ${accounts.length === 1 ? 'someone' : `${accounts.length} people`} as member who ${accounts.length === 1 ? 'is' : 'are'} not one of your contacts; nothing was sealed for them.`
    )
  }
}

const STALE_RETRIES = 5
const STALE_WAIT_MS = 300
/** How long a link's record stands before the server must list it (`forgetEndedLinks`). */
const ENDED_LINK_GRACE_MS = 10 * 60 * 1000
/** How often the account's links are looked at for one whose time ran out (`revokeExpiredLinks`). */
const LINK_EXPIRY_CHECK_MS = 60 * 60 * 1000

/** The note a `doc:` room is; null for any other room. */
/** A link about to be made: the account's record of it, its bundle, and whom a key of the room is sealed to. */
export interface PreparedLink {
  record: ShareLinkRecord
  bundle: string
  /** The hash of its access key, all the server keeps of it. */
  access: string
  /** The link as a recipient of the room's keys - with the writer's signing key for a link that may edit. */
  recipient: Recipient
}

function docIdOfRoom(room: string): string | null {
  return roomKind(room) === 'doc' ? room.slice('doc:'.length) : null
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

function replacedMessage(names: string[]): string {
  return `${names.join(', ')} replaced their keys. Exchange a new friend code with ${names.length === 1 ? 'them' : 'each of them'} first - until then nothing is sealed to them.`
}

/** Said after "The share … ended" when the server said why, and the why is not plain from who ended it. */
export function endedBecause(reason: ForkReason | undefined, owner: string): string {
  if (reason === 'vault-deleted') return `: ${owner} deleted the vault it was in on the server`
  if (reason === 'owner-removed') return `: ${owner}'s account was removed from the server`
  return ''
}

function titleOf(path: string): string {
  return (path.split('/').pop() ?? path).replace(/\.md$/, '') || 'Shared note'
}

export class Sharing {
  /** The end of a share arrives as a message, a notice and a detach; one of them carries it out. */
  private readonly ending = new Map<string, Promise<TFile | null>>()
  /** The last end carried out here of each note, by when it ended: the server may not have heard of it yet. */
  private readonly carriedOut = new Map<string, number>()
  private readonly detaching = new Set<string>()
  private incomingRunning: Promise<unknown> = Promise.resolve()
  private incomingQueued: Promise<number> | null = null
  private readonly endReasons = new Map<string, ForkReason>()
  /** Notes and folders shared with this account whose owner deleted the vault they are in, by room (`checkOwnerVaults`). */
  private ownerDeleted = new Map<string, OwnerVaultDeleted>()

  constructor(
    private readonly api: ConnectApi,
    private readonly keys: KeyRing,
    private readonly store: DocStore,
    private readonly options: SharingOptions,
    private readonly contacts: Contacts
  ) {}

  get accountId(): string {
    return this.keys.accountId
  }

  /** What this account calls someone. */
  nameOf(account: string): string {
    return this.contacts.name(account)
  }

  /** Whether this device can check what someone signs: a contact whose keys are pinned, not replaced since. */
  knowsSigner(account: string): boolean {
    return this.contacts.signingKey(account) !== null
  }

  /** The name of a contact; null for an account this one does not know. */
  knownName(account: string): string | null {
    // `Contacts.name` falls back to the id for anyone else.
    return this.contacts.isContact(account) ? this.contacts.name(account) : null
  }

  members(docId: string): Promise<ShareMembersResponse> {
    return this.api.members(docId)
  }

  /**
   * Where a note's next epoch takes its key from: the current epoch of its
   * shared folder, or the note's own. The server refuses a rotation whose
   * folder epoch moved meanwhile, and the caller tries again.
   */
  private async nextTie(docId: string): Promise<FolderTie | null> {
    const folder = this.store.entry(docId)?.folder
    if (!folder || !this.options.folderEpoch) return null
    // Never a folder epoch below the one this account knows the folder in: a catch-up tied the note to the folder epoch a
    // restored server named, whose key someone revoked holds (audit 7, H1). The server refuses such a tie until the
    // folder moved on, and the note waits for it.
    return { folder, epoch: Math.max(await this.options.folderEpoch(folder), this.keys.epochFloor(folderRoom(folder))) }
  }

  /** The key of someone a note or folder is shared with now: pinned when the contact was made. */
  recipientKey(account: string): Recipient {
    const pinned = this.contacts.publicKey(account)
    if (!pinned) throw new Error('Notes are shared with contacts only. Add them under Settings → Mycel → Contacts first.')
    if (this.contacts.isReplaced(account)) throw new Error(replacedMessage([this.nameOf(account)]))
    return { account, publicKey: pinned }
  }

  /** Someone about to receive keys - one who may write with a writer's certificate. */
  recipient(account: string, role: ShareRole): Recipient {
    return this.withCert(this.recipientKey(account), role)
  }

  /** One who may write gets the owner's certificate, over the signing key pinned with the contact. */
  private withCert(recipient: Recipient, role: ShareRole): Recipient {
    if (role !== 'write') return recipient
    const signingKey = this.contacts.signingKey(recipient.account)
    if (!signingKey) throw new Error('Notes are shared with contacts only.')
    return { ...recipient, writer: { signingKey } }
  }

  /** Who may write in a room of this account's, as this account recorded it; nobody unrecorded may. */
  roleOf(room: string, account: string): ShareRole {
    return this.options.roles.get(room, account) ?? 'read'
  }

  recordRole(room: string, account: string, role: ShareRole | null): void {
    this.options.roles.set(room, account, role)
  }

  /** Where someone's access to a room began, as this account gave it (`AccountSettings.setShareSince`). */
  recordSince(room: string, account: string, epoch: number): void {
    this.options.roles.setSince?.(room, account, epoch)
  }

  /** Where someone's access to a room began, as recorded; null for a share recorded before 0.9.37. */
  sinceOf(room: string, account: string): number | null {
    return this.options.roles.since?.(room, account) ?? null
  }

  /** Whether this account recorded giving someone the room itself - not only through a folder. */
  hasRecordedRole(room: string, account: string): boolean {
    return this.options.roles.get(room, account) !== null
  }

  /**
   * A note no longer reached through its folder - moved out, the folder's share ended -: the start of everyone who had it
   * only through the folder goes, as at a revocation (audit 7, L2). Kept, a later share of the note without history had
   * renewals seal every epoch the server listed them as holding (audit 8, L2).
   */
  forgetFolderStarts(docIds: Iterable<string>, accounts?: readonly string[]): void {
    this.options.roles.forgetStarts?.(Array.from(docIds, docRoom), accounts)
  }

  /**
   * The pinned keys of everyone the server lists in a note or folder, for a
   * key about to be sealed to them. Never the server's word for a key: a
   * member it made up, given a key of its own, would receive every later key
   * and read the share. So anyone not a contact - once the contacts are
   * surely here - stops the whole rotation before anything is sealed.
   */
  async memberKeys(members: Array<{ account: string }>, place: MemberPlace, exceptLink?: string): Promise<Map<string, Recipient>> {
    const accounts = members.map((member) => member.account)
    const room = place.kind === 'note' ? docRoom(place.docId) : folderRoom(place.folderId)
    // A contact the server lists who was never given this note or folder from
    // here counts as a stranger: the server could otherwise add any contact -
    // one working with it - and have every later key sealed to them. This
    // account records everyone it shares with (`recordRole`), on every device.
    const strangers = (): string[] => accounts.filter((account) => !this.contacts.isContact(account) || this.options.roles.get(room, account) === null)
    if (strangers().length > 0 && this.options.contactsReady && !(await this.options.contactsReady())) {
      throw new Error('Your contacts have not arrived from the server yet. Try again once it is reachable.')
    }
    const unknown = strangers()
    if (unknown.length > 0) {
      const where = place.kind === 'note' ? (this.store.entry(place.docId)?.path ?? place.docId) : `the folder ${place.folderId}`
      log.error(`${where}: the server lists ${unknown.map((account) => account.slice(0, 8)).join(', ')} as member, not a contact; nothing sealed`)
      this.options.unknownMembers?.(unknown, place)
      throw new UnknownMembersError(unknown, place)
    }
    // Whoever took the keys they replaced would open what is sealed to them now.
    const replaced = accounts.filter((account) => this.contacts.isReplaced(account))
    if (replaced.length > 0) throw new Error(replacedMessage(replaced.map((account) => this.nameOf(account))))
    const keys = new Map<string, Recipient>()
    for (const { account } of members) {
      const pinned: Recipient = { account, publicKey: this.contacts.publicKey(account) as Bytes }
      keys.set(account, this.withCert(pinned, this.roleOf(room, account)))
    }
    for (const [linkId, recipient] of await this.linkRecipients(room, exceptLink)) keys.set(linkId, recipient)
    return keys
  }

  /** Whether this account made a link to the room that may still stand: its every rotation then names the link too. */
  hasLinks(room: string): boolean {
    return (this.options.links?.list(room).length ?? 0) > 0
  }

  /** Whether a note is someone else's, shared with this account: its links are not this account's to list or make. */
  isOthers(docId: string): boolean {
    return Boolean(this.store.entry(docId)?.owner)
  }

  /**
   * The links of a room of this account's, for a key about to be sealed to them (1.1): only links this account made and
   * recorded, with the role recorded, and only while the server still lists them - one it no longer lists was revoked or
   * ran out. One the server lists that this account never recorded stops the rotation, as a member who is no contact
   * does: given a key, a link of the server's making would read the room from then on.
   */
  private async linkRecipients(room: string, except?: string): Promise<Map<string, Recipient>> {
    const found = new Map<string, Recipient>()
    const recorded = this.options.links?.list(room) ?? []
    if (recorded.length === 0) return found
    let listed: string[]
    try {
      listed = (await this.api.links(room)).links.map((link) => link.linkId)
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return found
      throw error
    }
    const unknown = listed.filter((linkId) => linkId !== except && !recorded.some((link) => link.linkId === linkId))
    if (unknown.length > 0) {
      log.error(`${room}: the server lists ${unknown.length} link(s) this account never made; nothing sealed`)
      throw new Error('The server lists a link you never made; nothing was sealed. Revoke it under "Share…".')
    }
    const now = Date.now()
    for (const link of recorded) {
      if (link.linkId === except || !listed.includes(link.linkId)) continue
      // A link whose time ran out is sealed nothing, revoked or not yet: a server that went on serving it would hand its
      // former guest whatever is written in the epoch (audit 11, L1). The server asks no key of it either.
      if (link.expires !== null && link.expires <= now) continue
      const recipient: Recipient = { account: link.linkId, publicKey: fromBase64(link.publicKey) }
      found.set(link.linkId, link.role === 'write' ? { ...recipient, writer: { signingKey: fromBase64(link.signingKey) } } : recipient)
    }
    return found
  }

  /**
   * Shares a note through a link (1.1, `docs/PHASE9.md`): a member without an account. Its keys are made here - a
   * sealing and a signing pair, sealed in a bundle under a key from the link's secret, which leaves this account's devices
   * only inside the link -, and the note moves to a new epoch sealed to everyone and the link, read from a starting point
   * at the head: a link never carries history (Q1). Recorded before anything is sent, so that every device of the
   * account seals the link the keys of later epochs; a link the server never took is dropped again.
   */
  async makeLink(docId: string, role: ShareRole, expires: number | null, label: string): Promise<ShareLinkRecord> {
    // Kept open throughout: the note is written into the snapshot only after several answers of the server.
    const release = this.store.keep(docId)
    try {
      return await this.giving(docId, () => this.makeLinkKept(docId, role, expires, label))
    } finally {
      release()
    }
  }

  private async makeLinkKept(docId: string, role: ShareRole, expires: number | null, label: string): Promise<ShareLinkRecord> {
    const at = Date.now()
    const entry = this.store.entry(docId)
    if (!entry || entry.deletedAt) throw new Error('This note is not synced yet.')
    if (entry.owner) throw new Error(`Only ${this.nameOf(entry.owner)} can share this note.`)
    if (entry.folder) throw new Error('This note is in a shared folder: share the folder through a link instead.')
    const links = this.options.links
    if (!links) throw new Error('Links are not available here.')
    const handle = await this.store.handle(docId)
    if (!(await handle.whenRemoteReady(this.options.syncTimeoutMs))) throw new Error('The server is not reachable.')
    const room = docRoom(docId)
    await this.markShared(docId)
    const { record, bundle, access, recipient } = await this.prepareLink(room, role, expires, label, titleOf(entry.path), at)
    try {
      for (let attempt = 0; ; attempt += 1) {
        const members = await this.api.members(docId)
        try {
          const epoch = this.keys.nextEpoch(room, members.epoch)
          const rotation = await this.rotationFor(docId, epoch, members.members, record.linkId)
          rotation.keys[record.linkId] = (await this.keys.sealEpochKeys(docId, [epoch], recipient, { epoch, tie: null }))[String(epoch)]
          // The note as far as the server's log goes, this device's own last change acknowledged first, as a share
          // without history does: the server refuses it when frames arrived meanwhile, and the loop tries again.
          await this.store.whenSent(docId, this.options.syncTimeoutMs)
          const raw = await this.keys.noteKeyUnder(docId, epoch, null)
          if (!raw) throw new Error('The key of the note is not here.')
          const { uptoSeq, update } = handle.startingState()
          const state = await this.keys.packAsOwner(room, epoch, Date.now(), update)
          const snapshot = await encrypt(await aesKey(raw), state, snapshotAad(room, epoch))
          rotation.snapshot = { uptoSeq, data: toBase64(snapshot) }
          await this.api.makeLink({ room, linkId: record.linkId, role, expires, access, bundle, rotation })
          this.keys.moved(room, epoch)
          break
        } catch (error) {
          if (error instanceof ApiError && error.status === 409 && attempt < STALE_RETRIES) {
            await delay(STALE_WAIT_MS)
            continue
          }
          throw error
        }
      }
    } catch (error) {
      links.set(record.linkId, null)
      throw error
    }
    this.store.share(docId, true)
    log.info(`${entry.path}: shared through a link to ${role}, ${expires === null ? 'never ending' : `until ${new Date(expires).toISOString()}`}`)
    this.options.marked?.({ kind: 'shared', at, docId, path: entry.path })
    return record
  }

  /**
   * A new link's keys - a sealing and a signing pair - sealed in a bundle under a key from its secret, which leaves this
   * account's devices only inside the link; and the account's record of it, written at once, so that every device of
   * the account seals the link the keys of later epochs. Whoever makes the link drops the record again when the server
   * did not take it.
   */
  async prepareLink(room: string, role: ShareRole, expires: number | null, label: string, title: string, at = Date.now()): Promise<PreparedLink> {
    const links = this.options.links
    if (!links) throw new Error('Links are not available here.')
    const secret = newLinkSecret()
    const linkKey = await linkKeys(secret)
    const sealing = await generateIdentity()
    const signing = await generateSigningKeys()
    const bundle = await sealLinkBundle(linkKey, {
      room,
      role,
      title,
      owner: this.keys.accountId,
      ownerSigningKey: this.keys.signingPublicKey,
      sealingKey: sealing.privateKey,
      signingKey: signing.privateKey
    })
    const record: ShareLinkRecord = {
      linkId: linkKey.linkId,
      room,
      role,
      made: at,
      expires,
      label: label.trim().slice(0, 200),
      secret: encodeLinkSecret(secret),
      publicKey: toBase64(sealing.publicKey),
      signingKey: toBase64(signing.publicKey),
      signer: toBase64(this.keys.signingPublicKey)
    }
    const base: Recipient = { account: record.linkId, publicKey: sealing.publicKey }
    const recipient: Recipient = role === 'write' ? { ...base, writer: { signingKey: signing.publicKey } } : base
    links.set(record.linkId, record)
    return { record, bundle, access: await linkAccessHash(linkKey.accessKey), recipient }
  }

  /** The account's record of a link goes: it ended, or the server never took it. */
  forgetLink(linkId: string): void {
    this.options.links?.set(linkId, null)
  }

  /** Every record of a link to the room goes - the share it belonged to ended, and the server ended its links with it. */
  forgetLinksOf(room: string): void {
    for (const record of this.options.links?.list(room) ?? []) this.options.links?.set(record.linkId, null)
  }

  /**
   * Where a link's guests open it: the address the server names (`MYCEL_PUBLIC_URL`), or the one this device reaches it
   * by. Null when the server does not allow links (`MYCEL_LINKS`, off unless set - Q2), or predates them.
   */
  async linkBase(): Promise<string | null> {
    const config = await this.api.config()
    if (!config.links) return null
    return config.links.publicUrl ?? this.api.address()
  }

  /** A link's records made a while ago that the server no longer lists - revoked elsewhere, run out, or ended with every key - go. */
  forgetEndedLinks(room: string, listed: LinkInfo[], now = Date.now()): void {
    for (const record of this.options.links?.list(room) ?? []) {
      // A link just made on another device may not be on the server yet: dropped, its next rotation would stop at it.
      if (now - record.made < ENDED_LINK_GRACE_MS || listed.some((link) => link.linkId === record.linkId)) continue
      this.options.links?.set(record.linkId, null)
      log.info(`${room}: a link the server no longer lists is forgotten`)
    }
  }

  /** The links of a note or folder of this account's (`doc:` or `fld:` room) as the server lists them, its own records beside them. */
  async linksOf(room: string): Promise<{ listed: LinkInfo[]; recorded: ShareLinkRecord[] }> {
    const recorded = this.options.links?.list(room) ?? []
    try {
      return { listed: (await this.api.links(room)).links, recorded }
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return { listed: [], recorded }
      throw error
    }
  }

  /** Ends a link: the note moves to an epoch the link never gets, and its guests are disconnected. */
  async revokeLink(docId: string, linkId: string): Promise<void> {
    const at = Date.now()
    const room = docRoom(docId)
    const members = await this.api.members(docId)
    let rotation: Rotation
    try {
      rotation = await this.rotationFor(docId, this.keys.nextEpoch(room, members.epoch), members.members, linkId)
      this.keys.revoking(room, rotation.epoch)
      await this.api.revokeLink({ room, linkId, rotation })
    } catch (error) {
      // The server knows no such link: revoked from another device, or never taken. Not recorded any more, so the catch-up
      // below seals it nothing.
      const gone = error instanceof ApiError && error.status === 404
      if (gone) this.options.links?.set(linkId, null)
      // As for a member revoked (audit 8, M2): the floor rose before it was sent, so the note moves past it now.
      this.keys.refused(room)
      void this.catchUpRefused(docId)
      if (gone) return
      throw error
    }
    this.keys.moved(room, rotation.epoch)
    this.options.links?.set(linkId, null)
    log.info(`${this.store.entry(docId)?.path ?? docId}: a link to it revoked`)
    await this.refreshShared(docId)
    if (!this.store.isShared(docId)) this.options.marked?.({ kind: 'share-ended', at, docId, path: this.store.entry(docId)?.path ?? docId })
  }

  private expiring: Promise<number> | null = null
  private expiryTimer: number | null = null

  /**
   * Revokes this account's links whose time ran out - on every connection and hourly while it lasts (`watchLinkExpiry`).
   * The server refuses an expired link at once; revoked, the note also moves to an epoch the link never gets, so no key
   * after its end is sealed to it, even by a server that went on serving it (`docs/PHASE9.md`). The first device of the
   * account online does it; another finds it gone (404) and forgets its record. Returns how many were revoked.
   */
  revokeExpiredLinks(now = Date.now()): Promise<number> {
    this.expiring ??= this.revokeExpired(now).finally(() => {
      this.expiring = null
    })
    return this.expiring
  }

  private async revokeExpired(now: number): Promise<number> {
    let revoked = 0
    for (const link of this.options.links?.list() ?? []) {
      if (link.expires === null || link.expires > now) continue
      const folderId = roomKind(link.room) === 'fld' ? roomSubject(link.room) : null
      if (folderId && this.options.revokeFolderLink) {
        try {
          await this.options.revokeFolderLink(folderId, link.linkId)
          revoked += 1
          log.info(`${link.room}: a link whose time ran out is revoked`)
        } catch (error) {
          log.warn(`${link.room}: revoking a link whose time ran out failed; tried again later`, error)
        }
        continue
      }
      const docId = docIdOfRoom(link.room)
      if (!docId) continue
      try {
        await this.revokeLink(docId, link.linkId)
        revoked += 1
        log.info(`${this.store.entry(docId)?.path ?? docId}: a link whose time ran out is revoked`)
      } catch (error) {
        log.warn(`${this.store.entry(docId)?.path ?? docId}: revoking a link whose time ran out failed; tried again later`, error)
      }
    }
    return revoked
  }

  /** Revokes expired links now, and hourly from then on until the sync stops. */
  watchLinkExpiry(): void {
    for (const docId of this.unsure) void this.askWhoHasIt(docId)
    void this.revokeExpiredLinks()
    this.expiryTimer ??= window.setInterval(() => void this.revokeExpiredLinks(), LINK_EXPIRY_CHECK_MS)
  }

  /**
   * The keys this vault's shares hold, sealed anew and signed - for exactly
   * the epochs each member holds as the server keeps them, so nobody gains
   * history. False when something is left for later: a room not reachable.
   */
  async resealAll(folderIds: string[]): Promise<boolean> {
    let complete = true
    let resealed = 0
    const rooms: Array<{ room: string; seal: (epochs: number[], recipient: Recipient) => Promise<Record<string, string>> }> = [
      ...this.store
        .allEntries()
        .filter(({ entry }) => !entry.deletedAt && !entry.owner && (entry.shared || entry.folder))
        .map(({ docId }) => ({ room: docRoom(docId), seal: (epochs: number[], recipient: Recipient) => this.keys.sealEpochKeys(docId, epochs, recipient) })),
      ...folderIds.map((folderId) => ({
        room: folderRoom(folderId),
        seal: (epochs: number[], recipient: Recipient) => this.keys.sealFolderKeys(folderId, epochs, recipient)
      }))
    ]
    for (const { room, seal } of rooms) {
      try {
        const state = await this.api.sealedEpochs(room)
        const keys: Record<string, Record<string, string>> = {}
        for (const [member, epochs] of Object.entries(state.members)) {
          const publicKey = this.contacts.publicKey(member)
          if (epochs.length === 0) continue
          // Sealed to nobody this account does not know - `memberKeys` says the same at the next rotation.
          if (!publicKey) {
            log.warn(`${room}: ${member.slice(0, 8)} is no contact; their keys are not sealed anew`)
            continue
          }
          keys[member] = await seal(epochs, this.withCert({ account: member, publicKey }, this.roleOf(room, member)))
        }
        if (Object.keys(keys).length === 0) continue
        await this.api.reseal({ room, keys })
        resealed += 1
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) continue
        complete = false
        log.warn(`${room}: sealing its keys anew failed; tried again at the next start`, error)
      }
    }
    if (resealed > 0) log.info(`the keys of ${resealed} shared note(s) and folder(s) sealed anew, signed`)
    return complete
  }

  /**
   * Ends everything shared with someone, before the contact goes: their
   * access to this account's notes, and this account's copies of theirs, kept
   * as notes of its own.
   */
  async endWith(account: string): Promise<void> {
    for (const { docId, entry } of this.store.sharedEntries()) {
      try {
        if (entry.owner === account) {
          await this.detach(docId)
        } else if (!entry.owner) {
          const { members } = await this.api.members(docId)
          if (members.some((member) => member.account === account)) await this.revoke(docId, account)
        }
      } catch (error) {
        log.error(`ending the share of ${docId} failed`, error)
      }
    }
  }

  /**
   * Whether the files the note embeds or links travel with it - the owner's
   * choice, per note: everyone in it reads the same document. Null while it
   * was never chosen.
   */
  async attachmentsShared(docId: string): Promise<boolean | null> {
    return this.store.using(docId, async (handle) => {
      if (!(await handle.whenRemoteReady(this.options.syncTimeoutMs))) return null
      const value = handle.doc.getMap(NOTE_SHARE_FIELD).get('attachments')
      return typeof value === 'boolean' ? value : null
    })
  }

  async setAttachmentsShared(docId: string, shared: boolean): Promise<void> {
    const entry = this.store.entry(docId)
    if (!entry || entry.owner) throw new Error('Only the owner of a note decides whether its files go along.')
    await this.store.using(docId, async (handle) => {
      // Never into a document whose state is unknown, nor into one never written:
      // the file of a pristine note could no longer be seeded (invariant 18).
      if (!(await handle.whenRemoteReady(this.options.syncTimeoutMs)) || handle.pristine) {
        throw new Error('The server is not reachable.')
      }
      setAttachmentsShared(handle.doc, shared)
    })
    if (shared && !this.othersMayHaveWritten(docId)) this.options.approveFiles?.(docId)
    log.info(`${entry.path}: its files ${shared ? 'go along with it' : 'no longer go along with it'}`)
  }

  /** The files a note of this vault's links now go along with it - the folder sharing it says so; only while nobody else could write in it. */
  approveFilesOf(docId: string, folderId?: string): void {
    if (this.othersMayHaveWritten(docId) || (folderId !== undefined && this.options.roles.written?.(folderRoom(folderId)) === true)) return
    this.options.approveFiles?.(docId)
  }

  /** Whether anyone but this account may have written in the note - given it, or its folder, to write in. */
  othersMayHaveWritten(docId: string): boolean {
    const entry = this.store.entry(docId)
    if (entry?.folder && this.options.roles.written?.(folderRoom(entry.folder)) === true) return true
    return this.options.roles.written?.(docRoom(docId)) === true
  }

  /**
   * Shares a note of this vault. With history the person gets every epoch
   * key; without, the note moves to a new epoch and they get that key and a
   * snapshot of the note as it is now - the frames before it are deltas they
   * could not read anyway. `landing` is where it lands below their share
   * folder, folders included; by default its name.
   */
  async share(
    docId: string,
    account: string,
    role: ShareRole,
    withHistory: boolean,
    withAttachments?: boolean,
    landing?: string
  ): Promise<void> {
    // Kept open throughout, as for a link.
    const release = this.store.keep(docId)
    try {
      await this.giving(docId, () => this.shareKept(docId, account, role, withHistory, withAttachments, landing))
    } finally {
      release()
    }
  }

  /** Notes being given to someone just now: whether anyone else has one is asked only once that is through. */
  private readonly beingGiven = new Set<string>()
  /** Notes marked as shared whose giving failed, and the server could not be asked whether it took it after all. */
  private readonly unsure = new Set<string>()

  /** Gives a note to someone, by `give`. When that fails, its mark as shared goes again - unless others have the note. */
  async giving<T>(docId: string, give: () => Promise<T>): Promise<T> {
    this.beingGiven.add(docId)
    try {
      return await give()
    } catch (error) {
      this.beingGiven.delete(docId)
      if (this.store.isShared(docId)) await this.askWhoHasIt(docId)
      throw error
    } finally {
      this.beingGiven.delete(docId)
    }
  }

  /** Takes a note's mark as shared off if nobody has the note; asked again at the next connection where it cannot be now. */
  async askWhoHasIt(docId: string): Promise<void> {
    try {
      await this.refreshShared(docId)
      this.unsure.delete(docId)
    } catch {
      this.unsure.add(docId)
    }
  }

  /**
   * Marks a note as shared, and waits until the server holds that for this account's other devices - before it lets anyone
   * else read the note. Marked only afterwards, a device starting in between took its own note of that name, made while it was
   * off, for the same one and folded it into what others read by then (1.2.1): for a moment, or for as long as this device was
   * off once it lost its network there.
   */
  async markShared(docId: string): Promise<void> {
    this.store.share(docId, true)
    await this.devicesKnow()
  }

  /** Waits until this account's other devices can learn what the vault index says by now. */
  async devicesKnow(timeoutMs = this.options.syncTimeoutMs): Promise<void> {
    if (await this.store.whenIndexHeard(timeoutMs)) return
    throw new Error('Your other devices could not be told that this is shared, so nothing was shared. Try again in a moment.')
  }

  private async shareKept(
    docId: string,
    account: string,
    role: ShareRole,
    withHistory: boolean,
    withAttachments?: boolean,
    landing?: string
  ): Promise<void> {
    const at = Date.now()
    const entry = this.store.entry(docId)
    if (!entry || entry.deletedAt) throw new Error('This note is not synced yet.')
    if (entry.owner) throw new Error(`Only ${this.nameOf(entry.owner)} can share this note.`)
    const recipientKey = this.recipient(account, role)
    const handle = await this.store.handle(docId)
    // Without the room's current state there is nothing to hand over, and
    // without it on the server there is no room to share yet.
    if (!(await handle.whenRemoteReady(this.options.syncTimeoutMs))) throw new Error('The server is not reachable.')
    const title = await this.keys.sealTitle(docId, landing || titleOf(entry.path), recipientKey)
    const room = docRoom(docId)
    const wasWriter = this.roleOf(room, account) === 'write'
    // Before this share records a role: what the note holds is its owner's word only while nobody else could write in it.
    const ownWordOnly = !this.othersMayHaveWritten(docId)
    await this.markShared(docId)

    let since = 0
    for (let attempt = 0; ; attempt += 1) {
      const members = await this.api.members(docId)
      try {
        if (withHistory) {
          // Up to the epoch this account knows the note in, never the server's number alone: a key of an epoch the note
          // never reached opens what is written there once the person is gone (audit 5, M1).
          const upTo = Math.min(members.epoch, this.keys.epochFloor(room))
          const epochs = Array.from({ length: upTo + 1 }, (_value, index) => index)
          await this.api.share({
            docId,
            account,
            role,
            withHistory: true,
            keys: await this.keys.sealEpochKeys(docId, epochs, recipientKey),
            title
          })
          since = 0
        } else {
          const epoch = this.keys.nextEpoch(room, members.epoch)
          since = epoch
          const tie = await this.nextTie(docId)
          const next = { epoch, tie }
          const others = members.members.filter((member) => member.account !== account)
          const memberKeys = await this.memberKeys(others, { kind: 'note', docId })
          const rotationKeys: Record<string, string> = {}
          rotationKeys[account] = (await this.keys.sealEpochKeys(docId, [epoch], recipientKey, next))[String(epoch)]
          for (const [member, key] of memberKeys) {
            rotationKeys[member] = (await this.keys.sealEpochKeys(docId, [epoch], key, next))[String(epoch)]
          }
          // The note as far as the server's log goes - this device's own last
          // change acknowledged first. The server refuses it when frames
          // arrived meanwhile, and the loop tries again once they are in.
          await this.store.whenSent(docId, this.options.syncTimeoutMs)
          const raw = await this.keys.noteKeyUnder(docId, epoch, tie)
          if (!raw) throw new Error('The key of the shared folder is not here yet.')
          const key = await aesKey(raw)
          const { uptoSeq, update } = handle.startingState()
          const state = await this.keys.packAsOwner(room, epoch, Date.now(), update)
          const snapshot = await encrypt(key, state, snapshotAad(room, epoch))
          const rotation: Rotation = { epoch, keys: rotationKeys, snapshot: { uptoSeq, data: toBase64(snapshot) } }
          if (tie) rotation.folderEpoch = tie.epoch
          await this.api.share({ docId, account, role, withHistory: false, keys: {}, title, rotation })
          this.keys.moved(room, epoch)
        }
        break
      } catch (error) {
        if (error instanceof ApiError && error.status === 409 && attempt < STALE_RETRIES) {
          await delay(STALE_WAIT_MS)
          continue
        }
        throw error
      }
    }
    this.recordRole(room, account, role)
    this.recordSince(room, account, since)
    // Shared again to read, with history: the certificate they hold for the current epoch has to stop counting.
    if (wasWriter && role === 'read' && withHistory) await this.rotate(docId)
    // Again: another device may have found meanwhile that nobody had it yet.
    this.store.share(docId, true)
    if (withAttachments !== undefined && !handle.pristine) setAttachmentsShared(handle.doc, withAttachments)
    // Shared again, a writer's unclaimed link was claimed and its file of this vault sent to them (audit 2, H2):
    // once anyone else could write here, only links this account claimed take their files along.
    if (withAttachments && ownWordOnly) this.options.approveFiles?.(docId)
    if (ownWordOnly) await this.options.claimLinks?.(docId).catch((error: unknown) => log.warn(`${entry.path}: naming its links as this account's failed`, error))
    else log.info(`${entry.path}: someone else could write in it, so only the links this account claimed are its own`)
    log.info(
      `${entry.path}: shared with ${account} to ${role}, ${withHistory ? 'with' : 'without'} history${withAttachments ? ', with its files' : ''}`
    )
    this.options.marked?.({ kind: 'shared', at, docId, path: entry.path })
  }

  /**
   * Shares the notes a note links to along with it, with the same person and
   * choices - once: a link added later shares nothing by itself, because
   * nobody saw it listed. A note the person has already keeps the access and
   * place it has, and one shared before keeps its choice about its files,
   * which applies to everyone in it.
   */
  async shareLinked(
    notes: LinkedNote[],
    account: string,
    role: ShareRole,
    withHistory: boolean,
    withAttachments?: boolean
  ): Promise<{ shared: number; had: number; failed: number }> {
    const outcome = { shared: 0, had: 0, failed: 0 }
    for (const note of notes) {
      if (!note.docId) continue
      try {
        const { members } = await this.api.members(note.docId)
        if (members.some((member) => member.account === account)) {
          outcome.had += 1
          continue
        }
        const files = withAttachments !== undefined && (await this.attachmentsShared(note.docId)) === null ? withAttachments : undefined
        await this.share(note.docId, account, role, withHistory, files, note.title)
        outcome.shared += 1
      } catch (error) {
        log.warn(`${note.path}: sharing it along with the note that links to it failed`, error)
        outcome.failed += 1
      }
    }
    return outcome
  }

  /**
   * A contact confirmed anew after they replaced their keys: the keys they
   * hold of this account's notes are sealed anew to their new one - and the
   * epochs since the newest of them, which a replacement of this account's
   * left them out of (`KeyRing.epochsSince`) -, and each
   * note moves to a new epoch - whoever took their keys before could open
   * everything sealed to those, and opens nothing from here on. A note of a
   * shared folder moves on with the folder (`Folders.renewFor`).
   */
  async renewFor(account: string): Promise<void> {
    for (const { docId, entry } of this.store.allEntries()) {
      if (entry.owner || entry.deletedAt || (!entry.shared && !entry.folder)) continue
      const room = docRoom(docId)
      // Only what this account gave them, as `memberKeys`: the server's list alone had their new key sealed every note it named (audit 2, M11).
      if (this.options.roles.get(room, account) === null) continue
      let epochs: number[]
      try {
        const sealed = await this.api.sealedEpochs(room)
        epochs = this.keys.renewalEpochs(room, sealed.members[account] ?? [], sealed.epoch, this.sinceOf(room, account))
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) continue
        throw error
      }
      if (epochs.length === 0) continue
      const sealed = await this.keys.sealEpochKeys(docId, epochs, this.recipient(account, this.roleOf(room, account)))
      await this.api.reseal({ room, keys: { [account]: sealed } })
      if (!entry.folder) await this.rotate(docId)
      log.info(`${entry.path}: sealed anew to ${account.slice(0, 8)}'s new keys`)
    }
  }

  /** Takes access away and moves the note to an epoch the person never gets. */
  async revoke(docId: string, account: string): Promise<void> {
    const at = Date.now()
    const members = await this.api.members(docId)
    const staying = members.members.filter((member) => member.account !== account)
    let rotation: Rotation
    try {
      rotation = await this.rotationFor(docId, this.keys.nextEpoch(docRoom(docId), members.epoch), staying)
      this.keys.revoking(docRoom(docId), rotation.epoch)
      await this.api.revoke({ docId, account, rotation })
    } catch (error) {
      // The floor stands past the server's epoch: moved past it now, or nothing is written until a reconnect names it
      // (audit 8, M2) - and again until it went through (audit 9, L2). Taken by the server after all - the answer lost -,
      // the catch-up finds the note there and does nothing; failed before the floor rose, there is nothing to catch up.
      this.keys.refused(docRoom(docId))
      void this.catchUpRefused(docId)
      throw error
    }
    this.keys.moved(docRoom(docId), rotation.epoch)
    this.recordRole(docRoom(docId), account, null)
    log.info(`${this.store.entry(docId)?.path ?? docId}: access of ${account} revoked, now epoch ${rotation.epoch}`)
    // Nobody left to see a caret - but for whoever has the folder it is in.
    if (Object.keys(rotation.keys).length === 0) {
      if (!this.store.entry(docId)?.folder) this.store.share(docId, false)
      this.options.marked?.({ kind: 'share-ended', at, docId, path: this.store.entry(docId)?.path ?? docId })
    }
  }

  /** The note's next epoch, its key sealed for `members` and its links - with certificates for those recorded as writers. */
  private async rotationFor(docId: string, epoch: number, members: Array<{ account: string }>, exceptLink?: string): Promise<Rotation> {
    const tie = await this.nextTie(docId)
    const keys: Record<string, string> = {}
    for (const [member, key] of await this.memberKeys(members, { kind: 'note', docId }, exceptLink)) {
      keys[member] = (await this.keys.sealEpochKeys(docId, [epoch], key, { epoch, tie }))[String(epoch)]
    }
    const rotation: Rotation = { epoch, keys }
    if (tie) rotation.folderEpoch = tie.epoch
    return rotation
  }

  /** Notes being moved past an epoch the server went back from (`catchUpEpoch`). */
  private readonly catchingUp = new Set<string>()
  /** Notes moved past such an epoch in this run. */
  private readonly caughtUp = new Set<string>()

  /**
   * The server says a note of this account's is in an epoch below one this
   * account already knew it in - restored from a backup, or moved back to a key
   * someone who left still holds. Nothing is written under it (`KeyRing`); the
   * note moves on to an epoch past both, sealed to the members this account
   * recorded, and everyone writes again.
   */
  /** Whether it is past the floor now - caught up, or never behind; false when it could not be moved on, or waits. */
  async catchUpEpoch(docId: string, refused = false): Promise<boolean> {
    if (this.catchingUp.has(docId)) return false
    // Not while a rotation of it waits for the server's answer: started then, a catch-up took the revocation's place,
    // and the floor never reached it (audit 6, M2). Asked again whenever the server names an epoch below the floor.
    if (this.keys.rotating(docRoom(docId))) {
      log.info(`${this.store.entry(docId)?.path ?? docId}: a rotation of it waits for the server's answer; not caught up meanwhile`)
      return false
    }
    // Once a run: the server starts every catch-up, and each could move a note of a folder on by one (audit 5, L1). A
    // revocation refused is this device's own: each is someone's click, and a second one waited for a restart (audit 8, M2).
    if (!refused && this.caughtUp.has(docId)) {
      log.warn(`${this.store.entry(docId)?.path ?? docId}: the server went back below its epoch again; not moved on again before the next start`)
      return false
    }
    this.catchingUp.add(docId)
    try {
      const members = await this.api.members(docId)
      if (members.epoch >= this.keys.epochFloor(docRoom(docId))) return true
      await this.rotate(docId, true)
      // Once it went through: marked before, one request lost left the note unwritable until a restart (audit 6, L2).
      this.caughtUp.add(docId)
      log.info(`${this.store.entry(docId)?.path ?? docId}: moved on past the epoch the server went back from`)
      return true
    } catch (error) {
      log.error(`${this.store.entry(docId)?.path ?? docId}: moving it past the epoch the server went back from failed`, error)
      return false
    } finally {
      this.catchingUp.delete(docId)
    }
  }

  private stopped = false

  /** Nothing of it outlives the sync (invariant 26): a catch-up waiting for its next try ends here. */
  stop(): void {
    this.stopped = true
    if (this.expiryTimer !== null) window.clearInterval(this.expiryTimer)
    this.expiryTimer = null
  }

  /** A revocation refused: the note moved past the floor it raised, tried again until it went through (audit 9, L2). */
  private async catchUpRefused(docId: string): Promise<void> {
    for (const wait of [0, ...REFUSED_CATCH_UP_MS]) {
      if (wait > 0) await new Promise((resolve) => window.setTimeout(resolve, wait))
      if (this.stopped) return
      if (await this.catchUpEpoch(docId, true)) return
    }
    log.error(`${this.store.entry(docId)?.path ?? docId}: not moved on after the refused revocation; tried again at the next connection`)
  }

  /** The note to its next epoch, everyone keeping access - each with a certificate as recorded now. */
  private async rotate(docId: string, catchUp = false): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const members = await this.api.members(docId)
        const rotation = await this.rotationFor(docId, this.keys.nextEpoch(docRoom(docId), members.epoch, catchUp), members.members)
        await this.api.rotateNote({ docId, rotation })
        this.keys.moved(docRoom(docId), rotation.epoch)
        return
      } catch (error) {
        if (error instanceof ApiError && error.status === 409 && attempt < STALE_RETRIES) {
          await delay(STALE_WAIT_MS)
          continue
        }
        throw error
      }
    }
  }

  /**
   * Someone left a note of this account's: it is shared only while anyone else is still in it. The server names those given
   * the note itself, not those who have it by its folder: a folder's note whose giving to one more person failed lost its
   * mark, and with it what keeps a private note of that name out of it on another device (1.2.2).
   */
  async refreshShared(docId: string): Promise<void> {
    if (this.store.entry(docId)?.folder) return
    const { members, links } = await this.api.members(docId)
    // A note shared through a link alone is shared too: its guests see carets, and the owner theirs (1.1).
    if (members.length > 0 || (links ?? 0) > 0 || !this.store.isShared(docId)) return
    // On its way into a folder, its entry says so only once the server took it.
    const inFolder = await this.options.folderHas?.(docId)
    if (inFolder || this.beingGiven.has(docId) || this.store.entry(docId)?.folder) return
    if (this.store.isShared(docId)) {
      this.store.share(docId, false)
      log.info(`${this.store.entry(docId)?.path ?? docId}: nobody else has it any more; no longer shared`)
    }
  }

  /**
   * Changes what someone may do, and moves the note to a new epoch whose key
   * carries their certificate or not. A reader's certificate for the current
   * epoch would let them go on writing, and nobody could tell; a writer's is
   * there before the server lets them write.
   */
  async setRole(docId: string, account: string, role: ShareRole): Promise<void> {
    this.recordRole(docRoom(docId), account, role)
    if (role === 'read') await this.api.setRole({ docId, account, role })
    await this.rotate(docId)
    if (role === 'write') await this.api.setRole({ docId, account, role })
  }

  async incoming(): Promise<IncomingShare[]> {
    return (await this.api.incoming()).shares
  }

  /** Adds a note someone shared into this vault. */
  async accept(share: IncomingShare, announce = true): Promise<TFile | null> {
    const title = (await this.keys.openTitle(share.docId, share.title, share.owner)) || 'Shared note'
    const file = await this.store.acceptShare(
      { docId: share.docId, owner: share.owner, role: share.role, title },
      this.options.folder()
    )
    if (!file) return null
    await this.api.accept({ docId: share.docId, vaultId: this.keys.vaultId })
    log.info(`${file.path}: shared by ${share.owner} to ${share.role}, added`)
    if (announce) {
      new Notice(
        `${this.nameOf(share.owner)} shared "${file.basename}" with you${share.role === 'read' ? ' to read' : ''}. It is in ${file.path}.`,
        10_000
      )
    }
    return file
  }

  /**
   * Accepts everything waiting, if this vault may do so without asking.
   * Returns how many are still waiting. A note shared with the notes it links
   * to announces each of them separately; one pass at a time takes them all,
   * each once, and a pass asked for meanwhile runs after it.
   */
  checkIncoming(): Promise<number> {
    if (this.incomingQueued) return this.incomingQueued
    const queued = this.incomingRunning.then(() => {
      this.incomingQueued = null
      return this.acceptWaiting()
    })
    this.incomingQueued = queued
    this.incomingRunning = queued.catch(() => 0)
    return queued
  }

  private async acceptWaiting(): Promise<number> {
    const waiting = await this.incoming()
    if (!this.options.autoAccept()) return waiting.length
    const added = new Map<string, TFile[]>()
    for (const share of waiting) {
      // Not a contact here yet - the device that made the contact has not passed its record on:
      // taken in under a plain name, with keys that do not open, the share stayed empty. It
      // waits for the record (`Contacts.onKnown`).
      if (!this.knowsSigner(share.owner)) {
        log.info(`${share.docId}: shared by ${share.owner.slice(0, 8)}, whose keys this device does not know yet; taken in once it does`)
        continue
      }
      try {
        const file = await this.accept(share, waiting.length === 1)
        if (file) added.set(share.owner, [...(added.get(share.owner) ?? []), file])
      } catch (error) {
        log.error(`accepting ${share.docId} failed`, error)
      }
    }
    if (waiting.length === 1) return 0
    for (const [owner, files] of added) {
      const what = files.length === 1 ? `"${files[0]?.basename}"` : `${files.length} notes`
      new Notice(`${this.nameOf(owner)} shared ${what} with you. ${files.length === 1 ? 'It is' : 'They are'} in ${this.options.folder()}.`, 10_000)
    }
    return 0
  }

  async onNotify(kind: NotifyKind, notice: ShareNotice): Promise<void> {
    switch (kind) {
      case 'share-added': {
        const waiting = await this.checkIncoming()
        if (waiting > 0) {
          new Notice(`${this.nameOf(notice.owner)} shared a note with you. Run "Notes shared with me" to add it to this vault.`, 10_000)
        }
        return
      }
      case 'share-changed': {
        const entry = this.store.entry(notice.docId)
        if (notice.role && entry?.owner) {
          this.store.setShareRole(notice.docId, notice.role)
          new Notice(`${this.nameOf(notice.owner)} changed your access to a shared note: you can now ${notice.role === 'read' ? 'only read' : 'edit'} it.`)
        } else if (entry && !entry.owner && !entry.deletedAt) {
          await this.refreshShared(notice.docId)
        }
        return
      }
      case 'share-removed':
        await this.onRevoked(docRoom(notice.docId))
        return
    }
  }

  /**
   * The server says a share ended - revoked, detached on another device, or its
   * owner's account removed. It says so twice, as a message and as a notice, and
   * for a folder's notes once more with the folder: one of them announces it.
   */
  async onRevoked(room: string): Promise<void> {
    const docId = roomSubject(room)
    const entry = this.store.entry(docId)
    if (!entry?.owner || entry.deletedAt) return
    const first = !this.ending.has(docId) && !this.detaching.has(docId)
    const file = await this.endShare(docId)
    if (!first || (entry.folder && this.options.folderOver?.(entry.folder))) return
    new Notice(
      `The share of "${titleOf(entry.path)}" with ${this.nameOf(entry.owner)} ended${endedBecause(this.endReason(docId), this.nameOf(entry.owner))}.${file ? ' Your copy is kept as a note of your own, with its history.' : ''}`,
      12_000
    )
  }

  /** Why the share of a note ended, as the server kept it; undefined when it did not say. */
  endReason(docId: string): ForkReason | undefined {
    return this.endReasons.get(docId)
  }

  /**
   * Asks the server which notes and folders shared with this account belong to a vault its owner deleted (0.9.41).
   * Each goes on for everyone in it until the vault's week is over: only shown, nothing decided by it.
   */
  async checkOwnerVaults(): Promise<void> {
    let rooms: OwnerVaultDeleted[]
    try {
      rooms = (await this.api.ownerVaultsDeleted()).rooms
    } catch (error) {
      // A server before 0.9.41 knows no such question; unreachable, it is asked on the next connection.
      log.debug(`asking about owners' deleted vaults failed: ${error instanceof Error ? error.message : String(error)}`)
      return
    }
    const valid = (rooms ?? []).filter(
      (each) => typeof each.room === 'string' && typeof each.owner === 'string' && Number.isFinite(each.deletedAt) && Number.isFinite(each.purgeAt)
    )
    const before = this.ownerDeleted
    this.ownerDeleted = new Map(valid.map((each) => [each.room, each]))
    const news = valid.filter((each) => before.get(each.room)?.deletedAt !== each.deletedAt)
    if (news.length > 0) {
      log.info(`${news.length} note(s) or folder(s) shared with this account belong to a vault its owner deleted; they go on until it is cleared`)
      this.options.ownerVaultNews?.(news)
    }
    if (news.length > 0 || before.size !== this.ownerDeleted.size) this.options.ownerVaultsChanged?.()
  }

  /** Whether the owner of a note shared with this account deleted the vault it is in - its own share's, or its folder's. */
  ownerVaultDeleted(docId: string): OwnerVaultDeleted | null {
    const own = this.ownerDeleted.get(docRoom(docId))
    if (own) return own
    const folder = this.store.entry(docId)?.folder
    return folder ? (this.ownerDeleted.get(folderRoom(folder)) ?? null) : null
  }

  /** This account leaves a share by deleting its copy. */
  async leave(docId: string): Promise<void> {
    this.keys.forgetShared(docId)
    try {
      await this.api.leave(docId)
    } catch (error) {
      log.error(`leaving the share of ${docId} failed`, error)
    }
  }

  /** Leaves a share but keeps the note, as one of this vault's own with the history this account could read. */
  async detach(docId: string): Promise<TFile | null> {
    const entry = this.store.entry(docId)
    if (!entry?.owner) throw new Error('This note is already yours.')
    // The server's word that the share ended can come before its answer; the dialog that asked says so itself.
    this.detaching.add(docId)
    try {
      await this.api.detach(docId)
      return await this.endShare(docId)
    } finally {
      this.detaching.delete(docId)
    }
  }

  /**
   * Shares that ended while this device was away. A fork another device of
   * this account made but could not report is reported here.
   */
  async checkEnded(): Promise<number> {
    const { forks } = await this.api.forks()
    let forked = 0
    for (const fork of forks) {
      const entry = this.store.entry(fork.docId)
      const again = entry?.deletedAt ? undefined : entry?.carriedOn?.at(-1)
      try {
        if (entry?.deletedAt && entry.forkedTo) await this.api.forkDone(fork.docId, entry.forkedTo, fork.endedAt)
        // Carried on, which the server never heard, and shared with this account again since: that share stands.
        else if (again && (await this.mayRead(fork.docId))) await this.api.forkDone(fork.docId, again, fork.endedAt)
        else if (entry?.owner && (await this.endShare(fork.docId))) forked += 1
      } catch (error) {
        log.error(`carrying on the ended share of ${fork.docId} failed`, error)
      }
    }
    return forked
  }

  private async mayRead(docId: string): Promise<boolean> {
    try {
      await this.api.members(docId)
      return true
    } catch (error) {
      if (error instanceof ApiError && (error.status === 403 || error.status === 404)) return false
      throw error
    }
  }

  /**
   * The share of a note someone else owns ended. The note carries on as one
   * of this vault's own, at the same path: with every change this account
   * could read - what the server kept, and what this device kept itself - and
   * whatever this device had not sent yet. A second device of the account
   * finds the first one's note and adds what it held to it.
   */
  endShare(docId: string): Promise<TFile | null> {
    const running = this.ending.get(docId)
    if (running) return running
    const ending = this.carryOn(docId, () => {
      if (this.ending.get(docId) === ending) this.ending.delete(docId)
    })
    this.ending.set(docId, ending)
    return ending
  }

  /**
   * `over` once the note carries on here, before the server is told: shared again and ended again while that word was on its
   * way, the second end was taken for the first and dropped, and the note given after it stood still until a restart.
   */
  private async carryOn(docId: string, over: () => void): Promise<TFile | null> {
    try {
      const done = await this.carryOnHere(docId)
      over()
      if (done?.tell) await done.tell()
      return done?.file ?? null
    } finally {
      over()
    }
  }

  private async carryOnHere(docId: string): Promise<{ file: TFile | null; tell?: () => Promise<void> } | null> {
    const entry = this.store.entry(docId)
    if (!entry?.owner || entry.deletedAt) return null
    let kept: ForkResponse | null = null
    try {
      kept = await this.api.fork(docId)
    } catch (error) {
      // Nothing kept - the note was never accepted. What this device holds is
      // all there is. Unreachable is another matter: the kept history may
      // still come, so the fork waits for it.
      if (!(error instanceof ApiError) || error.status !== 404) throw error
    }
    const before = kept?.forkedTo ? this.store.entry(docId)?.carriedOn?.includes(kept.forkedTo) : kept && this.carriedOut.get(docId) === kept.endedAt
    if (before) {
      // Of an end before, carried on already, by another device of the account perhaps - or by this one, which the server has not
      // heard yet. Shared again since, the note stays; ended again with nothing kept of it, it is not that one's.
      if (await this.mayRead(docId)) return null
      kept = null
    }
    const target = kept?.forkedTo ?? (await this.store.nextDocId(entry.path))
    if (kept?.reason) this.endReasons.set(docId, kept.reason)
    log.info(
      `${entry.path}: share with ${entry.owner} ended (${kept?.reason ?? 'nothing kept on the server'})${kept?.forkedTo ? ', another device forked it already' : `, ${kept?.log?.frames.length ?? 0} kept change(s)`}`
    )
    if (!kept?.forkedTo) await this.importHistory(docId, target, kept)
    const at = Date.now()
    const file = await this.store.forkInto(docId, target)
    if (kept) this.carriedOut.set(docId, kept.endedAt)
    this.options.letFilesGo?.()
    // Before anything else is waited for: shared again by then, the keys are the new share's.
    this.keys.forgetShared(docId)
    // On the note it carries on as: the old one's history ends here.
    if (!kept?.forkedTo) this.options.marked?.({ kind: 'share-ended', at, docId: target, path: entry.path })
    if (!kept || kept.forkedTo) return { file }
    const { endedAt } = kept
    const tell = async (): Promise<void> => {
      await this.api.forkDone(docId, target, endedAt).catch((error: unknown) => {
        log.warn(`reporting the fork of ${docId} failed; it is reported on the next start`, error)
      })
    }
    return { file, tell }
  }

  /** Fills the new note with the old one's history, each change under its author's time. */
  private async importHistory(docId: string, target: string, kept: ForkResponse | null): Promise<void> {
    const changes = new Map<string, HistoryEntry>()
    for (const change of kept?.log ? await this.readKept(docId, kept) : []) changes.set(entryKey(change), change)
    for (const change of await this.store.historyOf(docId)) changes.set(entryKey(change), change)
    const ordered = Array.from(changes.values()).sort((a, b) => a.authorTs - b.authorTs)
    // Unsent edits, and anything else the history lacks, as one last change.
    const local = await this.store.localState(docId)
    const rest = local ? missingFrom(ordered, local) : null
    if (rest) ordered.push({ authorTs: Date.now(), update: rest })
    if (ordered.length === 0) return

    const room = docRoom(target)
    const key = await aesKey(await this.keys.ownDocKey(target, 0))
    const frames: Array<{ epoch: number; data: string }> = []
    // Signed as this account's: the new note is its own, whoever wrote what it carries on.
    for (const change of ordered) {
      const packed = await this.keys.packAsOwner(room, 0, change.authorTs, change.update)
      frames.push({ epoch: 0, data: toBase64(await encrypt(key, packed, frameAad(room, 0))) })
    }
    try {
      await this.api.importFrames(room, this.keys.vaultId, { frames })
    } catch (error) {
      // Another device of this account forked into the same note a moment
      // earlier. `forkInto` adds what this one holds.
      if (!(error instanceof ApiError) || error.status !== 409) throw error
    }
  }

  /** What the server kept, decrypted with the keys it kept alongside. */
  private async readKept(docId: string, kept: ForkResponse): Promise<HistoryEntry[]> {
    const room = docRoom(docId)
    // Checked against the owner this vault recorded, not the one the server says it kept:
    // naming another contact let what that contact signed become this account's own note.
    const owner = this.store.entry(docId)?.owner ?? kept.owner
    const crypto = this.keys.endedDocCrypto(docId, kept.keys, kept.folder, owner)
    // Only what the live note would have taken: a frame no writer signed does not become this account's own.
    const open = async (kind: 'frame' | 'snapshot', seq: number, epoch: number, data: string, aad: string): Promise<HistoryEntry | null> => {
      try {
        const key = await crypto.key(epoch)
        if (!key) return null
        const change = unpackFrame(await decrypt(key, fromBase64(data), aad))
        if (!change || (await crypto.check(kind, seq, epoch, change)) !== 'ok') {
          log.warn(`${docId}: a kept ${kind} #${seq} is not signed by someone who could write there; left out`)
          return null
        }
        return change
      } catch (error) {
        log.warn(`a kept change of ${docId} could not be read`, error)
        return null
      }
    }
    const changes: HistoryEntry[] = []
    const snapshot = kept.log?.snapshot
    if (snapshot) {
      const change = await open('snapshot', snapshot.uptoSeq, snapshot.epoch, snapshot.data, snapshotAad(room, snapshot.epoch))
      if (change) changes.push(change)
    }
    for (const frame of kept.log?.frames ?? []) {
      const change = await open('frame', frame.seq, frame.epoch, frame.data, frameAad(room, frame.epoch))
      if (change) changes.push(change)
    }
    return changes
  }
}

/** What `state` holds beyond the changes, or null if nothing. */
function missingFrom(changes: HistoryEntry[], state: Uint8Array): Uint8Array | null {
  const replayed = new Y.Doc()
  const local = new Y.Doc()
  try {
    for (const change of changes) Y.applyUpdate(replayed, change.update)
    Y.applyUpdate(local, state)
    const before = Y.encodeStateAsUpdate(replayed)
    const rest = Y.encodeStateAsUpdate(local, Y.encodeStateVector(replayed))
    Y.applyUpdate(replayed, rest)
    const after = Y.encodeStateAsUpdate(replayed)
    return before.length === after.length && before.every((byte, index) => byte === after[index]) ? null : rest
  } finally {
    replayed.destroy()
    local.destroy()
  }
}
