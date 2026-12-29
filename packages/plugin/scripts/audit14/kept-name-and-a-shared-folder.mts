// Audit 14: two more meetings of a kept name and a shared folder. Neither is new in 1.1.14.
//
//   1 a note under a kept name is dragged into a shared folder on the Windows computer, and the answer is "Move it back":
//     it is to go to where the index had it (`askEarly`, `renamed`: `change.from`), `What now?.md`, which the computer
//     cannot give. The click does nothing and says nothing; the window comes a second time, and that answer moves it, to
//     the top of the vault.
//   2 the folder itself lies there under a kept name, `Team` for `Team?`: a note made in it there is not taken for one in
//     the folder (`placeOf` goes by the record's path), and nobody else in it gets it - nor is that said.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit14/kept-name-and-a-shared-folder.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit14-meet-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit14-meet-secret-of-at-least-32-characters' }),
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
const files = (device: Device): string[] => device.vault.getMarkdownFiles().map((file) => file.path).sort()

const mac = new Device(`olga${run}`, true, { 'Team/Hub.md': 'hub\n', 'What now.md': 'the plan\n' })
const windows = refusing(new Device(`olga${run}`, false))
const pia = new Device(`pia${run}`, true)
const devices = [mac, windows, pia]
// Files are made around the gate here: one the harness's Android fault emptied would be held, which is not looked at.
for (const device of devices) device.vault.androidFaults(null)

try {
  for (const device of devices) check(await device.boot(), 'a device starts')
  const code = await mac.contacts!.createCode()
  await pia.contacts!.redeem(code)
  await eventually(() => mac.contacts?.name(pia.accountId) !== undefined && pia.contacts?.name(mac.accountId) !== undefined)
  await delay(500)
  await mac.folders!.share('Team', pia.accountId, 'write', false)
  check(await eventually(() => files(pia).length === 1 && files(windows).length === 2, 20_000), 'the folder is on all three devices', { pia: files(pia), windows: files(windows) })
  await delay(1_500)

  await mac.vault.rename(mac.vault.file('What now.md'), 'What now?.md')
  await delay(2_000)
  check(files(windows).includes('What now.md'), 'the Windows computer keeps the old name', files(windows))
  windows.moveInAnswer = 'back'
  // Only the computer it was moved on answers.
  mac.moveInAnswer = null
  await windows.vault.rename(windows.vault.file('What now.md'), 'Team/What now.md')
  await delay(5_000)
  check(!files(windows).includes('Team/What now.md') && !files(pia).includes('Shared/Team/What now.md'), 'answered with "Move it back", it is out of the folder in the end', { windows: files(windows), mac: files(mac), pia: files(pia) })
  check(windows.askedMoveIn.length === 1, 'EXPECTED SAFE: and by the first answer', { windows: files(windows), mac: files(mac), pia: files(pia), asked: windows.askedMoveIn })
  windows.moveInAnswer = 'share'

  await mac.vault.renameFolder('Team', 'Team?')
  await delay(4_000)
  check(files(windows).includes('Team/Hub.md'), 'the folder keeps its old name on the Windows computer', files(windows))
  await windows.vault.create('Team/New.md', 'from Olga\n')
  await delay(3_000)
  // Where the folder lies there is told by its notes, not known: nothing goes to others on that alone. It is said, and
  // the folder given a name both devices can is the shared one again, the note asked about as one moved in.
  check(files(pia).includes('Shared/Team/New.md') || windows.folderNews.some((news) => news.kind === 'other-name'), 'EXPECTED SAFE: a note made in the folder there reaches Pia, or the person hears that it does not', {
    windows: files(windows),
    mac: files(mac),
    pia: files(pia),
    news: windows.folderNews.map((news) => news.kind)
  })
  await windows.vault.renameFolder('Team', 'Crew')
  await delay(5_000)
  check(files(pia).includes('Shared/Team/New.md') && files(mac).join() === 'Crew/Hub.md,Crew/New.md,What now.md', 'EXPECTED SAFE: the folder renamed there as it says, the note is in it for everyone', {
    windows: files(windows),
    mac: files(mac),
    pia: files(pia),
    asked: windows.askedMoveIn
  })
} catch (error) {
  check(false, 'the script ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
