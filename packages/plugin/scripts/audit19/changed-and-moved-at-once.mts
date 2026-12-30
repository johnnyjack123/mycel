// A device changes notes and moves them - a folder renamed, a word replaced in all of it -, with no network or by a plugin, and
// another device hears of both at once. The change arrives first, for a note this device had let go of: the note is opened,
// finds no file at the place the index gives it by now, and is let go of again. The rename then moves the file as it was. What
// 1.1.20 added writes the text after a rename only for a note that is still open (`followRename`, `this.handles.has`).
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit19/changed-and-moved-at-once.mts [1-5]
import { check, delay, duo, end, eventually, files, offline, slowed, type Device } from './scene.js'

const many = (count: number): Record<string, string> =>
  Object.fromEntries(Array.from({ length: count }, (_, at) => [`Old/n${String(at + 1).padStart(2, '0')}.md`, `note ${at + 1}\n`]))

/** Notes whose file does not say what the Mac's says. */
const behind = (mac: Device, windows: Device): string[] => files(mac).filter((path) => windows.vault.text(path) !== mac.vault.text(path))

async function together(mac: Device, windows: Device, seconds: number): Promise<void> {
  const ok = await eventually(() => files(windows).join() === files(mac).join() && behind(mac, windows).length === 0, seconds * 1_000)
  check(ok, 'EXPECTED SAFE: Windows has every note as the Mac has it', { missing: files(mac).filter((path) => !files(windows).includes(path)), behind: behind(mac, windows) })
}

async function renamedAndChanged(mac: Device): Promise<void> {
  const online = offline(mac)
  await mac.vault.renameFolder('Old', 'New')
  await delay(500)
  for (const path of files(mac)) await mac.vault.userWrite(path, `${mac.vault.text(path)}changed\n`)
  await delay(1_000)
  online()
}

await duo('a few notes', many(4), async ({ mac, windows }) => {
  await renamedAndChanged(mac)
  await together(mac, windows, 15)
})

await duo('forty notes, twenty held open as on every device', many(40), async ({ mac, windows }) => {
  // The plugin waits 500 ms before it carries the index out (`INDEX_APPLY_MS`), the harness 100.
  slowed(windows.store, 'applyRemoteIndexChanges', 400)
  await renamedAndChanged(mac)
  await together(mac, windows, 30)
  await windows.shutdown()
  check(await windows.boot(), 'Windows starts again')
  const ok = await eventually(() => behind(mac, windows).length === 0, 15_000)
  console.log(`      after a restart: ${ok ? 'all there' : `still behind: ${behind(mac, windows).length}`}`)
})

await duo('nobody offline: a folder renamed, and Obsidian rewrites the links its notes have to each other', many(40), async ({ mac, windows }) => {
  slowed(windows.store, 'applyRemoteIndexChanges', 400)
  await mac.vault.renameFolder('Old', 'New')
  for (const path of files(mac)) await mac.vault.userWrite(path, `${mac.vault.text(path)}[[New/n01]]\n`)
  await together(mac, windows, 30)
  const left = behind(mac, windows)
  console.log(`      the cloud on Windows says of them: ${Array.from(new Set(left.map((path) => windows.store!.noteState(windows.vault.file(path))))).join(', ')}`)
})

await duo('forty notes changed only, for comparison', many(40), async ({ mac, windows }) => {
  const online = offline(mac)
  for (const path of files(mac)) await mac.vault.userWrite(path, `${mac.vault.text(path)}changed\n`)
  await delay(1_000)
  online()
  await together(mac, windows, 30)
})

await duo('forty notes moved only, for comparison', many(40), async ({ mac, windows }) => {
  const online = offline(mac)
  await mac.vault.renameFolder('Old', 'New')
  await delay(1_000)
  online()
  await together(mac, windows, 30)
})

await end()
