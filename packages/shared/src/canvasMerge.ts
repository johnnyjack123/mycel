import { threeWayMerge } from './diff.js'
import type { SavedAt } from './types.js'

// Two versions of a canvas, changed on two devices from the one both last agreed on, merged into one (1.1.4; the
// rules are the user's, 2026-12-19, `docs/PROGRESS.md`): per card and per edge by their `id`, never through a CRDT.
// - What one side added is taken.
// - What one side deleted and the other left as it was goes; changed on the other side - its text, its place, an
//   edge drawn to it -, it stays.
// - A card's text changed on both sides goes through the notes' merge: only the same line changed two ways keeps both
//   lines, one after the other, inside the card (invariant 4).
// - Any other field changed two ways - a card moved, resized or coloured on both devices - takes the later change.
// - Fields nobody here knows, of other plugins, are kept as they are, and the result is always valid JSON.
// Without a base, or with a side that is no canvas, there is nothing to merge: the caller keeps both files.

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Item = { [key: string]: Json }
type Canvas = { [key: string]: Json }

export interface CanvasMergeResult {
  text: string
  /** Cards whose text both sides changed in the same lines: both kept inside the card. */
  conflicts: number
}

/** A file the merge is for: Obsidian takes a canvas by its extension alone. */
export function isCanvasPath(path: string): boolean {
  return path.endsWith('.canvas')
}

/** Which side changed later: its value is taken where both changed the same field two ways. */
export interface CanvasSides {
  /** When this device's version was saved. */
  mineAt: number
  /** When the other device's version was. */
  theirsAt: number
}

/**
 * When the content an entry names was saved: as its writer said, or else when the entry was written. Partly someone
 * else's word in a shared list, so a time that is none counts as the earliest.
 */
export function savedTime(entry: { hash: string; updatedAt: number; saved?: SavedAt }): number {
  const at = entry.saved?.hash === entry.hash ? entry.saved.at : entry.updatedAt
  return typeof at === 'number' && Number.isFinite(at) ? at : 0
}

function parse(text: string): Canvas | null {
  let value: unknown
  try {
    value = JSON.parse(text.trim() === '' ? '{}' : text)
  } catch {
    return null
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const canvas = value as Canvas
  for (const list of ['nodes', 'edges']) {
    const items = canvas[list]
    if (items === undefined) continue
    if (!Array.isArray(items)) return null
    const ids = new Set<string>()
    for (const item of items) {
      // An item without an id of its own cannot be told from another: nothing to merge it by.
      if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.id !== 'string' || ids.has(item.id)) return null
      ids.add(item.id)
    }
  }
  return canvas
}

/** The same JSON, whatever the order of an object's keys. */
function same(a: Json | undefined, b: Json | undefined): boolean {
  if (a === b) return true
  if (a === undefined || b === undefined || a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((value, index) => same(value, b[index]))
  }
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && same(a[key], b[key]))
}

const items = (canvas: Canvas, list: string): Item[] => (Array.isArray(canvas[list]) ? (canvas[list] as Item[]) : [])
const byId = (list: Item[]): Map<string, Item> => new Map(list.map((item) => [item.id as string, item]))

/** Every key of the objects, in the order the first has them, then the others'. */
function keysOf(...objects: Array<Item | undefined>): string[] {
  const keys: string[] = []
  const seen = new Set<string>()
  for (const object of objects) {
    for (const key of Object.keys(object ?? {})) {
      if (seen.has(key)) continue
      seen.add(key)
      keys.push(key)
    }
  }
  return keys
}

/**
 * One object merged field by field against its base (`undefined`: none - added on both sides). `textKeys` go through
 * the notes' merge; every other field changed two ways takes the later side's value.
 */
function mergeFields(base: Item | undefined, mine: Item, theirs: Item, later: 'mine' | 'theirs', textKeys: ReadonlySet<string>, counted: { conflicts: number }): Item {
  const merged: Item = {}
  for (const key of keysOf(mine, theirs, base)) {
    const was = base?.[key]
    const here = mine[key]
    const there = theirs[key]
    let value: Json | undefined
    if (same(here, there)) value = here
    else if (same(here, was)) value = there
    else if (same(there, was)) value = here
    else if (textKeys.has(key) && typeof here === 'string' && typeof there === 'string') {
      // As a note's text, both lines one after the other where the same line changed two ways - never in markers,
      // which a canvas would show as the card's text. A line both have stands once: two devices that draw at the same
      // time merge every few seconds, each time what the last merge kept twice, and a card's text grew with every one.
      const result = threeWayMerge(typeof was === 'string' ? was : '', here, there, { markers: false, once: true })
      counted.conflicts += result.conflicts
      value = result.text
    } else value = later === 'mine' ? here : there
    if (value !== undefined) merged[key] = value
  }
  return merged
}

/** The ids of the nodes an edge joins. */
function ends(edge: Item | undefined): string[] {
  if (!edge) return []
  return [edge.fromNode, edge.toNode].filter((end): end is string => typeof end === 'string')
}

/** Nodes a side touched through its edges since the base: an edge added, or changed, there. */
function touchedByEdges(base: Map<string, Item>, side: Map<string, Item>): Set<string> {
  const touched = new Set<string>()
  for (const [id, edge] of side) {
    if (same(edge, base.get(id))) continue
    for (const end of ends(edge)) touched.add(end)
  }
  return touched
}

function mergeList(
  base: Map<string, Item>,
  mine: Item[],
  theirs: Item[],
  later: 'mine' | 'theirs',
  textKeys: ReadonlySet<string>,
  counted: { conflicts: number },
  keepAnyway: { mine: ReadonlySet<string>; theirs: ReadonlySet<string> }
): Item[] {
  const mineById = byId(mine)
  const theirsById = byId(theirs)
  const result = new Map<string, Item>()
  const decide = (id: string): Item | undefined => {
    const was = base.get(id)
    const here = mineById.get(id)
    const there = theirsById.get(id)
    if (here && there) return mergeFields(was, here, there, later, textKeys, counted)
    if (!was) return here ?? there
    // Gone on one side: it goes, unless the other side changed it since - or drew an edge to it.
    if (here) return same(here, was) && !keepAnyway.mine.has(id) ? undefined : here
    if (there) return same(there, was) && !keepAnyway.theirs.has(id) ? undefined : there
    return undefined
  }
  // This device's order - in a canvas the later is drawn on top -, then what only the other side has, in its order.
  for (const item of mine) {
    const merged = decide(item.id as string)
    if (merged) result.set(item.id as string, merged)
  }
  for (const item of theirs) {
    const id = item.id as string
    if (mineById.has(id)) continue
    const merged = decide(id)
    if (merged) result.set(id, merged)
  }
  return Array.from(result.values())
}

/** How the file was indented, to write the merge alike: Obsidian writes a canvas with tabs. */
function indentOf(text: string): string | number {
  const match = /\n([\t ]+)\S/.exec(text)
  if (!match) return '\t'
  return match[1]?.startsWith('\t') ? '\t' : (match[1]?.length ?? 2)
}

/**
 * The two versions merged, or null when they cannot be: no base, or a side that is not a canvas this can read. Equal
 * sides merge to this device's text unchanged.
 */
export function mergeCanvas(baseText: string | null, mineText: string, theirsText: string, sides: CanvasSides): CanvasMergeResult | null {
  if (mineText === theirsText) return { text: mineText, conflicts: 0 }
  if (baseText === null) return null
  const base = parse(baseText)
  const mine = parse(mineText)
  const theirs = parse(theirsText)
  if (!base || !mine || !theirs) return null
  const later = sides.theirsAt > sides.mineAt ? 'theirs' : 'mine'
  const counted = { conflicts: 0 }

  const baseNodes = byId(items(base, 'nodes'))
  const baseEdges = byId(items(base, 'edges'))
  const mineEdges = byId(items(mine, 'edges'))
  const theirsEdges = byId(items(theirs, 'edges'))
  const nodes = mergeList(baseNodes, items(mine, 'nodes'), items(theirs, 'nodes'), later, new Set(['text']), counted, {
    mine: touchedByEdges(baseEdges, mineEdges),
    theirs: touchedByEdges(baseEdges, theirsEdges)
  })
  const kept = new Set(nodes.map((node) => node.id as string))
  // An edge needs both of its ends: one whose card went on both sides goes with it.
  const edges = mergeList(baseEdges, items(mine, 'edges'), items(theirs, 'edges'), later, new Set(), counted, { mine: new Set(), theirs: new Set() }).filter(
    (edge) => ends(edge).every((end) => kept.has(end))
  )

  // Whatever else the file holds - another plugin's fields - merged as a card's fields are, in this device's order.
  const without = (canvas: Canvas): Item => Object.fromEntries(Object.entries(canvas).filter(([key]) => key !== 'nodes' && key !== 'edges'))
  const rest = mergeFields(without(base), without(mine), without(theirs), later, new Set(), counted)
  const merged: Canvas = {}
  for (const key of keysOf(mine, theirs, base)) {
    if (key === 'nodes') merged.nodes = nodes
    else if (key === 'edges') merged.edges = edges
    else if (key in rest) merged[key] = rest[key]
  }
  return { text: JSON.stringify(merged, null, indentOf(mineText)), conflicts: counted.conflicts }
}

/** Whether two canvases hold the same, whatever the order of their cards and how the file is written. */
export function sameCanvas(aText: string, bText: string): boolean {
  if (aText === bText) return true
  const [a, b] = [parse(aText), parse(bText)]
  if (!a || !b) return false
  const alike = (list: string): boolean => {
    const [mine, theirs] = [byId(items(a, list)), byId(items(b, list))]
    return mine.size === theirs.size && Array.from(mine).every(([id, item]) => same(item, theirs.get(id)))
  }
  const rest = (canvas: Canvas): Canvas => Object.fromEntries(Object.entries(canvas).filter(([key]) => key !== 'nodes' && key !== 'edges'))
  return alike('nodes') && alike('edges') && same(rest(a), rest(b))
}

/** How many characters differ between what two texts begin and end with alike. */
function apart(a: string, b: string): number {
  const most = Math.min(a.length, b.length)
  let start = 0
  while (start < most && a[start] === b[start]) start += 1
  let end = 0
  while (end < most - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1
  return a.length + b.length - 2 * (start + end)
}

/** Whether `saved` was made with everything on screen that `next` changed since `was`. */
function shows(was: Canvas, next: Canvas, saved: Canvas): boolean {
  for (const list of ['nodes', 'edges']) {
    const [before, after, now] = [byId(items(was, list)), byId(items(next, list)), byId(items(saved, list))]
    for (const [id, item] of after) {
      const older = before.get(id)
      if (same(item, older)) continue
      const here = now.get(id)
      if (!here) return false
      if (older && apart(JSON.stringify(here), JSON.stringify(item)) >= apart(JSON.stringify(here), JSON.stringify(older))) return false
    }
    for (const id of before.keys()) if (!after.has(id) && now.has(id)) return false
  }
  return true
}

/**
 * Which of the versions a canvas's file had just now, the oldest first, its open view was made from when it saved
 * `saved`: the view may not have read yet what another device's change wrote under it. Found by what each version
 * changed - missing from what was saved, the view never showed it. In doubt the older one: merged against that, nothing
 * is lost; taken for made from the newer one, what that brought would count as deleted here.
 */
export function canvasShown(versions: string[], saved: string): number {
  const now = parse(saved)
  const had = versions.map(parse)
  if (!now || had.some((version) => version === null)) return 0
  let shown = 0
  // A card or edge one of the versions brought: the view showed that one, or a later one, since nobody else makes its id.
  // Never a card the view merely holds alike: the same change made on both devices - two people ticking one box - told
  // of a version the view never showed, and the card that one brought besides counted as deleted here (audit 12, L2).
  for (const list of ['nodes', 'edges']) {
    const lists = (had as Canvas[]).map((version) => byId(items(version, list)))
    for (const id of byId(items(now, list)).keys()) shown = Math.max(shown, lists.findIndex((version) => version.has(id)))
  }
  // From that one on, each whose every change is there; one whose change was changed over again in the next is passed over.
  for (let next = shown + 1; next < had.length; next += 1) if (shows(had[shown] as Canvas, had[next] as Canvas, now)) shown = next
  return shown
}
