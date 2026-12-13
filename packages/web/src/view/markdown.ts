import { HighlightStyle, Language, defineLanguageFacet, languageDataProp, syntaxHighlighting } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { Tag, tags } from '@lezer/highlight'
import { GFM, parser, type BlockContext, type InlineContext, type Line, type MarkdownConfig } from '@lezer/markdown'

// Markdown in the editor: the parser of `@lezer/markdown` with GitHub's extensions (tables, task lists, strikethrough)
// and Obsidian's own syntax (1.0.17): wikilinks and embeds, `$` and `$$` formulas, `==highlights==`, `#tags`,
// `%%comments%%` and the frontmatter. The text stays text: nothing of a note ever becomes HTML (docs/PHASE9.md,
// "Rendering") - what the live preview shows instead of it is made with the DOM's methods (`livePreview.ts`).

/** The look of what Obsidian adds to Markdown, as classes for the source view. */
const obsidian = {
  math: Tag.define(),
  highlight: Tag.define(),
  hashtag: Tag.define(),
  frontmatter: Tag.define()
}

const BRACKET = 91
const BANG = 33
const DOLLAR = 36
const EQUALS = 61
const HASH = 35
const PERCENT = 37
const BACKSLASH = 92

/** Where `close` ends a stretch that starts at `from` and stays on one line; -1 when it does not. */
function closingOnLine(cx: InlineContext, from: number, close: string): number {
  const rest = cx.slice(from, cx.end)
  const at = rest.indexOf(close)
  if (at < 0 || rest.slice(0, at).includes('\n')) return -1
  return from + at
}

/** `[[target|alias]]` and `![[target]]`: Obsidian's links and embeds, on one line. */
const wikilinks: MarkdownConfig = {
  defineNodes: [
    { name: 'Wikilink', style: tags.link },
    { name: 'Embed', style: tags.link },
    { name: 'WikilinkMark', style: tags.processingInstruction }
  ],
  parseInline: [
    {
      name: 'Embed',
      parse(cx, next, pos) {
        if (next !== BANG || cx.char(pos + 1) !== BRACKET || cx.char(pos + 2) !== BRACKET) return -1
        const close = closingOnLine(cx, pos + 3, ']]')
        if (close <= pos + 3) return -1
        return cx.addElement(cx.elt('Embed', pos, close + 2, [cx.elt('WikilinkMark', pos, pos + 3), cx.elt('WikilinkMark', close, close + 2)]))
      },
      before: 'Image'
    },
    {
      name: 'Wikilink',
      parse(cx, next, pos) {
        if (next !== BRACKET || cx.char(pos + 1) !== BRACKET) return -1
        const close = closingOnLine(cx, pos + 2, ']]')
        if (close <= pos + 2 || cx.slice(pos + 2, close).includes('[[')) return -1
        return cx.addElement(cx.elt('Wikilink', pos, close + 2, [cx.elt('WikilinkMark', pos, pos + 2), cx.elt('WikilinkMark', close, close + 2)]))
      },
      before: 'Link'
    }
  ]
}

function isSpace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === -1
}

/**
 * Formulas as Obsidian reads them: `$x$` inline - no space inside either dollar, the closing one not followed by a digit,
 * so "$5 and $10" stays text -, `$$x$$` on a line of its own or across lines as a block, and inline too.
 */
const math: MarkdownConfig = {
  defineNodes: [
    { name: 'InlineMath', style: obsidian.math },
    { name: 'BlockMath', block: true, style: obsidian.math },
    { name: 'MathMark', style: tags.processingInstruction }
  ],
  parseInline: [
    {
      name: 'InlineMath',
      parse(cx, next, pos) {
        if (next !== DOLLAR) return -1
        if (cx.char(pos + 1) === DOLLAR) {
          const close = closingOnLine(cx, pos + 2, '$$')
          if (close <= pos + 2) return -1
          return cx.addElement(cx.elt('InlineMath', pos, close + 2, [cx.elt('MathMark', pos, pos + 2), cx.elt('MathMark', close, close + 2)]))
        }
        if (isSpace(cx.char(pos + 1))) return -1
        for (let at = pos + 1; at < cx.end; at += 1) {
          const code = cx.char(at)
          if (code === 10) return -1
          if (code === BACKSLASH) {
            at += 1
            continue
          }
          if (code !== DOLLAR) continue
          if (isSpace(cx.char(at - 1))) return -1
          const after = cx.char(at + 1)
          if (after >= 48 && after <= 57) return -1
          return cx.addElement(cx.elt('InlineMath', pos, at + 1, [cx.elt('MathMark', pos, pos + 1), cx.elt('MathMark', at, at + 1)]))
        }
        return -1
      },
      before: 'Escape'
    }
  ],
  parseBlock: [
    {
      name: 'BlockMath',
      parse(cx: BlockContext, line: Line) {
        const text = line.text.slice(line.pos)
        if (!text.startsWith('$$')) return false
        const from = cx.lineStart + line.pos
        let to = cx.lineStart + line.text.length
        const closedAt = (body: string): boolean => /\$\$\s*$/.test(body)
        if (closedAt(text.slice(2)) && text.slice(2).trim().length > 2) {
          cx.nextLine()
        } else {
          while (cx.nextLine()) {
            to = cx.lineStart + line.text.length
            if (closedAt(line.text)) {
              cx.nextLine()
              break
            }
          }
        }
        cx.addElement(cx.elt('BlockMath', from, to))
        return true
      },
      // `$$` on a line of its own ends the paragraph above it, as in Obsidian.
      endLeaf: (_cx, line) => line.text.slice(line.pos).startsWith('$$'),
      before: 'FencedCode'
    }
  ]
}

/** `==highlighted==`, delimited as GitHub's strikethrough is. */
const highlightDelimiter = { resolve: 'Highlight', mark: 'HighlightMark' }

const highlight: MarkdownConfig = {
  defineNodes: [
    { name: 'Highlight', style: obsidian.highlight },
    { name: 'HighlightMark', style: tags.processingInstruction }
  ],
  parseInline: [
    {
      name: 'Highlight',
      parse(cx, next, pos) {
        if (next !== EQUALS || cx.char(pos + 1) !== EQUALS || cx.char(pos + 2) === EQUALS) return -1
        const before = cx.slice(pos - 1, pos)
        const after = cx.slice(pos + 2, pos + 3)
        const spaceBefore = /\s|^$/.test(before)
        const spaceAfter = /\s|^$/.test(after)
        return cx.addDelimiter(highlightDelimiter, pos, pos + 2, !spaceAfter, !spaceBefore)
      },
      after: 'Emphasis'
    }
  ]
}

/** What may follow `#` in a tag, as Obsidian has it: no space and no punctuation but `_`, `-` and `/`. */
const TAG_CHAR = /[^\s!-,.:-@[-^`{-~]/u

/** `#tag`, after the start of a line or a space, and not only digits. */
const hashtags: MarkdownConfig = {
  defineNodes: [{ name: 'Hashtag', style: obsidian.hashtag }],
  parseInline: [
    {
      name: 'Hashtag',
      parse(cx, next, pos) {
        if (next !== HASH) return -1
        if (pos > cx.offset && !isSpace(cx.char(pos - 1))) return -1
        let end = pos + 1
        while (end < cx.end) {
          const char = cx.slice(end, end + 1)
          if (!TAG_CHAR.test(char)) break
          end += 1
        }
        const name = cx.slice(pos + 1, end)
        if (name === '' || /^\d+$/.test(name)) return -1
        return cx.addElement(cx.elt('Hashtag', pos, end))
      },
      before: 'Emphasis'
    }
  ]
}

/** `%%comments%%`, shown in the editor and left out when reading - across lines inside one paragraph, too. */
const comments: MarkdownConfig = {
  defineNodes: [{ name: 'ObsidianComment', style: tags.comment }],
  parseInline: [
    {
      name: 'ObsidianComment',
      parse(cx, next, pos) {
        if (next !== PERCENT || cx.char(pos + 1) !== PERCENT) return -1
        const at = cx.slice(pos + 2, cx.end).indexOf('%%')
        if (at < 0) return -1
        return cx.addElement(cx.elt('ObsidianComment', pos, pos + 2 + at + 2))
      },
      before: 'Emphasis'
    }
  ]
}

/** A key of YAML and what it holds, as the first line of the properties is. */
function keyLine(text: string): boolean {
  return /^[^\s:#-][^:]*:(\s|$)/.test(text)
}

/** A line of YAML as frontmatter has it: a key, a list item, something indented, a comment, or nothing. */
function yamlLine(text: string): boolean {
  return /^(\s*$|\s*#|\s*-(\s|$)|\s+\S|[^\s:][^:]*:(\s|$))/.test(text)
}

function closesFrontmatter(text: string): boolean {
  return /^(---|\.\.\.)\s*$/.test(text)
}

/**
 * The properties at the very start of a note, between two `---` lines. The parser sees one line at a time, so a line
 * that cannot be YAML ends it unclosed - the preview then shows those lines as they are; read as a rule and a heading,
 * `title: x` came out as a second-level heading.
 */
const frontmatter: MarkdownConfig = {
  defineNodes: [{ name: 'Frontmatter', block: true, style: obsidian.frontmatter }],
  parseBlock: [
    {
      name: 'Frontmatter',
      parse(cx: BlockContext, line: Line) {
        if (cx.lineStart !== 0 || !/^---\s*$/.test(line.text)) return false
        const next = cx.peekLine()
        // A rule followed by an empty line or a heading is a rule: the properties start with a key, or are empty.
        if (!keyLine(next) && !closesFrontmatter(next)) return false
        let to = line.text.length
        while (cx.nextLine()) {
          if (closesFrontmatter(line.text)) {
            to = cx.lineStart + line.text.length
            cx.nextLine()
            break
          }
          if (!yamlLine(line.text)) break
          to = cx.lineStart + line.text.length
        }
        cx.addElement(cx.elt('Frontmatter', 0, to))
        return true
      },
      before: 'HorizontalRule'
    }
  ]
}

// Brackets alone pair themselves: a quote typed into prose is an apostrophe as often as not.
const data = defineLanguageFacet({ commentTokens: { block: { open: '<!--', close: '-->' } }, closeBrackets: { brackets: ['(', '[', '{'] } })

/** The parser the page reads notes with - the live preview and the reading view walk its tree. */
export const markdownParser = parser.configure([
  GFM,
  wikilinks,
  math,
  highlight,
  hashtags,
  comments,
  frontmatter,
  { props: [languageDataProp.add({ Document: data })] }
])

const markdown = new Language(data, markdownParser, [], 'markdown')

const look = HighlightStyle.define([
  { tag: tags.heading1, class: 'mycel-h mycel-h1' },
  { tag: tags.heading2, class: 'mycel-h mycel-h2' },
  { tag: tags.heading3, class: 'mycel-h mycel-h3' },
  { tag: tags.heading4, class: 'mycel-h mycel-h4' },
  { tag: tags.heading5, class: 'mycel-h mycel-h5' },
  { tag: tags.heading6, class: 'mycel-h mycel-h6' },
  { tag: tags.strong, class: 'mycel-strong' },
  { tag: tags.emphasis, class: 'mycel-em' },
  { tag: tags.strikethrough, class: 'mycel-strike' },
  { tag: tags.monospace, class: 'mycel-code' },
  { tag: [tags.link, tags.url], class: 'mycel-link' },
  { tag: tags.quote, class: 'mycel-quote' },
  { tag: tags.processingInstruction, class: 'mycel-mark' },
  { tag: tags.contentSeparator, class: 'mycel-rule' },
  { tag: tags.comment, class: 'mycel-comment' },
  { tag: obsidian.math, class: 'mycel-math-source' },
  { tag: obsidian.highlight, class: 'mycel-highlight' },
  { tag: obsidian.hashtag, class: 'mycel-tag' },
  { tag: obsidian.frontmatter, class: 'mycel-frontmatter' }
])

export function markdownSupport(): Extension {
  return [markdown.extension, syntaxHighlighting(look)]
}
