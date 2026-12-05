// Audit 9, finding: audit 8 M1's fix has `Folders.join` refuse a folder the server names below the folder room's floor
// (`FolderBehindError`). The refusal ends in `askMoveIn`'s caller - a `.catch` that writes the log, nothing else: the
// person answered "share" in the move-in window, and nothing tells them it did not happen, or why. And the note is not
// left alone until the folder moved on: it lies in the folder's place, not in it, and every pass of the folder
// (`checkStrays`, run on every change of the vault index or the files' index) asks about it again, the same window, the
// same answer refused - as long as the folder waits (its catch-up stopped on the member a restored server lists, a window
// the person has not answered).
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit9/move-in-refused-asked-again.mts
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { docRoom, folderRoom } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit9-move-in-refused-'))
const live = join(root, 'live')
let port = 0
async function serve() {
  const started = await startServer(
    loadConfig({ HOST: '127.0.0.1', PORT: String(port), MYCEL_DATA_DIR: live, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit9-move-in-refused-secret-of-32-chars' }),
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
  const owner = new Device(`own${run}`, true, { 'Team/Agenda.md': 'agenda\n', 'Team/Plan.md': 'plan for the team\n', 'Diary.md': 'diary\n' })
  const member = new Device(`mem${run}`, true, { 'Own.md': 'own\n' })
  devices.push(owner, member)
  check((await owner.boot()) && (await member.boot()), 'the owner and a contact start')
  const code = await (member.contacts as NonNullable<typeof member.contacts>).createCode()
  await owner.contacts?.redeem(code)
  check(await eventually(() => member.contacts?.isContact(owner.accountId) === true && owner.contacts?.isContact(member.accountId) === true, 15_000), 'they are contacts')
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null, 15_000), 'the notes are on the server')
  await owner.folders?.share('Team', member.accountId, 'read', false)
  check(await eventually(() => member.vault.text('Shared/Team/Plan.md') === 'plan for the team\n', 15_000), 'the folder Team is shared with the contact, to read')
  const folderId = owner.index?.liveFolders().find(({ folder }) => folder.path === 'Team')?.folderId as string
  const diaryId = owner.index?.docIdForPath('Diary.md') as string
  const fld = folderRoom(folderId)
  await delay(1_000)

  // Last night's backup of the server; then the owner revokes the contact; then the server is restored from the backup.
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
  console.log(
    `      the folder waits: the server's epoch ${(await owner.api.folderState(folderId)).epoch}, the owner's floor ${owner.keys?.epochFloor(fld)}; the window about the listed member: ${owner.unknownMembers.length > 0}`
  )

  // The owner moves an existing note into the folder and says "share".
  owner.moveInAnswer = 'share'
  const newsBefore = owner.folderNews.length
  await owner.vault.rename(owner.vault.file('Diary.md'), 'Team/Diary.md')
  await delay(4_000)
  const tied = Object.values((await owner.api.keys(docRoom(diaryId))).ties ?? {}).some((tie) => tie.folder === folderId)
  check(!tied, 'as 0.9.44 intends: the note does not join the folder while it waits')

  // The owner goes on working: a few notes made elsewhere, each a change of the vault index.
  for (let index = 0; index < 4; index += 1) {
    await owner.vault.userCreate(`Elsewhere ${index}.md`, `elsewhere ${index}\n`)
    await delay(3_000)
  }
  const asked = owner.askedMoveIn.filter((path) => path === 'Team/Diary.md').length
  const told = owner.folderNews.slice(newsBefore).filter((news) => JSON.stringify(news).includes('Diary'))
  console.log(`      asked about Team/Diary.md ${asked} time(s), "share" answered each time; news naming it: ${JSON.stringify(told)}`)
  check(told.length > 0, 'EXPECTED SAFE: the person who answered "share" is told the note waits for the folder and was not shared (FAILS = finding reproduced)')
  check(asked <= 1, 'EXPECTED SAFE: a note refused for a folder that waits is not asked about again until the folder moved on (FAILS = finding reproduced)')
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
