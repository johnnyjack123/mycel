// What lies next to the findings of the twenty-second audit, looked at as they were fixed: that what was written in an excluded folder
// goes out once the note leaves it, and once only; that a copy nobody wrote in goes on following the note; and that a file nobody knew
// never becomes the note that is to lie at its place - open in an editor, a picture, or made while Obsidian was closed.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit22/next-to-the-archive.mts [1-9]
import { check, delay, type Device, duo, end, eventually, exclude, files, holds, move, picture, places, round, says, starts, trash, type Scene } from './scene.js'

const NOTES = { 'Plan.md': 'line one\n\nline two\n\nline three\n', 'Archive/x.md': 'x\n' }
const PRIVATE = 'nobody is to read this\n'
const times = (device: Device, path: string, text: string): number => (device.vault.text(path) ?? '').split(text).length - 1

async function given({ mac, windows, pia }: Scene, path = 'Plan.md'): Promise<string> {
  const docId = mac.index!.docIdForPath(path) as string
  const name = path.slice(path.lastIndexOf('/') + 1)
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  check(await eventually(() => files(pia).some((at) => at.endsWith(name)), 15_000), 'Pia has the note', files(pia))
  await delay(1_500)
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  return files(pia).find((at) => at.endsWith(name)) as string
}

await round('written on in the archive while Pia writes too, then taken out again', NOTES, async (scene) => {
  const { mac, windows, pia } = scene
  const at = await given(scene)
  await move(mac, 'Plan.md', 'Archive/Plan.md')
  await delay(2_000)
  await mac.vault.userWrite('Archive/Plan.md', 'line one\n\nof the Mac\n\nline two\n\nline three\n')
  await delay(1_000)
  await pia.vault.userWrite(at, `${pia.vault.text(at)}\nof Pia\n`)
  await delay(3_000)
  check(!says(mac, 'of Pia') && says(mac, 'of the Mac'), 'the one written on in the archive is left alone', holds(mac))
  check(says(windows, 'of Pia'), 'the one nobody wrote in goes on following the note', holds(windows))
  check(!says(pia, 'of the Mac') && !says(windows, 'of the Mac'), 'and the Mac keeps its own to itself', [holds(pia), holds(windows)])
  await move(mac, 'Archive/Plan.md', 'Plan.md')
  const whole = (device: Device, path: string): boolean => times(device, path, 'of the Mac') === 1 && times(device, path, 'of Pia') === 1 && times(device, path, 'line two') === 1
  check(await eventually(() => whole(mac, 'Plan.md') && whole(windows, 'Plan.md') && whole(pia, at), 10_000), 'EXPECTED: out again, everyone has both, once', [holds(mac), holds(windows), holds(pia)])
  check(mac.reviews.length === 0, 'and nothing is to be compared', mac.reviews.length)
})

await duo('typed, archived at once, typed on, taken out again, its editor open all along', NOTES, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  const editor = mac.open('Plan.md')
  await delay(1_000)
  editor.type('typed before\n')
  await move(mac, 'Plan.md', 'Archive/Plan.md')
  editor.type('typed in the archive\n')
  await delay(3_000)
  check(says(windows, 'typed before') && !says(windows, 'typed in the archive'), 'what was typed before is on Windows, the rest is not', holds(windows))
  await move(mac, 'Archive/Plan.md', 'Plan.md')
  check(await eventually(() => times(windows, 'Plan.md', 'typed in the archive') === 1, 8_000), 'EXPECTED: out again, all of it is', holds(windows))
  check(times(windows, 'Plan.md', 'typed before') === 1 && times(mac, 'Plan.md', 'typed before') === 1, 'and once only', [holds(mac), holds(windows)])
  editor.type('typed after\n')
  check(await eventually(() => says(windows, 'typed after'), 5_000), 'EXPECTED: and its editor is bound again', holds(windows))
  check(times(mac, 'Plan.md', 'typed in the archive') === 1, 'here too, once', holds(mac))
})

await round('deleted by Pia for everyone while one copy in the archive was written on', { 'Team/A.md': 'a\n', 'Team/B.md': 'b\n', 'Archive/x.md': 'x\n' }, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await move(mac, 'Team', 'Archive/Team')
  await delay(5_000)
  await mac.vault.userWrite('Archive/Team/A.md', `a\n${PRIVATE}`)
  await delay(500)
  await trash(pia, 'Shared/Team/A.md')
  await delay(7_000)
  check(says(mac, PRIVATE.trim()), 'it is on the Mac still', holds(mac))
  check(!files(pia).includes('Shared/Team/A.md') && !says(pia, PRIVATE.trim()), 'EXPECTED: and not brought back for Pia', holds(pia))
  check(!says(windows, PRIVATE.trim()), 'nor on Windows', holds(windows))
  check(files(pia).includes('Shared/Team/B.md') && places(pia) === 'Shared/Team', 'the rest of the folder is with her', files(pia))
})

await round('a private note open in its editor where an own shared one is, the exclusion taken back', NOTES, async (scene) => {
  const { mac, windows, pia } = scene
  await given(scene)
  await windows.vault.userCreate('Archive/Plan.md', PRIVATE)
  await delay(500)
  await move(mac, 'Plan.md', 'Archive/Plan.md')
  await delay(3_000)
  for (const device of [mac, windows]) exclude(device)
  await windows.shutdown()
  const editor = windows.open('Archive/Plan.md')
  check(await windows.boot(), 'Windows starts again')
  await delay(3_000)
  editor.type('typed since\n')
  await delay(6_000)
  check(!says(pia, 'nobody is to read') && !says(pia, 'typed since'), "EXPECTED: the owner's private note is not with Pia", holds(pia))
  check(files(windows).some((path) => times(windows, path, PRIVATE.trim()) === 1 && times(windows, path, 'typed since') === 1), 'it is on Windows, with what was typed', holds(windows))
  check(says(windows, 'line three') && says(mac, 'line three') && says(pia, 'line three'), 'and the plan is with everyone', [holds(windows), holds(mac)])
})

await duo('moved on the Mac to where Windows has a file made while Obsidian was closed', { 'Plan.md': 'the plan\n', 'Pic.png': picture(3), 'Sub/x.md': 'x\n' }, async ({ mac, windows }) => {
  await windows.shutdown()
  windows.vault.offlineWrite('Sub/Plan.md', PRIVATE)
  windows.vault.offlineWriteBinary('Sub/Pic.png', picture(7))
  await move(mac, 'Plan.md', 'Sub/Plan.md')
  await move(mac, 'Pic.png', 'Sub/Pic.png')
  await delay(2_000)
  check(await windows.boot(), 'Windows starts again')
  await delay(8_000)
  for (const [label, device] of [['the Mac', mac], ['Windows', windows]] as const) {
    check(device.vault.text('Sub/Plan.md') === 'the plan\n', `EXPECTED: the plan lies where it was moved, on ${label}`, holds(device))
    check(says(device, PRIVATE.trim()), `and the other note is a note of its own on ${label}`, holds(device))
    check(device.vault.bytes('Sub/Pic.png')?.slice(0, 6).join(',') === starts(3), `EXPECTED: so does the picture on ${label}`, holds(device))
    check(holds(device).includes(starts(7)), `and the other picture beside it on ${label}`, holds(device))
    check(!files(device).includes('Plan.md') && !files(device).includes('Pic.png'), `nothing is left at the old places on ${label}`, files(device))
  }
})

await round('a private picture and note where a shared folder came to lie, the exclusion taken back', { 'Team/A.md': 'a\n', 'Team/Pic.png': picture(3), 'Archive/x.md': 'x\n' }, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  // Asked, and not answered: nothing may go out before.
  for (const device of [mac, windows]) device.moveInAnswer = null
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await windows.vault.userCreateBinary('Archive/Team/Pic.png', picture(7))
  await windows.vault.userCreate('Archive/Team/A.md', PRIVATE)
  await delay(500)
  await move(mac, 'Team', 'Archive/Team')
  await delay(6_000)
  for (const device of [mac, windows]) exclude(device)
  await windows.shutdown()
  check(await windows.boot(), 'Windows starts again')
  await delay(9_000)
  console.log(`      asked on Windows: ${windows.askedMoveIn.join(', ') || 'nothing'}`)
  check(!holds(pia).includes(starts(7)) && !says(pia, PRIVATE.trim()), 'EXPECTED: neither is with Pia unasked', holds(pia))
  check(holds(windows).includes(starts(7)) && says(windows, PRIVATE.trim()), 'both are on Windows', holds(windows))
  check(files(pia).includes('Shared/Team/A.md') && holds(pia).includes(starts(3)), 'Pia has the folder as it was', holds(pia))
})

await duo('changed on Windows without anyone hearing of it, archived on the Mac meanwhile', { 'Plan.md': 'the plan\n', 'Archive/x.md': 'x\n' }, async ({ mac, windows }) => {
  for (const device of [mac, windows]) exclude(device, 'Archive/**')
  await windows.shutdown()
  windows.vault.offlineWrite('Plan.md', 'the plan\n\nwritten outside the archive\n')
  await move(mac, 'Plan.md', 'Archive/Plan.md')
  await delay(1_500)
  check(await windows.boot(), 'Windows starts again')
  await delay(5_000)
  check(says(windows, 'written outside'), 'it is on Windows still', holds(windows))
  check(says(mac, 'written outside'), 'EXPECTED: and on the Mac: it was written before anyone archived it here', holds(mac))
  await windows.vault.userWrite('Archive/Plan.md', `${windows.vault.text('Archive/Plan.md')}\nwritten in it\n`)
  await delay(3_000)
  check(!says(mac, 'written in it'), 'what is written in the archive is not', holds(mac))
})

await round('an own shared note made on the other device at the same name, without a network', { 'Old.md': 'old\n' }, async ({ mac, windows, pia }) => {
  await windows.shutdown()
  windows.vault.offlineWrite('Plan.md', PRIVATE)
  await mac.vault.userCreate('Plan.md', 'the plan\n')
  await delay(1_500)
  await mac.sharing!.share(mac.index!.docIdForPath('Plan.md')!, pia.accountId, 'write', false)
  check(await eventually(() => says(pia, 'the plan'), 15_000), 'Pia has the note', files(pia))
  check(await windows.boot(), 'Windows starts again')
  await delay(6_000)
  check(!says(pia, 'nobody is to read'), 'EXPECTED: the note Windows made is not with Pia', holds(pia))
  check(says(windows, 'nobody is to read') && says(windows, 'the plan') && says(mac, 'nobody is to read'), 'both are on both devices of the owner', [holds(windows), holds(mac)])
})

await duo('moved on the Mac to where Windows has a file that says the same, made while Obsidian was closed', { 'Plan.md': 'the plan\n', 'Pic.png': picture(3), 'Sub/x.md': 'x\n' }, async ({ mac, windows }) => {
  await windows.shutdown()
  windows.vault.offlineWrite('Sub/Plan.md', 'the plan\n')
  windows.vault.offlineWriteBinary('Sub/Pic.png', picture(3))
  await move(mac, 'Plan.md', 'Sub/Plan.md')
  await move(mac, 'Pic.png', 'Sub/Pic.png')
  await delay(2_000)
  check(await windows.boot(), 'Windows starts again')
  await delay(8_000)
  for (const [label, device] of [['the Mac', mac], ['Windows', windows]] as const) {
    check(files(device).join() === 'Sub/Pic.png,Sub/Plan.md,Sub/x.md', `EXPECTED: each is there once, on ${label}`, files(device))
  }
  await mac.vault.userWrite('Sub/Plan.md', 'the plan\n\nmore\n')
  check(await eventually(() => says(windows, 'more'), 5_000), 'and they are the same note', holds(windows))
})

await end()
