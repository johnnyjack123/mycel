# Mycel

Obsidian plugin plus a small self-hosted server. Two features, one mechanism:

1. **Vault sync** across the owner's own devices. This is the primary purpose.
2. **Live collaboration** on single notes shared with other people. Secondary.

Both run on Yjs CRDTs, end-to-end encrypted: the server stores and relays
ciphertext and cannot read a note. Every markdown note is CRDT-backed
permanently — there is no per-note on/off switch, because leaving CRDT territory
is what makes merging impossible and destroys data. Every other file of the
vault (images, PDFs, `.canvas`) is an **attachment**: an encrypted, immutable
blob per version, named in the vault index (`docs/PHASE4.md`).

```
packages/
  shared/   protocol, types, text diff and three-way merge; `shared/crypto` for E2E; `shared/node` the servers' files (fsguard)
  server/   Fastify + accounts + an encrypted log per room + JWT + admin CLI
  plugin/   the Obsidian plugin
  backup/   the backup server (0.7): reads a vault with a backup key, decrypts it in memory, hands it to restic
  web/      the page a link opens in a browser (1.1): built into the server's image, served at `/s/`
```

The design of accounts, keys, sharing and the encrypted transport is specified in
**`docs/PHASE2.md`**, Phase 3 in **`docs/PHASE3.md`**, attachments (0.5) in
**`docs/PHASE4.md`**, recovery codes and 2FA (0.6) in **`docs/PHASE5.md`**; running
the server in **`docs/SERVER.md`**. Where the work stands and what is next:
**`docs/PROGRESS.md`**; what each version changed and how its fixes were verified:
**`docs/CHANGELOG.md`**. The backup server (0.7) is specified in **`docs/PHASE6.md`**,
running it in **`docs/BACKUP.md`**, the whole sync server backed up by it (1.1.2, the operator's, decisions O1 to O6)
in **`docs/SERVERBACKUP.md`**; sharing a folder and the small fixes of 0.8 in
**`docs/PHASE7.md`**; the Time Machine (0.8.11, the user's decisions T1 to T8; its
second round, 0.8.13, U1 to U5, V1 to V6, W1 to W3) in **`docs/TIMEMACHINE.md`**.
A new milestone gets its design document written with the user before it is built: 0.9's
is **`docs/PHASE8.md`** (decided 2026-11-03, built from 0.9.0 to 0.9.18); 1.1's, sharing a note or folder through a link
opened in a browser, **`docs/PHASE9.md`** (decided 2026-12-06); moves made while Mycel was not running, found and asked
about (1.0.7, decisions M1 to M9), **`docs/MOVES.md`**. **1.0.0 is released**
(2026-12-05, tagged `1.0.0`; the user: bugs found from now on are fixed as they come), and **1.1.0**, the links (2026-12-15; **1.1.1** the same day, for the directory's review), and **1.2.0**, the operator's backup and
merging a canvas (2026-12-31). What the user finds on their
devices becomes the next patch; `docs/PROGRESS.md` says what is still to try. The README is for users - what Obsidian's
community directory shows, with the warnings and the disclosures its policies require (a server and an account needed,
what goes over the network); everything about developing is in **`docs/DEVELOPMENT.md`**.
The security audit (0.9.8) and its residual risks closed in 0.9.9 - every finding, its fix,
its check, and what is known and not fixed - is **`docs/AUDIT.md`**; the second audit before 1.0.0 (0.9.33),
its findings and what became of each, **`docs/AUDIT2.md`**; the third, of what 0.9.33 and 0.9.34 changed
(0.9.35), **`docs/AUDIT3.md`**; the fourth, of 0.9.35's fixes (0.9.36), **`docs/AUDIT4.md`**; the fifth, of 0.9.36's
fixes (0.9.37), **`docs/AUDIT5.md`**; the sixth, of 0.9.37's (0.9.38), **`docs/AUDIT6.md`**; the seventh, narrowed to
ordinary use (0.9.39), **`docs/AUDIT7.md`**; the eighth, the one before 1.0.0 (0.9.43, fixed in 0.9.44), **`docs/AUDIT8.md`**; the ninth, of
0.9.44's fixes (fixed in 0.9.45), **`docs/AUDIT9.md`**; the tenth, of 0.9.45's, which found nothing above low and ended the
rounds before 1.0.0 (fixed in 0.9.46), **`docs/AUDIT10.md`**; the eleventh, of 1.0.0 to 1.0.20 and the links of 1.1 before
1.1.0, with one medium and one low finding (fixed in 1.0.21), **`docs/AUDIT11.md`**; the twelfth, of 1.0.21 to 1.1.12 before 1.2.0
(fixed in 1.1.13), **`docs/AUDIT12.md`**; the thirteenth, of 1.1.13's fixes, with one medium and three low findings (fixed in
1.1.14), **`docs/AUDIT13.md`**; the fourteenth, of 1.1.14's, with three medium and three low (fixed in 1.1.15), **`docs/AUDIT14.md`**;
the fifteenth, of 1.1.15's, with four medium and two low (fixed in 1.1.16), **`docs/AUDIT15.md`**;
the sixteenth, of 1.1.16's, with three medium and two low (fixed in 1.1.17), **`docs/AUDIT16.md`**;
the seventeenth, of 1.1.17's, with four medium and four low (fixed in 1.1.18), **`docs/AUDIT17.md`**;
the eighteenth, of 1.1.18's, with six medium and three low (fixed in 1.1.20), **`docs/AUDIT18.md`**;
the nineteenth, of 1.1.20's, with five medium and five low (fixed in 1.1.21), **`docs/AUDIT19.md`**;
the twentieth, of 1.1.21's, with four medium and two low (fixed in 1.1.22), **`docs/AUDIT20.md`**;
the twenty-first, of 1.1.22's, with two medium and four low (fixed in 1.1.23), **`docs/AUDIT21.md`**;
the twenty-second and last before 1.2.0, narrowed to two questions, with five medium and five low (the medium fixed in 1.1.24),
**`docs/AUDIT22.md`**. How the next one is briefed: **`docs/AUDIT-BRIEF.md`**.
Licence: AGPL-3.0-or-later (`LICENSE.md`, the user, 2026-11-03).

## Non-negotiable invariants

Violating any of these has already caused data loss once, or would expose
someone's notes. Treat them as rules, not preferences.

1. **Never act on a document state the server never sent.** Seeding or merging
   against an unknown state duplicates notes or deletes the other side's work.
   `DocHandle.whenRemoteReady()` returning `false` means *unknown*, not *empty*.
   Nor is unknown the end of it: a note answered for later than waited is looked at again by itself (`DocStore.answeredInTime`, 1.1.20).
2. **Never delete text without a backup first.** Every branch in
   `DocStore.applyOutcome` that can remove content writes to `BackupStore` first.
   And a note emptied elsewhere keeps a copy on every device it reaches, by the
   write-back too (`writeToFile`, 1.0.15): which of the two took it was timing.
3. **Without a base, never delete.** "Missing here" and "added there" are
   indistinguishable without the last agreed text. `Reconciler` falls back to an
   additive union, which can duplicate but cannot destroy.
4. **Conflicts keep both sides.** Duplication is recoverable, deletion often is
   not. `threeWayMerge` never picks a winner - nor an order: lines both sides added at
   the same place are a conflict too, kept one under the other (1.1.5; taken as two
   changes, a last line without its break ran into the other side's, `X` and `Y` as `XY`).
5. **Document ids are derived, never random — and never reused.** An HMAC of
   `path` and `generation` under the vault key (`deriveDocId`): the same on every
   device of the account, unguessable for anyone else. Random ids let two devices
   mint different ids for the same file and sync past each other — the bug that
   looked exactly like "sync is broken". But the id a path derives usually
   belongs to an earlier note: Obsidian creates every note as "Untitled" and it
   is renamed afterwards, and deleted notes leave tombstones. `ensure` takes the
   first generation the index does not know; taking the known one handed a new
   note the other note's text.
6. **Never dispatch a CodeMirror transaction from a ViewPlugin constructor.**
   CodeMirror catches the exception and silently deactivates the plugin forever,
   so the editor reports success and then ignores every keystroke. Defer with
   `queueMicrotask`.
7. **Only one writer per file, and only one binding per note.** While an
   editor is bound, Obsidian saves that buffer and nothing else writes the file
   — `DocStore.setEditorOwned`. Writing anyway made Obsidian reload the open
   buffer, which the binding read back as a user edit; two devices doing that
   concurrently doubled the text on every round trip. `EditorSync` binds only
   the first editor showing a note: Obsidian mirrors a note between its panes
   itself, and a second binding applies every remote change twice.
8. **While an editor is bound, never reconcile its file against the
   document.** Obsidian takes the text for a save before writing it, so the
   save lags whatever was typed meanwhile. Merging that lagging copy back in
   saw "both sides changed this line" on every save and kept both — the text
   duplicated itself, travelled to the other device and came back. This was the
   escalation that filled a note with `t`s. `reconcileFile` only records
   agreement for an owned note - and for a note an editor shows that no binding
   holds yet (sync restarted under it) it writes nothing at all (`settleShown`):
   the reload that followed dropped what was typed since the last save. The
   binding merges buffer and document as it binds.
9. **A change whose result already equals the document is not an edit.**
   `applyLocalChanges` returns early in that case. Obsidian replaces the whole
   buffer on reload even when the text is identical, and taken literally that
   becomes "delete everything, insert everything". Larger replacements are
   turned into a diff against the document for the same reason.
10. **Bind an editor only to a settled note** — `DocStore.settle`, file and
    document agreed with the server state known. Binding to an empty document
    the server had not sent yet put keystrokes at positions that did not exist
    and then seeded the room with a second copy of the note. And only once the
    buffer holds that note: Obsidian names the new file before it has read it,
    and binding in between took the previous note's text for edits to the new
    one (`contentPending`).
11. **Map a Yjs delta onto CodeMirror in pre-change coordinates**
    (`deltaToChanges`): advance over retained and deleted text, not over
    inserted text. Getting this wrong shifts every later part of a multi-part
    change, keeps the length right and so goes unnoticed while editor and
    document drift apart.
12. **Never sync a file object that has left the vault** (`DocStore.exists`).
    An editor keeps its `TFile` after the note is deleted underneath it;
    syncing it registered the note again and it came back, empty, everywhere.
13. **A rename event looks up the new path first.** Applying another device's
    rename fires one here too, and by then the old path may belong to a new
    note — looking that up first moved the wrong one. And a file at a path the
    index no longer has a note at is no new note while this device last knew one
    there that another device moved or deleted (`DocStore.movedOn`): that one's rename or
    delete is still to be carried out, before a start's scan too. Taken for new,
    every note renamed while a device was off came back at its old place (1.1.12). A rename this device cannot carry out - a
    name it cannot give, `What now?.md` on Windows - is on its way for good: the note or file keeps its name here and syncs on
    under it (`KeptNames`, 1.1.13). So ask `DocStore.pathOf` and `docIdForPath` where a note lies *here*, never the index's
    entry; left alone instead, it stopped syncing without a word. A rename made here is told with both (`LocalChange`: `from` the
    index's, `lay` where it lay here): a shared folder moving is told by the second, and by the first its record stayed behind
    and every share in it ended (1.1.14). A kept name holds only while this device's state has the file at that place, and a
    rename or delete drops it: remembered longer, a note was taken for the one lying there by then, and the two were mixed (1.1.15).
    The same where the index names a *new* note at that place, a deleted one's successor: the file here is whose this device's state
    says it is (`isAnothers`), and its delete is carried out by that, never by who has the name now. Taken for the new note's, the
    deleted text came back in it on every device (1.1.20). That state goes only once the file is gone: one a program holds open stays
    the deleted note's (`stuck`), read into none and written by none, until the delete goes through (1.1.21) - let go of first, the old
    file replaced the new one everywhere. In an excluded folder the index says nothing of what lies here: whose a file there is, only
    this device's state tells, and a delete there is this device's alone (`onDelete`, `archiveBeside`, 1.1.23) - told, an archive
    emptied on one device was emptied on all; only moves in, within and out travel. Nor does what is written there go out, or anything over it, until it is moved out
    (`keptApart`, 1.1.24): an archived note still shared sent the private text written in it to its people, an editor left open
    every keystroke. And no file becomes the note that is to lie at its place because the names agree: only this device's state,
    or the person joining, says that it is that note (`isForeign`, `freePlace`, 1.1.24) - a private note was folded into an own
    shared one. And two names a case apart are one place: renamed so while Mycel was not
    running, a note is told as renamed, never taken in as a second one (`Moves.followCase`), and a folder renamed so elsewhere is
    renamed as a folder here (`FolderCase`): its files moved one by one, on Windows it keeps its old name (audit 18, M2).
14. **Nothing readable leaves the device.** Frames, snapshots, presence, titles
    and keys are encrypted before they reach the socket or the REST API, and
    every ciphertext is bound to its room and epoch through the associated data
    (`frameAad`, `snapshotAad`, `awarenessAad`). The password never leaves the
    device; the server gets a key derived from it for login only, and the master
    key derived next to it wraps everything else.
15. **A local edit is not stored until it is in the outbox.** `y-indexeddb`
    writes the document at once; the outbox (`RoomCursor.enqueue`) must
    not lag behind it, or a crash in between leaves an edit that is on the
    device and never sent — and every later edit built on it undecodable
    elsewhere. Each change is a piece of its own, stored at once and alone
    (`outbox:<n>`), merged only when sent or once there are many (0.9.14): writing
    the whole outbox again with every keystroke made typing offline ever slower.
16. **An epoch moves before anything is awaited.** Sharing without history and
    revoking bump `meta.epoch` synchronously, so no push under the old key lands
    after the snapshot or the revocation. Pushes under any other epoch are
    answered with `rekey` and re-encrypted by the client.
17. **Only the owner compacts, and the server drops no frame before a snapshot
    supersedes it.** A participant with a shorter retention would otherwise
    shorten everyone's history, silently.
18. **Seeding a note from its file is the same insertion on every device**
    (`sync/seed.ts`: client id from docId and text). Two devices starting at
    once with the same existing notes both saw empty documents and both
    inserted the file under their own client ids — every note came out twice.
    If the same seed was applied and deleted before, Yjs ignores it, so
    `seedDocument` inserts the text itself then; without that a device with an
    old copy emptied its file, with no backup. And whatever arrived while the
    seed waited is kept as a union, never replaced. Seeding depends on whether
    the document *ever* carried anything (`DocHandle.pristine`), not on text or
    base: a note emptied on purpose is empty too.
19. **A seq number alone does not identify a log position.** A server restored
    from a backup numbers new frames from where the backup ended, and a device
    that was away took them for frames it had. Every cursor keeps two
    fingerprints of its last frame - its bytes, and what it says (author, time,
    change) for when replacing an account's keys wrote it anew - and every
    subscribe asks for that frame again (`afterSeq = lastSeq - 1`); gone or
    different means the log is another one; other bytes it cannot open yet
    mean nothing (`unreadable`: nothing sent, caught up again). Never compare
    by what it says alone: that needs its key, and a key missing for a moment
    left rooms unconfirmed and unsent (0.9.6) - except that a snapshot reaching up to or past it is
    compaction, which folded the frame in: one ending exactly at the last
    frame (a note untouched for longer than the retention) was once taken for
    another server, and every old note was held and asked about. So is a
    start snapshot made anew under another epoch at the place this device
    stood on: sharing again without history asked a member who had left
    whether the server lost data. The room is then caught up from zero, merged, and **held** —
    nothing is sent until the user decided (`Recovery`), because uploading
    would undo a restore made on purpose and taking the server's state would
    drop what the devices wrote since. Index and settings always keep the
    union; only note contents can be rolled back, and only with a backup. A log read again from its start
    keeps comparing the frame it stood on (`RoomCursor.recheck`): dropped with the place, a server restored
    meanwhile was taken unasked (audit 4, L1). In a room whose keys derive from the account's own (`RoomCrypto.derived`)
    a frame it stood on that its key does not open is another log, never a key still to come: waited on, a frame
    damaged on the server's disk stopped the index, and all sync, for good (audit 6, L3).
    Nor does the place ever move past a frame put off for want of its key (`stall`, `putOff`), whatever is applied or acknowledged
    meanwhile, and a frame is given up only once every request for its key was answered: this device's own change acknowledged moved
    the place past it, and nothing its writer wrote after it could be shown here any more (audit 18, M1).
20. **A share that ends is forked, never dropped** — revoked, detached, a
    contact removed, the owner's account removed. The participant's note
    carries on as their own, with the history they could read and what they
    had not sent yet. The server keeps that history for them until one of
    their devices forked, and keeps the record after that as a tombstone, so
    a device returning later hears "ended" instead of finding a missing room
    to wait for or to claim. The end is no bar to a new beginning: shared again, on its own or through a folder, the note comes in
    beside the copy kept (`Folders.givenAgain` asks the server; the copies are named in `carriedOn`), where it was left out for good.
    And nothing kept stays tied to the share that is over: a file still linked to it carried what the person had changed in their
    copy to everyone once they were given the folder again (`letFilesGo`, `letGo`, 1.1.21).
21. **The server deletes only accounts marked as removed.** `user remove`
    lists the account under `removed` in `accounts.json`; the sweep clears
    exactly those. An account that is merely missing — a damaged or
    half-restored file — must never take its folder with it.
22. **Another device's rename is applied with `vault.rename`, never
    `fileManager.renameFile`.** The latter rewrites the links in other notes,
    which the renaming device has already done and sent along with those
    notes. When both rewrote before seeing each other's edit, every link came
    out twice (`[[RenamedRenamed]]`, reproduced in `test:vault`). Applying the
    rename plainly also keeps the renaming user's choice about links.
23. **An attachment entry names only content the server has confirmed, and a
    file is replaced or trashed only once the server holds its own content.**
    Upload, then write the entry; before overwriting or trashing a file, ask
    whether the server has its blob and upload it if not. The blob is the
    backup — invariant 2 for files. And check right before writing that the
    file still holds what was read (`stillHolds`): a canvas saving while the
    other version downloaded was overwritten and lost. mtime and size only
    ever let a scan skip work; they decide nothing, and a base records the
    stat the file had *when read* — recording the later one made a canvas
    saved during its upload look sent, and its card names never left. How long a version stood is told by
    since when the entry has its *content* (`AttachmentEntry.since`), never by when the entry was written: renamed or moved with its
    folder and then changed, a picture of a year counted as one of a moment, and the server deleted it (audit 18, M3).
24. **Take another device's version of a file only if it knew yours.** An
    attachment entry is replaced whole, so of two devices writing at once one
    write simply vanishes from the index, and its device would take the other
    version for news and overwrite its own file. Every entry names what it
    replaced (`prev`), every replacement leaves a version record, and
    `AttachmentIndex.replaced` decides: a version that never saw this device's
    content is a conflict, and both files are kept (a canvas merged). The same for a delete. A
    shared note's and a shared folder's files decide alike, by one function
    (`versionStep`, `share/sharedVersion.ts`). A list's base names the write that put its
    version there (`SharedBase.write`): nothing is decided against a list that does not
    hold it yet, and one that holds it and names an older version lost it to a write made
    at the same moment - a `Y.Map` keeps one of two by client, not by what each knew -,
    so it is made again; and a version this vault's already holds (`holds`), come back
    by such a write, is no news: this vault's goes back in (1.1.6). Every write of an entry names the version it was decided
    against (`setContent`, `setMerged`: `over`) and does nothing once the index names another: written after a wait for the disk
    or the network, it named one it never saw as replaced, and a card drawn in that moment was gone everywhere (1.1.13). A
    share's base and the entry are two maps, and two devices of an account can leave one's entry beside the other's base: an
    entry that never saw the base's version (`AttachmentIndex.unseen`) is a conflict, not a change made since. One that
    a merge with it left as it was has seen it, and only the base says so (`SharedBase.into`, 1.1.16).
25. **A text the document already held is an older copy, never an edit.**
    Obsidian saves a bound editor whenever it likes, so its file lags the
    document, and an editor that let go lags it too. When an editor bound again
    while someone typed on another device, both were merged in as edits made
    here, against an older base - conflict markers on a device nobody typed on.
    `DocStore.heldBefore` knows every text a note with an editor had, and a
    binding starts again from what it and the document said when it let go
    (`released`). Meanwhile the file stays Obsidian's (`EditorSync.rebinding`):
    writing it made Obsidian reload the editor and drop what was typed in between.
26. **Nothing of the plugin outlives its unload, or a stop.** A start waits for
    the server and the disk; a plugin turned off and on again meanwhile kept the
    old start going, and it built a second, unseen copy of the plugin - its own
    connection, no editor, a closed log - that took the live copy's editor saves
    for edits and merged them with conflict markers. Every stop bumps `syncRun`,
    `openSync` and `SyncSession.open` check it after every wait, a stopped session is never
    built on again, and an unloaded plugin never starts.
27. **Renames from other devices are applied in rounds, and a swap via a name
    nobody claims.** Two notes or files that swapped names elsewhere each waited
    for the place the other held, forever; a restart's scan then took each file
    for an edit of the other note. `DocStore.applyRemoteRenames` and
    `AttachmentStore.followRenames`, both through `renameInRounds`
    (`sync/renames.ts`), move one of the two to a free name first
    (`aside`), which neither the index, a rename event nor a scan may take for a
    note or file of its own. Rolling back renames closes such cycles often.
28. **A note's key comes from one place, and an epoch spent in a shared folder
    is the folder's.** Its key derives from that folder epoch's key
    (`folderKeys.doc`), and the server keeps for good which epoch belongs to
    which folder epoch (`ties`, also after the note left the folder - kept with
    the membership, the owner lost the epochs the note had spent there). Every
    reader of a note's log takes its key from `KeyRing.noteKey`/`noteCrypto`,
    and the server says the tie of the current epoch in `caughtUp` and `rekey`
    before anything is sent under it: a device that knew of a note joining a
    folder only from the vault index encrypted under the note's own key, which
    nobody in the folder holds.
29. **What reaches everyone in a shared folder is decided on the device where it
    happened, once its events settled - and nothing follows the folder
    meanwhile.** Obsidian reports a folder moved or deleted as an event per
    file, sometimes without one for the folder. A note another device placed at
    the folder's old place during a move brought the folder back there, the
    move was then read as every note moving out, and the owner's device ended
    the share of each. `Folders` waits `settleMs`, defers its own pass while
    changes are pending, and takes notes turning up together elsewhere for the
    folder moving. The account's other devices see a delete in the vault index
    before its decision reaches the folder: one of them brought a file back that
    a writer's device was still deleting for everyone. Such a delete is left to
    its device for `decideMs` (`Folders.undecided`) and only then taken for one
    never decided on. What waits to be weighed is kept (`to-weigh.json`), its tombstone says so (`deciding`), and the others leave it
    alone for a day then: Obsidian closed within `settleMs` had the note back for everyone (1.1.21, audit 19, L3). And what lay in a folder when it was shared goes in with
    the share (`sharedAt`): asked about as moved in, every device of the owner
    opened a window per note and file while the share took them in. The vault index and
    the folder's document are two rooms, applied apart: whatever a vault records from a
    folder names the Yjs item it came from (`FolderWrite`), and a folder document that
    does not hold that item yet decides nothing about it (`FolderIndex.holds`) - the
    vault's record arriving first was taken for a rename back (0.9.10). A device carrying
    out a delete made elsewhere checks it still stands right before trashing, and never
    takes its own trashing for a delete made here (`trashing`). A folder moving is told by
    where each note lay in it here, not where the folder has it: a note displaced by a name
    taken (`X 2.md`) was taken for one gone elsewhere, and every share ended (0.9.12). The folder itself may lie here under
    another name than its record's (`Folders.placeHere`): measured by the record alone, one note deleted in it was the
    whole folder deleted. Where it lies is remembered (`folders.json`, 1.1.16), never told by where its notes lie: one note of
    it kept in a private folder made that the shared one, and private notes went out. They only take it away: with other
    things in it and nothing of the folder, it is a private one by now (`holdsAt`, 1.1.17). For the same reason nothing takes a
    folder that held something else for the place one moved to (`othersIn`), and a rollback moves the record, before the
    notes, only to where the folder was shared then and nothing else lies now (`Folders.rolledBack`). A shared folder gone from its place while Mycel was not running is asked about as a whole,
    before its notes (`Moves`, 1.1.18), and nothing of it is pulled meanwhile: what the person answers about a single note later
    (`unseen` in `LocalChange`) says nothing
    of the folder - concluded from those answers, each of four audits found another order of them that ended its share. Its place may be another folder's by then, with files of
    the same names: those are nobody's until the person said where the folder is (`Moves.findDisplaced`, `displaced` in both stores) -
    taken for edits, a private `README.md` went to its people (audit 18, M4). The *place* is held, not only what lay there: whatever comes
    to it before the answer waits too (`Moves.made`, `renamedHere`, audit 19, M1). No single file there says that the folder is back: an
    empty note says what every empty note says, and had a private folder shared with everything in it (`Moves.isBack`, audit 20, M1).
    And a note its folder's document does not know is told to it as new, never as renamed, which it ignores: nobody else ever got it
    (`Folders.tellNew`, audit 20, M4). Where the person says it is may hold private things, which are no
    part of it, then or at the next share (`VaultFolder.placedAt`, audit 18, L1). And a note
    moved in on another device of the account is left to that device for `decideMs` before this one asks (`checkStrays`): asked on both, it was copied in twice.
    And what a vault records doing as the folder says - a note taken over, a rename followed - is no change made there: it carries the time
    of the change it followed (`Followed`, `changedAt`, 1.1.19), never its own as the time of a change. Weighed by its own, a delete
    still on its way was older than the taking over, and a member's device brought the note back for everyone.
30. **The past is written into the files only while the sync is stopped, and
    taken out before it starts again.** The Time Machine shows a moment in the
    vault's own files (`docs/TIMEMACHINE.md`); the sync would read every one of
    them as an edit and send the past to every device and person. So: the vault
    locked on the server first, the sync stopped, a copy of each file and a
    journal line *before* it is replaced (`PastFiles`), and on the way back
    every file restored and checked by its hash before `startSync` may run
    (`TimeMachineControl.blocksSync`). A start that finds a journal puts the
    files back first (`recoverAtStart`, before `startSync` in `onLayoutReady`);
    anything that could not be put back keeps the sync off. Never write the past
    into a file any other way, and never let the sync start around this. And the
    way back never waits for reading the past: *Abort* waited for the moment on
    screen to be read from the server, a read never answered, and the bar stayed
    greyed out with the vault locked everywhere (0.9.21). Once the files go back
    they refuse the past (`PastFilesClosed`), and a failure on the way out leaves
    *Abort* to press again. Only the journal decides whether the past may still lie in
    the files, so only it must go before the sync starts. The copies are cleared behind
    it, file by file, and nothing waits for that (`clearLeftovers`): Google Drive had made
    every folder of a vault read-only, Windows refused to remove the copies' folder, and
    first a rollback never ran (0.9.27), then the start, opening and leaving waited a
    minute each (0.9.28).
31. **A path someone else wrote is checked before it names a file, and the plugin
    touches nothing but the vault's own files and its own folder.** A shared
    folder's document, a shared note's links, a sealed title come from other people
    and from the server: `../../.obsidian/plugins/mycel/main.js` in a folder's
    document was written there, and would have run at the next start (0.9.8,
    `docs/AUDIT.md`). Every such path passes `vaultPathProblem` (`shared/paths.ts`)
    where it is read, and every file operation passes the gate (`plugin/src/guard.ts`:
    `onload` replaces `app` with one whose vault, adapter and file manager check each
    path - vault paths that are not hidden, and the plugin's folder). Never go around
    the gate (`window.require('fs')`, an `app` kept from before `onload`), and never
    let it refuse what a vault really holds: Obsidian lists no hidden file. The plugin's own folders
    are made from its folder down (`makePluginFolder`): a walk from the top of the vault asked about
    `.obsidian`, was refused, and no copy before connecting, a rollback or the Time Machine could be
    made on a device (0.9.20).
32. **Only what this account decided goes out, and only a room's owner seals its
    keys.** The server's lists decide nothing alone: a key is sealed only to a member
    this account recorded giving the note or folder to (`recordRole`, `memberKeys` - and every
    other place that seals: *Replace all keys*, `renewFor`; the second audit found both without it -
    and a note's folder, whose members' roles count, is the index's, never the server's answer - where the two
    disagree, neither: only the note's own members (audit 4); for a room the index does not name, nobody, and nothing
    is written anew without the whole index, whose notes the server could otherwise make unnamed (audit 5), and the
    settings and index it decides by are this device's own copy together with the server's, whose earlier state - every
    item genuine - undid a revocation (audit 6) -, a
    contact marked replaced is sealed nothing until confirmed, audit 3 - and no epoch before where a member's access
    began as this account recorded it (`shareSince`) or past the floor, whatever the server lists them as holding
    (audit 5, M1)),
    and the account's own public keys are derived from its private ones, never the server's copy,
    a folder's share covers only notes this vault's index has in it (`ownNotesIn`), a
    note is written under a folder's key only when the index has it in that folder
    (`tieAgrees`) - someone else's, given on its own out of a folder of theirs, under the key they sealed for it and no other
    (`givenKey`, 1.1.23) -, a key is taken only when the room's owner sealed it (`openSealed`),
    and a file of this vault goes into a shared note's list only for a link this account
    claimed, or a note shared from here with its files (`SharedFiles.approve`). A link is
    someone's only by its claim (`LinkClaims`, 0.9.11): signed, written by the device whose
    own edit - the editor's or the file's - made it; never by its letters, which a writer
    can assemble from someone else's by deleting between them (P11), and never for a
    change of someone else's. Someone else's link opens what it means in their vault, or
    nothing - never a note of this vault of that name (`LinkGuard`).
    A folder's document moves, revives or deletes only notes that are in that folder.
    A friend code binds its creator's account id with the keys. Nothing anyone else
    shows this device is taken on the server's word either (0.9.9): presence is signed
    by its sender and drawn only for this account, a contact or a certified writer,
    under the name this account knows them by (`checkPresence`); a share's title is
    signed by its owner (`openTitle`); a contact goes only on their signed word
    (`Contacts.forget`); someone else's change counts as made no earlier than an hour
    before the server took it (`changeTime`); the backup server checks every frame's
    signature as a device does.
33. **A room's epoch only goes forward.** No device writes under an epoch below the
    highest one it, any device of its vault (`AccountSettings.epochFloor`) or a key
    sealed to the account knew (`KeyRing.epochFloor`, `epochHolds`): a server moving a
    note back had new text written under a key someone revoked still holds. The
    owner's device moves the room past it (`catchUpEpoch`, a jump the server accepts,
    `isLaterEpoch`); everyone else waits. Every new epoch is `KeyRing.nextEpoch` -
    past the server's and past the floor -, never the server's plus one. A sealed key raises the
    floor only once its signature held (a server naming epoch 2^53 blocked a room for good), and a
    frame below the highest epoch applied in its room is dropped (`RoomCursor.lastEpoch`, 0.9.33): an
    honest server never stores one, and stored, someone removed went on writing under the key they kept.
    The highest epoch of a *frame* - never a snapshot's, sealed under the epoch of its making while the
    frames after it may be older: taken for a place in the log, it dropped every honest frame after a
    compaction (audit 3, H1). And an epoch the server names raises the floor at most a jump past the highest
    this device has proof of (`provenEpoch`: a sealed key, someone else's frame whose signature held, or a rotation
    this device chose) - named further, the floor stood where no jump reached, and the room was blocked for good
    (audit 3, L1). Never the account's own frames: its devices write under whatever epoch the server names, and
    each round of them carried the floor a jump further (audit 4, L2). A device writes, and moves a room on, only
    within that jump (`writable`, one past the floor at least). A rotation it chose proves its epoch only as a step from
    one proven, and raises the floor once the server took it (`KeyRing.moved`) - every one kept until answered, and no
    catch-up while one waits: a catch-up in its place left the floor below a revocation (audit 6, M2); a revocation
    raises it before it is sent (`revoking`, audit 7, L3) - refused or unanswered, its proposal goes and the room is caught
    up past it at once (`refused`; kept, nothing in a folder was written until a reconnect, audit 8, M2), and again until it
    went through (`catchUpRefused`, audit 9, L2). A catch-up the server starts by going back moves the room one
    past the floor, once a run, and raises no floor - raising it, each catch-up crept the floor a jump (audit 5, L1; a
    folder's notes one, audit 6, L1); moved to the floor itself, it wrote under a key sealed up to the floor (audit 7, M1).
    A note's tie is part of its epoch: never written under a folder epoch below the folder's floor (`tieAgrees`) - nor
    does a note join a folder behind its floor (`FolderBehindError`: moved in, it was written whole under the revoked
    member's key, audit 8, M1) -, and
    every folder rotation names every note in it - left to the server, a note let go kept the floor before a folder's
    revocation, and after a restore was written under the key the revoked member kept (audit 7, H1).
    An own note is read under a folder's key, for the epoch it is in and later, only when the index has
    it in that folder - as it is written (audit 2, M9).
34. **A device new to a vault on the server touches nothing before the person chose, and
    takes nothing of the server's over its own without a copy of the whole vault.** A device
    that never agreed with the vault - a new one, another server, another vault name - has no
    base: merging can only keep both sides, and an older copy of the vault brought back every
    line and every note deleted since. `Joining` (`sync/Joining.ts`, 0.9.19) compares path by
    path once the index arrived and before the store starts (`SyncSession.start`), says what it
    found and asks: merge both, take the server's version, overwrite the server with this vault
    (0.9.33, asked twice), or not now. Nothing is written into a
    file before the start (`DocStore.writeToFile` waits for it): the notes read to compare wrote
    their merge into the files and on to the server. A copy of every file goes into the plugin's
    `backups/` first, whatever is chosen. Taking the server's version writes over what both have
    (`takeServerText`, `takeServerVersion` - their backup is that copy, not the server as in
    invariant 23) and trashes only what this vault alone has, its delete events dropped
    (`SyncSession.leaving`): trashing a note or file the server has is a delete for everyone.
    Overwriting the server never writes the server's state away directly: the server's text or
    file becomes the base both last agreed on (`serverAsBase`, the server's text backed up
    first), so the start sends this vault's as an edit made here - three ways, what others write
    meanwhile kept, a file's version naming the one it replaced -, and what only the server has
    gets a tombstone, as a delete made here would: restorable, and carried out elsewhere only
    where nothing changed. Others' shared notes and shared folders are merged as ever, and an
    empty vault never overwrites anything. A device that synced before - by its record
    (`joined.json`) or by anything it agreed on - is never asked (*Disconnect this vault* makes it
    new again), and one that stopped while carrying out a choice carries it on unasked - with the pairs moved, most
    likely, placed as the person said (`JoinRecord.moves`; without them every pair became two notes, 1.0.9).
35. **A vault deleted on the server is never made anew unasked, its id never taken again, and
    only its record of deletion lets the server clear it** (0.9.24). Deleting moves it from the
    account's `vaults` to `deletedVaults` - every check of access asks `vaults`, and its rooms answer
    its owner as no one's (`RoomHub.deletedVaultIds`, 0.9.34, read before the server listens, 0.9.35) - and closes its
    connections with `CLOSE_VAULT_DELETED`; `user remove` keeps the account's vault ids as `retired`,
    never made again; its data stays for `VAULT_DELETE_GRACE_MS`, and only
    the sweep clears it then, from that record alone (as invariant 21 for accounts): its own shares
    end as forks (invariant 20), the shares accepted into it are left, its folder goes, the record
    stays. A device whose vault name finds a deleted vault stops and asks (`VaultDeletedError`,
    `VaultDeletedModal`) - made anew silently, a device that synced it would take the new vault for
    the old one, whose notes it holds under another key. From then on it looks signed out and keeps that account's
    session, keys and all (`settings.deletedVault`, `account/deletedVault.ts`, 0.9.40): a card at the top of Account
    offers the vault back through it until its data is gone, whatever is signed in meanwhile; taken back anywhere, a
    device whose session was kept syncs again by itself, and its vault opening here clears the card - nothing clears the
    databases of the vault that syncs (`clearLocalVault`, audit 8, L1). A start never unlocks that kept session (`openSync`): with no
    token in the settings the server refuses, and the refusal forgets the keys. During its week its own shares go on for
    everyone else in them, who are told so (`owner-vault`, `GET /shares/owner-deleted`, 0.9.41) - once, and on each
    note's share mark until it is cleared. A name made anew takes the next generation
    of its id (`accountKeys.vaultId(secret, name, generation)`, `replaces`), so a deleted one can no
    longer be restored next to it. Deleting needs the password (a token alone deletes nothing);
    files on the devices are never touched.
36. **One Obsidian vault per vault of the server and computer, and a disconnect leaves nothing of
    the sync behind and is carried on until it has** (0.9.29, 0.9.30). The databases a device keeps
    for the sync are named by the server's vault id alone (`mycel/<vaultId>/…`,
    `mycel-history/<vaultId>`), and every Obsidian vault on a computer sees the same ones: two
    syncing the same vault of the server shared copies, outboxes and log positions, and clearing one
    cleared the other's. The first to sync it claims it in storage all of them see (`VaultClaims`,
    `window.localStorage`); another one syncs nothing and asks before it takes over, and the first
    stops the moment it hears. Nothing clears databases it does not hold. Every database closes when
    the sync stops and gives way when someone deletes it: the local history held its own open, and
    the reset of 0.9.29 waited for it, failed and left the device stopped, half cleared. *Disconnect
    this vault* (`disconnectVault` in `main.ts`, `sync/Disconnect.ts`) signs out and clears the
    databases of every vault of the server this Obsidian vault holds, what it agreed on and how it
    met the vault, the keys in Obsidian's storage, its claims, log, notices and settings (the
    server's address kept), and the safety copies unless kept - never the vault's files, never the
    server, which knows no devices; signed in again, the device meets the vault as a new one
    (invariant 34). Its record (`settings.disconnecting`) is written before anything goes and leaves
    last, with the settings: a start that finds it finishes it before anything syncs. What was not
    sent the window says first (`SyncSession.notYetSent`), since from then on it is in the files alone.
37. **Every write is checked to have landed, and a file that reads as empty where it held content is no edit until
    shown to be one** (1.1.8). On a phone's shared storage Android reports a file written new as empty now and then -
    its size 0, its content nothing - for minutes or hours, until something writes it over; moving or touching it does
    not end it (Obsidian's forum, 2025 and 2026: a cache below Obsidian, reported to Google). Read back meanwhile, a
    note pulled from the server was emptied on every device and a picture replaced by nothing. So every write of the
    plugin is followed by a look at its file's size, in the gate (`wholeWrites` in `guard.ts`), and one that left the
    file empty is made again, three more times, before the write fails as any write that failed: a write added later is
    covered without a thought, as long as it goes through `app` (invariant 31). A file left at another size was written
    by someone else meanwhile and is never written over. What someone else wrote new - Obsidian, a plugin, another app -
    the gate cannot write again: read as empty where this device last agreed on it with content, it is held
    (`EmptyReads`, `heldEmpty` in `DocStore` and `AttachmentStore`): nothing sent for it, nothing written into it, no
    editor bound to it, until it reads whole again - looked at by its size every minute - or the person says it is meant
    to be empty. Never write the known content back into it: what lies behind the emptiness may be newer. A file Obsidian
    reports written over (a modify event) is emptied, not held: Android's fault is a file written new. What reads whole
    again and differs from where file and note last agreed is merged without a base (invariant 3): it may be another
    app's file, never an edit of the note. On Android a file reported written over is held too (an app may have put a new one in
    its place, 1.1.13), and the Time Machine writes nothing over one that reads as empty (`PastFiles.leftEmpty`). Every suite meets the fault (`ANDROID_FAULTS` in the harness): with it and
    without the gate's check, `test:vault` failed in 19 places.
38. **The servers touch files only through `packages/shared/node/files.ts`** (1.1.11), a layer over fsguard, never through
    `node:fs`: a path that leaves the folders opened, by `..` or a link, is refused. A folder is opened where a program
    starts (`openDataFolder`, `backup/src/folders.ts`), for no more than it is used for - the repositories to be read and
    made only, so no mistake here can cost a backup. A test that uses a store without its server opens the folder itself.
    Errors carry the guard's code, never `ENOENT`: ask `isMissing`, `isTaken`. A file is refused when it is replaced
    between the guard's check and the act, which is ordinary here; `steady` makes the call again, so a new operation goes
    into the layer, not around it. A path handed to restic is checked first (`checkHandedOver`). What it has no call for
    (syncing a folder, its rights, a disk's free space) stands in that file with `fsguard: allow(<reason>)`; CI runs
    fsguard's lint and scan. The plugin's own gate (invariant 31) stays: it has Obsidian's API, no `node:fs`.

## Architecture

### Accounts and keys

- **The server knows no names.** An account is a random id; `accounts.json`
  finds it by the hash of a **login key**. Accounts come from an invite code
  (`mycel invite`, naming nobody) or, with
  `MYCEL_REGISTRATION=open`, from anyone.
- Salt = hash of the server's random id (`server.json`, public, pinned by the
  plugin per address) and the name — derived, never stored or secret. Password
  → Argon2id with parameters pinned in the code (`KDF_VERSIONS`, not taken from
  the server) → HKDF into the login key (sent) and the **master key** (never
  sent). Names are therefore not unique; name *and* password find an account.
- The master key wraps the ECDH P-256 private key and a random **account
  secret**. Vault ids (HMAC of the name), vault names (encrypted) and vault keys
  hang off the account secret, so a password change re-wraps two things.
- Passwords need 12 characters and 10¹² estimated guesses (zxcvbn, checked in
  the plugin only); sign-in answers after a fixed second, and an address that
  keeps failing is blocked (`server/src/throttle.ts`). There is no per-account
  limit, by design: a wrong password is another login key.
- The owner derives every room key from the vault key — index, settings, and
  each note per epoch — so nothing needs storing. People a note is shared with
  receive epoch keys **sealed** to their public key.
- The device keeps the token in `data.json`, the master key, the account bundle
  and sealed keys in Obsidian's per-vault `localStorage`, so it starts offline.
- **Signing the other devices out** (`docs/PHASE5.md`): every token carries the
  account's session generation (`sessions` in `accounts.json`, `gen` in the token;
  a token without one is refused), and only the current one is accepted. A password change moves it and
  the server closes the account's sockets with `4401`, also its own device's: the
  close arrives before the new token, so `Session.stillSignedIn` waits for the
  device's own request (`Session.move`) before asking whether it is signed out - and
  after its own request does not ask at all, once - and a token that holds reconnects
  at once, without the backoff (0.8.5).
- **The recovery code** is a second wrapping of private key and account secret,
  under a key from 128 random bits; the server finds the account by the hash of
  another key from them (`recoveries`). The code alone opens the account and sets
  a new name and password; using it spends it and signs out every other device.
  Making, replacing or deleting one needs the current password, never a token
  alone: a planted code would let its holder replace the account's keys.
  *Check a code…* (1.0.5, `Session.checkRecoveryCode`) runs only the first step
  of a recovery, which changes nothing, and compares the keys it opens with the
  account's own: nothing is spent.
- ***Replace all keys*** (0.9.6, `docs/PHASE8.md` S2; `account/KeyReplacement.ts`): after
  a suspected theft, the password, account secret, identity, signing key, every vault
  key and the recovery code are replaced on the server in one step (`POST
  /auth/replace`, the current password required, every device signed out). Then every
  room the account owns is **written anew in place** under the new keys (`/log/:room/whole`,
  `/log/:room/rewrite`, under a vault lock of kind `replace`): each frame at its seq and
  epoch - the account's own signed anew, a writer's re-certified, anything no signature
  holds for an empty change, anything no key opens, or no device takes, kept as its bytes (audit 3, H3) -, every
  snapshot, every member's keys sealed anew; a room others write in moves to a new epoch at that moment. Nothing
  about a note's folder stops it: a tie below the room's epoch is the note's past and read, and where index and server
  disagree only the note's own members count - stopped there, a note that ever left a shared folder stopped it and all
  sync for good (audit 4, H1). A room no index names gets nothing sealed to anyone, and without the whole index - its
  room listed, every item opened - no note is written anew: taking the server's folder for such a room let the server
  withhold the index and have every private note sealed to a folder's member (audit 5, H1). The settings and the index
  are this device's own copy together with the server's (`localRecords`, a vault whose databases this Obsidian vault
  holds): an earlier state of either, handed over whole, undid a revocation (audit 6, H1).
  Every file is uploaded anew and the content before purged. Until a device finished, the
  bundle carries `replacing` (the old secret wrapped under the new), and any device of the
  account signing in carries it on before anything syncs; a room done is marked
  `rewrittenBy`. A vault keeps its id - devices find it by its sealed name. Contacts hear
  `contact-replaced` - from their inbox, signed with the signing key replaced, and taken only on
  that signature (`signContactReplacement`, 0.9.34); the server keeps every such word of an account, each signed with the
  keys it replaced, so a contact away for two replacements can check the first (0.9.45, audit 9, M1) - one per account in an
  inbox, the oldest, so nobody's replacements push others' words out, and kept in the replacing account's own inbox too
  (0.9.46, audit 10, L1, L2) -, trust nothing in its name and seal nothing to it until a new friend
  code confirmed the new keys (`Contacts.markReplaced`, `pin`); their device then reseals - the epochs since the
  newest they hold too, which a replacement left them out of, none before their access began or past the floor
  (`KeyRing.renewalEpochs`, audit 4, M2; audit 5, M1) -
  and rotates what it shares with it (`renewFor`, kept as `renewNeeded` until done).
- **Two-factor sign-in** (TOTP, optional) guards the sign-in only - nothing is
  encrypted with it, and it cannot be: six digits that change every 30 seconds,
  checked by the server. The right password answers `403` with a challenge (a token
  of scope `2fa`), the code turns it into a session. Turning it on signs out the
  other devices. A recovery keeps it when given a current code from the app, the
  same entry going on working, and turns it off otherwise; so can the admin
  (`user 2fa-off`), and a signed-in device with the password alone - a code would
  add nothing there, since device and password can make a recovery code.

### Identity

- A note is a **document id**, not a path (see invariant 5).
- The **vault index** (`idx:<vaultId>`, a Y.Doc holding a `Y.Map` of
  `docId -> { path, updatedAt, deletedAt?, shared?, owner?, role? }`) maps ids to
  paths per vault. A rename updates the entry; the id and its history survive.
  It is persisted on the device like every note.
- Deletes are tombstones, so an offline peer learns a note is gone instead of
  re-creating it from its own copy.
- Note rooms are `doc:<docId>` and are global: two vaults hold the same docId
  under paths of their own when a note is shared.
- Account-wide settings (exclusions, retentions, share folder - and since 0.9.29 the notes
  waiting in "Compare versions" and the Time Machine's marks)
  live in `set:<vaultId>`; device-local ones in `data.json`.

### Transport

One WebSocket per vault (`/vault/<vaultId>?token=`), multiplexed — a socket per
note does not survive a real vault. The server holds an **ordered log of
ciphertext frames** per room and fans them out; it has no `Y.Doc`. A client
subscribes with the last seq it applied and gets a snapshot if needed, the
frames after it and `caughtUp`; it sends `push(ref, epoch, data)` and keeps the
payload until `ack`. One push per room is made at a time (`preparing`), and an `ack`
clears only the payload it acknowledges: two made side by side, while the first awaited
its keys, lost the change after them with no error (0.9.11). See `MUX` in `shared/protocol.ts` and `VaultSocket`. The
server acknowledges a frame only once it is synced to the disk, and nobody reads it
before (`RoomLog.append`, 0.9.1; `headSeq` counts frames still being written,
`writtenSeq` does not); every other file it writes through `server/src/durable.ts`.
One server per data folder (`server.lock`), and `accounts.lock` between it and the CLI; a
stale lock is taken over by one process alone, under a takeover lock (`tryLock`, 0.9.17).
A connection that went quiet is asked whether it is still there (`MUX.ping`, answered `pong` ahead of the
connection's queue): five quiet seconds, five more without an answer, and the device gives it up and connects again;
a phone fifteen and ten (`VaultSocket` `Liveness`, 0.9.41). A browser's WebSocket over a network gone quietly stays
open for minutes, and the server's own pings it answers unseen. The system's `offline` and `online` events end and
open a connection at once. An answer late behind a long message doubles the wait for the next connection - never
judge a connection on time the device did not see (asleep, in the background, the thread busy): ask again instead.
What a connection delivered still waits in a room's chain when it ends is dropped (`VaultSocket.connection`): applied, the
last connection's `caughtUp` was taken for the next one's answer, and the note held as another log (audit 8, M3).
The state a starting point is made of and its place in the log are read together, before anything is awaited
(`DocHandle.startingState`, 1.1.18): a change arriving in between was counted and not in it, and the new member never got it.
A whole log and `GET /times` are read at most 8 at a time per account and 24 in all, 256 waiting
(`RoomHub.heavy`, 0.9.34): read whole, thousands asked for at once filled the server's memory.

**Every note live** (0.9.2): a device holds at most 20 notes open (`NOTES_HELD_OPEN`, fixed since 1.1.10). Work that waits for
anything between getting a note's handle and writing into it goes through `DocStore.using` or `keep`: let go meanwhile, what
it wrote reached neither the database nor the server. One it
lets go (`DocStore.evict`, never with an unacknowledged change, never held) is **watched**
(`VaultSocket.watch`, `MUX.watch`) with the seq it knows, the server answers `changed` when the
log is further on and whenever a frame lands (`RoomHub.watch`, heads of notes it does not hold
read from the log's headers once), and the device opens it for a moment the normal way
(`DocStore.remoteChanged`, eight at once) and lets it go again when the limit needs the room.
The watch is named again on every connection. **A start opens only what changed** (0.9.15,
`DocStore.restsAtStart`): a note whose file is as when file and note last agreed, with the log's
place then recorded (`FileState.seq`/`hash`, only when caught up and nothing unsent) and named in
no list of unsent notes (`StateStore.markUnsent`, written before the outbox's first piece and
waited for), is watched from that place instead of opened. The watch names the place with its last
frame's fingerprint, and the server says `changed` for a log anywhere else - further on, behind, or
another frame at that seq (invariant 19); the device takes every `changed` for a note it watches.

While a vault is **locked** (`sync/VaultLock.ts`, on the server `vaultLocks.ts`; 0.8.13) the
server answers the account's pushes into it with `locked` instead of `ack`; the device
keeps them, as offline, and sends them once a `vault-lock` notice says the lock ended.
Only the connection that named the lock's id writes - a rollback's, or a restore from the
Time Machine before it lets go (0.8.15; before, only under a rollback's). The server tells
the device taking a lock about it too, before it answers, so every lock is taken through
`OwnLocks.take` and known as this device's before the request: the Time Machine's, known only
from the answer, came in as another device's - a second window, its editors read-only (0.9.28). The lock
seals what it covers (`LockPurpose.scope`: the vault, a folder, a note), and on the other
devices that is read-only meanwhile (`history/EditLocks.ts`), a bar at the top of its
editor saying so (0.8.16): typed into, a restore overwrote it. What is written all the same
- the lock lifted, someone in a shared note - a restore keeps, merged against what the note
said when the lock was taken (`DocStore.rewind`, 0.8.16). The lock lapses two minutes after
its holder stopped renewing it - kept in the server's `locks.json`, it outlives a restart of
the server for that long (0.9.1) -, and any device of the account can lift it - its window, the
editor's bar, the lock in a note's header, the cloud's menu, *This device*. Every reconnect
asks whether it still holds: a device that was away when it ended never heard so, and sent
nothing until a restart (0.8.16). Other people in shared notes are not locked.

A file written because of another device's change carries the time that change was
made (the author's time in the frame, `VaultSocket.applyingAuthorTs`), not the time it
arrived: plugins that stamp a note on every change (*Update time on Edit*) took the
arrival for an edit here and sent their stamp back (0.8.13).

### File <-> document

The file on disk is a **projection** of the document, not the source of truth.

Disagreement is detected by comparing the file text against the document text
directly — no "who wrote last" bookkeeping, which also removes the echo problem
(our own write-back reads back identical and is ignored). `StateStore` keeps
`mtime`/`size` per note, plus the **base text**: the last text where file and
document agreed. The base is what lets `Reconciler` tell an addition from a
deletion. It is read before a session builds anything, and never saved before it was read
(1.2.0): a start stopped early saved it empty, and the device asked about no move and
brought back what was deleted elsewhere.

Every file operation on a note runs under a per-document lock in `DocStore`
(scan, vault events, write-back, pull, deletes, editor settling). The index
drives the vault: notes it knows but the vault lacks are **pulled** (created,
folders included); remote renames are applied; a remote delete is applied only
to a file this device agreed on and that is unchanged since — an edit here wins
over a delete there and revives the note. Renames and deletes that happen before
the index arrives are queued and replayed.

**Moves nobody saw** (1.0.7, `sync/Moves.ts`, `docs/MOVES.md`): a move travels only as Obsidian's rename event, and one
made while Mycel was not running (Obsidian closed, the sync paused, a file manager) left the note at its old place in the
index, where the start pulled it back, and a file at the new place the scan took for a new note - twice on every device.
At every start, before the store starts, a note or file this device agreed on whose file is missing at both the index's
path and its recorded one is matched by name (`nameKey`) with files nobody knows; a note's candidates with the share of
lines both have (`alikeLines`), a file's by hash. What was found is **held** - the note never pulled (`pullMissing`, `pull`),
the file never fetched (`followOne`), the candidates never taken in (`syncFile`, `syncLocal`) - until the person answered
in `history/MovesModal.ts`: moved (this device's place: the rename that never came; the server's: the file moved back,
then reconciled three ways), deleted (the delete that never came), or brought back. Holds live in memory; a start finds
the same again, a shared folder by where it lay when it was first asked about (`askedPlace`). What happens to what was found meanwhile - renamed,
deleted, its share ended - is followed (`Moves.renamed`, `gone`, `tidy`, 1.1.20). A shared folder gone as a whole comes before its notes, once (`answerFolder`, 1.1.18, M9; invariant 29). A path any vault event named since the session was built is never taken for an unseen move (`saw`). A
device new to the vault gets the same matching in its joining window (`JoinPlan.moves`, `Joining.placeMoves`). A note's
last change on the server (`DocStore.lastChange`) is shown there, in the joining window and in "Compare versions"
(`Review.mineAt`, `theirsAt`).

A merge without a base (typically two existing vaults meeting for the first
time - since 0.9.19 only once the person chose to merge them, invariant 34), a base-less adopt that pulled the other side's lines in, and a merge that
kept conflicts - both sides one after the other, never in `<<<<<<<` markers (0.9.29) - are
recorded as a **review** (`sync/Reviews.ts`): in the account's settings since 0.9.29, so every
device of the account marks the note and any of them can put it together, *Apply* or *Done*
taking it off everywhere; each names the device where the versions met, "This device" only
there (`versionNames`), and one too large for that (3 MB of text, or beyond 500 waiting) stays
in that device's plugin folder, where all lay before. "Compare versions" in the note's menu puts the note together
as git's merge tools do (0.9.23, `history/ReviewModal.ts`, its model `MergeDraft`):
this device's version, the result, the other version, both versions whole and line
beside line (0.9.26, `sync/align.ts`): what both have on the same rows in all three
columns, lines that resemble each other paired with their changes marked, a gap
opposite a line only one side has; a stretch only one side has is a passage of its
own. Every passage that differs starts empty in the middle until a side is taken
into it - both in the order taken - or lines are dragged there, or it is written by hand;
*Apply* asks before leaving an empty one out. Lines are dragged as cards on a board (0.9.32,
the user's design): a version's by their number, copied into the middle anywhere - a click
selects several, Shift-click every line between -, the middle's by a handle, moved or dragged
out onto a version. The middle is a list of lines (`Slot.items`: a version's line by its number,
or one written by hand). Let go between two lines both have, they open a place of their own
there (`Passage.inserted`, gone once empty): two blocks written in the same place were cut apart
by the `---` and empty lines both had, and could not be put one under the other. The lines both
have stay fixed in the middle. Pointer events, not the browser's drag and drop; the numbers and
handles take no scrolling. (0.9.31's range of lines, joining passages, was unintuitive and
went.) `DocStore.applyReview`
backs up, then applies the result as an edit — merged three ways into the note if it
changed since. Taking the other side, then this one, everywhere keeps exactly the
lines the merge kept (checked in `test:merge`); the passages being finer than the
merge's, not always in its order. Every
note with a review is marked in the file explorer, its folders with a dot
(`history/ReviewMarks.ts`, a stylesheet by path like the shared folders' marks),
until *Apply* or *Done* takes it off the list (0.9.22). The joining window says
before the choice what merging makes of each differing note (`baselessMerge`,
the same rule as `reconcile` without a base).

### Attachments

Every file that is not Markdown (`sync/AttachmentStore.ts`, `AttachmentIndex.ts`,
`Blobs.ts`; spec in `docs/PHASE4.md`). Here the **file is the source of truth**
and the server holds immutable blobs of its versions:

- The index document has two more maps: `attachments` (`fileId -> { path, hash,
  size, prev, deletedAt? }`, ids derived like docIds under the label `file::`)
  and `versions` (`fileId:hash`, the lineage and the earlier versions). Maps of
  their own, because 0.4 devices take every entry of `files` for a note.
- A blob is named `HMAC(vault-derived key, SHA-256 of the content)` and keyed
  from the vault key, so the same content is one blob and nothing is stored. It
  is encrypted in 4 MiB chunks bound to blob, index and count, and travels raw
  over REST (`/blobs/:account/:vaultId/...`), resumable; the server keeps it under
  `users/<account>/<vault>/blobs/`.
- The device keeps a **base** per file (`StateStore.attachment`: path, mtime,
  size, hash): what file and index last agreed on. Changed here and there, or no
  base, means both are kept as two files (`name (conflict <date time>).ext`) - except a
  canvas, merged card by card against the agreed version (1.1.4, `mergeCanvas`,
  `docs/PHASE4.md` "A canvas merged"): text as a note's, both lines kept inside the card
  where the same line changed twice, anything else changed twice the later change; both
  versions it came from stay in its version history. A shared note's or folder's canvas
  that this vault and the list both changed is merged too (1.1.6, `mergeShared`), against
  the version both were made from (`mergeBases`), and goes back into the list from whoever
  may write. Two devices may draw on one at the same time (1.1.12): it is sent 0.2 s after it was saved
  (`canvasSettleMs`), merged against the last version both were made from (`AttachmentIndex.mergeBases`, by `prev` and
  `merged` of entries and version records), the later change by when it was saved (`savedTime`), and an open view's
  save over a version just written is merged by what the view was made from (`canvasShown`) - remembered until it is taken
  in (`AttachmentState.over`): sent late, it counted as an edit of that version, and its new cards as deleted.
- Remote renames use `vault.rename` (invariant 22); a remote delete trashes only
  an unchanged file whose content the deleter had seen (invariant 24).
- A per-device download limit (`attachmentDownloadLimitMb`, 10 MB on a phone)
  leaves larger files on the server until a note that needs them is opened
  (`fetchFor`, on `file-open`).
- Every start and reconnect sends one `have` for all held files and uploads
  what the server lost. At most 64 MB of file content is in memory at once.
- The largest file the server takes (`MYCEL_MAX_FILE_MB`) is asked for by the
  session before the joining comparison and on every connection
  (`SyncSession.loadLimits`); the store holds it, null until then, and decides
  nothing about a file meanwhile. Asked for only once the attachments started, it
  was 0 while a new device compared, and its window counted no file (1.0.5). The
  files larger than it are listed under This device with their sizes
  (`AttachmentStore.keptHere`, 1.0.6) - only the device itself knows its own -, and with them every note and file an
  exclusion keeps off the sync, by the exclusion (`excludedBy`, 1.0.8).
- An event always means "read it"; a scan every minute catches what raised no
  event. A view that saves what it held right after another device's version
  was written into it (within 5 s, file open in a leaf) is not taken as an
  edit on top: that version is kept next to it (`keepTheirsAside`).
- The trash lists notes and files (command, settings, every folder's menu); a
  file's menu has "Version history" (its earlier contents); a note's Time Machine renders
  each version, pictures deleted since shown from the trash. The trash pass also cleans up:
  content no live entry, recent tombstone or lasting version names goes, and
  only what the server confirms gone leaves the index.
  The server keeps a blob 10 minutes past its last upload whatever it is asked, and a
  device that finds content there and names it touches it first (`Blobs.keep`) - a
  purge that was first means uploading it again. Content no entry, version or shared
  base names (a crash between upload and entry) goes once untouched for longer than the
  retention, a week at least (`letGoOfUnnamed`, the store listed to its owner).
- **Shared notes carry their files** (`share/SharedFiles.ts`), both ways, when
  the owner chose so (`share.attachments` in the note's document). The note's
  document holds a list `link -> { account, vault, blob, key, hash, prev }`;
  what comes in is copied into this vault's own store at once and lands in
  `<share folder>/Attachments/<link>` with `via`, an ordinary file from then
  on. The base per link is the vault's (`sharedBases` in the index), so every
  device of an account decides the same. Deleting such a file declines it for
  the account (`declined`); the trash rejoins. The server lets a note's
  members read the blobs its list names and never purges those.
- A shared folder's files are the folder's (0.8.1, "Shared folders" below).
- Built: own devices (step 1), the trash and versions (step 2), shared notes'
  files and the notes they link to (step 3).

### Backups

A **backup server** of the user's own (`packages/backup`, image
`mycel-backup`; spec `docs/PHASE6.md`, running it `docs/BACKUP.md`)
pulls a vault, decrypts it in memory and hands it to restic. For a few private
people: whoever runs it can read the vaults on it.

- **It reads, never writes.** A **backup key** per vault (made on a device with the
  password, `POST /account/backup-keys`) signs it in for a token of scope `backup`
  that the reading routes accept for that one vault (`reader`/`roomReader` in
  `http.ts`). A password change, a recovery and removing the account end every key;
  the device that changed the password hands out new ones at once.
- **Reached only through the sync server, on a secret per route.** The backup
  server registers at `/relay` one **route** per secret it holds - the hash of a
  token derived from it (`backupRouteKeys`) -, all on one connection. A secret is
  an operator's one-time **invitation** (`invites.ts`, 7 days) or a vault's
  **pairing**. A session's key depends on the route's secret, which never travels:
  each end proves it knows it (`openSession`/`answerSession`/`finishSession`,
  `SessionCipher` in `shared/crypto`), so the relay can neither read nor pose as
  either end. A device's relay connection is closed with `4401` whenever the vault
  sockets of its account are (`RoomHub.onDisconnect`, `Relay.signOut`): its token was
  checked only when it opened. On an invitation's route a session can only `connect`: the device
  hands over a **grant** - backup key, vault key, the account's key pair (shared
  notes are sealed to it) - and gets the vault's pairing secret back, kept in the
  vault's settings (`backupServer:<routeId>`); the invitation is spent, *after* the
  answer (spending drops its route, and the relay ends the session with it). On a
  pairing's route a session reaches that vault and nothing else, and a vault
  paired with one account is never taken over by another. A password change
  `rekey`s over the pairing; only a lost vault needs a new invitation. The relay
  pings every connection, as the vault socket always did (`heartbeat`): behind
  nginx a backup server waiting quietly lost its connection every minute.
- **One backup server per vault, one task** (0.7.17, `docs/PHASE6.md`, "One backup
  task per vault"). Connecting another backup server replaces it. The task lives in
  the vault's settings document (`backupServer:<routeId>`, `backupTask:<routeId>`),
  which the backup server reads with its key: the restic repository *on the backup
  server* or *in a cloud* (a restic location and credentials), its password,
  retention, schedule, and whether a **decrypted copy** (*trusted*) is kept besides.
  There is always a repository; the copy never stands alone. Nobody types a path:
  the backup server keeps a repository in `encrypted/<vault id>/` and a copy in
  `decrypted/<account name>/<vault name>/` (another account of that name gets its id
  added), picked once at pairing (`decryptedFolder`). After a change the device waits
  until the backup server's status carries the hash of the same settings
  (`backupSettingsText`) - comparing ids let a run go by the settings before an edit
  of retention.
- **When** (0.7.18): every so many hours, or at a time of day (`at`: on the days in
  `weekdays`, every day without them; 0.7.18's single `weekday` still read) by the
  IANA zone of the device that set it - a container runs in UTC
  (`schedule.ts`, both changes of the clocks tested). A scheduled run that is due
  waits until the vault's room tags stayed as they were for five minutes, at most an
  hour (`BackupService.stillBusy`): a device merely connected holds nothing up. Runs
  asked for - *Back up now*, the backup before a rollback - never wait. rclone is in
  the image for `rclone:` repositories, behind a wrapper that drops to `PUID`:`PGID`,
  its remotes in `/data/rclone/rclone.conf`.
- **A run** (`run.ts`): what changed into an encrypted cache (rooms by their tag, a log
  from its last frame, compared - invariant 19), the layout from the index (vault,
  trash, settings without contacts or the account's records), notes and canvases into a RAM disk for restic,
  every other file as a tar stream (killed before it ends when producing it fails),
  every snapshot checked back, and only then - once the repository took the run - the
  copy brought level: the vault at its top so it opens as a vault, trash and settings
  in its hidden `.mycel/`, never emptied, only its own files touched, held
  when more than its guard's share (50 % unless set) of the notes, or of the files,
  vanished - counted apart, and against the most of the week's followed runs
  (`guardReference`), not the last one: measured by the last, a loss split over two
  runs went through. Only a confirmation, or following with the guard off, starts it
  afresh; nothing is counted while the copy waits. A run that sees as much vanish as the
  guard holds the copy for - copy or not -, or another history than it followed, forgets no
  backup, nor do the runs after it until confirmed (`retentionHold`, `retentionHeld` in the
  job's state, 0.9.13): a sync server handing out older states run after run would otherwise
  have the retention push every good backup out. So does a run that could not read ten or more
  notes and files more than the run before (`moreUnreadable`, 0.9.34): content withheld counts
  as much as content gone. A held copy is asked about in a
  window over everything (`CopyWaitsModal`) - with the settings, whatever the tab,
  and live -, and letting it follow is waited for to the end (`Backups.followCopy`):
  a row that only said "waits" and stayed after the click left the user guessing.
- **Nothing changed, nothing run** (0.8.15): when everything a run would hold - every
  path and content hash, what could not be had - and the retention are what the last
  successful run here held, restic is not started at all (`unchanged`): the Time Machine
  backs up before every restore, and ten starts of restic for nothing took seconds on a
  Pi. A run with changes reads its new snapshot back every time; restic's `check` of the
  whole repository runs once a day, the deep check once a week. The log says how long
  each step of a run took.
- **Checks in turn** (1.1.3, `shared/backupChecks.ts`): the deep check reads part `n` of `t`
  (`--read-data-subset=n/t`, `partFollowing`/`partRead`), each week the next - never a random share, which
  could leave a pack unread for good - and a failed part again until it passes; the share is the task's
  `checkPercent`. The decrypted copy is hashed while written (against `hashOf`, the index's hash or the
  note's text), its sizes looked at every run, and a part of it (`pathPart`) read again from the disk weekly;
  what is wrong is written anew at once (`alignTrusted`'s `verify`). Every run's `checks` reach the devices
  in the status (`BackupVaultStatus.checks`), shown in the Backups tab's card (`backup/ChecksCard.ts`), and
  every step is a line in the backup server's `logs/vault-<id>.log` (`RunLog`).

**The whole sync server** (1.1.2, `docs/SERVERBACKUP.md`; `server/src/serverBackup.ts`, `serverRestore.ts`,
`backup/src/servers.ts`, `serverMirror.ts`): the operator's backup, ciphertext as it lies in the data folder. Connected
with the same invitation as a vault, from the server's command line (`mycel backup connect`, the session's method
`connect-server`); a **server key** opens the five routes of `SERVER_BACKUP` and nothing else, and nothing else opens
them. Only paths `isServerBackupPath` knows are given out or written, `jwt-secret` never: one break-in must not cost both.
- **A room is read in one piece**, in its own queue of writes (`readRoomFiles`): copied file by file, a compaction in
  between left metadata and log that do not belong together. And the accounts must be the same before and after a pass:
  rooms from before *Replace all keys* beside accounts from after it are read by nobody.
- **What is kept is the sync server's word, and never enough to lose a backup younger than 30 days** (`KEEP_AT_LEAST`, 1.1.13):
  taken over, it had every earlier one forgotten. Nor is any backup, a vault's either, let go of while the last check of its
  repository found an error (`unsound`).
- **What is new in the data folder must be named in `isServerBackupPath` and `SERVER_STATE`**, or left out on purpose:
  anything else is in no backup.
- **A loss lets go of no backup**: half of the notes or files gone within a week, until `mycel-backup server-confirm`.
  Nor does a file of the server's data found damaged (`checkServerState`, `serverState.ts`: what a run fetched, all of
  it weekly; 1.1.3). The repository's checks go in turn as a vault's, `mycel-backup server-check` reads all of it and
  restores the newest backup, and every run is a line in `logs/server-<id>.log`.
- **Restoring** is `data/restore` at the server's start (`applyRestore`): checked whole before anything moves, the old
  state moved aside, carried on after a crash. The devices then meet a server further back (invariant 19).

### Around the notes

- **Databases the system closes** (1.0.9, `sync/storage.ts`): iOS ends the process holding every page's IndexedDB when
  memory runs short while Obsidian is in the background, and every connection is closing from then on - often until
  Obsidian restarts. Every connection the plugin opens is watched (`storageWatch`): a `close` event, a transaction refused
  on a connection the plugin did not close (asked after a failed write, in the foreground again, on a reconnect) or a
  database that does not open is a loss, and the session tells its host (`SyncHost.storageLost`). The plugin stops the
  sync and starts it anew; when nothing opens (`probeStorage`, also before every start) or it is lost again within two
  minutes, the sync stays stopped and `StorageModal` says to restart Obsidian. y-indexeddb writes from inside the Yjs
  transaction, so a write into a closed connection threw out of it - into a device joining, which never joined;
  `guardWrites` catches it. Nothing is lost meanwhile: a change made here is in its file, one from the server is read
  again from the last log position kept, and the loss is found at the first write that fails.
- **The log** (`src/log.ts`): every `log.*` call also goes to a file per day in
  the plugin folder's `logs/`, a week of them; "Copy the log" puts two days on
  the clipboard, errors and warnings gathered first (`withSummary`). Never note
  text — paths, ids, sizes, outcomes. The levels say what to look at: `error`
  for a failure *and* for a note or file kept in two versions, `warn` for the
  unusual handled, `info` for what happened, `debug` (every frame; presence and
  carets when they change) only with "Detailed logging" on. This device shows today's and
  yesterday's, newest first and growing as it is written (`log.onEntry`, 0.9.40).
- **The cloud** in the status bar is `DocStore.noteState` for the active note,
  `AttachmentStore.fileState` for any other file, polled: `unsent` while
  anything this device holds is unconfirmed, `waiting` while the server's state
  is unknown (for a file: another device's version on its way), `held` during a
  recovery, `local` for a file too large for the server, `unconfirmed` (orange,
  0.9.41) for a note of a contact who replaced their keys. Clicking it opens the
  plugin's menu for that file. Beside it a mark says whether the note is shared
  and whether only to read; a note shared to read only also gets a lock in the
  header of every view showing it - a phone has no status bar.
- **The notification center** (`notices.ts`, `NotificationsView.ts`; 0.8.13), titled
  *Mycel* for the user - it holds more than notices: the
  plugin's `Notice` is its own subclass of Obsidian's, which also keeps each notice -
  when, the text, a failure or not, the note it names - in the plugin folder's
  `notices.json` (500, or 30 days). A bell in the ribbon counts the unseen and opens the
  view. Import `Notice` from `notices.ts`, never from `obsidian`, or it is not kept. A
  notice with a button passes it as a `NoticeAction` (label, kind, data) and the plugin
  registers what the kind does (`notices.handle`): the button then works from the center
  too, once, after a restart as well (0.8.15) - a closure would not survive one. A second
  tab lists the account's rollbacks and restores, never cleared, each with *Undo…*, which
  opens the Time Machine at the moment before it (0.8.16).
- **The settings are Obsidian's** (1.1.9, `getSettingDefinitions`): an overview with an entry per page - Account, Contacts,
  Shared, Backups, This device, All devices; signed out only Account and This device. The last two are declared row by row
  (the search finds them; Obsidian tells rows apart by their names, so no two alike), the others drawn into a
  `SettingPage` of ours (`PartPage`). `update()` redraws the overview and declared pages, never one of ours: `redraw` does
  both. What a declared row adds besides name and controls it takes off again (`below`): Obsidian keeps rows and draws
  into them again. *Shared* (1.0.18, `share/Overview.ts`) lists everything shared
  in the vault, from the index: this account's notes and folders with who has them - people and links, asked of the
  server once while the settings are open -, then what others share with it; a note in a shared folder is the folder's.
  *Access…* opens the access window of each. What concerns the whole vault - its id,
  deleting it on the server - is under All devices (0.9.29). *Sign out* keeps what the device knows
  of the sync, to carry on where it stood; *Disconnect this vault* (This device, 0.9.30) leaves none
  of it (invariant 36). Signed in means syncing; the *Sync this vault* switch is the pause.
- **A device has a name** (0.9.29, This device; its kind until given one, `device.ts`) and an
  id (`deviceId`, made once, and anew by a disconnect): the name is what the other devices call it in a lock's window,
  in "Compare versions" and in the Time Machine's marks; the id tells its reviews from
  another device's. The status bar counts the notes that sync; how many are open right now -
  the rest watched, opened when they change - is in its tooltip: "synced 2/16" read as two of
  sixteen synced.
- **The settings tab is live** (`settings.ts` `refresh`): a change of the
  account-wide settings from another device draws it again, and so does the
  account's state - 2FA, the recovery code - which the server announces with
  `account-changed` and a device also asks for on reconnecting and when the tab
  opens (`refreshAccount`). A field with the focus is never rebuilt under the
  cursor; the tab waits for it to lose the focus.
- **The note's menus** (its "…" menu, the file explorer, the editor's right
  click) carry sharing, access, detaching, the Time Machine and "Compare versions", in
  a section of their own under a label with the plugin's name (Obsidian's menus
  have no headings, and its submenus are not public API).

### Editor

One ViewPlugin (`editor/binding.ts`), installed through
`registerEditorExtension`, so Obsidian itself carries it into every Markdown
editor and across file switches and mode changes. It identifies its note through
`editorInfoField` and gets the `Y.Text` from `EditorSync`, which settles the note
first and claims the file for Obsidian as the only writer. Edits typed before
the binding started are merged in (`resolveEditorEdits`, with backups), remote
changes stay out of the undo history, and Obsidian reloading a file this device
wrote just before is recognised and not taken as an edit (`recentWrite`).
Remote carets are anchored the way CodeMirror maps a selection — a caret stays
in front of text inserted exactly at it — so everyone sees a caret where its
owner has it. A caret moving along with text typed *before* it is correct. Typing
and the typist's caret arrive apart, either first: the caret of whoever typed a
change moves along with it, and one naming a letter not here yet stays where it was
drawn - drawn by its anchor alone, it flickered on every keystroke (0.8.9). A Y.Text
event names no authors (`changes.added` is empty); the transaction's clocks do. A
note shared to read only gets a read-only editor. Remote carets are redrawn on
any update once their version moved, not only by the refresh the awareness
change dispatches — typing redraws them anyway, which is why only carets that
merely move showed the difference. Announcing and drawing carets never throw
out of `update` (invariant 6's reason applies to every exception there).

### Sharing

Per note, in the UI: "Share this note…" picks contacts, read or write, with or
without history (`share/Sharing.ts`, `docs/PHASE2.md`). The recipient's plugin
adds the note to its own index under the share folder. The window (1.0.14,
`ShareModal`, `ShareFolderModal`) shows the contacts as tiles, several picked at
once and shared with one after the other (`share/PeoplePicker.ts`), and the links
below them (`share/LinkSection.ts`) - no window of their own any more.

- **Only contacts, and their keys are pinned.** Two accounts become contacts
  when one redeems the other's one-time friend code (`share/Contacts.ts`,
  `server/src/contacts.ts`), which travels outside the server and carries the
  fingerprint of its creator's identity - sealing and signing key together
  (`identityFingerprint`). The code yields a redeem key (the server keeps its
  hash) and a MAC key that never leaves a device, so the server can pass the
  sealed introductions - name and both keys - back and forth but not forge them.
  Every account has an ECDSA P-256 **signing key** from its registration, wrapped
  under a key from the account secret. Every key sealed to a member carries
  its sealer's signature (`sealed.signer.signature`, `KeyRing.sealFor`/`openSealed`):
  a device opens only keys signed by itself or a pinned contact - a server handing
  out a key of its own is caught. **Signed frames**: every frame and snapshot of
  a note, folder, the index or the settings carries its author and signature inside
  the encryption (`packSignedFrame`, `KeyRing.packFor`/`checkFrame`,
  `RoomCrypto.pack`/`check`) - checked wherever a log is read: live, in a history,
  a fork, a compaction, the backup server, all by one rule (`frameVerdict` in
  `shared/crypto`); anything else is dropped, never let to stop a room. Anyone
  but the owner adds the owner's writer's certificate, which comes with their
  sealed key (`sealed.signer.signature.cert`) and follows the owner's own record of
  roles (`AccountSettings.shareRole`) alone - nobody unrecorded writes; every change
  of role moves the note or folder to a new epoch (`Sharing.setRole`, `POST
  /shares/rotate`). Nothing written before 0.9.5 is read (protocol 9). Keys are taken from
  the contact list, never from the server - it has no route for anyone's key. A
  member the server lists who is no contact stops the rotation that would seal a
  key to them (`Sharing.memberKeys`, 0.9.0) and is asked about over everything
  (`UnknownMembersModal`): a server listing a member of its own would otherwise
  receive every later key. The server refuses a share with anyone else.
  Removing a contact ends every share between the two. After *Replace all keys* nothing shared
  between the account and a contact syncs, either way, until a new friend code went between
  them: Contacts marks such a contact on both sides (`Contacts.unconfirmed` - they replaced
  theirs, `replacedAt`; or this account did, the server's `keysReplacedAt`, after the last
  exchange, `confirmedAt`) with *New friend code* and a field for their code, in one card with
  the contact's row (0.9.42, which takes only that contact's; one card 0.9.43), updating the entry and keeping the name given to them; their notes show an orange cloud saying why (0.9.41). Listed
  as ever, the contact looked connected while nothing synced. `confirmedAt` is set only once the other side answered
  (`handleRequest`, `handleReply`): set at the redemption, both sides showed each other connected while the other had
  dropped it. A code with other keys for a contact this account never heard replace theirs is taken only once the person
  says it came from them (`NewKeysError`, `NewKeysModal`, 0.9.45): refused outright (0.9.44), the two could only connect
  again by removing the contact (audit 9, M1).
Presence (cursors, selections) follows from a note being shared: the `shared`
flag on the index entry, and `DocHandle` only registers awareness while it is
set. Syncing your own devices never shows a caret: a note nobody else is in
is not shared (the server tells the owner when the last one leaves, and
`Sharing.refreshShared` clears the flag), and in a shared note a caret of the
same account — the user's id in the awareness state is the account id, not
the name, which is not unique — is never drawn. Unsharing removes the device's
own presence state, so the others stop drawing it; sharing again sets the state
whole (`DocHandle.setShared`): y-protocols' `setLocalStateField` does nothing on
a state that is not there, and a note unshared once sent no caret again until
Obsidian restarted (1.0.16). Someone new in a note is answered with this device's
presence at once, once (`VaultSocket.applyAwareness`): left to the renewal every
15 seconds, a guest opening a link saw the owner's caret only that much later
(1.0.17). There is no global
"collaboration on/off" switch — that was built once and was wrong.

- A share folder is only a **default landing spot**. Moving a note out keeps it
  shared; the link lives in the index.
- **"Also share the notes it links to"** (`share/LinkedNotes.ts`) shares, once
  and with the same choices, every note the note reaches through links. Each
  lands below the share folder at its link's path - the sealed title carries
  the folders - so the links between them resolve there. A note the person has
  already is left alone: sharing it again would overwrite their access. It
  follows only links that are not all someone else's.
- **Whose a link is** (`share/LinkClaims.ts`, `links.ts`, `LinkGuard.ts`; 0.9.11): a
  link means a note or file in the vault of whoever typed it. The device it was typed on
  writes a signed `LinkClaim` into the note's document (`links` map, keyed by the Yjs id
  of the link's first character) a moment after the typing stopped; sharing a note claims
  what it holds unclaimed. Someone else's link opens their note where this vault has it,
  else nothing (`openLinkText` wrapped, marks in the editor and reading view); a link to
  a note of one's own the people in the note lack is asked about once (`linkAsked:` in
  the settings), and a yes shares it with each, their access in the note, no history.
- **Sharing again with a member changes their access** on the server (role and
  title replaced, history never taken back). The share dialog therefore says
  when the person has the note, starts from their current access and reads
  "Share again".
- **Revoke is a protocol message** (`revoked`), also answered to a later
  subscribe, and moves the note to a new epoch. The server says a share ended as a
  message and as a notice, and a folder's end once more per note: one of them carries
  it out (`Sharing.ending`) and announces it, a folder's notes leave that to the folder,
  and an end this device asked for (leaving, keeping a copy) is no news here (0.8.10).
- **Every end of a share is a fork** (invariant 20). The server writes what the
  participant could read — frames, their starting snapshot, their sealed keys —
  into *their* folder (`server/src/forks.ts`), so the owner's folder can go at
  once: without a limit while the owner exists, 90 days after the owner's
  account was removed. The device (`Sharing.endShare`) imports that plus its
  own history (`sync/History.ts`) into a new note of its own at the same path,
  the rest of its local Yjs state last — unsent edits included —, and
  `DocStore.forkInto` hands the file over. The old index entry's tombstone
  names the new note (`forkedTo`); every other device of the account folds
  what it holds of the old note into it as Yjs state. The new note was built
  from the same changes, so that adds only what is missing and duplicates
  nothing. The base text moves along, so a file edited offline merges three
  ways - and a device that reconciles the new note before it has folded the old
  one in takes the old one's base (`DocStore.baseFor`).
- **Removing an account** (`user remove`) only marks it (invariant 21). The
  running server's sweep (`RoomHub.sweep`, on start and every few minutes)
  ends its shares as above, ends its memberships, forgets its contacts and
  deletes its folder.
- **Deleting is asymmetric.** A participant deleting leaves the share. The owner
  deleting removes the note from the owner's vault only.
- **No remote delete** - for a note shared on its own. Participants already hold
  the content, and destroying what they wrote after the share has unbounded
  downside. The share dialog says that copies remain. Inside a shared folder a
  delete is for everyone (below).

### Shared folders

A folder shared with people, everything added to it later included (0.8, spec
**`docs/PHASE7.md`**, the decisions E0 to E8 the user made).

- **A room of its own,** `fld:<folderId>` (`folderId` derived like a docId under the
  label `folder::`), owned by the folder's owner, with members like a note's. Its
  document (`sync/FolderIndex.ts`) holds the folder's notes by docId with their path
  relative to the folder, tombstones (`deletedAt`) and notes their owner took out
  (`leftAt`). The server grants the folder's members every note whose meta names the
  folder (`folder`), from `since` or their own start (`from`); reached both ways (a
  note shared on its own too), the higher role counts.
- **Keys:** one per folder epoch, derived from the owner's vault key, sealed to each
  member once; every note epoch spent in the folder derives from it (invariant 28).
  Revoking moves the folder's epoch and every note's along, before anything is
  awaited, and keeps a fork per note for whoever leaves.
- **New notes in a folder take their id from it** (`folderKeys.ids`, the path
  relative to the folder), the same for everyone, and a writer's new note is created
  on the server owned by the folder's owner (`subscribe` with a folder).
- **The mirror** (`share/Folders.ts`) keeps the folder's document and the vault
  index entries below the folder's place in step - the folder itself for its owner,
  the accepted copy (`<share folder>/<name>`) for everyone else; entries carry
  `folder` and `folderPath`, the vault index a map `folders`. A note follows renames
  in the folder while it lies where the folder had it. Changes are decided where they
  happened (invariant 29): inside, a writer's rename or delete is everyone's (a
  delete with a notice that undoes it, restorable from the folder's trash); a reader's
  delete declines the note for their account; the owner moving a note out ends its
  share there (everyone keeps a fork); a member moving one out only places it
  elsewhere. An existing note moved in is shared only after a window over
  everything (`MoveInModal`), asked the moment it is moved in (`askEarly`: a note
  from outside cannot be part of the folder moving) and naming the files that go
  along - a participant's own is copied in as the owner's. So is a note or file a scan finds
  there - no event said it was made here: written while the sync stood still, or brought by a
  device meeting the vault -, under an id of the vault's own (audit 3, H4), its room this vault's until it is
  taken in (`roomFolder`: the index's folder alone, a note copied in having it before its handle opens): made by its
  place, it went to the folder's owner before anyone answered, and never synced again (audit 4, M1; a list in memory
  forgot it at a restart, audit 5, L2). It also offers the notes
  outside the folder the note reaches through links (0.8.10): shared once, on their
  own, with everyone in the folder who is a contact of the mover, each with their access
  there, the owner to edit, without history; they stay where they are (E8). The
  owner deleting the folder ends the share; a member deleting it leaves.
- **Files** (0.8.1, `share/FolderFiles.ts`): every file inside the folder belongs to
  it. The folder's document holds them in `files` (`fileId -> SharedAttachment` plus
  `path`, `deletedAt`, `leftAt`), ids from the folder like a note's. Each vault copies
  a file into its own store and keeps it as a file of its own, linked to the folder's
  (`AttachmentEntry.folder`), with a base per file in the index (`folderBases`, the
  vault's, so every device of the account decides the same). They follow the notes'
  rules for where they lie and who decides, and a shared note's files' rules for
  their content (invariants 23, 24). Both versions kept from someone who may write go
  into the folder as two files: a conflict copy is announced as a file new here
  (`AttachmentStore.created`), as one the user made is. Files outside the folder that
  its notes link go along as a shared note's do when the folder says so
  (`linkedFiles`, on in the dialog) and land in `<share folder>/Attachments`; the
  dialog also offers, once, the notes outside it they link to.

`test:folders` runs it all with an owner, a writer and a reader, devices of each.

### Links (1.1, released in 1.1.0; audited in the eleventh audit)

A note or a shared folder shared through a link that anyone opens in a browser, without an account (spec
**`docs/PHASE9.md`**; stage 1, reading a note, built in 1.0.3; stage 2, editing it, in 1.0.4; stages 3 and 4, folders,
pictures and offline, in 1.0.10; stage 5, export, in 1.0.11).

- **A link is a member without an account.** Its secret lies in the address's fragment (`/s/<linkId>#<secret>`),
  which no request carries. From it derive:
  - the link's id;
  - the access key it signs in with, of which the server keeps the hash;
  - the key that seals its **bundle**: room, role, title, owner, the owner's signing key, and the link's own key
    pairs.
- **On the server** a link sits in the note's meta beside the members (`meta.links`, principal `link:<id>`).
  `keyHolders` names both, so every rotation must seal the new epoch to every link that stays. Its token (scope
  `link`) reaches that one room's keys and its WebSocket `/link/<id>`, nothing else. A link that ends closes its
  sockets with `CLOSE_LINK_ENDED`. Only with `MYCEL_LINKS=on`, apart from listing and revoking.
- **On the owner's devices** the record is `shareLink:<id>` in the account's settings: the secret, for *Copy*
  again, and the link's public keys. Invariant 32 holds for links too: keys are sealed to a link only when this
  account recorded it *and* the server lists it (`Sharing.memberKeys`), and a link the server lists that this
  account never made stops the rotation.
- **The page** (`packages/web`) uses the plugin's `VaultSocket` (route `link`) with a `RoomCrypto` of its own
  (`LinkRoomCrypto`). A key is taken only when the bundle's owner sealed and signed it; every frame is checked by
  `frameVerdict` against the owner's key from the bundle. Nothing from a note becomes HTML: CodeMirror shows the
  text, and the page's DOM is built with `textContent`. The links opened in a browser are kept in its IndexedDB
  (`mycel-guest`), listed in the explorer at the page's left (1.0.17; `/s/` is the page with nothing open).
- **A note looks as in Obsidian** (1.0.17, the user's choices, `docs/PHASE9.md`): Obsidian's syntax read by the parser
  (`view/markdown.ts`: wikilinks, embeds, `$` and `$$`, highlights, tags, `%%`, the properties), the live
  preview, the source and the reading view in the three-dots menu (`view/livePreview.ts`, one `StateField` for the
  whole note, its widgets built with the DOM's methods), formulas through KaTeX as MathML only (`view/math.ts`; its
  letters' looks written as Unicode letters, `trust: false`). The marks under the cursor show only while the editor
  has the focus. A link to another note of a folder opens it (`OpenFolder.resolveNote`). Brackets pair as Obsidian's
  do (1.0.19, CodeMirror's `closeBrackets`, round, square and curly only).
- **A link that may edit** gets every epoch's key with the owner's writer certificate for its signing key
  (`Sharing.linkRecipients`, by the record's role, which never changes - another role is another link). The page
  types through the plugin's own binding (`editorSyncExtension`, with an Obsidian `createSpan` for it,
  `view/domHelpers.ts`) and signs each change and its caret with that key and certificate; a reading link has none,
  sends nothing, and the server refuses its push. What a guest typed is held in memory until acknowledged, the page
  asking before it closes. Carets: the owner's devices mark a guest "· guest (<the record's note>)"
  (`KeyRing.setLinkLabels`), everyone else "· guest" by the guest's own word (`user.guest`, never for a contact), and
  the page marks the owner "· owner" by the bundle's key.
- **The owner's devices revoke an expired link** on every connection and hourly (`Sharing.watchLinkExpiry`): the
  server refuses it anyway, but only the rotation keeps a server that went on serving it from getting later keys.
- **A folder's link** (1.0.10) sits in the `fld:` room's meta and holds the folder's key of each epoch from its making
  on (`Folders.makeLink`, `MakeLinkRequest.keys`); the notes' keys derive from it (`folderKeys.doc`, invariant 28 - on
  the page `LinkFolderKeys`, `LinkFolderNoteCrypto`). It reaches every note whose meta names the folder, from where its
  making stood in each (`meta.folder.from[linkId]`, `linkAccess`). Revoking is a folder rotation without it
  (`Folders.revokeLink`); ending the folder's share ends its links. A note in a shared folder gets no link of its own.
  A guest who may edit creates notes - an id from the folder's key and the first free generation (invariant 5), the
  room claimed as the folder's before the folder's document names it - and renames and moves them, and deletes nothing
  (L4); every path passes `notePathProblem` (invariant 31) and the case-blind taken check.
- **Pictures** are read-only (L5): read through the blob routes with the link's token and the room named (`?room=`),
  allowed only for a blob that room's list names (`canReadBlob`), decrypted and checked by hash in the browser, shown
  from a `blob:` address (`img-src 'self' blob:`). Never from an address with a scheme (`view/embeds.ts`).
- **Offline** (L8, 1.0.10): the guest's browser keeps each room a link opened, one IndexedDB database per room
  (`mycel-guest/<linkId>/<room>`, `web/src/core/storage.ts`) - the document, and the plugin's own `LocalCursor` with
  its outbox (invariant 15) and log place (invariant 19). The guest vault keeps the last sign-in's sealed bundle, so the
  page opens without a network (`LinkSession.resume`); only a room the server sent before is shown at once (invariant
  10). A log the server holds that is not the one kept is held, and the guest offered their version as Markdown before
  the server's is taken - never uploaded on its own. Closing writes the outbox before the document is destroyed:
  y-indexeddb closes the database with the document. The service worker (`web/src/sw.ts`) keeps the page's files per
  build and answers only when the network does not. The page carries the same build (`build.mjs` writes it into both)
  and asks a worker taking over for its own: only a page running another build is told to reload - online the page
  comes from the network, and a worker new since the last visit brings the build it already runs (1.0.16).
- **Export** (L9, 1.0.11): *Download as Markdown* and *Print / save as PDF* for the note shown, for every link, in the
  menu at the bar's top right (1.0.16; on a folder's page while a note is open). A print
  is the editor itself under the page's print stylesheet - CodeMirror draws every line once printing starts -, after
  the note's pictures were loaded (a picture's address is handed out at once once made, so the print draws it); the PDF
  is named after the note through the page's title while it prints. The installer asks about links (`MYCEL_LINKS`,
  `MYCEL_PUBLIC_URL`), also when it keeps an older `.env`.

### History and retention

On the client, because only the client can read the log: `NoteHistory` decrypts
and replays, ordered by the author's time inside each frame — not the server's
seq or clock, which re-uploaded history would scramble and which the server
could fake. Restore edits the live document, so the rollback travels like any
edit and can itself be undone. Every device also keeps the history it saw,
decrypted, in its own IndexedDB (`sync/History.ts`) — to upload it again after
the server lost it. Retention is account-wide; the owner's
`Compactor` folds frames older than it into a snapshot under the current epoch
and uploads it; the server drops those frames only then, and keeps a member's
join snapshot while it is still their starting point.

**The Time Machine** (0.8.11, its second round 0.8.13, its third 0.8.15, its fourth 0.8.16,
`docs/TIMEMACHINE.md`): the past of the vault, a folder or a note shown in the vault's own
files - in the explorer and the normal editor, read-only - while the sync is stopped on
this device and the vault locked on the others, what it shows read-only there too
(invariant 30; `history/TimeMachineControl.ts`, `TimeMachine.ts`, `PastFiles.ts`). A
timeline in a column of its own at the left of the editors (`history/Strip.ts`) has a bar
per tick - a version of a note, a change of a folder or the vault, as fine as chosen
(every change, a minute, five, an hour, a day) -, each the state after it, the newest
being *now*, a fixed distance apart and scrolling beyond what fits, a gap where a day
begins; the moment before each earlier rollback of exactly that place a place of its own,
where the notification center's *Undo…* opens it; the moments before the events worth
finding again (0.9.29: a merge that kept two versions, "Compare versions" applied, a device
joining, the answer when the server had other data, a share begun or ended - recorded in
the account's settings, `AccountSettings.addEvent`, the last 300, their time taken before
anything changed; `eventMarks`); and, behind a switch
kept on the device, the backups older than the history. A moment is written as its
structure at once and its contents in the background, the note in front first; a note's
editor marks its changes against now (`history/pastEditor.ts`); the overview beside the
explorer lists what differs (`history/TimeMachineView.ts`). The explorer and every other
way to open a file stay inside what it shows (`history/ExplorerGuard.ts`). The ticks come
without reading a note (`history/Timeline.ts`): the vault index's history walked once into
events, and the minutes in which the server took each note's frames (`GET /times`); a
note's text is replayed forward from where it stood and back from a checkpoint (`Replay`).
It changes the vault only through *Restore this version* (for a folder or the vault the
rollback below, `history/ApplyModal.ts`) or *Restore just this note/file*: a backup while
the past is still shown, every file back, and the restore made under the lock it took,
which goes only once the restore reached the server. *Abort* puts everything back.

**Rolling back** (`sync/Rollback.ts`, applied from the Time Machine, 0.7.8): the vault
or a folder back to a moment. The index replayed to it (`history/RoomHistory.ts`)
and each note's history give the plan; a fresh backup on the backup server
(`Backups.backUpFresh`) and a copy into the plugin's `rollbacks/` come first -
`apply` refuses otherwise, unless agreed -, the vault's lock (other devices wait,
0.8.13), a `rollback:<id>` record in the settings, then trashing, moving, restoring and
editing as a person would, so every device follows and it can be undone. Afterwards the
copy goes if the backup holds the same, by hash (`copyIsBackedUp`); otherwise a window
says it is only on this device. Others' shared notes stay, and so do the files of
others' shared folders (0.8.10); own shared notes go back for everyone, and an own shared folder as one, its record first (`RollbackPlan.folders`, 1.1.15) - unless it was not shared then, or something else lies at its old place: it stays, and `leaving` names what leaves it (1.1.16). A moment before a snapshot's time is out of reach; a
compaction stamps the newest change it folds in. Out of reach is filled from the
newest backup at or before the moment (0.7.9, `backup/src/restore.ts`, read only
over the pairing); with the index itself out of reach the whole plan comes from it,
by path. Only notes the server saw change since the moment are read (`GET /changed`,
by the server's clock with an hour's margin; 0.8.8). The backup made first forgets nothing (`keepAll`), so the snapshot read
next is still there.

The retention is also the **trash** (`sync/Trash.ts`, "Deleted notes…"): a
deleted note of one's own stays restorable for that long, on any device —
restoring revives its index entry and pulls it from its document, next to a
note that took its name meanwhile. After that the owner's device asks the
server to delete the room (`POST /log/:room/purge`), which it refuses while the
note is still shared, and marks the tombstone `purgedAt`. A retention of 0 keeps
everything, deleted notes included. The purging device clears its local copy of the
note at once; every other device clears its own in its next trash pass
(`DocStore.clearPurged`), once - `StateStore` remembers it, so the database is never
opened, and so made, again.

## Testing

Nothing that touches Obsidian's API can be tested headlessly. Everything else is
covered, and all of it must stay green.

```bash
npm run lint:files     # the servers' code uses no file call but the guard's (invariant 38); the same tools
npm run lint:obsidian  # Obsidian's community directory review, as its scanner runs it (tools: npm ci --prefix scripts/obsidian-review)
npm run test:merge     # merge/reconcile/identity and the crypto — no server, no DOM
npm run test:load      # the built bundle imports, onload/start/unload run, a disconnect carried on at the start, a deleted vault's kept session at the start, Obsidian stubbed; current and versioned
npm run test:files     # both servers' files: nothing outside the folders opened is read, written or deleted, a repository is restic's alone (invariant 38)
npm run test:rooms     # accounts, access, epochs, sharing, compaction, restart, a vault deleted and cleared — in-process
npm run test:sync      # the editor binding in real CodeMirror, jsdom, in-process relay; the merge window in jsdom, lines dragged in it too; the moves window, both versions side by side, the joining window's moved pairs; the link page's live preview and reading view, its brackets pairing; the settings' Shared tab
npm run test:recovery  # a server that lost its data, one restored from a backup, cleaning up blobs — in-process server
npm run test:account   # the account with real devices: signing the other devices out, the recovery code (and checking one without spending it), 2FA, a vault deleted on the server — in-process server
npm run test:rollback  # rolling a vault or folder back from the history, the gate, undoing it, swaps on other devices, the Time Machine's timeline — in-process server
npm run test:timemachine # the past in one device's files, put back byte for byte (after a crash too, and at once while a read from the server hangs), a plugin folder whose folders refuse to go, the vault lock and the device taking it, a restore under it keeping what was written after it, a lock ended while a device was away, the editor read-only with its bar, a synced file's time, the notices, a mark's moment not shown twice beside a tick alike — in-process server
npm run test:replace   # every key of an account replaced: the vaults and files written anew, the other device, a contact marked unconfirmed on both sides and confirming again with a code made for them, a replacement carried on by another device, then the vault deleted: the contact told, and after its week (`RunningServer.sweep`) keeping every note with what it wrote while unconfirmed — in-process server
npm run test:join      # a device meeting a vault on the server for the first time: what the comparison finds and what merging will make of it, the copy of the vault, "Not now", the server's version, merging, overwriting the server with this vault, the explorer's marks, a note open in an editor while joining, notes to compare on every device, carrying on after a restart, disconnecting a vault and meeting it again, the local history giving way to its deletion (fake-indexeddb), one Obsidian vault per vault of the server, the server's file limit known before the comparison and raised while a device is connected, the files kept on the device listed, databases the system closed under a device joining and one syncing (fake-indexeddb) — in-process servers
npm run test:moves     # notes and files moved or deleted while a device was stopped: found by name with how alike, held, kept here or at the server's place (merged three ways), deleted, brought back, "Later", a picture moved, a shared folder gone as a whole (its owner's and a member's), a device joining with its note elsewhere; renames and deletes of another device that a file at the old place must not undo — in-process server
npm run test:canvas    # a canvas two devices draw on: both away, both saving at the same moment (restarted in between too), a view saving over the other's version (with no network and a restart too), both drawing on for a while, anything at random over a slowed network (`MYCEL_CANVAS_SEED`), and how soon it arrives; `-- <case>` runs one — in-process server
npm run test:security  # every attack of the audit (docs/AUDIT.md): the server attacked over HTTP and WebSocket, the plugin's paths, links, folders and gate, the backup task — in-process servers
npm run test:audit2    # every attack of the second audit (docs/AUDIT2.md), a script each, one after another — servers of their own; MYCEL_RESTIC for the backup server's
                       # several audits, scripts side by side: MYCEL_AT_ONCE=4 node scripts/test-audit.mjs 2 8 9 (as CI does)
npm run test:audit3    # every attack of the third audit (docs/AUDIT3.md), the same way (scripts/test-audit.mjs <N> runs any audit's)
npm run test:audit4    # every attack of the fourth audit (docs/AUDIT4.md)
npm run test:audit5    # every attack of the fifth audit (docs/AUDIT5.md)
npm run test:audit6    # every attack of the sixth audit (docs/AUDIT6.md)
npm run test:audit7    # every attack of the seventh audit (docs/AUDIT7.md)
npm run test:audit8    # every attack of the eighth audit (docs/AUDIT8.md)
npm run test:audit9    # every attack of the ninth audit (docs/AUDIT9.md)
npm run test:audit10   # every attack of the tenth audit (docs/AUDIT10.md)
npm run test:audit11   # every attack of the eleventh audit (docs/AUDIT11.md), the audit before 1.1.0
npm run test:audit12   # every attack of the twelfth audit (docs/AUDIT12.md), the audit before 1.2.0; MYCEL_RESTIC for the backup server's
npm run test:audit13   # every finding of the thirteenth audit (docs/AUDIT13.md), of 1.1.13's fixes
npm run test:audit14   # every finding of the fourteenth audit (docs/AUDIT14.md), of 1.1.14's fixes
npm run test:audit15   # every finding of the fifteenth audit (docs/AUDIT15.md), of 1.1.15's fixes
npm run test:audit16   # every finding of the sixteenth audit (docs/AUDIT16.md), of 1.1.16's fixes
npm run test:audit17   # every finding of the seventeenth audit (docs/AUDIT17.md), of 1.1.17's fixes
npm run test:audit18   # every finding of the eighteenth audit (docs/AUDIT18.md), of 1.1.18's fixes, and a note put in a deleted one's place
npm run test:audit19   # every finding of the nineteenth audit (docs/AUDIT19.md), of 1.1.20's fixes, names passed on in a shared folder, a folder or note shared a second time, and what lies next to the findings
npm run test:audit20   # every finding of the twentieth audit (docs/AUDIT20.md), of 1.1.21's fixes, and what lies next to them
npm run test:audit21   # every finding of the twenty-first audit (docs/AUDIT21.md), of 1.1.22's fixes, and what lies next to them
npm run test:audit22   # every finding of the twenty-second audit (docs/AUDIT22.md), of 1.1.23's fixes, and what lies next to them
                       # not in CI, for a new fault: packages/plugin/scripts/fuzz/{vault,folder,files}.mts, devices doing whatever comes, by a seed
npm run test:link      # a note shared through a link (1.1): made, listed, read live by guests built from the page's code, a second link's rotation, revoked, expired, the token's scope, a link nobody recorded, the page's headers; a link that edits, carets both ways with their marks, a reader's forged push refused, an expired link revoked by the owner's other device; a note's pictures; a shared folder through a link: read, edited, notes created and renamed, its picture, the token's reach, revoked, expired, ended with the share; offline: the guest's rooms in fake-indexeddb, opened with no network, typed offline and sent later, a log not the one kept held, an ended link's unsent changes, a folder's note sent unopened, the service worker served; the pictures a print waits for — in-process server
npm run test:backup    # the backup server's run with real devices and a real restic — in-process server
                       # restic on the PATH or named by MYCEL_RESTIC (where it lies here: docs/PROGRESS.md)
npm run test:server-backup # the whole sync server backed up and restored, with both command lines, real devices and a real restic: connecting, the key's reach, backups while devices write, a copy damaged, the schedule, a loss that forgets nothing, restored on the same server, on an empty one and by restic alone, a restore incomplete or cut off — in-process servers
npm run e2e:server-backup # the same on a real host over ssh, with the published images and devices on this machine; not in CI.
                       # MYCEL_E2E_SSH, _DIR and _URL name a test installation that it sets back to a backup - never one anyone uses
npm run bench          # what a first sync, a restart, typing and a catch-up cost (docs/PERFORMANCE.md) — servers of its own
# needs a server that lets tests create accounts:
npm run test:socket    # the encrypted transport, two devices of one account; a network gone without a word (a proxy that swallows everything) noticed and connected again
npm run test:vault     # three devices + a collaborator: accounts, DocStore, binding, sharing, attachments, files Android reports as empty held
npm run test:folders   # a shared folder: its owner, a writer and a reader, devices of each
```

The end-to-end tests share their devices through `scripts/harness.mts`, which runs the
plugin's own `SyncSession` (0.9.16): every part of the sync and everything between them is
built, wired and taken down there, for the plugin and the tests alike. What differs is only
the host (`SyncHost`) - storage, timings, and the person answering. Wire a new part in
`SyncSession`, never in `main.ts` or the harness: the two copies there had drifted apart.
The harness's plugin folder is the real one, `.obsidian/plugins/mycel`, and everything gets the
adapter behind the gate (`PLUGIN_DIR`, `Device.pluginAdapter`): a folder `plugin` outside
`.obsidian` let a walk the gate refuses pass every suite and fail on every device (0.9.20).
And every vault of the harness has Android's fault (1.1.8, invariant 37; `ANDROID_FAULTS`, the fake vault's
`androidFaults`): one file in twenty written new, chosen by device, path and how often it was made, reads as empty until
written over - far more often than on a phone, so that whatever the plugin writes meets it in every run, whoever added
the write. `MYCEL_ANDROID_EMPTY=0` turns it off, a share turns it up; `offlineReplace` and `heal` let a test hold one.
`MYCEL_HELD_OPEN=2` runs a suite with notes let go all the time (1.1.10).
`test:recovery` starts the server in-process (`startServer` in
`server/src/server.ts`) so it can stop it, take its data away or restore an old
copy, and start it again on the same port.

`test:vault` runs the real sync layer against `scripts/stubs/fake-vault.ts`: an
in-memory vault and a Markdown view that save the way Obsidian does (text taken
first, written a moment later, periodically while typing) and reload wholesale
when something else writes the file. That model is what makes the doubling bug
reproducible; a fake that saves instantly passes with the bug in place. `obsidian`
is replaced through `paths` in `scripts/tsconfig.json`.

**Still only verifiable on a device:** `editorInfoField` and the real timing of
Obsidian's saves and reloads, IndexedDB, `requestUrl` (binary bodies too, on
mobile), `localStorage`, the modals and the settings tab, Obsidian's binary
file events and link resolution, memory with large files on a phone, the QR code
scanned by an authenticator app and the `otpauth://` link opening one, the Time
Machine on screen (the timeline and its wave, the bar, the overview, the windows, the
explorer and the editors showing the past, the editor's marks in live preview, Obsidian's
own writes with a modification time; and since 0.8.15 the editors read-only in
Obsidian's own editor, the explorer's guard against Obsidian's handlers, the tab going
back, the editors moved aside for the bar and the timeline; and since 0.8.16 the bar at the
top of a locked note's editor in Obsidian's own editor), the notification center, its bell,
its tabs and its buttons; since 0.9.11 the marks of someone else's links in Obsidian's editor
and reading view, and opening them - Obsidian calling `workspace.openLinkText` for every
way a link is opened is assumed, not tested; since 0.9.19 the joining window, and Obsidian's
trash reporting each file it takes as a delete (`SyncSession.leaving` relies on it); since 0.9.22
the marks of notes to look at in Obsidian's file explorer (its `data-path` attributes); since 0.9.23 the
merge window's layout on a desktop and on a phone (its workings are tested in jsdom, `test:sync`; since
0.9.26 its rows were looked at in a browser, rendered with the real stylesheet but not Obsidian's, and
copying a selection from one version relies on Obsidian's window passing its `copy` event on); since 0.9.24 the windows of
a vault deleted on the server, and IndexedDB listing its databases for clearing them; since 0.9.26 the setup
guide's live comparison; since 0.9.30 the disconnect window, and Obsidian's local storage keeping a vault's entries
under names that end in what the plugin gave them (`forgetSecrets` relies on it; Obsidian documents no format);
since 0.9.32 dragging lines in the merge window in Obsidian's own window and with a finger on a phone, where
the lines both have show no numbers (in jsdom the hit test is told what lies under the pointer; a headless Edge
driven over the DevTools protocol showed it with a real mouse and a finger, but made no click from a tap); since 0.9.33
*Overwrite the server with this vault* in the joining window and its second question, the windows of a backup on this
device alone, and *Undo in the Time Machine…* landing at the moment before; since 0.9.40 the card of a vault deleted on
the server and the log in the settings; since 1.0.0 remote carets and selections in their colours and the Time Machine's
tooltip beside its bar, now drawn from the stylesheet; since 1.0.1 the file explorer's marks from a constructed stylesheet
(`RuleSheet`, `document.adoptedStyleSheets`); since 1.0.3 *Share via link…* and its QR code (since 1.0.14 "Anyone with the link" in *Share…*, below the contacts as
tiles, picked by click and by keyboard - looked at in a headless Edge), and the link's page on a
phone and behind a reverse proxy (in a headless Edge on the laptop it was looked at); since 1.0.4 a guest's caret in Obsidian's
editor, and the page asking before it closes; since 1.0.10 the folder's links in its access window, *Show its pictures*,
and the page offline on a phone and behind a reverse proxy (the folder's page, and offline with the network switched off,
were looked at in a headless Edge); since 1.0.11 printing and downloading a note on a phone (looked at in a headless Edge); since 1.0.16 the page's menu on a phone, and its notice of a new
build after a real update of the server (both looked at in a headless Edge, the notice with builds swapped under it); since 1.0.17
the page's live preview, its modes and formulas, and the explorer and its drawer on a phone (looked at in a headless Edge, light and dark;
the preview's workings tested in jsdom, `test:sync`); since 1.0.18 the Shared tab in the settings (what it lists tested with real
shares, `test:folders` and `test:link`); since 1.0.12 the
installers with a real Docker (run with a stand-in for `docker` that logs its calls); since 1.0.6 the list of files that stay on the device in the settings, and since 1.0.8 its exclusions, folded; since 1.0.9
WebKit closing the databases under Obsidian in the background (sent a `close` event or not), the sync started anew and its
notice, and the window *Mycel stopped syncing*; since 1.1.21 Obsidian's `trashFile` refusing a file a program has open (M3's fix relies on its throwing); since 1.1.20 a folder renamed by its letters' case alone, on Windows, macOS and a phone; since 1.0.7 the window of moves nobody saw (its card about a shared folder, 1.1.18,
looked at in a headless Chrome), its *View*
of two notes or pictures, the joining window's moved pairs, and the times in "Compare versions" (their workings are tested in
jsdom, `test:sync`); since 0.9.45 the window asking about a contact's new keys, and the notice of a note
moved into a folder that waits; since 0.9.41 a contact's mark and *New friend code* in Contacts, the orange
cloud and share mark, Obsidian's window firing `online` and `offline`, and a connection's liveness over a real network
gone, a laptop asleep and a phone in the background (in `test:socket` a proxy swallows everything instead).

## Gotchas

- **Node 22+ required.** jsdom 30 does not support Node 20, and Node 20 is EOL.
  CI builds on 24, which is also the development baseline. Node's own
  `WebSocket` and WebCrypto are what the tests use.
- **TypeScript 5.9 types `Uint8Array` by its buffer.** WebCrypto wants
  `Uint8Array<ArrayBuffer>` (`Bytes` in `shared/crypto`); Yjs and lib0 hand out
  `Uint8Array<ArrayBufferLike>`. Convert with `bytes()`.
- **`shared/crypto` is not in the package index.** The server compiles the
  shared sources without DOM types and never encrypts a note; import it as
  `@mycel/shared/crypto`. Its command line alone imports it, for the session with a backup server
  (`backupLink.ts`; `webcrypto.d.ts` names the one type missing).
- **Never add the editor extension with `StateEffect.appendConfig`.** Obsidian
  drops such extensions whenever it rebuilds the EditorState (file switch inside
  a leaf, edit/preview toggle), and re-attaching from workspace events while it
  was still laying out crashed CodeMirror and opened fallback panes. Use
  `registerEditorExtension`. The binding still compares the note on every update
  and lets go when it changes — otherwise a file switch pushes the next note's
  text into the shared room.
- **There is no Docker on the development machine.** The images are only ever
  built in CI: the `docker` job in `build.yml` runs after the tests, on `main`
  and a release tag only, starts the image once (health check, `invite` through the CLI) and
  publishes it to `ghcr.io/johnnyjack123/mycel-server` - `edge` from `main`, `latest` from a release. A broken
  `Dockerfile` shows up there and nowhere earlier. The `docker-backup` job builds
  and starts `Dockerfile.backup` on every push (restic runs, an invitation is made
  and kept, ssh is there for `sftp:`, restic makes a repository through rclone, the
  server survives an unreachable sync server, takes over its three bind-mounted
  folders when they are not its own - and `rclone config` through `docker exec`
  leaves its file to user 1000 -, and registers its invitations at a real sync
  server) and publishes
  `mycel-backup` alike, from `main` and a release only. Every Dockerfile copies every
  workspace's `package.json` before `npm ci`.
- **Both images start as root and drop to `PUID`:`PGID` (1000:1000)** in
  `docker/entrypoint.sh`, after handing their data folder to that user - a
  bind-mounted folder Docker made is root's. `docker exec` bypasses the entrypoint
  and runs as root, so the `bin/*.mjs` wrappers drop to the same user themselves: a
  file the CLI wrote as root (`accounts.json`, an invitation) could not be written or
  read by the running server afterwards. Never put `USER` back into a Dockerfile.
  Both compose files drop every capability but `CHOWN`, `DAC_OVERRIDE`, `FOWNER`, `SETUID` and
  `SETGID` and set `no-new-privileges` (0.9.34); CI's smoke runs start the images so. Whatever
  the start needs besides must be added to both, or the image fails on every host that took the
  compose file over.
- **A name is taken by its letters regardless of case and composition** (0.9.34, `pathKey`):
  `plan.md` beside `Plan.md` is one file on Windows, macOS and most phones, while Obsidian looks
  paths up by their letters. Every search for a free name asks `vaultHolds`/`pathTaken`
  (`sync/vaultPaths.ts`, the indexes), never `getAbstractFileByPath` alone, and a note or file
  the index has at such a name is not created from the server.
- **restic for `test:backup`** is pinned (0.19.1, CI checks its checksum, and so
  does `Dockerfile.backup` per architecture). On the development machine it lies
  outside the repository; `docs/PROGRESS.md` says where. rclone is pinned the same
  way in `Dockerfile.backup` (1.75.1) and runs only in the image.
- **`main.js` is CommonJS inside a `"type": "module"` package.** Obsidian
  evaluates it itself; Node needs a `.cjs` copy (see `load-selftest.mjs`).
- **Never let one of Obsidian's components reach a promise.** `Setting`, `ButtonComponent` and every other component
  have a `then(cb)` that calls `cb(this)`, for chaining - so to JavaScript each is a thenable. Returned from a `.then`
  callback or an async function, awaited, or handed to `resolve`, it resolves itself with itself in a microtask,
  forever: Obsidian froze whole, nothing drawn and nothing clickable, when the Shared tab's `(access) => row.setDesc(…)`
  returned its row (1.0.18). TypeScript says nothing; `scripts/thenable-check.mjs` does, in the plugin's `typecheck`.
  The test stubs' components chain the same way.
- **Never put raw control characters in source.** A NUL sentinel in the glob
  matcher survived two rewrites unnoticed, and a byte order mark written as its
  `\u` escape in an edit landed as the invisible character itself. Write such characters by code
  (`0xfeff`, `String.fromCharCode`). To look for them, read the files with Node:
  `grep -P` in Git Bash has no UTF-8 locale and fails, which with `2>/dev/null`
  looks exactly like "nothing found".
- **Never rely on removing a folder.** A cloud client in the vault - Google Drive for desktop
  on a Windows PC - set the read-only attribute on every folder about seven seconds after it
  appeared; Windows then refuses to remove the folder (EPERM) while its files go, and Obsidian's
  recursive `rmdir` took about eleven seconds per try to say so. Empty a folder of the plugin's
  with `emptyFolder` (`pluginFolder.ts`), never retry a folder, and never wait for clearing on
  the way to the sync or the Time Machine (0.9.28). `untilFree` is for files only.
- **`MYCEL_JWT_SECRET` needs 32 characters**, or the server does not start (0.9.8);
  unset, it makes one in its data folder (`jwt-secret`). Every test that sets one sets
  a long one. Behind a reverse proxy, `MYCEL_TRUST_PROXY` names it - unset, every
  request seems to come from the proxy, and the sign-in throttle blocks everyone at once.
- **The link page's policy allows no inline style** (`style-src 'self'`, `server/src/webapp.ts`). CodeMirror writes its
  styles into a `<style>` element in a document, which the policy refuses without a word in the page - only the
  console says so, and the editor merely looks a little off. It therefore lives in a shadow root (`NoteView`), where
  CodeMirror uses a constructed stylesheet; the page's stylesheet is copied into one there too and adopted in front of
  CodeMirror's (`adoptPageStyles`; a `<link>` there, as before 1.1.1, the directory's review refuses), so a rule of
  ours must outweigh CodeMirror's to win. Every file the page loads is in the server's fixed list.
  Look at the page in a headless Edge after changing it (as in `docs/CHANGELOG.md`, 1.0.3): jsdom applies no policy.
  The page needs a secure address too: over plain http to another computer a browser has no `crypto.subtle`, and
  every link failed with "reading 'importKey'" (1.0.13). `localhost` is secure; the laptop's own name is not - which
  is how to see the page's message for it.
- **A server setting is named in three places** (1.0.12): the installer (`install/server.sh` or `backup.sh`: its
  `SETTINGS` list and an `ask_`/`write_` pair), the compose file, and `docs/server.env` or `docs/backup.env`.
  `scripts/settings.mjs check` (build job) fails when one is missing. Run again, an installer asks every installation
  only about the settings its `.env` lacks; a release's notes list the samples' keys new since the release before
  (`settings.mjs notes`, the publish job), so a setting missing from its sample would never be announced. The image's
  tag is a setting too (`MYCEL_TAG`, `MYCEL_BACKUP_TAG`).
- **Android reports a file just made as empty, now and then** (1.1.7; invariant 37 since 1.1.8): on a phone's shared
  storage a file just created can show a size of 0 - and read as empty - for minutes or hours, about one in twenty to one
  in a thousand depending on the phone, while one written over comes out whole (Obsidian's forum, 2025 and 2026; a vault
  in Obsidian's app storage is spared, by two reports). The copy before connecting failed on it on a phone (1.1.7). Never
  write around the gate, which writes such a file again, and never take a file read as empty for an edit without asking
  `EmptyReads`.
- **A phone stacks a setting's name and control in a column**: a flex basis given there in a length is a height (the
  setup guide's fields stood 14em below their names, 1.1.7), and a row of buttons does not wrap unless told to
  (`mycel-wrap-buttons`). Nothing but a phone shows it: the user's iPad and computers showed none of it.
- **Windows refuses to rename over a file anything has open**, if only to read it. `writeDurable` tries again for two
  seconds (1.1.2): under `npm run start:server` there, `mycel …` writing while a request read the same file failed.
- **Every WebSocket the server accepts has an `error` listener** (`heard` in
  `server.ts`): one without took the whole process down on a single malformed message,
  from anyone (the relay takes backup servers without a token).
- **A device's token travels as a WebSocket subprotocol** (`socketProtocols`,
  `mycel.token.<jwt>`), never in the URL, which every reverse proxy logs (0.9.9). The
  server answers with `mycel` alone and still reads a URL token from older plugins.
- **`MYCEL_QUOTA_MB` covers rooms too** (0.9.9): `RoomHub.usageOf` counts an account's
  rooms from the disk now and then and adds what was written since; a push past it is
  answered `full`, a new room `denied full` - neither final, the device keeps what it wrote.
- **A backup task's cloud location never reaches the backup server's own network**
  (`backup/src/network.ts`, checked in `Restic.run` before every start), unless
  `MYCEL_BACKUP_ALLOW_HOSTS` names the host.
- **The server reads the `.env` in the repository root** (`loadEnvFile`), for
  npm and the CLI alike; compose reads the same file. Shell variables win, so a
  local `.env` cannot redirect the self-tests. Writing `.env*` is blocked by a
  permission rule — the user creates it.
- **Never test on port 1234 and never delete `packages/server/data/`.** That is
  the user's server and the user's data. Assuming otherwise has, three times,
  meant killing their server, wiping its data while it ran, and writing test
  rooms into it — and because `npm run start:server` then fails with
  `EADDRINUSE` while the tests happily keep going, it looks like everything
  passed. (The user once asked for their test data to be wiped; that was a
  one-off, not a licence.)

  Always use a separate port and a scratch data directory, with registration
  open so the tests can create accounts:

  ```bash
  PORT=1235 MYCEL_REGISTRATION=open MYCEL_DATA_DIR="$TMPDIR/oc-test-data" npm run start:server
  npm run test:vault -- ws://localhost:1235
  ```

  (No `MYCEL_JWT_SECRET` needed there: the server makes one in its scratch folder.)

  Check the server log for `EADDRINUSE` before trusting a green run, and stop
  it afterwards with PowerShell — `pkill` from Git Bash does not kill Windows
  processes:

  ```powershell
  Get-NetTCPConnection -LocalPort 1235 -State Listen -ErrorAction SilentlyContinue |
    ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
  ```

## Phase 3

Built: surviving a server that lost or rolled back data, accounts without
names, contacts by one-time friend code, forking a share with its history,
removing accounts, the trash. Specified in **`docs/PHASE3.md`**, which also
names what is known and left for later (signatures per author).

## Not built yet

In the order of the roadmap (Conventions); what goes into 0.8 and 0.9 besides
is listed in `docs/PROGRESS.md`, "Roadmap". (Recovery codes and 2FA: built in
0.6, `docs/PHASE5.md`.)

**Syncing plugins and their settings (not for now, the user, 2026-12-16).** Not through the
CRDT: a plugin's `data.json` is JSON, not text two people edit, many plugins
rewrite it on every start (ping-pong between devices), a merge of two edits
can be invalid JSON, and some of it is per device (paths, window state, our
own token). Instead snapshots with an explicit source: "take the plugins and
settings of *this* device" uploads them encrypted; another device shows what
differs and applies it on request, after a backup of its own. Per plugin
opt-in, this plugin's own `data.json` never included, plugin code and its
settings only together (a `data.json` for another version can break it). An
edit on two devices before either applied the other's is then a choice
between two snapshots, never a merge.

## Conventions

- Commit messages, comments, identifiers and docs in English; the user writes German. **Every answer to the user in the
  chat is in German** (the user, 2026-12-04).
- Conventional Commits, `Co-Authored-By` trailer — see the `git-flow` skill.
- **Push right after every commit** — the user asked for that (2026-09-27);
  it replaces "never push without being asked" for this repository.
- **A branch per milestone or larger feature, merged when it is done** — the
  user asked for that (2026-10-14). Start it from `main` without asking
  (`feat/<name>`, e.g. `feat/backup-api`). Once the feature is done - built,
  every test and CI green, the docs current - merge it into `main` without being
  asked (`git merge --no-ff`, pushed) and watch the CI run on `main`: only there
  are the Docker image and the `latest-build` release built, so a broken
  `Dockerfile` shows up nowhere else. Fixes found afterwards, and other small
  fixes, go straight to `main` or on a short `fix/<name>` branch. Everything up to
  0.6.8 was built on one branch, `feat/accounts`, and reached `main` only then.
- Comments explain *why*, never narrate *what*.
- **A button that waits for the server or the disk runs its work through `busy`**
  (`src/busy.ts`): greyed out and spinning at once, no second click. Without it a
  click that waited looked like one that went nowhere (asked for by the user).
- **Every change the user installs gets a new version**, so the version
  Obsidian shows tells whether a device is current. One version for
  everything: the plugin's `manifest.json`, `versions.json` (plus its entry), and every
  `package.json` via `npm version <v> --workspaces --include-workspace-root
  --no-git-tag-version`; `test:load` fails when they differ. A fix is a patch
  (`0.4.1`), a milestone below the minor:

  | Version | Milestone |
  |---|---|
  | 0.1 | Phase 1: vault sync (before versions were kept) |
  | 0.2 | Phase 2: accounts, end-to-end encryption, sharing |
  | 0.3 | Phase 3: surviving the server, accounts without names, contacts, forks, trash |
  | 0.4 | the first device run: comparing versions, the log, the note cloud, menus |
  | 0.5 | attachments, in an encrypted blob store |
  | 0.6 | recovery codes and 2FA |
  | 0.7 | the backup server (`docs/PHASE6.md`) |
  | 0.8 | sharing a folder, and the small fixes listed for it in `docs/PROGRESS.md`; then the Time Machine (`docs/TIMEMACHINE.md`, the user, 2026-10-25) |
  | 0.9 | hardening and a security audit: signatures per author, every note live, durable writes on the server (fsync before the ack, a lock against the admin CLI), a clean slate, replacing every key, a name without "Obsidian" (Mycel); the audit by a separate agent once all of it is built |
  | 1.0.0 | all of the above done and verified on devices |
  | 1.1 | sharing a note or folder through a link, opened in a browser (`docs/PHASE9.md`) |
  | 1.2 | the operator's backup of the whole sync server (`docs/SERVERBACKUP.md`), merging a canvas |
  | later | syncing plugins and their settings (moved back by the user, 2026-10-14) |
- **An audit before every new minor or major version** (the user, 2026-11-29). Before the
  first version of a new minor or major (`0.10.0`, `1.0.0`, `1.1.0`) reaches `main`, a fresh
  agent audits everything changed since the last audit, for security and for data loss:
  `git diff $(git describe --tags --abbrev=0 --match 'audit-*') HEAD`. It is briefed from
  `docs/AUDIT-BRIEF.md`, works in a worktree of its own, and writes `docs/AUDIT<N>.md`
  and a reproduction per finding under `packages/*/scripts/audit<N>/`. The commit it ran on
  is tagged `audit-<N>` and pushed - the commit audited, not the one fixed: fixes are new
  code, and the next audit reads them (the second audit found most of its findings in code
  added after the first). Its findings are fixed before the version is merged, and what is
  left is accepted in the report with its reason. **Round after round** (the user, the same day):
  an audit that finds anything above low has its fixes audited again - the diff since its own
  tag -, until one finds nothing above low; that one's low findings are fixed without another
  round, and the next minor's audit reads those fixes. **What starts another round** (the user,
  2026-11-29, after the fifth): a finding that loses data or stops the sync with no attacker at all,
  or that one attacker can use alone. A medium one that needs a malicious server *and* a second
  party (a contact, a member) or a narrow timing is fixed, or accepted in the report with its reason,
  without another round - such findings grew ever more special and would not have stopped coming. For 1.2.0 the rounds
  end with the twenty-second (the user, 2026-12-30), narrowed to two questions: after it only what loses data for good, stops the
  sync or shows a note to someone it is not for is fixed before the release, the rest in a patch after it.
  The repository is public and every commit
  is pushed: the report and its reproductions are committed together with their fixes,
  never before, and become `npm run test:audit<N>` in CI.
- **Obsidian's community directory reviews every release** with its ESLint and Stylelint rulesets over the whole
  repository, and an error keeps the plugin from being installed (1.0.1). **`npm run lint:obsidian` runs the same review**
  (1.0.20, `scripts/obsidian-review/`, the scanner's configuration copied from `obsidianmd/obsidian-workflows`; its tools
  once with `npm ci --prefix scripts/obsidian-review`) - twice, with the newest `eslint-plugin-obsidianmd` and with 0.5.0,
  whose stricter rules the directory still applied to 1.1.0 (1.1.1) -, and CI fails on any error and any warning its `run.mjs` does not
  accept with a reason. Comments turning a rule off are refused by the scanner itself (`no-restricted-disable`): fix the
  code. Never a `<style>` element - rules made at run time go through `RuleSheet` -, no style set to a fixed value from
  code (a class, or `setCssProps`), no API newer than `minAppVersion` (1.13.1 since 1.1.9, the plugin's own
  manifest's; `obsidian` is pinned to those typings, and each API's `@since` is in `obsidian.d.ts`) unless behind
  `requireApiVersion` (`destructive` in `buttons.ts` for a button that
  deletes or overwrites, never `setWarning`), no `fetch` in `src/` (the tests' client is `scripts/fetch-http.mts`),
  `window.setTimeout` and the like in the plugin, whatever the servers use of Node - its timers too - imported from
  `@mycel/shared/builtins`, the one file that names Node's modules (1.2.0; the review warns about each place), and `print`
  for a server's output, not `console.log`.
- **A release only from a minor version** (`1.1.0`; the user, 2026-12-06): what lies between is developed on `main` -
  each patch a version the user installs from the `latest-build` pre-release, the server's images as `edge` - and reaches
  nobody else. A release is the tag `x.y.0`: CI publishes the plugin's release, which Obsidian installs, and the images as
  `latest`, `x.y.z` and `x.y`; no other tag makes a release (`build.yml` takes `[0-9]+.[0-9]+.0` alone). It follows the
  audit before the minor. Obsidian reads the repository's root to know what to install and fetches that release, so the
  root's `manifest.json` and `versions.json` change only for a release: the manifest copied from the plugin's, and the
  release's entry added to the root's `versions.json`, which lists releases alone (`test:load` checks the root names no
  newer version than the plugin, and CI that a release tag, both manifests and the root's `versions.json` agree). Push
  the tag on the release branch's last commit, and merge only once the release is out: merged first, Obsidian would
  offer a version whose release does not exist yet. 1.0.1 was the review's fix, before this rule; 1.1.1 the exception to
  it (the user, 2026-12-15), named in `build.yml`.
- **No release tag before the directory's own preview scan of the release branch shows no error** (the user, 2026-12-15).
  The user runs it: the entry on community.obsidian.md, *Review branch*, the branch's name, *Run preview scan*. An error
  takes the whole plugin out of the directory, the version before included: 1.1.0 was out of Obsidian's list 90 minutes
  after its release. `npm run lint:obsidian` does not replace it - which rules the directory runs is not published, and
  its 0 errors for 1.1.0 were wrong.
- **Rebuild after anything that swaps the sources.** A bundle built during a
  `git stash` check held the older settings screen and went to the user as
  the new one; `test:load` now fails when a source is newer than `main.js`.
