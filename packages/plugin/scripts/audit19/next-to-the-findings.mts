// What lies next to M1, M2 and M3, gone through while they were fixed: another note of the vault put where the one asked about was,
// the private file taken away and brought back, a note shared on its own, and what a person does by hand with a file whose
// delete this device cannot make yet.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit19/next-to-the-findings.mts [1-10]
import { answerFolder, answerNotes, arrives, asked, check, delay, duo, end, eventually, files, holds, isHere, round, type Device, type Scene } from './scene.js'

const TEAM = 'What Team talks about\n'
const SECRET = 'nobody is to read this'
const NOTES = { 'Team/README.md': TEAM, 'Team/Hub.md': 'hub\n', 'Drafts/README.md': 'private\n', 'Drafts/Ideas.md': 'private ideas\n', 'Diary.md': `${SECRET}\n` }

const anywhere = (device: Device, text: string): boolean => files(device).some((path) => device.vault.text(path)?.includes(text.trim()))

async function putOff({ mac, windows, pia, share }: Scene): Promise<void> {
  await share('Team', pia)
  for (const device of [mac, windows]) device.moveInAnswer = null
  await windows.shutdown()
  await windows.vault.renameFolder('Team', 'Team 2025')
  await windows.vault.renameFolder('Drafts', 'Team')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
}

/** The folder answered, then the notes that are left; both of the owner's devices have the same then, and Pia nothing private. */
async function answered({ mac, windows, pia }: Scene, expected: Record<string, string>): Promise<void> {
  await delay(3_000)
  check(!anywhere(pia, SECRET), 'EXPECTED SAFE: nothing private reaches Pia, with nothing answered', holds(pia))
  await answerFolder(windows, 'Team', isHere)
  await delay(500)
  await answerNotes(windows, (question) => {
    const to = question.candidates.find(({ path }) => path.startsWith('Team/'))?.path
    return to ? { kind: 'moved', to, keep: 'here' } : null
  })
  const want = Object.entries(expected).map(([path, text]) => `${path}=${JSON.stringify(text)}`).sort().join(' | ')
  await eventually(() => holds(mac) === want && holds(windows) === want, 8_000)
  await delay(2_500)
  check(holds(windows) === want, 'EXPECTED SAFE: Windows has everything where it was put', { expected: want, got: holds(windows) })
  check(holds(mac) === want, 'EXPECTED SAFE: and so has the Mac', { expected: want, got: holds(mac) })
  check(!anywhere(pia, SECRET) && !anywhere(pia, 'private'), 'EXPECTED SAFE: nothing private reaches Pia', holds(pia))
  check(anywhere(pia, TEAM), "EXPECTED SAFE: Pia still has Team's README", holds(pia))
  check(await arrives(windows, 'Team 2025/README.md', pia), 'EXPECTED SAFE: which goes on syncing')
}
const LEFT = { 'Team 2025/README.md': TEAM, 'Team 2025/Hub.md': 'hub\n', 'Team/Ideas.md': 'private ideas\n' }

await round('a note of the vault put where the shared README was', NOTES, async (scene) => {
  await putOff(scene)
  const { vault } = scene.windows
  await vault.rename(vault.file('Team/README.md'), 'Team/README old.md')
  await delay(500)
  await vault.rename(vault.file('Diary.md'), 'Team/README.md')
  await vault.userWrite('Team/README.md', `${SECRET}\nand more\n`)
  await answered(scene, { ...LEFT, 'Team/README old.md': 'private\n', 'Team/README.md': `${SECRET}\nand more\n` })
})

await round('the same, taken away again before the answer', NOTES, async (scene) => {
  await putOff(scene)
  const { vault } = scene.windows
  await vault.rename(vault.file('Team/README.md'), 'Team/README old.md')
  await delay(500)
  await vault.rename(vault.file('Diary.md'), 'Team/README.md')
  await delay(500)
  await vault.rename(vault.file('Team/README.md'), 'Diary.md')
  await answered(scene, { ...LEFT, 'Team/README old.md': 'private\n', 'Diary.md': `${SECRET}\n` })
})

await round('the private README taken away and brought back', NOTES, async (scene) => {
  await putOff(scene)
  const { vault } = scene.windows
  await vault.rename(vault.file('Team/README.md'), 'README mine.md')
  await delay(500)
  await vault.userWrite('README mine.md', `private\n${SECRET}\n`)
  await vault.rename(vault.file('README mine.md'), 'Team/README.md')
  await answered(scene, { ...LEFT, 'Team/README.md': `private\n${SECRET}\n`, 'Diary.md': `${SECRET}\n` })
})

await round('a restart with nothing answered, the private README written in', NOTES, async (scene) => {
  await putOff(scene)
  await scene.windows.vault.userWrite('Team/README.md', `private\n${SECRET}\n`)
  await delay(1_000)
  await scene.windows.shutdown()
  check(await scene.windows.boot(), 'Windows starts once more')
  await delay(1_000)
  console.log(`      the window asks: ${asked(scene.windows)}`)
  await answered(scene, { ...LEFT, 'Team/README.md': `private\n${SECRET}\n`, 'Diary.md': `${SECRET}\n` })
})

const SOLO = { 'Solo.md': 'solo, for Pia\n', 'Private/Solo.md': 'a day\n', 'Later/C.md': 'c\n' }

/** `Solo.md` shared on its own; what is done with Obsidian closed on Windows. */
async function alone({ mac, windows, pia }: Scene, act: () => Promise<void>): Promise<void> {
  const docId = mac.index!.docIdForPath('Solo.md') as string
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  check(await eventually(() => anywhere(pia, 'solo, for Pia') && windows.index!.isShared(docId), 15_000), '"Solo.md" is shared on its own')
  await delay(1_000)
  await windows.shutdown()
  await act()
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
}

await round('a note shared on its own renamed, a private one given its name', SOLO, async (scene) => {
  const { mac, windows, pia } = scene
  await alone(scene, async () => {
    await windows.vault.rename(windows.vault.file('Solo.md'), 'Later/Solo.md')
    await windows.vault.rename(windows.vault.file('Private/Solo.md'), 'Solo.md')
  })
  await windows.vault.userWrite('Solo.md', `a day\n${SECRET}\n`)
  await delay(4_000)
  check(!anywhere(pia, SECRET) && !anywhere(pia, 'a day'), 'EXPECTED SAFE: nothing private reaches Pia, with nothing answered', holds(pia))
  // The private one first is refused where the shared one still has the place, and asked again.
  for (let once = 0; once < 2; once += 1) await answerNotes(windows, (question) => ({ kind: 'moved', to: question.path === 'Solo.md' ? 'Later/Solo.md' : 'Solo.md', keep: 'here' }))
  const want = `Later/C.md="c\\n" | Later/Solo.md="solo, for Pia\\n" | Solo.md="a day\\n${SECRET}\\n"`
  check(await eventually(() => holds(mac) === want && holds(windows) === want, 8_000), 'EXPECTED SAFE: each is where it was put', { mac: holds(mac), windows: holds(windows) })
  check(!anywhere(pia, 'a day'), 'EXPECTED SAFE: and Pia has nothing of the diary', holds(pia))
  check(await arrives(windows, 'Later/Solo.md', pia), 'EXPECTED SAFE: the shared one goes on syncing')
})

await round('a note shared on its own moved, and a new one made by its name', SOLO, async (scene) => {
  const { mac, windows, pia } = scene
  await alone(scene, () => windows.vault.rename(windows.vault.file('Solo.md'), 'Later/Solo.md'))
  await windows.vault.userCreate('Solo.md', `${SECRET}\n`)
  await delay(4_000)
  check(!anywhere(pia, SECRET), 'EXPECTED SAFE: nothing private reaches Pia, with nothing answered', holds(pia))
  await answerNotes(windows, () => ({ kind: 'moved', to: 'Later/Solo.md', keep: 'here' }))
  const want = `Later/C.md="c\\n" | Later/Solo.md="solo, for Pia\\n" | Private/Solo.md="a day\\n" | Solo.md="${SECRET}\\n"`
  check(await eventually(() => holds(mac) === want && holds(windows) === want, 8_000), 'EXPECTED SAFE: both notes are there', { mac: holds(mac), windows: holds(windows) })
  check(!anywhere(pia, SECRET), 'EXPECTED SAFE: and Pia has only hers', holds(pia))
})

await duo('a note nobody else has, made anew at its place while it is asked about', { 'Plan.md': 'the plan\nof this year\n', 'Later/C.md': 'c\n' }, async ({ mac, windows }) => {
  await windows.shutdown()
  await windows.vault.rename(windows.vault.file('Plan.md'), 'Later/Plan.md')
  check(await windows.boot(), 'Windows starts again')
  await delay(1_000)
  await windows.vault.userCreate('Plan.md', 'the plan\nof this year\nand the next\n')
  await delay(3_000)
  console.log(`      the window asks: ${asked(windows)}`)
  check(mac.vault.text('Plan.md') === 'the plan\nof this year\nand the next\n', 'EXPECTED SAFE: it is that note again, with what was written', holds(mac))
  check(holds(mac) === holds(windows), 'EXPECTED SAFE: both devices have the same', { mac: holds(mac), windows: holds(windows) })
})

/** Something holds the file: the trash refuses it. */
function held(device: Device, path: string): () => void {
  let holding = true
  const manager = device.fileManager as unknown as { trashFile(file: { path: string }): Promise<void> }
  const trash = manager.trashFile.bind(manager)
  manager.trashFile = async (file) => {
    if (holding && file.path === path) throw new Error(`EBUSY: resource busy or locked, rename '${path}'`)
    return trash(file)
  }
  return () => {
    holding = false
  }
}

const HELD = { 'Plan.md': 'the old plan\n', 'Plan new.md': 'the new plan\n', 'C.md': 'c\n' }
for (const [what, act, expected] of [
  ['deleted by hand', (device: Device) => device.vault.trash(device.vault.file('Plan.md')), 'C.md="c\\n" | Plan.md="the new plan\\n"'],
  ['renamed by hand', (device: Device) => device.vault.rename(device.vault.file('Plan.md'), 'Plan kept.md'), 'C.md="c\\n" | Plan kept.md="the old plan\\n" | Plan.md="the new plan\\n"'],
  ['changed by hand', (device: Device) => device.vault.userWrite('Plan.md', 'the old plan\nchanged\n'), null]
] as const) {
  await duo(`a file whose delete this device cannot make, ${what}`, HELD, async ({ mac, windows }) => {
    const release = held(windows, 'Plan.md')
    await mac.vault.trash(mac.vault.file('Plan.md'))
    await mac.vault.rename(mac.vault.file('Plan new.md'), 'Plan.md')
    await delay(3_000)
    release()
    await act(windows)
    await eventually(() => holds(mac) === holds(windows) && (expected === null ? anywhere(mac, 'changed') : holds(mac) === expected), 8_000)
    await delay(1_500)
    if (expected !== null) for (const [name, device] of [['the Mac', mac], ['Windows', windows]] as const) check(holds(device) === expected, `EXPECTED SAFE: ${name} has what is left of it`, holds(device))
    else {
      // Changed here, it wins over the delete there - beside the one that has its name by now, never in it.
      check(holds(mac) === holds(windows), 'EXPECTED SAFE: both devices have the same', { mac: holds(mac), windows: holds(windows) })
      const texts = files(mac).map((path) => mac.vault.text(path))
      check(texts.includes('the old plan\nchanged\n') && texts.includes('the new plan\n') && texts.length === 3, 'EXPECTED SAFE: the changed one and the new one, each whole', holds(mac))
    }
  })
}

await end()
