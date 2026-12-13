import katex from 'katex'

// Formulas (1.0.17, the user's choice): KaTeX, written as MathML only - no fonts to load and no inline styles, which
// the page's policy forbids - and drawn by the browser. KaTeX builds the DOM itself, element by element; nothing of the
// note is read as HTML. `\href`, `\url` and the like stay off (`trust: false`): a formula opens nothing.

/**
 * A letter's look KaTeX writes as `mathvariant` (`\mathbb{R}`, `\mathcal{F}`), which MathML Core leaves to the font:
 * browsers draw a plain R. Written as the letter Unicode has for it instead - the way the formula looks in Obsidian.
 * Each: where A, a and 0 lie (0 where there are no digits), and the letters Unicode had before the block (holes in it).
 */
const VARIANTS: Record<string, { upper: number; lower: number; digit: number; holes: Record<string, number> }> = {
  bold: { upper: 0x1d400, lower: 0x1d41a, digit: 0x1d7ce, holes: {} },
  italic: { upper: 0x1d434, lower: 0x1d44e, digit: 0, holes: { h: 0x210e } },
  'bold-italic': { upper: 0x1d468, lower: 0x1d482, digit: 0, holes: {} },
  script: {
    upper: 0x1d49c,
    lower: 0x1d4b6,
    digit: 0,
    holes: { B: 0x212c, E: 0x2130, F: 0x2131, H: 0x210b, I: 0x2110, L: 0x2112, M: 0x2133, R: 0x211b, e: 0x212f, g: 0x210a, o: 0x2134 }
  },
  'bold-script': { upper: 0x1d4d0, lower: 0x1d4ea, digit: 0, holes: {} },
  fraktur: { upper: 0x1d504, lower: 0x1d51e, digit: 0, holes: { C: 0x212d, H: 0x210c, I: 0x2111, R: 0x211c, Z: 0x2128 } },
  'double-struck': {
    upper: 0x1d538,
    lower: 0x1d552,
    digit: 0x1d7d8,
    holes: { C: 0x2102, H: 0x210d, N: 0x2115, P: 0x2119, Q: 0x211a, R: 0x211d, Z: 0x2124 }
  },
  'bold-fraktur': { upper: 0x1d56c, lower: 0x1d586, digit: 0, holes: {} },
  'sans-serif': { upper: 0x1d5a0, lower: 0x1d5ba, digit: 0x1d7e2, holes: {} },
  'bold-sans-serif': { upper: 0x1d5d4, lower: 0x1d5ee, digit: 0x1d7ec, holes: {} },
  'sans-serif-italic': { upper: 0x1d608, lower: 0x1d622, digit: 0, holes: {} },
  'sans-serif-bold-italic': { upper: 0x1d63c, lower: 0x1d656, digit: 0, holes: {} },
  monospace: { upper: 0x1d670, lower: 0x1d68a, digit: 0x1d7f6, holes: {} }
}

/** A text in one of the looks above; what Unicode has no letter for stays as it is. */
export function inVariant(text: string, variant: string): string {
  const table = VARIANTS[variant]
  if (!table) return text
  let out = ''
  for (const char of text) {
    const hole = table.holes[char]
    const code = char.charCodeAt(0)
    if (hole !== undefined) out += String.fromCodePoint(hole)
    else if (code >= 65 && code <= 90) out += String.fromCodePoint(table.upper + code - 65)
    else if (code >= 97 && code <= 122) out += String.fromCodePoint(table.lower + code - 97)
    else if (code >= 48 && code <= 57 && table.digit) out += String.fromCodePoint(table.digit + code - 48)
    else out += char
  }
  return out
}

/** Every text below a node. */
function textsIn(node: Node, into: Node[] = []): Node[] {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) into.push(child)
    else textsIn(child, into)
  }
  return into
}

function plainVariants(root: Element): void {
  for (const element of Array.from(root.querySelectorAll('[mathvariant]'))) {
    const variant = element.getAttribute('mathvariant') ?? 'normal'
    if (variant === 'normal' || !VARIANTS[variant]) continue
    for (const text of textsIn(element)) text.textContent = inVariant(text.textContent ?? '', variant)
    // A single letter MathML would slant again; written in its look it is to stay as it is.
    element.setAttribute('mathvariant', 'normal')
  }
}

/** Draws a formula into `into`; one KaTeX cannot read is shown as written, marked, never as an error thrown. */
export function renderMath(tex: string, into: HTMLElement, display: boolean): void {
  try {
    katex.render(tex, into, {
      output: 'mathml',
      displayMode: display,
      throwOnError: false,
      trust: false,
      strict: 'ignore',
      maxSize: 50,
      maxExpand: 500
    })
    plainVariants(into)
  } catch {
    into.replaceChildren(document.createTextNode(tex))
    into.classList.add('mycel-math-error')
  }
}
