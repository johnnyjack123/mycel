// The plugin's editor binding draws carets with Obsidian's element helpers (`createSpan`, and `createSpan` on an
// element), which Obsidian adds to every window and a browser has not. The two the binding uses, made here before it
// runs - nothing else of Obsidian's is assumed.

import { make } from './dom.js'

interface SpanOptions {
  cls?: string
  text?: string
}

declare global {
  function createSpan(options?: SpanOptions): HTMLSpanElement
  interface HTMLElement {
    createSpan(options?: SpanOptions): HTMLSpanElement
  }
}

function span(options: SpanOptions = {}): HTMLSpanElement {
  const element = make('span')
  if (options.cls) element.className = options.cls
  if (options.text !== undefined) element.textContent = options.text
  return element
}

/** Makes Obsidian's `createSpan` where it is missing. */
export function installDomHelpers(): void {
  const scope = window as unknown as Record<string, unknown>
  if (typeof scope.createSpan !== 'function') scope.createSpan = span
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>
  if (typeof proto.createSpan !== 'function') {
    proto.createSpan = function (this: HTMLElement, options?: SpanOptions): HTMLSpanElement {
      return this.appendChild(span(options))
    }
  }
}
