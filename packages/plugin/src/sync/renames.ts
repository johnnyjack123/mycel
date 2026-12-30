import { portablePathProblem } from '@mycel/shared'
/** `path` with ` (label)` - from the second on ` (label n)` - before its extension. */
export function besides(path: string, label: string, n: number): string {
  const slash = path.lastIndexOf('/')
  const dot = path.lastIndexOf('.')
  const cut = dot > slash ? dot : path.length
  return `${path.slice(0, cut)} (${label}${n > 1 ? ` ${n}` : ''})${path.slice(cut)}`
}

/** `path` with ` n` before its extension: the n-th place next to one taken. */
export function numbered(path: string, n: number): string {
  const slash = path.lastIndexOf('/')
  const dot = path.lastIndexOf('.')
  const cut = dot > slash ? dot : path.length
  return `${path.slice(0, cut)} ${n}${path.slice(cut)}`
}

/** A rename another device made: which note or file, where it lies here, where the index has it. */
export interface PendingRename {
  id: string
  at: string
  to: string
}

export interface RenameMoves {
  /** Whether something lies at the path in the vault now. */
  taken(path: string): boolean
  /** Whether the index names something at the path: a name to wait at must be nobody's. */
  claimed(path: string): boolean
  /** Moves one where the index has it - or, `aside`, to a free name for a moment; false when it did not move. */
  move(id: string, to: string, aside: boolean): Promise<boolean>
  stopped(): boolean
}

/**
 * Renames other devices made, in rounds (invariant 27), for notes and files
 * alike: one whose new place another still holds waits for that one to move
 * on. Two that swapped names - by hand, or rolled back - would wait for each
 * other forever, and this device kept each under the other's name; so one of
 * them waits at a free name meanwhile (`... (moving).md`), which neither the
 * index, a rename event nor a scan may take for one of its own.
 */
export async function renameInRounds(pending: PendingRename[], moves: RenameMoves): Promise<void> {
  for (let round = 0; pending.length > 0 && round < pending.length * 3 + 3; round += 1) {
    if (moves.stopped()) return
    let moved = false
    for (const item of pending.slice()) {
      if (moves.taken(item.to)) continue
      await moves.move(item.id, item.to, false)
      pending.splice(pending.indexOf(item), 1)
      moved = true
    }
    if (moved) continue
    const blocked = pending.find((item) => pending.some((other) => other !== item && other.at === item.to))
    if (!blocked) return
    const occupant = pending.find((other) => other.at === blocked.to) as PendingRename
    let aside = besides(occupant.at, 'moving', 1)
    for (let n = 2; moves.taken(aside) || moves.claimed(aside); n += 1) aside = besides(occupant.at, 'moving', n)
    if (!(await moves.move(occupant.id, aside, true))) return
    occupant.at = aside
  }
}

/**
 * Entries of an index that follow names given elsewhere, in rounds as the files do (`renameInRounds`): one whose new name
 * is still another's here waits for that one to go, and those that swapped names go at once (`together`). What is left has
 * its place taken by something that stays.
 */
export function renameNames(
  waiting: Array<{ from: string; to: string; follow: () => void }>,
  taken: (to: string, from: string) => boolean,
  together: (act: () => void) => void
): void {
  let left = waiting
  for (;;) {
    const waits: typeof left = []
    for (const item of left) {
      if (taken(item.to, item.from)) waits.push(item)
      else item.follow()
    }
    if (waits.length === left.length) break
    left = waits
  }
  for (;;) {
    const ring = left.filter((item, at) => left.some((other) => other.from === item.to) && left.findIndex((other) => other.to === item.to) === at)
    if (ring.length === left.length) break
    left = ring
  }
  if (left.length > 0) together(() => left.forEach((item) => item.follow()))
}

/** How long until a rename or delete that failed is tried again: twice as long each time, up to an hour. */
const AGAIN_MS = 30_000
const AGAIN_AT_MOST_MS = 60 * 60_000
/** Failures of a delete, or of a name this device could have, before the person hears of it: a file held open for a moment is no news. */
const TELL_AFTER = 3
/** How long names are gathered into one notice: a folder renamed so has one for every note in it. */
const TELL_TOGETHER_MS = 1_000

interface Kept {
  at: string
  to: string
  tries: number
  again: number
}

/**
 * Notes and files another device renamed to a name this one could not give them: `What now?.md`, made on a Mac, is no
 * name on Windows or Android. Each keeps the name it has here and goes on syncing under it. Before, it was left alone as
 * one whose rename is on its way (1.1.12) - for good, and nothing said so (audit 12, M2). Held for the run alone: a start
 * tries the rename first and finds the same again.
 */
export class KeptNames {
  private readonly kept = new Map<string, Kept>()
  private timer: number | null = null
  private untold: Array<{ at: string; to: string }> = []
  private tellTimer: number | null = null

  /**
   * `indexed`: where the index has one now, undefined for one deleted. `lies`: where this device last had its file,
   * undefined for one it has none of. `again`: carries out the renames still to be made. `tell`: the person is to hear
   * of these.
   */
  constructor(
    private readonly indexed: (id: string) => string | undefined,
    private readonly lies: (id: string) => string | undefined,
    private readonly again: () => void,
    private readonly tell: (names: Array<{ at: string; to: string }>) => void
  ) {}

  /** A rename that failed. */
  failed(id: string, at: string, to: string): void {
    const before = this.kept.get(id)
    const tries = (before?.to === to ? before.tries : 0) + 1
    this.kept.set(id, { at, to, tries, again: Date.now() + waitAfter(tries) })
    this.schedule()
    if (tries !== (portablePathProblem(to) === null ? TELL_AFTER : 1)) return
    this.untold.push({ at, to })
    if (this.tellTimer !== null) window.clearTimeout(this.tellTimer)
    this.tellTimer = window.setTimeout(() => {
      this.tellTimer = null
      this.tell(this.untold.splice(0))
    }, TELL_TOGETHER_MS)
  }

  /** It carries on under another id - a share that ended -, its name here with it. */
  handOver(id: string, next: string): void {
    const kept = this.kept.get(id)
    if (!kept) return
    this.kept.delete(id)
    this.kept.set(next, kept)
    this.schedule()
  }

  /**
   * Where one lies here instead of where the index has it - until the index has it elsewhere once more, or its file here
   * moved on. By the index alone, a name kept once came back with the odd name given a second time: the note was looked
   * for at its first place, and the note lying there by then was taken for it (audit 14, M3).
   */
  placeOf(id: string): string | undefined {
    const kept = this.kept.get(id)
    return kept && this.indexed(id) === kept.to && (this.lies(id) ?? kept.at) === kept.at ? kept.at : undefined
  }

  /** Which one lies at a path under the name it kept. */
  idAt(path: string): string | undefined {
    for (const id of this.kept.keys()) if (this.placeOf(id) === path) return id
    return undefined
  }

  /** Whether its rename is not tried again yet. */
  waits(id: string): boolean {
    return this.placeOf(id) !== undefined && (this.kept.get(id)?.again ?? 0) > Date.now()
  }

  /** Those whose place here the index gives to another by now: each has to make way. */
  inTheWay(claimant: (path: string) => string | undefined): Array<{ id: string; at: string }> {
    return Array.from(this.kept.keys()).flatMap((id) => {
      const at = this.placeOf(id)
      const other = at === undefined ? undefined : claimant(at)
      return at !== undefined && other !== undefined && other !== id ? [{ id, at }] : []
    })
  }

  moved(id: string, at: string): void {
    const kept = this.kept.get(id)
    if (kept) kept.at = at
  }

  drop(id: string): void {
    this.kept.delete(id)
  }

  stop(): void {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = null
    if (this.tellTimer !== null) window.clearTimeout(this.tellTimer)
    this.tellTimer = null
    this.untold = []
    this.kept.clear()
  }

  private schedule(): void {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = null
    const due = Array.from(this.kept).flatMap(([id, kept]) => (this.placeOf(id) === undefined ? [] : [kept.again]))
    if (due.length === 0) return
    this.timer = window.setTimeout(
      () => {
        this.timer = null
        this.again()
      },
      Math.max(Math.min(...due) - Date.now(), 0) + 50
    )
  }
}

/** How long until something that failed `tries` times is tried again. */
function waitAfter(tries: number): number {
  return Math.min(AGAIN_MS * 2 ** (tries - 1), AGAIN_AT_MOST_MS)
}

/**
 * Notes and files deleted on another device whose file this one could not move to the trash - open in another program, on
 * Windows. Each stays known as the deleted one's, and its delete is tried again. Let go of instead, the next scan took it
 * for a new note, or for the one that has its name by now: what was deleted came back on every device (audit 19, M3).
 */
export class StuckDeletes {
  private readonly stuck = new Map<string, { tries: number; again: number }>()
  private timer: number | null = null
  /** The deletes are being tried: what is due again is known once that is through. */
  private trying = false

  /** `again`: carries out the deletes still to be made. `tell`: the person is to hear of this one. */
  constructor(
    private readonly again: () => Promise<void>,
    private readonly tell: (path: string) => void
  ) {}

  failed(id: string, path: string): void {
    const tries = (this.stuck.get(id)?.tries ?? 0) + 1
    this.stuck.set(id, { tries, again: Date.now() + waitAfter(tries) })
    this.schedule()
    if (tries === TELL_AFTER) this.tell(path)
  }

  has(id: string): boolean {
    return this.stuck.has(id)
  }

  /** Whether its delete is not tried again yet. */
  waits(id: string): boolean {
    return (this.stuck.get(id)?.again ?? 0) > Date.now()
  }

  /** Written into: looked at now, not only once it is due. */
  hurry(id: string): void {
    const stuck = this.stuck.get(id)
    if (stuck) stuck.again = 0
  }

  /** Those another device brought back meanwhile, no longer to be deleted: let go of here. */
  revived(live: (id: string) => boolean): string[] {
    const back = Array.from(this.stuck.keys()).filter(live)
    for (const id of back) this.drop(id)
    return back
  }

  drop(id: string): void {
    this.stuck.delete(id)
  }

  stop(): void {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = null
    this.stuck.clear()
  }

  private schedule(): void {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = null
    if (this.stuck.size === 0 || this.trying) return
    const due = Math.min(...Array.from(this.stuck.values(), ({ again }) => again))
    this.timer = window.setTimeout(
      () => {
        this.timer = null
        void this.tryAgain()
      },
      Math.max(due - Date.now(), 0) + 50
    )
  }

  /**
   * Whatever became of a try, the next one is later: one that came to nothing before the trash was asked - no network to
   * make sure the server has the file - said nothing, and the file was read and hashed every 50 ms (audit 20, L1).
   */
  private async tryAgain(): Promise<void> {
    const due = Array.from(this.stuck).filter(([, { again }]) => again <= Date.now())
    const before = due.map(([id, { again }]) => ({ id, again }))
    this.trying = true
    try {
      await this.again()
    } finally {
      this.trying = false
      for (const { id, again } of before) {
        const stuck = this.stuck.get(id)
        if (stuck?.again === again) stuck.again = Date.now() + waitAfter(stuck.tries)
      }
      this.schedule()
    }
  }
}

/** What the person hears of a file this device cannot delete. */
export function stuckDeleteNotice(path: string): string {
  return `"${path}" was deleted on another device, but this device cannot move it to the trash. Another program may have it open. It is tried again by itself; until then nothing of it syncs.`
}

/** What the person hears of names this device could not give. `what`: notes or files. */
export function keptNameNotice(names: Array<{ at: string; to: string }>, what: string): string {
  const [{ at, to }] = names
  if (names.length === 1) {
    return `"${at}" was renamed to "${to}" on another device, a name this device could not give it. It keeps its old name here and goes on syncing; renaming it here renames it on every device.`
  }
  return `${names.length} ${what} were renamed on another device to names this device could not give them, "${at}" to "${to}" among them. They keep their old names here and go on syncing; renaming one here renames it on every device.`
}
