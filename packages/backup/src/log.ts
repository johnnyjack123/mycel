// The backup server's log: what happened, to which vault and destination, with
// counts and ids. Never a note's text, a key or a password.

/**
 * A line on the process's output, for whoever runs the backup server: its container's log, or the terminal of its
 * commands. Not through `console.log`, which Obsidian's review reads as a plugin filling the developer console - it
 * reads the whole repository, this server too.
 */
export function print(line: string): void {
  process.stdout.write(`${line}\n`)
}

type Level = 'debug' | 'info' | 'warn' | 'error'

let quiet = false

/** Self-tests keep their own output readable. */
export function silence(on: boolean): void {
  quiet = on
}

function write(level: Level, message: string, error?: unknown): void {
  if (quiet && level !== 'error') return
  const line = `${new Date().toISOString()} ${level.padEnd(5)} ${message}`
  const detail = error instanceof Error ? ` - ${error.message}` : error !== undefined ? ` - ${String(error)}` : ''
  if (level === 'error' || level === 'warn') console.error(line + detail)
  else print(line + detail)
}

export const log = {
  debug: (message: string): void => {
    if (process.env.MYCEL_BACKUP_DEBUG === 'true') write('debug', message)
  },
  info: (message: string): void => write('info', message),
  warn: (message: string, error?: unknown): void => write('warn', message, error),
  error: (message: string, error?: unknown): void => write('error', message, error)
}
