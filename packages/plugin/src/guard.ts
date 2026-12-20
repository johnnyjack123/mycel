import { TFile, type App } from 'obsidian'
import { vaultPathProblem } from '@mycel/shared'
import { log } from './log.js'

// One gate in front of every file this plugin touches (`docs/AUDIT.md`). Paths
// reach this plugin from other people - a shared folder's document, a shared
// note's list of files, a sealed title - and, should it lie, from the server.
// Each place that takes such a path checks it; this gate stands behind all of
// them, so that a place that forgot, or one added later, still cannot write
// outside the vault, into its configuration folder or another plugin's: the
// plugin reads and writes the vault's own notes and files, and its own folder,
// and nothing else.
//
// It guards against this plugin being misled, not against this plugin's own
// code: a plugin runs with every right Obsidian has, and an update of it could
// leave the gate out. That is for the update to prove (docs/AUDIT.md, "Updates").
//
// It also checks that every write landed whole (1.1.8, `wholeWrites`): Android
// reports a file just written new as empty now and then, and anything that read
// it then took the emptiness for an edit and sent it to every device.

export class PathRefused extends Error {
  constructor(
    readonly path: string,
    readonly why: string
  ) {
    super(`Mycel does not touch ${JSON.stringify(path)}: ${why}`)
  }
}

/** A path below the plugin's own folder: plain segments, nothing that climbs. */
function pluginPathProblem(path: string, pluginDir: string): string | null {
  if (path !== pluginDir && !path.startsWith(`${pluginDir}/`)) return 'outside the vault and the plugin folder'
  const rest = path.slice(pluginDir.length + 1)
  if (rest === '') return null
  if (rest.includes('\\')) return 'a backslash'
  for (let index = 0; index < rest.length; index += 1) {
    const code = rest.charCodeAt(index)
    if (code < 0x20 || code === 0x7f) return 'a control character'
  }
  for (const segment of rest.split('/')) {
    const core = segment.replace(/[. ]+$/, '')
    if (segment === '' || core.trim() === '') return 'a climb out of the plugin folder'
  }
  return null
}

/** What the gate lets through: a path of the vault (not hidden), or one in the plugin's folder. */
export class PathGate {
  constructor(private readonly pluginDir: string) {}

  /** Notes, files and folders of the vault: never hidden ones, never the configuration. */
  vault(path: unknown, what: string): void {
    const problem = vaultPathProblem(path)
    if (problem) this.refuse(path, `${what}: ${problem}`)
  }

  /** What the adapter is asked for: the vault's files, or the plugin's own folder. */
  any(path: unknown, what: string): void {
    if (typeof path !== 'string') return this.refuse(path, `${what}: no path`)
    if (vaultPathProblem(path) === null) return
    const problem = pluginPathProblem(path, this.pluginDir)
    if (problem) this.refuse(path, `${what}: ${problem}`)
  }

  private refuse(path: unknown, why: string): never {
    const shown = typeof path === 'string' ? path : String(path)
    log.error(`refused to touch ${JSON.stringify(shown)} - ${why}`)
    throw new PathRefused(shown, why)
  }
}

/** A write that still left its file empty after it was made again, `WRITE_AGAIN` times. */
export class WriteNotWhole extends Error {
  constructor(
    readonly path: string,
    readonly expected: number
  ) {
    super(`${path} holds nothing of the ${expected} bytes written into it, after writing it ${WRITE_AGAIN + 1} times`)
  }
}

/** How often a write that left its file empty is made again, and how long apart after the first time. */
const WRITE_AGAIN = 3
const WRITE_AGAIN_MS = 250

type Check = (args: unknown[]) => void
/** What runs once a write resolved: given its arguments and what it resolved to, it hands that on. */
type After = (args: unknown[], result: unknown) => Promise<unknown>

function pathOf(file: unknown): unknown {
  return file && typeof file === 'object' && 'path' in file ? (file).path : undefined
}

/** How many bytes a write puts into its file: a text as UTF-8, as Obsidian writes it. */
function bytesOf(data: unknown): number {
  if (typeof data === 'string') return new TextEncoder().encode(data).byteLength
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) return data.byteLength
  return 0
}

/**
 * Whether a write landed, and writing it again until it did. On a phone's shared
 * storage Android now and then reports a file just written new as empty - its size
 * 0, its content nothing - for minutes or hours, about one file in twenty to one in
 * a thousand (Obsidian's forum, 2025 and 2026: "newly written note reads back as 0
 * bytes"); writing it over ends that at once, moving or touching it does not. Read
 * back meanwhile, the note was emptied, the picture sent empty to every device.
 * So every write of the plugin is followed by a look at what its file holds, and
 * one that left nothing where it wrote something is made again; one still empty
 * after that fails, as a write that failed, and is tried again by whoever made it.
 *
 * Only a file left empty counts: what Android does. A file of another size than
 * written was written by someone else meanwhile - an editor saving -, and writing
 * over it would drop what they wrote. A file gone was deleted meanwhile.
 *
 * The first time at once: the writer waits meanwhile - a note pulled from the
 * server holds its lock -, and every moment longer is one in which a rename or a
 * delete from another device arrives between the write and its event.
 */
function wholeWrites(stat: (path: string) => Promise<{ size: number } | null>) {
  return async (path: unknown, expected: number, again: () => Promise<unknown>): Promise<void> => {
    if (typeof path !== 'string' || expected === 0) return
    for (let tries = 0; ; tries += 1) {
      const found = await stat(path).catch(() => null)
      if (!found || found.size !== 0) {
        if (tries > 0) log.warn(`${path}: read as empty after it was written, whole once written again (${tries} time(s))`)
        return
      }
      if (tries === WRITE_AGAIN) throw new WriteNotWhole(path, expected)
      log.warn(`${path}: read as empty after it was written - written again`)
      if (tries > 0) await new Promise((resolve) => window.setTimeout(resolve, WRITE_AGAIN_MS))
      await again()
    }
  }
}

/**
 * `target` with the methods named in `checks` checked before they run, those named
 * in `after` followed by their check once they resolved, every other method bound
 * to it as it is, and `replaced` standing in for some of its properties.
 */
function gated<T extends object>(
  target: T,
  checks: Record<string, Check>,
  replaced: Record<string, unknown> = {},
  after: Record<string, After> = {}
): T {
  // A test's stand-in for Obsidian may lack a part; there is nothing to guard then.
  if (!target || typeof target !== 'object') return target
  const bound = new Map<PropertyKey, { original: unknown; wrapper: unknown }>()
  return new Proxy(target, {
    get(object, property) {
      if (typeof property === 'string' && property in replaced) return replaced[property]
      const value: unknown = Reflect.get(object, property, object)
      if (typeof value !== 'function') return value
      const known = bound.get(property)
      if (known && known.original === value) return known.wrapper
      const method = value as (...args: unknown[]) => unknown
      const check = typeof property === 'string' ? checks[property] : undefined
      const then = typeof property === 'string' ? after[property] : undefined
      const wrapper =
        check || then
          ? (...args: unknown[]) => {
              check?.(args)
              const result = method.apply(object, args)
              return then ? Promise.resolve(result).then((value) => then(args, value)) : result
            }
          : method.bind(object)
      bound.set(property, { original: value, wrapper })
      return wrapper
    }
  })
}

/**
 * The app as this plugin sees it: its vault, the vault's adapter and the file
 * manager behind the gate, everything else as Obsidian has it.
 */
export function gateApp(app: App, pluginDir: string): App {
  const gate = new PathGate(pluginDir)
  const file = (index: number, what: string): Check => (args) => gate.vault(pathOf(args[index]), what)
  const path = (index: number, what: string): Check => (args) => gate.vault(args[index], what)
  const both = (...checks: Check[]): Check => (args) => {
    for (const check of checks) check(args)
  }
  const any = (index: number, what: string): Check => (args) => gate.any(args[index], what)

  const vault = app.vault
  // The originals, for looking and writing again: checked already, by the write they follow.
  const plain = vault.adapter
  const whole = wholeWrites((at) => plain.stat(at))
  const adapterAfter: Record<string, After> = {
    write: async (args, result) => {
      await whole(args[0], bytesOf(args[1]), () => plain.write(args[0] as string, args[1] as string, args[2] as never))
      return result
    },
    writeBinary: async (args, result) => {
      await whole(args[0], bytesOf(args[1]), () => plain.writeBinary(args[0] as string, args[1] as ArrayBuffer, args[2] as never))
      return result
    },
    // What `process` wrote is what it resolves to.
    process: async (args, result) => {
      await whole(args[0], bytesOf(result), () => plain.write(args[0] as string, result as string, args[2] as never))
      return result
    },
    copy: async (args, result) => {
      const source = await plain.stat(args[0] as string).catch(() => null)
      await whole(args[1], source?.size ?? 0, async () => plain.writeBinary(args[1] as string, await plain.readBinary(args[0] as string)))
      return result
    }
    // An append adds to a file that is there: Android's fault is a file written new.
  }
  // Made again as a write over the file, through the vault: Obsidian keeps its own record of it. Only a file Obsidian
  // handed out can be written over so; anything else a write was given is Obsidian's to refuse.
  const wholeFile = async (file: unknown, expected: number, again: (file: TFile) => Promise<unknown>): Promise<void> => {
    if (file instanceof TFile) await whole(file.path, expected, () => again(file))
  }
  const vaultAfter: Record<string, After> = {
    create: async (args, made) => {
      await wholeFile(made, bytesOf(args[1]), (file) => vault.modify(file, args[1] as string, args[2] as never))
      return made
    },
    createBinary: async (args, made) => {
      await wholeFile(made, bytesOf(args[1]), (file) => vault.modifyBinary(file, args[1] as ArrayBuffer, args[2] as never))
      return made
    },
    modify: async (args, result) => {
      await wholeFile(args[0], bytesOf(args[1]), (file) => vault.modify(file, args[1] as string, args[2] as never))
      return result
    },
    modifyBinary: async (args, result) => {
      await wholeFile(args[0], bytesOf(args[1]), (file) => vault.modifyBinary(file, args[1] as ArrayBuffer, args[2] as never))
      return result
    },
    process: async (args, result) => {
      await wholeFile(args[0], bytesOf(result), (file) => vault.modify(file, result as string, args[2] as never))
      return result
    },
    copy: async (args, made) => {
      const source = args[0]
      if (source instanceof TFile) await wholeFile(made, source.stat.size, async (file) => vault.modifyBinary(file, await vault.readBinary(source)))
      return made
    }
  }
  const adapter = gated(vault.adapter, {
    read: any(0, 'reading'),
    readBinary: any(0, 'reading'),
    exists: any(0, 'looking for'),
    stat: any(0, 'looking at'),
    list: any(0, 'listing'),
    write: any(0, 'writing'),
    writeBinary: any(0, 'writing'),
    append: any(0, 'writing'),
    appendBinary: any(0, 'writing'),
    process: any(0, 'writing'),
    mkdir: any(0, 'making a folder'),
    remove: any(0, 'deleting'),
    rmdir: any(0, 'deleting'),
    trashSystem: any(0, 'deleting'),
    trashLocal: any(0, 'deleting'),
    rename: both(any(0, 'moving'), any(1, 'moving')),
    copy: both(any(0, 'copying'), any(1, 'copying'))
  }, {}, adapterAfter)
  const gatedVault = gated(
    vault,
    {
      create: path(0, 'creating'),
      createBinary: path(0, 'creating'),
      createFolder: path(0, 'making a folder'),
      modify: file(0, 'writing'),
      modifyBinary: file(0, 'writing'),
      append: file(0, 'writing'),
      process: file(0, 'writing'),
      rename: both(file(0, 'moving'), path(1, 'moving')),
      copy: both(file(0, 'copying'), path(1, 'copying')),
      delete: file(0, 'deleting'),
      trash: file(0, 'deleting'),
      read: file(0, 'reading'),
      cachedRead: file(0, 'reading'),
      readBinary: file(0, 'reading')
    },
    { adapter },
    vaultAfter
  )
  const fileManager = gated(app.fileManager, {
    renameFile: both(file(0, 'moving'), path(1, 'moving')),
    trashFile: file(0, 'deleting'),
    processFrontMatter: file(0, 'writing')
  })
  return gated(app, {}, { vault: gatedVault, fileManager })
}
