// The question about shared folders gone as a whole, in orders that all held when this was written (docs/AUDIT18.md): kept so
// that they go on holding.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit18/orders-that-hold.mts [1-5]
import { answerFolder, answerNotes, arrives, asked, check, delay, Device, end, files, isHere, keepAll, places, round } from './scene.js'

const PIC = new Uint8Array([137, 80, 78, 71, 1])
const HERE = new Uint8Array([137, 80, 78, 71, 2, 2])
const THERE = new Uint8Array([137, 80, 78, 71, 3, 3, 3])
const ONE = { 'Team/Hub.md': 'hub\n', 'Team/map.png': PIC }

const alike = (mac: Device, windows: Device): void => check(files(mac).join() === files(windows).join(), 'EXPECTED SAFE: the same on both of the owner\'s devices', { mac: files(mac), windows: files(windows) })

await round('three shared folders exchange their names', { 'Team/Hub.md': 'hub\n', 'Crew/Anna.md': 'anna\n', 'Lab/Cyan.md': 'cyan\n' }, async ({ mac, windows, pia, quin, share }) => {
  await share('Team', pia)
  await share('Crew', quin)
  await share('Lab', pia)
  await windows.shutdown()
  for (const [from, to] of [['Team', 'by way of'], ['Crew', 'Team'], ['Lab', 'Crew'], ['by way of', 'Lab']]) await windows.vault.renameFolder(from, to)
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  for (let left = windows.sync!.moves!.folders.length; left > 0; left -= 1) {
    await answerFolder(windows, windows.sync!.moves!.folders[0].path, isHere)
    await delay(1_500)
  }
  await delay(3_000)
  alike(mac, windows)
  check(await arrives(windows, 'Lab/Hub.md', pia), 'EXPECTED SAFE: "Team", now "Lab", is still Pia\'s too')
  check(await arrives(windows, 'Team/Anna.md', quin), 'EXPECTED SAFE: "Crew", now "Team", is still Quin\'s too')
  check(await arrives(windows, 'Crew/Cyan.md', pia), 'EXPECTED SAFE: "Lab", now "Crew", is still Pia\'s too')
  check(files(quin).length === 1 && files(pia).length === 2, 'EXPECTED SAFE: nobody has what is another folder\'s', { pia: files(pia), quin: files(quin) })
})

await round('two inside a folder renamed, a restart between the answers', { 'Area/Team/Hub.md': 'hub\n', 'Area/Team/map.png': PIC, 'Area/Crew/Anna.md': 'anna\n', 'Area/Own.md': 'own\n' }, async ({ mac, windows, pia, quin, share }) => {
  await share('Area/Team', pia)
  await share('Area/Crew', quin)
  await windows.shutdown()
  await windows.vault.renameFolder('Area', 'Zone')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  await answerFolder(windows, 'Area/Team', isHere)
  await delay(1_000)
  await windows.shutdown()
  check(await windows.boot(), 'Windows starts once more')
  await delay(1_500)
  await answerFolder(windows, 'Area/Crew', isHere)
  await answerNotes(windows, keepAll)
  await delay(3_000)
  alike(mac, windows)
  check((await arrives(windows, 'Zone/Team/Hub.md', pia)) && (await arrives(windows, 'Zone/Crew/Anna.md', quin)), 'EXPECTED SAFE: both are still shared')
})

await round('moved on both devices, to two places, answered "here" on both at once', ONE, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await windows.shutdown()
  await mac.shutdown()
  await windows.vault.renameFolder('Team', 'Team W')
  await mac.vault.renameFolder('Team', 'Team M')
  check((await windows.boot()) && (await mac.boot()), 'both start again')
  await delay(1_500)
  await Promise.all([answerFolder(windows, 'Team', isHere), answerFolder(mac, 'Team', isHere)])
  await delay(6_000)
  alike(mac, windows)
  const at = `${places(mac)}/Hub.md`
  check((await arrives(mac, at, pia)) && (await arrives(windows, at, pia)), 'EXPECTED SAFE: it is one folder, still shared', places(mac))
})

await round('a picture changed here before the start and by Pia while the window asks', ONE, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await windows.shutdown()
  await windows.vault.renameFolder('Team', 'Team W')
  windows.vault.offlineWriteBinary('Team W/map.png', HERE)
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  await pia.vault.userWriteBinary('Shared/Team/map.png', THERE)
  await delay(2_000)
  await answerFolder(windows, 'Team', isHere)
  await delay(6_000)
  alike(mac, windows)
  const has = (device: Device, bytes: Uint8Array): boolean => device.vault.attachmentPaths().some((path) => Buffer.from(device.vault.bytes(path) ?? []).equals(Buffer.from(bytes)))
  check([mac, windows, pia].every((device) => has(device, HERE) && has(device, THERE)), 'EXPECTED SAFE: both pictures are kept, for everyone', files(pia))
})

await round('rolled back on the Mac while the window asks on Windows', ONE, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await delay(500)
  const before = Date.now()
  await delay(1_500)
  await mac.vault.renameFolder('Team', 'Team M')
  await delay(4_000)
  await windows.shutdown()
  await windows.vault.renameFolder('Team M', 'Team W')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  mac.rollbackClockMarginMs = 60_000
  await mac.rollback.apply(await mac.rollback.plan(before), { backups: [], withoutBackup: true })
  await delay(4_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await answerFolder(windows, windows.sync!.moves!.folders[0]?.path ?? '-', isHere)
  await delay(4_000)
  alike(mac, windows)
  check(places(mac) === 'Team W' && (await arrives(windows, 'Team W/Hub.md', pia)), 'EXPECTED SAFE: it is where the person said, and still shared', places(mac))
})

await end()
