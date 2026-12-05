// Audit 10, finding: audit 9 L1's fix keeps a note moved into a folder that waits in `Folders.waiting` - told once,
// not asked again until the folder moved on. But `checkStrays` runs once per shared folder and walks every live note of
// the vault, and for every note not waiting on *that* folder it clears the mark (`this.waiting.delete(docId)`, before
// it looks whether the note lies in that folder at all). With a second shared folder in the vault - any folder this
// account may write in - each pass of the second folder clears the mark of the note waiting on the first, and the next
// pass of the first asks the server again and tells the person again: L1's "the same question again and again", as a
// notice at every change of the vault instead of a window.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit10/waiting-note-told-again-two-folders.mts
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { docRoom, folderRoom } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit10-waiting-two-folders-'))
const live = join(root, 'live')
let port = 0
async function serve() {
  const started = await startServer(
    loadConfig({ HOST: '127.0.0.1', PORT: String(port), MYCEL_DATA_DIR: live, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit10-waiting-two-folders-secret-32ch' }),
    { logger: false, paceMs: 0, maxFailures: 1_000 }
  )
  port = started.port
  useServer(`ws://127.0.0.1:${port}`)
  return started
}
let server = await serve()

const run = Date.now().toString(36)
const devices: Device[] = []
try {
  const owner = new Device(`own${run}`, true, {
    'Team/Agenda.md': 'agenda\n',
    'Team/Plan.md': 'plan for the team\n',
    'Other/Notes.md': 'other notes\n',
    'Diary.md': 'diary\n'
  })
  const member = new Device(`mem${run}`, true, { 'Own.md': 'own\n' })
  devices.push(owner, member)
  check((await owner.boot()) && (await member.boot()), 'the owner and a contact start')
  const code = await (member.contacts as NonNullable<typeof member.contacts>).createCode()
  await owner.contacts?.redeem(code)
  check(await eventually(() => member.contacts?.isContact(owner.accountId) === true && owner.contacts?.isContact(member.accountId) === true, 15_000), 'they are contacts')
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null, 15_000), 'the notes are on the server')
  await owner.folders?.share('Team', member.accountId, 'read', false)
  await owner.folders?.share('Other', member.accountId, 'read', false)
  check(
    await eventually(() => member.vault.text('Shared/Team/Plan.md') === 'plan for the team\n' && member.vault.text('Shared/Other/Notes.md') === 'other notes\n', 15_000),
    'two folders, Team and Other, are shared with the contact'
  )
  const folderId = owner.index?.liveFolders().find(({ folder }) => folder.path === 'Team')?.folderId as string
  const diaryId = owner.index?.docIdForPath('Diary.md') as string
  const fld = folderRoom(folderId)
  await delay(1_000)

  // Audit 8 M1's setting, as audit 9's L1 script: a backup, the contact revoked from Team, the server restored.
  await owner.shutdown()
  await member.shutdown()
  await server.close()
  cpSync(live, join(root, 'backup'), { recursive: true })
  server = await serve()
  check(await owner.boot(), 'the owner starts again')
  await delay(1_000)
  await owner.folders?.revoke(folderId, member.accountId)
  await delay(1_500)
  await owner.shutdown()
  await server.close()
  rmSync(live, { recursive: true, force: true })
  cpSync(join(root, 'backup'), live, { recursive: true })
  server = await serve()
  owner.recoveryAnswer = 'device'
  check(await owner.boot(), 'the owner starts against the restored server')
  await owner.recovery?.settled().catch(() => undefined)
  await delay(3_000)
  console.log(`      Team waits: the server's epoch ${(await owner.api.folderState(folderId)).epoch}, the owner's floor ${owner.keys?.epochFloor(fld)}`)

  // Count how often the server is asked for Team's state from here on.
  let asks = 0
  const api = owner.api as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
  const folderState = api.folderState.bind(owner.api)
  api.folderState = async (...args: unknown[]) => {
    if (args[0] === folderId) asks += 1
    return folderState(...args)
  }

  owner.moveInAnswer = 'share'
  const newsBefore = owner.folderNews.length
  await owner.vault.rename(owner.vault.file('Diary.md'), 'Team/Diary.md')
  await delay(4_000)
  const tied = Object.values((await owner.api.keys(docRoom(diaryId))).ties ?? {}).some((tie) => tie.folder === folderId)
  check(!tied, 'as intended: the note does not join the folder while it waits')
  const toldFirst = owner.folderNews.slice(newsBefore).filter((news) => news.kind === 'waits').length
  check(toldFirst === 1, `as intended: the person is told once that Diary waits (${toldFirst})`)

  // The owner goes on working: a few notes made elsewhere, each a change of the vault index - a pass of both folders.
  for (let index = 0; index < 5; index += 1) {
    await owner.vault.userCreate(`Elsewhere ${index}.md`, `elsewhere ${index}\n`)
    await delay(3_000)
  }
  const told = owner.folderNews.slice(newsBefore).filter((news) => news.kind === 'waits' && JSON.stringify(news).includes('Diary'))
  const asked = owner.askedMoveIn.filter((path) => path === 'Team/Diary.md').length
  console.log(`      "Diary waits" told ${told.length} time(s); the move-in window opened ${asked} time(s); the server asked for Team's state ${asks} time(s) in about 20 s`)
  check(told.length <= 1, 'EXPECTED SAFE: a note that waits for its folder is told about once, whatever other folders the vault shares (FAILS = finding reproduced)')
  check(asks <= 3, 'EXPECTED SAFE: while it waits the server is asked at most twice a minute (FAILS = finding reproduced)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
