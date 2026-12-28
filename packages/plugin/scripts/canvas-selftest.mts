// A canvas two devices draw on (1.1.12, docs/PHASE4.md "A canvas merged"): sent sooner than other files, and ending as
// one canvas with everything both did, however their saves meet - both away, both at the same moment, a view saving what
// it held over the other's version, both drawing on for a while. The server runs in this process, on a port and in a
// directory of its own.
//
// Every case has an account and two devices of its own, and they run at the same time; named, only those run:
//
//   npm run test:canvas [-- race held]
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { canvasCard, canvasCards, canvasFile, canvasSays, check, delay, Device, eventually, finish, holdPushes, slowed, useServer, type CanvasCard } from './harness.mjs'

const { loadConfig } = await import('../../server/src/config.js')
const { startServer } = await import('../../server/src/server.js')
const { ApiError } = await import('../src/account/api.js')

const root = mkdtempSync(join(tmpdir(), 'oc-canvas-selftest-'))
const server = await startServer(
  loadConfig({
    HOST: '127.0.0.1',
    PORT: '0',
    MYCEL_DATA_DIR: root,
    MYCEL_REGISTRATION: 'open',
    MYCEL_JWT_SECRET: 'canvas-selftest-secret-of-32-characters'
  }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const devices: Device[] = []
const base = [canvasCard('n0', 'Ideas', 0), canvasCard('n1', 'Plans', 300)]

/** The user's change saved at a time of its own, as Obsidian reports it. */
async function save(device: Device, path: string, cards: CanvasCard[], mtime = Date.now()): Promise<void> {
  await device.vault.modifyBinary(device.vault.file(path), canvasFile(cards).buffer, { mtime })
}

/** The same, while the device is off. */
function saveAway(device: Device, path: string, cards: CanvasCard[], mtime: number): void {
  device.vault.offlineWriteBinary(path, canvasFile(cards))
  const file = device.vault.file(path)
  file.stat = { ...file.stat, mtime }
}

const says = (device: Device, path: string): string => canvasSays(device.vault.bytes(path))
const files = (device: Device, path: string): string[] => device.vault.attachmentPaths().filter((other) => other.startsWith(path.replace(/\.canvas$/, '')))

/** Two devices of one account, and what the cases ask of them. */
class Pair {
  constructor(
    readonly A: Device,
    readonly B: Device
  ) {}

  state(path: string): Record<string, unknown> {
    const { A, B } = this
    return { a: says(A, path), b: says(B, path), filesA: files(A, path), filesB: files(B, path) }
  }

  /** Both devices hold the canvas saying `expected`, and nobody a second file. */
  async bothSay(path: string, expected: string, what: string, timeout = 10_000): Promise<void> {
    const agreed = (): boolean => [this.A, this.B].every((device) => says(device, path) === expected && files(device, path).length === 1)
    check(await eventually(agreed, timeout), what, this.state(path))
  }

  async fresh(path: string, cards = base): Promise<void> {
    await this.A.vault.userCreateBinary(path, canvasFile(cards))
    check(await eventually(() => says(this.B, path) === canvasSays(canvasFile(cards))), `${path}: on both devices`, this.state(path))
    await delay(300)
  }
}

const cases: Record<string, (pair: Pair) => Promise<void>> = {}

// --- the same card moved on both while both were away: the later move, whoever comes back first -----------------
cases.away = async (pair) => {
  const { A, B } = pair
  for (const [path, first] of [['Away 1.canvas', 'earlier'], ['Away 2.canvas', 'later']] as const) {
    await pair.fresh(path)
    await A.shutdown()
    await B.shutdown()
    const now = Date.now()
    // B moved it an hour ago, A half an hour ago: A's is the later one.
    saveAway(B, path, [canvasCard('n0', 'Ideas', 111), base[1] as CanvasCard], now - 60 * 60_000)
    saveAway(A, path, [canvasCard('n0', 'Ideas', 222), base[1] as CanvasCard], now - 30 * 60_000)
    const [one, two] = first === 'earlier' ? [B, A] : [A, B]
    check(await one.boot(), `${path}: the device with the ${first} move comes back first`)
    await delay(800)
    check(await two.boot(), 'then the other')
    await pair.bothSay(path, 'n0:Ideas@222 | n1:Plans@300', `${path}: the later move holds on both, not the one sent last`)
  }
}

// --- renamed since: a rename is no change of what is on the canvas ----------------------------------------------
cases.renamed = async (pair) => {
  const { A, B } = pair
  await pair.fresh('Named.canvas')
  await B.shutdown()
  const now = Date.now()
  saveAway(B, 'Named.canvas', [canvasCard('n0', 'Ideas', 111), base[1] as CanvasCard], now - 10 * 60_000)
  await save(A, 'Named.canvas', [canvasCard('n0', 'Ideas', 222), base[1] as CanvasCard], now - 20 * 60_000)
  await delay(500)
  await A.vault.rename(A.vault.file('Named.canvas'), 'Renamed.canvas')
  await delay(500)
  check(await B.boot(), 'the other device comes back to a canvas moved and renamed')
  await pair.bothSay('Renamed.canvas', 'n0:Ideas@111 | n1:Plans@300', 'its own later move holds')
}

// --- both save at the same moment: of two entries written at once one is simply gone ------------------------------
cases.race = async (pair) => {
  const { A, B } = pair
  const path = 'Race.canvas'
  await pair.fresh(path)
  const releases = [holdPushes(A, 'idx:'), holdPushes(B, 'idx:')]
  await save(A, path, [...base, canvasCard('a1', 'A adds', 900)])
  await save(B, path, [...base, canvasCard('b1', 'B adds', 1200)])
  await delay(700)
  for (const release of releases) release()
  await pair.bothSay(path, 'a1:A adds@900 | b1:B adds@1200 | n0:Ideas@0 | n1:Plans@300', 'two saves at the same moment end as one canvas with both cards')
}

// --- and one of them restarted before it heard of the other's: what its version was made from is kept on the disk ----
cases.restart = async (pair) => {
  const { A, B } = pair
  const path = 'Race and restart.canvas'
  await pair.fresh(path)
  const releases = [holdPushes(A, 'idx:'), holdPushes(B, 'idx:')]
  await save(A, path, [...base, canvasCard('a1', 'A adds', 900)])
  await save(B, path, [...base, canvasCard('b1', 'B adds', 1200)])
  await delay(700)
  await A.shutdown()
  await B.shutdown()
  for (const release of releases) release()
  check(await B.boot(), 'one of two that saved at the same moment starts again')
  await delay(500)
  check(await A.boot(), 'then the other')
  await pair.bothSay(path, 'a1:A adds@900 | b1:B adds@1200 | n0:Ideas@0 | n1:Plans@300', 'one canvas with both cards all the same')
}

// --- the same, each having saved twice: the first version must not be taken for what both had ---------------------
cases.twice = async (pair) => {
  const { A, B } = pair
  const path = 'Race twice.canvas'
  await pair.fresh(path)
  const releases = [holdPushes(A, 'idx:'), holdPushes(B, 'idx:')]
  const a1 = [...base, canvasCard('a1', 'A adds', 900)]
  const b1 = [...base, canvasCard('b1', 'B adds', 1200)]
  await save(A, path, a1)
  await save(B, path, b1)
  await delay(500)
  await save(A, path, [...a1, canvasCard('a2', 'and more', 901)])
  await save(B, path, [...b1, canvasCard('b2', 'and more', 1201)])
  await delay(500)
  for (const release of releases) release()
  await pair.bothSay(
    path,
    'a1:A adds@900 | a2:and more@901 | b1:B adds@1200 | b2:and more@1201 | n0:Ideas@0 | n1:Plans@300',
    'two saves each at the same moment: every card of both'
  )
}

// --- a view saves what it held right over the other device's version ---------------------------------------------------
cases.held = async (pair) => {
  const { A, B } = pair
  const path = 'Held.canvas'
  await pair.fresh(path)
  B.openFiles.add(path)
  let saves = 1
  const view = B.vault.on('modify', (file) => {
    if ((file as { path: string }).path !== path || saves === 0) return
    saves -= 1
    setTimeout(() => void save(B, path, [...base, canvasCard('b1', 'held by the view', 1200)]), 250)
  })
  await save(A, path, [...base, canvasCard('a1', 'A adds', 900)])
  await pair.bothSay(path, 'a1:A adds@900 | b1:held by the view@1200 | n0:Ideas@0 | n1:Plans@300', "a view saving over the other device's version: one canvas with both")
  B.vault.offref(view)

  // The same, and a third version comes in before that save is weighed.
  await delay(500)
  const cards = canvasCards(B.vault.bytes(path))
  let once = true
  const again = B.vault.on('modify', (file) => {
    if ((file as { path: string }).path !== path || !once) return
    once = false
    void save(A, path, [...cards, canvasCard('a2', 'A twice', 901), canvasCard('a3', 'A thrice', 902)])
    setTimeout(() => void save(B, path, [...cards, canvasCard('b2', 'held again', 1201)]), 250)
  })
  await save(A, path, [...cards, canvasCard('a2', 'A twice', 901)])
  await pair.bothSay(
    path,
    'a1:A adds@900 | a2:A twice@901 | a3:A thrice@902 | b1:held by the view@1200 | b2:held again@1201 | n0:Ideas@0 | n1:Plans@300',
    'and with a newer version of the other device on top: nothing of either is lost'
  )
  B.vault.offref(again)
  B.openFiles.delete(path)
}

// --- the same with no network, and Obsidian closed before that save could be sent ------------------------------------------
cases.offline = async (pair) => {
  const { A, B } = pair
  const path = 'Held offline.canvas'
  await pair.fresh(path)
  B.openFiles.add(path)
  let once = true
  const api = B.api as unknown as Record<string, unknown>
  const calls = ['putBlobChunk', 'blobInfo', 'haveBlobs'] as const
  const view = B.vault.on('modify', (file) => {
    if ((file as { path: string }).path !== path || !once) return
    once = false
    // No server from here on: what the view saves over A's version cannot be sent.
    for (const call of calls) api[call] = () => Promise.reject(new ApiError(0, 'no network'))
    setTimeout(() => void save(B, path, [...base, canvasCard('b1', 'held by the view', 1200)]), 250)
  })
  await save(A, path, [...base, canvasCard('a1', 'A adds', 900)])
  check(await eventually(() => says(B, path).includes('b1')), "the view saved over the other device's version, with no network")
  await delay(800)
  B.vault.offref(view)
  B.openFiles.delete(path)
  await B.shutdown()
  for (const call of calls) delete api[call]
  check(await B.boot(), 'the device starts again, with a network')
  await pair.bothSay(path, 'a1:A adds@900 | b1:held by the view@1200 | n0:Ideas@0 | n1:Plans@300', 'one canvas with both all the same')
}

// --- a view that puts back what it held every time: no merge without end -------------------------------------------------
cases.stubborn = async (pair) => {
  const { A, B } = pair
  const path = 'Stubborn.canvas'
  await pair.fresh(path)
  B.openFiles.add(path)
  let saves = 0
  const view = B.vault.on('modify', (file) => {
    if ((file as { path: string }).path !== path || says(B, path) === canvasSays(canvasFile(base))) return
    saves += 1
    setTimeout(() => void save(B, path, base), 150)
  })
  await save(A, path, [...base, canvasCard('a1', 'A adds', 900)])
  await delay(4_000)
  const settled = saves
  await delay(1_500)
  check(saves === settled && settled <= 3, 'a view that saves the same again and again ends it', { settled, saves })
  check(
    [A, B].every((device) => files(device, path).some((file) => says(device, file).includes('a1:A adds@900'))),
    "and the other device's version is not lost",
    pair.state(path)
  )
  B.vault.offref(view)
  B.openFiles.delete(path)
}

/** An open canvas: what is on screen, saved a moment after a change, read anew when the file changes under it. */
class View {
  shown: CanvasCard[]
  private timer: ReturnType<typeof setTimeout> | null = null
  private saving = false
  private readonly ref: ReturnType<Device['vault']['on']>

  constructor(
    private readonly device: Device,
    private readonly path: string,
    private readonly saveMs: number
  ) {
    device.openFiles.add(path)
    this.shown = canvasCards(device.vault.bytes(path))
    this.ref = device.vault.on('modify', (file) => {
      // Changed on screen and not saved yet: the view keeps what it shows, and saves that over the file.
      if ((file as { path: string }).path === path && !this.saving && this.timer === null) this.shown = canvasCards(device.vault.bytes(path))
    })
  }

  change(cards: CanvasCard[]): void {
    this.shown = cards
    this.timer ??= setTimeout(() => {
      this.timer = null
      this.saving = true
      void save(this.device, this.path, this.shown).finally(() => (this.saving = false))
    }, this.saveMs)
  }

  get idle(): boolean {
    return this.timer === null
  }

  close(): void {
    this.device.vault.offref(this.ref)
    this.device.openFiles.delete(this.path)
  }
}

// --- both draw on for a while, as two people at one canvas do ------------------------------------------------------------
cases.together = async (pair) => {
  const { A, B } = pair
  const path = 'Together.canvas'
  await pair.fresh(path)
  const [a, b] = [new View(A, path, 120), new View(B, path, 170)]
  const rounds = 40
  for (let n = 1; n <= rounds; n += 1) {
    a.change([...a.shown, canvasCard(`a${n}`, `a ${n}`, n)])
    await delay(35)
    if (n % 2 === 0) b.change([...b.shown, canvasCard(`b${n}`, `b ${n}`, n)])
    await delay(60)
  }
  check(await eventually(() => a.idle && b.idle), 'both stop drawing')
  const expected = canvasSays(
    canvasFile([
      ...base,
      ...Array.from({ length: rounds }, (_, i) => canvasCard(`a${i + 1}`, `a ${i + 1}`, i + 1)),
      ...Array.from({ length: rounds / 2 }, (_, i) => canvasCard(`b${(i + 1) * 2}`, `b ${(i + 1) * 2}`, (i + 1) * 2))
    ])
  )
  await pair.bothSay(path, expected, 'two devices drawing at once: every card of both, on both, and no second file', 20_000)
  a.close()
  b.close()
}

// --- anything goes: cards added, moved, written in and deleted on both, each its own way -----------------------------------
/** The same numbers for the same seed, so that a failing run can be run again: `MYCEL_CANVAS_SEED`. */
function dice(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296
    return state / 4_294_967_296
  }
}

/** A network with a way to go: on one computer two saves hardly ever meet. */
function farAway(device: Device, ms: number): void {
  const ws = (device.socket as unknown as { ws: { send(data: Uint8Array): void } }).ws
  const send = ws.send.bind(ws)
  ws.send = (data: Uint8Array) => void setTimeout(() => send(data), ms)
  slowed(device.api, 'putBlobChunk', ms)
  slowed(device.api, 'blobChunk', ms)
}

async function chaos(pair: Pair, seed: number): Promise<void> {
  const { A, B } = pair
  const path = `Chaos ${seed}.canvas`
  await pair.fresh(path)
  const random = dice(seed)
  const deleted = new Set<string>()
  const added = new Set(base.map((card) => card.id))
  const views = [new View(A, path, 200 + Math.floor(random() * 150)), new View(B, path, 200 + Math.floor(random() * 150))] as const
  for (let n = 1; n <= 80; n += 1) {
    const who = random() < 0.5 ? 0 : 1
    const view = views[who]
    const cards = view.shown
    const at = Math.floor(random() * cards.length)
    const kind = random()
    if (kind < 0.45 || cards.length < 3) {
      added.add(`${who}-${n}`)
      view.change([...cards, canvasCard(`${who}-${n}`, `card ${n}`, n)])
    } else if (kind < 0.65) view.change(cards.map((card, i) => (i === at ? { ...card, x: n * 1_000 + who } : card)))
    else if (kind < 0.9) view.change(cards.map((card, i) => (i === at ? { ...card, text: `${card.text} +${who}.${n}` } : card)))
    else {
      deleted.add(cards[at]?.id ?? '')
      view.change(cards.filter((_, i) => i !== at))
    }
    await delay(20 + random() * 160)
  }
  await eventually(() => views.every((view) => view.idle))
  const still = async (): Promise<boolean> => {
    if (says(A, path) !== says(B, path)) return false
    const now = says(A, path)
    await delay(700)
    return now === says(A, path) && now === says(B, path)
  }
  check(await eventually(still, 20_000), `chaos ${seed}: both devices end with the same canvas, and it stays so`, pair.state(path))
  const left = new Set(canvasCards(A.vault.bytes(path)).map((card) => card.id))
  const lost = [...added].filter((id) => !left.has(id) && !deleted.has(id))
  check(lost.length === 0, `chaos ${seed}: no card is gone that nobody deleted`, lost)
  check(files(A, path).length === 1 && files(B, path).length === 1, `chaos ${seed}: and nobody has a second file`, pair.state(path))
  // The same line in two places of a card can be two people's (`withoutRepeats`); right below itself, or more often than
  // the two of them wrote it, it is the merging that repeats itself.
  const repeats = canvasCards(A.vault.bytes(path)).filter((card) => {
    const lines = card.text.split('\n')
    return lines.some((line, i) => line === lines[i - 1] || lines.filter((other) => other === line).length > 2)
  })
  check(repeats.length === 0, `chaos ${seed}: and no card repeats its lines`, repeats.map((card) => card.text))
  for (const view of views) view.close()
}
const seed = Number(process.env.MYCEL_CANVAS_SEED ?? 590)
// Three canvases of one vault at the same time.
cases.chaos = async (pair) => {
  // Obsidian saves every two seconds, a canvas is sent 0.2 s later, the server is some 50 ms away: all of it seven times faster.
  for (const device of [pair.A, pair.B]) {
    device.settle = { settleMs: 100, canvasSettleMs: 30 }
    device.setDownloadLimit(null)
  }
  farAway(pair.A, 5 + (seed % 5) * 10)
  farAway(pair.B, 5 + (seed % 3) * 15)
  await Promise.all([seed, seed + 1, seed + 2].map((one) => chaos(pair, one)))
}

// --- sooner than other files, with the times Obsidian's devices have (`main.ts`) -------------------------------------------
cases.sooner = async (pair) => {
  const { A, B } = pair
  const path = 'Soon.canvas'
  await pair.fresh(path)
  A.settle = { settleMs: 2_000, canvasSettleMs: 200 }
  A.setDownloadLimit(null)
  const took: number[] = []
  for (let n = 1; n <= 3; n += 1) {
    const cards = [...base, canvasCard('a1', `version ${n}`, 900)]
    const start = Date.now()
    await save(A, path, cards)
    await eventually(() => says(B, path) === canvasSays(canvasFile(cards)))
    took.push(Date.now() - start)
  }
  check(Math.min(...took) < 1_000, 'a canvas saved is on the other device within a second', took)
}

async function run(name: string): Promise<void> {
  const account = `${name}${Date.now().toString(36)}`
  const pair = new Pair(new Device(account, true, {}), new Device(account, false, {}))
  devices.push(pair.A, pair.B)
  check(await pair.A.boot(), `${name}: the first device starts`)
  check(await pair.B.boot(), `${name}: the second device starts`)
  await cases[name]?.(pair)
}

try {
  const named = process.argv.slice(2).filter((name) => name in cases)
  const chosen = named.length > 0 ? named : Object.keys(cases)
  // The one that measures a time runs alone, after the others - which are ten: more sign-ups at once from one address
  // the server refuses.
  for (const together of [chosen.filter((name) => name !== 'sooner'), chosen.filter((name) => name === 'sooner')]) {
    const ends = await Promise.allSettled(together.map(run))
    for (const [i, end] of ends.entries()) {
      if (end.status === 'rejected') check(false, `${together[i]}: ran to the end`, end.reason instanceof Error ? end.reason.stack : String(end.reason))
    }
  }
} catch (error) {
  check(false, 'the self-test ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
