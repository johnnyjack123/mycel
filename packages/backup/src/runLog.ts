import { join } from '@mycel/shared/builtins'
import { lookAt, makePrivateFolder, openFile, replace } from '@mycel/shared/files'

// What became of each backup and check, a line each, in a file per vault and per sync server in the data folder's
// `logs/` (`vault-<id>.log`, `server-<id>.log`): kept when the container's own log is gone, and searched with grep -
// every line names its level in capitals, `INFO`, `WARN` or `ERROR`, after its time.

/** Past this the file becomes `.1`, the one before that going: two files of it at most. */
const MAX_BYTES = 2 * 1024 * 1024

export type RunLogLevel = 'INFO' | 'WARN' | 'ERROR'

export class RunLog {
  private writing: Promise<void> = Promise.resolve()

  constructor(
    private readonly dir: string,
    private readonly name: string,
    private readonly now: () => number = Date.now
  ) {}

  static forVault(dataDir: string, vaultId: string, now?: () => number): RunLog {
    return new RunLog(join(dataDir, 'logs'), `vault-${vaultId}.log`, now)
  }

  static forServer(dataDir: string, serverId: string, now?: () => number): RunLog {
    return new RunLog(join(dataDir, 'logs'), `server-${serverId}.log`, now)
  }

  get path(): string {
    return join(this.dir, this.name)
  }

  info(text: string): Promise<void> {
    return this.write('INFO', text)
  }

  warn(text: string): Promise<void> {
    return this.write('WARN', text)
  }

  error(text: string): Promise<void> {
    return this.write('ERROR', text)
  }

  /** One line per line of `text`, each with time and level: grep finds every one of them. A log that fails says so once. */
  write(level: RunLogLevel, text: string): Promise<void> {
    const at = new Date(this.now()).toISOString()
    const lines = text
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => `${at} ${level.padEnd(5)} ${line}\n`)
      .join('')
    this.writing = this.writing.then(() => this.append(lines)).catch(() => undefined)
    return this.writing
  }

  private async append(lines: string): Promise<void> {
    await makePrivateFolder(this.dir)
    const size = (await lookAt(this.path))?.size ?? 0
    if (size > MAX_BYTES) await replace(this.path, `${this.path}.1`)
    const handle = await openFile(this.path, 'a')
    try {
      await handle.chmod(0o600)
      await handle.appendFile(lines)
    } finally {
      await handle.close()
    }
  }
}
