import type * as Y from 'yjs'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { textEdits } from '@mycel/shared'
import { markdownSupport } from './markdown.js'

/**
 * A note as a guest reads it: CodeMirror showing the document's text, read only, and following every change that
 * arrives. The view is brought to the text by a diff, never replaced whole, so the reader's place stays where it was.
 */
export class NoteView {
  readonly view: EditorView
  private readonly follow: () => void

  constructor(
    host: HTMLElement,
    private readonly text: Y.Text
  ) {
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
    this.view = new EditorView({
      parent,
      root: shadow,
      state: EditorState.create({
        doc: text.toString(),
        extensions: [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.lineWrapping, markdownSupport()]
      })
    })
    this.follow = () => this.align()
    text.observe(this.follow)
  }

  private align(): void {
    const current = this.view.state.doc.toString()
    const edits = textEdits(current, this.text.toString())
    if (edits.length === 0) return
    this.view.dispatch({ changes: edits.map((edit) => ({ from: edit.from, to: edit.to, insert: edit.insert })) })
  }

  destroy(): void {
    this.text.unobserve(this.follow)
    this.view.destroy()
  }
}
