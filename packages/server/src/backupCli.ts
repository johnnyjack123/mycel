import {
  CHECK_PERCENTS,
  checkParts,
  checkPercent,
  scheduleDays,
  scheduleHours,
  type KeepPolicy,
  type ServerBackupChecks,
  type ServerBackupTask,
  type ServerConnected,
  type ServerGrant
} from '@mycel/shared'
import type { AccountStore } from './accounts.js'
import { askWithInvite } from './backupLink.js'
import type { ServerConfig } from './config.js'
import { print } from './print.js'
import { ServerBackupStore, type StoredServerBackup } from './serverBackup.js'

// `mycel backup …`: the operator's side of the whole server's backup (`docs/SERVERBACKUP.md`).

const USAGE = `usage:
  mycel backup status                        the backup server connected, when it backs this server up, and how that went
  mycel backup connect <invitation> [<password>]
                                             hand this whole server to a backup server ("mycel-backup invite" there makes
                                             the invitation); the password only when a repository of this server lies there already
  mycel backup now                           back up within a minute
  mycel backup set every <hours>             how often; 0: only with "mycel backup now"
  mycel backup set at <HH:MM> [<time zone>]  every day at that time, e.g. 03:30 Europe/Berlin (UTC unless given)
  mycel backup set keep <last> <daily> <weekly> <monthly> <yearly>
                                             how many backups stay, by each rule; 0 keeps none by it
  mycel backup set check <percent>           how much of the repository each weekly check reads in full: 5, 10, 20,
                                             25, 50 or 100 - every week the next part, so all of it in turn
  mycel backup off                           end it: the backup server reads nothing any more, and keeps what it has`

const HOUR_MS = 60 * 60 * 1000
const when = (ms: number): string => `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`
const size = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : bytes < 1024 ** 3 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${(bytes / 1024 ** 3).toFixed(2)} GB`)

function scheduleWords(task: ServerBackupTask): string {
  if (task.at) {
    const time = `${String(Math.floor(task.at.minutes / 60)).padStart(2, '0')}:${String(task.at.minutes % 60).padStart(2, '0')}`
    const days = scheduleDays(task.at)
    return `${days.length === 7 ? 'every day' : `on ${days.length} day(s) a week`} at ${time} (${task.at.zone})`
  }
  return task.everyHours > 0 ? `every ${task.everyHours} hour(s)` : 'only when asked for ("mycel backup now")'
}

function keepWords(keep: KeepPolicy): string {
  const rules = Object.entries(keep).filter(([, count]) => typeof count === 'number' && count > 0)
  return rules.length === 0 ? 'every backup' : rules.map(([rule, count]) => `${count} ${rule}`).join(', ')
}

function checkWords(percent: number): string {
  const parts = checkParts(percent)
  return parts === 1 ? 'all of it every week' : `${checkPercent(percent)} % a week, all of it every ${parts} weeks`
}

/** How the backup server's checks went, as its last report told; their log lies on the backup server. */
function checkLines(checks: ServerBackupChecks | undefined): string[] {
  if (!checks) return ['  checks: none reported yet']
  const outcome = (check: { ok: boolean; error?: string }): string => (check.ok ? 'ok' : `FAILED - ${check.error ?? 'see the log on the backup server'}`)
  const lines: string[] = []
  const { structure, data, state, full } = checks
  if (state) lines.push(`  data here   looked at ${when(state.at)} (${state.whole ? 'all of it' : 'what changed'}): ${state.errors === 0 ? 'nothing damaged' : `${state.errors} DAMAGED`}${state.warnings > 0 ? `, ${state.warnings} warning(s)` : ''}`)
  if (structure) lines.push(`  repository  checked ${when(structure.at)}: ${outcome(structure)}`)
  if (data) {
    const round = data.lastRound ? `all of it read from ${when(data.lastRound.from)} to ${when(data.lastRound.to)}` : `first round: ${data.ok ? data.part : data.part - 1} of ${data.parts} parts read`
    lines.push(`  read whole  part ${data.part} of ${data.parts} ${when(data.at)}: ${outcome(data)}; ${round}`)
  }
  lines.push(full ? `  full check  ${when(full.at)}: ${outcome(full)}` : '  full check  none yet ("mycel-backup server-check" on the backup server)')
  return lines
}

function status(stored: StoredServerBackup, now: number): string[] {
  const { backup, task, reports } = stored
  if (!backup || !stored.keyHash) return ['No backup server is connected: nobody backs this server up.', '', USAGE]
  const lines = [
    `Backed up by "${backup.name}" (${backup.version}), connected ${when(backup.connectedAt)}`,
    `  repository  ${backup.repository} on the backup server`,
    `  when        ${scheduleWords(task)}`,
    `  kept        ${keepWords(task.keep)}`,
    `  checked     ${checkWords(checkPercent(task.checkPercent))}`
  ]
  const last = reports.at(-1)
  const good = reports.filter((report) => report.ok).at(-1)
  if (!last) lines.push('  No backup was reported yet.')
  else if (last.ok) {
    const what = last.unchanged ? 'nothing had changed' : `${size(last.bytes ?? 0)} of data, the repository grew by ${size(last.added ?? 0)}`
    lines.push(`  last backup ${when(last.at)}: ok, ${what}${last.snapshot ? ` (${last.snapshot.slice(0, 8)})` : ''}`)
  } else lines.push(`  last backup ${when(last.at)}: FAILED - ${last.error ?? 'no reason given'}`, `  last good one: ${good ? when(good.at) : 'none reported'}`)
  if (last?.held) lines.push(`  NO EARLIER BACKUP IS LET GO OF: ${last.held}`)
  lines.push(...checkLines(reports.filter((report) => report.checks).at(-1)?.checks))
  // A backup server that is gone reports nothing at all: silence is what has to stand out.
  const due = Math.max(2 * scheduleHours(task) * HOUR_MS, HOUR_MS)
  if (scheduleHours(task) > 0 && now - (good?.at ?? backup.connectedAt) > due) lines.push('  WARNING: no good backup for longer than twice the time between two. Look at the backup server.')
  return lines
}

/** A whole number from the command line, or null. */
function count(text: string | undefined, most: number): number | null {
  return text !== undefined && /^\d{1,5}$/.test(text) && Number(text) <= most ? Number(text) : null
}

function changeOf([what, ...values]: string[]): ((task: ServerBackupTask) => ServerBackupTask) | null {
  if (what === 'every') {
    const hours = count(values[0], 24 * 31)
    return hours === null ? null : (task) => {
          // Every so many hours instead of at a time of day; the rest as it was.
          const next: ServerBackupTask = { ...task, everyHours: hours }
          delete next.at
          return next
        }
  }
  if (what === 'at') {
    const time = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(values[0] ?? '')
    const zone = values[1] ?? 'UTC'
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: zone })
    } catch {
      return null
    }
    return time ? (task) => ({ ...task, at: { minutes: Number(time[1]) * 60 + Number(time[2]), zone } }) : null
  }
  if (what === 'check' && values.length === 1) {
    const percent = Number(values[0])
    if (!(CHECK_PERCENTS as readonly number[]).includes(percent)) return null
    return (task) => ({ ...task, checkPercent: percent })
  }
  if (what === 'keep' && values.length === 5) {
    const [last, daily, weekly, monthly, yearly] = values.map((value) => count(value, 10_000))
    if (last === null || daily === null || weekly === null || monthly === null || yearly === null) return null
    return (task) => ({ ...task, keep: { last, daily, weekly, monthly, yearly } })
  }
  return null
}

/** Where the running server is reached from its own container. */
function ownAddress(config: ServerConfig): string {
  const everywhere = config.host === '0.0.0.0' || config.host === '::' || config.host === ''
  return `ws://${everywhere ? '127.0.0.1' : config.host.includes(':') ? `[${config.host}]` : config.host}:${config.port}`
}

async function connect(config: ServerConfig, accounts: AccountStore, store: ServerBackupStore, code: string, password: string | undefined): Promise<number> {
  const grant: ServerGrant = { serverId: await accounts.serverId(), key: await store.makeKey() }
  if (password !== undefined) grant.password = password
  let connected: ServerConnected
  try {
    connected = await askWithInvite<ServerConnected>(ownAddress(config), grant.key, code, 'connect-server', { grant })
  } catch (error) {
    await store.notConnected()
    const reason = error instanceof Error ? error.message : String(error)
    // What a backup server before 1.1.2 says to anything but a vault.
    console.error(reason.includes('an invitation connects a vault') ? 'That backup server is too old to back up a whole server; update it first (mycel-backup 1.1.2 or later).' : reason)
    return 1
  }
  await store.connected(grant.key, { name: connected.name, version: connected.version, repository: connected.repository, connectedAt: Date.now() })
  print(`Connected to "${connected.name}" (backup server ${connected.version}). It backs up this whole server ${scheduleWords((await store.read()).task)}, the first time within a minute.`)
  print('')
  print(connected.again ? 'It was connected there before and carries on with the repository it had. Its password:' : 'The password of its repository:')
  print(`  ${connected.password}`)
  print('Keep it somewhere else than on these two machines: it opens the backups with restic, should the backup server itself be lost.')
  return 0
}

/** `mycel backup <command> …`; the exit code. */
export async function backup(config: ServerConfig, accounts: AccountStore, argv: string[]): Promise<number> {
  const [command, ...rest] = argv
  const store = new ServerBackupStore(config.dataDir)
  const stored = await store.read()
  const connected = stored.keyHash !== undefined
  switch (command) {
    case undefined:
    case 'status':
      for (const line of status(stored, Date.now())) print(line)
      return 0
    case 'connect':
      if (!rest[0]) break
      return connect(config, accounts, store, rest[0], rest[1])
    case 'now':
      if (!connected) {
        console.error('No backup server is connected: mycel backup connect <invitation>')
        return 1
      }
      await store.ask()
      print('Asked for: the backup server starts within a minute. "mycel backup status" shows how it went.')
      return 0
    case 'set': {
      const change = changeOf(rest)
      if (!change) break
      const task = await store.setTask(change)
      print(`Backed up ${scheduleWords(task)}; kept: ${keepWords(task.keep)}; checked: ${checkWords(checkPercent(task.checkPercent))}.${connected ? '' : ' No backup server is connected yet.'}`)
      return 0
    }
    case 'off':
      print((await store.off()) ? 'Ended: the backup server reads nothing of this server any more. The backups it has stay there.' : 'No backup server was connected.')
      return 0
    default:
      break
  }
  print(USAGE)
  return command === 'help' || command === '--help' ? 0 : 1
}
