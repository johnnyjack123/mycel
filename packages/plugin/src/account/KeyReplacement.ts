import * as Y from 'yjs'
import {
  INDEX_FIELD,
  folderRoom,
  frameAad,
  roomKind,
  roomSubject,
  snapshotAad,
  type FolderTie,
  type IndexEntry,
  type RewriteRequest,
  type Rotation,
  type WholeLogResponse
} from '@mycel/shared'
import { decrypt, encrypt, fromBase64, recertifyFrame, toBase64, unpackFrame, type Bytes, type OpenedFrame } from '@mycel/shared/crypto'
import { ApiError, type ConnectApi } from './api.js'
import { KeyRing, type Recipient } from './KeyRing.js'
import type { OpenVault, PreviousKeys, SecretStore, Unlocked } from './Session.js'
import { AccountSettings } from '../sync/AccountSettings.js'
import { AttachmentIndex } from '../sync/AttachmentIndex.js'
import { BlobMissing, Blobs } from '../sync/Blobs.js'
import { LockSeal, VaultLockedError, lockNonce, takeVaultLock, type HeldLock } from '../sync/VaultLock.js'
import type { RoomCrypto } from '../sync/VaultSocket.js'
import type { OpenLocalStore } from '../sync/DocHandle.js'
import { log } from '../log.js'

// Replacing every key of the account (`docs/PHASE8.md`, S2), the part after the
// server took the new ones: every room the account owns, in every vault, written
// anew in place under the new keys - every frame at its seq, every snapshot,
// every key a member holds -, and every file uploaded anew under the new key and
// the old content let go of. Nothing on the server opens with the keys before
// afterwards. Under the vault's lock; whichever device of the account gets there
// does it, and one that broke off is taken up where it stopped: a room already
// written anew is marked, and a room a crash left half written is read with both
// kinds of keys.
//
// Only what the keys before vouch for is signed anew: the account's own frames
// with its new signing key, a writer's with a new certificate over the key they
// signed with. Whatever no signature holds for was dropped by every device
// anyway and becomes an empty change; whatever no key opens, or no device takes
// yet, keeps its bytes - never thrown away, and never a reason to stop: a
// replacement that stops is carried on at every start before anything syncs.

const RETRIES = 5
const ORDER = ['set', 'idx', 'fld', 'doc']

export interface ReplacementProgress {
  vault: string
  what: 'notes' | 'files'
  done: number
  of: number
}

/** Stops the replacement: nothing that was written is undone, and it goes on from there next time. */
export class KeyReplacementError extends Error {}

interface Rings {
  before: KeyRing
  after: KeyRing
}

/** `unreadable`: keys of its epoch are here and open nothing of it (`unopened`), or no device takes it (`untaken`). */
type Opened = { ok: true; frame: OpenedFrame } | { ok: false; authorTs: number; unreadable?: 'unopened' | 'untaken' }

/** The keys the replacement reads with are never kept on the device. */
function memoryStore(): SecretStore {
  const values = new Map<string, string>()
  return {
    load: (key) => values.get(key) ?? null,
    save: (key, value) => {
      if (value === null) values.delete(key)
      else values.set(key, value)
    }
  }
}

const EMPTY_UPDATE = Y.encodeStateAsUpdate(new Y.Doc())

export class KeyReplacement {
  /** The folder the server names for a note room no index of this vault names (`room`). */
  private readonly unnamed = new Map<string, string | null>()
  private named: (docId: string) => boolean = () => false
  /** Whether this device holds its own copy of the vault index being written anew (`localRecords`). */
  private ownIndex = false

  constructor(
    private readonly api: ConnectApi,
    private readonly unlocked: Unlocked,
    private readonly vaults: OpenVault[],
    private readonly options: {
      device: string
      progress?: (progress: ReplacementProgress) => void
      /** The databases of a vault this device syncs, to read its own copy of the settings and the index; null for others. */
      local?: (vaultId: string) => OpenLocalStore | null
    }
  ) {}

  /**
   * This device's own copy of a vault's settings and index, as it last synced them. The server hands over the logs
   * whole, and every item of an earlier state opens and is signed: given the settings as they stood before a revocation,
   * or the index before a note left a folder, the replacement sealed every new key of the note to the person they no
   * longer reach (audit 6, H1). Taken together with this copy, what was decided since stands. Read into documents of
   * its own: nothing of the records changes (opening adds no more than an empty update, and only for a vault whose
   * databases this Obsidian vault holds).
   */
  private async localRecords(vaultId: string): Promise<{ settings: Uint8Array | null; index: Uint8Array | null }> {
    const open = this.options.local?.(vaultId) ?? null
    if (!open) return { settings: null, index: null }
    const read = async (name: string): Promise<Uint8Array | null> => {
      const doc = new Y.Doc()
      const store = open(name, doc)
      try {
        await store.whenSynced
        return doc.store.clients.size > 0 ? Y.encodeStateAsUpdate(doc) : null
      } finally {
        await store.destroy()
        doc.destroy()
      }
    }
    return { settings: await read(`mycel/${vaultId}/set`), index: await read(`mycel/${vaultId}/idx`) }
  }

  private get previous(): PreviousKeys {
    const previous = this.unlocked.previous
    if (!previous) throw new KeyReplacementError('No replacement of the keys is under way.')
    return previous
  }

  /** Every vault written anew. Throws `KeyReplacementError` for what stops it - another device at it, a member who is no contact. */
  async run(): Promise<void> {
    const previous = this.previous
    for (const vault of this.vaults) {
      const before = previous.vaultKeys.get(vault.vaultId)
      if (before) await this.vault(vault, before)
    }
  }

  private async vault(vault: OpenVault, keyBefore: Bytes): Promise<void> {
    const previous = this.previous
    const signingBefore = { privateKey: this.unlocked.signing.privateKey, publicKey: previous.signingPublicKey }
    const rings: Rings = {
      before: new KeyRing({ ...vault, key: keyBefore }, { ...this.unlocked, signing: signingBefore }, this.api, memoryStore()),
      after: new KeyRing(vault, this.unlocked, this.api, memoryStore())
    }
    // Only the account's own rooms are written anew, and its folders' keys derive from its vault key.
    for (const ring of Object.values(rings)) ring.setFolderOwnership(() => true)
    // Which folder each note is in, as the index says - rewritten before the notes: the server's tie alone chose a
    // note's new key, and could have a private note written under a key a folder's member holds (audit 2, M12). A room
    // the index does not name holds nothing of this vault's: a folder's writer made it in the folder - a note of theirs
    // the owner's devices had not mirrored yet, or one made only to stop this. It is the folder's, as the server says;
    // taken for a disagreement, it stopped the replacement for good (audit 4, H1).
    let entries: Y.Map<IndexEntry> | null = null
    this.named = (docId) => entries?.has(docId) === true
    const folderOf = (docId: string): string | null => (this.named(docId) ? (entries?.get(docId)?.folder ?? null) : (this.unnamed.get(docId) ?? null))
    for (const ring of Object.values(rings) as KeyRing[]) ring.setNoteFolders(folderOf)
    const lock = await this.lock(vault, rings.after)
    try {
      const rooms = (await this.api.ownedRooms(vault.vaultId)).rooms
      rooms.sort((a, b) => ORDER.indexOf(roomKind(a.room) ?? '') - ORDER.indexOf(roomKind(b.room) ?? ''))
      const local = await this.localRecords(vault.vaultId)
      this.ownIndex = local.index !== null
      // Which notes are this vault's is the index's to say: without it every note would be one no index names, and the
      // server's folder for it would count (audit 5, H1). Files go by it too - an empty index purges every content.
      if (rooms.some(({ room }) => roomKind(room) === 'doc') && !rooms.some(({ room }) => roomKind(room) === 'idx') && !this.ownIndex) {
        throw new KeyReplacementError(`${vault.name}: the server lists no index of this vault; nothing of it was written anew`)
      }
      let settings: AccountSettings | null = null
      let index: Y.Doc | null = null
      const withOwn = (doc: Y.Doc | null, own: Uint8Array | null): Y.Doc | null => {
        if (!own) return doc
        const merged = doc ?? new Y.Doc()
        Y.applyUpdate(merged, own)
        return merged
      }
      // What this device holds counts from the start: a room the server leaves out still names its notes.
      if (local.settings) {
        settings = new AccountSettings()
        Y.applyUpdate(settings.doc, local.settings)
      }
      if (local.index) {
        index = withOwn(null, local.index)
        entries = index?.getMap<IndexEntry>(INDEX_FIELD) ?? null
      }
      let done = 0
      for (const { room } of rooms) {
        if (!lock.active) throw new KeyReplacementError('The vault lock ended before the vault was written anew.')
        const kind = roomKind(room)
        const doc = await this.room(room, rings, lock.id, settings, kind === 'set' || kind === 'idx')
        if (kind === 'set' && doc) {
          settings = new AccountSettings()
          Y.applyUpdate(settings.doc, Y.encodeStateAsUpdate(doc))
          if (local.settings) Y.applyUpdate(settings.doc, local.settings)
        }
        if (kind === 'idx' && doc) {
          index = withOwn(doc, local.index)
          entries = index?.getMap<IndexEntry>(INDEX_FIELD) ?? null
        }
        done += 1
        this.options.progress?.({ vault: vault.name, what: 'notes', done, of: rooms.length })
      }
      if (index) await this.files(vault, rings, index)
      log.info(`${vault.name}: written anew under the new keys, ${rooms.length} room(s)`)
    } finally {
      await lock.release()
    }
  }

  private async lock(vault: OpenVault, after: KeyRing): Promise<HeldLock> {
    const sealed = await new LockSeal(after.settingsCrypto(), vault.vaultId).seal({
      what: 'the vault, written anew under replaced keys',
      device: this.options.device,
      nonce: lockNonce(),
      scope: { kind: 'vault' }
    })
    try {
      return await takeVaultLock(this.api, vault.vaultId, 'replace', sealed, (why) => log.warn(`the replacement's vault lock ended: ${why}`))
    } catch (error) {
      if (error instanceof VaultLockedError) {
        throw new KeyReplacementError('The vault is locked - by another device of yours writing it anew, or by one that stopped a moment ago. Try again in two minutes.')
      }
      throw error
    }
  }

  private cryptoOf(ring: KeyRing, room: string): RoomCrypto {
    switch (roomKind(room)) {
      case 'idx':
        return ring.indexCrypto()
      case 'set':
        return ring.settingsCrypto()
      case 'fld':
        return ring.folderRoomCrypto(roomSubject(room), null)
      default:
        return ring.noteCrypto(roomSubject(room), { owned: true, folder: true, owner: null })
    }
  }

  /**
   * One room written anew - or, written already, only read. With `keep`, its
   * document as everything in it builds it: the settings and the index are
   * needed further on.
   */
  private async room(room: string, rings: Rings, lockId: string, settings: AccountSettings | null, keep: boolean): Promise<Y.Doc | null> {
    const previous = this.previous
    const crypto = { before: this.cryptoOf(rings.before, room), after: this.cryptoOf(rings.after, room) }
    for (let attempt = 0; ; attempt += 1) {
      const whole = await this.api.wholeLog(room)
      if (roomKind(room) === 'doc') {
        const docId = roomSubject(room)
        for (const ring of [rings.before, rings.after]) ring.standsIn(room, whole.epoch)
        if (!this.named(docId)) {
          this.unnamed.set(docId, whole.folder ?? null)
          if (attempt === 0) log.warn(`${room}: no index of this vault names it; written anew as ${whole.folder ? `the folder ${whole.folder}'s` : 'it is'}`)
        }
      }
      const written = whole.rewrittenBy === previous.id
      const doc = keep ? new Y.Doc() : null
      const request: RewriteRequest = {
        replacement: previous.id,
        lockId,
        headSeq: whole.headSeq,
        epoch: whole.epoch,
        frames: [],
        snapshots: [],
        keys: {}
      }
      const snapshots = []
      for (const snapshot of whole.snapshots) {
        const aad = snapshotAad(room, snapshot.epoch)
        snapshots.push({ snapshot, aad, opened: await this.open(room, crypto, 'snapshot', snapshot.uptoSeq, snapshot.epoch, snapshot.data, aad) })
      }
      const frames = []
      for (const frame of whole.frames) {
        const aad = frameAad(room, frame.epoch)
        frames.push({ frame, aad, opened: await this.open(room, crypto, 'frame', frame.seq, frame.epoch, frame.data, aad) })
      }
      // An item no key of its epoch opens is nobody's readable content: bytes pushed by anyone who may write, damaged on
      // the server's disk - or sealed under the key of a tie the server named wrongly. Its bytes go on as they are:
      // unreadable before and after, nothing emptied should the tie be wrong, and nothing to stop at. Emptied, a wrong
      // tie lost the epoch (audit 2, H4); stopped at, a writer's garbage as an epoch's only item stopped the
      // replacement, and all sync, for good (audit 3, H3).
      const kept = (kind: string, seq: number, epoch: number, opened: Opened): boolean => {
        if (opened.ok || !opened.unreadable) return false
        const why = opened.unreadable === 'untaken' ? `is tied by the server to a folder this vault does not have the note in, in epoch ${epoch}` : `opens with no key of epoch ${epoch}`
        log.warn(`${room}: ${kind} #${seq} ${why}; its bytes are kept as they are`)
        return true
      }
      for (const { snapshot, aad, opened } of snapshots) {
        if (doc && opened.ok) Y.applyUpdate(doc, opened.frame.update)
        if (written) continue
        const data = kept('snapshot', snapshot.uptoSeq, snapshot.epoch, opened) ? snapshot.data : await this.seal(rings.after, crypto.after, room, snapshot.epoch, opened, aad)
        request.snapshots.push({ uptoSeq: snapshot.uptoSeq, data })
      }
      for (const { frame, aad, opened } of frames) {
        if (doc && opened.ok) Y.applyUpdate(doc, opened.frame.update)
        if (written) continue
        const data = kept('frame', frame.seq, frame.epoch, opened) ? frame.data : await this.seal(rings.after, crypto.after, room, frame.epoch, opened, aad)
        request.frames.push({ seq: frame.seq, data })
      }
      if (roomKind(room) === 'idx' && !this.ownIndex) {
        // Without a copy of its own, every item of the index opened and signed, or the replacement cannot tell this vault's
        // notes from anyone's: a server damaging one of them made every note one no index names (audit 5, H1). With one,
        // an item that does not open keeps its bytes, as any other: a frame damaged on the server's disk stopped every
        // device for good (audit 6, L3).
        const missing = [...snapshots.map((item) => item.opened), ...frames.map((item) => item.opened)].filter((opened) => !opened.ok).length
        if (missing > 0) throw new KeyReplacementError(`${room}: ${missing} item(s) of the vault index do not open or are signed by nobody, and this device holds no copy of it; nothing of the notes was written anew`)
      }
      if (written) return doc
      if (roomKind(room) === 'doc') await this.sameTies(room, whole, rings, [...snapshots.map((item) => item.snapshot.epoch), ...frames.map((item) => item.frame.epoch)])
      await this.sealKeys(room, whole, rings.after, settings, request)
      try {
        await this.api.rewrite(room, request)
        return doc
      } catch (error) {
        // Something moved meanwhile - a member wrote, the folder moved on: read it again.
        if (error instanceof ApiError && error.status === 409 && attempt < RETRIES) continue
        throw error
      }
    }
  }

  /**
   * A note is written anew under the folder epochs it was read under: the same tie for every epoch in both rings - the
   * folder's membership does not change with the keys. The server's word for the new ring alone had a private note
   * rewritten under a key a folder's member holds (audit 2, M12). Where the server ties the epoch the note is in to a
   * folder the index does not have it in, nothing of that epoch is read (`open`, verdict `unknown`): its items keep their
   * bytes, and the epoch after it is sealed to nobody (`sealKeys`). Stopped at, it stopped every device (audit 4, H1).
   */
  private async sameTies(room: string, whole: WholeLogResponse, rings: Rings, epochs: number[]): Promise<void> {
    const docId = roomSubject(room)
    for (const epoch of new Set([...epochs, whole.epoch])) {
      const before = await rings.before.ownNoteTie(docId, epoch)
      const after = await rings.after.ownNoteTie(docId, epoch)
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        throw new KeyReplacementError(`${room}: the server names another folder epoch for epoch ${epoch} than before; nothing of it was changed`)
      }
    }
  }

  /**
   * An item of the log, opened with the new keys or those before - a room a
   * crash left half written has both - and checked by the keys that opened it.
   */
  private async open(
    room: string,
    crypto: { before: RoomCrypto; after: RoomCrypto },
    kind: 'frame' | 'snapshot',
    seq: number,
    epoch: number,
    data: string,
    aad: string
  ): Promise<Opened> {
    let keyed = false
    for (const which of [crypto.after, crypto.before]) {
      const key = await which.key(epoch)
      if (!key) continue
      keyed = true
      let plaintext: Bytes
      try {
        plaintext = await decrypt(key, fromBase64(data), aad)
      } catch {
        continue
      }
      const frame = unpackFrame(plaintext)
      const verdict = frame ? await which.check(kind, seq, epoch, frame) : 'forged'
      if (verdict === 'unknown') {
        // No device takes it now - tied by the server to a folder the index does not have the note in (audit 2, M9) -,
        // and none would once it was certified anew: its bytes go on as they are.
        return { ok: false, authorTs: 0, unreadable: 'untaken' }
      }
      if (verdict === 'ok' && frame) return { ok: true, frame }
      log.warn(`${room}: ${kind} #${seq} is signed by nobody who may write there; it goes on as an empty change`)
      return { ok: false, authorTs: frame?.authorTs ?? 0 }
    }
    // The epoch's keys are here and open nothing: bytes nobody sealed - pushed by anyone who may write,
    // or damaged on the server's disk. Every device drops such a frame; stopping at it here stopped the
    // replacement on every start, and with it all sync (audit 2, H4). Its bytes are kept as they are.
    if (keyed) return { ok: false, authorTs: 0, unreadable: 'unopened' }
    throw new KeyReplacementError(`${room}: no key opens ${kind} #${seq}; nothing of it was changed`)
  }

  /** An item sealed anew: this account's signed anew, a writer's certified anew, anything else as an empty change of its own. */
  private async seal(ring: KeyRing, crypto: RoomCrypto, room: string, epoch: number, opened: Opened, aad: string): Promise<string> {
    const key = await crypto.key(epoch)
    if (!key) throw new KeyReplacementError(`${room}: no new key for epoch ${epoch}`)
    let plaintext: Bytes
    if (!opened.ok) {
      plaintext = await ring.packAsOwner(room, epoch, opened.authorTs, EMPTY_UPDATE)
    } else if (opened.frame.author === ring.accountId) {
      plaintext = await ring.packAsOwner(room, epoch, opened.frame.authorTs, opened.frame.update)
    } else {
      const cert = opened.frame.cert
      if (!cert) throw new KeyReplacementError(`${room}: a writer's frame without a certificate passed`)
      plaintext = recertifyFrame(opened.frame, await ring.certFor(room, epoch, opened.frame.author, cert.signingKey))
    }
    return toBase64(await encrypt(key, plaintext, aad))
  }

  /** Every key a member holds sealed anew, and - for a room others write in - the next epoch sealed to each member. */
  private async sealKeys(room: string, whole: WholeLogResponse, ring: KeyRing, settings: AccountSettings | null, request: RewriteRequest): Promise<void> {
    const kind = roomKind(room)
    const subject = roomSubject(room)
    const sealAll = async (epochs: number[], recipient: Recipient, next?: { epoch: number; tie: FolderTie | null }): Promise<Record<string, string>> =>
      kind === 'fld' ? ring.sealFolderKeys(subject, epochs, recipient) : ring.sealEpochKeys(subject, epochs, recipient, next)
    // The note's folder as this vault's index has it, never the server's word alone: a private note the server put in a
    // folder had its keys sealed to that folder's members, and its next epoch tied to the folder (audit 3, H2). Where the
    // two disagree, neither is taken: the note's own recorded members alone count. They disagree in ordinary use too - a
    // tombstone keeps the folder whose share ended since -, and stopping there stopped every device (audit 4, H1).
    const indexed = kind === 'doc' ? ring.indexFolder(subject) : null
    const named = whole.folder ?? null
    const agreed = indexed === named
    const folder = agreed ? indexed : null
    if (!agreed) {
      log.warn(`${room}: the server has the note in ${named ? `the folder ${named}` : 'no folder'}, this vault's index ${indexed ? `in the folder ${indexed}` : 'in none'}; only its own members count`)
    }
    // A room no index names holds nothing of this vault's: nothing is sealed to anyone. A writer's note in a folder needs
    // nothing - its members derive its keys from the folder's -, and taken for the folder the server named, a private
    // note whose index the server withheld had its keys sealed to that folder's members (audit 5, H1).
    const unnamed = kind === 'doc' && !this.named(subject)
    for (const [holder, epochs] of unnamed ? [] : Object.entries(whole.keys)) {
      const recipient = this.recipient(settings, room, holder, folder, false)
      if (!recipient) continue
      // Only epochs the room reached and from where this account gave it them: listed by the server, an epoch before a
      // share without history, or one past the room's, was sealed anew to them (audit 5, M1). Either, and they keep the
      // keys they held - which open nothing written anew - rather than get one they were never given.
      const since = settings?.shareSince(room, holder) ?? null
      const outside = epochs.filter((epoch) => !Number.isSafeInteger(epoch) || epoch < 0 || epoch > whole.epoch || (since !== null && epoch < since))
      if (outside.length > 0) {
        log.warn(`${room}: the server lists ${holder.slice(0, 8)} as holding epoch(s) ${outside.join(', ')}, which this account never gave them; nothing sealed anew to them`)
        continue
      }
      request.keys[holder] = await sealAll(epochs, recipient)
    }
    // The server moves a room others write in, or one in a folder, to a new epoch - tied to the folder it names.
    if (whole.members.length === 0 && !named) return
    const epoch = whole.epoch + 1
    const rotation: Rotation = { epoch, keys: {} }
    let tie: FolderTie | null = null
    if (kind === 'doc' && named) {
      const folderEpoch = await this.api
        .keys(folderRoom(named))
        .then((keys) => keys.epoch)
        .catch(() => null)
      if (folderEpoch !== null) {
        rotation.folderEpoch = folderEpoch
        if (agreed) tie = { folder: named, epoch: folderEpoch }
      }
    }
    request.rotation = rotation
    // Tied to a folder the index does not have the note in, the next epoch is sealed to nobody: no device of this
    // account writes under it either (`tieAgrees`). Nor for a room no index names.
    if ((named && !agreed) || unnamed) return
    for (const member of whole.members) {
      const recipient = this.recipient(settings, room, member, folder, true)
      if (!recipient) continue
      const sealed = await sealAll([epoch], recipient, { epoch, tie })
      rotation.keys[member] = sealed[String(epoch)] as string
    }
  }

  /**
   * Someone who holds a room's keys, as this account pinned them; a writer with a certificate over their
   * signing key. Only someone this account gave the note or its folder to, as `Sharing.memberKeys` (P6):
   * a contact the server listed as holder of a private note was sealed its new keys, and read it (audit 2,
   * H1). A member nobody gave it to stops the replacement; one who only held keys before - they left -
   * gets nothing sealed anew, and neither does a contact who replaced their keys and has not confirmed the new
   * ones: whoever took the keys before would open it (audit 3, M3). They keep the keys they held, which open
   * nothing written anew, and are renewed once confirmed (`renewNeeded`, `Sharing.renewFor`). Null: nothing for them.
   */
  private recipient(settings: AccountSettings | null, room: string, account: string, folder: string | null, member: boolean): Recipient | null {
    const contact = settings?.contact(account)
    if (!contact) {
      throw new KeyReplacementError(
        `${account.slice(0, 8)} holds keys of a shared note or folder of yours but is no contact. Take them out of it, then let the replacement go on.`
      )
    }
    if (contact.replacedAt !== undefined) {
      log.warn(`${room}: ${account.slice(0, 8)} replaced their keys and has not confirmed the new ones; nothing sealed anew to them until then`)
      return null
    }
    const role = settings?.shareRole(room, account) ?? (folder ? (settings?.shareRole(folderRoom(folder), account) ?? null) : null)
    if (role === null) {
      if (!member) {
        log.warn(`${room}: the server lists ${account.slice(0, 8)} as holding keys this account never gave them; nothing sealed anew to them`)
        return null
      }
      throw new KeyReplacementError(
        `The server lists ${account.slice(0, 8)} as holding keys of a note or folder of yours you never shared with them. Nothing is sealed to them; take them out of it, then let the replacement go on.`
      )
    }
    return { account, publicKey: fromBase64(contact.publicKey), writer: role === 'write' ? { signingKey: fromBase64(contact.signingKey) } : null }
  }

  /**
   * Every file the index names uploaded anew under the new key, then every
   * other content of the vault's store let go of - what lay there under the
   * keys before. The server keeps what a shared note's list still names.
   */
  private async files(vault: OpenVault, rings: Rings, index: Y.Doc): Promise<void> {
    const named = Array.from(new AttachmentIndex(index, async () => '').namedHashes())
    const before = new Blobs(this.api, rings.before)
    const after = new Blobs(this.api, rings.after)
    const kept = new Set<string>()
    let missing = 0
    let done = 0
    for (const hash of named) {
      kept.add(await rings.after.blobId(hash))
      if (!(await after.has(hash))) {
        try {
          await after.upload(await before.download(hash), hash)
        } catch (error) {
          if (!(error instanceof BlobMissing)) throw error
          missing += 1
        }
      }
      done += 1
      this.options.progress?.({ vault: vault.name, what: 'files', done, of: named.length })
    }
    const listing = await this.api.listBlobs(this.unlocked.accountId, vault.vaultId)
    const stale = [...listing.blobs, ...listing.uploads].map((blob) => blob.id).filter((id) => !kept.has(id))
    const left = stale.length > 0 ? await after.purgeIds(stale, this.previous.id) : new Set<string>()
    log.info(
      `${vault.name}: ${named.length} file content(s) uploaded anew${missing > 0 ? `, ${missing} the server did not have` : ''}; ${stale.length - left.size} let go of, ${left.size} still named by a shared note`
    )
  }
}
