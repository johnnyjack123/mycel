import { syntaxTree } from '@codemirror/language'
import { StateEffect, StateField, type EditorState, type Extension, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import type { SyntaxNode, SyntaxNodeRef } from '@lezer/common'
import { PictureWidget, embedWidth, embedsIn, type PictureResolver } from './embeds.js'
import { renderMath } from './math.js'

// The live preview and the reading view of a link's page (1.0.17, the user's choice): a note looks as in Obsidian. The
// marks of Markdown are hidden - in the live preview except where the cursor is, so what is being typed shows as typed;
// when reading, everywhere - and what Markdown draws (a table, a formula, a checkbox, a rule, a picture, a callout's
// title, the properties) is drawn instead, all with the DOM's own methods: nothing of a note is ever read as HTML.

export type PreviewMode = 'live' | 'reading'

/** What the preview needs of the page around it. */
export interface PreviewHost {
  /** The share's pictures; none are shown without. */
  pictures?: PictureResolver
  /** Whether a link to a note names one of this share: drawn as a link, else as one that leads nowhere. */
  hasNote?: (target: string) => boolean
  /** Opens the note a link names. */
  openNote?: (target: string) => void
  /** Whether the guest may tick a checkbox: a link that may only read may not. */
  mayEdit: boolean
}

/** Addresses a link may open: the web's and mail's, never `javascript:`, `data:` or a file. */
export function safeAddress(address: string): string | null {
  const trimmed = address.trim()
  return /^(https?:|mailto:)/i.test(trimmed) ? trimmed : null
}

/** A link's target that names no scheme is a note of the share - `[x](Other%20note.md)` as Obsidian writes one. */
function noteTarget(address: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(address) || address.startsWith('#') || address === '') return null
  try {
    return decodeURIComponent(address)
  } catch {
    return address
  }
}

class BulletWidget extends WidgetType {
  eq(): boolean {
    return true
  }

  toDOM(): HTMLElement {
    const bullet = document.createElement('span')
    bullet.className = 'mycel-bullet'
    bullet.textContent = '•'
    return bullet
  }
}

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly enabled: boolean
  ) {
    super()
  }

  eq(other: CheckboxWidget): boolean {
    return other.checked === this.checked && other.enabled === this.enabled
  }

  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.className = 'mycel-task'
    box.checked = this.checked
    box.disabled = !this.enabled
    box.setAttribute('aria-label', this.checked ? 'Done' : 'Not done')
    box.addEventListener('mousedown', (event) => {
      event.preventDefault()
      if (!this.enabled) return
      // Where the checkbox stands now - the text may have moved since it was drawn.
      const at = view.posAtDOM(box)
      const marker = view.state.sliceDoc(at, at + 3)
      if (!/^\[[ xX]\]$/.test(marker)) return
      view.dispatch({ changes: { from: at + 1, to: at + 2, insert: marker[1] === ' ' ? 'x' : ' ' } })
    })
    return box
  }

  ignoreEvent(): boolean {
    return true
  }
}

class RuleWidget extends WidgetType {
  eq(): boolean {
    return true
  }

  toDOM(): HTMLElement {
    const rule = document.createElement('span')
    rule.className = 'mycel-hr'
    return rule
  }
}

class MathWidget extends WidgetType {
  constructor(
    readonly tex: string,
    readonly display: boolean,
    readonly host: PreviewHost
  ) {
    super()
  }

  eq(other: MathWidget): boolean {
    return other.tex === this.tex && other.display === this.display
  }

  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement(this.display ? 'div' : 'span')
    box.className = this.display ? 'mycel-math mycel-math-display' : 'mycel-math'
    renderMath(this.tex, box, this.display)
    editOnClick(box, view, this.host)
    return box
  }

  ignoreEvent(): boolean {
    return true
  }
}

/** Opens what a link drawn by the preview leads to - an address in a new tab, a note of the share in the page. */
function followLink(link: HTMLElement, host: PreviewHost): void {
  const href = link.dataset.mycelHref
  if (href && safeAddress(href)) window.open(href, '_blank', 'noopener,noreferrer')
  else if (link.dataset.mycelNote && host.openNote) host.openNote(link.dataset.mycelNote)
}

/** The link drawn by the preview an event happened on, if any. */
function linkAt(event: Event, within: Element): HTMLElement | null {
  if (!(event.target instanceof Element)) return null
  const link = event.target.closest<HTMLElement>('[data-mycel-href], [data-mycel-note]')
  return link && within.contains(link) ? link : null
}

/**
 * A click on something drawn in place of its text puts the cursor there, which shows the text to edit - a link in it
 * opens instead. Such widgets keep their events from the editor, so they handle the link themselves.
 */
function editOnClick(element: HTMLElement, view: EditorView, host: PreviewHost): void {
  element.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return
    const link = linkAt(event, element)
    if (link) {
      event.preventDefault()
      followLink(link, host)
      return
    }
    if (!view.state.facet(EditorView.editable)) return
    event.preventDefault()
    const at = view.posAtDOM(element)
    view.dispatch({ selection: { anchor: at } })
    view.focus()
  })
}

/** A table's cells, each the inline Markdown it holds, and its columns' alignment. */
interface TableModel {
  head: InlinePart[][]
  rows: InlinePart[][][]
  align: Array<'left' | 'center' | 'right' | null>
}

/** Inline Markdown made into a tree the DOM is built from - a table's cell, a callout's title. */
type InlinePart =
  | { kind: 'text'; text: string }
  | { kind: 'wrap'; tag: 'strong' | 'em' | 's' | 'mark'; parts: InlinePart[] }
  | { kind: 'code'; text: string }
  | { kind: 'link'; href: string | null; note: string | null; parts: InlinePart[] }
  | { kind: 'math'; tex: string }

const WRAPS: Record<string, 'strong' | 'em' | 's' | 'mark'> = { StrongEmphasis: 'strong', Emphasis: 'em', Strikethrough: 's', Highlight: 'mark' }
const MARKS = new Set(['EmphasisMark', 'StrikethroughMark', 'HighlightMark', 'CodeMark', 'LinkMark', 'WikilinkMark', 'MathMark', 'URL', 'LinkTitle', 'LinkLabel'])

/** The inline Markdown between `from` and `to` under `node`, as parts. */
function inlineParts(state: EditorState, node: SyntaxNode, from: number, to: number): InlinePart[] {
  const parts: InlinePart[] = []
  let at = from
  const text = (end: number): void => {
    if (end > at) parts.push({ kind: 'text', text: state.sliceDoc(at, end) })
  }
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.to <= from || child.from >= to) continue
    text(child.from)
    at = child.to
    const wrap = WRAPS[child.name]
    if (wrap) parts.push({ kind: 'wrap', tag: wrap, parts: inlineParts(state, child, child.from, child.to) })
    else if (child.name === 'InlineCode') parts.push({ kind: 'code', text: innerText(state, child) })
    else if (child.name === 'InlineMath') parts.push({ kind: 'math', tex: innerText(state, child) })
    else if (child.name === 'Link') {
      const marks = child.getChildren('LinkMark')
      const url = child.getChild('URL')
      const address = url ? state.sliceDoc(url.from, url.to) : ''
      const inner = marks.length >= 2 ? inlineParts(state, child, marks[0].to, marks[1].from) : [{ kind: 'text' as const, text: state.sliceDoc(child.from, child.to) }]
      parts.push({ kind: 'link', href: safeAddress(address), note: noteTarget(address), parts: inner })
    } else if (child.name === 'Wikilink') {
      const { target, shown } = wikilink(state.sliceDoc(child.from + 2, child.to - 2))
      parts.push({ kind: 'link', href: null, note: target, parts: [{ kind: 'text', text: shown }] })
    } else if (child.name === 'URL' || child.name === 'Autolink') {
      const address = state.sliceDoc(child.from, child.to).replace(/^<|>$/g, '')
      parts.push({ kind: 'link', href: safeAddress(address), note: null, parts: [{ kind: 'text', text: address }] })
    } else if (MARKS.has(child.name)) {
      // A mark of its own: left out.
    } else if (child.name === 'Escape') parts.push({ kind: 'text', text: state.sliceDoc(child.from + 1, child.to) })
    else parts.push({ kind: 'text', text: state.sliceDoc(child.from, child.to) })
  }
  text(to)
  return parts
}

/** A node's text without the marks at its ends (`` `code` ``, `$x$`). */
function innerText(state: EditorState, node: SyntaxNode): string {
  const marks = node.getChildren(node.name === 'InlineMath' ? 'MathMark' : 'CodeMark')
  const from = marks.length > 0 ? marks[0].to : node.from
  const to = marks.length > 1 ? marks[marks.length - 1].from : node.to
  return state.sliceDoc(from, to)
}

/** A wikilink's target and what it shows: the alias after `|`, else the target, its heading after `>` as Obsidian does. */
function wikilink(inner: string): { target: string; shown: string } {
  const bar = inner.indexOf('|')
  const target = (bar < 0 ? inner : inner.slice(0, bar)).trim()
  const shown = bar < 0 ? target.replace('#', ' > ') : inner.slice(bar + 1).trim()
  return { target, shown: shown || target }
}

function buildParts(parts: InlinePart[], into: HTMLElement, host: PreviewHost): void {
  for (const part of parts) {
    if (part.kind === 'text') into.append(document.createTextNode(part.text))
    else if (part.kind === 'code') {
      const code = document.createElement('code')
      code.className = 'mycel-code'
      code.textContent = part.text
      into.append(code)
    } else if (part.kind === 'math') {
      const math = document.createElement('span')
      math.className = 'mycel-math'
      renderMath(part.tex, math, false)
      into.append(math)
    } else if (part.kind === 'wrap') {
      const wrap = document.createElement(part.tag)
      buildParts(part.parts, wrap, host)
      into.append(wrap)
    } else {
      const link = document.createElement('span')
      link.className = 'mycel-link-rendered'
      if (part.href) link.dataset.mycelHref = part.href
      else if (part.note) {
        link.dataset.mycelNote = part.note
        if (host.hasNote && !host.hasNote(part.note)) link.classList.add('mycel-unresolved')
      }
      buildParts(part.parts, link, host)
      into.append(link)
    }
  }
}

class TableWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly model: TableModel,
    readonly host: PreviewHost
  ) {
    super()
  }

  eq(other: TableWidget): boolean {
    return other.source === this.source
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = 'mycel-table-wrap'
    const table = document.createElement('table')
    table.className = 'mycel-table'
    const cell = (tag: 'th' | 'td', parts: InlinePart[], column: number): HTMLElement => {
      const element = document.createElement(tag)
      const align = this.model.align[column]
      if (align) element.className = `mycel-align-${align}`
      buildParts(parts, element, this.host)
      return element
    }
    const head = document.createElement('thead')
    const headRow = document.createElement('tr')
    this.model.head.forEach((parts, column) => headRow.append(cell('th', parts, column)))
    head.append(headRow)
    const body = document.createElement('tbody')
    for (const row of this.model.rows) {
      const line = document.createElement('tr')
      for (let column = 0; column < this.model.head.length; column += 1) line.append(cell('td', row[column] ?? [], column))
      body.append(line)
    }
    table.append(head, body)
    wrap.append(table)
    editOnClick(wrap, view, this.host)
    return wrap
  }

  ignoreEvent(): boolean {
    return true
  }
}

function tableModel(state: EditorState, table: SyntaxNode): TableModel {
  const cellsOf = (row: SyntaxNode): InlinePart[][] => row.getChildren('TableCell').map((cell) => inlineParts(state, cell, cell.from, cell.to))
  const header = table.getChild('TableHeader')
  const delimiter = table.getChild('TableDelimiter')
  const align = delimiter
    ? state
        .sliceDoc(delimiter.from, delimiter.to)
        .replace(/^\s*\|/, '')
        .replace(/\|\s*$/, '')
        .split('|')
        .map((spec) => {
          const trimmed = spec.trim()
          if (trimmed.startsWith(':') && trimmed.endsWith(':')) return 'center' as const
          if (trimmed.endsWith(':')) return 'right' as const
          if (trimmed.startsWith(':')) return 'left' as const
          return null
        })
    : []
  return { head: header ? cellsOf(header) : [], rows: table.getChildren('TableRow').map(cellsOf), align }
}

/** The properties at the top of a note, as a list of keys and what they hold. */
class PropertiesWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly host: PreviewHost
  ) {
    super()
  }

  eq(other: PropertiesWidget): boolean {
    return other.source === this.source
  }

  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('div')
    box.className = 'mycel-properties'
    const lines = this.source.split('\n').slice(1, -1)
    let key: HTMLElement | null = null
    let value: HTMLElement | null = null
    for (const line of lines) {
      const pair = /^([^\s:][^:]*):\s*(.*)$/.exec(line)
      if (pair) {
        key = document.createElement('div')
        key.className = 'mycel-property-key'
        key.textContent = pair[1]
        value = document.createElement('div')
        value.className = 'mycel-property-value'
        value.textContent = pair[2].replace(/^["']|["']$/g, '')
        box.append(key, value)
      } else if (value && line.trim() !== '') {
        // A list under its key, or a value going on below it.
        value.textContent = [value.textContent, line.trim().replace(/^-\s*/, '')].filter((part) => part).join(', ')
      }
    }
    if (!key) box.textContent = 'Properties'
    editOnClick(box, view, this.host)
    return box
  }

  ignoreEvent(): boolean {
    return true
  }
}

class CalloutTitleWidget extends WidgetType {
  constructor(readonly title: string) {
    super()
  }

  eq(other: CalloutTitleWidget): boolean {
    return other.title === this.title
  }

  toDOM(): HTMLElement {
    const title = document.createElement('span')
    title.className = 'mycel-callout-name'
    title.textContent = this.title
    return title
  }
}

/** A note embedded (`![[Other note]]`): shown as a link to it - the page embeds no note in another. */
class NoteLinkWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly shown: string,
    readonly resolved: boolean
  ) {
    super()
  }

  eq(other: NoteLinkWidget): boolean {
    return other.target === this.target && other.shown === this.shown && other.resolved === this.resolved
  }

  toDOM(): HTMLElement {
    const link = document.createElement('span')
    link.className = this.resolved ? 'mycel-link-rendered mycel-embed-note' : 'mycel-link-rendered mycel-embed-note mycel-unresolved'
    link.dataset.mycelNote = this.target
    link.textContent = this.shown
    return link
  }

  ignoreEvent(): boolean {
    return false
  }
}

const CALLOUT = /^(\s*>\s*)\[!([\w-]+)\]([+-]?)(\s*)(.*)$/

/**
 * Every decoration the preview draws, for the whole note: block widgets can only come from the state, as here. The
 * text under the cursor shows as written only while the editor has the focus - a note just opened, its cursor at the
 * start, shows its properties and first heading drawn, as Obsidian does.
 */
function decorate(state: EditorState, mode: PreviewMode, host: PreviewHost, focused: boolean): DecorationSet {
  const ranges: Array<Range<Decoration>> = []
  const doc = state.doc
  const selection = state.selection.ranges
  const touches = (from: number, to: number): boolean => mode === 'live' && focused && selection.some((range) => range.from <= to && range.to >= from)
  const lineTouched = (at: number): boolean => {
    const line = doc.lineAt(at)
    return touches(line.from, line.to)
  }
  const hide = (from: number, to: number): void => {
    if (from < to) ranges.push(Decoration.replace({}).range(from, to))
  }
  const spaceAfter = (at: number): number => (state.sliceDoc(at, at + 1) === ' ' ? at + 1 : at)
  const lines = (from: number, to: number, cls: string): void => {
    for (let at = doc.lineAt(from).number; at <= doc.lineAt(to).number; at += 1) ranges.push(Decoration.line({ class: cls }).range(doc.line(at).from))
  }
  /** Whole lines replaced by a widget of their own. */
  const block = (from: number, to: number, widget: WidgetType): void => {
    ranges.push(Decoration.replace({ widget, block: true }).range(doc.lineAt(from).from, doc.lineAt(to).to))
  }
  const linkMark = (from: number, to: number, attributes: Record<string, string>, cls = 'mycel-link-rendered'): void => {
    if (from < to) ranges.push(Decoration.mark({ class: cls, attributes }).range(from, to))
  }
  const picture = (node: SyntaxNodeRef, written: string): boolean => {
    const target = embedsIn(written)[0]
    if (!target || !host.pictures) return false
    const widget = new PictureWidget(target, host.pictures, embedWidth(written))
    if (touches(node.from, node.to)) ranges.push(Decoration.widget({ widget, block: true, side: 1 }).range(doc.lineAt(node.to).to))
    else ranges.push(Decoration.replace({ widget }).range(node.from, node.to))
    return true
  }

  syntaxTree(state).iterate({
    enter: (node) => {
      switch (node.name) {
        case 'Frontmatter': {
          const source = state.sliceDoc(node.from, node.to)
          const closed = /\n(---|\.\.\.)\s*$/.test(source)
          if (closed && !touches(node.from, node.to)) block(node.from, node.to, new PropertiesWidget(source, host))
          else lines(node.from, node.to, 'mycel-frontmatter-line')
          return false
        }
        case 'HeaderMark': {
          const parent = node.node.parent
          if (!parent || !parent.name.startsWith('ATXHeading') || lineTouched(node.from)) return
          const line = doc.lineAt(node.from)
          // The closing hashes of `# Title #` go with the space before them.
          if (node.from > line.from && state.sliceDoc(node.from - 1, node.from) === ' ' && node.to === line.to) hide(node.from - 1, node.to)
          else hide(node.from, spaceAfter(node.to))
          return
        }
        case 'SetextHeading1':
        case 'SetextHeading2': {
          const underline = node.node.getChild('HeaderMark')
          if (underline && !touches(node.from, node.to)) ranges.push(Decoration.replace({ block: true }).range(doc.lineAt(underline.from).from, doc.lineAt(underline.to).to))
          return
        }
        case 'EmphasisMark':
        case 'StrikethroughMark':
        case 'HighlightMark': {
          const parent = node.node.parent
          if (parent && !touches(parent.from, parent.to)) hide(node.from, node.to)
          return
        }
        case 'InlineCode': {
          if (touches(node.from, node.to)) return
          for (const mark of node.node.getChildren('CodeMark')) hide(mark.from, mark.to)
          return false
        }
        case 'Escape':
          if (!touches(node.from, node.to)) hide(node.from, node.from + 1)
          return
        case 'Link': {
          const marks = node.node.getChildren('LinkMark')
          const url = node.node.getChild('URL')
          if (marks.length < 2 || !url || touches(node.from, node.to)) return
          const address = state.sliceDoc(url.from, url.to)
          hide(marks[0].from, marks[0].to)
          hide(marks[1].from, node.to)
          const href = safeAddress(address)
          const note = noteTarget(address)
          if (href) linkMark(marks[0].to, marks[1].from, { 'data-mycel-href': href })
          else if (note) linkMark(marks[0].to, marks[1].from, { 'data-mycel-note': note }, host.hasNote?.(note) === false ? 'mycel-link-rendered mycel-unresolved' : 'mycel-link-rendered')
          return
        }
        case 'Autolink': {
          const url = node.node.getChild('URL')
          if (!url || touches(node.from, node.to)) return
          const href = safeAddress(state.sliceDoc(url.from, url.to))
          hide(node.from, url.from)
          hide(url.to, node.to)
          if (href) linkMark(url.from, url.to, { 'data-mycel-href': href })
          return false
        }
        case 'URL': {
          // A bare address in the text (GitHub's autolinks); one inside a link is the link's.
          const parent = node.node.parent?.name
          if (parent === 'Link' || parent === 'Image' || parent === 'Autolink' || parent === 'LinkReference') return
          const href = safeAddress(state.sliceDoc(node.from, node.to))
          if (href && !touches(node.from, node.to)) linkMark(node.from, node.to, { 'data-mycel-href': href })
          return
        }
        case 'Image': {
          if (picture(node, state.sliceDoc(node.from, node.to))) return false
          return
        }
        case 'Embed': {
          const written = state.sliceDoc(node.from, node.to)
          if (picture(node, written)) return false
          // A note embedded: shown as the link it is.
          if (touches(node.from, node.to)) return false
          const { target, shown } = wikilink(written.slice(3, -2))
          ranges.push(Decoration.replace({ widget: new NoteLinkWidget(target, shown, host.hasNote?.(target) !== false) }).range(node.from, node.to))
          return false
        }
        case 'Wikilink': {
          if (touches(node.from, node.to)) return false
          const inner = state.sliceDoc(node.from + 2, node.to - 2)
          const { target } = wikilink(inner)
          const bar = inner.indexOf('|')
          hide(node.from, node.from + 2)
          hide(node.to - 2, node.to)
          if (bar >= 0) hide(node.from + 2, node.from + 2 + bar + 1)
          const cls = host.hasNote?.(target) === false ? 'mycel-link-rendered mycel-unresolved' : 'mycel-link-rendered'
          linkMark(bar >= 0 ? node.from + 2 + bar + 1 : node.from + 2, node.to - 2, { 'data-mycel-note': target }, cls)
          return false
        }
        case 'ListMark': {
          const item = node.node.parent
          if (!item || item.name !== 'ListItem') return
          const marker = item.getChild('Task')?.getChild('TaskMarker')
          if (marker && !touches(marker.from, marker.to)) {
            hide(node.from, marker.from)
            return
          }
          if (item.parent?.name === 'BulletList' && !touches(node.from, node.to + 1)) {
            ranges.push(Decoration.replace({ widget: new BulletWidget() }).range(node.from, node.to))
          }
          return
        }
        case 'TaskMarker': {
          if (touches(node.from, node.to)) return
          const checked = /x/i.test(state.sliceDoc(node.from, node.to))
          ranges.push(Decoration.replace({ widget: new CheckboxWidget(checked, host.mayEdit) }).range(node.from, node.to))
          const task = node.node.parent
          if (checked && task && node.to + 1 < task.to) ranges.push(Decoration.mark({ class: 'mycel-task-done' }).range(spaceAfter(node.to), task.to))
          return
        }
        case 'Blockquote': {
          if (node.node.parent?.name === 'Blockquote') return
          const first = doc.lineAt(node.from)
          const callout = CALLOUT.exec(first.text)
          if (!callout) lines(node.from, node.to, 'mycel-quote-line')
          else {
            const kind = callout[2].toLowerCase()
            for (let at = first.number; at <= doc.lineAt(node.to).number; at += 1) {
              const cls = at === first.number ? 'mycel-callout mycel-callout-title' : at === doc.lineAt(node.to).number ? 'mycel-callout mycel-callout-last' : 'mycel-callout'
              ranges.push(Decoration.line({ class: cls, attributes: { 'data-callout': kind } }).range(doc.line(at).from))
            }
            if (!lineTouched(first.from)) {
              const start = first.from + callout[1].length
              const end = start + callout[2].length + 3 + callout[3].length + callout[4].length
              const name = callout[2].charAt(0).toUpperCase() + callout[2].slice(1).toLowerCase()
              if (callout[5].trim() === '') ranges.push(Decoration.replace({ widget: new CalloutTitleWidget(name) }).range(start, end))
              else hide(start, end)
            }
          }
          return
        }
        case 'QuoteMark':
          if (!lineTouched(node.from)) hide(node.from, spaceAfter(node.to))
          return
        case 'HorizontalRule':
          if (!lineTouched(node.from)) ranges.push(Decoration.replace({ widget: new RuleWidget() }).range(node.from, node.to))
          return
        case 'FencedCode': {
          const firstLine = doc.lineAt(node.from)
          const lastLine = doc.lineAt(node.to)
          const closed = lastLine.number > firstLine.number && /^\s*(`{3,}|~{3,})\s*$/.test(lastLine.text)
          const inside = touches(node.from, node.to)
          const bodyFrom = inside ? firstLine.from : doc.line(Math.min(firstLine.number + 1, doc.lines)).from
          const bodyTo = inside || !closed ? lastLine.to : doc.line(Math.max(lastLine.number - 1, firstLine.number)).to
          if (!inside) {
            ranges.push(Decoration.replace({ block: true }).range(firstLine.from, firstLine.to))
            if (closed) ranges.push(Decoration.replace({ block: true }).range(lastLine.from, lastLine.to))
          }
          if (bodyFrom <= bodyTo && (inside || lastLine.number - firstLine.number > (closed ? 1 : 0))) lines(bodyFrom, bodyTo, 'mycel-codeblock')
          return false
        }
        case 'CodeBlock':
          lines(node.from, node.to, 'mycel-codeblock')
          return false
        case 'Table': {
          if (touches(node.from, node.to)) return
          block(node.from, node.to, new TableWidget(state.sliceDoc(node.from, node.to), tableModel(state, node.node), host))
          return false
        }
        case 'InlineMath': {
          if (touches(node.from, node.to)) return false
          const display = state.sliceDoc(node.from, node.from + 2) === '$$'
          ranges.push(Decoration.replace({ widget: new MathWidget(innerText(state, node.node), display, host) }).range(node.from, node.to))
          return false
        }
        case 'BlockMath': {
          if (touches(node.from, node.to)) return false
          const source = state.sliceDoc(node.from, node.to).trim()
          const tex = source.replace(/^\$\$/, '').replace(/\$\$$/, '')
          block(node.from, node.to, new MathWidget(tex.trim(), true, host))
          return false
        }
        case 'ObsidianComment':
          if (mode === 'reading') hide(node.from, node.to)
          return false
        default:
          return
      }
    }
  })
  return Decoration.set(ranges, true)
}

/** A link drawn in place of its text opens where it leads - an address in a new tab, a note of the share in the page. */
function followLinks(host: PreviewHost): Extension {
  return EditorView.domEventHandlers({
    mousedown(event, view) {
      if (event.button !== 0) return false
      const link = linkAt(event, view.contentDOM)
      if (!link) return false
      event.preventDefault()
      followLink(link, host)
      return true
    }
  })
}

/** The editor gained or lost the focus. */
export const previewFocus = StateEffect.define<boolean>()

interface Preview {
  focused: boolean
  decorations: DecorationSet
}

/** The preview of a note: in `live`, the text under the cursor shows as written; in `reading`, nowhere. */
export function livePreview(mode: PreviewMode, host: PreviewHost): Extension {
  const field = StateField.define<Preview>({
    create: (state) => ({ focused: false, decorations: decorate(state, mode, host, false) }),
    update(value, transaction) {
      let focused = value.focused
      for (const effect of transaction.effects) if (effect.is(previewFocus)) focused = effect.value
      const moved = mode === 'live' && (transaction.selection !== undefined || focused !== value.focused)
      if (transaction.docChanged || moved || syntaxTree(transaction.startState) !== syntaxTree(transaction.state)) {
        return { focused, decorations: decorate(transaction.state, mode, host, focused) }
      }
      return focused === value.focused ? value : { ...value, focused }
    },
    provide: (preview) => EditorView.decorations.from(preview, (value) => value.decorations)
  })
  return [
    field,
    EditorView.focusChangeEffect.of((_state, focusing) => previewFocus.of(focusing)),
    followLinks(host),
    EditorView.editorAttributes.of({ class: mode === 'reading' ? 'mycel-reading' : 'mycel-live' })
  ]
}
