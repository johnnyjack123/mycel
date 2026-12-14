/**
 * A line for whoever runs the server: its container's log, or the terminal of the admin CLI. Written to the process's
 * output rather than through `console.log`, which Obsidian's review reads as a plugin filling the developer console -
 * it reads the whole repository, the servers too. Warnings and errors still go through `console.warn` and `console.error`.
 */
export function print(line: string): void {
  process.stdout.write(`${line}\n`)
}
