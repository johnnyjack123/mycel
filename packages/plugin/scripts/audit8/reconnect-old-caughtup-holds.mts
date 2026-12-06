// Audit 8, finding: a connection given up (0.9.41's `lose`) while the room's messages from it are still being applied,
// and the next one opened at once (`networkBack`, the system saying it is online again), takes the old connection's
// `caughtUp` for its own. `subscribe` replaces `registration.verify` with the place the room stands on now ("pending":
// the frame there must come back as this device saw it), but the per-room chain still holds the frames and the
// `caughtUp` the old connection delivered before it was given up. That `caughtUp` runs before anything of the new
// connection, finds the new verify still pending, and handles it as "the frame the cursor ends at is gone or different":
// the room is read again from zero and **held**, and the device asks whether the server lost data (`diverged` ->
// `Recovery`). Nothing of the room is sent until the person answered. Nobody lied, nothing was lost on the server.
//
// Before 0.9.41 the same race needed the chain to outlast a reconnect's backoff (1 s at least): a network gone quietly
// left the socket open for minutes, and the chain had long drained when it closed. Now a connection is given up within
// seconds, and back online it connects at once - a phone moving from Wi-Fi to the mobile network during a first sync,
// a laptop's cable pulled and put back while a long backlog is applied.
//
// Run with real parts: two devices of one account (`Session`, `KeyRing`, `VaultSocket`), an in-process server, the
// window events Obsidian's window fires. One device wrote a backlog of frames into a note; the other subscribes, and
// while its chain applies the backlog the system says offline, then online. The only thing changed: each frame's
// signature check waits a few milliseconds first, a phone's pace - on this machine Node applies 700 frames before the
// test can look. A key fetched over REST for a shared note's new epoch, hanging on the network that just went, holds the
// chain the same way, for longer.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit8/reconnect-old-caughtup-holds.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Y from 'yjs'
import { check, delay, eventually, failures } from '../harness.mjs'

const { CONTENT_FIELD, docRoom } = await import('@mycel/shared')
const { ConnectApi } = await import('../../src/account/api.js')
const { fetchHttp } = await import('../fetch-http.mjs')
const { Session } = await import('../../src/account/Session.js')
const { KeyRing } = await import('../../src/account/KeyRing.js')
const { hashWasmArgon2id } = await import('../../src/account/argon2.js')
const { VaultSocket, memoryCursor } = await import('../../src/sync/VaultSocket.js')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit8-old-caughtup-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit8-old-caughtup-secret-of-32-chars-x' }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
const serverUrl = `ws://127.0.0.1:${server.port}`
const win = (globalThis as unknown as { window: Window & typeof globalThis }).window

type Diverged = { room: string; at: number }
async function device(username: string, create: boolean, diverged: Diverged[]) {
  let token: string | null = null
  const secrets = new Map<string, string>()
  const api = new ConnectApi(() => serverUrl, fetchHttp, () => token)
  const session = new Session(
    api,
    { load: (key) => secrets.get(key) ?? null, save: (key, value) => void (value === null ? secrets.delete(key) : secrets.set(key, value)) },
    hashWasmArgon2id,
    async (next) => {
      token = next
    },
    () => serverUrl
  )
  const unlocked = create ? (await session.register(username, 'a long enough password')).unlocked : await session.login(username, 'a long enough password')
  const vault = await session.openVault(unlocked, 'Race test')
  const keys = new KeyRing(vault, unlocked, api, { load: () => null, save: () => undefined })
  const socket = new VaultSocket(serverUrl, vault.vaultId, () => token ?? '', {
    diverged: (room) => diverged.push({ room, at: Date.now() })
  })
  return { api, keys, socket }
}

const FRAMES = 700
const sockets: Array<{ destroy(): void }> = []
try {
  const run = Date.now().toString(36)
  const ignored: Diverged[] = []
  const desk = await device(`race-${run}`, true, ignored)
  sockets.push(desk.socket)
  desk.socket.connect()
  const docId = await desk.keys.docId('Backlog.md', 0)
  const room = docRoom(docId)
  const written = new Y.Doc()
  const deskCursor = memoryCursor()
  await desk.socket.register(room, written, { crypto: desk.keys.ownDocCrypto(docId), cursor: deskCursor })
  check(await eventually(() => desk.socket.connected, 10_000), 'the desk is connected')
  // A backlog: one frame per change, each acknowledged before the next.
  const text = written.getText(CONTENT_FIELD)
  for (let index = 0; index < FRAMES; index += 1) {
    text.insert(text.length, `line ${index}\n`)
    const started = Date.now()
    while ((deskCursor.sending !== null || deskCursor.hasOutbox) && Date.now() - started < 10_000) await delay(1)
  }
  const head = (await desk.api.log(room)).headSeq
  console.log(`      the desk wrote ${head} frames into the note`)
  check(head >= FRAMES * 0.9, 'a backlog of frames is on the server')
  desk.socket.destroy()

  // Control: the laptop reads the backlog without anything happening to its network.
  {
    const diverged: Diverged[] = []
    const calm = await device(`race-${run}`, false, diverged)
    sockets.push(calm.socket)
    const doc = new Y.Doc()
    const cursor = memoryCursor()
    calm.socket.connect()
    const crypto = calm.keys.ownDocCrypto(docId)
    const check0 = crypto.check.bind(crypto)
    crypto.check = async (...args: Parameters<typeof check0>) => {
      await delay(3)
      return check0(...args)
    }
    const started = Date.now()
    void calm.socket.register(room, doc, { crypto, cursor })
    await eventually(() => cursor.lastSeq >= head, 60_000)
    console.log(`      control: the backlog applied in ${Date.now() - started} ms, held ${cursor.held}, asked ${diverged.length}`)
    check(cursor.lastSeq >= head && !cursor.held && diverged.length === 0, 'control: read calmly, the note is caught up, not held, nobody asked')
    calm.socket.destroy()
  }

  // The laptop again, this time the system says offline, then online, while the backlog is being applied.
  const diverged: Diverged[] = []
  const laptop = await device(`race-${run}`, false, diverged)
  sockets.push(laptop.socket)
  const doc = new Y.Doc()
  const cursor = memoryCursor()
  laptop.socket.connect()
  // A phone's pace: every frame's signature checked in a few milliseconds rather than a fraction of one. Nothing else
  // of the crypto changes.
  const crypto = laptop.keys.ownDocCrypto(docId)
  const check0 = crypto.check.bind(crypto)
  crypto.check = async (...args: Parameters<typeof check0>) => {
    await delay(3)
    return check0(...args)
  }
  void laptop.socket.register(room, doc, { crypto, cursor })
  check(await eventually(() => cursor.lastSeq >= 20, 30_000), 'the laptop is applying the backlog')
  const at = cursor.lastSeq
  // Obsidian's window: a cable pulled and put back, Wi-Fi handing over to the mobile network.
  win.dispatchEvent(new win.Event('offline'))
  win.dispatchEvent(new win.Event('online'))
  console.log(`      offline and online again at #${at} of ${head}`)
  await eventually(() => diverged.length > 0 || (cursor.lastSeq >= head && laptop.socket.connected && !cursor.held), 60_000)
  await delay(1_500)
  console.log(`      the note: at #${cursor.lastSeq}, held ${cursor.held}; the device asked whether the server lost data: ${diverged.length} time(s)`)
  check(
    !cursor.held && diverged.length === 0,
    'EXPECTED SAFE: a reconnect while the last connection\'s messages are still applied neither holds the note nor asks whether the server lost data (FAILS = finding reproduced)'
  )
  check(doc.getText(CONTENT_FIELD).toString() === written.getText(CONTENT_FIELD).toString(), 'the note holds the whole backlog either way (nothing of the text is lost)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const socket of sockets) {
    try {
      socket.destroy()
    } catch {
      // gone already
    }
  }
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
