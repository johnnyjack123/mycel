// As `pulled-to-a-place-asked-about.mts`, with an older note called as the one asked about was: the plugin renames its file there,
// Obsidian reports that rename as it does one of the person's, and `Moves.renamed` takes it for one made here.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit20/renamed-to-a-place-asked-about.mts [1-6]
import { answerNotes, arrives, asked, check, delay, duo, end, holds, type Device } from './scene.js'

const picture = (seed: number): Uint8Array => Uint8Array.from({ length: 300 }, (_, at) => (at * seed) % 251)
const starts = (seed: number): string => picture(seed).slice(0, 6).join(',')
const NOTES = { 'Plan.md': 'the plan of 2026\nline two\n', 'Draft.md': 'the plan of 2027\n', 'Old/x.md': 'x\n' }

async function right(mac: Device, windows: Device, old: string, fresh: string, ext: string): Promise<void> {
  const has = (device: Device, path: string): string | undefined => device.vault.text(path) ?? device.vault.bytes(path)?.slice(0, 6).join(',')
  const olds = [`Plan 2026.${ext}`, `Old/Plan.${ext}`]
  check(olds.some((path) => has(mac, path) === old), 'EXPECTED SAFE: the Mac has the older one as it was', holds(mac))
  check(olds.some((path) => has(windows, path) === old), 'EXPECTED SAFE: Windows has the older one as it was', holds(windows))
  for (const [label, device] of [['the Mac', mac], ['Windows', windows]] as const) check(has(device, `Plan.${ext}`) === fresh, `EXPECTED SAFE: ${label} has the other one under its new name`, holds(device))
}

const moveHere = (device: Device): Promise<void> => answerNotes(device, (q) => {
  const to = q.candidates.find(({ path }) => path.startsWith('Old/'))?.path
  return to === undefined ? null : { kind: 'moved', to, keep: 'here' }
})

for (const when of ['before Windows starts', 'while the window waits'] as const) {
  await duo(`notes, ${when}`, NOTES, async ({ mac, windows }) => {
    await windows.shutdown()
    await windows.vault.rename(windows.vault.file('Plan.md'), 'Old/Plan.md')
    if (when === 'while the window waits') {
      check(await windows.boot(), 'Windows starts again')
      await delay(800)
    }
    await mac.vault.rename(mac.vault.file('Plan.md'), 'Plan 2026.md')
    await mac.vault.rename(mac.vault.file('Draft.md'), 'Plan.md')
    await delay(1_500)
    if (when !== 'while the window waits') check(await windows.boot(), 'Windows starts again')
    await delay(3_000)
    console.log(`      the window asks: ${asked(windows)}`)
    await right(mac, windows, NOTES['Plan.md'], NOTES['Draft.md'], 'md')
    await moveHere(windows)
    await delay(2_500)
    console.log(`      the window asks: ${asked(windows)}`)
    await right(mac, windows, NOTES['Plan.md'], NOTES['Draft.md'], 'md')
    check(await arrives(windows, 'Plan.md', mac), 'EXPECTED SAFE: what is written into it on Windows arrives')
    check(await arrives(mac, 'Plan.md', windows), 'EXPECTED SAFE: and the other way')
  })

  await duo(`pictures, ${when}`, { 'Plan.png': picture(3), 'Draft.png': picture(7), 'Old/x.md': 'x\n' }, async ({ mac, windows }) => {
    await windows.shutdown()
    await windows.vault.rename(windows.vault.getAbstractFileByPath('Plan.png') as never, 'Old/Plan.png')
    if (when === 'while the window waits') {
      check(await windows.boot(), 'Windows starts again')
      await delay(800)
    }
    await mac.vault.rename(mac.vault.getAbstractFileByPath('Plan.png') as never, 'Plan 2026.png')
    await mac.vault.rename(mac.vault.getAbstractFileByPath('Draft.png') as never, 'Plan.png')
    await delay(1_500)
    if (when !== 'while the window waits') check(await windows.boot(), 'Windows starts again')
    await delay(3_000)
    console.log(`      the window asks: ${asked(windows)}`)
    await right(mac, windows, starts(3), starts(7), 'png')
    await moveHere(windows)
    await delay(2_500)
    console.log(`      the window asks: ${asked(windows)}`)
    await right(mac, windows, starts(3), starts(7), 'png')
  })
}

await end()
