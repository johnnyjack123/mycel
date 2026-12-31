import { clearTimeout, setTimeout } from '@mycel/shared/builtins'
import WebSocket from 'ws'
import { socketProtocols, type RelayFrame } from '@mycel/shared'
import { SessionCipher, backupRouteKeys, decodeBackupInvite, finishSession, openSession, sessionProof, type SessionAnswer } from '@mycel/shared/crypto'

// The sync server's own end of a session with a backup server, on an invitation's route - what a device does with
// one (the plugin's `BackupLink`), for the command line: one request, and its answer.

const TIMEOUT_MS = 3 * 60 * 1000

/**
 * Asks the backup server whose invitation this is. `server` is the sync server both reach, `token` what its relay
 * takes this command for. Rejects with what went wrong, in words for the operator.
 */
export async function askWithInvite<T>(server: string, token: string, code: string, method: string, params: Record<string, unknown>, timeoutMs = TIMEOUT_MS): Promise<T> {
  const secret = await decodeBackupInvite(code)
  if (!secret) throw new Error('That is not an invitation to a backup server. Check it for a typo.')
  const keys = await backupRouteKeys(secret)
  const socket = new WebSocket(`${server}/relay`, socketProtocols(token))

  // What arrives waits here until it is asked for: every step of the opening is one answer.
  const arrived: RelayFrame[] = []
  let ended: Error | null = null
  let wake: (() => void) | null = null
  const end = (reason: string): void => {
    ended ??= new Error(reason)
    wake?.()
  }
  socket.on('message', (data: Buffer) => {
    try {
      arrived.push(JSON.parse(data.toString('utf8')) as RelayFrame)
    } catch {
      return
    }
    wake?.()
  })
  socket.on('error', (error: Error) => end(`the sync server does not answer at ${server} (${error.message}) - does it run?`))
  socket.on('close', () => end('the sync server closed the connection'))
  const timer = setTimeout(() => end('the backup server did not answer in time'), timeoutMs)

  const frame = async (): Promise<RelayFrame> => {
    while (arrived.length === 0) {
      if (ended) throw ended
      await new Promise<void>((resolve) => (wake = resolve))
      wake = null
    }
    const next = arrived.shift() as RelayFrame
    if (next.t === 'error') {
      throw new Error(
        next.error === 'the backup server is not connected'
          ? 'No backup server answers this invitation here: it was made on one of another sync server, was used or withdrawn, or that backup server does not reach this one. On the backup server, "mycel-backup status" says which.'
          : next.error
      )
    }
    if (next.t === 'close') throw new Error(next.reason ?? 'the backup server ended the session')
    return next
  }

  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve)
      socket.once('error', () => reject(ended ?? new Error('the sync server does not answer')))
      socket.once('close', () => reject(ended ?? new Error('the sync server closed the connection')))
    })
    const send = (message: RelayFrame): void => socket.send(JSON.stringify(message))
    send({ t: 'open', route: keys.routeId, ref: 1 })
    const opened = await frame()
    if (opened.t !== 'opened') throw new Error('the relay did not open the session')
    const say = (payload: unknown): void => send({ t: 'data', s: opened.s, d: JSON.stringify(payload) })
    const heard = async (): Promise<{ answer?: SessionAnswer; c?: string }> => {
      const next = await frame()
      if (next.t !== 'data') throw new Error('the relay said something unexpected')
      return JSON.parse(next.d) as { answer?: SessionAnswer; c?: string }
    }

    const opening = await openSession()
    say({ hello: opening.hello })
    const { answer } = await heard()
    if (!answer) throw new Error('the backup server did not answer the opening')
    const session = await finishSession(keys.psk, opening.pending, answer)
    const cipher = new SessionCipher(session, 'plugin')
    const ask = async (message: unknown): Promise<Record<string, unknown>> => {
      say({ c: await cipher.seal(JSON.stringify(message)) })
      const { c } = await heard()
      if (typeof c !== 'string') throw new Error('the backup server answered in the clear')
      return JSON.parse(await cipher.open(c)) as Record<string, unknown>
    }
    if ((await ask({ proof: await sessionProof(keys.psk, 'plugin', session.transcript) })).ok !== true) throw new Error('the backup server refused the session')
    const result = await ask({ id: 1, m: method, p: params })
    if (typeof result.e === 'string') throw new Error(result.e)
    send({ t: 'close', s: opened.s })
    return result.r as T
  } finally {
    clearTimeout(timer)
    socket.close()
  }
}
