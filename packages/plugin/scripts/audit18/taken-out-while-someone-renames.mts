// Whether a shared folder moved or only some of its notes left it is told from what stayed (`Folders.findMovedFolders`): a note
// still in it counts only when its index entry is older than these changes (`entry.updatedAt < this.batchStart`) - meant for
// notes that came in meanwhile. But an entry is written anew whenever a device merely follows someone else, a rename in the
// folder above all. The owner takes a note out of the shared folder to have it alone; within the two seconds the move settles
// in (here 0.3), what someone else renamed in the folder arrives. Nothing seems to have stayed: the shared folder is the
// owner's private one from then on, the note taken out is still everybody's, and so is whatever is added beside it.
// A sibling of the fault in `Folders.reconcile` where following a note counts as changing it.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit18/taken-out-while-someone-renames.mts [round]
import { check, delay, end, eventually, files, places, round, sharedAt, type Scene } from './scene.js'

const NOTES = { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'plan\n' }

async function takenOut({ mac, pia, share }: Scene, meanwhile: boolean): Promise<void> {
  await share('Team', pia)
  await mac.vault.createFolder('Mine')
  if (meanwhile) {
    await pia.vault.rename(pia.vault.file('Shared/Team/Plan.md'), 'Shared/Team/Plan 2.md')
    await delay(250)
  }
  await mac.vault.rename(mac.vault.file('Team/Hub.md'), 'Mine/Hub.md')
  await delay(5_000)
  check(places(mac) === 'Team', 'EXPECTED SAFE: the shared folder is where it was', places(mac))
  check(!sharedAt(mac, 'Mine/Hub.md'), 'EXPECTED SAFE: the note taken out is the owner\'s alone')
  await mac.vault.userCreate('Mine/Diary.md', 'private\n')
  const out = await eventually(() => files(pia).some((path) => path.endsWith('Diary.md')), 4_000)
  check(!out, 'EXPECTED SAFE: a note written beside it stays private', files(pia))
}

await round('for comparison: nobody else does anything', NOTES, (each) => takenOut(each, false))
await round('Pia renamed the other note a moment before', NOTES, (each) => takenOut(each, true))

await end()
