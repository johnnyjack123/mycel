import { log } from '../log.js'
import { Notice, noticeWithAction } from '../notices.js'

export type EmptyKind = 'note' | 'file'

/** The notice's button: the person says that a file which reads as empty is meant to be. */
export const EMPTY_MEANT = 'empty-meant'

/** How often the files held here are looked at, by their size alone. */
export const EMPTY_CHECK_MS = 60_000

export interface EmptyReadsOptions {
  /** What a path's file holds by now: its size. */
  stat(path: string): Promise<{ size: number } | null>
  /** A held path reads something again, or the person said it is meant to be empty: its store takes it up. */
  recheck(path: string, kind: EmptyKind): void
  everyMs: number
  /**
   * Also a file Obsidian reported written over is held: on Android, where an app that saves by writing a new file and
   * renaming it over the old one is reported so, and that file is as new as any (audit 12, L5).
   */
  writtenOverToo?: boolean
}

/**
 * Notes and files that read as empty where this device last agreed on them with content (1.1.8, invariant 37).
 *
 * Android reports a file written new on a phone's shared storage as empty now and then, for minutes or hours. What the
 * plugin writes the gate writes again (`wholeWrites` in `guard.ts`); a file Obsidian, another plugin or another app
 * wrote new it cannot - only its writer knows what it holds. Taken as an edit, the emptiness went to every device: a
 * note emptied everywhere, a picture replaced by nothing. Such a file is held instead: nothing is sent for it and
 * nothing written into it - what lies behind the emptiness may be newer than what the sync knows -, until it reads
 * whole again, looked at every `everyMs` by its size, or the person says it is meant to be empty.
 */
export class EmptyReads {
  private readonly held = new Map<string, EmptyKind>()
  private readonly meant = new Set<string>()
  private timer: number | null = null
  private stopped = false

  constructor(private readonly options: EmptyReadsOptions) {}

  get writtenOverToo(): boolean {
    return this.options.writtenOverToo === true
  }

  /**
   * Whether a read that found `path` empty, where it held content when last agreed on, is held. It is, unless the
   * person said it is meant to be empty; said once, the first time.
   */
  hold(path: string, kind: EmptyKind): boolean {
    if (this.meant.delete(path)) {
      log.info(`${path}: read as empty, and meant to be - taken as an edit`)
      return false
    }
    if (this.held.has(path)) return true
    this.held.set(path, kind)
    log.warn(`${path}: read as empty, though it held content when last synced - nothing sent for it or written into it until it reads whole again`)
    noticeWithAction(
      `Mycel: "${path}" reads as empty on this device, though it held ${kind === 'note' ? 'text' : 'content'} when last synced. Android does this now and then with a file just written; Mycel sends nothing for it and waits until it reads whole again.`,
      15_000,
      { label: 'It is meant to be empty', kind: EMPTY_MEANT, data: path }
    )
    this.arm()
    return true
  }

  /** Whether `path` is held, read as empty. */
  holds(path: string): boolean {
    return this.held.has(path)
  }

  /** The person said the file is meant to be empty: taken as an edit, the next time it is read. */
  meantEmpty(path: string): void {
    const kind = this.held.get(path)
    if (!kind) {
      new Notice(`Mycel: "${path}" is no longer held - it reads whole again, or is gone.`)
      return
    }
    this.held.delete(path)
    this.meant.add(path)
    new Notice(`Mycel: "${path}" syncs as empty now.`)
    this.options.recheck(path, kind)
  }

  stop(): void {
    this.stopped = true
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = null
    this.held.clear()
  }

  private arm(): void {
    if (this.timer !== null || this.stopped) return
    this.timer = window.setTimeout(() => {
      this.timer = null
      void this.check()
    }, this.options.everyMs)
  }

  private async check(): Promise<void> {
    for (const [path, kind] of Array.from(this.held)) {
      if (this.stopped) return
      const found = await this.options.stat(path).catch(() => null)
      if (found?.size === 0) continue
      // Gone or moved: its events take it up where it went.
      this.held.delete(path)
      if (!found) continue
      log.info(`${path}: reads whole again, ${found.size} bytes`)
      new Notice(`Mycel: "${path}" reads whole again and syncs as before.`)
      this.options.recheck(path, kind)
    }
    if (this.held.size > 0) this.arm()
  }
}
