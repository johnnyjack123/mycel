// Sharing a note through a link (1.1, docs/PHASE9.md), with real devices and the web app's own sync core in Node as the
// guest: the owner makes links, guests read the note live, another device of the account moves the note on and the
// links keep their keys, revoking ends one link and leaves the others, and what a link's token and its page may not do.
// The server runs in this process, on a port and in a directory of its own.
//
//   npm run test:link
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Y from 'yjs'
import { check, delay, Device, eventually, finish, useServer } from './harness.mjs'

const { API, CONTENT_FIELD, docRoom, folderRoom, linkAddress } = await import('@mycel/shared')
const { linkKeys, newLinkSecret, packSignedFrame, toBase64 } = await import('@mycel/shared/crypto')
const { VaultSocket, memoryCursor } = await import('../src/sync/VaultSocket.js')
const { loadConfig } = await import('../../server/src/config.js')
const { startServer } = await import('../../server/src/server.js')
const { LinkRefusedError, LinkSession, linkFromAddress } = await import('../../web/src/core/session.js')
const { OpenFolder, OpenShare } = await import('../../web/src/core/share.js')
const { browserStorage, deleteKept, readKeptNote, roomDatabase } = await import('../../web/src/core/storage.js')
const { LocalCursor, openIndexedDb } = await import('../src/sync/DocHandle.js')

type Http = import('../../web/src/core/session.js').Http
type OpenShareT = import('../../web/src/core/share.js').OpenShare
type OpenFolderT = import('../../web/src/core/share.js').OpenFolder

const root = mkdtempSync(join(tmpdir(), 'oc-link-selftest-'))
// The web app as the server serves it; its files only stand in here - what is checked is how they are served.
const web = join(root, 'web')
mkdirSync(web)
writeFileSync(join(web, 'index.html'), '<!doctype html><title>page</title>')
writeFileSync(join(web, 'app.js'), 'export {}')
writeFileSync(join(web, 'app.css'), 'body{}')
writeFileSync(join(web, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
writeFileSync(join(web, 'sw.js'), 'self.addEventListener("fetch", () => {})')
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

/** A guest opening a folder's link as the page does. */
async function folderGuest(address: string, events: { ended?: () => void; revoked?: () => void } = {}): Promise<OpenFolderT> {
  const url = new URL(address)
  const found = await linkFromAddress(url.pathname, url.hash)
  if (!found) throw new Error(`not a link: ${address}`)
  const session = await LinkSession.open(base, found.keys, http)
  const folder = await OpenFolder.open(session, socketBase, events)
  await folder.synced
  return folder
}

async function befriend(a: Device, b: Device): Promise<void> {
  const code = await (a.contacts as NonNullable<typeof a.contacts>).createCode()
  await b.contacts?.redeem(code)
  check(
    await eventually(() => Boolean(a.contacts?.publicKey(b.accountId)) && Boolean(b.contacts?.publicKey(a.accountId)), 15_000),
    `${a.username} and ${b.username} are contacts`,
    [a.contacts?.name(b.accountId), b.contacts?.name(a.accountId)]
  )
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
const PICTURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4, 5, 6, 7, 8])
const A1 = new Device(`owner${run}`, true, {
  'Plan.md': 'first line\n',
  'Other.md': 'not shared\n',
  'Projects/Intro.md': 'intro\n![[pic.png]]\n',
  'Projects/Deep/Plan.md': 'deep plan\n',
  'Projects/pic.png': PICTURE
})
const A2 = new Device(`owner${run}`, false)
const B1 = new Device(`member${run}`, true)
const devices = [A1, A2, B1]
const guests: Array<{ close(): void }> = []
const DAY = 24 * 60 * 60 * 1000
try {
  check(await A1.boot(), 'A1 creates the account')
  check(await A2.boot(), 'A2 signs in')
  check(await B1.boot(), "a contact's device starts")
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
  {
    // The settings' overview (1.0.18): a note shared through a link alone is shared, and says by what.
    const { accessOf, describeAccess, sharedItems } = await import('../src/share/Overview.js')
    const mine = sharedItems(A1.index as NonNullable<typeof A1.index>).mine
    const item = mine.find((candidate) => candidate.id === docId)
    check(item?.kind === 'note' && item.path === 'Plan.md' && !mine.some((candidate) => candidate.path === 'Other.md'), "the settings' overview lists a note shared through a link alone, and not one never shared", mine)
    const access = item ? await accessOf(item, sharing, A1.folders) : null
    const said = access ? describeAccess(access, (account) => account) : null
    check(said === 'A link to read, never ends.', 'with its link: what it gives and when it ends', said)
  }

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
  const briefUntil = Date.now() + 4_000
  const brief = await sharing.makeLink(docId, 'read', briefUntil, 'brief')
  const briefKeys = (await linkFromAddress(`/s/${brief.linkId}`, `#${brief.secret}`))?.keys
  check(briefKeys !== undefined && !(await refused(() => LinkSession.open(base, briefKeys, http))), 'a link signs in before its time runs out')
  // Its guest is still connected when the time runs out (audit 11, L1).
  let briefEnded = 0
  const briefGuest = await guest(linkAddress(base, brief.linkId, brief.secret), { ended: () => (briefEnded += 1) })
  guests.push(briefGuest)
  await delay(Math.max(0, briefUntil - Date.now()) + 300)
  check(briefKeys !== undefined && (await refused(() => LinkSession.open(base, briefKeys, http))), 'and not after')
  // No device of the owner's revoked it yet. What is written now never reaches the guest's open connection: closed the
  // moment something would reach it, not at the server's next sweep.
  await eventually(() => A1.vault.text('Plan.md') === carla.text.toString())
  await A1.vault.userWrite('Plan.md', `${A1.vault.text('Plan.md') ?? ''}written after the brief link ended\n`)
  check(await eventually(() => briefEnded > 0), "the ended link's open connection is closed the moment something is written in its note")
  check(!briefGuest.text.toString().includes('after the brief link ended'), 'and nothing written after its end reached it', briefGuest.text.toString())
  // Nor does the server ask a key of it meanwhile: rotations leaving it out are taken, and none is kept for it.
  const meanwhile = await sharing.makeLink(docId, 'read', null, 'meanwhile')
  await sharing.revokeLink(docId, meanwhile.linkId)
  const epochAfter = (await A1.api.members(docId)).epoch
  const briefMeta = readdirSync(join(root, 'data'), { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('meta.json'))
    .map((path) => JSON.parse(readFileSync(join(root, 'data', path), 'utf8')) as { links?: Record<string, { keys?: Record<string, string> }> })
    .find((meta) => meta.links?.[brief.linkId] !== undefined)
  const briefEpochs = Object.keys(briefMeta?.links?.[brief.linkId]?.keys ?? {}).map(Number)
  check(
    briefMeta !== undefined && briefEpochs.length > 0 && Math.max(...briefEpochs) < epochAfter - 1,
    'two rotations after the link ended are taken without a key for it, and the server keeps none of their epochs for it',
    { briefEpochs, epochAfter }
  )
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

  // --- a note's pictures, when its files go along (1.0.10) -------------------------------------
  const notePicture = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 9, 9, 9, 9])
  await A1.vault.userCreateBinary('note-pic.png', notePicture)
  await eventually(() => A1.vault.text('Plan.md') === carla.text.toString())
  await A1.vault.userWrite('Plan.md', `${A1.vault.text('Plan.md')}![[note-pic.png]]
`)
  await sharing.setAttachmentsShared(docId, true)
  check(await eventually(() => carla.attachment('note-pic.png') !== null, 20_000), "the note's list names the picture it embeds, and the guest reads the list")
  const listed = carla.attachment('note-pic.png')
  const noteBytes = listed ? await carla.pictures.content(listed).catch(() => null) : null
  check(noteBytes !== null && Buffer.from(noteBytes).equals(Buffer.from(notePicture)), "the guest reads the picture through the note, from the owner's store")
  check(ben.attachment('nothing.png') === null, 'a picture the list does not name is not there')
  {
    // A print waits for the note's pictures (1.0.11): which they are, each once, never from someone's server.
    const { picturesIn } = await import('../../web/src/view/embeds.js')
    const found = picturesIn(['![[a.png]] and ![[a.png|200]]', '![b](b%20c.jpg "title")', '![x](https://elsewhere.example/x.png)', '![[note]]', '![[d.webp#x]]'].join('\n'))
    check(JSON.stringify(found) === JSON.stringify(['a.png', 'b c.jpg', 'd.webp']), 'the pictures a print waits for: each once, none from an address elsewhere, no note', found)
  }
  {
    // Over plain http a browser hands the page no WebCrypto, so the link window warns of such an address (1.0.13).
    const { insecureLinkBase } = await import('@mycel/shared')
    const insecure = ['http://192.168.1.10:1234', 'http://notes.example.org'].filter(insecureLinkBase)
    const secure = ['https://notes.example.org', 'http://localhost:1235', 'http://127.0.0.1:1235', 'http://[::1]:1235', 'http://mycel.localhost', ''].filter(
      (base) => !insecureLinkBase(base)
    )
    check(insecure.length === 2 && secure.length === 6, 'the link window warns of a plain http:// address of another computer, never of https or this one', { insecure, secure })
  }

  // --- a shared folder through a link (1.0.10) ------------------------------------------------
  const folders = A1.folders
  if (!folders || !A2.folders || !B1.folders) throw new Error('folders are not running')
  await befriend(A1, B1)
  await folders.share('Projects', B1.accountId, 'write', false)
  check(await eventually(() => B1.vault.text('Shared/Projects/Intro.md') !== undefined, 15_000), 'a contact has the folder too')
  let folderProgress = 0
  const dana = await folders.makeLink('Projects', 'write', Date.now() + 30 * DAY, 'for Dana', () => (folderProgress += 1))
  const folderId = folders.folderAt('Projects')?.folderId as string
  const fRoom = folderRoom(folderId)
  check(dana.room === fRoom && (await A1.api.links(fRoom)).links.map((link) => link.linkId).join() === dana.linkId, "the server lists the folder's link")
  check(folderProgress > 0, 'making it took a starting point in every room, saying how far it was')
  let danaEnded = 0
  const danaPage = await folderGuest(linkAddress(base, dana.linkId, dana.secret), { ended: () => (danaEnded += 1) })
  guests.push(danaPage)
  check(danaPage.session.bundle.title === 'Projects' && danaPage.mayEdit, "the guest opens the folder's bundle: its name, to edit", danaPage.session.bundle.title)
  check(
    danaPage.noteList().map((item) => item.path).join() === 'Deep/Plan.md,Intro.md',
    'the guest sees every note of the folder, by its path in it',
    danaPage.noteList()
  )
  const introId = danaPage.noteList().find((item) => item.path === 'Intro.md')?.id as string
  const intro = await danaPage.openNote(introId)
  await intro.synced
  check(intro.text.toString() === 'intro\n![[pic.png]]\n', 'and reads a note of it', intro.text.toString())
  await A1.vault.userWrite('Projects/Intro.md', 'intro\n![[pic.png]]\nfrom the owner\n')
  check(await eventually(() => intro.text.toString().endsWith('from the owner\n')), "the owner's edit reaches the guest live", intro.text.toString())
  danaPage.introduce(intro, { name: 'Dana', color: '#1971c2' })
  intro.text.insert(intro.text.length, 'from the folder guest\n')
  const introExpected = 'intro\n![[pic.png]]\nfrom the owner\nfrom the folder guest\n'
  check(await eventually(() => A1.vault.text('Projects/Intro.md') === introExpected), "the guest's edit reaches the owner's file", A1.vault.text('Projects/Intro.md'))
  check(await eventually(() => B1.vault.text('Shared/Projects/Intro.md') === introExpected, 15_000), "and the contact's: their device takes the guest's frames as a writer's", B1.vault.text('Shared/Projects/Intro.md'))
  const ownerIntro = await A1.store?.handle(A1.index?.docIdForPath('Projects/Intro.md') as string)
  check(
    await eventually(
      () => Array.from(ownerIntro?.awareness.getStates().values() ?? []).some((state) => (state as { user?: { name?: string } }).user?.name === 'Dana · guest (for Dana)'),
      10_000
    ),
    "the guest's caret reaches the owner's device, marked with the label of the folder's link"
  )

  // A new note, then a rename and a move - as a writer of the folder makes them; the folder's devices follow.
  const madeId = await danaPage.createNote('Ideas/New.md')
  const made = await danaPage.openNote(madeId)
  made.text.insert(0, 'made by the guest\n')
  check(await eventually(() => A1.vault.text('Projects/Ideas/New.md') === 'made by the guest\n', 15_000), "the guest's new note reaches the owner's vault, in the folder", A1.vault.text('Projects/Ideas/New.md'))
  check(await eventually(() => A2.vault.text('Projects/Ideas/New.md') === 'made by the guest\n', 15_000), "and the owner's other device")
  check(await eventually(() => B1.vault.text('Shared/Projects/Ideas/New.md') === 'made by the guest\n', 15_000), "and the contact's")
  check(A1.index?.entry(A1.index?.docIdForPath('Projects/Ideas/New.md') as string)?.folder === folderId, "it is the folder's on the owner's device")
  danaPage.rename(introId, 'Moved/Intro renamed.md')
  check(
    await eventually(() => A1.vault.text('Projects/Moved/Intro renamed.md') === introExpected && A1.vault.text('Projects/Intro.md') === undefined, 15_000),
    "the guest's rename and move reach the owner's vault"
  )
  check(await eventually(() => B1.vault.text('Shared/Projects/Moved/Intro renamed.md') === introExpected, 15_000), "and the contact's")
  let renameRefused = false
  try {
    danaPage.rename(madeId, 'Deep/Plan.md')
  } catch {
    renameRefused = true
  }
  check(renameRefused, 'a name the folder has already is refused')
  let climbRefused = false
  try {
    await danaPage.createNote('../Outside.md')
  } catch {
    climbRefused = true
  }
  check(climbRefused && danaPage.noteList().length === 3, 'and so is a path out of the folder')

  // A picture of the folder: read through the folder, from its owner's store, and checked against its hash.
  check(await eventually(() => danaPage.fileList().some((file) => file.path === 'pic.png'), 15_000), "the guest sees the folder's picture", danaPage.fileList())
  const pic = danaPage.resolveFile('pic.png', 'Moved/Intro renamed.md')
  const picBytes = pic ? await danaPage.pictures.content(pic) : null
  check(picBytes !== null && Buffer.from(picBytes).equals(Buffer.from(PICTURE)), 'and its content, decrypted in the page', picBytes?.length)

  // What the folder's link and its token reach: the folder and its notes, nothing else of the owner's.
  const danaToken = danaPage.session.token()
  const asFolderLink = (path: string): Promise<number> => fetch(`${base}${path}`, { headers: { authorization: `Bearer ${danaToken}` } }).then((response) => response.status)
  check((await asFolderLink(`${API.keys}/${encodeURIComponent(fRoom)}`)) === 200, "the folder link's token reads the folder's keys")
  check((await asFolderLink(`${API.keys}/${encodeURIComponent(docRoom(introId))}`)) === 200, 'and the ties of a note in it')
  check((await asFolderLink(`${API.keys}/${encodeURIComponent(room)}`)) >= 400, 'but not a note outside the folder')
  if (pic) {
    const picPath = `${API.blobs}/${pic.account}/${pic.vault}/${pic.blob}`
    check((await asFolderLink(`${picPath}?room=${encodeURIComponent(room)}`)) === 403, 'nor a picture through a room the link does not reach')
    check((await asFolderLink(picPath)) === 403, 'nor one without naming a room')
  }
  let folderNoteLink = false
  try {
    await sharing.makeLink(A1.index?.docIdForPath('Projects/Deep/Plan.md') as string, 'read', null, '')
  } catch {
    folderNoteLink = true
  }
  check(folderNoteLink, 'a note in a shared folder gets no link of its own: the folder is shared through one')

  // A link to read: nothing it holds is sent.
  const reader = await folders.makeLink('Projects', 'read', null, 'to read')
  let readerEnded = 0
  const readerPage = await folderGuest(linkAddress(base, reader.linkId, reader.secret), { ended: () => (readerEnded += 1) })
  guests.push(readerPage)
  check(!readerPage.mayEdit && readerPage.noteList().length === 3, "a reading link sees the folder's notes, the guest's own among them")
  let readerMade = false
  try {
    await readerPage.createNote('Reader.md')
    readerMade = true
  } catch {
    readerMade = false
  }
  check(!readerMade, 'and makes no note in it')
  check(
    await eventually(() => danaPage.noteList().length === 3 && Boolean(danaPage.index.note(madeId)), 10_000),
    "the guest who edits still reads the folder after the second link's rotation"
  )

  // Revoked: the folder and every note in it move on; its guest is told, and reads nothing after it.
  await folders.revokeLink(folderId, dana.linkId)
  check(await eventually(() => danaEnded > 0), "the revoked folder link's guest is told it ended")
  check((await A1.api.links(fRoom)).links.map((link) => link.linkId).join() === reader.linkId, 'the server lists the reading link alone')
  check(await eventually(() => A2.settings?.shareLink(dana.linkId) === null), 'and the account no longer records it')
  await A1.vault.userWrite('Projects/Deep/Plan.md', 'deep plan\nafter the revocation\n')
  const deepId = readerPage.noteList().find((item) => item.path === 'Deep/Plan.md')?.id as string
  const deep = await readerPage.openNote(deepId)
  check(await eventually(() => deep.text.toString().endsWith('after the revocation\n')), 'the other link reads on under the epoch the revocation moved to', deep.text.toString())
  check(await eventually(() => B1.vault.text('Shared/Projects/Deep/Plan.md') === 'deep plan\nafter the revocation\n', 15_000), 'and so does the contact')
  check(!(await danaPage.openNote(deepId).then((note) => note.synced.then(() => note.text.toString()), () => '')).includes('after the revocation'), 'the revoked guest reads nothing written after it')

  // Ended on time on another device of the account, which knows the link only from the account's settings.
  const briefFolder = await folders.makeLink('Projects', 'read', Date.now() + 1_500, 'brief')
  check(await eventually(() => A2.settings?.shareLink(briefFolder.linkId) !== null), 'the other device has the brief folder link recorded')
  await delay(1_700)
  check((await A2.sharing.revokeExpiredLinks()) === 1, "the owner's other device revokes the folder's link whose time ran out")
  check(!(await A1.api.links(fRoom)).links.some((link) => link.linkId === briefFolder.linkId), 'the server no longer lists it')

  // The folder's share ended: its links end with it, and the account's records of them go.
  check(A1.settings?.shareLink(reader.linkId) !== null, 'the reading link is recorded before the share ends')
  await folders.end(folderId)
  check(await eventually(() => readerEnded > 0), "ending the folder's share ends its link, and its guest hears so")
  check(A1.settings?.shareLink(reader.linkId) === null, "and the account's record of it goes")
  const readerKeys = (await linkFromAddress(`/s/${reader.linkId}`, `#${reader.secret}`))?.keys
  check(readerKeys !== undefined && (await refused(() => LinkSession.open(base, readerKeys, http))), 'the ended link signs in no more')

  // --- offline: what a guest's browser keeps (1.0.10) -------------------------------------
  // The guest's rooms in IndexedDB - fake-indexeddb here, as in test:join -, the devices' in memory as ever.
  {
    const { indexedDB: fakeIndexedDb, IDBKeyRange: fakeKeyRange } = await import('fake-indexeddb')
    const globals = globalThis as unknown as Record<string, unknown>
    globals.indexedDB = fakeIndexedDb
    globals.IDBKeyRange = fakeKeyRange
    ;(globals.window as Record<string, unknown>).indexedDB = fakeIndexedDb
  }
  // An address nothing answers at: the network gone.
  const nowhere = 'http://127.0.0.1:9'
  const nowhereSocket = 'ws://127.0.0.1:9'
  await A1.vault.userCreate('Offline.md', 'kept\n')
  const offlineDoc = await (async () => {
    check(await eventually(() => Boolean(A1.index?.docIdForPath('Offline.md'))), 'the owner has a note for the offline guest')
    return A1.index?.docIdForPath('Offline.md') as string
  })()
  const erin = await sharing.makeLink(offlineDoc, 'write', Date.now() + 30 * DAY, 'for Erin')
  const erinKeys = (await linkFromAddress(`/s/${erin.linkId}`, `#${erin.secret}`))?.keys
  if (!erinKeys) throw new Error('no keys for the offline link')
  const erinRooms: string[] = []
  const erinStorage = browserStorage(erin.linkId, {
    rooms: () => erinRooms,
    remember: (room: string) => void (erinRooms.includes(room) || erinRooms.push(room))
  })
  const erinOnline = await LinkSession.open(base, erinKeys, http)
  const erinSignIn = erinOnline.kept
  let erinPage = await OpenShare.open(erinOnline, socketBase, {}, erinStorage)
  await erinPage.synced
  check(erinPage.persisted && erinPage.text.toString() === 'kept\n' && erinRooms.join() === docRoom(offlineDoc), "the guest's browser keeps the note's room")
  await erinPage.close()

  // Opened again with no network: from what the last sign-in handed out, the note as it was kept.
  const erinOffline = await LinkSession.resume(nowhere, erinKeys, http, erinSignIn)
  check(!erinOffline.signedIn && erinOffline.bundle.title === 'Offline' && erinOffline.role === 'write', 'offline, the link opens from its kept sign-in: no token, the bundle opened with the secret alone')
  erinPage = await OpenShare.open(erinOffline, nowhereSocket, {}, erinStorage)
  check(erinPage.known && erinPage.text.toString() === 'kept\n', 'the note is there at once, as this browser kept it', erinPage.text.toString())
  erinPage.text.insert(erinPage.text.length, 'written offline\n')
  check(erinPage.unsent, 'what the guest typed waits')
  await erinPage.close()
  check((await readKeptNote(erin.linkId, docRoom(offlineDoc)))?.unsent === true, 'and is kept in the browser, unsent, after the page closed')

  // Back online: opened from the kept sign-in, the first connection signs in, and what waited goes out.
  const erinBack = await LinkSession.resume(base, erinKeys, http, erinSignIn)
  erinPage = await OpenShare.open(erinBack, socketBase, {}, erinStorage)
  guests.push(erinPage)
  check(erinPage.text.toString() === 'kept\nwritten offline\n', 'reopened, the page shows what was typed offline before anything came')
  check(
    await eventually(() => A1.vault.text('Offline.md') === 'kept\nwritten offline\n', 15_000),
    'once online, what the guest typed offline reaches the owner',
    A1.vault.text('Offline.md')
  )
  check(await eventually(() => !erinPage.unsent), 'and nothing waits any more')
  check(erinBack.signedIn, 'the session signed in on its own once the server answered')

  // The server holds another log than the browser stood on (invariant 19): a fingerprint of its last frame that does
  // not match stands for a server restored from a backup.
  await erinPage.close()
  {
    const doc = new Y.Doc()
    const store = openIndexedDb(roomDatabase(erin.linkId, docRoom(offlineDoc)), doc)
    await store.whenSynced
    const cursor = await LocalCursor.load(store)
    cursor.lastHash = 'f'.repeat(32)
    cursor.lastContent = 'another log'
    await cursor.flush()
    await store.destroy()
    doc.destroy()
  }
  await A1.vault.userWrite('Offline.md', 'kept\nwritten offline\nthe owner again\n')
  let erinDiverged = 0
  erinPage = await OpenShare.open(await LinkSession.open(base, erinKeys, http), socketBase, { diverged: () => (erinDiverged += 1) }, erinStorage)
  check(await eventually(() => erinDiverged > 0 && erinPage.held), "a log other than the one kept is held, and the page told", erinDiverged)
  check(erinPage.guestVersion === 'kept\nwritten offline\n', "the guest's version is the note as the browser had it before", erinPage.guestVersion)
  erinPage.text.insert(0, 'held ')
  await delay(1_500)
  check(!A1.vault.text('Offline.md')?.includes('held'), 'nothing typed while held reaches the server')
  await erinPage.close()
  erinPage = await OpenShare.open(await LinkSession.open(base, erinKeys, http), socketBase, {}, erinStorage)
  check(
    erinPage.held && erinPage.guestVersion === 'kept\nwritten offline\n',
    'reloaded while held, the note is still held, and the version offered is still the one from before',
    erinPage.guestVersion
  )
  await erinPage.takeServers()
  await erinPage.close()
  erinPage = await OpenShare.open(await LinkSession.open(base, erinKeys, http), socketBase, {}, erinStorage)
  guests.push(erinPage)
  await erinPage.synced
  check(!erinPage.held && erinPage.text.toString() === 'kept\nwritten offline\nthe owner again\n', "the server's version taken, the note is the server's", erinPage.text.toString())

  // Ended, with something typed that never went out: the browser still shows it, and keeps it until removed.
  await erinPage.close()
  const erinLast = await OpenShare.open(await LinkSession.resume(nowhere, erinKeys, http, erinSignIn), nowhereSocket, {}, erinStorage)
  erinLast.text.insert(erinLast.text.length, 'never sent\n')
  await erinLast.close()
  await sharing.revokeLink(offlineDoc, erin.linkId)
  check(await refused(() => LinkSession.open(base, erinKeys, http)), 'the revoked link signs in no more')
  let erinEnded = 0
  const erinGone = await OpenShare.open(await LinkSession.resume(base, erinKeys, http, erinSignIn), socketBase, { ended: () => (erinEnded += 1) }, erinStorage)
  check(await eventually(() => erinEnded > 0), 'opened from what was kept, the page hears the link ended')
  check(erinGone.text.toString().endsWith('never sent\n') && erinGone.unsent, 'and still shows what the guest typed, unsent', erinGone.text.toString())
  await erinGone.close()
  await deleteKept(erin.linkId, docRoom(offlineDoc))
  check((await readKeptNote(erin.linkId, docRoom(offlineDoc)))?.text === '', 'removed from this browser, nothing of it is kept')

  // Its last link revoked, the note is no longer shared, which takes the owner's presence away; shared through a link
  // again, the owner's caret reaches the new guest - set only as the editor's binding sets it (1.0.16).
  check(await eventually(() => A1.store?.isShared(offlineDoc) === false), 'its last link revoked, the note is no longer shared')
  const again = await sharing.makeLink(offlineDoc, 'write', Date.now() + 30 * DAY, 'again')
  const gwen = await guest(linkAddress(base, again.linkId, again.secret))
  guests.push(gwen)
  const offlineHandle = await A1.store?.handle(offlineDoc)
  check(
    (offlineHandle?.awareness.getLocalState()?.user as { id?: string } | undefined)?.id === A1.keys?.accountId,
    "shared again, the owner's device announces itself in the note once more",
    offlineHandle?.awareness.getLocalState()
  )
  const offlineText = offlineHandle?.doc.getText(CONTENT_FIELD)
  if (offlineHandle && offlineText) {
    const at = Y.createRelativePositionFromTypeIndex(offlineText, 0, -1)
    offlineHandle.awareness.setLocalStateField('cursor', { anchor: at, head: at })
  }
  const ownerCaret = (state: unknown): boolean => {
    const present = state as { user?: { id?: string }; cursor?: unknown }
    return present.user?.id === A1.keys?.accountId && Boolean(present.cursor)
  }
  check(
    await eventually(() => Array.from(gwen.awareness.getStates().values()).some(ownerCaret), 20_000),
    "and the new guest sees the owner's caret",
    Array.from(gwen.awareness.getStates().values())
  )
  // A guest opening the link while nothing moves: the owner's device answers the newcomer at once - waiting for its
  // presence to renew, the page drew the owner's caret only up to 15 seconds after opening (1.0.17). The page introduces
  // a guest who may edit as it opens; one who may only read sends nothing, and waits for the renewal.
  const hank = await guest(linkAddress(base, again.linkId, again.secret))
  guests.push(hank)
  const opened = Date.now()
  hank.introduce({ name: 'Hank', color: '#1971c2' })
  check(
    await eventually(() => Array.from(hank.awareness.getStates().values()).some(ownerCaret), 3_000),
    "a guest opening the note sees the owner's caret at once, not at the owner's next renewal",
    { afterMs: Date.now() - opened }
  )

  // A folder: a note written in offline is sent once the folder opens online, before the guest opens that note again.
  await A1.vault.userCreate('Travel/Route.md', 'route\n')
  check(await eventually(() => Boolean(A1.index?.docIdForPath('Travel/Route.md'))), 'the owner has a folder for the offline guest')
  const fern = await folders.makeLink('Travel', 'write', Date.now() + 30 * DAY, 'for Fern')
  const fernKeys = (await linkFromAddress(`/s/${fern.linkId}`, `#${fern.secret}`))?.keys
  if (!fernKeys) throw new Error('no keys for the offline folder link')
  const fernRooms: string[] = []
  const fernStorage = browserStorage(fern.linkId, {
    rooms: () => fernRooms,
    remember: (room: string) => void (fernRooms.includes(room) || fernRooms.push(room))
  })
  const fernSession = await LinkSession.open(base, fernKeys, http)
  let fernPage = await OpenFolder.open(fernSession, socketBase, {}, fernStorage)
  await fernPage.synced
  // The owner's device writes a new note into the folder's document once its events settled, which may be after the
  // link was made: the page lists it when that arrives.
  check(
    await eventually(() => fernPage.noteList().some((item) => item.path === 'Route.md')),
    "the folder's page lists the note the owner made"
  )
  const routeId = fernPage.noteList().find((item) => item.path === 'Route.md')?.id as string
  const route = await fernPage.openNote(routeId)
  await route.synced
  // The folder names a note before its text need be on the server: closed at once, the browser kept it as empty as the
  // server had it (a CI run of 1.1.1).
  check(await eventually(() => route.text.toString() === 'route\n'), 'and opened, it shows its text', route.text.toString())
  await fernPage.close()
  fernPage = await OpenFolder.open(await LinkSession.resume(nowhere, fernKeys, http, fernSession.kept), nowhereSocket, {}, fernStorage)
  check(fernPage.known && fernPage.noteList().some((item) => item.path === 'Route.md'), 'offline, the folder opens as this browser kept it')
  const routeOffline = await fernPage.openNote(routeId)
  check(routeOffline.known && routeOffline.text.toString() === 'route\n', 'and its note too')
  routeOffline.text.insert(routeOffline.text.length, 'by the coast\n')
  let refusedOffline = false
  try {
    await fernPage.createNote('New offline.md')
  } catch {
    refusedOffline = true
  }
  check(refusedOffline, 'offline, no new note is made: its room is made on the server first')
  await fernPage.close()
  fernPage = await OpenFolder.open(await LinkSession.open(base, fernKeys, http), socketBase, {}, fernStorage)
  guests.push(fernPage)
  check(
    await eventually(() => A1.vault.text('Travel/Route.md') === 'route\nby the coast\n', 15_000),
    'online again, the note written offline is sent without being opened',
    A1.vault.text('Travel/Route.md')
  )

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
  const worker = await fetch(`${base}/s/sw.js`)
  check(
    worker.status === 200 && (worker.headers.get('content-type') ?? '').startsWith('text/javascript') && Boolean(worker.headers.get('content-security-policy')),
    'the service worker is served as a script, under the same headers, where its scope is the page'
  )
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
