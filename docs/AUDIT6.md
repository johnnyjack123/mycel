# Sixth audit (0.9.37 before 1.0.0, 2026-11-29)

An adversarial review of what changed since the fifth audit: `git diff audit-5 HEAD` at 4d7adff (0.9.37, the
merge of `fix/audit5`) - the fixes of the fifth audit's four findings, about 170 lines in 7 files under
`packages/plugin/src`, the changed check of `test:security` and one CI step. Every fix was asked three things: is it
complete, can its check be bypassed with input it does not expect, and does it break legitimate use. Changes were
followed into the unchanged code they meet. Done in a worktree of its own (branch
`worktree-agent-a8c700c89a2f6f590`); nothing under `src/` was changed. Every reproduction is a script of its own:

```
packages/plugin/scripts/audit6/*.mts   real devices (harness.mts) against an in-process server
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit6/<name>.mts`, or all of
them with `node scripts/test-audit.mjs 6`. As in the audits before, each prints `FAIL` where the attack works and
`EXPECTED SAFE` names what a fixed build must do. `npm run test:audit5` was run on this commit: see the end.

Status: **reproduced** - run, the attack seen working; **reasoned** - traced in the code, not run;
**suspected** - depends on behaviour outside the code (Obsidian, a file system).

Attackers as in `docs/AUDIT.md`: *anyone*, an *account*, a *contact*, a *member* (reader or writer) of a share
or a shared folder, the *server*, a *paired* person (backup server) - and *no attacker at all* where ordinary
use loses data or stops the sync.

## What became of it (0.9.38, branch `fix/audit6`, 2026-11-29)

Every finding fixed; the audited commit is tagged `audit-6` (4d7adff). Each reproduction ends without a `FAIL` now;
together they are `npm run test:audit6`, in CI after the fifth audit's. Every script was seen failing on `fix/audit6`
before any change. By the rule the user set after the fifth audit (`CLAUDE.md`, Conventions), M1 and M2 - a malicious
server and a second party, or a narrow timing - start no round of their own; H1 needs the same, but is high, which the
rule does not name: whether a seventh audit reads these fixes is the user's call (`docs/PROGRESS.md`).

| # | Fixed how | Checked by |
|---|---|---|
| H1 | *Replace all keys* takes this device's own copy of the vault's settings and index together with the server's logs (`KeyReplacement.localRecords`, the databases of a vault this Obsidian vault holds): an earlier state the server hands over cannot undo what was decided since. A device holding no copy goes by the server's, as before. | `replace-keys-replayed-records.mts` (A, B) |
| M1 | Sharing a folder with history seals a note's own epochs only up to what this account knows the note in (`ownEpochs`, `KeyRing.knownEpoch`). | `folder-history-own-epochs.mts` |
| M2 | Every rotation this device chose is kept until the server answers it, and `moved` raises the floor for exactly the epoch the request carried; no catch-up starts while a rotation of the room waits (`KeyRing.rotating`). | `revoke-floor-missed-by-race.mts` |
| L1 | A catch-up raises no floor, of the room or of a folder's notes; a device may write one past its floor, where such a catch-up moved a note that was not behind. | `folder-catchup-creeps-notes.mts` |
| L2 | A catch-up is marked done only once the server took it; a failed one holds nothing back. | `catchup-once-a-run.mts` |
| L3 | With its own copy of the index, an index item that does not open keeps its bytes; and a room whose keys derive from the account's own (`RoomCrypto.derived`: the index, the settings, own notes and folders) that comes back with the frame a device stood on in bytes its key does not open is held as another log - the index and the settings merged, a note asked about - instead of waiting for a key for good. | `replace-keys-damaged-index-item.mts` (the desk's next start too) |
| L4 | Sharing a folder with history records the start of that history on each note it seals own epochs of, too, so a member also given the note on its own is resealed and renewed. | `since-skips-folder-history.mts` |

`since-skips-folder-history.mts` was changed: after the replacement the contact confirms the owner's new keys with a new
friend code before their new device reads - until then a contact's devices take nothing signed with the replaced keys,
by design (`Contacts.markReplaced`); the script read without it, which no fix could satisfy. Of the notes:
`test:security`'s `sealedToAttacker` term is indeed empty (the server deletes a revoked member's keys) - the check stands
on `>= revokedAt`.

**Known and left.** A device holding no copy of a vault's records - one new to it, or one that does not sync that
vault - still goes by the server's logs in *Replace all keys*, and still stops on a damaged index item. A share recorded
before 0.9.38 whose note was in a folder shared with history has no start for the note: such a member is skipped by
the replacement, as found. The notes outside the diff - a member who left on their own keeps their role in the owner's
record; `renewFor` never rotates a note in a folder the person is not a member of - were not looked into.

## Summary

| # | Severity | Where | Who | What | Status |
|---|---|---|---|---|---|
| H1 | high | plugin, *Replace all keys* (0.9.37 H1's fix; the role check since 0.9.34) | server + someone revoked, or a folder member | The replacement decides by the account's settings and index as the server hands their logs over - and any earlier state of them is genuine: a prefix of the settings brings back a revoked person's role, a prefix of the index a note's past folder, and every key of the note goes to them | reproduced |
| M1 | medium | plugin, a folder shared with history (0.9.37 M1's fix incomplete) | server + a folder member | `Folders.ownEpochs` takes the note epochs from before a note joined the folder from the server alone: own-key epochs the note never reached are sealed to the member, and the note goes back under its own key when it leaves the folder | reproduced |
| M2 | medium | plugin, `KeyRing.moved` (0.9.37 L1's fix) | server + someone revoked | One proposal slot per room: a catch-up the server starts while a revocation waits for its answer takes the slot, `moved` finds another epoch, and the floor never reaches the revocation - the server goes back and the owner writes under a key the revoked person holds | reproduced |
| L1 | low | plugin, a folder's catch-up (0.9.37 L1's fix incomplete) | server | A folder catch-up moves every note of the folder with members of its own one past the epoch the server names, and `moved` raises its floor there unproven: two starts of Obsidian, nobody typing, and the note is blocked for good once the honest server is restored | reproduced |
| L2 | low | plugin, the catch-up once a run (0.9.37 L1's fix) | - | A note is marked caught up before its rotation is tried: one dropped request after a restore leaves the note unwritable until Obsidian starts again | reproduced |
| L3 | low | plugin, *Replace all keys* (0.9.37 H1's fix) | - (a disk) | One index frame damaged on the honest server's disk stops the replacement every time, and with it all sync on every device of the account, for good | reproduced |
| L4 | low | plugin, where access began (0.9.37 M1's fix) | - | A note's start is recorded per room, but its keys also reach a person through a folder shared with history: shared on its own without history as well, the person is taken for holding keys "never given" and skipped by the replacement - their new devices read the note empty | reproduced |

---

## High

### H1 - *Replace all keys* decides by an earlier state of the account's own records, as the server hands it over

- **Where:** `packages/plugin/src/account/KeyReplacement.ts:132-146` (the settings and the index are the documents built
  from the settings room's and the index room's whole log as `wholeLog` returns it - nothing else), `:249-254` (0.9.37:
  every item *present* opened and signed - not that the log is whole or current), `:356-359` (the note's folder from
  that index), `:373-379` (where access began, from those settings), `:417-439` (`recipient`: the contact, the role on
  the note, the role on the folder - all from those settings), `:400-405` (the next epoch sealed to every listed member
  with a role there).
- **How:** audit 5's H1 hid the index; its fix asks that the index room is listed and that every item of it opens and
  is signed. But every item the server ever stored opens and is signed - they are the account's own. A server that
  hands over a log *as it stood at an earlier moment* (a prefix by seq: Yjs builds exactly the earlier document) passes
  both checks, and the replacement then decides by that earlier state. Both of the records it decides by are such logs:
  - **A - the settings, before a revocation.** The person revoked is a contact with a role on the note again
    (`shareRole`), and where their access began is back (`shareSince`: 0 for a share with history, nothing at all for a
    share made before 0.9.37). The server lists them as holding every epoch of the note (`whole.keys`) and as a member
    (`whole.members`). `recipient` finds the role, the since-check finds every epoch at or after the start and none past
    the room's, and every key of the note - the *new* ones, under which its whole history, also what was written after
    the revocation, is written anew in the same request - is sealed to them, signed by the victim; so is the next epoch
    (`rotation.keys`), under which the account's devices write from then on (the note is no folder's, so `tieAgrees`
    does not stop it).
  - **B - the index, before a note left a shared folder.** The note is in the folder again (`indexed`), the server names
    the folder too (`named`), they agree, and a member of the folder is a recipient through their role on the folder.
    The note's keys of every epoch - also the own-key epochs after it left the folder - are sealed to the member.
  `sameTies` does not stop either: the server leaves the ties as they are. Nothing in the replacement compares with the
  settings and index the device itself holds (the replacing device has both in IndexedDB), and the server need forge
  nothing.
- **Impact:** at the moment the victim replaces every key because they suspect a compromise, a server working with
  someone the victim revoked (A) - or with any member of a folder a note ever lay in (B) - gets that note's whole
  history, written anew under the new keys, sealed to that person, including everything written after the revocation or
  after the note left the folder; with A also the key of the epoch every device writes under next. The replacement
  reports success. Any note, any revoked person: the server picks the moment. The same holds for a shared folder's
  room (reasoned, not run): with the settings as they stood before a folder member was revoked, every folder key - from
  which every note epoch spent in the folder derives - and the folder's next epoch are sealed to them. Breaks invariant 32 ("only what this
  account decided goes out ... a note's folder ... is the index's, never the server's answer" - the index here is the
  server's choice of which index) and 14. With B, files added after the replayed moment are also missing from the index
  `files` reads, and their content is purged from the server (reasoned; the devices upload what they hold again).
- **Reproduction:** `packages/plugin/scripts/audit6/replace-keys-replayed-records.mts` - A: a diary shared with a
  contact with history, then revoked, then written on; the "server" (a wrapper around `wholeLog` and `rewrite`, as in
  audit 5's script) hands over the settings log up to the seq before the revocation and lists the contact as holder and
  member: two keys and the next epoch sealed to them, and the revoked contact reads `"written after the revocation - for
  nobody else"`. B: a folder shared with a contact, a plan moved out of it, then written on; the server hands over the
  index log up to the seq before the move and names the folder: four keys and the next epoch sealed to the folder
  member, who reads `"written after it left the folder - for nobody else"`. **Reproduced** (both).
- **Fix direction:** never decide whom keys go to from a log the server chooses alone. The replacing device holds the
  settings and the index (y-indexeddb): take their union with what the server hands over (the CRDT merge - an earlier
  state adds nothing), and refuse to go on where the device holds neither (a device new to the account has to sync them
  first, through the cursor and its fingerprint check, invariant 19). Or require the server's logs to reach the last
  frame this device's cursor confirmed for those rooms (`lastSeq` and both fingerprints). The same for every room
  the replacement takes a decision from.

## Medium

### M1 - a folder shared with history seals own-key note epochs the server names (0.9.37 M1's bound misses `ownEpochs`)

- **Where:** `packages/plugin/src/share/Folders.ts:1653-1658` (for every note of the folder with `since === 0`, the
  epochs `ownEpochs` returns sealed to the new member - no floor), `:1698-1705` (`ownEpochs`: "the first epoch tied to
  this folder, or the room's epoch plus one" - both from `api.keys(docRoom)`, the server's word alone); where it lands:
  `:1478-1486` (`moveOut`: the next epoch untied, the note's own key) and `:1850-1861` with the server's `endFolder`
  ("every note goes back under the owner's own key").
- **How:** 0.9.37 bounds what a share with history seals by the floor - for a note (`Sharing.share`) and for the folder's
  own keys (`Folders.share`: `upTo = min(state.epoch, epochFloor)`). The third thing a folder's share with history seals
  is each note's epochs from before it joined the folder, under the note's *own* key. A server that says the note has
  no tie and stands eight epochs further on gets eight own-key epochs the note never reached sealed to the member. The
  honest server refuses them (`epochKeysOf(…, meta.epoch)`), a lying one keeps them. They stay unused while the note is
  in the folder (its epochs there are tied, keyed from the folder's keys) - until it leaves: moved out by its owner, or
  the folder's share ended. The next epoch is the floor plus one, one of those sealed to the member; `tieAgrees` has
  nothing to refuse (the epoch is untied and the index has the note in no folder).
- **Impact:** server and a folder member together read everything the owner writes in a note after it left the folder,
  or after the owner ended the folder's share - for as many rotations as the server named epochs ahead (up to a jump).
  The member keeps, by design, a fork of what they could read and nothing more (invariant 20). The class of audit 5's
  M1, through the path its fix left.
- **Reproduction:** `packages/plugin/scripts/audit6/folder-history-own-epochs.mts` - the owner shares the folder Team
  with a contact with history; the server's answer to `ownEpochs` alone says the plan has no tie and stands at 9 (it
  stands at 1): own-key epochs 0 to 9 sealed to the member; the owner moves the plan out (epoch 2, its own key) and
  writes; with the keys handed to them the member reads `"written after it left the folder - for nobody else"`.
  **Reproduced.**
- **Fix direction:** seal own-key epochs only up to the note's floor, as the rest of the share: `ownEpochs` capped at
  `min(first, epochFloor(docRoom) + 1)`, and the note opened (or its epoch learned) first, so the floor is where the note
  stands. Better, take the epochs before the note joined from this account's own record of when it joined (`join` knows
  the epoch it moved the note to).

### M2 - a catch-up the server starts during a revocation takes its proposal: the floor never reaches the revocation

- **Where:** `packages/plugin/src/account/KeyRing.ts:129` (`proposed`: one proposal per room), `:217-222` (every
  `nextEpoch` replaces it), `:228-233` (`moved`: nothing when the epoch is not the one in the slot);
  `packages/plugin/src/share/Sharing.ts:512-519` (`revoke`: `nextEpoch`, sealing, the request, then `moved`),
  `:552-571`/`:574-590` (a catch-up's `rotate(…, true)` calls `nextEpoch` for the same room),
  `packages/plugin/src/SyncSession.ts:624-633` (`epochBehind`: any epoch named below the floor starts it);
  `packages/plugin/src/share/Folders.ts:1763` (a folder's catch-up calls `nextEpoch` for every note of the folder with
  members of its own).
- **How:** 0.9.37 added `moved` so that "a revocation of a note not open here is never gone back from": the floor rises
  to the epoch of a rotation the moment the server took it, not when the server next names it - a server that never
  names it would otherwise keep the revoking device on the epoch before. But `moved` raises the floor only for the
  epoch in the room's single proposal slot. Between the revocation's `nextEpoch` and the server's answer the server
  can put another one there: it names an epoch below the floor for the note (a note let go is opened by saying
  `changed`; a note of a shared folder is reached through the folder room, which the owner always has open), the owner's
  device starts a catch-up, whose `nextEpoch` - the floor - takes the slot; the server drops the catch-up's request and
  answers the revocation. `moved(room, R)` finds the catch-up's epoch and does nothing. Neither the device's floor nor
  the account's record (`raiseEpochFloor`) ever reaches R. The server then names the epoch before the revocation again -
  equal to the floor, not below it, so no catch-up - and the owner's devices write under it.
- **Impact:** server and the revoked person together undo a revocation: everything the owner - and every device of
  the account, which takes the floor from the same record - writes after it is under a key the revoked person holds.
  The user saw "revoked". Exactly the harm `moved` was added against; the server controls every step of the timing.
- **Reproduction:** `packages/plugin/scripts/audit6/revoke-floor-missed-by-race.mts` - a diary shared without history
  (epoch 1, the contact holds 1), let go for memory; the owner revokes; the "server" (a wrapper around `members`,
  `rotateNote` and `revoke`) holds the answer, names epoch 0 (what the socket's `learn` does), drops the catch-up's
  request, then answers: revoked to 2, the owner's floor 1. The server goes back to epoch 1 (`meta.json`, as in
  `test:security`); the owner types; the revoked contact reads `"written after the revocation - for nobody else"` with
  the key of epoch 1 they held. **Reproduced.**
- **Fix direction:** keep every proposal until the server answers it (a set per room, or the epoch passed from
  `nextEpoch` to `moved` by the caller), and raise the floor in `moved` for exactly the epoch the request carried - the
  server took that request, whatever else was proposed meanwhile. And do not start a catch-up for a room while a
  rotation of it waits for its answer.

## Low

### L1 - a folder's catch-up moves its notes past their floor: the server creeps it with nobody doing anything

- **Where:** `packages/plugin/src/share/Folders.ts:1753-1766` (`rotationFor(…, catchUp)`: every note of the folder with
  members of its own through `nextEpoch(docRoom, note.epoch, catchUp)`), `:1715-1716` (`moved` for every note);
  `packages/plugin/src/account/KeyRing.ts:217-222` (a room *not* behind goes to `max(min(server, writable), floor) + 1`),
  `:228-233` (`moved` raises the floor there, unproven).
- **How:** 0.9.37's catch-up moves a room *behind* to its floor and no further. A folder's catch-up (started by the
  server naming the folder room below its floor, once a run) moves the folder room to its floor - and every note of the
  folder with members of its own by the same `nextEpoch(…, catchUp)`, where a note the server names at or above its
  floor is not behind: it goes one past the epoch named, up to a jump past what the device has proof of, and `moved`
  raises the note's floor there without proof. Run 1: the server names the note at proof + 1023 - its floor ends at
  proof + 1024. Run 2: the folder below its floor again - the note's floor one further. Restored from a copy taken
  before, the honest server is more than a jump below the note's floor; its catch-up is refused (409).
- **Impact:** audit 5's L1 again, for every note of a shared folder that is also shared on its own: nothing is written
  in it again on any device of the account (the floor is in the account's settings). Audit 5 accepted "more than one
  rotation of the user's before the honest server is restored"; here no one rotates anything - two starts of Obsidian
  suffice. Low, as before.
- **Reproduction:** `packages/plugin/scripts/audit6/folder-catchup-creeps-notes.mts` - a folder shared with a contact
  (to write), the plan in it also shared on its own, the contact's line proving its epoch (3); run 1 (folder below its
  floor, plan named 1026): floor 1027, proof 3; run 2: floor 1028; restored (plan at 3): the catch-up refused, the desk's
  line never reaches the server. **Reproduced.**
- **Fix direction:** in a catch-up, rotate only rooms that are behind, and those to their floor; a note at or above its
  floor is left where it is (its tie follows the folder's new epoch at its next rotation). Or let `moved` raise the floor
  only for a proposal that proves (a step from proof), and leave unproven proposals to the server naming them, capped as
  any named epoch.

### L2 - a catch-up is marked done before it is tried: one dropped request holds the note until the next start

- **Where:** `packages/plugin/src/share/Sharing.ts:563` (`caughtUp.add` before `rotate`), `:555-558`;
  `packages/plugin/src/share/Folders.ts:1743`, `:1735-1738`.
- **How:** 0.9.37 lets a catch-up run once a run per note and folder, against a server that starts one round after
  round. The mark is set before the rotation is tried and never taken off: a rotation that fails - a request dropped
  by a server just restored, a 409 retried too often, contacts not arrived yet (`memberKeys`), an unknown member - leaves
  the note behind its floor for the rest of the run. Nothing is written in it, nothing is tried again ("not moved on
  again before the next start"), not on the next reconnect either. Before 0.9.37 every reconnect tried again.
- **Impact:** after a restore of the server - the case the catch-up exists for - one failed request leaves a note
  unwritable until Obsidian is started again; what is typed waits, reported as unsent. On a phone that stays open for
  days, days. No data lost.
- **Reproduction:** `packages/plugin/scripts/audit6/catchup-once-a-run.mts` - the server goes back below the plan's
  floor; its first rotation request is dropped; afterwards the server answers everything, the desk types, reconnects
  and is asked to catch up again: refused, unsent; after a restart it syncs. **Reproduced.**
- **Fix direction:** mark the note only once the server took the catch-up's rotation (or count failed attempts apart
  and allow a few, spaced), so the once-a-run limit counts rounds the server *answered*.

### L3 - one damaged index frame on the server's disk stops *Replace all keys*, and all sync, for good

- **Where:** `packages/plugin/src/account/KeyReplacement.ts:249-254` (any item of the index that does not open or is
  signed by nobody stops the replacement); `packages/plugin/src/main.ts:1431-1455` (`carryOnReplacement`: every start of
  every device of the account carries it on before anything syncs - "nothing syncs until they are").
- **How:** 0.9.37 stops rather than write the notes anew without the whole index. The stop does not distinguish an
  attacker's damage from the honest server's: it keeps no checksum of a frame (`decodeFrames`), and one flipped byte in
  one index frame makes that item "open with no key" on every read. Audit 3 settled this for every other room (H3):
  "whatever no key opens ... keeps its bytes - never thrown away, and never a reason to stop", because a replacement that
  stops is carried on at every start, before anything syncs.
- **Impact:** an account whose index has one damaged frame on the server can no longer finish a replacement, and none of
  its devices syncs again until someone removes the frame from the server's disk by hand - the user has no way to.
  Rare (disk damage), total.
- **Reproduction:** `packages/plugin/scripts/audit6/replace-keys-damaged-index-item.mts` - one byte of the index's first
  frame flipped in `log.bin` while the honest server is stopped; the replacement stops ("1 item(s) of the vault index do
  not open"), the desk's next start stops the same way, and so does a phone of the account signing in.
  **Reproduced.**
- **Fix direction:** with H1's fix the replacement no longer depends on the server's index being whole: take the
  device's own index (and the union with the server's), and keep an item no key opens as its bytes as for every other
  room. Where nothing local exists, ask the person rather than stop for good.

### L4 - where access began is per room, and a folder's history reaches a note's room: a legitimate holder is skipped

- **Where:** `packages/plugin/src/account/KeyReplacement.ts:373-379` (a holder with any listed epoch before their
  recorded start gets nothing sealed anew - not even the epochs after it); `packages/plugin/src/share/Folders.ts:1653-1658`
  with `:1674` (a folder shared with history seals note epochs on the *note's* room, but records the start on the
  *folder's*); `packages/plugin/src/share/Sharing.ts:430` (a note shared without history records its start on the
  note's room); `packages/plugin/src/account/KeyRing.ts:311` (renewals drop the same epochs).
- **How:** a note in a folder shared with a person with history, and shared with them on its own without history - the
  supported "reached both ways, the higher role counts", say to let them write in one note. The person holds the note's
  epochs from before it joined the folder (the folder's history) and the direct share's epoch; the start recorded for
  the note's room is the direct share's. The honest server lists both; the replacement takes the earlier ones for keys
  "this account never gave them" and seals the person nothing - while it writes the whole note anew under keys they never
  get. Renewing them after they replaced their keys drops the same epochs.
- **Impact:** after the owner replaces every key, the person can no longer read the note's history from the server: a
  new device of theirs - and their backup server, which reads their vault with their keys - gets the note empty or
  without what was written before the folder; their existing devices keep what they hold. Nothing marks them for a
  renewal. No attacker needed.
- **Reproduction:** `packages/plugin/scripts/audit6/since-skips-folder-history.mts` - the plan moved into Team, Team
  shared with a contact with history, the plan shared with them on its own without history (they hold 0 and 2, their
  start is recorded at 2); a new device of the contact reads the plan whole before the replacement; the replacement
  seals them nothing ("holding epoch(s) 0, which this account never gave them"), and a new device of the contact
  afterwards reads `""`. **Reproduced.**
- **Fix direction:** record the start where the keys are sealed: a folder shared with history sets the start of each of
  its notes' rooms to 0 for that person (as `setShareSince` already keeps the earlier). And let the replacement reseal
  the epochs that are within the record and leave out only the others, rather than skip the person whole.

## Notes

- **`test:security`'s changed check still guards its scenario.** It asks for frames at or past the revocation's epoch
  where it asked for frames past it; the revoked person holds only epochs before the revocation's, so frames at it are
  as safe. The added term - no frame under an epoch the server's record seals to the attacker - is always empty: the
  honest server deletes a revoked member's sealed keys at the revocation (`rooms.ts`, `revoke`), and the record is read
  afterwards. The check rests on `>= revokedAt` alone. It never exercises `moved` either: the victim has the note open,
  and the honest server's `rekey` raises the floor first. M2's script covers the path the test does not.
- **`renewalEpochs` still seals epochs the room never reached**, up to proof + 1023, when the server names that epoch for
  the room in the same answer (`learnEpoch` raises the floor first, then epochs up to the floor are sealed). On the
  renewing device every later rotation goes past them. Another device of the account that has not heard of the raised
  floor (its settings frame withheld) revokes onto one of them - within the accepted "the floor protects only what a
  device knows"; noted because renewals now *create* such keys from the server's word.
- **The start of access is a Y.Map entry**: two devices sharing the same note with the same person at once (one with
  history, one without) keep whichever write wins, which may be the later start - L4's effect through a race.
- **L2's fix and a writer's other devices** (reasoned, not reported): a writer's new note in a folder gets its folder in
  a second index transaction (`Folders.created` after `ensure`). If the two leave as two frames, another device of the
  writer's account opening the note between them subscribes without the folder (`roomFolder` from the index alone) and,
  should its subscribe reach the server first, makes the room the writer's own - the place fallback 0.9.37 removed
  covered it. The creating device's subscribe normally comes first.
- **`Folders.end` does not call `moved`** for the notes it rotates (`Folders.ts:1857`), and notes without members of
  their own are moved by the server alone. Safe: the folder's notes leave the folder in the index (`finish`) and
  `tieAgrees` refuses every epoch still tied to the folder.
- **Outside the diff, noticed:** a member who leaves a note or folder on their own keeps their role and start in the
  owner's record (only a revocation clears it): a server listing them again has every later key sealed to them at the
  next rotation, renewal or replacement. And `Sharing.renewFor` does not rotate a note that lies in a folder
  (`if (!entry.folder)`), leaving it to `Folders.renewFor` - which rotates only folders the person is a member of: a note
  of a folder shared with the person only on its own is not moved on when they renewed, and whoever took their keys
  before opens its current epoch.

## What became of each fix examined

| # | Holds? |
|---|---|
| H1 | Against a hidden or damaged index, yes: an unnamed room gets nothing sealed and its next epoch is sealed to nobody; a writer's room in a folder is written anew under the server's tie (its items open only with that folder's keys, and the owner's re-certification is bound to that room and epoch). But "the whole index" is checked as "every item present", and an earlier state of the index or the settings is every item present (H1). And the stop on an unreadable item cannot tell disk damage from an attack (L3). |
| M1 | For the list and the range, and for a note's and a folder's own keys shared with history, yes; the start is cleared with the role, kept as the earlier when given again, and renewals learn the room's epoch first. Missed: a folder's share with history still seals note epochs by the server's word (M1), and the start is per room while a folder's history reaches the notes' rooms (L4). `learnEpoch` from a renewal can start catch-ups and raise floors, as opening the note always could - nothing new. |
| L1 | A catch-up of a room behind goes to the floor and proves nothing; `moved` raises the floor at once. But the single proposal slot lets a catch-up the server starts make `moved` miss a revocation (M2); a folder's catch-up still moves notes that are not behind past their floor (L1); and the once-a-run mark is set before the attempt (L2). Two catch-ups needed in one run (a restore, then another) wait for the next start - by design. |
| L2 | Yes: a room's folder is the index's alone, and `copyIn` gives the new note its folder before its handle opens; a note found offline and a restart in between now keep their room this vault's. A writer's other devices rely on the folder arriving with the note's first index frame (Notes). |
| `test:security` | Holds for its scenario (Notes). |
| CI | `test:audit5` added after the fourth audit's step; no Docker file changed. |

## Regression check

`npm run test:audit5` on 4d7adff: every attack of the fifth audit is still refused (4 scripts, all pass).
`npm run test:security`: passes (exit 0, no `FAIL`), its changed check included. Nothing under `src/` was changed by
this audit; `test:audit2` to `test:audit4` were not run again - nothing found here touches what they attack. Every
script under `packages/plugin/scripts/audit6/` was run on this commit and prints `FAIL` (L1's needed its contact's line
to prove the plan's epoch; without one, the restored server stood close enough to the floor for the catch-up to pass).
