// A file is deleted on one device and another one gets its name: the old report thrown away, the new one called as it was. On
// the other device the old one cannot go to the trash - on Windows a reader still has the PDF open, a cloud client or a virus
// scanner holds the note. The plugin forgets the deleted file before it asks for the trash (`forget`, then `trashFile`), so
// from then on nothing says whose the file at that place is, and it is taken for the other one's, changed here.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit19/delete-this-device-cannot-make.mts [1-6]
import { check, delay, duo, end, eventually, holds, type Device } from './scene.js'

const pdf = (seed: number): Uint8Array => Uint8Array.from({ length: 300 }, (_, at) => (at * seed) % 251)
const starts = (seed: number): string => pdf(seed).slice(0, 6).join(',')
const FILES = { 'Report.pdf': pdf(3), 'Report v2.pdf': pdf(7), 'C.md': 'c\n' }
const NOTES = { 'Plan.md': 'the old plan\nthrown away\n', 'Plan new.md': 'the new plan\n', 'C.md': 'c\n' }

/** Something holds the file: the trash refuses it until it lets go. */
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

async function keeps(device: Device, name: string, expected: string): Promise<void> {
  check(await eventually(() => holds(device) === expected, 6_000), `EXPECTED SAFE: ${name} has the one that was left, as it was`, { expected, got: holds(device) })
}

await duo('a PDF open in a reader, the new one given its name', FILES, async ({ mac, windows }) => {
  const release = held(windows, 'Report.pdf')
  await mac.vault.trash(mac.vault.getAbstractFileByPath('Report.pdf') as never)
  await mac.vault.rename(mac.vault.getAbstractFileByPath('Report v2.pdf') as never, 'Report.pdf')
  await delay(4_000)
  release()
  await keeps(mac, 'the Mac', `C.md="c\\n" | Report.pdf="${starts(7)}"`)
})

await duo('a PDF open in a reader, a new one saved under its name', { 'Report.pdf': pdf(3), 'C.md': 'c\n' }, async ({ mac, windows }) => {
  const release = held(windows, 'Report.pdf')
  await mac.vault.trash(mac.vault.getAbstractFileByPath('Report.pdf') as never)
  await delay(400)
  await mac.vault.userCreateBinary('Report.pdf', pdf(11))
  await delay(4_000)
  release()
  await keeps(mac, 'the Mac', `C.md="c\\n" | Report.pdf="${starts(11)}"`)
})

await duo('a note held for a moment, the new one given its name', NOTES, async ({ mac, windows }) => {
  const release = held(windows, 'Plan.md')
  await mac.vault.trash(mac.vault.file('Plan.md'))
  await mac.vault.rename(mac.vault.file('Plan new.md'), 'Plan.md')
  await delay(3_000)
  release()
  await windows.shutdown()
  check(await windows.boot(), 'Windows starts again')
  await delay(2_000)
  await keeps(mac, 'the Mac', 'C.md="c\\n" | Plan.md="the new plan\\n"')
})

await duo('the same, and someone writes in the new one meanwhile', NOTES, async ({ mac, windows }) => {
  const release = held(windows, 'Plan.md')
  await mac.vault.trash(mac.vault.file('Plan.md'))
  await mac.vault.rename(mac.vault.file('Plan new.md'), 'Plan.md')
  await delay(2_000)
  await mac.vault.userWrite('Plan.md', 'the new plan\nand more\n')
  await delay(2_000)
  release()
  await keeps(mac, 'the Mac', 'C.md="c\\n" | Plan.md="the new plan\\nand more\\n"')
})

await duo('a note held for a moment, a new one made there', NOTES, async ({ mac, windows }) => {
  const release = held(windows, 'Plan.md')
  await mac.vault.trash(mac.vault.file('Plan.md'))
  await delay(400)
  await mac.vault.userCreate('Plan.md', 'brand new\n')
  await delay(3_000)
  release()
  await windows.shutdown()
  check(await windows.boot(), 'Windows starts again')
  await delay(2_000)
  await keeps(mac, 'the Mac', 'C.md="c\\n" | Plan new.md="the new plan\\n" | Plan.md="brand new\\n"')
})

await duo('held, and nothing takes its name', NOTES, async ({ mac, windows }) => {
  const release = held(windows, 'Plan.md')
  await mac.vault.trash(mac.vault.file('Plan.md'))
  await delay(3_000)
  release()
  await windows.shutdown()
  check(await windows.boot(), 'Windows starts again')
  await delay(2_000)
  await keeps(mac, 'the Mac', 'C.md="c\\n" | Plan new.md="the new plan\\n"')
})

await end()
