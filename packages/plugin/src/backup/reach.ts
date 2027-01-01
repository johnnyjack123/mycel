// Whether the vault's backup server can be reached, and when it cannot, which part of the way is at fault (the user,
// 2027-01-01). The way goes from this device to the sync server, and from there to the backup server, which connects to the
// sync server by itself.

/** How far a session with the backup server came before it failed. */
export type ReachedUpTo = 'nothing' | 'sync-server' | 'backup-server'

export interface BackupReach {
  at: number
  ok: boolean
  /** How long the connection made for asking took, its answer included. */
  ms: number
  /** When it failed: how far it came. */
  upTo?: ReachedUpTo
  error?: string
}

/** What the relay says of a route no backup server registered. */
export const NOT_CONNECTED = 'the backup server is not connected'

const seconds = (ms: number): string => (ms < 950 ? `${Math.max(0.1, Math.round(ms / 100) / 10)} seconds` : `${Math.round(ms / 1000)} second${ms < 1500 ? '' : 's'}`)

/** The state of the way there in a sentence or two, and what to look at when it does not hold. */
export function describeReach(reach: BackupReach | null, when: (at: number) => string): string {
  if (!reach) return 'Tries the whole way now: from this device to your sync server, and on to the backup server.'
  if (reach.ok) return `Reachable. It answered ${when(reach.at)}, after ${seconds(reach.ms)}.`
  const asked = `Not reachable, tried ${when(reach.at)}.`
  if (reach.upTo === 'nothing') {
    return `${asked} This device does not reach your sync server, and the way to the backup server goes through it. Check this device's network, and that the sync server runs. If your notes sync all the same, something in front of the server, such as a reverse proxy, does not let the address /relay through.`
  }
  if (reach.error === NOT_CONNECTED) {
    return `${asked} Your sync server answers, but the backup server is not connected to it: switched off, without a network, or it let go of this vault. Where it runs, "mycel-backup check" tries its way to the sync server step by step.`
  }
  if (reach.upTo === 'backup-server') {
    return `${asked} The backup server is connected to your sync server, but something went wrong between it and this device: ${(reach.error ?? 'no answer').replace(/\.$/, '')}.`
  }
  if (!reach.error) return asked
  return `${asked} ${reach.error.charAt(0).toUpperCase()}${reach.error.slice(1).replace(/\.$/, '')}.`
}
