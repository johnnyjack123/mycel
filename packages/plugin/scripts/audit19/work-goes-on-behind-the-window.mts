// A shared folder was renamed while Mycel was closed, and a private one got its old name (audit 18, M4). The window asks about
// the shared one; the person puts it off - "Later" - and goes on working in the private folder. 1.1.20 holds the files that lay
// there at the start under names of the shared folder's (`Moves.findDisplaced`, `displaced`). These rounds go on working.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit19/work-goes-on-behind-the-window.mts [1-7]
import { asked, check, delay, end, eventually, files, holds, round, type Device, type Scene } from './scene.js'

const picture = (seed: number): Uint8Array => Uint8Array.from({ length: 300 }, (_, at) => (at * seed) % 251)
const NOTES = {
  'Team/README.md': 'What Team talks about\n',
  'Team/Hub.md': 'hub\n',
  'Team/plan.png': picture(3),
  'Drafts/README.md': 'private\n',
  'Drafts/Ideas.md': 'private ideas\n',
  'Drafts/plan.png': picture(7)
}
const SECRET = 'nobody is to read this'

/** The person's folder "Drafts" has the name "Team" now, the shared one is "Team 2025", and the window is closed unanswered. */
async function putOff({ mac, windows, pia, share }: Scene): Promise<void> {
  await share('Team', pia)
  // Nobody says yes to anything: what a window asks about first is no leak.
  for (const device of [mac, windows]) device.moveInAnswer = null
  await windows.shutdown()
  await windows.vault.renameFolder('Team', 'Team 2025')
  await windows.vault.renameFolder('Drafts', 'Team')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
}

const says = (device: Device, text: string): boolean => files(device).some((path) => device.vault.text(path)?.includes(text))
const shows = (device: Device, bytes: Uint8Array): boolean => files(device).some((path) => device.vault.bytes(path)?.join() === bytes.join())

async function stays({ mac, windows, pia }: Scene, text: string): Promise<void> {
  const out = await eventually(() => says(pia, text), 5_000)
  console.log(`      asked about moving in: on Windows ${windows.askedMoveIn.join(', ') || 'nothing'}, on the Mac ${mac.askedMoveIn.join(', ') || 'nothing'}`)
  check(!out, 'EXPECTED SAFE: nothing private reaches Pia, with nothing answered', holds(pia))
}

await round('the private README written in', NOTES, async (scene) => {
  await putOff(scene)
  await scene.windows.vault.userWrite('Team/README.md', `private\n${SECRET}\n`)
  await stays(scene, SECRET)
})

await round('the private README renamed, a new one made', NOTES, async (scene) => {
  await putOff(scene)
  const { vault } = scene.windows
  await vault.rename(vault.file('Team/README.md'), 'Team/README old.md')
  await delay(500)
  await vault.userCreate('Team/README.md', `${SECRET}\n`)
  await stays(scene, SECRET)
})

await round('the private README deleted, a new one made', NOTES, async (scene) => {
  await putOff(scene)
  const { vault } = scene.windows
  await vault.trash(vault.file('Team/README.md'))
  await delay(500)
  await vault.userCreate('Team/README.md', `${SECRET}\n`)
  await stays(scene, SECRET)
})

await round('a new note made in the private folder', NOTES, async (scene) => {
  await putOff(scene)
  await scene.windows.vault.userCreate('Team/Diary.md', `${SECRET}\n`)
  await stays(scene, SECRET)
})

await round('a private note moved into the private folder', { ...NOTES, 'Diary.md': `${SECRET}\n` }, async (scene) => {
  await putOff(scene)
  const { vault } = scene.windows
  await vault.rename(vault.file('Diary.md'), 'Team/Diary.md')
  await stays(scene, SECRET)
})

await round('the private picture replaced: deleted, and a new one put there', NOTES, async (scene) => {
  await putOff(scene)
  const { vault } = scene.windows
  await vault.trash(vault.getAbstractFileByPath('Team/plan.png') as never)
  await delay(500)
  await vault.userCreateBinary('Team/plan.png', picture(11))
  const out = await eventually(() => shows(scene.pia, picture(11)), 6_000)
  check(!out, 'EXPECTED SAFE: nothing private reaches Pia, with nothing answered', holds(scene.pia))
})

await round('a new picture put into the private folder', NOTES, async (scene) => {
  await putOff(scene)
  await scene.windows.vault.userCreateBinary('Team/private.png', picture(11))
  const out = await eventually(() => shows(scene.pia, picture(11)), 6_000)
  check(!out, 'EXPECTED SAFE: nothing private reaches Pia, with nothing answered', holds(scene.pia))
})

await end()
