// Audit 3, finding: the M10 fix (0.9.33, `RoomCursor.lastEpoch`) drops honest frames after a
// compaction snapshot. `VaultSocket.applySnapshot` raises `cursor.lastEpoch` to the snapshot's
// epoch, and `applyFrame` drops every later frame below it. But the owner's `Compactor` writes its
// snapshot "under the current epoch" (`log.epoch`), while the frames it leaves after the snapshot -
// those younger than the retention - may still be of an earlier epoch: any rotation within the
// retention (sharing without history, revoking, a role changed, a folder's epoch moving, *Replace
// all keys* where others write) leaves exactly that log. Every device that catches up from before
// the snapshot - a new device, one after *Disconnect this vault*, one away longer than the
// retention, a recovery reading the room from zero, a member given the note with history - drops
// those frames for good (`lastSeq` moves past them), and every later change built on them stays
// pending in Yjs. The note is silently missing text on that device, and its file is written so.
//
// Here: a note shared with a contact (with history), written before and after a cut-off, the
// contact's access revoked (the epoch moves, no snapshot), written again, compacted at the cut-off
// as the retention would; then a new device of the owner. (Sharing *without* history happens to
// hide it: its starting snapshot covers the old epoch's frames and is the newest snapshot the server
// hands out - a revoke, a role changed or any other rotation leaves no such snapshot.)
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit3/snapshot-epoch-drops-frames.mts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const { docRoom } = await import('@mycel/shared')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'audit3-snapshot-epoch-'))
const server = await startServer(
  loadConfig({ HOST: '127.0.0.1', PORT: '0', MYCEL_DATA_DIR: root, MYCEL_REGISTRATION: 'open', MYCEL_JWT_SECRET: 'audit3-snapshot-epoch-secret-of-32-chars' }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
useServer(`ws://127.0.0.1:${server.port}`)

const run = Date.now().toString(36)
const devices: Device[] = []
const ONE = 'line one, older than the retention\n'
const TWO = 'line two, written before the revoke\n'
const THREE = 'line three, written after the revoke\n'
try {
  const owner = new Device(`own${run}`, true, { 'Plan.md': ONE })
  const contact = new Device(`con${run}`, true, { 'Own.md': 'own\n' })
  devices.push(owner, contact)
  check((await owner.boot()) && (await contact.boot()), 'the owner and a contact start')
  const code = await (contact.contacts as NonNullable<typeof contact.contacts>).createCode()
  await owner.contacts?.redeem(code)
  check(await eventually(() => owner.contacts?.isContact(contact.accountId) === true && contact.contacts?.isContact(owner.accountId) === true, 15_000), 'they are contacts')
  const docId = owner.index?.docIdForPath('Plan.md') as string
  const room = docRoom(docId)
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null), 'line one is on the server')
  await owner.sharing?.share(docId, contact.accountId, 'read', true)

  await delay(300)
  const cutoff = Date.now()
  await delay(300)
  await owner.vault.userWrite('Plan.md', ONE + TWO)
  check(await eventually(async () => owner.docText('Plan.md') === ONE + TWO && (await owner.sync?.notYetSent(1_000)) === null), 'line two is on the server, under epoch 0')

  // Revoking the contact moves the note to a new epoch.
  await owner.sharing?.revoke(docId, contact.accountId)
  const members = await owner.api.members(docId)
  console.log(`      the note's epoch after revoking: ${members.epoch}`)
  await owner.vault.userWrite('Plan.md', ONE + TWO + THREE)
  check(await eventually(async () => owner.docText('Plan.md') === ONE + TWO + THREE && (await owner.sync?.notYetSent(1_000)) === null), 'line three is on the server, under the new epoch')

  // The owner's laptop has the whole note, from before the compaction.
  const laptop = new Device(owner.username, false)
  devices.push(laptop)
  check(await laptop.boot(), "the owner's laptop starts")
  check(await eventually(() => laptop.vault.text('Plan.md') === ONE + TWO + THREE, 10_000), 'the laptop has the whole note')
  const vaultId = laptop.keys?.vaultId as string

  // The retention passed for line one: the owner's compactor folds it into a snapshot, under the current epoch.
  const compacted = await (owner.compactor as unknown as { compact(room: string, cutoff: number): Promise<boolean> }).compact(room, cutoff)
  const log = await owner.api.log(room)
  console.log(`      compacted: ${compacted}; snapshot up to #${log.snapshot?.uptoSeq} under epoch ${log.snapshot?.epoch}; frames left: ${log.frames.map((frame) => `#${frame.seq}@epoch ${frame.epoch}`).join(', ')}`)
  check(compacted && log.snapshot !== undefined && log.frames.some((frame) => frame.epoch < (log.snapshot?.epoch ?? 0)), 'the log holds a snapshot under epoch 1 followed by a frame of epoch 0 - an honest log')

  // A new device of the owner reads the note from the start.
  const phone = new Device(owner.username, false)
  devices.push(phone)
  check(await phone.boot(), 'a new device of the owner starts')
  await eventually(() => phone.vault.text('Plan.md') === ONE + TWO + THREE, 10_000)
  console.log('      the owner writes:   ', JSON.stringify(owner.vault.text('Plan.md')))
  console.log('      the new device has: ', JSON.stringify(phone.vault.text('Plan.md')))
  check(phone.vault.text('Plan.md') === ONE + TWO + THREE, 'EXPECTED SAFE: the new device has the whole note (FAILS = honest frames dropped after the snapshot)')

  // And it stays so: what the owner writes next does not reach it either.
  await owner.vault.userWrite('Plan.md', ONE + TWO + THREE + 'line four\n')
  await eventually(() => phone.vault.text('Plan.md') === ONE + TWO + THREE + 'line four\n', 6_000)
  console.log('      after line four:    ', JSON.stringify(phone.vault.text('Plan.md')))
  check(phone.vault.text('Plan.md') === ONE + TWO + THREE + 'line four\n', 'EXPECTED SAFE: later changes reach the new device (FAILS = they wait in Yjs for the dropped ones, forever)')

  // The laptop is disconnected and meets the vault again ("merge", invariant 34): its file holds every line, the note
  // it reads from the server only the first - merged without a base, the lines it lacks go up again as new text.
  await laptop.shutdown()
  await laptop.disconnect(vaultId)
  laptop.joinAnswer = 'merge'
  check(await laptop.boot(), 'the laptop, disconnected, meets the vault again and merges')
  await delay(4_000)
  const full = ONE + TWO + THREE + 'line four\n'
  console.log("      the owner's note now:", JSON.stringify(owner.vault.text('Plan.md')))
  check(owner.vault.text('Plan.md') === full, "EXPECTED SAFE: the owner's note is as it was (FAILS = the merge sent lines the server had as new text, twice everywhere)")
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}

// What 0.9.33 and 0.9.34 left on a device: a log position past the frames they passed over. 0.9.35 reads such a
// log again from its start, once; a position of epoch 0, or one written since, stays.
{
  const { LocalCursor } = await import('../../src/sync/DocHandle.js')
  const storeWith = (saved: object) => {
    const kept = new Map<string, string>([['cursor', JSON.stringify(saved)]])
    return {
      whenSynced: Promise.resolve(),
      destroy: () => undefined,
      clear: async () => kept.clear(),
      get: async (key: string) => kept.get(key) ?? null,
      set: async (key: string, value: string) => void kept.set(key, value),
      del: async (key: string) => void kept.delete(key)
    }
  }
  const old = await LocalCursor.load(storeWith({ lastSeq: 7, lastHash: 'h', lastContent: 'c', epoch: 2, lastEpoch: 1 }))
  check(old.lastSeq === 0 && old.lastHash === null && old.lastEpoch === 0 && old.epoch === 2, "a position 0.9.34 left past epoch 0 is read again from the start", { lastSeq: old.lastSeq, lastEpoch: old.lastEpoch })
  const never = await LocalCursor.load(storeWith({ lastSeq: 7, lastHash: 'h', epoch: 0, lastEpoch: 0 }))
  check(never.lastSeq === 7 && never.lastHash === 'h', 'one that never left epoch 0 stays where it was')
  const fresh = await LocalCursor.load(storeWith({ lastSeq: 7, lastHash: 'h', epoch: 2, lastEpoch: 1, framesOnly: true }))
  check(fresh.lastSeq === 7 && fresh.lastEpoch === 1, 'and so does one written since')
}
finish()
