// What lies next to the findings of the twentieth audit, written with their fixes: files made at a name given up and moved with
// their folder before it was told (M4), a note no folder ever heard of, what one file put at a place asked about says of a whole
// shared folder and what most of it says (M1), and a note moved in the file manager to such a place (L2).
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit20/next-to-the-findings.mts [1-9]
import { answerFolder, answerNotes, arrives, asked, check, delay, end, eventually, files, holds, isHere, places, round, sharedAt, type Device, type Scene } from './scene.js'

const SECRET = 'what nobody else is to read'
const picture = (first: number, size = 900): Uint8Array => Uint8Array.from({ length: size }, (_, i) => (i === 0 ? first : (i * 7) % 251))
const says = (device: Device, text: string): boolean => files(device).some((path) => device.vault.text(path)?.includes(text))
const has = (device: Device, name: string, first: number): boolean => files(device).some((path) => path.endsWith(`/${name}`) && device.vault.bytes(path)?.[0] === first)
const file = (device: Device, path: string): never => device.vault.getAbstractFileByPath(path) as never

// --- M4 ------------------------------------------------------------------------------

const WITH_FILE = { 'Team/Hub.md': 'hub\n', 'Team/Report.pdf': picture(3), 'Mine.md': 'mine\n' }

await round('a file thrown away, a new one made, the folder renamed at once', WITH_FILE, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  await mac.vault.trash(file(mac, 'Team/Report.pdf'))
  await mac.vault.userCreateBinary('Team/Report.pdf', picture(9))
  // Taken in by then (`settleMs`), its folder not told yet.
  await delay(400)
  await mac.vault.renameFolder('Team', 'Team 2027')
  check(await eventually(() => has(pia, 'Report.pdf', 9), 10_000), 'EXPECTED SAFE: the new file reaches the other person', files(pia))
  check(await eventually(() => has(windows, 'Report.pdf', 9), 8_000), "and the owner's other device", files(windows))
  check(files(pia).filter((path) => path.includes('Report')).length === 1, 'EXPECTED SAFE: by its name, once', files(pia))
  check(mac.askedMoveIn.length === 0, 'EXPECTED SAFE: nobody is asked about a file they just made there', mac.askedMoveIn)
})

await round('a writer makes a note at a name given up, and puts it elsewhere at once', { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'the old plan\n', 'Mine.md': 'mine\n' }, async ({ mac, pia, share }) => {
  await share('Team', pia)
  await pia.vault.rename(file(pia, 'Shared/Team/Plan.md'), 'Shared/Team/Plan old.md')
  await pia.vault.userCreate('Shared/Team/Plan.md', 'the new plan\n')
  await delay(100)
  await pia.vault.rename(file(pia, 'Shared/Team/Plan.md'), 'Elsewhere.md')
  check(await eventually(() => says(mac, 'the new plan'), 8_000), 'EXPECTED SAFE: the owner has it, as any note a writer made there', holds(mac))
  check(await arrives(pia, 'Elsewhere.md', mac), 'EXPECTED SAFE: and it syncs')
})

await round('a note its folder never heard of', { 'Team/Hub.md': 'hub\n', 'Mine.md': 'mine\n' }, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  // The folder's document hears nothing of a note new in it, for whatever reason.
  const folderId = mac.index!.liveFolders()[0].folderId
  const opened = (mac.folders as unknown as { open: Map<string, { index: { add(...args: unknown[]): void } }> }).open.get(folderId)!
  opened.index.add = () => undefined
  await mac.vault.userCreate('Team/New.md', 'new here\n')
  await delay(400)
  await mac.shutdown()
  await windows.shutdown()
  check((await mac.boot()) && (await windows.boot()), "the owner's devices start again")
  check(await eventually(() => says(pia, 'new here'), 45_000), 'EXPECTED SAFE: it reaches the other person in the end', holds(pia))
  check(await arrives(mac, 'Team/New.md', pia), 'EXPECTED SAFE: and syncs')
  check(files(pia).filter((path) => path.includes('New')).length === 1 && files(mac).length === 3, 'EXPECTED SAFE: once', [files(mac), files(pia)])
})

// --- M1 ------------------------------------------------------------------------------

/** `Team` renamed with Obsidian closed on Windows, the window put off. */
async function putOff({ mac, windows, pia, share }: Scene): Promise<void> {
  await share('Team', pia)
  for (const device of [mac, windows]) device.moveInAnswer = null
  await windows.shutdown()
  await windows.vault.renameFolder('Team', 'Team 2025')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
}

const TEMPLATE = '# Agenda\n\n- \n'

await round('a private folder of the old name, its first note from the same template', { 'Team/Agenda.md': TEMPLATE, 'Templates/Agenda.md': TEMPLATE, 'Mine.md': 'mine\n' }, async (scene) => {
  const { windows, pia } = scene
  await putOff(scene)
  await windows.vault.userCreate('Team/Agenda.md', TEMPLATE)
  await delay(1_500)
  await windows.vault.userCreate('Team/Diary.md', `${SECRET}\n`)
  await windows.vault.userWrite('Team/Agenda.md', `${TEMPLATE}${SECRET}\n`)
  check(!(await eventually(() => says(pia, SECRET), 6_000)), 'EXPECTED SAFE: nothing private reaches Pia, with nothing answered', holds(pia))
  check(asked(windows).startsWith('the folder Team'), 'EXPECTED SAFE: the folder is asked about still', asked(windows))
  await answerFolder(windows, 'Team', isHere)
  await delay(3_000)
  check(!says(pia, SECRET), 'EXPECTED SAFE: nor once it is answered', holds(pia))
  check(places(windows) === 'Team 2025', 'EXPECTED SAFE: the shared one is where it is', places(windows))
  check(await arrives(windows, 'Team 2025/Agenda.md', pia), 'EXPECTED SAFE: and syncs')
})

await round('one note of three put back by hand, the rest where it went', { 'Team/A.md': 'a\n', 'Team/B.md': 'b\n', 'Team/C.md': 'c\n', 'Mine.md': 'mine\n' }, async (scene) => {
  const { windows, pia } = scene
  await putOff(scene)
  await windows.vault.userCreate('Team/A.md', 'a\n')
  await delay(1_500)
  await windows.vault.userCreate('Team/Diary.md', `${SECRET}\n`)
  check(!(await eventually(() => says(pia, SECRET), 5_000)), 'EXPECTED SAFE: one note is not the folder', holds(pia))
  check(asked(windows).startsWith('the folder Team'), 'EXPECTED SAFE: which is asked about still', asked(windows))
})

await round('the whole folder restored by hand', { 'Team/A.md': 'a\n', 'Team/B.md': 'b\n', 'Team/Sub/C.md': 'c\n', 'Team/Untitled.md': '', 'Team/P.png': picture(5), 'Mine.md': 'mine\n' }, async (scene) => {
  const { mac, windows, pia } = scene
  await scene.share('Team', pia)
  await windows.shutdown()
  for (const path of files(windows).filter((path) => path.startsWith('Team/'))) await windows.vault.trash(file(windows, path))
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
  for (const [path, text] of [['Untitled.md', ''], ['A.md', 'a\n'], ['B.md', 'b\n'], ['Sub/C.md', 'c\n']]) await windows.vault.userCreate(`Team/${path}`, text)
  await windows.vault.userCreateBinary('Team/P.png', picture(5))
  check(await eventually(() => asked(windows) === 'nothing', 8_000), 'EXPECTED: nothing is asked any more', asked(windows))
  await delay(2_000)
  for (const device of [mac, windows]) check(files(device).length === 6 && places(device) === 'Team', 'EXPECTED SAFE: everything is there once, and shared', files(device))
  for (const name of ['A.md', 'Untitled.md', 'Sub/C.md']) check(await arrives(windows, `Team/${name}`, pia), `EXPECTED SAFE: ${name} syncs`)
})

await round('an empty note shared on its own, and an empty private one put at its place', { 'Untitled.md': '', 'Later/C.md': 'c\n' }, async ({ mac, windows, pia }) => {
  const docId = mac.index!.docIdForPath('Untitled.md') as string
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  check(await eventually(() => files(pia).some((path) => path.includes('Untitled')) && windows.index!.isShared(docId), 15_000), 'the empty note is shared')
  await delay(1_000)
  await windows.shutdown()
  await windows.vault.rename(windows.vault.file('Untitled.md'), 'Later/Untitled.md')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  await windows.vault.userCreate('Untitled.md', '')
  await delay(1_500)
  await windows.vault.userWrite('Untitled.md', `${SECRET}\n`)
  check(!(await eventually(() => says(pia, SECRET), 5_000)), 'EXPECTED SAFE: nothing private reaches Pia, with nothing answered', holds(pia))
  await answerNotes(windows, () => ({ kind: 'moved', to: 'Later/Untitled.md', keep: 'here' }))
  check(await eventually(() => says(mac, SECRET), 8_000), 'EXPECTED SAFE: the private one syncs then', holds(mac))
  await delay(1_000)
  check(!says(pia, SECRET), 'EXPECTED SAFE: with nobody else', holds(pia))
})

// --- L2 ------------------------------------------------------------------------------

await round('another note moved to the shared one\'s place in the file manager', { 'Solo.md': 'solo, for Pia\nand more of it\n', 'Diary.md': `${SECRET}\n`, 'Later/C.md': 'c\n' }, async ({ mac, windows, pia }) => {
  const docId = mac.index!.docIdForPath('Solo.md') as string
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  check(await eventually(() => says(pia, 'solo, for Pia') && windows.index!.isShared(docId), 15_000), '"Solo.md" is shared on its own')
  await delay(1_000)
  await windows.shutdown()
  await windows.vault.rename(windows.vault.file('Solo.md'), 'Later/Solo.md')
  await windows.vault.rename(windows.vault.file('Diary.md'), 'Solo.md')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_500)
  console.log(`      the window asks: ${asked(windows)}`)
  check(asked(windows).includes('Diary.md -> Solo.md'), 'EXPECTED: the window names the place the other one went to', asked(windows))
  for (let once = 0; once < 3 && asked(windows) !== 'nothing'; once += 1) {
    await answerNotes(windows, (q) => ({ kind: 'moved', to: q.path === 'Solo.md' ? 'Later/Solo.md' : 'Solo.md', keep: 'here' }))
    await delay(1_000)
  }
  const want = `Later/C.md="c\\n" | Later/Solo.md="solo, for Pia\\nand more of it\\n" | Solo.md="${SECRET}\\n"`
  check(await eventually(() => holds(mac) === want && holds(windows) === want, 8_000), 'EXPECTED SAFE: both have everything where it was put', { want, mac: holds(mac), windows: holds(windows) })
  check(await arrives(windows, 'Solo.md', mac), 'EXPECTED SAFE: the private one syncs')
  check(!says(pia, SECRET) && !sharedAt(windows, 'Solo.md'), 'EXPECTED SAFE: with nobody else', holds(pia))
})

await end()
