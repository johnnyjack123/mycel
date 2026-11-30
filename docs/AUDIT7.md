# Seventh audit (0.9.38 before 1.0.0, 2026-11-30)

The last audit before 1.0.0, narrower than the ones before: what changed since the sixth audit, `git diff audit-6 HEAD`
at 5dc287e (0.9.38, the merge of `fix/audit6` and a docs commit) - the fixes of the sixth audit's seven findings, about
160 lines in 7 files under `packages/plugin/src`, and one CI step. Asked first whether 0.9.38 breaks ordinary use
(an honest server, crashes, restarts, a server restored from a backup, keys replaced, shares and folders as designed),
then what one attacker can do alone, and only briefly what needs several parties or a narrow timing. Changes were
followed into the unchanged code they meet. Done in a worktree of its own (branch `worktree-agent-af853f0583a32d920`);
nothing under `src/` was changed. Every reproduction is a script of its own:

```
packages/plugin/scripts/audit7/*.mts   real devices (harness.mts) against an in-process server
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit7/<name>.mts`, or all of
them with `node scripts/test-audit.mjs 7`. As in the audits before, each prints `FAIL` where the attack works and
`EXPECTED SAFE` names what a fixed build must do.

Status: **reproduced** - run, the attack seen working; **reasoned** - traced in the code, not run;
**suspected** - depends on behaviour outside the code (Obsidian, a file system).

Attackers as in `docs/AUDIT.md`: *anyone*, an *account*, a *contact*, a *member* (reader or writer) of a share
or a shared folder, the *server*, a *paired* person (backup server) - and *no attacker at all* where ordinary
use loses data or stops the sync. Each finding also names its class, as the brief asked:
**ordinary use** (no attacker, or one who only reads what an honest server hands them), **one attacker alone**, or
**several parties or timing**.

## What became of it (0.9.39, branch `fix/audit7`, 2026-11-30)

The last audit of the loop before 1.0.0 (the user, the same day: one more, narrowed, and no eighth round). Every finding
fixed; the audited commit is tagged `audit-7` (5dc287e). The three scripts end without a `FAIL` and are `npm run
test:audit7`, in CI after the sixth audit's; each was seen failing on `fix/audit7` before any change.

| # | Fixed how | Checked by |
|---|---|---|
| H1 | A tie is part of a note's epoch: a note is never written under a folder epoch below the folder room's floor (`KeyRing.tieAgrees`, for `pack`, `mayEncrypt`, presence) and waits for its folder to move on; a rotation ties a note to at least the folder's floor (`Sharing.nextTie`); and a folder rotation names every note in it, those without members of their own too, so the floor of each rises (`Folders.rotationFor`). | `folder-revoke-restore-notes.mts` - changed: with the fix nothing is written while the folder waits, so the script now asserts that, then has the owner take the listed member out again (as the window asks) and checks the waiting lines go out; without the fix it fails on the first |
| M1 | A catch-up goes one past the floor again, never to it: keys are sealed up to the floor, and since 0.9.38 a catch-up raises no floor, so one past it creeps nothing. | `folder-history-catchup-to-floor.mts`; `audit5/epoch-floor-creep-by-catchup.mts`, `audit6/folder-catchup-creeps-notes.mts` and `catchup-once-a-run.mts` still pass |
| L1 | `RoomCrypto.derived` for a note is asked when it matters (`ownerOf()` is this account), not fixed at creation: the sync names the owner by a function. | `damaged-note-frame-waits.mts` |
| L2 | A folder's revocation clears where the member's access began on each note of the folder too, unless the note is theirs on its own. | reasoned, as found; `test:folders` |
| L3 | A revocation raises the floor before it is sent (`KeyRing.revoking`, for a note and for a folder and all its notes), not only once the server answers. | reasoned, as found; `audit6/revoke-floor-missed-by-race.mts`, `test:security` |

Of the notes: `localRecords`' comment no longer says nothing is written - opening adds an empty update, for a vault this
Obsidian vault holds; `audit6/revoke-floor-missed-by-race.mts` no longer waits on the proposal slot 0.9.38 replaced.

**Known and left.** A stale local copy, together with a server that withholds or damages its index during *Replace all
keys*, loses the collaborators of notes made since and purges files added since (they are uploaded again) - availability
only, and a lying server can withhold anyway. The two observations outside the diffs of audits 6 and 7 - a member who
leaves on their own keeps their role in the owner's record; `renewFor` never rotates a note in a folder the person is not
a member of - stay for after 1.0.0.

## Summary

| # | Severity | Class | Where | Who | What | Status |
|---|---|---|---|---|---|---|
| H1 | high | ordinary use: a server restored from a backup, and the revoked member reading what it hands them | plugin, a folder's notes after a revocation (outside the diff: since 0.9.33; found following change 3 into `Folders.rotate`) | a member revoked from a folder | Revoking a member of a folder raises no floor for the folder's notes without members of their own, and no note's tie is compared with the folder room's floor: restored from a backup taken before the revocation, the honest server has the owner write every note of the folder under the folder epoch the revoked member holds - also notes the owner's catch-up moves on | reproduced |
| M1 | medium | several parties | plugin, a folder shared with history (audit 6 M1's fix) | server + a folder member | `knownEpoch` takes the server's lie for the floor before it bounds by it, so own-key epochs the note never reached are still sealed; the fix relies on every later epoch going past them - but a catch-up goes *to* the floor: after the owner ends the folder's share, the owner's device catches the note up to exactly such an epoch and writes under the member's key | reproduced |
| L1 | low | ordinary use (a damaged disk) | plugin, audit 6 L3's fix | - | `derived` never holds for the sync's own notes (`owner` is passed as a function, the check asks for `null`): the frame a device stood on, damaged on the server's disk, still leaves the note waiting for a key for good - edits unsent, nobody asked | reproduced |
| L2 | low | several parties | plugin, audit 6 L4's fix | server + a former folder member | The start recorded on each note's room by a folder shared with history (0) outlives a revocation from the folder, and "the earlier counts" keeps it when the note is later shared with the same person without history: renewals and *Replace all keys* then seal any epoch the server lists | reasoned |
| L3 | low | several parties, timing | plugin, audit 6 M2's fix | server + someone revoked | Proposals live in memory for ten minutes: a revocation whose answer the server holds longer - or past a restart of Obsidian, `requestUrl` has no timeout - is again missed by the floor | reasoned |

---

## High

### H1 - a folder's notes are written under the folder epoch a revoked member holds, once the server is restored

- **Class:** ordinary use - an honest server restored from a backup taken before a revocation, the case invariant 33
  exists for -, and the revoked member, a member again on the restored server, reading through the ordinary API with
  the folder key they kept. Nobody lies. With a lying server, the restore is not needed (below).
- **Where:** `packages/plugin/src/share/Folders.ts:1724` (`rotate`: `moved` raises the floor of the folder room and of the
  notes in `rotation.notes` only), `:1774` (`rotationFor`: notes without members of their own are left out - the server
  moves them, `packages/server/src/rooms.ts:1425`, `moveNote`: epoch plus one, tied to the folder's new epoch);
  `packages/plugin/src/account/KeyRing.ts:749-753` (`noteCrypto.pack`/`mayEncrypt`: `epochHolds` on the note's own floor and
  `tieAgrees` on the folder's *id* - nothing compares the tie's folder *epoch* with `epochFloor(folderRoom)`);
  `packages/plugin/src/share/Sharing.ts:160-163` (`nextTie`: the folder epoch a rotation - a catch-up too - ties the note to
  is `Folders.currentEpoch`, the server's word, never at least the folder room's floor).
- **How:** invariant 33 keeps a room's epoch going forward; for a note shared on its own, `moved` (0.9.37, kept per epoch
  in 0.9.38) raises the revoking device's floor to the revocation's epoch, and a server that goes back is caught up or
  waited for - nothing is written under the earlier key. A folder's revocation (`Folders.revoke` -> `rotate(folderId,
  account)`) raises the floor of the folder room and of the notes with members of their own. Every other note of the
  folder - most of them - is moved by the server, and its floor rises only if a device of the account has it open and
  hears the `rekey`. A note let go for memory, or left watched at the start (`restsAtStart`, every note unchanged since
  the last agreement), keeps the floor of the epoch before. Its key derives from the folder epoch the note is tied to,
  and that tie is the server's: a note epoch tied to the folder epoch before the revocation is written under although
  the device knows the folder past it.
  Restored from last night's backup, the server is back at the folder epoch before the revocation, and lists the revoked
  member again. The folder room is behind its floor; its catch-up stops on the member the server lists without a recorded
  role (`UnknownMembersError`, a window), and until someone acts nothing moves the folder on. Meanwhile:
  - a note let go at the revocation: the server names its epoch before the revocation, tied to the folder epoch before -
    equal to the note's floor, not behind it; the owner writes under it;
  - a note open at the revocation: its floor rose, the server's epoch is below it, the note's catch-up runs
    (`Sharing.catchUpEpoch`) - and ties the new epoch to the folder epoch the server names, the one before the revocation.
  Both are readable with the folder key the revoked member kept.
- **Impact:** after a server restore, everything the owner writes in a shared folder's notes - in every note, until the
  user has dealt with the window about the listed member and the folder has moved on, and in notes let go of until each
  is rotated - is readable by whoever was revoked from the folder since the backup was taken; the restored server hands it
  to them through its ordinary API. A note shared on its own is protected against exactly this (`test:security`, "a
  server that moves a note back"); a folder's notes are not. With a lying server, the same without a restore: never
  naming the notes' new epochs keeps the revoking device writing under the old folder epoch - audit 6 M2's harm for every
  note of a folder (server + the revoked member). Breaks invariant 33 ("no device writes under an epoch below the highest
  one it ... knew": the device knew the folder past it) and the promise of a revocation.
- **Reproduction:** `packages/plugin/scripts/audit7/folder-revoke-restore-notes.mts` - the folder Team (agenda, plan) shared
  with a contact to read; a backup of the server's data folder; the plan let go (watched, as at any start), the agenda
  open; the owner revokes the contact: the folder 0 -> 1 (floor 1), the plan 1 -> 2 (the owner's floor stays 1). The
  server is restored from the backup; the owner types in both notes: the plan is written under epoch 1, the agenda caught
  up to 2 - both tied to folder epoch 0; the folder's own catch-up stopped on the listed member. The revoked contact,
  through their own API and the folder key of epoch 0: `"plan for the team\nwritten after the revocation - for nobody
  else\n"` and `"agenda\nagenda written after the revocation - for nobody else\n"`. **Reproduced** (both).
- **Fix direction:** treat a tie as part of the epoch: a note epoch tied to a folder epoch below `epochFloor(folderRoom)`
  is not written under (`pack`, `mayEncrypt`, `packPresence` - as `epochHolds` for the note's own epoch), and the note waits
  for its folder to move on, as a note shared on its own waits for its catch-up. `nextTie` ties to at least the folder
  room's floor - or a note's catch-up waits for the folder's. And a folder rotation raises the floor of every note in it,
  not only of those with members of their own: the server moves each to its epoch plus one (`folderState` lists them), or
  put every note into `rotation.notes`.

## Medium

### M1 - audit 6 M1's bound rests on the floor, and a catch-up moves the note exactly to it

- **Class:** several parties (a server lying once + a folder member).
- **Where:** `packages/plugin/src/share/Folders.ts:1711` (`ownEpochs`: `upTo = min(first - 1, knownEpoch(docRoom, response.epoch))`);
  `packages/plugin/src/account/KeyRing.ts:267-270` (`knownEpoch` calls `learnEpoch` first: the floor rises to the epoch the
  server names, up to a jump past proof - then the floor is returned); `:225` (`nextEpoch` with `catchUp`: a room behind
  goes *to* the floor); `packages/plugin/src/SyncSession.ts:624-629` and `Sharing.ts:552-576` (any epoch the server names
  below the floor starts that catch-up); the server's `endFolder` (`rooms.ts:1778-1800`) moving the notes without members
  of their own to their epoch plus one.
- **How:** the server answers `ownEpochs`' `keys` call with no tie and the note eight epochs further than it stands (as in
  audit 6's script). `knownEpoch(room, 9)` raises the note's floor to 9 and returns 9: own-key epochs 0..9 are sealed to the
  member, as before the fix. The fix holds for the path audit 6 showed - moving the note out goes to the floor plus one
  (10), which nobody else holds. But the owner ending the folder's share leaves the moving of a note without members of
  its own to the honest server: epoch 2 (its 1 plus one), the owner's own key. The owner's device hears 2, below its floor
  9, and catches the note up - to 9, untied, the owner's own key: the key sealed to the member at the share. Everything
  after is written under it. The same holds for any key a server got sealed at a floor its own word raised (the
  `renewalEpochs` note of audit 6): "every later rotation goes past them" is not true of a catch-up.
- **Impact:** audit 6 M1's harm, through the path the fix did not consider: a server that lies once while a folder is
  shared with history, and a member of that folder, read everything the owner writes in its notes after the owner ended
  the share. As a side effect the owner cannot write in the note between the share and the next catch-up ("the server says
  epoch 1, but this account knew epoch 9"), which nothing starts until the server names an epoch again.
- **Reproduction:** `packages/plugin/scripts/audit7/folder-history-catchup-to-floor.mts` - the owner shares Team with a
  contact with history, the server lying once (sealed: epochs 0..9; the plan stands at 1, floor 9); the owner ends the
  folder's share; the plan is caught up to 9 by the owner's device ("moved on past the epoch the server went back from");
  the owner types; the former member reads `"plan for the team\nwritten after the share ended - for nobody else\n"`.
  **Reproduced.**
- **Fix direction:** bound what is sealed by what this account has proof of, not by a floor the same answer just raised:
  `ownEpochs` up to `min(first - 1, provenEpoch)` (or the floor read *before* learning the server's epoch), or - better, as
  audit 6 said - from this account's own record of the epoch the note joined the folder at (`join` knows it). The same
  bound for every place that seals up to the floor (`Sharing.share`, `Folders.share`, `renewalEpochs`). Or let a catch-up
  go to the floor only where the floor is proven, and one past it otherwise.

## Low

### L1 - audit 6 L3's fix does not reach the sync's notes: a damaged frame still leaves a note waiting for good

- **Class:** ordinary use (a frame damaged on the honest server's disk; no attacker).
- **Where:** `packages/plugin/src/account/KeyRing.ts:725` (`derived: options.owned === true && given === null`);
  `packages/plugin/src/SyncSession.ts:282` (the notes' crypto: `owner: () => index.entry(docId)?.owner ?? null` - a
  function, never `null`); `packages/plugin/src/sync/VaultSocket.ts:537-539` (`damaged` asks for `derived === true`).
- **How:** 0.9.38 holds a room "whose keys derive from the account's own (the index, the settings, own notes and folders)"
  as another log when the frame a device stood on comes back in bytes its key does not open (`docs/AUDIT6.md`, "What
  became of it", L3). For the index, the settings and own folders it does. Every note the sync opens gets its crypto from
  `SyncSession`, whose owner is a function so that a note given to a folder's owner follows; `given === null` is false
  for all of them, and no note is `derived`. Only *Replace all keys*, the compactor and the Time Machine build note crypto
  with `owner: null`, and none of them compares a cursor. So a note whose last frame - the one every device that read it
  stands on - is damaged on the disk reads as "a key still to come": `unreadable`, "the frame at #n does not open yet;
  waiting for its key", stalls, and gives up.
- **Impact:** that note never syncs again on any device that stood on the frame: what is typed stays in its outbox (the
  cloud says unsent), the server's log ends where it did, and nobody is asked whether the server lost data. Rare - disk
  damage - and limited to that note; the fix's description promises otherwise. The good side: since no live note is
  `derived`, change 2 cannot misfire for notes (see Notes).
- **Reproduction:** `packages/plugin/scripts/audit7/damaged-note-frame-waits.mts` - one byte of the plan's only frame
  flipped in its `log.bin` while the honest server is stopped; the desk starts and types: the note holds the line, the
  server's log still ends at #1 after 25 seconds, the plan is not held, nobody was asked. **Reproduced.**
- **Fix direction:** decide `derived` when asked, by the owner the function returns - `owned && ownerOf() ===
  this.account.accountId` - or pass `derived` explicitly from `docCrypto` for a note whose index entry names no owner.

### L2 - the start a folder's share with history records on its notes outlives a revocation

- **Class:** several parties (server + someone once a member of a folder shared with history).
- **Where:** `packages/plugin/src/share/Folders.ts:1679` (`recordSince(docRoom(docId), account, 0)` for every note with own
  epochs); `:1842` (`revoke` clears the role - and with it the start - of the folder room only;
  `AccountSettings.ts:257`); `packages/plugin/src/sync/AccountSettings.ts:270-273` (`setShareSince`: the earlier counts);
  where it is read: `KeyReplacement.ts` `sealKeys` (`since`), `KeyRing.renewalEpochs` (`since`).
- **How:** audit 6 L4's fix records that a member's access to a note's room began at 0 when a folder holding the note is
  shared with them with history. When they are revoked from the folder, only the folder room's role and start are cleared;
  each note's start stays 0, with no role beside it. Shared with them later on its own *without* history at epoch E,
  `setShareSince(room, account, E)` keeps the 0. From then on every bound the start gave is gone for that person and
  note: a renewal after they replaced their keys, or *Replace all keys*, seals every epoch the server lists them as
  holding up to the floor - including those written while they were out of the folder, which the honest server no longer
  lists (`dropMember` deletes their keys of the folder's notes).
- **Impact:** a lying server and that person read what was written in the note between the revocation and the new share
  without history - audit 5 M1's class, for this sequence. Narrow (a folder revocation, then a share of one of its notes
  without history, then a renewal or replacement under a lying server).
- **Fix direction:** clear a note's start for the person where the folder's is cleared (`Folders.revoke`, a member
  leaving, the folder's end), or keep the start that comes through a folder on the folder room only and have the
  replacement and renewals take the earlier of the note's and its folder's while the person holds the folder.

### L3 - M2's fix keeps proposals for ten minutes and in memory only

- **Class:** several parties and a timing (server + someone revoked).
- **Where:** `packages/plugin/src/account/KeyRing.ts:43-44`, `:228` (a proposal older than `PROPOSAL_KEPT_MS` is dropped at
  the room's next `nextEpoch`), `:249-262` (`rotating` refuses a catch-up only for `ROTATION_WAIT_MS`).
- **How:** a server holding the revocation's answer for more than ten minutes - `requestUrl` sets no timeout, and the
  button spins (`busy`) - and naming an epoch below the floor after that has the catch-up's `nextEpoch` drop the
  revocation's proposal; answered then, `moved` finds nothing and the floor stays at the epoch before. A restart of
  Obsidian while the answer is held does the same, every proposal being in memory; the user sees the person gone from the
  share afterwards (the server took it).
- **Impact:** audit 6 M2 again for a server with patience: what the owner writes after the revocation is under a key the
  revoked person holds. Narrow.
- **Fix direction:** keep a raising proposal until it is answered or refused - not for a fixed time - and keep it in the
  device's secrets with the floor (or raise the floor to the revocation's epoch before sending it: a revocation the server
  refuses leaves the floor one too high, which `writable` already tolerates).

## Notes

- **Change 2 in ordinary use: no misfire found.** Only the index, the settings and the account's own folder rooms are
  `derived` (L1: no note is). Their keys come from the vault key - the index and the settings only for epoch 0, a folder
  room's per folder epoch -, and a device lacks the right vault key only while signed out: *Replace all keys* moves the
  session generation before any room is written anew, so every other device is signed out (`4401`) before its rooms
  change, and signs in again with the new password and so the new keys; the replacing device stops its sync first and
  starts it with the new ring; a half-finished replacement is carried on before anything syncs. Compaction is caught by
  the `folded` rules before any comparing; a folder of this account's that the device does not yet know as its own
  (`ownsFolder` before the index) has no derived key, so `damaged` is false. `test:replace` (38 checks) shows no room held
  and nobody asked; `test:recovery` passes. A malicious server alone can hold the index, the settings or an own folder
  through the new path - it always could, by leaving out the frame a cursor ends at; and a hold of these rooms is merged,
  never asked.
- **Change 1, opening the databases.** `localRecords` reads through y-indexeddb, which on opening adds the (empty) state of
  the fresh document to the store and creates a database that is missing - the comment "nothing is written to the
  databases" is not quite so. Harmless: an empty update, and only for vaults this Obsidian vault claims (`held()`), whose
  databases are its own to clear; a vault another Obsidian vault holds, or one disconnected, is not opened, and *Disconnect
  this vault* and a replacement never run together (`startSync` waits for a disconnect, the replacement runs inside it).
  The harness gates by whether the index database exists instead of by the claim.
- **Change 1, an outdated or partial copy.** Merged with the server's logs, an older copy adds nothing and unsent changes
  are kept, as the index and settings always keep the union; no case was found where it seals to someone wrong, skips
  someone legitimate or purges more. With a copy of its own the replacement no longer needs the server's index (missing
  or damaged items are kept as bytes): if the copy is stale - a device away for months carrying the replacement on - and
  the server's index is withheld (a lying server) or damaged on its disk, notes created since are no index's: nothing is
  sealed anew to their members and their next epoch is sealed to nobody (their collaborators lose them until shared
  again), and files added since are purged (the devices holding them upload them again). Availability only; a lying
  server can withhold anyway.
- **Change 3, ordinary use.** No way found to leave a note, a folder or a folder's notes unwritable for good or edits
  unsent: a catch-up refused while a rotation waits is asked again whenever the server names an epoch below the floor,
  and `rotating` lapses after a minute; a failed catch-up holds nothing back; two devices rotating at once meet a 409 and
  retry, and a stale proposal answered later raises the floor only to an epoch the server named anyway. Writing one past
  the floor (`writable`) lets nothing be written under a removed person's key: every path that seals does so up to the
  floor, and every removal this device makes raises it - except a folder's notes (H1).
- **`test:audit6`'s `revoke-floor-missed-by-race.mts`** waits for `keyring.proposed.get(room)?.epoch` to change; with 0.9.38's
  map of proposals per epoch that is always `undefined`, so the wait ends at once. The script still holds - `rotating`
  refuses the catch-up, and the revocation's proposal survives - but no longer sets up the race exactly as it describes.

## What became of each fix examined

| # | Holds? |
|---|---|
| H1 | Yes: the settings and the index are this device's copy merged with the server's logs, so an earlier state the server hands over adds nothing (`replace-keys-replayed-records.mts` passes). A device holding no copy goes by the server's, as accepted. With a copy, the index items the server damaged or withheld no longer stop the replacement (Notes). |
| M1 | For moving the note out of the folder, yes. Not for a catch-up, which goes *to* the floor the server's lie raised (M1). |
| M2 | Yes for the race shown: every proposal is kept per epoch, `moved` raises exactly the epoch the request carried, and no catch-up starts within a minute of a rotation. A hold past ten minutes or a restart is not covered (L3). For a folder's notes the floor never rose to begin with (H1). |
| L1 | Yes: a catch-up raises no floor, and a note one past its floor is writable; no creep was found. |
| L2 | Yes: the mark is set only once the rotation went through; a failing catch-up is retried at the next trigger, and the window about an unknown member is shown once per run (`unknownMembersShown`). |
| L3 | For the index, the settings and own folders, yes (`replace-keys-damaged-index-item.mts` passes); with this device's copy the replacement no longer stops on a damaged index item. Not for notes (L1). |
| L4 | For the case shown, yes; the start it records outlives a folder revocation (L2). |
| CI | `test:audit6` added after the fifth audit's step; no Docker file changed. |

## Regression check

On 5dc287e, nothing under `src/` changed: `npm run test:audit6` - every attack of the sixth audit refused (7 scripts);
`npm run test:replace` - all pass, no room held, nobody asked; `npm run test:recovery` - all pass. `test:security` and
`test:audit2` to `test:audit5` were not run again: nothing found here suggests a regression in what they attack, and
nothing under `src/` was changed. Every script under `packages/plugin/scripts/audit7/` was run on this commit and prints
`FAIL`. They are not added to `package.json` or CI: as with the audits before, they become `npm run test:audit7`
together with their fixes.
