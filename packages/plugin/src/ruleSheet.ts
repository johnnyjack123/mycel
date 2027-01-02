// Rules made at run time - marks in the file explorer by path, which no stylesheet file can know.
// Obsidian's plugin guidelines forbid adding style elements, so they go into a constructed stylesheet
// the document adopts: nothing is added to the page, and taking the sheet back leaves nothing behind.

import { log } from './log.js'

export class RuleSheet {
  private sheet: CSSStyleSheet | null = null
  private unsupported = false

  /** Without a document, the main window's - looked up only when a rule is set, never when built. */
  constructor(private readonly target?: Document) {}

  private get doc(): Document {
    // The file explorer is the main window's, whichever window has the focus.
    return this.target ?? window.document
  }

  /** Replaces every rule with `css`; empty clears them. Never throws: a mark is not worth stopping anything for. */
  set(css: string): void {
    if (css === '') {
      this.clear()
      return
    }
    const sheet = this.sheet ?? this.adopt()
    if (!sheet) return
    try {
      sheet.replaceSync(css)
    } catch (error) {
      log.warn('a stylesheet of the plugin was refused', error)
    }
  }

  /** How many rules the document has from here; null: none of them reached it. */
  get adopted(): number | null {
    return this.sheet && this.doc.adoptedStyleSheets.includes(this.sheet) ? this.sheet.cssRules.length : null
  }

  clear(): void {
    const sheet = this.sheet
    if (!sheet) return
    this.sheet = null
    this.doc.adoptedStyleSheets = this.doc.adoptedStyleSheets.filter((adopted) => adopted !== sheet)
  }

  private adopt(): CSSStyleSheet | null {
    if (this.unsupported) return null
    // The sheet must come from the document's own window, or the document refuses it.
    const view = this.doc.defaultView
    try {
      if (!view || !Array.isArray(this.doc.adoptedStyleSheets)) throw new Error('no adoptedStyleSheets')
      const sheet = new view.CSSStyleSheet()
      this.doc.adoptedStyleSheets = [...this.doc.adoptedStyleSheets, sheet]
      this.sheet = sheet
      return sheet
    } catch (error) {
      // An older system web view (iOS before 16.4): the explorer goes without its marks.
      this.unsupported = true
      log.warn('constructed stylesheets are not supported here: the file explorer shows no marks', error)
      return null
    }
  }
}
