// Audit 12: a card another device made goes when both devices made the same change to another card.
//
// An open canvas view saves over a version of another device's written into its file moments before, which it may never
// have shown; `canvasShown` tells from what it saved which version it was made from. A card just as one of the versions
// brought it counts as proof that the view showed that version, whatever else that one brought. Two people who both
// colour one card red - and the other made a new card besides - are read so: the new card, missing from what was
// saved, counts as deleted here.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit12/same-change-on-both-canvases.mts
import { canvasShown, mergeCanvas } from '@mycel/shared'
import { canvasCard, check, failures } from '../harness.mjs'

const canvas = (...nodes: object[]): string => JSON.stringify({ nodes, edges: [] })
const red = { color: '1' }
const agreed = canvas(canvasCard('a', 'the first card', 0))
const theirs = canvas({ ...canvasCard('a', 'the first card', 0), ...red }, canvasCard('b', 'their new card', 300))
// The view here never read their version: the same colour, given here at the same moment, and nothing of `b`.
const saved = canvas({ ...canvasCard('a', 'the first card', 0), ...red })

const versions = [agreed, theirs]
const from = canvasShown(versions, saved)
const merged = mergeCanvas(versions[from] as string, saved, theirs, { mineAt: 2, theirsAt: 1 })
const cards = (JSON.parse(merged?.text ?? '{}') as { nodes?: Array<{ id: string }> }).nodes ?? []
check(cards.some((card) => card.id === 'b'), 'EXPECTED SAFE: their new card is in what the two are merged into', { from, cards: cards.map((card) => card.id) })

console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
