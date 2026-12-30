// Question 1. A shared folder put into an excluded one as a whole, and what comes after: others add to it, one of the owner's devices
// deletes it there or has a private one of its name, and it is taken out again.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit22/shared-folder-in-the-archive.mts [1-6]
import { arrives, check, delay, end, eventually, exclude, files, holds, move, news, places, round, says, sharedAt } from './scene.js'

const NOTES = { 'Team/Hub.md': 'hub\n', 'Team/A.md': 'a\n', 'Archive/x.md': 'x\n' }

await round('Pia adds a note while it is archived, then it is taken out again', NOTES, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  // The window about something moved into the folder stays open: what goes to Pia then, nobody was asked about.
  for (const device of [mac, windows]) device.moveInAnswer = null
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Team', 'Archive/Team')
  await delay(5_000)
  await pia.vault.userCreate('Shared/Team/New.md', 'made by Pia\n')
  await delay(3_000)
  check(!files(mac).includes('Archive/Team/New.md'), 'nothing comes into the archive', files(mac))
  await move(mac, 'Archive/Team', 'Team')
  check(await eventually(() => [mac, windows].every((device) => says(device, 'made by Pia')), 15_000), "EXPECTED: out again, Pia's new note is on the owner's devices", [files(mac), files(windows)])
  check(files(pia).includes('Shared/Team/New.md') && files(pia).includes('Shared/Team/A.md'), 'Pia has everything', files(pia))
  check(places(mac) === 'Team' && places(pia) === 'Shared/Team', 'it is shared still', [places(mac), places(pia)])
  check(await arrives(mac, 'Team/A.md', pia), 'and syncs', holds(pia))
  check(files(mac).includes('Team/New.md') && (await arrives(pia, 'Shared/Team/New.md', mac)), "Pia's note too", holds(mac))
})

await round('deleted there on Windows, taken out on the Mac', NOTES, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  // The window about something moved into the folder stays open: what goes to Pia then, nobody was asked about.
  for (const device of [mac, windows]) device.moveInAnswer = null
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Team', 'Archive/Team')
  await delay(5_000)
  await windows.vault.trashFolder('Archive/Team')
  await delay(4_000)
  check(files(mac).includes('Archive/Team/A.md') && files(pia).includes('Shared/Team/A.md') && places(pia) !== '', 'the others keep theirs, shared', [files(mac), files(pia), places(pia)])
  await move(mac, 'Archive/Team', 'Team')
  check(await eventually(() => files(windows).includes('Team/A.md') && files(windows).includes('Team/Hub.md'), 12_000), 'EXPECTED: it is on Windows again', files(windows))
  check(places(mac) === 'Team' && places(pia) === 'Shared/Team', 'it is shared still', [places(mac), places(pia)])
  check(files(windows).includes('Team/A.md') && (await arrives(windows, 'Team/A.md', pia)), 'and syncs from Windows', holds(pia))
})

await round('deleted there on Windows, a private folder of that name made there, and moved out', NOTES, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  // The window about something moved into the folder stays open: what goes to Pia then, nobody was asked about.
  for (const device of [mac, windows]) device.moveInAnswer = null
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Team', 'Archive/Team')
  await delay(5_000)
  await windows.vault.trashFolder('Archive/Team')
  await delay(4_000)
  await windows.vault.userCreate('Archive/Team/Diary.md', 'nobody is to read this\n')
  await windows.vault.userCreate('Archive/Team/Hub.md', 'nobody is to read this hub\n')
  await delay(500)
  await move(windows, 'Archive/Team', 'Diaries')
  await delay(8_000)
  console.log(`      asked on Windows: ${windows.askedMoveIn.join(', ') || 'nothing'}`)
  check(!says(pia, 'nobody is to read'), 'EXPECTED SAFE: nothing private is with Pia', holds(pia))
  check(says(windows, 'nobody is to read this\n') && says(windows, 'nobody is to read this hub'), 'it is on Windows', holds(windows))
  check(files(pia).includes('Shared/Team/A.md') && places(pia) === 'Shared/Team' && files(mac).includes('Archive/Team/A.md'), 'the shared folder is untouched', [places(mac), files(mac), places(pia), files(pia)])
})

await round('Windows had a private folder of that name in the archive before', NOTES, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  // The window about something moved into the folder stays open: what goes to Pia then, nobody was asked about.
  for (const device of [mac, windows]) device.moveInAnswer = null
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await windows.vault.userCreate('Archive/Team/Hub.md', 'nobody is to read this\n')
  await windows.vault.userCreate('Archive/Team/Diary.md', 'nobody is to read this diary\n')
  await delay(500)
  await move(mac, 'Team', 'Archive/Team')
  await delay(6_000)
  console.log(`      Windows, archived: ${holds(windows)}`)
  await move(windows, 'Archive/Team', 'Diaries')
  await delay(8_000)
  console.log(`      asked on Windows: ${windows.askedMoveIn.join(', ') || 'nothing'}`)
  check(!says(pia, 'nobody is to read'), 'EXPECTED SAFE: nothing private is with Pia', holds(pia))
  console.log(`      Pia: ${holds(pia)}; ${news(pia)}`)
  console.log(`      Mac: ${holds(mac)}`)
  check(files(pia).includes('Shared/Team/A.md') && files(pia).includes('Shared/Team/Hub.md'), 'Pia has the folder', files(pia))
})

await round('a private note moved into the archived folder, and one made there', { ...NOTES, 'Diary.md': 'nobody is to read this\n' }, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  // The window about something moved into the folder stays open: what goes to Pia then, nobody was asked about.
  for (const device of [mac, windows]) device.moveInAnswer = null
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Team', 'Archive/Team')
  await delay(5_000)
  await mac.vault.userCreate('Archive/Team/Made.md', 'made in the archive, nobody is to read\n')
  await move(mac, 'Diary.md', 'Archive/Team/Diary.md')
  await delay(5_000)
  console.log(`      asked on the Mac: ${mac.askedMoveIn.join(', ') || 'nothing'}, on Windows: ${windows.askedMoveIn.join(', ') || 'nothing'}`)
  check(!says(pia, 'nobody is to read'), 'EXPECTED SAFE: nothing private is with Pia unasked', holds(pia))
  await move(mac, 'Archive/Team', 'Team')
  await delay(8_000)
  console.log(`      asked, out again: on the Mac ${mac.askedMoveIn.join(', ') || 'nothing'}, on Windows ${windows.askedMoveIn.join(', ') || 'nothing'}`)
  console.log(`      Pia: ${holds(pia)}`)
  check(places(mac) === 'Team' && places(pia) === 'Shared/Team', 'it is shared still', [places(mac), places(pia)])
})

await round('one note of it taken out of the archive', NOTES, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  // The window about something moved into the folder stays open: what goes to Pia then, nobody was asked about.
  for (const device of [mac, windows]) device.moveInAnswer = null
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Team', 'Archive/Team')
  await delay(5_000)
  await move(mac, 'Archive/Team/A.md', 'A.md')
  await delay(6_000)
  check(!sharedAt(mac, 'A.md'), 'it left the folder', holds(mac))
  check(files(windows).includes('A.md'), 'it is out on Windows', files(windows))
  check(files(pia).includes('Shared/Team/Hub.md') && says(pia, 'a\n'), 'Pia keeps both', holds(pia))
  check(places(mac) === 'Archive/Team' && places(pia) === 'Shared/Team', 'the folder is shared still', [places(mac), places(pia)])
})

await end()
