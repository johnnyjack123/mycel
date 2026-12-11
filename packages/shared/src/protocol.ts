// Version 9: a clean slate - every frame signed by its author, every key sealed
// to a member signed by its sealer, every account with a signing key from its
// start; nothing written by an earlier version is read. Versions 2 to 8 led there.
export const PROTOCOL_VERSION = 9
export const DEFAULT_SERVER_PORT = 1234

/**
 * How far a room's epoch may move in one step: the server takes no jump further (`isLaterEpoch`). A thousand rotations
 * behind is more than any restored server is; a million let a share with history carry a key for each, every room's
 * meta in memory at every start, and the server fail to start (audit 2, M8). A device takes what the server names for
 * its floor only so far past an epoch it has proof of that the owner can still move past it in one such step (audit 3, L1).
 */
export const MAX_EPOCH_JUMP = 1024

/**
 * The subprotocol every WebSocket of a device names, and the server answers
 * with. The access token travels as a second one (`WS_TOKEN_PREFIX`): a
 * reverse proxy writes every URL into its access log, and a token in the URL -
 * where it was until 0.9.9 - signed in as its account for whoever reads that log.
 */
export const WS_PROTOCOL = 'mycel'
export const WS_TOKEN_PREFIX = 'mycel.token.'

/** What a device's WebSocket names as its subprotocols: the token is a JWT, whose characters a subprotocol may hold. */
export function socketProtocols(token: string): string[] {
  return [WS_PROTOCOL, `${WS_TOKEN_PREFIX}${token}`]
}

/** The token among the subprotocols a WebSocket upgrade named; null without one. */
export function tokenFromProtocols(header: string | string[] | undefined): string | null {
  const values = Array.isArray(header) ? header.join(',') : (header ?? '')
  for (const value of values.split(',')) {
    const protocol = value.trim()
    if (protocol.startsWith(WS_TOKEN_PREFIX)) return protocol.slice(WS_TOKEN_PREFIX.length)
  }
  return null
}

export type ShareRole = 'read' | 'write'

export interface CollabUser {
  id: string
  name: string
  color: string
  colorLight: string
}

// The Y.Text every note document stores its body in.
export const CONTENT_FIELD = 'content'
// The Y.Map in the vault index document, docId -> IndexEntry.
export const INDEX_FIELD = 'files'
// The Y.Map in the account settings document.
export const SETTINGS_FIELD = 'settings'
// The Y.Maps in the vault index document for files that are not notes:
// fileId -> AttachmentEntry, and `${fileId}:${hash}` -> AttachmentVersion.
// Maps of their own: every entry of INDEX_FIELD is a note.
export const ATTACHMENTS_FIELD = 'attachments'
export const VERSIONS_FIELD = 'versions'
// `${docId}:${ref}` -> { at }: files of a shared note this account let go of.
export const DECLINED_FIELD = 'declined'
// `${docId}:${ref}` -> { hash, path }: what this vault last agreed with a shared note's list.
export const SHARED_BASES_FIELD = 'sharedBases'
// `${folderId}:${fileId}` -> { hash, path, prev? }: what this vault last agreed with a
// shared folder's file - its content, and its path relative to the folder.
export const FOLDER_BASES_FIELD = 'folderBases'
// In a shared note's own document, next to its text: link -> SharedAttachment,
// and the note's sharing settings - for now only `attachments: boolean`.
export const NOTE_ATTACHMENTS_FIELD = 'attachments'
export const NOTE_SHARE_FIELD = 'share'
// Also there: anchor -> LinkClaim, whose each link in the text is. The text of a
// link means a note or file in the vault of whoever typed it, not in the reader's.
export const NOTE_LINKS_FIELD = 'links'
// In the vault index document: folderId -> VaultFolder, the shared folders this
// vault owns or holds. A map of its own, like the attachments.
export const FOLDERS_FIELD = 'folders'
// In a shared folder's own document, with paths relative to the folder:
// docId -> FolderNote, fileId -> FolderFile, `${fileId}:${hash}` ->
// AttachmentVersion, and the folder's settings (`name`, `linkedFiles`).
export const FOLDER_NOTES_FIELD = 'notes'
export const FOLDER_FILES_FIELD = 'files'
export const FOLDER_VERSIONS_FIELD = 'versions'
export const FOLDER_META_FIELD = 'meta'

/**
 * Blobs are encrypted in chunks of this much plaintext, each with its own IV
 * and tag. On the server they lie end to end, so chunk i starts at
 * `i * (BLOB_CHUNK_BYTES + BLOB_CHUNK_OVERHEAD)`.
 */
export const BLOB_CHUNK_BYTES = 4 * 1024 * 1024
/** IV and GCM tag of one chunk. */
export const BLOB_CHUNK_OVERHEAD = 12 + 16

/** How many chunks a file of this size takes. An empty file is one empty chunk. */
export function blobChunkCount(plainBytes: number): number {
  return Math.max(1, Math.ceil(plainBytes / BLOB_CHUNK_BYTES))
}

/** Associated data of one chunk: a chunk moved, dropped or swapped no longer decrypts. */
export function blobChunkAad(blobId: string, index: number, count: number): string {
  return `blob:${blobId}#${index}/${count}`
}

// Rooms are keyed by a stable id, never by a path, so renaming a note keeps
// its history and its collaborators. Note rooms are global: two vaults hold the
// same docId under paths of their own when a note is shared.
export function docRoom(docId: string): string {
  return `doc:${docId}`
}

export function indexRoom(vaultId: string): string {
  return `idx:${vaultId}`
}

export function settingsRoom(vaultId: string): string {
  return `set:${vaultId}`
}

/**
 * A shared folder's structure: which notes and files are in it, where. Global
 * like a note's room - everyone in the folder reaches it from their own vault.
 */
export function folderRoom(folderId: string): string {
  return `fld:${folderId}`
}

export type RoomKind = 'doc' | 'idx' | 'set' | 'fld'

export function roomKind(room: string): RoomKind | null {
  if (room.startsWith('doc:')) return 'doc'
  if (room.startsWith('idx:')) return 'idx'
  if (room.startsWith('set:')) return 'set'
  if (room.startsWith('fld:')) return 'fld'
  return null
}

/**
 * Whether a note's epochs are tied to its folders' in order: a later epoch of
 * the note never to an earlier epoch of the same folder. A server tying a new
 * epoch to an old one would have everyone encrypt under a key someone revoked
 * holds.
 */
export function tiesAscend(ties: Record<string, { folder: string; epoch: number }>): boolean {
  const last = new Map<string, number>()
  for (const epoch of Object.keys(ties).map(Number).sort((a, b) => a - b)) {
    const tie = ties[String(epoch)]
    if (!tie || typeof tie.folder !== 'string' || !Number.isInteger(tie.epoch)) return false
    if (tie.epoch < (last.get(tie.folder) ?? -1)) return false
    last.set(tie.folder, tie.epoch)
  }
  return true
}

export function isDocRoom(room: string): boolean {
  return roomKind(room) === 'doc'
}

/** The document or vault id a room is named after. */
export function roomSubject(room: string): string {
  return room.slice(room.indexOf(':') + 1)
}

const HEX_ID = /^[0-9a-f]{32}$/

/** Document and vault ids are 128 bits, hex. */
export function isHexId(value: string): boolean {
  return HEX_ID.test(value)
}

/**
 * Messages on the multiplexed vault socket: `[varUint type][...]`. Room
 * messages continue with `[varString room]`. One connection carries every
 * note of a vault; a WebSocket per note does not survive a real vault.
 */
export const MUX = {
  // client -> server
  /**
   * room, varUint afterSeq, varUint create (1: a missing room is created and
   * owned by the caller; 0: it is answered with `denied` "missing"), and
   * optionally varString folder: a missing note is created in that shared
   * folder, owned by the folder's owner - if the caller may write in it.
   */
  subscribe: 1,
  /** room */
  unsubscribe: 2,
  /** room, varUint ref, varUint epoch, varUint8Array ciphertext */
  push: 3,
  /** room, varUint epoch, varUint8Array ciphertext - both directions */
  awareness: 4,
  /**
   * room (empty), varString lock id: this connection holds the vault's lock and
   * writes under it - a rollback, or a restore from the Time Machine. Sent
   * again after every reconnect.
   */
  holdLock: 5,
  /**
   * room (empty), varUint count, then per note varString room, varUint seq:
   * notes this device knows up to `seq` and does not hold open. The server
   * answers with `changed` for each whose log is further on, and again
   * whenever a frame lands in one. Sent again, whole, after every reconnect.
   */
  watch: 6,
  /** room (empty), varUint count, then varString room each: no longer watched - held open, or gone. */
  unwatch: 7,
  /**
   * room (empty): is the connection still there? Answered with `pong` at once (0.9.41). A browser's WebSocket says
   * nothing while a network gone quietly leaves it open for minutes, and the server's own pings it answers unseen.
   * A server before 0.9.41 answers `error` - which says as much.
   */
  ping: 8,

  // server -> client
  /** room, varUint seq, varUint ts, varUint epoch, varUint8Array ciphertext */
  frame: 10,
  /** room, varUint uptoSeq, varUint epoch, varUint8Array ciphertext */
  snapshot: 11,
  /**
   * room, varUint headSeq, varUint epoch - everything readable has been sent;
   * for an epoch a note spends in a shared folder also varString folder,
   * varUint folder epoch: what its key derives from
   */
  caughtUp: 12,
  /** room, varUint ref, varUint seq */
  ack: 13,
  /** room, varUint epoch - a push used an old epoch, or the epoch moved; the folder tie as with caughtUp */
  rekey: 14,
  /** room, varString reason - access was taken away */
  revoked: 15,
  /** room, varString reason - never had access */
  denied: 16,
  /** varString kind, varString json - addressed to the account, not a room */
  notify: 17,
  /** varString message */
  error: 18,
  /**
   * room, varUint ref - the push was refused because the vault is locked
   * (`docs/TIMEMACHINE.md`): the device keeps it and sends it once the lock ends.
   */
  locked: 19,
  /** room, varUint headSeq - a watched note's log reaches further than the device knows; no content. */
  changed: 20,
  /**
   * room, varUint ref - the push was refused because the room's owner has used
   * up what the server lets an account store (`MYCEL_QUOTA_MB`): the device
   * keeps it and offers it again later.
   */
  full: 21,
  /** room (empty) - the answer to `ping`. */
  pong: 22
} as const

export type MuxMessage = (typeof MUX)[keyof typeof MUX]

/**
 * The close code of a vault socket whose token no longer holds - the
 * password was changed, or the account signed its other devices out. A
 * browser WebSocket cannot see the HTTP status of a refused upgrade, so the
 * server accepts the upgrade and closes with this instead.
 */
export const CLOSE_SIGNED_OUT = 4401

/** The close code of a vault socket whose vault was deleted on the server (0.9.24): retrying is no use. */
export const CLOSE_VAULT_DELETED = 4410

/** The close code of a link's socket whose link was revoked or expired (1.1): retrying is no use. */
export const CLOSE_LINK_ENDED = 4412

/** Where a link's page lies: `/s/<linkId>#<secret>` (1.1, `docs/PHASE9.md`); the guest's vault at `/s/`. */
export const LINK_PAGE = '/s/'

/** A link's socket: `/link/<linkId>`, its token as a subprotocol, as a vault's. */
export const LINK_SOCKET = '/link/'

/** The address a guest opens: the secret after the `#`, which a browser never sends anywhere. */
export function linkAddress(publicUrl: string, linkId: string, encodedSecret: string): string {
  return `${publicUrl.replace(/\/+$/, '')}${LINK_PAGE}${linkId}#${encodedSecret}`
}

/**
 * Links would open at a plain http:// address of another computer, where browsers hand a page no WebCrypto: the page
 * loads and opens nothing (1.0.13). This computer's own address is a secure one even over http.
 */
export function insecureLinkBase(publicUrl: string | null): boolean {
  if (!publicUrl) return false
  try {
    const url = new URL(publicUrl)
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.hostname.endsWith('.localhost')
    return url.protocol === 'http:' && !local
  } catch {
    return false
  }
}

/** How long a vault deleted on the server can be restored, before its data goes (the user, 2026-11-21). */
export const VAULT_DELETE_GRACE_MS = 7 * 24 * 60 * 60 * 1000

export const API = {
  health: '/health',
  config: '/auth/config',
  register: '/auth/register',
  login: '/auth/login',
  refresh: '/auth/refresh',
  password: '/auth/password',
  /** Replaces every key of the account (`docs/PHASE8.md`, S2); `/done` once its vaults are written anew. */
  replaceKeys: '/auth/replace',
  /** With a recovery code: the second wrapping, then `/commit` with a new name and password. */
  recover: '/auth/recover',
  account: '/account',
  /** Makes or replaces the recovery code; `/delete` removes it. */
  recovery: '/account/recovery',
  /** The second step of signing in with two-factor sign-in. */
  loginTotp: '/auth/login/totp',
  /** Turns two-factor sign-in on; `/off` turns it off. */
  totp: '/account/totp',
  /** Makes a backup key for one vault; `/delete` removes one. */
  backupKeys: '/account/backup-keys',
  /** A backup server signing in with its backup key. */
  backupLogin: '/auth/backup',
  /** The rooms of the vault a backup token reads. */
  backupRooms: '/backup/rooms',
  /**
   * Also `/vaults/:vaultId/lock`: the vault's lock (`docs/TIMEMACHINE.md`) -
   * taken, `/renew`ed and `/release`d by its holder, `/break`able by any device
   * of the account.
   */
  vaults: '/vaults',
  contacts: '/contacts',
  shares: '/shares',
  /** Shared folders: sharing, notes joining and leaving, revoking, ending. */
  folders: '/folders',
  /** Shares that ended, kept for the participant until one of their devices forked. */
  forks: '/forks',
  keys: '/keys',
  log: '/log',
  compactable: '/compactable',
  /** The rooms of a vault that took a frame since a moment: what planning a rollback must read. */
  changed: '/changed',
  /** When the notes of a vault took frames, to the minute: the Time Machine's ticks. */
  times: '/times',
  /** `/blobs/:account/:vaultId/...`: the encrypted contents of a vault's files. */
  blobs: '/blobs',
  /** A note's or folder's links (1.1): made, listed and revoked by its owner. */
  links: '/links',
  /** A link's guest signing in with the link's access key. */
  linkSignIn: '/links/sign-in'
} as const

/** Associated data for a frame: binds the ciphertext to its room and epoch. */
export function frameAad(room: string, epoch: number): string {
  return `${room}#${epoch}`
}

/** Associated data for a snapshot, so one can never be replayed as a frame or the reverse. */
export function snapshotAad(room: string, epoch: number): string {
  return `${frameAad(room, epoch)}:snapshot`
}

/** Associated data for presence. */
export function awarenessAad(room: string, epoch: number): string {
  return `${frameAad(room, epoch)}:awareness`
}
