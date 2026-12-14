import { createHash } from 'node:crypto'
import { setTimeout, clearTimeout } from 'node:timers'
import type { WebSocket } from 'ws'
import { CLOSE_SIGNED_OUT, type RelayFrame } from '@mycel/shared'
import { heartbeat } from './wshub.js'

// Brings a device and a backup server together, so the backup server needs no
// port of its own: both connect here, and frames of a session go back and
// forth unread - inside is a session encrypted end to end, keyed by a secret
// the sync server never sees. A backup server registers one route per secret
// it answers - an open invitation, a paired vault -, each known only by the
// hash of a token derived from that secret. A session is opened only by a
// signed-in account, so this is no open relay.

export interface RelayLimits {
  /** Sessions one device's connection may hold at once. */
  sessionsPerDevice: number
  /** Sessions one backup server may hold at once. */
  sessionsPerBackup: number
  /** Backup servers one address may connect. */
  backupsPerAddress: number
  /** Routes one backup server may register: its invitations and paired vaults. */
  routesPerBackup: number
  /** How long a backup server's connection may stay without a route. */
  registerMs: number
  /** How often every connection is pinged; one that does not answer by the next ping is let go. */
  pingMs: number
}

const DEFAULT_LIMITS: RelayLimits = {
  sessionsPerDevice: 8,
  sessionsPerBackup: 64,
  backupsPerAddress: 16,
  routesPerBackup: 1024,
  registerMs: 10_000,
  pingMs: 30_000
}

interface Endpoint {
  ws: WebSocket
  /** The account of a device; none for a backup server. */
  account: string | null
  address: string
  /** A backup server's routes. */
  routes: Set<string>
  sessions: Set<number>
}

interface Session {
  device: Endpoint
  backup: Endpoint
}

function send(endpoint: Endpoint, frame: RelayFrame): void {
  if (endpoint.ws.readyState === endpoint.ws.OPEN) endpoint.ws.send(JSON.stringify(frame))
}

/** What a close may say; anything longer is dropped. */
const REASON_MAX = 200

/**
 * A frame from either end, its fields of the types they claim: a `d` that was an object with a
 * `toString` of its own made `String(frame.d)` throw in the listener, and one message from any
 * account ended the server (audit 2, C3).
 */
function parse(data: unknown): RelayFrame | null {
  let frame: unknown
  try {
    frame = JSON.parse(String(data))
  } catch {
    return null
  }
  if (!frame || typeof frame !== 'object' || Array.isArray(frame)) return null
  const raw = frame as Record<string, unknown>
  switch (raw.t) {
    case 'register':
      return typeof raw.token === 'string' ? { t: 'register', token: raw.token } : null
    case 'unregister':
      return typeof raw.route === 'string' ? { t: 'unregister', route: raw.route } : null
    case 'open':
      return typeof raw.route === 'string' ? { t: 'open', route: raw.route, ref: typeof raw.ref === 'number' && Number.isSafeInteger(raw.ref) ? raw.ref : 0 } : null
    case 'data':
      return typeof raw.s === 'number' && typeof raw.d === 'string' ? { t: 'data', s: raw.s, d: raw.d } : null
    case 'close':
      if (typeof raw.s !== 'number') return null
      return typeof raw.reason === 'string' && raw.reason.length <= REASON_MAX ? { t: 'close', s: raw.s, reason: raw.reason } : { t: 'close', s: raw.s }
    default:
      return null
  }
}

/** A listener that throws ends the process: whatever slips past `parse` closes only its own connection. */
function guarded(ws: WebSocket, handle: (data: unknown) => void): (data: unknown) => void {
  return (data) => {
    try {
      handle(data)
    } catch (error) {
      console.error('relay: a message could not be handled; the connection is closed', error)
      ws.close(4400, 'bad message')
    }
  }
}

export class Relay {
  /** Route -> the backup server answering it. */
  private readonly routes = new Map<string, Endpoint>()
  private readonly backups = new Set<Endpoint>()
  /** Account -> its devices' connections, to close them when the account's devices are signed out. */
  private readonly devices = new Map<string, Set<Endpoint>>()
  private readonly sessions = new Map<number, Session>()
  /** Session -> the route it was opened on. */
  private readonly sessionRoutes = new Map<number, string>()
  private nextSession = 1
  private readonly limits: RelayLimits

  constructor(limits: Partial<RelayLimits> = {}) {
    this.limits = { ...DEFAULT_LIMITS, ...limits }
  }

  /** Routes answered now. */
  get registered(): number {
    return this.routes.size
  }

  /** A backup server's connection; it has a moment to register a route. */
  attachBackup(ws: WebSocket, address: string): void {
    const endpoint: Endpoint = { ws, account: null, address, routes: new Set(), sessions: new Set() }
    const fromHere = Array.from(this.backups).filter((other) => other.address === address).length
    if (fromHere >= this.limits.backupsPerAddress) {
      ws.close(4429, 'too many backup servers from this address')
      return
    }
    this.backups.add(endpoint)
    const timer = setTimeout(() => {
      if (endpoint.routes.size === 0) ws.close(4400, 'register first')
    }, this.limits.registerMs)
    timer.unref?.()
    // A backup server waits for devices for hours with nothing to say; behind a
    // reverse proxy its connection went every minute, and with it every route.
    const stopHeartbeat = heartbeat(ws, () => this.drop(endpoint), this.limits.pingMs)
    ws.on(
      'message',
      guarded(ws, (data) => {
        const frame = parse(data)
        if (!frame) return
        if (frame.t === 'register') this.register(endpoint, frame.token)
        else if (frame.t === 'unregister') this.unregister(endpoint, frame.route)
        else if (frame.t === 'data' || frame.t === 'close') this.fromBackup(endpoint, frame)
      })
    )
    ws.on('close', () => {
      clearTimeout(timer)
      stopHeartbeat()
      this.drop(endpoint)
    })
  }

  /** A signed-in device's connection. */
  attachDevice(ws: WebSocket, account: string, address: string): void {
    const endpoint: Endpoint = { ws, account, address, routes: new Set(), sessions: new Set() }
    let own = this.devices.get(account)
    if (!own) {
      own = new Set()
      this.devices.set(account, own)
    }
    own.add(endpoint)
    const stopHeartbeat = heartbeat(ws, () => this.drop(endpoint), this.limits.pingMs)
    ws.on(
      'message',
      guarded(ws, (data) => {
        const frame = parse(data)
        if (!frame) return
        if (frame.t === 'open') this.open(endpoint, frame.route, frame.ref)
        else if (frame.t === 'data' || frame.t === 'close') this.fromDevice(endpoint, frame)
      })
    )
    ws.on('close', () => {
      stopHeartbeat()
      this.drop(endpoint)
    })
  }

  /**
   * The account's devices were signed out - a password change, a recovery,
   * two-factor sign-in turned on, the account removed. The token is checked
   * only when a connection opens, so one opened before would otherwise carry
   * its sessions on; they end with it.
   */
  signOut(account: string): void {
    for (const endpoint of Array.from(this.devices.get(account) ?? [])) endpoint.ws.close(CLOSE_SIGNED_OUT, 'signed out')
  }

  private register(endpoint: Endpoint, token: unknown): void {
    const raw = typeof token === 'string' ? Buffer.from(token, 'base64') : Buffer.alloc(0)
    if (raw.length < 32) {
      endpoint.ws.close(4400, 'not a route token')
      return
    }
    const route = createHash('sha256').update(raw).digest('hex')
    const existing = this.routes.get(route)
    if (existing && existing !== endpoint) {
      // The same backup server, connected again; the route moves to the new connection.
      existing.routes.delete(route)
      this.endSessionsOn(existing, route)
      if (existing.routes.size === 0) existing.ws.close(4409, 'replaced by a new connection')
    } else if (!existing && endpoint.routes.size >= this.limits.routesPerBackup) {
      endpoint.ws.close(4429, 'too many routes')
      return
    }
    endpoint.routes.add(route)
    this.routes.set(route, endpoint)
    send(endpoint, { t: 'registered', route })
  }

  private unregister(endpoint: Endpoint, route: unknown): void {
    if (typeof route !== 'string' || this.routes.get(route) !== endpoint) return
    this.routes.delete(route)
    endpoint.routes.delete(route)
    this.endSessionsOn(endpoint, route)
  }

  private endSessionsOn(endpoint: Endpoint, route: string): void {
    for (const id of Array.from(endpoint.sessions)) {
      const session = this.sessions.get(id)
      if (session && this.sessionRoutes.get(id) === route) this.end(id, session, 'the route went away')
    }
  }

  private open(device: Endpoint, route: unknown, ref: unknown): void {
    const reference = typeof ref === 'number' ? ref : 0
    const backup = typeof route === 'string' ? this.routes.get(route) : undefined
    if (!backup || typeof route !== 'string') {
      send(device, { t: 'error', ref: reference, error: 'the backup server is not connected' })
      return
    }
    if (device.sessions.size >= this.limits.sessionsPerDevice || backup.sessions.size >= this.limits.sessionsPerBackup) {
      send(device, { t: 'error', ref: reference, error: 'too many sessions' })
      return
    }
    const id = this.nextSession
    this.nextSession += 1
    this.sessions.set(id, { device, backup })
    this.sessionRoutes.set(id, route)
    device.sessions.add(id)
    backup.sessions.add(id)
    send(backup, { t: 'incoming', s: id, route })
    send(device, { t: 'opened', ref: reference, s: id })
  }

  private fromDevice(device: Endpoint, frame: Extract<RelayFrame, { t: 'data' | 'close' }>): void {
    const session = this.sessions.get(frame.s)
    if (!session || session.device !== device) return
    if (frame.t === 'close') this.end(frame.s, session, frame.reason)
    else send(session.backup, { t: 'data', s: frame.s, d: frame.d })
  }

  private fromBackup(backup: Endpoint, frame: Extract<RelayFrame, { t: 'data' | 'close' }>): void {
    const session = this.sessions.get(frame.s)
    if (!session || session.backup !== backup) return
    if (frame.t === 'close') this.end(frame.s, session, frame.reason)
    else send(session.device, { t: 'data', s: frame.s, d: frame.d })
  }

  private end(id: number, session: Session, reason?: string): void {
    this.sessions.delete(id)
    this.sessionRoutes.delete(id)
    session.device.sessions.delete(id)
    session.backup.sessions.delete(id)
    const frame: RelayFrame = reason ? { t: 'close', s: id, reason } : { t: 'close', s: id }
    send(session.device, frame)
    send(session.backup, frame)
  }

  private drop(endpoint: Endpoint): void {
    for (const id of Array.from(endpoint.sessions)) {
      const session = this.sessions.get(id)
      if (session) this.end(id, session, 'the other side went away')
    }
    for (const route of endpoint.routes) {
      if (this.routes.get(route) === endpoint) this.routes.delete(route)
    }
    endpoint.routes.clear()
    this.backups.delete(endpoint)
    if (endpoint.account !== null) {
      const own = this.devices.get(endpoint.account)
      own?.delete(endpoint)
      if (own?.size === 0) this.devices.delete(endpoint.account)
    }
  }

  close(): void {
    for (const endpoint of Array.from(this.backups)) endpoint.ws.terminate()
    this.backups.clear()
    this.devices.clear()
    this.routes.clear()
    this.sessions.clear()
    this.sessionRoutes.clear()
  }
}
