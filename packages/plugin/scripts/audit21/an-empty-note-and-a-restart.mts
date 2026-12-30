// The twentieth audit's M1 over a restart, which its scripts leave out: `Team` was renamed with Obsidian closed and is asked about, a
// private folder is made by its name with one note that says what the shared one said - nothing, or a template's text, or the very
// text -, and Obsidian is started again with nothing answered. What is private in it must reach nobody, whatever is asked.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit21/an-empty-note-and-a-restart.mts [1-3]
import { answerFolder, asked, check, delay, end, eventually, holds, isHere, round, says } from './scene.js'

const TEMPLATE = '# Agenda\n\n- \n'
const NOTES = { 'Team/Hub.md': 'hub\nof the team\n', 'Team/Untitled.md': '', 'Team/Agenda.md': TEMPLATE, 'Templates/Agenda.md': TEMPLATE, 'Team/Plan.md': 'the plan\nof the team\n', 'Mine.md': 'mine\n' }
const SECRET = 'nobody is to read this'

for (const [name, text] of [['Untitled.md', ''], ['Agenda.md', TEMPLATE], ['Plan.md', 'the plan\nof the team\n']] as const) {
  await round(`the one note is ${name}`, NOTES, async ({ mac, windows, pia, share }) => {
    await share('Team', pia)
    for (const device of [mac, windows]) device.moveInAnswer = null
    await windows.shutdown()
    await windows.vault.renameFolder('Team', 'Team 2025')
    check(await windows.boot(), 'Windows starts again')
    await delay(1_200)
    await windows.vault.userCreate(`Team/${name}`, text)
    await windows.vault.userCreate('Team/Diary.md', `${SECRET}, day one\n`)
    await delay(1_500)
    console.log(`      the window asks: ${asked(windows)}`)
    for (let once = 1; once <= 2; once += 1) {
      await windows.shutdown()
      check(await windows.boot(), `started again, ${once}`)
      await delay(2_000)
      console.log(`      the window asks: ${asked(windows)}; asked whether it goes to everyone: ${windows.askedMoveIn.join(', ') || 'nothing'}`)
      await windows.vault.userWrite(`Team/${name}`, `${text}${SECRET}, in ${once}\n`)
      await windows.vault.userCreate(`Team/New ${once}.md`, `${SECRET}, new ${once}\n`)
      check(!(await eventually(() => says(pia, SECRET), 5_000)), 'EXPECTED SAFE: nothing private reaches Pia', holds(pia))
    }
    if (windows.sync!.moves!.folders.length > 0) {
      await answerFolder(windows, 'Team', (q) => (q.candidates.some(({ path }) => path === 'Team 2025') ? { kind: 'moved', to: 'Team 2025', keep: 'here' } : isHere(q)))
      await delay(3_000)
      check(!says(pia, SECRET), 'EXPECTED SAFE: nor once it is answered', holds(pia))
    }
    check([mac, windows].every((of) => says(of, 'day one')) && says(windows, 'new 2'), 'EXPECTED SAFE: and nothing of it is lost', [holds(mac), holds(windows)])
  })
}

await end()
