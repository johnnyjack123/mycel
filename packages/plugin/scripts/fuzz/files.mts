// As the owner's `fuzz/vault.mts`, for what it leaves out: pictures as well as notes, files the trash refuses for a while (open in
// another program), folders renamed, files moved in the file manager while Obsidian is closed. Every name has one device that
// makes, moves and deletes under it; notes are written on both, pictures by their own device. Written by the twentieth audit
// (`docs/AUDIT20.md`); not in CI. Seed 7 with 60 steps leaves an empty note besides, a fault known and named there.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/fuzz/files.mts [seed] [steps] [rounds]
import { delay, Device, end, eventually, files, offline, slowed, useQuiet } from '../audit20/scene.js'

const first = Number(process.argv[2] ?? 1)
const steps = Number(process.argv[3] ?? 40)
const rounds = Number(process.argv[4] ?? 1)
const closedMoves = process.env.MYCEL_FUZZ_CLOSED !== '0'
const holds = process.env.MYCEL_FUZZ_HOLD !== '0'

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
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

interface Stuck {
  stuck: { stuck: Map<string, unknown>; hurry(id: string): void }
}

async function one(seed: number): Promise<string[]> {
  const next = random(seed)
  const pick = <T,>(from: T[]): T => from[Math.floor(next() * from.length)] as T
  const said: string[] = []
  const faults: string[] = []
  const say = (text: string): void => {
    said.push(text)
    if (process.env.MYCEL_FUZZ_LOG) console.log(text)
  }
  const A = new Device(`x${seed}${run}`, true, {})
  const B = new Device(`x${seed}${run}`, false)
  const devices = [A, B]
  const label = (device: Device): string => (device === A ? 'A' : 'B')
  const text = (device: Device, path: string): string | undefined => {
    const data = device.vault.bytes(path)
    return device.vault.text(path) ?? (data ? new TextDecoder().decode(data) : undefined)
  }
  /** Files the trash refuses, by device. */
  const held = new Map<Device, Set<string>>()
  for (const device of devices) {
    device.vault.androidFaults(null)
    const refused = new Set<string>()
    held.set(device, refused)
    const manager = device.fileManager as unknown as { trashFile(file: { path: string }): Promise<void> }
    const trash = manager.trashFile.bind(manager)
    manager.trashFile = async (file) => {
      if (refused.has(file.path)) throw new Error('EBUSY')
      return trash(file)
    }
    device.moveAnswer = (q) => (q.candidates.length === 1 ? { kind: 'moved', to: q.candidates[0]!.path, keep: 'here' } : q.candidates.length === 0 ? { kind: 'deleted' } : { kind: 'back' })
  }
  if (next() < 0.5) for (const device of devices) device.maxLoaded = 2
  const slow = next() < 0.5
  const names = new Map<Device, string[]>([
    [A, ['a1.md', 'a2.md', 'd/a3.md', 'e/a3.md', 'a1.png', 'a2.png', 'd/a3.png', 'e/a3.png']],
    [B, ['b1.md', 'b2.md', 'f/b3.md', 'g/b3.md', 'b1.png', 'b2.png', 'f/b3.png', 'g/b3.png']]
  ])
  const folders = new Map<Device, [string, string]>([[A, ['d', 'e']], [B, ['f', 'g']]])
  const back = new Map<Device, () => void>()
  const up = new Map<Device, boolean>([[A, true], [B, true]])
  const written = new Map<string, string[]>()
  const deleted = new Set<string>()
  let made = 0
  let lines = 0
  const noteIn = (says: string | undefined): string | null => /^#(\d+)/m.exec(says ?? '')?.[1] ?? null
  const boot = async (device: Device): Promise<void> => {
    await device.boot()
    if (slow) slowed(device.store, 'applyRemoteIndexChanges', 400)
    up.set(device, true)
  }
  try {
    for (const device of devices) await boot(device)
    await delay(500)
    for (let step = 0; step < steps; step += 1) {
      const device = pick(devices)
      const what = next()
      const own = names.get(device)!
      const here = files(device).filter((path) => own.includes(path))
      const free = own.filter((path) => !files(device).includes(path))
      if (!up.get(device)) {
        if (closedMoves && what < 0.25 && here.length > 0) {
          // The file manager: moved into the other folder under its own name, which is how it is found again.
          const path = pick(here.filter((at) => at.includes('/')).concat(here))
          const [one_, other] = folders.get(device)!
          const to = path.startsWith(`${one_}/`) ? path.replace(`${one_}/`, `${other}/`) : path.startsWith(`${other}/`) ? path.replace(`${other}/`, `${one_}/`) : null
          if (to && free.includes(to)) {
            device.vault['ensureParents'](to)
            say(`${step} ${label(device)} CLOSED moves ${path} #${noteIn(text(device, path))} to ${to}`)
            await device.vault.rename(device.vault.getAbstractFileByPath(path) as never, to)
          }
          continue
        }
        if (what < 0.5) continue
        say(`${step} ${label(device)} starts`)
        await boot(device)
        await device.movesSettled
        continue
      }
      if (what < 0.2 && free.length > 0) {
        const path = pick(free)
        made += 1
        say(`${step} ${label(device)} makes ${path} #${made}`)
        written.set(String(made), [])
        if (path.endsWith('.md')) await device.vault.userCreate(path, `#${made}\n`)
        else await device.vault.userCreateBinary(path, bytes(`#${made}\n`))
      } else if (what < 0.34 && here.length > 0) {
        const path = pick(here)
        const id = noteIn(text(device, path))
        say(`${step} ${label(device)} deletes ${path} #${id}`)
        if (id) deleted.add(id)
        await device.vault.trash(device.vault.getAbstractFileByPath(path) as never)
      } else if (what < 0.5 && here.length > 0 && free.length > 0) {
        const path = pick(here)
        const near = free.filter((other) => other.endsWith(path.slice(-3)))
        if (near.length === 0) continue
        const to = pick(near)
        device.vault['ensureParents'](to)
        say(`${step} ${label(device)} renames ${path} #${noteIn(text(device, path))} to ${to}`)
        await device.vault.rename(device.vault.getAbstractFileByPath(path) as never, to).catch(() => undefined)
      } else if (what < 0.56) {
        const [one_, other] = folders.get(device)!
        const [from, to] = device.vault.getAbstractFileByPath(one_) ? [one_, other] : [other, one_]
        if (!device.vault.getAbstractFileByPath(from) || device.vault.getAbstractFileByPath(to)) continue
        say(`${step} ${label(device)} renames the folder ${from} to ${to}`)
        await device.vault.renameFolder(from, to)
      } else if (what < 0.72) {
        const all = files(device).filter((path) => path.endsWith('.md') || own.includes(path))
        if (all.length === 0) continue
        const path = pick(all)
        const id = noteIn(text(device, path))
        if (!id) continue
        lines += 1
        const line = `${id}.${lines}`
        written.get(id)?.push(line)
        say(`${step} ${label(device)} writes ${line} in ${path}`)
        if (path.endsWith('.md')) await device.vault.userWrite(path, `${text(device, path)}${line}\n`)
        else await device.vault.userWriteBinary(path, bytes(`${text(device, path)}${line}\n`))
      } else if (holds && what < 0.8) {
        const refused = held.get(device)!
        if (refused.size > 0 && next() < 0.6) {
          say(`${step} ${label(device)} lets go of ${[...refused].join(', ')}`)
          refused.clear()
        } else {
          const all = files(device).filter((path) => !own.includes(path))
          if (all.length === 0) continue
          const path = pick(all)
          say(`${step} ${label(device)} has ${path} #${noteIn(text(device, path))} open elsewhere`)
          refused.add(path)
        }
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
      held.get(device)!.clear()
      if (!up.get(device)) await boot(device)
    }
    const state = (device: Device): string => files(device).map((path) => `${path}=${text(device, path)}`).join('|')
    // What the trash refused is tried again now, not in half a minute.
    const settle = async (): Promise<void> => {
      for (const device of devices) {
        await device.movesSettled
        for (const part of [device.store, device.attachments] as unknown as Stuck[]) for (const id of part.stuck?.stuck.keys() ?? []) part.stuck.hurry(id)
        await device.store!.applyRemoteIndexChanges()
        await device.attachments!.applyRemoteChanges()
        for (const question of device.sync!.moves?.waiting ?? []) {
          say(`end ${label(device)} still asks about ${question.path} -> ${question.candidates.map(({ path }) => path).join(', ')}`)
          await device.sync!.moves!.answer(question, device.moveAnswer(question)!)
        }
      }
    }
    for (let n = 0; n < 8 && state(A) !== state(B); n += 1) {
      await settle()
      await delay(1_500)
    }
    await delay(2_500)
    if (state(A) !== state(B)) faults.push(`the two differ\n   A ${JSON.stringify(state(A))}\n   B ${JSON.stringify(state(B))}`)
    for (const device of devices) {
      const seen = new Map<string, string>()
      for (const path of files(device)) {
        const says = text(device, path) ?? ''
        const ids = new Set([...says.matchAll(/^#(\d+)/gm)].map((match) => match[1] as string))
        const from = new Set([...says.matchAll(/^(\d+)\.\d+$/gm)].map((match) => match[1] as string))
        const all = new Set([...ids, ...from])
        if (all.size !== 1) faults.push(`${label(device)}: ${path} holds ${all.size} notes: ${JSON.stringify(says)}`)
        const id = [...ids][0]
        if (!id) continue
        if (seen.has(id)) faults.push(`${label(device)}: #${id} twice: ${seen.get(id)}, ${path}`)
        seen.set(id, path)
        const lost = (written.get(id) ?? []).filter((line) => !says.split('\n').includes(line))
        if (lost.length > 0) faults.push(`${label(device)}: ${path} lost ${lost.join(', ')}`)
        const twice = says.split('\n').filter((line, at, all_) => line && all_.indexOf(line) !== at)
        if (twice.length > 0) faults.push(`${label(device)}: ${path} has ${twice.join(', ')} twice`)
        if (device.store && deleted.has(id)) faults.push(`(${label(device)}: #${id} was deleted, and is there: ${path})`)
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
process.on('unhandledRejection', () => undefined)
let bad = 0
for (let seed = first; seed < first + rounds; seed += 1) if ((await one(seed)).length > 0) bad += 1
console.log(`${bad} of ${rounds} with faults`)
await quiet()
process.exitCode = bad > 0 ? 1 : 0
