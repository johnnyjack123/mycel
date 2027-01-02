// A note merged without anyone choosing - two versions that met with nothing to tell
// which side changed what (joining a vault), or a change in the same place on two
// devices - is marked in the file explorer until the person has looked at it:
// "Compare versions" in its menu, then *Done* or *Apply* (the user, 2026-11-17). The
// merge may well be right; the mark only says it was made. A folder holding such a
// note gets a dot, so a closed folder does not hide it. As with the shared folders'
// marks (`FolderMarks`), a stylesheet names each by its path: the explorer's own
// elements are never touched, and a note the explorer draws later is marked as well.

import { iconAfter, quotedPath } from '../explorerMark.js'
import { RuleSheet } from '../ruleSheet.js'

// Lucide's "git-compare", as a mask the theme's accent fills.
const ICON =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='18' cy='18' r='3'/%3E%3Ccircle cx='6' cy='6' r='3'/%3E%3Cpath d='M13 6h3a2 2 0 0 1 2 2v7'/%3E%3Cpath d='M11 18H8a2 2 0 0 1-2-2V9'/%3E%3C/svg%3E\")"

/** Marked folders and notes named in the log, at most. */
const DESCRIBED_MAX = 3

/** The stylesheet marking these notes, and every folder above them. */
export function reviewMarkCss(paths: string[]): string {
  const notes = Array.from(new Set(paths)).sort()
  const folders = new Set<string>()
  for (const path of notes) {
    for (let slash = path.lastIndexOf('/'); slash > 0; slash = path.lastIndexOf('/', slash - 1)) folders.add(path.slice(0, slash))
  }
  const note = (path: string): string => iconAfter(`.nav-file-title[data-path=${quotedPath(path)}] .nav-file-title-content`, ICON, 'var(--text-accent)')
  const folder = (path: string): string => {
    const dot = `.nav-folder-title[data-path=${quotedPath(path)}] .nav-folder-title-content::before`
    return [
      `${dot}{content:'';display:inline-block;width:0.45em;height:0.45em;margin-inline-end:0.35em;vertical-align:0.1em;border-radius:50%;background-color:var(--text-accent)}`,
      // Held at arm's length, and pale in some themes: hardly seen on a phone.
      `.is-phone ${dot}{width:0.6em;height:0.6em;vertical-align:0.05em}`
    ].join('\n')
  }
  return [...notes.map(note), ...Array.from(folders).sort().map(folder)].join('\n')
}

export class ReviewMarks {
  private readonly sheet = new RuleSheet()
  private last = ''

  render(paths: string[]): void {
    const css = reviewMarkCss(paths)
    if (css === this.last) return
    this.last = css
    this.sheet.set(css)
  }

  /**
   * What became of the marks in the explorer as it is drawn now, for the log copied: on a phone there were none, with
   * nothing in the log that said why (1.2.3). Never throws.
   */
  describe(doc: Document = window.document): string {
    if (this.last === '') return 'no note to compare is marked in the file explorer'
    const rules = this.sheet.adopted
    const shown: string[] = []
    try {
      for (const el of Array.from(doc.querySelectorAll<HTMLElement>('.nav-folder-title, .nav-file-title'))) {
        const path = el.getAttribute('data-path')
        if (path === null || !this.last.includes(`[data-path=${quotedPath(path)}]`)) continue
        const folder = el.classList.contains('nav-folder-title')
        const title = el.querySelector(folder ? '.nav-folder-title-content' : '.nav-file-title-content')
        const style = title ? doc.defaultView?.getComputedStyle(title, folder ? '::before' : '::after') : undefined
        shown.push(`${path}: ${style ? `content ${style.content}, ${style.display}, ${style.width} x ${style.height}, ${style.backgroundColor}` : 'no title'}`)
        if (shown.length === DESCRIBED_MAX) break
      }
    } catch (error) {
      shown.push(`not readable: ${String(error)}`)
    }
    return `marks in the file explorer: ${rules === null ? 'not in the document' : `${rules} rules in the document`}; ${shown.length > 0 ? shown.join('; ') : 'none of what they mark is drawn now'}`
  }

  destroy(): void {
    this.sheet.clear()
    this.last = ''
  }
}
