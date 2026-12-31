import type * as Y from 'yjs'
import type { Awareness } from 'y-protocols/awareness'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { make } from './dom.js'
import { editorSyncExtension, type EditorSession, type EditorSyncHost, type NoteRef } from '../../../plugin/src/editor/binding.js'
import { markdownSupport } from './markdown.js'
import { installDomHelpers } from './domHelpers.js'
import { pictureEmbeds, type PictureResolver } from './embeds.js'
import { livePreview } from './livePreview.js'

/** How a note is shown, as Obsidian has it (1.0.17): the live preview, the source as written, or rendered to read. */
export type NoteMode = 'live' | 'source' | 'reading'

export interface NoteViewOptions {
  /** Everyone's carets, the guest's own included; null draws none. */
  awareness: Awareness | null
  /** A link that may only read: nothing typed reaches the note. */
  readOnly: boolean
  /** How it is shown first. */
  mode: NoteMode
  /** Where the pictures the note embeds come from; none shown without. */
  pictures?: PictureResolver
  /** The note's path in its share, for the binding to tell one note from the next. */
  path?: string
  /** Whether a link names a note of the share, and opening it - a folder's notes; a note shared alone has none. */
  hasNote?: (target: string) => boolean
  openNote?: (target: string) => void
}

/**
 * A note as a guest sees it: CodeMirror bound to the document's text by the plugin's own binding (`editor/binding.ts`)
 * - the same rules as in Obsidian: a change applied in the coordinates it was made in, remote changes kept out of the
 * guest's undo, carets anchored as CodeMirror anchors a selection (invariants 9 and 11).
 */
export class NoteView {
  readonly view: EditorView
  private readonly shown = new Compartment()
  private modeNow: NoteMode

  constructor(
    host: HTMLElement,
    text: Y.Text,
    private readonly options: NoteViewOptions
  ) {
    installDomHelpers()
    // In a document CodeMirror writes its own styles into a <style> element, which the page's policy refuses
    // (`style-src 'self'`); in a shadow root it puts them into a constructed stylesheet, which the policy leaves alone.
    // The page's own stylesheet does not reach into a shadow root, so its rules go into one of those too
    // (`adoptPageStyles`, once the editor is built).
    const shadow = host.attachShadow({ mode: 'open' })
    const parent = make('div')
    parent.className = 'mycel-editor'
    shadow.append(parent)

    const note: NoteRef = { path: options.path ?? 'shared note' }
    // The editor starts from the document's text, so a text it shows was typed by nobody when it is that one or the
    // document's now - never anything to merge (`resolve` is reached only for edits typed before binding).
    const initial = text.toString()
    const session: EditorSession = {
      ytext: text,
      awareness: options.awareness,
      readOnly: options.readOnly,
      isUnedited: (shown) => shown === initial || shown === text.toString(),
      recentWrite: () => null,
      resolve: (_shown, shared) => Promise.resolve(shared),
      agreedText: () => text.toString(),
      isStale: () => false,
      release: () => undefined
    }
    const sync: EditorSyncHost = {
      acquire: () => Promise.resolve(session),
      attached: () => undefined,
      detached: () => undefined
    }
    this.modeNow = this.allowed(options.mode)
    const extensions = [
      EditorView.lineWrapping,
      markdownSupport(),
      history(),
      // As Obsidian's "Auto pair brackets": the closing one comes along, is typed over, and goes with a Backspace.
      closeBrackets(),
      keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
      editorSyncExtension(sync, () => note),
      this.shown.of(this.modeExtension(this.modeNow))
    ]
    if (options.readOnly) extensions.push(EditorState.readOnly.of(true), EditorView.editable.of(false))
    this.view = new EditorView({ parent, root: shadow, state: EditorState.create({ doc: initial, extensions }) })
    adoptPageStyles(shadow)
  }

  get mode(): NoteMode {
    return this.modeNow
  }

  /** A link that may only read has no live preview: there is no cursor to show the text under. */
  private allowed(mode: NoteMode): NoteMode {
    return this.options.readOnly && mode === 'live' ? 'reading' : mode
  }

  private modeExtension(mode: NoteMode): Extension {
    if (mode === 'source') return this.options.pictures ? pictureEmbeds(this.options.pictures) : []
    const preview = livePreview(mode, {
      pictures: this.options.pictures,
      hasNote: this.options.hasNote,
      openNote: this.options.openNote,
      mayEdit: !this.options.readOnly
    })
    return mode === 'reading' ? [preview, EditorState.readOnly.of(true), EditorView.editable.of(false)] : preview
  }

  setMode(mode: NoteMode): void {
    const next = this.allowed(mode)
    if (next === this.modeNow) return
    this.modeNow = next
    this.view.dispatch({ effects: this.shown.reconfigure(this.modeExtension(next)) })
  }

  destroy(): void {
    this.view.destroy()
  }
}

/**
 * The page's stylesheet in a shadow root: its rules copied into a constructed stylesheet and adopted in front of
 * CodeMirror's, which therefore wins where both say as much - as it did over the `<link>` to the same file that stood
 * there before, and which Obsidian's directory refuses (1.1.1). A stylesheet not loaded yet is copied once it is.
 * Nothing where the browser adopts no stylesheets (jsdom).
 */
function adoptPageStyles(shadow: ShadowRoot): void {
  const link = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]')
  if (!link || typeof CSSStyleSheet === 'undefined' || !('adoptedStyleSheets' in shadow)) return
  const adopt = (): void => {
    if (!link.sheet) return
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(Array.from(link.sheet.cssRules, (rule) => rule.cssText).join('\n'))
    shadow.adoptedStyleSheets = [sheet, ...shadow.adoptedStyleSheets]
  }
  if (link.sheet) adopt()
  else link.addEventListener('load', adopt, { once: true })
}
