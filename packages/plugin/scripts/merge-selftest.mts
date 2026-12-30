// Unit checks for the code paths that can lose a user's text or expose it: the
// merge logic and the encryption; and asking a server whether it can be used.
// No server, no DOM, no Obsidian.
//
//   npm run test:merge -w @mycel/plugin
import * as Y from 'yjs'
import {
  API,
  CONTENT_FIELD,
  PROTOCOL_VERSION,
  applyTextEdits,
  canvasShown,
  mergeCanvas,
  sameCanvas,
  savedTime,
  splitLines,
  textEdits,
  threeWayMerge
} from '@mycel/shared'
import * as e2e from '@mycel/shared/crypto'
import { hashWasmArgon2id } from '../src/account/argon2.js'
import { AttachmentIndex } from '../src/sync/AttachmentIndex.js'
import { Replay } from '../src/history/RoomHistory.js'
import { additiveEdits, baselessMerge, reconcile } from '../src/sync/Reconciler.js'
import { idsAt, linksIn, linksNear, touchedBy, touches } from '../src/share/links.js'
import { HELD, mergeBases, versionStep, versionsHeld } from '../src/share/sharedVersion.js'
import { besides, numbered, renameInRounds } from '../src/sync/renames.js'
import { deletedVaultVerdict, parseDeletedVault } from '../src/account/deletedVault.js'
import { logEntries } from '../src/log.js'

const failures: string[] = []

function check(ok: boolean, label: string, detail?: unknown): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${label}`)
  if (!ok) {
    failures.push(label)
    if (detail !== undefined) console.log('      got:', JSON.stringify(detail))
  }
}

function applyToText(source: string, target: string): string {
  const doc = new Y.Doc()
  const ytext = doc.getText(CONTENT_FIELD)
  ytext.insert(0, source)
  doc.transact(() => applyTextEdits(ytext, textEdits(source, target)))
  const result = ytext.toString()
  doc.destroy()
  return result
}

// --- textEdits ---------------------------------------------------------------

check(textEdits('same', 'same').length === 0, 'identical text produces no edits')
check(applyToText('', 'hello') === 'hello', 'edits can fill an empty document')
check(applyToText('hello', '') === '', 'edits can empty a document')
check(
  applyToText('line1\nline2\nline3\n', 'line1\nline2\nline3\n') === 'line1\nline2\nline3\n',
  'unchanged multi-line text survives'
)
check(
  applyToText('a\nb\nc\n', 'a\nb\nX\nc\n') === 'a\nb\nX\nc\n',
  'inserting a line in the middle'
)
check(applyToText('a\nb\nc\n', 'a\nc\n') === 'a\nc\n', 'deleting a line in the middle')

// The scenario the user asked about: a blank line inserted offline must not
// make everything below it look new.
{
  const before = 'alpha\nbravo\ncharlie\ndelta\n'
  const after = 'alpha\nbravo\n\ncharlie\ndelta\n'
  const edits = textEdits(before, after)
  const touched = edits.reduce((sum, edit) => sum + (edit.to - edit.from) + edit.insert.length, 0)
  check(applyToText(before, after) === after, 'blank line inserted mid-document')
  check(touched <= 2, 'a blank line touches one character, not the rest of the note', edits)
}

// Yjs must see a minimal edit, so a concurrent change further down survives.
{
  const doc = new Y.Doc()
  const ytext = doc.getText(CONTENT_FIELD)
  ytext.insert(0, 'alpha\nbravo\ncharlie\n')
  const remote = new Y.Doc()
  Y.applyUpdate(remote, Y.encodeStateAsUpdate(doc))
  const remoteText = remote.getText(CONTENT_FIELD)

  // One side adds a blank line near the top, the other edits the last line.
  doc.transact(() => applyTextEdits(ytext, textEdits(ytext.toString(), 'alpha\n\nbravo\ncharlie\n')))
  remote.transact(() => remoteText.insert(remoteText.toString().indexOf('charlie') + 7, ' EDITED'))

  Y.applyUpdate(doc, Y.encodeStateAsUpdate(remote))
  Y.applyUpdate(remote, Y.encodeStateAsUpdate(doc))
  check(ytext.toString() === remoteText.toString(), 'both sides converge')
  check(ytext.toString().includes('EDITED'), 'a concurrent edit below the insertion survives')
  check(ytext.toString().includes('alpha\n\nbravo'), 'the inserted blank line survives')
  check(
    (ytext.toString().match(/charlie/g) ?? []).length === 1,
    'nothing was duplicated',
    ytext.toString()
  )
  doc.destroy()
  remote.destroy()
}

// --- threeWayMerge -----------------------------------------------------------

{
  const base = 'one\ntwo\nthree\n'
  const local = 'one\ntwo\nthree\nfour\n'
  const remote = 'zero\none\ntwo\nthree\n'
  const merged = threeWayMerge(base, local, remote)
  check(merged.conflicts === 0, 'edits in different places do not conflict')
  check(merged.text === 'zero\none\ntwo\nthree\nfour\n', 'both edits are kept', merged.text)
}

{
  const base = 'one\ntwo\nthree\n'
  const merged = threeWayMerge(base, 'one\nLOCAL\nthree\n', 'one\nREMOTE\nthree\n')
  check(merged.conflicts === 1, 'edits to the same line conflict')
  check(merged.text.includes('LOCAL') && merged.text.includes('REMOTE'), 'both versions are kept')
}

// Lines both sides added at the same place (1.1.5): which comes first nobody decided.
{
  const merge = (base: string, local: string, remote: string): string => {
    const merged = threeWayMerge(base, local, remote, { markers: false })
    return `${merged.conflicts}:${merged.text}`
  }
  check(merge('a\n', 'a\nX', 'a\nY') === '1:a\nX\nY', 'a line added at the end on both sides, neither with its break: two lines, a conflict - not "XY"', merge('a\n', 'a\nX', 'a\nY'))
  check(merge('a\n', 'a\nX\n', 'a\nY\n') === '1:a\nX\nY\n', 'with their breaks the same: both lines, one under the other, a conflict', merge('a\n', 'a\nX\n', 'a\nY\n'))
  check(merge('', 'X', 'Y') === '1:X\nY', 'an empty base: both lines, a conflict', merge('', 'X', 'Y'))
  check(merge('a\nb', 'a\nb\nX', 'a\nb\nY') === '1:a\nb\nX\nY', 'the last line without its break, a line added after it on both sides: that line once, not twice', merge('a\nb', 'a\nb\nX', 'a\nb\nY'))
  check(
    merge('a\nb\nc\n', 'a\nX\nb\nc\nL\n', 'a\nX\nb\nc\nR\n') === '1:a\nX\nb\nc\nL\nR\n',
    'the same line added at the same place on both sides is there once, and is no conflict',
    merge('a\nb\nc\n', 'a\nX\nb\nc\nL\n', 'a\nX\nb\nc\nR\n')
  )
  check(merge('a', 'a\nX', 'b') === '0:b\nX', 'a line added after a last line without its break, that line changed on the other side: both, no conflict', merge('a', 'a\nX', 'b'))
  check(merge('a\nb', 'a\nb\n', 'a\nc') === '0:a\nc\n', 'a break added at the end on one side, the last line changed on the other: both taken', merge('a\nb', 'a\nb\n', 'a\nc'))
  check(merge('a\nb\n', 'a\nX\nb\n', 'a\nB\n') === '0:a\nX\nB\n', 'a line added before a line the other side changed: both, no conflict', merge('a\nb\n', 'a\nX\nb\n', 'a\nB\n'))
  check(merge('a\nb\n', 'a\nb', 'a\nb\nc\n') === '0:a\nb\nc', 'a break taken away at the end on one side, a line added on the other: the line, and no break after it', merge('a\nb\n', 'a\nb', 'a\nb\nc\n'))
  const marked = threeWayMerge('a\n', 'a\nX', 'a\nY')
  check(marked.conflicts === 1 && marked.text === 'a\n<<<<<<< local\nX\n=======\nY\n>>>>>>> remote', 'in markers when asked for them', marked.text)
  const outcome = reconcile({ base: 'Shopping\n', local: 'Shopping\n- milk', remote: 'Shopping\n- bread', pristine: false })
  check(
    outcome.kind === 'merge' && outcome.conflicts === 1 && outcome.text === 'Shopping\n- milk\n- bread',
    'a note: a line added at its end here and on another device is a conflict - the note goes to "Compare versions" and the Time Machine marks it',
    outcome
  )
}

{
  // A deletion on one side, an untouched document on the other.
  const base = 'one\ntwo\nthree\n'
  const merged = threeWayMerge(base, 'one\nthree\n', base)
  check(merged.text === 'one\nthree\n', 'a local deletion is honoured when remote did not change')
}

{
  // The regression that started all of this: both sides edited while
  // disconnected, nothing may be silently dropped.
  const base = 'shared\n'
  const merged = threeWayMerge(base, 'shared\nfrom device A\n', 'shared\nfrom device B\n')
  check(
    merged.text.includes('from device A') && merged.text.includes('from device B'),
    'offline edits on two devices both survive',
    merged.text
  )
}

// --- reconcile ---------------------------------------------------------------

check(reconcile({ base: 'x', local: 'x', remote: 'x', pristine: false }).kind === 'agree', 'agree')
check(
  reconcile({ base: null, local: 'note', remote: '', pristine: true }).kind === 'seed',
  'a document that never carried anything is seeded'
)
check(
  reconcile({ base: 'note', local: 'note', remote: '', pristine: true }).kind === 'seed',
  'also where the device knew the note: a server and a local store both lost do not empty the file'
)
check(
  reconcile({ base: 'note', local: 'note', remote: '', pristine: false }).kind === 'adopt-remote',
  'a note emptied elsewhere empties the untouched file'
)
{
  const emptied = reconcile({ base: null, local: 'note', remote: '', pristine: false })
  check(
    emptied.kind === 'merge' && emptied.additiveOnly && emptied.text === 'note',
    'without a base an emptied note gets the text back, never an empty file',
    emptied
  )
}
check(
  reconcile({ base: 'x', local: 'x', remote: 'y', pristine: false }).kind === 'adopt-remote',
  'an untouched file adopts the document'
)
check(
  reconcile({ base: 'x', local: 'y', remote: 'x', pristine: false }).kind === 'adopt-local',
  'an untouched document adopts the file'
)

{
  // The joining window says before merging what a merge without a base makes of each note (0.9.22).
  const cases: Array<[string, string, 'server' | 'here' | 'both']> = [
    ['a\n', 'a\nb\n', 'server'],
    ['a\nb\n', 'a\n', 'here'],
    ['a\nmine\nc\n', 'a\ntheirs\nc\n', 'both'],
    ['', 'a\n', 'server'],
    ['a\n', '', 'here'],
    ['x\ny\n', 'y\nz\n', 'both']
  ]
  const told = cases.map(([local, remote, expected]) => {
    const said = baselessMerge(local, remote)
    const done = reconcile({ base: null, local, remote, pristine: false })
    const text = done.kind === 'merge' ? done.text : done.kind === 'adopt-remote' ? remote : local
    return { local, remote, expected, holds: said.holds, same: said.text === text }
  })
  check(
    told.every((each) => each.holds === each.expected && each.same),
    'what the joining window says a merge without a base makes of a note is what it makes',
    told
  )
}

{
  // Without a base the reconcile must never delete: "missing here" and "added
  // there" are indistinguishable.
  const outcome = reconcile({
    base: null,
    local: 'kept\nlocal only\n',
    remote: 'kept\nremote only\n',
    pristine: false
  })
  check(outcome.kind === 'merge', 'no base still merges')
  if (outcome.kind === 'merge') {
    check(outcome.additiveOnly, 'the merge is flagged as additive')
    check(
      outcome.text.includes('local only') && outcome.text.includes('remote only'),
      'both sides survive without a base',
      outcome.text
    )
  }
  check(
    additiveEdits('kept\nremote only\n', 'kept\nlocal only\n').every((edit) => edit.to === edit.from),
    'additive edits never delete'
  )
}

{
  // A base, and both sides changed the same line: both stay, one after the other, never in markers - the note
  // goes into "Compare versions" as one merged without a base does (0.9.29). What only one side did still holds.
  const outcome = reconcile({
    base: 'one\ntwo\nthree\nfour\n',
    local: 'one\nTWO here\nthree\n',
    remote: 'one\nTWO there\nthree\nfour\n',
    pristine: false
  })
  check(
    outcome.kind === 'merge' &&
      outcome.conflicts === 1 &&
      !outcome.text.includes('<<<<<<<') &&
      outcome.text.includes('TWO here') &&
      outcome.text.includes('TWO there') &&
      !outcome.text.includes('four'),
    'a conflict keeps both sides without markers, and a line deleted on one side stays deleted',
    outcome
  )
}

// --- document identity -------------------------------------------------------

{
  const { stableDocId } = await import('../src/sync/VaultIndex.js')
  const { matchesGlob } = await import('../src/sync/glob.js')

  // Two devices adopting the same note before either has seen the other's
  // index must arrive at the same id. Random ids per device produced two
  // documents for one file, and both sides then synced past each other.
  const a = await stableDocId('vault-1', 'Notes/Test.md')
  const b = await stableDocId('vault-1', 'Notes/Test.md')
  check(a === b, 'the same vault and path always give the same document id')
  check(a.length === 32, 'the document id is a 128-bit hex string', a)
  check(
    (await stableDocId('vault-1', 'Notes/Other.md')) !== a,
    'different paths give different ids'
  )
  check((await stableDocId('vault-2', 'Notes/Test.md')) !== a, 'different vaults give different ids')
  check(
    (await stableDocId('vault-1', 'Notes/Test.md', 0)) === a,
    'generation 0 keeps the ids existing notes already have'
  )
  check(
    (await stableDocId('vault-1', 'Notes/Test.md', 1)) !== a &&
      (await stableDocId('vault-1', 'Notes/Test.md', 1)) === (await stableDocId('vault-1', 'Notes/Test.md', 1)),
    'a later generation is a different id, and still derived'
  )

  // A new note at a path whose id is taken - by a renamed or a deleted note -
  // gets a document of its own, the same one on every device.
  {
    const { VaultIndex } = await import('../src/sync/VaultIndex.js')
    const index = new VaultIndex('vault-1')
    const first = await index.ensure('Untitled.md')
    index.rename(first, 'Renamed.md')
    const second = await index.ensure('Untitled.md')
    check(second !== first, 'a new note does not take the id of a renamed one')
    index.markDeleted(second)
    const third = await index.ensure('Untitled.md')
    check(third !== first && third !== second, 'nor the id of a deleted one')
    const other = new VaultIndex('vault-1')
    other.adopt(first, 'Renamed.md')
    other.markDeleted((await other.ensure('Untitled.md')) as string)
    check((await other.ensure('Untitled.md')) === third, 'and another device with the same index derives the same id')
    index.destroy()
    other.destroy()
  }

  check(matchesGlob('Private/Secret.md', 'Private/**'), 'glob: ** matches across segments')
  check(matchesGlob('Notes/a.md', 'Notes/*.md'), 'glob: * matches inside a segment')
  check(!matchesGlob('Notes/sub/a.md', 'Notes/*.md'), 'glob: * does not cross a separator')
  check(!matchesGlob('Public/Secret.md', 'Private/**'), 'glob: unrelated paths do not match')

  const { excludedBy } = await import('../src/sync/glob.js')
  const groups = excludedBy(
    ['Private/b.md', 'Notes/x.png', 'Private/a.png', 'Public/c.md', 'Notes/y.md'],
    ['Private/**', '', 'Notes/*', '**/*.md', 'Archive/**']
  )
  check(
    JSON.stringify(groups) ===
      JSON.stringify([
        { pattern: 'Private/**', paths: ['Private/a.png', 'Private/b.md'] },
        { pattern: 'Notes/*', paths: ['Notes/x.png', 'Notes/y.md'] },
        { pattern: '**/*.md', paths: ['Public/c.md'] }
      ]),
    'excluded files: grouped by the first exclusion that matches, in its order, empty ones left out'
  )
}

// --- splitLines --------------------------------------------------------------

check(splitLines('a\nb').join('') === 'a\nb', 'splitLines round-trips without a trailing newline')
check(splitLines('a\nb\n').join('') === 'a\nb\n', 'splitLines round-trips with a trailing newline')
check(splitLines('').length === 0, 'splitLines on empty text')

// --- encryption ----------------------------------------------------------------

async function rejects(task: () => Promise<unknown>): Promise<boolean> {
  try {
    await task()
    return false
  } catch {
    return true
  }
}

{
  const { utf8, fromUtf8, toBase64, fromBase64, randomBytes } = e2e
  const sample = randomBytes(300)
  check(
    fromBase64(toBase64(sample)).every((byte, index) => byte === sample[index]) && fromUtf8(utf8('äöü ✓')) === 'äöü ✓',
    'base64 and utf8 round-trip'
  )

  const secret = randomBytes(32)
  const a = e2e.toHex(await e2e.hkdf(secret, 'one'))
  check(a === e2e.toHex(await e2e.hkdf(secret, 'one')), 'HKDF is deterministic')
  check(a !== e2e.toHex(await e2e.hkdf(secret, 'two')), 'and separates by purpose')

  const key = await e2e.aesKey(randomBytes(32))
  const sealed = await e2e.encrypt(key, utf8('the note'), 'doc:x#0')
  check(fromUtf8(await e2e.decrypt(key, sealed, 'doc:x#0')) === 'the note', 'AES-GCM round-trips')
  check(await rejects(() => e2e.decrypt(key, sealed, 'doc:y#0')), 'a frame moved to another room does not open')
  const tampered = new Uint8Array(sealed)
  tampered[tampered.length - 1] ^= 1
  check(await rejects(() => e2e.decrypt(key, tampered, 'doc:x#0')), 'a changed byte does not open')
  check(
    e2e.toHex(await e2e.encrypt(key, utf8('same'), 'a')) !== e2e.toHex(await e2e.encrypt(key, utf8('same'), 'a')),
    'the same text encrypts differently every time'
  )

  const master = randomBytes(32)
  const wrapped = await e2e.wrapSecret(master, secret, 'vault')
  check(e2e.toHex(await e2e.unwrapSecret(master, wrapped, 'vault')) === e2e.toHex(secret), 'wrapping round-trips')
  check(await rejects(() => e2e.unwrapSecret(master, wrapped, 'private-key')), 'a wrapped secret opens only for its purpose')
  check(await rejects(() => e2e.unwrapSecret(randomBytes(32), wrapped, 'vault')), 'and only under its master key')

  const alice = await e2e.generateIdentity()
  const bob = await e2e.generateIdentity()
  const alicePrivate = await e2e.importPrivateKey(alice.privateKey)
  const bobPrivate = await e2e.importPrivateKey(bob.privateKey)
  const box = await e2e.seal(alice.publicKey, secret, 'epoch:doc:x#1')
  check(
    e2e.toHex(await e2e.unseal(alicePrivate, alice.publicKey, box, 'epoch:doc:x#1')) === e2e.toHex(secret),
    'a sealed key opens for its recipient'
  )
  check(await rejects(() => e2e.unseal(bobPrivate, bob.publicKey, box, 'epoch:doc:x#1')), 'and for nobody else')
  check(await rejects(() => e2e.unseal(alicePrivate, alice.publicKey, box, 'epoch:doc:x#2')), 'and only as what it was sealed for')

  // Signing keys: the owner signs what it seals.
  {
    const owner = await e2e.generateSigningKeys()
    const ownerSigning = await e2e.importSigningKey(owner.privateKey)
    const aliceId = 'a'.repeat(32)
    const ownerId = 'b'.repeat(32)
    const signed = await e2e.signSealed(ownerSigning, ownerId, 'doc:x', 1, aliceId, box)
    const parts = e2e.splitSealed(signed)
    check(parts?.sealed === box && parts.signer === ownerId, 'a signed sealed key names its sealer')
    check(parts !== null && (await e2e.verifySealed(owner.publicKey, 'doc:x', 1, aliceId, parts)), "and the owner's signature holds")
    check(
      parts !== null &&
        !(await e2e.verifySealed(owner.publicKey, 'doc:x', 2, aliceId, parts)) &&
        !(await e2e.verifySealed(owner.publicKey, 'doc:y', 1, aliceId, parts)) &&
        !(await e2e.verifySealed(owner.publicKey, 'doc:x', 1, ownerId, parts)),
      'for that room, that epoch and that recipient only'
    )
    const other = await e2e.generateSigningKeys()
    check(parts !== null && !(await e2e.verifySealed(other.publicKey, 'doc:x', 1, aliceId, parts)), "nobody else's key makes it hold")
    const swapped = e2e.splitSealed(`${await e2e.seal(alice.publicKey, randomBytes(32), 'epoch:doc:x#1')}.${ownerId}.${parts?.signature ?? ''}`)
    check(swapped !== null && !(await e2e.verifySealed(owner.publicKey, 'doc:x', 1, aliceId, swapped)), 'a box swapped under the signature is caught')
    check(e2e.splitSealed(box) === null, 'a key sealed without a signature is told apart')

    // An identity is both keys: a code's fingerprint covers the signing key too.
    const signing = await e2e.generateSigningKeys()
    const identity = await e2e.identityFingerprint(aliceId, alice.publicKey, signing.publicKey)
    check(
      e2e.toHex(identity) === e2e.toHex(await e2e.identityFingerprint(aliceId, alice.publicKey, signing.publicKey)) &&
        e2e.toHex(identity) !== e2e.toHex(await e2e.identityFingerprint(aliceId, alice.publicKey, other.publicKey)) &&
        e2e.toHex(identity) !== e2e.toHex(await e2e.identityFingerprint(aliceId, bob.publicKey, signing.publicKey)),
      "an identity's fingerprint changes with either of its keys"
    )
    // And with the account: a server naming another contact as a code's creator is caught.
    check(
      e2e.toHex(identity) !== e2e.toHex(await e2e.identityFingerprint(ownerId, alice.publicKey, signing.publicKey)),
      "an identity's fingerprint changes with its account id"
    )

    // Signed frames: the author signs inside the encryption; a writer carries the owner's certificate.
    const update = utf8('a change')
    const byOwner = e2e.unpackFrame(await e2e.packSignedFrame(ownerSigning, 'doc:x', 3, ownerId, null, 1_790_000_000_000, update)) as e2e.OpenedFrame
    check(
      byOwner.author === ownerId && byOwner.cert === null && byOwner.authorTs === 1_790_000_000_000 && e2e.toHex(byOwner.update) === e2e.toHex(update),
      'a signed frame names its author and keeps clock and change'
    )
    check(await e2e.verifyFrame(owner.publicKey, 'doc:x', 3, byOwner), "the owner's frame holds under the owner's key")
    check(
      !(await e2e.verifyFrame(owner.publicKey, 'doc:x', 4, byOwner)) && !(await e2e.verifyFrame(owner.publicKey, 'doc:y', 3, byOwner)),
      'in that room and epoch only'
    )
    check(!(await e2e.verifyFrame(owner.publicKey, 'doc:x', 3, { ...byOwner, update: utf8('another change') })), 'and with that change only')
    const writer = await e2e.generateSigningKeys()
    const writerSigning = await e2e.importSigningKey(writer.privateKey)
    const certSignature = e2e.fromBase64(await e2e.signWriterCert(ownerSigning, 'doc:x', 3, aliceId, writer.publicKey))
    const cert = { signingKey: writer.publicKey, signature: certSignature }
    const byWriter = e2e.unpackFrame(await e2e.packSignedFrame(writerSigning, 'doc:x', 3, aliceId, cert, 1, update)) as e2e.OpenedFrame
    check(
      byWriter.cert !== null &&
        (await e2e.verifyWriterCert(owner.publicKey, 'doc:x', 3, aliceId, byWriter.cert)) &&
        (await e2e.verifyFrame(writer.publicKey, 'doc:x', 3, byWriter)),
      "a writer's frame carries the owner's certificate, and holds under the key it names"
    )
    check(!(await e2e.verifyFrame(writer.publicKey, 'doc:x', 3, { ...byWriter, author: ownerId })), 'and as its author only')
    check(
      !(await e2e.verifyWriterCert(owner.publicKey, 'doc:x', 4, aliceId, cert)) &&
        !(await e2e.verifyWriterCert(owner.publicKey, 'doc:x', 3, ownerId, cert)) &&
        !(await e2e.verifyWriterCert(owner.publicKey, 'doc:x', 3, aliceId, { ...cert, signingKey: other.publicKey })),
      'a certificate is for that writer, that key and that epoch only'
    )
    const plain = new Uint8Array(9 + update.length)
    plain.set(update, 9)
    plain[0] = 1
    check(
      e2e.unpackFrame(plain.subarray(0, 40)) === null && e2e.unpackFrame(new Uint8Array(9 + update.length)) === null,
      'a frame without a signature is no frame'
    )
    const flagged = await e2e.packSignedFrame(ownerSigning, 'doc:x', 3, ownerId, null, 1, update)
    flagged[9 + 16] = 1
    check(e2e.unpackFrame(flagged.subarray(0, 9 + 16 + 1 + 64 + 65)) === null, 'nor one cut short behind its certificate')

    // The one rule every device and the backup server apply to what they read (`frameVerdict`).
    const verdict = (frame: e2e.OpenedFrame, kind: 'frame' | 'snapshot' = 'frame', tie: { folder: string; epoch: number } | null = null, room = 'doc:x', ownerKey: e2e.Bytes | null = owner.publicKey) =>
      e2e.frameVerdict(ownerKey, ownerId, room, 3, tie, kind, frame)
    check(
      (await verdict(byOwner)) === 'ok' && (await verdict(byOwner, 'snapshot')) === 'ok' && (await verdict(byWriter)) === 'ok',
      "the rule takes the owner's frames and snapshots, and a certified writer's frames"
    )
    check((await verdict(byWriter, 'snapshot')) === 'forged', 'but no snapshot of anyone but the owner')
    check((await verdict({ ...byWriter, cert: null })) === 'forged', 'nor a frame of anyone else without a certificate')
    check((await verdict({ ...byOwner, author: aliceId })) === 'forged', "nor one signed by the owner's key in someone else's name")
    check((await verdict(byWriter, 'frame', null, 'doc:y')) === 'forged', 'nor a writer certified for another room')
    check((await verdict(byOwner, 'frame', null, 'doc:x', null)) === 'unknown', "and says nothing while the owner's key is not known here")
    // A writer certified for a shared folder's epoch writes in the notes of that folder epoch.
    const folderCert = { signingKey: writer.publicKey, signature: e2e.fromBase64(await e2e.signWriterCert(ownerSigning, 'fld:f1', 2, aliceId, writer.publicKey)) }
    const byFolderWriter = e2e.unpackFrame(await e2e.packSignedFrame(writerSigning, 'doc:x', 3, aliceId, folderCert, 1, update)) as e2e.OpenedFrame
    check(
      (await verdict(byFolderWriter, 'frame', { folder: 'f1', epoch: 2 })) === 'ok' &&
        (await verdict(byFolderWriter)) === 'forged' &&
        (await verdict(byFolderWriter, 'frame', { folder: 'f1', epoch: 3 })) === 'forged',
      "a folder's writer writes in a note of the folder epoch it is tied to, and only there"
    )
  }

  const vaultKey = randomBytes(32)
  const id = await e2e.deriveDocId(vaultKey, 'Notes/Plan.md', 0)
  check(id === (await e2e.deriveDocId(vaultKey, 'Notes/Plan.md', 0)) && /^[0-9a-f]{32}$/.test(id), 'note ids are derived, 128-bit hex')
  check(id !== (await e2e.deriveDocId(randomBytes(32), 'Notes/Plan.md', 0)), 'and depend on the vault key')
  check(id !== (await e2e.deriveDocId(vaultKey, 'Notes/Plan.md', 1)), 'and on the generation')
  check(
    e2e.toHex(await e2e.vaultKeys.doc(vaultKey, id, 0)) !== e2e.toHex(await e2e.vaultKeys.doc(vaultKey, id, 1)),
    'every epoch of a note has its own key'
  )

  // Shared folders: one key per folder epoch opens every note in it.
  const folderId = await e2e.deriveFolderId(vaultKey, 'Projects/X', 0)
  check(
    /^[0-9a-f]{32}$/.test(folderId) &&
      folderId === (await e2e.deriveFolderId(vaultKey, 'Projects/X', 0)) &&
      folderId !== (await e2e.deriveFolderId(vaultKey, 'Projects/X', 1)) &&
      folderId !== (await e2e.deriveDocId(vaultKey, 'Projects/X', 0)),
    "a folder's id is derived like a note's, under a label of its own"
  )
  const f0 = await e2e.vaultKeys.folder(vaultKey, folderId, 0)
  const f1 = await e2e.vaultKeys.folder(vaultKey, folderId, 1)
  check(e2e.toHex(f0) !== e2e.toHex(f1), 'every folder epoch has its own key')
  check(
    e2e.toHex(await e2e.folderKeys.doc(f0, id, 3)) === e2e.toHex(await e2e.folderKeys.doc(f0, id, 3)) &&
      e2e.toHex(await e2e.folderKeys.doc(f0, id, 3)) !== e2e.toHex(await e2e.folderKeys.doc(f1, id, 3)) &&
      e2e.toHex(await e2e.folderKeys.doc(f0, id, 3)) !== e2e.toHex(await e2e.vaultKeys.doc(vaultKey, id, 3)),
    "a note's key in the folder comes from the folder's key, not the vault's"
  )
  check(
    e2e.toHex(await e2e.folderKeys.room(f0)) !== e2e.toHex(f0) && e2e.toHex(await e2e.folderKeys.ids(f0)) !== e2e.toHex(await e2e.folderKeys.room(f0)),
    "the folder room and the ids take keys of their own from it"
  )
  const inFolder = await e2e.deriveDocId(await e2e.folderKeys.ids(f0), 'Plan.md', 0)
  check(
    inFolder === (await e2e.deriveDocId(await e2e.folderKeys.ids(await e2e.vaultKeys.folder(vaultKey, folderId, 0)), 'Plan.md', 0)) &&
      inFolder !== (await e2e.deriveDocId(await e2e.folderKeys.ids(f1), 'Plan.md', 0)),
    'everyone in a folder derives the same id for a new note, and a later epoch another'
  )
  const { tiesAscend } = await import('@mycel/shared')
  const tie = (folder: string, epoch: number): { folder: string; epoch: number } => ({ folder, epoch })
  check(
    tiesAscend({ '1': tie('a', 0), '2': tie('a', 1), '3': tie('a', 1), '5': tie('b', 0), '6': tie('a', 4) }) && tiesAscend({}),
    'ties that never go back within a folder are taken, moving between folders included'
  )
  check(
    !tiesAscend({ '1': tie('a', 2), '2': tie('a', 1) }) && !tiesAscend({ '1': tie('a', 0.5) }),
    'a later note epoch tied to an earlier epoch of the same folder is not'
  )

  // The salt: derived, not stored - from the server's id and the name.
  const salt = await e2e.accountSalt('server-a', 'Anna')
  check(e2e.toHex(salt) === e2e.toHex(await e2e.accountSalt('server-a', '  anna ')), 'a name is the same account however it is typed')
  check(e2e.toHex(salt) !== e2e.toHex(await e2e.accountSalt('server-b', 'anna')), 'another server gives another salt')
  check(e2e.toHex(salt) !== e2e.toHex(await e2e.accountSalt('server-a', 'ben')), 'and so does another name')

  const version = e2e.CURRENT_KDF_VERSION
  check((e2e.KDF_VERSIONS[version]?.memoryKiB ?? 0) >= 65_536, 'Argon2id runs with at least 64 MiB')
  const first = await e2e.derivePasswordKeys('correct horse', salt, version, hashWasmArgon2id)
  const again = await e2e.derivePasswordKeys('correct horse', salt, version, hashWasmArgon2id)
  const other = await e2e.derivePasswordKeys('correct horsf', salt, version, hashWasmArgon2id)
  const elsewhere = await e2e.derivePasswordKeys('correct horse', await e2e.accountSalt('server-a', 'ben'), version, hashWasmArgon2id)
  check(e2e.toHex(first.masterKey) === e2e.toHex(again.masterKey), 'a password gives the same keys every time')
  check(e2e.toHex(first.loginKey) !== e2e.toHex(first.masterKey), 'what logs in is not what decrypts')
  check(e2e.toHex(first.masterKey) !== e2e.toHex(other.masterKey), 'and a different password gives different keys')
  check(e2e.toHex(first.loginKey) !== e2e.toHex(elsewhere.loginKey), 'the same password under another name is another account')

  // Vaults: ids and names from the account secret.
  const accountSecret = e2e.randomBytes(32)
  check(
    (await e2e.accountKeys.vaultId(accountSecret, 'Notes')) === (await e2e.accountKeys.vaultId(accountSecret, ' Notes ')) &&
      (await e2e.accountKeys.vaultId(accountSecret, 'Notes')) !== (await e2e.accountKeys.vaultId(e2e.randomBytes(32), 'Notes')),
    "a vault's id follows from the account secret and its name, and means nothing without the secret"
  )
}

// --- blobs: the encrypted content of attachments ---------------------------------------
{
  const { BLOB_CHUNK_BYTES, BLOB_CHUNK_OVERHEAD, blobChunkCount } = await import('@mycel/shared')
  const vaultKey = e2e.randomBytes(32)
  const fileId = await e2e.deriveFileId(vaultKey, 'Assets/diagram.png', 0)
  check(
    fileId === (await e2e.deriveFileId(vaultKey, 'Assets/diagram.png', 0)) &&
      fileId !== (await e2e.deriveFileId(vaultKey, 'Assets/diagram.png', 1)) &&
      fileId !== (await e2e.deriveDocId(vaultKey, 'Assets/diagram.png', 0)),
    "a file's id is derived like a note's, under a label of its own"
  )

  // WebCrypto hands out at most 64 KiB of randomness at a time.
  const data = new Uint8Array(BLOB_CHUNK_BYTES * 2 + 1234).map((_byte, index) => (index * 31 + 7) & 255)
  const hash = await e2e.contentHash(data)
  const idKey = await e2e.vaultKeys.blobId(vaultKey)
  const blobId = await e2e.blobIdFor(idKey, hash)
  check(
    /^[0-9a-f]{32}$/.test(blobId) && blobId === (await e2e.blobIdFor(idKey, hash)) && blobId !== (await e2e.blobIdFor(await e2e.vaultKeys.blobId(e2e.randomBytes(32)), hash)),
    'a blob is named after its content, under a key of the vault'
  )
  check(blobId !== hash.slice(0, 32), "and the name is not the content's plain hash, which the server could look up")

  const key = await e2e.aesKey(await e2e.vaultKeys.blob(vaultKey, blobId))
  const chunks = await e2e.encryptBlob(key, data, blobId)
  check(
    chunks.length === 3 && blobChunkCount(data.length) === 3 && chunks[0]?.length === BLOB_CHUNK_BYTES + BLOB_CHUNK_OVERHEAD && chunks[2]?.length === 1234 + BLOB_CHUNK_OVERHEAD,
    'a file is encrypted in chunks of a fixed size, the last one shorter',
    chunks.map((chunk) => chunk.length)
  )
  const back = await e2e.decryptBlob(key, chunks, blobId)
  check(back.length === data.length && (await e2e.contentHash(back)) === hash, 'and decrypts to the same bytes')
  check(await rejects(() => e2e.decryptBlob(key, [chunks[1], chunks[0], chunks[2]] as Uint8Array[], blobId)), 'chunks in another order do not open')
  check(await rejects(() => e2e.decryptBlob(key, chunks.slice(0, 2), blobId)), 'nor with the last chunk dropped')
  check(await rejects(() => e2e.decryptBlob(key, [chunks[0], chunks[2]] as Uint8Array[], blobId)), 'nor with one in the middle dropped')
  const otherId = `${blobId.slice(0, 31)}${blobId.endsWith('0') ? '1' : '0'}`
  check(await rejects(() => e2e.decryptBlob(key, chunks, otherId)), 'nor under the name of another blob')
  const empty = await e2e.encryptBlob(key, new Uint8Array(0), blobId)
  check(empty.length === 1 && (await e2e.decryptBlob(key, empty, blobId)).length === 0, 'an empty file is one empty chunk')
}

// --- seeding an empty document from its file ------------------------------------------
{
  const { seedUpdate } = await import('../src/sync/seed.js')
  const textOf = (...updates: Uint8Array[]): Y.Doc => {
    const doc = new Y.Doc()
    for (const update of updates) Y.applyUpdate(doc, update)
    return doc
  }
  const note = 'a note from before the plugin\n'
  const one = textOf(seedUpdate('doc-1', note), seedUpdate('doc-1', note))
  check(one.getText(CONTENT_FIELD).toString() === note, 'two devices seeding the same text leave it there once')
  const both = textOf(seedUpdate('doc-1', note), seedUpdate('doc-1', 'another text\n')).getText(CONTENT_FIELD).toString()
  check(both.includes(note) && both.includes('another text\n'), 'different texts are both kept', both)
  const again = textOf(seedUpdate('doc-1', note))
  again.getText(CONTENT_FIELD).delete(0, note.length)
  Y.applyUpdate(again, seedUpdate('doc-1', note))
  check(again.getText(CONTENT_FIELD).length === 0, 'a seed deleted since does nothing when applied again - hence the fallback in DocStore')
}

// --- the recovery code --------------------------------------------------------------------
{
  // Fixed, so whether every typo is caught does not depend on the draw.
  const secret = new Uint8Array(Array.from({ length: 16 }, (_, index) => (index * 37 + 11) & 255))
  const code = await e2e.encodeRecoveryCode(secret)
  check(/^([0-9A-HJKMNP-TV-Z]{5}-){5}[0-9A-HJKMNP-TV-Z]{5}$/.test(code), 'a recovery code is six groups of five characters', code)
  check(e2e.toHex((await e2e.decodeRecoveryCode(code)) ?? new Uint8Array()) === e2e.toHex(secret), 'and reads back as its secret')
  check(
    e2e.toHex((await e2e.decodeRecoveryCode(code.toLowerCase().replace(/-/g, ' ').replace(/1/g, 'l').replace(/0/g, 'o'))) ?? new Uint8Array()) ===
      e2e.toHex(secret),
    'typed in lower case, with spaces, l for 1 and o for 0 too'
  )
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
  const plain = code.replace(/-/g, '')
  let typos = 0
  let missed = 0
  for (let position = 0; position < plain.length; position += 1) {
    for (const char of alphabet) {
      if (char === plain[position]) continue
      typos += 1
      if ((await e2e.decodeRecoveryCode(plain.slice(0, position) + char + plain.slice(position + 1))) !== null) missed += 1
    }
  }
  check(missed === 0, `every single-character typo is caught (${typos} tried)`, { missed })
  check(
    (await e2e.decodeRecoveryCode(plain.slice(1))) === null && (await e2e.decodeRecoveryCode(`${plain}A`)) === null,
    'so is a character left out or one too many'
  )
  check((await e2e.decodeRecoveryCode('not a code')) === null, 'and anything else is no code')
  const keys = await e2e.recoveryKeys(secret)
  const password = await e2e.derivePasswordKeys('x'.repeat(12), new Uint8Array(16), 1, async (_p, _s, params) => new Uint8Array(params.hashLength).fill(7))
  check(
    new Set([keys.recoveryKey, keys.wrapKey, password.loginKey, password.masterKey].map((key) => e2e.toHex(key))).size === 4,
    'what the server gets from the code is not what wraps the keys'
  )
  const accountSecret = e2e.randomBytes(32)
  const wrapped = await e2e.wrapSecret(keys.wrapKey, accountSecret, 'recovery-account-secret')
  check(
    await e2e.unwrapSecret(keys.wrapKey, wrapped, 'recovery-private-key').then(() => false, () => true),
    'a wrapping does not open under another context'
  )
}

// --- two-factor sign-in --------------------------------------------------------------------
{
  // RFC 6238, appendix B, SHA-1: the last six of its eight digits.
  const rfc = e2e.utf8('12345678901234567890')
  const vectors: Array<[number, string]> = [
    [59, '287082'],
    [1_111_111_109, '081804'],
    [1_111_111_111, '050471'],
    [1_234_567_890, '005924'],
    [2_000_000_000, '279037'],
    [20_000_000_000, '353130']
  ]
  const codes = await Promise.all(vectors.map(([seconds]) => e2e.totpCode(rfc, e2e.totpStep(seconds * 1000))))
  check(codes.join() === vectors.map(([, code]) => code).join(), "the device's codes match RFC 6238's test vectors", codes)
  check(e2e.totpKeyText(rfc) === 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 'the key an app is given to type is RFC 4648 base32')
  const uri = e2e.totpUri(rfc, 'anna', 'Mycel')
  check(
    uri === 'otpauth://totp/Mycel:anna?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Mycel&algorithm=SHA1&digits=6&period=30',
    'and the link an app opens names the secret, the issuer and the account',
    uri
  )
  const at = 1_111_111_111_000
  check(
    (await e2e.totpMatches(rfc, '050471', at)) && (await e2e.totpMatches(rfc, '050 471', at + 30_000)) && !(await e2e.totpMatches(rfc, '050471', at + 90_000)),
    'a code fits its own step and the ones beside it, no further'
  )
}

// --- contacts, against a server that may lie ---------------------------------------------
{
  const { Contacts } = await import('../src/share/Contacts.js')
  const { AccountSettings } = await import('../src/sync/AccountSettings.js')
  type InboxItem = { id: string; kind: 'request' | 'reply'; from: string; codeId: string; sealed: string; at: number }

  const codeRoundTrip = e2e.decodeContactCode(e2e.encodeContactCode(e2e.newContactSecret(), e2e.randomBytes(12)))
  check(codeRoundTrip !== null, 'a contact code reads back')
  const sample = e2e.encodeContactCode(e2e.newContactSecret(), e2e.randomBytes(12))
  check(
    e2e.toHex(e2e.decodeContactCode(sample.toLowerCase().replace(/-/g, ' '))?.secret ?? new Uint8Array()) ===
      e2e.toHex(e2e.decodeContactCode(sample)?.secret ?? new Uint8Array(1)),
    'typed in lower case or with spaces, too'
  )
  check(e2e.decodeContactCode('not a code') === null, 'and anything else is no code')

  // The server as the plugin sees it; `lie` lets it misbehave.
  const codes = new Map<string, { owner: string; redeemHash: string; usedBy?: string }>()
  const inbox = new Map<string, InboxItem[]>()
  const keysOf = new Map<string, string>()
  const signingKeysOf = new Map<string, string>()
  const lie: { swapKey?: string; swapSigningKey?: string } = {}
  const deliver = (to: string, item: Omit<InboxItem, 'id' | 'at'>): void => {
    inbox.set(to, [...(inbox.get(to) ?? []), { ...item, id: Math.random().toString(36).slice(2), at: Date.now() }])
  }
  const apiFor = (me: string) => ({
    addContactCode: async (request: { codeId: string; redeemHash: string }) => {
      codes.set(request.codeId, { owner: me, redeemHash: request.redeemHash })
    },
    contactCode: async (codeId: string) => {
      const code = codes.get(codeId)
      if (!code) throw new Error('no such code')
      return {
        owner: code.owner,
        publicKey: lie.swapKey ?? (keysOf.get(code.owner) as string),
        signingPublicKey: lie.swapSigningKey ?? (signingKeysOf.get(code.owner) as string)
      }
    },
    redeemContact: async (request: { codeId: string; redeemKey: string; sealed: string }) => {
      const code = codes.get(request.codeId)
      const hash = e2e.toHex(await e2e.sha256(e2e.fromBase64(request.redeemKey)))
      if (!code || code.redeemHash !== hash) throw new Error('refused')
      code.usedBy = me
      deliver(code.owner, { kind: 'request', from: me, codeId: request.codeId, sealed: request.sealed })
      return { owner: code.owner }
    },
    replyContact: async (request: { to: string; codeId: string; sealed: string }) => {
      deliver(request.to, { kind: 'reply', from: me, codeId: request.codeId, sealed: request.sealed })
    },
    contactInbox: async () => ({ items: inbox.get(me) ?? [] }),
    contactInboxDone: async (ids: string[]) => {
      inbox.set(me, (inbox.get(me) ?? []).filter((item) => !ids.includes(item.id)))
    },
    // Deletes nothing: the device must not rely on the server to refuse a revoked code.
    revokeContactCode: async () => ({}),
    removeContact: async () => ({})
  })
  const person = async (name: string) => {
    const identity = await e2e.generateIdentity()
    const signing = await e2e.generateSigningKeys()
    const accountId = e2e.toHex(e2e.randomBytes(16))
    keysOf.set(accountId, e2e.toBase64(identity.publicKey))
    signingKeysOf.set(accountId, e2e.toBase64(signing.publicKey))
    const settings = new AccountSettings()
    const me = {
      accountId,
      username: name,
      publicKey: identity.publicKey,
      privateKey: await e2e.importPrivateKey(identity.privateKey),
      signingPublicKey: signing.publicKey,
      signingKey: await e2e.importSigningKey(signing.privateKey)
    }
    return { me, settings, contacts: new Contacts(apiFor(accountId) as never, me, settings) }
  }
  const pinnedSigning = (holder: { contacts: { signingKey(account: string): Uint8Array | null } }, account: string): string | undefined => {
    const key = holder.contacts.signingKey(account)
    return key ? e2e.toBase64(key) : undefined
  }

  const anna = await person('anna')
  const ben = await person('ben')
  const code = await anna.contacts.createCode()
  check((await ben.contacts.redeem(code)) === anna.me.accountId, "ben redeems anna's code")
  check((await anna.contacts.processInbox()) === 1, "anna's device takes ben in")
  check((await ben.contacts.processInbox()) === 1, "and ben's device learns anna's name from her answer")
  check(anna.contacts.name(ben.me.accountId) === 'ben' && ben.contacts.name(anna.me.accountId) === 'anna', 'each knows the other by name')
  check(
    e2e.toBase64(ben.contacts.publicKey(anna.me.accountId) ?? new Uint8Array()) === keysOf.get(anna.me.accountId),
    "and holds the other's key, pinned"
  )
  check(
    pinnedSigning(ben, anna.me.accountId) === signingKeysOf.get(anna.me.accountId) &&
      pinnedSigning(anna, ben.me.accountId) === signingKeysOf.get(ben.me.accountId),
    "and the other's signing key, both ways"
  )

  // A second person with the same code: the server lets it through, anna's device does not.
  const eve = await person('eve')
  const secondCode = await anna.contacts.createCode()
  await ben.contacts.redeem(secondCode)
  await anna.contacts.processInbox()
  await ben.contacts.processInbox()
  const reused = codes.get([...codes.keys()].at(-1) as string)
  if (reused) reused.usedBy = undefined
  await eve.contacts.redeem(secondCode).catch(() => undefined)
  await anna.contacts.processInbox()
  check(!anna.contacts.isContact(eve.me.accountId), "a code redeemed a second time is refused by the creator's device")

  // A server handing out its own key for the code's creator.
  const fake = await e2e.generateIdentity()
  lie.swapKey = e2e.toBase64(fake.publicKey)
  const thirdCode = await anna.contacts.createCode()
  const swapped = await eve.contacts.redeem(thirdCode).then(
    () => 'sent',
    (error: Error) => error.message
  )
  check(swapped.includes('do not belong'), 'a key that does not match the code is refused before anything is sent', swapped)
  lie.swapKey = undefined
  // Only the signing key swapped: whoever holds it could sign keys and frames in anna's name.
  lie.swapSigningKey = e2e.toBase64((await e2e.generateSigningKeys()).publicKey)
  const fifthCode = await anna.contacts.createCode()
  const swappedSigning = await eve.contacts.redeem(fifthCode).then(
    () => 'sent',
    (error: Error) => error.message
  )
  check(swappedSigning.includes('do not belong'), 'so is a signing key that does not', swappedSigning)
  lie.swapSigningKey = undefined

  // A server inventing a request: it has no code secret, so no valid MAC.
  const forger = await person('mallory')
  const forged = await e2e.seal(
    anna.me.publicKey,
    e2e.utf8(
      JSON.stringify({
        account: forger.me.accountId,
        publicKey: keysOf.get(forger.me.accountId),
        signingKey: signingKeysOf.get(forger.me.accountId),
        name: 'ben',
        mac: '00'.repeat(32)
      })
    ),
    e2e.contactContext([...codes.keys()].at(-1) as string, 'request')
  )
  const forgedCodeId = [...codes.keys()].at(-1) as string
  deliver(anna.me.accountId, { kind: 'request', from: forger.me.accountId, codeId: forgedCodeId, sealed: forged })
  await anna.contacts.processInbox()
  check(!anna.contacts.isContact(forger.me.accountId), 'an introduction without the code is not believed')

  // A server answering in anna's name with a key of its own.
  const fourthCode = await anna.contacts.createCode()
  const carl = await person('carl')
  await carl.contacts.redeem(fourthCode)
  inbox.set(anna.me.accountId, [])
  const fakeAnswer = await e2e.seal(
    carl.me.publicKey,
    e2e.utf8(
      JSON.stringify({
        account: anna.me.accountId,
        publicKey: e2e.toBase64(fake.publicKey),
        signingKey: e2e.toBase64((await e2e.generateSigningKeys()).publicKey),
        name: 'anna',
        mac: '00'.repeat(32)
      })
    ),
    e2e.contactContext([...codes.keys()].at(-1) as string, 'reply')
  )
  deliver(carl.me.accountId, { kind: 'reply', from: anna.me.accountId, codeId: [...codes.keys()].at(-1) as string, sealed: fakeAnswer })
  await carl.contacts.processInbox()
  check(
    carl.contacts.name(anna.me.accountId) !== 'anna' &&
      e2e.toBase64(carl.contacts.publicKey(anna.me.accountId) ?? new Uint8Array()) === keysOf.get(anna.me.accountId) &&
      pinnedSigning(carl, anna.me.accountId) === signingKeysOf.get(anna.me.accountId),
    "a forged answer neither names the contact nor changes the keys checked against the code"
  )
  // The same with anna's real key: only the MAC can tell it is not hers.
  const namedAnswer = await e2e.seal(
    carl.me.publicKey,
    e2e.utf8(
      JSON.stringify({
        account: anna.me.accountId,
        publicKey: keysOf.get(anna.me.accountId),
        signingKey: signingKeysOf.get(anna.me.accountId),
        name: 'not anna',
        mac: '00'.repeat(32)
      })
    ),
    e2e.contactContext([...codes.keys()].at(-1) as string, 'reply')
  )
  deliver(carl.me.accountId, { kind: 'reply', from: anna.me.accountId, codeId: [...codes.keys()].at(-1) as string, sealed: namedAnswer })
  await carl.contacts.processInbox()
  check(carl.contacts.name(anna.me.accountId) !== 'not anna', 'nor does one with the right key but without the code')

  // Removing a contact: the other side forgets it only on the remover's signature.
  {
    check(
      (await ben.contacts.forget({ account: anna.me.accountId })) === false && ben.contacts.isContact(anna.me.accountId),
      "the server's word alone that a contact removed this account takes nobody away"
    )
    const at = Date.now()
    const forged = await e2e.signContactRemoval(await e2e.importSigningKey((await e2e.generateSigningKeys()).privateKey), anna.me.accountId, ben.me.accountId, at)
    check(
      (await ben.contacts.forget({ account: anna.me.accountId, at, signature: forged })) === false && ben.contacts.isContact(anna.me.accountId),
      'nor does a removal signed with any other key'
    )
    const old = await e2e.signContactRemoval(anna.me.signingKey, anna.me.accountId, ben.me.accountId, 1)
    check(
      (await ben.contacts.forget({ account: anna.me.accountId, at: 1, signature: old })) === false && ben.contacts.isContact(anna.me.accountId),
      'nor one from before the two became contacts - sent again from an earlier time'
    )
    const sent: Array<{ account: string; at?: number; signature?: string }> = []
    const removing = new Contacts({ ...apiFor(anna.me.accountId), removeContact: async (request: (typeof sent)[number]) => sent.push(request) } as never, anna.me, anna.settings)
    await removing.remove(ben.me.accountId)
    const request = sent[0]
    check(request?.signature !== undefined && !anna.contacts.isContact(ben.me.accountId), "removing a contact sends this account's signed word for it")
    check(
      request !== undefined && (await ben.contacts.forget({ account: anna.me.accountId, at: request.at, signature: request.signature })) === true && !ben.contacts.isContact(anna.me.accountId),
      'and the other side forgets the contact on it'
    )
  }

  // The list of codes handed out and not redeemed yet.
  {
    const dora = await person('dora')
    const open = async (): Promise<string[]> => (await dora.contacts.openCodes()).map((entry) => entry.code)
    const first = await dora.contacts.createCode()
    const second = await dora.contacts.createCode()
    check((await open()).join() === [first, second].join(), 'every code made waits in the list, oldest first, as it was handed out')
    const frank = await person('frank')
    await frank.contacts.redeem(first)
    await dora.contacts.processInbox()
    check((await open()).join() === second, 'a redeemed code leaves the list')
    const secondId = (await dora.contacts.openCodes())[0]?.codeId as string
    await dora.contacts.revokeCode(secondId)
    check((await open()).length === 0, 'so does a deleted one')
    const gina = await person('gina')
    await gina.contacts.redeem(second)
    await dora.contacts.processInbox()
    check(!dora.contacts.isContact(gina.me.accountId), "and a deleted code redeemed anyway - the server let it through - is refused by the creator's device")
    const later = Date.now() + 8 * 24 * 60 * 60 * 1000
    await dora.contacts.createCode()
    check((await dora.contacts.openCodes(later)).length === 0, 'a code past its seven days is no longer offered')
  }
}

// --- passwords -------------------------------------------------------------------------
{
  const { generatePassword, judgePassword } = await import('../src/account/password.js')
  check(!judgePassword('short').ok, 'a short password is refused')
  for (const weak of ['Sommer2024!Sommer2024!', 'passwordpassword1', 'qwertzuiopasdfgh', 'Passwort123456!']) {
    check(!judgePassword(weak).ok, `a long but guessable password is refused: ${weak}`)
  }
  check(!judgePassword('anna-anna-anna-2024', ['anna']).ok, 'and so is one built on the name')
  const generated = Array.from({ length: 20 }, () => generatePassword())
  check(
    generated.every((password) => /^([A-HJ-NP-Za-km-z2-9]{5}-){3}[A-HJ-NP-Za-km-z2-9]{5}$/.test(password)),
    'generated passwords are 20 unambiguous characters in groups of five',
    generated[0]
  )
  check(new Set(generated).size === generated.length, 'and never repeat')
  check(generated.every((password) => judgePassword(password).ok), 'and pass the rule themselves')
}

// --- asking the server before signing in -----------------------------------------------
{
  const { ConnectApi } = await import('../src/account/api.js')
  const { probeServer } = await import('../src/account/probe.js')
  type Answer = { status: number; json: unknown } | 'unreachable'
  const probeWith = (answers: Record<string, Answer>) =>
    probeServer(
      new ConnectApi(
        () => 'ws://server.test',
        async (request) => {
          const answer = answers[new URL(request.url).pathname] ?? { status: 404, json: null }
          if (answer === 'unreachable') throw new Error('connection refused')
          return answer
        },
        () => null
      )
    )
  const ok = (json: unknown): Answer => ({ status: 200, json })
  const current = { ok: true, service: 'mycel-server', protocol: PROTOCOL_VERSION }

  check((await probeWith({ [API.health]: 'unreachable' })).state === 'unreachable', 'a server that does not answer is unreachable')
  check((await probeWith({})).state === 'incompatible', 'something answering 404 is not taken for a server')
  check(
    (await probeWith({ [API.health]: ok({ ok: true, service: 'something-else' }) })).state === 'incompatible',
    'nor is another service answering 200'
  )
  const older = await probeWith({ [API.health]: ok({ ...current, protocol: PROTOCOL_VERSION - 1 }) })
  check(older.state === 'incompatible' && older.reason.includes('Update the server'), 'an older server is told apart', older)
  const newer = await probeWith({ [API.health]: ok({ ...current, protocol: PROTOCOL_VERSION + 1 }) })
  check(newer.state === 'incompatible' && newer.reason.includes('Update the plugin'), 'and so is a newer one', newer)
  const open = await probeWith({ [API.health]: ok(current), [API.config]: ok({ registration: 'open', protocol: PROTOCOL_VERSION }) })
  check(open.state === 'ok' && open.registration === 'open', 'a current server says whether anyone may register', open)
  const invite = await probeWith({ [API.health]: ok(current), [API.config]: ok({ registration: 'invite', protocol: PROTOCOL_VERSION }) })
  check(invite.state === 'ok' && invite.registration === 'invite', 'or only with an invite', invite)
  const broken = await probeWith({ [API.health]: ok(current) })
  check(broken.state === 'incompatible', 'a server that answers but refuses its own settings is not called unreachable', broken)
}

// --- comparing two versions of a note ----------------------------------------------------
{
  const { assemble, compare } = await import('../src/sync/Reviews.js')
  const mine = 'title\nshared line\nchanged here\nkept\nonly here\n'
  const theirs = 'title\nshared line\nchanged there\nkept\n'
  const hunks = compare(mine, theirs)
  const differing = hunks.filter((hunk) => !hunk.same).length
  check(differing === 2, 'the passages that differ are found, in whole lines', hunks)
  check(assemble(hunks, Array(differing).fill('mine')) === mine, "taking this device's side everywhere gives this device's version")
  check(assemble(hunks, Array(differing).fill('theirs')) === theirs, 'taking the other side everywhere gives the other version')
  const merged = reconcile({ base: null, local: mine, remote: theirs, pristine: false })
  check(
    merged.kind === 'merge' && assemble(hunks, []) === merged.text,
    'keeping both everywhere is exactly what the merge without a base kept',
    { merged: merged.kind === 'merge' ? merged.text : merged.kind, both: assemble(hunks, []) }
  )
  check(
    assemble(hunks, ['theirs', 'mine']) === 'title\nshared line\nchanged there\nkept\nonly here\n',
    'and each passage can go its own way'
  )
  const noNewline = compare('a\nb', 'a\nc')
  check(assemble(noNewline, ['both']) === 'a\nc\nb', 'a last line without a line break still keeps both apart', assemble(noNewline, ['both']))
}

// --- putting a note together from both versions, passage by passage (0.9.23) ----------------
{
  const { MergeDraft, assemble, compare } = await import('../src/sync/Reviews.js')
  const mine = 'title\nshared line\nchanged here\nkept\nonly here\n'
  const theirs = 'title\nshared line\nchanged there\nkept\n'
  const draft = new MergeDraft(mine, theirs)
  check(
    draft.slots.length === 2 && draft.open === 2 && draft.result() === 'title\nshared line\nkept\n',
    'it starts with what both versions have, and an empty place for each passage that differs',
    draft.result()
  )
  draft.take(0, 'theirs')
  draft.take(0, 'mine')
  check(
    draft.text(0) === 'changed there\nchanged here\n' && draft.open === 1,
    'a passage takes both sides, in the order taken',
    draft.slots[0]
  )
  draft.remove(0, 'theirs')
  check(draft.text(0) === 'changed here\n' && draft.decided(0), 'and gives one back again', draft.slots[0])
  draft.take(1, 'theirs')
  check(
    draft.decided(1) && draft.text(1) === '' && draft.result() === 'title\nshared line\nchanged here\nkept\n',
    'taking a side that has nothing there decides the passage too: it stays empty',
    draft.result()
  )
  draft.edit(0, 'written by hand\n')
  draft.take(0, 'theirs')
  check(draft.text(0) === 'written by hand\nchanged there\n', 'text written by hand stays, and what is taken next comes after it', draft.slots[0])
  draft.remove(0, 'theirs')
  check(draft.text(0) === 'written by hand\n', 'giving that back takes out only what was taken', draft.slots[0])
  draft.takeAll('mine')
  check(draft.result() === mine, "everything from this device gives this device's version", draft.result())
  draft.takeAll('theirs')
  check(draft.result() === theirs, 'everything from the other gives the other version', draft.result())
  const both = new MergeDraft(mine, theirs)
  both.slots.forEach((_slot, index) => {
    both.take(index, 'theirs')
    both.take(index, 'mine')
  })
  check(
    both.result() === assemble(compare(mine, theirs), []),
    'the other side then this one everywhere is the note as the merge made it, where the passages are as the merge saw them',
    both.result()
  )
  const end = new MergeDraft('a\nb', 'a\nc')
  end.take(0, 'theirs')
  end.take(0, 'mine')
  check(end.result() === 'a\nc\nb', 'a last line without a line break keeps both apart here too', end.result())
  const open = new MergeDraft('x\none\ny\n', 'x\ntwo\ny\n')
  check(open.result() === 'x\ny\n' && open.open === 1, 'a passage nothing was taken into is left out', open.result())
}

// --- both versions line beside line, the passages as fine as they allow (0.9.26) --------------
{
  const { alignVersions, lineChanges, resemblance } = await import('../src/sync/align.js')
  const { MergeDraft } = await import('../src/sync/Reviews.js')
  // The user's case (2026-11-21): two lines on both devices; on one, a line put between them,
  // the last one changed and a line added below it.
  const theirs = 'Zeile 1\nZeile 2'
  const mine = 'Zeile 1\nneu dazwischen\nZeile 2 geändert\nneu darunter'
  const aligned = alignVersions(mine, theirs)
  const shape = aligned.runs.map((run) =>
    run.same ? `same ${run.mineTo - run.mineFrom}` : run.rows.map((row) => `${row.mine ?? '-'}|${row.theirs ?? '-'}${row.paired ? '~' : ''}`).join(',')
  )
  check(
    JSON.stringify(shape) === JSON.stringify(['same 1', '1|-', '2|1~', '3|-']),
    'the line both have is one row on both sides; the changed line stands beside its old self, each added line alone with a gap opposite',
    shape
  )
  check(resemblance('Zeile 2 geändert', 'Zeile 2') >= 0.5 && resemblance('neu dazwischen', 'Zeile 2') < 0.5, 'a line written on resembles the line it was; another line does not')
  const changes = lineChanges('Zeile 2 geändert', 'Zeile 2')
  check(
    JSON.stringify(changes) === JSON.stringify({ mine: [[7, 16]], theirs: [] }),
    'what changed within a line is marked by whole words',
    changes
  )

  const below = alignVersions('a\nb\nc', 'a\nb')
  check(
    below.runs.length === 2 && below.runs[0]?.same === true && below.runs[0].mineTo === 2,
    'a line added below the last one leaves the last one alike, though only one of them ends in a line break',
    below.runs
  )
  const replaced = alignVersions('x\nfoo bar baz\nqux quux\ny\n', 'x\nentirely other\ny\n')
  const replacedPassages = replaced.runs.filter((run) => !run.same)
  check(
    replacedPassages.length === 1 && !replacedPassages[0]?.same && replacedPassages[0]?.rows.length === 2 && replacedPassages[0]?.rows[1]?.theirs === null,
    'lines replaced by unlike ones stand side by side as one passage, the shorter side ending in a gap',
    replacedPassages
  )
  const rewritten = alignVersions('p\nalpha one\nbeta two\nq\n', 'p\nalpha 1\nbeta 2\nq\n')
  const rewrittenPassages = rewritten.runs.filter((run) => !run.same)
  check(
    rewrittenPassages.length === 1 && !rewrittenPassages[0]?.same && rewrittenPassages[0]?.rows.every((row) => row.paired) === true,
    'lines changed on both sides one after another are one passage, each beside its counterpart',
    rewrittenPassages
  )
  const many = Array.from({ length: 600 }, (_v, i) => `mine ${i} ${'x'.repeat(i % 7)}`).join('\n')
  const others = Array.from({ length: 600 }, (_v, i) => `theirs ${i} ${'y'.repeat(i % 5)}`).join('\n')
  const started = performance.now()
  const large = alignVersions(many, others)
  check(
    large.runs.length >= 1 && performance.now() - started < 3_000,
    'a passage too large to weigh line by line is laid out without pairing, quickly',
    { runs: large.runs.length, ms: Math.round(performance.now() - started) }
  )

  const draft = new MergeDraft(mine, theirs)
  check(draft.slots.length === 3 && draft.result() === 'Zeile 1\n', 'three passages to decide, the line both have already in the result', draft.result())
  draft.put('theirs', [1], { passage: 1, at: 0 })
  draft.put('mine', [2], { passage: 1, at: 1 })
  check(
    draft.text(1) === 'Zeile 2\nZeile 2 geändert\n' && draft.placed('mine').has(2) && draft.decided(1),
    'single lines of either side go into the middle, where they are put',
    draft.slots[1]
  )
  draft.drop([draft.slots[1]?.items[0]?.id ?? -1])
  check(draft.text(1) === 'Zeile 2 geändert\n' && !draft.placed('theirs').has(1), 'and come out again', draft.slots[1])
  draft.put('mine', [3], { passage: 1, at: 0 })
  check(
    draft.text(1) === 'neu darunter\nZeile 2 geändert\n',
    "a line of another passage goes where it is put too - the version's last line, without a break, gets one in front of another",
    draft.text(1)
  )
  draft.take(1, 'mine')
  check(
    draft.slots[1]?.items.length === 2 && draft.text(1) === 'neu darunter\nZeile 2 geändert\n' && draft.taken(1, 'mine'),
    "taking the whole side takes in its lines put there before, not twice; another passage's line stays",
    draft.slots[1]
  )
  draft.edit(0, 'by hand\n')
  draft.put('mine', [1], { passage: 0, at: 1 })
  check(draft.text(0) === 'by hand\nneu dazwischen\n', 'a single line goes after text written by hand', draft.slots[0])
  draft.drop([draft.slots[0]?.items[1]?.id ?? -1])
  check(draft.text(0) === 'by hand\n', 'and only it comes out again', draft.slots[0])
  draft.takeAll('mine')
  check(draft.result() === mine, "everything from this device gives this device's version, its last line without a break as it was", draft.result())

  const merged = reconcile({ base: null, local: mine, remote: theirs, pristine: false })
  const all = new MergeDraft(mine, theirs)
  all.slots.forEach((_slot, index) => {
    all.take(index, 'theirs')
    all.take(index, 'mine')
  })
  const lines = (text: string): string => text.split('\n').filter((line) => line.length > 0).sort().join('\n')
  check(
    merged.kind === 'merge' && lines(all.result()) === lines(merged.text),
    'the other side then this one everywhere keeps every line the merge kept - each finer passage in its own place',
    { draft: all.result(), merged: merged.kind === 'merge' ? merged.text : merged.kind }
  )
}

// --- lines put anywhere in the middle, as cards on a board (0.9.32) ------------------------------
{
  const { MergeDraft } = await import('../src/sync/Reviews.js')
  const { lineText } = await import('../src/sync/align.js')
  // The user's case (2026-11-26): a block written in the same place on each device, both cut apart
  // by the lines both have between their parts - "---" and an empty line. Wanted: both blocks whole,
  // one under the other.
  const head = 'Gleicher Stand\n\nAuf beiden Seiten:\n\n---\ncontent content\ncontent content\n\n---\n\n'
  const block = (device: string): string => `${device}:\n\n---\ncontent content ${device}\ncontent content ${device}\n\n---\n`
  const mine = `${head}${block('PC')}\ngleicher text, selbe Zeile\ngleicher Text, andere Zeile\n`
  const theirs = `${head}${block('Laptop')}\ngleicher text, selbe Zeile\n\ngleicher Text, andere Zeile\n`
  const draft = new MergeDraft(mine, theirs)
  const first = draft.result()
  check(draft.slots.length === 3 && draft.total === 3, 'the two blocks stand as passages cut apart by the lines both have, as the window shows them', draft.passages)
  // Runs: what both have up to "PC:", "PC:", the "---" between, the content, the closing "---" and on.
  const closing = draft.runs.findIndex((run) => run.same && run.mineFrom === 15)
  check(closing === 4 && draft.runs[closing]?.mineTo === 19, 'the closing "---" of the block (line 17) is the second line of a run both have', draft.runs[closing])
  draft.take(0, 'mine')
  draft.take(1, 'mine')
  // Lines 11 to 17 of the other version, as the window numbers them, put after line 17.
  draft.put('theirs', [16, 10, 11, 12, 13, 14, 15], { run: closing, at: 2 })
  const opened = draft.passages.findIndex((passage) => passage.inserted === true)
  check(
    draft.slots.length === 4 && opened === 2 && draft.text(opened) === block('Laptop') && draft.passage(opened).mineFrom === 17 && draft.total === 3,
    "lines put between two lines both have open a place of their own there, in their version's order - not a passage to decide",
    { passages: draft.passages, text: draft.text(opened) }
  )
  check(
    draft.result() === `${head}${block('PC')}${block('Laptop')}\ngleicher text, selbe Zeile\ngleicher Text, andere Zeile\n` && draft.open === 1,
    "the note has both blocks whole, one under the other - this device's through Take, the other's put after it; the passage after them is still open",
    draft.result()
  )

  // The place opened takes more lines: at its start from above it, at its end from below it.
  draft.put('mine', [0], { run: closing, at: 2 })
  draft.put('mine', [2], { run: draft.runs.findIndex((run) => !run.same && run.inserted === true) + 1, at: 0 })
  const lines = (index: number): string[] => (draft.slots[index]?.items ?? []).map((item) => lineText(draft.itemText(item)))
  check(
    draft.slots.length === 4 && lines(opened)[0] === 'Gleicher Stand' && lines(opened).at(-1) === 'Auf beiden Seiten:',
    'more lines at the same place go into the place opened there, not into a second one',
    lines(opened)
  )
  const ids = (index: number): number[] => (draft.slots[index]?.items ?? []).map((item) => item.id)
  const [top, laptop] = ids(opened)
  draft.move([top ?? -1], { passage: opened, at: 3 })
  check(lines(opened).slice(0, 3).join('|') === 'Laptop:||Gleicher Stand', 'a line of the middle moves within its place', lines(opened))
  draft.move([laptop ?? -1, top ?? -1], { passage: opened, at: 2 })
  check(
    lines(opened).slice(0, 3).join('|') === '|Laptop:|Gleicher Stand',
    'several move together in the order they stood; put before one of themselves, they go before the next that stays',
    lines(opened)
  )
  draft.move([laptop ?? -1], { passage: 0, at: 0 })
  check(lines(0).join('|') === 'Laptop:|PC:' && !lines(opened).includes('Laptop:'), 'and into another passage', { zero: lines(0), opened: lines(opened) })
  draft.drop(ids(opened))
  check(
    draft.slots.length === 3 && draft.runs.length === draft.aligned.runs.length && draft.passages.every((passage) => !passage.inserted),
    'emptied, the place opened goes again, and the lines both have around it are one run as before',
    draft.runs
  )
  draft.drop(ids(0).slice(0, 1))
  check(draft.text(0) === 'PC:\n' && draft.placed('theirs').size === 0, 'a line taken out of the middle is no longer marked in its version', draft.placed('theirs'))

  // Written by hand: what stays as it was keeps where it came from.
  draft.edit(0, 'by hand\nPC:\n')
  check(draft.taken(0, 'mine') && draft.placed('mine').has(10), "a line kept while writing is still the version's", draft.slots[0])
  draft.remove(0, 'mine')
  check(draft.text(0) === 'by hand\n' && draft.decided(0), 'giving the side back takes it out of the text written, the rest stays', draft.text(0))
  draft.clear(0)
  check(!draft.decided(0) && draft.open === 2, 'the eraser empties it again', draft.slots[0])

  draft.put('theirs', [10], { run: 0, at: 0 })
  check(draft.slots.length === 4 && draft.text(0) === 'Laptop:\n' && draft.result().startsWith('Laptop:\nGleicher Stand\n'), 'a line put above the first line opens a place at the top', draft.result())
  draft.clear(0)
  check(draft.slots.length === 3 && draft.result() === `${head}\n---\ncontent content PC\ncontent content PC\n\n---\n\ngleicher text, selbe Zeile\ngleicher Text, andere Zeile\n`, 'the eraser empties a place opened, and it goes', draft.result())
  draft.put('mine', [5], { run: draft.runs.length - 1, at: 1 })
  check(draft.result().endsWith('gleicher Text, andere Zeile\ncontent content\n'), 'and one below the last line at the bottom', draft.result())
  draft.takeAll('mine')
  check(draft.result() === mine && draft.slots.length === 3, "everything from this device gives this device's version - the places opened gone", draft.result())
  draft.takeAll('theirs')
  check(draft.result() === theirs, 'and from the other, the other version', draft.result())
  draft.put('mine', [5], { run: 0, at: 3 })
  draft.reset()
  check(draft.slots.length === 3 && draft.open === 3 && draft.result() === first, '"Empty again" empties every passage and closes every place opened', draft.result())
}

// --- emptying the trash ------------------------------------------------------------------
{
  const { Trash } = await import('../src/sync/Trash.js')
  const { ApiError } = await import('../src/account/api.js')
  const answers: Record<string, () => Promise<unknown>> = {
    'doc:gone': async () => ({ ok: true }),
    'doc:shared': async () => Promise.reject(new ApiError(409, 'the note is still shared')),
    'doc:missing': async () => Promise.reject(new ApiError(404, 'no such room')),
    'doc:offline': async () => Promise.reject(new ApiError(0, 'unreachable'))
  }
  const asked: string[] = []
  const forgotten: string[] = []
  let serverTime: number | null = null
  const befores: number[] = []
  const api = {
    purge: (room: string) => {
      asked.push(room)
      return (answers[room] as () => Promise<unknown>)()
    },
    serverNow: async () => serverTime
  }
  const store = {
    expiredDeleted: (before: number) => {
      befores.push(before)
      return ['gone', 'shared', 'missing', 'offline'].map((docId) => ({ docId, path: `${docId}.md`, deletedAt: 0 }))
    },
    forgetDeleted: async (docId: string) => {
      forgotten.push(docId)
    }
  }
  let days = 0
  const trash = new Trash(api as never, store as never, () => days)
  check((await trash.purge()) === 0 && asked.length === 0, 'with no retention limit, the trash is never emptied')
  days = 30
  const purged = await trash.purge()
  check(purged === 2 && forgotten.join() === 'gone,missing', 'a note goes once the server let go of it, or never had it', forgotten)
  check(!forgotten.includes('shared'), 'one still shared stays in the trash, to be asked about again')
  check(!forgotten.includes('offline'), 'and so does one the server could not be asked about')
  // Audit 3, L2: by the earlier of this device's clock and the server's - a clock set ahead purges nothing sooner.
  const day = 24 * 60 * 60 * 1000
  const realNow = Date.now()
  befores.length = 0
  serverTime = realNow - 45 * day
  await trash.purge(realNow)
  check(befores[0] === serverTime - 30 * day, "the trash goes by the server's clock where it is behind this device's", befores)
  befores.length = 0
  serverTime = realNow + 45 * day
  await trash.purge(realNow)
  check(befores[0] === realNow - 30 * day, "and by this device's where the server's is ahead", befores)
}

// --- settings of all devices, changed elsewhere -----------------------------------------------
{
  const { AccountSettings } = await import('../src/sync/AccountSettings.js')
  const here = new AccountSettings()
  const there = new AccountSettings()
  const remote: boolean[] = []
  here.onChange((_settings, fromElsewhere) => remote.push(fromElsewhere))
  here.set({ sharedFolder: 'From others' })
  there.set({ historyRetentionDays: 7 })
  Y.applyUpdate(here.doc, Y.encodeStateAsUpdate(there.doc), 'socket')
  check(
    remote.join() === 'false,true' && here.get().historyRetentionDays === 7,
    'a change from another device is told apart from one made here - the open settings show it',
    remote
  )
  here.destroy()
  there.destroy()
}

// --- a button busy with its click -----------------------------------------------------------
{
  const { busy } = await import('../src/busy.js')
  const classes = new Set<string>()
  const disabled: boolean[] = []
  const button = {
    buttonEl: {
      classList: {
        add: (name: string) => void classes.add(name),
        remove: (name: string) => void classes.delete(name),
        contains: (name: string) => classes.has(name)
      }
    } as unknown as HTMLElement,
    setDisabled: (value: boolean) => void disabled.push(value)
  }
  let release = (): void => undefined
  let runs = 0
  const first = busy(button, () => {
    runs += 1
    return new Promise<void>((resolve) => (release = resolve))
  })
  check(classes.has('mycel-busy') && disabled.join() === 'true', 'a clicked button is greyed out and spins at once')
  await busy(button, async () => {
    runs += 1
  })
  check(runs === 1, 'and a second click meanwhile starts nothing')
  release()
  await first
  check(!classes.has('mycel-busy') && disabled.at(-1) === false, 'once the work is done it is a button again')
  const failed = await busy(button, async () => {
    throw new Error('refused')
  }).then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )
  check(failed === 'refused' && !classes.has('mycel-busy') && disabled.at(-1) === false, 'also when it failed, and the error still reaches the caller')
}

// --- the log for a bug report ---------------------------------------------------------------
{
  const { withSummary } = await import('../src/log.js')
  const text = [
    '2026-10-13T20:00:40.070Z DEBUG doc:1: push 1, 24 B, epoch 0',
    '2026-10-13T20:00:41.000Z INFO  connected to ws://localhost:1234, 1 room(s)',
    '2026-10-13T20:00:42.000Z ERROR Typing.md: two versions kept (conflict); choose with "Compare versions"',
    '2026-10-13T20:00:43.000Z WARN  presence for doc:1 could not be read Error: bad',
    'Error: bad',
    '    at somewhere (plugin:mycel:1:1)',
    ''
  ].join('\n')
  const report = withSummary(text, 'Mycel 0.6.4')
  const [head, rest] = report.split('\n\nThe whole log:\n')
  check(
    head === 'Mycel 0.6.4\n\nErrors and warnings (2):\n' + `${text.split('\n')[2]}\n${text.split('\n')[3]}`,
    'a copied log starts with its errors and warnings, one line each, without stacks',
    head
  )
  check(rest === text, 'followed by the whole log, unchanged')
  check(withSummary('2026-10-13T20:00:41.000Z INFO  connected\n', 'h').includes('Errors and warnings: none'), 'and says so when there are none')
}

// --- a backup server's invitation, and a session through a relay that may lie ----------------
{
  const secret = e2e.newBackupSecret()
  const code = await e2e.encodeBackupInvite(secret)
  check(/^([0-9A-HJKMNP-TV-Z]{5}-){5}[0-9A-HJKMNP-TV-Z]{5}$/.test(code), "a backup server's invitation is written like a recovery code", code)
  check(e2e.toHex((await e2e.decodeBackupInvite(code)) ?? new Uint8Array()) === e2e.toHex(secret), 'and reads back as its secret')
  const recovery = await e2e.encodeRecoveryCode(secret)
  check(
    (await e2e.decodeBackupInvite(recovery)) === null && (await e2e.decodeRecoveryCode(code)) === null,
    'a recovery code is no invitation, nor the other way round'
  )
  const keys = await e2e.backupRouteKeys(secret)
  check(
    keys.routeId === e2e.toHex(await e2e.sha256(keys.routeToken)) && e2e.toHex(keys.routeToken) !== e2e.toHex(keys.psk),
    'the sync server addresses it by a hash, and the key of its sessions is another one'
  )
  const other = await e2e.backupRouteKeys(e2e.newBackupSecret())
  check(other.routeId !== keys.routeId && e2e.toHex(other.psk) !== e2e.toHex(keys.psk), 'every secret is a route and a key of its own')

  // A session as it should go.
  const { hello, pending } = await e2e.openSession()
  const { answer, keys: backupKeys } = await e2e.answerSession(keys.psk, hello)
  const pluginKeys = await e2e.finishSession(keys.psk, pending, answer)
  const plugin = new e2e.SessionCipher(pluginKeys, 'plugin')
  const backup = new e2e.SessionCipher(backupKeys, 'backup')
  check((await backup.open(await plugin.seal('first'))) === 'first' && (await plugin.open(await backup.seal('reply'))) === 'reply', 'both ends of a session read each other')
  check(
    pluginKeys.transcript === backupKeys.transcript &&
      (await e2e.sessionProof(keys.psk, 'plugin', pluginKeys.transcript)) !== (await e2e.sessionProof(keys.psk, 'backup', pluginKeys.transcript)),
    'and each side proves the code with a proof of its own'
  )

  const refuses = async (task: () => Promise<unknown>): Promise<boolean> => task().then(() => false, () => true)

  // The relay answering in the backup server's place: it does not know the code.
  {
    const relay = await e2e.answerSession(await e2e.hkdf(e2e.randomBytes(16), 'not the code'), hello)
    check(await refuses(() => e2e.finishSession(keys.psk, pending, relay.answer)), 'a relay posing as the backup server is caught by its proof')
    const swapped = await e2e.openSession()
    const forged = { ...relay.answer, mac: answer.mac }
    check(await refuses(() => e2e.finishSession(keys.psk, swapped.pending, forged)), "nor can it reuse the backup server's proof with a key of its own")
  }

  // The relay tampering with, replaying, reordering or reflecting messages.
  {
    // Fresh ends for each case, so nothing but the case itself can make a message fail.
    const sender = (): InstanceType<typeof e2e.SessionCipher> => new e2e.SessionCipher(pluginKeys, 'plugin')
    const receiver = (): InstanceType<typeof e2e.SessionCipher> => new e2e.SessionCipher(backupKeys, 'backup')
    const message = await sender().seal('m0')
    const tampered = e2e.fromBase64(message)
    tampered[tampered.length - 1] ^= 1
    check(
      (await receiver().open(message)) === 'm0' && (await refuses(() => receiver().open(e2e.toBase64(tampered)))),
      'a message changed on the way does not open'
    )
    const once = receiver()
    const again = await sender().seal('m0')
    check((await once.open(message)) === 'm0' && (await refuses(() => once.open(again))), 'a message replayed opens only once')
    const ahead = sender()
    await ahead.seal('m0')
    const second = await ahead.seal('m1')
    check(await refuses(() => receiver().open(second)), 'a message out of order does not open')
    check(await refuses(() => new e2e.SessionCipher(pluginKeys, 'plugin').open(message)), 'nor does one sent back to its sender')
  }

  // Someone who knows another route - an invitation spent long ago, another vault's pairing - cannot open this one.
  {
    const { hello: otherHello, pending: otherPending } = await e2e.openSession()
    const answered = await e2e.answerSession(keys.psk, otherHello)
    check(await refuses(() => e2e.finishSession(other.psk, otherPending, answered.answer)), "another route's secret does not open a session on this one")
  }
}

// --- a shared file's version: the decision of a shared note and a shared folder alike ---------
{
  const step = (here: string, base: { hash: string; prev?: string } | undefined, listed: { hash: string; prev?: string }, had = false): string => {
    const next = versionStep(here, base, listed, had)
    return next.step === 'publish' ? `publish:${next.prev}` : next.step
  }
  const cases: Array<[string, string, { hash: string; prev?: string } | undefined, { hash: string; prev?: string }, string]> = [
    ['the list names what is here', 'b', { hash: 'a' }, { hash: 'b' }, 'agree'],
    ["this vault's newer version is on its way into the list", 'b', { hash: 'b', prev: 'a' }, { hash: 'a' }, 'wait'],
    ['someone put the version this vault replaced back, knowing it', 'b', { hash: 'b', prev: 'a' }, { hash: 'a', prev: 'b' }, 'adopt'],
    ["unchanged here, and the list's version replaced it", 'a', { hash: 'a' }, { hash: 'b', prev: 'a' }, 'adopt'],
    ['no base, but the list replaced exactly what is here', 'a', undefined, { hash: 'b', prev: 'a' }, 'adopt'],
    ['unchanged here, but the list moved past it unknowing', 'a', { hash: 'a' }, { hash: 'c', prev: 'b' }, 'keep-both'],
    ['changed here, the list still at the base', 'b', { hash: 'a' }, { hash: 'a' }, 'publish:a'],
    ['changed here and in the list', 'b', { hash: 'a' }, { hash: 'c', prev: 'a' }, 'keep-both'],
    ['no base, and the list replaced something else', 'a', undefined, { hash: 'c', prev: 'b' }, 'unrelated'],
    ['no base, and the list knows no earlier version', 'a', undefined, { hash: 'c' }, 'unrelated']
  ]
  const wrong = cases.filter(([, here, base, listed, expected]) => step(here, base, listed) !== expected)
  check(
    wrong.length === 0,
    "a shared file's version is taken only when it knew this vault's; otherwise both are kept (invariant 24)",
    wrong.map(([label, here, base, listed]) => `${label}: ${step(here, base, listed)}`)
  )

  // A version this file had before (`had`), back in the list (1.1.6).
  const earlier: Array<[string, string, { hash: string; prev?: string }, { hash: string; prev?: string }, string]> = [
    ['a write made before the merge this vault took, come in after it', 'm', { hash: 'm', prev: 'c' }, { hash: 'a', prev: 'b' }, 'publish:a'],
    ['and so when this vault changed it since', 'n', { hash: 'm' }, { hash: 'a', prev: 'b' }, 'publish:a'],
    ['someone put it back knowing what this vault agreed on: as any change', 'm', { hash: 'm' }, { hash: 'a', prev: 'm' }, 'adopt'],
    ['and knowing it, while this vault changed it since: both kept', 'n', { hash: 'm' }, { hash: 'a', prev: 'm' }, 'keep-both']
  ]
  const late = earlier.filter(([, here, base, listed, expected]) => step(here, base, listed, true) !== expected)
  const many = Array.from({ length: HELD + 4 }, (_, n) => n.toString(16).padStart(4, '0'))
  check(
    versionsHeld('ab', ['cd', 'ab', 7, 'not a hash', null], undefined, 'ef').join() === 'ab,cd,ef' && versionsHeld(many).length === HELD,
    'the versions an entry names as held: hashes only, each once, in order, a few at most'
  )
  check(
    late.length === 0,
    'a version the file had before, come back into the list by a write that knew neither this vault\'s nor the one it agreed on, is not taken: this vault\'s goes back in',
    late.map(([label, here, base, listed]) => `${label}: ${step(here, base, listed, true)}`)
  )

  check(
    versionStep('mine', { hash: 'theirs', prev: 'v0' }, { hash: 'theirs', prev: 'v0' }, false, true).step === 'keep-both' &&
      versionStep('mine', { hash: 'theirs', prev: 'v0' }, { hash: 'mine', prev: 'v0' }, false, true).step === 'agree',
    "a version here that never saw the one agreed on is not sent out as made from it: both are kept (audit 12, M1)"
  )
  check(
    mergeBases({ hash: 'theirs', prev: 'v0' }, { hash: 'theirs', prev: 'v0' }, false, ['mine', 'v0']).join() === 'v0' &&
      mergeBases({ hash: 'theirs', prev: 'v0' }, { hash: 'theirs', prev: 'v0' }, false, ['mine', 'other']).length === 0,
    'and a canvas is merged against what it did come from, or not at all'
  )

  // What a canvas both changed is merged against: the version both were made from, or none (1.1.6).
  const bases: Array<[string, { hash: string; prev?: string; parent?: string; holds?: string[] } | undefined, { hash: string; prev?: string; holds?: string[] }, string | null]> = [
    ["the list's version is a merge that holds what this vault agreed on, made from another side", { hash: 'm', parent: 'p', holds: ['p', 'o'] }, { hash: 'f', prev: 'n', holds: ['n', 'm', 'o'] }, 'm'],
    ["what this vault agreed on, held by the list's version, before a version both hold that this vault may never have had", { hash: 'm', parent: 'p', holds: ['p', 'o'] }, { hash: 'f', prev: 'o', holds: ['o', 'm'] }, 'm'],
    ["the list's version holds versions, none this vault agreed on", { hash: 'b', prev: 'a' }, { hash: 'd', prev: 'c', holds: ['c', 'x'] }, null],
    ['two merged the same two versions, each from its own side', { hash: 'm', prev: 'p', holds: ['p', 'o', 'a'] }, { hash: 'n', prev: 'o' }, 'o'],
    ["the list's version replaced what this vault agreed on", { hash: 'a' }, { hash: 'c', prev: 'a' }, 'a'],
    ['this vault and someone else replaced the same version, and theirs stayed in the list', { hash: 'b', prev: 'a' }, { hash: 'c', prev: 'a' }, 'a'],
    ["two replaced the same version at once, and the one this vault took first lost to the other's", { hash: 'b', parent: 'a' }, { hash: 'c', prev: 'a' }, 'a'],
    ["the list's version came from one this vault never had", { hash: 'b', prev: 'a' }, { hash: 'd', prev: 'c' }, null],
    ['no base', undefined, { hash: 'c', prev: 'a' }, null],
    ['the list names no version it replaced', { hash: 'a' }, { hash: 'c' }, null]
  ]
  const mergeBase = (base: Parameters<typeof mergeBases>[0], listed: Parameters<typeof mergeBases>[1]): string | null => mergeBases(base, listed)[0] ?? null
  const misplaced = bases.filter(([, base, listed, expected]) => mergeBase(base, listed) !== expected)
  check(
    misplaced.length === 0,
    'a canvas changed here and in a share is merged only against a version both were made from',
    misplaced.map(([label, base, listed]) => `${label}: ${String(mergeBase(base, listed))}`)
  )
  const tried = mergeBases({ hash: 'm', parent: 'p', holds: ['p', 'o'] }, { hash: 'f', prev: 'o', holds: ['o', 'm'] })
  check(tried.join() === 'm,o', 'and every other version both were made from after it, to try when the first cannot be had', tried)
  // Two writers' merges of the same two versions, alike but for their cards' order: the reader took in W, then B, and
  // agreed on B; W's writer merged B into W, got W back and put it in made from B.
  // As it was in CI (2026-12-28): the reader agreed on one writer's merge, and the other writer's was made from `aa`,
  // which only that merge had taken in.
  const further = mergeBases({ hash: '3f', parent: '03', holds: ['03', 'aa', '9a'] }, { hash: 'fc', prev: 'aa', holds: ['aa', '03', '9a'] })
  check(further.join() === 'aa,03,9a', "and after those, what else both hold: the version theirs was made from may never have come here", further)
  const back = mergeBases({ hash: 'B', parent: 'P', holds: ['P', 'O'] }, { hash: 'W', prev: 'B', holds: ['B', 'P'] }, true)
  check(back.join() === 'B', 'a version this file had before is merged against the one its writer made it from', back)
  const older = mergeBases({ hash: 'B', parent: 'P', holds: ['P', 'O'] }, { hash: 'W', prev: 'X', holds: ['B', 'P'] }, true)
  check(older.length === 0, 'and against no other: what both have would come twice', older)
}

// --- renames from other devices, in rounds (invariant 27) ------------------------------------
{
  // A vault as paths -> id, the index as id -> path; each move as Obsidian's rename would make it.
  const follow = async (files: Record<string, string>, index: Record<string, string>): Promise<{ files: Record<string, string>; asides: string[] }> => {
    const vault = new Map(Object.entries(files))
    const asides: string[] = []
    const pending = [...vault].filter(([path, id]) => index[id] !== path).map(([at, id]) => ({ id, at, to: index[id] as string }))
    await renameInRounds(pending, {
      taken: (path) => vault.has(path),
      claimed: (path) => Object.values(index).includes(path),
      move: async (id, to, aside) => {
        const at = [...vault].find(([, held]) => held === id)?.[0]
        if (at === undefined || vault.has(to)) return false
        vault.delete(at)
        vault.set(to, id)
        if (aside) asides.push(to)
        return true
      },
      stopped: () => false
    })
    return { files: Object.fromEntries([...vault].sort()), asides }
  }
  const swapped = await follow({ 'A.md': 'a', 'B.md': 'b' }, { a: 'B.md', b: 'A.md' })
  check(
    JSON.stringify(swapped.files) === JSON.stringify({ 'A.md': 'b', 'B.md': 'a' }) && swapped.asides.join() === 'B (moving).md',
    'two notes that swapped names swap here too, one waiting at a free name meanwhile',
    swapped
  )
  const cycle = await follow({ 'A.md': 'a', 'B.md': 'b', 'C.md': 'c' }, { a: 'B.md', b: 'C.md', c: 'A.md' })
  check(JSON.stringify(cycle.files) === JSON.stringify({ 'A.md': 'c', 'B.md': 'a', 'C.md': 'b' }), 'so do three that went round', cycle)
  const chain = await follow({ 'A.md': 'a', 'B.md': 'b' }, { a: 'B.md', b: 'C.md' })
  check(JSON.stringify(chain.files) === JSON.stringify({ 'B.md': 'a', 'C.md': 'b' }) && chain.asides.length === 0, 'one waits for the place another leaves, without a detour', chain)
  const crowded = await follow({ 'A.md': 'a', 'B.md': 'b', 'B (moving).md': 'x' }, { a: 'B.md', b: 'A.md', x: 'B (moving).md', y: 'B (moving 2).md' })
  check(
    JSON.stringify(crowded.files) === JSON.stringify({ 'A.md': 'b', 'B (moving).md': 'x', 'B.md': 'a' }) && crowded.asides.join() === 'B (moving 3).md',
    'the free name is one nobody has, in the vault or the index',
    crowded
  )
  check(
    besides('Pics/a.png', 'moving', 1) === 'Pics/a (moving).png' && besides('a.b/c', 'x', 2) === 'a.b/c (x 2)' && numbered('Pics/a.png', 3) === 'Pics/a 3.png',
    'names beside a taken one keep the extension, and only the last segment has one'
  )
}

// --- the Time Machine's replay -----------------------------------------------
{
  const source = new Y.Doc()
  const steps: Array<{ seq: number; ts: number; update: Uint8Array }> = []
  source.on('update', (update: Uint8Array) => steps.push({ seq: steps.length + 1, ts: 1_000 + steps.length * 10, update }))
  const text = source.getText(CONTENT_FIELD)
  for (let i = 0; i < 450; i += 1) {
    if (i % 7 === 3 && text.length > 10) text.delete((i * 17) % (text.length - 3), 3)
    else text.insert(text.length === 0 ? 0 : (i * 31) % text.length, `${i} `)
  }
  const fromStart = (count: number): string => {
    const doc = new Y.Doc()
    for (const step of steps.slice(0, count)) Y.applyUpdate(doc, step.update)
    const result = doc.getText(CONTENT_FIELD).toString()
    doc.destroy()
    return result
  }
  // Past a checkpoint and back before it, forward again, to the start and the end.
  const replay = new Replay(null, steps)
  const wrong = [450, 10, 399, 401, 200, 199, 0, 450, 205, 3].filter((count) => replay.to(count).getText(CONTENT_FIELD).toString() !== fromStart(count))
  check(wrong.length === 0, "the Time Machine's replay gives the text a replay from the start gives, sliding forward and back", wrong)
  check(replay.countAt(1_000 + 99 * 10) === 100 && replay.countAt(0) === 0 && replay.countAt(Number.POSITIVE_INFINITY) === 450, 'and counts the changes made up to a moment')
  replay.destroy()
  const compacted = new Replay({ seq: 100, ts: 1_990, update: Y.mergeUpdates(steps.slice(0, 100).map((step) => step.update)) }, steps.slice(100))
  check(
    compacted.to(0).getText(CONTENT_FIELD).toString() === fromStart(100) && compacted.to(350).getText(CONTENT_FIELD).toString() === fromStart(450),
    'also from a snapshot'
  )
  compacted.destroy()
  source.destroy()
}

// Links in a note's text, and the Yjs ids that name each one (`share/links.ts`).
{
  const text = [
    'See [[Recipe]] and [[Projects/Plan#Goals|the plan]], ![[photo.png|200]].',
    '`[[in code]]` [md](Some%20Note.md) [web](https://example.com) [[#Heading]]',
    '```',
    '[[fenced]]',
    '```',
    '![alt](<pics/a b.png> "title")'
  ].join('\n')
  const links = linksIn(text)
  check(
    JSON.stringify(links.map((link) => [link.ref, link.embed])) ===
      JSON.stringify([['Recipe', false], ['Projects/Plan', false], ['photo.png', true], ['Some Note.md', false], ['', false], ['pics/a b.png', true]]),
    'links are found with their paths: no heading, block or alias, decoded, nothing in code or elsewhere on the web',
    links.map((link) => [link.ref, link.embed])
  )
  check(links.every((link) => text.slice(link.start, link.end).startsWith(link.embed ? '!' : '[')), 'each at its place in the text')

  const doc = new Y.Doc()
  const ytext = doc.getText(CONTENT_FIELD)
  ytext.insert(0, 'a [[Recipe]] b')
  const [before] = idsAt(ytext, [2])
  ytext.insert(0, 'typed in front ')
  const at = linksIn(ytext.toString())[0]?.start ?? -1
  const [after] = idsAt(ytext, [at])
  check(before !== null && before === after, "a link's first character keeps its id whatever is typed before it", { before, after })
  check(idsAt(ytext, [ytext.length, ytext.length + 5]).every((id) => id === null), 'and past the end there is none')

  const seen: Array<[number, number]>[] = []
  ytext.observe((event) => seen.push(touchedBy(event.delta as never)))
  const typing = ytext.toString().indexOf('Recipe') + 3
  ytext.insert(typing, 'X')
  ytext.delete(typing, 1)
  ytext.insert(ytext.length, ' after')
  const current = ytext.toString()
  const recipe = linksIn(current)[0] as NonNullable<ReturnType<typeof linksIn>[0]>
  check(touches(recipe, seen[0] ?? []) && touches(recipe, seen[1] ?? []), 'typing or deleting inside a link touches it')
  check(!touches(recipe, seen[2] ?? []), 'typing elsewhere on its line does not')
  check(linksNear(current, seen[1] ?? []).length === 1 && linksNear(current, seen[2] ?? []).length === 0, 'and the links near a change are those it touched')
  doc.destroy()
}

// --- a vault deleted on the server, kept on a card until its data is gone (0.9.40) ---------------------------
{
  const day = 24 * 60 * 60 * 1000
  const now = 1_000 * day
  const stored = {
    vaultId: 'v1',
    name: 'Notes',
    deletedAt: now - day,
    purgeAt: now + 6 * day,
    purgedAt: null,
    by: 'owner',
    device: 'Laptop',
    replacedBy: null,
    restorable: true,
    serverUrl: 'wss://example.test',
    username: 'alex',
    accountId: 'a1',
    token: 't',
    dormant: true,
    vaultSetting: ''
  }
  const state = parseDeletedVault(JSON.parse(JSON.stringify(stored)))
  check(state !== null && state.dormant && state.token === 't' && state.purgedAt === null, 'the card is read back from data.json as it was written')
  check(parseDeletedVault(null) === null && parseDeletedVault({ ...stored, accountId: 7 }) === null, 'and nothing it cannot act on is taken for one')
  if (state) {
    const record = (changes: Record<string, unknown> = {}) => ({
      vaultId: 'v1',
      sealedName: '',
      deletedAt: state.deletedAt,
      purgeAt: state.purgeAt,
      purgedAt: null,
      by: 'owner' as const,
      sealedBy: null,
      replacedBy: null,
      restorable: true,
      ...changes
    })
    const verdict = (bundle: Parameters<typeof deletedVaultVerdict>[1], at = now) => deletedVaultVerdict(state, bundle, at).kind
    check(verdict({ vaults: [{ vaultId: 'v1' } as never], deletedVaults: [] }) === 'back', 'in the vaults again: taken back elsewhere')
    check(verdict({ vaults: [], deletedVaults: [record({ replacedBy: 'v2', restorable: false })] }) === 'replaced', 'made anew in its place: the name finds the new one')
    check(verdict({ vaults: [], deletedVaults: [record({ purgedAt: now - 1, restorable: false })] }) === 'gone', 'its data cleared: gone')
    check(verdict({ vaults: [], deletedVaults: [] }) === 'gone', 'no longer listed at all: gone')
    check(verdict({ vaults: [], deletedVaults: [record()] }) === 'deleted', 'still there and restorable: the card stays')
    check(verdict({ vaults: [], deletedVaults: [record()] }, state.purgeAt + 1) === 'deleted', 'past its time by this clock while the server still offers it back: the card stays')
    check(verdict({ vaults: [], deletedVaults: [record({ by: 'admin', restorable: false })] }) === 'deleted', "deleted by the admin: shown until it is gone, though only the admin takes it back")
    check(verdict({ vaults: [], deletedVaults: [record({ restorable: false })] }, state.purgeAt + 1) === 'gone', 'past its time and no longer offered: gone')
    check(verdict(null) === 'deleted' && verdict(null, state.purgeAt) === 'gone', 'not asked - unreachable, or the session refused -: the time alone decides')
    const later = deletedVaultVerdict(state, { vaults: [], deletedVaults: [record({ purgeAt: state.purgeAt + day, by: 'admin', restorable: false })] }, now)
    check(
      later.kind === 'deleted' && later.state.purgeAt === state.purgeAt + day && later.state.by === 'admin' && !later.state.restorable && later.state.token === 't' && later.state.dormant,
      "the card takes the server's word on the rest, and keeps its session"
    )
  }
}

// --- the log, shown newest first under This device (0.9.40) ---------------------------------------------------
{
  const text = 'cut off end of a line\n2026-12-01T10:00:00.000Z INFO  started\n2026-12-01T10:00:01.000Z ERROR failed Error: x\n    at a (b.js:1)\n    at c (d.js:2)\n2026-12-01T10:00:02.000Z WARN  odd\n'
  const entries = logEntries(text)
  check(entries.length === 4, 'the log splits into its entries', entries)
  check(entries[2]?.endsWith('at c (d.js:2)') === true && entries[2]?.split('\n').length === 3, "a stack stays with the line that wrote it", entries[2])
  check(entries[0] === 'cut off end of a line' && entries[3] === '2026-12-01T10:00:02.000Z WARN  odd', 'a line cut off at the start is an entry of its own, and the last one ends without a trailing line')
  check(logEntries('').length === 0 && logEntries('\n\n').length === 0, 'an empty log has no entries')
}

// --- a canvas merged three ways (1.1.4, the user's rules of 2026-12-19) ---------------------------------
{
  type Node = { id: string; type: string; x: number; y: number; width: number; height: number; text?: string; color?: string; [key: string]: unknown }
  type Edge = { id: string; fromNode: string; toNode: string; [key: string]: unknown }
  const card = (id: string, text: string, x = 0, y = 0, extra: Record<string, unknown> = {}): Node => ({ id, type: 'text', text, x, y, width: 250, height: 60, ...extra })
  const canvas = (nodes: Node[], edges: Edge[] = [], extra: Record<string, unknown> = {}): string => JSON.stringify({ nodes, edges, ...extra }, null, '\t')
  const later = { mineAt: 2_000, theirsAt: 1_000 }
  const earlier = { mineAt: 1_000, theirsAt: 2_000 }
  const merged = (base: string | null, mine: string, theirs: string, sides = later): { nodes: Node[]; edges: Edge[]; [key: string]: unknown } | null => {
    const result = mergeCanvas(base, mine, theirs, sides)
    return result ? (JSON.parse(result.text) as { nodes: Node[]; edges: Edge[] }) : null
  }
  const ids = (nodes: Array<{ id: string }> | undefined): string => (nodes ?? []).map((node) => node.id).join(',')
  const base = canvas([card('a', 'alpha'), card('b', 'beta', 300)], [{ id: 'e1', fromNode: 'a', toNode: 'b' }])

  const added = merged(base, canvas([card('a', 'alpha'), card('b', 'beta', 300), card('m', 'mine')], [{ id: 'e1', fromNode: 'a', toNode: 'b' }]), canvas([card('a', 'alpha'), card('b', 'beta', 300), card('t', 'theirs')], [{ id: 'e1', fromNode: 'a', toNode: 'b' }]))
  check(ids(added?.nodes) === 'a,b,m,t', 'a card added on each side: both are in the canvas', added?.nodes)

  const dropped = merged(base, canvas([card('a', 'alpha')], []), canvas([card('a', 'alpha'), card('b', 'beta', 300), card('t', 'new')], [{ id: 'e1', fromNode: 'a', toNode: 'b' }]))
  check(ids(dropped?.nodes) === 'a,t' && dropped?.edges.length === 0, 'a card deleted here and left as it was there goes, and its edge with it', dropped)

  const stays = merged(base, canvas([card('a', 'alpha')], []), canvas([card('a', 'alpha'), card('b', 'beta, edited', 300)], [{ id: 'e1', fromNode: 'a', toNode: 'b' }]))
  check(ids(stays?.nodes) === 'a,b' && stays?.nodes[1]?.text === 'beta, edited' && stays.edges.length === 0, 'a card deleted here but edited there stays, with the edit; the edge deleted here and untouched there goes', stays)

  const linked = merged(base, canvas([card('a', 'alpha'), card('b', 'beta', 300)], [{ id: 'e1', fromNode: 'a', toNode: 'b' }]), canvas([card('a', 'alpha')], [{ id: 'e2', fromNode: 'a', toNode: 'a' }]))
  check(ids(linked?.nodes) === 'a' && ids(linked?.edges) === 'e2', 'deleted there and untouched here: the card and its edge go, the edge drawn there stays', linked)
  const drawnTo = merged(base, canvas([card('a', 'alpha'), card('b', 'beta', 300)], [{ id: 'e1', fromNode: 'a', toNode: 'b' }, { id: 'e3', fromNode: 'b', toNode: 'a' }]), canvas([card('a', 'alpha')], []))
  check(ids(drawnTo?.nodes) === 'a,b' && ids(drawnTo?.edges) === 'e3', 'a card deleted there to which an edge was drawn here stays, and the new edge with it', drawnTo)

  const texts = merged(base, canvas([card('a', 'alpha\nsecond line\nthird'), card('b', 'beta', 300)]), canvas([card('a', 'alpha\nsecond line\nthird, theirs'), card('b', 'beta', 300)]))
  const textBase = canvas([card('a', 'alpha\nsecond line\nthird'), card('b', 'beta', 300)])
  const both = merged(textBase, canvas([card('a', 'alpha, mine\nsecond line\nthird'), card('b', 'beta', 300)]), canvas([card('a', 'alpha\nsecond line\nthird, theirs'), card('b', 'beta', 300)]))
  check(both?.nodes[0]?.text === 'alpha, mine\nsecond line\nthird, theirs', "a card's text changed in two lines, one each side: both changes, as a note merges", both?.nodes[0])
  void texts
  const sameLine = mergeCanvas(textBase, canvas([card('a', 'alpha, mine\nsecond line\nthird'), card('b', 'beta', 300)]), canvas([card('a', 'alpha, theirs\nsecond line\nthird'), card('b', 'beta', 300)]), later)
  const sameLineCard = sameLine ? (JSON.parse(sameLine.text) as { nodes: Node[] }).nodes[0] : undefined
  check(
    sameLine?.conflicts === 1 && sameLineCard?.text === 'alpha, mine\nalpha, theirs\nsecond line\nthird' && !sameLine.text.includes('<<<<<<<'),
    'the same line changed two ways: both lines kept inside the card, no markers',
    sameLineCard
  )

  const moved = merged(base, canvas([card('a', 'alpha', 10, 20), card('b', 'beta', 300)]), canvas([card('a', 'alpha', 500, 600), card('b', 'beta', 300)]), later)
  const movedEarlier = merged(base, canvas([card('a', 'alpha', 10, 20), card('b', 'beta', 300)]), canvas([card('a', 'alpha', 500, 600), card('b', 'beta', 300)]), earlier)
  check(moved?.nodes[0]?.x === 10 && moved.nodes[0].y === 20 && movedEarlier?.nodes[0]?.x === 500 && movedEarlier.nodes[0].y === 600, 'the same card moved on both devices: the later move wins', { moved: moved?.nodes[0], movedEarlier: movedEarlier?.nodes[0] })
  const coloured = merged(base, canvas([card('a', 'alpha', 0, 0, { color: '1' }), card('b', 'beta', 300)]), canvas([card('a', 'alpha', 0, 0, { color: '4' }), card('b', 'beta', 300)]), earlier)
  check(coloured?.nodes[0]?.color === '4', 'coloured two ways: the later colour', coloured?.nodes[0])
  const apart = merged(base, canvas([card('a', 'alpha, edited'), card('b', 'beta', 300)]), canvas([card('a', 'alpha', 700, 80), card('b', 'beta', 300)]), later)
  check(apart?.nodes[0]?.text === 'alpha, edited' && apart.nodes[0].x === 700 && apart.nodes[0].y === 80, 'text changed here and the card moved there: both are taken', apart?.nodes[0])

  const plugin = merged(
    canvas([card('a', 'alpha', 0, 0, { styleAttributes: {} })], [], { metadata: { version: '1.0' } }),
    canvas([card('a', 'alpha', 0, 0, { styleAttributes: { border: 'dashed' } })], [], { metadata: { version: '1.0' } }),
    canvas([card('a', 'alpha, theirs', 0, 0, { styleAttributes: {} })], [], { metadata: { version: '1.0' }, frontmatter: { tags: ['x'] } })
  )
  check(
    JSON.stringify(plugin?.nodes[0]?.styleAttributes) === '{"border":"dashed"}' && plugin?.nodes[0]?.text === 'alpha, theirs' && JSON.stringify(plugin?.frontmatter) === '{"tags":["x"]}',
    "another plugin's fields are kept and merged like the rest, on a card and on the canvas",
    plugin
  )
  const orderMine = canvas([card('b', 'beta', 300), card('a', 'alpha')], [{ id: 'e1', fromNode: 'a', toNode: 'b' }])
  const ordered = mergeCanvas(base, orderMine, canvas([card('a', 'alpha'), card('b', 'beta', 300), card('t', 'theirs')], [{ id: 'e1', fromNode: 'a', toNode: 'b' }]), later)
  check(ordered !== null && ids((JSON.parse(ordered.text) as { nodes: Node[] }).nodes) === 'b,a,t' && ordered.text.includes('\n\t"nodes"'), "this device's order of the cards - which lies on top -, theirs after it, written with tabs as Obsidian does", ordered?.text.slice(0, 80))

  check(mergeCanvas(null, canvas([card('a', 'x')]), canvas([card('a', 'y')]), later) === null, 'no base: nothing to merge by, both files are kept')
  check(mergeCanvas(base, '{ not json', canvas([card('a', 'y')]), later) === null && mergeCanvas(base, canvas([card('a', 'x')]), '[1, 2]', later) === null, 'a side that is not a canvas: both files are kept')
  check(mergeCanvas(base, JSON.stringify({ nodes: [{ id: 'a' }, { id: 'a' }] }), canvas([card('a', 'y')]), later) === null && mergeCanvas(base, JSON.stringify({ nodes: [{ x: 1 }] }), canvas([]), later) === null, 'cards without an id of their own: both files are kept')
  const empty = merged('', canvas([card('m', 'mine')]), canvas([card('t', 'theirs')]))
  check(ids(empty?.nodes) === 'm,t', 'an empty file as the base is an empty canvas', empty)
  check(mergeCanvas(base, base, base, later)?.text === base, 'equal sides merge to this text unchanged')
  const both2 = mergeCanvas(base, canvas([card('a', 'alpha'), card('b', 'beta', 300), card('n', 'same new')]), canvas([card('a', 'alpha'), card('b', 'beta', 300), card('n', 'same new, other')]), later)
  const both2Card = (JSON.parse(both2?.text ?? '{}') as { nodes?: Node[] }).nodes?.[2]
  check(both2Card?.text === 'same new\nsame new, other' && both2?.conflicts === 1, 'the same id added on both sides: merged without a base, both texts kept, as a conflict (1.1.5)', both2)

  // --- a canvas merged again and again (1.1.12) ---
  const lines = canvas([card('a', 'one'), card('b', 'beta', 300)])
  const kept = mergeCanvas(lines, canvas([card('a', 'one, mine'), card('b', 'beta', 300)]), canvas([card('a', 'one, theirs'), card('b', 'beta', 300)]), later)
  const again = mergeCanvas(lines, kept?.text ?? '', canvas([card('a', 'one, theirs'), card('b', 'beta', 300)]), later)
  check(kept?.conflicts === 1 && again?.text === kept.text && again.conflicts === 0, 'merged once more with a side it holds already: no line comes twice, and nobody is told again', again)

  const oneCard = (base: string, mine: string, theirs: string): unknown => merged(canvas([card('a', base)]), canvas([card('a', mine)]), canvas([card('a', theirs)]))?.nodes[0]?.text
  check(oneCard('x', 'y', 'x\ny') === 'y', 'a line changed here into the very one added below it there: once', oneCard('x', 'y', 'x\ny'))
  check(oneCard('x', 'x\nx', 'x\nx\nz') === 'x\nx\nz', 'a line someone put there twice stays twice', oneCard('x', 'x\nx', 'x\nx\nz'))
  check(oneCard('Mon\nTue', 'Mon\nfree\nTue', 'Mon\nTue\nfree') === 'Mon\nfree\nTue\nfree', 'the same line put in two places stays in both', oneCard('Mon\nTue', 'Mon\nfree\nTue', 'Mon\nTue\nfree'))

  check(sameCanvas(canvas([card('a', 'x'), card('b', 'y')]), JSON.stringify({ edges: [], nodes: [card('b', 'y'), card('a', 'x')] })), 'the same cards in another order, written another way: the same canvas')
  check(!sameCanvas(canvas([card('a', 'x')]), canvas([card('a', 'x', 1)])) && !sameCanvas(canvas([card('a', 'x')]), canvas([])) && !sameCanvas('{ no', '{}'), 'a card moved, one missing, no canvas at all: not the same')
  check(
    savedTime({ hash: 'h', updatedAt: 9, saved: { hash: 'h', at: 5 } }) === 5 &&
      savedTime({ hash: 'new', updatedAt: 9, saved: { hash: 'h', at: 5 } }) === 9 &&
      savedTime({ hash: 'h', updatedAt: 9, saved: { hash: 'h', at: Number.NaN } }) === 0,
    "when a canvas was saved: its writer's word for this very content, else when the entry was written; no time at all counts as the earliest"
  )

  // Which version an open view was made from when it saved.
  const v0 = canvas([card('a', 'one'), card('b', 'beta', 300)])
  const v1 = canvas([card('a', 'one'), card('b', 'beta', 300), card('c', 'added there')])
  const v2 = canvas([card('a', 'one two'), card('b', 'beta', 300), card('c', 'added there')])
  check(canvasShown([v0, v1], canvas([card('a', 'one'), card('b', 'beta', 300), card('m', 'mine')])) === 0, "a card the other device added is missing: made from the version before it")
  check(canvasShown([v0, v1], canvas([card('a', 'one'), card('b', 'beta', 300), card('c', 'added there'), card('m', 'mine')])) === 1, 'the card is there: made from the version that brought it')
  check(canvasShown([v0, v1, v2], canvas([card('a', 'one'), card('b', 'beta', 777), card('c', 'added there')])) === 1, 'the newest change is missing, the one before is there: made from the version in between')
  check(canvasShown([v1, v2], canvas([card('a', 'one two three'), card('b', 'beta', 300), card('c', 'added there')])) === 1, 'a text written on from what the other device wrote: made from that')
  check(canvasShown([v1, v2], canvas([card('a', 'one, mine'), card('b', 'beta', 300), card('c', 'added there')])) === 0, 'the same text changed another way: made from the version before')
  // Two people tick one box, and the other one adds a card besides (audit 12, L2).
  const ticked = canvas([card('a', 'one'), { ...card('b', 'beta', 300), color: '1' }])
  const tickedMore = canvas([card('a', 'one'), { ...card('b', 'beta', 300), color: '1' }, card('c', 'added there')])
  check(canvasShown([v0, tickedMore], ticked) === 0, "the same change made here by itself is no sign that the other device's version was on screen")
  const there = canvas([card('a', 'one'), card('b', 'beta', 400), card('c', 'added there')])
  check(canvasShown([v0, v1, there, v1], canvas([card('a', 'one'), card('b', 'beta', 300), card('c', 'added there'), card('m', 'mine')])) === 3, 'a card moved there and back in between: made from the newest all the same')
  check(canvasShown([v1, v0, v1], v0) === 1 && canvasShown([v1, v0, v1], canvas([card('a', 'one'), card('b', 'beta', 300), card('m', 'mine')])) === 1, 'a view that puts back what it held in between: made from that, not from the newest, which looks like the oldest')
  check(canvasShown([v0, v1], '{ no') === 0 && canvasShown(['{ no', v1], v1) === 0, 'what is no canvas tells nothing: the oldest')
}

// --- the version two canvases are merged against (1.1.12) ---
{
  const device = (from?: Y.Doc): { doc: Y.Doc; index: AttachmentIndex } => {
    const doc = new Y.Doc()
    if (from) Y.applyUpdate(doc, Y.encodeStateAsUpdate(from))
    return { doc, index: new AttachmentIndex(doc, (path, generation) => Promise.resolve(`${path}#${generation}`)) }
  }
  const exchange = (a: Y.Doc, b: Y.Doc): void => {
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
  }
  const A = device()
  const id = await A.index.add('plan.canvas', 'h0', 1)
  const B = device(A.doc)
  // Both write at the same moment, A twice: one entry stays.
  A.index.setContent(id, 'h0', 'a1', 1)
  A.index.setContent(id, 'a1', 'a2', 1)
  B.index.setContent(id, 'h0', 'b1', 1)
  exchange(A.doc, B.doc)
  const aLost = A.index.entry(id)?.hash === 'b1'
  const [loser, own, parent] = aLost ? [A, 'a2', 'a1'] : [B, 'b1', 'h0']
  check(A.index.entry(id)?.hash === B.index.entry(id)?.hash, 'two entries written at the same moment: both devices have the same one after')
  check(loser.index.mergeBases(id, own, [parent])[0] === 'h0', 'the one whose entry is gone merges against what both had, not against its own version nobody else ever had', loser.index.mergeBases(id, own, [parent]))
  check(!loser.index.replaced(id, own), 'its version was replaced by nobody who knew it')
  loser.index.recordLost(id, own, 1, 1, [parent])
  check(!loser.index.replaced(id, own), 'nor once it is recorded as lost')
  const stands = loser.index.entry(id)?.hash as string
  check(
    !loser.index.setMerged(id, 'older', 'merged', 2, 5, { hash: own, size: 1, since: 1 }) && !loser.index.setContent(id, 'older', 'mine', 1) && loser.index.entry(id)?.hash === stands,
    'a merge or a change decided against a version the index no longer names is not written: the newer one stays'
  )
  loser.index.setMerged(id, stands, 'merged', 2, 5, { hash: 'more', size: 1, since: 1, from: [own] })
  const merged = loser.index.entry(id)
  check(merged?.prev === stands && merged.merged === 'more' && merged.saved?.hash === 'merged' && merged.saved.at === 5, 'a merge names both it was made from, and the later time of the two', merged)
  check(loser.index.replaced(id, own) && loser.index.mergeBases(id, own, [parent])[0] === own, 'what was made from the lost version holds it from then on')
  loser.index.setContent(id, 'merged', 'next', 1, Date.now() + 60_000)
  const next = loser.index.entry(id)
  check(next?.merged === undefined && (next?.saved?.at ?? 0) <= Date.now(), 'an edit after it names only what it replaced, and no time to come', next)

  // A share's base and the entry lie in two maps: one device took someone else's version, the other changed the file at
  // that moment, and of their two entries the second stayed.
  for (const path of ['shared.canvas', 'shared.png']) {
    const one = device()
    const file = await one.index.add(path, 'v0', 1)
    const two = device(one.doc)
    one.index.setContent(file, 'v0', 'theirs', 1)
    two.index.setContent(file, 'v0', 'mine', 1)
    exchange(one.doc, two.doc)
    const kept = one.index.entry(file)?.hash as string
    const [seen, notSeen] = [kept, kept === 'mine' ? 'theirs' : 'mine']
    check(
      one.index.unseen(file, { hash: notSeen, prev: 'v0' }) && !one.index.unseen(file, { hash: seen, prev: 'v0' }) && !one.index.unseen(file, { hash: 'v0' }),
      `${path}: an entry made from the version before the one a share's base names never saw that one`
    )
    check(
      !one.index.unseen(file, { hash: notSeen, prev: 'v0', into: seen }) && one.index.unseen(file, { hash: notSeen, prev: 'v0', into: 'another' }),
      `${path}: one that merging the base's into it left as it was has seen it - another version's merge says nothing of this one`
    )
    check(!one.index.unseen(file, { hash: notSeen }) && !one.index.unseen(file, { hash: notSeen, prev: 'gone' }), `${path}: without a trace of where the base's version came from, nothing is said of it`)
  }

  // Records of before 1.1.12 name nothing they were made from.
  const old = device()
  old.doc.getMap('attachments').set('f', { path: 'old.canvas', hash: 'x2', size: 1, updatedAt: 2 })
  old.doc.getMap('versions').set('f:x1', { fileId: 'f', hash: 'x1', size: 1, since: 1, at: 2 })
  check(old.index.mergeBases('f', 'x1', []).join() === 'x1' && old.index.mergeBases('f', 'x9', []).length === 0, 'an older record is still one to merge against, an unknown version none')
}

console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exit(failures.length === 0 ? 0 : 1)
