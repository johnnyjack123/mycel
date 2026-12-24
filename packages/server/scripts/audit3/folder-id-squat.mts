// Audit 3, finding: L3's fix (0.9.33) is bypassed with one push. The ids of a shared folder's new
// notes are computed from the folder's key, which every reader holds; a reader who creates the
// room first owns it, and the folder's notes at that id never sync. `RoomHub.subscribe` now lets a
// writer of the folder take such a room back - but only while it is `unused` (no frame, no
// snapshot, no member, no folder). The reader pushes one frame into the room it just made (it
// owns it, so it may), or makes it inside a folder of its own: either way it is no longer
// `unused`, and the folder's writer - the owner too - is answered `no access` for good.
//
//   cd packages/server && npx tsx scripts/audit3/folder-id-squat.mts
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FolderTie, Notice, NotifyKind } from '@mycel/shared'
import { AccountStore } from '../../src/accounts.js'
import { ContactStore } from '../../src/contacts.js'
import { openDataFolder } from '../../src/durable.js'
import { ForkStore } from '../../src/forks.js'
import type { Frame } from '../../src/log.js'
import { RoomHub, type RoomClient } from '../../src/rooms.js'

const failures: string[] = []
function check(ok: boolean, label: string, detail?: unknown): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${label}`)
  if (!ok) {
    failures.push(label)
    if (detail !== undefined) console.log('      got:', JSON.stringify(detail))
  }
}
const b64 = (length: number): string => randomBytes(length).toString('base64')
const hexId = (): string => randomBytes(16).toString('hex')

class Client implements RoomClient {
  messages: Array<{ type: string; room?: string; reason?: string }> = []
  constructor(
    readonly account: string,
    readonly vaultId: string
  ) {}
  sendFrame(room: string, _frame: Frame): void {
    this.messages.push({ type: 'frame', room })
  }
  sendSnapshot(room: string): void {
    this.messages.push({ type: 'snapshot', room })
  }
  sendCaughtUp(room: string, _headSeq: number, _epoch: number, _tie: FolderTie | null): void {
    this.messages.push({ type: 'caughtUp', room })
  }
  sendAck(room: string): void {
    this.messages.push({ type: 'ack', room })
  }
  sendAwareness(): void {}
  sendRekey(room: string): void {
    this.messages.push({ type: 'rekey', room })
  }
  sendRevoked(room: string, reason: string): void {
    this.messages.push({ type: 'revoked', room, reason })
  }
  sendDenied(room: string, reason: string): void {
    this.messages.push({ type: 'denied', room, reason })
  }
  sendLocked(): void {}
  sendFull(): void {}
  sendNotify(_kind: NotifyKind, _payload: Notice): void {}
  sendChanged(): void {}
  close(): void {}
  take(): Array<{ type: string; room?: string; reason?: string }> {
    const taken = this.messages
    this.messages = []
    return taken
  }
}

const dataDir = mkdtempSync(join(tmpdir(), 'audit3-folder-squat-'))
openDataFolder(dataDir)
const accounts = new AccountStore(dataDir)
const contacts = new ContactStore(dataDir)
const hub = new RoomHub({ dataDir, idleCloseMs: 50 }, accounts, contacts, new ForkStore(dataDir))
try {
  const keyMaterial = () => ({ loginKey: b64(32), kdfVersion: 1, publicKey: b64(65), wrappedPrivateKey: b64(64), wrappedAccountSecret: b64(48), signingPublicKey: b64(65), wrappedSigningKey: b64(64) })
  const register = async (): Promise<{ account: string; vault: string }> => {
    const account = (await accounts.register(keyMaterial(), 'open')).accountId
    return { account, vault: (await accounts.addVault(account, hexId(), b64(32), b64(48))).vaultId }
  }
  const owner = await register()
  const reader = await register()
  for (const other of [reader]) await contacts.pair(owner.account, other.account)
  const o1 = new Client(owner.account, owner.vault)
  const r1 = new Client(reader.account, reader.vault)
  for (const client of [o1, r1]) hub.attach(client)

  const folderId = hexId()
  await hub.subscribe(o1, `fld:${folderId}`, 0)
  await hub.push(o1, `fld:${folderId}`, 1, 0, new Uint8Array([1]))
  await hub.shareFolder(owner.account, { folderId, account: reader.account, role: 'read', withHistory: true, title: 't', keys: { '0': 'f0-reader' } })
  await hub.acceptFolder(reader.account, folderId, reader.vault)
  o1.take()
  r1.take()

  // As the fix intends: a reader claims an id of the folder's next note; the owner, a writer of it, takes it back.
  const plain = `doc:${hexId()}`
  await hub.subscribe(r1, plain, 0)
  await hub.subscribe(o1, plain, 0, true, folderId)
  check(o1.take().at(-1)?.type === 'caughtUp', 'a room a reader made and left empty goes to the folder (the fix)')

  // Squatted with one push of its own.
  const pushed = `doc:${hexId()}`
  await hub.subscribe(r1, pushed, 0)
  await hub.push(r1, pushed, 1, 0, new Uint8Array([0]))
  r1.take()
  await hub.subscribe(o1, pushed, 0, true, folderId)
  const answer = o1.take().at(-1)
  console.log('      the owner creating the note in the folder hears:', JSON.stringify(answer))
  check(answer?.type === 'caughtUp', 'EXPECTED SAFE: the folder takes back a room a reader squatted with one byte (FAILS = no access, the note never syncs)')

  // Squatted inside a folder of the reader's own.
  const own = hexId()
  await hub.subscribe(r1, `fld:${own}`, 0)
  const tied = `doc:${hexId()}`
  await hub.subscribe(r1, tied, 0, true, own)
  r1.take()
  await hub.subscribe(o1, tied, 0, true, folderId)
  const second = o1.take().at(-1)
  console.log('      and for a room made in a folder of the reader\'s own:', JSON.stringify(second))
  check(second?.type === 'caughtUp', 'EXPECTED SAFE: nor by placing the room in a folder of its own (FAILS = no access)')

  // What is no squat stays: a room of someone who has nothing to do with the folder - the server cannot tell the id is
  // the folder's, and taking it would let any writer delete a room it learned the id of.
  const stranger = await register()
  const s1 = new Client(stranger.account, stranger.vault)
  hub.attach(s1)
  const theirs = `doc:${hexId()}`
  await hub.subscribe(s1, theirs, 0)
  await hub.push(s1, theirs, 1, 0, new Uint8Array([7]))
  s1.take()
  await hub.subscribe(o1, theirs, 0, true, folderId)
  const refused = o1.take().at(-1)
  check(refused?.type === 'denied', "a stranger's room is not taken for a folder's note", refused)
  await hub.subscribe(s1, theirs, 0)
  check(s1.take().some((message) => message.type === 'frame'), 'and keeps what was written into it')
  // Nor a reader's room someone else reaches: in a folder of the reader's own shared with others.
  const sharedOwn = hexId()
  await contacts.pair(reader.account, stranger.account)
  await hub.subscribe(r1, `fld:${sharedOwn}`, 0)
  await hub.push(r1, `fld:${sharedOwn}`, 1, 0, new Uint8Array([1]))
  await hub.shareFolder(reader.account, { folderId: sharedOwn, account: stranger.account, role: 'read', withHistory: true, title: 't', keys: { '0': 'f0-stranger' } })
  const reached = `doc:${hexId()}`
  await hub.subscribe(r1, reached, 0, true, sharedOwn)
  r1.take()
  await hub.subscribe(o1, reached, 0, true, folderId)
  const kept = o1.take().at(-1)
  check(kept?.type === 'denied', "a reader's room in a folder others reach is left to them", kept)
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  await hub.shutdown().catch(() => undefined)
  rmSync(dataDir, { recursive: true, force: true })
}
console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
