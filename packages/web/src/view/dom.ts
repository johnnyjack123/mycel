/** Every element the page makes: a browser has none of Obsidian's helpers for it. Text goes in as text, never as HTML. */
export function make<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  if (cls) element.className = cls
  if (text !== undefined) element.textContent = text
  return element
}
