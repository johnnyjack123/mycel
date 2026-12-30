// Two shared folders, one renamed to the other's old name while Mycel was closed - the seventeenth audit's M3 - and both
// have a note of the same name, as folders do: README.md, Tasks.md. The file at the old folder's place is then the other
// folder's note, and nothing says so: that folder is not "gone as a whole" (`Moves.findFolders` wants every note of it
// gone), so it is asked about note by note, and the folder that took its name is told as found nowhere, or where the other
// one is - its true place is left out because a shared folder still lies there. And the start's scan takes the file for an
// edit of the other folder's note, before anybody answered: what was written for the one's people is sent to the other's. It takes
// no second shared folder: a private one that took the name of a shared one renamed is sent to its people the same way (3).
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit18/a-name-both-folders-have.mts [round]
import { asked, check, delay, end, eventually, round, type Scene } from './scene.js'

const BASE = { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'plan\n', 'Crew/Anna.md': 'anna\n', 'Crew/Bert.md': 'bert\n' }
const TEAM = 'What Team talks about, for Pia alone\n'

async function renamed({ windows, pia, quin, share }: Scene): Promise<void> {
  await share('Team', pia)
  await share('Crew', quin)
  await windows.shutdown()
  await windows.vault.renameFolder('Crew', 'Crew 2026')
  await windows.vault.renameFolder('Team', 'Crew')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
  const candidates = windows.sync!.moves!.folders?.find((question) => question.path === 'Team')?.candidates.map(({ path }) => path) ?? []
  check(candidates.includes('Crew'), 'EXPECTED SAFE: the window offers the place Team is at', candidates)
}

await round('for comparison: no name in both', { ...BASE, 'Team/Read this.md': TEAM, 'Crew/README.md': 'What Crew talks about\n' }, async (scene) => {
  await renamed(scene)
  await delay(4_000)
  check(!scene.quin.vault.getMarkdownFiles().some(({ path }) => scene.quin.vault.text(path)?.includes(TEAM.trim())), 'EXPECTED SAFE: nothing of Team reaches Quin')
})

await round('a README.md in both', { ...BASE, 'Team/README.md': TEAM, 'Crew/README.md': 'What Crew talks about\n' }, async (scene) => {
  await renamed(scene)
  const { quin } = scene
  const crossed = await eventually(() => quin.vault.getMarkdownFiles().some(({ path }) => quin.vault.text(path)?.includes(TEAM.trim())), 5_000)
  check(!crossed, 'EXPECTED SAFE: nothing of Team reaches Quin, with nothing answered', quin.vault.text('Shared/Crew/README.md'))
  check((quin.vault.text('Shared/Crew/README.md') ?? '').includes('What Crew talks about'), 'EXPECTED SAFE: Quin still has what Crew\'s README said', quin.vault.text('Shared/Crew/README.md'))
})

await round('a private folder takes the shared one\'s old name, a README.md in both', { 'Team/README.md': 'What Team talks about\n', 'Team/Hub.md': 'hub\n', 'Drafts/README.md': 'private\n', 'Drafts/Ideas.md': 'ideas\n' }, async ({ windows, pia, share }) => {
  await share('Team', pia)
  await windows.shutdown()
  await windows.vault.renameFolder('Team', 'Team 2025')
  await windows.vault.renameFolder('Drafts', 'Team')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
  const out = await eventually(() => pia.vault.getMarkdownFiles().some(({ path }) => pia.vault.text(path)?.includes('private')), 5_000)
  check(!out, 'EXPECTED SAFE: nothing private reaches Pia, with nothing answered', pia.vault.text('Shared/Team/README.md'))
})

await end()
