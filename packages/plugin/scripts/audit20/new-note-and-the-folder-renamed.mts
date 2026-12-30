// In a shared folder a note is thrown away, or renamed, and a new one is made at its name: since 1.1.21 the folder hears of the
// new one with what is weighed next, two seconds after the last change (`Folders.isGivenUp`), not at once. Before that the folder
// itself is renamed. The new note is then told as renamed within its folder - which the folder's document, that never heard of
// it, ignores (`FolderIndex.rename`). By the vault's index it is the folder's, so nothing asks about it: nobody else ever gets it.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit20/new-note-and-the-folder-renamed.mts [1-4]
import { answerFolder, arrives, asked, check, delay, end, eventually, files, holds, isHere, round, type Device } from './scene.js'

const NOTES = { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'the old plan\n', 'Mine.md': 'mine\n' }
const NEW = 'the new plan'

const says = (device: Device, text: string): boolean => files(device).some((path) => device.vault.text(path)?.includes(text))

async function reaches(device: Device, others: Device[], path: string): Promise<void> {
  for (const other of others) check(await eventually(() => says(other, NEW), 8_000), 'EXPECTED SAFE: the new note reaches the other person', holds(other))
  console.log(`      its cloud here: ${String(device.store!.noteState(device.vault.file(path)))}`)
  if (others.every((other) => says(other, NEW))) for (const other of others) check(await arrives(device, path, other), 'and what is written into it')
  else {
    // Whether anything heals it: written into, and Obsidian started again on every device.
    await device.vault.userWrite(path, `${NEW}\nand more\n`)
    await delay(3_000)
    for (const each of [device, ...others]) {
      await each.shutdown()
      await each.boot()
    }
    await delay(4_000)
    console.log(`      written into, and every device started again: ${others.map((other) => (says(other, NEW) ? 'it is there' : 'still missing')).join(', ')}; the window asks: ${asked(device)}; its cloud: ${String(device.store!.noteState(device.vault.file(path)))}`)
  }
}

await round('the owner: thrown away, a new one made, the folder renamed', NOTES, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await mac.vault.trash(mac.vault.file('Team/Plan.md'))
  await mac.vault.userCreate('Team/Plan.md', `${NEW}\n`)
  await delay(100)
  await mac.vault.renameFolder('Team', 'Team 2027')
  check(await eventually(() => says(windows, NEW), 8_000), 'the owner\'s other device has it', holds(windows))
  await reaches(mac, [pia], 'Team 2027/Plan.md')
})

await round('a writer: the old one renamed, a new one made, their folder renamed', NOTES, async ({ mac, pia, share }) => {
  await share('Team', pia)
  await pia.vault.rename(pia.vault.file('Shared/Team/Plan.md'), 'Shared/Team/Plan old.md')
  await pia.vault.userCreate('Shared/Team/Plan.md', `${NEW}\n`)
  await delay(100)
  await pia.vault.renameFolder('Shared/Team', 'Our team')
  await reaches(pia, [mac], 'Our team/Plan.md')
})

await round('closed right after, and the folder renamed in the file manager', NOTES, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await windows.vault.trash(windows.vault.file('Team/Plan.md'))
  await windows.vault.userCreate('Team/Plan.md', `${NEW}\n`)
  await delay(150)
  await windows.shutdown()
  await windows.vault.renameFolder('Team', 'Team 2027')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_500)
  console.log(`      the window asks: ${asked(windows)}`)
  await answerFolder(windows, 'Team', isHere)
  check(await eventually(() => says(mac, NEW), 8_000), 'the owner\'s other device has it', holds(mac))
  await reaches(windows, [pia], 'Team 2027/Plan.md')
})

await round('for comparison: the folder renamed once it settled', NOTES, async ({ mac, pia, share }) => {
  await share('Team', pia)
  await mac.vault.trash(mac.vault.file('Team/Plan.md'))
  await mac.vault.userCreate('Team/Plan.md', `${NEW}\n`)
  await delay(2_500)
  await mac.vault.renameFolder('Team', 'Team 2027')
  await reaches(mac, [pia], 'Team 2027/Plan.md')
})

await end()
