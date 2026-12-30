// Two devices of one account, a few names used over and over, whatever comes: notes made, written in, deleted, renamed, another
// one put in a deleted one's place, with a network or not, restarted in between. Every name has one device that moves, makes and
// deletes under it - the other only writes -, so no two notes ever meet at a place by design: no text of one note may turn up
// in another, and nothing written may be missing from a note that is left.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/fuzz/vault.mts [seed] [steps] [rounds]
import { delay, Device, end, eventually, files, offline, slowed, useQuiet } from '../audit19/scene.js'

const first = Number(process.argv[2] ?? 1)
const steps = Number(process.argv[3] ?? 40)
const rounds = Number(process.argv[4] ?? 1)

function random(seed: number): () => number {
  let state = seed * 2654435761 >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const run = Date.now().toString(36)

async function one(seed: number): Promise<string[]> {
  const next = random(seed)
  const pick = <T,>(from: T[]): T => from[Math.floor(next() * from.length)] as T
  const said: string[] = []
  const faults: string[] = []
  const say = (text: string): void => {
    said.push(text)
    if (process.env.MYCEL_FUZZ_LOG) console.log(text)
  }
  const A = new Device(`f${seed}${run}`, true, {})
  const B = new Device(`f${seed}${run}`, false)
  const devices = [A, B]
  const label = (device: Device): string => (device === A ? 'A' : 'B')
  for (const device of devices) device.vault.androidFaults(null)
  if (next() < 0.5) for (const device of devices) device.maxLoaded = 2
  // The plugin waits 500 ms before it carries the index out, the harness 100.
  const slow = next() < 0.5
  const names = new Map<Device, string[]>([[A, ['a1', 'a2', 'a3', 'da/a4']], [B, ['b1', 'b2', 'b3', 'db/b4']]])
  const back = new Map<Device, () => void>()
  const up = new Map<Device, boolean>([[A, true], [B, true]])
  /** Every line ever written, by the note it went into: `<note>.<n>`. */
  const written = new Map<string, string[]>()
  const deleted = new Set<string>()
  let made = 0
  let lines = 0
  const noteIn = (text: string | undefined): string | null => /^#(\d+)/m.exec(text ?? '')?.[1] ?? null
  try {
    for (const device of devices) {
      await device.boot()
      if (slow) slowed(device.store, 'applyRemoteIndexChanges', 400)
    }
    await delay(500)
    for (let step = 0; step < steps; step += 1) {
      const device = pick(devices)
      const what = next()
      const own = names.get(device)!.map((name) => `${name}.md`)
      const here = files(device).filter((path) => own.includes(path))
      const free = own.filter((path) => !files(device).includes(path))
      if (!up.get(device)) {
        if (what < 0.5) continue
        say(`${step} ${label(device)} starts`)
        await device.boot()
        if (slow) slowed(device.store, 'applyRemoteIndexChanges', 400)
        up.set(device, true)
        continue
      }
      if (what < 0.2 && free.length > 0) {
        const path = pick(free)
        made += 1
        say(`${step} ${label(device)} makes ${path} #${made}`)
        written.set(String(made), [])
        await device.vault.userCreate(path, `#${made}\n`)
      } else if (what < 0.36 && here.length > 0) {
        const path = pick(here)
        const id = noteIn(device.vault.text(path))
        say(`${step} ${label(device)} deletes ${path} #${id}`)
        if (id) deleted.add(id)
        await device.vault.trash(device.vault.file(path))
      } else if (what < 0.56 && here.length > 0 && free.length > 0) {
        const path = pick(here)
        const to = pick(free)
        say(`${step} ${label(device)} renames ${path} #${noteIn(device.vault.text(path))} to ${to}`)
        await device.vault.rename(device.vault.file(path), to).catch(() => undefined)
      } else if (what < 0.78) {
        const all = files(device)
        if (all.length === 0) continue
        const path = pick(all)
        const id = noteIn(device.vault.text(path))
        if (!id) continue
        lines += 1
        const line = `${id}.${lines}`
        written.get(id)?.push(line)
        say(`${step} ${label(device)} writes ${line} in ${path}`)
        await device.vault.userWrite(path, `${device.vault.text(path)}${line}\n`)
      } else if (what < 0.86) {
        const online = back.get(device)
        if (online) {
          say(`${step} ${label(device)} online`)
          online()
          back.delete(device)
        } else {
          say(`${step} ${label(device)} offline`)
          back.set(device, offline(device))
        }
      } else if (what < 0.92) {
        say(`${step} ${label(device)} stops`)
        back.delete(device)
        await device.shutdown()
        up.set(device, false)
      } else {
        const wait = pick([100, 400, 1500])
        say(`${step} wait ${wait}`)
        await delay(wait)
      }
      await delay(pick([0, 0, 30, 150, 600]))
    }
    for (const device of devices) {
      back.get(device)?.()
      if (!up.get(device)) await device.boot()
    }
    const state = (device: Device): string => files(device).map((path) => `${path}=${device.vault.text(path)}`).join('|')
    await eventually(() => state(A) === state(B) && A.store!.whenAllSent !== undefined, 15_000)
    await delay(2_500)
    if (state(A) !== state(B)) faults.push(`the two differ\n   A ${JSON.stringify(state(A))}\n   B ${JSON.stringify(state(B))}`)
    for (const device of devices) {
      const seen = new Map<string, string>()
      for (const path of files(device)) {
        const text = device.vault.text(path) ?? ''
        const ids = new Set([...text.matchAll(/^#(\d+)/gm)].map((match) => match[1] as string))
        const from = new Set([...text.matchAll(/^(\d+)\.\d+$/gm)].map((match) => match[1] as string))
        const all = new Set([...ids, ...from])
        if (all.size !== 1) faults.push(`${label(device)}: ${path} holds ${all.size} notes: ${JSON.stringify(text)}`)
        const id = [...ids][0]
        if (!id) continue
        if (seen.has(id)) faults.push(`${label(device)}: #${id} twice: ${seen.get(id)}, ${path}`)
        seen.set(id, path)
        const lost = (written.get(id) ?? []).filter((line) => !text.split('\n').includes(line))
        if (lost.length > 0) faults.push(`${label(device)}: ${path} lost ${lost.join(', ')}`)
        const twice = text.split('\n').filter((line, at, all_) => line && all_.indexOf(line) !== at)
        if (twice.length > 0) faults.push(`${label(device)}: ${path} has ${twice.join(', ')} twice`)
      }
      for (let id = 1; id <= made; id += 1) if (!deleted.has(String(id)) && !seen.has(String(id))) faults.push(`${label(device)}: #${id} is gone`)
    }
  } catch (error) {
    faults.push(`broke off: ${error instanceof Error ? error.stack : String(error)}`)
  } finally {
    for (const device of devices) await device.shutdown().catch(() => undefined)
  }
  if (faults.length > 0) console.log(`seed ${seed}:\n  ${said.join('\n  ')}\n  FAULTS\n  ${faults.join('\n  ')}`)
  else console.log(`seed ${seed}: fine`)
  return faults
}

// MYCEL_FUZZ_LOG=1: what the plugin says, between the steps.
const quiet = process.env.MYCEL_FUZZ_LOG ? end : useQuiet()
// A file gone while it is read: the plugin's own events leave that to Obsidian's console.
process.on('unhandledRejection', () => undefined)
let bad = 0
for (let seed = first; seed < first + rounds; seed += 1) if ((await one(seed)).length > 0) bad += 1
console.log(`${bad} of ${rounds} with faults`)
await quiet()
process.exitCode = bad > 0 ? 1 : 0
