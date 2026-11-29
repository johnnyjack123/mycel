# Third audit (0.9.34 before 1.0.0, 2026-11-29)

An adversarial review of what changed since the second audit: `git diff 75b73f4 1470050` - the
second audit's fixes (0.9.33) and the patch after them (0.9.34), about 1250 lines in 44 files under
`packages/*/src`, plus the compose files, `docker/` and CI. Every fix was asked three things: is it
complete, can its check be bypassed with input it does not expect, and does it break legitimate use.
Done in a worktree of its own (branch `worktree-agent-a72f27c1d59839ddc`); nothing under `src/` was
changed. Every reproduction is a script of its own:

```
packages/plugin/scripts/audit3/*.mts   real devices (harness.mts) against an in-process server
packages/server/scripts/audit3/*.mts   the server's room layer, in-process
packages/backup/scripts/audit3/*.mts   the backup server's own functions
```

Run a plugin one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit3/<name>.mts`,
a server or backup one with `cd packages/<server|backup> && npx tsx scripts/audit3/<name>.mts`. As in
audit 2, each prints `FAIL` where the attack works and `EXPECTED SAFE` names what a fixed build must do.
`npm run test:audit2` was run on this commit: every attack of the second audit is still refused (13; the
restic injection skipped without `MYCEL_RESTIC`).

Status: **reproduced** - run, the attack seen working; **reasoned** - traced in the code, not run;
**suspected** - depends on behaviour outside the code (Obsidian, a file system).

Attackers as in `docs/AUDIT.md` and `docs/AUDIT2.md`: *anyone*, an *account*, a *contact*, a *member*
(reader or writer) of a share or a shared folder, the *server*, a *paired* person (backup server) - and
*no attacker at all* where ordinary use loses or corrupts data.

## What became of it (0.9.35, branch `fix/audit3`, 2026-11-29)

The user: every finding fixed, the small ones too. The audited commit is tagged `audit-3` (1470050). Each
reproduction ends without a `FAIL` now; together they are `npm run test:audit3` (`scripts/test-audit.mjs 3`),
in CI after the second audit's. Where a script asserted the attack's old outcome, it was turned into the
check the fix must pass - the question asked (H4), the renewal after confirming (M3), the exported rule
(M2) -, and the reasoned findings got scripts of their own (L4, L6, L7, L8). The new scripts of L4, L6 and L7
were run once against the code before their fix and seen failing; the audit's own scripts failed before it, as
written below; L8's and L9's checks were not run against the old code.

| # | Fixed how | Checked by |
|---|---|---|
| H1 | `lastEpoch` comes from frames alone - a snapshot's epoch is the key it is sealed under, no place in the log - and an ack raises it by the epoch the acknowledged frame went under. A cursor 0.9.33 or 0.9.34 left past epoch 0 reads its log again from the start, once (`framesOnly`), and a note's recorded place from before rests no more: the first start opens every note once. | `snapshot-epoch-drops-frames.mts`, with the migration |
| H2 | The note's folder comes from this vault's index (`KeyRing.indexFolder`), for the folder role and the rotation's tie; a server naming another stops the replacement with nothing changed. | `replace-keys-folder-fallback.mts` |
| H3 | An item no key opens keeps its bytes in the rewrite: unreadable before and after, nothing emptied should the tie be wrong, nothing to stop at (the `proven` rule went). | `replace-keys-unproven-epoch.mts` |
| H4 | A note or file a scan finds - no event said it was made here - takes an id of the vault's own and is asked about (`askMoveIn`), as one moved in is; `syncFile(file, found)`, `LocalChange.found`. | `private-note-into-folder.mts` |
| M1 | `(\..*)?`; ordinary names beginning with those letters in `test:security`. | `device-name-regex.mts` |
| M2 | Unreadable notes are measured against the fewest of the week's runs that held nothing back (`unreadableReference`), one rule for the run and its checks (`decideRetention`); 0.9.34's single count starts the week's. | `unreadable-ratchet.mts`, `test:backup` |
| M3 | A contact marked replaced gets nothing sealed anew - neither past epochs nor the next one; the server lets a rewrite leave such a holder out, their old keys opening nothing written anew, and `renewFor` seals to them once confirmed. | `replace-keys-to-replaced-contact.mts`, confirming and reading on |
| L1 | A device keeps the highest epoch it has proof of - a key sealed under its owner's signature, a frame or snapshot whose signature held (`provenEpoch`) -, and an epoch the server names raises the floor at most a jump past it, so the owner can always move past the floor. `MAX_EPOCH_JUMP` is shared by server and plugin. | `epoch-floor-from-caughtup.mts` |
| L2 | The server's health names its time; the trash pass goes by the earlier of the two clocks. | `clock-ahead-purge.mts` (the server's time given apart: it runs in the same process) |
| L3 | A folder's writer takes back a room squatted by a reader (or former member) of that folder although written into, while nobody else reaches it - no member, no folder with members of its own - and never a room the writer once reached. A stranger's room, or one others reach, stays. | `folder-id-squat.mts`, with both counter-checks |
| L4 | What only the server has but a file here has the name of but for its case is `clashing`: left on the server, named apart in the joining window. | `overwrite-case-clash.mts` (new) |
| L5 | `pathKey` folds each letter through its capital where that is one letter: `ſ`, `ς`, `µ`, `ı`; `ß` stays apart from `ss`. | `audit2/case-only-collision.mts` |
| L6 | Claims that are no object are passed over (`isClaim`) everywhere the map is read. | `null-link-claim.mts` (new) |
| L7 | Every signed frame of someone else's found in one of this account's rooms marks it written (`KeyRing.onOthersWrote`, `AccountSettings.markWritten`) - read again by H1's migration where a writer was removed. | `others-wrote-unrecorded.mts` (new) |
| L8 | A task's check gives up after two minutes, restic killed (`Restic.run`'s `timeoutMs`). | `backup/…/check-never-answers.mts` (new, needs `MYCEL_RESTIC`) |
| L9 | The deleted vaults are read before the server listens, and a sweep leaves a deletion or restore made while it read its list as it was left. | `test:rooms` |

**Known and left.** A malicious server that stores a removed member's frame of an old epoch right after a
snapshot, before anyone wrote under the new one, has it applied by a device reading from zero (H1's price: a
snapshot no longer says where the log stands); an honest server never stores such a frame. A reader who
squats a folder note's id inside a folder of their own shared with an accomplice keeps it (L3): the server
cannot tell such a room from a legitimate one others reach. `pathKey` folds what one system keeps apart -
NFC and NFD on NTFS - on the safe side: such a name is left on the server, never written over.

## Summary

| # | Severity | Where | Who | What | Status |
|---|---|---|---|---|---|
| H1 | high | plugin (0.9.33, M10) | - | Honest frames after a compaction snapshot are dropped: a new or returning device misses text for good, and merging it back duplicates lines everywhere | reproduced |
| H2 | high | plugin (0.9.33, H1) | server + a member of any shared folder | *Replace all keys* takes a holder's role from the folder the server names: a private note's keys sealed to a folder member | reproduced |
| H3 | high | plugin (0.9.33, H4) | writer | An epoch whose only item is a writer's garbage frame stops *Replace all keys* for good - and all sync | reproduced |
| H4 | high | plugin (H3's other half) | contact, or chance | A file in an accepted writable folder's place that a start's scan finds is shared into that folder unasked | reproduced |
| M1 | medium | shared (0.9.33, L10) | - | `portablePathProblem` refuses every name *beginning* with con, prn, aux, nul, comN, lptN: `Contacts.md`, `Concepts/` never reach a shared folder's members | reproduced |
| M2 | medium | backup (0.9.34, M6) | server | "More unreadable" compares with the last run only: nine more per run are never held, and the retention wears every good backup away | reproduced (decision rule) |
| M3 | medium | plugin (0.9.33/34, H1/M11) | server + thief of a contact's keys | *Replace all keys* seals to a contact this account knows replaced their keys, and certifies their old signing key | reproduced |
| L1 | low | plugin (0.9.33, L10) | server | The epoch floor still rises with any epoch the server names in `caughtUp`/`rekey`: a note blocked for good on every device | reproduced |
| L2 | low | plugin (0.9.33, L1) | - | A purging device whose clock moves ahead after it saw a delete purges it from the server at once | reproduced |
| L3 | low | server (0.9.33, L3) | folder reader | L3's take-back is bypassed by one push, or by making the room in a folder of one's own | reproduced |
| L4 | low | plugin (0.9.34, L10 + M1) | - | *Overwrite the server* deletes everywhere what this device leaves on the server for a case clash | reasoned |
| L5 | low | shared (0.9.34, L10) | writer | `pathKey` (lower case + NFC) misses foldings NTFS and APFS make (`ſ`, `ς`, `µ`, `ı`) and folds what NTFS and ext4 keep apart | suspected |
| L6 | low | plugin (L2's other half) | writer | A `null` link claim still stops `LinkClaims.settle` for that note on every device | reasoned |
| L7 | low | plugin (0.9.33, H2) | writer | "Others may have written" knows nothing of writers through a folder the note left, nor of writers removed before 0.9.33 | reasoned |
| L8 | low | backup (0.9.34, L8) | paired | Task checks run one at a time with no timeout: one location that never answers blocks every later check | reasoned |
| L9 | low | server (0.9.34, L9) | - | The sweep's list read before a restore closes the restored vault and denies its owner until the next sweep; nothing is denied until the first sweep after a start | reasoned |

---

## High

### H1 - honest frames after a compaction snapshot are dropped (M10's fix)

- **Where:** `packages/plugin/src/sync/VaultSocket.ts:912` (`applySnapshot` raises `cursor.lastEpoch`
  to the snapshot's epoch), `:831` (`applyFrame` drops every frame below it), `:639` (an ack raises it to
  `cursor.epoch`); `packages/plugin/src/sync/Compactor.ts:109` (the snapshot is made "under the current
  epoch", `log.epoch`).
- **How:** a log's frames are in non-decreasing epoch order, but its snapshot is not part of that order:
  the owner's compactor folds frames older than the retention into a snapshot under the room's *current*
  epoch, and the frames younger than the retention that stay after it may be of earlier epochs. Any
  rotation within the retention leaves exactly that log - a revoke, a role changed (`Sharing.setRole`), a
  contact renewed (`renewFor`), a shared folder's epoch moving with all its notes, *Replace all keys* where
  others write, `catchUpEpoch`. A device that reads such a room from before the snapshot applies the
  snapshot, sets `lastEpoch` to its epoch, and drops every older-epoch frame after it - for good, since
  `lastSeq` moves past them - and every later change built on them waits in Yjs for them forever. Audit 2
  wrote the fix as "drop a frame whose epoch is below the highest *frame* epoch already applied (snapshots
  aside)"; the snapshot is what the implementation took in.
- **Who reads from before the snapshot:** every new device; every device after *Disconnect this vault*;
  every device away longer than the retention; every room held after a server lost data (invariant 19
  reads it from zero, `lastEpoch = 0` then the snapshot); a member given the note with history. Retention
  defaults to 30 days, so every vault older than that with a rotation in the last month qualifies. (Sharing
  *without* history hides it while the member's starting snapshot is the newest one; it goes when they do.)
- **Impact:** silent corruption. The note on that device lacks text, its file is written so, and nothing
  that changes later reaches it. Worse, it travels: the device that merges its own complete file against
  the partial note - joining with "merge" or *Overwrite the server* (invariant 34), a recovery merge - sends
  the missing lines as new text, and every other device then holds them twice (the joining window calls it
  "1 different, stay"). The same holds for a shared folder's own room: its document misses entries, and
  `FolderIndex.holds` then keeps those notes from ever following a rename or delete there.
- **Reproduction:** `packages/plugin/scripts/audit3/snapshot-epoch-drops-frames.mts` - a note written,
  shared with history, written, the contact revoked (epoch 1), written, compacted at a cut-off: the log is
  `snapshot #1 @1, #2 @0, #3 @1`. A new device of the owner has `"line one…\n"` only (`frame #2 is of epoch
  0, which the room had left for 1; dropped`) and never receives line four; the owner's laptop, disconnected
  and joining again with "merge", turns the owner's note into lines two to four twice. **Reproduced.**
- **Fix:** raise `lastEpoch` from frames only (and on an ack from the epoch the acknowledged frame was sent
  under, not `cursor.epoch`); a snapshot's epoch is the key it is sealed under, not a place in the log.
  Devices on 0.9.33/0.9.34 that already dropped frames have moved past them: read every room again from zero
  once (Yjs takes what it has as a no-op) - at least each room that ever logged the drop.

### H2 - *Replace all keys* takes a holder's role from the folder the server names (H1's fix bypassed)

- **Where:** `packages/plugin/src/account/KeyReplacement.ts:317` (`const folder = kind === 'doc' ?
  (whole.folder ?? null) : null` - the server's word), `:357` (`recipient`: no role on the note, then the role
  on *that* folder), `:318-321` (every listed holder of every listed epoch sealed to), `:326-334` (the
  rotation tied to that folder too).
- **Attack (server + any contact who is a member of one of the victim's shared folders):** answer `wholeLog`
  of a private note with `folder: <that folder>` and `keys: { <member>: [0..epoch] }`. `sameTies` passes -
  the server leaves the note's ties alone; only `whole.folder` lies. The note's role check finds nothing,
  falls back to the folder, finds the member's recorded role there, and seals every epoch's new key to them,
  signed by the victim. The member reads the note's whole rewritten history - when the person reacts to a
  suspected theft, exactly as H1.
- **Reproduction:** `packages/plugin/scripts/audit3/replace-keys-folder-fallback.mts` - the folder `Team`
  shared with the contact; the private `Private/Diary.md` in no folder; the contact opens the key from the
  rewrite request and reads `"nobody else reads this\n"`. **Reproduced.** Breaks invariant 32.
- **Fix:** take the note's folder from the index (`setNoteFolders`, already given to both rings), never from
  `whole`: the folder fallback and the rotation's tie only where the index has the note in that folder, and
  a mismatch stops the replacement like a stranger.

### H3 - an epoch with only a writer's garbage stops *Replace all keys* for good (H4's fix bypassed)

- **Where:** `packages/plugin/src/account/KeyReplacement.ts:205-208` - an item no key opens is an empty
  change only when something else of its epoch opens (`proven`); otherwise "nothing of epoch N opens with its
  key ... nothing of it was changed", thrown on every start (`main.ts`: nothing syncs until it finishes).
- **Attack (a writer in any note or folder the victim owns):** a writer hears of every new epoch at once
  (`rekey`, `caughtUp`) and may push any bytes under the current one - the server checks only the epoch's
  number. Right after the owner rotates (makes someone a writer, revokes someone, a contact renewed, a folder
  member removed - every note of the folder at once), one push of random bytes is the only item of the epoch
  as long as nobody writes there before the replacement. A quiet note stays so for months.
- **Impact:** H4 again: *Replace all keys* never completes, every device of the account syncs nothing, and
  the old keys still open every room not yet rewritten - after a suspected theft.
- **Reproduction:** `packages/plugin/scripts/audit3/replace-keys-unproven-epoch.mts` - shared to read, made
  a writer (epoch 1), 64 random bytes pushed under epoch 1; the replacement and the next start both say
  `nothing of epoch 1 opens with its key (frame #2)`. **Reproduced.**
- **Fix:** an item no key opens is nobody's readable content in any case: keep its bytes as they are in the
  rewrite (unreadable before, unreadable after - nothing is lost if the tie was wrong, and nothing stops),
  instead of either emptying it or stopping. `sameTies` already guards the tie for the epoch the note is in.

### H4 - a private note shared into an accepted folder unasked (H3's other half)

- **Where:** `packages/plugin/src/sync/DocStore.ts:945-958` (`syncFile`: a file without an index entry gets
  an id from `index.ensure`, inside a shared folder's place from the folder's scheme, and is told as
  `created`), `packages/plugin/src/share/Folders.ts:881-893` (`created`: added to the folder at once when the
  account may write in it). Audit 2's H3 said "the same holds for an incoming shared folder landing on a
  folder an offline device has notes in"; the fix (`setAsideFor`) covers only a file lying where someone
  else's note lies.
- **Situation:** the account takes in a writable folder from someone (the share folder may be the vault
  root, and folder names like `Projects` collide). A device finds files in that place on its start's scan
  that no index entry names: a device joining the vault with its own files ("merge"), files written while
  the sync was paused or Obsidian closed (a copy, a git pull). Each is shared into the other person's folder
  - and so into a room they own - without the window a note moved in gets (`MoveInModal`). The joining
  window lists them as "Only in this vault". Files in that place take the same way (`FolderFiles`).
- **Reproduction:** `packages/plugin/scripts/audit3/private-note-into-folder.mts` - the colleague's `Proj`
  shared with the person to write, at `Shared/Proj`; the person's laptop joins with
  `Shared/Proj/Salary.md`; no question asked, and the colleague's vault has `Proj/Salary.md`. **Reproduced.**
  Breaks invariant 32 ("only what this account decided goes out").
- **Fix:** a note or file the start's scan finds in a folder's place that the folder does not have is asked
  about (`askMoveIn`), as a note moved in is; only a note created by an editor while the sync runs goes in
  directly. In the joining window, name what would go into someone else's folder.

## Medium

### M1 - names that begin with a Windows device name are refused in shared folders

- **Where:** `packages/shared/src/paths.ts:59` - `/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(..*)?$/i`: the
  unescaped `.` matches any character, so `CON.png` is refused, and so are `Contacts.md`, `Concepts/`,
  `Console.md`, `Contract.pdf`, `Content/`, `Config.md`, `Auxiliary.md`, `Nullstellen.md`, `Prnt.md`.
  Used by `Folders.reconcile` (`Folders.ts:563`) and `FolderFiles.reconcileOne` (`FolderFiles.ts:190`) on
  every entry of a shared folder's document, on every device.
- **Impact:** members never receive such notes and files, or anything under such a subfolder; their renames
  and deletes are followed by nobody; the owner is not told (a log line on each member's device). Silent,
  data held back for good, very likely to hit (`Contacts`, `Concepts`, `Content`, `Config`, `Control`,
  `Conference` ...). A regression of 0.9.33.
- **Reproduction:** `packages/plugin/scripts/audit3/device-name-regex.mts` - `Work/Contacts.md` and
  `Work/Concepts/Idea.md` shared with a member: the member has only `Shared/Work/Plan.md`. **Reproduced.**
- **Fix:** `(\..*)?`, and a test with ordinary names beginning with those letters.

### M2 - the "more unreadable" hold is a per-run ratchet (M6's 0.9.34 fix)

- **Where:** `packages/backup/src/run.ts:326-331` (`moreUnreadable`: against `state.incomplete`), `:441-447`
  (every run that is not held moves `state.incomplete` to its own count).
- **Attack (a malicious or broken sync server):** make nine more notes unreadable per run. A snapshot that
  reaches the cached last frame but opens with no key is taken as compaction (`fetch.ts`), the note replays
  empty and counts as incomplete; a withheld blob drops the file and counts as incomplete. Neither changes
  `live`, so the shrink guard sees nothing, and nine is under the floor of ten - every run, while the
  baseline follows. With hourly runs that is 216 notes a day; the retention forgets the good backups as
  usual. The shrink guard learned this in 0.9.13 (`guardReference`, the most of the week: "measured by the
  last, a loss split over two runs went through"); the unreadable count did not. The count is also only a
  number: which notes are unreadable can change from run to run unseen.
- **Reproduction:** `packages/backup/scripts/audit3/unreadable-ratchet.mts` runs `runBackup`'s rule with the
  exported `moreUnreadable`/`retentionHold` over 100 hourly runs of a 1000-note vault: 891 notes unreadable
  in the newest backup, the retention held in none. **Reproduced** at the level of the decision rule (a full
  run needs restic and a lying server).
- **Fix:** compare with the fewest unreadable of the week's runs (as `guardReference` does for the counts),
  keep the set of paths, not only its size, and count a note that turned from readable to empty or unreadable.

### M3 - *Replace all keys* seals to a contact who replaced their keys

- **Where:** `packages/plugin/src/account/KeyReplacement.ts:350-367` (`recipient`: `settings.contact()` and
  the role; `replacedAt` never asked). `Sharing.memberKeys` refuses such a contact (`replacedMessage`), and
  0.9.34 made `replacedAt` dependable (M11) - this path ignores it.
- **Situation (server + whoever stole the contact's old keys):** the contact replaced every key after a theft;
  this account marked them replaced and has not exchanged a new friend code yet. If this account now runs
  *Replace all keys*, every key of every note shared with the contact is sealed anew to their *old* public
  key, and the rotation gives their old signing key a writer's certificate for the new epoch: the thief, with
  the server's ciphertext, reads what is written from then on and writes as the contact under a valid
  certificate - what "seal nothing to it until a new friend code confirmed the new keys" is to stop.
- **Reproduction:** `packages/plugin/scripts/audit3/replace-keys-to-replaced-contact.mts` - sharing again
  with the marked contact is refused, but the replacement seals the key and the next epoch to them; the
  contact's old private key opens it. **Reproduced.**
- **Fix:** in `recipient`, a contact with `replacedAt` gets nothing: skip them as a former holder (keys of
  past epochs) and leave them out of the rotation, to be renewed once confirmed (`renewNeeded`).

## Low

- **L1 - the epoch floor still rises with whatever epoch the server names.** `KeyRing.learnEpoch`
  (`KeyRing.ts:208`), called with the epoch of every `caughtUp` and `rekey` (`noteCrypto().learn`, `:550`;
  `folderRoomCrypto().learn`, `:715`), raises the floor, saves it, and writes it into the account's settings
  (`raiseEpochFloor`), which every device reads. L10's fix closed only the sealed-key door. One message
  naming the current epoch + 1025 blocks the room for good: once the server is honest again, the owner's
  `catchUpEpoch` asks for a jump past the floor and the server refuses anything above `MAX_EPOCH_JUMP`
  (1024 since 0.9.33). `packages/plugin/scripts/audit3/epoch-floor-from-caughtup.mts` - the edit stays unsent,
  `catchUpEpoch` fails ("the note moved to another epoch"), a new device of the account inherits floor 2000.
  **Reproduced.** Fix: let a server-named epoch raise the floor only within `MAX_EPOCH_JUMP` of what this
  account knew, or keep it apart from the floor that blocks writing.
- **L2 - a purging device's clock ahead still purges at once.** `StateStore.seenDeleted` and
  `DocStore.deletedSince` (`StateStore.ts:191`, `DocStore.ts:1765`) count from the later of the delete and
  the first sight - both by this device's clock. A device whose clock moves ahead after it saw a delete (set
  by hand, a VM resumed) takes every recent delete for expired and has the server purge the room and its
  history, out of every trash. `packages/plugin/scripts/audit3/clock-ahead-purge.mts` (45 days ahead).
  **Reproduced.** Fix: the server refuses a purge of a room written to within a few days (it knows its last
  frame), or the device counts against the server's time it already receives with frames.
- **L3 - L3's take-back is bypassed.** `RoomHub.subscribe` (`rooms.ts:690`) drops a squatted room only while
  it is `unused` (`:757`: no frame, snapshot, member or folder). The reader pushes one byte into the room it
  made - it owns it - or makes it inside a folder of its own: `no access` for the folder's owner and writers
  for good. `packages/server/scripts/audit3/folder-id-squat.mts`. **Reproduced.** Fix: a room whose id the
  folder's scheme names cannot be told on the server; let a writer take back any room whose owner is not a
  writer of that folder and that holds no frame of a writer of it - or derive new notes' ids with a secret
  only writers hold.
- **L4 - *Overwrite the server* deletes notes held back for a case clash.** 0.9.34 leaves a note or file on
  the server when another file here has its name but for the case (`DocStore.clashes`,
  `AttachmentStore.clashes`); `Joining.compare` still counts it as "only on the server" (`Joining.ts:446`), and
  overwriting marks it deleted for everyone (`:385-407`) - M1's pattern through the new rule (a Linux desktop
  with `Plan.md` and `plan.md`, a phone overwriting). Restorable from the trash. Reasoned. Fix: what this device
  would not create is `heldBack`, as files above the download limit are.
- **L5 - `pathKey` and real file systems.** `pathKey` (`paths.ts:68`) is `normalize('NFC').toLowerCase()`.
  NTFS compares through its upcase table and APFS by case folding: both take `ſ` for `s`, `ς` for `σ`, `µ`
  for `μ`, and NTFS `ı` for `I` - none of which `toLowerCase` folds, so a writer's `ſecret.md` beside the
  owner's `secret.md` is still "free" (L10's collision). In the other direction NTFS and ext4 keep NFC and
  NFD names apart, and `Café.md` twice is held back on the server needlessly. Suspected (what Obsidian's
  `create` does on such a name is not known from here). Fix: fold with Unicode case folding (`ſ`, `ς`, `µ`
  included), or ask the adapter whether the name exists.
- **L6 - a `null` link claim still stops claiming.** L2 named it ("likewise a `null` claim in
  `LinkClaims.settle`"); only folder entries were fixed. `LinkClaims.ts:340` reads `claim.account` of every
  entry; one `null` a writer sets throws there on every device that holds the note, and no link typed in it is
  claimed again - their files never go along. Reasoned. Fix: skip entries that are not objects, as `entryOf`.
- **L7 - H2's "others may have written" has gaps.** `Sharing.othersMayHaveWritten` (`Sharing.ts:327`) asks the
  note's `written:` record and the folder the note is in *now*. Writers through a shared folder the note has
  left, and writers removed before 0.9.33 (whose role went before `written:` existed), are not counted: sharing
  such a note again claims their unclaimed links and approves the victim's files they name. Reasoned. Fix:
  record `written:` for every note of a folder given to a writer, and on the update count any note that was
  ever shared to write (the server's revoked list) as written.
- **L8 - one task check that never ends blocks all.** `BackupService.checkTask` (`service.ts:480`) chains every
  check of every vault behind the last; `Restic.run` has no timeout. A location that accepts and never answers
  (an sftp host that sends no banner) blocks every later check on that backup server until a restart. Reasoned.
  Fix: a timeout for checks (kill restic), per-vault chains.
- **L9 - the sweep against a restore.** `runSweep` reads `pendingVaultDeletions()` (`rooms.ts:2287`), then
  replaces `deletedVaultIds` and calls `closeVault` for each: a restore that lands in between is overwritten -
  its connections closed with `vault deleted` and its owner denied every room until the next sweep - and its
  devices open the window of a deleted vault. And `deletedVaultIds` is empty after a start until the first sweep,
  so the owner of a deleted vault reaches its rooms in between. Reasoned. Fix: take the set from the account
  store at access time, or re-read after the loop; fill it before the server listens.

## Notes

- **Not findings, but worth knowing.** The backup session's idle timer (`sessions.ts:235-237`) counts only
  what the device sends: a device that watches a long run or streams a large file back for longer than 30
  minutes without asking anything is cut off. With open registration, three accounts can hold all 24 global
  turns of `RoomHub.heavy` with slow whole-log reads; others wait in order (not for good), and whole logs are
  still built in memory, as accepted. `MAX_EPOCH_JUMP` = 1024 is what makes L1 permanent with a small number.
- **Where the fixes stop, again.** H2 and M3 are H1 and M11 through a path next to the one fixed: the role came
  from the server's `whole.folder`, and `replacedAt` is asked in `Sharing` only. H3 is H4 through an epoch with
  nothing else in it. H4 is H3's second half, written in audit 2 and left. H1 is the M10 fix taking in what
  audit 2 said to leave out. A rule like "only members this account recorded, by the index's folder, not
  marked replaced" wants one function every sealing path calls, and a test per path.

## What became of each fix examined

| # | Holds? |
|---|---|
| C1 | Yes: snapshot ids are restic's hex, `--` before positional arguments in `ls`/`dump`/`dumpTo`, `forget` by the vault's tag. |
| C2 | Yes: the public halves are derived from the private ones at every unlock (`publicKeyOf`); the server cannot wrap a private key of its own under the master key. |
| C3 | Yes: relay frames parsed by type, `d` and `reason` strings only, listeners guarded. |
| H1 | No: bypassed through the server-named folder (H2); and a contact marked replaced is still sealed to (M3). |
| H2 | Mostly: holds for writers recorded since 0.9.33; misses writers through a folder the note left and writers removed before (L7). |
| H3 | Half: a file where someone's note lies is set aside; a file in a folder's place with no note there is shared unasked (H4). |
| H4 | No, for an epoch with nothing else in it (H3). |
| H5 | As stated: presence capped and rate-limited, fan-out and presence skip backlogged connections, 48 connections per account, heavy reads 8/24/256 with no leak found; logs still whole. |
| M1 | For files above the download limit; not for what the case-clash rule holds back (L4). |
| M2 | Yes: an unsent edit (`namedUnsent`, an unsettled cursor) keeps the note; unregistered rooms count as settled, so evicted notes still follow deletes. |
| M3 | Yes: attempts reserved before they are checked; nothing leaks on errors. Note: concurrent *successful* attempts from one address count too (a household NAT, the backup server), harmless at ten. |
| M4 | Yes: `own()` and hex ids everywhere a key comes from a request. |
| M5 | Yes as far as checked: `s3://`, `s3:host:port`, hex-mapped IPv6, names that do not resolve refused, `dumpTo` checked. |
| M6 | 0.9.33 part holds (a compacted log must reach the cached frame); 0.9.34's `moreUnreadable` is a ratchet (M2). |
| M7 | Yes: start snapshots, rewrites and history keys within the quota; uploads counted, capped at 32, dropped after a day. |
| M8 | Yes: jump 1024, history at most 4096 epochs, keys counted. |
| M9 | Yes: an own note's epoch is read under a folder's key only when the index has it there; held, not dropped. |
| M10 | For frames yes; the snapshot raising `lastEpoch` drops honest frames (H1). |
| M11 | `renewFor` and the signed notice hold (checked against the pinned signing key; replayed after re-confirmation it fails; offline contacts get it from the inbox; the server can still withhold it, which no signature prevents); `KeyReplacement` ignores the mark (M3). |
| M12 | `sameTies` holds for the ties; `whole.folder` is still taken unchecked for roles and the rotation's tie (H2). |
| L1 | For a deleting clock behind; not for a purging clock ahead (L2). |
| L2 | Folder entries yes; the `null` link claim no (L6). |
| L3 | Bypassed (L3). |
| L4 | Yes: an id the index knows as another's or as its own is refused. |
| L5 | Yes: own shared notes are merged, not overwritten; the state is flushed before the join counts as done. |
| L6 | Accepted, as written. |
| L7 | Yes: files larger than the server takes stay out of the comparison. |
| L8 | Yes for cache names, one invitation per pairing, pax headers, the vault tag, idle sessions, `GOOGLE_APPLICATION_CREDENTIALS`; the serialised check has no timeout (L8), the idle timer counts one direction (Notes). |
| L9 | Yes, with a race against the sweep and a gap after a start (L9); no restore after the purge time; ids retired with an account are never issued again (`addVault` checks `retired` and every account's `vaults`/`deletedVaults`). |
| L10 | Paths: over-refuses (M1). Floor: closed for sealed keys, open through `caughtUp`/`rekey` (L1). Case: closes ASCII case and NFC/NFD, misses `ſ`/`ς`/`µ`/`ı` (L5). |
| Docker | Yes: the five capabilities are what `chown` and `su-exec` need; the program runs as PUID:PGID with no capabilities left (a uid change from 0 clears them) and `no-new-privileges` keeps setuid binaries from giving them back; the CLI and rclone wrappers drop to the same user. Nothing the start needs was dropped (port 1234 needs no `NET_BIND_SERVICE`; killing restic is the same user). `PUID=0` would run the server as root with those five, as before. |
