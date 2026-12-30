// What `same-name-again` left out, found by one red run of it on a slower computer: a name in a shared folder is given up by a
// delete, and what comes to it is told the folder by another way than Obsidian's event for a new file. The scan came across the
// file before its event was taken in - it was then one found, not made here: asked about in a window, and in the folder before
// the delete. Or something is moved there from outside the folder, and the person says "share" at once. Either way the folder
// had two at one name, and everyone else kept `Report 2.pdf` for good. The same when what lay there was renamed first and then
// deleted, as a program does that keeps a copy while it saves: the delete named the last place alone.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit19/name-given-up.mts [1-11]
import { check, delay, end, files, round, type Device, type Scene } from './scene.js'

const PDF = (n: number): Uint8Array => new Uint8Array([37, 80, 68, 70, n])
const NOTES = { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'the old plan\n', 'Team/Report.pdf': PDF(1), 'Mine/Plan.md': 'the new plan\n', 'Mine/Report.pdf': PDF(2) }

type Name = 'Plan.md' | 'Report.pdf'

const at = (scene: Scene, of: Device, name: Name): string => `${of === scene.pia ? 'Shared/' : ''}Team/${name}`

const scan = (device: Device): Promise<void> => (device.attachments as unknown as { scan(): Promise<void> }).scan()

function sameEverywhere({ mac, windows, pia }: Scene): void {
  for (const [label, of] of [['the Mac', mac], ['Windows', windows], ['Pia', pia]] as const) {
    const here = files(of).filter((path) => /Team\/(Plan|Report)/.test(path)).map((path) => path.replace(/^Shared\//, ''))
    check(here.join() === 'Team/Plan.md,Team/Report.pdf', `EXPECTED SAFE: ${label} has both by their names`, here)
  }
}

/** Deleted and put there anew, and the scan of every minute falls between the file and its event. */
async function scanned(scene: Scene, who: 'owner' | 'writer', gone: boolean): Promise<void> {
  await scene.share('Team', scene.pia)
  const device = who === 'owner' ? scene.windows : scene.pia
  const path = gone ? at(scene, device, 'Report.pdf') : at(scene, device, 'Report.pdf').replace('Report', 'Report B')
  if (gone) {
    await device.vault.trash(device.vault.file(path))
    await delay(100)
  }
  await device.vault.userCreateBinary(path, PDF(3))
  await scan(device)
  await delay(7_000)
  check(device.askedMoveIn.length === 0, 'EXPECTED SAFE: nobody is asked about a file they just put there', device.askedMoveIn)
  if (gone) sameEverywhere(scene)
  else check(files(scene.pia).includes('Shared/Team/Report B.pdf'), 'EXPECTED SAFE: it is in the folder', files(scene.pia))
}

/** Deleted, and one of the same name moved there from outside the folder; the person shares it at once. */
async function movedIn(scene: Scene, who: 'owner' | 'writer', name: Name): Promise<void> {
  await scene.share('Team', scene.pia)
  const device = who === 'owner' ? scene.windows : scene.pia
  if (who === 'writer') {
    if (name === 'Plan.md') await device.vault.userCreate('Mine/Plan.md', 'the new plan\n')
    else await device.vault.userCreateBinary('Mine/Report.pdf', PDF(2))
    await delay(2_500)
  }
  await device.vault.trash(device.vault.file(at(scene, device, name)))
  await delay(100)
  await device.vault.rename(device.vault.file(`Mine/${name}`), at(scene, device, name))
  await delay(8_000)
  check(device.askedMoveIn.length === 1, 'asked about once', device.askedMoveIn)
  sameEverywhere(scene)
}

/** Renamed out of the way, a new one put in its place, and the old one deleted. */
async function savedByCopy(scene: Scene, name: Name): Promise<void> {
  await scene.share('Team', scene.pia)
  const { windows } = scene
  const path = at(scene, windows, name)
  await windows.vault.rename(windows.vault.file(path), path.replace('.', '~.'))
  await delay(50)
  await windows.vault.trash(windows.vault.file(path.replace('.', '~.')))
  await delay(50)
  if (name === 'Plan.md') await windows.vault.userCreate(path, 'the new plan\n')
  else await windows.vault.userCreateBinary(path, PDF(3))
  await delay(7_000)
  sameEverywhere(scene)
}

/** Out of one shared folder into another, and the window stays open: what else happens in the folders is told meanwhile. */
async function whileAsked(scene: Scene): Promise<void> {
  const { windows, pia, share } = scene
  await share('Team', pia)
  await share('Other', pia)
  windows.moveInAnswer = null
  await windows.vault.rename(windows.vault.file('Team/Plan.md'), 'Other/Plan.md')
  await delay(2_000)
  check(windows.askedMoveIn.length === 1, 'asked about', windows.askedMoveIn)
  await windows.vault.trash(windows.vault.file('Team/Report.pdf'))
  await windows.vault.trash(windows.vault.file('Other/List.md'))
  await delay(6_000)
  const left = files(pia).filter((path) => /Report|List/.test(path))
  check(left.length === 0, 'EXPECTED SAFE: what is deleted while the window is open goes from Pia too', left)
}

/** One moves within the second folder, and one from the first takes the name it had, shared at once. */
async function passedOn(scene: Scene): Promise<void> {
  const { mac, windows, pia, share } = scene
  await share('Team', pia)
  await share('Other', pia)
  await windows.vault.rename(windows.vault.file('Team/Plan.md'), 'Plan.md')
  await windows.vault.rename(windows.vault.file('Other/List.md'), 'Other/Old list.md')
  await windows.vault.rename(windows.vault.file('Plan.md'), 'Other/List.md')
  await delay(9_000)
  for (const [label, of] of [['the Mac', mac], ['Windows', windows], ['Pia', pia]] as const) {
    const here = files(of).filter((path) => path.includes('Other/')).map((path) => path.replace(/^Shared\//, ''))
    check(here.join() === 'Other/List.md,Other/Old list.md', `EXPECTED SAFE: ${label} has both by their names`, here)
  }
}

await round('Report.pdf by the owner, the scan first', NOTES, (scene) => scanned(scene, 'owner', true))
await round('Report.pdf by a writer, the scan first', NOTES, (scene) => scanned(scene, 'writer', true))
await round('for comparison: a file at a name nobody had, the scan first', NOTES, (scene) => scanned(scene, 'writer', false))
await round('Plan.md moved in by the owner, shared at once', NOTES, (scene) => movedIn(scene, 'owner', 'Plan.md'))
await round('Plan.md moved in by a writer, shared at once', NOTES, (scene) => movedIn(scene, 'writer', 'Plan.md'))
await round('Report.pdf moved in by the owner, shared at once', NOTES, (scene) => movedIn(scene, 'owner', 'Report.pdf'))
await round('Report.pdf moved in by a writer, shared at once', NOTES, (scene) => movedIn(scene, 'writer', 'Report.pdf'))
await round('Plan.md renamed, deleted and made anew', NOTES, (scene) => savedByCopy(scene, 'Plan.md'))
await round('Report.pdf renamed, deleted and made anew', NOTES, (scene) => savedByCopy(scene, 'Report.pdf'))
await round('deletes while a window asks about something moved in', { ...NOTES, 'Other/List.md': 'a list\n', 'Other/Stays.md': 'stays\n' }, whileAsked)
await round('from one shared folder to a name given up in another', { ...NOTES, 'Other/List.md': 'a list\n' }, passedOn)

await end()
