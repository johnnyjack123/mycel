// Audit 11, finding M1: *Replace all keys* leaves every `shareLink:<id>` record in the account's settings - the
// link's secret, its public sealing key and its signing key - and relies on the server alone to end the links
// (`RoomHub.rewrite` deletes `meta.links`). docs/PHASE9.md: "*Replace all keys* ends every link: its secret lay in
// the settings whoever took them may have read." The devices go on sealing every later epoch of the note to such a
// link whenever the server lists it (`Sharing.linkRecipients`: recorded AND listed), signed with the account's new
// signing key and, for a link that may edit, with a writer's certificate for the link's signing key.
//
// So the thief the replacement is for - who read the settings, and with them the link's secret - and a server that
// keeps listing the link read every note written after the replacement, and may write in it as a certified writer.
// The server alone can make the owner's devices rotate (a catch-up, `Sharing.catchUpEpoch`), so it need not wait.
//
// Here the honest server ends the link, and the "server" keeping it is a wrapper around the device's `links` call;
// the key sealed to the old link is taken from the rotation the device sends, and opened with the link's own
// sealing key, which the thief derives from the secret (its bundle opens with it).
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit11/replace-keys-keeps-link-records.mts
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Y from 'yjs'
import { check, Device, eventually, finish, useServer } from '../harness.mjs'

const { CONTENT_FIELD, docRoom, linkAddress, snapshotAad } = await import('@mycel/shared')
const { aesKey, decrypt, epochKeyContext, fromBase64, splitSealed, unpackFrame, unseal } = await import('@mycel/shared/crypto')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')
const { LinkSession, linkFromAddress } = await import('../../../web/src/core/session.js')

type Http = import('../../../web/src/core/session.js').Http
type MakeLinkRequest = import('@mycel/shared').MakeLinkRequest

const root = mkdtempSync(join(tmpdir(), 'audit11-replace-links-'))
const web = join(root, 'web')
mkdirSync(web)
for (const name of ['index.html', 'app.js', 'app.css', 'icon.svg', 'sw.js']) writeFileSync(join(web, name), '')
const server = await startServer(
  loadConfig({
    HOST: '127.0.0.1',
    PORT: '0',
    MYCEL_DATA_DIR: join(root, 'data'),
    MYCEL_REGISTRATION: 'open',
    MYCEL_LINKS: 'on',
    MYCEL_WEB_DIR: web,
    MYCEL_JWT_SECRET: 'audit11-replace-links-secret-of-32-chars'
  }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
const base = `http://127.0.0.1:${server.port}`
useServer(`ws://127.0.0.1:${server.port}`)
const http: Http = (url, init) => fetch(url, init)

const run = Date.now().toString(36)
const owner = new Device(`own${run}`, true, { 'Plan.md': 'the plan as it was\n' })
try {
  check(await owner.boot(), 'the owner starts')
  const docId = owner.index?.docIdForPath('Plan.md') as string
  const room = docRoom(docId)
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null), 'the note is on the server')

  // A link that may edit, given to someone once. Its record - secret included - lies in the account's settings.
  const made = await owner.sharing?.makeLink(docId, 'write', null, 'for the printer shop')
  if (!made) throw new Error('no link made')
  check((owner.settings?.shareLinks(room).length ?? 0) === 1, "the link is recorded in the account's settings, its secret with it")

  // The thief read the settings: the secret opens the link's bundle and with it the link's private keys.
  const address = new URL(linkAddress(base, made.linkId, made.secret))
  const found = await linkFromAddress(address.pathname, address.hash)
  if (!found) throw new Error('the address is no link')
  const thief = await LinkSession.open(base, found.keys, http)
  check(thief.role === 'write', "the thief holds the link's keys, a writer's")

  // The owner suspects the theft and replaces every key.
  await owner.shutdown()
  await owner.replaceKeys('a wholly new horse battery staple for audit eleven')
  check(await owner.boot(), 'the owner starts again under the new keys')
  const listedNow = (await owner.api.links(room)).links.map((link) => link.linkId)
  check(listedNow.length === 0, 'the honest server ended the link when the note was written anew', listedNow)
  const kept = owner.settings?.shareLinks(room) ?? []
  console.log(`      link records left in the settings after the replacement: ${kept.length}`)

  // Written after the replacement: only the account's new keys should ever read this.
  await owner.vault.userWrite('Plan.md', 'the plan as it was\nwritten after every key was replaced\n')
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null), 'the edit after the replacement is on the server')

  // The server keeps listing the old link (as a server that kept `meta.links` would) and takes what is sealed to it.
  const api = owner.api as unknown as {
    links(room: string): Promise<{ room: string; links: Array<{ linkId: string; role: string; made: number; expires: number | null; lastUsed: number | null }> }>
    makeLink(request: MakeLinkRequest): Promise<unknown>
  }
  const links = api.links.bind(api)
  api.links = async (asked) => {
    const listed = await links(asked)
    if (asked !== room) return listed
    return { ...listed, links: [...listed.links, { linkId: made.linkId, role: 'write', made: made.made, expires: null, lastUsed: null }] }
  }
  let sealed: { epoch: number; value: string; snapshot: string } | null = null
  const makeLink = api.makeLink.bind(api)
  api.makeLink = async (request) => {
    const rotation = request.rotation as { epoch: number; keys: Record<string, string>; snapshot?: { data: string } } | undefined
    const value = rotation?.keys[made.linkId]
    if (rotation && value) {
      sealed = { epoch: rotation.epoch, value, snapshot: rotation.snapshot?.data ?? '' }
      // Passed on without it: the honest server here no longer knows the link.
      const { [made.linkId]: _taken, ...keys } = rotation.keys
      return makeLink({ ...request, rotation: { ...rotation, keys } } as MakeLinkRequest)
    }
    return makeLink(request)
  }

  // Any rotation will do - another link for someone else; a server could start one itself (`catchUpEpoch`).
  const rotated = await owner.sharing?.makeLink(docId, 'read', null, 'for a colleague').then(
    () => 'made',
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )
  console.log(`      the next rotation: ${rotated}`)
  let read = ''
  let certified = false
  const got = sealed as { epoch: number; value: string; snapshot: string } | null
  if (got) {
    const parts = splitSealed(got.value)
    certified = Boolean(parts?.cert)
    if (parts) {
      const raw = await unseal(thief.sealing.privateKey, thief.sealing.publicKey, parts.sealed, epochKeyContext(room, got.epoch))
      const opened = await decrypt(await aesKey(raw), fromBase64(got.snapshot), snapshotAad(room, got.epoch)).catch(() => null)
      const frame = opened ? unpackFrame(opened) : null
      if (frame) {
        const doc = new Y.Doc()
        Y.applyUpdate(doc, frame.update)
        read = doc.getText(CONTENT_FIELD).toString()
      }
    }
  }
  console.log(`      a key of the new epoch sealed to the old link: ${got ? 'yes' : 'no'}, with a writer's certificate: ${certified}`)
  console.log('      what the thief reads with it:', JSON.stringify(read))
  check(kept.length === 0, 'EXPECTED SAFE: *Replace all keys* leaves no record of a link made before it (FAILS = finding reproduced)', kept.map((link) => link.linkId))
  check(
    got === null && !read.includes('after every key was replaced'),
    'EXPECTED SAFE: nothing written after the replacement is sealed to a link whose secret lay in the settings (FAILS = finding reproduced)',
    read
  )
} catch (error) {
  check(false, 'the reproduction ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  await owner.shutdown().catch(() => undefined)
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
