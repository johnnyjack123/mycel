// Audit 16: the place a device remembers for a shared folder can be a private folder by now.
//
// `StateStore.folderPlace` (1.1.16) is where a shared folder last lay on this device. It is used while the folder's record
// names a place that is no folder here, and let go of once it is no folder any more itself. But a folder emptied from another
// device stays behind here, empty - nothing removes it -, and a shared folder that holds nothing at that moment, renamed on
// the other device, never comes to be here under its new name. What the owner puts into a new private folder of the old name
// then lands in the one left behind, and that is still remembered as the shared folder's place.
//
//  1. for comparison: the same, but the folder left behind on the Windows computer was removed;
//  2. "Project", shared with Pia, is emptied on the Mac and renamed "Project with Pia", and a private "Project" is begun there.
//     On the Windows computer the private folder is marked as shared, and renamed there it is the shared one;
//  3. the same with a name Windows cannot give: "Team" became "Team?", its first notes went, new ones came that Windows cannot
//     have, and a private "Team" was begun.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit16/old-place-now-private.mts [1-3]
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit16-place-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit16-place-secret-of-32-characters--' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)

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
const files = (device: Device): string[] => [...device.vault.getMarkdownFiles().map((file) => file.path), ...device.vault.attachmentPaths()].sort()
const place = (device: Device): string =>
  device
    .index!.liveFolders()
    .map(({ folder }) => folder.path)
    .join(', ')
const marked = (device: Device): string => device.folders!.marks().map(({ path }) => path).join(', ')

const only = process.argv[2]
let count = 0

async function round(name: string, folder: string, renamed: string, options: { removed?: boolean; fresh?: boolean }): Promise<void> {
  count += 1
  if (only && only !== String(count)) return
  console.log(`\n--- ${count}: ${name}`)
  const mac = new Device(`olga${count}${run}`, true, { [`${folder}/Hub.md`]: 'hub\n' } as never)
  const windows = refusing(new Device(`olga${count}${run}`, false))
  const pia = new Device(`pia${count}${run}`, true)
  const devices = [mac, windows, pia]
  for (const device of devices) device.vault.androidFaults(null)
  try {
    for (const device of devices) check(await device.boot(), 'a device starts')
    await pia.contacts!.redeem(await mac.contacts!.createCode())
    await eventually(() => mac.contacts?.name(pia.accountId) !== undefined && pia.contacts?.name(mac.accountId) !== undefined)
    await delay(500)
    await mac.folders!.share(folder, pia.accountId, 'write', false)
    check(await eventually(() => files(pia).length === 1 && files(windows).length === 1, 20_000), 'the shared folder is on all three', files(pia))
    await delay(1_500)

    // Emptied and renamed, the one before the other.
    if (options.fresh) await mac.vault.renameFolder(folder, renamed)
    await delay(1_500)
    await mac.vault.trash(mac.vault.file(`${options.fresh ? renamed : folder}/Hub.md`))
    check(await eventually(() => files(windows).length === 0), 'its note deleted on the Mac is gone on the Windows computer', files(windows))
    await delay(1_000)
    if (!options.fresh) await mac.vault.renameFolder(folder, renamed)
    else await mac.vault.userCreate(`${renamed}/Next.md`, 'next\n')
    if (options.removed && windows.vault.hasFolder(folder)) await windows.vault.trashFolder(folder)
    await delay(2_000)
    // A new folder of the old name, the owner's alone.
    await mac.vault.userCreate(`${folder}/Diary.md`, 'a private note\n')
    check(await eventually(() => windows.vault.text(`${folder}/Diary.md`) === 'a private note\n'), 'a private folder of the old name, made on the Mac, is on the Windows computer', files(windows))
    await delay(1_500)
    console.log(`      the shared folder's record: ${place(windows)}; marked as shared on the Mac: ${marked(mac)}, on the Windows computer: ${marked(windows)}`)
    check(marked(windows) !== folder, `EXPECTED SAFE: the private "${folder}" is not marked as shared on the Windows computer`)

    mac.moveInAnswer = null
    windows.moveInAnswer = null
    await windows.vault.renameFolder(folder, 'Journal')
    await delay(3_000)
    check(place(mac) === renamed, 'EXPECTED SAFE: the private folder renamed there does not move the shared one', place(mac))
    await windows.vault.userCreate('Journal/Secret.md', 'nobody else should read this\n')
    await delay(3_000)
    check(!files(pia).some((path) => path.endsWith('/Secret.md')), `EXPECTED SAFE: a note made in it afterwards does not reach Pia (asked first: ${windows.askedMoveIn.includes('Journal/Secret.md')})`, files(pia))
    console.log(`      Windows ${files(windows).join(' | ')}\n      Mac ${files(mac).join(' | ')}\n      Pia ${files(pia).join(' | ')}\n      asked about as moved in: ${[...windows.askedMoveIn, ...mac.askedMoveIn].join(', ') || 'nothing'}`)
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of devices) await device.shutdown().catch(() => undefined)
  }
}

await round('"Project" emptied and renamed on the Mac, the folder left behind removed on the Windows computer, for comparison', 'Project', 'Project with Pia', { removed: true })
await round('"Project" emptied and renamed on the Mac, a private "Project" begun', 'Project', 'Project with Pia', {})
await round('"Team" renamed "Team?" on the Mac, its first note deleted, a private "Team" begun', 'Team', 'Team?', { fresh: true })

await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
