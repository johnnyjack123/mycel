import { join } from '@mycel/shared/builtins'
import { BLOB_CHUNK_BYTES, BLOB_CHUNK_OVERHEAD, isServerBackupRoom } from '@mycel/shared'
import { entriesOf, exists, lookAt, namesIn, readIfThere } from '@mycel/shared/files'

// What can be told of a sync server's data without a key to any of it (`docs/SERVERBACKUP.md`, "Checks"): every room's
// log is whole frames numbered without a gap, its metadata reads and names only snapshots that are there, every file's
// content is as long as its record says, and the server's own files read. Whether a frame says what its author wrote
// only a device can tell, by its key and signature.

/** A room's log frame: seq, time, epoch and length before the content; the server's `log.ts` writes it so. */
const HEADER_BYTES = 8 + 8 + 4 + 4
const MAX_FRAME_BYTES = 64 * 1024 * 1024
const CHUNK_CIPHER = BLOB_CHUNK_BYTES + BLOB_CHUNK_OVERHEAD

export interface StateFinding {
  level: 'error' | 'warn'
  path: string
  what: string
}

export interface StateChecked {
  rooms: number
  files: number
  findings: StateFinding[]
}

function parsed(raw: Buffer): unknown {
  try {
    return JSON.parse(raw.toString('utf8')) as unknown
  } catch {
    return undefined
  }
}

/** A room's log, frame by frame as the server reads it; what follows the last whole frame told apart. */
function readLog(raw: Buffer): { first: number | null; last: number | null; problem: StateFinding['level'] | null; what: string } {
  let offset = 0
  let first: number | null = null
  let last: number | null = null
  while (offset + HEADER_BYTES <= raw.length) {
    const seq = Number(raw.readBigUInt64BE(offset))
    const length = raw.readUInt32BE(offset + 20)
    const end = offset + HEADER_BYTES + length
    if (length > MAX_FRAME_BYTES || seq < 1 || !Number.isSafeInteger(seq) || (last !== null && seq !== last + 1)) {
      return { first, last, problem: 'error', what: `the log breaks at byte ${offset}: ${raw.length - offset} byte(s) after it are no frame that follows, and the server would drop them` }
    }
    // A frame a crash cut short ends the file: the server cuts it off when it opens the room, and it was never answered.
    if (end > raw.length) return { first, last, problem: 'warn', what: `its last ${raw.length - offset} byte(s) are a frame cut short, which the server drops when it opens the room` }
    first ??= seq
    last = seq
    offset = end
  }
  if (offset < raw.length) return { first, last, problem: 'warn', what: `its last ${raw.length - offset} byte(s) are a frame cut short, which the server drops when it opens the room` }
  return { first, last, problem: null, what: '' }
}

/** One room's folder, `dir` below the state's root. */
async function checkRoom(root: string, dir: string, findings: StateFinding[]): Promise<void> {
  const at = join(root, ...dir.split('/'))
  const metaRaw = await readIfThere(join(at, 'meta.json'))
  const meta = metaRaw ? (parsed(metaRaw) as { room?: unknown; compactedUpTo?: unknown; snapshots?: unknown; oldestFrameTs?: unknown } | undefined) : undefined
  if (!meta || typeof meta !== 'object' || typeof meta.room !== 'string' || typeof meta.compactedUpTo !== 'number' || !Array.isArray(meta.snapshots)) {
    findings.push({ level: 'error', path: `${dir}/meta.json`, what: metaRaw ? 'does not read as a room' : 'is missing' })
    return
  }
  const names = new Set(await namesIn(at))
  for (const snapshot of meta.snapshots as Array<{ uptoSeq?: unknown }>) {
    if (typeof snapshot?.uptoSeq !== 'number' || !names.has(`snap-${snapshot.uptoSeq}.bin`)) {
      findings.push({ level: 'error', path: `${dir}/snap-${String(snapshot?.uptoSeq)}.bin`, what: 'is named by the room and missing' })
    }
  }
  const raw = await readIfThere(join(at, 'log.bin'))
  // The server names the time of its oldest frame while it keeps one: a room that names one has a log, with frames in
  // it. Emptied or gone, there was nothing in it to find damaged (audit 12, L3).
  const keepsFrames = typeof meta.oldestFrameTs === 'number'
  if (!raw) {
    if (keepsFrames) findings.push({ level: 'error', path: `${dir}/log.bin`, what: 'is missing, though the room keeps frames in it' })
    return
  }
  const log = readLog(raw)
  if (log.first === null && !log.problem && keepsFrames) {
    findings.push({ level: 'error', path: `${dir}/log.bin`, what: 'holds no frame, though the room keeps some in it' })
  }
  if (log.problem) findings.push({ level: log.problem, path: `${dir}/log.bin`, what: log.what })
  const covered = Math.max(meta.compactedUpTo, ...(meta.snapshots as Array<{ uptoSeq?: number }>).map((snapshot) => snapshot.uptoSeq ?? 0))
  // Frames folded into a snapshot may stay in the log; what is not folded must follow on without a gap.
  if (log.first !== null && log.first > covered + 1) {
    findings.push({ level: 'error', path: `${dir}/log.bin`, what: `begins at frame ${log.first}, while the room holds everything up to ${covered} only` })
  }
}

/** A blob's content against its record: as long as it says, in as many chunks. */
async function checkBlob(root: string, path: string, findings: StateFinding[]): Promise<void> {
  const record = await readIfThere(join(root, ...`${path}.json`.split('/')))
  const meta = record ? (parsed(record) as { size?: unknown; count?: unknown } | undefined) : undefined
  if (!record) {
    findings.push({ level: 'warn', path, what: 'has no record beside it: an upload the server had not finished' })
    return
  }
  if (!meta || typeof meta.size !== 'number' || typeof meta.count !== 'number') {
    findings.push({ level: 'error', path: `${path}.json`, what: 'does not read as a file record' })
    return
  }
  const size = (await lookAt(join(root, ...path.split('/'))))?.size
  const lastChunk = meta.size - (meta.count - 1) * CHUNK_CIPHER
  if (size !== meta.size || meta.count < 1 || lastChunk < BLOB_CHUNK_OVERHEAD || lastChunk > CHUNK_CIPHER) {
    findings.push({ level: 'error', path, what: `is ${String(size)} bytes, its record says ${meta.size} in ${meta.count} chunk(s)` })
  }
}

async function walk(root: string, folder: string, found: string[]): Promise<void> {
  for (const entry of await entriesOf(join(root, ...folder.split('/').filter(Boolean)))) {
    const path = folder ? `${folder}/${entry.name}` : entry.name
    if (entry.kind === 'dir') await walk(root, path, found)
    else found.push(path)
  }
}

/**
 * Checks a server's data as it lies in `root`: everything, or only the rooms and files named (a run's, fetched just
 * now) - the server's own files always.
 */
export async function checkServerState(root: string, only?: { rooms: Iterable<string>; files: Iterable<string> }): Promise<StateChecked> {
  const findings: StateFinding[] = []
  let paths: string[]
  let rooms: string[]
  if (only) {
    rooms = Array.from(only.rooms)
    paths = Array.from(only.files)
  } else {
    const all: string[] = []
    await walk(root, '', all)
    const roomDirs = new Set<string>()
    for (const path of all) {
      const dir = path.slice(0, path.lastIndexOf('/'))
      if (isServerBackupRoom(dir)) roomDirs.add(dir)
    }
    rooms = Array.from(roomDirs)
    paths = all.filter((path) => !roomDirs.has(path.slice(0, path.lastIndexOf('/'))))
  }
  for (const dir of rooms) await checkRoom(root, dir, findings)

  let files = 0
  for (const path of paths) {
    files += 1
    if (/\/blobs\/[0-9a-f]{32}$/.test(path)) await checkBlob(root, path, findings)
    else if (/\/blobs\/[0-9a-f]{32}\.json$/.test(path)) {
      if (!(await exists(join(root, ...path.slice(0, -5).split('/'))))) findings.push({ level: 'warn', path, what: 'names content that is not there: a file the server was clearing away' })
    } else if (path.endsWith('.json')) {
      const raw = await readIfThere(join(root, ...path.split('/')))
      if (raw && parsed(raw) === undefined) findings.push({ level: 'error', path, what: 'does not read as JSON' })
    }
  }
  for (const own of ['accounts.json', 'server.json']) {
    const raw = await readIfThere(join(root, own))
    if (!raw || typeof parsed(raw) !== 'object') findings.push({ level: 'error', path: own, what: raw ? 'does not read' : 'is missing' })
  }
  return { rooms: rooms.length, files, findings }
}
