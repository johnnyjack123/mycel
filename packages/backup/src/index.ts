// The backup server, as the image runs it, and its operator's commands.
//
//   mycel-backup                     run: register at the sync server, back up on schedule and on request
//   mycel-backup invite [label]      a one-time invitation for one person to connect one vault
//   mycel-backup status              whether it reaches the sync server, and which invitations it answers
//   mycel-backup check               try the way to the sync server's relay from here, now, step by step
//   mycel-backup invites             the invitations not used yet
//   mycel-backup revoke <id>         withdraw an invitation
//   mycel-backup vaults              the vaults connected
//   mycel-backup disconnect <vault>  forget a vault: it is backed up no more
//   mycel-backup server-…            a whole sync server: its backups and checks, restoring one (docs/SERVERBACKUP.md)
//
// Settings come from the environment; see docs/BACKUP.md.
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout } from 'node:timers'
import { isHexId } from '@mycel/shared'
import pkg from '../package.json' with { type: 'json' }
import { backupRouteKeys } from '@mycel/shared/crypto'
import { OWN_FOLDER, removeTree, writableFolder, writeWhole } from '@mycel/shared/files'
import { NEVER_IN_DATA, REPOSITORIES, openDataFolder, openRepositories } from './folders.js'
import { Invites } from './invites.js'
import { log, print } from './log.js'
import { allowedHosts } from './network.js'
import { RESTIC_HOST, startBackupServer } from './server.js'
import { checkServerWhole, disconnectServer, listServers, restoreServer, serverStates, type ListedServer } from './servers.js'
import { Restic } from './restic.js'
import { checkRelay } from './probe.js'
import { listVaults } from './service.js'
import { STATUS_EVERY_MS, readStatus, type ServerStatus } from './status.js'

const env = process.env
const dataDir = env.MYCEL_BACKUP_DATA ?? '/data'

const USAGE = `usage:
  mycel-backup                     run the backup server
  mycel-backup invite [label]      a one-time invitation for one person to connect one vault (valid 7 days)
  mycel-backup status              whether it reaches the sync server, and which invitations it answers
  mycel-backup check               try the way to the sync server's relay from here, now, step by step
  mycel-backup invites             the invitations not used yet
  mycel-backup revoke <id>         withdraw an invitation
  mycel-backup vaults              the vaults connected: whose, which, their folders, the last backup
  mycel-backup disconnect <vault>  forget a vault - its repository and decrypted copy stay

a whole sync server, connected there with "mycel backup connect <invitation>":
  mycel-backup server-backups      its backups, the newest last, and how its checks went
  mycel-backup server-check        read all of its repository, restore the newest backup beside it and look at it
  mycel-backup server-restore <id> lay one out, to put into the sync server's data folder
  mycel-backup server-confirm      much vanished and that is right: let go of old backups again
  mycel-backup server-disconnect   forget it - its repository stays`

const day = (ms: number): string => new Date(ms).toISOString().slice(0, 16).replace('T', ' ')

/** How long `invite` waits for the running backup server to take it up and register it. */
const INVITE_WAIT_MS = 20_000

/** Whether the running backup server reaches the sync server, as its status says. */
function describeStatus(status: ServerStatus | null): string[] {
  if (!status) return ['The backup server has not run with this data folder yet - is it started, with this folder mounted?']
  const lines = [`backup server ${status.version} (this command: ${pkg.version})`, `sync server: ${status.server}`]
  const age = Date.now() - status.updatedAt
  if (age > 3 * STATUS_EVERY_MS) lines.push(`status from ${day(status.updatedAt)} - the backup server does not seem to run now`)
  if (status.connected) lines.push(`connected since ${day(status.since)}; the relay answers ${status.registered.length} route(s) for it`)
  else if (status.error) lines.push(`NOT connected since ${day(status.since)}: ${status.error}`)
  else lines.push('not connected: it connects only while it has an invitation or a vault to answer')
  return lines
}

/** The whole sync server's last backup, for `status` and `server-backups`. */
function describeServer(server: ListedServer): string[] {
  const lines = [`sync server ${server.serverId}  connected ${day(server.connectedAt)}  encrypted/server-${server.serverId}`]
  if (server.lastAt === null) lines.push('  no backup yet')
  else if (server.ok) lines.push(`  last backup ${day(server.lastAt)} ok`)
  else lines.push(`  last backup ${day(server.lastAt)} FAILED: ${server.error ?? 'no reason kept'}`, `  last good one ${server.goodAt === null ? 'none' : day(server.goodAt)}`)
  if (server.held) lines.push(`  NO EARLIER BACKUP IS LET GO OF: ${server.held}`)
  const { structure, data, state, full } = server.checks
  const outcome = (check: { ok: boolean; error?: string }): string => (check.ok ? 'ok' : `FAILED - ${check.error ?? 'see the log'}`)
  if (structure) lines.push(`  repository checked ${day(structure.at)}: ${outcome(structure)}`)
  if (data) {
    const round = data.lastRound ? `; all of it read from ${day(data.lastRound.from)} to ${day(data.lastRound.to)}` : `; the first round has read ${data.ok ? data.part : data.part - 1} of ${data.parts} parts`
    lines.push(`  data read in full ${day(data.at)}, part ${data.part} of ${data.parts}: ${outcome(data)}${round}`)
  }
  if (state) lines.push(`  server data looked at ${day(state.at)} (${state.whole ? 'all of it' : 'what changed'}): ${state.errors} damaged, ${state.warnings} warning(s)`)
  lines.push(full ? `  full check ${day(full.at)}: ${outcome(full)}` : '  no full check yet: mycel-backup server-check')
  lines.push(`  log: ${server.logFile}`)
  return lines
}

const COPYING = [
  'To restore it, on the machine of the sync server:',
  '  1. docker compose stop mycel',
  '  2. copy that folder "restore", as it is, into the server\'s data folder: data/restore',
  '  3. docker compose start mycel, and look at the log: it checks every file, moves what it has to',
  '     data/before-restore-<time>, and starts with the restored state',
  'Each device then says the server lost data and asks what to do (docs/SERVERBACKUP.md).'
]

/** `server-backups`, `server-restore`, `server-confirm`, `server-disconnect`. */
async function wholeServer(command: string, args: string[]): Promise<number> {
  const servers = await listServers(dataDir)
  const named = args.find((arg) => servers.some((server) => server.serverId === arg))
  if (servers.length === 0) {
    console.error('no sync server is connected whole: make an invitation here ("mycel-backup invite"), and on the sync server: mycel backup connect <invitation>')
    return 1
  }
  if (servers.length > 1 && !named) {
    console.error('more than one sync server is connected; name one after the command:')
    for (const server of servers) console.error(`  ${server.serverId}`)
    return 1
  }
  const server = servers.find((candidate) => candidate.serverId === named) ?? servers[0]
  const encryptedRoot = env.MYCEL_BACKUP_ENCRYPTED ?? '/encrypted'
  const restic = new Restic(env.MYCEL_RESTIC ?? 'restic', join(dataDir, 'restic-cache'), RESTIC_HOST)
  if (command === 'server-restore' || command === 'server-check') openRepositories(encryptedRoot)
  switch (command) {
    case 'server-backups': {
      for (const line of describeServer(server)) print(line)
      const states = await serverStates(restic, dataDir, encryptedRoot, server.serverId)
      for (const state of states) print(`  ${state.id.slice(0, 8)}  ${day(Date.parse(state.time))} UTC`)
      print(states.length === 0 ? '  none to restore yet' : '"mycel-backup server-restore <id>" lays one out.')
      return 0
    }
    case 'server-restore': {
      const snapshot = args.find((arg) => arg !== named)
      if (!snapshot) {
        console.error('usage: mycel-backup server-restore <id>   (see: mycel-backup server-backups)')
        return 1
      }
      const restored = await restoreServer(restic, dataDir, encryptedRoot, server.serverId, snapshot)
      print(`The sync server as it was on ${day(restored.takenAt)} UTC, ${restored.files} file(s), lies in`)
      print(`  ${restored.folder}`)
      for (const line of COPYING) print(line)
      return 0
    }
    case 'server-check': {
      print('Reading the whole repository, then restoring the newest backup beside it - this takes as long as reading the server twice.')
      const checked = await checkServerWhole(restic, dataDir, encryptedRoot, server.serverId)
      for (const finding of checked.findings.slice(0, 50)) print(`  ${finding.level === 'error' ? 'DAMAGED' : 'note'}  ${finding.path} ${finding.what}`)
      if (checked.ok) print(`All of it reads as it was stored, and backup ${checked.snapshot?.slice(0, 8) ?? ''} restores whole: ${checked.rooms ?? 0} room(s), ${checked.files ?? 0} file(s).`)
      else print(`FAILED: ${checked.error ?? 'see the log'}`)
      print(`The log says more: ${server.logFile}`)
      return checked.ok ? 0 : 1
    }
    case 'server-confirm':
      await writeWhole(join(dataDir, 'servers', server.serverId, 'confirmed'), '')
      print('Confirmed: from its next backup on, earlier ones are let go of as the schedule says.')
      return 0
    default: {
      const password = await disconnectServer(dataDir, server.serverId)
      print(`${server.serverId} is disconnected: its key and copy are gone. Its backups stay in encrypted/server-${server.serverId}, with the password`)
      print(`  ${password}`)
      print('"mycel backup off" on the sync server ends the key there.')
      return 0
    }
  }
}

/** What to try when the backup server runs on the same host as the sync server, or does not reach it. */
const SAME_HOST = [
  'On the same host as the sync server, a container often reaches neither its public address nor its LAN',
  'address. What works:',
  '  - both compose files in one folder (one compose project, one network): ws://mycel:1234',
  '  - or "network_mode: host" for the backup server in docker-compose.backup.yml: ws://127.0.0.1:1234',
  'ws://, not wss://, on the sync server\'s own port; wss:// is for an address with TLS in front of it.',
  'A reverse proxy must pass WebSocket upgrades on /relay. "mycel-backup check" tries it again.'
]

/** Why an invitation is not answered yet, and what to look at. */
function diagnose(status: ServerStatus | null): string[] {
  const lines = describeStatus(status)
  if (status && !status.connected && status.error) lines.push(...SAME_HOST)
  lines.push('mycel-backup status shows it again; the log has every attempt.')
  return lines
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv
  // The backup server itself opens its folders below, where one that cannot be written is explained.
  if (command && !['run', 'help', '--help'].includes(command)) openDataFolder(dataDir)
  const invites = new Invites(dataDir)
  switch (command) {
    case 'invite': {
      const label = rest.join(' ')
      const { code, invite } = await invites.create(label)
      print(`Invitation${label ? ` for ${label}` : ''}, valid until ${day(invite.expiresAt)}, once:`)
      print(`  ${code}`)
      print('For a vault, in Obsidian: Settings -> Mycel -> Backups -> Connect a backup server, with this invitation.')
      print('For the whole sync server, on its machine: docker compose exec mycel mycel backup connect <invitation>')
      print('Whoever enters it connects a vault of theirs to this backup server; pass it on as you would a password.')
      // The running backup server takes it up from the data folder and registers it at the sync server; wait for that.
      const routeId = (await backupRouteKeys(Invites.secretOf(invite))).routeId
      const deadline = Date.now() + INVITE_WAIT_MS
      let status = await readStatus(dataDir)
      while (!status?.registered.includes(routeId) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 500))
        status = await readStatus(dataDir)
      }
      if (status?.registered.includes(routeId)) {
        print(`The backup server answers it at ${status.server} - it can be used now.`)
        return 0
      }
      print('')
      print('BUT: the backup server does not answer it at the sync server yet, so connecting with it fails now.')
      for (const line of diagnose(status)) print(`  ${line}`)
      return 0
    }
    case 'check': {
      // From this container, now, whatever the running backup server last saw.
      const server = env.MYCEL_SERVER?.trim() ?? ''
      print(`backup server ${pkg.version}, sync server: ${server || '(MYCEL_SERVER is not set)'}`)
      if (!server) return 1
      const checked = await checkRelay(server)
      for (const line of checked.lines) print(`  ${line}`)
      if (checked.ok) {
        print('The relay takes this backup server at that address. If "status" still says NOT connected, the running')
        print('backup server has another address or is older: docker compose up -d after changing .env or pulling.')
        return 0
      }
      for (const line of SAME_HOST) print(line)
      return 1
    }
    case 'status': {
      const status = await readStatus(dataDir)
      for (const line of describeStatus(status)) print(line)
      const open = await invites.open()
      print(`invitations waiting: ${open.length}`)
      for (const invite of open) {
        const routeId = status?.invites[invite.id]
        const answered = routeId !== undefined && status?.registered.includes(routeId) === true
        print(`  ${invite.id}  ${invite.label || '-'}  valid until ${day(invite.expiresAt)}  ${answered ? 'answered' : 'NOT answered'}`)
      }
      print(`vaults connected: ${(await listVaults(dataDir)).length}`)
      for (const server of await listServers(dataDir)) for (const line of describeServer(server)) print(line)
      return 0
    }
    case 'invites': {
      const open = await invites.open()
      if (open.length === 0) print('no invitation waits')
      for (const invite of open) print(`${invite.id}  ${invite.label || '-'}  made ${day(invite.createdAt)}  valid until ${day(invite.expiresAt)}`)
      return 0
    }
    case 'revoke': {
      const id = rest[0] ?? ''
      const removed = await invites.remove(id)
      print(removed ? `invitation ${id} withdrawn` : `no invitation ${id}`)
      return removed ? 0 : 1
    }
    case 'vaults': {
      const vaults = await listVaults(dataDir)
      if (vaults.length === 0) print('no vault is connected')
      for (const vault of vaults) {
        const last = vault.lastRun ? `last backup ${day(vault.lastRun.at)} ${vault.lastRun.ok ? 'ok' : 'failed'}` : 'no backup yet'
        print(`${vault.vaultId}  "${vault.vaultName}" of ${vault.accountName || '?'} (account ${vault.accountId})  invitation ${vault.label || '-'}  connected ${day(vault.pairedAt)}  ${last}`)
        // The decrypted copy is there only while the vault's task keeps one; a cloud repository is not here at all.
        print(`    encrypted/${vault.vaultId}  decrypted/${vault.decryptedFolder}`)
      }
      return 0
    }
    case 'disconnect': {
      const vaultId = rest[0] ?? ''
      if (!isHexId(vaultId)) {
        console.error('usage: mycel-backup disconnect <vaultId>   (see: mycel-backup vaults)')
        return 1
      }
      // The running backup server notices its folder gone within seconds.
      await removeTree(join(dataDir, 'vaults', vaultId))
      print(`${vaultId} is disconnected: its keys and cache are gone, its repository and decrypted copy stay.`)
      return 0
    }
    case 'server-backups':
    case 'server-check':
    case 'server-restore':
    case 'server-confirm':
    case 'server-disconnect':
      return wholeServer(command, rest)
    case undefined:
    case 'run':
      break
    default:
      print(USAGE)
      return command === 'help' || command === '--help' ? 0 : 1
  }

  const server = env.MYCEL_SERVER?.trim()
  if (!server) {
    console.error('MYCEL_SERVER is not set: the sync server, e.g. wss://sync.example.com')
    return 1
  }
  if (!/^(wss?|https?):\/\/[^/\s]+/i.test(server)) {
    console.error(`MYCEL_SERVER is "${server}": give it with its scheme, e.g. wss://sync.example.com or ws://192.168.1.10:1234`)
    return 1
  }
  // The image's entrypoint hands the folder over; started as another user, nobody did.
  const unwritable = await writableFolder(dataDir, OWN_FOLDER, NEVER_IN_DATA)
  if (unwritable) {
    console.error(
      `${unwritable}. The image hands ${dataDir} to PUID:PGID by itself - unless it is started as another user ("user:" in compose): then give the folder to that user (chown -R <uid>:<gid> <folder>), or leave "user:" out.`
    )
    return 1
  }
  const encryptedRoot = env.MYCEL_BACKUP_ENCRYPTED ?? '/encrypted'
  const decryptedRoot = env.MYCEL_BACKUP_DECRYPTED ?? '/decrypted'
  // Not fatal: a vault backing up to a cloud needs neither, and a device setting up a task hears the same.
  for (const [folder, perms, what] of [
    [encryptedRoot, REPOSITORIES, 'repositories on this backup server'],
    [decryptedRoot, OWN_FOLDER, 'decrypted copies']
  ] as const) {
    const problem = await writableFolder(folder, perms)
    if (problem) log.warn(`${problem} - no ${what} until it can`)
  }
  const running = await startBackupServer({
    server,
    dataDir,
    encryptedRoot,
    decryptedRoot,
    workDir: env.MYCEL_BACKUP_WORK ?? (process.platform === 'linux' ? '/run/mycel-backup' : join(tmpdir(), 'mycel-backup')),
    resticBinary: env.MYCEL_RESTIC ?? 'restic',
    allowHosts: allowedHosts(env.MYCEL_BACKUP_ALLOW_HOSTS),
    name: env.MYCEL_BACKUP_NAME ?? hostname(),
    version: pkg.version
  })
  const vaults = running.service.pairings().length
  const servers = running.servers.connected.length
  log.info(`backup server ${pkg.version} for ${server}, ${vaults} vault(s) connected${servers > 0 ? ', and the whole server' : ''}`)
  if (vaults === 0 && servers === 0) log.info('to connect a vault, make an invitation: mycel-backup invite <name>')
  await new Promise<void>((resolve) => {
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => resolve())
  })
  log.info('stopping; waiting for a backup under way')
  await running.close()
  return 0
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    log.error('the backup server stopped', error)
    process.exit(1)
  }
)
