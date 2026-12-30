// A file lies where a note lay that is asked about, and its editor is open: nothing is bound to it meanwhile. Once the window is
// answered, what was typed and what is typed on must sync like anything else - as the note it turned out to be.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit20/typed-while-it-is-asked-about.mts [1-5]
import { answerFolder, answerNotes, asked, check, delay, duo, end, eventually, files, holds, isHere, keepAll, round, type Device, type Scene } from './scene.js'

const NOTES = { 'Team/README.md': 'What Team talks about\n', 'Team/Hub.md': 'hub\n', 'Drafts/README.md': 'private\n', 'Drafts/Ideas.md': 'ideas\n' }
const says = (device: Device, text: string): boolean => files(device).some((path) => device.vault.text(path)?.includes(text))

async function putOff({ mac, windows, pia, share }: Scene): Promise<void> {
  await share('Team', pia)
  for (const device of [mac, windows]) device.moveInAnswer = null
  await windows.shutdown()
  await windows.vault.renameFolder('Team', 'Team 2025')
  await windows.vault.renameFolder('Drafts', 'Team')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
}

await round('an editor open on the private README, typed into before and after the answer', NOTES, async (scene) => {
  const { mac, windows, pia } = scene
  await putOff(scene)
  const view = windows.open('Team/README.md')
  await delay(500)
  view.type('typed before\n')
  await delay(3_000)
  await answerFolder(windows, 'Team', isHere)
  await answerNotes(windows, (q) => ({ kind: 'moved', to: q.path.replace('Drafts/', 'Team/'), keep: 'here' }))
  await delay(3_000)
  view.type('typed after\n')
  const arrived = await eventually(() => says(mac, 'typed before') && says(mac, 'typed after'), 8_000)
  check(arrived, 'EXPECTED SAFE: what was typed is on the other device', holds(mac))
  check(!says(pia, 'typed'), 'EXPECTED SAFE: and not with Pia', holds(pia))
  console.log(`      the window asks: ${asked(windows)}; its cloud: ${String(windows.store!.noteState(windows.vault.file('Team/README.md')))}`)
})

await round('an editor open on the shared one, where it went', NOTES, async (scene) => {
  const { mac, windows, pia } = scene
  await putOff(scene)
  const view = windows.open('Team 2025/README.md')
  await delay(500)
  view.type('typed before\n')
  await delay(3_000)
  await answerFolder(windows, 'Team', isHere)
  await answerNotes(windows, keepAll)
  await delay(3_000)
  view.type('typed after\n')
  check(await eventually(() => says(pia, 'typed before') && says(pia, 'typed after') && says(mac, 'typed after'), 8_000), 'EXPECTED SAFE: what was typed is with everyone', [holds(mac), holds(pia)])
})

await round('the private README said to be the shared one, which the window still offers', NOTES, async (scene) => {
  const { mac, windows, pia } = scene
  await putOff(scene)
  await windows.vault.userWrite('Team/README.md', 'private\nnobody else is to read this\n')
  await answerFolder(windows, 'Team', isHere)
  await delay(1_500)
  console.log(`      the window asks: ${asked(windows)}`)
  await answerNotes(windows, (q) => (q.path === 'Drafts/README.md' ? { kind: 'moved', to: 'Team 2025/README.md', keep: 'here' } : null))
  await delay(5_000)
  console.log(`      the window asks: ${asked(windows)}`)
  check(!says(pia, 'private') && !says(pia, 'nobody else'), 'EXPECTED SAFE: the private README is not with Pia', [holds(mac), holds(windows), holds(pia)])
  check(says(pia, 'What Team talks about') && says(mac, 'What Team talks about'), 'EXPECTED SAFE: the shared README is there', [holds(mac), holds(windows), holds(pia)])
})

await duo('a note moved while closed, a new one made at its place, an editor on it', { 'Plan.md': 'plan\none\ntwo\n', 'C.md': 'c\n' }, async ({ mac, windows }) => {
  await windows.shutdown()
  await windows.vault.rename(windows.vault.file('Plan.md'), 'Old plan.md')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await windows.vault.userCreate('Plan.md', '')
  const view = windows.open('Plan.md')
  await delay(500)
  view.type('typed before\n')
  await delay(2_500)
  console.log(`      the window asks: ${asked(windows)}`)
  await answerNotes(windows, (q) => (q.candidates.some(({ path }) => path === 'Old plan.md') ? { kind: 'moved', to: 'Old plan.md', keep: 'here' } : null))
  await delay(2_500)
  view.type('typed after\n')
  check(await eventually(() => says(mac, 'typed before') && says(mac, 'typed after'), 8_000), 'EXPECTED SAFE: what was typed is on the other device', holds(mac))
  check(holds(mac) === holds(windows), 'both have the same', [holds(mac), holds(windows)])
})

await duo('a note deleted elsewhere this device cannot delete, another at its place, its editor open', { 'Plan.md': 'old\n', 'C.md': 'c\n' }, async ({ mac, windows }) => {
  const view = windows.open('Plan.md')
  await delay(500)
  const manager = windows.fileManager as unknown as { trashFile(file: { path: string }): Promise<void> }
  const trash = manager.trashFile.bind(manager)
  let open = true
  manager.trashFile = async (file) => {
    if (open && file.path === 'Plan.md') throw new Error('EBUSY')
    return trash(file)
  }
  await mac.vault.trash(mac.vault.file('Plan.md'))
  await delay(400)
  await mac.vault.userCreate('Plan.md', 'brand new\n')
  await delay(3_000)
  open = false
  console.log(`      Windows: ${holds(windows)}`)
  view.type('typed here\n')
  const both = await eventually(() => says(mac, 'typed here') && says(mac, 'brand new') && says(windows, 'brand new'), 40_000)
  check(both, 'EXPECTED SAFE: what was typed and the new one are on both', [holds(mac), holds(windows)])
  view.type('and on\n')
  check(await eventually(() => says(mac, 'and on'), 8_000), 'EXPECTED SAFE: and what is typed on arrives', [holds(mac), holds(windows)])
})

await end()
