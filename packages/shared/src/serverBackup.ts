import type { CheckOutcome, PartCheckOutcome } from './backupChecks.js'
import { isHexId } from './protocol.js'
import type { BackupAt, KeepPolicy } from './types.js'

// The whole sync server backed up by a backup server (`docs/SERVERBACKUP.md`): what the two say to each other, and
// which files of the server's data folder are given out. Both ends check every path by the same rule: the server what
// it is asked for, the backup server what it is told to write on its disk.

/** The routes a server key opens, and nothing else does. */
export const SERVER_BACKUP = {
  info: '/server-backup',
  list: '/server-backup/list',
  room: '/server-backup/room',
  file: '/server-backup/file',
  report: '/server-backup/report'
} as const

/** When the server is backed up, and how many backups are kept; set on the sync server's command line. */
export interface ServerBackupTask {
  /** How often, unless `at` says when; 0: only when asked for. */
  everyHours: number
  at?: BackupAt
  keep: KeepPolicy
  /** The share of the repository each weekly check reads (`checkPercent`); absent: the default. */
  checkPercent?: number
}

/** The server's data as a run fetched it, looked at without a key: rooms whole, files as long as their records say. */
export interface ServerStateCheck extends CheckOutcome {
  /** All of it (once a week), or only what the run fetched. */
  whole: boolean
  rooms: number
  files: number
  errors: number
  warnings: number
}

/** What the checks of a whole server's backups are at, told to the sync server with every report. */
export interface ServerBackupChecks {
  percent: number
  /** The repository's own check, every day. */
  structure?: CheckOutcome
  /** A part of the repository read in full, every week the next. */
  data?: PartCheckOutcome
  state?: ServerStateCheck
  /** The last `mycel-backup server-check`: everything read, the newest backup restored and looked at. */
  full?: CheckOutcome & { snapshot?: string; rooms?: number; files?: number }
}

export interface ServerBackupInfo {
  serverId: string
  version: string
  task: ServerBackupTask
  /** When `mycel backup now` last asked for one. */
  askedAt: number | null
  /** What changes whenever the accounts do: rooms and the keys that open them belong together in a backup. */
  accounts: string
}

/** A room's folder below the data folder, and what changes whenever one of its files does. */
export interface ServerBackupRoom {
  dir: string
  tag: string
}

export interface ServerBackupFile {
  path: string
  size: number
  mtime: number
}

/** `?part=rooms` answers the rooms, `?part=files` everything else: asked for after the rooms were fetched. */
export interface ServerBackupList {
  rooms?: ServerBackupRoom[]
  files?: ServerBackupFile[]
}

/** How a backup went, told to the sync server for `mycel backup status`. */
export interface ServerBackupReport {
  /** When it ended, by the sync server's clock. */
  at: number
  ok: boolean
  error?: string
  /** restic's id of the backup. */
  snapshot?: string
  /** Nothing had changed since the last one, which holds the server as it is. */
  unchanged?: boolean
  /** What the server's state takes, and what this backup added to the repository. */
  bytes?: number
  added?: number
  /** Why no earlier backup is let go of until the operator confirms. */
  held?: string
  checks?: ServerBackupChecks
}

/** The same on its way: how long ago it ended, since the two clocks need not agree and the server may have been away. */
export interface ServerBackupReported extends Omit<ServerBackupReport, 'at'> {
  agoMs: number
}

/** Handed to the backup server inside the session an invitation opens. */
export interface ServerGrant {
  serverId: string
  key: string
  /** The repository's password, when one from before lies on the backup server. */
  password?: string
}

export interface ServerConnected {
  serverId: string
  /** What the backup server is called. */
  name: string
  version: string
  password: string
  /** The repository's folder, as the backup server's operator finds it. */
  repository: string
  /** It was connected before, and carries on with the repository it had. */
  again: boolean
}

/** Where a state to restore is put in the data folder, and the file in it that says what it holds. */
export const RESTORE_FOLDER = 'restore'
export const RESTORE_MANIFEST = 'restore.json'

export interface ServerRestoreManifest {
  format: 1
  serverId: string
  takenAt: number
  files: Array<{ path: string; size: number; sha256: string }>
}

/** What a server's state is made of, at the top of its data folder. */
export const SERVER_STATE = ['users', 'contacts.json', 'accounts.json', 'server.json'] as const

const ROOM_FILE = /^(?:meta\.json|log\.bin|snap-\d{1,16}\.bin)$/
const FORK_FILE = /^[0-9a-f]{32}(?:\.log)?\.json$/
const BLOB_FILE = /^[0-9a-f]{32}(?:\.json)?$/

/** A file of a room's folder. */
export function isServerBackupRoomFile(name: string): boolean {
  return ROOM_FILE.test(name)
}

/** A room's folder: an account's vault's index, settings, a note or a shared folder. */
export function isServerBackupRoom(dir: unknown): dir is string {
  if (typeof dir !== 'string') return false
  const [users, account, vault, kind, id, ...rest] = dir.split('/')
  if (users !== 'users' || !isHexId(account ?? '') || !isHexId(vault ?? '') || rest.length > 0) return false
  if (kind === 'index' || kind === 'settings') return id === undefined
  return (kind === 'notes' || kind === 'folders') && isHexId(id ?? '')
}

/**
 * A file outside the rooms. Named one by one, and the secret that signs tokens is not among them: whoever takes the
 * backup server over must not be able to act as a device.
 */
export function isServerBackupFile(path: unknown): path is string {
  if (typeof path !== 'string') return false
  const parts = path.split('/')
  if (parts.length === 1) return path === 'accounts.json' || path === 'contacts.json' || path === 'server.json'
  if (parts[0] !== 'users' || !isHexId(parts[1])) return false
  if (parts.length === 4) return parts[2] === 'forks' && FORK_FILE.test(parts[3])
  if (parts.length === 5) return isHexId(parts[2]) && parts[3] === 'blobs' && BLOB_FILE.test(parts[4])
  return false
}

/** Any file of a server's state. */
export function isServerBackupPath(path: unknown): path is string {
  if (isServerBackupFile(path)) return true
  if (typeof path !== 'string') return false
  const cut = path.lastIndexOf('/')
  return cut > 0 && isServerBackupRoom(path.slice(0, cut)) && isServerBackupRoomFile(path.slice(cut + 1))
}
