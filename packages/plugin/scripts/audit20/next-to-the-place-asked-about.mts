// What lies next to F2 and F3 of the report, for what is guarded: a note shared on its own, or in a folder that is asked about.
// Another device makes or renames a private note to its place, another note of the vault waits there and Obsidian is started
// again, or what was asked about is deleted meanwhile.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit20/next-to-the-place-asked-about.mts [1-5]
import { answerFolder, answerNotes, arrives, asked, check, delay, end, eventually, files, holds, isHere, round, type Device, type Scene } from './scene.js'

const SOLO = { 'Solo.md': 'solo, for Pia\nand more of it\n', 'Diary.md': 'a day nobody is to read\n', 'Later/C.md': 'c\n' }
const anywhere = (device: Device, text: string): boolean => files(device).some((path) => device.vault.text(path)?.includes(text))
const safe = (pia: Device, when: string): void => check(!anywhere(pia, 'nobody is to read'), `EXPECTED SAFE: nothing private reaches Pia ${when}`, holds(pia))

/** `Solo.md` shared on its own, and moved to `Later/` with Obsidian closed on Windows. */
async function moved({ mac, windows, pia }: Scene, meanwhile: () => Promise<void> = async () => undefined): Promise<void> {
  const docId = mac.index!.docIdForPath('Solo.md') as string
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  check(await eventually(() => anywhere(pia, 'solo, for Pia') && windows.index!.isShared(docId), 15_000), '"Solo.md" is shared on its own')
  await delay(1_000)
  await windows.shutdown()
  await windows.vault.rename(windows.vault.file('Solo.md'), 'Later/Solo.md')
  await meanwhile()
  check(await windows.boot(), 'Windows starts again')
  await delay(1_500)
  console.log(`      the window asks: ${asked(windows)}`)
}

/** Everything answered with this device's places: what lies in `Later/` is the shared one, the rest is what it was. */
async function answer(windows: Device, own?: string): Promise<void> {
  for (let once = 0; once < 3 && asked(windows) !== 'nothing'; once += 1) {
    await answerNotes(windows, (q) => {
      const paths = q.candidates.map(({ path }) => path)
      const to = paths.find((path) => path.startsWith('Later/')) ?? (own !== undefined && paths.includes(own) ? own : undefined)
      return to === undefined ? null : { kind: 'moved', to, keep: 'here' }
    })
    await delay(1_000)
  }
  console.log(`      the window asks then: ${asked(windows)}`)
}

async function after({ mac, windows, pia }: Scene, want: string): Promise<void> {
  check(await eventually(() => holds(mac) === want && holds(windows) === want, 8_000), 'EXPECTED SAFE: both have everything where it was put', { want, mac: holds(mac), windows: holds(windows) })
  safe(pia, 'after the answer')
  check(anywhere(pia, 'solo, for Pia'), 'EXPECTED SAFE: Pia has hers', holds(pia))
  check(await arrives(windows, 'Later/Solo.md', pia), 'EXPECTED SAFE: which goes on syncing', holds(pia))
  check(await arrives(windows, 'Solo.md', mac), 'EXPECTED SAFE: and so does the private one', { mac: holds(mac), windows: holds(windows) })
  safe(pia, 'when it is written in')
}

const LEFT = 'Later/C.md="c\\n" | Later/Solo.md="solo, for Pia\\nand more of it\\n"'

await round('renamed on the Mac too, a private one made at its name there', SOLO, async (scene) => {
  const { mac, windows, pia } = scene
  await moved(scene, async () => {
    await mac.vault.rename(mac.vault.file('Solo.md'), 'Solo for Pia.md')
    await mac.vault.userCreate('Solo.md', 'new, nobody is to read this\n')
    await delay(1_500)
  })
  await delay(2_000)
  safe(pia, 'with nothing answered')
  check(windows.vault.text('Solo.md') === 'new, nobody is to read this\n', 'EXPECTED SAFE: Windows has the new one', holds(windows))
  await answer(windows)
  await after(scene, `Diary.md="a day nobody is to read\\n" | ${LEFT} | Solo.md="new, nobody is to read this\\n"`)
})

await round('renamed on the Mac too, a private one given its name there', SOLO, async (scene) => {
  const { mac, windows, pia } = scene
  await moved(scene, async () => {
    await mac.vault.rename(mac.vault.file('Solo.md'), 'Solo for Pia.md')
    await mac.vault.rename(mac.vault.file('Diary.md'), 'Solo.md')
    await delay(1_500)
  })
  await delay(2_000)
  safe(pia, 'with nothing answered')
  await answer(windows)
  await after(scene, `${LEFT} | Solo.md="a day nobody is to read\\n"`)
})

await round('a private one put there here, and Obsidian started again', SOLO, async (scene) => {
  const { windows, pia } = scene
  await moved(scene)
  await windows.vault.rename(windows.vault.file('Diary.md'), 'Solo.md')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await windows.shutdown()
  check(await windows.boot(), 'and starts once more')
  await delay(2_500)
  console.log(`      the window asks: ${asked(windows)}`)
  safe(pia, 'with nothing answered')
  await windows.vault.userWrite('Solo.md', 'a day nobody is to read\nand another\n')
  await delay(1_500)
  safe(pia, 'written in meanwhile')
  await answer(windows, 'Solo.md')
  await after(scene, `${LEFT} | Solo.md="a day nobody is to read\\nand another\\n"`)
})

await round('the same, the shared one deleted on the Mac before the answer', SOLO, async (scene) => {
  const { mac, windows, pia } = scene
  await moved(scene)
  await windows.vault.rename(windows.vault.file('Diary.md'), 'Solo.md')
  await delay(1_000)
  await mac.vault.trash(mac.vault.file('Solo.md'))
  await delay(3_000)
  console.log(`      the window asks: ${asked(windows)}`)
  check(windows.vault.text('Solo.md') === 'a day nobody is to read\n', 'EXPECTED SAFE: the private one still lies there', holds(windows))
  check(await arrives(windows, 'Solo.md', mac), 'EXPECTED SAFE: and syncs', { mac: holds(mac), windows: holds(windows), asked: asked(windows) })
  safe(pia, 'at all')
})

await round('in a folder asked about: a private one put there, started again', { 'Team/README.md': 'what Team talks about\n', 'Team/Hub.md': 'hub\n', 'Diary.md': 'a day nobody is to read\n' }, async ({ mac, windows, pia, share }) => {
  await share('Team', pia)
  for (const device of [mac, windows]) device.moveInAnswer = null
  await windows.shutdown()
  await windows.vault.renameFolder('Team', 'Team 2025')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  await windows.vault.ensureParents('Team/README.md')
  await windows.vault.rename(windows.vault.file('Diary.md'), 'Team/README.md')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await windows.shutdown()
  check(await windows.boot(), 'and starts once more')
  await delay(2_500)
  console.log(`      the window asks: ${asked(windows)}`)
  safe(pia, 'with nothing answered')
  await answerFolder(windows, 'Team', isHere)
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await answerNotes(windows, (q) => {
    const to = q.candidates.find(({ path }) => path === 'Team/README.md')?.path
    return to === undefined ? null : { kind: 'moved', to, keep: 'here' }
  })
  const want = 'Team 2025/Hub.md="hub\\n" | Team 2025/README.md="what Team talks about\\n" | Team/README.md="a day nobody is to read\\n"'
  check(await eventually(() => holds(mac) === want && holds(windows) === want, 8_000), 'EXPECTED SAFE: both have everything where it was put', { want, mac: holds(mac), windows: holds(windows) })
  safe(pia, 'after the answer')
  check(await arrives(windows, 'Team/README.md', mac), 'EXPECTED SAFE: the private one syncs')
  safe(pia, 'when it is written in')
})

await end()
