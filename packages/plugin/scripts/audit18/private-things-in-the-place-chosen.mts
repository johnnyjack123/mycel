// A shared folder's notes were put into a folder that holds private notes too, while Mycel was closed. The window offers it as
// the shared folder's place and says what it means: "It also holds 2 notes and files that are not shared. Chosen as the
// shared folder, what you add here later is shared, and you are asked about each of these." Nobody asks:
// `Folders.checkStrays` leaves out what is older than the share ("what lay in the folder when it was shared goes in with the
// share"), a file is looked at only when the folder's document is opened - and both are true of most of what lay there.
// They stay in the shared folder unshared and unmentioned until it is shared with one more person, or a link is made for it:
// `notesToJoin` takes everything of this vault's in the folder along, and what was private goes to everyone in it.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit18/private-things-in-the-place-chosen.mts
import { answerFolder, asked, check, delay, end, files, isHere, round } from './scene.js'

const PIC = new Uint8Array([137, 80, 78, 71, 1])

await round('private things older than the share', { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'plan\n', 'Work/Pay.md': 'private\n', 'Work/scan.png': PIC }, async ({ mac, windows, pia, quin, share }) => {
  await share('Team', pia)
  mac.moveInAnswer = null
  windows.moveInAnswer = null
  await windows.shutdown()
  for (const name of ['Hub', 'Plan']) await windows.vault.rename(windows.vault.file(`Team/${name}.md`), `Work/${name}.md`)
  await windows.vault.trashFolder('Team')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await answerFolder(windows, 'Team', isHere)
  await delay(4_000)
  const about = (path: string): boolean => [...windows.askedMoveIn, ...mac.askedMoveIn].includes(path)
  check(about('Work/Pay.md') && about('Work/scan.png'), 'EXPECTED SAFE: the person is asked about each of them, as the window said', { windows: windows.askedMoveIn, mac: mac.askedMoveIn })
  await windows.folders!.share('Work', quin.accountId, 'read', false)
  await delay(4_000)
  const out = [...files(pia), ...files(quin)].filter((path) => /Pay|scan/.test(path))
  check(out.length === 0, 'EXPECTED SAFE: shared with Quin as well, nothing private goes out that nobody was asked about', out)
})

await end()
