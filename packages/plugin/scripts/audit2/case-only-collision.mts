// Audit 2, L10 (the rest): `Plan.md` and `plan.md` are two files for Obsidian's lookup and on Linux,
// one file on Windows, macOS and most phones - and so are two spellings of the same letters (one
// composed, one not). Every "is this name free" asked by the letters alone: a folder placing a note,
// a copy kept aside, a version restored took such a name for free, and a device pulling the second
// of two notes so named may open the first one's file. Now a name is taken whenever a file or note
// has it but for its case or composition, and a pull that would land on another file is left on
// the server, said once.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit2/case-only-collision.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const { FakeVault } = await import('../stubs/fake-vault.js')
const { vaultFind } = await import('../../src/sync/vaultPaths.js')
const { VaultIndex } = await import('../../src/sync/VaultIndex.js')
const { pathKey } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

// Written by code, never as escapes in the source (CLAUDE.md, gotchas): "Idée" decomposed, and "IDÉE" composed.
const decomposed = `Ide${String.fromCharCode(0x301)}e`
const composedUpper = `ID${String.fromCharCode(0xc9)}E`

// --- the lookup ---------------------------------------------------------------------------------
{
  const vault = new FakeVault({ 'Plan.md': 'plan\n', [`Notes/${decomposed}.md`]: 'idea\n' }) as unknown as import('obsidian').Vault
  check(vaultFind(vault, 'plan.md')?.path === 'Plan.md', "'plan.md' is taken where 'Plan.md' lies")
  check(vaultFind(vault, `notes/${composedUpper}.md`)?.path === `Notes/${decomposed}.md`, 'and a folder and a name in another case and composition too')
  check(vaultFind(vault, 'plan.md', 'Plan.md') === null, "a note moving by its case alone is not in its own way")
  check(vaultFind(vault, 'Plans.md') === null && vaultFind(vault, 'other/plan.md') === null, 'another name is free')

  // Audit 3, L5: letters toLowerCase keeps apart and NTFS or APFS take for one - long s, final sigma, micro, dotless i.
  const char = (code: number): string => String.fromCharCode(code)
  check(pathKey(`${char(0x17f)}ecret.md`) === pathKey('secret.md'), 'a long s is an s')
  check(pathKey(`${char(0x3a3)}${char(0x3a3)}.md`) === pathKey(`${char(0x3c3)}${char(0x3c2)}.md`), 'a final sigma is a sigma')
  check(pathKey(`${char(0xb5)}.md`) === pathKey(`${char(0x3bc)}.md`), 'the micro sign is a mu')
  check(pathKey(`F${char(0x131)}le.md`) === pathKey('file.md'), 'a dotless i is an i')
  check(pathKey(`Stra${char(0xdf)}e.md`) !== pathKey('Strasse.md'), 'and one letter is never two')
  const longS = new FakeVault({ 'secret.md': 'mine\n' }) as unknown as import('obsidian').Vault
  check(vaultFind(longS, `${char(0x17f)}ecret.md`)?.path === 'secret.md', "a writer's long-s name is taken where the owner's lies")

  const index = new VaultIndex('v')
  index.adopt('a'.repeat(32), 'Projects/Plan.md')
  check(index.pathTaken('projects/PLAN.md'), "the vault index takes 'projects/PLAN.md' for its 'Projects/Plan.md'")
  check(!index.pathTaken('projects/PLAN.md', 'Projects/Plan.md') && !index.pathTaken('Projects/Plan 2.md'), 'except for the note itself, and another name')
}

// --- two notes a case apart, met by a second device ----------------------------------------------
const root = mkdtempSync(join(tmpdir(), 'audit2-case-collision-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit2-case-collision-secret-of-32-chars' }),
  { logger: false, paceMs: 0 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const name = `cc${Date.now().toString(36)}`
const devices: Device[] = []
try {
  // A Linux desktop holds both; the fake vault, like Linux, keeps them apart.
  const linux = new Device(name, true, { 'Plan.md': 'the plan\n', 'plan.md': 'a different plan\n' })
  devices.push(linux)
  check(await linux.boot(), 'the desktop with Plan.md and plan.md starts')
  const phone = new Device(name, false)
  devices.push(phone)
  check(await phone.boot(), 'a second device starts')
  check(await eventually(() => phone.vault.paths().some((path) => path.toLowerCase() === 'plan.md')), 'it has one of the two')
  await delay(1_500)
  const held = phone.vault.paths().filter((path) => path.toLowerCase() === 'plan.md')
  check(held.length === 1, 'and not the other, which this device would take for the same file', held)
  const kept = held[0] as string
  check(phone.vault.text(kept) === linux.vault.text(kept), "what it has is that note's own text", { kept, text: phone.vault.text(kept) })
  check(linux.vault.text('Plan.md') === 'the plan\n' && linux.vault.text('plan.md') === 'a different plan\n', 'and the desktop keeps both as they were')
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
