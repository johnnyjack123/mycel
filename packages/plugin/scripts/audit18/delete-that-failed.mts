// "Deleted: delete it everywhere" for a shared folder gone as a whole, and the server fails while the share ends - a proxy's 502.
// `Folders.deletedWhole` notes the folder in `saidGone` first, so that the notes' own deletes are not taken for ones meant for
// everyone, and takes it off only when all went well. The window says it failed and still asks; the person now says "Bring it
// back". From then on every note deleted in that folder, one at a time and knowingly, counts as part of the folder going: the
// folder's document never hears of it, and half a minute later the note is back.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit18/delete-that-failed.mts [round]
import { answerFolder, asked, check, delay, end, eventually, files, round, type Scene } from './scene.js'

const NOTES = { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'plan\n' }

async function scene({ mac, windows, pia, share }: Scene, fails: boolean): Promise<void> {
  await share('Team', pia)
  await windows.shutdown()
  await windows.vault.trashFolder('Team')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
  if (fails) {
    const api = windows.api as unknown as { endFolder(folderId: string): Promise<unknown> }
    const real = api.endFolder.bind(api)
    let left = 1
    api.endFolder = async (folderId) => {
      if (left-- > 0) throw new Error('502 Bad Gateway')
      return real(folderId)
    }
    await answerFolder(windows, 'Team', () => ({ kind: 'deleted' }))
    await delay(500)
  }
  await answerFolder(windows, 'Team', () => ({ kind: 'back' }))
  check(await eventually(() => files(windows).length === 2, 12_000), 'both notes are back', files(windows))
  await delay(3_000)
  await windows.vault.trash(windows.vault.file('Team/Hub.md'))
  await delay(6_000)
  const left = [windows, mac, pia].flatMap((device) => files(device).filter((path) => path.endsWith('Hub.md')))
  check(left.length === 0, 'EXPECTED SAFE: a note deleted in it afterwards is deleted, for everyone', left)
}

await round('for comparison: brought back at once', NOTES, (each) => scene(each, false))
await round('"Deleted" failed first', NOTES, (each) => scene(each, true))

await end()
