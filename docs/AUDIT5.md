# Fifth audit (0.9.36 before 1.0.0, 2026-11-29)

An adversarial review of what changed since the fourth audit: `git diff audit-4 HEAD` at d9507fa (0.9.36, the
merge of `fix/audit4`) - the fixes of the fourth audit's five findings, about 200 lines in 11 files under
`packages/*/src`, and one CI step. Every fix was asked three things: is it complete, can its check be bypassed
with input it does not expect, and does it break legitimate use. Changes were followed into the unchanged code
they meet. Done in a worktree of its own (branch `worktree-agent-ad56d00942accceed`); nothing under `src/` was
changed (one probe restored audit-4's `KeyReplacement.ts` for a run and was reverted). Every reproduction is a
script of its own:

```
packages/plugin/scripts/audit5/*.mts   real devices (harness.mts) against an in-process server
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit5/<name>.mts`. As in
the audits before, each prints `FAIL` where the attack works and `EXPECTED SAFE` names what a fixed build must
do. `npm run test:audit4` and `npm run test:audit3` were run on this commit: see the end.

Status: **reproduced** - run, the attack seen working; **reasoned** - traced in the code, not run;
**suspected** - depends on behaviour outside the code (Obsidian, a file system).

Attackers as in `docs/AUDIT.md`: *anyone*, an *account*, a *contact*, a *member* (reader or writer) of a share
or a shared folder, the *server*, a *paired* person (backup server) - and *no attacker at all* where ordinary
use loses data or stops the sync.

## What became of it (0.9.37, branch `fix/audit5`, 2026-11-29)

Every finding fixed, by the rule of rounds; the audited commit is tagged `audit-5` (d9507fa). Each reproduction ends
without a `FAIL` now; together they are `npm run test:audit5`, in CI after the fourth audit's. Every script was seen
failing on `fix/audit5` before any change (two of them only on a second try - the first runs died of memory).

| # | Fixed how | Checked by |
|---|---|---|
| H1 | The replacement writes no note anew without the whole index: the index room listed (else it stops, nothing of the notes written), and every item of it opened and signed. A room the index does not name gets nothing sealed to anyone - neither the keys holders hold nor the next epoch; its items are written anew under the folder's tie the server names, which only opens what that folder's key sealed. | `replace-keys-unnamed-room.mts` (A, B) |
| M1 | The account records with each role where the member's access began (`AccountSettings.shareSince`: 0 with history, the share's epoch without; given again, the earlier). Renewing seals the server's list and the range after it only from there and up to the floor (`KeyRing.renewalEpochs`), the server's epoch for the room learned first as any it names - so a note not opened since it moved is known up to where it stands (the Notes' timing gap). Sharing with history seals up to the floor, a note's and a folder's. *Replace all keys* reseals a holder only if every epoch listed lies between where their access began and the room's epoch; otherwise they keep the keys they held. | `renew-seals-server-listed-epochs.mts` |
| L1 | A catch-up moves the room to the floor itself, never past it (whose key nobody revoked holds: every later epoch is past it), at most once a run per room; a rotation proves its epoch only as a step from one proven; and the floor rises to an epoch this device chose as soon as the server took the rotation (`KeyRing.moved`), not when it next names it - a revocation of a note not open here is never gone back from. `test:security`'s check of a server moving a note back now asks that nothing is written under an epoch the attacker holds, rather than past the revocation's. | `epoch-floor-creep-by-catchup.mts`, `test:security` |
| L2 | A room's folder is the index's alone (`roomFolder`); a note copied into a folder has it in the index before its handle opens (`forkInto`'s `registered`). The list in memory went. | `found-note-restart.mts`, `audit4/found-note-room-to-folder-owner.mts` |

Of the notes: an unreadable index item now stops the replacement before anything of the notes is written (H1's rule),
so `files` no longer purges what that item named; `resealAll` has no callers and was left.

**Known and left.** Shares made before 0.9.37 have no recorded start: renewing their members still seals what the
server lists at or below the floor - an epoch before a share without history among it, if the server lies. *Replace all
keys* bounds a holder's epochs by the room's epoch as the server names it during the replacement, not by the account's
floor (the replacement's rings know none, and the account's record may lag for notes not open when they moved): a
server lying about a room's epoch at exactly that moment can still have keys of epochs the room never reached sealed to
a holder. After a lying server raised a floor without proof, more than one rotation of the user's before the honest
server is restored blocks that note as before: each moves the floor one past it, and the catch-up then needs a longer
jump than the server takes.

## Summary

| # | Severity | Where | Who | What | Status |
|---|---|---|---|---|---|
| H1 | high | plugin, *Replace all keys* (0.9.36 H1's fix) | server + a member of any shared folder | "A room no index names is the folder's the server says" - and which rooms the index names is the server's too: hiding or damaging the index room makes every private note's keys go to a folder member (audit 3's H2 re-opened) | reproduced |
| M1 | medium | plugin, renewing a contact (0.9.36 M2's fix; the list since 0.9.34) | server + a contact | `renewFor` seals every epoch the server lists the contact as holding - history a share without history withheld, and keys of epochs the room never reached, on which the next revoke lands | reproduced |
| L1 | low | plugin (0.9.36 L2's fix) | server | A rotation the device chose proves its epoch - but the epoch is the server's floor plus one, and the server starts the rotation itself (`catchUpEpoch`): one round, no one typing, and after a restore the note is blocked for good | reproduced |
| L2 | low | plugin (0.9.36 M1's fix) | - | `found` lives in memory: a device that found a note offline and starts again before connecting makes the note's room the folder owner's, and the note never syncs | reproduced |

---

## High

### H1 - *Replace all keys* seals a private note's keys to a folder member again, through a room "no index names"

- **Where:** `packages/plugin/src/account/KeyReplacement.ts:119-121` (`folderOf`: the index's folder for a note
  `entries` has, otherwise `unnamed` - the server's `whole.folder`), `:192-198` (`unnamed.set(docId, whole.folder)`),
  `:125`, `:138-141`, `:145` (the index is whatever opened of the index room's whole log - nothing requires the room to
  be listed by `ownedRooms`, or every item of it to open; without it `files` is skipped and nothing complains),
  `:345-348` (`indexed`, through `unnamed` the server's folder, agrees with `named`), `:352-355` with `:403` (every
  epoch `whole.keys` lists for a holder sealed to them, their role taken from the record of that folder).
- **How:** 0.9.35 took a note's folder from the index alone and stopped when the server named another (audit 3, H2).
  0.9.36 keeps that for notes the index names and, for one it does not, takes the server's folder - so that a writer's
  room in the folder no longer stops the replacement. But *which* notes the index names is decided by the server as
  well: the index is the document built from the index room's whole log as the server hands it over. A server that
  - **A** leaves the index room out of `ownedRooms`, or
  - **B** flips a byte in every item of the index room's log (each is then "opens with no key", kept as its bytes,
    and applies nothing),

  makes every note of the vault unnamed. It then answers `wholeLog` of a private note with `folder: <one of the
  victim's shared folders>` and that folder's member as holder of every epoch. `indexed` and `named` are now both the
  server's folder, so they "agree"; `recipient` finds the member's role in the folder's record; and every key of the
  private note - the *new* ones, under which its whole history is written anew in the same request - is sealed to the
  member and signed by the victim. `sameTies` does not stop it: the server leaves the note's ties alone. With audit-4's
  `KeyReplacement.ts` put back for one run, both scenarios stop with "the server has the note in the folder ..., this
  vault's index in none" - the regression is 0.9.36's.
- **Impact:** every private note of every vault of the account - its entire history - readable by any one member of
  any folder the victim shares, at the moment the victim replaces every key because they suspect a compromise. The
  replacement reports success. With B, the damaged index items are written back as they are, and `files` runs with an
  empty index and purges every content of the vault's store on the server (reasoned: the scenario holds no files).
  Breaks invariant 32 ("a note's folder ...
  is the index's, never the server's answer") and 14.
- **Reproduction:** `packages/plugin/scripts/audit5/replace-keys-unnamed-room.mts` - the victim shares a folder, not the
  diary, with a contact; the "server" is a wrapper around the victim's `ownedRooms`, `wholeLog` and `rewrite`, as in
  audit 3's script; the sealed keys are taken from the rewrite request and opened with the contact's private key. A and
  B: one key of the diary sealed to the contact, who reads `"nobody else reads this\n"`. **Reproduced** (both).
- **Fix direction:** for a room the index does not name, seal nothing to anyone - neither the keys holders hold nor
  the rotation's: a writer's note in the folder needs none (the folder's members derive its tied epochs from the
  folder's keys), and nothing else of this account's should be unnamed. Keep its tie for the rotation if the server
  names one, or keep its bytes. And refuse to write notes anew without the whole index: the index room listed, every
  item of it opened - otherwise the replacement cannot tell a private note from a writer's.

## Medium

### M1 - renewing a contact seals every epoch the server lists for them (M2's bound misses the list it extends)

- **Where:** `packages/plugin/src/share/Sharing.ts:476-485` and `packages/plugin/src/share/Folders.ts:1800-1806` (`held`
  straight from `sealedEpochs`, every epoch in it sealed to the contact); `packages/plugin/src/account/KeyRing.ts:278-285`
  (`epochsSince`: only the range *after* the newest held epoch is kept at or below the floor); `KeyRing.ts:208-213` (a
  revoke moves to the floor plus one - a key sealed to someone never raises the floor).
- **How:** 0.9.36's comment on `epochsSince` names the danger exactly - "a key of an epoch the room never reached,
  sealed at the server's word, would open what is written there once the member is gone" - and caps the range it adds.
  The list the range extends is the server's word too, and is sealed whole. A server that lists the contact as holding
  - an epoch *before* a share made without history: the owner seals it, and the contact reads what the share withheld;
  - an epoch *after* the room's: the owner seals the key of an epoch the room never reached. The renewal rotates the
    note once; the owner's next rotation - revoking the contact - goes to the floor plus one, exactly that epoch, and
    the contact, revoked, reads everything written from then on.
  Listing *fewer* epochs works too since 0.9.36: listing `[0]` makes the range fill in every epoch up to the floor.
  For a folder the same holds with folder epochs, from which every note of the folder derives. The contact needs only
  to announce a replacement of their keys (signed with their own key) and hand over a new friend code - what every
  contact who really replaced their keys does.
- **Impact:** server and contact together break the two promises a share makes: "without history" and revocation. A
  revoked member keeps reading the note - or every note of a folder - for as many rotations as the server listed
  epochs ahead. Not worse for the list than before 0.9.36 (the list was trusted since M11's fix in 0.9.34, which
  checked *who*, not *which epochs*); 0.9.36 adds the "fewer" path and a guard that the list bypasses. The same pattern,
  unchanged, in `Sharing.share` with history (`Sharing.ts:367`: epochs `0..members.epoch`, the server's number) and in
  *Replace all keys* (`KeyReplacement.ts:352-355`: every epoch `whole.keys` lists, sealed under the *new* keys) -
  reasoned; the honest server refuses all three, a lying one takes them.
- **Reproduction:** `packages/plugin/scripts/audit5/renew-seals-server-listed-epochs.mts` - shared to read without
  history (the note at epoch 1, the contact holding `[1]`); the contact announces a replacement; the server's
  `meta.json` lists them as holding `0` and `3` too; a new friend code, renewed (`[0,1,2,3]`, the note at 2); revoked
  (the note at 3); the owner writes. With the keys handed to them the contact reads the line written before the share
  and `"written after the contact was revoked"`. **Reproduced** (both).
- **Fix direction:** seal nothing above the floor - for the list as for the range - and nothing the account did not
  give: record with the role the epoch a member's access began (a share without history starts at its epoch), and
  renew from there to the floor. Better still, record what the replacement left out (`renewNeeded` with the epochs) and
  renew the epochs the account itself knows the member held. In `share` with history: epochs up to the floor only.

## Low

### L1 - the owner's own rotation proves an epoch the server chose, and the server starts it (L2's fix bypassed)

- **Where:** `packages/plugin/src/account/KeyRing.ts:208-213` (`nextEpoch`: the floor plus one - and the floor rises
  with any epoch the server names within a jump of proof; `proposed` remembers it), `:302-307` (`learnEpoch`: named,
  the proposal is proof), `packages/plugin/src/SyncSession.ts:622-631` with `packages/plugin/src/share/Sharing.ts:529-546`
  (an epoch named *below* the floor makes the owner's device rotate by itself, `catchUpEpoch`); the same for a folder
  (`Folders.catchUpEpoch`).
- **How:** 0.9.36 lets no frame of the account's own prove an epoch, and lets "a rotation this device chose" prove
  one. But the epoch chosen is not independent of the server: with proof at P, the server names P + 1023 - the floor
  rises to it (not proof); then names P + 1022 - "behind", and the device moves the room on by itself to the floor plus
  one, P + 1024, which the server takes (a jump of two, the honest code) and names: proven. One round, with no one
  doing anything, moves the proof from P to P + 1024; every further round adds 1024 more. Restored from a copy taken
  before - the usual end of a compromise - the server stands at P; the catch-up needs P + 1025, more than the jump the
  honest server takes, and is refused.
- **Impact:** audit 3's L1 and audit 4's L2 again, now with one device, one round and no typing: once the honest server
  is back, nothing is written in the note again on any device of the account - a new one included, the floor being in
  the account's settings. Unsent text waits on the devices (reported as unsent). Low, as before.
- **Reproduction:** `packages/plugin/scripts/audit5/epoch-floor-creep-by-catchup.mts` - one desk; the lying server played
  by editing the room's `meta.json` between restarts (1023, then 1022), the honest one by restoring the data folder:
  floor and proof 1024 after the automatic catch-up; restored, `catchUpEpoch` refused (409), neither the desk nor a new
  phone gets a line to the server. **Reproduced.**
- **Fix direction:** a proposal proves its epoch only when the step was taken from proof (`next - 1 <= provenEpoch`); a
  floor the server raised without proof does not let the device's own rotation turn it into proof. And let an automatic
  catch-up not rotate past an unproven floor.

### L2 - a found note's room goes to the folder's owner after a restart (M1's fix holds in memory only)

- **Where:** `packages/plugin/src/share/Folders.ts:195` and `:899` (`found`, a set in memory, filled only by a `created`
  change), `:386-394` (`roomFolder`: the folder of the note's place for every note not in `found`),
  `packages/plugin/src/sync/DocStore.ts:945-970` (`created`, with `found`, is told only when the index first names the
  note), `DocStore.ts:580` (the folder fixed when the handle is made).
- **How:** the room is made on the server at the note's first subscribe. A device that finds a note in a writable
  folder's place without reaching the server - Obsidian opened offline, or a sync switched on while offline - asks about
  it and opens it, but its subscribe waits for a connection. Started again before that (the window left open, Obsidian
  closed), the device knows the note from its index: no `created` change, `found` empty, and `roomFolder` takes the
  place. The handle subscribes with the folder, the server makes the room the folder owner's (`claimInFolder`), and
  only then does `checkStrays` ask again. From there it is audit 4's M1 as it was.
- **Impact:** a private note never syncs: its text stays on the device that found it (unsent, reported), the account's
  other devices get an empty file, and the folder's owner owns the room for good. Narrower than M1: the find must happen
  offline and the device start again before it connects.
- **Reproduction:** `packages/plugin/scripts/audit5/found-note-restart.mts` - audit 4's M1 scenario, offline played by
  dropping the laptop's subscribe for that one note during its first run (the window stays open), then a restart online
  answering "move it back out": the colleague owns the note's room, the desk has `Salary.md` empty, the laptop reports it
  unsent. **Reproduced.**
- **Fix direction:** audit 4's: `roomFolder` from the index's `folder` alone for a note this account owns, and give
  `copyIn`'s new note its `folder` in the index before its handle opens (the reason the place still counts); or keep
  "found, not taken in" in the index entry rather than in memory.

## Notes

- **A share that ends inside a writable folder's place** was checked as another path to L2 (a note shared on its own,
  filed into a folder shared with the person, then revoked): it holds - `importHistory` makes the fork's room this
  vault's (`importFrames`) before `forkInto` opens it. Only a fork with nothing to import would reach `roomFolder`.
- **The migration's recheck (L1's fix) holds** for every case tried in the code: a snapshot past or at the place
  (compaction), a log written anew under replaced keys (compared by content), a snapshot made anew under another epoch,
  a crash while reading again (`afterSeq = lastSeq`, the recheck kept), a log gone or shorter (held). For an ordinary
  mismatch `otherLog` skips the frames from the compared one on until `caughtUp` holds the room, which reads it again
  from zero: nothing is dropped. One gap: a compared frame that does not open (`unreadable`) lets later frames move the
  cursor past the recheck's place, which is then never compared - reachable only with a frame the server made
  unreadable, not by a restore.
- **`epochsSince` caps at this device's floor**, which learns the epoch *Replace all keys* rotated a note to only when the
  note is opened afterwards (the replacement's rings record no epoch). A renewal on a device that has not opened the note
  since - one running `awaitingRenewal` right after its start, before the changed notes opened - leaves the skipped epoch
  out again, and `renewNeeded` is cleared. Timing dependent; reasoned.
- **`renewFor` reseals with the member's current role**, so a member made a writer since gets writer certificates for
  every epoch they held as a reader. Frames of past epochs are the class audit 3 left ("known and left"); noted only.
- **A key that exists but does not open** makes `VaultSocket.open` throw out of `applyFrame` (after `refresh`): the frame
  is not stalled, and is passed over once a later frame moves the cursor. Seen as "Cipher job failed" in `test:audit4`'s
  M2 script, harmless there (copies of frames applied before). Unchanged code.
- **`Sharing.resealAll`** trusts the server's list and checks no recorded role - but nothing calls it.
- **An unreadable index item during *Replace all keys*** (damaged on an honest server's disk) drops its entries from the
  index the replacement builds, and Yjs holds back later changes of the same client: their files are neither uploaded
  anew nor kept, so `files` purges them on the server. The devices upload what they hold again; earlier versions kept
  only on the server are gone. Since 0.9.35's kept bytes; noted.

## What became of each fix examined

| # | Holds? |
|---|---|
| H1 | The three stops are gone (A, B, C of audit 4 pass). But taking the server's folder for an unnamed room re-opens audit 3's H2 for a server that decides which rooms are unnamed (H1). `standsIn` takes the server's `whole.epoch`, so the server decides which epochs are past; that only lets a folder writer's frame through in epochs the devices take as past as well (audit 2's M9, accepted for the past), and the re-certification adds nothing a device would not take. A rotation with no keys (index and server disagree, server naming a folder) is accepted by the server; with an honest server it arises only in a race (the server's join ahead of the index), and the note is then unwritable until the index catches up - as it was already. Untaken items keep their bytes under the keys before: readable to whoever holds those, which a server lying at that moment has anyway. |
| M1 | Within a session yes: found notes stay this vault's, "move it back out" and "share" (`join`, `copyIn`) work, an evicted handle reopened keeps it. Not across a restart before the first subscribe (L2). Another device opening the note first needs its index frame at the server before the finding device's subscribe, which the order of a connection does not give (reasoned). A fork in a folder's place holds. |
| M2 | With an honest server yes: the range is exactly the epochs a replacement skipped, never past the room's epoch or the floor; the server's `reseal` takes only canonical integers after the newest held, up to the room's epoch, at most 1024 new, from the owner, nothing for a member with no keys. But the list the range extends is the server's, sealed whole (M1). |
| L1 | Yes (see Notes): the place is compared until the room caught up, and nothing of another log moves the cursor before it is held. |
| L2 | Own frames prove nothing now, and `writable` stalls nothing legitimate found: a new device, a note rotated many times, a member's device, the owner's device after another rotated - the account's epoch record keeps each within reach. But a proposal is proof, its epoch is the server's floor plus one, and the server starts the rotation (L1). |
| Joining window | The case-clash group now says what each choice does; matches `Joining` (merge and overwrite leave the server's file, taking the server's puts it in place). |
| `markWritten` | Moved only. |
| CI | `test:audit4` added after the third audit's step; no Docker file changed. |

## Regression check

`npm run test:audit4` on d9507fa: every attack of the fourth audit is still refused (5 scripts, all pass).
`npm run test:audit3`: every attack of the third audit is still refused (14; the restic part of `check-never-answers.mts`
skipped without `MYCEL_RESTIC`). H1 here re-opens the class of audit 3's H2 without failing its script: that script's
index names the diary, which still decides. `test:audit2` and `test:security` were not run again: nothing found here
touches what they attack, and no source was changed.
