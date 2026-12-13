import { StateField, type EditorState, type Extension, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { pictureType } from '../core/pictures.js'

// Pictures a note embeds (L5, 1.0.10), shown below the line that names them: `![[pic.png]]` as Obsidian writes it, and
// `![alt](pic.png)` with a path in the share. Only from the share's own files - a picture from anywhere else would tell
// a stranger's server who reads the note, and the page's policy loads none.

/**
 * A picture's address for an `<img>` - a `blob:` one made here -, null when the share has no such file. Given at once
 * once it was made: printing draws every line in one go, and a picture still on its way would print as its name.
 */
export type PictureResolver = (target: string) => Promise<string> | string | null

const WIKI = /!\[\[([^\]\n]+)\]\]/g
const MARKDOWN = /!\[[^\]\n]*\]\(<?([^)\s>]+)>?(?:\s+"[^"\n]*")?\)/g

/** Every picture a note embeds, each once. */
export function picturesIn(text: string): string[] {
  const found = new Set<string>()
  for (const line of text.split(/\r?\n/)) if (line.includes('![')) for (const target of embedsIn(line)) found.add(target)
  return Array.from(found)
}

/** The pictures a line embeds, as written: the target without its size or heading. */
export function embedsIn(line: string): string[] {
  const found: string[] = []
  for (const match of line.matchAll(WIKI)) found.push(match[1].split('|')[0].split('#')[0].trim())
  for (const match of line.matchAll(MARKDOWN)) {
    const target = match[1]
    // An address with a scheme is someone's server: never asked.
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue
    try {
      found.push(decodeURIComponent(target))
    } catch {
      found.push(target)
    }
  }
  return found.filter((target) => target !== '' && pictureType(target) !== null)
}

/** The width an embed asks for, as Obsidian writes it: `![[pic.png|300]]`, `![[pic.png|300x200]]`, `![alt|300](pic.png)`. */
export function embedWidth(written: string): number | null {
  const size = /\|\s*(\d{1,4})(?:\s*x\s*\d{1,4})?\s*(?:\]\]|\]\()/.exec(written)
  return size ? Number(size[1]) : null
}

/** A picture of the share, where an embed names it: below the line in the source view, in its place in the preview. */
export class PictureWidget extends WidgetType {
  constructor(
    readonly target: string,
    private readonly resolve: PictureResolver,
    readonly width: number | null = null
  ) {
    super()
  }

  eq(other: PictureWidget): boolean {
    return other.target === this.target && other.width === this.width
  }

  toDOM(): HTMLElement {
    const box = document.createElement('div')
    box.className = 'mycel-embed'
    const shown = this.resolve(this.target)
    if (!shown) {
      box.classList.add('mycel-embed-missing')
      box.textContent = `${this.target} - not in this share`
      return box
    }
    const show = (address: string): void => {
      const image = document.createElement('img')
      image.alt = this.target
      if (this.width !== null) image.width = this.width
      image.src = address
      box.replaceChildren(image)
    }
    if (typeof shown === 'string') {
      show(shown)
      return box
    }
    box.textContent = `Loading ${this.target}…`
    shown.then(
      show,
      (error: unknown) => {
        box.classList.add('mycel-embed-missing')
        box.textContent = `${this.target} - ${error instanceof Error ? error.message : String(error)}`
      }
    )
    return box
  }

  ignoreEvent(): boolean {
    return true
  }
}

function decorate(state: EditorState, resolve: PictureResolver): DecorationSet {
  const ranges: Array<Range<Decoration>> = []
  for (let number = 1; number <= state.doc.lines; number += 1) {
    const line = state.doc.line(number)
    if (!line.text.includes('![')) continue
    for (const target of embedsIn(line.text)) {
      ranges.push(Decoration.widget({ widget: new PictureWidget(target, resolve), block: true, side: 1 }).range(line.to))
    }
  }
  return Decoration.set(ranges, true)
}

/** The pictures of a note below the lines that embed them; block widgets come from a state field, as CodeMirror wants. */
export function pictureEmbeds(resolve: PictureResolver): Extension {
  return StateField.define<DecorationSet>({
    create: (state) => decorate(state, resolve),
    update: (value, transaction) => (transaction.docChanged ? decorate(transaction.state, resolve) : value),
    provide: (field) => EditorView.decorations.from(field)
  })
}
