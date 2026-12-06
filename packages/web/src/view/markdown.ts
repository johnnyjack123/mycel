import { HighlightStyle, Language, defineLanguageFacet, languageDataProp, syntaxHighlighting } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { tags } from '@lezer/highlight'
import { GFM, parser } from '@lezer/markdown'

// Markdown in the editor: the parser of `@lezer/markdown` with GitHub's extensions (tables, task lists, strikethrough),
// and a look of our own - headings sized, emphasis, code, quotes and links marked. The text stays text: nothing of a
// note ever becomes HTML (docs/PHASE9.md, "Rendering").

const data = defineLanguageFacet({ commentTokens: { block: { open: '<!--', close: '-->' } } })

const markdown = new Language(
  data,
  parser.configure([GFM, { props: [languageDataProp.add({ Document: data })] }]),
  [],
  'markdown'
)

const look = HighlightStyle.define([
  { tag: tags.heading1, class: 'mycel-h mycel-h1' },
  { tag: tags.heading2, class: 'mycel-h mycel-h2' },
  { tag: tags.heading3, class: 'mycel-h mycel-h3' },
  { tag: [tags.heading4, tags.heading5, tags.heading6], class: 'mycel-h mycel-h4' },
  { tag: tags.strong, class: 'mycel-strong' },
  { tag: tags.emphasis, class: 'mycel-em' },
  { tag: tags.strikethrough, class: 'mycel-strike' },
  { tag: tags.monospace, class: 'mycel-code' },
  { tag: [tags.link, tags.url], class: 'mycel-link' },
  { tag: tags.quote, class: 'mycel-quote' },
  { tag: tags.processingInstruction, class: 'mycel-mark' },
  { tag: tags.contentSeparator, class: 'mycel-rule' },
  { tag: tags.comment, class: 'mycel-comment' }
])

export function markdownSupport(): Extension {
  return [markdown.extension, syntaxHighlighting(look)]
}
