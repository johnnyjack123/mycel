// A folder or a note renamed by its letters' case alone while Mycel was not running - `Notes` to `notes` in the file manager,
// or by a cloud client or git. `Moves.find` asks `vaultHolds` whether a note's file is gone, which does not look at the case:
// not gone, nothing asked. The scan does: the file at `notes/a.md` is one no note has, and becomes a new note. From then on
// the index has two notes whose names no device can hold both of; each device keeps the one it had, the other is "not
// created", and what is written on one device never reaches the other. The cloud says it is synced on both. A notice per note says
// that it was not created and to "rename one of them" - which leaves two notes for good; for a file only the log says so.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit18/letters-case-while-closed.mts [round]
import { arrives, check, delay, Device, end, files, places, round } from './scene.js'

const PIC = new Uint8Array([137, 80, 78, 71, 1])

async function whileClosed(device: Device, act: () => Promise<void>): Promise<void> {
  await device.shutdown()
  await act()
  check(await device.boot(), 'Windows starts again')
  await delay(3_000)
}

/** Both devices still have one note each under this name, and each hears the other's writing. */
async function together(mac: Device, windows: Device, name: string): Promise<void> {
  const at = (device: Device): string => files(device).find((path) => path.toLowerCase() === name.toLowerCase()) ?? '?'
  const entries = mac.index!.live().filter(({ entry }) => entry.path.toLowerCase() === name.toLowerCase())
  check(entries.length === 1, `EXPECTED SAFE: ${name} is one note`, entries.map(({ entry }) => entry.path))
  check(await arrives(windows, at(windows), mac), `EXPECTED SAFE: what is written into ${name} on Windows reaches the Mac`)
  check(await arrives(mac, at(mac), windows), `EXPECTED SAFE: what is written into ${name} on the Mac reaches Windows`)
  const state = windows.store!.noteState(windows.vault.file(at(windows)) as never)
  console.log(`      the cloud on Windows says of ${at(windows)}: ${JSON.stringify(state)}`)
}

await round('for comparison: a private folder renamed to another word', { 'Notes/a.md': 'a\n', 'Notes/map.png': PIC }, async ({ mac, windows }) => {
  windows.moveAnswer = (question) => (question.candidates[0] ? { kind: 'moved', to: question.candidates[0].path, keep: 'here' } : null)
  await whileClosed(windows, () => windows.vault.renameFolder('Notes', 'Papers'))
  await together(mac, windows, 'Papers/a.md')
})

await round('a private folder, its first letter made small', { 'Notes/a.md': 'a\n', 'Notes/map.png': PIC }, async ({ mac, windows }) => {
  await whileClosed(windows, async () => {
    await windows.vault.renameFolder('Notes', 'by way of')
    await windows.vault.renameFolder('by way of', 'notes')
  })
  await together(mac, windows, 'Notes/a.md')
})

await round('one note alone', { 'plan.md': 'plan\n' }, async ({ mac, windows }) => {
  await whileClosed(windows, async () => {
    await windows.vault.rename(windows.vault.file('plan.md'), 'by way of.md')
    await windows.vault.rename(windows.vault.file('by way of.md'), 'Plan.md')
  })
  await together(mac, windows, 'plan.md')
})

await round('a shared folder: what is written in it no longer reaches the people in it', { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'plan\n' }, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await whileClosed(windows, async () => {
    await windows.vault.renameFolder('Team', 'by way of')
    await windows.vault.renameFolder('by way of', 'team')
  })
  console.log(`      shared folders on the Mac: ${places(mac)}`)
  check(await arrives(windows, 'team/Hub.md', pia), 'EXPECTED SAFE: what is written into it on Windows reaches Pia')
  check(await arrives(pia, 'Shared/Team/Hub.md', windows), 'EXPECTED SAFE: what Pia writes reaches Windows')
})

await end()
