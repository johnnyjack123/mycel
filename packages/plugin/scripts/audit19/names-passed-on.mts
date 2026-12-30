// In a shared folder a name is passed on: a note renamed, another one given its name, or two that swapped theirs - all of it before
// the others hear of any of it. Each of them has every note and file by the name it has in the folder. Not one of the auditor's
// findings: found while fixing L2.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit19/names-passed-on.mts [1-7]
import { check, delay, end, eventually, files, round, type Device, type Scene } from './scene.js'

const PIC = (n: number): Uint8Array => new Uint8Array([137, 80, 78, 71, n])
const NOTES = { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'the plan\n', 'Team/Draft.md': 'the draft\n', 'Team/a.png': PIC(1), 'Team/b.png': PIC(2) }

const all = (device: Device): string =>
  files(device)
    .map((path) => `${path.replace(/^Shared\//, '')}=${device.vault.text(path)?.trim() ?? device.vault.bytes(path)?.at(-1)}`)
    .join(' | ')

/** Pia's device is off, or on; what the owner does, and what everyone has afterwards. */
async function passedOn({ mac, windows, pia, share }: Scene, off: boolean, act: (mac: Device) => Promise<void>, expected: Record<string, string>): Promise<void> {
  await share('Team', pia)
  if (off) await pia.shutdown()
  await act(mac)
  if (off) {
    await delay(3_000)
    check(await pia.boot(), 'she starts again')
  }
  const want = Object.entries(expected)
    .map(([path, says]) => `${path}=${says}`)
    .sort()
    .join(' | ')
  await eventually(() => [windows, pia].every((device) => all(device) === want), 10_000)
  await delay(1_500)
  for (const [label, of] of [['the Mac', mac], ['Windows', windows], ['Pia', pia]] as const) check(all(of) === want, `EXPECTED SAFE: ${label} has each by its name`, all(of))
}

const rename = (device: Device, from: string, to: string): Promise<void> => device.vault.rename(device.vault.file(from), to)

const chain = async (mac: Device): Promise<void> => {
  await rename(mac, 'Team/Plan.md', 'Team/Plan old.md')
  await rename(mac, 'Team/Draft.md', 'Team/Plan.md')
  await rename(mac, 'Team/a.png', 'Team/a old.png')
  await rename(mac, 'Team/b.png', 'Team/a.png')
}
const CHAIN = { 'Team/Hub.md': 'hub', 'Team/Plan old.md': 'the plan', 'Team/Plan.md': 'the draft', 'Team/a old.png': '1', 'Team/a.png': '2' }

const swap = async (mac: Device): Promise<void> => {
  await rename(mac, 'Team/Plan.md', 'Team/x.md')
  await rename(mac, 'Team/Draft.md', 'Team/Plan.md')
  await rename(mac, 'Team/x.md', 'Team/Draft.md')
  await rename(mac, 'Team/a.png', 'Team/x.png')
  await rename(mac, 'Team/b.png', 'Team/a.png')
  await rename(mac, 'Team/x.png', 'Team/b.png')
}
const SWAPPED = { 'Team/Hub.md': 'hub', 'Team/Draft.md': 'the plan', 'Team/Plan.md': 'the draft', 'Team/b.png': '1', 'Team/a.png': '2' }

const anew = async (mac: Device): Promise<void> => {
  await rename(mac, 'Team/Plan.md', 'Team/Plan 2026.md')
  await mac.vault.userCreate('Team/Plan.md', 'the next plan\n')
  await rename(mac, 'Team/a.png', 'Team/a 2026.png')
  await mac.vault.userCreateBinary('Team/a.png', PIC(3))
}
const ANEW = { 'Team/Hub.md': 'hub', 'Team/Plan 2026.md': 'the plan', 'Team/Plan.md': 'the next plan', 'Team/Draft.md': 'the draft', 'Team/a 2026.png': '1', 'Team/a.png': '3', 'Team/b.png': '2' }

for (const [what, act, expected] of [['a name passed on', chain, CHAIN], ['two swapped', swap, SWAPPED], ['a new one by an old name', anew, ANEW]] as const) {
  await round(`${what}, Pia off meanwhile`, NOTES, (scene) => passedOn(scene, true, act, expected))
  await round(`${what}, Pia there`, NOTES, (scene) => passedOn(scene, false, act, expected))
}

await round('put at the place of one just deleted, by a writer', NOTES, async (scene) => {
  const { mac, windows, pia, share } = scene
  await share('Team', pia)
  await pia.vault.trash(pia.vault.file('Shared/Team/Plan.md'))
  await rename(pia, 'Shared/Team/Draft.md', 'Shared/Team/Plan.md')
  await delay(7_000)
  for (const [label, of] of [['the Mac', mac], ['Windows', windows], ['Pia', pia]] as const) check(all(of) === 'Team/Hub.md=hub | Team/Plan.md=the draft | Team/a.png=1 | Team/b.png=2', `EXPECTED SAFE: ${label} has it by its name`, all(of))
})

await end()
