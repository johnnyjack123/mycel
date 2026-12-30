// What becomes of the answers about a shared folder whose old place another folder has (M4's fix, `Moves.findDisplaced`): each
// button of its card, on the devices of the account and at the people in the folder. Written with the fix, not by the audit.
//
//  1. Two shared folders, one at the other's old place, with a note and a picture of the same names in both: asked again after a
//     restart, both "It is here now". Everyone has their own folder's, and what is written goes to its people.
//  2. "It is still here": the notes at the old place were changed, not replaced. An edit like any other.
//  3. "Deleted": the folder goes, what lies at its old place is this vault's own, and stays.
//  4. "Put it back": what is free goes back; the note whose place is taken is asked about on its own.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit18/answers-about-a-taken-place.mts [1-4]
import { answerFolder, arrives, asked, check, delay, end, eventually, files, isHere, places, putBack, round, type Scene } from './scene.js'

const picture = (seed: number): Uint8Array => Uint8Array.from({ length: 300 + seed }, (_, at) => (at * seed) % 251)
const TEAM = 'What Team talks about\n'
const CREW = 'What Crew talks about\n'
const PRIVATE = 'a private one\n'

const says = (device: Scene['mac'], path: string): string | null => device.vault.text(path) ?? null
const anywhere = (device: Scene['mac'], text: string): boolean => device.vault.getMarkdownFiles().some(({ path }) => says(device, path)?.includes(text.trim()))
const sameBytes = async (device: Scene['mac'], path: string, bytes: Uint8Array): Promise<boolean> => {
  const file = device.vault.getAbstractFileByPath(path)
  if (!file) return false
  const held = new Uint8Array(await device.vault.readBinary(file as never))
  return held.length === bytes.length && held.every((byte, at) => byte === bytes[at])
}

await round(
  'two shared folders, both answered where they are',
  { 'Team/README.md': TEAM, 'Team/Hub.md': 'hub\n', 'Team/pic.png': picture(3), 'Crew/README.md': CREW, 'Crew/Anna.md': 'anna\n', 'Crew/pic.png': picture(7) },
  async ({ mac, windows, pia, quin, share }) => {
    await share('Team', pia)
    await share('Crew', quin)
    await windows.shutdown()
    await windows.vault.renameFolder('Crew', 'Crew 2026')
    await windows.vault.renameFolder('Team', 'Crew')
    check(await windows.boot(), 'Windows starts again')
    await delay(1_000)
    const before = asked(windows)
    await windows.shutdown()
    check(await windows.boot(), 'and once more, nothing answered')
    await delay(1_000)
    check(asked(windows) === before, 'EXPECTED SAFE: it asks the same again', { before, now: asked(windows) })
    for (const { path } of windows.sync!.moves!.folders) check((await answerFolder(windows, path, isHere))?.ok === true, `EXPECTED SAFE: the answer about ${path} is taken`)
    check(windows.sync!.moves!.held === 0, 'EXPECTED SAFE: nothing is left to ask about', asked(windows))
    check(await eventually(() => places(mac) === 'Crew | Crew 2026' && files(mac).join() === files(windows).join() && files(mac).length === 6, 10_000), 'EXPECTED SAFE: the Mac has both folders where they are', files(mac))
    check(says(mac, 'Crew/README.md') === TEAM && says(mac, 'Crew 2026/README.md') === CREW, 'EXPECTED SAFE: each with its own README', [says(mac, 'Crew/README.md'), says(mac, 'Crew 2026/README.md')])
    check((await sameBytes(mac, 'Crew/pic.png', picture(3))) && (await sameBytes(mac, 'Crew 2026/pic.png', picture(7))), 'EXPECTED SAFE: and its own picture')
    check(await arrives(windows, 'Crew/README.md', pia), 'EXPECTED SAFE: what is written in Team\'s reaches Pia')
    check(await arrives(windows, 'Crew 2026/README.md', quin), 'EXPECTED SAFE: what is written in Crew\'s reaches Quin')
    check(!anywhere(quin, TEAM) && !anywhere(pia, CREW), 'EXPECTED SAFE: nothing crossed over')
    check((await sameBytes(pia, 'Shared/Team/pic.png', picture(3))) && (await sameBytes(quin, 'Shared/Crew/pic.png', picture(7))), 'EXPECTED SAFE: nor a picture')
  }
)

const TAKEN = { 'Team/README.md': TEAM, 'Team/Hub.md': 'hub\n', 'Drafts/README.md': PRIVATE, 'Drafts/Ideas.md': 'ideas\n' }

/** Team renamed while Windows was closed, and a private folder given its name. */
async function taken({ windows, pia, share }: Scene): Promise<void> {
  await share('Team', pia)
  await windows.shutdown()
  await windows.vault.renameFolder('Team', 'Team 2025')
  await windows.vault.renameFolder('Drafts', 'Team')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
}

await round('"It is still here"', { 'Team/README.md': TEAM, 'Team/Hub.md': 'hub\n' }, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await windows.shutdown()
  // A copy of the folder kept beside it, then the folder's own notes changed: nothing on the disk tells which is which.
  await windows.vault.createFolder('Team copy')
  for (const name of ['README', 'Hub']) {
    const { stat } = windows.vault.file(`Team/${name}.md`)
    await windows.vault.create(`Team copy/${name}.md`, says(windows, `Team/${name}.md`) ?? '', { ctime: stat.ctime, mtime: stat.mtime })
  }
  windows.vault.offlineWrite('Team/README.md', 'changed while Mycel was closed\n')
  windows.vault.offlineWrite('Team/Hub.md', 'hub, changed too\n')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
  check(!anywhere(pia, 'changed'), 'EXPECTED SAFE: nothing goes out before the answer')
  const outcome = await answerFolder(windows, 'Team', () => ({ kind: 'moved', to: 'Team', keep: 'here' }))
  check(outcome?.ok === true, 'EXPECTED SAFE: the answer is taken')
  check(await eventually(() => says(pia, 'Shared/Team/README.md') === 'changed while Mycel was closed\n' && says(pia, 'Shared/Team/Hub.md') === 'hub, changed too\n'), 'EXPECTED SAFE: what was changed reaches Pia', says(pia, 'Shared/Team/README.md'))
  check(await eventually(() => says(mac, 'Team copy/README.md') === TEAM), 'EXPECTED SAFE: the copy is a note of its own', files(mac))
  check(files(pia).length === 2 && places(mac) === 'Team', 'EXPECTED SAFE: and nobody else\'s', files(pia))
})

await round('"Deleted"', TAKEN, async (scene) => {
  const { mac, windows, pia } = scene
  await taken(scene)
  check((await answerFolder(windows, 'Team', () => ({ kind: 'deleted' })))?.ok === true, 'EXPECTED SAFE: the answer is taken')
  for (const question of windows.sync!.moves!.waiting) if (question.candidates[0]) await windows.sync!.moves!.answer(question, { kind: 'moved', to: question.candidates[0].path, keep: 'here' })
  await delay(3_000)
  check(places(mac) === '' && places(windows) === '', 'EXPECTED SAFE: Team is no longer shared', [places(mac), places(windows)])
  check(says(windows, 'Team/README.md') === PRIVATE && says(mac, 'Team/README.md') === PRIVATE, 'EXPECTED SAFE: the private notes at its old place stay', files(mac))
  check(files(mac).join() === files(windows).join(), 'EXPECTED SAFE: both devices have the same', [files(mac), files(windows)])
  check(anywhere(pia, TEAM) && !anywhere(pia, PRIVATE), 'EXPECTED SAFE: Pia keeps a copy, and hears nothing private', files(pia))
})

await round('"Put it back"', TAKEN, async (scene) => {
  const { mac, windows, pia } = scene
  await taken(scene)
  windows.moveInAnswer = null
  mac.moveInAnswer = null
  await answerFolder(windows, 'Team', putBack)
  await delay(2_000)
  console.log(`      the window asks: ${asked(windows)}`)
  check(says(windows, 'Team/Hub.md') === 'hub\n', 'EXPECTED SAFE: what is free goes back', files(windows))
  check(windows.sync!.moves!.waiting.some(({ path }) => path === 'Team/README.md'), 'EXPECTED SAFE: what is not is asked about', asked(windows))
  check(says(windows, 'Team/README.md') === PRIVATE && !anywhere(pia, PRIVATE), 'EXPECTED SAFE: the private one stays private')
  check(says(pia, 'Shared/Team/README.md') === TEAM && says(mac, 'Team/README.md') === TEAM, 'EXPECTED SAFE: and Team\'s is as it was', says(pia, 'Shared/Team/README.md'))
})

await end()
