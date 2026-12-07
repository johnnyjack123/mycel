// Sharing a note through a link (1.1, docs/PHASE9.md), with real devices and the web app's own sync core in Node as the
// guest: the owner makes links, guests read the note live, another device of the account moves the note on and the
// links keep their keys, revoking ends one link and leaves the others, and what a link's token and its page may not do.
// The server runs in this process, on a port and in a directory of its own.
//
//   npm run test:link
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Y from 'yjs'
import { check, delay, Device, eventually, finish, useServer } from './harness.mjs'

const { API, CONTENT_FIELD, docRoom, linkAddress } = await import('@mycel/shared')
const { linkKeys, newLinkSecret, packSignedFrame, toBase64 } = await import('@mycel/shared/crypto')
const { VaultSocket, memoryCursor } = await import('../src/sync/VaultSocket.js')
const { loadConfig } = await import('../../server/src/config.js')
const { startServer } = await import('../../server/src/server.js')
const { LinkRefusedError, LinkSession, linkFromAddress } = await import('../../web/src/core/session.js')
const { OpenShare } = await import('../../web/src/core/share.js')

type Http = import('../../web/src/core/session.js').Http
type OpenShareT = import('../../web/src/core/share.js').OpenShare

const root = mkdtempSync(join(tmpdir(), 'oc-link-selftest-'))
// The web app as the server serves it; its files only stand in here - what is checked is how they are served.
const web = join(root, 'web')
mkdirSync(web)
writeFileSync(join(web, 'index.html'), '<!doctype html><title>page</title>')
writeFileSync(join(web, 'app.js'), 'export {}')
writeFileSync(join(web, 'app.css'), 'body{}')
writeFileSync(join(web, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
const server = await startServer(
  loadConfig({
    HOST: '127.0.0.1',
    PORT: '0',
    MYCEL_DATA_DIR: join(root, 'data'),
    MYCEL_REGISTRATION: 'open',
    MYCEL_LINKS: 'on',
    MYCEL_WEB_DIR: web,
    MYCEL_JWT_SECRET: 'link-selftest-secret-of-32-characters-or-more'
  }),
  { logger: false, paceMs: 0, maxFailures: 1_000 }
)
const base = `http://127.0.0.1:${server.port}`
const socketBase = `ws://127.0.0.1:${server.port}`
useServer(socketBase)

const http: Http = (url, init) => fetch(url, init)

/** A guest opening a link as the page does: the address taken apart, signed in, the note opened live. */
async function guest(address: string, events: { ended?: () => void } = {}): Promise<OpenShareT> {
  const url = new URL(address)
  const found = await linkFromAddress(url.pathname, url.hash)
  if (!found) throw new Error(`not a link: ${address}`)
  const session = await LinkSession.open(base, found.keys, http)
  const share = await OpenShare.open(session, socketBase, events)
  await share.synced
  return share
}

async function refused(task: () => Promise<unknown>): Promise<boolean> {
  try {
    await task()
    return false
  } catch (error) {
    return error instanceof LinkRefusedError
  }
}

const run = Date.now().toString(36)
const A1 = new Device(`owner${run}`, true, { 'Plan.md': 'first line\n', 'Other.md': 'not shared\n' })
const A2 = new Device(`owner${run}`, false)
const devices = [A1, A2]
const guests: OpenShareT[] = []
const DAY = 24 * 60 * 60 * 1000
try {
  check(await A1.boot(), 'A1 creates the account')
  check(await A2.boot(), 'A2 signs in')
  check(await eventually(() => A2.vault.text('Plan.md') === 'first line\n'), 'A2 has the note')
  const docId = A1.index?.docIdForPath('Plan.md') as string
  const room = docRoom(docId)
  const sharing = A1.sharing
  if (!sharing || !A2.sharing) throw new Error('sharing is not running')

  // --- making a link ---------------------------------------------------------------
  check((await sharing.linkBase()) === base, 'the server allows links, and they open where the device reaches it')
  const first = await sharing.makeLink(docId, 'read', Date.now() + 30 * DAY, 'for Anna')
  const firstAddress = linkAddress(base, first.linkId, first.secret)
  check(new URL(firstAddress).pathname === `/s/${first.linkId}` && !new URL(firstAddress).search, 'the link names its id in the path and its secret after the # alone')
  check((await A1.api.links(room)).links.map((link) => link.linkId).join() === first.linkId, 'the server lists the link')
  check(A1.store?.isShared(docId) === true, 'a note shared through a link alone counts as shared')
  check(await eventually(() => (A2.settings?.shareLinks(room).length ?? 0) === 1), "the link is recorded in the account's settings, on every device")

  // --- a guest reads it --------------------------------------------------------------
  let firstEnded = 0
  const anna = await guest(firstAddress, { ended: () => (firstEnded += 1) })
  guests.push(anna)
  check(anna.session.bundle.title === 'Plan' && anna.session.role === 'read', "the guest opens the link's bundle: the note's name, to read", anna.session.bundle.title)
  check(anna.text.toString() === 'first line\n', 'the guest reads the note as it is', anna.text.toString())
  await A1.vault.userWrite('Plan.md', 'first line\nsecond line\n')
  check(await eventually(() => anna.text.toString() === 'first line\nsecond line\n'), "the owner's edit reaches the guest live", anna.text.toString())

  // --- another device of the account moves the note on: the link keeps its keys ------
  const second = await A2.sharing.makeLink(docId, 'read', null, '')
  const ben = await guest(linkAddress(base, second.linkId, second.secret))
  guests.push(ben)
  check(ben.text.toString() === 'first line\nsecond line\n', 'a second link, made on the other device, reads the note too')
  // Written on a file that lags the note, the edit would meet the line above as a conflict, and both sides be kept.
  await eventually(() => A2.vault.text('Plan.md') === 'first line\nsecond line\n')
  await A2.vault.userWrite('Plan.md', 'first line\nsecond line\nthird line\n')
  check(
    await eventually(() => anna.text.toString().endsWith('third line\n')),
    "the first guest goes on reading after the other device moved the note to a new epoch: the rotation sealed the link its key",
    anna.text.toString()
  )

  // --- revoking ends one link, and only it ---------------------------------------------
  await sharing.revokeLink(docId, first.linkId)
  check(await eventually(() => firstEnded > 0), 'the revoked link\'s guest is told it ended')
  check((await A1.api.links(room)).links.map((link) => link.linkId).join() === second.linkId, 'the server lists the other link alone')
  check(await eventually(() => (A2.settings?.shareLinks(room).length ?? 0) === 1), 'the revoked link is no longer recorded')
  const firstKeys = (await linkFromAddress(new URL(firstAddress).pathname, new URL(firstAddress).hash))?.keys
  check(firstKeys !== undefined && (await refused(() => LinkSession.open(base, firstKeys, http))), 'the revoked link no longer signs in')
  await eventually(() => A1.vault.text('Plan.md') === 'first line\nsecond line\nthird line\n')
  await A1.vault.userWrite('Plan.md', 'first line\nsecond line\nthird line\nfourth line\n')
  check(await eventually(() => ben.text.toString().endsWith('fourth line\n')), 'the other guest reads on under the epoch the revocation moved to', ben.text.toString())
  check(!anna.text.toString().includes('fourth line'), 'the revoked guest reads nothing written after it')
  check(A1.store?.isShared(docId) === true, 'the note is still shared while a link stands')

  // --- a link that may edit (stage 2) ----------------------------------------------------
  const editing = await sharing.makeLink(docId, 'write', Date.now() + 30 * DAY, 'for Carla')
  const carla = await guest(linkAddress(base, editing.linkId, editing.secret))
  guests.push(carla)
  check(carla.mayEdit && carla.session.role === 'write', 'a link made to edit lets its guest edit')
  check(!ben.mayEdit, 'and a link made to read still does not')
  carla.introduce({ name: 'Carla', color: '#e8590c' })
  const before = carla.text.toString()
  carla.text.insert(carla.text.length, 'from the guest\n')
  check(await eventually(() => A1.vault.text('Plan.md') === `${before}from the guest\n`), "the guest's edit reaches the owner's file", A1.vault.text('Plan.md'))
  check(await eventually(() => A2.vault.text('Plan.md') === `${before}from the guest\n`), "and the owner's other device")
  check(await eventually(() => ben.text.toString() === `${before}from the guest\n`), 'and the guest who may only read')
  check(await eventually(() => !carla.unsent), 'nothing of the guest waits once the server took it')
  await A1.vault.userWrite('Plan.md', `${before}from the guest\nfrom the owner\n`)
  check(await eventually(() => carla.text.toString().endsWith('from the guest\nfrom the owner\n')), "the owner's edit reaches the guest who edits", carla.text.toString())

  // Carets: the guest's on the owner's device, marked with the label the owner gave the link; the owner's on the page.
  const ownerHandle = await A1.store?.handle(docId)
  const ownerSees = (): Array<Record<string, unknown>> =>
    Array.from(ownerHandle?.awareness.getStates().values() ?? []).map((state) => (state as { user?: Record<string, unknown> }).user ?? {})
  check(
    await eventually(() => ownerSees().some((user) => user.id === editing.linkId && user.name === 'Carla · guest (for Carla)'), 10_000),
    "the guest's caret reaches the owner's device, marked as a guest with the label of the link",
    ownerSees()
  )
  ownerHandle?.awareness.setLocalStateField('user', { id: A1.keys?.accountId, name: 'Olivia', color: '#1971c2', colorLight: '#1971c233' })
  const guestSees = (share: OpenShareT): Array<Record<string, unknown>> =>
    Array.from(share.awareness.getStates().values()).map((state) => (state as { user?: Record<string, unknown> }).user ?? {})
  check(
    await eventually(() => guestSees(carla).some((user) => user.id === A1.keys?.accountId && user.name === 'Olivia · owner'), 10_000),
    "the owner's caret reaches the guest, marked as the owner's - the bundle names who that is",
    guestSees(carla)
  )
  check(
    await eventually(() => guestSees(ben).some((user) => user.id === editing.linkId && user.name === 'Carla · guest'), 10_000),
    "a guest who may only read sees the other guest's caret, marked by the guest's own word",
    guestSees(ben)
  )

  // A guest who may only read sends nothing - neither what its page holds nor a caret, and the server refuses a push.
  ben.introduce({ name: 'Ben', color: '#2f9e44' })
  const epochNow = (await A1.api.members(docId)).epoch
  check((await ben.crypto.pack(epochNow, Date.now(), new Uint8Array([0]))) === null, 'the reading guest has no certificate to sign a change with')
  const headBefore = (await A1.api.log(room)).headSeq
  const forgedDoc = new Y.Doc()
  const forger = new VaultSocket(socketBase, second.linkId, () => ben.session.token(), {}, undefined, 'link')
  const forgedRegistered = forger.register(room, forgedDoc, {
    crypto: {
      self: second.linkId,
      key: (epoch) => ben.crypto.key(epoch),
      check: (kind, seq, epoch, frame) => ben.crypto.check(kind, seq, epoch, frame),
      pack: (epoch, authorTs, update) => packSignedFrame(ben.session.signing.privateKey, room, epoch, second.linkId, null, authorTs, update)
    },
    cursor: memoryCursor(),
    readOnly: false,
    awareness: null
  })
  await forgedRegistered
  forgedDoc.getText(CONTENT_FIELD).insert(0, 'forged by a reader ')
  await delay(2_500)
  forger.destroy()
  check((await A1.api.log(room)).headSeq === headBefore, "the server refuses a push from a link that may only read: nothing reached the note's log")
  check(!(A1.vault.text('Plan.md') ?? '').includes('forged by a reader'), "and nothing of it reached the owner's file")
  check(!ownerSees().some((user) => user.id === second.linkId), "nor is the reading guest's caret drawn: it carries no certificate of the owner's", ownerSees())

  // --- what a link and its token may not do --------------------------------------------
  const wrong = await linkKeys(newLinkSecret())
  check(await refused(() => LinkSession.open(base, { ...wrong, linkId: second.linkId }, http)), 'a wrong secret for an existing link signs nothing in')
  const benSession = ben.session
  const token = benSession.token()
  const asLink = (path: string): Promise<number> => fetch(`${base}${path}`, { headers: { authorization: `Bearer ${token}` } }).then((response) => response.status)
  const otherRoom = docRoom(A1.index?.docIdForPath('Other.md') as string)
  const vaultId = A1.keys?.vaultId as string
  check((await asLink(`${API.keys}/${encodeURIComponent(room)}`)) === 200, "the link's token reads the keys of its own note")
  check((await asLink(`${API.keys}/${encodeURIComponent(otherRoom)}`)) >= 400, "but not another note's of the owner")
  check((await asLink(`${API.keys}/${encodeURIComponent(`idx:${vaultId}`)}`)) >= 400, "nor the vault index's")
  check((await asLink(`${API.keys}/${encodeURIComponent(`set:${vaultId}`)}`)) >= 400, "nor the account's settings'")
  check((await asLink(`${API.log}/${encodeURIComponent(room)}`)) >= 400, 'and no route but the keys takes it - not even its own note\'s log')
  check((await asLink(`${API.shares}/incoming`)) >= 400, 'nor anything of an account')

  // --- an expiry the server enforces ---------------------------------------------------
  const brief = await sharing.makeLink(docId, 'read', Date.now() + 1_500, 'brief')
  const briefKeys = (await linkFromAddress(`/s/${brief.linkId}`, `#${brief.secret}`))?.keys
  check(briefKeys !== undefined && !(await refused(() => LinkSession.open(base, briefKeys, http))), 'a link signs in before its time runs out')
  await delay(1_700)
  check(briefKeys !== undefined && (await refused(() => LinkSession.open(base, briefKeys, http))), 'and not after')
  // The owner's devices revoke it too, so no later epoch is sealed to it: here the other device, which only knows the
  // link from the account's settings.
  check(await eventually(() => A2.settings?.shareLink(brief.linkId) !== null), 'the other device has the brief link recorded')
  const epochBefore = (await A1.api.members(docId)).epoch
  check((await A2.sharing.revokeExpiredLinks()) === 1, "the owner's other device revokes the link whose time ran out")
  check(!(await A1.api.links(room)).links.some((link) => link.linkId === brief.linkId), 'the server no longer lists it')
  check((await A1.api.members(docId)).epoch > epochBefore, 'and the note moved to an epoch the link never gets')
  check(await eventually(() => A1.settings?.shareLink(brief.linkId) === null), 'nor does the account record it any more')
  check((await A2.sharing.revokeExpiredLinks()) === 0, 'and a second pass finds nothing left to revoke')
  check(await eventually(() => carla.text.toString() === A1.vault.text('Plan.md')), 'the guest who edits reads on under the new epoch')

  // --- a link the account never made gets nothing sealed ---------------------------------
  const kept = A1.settings?.shareLink(second.linkId) ?? null
  const linksBefore = (await A1.api.links(room)).links.length
  A1.settings?.setShareLink(second.linkId, null)
  let stopped = false
  try {
    await sharing.makeLink(docId, 'read', null, 'another')
  } catch {
    stopped = true
  }
  check(stopped, 'a link the server lists that this account has no record of stops the rotation: nothing is sealed to it')
  check((await A1.api.links(room)).links.length === linksBefore, 'and nothing was made')
  if (kept) A1.settings?.setShareLink(second.linkId, kept)

  // --- the page, as the server serves it ------------------------------------------------
  const page = await fetch(`${base}/s/${second.linkId}`)
  const policy = page.headers.get('content-security-policy') ?? ''
  check(page.status === 200 && (page.headers.get('content-type') ?? '').startsWith('text/html'), "a link's address answers the page")
  check(
    policy.includes("default-src 'none'") && policy.includes("script-src 'self'") && policy.includes("frame-ancestors 'none'") && !policy.includes('unsafe'),
    'under a policy that runs no script but its own, loads nothing from elsewhere and is framed nowhere',
    policy
  )
  check(page.headers.get('referrer-policy') === 'no-referrer' && page.headers.get('x-content-type-options') === 'nosniff', 'with no referrer and no sniffing')
  const script = await fetch(`${base}/s/app.js`)
  check(script.status === 200 && (script.headers.get('content-type') ?? '').startsWith('text/javascript') && Boolean(script.headers.get('content-security-policy')), 'the script is served as a script, under the same headers')
  const icon = await fetch(`${base}/s/icon.svg`)
  check(icon.status === 200 && (icon.headers.get('content-type') ?? '').startsWith('image/svg+xml'), 'the page has an icon of its own, so a browser asks for no /favicon.ico')
  check(
    (await fetch(`${base}/s/../data/accounts.json`)).status !== 200 && (await fetch(`${base}/s/..%2Fdata%2Faccounts.json`)).status === 404,
    'no path of a request names a file'
  )
  check((await fetch(`${base}/s/not-a-link`)).status === 404, 'an address that is no link is not the page')
  const signIn = await fetch(`${base}${API.linkSignIn}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ linkId: second.linkId, accessKey: toBase64(wrong.accessKey) })
  })
  check(signIn.status === 401, 'a sign-in with the wrong key is refused as any wrong key is', signIn.status)
} finally {
  for (const share of guests) share.close()
  for (const device of devices) await device.shutdown()
  await server.close()
  rmSync(root, { recursive: true, force: true })
}
finish()
