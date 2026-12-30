// A note is deleted on one device and another one gets its place. The other device hears of both at once, and carries the delete
// and the rename out a moment later: until then the file at that place is the deleted note's, and the index says it is the
// other's. 1.1.20 asks whose the file is where a file is synced (`DocStore.isAnothers`). These rounds ask everywhere else.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit19/the-place-of-a-deleted-one.mts [1-6]
import { check, delay, duo, end, eventually, holds, offline, slowed, type Device } from './scene.js'

const NOTES = { 'Plan.md': 'the old plan\nthrown away\n', 'Plan new.md': 'the new plan\n', 'C.md': 'c\n' }

async function same(devices: Record<string, Device>, expected: Record<string, string>): Promise<void> {
  const want = Object.keys(expected).sort().map((path) => `${path}=${JSON.stringify(expected[path])}`).join(' | ')
  for (const [name, device] of Object.entries(devices)) {
    check(await eventually(() => holds(device) === want, 10_000), `EXPECTED SAFE: ${name} has what was left`, { expected: want, got: holds(device) })
  }
}

/** The old plan thrown away on the Mac and the new one given its name. */
async function replaced(mac: Device, windows: Device): Promise<string> {
  const id = windows.index!.docIdForPath('Plan new.md') as string
  await mac.vault.trash(mac.vault.file('Plan.md'))
  await mac.vault.rename(mac.vault.file('Plan new.md'), 'Plan.md')
  return id
}

await duo('opened in the moment before the delete is carried out', NOTES, async ({ mac, windows }) => {
  const id = await replaced(mac, windows)
  // The person opens "Plan" as the news arrives.
  check(await eventually(() => windows.index!.docIdForPath('Plan.md') === id, 5_000), 'the news arrived')
  if (windows.vault.text('Plan.md') !== NOTES['Plan.md']) console.log('      (carried out already: nothing to see)')
  const view = windows.open('Plan.md')
  await delay(2_000)
  console.log(`      the editor says ${JSON.stringify(view.text())}`)
  await same({ Windows: windows, 'the Mac': mac }, { 'C.md': 'c\n', 'Plan.md': 'the new plan\n' })
})

await duo('opened while the news waits for a note the server is slow to send', NOTES, async ({ mac, windows }) => {
  await mac.vault.userCreate('A new one.md', 'new\n')
  // Whatever takes a moment: the pass before this one waits for the server.
  const quick = slowed(windows.store, 'pull', 3_000)
  check(await eventually(() => windows.index!.docIdForPath('A new one.md') !== undefined, 5_000), 'a new note is heard of')
  await delay(300)
  const id = await replaced(mac, windows)
  check(await eventually(() => windows.index!.docIdForPath('Plan.md') === id, 5_000), 'the news arrived')
  const view = windows.open('Plan.md')
  await delay(1_000)
  console.log(`      the editor says ${JSON.stringify(view.text())}`)
  quick()
  await delay(3_000)
  await same({ Windows: windows, 'the Mac': mac }, { 'A new one.md': 'new\n', 'C.md': 'c\n', 'Plan.md': 'the new plan\n' })
})

await duo('the editor showed the deleted note already', NOTES, async ({ mac, windows }) => {
  const view = windows.open('Plan.md')
  await delay(800)
  await replaced(mac, windows)
  await delay(2_000)
  console.log(`      the editor says ${JSON.stringify(view.text())}`)
  await same({ Windows: windows, 'the Mac': mac }, { 'C.md': 'c\n', 'Plan.md': 'the new plan\n' })
})

const more = Object.fromEntries(Array.from({ length: 30 }, (_, at) => [`More/n${at + 10}.md`, `note ${at}\n`]))
const others = (device: Device): string => holds(device).split(' | ').filter((one) => !one.startsWith('More/')).join(' | ')

/** What the Mac did with no network: the old plan thrown away, the new one given its name and written in. */
async function offlineReplaced(mac: Device, windows: Device): Promise<void> {
  const online = offline(mac)
  await replaced(mac, windows)
  await mac.vault.userWrite('Plan.md', `${mac.vault.text('Plan.md')}and more\n`)
  await delay(800)
  online()
}

async function sameIn(device: Device, name: string, expected: string): Promise<void> {
  check(await eventually(() => others(device) === expected, 10_000), `EXPECTED SAFE: ${name} has what was left`, { expected, got: others(device) })
}

await duo('the new one changed too, made with no network, in a vault of 33 notes', { ...more, ...NOTES }, async ({ mac, windows }) => {
  // Twenty are held open, as on every device: whichever was not looked at for a while is not among them.
  for (const name of ['Plan.md', 'Plan new.md']) {
    const docId = windows.index!.docIdForPath(name) as string
    if (windows.store!.isLoaded(docId)) for (const path of Object.keys(more)) await windows.store!.syncFile(windows.vault.file(path))
    check(await eventually(() => !windows.store!.isLoaded(docId), 5_000), `Windows let go of ${name}`)
  }
  await offlineReplaced(mac, windows)
  const expected = 'C.md="c\\n" | Plan.md="the new plan\\nand more\\n"'
  await sameIn(mac, 'the Mac', expected)
  await sameIn(windows, 'Windows', expected)
  console.log(`      the cloud on Windows says: ${windows.store!.noteState(windows.vault.file('Plan.md'))}`)
  await windows.shutdown()
  check(await windows.boot(), 'Windows starts again')
  await delay(2_000)
  console.log(`      after a restart: ${others(windows)}`)
})

const COPY = { 'Plan.md': 'the plan\n', 'Plan copy.md': 'the plan\n', 'C.md': 'c\n' }
for (const held of [false, true]) {
  await duo(`the new one was a copy of the old one, and is written in${held ? ', while the news waits for a note the server is slow to send' : ', for comparison'}`, COPY, async ({ mac, windows }) => {
    if (held) {
      await mac.vault.userCreate('More/A new one.md', 'new\n')
      const quick = slowed(windows.store, 'pull', 3_000)
      check(await eventually(() => windows.index!.docIdForPath('More/A new one.md') !== undefined, 5_000), 'a new note is heard of')
      await delay(300)
      quick()
    }
    const online = offline(mac)
    await mac.vault.trash(mac.vault.file('Plan.md'))
    await mac.vault.rename(mac.vault.file('Plan copy.md'), 'Plan.md')
    await mac.vault.userWrite('Plan.md', 'the plan\nand more\n')
    await delay(800)
    online()
    await delay(5_000)
    const expected = 'C.md="c\\n" | Plan.md="the plan\\nand more\\n"'
    await sameIn(windows, 'Windows', expected)
    await sameIn(mac, 'the Mac', expected)
  })
}

await end()
