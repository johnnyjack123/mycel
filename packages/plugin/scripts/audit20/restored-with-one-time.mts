// For comparison, and passing: files that all have one modification time, as unpacked from an archive that keeps none, and an older
// state of them put back while Obsidian was closed. A shared note then has, by time and size, just what another note last had that
// was changed since, which `Moves.findDisplaced` takes for that one's file (1.1.21): a question asked for nothing. What is looked at
// here is that the answer "it is where it was" ends it, and that nothing stays held.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit20/restored-with-one-time.mts [1-2]
import { answerFolder, answerNotes, arrives, asked, check, delay, end, eventually, holds, round, type Device } from './scene.js'

const T = Date.UTC(2026, 0, 1)
const NOTES = { 'Team/README.md': 'team, one\n', 'Team/Hub.md': 'the hub of it\n', 'Diary.md': 'a day, 1\n', 'Log.md': 'log log, 1\n' }
const oneTime = (device: Device, paths: string[]): void => {
  for (const path of paths) Object.assign(device.vault.file(path).stat, { mtime: T })
}

for (const [what, put] of [
  ['one of its notes', { 'Team/README.md': 'team, 0\n?' }],
  ['all of its notes', { 'Team/README.md': 'team, 0\n?', 'Team/Hub.md': 'the hub, 0\n' }]
] as Array<[string, Record<string, string>]>) {
  await round(what, NOTES, async ({ mac, windows, pia, share }) => {
    await share('Team', pia)
    await mac.shutdown()
    for (const [path, text] of Object.entries(put)) mac.vault.offlineWrite(path, text)
    oneTime(mac, Object.keys(put))
    // The other two were changed since, by an editor of their own.
    mac.vault.offlineWrite('Diary.md', 'a day, 1\nand nobody is to read it\n')
    mac.vault.offlineWrite('Log.md', 'log log, 1\nand another\n')
    check(await mac.boot(), 'the Mac starts again')
    await delay(2_000)
    console.log(`      the window asks: ${asked(mac)}`)
    await answerFolder(mac, 'Team', (q) => ({ kind: 'moved', to: q.candidates.find(({ path }) => path === 'Team')?.path ?? q.candidates[0].path, keep: 'here' }))
    await delay(1_000)
    console.log(`      the window asks: ${asked(mac)}`)
    await answerNotes(mac, (q) => (q.candidates.some(({ path }) => path === q.path) ? { kind: 'moved', to: q.path, keep: 'here' } : null))
    await delay(2_000)
    console.log(`      the window asks: ${asked(mac)}`)
    const want = Object.entries({ ...NOTES, 'Diary.md': 'a day, 1\nand nobody is to read it\n', 'Log.md': 'log log, 1\nand another\n', ...put }).map(([path, text]) => `${path}=${JSON.stringify(text)}`).sort().join(' | ')
    check(await eventually(() => holds(mac) === want && holds(windows) === want, 8_000), 'EXPECTED SAFE: both devices have what was put back', { want, mac: holds(mac), windows: holds(windows) })
    check(!holds(pia).includes('nobody is to read'), 'EXPECTED SAFE: nothing private reaches Pia', holds(pia))
    for (const path of Object.keys(put)) check(await arrives(mac, path, pia), `EXPECTED SAFE: "${path}" goes on syncing`, holds(pia))
  }, ({ mac }) => oneTime(mac, Object.keys(NOTES)))
}

await end()
