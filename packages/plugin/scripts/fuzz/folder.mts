// As `vault.mts`, in a shared folder: the owner's two devices and a writer. Every name has one device that makes, moves and deletes
// under it; the others write. The owner has private notes too, and deleted ones of the folder get their names back, and the other
// way round. No text of one note may turn up in another, nothing private may reach the writer, nothing written may be missing.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/fuzz/folder.mts [seed] [steps] [rounds]
import { delay, Device, end, eventually, files as every_, meet, offline, slowed, useQuiet } from '../audit19/scene.js'

/** Everything by the owner's names. */
const files = (device: Device): string[] => every_(device).map((path) => path.replace(/^Shared\/Team\//, 'Team/'))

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
  const A = new Device(`f${seed}${run}`, true, { 'Team/Hub.md': '#0\n' })
  const B = new Device(`f${seed}${run}`, false)
  const P = new Device(`p${seed}${run}`, true, {})
  const devices = [A, B, P]
  const label = (device: Device): string => (device === A ? 'A' : device === B ? 'B' : 'P')
  /** Where a note lies on a device. */
  const at = (device: Device, path: string): string => (device === P ? `Shared/${path}` : path)
  const text = (device: Device, path: string): string | undefined => device.vault.text(at(device, path))
  for (const device of devices) device.vault.androidFaults(null)
  if (next() < 0.5) for (const device of devices) device.maxLoaded = 2
  // The plugin waits 500 ms before it carries the index out, the harness 100.
  const slow = next() < 0.5
  const names = new Map<Device, string[]>([
    [A, ['Team/a1', 'Team/a2', 'Team/d/a3', 'a4', 'da/a5']],
    [B, ['Team/b1', 'Team/b2', 'Team/d/b3', 'b4']],
    [P, ['Team/p1', 'Team/p2', 'Team/d/p3']]
  ])
  const back = new Map<Device, () => void>()
  const up = new Map<Device, boolean>([[A, true], [B, true], [P, true]])
  /** Every line ever written, by the note it went into: `<note>.<n>`. */
  const written = new Map<string, string[]>([['0', []]])
  /** Notes made outside the shared folder: they stay the owner's. */
  const secret = new Set<string>()
  const deleted = new Set<string>()
  let made = 0
  let lines = 0
  const noteIn = (text: string | undefined): string | null => /^#(\d+)/m.exec(text ?? '')?.[1] ?? null
  try {
    for (const device of devices) {
      await device.boot()
      if (slow) slowed(device.store, 'applyRemoteIndexChanges', 400)
    }
    for (const device of devices) device.moveInAnswer = 'share'
    await meet(A, P)
    await A.folders!.share('Team', P.accountId, 'write', false)
    if (!(await eventually(() => files(P).length === 1 && files(B).length === 1 && B.index!.liveFolders().length === 1, 15_000))) throw new Error('not shared')
    await delay(2_500)
    for (let step = 0; step < steps; step += 1) {
      const device = pick(devices)
      const what = next()
      const own = names.get(device)!.map((name) => `${name}.md`)
      const here = files(device).filter((path) => own.includes(path))
      const free = own.filter((path) => !files(device).includes(path))
      const inTeam = (path: string): boolean => path.startsWith('Team/')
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
        if (!inTeam(path)) secret.add(String(made))
        await device.vault.userCreate(at(device, path), `#${made}\n`)
      } else if (what < 0.36 && here.length > 0) {
        const path = pick(here)
        const id = noteIn(text(device, path))
        say(`${step} ${label(device)} deletes ${path} #${id}`)
        if (id) deleted.add(id)
        await device.vault.trash(device.vault.file(at(device, path)))
      } else if (what < 0.56 && here.length > 0 && free.length > 0) {
        const path = pick(here)
        // Within the folder or outside it: into it and out of it is a question to the person.
        const near = free.filter((other) => inTeam(other) === inTeam(path))
        if (near.length === 0) continue
        const to = pick(near)
        device.vault['ensureParents'](at(device, to))
        say(`${step} ${label(device)} renames ${path} #${noteIn(text(device, path))} to ${to}`)
        await device.vault.rename(device.vault.file(at(device, path)), at(device, to)).catch(() => undefined)
      } else if (what < 0.78) {
        const every = files(device)
        if (every.length === 0) continue
        const path = pick(every)
        const id = noteIn(text(device, path))
        if (!id) continue
        lines += 1
        const line = `${id}.${lines}`
        written.get(id)?.push(line)
        say(`${step} ${label(device)} writes ${line} in ${path}`)
        await device.vault.userWrite(at(device, path), `${text(device, path)}${line}\n`)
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
    // Written in elsewhere, a note deleted comes back, maybe where another has its name by now: which of the two is `X 2.md`
    // then differs from vault to vault (docs/AUDIT19.md, "Left as they are"). By what they say alone in such a run.
    const isBack = (): boolean => devices.some((device) => files(device).some((path) => deleted.has(noteIn(text(device, path)) ?? '')))
    const texts = (device: Device, only: (path: string) => boolean = () => true): string => files(device).filter(only).map((path) => `${isBack() ? '' : path}=${text(device, path)}`).sort().join('|')
    const inTeam = (path: string): boolean => path.startsWith('Team/')
    const same = (): boolean => texts(A) === texts(B) && texts(A, inTeam) === texts(P)
    await eventually(same, 20_000)
    await delay(3_000)
    const all = (device: Device): string => JSON.stringify(files(device).map((path) => `${path}=${text(device, path)}`).join('|'))
    if (!same()) faults.push(`they differ\n   A ${all(A)}\n   B ${all(B)}\n   P ${all(P)}`)
    for (const device of devices) {
      const seen = new Map<string, string>()
      for (const path of files(device)) {
        const says = text(device, path) ?? ''
        const ids = new Set([...says.matchAll(/^#(\d+)/gm)].map((match) => match[1] as string))
        const from = new Set([...says.matchAll(/^(\d+)\.\d+$/gm)].map((match) => match[1] as string))
        const all = new Set([...ids, ...from])
        if (all.size !== 1) faults.push(`${label(device)}: ${path} holds ${all.size} notes: ${JSON.stringify(says)}`)
        if (device === P) for (const id of all) if (secret.has(id)) faults.push(`P: ${path} holds the private #${id}`)
        const id = [...ids][0]
        if (!id) continue
        if (seen.has(id)) faults.push(`${label(device)}: #${id} twice: ${seen.get(id)}, ${path}`)
        seen.set(id, path)
        const lost = (written.get(id) ?? []).filter((line) => !says.split('\n').includes(line))
        if (lost.length > 0) faults.push(`${label(device)}: ${path} lost ${lost.join(', ')}`)
        const twice = says.split('\n').filter((line, n, lines_) => line && lines_.indexOf(line) !== n)
        if (twice.length > 0) faults.push(`${label(device)}: ${path} has ${twice.join(', ')} twice`)
      }
      for (let id = 1; id <= made; id += 1) if (!deleted.has(String(id)) && !seen.has(String(id)) && !(device === P && secret.has(String(id)))) faults.push(`${label(device)}: #${id} is gone`)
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
