// An in-memory vault, file manager and Markdown view that behave like
// Obsidian where it matters to sync: vault events after every change, a
// debounced save from the editor, and an open editor reloading its file -
// wholesale - when something else writes it. Those last two together are what
// made text double, so they are modelled, not skipped.
import * as Y from 'yjs'
import { EditorState, StateEffect, StateField, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { history } from '@codemirror/commands'
import { TAbstractFile, TFile, TFolder } from 'obsidian'
import type { NoteRef } from '../../src/editor/binding.js'
import type { LocalStore, OpenLocalStore } from '../../src/sync/DocHandle.js'
import { memoryHistory } from '../../src/sync/History.js'

type Listener = (...args: unknown[]) => void
/** Obsidian's `DataWriteOptions`: a write may set the file's times. */
type WriteOptions = { ctime?: number; mtime?: number }

function parentOf(path: string): string {
  const slash = path.lastIndexOf('/')
  return slash < 0 ? '' : path.slice(0, slash)
}

/**
 * Android's fault, as Obsidian's forum reports it (2025, 2026): a file just written new on a phone's shared storage now
 * and then reads as empty - its size 0 - for minutes or hours, about one in twenty to one in a thousand, until something
 * writes it over; moving or touching it changes nothing. `rate` is the share of new files it hits here, chosen by
 * `seed`, the path and how often that path was made, so a run hits the same files every time.
 */
export interface AndroidFaults {
  rate: number
  seed: string
}

function faultHits(faults: AndroidFaults | null, path: string, count: number): boolean {
  if (!faults || faults.rate <= 0) return false
  let hash = 0x811c9dc5
  for (const char of `${faults.seed}|${path}|${count}`) {
    hash ^= char.codePointAt(0) ?? 0
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash / 0x100000000 < faults.rate
}

/** The plugin-folder side: `DataAdapter` as StateStore and BackupStore use it. */
export class FakeAdapter {
  readonly files = new Map<string, string>()
  readonly binaries = new Map<string, Uint8Array>()
  private readonly dirs = new Set<string>()
  /** Files written new that read as empty until written over (`AndroidFaults`). */
  private readonly stale = new Set<string>()
  private readonly made = new Map<string, number>()

  constructor(
    /** The vault's own files, which an adapter reaches as well - by their stat, here. */
    private readonly vaultStat: (path: string) => { type: 'file' | 'folder'; size: number } | null = () => null,
    private readonly faults: () => AndroidFaults | null = () => null
  ) {}

  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.binaries.has(path) || this.dirs.has(path)
  }

  /** A write landed: it ends Android's fault, and a file written new may meet it. */
  private landed(path: string, fresh: boolean): void {
    this.stale.delete(path)
    if (!fresh) return
    const count = (this.made.get(path) ?? 0) + 1
    this.made.set(path, count)
    if (faultHits(this.faults(), path, count)) this.stale.add(path)
  }

  async writeBinary(path: string, data: ArrayBuffer): Promise<void> {
    const fresh = !this.files.has(path) && !this.binaries.has(path)
    this.binaries.set(path, new Uint8Array(data.slice(0)))
    this.landed(path, fresh)
  }

  async mkdir(path: string): Promise<void> {
    this.dirs.add(path)
  }

  async stat(path: string): Promise<{ type: 'file' | 'folder'; size: number } | null> {
    const text = this.files.get(path)
    if (text !== undefined) return { type: 'file', size: this.stale.has(path) ? 0 : new TextEncoder().encode(text).length }
    const data = this.binaries.get(path)
    if (data) return { type: 'file', size: this.stale.has(path) ? 0 : data.length }
    return this.dirs.has(path) ? { type: 'folder', size: 0 } : this.vaultStat(path)
  }

  async read(path: string): Promise<string> {
    const text = this.files.get(path)
    if (text === undefined) throw new Error(`ENOENT: ${path}`)
    return this.stale.has(path) ? '' : text
  }

  async readBinary(path: string): Promise<ArrayBuffer> {
    const data = this.binaries.get(path) ?? (this.files.has(path) ? new TextEncoder().encode(this.files.get(path)) : undefined)
    if (data === undefined) throw new Error(`ENOENT: ${path}`)
    return this.stale.has(path) ? new ArrayBuffer(0) : data.slice().buffer
  }

  async write(path: string, data: string): Promise<void> {
    const fresh = !this.files.has(path) && !this.binaries.has(path)
    this.files.set(path, data)
    this.landed(path, fresh)
  }

  async append(path: string, data: string): Promise<void> {
    this.files.set(path, (this.files.get(path) ?? '') + data)
  }

  async remove(path: string): Promise<void> {
    this.files.delete(path)
    this.binaries.delete(path)
    this.stale.delete(path)
  }

  async list(path: string): Promise<{ files: string[]; folders: string[] }> {
    const direct = (candidate: string): boolean =>
      candidate.startsWith(`${path}/`) && !candidate.slice(path.length + 1).includes('/')
    return {
      files: [...this.files.keys(), ...this.binaries.keys()].filter(direct),
      folders: Array.from(this.dirs).filter(direct)
    }
  }

  async rmdir(path: string): Promise<void> {
    for (const key of Array.from(this.files.keys())) if (key.startsWith(`${path}/`)) this.files.delete(key)
    for (const key of Array.from(this.binaries.keys())) if (key.startsWith(`${path}/`)) this.binaries.delete(key)
    for (const key of Array.from(this.dirs)) if (key === path || key.startsWith(`${path}/`)) this.dirs.delete(key)
  }

  backups(): string[] {
    return Array.from(this.files.keys()).filter((key) => key.includes('/backups/'))
  }
}

export class FakeVault {
  readonly adapter = new FakeAdapter(
    (path) => this.statOf(path),
    () => this.faults
  )
  readonly configDir = '.obsidian'
  private readonly entries = new Map<string, TAbstractFile>()
  private readonly contents = new Map<string, string>()
  /** Files that are not text: images, PDFs. */
  private readonly binaries = new Map<string, Uint8Array>()
  private readonly listeners = new Map<string, Set<Listener>>()
  private clock = 1_000
  /** Android's fault, for the files written new through the vault (`androidFaults`). */
  private faults: AndroidFaults | null = null
  /** Files that read as empty - size 0 - until written over. */
  private readonly stale = new Set<string>()
  private readonly made = new Map<string, number>()
  /** How many files Android's fault hit in this vault, for a suite to say. */
  faultsHit = 0

  constructor(initial: Record<string, string | Uint8Array> = {}) {
    for (const [path, content] of Object.entries(initial)) {
      if (typeof content === 'string') this.put(path, content)
      else this.putBinary(path, content)
    }
  }

  on(name: string, listener: Listener): { name: string; listener: Listener } {
    const set = this.listeners.get(name) ?? new Set<Listener>()
    set.add(listener)
    this.listeners.set(name, set)
    return { name, listener }
  }

  offref(ref: { name: string; listener: Listener }): void {
    this.listeners.get(ref.name)?.delete(ref.listener)
  }

  private emit(name: string, ...args: unknown[]): void {
    for (const listener of Array.from(this.listeners.get(name) ?? [])) listener(...args)
  }

  private ensureParents(path: string): void {
    const parent = parentOf(path)
    if (!parent || this.entries.has(parent)) return
    this.ensureParents(parent)
    this.entries.set(parent, this.newFolder(parent))
  }

  /** A folder whose `children` are what lies directly in it, as Obsidian keeps them. */
  private newFolder(path: string): TFolder {
    const folder = new TFolder()
    folder.path = path
    folder.name = path.split('/').pop() ?? path
    Object.defineProperty(folder, 'children', {
      get: () => Array.from(this.entries.values()).filter((entry) => entry.path !== folder.path && parentOf(entry.path) === folder.path)
    })
    return folder
  }

  private newFile(path: string): TFile {
    this.ensureParents(path)
    const file = new TFile()
    file.path = path
    file.name = path.split('/').pop() ?? path
    file.extension = file.name.includes('.') ? (file.name.split('.').pop() ?? '') : ''
    file.basename = file.extension ? file.name.slice(0, -(file.extension.length + 1)) : file.name
    this.entries.set(path, file)
    return file
  }

  /** Puts a file in place without any event: the vault as it was before Obsidian started. */
  private put(path: string, text: string, options?: WriteOptions): TFile {
    const file = this.newFile(path)
    this.setText(file, text, options)
    return file
  }

  private putBinary(path: string, data: Uint8Array, options?: WriteOptions): TFile {
    const file = this.newFile(path)
    this.setBytes(file, data, options)
    return file
  }

  private setText(file: TFile, text: string, options?: WriteOptions): void {
    // Written over: Android's fault ends.
    this.stale.delete(file.path)
    this.contents.set(file.path, text)
    this.binaries.delete(file.path)
    this.clock += 1
    file.stat = { ctime: options?.ctime ?? (file.stat.ctime || this.clock), mtime: options?.mtime ?? this.clock, size: text.length }
  }

  private setBytes(file: TFile, data: Uint8Array, options?: WriteOptions): void {
    // A file is bytes on disk; Obsidian reads a note's as text, whichever way it was written.
    if (file.extension === 'md') {
      this.setText(file, new TextDecoder('utf-8', { ignoreBOM: true }).decode(data), options)
      return
    }
    this.stale.delete(file.path)
    this.contents.delete(file.path)
    this.binaries.set(file.path, new Uint8Array(data))
    this.clock += 1
    file.stat = { ctime: options?.ctime ?? (file.stat.ctime || this.clock), mtime: options?.mtime ?? this.clock, size: data.length }
  }

  /** Android's fault from now on (`AndroidFaults`), for the files written new through the vault and its adapter. */
  androidFaults(faults: AndroidFaults | null): void {
    this.faults = faults
  }

  /** What an adapter's `stat` says of a path of the vault. */
  private statOf(path: string): { type: 'file' | 'folder'; size: number } | null {
    const entry = this.entries.get(path)
    if (entry instanceof TFolder) return { type: 'folder', size: 0 }
    return entry instanceof TFile ? { type: 'file', size: entry.stat.size } : null
  }

  /** A file just written new, which Android may report as empty: by chance (`faults`), or because a test says so. */
  private madeNew(file: TFile, stale?: boolean): void {
    const count = (this.made.get(file.path) ?? 0) + 1
    this.made.set(file.path, count)
    if (stale ?? faultHits(this.faults, file.path, count)) this.goStale(file)
  }

  private goStale(file: TFile): void {
    this.stale.add(file.path)
    this.faultsHit += 1
    file.stat = { ...file.stat, size: 0 }
  }

  getMarkdownFiles(): TFile[] {
    return Array.from(this.entries.values()).filter(
      (entry): entry is TFile => entry instanceof TFile && entry.extension === 'md'
    )
  }

  getFiles(): TFile[] {
    return Array.from(this.entries.values()).filter((entry): entry is TFile => entry instanceof TFile)
  }

  async readBinary(file: TFile): Promise<ArrayBuffer> {
    if (this.entries.get(file.path) !== file) throw new Error(`ENOENT: ${file.path}`)
    if (this.stale.has(file.path)) return new ArrayBuffer(0)
    const data = this.binaries.get(file.path) ?? new TextEncoder().encode(this.contents.get(file.path) ?? '')
    return data.slice().buffer
  }

  async createBinary(path: string, data: ArrayBuffer, options?: WriteOptions): Promise<TFile> {
    return this.makeBinary(path, data, options)
  }

  private async makeBinary(path: string, data: ArrayBuffer, options?: WriteOptions, stale?: boolean): Promise<TFile> {
    if (this.entries.has(path)) throw new Error('File already exists.')
    const parent = parentOf(path)
    if (parent && !(this.entries.get(parent) instanceof TFolder)) throw new Error(`Folder does not exist: ${parent}`)
    const file = this.putBinary(path, new Uint8Array(data), options)
    this.madeNew(file, stale)
    this.emit('create', file)
    return file
  }

  async modifyBinary(file: TFile, data: ArrayBuffer, options?: WriteOptions): Promise<void> {
    if (this.entries.get(file.path) !== file) throw new Error(`ENOENT: ${file.path}`)
    this.contents.delete(file.path)
    this.setBytes(file, new Uint8Array(data), options)
    this.emit('modify', file)
  }

  getAbstractFileByPath(path: string): TAbstractFile | null {
    return this.entries.get(path) ?? null
  }

  /** The vault's top, as Obsidian has it: `/`, holding what lies in no folder. */
  getRoot(): TFolder {
    const root = new TFolder()
    root.path = '/'
    root.name = ''
    Object.defineProperty(root, 'children', {
      get: () => Array.from(this.entries.values()).filter((entry) => parentOf(entry.path) === '')
    })
    return root
  }

  async read(file: TFile): Promise<string> {
    const text = this.contents.get(file.path)
    if (text === undefined || this.entries.get(file.path) !== file) throw new Error(`ENOENT: ${file.path}`)
    return this.stale.has(file.path) ? '' : text
  }

  async modify(file: TFile, text: string, options?: WriteOptions): Promise<void> {
    if (this.entries.get(file.path) !== file) throw new Error(`ENOENT: ${file.path}`)
    this.setText(file, text, options)
    this.emit('modify', file)
  }

  async create(path: string, text: string, options?: WriteOptions): Promise<TFile> {
    return this.make(path, text, options)
  }

  private async make(path: string, text: string, options?: WriteOptions, stale?: boolean): Promise<TFile> {
    if (this.entries.has(path)) throw new Error('File already exists.')
    // Obsidian refuses to create a file in a folder that does not exist.
    const parent = parentOf(path)
    if (parent && !(this.entries.get(parent) instanceof TFolder)) throw new Error(`Folder does not exist: ${parent}`)
    const file = this.put(path, text, options)
    this.madeNew(file, stale)
    this.emit('create', file)
    return file
  }

  async createFolder(path: string): Promise<TFolder> {
    if (this.entries.has(path)) throw new Error('Folder already exists.')
    const parent = parentOf(path)
    if (parent && !(this.entries.get(parent) instanceof TFolder)) throw new Error(`Folder does not exist: ${parent}`)
    const folder = this.newFolder(path)
    this.entries.set(path, folder)
    this.emit('create', folder)
    return folder
  }

  /** Gone for good, not into the trash - Obsidian's `delete`; a folder only once empty. */
  async delete(file: TAbstractFile): Promise<void> {
    if (this.entries.get(file.path) !== file) throw new Error(`ENOENT: ${file.path}`)
    if (file instanceof TFolder && file.children.length > 0) throw new Error(`Folder is not empty: ${file.path}`)
    this.entries.delete(file.path)
    this.contents.delete(file.path)
    this.binaries.delete(file.path)
    this.stale.delete(file.path)
    this.emit('delete', file)
  }

  async rename(file: TFile | TFolder, newPath: string): Promise<void> {
    if (file instanceof TFolder) return this.renameFolder(file.path, newPath)
    if (this.entries.has(newPath)) throw new Error('Destination file already exists!')
    const parent = parentOf(newPath)
    if (parent && !(this.entries.get(parent) instanceof TFolder)) throw new Error(`Folder does not exist: ${parent}`)
    const oldPath = file.path
    const text = this.contents.get(oldPath)
    const data = this.binaries.get(oldPath)
    // Moving a file does not end Android's fault.
    if (this.stale.delete(oldPath)) this.stale.add(newPath)
    this.entries.delete(oldPath)
    this.contents.delete(oldPath)
    this.binaries.delete(oldPath)
    file.path = newPath
    file.name = newPath.split('/').pop() ?? newPath
    file.extension = file.name.includes('.') ? (file.name.split('.').pop() ?? '') : ''
    file.basename = file.extension ? file.name.slice(0, -(file.extension.length + 1)) : file.name
    this.entries.set(newPath, file)
    if (data) this.binaries.set(newPath, data)
    else this.contents.set(newPath, text ?? '')
    this.emit('rename', file, oldPath)
  }

  async trash(file: TFile): Promise<void> {
    if (this.entries.get(file.path) !== file) return
    this.entries.delete(file.path)
    this.contents.delete(file.path)
    this.binaries.delete(file.path)
    this.stale.delete(file.path)
    this.emit('delete', file)
  }

  /**
   * A folder renamed or moved, everything in it along. Obsidian reports it as
   * an event for the folder and one for each file, in an order nobody
   * promised - `folderFirst` picks one, `folderEvent: false` leaves the
   * folder's out.
   */
  async renameFolder(path: string, newPath: string, options: { folderFirst?: boolean; folderEvent?: boolean } = {}): Promise<void> {
    const folder = this.entries.get(path)
    if (!(folder instanceof TFolder)) throw new Error(`no folder at ${path}`)
    if (this.entries.has(newPath)) throw new Error('Destination file already exists!')
    this.ensureParents(`${newPath}/x`)
    this.entries.delete(newPath)
    const moved: Array<{ entry: TAbstractFile; oldPath: string }> = []
    for (const [entryPath, entry] of Array.from(this.entries)) {
      if (entryPath !== path && !entryPath.startsWith(`${path}/`)) continue
      const target = `${newPath}${entryPath.slice(path.length)}`
      this.entries.delete(entryPath)
      const text = this.contents.get(entryPath)
      const data = this.binaries.get(entryPath)
      this.contents.delete(entryPath)
      this.binaries.delete(entryPath)
      if (this.stale.delete(entryPath)) this.stale.add(target)
      entry.path = target
      entry.name = target.split('/').pop() ?? target
      this.entries.set(target, entry)
      if (data) this.binaries.set(target, data)
      else if (text !== undefined) this.contents.set(target, text)
      moved.push({ entry, oldPath: entryPath })
    }
    const files = moved.filter(({ entry }) => entry instanceof TFile)
    const folderEvent = options.folderEvent === false ? [] : moved.filter(({ entry }) => entry === folder)
    for (const { entry, oldPath } of options.folderFirst ? [...folderEvent, ...files] : [...files, ...folderEvent]) {
      this.emit('rename', entry, oldPath)
    }
  }

  /** A folder deleted with everything in it; `filesReported: false`: Obsidian names only the folder. */
  async trashFolder(path: string, options: { filesReported?: boolean } = {}): Promise<void> {
    const folder = this.entries.get(path)
    if (!(folder instanceof TFolder)) throw new Error(`no folder at ${path}`)
    const gone: TAbstractFile[] = []
    for (const [entryPath, entry] of Array.from(this.entries)) {
      if (entryPath !== path && !entryPath.startsWith(`${path}/`)) continue
      this.entries.delete(entryPath)
      this.contents.delete(entryPath)
      this.binaries.delete(entryPath)
      this.stale.delete(entryPath)
      gone.push(entry)
    }
    if (options.filesReported !== false) for (const entry of gone) if (entry instanceof TFile) this.emit('delete', entry)
    this.emit('delete', folder)
  }

  /** Whether a folder is there. */
  hasFolder(path: string): boolean {
    return this.entries.get(path) instanceof TFolder
  }

  // --- test side -------------------------------------------------------------

  /** What the note says - empty while Android's fault hides it, as Obsidian would show it. */
  text(path: string): string | undefined {
    const text = this.contents.get(path)
    return text !== undefined && this.stale.has(path) ? '' : text
  }

  /** Whether a file reads as empty because of Android's fault. */
  isStale(path: string): boolean {
    return this.stale.has(path)
  }

  /** Android's fault ends by itself: the file reads whole again, without an event. */
  heal(path: string): void {
    if (!this.stale.delete(path)) return
    const entry = this.entries.get(path)
    const size = this.binaries.get(path)?.length ?? this.contents.get(path)?.length
    if (entry instanceof TFile && size !== undefined) entry.stat = { ...entry.stat, size }
  }

  file(path: string): TFile {
    const entry = this.entries.get(path)
    if (!(entry instanceof TFile)) throw new Error(`no file at ${path}`)
    return entry
  }

  paths(): string[] {
    return this.getMarkdownFiles()
      .map((file) => file.path)
      .sort()
  }

  /** The user saving a change, as Obsidian reports it. */
  async userWrite(path: string, text: string): Promise<void> {
    await this.modify(this.file(path), text)
  }

  /** Another app replacing the file with a new one while Obsidian was not running: new stat, no event - and Android's fault on it. */
  offlineReplace(path: string, content: string | Uint8Array): void {
    this.offlineDelete(path)
    const file = typeof content === 'string' ? this.put(path, content) : this.putBinary(path, content)
    this.goStale(file)
  }

  /** A note made by the user - by Obsidian, which Android's fault does not spare either: `stale` says it hits. */
  async userCreate(path: string, text: string, stale = false): Promise<TFile> {
    this.ensureParents(path)
    return this.make(path, text, undefined, stale)
  }

  /** A change made while Obsidian was closed: new stat, no event. */
  offlineWrite(path: string, text: string): void {
    const entry = this.entries.get(path)
    if (entry instanceof TFile) this.setText(entry, text)
    else this.put(path, text)
  }

  bytes(path: string): Uint8Array | undefined {
    const data = this.binaries.get(path)
    return data && this.stale.has(path) ? new Uint8Array(0) : data
  }

  /** Every file that is not a note, sorted. */
  attachmentPaths(): string[] {
    return this.getFiles()
      .filter((file) => file.extension !== 'md')
      .map((file) => file.path)
      .sort()
  }

  async userCreateBinary(path: string, data: Uint8Array, stale = false): Promise<TFile> {
    this.ensureParents(path)
    return this.makeBinary(path, data.slice().buffer, undefined, stale)
  }

  async userWriteBinary(path: string, data: Uint8Array): Promise<void> {
    await this.modifyBinary(this.file(path), data.slice().buffer)
  }

  offlineWriteBinary(path: string, data: Uint8Array): void {
    const entry = this.entries.get(path)
    if (entry instanceof TFile) this.setBytes(entry, data)
    else this.putBinary(path, data)
  }

  /** A new mtime and nothing else - no event, the content unchanged. */
  touch(path: string): void {
    const entry = this.entries.get(path)
    const data = this.binaries.get(path)
    if (entry instanceof TFile && data) this.setBytes(entry, data)
  }

  offlineDelete(path: string): void {
    this.entries.delete(path)
    this.contents.delete(path)
    this.binaries.delete(path)
    this.stale.delete(path)
  }
}

/**
 * Obsidian's link index, as far as attachments need it: the embeds and links
 * in a note, and which file a link resolves to - the whole path, the end of
 * it, or the name.
 */
export class FakeMetadataCache {
  constructor(private readonly vault: FakeVault) {}

  getFileCache(file: TFile): { embeds: Array<{ link: string }>; links: Array<{ link: string }> } | null {
    const text = this.vault.text(file.path)
    if (text === undefined) return null
    const embeds: Array<{ link: string }> = []
    const links: Array<{ link: string }> = []
    for (const match of text.matchAll(/(!?)\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) {
      const target = { link: match[2] as string }
      if (match[1]) embeds.push(target)
      else links.push(target)
    }
    return { embeds, links }
  }

  getFirstLinkpathDest(link: string, _source: string): TFile | null {
    const files = this.vault.getFiles()
    return (
      files.find((file) => file.path === link || file.path === `${link}.md`) ??
      files.find(
        (file) => file.path.endsWith(`/${link}`) || file.path.endsWith(`/${link}.md`) || file.name === link || file.basename === link
      ) ??
      null
    )
  }
}

export class FakeFileManager {
  constructor(private readonly vault: FakeVault) {}

  /** Like Obsidian with "Automatically update internal links" on. */
  async renameFile(file: TFile, newPath: string): Promise<void> {
    const oldBase = file.basename
    await this.vault.rename(file, newPath)
    if (file.basename === oldBase) return
    for (const note of this.vault.getMarkdownFiles()) {
      if (note === file) continue
      const text = this.vault.text(note.path) ?? ''
      const updated = text.split(`[[${oldBase}]]`).join(`[[${file.basename}]]`)
      if (updated !== text) await this.vault.modify(note, updated)
    }
  }

  async trashFile(file: TFile): Promise<void> {
    await this.vault.trash(file)
  }
}

/** A device's IndexedDB, kept across restarts of that device and nobody else's. */
export class MemoryLocalStores {
  private readonly saved = new Map<string, Uint8Array>()
  private readonly meta = new Map<string, Map<string, string>>()
  /** The device's own history of changes, which outlives restarts like IndexedDB. */
  readonly history = memoryHistory()
  /** How often each database was opened. */
  readonly opened = new Map<string, number>()

  /** Whether a database of this name holds anything. */
  has(name: string): boolean {
    return this.saved.has(name)
  }

  readonly open: OpenLocalStore = (name: string, doc: Y.Doc): LocalStore => {
    this.opened.set(name, (this.opened.get(name) ?? 0) + 1)
    const stored = this.saved.get(name)
    if (stored) Y.applyUpdate(doc, stored, 'local-store')
    const save = (): void => {
      this.saved.set(name, Y.encodeStateAsUpdate(doc))
    }
    doc.on('update', save)
    let values = this.meta.get(name)
    if (!values) {
      values = new Map()
      this.meta.set(name, values)
    }
    const kept = values
    return {
      whenSynced: Promise.resolve(),
      destroy: () => {
        save()
        doc.off('update', save)
      },
      clear: async () => {
        doc.off('update', save)
        this.saved.delete(name)
        this.meta.delete(name)
      },
      get: async (key) => kept.get(key) ?? null,
      set: async (key, value) => {
        kept.set(key, value)
      },
      del: async (key) => {
        kept.delete(key)
      }
    }
  }

  /** Every database of a vault of the server deleted, its history too - as `deleteLocalStores` does with IndexedDB (0.9.29). */
  async clearVault(vaultId: string): Promise<number> {
    const names = Array.from(new Set([...this.saved.keys(), ...this.meta.keys()])).filter((name) => name.startsWith(`mycel/${vaultId}/`))
    for (const name of names) {
      this.saved.delete(name)
      this.meta.delete(name)
    }
    await this.history.prune(Number.POSITIVE_INFINITY)
    return names.length
  }

  /** What a database keeps beside its document - the cursor, the outbox's pieces - by key. */
  keys(name: string): string[] {
    return Array.from(this.meta.get(name)?.keys() ?? [])
  }
}

// Which note an editor shows. Obsidian's `editorInfoField` plays this part.
export const showNote = StateEffect.define<NoteRef | null>()
export const noteField = StateField.define<NoteRef | null>({
  create: () => null,
  update: (value, transaction) => {
    for (const effect of transaction.effects) if (effect.is(showNote)) return effect.value
    return value
  }
})
export const noteOf = (state: EditorState): NoteRef | null => state.field(noteField, false) ?? null

/**
 * A Markdown leaf. Saves its buffer periodically while it is being edited,
 * like Obsidian's `requestSave`, taking the text first and writing it a moment
 * later - so the file on disk lags whatever was typed during the write. It
 * replaces its whole buffer when another writer changes the file, like
 * Obsidian reloading a file that changed on disk.
 */
export class FakeMarkdownView {
  readonly view: EditorView
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private saving = false
  private readonly ref: { name: string; listener: Listener }

  constructor(
    private readonly vault: FakeVault,
    public file: TFile,
    private readonly extension: Extension,
    parent: HTMLElement,
    private readonly saveEveryMs = 120,
    private readonly writeLatencyMs = 25
  ) {
    this.view = new EditorView({
      state: this.createState(vault.text(file.path) ?? ''),
      parent,
      dispatchTransactions: (transactions, view) => {
        view.update(transactions)
        if (transactions.some((transaction) => transaction.docChanged)) this.requestSave()
      }
    })
    this.ref = vault.on('modify', (changed) => this.onModify(changed as TFile))
  }

  private createState(text: string): EditorState {
    const file = this.file
    return EditorState.create({ doc: text, extensions: [noteField.init(() => file), history(), this.extension] })
  }

  text(): string {
    return this.view.state.doc.toString()
  }

  type(text: string, at = this.view.state.doc.length): void {
    this.view.dispatch({
      changes: { from: at, insert: text },
      selection: { anchor: at + text.length },
      userEvent: 'input.type'
    })
  }

  /** Obsidian saving whatever the buffer held some time ago. */
  async saveStale(text: string): Promise<void> {
    this.saving = true
    try {
      await this.vault.modify(this.file, text)
    } finally {
      this.saving = false
    }
  }

  /** Opening another note in this leaf: Obsidian builds a fresh state for it. */
  showFile(file: TFile): void {
    this.flush()
    this.file = file
    this.view.setState(this.createState(this.vault.text(file.path) ?? ''))
  }

  /**
   * Opening another note the slow way: the view already reports the new file
   * while the buffer still holds the old one, until the read finishes and the
   * content arrives - in a fresh state, as Obsidian loads a file, or swapped
   * into the existing one.
   */
  async showFileSlowly(file: TFile, readMs: number, rebuild = true): Promise<void> {
    this.flush()
    this.file = file
    this.view.dispatch({ effects: showNote.of(file) })
    await new Promise((resolve) => setTimeout(resolve, readMs))
    const text = this.vault.text(file.path) ?? ''
    if (rebuild) this.view.setState(this.createState(text))
    else this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: text } })
  }

  private requestSave(): void {
    // Not a debounce: continuous typing still gets saved every so often.
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      void this.save()
    }, this.saveEveryMs)
  }

  private async save(): Promise<void> {
    const file = this.file
    if (this.vault.getAbstractFileByPath(file.path) !== file) return
    const text = this.text()
    if (this.vault.text(file.path) === text) return
    this.saving = true
    try {
      await new Promise((resolve) => setTimeout(resolve, this.writeLatencyMs))
      if (this.vault.getAbstractFileByPath(file.path) === file) await this.vault.modify(file, text)
    } finally {
      this.saving = false
    }
  }

  flush(): void {
    if (!this.saveTimer) return
    clearTimeout(this.saveTimer)
    this.saveTimer = null
    void this.save()
  }

  private onModify(changed: TFile): void {
    if (changed !== this.file || this.saving) return
    const disk = this.vault.text(changed.path) ?? ''
    if (disk === this.text()) return
    // Wholesale, and without a user event - as Obsidian does it.
    this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: disk } })
  }

  close(): void {
    this.flush()
    this.vault.offref(this.ref)
    this.view.destroy()
  }
}
