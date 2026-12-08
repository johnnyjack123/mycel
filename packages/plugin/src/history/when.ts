// When a version last changed, as every window that shows two of them says it (docs/MOVES.md, M8).

/** "changed 8.12.2026, 14:03", or that it is not known. */
export function changedText(at: number | null | undefined): string {
  if (at === null || at === undefined || !Number.isFinite(at) || at <= 0) return 'last change not known'
  return `changed ${new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`
}

/** How alike two versions are, for a person: "87 % alike", "identical", "different content". */
export function alikeText(alike: number | null, kind: 'note' | 'file'): string {
  if (alike === null) return 'not compared'
  if (kind === 'file') return alike === 1 ? 'identical' : 'different content'
  if (alike === 1) return 'identical'
  // 99.6 % is not identical, and must not read so.
  return `${Math.min(99, Math.round(alike * 100))} % alike`
}
