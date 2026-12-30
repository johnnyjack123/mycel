// A shared folder was renamed while Obsidian was closed: `Team` is `Team 2025` now. The window asks about it, and is put off -
// "Later". The person makes a private folder with the name that is free again, and in it a note: Obsidian calls it
// `Untitled.md` and it is empty. The shared folder had an empty `Untitled.md` as well. A file put at its place with just what lay there last is
// taken for it, back by hand (`Moves.fromHand`, 1.1.21) - and with it the whole folder is back at `Team`. What is written there
// from then on is the shared folder's, with nothing answered.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit20/an-empty-note-in-its-place.mts [1-3]
import { asked, check, delay, end, eventually, files, holds, places, round, type Device, type Scene } from './scene.js'

const SECRET = 'what nobody else is to read'
const NOTES = { 'Team/Untitled.md': '', 'Team/Hub.md': 'hub\n', 'Mine.md': 'mine\n' }

const says = (device: Device, text: string): boolean => files(device).some((path) => device.vault.text(path)?.includes(text))

async function putOff({ mac, windows, pia, share }: Scene, act: () => Promise<void>): Promise<void> {
  await share('Team', pia)
  // Nobody says yes to anything: what a window asks about first is no leak.
  for (const device of [mac, windows]) device.moveInAnswer = null
  await windows.shutdown()
  await act()
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
}

async function stays({ mac, windows, pia }: Scene): Promise<void> {
  const out = await eventually(() => says(pia, SECRET), 6_000)
  console.log(`      the window asks: ${asked(windows)}; shared folders on Windows: ${places(windows)}; asked about moving in: ${[...windows.askedMoveIn, ...mac.askedMoveIn].join(', ') || 'nothing'}`)
  check(!out, 'EXPECTED SAFE: nothing private reaches Pia, with nothing answered', holds(pia))
}

await round('a private folder of the old name, its first note untitled and empty', NOTES, async (scene) => {
  const { windows } = scene
  await putOff(scene, () => windows.vault.renameFolder('Team', 'Team 2025'))
  await windows.vault.userCreate('Team/Untitled.md', '')
  await delay(1_500)
  await windows.vault.rename(windows.vault.file('Team/Untitled.md'), 'Team/Salaries.md')
  await windows.vault.userWrite('Team/Salaries.md', `${SECRET}\n`)
  await stays(scene)
})

await round('and what is made there afterwards', NOTES, async (scene) => {
  const { windows } = scene
  await putOff(scene, () => windows.vault.renameFolder('Team', 'Team 2025'))
  await windows.vault.userCreate('Team/Untitled.md', '')
  await delay(1_500)
  await windows.vault.userCreate('Team/Diary.md', `${SECRET}\n`)
  await stays(scene)
})

await round('with a private note there before it', NOTES, async (scene) => {
  const { windows } = scene
  await putOff(scene, () => windows.vault.renameFolder('Team', 'Team 2025'))
  await windows.vault.userCreate('Team/Diary.md', `${SECRET}\n`)
  await delay(1_500)
  await windows.vault.userCreate('Team/Untitled.md', '')
  await stays(scene)
})

await end()
