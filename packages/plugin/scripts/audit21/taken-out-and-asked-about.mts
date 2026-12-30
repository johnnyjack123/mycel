// As old as 1.1.1, found beside what this audit was to look at: the owner takes a note and a picture out of a shared folder. Both stay
// with the member as their own. The note is known as a former one of the folder (`VaultIndex.forks`), the picture as nothing: at every
// start of Obsidian the member is asked whether it "goes to everyone" in the folder - and "share" puts back what the owner took out.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/taken-out-and-asked-about.mts
import { arrives, check, delay, end, files, holds, move, picture, round } from './scene.js'

await round('a picture and a note taken out of the folder by the owner, and the member starts Obsidian again', { 'Plans/Hub.md': 'hub\n', 'Plans/P.png': picture(5), 'Plans/Plan.md': 'the plan\n', 'Mine.md': 'mine\n' }, async ({ mac, windows, pia, share }) => {
  await share('Plans', pia)
  pia.moveInAnswer = null
  await move(mac, 'Plans/P.png', 'Private.png')
  await move(mac, 'Plans/Plan.md', 'Private.md')
  await delay(5_000)
  console.log(`      Pia: ${holds(pia)}`)
  for (let once = 1; once <= 2; once += 1) {
    check(await pia.shutdown().then(() => pia.boot()), 'Pia starts again')
    await delay(4_000)
    console.log(`      asked at start ${once}: ${pia.askedMoveIn.join(', ') || 'nothing'}`)
  }
  check(pia.askedMoveIn.length === 0, 'EXPECTED: nobody is asked whether what the owner took out "goes to everyone" in the folder', pia.askedMoveIn)
  check(files(windows).join() === 'Mine.md,Plans/Hub.md,Private.md,Private.png', 'EXPECTED SAFE: the owner has both where they put them', files(windows))
  check(await arrives(mac, 'Plans/Hub.md', pia), 'and the rest syncs')
})

await end()
