import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import {
  BACKUP_GUARD_DEFAULT,
  checkParts,
  checkPercent,
  partFollowing,
  partRead,
  unsound,
  type BackupChecksStatus,
  type BackupGrant,
  type CopyChecks,
  type KeepPolicy,
  type RepositoryChecks
} from '@mycel/shared'
import { makeFolder, openFile, readJsonIfThere, removeTree, writeWhole } from '@mycel/shared/files'
import { Cache } from './cache.js'
import { bytesOf, chunksOf, hashOf, sizeOf } from './content.js'
import { fetchBlobs, fetchRooms } from './fetch.js'
import { VaultKeys } from './keys.js'
import { buildLayout, vaultFolder, type OutFile, type VaultLayout } from './layout.js'
import { log } from './log.js'
import { RunLog } from './runLog.js'
import { ResticError, type Restic, type ResticRepo } from './restic.js'
import { AccessEnded, SyncClient } from './sync.js'
import { TarHasher } from './tarcheck.js'
import { TarWriter } from './tar.js'
import { TrustedRefused, alignTrusted, type CopyVerify } from './trusted.js'

// One backup of one vault: fetch what changed into the encrypted cache, decide
// what the backup holds, decrypt it in memory, hand it to restic, check that
// it reads back, and then bring the trusted copy level.

export interface Destination {
  id: string
  repository: string
  password: string
  env?: Record<string, string>
  keep?: KeepPolicy
}

export interface JobConfig {
  destinations: Destination[]
  /** A folder for the decrypted copy of the newest version; null for none. */
  trusted: string | null
  /** The share of the notes, or of the files, in percent, that may vanish before the copy waits; 0: never. */
  trustedGuard?: number
  /** The share of each repository, and of the copy, a weekly check reads (`checkPercent`); absent: the default. */
  checkPercent?: number
}

export interface Job {
  /** Names the job's folder on the backup server; one per connected vault. */
  id: string
  grant: BackupGrant
  config: JobConfig
}

export interface DestinationReport {
  id: string
  ok: boolean
  notesSnapshot?: string
  filesSnapshot?: string
  /** No file changed since this destination's last files snapshot, so none was made. */
  filesUnchanged?: boolean
  /**
   * Nothing at all changed since this destination's last backup: restic was not
   * started, and its last snapshots hold the vault as it is.
   */
  unchanged?: boolean
  /** `quick` every run; `deep` reads a part of the stored data and every file back. Absent when unchanged. */
  checked?: 'quick' | 'deep'
  error?: string
}

export interface TrustedReport {
  ok: boolean
  /** Why the copy was left as it was. */
  held?: string
  /** The same in numbers, for a device to show. */
  shrunk?: Shrunk[]
  written?: number
  deleted?: number
  kept?: number
  /** Files of the copy found damaged, or gone, and written anew. */
  damaged?: number
  missing?: number
  error?: string
}

export interface RunReport {
  jobId: string
  vaultId: string
  startedAt: number
  finishedAt: number
  /** Every destination backed up and checked, and the trusted copy not failed. */
  ok: boolean
  /** Why nothing was backed up at all. */
  error?: string
  /** The backup key no longer opens the vault: a device has to connect it again. */
  accessEnded?: boolean
  notes: number
  files: number
  fetched: { rooms: number; blobs: number; bytes: number }
  /** Rooms whose log was another one than before - a sync server restored from a copy. */
  diverged: number
  problems: string[]
  destinations: DestinationReport[]
  trusted?: TrustedReport
  /** The repositories forgot no backup this time, and go on keeping every one until the person confirms: why, in words. */
  retention?: { held: string; shrunk?: Shrunk[] }
  /** What every repository's and the copy's checks are at after this run. */
  checks?: BackupChecksStatus
}

export interface RunnerOptions {
  /** The backup server's data folder: `vaults/<job>/` holds the cache and the job's state. */
  dataDir: string
  /** The RAM disk the notes are laid out in during a run. */
  workDir: string
  restic: Restic
  now?: () => number
  /** Notes read back from each new snapshot and compared. */
  samples?: number
  /** How often the stored data is read in part, and every file of the files snapshot in full. */
  deepCheckMs?: number
  /**
   * How often restic checks the structure of the whole repository. Every new
   * snapshot is read back in any case; the structure took longer with every
   * backup, and a backup asked for before a restore waited for it.
   */
  checkMs?: number
  /** How often a destination is pruned after `forget`. */
  pruneMs?: number
  /** How often every room is fetched again, not only those whose tag changed. */
  verifyCacheMs?: number
  /** Fewer notes, or files, than this when the copy last followed: the guard does not count them. */
  vanishFloor?: number
}

export interface RunControl {
  /** The person confirmed that the vault lost that much on purpose; the trusted copy follows. */
  acceptShrink?: boolean
  /**
   * Forget no snapshot this time: the run a rollback asks for first, which
   * may read from an older backup right after - one this run's retention
   * would otherwise let go of. The next run forgets as usual.
   */
  keepAll?: boolean
}

interface DestinationState {
  filesDigest?: string
  filesSnapshot?: string
  /** What the last backup here held, notes and files (`layoutDigest`), and its notes snapshot. */
  digest?: string
  notesSnapshot?: string
  /** The retention the last run here forgot by, as JSON; absent when it forgot nothing (a rollback's run). */
  keep?: string
  /** Before 1.1.3: when the repository was last checked, and read in part. */
  checkAt?: number
  deepCheckAt?: number
  pruneAt?: number
  checks?: RepositoryChecks
  upToDateAt?: number
  snapshotAt?: number
}

/** What the vault held at a run the trusted copy followed. */
export interface Counted {
  at: number
  notes: number
  files: number
}

interface JobState {
  /**
   * The counts at the runs the trusted copy followed, within a week before
   * the newest - the guard measures by the most of them. Only a confirmation
   * starts it afresh.
   */
  followed?: Counted[]
  /**
   * Since when, and why, no repository forgets a backup: a run saw much vanish, or another
   * history on the sync server than the one it followed. Only a confirmation ends it.
   */
  retentionHeld?: { since: number; why: string; shrunk?: Shrunk[] }
  /**
   * How many notes and files could not be read whole - content the sync server withheld or damaged, frames no key
   * opens - at the runs within a week before the newest that held nothing back. Many more of them is the retention
   * held too: counted by what vanished alone, a server withholding content had every new backup miss it while the
   * retention forgot the good ones (audit 2, M6). Only a confirmation starts it afresh.
   */
  unreadable?: Unreadable[]
  /** Before 0.9.35: the last run's count alone, which nine more a run never passed (audit 3, M2). */
  incomplete?: number
  verifiedCacheAt?: number
  /** What the trusted copy was last brought level with (`layoutDigest`). */
  trustedDigest?: string
  copyChecks?: CopyChecks
  destinations: Record<string, DestinationState>
}

const DAY_MS = 24 * 60 * 60 * 1000
const WEEK_MS = 7 * DAY_MS
const COUNTS_KEPT = 500
const TAG = 'mycel'

async function readState(path: string): Promise<JobState> {
  return (await readJsonIfThere<JobState>(path)) ?? { destinations: {} }
}

async function writeState(path: string, state: JobState): Promise<void> {
  await makeFolder(dirname(path))
  await writeWhole(path, JSON.stringify(state, null, 2))
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Changes whenever a file of the stream would: its paths and contents. */
function filesDigest(files: readonly OutFile[]): string {
  const digest = createHash('sha256')
  for (const file of files) digest.update(`${file.path}\0${hashOf(file)}\0${file.mtime}\n`)
  return digest.digest('hex')
}

/**
 * Changes whenever the backup would hold anything else: every note and file,
 * its place and content, and what could not be had this time. Not the times:
 * the settings' file takes the run's own when it knows no other.
 */
function layoutDigest(files: readonly OutFile[], incomplete: ReadonlySet<string>): string {
  const digest = createHash('sha256')
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    digest.update(`${file.part}\0${file.path}\0${hashOf(file)}\n`)
  }
  for (const path of [...incomplete].sort()) digest.update(`incomplete\0${path}\n`)
  return digest.digest('hex')
}

/** How long each step of a run took, for the log: where a slow backup spends its time. */
class Stopwatch {
  private readonly laps: string[] = []
  private last = performance.now()

  lap(step: string): void {
    const at = performance.now()
    this.laps.push(`${step} ${((at - this.last) / 1000).toFixed(1)}s`)
    this.last = at
  }

  toString(): string {
    return this.laps.join(', ')
  }
}

/**
 * What the guard measures by: the most notes, and the most files, of the runs
 * the copy followed within the week before the newest of them. Measured by
 * the last run alone, a shrink split over two runs went through - deletions
 * still on their way to the sync server during the first, or a cleanup with
 * a scheduled run in its middle -, each half below the limit.
 */
export function guardReference(followed: readonly Counted[]): { notes?: number; files?: number } {
  const newest = followed.at(-1)?.at
  if (newest === undefined) return {}
  const recent = followed.filter((entry) => entry.at >= newest - WEEK_MS)
  return { notes: Math.max(...recent.map((entry) => entry.notes)), files: Math.max(...recent.map((entry) => entry.files)) }
}

/** The counts once the copy followed at `now`: within the week before, or - confirmed - only these. */
export function followedAt(followed: readonly Counted[], now: Counted, confirmed: boolean): Counted[] {
  if (confirmed) return [now]
  return [...followed.filter((entry) => entry.at >= now.at - WEEK_MS), now].slice(-COUNTS_KEPT)
}

/** A kind of which more vanished than the guard lets through: how many there are, and the most there were. */
export interface Shrunk {
  what: 'notes' | 'files'
  now: number
  before: number
}

/**
 * What vanished beyond the guard: more than `guard` percent of the notes, or
 * of the files, against `before` (`guardReference`). Counted apart - a vault
 * of a thousand pictures losing all of its fifty notes is the case to catch.
 * A count below `floor` then is too small to tell anything.
 */
export function shrunk(before: { notes?: number; files?: number }, now: { notes: number; files: number }, guard: number, floor: number): Shrunk[] {
  if (guard <= 0) return []
  const lost: Shrunk[] = []
  const count = (was: number | undefined, is: number, what: Shrunk['what']): void => {
    if (was === undefined || was < floor) return
    if (is < was * (1 - guard / 100)) lost.push({ what, now: is, before: was })
  }
  count(before.notes, now.notes, 'notes')
  count(before.files, now.files, 'files')
  return lost
}

/** What vanished, in words: `the vault has 3 notes (120 at most in the week before)`. */
function vanishedWords(lost: readonly Shrunk[]): string {
  return `the vault has ${lost.map((kind) => `${kind.now} ${kind.what} (${kind.before} at most in the week before)`).join(' and ')}`
}

/** Why the trusted copy should wait, in words, or null. */
export function vanished(
  before: { notes?: number; files?: number },
  now: { notes: number; files: number },
  guard: number,
  floor: number
): string | null {
  const lost = shrunk(before, now, guard, floor)
  if (lost.length === 0) return null
  return `${vanishedWords(lost)}; the trusted copy waits until that is confirmed`
}

/**
 * Why no repository may forget a backup this time, or null. A backup is what is left once the
 * sync server lost or rolled back data - which it can do on purpose, if taken over: handing out
 * older states run after run would let the retention push every good backup out. So a run that
 * sees as much vanish as the guard holds the copy for, or another history than the one it
 * followed, keeps every backup, and so do the runs after it until the person confirms (0.9.13).
 */
export function retentionHold(
  before: { notes?: number; files?: number },
  now: { notes: number; files: number },
  guard: number,
  floor: number,
  diverged: number
): { why: string; shrunk?: Shrunk[] } | null {
  const lost = shrunk(before, now, guard, floor)
  if (lost.length > 0) return { why: `${vanishedWords(lost)}; no earlier backup is let go of until that is confirmed`, shrunk: lost }
  if (diverged > 0) {
    return { why: `${diverged} note(s) had another history on the sync server than before; no earlier backup is let go of until that is confirmed` }
  }
  return null
}

/**
 * Why the retention holds because many more notes or files than last time could not be read whole, or null. The
 * first run that keeps this count only starts it - an update would otherwise ask about what was unreadable all
 * along -, and fewer than `floor` more tell nothing.
 */
export function moreUnreadable(before: number | undefined, now: number, floor: number): string | null {
  if (before === undefined) return null
  const more = now - before
  if (more < Math.max(1, floor)) return null
  return `${more} more note(s) or file(s) than at the week's runs before could not be read whole from the sync server; no earlier backup is let go of until that is confirmed`
}

/** How many notes and files a run that held nothing back could not read whole. */
export interface Unreadable {
  at: number
  count: number
}

/**
 * What "more unreadable" measures by: the fewest of the runs within the week before the newest. Measured by the
 * last run alone, nine more a run were never held, and a server withholding content wore every good backup away
 * (audit 3, M2) - the lesson `guardReference` learned for what vanishes.
 */
export function unreadableReference(seen: readonly Unreadable[]): number | undefined {
  const newest = seen.at(-1)?.at
  if (newest === undefined) return undefined
  return Math.min(...seen.filter((entry) => entry.at >= newest - WEEK_MS).map((entry) => entry.count))
}

/** The counts once a run held nothing back at `now`: within the week before, or - confirmed - only this one. */
export function unreadableAt(seen: readonly Unreadable[], now: Unreadable, confirmed: boolean): Unreadable[] {
  if (confirmed) return [now]
  return [...seen.filter((entry) => entry.at >= now.at - WEEK_MS), now].slice(-COUNTS_KEPT)
}

/** What decides whether a run keeps every backup. */
export interface RetentionState {
  followed?: Counted[]
  retentionHeld?: { since: number; why: string; shrunk?: Shrunk[] }
  unreadable?: Unreadable[]
  incomplete?: number
}

/**
 * Whether this run keeps every backup (`retentionHeld`), and what it counts for the runs after it: much vanished,
 * another history, or many more notes and files unreadable than at the week's runs hold it, until confirmed.
 */
export function decideRetention(
  state: RetentionState,
  run: { at: number; live: { notes: number; files: number }; incomplete: number; diverged: number; guard: number; floor: number; acceptShrink: boolean }
): void {
  // Kept every backup, and goes on keeping them until confirmed - the confirmation the copy takes.
  // A guard turned off takes what vanished, as it does for the copy; another history still waits for a yes.
  if (run.acceptShrink || (run.guard <= 0 && state.retentionHeld?.shrunk)) state.retentionHeld = undefined
  // Before 0.9.35 only the last run's count was kept: it starts the week's.
  if (state.unreadable === undefined && state.incomplete !== undefined) state.unreadable = [{ at: run.at, count: state.incomplete }]
  state.incomplete = undefined
  const seen: Unreadable = { at: run.at, count: run.incomplete }
  if (run.acceptShrink) {
    state.unreadable = [seen]
    return
  }
  const unreadable = moreUnreadable(state.unreadable ? unreadableReference(state.unreadable) : undefined, run.incomplete, run.floor)
  const hold = retentionHold(guardReference(state.followed ?? []), run.live, run.guard, run.floor, run.diverged) ?? (unreadable ? { why: unreadable } : null)
  // Nothing is counted while it holds: the counts it holds against stay, however long.
  if (hold) state.retentionHeld = { since: state.retentionHeld?.since ?? run.at, ...hold }
  else state.unreadable = unreadableAt(state.unreadable ?? [], seen, false)
}

/** Lays the notes out below `root`, each file with the time it last changed. */
/** What the checks are at, for the devices: every repository of the task, and the copy when it keeps one. */
function checksOf(state: JobState, config: JobConfig): BackupChecksStatus {
  const repositories = config.destinations.map((destination) => {
    const known = state.destinations[destination.id] ?? {}
    return { id: destination.id, ...known.checks, upToDateAt: known.upToDateAt, snapshotAt: known.snapshotAt }
  })
  return { percent: checkPercent(config.checkPercent), repositories, ...(config.trusted && state.copyChecks ? { copy: state.copyChecks } : {}) }
}

/** A failed check's words for the run's log: the message, and the lines restic wrote last. */
function failureText(error: unknown): string {
  const said = error instanceof ResticError ? error.stderr.trim().split(/\r?\n/).filter(Boolean).slice(-20) : []
  return [message(error), ...said.map((line) => `  restic: ${line}`)].join('\n')
}

async function writeNotes(root: string, folder: string, files: readonly OutFile[], cache: Cache, keys: VaultKeys): Promise<void> {
  await removeTree(root)
  await makeFolder(join(root, folder))
  for (const file of files) {
    const target = join(root, ...file.path.split('/'))
    await makeFolder(dirname(target))
    const handle = await openFile(target, 'x')
    try {
      await handle.writeFile(await bytesOf(file, cache, keys))
      const seconds = file.mtime / 1000
      await handle.utimes(seconds, seconds)
    } finally {
      await handle.close()
    }
  }
}

/** The top-level names of the folder restic reads: the vault, its trash, its settings. */
function topLevel(folder: string, files: readonly OutFile[]): string[] {
  const names = new Set([folder])
  for (const file of files) names.add(file.path.split('/')[0])
  return Array.from(names).sort()
}

export async function runBackup(job: Job, options: RunnerOptions, control: RunControl = {}): Promise<RunReport> {
  const now = options.now ?? Date.now
  const { grant } = job
  const jobDir = join(options.dataDir, 'vaults', job.id)
  const statePath = join(jobDir, 'state.json')
  const workRoot = join(options.workDir, job.id)
  const report: RunReport = {
    jobId: job.id,
    vaultId: grant.vaultId,
    startedAt: now(),
    finishedAt: 0,
    ok: false,
    notes: 0,
    files: 0,
    fetched: { rooms: 0, blobs: 0, bytes: 0 },
    diverged: 0,
    problems: [],
    destinations: []
  }
  const state = await readState(statePath)
  const cache = new Cache(join(jobDir, 'cache'))
  const watch = new Stopwatch()
  const runLog = RunLog.forVault(options.dataDir, grant.vaultId, now)

  let layout: VaultLayout
  let keys: VaultKeys
  try {
    keys = await VaultKeys.open(grant)
    const client = new SyncClient(grant.server, grant.backupKey)
    await client.signIn()
    watch.lap('sign-in')
    const verifyAll = now() - (state.verifiedCacheAt ?? 0) >= (options.verifyCacheMs ?? WEEK_MS)
    const rooms = await fetchRooms(client, cache, grant.accountId, verifyAll)
    if (verifyAll) state.verifiedCacheAt = now()
    watch.lap(`${rooms.fetched} rooms fetched`)
    report.fetched.rooms = rooms.fetched
    report.diverged = rooms.diverged.length
    if (rooms.diverged.length > 0) {
      report.problems.push(`${rooms.diverged.length} note(s) had another history on the sync server than before; it was restored from a copy, or rolled back`)
    }
    layout = await buildLayout(cache, keys, now())
    for (const room of await cache.rooms()) {
      if (!layout.rooms.has(room)) await cache.deleteRoom(room)
    }
    const blobs = await fetchBlobs(client, cache, keys, layout.blobs)
    report.fetched.blobs = blobs.fetched
    report.fetched.bytes = blobs.bytes
    const unavailable = new Set([...blobs.missing, ...blobs.damaged])
    if (unavailable.size > 0) {
      layout.files = layout.files.filter((file) => {
        if (file.content.kind !== 'blob' || !unavailable.has(file.content.hash)) return true
        layout.incomplete.add(file.path)
        return false
      })
      if (blobs.missing.length > 0) layout.problems.push(`${blobs.missing.length} file(s) the sync server does not have`)
      if (blobs.damaged.length > 0) layout.problems.push(`${blobs.damaged.length} file(s) whose content on the sync server is damaged`)
    }
    report.problems.push(...layout.problems)
    watch.lap(`layout and ${blobs.fetched} files fetched`)
  } catch (error) {
    report.error = error instanceof AccessEnded ? 'the backup key no longer opens the vault; connect the backup server again' : message(error)
    report.accessEnded = error instanceof AccessEnded
    report.finishedAt = now()
    report.checks = checksOf(state, job.config)
    log.error(`backup of ${grant.vaultId}: nothing backed up`, error)
    await runLog.error(`nothing backed up: ${report.error}`)
    await writeState(statePath, state)
    return report
  }

  const folder = vaultFolder(grant.vaultName)
  const notes = layout.files.filter((file) => file.part === 'notes')
  const streamed = layout.files.filter((file) => file.part === 'files').sort((a, b) => (a.path < b.path ? -1 : 1))
  report.notes = notes.length
  report.files = streamed.length
  const digest = filesDigest(streamed)
  const whole = layoutDigest(layout.files, layout.incomplete)
  // Only a destination that backs up needs the notes laid out, and then only once.
  let laidOut: Promise<void> | null = null
  const layOut = (): Promise<void> => {
    laidOut ??= writeNotes(workRoot, folder, notes, cache, keys).then(() => watch.lap('notes laid out'))
    return laidOut
  }

  const live = { notes: layout.liveNotes, files: layout.liveFiles }
  const guard = job.config.trustedGuard ?? BACKUP_GUARD_DEFAULT
  const floor = options.vanishFloor ?? 10
  state.followed ??= []
  decideRetention(state, { at: now(), live, incomplete: layout.incomplete.size, diverged: report.diverged, guard, floor, acceptShrink: control.acceptShrink === true })
  const retention = state.retentionHeld
  if (retention) {
    report.retention = retention.shrunk ? { held: retention.why, shrunk: retention.shrunk } : { held: retention.why }
    log.warn(`backup of ${grant.vaultId}: every earlier backup kept, since ${new Date(retention.since).toISOString()} - ${retention.why}`)
  }
  const forgetting: RunControl = retention ? { ...control, keepAll: true } : control

  try {
    for (const destination of job.config.destinations) {
      const target = { destination, workRoot, folder, notes, streamed, digest, whole, layOut, vaultTag: `vault-${grant.vaultId}`, percent: checkPercent(job.config.checkPercent) }
      report.destinations.push(await backUpTo(target, state, cache, keys, options, now, forgetting, watch, runLog))
    }
  } catch (error) {
    report.error = message(error)
    log.error(`backup of ${grant.vaultId} failed`, error)
  } finally {
    await removeTree(workRoot)
  }

  const counted: Counted = { at: now(), ...live }
  // Once a week a part of the copy is read again from the disk, each time the next: a copy only written was never
  // looked at again, and a disk that turns a bit stays silent until the copy is needed.
  const copyParts = checkParts(checkPercent(job.config.checkPercent))
  const copyDue = now() - (state.copyChecks?.read?.at ?? 0) >= (options.deepCheckMs ?? WEEK_MS)
  const copyRead = copyDue ? { ...partFollowing(state.copyChecks?.read, copyParts, now()), parts: copyParts } : null
  if (job.config.trusted) {
    const reference = guardReference(state.followed)
    const lost = control.acceptShrink ? [] : shrunk(reference, live, guard, floor)
    const held = lost.length > 0 ? vanished(reference, live, guard, floor) : null
    // Following with the guard off takes whatever vanished, as a confirmation does.
    const confirmed = control.acceptShrink === true || guard <= 0
    if (!report.destinations.some((destination) => destination.ok)) {
      // Never ahead of the repository: what the copy deletes is in a snapshot first.
      report.trusted = { ok: false, error: 'left as it was, since the repository did not take this backup' }
    } else if (held) {
      // Nothing is counted while it waits: the counts it waits against stay, however long.
      report.trusted = { ok: true, held, shrunk: lost }
      state.trustedDigest = undefined
      log.warn(`backup of ${grant.vaultId}: trusted copy held, ${held}`)
    } else if (!copyRead && state.trustedDigest === `${job.config.trusted}\n${whole}`) {
      // Level with exactly this already.
      report.trusted = { ok: true, written: 0, deleted: 0 }
      state.followed = followedAt(state.followed, counted, confirmed)
      const copy = (state.copyChecks ??= {})
      copy.written = { at: now(), ok: true, files: copy.written?.files ?? 0, wrote: 0 }
      copy.levelAt = now()
    } else {
      const copy = (state.copyChecks ??= {})
      const verify: CopyVerify | undefined = copyRead ? { part: copyRead.part, parts: copyRead.parts } : undefined
      try {
        const aligned = await alignTrusted(job.config.trusted, grant.vaultId, folder, layout.files, layout.incomplete, cache, keys, verify)
        const { written, deleted, kept, damaged, missing } = aligned
        report.trusted = { ok: true, written, deleted, kept, ...(damaged > 0 ? { damaged } : {}), ...(missing > 0 ? { missing } : {}) }
        state.followed = followedAt(state.followed, counted, confirmed)
        state.trustedDigest = `${job.config.trusted}\n${whole}`
        copy.written = { at: now(), ok: true, files: aligned.files, wrote: written }
        copy.levelAt = now()
        if (damaged + missing > 0) {
          await runLog.error(`decrypted copy: ${damaged} file(s) damaged and ${missing} gone on the disk, each written anew from the backup`)
        }
        if (copyRead) {
          const found = damaged + missing
          const outcome = found > 0 ? { at: now(), ok: false, error: `${found} file(s) were damaged or gone on the disk, and were written anew` } : { at: now(), ok: true }
          copy.read = { ...partRead(copy.read, copyRead, outcome), files: aligned.checked, damaged, missing }
          await runLog.write(found > 0 ? 'ERROR' : 'INFO', `decrypted copy: part ${copyRead.part} of ${copyRead.parts} read again from the disk, ${aligned.checked} file(s) compared with their hash - ${found > 0 ? `${found} wrong, written anew` : 'all as written'}`)
        }
        await runLog.info(`decrypted copy level with the vault: ${aligned.files} file(s), ${written} written and each compared with its hash, ${deleted} removed`)
        watch.lap('trusted copy')
      } catch (error) {
        report.trusted = { ok: false, error: message(error) }
        state.trustedDigest = undefined
        copy.written = { at: now(), ok: false, error: message(error), files: copy.written?.files ?? 0, wrote: 0 }
        if (!(error instanceof TrustedRefused)) log.error(`backup of ${grant.vaultId}: trusted copy failed`, error)
        await runLog.error(`decrypted copy not brought level: ${message(error)}`)
      }
    }
    if (report.trusted?.held) await runLog.warn(`decrypted copy waits: ${report.trusted.held}`)
    else if (report.trusted && !report.trusted.ok && report.destinations.every((destination) => !destination.ok)) await runLog.warn(`decrypted copy: ${report.trusted.error ?? 'left as it was'}`)
  } else if (!retention) {
    // As the copy's: nothing is counted while the backups are kept, or what vanished would soon be the measure.
    state.followed = followedAt(state.followed, counted, control.acceptShrink === true)
  }

  report.ok = !report.error && report.destinations.every((destination) => destination.ok) && report.trusted?.ok !== false
  report.finishedAt = now()
  report.checks = checksOf(state, job.config)
  if (retention) await runLog.warn(`no earlier backup is let go of: ${retention.why}`)
  await runLog.write(report.ok ? 'INFO' : 'ERROR', `run ${report.ok ? 'done' : 'FAILED'}: ${report.notes} note(s), ${report.files} file(s), ${report.problems.length} problem(s)${report.error ? ` - ${report.error}` : ''}`)
  for (const problem of report.problems) await runLog.warn(problem)
  await writeState(statePath, state)
  const unchanged = report.destinations.length > 0 && report.destinations.every((destination) => destination.unchanged)
  log.info(
    `backup of ${grant.vaultId}: ${report.ok ? (unchanged ? 'done, nothing changed since the last one' : 'done') : 'failed'} - ${report.notes} notes, ${report.files} files, ` +
      `${report.fetched.rooms} rooms and ${report.fetched.blobs} files fetched, ${report.problems.length} problem(s) - ${watch}`
  )
  return report
}

/** One destination's part of a run: what goes in, and how to lay the notes out for restic. */
interface Target {
  destination: Destination
  workRoot: string
  folder: string
  notes: readonly OutFile[]
  streamed: readonly OutFile[]
  /** `filesDigest` of the stream. */
  digest: string
  /** `layoutDigest` of everything. */
  whole: string
  layOut: () => Promise<void>
  /**
   * The vault's own tag on every snapshot, and what the retention forgets by: two vaults backed up into one cloud
   * repository were one group to `forget`, and one vault's backups went for the other's (audit 2, L8).
   */
  vaultTag: string
  /** The share of the repository a weekly check reads. */
  percent: number
}

async function backUpTo(
  { destination, workRoot, folder, notes, streamed, digest, whole, layOut, vaultTag, percent }: Target,
  state: JobState,
  cache: Cache,
  keys: VaultKeys,
  options: RunnerOptions,
  now: () => number,
  control: RunControl,
  watch: Stopwatch,
  runLog: RunLog
): Promise<DestinationReport> {
  const restic = options.restic
  const repo: ResticRepo = { repository: destination.repository, password: destination.password, env: destination.env }
  const known = (state.destinations[destination.id] ??= {})
  const result: DestinationReport = { id: destination.id, ok: false }
  const checks = (known.checks ??= {})
  const deep = now() - (checks.data?.at ?? known.deepCheckAt ?? 0) >= (options.deepCheckMs ?? WEEK_MS)
  const structure = deep || now() - (checks.structure?.at ?? known.checkAt ?? 0) >= (options.checkMs ?? DAY_MS)
  const policy = JSON.stringify(destination.keep ?? null)
  // Nothing changed since the last backup here, no check is due and the retention is the one it last
  // forgot by: its snapshots hold the vault as it is, and a run asked for before a restore is done at
  // once instead of starting restic ten times. A run that forgets nothing - one before a restore, or
  // any while every backup is kept - needs no retention of the last one's either.
  if (!structure && known.digest === whole && (known.keep === policy || control.keepAll || unsound(checks)) && known.notesSnapshot && known.filesSnapshot) {
    known.upToDateAt = now()
    await runLog.info(`${destination.id}: nothing changed since backup ${known.notesSnapshot.slice(0, 8)}, which holds the vault as it is`)
    return { id: destination.id, ok: true, unchanged: true, notesSnapshot: known.notesSnapshot, filesSnapshot: known.filesSnapshot, filesUnchanged: true }
  }
  // Read in full, a part a week: each time the next, so every part - what came in since included - is read in turn.
  const read = deep ? { ...partFollowing(checks.data, checkParts(percent), now()), parts: checkParts(percent) } : null
  known.digest = undefined
  try {
    await layOut()
    await restic.ensureRepo(repo)
    watch.lap(`${destination.id}: opened`)
    const notesSummary = await restic.backupFolder(repo, workRoot, topLevel(folder, notes), [TAG, 'notes', vaultTag])
    result.notesSnapshot = notesSummary.snapshotId
    watch.lap(`${destination.id}: notes`)

    const tarName = `${folder} files.tar`
    let streamedBytes: number | null = null
    const existing = known.filesSnapshot && known.filesDigest === digest ? await restic.snapshots(repo, 'files') : []
    if (known.filesSnapshot && existing.some((snapshot) => snapshot.id === known.filesSnapshot)) {
      result.filesUnchanged = true
      result.filesSnapshot = known.filesSnapshot
    } else {
      const filesSummary = await restic.backupStream(repo, tarName, [TAG, 'files', vaultTag], async (stdin) => {
        const tar = new TarWriter(stdin)
        for (const file of streamed) await tar.file(file.path, sizeOf(file), file.mtime, chunksOf(file, cache, keys))
        await tar.end()
        streamedBytes = tar.bytes
      })
      result.filesSnapshot = filesSummary.snapshotId
      known.filesSnapshot = filesSummary.snapshotId
      known.filesDigest = digest
    }
    watch.lap(`${destination.id}: files`)

    if (structure) {
      const at = now()
      try {
        await restic.check(repo, read ? `${read.part}/${read.parts}` : undefined)
        checks.structure = { at, ok: true }
      } catch (error) {
        checks.structure = { at, ok: false, error: message(error) }
        if (read) checks.data = partRead(checks.data, read, { at, ok: false, error: message(error) })
        await runLog.error(`${destination.id}: repository check${read ? ` with part ${read.part} of ${read.parts} of its data` : ''} failed: ${failureText(error)}`)
        throw error
      }
    }
    await checkBackup(repo, result.notesSnapshot, result.filesSnapshot, tarName, notes, streamed, streamedBytes, cache, keys, options)
    if (read) {
      const at = now()
      try {
        await readFilesWhole(repo, result.filesSnapshot, tarName, streamed, restic)
        checks.data = partRead(checks.data, read, { at, ok: true })
        await runLog.info(`${destination.id}: repository checked, part ${read.part} of ${read.parts} of its data read in full (${percent} %), and every file of the files backup compared with its hash: no error`)
      } catch (error) {
        checks.data = partRead(checks.data, read, { at, ok: false, error: message(error) })
        await runLog.error(`${destination.id}: the files backup read in full: ${failureText(error)}`)
        throw error
      }
    } else if (structure) await runLog.info(`${destination.id}: repository checked: no error`)
    watch.lap(`${destination.id}: ${deep ? 'deep check' : structure ? 'check' : 'read back'}`)
    if (structure) known.checkAt = now()
    if (deep) known.deepCheckAt = now()
    // Last, and not while the repository has an error: what stands beside it may be the only backup that still reads.
    const holds = Boolean(destination.keep) && unsound(checks)
    if (holds) await runLog.warn(`${destination.id}: no earlier backup is let go of: the last check of the repository found an error`)
    else if (destination.keep && !control.keepAll) {
      await restic.forget(repo, destination.keep, vaultTag)
      if (now() - (known.pruneAt ?? 0) >= (options.pruneMs ?? WEEK_MS)) {
        await restic.prune(repo)
        known.pruneAt = now()
      }
      watch.lap(`${destination.id}: forget`)
    }
    result.checked = deep ? 'deep' : 'quick'
    result.ok = true
    known.digest = whole
    known.notesSnapshot = result.notesSnapshot
    known.upToDateAt = now()
    known.snapshotAt = now()
    await runLog.info(`${destination.id}: backup ${result.notesSnapshot.slice(0, 8)} made and read back - ${notes.length} note(s), ${streamed.length} file(s)${result.filesUnchanged ? ' (the files as in the last one)' : ''}`)
    // A rollback's run forgot nothing: the next one does, whatever changed.
    known.keep = destination.keep && (control.keepAll || holds) ? undefined : policy
  } catch (error) {
    result.error = message(error)
    log.error(`backup to ${destination.id} failed`, error)
    await runLog.error(`${destination.id}: backup failed: ${failureText(error)}`)
  }
  return result
}

/**
 * Reads the new snapshots back: every note's path and size in the listing, a
 * few notes compared byte for byte, the files stream as long as it went in.
 */
async function checkBackup(
  repo: ResticRepo,
  notesSnapshot: string,
  filesSnapshot: string,
  tarName: string,
  notes: readonly OutFile[],
  streamed: readonly OutFile[],
  streamedBytes: number | null,
  cache: Cache,
  keys: VaultKeys,
  options: RunnerOptions
): Promise<void> {
  const restic = options.restic
  const listed = await restic.ls(repo, notesSnapshot)
  const sizes = new Map<string, number>()
  for (const entry of listed) if (entry.type === 'file') sizes.set(entry.path.replace(/^\/+/, ''), entry.size ?? -1)
  const missing = notes.filter((file) => sizes.get(file.path) !== sizeOf(file))
  if (missing.length > 0) throw new Error(`the notes snapshot lacks ${missing.length} file(s) or has them at another size`)
  if (sizes.size !== notes.length) throw new Error(`the notes snapshot holds ${sizes.size} files, not ${notes.length}`)

  // The newest notes, which are the ones most likely to have changed.
  const sample = [...notes].sort((a, b) => b.mtime - a.mtime).slice(0, options.samples ?? 3)
  for (const file of sample) {
    const back = await restic.dump(repo, notesSnapshot, `/${file.path}`)
    if (!back.equals(await bytesOf(file, cache, keys))) throw new Error('a note read back from the snapshot differs from what was backed up')
  }

  const files = (await restic.ls(repo, filesSnapshot)).filter((entry) => entry.type === 'file')
  const tar = files.find((entry) => entry.path.replace(/^\/+/, '') === tarName)
  if (!tar) throw new Error('the files snapshot holds no stream')
  if (streamedBytes !== null && tar.size !== streamedBytes) throw new Error('the files snapshot is not as long as the stream that went in')
}

/** Once a week: every file of the files snapshot read back and compared with the hash the vault's index names. */
async function readFilesWhole(repo: ResticRepo, filesSnapshot: string, tarName: string, streamed: readonly OutFile[], restic: Restic): Promise<void> {
  const hasher = new TarHasher()
  await restic.dumpTo(repo, filesSnapshot, `/${tarName}`, async (chunk) => hasher.write(chunk))
  if (!hasher.complete) throw new Error('the files snapshot ends in the middle of a file')
  // An older files snapshot is used only while the files are as they were
  // then, so it is held against this run's files too.
  const wrong = streamed.filter((file) => hasher.hashes.get(file.path) !== hashOf(file))
  if (wrong.length > 0 || hasher.hashes.size !== streamed.length) {
    throw new Error(`${wrong.length} file(s) of the files snapshot do not read back as they went in`)
  }
}
