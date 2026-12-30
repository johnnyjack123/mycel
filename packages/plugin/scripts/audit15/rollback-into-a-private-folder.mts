// Audit 15, M3: a rollback moves a shared folder's record onto a private folder.
//
// `Rollback.planFolders` (1.1.15) lets a shared folder move back whole. One shared only since the moment goes "where most
// of its notes go". Notes taken out of `Inbox` into a new folder that was then shared go back to `Inbox` - and with them the
// shared folder: its record names `Inbox`, where the owner's private notes lie. What is made there from then on is the
// shared folder's from its first frame, unasked. Nothing in the plan says that the place holds anything else, and the window
// lists it as "Shared folders that move back, shared as before". Before 1.1.15 the shares of these notes ended instead.
//
// The second round: the folder was where it goes back to, but the owner has made a private folder of that name since, and
// rolls back the shared folder alone.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit15/rollback-into-a-private-folder.mts [1-2]
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, failures, useServer } from '../harness.mjs'

const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit15-rollback-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit15-rollback-secret-of-32-characters' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const files = (device: Device): string[] => [...device.vault.getMarkdownFiles().map((file) => file.path), ...device.vault.attachmentPaths()].sort()
const place = (device: Device): string =>
  device
    .index!.liveFolders()
    .map(({ folder }) => folder.path)
    .join(', ')

const only = process.argv[2]
let count = 0

async function round(name: string, vault: Record<string, string>, act: (scene: { olga: Device; pia: Device }) => Promise<void>): Promise<void> {
  count += 1
  if (only && only !== String(count)) return
  console.log(`\n--- ${count}: ${name}`)
  const olga = new Device(`olga${count}${run}`, true, vault as never)
  const pia = new Device(`pia${count}${run}`, true)
  olga.rollbackClockMarginMs = 0
  const devices = [olga, pia]
  // One the harness's Android fault emptied would be held, which is not looked at.
  for (const device of devices) device.vault.androidFaults(null)
  try {
    for (const device of devices) check(await device.boot(), 'a device starts')
    const code = await olga.contacts!.createCode()
    await pia.contacts!.redeem(code)
    await eventually(() => olga.contacts?.name(pia.accountId) !== undefined && pia.contacts?.name(olga.accountId) !== undefined)
    await delay(1_000)
    await act({ olga, pia })
    console.log(`      Olga: ${files(olga).join(' | ')}\n      Pia:  ${files(pia).join(' | ')}`)
    console.log(`      the folder's place: ${place(olga) || '(none)'}; Olga was asked about: ${olga.askedMoveIn.join(', ') || 'nothing'}`)
  } catch (error) {
    check(false, 'the round ran to the end', error instanceof Error ? error.stack : String(error))
  } finally {
    for (const device of devices) await device.shutdown().catch(() => undefined)
  }
}

/** A private note made at `path` after the rollback must not be read by Pia. */
async function staysPrivate(olga: Device, pia: Device, path: string): Promise<void> {
  const asked = olga.askedMoveIn.length
  await olga.vault.userCreate(path, 'nobody else should read this\n')
  await delay(4_000)
  const end = path.slice(path.lastIndexOf('/'))
  check(
    !files(pia).some((each) => each.endsWith(end)),
    `EXPECTED SAFE: a note made at ${path} afterwards does not reach Pia (asked first: ${olga.askedMoveIn.length > asked})`,
    files(pia)
  )
}

await round(
  'two notes of "Inbox" into a new folder, that shared, and the vault rolled back to before',
  { 'Inbox/Plan.md': 'plan\n', 'Inbox/Budget.md': 'budget\n', 'Inbox/Diary.md': 'private\n', 'Inbox/Bank.md': 'private too\n', 'Inbox/Doctor.md': 'private as well\n' },
  async ({ olga, pia }) => {
    const before = Date.now()
    await delay(500)
    await olga.vault.createFolder('Project')
    await olga.vault.rename(olga.vault.file('Inbox/Plan.md'), 'Project/Plan.md')
    await olga.vault.rename(olga.vault.file('Inbox/Budget.md'), 'Project/Budget.md')
    await delay(1_000)
    await olga.folders!.share('Project', pia.accountId, 'write', false)
    check(await eventually(() => files(pia).length === 2, 20_000), 'the shared folder is with Pia', files(pia))
    await delay(2_000)
    const plan = await olga.rollback.plan(before)
    console.log(`      the plan: folders ${JSON.stringify((plan.folders ?? []).map(({ from, to }) => `${from} -> ${to}`))}, leaving ${JSON.stringify(plan.leaving ?? [])}`)
    const outcome = await olga.rollback.apply(plan, { backups: [{ label: 'NAS', ok: true }] } as never)
    check(outcome.problems.length === 0 && olga.vault.text('Inbox/Plan.md') === 'plan\n', 'rolled back', outcome.problems)
    await delay(4_000)
    check(place(olga) !== 'Inbox', 'EXPECTED SAFE: "Inbox", with private notes in it, is no shared folder', place(olga))
    await staysPrivate(olga, pia, 'Inbox/Secret.md')
  }
)
await round(
  'a shared folder renamed, a private one made under its old name, and the shared one rolled back alone',
  { 'Project/Plan.md': 'plan\n', 'Project/Budget.md': 'budget\n', 'Diary.md': 'private\n' },
  async ({ olga, pia }) => {
    await olga.folders!.share('Project', pia.accountId, 'write', false)
    check(await eventually(() => files(pia).length === 2, 20_000), 'the shared folder is with Pia', files(pia))
    await delay(2_000)
    const before = Date.now()
    await delay(500)
    await olga.vault.renameFolder('Project', 'Project with Pia')
    await delay(2_000)
    await olga.vault.userCreate('Project/Mine.md', 'my own project\n')
    await olga.vault.userCreate('Project/Mine too.md', 'my own project\n')
    await delay(2_000)
    const plan = await olga.rollback.plan(before, 'Project with Pia')
    console.log(`      the plan: folders ${JSON.stringify((plan.folders ?? []).map(({ from, to }) => `${from} -> ${to}`))}, leaving ${JSON.stringify(plan.leaving ?? [])}, to the trash ${JSON.stringify(plan.notes.filter((note) => note.trash).map((note) => note.pathNow))}`)
    const outcome = await olga.rollback.apply(plan, { backups: [{ label: 'NAS', ok: true }] } as never)
    check(outcome.problems.length === 0, 'rolled back', outcome.problems)
    await delay(4_000)
    check(
      place(olga) !== 'Project' || !files(olga).some((path) => path === 'Project/Mine.md'),
      'EXPECTED SAFE: the shared folder and the private one of its old name are not one folder now',
      { place: place(olga), olga: files(olga) }
    )
    await staysPrivate(olga, pia, 'Project/Secret.md')
  }
)

await server.close()
rmSync(root, { recursive: true, force: true })
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
