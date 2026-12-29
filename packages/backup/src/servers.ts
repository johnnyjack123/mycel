import { createHash, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import {
  RESTORE_FOLDER,
  RESTORE_MANIFEST,
  checkParts,
  checkPercent,
  isHexId,
  isServerBackupPath,
  partFollowing,
  partRead,
  unsound,
  type CheckOutcome,
  type PartCheckOutcome,
  type ServerBackupChecks,
  type ServerBackupReport,
  type ServerStateCheck,
  type ServerBackupTask,
  type ServerConnected,
  type ServerGrant,
  type ServerRestoreManifest
} from '@mycel/shared'
import { OWN_FOLDER, checkHandedOver, entriesOf, exists, lookAt, makePrivateFolder, namesIn, openFolder, piecesOf, readJsonIfThere, removeFile, removeTree, writableFolder, writeWhole } from '@mycel/shared/files'
import { keepOf } from './config.js'
import { REPOSITORIES } from './folders.js'
import { log } from './log.js'
import { ResticError, type Restic, type ResticRepo, type SnapshotInfo } from './restic.js'
import { followedAt, guardReference, shrunk, type Counted } from './run.js'
import { RunLog } from './runLog.js'
import { atOf, nextAt } from './schedule.js'
import { ServerClient, ServerMirror } from './serverMirror.js'
import { checkServerState, type StateFinding } from './serverState.js'
import { AccessEnded } from './sync.js'

// Whole sync servers backed up here (`docs/SERVERBACKUP.md`). One is connected with an invitation as a vault is, by
// its operator; from then on this backup server asks it every minute when it is due, and reads it with the key it got.
//
//   servers/<serverId>/connection.json   the key, the repository's password, when it was connected
//   servers/<serverId>/state/            the copy of what the server holds; restic backs this folder up
//   servers/<serverId>/index.json        what lies in the copy
//   servers/<serverId>/job.json          the last backup, what the retention goes by
//   servers/<serverId>/confirmed         made by `server-confirm`, taken up by the next run
//   servers/<serverId>/full-check.json   the last `server-check`, written by the command line
//   logs/server-<serverId>.log           every backup and check, a line each (`RunLog`)

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const WEEK_MS = 7 * DAY_MS
/** A backup that failed is tried again after this long, however far apart they are. */
const RETRY_MS = HOUR_MS
const REPO_TIMEOUT_MS = 2 * 60 * 1000
const TAG = 'mycel-server'
/** More than this share of the notes, or of the other files, gone within a week: no earlier backup is let go of. */
const GUARD_PERCENT = 50
/**
 * Whatever the sync server says is to be kept, no backup younger than this is let go of. Which ones stay is set on the
 * server's command line and reaches this one from the server: whoever took that over needed two runs to have every good
 * backup forgotten (audit 12, M3).
 */
const KEEP_AT_LEAST = '30d'

interface Connection {
  serverId: string
  key: string
  password: string
  /** What the operator of this backup server called the invitation. */
  label: string
  connectedAt: number
}

type Report = Omit<ServerBackupReport, 'at'>

interface Job {
  startedAt?: number
  ok?: boolean
  error?: string
  /** The last good backup: when, restic's id, and the digest of what it holds. */
  goodAt?: number
  snapshot?: string
  digest?: string
  /** The policy it was let go by, to notice a change. */
  keep?: string
  /** The request of `mycel backup now` the last run answered. */
  askedAt?: number | null
  followed?: Counted[]
  held?: string
  /** Before 1.1.3: when the repository was last checked, and read in part. */
  checkAt?: number
  deepCheckAt?: number
  pruneAt?: number
  /** What came of the last run, until the sync server took it: it may be away just then. */
  untold?: { at: number; report: Report }
  checks?: { structure?: CheckOutcome; data?: PartCheckOutcome; state?: ServerStateCheck }
  /** Files of the server's data found damaged and not seen whole since. */
  damaged?: string[]
  /** Damaged files of the server's data the operator confirmed: they hold the retention no more. */
  acknowledged?: string[]
}

/** The last `server-check`, kept apart: the command line writes it while the backup server may write the job. */
type FullCheck = NonNullable<ServerBackupChecks['full']>

/** The findings worth a line of their own in the log; the rest are counted. */
const LOGGED_FINDINGS = 200

/** A failed restic as lines for the log: the message, and what restic said. */
function failureLines(error: unknown): string {
  const said = error instanceof ResticError ? error.stderr.trim().split('\n').filter(Boolean).slice(-20) : []
  return [reasonOf(error), ...said.map((line) => `  restic: ${line}`)].join('\n')
}

async function logFindings(runLog: RunLog, findings: readonly StateFinding[]): Promise<void> {
  for (const finding of findings.slice(0, LOGGED_FINDINGS)) await runLog.write(finding.level === 'error' ? 'ERROR' : 'WARN', `server data: ${finding.path} ${finding.what}`)
  if (findings.length > LOGGED_FINDINGS) await runLog.warn(`server data: ${findings.length - LOGGED_FINDINGS} more finding(s) not listed`)
}

export interface ServersOptions {
  server: string
  dataDir: string
  encryptedRoot: string
  restic: Restic
  name: string
  version: string
  now?: () => number
  /** Runs a backup between the vaults', never beside one. */
  exclusive: <T>(task: () => Promise<T>) => Promise<T>
}

const serversDir = (dataDir: string): string => join(dataDir, 'servers')
const serverDir = (dataDir: string, serverId: string): string => join(serversDir(dataDir), serverId)
const repositoryName = (serverId: string): string => `server-${serverId}`

function writeJson(path: string, value: unknown): Promise<void> {
  return writeWhole(path, JSON.stringify(value, null, 2), { mode: 0o600 })
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** 128 random bits, written so a person can copy them down. */
function makePassword(): string {
  return (randomBytes(16).toString('hex').match(/.{4}/g) as string[]).join('-')
}

function repoOf(encryptedRoot: string, connection: Connection): ResticRepo {
  return { repository: join(encryptedRoot, repositoryName(connection.serverId)), password: connection.password }
}

/** A task as the sync server sent it, its fields checked: no schedule is once a day, and no policy keeps everything. */
function taskOf(task: Partial<ServerBackupTask> | undefined): ServerBackupTask {
  const hours = task?.everyHours
  const checked: ServerBackupTask = {
    everyHours: typeof hours === 'number' && Number.isInteger(hours) && hours >= 0 ? hours : 24,
    keep: keepOf(task?.keep) ?? {},
    checkPercent: checkPercent(task?.checkPercent)
  }
  const at = atOf(task?.at)
  if (at) checked.at = at
  return checked
}

/** One connected server, as the operator's commands list it. */
export interface ListedServer {
  serverId: string
  label: string
  connectedAt: number
  lastAt: number | null
  ok: boolean
  error?: string
  goodAt: number | null
  held?: string
  checks: Omit<ServerBackupChecks, 'percent'>
  /** The file every backup and check of it is logged in. */
  logFile: string
}

export async function listServers(dataDir: string): Promise<ListedServer[]> {
  const found: ListedServer[] = []
  for (const serverId of (await namesIn(serversDir(dataDir))).filter(isHexId)) {
    const connection = await readJsonIfThere<Connection>(join(serverDir(dataDir, serverId), 'connection.json')).catch(() => null)
    if (!connection) continue
    const job = (await readJsonIfThere<Job>(join(serverDir(dataDir, serverId), 'job.json')).catch(() => null)) ?? {}
    const full = await readJsonIfThere<FullCheck>(join(serverDir(dataDir, serverId), 'full-check.json')).catch(() => null)
    found.push({
      serverId,
      label: connection.label,
      connectedAt: connection.connectedAt,
      lastAt: job.startedAt ?? null,
      ok: job.ok ?? true,
      error: job.error,
      goodAt: job.goodAt ?? null,
      held: job.held,
      checks: { ...job.checks, ...(full ? { full } : {}) },
      logFile: RunLog.forServer(dataDir, serverId).path
    })
  }
  return found
}

/** The states of a server that can be restored, oldest first. */
export async function serverStates(restic: Restic, dataDir: string, encryptedRoot: string, serverId: string): Promise<SnapshotInfo[]> {
  const connection = await readJsonIfThere<Connection>(join(serverDir(dataDir, serverId), 'connection.json'))
  if (!connection) throw new Error(`no server ${serverId} is connected`)
  return (await restic.snapshots(repoOf(encryptedRoot, connection), TAG)).sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
}

/** Forgets a server: its key and its copy go, its repository stays - with the password, which only this knew. */
export async function disconnectServer(dataDir: string, serverId: string): Promise<string> {
  const connection = await readJsonIfThere<Connection>(join(serverDir(dataDir, serverId), 'connection.json'))
  if (!connection) throw new Error(`no server ${serverId} is connected`)
  // The running backup server notices it gone within a minute, also in the middle of a run.
  await removeFile(join(serverDir(dataDir, serverId), 'connection.json'))
  await removeTree(serverDir(dataDir, serverId))
  return connection.password
}

async function hashOf(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const piece of piecesOf(path)) hash.update(piece)
  return hash.digest('hex')
}

/** Every file below a folder, by its whole path. */
async function filesBelow(folder: string): Promise<string[]> {
  const found: string[] = []
  for (const { path, kind } of await entriesOf(folder)) {
    if (kind === 'dir') found.push(...(await filesBelow(path)))
    else if (kind === 'file') found.push(path)
  }
  return found
}

/** Lays a state out for the sync server's operator to take over; the folder that goes into its data folder. */
export async function restoreServer(restic: Restic, dataDir: string, encryptedRoot: string, serverId: string, snapshot: string, now = Date.now()): Promise<{ folder: string; files: number; takenAt: number }> {
  const states = await serverStates(restic, dataDir, encryptedRoot, serverId)
  const matching = states.filter((state) => /^[0-9a-f]{4,64}$/.test(snapshot) && state.id.startsWith(snapshot))
  if (matching.length !== 1) throw new Error(matching.length === 0 ? `no backup ${snapshot}` : `${snapshot} begins more than one backup; give more of it`)
  const connection = (await readJsonIfThere<Connection>(join(serverDir(dataDir, serverId), 'connection.json'))) as Connection
  const restored = join(encryptedRoot, 'restored')
  await makePrivateFolder(restored)
  // The one place among the repositories this writes into itself.
  openFolder(restored, OWN_FOLDER)
  const folder = join(restored, new Date(now).toISOString().slice(0, 19).replace(/[:T]/g, '-'), RESTORE_FOLDER)
  await makePrivateFolder(folder)
  checkHandedOver(folder)
  await restic.restore(repoOf(encryptedRoot, connection), matching[0].id, '/state', folder)
  const manifest: ServerRestoreManifest = { format: 1, serverId, takenAt: Date.parse(matching[0].time), files: [] }
  for (const path of await filesBelow(folder)) {
    const relative = path.slice(folder.length + 1).split('\\').join('/')
    if (!isServerBackupPath(relative)) throw new Error(`the backup holds ${relative}, which is no file of a server`)
    manifest.files.push({ path: relative, size: (await lookAt(path))?.size ?? 0, sha256: await hashOf(path) })
  }
  await writeJson(join(folder, RESTORE_MANIFEST), manifest)
  return { folder, files: manifest.files.length, takenAt: manifest.takenAt }
}

/** How long `server-check` waits for a backup the running backup server is making meanwhile. */
const CHECK_WAIT_MINUTES = 120

/**
 * `mycel-backup server-check`: the whole repository read, decrypted and compared with the hash each piece was stored
 * under; the newest backup restored beside it and looked at as the server's data is after every run; every file of it
 * listed by its hash. Kept for the reports, and written to the server's log.
 */
export async function checkServerWhole(restic: Restic, dataDir: string, encryptedRoot: string, serverId: string, now: () => number = Date.now): Promise<FullCheck & { findings: StateFinding[] }> {
  const connection = await readJsonIfThere<Connection>(join(serverDir(dataDir, serverId), 'connection.json'))
  if (!connection) throw new Error(`no server ${serverId} is connected`)
  const repo = repoOf(encryptedRoot, connection)
  const runLog = RunLog.forServer(dataDir, serverId, now)
  const at = now()
  const target = join(serverDir(dataDir, serverId), 'check-restore')
  let result: FullCheck & { findings: StateFinding[] }
  try {
    await runLog.info('full check started: the whole repository read, the newest backup restored and looked at')
    await restic.check(repo, 'all', CHECK_WAIT_MINUTES)
    await runLog.info('full check: every piece of the repository read and its hash right')
    const newest = (await serverStates(restic, dataDir, encryptedRoot, serverId)).at(-1)
    if (!newest) throw new Error('the repository holds no backup yet')
    await removeTree(target)
    checkHandedOver(target)
    await restic.restore(repo, newest.id, '/state', target, CHECK_WAIT_MINUTES)
    const state = await checkServerState(target)
    await logFindings(runLog, state.findings)
    const errors = state.findings.filter((finding) => finding.level === 'error').length
    result = { at, ok: errors === 0, snapshot: newest.id, rooms: state.rooms, files: state.files, findings: state.findings }
    if (errors > 0) result.error = `the newest backup holds ${errors} damaged file(s) of the server's data`
    await runLog.write(errors > 0 ? 'ERROR' : 'INFO', `full check: backup ${newest.id.slice(0, 8)} restored and looked at - ${state.rooms} room(s), ${state.files} file(s), ${errors} damaged`)
  } catch (error) {
    result = { at, ok: false, error: reasonOf(error), findings: [] }
    await runLog.error(`full check failed: ${failureLines(error)}`)
  } finally {
    await removeTree(target).catch(() => undefined)
  }
  const { findings, ...kept } = result
  void findings
  await writeJson(join(serverDir(dataDir, serverId), 'full-check.json'), kept)
  return result
}

export class ServerBackups {
  private readonly servers = new Map<string, Connection>()
  private readonly running = new Set<string>()
  private looking = false
  /** What was last said about a server that could not be asked: once, not every minute. */
  private readonly said = new Map<string, string>()

  private constructor(private readonly options: ServersOptions) {}

  static async open(options: ServersOptions): Promise<ServerBackups> {
    const backups = new ServerBackups(options)
    for (const { serverId } of await listServers(options.dataDir)) {
      const connection = await readJsonIfThere<Connection>(join(serverDir(options.dataDir, serverId), 'connection.json'))
      if (connection) backups.servers.set(serverId, connection)
    }
    return backups
  }

  private get now(): number {
    return (this.options.now ?? Date.now)()
  }

  private dir(serverId: string): string {
    return serverDir(this.options.dataDir, serverId)
  }

  /** The servers connected now. */
  get connected(): string[] {
    return Array.from(this.servers.keys())
  }

  /**
   * A whole sync server handed over with an invitation. Only the one this backup server uses, which has to take the
   * key: whoever holds an invitation for a vault has no such key. One connected before keeps its repository.
   */
  async connect(grant: ServerGrant, label: string): Promise<ServerConnected> {
    if (!grant || typeof grant !== 'object' || typeof grant.serverId !== 'string' || !isHexId(grant.serverId) || typeof grant.key !== 'string' || !/^[0-9a-f]{64}$/.test(grant.key)) throw new Error('not a server')
    const { serverId } = grant
    let said: string
    try {
      said = (await new ServerClient(this.options.server, grant.key).info()).serverId
    } catch (error) {
      if (error instanceof AccessEnded) throw new Error('the sync server this backup server uses does not take that key: it is another server')
      throw error
    }
    if (said !== serverId) throw new Error('the sync server this backup server uses is another one')
    const unwritable = await writableFolder(this.options.encryptedRoot, REPOSITORIES)
    if (unwritable) throw new Error(unwritable)

    const before = this.servers.get(serverId)
    const given = typeof grant.password === 'string' && grant.password !== '' ? grant.password : null
    const connection: Connection = { serverId, key: grant.key, password: before?.password ?? given ?? makePassword(), label, connectedAt: this.now }
    let opened: 'opened' | 'created'
    try {
      opened = await this.options.restic.ensureRepo(repoOf(this.options.encryptedRoot, connection), REPO_TIMEOUT_MS)
    } catch (error) {
      if (!/password is wrong/.test(reasonOf(error))) throw error
      throw new Error(`encrypted/${repositoryName(serverId)} here holds a repository of this server from before, under another password. Give that one: mycel backup connect <invitation> <password> - or have the folder moved away`)
    }
    await makePrivateFolder(this.dir(serverId))
    await writeJson(join(this.dir(serverId), 'connection.json'), connection)
    this.servers.set(serverId, connection)
    this.said.delete(serverId)
    // Due at once, whatever the last backup of an earlier connection was - and that one is no news to this one.
    const job = await this.job(serverId)
    await this.saveJob(serverId, { ...job, startedAt: undefined, untold: undefined })
    log.info(`the whole sync server ${serverId} is connected${label ? ` (${label})` : ''}`)
    return { serverId, name: this.options.name, version: this.options.version, password: connection.password, repository: `encrypted/${repositoryName(serverId)}`, again: opened === 'opened' }
  }

  private async job(serverId: string): Promise<Job> {
    return (await readJsonIfThere<Job>(join(this.dir(serverId), 'job.json')).catch(() => null)) ?? {}
  }

  private saveJob(serverId: string, job: Job): Promise<void> {
    return writeJson(join(this.dir(serverId), 'job.json'), job)
  }

  /** Starts what is due. Every server is asked first: its schedule is kept there, and so is a backup asked for. */
  async tick(): Promise<void> {
    // One look at a time: a slow answer to one of two would start a run again that the other had started.
    if (this.looking) return
    this.looking = true
    try {
      await this.look()
    } finally {
      this.looking = false
    }
  }

  private async look(): Promise<void> {
    for (const [serverId, connection] of Array.from(this.servers)) {
      if (this.running.has(serverId)) continue
      if (!(await exists(join(this.dir(serverId), 'connection.json')))) {
        this.servers.delete(serverId)
        log.info(`the sync server ${serverId} was disconnected on the command line`)
        continue
      }
      const client = new ServerClient(this.options.server, connection.key)
      let task: ServerBackupTask
      let askedAt: number | null
      try {
        const info = await client.info()
        task = taskOf(info.task)
        askedAt = typeof info.askedAt === 'number' ? info.askedAt : null
        this.said.delete(serverId)
      } catch (error) {
        const reason = error instanceof AccessEnded ? 'the sync server ended the backup of itself ("mycel backup off", or another backup server was connected); its backups stay here' : reasonOf(error)
        if (this.said.get(serverId) !== reason) log.warn(`the sync server ${serverId} cannot be backed up: ${reason}`)
        this.said.set(serverId, reason)
        continue
      }
      const job = await this.job(serverId)
      await this.tell(serverId, client, job)
      if (askedAt === (job.askedAt ?? null) && !this.due(task, job)) continue
      void this.run(serverId, task, askedAt).catch((error: unknown) => log.error(`the backup of the sync server ${serverId} failed`, error))
    }
  }

  private due(task: ServerBackupTask, job: Job): boolean {
    if (job.startedAt === undefined) return true
    const next = task.at ? nextAt(task.at, job.startedAt) : task.everyHours > 0 ? job.startedAt + task.everyHours * HOUR_MS : Infinity
    return this.now >= (job.ok === false ? Math.min(next, job.startedAt + RETRY_MS) : next)
  }

  /** Tells the sync server how the last run went, unless it knows; tried again every minute until it does. */
  private async tell(serverId: string, client: ServerClient, job: Job): Promise<void> {
    if (!job.untold) return
    try {
      await client.report({ ...job.untold.report, agoMs: Math.max(0, this.now - job.untold.at) })
    } catch (error) {
      log.warn('the sync server was not told yet how its backup went', error)
      return
    }
    job.untold = undefined
    await this.saveJob(serverId, job)
  }

  /** One backup; what came of it is kept here and told the server. */
  async run(serverId: string, task: ServerBackupTask, askedAt: number | null): Promise<Report> {
    const connection = this.servers.get(serverId)
    if (!connection || this.running.has(serverId)) throw new Error('that server is not connected, or being backed up')
    this.running.add(serverId)
    try {
      return await this.options.exclusive(async () => {
        const client = new ServerClient(this.options.server, connection.key)
        const job = await this.job(serverId)
        job.startedAt = this.now
        job.askedAt = askedAt
        const runLog = this.logOf(serverId)
        let report: Report
        try {
          report = await this.backUp(connection, client, task, job)
          job.ok = true
          job.error = undefined
          await runLog.info(
            report.unchanged
              ? `backup: nothing changed since ${report.snapshot?.slice(0, 8) ?? 'the last one'}, which holds the server as it is`
              : `backup ${report.snapshot?.slice(0, 8) ?? ''} made and read back: ${report.bytes ?? 0} bytes of data, the repository grew by ${report.added ?? 0}`
          )
        } catch (error) {
          report = { ok: false, error: reasonOf(error) }
          if (job.held) report.held = job.held
          job.ok = false
          job.error = report.error
          log.error(`the backup of the sync server ${serverId} failed`, error)
          await runLog.error(`backup failed: ${failureLines(error)}`)
        }
        report.checks = await this.checksOf(serverId, task, job)
        job.untold = { at: this.now, report }
        // Disconnected meanwhile: what the run wrote goes with the rest.
        if (await exists(join(this.dir(serverId), 'connection.json'))) {
          await this.saveJob(serverId, job)
          await this.tell(serverId, client, job)
        } else await removeTree(this.dir(serverId))
        return report
      })
    } finally {
      this.running.delete(serverId)
    }
  }

  private logOf(serverId: string): RunLog {
    return RunLog.forServer(this.options.dataDir, serverId, this.options.now)
  }

  /** What the checks are at, for the report: the run's own, and the last `server-check` the command line made. */
  private async checksOf(serverId: string, task: ServerBackupTask, job: Job): Promise<ServerBackupChecks> {
    const full = await readJsonIfThere<FullCheck>(join(this.dir(serverId), 'full-check.json')).catch(() => null)
    return { percent: checkPercent(task.checkPercent), ...job.checks, ...(full ? { full } : {}) }
  }

  private async backUp(connection: Connection, client: ServerClient, task: ServerBackupTask, job: Job): Promise<Report> {
    const { serverId } = connection
    const { restic } = this.options
    const dir = this.dir(serverId)
    const runLog = this.logOf(serverId)
    const mirror = new ServerMirror(dir, client)
    const now = await mirror.pull()
    if (now.serverId !== serverId) throw new Error('another server answered')

    const checks = (job.checks ??= {})
    const percent = checkPercent(task.checkPercent)
    const parts = checkParts(percent)
    const at = this.now
    const dataDue = at - (checks.data?.at ?? job.deepCheckAt ?? 0) >= WEEK_MS
    const structureDue = dataDue || at - (checks.structure?.at ?? job.checkAt ?? 0) >= DAY_MS

    // The server's data as far as it can be told without a key: what came in now, and once a week all of it.
    const state = await checkServerState(mirror.root, dataDue ? undefined : now.changed)
    const errors = state.findings.filter((finding) => finding.level === 'error')
    const warnings = state.findings.length - errors.length
    await logFindings(runLog, state.findings)
    await runLog.write(errors.length > 0 ? 'ERROR' : 'INFO', `server data checked, ${dataDue ? 'all of it' : 'what changed'}: ${state.rooms} room(s), ${state.files} file(s), ${errors.length} damaged, ${warnings} warning(s)`)
    // Damaged stays damaged until a check sees it whole again: what changed alone is looked at most runs.
    const looked = dataDue ? null : new Set([...now.changed.rooms.map((room) => `${room}/`), ...now.changed.files])
    const stillDamaged = (job.damaged ?? []).filter((path) => looked !== null && !looked.has(path) && !looked.has(`${path.slice(0, path.lastIndexOf('/'))}/`))
    job.damaged = Array.from(new Set([...stillDamaged, ...errors.map((finding) => finding.path)])).sort()
    checks.state = { at, ok: job.damaged.length === 0, whole: dataDue, rooms: state.rooms, files: state.files, errors: job.damaged.length, warnings }
    if (job.damaged.length > 0) checks.state.error = `${job.damaged.length} damaged, e.g. ${job.damaged[0]}`

    const confirmed = await exists(join(dir, 'confirmed'))
    if (confirmed) {
      job.held = undefined
      job.acknowledged = job.damaged
    }
    const counts: Counted = { at: this.now, notes: now.notes, files: now.blobs }
    const lost = confirmed ? [] : shrunk(guardReference(job.followed ?? []), counts, GUARD_PERCENT, 1)
    const unknown = job.damaged.filter((path) => !(job.acknowledged ?? []).includes(path))
    if (lost.length > 0) {
      const words = lost.map((kind) => `${kind.now} ${kind.what} (${kind.before} in the week before)`).join(' and ')
      job.held = `the server has ${words}. If that is right, run "mycel-backup server-confirm" on the backup server`
    } else if (unknown.length > 0) {
      job.held = `${unknown.length} file(s) of the server's data are damaged (the backup server's ${runLog.path} names them). If that is known, run "mycel-backup server-confirm" on the backup server`
    } else if (!job.held) job.followed = followedAt(job.followed ?? [], counts, confirmed)
    if (job.held) await runLog.warn(`no earlier backup is let go of: ${job.held}`)

    const repo = repoOf(this.options.encryptedRoot, connection)
    const policy = JSON.stringify(task.keep)
    const held = job.held === undefined ? {} : { held: job.held }
    if (!structureDue && job.digest === now.digest && job.snapshot && (job.keep === policy || job.held || unsound(checks))) {
      job.goodAt = this.now
      if (confirmed) await removeFile(join(dir, 'confirmed'))
      return { ok: true, unchanged: true, snapshot: job.snapshot, bytes: now.bytes, ...held }
    }

    await restic.ensureRepo(repo, REPO_TIMEOUT_MS)
    const summary = await restic.backupFolder(repo, dir, ['state'], [TAG, `server-${serverId}`])
    await this.readBack(repo, summary.snapshotId, mirror)
    job.snapshot = summary.snapshotId
    job.digest = now.digest
    job.goodAt = this.now
    if (structureDue) {
      // With a part to read restic checks the structure too: one run of it for both.
      const checkedAt = this.now
      const read = dataDue ? { ...partFollowing(checks.data, parts, checkedAt), parts } : null
      try {
        await restic.check(repo, read ? `${read.part}/${read.parts}` : undefined)
        checks.structure = { at: checkedAt, ok: true }
        if (read) checks.data = partRead(checks.data, read, { at: checkedAt, ok: true })
        await runLog.info(read ? `repository checked, and part ${read.part} of ${read.parts} of its data read in full (${percent} %): no error` : 'repository checked: no error')
      } catch (error) {
        const failed = { at: checkedAt, ok: false, error: reasonOf(error) }
        checks.structure = failed
        if (read) checks.data = partRead(checks.data, read, failed)
        await runLog.error(`repository check${read ? ` with part ${read.part} of ${read.parts} of its data` : ''} failed: ${failureLines(error)}`)
        throw error
      }
    }
    // Last, and not while the repository has an error: what stands beside it may be the only backup that still reads.
    if (unsound(checks)) await runLog.warn('no earlier backup is let go of: the last check of the repository found an error')
    else if (!job.held) {
      await restic.forget(repo, task.keep, `server-${serverId}`, KEEP_AT_LEAST)
      job.keep = policy
      if (this.now - (job.pruneAt ?? 0) >= WEEK_MS) {
        await restic.prune(repo)
        job.pruneAt = this.now
      }
    }
    if (confirmed) await removeFile(join(dir, 'confirmed'))
    log.info(`the sync server ${serverId} is backed up: ${now.notes} note(s), ${now.blobs} file(s), ${now.fetched} fetched, ${summary.dataAdded} bytes added`)
    return { ok: true, snapshot: summary.snapshotId, bytes: now.bytes, added: summary.dataAdded, ...held }
  }

  /** The new backup listed: every file of the copy in it, as long as it is here. restic checks the content itself. */
  private async readBack(repo: ResticRepo, snapshot: string, mirror: ServerMirror): Promise<void> {
    const there = new Map((await this.options.restic.ls(repo, snapshot)).filter((entry) => entry.type === 'file').map((entry) => [entry.path, entry.size ?? 0]))
    const expected = mirror.listed()
    for (const [path, size] of expected) if (there.get(`/state/${path}`) !== size) throw new Error(`the backup does not hold ${path} as it is`)
    if (there.size !== expected.size) throw new Error(`the backup holds ${there.size} files, the copy ${expected.size}`)
  }
}
