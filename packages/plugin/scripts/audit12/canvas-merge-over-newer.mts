// Audit 12: a canvas merged on one device names a version it never saw as the one it replaced.
//
// `AttachmentStore.mergeCanvasInto` checks that the index still names the version it merged, then writes the merge into
// the file - which takes a while: Obsidian writes the disk, the gate looks at the file's size -, and only then writes the
// index entry (`setMerged`), which takes whatever the index names by then for what it replaced. A version the other
// device sent while the file was written is so marked as known and replaced by a merge that never had it: every device
// takes the merge over it, the card drawn meanwhile is gone everywhere, and a version current for a moment is not in the
// version history either (`minVersionAgeMs`).
//
// First the moment made certain - the other device's next save arrives while the merge is written -, then two devices
// drawing on with nothing arranged but a disk that takes some milliseconds to write and a server some way off.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit12/canvas-merge-over-newer.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { canvasCard, canvasCards, canvasFile, canvasSays, check, delay, Device, eventually, failures, holdPushes, slowed, useServer, type CanvasCard } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit12-canvas-merge-'))
const server = await startServer(
  loadConfig({
    HOST: '127.0.0.1',
    PORT: '0',
    MYCEL_DATA_DIR: root,
    MYCEL_REGISTRATION: 'open',
    MYCEL_JWT_SECRET: 'audit12-canvas-merge-secret-of-32-chars'
  }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

type Modify = Device['vault']['modifyBinary']
const base = [canvasCard('n0', 'Ideas', 0), canvasCard('n1', 'Plans', 300)]
const says = (device: Device, path: string): string => canvasSays(device.vault.bytes(path))
const ids = (device: Device, path: string): string[] => canvasCards(device.vault.bytes(path)).map((card) => card.id)
const canvases = (device: Device): string[] => device.vault.attachmentPaths().filter((path) => path.endsWith('.canvas'))
/** What Obsidian saves for the person: past the slow writes below, which stand for the plugin's own. */
const plainWrite = new Map<Device, Modify>()
const save = (device: Device, path: string, cards: CanvasCard[]): Promise<void> =>
  (plainWrite.get(device) as Modify)(device.vault.file(path), canvasFile(cards).buffer, { mtime: Date.now() })

/** Everything the version history offers of a canvas on a device, and every canvas beside it: is the card anywhere? */
async function anywhere(device: Device, path: string, card: string): Promise<boolean> {
  if (canvases(device).some((other) => ids(device, other).includes(card))) return true
  for (const version of device.attachments?.versionsOf(device.vault.file(path)) ?? []) {
    const data = await device.attachments?.contentOf(version.hash).catch(() => undefined)
    if (canvasCards(data).some(({ id }) => id === card)) return true
  }
  return false
}

const run = Date.now().toString(36)
const A = new Device(`canvas${run}`, true, {})
const B = new Device(`canvas${run}`, false, {})
for (const device of [A, B]) plainWrite.set(device, device.vault.modifyBinary.bind(device.vault))
try {
  check(await A.boot(), 'the first device starts')
  check(await B.boot(), 'the second device starts')

  // --- the moment made certain ---------------------------------------------------------------------------------------
  const path = 'Plan.canvas'
  await A.vault.userCreateBinary(path, canvasFile(base))
  check(await eventually(() => says(B, path) === canvasSays(canvasFile(base))), 'the canvas is on both devices')
  await delay(300)

  // Whichever device merges: while it writes the merge into its file, the other one's next save arrives.
  let arranged = ''
  for (const [merging, other, name] of [[A, B, 'B'], [B, A, 'A']] as const) {
    merging.vault.modifyBinary = (async (file, data, options) => {
      const cards = canvasCards(new Uint8Array(data))
      const merge = cards.some(({ id }) => id === 'a1') && cards.some(({ id }) => id === 'b1')
      if (!merge || file.path !== path || arranged) return (plainWrite.get(merging) as Modify)(file, data, options)
      arranged = name
      const fileId = merging.attachmentIndex?.idForPath(path) as string
      const was = merging.attachmentIndex?.entry(fileId)?.hash
      await (plainWrite.get(merging) as Modify)(file, data, options)
      await save(other, path, [...canvasCards(other.vault.bytes(path)), canvasCard('late', 'drawn meanwhile', 1500)])
      await eventually(() => merging.attachmentIndex?.entry(fileId)?.hash !== was, 3_000)
    }) as Modify
  }
  const releases = [holdPushes(A, 'idx:'), holdPushes(B, 'idx:')]
  await save(A, path, [...base, canvasCard('a1', 'A adds', 900)])
  await save(B, path, [...base, canvasCard('b1', 'B adds', 1200)])
  await delay(700)
  for (const release of releases) release()
  check(await eventually(() => arranged !== ''), 'one device merges, and the other draws one more card while the merge is written')
  await eventually(() => says(A, path) === says(B, path) && ids(A, path).length >= 5, 4_000)
  await delay(1_000)
  console.log(`      A: ${says(A, path)}\n      B: ${says(B, path)}\n      canvases: ${canvases(A).join(', ')}`)
  check(
    ids(A, path).includes('late') && ids(B, path).includes('late'),
    'EXPECTED SAFE: the card drawn while the other device wrote its merge is on both devices',
    { drawnOn: arranged, a: ids(A, path), b: ids(B, path) }
  )
  check((await anywhere(A, path, 'late')) || (await anywhere(B, path, 'late')), 'EXPECTED SAFE: or at least in a second file or in the version history')
  for (const device of [A, B]) device.vault.modifyBinary = plainWrite.get(device) as Modify

  // --- nothing arranged: two devices drawing, a disk that takes a while -----------------------------------------------
  // Everything seven times faster than on a device, as `test:canvas`'s chaos: Obsidian saves every two seconds, a canvas
  // is sent 0.2 s later. The write of a file takes 5 ms here - some 35 ms on a device.
  const writeMs = Number(process.env.WRITE_MS ?? 5)
  const rounds = Number(process.env.ROUNDS ?? 6)
  for (const device of [A, B]) {
    device.settle = { settleMs: 100, canvasSettleMs: 30 }
    device.setDownloadLimit(null)
    device.vault.modifyBinary = (async (file, data, options) => {
      await (plainWrite.get(device) as Modify)(file, data, options)
      await delay(writeMs)
    }) as Modify
    const ws = (device.socket as unknown as { ws: { send(data: Uint8Array): void } }).ws
    const send = ws.send.bind(ws)
    ws.send = (data: Uint8Array) => void setTimeout(() => send(data), 10)
    slowed(device.api, 'putBlobChunk', 10)
    slowed(device.api, 'blobChunk', 10)
  }
  let gone = 0
  let drawn = 0
  for (let round = 1; round <= rounds; round += 1) {
    const at = `Together ${round}.canvas`
    await A.vault.userCreateBinary(at, canvasFile(base))
    await eventually(() => says(B, at) === canvasSays(canvasFile(base)))
    await delay(300)
    const added: string[] = []
    // Each device adds a card to what its file holds, every 0.3 s or so; nobody ever deletes one.
    await Promise.all(
      [A, B].map(async (device, who) => {
        for (let n = 1; n <= 25; n += 1) {
          const id = `${who === 0 ? 'a' : 'b'}${n}`
          added.push(id)
          await save(device, at, [...canvasCards(device.vault.bytes(at)), canvasCard(id, id, n)])
          await delay(230 + ((n * 37 + who * 53) % 90))
        }
      })
    )
    let last = ''
    await eventually(async () => {
      const now = says(A, at)
      const quiet = now === says(B, at) && now === last
      last = now
      await delay(600)
      return quiet
    }, 15_000)
    const missing: string[] = []
    for (const id of added) {
      const everywhere = [A, B].some((device) => canvases(device).some((other) => other.startsWith(`Together ${round}`) && ids(device, other).includes(id)))
      if (!everywhere) missing.push(id)
    }
    drawn += added.length
    gone += missing.length
    console.log(`      round ${round}: ${added.length} cards drawn, gone: ${missing.join(', ') || 'none'}`)
  }
  check(gone === 0, `EXPECTED SAFE: of ${drawn} cards drawn by two devices at once, none is gone`, { gone })
} catch (error) {
  check(false, 'the script ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of [A, B]) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
