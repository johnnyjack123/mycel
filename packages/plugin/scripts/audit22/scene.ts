// What the scripts of the twenty-second audit share: a server in this process, an owner with two devices (`mac`, `windows`), and
// people their folders are shared with. Not a script itself.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, slowed, useServer } from '../harness.mjs'

type FolderQuestion = import('../../src/sync/Moves.js').FolderQuestion
type FolderAnswer = import('../../src/sync/Moves.js').FolderAnswer
type MoveQuestion = import('../../src/sync/Moves.js').MoveQuestion
type MoveAnswer = import('../../src/sync/Moves.js').MoveAnswer

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

// What the plugin keeps for a minute - a picture copied a moment ago - does not keep a script running once it is through.
const later = globalThis.setTimeout
globalThis.setTimeout = ((act: () => void, ms?: number, ...args: unknown[]) => {
  const timer = later(act, ms, ...args)
  if ((ms ?? 0) >= 20_000) (timer as unknown as { unref(): void }).unref()
  return timer
}) as typeof setTimeout

const root = mkdtempSync(join(tmpdir(), 'audit22-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit22-secret-of-at-least-32-characters' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const only = process.argv[2]
let count = 0

export const files = (device: Device): string[] => [...device.vault.getMarkdownFiles().map((file) => file.path), ...device.vault.attachmentPaths()].sort()

/** Where the shared folders of a device's vault are, by its index. */
export const places = (device: Device): string =>
  device
    .index!.liveFolders()
    .map(({ folder }) => folder.path)
    .sort()
    .join(' | ')

export const news = (device: Device): string => device.folderNews.map(({ kind }) => kind).join(', ') || 'none'

/** Whether a note of the vault index is in a shared folder, by its path. */
export const sharedAt = (device: Device, path: string): boolean => device.index!.live().some(({ entry }) => entry.path === path && entry.folder !== undefined)

/** Whether what is written into a note on one device arrives on another. */
export async function arrives(from: Device, path: string, to: Device, timeoutMs = 6_000): Promise<boolean> {
  if (!files(from).includes(path)) return false
  const word = Math.random().toString(36).slice(2, 10)
  await from.vault.userWrite(path, `${from.vault.text(path)}${word}\n`)
  return eventually(() => files(to).some((at) => to.vault.text(at)?.includes(word)), timeoutMs)
}

/** Two people made contacts of each other. */
export async function meet(one: Device, other: Device): Promise<void> {
  await other.contacts!.redeem(await one.contacts!.createCode())
  await eventually(() => one.contacts?.name(other.accountId) !== undefined && other.contacts?.name(one.accountId) !== undefined)
  await delay(500)
}

/** What the window asks about now. */
export function asked(device: Device): string {
  const moves = device.sync!.moves!
  const candidates = (all: Array<{ path: string }>): string => all.map(({ path }) => path).join(', ') || 'nowhere'
  return [
    ...(moves.folders ?? []).map((q) => `the folder ${q.path} (${q.count}) -> ${q.candidates.map((c) => `${c.path} (${c.found.size}, others ${c.others})`).join(', ') || 'nowhere'}`),
    ...moves.waiting.map((q) => `${q.path} -> ${candidates(q.candidates)}`)
  ].join('; ') || 'nothing'
}

/** The folder's card answered. */
export async function answerFolder(device: Device, path: string, give: (question: FolderQuestion) => FolderAnswer): Promise<{ ok: boolean; text: string } | null> {
  const moves = device.sync!.moves!
  const question = moves.folders.find((q) => q.path === path)
  if (!question) {
    console.log(`      window: the folder ${path} is not asked about`)
    return null
  }
  const answer = give(question)
  const outcome = await moves.answerFolder(question, answer)
  console.log(`      window: the folder ${path}: ${answer.kind}${answer.kind === 'moved' ? ` ${answer.to} (${answer.keep})` : ''}: ${outcome.ok ? 'ok' : 'NOT DONE'} - ${outcome.text}`)
  return outcome
}

export const isHere = (question: FolderQuestion): FolderAnswer => ({ kind: 'moved', to: question.candidates[0].path, keep: 'here' })
export const putBack = (question: FolderQuestion): FolderAnswer => ({ kind: 'moved', to: question.candidates[0].path, keep: 'server' })

/** The cards of notes and files answered, those `pick` gives an answer for. */
export async function answerNotes(device: Device, pick: (question: MoveQuestion) => MoveAnswer | null): Promise<void> {
  const moves = device.sync!.moves!
  for (const question of moves.waiting) {
    const answer = pick(question)
    if (!answer) continue
    const outcome = await moves.answer(question, answer)
    console.log(`      window: ${question.path}: ${answer.kind}${answer.kind === 'moved' ? ` ${answer.to} (${answer.keep})` : ''}: ${outcome.ok ? 'ok' : 'NOT DONE'} - ${outcome.text}`)
  }
}

/** "All: keep this device's places". */
export const keepAll = (question: MoveQuestion): MoveAnswer | null => (question.candidates.length === 1 ? { kind: 'moved', to: question.candidates[0].path, keep: 'here' } : null)

export interface Scene {
  mac: Device
  windows: Device
  pia: Device
  quin: Device
  /** Shares a folder of the owner's with someone, without its history, and waits until it is with them and on both devices. */
  share(folder: string, who: Device, role?: 'read' | 'write'): Promise<void>
}

/** One scene: the owner's notes, two people, and what happens. */
export async function round(name: string, notes: Record<string, string | Uint8Array>, act: (scene: Scene) => Promise<void>, setUp: (scene: Omit<Scene, 'share'>) => void = () => undefined): Promise<void> {
  count += 1
  if (only && only !== String(count)) return
  console.log(`\n--- ${count}: ${name}`)
  const mac = new Device(`olga${count}${run}`, true, notes)
  const windows = new Device(`olga${count}${run}`, false)
  const pia = new Device(`pia${count}${run}`, true)
  const quin = new Device(`quin${count}${run}`, true)
  const devices = [mac, windows, pia, quin]
  for (const device of devices) device.vault.androidFaults?.(null)
  setUp({ mac, windows, pia, quin })
  try {
    for (const device of devices) if (!(await device.boot())) check(false, 'a device starts')
    await meet(mac, pia)
    await meet(mac, quin)
    check(await eventually(() => files(windows).length === Object.keys(notes).length, 20_000), 'the notes are on both of the owner\'s devices', files(windows))
    const share: Scene['share'] = async (folder, who, role = 'write') => {
      const inIt = Object.keys(notes).filter((path) => path.startsWith(`${folder}/`)).length
      const before = files(who).length
      await mac.folders!.share(folder, who.accountId, role, false)
      check(await eventually(() => files(who).length === before + inIt && windows.index!.liveFolders().some(({ folder: { path } }) => path === folder), 20_000), `"${folder}" is shared`, files(who))
      await delay(1_500)
    }
    await act({ mac, windows, pia, quin, share })
    const show = (label: string, device: Device): void => {
      if (device.index) console.log(`      ${label}: ${files(device).join(' | ')} -- shared folders: ${places(device) || 'none'}; news: ${news(device)}`)
    }
    show('Mac', mac)
    show('Windows', windows)
    show('Pia', pia)
    show('Quin', quin)
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of devices) await device.shutdown().catch(() => undefined)
  }
}

/** The same with the owner's two devices alone: `mac` and `windows`. */
export async function duo(
  name: string,
  notes: Record<string, string | Uint8Array>,
  act: (scene: { mac: Device; windows: Device }) => Promise<void>,
  setUp: (scene: { mac: Device; windows: Device }) => void = () => undefined
): Promise<void> {
  count += 1
  if (only && only !== String(count)) return
  console.log(`\n--- ${count}: ${name}`)
  const mac = new Device(`olga${count}${run}`, true, notes)
  const windows = new Device(`olga${count}${run}`, false)
  const devices = [mac, windows]
  for (const device of devices) device.vault.androidFaults?.(null)
  setUp({ mac, windows })
  try {
    for (const device of devices) if (!(await device.boot())) check(false, 'a device starts')
    check(await eventually(() => files(windows).length === Object.keys(notes).length, 20_000), 'the notes are on both devices', files(windows))
    await delay(1_200)
    await act({ mac, windows })
    for (const [label, device] of [['Mac', mac], ['Windows', windows]] as const) console.log(`      ${label}: ${files(device).length > 12 ? `${files(device).length} files` : holds(device)}`)
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of devices) await device.shutdown().catch(() => undefined)
  }
}

/** What a device has: each file with its text, or a picture's first bytes. */
export const holds = (device: Device): string =>
  files(device)
    .map((path) => `${path}=${JSON.stringify(device.vault.text(path) ?? device.vault.bytes(path)?.slice(0, 6).join(',') ?? null)}`)
    .join(' | ')

/** What the report accepts as it is (`docs/AUDIT22.md`, "What became of it"): said, and no failure. */
export function known(ok: boolean, what: string, got?: unknown): void {
  console.log(ok ? `PASS: ${what}` : `KNOWN: ${what}${got === undefined ? '' : `\n      got: ${JSON.stringify(got)}`}`)
}

export async function end(): Promise<void> {
  await server.close()
  rmSync(root, { recursive: true, force: true })
  console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
  process.exitCode = failures.length === 0 ? 0 : 1
}

export { check, delay, Device, eventually, slowed }

interface Network {
  ws: unknown
  connect(): void
  lose(socket: unknown, why: string): void
  reconnect(tokenHolds?: boolean): void
}

/** A device without a network, Obsidian running. Its answer is what brings the network back. */
export function offline(device: Device): () => void {
  const socket = device.socket as unknown as Network
  socket.connect = () => undefined
  socket.lose(socket.ws, 'no network')
  return () => {
    delete (socket as Partial<Network>).connect
    socket.reconnect(true)
  }
}

/** The same with every request failing too, as without a network they do. */
export function noNetwork(device: Device): () => void {
  const back = offline(device)
  const api = device.api as unknown as { http: unknown }
  const http = api.http
  api.http = async () => {
    throw new Error('net::ERR_INTERNET_DISCONNECTED')
  }
  return () => {
    api.http = http
    back()
  }
}

/** A network gone without a word: nothing sent arrives, and the device notices only once nothing answered for a while. */
export function goneQuiet(device: Device): void {
  const ws = (device.socket as unknown as { ws: { send(data: unknown): void } }).ws
  ws.send = () => undefined
}

/** For a script that counts for itself: the plugin's log kept out of the output. Its answer closes the server. */
export function useQuiet(): () => Promise<void> {
  const say = console.log
  for (const level of ['info', 'warn', 'error', 'debug'] as const) console[level] = () => undefined
  console.log = (...args: unknown[]) => {
    if (!String(args[0]).startsWith('[mycel]')) say(...args)
  }
  return async () => {
    await server.close()
    rmSync(root, { recursive: true, force: true })
  }
}

/** The account's exclusions, as `main.ts` hands them to both stores, now and at every start from here on. */
export function exclude(device: Device, ...globs: string[]): void {
  device.excludeGlobs = globs
  for (const store of [device.store!, device.attachments!] as unknown as Array<{ options: object; setOptions(options: object): void }>) {
    store.setOptions({ ...store.options, excludeGlobs: globs })
  }
}

export const picture = (seed: number): Uint8Array => Uint8Array.from({ length: 300 }, (_, at) => (at * seed) % 251)
/** What `holds` shows of `picture(seed)`. */
export const starts = (seed: number): string => picture(seed).slice(0, 6).join(',')

export const move = (device: Device, from: string, to: string): Promise<void> => device.vault.rename(device.vault.getAbstractFileByPath(from) as never, to)
export const trash = (device: Device, path: string): Promise<void> => device.vault.trash(device.vault.getAbstractFileByPath(path) as never)
export const says = (device: Device, text: string): boolean => files(device).some((path) => device.vault.text(path)?.includes(text))
