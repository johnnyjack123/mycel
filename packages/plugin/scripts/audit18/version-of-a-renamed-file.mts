// A file's version record names as the start of the version's life the time its index entry was last written (`recordVersion`:
// `since: entry.updatedAt`) - and a rename writes the entry too, whoever made it: the person, a folder moving, another
// device, someone else in a shared folder. A version that was the file's for months counts as one of a moment when the file
// is changed within ten minutes of being moved (`minVersionAgeMs`): it is not in the file's version history, and the next
// trash pass has the server delete it, years before the retention would. The harness sets the ten minutes to 0, so no suite
// ever saw it; here they are four seconds.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit18/version-of-a-renamed-file.mts [round]
import { check, delay, Device, end, eventually, files, round } from './scene.js'

const AGE = 4_000
const FIRST = new Uint8Array([137, 80, 78, 71, 1, 1, 1, 1])
const SECOND = new Uint8Array([137, 80, 78, 71, 2, 2, 2, 2, 2])
const NOTES = { 'Team/Hub.md': 'hub\n', 'Team/map.png': FIRST }

function aged(device: Device): void {
  const holder = device as unknown as { attachmentOptions(): Record<string, unknown> }
  const real = holder.attachmentOptions.bind(device)
  holder.attachmentOptions = () => ({ ...real(), minVersionAgeMs: AGE })
}

/** Changes the picture, then looks at its history and at what a trash pass asks the server to delete. */
async function changed(device: Device, path: string, label: string): Promise<void> {
  await device.vault.userWriteBinary(path, SECOND)
  const store = device.attachments!
  check(await eventually(() => store.allEntries().some(({ entry }) => entry.path === path && entry.size === SECOND.length)), 'the new picture is taken in')
  const kept = store.versionsOf(device.vault.file(path))
  const asked: string[] = []
  const blobs = (store as unknown as { blobs: { purge(hashes: string[]): Promise<Set<string>> } }).blobs
  const purge = blobs.purge.bind(blobs)
  blobs.purge = async (hashes) => {
    asked.push(...hashes)
    return purge(hashes)
  }
  await store.cleanUp(30)
  check(kept.length === 1, `EXPECTED SAFE: ${label}: the picture before the change is in its version history`, kept.length)
  check(asked.length === 0, `EXPECTED SAFE: ${label}: the trash pass does not have it deleted on the server`, asked.length)
}

const setUp = ({ mac, windows, pia }: { mac: Device; windows: Device; pia: Device }): void => [mac, windows, pia].forEach(aged)

await round('for comparison: changed without being moved', NOTES, async ({ mac }) => {
  await delay(AGE + 1_000)
  await changed(mac, 'Team/map.png', 'never moved')
}, setUp)

await round('renamed by the person, then changed', NOTES, async ({ mac }) => {
  await delay(AGE + 1_000)
  await mac.vault.rename(mac.vault.file('Team/map.png'), 'Team/map of the site.png')
  await delay(1_000)
  await changed(mac, 'Team/map of the site.png', 'renamed')
}, setUp)

await round('moved by someone else in a shared folder, then changed here', NOTES, async ({ mac, pia, share }) => {
  await share('Team', pia)
  await delay(AGE + 1_000)
  await pia.vault.createFolder('Shared/Team/Maps')
  await pia.vault.rename(pia.vault.file('Shared/Team/map.png'), 'Shared/Team/Maps/map.png')
  check(await eventually(() => files(mac).includes('Team/Maps/map.png')), 'the move arrives')
  await changed(mac, 'Team/Maps/map.png', 'moved by someone else')
}, setUp)

await end()
