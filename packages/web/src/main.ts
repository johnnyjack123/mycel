import * as Y from 'yjs'
import { CONTENT_FIELD, LINK_PAGE, roomKind, roomSubject, type SharedAttachment } from '@mycel/shared'
import type { Bytes } from '@mycel/shared/crypto'
import { make } from './view/dom.js'
import { FolderIndex } from '../../plugin/src/sync/FolderIndex.js'
import { GuestVault, type GuestLink } from './core/guestVault.js'
import { LinkRefusedError, LinkSession, LinkUnreachableError, linkFromAddress, type AddressedLink, type Http } from './core/session.js'
import { OpenFolder, OpenShare, type FolderItem, type GuestIdentity, type OpenFolderNote } from './core/share.js'
import { browserStorage, deleteKept, memoryStorage, readKept, type RoomStorage } from './core/storage.js'
import { pictureType, type Pictures } from './core/pictures.js'
import { NoteView, type NoteMode } from './view/noteView.js'
import { picturesIn, type PictureResolver } from './view/embeds.js'

// The page a link opens (1.1, docs/PHASE9.md). Everything on it is made with the DOM's own methods: nothing of a note,
// a title or a server's answer is ever read as HTML.

/** The build this page belongs to, written in by `build.mjs` - its service worker names the same (`sw.ts`). */
declare const PAGE_BUILD: string

type Children = Array<Node | string | null | false>

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: { cls?: string; text?: string; attrs?: Record<string, string> } = {}, children: Children = []): HTMLElementTagNameMap[K] {
  const node = make(tag)
  if (props.cls) node.className = props.cls
  if (props.text !== undefined) node.textContent = props.text
  for (const [name, value] of Object.entries(props.attrs ?? {})) node.setAttribute(name, value)
  for (const child of children) if (child) node.append(child)
  return node
}

function button(text: string, cls = 'mycel-button'): HTMLButtonElement {
  return el('button', { cls, text, attrs: { type: 'button' } })
}

const http: Http = (url, init) => fetch(url, { ...init, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' })

function socketBase(): string {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`
}

function when(time: number): string {
  return new Date(time).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// Who the guest is to the others in a note: a name they type and a colour, kept in this browser for every link (L10).
const NAME_KEY = 'mycel-guest-name'
const COLOR_KEY = 'mycel-guest-color'
const NAME_MAX = 40
const COLORS = ['#e8590c', '#2f9e44', '#1971c2', '#c2255c', '#6741d9', '#0c8599', '#e67700', '#5f3dc4']

/** Throws in a browser that keeps nothing, already when named: only to be asked for within a `try`. */
function browserKeeps(): Storage {
  return localStorage
}

function stored(key: string): string | null {
  try {
    return browserKeeps().getItem(key)
  } catch {
    return null
  }
}

function store(key: string, value: string): void {
  try {
    browserKeeps().setItem(key, value)
  } catch {
    // A browser that keeps nothing: the name holds for this page only.
  }
}

function guestIdentity(): GuestIdentity {
  let color = stored(COLOR_KEY)
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) {
    color = COLORS[Math.floor(Math.random() * COLORS.length)]
    store(COLOR_KEY, color)
  }
  return { name: (stored(NAME_KEY) ?? '').slice(0, NAME_MAX), color }
}

/** The page as a frame, as Obsidian's window is - a bar on top, explorer and note beside each other, each scrolled on its own. */
function frame(root: HTMLElement, ...children: Node[]): void {
  root.classList.add('is-framed')
  root.replaceChildren(...children)
}

function message(root: HTMLElement, title: string, text: string, actions: Children = []): void {
  root.classList.remove('is-framed')
  root.replaceChildren(
    el('main', { cls: 'mycel-message' }, [el('h1', { text: title }), el('p', { text }), el('div', { cls: 'mycel-actions' }, actions), vaultLink()])
  )
}

function vaultLink(): HTMLElement {
  return el('a', { cls: 'mycel-vault-link', text: 'Your shares in this browser', attrs: { href: LINK_PAGE } })
}

/** A note's text handed to the browser as a file to keep. */
function download(name: string, text: string): void {
  const address = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
  const link = el('a', { attrs: { href: address, download: name } })
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(address), 60_000)
}

/** A note's file name from its path: its last part, as Markdown. */
function fileName(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/[\\/:*?"<>|]/g, '-') || 'note'
  return name.toLowerCase().endsWith('.md') ? name : `${name}.md`
}

/** A version of a note the guest may want to keep, offered as a file. */
interface Keepable {
  name: string
  text: () => string
}

function downloadButtons(items: Keepable[]): HTMLElement {
  const row = el('div', { cls: 'mycel-actions' })
  for (const item of items) {
    const keep = button(`Download ${item.name}`)
    keep.addEventListener('click', () => download(item.name, item.text()))
    row.append(keep)
  }
  return row
}

/**
 * Over everything: the server holds another log than this browser stood on - restored from a backup, most likely
 * (invariant 19). Nothing of the guest's was sent to it, and nothing is until they chose: their version as Markdown
 * first, then the server's. Uploading theirs on its own would undo a restore made on purpose.
 */
function divergedWindow(what: 'note' | 'folder', items: Keepable[], take: () => Promise<void>): void {
  document.querySelector('.mycel-overlay')?.remove()
  const takeIt = button("Take the server's version", 'mycel-button mycel-warning')
  const problem = el('p', { cls: 'mycel-problem', attrs: { hidden: '' } })
  const dialog = el('div', { cls: 'mycel-dialog', attrs: { role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'mycel-diverged' } }, [
    el('h2', { text: 'The server has another version', attrs: { id: 'mycel-diverged' } }),
    el('p', {
      text: `The server holds another version of this ${what} than your browser had - it was restored from a backup, most likely. Nothing is sent to it until you choose.`
    }),
    items.length > 0
      ? el('p', { text: `Your version may hold what you wrote since then. Download it first to keep it:` })
      : null,
    items.length > 0 ? downloadButtons(items) : null,
    el('p', { text: `Then take the server's version: what this browser held of the ${what} goes, and the page opens again with the server's.` }),
    el('div', { cls: 'mycel-actions' }, [takeIt]),
    problem
  ])
  takeIt.addEventListener('click', () => {
    takeIt.disabled = true
    takeIt.textContent = 'Taking it…'
    take().then(
      () => location.reload(),
      (error: unknown) => {
        takeIt.disabled = false
        takeIt.textContent = "Take the server's version"
        problem.textContent = `That did not work: ${errorText(error)}`
        problem.hidden = false
      }
    )
  })
  document.body.append(el('div', { cls: 'mycel-overlay' }, [dialog]))
  takeIt.focus()
}

/** `/s/`: the page without a share open - every share this browser opened, in the explorer. */
function showVault(root: HTMLElement, vault: GuestVault | null): void {
  document.title = 'Your shares - Mycel'
  const layout = pageLayout(vault, null)
  const bar = el('header', { cls: 'mycel-bar' }, [layout.toggle, el('h1', { cls: 'mycel-title', text: 'Your shares' })])
  layout.pane.append(
    el('div', { cls: 'mycel-empty' }, [
      el('p', { cls: 'mycel-muted', text: 'Notes and folders shared with you through a link are listed on the left, kept in this browser only.' }),
      el('p', { cls: 'mycel-muted', text: 'Removing one there does not end the link: opening it again brings it back.' })
    ])
  )
  // Nothing else to see here: on a phone the list is open at once.
  layout.el.dataset.explorer = 'open'
  frame(root, bar, layout.el)
  layout.placed()
}

/** The notes of a share this browser holds changes of that never reached the server, with their names. */
async function keptUnsent(link: GuestLink): Promise<Keepable[]> {
  const rooms = link.rooms ?? []
  let names: FolderIndex | null = null
  if (roomKind(link.room) === 'fld') {
    const folder = await readKept(link.linkId, link.room)
    if (folder) {
      names = new FolderIndex(roomSubject(link.room))
      Y.applyUpdate(names.doc, Y.encodeStateAsUpdate(folder.doc))
      folder.doc.destroy()
    }
  }
  const found: Keepable[] = []
  for (const room of rooms) {
    if (roomKind(room) !== 'doc') continue
    const kept = await readKept(link.linkId, room)
    if (!kept) continue
    const text = kept.doc.getText(CONTENT_FIELD).toString()
    kept.doc.destroy()
    if (!kept.unsent) continue
    const path = room === link.room ? link.title : names?.note(roomSubject(room))?.path ?? roomSubject(room).slice(0, 8)
    found.push({ name: fileName(path), text: () => text })
  }
  names?.destroy()
  return found
}

/** *Remove from this browser*: everything kept of the share goes - after offering what never reached the server. */
async function removeShare(vault: GuestVault, link: GuestLink, into: HTMLElement, remove: HTMLButtonElement, removed: () => void): Promise<void> {
  remove.disabled = true
  const unsent = into.dataset.asked === 'true' ? [] : await keptUnsent(link).catch(() => [])
  if (unsent.length > 0) {
    into.dataset.asked = 'true'
    remove.disabled = false
    remove.textContent = 'Remove anyway'
    into.append(
      el('div', { cls: 'mycel-unsent' }, [
        el('p', { text: 'What you wrote in these notes never reached the server. Download it to keep it:' }),
        downloadButtons(unsent)
      ])
    )
    return
  }
  for (const room of link.rooms ?? []) await deleteKept(link.linkId, room)
  await vault.remove(link.linkId)
  removed()
}

/** The share open in the page, as the explorer lists it. */
interface CurrentShare {
  linkId: string
  title: string
  folder: boolean
}

const SVG = 'http://www.w3.org/2000/svg'

/** An icon of the page, drawn rather than a character, which every font draws its own way. */
function icon(parts: Array<[string, Record<string, string>]>): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  for (const [tag, attributes] of parts) {
    const part = document.createElementNS(SVG, tag)
    for (const [name, value] of Object.entries(attributes)) part.setAttribute(name, value)
    svg.append(part)
  }
  return svg
}

/** Three dots in a row, or in a column - Obsidian's "more options". */
function dots(vertical: boolean): SVGSVGElement {
  return icon(['5', '12', '19'].map((at) => ['circle', vertical ? { cx: '12', cy: at, r: '1.7' } : { cx: at, cy: '12', r: '1.7' }]))
}

/** A panel at the left, as Obsidian's button for its sidebar draws it. */
function sidebarIcon(): SVGSVGElement {
  return icon([
    ['rect', { x: '3', y: '4', width: '18', height: '16', rx: '2' }],
    ['line', { x1: '9', x2: '9', y1: '4', y2: '20' }]
  ])
}

/** What a share is to the guest, in a word or three. */
function shareInfo(link: GuestLink): string {
  const folder = roomKind(link.room) === 'fld'
  return `${folder ? 'Folder' : 'Note'} · ${link.role === 'write' ? 'to edit' : 'to read'} · opened ${when(link.openedAt)}${link.endedAt ? ' · ended' : ''}`
}

/**
 * The explorer at the page's left (1.0.17), as Obsidian has one: every share this browser opened - another opens as a
 * page of its own -, and below the one open, a folder's notes and files. Removing a share sits behind its "more" button.
 */
class Explorer {
  readonly nav: HTMLElement
  /** Where the folder open in the page draws its notes and files, below its row. */
  readonly inner: HTMLElement
  private readonly list: HTMLElement

  constructor(
    private readonly vault: GuestVault | null,
    private readonly current: CurrentShare | null,
    private readonly picked: () => void
  ) {
    this.inner = el('div', { cls: 'mycel-explorer-inner' })
    this.list = el('ul', { cls: 'mycel-tree mycel-share-list' })
    this.nav = el('nav', { cls: 'mycel-explorer', attrs: { id: 'mycel-explorer', 'aria-label': 'Shares in this browser' } }, [
      el('div', { cls: 'mycel-explorer-head', text: 'Shares in this browser' }),
      this.list
    ])
    this.list.append(this.currentRow())
    void this.draw()
  }

  private currentRow(): HTMLElement {
    const share = this.current
    if (!share) return el('li', { cls: 'mycel-muted mycel-explorer-note', text: 'Loading…' })
    if (!share.folder) {
      return el('li', { cls: 'mycel-share' }, [el('span', { cls: 'mycel-tree-item mycel-share-row', text: share.title, attrs: { 'aria-current': 'page' } })])
    }
    const row = el('button', { cls: 'mycel-tree-item mycel-share-row mycel-share-folder', text: share.title, attrs: { type: 'button', 'aria-expanded': 'true' } })
    row.addEventListener('click', () => {
      this.inner.hidden = !this.inner.hidden
      row.setAttribute('aria-expanded', String(!this.inner.hidden))
    })
    return el('li', { cls: 'mycel-share', attrs: { 'data-current': 'true' } }, [row, this.inner])
  }

  private otherRow(link: GuestLink, vault: GuestVault): HTMLElement {
    const folder = roomKind(link.room) === 'fld'
    const title = link.title || (folder ? 'Shared folder' : 'Shared note')
    const open = el('a', {
      cls: `mycel-tree-item mycel-share-row${folder ? ' mycel-share-folder' : ''}`,
      text: title,
      attrs: { href: `${LINK_PAGE}${link.linkId}#${link.secret}`, title: shareInfo(link) }
    })
    if (link.endedAt) open.append(el('span', { cls: 'mycel-muted mycel-share-ended', text: ' · ended' }))
    open.addEventListener('click', () => this.picked())
    const more = el('button', {
      cls: 'mycel-share-more',
      attrs: { type: 'button', 'aria-label': `More about ${title}`, 'aria-expanded': 'false' }
    })
    more.append(dots(false))
    const remove = button('Remove from this browser')
    const details = el('div', { cls: 'mycel-share-details', attrs: { hidden: '' } }, [el('p', { cls: 'mycel-muted', text: shareInfo(link) }), remove])
    more.addEventListener('click', () => {
      details.hidden = !details.hidden
      more.setAttribute('aria-expanded', String(!details.hidden))
    })
    remove.addEventListener('click', () => void removeShare(vault, link, details, remove, () => void this.draw()))
    return el('li', { cls: 'mycel-share' }, [el('div', { cls: 'mycel-share-line' }, [open, more]), details])
  }

  /** The list again, from what this browser keeps; the share open keeps its place and its tree. */
  async draw(): Promise<void> {
    const links = this.vault ? await this.vault.list().catch(() => []) : []
    const isFolder = (link: GuestLink): boolean => roomKind(link.room) === 'fld'
    // Folders first, then notes, each by name - as Obsidian sorts its explorer.
    links.sort((a, b) => Number(isFolder(b)) - Number(isFolder(a)) || a.title.localeCompare(b.title))
    const rows: HTMLElement[] = []
    let currentPlaced = false
    for (const link of links) {
      if (link.linkId === this.current?.linkId) {
        rows.push(this.currentRow())
        currentPlaced = true
      } else if (this.vault) rows.push(this.otherRow(link, this.vault))
    }
    if (this.current && !currentPlaced) rows.unshift(this.currentRow())
    if (rows.length === 0) rows.push(el('li', { cls: 'mycel-muted mycel-explorer-note', text: 'No shares in this browser yet. Open a link someone sent you.' }))
    this.list.replaceChildren(...rows)
  }
}

/** The page below its bar: the explorer at the left - a drawer on a phone - and what is open beside it. */
interface Layout {
  el: HTMLElement
  explorer: Explorer
  pane: HTMLElement
  /** Shows and hides the explorer; it goes into the bar. */
  toggle: HTMLButtonElement
  /** Something in the explorer was chosen: on a phone the drawer closes. */
  picked(): void
  /** The layout is in the page: the toggle says what it shows. */
  placed(): void
}

const PHONE = '(max-width: 720px)'

function pageLayout(vault: GuestVault | null, current: CurrentShare | null): Layout {
  const pane = el('main', { cls: 'mycel-pane' })
  const toggle = el('button', {
    cls: 'mycel-explorer-toggle',
    attrs: { type: 'button', 'aria-label': 'Show or hide the shares and files', 'aria-controls': 'mycel-explorer', 'aria-expanded': 'false' }
  })
  toggle.append(sidebarIcon())
  // Open by default on a wide screen and closed on a phone; the button says the other, whichever it is now.
  const shown = (): boolean => getComputedStyle(explorer.nav).display !== 'none'
  const mark = (): void => toggle.setAttribute('aria-expanded', String(shown()))
  const picked = (): void => {
    if (window.matchMedia(PHONE).matches) layoutEl.dataset.explorer = ''
    mark()
  }
  const explorer = new Explorer(vault, current, picked)
  const layoutEl = el('div', { cls: 'mycel-layout' }, [explorer.nav, pane])
  toggle.addEventListener('click', () => {
    layoutEl.dataset.explorer = shown() ? 'closed' : 'open'
    mark()
  })
  // A phone turned, a window made narrower: the drawer shut whatever it was.
  window.matchMedia(PHONE).addEventListener('change', () => {
    layoutEl.dataset.explorer = ''
    mark()
  })
  return { el: layoutEl, explorer, pane, toggle, picked, placed: mark }
}

/** Pictures turned into addresses an `<img>` may load - `blob:` ones, made once per content and page. */
class PictureAddresses {
  private readonly made = new Map<string, Promise<string>>()
  private readonly ready = new Map<string, string>()

  /** The address - at once when it was made before, so a print draws the picture rather than its name. */
  address(pictures: Pictures, source: SharedAttachment, name: string): Promise<string> | string {
    const id = `${source.blob}|${source.hash}`
    const known = this.ready.get(id)
    if (known !== undefined) return known
    let found = this.made.get(id)
    if (!found) {
      found = pictures.content(source).then((data: Bytes) => {
        const address = URL.createObjectURL(new Blob([data], { type: pictureType(name) ?? 'application/octet-stream' }))
        this.ready.set(id, address)
        return address
      })
      this.made.set(id, found)
      found.catch(() => this.made.delete(id))
    }
    return found
  }
}

const addresses = new PictureAddresses()

/** A note's name without its folders and `.md`: what its printed copy is called. */
function noteName(path: string): string {
  return fileName(path).replace(/\.md$/i, '')
}

/** What the note shown is called when printed; null prints under the page's own title. */
let printName: (() => string | null) | null = null

/**
 * The browser names a PDF by the page's title: during a print, it is the note's. Ctrl+P too. And a note prints as read,
 * as Obsidian exports one - rendered, its comments left out -, whichever way it is shown.
 */
function namePrints(): void {
  let before: string | null = null
  let modeBefore: NoteMode | null = null
  window.addEventListener('beforeprint', () => {
    const view = shownTarget?.view() ?? null
    if (view && modeBefore === null && view.mode !== 'reading') {
      modeBefore = view.mode
      view.setMode('reading')
    }
    const name = printName?.()
    if (!name) return
    // A second print announced before the first ended (a preview redrawn) keeps the page's own title to go back to.
    if (before === null) before = document.title
    document.title = name
  })
  window.addEventListener('afterprint', () => {
    const view = shownTarget?.view() ?? null
    if (view && modeBefore !== null) view.setMode(modeBefore)
    modeBefore = null
    if (before !== null) document.title = before
    before = null
  })
}

/** The longest a print waits for the note's pictures before it prints what it has. */
const PICTURES_WAIT_MS = 15_000

async function decoded(address: string): Promise<void> {
  const image = new Image()
  image.src = address
  await image.decode().catch(() => undefined)
}

/** The note the page's menu acts on: how it is shown, and what is exported. */
interface ExportTarget {
  path: () => string
  text: () => string
  pictures: PictureResolver | null
  /** The editor showing it, once it is drawn. */
  view: () => NoteView | null
  mayEdit: boolean
}

/** The note the menu acts on now - printing shows it as read. */
let shownTarget: ExportTarget | null = null

// How a note is shown (1.0.17, the user's choice): the live preview, the source or the reading view, as in Obsidian -
// kept in this browser, apart for links that may only read, whose notes open to read.
const MODE_KEY = 'mycel-mode'
const READ_MODE_KEY = 'mycel-mode-read'

function preferredMode(mayEdit: boolean): NoteMode {
  const kept = stored(mayEdit ? MODE_KEY : READ_MODE_KEY)
  if (kept === 'source' || kept === 'reading' || (kept === 'live' && mayEdit)) return kept
  return mayEdit ? 'live' : 'reading'
}

/** The page's menu: kept in the bar's top right corner, shown while there is a note to export. */
interface PageMenu {
  el: HTMLElement
  /** The note its items act on; null hides the menu - a folder showing a picture, or nothing yet. */
  show(target: ExportTarget | null): void
}

/**
 * The note's menu in the bar's top right corner (1.0.16; three dots as in Obsidian, 1.0.17): how the note is shown -
 * live preview, source, reading -, *Download as Markdown* and *Print / save as PDF* (L9). Opened by a click, or the
 * arrow key on the button; closed by Escape, a click elsewhere, or a choice. A print waits for the note's pictures: the
 * editor draws every line once printing starts, and a picture still being decrypted then would print as its name.
 */
function pageMenu(): PageMenu {
  const toggle = el('button', {
    cls: 'mycel-menu-button',
    attrs: { type: 'button', 'aria-label': 'More options', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': 'mycel-menu-list' }
  })
  toggle.append(dots(true))
  const modes = (
    [
      ['live', 'Live preview'],
      ['source', 'Source mode'],
      ['reading', 'Reading view']
    ] as Array<[NoteMode, string]>
  ).map(([mode, label]) => ({
    mode,
    item: el('button', { cls: 'mycel-menu-item mycel-menu-mode', text: label, attrs: { type: 'button', role: 'menuitemradio', 'aria-checked': 'false' } })
  }))
  const save = el('button', { cls: 'mycel-menu-item', text: 'Download as Markdown', attrs: { type: 'button', role: 'menuitem' } })
  const toPrint = el('button', { cls: 'mycel-menu-item', text: 'Print / save as PDF', attrs: { type: 'button', role: 'menuitem' } })
  const allItems = [...modes.map(({ item }) => item), save, toPrint]
  const list = el('div', { cls: 'mycel-menu-list', attrs: { role: 'menu', id: 'mycel-menu-list', hidden: '' } }, [
    ...modes.map(({ item }) => item),
    el('div', { cls: 'mycel-menu-separator', attrs: { role: 'separator' } }),
    save,
    toPrint
  ])
  const menu = el('div', { cls: 'mycel-menu', attrs: { hidden: '' } }, [toggle, list])
  let target: ExportTarget | null = null
  /** The items a keyboard moves over: a link that may only read has no live preview. */
  let items = allItems
  const checkModes = (): void => {
    const now = target?.view()?.mode ?? preferredMode(target?.mayEdit ?? false)
    for (const { mode, item } of modes) {
      item.hidden = mode === 'live' && !target?.mayEdit
      item.setAttribute('aria-checked', String(mode === now))
    }
    items = allItems.filter((item) => !item.hidden)
  }
  for (const { mode, item } of modes) {
    item.addEventListener('click', () => {
      if (!target) return
      store(target.mayEdit ? MODE_KEY : READ_MODE_KEY, mode)
      target.view()?.setMode(mode)
      checkModes()
      close(true)
    })
  }

  const close = (focus: boolean): void => {
    if (list.hidden) return
    list.hidden = true
    toggle.setAttribute('aria-expanded', 'false')
    if (focus) toggle.focus()
  }
  const open = (): void => {
    checkModes()
    list.hidden = false
    toggle.setAttribute('aria-expanded', 'true')
    items.find((item) => !item.disabled)?.focus()
  }
  toggle.addEventListener('click', () => (list.hidden ? open() : close(false)))
  toggle.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown') return
    event.preventDefault()
    open()
  })
  list.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault()
      close(event.key === 'Escape')
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1) + items.length) % items.length].focus()
  })
  document.addEventListener('pointerdown', (event) => {
    if (!menu.contains(event.target as Node)) close(false)
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !list.hidden) close(true)
  })

  save.addEventListener('click', () => {
    if (!target) return
    download(fileName(target.path()), target.text())
    close(true)
  })
  toPrint.addEventListener('click', () => {
    const current = target
    if (!current) return
    const waiting = current.pictures
      ? picturesIn(current.text())
          .map(current.pictures)
          .filter((each): each is Promise<string> => each instanceof Promise)
      : []
    // Nothing to wait for: printed at once, while the click still counts as the guest's - some phones ask for that.
    if (waiting.length === 0) {
      close(true)
      window.print()
      return
    }
    const label = toPrint.textContent
    toPrint.disabled = true
    toPrint.textContent = 'Loading its pictures…'
    const loaded = Promise.allSettled(waiting.map((each) => each.then(decoded)))
    void Promise.race([loaded, new Promise((resolve) => window.setTimeout(resolve, PICTURES_WAIT_MS))]).then(() => {
      toPrint.disabled = false
      toPrint.textContent = label
      close(true)
      window.print()
    })
  })
  return {
    el: menu,
    show(next) {
      target = next
      shownTarget = next
      checkModes()
      menu.hidden = next === null
      if (next === null) close(false)
    }
  }
}

/** What a share's page shows above its content, and keeps up to date. */
interface PageBar {
  bar: HTMLElement
  banner: HTMLElement
  /** Over the page while it cannot reach the server, and what waits meanwhile. */
  offline: HTMLElement
  /** The guest's name for the others; null for a link that may only read. */
  name: HTMLInputElement | null
  setState(state: 'connected' | 'connecting' | 'offline'): void
  /** Says whether anything waits for the server. */
  refresh(): void
  ended(why: string): void
}

/** A page that cannot reach the server for longer than this says so; a moment's reconnecting does not. */
const OFFLINE_AFTER_MS = 3_000

function pageBar(title: string, mayEdit: boolean, unsent: () => boolean, offlineText: () => string, menu: PageMenu, extra: Children = []): PageBar {
  const status = el('span', { cls: 'mycel-status', text: 'Connecting…' })
  const banner = el('div', { cls: 'mycel-banner', attrs: { hidden: '' } })
  const offline = el('div', { cls: 'mycel-banner mycel-offline', attrs: { hidden: '', role: 'status' } })
  let offlineTimer: number | null = null
  const name = mayEdit
    ? el('input', {
        cls: 'mycel-name',
        attrs: { type: 'text', maxlength: String(NAME_MAX), placeholder: 'Your name', 'aria-label': 'Your name, shown to the others', autocomplete: 'nickname' }
      })
    : null
  const bar = el('header', { cls: 'mycel-bar' }, [
    ...extra,
    el('h1', { cls: 'mycel-title', text: title }),
    el('span', { cls: 'mycel-badge', text: mayEdit ? 'Can edit' : 'Read only' }),
    name,
    status,
    menu.el
  ])
  let state: 'connected' | 'connecting' | 'offline' = 'connecting'
  const refresh = (): void => {
    if (status.dataset.state === 'ended') return
    status.dataset.state = state
    const sending = unsent()
    status.textContent = state === 'connected' ? (sending ? 'Live · sending…' : 'Live') : state === 'connecting' ? 'Connecting…' : sending ? 'Offline - your changes wait' : 'Offline - reconnecting'
    if (state === 'connected') {
      if (offlineTimer !== null) window.clearTimeout(offlineTimer)
      offlineTimer = null
      offline.hidden = true
    } else if (offline.hidden && offlineTimer === null) {
      offlineTimer = window.setTimeout(() => {
        offlineTimer = null
        if (state === 'connected' || status.dataset.state === 'ended') return
        offline.textContent = offlineText()
        offline.hidden = false
      }, OFFLINE_AFTER_MS)
    }
    if (!offline.hidden) offline.textContent = offlineText()
  }
  window.setInterval(refresh, 1_000)
  return {
    bar,
    banner,
    offline,
    name,
    setState(next) {
      state = next
      refresh()
    },
    refresh,
    ended(why) {
      status.textContent = unsent() ? 'Ended - your last changes were not sent' : 'Ended'
      status.dataset.state = 'ended'
      offline.hidden = true
      banner.replaceChildren(el('p', { text: why }))
      banner.hidden = false
    }
  }
}

/** The guest's name, kept for every link of this browser and told to the others. */
function nameField(field: HTMLInputElement | null, identity: GuestIdentity, changed: () => void): void {
  if (!field) return
  field.value = identity.name
  field.addEventListener('change', () => {
    identity.name = field.value.trim().slice(0, NAME_MAX)
    store(NAME_KEY, identity.name)
    changed()
  })
}

/** Where the browser keeps nothing, what the guest typed is in this page's memory until the server took it: leaving loses it. */
function askBeforeLeaving(unsent: () => boolean): void {
  window.addEventListener('beforeunload', (event) => {
    if (!unsent()) return
    // Every browser of the last years asks on this alone; `returnValue`, for those before, is deprecated.
    event.preventDefault()
  })
}

const ENDED = 'This link ended: its owner revoked it, or its time ran out. What you see is as it was then.'
const NO_LONGER = 'This link no longer reaches it. What you see is as it was then.'

/** What waits while the page is offline: a note's changes, or how many notes of a folder have some. */
function waitingText(persisted: boolean, notes: number | null): string {
  const what = notes === null ? 'Your changes' : notes === 1 ? 'Your changes to 1 note' : `Your changes to ${notes} notes`
  if (notes === 0) return 'Offline - the page goes on with what this browser holds, and catches up once you are back online.'
  if (!persisted) return `Offline - keep this page open: ${what.toLowerCase()} are sent once you are back online.`
  return `Offline - ${what.toLowerCase()} are kept in this browser and sent once you are back online.`
}

/** A link that ended with changes this browser never sent: offered as files, the guest's own copy (invariant 20). */
function offerUnsent(page: PageBar, items: Keepable[]): void {
  if (items.length === 0 || page.banner.querySelector('.mycel-unsent')) return
  page.banner.append(
    el('div', { cls: 'mycel-unsent' }, [el('p', { text: 'What you wrote last never reached the server. Download it to keep it:' }), downloadButtons(items)])
  )
}

/** A link opened: signed in, then shown as the note or the folder its bundle names. */
async function showShare(root: HTMLElement, vault: GuestVault | null, keys: AddressedLink, secret: string): Promise<void> {
  message(root, 'Opening…', 'Signing in with the link and decrypting it in your browser.')
  const kept = vault ? await vault.get(keys.linkId) : null
  let session: LinkSession
  try {
    session = await LinkSession.open(location.origin, keys.keys, http)
  } catch (error) {
    // Offline, or ended with something kept here: opened from what the last sign-in handed out (L8).
    const reopen = kept?.signIn && (error instanceof LinkUnreachableError || (error instanceof LinkRefusedError && (kept.rooms?.length ?? 0) > 0))
    if (!reopen || !kept?.signIn) {
      if (error instanceof LinkRefusedError && kept && vault) await vault.put({ ...kept, endedAt: kept.endedAt ?? Date.now() })
      message(root, 'The link does not open', errorText(error))
      return
    }
    session = await LinkSession.resume(location.origin, keys.keys, http, kept.signIn)
  }
  const folder = roomKind(session.room) === 'fld'
  const title = session.bundle.title || (folder ? 'Shared folder' : 'Shared note')
  document.title = `${title} - Mycel`
  const now = Date.now()
  const entry: GuestLink = {
    linkId: session.linkId,
    secret,
    title,
    room: session.room,
    role: session.role,
    addedAt: kept?.addedAt ?? now,
    openedAt: now,
    signIn: session.signedIn ? session.kept : kept?.signIn,
    rooms: [...(kept?.rooms ?? [])],
    ...(kept?.endedAt ? { endedAt: kept.endedAt } : {})
  }
  const save = (): void => void vault?.put(entry).catch(() => undefined)
  save()
  const rooms = entry.rooms ?? []
  const storage: RoomStorage = vault
    ? browserStorage(session.linkId, {
        rooms: () => rooms,
        remember: (room) => {
          if (rooms.includes(room)) return
          rooms.push(room)
          save()
        }
      })
    : memoryStorage
  const markEnded = (): void => {
    entry.endedAt ??= Date.now()
    save()
  }
  if (folder) await showFolder(root, vault, session, title, storage, markEnded)
  else await showNote(root, vault, session, title, storage, markEnded)
}

/** A note shared through a link, live. */
async function showNote(root: HTMLElement, vault: GuestVault | null, session: LinkSession, title: string, storage: RoomStorage, markEnded: () => void): Promise<void> {
  const mayEdit = session.role === 'write'
  let share: OpenShare | null = null
  const menu = pageMenu()
  const layout = pageLayout(vault, { linkId: session.linkId, title, folder: false })
  const page = pageBar(title, mayEdit, () => share?.unsent === true, () => waitingText(share?.persisted ?? false, null), menu, [layout.toggle])
  const editor = el('div', { cls: 'mycel-editor' })
  layout.pane.append(editor)
  frame(root, page.bar, page.offline, page.banner, layout.el)
  layout.placed()
  printName = () => noteName(title)
  let hasEnded = false
  const ended = (why: string): void => {
    if (hasEnded) return
    hasEnded = true
    page.ended(why)
    markEnded()
    // Told while the note was still opening, too: looked at once it is open.
    window.setTimeout(() => {
      const open = share
      if (open?.unsent) offerUnsent(page, [{ name: fileName(title), text: () => open.text.toString() }])
    }, 0)
  }
  const diverged = (): void => {
    const open = share
    if (!open) return
    // A reader wrote nothing here: the server's version is simply taken.
    if (!mayEdit) void open.takeServers().then(() => location.reload())
    else divergedWindow('note', [{ name: fileName(title), text: () => open.guestVersion }], () => open.takeServers())
  }
  try {
    share = await OpenShare.open(
      session,
      socketBase(),
      {
        status: (next) => page.setState(next === 'connected' ? 'connected' : next === 'connecting' ? 'connecting' : 'offline'),
        ended: () => ended(ENDED),
        revoked: () => ended(NO_LONGER),
        diverged
      },
      storage
    )
  } catch (error) {
    if (error instanceof LinkRefusedError) ended(error.message)
    else message(root, 'The note does not open', errorText(error))
    return
  }
  const open = share
  const identity = guestIdentity()
  if (mayEdit) {
    open.introduce(identity)
    nameField(page.name, identity, () => open.introduce(identity))
    if (!open.persisted) askBeforeLeaving(() => open.unsent)
  }
  if (open.held) diverged()
  editor.append(el('p', { cls: 'mycel-muted mycel-loading', text: 'Loading the note…' }))
  // Kept from before, the note is shown at once - offline, too; never one the server has not sent yet (invariant 10).
  if (!open.known) await open.synced
  editor.replaceChildren()
  const pictures: PictureResolver = (target) => {
    const source = open.attachment(target)
    return source ? addresses.address(open.pictures, source, target) : null
  }
  let view: NoteView | null = null
  menu.show({ path: () => title, text: () => open.text.toString(), pictures, view: () => view, mayEdit })
  // A note shared alone links to none of its owner's notes: such links lead nowhere here.
  view = new NoteView(editor, open.text, { awareness: open.awareness, readOnly: !mayEdit, pictures, mode: preferredMode(mayEdit), hasNote: () => false })
}

/** A folder's items as a tree: its subfolders, notes and files, each a row. */
interface TreeNode {
  folders: Map<string, TreeNode>
  items: Array<{ item: FolderItem; kind: 'note' | 'picture' | 'file'; name: string }>
}

function treeOf(notes: FolderItem[], files: FolderItem[]): TreeNode {
  const top: TreeNode = { folders: new Map(), items: [] }
  const place = (item: FolderItem, kind: 'note' | 'picture' | 'file'): void => {
    const parts = item.path.split('/')
    let node = top
    for (const part of parts.slice(0, -1)) {
      let next = node.folders.get(part)
      if (!next) {
        next = { folders: new Map(), items: [] }
        node.folders.set(part, next)
      }
      node = next
    }
    const last = parts[parts.length - 1]
    node.items.push({ item, kind, name: kind === 'note' ? last.replace(/\.md$/i, '') : last })
  }
  for (const note of notes) place(note, 'note')
  for (const file of files) place(file, pictureType(file.path) ? 'picture' : 'file')
  return top
}

/**
 * A shared folder through a link (1.0.10): its notes and pictures in the explorer at the left - below its row among the
 * browser's shares (1.0.17), a drawer on a phone -, the one open on the right.
 */
async function showFolder(root: HTMLElement, vault: GuestVault | null, session: LinkSession, title: string, storage: RoomStorage, markEnded: () => void): Promise<void> {
  const mayEdit = session.role === 'write'
  let folder: OpenFolder | null = null
  const menu = pageMenu()
  const layout = pageLayout(vault, { linkId: session.linkId, title, folder: true })
  const page = pageBar(
    title,
    mayEdit,
    () => folder?.unsent === true,
    () => waitingText(folder?.persisted ?? false, folder ? folder.unsentNotes().length : 0),
    menu,
    [layout.toggle]
  )
  page.bar.classList.add('mycel-folder-bar')
  const explorer = layout.explorer.inner
  const pane = layout.pane
  frame(root, page.bar, page.offline, page.banner, layout.el)
  layout.placed()
  // Ended, the folder stays as it was for reading - nothing new is made or renamed in it.
  let editing = mayEdit
  let hasEnded = false
  /** A note's name for a file: its path in the folder, as this browser knows it. */
  const nameOf = (note: OpenFolderNote): string => fileName(folder?.index.note(note.docId)?.path ?? note.docId.slice(0, 8))
  const ended = (why: string): void => {
    if (hasEnded) return
    hasEnded = true
    page.ended(why)
    markEnded()
    editing = false
    explorer.querySelectorAll<HTMLButtonElement>('.mycel-edit').forEach((each) => (each.disabled = true))
    pane.querySelectorAll<HTMLButtonElement>('.mycel-edit').forEach((each) => (each.disabled = true))
    window.setTimeout(() => {
      const notes = folder?.unsentNotes() ?? []
      offerUnsent(
        page,
        notes.map((note) => ({ name: nameOf(note), text: () => note.text.toString() }))
      )
    }, 0)
  }
  const diverged = (): void => {
    const open = folder
    if (!open) return
    if (!mayEdit) {
      void open.takeServers().then(() => location.reload())
      return
    }
    const held = open.held()
    const notes = held.flatMap(({ note }) => (note ? [{ name: nameOf(note), text: () => note.before }] : []))
    divergedWindow(held.some(({ note }) => note === null) ? 'folder' : 'note', notes, () => open.takeServers())
  }
  pane.append(el('p', { cls: 'mycel-muted mycel-loading', text: 'Loading the folder…' }))
  try {
    folder = await OpenFolder.open(
      session,
      socketBase(),
      {
        status: (next) => page.setState(next === 'connected' ? 'connected' : next === 'connecting' ? 'connecting' : 'offline'),
        ended: () => ended(ENDED),
        revoked: () => ended(NO_LONGER),
        diverged
      },
      storage
    )
  } catch (error) {
    if (error instanceof LinkRefusedError) ended(error.message)
    else message(root, 'The folder does not open', errorText(error))
    return
  }
  const open = folder
  const identity = guestIdentity()
  if (mayEdit && !open.persisted) askBeforeLeaving(() => open.unsent)
  if (open.held().length > 0) diverged()
  // Kept from before, the folder is shown at once - offline, too (`OpenShare.known`).
  if (!open.known) await open.synced

  /** What the pane shows: a note, a picture, or nothing yet. */
  let shown: { kind: 'note'; id: string; note: OpenFolderNote; view: NoteView | null } | { kind: 'picture' | 'file'; id: string } | null = null
  printName = () => (shown?.kind === 'note' ? noteName(open.index.note(shown.id)?.path ?? '') || null : null)
  nameField(page.name, identity, () => {
    if (shown?.kind === 'note') open.introduce(shown.note, identity)
  })

  const leave = (): void => {
    if (shown?.kind === 'note') {
      shown.view?.destroy()
      open.closeNote(shown.id)
    }
    shown = null
    menu.show(null)
  }

  const showNothing = (text: string): void => {
    leave()
    pane.replaceChildren(el('p', { cls: 'mycel-muted mycel-empty', text }))
    drawTree()
  }

  const showFolderNote = async (docId: string): Promise<void> => {
    leave()
    layout.picked()
    const item = open.noteList().find((candidate) => candidate.id === docId)
    if (!item) {
      showNothing('That note is no longer in the folder.')
      return
    }
    const heading = el('div', { cls: 'mycel-pane-head' })
    const editor = el('div', { cls: 'mycel-editor' })
    pane.replaceChildren(heading, editor)
    editor.append(el('p', { cls: 'mycel-muted mycel-loading', text: 'Loading the note…' }))
    let note: OpenFolderNote
    try {
      note = await open.openNote(docId)
    } catch (error) {
      editor.replaceChildren(el('p', { cls: 'mycel-muted', text: `The note does not open: ${errorText(error)}` }))
      return
    }
    const pictures: PictureResolver = (target) => {
      const notePath = open.index.note(docId)?.path ?? ''
      const source = open.resolveFile(target, notePath)
      return source ? addresses.address(open.pictures, source, source.path) : null
    }
    const current = { kind: 'note' as const, id: docId, note, view: null as NoteView | null }
    shown = current
    menu.show({ path: () => open.index.note(docId)?.path ?? 'note.md', text: () => note.text.toString(), pictures, view: () => current.view, mayEdit })
    drawTree()
    drawHeading(heading, docId)
    if (!note.known) await note.synced
    if (shown !== current) return
    if (mayEdit) open.introduce(note, identity)
    editor.replaceChildren()
    // A link to another note of the folder opens it here, found as Obsidian finds it.
    const linked = (target: string): FolderItem | null => open.resolveNote(target, open.index.note(docId)?.path ?? '')
    current.view = new NoteView(editor, note.text, {
      awareness: note.awareness,
      readOnly: !mayEdit,
      pictures,
      path: docId,
      mode: preferredMode(mayEdit),
      hasNote: (target) => linked(target) !== null,
      openNote: (target) => {
        const found = linked(target)
        if (found) void showFolderNote(found.id)
      }
    })
  }

  const showFile = (item: FolderItem, kind: 'picture' | 'file'): void => {
    leave()
    layout.picked()
    shown = { kind, id: item.id }
    drawTree()
    const name = item.path.slice(item.path.lastIndexOf('/') + 1)
    const body = el('div', { cls: 'mycel-picture' })
    pane.replaceChildren(el('div', { cls: 'mycel-pane-head' }, [el('h2', { cls: 'mycel-pane-title', text: item.path })]), body)
    const entry = open.fileList().find((file) => file.id === item.id)?.entry
    if (kind === 'file' || !entry) {
      body.append(el('p', { cls: 'mycel-muted', text: `${name} is shown in Obsidian only; this page shows notes and pictures.` }))
      return
    }
    body.append(el('p', { cls: 'mycel-muted', text: `Loading ${name}…` }))
    Promise.resolve(addresses.address(open.pictures, entry, entry.path)).then(
      (address) => {
        if (shown?.id !== item.id) return
        const image = el('img', { attrs: { alt: name, src: address } })
        body.replaceChildren(image)
      },
      (error: unknown) => {
        if (shown?.id === item.id) body.replaceChildren(el('p', { cls: 'mycel-muted', text: `${name} does not open: ${errorText(error)}` }))
      }
    )
  }

  /** The open note's path, and - for a link that may edit - renaming or moving it inside the folder. */
  const drawHeading = (heading: HTMLElement, docId: string): void => {
    const path = open.index.note(docId)?.path ?? ''
    const titleEl = el('h2', { cls: 'mycel-pane-title', text: path.replace(/\.md$/i, '') })
    if (!editing) {
      heading.replaceChildren(titleEl)
      return
    }
    const rename = button('Rename or move', 'mycel-button mycel-edit')
    heading.replaceChildren(titleEl, rename)
    rename.addEventListener('click', () => {
      const field = el('input', { cls: 'mycel-path', attrs: { type: 'text', 'aria-label': 'New name, with folders separated by /' } })
      field.value = path.replace(/\.md$/i, '')
      const save = button('Save', 'mycel-button mycel-edit')
      const cancel = button('Cancel')
      const problem = el('p', { cls: 'mycel-problem', attrs: { hidden: '' } })
      const form = el('form', { cls: 'mycel-inline' }, [field, save, cancel, problem])
      heading.replaceChildren(form)
      field.focus()
      const done = (): void => drawHeading(heading, docId)
      cancel.addEventListener('click', done)
      save.type = 'submit'
      form.addEventListener('submit', (event) => {
        event.preventDefault()
        try {
          open.rename(docId, `${field.value.trim().replace(/^\/+|\/+$/g, '')}.md`)
          done()
        } catch (error) {
          problem.textContent = errorText(error)
          problem.hidden = false
        }
      })
    })
  }

  const drawNode = (node: TreeNode, into: HTMLElement): void => {
    const list = el('ul', { cls: 'mycel-tree' })
    for (const [name, child] of Array.from(node.folders).sort(([a], [b]) => a.localeCompare(b))) {
      const details = el('details', { attrs: { open: '' } }, [el('summary', { text: name })])
      drawNode(child, details)
      list.append(el('li', { cls: 'mycel-tree-folder' }, [details]))
    }
    for (const { item, kind, name } of node.items.sort((a, b) => a.name.localeCompare(b.name))) {
      const row = button(name, `mycel-tree-item mycel-tree-${kind}`)
      if (shown?.id === item.id) row.setAttribute('aria-current', 'true')
      row.addEventListener('click', () => {
        if (kind === 'note') void showFolderNote(item.id)
        else showFile(item, kind)
      })
      list.append(el('li', {}, [row]))
    }
    into.append(list)
  }

  const drawTree = (): void => {
    const notes = open.noteList()
    const files = open.fileList()
    const tools = el('div', { cls: 'mycel-explorer-tools' })
    if (editing) {
      const create = button('New note', 'mycel-button mycel-edit')
      tools.append(create)
      create.addEventListener('click', () => {
        const field = el('input', { cls: 'mycel-path', attrs: { type: 'text', placeholder: 'Name, or Folder/Name', 'aria-label': 'Name of the new note' } })
        const save = button('Create', 'mycel-button mycel-edit')
        save.type = 'submit'
        const cancel = button('Cancel')
        const problem = el('p', { cls: 'mycel-problem', attrs: { hidden: '' } })
        const form = el('form', { cls: 'mycel-inline' }, [field, save, cancel, problem])
        tools.replaceChildren(form)
        field.focus()
        cancel.addEventListener('click', () => drawTree())
        form.addEventListener('submit', (event) => {
          event.preventDefault()
          const path = `${field.value.trim().replace(/^\/+|\/+$/g, '')}.md`
          save.disabled = true
          open.createNote(path).then(
            (docId) => void showFolderNote(docId),
            (error: unknown) => {
              save.disabled = false
              problem.textContent = errorText(error)
              problem.hidden = false
            }
          )
        })
      })
    }
    const tree = el('div', { cls: 'mycel-tree-top' })
    if (notes.length === 0 && files.length === 0) tree.append(el('p', { cls: 'mycel-muted', text: 'The folder is empty.' }))
    else drawNode(treeOf(notes, files), tree)
    explorer.replaceChildren(tools, tree)
  }

  // Someone else changed the folder: the tree drawn again - unless the guest is typing a name into it -, and the open
  // note's path along with it.
  open.index.onChange(() => {
    if (!explorer.querySelector('form')) drawTree()
    if (shown?.kind === 'note') {
      const id = shown.id
      if (!open.index.note(id) || !open.noteList().some((item) => item.id === id)) showNothing('This note was moved out of the folder, or deleted.')
      else {
        const heading = pane.querySelector<HTMLElement>('.mycel-pane-head')
        if (heading && !heading.querySelector('form')) drawHeading(heading, id)
      }
    }
  })
  showNothing(open.noteList().length > 0 ? 'Pick a note on the left.' : 'The folder is empty.')
}

/**
 * Keeps the page's files for opening a link offline (L8, `sw.ts`). A new version is said, never swapped in under a guest
 * typing: the page goes on with what it loaded until they reload. Said only when the worker taking over keeps another
 * build than the page runs: online the page comes from the network, so a worker new since the last visit usually
 * brings the very build the page already runs - and the notice, taken for news of the note, changed nothing (1.0.16).
 */
function keepForOffline(): void {
  if (!('serviceWorker' in navigator)) return
  const workers = navigator.serviceWorker
  const registered = workers.register(`${LINK_PAGE}sw.js`, { scope: LINK_PAGE }).catch(() => null)
  workers.addEventListener('message', (event: MessageEvent) => {
    const build = (event.data as { build?: unknown } | null)?.build
    if (typeof build !== 'string' || build === PAGE_BUILD || document.querySelector('.mycel-update')) return
    const reload = button('Reload')
    reload.addEventListener('click', () => location.reload())
    document.body.append(
      el('div', { cls: 'mycel-update', attrs: { role: 'status' } }, [el('span', { text: 'This page was updated on the server. Reload to use the new version.' }), reload])
    )
  })
  workers.startMessages()
  workers.addEventListener('controllerchange', () => workers.controller?.postMessage('build'))
  // Opened offline, the page is the kept one; back online, the server may have a newer one.
  window.addEventListener('online', () => {
    void registered.then((registration) => registration?.update()).catch(() => undefined)
  })
}

async function start(): Promise<void> {
  const root = document.getElementById('app')
  if (!root) return
  keepForOffline()
  namePrints()
  const vault = await GuestVault.open().catch(() => null)
  const { pathname, hash } = location
  if (pathname === LINK_PAGE || pathname === LINK_PAGE.slice(0, -1)) {
    showVault(root, vault)
    return
  }
  // Browsers hand out WebCrypto only on a secure address - https, or this computer itself. Over plain http no link
  // opens, and the browser says only that a function is missing ("reading 'importKey'", 1.0.13).
  if (!window.isSecureContext) {
    message(
      root,
      'This link needs an https:// address',
      `Browsers allow the encryption this page needs only on a secure address: https://, or this computer itself. This link was opened at ${location.origin}. Ask whoever sent it for its https:// address - the server's reverse proxy gives it one.`
    )
    return
  }
  let secret = hash.replace(/^#/, '')
  let keys = await linkFromAddress(pathname, hash)
  if (!keys) {
    // `/s/<id>` without its key - a reload of a page whose address lost it: the guest vault may hold it.
    const id = new RegExp(`^${LINK_PAGE}([0-9a-f]{32})/?$`).exec(pathname)?.[1]
    const kept = id && vault ? await vault.get(id) : null
    if (kept) {
      secret = kept.secret
      keys = await linkFromAddress(pathname, `#${kept.secret}`)
    }
  }
  if (!keys) {
    message(root, 'This link is incomplete', 'The address lacks its key - the part after the "#". Open the whole link you were sent.')
    return
  }
  await showShare(root, vault, keys, secret)
}

void start().catch((error: unknown) => {
  const root = document.getElementById('app')
  if (root) message(root, 'Something went wrong', errorText(error))
})
