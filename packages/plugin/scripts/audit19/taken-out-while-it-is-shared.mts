// Sharing a folder takes its notes in one after the other, each with several requests: minutes for a large one. What goes in is
// listed once, at the beginning. A note thrown away or taken out of the folder meanwhile goes in all the same. Nothing of it
// reaches anyone - but the sharing breaks off with an error, and with a note thrown away it does so every time from then on.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit19/taken-out-while-it-is-shared.mts [1-5]
import { check, delay, end, eventually, files, holds, round, type Device, type Scene } from './scene.js'

const PIC = new Uint8Array([137, 80, 78, 71, 9])
const NOTES: Record<string, string | Uint8Array> = Object.fromEntries(Array.from({ length: 14 }, (_, at) => [`Team/n${at + 10}.md`, `note ${at}\n`]))
NOTES['Team/Salaries.md'] = 'the salaries\n'
NOTES['Mine.md'] = 'mine\n'

const reached = (device: Device, text: string): boolean => files(device).some((path) => device.vault.text(path)?.includes(text))

/** The folder shared, and something done while its notes go in. */
async function meanwhile({ mac, pia }: Scene, act: () => Promise<void>): Promise<void> {
  let done = 0
  const sharing = mac.folders!.share('Team', pia.accountId, 'write', false, (now) => {
    done = now
  })
  check(await eventually(() => done >= 2, 10_000), 'the sharing is under way')
  console.log(`      ${done} went in so far`)
  const first = sharing.then(() => 'done', (error: Error) => error.message)
  await act()
  console.log(`      the sharing: ${await first}`)
  if ((await first) !== 'done') {
    // The person tries again, a while later, and once more after a restart.
    for (const restart of [false, true]) {
      if (restart) {
        await mac.shutdown()
        check(await mac.boot(), 'the Mac starts again')
      }
      await delay(5_000)
      const again = await mac.folders!.share('Team', pia.accountId, 'write', false).then(() => 'done', (error: Error) => error.message)
      console.log(`      again${restart ? ', after a restart' : ''}: ${again}`)
      if (again === 'done') break
    }
  }
  check(await eventually(() => files(pia).length >= 14, 20_000), 'EXPECTED SAFE: the folder is shared, at the latest when tried again', files(pia))
  await delay(4_000)
}

await round('for comparison: taken out before', NOTES, async (scene) => {
  const { mac, pia } = scene
  await mac.vault.rename(mac.vault.file('Team/Salaries.md'), 'Salaries.md')
  await delay(2_500)
  await meanwhile(scene, async () => undefined)
  check(!reached(pia, 'the salaries'), 'EXPECTED SAFE: Pia does not have the salaries')
})

await round('taken out while the others go in', NOTES, async (scene) => {
  const { mac, windows, pia } = scene
  await meanwhile(scene, () => mac.vault.rename(mac.vault.file('Team/Salaries.md'), 'Salaries.md'))
  const entry = mac.index!.live().find(({ entry: { path } }) => path === 'Salaries.md')?.entry
  console.log(`      by the vault's index "Salaries.md" is ${entry?.folder ? "the shared folder's" : "no folder's"}; asked: ${mac.askedMoveIn.join(', ') || 'nothing'}`)
  check(!reached(pia, 'the salaries'), 'EXPECTED SAFE: Pia does not have the salaries', holds(pia).slice(-120))
  await mac.vault.userWrite('Salaries.md', 'the salaries\nand a raise\n')
  check(!(await eventually(() => reached(pia, 'and a raise'), 5_000)), 'EXPECTED SAFE: nor what is written into it afterwards')
  check(files(windows).includes('Salaries.md'), 'Windows has it at its new place', files(windows).filter((path) => path.includes('Salaries')))
})

await round('taken out on the other device', NOTES, async (scene) => {
  const { windows, pia } = scene
  await meanwhile(scene, () => windows.vault.rename(windows.vault.file('Team/Salaries.md'), 'Salaries.md'))
  check(!reached(pia, 'the salaries'), 'EXPECTED SAFE: Pia does not have the salaries', holds(pia).slice(-120))
})

await round('thrown away while the others go in', NOTES, async (scene) => {
  const { mac, pia } = scene
  await meanwhile(scene, () => mac.vault.trash(mac.vault.file('Team/Salaries.md')))
  check(!files(pia).some((path) => path.includes('Salaries')), 'EXPECTED SAFE: Pia has nothing of it', files(pia).filter((path) => path.includes('Salaries')))
  check(!reached(pia, 'the salaries'), 'EXPECTED SAFE: nor its text')
})

await round('a picture taken out while the notes go in', { ...NOTES, 'Team/me.png': PIC }, async (scene) => {
  const { mac, pia } = scene
  await meanwhile(scene, () => mac.vault.rename(mac.vault.file('Team/me.png'), 'me.png'))
  check(!files(pia).some((path) => path.includes('me.png')), 'EXPECTED SAFE: Pia does not have the picture', files(pia).filter((path) => path.includes('png')))
})

await end()
