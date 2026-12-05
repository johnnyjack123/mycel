// Audit 9, finding: audit 8 L2's fix has `Folders.end` call `Sharing.forgetFolderStarts(docId)` for every note of the
// folder, and each call scans the whole settings map (`AccountSettings.sinceHolders`: `map.forEach` over every key) - a
// map that holds an epoch record per room (every note of every folder rotation since 0.9.39) and a role and a start per
// room and member. Ending the share of a folder is quadratic in its notes, on the main thread, with a settings update per
// note and member besides (each one an outbox piece of the settings room on a device).
//
// This drives the real `AccountSettings` the way `end` does, with a settings document as a folder shared with history to
// three people leaves it. Obsidian's listeners on the settings document (the settings tab, `Contacts.onKnown`) come on
// top of what is measured here.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit9/ending-large-folder-blocks.mts
const { AccountSettings } = await import('../../src/sync/AccountSettings.js')
const { docRoom } = await import('@mycel/shared')

let worst = 0
let cleared = true
for (const notes of [500, 2_000, 5_000]) {
  const settings = new AccountSettings()
  const members = ['a'.repeat(32), 'b'.repeat(32), 'c'.repeat(32)]
  const ids = Array.from({ length: notes }, (_value, index) => index.toString(16).padStart(32, '0'))
  for (const id of ids) {
    const room = docRoom(id)
    settings.raiseEpochFloor(room, 3)
    for (const member of members) settings.setShareSince(room, member, 0)
  }
  const entries = (settings as unknown as { map: { size: number } }).map.size
  let updates = 0
  settings.doc.on('update', () => {
    updates += 1
  })
  // What `Folders.end` does after `endFolder` (changed with the fix, 0.9.45): `forgetFolderStarts` once for every note
  // of the folder - `AccountSettings.forgetStarts`, one pass and one change. Before, it was a pass and a change per note.
  const started = performance.now()
  settings.forgetStarts(ids.map((id) => docRoom(id)))
  const took = performance.now() - started
  if (notes === 5_000) worst = took
  const left = ids.reduce((sum, id) => sum + members.filter((member) => settings.shareSince(docRoom(id), member) !== null).length, 0)
  if (left > 0) cleared = false
  console.log(`      ${notes} notes in the folder, ${entries} settings entries: ending its share takes ${Math.round(took)} ms on the main thread, ${updates} settings updates, ${left} start(s) left`)
}
console.log(`${cleared ? 'PASS' : 'FAIL'}: every start a folder gave goes when its share ends`)
const ok = worst < 1_000 && cleared
console.log(`${ok ? 'PASS' : 'FAIL'}: EXPECTED SAFE: ending the share of a folder of 5,000 notes takes well under a second of the main thread - linear in its notes (FAILS = finding reproduced)`)
console.log(ok ? '\nALL PASS' : `\n${(worst < 1_000 ? 0 : 1) + (cleared ? 0 : 1)} FAILED`)
process.exitCode = ok ? 0 : 1
