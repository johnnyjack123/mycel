// The owner renames a shared folder on the Mac while Windows has no network, or Obsidian is closed there, and something new lies in
// it on Windows: it is the folder's, so it goes along to the new place, on every device, and the other person has it.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/made-while-the-folder-was-renamed.mts [1-3]
import { arrives, check, delay, end, eventually, files, holds, known, noNetwork, picture, round, says, starts, trash } from './scene.js'

const NOTES = { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'the old plan\n', 'Mine.md': 'mine\n' }

for (const how of ['a note', 'a note and a picture', 'a note at a name given up'] as const) {
  await round(`${how} made on Windows with no network, the folder renamed on the Mac meanwhile`, NOTES, async ({ mac, windows, pia, share }) => {
    await share('Team', pia)
    const online = noNetwork(windows)
    const name = how === 'a note at a name given up' ? 'Plan' : 'New'
    if (name === 'Plan') await trash(windows, 'Team/Plan.md')
    await windows.vault.userCreate(`Team/${name}.md`, 'made while away\n')
    if (how === 'a note and a picture') await windows.vault.userCreateBinary('Team/New.png', picture(11))
    await delay(2_500)
    await mac.vault.renameFolder('Team', 'Team 2027')
    await delay(2_500)
    online()
    await delay(8_000)
    console.log(`      asked: ${[...mac.askedMoveIn, ...windows.askedMoveIn].join(', ') || 'nothing'}`)
    for (const [who, device] of [['the Mac', mac], ['Windows', windows]] as const) {
      check(says(device, 'made while away'), `EXPECTED SAFE: ${who} has it`, holds(device))
      if (how === 'a note and a picture') check(holds(device).includes(starts(11)), `EXPECTED SAFE: ${who} has the picture`, holds(device))
      known(device.vault.text(`Team 2027/${name}.md`)?.startsWith('made while away') === true, `EXPECTED: ${who} has it in the folder`, holds(device))
      known(!files(device).some((path) => path.startsWith('Team/')), `EXPECTED: and nothing where the folder was`, files(device))
    }
    check(await eventually(() => says(pia, 'made while away'), 6_000), 'EXPECTED: the other person has it', holds(pia))
    if (how === 'a note and a picture') known(await eventually(() => holds(pia).includes(starts(11)), 6_000), 'EXPECTED: and the picture', holds(pia))
    const at = files(windows).find((path) => windows.vault.text(path)?.startsWith('made while away')) as string
    check(await arrives(windows, at, pia), 'EXPECTED: and it syncs', holds(pia))
  })
}

await end()
