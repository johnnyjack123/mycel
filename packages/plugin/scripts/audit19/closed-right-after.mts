// In a shared folder a delete and a rename are told the folder once their events settled, two seconds after the last of them.
// Obsidian closed before that - a phone put away right after - keeps no note of what was still to be told.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit19/closed-right-after.mts [1-8]
import { arrives, check, delay, end, files, round, type Device, type Scene } from './scene.js'

const NOTES = { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'the plan\n' }

async function closed({ mac, windows, pia, share }: Scene, who: 'owner' | 'writer', act: (device: Device, folder: string) => Promise<void>, pause: number, expected: string): Promise<void> {
  await share('Team', pia)
  const device = who === 'owner' ? windows : pia
  await act(device, who === 'owner' ? 'Team' : 'Shared/Team')
  await delay(pause)
  await device.shutdown()
  await delay(1_000)
  check(await device.boot(), 'it starts again')
  // Longer than a delete is left to the device it was made on.
  await delay(7_000)
  for (const [label, of] of [['the Mac', mac], ['Windows', windows], ['Pia', pia]] as const) {
    const here = files(of).map((path) => path.replace(/^Shared\//, '')).join()
    check(here === expected, `EXPECTED SAFE: ${label} has what was left`, here)
  }
  if (expected.includes('Plan')) check(await arrives(device, files(device).find((path) => path.includes('Plan'))!, mac), 'EXPECTED SAFE: what is written into it arrives')
}

const remove = (device: Device, folder: string): Promise<void> => device.vault.trash(device.vault.file(`${folder}/Plan.md`))
const rename = (device: Device, folder: string): Promise<void> => device.vault.rename(device.vault.file(`${folder}/Plan.md`), `${folder}/Plan 2027.md`)

for (const [what, act, expected] of [['deleted', remove, 'Team/Hub.md'], ['renamed', rename, 'Team/Hub.md,Team/Plan 2027.md']] as const) {
  await round(`for comparison: ${what} by a writer, closed four seconds later`, NOTES, (scene) => closed(scene, 'writer', act, 4_000, expected))
  await round(`${what} by a writer, closed at once`, NOTES, (scene) => closed(scene, 'writer', act, 200, expected))
  await round(`${what} by the owner, closed at once`, NOTES, (scene) => closed(scene, 'owner', act, 200, expected))
}
// Written with the fix: told only while the sync is being stopped, once the copy of the note is made.
await round('deleted by a writer, closed in the same moment', NOTES, (scene) => closed(scene, 'writer', remove, 0, 'Team/Hub.md'))
await round('renamed by a writer, closed in the same moment', NOTES, (scene) => closed(scene, 'writer', rename, 0, 'Team/Hub.md,Team/Plan 2027.md'))

await end()
