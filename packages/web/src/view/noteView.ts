import type * as Y from 'yjs'
import type { Awareness } from 'y-protocols/awareness'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { editorSyncExtension, type EditorSession, type EditorSyncHost, type NoteRef } from '../../../plugin/src/editor/binding.js'
import { markdownSupport } from './markdown.js'
import { installDomHelpers } from './domHelpers.js'
import { pictureEmbeds, type PictureResolver } from './embeds.js'

export interface NoteViewOptions {
  /** Everyone's carets, the guest's own included; null draws none. */
  awareness: Awareness | null
  /** A link that may only read: nothing typed reaches the note. */
  readOnly: boolean
  /** Where the pictures the note embeds come from; none shown without. */
  pictures?: PictureResolver
  /** The note's path in its share, for the binding to tell one note from the next. */
  path?: string
}

/**
 * A note as a guest sees it: CodeMirror bound to the document's text by the plugin's own binding (`editor/binding.ts`)
 * - the same rules as in Obsidian: a change applied in the coordinates it was made in, remote changes kept out of the
 * guest's undo, carets anchored as CodeMirror anchors a selection (invariants 9 and 11).
 */
export class NoteView {
  readonly view: EditorView

  constructor(host: HTMLElement, text: Y.Text, options: NoteViewOptions) {
    installDomHelpers()
    // In a document CodeMirror writes its own styles into a <style> element, which the page's policy refuses
    // (`style-src 'self'`); in a shadow root it puts them into a constructed stylesheet, which the policy leaves alone.
    // The page's own stylesheet does not reach into a shadow root, so it is linked there again (cached, the same file).
    const shadow = host.attachShadow({ mode: 'open' })
    const parent = document.createElement('div')
    parent.className = 'mycel-editor'
    const stylesheet = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]')
    if (stylesheet) {
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = stylesheet.href
      shadow.append(link)
    }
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
    const extensions = [
      EditorView.lineWrapping,
      markdownSupport(),
      history(),
      keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
      editorSyncExtension(sync, () => note)
    ]
    if (options.pictures) extensions.push(pictureEmbeds(options.pictures))
    if (options.readOnly) extensions.push(EditorState.readOnly.of(true), EditorView.editable.of(false))
    this.view = new EditorView({ parent, root: shadow, state: EditorState.create({ doc: initial, extensions }) })
  }

  destroy(): void {
    this.view.destroy()
  }
}
