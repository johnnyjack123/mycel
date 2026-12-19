import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { open, readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import {
  SERVER_BACKUP,
  isHexId,
  isServerBackupFile,
  isServerBackupRoom,
  type ServerBackupChecks,
  type ServerBackupFile,
  type ServerBackupInfo,
  type ServerBackupList,
  type ServerBackupReport,
  type ServerBackupRoom,
  type ServerBackupTask
} from '@mycel/shared'
import pkg from '../package.json' with { type: 'json' }
import { ensureDir, withFileLock, writeDurable } from './durable.js'
import { readRoomFiles, roomTag } from './log.js'

// The whole server handed to a backup server (`docs/SERVERBACKUP.md`): the operator's connection to it, kept beside
// the data, and the routes its key opens. They read, and take a report of how a backup went; nothing here writes
// anything an account has.

const FILE = 'server-backup.json'
const LOCK = 'server-backup.lock'
/** How long a key just made may be used before the command that made it said the connection stands. */
const CONNECTING_MS = 10 * 60 * 1000
const REPORTS_KEPT = 20
const STATS_AT_ONCE = 64

export const DEFAULT_SERVER_BACKUP: ServerBackupTask = {
  everyHours: 24,
  keep: { last: 3, daily: 7, weekly: 5, monthly: 12, yearly: 3 }
}

export interface ConnectedBackup {
  name: string
  version: string
  repository: string
  connectedAt: number
}

export interface StoredServerBackup {
  task: ServerBackupTask
  /** SHA-256 of the key the connected backup server holds. */
  keyHash?: string
  /** A key on its way to a backup server; the one before works until this one arrived. */
  connecting?: { keyHash: string; at: number }
  backup?: ConnectedBackup
  askedAt: number | null
  /** Oldest first. */
  reports: ServerBackupReport[]
}

const hashOf = (key: string): string => createHash('sha256').update(key).digest('hex')

function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex')
  const right = Buffer.from(b, 'hex')
  return left.length === right.length && timingSafeEqual(left, right)
}

/** The operator's backup server: the command line changes it, the running server reads it. */
export class ServerBackupStore {
  constructor(private readonly dataDir: string) {}

  async read(): Promise<StoredServerBackup> {
    try {
      const stored = JSON.parse(await readFile(join(this.dataDir, FILE), 'utf8')) as Partial<StoredServerBackup>
      return { ...stored, task: stored.task ?? DEFAULT_SERVER_BACKUP, askedAt: stored.askedAt ?? null, reports: stored.reports ?? [] }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      return { task: DEFAULT_SERVER_BACKUP, askedAt: null, reports: [] }
    }
  }

  /** Read, changed and written back, with no other process in between. */
  private async update<T>(change: (stored: StoredServerBackup) => T): Promise<T> {
    await ensureDir(this.dataDir)
    return withFileLock(join(this.dataDir, LOCK), async () => {
      const stored = await this.read()
      const result = change(stored)
      await writeDurable(join(this.dataDir, FILE), JSON.stringify(stored, null, 2))
      return result
    })
  }

  /** A new key, to hand to a backup server; `connected` makes it the one that counts. */
  async makeKey(now = Date.now()): Promise<string> {
    const key = randomBytes(32).toString('hex')
    await this.update((stored) => {
      stored.connecting = { keyHash: hashOf(key), at: now }
    })
    return key
  }

  async connected(key: string, backup: ConnectedBackup): Promise<void> {
    await this.update((stored) => {
      stored.keyHash = hashOf(key)
      stored.connecting = undefined
      stored.backup = backup
      stored.reports = []
    })
  }

  /** The key never arrived: it opens nothing, and the connection from before stays. */
  async notConnected(): Promise<void> {
    await this.update((stored) => {
      stored.connecting = undefined
    })
  }

  /** Whether there was a connection to end. */
  off(): Promise<boolean> {
    return this.update((stored) => {
      const had = stored.keyHash !== undefined
      stored.keyHash = undefined
      stored.connecting = undefined
      stored.backup = undefined
      return had
    })
  }

  setTask(change: (task: ServerBackupTask) => ServerBackupTask): Promise<ServerBackupTask> {
    return this.update((stored) => {
      stored.task = change(stored.task)
      return stored.task
    })
  }

  ask(now = Date.now()): Promise<void> {
    return this.update((stored) => {
      stored.askedAt = now
    })
  }

  report(report: ServerBackupReport): Promise<void> {
    return this.update((stored) => {
      stored.reports = [...stored.reports, report].slice(-REPORTS_KEPT)
    })
  }

  /** Whether this key is a connected backup server's, or one just being handed to one. */
  async holds(key: string, now = Date.now()): Promise<boolean> {
    if (!key) return false
    const stored = await this.read()
    const hash = hashOf(key)
    return (stored.keyHash !== undefined && sameHash(stored.keyHash, hash)) || this.underWay(stored, hash, now)
  }

  /** Whether this key is being handed over right now: only then does the relay take it for a device's token. */
  async connecting(key: string, now = Date.now()): Promise<boolean> {
    return key !== '' && this.underWay(await this.read(), hashOf(key), now)
  }

  private underWay(stored: StoredServerBackup, hash: string, now: number): boolean {
    return stored.connecting !== undefined && now - stored.connecting.at < CONNECTING_MS && sameHash(stored.connecting.keyHash, hash)
  }
}

async function names(dir: string): Promise<string[]> {
  try {
    return await readdir(dir)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return []
    throw error
  }
}

async function inGroups<T, R>(items: readonly T[], task: (item: T) => Promise<R | null>): Promise<R[]> {
  const found: R[] = []
  for (let at = 0; at < items.length; at += STATS_AT_ONCE) {
    for (const result of await Promise.all(items.slice(at, at + STATS_AT_ONCE).map(task))) if (result !== null) found.push(result)
  }
  return found
}

/** Every account's folder, and every vault's in it. */
async function vaultFolders(dataDir: string): Promise<{ accounts: string[]; vaults: string[] }> {
  const accounts = (await names(join(dataDir, 'users'))).filter(isHexId).map((account) => `users/${account}`)
  const vaults: string[] = []
  for (const account of accounts) for (const vault of (await names(join(dataDir, account))).filter(isHexId)) vaults.push(`${account}/${vault}`)
  return { accounts, vaults }
}

export async function listRooms(dataDir: string): Promise<ServerBackupRoom[]> {
  const dirs: string[] = []
  for (const vault of (await vaultFolders(dataDir)).vaults) {
    dirs.push(`${vault}/index`, `${vault}/settings`)
    for (const kind of ['notes', 'folders']) for (const id of await names(join(dataDir, vault, kind))) dirs.push(`${vault}/${kind}/${id}`)
  }
  return inGroups(dirs.filter(isServerBackupRoom), async (dir) => {
    const tag = await roomTag(dataDir, dir)
    return tag === null ? null : { dir, tag }
  })
}

/** Everything but the rooms, the accounts last. */
export async function listFiles(dataDir: string): Promise<ServerBackupFile[]> {
  const { accounts, vaults } = await vaultFolders(dataDir)
  const paths: string[] = []
  for (const vault of vaults) for (const name of await names(join(dataDir, vault, 'blobs'))) paths.push(`${vault}/blobs/${name}`)
  for (const account of accounts) for (const name of await names(join(dataDir, account, 'forks'))) paths.push(`${account}/forks/${name}`)
  paths.push('contacts.json', 'server.json', 'accounts.json')
  return inGroups(paths.filter(isServerBackupFile), async (path) => {
    const found = await stat(join(dataDir, path)).catch(() => null)
    return found?.isFile() ? { path, size: found.size, mtime: found.mtimeMs } : null
  })
}

/**
 * What tells whether the accounts changed. A backup holds the rooms and the keys that open them: accounts read after
 * *Replace all keys* beside rooms read before it would fit no longer, so a backup is whole only when this stayed.
 */
async function accountsTag(dataDir: string): Promise<string> {
  const found = await stat(join(dataDir, 'accounts.json')).catch(() => null)
  return found ? `${found.size}:${found.mtimeMs}:${found.ino}` : ''
}

/** A report as the backup server sent it, its fields of the types they claim; null for anything else. */
const text = (value: unknown): string | undefined => (typeof value === 'string' ? value.slice(0, 500) : undefined)
const time = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined)
const count = (value: unknown): number => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0)

/** One check's outcome as the backup server told it; null for anything else. */
function outcomeOf(value: unknown): { at: number; ok: boolean; error?: string } | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const at = time(raw.at)
  if (at === undefined || typeof raw.ok !== 'boolean') return null
  const error = text(raw.error)
  return error === undefined ? { at, ok: raw.ok } : { at, ok: raw.ok, error }
}

/** The checks a report carries, only what reads as such kept: `mycel backup status` prints it. */
function checksOf(value: unknown): ServerBackupChecks | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  const checks: ServerBackupChecks = { percent: count(raw.percent) }
  const structure = outcomeOf(raw.structure)
  if (structure) checks.structure = structure
  const data = outcomeOf(raw.data)
  if (data) {
    const part = raw.data as Record<string, unknown>
    const round = part.lastRound as Record<string, unknown> | undefined
    checks.data = { ...data, part: count(part.part), parts: count(part.parts), roundFrom: time(part.roundFrom) ?? data.at }
    const from = time(round?.from)
    const to = time(round?.to)
    if (from !== undefined && to !== undefined) checks.data.lastRound = { from, to }
  }
  const state = outcomeOf(raw.state)
  if (state) {
    const seen = raw.state as Record<string, unknown>
    checks.state = { ...state, whole: seen.whole === true, rooms: count(seen.rooms), files: count(seen.files), errors: count(seen.errors), warnings: count(seen.warnings) }
  }
  const full = outcomeOf(raw.full)
  if (full) {
    const whole = raw.full as Record<string, unknown>
    checks.full = { ...full, rooms: count(whole.rooms), files: count(whole.files) }
    if (typeof whole.snapshot === 'string' && /^[0-9a-f]{8,64}$/.test(whole.snapshot)) checks.full.snapshot = whole.snapshot
  }
  return checks
}

function reportOf(body: unknown, now: number): ServerBackupReport | null {
  if (!body || typeof body !== 'object') return null
  const raw = body as Record<string, unknown>
  if (typeof raw.ok !== 'boolean') return null
  const ago = typeof raw.agoMs === 'number' && Number.isFinite(raw.agoMs) && raw.agoMs > 0 ? raw.agoMs : 0
  const report: ServerBackupReport = { at: Math.round(now - ago), ok: raw.ok }
  if (typeof raw.error === 'string') report.error = raw.error.slice(0, 500)
  if (typeof raw.held === 'string') report.held = raw.held.slice(0, 500)
  if (typeof raw.snapshot === 'string' && /^[0-9a-f]{8,64}$/.test(raw.snapshot)) report.snapshot = raw.snapshot
  if (raw.unchanged === true) report.unchanged = true
  if (typeof raw.bytes === 'number' && Number.isFinite(raw.bytes)) report.bytes = raw.bytes
  if (typeof raw.added === 'number' && Number.isFinite(raw.added)) report.added = raw.added
  const checks = checksOf(raw.checks)
  if (checks) report.checks = checks
  return report
}

/** The routes of `SERVER_BACKUP`. Who asks holds the key: checked before every route, in `createHttpApp`. */
export function registerServerBackup(app: FastifyInstance, dataDir: string, store: ServerBackupStore, serverId: () => Promise<string>): void {
  app.get(SERVER_BACKUP.info, async (): Promise<ServerBackupInfo> => {
    const { task, askedAt } = await store.read()
    return { serverId: await serverId(), version: pkg.version, task, askedAt, accounts: await accountsTag(dataDir) }
  })

  app.get<{ Querystring: { part?: string } }>(SERVER_BACKUP.list, async (request): Promise<ServerBackupList> =>
    request.query.part === 'files' ? { files: await listFiles(dataDir) } : { rooms: await listRooms(dataDir) }
  )

  // A room's files in one answer: the length of a JSON head, the head naming them, their bytes one after another.
  app.get<{ Querystring: { dir?: string } }>(SERVER_BACKUP.room, async (request, reply) => {
    const { dir } = request.query
    if (!isServerBackupRoom(dir)) return reply.code(400).send({ error: 'not a room' })
    const room = await readRoomFiles(dataDir, dir)
    if (!room) return reply.code(404).send({ error: 'no such room' })
    const head = Buffer.from(JSON.stringify({ tag: room.tag, files: room.files.map(({ name, data }) => ({ name, size: data.length })) }), 'utf8')
    const length = Buffer.alloc(4)
    length.writeUInt32BE(head.length)
    return reply.type('application/octet-stream').send(Buffer.concat([length, head, ...room.files.map(({ data }) => data)]))
  })

  app.get<{ Querystring: { path?: string } }>(SERVER_BACKUP.file, async (request, reply) => {
    const { path } = request.query
    if (!isServerBackupFile(path)) return reply.code(400).send({ error: 'not a file of the backup' })
    const handle = await open(join(dataDir, path), 'r').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (!handle) return reply.code(404).send({ error: 'no such file' })
    const { size, mtimeMs } = await handle.stat()
    void reply.type('application/octet-stream').header('content-length', size).header('x-mycel-mtime', String(mtimeMs))
    if (size === 0) {
      await handle.close()
      return reply.send(Buffer.alloc(0))
    }
    return reply.send(handle.createReadStream({ start: 0, end: size - 1 }))
  })

  app.post(SERVER_BACKUP.report, { bodyLimit: 16 * 1024 }, async (request, reply) => {
    const report = reportOf(request.body, Date.now())
    if (!report) return reply.code(400).send({ error: 'not a report' })
    await store.report(report)
    if (!report.ok) app.log.warn(`the backup of this server failed: ${report.error ?? 'no reason given'}`)
    return { ok: true }
  })
}
