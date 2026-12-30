// Audit 14: a name kept here outlives the rename that ended it, and points at another note later.
//
// `KeptNames` remembers, per note, the name it has here and the one the index gives it, and says where it lies as long as
// the index has it at that one (`placeOf`). Nothing forgets it when the note is renamed *here* (`DocStore.onRename`) or
// deleted: only a rename from elsewhere that went through does. Given the same name once more, the note counts as lying
// where it lay the first time - by then the place of another note, most easily one of Obsidian's "Untitled".
//
//   1 renamed here and, on the Mac, back: the note stops syncing here until the name is tried again (30 s, up to an hour)
//   2 the same, with a new note made here under the name it had: `makeWay` moves that note's file away for it, and the
//     new note's text goes into the old note, on every device
//   3 deleted, a new note made under its name here, and restored from the trash on the Mac
//   4 round 2 for a picture (`AttachmentStore`)
//
// 1, 2 and 4 need the rename on the Mac to come before this device would have tried the first name again. It tries as long
// as the name is kept, 30 seconds after the first failure, then twice as long each time, up to an hour: the longer the
// note had lain here under its old name, the longer that lasts. `WAIT=31` waits so many seconds between the rename here
// and the one on the Mac, past the first try. 3 needs no timing.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit14/kept-name-remembered.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit14-remembered-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit14-remembered-secret-of-32-characters' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const only = process.argv[2]
/** Seconds between the rename here and the one on the Mac. */
const WAIT = Number(process.env.WAIT ?? '0') * 1_000

/** A vault that refuses `?` in names, as Windows does. */
function refusing(device: Device): Device {
  const vault = device.vault as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
  for (const name of ['rename', 'create', 'createBinary', 'createFolder']) {
    const original = vault[name]
    vault[name] = async (...args: unknown[]) => {
      const path = String(name === 'rename' ? args[1] : args[0])
      if (path.includes('?')) throw new Error(`EINVAL: invalid argument, ${name} '${path}'`)
      return original.apply(vault, args)
    }
  }
  return device
}
const all = (device: Device): Record<string, string> => Object.fromEntries(device.vault.getMarkdownFiles().map((file) => [file.path, device.vault.text(file.path) ?? '']).sort())
const TEXT = 'the plan\nof three lines\nwritten by hand\n'

async function round(n: number, name: string, body: (mac: Device, windows: Device) => Promise<void>): Promise<void> {
  if (only && only !== String(n)) return
  console.log(`\n--- ${n} ${name}`)
  const mac = new Device(`olga${n}${run}`, true, { 'Untitled.md': TEXT, 'image.png': new Uint8Array(300).fill(1) } as never)
  const windows = refusing(new Device(`olga${n}${run}`, false))
  // Files are made around the gate here: one the harness's Android fault emptied would be held, which is not looked at.
  for (const device of [mac, windows]) device.vault.androidFaults(null)
  try {
    for (const device of [mac, windows]) check(await device.boot(), 'a device starts')
    check(await eventually(() => windows.vault.text('Untitled.md') === TEXT, 10_000), 'both have the note')
    await delay(1_000)
    // Made on the Mac as "Untitled", and named there: a name the Windows computer cannot give.
    await mac.vault.rename(mac.vault.file('Untitled.md'), 'What now?.md')
    await delay(1_500)
    check(windows.vault.text('Untitled.md') === TEXT, 'the Windows computer keeps the old name', all(windows))
    await body(mac, windows)
    console.log(`      Mac:     ${JSON.stringify(all(mac))}\n      Windows: ${JSON.stringify(all(windows))}`)
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of [mac, windows]) await device.shutdown().catch(() => undefined)
  }
}

await round(1, 'renamed here, and back on the Mac', async (mac, windows) => {
  await windows.vault.rename(windows.vault.file('Untitled.md'), 'What now.md')
  check(await eventually(() => mac.vault.text('What now.md') === TEXT, 5_000), 'renamed there, it is so on the Mac')
  await delay(WAIT)
  await mac.vault.rename(mac.vault.file('What now.md'), 'What now?.md')
  await delay(1_500)
  await windows.vault.userWrite('What now.md', `${TEXT}and more on Windows\n`)
  const out = await eventually(() => (mac.vault.text('What now?.md') ?? '').includes('more on Windows'), 8_000)
  check(out, 'EXPECTED SAFE: what is written on Windows still reaches the Mac', { mac: all(mac), windows: all(windows) })
  await mac.vault.userWrite('What now?.md', `${mac.vault.text('What now?.md')}and on the Mac\n`)
  check(await eventually(() => (windows.vault.text('What now.md') ?? '').includes('on the Mac'), 8_000), 'EXPECTED SAFE: and what is written on the Mac reaches Windows', { mac: all(mac), windows: all(windows) })
  await delay(20_000)
  console.log(`      40 s after the rename on the Mac: Mac ${JSON.stringify(all(mac))}, Windows ${JSON.stringify(all(windows))}`)
})

await round(2, 'the same, with a new note made here under the name it had', async (mac, windows) => {
  await windows.vault.rename(windows.vault.file('Untitled.md'), 'What now.md')
  check(await eventually(() => mac.vault.text('What now.md') === TEXT, 5_000), 'renamed there, it is so on the Mac')
  await windows.vault.create('Untitled.md', 'shopping\n')
  check(await eventually(() => mac.vault.text('Untitled.md') === 'shopping\n', 5_000), 'a new note on Windows reaches the Mac')
  await delay(500)
  await delay(WAIT)
  await mac.vault.rename(mac.vault.file('What now.md'), 'What now?.md')
  await delay(3_000)
  const shopping = Object.keys(all(windows)).find((path) => all(windows)[path].startsWith('shopping')) as string
  await windows.vault.userWrite(shopping, 'shopping\nmilk\n')
  await delay(5_000)
  check(mac.vault.text('What now?.md') === TEXT, 'EXPECTED SAFE: the note says what it said', { mac: all(mac), windows: all(windows) })
  check(Object.keys(all(windows)).length === 2 && Object.keys(all(mac)).length === 2, 'EXPECTED SAFE: two notes are two notes', { mac: Object.keys(all(mac)), windows: Object.keys(all(windows)) })
})

await round(3, 'deleted, its name taken here, and restored on the Mac', async (mac, windows) => {
  await windows.fileManager.trashFile(windows.vault.file('Untitled.md'))
  check(await eventually(() => mac.vault.text('What now?.md') === undefined, 5_000), 'deleted there, it is so on the Mac')
  await windows.vault.create('Untitled.md', 'shopping\n')
  check(await eventually(() => mac.vault.text('Untitled.md') === 'shopping\n', 5_000), 'a new note on Windows reaches the Mac')
  await delay(500)
  const [gone] = mac.store!.deletedNotes(0)
  await mac.store!.restoreDeleted(gone.docId)
  check(await eventually(() => mac.vault.text('What now?.md') === TEXT, 8_000), 'restored from the trash on the Mac', all(mac))
  await delay(2_000)
  const shopping = Object.keys(all(windows)).find((path) => all(windows)[path].startsWith('shopping')) as string
  await windows.vault.userWrite(shopping, 'shopping\nmilk\n')
  await delay(5_000)
  check(mac.vault.text('What now?.md') === TEXT, 'EXPECTED SAFE: the restored note says what it said', { mac: all(mac), windows: all(windows) })
  check(mac.vault.text('Untitled.md') === 'shopping\nmilk\n', 'EXPECTED SAFE: and the new one what was written into it', { mac: all(mac), windows: all(windows) })
})

await round(4, 'a picture renamed here, a new one under the name it had, and back on the Mac', async (mac, windows) => {
  const pictures = (device: Device): Record<string, number | undefined> => Object.fromEntries(device.vault.attachmentPaths().sort().map((path) => [path, device.vault.bytes(path)?.[0]]))
  await mac.vault.rename(mac.vault.file('image.png'), 'Pic?.png')
  await delay(1_500)
  check(windows.vault.bytes('image.png')?.[0] === 1, 'the Windows computer keeps the old name', pictures(windows))
  await windows.vault.rename(windows.vault.file('image.png'), 'Pic.png')
  check(await eventually(() => mac.vault.bytes('Pic.png')?.[0] === 1, 5_000), 'renamed there, it is so on the Mac')
  await windows.vault.createBinary('image.png', new Uint8Array(300).fill(2).buffer as never)
  check(await eventually(() => mac.vault.bytes('image.png')?.[0] === 2, 5_000), 'a new picture on Windows reaches the Mac')
  await delay(500)
  await delay(WAIT)
  await mac.vault.rename(mac.vault.file('Pic.png'), 'Pic?.png')
  await delay(3_000)
  await windows.vault.modifyBinary(windows.vault.file(windows.vault.attachmentPaths().find((path) => windows.vault.bytes(path)?.[0] === 2) as string), new Uint8Array(300).fill(3).buffer as never, { mtime: Date.now() })
  await delay(5_000)
  console.log(`      pictures - Mac: ${JSON.stringify(pictures(mac))}, Windows: ${JSON.stringify(pictures(windows))}`)
  check(mac.vault.bytes('Pic?.png')?.[0] === 1, 'EXPECTED SAFE: the picture shows what it showed', { mac: pictures(mac), windows: pictures(windows) })
})

await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
