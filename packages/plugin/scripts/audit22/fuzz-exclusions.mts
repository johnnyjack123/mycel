// Question 1 by chance: two devices of one account and an excluded folder `X`, a few names used over and over. Notes and pictures are
// made, written in, deleted, renamed, put into `X`, moved about in it and taken out again, on either device, with a network or not,
// restarted in between - and each device makes things of its own in `X`, at the very names the other archives to.
//
// By design no two notes are ever moved to one place at the same moment (`archived-on-two-devices.mts` is about that): each device
// moves to names of its own. What must hold in the end:
//   - no text of one note is in another's file, anywhere;
//   - outside of `X` both devices have the same;
//   - what was made in `X` and never taken out is on no other device, and on its own unless deleted there;
//   - a note never deleted outside is somewhere, on both devices when it lies outside;
//   - no line written is gone, unless its file was deleted by the one who wrote it.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit22/fuzz-exclusions.mts [seed] [steps] [rounds]
import { delay, Device, eventually, exclude, files, offline, slowed, useQuiet } from './scene.js'

const first = Number(process.argv[2] ?? 1)
const steps = Number(process.argv[3] ?? 40)
const rounds = Number(process.argv[4] ?? 1)

function random(seed: number): () => number {
  let state = (seed * 2654435761) >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// MYCEL_FUZZ_FILES=1: the same with files, which know no lines: both versions are kept, as two files.
const asFiles = process.env.MYCEL_FUZZ_FILES === '1'
const named = (path: string): string => (asFiles ? path.replace(/\.md$/, '.txt') : path)
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const textOf = (device: Device, path: string): string | undefined =>
  asFiles ? (files(device).includes(path) ? new TextDecoder().decode(device.vault.bytes(path)) : undefined) : device.vault.text(path)
const make = (device: Device, path: string, text: string): Promise<unknown> =>
  asFiles ? device.vault.userCreateBinary(path, bytes(text)) : device.vault.userCreate(path, text)
const write = (device: Device, path: string, text: string): Promise<unknown> =>
  asFiles ? device.vault.userWriteBinary(path, bytes(text)) : device.vault.userWrite(path, text)

const run = Date.now().toString(36)
const inX = (path: string): boolean => path.startsWith('X/')

async function one(seed: number): Promise<string[]> {
  const next = random(seed)
  const pick = <T,>(from: T[]): T => from[Math.floor(next() * from.length)] as T
  const said: string[] = []
  const faults: string[] = []
  const say = (text: string): void => void said.push(text)
  const A = new Device(`x${seed}${run}`, true, {})
  const B = new Device(`x${seed}${run}`, false)
  const devices = [A, B]
  const label = (device: Device): string => (device === A ? 'A' : 'B')
  for (const device of devices) {
    device.vault.androidFaults(null)
    device.excludeGlobs = ['X/**']
  }
  if (next() < 0.5) for (const device of devices) device.maxLoaded = 2
  const slow = next() < 0.5
  const outside = new Map<Device, string[]>([[A, ['a1.md', 'a2.md', 'da/a3.md'].map(named)], [B, ['b1.md', 'b2.md', 'db/b3.md'].map(named)]])
  const archive = new Map<Device, string[]>([[A, ['X/a1.md', 'X/a2.md', 'X/d/a3.md'].map(named)], [B, ['X/b1.md', 'X/b2.md', 'X/d/b3.md'].map(named)]])
  const everyX = [...archive.get(A)!, ...archive.get(B)!]
  const back = new Map<Device, () => void>()
  const up = new Map<Device, boolean>([[A, true], [B, true]])
  const written: Array<{ id: string; line: string; by: Device; inX: boolean }> = []
  const madeIn = new Map<string, { by: Device; private: boolean }>()
  /** Deleted outside of `X`, by anyone; and in it, by whom. */
  const deletedOut = new Set<string>()
  const deletedIn = new Set<string>()
  /** Which device had which note, at any step: it has it still, unless it was deleted outside, or by that device in `X`. */
  const had = new Set<string>()
  const look = (): void => {
    for (const device of devices) {
      if (!up.get(device)) continue
      for (const path of files(device)) {
        const id = idOf(textOf(device, path))
        if (id) had.add(`${label(device)}${id}`)
      }
    }
  }
  let made = 0
  let lines = 0
  const idOf = (text: string | undefined): string | null => /^#(\d+)/m.exec(text ?? '')?.[1] ?? null
  try {
    for (const device of devices) {
      await device.boot()
      exclude(device, 'X/**')
      if (slow) slowed(device.store, 'applyRemoteIndexChanges', 400)
    }
    await delay(500)
    for (let step = 0; step < steps; step += 1) {
      look()
      const device = pick(devices)
      const what = next()
      if (!up.get(device)) {
        if (what < 0.5) continue
        say(`${step} ${label(device)} starts`)
        await device.boot()
        if (slow) slowed(device.store, 'applyRemoteIndexChanges', 400)
        up.set(device, true)
        continue
      }
      const all = files(device)
      const free = (from: string[]): string[] => from.filter((path) => !all.includes(path))
      const text = (path: string): string => textOf(device, path) ?? ''
      const rename = async (path: string, to: string): Promise<void> => {
        const id = idOf(text(path))
        say(`${step} ${label(device)} ${path} #${id} -> ${to}`)
        await device.vault.createFolder(to.slice(0, to.lastIndexOf('/'))).catch(() => undefined)
        await device.vault.rename(device.vault.file(path), to).then(
          () => {
            if (id && !inX(to)) madeIn.get(id)!.private = false
          },
          () => undefined
        )
      }
      if (what < 0.16) {
        const from = free(outside.get(device)!)
        if (from.length === 0) continue
        const path = pick(from)
        made += 1
        madeIn.set(String(made), { by: device, private: false })
        say(`${step} ${label(device)} makes ${path} #${made}`)
        await make(device, path, `#${made}\n`)
      } else if (what < 0.26) {
        // Of its own in the archive, at whatever name - the other device's too.
        const from = free(everyX)
        if (from.length === 0) continue
        const path = pick(from)
        made += 1
        madeIn.set(String(made), { by: device, private: true })
        say(`${step} ${label(device)} makes ${path} #${made}`)
        await make(device, path, `#${made}\n`)
      } else if (what < 0.38) {
        const from = all.filter((path) => !inX(path))
        const to = free(archive.get(device)!)
        if (from.length > 0 && to.length > 0) await rename(pick(from), pick(to))
      } else if (what < 0.48) {
        const from = all.filter(inX)
        const to = free(outside.get(device)!)
        if (from.length > 0 && to.length > 0) await rename(pick(from), pick(to))
      } else if (what < 0.54) {
        const from = all.filter(inX)
        const to = free(archive.get(device)!)
        if (from.length > 0 && to.length > 0) await rename(pick(from), pick(to))
      } else if (what < 0.62) {
        const from = all.filter(inX)
        if (from.length === 0) continue
        const path = pick(from)
        const id = idOf(text(path))
        say(`${step} ${label(device)} deletes ${path} #${id}`)
        if (id) deletedIn.add(`${label(device)}${id}`)
        await device.vault.trash(device.vault.file(path))
      } else if (what < 0.66) {
        const from = all.filter((path) => outside.get(device)!.includes(path))
        if (from.length === 0) continue
        const path = pick(from)
        const id = idOf(text(path))
        say(`${step} ${label(device)} deletes ${path} #${id}`)
        if (id) deletedOut.add(id)
        await device.vault.trash(device.vault.file(path))
      } else if (what < 0.82) {
        if (all.length === 0) continue
        const path = pick(all)
        const id = idOf(text(path))
        if (!id) continue
        lines += 1
        const line = `${id}.${lines}`
        written.push({ id, line, by: device, inX: inX(path) })
        say(`${step} ${label(device)} writes ${line} in ${path}`)
        await write(device, path, `${text(path)}${line}\n`)
      } else if (what < 0.89) {
        const online = back.get(device)
        if (online) {
          say(`${step} ${label(device)} online`)
          online()
          back.delete(device)
        } else {
          say(`${step} ${label(device)} offline`)
          back.set(device, offline(device))
        }
      } else if (what < 0.94) {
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
    const out = (device: Device): string => files(device).filter((path) => !inX(path)).map((path) => `${path}=${textOf(device, path)}`).join('|')
    await eventually(() => out(A) === out(B), 12_000)
    await delay(2_500)
    if (out(A) !== out(B)) faults.push(`outside the two differ\n   A ${JSON.stringify(out(A))}\n   B ${JSON.stringify(out(B))}`)
    const everything = devices.flatMap((device) => files(device).map((path) => ({ device, path, text: textOf(device, path) ?? '' })))
    for (const { device, path, text } of everything) {
      const all = new Set([...text.matchAll(/^#?(\d+)(?:\.\d+)?$/gm)].map((match) => match[1] as string))
      if (all.size !== 1) faults.push(`${label(device)}: ${path} holds ${all.size} notes: ${JSON.stringify(text)}`)
      const id = [...all][0]
      const from = id === undefined ? undefined : madeIn.get(id)
      if (from?.private && from.by !== device) faults.push(`${label(device)}: ${path} has #${id}, which ${label(from.by)} made in X and never took out`)
    }
    for (const [id, { by, private: own }] of madeIn) {
      const places = everything.filter(({ text }) => idOf(text) === id)
      if (own) {
        if (!deletedIn.has(`${label(by)}${id}`) && !places.some(({ device }) => device === by)) faults.push(`#${id}, made in X on ${label(by)}, is gone there`)
        continue
      }
      if (deletedOut.has(id)) continue
      for (const device of devices) {
        if (!had.has(`${label(device)}${id}`) || deletedIn.has(`${label(device)}${id}`)) continue
        if (!places.some((each) => each.device === device)) faults.push(`#${id} is gone from ${label(device)}, which had it and never deleted it`)
      }
    }
    for (const { id, line, by, inX: there } of written) {
      if (deletedOut.has(id) || deletedIn.has(`${label(by)}${id}`)) continue
      if (!everything.some(({ text }) => text.split('\n').includes(line))) faults.push(`${line}, written by ${label(by)} ${there ? 'in X' : 'outside'}, is gone`)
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

const quiet = useQuiet()
process.on('unhandledRejection', () => undefined)
let bad = 0
for (let seed = first; seed < first + rounds; seed += 1) if ((await one(seed)).length > 0) bad += 1
console.log(`${bad} of ${rounds} with faults`)
await quiet()
process.exitCode = bad > 0 ? 1 : 0
