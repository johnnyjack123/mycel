import { TFile, TFolder, type App } from 'obsidian'
import { listDiff, pathKey, splitLines } from '@mycel/shared'
import { contentHash } from '@mycel/shared/crypto'
import { contentSince, type AttachmentIndex } from './AttachmentIndex.js'
import type { AttachmentStore } from './AttachmentStore.js'
import type { DocStore } from './DocStore.js'
import type { FileState, StateStore } from './StateStore.js'
import type { VaultIndex } from './VaultIndex.js'
import type { Folders } from '../share/Folders.js'
import { vaultFind, vaultHolds } from './vaultPaths.js'
import { log } from '../log.js'

// A move travels as a rename of the index entry, and Mycel hears of it only through Obsidian's rename event. A move made
// while Mycel was not running - Obsidian closed, the sync paused, a file manager - left the note at its old place in the
// index, where the start pulled it back, and a file at the new place the scan took for a new note: every device had it
// twice. Such moves are found by name at the start, held, and asked about (`docs/MOVES.md`, the user's decisions M1 to
// M8); a device new to the vault asks in its joining window, through the same matching. A shared folder gone as a whole
// is asked about once and first (M9): where it went, concluded from what was said of its notes one by one, ended its share
// again and again.

export type MoveKind = 'note' | 'file'

/** A file here that may be where a note or file went. */
export interface MoveCandidate {
  path: string
  /**
   * How alike the two are, 0 to 1: for a note the share of lines both have; for a file 1 for the same content, 0 for
   * another. Null: not compared - the server's version could not be had in time.
   */
  alike: number | null
  /** The file's modification time here. */
  changedAt: number
  size: number
  /** It came to lie at the place itself, of what is asked about: never taken for it for lying there. */
  tookPlace?: boolean
}

/** A note or file gone from its place here, and the files here of its name. */
export interface MoveQuestion {
  kind: MoveKind
  /** The note's docId or the file's fileId. */
  id: string
  /** Where the index has it: the server's place. */
  path: string
  /** When it last changed on the server's side; null while not known. */
  changedAt: number | null
  /** Someone else's, shared with this account: deleting it here would leave the share, or delete it for everyone. */
  foreign: boolean
  /** The shared folder it is in. */
  folderId?: string
  /** Most alike first. */
  candidates: MoveCandidate[]
  /**
   * Renamed in Obsidian, to a place that is itself asked about: nobody is asked about this one, it is carried out once that
   * place is free (`Moves.carryOn`).
   */
  renamedHere?: boolean
}

/** A folder here that may be where a shared folder went. */
export interface FolderCandidate {
  path: string
  /** The notes and files of the shared folder found in it, each at its place in the folder: by id, the file's path. */
  found: Map<string, string>
  /** What else it holds. */
  others: number
}

/** A shared folder gone from its place here, with every note and file of it this device had there (M9). */
export interface FolderQuestion {
  folderId: string
  /** Where its record has it, on every device of the account. */
  path: string
  /** Someone else's folder: deleting it leaves the share. */
  foreign: boolean
  /** How many notes and files of it are gone from there. */
  count: number
  /** Its place holds other notes and files by now, some of the same names (`Moves.findDisplaced`). */
  taken: boolean
  /** Most of it first; the place it had last, when that is taken. */
  candidates: FolderCandidate[]
}

export type FolderAnswer =
  /** It is there now: `here` keeps that place, `server` puts its notes back where they were. */
  | { kind: 'moved'; to: string; keep: 'here' | 'server' }
  /** Deleted on purpose: its share ends, or is left. */
  | { kind: 'deleted' }
  /** Brought back from the server. */
  | { kind: 'back' }
  /** None of these: the folder stays where it was, and each of its notes is asked about by itself. */
  | { kind: 'apart' }

export type MoveAnswer =
  /** The same note or file: `here` keeps the place it has on this device, `server` the index's. */
  | { kind: 'moved'; to: string; keep: 'here' | 'server' }
  /** Deleted on purpose: as the delete event that never came - to the trash, restorable. */
  | { kind: 'deleted' }
  /** Brought back from the server, as a start did before 1.0.7. */
  | { kind: 'back' }

export interface MoveOutcome {
  ok: boolean
  /** What was done, or why nothing was - for the window. */
  text: string
}

/** The person, as far as moves go: the plugin's window, or a test. */
export interface MovesHost {
  /** Found at a start, held meanwhile; each is answered through `Moves.answer`, whenever. */
  found(questions: MoveQuestion[], moves: Moves): void
  /** What is asked about changed with no answer given: a share ended, or what was found was renamed. */
  changed?(moves: Moves): void
  /** These came to lie, in Obsidian, at places of what is asked about, and do not sync until that is answered. */
  held?(paths: string[]): void
}

/** What an answer about a shared folder is carried out through (`Folders`). */
export type FolderPlaces = Pick<Folders, 'layAt' | 'setMissing' | 'recased' | 'movedTo' | 'staysAt' | 'deletedWhole'>

export interface MovesParts {
  app: App
  index: VaultIndex
  attachmentIndex: AttachmentIndex
  store: DocStore
  attachments: AttachmentStore
  state: StateStore
  folders: FolderPlaces | null
  host: MovesHost | null
}

/** What `matchMoves` compares: a note or file the index has where this vault has nothing. */
export interface Gone {
  kind: MoveKind
  id: string
  path: string
  /** Where it lay on this device, when that is under another name than the index's (`KeptNames`): its file bears that one. */
  lay?: string
  foreign?: boolean
  folderId?: string
  /** Files here that may be it whatever they are called: where it was renamed to, or what is to the letter as it last was. */
  alsoAt?: string[]
}

/** A note or file this device had in a shared folder, as it last agreed on it. */
interface Had {
  kind: MoveKind
  id: string
  /** Where it lay here. */
  at: string
  mtime: number
  size: number
}

/** What lies where this device had a note or file: it as it was, another one or it changed, or nothing of its own. */
type Lies = 'same' | 'other' | 'nothing'

/** What seems to be at its place and is not (`Moves.findDisplaced`). */
interface Displaced {
  ids: Set<string>
  /** The files at their places, by `pathKey`. */
  paths: Set<string>
  /** The shared folders gone as a whole that have another one at their place. */
  folders: Set<string>
  /** Where each one gone from its place lay, by what it was (`Moves.goneByMark`). */
  marks: Map<string, string>
}

function kindOf(path: string): MoveKind {
  return path.endsWith('.md') ? 'note' : 'file'
}

/** What a file was, as far as its stat tells it from every other. */
function mark(kind: MoveKind, stat: { mtime: number; size: number }): string {
  return `${kind}:${stat.mtime}:${stat.size}`
}

/** How long what came of vault events gathers before the window is drawn again: a folder renamed is an event per file. */
const CHANGED_MS = 100

/** Below this, a candidate is marked as differing a lot (M3). */
export const ALIKE_LOW = 0.5

/** How alike two texts are, 0 to 1, by their lines: twice the lines both have, in order, over all lines of both (M3). */
export function alikeLines(a: string, b: string): number {
  if (a === b) return 1
  const left = splitLines(a)
  const right = splitLines(b)
  if (left.length + right.length === 0) return 1
  let common = 0
  for (const hunk of listDiff(left, right)) if (hunk.type === 'equal') common += hunk.aEnd - hunk.aStart
  return (2 * common) / (left.length + right.length)
}

/** A file's name, with its extension, as a case-insensitive device takes it: what a move keeps (M2). */
export function nameKey(path: string): string {
  return pathKey(path.slice(path.lastIndexOf('/') + 1))
}

function inside(path: string, folder: string): boolean {
  return path.startsWith(`${folder}/`)
}

/** The folder a file lies in at `rel`, or null: `Work/Team` for `Work/Team/Plans/May.md` at `Plans/May.md`. */
export function folderAround(path: string, rel: string): string | null {
  const parts = path.split('/')
  const tail = rel.split('/')
  const at = parts.length - tail.length
  return at > 0 && tail.every((part, i) => pathKey(part) === pathKey(parts[at + i] ?? '')) ? parts.slice(0, at).join('/') : null
}

/**
 * The files of `fresh` that bear a gone note's or file's name (M2), each with how alike the two are and when each last
 * changed. Reads only. A device that synced before compares against the note as the server has it; so does joining.
 */
export async function matchMoves(
  parts: Pick<MovesParts, 'app' | 'store' | 'attachmentIndex'>,
  gone: Gone[],
  fresh: TFile[]
): Promise<MoveQuestion[]> {
  const { app, store, attachmentIndex } = parts
  const byName = new Map<string, TFile[]>()
  for (const file of fresh) {
    const key = nameKey(file.path)
    byName.set(key, [...(byName.get(key) ?? []), file])
  }
  const questions: MoveQuestion[] = []
  for (const item of gone) {
    const names = new Set([nameKey(item.path), nameKey(item.lay ?? item.path)])
    const also = item.alsoAt?.length ? fresh.filter(({ path }) => item.alsoAt?.includes(path)) : []
    const named = Array.from(new Set([...Array.from(names).flatMap((name) => byName.get(name) ?? []), ...also])).filter(
      (file) => (file.extension === 'md') === (item.kind === 'note')
    )
    const candidates: MoveCandidate[] = []
    let changedAt: number | null = null
    if (item.kind === 'note') {
      // Opened only for a note of a name found here, or one gone without a match: its time is worth showing then too.
      const there = await store.serverText(item.id).catch(() => null)
      changedAt = await store.lastChange(item.id)
      for (const file of named) {
        const here = await app.vault.read(file)
        candidates.push({ path: file.path, alike: there === null ? null : alikeLines(here, there), changedAt: file.stat.mtime, size: file.stat.size })
      }
    } else {
      const entry = attachmentIndex.entry(item.id)
      changedAt = entry ? (contentSince(entry) ?? entry.updatedAt) : null
      for (const file of named) {
        // Another size is other content; only one alike is read to make sure.
        const same = entry !== undefined && file.stat.size === entry.size && (await contentHash(new Uint8Array(await app.vault.readBinary(file)))) === entry.hash
        candidates.push({ path: file.path, alike: entry === undefined ? null : same ? 1 : 0, changedAt: file.stat.mtime, size: file.stat.size })
      }
    }
    candidates.sort((a, b) => (b.alike ?? -1) - (a.alike ?? -1) || a.path.localeCompare(b.path))
    questions.push({ kind: item.kind, id: item.id, path: item.path, changedAt, foreign: item.foreign ?? false, ...(item.folderId === undefined ? {} : { folderId: item.folderId }), candidates })
  }
  return questions
}

/**
 * The moves nobody saw on a device that synced before: found at the start, held until the person answered each - the
 * note gone neither pulled back nor its file fetched again, the file of its name neither taken in nor uploaded -, then
 * carried out as the event that never came would have been.
 */
export class Moves {
  /** Every path a vault event named since the session was built, by `pathKey`: its event is carried out, never asked about. */
  private readonly touched = new Set<string>()
  private open: MoveQuestion[] = []
  private openFolders: FolderQuestion[] = []
  /** What was gone of each shared folder asked about, and where the folder lay: what its candidates are told from. */
  private readonly lost = new Map<string, { lay: string; path: string; items: Gone[] }>()
  /** Answers being carried out: what they change in the index is theirs to conclude from. */
  private answering = 0
  private changedTimer: number | null = null
  private carrying: Promise<void> = Promise.resolve()
  /** Held since it was last said (`MovesHost.held`). */
  private untold: string[] = []
  /**
   * What was put back by hand of shared folders that are asked about. `tells`: it is that one and no other (`AsLast`);
   * `moved`: it is the file that was found elsewhere.
   */
  private readonly returned = new Map<MoveQuestion, { file: TFile; tells: boolean; moved: boolean }>()
  private looking: Promise<void> = Promise.resolve()

  constructor(private readonly parts: MovesParts) {}

  /** A vault event named this path. */
  saw(path: string): void {
    this.touched.add(pathKey(path))
  }

  /** Whether an event named the path or a folder above it - a folder deleted may come as one event alone. */
  private seen(path: string): boolean {
    for (let at = path; at; at = at.slice(0, Math.max(0, at.lastIndexOf('/')))) if (this.touched.has(pathKey(at))) return true
    return false
  }

  /** The questions about notes and files not answered yet - but for those of a shared folder that is asked about itself. */
  get waiting(): MoveQuestion[] {
    return this.asked.filter((q) => !this.openFolders.some((folder) => folder.folderId === q.folderId))
  }

  private get asked(): MoveQuestion[] {
    return this.open.filter((q) => !q.renamedHere)
  }

  /** The shared folders gone from their place, not answered yet. Each comes before its notes. */
  get folders(): FolderQuestion[] {
    return [...this.openFolders]
  }

  /**
   * How many notes and files are held until answered, one way or the other - and folders with none left to ask about,
   * whose share could not be ended yet.
   */
  get held(): number {
    return this.asked.length + this.openFolders.filter((folder) => !this.asked.some((q) => q.folderId === folder.folderId)).length
  }

  /** Found and held: what the store must not pull or take in until answered. Reads only otherwise. */
  async find(): Promise<MoveQuestion[]> {
    const { app, index, attachmentIndex, store, attachments, state } = this.parts
    const seen = (path: string): boolean => this.seen(path)
    const holds = (path: string): boolean => vaultHolds(app.vault, path)
    this.followCase()
    const displaced = this.findDisplaced()
    state.keepDisplaced(displaced.ids)
    const gone: Gone[] = []
    for (const { docId, entry } of index.live()) {
      if (!entry.path.endsWith('.md') || store.isExcluded(entry.path)) continue
      const known = state.get(docId)
      // Never on this device, or here: nothing it could have moved.
      if (!known) continue
      if (!displaced.ids.has(docId) && (holds(entry.path) || holds(known.path) || seen(entry.path) || seen(known.path))) continue
      gone.push({ kind: 'note', id: docId, path: entry.path, lay: known.path, foreign: Boolean(entry.owner), folderId: entry.folder })
    }
    for (const { fileId, entry } of attachmentIndex.live()) {
      if (attachments.isExcluded(entry.path)) continue
      const known = state.attachment(fileId)
      if (!known) continue
      if (!displaced.ids.has(fileId) && (holds(entry.path) || holds(known.path) || seen(entry.path) || seen(known.path))) continue
      const folderId = entry.folder?.id
      gone.push({ kind: 'file', id: fileId, path: entry.path, lay: known.path, foreign: Boolean(folderId && index.folder(folderId)?.owner), folderId })
    }
    state.keepWaiting(new Set(gone.map(({ id }) => id)))
    if (gone.length === 0) {
      this.forgetAsked()
      return []
    }

    const recorded = new Set<string>()
    for (const docId of state.docIds()) {
      const path = displaced.ids.has(docId) ? undefined : state.get(docId)?.path
      if (path) recorded.add(pathKey(path))
    }
    const limit = attachments.maxFileBytes
    const fresh = app.vault.getFiles().filter((file) => {
      if (seen(file.path) || recorded.has(pathKey(file.path))) return false
      const free = displaced.paths.has(pathKey(file.path))
      if (file.extension === 'md') return !store.isExcluded(file.path) && (free || !index.pathTaken(file.path))
      if (attachments.isExcluded(file.path)) return false
      if (!free && (attachmentIndex.pathTaken(file.path) || state.attachmentAt(file.path) !== undefined)) return false
      // Larger than the server takes, it never syncs and was never a file of the vault on the server's side.
      return limit === null || file.stat.size <= limit
    })
    this.alsoAt(gone, fresh, displaced)
    const questions = await matchMoves({ app, store, attachmentIndex }, gone, fresh)
    // Moved on while they were compared: that event is carried out like any other.
    for (const question of questions) {
      question.candidates = question.candidates.filter(({ path }) => !seen(path) && app.vault.getAbstractFileByPath(path) !== null)
      if (displaced.ids.has(question.id)) for (const candidate of question.candidates) if (this.isPlaceOf(question, candidate.path)) candidate.tookPlace = true
      // Renamed in Obsidian to a place that was asked about, and still is: carried out once that is free (`carryOn`).
      const at = question.candidates.filter(({ path }) => path === state.waitsAt(question.id))
      // A file made since at the name it left waits with it, as while it was asked (`occupied`).
      if (at.length > 0) Object.assign(question, { candidates: [...at, ...question.candidates.filter((c) => c.tookPlace && !at.includes(c))], renamedHere: true })
      else state.setWaitsAt(question.id, null)
    }
    this.open = questions
    const held = (kind: MoveKind): [string[], string[], string[]] => {
      const own = questions.filter((q) => q.kind === kind)
      return [own.map((q) => q.id), own.flatMap((q) => q.candidates.map((c) => c.path)), own.map((q) => q.id).filter((id) => displaced.ids.has(id))]
    }
    store.holdMoves(...held('note'))
    attachments.holdMoves(...held('file'))
    this.openFolders = this.findFolders(gone, displaced)
    this.forgetAsked()
    for (const { folderId, path, count, candidates } of this.openFolders) {
      this.parts.folders?.setMissing(folderId, this.lost.get(folderId)?.lay ?? path)
      store.holdFolder(folderId)
      attachments.holdFolder(folderId)
      log.warn(`${path}: the shared folder is gone from its place, with ${count} note(s) and file(s); found in ${candidates.map((c) => `${c.path} (${c.found.size}, others ${c.others})`).join(', ') || 'no other'}`)
    }
    const moved = questions.filter((q) => q.candidates.length > 0).length
    log.warn(`found ${moved} note(s) or file(s) moved and ${questions.length - moved} gone while Mycel was not running here; held until answered`)
    return questions
  }

  /**
   * Which files here may be one gone from its place that go by another name: where it was renamed to in Obsidian while that
   * place was asked about, and the file at such a place that is what it last was. Found by its name alone, it was not found,
   * and the window said that it was most likely deleted (audit 20, L2).
   */
  private alsoAt(gone: Gone[], fresh: TFile[], { paths, marks }: Displaced): void {
    const { state } = this.parts
    const here = new Set(fresh.map(({ path }) => path))
    const by = new Map<string, string>()
    for (const { path } of fresh) {
      const was = paths.has(pathKey(path)) ? this.whoseWas(path, marks) : undefined
      if (was !== undefined) by.set(was, path)
    }
    for (const item of gone) {
      item.alsoAt = [state.waitsAt(item.id), by.get(item.lay ?? item.path)].filter((path): path is string => path !== undefined && here.has(path))
    }
  }

  /**
   * The shared folders gone as a whole: nothing this device had in one is at its place any more. Known only here, before
   * anything is pulled - a note another person added makes the place a folder again. One whose place is a folder still
   * only lost its notes, which are asked about one by one - unless most of a folder found is what it held: two that
   * swapped names, say. Nor one the person was asked about before, or one whose place another one has.
   */
  private findFolders(gone: Gone[], displaced: Displaced): FolderQuestion[] {
    const { app, index, folders } = this.parts
    if (!folders) return []
    const missing = new Map(gone.map((item) => [item.id, item]))
    for (const { folderId, folder } of index.liveFolders()) {
      const lay = folders.layAt(folderId)
      if (lay === null) continue
      const had = this.hadIn(folderId, lay)
      const items = had.flatMap(({ id }) => missing.get(id) ?? [])
      if (items.length > 0 && items.length === had.length) this.lost.set(folderId, { lay, path: folder.path, items })
    }
    const asked = new Set(this.lost.keys())
    const found: FolderQuestion[] = []
    for (const [folderId, { lay, path, items }] of Array.from(this.lost)) {
      const candidates = this.candidatesOf(folderId, asked)
      const taken = displaced.folders.has(folderId)
      const before = this.parts.store.askedPlace(folderId) !== undefined
      if (!taken && !before && app.vault.getAbstractFileByPath(lay) instanceof TFolder && !candidates.some((c) => c.others <= c.found.size)) {
        this.lost.delete(folderId)
        continue
      }
      found.push({ folderId, path, foreign: Boolean(index.folder(folderId)?.owner), count: items.length, taken, candidates })
    }
    // Of two that moved, one to the other's old place, the one that made room comes first.
    const waits = (question: FolderQuestion): boolean =>
      found.some((other) => other !== question && question.candidates[0]?.path === (this.lost.get(other.folderId)?.lay ?? other.path))
    return [...found.filter((question) => !waits(question)), ...found.filter(waits)]
  }

  /** What this device had in a shared folder that lay at `lay`. */
  private hadIn(folderId: string, lay: string): Had[] {
    const { index, attachmentIndex, store, attachments, state } = this.parts
    const notes = index.live().flatMap(({ docId, entry }): Had[] => {
      const known = entry.folder === folderId && !store.isExcluded(entry.path) ? state.get(docId) : undefined
      return known ? [{ kind: 'note', id: docId, at: known.path, mtime: known.mtime, size: known.size }] : []
    })
    const files = attachmentIndex.live().flatMap(({ fileId, entry }): Had[] => {
      const known = entry.folder?.id === folderId && !attachments.isExcluded(entry.path) ? state.attachment(fileId) : undefined
      return known ? [{ kind: 'file', id: fileId, at: known.path, mtime: known.mtime, size: known.size }] : []
    })
    return [...notes, ...files].filter(({ at }) => inside(at, lay))
  }

  /** The folders that hold notes and files of a shared one that is asked about, each at its place in it. `asked`: all that are. */
  private candidatesOf(folderId: string, asked: Set<string>): FolderCandidate[] {
    const { app, index, folders } = this.parts
    const lost = this.lost.get(folderId)
    if (!lost || !folders) return []
    const { lay, path, items } = lost
    const files = app.vault.getFiles().map((file) => file.path)
    const named = new Set(this.open.flatMap((q) => q.candidates.map((c) => c.path)))
    const places = new Map<string, Map<string, string>>()
    for (const item of items) {
      const rels = [item.lay, item.path].flatMap((at) => (at === undefined ? [] : inside(at, lay) ? [at.slice(lay.length + 1)] : inside(at, path) ? [at.slice(path.length + 1)] : []))
      for (const { path: at } of this.open.find((q) => q.id === item.id)?.candidates ?? []) {
        const place = rels.map((rel) => folderAround(at, rel)).find((around) => around !== null)
        if (!place || inside(place, lay)) continue
        places.set(place, (places.get(place) ?? new Map<string, string>()).set(item.id, at))
      }
    }
    return (
      Array.from(places)
        // Another shared folder that still lies there: its notes were put into that one.
        .filter(([place]) => !index.liveFolders().some((other) => other.folderId !== folderId && !asked.has(other.folderId) && folders.layAt(other.folderId) === place))
        .map(([place, here]) => ({ path: place, found: here, others: files.filter((file) => inside(file, place) && !named.has(file)).length }))
        .sort((a, b) => Number(a.path === lay) - Number(b.path === lay) || b.found.size - a.found.size || a.others - b.others || a.path.localeCompare(b.path))
    )
  }

  /** Where the folders asked about before are no longer looked for: something of them is at its place again, or they are not shared any more. */
  private forgetAsked(): void {
    const { index, store, folders } = this.parts
    for (const { folderId } of index.liveFolders()) {
      if (store.askedPlace(folderId) !== undefined && !this.lost.has(folderId)) folders?.setMissing(folderId, null)
    }
  }

  /**
   * What shared notes and files seem to be at their places and are not. Taken for edits, what another file said went to the
   * people of the one that had its place, before anyone was asked (audit 18, M4). Told by one of these:
   * - it was so when this device last asked, and nobody answered;
   * - the file there is to the letter what another one, gone from its own place, last was (audit 19, M2);
   * - its shared folder was renamed or moved, and another folder took the old name and holds files of the same names, a
   *   `README.md` in both (`tookOver`).
   * Wrong only as a question asked for nothing: the place it has stands to choose among the others.
   */
  private findDisplaced(): Displaced {
    const { app, index, store, attachments, folders } = this.parts
    const gone = this.goneByMark()
    const displaced: Displaced = { ids: new Set(), paths: new Set(), folders: new Set(), marks: gone }
    const add = ({ id, at }: Had): void => {
      displaced.ids.add(id)
      displaced.paths.add(pathKey(at))
    }
    const isAnothers = (item: Had, lies: Lies): boolean => {
      if (lies === 'same' || app.vault.getAbstractFileByPath(item.at) === null) return false
      if ((item.kind === 'note' ? store : attachments).wasDisplaced(item.id)) return true
      return lies === 'other' && this.whoseWas(item.at, gone) !== undefined
    }
    for (const item of this.sharedAlone()) if (isAnothers(item, this.liesAt(item, item.at))) add(item)
    for (const item of this.renamedInto()) if (this.liesAt(item, item.at) !== 'same') add(item)
    if (!folders) return displaced
    let byName: Map<string, TFile[]> | null = null
    for (const { folderId } of index.liveFolders()) {
      const lay = folders.layAt(folderId)
      if (lay === null) continue
      const had = this.hadIn(folderId, lay)
      const here = new Map(had.map((item) => [item.id, this.liesAt(item, item.at)]))
      const before = store.askedPlace(folderId) !== undefined
      // Asked about before: a file at its place that is another note's by now, the person having said whose place it is.
      if (before) for (const { id, at } of had) if (here.get(id) === 'nothing' && app.vault.getAbstractFileByPath(at) !== null) displaced.ids.add(id)
      const others = had.filter((item) => isAnothers(item, here.get(item.id) ?? 'nothing'))
      others.forEach(add)
      if (!had.some(({ id }) => here.get(id) === 'other')) continue
      if (!had.some(({ id }) => here.get(id) === 'same') && (others.length > 0 || this.tookOver(lay, gone))) {
        displaced.folders.add(folderId)
        for (const item of had) if (here.get(item.id) !== 'nothing') add(item)
        continue
      }
      // The rest of it: nothing at its place is as this device last had it, and most of what it held lies somewhere else,
      // each at its place in the folder - and something of it is either gone from here or, there, exactly the file this
      // device last had.
      if (!byName) {
        byName = new Map()
        for (const file of app.vault.getFiles()) byName.set(nameKey(file.path), [...(byName.get(nameKey(file.path)) ?? []), file])
      }
      const places = new Map<string, Map<string, Lies>>()
      for (const item of had) {
        for (const file of byName.get(nameKey(item.at)) ?? []) {
          const place = folderAround(file.path, item.at.slice(lay.length + 1))
          if (!place || place === lay || inside(place, lay) || inside(lay, place)) continue
          const there = this.liesAt(item, file.path)
          if (there !== 'nothing') places.set(place, (places.get(place) ?? new Map<string, Lies>()).set(item.id, there))
        }
      }
      const isThere = (there: Map<string, Lies>): boolean => {
        if (there.size * 2 <= had.length) return false
        if (had.some(({ id }) => here.get(id) === 'same' && there.get(id) !== 'same')) return false
        return had.some(({ id }) => here.get(id) === 'nothing' || (here.get(id) !== 'same' && there.get(id) === 'same'))
      }
      if (![...places.values()].some(isThere)) continue
      displaced.folders.add(folderId)
      for (const item of had) if (here.get(item.id) !== 'nothing') add(item)
    }
    return displaced
  }

  /**
   * The notes and files whose place another one was renamed to in Obsidian while it was asked about, and still lies at - and
   * that other one, where a file made since has the name it left. Whoever they are shared with: a private one's place read
   * as its own again, the other's text went into it, and the window said of that one that it was deleted (audit 21, L3).
   */
  private renamedInto(): Had[] {
    const { app, index, attachmentIndex, state } = this.parts
    const items = [
      ...index.live().map(({ docId }): [MoveKind, string, FileState | undefined] => ['note', docId, state.get(docId)]),
      ...attachmentIndex.live().map(({ fileId }): [MoveKind, string, FileState | undefined] => ['file', fileId, state.attachment(fileId)])
    ].flatMap(([kind, id, known]): Had[] => (known ? [{ kind, id, at: known.path, mtime: known.mtime, size: known.size }] : []))
    const exists = (path: string | undefined): path is string => path !== undefined && app.vault.getAbstractFileByPath(path) !== null
    const went = new Map(items.flatMap((item) => [state.waitsAt(item.id)].filter(exists).map((path): [string, string] => [item.id, pathKey(path)])))
    if (went.size === 0) return []
    const taken = new Set(went.values())
    return items.filter(({ id, at }) => exists(at) && (went.has(id) || taken.has(pathKey(at))))
  }

  /** The notes and files shared on their own, in no shared folder, as this device last had them. */
  private sharedAlone(): Had[] {
    const { index, attachmentIndex, store, attachments, state } = this.parts
    const notes = index.live().flatMap(({ docId, entry }): Had[] => {
      const known = !entry.folder && (entry.shared || entry.owner) && !store.isExcluded(entry.path) ? state.get(docId) : undefined
      return known ? [{ kind: 'note', id: docId, at: known.path, mtime: known.mtime, size: known.size }] : []
    })
    const files = attachmentIndex.live().flatMap(({ fileId, entry }): Had[] => {
      const known = !entry.folder && entry.via && !attachments.isExcluded(entry.path) ? state.attachment(fileId) : undefined
      return known ? [{ kind: 'file', id: fileId, at: known.path, mtime: known.mtime, size: known.size }] : []
    })
    return [...notes, ...files]
  }

  /** Where each note and file lay that is no longer at its place as this device last had it, by what it was. */
  private goneByMark(): Map<string, string> {
    const { app, state } = this.parts
    const gone = new Map<string, string>()
    const look = (kind: MoveKind, known: { path: string; mtime: number; size: number } | undefined): void => {
      if (!known) return
      const file = app.vault.getAbstractFileByPath(known.path)
      if (!(file instanceof TFile) || file.stat.mtime !== known.mtime || file.stat.size !== known.size) gone.set(mark(kind, known), known.path)
    }
    for (const docId of state.docIds()) look('note', state.get(docId))
    for (const fileId of state.fileIds()) look('file', state.attachment(fileId))
    return gone
  }

  /** Where the file at `path` lay before, if it is one gone from another place. */
  private whoseWas(path: string, gone: Map<string, string>): string | undefined {
    const file = this.parts.app.vault.getAbstractFileByPath(path)
    const was = file instanceof TFile ? gone.get(mark(kindOf(path), file.stat)) : undefined
    return was === path ? undefined : was
  }

  /** Whether another folder, gone from its own place, is what lies at `lay` now: something of it is there as it was. */
  private tookOver(lay: string, gone: Map<string, string>): boolean {
    const { vault } = this.parts.app
    return vault.getFiles().some(({ path }) => {
      if (!inside(path, lay)) return false
      const was = this.whoseWas(path, gone)
      const from = was === undefined ? null : folderAround(was, path.slice(lay.length + 1))
      return from !== null && from !== lay && vault.getAbstractFileByPath(from) === null
    })
  }

  /**
   * What lies at a path, for a note or file this device had: nothing of it where another one lies by the index's word, as this
   * device last agreed on that one. A path an event named since is as the event says: nobody's to conclude from.
   */
  private liesAt(item: Had, path: string): Lies {
    const { app, index, attachmentIndex, state } = this.parts
    const file = app.vault.getAbstractFileByPath(path)
    if (!(file instanceof TFile) || (path !== item.at && this.seen(path))) return 'nothing'
    if (this.seen(path)) return 'same'
    const owner = item.kind === 'note' ? index.docIdForPath(path) : attachmentIndex.idForPath(path)
    if (owner !== undefined && owner !== item.id) {
      const known = item.kind === 'note' ? state.get(owner) : state.attachment(owner)
      const other = known?.path === path && (known.mtime !== file.stat.mtime || known.size !== file.stat.size)
      if (path === item.at || !other) return 'nothing'
    }
    return file.stat.mtime === item.mtime && file.stat.size === item.size ? 'same' : 'other'
  }

  /**
   * Notes, files and folders renamed by their letters' case alone, `Notes` to `notes`: to most devices the same place, so
   * they are told as the rename that never came, and nobody is asked. Looked for by its letters, the file at `notes/a.md`
   * was one no note has and became a second one beside `Notes/a.md` - of which no device could hold both (audit 18, M2).
   * A shared folder first, with everything in it: told note by note, they would have left it.
   */
  private followCase(): void {
    const { app, index, attachmentIndex, store, attachments, state, folders } = this.parts
    const exact = (path: string): boolean => app.vault.getAbstractFileByPath(path) !== null
    const found: Array<{ kind: MoveKind; id: string; from: string; lay: string; to: string; folderId?: string }> = []
    const look = (kind: MoveKind, id: string, path: string, lay: string | undefined, folderId?: string): void => {
      if (lay === undefined || exact(lay) || exact(path) || this.seen(lay) || this.seen(path)) return
      const file = vaultFind(app.vault, lay)
      if (!(file instanceof TFile) || this.seen(file.path)) return
      const taken = kind === 'note' ? (index.docIdForPath(file.path) ?? state.docAt(file.path)) : (attachmentIndex.idForPath(file.path) ?? state.attachmentAt(file.path))
      if (taken === undefined) found.push({ kind, id, from: path, lay, to: file.path, folderId })
    }
    for (const { docId, entry } of index.live()) if (!store.isExcluded(entry.path)) look('note', docId, entry.path, state.get(docId)?.path, entry.folder)
    for (const { fileId, entry } of attachmentIndex.live()) {
      if (!attachments.isExcluded(entry.path)) look('file', fileId, entry.path, state.attachment(fileId)?.path, entry.folder?.id)
    }
    if (found.length === 0) return
    index.together(() => {
      for (const { folderId, folder } of index.liveFolders()) {
        if (exact(folder.path) || !found.some((each) => each.folderId === folderId && inside(each.lay, folder.path))) continue
        const place = vaultFind(app.vault, folder.path)
        if (place instanceof TFolder) folders?.recased(folderId, place.path)
      }
      for (const { kind, id, from, lay, to } of found) {
        const at = (kind === 'note' ? index.pathFor(id) : attachmentIndex.entry(id)?.path) ?? from
        // Renamed by more than its case on another device meanwhile: that is still to be carried out, from where it lies.
        const own = from === lay
        const told = own && at !== to
        if (told && kind === 'note') index.rename(id, to)
        else if (told) attachmentIndex.rename(id, to)
        if (kind === 'note') store.recased(id, { from: at, lay, to, told })
        else attachments.recased(id, { from: at, lay, to, told })
      }
    })
    log.info(`${found.length} note(s) and file(s) renamed by their letters' case alone while Mycel was not running here, ${found[0].lay} to ${found[0].to} among them; told so`)
  }

  /** Shows what `find` found, once the store started. */
  ask(questions: MoveQuestion[]): void {
    const asked = questions.filter((q) => !q.renamedHere)
    if (asked.length > 0) this.parts.host?.found(asked, this)
    this.carryOn()
  }

  /** The person's answer about a shared folder, carried out at once; what is left of its notes is asked about then. */
  async answerFolder(question: FolderQuestion, answer: FolderAnswer): Promise<MoveOutcome> {
    const { store, attachments } = this.parts
    this.answering += 1
    const outcome = await this.carryOutFolder(question, answer)
      .catch((error: unknown) => {
        log.error(`${question.path}: carrying out the answer about the shared folder failed`, error)
        return { ok: false, text: `Failed: ${error instanceof Error ? error.message : String(error)}` }
      })
      .finally(() => {
        this.answering -= 1
      })
    if (!outcome.ok) return outcome
    this.settled(question)
    // Whatever others added to it meanwhile comes now.
    void store.applyRemoteIndexChanges()
    void attachments.applyRemoteChanges()
    this.carryOn()
    return outcome
  }

  /** The folder is at a place again, or gone for good: its notes are held for their own answers alone. */
  private settled(question: FolderQuestion): void {
    this.openFolders = this.openFolders.filter((q) => q !== question)
    this.lost.delete(question.folderId)
    this.parts.store.releaseFolder(question.folderId)
    this.parts.attachments.releaseFolder(question.folderId)
    this.placesNow()
  }

  /** What is still asked about lies where the index has it by now: a folder's answer moves its notes, and another out of its way. */
  private placesNow(): void {
    const { index, attachmentIndex } = this.parts
    for (const folder of this.openFolders) folder.path = index.folder(folder.folderId)?.path ?? folder.path
    for (const each of this.open) each.path = (each.kind === 'note' ? index.pathFor(each.id) : attachmentIndex.entry(each.id)?.path) ?? each.path
    this.regroup()
  }

  /** The places a folder asked about may be at, told anew: another one lies there by now, or what was found was renamed. */
  private regroup(): void {
    const asked = new Set(this.openFolders.map(({ folderId }) => folderId))
    for (const question of this.openFolders) question.candidates = this.candidatesOf(question.folderId, asked)
  }

  // --- what happens while it is asked --------------------------------------------------

  /** Whether the file at a path is asked about, and nothing else's. */
  private isHeldPath(path: string): boolean {
    return path.endsWith('.md') ? this.parts.store.isHeldPath(path) : this.parts.attachments.isHeldPath(path)
  }

  private isNamed(path: string): boolean {
    return this.isHeldPath(path) && this.open.some((q) => q.candidates.some((c) => c.path === path))
  }

  private keeper(kind: MoveKind): DocStore | AttachmentStore {
    return kind === 'note' ? this.parts.store : this.parts.attachments
  }

  /** Whether a path is where what is asked about was: here, or where the index has it. */
  private isPlaceOf(question: MoveQuestion, path: string): boolean {
    const lay = this.keeper(question.kind).lastAt(question.id)
    return pathKey(question.path) === pathKey(path) || (lay !== undefined && pathKey(lay) === pathKey(path))
  }

  /** What is asked about whose place a path is, not answered yet. */
  private askedAt(path: string): MoveQuestion[] {
    const kind = kindOf(path)
    const keeper = this.keeper(kind)
    return this.open.filter((q) => q.kind === kind && keeper.isMissing(q.id) && this.isPlaceOf(q, path))
  }

  /**
   * Whether the index has another note or file at a path than what is asked about there: put there on another device, and
   * reported by Obsidian here as anything a person does. Taken for the one asked about, it gave that one its text, on every
   * device (audit 20, M2).
   */
  private isAnothers(path: string, asked: MoveQuestion[]): boolean {
    const { index, attachmentIndex } = this.parts
    const id = kindOf(path) === 'note' ? index.docIdForPath(path) : attachmentIndex.idForPath(path)
    return id !== undefined && !asked.some((question) => question.id === id)
  }

  /**
   * Whether a file that comes to lie at its place may be none of the business of those it is shared with: shared on its own,
   * its folder asked about, or another file there before. A note nobody else has, or of a shared folder that is where it was,
   * is changed by it as with nothing asked.
   */
  private isGuarded(question: MoveQuestion): boolean {
    if (question.renamedHere || this.keeper(question.kind).isDisplaced(question.id)) return true
    if (question.folderId !== undefined) return this.openFolders.some(({ folderId }) => folderId === question.folderId)
    const note = question.kind === 'note' ? this.parts.index.entry(question.id) : undefined
    return Boolean(note?.shared || note?.owner || (question.kind === 'file' && this.parts.attachmentIndex.entry(question.id)?.via))
  }

  /**
   * A file was made, in Obsidian, or came from outside the sync. At the place of what is asked about it is held too: by the
   * index it was the shared note that lay there, and a private text written into it went to that one's people while the window
   * was still open (audit 19, M1). True: the event is carried out.
   */
  made(file: TFile): boolean {
    const asked = this.askedAt(file.path)
    if (asked.length === 0 || this.isAnothers(file.path, asked)) return false
    if (asked.some((question) => this.isGuarded(question))) {
      this.occupied(asked, file)
      this.fromHand(asked[0], file)
    } else this.back(asked[0], file)
    return true
  }

  /**
   * A file was renamed or moved, in Obsidian. One asked about is asked about where it is now - or, back where the server has
   * it, no more: taken for a note new there, it was one on every device, beside the one asked about, and after a restart the
   * window said that one was most likely deleted (audit 18, L3). Another one at the place of what is asked about waits for the
   * answer (`carryOn`). True: the event is carried out.
   */
  renamed(file: TFile, oldPath: string): boolean {
    const kind = kindOf(file.path)
    const keeper = this.keeper(kind)
    const named = this.isNamed(oldPath)
    if (kind !== kindOf(oldPath)) {
      // Another kind of file by now, and no longer what it was asked about as.
      if (named) this.dropped(oldPath)
      if (this.askedAt(file.path).length === 0) return false
      const before = this.keeper(kindOf(oldPath))
      void before.onDelete(oldPath)
      return this.made(file)
    }
    const asked = this.askedAt(file.path)
    if (!named) {
      if (asked.length === 0 || this.isAnothers(file.path, asked)) return false
      const id = keeper.liveAt(oldPath)
      if (id === undefined) return this.made(file)
      this.open.push(this.waitsFor(kind, id, file))
      keeper.holdMoves([id], [])
      this.occupied(asked, file)
      this.stays(asked[0], file.path)
      return true
    }
    const returned = asked.find((q) => q.candidates.some((c) => c.path === oldPath))
    // An empty one is as alike to every empty one.
    const alike = returned?.candidates.find((c) => c.path === oldPath && !c.tookPlace && c.size > 0)?.alike ?? 0
    const isBack = returned !== undefined && (returned.renamedHere ? returned.candidates[0]?.path === oldPath : !this.isGuarded(returned))
    keeper.releaseMoves([], [oldPath])
    if (!isBack) keeper.holdMoves([], [file.path])
    for (const question of this.open) {
      question.candidates = question.candidates.flatMap((c) => (c.path !== oldPath ? [c] : isBack ? [] : [{ ...c, path: file.path }]))
      if (question.renamedHere) this.parts.state.setWaitsAt(question.id, question.candidates[0]?.path ?? null)
    }
    if (isBack) this.back(returned, file)
    else if (asked.length > 0) {
      this.occupied(asked, file)
      this.fromHand(returned ?? asked[0], file, alike >= ALIKE_LOW)
    }
    this.regroup()
    this.changed()
    this.carryOn()
    return true
  }

  /** A note or file renamed onto a place that is asked about: held, and carried out once that place is free. */
  private waitsFor(kind: MoveKind, id: string, file: TFile): MoveQuestion {
    const { index, attachmentIndex } = this.parts
    const note = kind === 'note' ? index.entry(id) : undefined
    const entry = note ?? attachmentIndex.entry(id)
    const folderId = note?.folder ?? attachmentIndex.entry(id)?.folder?.id
    this.parts.state.setWaitsAt(id, file.path)
    return {
      kind,
      id,
      path: entry?.path ?? file.path,
      changedAt: null,
      foreign: Boolean(note ? note.owner : folderId && index.folder(folderId)?.owner),
      ...(folderId === undefined ? {} : { folderId }),
      candidates: [{ path: file.path, alike: null, changedAt: file.stat.mtime, size: file.stat.size }],
      renamedHere: true
    }
  }

  /** A file lies at the place of what is asked about: nobody's until answered, and one it may be. */
  private occupied(asked: MoveQuestion[], file: TFile): void {
    for (const question of asked) {
      this.keeper(question.kind).holdMoves([question.id], [file.path], [question.id])
      const known = question.candidates.find((c) => c.path === file.path)
      if (known) known.tookPlace = true
      else question.candidates.push({ path: file.path, alike: null, changedAt: file.stat.mtime, size: file.stat.size, tookPlace: true })
    }
    this.regroup()
    this.changed()
  }

  /**
   * Put at its place by hand, and just what this device last had there - restored from the trash, or moved back (`moved`) -,
   * it is it. A shared folder is back only with most of it: one empty note, made in a private folder of that name, had
   * the folder shared there again, and everything private made in it went to its people (audit 20, M1).
   */
  private fromHand(question: MoveQuestion, file: TFile, moved = false): void {
    const path = file.path
    const keeper = this.keeper(question.kind)
    const look = async (): Promise<void> => {
      const last = question.renamedHere ? 'other' : moved ? 'itself' : await keeper.asLast(question.id, file)
      if (!this.open.includes(question) || !keeper.isMissing(question.id) || !this.isFileAt(path, file)) return
      const folder = this.openFolders.find((q) => q.folderId === question.folderId)
      if (last === 'other' || (last === 'alike' && !folder)) this.stays(question, path)
      else if (!folder) await this.putBack(question, file)
      else {
        this.returned.set(question, { file, tells: last === 'itself', moved })
        if (await this.isBack(folder)) await this.putFolderBack(folder)
        else {
          this.untold.push(path)
          this.changed()
        }
      }
    }
    // One after the other: a folder put back is many at once.
    this.looking = this.looking.then(look).catch((error: unknown) => log.error(`${path}: looking at what was put there failed`, error))
  }

  private isFileAt(path: string, file: TFile): boolean {
    return file.path === path && this.parts.app.vault.getAbstractFileByPath(path) === file
  }

  /** What of a shared folder asked about lies at its place again. */
  private backIn(folder: FolderQuestion): Array<{ question: MoveQuestion; file: TFile; tells: boolean; moved: boolean }> {
    return this.open.flatMap((question) => {
      const back = question.folderId === folder.folderId ? this.returned.get(question) : undefined
      return back && this.isPlaceOf(question, back.file.path) && this.isFileAt(back.file.path, back.file) ? [{ question, ...back }] : []
    })
  }

  /** Whether more than half of a shared folder asked about was put back, by notes and files that can be nothing else. */
  private async isBack(folder: FolderQuestion): Promise<boolean> {
    const isMost = (): boolean => this.backIn(folder).filter(({ tells }) => tells).length * 2 > this.open.filter((q) => q.folderId === folder.folderId).length
    if (!isMost() || (folder.taken && this.holdsOthers(folder))) return false
    // Written in since it was looked at, one says nothing any more.
    for (const { question, file, moved } of this.backIn(folder)) {
      if (!moved && (await this.keeper(question.kind).asLast(question.id, file)) === 'other') this.returned.delete(question)
    }
    return isMost()
  }

  private async putFolderBack(folder: FolderQuestion): Promise<void> {
    const back = this.backIn(folder)
    if (!(await this.parts.folders?.staysAt(folder.folderId))) return
    this.settled(folder)
    for (const { question, file } of back) await this.putBack(question, file)
    this.changed()
  }

  /** Another file has its place: the person hears why that one does not sync. */
  private stays(question: MoveQuestion, path: string): void {
    const folder = this.openFolders.find((q) => q.folderId === question.folderId)
    if (folder) folder.taken = true
    this.untold.push(path)
    this.changed()
  }

  /** Whether the place of a shared folder asked about holds anything that is not of it. */
  private holdsOthers(folder: FolderQuestion): boolean {
    const lay = this.lost.get(folder.folderId)?.lay ?? folder.path
    const own = this.open.filter((q) => q.folderId === folder.folderId)
    return this.parts.app.vault.getFiles().some(({ path }) => inside(path, lay) && !own.some((q) => this.isPlaceOf(q, path)))
  }

  private back(question: MoveQuestion, file: TFile): void {
    void this.putBack(question, file).catch((error: unknown) => log.error(`${file.path}: taking it in where it was failed`, error))
  }

  /**
   * Notes and files renamed, in Obsidian, to places that were asked about: told as renamed once their place is free. Taken
   * for a renamed note's while it was still another's, the place gave a private text to that one's people (audit 19, M1).
   */
  private carryOn(): void {
    if (!this.open.some((q) => q.renamedHere)) return
    const carry = async (): Promise<void> => {
      for (const question of this.open.filter((q) => q.renamedHere)) {
        const at = question.candidates[0]?.path
        if (at !== undefined && this.askedAt(at).some((q) => q !== question)) continue
        const { index, attachmentIndex } = this.parts
        const taken = at !== undefined && (question.kind === 'note' ? index.docIdForPath(at) : attachmentIndex.idForPath(at)) !== undefined
        // Thrown away since, or by the answer another one's file: that one is at its old place then.
        const outcome = await this.answer(question, at === undefined ? { kind: 'deleted' } : taken ? { kind: 'back' } : { kind: 'moved', to: at, keep: 'here' })
        if (outcome.ok) {
          for (const other of this.open) other.candidates = other.candidates.filter((c) => c.path !== at)
          continue
        }
        // Not to be carried out as it is: the person is asked after all.
        question.renamedHere = false
        this.parts.host?.found(this.waiting, this)
      }
      this.changed()
    }
    this.carrying = this.carrying.then(carry).catch((error: unknown) => log.error('telling what was renamed to a place asked about failed', error))
  }

  /** A note or file asked about lies where the server has it again, put there by hand. */
  private async putBack(question: MoveQuestion, file: TFile): Promise<void> {
    const { store, attachments } = this.parts
    this.open = this.open.filter((q) => q !== question)
    log.info(`${file.path}: asked about, and back at its place`)
    if (question.kind === 'note') await store.foundAt(question.id, file)
    else await attachments.foundAt(question.id, file)
    await this.release(question)
    this.carryOn()
  }

  /** A file or folder is gone, in Obsidian: nothing asked about can be there any more. */
  gone(path: string): void {
    const paths = this.open.flatMap((q) => q.candidates.map((c) => c.path)).filter((at) => at === path || inside(at, path))
    const left = paths.filter((at) => this.isHeldPath(at) && this.parts.app.vault.getAbstractFileByPath(at) === null)
    if (left.length === 0) return
    for (const at of left) this.dropped(at)
    this.regroup()
    this.changed()
    this.carryOn()
  }

  private dropped(path: string): void {
    if (path.endsWith('.md')) this.parts.store.releaseMoves([], [path])
    else this.parts.attachments.releaseMoves([], [path])
    for (const question of this.open) question.candidates = question.candidates.filter((c) => c.path !== path)
  }

  /**
   * What the index says by now of what is asked about. A share that ended goes on as a note of this vault's own, and so does
   * the question; its folder is no longer asked about. What was deleted elsewhere is not asked about at all.
   */
  tidy(): void {
    if (this.answering > 0 || (this.open.length === 0 && this.openFolders.length === 0)) return
    const { index, attachmentIndex, folders } = this.parts
    let changed = false
    for (const question of this.openFolders) {
      const folder = index.folder(question.folderId)
      if (folder && !folder.endedAt && !folder.leftAt) continue
      log.info(`${question.path}: no longer shared while it is asked where it went`)
      folders?.setMissing(question.folderId, null)
      this.settled(question)
      changed = true
    }
    for (const question of this.open) {
      if (question.kind === 'note') question.id = index.entry(question.id)?.forkedTo ?? question.id
      const note = question.kind === 'note' ? index.entry(question.id) : undefined
      const file = question.kind === 'file' ? attachmentIndex.entry(question.id) : undefined
      const entry = note ?? file
      if (!entry || entry.deletedAt) {
        this.open = this.open.filter((q) => q !== question)
        void this.release(question).catch((error: unknown) => log.error(`${question.path}: letting go of what was found failed`, error))
        changed = true
        continue
      }
      const folderId = note?.folder ?? file?.folder?.id
      if (folderId === question.folderId && entry.path === question.path) continue
      question.folderId = folderId
      question.foreign = Boolean(note ? note.owner : folderId && index.folder(folderId)?.owner)
      question.path = entry.path
      changed = true
    }
    if (!changed) return
    this.changed()
    this.carryOn()
  }

  private changed(): void {
    if (this.changedTimer !== null) window.clearTimeout(this.changedTimer)
    this.changedTimer = window.setTimeout(() => {
      this.changedTimer = null
      this.parts.host?.changed?.(this)
      const held = this.untold.splice(0).filter((path) => this.isHeldPath(path))
      if (held.length > 0) this.parts.host?.held?.(held)
    }, CHANGED_MS)
  }

  stop(): void {
    if (this.changedTimer !== null) window.clearTimeout(this.changedTimer)
    this.changedTimer = null
  }

  private async carryOutFolder(question: FolderQuestion, answer: FolderAnswer): Promise<MoveOutcome> {
    const { app, index, store, attachments, folders } = this.parts
    const { folderId } = question
    if (!folders || !index.folder(folderId)) return { ok: false, text: 'The folder is no longer known here.' }
    await attachments.whenStarted()
    const own = (): MoveQuestion[] => this.open.filter((q) => q.folderId === folderId)
    const left = (): string => {
      const count = own().length
      return count === 0 ? '' : ` ${count === 1 ? 'One note or file of it is' : `${count} notes and files of it are`} asked about below.`
    }
    if (answer.kind === 'deleted') {
      const done = await folders.deletedWhole(folderId, () => this.deleteWhole(question))
      if (!done) return { ok: false, text: 'Not deleted: the server cannot be reached. Try again once it can.' }
      return { ok: true, text: question.foreign ? 'You left the shared folder; it stays as it is for everyone else.' : 'Deleted on all your devices, and no longer shared. Everyone in it keeps a copy.' }
    }
    if (answer.kind === 'moved' && answer.keep === 'here') {
      const candidate = question.candidates.find((c) => c.path === answer.to)
      if (!candidate || !(app.vault.getAbstractFileByPath(answer.to) instanceof TFolder)) return { ok: false, text: `${answer.to} is no longer there.` }
      const problem = folders.movedTo(folderId, answer.to)
      if (problem !== null) return { ok: false, text: `Not moved: ${problem}.` }
      this.placesNow()
      for (const each of own()) {
        const file = app.vault.getAbstractFileByPath(candidate.found.get(each.id) ?? '')
        if (!(file instanceof TFile)) continue
        if (!(each.kind === 'note' ? await store.foundAt(each.id, file) : await attachments.foundAt(each.id, file))) continue
        this.open = this.open.filter((q) => q !== each)
        await this.release(each)
      }
      return { ok: true, text: `The shared folder is ${answer.to} now, on all your devices.${left()}` }
    }
    if (!(await folders.staysAt(folderId))) return { ok: false, text: `There can be no folder ${question.path} on this device.` }
    // Asked about as a whole no more, whatever becomes of its notes: a folder is at its place.
    this.settled(question)
    if (answer.kind === 'apart') return { ok: true, text: `The shared folder stays at ${question.path}.${left()}` }
    const found = answer.kind === 'moved' ? question.candidates.find((c) => c.path === answer.to)?.found : undefined
    for (const each of own()) {
      const at = found?.get(each.id)
      if (answer.kind === 'back') await this.answer(each, { kind: 'back' })
      else if (at !== undefined) await this.answer(each, { kind: 'moved', to: at, keep: 'server' })
    }
    return { ok: true, text: `Back at ${question.path}.${left()}` }
  }

  /**
   * What this vault has of a shared folder deleted: what was asked about, and what never came here or came in since, as
   * with Obsidian open. What someone keeps elsewhere on this device stays theirs.
   */
  private async deleteWhole(question: FolderQuestion): Promise<void> {
    const { index, attachmentIndex, store, attachments } = this.parts
    for (const { docId, entry } of index.live()) {
      if (entry.folder === question.folderId && store.fileFor(docId) === null) await store.deleteUnseen(docId)
    }
    for (const { fileId, entry } of attachmentIndex.live()) {
      if (entry.folder?.id === question.folderId && attachments.fileFor(fileId) === null) await attachments.deleteUnseen(fileId)
    }
    const own = this.open.filter((q) => q.folderId === question.folderId)
    this.open = this.open.filter((q) => q.folderId !== question.folderId)
    for (const each of own) await this.release(each)
  }

  /** Both versions of a note, for the window that shows them side by side: here, and as the server has it (null: not known). */
  async texts(question: MoveQuestion, path: string): Promise<{ here: string; there: string | null }> {
    const file = this.parts.app.vault.getAbstractFileByPath(path)
    const here = file instanceof TFile ? await this.parts.app.vault.read(file) : ''
    return { here, there: await this.parts.store.serverText(question.id).catch(() => null) }
  }

  /** Both versions of a file, for a picture shown side by side (null: not to be had). */
  async bytes(question: MoveQuestion, path: string): Promise<{ here: Uint8Array | null; there: Uint8Array | null }> {
    const file = this.parts.app.vault.getAbstractFileByPath(path)
    const here = file instanceof TFile ? new Uint8Array(await this.parts.app.vault.readBinary(file)) : null
    return { here, there: await this.parts.attachments.serverBytes(question.id).catch(() => null) }
  }

  /** The person's answer, carried out at once; the question goes, and candidates nobody else waits on are taken in. */
  async answer(question: MoveQuestion, answer: MoveAnswer): Promise<MoveOutcome> {
    this.answering += 1
    const outcome = await this.carryOut(question, answer)
      .catch((error: unknown) => {
        log.error(`${question.path}: carrying out the answer about it failed`, error)
        return { ok: false, text: `Failed: ${error instanceof Error ? error.message : String(error)}` }
      })
      .finally(() => {
        this.answering -= 1
      })
    if (!outcome.ok) return outcome
    this.open = this.open.filter((q) => q !== question)
    await this.release(question)
    if (!question.renamedHere) this.carryOn()
    return outcome
  }

  private async carryOut(question: MoveQuestion, answer: MoveAnswer): Promise<MoveOutcome> {
    const { app, store, attachments } = this.parts
    if (question.kind === 'file') await attachments.whenStarted()
    const label = question.kind === 'note' ? 'note' : 'file'
    if (answer.kind === 'moved') {
      const file = app.vault.getAbstractFileByPath(answer.to)
      if (!(file instanceof TFile)) return { ok: false, text: `${answer.to} is no longer there.` }
      const taken = question.kind === 'note' ? await store.takeMove(question.id, file, answer.keep) : await attachments.takeMove(question.id, file, answer.keep)
      if (!taken) {
        return {
          ok: false,
          text:
            answer.keep === 'server'
              ? `Not moved: ${question.path} is taken on this device, or the ${label} changed meanwhile.`
              : `Not moved: the ${label} changed on the server meanwhile, or another one has ${answer.to}.`
        }
      }
      const kept = file.path
      log.info(`${question.path}: moved to ${answer.to} while Mycel was not running; kept at ${kept}`)
      return { ok: true, text: `One ${label}, at ${kept}${question.kind === 'note' ? ', the two versions merged' : ''}.` }
    }
    if (answer.kind === 'deleted') {
      const deleted = question.kind === 'note' ? await store.deleteUnseen(question.id) : await attachments.deleteUnseen(question.id)
      if (!deleted) return { ok: false, text: `Not deleted: the ${label} is back here, or was deleted or moved meanwhile.` }
      log.info(`${question.path}: deleted while Mycel was not running; deleted for every device`)
      return { ok: true, text: 'Deleted on every device. "Deleted notes and files" can restore it.' }
    }
    const back = question.kind === 'note' ? await store.bringBack(question.id) : await attachments.bringBack(question.id)
    if (!back) return { ok: false, text: `Not brought back: another ${label} lies at ${question.path}, the server's version could not be had, or it was deleted meanwhile.` }
    log.info(`${question.path}: gone while Mycel was not running; brought back from the server`)
    // Its shared folder may have been found to have moved meanwhile, and the note with it.
    return { ok: true, text: `Brought back at ${(question.kind === 'note' ? store.pathOf(question.id) : attachments.pathOf(question.id)) ?? question.path}.` }
  }

  /** The question's candidates that no open question names any more: notes and files of their own from now on. */
  private async release(question: MoveQuestion): Promise<void> {
    const { app, store, attachments, state } = this.parts
    state.setWaitsAt(question.id, null)
    this.returned.delete(question)
    const still = new Set(this.open.flatMap((q) => q.candidates.map((c) => pathKey(c.path))))
    const free = question.candidates.map((c) => c.path).filter((path) => !still.has(pathKey(path)))
    if (question.kind === 'note') store.releaseMoves([question.id], free)
    else attachments.releaseMoves([question.id], free)
    for (const path of free) {
      const file = app.vault.getAbstractFileByPath(path)
      if (!(file instanceof TFile)) continue
      if (question.kind === 'note') await store.syncFile(file, true)
      else await attachments.syncLocal(file, true)
    }
  }
}
