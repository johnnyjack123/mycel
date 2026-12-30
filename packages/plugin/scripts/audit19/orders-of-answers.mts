// Orders of answers about a shared folder whose old place a private one has (audit 18, M4's fix), beyond the ones its script
// goes through: the private notes' cards first, "Ask about each note", "Put it back" and then the cards that are left. And the
// condition the fix rests on - most of the folder lies somewhere else -, where the folder was deleted, not renamed.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit19/orders-of-answers.mts [1-6]
import { answerFolder, answerNotes, asked, check, delay, end, eventually, files, holds, isHere, places, putBack, round, type Device, type Scene } from './scene.js'

const TEAM = 'What Team talks about\n'
const PRIVATE = 'a private one\n'
const TAKEN = { 'Team/README.md': TEAM, 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'plan\n', 'Drafts/README.md': PRIVATE, 'Drafts/Ideas.md': 'ideas\n' }

const anywhere = (device: Device, text: string): boolean => files(device).some((path) => device.vault.text(path)?.includes(text.trim()))

async function taken({ mac, windows, pia, share }: Scene): Promise<void> {
  await share('Team', pia)
  for (const device of [mac, windows]) device.moveInAnswer = null
  await windows.shutdown()
  await windows.vault.renameFolder('Team', 'Team 2025')
  await windows.vault.renameFolder('Drafts', 'Team')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
}

async function after({ mac, windows, pia }: Scene): Promise<void> {
  await delay(4_000)
  console.log(`      the window asks: ${asked(windows)}; asked about moving in: Windows ${windows.askedMoveIn.join(', ') || 'nothing'}, Mac ${mac.askedMoveIn.join(', ') || 'nothing'}`)
  check(!anywhere(pia, PRIVATE), 'EXPECTED SAFE: nothing private reaches Pia', holds(pia))
  for (const [name, device] of [['Pia', pia], ['the Mac', mac], ['Windows', windows]] as const) check(anywhere(device, TEAM), `EXPECTED SAFE: ${name} still has Team's README`, holds(device))
  for (const [name, device] of [['the Mac', mac], ['Windows', windows]] as const) check(anywhere(device, PRIVATE), `EXPECTED SAFE: ${name} has the private one`, holds(device))
}

const here = (path: string) => (question: { path: string; candidates: Array<{ path: string }> }): { kind: 'moved'; to: string; keep: 'here' } | null => {
  const to = question.candidates.find((candidate) => candidate.path.startsWith(path))?.path
  return to ? { kind: 'moved', to, keep: 'here' } : null
}

await round('the private notes first, then the folder', TAKEN, async (scene) => {
  await taken(scene)
  await answerNotes(scene.windows, here('Team/'))
  await delay(1_500)
  await answerFolder(scene.windows, 'Team', isHere)
  await delay(500)
  // Refused before the folder was answered - Team's README had the place by the index -, it is asked again.
  await answerNotes(scene.windows, here('Team/'))
  await after(scene)
  check(places(scene.mac) === 'Team 2025', 'EXPECTED SAFE: the shared folder is where the person said', places(scene.mac))
  check(await eventually(() => holds(scene.mac) === holds(scene.windows), 5_000), 'EXPECTED SAFE: both devices have the same', { mac: holds(scene.mac), windows: holds(scene.windows) })
})

await round('the private notes first, then nothing', TAKEN, async (scene) => {
  await taken(scene)
  await answerNotes(scene.windows, here('Team/'))
  await after(scene)
})

await round('"Ask about each note", then every one where it is', TAKEN, async (scene) => {
  await taken(scene)
  await answerFolder(scene.windows, 'Team', () => ({ kind: 'apart' }))
  await delay(500)
  console.log(`      the window asks: ${asked(scene.windows)}`)
  await answerNotes(scene.windows, (question) => (question.path.startsWith('Team') ? here('Team 2025/')(question) : here('Team/')(question)))
  await after(scene)
})

await round('"Put it back", then the private ones where they are', TAKEN, async (scene) => {
  await taken(scene)
  await answerFolder(scene.windows, 'Team', putBack)
  await delay(500)
  console.log(`      the window asks: ${asked(scene.windows)}`)
  await answerNotes(scene.windows, (question) => (question.path.startsWith('Drafts') ? here('Team/')(question) : null))
  await after(scene)
})

await round('"Bring it back", then the private ones where they are', TAKEN, async (scene) => {
  await taken(scene)
  await answerFolder(scene.windows, 'Team', () => ({ kind: 'back' }))
  await delay(500)
  console.log(`      the window asks: ${asked(scene.windows)}`)
  await answerNotes(scene.windows, (question) => (question.path.startsWith('Drafts') ? here('Team/')(question) : null))
  await after(scene)
})

await round('the shared folder thrown away in the file manager, a private one given its name', TAKEN, async (scene) => {
  const { mac, windows, pia, share } = scene
  await share('Team', pia)
  for (const device of [mac, windows]) device.moveInAnswer = null
  await windows.shutdown()
  await windows.vault.trashFolder('Team')
  await windows.vault.renameFolder('Drafts', 'Team')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await delay(4_000)
  check(!anywhere(pia, PRIVATE), 'EXPECTED SAFE: nothing private reaches Pia, with nothing answered', holds(pia))
  check(anywhere(pia, TEAM), 'EXPECTED SAFE: Pia still has Team\'s README', holds(pia))
})

await end()
