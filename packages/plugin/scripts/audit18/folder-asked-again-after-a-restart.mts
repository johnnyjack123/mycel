// Two shared folders renamed while Mycel was closed, one to the other's old name. The person answers the one that took the
// name: to make room, the other's record goes under a free name (`Folders.movedTo`), where nothing of it lies on any device,
// and this device forgets where that folder lay. The window is closed ("Later"), or Obsidian is, before the second answer.
// At the next start `Moves.findFolders` looks for what lay in the folder at its new name - the notes' recorded places are
// still under the old one - finds nothing, and does not ask about it as a whole any more: its notes are asked about one by
// one. Whatever someone in it added meanwhile is pulled to the free name, which makes that a folder, and "keep here" for
// each note then ends its share: the people in it lose them. The way the seventeenth audit's M1 went, one restart later.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit18/folder-asked-again-after-a-restart.mts [round]
import { answerFolder, answerNotes, arrives, asked, check, delay, end, eventually, files, isHere, keepAll, news, places, round, type Scene } from './scene.js'

const NOTES = { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'plan\n', 'Crew/Anna.md': 'anna\n', 'Crew/Bert.md': 'bert\n' }

async function twoRenamed({ windows, pia, quin, share }: Scene): Promise<void> {
  await share('Team', pia)
  await share('Crew', quin)
  await windows.shutdown()
  await windows.vault.renameFolder('Crew', 'Crew 2026')
  await windows.vault.renameFolder('Team', 'Crew')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await answerFolder(windows, 'Team', isHere)
  await delay(1_500)
  console.log(`      then: ${asked(windows)}`)
}

/** The second question answered as a person would: the folder's if it is asked, "keep this device's places" for what is left. */
async function answerRest({ mac, windows, pia, quin }: Scene, folder: string): Promise<void> {
  await answerFolder(windows, folder, isHere)
  await answerNotes(windows, keepAll)
  await delay(4_000)
  check(places(mac) === 'Crew | Crew 2026', 'EXPECTED SAFE: the two shared folders are where the person said', places(mac))
  check(!news(windows).includes('moved-out'), 'EXPECTED SAFE: no note\'s share ended', news(windows))
  check(await arrives(windows, 'Crew 2026/Anna.md', quin), 'EXPECTED SAFE: what is written in the second folder still reaches Quin')
  check(await arrives(windows, 'Crew/Hub.md', pia), 'EXPECTED SAFE: what is written in the first still reaches Pia')
  await windows.vault.userCreate('Crew 2026/Later.md', 'added at its new place\n')
  check(await eventually(() => files(quin).some((path) => path.endsWith('Later.md')), 6_000), 'EXPECTED SAFE: a note added to the second folder reaches Quin', files(quin))
}

await round('for comparison: both answered in one go', NOTES, async (scene) => {
  await twoRenamed(scene)
  await answerRest(scene, 'Crew 2')
})

await round('a restart in between', NOTES, async (scene) => {
  const { windows } = scene
  await twoRenamed(scene)
  await windows.shutdown()
  check(await windows.boot(), 'Windows starts once more')
  await delay(1_500)
  console.log(`      after the restart: ${asked(windows)}`)
  await answerRest(scene, 'Crew 2')
})

await round('a restart in between, and Quin wrote a new note meanwhile', NOTES, async (scene) => {
  const { windows, quin } = scene
  await twoRenamed(scene)
  await windows.shutdown()
  await quin.vault.userCreate('Shared/Crew/News.md', 'news\n')
  await delay(2_000)
  check(await windows.boot(), 'Windows starts once more')
  await delay(1_500)
  console.log(`      after the restart: ${asked(windows)}`)
  await answerRest(scene, 'Crew 2')
})

await end()
