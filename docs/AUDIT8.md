# Eighth audit (0.9.43 before 1.0.0, 2026-12-04)

The audit before 1.0.0, narrowed as the seventh was: what changed since the seventh audit, `git diff audit-7 HEAD` at
a6b659a (0.9.43) - the fixes of the seventh audit (0.9.39, never audited), a deleted vault's kept session and its card
(0.9.40), a member told that the owner's vault was deleted and a network gone noticed within seconds (0.9.41), contacts
not connected (0.9.41 to 0.9.43): about 1250 lines in 22 files under `packages/*/src`, and one CI step. Asked first
whether 0.9.43 breaks ordinary use (an honest server, crashes, restarts, a network gone and back, a laptop asleep, a
server restored from a backup, keys replaced, a vault deleted on the server and taken back, shares and folders as
designed), then what one attacker can do alone, and only briefly what needs several parties or a narrow timing. Changes
were followed into the unchanged code they meet. Done in a worktree of its own (branch
`worktree-agent-a624c7722914697f4`); nothing under `src/` was changed. Every reproduction is a script of its own:

```
packages/plugin/scripts/audit8/*.mts   real devices (harness.mts) or real parts (Session, KeyRing, VaultSocket) against an in-process server
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit8/<name>.mts`, or all of
them with `node scripts/test-audit.mjs 8`. As in the audits before, each prints `FAIL` where the attack works and
`EXPECTED SAFE` names what a fixed build must do.

Status: **reproduced** - run, the attack seen working; **reasoned** - traced in the code, not run;
**suspected** - depends on behaviour outside the code (Obsidian, a file system, a network).

Attackers as in `docs/AUDIT.md`: *anyone*, an *account*, a *contact*, a *member* (reader or writer) of a share
or a shared folder, the *server*, a *paired* person (backup server) - and *no attacker at all* where ordinary
use loses data or stops the sync. Each finding also names its class:
**ordinary use** (no attacker, or one who only reads what an honest server hands them), **one attacker alone**, or
**several parties or timing**.

## What became of it (0.9.44, branch `fix/audit8`, 2026-12-05)

The audit before 1.0.0 (the user, 2026-12-04: "dann kannst du den Audit-Agenten starten"); every finding fixed or, for one
half of L3, accepted with its reason (the user, 2026-12-05: "dann kannst du jetzt die Fixes machen"). The audited commit is
tagged `audit-8` (a6b659a). The three scripts end without a `FAIL` and are `npm run test:audit8`, in CI after the seventh
audit's; each was seen failing on `fix/audit8` before any change. M2 and M3 stop the sync with no attacker, so by the rule
(`CLAUDE.md`, Conventions) the fixes are audited once more, `audit-8..HEAD`.

| # | Fixed how | Checked by |
|---|---|---|
| M1 | Nothing joins a folder the server names below the folder room's floor: `join` refuses before anything is sealed or written (`FolderBehindError`), and `startingPoint` refuses any tie below the floor - for `startingPoints` too. The note stays where it was moved, unshared, and is asked about again once the folder moved on. | `move-in-under-revoked-folder-key.mts` |
| M2 | A revocation refused or unanswered drops its proposals (`KeyRing.refused`, for the folder room and every note of the rotation, or the note) and starts the catch-up at once (`Folders.revoke`, `Sharing.revoke`) - not held to once a run, each being someone's click. Taken by the server after all, the answer lost, the catch-up finds the room there and does nothing. | `refused-revocation-stalls-folder.mts`; `test:audit7`, `test:audit6` (`revoke-floor-missed-by-race.mts`) |
| M3 | Every message a connection queued in a room's chain is dropped once that connection ended (`VaultSocket.connection`, counted in `closedWith`); the next connection asks again from where the room stands, as it always did for what had not arrived. | `reconnect-old-caughtup-holds.mts`; `test:recovery`, `test:socket` |
| L1 | The card goes when its vault opens here (`openSync`), and `clearLocalVault` never clears the vault this device syncs. | reasoned, as found; `test:load`, `test:account` |
| L2 | `Sharing.forgetFolderStarts`: the start of everyone who had a note only through its folder goes when the owner moves it out and when the folder's share ends, as at a revocation. A member leaving on their own stays as the seventh audit left it (known and left): only the server's notice says so. | reasoned, as found; `test:folders` |
| L3 | `Contacts.redeem` refuses other keys for a contact pinned already unless they replaced theirs, before anything is sent - as the creator's side does (`handleRequest`). **Accepted:** "ours" still comes from the server's `keysReplacedAt` - it decides nothing but what Contacts shows, a server can withhold everything anyway, and the code it would have the person ask for can no longer re-pin anyone. | reasoned; `test:replace` |

Of the notes: the patience reset inside a waiting connection is left as it is - the server's own heartbeat ends such a
connection anyway.

## Summary

Nothing of class *one attacker alone* was found. Three medium findings of class *ordinary use*, all reproduced; three
low ones, reasoned.

| # | Severity | Class | Where | Who | What | Status |
|---|---|---|---|---|---|---|
| M1 | medium | ordinary use: a server restored from a backup, and the revoked member reading what it hands them | plugin, `Folders.join` (outside the diff; found following audit 7 H1's fix) | a member revoked from a folder | A note moved into a shared folder is written whole, as its starting point, under the folder epoch the server names - never compared with the folder room's floor. Restored from a backup taken before a revocation, the honest server hands the revoked member the whole text of every note the owner moves in while the folder waits to move on | reproduced |
| M2 | medium | ordinary use | plugin, audit 7 L3's fix (`KeyRing.revoking`) | - | A revocation the server refuses (the person left meanwhile, another device removed them first, a retry after a lost answer) leaves the floors raised - of the folder room and every note in it, on every device of the owner. Nothing catches up until the server names the epoch again on a new connection, and a catch-up within a minute of the refusal is skipped: every note of the folder is unwritable, what is typed waits, nobody is told | reproduced |
| M3 | medium | ordinary use (a network change during a catch-up) | plugin, `VaultSocket` (0.9.41's `lose` and `networkBack`) | - | A connection given up while its messages are still being applied, and the next one opened at once, takes the old connection's `caughtUp` for its own: the room is read again, **held**, and the person asked whether the server lost data or was restored. Nothing of the note is sent until they answer; "the server is right" replaces this device's unsent text (backed up) and is followed by every device of the account | reproduced |
| L1 | low | ordinary use, narrow | plugin, the deleted vault's card (0.9.40) | - | The card outlives a sign-in to the very vault, taken back elsewhere meanwhile; checked while offline after its old purge time, it is "gone" by the clock and clears the databases of the vault the device syncs, and lets go of its claim | reasoned |
| L2 | low | several parties | plugin, audit 7 L2's fix | server + a former folder member | Where a member's access to a note began (0 for a folder shared with history) is cleared only for notes still in the folder at a revocation - not for a note moved out of it, the folder's end, or a member leaving: shared with them later on its own without history, renewals and *Replace all keys* seal any epoch the server lists | reasoned |
| L3 | low | several parties | plugin, contacts not connected (0.9.41/0.9.42) | server + someone who can hand the user a code | The server's `keysReplacedAt` alone marks every contact "not connected" and asks for a new friend code; a code entered at a contact's entry re-pins their keys although they never replaced theirs - the creator's side refuses exactly that (audit 1, P5), the redeemer's side does not | reasoned |

---

## Medium

### M1 - a note moved into a shared folder is written under the folder epoch the revoked member holds

- **Class:** ordinary use - an honest server restored from a backup taken before a revocation (audit 7 H1's case), and
  the revoked member, a member again on the restored server, reading through the ordinary API with the folder key they
  kept. Nobody lies. It takes one ordinary action of the owner meanwhile: moving an existing note into the folder and
  saying yes when asked.
- **Where:** `packages/plugin/src/share/Folders.ts:1454-1464` (`join`: `const tie: FolderTie = { folder: folderId, epoch:
  state.epoch }` - the server's folder epoch - and `startingPoint(docId, epoch, tie)` when the folder has members);
  `:1415-1426` (`startingPoint`: `noteKeyUnder(docId, epoch, tie)` and `packAsOwner`, neither of which asks `epochHolds`
  or `tieAgrees`); called from `:1350` (a note moved in, `askMoveIn`) and `:1644` (`share`, the notes to join).
- **How:** audit 7 H1's fix makes a folder epoch part of a note's epoch: `tieAgrees` refuses a tie below the folder
  room's floor for `pack`, `mayEncrypt` and presence, the compactor asks `mayEncrypt`, and `Sharing.nextTie` ties a
  note's own rotation to at least the floor. `join` is a fourth way to write a note under a folder key, and it was left
  out: the note's whole state goes to the server as its starting point (`joinFolderNote` with `snapshot`), encrypted
  under the key derived from the folder epoch the server names. After a restore the folder room is behind its floor;
  its catch-up stops on the member the restored server lists again (`UnknownMembersError`, a window), and the folder
  waits. The notes already in it wait too (H1's fix holds there). A note moved in meanwhile does not wait: `join` ties
  it to the restored folder epoch and writes it whole.
- **Impact:** the whole text of every note the owner moves into the folder (or that a share of the folder takes in)
  while it waits is readable by whoever was revoked from the folder since the backup was taken; the restored server
  hands it to them as a member. Later edits of that note wait (H1's fix), so it is the text at the moment it moved in.
  Breaks invariant 33 ("a note's tie is part of its epoch: never written under a folder epoch below the folder's
  floor"). Mitigation: the move-in window names everyone the server lists in the folder - the revoked person among them
  - and the window about the listed member is shown at the start.
- **Reproduction:** `packages/plugin/scripts/audit8/move-in-under-revoked-folder-key.mts` - Team shared with a contact
  to read; a backup of the server's data; the owner revokes the contact (folder 1 -> 2, floor 2); the server is
  restored; the owner starts (the folder's catch-up stops on the listed member, the window is up) and moves
  `Diary.md` into `Team/`, answering "share". The diary's ties: `{"1": {"folder": ..., "epoch": 1}}`; the revoked
  contact, through their own API and the folder key of epoch 1, reads `"my private diary - moved into the folder after
  the revocation, for nobody but the folder as it is now\n"`. **Reproduced.**
- **Fix direction:** tie a joining note to `max(state.epoch, epochFloor(folderRoom))` as `nextTie` does - the server
  then refuses it until the folder moved on - or have `join` (and `startingPoint`, `startingPoints`, `folderStart`)
  refuse a folder epoch below the floor and wait, as `pack` does. A single check inside `noteKeyUnder` for a tie would
  cover every caller.

### M2 - a refused revocation leaves every note of the folder unwritable until a reconnect

- **Class:** ordinary use.
- **Where:** `packages/plugin/src/account/KeyRing.ts:265-267` (`revoking`: `raiseFloor(room, epoch, false)`, which also
  raises the account's epoch record, `:340`); `packages/plugin/src/share/Folders.ts:1733-1738` (`rotate`: the folder room
  and every note of the rotation `revoking` before `revokeFolder`; `retrying` retries only a 409);
  `packages/plugin/src/share/Sharing.ts:541-542` (the same for a note shared on its own); `KeyRing.ts:399-401` (a catch-up
  starts only from `learnEpoch`, when the server names an epoch below the floor - on a subscribe or a `rekey`);
  `KeyRing.ts:273-277` with `Folders.ts:1760` and `Sharing.ts:581` (`rotating`: a catch-up within `ROTATION_WAIT_MS` of the
  refused proposal is skipped, and nothing asks again); `Folders.ts:1764` (a folder is caught up once a run).
- **How:** audit 7 L3's fix raises the floors before the revocation is sent: "refused, the room is behind its floor and
  caught up past it". A refusal is answered over REST; the room's connection stays up and the server names no epoch on
  it, so no catch-up starts. The next connection names it - but if that comes within a minute of the refusal, the
  refused rotation still counts as waiting (`rotating`), every catch-up is skipped, and none is asked for again until
  the connection after. A second refusal in the same run is never caught up before Obsidian restarts (`caughtUp`).
  Ordinary refusals: the folder's dialog lists the members as they were when it opened, and the person detached or
  deleted the folder meanwhile (404 "not a member", answered before anything moved); another device of the owner removed
  them first; the first attempt went through and its answer was lost (a proxy's timeout - since 0.9.39 every note of the
  folder is in the rotation) and the owner tried again; a member added on another device meanwhile (400, a key missing).
- **Impact:** every note of the folder - and the folder's own document - is unwritable on the revoking device, and,
  through the epoch record, on every other device of the owner: what is typed stays unsent (the cloud says so; the log
  says "nothing is written under the earlier key"), nobody is told why, until a connection more than a minute after the
  refusal - minutes or days on a stable network - or until the next start. Nothing is lost while the device lives.
  For a note shared on its own the same, for that note.
- **Reproduction:** `packages/plugin/scripts/audit8/refused-revocation-stalls-folder.mts` - Team shared with a contact;
  the contact makes their own copy and leaves; the owner removes them from the dialog as it was drawn: "not a member",
  the folder at 1 with the owner's floor 2, the plan at 2 with the floor 3. The owner types in the plan, connected all
  along: nothing reaches the server in 30 s. A reconnect (the window's `offline`/`online`) within the minute: "a
  rotation of it waits for the server's answer; not caught up meanwhile" - still nothing. A reconnect after the minute
  moves the folder on and the line goes out. **Reproduced.**
- **Fix direction:** on a refusal of the revocation request, start the catch-up at once (the floor is known to be ahead,
  no need to wait for the server to say so), and drop the refused proposal so `rotating` does not hold it back; or raise
  the floor only to a pending mark kept with the floor (persisted, as L3's fix direction said) and take it back on a 4xx.
  Checking `members` before raising anything avoids the 404 case outright.

### M3 - the old connection's `caughtUp` is taken for the new one's: a note held, and the person asked

- **Class:** ordinary use - a network change while a backlog is applied: a phone moving from Wi-Fi to the mobile
  network, a cable pulled and put back, a network gone and back while a key fetch hangs on it.
- **Where:** `packages/plugin/src/sync/VaultSocket.ts:487-500` (`lose`: the old socket's handlers are dropped and
  `closedWith` runs at once - but the room chains keep what it delivered); `:559-571` (`networkBack`: connects at once);
  `:661-678` (`subscribe` replaces `registration.verify` with the place the room stands on now, `pending`);
  `:778-805` (`caughtUp`: no check of which connection it came from - `pending` is read as "the frame the cursor ends at
  is gone or different": `cursor.held = true`, read again from zero, `diverged`); `:716` (`enqueue`: one chain per room,
  shared by every connection).
- **How:** a connection delivers a room's frames and its `caughtUp` in one burst; the room's chain applies them one by
  one (a decrypt, a signature check, a Yjs update each). Given up meanwhile - by the system's `offline`, or by the
  liveness check -, the next connection subscribes at once on `online` (or after a second), and its `subscribe` sets the
  room's `verify` to the place the chain had reached. The old `caughtUp` still waits in the chain, ahead of everything
  the new connection brings; it runs, finds `verify` still `pending`, and holds the room as another log. Before 0.9.41 a
  network gone quietly left the socket open for minutes and the chain had drained long before; a reconnect waited a
  second at least.
- **Impact:** in ordinary use the note (any note with a backlog, typically after being offline) is held: nothing of it
  is sent, and the window "The server has other data than this device - it lost data, or it was restored from a backup"
  asks. "Upload" is harmless; "The server is right" takes the server's copy, this device's unsent text into a backup,
  and records a decision every other device of the account follows without asking - and a note whose last confirmation
  is older than such a decision follows it unasked here too (`Recovery.resolve`). A false alarm about the server's data,
  and edits replaced by a backup on a natural answer. Breaks invariant 19's premise (a hold means another log) and
  invariant 15's spirit (written, not sent, the person asked about something that did not happen).
- **Reproduction:** `packages/plugin/scripts/audit8/reconnect-old-caughtup-holds.mts` - one device writes 700 frames into
  a note; the other (same account) subscribes, its signature checks at a phone's pace (a few ms each), and at #22 the
  window says `offline`, then `online`. "the server's log is not the one this device knew (pending at #23); holding
  it": held, and `diverged` called twice; read calmly (the control), nothing is held. **Reproduced.**
- **Fix direction:** tie each queued task to the connection it came from (a generation bumped in `closedWith`) and
  drop a `caughtUp`, `snapshot` or frame of an earlier one; or have `subscribe` wait for the room's chain to drain
  before it replaces `verify` (`registration.chain.then(() => send subscribe)`).

## Low

### L1 - the deleted vault's card outlives a sign-in to the same vault, and "gone" by the clock clears its databases

- **Class:** ordinary use, narrow.
- **Where:** `packages/plugin/src/main.ts:1853-1858` (`openSync`: a card of the same account gets the new token and stays;
  nothing removes it when that very vault opens - 0.9.40 dropped the `deletedVault = null` after `openVault`);
  `packages/plugin/src/account/deletedVault.ts:73` (without an answer, "gone" once the card's `purgeAt` is past by this
  device's clock); `main.ts:1204` (`deletedSettled`: `clearLocalVault` for "gone"), `:1285` (the claim released).
- **How:** the vault is deleted, the card stands; it is taken back on another device; here the person signs in to it
  (its name, the same account) and it syncs. The card is cleared by the next check that reaches the server - every five
  minutes, or a reconnect (not the first connection of a start). Closed within those minutes and opened offline after the
  card's old `purgeAt` (a laptop asleep over a week's journey), the check at the start, or the next one, gets no answer
  and finds the vault "gone".
- **Impact:** the databases of the vault the device is syncing - documents, outboxes, log positions, the local history -
  are deleted while they are open, and the claim on the vault (invariant 36) is released while it syncs; the notice
  says the vault is gone from the server. Text survives in the files (their bases are in `state.json`), but edits typed
  offline after that until the next connection are not in any outbox (invariant 15), and another Obsidian vault on the
  computer may take the vault over.
- **Fix direction:** clear `settings.deletedVault` when `openVault` opens its vault id; never decide "gone" by the clock
  for a vault the device syncs now; let `clearLocalVault` refuse the running vault.

### L2 - audit 7 L2's fix covers only notes still in the folder at a revocation

- **Class:** several parties (server + someone once a member of a folder shared with history).
- **Where:** `packages/plugin/src/share/Folders.ts:1862-1871` (`revoke` clears the note's start only for notes the index
  has in the folder now); `:1890-1906` (`end`: nothing cleared); `:1491-1506` (`moveOut`: nothing cleared); a member
  leaving on their own clears nothing (audit 7, "known and left"); `AccountSettings.ts:277-280` (the earlier start counts).
- **How:** the start 0 recorded on each note's room by a folder shared with history stays where the note left the folder
  before the revocation, where the owner ended the folder's share, or where the member left. Shared with the same person
  later on its own without history, `setShareSince` keeps the 0, and renewals and *Replace all keys* seal any epoch the
  server lists them as holding.
- **Impact:** as audit 7 L2, for these paths: a lying server and that person read what was written in the note while
  they had no access. Narrow.
- **Fix direction:** keep the start that comes through a folder on the folder room only, and take the earlier of the
  note's and the folder's only while the person holds the folder; or clear the notes' starts wherever the folder's role
  goes (`end`, `moveOut`, a member leaving).

### L3 - a server can call every contact "not connected", and a code at a contact's entry re-pins keys never replaced

- **Class:** several parties (the server + someone who gets a code to the user - the out-of-band channel the code
  travels on).
- **Where:** `packages/plugin/src/share/Contacts.ts:184-190` (`unconfirmed`: "ours" from `keysReplacedAt`, the server's
  word in the account's own bundle); `packages/plugin/src/settings.ts:908` (the card asks for a new code, and takes one in
  a field of its own); `Contacts.ts:286-325` (`redeem`: the code's fingerprint binds the account and keys the *server*
  names as its owner; for an existing contact whose keys are not marked replaced, other keys are pinned all the same) -
  against `:399` (`handleRequest`, the creator's side, drops exactly that unless the contact replaced theirs).
- **How:** a server setting `keysReplacedAt` in the bundle makes the device show every contact as "You replaced all your
  keys, and they still know the ones before" and ask for a code from each. A code crafted with the contact's account id
  and the attacker's keys, which the server answers for as that contact's, passes the `from` check (0.9.42) and the
  fingerprint, and is pinned in place of the contact's keys. The second half predates the diff; the first makes the
  person ask for exactly such a code.
- **Impact:** a person in the middle for that contact, if the attacker also gets their code to the user. Display aside,
  `keysReplacedAt` and `confirmedAt` decide nothing (checked).
- **Fix direction:** in `redeem`, refuse other keys for an existing contact unless they replaced theirs (as
  `handleRequest` does); say "ours" only on this device's own record of a replacement it made, not the server's.

## Notes

- **The liveness check (0.9.41), apart from M3.** A push in flight when a connection is given up stays in `sending` and
  goes again on the next connection; an `ack`, `rekey` or `revoked` arriving on a connection given up is dropped and
  answered again on the next subscribe; refs are global, so a late ack never matches a new push. No two sockets are
  open as this device's: `connect` refuses while one is, `lose` clears it first, and the connect timeout and `online`
  check the socket they belong to. After `destroy` (stop, unload, disconnect, a deleted vault, a lock) no timer or window
  event connects again: the listeners and timers go with it, and every path to `connect` checks `closed`; a session is
  always destroyed through `SyncSession.stop` (invariant 26 holds). The server answers `ping` only on connections the
  upgrade authenticated, with a few bytes, no more than any other message costs; a pong ahead of its queue carries
  nothing a device reads.
- **A slow line.** The patience a connection gets after one lost for want of an answer starts afresh 60 s after the
  connection opened, also while it is still waiting for that answer (`VaultSocket.ts:523`): a single message longer than
  about a minute is never received. The server's own heartbeat (a ping every 30 s, queued behind that message) ends such
  a connection anyway, so this changes little in practice; a message of 10 to 30 s takes several attempts, each sent
  anew.
- **A deleted vault's kept session (0.9.40).** A start never unlocks it (`openSync` returns before `unlock` while it is
  kept and no token is stored). `storeToken` marks it no longer kept in the same write as the new token, and `adopt`
  stores the token before the new keys, so a crash in between never leaves the card believing in keys that are another
  account's; no path was found that syncs one account's vault under another's session or keys. *Disconnect this vault*
  resets the card with the settings and forgets the keys (invariant 36); a password change, a recovery or *Replace all
  keys* elsewhere makes the kept token refused (401), and the kept keys are forgotten. A lying server's "back" or
  "replaced" makes the device sign in and open the vault by its name: a vault deleted is found deleted again
  (`VaultDeletedError`), one made anew is joined as a new one (invariant 34 asks, its key and ids being new). A lying
  server's "gone" (or "replaced") clears the device's databases of the vault - as `purgedAt` already could since 0.9.24.
- **A member told of an owner's deleted vault (0.9.41).** The route lists only rooms the account can read now
  (`access` neither null nor `revoked`), each with its owner and the deletion's times - no member, no vault id; it is
  placed before `/:docId`. The plugin shows it (a notice once, the share mark, a reason in the end's notice) and decides
  nothing by it; a lying server can only mislabel. `tellMembersOfVault` names current members of the owner's rooms only.
- **Contacts (0.9.41 to 0.9.43).** `info.owner` is bound to the keys by the code's fingerprint; the `from` check refuses
  before anything is sent, so a code entered at the wrong entry stays usable. `confirmedAt` and `keysReplacedAt` change
  only what is shown (L3 for the server's word).
- **Audit 7 H1's fix, apart from M1.** A note waits for its folder in ordinary use only while the folder room is behind
  its floor; the owner's catch-up moves the folder and every note on, a member's device waits for the owner (by design,
  invariant 33). A note that left the folder is untied; a note the index and the server put in different folders waited
  before. The folder's end needs no floor: the owner's index no longer has its notes in the folder, and `tieAgrees`
  refuses the server's tie (audit 2 M9). Every note in every rotation: a large folder means one request with every note
  and an epoch-record entry per note, nothing worse.
- **The cloud and share marks** read the index and the contact list only; nothing there logs note text. The log view
  under This device renders entries as text.

## What became of each fix examined

| # | Holds? |
|---|---|
| Audit 7 H1 | For `pack`, `mayEncrypt`, presence, the compactor and a note's own rotations (`nextTie`), yes (`test:audit7` passes). Not for a note joining the folder (M1). Every note in every rotation: yes. |
| Audit 7 M1 | Yes: a catch-up goes one past the floor and raises none (`folder-history-catchup-to-floor.mts` passes). |
| Audit 7 L1 | Yes: `derived` is a getter, asked when it matters; no spread freezes it; a damaged frame of one's own note is held and asked about (`damaged-note-frame-waits.mts` passes). No misfire found for notes of someone else's or a folder's. |
| Audit 7 L2 | For notes in the folder at a revocation, yes. Not for a note moved out, the folder's end, a member leaving (L2). |
| Audit 7 L3 | The race it named is closed - the floor is up before anything is sent, and a restart keeps it. A refusal now stalls the folder (M2). |
| 0.9.40 deleted vault | The start guard, account separation and disconnect hold (Notes); the card outliving a sign-in to the same vault (L1). |
| 0.9.41 owner's vault deleted | Holds: display only, the route tells nothing beyond the rooms the account reads. |
| 0.9.41 liveness | Payloads kept, no second socket, invariant 26 holds; the old connection's `caughtUp` (M3); the patience reset (Notes). |
| 0.9.41 to 0.9.43 contacts | The `from` check holds and is bound by the fingerprint; `confirmedAt`/`keysReplacedAt` display only (L3 for the server's word). |
| CI | `test:audit7` added after the sixth audit's step; no Docker file changed. |

## Regression check

On a6b659a, nothing under `src/` changed: `npm run test:audit7` - every attack of the seventh audit refused (3 scripts).
`test:security` and `test:audit2` to `test:audit6` were not run again: nothing found here suggests a regression in what
they attack. Every script under `packages/plugin/scripts/audit8/` was run on this commit and prints `FAIL`. They are not
added to `package.json` or CI: as with the audits before, they become `npm run test:audit8` together with their fixes.
