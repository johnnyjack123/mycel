// Shared a second time, in the orders the nineteenth audit's script leaves out: a note shared on its own while the person is away,
// ended and begun again twice in a row, a note that goes from one shared folder into another with the person away, and a note that
// has a share of its own besides the folder's. Looked at and found sound - but for what the last writes back, which never leaves
// their device: `shared-on-its-own-out-of-a-shared-folder.mts`.
//
// The last two, of 1.2.0: ended and given again twice within a second, while the word that the first copy was made is still on
// its way to the server. Taken for the second end's, a copy was empty; the second end dropped, the note given last stood still.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/shared-again.mts [1-10]
import { arrives, check, delay, end, eventually, files, holds, offline, round, slowed, type Device } from './scene.js'

const PDF = new Uint8Array([37, 80, 68, 70, 1])
const under = (device: Device, folder: string): string => files(device).filter((path) => path.startsWith(folder)).join(' | ')
const folderId = (device: Device, path: string): string => device.index!.liveFolders().find(({ folder }) => folder.path === path)!.folderId
const say = (label: string, device: Device): void => console.log(`      ${label}: ${holds(device)}`)

/** The path of the note on `to` that `from`'s note at `path` is, told by its id. */
const placeOf = (from: Device, path: string, to: Device): string | undefined => {
  const docId = from.index!.docIdForPath(path)
  const entry = docId === undefined ? undefined : to.index!.entry(docId)
  return entry && !entry.deletedAt ? entry.path : undefined
}

async function goesOn(owner: Device, path: string, ...others: Device[]): Promise<void> {
  for (const [at, of] of others.entries()) {
    check(await arrives(owner, path, of), `EXPECTED SAFE: what the owner writes reaches device ${at + 1}`, holds(of))
    const there = placeOf(owner, path, of)
    check(there !== undefined && (await arrives(of, there, owner)), `EXPECTED SAFE: and what is written on device ${at + 1} the owner`, { there, holds: holds(of) })
  }
}

for (const off of ['both', 'one'] as const) {
  await round(`a note shared on its own, ended and shared again while ${off === 'both' ? 'both devices are' : 'one device is'} off`, { 'Own.md': 'own\n' }, async ({ mac, windows, pia }) => {
    await pia.vault.userCreateBinary('me.png', PDF)
    await pia.vault.userCreate('Solo.md', 'solo\n![[me.png]]\n')
    await delay(1_500)
    const docId = pia.index!.docIdForPath('Solo.md')!
    await pia.sharing!.share(docId, mac.accountId, 'write', false, true)
    check(await eventually(() => [mac, windows].every((of) => files(of).includes('Shared/Solo.md') && under(of, 'Shared/').includes('me.png')), 20_000), 'both devices have it', [files(mac), files(windows)])
    await delay(1_500)
    await windows.shutdown()
    windows.vault.offlineWrite('Shared/Solo.md', 'solo\n![[me.png]]\nwritten while off\n')
    if (off === 'both') await mac.shutdown()
    await pia.sharing!.revoke(docId, mac.accountId)
    await delay(3_000)
    await pia.sharing!.share(docId, mac.accountId, 'write', false, true)
    await delay(2_000)
    if (off === 'both') check(await mac.boot(), 'the one is on again')
    await delay(3_000)
    check(await windows.boot(), 'the other is on again')
    await delay(6_000)
    say('Mac', mac)
    say('Windows', windows)
    await goesOn(pia, 'Solo.md', mac, windows)
    check([mac, windows].every((of) => files(of).some((path) => of.vault.text(path)?.includes('written while off'))), 'EXPECTED SAFE: what was written while off is on both', [holds(mac), holds(windows)])
    check(files(mac).join() === files(windows).join(), 'EXPECTED SAFE: both have the same', [files(mac), files(windows)])
    check(files(mac).filter((path) => path.includes('Solo')).length <= 2, 'EXPECTED SAFE: the note and at most one copy', files(mac))
    say('Pia', pia)
  })
}

await round('a folder ended and given again twice in a row', { 'Own.md': 'own\n' }, async ({ mac, windows, pia }) => {
  await pia.vault.userCreate('Plans/Hub.md', 'hub\n')
  await pia.vault.userCreate('Plans/Plan.md', 'the plan\n')
  await pia.vault.userCreateBinary('Plans/Report.pdf', PDF)
  await delay(2_500)
  await pia.folders!.share('Plans', mac.accountId, 'write', false)
  check(await eventually(() => [mac, windows].every((of) => under(of, 'Shared/').split(' | ').length === 3), 20_000), 'both devices have the folder', [files(mac), files(windows)])
  await delay(1_500)
  // Two devices taking the folder in at the same moment may choose different places for it, and the one that stays may hold copies
  // kept of the share before: those are asked about. The question stays open: what goes to the owner then, nobody was asked about.
  for (const device of [mac, windows]) device.moveInAnswer = null
  for (let once = 0; once < 2; once += 1) {
    await pia.folders!.revoke(folderId(pia, 'Plans'), mac.accountId)
    await delay(150)
    await pia.folders!.share('Plans', mac.accountId, 'write', false)
    await delay(150)
  }
  await delay(12_000)
  say('Mac', mac)
  say('Windows', windows)
  await goesOn(pia, 'Plans/Plan.md', mac, windows)
  // Named in the report's notes, no check: a copy kept of a share of a moment may be empty on one of the two, or not there, until it
  // connects again. The other one brought its history to the server after this one had opened it, and the server tells nobody.
  for (const [label, of] of [['Mac', mac], ['Windows', windows]] as const) {
    const empty = files(of).filter((path) => path.endsWith('.md') && of.vault.text(path) === '')
    if (empty.length > 0) console.log(`      empty on ${label}: ${empty.join(', ')}`)
  }
  for (const of of [mac, windows]) offline(of)()
  await delay(4_000)
  check(files(mac).join() === files(windows).join(), 'EXPECTED SAFE: both have the same', [files(mac), files(windows)])
  check(![mac, windows].some((of) => files(of).some((path) => path.endsWith('.md') && of.vault.text(path) === '')), 'EXPECTED SAFE: none is empty once they connected again', [holds(mac), holds(windows)])
  console.log(`      asked: ${[mac, windows].map((of) => of.askedMoveIn.join(', ') || 'nothing').join(' / ')}`)
  check(files(pia).join() === 'Plans/Hub.md,Plans/Plan.md,Plans/Report.pdf', 'EXPECTED SAFE: nothing new came to the owner', files(pia))
})

await round('from one shared folder into another while both devices are off', { 'Own.md': 'own\n' }, async ({ mac, windows, pia }) => {
  for (const folder of ['One', 'Two']) await pia.vault.userCreate(`${folder}/Hub ${folder}.md`, `hub ${folder}\n`)
  await pia.vault.userCreate('One/Plan.md', 'the plan\n')
  await pia.vault.userCreateBinary('One/Report.pdf', PDF)
  await delay(2_500)
  for (const folder of ['One', 'Two']) {
    await pia.folders!.share(folder, mac.accountId, 'write', false)
    await delay(1_500)
  }
  check(await eventually(() => [mac, windows].every((of) => files(of).includes('Shared/One/Plan.md') && files(of).includes('Shared/Two/Hub Two.md')), 20_000), 'both devices have both folders', [files(mac), files(windows)])
  await delay(1_500)
  await windows.shutdown()
  await mac.shutdown()
  await pia.vault.rename(pia.vault.file('One/Plan.md'), 'Two/Plan.md')
  await pia.vault.rename(pia.vault.getAbstractFileByPath('One/Report.pdf') as never, 'Two/Report.pdf')
  await delay(8_000)
  say('Pia', pia)
  check(await mac.boot(), 'the one is on again')
  check(await windows.boot(), 'the other is on again')
  await delay(10_000)
  say('Mac', mac)
  say('Windows', windows)
  await goesOn(pia, 'Two/Plan.md', mac, windows)
  check(files(mac).join() === files(windows).join(), 'EXPECTED SAFE: both have the same', [files(mac), files(windows)])
  check(under(mac, 'Shared/Two/').includes('Report.pdf'), 'EXPECTED SAFE: the picture is in the other folder too', files(mac))
})

await round('and back into the first at once, both devices on', { 'Own.md': 'own\n' }, async ({ mac, windows, pia }) => {
  for (const folder of ['One', 'Two']) await pia.vault.userCreate(`${folder}/Hub ${folder}.md`, `hub ${folder}\n`)
  await pia.vault.userCreate('One/Plan.md', 'the plan\n')
  await delay(2_500)
  for (const folder of ['One', 'Two']) {
    await pia.folders!.share(folder, mac.accountId, 'write', false)
    await delay(1_500)
  }
  check(await eventually(() => [mac, windows].every((of) => files(of).includes('Shared/One/Plan.md') && files(of).includes('Shared/Two/Hub Two.md')), 20_000), 'both devices have both folders', [files(mac), files(windows)])
  await delay(1_500)
  await pia.vault.rename(pia.vault.file('One/Plan.md'), 'Two/Plan.md')
  await delay(1_000)
  await pia.vault.rename(pia.vault.file('Two/Plan.md'), 'One/Plan.md')
  await delay(12_000)
  say('Mac', mac)
  say('Windows', windows)
  await goesOn(pia, 'One/Plan.md', mac, windows)
  check(files(mac).join() === files(windows).join(), 'EXPECTED SAFE: both have the same', [files(mac), files(windows)])
})

for (const away of [false, true]) {
  await round(`shared on its own besides the folder, and the folder ends${away ? ' while both devices are off' : ''}`, { 'Own.md': 'own\n' }, async ({ mac, windows, pia }) => {
    await pia.vault.userCreate('Plans/Hub.md', 'hub\n')
    await pia.vault.userCreate('Plans/Plan.md', 'the plan\n')
    await delay(2_500)
    const docId = pia.index!.docIdForPath('Plans/Plan.md')!
    await pia.sharing!.share(docId, mac.accountId, 'write', false)
    await delay(2_500)
    await pia.folders!.share('Plans', mac.accountId, 'write', false)
    check(await eventually(() => [mac, windows].every((of) => under(of, 'Shared/').includes('Hub.md') && under(of, 'Shared/').includes('Plan.md')), 20_000), 'both devices have both', [files(mac), files(windows)])
    await delay(2_500)
    if (away) for (const of of [windows, mac]) await of.shutdown()
    await pia.folders!.revoke(folderId(pia, 'Plans'), mac.accountId)
    await delay(4_000)
    if (away) for (const of of [mac, windows]) check(await of.boot(), 'on again')
    await delay(8_000)
    say('Mac', mac)
    say('Windows', windows)
    const members = await pia.api.members(docId)
    console.log(`      the note's own members: ${members.members.length}`)
    if (members.members.length > 0) for (const of of [mac, windows]) check(await arrives(pia, 'Plans/Plan.md', of), 'EXPECTED SAFE: what the owner writes reaches both', holds(of))
    check(files(mac).join() === files(windows).join(), 'EXPECTED SAFE: both have the same', [files(mac), files(windows)])
  })
}

await round("given again while the server's answers come late, the note deleted by the person meanwhile", { 'Own.md': 'own\n' }, async ({ mac, windows, pia }) => {
  await pia.vault.userCreate('Plans/Hub.md', 'hub\n')
  await pia.vault.userCreate('Plans/Plan.md', 'the plan\n')
  await delay(2_500)
  await pia.folders!.share('Plans', mac.accountId, 'write', false)
  check(await eventually(() => [mac, windows].every((of) => under(of, 'Shared/').split(' | ').length === 2), 20_000), 'both devices have the folder', [files(mac), files(windows)])
  await delay(1_500)
  const quick = slowed(windows.api, 'members', 6_000)
  await pia.vault.rename(pia.vault.file('Plans/Plan.md'), 'Plan.md')
  await delay(3_000)
  await pia.vault.rename(pia.vault.file('Plan.md'), 'Plans/Plan.md')
  await eventually(() => placeOf(pia, 'Plans/Plan.md', mac) !== undefined, 12_000)
  const there = placeOf(pia, 'Plans/Plan.md', mac)
  console.log(`      on the one it is at ${String(there)}`)
  await delay(500)
  if (there) await mac.vault.rename(mac.vault.file(there), 'Own Plan.md')
  await delay(12_000)
  quick()
  say('Mac', mac)
  say('Windows', windows)
  check(files(mac).join() === files(windows).join(), 'EXPECTED SAFE: both have the same', [files(mac), files(windows)])
  check(placeOf(pia, 'Plans/Plan.md', windows) === 'Own Plan.md', 'EXPECTED SAFE: it is where the person put it', { mac: placeOf(pia, 'Plans/Plan.md', mac), windows: placeOf(pia, 'Plans/Plan.md', windows) })
  await goesOn(pia, 'Plans/Plan.md', mac, windows)
})

for (const late of [300, 700]) {
  await round(`a folder ended and given again twice at once, the word of the first copy ${late} ms late`, { 'Own.md': 'own\n' }, async ({ mac, windows, pia }) => {
    await pia.vault.userCreate('Plans/Hub.md', 'hub\n')
    await pia.vault.userCreate('Plans/Plan.md', 'the plan\n')
    await delay(2_500)
    await pia.folders!.share('Plans', mac.accountId, 'write', false)
    check(await eventually(() => [mac, windows].every((of) => under(of, 'Shared/').split(' | ').length === 2), 20_000), 'both devices have the folder', [files(mac), files(windows)])
    await delay(1_500)
    for (const device of [mac, windows]) {
      device.moveInAnswer = null
      slowed(device.api, 'forkDone', late)
    }
    for (let once = 0; once < 2; once += 1) {
      await pia.folders!.revoke(folderId(pia, 'Plans'), mac.accountId)
      await delay(150)
      await pia.folders!.share('Plans', mac.accountId, 'write', false)
      await delay(150)
    }
    await delay(12_000)
    await goesOn(pia, 'Plans/Plan.md', mac, windows)
    // As above, a copy may be empty until its device connects again.
    for (const of of [mac, windows]) offline(of)()
    await delay(4_000)
    say('Mac', mac)
    say('Windows', windows)
    check(files(mac).join() === files(windows).join(), 'EXPECTED SAFE: both have the same', [files(mac), files(windows)])
    check(![mac, windows].some((of) => files(of).some((path) => path.endsWith('.md') && of.vault.text(path) === '')), 'EXPECTED SAFE: no copy is empty', [holds(mac), holds(windows)])
    check(files(pia).join() === 'Plans/Hub.md,Plans/Plan.md', 'EXPECTED SAFE: nothing new came to the owner', files(pia))
  })
}

await end()
