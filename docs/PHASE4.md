# Phase 4 — attachments (0.5)

Agreed with the user on 2026-10-10; the specification the implementation follows.
Order of work, each step with its tests and a commit:

1. Attachments between one's own devices.
2. The trash and earlier versions of attachments.
3. Attachments of shared notes, and sharing the notes a note links to.

The first build the user installs is 0.5.0, every later one a patch.

The rules are the ones that hold for notes: the server learns nothing it does not have
to, and nothing it does can destroy a file on a device. What the server can see:
how many blobs there are, their sizes and when they come and go, and which blobs
belong to which shared note. It sees no names, paths or content.

## What is synced

- Every file in the vault that is not Markdown: images, PDFs, audio, video, `.canvas`,
  anything else. Markdown stays on the CRDT. Everything else is an immutable,
  encrypted **blob**. `.canvas` is JSON and a blob like the rest; since 1.1.4 two of its
  versions changed on two devices are merged card by card against the one both agreed on
  ("A canvas merged", below), never through a CRDT - and since 1.1.6 one this vault and a
  shared note or folder both changed ("A shared canvas merged").
- Not synced: what the exclude globs match (the same list as for notes), Obsidian's
  config folder and everything else Obsidian hides (dot folders; plugins and their
  settings are a milestone of their own, after 1.0.0), and files over the server's limit.
  A file moved into an excluded folder on one device is moved there on the others, as a note is
  (1.1.22), and nothing of it syncs from then on. What lies in there is each device's own (1.1.23):
  - A delete there is this device's alone; the others keep theirs. Before, an archive emptied on the
    laptop was emptied everywhere. Someone else's shared note deleted there is not left either.
  - Something of this device's own at that name stays what it is; what is moved in elsewhere lies
    beside it here, and is this device's own from then on.
  - What is written in there goes to nobody, and nothing written elsewhere over it (1.1.24): a copy
    nobody wrote in goes on following its note, one written in stays as it is until it is moved out,
    and is merged then. Before, an archived note that was shared still gave away what was written in
    it, with the next change from elsewhere or with every keystroke in an editor left open.
  - A move travels on: out of the folder on one device, it is out of it on all, those that had
    deleted it included, and syncs again, with what was written meanwhile.
  - The exclusion taken back, with the next start everything the account still has there comes to
    every device again, what was deleted in there too: no device ever told the account of that delete. Until then its
    content stays on the server.
- A file over the limit stays on the device, and the log says so once. *(A mark in
  the file's menu is not built yet.)*

## Identity: the vault index

The index document gets two maps next to `files`. They are separate because a device
on 0.4 treats every entry of `files` as a note.

```ts
// ATTACHMENTS_FIELD: fileId -> AttachmentEntry
interface AttachmentEntry {
  path: string
  /** SHA-256 of the content, hex. A device compares its file against this. */
  hash: string
  size: number
  updatedAt: number
  /** The content this one replaced, as its writer knew it. */
  prev?: string
  deletedAt?: number
  purgedAt?: number
  /** The file came in through a shared note, under this link. Absent for the vault's own. (step 3) */
  via?: { docId: string; ref: string }
  /**
   * Where the content lives while it is someone else's blob: until the file is
   * changed here or the share ends. Absent once the content is in this vault's store.
   */
  remote?: { account: string; vault: string; blob: string; key: string }
}

// VERSIONS_FIELD: `${fileId}:${hash}` -> { fileId, hash, size, since, at }
```

- **`fileId`** = HMAC(vaultKey, `file::<path>::<generation>`), taking the first
  generation the index does not know. This is `deriveDocId` with a label of its own,
  and invariant 5 holds for it the same way. Two devices adopting the same file reach
  the same id, and a rename keeps it.
- **The blob of a file of the vault's own** follows from its hash (below), so the entry
  stores only the hash. An entry with `remote` points into someone else's store until
  the file is changed here or the share ends.
- **Earlier versions** are kept in a map of their own, with one key per version and
  nothing else written there. Two devices recording versions at once therefore never
  overwrite each other, which they would if the versions were a list inside the
  entry. Every replacement is recorded by the device that made it, with `since` (when
  that content became current - the entry says so itself since 1.1.20, `AttachmentEntry.since`; its `updatedAt` is
  written by a rename, too) and `at` (when it was replaced). Whether its content
  is kept is step 2's business: a version that was current for less than 10 minutes
  is not, so a file a program rewrites every few seconds does not fill the store.
- **An entry is replaced whole.** Of two devices writing the same file at once, one
  write is simply gone from the index, and its device would take the other version
  for news and overwrite its own. So every entry names what it replaced (`prev`), and
  the version records double as the file's lineage: a device takes another version
  only if that version replaced its base knowingly - `prev` or a version record says
  so. Otherwise both are kept. The same holds for a delete: a file goes only if
  whoever deleted it had seen this device's content. *(As built; found while
  building, checked in `test:vault` by holding back both devices' index changes.)*
- Deleting writes a tombstone, as for notes.

## Blobs

```
hash     = SHA-256(plaintext)
blobId   = HMAC(HKDF(vaultKey, "mycel blob-id"), hash)    128 bits, hex
blobKey  = HKDF(vaultKey, "mycel blob:<blobId>")
```

- **Content-addressed:** the same content gives the same blob. Uploading again changes
  nothing, two devices adding the same file upload it once between them, and a device
  can tell from the index alone whether its file is the version the index names. The
  id is keyed, so the server cannot test whether a vault holds a file it knows.
- **The key is derived,** so nothing is stored. It leaves the vault only inside a
  shared note's attachment list (step 3).
- **Format:** the plaintext is cut into 4 MiB chunks; the last one is shorter, and an
  empty file is a single empty chunk. Chunk *i* of *n* is AES-256-GCM under a fresh IV
  with associated data `blob:<blobId>#<i>/<n>`, so a dropped, reordered or swapped
  chunk fails to decrypt. On the server the chunks lie end to end, each
  `iv(12) ++ ciphertext ++ tag(16)`, so chunk *i* starts at `i × (4 MiB + 28)`.
- **After downloading,** the device checks the plaintext's hash against the entry
  (or, for a shared one, against the list).
- **Memory:** Obsidian reads a file whole, and WebCrypto hashes it whole, so a file
  sits in memory a few times over while it is hashed and encrypted. That is one
  reason for the size limit. Downloads and re-encryption go chunk by chunk, and at
  most 64 MB of file content is in hand at once; a larger file runs on its own.

### New invariants

- **An entry never names content the server has not confirmed.** Upload first, then
  write the entry, like the outbox for notes. A device that sees an entry can always
  fetch it.
- **A local file is overwritten or trashed only once the server holds its content.**
  This is invariant 2 for files: the blob is the backup, restorable for the
  retention. Before replacing or trashing a file, the device asks whether the server
  has its blob and uploads it if not. That covers a server that lost data.
- **Without a base, never delete; conflicts keep both** (invariants 3 and 4,
  unchanged). For a file, "keeping both" means two files.

## Server

```
users/<account>/<vault>/blobs/<blobId>           the chunks, end to end
users/<account>/<vault>/blobs/<blobId>.json      size, created, the rooms it is attached to
users/<account>/<vault>/blobs/.upload/<blobId>   an upload in progress
```

Routes. They all need a token, and every one names whose store and which vault, so
reading someone else's store in step 3 needs no new ones. The vault must be the
caller's unless stated otherwise *(as built)*:

- `POST /blobs/:account/:vaultId/have {ids}`: which of these are complete.
- `GET /blobs/:account/:vaultId/:blobId`: `{ complete, count, received, size }` - for
  an upload under way, how many chunks arrived, so it can resume.
- `PUT /blobs/:account/:vaultId/:blobId/:chunk?count=n`: one chunk, raw
  `application/octet-stream` (not base64 JSON). Chunks arrive in order; one the
  server has already is acknowledged again. Every chunk but the last has exactly the
  full size, which keeps the offsets computable. The last chunk completes the blob.
  If the blob is already complete, the first chunk is answered "complete".
- `GET /blobs/:account/:vaultId/:blobId/:chunk`: one chunk. With `?room=doc:<docId>`
  allowed to anyone who may read that room, if the blob is attached to it, and to
  someone whose share of that room ended and who has not forked yet (step 3).
- `POST /log/:room/attachments {attach, detach}`, each a list of
  `{ account, vault, blob }`: which blobs a shared note's list names. Attaching is
  allowed for one's own blobs in a room the caller may write to. Detaching is allowed
  to the blob's account and to the room's owner. The room's `meta.json` and the
  blob's `.json` both record it.
- `POST /blobs/:account/:vaultId/purge {ids}`: deletes those blobs and keeps every one
  still attached to a room. Answers which ones went.
- `.env`:
  - `MYCEL_MAX_FILE_MB`: default 100, shown in `/auth/config` so the
    plugin does not try larger files.
  - `MYCEL_QUOTA_MB`: per account, default none. With open registration,
    this is what keeps a stranger from filling the disk.
  - Over a limit the server answers 413 or 507. The device keeps the file, says so
    once, and tries again later.
- Purging a room detaches its blobs. The account sweep deletes the folder with
  everything in it, and invariant 21 is unchanged.

## Step 1: one's own devices *(built, 0.5.0)*

`sync/AttachmentStore.ts`, next to `DocStore` and not inside it, with
`sync/AttachmentIndex.ts` (the two maps) and `sync/Blobs.ts` (transfers). It has one
lock per `fileId`, the way `DocStore` has one per note, and takes memory only after
the lock and never nested.

**Per device,** `StateStore` keeps `fileId -> { path, mtime, size, hash }`: the
version this device last saw its file and the index agree on. This is the **base**,
like the base text for notes. `mtime` and `size` save hashing an unchanged file on
every start.

**Something changed here** (create or modify, 2 s after the last write since
programs write in pieces; or the scan finds `mtime` or `size` different from the
state):

1. Read the file and hash it. If the hash equals the entry's, record agreement. That
   covers the device's own write coming back and a mere touch.
2. Upload it, unless the server already has it.
3. Under the lock, look at the entry again:
   - **No entry:** `ensure` a `fileId` and write the entry.
   - **The entry still has the base's hash:** write the new hash with `prev`, and
     record the replaced version.
   - **The entry moved on** (another device changed the file too), or there is no
     base: this is a conflict. The index's version is downloaded first - if that
     fails, nothing has changed and nothing is left behind to duplicate. Then this
     device's content becomes a new file `<name> (conflict <YYYY-MM-DD HHmm>).<ext>`
     next to the original, with an entry of its own (it is uploaded already), and the
     original path gets the index's version. A notice names both files.
   - **The entry is a tombstone:** an edit here wins over a delete there, as for
     notes, so the entry is revived with this content.

**Something changed elsewhere** (an index change, the same pass as for notes):

- **A live entry with no file here and no state:** pull it if it is within this
  device's download limit, otherwise leave it until a note needs it (below). A file
  that is not here was not deleted, as with notes today.
- **The entry's hash differs from the base:**
  - The file here still has the base's hash, and the new version replaced that base
    knowingly: download the new version, check it, `modifyBinary`, record the new
    base.
  - The file changed here too, or the new version never saw this device's: the same
    conflict as above.
- **A rename:** `vault.rename`, never `fileManager.renameFile`. The links in notes
  have already been rewritten on the device that renamed the file, and those edits
  travel with the notes. Rewriting them here again would insert them twice.
- **A tombstone:** if the file here still has the base's hash, it goes to the trash
  with `fileManager.trashFile`, so the user's trash setting applies. If it changed
  here, it is revived with this device's content, and a notice says so.
- **Two vaults meeting for the first time,** with the same path and different
  content: there is no base, so both are kept. The index's version takes the path,
  and this device's becomes the conflict copy.
- **Two ids at one path** (a rename racing between devices): with the same hash, the
  sorted-first id stays and the other gets a tombstone; with different hashes, the
  other becomes a conflict copy.
- **A deleted folder** sweeps its attachments, like `onDeleteFolder` for notes.
- **A file gone without an event** - deleted while Obsidian was closed - is fetched
  again, as a note is, rather than deleted everywhere.
- **A note renamed to another extension** (`Draft.md` to `Draft.txt`) is a deleted
  note and a new file. Before, the note's entry stayed and was pulled back in next to
  the file. *(As built; `DocStore.onRename`.)*

**The download limit** is set per device in `data.json` as
`attachmentDownloadLimitMb` - in the settings an empty field, stored as -1, means
everything, and 0 only what a note needs. The default is everything on desktop and
10 MB on a phone (`Platform.isMobile`).

- Larger files come when a note that embeds or links them is opened. The note's
  unresolved links are matched against the index by exact path, path suffix and name.
- The note's menu offers "Download attachments", and the settings offer "Download
  everything now".
- Files created on a device are always uploaded, whatever its limit.

**Self-healing:** on start and on every reconnect - a server that comes back may be
one restored from a backup - each device sends one `have` with the blobs of every
file it holds, and uploads what the server lacks. A server that lost blobs therefore
gets them back from any device that still has the file (`test:recovery`). A download
that finds no blob is tried again 30 s later. Invariant 19 is unchanged for the
index: structure keeps the union.

**A server from before attachments** says no `maxFileBytes` in `/auth/config`; the
plugin then syncs notes only and says so in the log.

**The status bar** shows transfers while they run, for example `↑2 ↓1`.

**Hardened in 0.5.1,** after canvas cards arrived without their names on the user's
devices *(as built)*:

- mtime and size never decide anything; they only let a scan skip a file. A base
  records the stat the file had when it was read. Recording the stat after the upload
  instead made a canvas that saved its card's name during the upload look sent.
- A modify event always reads the file. A scan every 60 s (`rescanMs`) compares
  every file with its base, for changes no event reported.
- Right before a file is overwritten, made a conflict copy of, or trashed, the device
  checks it still holds what was read (`stillHolds`: the stat, else the content). A
  canvas that saved while the other version downloaded lost that save.
- A view showing the file may save what it held just after another device's version
  was written into it. A change within 5 s of such a write, to a file open in a leaf,
  is therefore not an edit on top of that version: this device's content stays at the
  path, and the other version is kept next to it (`keepTheirsAside`) - not the other
  way round, which would make the view save again.

## Step 2: the trash and earlier versions *(built, 0.5.2)*

*As built:*

- **"Deleted notes and files…"** (`Trash.list`, `TrashModal`) lists both, newest first;
  restoring a file revives its entry at its path or as `<name> (restored).<ext>` and
  fetches it, whatever the download limit.
- **"Version history"** is in a file's menu and the same command as a note's (`FileVersionsModal`):
  versions within the retention that were current for at least 10 minutes, with a
  preview for images. Restoring is an edit - what the file holds now becomes a
  version first, even a change not taken in yet. "Save as a copy" makes
  `<name> (version <date>).<ext>`, named in the index straight away (its content is
  on the server already).
- **Cleaning up** (`AttachmentStore.cleanUp`) runs in the trash pass, 60 s after start
  and every 6 hours. Content goes when no live entry, tombstone within the retention
  or lasting version within it names it. A version current for less than 10 minutes
  loses its content but keeps its record (`purgedAt`) as lineage until the retention
  ends; then every record goes. Nothing leaves the index before the server confirms
  the content gone.
- **The server keeps a blob for 10 minutes after its last upload**, whatever it is
  asked (`MYCEL_PURGE_GRACE_S`); uploading content it has restarts that.
  A device that uploads content the server already has names it a moment later, and
  another device cleaning up just then would delete it underneath. The purge answers
  what it kept, and that is asked about again next time.
- **The settings show** what the account stores (`GET /blobs/:account/usage`).
- *0.5.3, after the user's first look:* the trash is also in every folder's menu
  (showing what was deleted in that folder) and in the settings, not only a command.
  A note's version history renders a version as Markdown; a picture it embeds that
  the vault no longer has - deleted since, or never downloaded here - is shown from
  the server (`AttachmentStore.embedTarget`), a deleted one with a Restore button.
- *Left:* content uploaded but never named - a crash between upload and index - is
  never cleaned up; healing would put it back only if a device held the file.

*As specified:*

- **"Deleted notes…" becomes "Deleted files…"** and lists notes and attachments, with
  the same history retention. Restoring an attachment revives its entry at its path,
  or as `<name> (restored).<ext>` if the path is taken, and downloads it.
- **"Version history"** (until 0.5.7 "Earlier versions") is in an attachment's menu. It lists the versions within the
  retention, with a preview for images. Each can be restored, which is an edit, so
  the current version becomes a version in turn, or saved as a copy next to it.
- **Cleaning up** runs on any device of the account, in the trash pass:
  - A blob of the vault's store goes when none of these still names it: a live
    entry, a tombstone within the retention, or a version within the retention. The
    server keeps whatever is attached to a room.
  - Version records past the retention leave the map, and tombstones get `purgedAt`.
  - A retention of 0 keeps everything.
- **Space:** a 20 MB PDF annotated in ten sittings keeps ten versions, 200 MB, for
  the retention. The settings show the account's total as the server reports it.

## Step 3: shared notes *(files built, 0.5.4; linked notes, 0.5.5)*

*As built, where it differs from or adds to the specification below:*

- **Copied, not referenced.** Whatever comes in through a shared note is copied
  into this vault's own store at once (`AttachmentStore.deliver`: download from the
  sharer's store with the key from the list, check the hash, upload) and named in
  the index with `via: { docId, ref }`. There is no `remote` field: everything from
  steps 1 and 2 - downloading, healing, versions, the trash, cleaning up - holds for
  such a file unchanged, and a share that ends has nothing left to copy. The price:
  the server holds a shared file once per account.
- **The base is the vault's, not a device's**: `sharedBases` in the index document,
  `docId:ref -> { hash, path, prev? }`. "Here" means this vault - its index, on every
  device - so every device of the account decides the same; a base per device made
  one device take its sibling's change for someone else's and bring in a copy.
  `prev` is the list version this vault replaced when it published: base and list
  travel in different rooms, and a list still showing that version has not caught
  up yet - it is no news, and no conflict.
- **List entries name what they replaced** (`prev`), and a version is taken only if
  it replaced this vault's knowingly (invariant 24). A list version that never saw
  this vault's change is a conflict: this vault's version is kept as a file of its
  own next to it (`keepAsideAndAdopt`), and the file takes the list's.
- **A link nobody lists yet waits 10 s** (`claimDelayMs`) before a device lists its
  own file for it, so the device that added the link names its file itself, not
  another one that happens to have a file of that name.
- **A renamed link** - the original renamed, Obsidian rewriting the note - moves the
  file that came in under the old name rather than bringing in a second one.
- **Whether a note's files go along** is `share.attachments` in the note's document,
  set by the share dialog (on by default) and changeable in "Who has access". A note
  shared before 0.5.4 has no value, which counts as off: nobody was asked.
- **Server:** `POST /log/:room/attachments` records what a note's list names; reading
  someone else's blob takes `?room=` and access to that note. Purging keeps a blob any
  note names. The room going (purge, owner removed) drops its records.
- **Linked notes (0.5.5)** are collected when the dialog opens (`share/LinkedNotes.ts`):
  links, embeds and frontmatter links that resolve to a note, followed breadth first
  and only through notes that go along - the links of a note that stays behind lead
  nowhere on the other side. Each lands at the path of the first link that reached
  it, cleaned of `./`, `../` and a leading `/` (`landingTitle`); the receiver's
  `freePath` turns the sealed title's folders into folders and never climbs out of
  the share folder. A receiver before 0.5.5 flattens `Ideas/Roadmap` into
  `Ideas Roadmap.md`.
- **A note the person has already is left alone**, because sharing it again would
  overwrite their access and its title on the server. For the note the dialog is
  opened on that is a choice, so the dialog (0.5.6) says the person has it, with
  which access, starts from that access and reads "Share again". A linked note shared before
  keeps its own choice about files - it applies to everyone in it, and nobody saw it
  in the dialog.
- **The receiver takes incoming shares one pass at a time** (`checkIncoming`): a note
  and its linked notes arrive as one notification each, and several of them accepted
  together give one notice.
- **Not built:** the delivered file's resolution check runs only once the file is
  there.

### The attachment list

Every shared note's document carries, next to its `content`, a `Y.Map`
(`NOTE_ATTACHMENTS_FIELD`). Each link that appears in the note maps to:

```ts
interface SharedAttachment {
  /** Whose store holds the content. */
  account: string
  vault: string
  blob: string
  /** The blob's key, base64. Readable to whoever can read the note, and to no one else. */
  key: string
  hash: string
  size: number
  updatedAt: number
  /** The account that set this version. */
  by: string
}
```

The note's settings sit in a second small map, holding for now only `attachments:
boolean`. It is the owner's choice per note, not per person: everyone in a note
reads the same document. The share dialog sets it, and "Access…" changes it later.

Because the list lives in the note's document, it is encrypted under the note's
epoch key and has the note's history. Revoking and forking apply to it with no extra
work, and the server needs only the attach records. The list is never written into
a pristine document. Doing so would stop the note's file from being seeded
(invariant 18).

- **A ref is the link path** as Obsidian's metadata cache reports it (embeds, and
  links to files that are not Markdown), without `#…` and `|…`, and decoded for
  Markdown-style links. Links to notes are not attachments.
- **Publishing:** a device with write access to the note publishes a ref when the
  link resolves, in its own vault, to a file whose content differs from the list's
  and the file changed here since this device last agreed with the list. In that
  case it uploads the content to its own store, attaches the blob to the room and
  writes the entry. If the list is what changed, it applies the list instead. This
  is the same three-way rule as in step 1, with a base per (note, ref) kept on the
  device.
- **Delivering:** a ref with no file behind it here becomes an entry with `via` and
  `remote`, at
  `<share folder>/Attachments/<ref>` with leading `./` and `../` removed. Obsidian
  also resolves a link by the end of its path, so `![[Assets/diagram.png]]` finds
  `Shared/Attachments/Assets/diagram.png`. This applies to everyone, owners
  included: whatever came in through a share lands in one place. If that path is
  already taken by something else, the file goes to
  `<share folder>/Attachments/<note title>/<ref>`. Afterwards
  `getFirstLinkpathDest(ref, notePath)` checks that the link really resolves to
  this file. If a file of the user's own with the same name wins instead, the log
  and a notice say so. Links are never rewritten, because that would change
  everyone's text.
- **A delivered file belongs to the vault** like any other. It is in the account's
  index, so the account's other devices see it, and the download limit applies. Its
  content stays in the sharer's store (`remote`) until the file is changed here.
  Changes are always uploaded to one's own store, and the entry then drops `remote`
  and keeps `via`. This mirrors notes: a shared note lives in its owner's folder,
  and the recipient's index only points at it.
- **Read access only:** the device never publishes. An edit stays local, and the next
  version from the list is a conflict, so both are kept.
- **Removing a link** from the note: a writer's device drops the ref from the list.
  The files others received stay with them; there is no remote delete. The owner's
  device detaches blobs that have not been in the list for longer than the retention.

### Deleting means leaving that file

Deleting a file that a shared note's list names, whether the file was delivered or
is one's own, records `<docId>:<ref>` in the index under `declined`.
No device of the account delivers or applies that ref again, not even a new version.
The file stays with everyone else, and the note stays shared. Restoring the file from
the trash removes the record, and the file follows the list again.
For a delivered file, the list's entry and the tombstone's `via` say which ref it
was. For a file of one's own, the device checks the lists of the shared notes that
link to it (`metadataCache.resolvedLinks`).

### When a share ends

Invariant 20 extends to files. The forking device copies every delivered attachment
of that note still pointing into someone else's store into its own: download a
chunk, decrypt, encrypt under its own key, upload. The hash is known from the
list, so the new `blobId` is known before reading anything, and no file has to fit
in memory. The server keeps those blobs readable for the former member until their
fork is done, as it keeps the frames. Files above a device's limit are copied all the
same; the copy goes to the store, not to the disk.

### The share dialog

- **"Share the attachments"** is on by default. The description gives the count and
  size, for example: "3 files (4.2 MB) this note embeds or links go along, and
  whatever the other side adds comes to you. Applies to everyone the note is shared
  with."
- **"Also share the notes it links to"** is off by default and appears when the note
  links to other notes. It names how many there are and lists them, following links
  recursively; notes that cannot be shared are listed as such (someone else's,
  excluded, not synced yet). It acts once, when the share is created, and shares
  each listed note with the same person, access, history and attachment choice.
  Links added later are not shared automatically, because that would share notes
  without anyone having seen the list.
- **Linked notes land below the share folder at their link path,** so links between
  them resolve: `[[Projects/Plan]]` becomes `Shared/Projects/Plan.md`. For that, the
  sealed title may carry folders.

## Tests

- `test:merge`: blob encryption (chunks, a chunk dropped, reordered or swapped, the
  last chunk dropped, an empty file), deriving ids.
- `test:rooms`: the blob routes, limits and quota, access through a room, purge
  sparing attached blobs, the sweep.
- `test:vault`: the fake vault gets binary files (`readBinary`, `createBinary`,
  `modifyBinary`) and, for step 3, a small metadata cache. Covered there:
  - create, modify, rename and delete across three devices;
  - a conflict, two vaults meeting, the download limit;
  - a remote delete of a file changed here;
  - for step 3: publishing, delivering, declining, read access, and the fork copy;
    the linked notes a share dialog lists, and where they land.
- `test:recovery`: a server that lost its blobs gets them back.

## A canvas merged (1.1.4)

The user's rules (2026-12-19; `mergeCanvas` in `shared/canvasMerge.ts`). Where every other file is kept twice -
changed here and on another device since both last agreed (`AttachmentStore.conflict`) -, a canvas is merged by the
`id` of each card and edge against that agreed version, whose blob is fetched again by its hash:
- added on one side: taken;
- deleted on one side and as it was on the other: gone; changed on the other - its text, its place, an edge drawn to it -:
  it stays;
- a card's text changed on both sides: the notes' merge (`threeWayMerge`, no markers); only the same line changed two
  ways keeps both lines, one under the other, inside the card, with a notice;
- any other field changed two ways - a card moved, resized or coloured on both devices -: the later change, by when
  each version was saved (1.1.12, below);
- fields of other plugins kept as they are, this device's order of the cards (which lies on top), tabs as Obsidian
  writes them.
The merge is uploaded, written into the file and named in the index with the other device's version as what it
replaced (`AttachmentIndex.setMerged`): that device takes it as news (invariant 24). Both versions it was made from
stay in the file's version history. No agreed version, one that cannot be had, or a side that is no canvas this can
read (not JSON, a card without an id of its own): two files, as before.

## Two devices drawing at the same time (1.1.12)

The user's wish (2026-12-28): a canvas closer to live. It stays a file, saved whole by Obsidian and sent whole - about
two seconds after a change, which are Obsidian's own. What was ours is gone: a canvas is sent 0.2 s after it was saved
(`canvasSettleMs`), not 2 s; the wait is for programs that write a file in pieces, which Obsidian does not. Sent that
soon, two devices meet far more often, and what met ended as a second file or, once, without a card. So:

- **When it was saved** (`saved: { hash, at }` on an entry, `savedTime`) decides the later change, not when it was
  sent: a device that came back late won with a move made an hour before the other's, and a rename counted as a
  change. It names its content, as an older plugin puts a new content into the entry and leaves the rest standing; without
  it the entry's time counts, as before. A shared note's and folder's list carries it too (someone else's clock, as before).
- **What a version was made from** is kept: `prev`, and `merged` for the other side of a merge, on the entry and on the
  version records. Two devices saving at the same moment write the index entry both, and a `Y.Map` keeps one: the
  device whose entry is gone took its own version for the one both had agreed on, and kept two files. The base is now the
  last version both were made from (`AttachmentIndex.mergeBases`) - the next older when its content is gone. A version that was in the
  index only until such a write is recorded by its device (`recordLost`, `lost`), so what is made from it can be traced,
  but was *replaced* by nobody who knew it (invariant 24) unless the entry was made from it. A device keeps the parents
  of what its file holds (`AttachmentState.from`), for a restart in between.
- **An open view that saves over the other device's version** just written into the file (`staleSave`) is merged with it,
  not kept twice. What the view was made from its cards tell (`canvasShown`): a card or edge one of
  the last versions brought means that version or a later one - by its id, never one merely changed alike, which both may have
  done (1.1.13) -; beyond that, the version whose changes the save has. It is
  a stale save only if that is not the newest. The device writes down that such a save is waiting
  (`AttachmentState.over`): on a slow network, or with none and a restart, it was taken in after the five seconds
  such a save is looked for, as an edit of the other device's version - whose cards were gone as if deleted here.
  A view that puts back exactly what it held a second time in a row gets two files: merging would go on for ever.
- **A line both sides have stands once** in a card whose same line both changed (`once` in `threeWayMerge`, the canvas
  only): merged every few seconds, a card's text grew by its own lines every time. When one side holds all the other
  says, nobody is told of a conflict. Nor does a line stand right below itself that neither side has so
  (`withoutRepeats`); equal lines further apart stay, as two people may have meant both.
- **A merge that adds nothing to one side is that side**, byte for byte: written anew, two devices merging the same went
  on replacing each other's order of the cards.

- **The entry is written only over the version it was decided against** (1.1.13, audit 12, H1; `setContent`, `setMerged`). While
  the merge was written into the file, another version could come in, and was then named as replaced by a merge that never
  had it: 13 of 300 cards drawn were gone. The merge is merged with that one now.

`test:canvas` has a case for each, and `chaos`: two devices adding, moving, writing in and deleting cards on three canvases, their
views saving late, over a network with a delay. No card may be gone that nobody deleted, no card repeat its lines, no second
file appear. `MYCEL_CANVAS_SEED` runs others.

## A shared canvas merged (1.1.6)

**Two devices of the one who shares it** (1.1.13, audit 12, M1; for every kind of file): one takes someone's new version - the
entry in the vault index and the base it was agreed on -, the other saves its own at that moment. The two lie in maps of their
own, and the index may keep the second entry beside the first's base. Read as "changed here since", it went out in the place of
a version it never saw. `AttachmentIndex.unseen` tells it by what each was made from: both are kept, a canvas is merged.

A canvas of a shared note or a shared folder that this vault and the note's or folder's list both changed
(`versionStep` says `keep-both`) is merged by the same rules (`AttachmentStore.mergeShared`), against the version both
were made from (`mergeBases` in `share/sharedVersion.ts`), the first of them this vault's store has - one only named,
as replaced or held, may never have come here (1.1.7):
- the one this vault last agreed on, when the list's version replaced exactly that - changed here and there;
- the one this vault's version replaced in the list, when someone put theirs in at the same moment and theirs stayed;
- the one the list's version this vault took had replaced (`SharedBase.parent`), when another version put in at the
  same moment comes in after it - what everyone else sees while two people's versions arrive one after the other;
- any version this vault's is known to hold (`SharedBase.holds`, below), when the list's was made from it: two devices
  that merged the same two versions, each as its own and the other's, made two files alike but for the order of their
  cards and which side's line of a card both changed comes first;
- the one this vault agreed on, when the list's version names it among those it holds (1.1.7), tried right after the
  first case: a merge of it and someone else's. A reader, who never puts a version in, met two writers' merges one
  after the other, the second made from the first one's other side, and kept two files - in CI, not in runs here;
- whatever else both versions are known to hold (1.1.12), an older one, tried last: that same reader again, whose store had
  never had the version the second merge was made from.
Otherwise nobody knows, and both files are kept, as before. A list's version this file had before is merged only against
the one its writer made it from (1.1.7) - against an older one, what both have would come twice: two writers who merged
the same two versions each took the other's in again, one got its own back and put it in made from the other's, and a
reader that had taken in both kept two files. The list's version is copied into this vault's store
first. The merge takes the file on every device of the account, both versions it came from in its history
(`setMerged`), and this vault agrees on the list's version; someone who may write puts the merge into the list naming
the list's version as the one it replaced, which the other side then takes as news (invariant 24). A reader's merge
stays in their vault, as a reader's change does, and the next version is merged into it again. Two devices of one
account merging at once make the same file: the same three versions and times give the same merge; merged from the two
sides, they differ, and are merged once more as above. The later of two
changes to one field is decided by the times the versions name (since 1.1.12 when they were saved) - someone else's clock, which the user accepted
(2026-12-19).

What the merge needed of the lists:
- **A base names the write that put its version into the list**, a shared note's as a folder's did (`SharedBase.write`,
  `writeOf`, `docHolds`): a device whose note has not received that write yet decides nothing about the file.
- **A write lost to one made at the same moment is made again.** A `Y.Map` keeps one of two concurrent sets by their
  clients, not by which knew more, so a version a merge replaced could come back after the merge - two devices of one
  account each put in the same new version, one of them late. `wait` meant this vault's own write was still on its
  way; with the write held and the list still naming what it replaced, it is lost, and it goes in again. A list version
  that names this vault's as the one it replaced is taken (`adopt`), even when it is the one this vault's replaced:
  someone put it back knowingly.
- **A list's entry names the versions it holds** (`holds`, a few at most: the one it replaced, for a merge the other one
  it took in, and what its writer's base held), and a base keeps them. A version that comes back into the list by a
  write that knew neither this vault's version nor the one it agreed on, and that this file had before or its version
  holds, was made before a later one and came in after it: what it holds is in this vault's version already, which goes
  back in from someone who may write (`versionStep`'s `had`, the step `publish`); a reader keeps theirs. Kept twice,
  every device that had the merge from someone else made a copy of it - and shared it into the folder.
- **The bases of canvases and the versions they name stay through a clean-up** (`canvasBases`): a version current for
  minutes keeps no content otherwise, and a canvas two people draw on goes back and forth that fast.

## To verify on a device

- Obsidian resolving a link by the end of its path, and which file wins when two
  share a name.
- Binary writes and the events they fire, `requestUrl` with binary bodies on mobile,
  and memory with large files on a phone.
