import type { BackupChecksStatus } from './backupChecks.js'
import type { ShareRole } from './protocol.js'

// Everything below that is named `…Key`, `wrapped…`, `sealed…`, `data` or
// `title` in a share travels base64-encoded and is opaque to the server.

export interface JwtClaims {
  /** The account id. Never a name: the server does not know any. */
  sub: string
  scope: 'user'
  iat?: number
  exp?: number
}

// One note in the vault index document. The path is a mirror of the index
// entry, not the identity: identity is the docId that keys the entry.
export interface IndexEntry {
  path: string
  updatedAt: number
  deletedAt?: number
  /**
   * Other people work on this document too. Presence - cursors and
   * selections - is exchanged only for these; syncing your own devices never
   * broadcasts a caret.
   */
  shared?: boolean
  /** The owner's account id, when the note belongs to someone else and was shared with this account. */
  owner?: string
  /** What this account may do with a note someone else owns. */
  role?: ShareRole
  /**
   * On the tombstone of a note someone else owned: the share ended and this
   * vault's own note carries on under that id. Another device of the account
   * merges what it still holds of the old note into it instead of dropping it.
   */
  forkedTo?: string
  /** This vault's own notes that former shares of this one carry on as, once it was shared with this account again (1.1.21). */
  carriedOn?: string[]
  /**
   * On the tombstone of a note deleted longer ago than the history retention:
   * the server let go of it, so it can no longer be restored.
   */
  purgedAt?: number
  /** The shared folder the note is part of, owned by this account or someone else. */
  folder?: string
  /**
   * The note's path relative to its folder as this vault last followed it.
   * While the note's file lies at the folder's place plus this, it follows the
   * folder's renames; moved elsewhere here, it stays where it was put.
   */
  folderPath?: string
  /** The write to the folder's document `folderPath` was taken from. */
  folderWrite?: FolderWrite
  /** Set when this vault only did as the folder says - took the note over, followed a rename (1.1.19). */
  followed?: Followed
  /**
   * On the tombstone of a note of a shared folder: the device it was deleted on has not told the folder yet (1.1.21). It
   * does once it runs again, however long that takes: for the others, until then, no delete that was never decided on.
   */
  deciding?: true
}

/**
 * What a vault recorded doing as a shared folder says is no change made there: the time of the change it followed counts,
 * not when it did (`changedAt`). A device that took a note over while its delete was on its way undid it for everyone.
 */
export interface Followed {
  /** The entry's `updatedAt` then. Another one by now: it was changed since. */
  at: number
  /** When what it followed was changed. */
  said: number
}

/** When an entry of the vault index was changed, by whoever did - never after this vault heard of it, whatever they say. */
export function changedAt(updatedAt: number, followed: Followed | undefined): number {
  return followed?.at === updatedAt ? Math.min(followed.said, updatedAt) : updatedAt
}

/**
 * A write to a shared folder's document: the Yjs item that set an entry, named
 * the same on every device. What a vault records from the folder names it,
 * because the vault index and the folder's document reach a device apart: one
 * whose folder document does not hold the write yet is behind what its own
 * account already agreed on, and decides nothing against it.
 */
export interface FolderWrite {
  client: number
  clock: number
}

/**
 * A shared folder in a vault index: one of the vault's own, or one someone
 * shared into it. The id is the identity, as a note's is; `path` is where the
 * folder lies in this vault, which for someone else's is entirely this
 * vault's business.
 */
export interface VaultFolder {
  path: string
  updatedAt: number
  /**
   * When this account shared its folder: whatever lay in it then goes in with
   * the share, and is never asked about as moved in.
   */
  sharedAt?: number
  /**
   * When the person said, asked where it went while Mycel was not running, that it is at its place (1.1.20). What lay there
   * before was never shared, however old it is, and is asked about.
   */
  placedAt?: number
  /** Whose folder it is, when it is someone else's. */
  owner?: string
  role?: ShareRole
  /** The share ended - revoked, ended by its owner, detached: an ordinary folder now. */
  endedAt?: number
  /** This account left it; nothing of it is kept. */
  leftAt?: number
}

/** A note in a shared folder's own document, its path relative to the folder. */
export interface FolderNote {
  path: string
  updatedAt: number
  /** Deleted for everyone in the folder. */
  deletedAt?: number
  /** Its owner moved it out of the folder: everyone else keeps it as their own. */
  leftAt?: number
  /** The account that made the last change to the entry. */
  by?: string
}

/**
 * When a canvas's content was saved on the device that made it, and which content that was. A field changed on two
 * devices takes the later change, and `updatedAt` is none of a change's time: a device that was away sends hours later
 * what it saved, and a rename moves it. It names its content because a plugin before 1.1.12 writes a new content into
 * the entry and leaves this standing.
 */
export interface SavedAt {
  hash: string
  at: number
}

/**
 * A file of the vault that is not a note, in the index document. Its content
 * is a blob named after the content's hash, so two devices holding the same
 * bytes agree without comparing anything else.
 */
export interface AttachmentEntry {
  path: string
  /** SHA-256 of the content, hex. */
  hash: string
  size: number
  updatedAt: number
  /**
   * The content this one replaced, as its writer knew it. An entry is
   * replaced whole, so of two devices writing at once one write is simply
   * gone; this is how the other device tells "replaced mine knowingly" from
   * "never saw mine".
   */
  prev?: string
  /** The other version a merge took in besides `prev` (a canvas, 1.1.12): this content was made from both. */
  merged?: string
  /** When a canvas's content was saved, as opposed to sent (1.1.12, `savedTime`). */
  saved?: SavedAt
  /**
   * Since when it has its content (1.1.20): `updatedAt` moves with a rename, too, and by it a version that was the file's
   * for months was one of a moment once the file was changed soon after being moved. Names its content as `saved` does.
   */
  since?: SavedAt
  deletedAt?: number
  /** The server let go of its content, so it can no longer be restored. */
  purgedAt?: number
  /** It came in through a shared note, for this link. */
  via?: { docId: string; ref: string }
  /** It is a file of a shared folder: which folder, and its id in the folder's document. */
  folder?: { id: string; file: string }
  /** As a note's (`IndexEntry.deciding`). */
  deciding?: true
}

/**
 * A file in a shared folder's own document: where it lies in the folder, and
 * where its content lies - in the store of whoever put this version there,
 * with the key to read it, readable to everyone in the folder only.
 */
export interface FolderFile extends SharedAttachment {
  /** Relative to the folder. */
  path: string
  /** Deleted for everyone in the folder. */
  deletedAt?: number
  /** Its owner took it out of the folder; everyone keeps what they have. */
  leftAt?: number
}

/**
 * One file a shared note embeds or links, in the note's own document - so
 * it is encrypted under the note's key, readable to everyone in the note and
 * to nobody else. The content lies in the store of whoever put it there.
 */
export interface SharedAttachment {
  account: string
  vault: string
  blob: string
  /** The blob's key, base64. */
  key: string
  hash: string
  size: number
  updatedAt: number
  /** The account that set this version. */
  by: string
  /** The version this one replaced, as its writer knew it (invariant 24). */
  prev?: string
  /**
   * Earlier versions this one holds, as its writer knew them - a merge the other version it took in too -, the newest
   * first and a few at most (1.1.6): a write of one of them that comes in late is not news.
   */
  holds?: string[]
  /** When a canvas's content was saved, as opposed to put here (1.1.12, `savedTime`). */
  saved?: SavedAt
}

/**
 * Whose one link in a shared note's text is, and what it means there - kept in
 * the note's document under the Yjs id of the link's first character, signed by
 * the account whose device typed it. Only that device writes it, and only for a
 * link its own edit made: anyone who may write can make a link out of someone
 * else's letters by deleting what lies between them.
 */
export interface LinkClaim {
  /** The link's path as written, without heading, block or alias. */
  ref: string
  account: string
  /** `note:<docId>`: a note of the account's; `file`: a file, which the note's attachment list carries; `none`: nothing of that name there. */
  target: string
  /** Over note, anchor, ref, account and target (`signLinkClaim`). Checked by the account's pinned key: a claim of someone who is no contact here is nobody's. */
  signature: string
}

/** A blob in someone's store, as a shared note names it to the server. */
export interface BlobRef {
  account: string
  vault: string
  blob: string
}

export interface AttachBlobsRequest {
  attach?: BlobRef[]
  detach?: BlobRef[]
}

/**
 * A content an attachment had before. Recorded for every replacement, as
 * the file's lineage; the content itself is kept for the history retention
 * unless it was current only briefly.
 */
export interface AttachmentVersion {
  fileId: string
  hash: string
  size: number
  /** When it became current. */
  since: number
  /** When it was replaced. */
  at: number
  /** What it was made from in turn, as its entry said: how two versions find the last one both come from (1.1.12). */
  prev?: string
  merged?: string
  /**
   * It was in the index only until an entry written at the same moment took its place, by someone who had not seen it:
   * named for what is made from it, and replaced by nobody (`AttachmentIndex.replaced`).
   */
  lost?: true
  /** Its content is gone from the server; the record stays as lineage until the retention ends. */
  purgedAt?: number
}

// --- accounts ------------------------------------------------------------------

export type RegistrationMode = 'open' | 'invite'

export interface KdfParams {
  algorithm: 'argon2id'
  memoryKiB: number
  iterations: number
  parallelism: number
}

export interface AuthConfigResponse {
  registration: RegistrationMode
  protocol: number
  /** Random, made once by the server; part of every account's salt. */
  serverId: string
  /** The largest file the server takes. */
  maxFileBytes: number
  /**
   * Whether notes and folders may be shared through a link (`MYCEL_LINKS`, 1.1), and the address guests open
   * (`MYCEL_PUBLIC_URL`); null: the address the device reaches the server by. Absent from a server before 1.1.
   */
  links?: { publicUrl: string | null } | null
}

/**
 * The answer to the right login key of an account with two-factor sign-in
 * (status 403): no session yet, a challenge to send back with the code.
 */
export interface SecondFactorRequired {
  error: string
  secondFactor: 'totp'
  /** A short-lived token that only `/auth/login/totp` accepts. */
  challenge: string
}

export interface TotpLoginRequest {
  challenge: string
  code: string
}

/** Turns two-factor sign-in on: the secret the device made, and a first code from the app. */
export interface TotpEnableRequest {
  loginKey: string
  /** Base64. */
  secret: string
  code: string
}

/** Turns two-factor sign-in off: the password is enough. */
export interface TotpDisableRequest {
  loginKey: string
}

/** A recovery code as the server keeps it: the key it finds the account by, and the second wrapping. */
export interface RecoveryRecord {
  recoveryKey: string
  wrappedPrivateKey: string
  wrappedAccountSecret: string
}

export interface RegisterRequest {
  /** Required unless registration is open. */
  invite?: string
  loginKey: string
  /** Which of the pinned Argon2id parameter sets derived the login key. */
  kdfVersion: number
  publicKey: string
  wrappedPrivateKey: string
  wrappedAccountSecret: string
  /** The account's recovery code, made with it. */
  recovery?: RecoveryRecord
  signingPublicKey: string
  wrappedSigningKey: string
}

/** Makes or replaces the account's recovery code. */
export interface RecoverySetRequest {
  /** Proves the current password: a token alone must not plant a code. */
  loginKey: string
  recovery: RecoveryRecord
}

export interface RecoveryDeleteRequest {
  loginKey: string
}

export interface RecoverRequest {
  recoveryKey: string
}

/** What a recovery code opens: the second wrapping of the account's keys. */
export interface RecoverResponse {
  accountId: string
  publicKey: string
  wrappedPrivateKey: string
  wrappedAccountSecret: string
  /** Whether the account signs in with a second factor, which the recovery may keep. */
  totp: boolean
}

/** A new name and password for the account, and a new code; the old one is spent. */
export interface RecoverCommitRequest {
  recoveryKey: string
  newLoginKey: string
  kdfVersion: number
  wrappedPrivateKey: string
  wrappedAccountSecret: string
  recovery: RecoveryRecord
  /**
   * A current code from the authenticator app: two-factor sign-in stays on,
   * with the entry the app has. Without one the recovery turns it off.
   */
  totpCode?: string
}

export interface LoginRequest {
  loginKey: string
}

export interface VaultRecord {
  vaultId: string
  /** The vault's name, encrypted under a key from the account secret. */
  sealedName: string
  wrappedKey: string
}

/**
 * A vault deleted on the server (0.9.24): locked at once, its data kept until
 * `purgeAt`, restorable until then; its record stays for good, so its id is never
 * taken again and a device that synced it learns what happened.
 */
export interface DeletedVaultRecord {
  vaultId: string
  sealedName: string
  deletedAt: number
  purgeAt: number
  /** When its data went; null while it can still be restored. */
  purgedAt: number | null
  /** Its owner on a device, or the server's admin through the CLI. */
  by: 'owner' | 'admin'
  /** Which device deleted it and when, sealed like the name; null from the CLI. */
  sealedBy: string | null
  /** The vault made anew in its place, if any. */
  replacedBy: string | null
  /** Whether its owner can take it back now. */
  restorable: boolean
}

export interface AccountBundle {
  accountId: string
  kdfVersion: number
  publicKey: string
  wrappedPrivateKey: string
  wrappedAccountSecret: string
  vaults: VaultRecord[]
  /** Vaults deleted on the server: being cleared, or gone. */
  deletedVaults: DeletedVaultRecord[]
  /** When the recovery code was made; null without one. */
  recovery: { createdAt: number } | null
  /** Whether signing in asks for a code from an authenticator app. */
  totp: boolean
  /** The account's backup keys. */
  backupKeys: BackupKeyInfo[]
  /** The account's signing key: its public half, and its private half wrapped under a key from the account secret. */
  signingPublicKey: string
  wrappedSigningKey: string
  /** A replacement of every key under way: until it is done, the vaults are written anew under the new keys. */
  replacing: KeyReplacement | null
  /**
   * When every key was last replaced (0.9.41): a contact confirmed before knows the keys from before, and nothing
   * shared between the two syncs until a new friend code. Missing from a server before it, and for a replacement before it.
   */
  keysReplacedAt?: number | null
}

// --- replacing every key ---------------------------------------------------------------
//
// After a suspected theft (`docs/PHASE8.md`, S2): a new password, account secret,
// identity, signing key, recovery code and vault keys in one step on the server,
// and then every room the account owns written anew under the new keys, every
// file uploaded anew - by whichever of its devices gets there, from what the
// bundle carries meanwhile.

export interface ReplaceKeysRequest {
  /** The current password's login key: a token alone replaces nothing. */
  loginKey: string
  newLoginKey: string
  kdfVersion: number
  publicKey: string
  wrappedPrivateKey: string
  wrappedAccountSecret: string
  signingPublicKey: string
  wrappedSigningKey: string
  recovery: RecoveryRecord
  /** Every vault of the account, by id: its name sealed and its new key wrapped under the new secret. */
  vaults: Record<string, { sealedName: string; wrappedKey: string }>
  replacing: KeyReplacement
  /**
   * What the account's contacts are told, signed with the signing key replaced (`signContactReplacement`): the
   * server hands it to each, into their inbox, and a device takes a contact for replaced only on it.
   */
  announcement: { at: number; signature: string }
}

/** What a replacement under way needs of the keys before it, wrapped under a key from the new account secret. */
export interface KeyReplacement {
  /** Tells this replacement apart; every room written anew is marked with it. */
  id: string
  startedAt: number
  /** The account secret before. */
  wrappedSecret: string
  /** The signing key's public half before: what was written so far is checked by it. */
  signingPublicKey: string
  /** Each vault's key before, by vault id, as it was wrapped under the old secret. */
  vaults: Record<string, string>
}

/** A room the account owns in a vault, for writing it anew. */
export interface OwnedRoom {
  room: string
  /** The replacement it was written anew by, if any. */
  rewrittenBy: string | null
}

export interface OwnedRoomsResponse {
  rooms: OwnedRoom[]
}

/** Everything a room holds, for its owner to write it anew: every frame, every snapshot, who holds which epoch. */
export interface WholeLogResponse {
  room: string
  epoch: number
  headSeq: number
  frames: Array<{ seq: number; epoch: number; data: string }>
  snapshots: Array<{ uptoSeq: number; epoch: number; data: string }>
  /** account -> the epochs they hold a key of. */
  keys: Record<string, number[]>
  /** Who is in it now: a new epoch is sealed to each. */
  members: string[]
  ties?: Record<string, FolderTie>
  /** A note in a shared folder: the folder's id. */
  folder?: string
  rewrittenBy: string | null
}

/**
 * A room written anew in place under the owner's new keys: every frame and
 * snapshot at its seq, in its epoch; every key a member holds sealed anew. A
 * room others may write in moves on to a new epoch with it, so nothing under
 * a key from before is taken any more.
 */
export interface RewriteRequest {
  replacement: string
  /** The vault lock this device holds. */
  lockId: string
  headSeq: number
  epoch: number
  frames: Array<{ seq: number; data: string }>
  snapshots: Array<{ uptoSeq: number; data: string }>
  keys: Record<string, Record<string, string>>
  rotation?: Rotation
}

// --- backup keys -------------------------------------------------------------------
//
// A backup server reads one vault with a key of its own: the server keeps only
// its hash, and a token signed in with it reads that vault and writes nothing.

export interface BackupKeyInfo {
  id: string
  vaultId: string
  /** What the person called the backup server it is for. */
  label: string
  createdAt: number
  /** When a backup server last signed in with it. */
  lastUsedAt?: number
}

export interface BackupKeyRequest {
  /** Proves the current password: a token alone must not hand out a vault. */
  loginKey: string
  vaultId: string
  /** 32 random bytes, base64; the server keeps only the hash. */
  backupKey: string
  label: string
}

export interface BackupKeyCreated {
  id: string
  account: AccountBundle
}

export interface BackupKeyDeleteRequest {
  id: string
}

export interface BackupLoginRequest {
  backupKey: string
}

export interface BackupSessionResponse {
  /** Reads the vault and nothing else; short-lived, signed in for again with the key. */
  token: string
  expiresIn: number
  accountId: string
  vaultId: string
  keyId: string
}

/** One room of the vault, and what tells whether it changed. */
export interface BackupRoom {
  room: string
  /** The room's owner: the account itself, or whoever shared the note into the vault. */
  owner: string
  epoch: number
  compactedUpTo: number
  /** Changes whenever the room's log does; nothing to read from it. */
  tag: string
  /** A note's epochs spent in a shared folder: their keys derive from the folder's. */
  ties?: Record<string, FolderTie>
}

export interface BackupRoomsResponse {
  vaultId: string
  rooms: BackupRoom[]
}

/** How many snapshots restic keeps by each rule; a rule left out keeps none by it. */
export interface KeepPolicy {
  last?: number
  hourly?: number
  daily?: number
  weekly?: number
  monthly?: number
  yearly?: number
}

// The vault's backup settings live in its account-wide settings document, one
// entry per key, so every device sees and changes them and the backup server
// reads them with its backup key.

/** `backupServer:<routeId>`: a backup server the vault is paired with; the route is the pairing's. */
export interface BackupServerSetting {
  routeId: string
  /** The pairing secret, base64: every device of the account reaches the backup server for this vault with it. */
  pairing: string
  label: string
  /** Its backup key on the sync server, which any device deletes when disconnecting it. */
  keyId: string
  addedAt: number
}

/**
 * `backupTask:<routeId>`: what the vault's backup server does with it. One
 * per backup server, under its route, so two devices setting it up at once
 * cannot make two. The backup server picks its folders itself; only a cloud
 * location is given.
 */
export interface BackupTaskSetting {
  /** The backup server's route id. */
  server: string
  /**
   * Where the restic repository lies: `local` on the backup server, in its
   * folder for encrypted vaults under the vault's id; `cloud` at `location`.
   */
  where: 'local' | 'cloud'
  /** A location restic reaches - `s3:…`, `b2:…`, `rest:…`, `sftp:…`; cloud only. */
  location?: string
  /** The repository's password. */
  password: string
  /** Credentials the cloud location needs, e.g. `AWS_ACCESS_KEY_ID`. */
  env?: Record<string, string>
  keep?: KeepPolicy
  /** How often it backs the vault up on its own, unless `at` says when; 0: only when started by hand. */
  everyHours: number
  /** At a time of day instead: daily, or weekly on one day. */
  at?: BackupAt
  /** Also the decrypted copy of the newest version, in the backup server's folder for decrypted vaults. */
  decrypted: boolean
  /**
   * The decrypted copy's guard: the share of the notes, or of the files, in
   * percent, that may vanish since the copy last followed before it waits for
   * a confirmation. 10 to 90; absent: `BACKUP_GUARD_DEFAULT`; 0: it never waits.
   */
  guard?: number
  /**
   * The share of the repository - and of the decrypted copy - each weekly check reads in full, in percent: one of
   * `CHECK_PERCENTS`; absent: `CHECK_PERCENT_DEFAULT` (1.1.3).
   */
  checkPercent?: number
  createdAt: number
}

/**
 * A time the backup server backs a vault up at - in the time zone of the
 * device that set it, since a container's clock runs in UTC.
 */
export interface BackupAt {
  /** Minutes after midnight, 0 to 1439. */
  minutes: number
  /** The days, 0 Sunday to 6 Saturday; absent: every day. */
  weekdays?: number[]
  /** An IANA time zone, e.g. `Europe/Berlin`. */
  zone: string
}

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6]

/** The days a time of day backs up on, 0 Sunday to 6 Saturday, sorted - every day unless it names some. */
export function scheduleDays(at: Pick<BackupAt, 'weekdays'>): number[] {
  const named = at.weekdays ?? EVERY_DAY
  const days = Array.from(new Set(named.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))).sort((a, b) => a - b)
  return days.length > 0 ? days : [...EVERY_DAY]
}

/** At most how many hours lie between two backups a task asks for - the longest gap between its days; 0 for none. */
export function scheduleHours(task: Pick<BackupTaskSetting, 'everyHours' | 'at'>): number {
  if (task.at) {
    const days = scheduleDays(task.at)
    let longest = 0
    days.forEach((day, index) => {
      const next = days[(index + 1) % days.length]
      longest = Math.max(longest, (next - day + 7) % 7 || 7)
    })
    return longest * 24
  }
  return task.everyHours > 0 ? task.everyHours : 0
}

export const BACKUP_GUARD_DEFAULT = 50
export const BACKUP_GUARD_MIN = 10
export const BACKUP_GUARD_MAX = 90

/** A guard as set, made one the backup server uses: 0, or 10 to 90. */
export function backupGuard(value: unknown): number {
  if (value === 0) return 0
  if (typeof value !== 'number' || !Number.isFinite(value)) return BACKUP_GUARD_DEFAULT
  return Math.min(BACKUP_GUARD_MAX, Math.max(BACKUP_GUARD_MIN, Math.round(value)))
}

export const BACKUP_SERVER_KEY = 'backupServer:'
export const BACKUP_TASK_KEY = 'backupTask:'

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>
    const keys = Object.keys(object)
      .filter((key) => object[key] !== undefined)
      .sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(object[key])}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

/**
 * What a backup server reads for its route - the vault's backup task -,
 * written the same way on both ends. A device hashes it to tell whether the
 * backup server has read the newest settings: a retention changed is a
 * change too.
 */
export function backupSettingsText(settings: Iterable<[string, unknown]>, routeId: string): string {
  let task: unknown = null
  for (const [key, value] of settings) if (key === `${BACKUP_TASK_KEY}${routeId}`) task = value
  return canonical(task)
}

/**
 * Frames on the sync server's `/relay`, JSON. The sync server numbers each
 * session (`s`) and forwards its data (`d`) without reading it: inside is a
 * session between a device and a backup server, encrypted end to end.
 */
export type RelayFrame =
  /** backup server -> sync server: one more route, by the token derived from its secret. */
  | { t: 'register'; token: string }
  | { t: 'registered'; route: string }
  /** backup server -> sync server: a route it no longer answers - an invitation spent, a vault disconnected. */
  | { t: 'unregister'; route: string }
  /** device -> sync server: a session on that route; `ref` matches the answer. */
  | { t: 'open'; route: string; ref: number }
  | { t: 'opened'; ref: number; s: number }
  /** sync server -> backup server: someone opened a session on one of its routes. */
  | { t: 'incoming'; s: number; route: string }
  | { t: 'data'; s: number; d: string }
  | { t: 'close'; s: number; reason?: string }
  | { t: 'error'; error: string; ref?: number }

/** What connecting with an invitation answers, inside the session. */
export interface BackupConnected {
  vaultId: string
  /** The pairing secret, base64, from now on the vault's way to this backup server. */
  pairing: string
  /** The route of the pairing this one replaced - the same vault connected again; null for a first. */
  replaced: string | null
}

/** What a backup server tells about itself. */
export interface BackupServerInfo {
  /** What the backup server is called, set where it runs. */
  name: string
  version: string
  restic: string
  /** Free space in its folder for encrypted vaults, in bytes, when the system says. */
  free?: number
}

/** A destination's outcome in a run; see the backup server's report. */
export interface BackupDestinationStatus {
  id: string
  ok: boolean
  notesSnapshot?: string
  filesSnapshot?: string
  filesUnchanged?: boolean
  /** Nothing changed since its last backup there: no snapshot was made, the last one holds the vault as it is (0.8.15). */
  unchanged?: boolean
  checked?: 'quick' | 'deep'
  error?: string
}

export interface BackupRunStatus {
  startedAt: number
  finishedAt: number
  ok: boolean
  error?: string
  accessEnded?: boolean
  notes: number
  files: number
  problems: string[]
  destinations: BackupDestinationStatus[]
  trusted?: {
    ok: boolean
    /** Why the copy waits, in words. */
    held?: string
    /** The same in numbers: per kind, how many there are now and the most at the runs it followed in the week before. */
    shrunk?: Array<{ what: 'notes' | 'files'; now: number; before: number }>
    written?: number
    deleted?: number
    kept?: number
    /** Files of the copy found damaged, or gone, on the backup server's disk, and written anew (1.1.3). */
    damaged?: number
    missing?: number
    error?: string
  }
  /**
   * No repository forgot a backup in this run, and none does until the person confirms (0.9.13):
   * the run saw as much vanish as the guard holds the copy for, or another history on the sync
   * server than it followed. Why, in words, and the counts when that is what it was.
   */
  retention?: {
    held: string
    shrunk?: Array<{ what: 'notes' | 'files'; now: number; before: number }>
  }
}

/** One vault on a backup server, as its owner's devices see it. */
export interface BackupVaultStatus {
  vaultId: string
  running: boolean
  /** When the schedule runs it next; null without one. */
  nextRunAt: number | null
  /** A run that is due waits for nobody to write in the vault - at most until then; null when none waits. */
  waitingUntil: number | null
  /** It found the vault's backup task in the settings and can carry it out. */
  ready: boolean
  /** Its folders for this vault, as its operator finds them: `encrypted/<vaultId>` and `decrypted/<name>/<vault>`. */
  folders: { encrypted: string; decrypted: string }
  /** The schedule as it read it; 0 for none. */
  everyHours: number
  /** SHA-256, hex, of `backupSettingsText` as it last read the settings; empty before it did. */
  settingsDigest: string
  /** Settings the backup server cannot use, and why. */
  problems: string[]
  /** Newest first. */
  runs: BackupRunStatus[]
  /** What its backups and checks are at; absent from a backup server before 1.1.3, or before its first run. */
  checks?: BackupChecksStatus
}

/** One backup of a vault a backup server can read a rollback's content from: a notes snapshot and the files snapshot of then. */
export interface BackupSnapshotRef {
  /** The repository that holds it, by the id the backup server reports its runs under. */
  destination: string
  /** The vault's folder in the backup. */
  folder: string
  notes: { id: string; time: number }
  files: { id: string; time: number } | null
}

/** A note or file in a backup, by its path in the vault. */
export interface BackupListedEntry {
  path: string
  size: number
  /** SHA-256 of the content, hex - as attachments name their content. */
  hash: string
  /** Which snapshot holds it: notes and canvases, or the stream of every other file. */
  part: 'notes' | 'files'
}

/** A piece of a backup's content on its way to a device, as a session event `backup-data`. */
export interface BackupDataEvent {
  /** The request it answers. */
  rid: string
  path: string
  /** Base64; empty on the last piece of a file that ended. */
  data: string
  last: boolean
}

/**
 * Everything a backup server needs to read and decrypt one vault, handed over
 * by a device of the account - never through the sync server in the clear.
 * Byte values are base64.
 */
export interface BackupGrant {
  /** The sync server, as the device reaches it (`ws(s)://` or `http(s)://`). */
  server: string
  accountId: string
  /** The name the account signs in with; the folder of its decrypted copies is named after it. Not unique. */
  accountName: string
  vaultId: string
  vaultName: string
  vaultKey: string
  /** The account's key pair: notes others share are sealed to it. */
  publicKey: string
  /** PKCS#8. */
  privateKey: string
  /**
   * The account's signing key, public half: the backup server checks every
   * frame's signature with it and the contacts' keys from the settings, as the
   * devices do. Absent from a grant made before 0.9.9.
   */
  signingPublicKey?: string
  backupKey: string
  keyId: string
}

export interface SessionResponse {
  token: string
  expiresIn: number
  account: AccountBundle
  /** After a recovery: two-factor sign-in was on, and the recovery turned it off. False when it was kept. */
  totpWasOn?: boolean
}

export interface RefreshResponse {
  token: string
  expiresIn: number
}

export interface CreateVaultRequest {
  /** Derived on the device from the account secret and the name. */
  vaultId: string
  sealedName: string
  wrappedKey: string
  /** The deleted vault this one is made anew in place of: that one can no longer be restored next to it. */
  replaces?: string
}

/** Deletes a vault on the server: the password, not a token alone. */
export interface VaultDeleteRequest {
  loginKey: string
  /** Which device deleted it and when, sealed under the vault-name key. */
  sealedBy?: string
}

export interface PasswordChangeRequest {
  /** Proves the current password. */
  loginKey: string
  newLoginKey: string
  kdfVersion: number
  wrappedPrivateKey: string
  wrappedAccountSecret: string
}

// --- sharing -------------------------------------------------------------------

/** A move to a new epoch, sealed for everyone who keeps access. */
export interface Rotation {
  epoch: number
  /** account id -> the new epoch key sealed to that account. */
  keys: Record<string, string>
  /** For a share without history: the note at the server's head, under the new epoch. */
  snapshot?: { uptoSeq: number; data: string }
  /**
   * A note in a shared folder: the folder's epoch the new key was derived
   * from. Every new epoch of such a note belongs to the folder's current one.
   */
  folderEpoch?: number
}

export interface ShareRequest {
  docId: string
  /** The recipient's account id. */
  account: string
  role: ShareRole
  withHistory: boolean
  /** epoch -> key sealed to the recipient. Every epoch with history, none without. */
  keys: Record<string, string>
  /** The owner's name for the note, sealed to the recipient. */
  title: string
  /** Required without history. */
  rotation?: Rotation
}

export interface IncomingShare {
  docId: string
  /** The owner's account id. */
  owner: string
  role: ShareRole
  title: string
  addedAt: number
}

export interface IncomingSharesResponse {
  shares: IncomingShare[]
}

export interface ShareMember {
  account: string
  role: ShareRole
  addedAt: number
}

export interface ShareMembersResponse {
  docId: string
  owner: string
  epoch: number
  members: ShareMember[]
  /** For the owner: how many links the note has (1.1) - a note shared only through a link is shared too. */
  links?: number
}

export interface RevokeRequest {
  docId: string
  account: string
  rotation: Rotation
}

// --- links (1.1, docs/PHASE9.md) --------------------------------------------------

/** A link as its owner sees it listed; its label and secret are in the owner's settings, never on the server. */
export interface LinkInfo {
  linkId: string
  role: ShareRole
  made: number
  /** null: never. */
  expires: number | null
  /** The last sign-in with it, to the hour; null: never used. */
  lastUsed: number | null
}

export interface LinksResponse {
  room: string
  links: LinkInfo[]
}

/**
 * A link made: always without history (Q1). For a note with a rotation - the room's next epoch sealed to every member
 * and every link, this one's included, and the starting point it reads from. For a shared folder (1.0.10) the folder
 * moved to a new epoch and took a starting point in every room before, as for a share without history: the link gets
 * the key of the folder's current epoch alone.
 */
export interface MakeLinkRequest {
  room: string
  linkId: string
  role: ShareRole
  expires: number | null
  /** The hash of the link's access key (`linkAccessHash`). */
  access: string
  /** The link's bundle, sealed under a key the server never sees (`sealLinkBundle`). */
  bundle: string
  /** A note's link. */
  rotation?: Rotation
  /** A folder's link: epoch -> the folder key sealed to it, the folder's current epoch only. */
  keys?: Record<string, string>
}

/** A link ended: the room's next epoch, sealed to everyone staying - for a folder, every note in it along. */
export interface RevokeLinkRequest {
  room: string
  linkId: string
  /** A note's link. */
  rotation?: Rotation
  /** A folder's link. */
  folderRotation?: FolderRotation
}

export interface LinkSignInRequest {
  linkId: string
  /** base64. */
  accessKey: string
}

/** What a link's guest gets for its access key: a token for the link's rooms, an hour long, and the link's bundle. */
export interface LinkSessionResponse {
  token: string
  expiresIn: number
  room: string
  role: ShareRole
  expires: number | null
  bundle: string
}

/** A note of the owner's to its next epoch, everyone keeping access: whose role changed holds a certificate there exactly as a writer. */
export interface RotateRequest {
  docId: string
  rotation: Rotation
}

export interface RoleRequest {
  docId: string
  account: string
  role: ShareRole
}

export interface DocRequest {
  docId: string
}

export interface AcceptRequest {
  docId: string
  vaultId: string
}

/**
 * Why a notification was sent to an account. `account-changed`: what the
 * account bundle says changed - two-factor sign-in turned off, a recovery code
 * made or deleted - and the devices still signed in show it; its notice names
 * the account. `contact-replaced`: a contact replaced every key - nothing is
 * sealed to them or taken from them until they are confirmed again; its notice
 * names them (`ContactNotice`). The server's word, so only ever a reason to
 * trust less. `owner-vault` (0.9.41): a vault owning a note or folder shared
 * with the account was deleted on the server or taken back - asked again
 * (`OwnerVaultDeleted`); no payload.
 */
export type NotifyKind =
  | 'share-added'
  | 'share-changed'
  | 'share-removed'
  | 'contact'
  | 'contact-removed'
  | 'contact-replaced'
  | 'account-changed'
  | 'folder-added'
  | 'folder-changed'
  | 'folder-removed'
  | 'vault-lock'
  | 'owner-vault'

export interface ShareNotice {
  docId: string
  owner: string
  role?: ShareRole
}

/** For `folder-added`, `folder-changed` and `folder-removed`. */
export interface FolderNotice {
  folderId: string
  owner: string
  role?: ShareRole
  /** For the owner: this member left the folder - deleted their copy, or kept it as their own. */
  left?: string
}

/** For `contact` (something waits in the inbox), `contact-removed` and `account-changed`. */
export interface ContactNotice {
  account: string
  /**
   * For `contact-removed`: when the account removed this one, and its
   * signature over that (`signContactRemoval`). A device forgets a contact only
   * on that signature: the server's word alone took contacts away. Absent from
   * a device or server before 0.9.9.
   */
  at?: number
  signature?: string
}

/** `POST /contacts/remove`: who, and - since 0.9.9 - this account's signed word for it, which the server hands on. */
export interface RemoveContactRequest {
  account: string
  at?: number
  signature?: string
}

/** For `vault-lock`: the vault was locked, the lock renewed hands on, or it ended (`lock: null`). */
export interface VaultLockNotice {
  vaultId: string
  lock: VaultLockInfo | null
}

/** For `owner-vault`: whose vault was deleted or taken back. */
export interface OwnerVaultNotice {
  owner: string
}

export type Notice = ShareNotice | ContactNotice | FolderNotice | VaultLockNotice | OwnerVaultNotice

// --- the vault lock ------------------------------------------------------------------
// While the Time Machine shows the past in the files of one device, or applies it,
// the server takes nothing from the account's other devices into the vault
// (`docs/TIMEMACHINE.md`, V2). It holds even against a device whose own guard failed.

/**
 * `preview`: nobody of the account writes. `rollback`: only the connection
 * holding it. `replace`: the vault is written anew under replaced keys
 * (`RewriteRequest`), over REST; nobody of the account writes meanwhile.
 */
export type VaultLockKind = 'preview' | 'rollback' | 'replace'

export interface VaultLockInfo {
  kind: VaultLockKind
  /** Who holds it and why, encrypted under the vault's settings key: the server cannot read it. */
  sealed: string
  takenAt: number
  /** Unless renewed before, the lock lapses then - a device that crashed holds nothing for long. */
  expiresAt: number
}

export interface VaultLockRequest {
  kind: VaultLockKind
  sealed: string
}

/** To the device that took it: the id renews and releases it, and lets its connection write under a rollback. */
export interface VaultLockTaken extends VaultLockInfo {
  id: string
}

export interface VaultLockResponse {
  lock: VaultLockInfo | null
}

export interface VaultLockIdRequest {
  id: string
}

// --- shared folders --------------------------------------------------------------
// A folder is a room of its own (`fld:<folderId>`) whose members reach every
// note in it; each folder epoch's key is sealed to each member once, and the
// keys of the notes in it derive from it (`folderKeys`). `docs/PHASE7.md`.

/**
 * A note's own members, and the note's next epoch sealed for each of them: a
 * folder's epoch moving moves the note's, and those people hold the note's key
 * rather than the folder's.
 */
export interface NoteRotation {
  /** The note's next epoch; refused when the note moved meanwhile. */
  epoch: number
  /** account -> the key of that epoch sealed to them. */
  keys: Record<string, string>
}

/** The folder to its next epoch, and every note in it along. */
export interface FolderRotation {
  /** The folder's next epoch. */
  epoch: number
  /** account -> the folder key of that epoch sealed to them, for everyone who keeps access. */
  keys: Record<string, string>
  /** docId -> the note's next epoch for its own members; only notes that have any. */
  notes: Record<string, NoteRotation>
}

export interface FolderShareRequest {
  folderId: string
  account: string
  role: ShareRole
  withHistory: boolean
  /** The owner's name for the folder, sealed to the recipient. */
  title: string
  /**
   * folder epoch -> the folder key sealed to the recipient: every epoch with
   * history, the current one without. Without history every note must have a
   * starting point in the current epoch first (`StartSnapshotRequest`).
   */
  keys: Record<string, string>
  /**
   * With history: docId -> note epoch -> key sealed to the recipient, for the
   * epochs a note had before it joined the folder - whose history the folder's
   * members read (a note that joined with its history).
   */
  noteKeys?: Record<string, Record<string, string>>
}

/** A note of the owner's into a folder. */
export interface FolderJoinRequest {
  docId: string
  /** The note's next epoch, tied to the folder's current one. */
  epoch: number
  folderEpoch: number
  /** The new epoch's key sealed to the note's own members. */
  keys: Record<string, string>
  /**
   * The note at the server's head under the new epoch: where the folder's
   * members start reading it. Required while the folder has members; without
   * one the note joins with its whole history, for a folder shared next.
   */
  snapshot?: { uptoSeq: number; data: string }
}

/** A note of the folder back to its owner alone; the members keep theirs as forks. */
export interface FolderLeaveRequest {
  docId: string
  rotation: NoteRotation
}

export interface FolderRevokeRequest {
  account: string
  rotation: FolderRotation
}

export interface FolderRoleRequest {
  account: string
  role: ShareRole
}

export interface FolderAcceptRequest {
  vaultId: string
}

/** The share ends for everyone; each note to its next epoch, under the owner's vault key again. */
export interface FolderEndRequest {
  notes: Record<string, NoteRotation>
}

/**
 * Where someone joining a folder without history starts reading a room of it:
 * the room in its current epoch, at or after the epoch began.
 */
export interface StartSnapshotRequest {
  epoch: number
  uptoSeq: number
  data: string
}

/** A note of the folder as its owner needs it for the next rotation or share. */
export interface FolderNoteState {
  docId: string
  epoch: number
  headSeq: number
  /** Where the folder's members start reading it; 0 for the whole history. */
  since: number
  /** The latest starting point in the current epoch, if there is one. */
  start: number | null
  /** The note's own members. */
  members: string[]
}

export interface FolderStateResponse {
  folderId: string
  owner: string
  epoch: number
  headSeq: number
  start: number | null
  members: ShareMember[]
  /** For the owner only. */
  notes?: FolderNoteState[]
}

export interface IncomingFolder {
  folderId: string
  owner: string
  role: ShareRole
  /** The owner's name for the folder, sealed to the recipient. */
  title: string
  addedAt: number
}

export interface IncomingFoldersResponse {
  folders: IncomingFolder[]
}

// --- the end of a share ------------------------------------------------------------

/**
 * `revoked`: the owner took access away. `detached`: the participant kept a
 * copy of their own. `owner-removed`: the owner's account was deleted.
 * `vault-deleted`: the owner's vault was deleted on the server (0.9.24).
 */
export type ForkReason = 'revoked' | 'detached' | 'owner-removed' | 'vault-deleted'

/**
 * A note or folder shared with this account whose owner deleted the vault it is in (0.9.41): it goes on for everyone
 * else in it until `purgeAt`, and gets everything back if its owner takes the vault back; then it ends, each keeping a
 * copy. Only ever a hint - the server could say it of anything - and nothing is decided by it.
 */
export interface OwnerVaultDeleted {
  /** `doc:` or `fld:`. */
  room: string
  owner: string
  deletedAt: number
  purgeAt: number
}

export interface OwnerVaultsDeletedResponse {
  rooms: OwnerVaultDeleted[]
}

export interface ForkSummary {
  docId: string
  owner: string
  reason: ForkReason
  endedAt: number
}

export interface ForksResponse {
  /** Shares that ended and that none of the caller's devices has forked yet. */
  forks: ForkSummary[]
}

/**
 * What the server kept for a participant when a share ended: everything they
 * could read then, with their keys, until one of their devices has forked.
 */
export interface ForkResponse extends ForkSummary {
  /** epoch -> that epoch's key sealed to the participant. */
  keys: Record<string, string>
  /**
   * A note of a shared folder: the folder's keys the participant held, by
   * folder epoch, and which of the note's epochs belong to which of those.
   */
  folder?: { id: string; keys: Record<string, string>; epochs: Record<string, number> }
  /** Null once forked, or when the owner's account has been gone for 90 days. */
  log: LogResponse | null
  /** The participant's own note the share carries on in, once a device has forked. */
  forkedTo?: string
}

export interface ForkDoneRequest {
  forkedTo: string
  /** Which end this is about: the `endedAt` it was given with. Absent from a plugin before 1.2.0. */
  endedAt?: number
}

// --- contacts --------------------------------------------------------------------

export interface ContactCodeRequest {
  codeId: string
  /** sha256 of the redeem key, hex. The key itself only ever comes with a redemption. */
  redeemHash: string
  expiresAt: number
}

/** What a code's holder needs to check the creator's key against the fingerprint in the code. */
/** The code's creator and their identity, as the server has it - checked against the fingerprint in the code. */
export interface ContactCodeInfo {
  owner: string
  publicKey: string
  signingPublicKey: string
}

export interface RedeemRequest {
  codeId: string
  redeemKey: string
  /** The redeemer's name, account and key, sealed to the code's creator and MAC'd with the code. */
  sealed: string
}

export interface ContactReplyRequest {
  to: string
  codeId: string
  /** The creator's name, sealed to the redeemer and MAC'd with the code. */
  sealed: string
}

export interface InboxItem {
  id: string
  /** `replaced`: `from` replaced every key - `codeId` and `sealed` empty, its word in `signedAt` and `signature`. */
  kind: 'request' | 'reply' | 'replaced'
  from: string
  codeId: string
  sealed: string
  at: number
  signedAt?: number
  signature?: string
}

export interface InboxResponse {
  items: InboxItem[]
}

export interface ContactsResponse {
  /** Account ids this account is connected with, as far as the server knows. */
  contacts: string[]
}

/**
 * Which epochs each member of a room holds a key of, for the owner to seal
 * exactly those anew - after it replaced its keys.
 */
export interface SealedEpochsResponse {
  room: string
  /** member -> the epochs the server keeps a key of for them. */
  members: Record<string, number[]>
  /** The room's epoch now (0.9.36): a member renewed is sealed the epochs since the newest they hold too. */
  epoch?: number
}

export interface ResealRequest {
  room: string
  /**
   * member -> epoch -> the key sealed anew: the epochs the member holds already, and those since the newest of them up to
   * the room's epoch - one a replacement moved the room to while the member's keys were replaced (audit 4, M2).
   */
  keys: Record<string, Record<string, string>>
}

// --- keys and log ----------------------------------------------------------------

export interface KeysResponse {
  room: string
  epoch: number
  /** epoch -> key sealed to the caller. Empty for rooms the caller owns. */
  keys: Record<string, string>
  /**
   * For a note that is or was in a shared folder: which of its epochs belong
   * to which folder and folder epoch - those keys come from the folder's.
   * Every epoch up to `epoch` not named here is the note's own.
   */
  ties?: Record<string, FolderTie>
}

/** A note epoch spent in a shared folder: its key derives from that folder epoch's key. */
export interface FolderTie {
  folder: string
  epoch: number
}

export interface LogFrame {
  seq: number
  ts: number
  epoch: number
  data: string
}

export interface LogSnapshot {
  uptoSeq: number
  ts: number
  epoch: number
  data: string
}

export interface LogResponse {
  room: string
  epoch: number
  headSeq: number
  snapshot: LogSnapshot | null
  frames: LogFrame[]
  /**
   * Asked `?from=` a seq whose frame is still there: only the frames from it on,
   * that one included, so the caller can tell its log is this one. Absent: the
   * whole readable part, snapshot and all.
   */
  from?: number
}

export interface SnapshotRequest {
  uptoSeq: number
  epoch: number
  data: string
}

export interface ImportRequest {
  frames: Array<{ epoch: number; data: string }>
}

export interface CompactableResponse {
  rooms: string[]
}

/** The rooms of a vault with a frame at or after a moment, by the server's clock - never fewer than truly changed. */
export interface ChangedResponse {
  rooms: string[]
}

/**
 * Per note room of a vault, the minutes (`floor(ts / 60 000)`, ascending, each
 * once) in which frames the caller may read arrived, by the server's clock.
 */
export interface TimesResponse {
  rooms: Record<string, number[]>
}

// --- blobs -------------------------------------------------------------------------

/**
 * A blob as the server has it. `size` counts ciphertext. While an upload is
 * under way, its owner sees how many chunks arrived, so it can resume.
 */
export interface BlobInfo {
  complete: boolean
  count: number
  /** Chunks the server has, in order. Equal to `count` once complete. */
  received: number
  size: number
}

export interface BlobIdsRequest {
  ids: string[]
}

export interface BlobHaveResponse {
  /** The blobs of the request that are complete on the server. */
  have: string[]
}

export interface BlobPurgeResponse {
  purged: string[]
  /**
   * Still there: uploaded again a moment ago, so another device may be about
   * to name it. Asked about again next time.
   */
  kept: string[]
}

/** Everything in one vault's store, for its owner to find what nothing names any more. */
export interface BlobListResponse {
  /** Complete blobs; `touchedAt`: their last upload, a touch included. */
  blobs: Array<{ id: string; size: number; touchedAt: number }>
  /** Uploads under way; `touchedAt`: their last chunk. */
  uploads: Array<{ id: string; touchedAt: number }>
}

export interface BlobTouchResponse {
  /** The complete blobs whose grace started again; any other is not there (any more). */
  touched: string[]
}

export interface BlobUsageResponse {
  /** Ciphertext bytes the account keeps, over all its vaults. */
  bytes: number
  /**
   * What the rooms the account owns take - notes' logs and snapshots, index,
   * settings, folders. The quota covers both since 0.9.9; absent from an older server.
   */
  roomBytes?: number
  quotaBytes: number | null
}
