import { createHash } from 'node:crypto'
import { mkdir, open, readFile, readdir, rename, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout } from 'node:timers'
import {
  SERVER_BACKUP,
  isServerBackupFile,
  isServerBackupRoom,
  isServerBackupRoomFile,
  type ServerBackupFile,
  type ServerBackupInfo,
  type ServerBackupList,
  type ServerBackupReported,
  type ServerBackupRoom
} from '@mycel/shared'
import { AccessEnded, SyncError, httpBase } from './sync.js'

// The whole sync server's state, copied here (`docs/SERVERBACKUP.md`): its files as they lie there, only what changed
// fetched. Ciphertext, and who may do what - nothing here could be opened.

/** A state changing under every pass is given up after this many. */
const PASSES = 5
const AT_ONCE = 4
const RETRIES = [250, 1_000, 3_000]

/** The routes a server key opens, as the backup server asks them. */
export class ServerClient {
  private readonly base: string

  constructor(
    server: string,
    private readonly key: string
  ) {
    this.base = httpBase(server)
  }

  /** Sent again when the network failed under it, as every request of the backup server's. Null for a 404. */
  private async request(path: string, init: RequestInit = {}): Promise<Response | null> {
    for (let attempt = 0; ; attempt += 1) {
      let response: Response
      try {
        response = await fetch(`${this.base}${path}`, { ...init, headers: { ...init.headers, authorization: `Bearer ${this.key}` } })
      } catch (error) {
        if (!(error instanceof TypeError) || attempt >= RETRIES.length) throw error
        await new Promise((resolve) => setTimeout(resolve, RETRIES[attempt]))
        continue
      }
      if (response.ok) return response
      await response.body?.cancel()
      if (response.status === 401) throw new AccessEnded()
      if (response.status === 404) return null
      throw new SyncError(response.status, `the sync server answered ${response.status}`)
    }
  }

  private async json<T>(path: string): Promise<T> {
    const response = await this.request(path)
    if (!response) throw new SyncError(404, 'the sync server knows no backup of itself; it needs 1.1.2 or later')
    return (await response.json()) as T
  }

  info(): Promise<ServerBackupInfo> {
    return this.json(SERVER_BACKUP.info)
  }

  async rooms(): Promise<ServerBackupRoom[]> {
    return (await this.json<ServerBackupList>(`${SERVER_BACKUP.list}?part=rooms`)).rooms ?? []
  }

  async files(): Promise<ServerBackupFile[]> {
    return (await this.json<ServerBackupList>(`${SERVER_BACKUP.list}?part=files`)).files ?? []
  }

  /** A room's files, read there in one piece; null once it is gone. */
  async room(dir: string): Promise<{ tag: string; files: Array<{ name: string; data: Buffer }> } | null> {
    const response = await this.request(`${SERVER_BACKUP.room}?dir=${encodeURIComponent(dir)}`)
    if (!response) return null
    const body = Buffer.from(await response.arrayBuffer())
    const headEnd = body.length < 4 ? Infinity : 4 + body.readUInt32BE(0)
    if (headEnd > body.length) throw new Error(`${dir} came cut short`)
    const head = JSON.parse(body.subarray(4, headEnd).toString('utf8')) as { tag?: unknown; files?: Array<{ name?: unknown; size?: unknown }> }
    const files: Array<{ name: string; data: Buffer }> = []
    let at = headEnd
    for (const { name, size } of head.files ?? []) {
      // What it is told to write here is checked as what it asks for is there.
      if (typeof name !== 'string' || !isServerBackupRoomFile(name) || typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) throw new Error(`${dir} holds something that is no room's`)
      files.push({ name, data: body.subarray(at, at + size) })
      at += size
    }
    if (typeof head.tag !== 'string' || at !== body.length) throw new Error(`${dir} came cut short`)
    return { tag: head.tag, files }
  }

  /** One file into `target`, whole or not at all; null once it is gone. */
  async file(path: string, target: string): Promise<{ size: number; mtime: number } | null> {
    const response = await this.request(`${SERVER_BACKUP.file}?path=${encodeURIComponent(path)}`)
    if (!response) return null
    const expected = Number(response.headers.get('content-length'))
    let size = 0
    const handle = await open(target, 'w', 0o600)
    try {
      if (response.body) {
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          await handle.write(chunk)
          size += chunk.length
        }
      }
      await handle.sync()
    } finally {
      await handle.close()
    }
    if (size !== expected) throw new Error(`${path} came cut short`)
    return { size, mtime: Number(response.headers.get('x-mycel-mtime')) }
  }

  async report(report: ServerBackupReported): Promise<void> {
    await this.request(SERVER_BACKUP.report, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(report) })
  }
}

/** What lies in the copy: a room by the tag it was read with and its files' sizes, every other file by size and time. */
interface Index {
  rooms: Record<string, { tag: string; files: Record<string, number> }>
  files: Record<string, { size: number; mtime: number }>
}

export interface Mirrored {
  serverId: string
  /** Rooms that are a note's: an account always has its index and settings, so those say nothing of what is lost. */
  notes: number
  blobs: number
  bytes: number
  /** Fetched in this run. */
  fetched: number
  /** What was fetched, to be looked at: rooms by their folder, other files by their path. */
  changed: { rooms: string[]; files: string[] }
  /** Of everything the copy holds: the same digest, the same state. */
  digest: string
}

/** A few at once. The first that fails stops the others, and is thrown once none writes any more. */
async function inParallel<T>(items: readonly T[], task: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const failed: unknown[] = []
  const worker = async (): Promise<void> => {
    while (next < items.length && failed.length === 0) {
      const item = items[next]
      next += 1
      await task(item).catch((error: unknown) => failed.push(error))
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker))
  if (failed.length > 0) throw failed[0]
}

export class ServerMirror {
  private index: Index = { rooms: {}, files: {} }
  private temps = 0
  private readonly changedRooms = new Set<string>()
  private readonly changedFiles = new Set<string>()

  /** The copy: the folder restic backs up. */
  get root(): string {
    return join(this.dir, 'state')
  }

  /** `dir`: the server's folder here; the copy is its `state`. */
  constructor(
    private readonly dir: string,
    private readonly client: ServerClient
  ) {}

  private at(path: string): string {
    return join(this.dir, 'state', ...path.split('/'))
  }

  /** Every file of the copy with its size, by its path on the server. */
  listed(): Map<string, number> {
    const all = new Map<string, number>()
    for (const [dir, room] of Object.entries(this.index.rooms)) for (const [name, size] of Object.entries(room.files)) all.set(`${dir}/${name}`, size)
    for (const [path, { size }] of Object.entries(this.index.files)) all.set(path, size)
    return all
  }

  /**
   * Brings the copy level with the server. Rooms first and the accounts last: a file's content is on the server before
   * a room names it, and accounts that changed meanwhile mean another pass - the keys in them have to fit the rooms.
   */
  async pull(): Promise<Mirrored> {
    await mkdir(join(this.dir, 'state'), { recursive: true, mode: 0o700 })
    await this.load()
    let fetched = 0
    try {
      for (let pass = 1; ; pass += 1) {
        const before = await this.client.info()
        fetched += await this.pullRooms()
        fetched += await this.pullFiles()
        const after = await this.client.info()
        if (after.accounts === before.accounts && after.serverId === before.serverId) {
          const all = this.listed()
          await this.clearStrays('', new Set(all.keys()))
          const blobs = Object.keys(this.index.files).filter((path) => path.includes('/blobs/') && !path.endsWith('.json')).length
          const digest = createHash('sha256').update(JSON.stringify([Object.entries(this.index.rooms).sort(byKey), Object.entries(this.index.files).sort(byKey)])).digest('hex')
          const changed = { rooms: Array.from(this.changedRooms).filter((dir) => dir in this.index.rooms), files: Array.from(this.changedFiles).filter((path) => path in this.index.files) }
          return { serverId: after.serverId, notes: Object.keys(this.index.rooms).filter((dir) => dir.includes('/notes/')).length, blobs, bytes: Array.from(all.values()).reduce((sum, size) => sum + size, 0), fetched, changed, digest }
        }
        if (pass >= PASSES) throw new Error(`the server's accounts changed during each of ${PASSES} passes; it is tried again later`)
      }
    } finally {
      // Also after a failure: what did arrive need not travel again.
      await this.save()
    }
  }

  private async load(): Promise<void> {
    try {
      this.index = JSON.parse(await readFile(join(this.dir, 'index.json'), 'utf8')) as Index
    } catch {
      // None yet, or damaged: everything is fetched.
      this.index = { rooms: {}, files: {} }
    }
    // The copy as it is, not as it was written down: a file lost or cut short here would go into every backup so.
    const holds = async (path: string, size: number): Promise<boolean> => (await stat(this.at(path)).catch(() => null))?.size === size
    for (const [dir, room] of Object.entries(this.index.rooms)) {
      for (const [name, size] of Object.entries(room.files)) if (!(await holds(`${dir}/${name}`, size))) delete this.index.rooms[dir]
    }
    for (const [path, { size }] of Object.entries(this.index.files)) if (!(await holds(path, size))) delete this.index.files[path]
  }

  private async save(): Promise<void> {
    const file = join(this.dir, 'index.json')
    await writeFile(`${file}.tmp`, JSON.stringify(this.index), { mode: 0o600 })
    await rename(`${file}.tmp`, file)
  }

  private temp(): string {
    this.temps += 1
    return join(this.dir, `incoming-${this.temps}.tmp`)
  }

  private async pullRooms(): Promise<number> {
    const rooms = await this.client.rooms()
    for (const { dir } of rooms) if (!isServerBackupRoom(dir)) throw new Error('the sync server named a room that is none')
    const there = new Set(rooms.map((room) => room.dir))
    let fetched = 0
    await inParallel(
      rooms.filter((room) => this.index.rooms[room.dir]?.tag !== room.tag),
      async ({ dir }) => {
        const room = await this.client.room(dir)
        if (!room) {
          there.delete(dir)
          return
        }
        delete this.index.rooms[dir]
        await mkdir(this.at(dir), { recursive: true, mode: 0o700 })
        const files: Record<string, number> = {}
        for (const { name, data } of room.files) {
          const temp = this.temp()
          const handle = await open(temp, 'w', 0o600)
          try {
            await handle.writeFile(data)
            await handle.sync()
          } finally {
            await handle.close()
          }
          await rename(temp, this.at(`${dir}/${name}`))
          files[name] = data.length
        }
        this.index.rooms[dir] = { tag: room.tag, files }
        this.changedRooms.add(dir)
        fetched += 1
      }
    )
    for (const dir of Object.keys(this.index.rooms)) if (!there.has(dir)) delete this.index.rooms[dir]
    return fetched
  }

  private async pullFiles(): Promise<number> {
    const files = await this.client.files()
    for (const { path } of files) if (!isServerBackupFile(path)) throw new Error('the sync server named a file that is none of its state')
    const there = new Set(files.map((file) => file.path))
    let fetched = 0
    const pull = async ({ path }: ServerBackupFile): Promise<void> => {
      const temp = this.temp()
      const got = await this.client.file(path, temp)
      if (!got) {
        there.delete(path)
        return
      }
      await mkdir(dirname(this.at(path)), { recursive: true, mode: 0o700 })
      await rename(temp, this.at(path))
      this.index.files[path] = got
      this.changedFiles.add(path)
      fetched += 1
    }
    const changed = files.filter((file) => {
      const known = this.index.files[file.path]
      return !known || known.size !== file.size || known.mtime !== file.mtime
    })
    await inParallel(
      changed.filter((file) => file.path.includes('/')),
      pull
    )
    for (const file of changed.filter((file) => !file.path.includes('/'))) await pull(file)
    for (const path of Object.keys(this.index.files)) if (!there.has(path)) delete this.index.files[path]
    return fetched
  }

  /**
   * Takes out of the copy whatever the server does not have: what went there, and what a run cut off or a lost index
   * left here, which nothing would name. Whether the folder is empty now.
   */
  private async clearStrays(folder: string, listed: ReadonlySet<string>): Promise<boolean> {
    let left = 0
    for (const entry of await readdir(folder ? this.at(folder) : join(this.dir, 'state'), { withFileTypes: true })) {
      const path = folder ? `${folder}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (!(await this.clearStrays(path, listed))) left += 1
        else await rmdir(this.at(path)).catch(() => undefined)
      } else if (listed.has(path)) left += 1
      else await unlink(this.at(path))
    }
    return left === 0
  }
}

function byKey(a: readonly [string, unknown], b: readonly [string, unknown]): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0
}
