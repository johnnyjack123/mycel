// Folders renamed by their letters' case (audit 18, M2's fix), beyond its script: with folders in them, together with a change
// elsewhere, by a member, and with Obsidian open.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit19/letters-case.mts [1-6]
import { arrives, asked, check, delay, duo, end, eventually, files, news, places, round, type Device } from './scene.js'

const NOTES = { 'Team/Hub.md': 'hub\n', 'Team/Sub/Deep.md': 'deep\n', 'Mine.md': 'mine\n' }

async function closed(device: Device, from: string, to: string, meanwhile: () => Promise<void> = async () => undefined): Promise<void> {
  await device.shutdown()
  await device.vault.renameFolder(from, 'by way of')
  await device.vault.renameFolder('by way of', to)
  await meanwhile()
  check(await device.boot(), 'the device starts again')
  await delay(4_000)
  console.log(`      the window asks: ${asked(device)}`)
}

/** The path a device has a note at, whatever its case. */
const at = (device: Device, path: string): string => files(device).find((each) => each.toLowerCase() === path.toLowerCase()) ?? path

async function both(one: Device, onOne: string, other: Device, onOther: string): Promise<void> {
  check(await arrives(one, at(one, onOne), other), `EXPECTED SAFE: what is written into ${onOne} arrives`)
  check(await arrives(other, at(other, onOther), one), 'EXPECTED SAFE: and the other way')
}

await duo('a folder and one in it, both made small', { 'Notes/a.md': 'a\n', 'Notes/Sub/b.md': 'b\n' }, async ({ mac, windows }) => {
  await closed(windows, 'Notes', 'notes', async () => {
    await windows.vault.renameFolder('notes/Sub', 'notes/by way of')
    await windows.vault.renameFolder('notes/by way of', 'notes/sub')
  })
  check(files(mac).join() === 'notes/a.md,notes/sub/b.md', 'EXPECTED SAFE: the Mac has them by the new names', files(mac))
  await both(windows, 'notes/a.md', mac, 'notes/a.md')
  await both(windows, 'notes/sub/b.md', mac, 'notes/sub/b.md')
})

await duo('renamed to another word elsewhere at the same time', { 'Notes/a.md': 'a\n', 'Notes/b.md': 'b\n' }, async ({ mac, windows }) => {
  await closed(windows, 'Notes', 'notes', () => mac.vault.renameFolder('Notes', 'Papers'))
  check(files(mac).join() === files(windows).join() && files(mac).length === 2, 'EXPECTED SAFE: both devices have the same', [files(mac), files(windows)])
  await both(windows, files(windows)[0], mac, files(mac)[0])
})

await duo('and a note new in it on the other device meanwhile', { 'Notes/a.md': 'a\n' }, async ({ mac, windows }) => {
  await closed(windows, 'Notes', 'notes', async () => {
    await mac.vault.userCreate('Notes/new.md', 'new\n')
    await delay(500)
  })
  check(files(mac).length === 2 && files(windows).length === 2, 'EXPECTED SAFE: both devices have both', [files(mac), files(windows)])
  await both(windows, 'notes/new.md', mac, 'Notes/new.md')
})

await round('a member renames the shared folder so', NOTES, async ({ mac, pia, share }) => {
  await share('Team', pia)
  await closed(pia, 'Shared/Team', 'Shared/team')
  console.log(`      shared folders of Pia's: ${places(pia)}; news: ${news(pia)}`)
  check(places(mac) === 'Team' && files(mac).length === 3, 'EXPECTED SAFE: the owner has everything', files(mac))
  await both(pia, 'Shared/team/Hub.md', mac, 'Team/Hub.md')
  await both(pia, 'Shared/team/Sub/Deep.md', mac, 'Team/Sub/Deep.md')
})

await round('the owner renames a folder in the shared one so, and a writer writes meanwhile', NOTES, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await closed(windows, 'Team/Sub', 'Team/sub', () => pia.vault.userWrite('Shared/Team/Sub/Deep.md', 'deep\nfrom Pia\n'))
  check(await eventually(() => windows.vault.text(at(windows, 'Team/sub/Deep.md'))?.includes('from Pia') ?? false), 'EXPECTED SAFE: what Pia wrote is there', files(windows))
  check(files(pia).length === 2 && files(mac).length === 3, 'EXPECTED SAFE: each note once', [files(mac), files(pia)])
  await both(windows, 'Team/sub/Deep.md', pia, 'Shared/Team/sub/Deep.md')
})

await round('with Obsidian open: the shared folder itself', NOTES, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await windows.vault.renameFolder('Team', 'by way of')
  await windows.vault.renameFolder('by way of', 'team')
  await delay(4_000)
  console.log(`      shared folders: Mac ${places(mac)}, Windows ${places(windows)}, Pia ${places(pia)}; news: ${news(windows)}`)
  check(places(pia) !== '' && files(pia).length === 2, 'EXPECTED SAFE: still shared', files(pia))
  await both(windows, 'team/Hub.md', pia, 'Shared/Team/Hub.md')
  await both(mac, 'team/Hub.md', pia, 'Shared/Team/Hub.md')
})

await end()
