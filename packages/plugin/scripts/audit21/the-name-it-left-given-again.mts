// A note renamed in Obsidian to a place that is asked about waits there (1.1.21), over a restart too (`waitsAt`, 1.1.22). Its old
// name is free then: a new note made by it, and Obsidian started again with nothing answered. By this device's state the new one
// lies where the waiting one last was - it must not become that one, least of all for the people that one is shared with.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/the-name-it-left-given-again.mts [1-3]
import { answerNotes, asked, check, delay, end, eventually, files, holds, picture, round, says, starts, type Device } from './scene.js'

type MoveAnswer = import('../../src/sync/Moves.js').MoveAnswer

const NOTES = { 'Plan.md': 'the plan\nof this year\n', 'Diary.md': 'a day\nin my life\n', 'Hub.md': 'hub\n', 'Plan.png': picture(3), 'Diary.png': picture(5) }
const SECRET = 'nobody is to read this'

async function renamed(windows: Device, mac: Device, kind: 'md' | 'png'): Promise<void> {
  await windows.shutdown()
  await windows.vault.createFolder('Old')
  await windows.vault.rename(windows.vault.getAbstractFileByPath(`Plan.${kind}`) as never, `Old/Plan.${kind}`)
  check(await windows.boot(), 'Windows starts again')
  await delay(1_200)
  console.log(`      the window asks: ${asked(windows)}`)
  await windows.vault.rename(windows.vault.getAbstractFileByPath(`Diary.${kind}`) as never, `Plan.${kind}`)
  await delay(1_200)
  if (kind === 'md') await windows.vault.userCreate('Diary.md', `${SECRET}\n`)
  else await windows.vault.userCreateBinary('Diary.png', picture(11))
  await delay(2_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await windows.shutdown()
  check(await windows.boot(), 'and once more, nothing answered')
  await delay(2_500)
  console.log(`      the window asks: ${asked(windows)}\n      Mac: ${holds(mac)}`)
}

/** Each answered with the place its person put it; a question that does not offer that one is left alone. */
async function answerAll(windows: Device, kind: 'md' | 'png'): Promise<void> {
  const place: Record<string, string> = { [`Plan.${kind}`]: `Old/Plan.${kind}`, [`Diary.${kind}`]: `Plan.${kind}` }
  for (let once = 0; once < 5 && asked(windows) !== 'nothing'; once += 1) {
    await answerNotes(windows, (q): MoveAnswer | null => (q.candidates.some(({ path }) => path === place[q.path]) ? { kind: 'moved', to: place[q.path] as string, keep: 'here' } : null))
    await delay(1_500)
  }
  check(asked(windows) === 'nothing', 'EXPECTED: every question offers the place it was put, and has an answer', asked(windows))
}

for (const who of ['shared', 'private'] as const) {
  await round(`a ${who} note`, NOTES, async ({ mac, windows, pia }) => {
    const diary = mac.index!.docIdForPath('Diary.md') as string
    if (who === 'shared') {
      await mac.sharing!.share(diary, pia.accountId, 'write', false)
      check(await eventually(() => says(pia, 'in my life'), 15_000), 'Pia has the diary', holds(pia))
      await delay(1_500)
    }
    await renamed(windows, mac, 'md')
    check(!says(pia, SECRET), 'EXPECTED SAFE: the new one does not reach whom the old one is shared with', holds(pia))
    const text = await mac.store!.using(diary, async (handle) => handle.text())
    check(!text.includes(SECRET), 'EXPECTED: nor goes into the old one', text)
    await answerAll(windows, 'md')
    check(await eventually(() => holds(mac) === holds(windows), 8_000), 'EXPECTED: both have the same', [holds(mac), holds(windows)])
    for (const text of ['of this year', 'in my life', SECRET]) check([mac, windows].every((of) => says(of, text)), `EXPECTED SAFE: "${text}" is on both`, [holds(mac), holds(windows)])
    check(!says(pia, SECRET), 'EXPECTED SAFE: and never with Pia', holds(pia))
    check(files(mac).filter((path) => path.endsWith('.md')).length === 4, 'EXPECTED: each once', files(mac))
  })
}

await round('a picture', NOTES, async ({ mac, windows }) => {
  const [plan, diary] = ['Plan.png', 'Diary.png'].map((path) => mac.attachments!.liveFiles().find(({ entry }) => entry.path === path)?.fileId)
  await renamed(windows, mac, 'png')
  await answerAll(windows, 'png')
  check(await eventually(() => holds(mac) === holds(windows), 8_000), 'EXPECTED: both have the same', [holds(mac), holds(windows)])
  const at = (id: string | undefined): string | undefined => (id === undefined ? undefined : mac.attachments!.entryOf(id)?.path)
  check(at(plan) === 'Old/Plan.png' && at(diary) === 'Plan.png', 'EXPECTED: each is the picture it was, with its versions', [at(plan), at(diary)])
  for (const seed of [3, 5, 11]) check([mac, windows].every((of) => holds(of).includes(starts(seed))), `EXPECTED SAFE: picture ${seed} is on both`, [holds(mac), holds(windows)])
})

await end()
