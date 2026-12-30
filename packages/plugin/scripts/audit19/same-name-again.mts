// In a shared folder a note or file is deleted and one of the same name put there right after - what another program does each
// time it saves, and a person who replaces a PDF. The new one is told the folder at once, the delete once its events settled two
// seconds later: until then the folder has two at one name, and everyone else puts the new one beside the old, `Plan 2.md`. The
// old one goes, the name stays.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit19/same-name-again.mts [1-6]
import { arrives, check, delay, end, files, round, type Device, type Scene } from './scene.js'

const PDF = (n: number): Uint8Array => new Uint8Array([37, 80, 68, 70, n])
const NOTES = { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'the old plan\n', 'Team/Report.pdf': PDF(1) }

async function again({ mac, windows, pia, share }: Scene, who: 'owner' | 'writer', name: 'Plan.md' | 'Report.pdf', pause: number): Promise<void> {
  await share('Team', pia)
  const device = who === 'owner' ? windows : pia
  const at = (of: Device): string => `${of === pia ? 'Shared/' : ''}Team/${name}`
  await device.vault.trash(device.vault.file(at(device)))
  if (pause > 0) await delay(pause)
  if (name === 'Plan.md') await device.vault.userCreate(at(device), 'the new plan\n')
  else await device.vault.userCreateBinary(at(device), PDF(2))
  await delay(7_000)
  for (const [label, of] of [['the Mac', mac], ['Windows', windows], ['Pia', pia]] as const) {
    const here = files(of).filter((path) => /Plan|Report/.test(path)).map((path) => path.replace(/^Shared\//, ''))
    check(here.join() === 'Team/Plan.md,Team/Report.pdf', `EXPECTED SAFE: ${label} has it by its name`, here)
  }
  if (name === 'Plan.md') check(await arrives(device, at(device), mac), 'EXPECTED SAFE: what is written into it arrives')
}

for (const name of ['Plan.md', 'Report.pdf'] as const) {
  await round(`${name} by the owner, at once`, NOTES, (scene) => again(scene, 'owner', name, 100))
  await round(`${name} by a writer, at once`, NOTES, (scene) => again(scene, 'writer', name, 100))
  await round(`for comparison: ${name} by a writer, four seconds later`, NOTES, (scene) => again(scene, 'writer', name, 4_000))
}

await end()
