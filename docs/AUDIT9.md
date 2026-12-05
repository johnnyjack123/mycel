# Ninth audit (0.9.44 before 1.0.0, 2026-12-05)

A round on fixes: the eighth audit (`docs/AUDIT8.md`) found three medium findings in ordinary use and three low ones, and
0.9.44 fixed them. M2 and M3 stopped the sync with no attacker, so by the rule (`CLAUDE.md`, Conventions) their fixes are
audited once more. Scope: `git diff audit-8 HEAD -- ':(glob)packages/*/src/**'` at b8b8de0 (0.9.44) - about 140 lines in 8
files under `packages/plugin/src` (`Folders`, `Sharing`, `KeyRing`, `VaultSocket`, `Contacts`, `AccountSettings`,
`SyncSession`, `main.ts`), and the CI step that adds `test:audit8`. Narrowed as the seventh and eighth were: asked first
whether 0.9.44 breaks ordinary use (an honest server, crashes, restarts, a network gone and back, a laptop asleep, a server
restored from a backup, keys replaced, shares and folders as designed), then what one attacker can do alone, and only
briefly what needs several parties or a narrow timing. Each change was followed into the unchanged code it meets. Done in a
worktree of its own (branch `worktree-agent-ae2249480ae473004`); nothing under `src/` was changed (one probe, below, was
reverted). Every reproduction is a script of its own:

```
packages/plugin/scripts/audit9/*.mts   real devices (harness.mts) against an in-process server, or the real AccountSettings
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit9/<name>.mts`, or all of
them with `node scripts/test-audit.mjs 9`. As in the audits before, each prints `FAIL` where the attack works and
`EXPECTED SAFE` names what a fixed build must do.

Status: **reproduced** - run, the attack seen working; **reasoned** - traced in the code, not run;
**suspected** - depends on behaviour outside the code (Obsidian, a file system, a network).

Attackers as in `docs/AUDIT.md`: *anyone*, an *account*, a *contact*, a *member* (reader or writer) of a share
or a shared folder, the *server*, a *paired* person (backup server) - and *no attacker at all* where ordinary
use loses data or stops the sync. Each finding also names its class:
**ordinary use** (no attacker, or one who only reads what an honest server hands them), **one attacker alone**, or
**several parties or timing**.

## What became of it (0.9.45, branch `fix/audit9`, 2026-12-05)

Every finding fixed (the user, 2026-12-05: "yes, do it exactly like that" - M1 as proposed, in three parts). The audited commit is
tagged `audit-9` (b8b8de0). The four scripts end without a `FAIL` and are `npm run test:audit9`, in CI after the eighth
audit's; each was seen failing on `fix/audit9` before any change. M1 stopped the sync between two people with no attacker,
so by the rule (`CLAUDE.md`, Conventions) the fixes are audited once more, `audit-9..HEAD` (the user: "exactly like that").

| # | Fixed how | Checked by |
|---|---|---|
| M1 | Three parts. The server keeps every `replaced` word of an account when it replaces its keys again, dropping only requests and replies (`ContactStore.replaced`): the first, signed with the key a contact pinned, marks the replacement. A device waits with a word from someone not in its contact list yet instead of dropping it. `confirmedAt` is set only once the other side answered (`pin(..., answered)` from `handleRequest`/`handleReply`, never from `redeem`). And a code with other keys for a contact never heard to replace theirs is no longer refused outright: `redeem` throws `NewKeysError`, nothing sent, and takes it with `takeNewKeys` once the person says in `NewKeysModal` that it came from that contact (both code fields in Contacts) - the trust any new contact's code asks for, said out loud. | `replaced-twice-contact-locked-out.mts` (now through the server's kept word); `test:replace` - a contact whose word was lost: the code not taken unasked, still open, taken once the person says so, connected again |
| L1 | A note moved into a folder of this vault that waits is not asked about: the move-in asks the server first (`folderBehind`), and a refusal in `join` meanwhile is caught - either way the person is told once (`waits`, folder news) and the note is left (`waiting`) until the folder moved on: a catch-up of it here (`movedOn`), or the server asked again at most twice a minute while the pass meets the note (`recheckWaiting`). | `move-in-refused-asked-again.mts` |
| L2 | The catch-up after a refused revocation is tried again - after 2 s, 5 s, 15 s, 30 s, 1, 2 and 5 minutes - until it went through or the sync stopped (`catchUpRefused` in `Folders` and `Sharing`, which got a `stop`; `catchUpEpoch` says whether the room is past the floor). A revocation that failed while its rotation was made drops every waiting proposal of its rooms too (`KeyRing.refused(room)`). | `refused-revocation-catchup-once.mts`; `refused-revocation-stalls-folder.mts` |
| L3 | `AccountSettings.forgetStarts`: one pass over the settings and one change for every note of the folder. | `ending-large-folder-blocks.mts` - changed: it drove the per-note algorithm itself, so it now calls what `end` calls and checks that every start went (37 ms for 5,000 notes, one update) |
| L4 | `revoke` and `end` forget the starts of the folder's notes in the trash too (`ownNotesOf`). | reasoned, as found |

## Summary

Nothing of class *one attacker alone* was found, and no way past any of the six fixes. One medium finding of class
*ordinary use*, caused by L3's fix and reproduced: a contact whose key replacement this account never took (they replaced
their keys twice while its devices were away) can no longer be connected again by a friend code at all, either way;
before 0.9.44 a code from them did it. Four low ones: three of class *ordinary use* (two reproduced, one measured) and one
of class *several parties*, reasoned.

| # | Severity | Class | Where | Who | What | Status |
|---|---|---|---|---|---|---|
| M1 | medium | ordinary use, uncommon (a contact replacing their keys twice while this account's devices are away) | plugin, audit 8 L3's fix (`Contacts.redeem`); server `ContactStore.replaced` | - | A contact's replacement is marked only on their signed word, checked against the key pinned for them, and the server keeps only the newest notice: after two replacements the one left is signed with a key this account never pinned, and is dropped. 0.9.44 now refuses the code from them (the creator's side always refused the other direction): the two can never connect again except by removing the contact, which ends every share between them. Meanwhile both sides can show each other as connected | reproduced |
| L1 | low | ordinary use | plugin, audit 8 M1's fix (`Folders.join`, `askMoveIn`, `checkStrays`) | - | A move-in refused because the folder waits (`FolderBehindError`) is silent - only the log says so - and the same window comes back at every pass of the folder (every change of the vault or files index), "share" refused each time, for as long as the folder waits | reproduced |
| L2 | low | ordinary use, narrow (a request failing right after a refused revocation, the socket staying up) | plugin, audit 8 M2's fix (`Folders.revoke`, `Sharing.revoke`) | - | The catch-up after a refused revocation is tried once; failed, nothing tries again until a new connection, and audit 8 M2's stall is back in full: every note of the folder unwritable on every device of the owner | reproduced |
| L3 | low | ordinary use (a large folder) | plugin, audit 8 L2's fix (`Folders.end`, `AccountSettings.sinceHolders`) | - | Ending a folder's share scans the whole settings map once per note: quadratic, on the main thread - about 10 s on this laptop for 5,000 notes, plus a settings update per note and member | reproduced (measured) |
| L4 | low | several parties | plugin, audit 8 L2's fix (and audit 7 L2's) | server + a former folder member | Starts are forgotten only for live notes: a note in the trash when the folder's share ends or the member is revoked keeps its start 0; restored and shared with them on its own without history, renewals seal any epoch the server lists | reasoned |

---

## Medium

### M1 - a contact whose replacement this account never took can no longer be connected again

- **Class:** ordinary use, uncommon. No attacker: a contact replaces all their keys twice (a suspected theft, then once
  more - the first broke off, or they were still not sure) while this account's devices are away, or replaced them with a
  plugin before 0.9.34, whose notice carried no signature. Nobody lies.
- **Where:**
  - `packages/plugin/src/share/Contacts.ts:304-312` (`redeem`, new in 0.9.44: other keys for a contact pinned already are
    refused unless `replacedAt` is set);
  - `:369-383` (`replaced`: the replacement is marked only on a notice signed with the signing key pinned now - one
    signed with any other key is "without their signature", dropped);
  - `:346-366` (`processInbox`: a dropped item is marked done, and the server deletes it for every device of the account);
  - `packages/server/src/contacts.ts:234-253` (`ContactStore.replaced`: before delivering a replacement's notice it deletes
    everything from that account in every inbox - `items.filter((item) => item.from !== account)`, the earlier `replaced`
    notice included);
  - `packages/plugin/src/account/Session.ts:595` (each notice is signed with the key being replaced, so the second
    replacement's notice is signed with the first replacement's key);
  - against `Contacts.ts:403-411` (`handleRequest`, the creator's side: drops a redemption with other keys for a contact
    not marked replaced, as since audit 1 P5).
- **How:**
  1. Anna and Carl are contacts and share notes. Carl's devices are away (a holiday, a phone left off).
  2. Anna replaces every key, and a few days later again. The server's first notice to Carl - signed with Anna's original
     signing key, which Carl pinned - is deleted by the second. The second is signed with the key of Anna's first
     replacement, which Carl never pinned.
  3. Carl comes back: "the server says Anna replaced their keys, without their signature; kept as they are". The item is
     done and gone. Carl's device never marks Anna replaced, and his Contacts shows her as connected. Nothing syncs between
     them either way: Carl checks Anna's signatures with her old key, and Anna's device seals to Carl as ever while Carl
     seals to Anna's old key.
  4. Anna's card says "You replaced all your keys, and Carl still knows the ones before" and offers a new friend code
     both ways. Neither works:
     - Anna's code: Carl's `redeem` refuses it, before 0.9.44 not - "That code carries other keys than the ones you know
       for Anna, who did not replace theirs. Nothing was sent." The message tells Carl the opposite of what happened.
     - Carl's code: Anna's `redeem` sends the request, but Carl's `handleRequest` drops it ("a contact already, with other
       keys"). Anna's `redeem` has already pinned Carl with a new `confirmedAt` (`Contacts.ts:136`, at the redemption, not
       the reply), so her card goes and she sees him connected too.
  5. Only Carl removing Anna as a contact - which ends every share between them, everything forked - and adding her anew
     connects them again. Anna removing Carl does not: her signed removal is checked with the key Carl pinned, and he keeps
     her.
- **Impact:** the sync between two people stops with no attacker, and the documented way back - a new friend code, which
  worked in 0.9.43 - no longer exists. What remains ends every share between them: notes go on as forks (nothing lost),
  folders end, and everything must be shared again. Until then both sides can show each other as connected - the state
  0.9.41's card was made to end. The same follows from one replacement whose notice was taken by none of Carl's devices:
  - made before signed notices (0.9.34), whose unsigned notice the contact's devices read only with a later plugin,
    which drops it - a pair of test accounts may be in this state if a replacement was tried between 0.9.6 and 0.9.33;
  - or dropped as done by a device of Carl's whose contact list had not arrived yet, or still pinned Anna's previous key
    (another device of Carl's had just confirmed her).
- **Reproduction:** `packages/plugin/scripts/audit9/replaced-twice-contact-locked-out.mts`.
  - Steps: Anna shares a note with Carl to write; Carl shuts down; Anna replaces her keys twice; Carl starts.
  - Seen: Carl's inbox holds 1 notice of Anna's replacement; Carl marked Anna replaced: false; Carl's Contacts shows Anna
    connected, Anna's shows `ours`. Carl entering Anna's code is refused ("who did not replace theirs"). Anna entering
    Carl's code is "taken", Carl's device drops it, and afterwards both show each other connected. Carl's copy of the
    note stays at `"shared\n"`.
  - Probe: with only the new check in `redeem` disabled, the same script ends `ALL PASS`. Carl's redemption of Anna's code
    re-pins her and the note syncs: the regression is 0.9.44's (the probe was reverted).
  - **Reproduced.**
- **Fix direction:** keep the earlier notices, so that one signed with a key the device pinned is always there:
  - have `ContactStore.replaced` delete only `request`/`reply` items from the account, not its earlier `replaced` notices
    (the device marks on the first it can verify and drops the rest);
  - in `processInbox`, treat a `replaced` item for a contact not known yet, or not verifiable with the key pinned now, as
    `wait` rather than done, so another device of the account can take it.
  - Failing that, let `redeem` at the contact's own entry take other keys after an explicit question showing both
    fingerprints ("only if they gave you this code themselves"), rather than refusing outright. The out-of-band code is
    the trust anchor in L3's attack too.
  - Set `confirmedAt` only when the code's creator answers (`handleReply`), not at the redemption.

## Low

### L1 - a move-in refused while the folder waits is silent, and asked about again and again

- **Class:** ordinary use - a server restored from a backup taken before a revocation (audit 8 M1's own case, its
  catch-up stopped on the member the restored server lists, a window the person has not answered yet), or the seconds
  after a refused revocation.
- **Where:**
  - `packages/plugin/src/share/Folders.ts:1472` (`join` throws `FolderBehindError`);
  - `:1356-1358` (`askMoveIn`: the error leaves the function after the person answered "share" - nothing records the
    answer, no news);
  - `:746`, `:794`, `:913`, `:942-944` (every caller only logs it);
  - `:730-746` (`checkStrays`: a note of the owner's lying in the folder's place, not in it, is asked about at every pass
    once `decideMs` has passed since it moved);
  - `packages/plugin/src/SyncSession.ts:657-671` (every change of the vault index or the files' index schedules a pass of
    every folder).
- **How:** the owner moves an existing note into the folder and answers "share". `join` refuses, as 0.9.44 intends. The
  window closes as if it had worked; the note stays where it was dropped, unshared. The next pass of the folder - any note
  created, renamed or deleted, any file changed - finds it again and opens the same window. Answered "share" again, it is
  refused again. Closed without an answer, it is left alone until the next start, still unshared, still not explained.
  The window's own `FolderBehindError` message ("nothing goes into it until then") reaches only the log.
- **Impact:** nothing leaks and nothing is lost. But the person is asked the same question again and again with nothing
  happening, and is never told that the note is not shared or why. The only hint is the separate window about the member
  the server lists, which says nothing about this note. Once the folder moved on, the next ask works.
- **Reproduction:** `packages/plugin/scripts/audit9/move-in-refused-asked-again.mts` - audit 8 M1's setting (Team shared
  to read, a backup, the contact revoked, the server restored). The owner moves `Diary.md` into `Team/` and answers
  "share"; it does not join (as intended). Four notes are then made elsewhere, 3 s apart (`folderDecideMs` is 2 s in the
  harness, 30 s in the plugin): "asked about Team/Diary.md 6 time(s), share answered each time; news naming it: []".
  **Reproduced.**
- **Fix direction:** catch `FolderBehindError` in `askMoveIn`, tell the person once (folder news: "Diary waits until the
  folder moved on"), and keep the note out of `checkStrays` until the folder room's floor is reached - then ask again, or
  join it at once with the answer kept.

### L2 - the catch-up after a refused revocation is tried once

- **Class:** ordinary use, narrow - a revocation refused (the person left meanwhile, a retry after a lost answer) or not
  answered, and the catch-up's own request failing as well (the same proxy's 502, the same network dropping a request),
  while the vault's socket stays up.
- **Where:**
  - `packages/plugin/src/share/Folders.ts:1884-1893` and `packages/plugin/src/share/Sharing.ts:556-564` (one
    `void this.catchUpEpoch(id, true)`);
  - `Folders.ts:1797-1801` and `Sharing.ts:621-625` (a failed catch-up is logged; nothing schedules another);
  - `packages/plugin/src/account/KeyRing.ts:390-411` (the next catch-up comes only from `learnEpoch` - a subscribe or a
    `rekey`).
- **How:** the floors `revoking` raised stay, as they must; the immediate catch-up is the only thing that moves the room
  past them on a connection that stays up. If its `folderState` (or `members`) or its rotation fails, the room is behind
  its floor until the next connection. The proposals are dropped now, so a reconnect within the minute does catch up.
  - On a stable desktop the next connection may be hours away.
  - The epoch record holds the other devices of the owner too, so on all of them the folder's notes cannot be written
    until each reconnects.
  - A related path: a 409 attempt in `Folders.rotate` raised the floors, then the retry's `rotationFor` throws before
    `revokeFolder` (a member just added on another device whose recorded role has not arrived). The retry's
    proposal (`raises`) is left behind, and the catch-up `revoke` starts is skipped by `rotating`. That is audit 8 M2's
    original behaviour, reasoned, timing.
- **Impact:** audit 8 M2 in full, for these cases: every note of the folder - or the note - cannot be written. What is
  typed waits unsent, the cloud says so, nobody says why, until a reconnect. Nothing is lost while the device lives.
- **Reproduction:** `packages/plugin/scripts/audit9/refused-revocation-catchup-once.mts`.
  - Steps: audit 8's setting; the contact leaves; the owner removes them ("not a member"). The catch-up's first request
    fails once, as a proxy's 502 would; everything after it works.
  - Seen: "the folder at 1, the owner's floor 2; the plan at 2, its floor 3". The owner types in the plan, connected all
    along: nothing reaches the server in 30 s.
  - **Reproduced.**
- **Fix direction:** retry a failed refused-catch-up with a backoff while the floor stands above the server's epoch (or
  have every successful REST answer naming an epoch go through `learnEpoch`). In `Folders.rotate`, drop a retry's
  proposals when its `rotationFor` throws (`refused` for whatever `nextEpoch` registered).

### L3 - ending the share of a large folder blocks the main thread, quadratically

- **Class:** ordinary use (a folder of a few thousand notes, ended by the owner or by deleting the folder).
- **Where:**
  - `packages/plugin/src/share/Folders.ts:1931-1933` (`end`: `forgetFolderStarts(docId)` for every live note of the
    folder);
  - `packages/plugin/src/share/Sharing.ts:237-242` (without accounts it asks `sinceHolders`);
  - `packages/plugin/src/sync/AccountSettings.ts:277-284` (`sinceHolders`: `map.forEach` over every key of the settings
    map - which holds an epoch record per room, every note of every folder rotation since 0.9.39, and a role and a start
    per room and member);
  - `:262-266` (each cleared start is a transaction of its own).
- **How:** N notes times a scan of a map that grows with N. The same per moved-out note (`moveOut`), but that is one
  request each anyway.
- **Impact:** measured with the real `AccountSettings`, a folder shared with history to three people, on this laptop:
  - 500 notes: 0.1 s;
  - 2,000 notes: 1.3 s;
  - 5,000 notes: about 10 s of a blocked main thread, and 15,000 settings updates, each an outbox piece of the settings
    room on a device.
  Obsidian's listeners on the settings document come on top, and a phone takes several times as long. Obsidian freezes
  meanwhile; nothing is lost.
- **Reproduction:** `packages/plugin/scripts/audit9/ending-large-folder-blocks.mts` - "5000 notes in the folder, 20000
  settings entries: ending its share takes 9853 ms on the main thread, 15000 settings updates". **Reproduced (measured).**
- **Fix direction:** collect the holders once per call of `end`: one scan of the map, grouped by room. Clear them in one
  `transact` (an `AccountSettings` method taking the rooms).

### L4 - L2's fix forgets starts only for live notes

- **Class:** several parties (the server + someone once a member of a folder shared with history), as audit 8 L2.
- **Where:** `packages/plugin/src/share/Folders.ts:1897-1899` (`revoke`) and `:1931-1933` (`end`): both iterate
  `this.index.live()`; a note in the trash is not live, though its index entry still names the folder. The same holds for
  audit 7 L2's revocation loop, which this replaced.
- **How:** a note of the folder deleted (for everyone in it, restorable from the trash) keeps the revoked member's start
  0. Restored from the trash it comes back into the folder (the folder's tombstone is revived for everyone), without
  them. Shared with them later on its own without history, `setShareSince` keeps the 0, and renewals and *Replace all
  keys* seal any epoch the server lists them as holding. The same is left behind by `end`; whether such a note can be
  shared on its own afterwards was not followed (`revive` keeps the ended folder in its entry).
- **Impact:** as audit 8 L2, for this path: a lying server and that person read what was written in the note while they
  had no access. Narrow.
- **Fix direction:** iterate every entry whose `folder` is the folder (`index.allEntries()`), deleted ones included; or
  forget the folder's starts at the moment a note is restored outside a share.

## Notes

- **M3, the queued messages of an ended connection, in full.** The connection counter rises in `closedWith`, the only
  place a connection ends that can be followed by another: `lose`, the connect timeout and the liveness check go through
  it, and so do a close with 4401 or `CLOSE_VAULT_DELETED` (parked: no reconnect). `destroy` does not, but nothing
  connects after it. Every message type was checked:
  - an `ack`, `locked` or `full` queued at the close found `inflight` nulled by `resetSync` before 0.9.44 as well, so
    dropping it changes nothing. A frame acknowledged but not heard is sent again on the next connection, a duplicate frame
    every reader applies as a no-op - known since audit 8, Notes;
  - a `rekey`'s epoch and tie come again with the next `caughtUp`, before anything is sent;
  - frames and snapshots are asked for again from where the cursor stands.
  A task already running when the connection ends finishes. The next `subscribe` may read the cursor before it does, but
  the frames it asks for again start at or before the frame the running task applies. That frame is compared and passed
  over. A running task that compares writes its verdict into the new connection's `verify` - the same log, the same
  verdict. A `caughtUp` task has no await, so it never straddles two connections. `test:audit8`'s script for M3 passes.
- **M2, an answer lost but the revocation applied.** The catch-up finds the room there and does nothing - true - but the
  owner is told the revocation failed. Its records stay: the role, the start, `forgetFolderStarts`. Tried again, the
  server answers "not a member", so they are never cleared. A server listing that person again later has keys sealed to
  them (a contact with a recorded role). This predates 0.9.44 (several parties). Answer "not a member" with a success
  that clears the records.
- **M2, a member added on another device meanwhile.** The eighth audit names this as a refusal (400, a key missing). The
  immediate catch-up then meets that member before the other device's `recordRole` - written only after the share went
  through - has arrived. `memberKeys` calls them a stranger, and the unknown-members window opens: "Someone you do not
  know is in this folder", with a button that revokes the member just added. Timing (two of the owner's devices within a
  second); the same window opens for any rotation in that moment.
- **M2, floors creeping.** Each 409 retry of a revocation raises the floors by one before its request (at most six per
  click), and a catch-up raises none. Reaching the server's jump takes hundreds of refused clicks. A server can refuse
  revocations anyway. The once-a-run guard is skipped only for a click of the person's, never on the server's word.
- **M1, other paths under a stale folder epoch.**
  - `copyIn`, a note made in the folder, and the folder document's own frames go through `pack`/`tieAgrees` or
    `epochHolds`.
  - A note's own rotation goes through `nextTie`, and the compactor through `mayEncrypt`.
  - `folderStart` is reached only from `share` without history, after a rotation past the floor - and the server takes a
    starting point only under its current epoch.
  No path was found that writes a note under a folder epoch below the floor. In ordinary use the check refuses only while
  the folder is behind its floor; the floor is account-wide, but the server's folder epoch is read live.
- **L1 of the eighth (the deleted vault's card).** `this.vault` is `sync.vault`, nulled by `stopSync`, and every clear
  for a deleted vault runs after a stop or with another vault open. `uploadDeletedAnew` and `deletedSettled('replaced')`
  clear the old id while the new one opens. *Disconnect this vault* clears through its own path. So the guard never keeps
  a database that should go. The card goes only for a vault id `openVault` opened, and an opened vault is not deleted.
- **L3 of the eighth, bypass.** The new comparison is between the base64 keys the code's fingerprint binds and the keys
  pinned. Different keys cannot compare equal. A server sending the same keys in another encoding can only make a code
  fail, which it can do anyway.

## What became of each fix examined

| # | Holds? |
|---|---|
| M1 | Yes: `join` and `startingPoint` refuse a folder epoch below the floor, and no other path writes a note under one (Notes). No misfire in ordinary use. The refusal is silent and asked about again and again (L1). |
| M2 | For the case it fixed, yes: the catch-up starts at once and is no longer held back by the refused proposal; an applied revocation whose answer was lost leaves nothing to catch up; floors cannot creep without clicks. Tried once: failed, the stall is back until a reconnect (L2); a 409 retry whose `rotationFor` throws leaves a proposal that skips it (L2). |
| M3 | Yes: every message of an ended connection is dropped, nothing the old behaviour relied on is lost, and a task running across the change cannot misjudge a log (Notes). `test:audit8` passes. |
| L1 | Yes: the card goes only for a vault that opened, and `clearLocalVault` never stands in the way of a clear that should happen (Notes). |
| L2 | For the paths it names, yes, and never for someone who has the note on its own or still through the folder: nobody is sealed too little. It misses notes in the trash (L4) and is quadratic in `end` (L3). |
| L3 | Against the attack, yes, and it cannot be bypassed. It breaks the way back for a contact whose replacement this account never took (M1). |
| CI | `test:audit8` added after the seventh audit's step; no Docker file changed. |

## Regression check

On b8b8de0, nothing under `src/` changed:
- `npm run test:audit8`: every attack of the eighth audit refused (3 scripts, `ALL PASS`);
- `npm run test:audit7`: every attack of the seventh refused (3 scripts, `ALL PASS`);
- `npm run test:replace`: 51 checks, `ALL PASS`. It covers a contact who heard of the replacement, not one who did not.

`test:security` and `test:audit2` to `test:audit6` were not run again: nothing found here suggests a regression in what
they attack. Every script under `packages/plugin/scripts/audit9/` was run on this commit and prints `FAIL`. For M1, the
script also ran with the new check in `Contacts.redeem` disabled (`ALL PASS`), the probe reverted. They are not added to
`package.json` or CI: as with the audits before, they become `npm run test:audit9` together with their fixes.
