// Audit 11, finding L1: a link whose time ran out is sealed the keys of every rotation made before one of the owner's
// devices revoked it. `Sharing.linkRecipients` seals to every link this account recorded and the server lists, and never
// reads the record's `expires`; the honest server even demands a key for it (`keyHolders` counts every link in
// `meta.links`, expired or not) and keeps it in `meta.links[id].keys`. docs/PHASE9.md and the CHANGELOG (1.0.4): "revoked,
// the note also moves to an epoch the link never gets, so nothing after its end is sealed to it, even by a server that
// went on serving it" - but the revocation comes only on a connection or once an hour (`watchLinkExpiry`), and a
// rotation in between (another link made, someone shared or revoked, a catch-up the server starts) seals the new
// epoch to the link that ended.
//
// Here the guest whose link ended keeps the link's keys (they had the address), the link runs out, the owner makes
// another link before any revocation, and the key the device sends for the ended link is opened with the link's key.
//
//   cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit11/expired-link-still-sealed.mts
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Y from 'yjs'
import { check, delay, Device, eventually, finish, useServer } from '../harness.mjs'

const { CONTENT_FIELD, docRoom, linkAddress, snapshotAad } = await import('@mycel/shared')
const { aesKey, decrypt, epochKeyContext, fromBase64, splitSealed, unpackFrame, unseal } = await import('@mycel/shared/crypto')
const { loadConfig } = await import('../../../server/src/config.js')
const { startServer } = await import('../../../server/src/server.js')
const { LinkRefusedError, LinkSession, linkFromAddress } = await import('../../../web/src/core/session.js')

type Http = import('../../../web/src/core/session.js').Http
type MakeLinkRequest = import('@mycel/shared').MakeLinkRequest

const root = mkdtempSync(join(tmpdir(), 'audit11-expired-link-'))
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
    MYCEL_JWT_SECRET: 'audit11-expired-link-secret-of-32-chars'
  }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
const base = `http://127.0.0.1:${server.port}`
useServer(`ws://127.0.0.1:${server.port}`)
const http: Http = (url, init) => fetch(url, init)

const run = Date.now().toString(36)
const owner = new Device(`own${run}`, true, { 'Plan.md': 'the plan\n' })
try {
  check(await owner.boot(), 'the owner starts')
  const docId = owner.index?.docIdForPath('Plan.md') as string
  const room = docRoom(docId)
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null), 'the note is on the server')

  // A link for a few seconds; its guest opens it while it lasts and keeps what the address gave them.
  const made = await owner.sharing?.makeLink(docId, 'read', Date.now() + 3_000, 'for a moment')
  if (!made) throw new Error('no link made')
  const address = new URL(linkAddress(base, made.linkId, made.secret))
  const found = await linkFromAddress(address.pathname, address.hash)
  if (!found) throw new Error('the address is no link')
  const guest = await LinkSession.open(base, found.keys, http)
  await delay(4_000)
  const refused = await LinkSession.open(base, found.keys, http).then(
    () => false,
    (error: unknown) => error instanceof LinkRefusedError
  )
  check(refused, "the link's time ran out: the server refuses its sign-in")

  // Written after the link's end.
  await owner.vault.userWrite('Plan.md', 'the plan\nwritten after the link ended\n')
  check(await eventually(async () => (await owner.sync?.notYetSent(1_000)) === null), 'the edit after its end is on the server')

  // The next rotation before any revocation: another link made.
  const api = owner.api as unknown as { makeLink(request: MakeLinkRequest): Promise<unknown> }
  let sealed: { epoch: number; value: string; snapshot: string } | null = null
  const makeLink = api.makeLink.bind(api)
  api.makeLink = async (request) => {
    const rotation = request.rotation as { epoch: number; keys: Record<string, string>; snapshot?: { data: string } } | undefined
    const value = rotation?.keys[made.linkId]
    if (rotation && value) sealed = { epoch: rotation.epoch, value, snapshot: rotation.snapshot?.data ?? '' }
    return makeLink(request)
  }
  const rotated = await owner.sharing?.makeLink(docId, 'read', null, 'the next one').then(
    () => 'made',
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )
  console.log(`      the next rotation: ${rotated}`)
  let read = ''
  const got = sealed as { epoch: number; value: string; snapshot: string } | null
  if (got) {
    const parts = splitSealed(got.value)
    if (parts) {
      const raw = await unseal(guest.sealing.privateKey, guest.sealing.publicKey, parts.sealed, epochKeyContext(room, got.epoch))
      const opened = await decrypt(await aesKey(raw), fromBase64(got.snapshot), snapshotAad(room, got.epoch)).catch(() => null)
      const frame = opened ? unpackFrame(opened) : null
      if (frame) {
        const doc = new Y.Doc()
        Y.applyUpdate(doc, frame.update)
        read = doc.getText(CONTENT_FIELD).toString()
      }
    }
  }
  console.log(`      a key of the new epoch sealed to the ended link: ${got ? 'yes' : 'no'}`)
  console.log('      what its guest reads with it, once a server hands it over:', JSON.stringify(read))
  check(
    got === null && !read.includes('after the link ended'),
    'EXPECTED SAFE: no key of an epoch made after a link ended is sealed to it (FAILS = finding reproduced)',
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
