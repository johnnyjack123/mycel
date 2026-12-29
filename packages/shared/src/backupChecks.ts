// What a backup server checks, and how it tells about it (1.1.3; `docs/PHASE6.md`, "Checks"). The same for a vault's
// repository, its decrypted copy and a whole sync server's repository: a check of the structure every day, and once a
// week one part of the stored data read in full - each week the next part, so every part is read in turn, what came
// in since included, and the whole of it within as many weeks as there are parts.

/** The share of the stored data one weekly check reads, unless set. */
export const CHECK_PERCENT_DEFAULT = 10
/** What can be chosen: each divides the data into whole parts (20, 10, 5, 4, 2, 1). */
export const CHECK_PERCENTS = [5, 10, 20, 25, 50, 100] as const

/** A share as set, made one that can be used: one of `CHECK_PERCENTS`, the next larger for anything in between. */
export function checkPercent(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return CHECK_PERCENT_DEFAULT
  return CHECK_PERCENTS.find((percent) => percent >= value) ?? 100
}

/** How many parts the data falls into at that share: every part is read once in that many checks. */
export function checkParts(percent: number): number {
  return Math.max(1, Math.round(100 / checkPercent(percent)))
}

/**
 * Which part the next check reads, after `last` of `parts` (1-based). A part that failed is read again until it
 * passes: moving on, the next week's good part would hide it. A changed share starts again at 1.
 */
export function nextCheckPart(last: { part: number; parts: number; ok?: boolean } | undefined, parts: number): number {
  if (!last || last.parts !== parts || !Number.isInteger(last.part) || last.part < 1 || last.part > parts) return 1
  if (last.ok === false) return last.part
  return last.part >= parts ? 1 : last.part + 1
}

/** One check's outcome. */
export interface CheckOutcome {
  at: number
  ok: boolean
  error?: string
}

/** A check that read a part of the data. */
export interface PartCheckOutcome extends CheckOutcome {
  part: number
  parts: number
  /** When the round this part belongs to began: its first part. */
  roundFrom: number
  /** The last round that read every part, from its first part to its last; absent until one did. */
  lastRound?: { from: number; to: number }
}

/** A repository's checks, kept between runs. */
export interface RepositoryChecks {
  /** The repository's own: every snapshot and index whole and consistent (`restic check`). */
  structure?: CheckOutcome
  /** A part of the stored data read, decrypted and compared with the hash it was stored under. */
  data?: PartCheckOutcome
}

/**
 * Whether the last check of a repository found an error, in its structure or in a part of its data: no backup is let go
 * of then. The new one is made of the same stored pieces as the ones before, and which of them still reads is not known.
 */
export function unsound(checks: RepositoryChecks): boolean {
  return checks.structure?.ok === false || checks.data?.ok === false
}

/** The decrypted copy's checks: as it was written, and read again later from the disk. */
export interface CopyChecks {
  /**
   * The last time it was to be brought level: how many files it holds, and how many were written then - each
   * compared, as it was written, with the hash the vault's index names for it (a note: the hash of its text).
   */
  written?: CheckOutcome & { files: number; wrote: number }
  /** When it was last level with the vault. */
  levelAt?: number
  /**
   * A part of the copy read again from the disk and compared with the hash each file was written with. Every file
   * found damaged or missing was written anew at once; `ok` says whether there were any.
   */
  read?: PartCheckOutcome & { files: number; damaged: number; missing: number }
}

/** One repository of a vault: when it last took a backup, and its checks. */
export interface RepositoryStatus extends RepositoryChecks {
  id: string
  /** The last run after which it held the vault as it was: a new backup, or nothing changed since the last one. */
  upToDateAt?: number
  /** When it last took a new backup. */
  snapshotAt?: number
}

/** What a vault's backups and checks are at, for the devices: every run carries it. */
export interface BackupChecksStatus {
  /** The share each weekly check reads. */
  percent: number
  repositories: RepositoryStatus[]
  copy?: CopyChecks
}

/** Which part of `parts` a path falls into, the same at every check: the copy's files are read in turn by it. */
export function pathPart(hash: string, parts: number): number {
  return (Number.parseInt(hash.slice(0, 8), 16) % parts) + 1
}

/** The next part a check reads after this outcome, and the round it belongs to. */
export function partFollowing(last: PartCheckOutcome | undefined, parts: number, now: number): { part: number; roundFrom: number } {
  const part = nextCheckPart(last, parts)
  const retry = last?.ok === false && last.part === part
  // A round begins with its first part, unless that is the failed one read again.
  return { part, roundFrom: last && last.parts === parts && (part !== 1 || retry) ? last.roundFrom : now }
}

/** The outcome of a part read, the round's record carried on. */
export function partRead(last: PartCheckOutcome | undefined, read: { part: number; parts: number; roundFrom: number }, outcome: CheckOutcome): PartCheckOutcome {
  const lastRound = read.part === read.parts && outcome.ok ? { from: read.roundFrom, to: outcome.at } : last?.lastRound
  return { ...outcome, part: read.part, parts: read.parts, roundFrom: read.roundFrom, ...(lastRound ? { lastRound } : {}) }
}
