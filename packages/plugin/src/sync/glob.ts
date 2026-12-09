/**
 * Minimal glob support for the exclude list: `*` inside a path segment, `**`
 * across segments. Deliberately its own module with no Obsidian import, so it
 * can be tested outside the app.
 */
export function matchesGlob(path: string, pattern: string): boolean {
  // One pass, so `**` is never re-examined by the `*` rule and no placeholder
  // character has to be smuggled through the string.
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*|\*/g, (match) => (match === '**' ? '.*' : '[^/]*'))
  return new RegExp(`^${escaped}$`).test(path)
}

/**
 * The paths each exclusion keeps off the sync, in the order the exclusions are listed - for the settings, which say
 * why a file reaches no other device. A path several match is the first one's; an exclusion matching nothing is left
 * out.
 */
export function excludedBy(paths: readonly string[], patterns: readonly string[]): Array<{ pattern: string; paths: string[] }> {
  const groups = patterns.filter((pattern) => pattern.length > 0).map((pattern) => ({ pattern, paths: [] as string[] }))
  for (const path of paths) groups.find((group) => matchesGlob(path, group.pattern))?.paths.push(path)
  return groups.filter((group) => group.paths.length > 0).map((group) => ({ ...group, paths: group.paths.sort((a, b) => a.localeCompare(b)) }))
}
