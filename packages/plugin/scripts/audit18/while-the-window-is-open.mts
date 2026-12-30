// The question about a shared folder gone as a whole may stay open for long ("Later"), and things go on meanwhile.
//
//  1. The share ends - the owner revokes it - while a member is asked where it is. The card stays, and neither answer that says
//     what happened is taken: "It is here now" - "it is no longer shared"; "Deleted" - "the server cannot be reached", which it
//     can. Meanwhile the fork put a second copy of every note at the old place, and what was found stays held until a restart.
//  2. The person renames the folder that was found, in Obsidian. Its notes, held until then, are taken in as new, private ones -
//     twice on the other device - and the card knows the folder nowhere: after a restart it says that nothing of it was found
//     and that it was most likely deleted. Taken at its word, it ends the share of a folder that was only renamed.
//  3. Private notes in the place chosen, newer than the share: this device asks about them, and so does the other one of the
//     account at the same moment - what `checkStrays` leaves to one device for half a minute goes by when the note was
//     last written, not by when it came to lie in the shared folder.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit18/while-the-window-is-open.mts [1-3]
import { answerFolder, arrives, asked, check, delay, end, eventually, files, isHere, round } from './scene.js'

/** Half a minute in the plugin, two seconds in the harness. */
const LEFT_TO_ONE_MS = 6_000

const NOTES = { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'plan\n' }

await round('the share ends while it is asked about', NOTES, async ({ mac, pia, share }) => {
  await share('Team', pia)
  await pia.shutdown()
  await pia.vault.renameFolder('Shared/Team', 'Mine')
  check(await pia.boot(), 'Pia starts again')
  await delay(1_000)
  await mac.folders!.revoke(mac.folders!.ownFolderIds()[0], pia.accountId)
  await delay(4_000)
  console.log(`      the window still asks: ${asked(pia)}`)
  const here = await answerFolder(pia, 'Shared/Team', isHere)
  const deleted = here?.ok === false ? await answerFolder(pia, 'Shared/Team', () => ({ kind: 'deleted' })) : here
  check(here === null || here.ok || deleted?.ok === true, 'EXPECTED SAFE: an answer that says what happened is taken, or nothing is asked any more')
  check(files(pia).length === 2, 'EXPECTED SAFE: Pia has each note once', files(pia))
})

await round('the folder found is renamed before the answer', NOTES, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await windows.shutdown()
  await windows.vault.renameFolder('Team', 'Team A')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  await windows.vault.renameFolder('Team A', 'Team B')
  await delay(3_000)
  console.log(`      the window asks: ${asked(windows)}`)
  check(files(mac).length === 2, 'EXPECTED SAFE: the Mac has each note once', files(mac))
  await windows.shutdown()
  check(await windows.boot(), 'Windows starts once more')
  await delay(1_500)
  console.log(`      the window asks: ${asked(windows)}`)
  const question = windows.sync!.moves!.folders[0]
  check(!question || question.candidates.some(({ path }) => path === 'Team B'), 'EXPECTED SAFE: the window knows the folder is at "Team B"', question?.candidates.map(({ path }) => path))
  if (question?.candidates.length) await answerFolder(windows, question.path, isHere)
  check(await arrives(windows, 'Team B/Hub.md', pia), 'EXPECTED SAFE: what is written there reaches Pia')
})

await round('private notes in the place chosen, on two devices', { ...NOTES, 'Work/Mine.md': 'private\n' }, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await mac.vault.userCreate('Work/New.md', 'private, newer than the share\n')
  check(await eventually(() => files(windows).includes('Work/New.md')), 'the private note is on both devices')
  // Written longer ago than a decision is left to one device; the check comes before that time is over once more.
  await delay(LEFT_TO_ONE_MS + 1_000)
  mac.moveInAnswer = null
  windows.moveInAnswer = null
  await windows.shutdown()
  for (const name of ['Hub', 'Plan']) await windows.vault.rename(windows.vault.file(`Team/${name}.md`), `Work/${name}.md`)
  await windows.vault.trashFolder('Team')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  await answerFolder(windows, 'Team', isHere)
  await delay(LEFT_TO_ONE_MS - 2_000)
  const both = [windows, mac].filter((device) => device.askedMoveIn.includes('Work/New.md')).length
  check(both === 1, 'EXPECTED SAFE: one device asks about it, the one it was answered on', both)
}, ({ mac, windows }) => {
  for (const device of [mac, windows]) device.folderDecideMs = LEFT_TO_ONE_MS
})

await end()
