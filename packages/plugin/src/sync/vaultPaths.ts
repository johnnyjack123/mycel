import { TFolder, type TAbstractFile, type Vault } from 'obsidian'
import { pathKey } from '@mycel/shared'

/**
 * What lies at `path` in the vault - or at a path Windows, macOS and most phones take for the same one: `plan.md`
 * where `Plan.md` lies, `notes/plan.md` in `Notes/`, the same letters composed otherwise (audit 2, L10). Obsidian
 * looks a path up by its letters, so every "is it free" took such a name for free. `except` is the one file that
 * may hold it - a file being renamed by its case alone.
 */
export function vaultFind(vault: Vault, path: string, except?: string): TAbstractFile | null {
  const exact = vault.getAbstractFileByPath(path)
  if (exact) return exact.path === except ? null : exact
  // A test's stand-in for Obsidian may have no root to walk from: the letters are all it can tell then.
  let here: TAbstractFile | null = typeof vault.getRoot === 'function' ? vault.getRoot() : null
  const segments = path.split('/')
  for (let n = 0; n < segments.length; n += 1) {
    if (!(here instanceof TFolder)) return null
    const key = pathKey(segments[n] as string)
    const last = n === segments.length - 1
    here = here.children.find((child) => pathKey(child.name) === key && !(last && child.path === except)) ?? null
  }
  return here
}

/** Whether `path` is taken in the vault, by its letters or as a case-insensitive device sees it. */
export function vaultHolds(vault: Vault, path: string, except?: string): boolean {
  return vaultFind(vault, path, except) !== null
}
