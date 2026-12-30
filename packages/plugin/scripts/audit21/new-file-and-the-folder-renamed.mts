// What `audit20/new-note-and-the-folder-renamed.mts` does with a note, with a file, and with Obsidian telling of the folder before
// its files: a picture of a shared folder is thrown away, a new one saved at its name, the folder renamed at once. The new one is
// the person's own, made in the folder; nobody is to ask whether it "goes to everyone in it", as of something moved in.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/new-file-and-the-folder-renamed.mts [1-4]
import { check, delay, end, eventually, holds, picture, round, starts, trash } from './scene.js'

const NOTES = { 'Team/Hub.md': 'hub\n', 'Team/P.png': picture(5), 'Mine.md': 'mine\n' }

for (const folderFirst of [true, false]) {
  for (const who of ['owner', 'writer'] as const) {
    await round(`by the ${who}, the ${folderFirst ? 'folder' : 'files'} told first`, NOTES, async ({ mac, windows, pia, share }) => {
      await share('Team', pia)
      const [me, root, other] = who === 'owner' ? ([mac, 'Team', pia] as const) : ([pia, 'Shared/Team', mac] as const)
      // The window is left open, as one nobody understands is.
      for (const device of [mac, windows, pia]) device.moveInAnswer = null
      await trash(me, `${root}/P.png`)
      await me.vault.userCreateBinary(`${root}/P.png`, picture(11))
      await delay(400)
      await me.vault.renameFolder(root, 'Team 2027', { folderFirst })
      await delay(6_000)
      console.log(`      asked: ${me.askedMoveIn.join(', ') || 'nothing'}`)
      check(me.askedMoveIn.length === 0, 'EXPECTED: nobody is asked about a picture they made in the folder', me.askedMoveIn)
      check(await eventually(() => holds(other).includes(starts(11)), 4_000), 'EXPECTED: the new picture reaches the other person', holds(other))
    })
  }
}

await end()
