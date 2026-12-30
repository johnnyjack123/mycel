// A share that ended leaves the person a copy of each note, and one that begins again brings the folder's note back beside it -
// for a note shared on its own. In a shared folder a note whose share had ended once never came back: someone taken out of the
// folder and given it again had an empty one for good, and a note its owner took out and put back, or moved into another
// folder the same person is in, reached nobody any more. Put back by the owner, it was not even shared, and nobody said so.
// Files kept their link to the folder instead: shared anew by its owner, the folder went out without them, and what someone had
// changed in a copy kept went to everyone once they were given the folder again.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit19/given-again.mts [1-15]
import { arrives, check, delay, end, eventually, files, round, type Device } from './scene.js'

const PDF = new Uint8Array([37, 80, 68, 70, 1])
const NOTES = { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'the plan\n', 'Team/Report.pdf': PDF, 'Other/List.md': 'a list\n' }

const under = (device: Device, folder: string): string => files(device).filter((path) => path.startsWith(folder)).join(' | ')
const folderId = (device: Device, path: string): string => device.index!.liveFolders().find(({ folder }) => folder.path === path)!.folderId

async function restart(device: Device): Promise<void> {
  await device.shutdown()
  check(await device.boot(), 'the device starts again')
  await delay(3_000)
}

await round('taken out of the folder, and given it again', NOTES, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await pia.vault.userWrite('Shared/Team/Plan.md', 'the plan\nby Pia\n')
  check(await eventually(() => mac.vault.text('Team/Plan.md') === 'the plan\nby Pia\n'), 'Pia writes in it')
  await mac.folders!.revoke(folderId(mac, 'Team'), pia.accountId)
  await delay(5_000)
  check(under(pia, 'Shared/Team/') === 'Shared/Team/Hub.md | Shared/Team/Plan.md | Shared/Team/Report.pdf', 'Pia keeps a copy of everything', files(pia))
  await mac.folders!.share('Team', pia.accountId, 'write', false)
  const all = 'Shared/Team 2/Hub.md | Shared/Team 2/Plan.md | Shared/Team 2/Report.pdf'
  check(await eventually(() => under(pia, 'Shared/Team 2/') === all, 15_000), 'EXPECTED SAFE: given it again, Pia has everything of it', files(pia))
  check(await arrives(windows, 'Team/Plan.md', pia), 'EXPECTED SAFE: what the owner writes reaches Pia again')
  check(await arrives(pia, 'Shared/Team 2/Plan.md', windows), 'EXPECTED SAFE: and what Pia writes the owner')
  check(pia.vault.text('Shared/Team/Plan.md') === 'the plan\nby Pia\n', 'EXPECTED SAFE: the copy Pia kept stays as it was', pia.vault.text('Shared/Team/Plan.md'))
  await restart(pia)
  check(under(pia, 'Shared/Team 2/') === all, 'EXPECTED SAFE: a restart changes nothing', files(pia))
  check(await arrives(windows, 'Team/Plan.md', pia), 'EXPECTED SAFE: and it goes on')
  await mac.folders!.revoke(folderId(mac, 'Team'), pia.accountId)
  await delay(5_000)
  await windows.vault.userWrite('Team/Plan.md', 'not for Pia\n')
  await delay(3_000)
  const now = pia.vault.text('Shared/Team 2/Plan.md') ?? ''
  check(under(pia, 'Shared/Team 2/') === all && now.startsWith('the plan') && pia.vault.text('Shared/Team/Plan.md') === 'the plan\nby Pia\n', 'EXPECTED SAFE: taken out once more, Pia keeps both copies, each its own', [files(pia), now])
  check(!files(pia).some((path) => pia.vault.text(path)?.includes('not for Pia')), 'EXPECTED SAFE: and hears nothing after that')
  check(pia.askedMoveIn.length === 0, 'EXPECTED SAFE: Pia was asked about nothing', pia.askedMoveIn)
})

for (const role of ['write', 'read'] as const) {
  await round(`out of the folder and back into it, for someone who may ${role}`, NOTES, async ({ mac, windows, pia, share }) => {
    await share('Team', pia, role)
    await windows.vault.rename(windows.vault.file('Team/Plan.md'), 'Plan.md')
    await delay(6_000)
    check(under(pia, 'Shared/Team/').includes('Plan.md'), 'Pia keeps a copy', files(pia))
    await windows.vault.rename(windows.vault.file('Plan.md'), 'Team/Plan.md')
    await delay(6_000)
    check(windows.askedMoveIn.join() === 'Team/Plan.md', 'EXPECTED SAFE: the owner is asked whether it goes to the folder', windows.askedMoveIn)
    check(await arrives(windows, 'Team/Plan.md', pia), 'EXPECTED SAFE: it reaches Pia again', files(pia))
    check(pia.askedMoveIn.length === 0, 'EXPECTED SAFE: Pia is not asked about the copy, which was there before', pia.askedMoveIn)
    check([mac, windows].every((of) => under(of, 'Team/') === 'Team/Hub.md | Team/Plan.md | Team/Report.pdf'), 'EXPECTED SAFE: and the copy went to nobody', [files(mac), files(windows)])
  })
}

await round('out of the folder and back at once', NOTES, async ({ windows, pia, share }) => {
  await share('Team', pia)
  await windows.vault.rename(windows.vault.file('Team/Plan.md'), 'Plan.md')
  await delay(100)
  await windows.vault.rename(windows.vault.file('Plan.md'), 'Team/Plan.md')
  await delay(5_000)
  check(under(pia, 'Shared/Team/') === 'Shared/Team/Hub.md | Shared/Team/Plan.md | Shared/Team/Report.pdf', 'EXPECTED SAFE: nothing happened to it', files(pia))
  check(await arrives(windows, 'Team/Plan.md', pia), 'EXPECTED SAFE: it goes on')
})

await round('from one shared folder into another', NOTES, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await share('Other', pia)
  await windows.vault.rename(windows.vault.file('Team/Plan.md'), 'Other/Plan.md')
  check(await eventually(() => files(pia).includes('Shared/Other/Plan.md'), 15_000), 'EXPECTED SAFE: Pia has it in the other folder', files(pia))
  check(await arrives(windows, 'Other/Plan.md', pia), 'EXPECTED SAFE: what the owner writes reaches Pia')
  await restart(pia)
  check(pia.askedMoveIn.length === 0, 'EXPECTED SAFE: Pia is not asked about the copy in the first', pia.askedMoveIn)
  check(!files(mac).includes('Team/Plan.md'), 'EXPECTED SAFE: which went to nobody', files(mac))
})

await round('given again while the person is away', NOTES, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await pia.shutdown()
  await mac.folders!.revoke(folderId(mac, 'Team'), pia.accountId)
  await delay(2_000)
  await mac.folders!.share('Team', pia.accountId, 'write', false)
  await delay(2_000)
  check(await pia.boot(), 'Pia is back')
  await delay(8_000)
  check(await arrives(windows, 'Team/Plan.md', pia), 'EXPECTED SAFE: what the owner writes reaches Pia', files(pia))
  check(await arrives(windows, 'Team/Hub.md', pia), 'EXPECTED SAFE: in every note', files(pia))
  check(pia.askedMoveIn.length === 0, 'EXPECTED SAFE: Pia is asked about nothing', pia.askedMoveIn)
})

await round('the share ended by the owner, and the folder shared anew', NOTES, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await mac.folders!.end(folderId(mac, 'Team'))
  await delay(5_000)
  await mac.folders!.share('Team', pia.accountId, 'write', false)
  const all = 'Shared/Team 2/Hub.md | Shared/Team 2/Plan.md | Shared/Team 2/Report.pdf'
  check(await eventually(() => under(pia, 'Shared/Team 2/') === all, 15_000), 'EXPECTED SAFE: Pia has everything of it', files(pia))
  check(await arrives(windows, 'Team/Plan.md', pia), 'EXPECTED SAFE: what the owner writes reaches Pia')
  await windows.vault.userWriteBinary('Team/Report.pdf', new Uint8Array([...PDF, 2]))
  check(await eventually(() => pia.vault.bytes('Shared/Team 2/Report.pdf')?.length === 6), 'EXPECTED SAFE: in the file too', pia.vault.bytes('Shared/Team 2/Report.pdf')?.length)
  check(windows.askedMoveIn.length + mac.askedMoveIn.length + pia.askedMoveIn.length === 0, 'EXPECTED SAFE: nobody is asked about anything')
})

for (const old of [false, true]) {
  await round(`a copy kept and changed, before the folder is given again${old ? ', its share ended by an earlier version' : ''}`, NOTES, async ({ mac, windows, pia, share }) => {
    await share('Team', pia)
    const id = folderId(mac, 'Team')
    const link = pia.index!.liveFolders().length > 0 ? pia.attachments!.liveFiles().find(({ entry }) => entry.path === 'Shared/Team/Report.pdf') : undefined
    const base = link?.entry.folder && pia.attachments!.folderBase(link.entry.folder.id, link.entry.folder.file)
    await mac.folders!.revoke(id, pia.accountId)
    await delay(5_000)
    if (old && link?.entry.folder && base) {
      // What a version before 1.1.21 left behind.
      pia.attachments!.setFolderLink(link.fileId, link.entry.folder)
      pia.attachments!.setFolderBase(link.entry.folder.id, link.entry.folder.file, base)
      await restart(pia)
    }
    await pia.vault.userWriteBinary('Shared/Team/Report.pdf', new Uint8Array([...PDF, 7, 7]))
    await pia.vault.userWrite('Shared/Team/Plan.md', 'private by now\n')
    await delay(3_000)
    await mac.folders!.share('Team', pia.accountId, 'write', false)
    check(await eventually(() => files(pia).includes('Shared/Team 2/Report.pdf'), 15_000), 'EXPECTED SAFE: Pia has the file in the folder', files(pia))
    await delay(4_000)
    const at = [mac, windows].map((of) => [of.vault.bytes('Team/Report.pdf')?.length, of.vault.text('Team/Plan.md'), under(of, 'Team/')])
    check(at.every(([size, text, all]) => size === 5 && text === 'the plan\n' && all === 'Team/Hub.md | Team/Plan.md | Team/Report.pdf'), 'EXPECTED SAFE: what Pia changed in the copies reaches nobody', at)
    check(pia.vault.bytes('Shared/Team/Report.pdf')?.length === 7 && pia.vault.text('Shared/Team/Plan.md') === 'private by now\n', 'EXPECTED SAFE: and stays as it was')
  })
}

await round('for comparison: a note shared on its own with its picture, ended and shared again', { 'Single.md': 'see ![[me.png]]\n', 'me.png': PDF }, async ({ mac, windows, pia }) => {
  const id = mac.index!.docIdForPath('Single.md')!
  const pictures = (): string[] => files(pia).filter((path) => path.endsWith('.png'))
  await mac.sharing!.share(id, pia.accountId, 'write', false, true)
  check(await eventually(() => pictures().length === 1, 15_000), 'Pia has the note and its picture', files(pia))
  await mac.sharing!.revoke(id, pia.accountId)
  await delay(5_000)
  await pia.vault.userWriteBinary(pictures()[0], new Uint8Array([...PDF, 7, 7]))
  await delay(3_000)
  await mac.sharing!.share(id, pia.accountId, 'write', false, true)
  await delay(10_000)
  check(await arrives(windows, 'Single.md', pia), 'EXPECTED SAFE: the note reaches Pia again', files(pia))
  const at = [mac, windows].map((of) => [of.vault.bytes('me.png')?.length, files(of).join(' | ')])
  check(at.every(([size, all]) => size === 5 && all === 'Single.md | me.png'), 'EXPECTED SAFE: what Pia changed in the copy reaches nobody', at)
  check(pictures().some((path) => pia.vault.bytes(path)?.length === 7), 'EXPECTED SAFE: and stays Pia\'s', pictures())
  check(pictures().some((path) => pia.vault.bytes(path)?.length === 5), 'EXPECTED SAFE: beside the picture shared', pictures())
})

// The other way round: the folder is Pia's, and the person given it again has two devices.
for (const away of [false, true]) {
  await round(`given again to someone with two devices${away ? ', one of them off meanwhile with something written in it' : ''}`, { 'Own.md': 'own\n' }, async ({ mac, windows, pia }) => {
    await pia.vault.userCreate('Plans/Hub.md', 'hub\n')
    await pia.vault.userCreate('Plans/Plan.md', 'the plan\n')
    await pia.vault.userCreateBinary('Plans/Report.pdf', PDF)
    await delay(2_500)
    await pia.folders!.share('Plans', mac.accountId, 'write', false)
    const has = (of: Device, folder: string): boolean => under(of, folder) === ['Hub.md', 'Plan.md', 'Report.pdf'].map((name) => `${folder}${name}`).join(' | ')
    check(await eventually(() => has(mac, 'Shared/Plans/') && has(windows, 'Shared/Plans/'), 20_000), 'both devices have the folder', [files(mac), files(windows)])
    await delay(1_500)
    if (away) {
      await windows.shutdown()
      windows.vault.offlineWrite('Shared/Plans/Plan.md', 'the plan\nwritten while off\n')
    }
    await pia.folders!.revoke(folderId(pia, 'Plans'), mac.accountId)
    await delay(5_000)
    await pia.folders!.share('Plans', mac.accountId, 'write', false)
    check(await eventually(() => has(mac, 'Shared/Plans 2/'), 15_000), 'EXPECTED SAFE: the one has the folder again', files(mac))
    if (away) check(await windows.boot(), 'the other is on again')
    check(await eventually(() => has(windows, 'Shared/Plans 2/'), 20_000), 'EXPECTED SAFE: and the other', files(windows))
    await delay(4_000)
    check([mac, windows].every((of) => has(of, 'Shared/Plans/')), 'EXPECTED SAFE: and the copies kept', [files(mac), files(windows)])
    if (away) {
      const written = files(mac).filter((path) => mac.vault.text(path)?.includes('written while off'))
      check(written.length === 1, 'EXPECTED SAFE: what was written meanwhile is in one of the two', [files(mac), written])
    }
    for (const of of [mac, windows]) check(await arrives(pia, 'Plans/Plan.md', of), `EXPECTED SAFE: what the owner writes reaches the ${of === mac ? 'one' : 'other'}`)
    check(files(mac).join() === files(windows).join(), 'EXPECTED SAFE: both have the same', [files(mac), files(windows)])
    check(mac.askedMoveIn.length + windows.askedMoveIn.length + pia.askedMoveIn.length === 0, 'EXPECTED SAFE: nobody is asked about anything')
    check(under(pia, 'Plans/') === 'Plans/Hub.md | Plans/Plan.md | Plans/Report.pdf', 'EXPECTED SAFE: nothing new came to the owner', files(pia))
  })
}

// Out and back so soon that one device still carries on the end of it while another has it again already.
for (const pause of [400, 1_200, 2_500]) {
  await round(`out of the folder and back after ${pause} ms, for someone with two devices`, { 'Own.md': 'own\n' }, async ({ mac, windows, pia }) => {
    await pia.vault.userCreate('Plans/Hub.md', 'hub\n')
    await pia.vault.userCreate('Plans/Plan.md', 'the plan\n')
    await delay(2_500)
    await pia.folders!.share('Plans', mac.accountId, 'write', false)
    check(await eventually(() => [mac, windows].every((of) => files(of).includes('Shared/Plans/Plan.md')), 20_000), 'both devices have the folder', [files(mac), files(windows)])
    await delay(1_500)
    await pia.vault.rename(pia.vault.file('Plans/Plan.md'), 'Plan.md')
    await delay(pause)
    await pia.vault.rename(pia.vault.file('Plan.md'), 'Plans/Plan.md')
    await delay(10_000)
    for (const of of [mac, windows]) check(await arrives(pia, 'Plans/Plan.md', of), `EXPECTED SAFE: what the owner writes reaches the ${of === mac ? 'one' : 'other'}`, files(of))
    check(files(mac).join() === files(windows).join() && files(mac).filter((path) => path.includes('Plan')).length <= 3, 'EXPECTED SAFE: both have the same, the note and at most one copy', [files(mac), files(windows)])
    check(mac.askedMoveIn.length + windows.askedMoveIn.length === 0, 'EXPECTED SAFE: they are asked about nothing')
    check(under(pia, 'Plans/') === 'Plans/Hub.md | Plans/Plan.md', 'EXPECTED SAFE: nothing new came to the owner', files(pia))
  })
}

await end()
