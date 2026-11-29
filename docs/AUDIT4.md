# Fourth audit (0.9.35 before 1.0.0, 2026-11-29)

An adversarial review of what changed since the third audit: `git diff audit-3 HEAD` at 826372b (0.9.35, the
merge of `fix/audit3`) - the fixes of the third audit's sixteen findings, about 430 lines in 23 files under
`packages/*/src`, and one CI step. Every fix was asked three things: is it complete, can its check be bypassed
with input it does not expect, and does it break legitimate use. Changes were followed into the unchanged code
they meet. Done in a worktree of its own (branch `worktree-agent-aed08b3d9b877ecd9`); nothing under `src/` was
changed. Every reproduction is a script of its own:

```
packages/plugin/scripts/audit4/*.mts   real devices (harness.mts) against an in-process server
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit4/<name>.mts`. As in
the audits before, each prints `FAIL` where the attack works and `EXPECTED SAFE` names what a fixed build must
do. `npm run test:audit3` was run on this commit: see the end.

Status: **reproduced** - run, the attack seen working; **reasoned** - traced in the code, not run;
**suspected** - depends on behaviour outside the code (Obsidian, a file system).

Attackers as in `docs/AUDIT.md`: *anyone*, an *account*, a *contact*, a *member* (reader or writer) of a share
or a shared folder, the *server*, a *paired* person (backup server) - and *no attacker at all* where ordinary
use loses data or stops the sync.

## What became of it (0.9.36, branch `fix/audit4`, 2026-11-29)

Every finding fixed, by the rule of rounds: the audited commit is tagged `audit-4` (826372b). Each reproduction ends
without a `FAIL` now; together they are `npm run test:audit4` (`scripts/test-audit.mjs 4`), in CI after the third
audit's. Every script was seen failing before its fix (the audit's runs, and once more on `fix/audit4` before any
change). Three scripts check more than the attack now: H1's has a new device of the owner read every note from the
server after the replacement - written anew, not kept as it was; M1's answers "share" for a second found note, which
the first fix tried broke (`copyIn` makes its new note before the index has it in the folder) and the script caught;
M2's shares a folder too, whose part fails without the folder's half of the fix. L1's has a third phone come back, as
0.9.34 left it, to the same server: read again from the start, no question, its place standing again.

| # | Fixed how | Checked by |
|---|---|---|
| H1 | The replacement's rings stand in the room's epoch (`KeyRing.standsIn`), so a folder's tie below it is the note's past and read; a room no index names is the folder's the server says (a writer's note not mirrored yet, or one made to stop this); where index and server disagree on a note's folder, only its own recorded members count, and an epoch tied to a folder the index does not have the note in is sealed to nobody; an item no device takes (verdict `unknown`) keeps its bytes. Nothing about a note's folder stops the replacement any more. | `replace-keys-folder-mismatch.mts` (A, B, C, each read back on a new device) |
| M1 | A note a scan found is created on the server as this vault's (`Folders.found`, `roomFolder`), and joins the folder only by being taken in - `join` in an own folder, `copyIn` in someone else's. | `found-note-room-to-folder-owner.mts` ("move it back out", and "share") |
| M2 | Renewing a contact seals the epochs since the newest they hold too, up to the room's epoch and never past this account's floor (`KeyRing.epochsSince`) - a note's and a folder's; the server names the room's epoch with who holds which (`sealedEpochs`) and takes exactly those (`reseal`). | `replaced-contact-epoch-gap.mts` (a note and a folder), `test:rooms` |
| L1 | Where a log stood when the migration reads it again from its start is kept (`RoomCursor.recheck`) and compared as `lastSeq`'s frame would be, until the room caught up; from a frame that differs on, nothing moves the cursor before the room is held. | `migration-skips-divergence.mts` (restored, and honest) |
| L2 | No frame of the account's own proves an epoch; a rotation this device chose proves the epoch once the server names it (`proposed`); a device writes, and moves a room on, only within a jump of what it has proof of (`writable`). | `epoch-floor-creep.mts`, `audit3/epoch-floor-from-caughtup.mts` |

Of the notes: the joining window says what each choice does with a case clash, and `markWritten` no longer sits
between `othersMayHaveWritten` and its comment. Windows 11's device names and the weekly window of the unreadable
guard stay as they are, for the reasons the notes give.

**Known and left.** A replacement that a *server* stops - a member listed who is no contact or was never given the
note, ties that differ between two reads - still stops, and there is no way out of one that cannot finish but to
let the server answer again: a server can stop the sync by not answering at all. A room 0.9.35 made the folder
owner's for a found note stays theirs: 0.9.35 was the current build for hours. Two people writing in a note in turn
still prove a server-named epoch to each other, a jump per exchange: the server needs both to write after every
step, where before one device's start was enough.

## Summary

| # | Severity | Where | Who | What | Status |
|---|---|---|---|---|---|
| H1 | high | plugin, *Replace all keys* (0.9.35 H2's fix; 0.9.33 M9/M12, left by 0.9.35 H3's fix) | a folder's writer - or nobody | A note's folder stops the replacement for good, and with it all sync on every device: a room a writer makes in the folder, a note deleted in a folder whose share then ended, any note that ever left a shared folder | reproduced |
| M1 | medium | plugin (0.9.35 H4's fix) | - | A note a scan finds in a writable folder's place is asked about, but its room is made in the folder at once, the folder owner's; declined, the note never syncs again | reproduced |
| M2 | medium | plugin (0.9.35 M3's fix) | - | A contact left out of the replacement's rotation never gets that epoch's key: what is written until they are renewed is lost to them, and the author's later text with it | reproduced |
| L1 | low | plugin (0.9.35 H1's migration) | server, or a restore | The migration clears both fingerprints of a room's last frame: a log restored or rolled back while the device was away is taken unasked at the first 0.9.35 start (invariant 19) | reproduced |
| L2 | low | plugin (0.9.35 L1's fix) | server | The epoch floor still creeps: a device writes under any epoch the server names, and its own frames prove that epoch to the account's other devices - after a restore the note is blocked for good | reproduced |

---

## High

### H1 - a note's folder stops *Replace all keys* for good, and all sync with it

- **Where:** `packages/plugin/src/account/KeyReplacement.ts:322-326` (0.9.35: `whole.folder` against the index's
  folder, a mismatch throws), `:252-254` (`sameTies`: the current epoch's tie against the index, since 0.9.33), `:284`
  (`open`: a verdict `unknown` throws, since 0.9.33, left by 0.9.35's H3 fix); `packages/plugin/src/account/KeyRing.ts:645`
  (`noteCrypto.check`: an own note's epoch tied to a folder the index does not have it in is `unknown` when
  `epoch >= epochFloor(room)` - and the replacement's rings have no floor: `memoryStore`, no epoch record);
  `packages/plugin/src/main.ts:1449` (`carryOnReplacement`: "nothing syncs until they are").
- **How:** the replacement treats every disagreement between this vault's index and the server about a note's
  folder as fatal, and a replacement half done is carried on at every sign-in of every device before anything
  syncs. The two disagree in three ways, none of which the sync can repair while it does not run:
  - **A - a room nobody's index names (a writer, one message; or a writer's ordinary note).** Any writer of one of the
    person's shared folders subscribes to any room id with that folder; `claimInFolder` makes the room the
    folder owner's, in their vault, in the folder (`rooms.ts:812-817`), and `ownedRooms` lists it. No folder document
    names it, so no index of the owner's does. `sameTies` throws ("the server ties epoch 0 to a folder this vault does
    not have the note in"), and 0.9.35's check would throw right after it. The same holds without malice for a note a
    collaborator makes in the folder while no device of the owner mirrors it - in particular while a replacement
    stands half done, when no device of the owner syncs: one stop for any reason, and every note written into the
    owner's folders meanwhile keeps it stopped.
  - **B - a note deleted in a folder whose share then ended (new in 0.9.35).** `markDeleted` keeps `folder` on the
    tombstone, and `setFolderOf(null)` skips tombstones (`VaultIndex.ts:236`), so ending the share (`Folders.finish`)
    leaves it; the server's `endFolder` clears `meta.folder` of every note in the folder, deleted ones included. Until
    the note is purged the replacement throws "the server has the note in no folder, this vault's index in the folder
    ..." - and the trash pass that would purge it runs only while the sync does.
  - **C - any note that once was in a shared folder and left it (since 0.9.33).** Moved out by its owner, or the
    folder's share ended (or the folder was deleted, which ends it). Its frames of the epochs it spent in the folder are
    tied to the folder; the index no longer has it there; the replacement's ring has floor 0, so `check` takes every
    such past epoch for "the epoch the room is in or later" and answers `unknown`, and `open` throws "a key or
    certificate of #1 cannot be had". 0.9.35's H3 fix said "nothing to stop at" for unreadable items; this path to
    the same stop was left.
- **Impact:** *Replace all keys* is what the person does after a suspected theft. It never completes: every device of
  the account syncs nothing from then on, on every start, and every room after the one it stops at - in the server's
  order - stays under the keys the thief holds. C is ordinary use for anyone who uses shared folders (one folder ever
  unshared is enough) and never resolves; B resolves only by a purge that cannot run; A is a writer's choice and can
  be repeated.
- **Reproduction:** `packages/plugin/scripts/audit4/replace-keys-folder-mismatch.mts` - three scenarios, each with a
  fresh owner and contact and nothing but one shared folder: A, the contact (a writer) registers one room with the
  folder; B, the folder's only note trashed, then the share ended; C, the share ended. Each time the replacement stops
  and the next start stops at the same note. **Reproduced** (all three).
- **Fix direction:** never stop on the folder. Take roles and the rotation's tie from the index alone, as 0.9.35 does,
  and on a mismatch seal only to the note's own recorded members and tie nothing the index does not have - a
  tombstone's folder counts for nothing once the folder's share ended. A room no index names holds nothing of this
  account's: rewrite it as the folder's (a writer's frames re-certified as ever) or leave it with a notice, but do not
  stop. Give the replacement's rings the room's epoch as floor (`whole.epoch`), so the M9 rule applies to the epoch
  the note is in and later, never to its past - and read those past epochs, do not keep their bytes: kept, they would
  stay under the keys being replaced. And give the person a way out of a replacement that cannot finish (sync the
  rooms already written, name the ones not). A test per path: a folder unshared, a note moved out, a tombstone, a
  writer's unnamed room.

## Medium

### M1 - a found note's room goes to the folder's owner, and the note never syncs (H4's fix incomplete)

- **Where:** `packages/plugin/src/share/Folders.ts:380-387` (`roomFolder`: `entry.folder ?? this.placeOf(entry.path)
  ?.folderId` - the folder by the note's *path*), `packages/plugin/src/sync/DocStore.ts:580` (the handle subscribes
  with it), `packages/server/src/rooms.ts:724-729`, `:812-817` (`claimInFolder`: a missing room is made the folder owner's),
  `packages/plugin/src/account/KeyRing.ts:280-285` (`tieAgrees`: nothing is written under a folder the index does not
  have the note in).
- **How:** 0.9.35 gives a note a start's scan finds - or one moved in from a folder the sync did not track
  (`DocStore.ts:1298`) - an id of the vault's own and asks before it goes into the folder. But the scan opens the note
  at once (`reconcileFile`), and its handle names the folder whose place the note lies in, so the server makes the
  room the folder owner's, in their vault and folder, before anyone answered. The note's own key may not write there
  (`tieAgrees`): nothing of it is ever sent. Answered "move it back out", the note lies outside the folder and its
  room is still the folder owner's, tied to their folder; closed without an answer, the same. Only "share" goes on
  (`copyIn` forks it into a new note; in an own folder `join` finds it joined already).
- **Impact:** the leak H4 named is closed - nothing readable reaches the folder - but a private note found there never
  syncs again: its text stays on the one device that found it, the account's other devices get an empty file (the
  index names it, its room is empty), and the room of a note nobody shared belongs to someone else for good. In an
  own folder the same note makes the server and the index disagree, which stops *Replace all keys* (H1). Breaks
  invariant 15's purpose (an edit stored and never sent).
- **Reproduction:** `packages/plugin/scripts/audit4/found-note-room-to-folder-owner.mts` - the colleague's `Proj` taken in
  to write; the person's laptop joins with `Shared/Proj/Salary.md` and answers "move it back out": the colleague's
  `ownedRooms` list the note's room, the desk has `Salary.md` empty, the laptop reports it unsent. **Reproduced.**
- **Fix direction:** `roomFolder` from the index's `folder` alone for a note this account owns - a note joins a folder
  on the server only by `join`/`copyIn`, after the question. A room already made so for such a note goes back to its
  owner (a server-side take-back for an empty room whose index entry names no folder, or a new note forked from it).

### M2 - a contact left out of the replacement's rotation never gets that epoch's key (M3's fix)

- **Where:** `packages/plugin/src/account/KeyReplacement.ts:345-350` (a contact marked replaced is left out of
  `rotation.keys`; the server now takes that, `rooms.ts:2193-2199`), `packages/plugin/src/share/Sharing.ts:466-483`
  (`renewFor`: reseals the epochs `sealedEpochs` lists for them, then rotates), `Folders.ts:1790-1801` (the same for a
  folder).
- **How:** once confirmed, `renewFor` seals anew the epochs the server lists the contact as holding - the ones before
  the replacement - and moves the note on. The epoch the replacement began was never sealed to them and is in no list:
  it is never sealed. Their device meets that epoch's first frame with no key, stalls, and either stays before it or,
  after the stall tries, passes it over once a later epoch's frame comes. Yjs then holds back every later change of the
  same author while it waits for the missing ones. For a folder, the folder's epoch is skipped, and with it every
  note's epoch tied to it.
- **Impact:** a member the owner meant to keep loses, silently and for good, everything written between the owner's
  replacement and their renewal - and with it all later text of whoever wrote then. Their copy forks away from
  everyone else's; a share that later ends leaves them a fork without that text. Likely whenever two people who share
  replace their keys around the same time - the case M3 was about.
- **Reproduction:** `packages/plugin/scripts/audit4/replaced-contact-epoch-gap.mts` - shared to write; the contact marked
  replaced; the owner replaces every key (sealed to the contact: `[0]`, the note at epoch 1) and writes; a new friend
  code; renewed (sealed: `[0,2]`, the note at epoch 2); the owner writes again. The contact has `"our notes\n"` only.
  **Reproduced.**
- **Fix direction:** `renewFor` seals every epoch from the first one the contact held to the current one (sealing the
  skipped one to the *confirmed* key is what M3 wanted), or the replacement records the epochs it skipped for whom
  (`renewNeeded` with the epochs), and renewing seals those too.

## Low

### L1 - the migration takes a restored log unasked (H1's migration)

- **Where:** `packages/plugin/src/sync/DocHandle.ts:131-140` (`lastSeq`, `lastHash`, `lastContent` cleared for a
  cursor saved without `framesOnly` past epoch 0), `VaultSocket.ts:482-497` (`subscribe` compares nothing without
  `lastHash`).
- **How:** to read a passed-over log again, the migration drops the place *and* its two fingerprints, which invariant
  19 compares. At the first 0.9.35 start of every room whose epoch ever moved (shared and revoked, a role changed, a
  folder's notes, a replacement where others write), the device takes whatever log the server has - a server restored
  from a backup while the device was away, or one rolled back on purpose - without the hold and question of
  `Recovery`, and goes on writing into it, its later changes built on frames the server no longer has.
- **Impact:** the divergence invariant 19 exists to catch goes unseen on that device at that one start: other and new
  devices cannot integrate its later changes (Yjs holds them back), until a device that does notice answers. Needs a
  restore or rollback that coincides with the update.
- **Reproduction:** `packages/plugin/scripts/audit4/migration-skips-divergence.mts` - two phones of one account stand on a
  frame of a note at epoch 1; the server is restored from a copy without it; one phone's cursor as 0.9.35 wrote it, the
  other's as 0.9.34 did. The first is held and asks, the second is not and sends its new line into the restored log.
  **Reproduced.**
- **Fix direction:** read from zero but keep comparing: keep `verify` at the old `lastSeq` with its fingerprints while the
  log is read again from the start (a frame at that seq that differs, or none, is the divergence it always was).

### L2 - the epoch floor still creeps through the account's own frames (L1's fix bypassed)

- **Where:** `packages/plugin/src/account/KeyRing.ts:466-470` (`checkFrame`: any frame whose signature holds proves
  its epoch, the account's own included), `VaultSocket.ts:606`, `:660` (`caughtUp` and `rekey` set `cursor.epoch` to what the server
  names), `KeyRing.ts:207-215`, `:626-630` (`epochHolds` asks only for the floor; an own note's key derives for any epoch).
- **How:** the floor rises with a named epoch only to a jump past the highest proven one. But a device writes under
  whatever epoch the server names, signs it, and the account's other devices take that frame for proof. Round by
  round - the server names proven + 1023, the owner's device writes under it, another device proves it, the server
  names 1023 more to that one - the floor climbs; restored from a copy taken before, the honest server is more than a
  jump below it, `catchUpEpoch` is refused, and nothing is written in the note again on any device of the account
  (the floor is in the account's settings).
- **Impact:** L1 as before, for a server that lies over a few rounds and is then restored - the usual end of a
  compromise. Low, as L1.
- **Reproduction:** `packages/plugin/scripts/audit4/epoch-floor-creep.mts` - two devices of one account; the lying server
  played by editing the room's `meta.json` between restarts (1023, then 2046), the honest one by restoring the data
  folder: the phone's floor stands at 2046, `catchUpEpoch` is refused (409), neither device sends anything.
  **Reproduced.**
- **Fix direction:** proof only from what the server cannot have this account sign: a sealed key, a frame of *another*
  account, or an epoch this account moved the room to itself (its own rotations, recorded). And write under a named
  epoch above the floor only within a jump of proof, as the floor rises.

## Notes

- **Device names on Windows 11.** On this machine (Windows 11, 26300) `NUL.md`, `nul .md`, `COM¹.md`, `LPT0.md`,
  `CONIN$.md` are all ordinary files: Windows 11 takes a device name with an extension for a file. The check
  (`portablePathProblem`, 0.9.35's M1) refuses `CON.png` there needlessly and passes `con .md` and `COM¹.md`, which
  Windows 10 takes for devices. Neither writes over another note - a member on Windows 10 gets an error for such a
  file. Not a finding.
- **The unreadable guard and weekly runs.** `unreadableReference` takes the fewest of the runs within a week before
  the newest; `unreadableAt` drops runs more than a week before the current one. Weekly runs drift past exactly seven
  days (a scheduled run waits up to an hour for quiet), so the week often holds only the last run, and the guard is
  per run again - nine more a week. Slow enough to accept; the shrink guard (`followedAt`) has the same window.
- **"Left on the server - never deleted from here"** (`JoinModal`, L4) is also shown for *Take the server's version*,
  after which the device trashes its own case-clashing file (it is only here) and then pulls the server's. What the
  choice means; the wording promises more.
- **A found note is opened before it is asked about**, and the scan's merge with an existing note of the same path in
  an own folder (no `owner`, so no `setAsideFor`) is unasked - one's own folder, one's own path; noted only.
- `AccountSettings.markWritten` landed between `othersMayHaveWritten` and its comment.

## What became of each fix examined

| # | Holds? |
|---|---|
| H1 | For frames yes: `lastEpoch` from frames and acknowledged pushes only (the epoch in flight, also after a `rekey`); the migration resets exactly the cursors past epoch 0 without `framesOnly`, notes rest again after one agreement. But the migration drops the fingerprints (L1). |
| H2 | For confidentiality yes: roles and the tie from the index. The new mismatch check stops the replacement in ordinary use (H1-B), next to two older stops (H1-A, H1-C). |
| H3 | For unreadable items yes - kept bytes are no one's readable content, and planted ones stay garbage under the new keys. Not for `unknown` verdicts, which still stop (H1-C). |
| H4 | The leak is closed: nothing readable reaches the folder unasked. The found note's room still goes to the folder, and declined it never syncs (M1). External writes while Obsidian runs come as events and go in at once, by design. |
| M1 | Yes: `(\..*)?`; names beginning with the letters pass. |
| M2 | Yes: the week's fewest, one rule for runs and checks, held runs count nothing, the old count migrates; weekly runs see little of the week (Notes). |
| M3 | For sealing yes: nothing to a marked contact, neither past epochs nor the next; the server's relaxed rewrite lets only the owner, under the replacement's lock, leave holders and members out, and what they keep opens nothing written anew. The rotation's epoch is never renewed (M2). |
| L1 | Bypassed over rounds through the account's own frames (L2). A legitimate room is never refused by the cap: a named epoch not taken for the floor is still written under. |
| L2 | Yes: the earlier of the two clocks, a server can only make a purge later; a health answer missing leaves the device's clock. Nothing else reads `serverNow`. |
| L3 | Yes as far as checked: a revoked or detached former member reaches the room as `revoked`/`ended`, so the take-back needs a room id learnt from someone else (the accepted accomplice case). |
| L4 | Yes: what only the server has at a name a file here holds a case apart is neither tombstoned by *Overwrite* nor counted only the server's. |
| L5 | Yes: one letter folds through its capital where that is one letter; every fold found that NTFS or APFS make is made, the extra ones (Kelvin, Ångström by NFC, astral letters) on the safe side. |
| L6 | Yes: every reader of the `links` map passes over what is no object; the fields inside are type-checked in `checkLinkClaim`. |
| L7 | Yes: only frames whose signature holds, of someone other than the account, in its own rooms; marking more is the safe side. |
| L8 | Yes: `cat config` and `init` killed after two minutes; restic's `init` writes its key before its config, so a kill leaves nothing that blocks the next try; the chain goes on. |
| L9 | Yes: the deleted vaults are read before the server listens (an unreadable `accounts.json` fails the start, as it fails every sign-in anyway); a restore or deletion during a sweep's read stands. |
| CI | The third audit's suite added to `build.yml`; nothing else changed in the Docker files. |

## Regression check

`npm run test:audit3` on 826372b: every attack of the third audit is still refused (14; the restic part of
`check-never-answers.mts` skipped without `MYCEL_RESTIC`). `npm run test:audit2`: every attack of the second audit is
still refused (13; `restic-snapshot-id-injection.mts` skipped without `MYCEL_RESTIC`). `test:security` was not run
again: nothing found here touches what it attacks.
