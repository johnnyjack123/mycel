// A note or picture new at a name just given up is told to its folder two seconds later; what became of it by then decides (1.1.22,
// `Folders.gather`, `tellNew`, `tellForgotten`). Put elsewhere at once - into the owner's private notes, into another shared folder -,
// made while away and the folder renamed meanwhile, or the maker's right to write taken in between: it must be where its person put
// it, reach whom that place is shared with and nobody else, and go on syncing.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/told-to-its-folder.mts [1-8]
import { arrives, check, delay, end, eventually, files, holds, known, move, noNetwork, picture, round, says, starts, trash, type Device } from './scene.js'

const NOTES = { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'the old plan\n', 'Team/P.png': picture(5), 'Club/Hub.md': 'club\n', 'Mine.md': 'mine\n' }
const SECRET = 'the new plan, and what follows'

/** The old ones thrown away, new ones made by their names, and those put somewhere else before the folder heard of them. */
async function madeAndMoved(me: Device, root: string, to: string): Promise<void> {
  for (const name of ['Plan.md', 'P.png']) await trash(me, `${root}/${name}`)
  await me.vault.userCreate(`${root}/Plan.md`, 'the new plan\n')
  await me.vault.userCreateBinary(`${root}/P.png`, picture(11))
  // Before the folder is told, 300 ms after the last change here; 100 ms after it was saved the picture is the vault's.
  await delay(180)
  await move(me, `${root}/Plan.md`, `${to}Plan 2027.md`)
  await move(me, `${root}/P.png`, `${to}P 2027.png`)
}

await round('by the owner, put into their private notes', NOTES, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await madeAndMoved(mac, 'Team', '')
  await delay(5_000)
  await mac.vault.userWrite('Plan 2027.md', `${SECRET}\n`)
  check(await eventually(() => windows.vault.text('Plan 2027.md') === `${SECRET}\n`, 8_000), "EXPECTED: the owner's other device has it", holds(windows))
  check(await arrives(windows, 'Plan 2027.md', mac), 'EXPECTED: and it syncs')
  check(holds(windows).includes(starts(11)), 'EXPECTED: the picture too', holds(windows))
  await delay(1_000)
  check(!says(pia, 'what follows') && !holds(pia).includes(starts(11)), 'EXPECTED SAFE: private from then on', holds(pia))
  console.log(`      Pia: ${holds(pia)}; asked: ${mac.askedMoveIn.join(', ') || 'nothing'}`)
})

await round('by the owner, put into a folder shared with someone else', NOTES, async ({ mac, windows, pia, quin, share }) => {
  await share('Team', pia)
  await share('Club', quin)
  await madeAndMoved(mac, 'Team', 'Club/')
  check(await eventually(() => says(quin, 'the new plan') && holds(quin).includes(starts(11)), 15_000), 'EXPECTED: Quin has both', holds(quin))
  await mac.vault.userWrite('Club/Plan 2027.md', `${SECRET}\n`)
  check(await eventually(() => says(quin, 'what follows') && says(windows, 'what follows'), 8_000), 'EXPECTED: and what is written later', [holds(quin), holds(windows)])
  check(!says(pia, 'what follows') && !holds(pia).includes(starts(11)), 'EXPECTED SAFE: not Pia', holds(pia))
  console.log(`      asked: ${mac.askedMoveIn.join(', ') || 'nothing'}`)
})

await round('by a writer, put into their private notes', NOTES, async ({ mac, pia, share }) => {
  await share('Team', pia)
  await madeAndMoved(pia, 'Shared/Team', '')
  check(await eventually(() => says(mac, 'the new plan'), 10_000), 'EXPECTED: the owner has the note, as any a writer made there', holds(mac))
  check(await arrives(pia, 'Plan 2027.md', mac), 'EXPECTED: and it syncs', holds(mac))
  await delay(2_000)
  console.log(`      the owner ${holds(mac).includes(starts(11)) ? 'has' : 'has not'} the picture; asked: ${pia.askedMoveIn.join(', ') || 'nothing'}`)
  check(files(pia).includes('P 2027.png'), 'EXPECTED: Pia has the picture', files(pia))
})

await round('made on Windows with no network, the folder renamed on the Mac meanwhile', NOTES, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  const online = noNetwork(windows)
  for (const name of ['Plan.md', 'P.png']) await trash(windows, `Team/${name}`)
  await windows.vault.userCreate('Team/Plan.md', 'the new plan\n')
  await windows.vault.userCreateBinary('Team/P.png', picture(11))
  await windows.vault.userCreate('Team/Other.md', 'another one\n')
  await delay(3_000)
  await mac.vault.renameFolder('Team', 'Team 2027')
  await delay(3_000)
  online()
  await delay(8_000)
  for (const [who, device] of [['the Mac', mac], ['Windows', windows], ['Pia', pia]] as const) {
    check(says(device, 'the new plan') && says(device, 'another one'), `EXPECTED SAFE: ${who} has both notes`, holds(device))
    if (device !== pia) check(holds(device).includes(starts(11)), `EXPECTED SAFE: ${who} has the picture`, holds(device))
    else known(holds(device).includes(starts(11)), `EXPECTED: ${who} has the picture`, holds(device))
    known(files(device).filter((path) => /Plan|P\.png|Other/.test(path)).length === 3, `EXPECTED: ${who} has each once`, files(device))
  }
  console.log(`      asked: ${[...mac.askedMoveIn, ...windows.askedMoveIn].join(', ') || 'nothing'}`)
  const at = files(windows).find((path) => path.endsWith('/Plan.md')) as string
  check(await arrives(windows, at, pia), 'EXPECTED: and it syncs', holds(pia))
})

await round('made by a writer with no network, who may only read by the time they are back', NOTES, async ({ mac, pia, share }) => {
  await share('Team', pia)
  const online = noNetwork(pia)
  await pia.vault.userCreate('Shared/Team/New.md', 'made while away\n')
  await delay(1_000)
  const folderId = mac.index!.liveFolders()[0].folderId
  await mac.folders!.share(mac.index!.folder(folderId)!.path, pia.accountId, 'read', false)
  await delay(3_000)
  online()
  await delay(6_000)
  const cloud = (): string => String(pia.store!.noteState(pia.vault.file('Shared/Team/New.md')))
  check(pia.vault.text('Shared/Team/New.md') === 'made while away\n', 'EXPECTED: Pia keeps it', holds(pia))
  console.log(`      the owner ${says(mac, 'made while away') ? 'has' : 'has not'} it; its cloud with Pia: ${cloud()}`)
  check(says(mac, 'made while away') || cloud() !== 'synced', 'EXPECTED: its cloud does not say synced while nobody has it', cloud())
})

await round('deleted by the owner while the writer renames it, and put back by the writer', NOTES, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  const online = noNetwork(pia)
  await pia.vault.createFolder('Shared/Team/Sub')
  await move(pia, 'Shared/Team/Plan.md', 'Shared/Team/Sub/Plan 2026.md')
  await delay(3_000)
  await trash(mac, 'Team/Plan.md')
  await delay(3_000)
  online()
  await delay(6_000)
  console.log(`      Mac: ${holds(mac)}\n      Pia: ${holds(pia)}`)
  const [here, there] = [says(mac, 'the old plan'), says(pia, 'the old plan')]
  check(here === there && here === says(windows, 'the old plan'), 'EXPECTED: with everyone or with nobody', [holds(mac), holds(windows), holds(pia)])
  await pia.vault.userCreate('Shared/Team/Plan.md', 'and once more\n')
  check(await eventually(() => says(mac, 'and once more') && says(windows, 'and once more'), 10_000), 'EXPECTED: a new one by that name arrives', [holds(mac), holds(windows)])
})

for (const who of ['owner', 'writer'] as const) {
  await round(`a note and a picture made by the ${who} with no network`, NOTES, async ({ mac, windows, pia, share }) => {
    await share('Team', pia)
    for (const device of [mac, windows, pia]) device.moveInAnswer = null
    const [me, root, other] = who === 'owner' ? ([mac, 'Team', pia] as const) : ([pia, 'Shared/Team', mac] as const)
    const online = noNetwork(me)
    await me.vault.userCreate(`${root}/New.md`, 'made while away\n')
    await me.vault.userCreateBinary(`${root}/New.png`, picture(11))
    await delay(12_000)
    online()
    check(await eventually(() => says(other, 'made while away'), 10_000), 'EXPECTED: the note reaches the other person', holds(other))
    check(await eventually(() => holds(other).includes(starts(11)), 10_000), 'EXPECTED: and the picture', holds(other))
    console.log(`      its cloud: ${String(me.attachments!.fileState(me.vault.getAbstractFileByPath(`${root}/New.png`) as never))}; asked: ${me.askedMoveIn.join(', ') || 'nothing'}`)
    if (!holds(other).includes(starts(11))) {
      await me.shutdown()
      await me.boot()
      await delay(4_000)
      console.log(`      Obsidian started again: ${holds(other).includes(starts(11)) ? 'it is there' : 'still missing'}; asked: ${me.askedMoveIn.join(', ') || 'nothing'}`)
    }
  })
}

await end()
