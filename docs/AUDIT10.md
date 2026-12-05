# Tenth audit (0.9.45 before 1.0.0, 2026-12-05)

A round on fixes: the ninth audit (`docs/AUDIT9.md`) found one medium finding in ordinary use (a contact who replaced
their keys could not be connected again) and four low ones, and 0.9.45 fixed them. M1 stopped the sync between two people
with no attacker, so by the rule (`CLAUDE.md`, Conventions) its fixes are audited once more. Scope: `git diff audit-9 HEAD
-- ':(glob)packages/*/src/**'` at c588c4b (0.9.45) - about 300 lines in 10 files: `Contacts`, `NewKeysModal` (new),
`settings.ts`, `main.ts`, `Folders`, `Sharing`, `KeyRing`, `AccountSettings`, `SyncSession` in the plugin, and
`ContactStore` on the server. Narrowed as the seventh to ninth were: asked first whether 0.9.45 breaks ordinary use (an
honest server, crashes, restarts, a network gone and back, keys replaced, shares and folders as designed), then what one
attacker can do alone, and only briefly what needs several parties or a narrow timing. Each change was followed into the
unchanged code it meets. Done in a worktree of its own (branch `worktree-agent-a40a766aeeff8ec5e`); nothing under `src/`
was changed (two probes, below, were reverted). Every reproduction is a script of its own:

```
packages/plugin/scripts/audit10/*.mts   real devices (harness.mts) against an in-process server
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit10/<name>.mts`, or all of
them with `node scripts/test-audit.mjs 10`. As in the audits before, each prints `FAIL` where the attack works and
`EXPECTED SAFE` names what a fixed build must do.

Status: **reproduced** - run, the attack seen working; **reasoned** - traced in the code, not run;
**suspected** - depends on behaviour outside the code (Obsidian, a file system, a network).

Attackers as in `docs/AUDIT.md`: *anyone*, an *account*, a *contact*, a *member* (reader or writer) of a share
or a shared folder, the *server*, a *paired* person (backup server) - and *no attacker at all* where ordinary
use loses data or stops the sync. Each finding also names its class:
**ordinary use** (no attacker, or one who only reads what an honest server hands them), **one attacker alone**, or
**several parties or timing**.

## What became of it (0.9.46, branch `fix/audit10`, 2026-12-05)

The tenth audit found nothing above low, so by the rule (`CLAUDE.md`, Conventions) its low findings are fixed without
another round, and the next minor's audit reads those fixes: the rounds before 1.0.0 end here. The audited commit is tagged
`audit-10` (c588c4b). The five scripts end without a `FAIL` and are `npm run test:audit10`, in CI after the ninth audit's;
each was seen failing on `fix/audit10` before any change.

| # | Fixed how | Checked by |
|---|---|---|
| L1 | One `replaced` word per account waits in an inbox, the oldest - the one signed with the key the contact pinned; a later one is not delivered while it waits (`ContactStore.replaced`). No one's replacements push anyone else's items out. | `replaced-notices-flood-inbox.mts` |
| L2 | The replacing account's own inbox keeps its contacts' `replaced` words; only requests and replies, sealed to the old keys, go. | `own-replacement-drops-contacts-word.mts` |
| L3 | A note's waiting mark goes only once the note no longer lies in the folder it waits for, not at another folder's pass. | `waiting-note-told-again-two-folders.mts` |
| L4 | The code's creator is told when a contact redeemed it with keys this account never heard them replace (`Contacts.onOtherKeys`, `contactOtherKeys`: a notice saying to enter a code of theirs instead, where the question is asked). Still dropped there, as audit 1 P5 requires. | `code-dropped-on-creator-side.mts` - changed: L2's fix keeps the word it lost through Anna's own replacement, so it now loses it in Anna's record directly, and counts Anna being told as safe; the harness records the notice |
| L5 | A failed answer to a redemption is tried again after 1 and 3 s, and else kept (`wait`) for the next look instead of being dropped like an unreadable item. | `lost-reply-card-stays.mts` |

## Summary

Nothing medium or above. Five low findings, all reproduced. One is of class *one attacker alone*: keeping every
`replaced` notice lets any contact flood another contact's inbox and push out what others left there - another contact's
signed word of a key replacement included, which leaves the two in audit 9 M1's state, now with a way back. Four are of
class *ordinary use*:
- the replacing account's own inbox is still dropped whole, with its contacts' words in it (narrow);
- L1's fix forgets its "told once" mark in any vault with a second shared folder;
- the code's creator still drops a redemption with other keys silently, so one of the card's two ways back never works
  and the person entering it is told they are connected;
- a lost reply now leaves the card "Not connected" for good, though both sides took the code.

No way past the NewKeys question was found. Replaying kept notices is safe. L2's retries do not outlive a stop and creep
no floor. L3's and L4's fixes hold.

| # | Severity | Class | Where | Who | What | Status |
|---|---|---|---|---|---|---|
| L1 | low | one attacker alone | server, audit 9 M1's fix (`ContactStore.replaced`, `deliver`) | a contact | Every replacement now leaves one more notice in each contact's inbox, and an inbox keeps only the newest 200 items. A contact replacing their keys by script (random key material, `done` after each) pushes everything else out of a contact's inbox while that contact's devices are away. This includes another contact's signed word that they replaced their keys after a theft: never marked replaced, they are trusted under their old keys, shown connected, and nothing syncs between them | reproduced |
| L2 | low | ordinary use, narrow (a replacement made before the inbox was read) | server, `ContactStore.replaced` (unchanged line, audit 9 M1's claim) | - | The replacing account's own inbox is still deleted whole, with the signed words of contacts who replaced their keys meanwhile. Its key replacement then seals every share anew to that contact's previous keys, and the two are in audit 9 M1's state | reproduced |
| L3 | low | ordinary use | plugin, audit 9 L1's fix (`Folders.checkStrays`) | - | `checkStrays` runs per folder, walks every note of the vault, and clears the "waits" mark of every note not waiting on *that* folder. With a second shared folder, the note that waits is asked about again and the person told again at nearly every change of the vault: 4 notices in 15 s | reproduced |
| L4 | low | ordinary use (in audit 9 M1's state) | plugin, audit 9 M1's fix (`Contacts.handleRequest` unchanged, `redeem` asks) | - | Only the redeemer is asked about other keys. The code's creator drops such a redemption silently. Of the card's two ways back, the one that depends on the side that lost the other's word never works, and its redeemer is told "connected again" | reproduced |
| L5 | low | ordinary use, narrow (one failed request) | plugin, audit 9 M1's fix (`pin(..., answered)`) | - | `confirmedAt` comes only with the reply, and a reply that fails is never sent again: `processInbox` marks the request done like a forged one. Both sides took the code and the share syncs, but the card says "Not connected ... Nothing you share with each other syncs" for good | reproduced |

---

## Low

### L1 - any contact can push everything out of a contact's inbox, another contact's word of a replacement included

- **Class:** one attacker alone - a contact, with a script. The harm to a third person also needs that person to replace
  their keys while the victim's devices are away. Turning the old keys that stay trusted into reading needs the server
  as well (several parties).
- **Where:**
  - `packages/server/src/contacts.ts:242` (`replaced`, new in 0.9.45: keeps the account's earlier `replaced` items in
    every inbox);
  - `:252-254` (one more `replaced` item into every contact's inbox per replacement);
  - `:176-180` (`deliver`: past `MAX_INBOX` = 200, line `:15`, the oldest items go, whoever they are from);
  - `packages/server/src/accounts.ts:878-962` (`replaceKeys`: needs only the current login key and well-formed key
    material, refuses only while a replacement is unfinished - `/auth/replace/done` ends one at once);
  - `packages/server/src/http.ts:260-289` (`guarded`: a success counts nothing against the address).
  - Before 0.9.45 the filter dropped every earlier item of the replacing account, so one account held at most one item in
    a contact's inbox, however often it replaced its keys.
- **How:**
  1. Carl is a contact of Anna and of Mallory, and shares notes with Anna. Carl's devices are away.
  2. Anna's laptop is stolen. She replaces every key, and her signed word waits in Carl's inbox.
  3. Mallory replaces her keys once the ordinary way, then 200 more times with a script. Each call has random key
     material and the previous call's `newLoginKey` as its `loginKey`, with `done` right after it. Both routes are
     paced at 1 s, so this takes about 7 minutes. Carl's inbox now holds 200 items from Mallory, and Anna's word is
     gone.
  4. Carl comes back. His device marks Mallory replaced on the first item and drops the rest. Anna is never marked
     replaced: Carl's Contacts shows her connected, and nothing syncs between them. Carl's device goes on sealing to
     Anna's previous keys and taking frames signed with them: `Sharing.memberKeys` refuses only a contact marked
     replaced.
  Pending requests from people redeeming Carl's codes, and replies to codes he redeemed, go the same way. Their contacts
  are then made on one side only. Run without pause, the flood empties every inbox item that arrives for Carl while he is
  offline for more than a few minutes.
- **Impact:**
  - Audit 9 M1's state, now reachable on purpose: the sync between two other people stops, and both can show each other
    as connected. Since 0.9.45 there is a way back: Anna's code, and Carl answering "It is from Anna: take it". Nothing is
    lost.
  - Carl's device keeps trusting keys Anna replaced because they were stolen. Reading or writing with them needs the
    server's help, and a lying server could drop Anna's word itself anyway.
  - New contacts are not completed while Carl is away.
- **Reproduction:** `packages/plugin/scripts/audit10/replaced-notices-flood-inbox.mts`.
  - Steps: three accounts; Anna shares a note with Carl; Carl shuts down; Anna replaces her keys once; Mallory replaces
    hers 205 times by raw API calls; Carl starts.
  - Seen: "Carl's inbox: 200 items, 200 from Mallory, 0 from Anna"; "Carl marked Anna replaced: false; Carl's Contacts
    says of Anna: connected".
  - Probe: with the server's filter back to 0.9.44's (`item.from !== account`), the same script ends `ALL PASS` ("2 items,
    1 from Mallory, 1 from Anna"; Anna marked replaced). The probe was reverted.
  - **Reproduced.**
- **Fix direction:** keep what a device needs without letting one sender evict others.
  - Keep at most a few `replaced` items per sender in an inbox (the oldest one and the newest few are what a device that
    pinned any of the keys can check), and drop that sender's middle ones rather than other senders' items.
  - Or exempt `replaced` items from other senders, and pending requests and replies, from eviction by one sender's flood.
  - Optionally throttle `/auth/replace` per account (replacing keys twice a minute is no ordinary use).

### L2 - replacing one's own keys still drops the signed word of contacts who replaced theirs

- **Class:** ordinary use, narrow. A contact replaces their keys while all of this account's devices are away or not
  syncing, and this account replaces its own keys before any device read its inbox. For example: both replace after the
  same suspected theft; a device whose sync is paused or still waits for the joining choice; or the replacement made first
  thing after a holiday.
  - *Replace all keys* stops the sync first and does not read the inbox (`packages/plugin/src/main.ts:1645-1665`).
  - Not new in 0.9.45, but it is another path to M1's harm, which the fix ("the server keeps every such word") was meant
    to close.
- **Where:**
  - `packages/server/src/contacts.ts:237` (`replaced`: `delete data.inbox[account]` - the replacing account's whole
    inbox).
  - The comment's reason - what waits there was sealed to the old keys - holds for requests and replies, not for
    `replaced` items. Those are signed with the contact's own previous key, which this account still has pinned, and stay
    checkable after its replacement.
- **How:**
  1. Anna's devices are away. Carl replaces every key, and his word waits in Anna's inbox.
  2. Anna, back, replaces her own keys. The server deletes her inbox, and Carl's word with it.
  3. Anna's device never marks Carl replaced. Her key replacement seals every share anew to Carl's previous public key,
     the one a thief may hold: `KeyReplacement.recipient` (`packages/plugin/src/account/KeyReplacement.ts:470-491`)
     skips only a contact marked replaced, and that skip is audit 3 M3's protection. Her Contacts says of Carl "You
     replaced all your keys, and Carl still knows the ones before", which gives the wrong reason.
  4. The ways back: Anna's code entered by Carl is dropped by Anna's device (L4). Carl's code entered by Anna is asked
     about (`NewKeysError`), and connects them once she says yes.
- **Impact:** as L1 - the sync between the two stops until a code goes the right way. This account seals keys to, and
  takes frames signed with, keys its contact replaced because they were stolen. Exploiting that needs the server too.
  Nothing is lost.
- **Reproduction:** `packages/plugin/scripts/audit10/own-replacement-drops-contacts-word.mts`.
  - Seen: "after Anna's own replacement Anna's inbox holds 0 notice(s) of Carl's"; "Anna marked Carl replaced: false;
    Anna's Contacts says of Carl: ours".
  - Then, for context: "Carl enters Anna's code: taken; then Anna's Contacts says of Carl: ours, Carl's says of Anna:
    ours", and "Anna enters Carl's code: NewKeysError, then taken as she chose; ... connected".
  - **Reproduced.**
- **Fix direction:** in `ContactStore.replaced`, keep the `replaced` items addressed to the replacing account, as those
  from it are kept. Only requests and replies are sealed to the keys being replaced.

### L3 - a note that waits for its folder is told about again in any vault with a second shared folder

- **Class:** ordinary use. A folder waits, as in audit 9 L1: a server restored from a backup taken before a revocation,
  or the moments after a refused revocation. The vault also has a second shared folder this account may write in, which
  is common.
- **Where:**
  - `packages/plugin/src/share/Folders.ts:740-766` (`checkStrays(folderId, ...)` walks `this.index.live()`, every note of
    the vault);
  - `:750-754` - for a note waiting on folder F, a pass of folder G (G not F) skips the `continue` and reaches
    `this.waiting.delete(docId)`, before it looks whether the note lies in G at all;
  - `:1387` and `:1335-1340` - the next pass of F asks the server again (`folderBehind`) and, the mark gone, tells the
    person again (`waits`);
  - `packages/plugin/src/SyncSession.ts:657-671` - every change of the vault or files index schedules a pass of every
    folder.
- **How:** the owner moves an existing note into Team, which waits, and is told once ("was not shared: its folder waits
  ..."). Any change elsewhere in the vault then runs a pass of every folder. The pass of the second folder clears Diary's
  mark, and the next pass of Team tells the person again and asks the server again. That is audit 9 L1's "the same
  question again and again", now as a 15-second notice instead of a window, for as long as the folder waits.
- **Impact:** nothing leaks or is lost; nothing is shared that should not be. A notice at nearly every change, and the
  server asked at every pass instead of at most twice a minute.
- **Reproduction:** `packages/plugin/scripts/audit10/waiting-note-told-again-two-folders.mts`.
  - Steps: audit 9 L1's setting (Team shared, a backup, the contact revoked, the server restored), plus a second folder
    Other shared before the backup. Diary is moved into Team; five notes are made elsewhere, 3 s apart.
  - Seen: "'Diary waits' told 4 time(s); ... the server asked for Team's state 5 time(s) in about 20 s".
  - Probe: with only line 754 disabled, the same script ends `ALL PASS` (told once, asked twice). The probe was reverted.
  - **Reproduced.**
- **Fix direction:** clear the mark only when the note no longer lies in that folder. For example, in the pass of the
  folder it waits on, when `there` is false; or drop the `delete` and let `movedOn` and the note leaving the folder clear
  it.

### L4 - the code's creator still drops a redemption with other keys silently: one way back never works

- **Class:** ordinary use, in audit 9 M1's state - one side never took the other's word of a replacement (L1, L2, or a
  device of the account with a stale contact list).
- **Where:**
  - `packages/plugin/src/share/Contacts.ts:435-438` (`handleRequest`: other keys for a contact not marked replaced are
    dropped, as since audit 1 P5 - logged only);
  - `:327-334` (`redeem` asks, new in 0.9.45 - but only on the redeemer's side);
  - `packages/plugin/src/settings.ts:951-953` and `:859-865` (after `redeem` returns, "You and Anna are connected again;
    everything you share syncs once their device has answered");
  - `:908-955` (the card offers both ways alike: "Send Anna a code" and "Or enter the one Anna sends you").
- **How:** which way can work depends on whose device lost the other's word, and neither person can see that.
  - In L2's state Anna lost Carl's word. Carl entering the code Anna made for him is taken on his side and dropped on
    hers. Carl is told they are connected again, Anna is not asked, and Anna's code stays listed as open on her side
    though the server spent it.
  - In the plain M1 state (Carl lost Anna's word) it is the other way round: Anna entering Carl's code is dropped by
    Carl's device.
  - The cards stay, correctly since 0.9.45's `confirmedAt` change, but nothing says the code did not work or that the
    other way would.
- **Impact:** a person follows the card's advice, is told it worked, and waits for an answer that never comes. The way
  back exists (the other direction) but is found only by trying. Nothing is lost.
- **Reproduction:** `packages/plugin/scripts/audit10/code-dropped-on-creator-side.mts`.
  - Seen: "Carl enters Anna's code: taken ...; Anna's device took Carl's new keys: false; Anna was asked: false";
    "afterwards Anna's Contacts says of Carl: ours, Carl's says of Anna: ours; the code stays listed as open on Anna's
    side: true".
  - **Reproduced.**
- **Fix direction:**
  - Where `handleRequest` drops a redemption only because of other keys for a contact not marked replaced, keep it for
    the person to decide: the same question as `NewKeysModal`, for a code this account made - for that contact
    (`code.for`) or any. Answered yes, pin and reply.
  - At least, tell the person there that a code they made was redeemed with other keys and not taken, so they can
    send the other way.

### L5 - a lost reply leaves "Not connected" on the card for good

- **Class:** ordinary use, narrow - the creator's reply request fails once (a proxy's 502, the network gone for a moment).
- **Where:**
  - `packages/plugin/src/share/Contacts.ts:151` (`pin`: `confirmedAt` only when `answered`, new in 0.9.45; the redeemer
    gets it only in `handleReply`);
  - `:439-454` (`handleRequest` pins the redeemer and then sends the reply);
  - `:376-386` (`processInbox`: any exception, the failed reply's too, is taken for "unreadable or forged", and the
    request is marked done, so nothing sends the reply again);
  - `:200-205` (`unconfirmed`: "ours" while `keysReplacedAt > (confirmedAt ?? addedAt)`).
- **How:**
  1. Anna replaced her keys; Carl heard and marked her replaced.
  2. Carl sends Anna a code, and she enters it at his entry. Carl's device takes the redemption, pins Anna's new keys and
     renews his shares - but its reply fails once.
  3. The share syncs both ways again. Anna's card still says "You replaced all your keys, and Carl still knows the ones
     before. Not connected. Nothing you share with each other syncs". Before 0.9.45 the redemption itself cleared it.
- **Impact:** display only (`confirmedAt` decides nothing else): a card that says the opposite of what is true, until
  another code goes between the two. The reply's other content, the creator's name, is missing too for a contact made for
  the first time ("Waiting for their device to answer…"). That part predates 0.9.45.
- **Reproduction:** `packages/plugin/scripts/audit10/lost-reply-card-stays.mts`.
  - Steps: as above, with Carl's `replyContact` failing once; each device reads its inbox on the server's notice only, as
    the plugin does.
  - Seen: "the shared note syncs between them again"; "afterwards Anna's Contacts says of Carl: ours".
  - **Reproduced.**
- **Fix direction:** have `handleRequest` return `wait` (not done) when `replyContact` fails after the pin. A second
  pass takes it again: `code.usedBy` is the redeemer, so `pin` is idempotent and `reply` replaces a reply already
  waiting. More generally, tell transient failures in `processInbox` from forged items.

## Notes

- **M1, replaying a kept notice.**
  - Each notice is signed with the key being replaced (`Session.ts:595`), and `replaced` checks it against the key
    pinned now.
  - After a re-pin, every older notice fails. A notice signed with the newly pinned key can only come from a later
    replacement of that key: codes made before a replacement are deleted with it, and a code's fingerprint binds its
    keys, so an old key is never pinned again by a genuine code.
  - A lying server replaying old notices achieves nothing.
  - The signature binds no recipient and no time window (`signedAt` is not compared with `addedAt`). This is harmless
    for the reason above.
- **M1, half of the ninth audit's fix direction not taken.** A notice that does not verify with the key pinned now is
  still `dropped`, not `wait`.
  - A device of the account whose contact list lags - another device just re-pinned the contact - drops a later notice
    for every device.
  - Two devices can also write the contact entry concurrently, `markReplaced` on one and `pin` on the other, and the
    older keys can win the Yjs merge. A person's answer in `NewKeysModal` is then undone, or they are left trusting a
    replaced key.
  - Timing (two devices within a settings round trip); the same as before 0.9.45.
- **M1, `wait` for a contact not known yet.** Bounded by `CODE_LIFETIME_MS` after the server's `at`. The items are
  processed in order, and later items are not held up. A server setting `at` in the future keeps an item; it can withhold
  any item anyway. Evicted like any item under L1.
- **M1, the NewKeys question.**
  - Unavoidable: `Contacts.redeem` has one caller (`main.ts` `redeemContactCode`), reached only through
    `settings.ts` `redeemAsking` from both code fields. Only that function passes `takeNewKeys`, after the modal answered.
  - Resolved once: the `decided` flag and `onClose`; `run`'s busy flag blocks a second click meanwhile.
  - The second `redeem` recomputes everything from the code. The fingerprint binds account and keys, so the server cannot
    put another account behind the question between asking and taking.
  - `handleReply` pins only the keys of a code the person redeemed; `handleRequest` still refuses (L4).
  - Taking new keys renews at once: `pin` → `renewNeeded` → `renewShares`, which calls `retryStalled`. It seals only
    `renewalEpochs` (from `sinceOf`, none past the floor), as before.
  - The question is the only guard against audit 8 L3's crafted code: the server plus someone who gets a code to the
    person, several parties. It shows no fingerprint, though the ninth audit's direction proposed both. It also suggests
    a benign reason ("They may have replaced them while it was away"). Accepted design, not re-reported.
- **M1, a code with exactly the keys a contact replaced** is taken without any question once the contact is marked
  replaced (`redeem` checks keys only while `replacedAt` is unset). The re-pin then renews every share to those keys.
  - A replaced contact's previous keys are never their new ones, so refusing them costs nothing.
  - Pre-existing; it needs the server and whoever holds the old keys.
- **L2, dropping every raising proposal of a room** (`KeyRing.refused(room)`).
  - A revocation keeps its floor through `revoking`, raised before its request, so no floor misses a revocation.
  - Two revocations of one note in flight at once, the first refused: the catch-up is no longer held back by the
    second's proposal and may land first. The second then fails with a 409 the person sees: `Sharing.revoke` has no
    retry, while folders retry and succeed.
  - A role change or renewal proposed after the refused revocation's `revoking` loses its floor raise from `moved`. The
    epochs in between are keyed only for the members staying.
  - Timing; not a finding.
- **L2, retries.**
  - No floor creeps: catch-ups propose non-raising, one slot per epoch, and a refused catch-up is not `refused`.
  - At most 8 tries over about 9 minutes, each at most 6 requests on 409s.
  - Invariant 26 holds: every try checks `stopped` first, and `SyncSession.stop` - the only end of a session (stop,
    unload, disconnect, a deleted vault) - calls `Sharing.stop` and `Folders.stop`.
  - A pending timer (up to 5 minutes) keeps a stopped session's objects in memory, then returns.
  - A leftover raising proposal holds a catch-up back for at most `ROTATION_WAIT_MS` (60 s), well inside the schedule.
- **L1 of the ninth, other cases.**
  - An unreachable server counts as "not behind". The window then opens, and `join` refuses (`FolderBehindError`, caught)
    or fails like any request. Offline, `ready` returns null and no pass runs.
  - A server answering "behind" forever keeps a note unshared, as it can refuse any share.
  - A note deleted or moved away stays in `waiting` harmlessly. A folder unshared and shared again is rechecked.
  - Another device of the owner moving the folder on is noticed at the next pass at least 30 s later.
- **L3 of the ninth.** `forgetStarts` deletes exactly what the per-note code did: `setShareRole(room, account, null)`
  deleted the role key (absent already, by `hasRecordedRole`) and the start. `rooms` limits it to the folder's notes,
  `accounts` to the person revoked. Keys are parsed at the last `|`; room ids hold none.
- **L4 of the ninth.** `ownNotesOf` adds deleted entries of the account's own notes in the folder. Forgetting a start
  there only removes the start of someone with no role of their own on that room, so purged or forked tombstones do no
  harm.

## What became of each fix examined

| # | Holds? |
|---|---|
| M1, the server keeps every word | For the case it fixed, yes: two replacements while away leave the first notice, and the device marks the contact on it (`test:audit9`). Replays are harmless (Notes). But one sender can now fill an inbox and evict others' items (L1), and the replacing account's own inbox is still dropped with its contacts' words (L2). |
| M1, `wait` for an unknown contact | Yes, bounded at 7 days; unverifiable notices are still dropped (Notes). |
| M1, `confirmedAt` only when answered | Yes for a redemption the other side drops: the card stays. A first contact and two devices of one account report correctly. A lost reply leaves the card for good (L5). |
| M1, the NewKeys question | Yes: unavoidable on both code fields, answered once, by the person only, renewals as before (Notes). The creator's side still drops silently, so one way back never works (L4). |
| L1 | In a vault with one shared folder, yes. With a second, the mark is cleared and the person told again at nearly every change (L3). |
| L2 | Yes: the catch-up is retried, the retries end with the sync and creep no floor, and a rotation whose making failed no longer holds it back. Dropping every raising proposal can let a catch-up race a concurrent revocation of the same note into a visible 409 (Notes, timing). |
| L3 | Yes, equivalent to the per-note code. |
| L4 | Yes. |

## Regression check

On c588c4b, nothing under `src/` changed:
- `npm run test:audit9`: every attack of the ninth audit refused (4 scripts, `ALL PASS`);
- `npm run test:audit8`: every attack of the eighth refused (3 scripts, `ALL PASS`);
- `npm run test:audit7`: every attack of the seventh refused (3 scripts, `ALL PASS`);
- `npm run test:replace`: `ALL PASS`.

`test:security` and `test:audit2` to `test:audit6` were not run again: nothing found here suggests a regression in what
they attack. Every script under `packages/plugin/scripts/audit10/` was run on this commit and prints `FAIL`. Two
probes confirmed causes, both reverted:
- L1: the server's filter back to 0.9.44's ends `ALL PASS`;
- L3: line 754 of `Folders.ts` disabled ends `ALL PASS`.
The scripts are not added to `package.json` or CI: as with the audits before, they become `npm run test:audit10` together
with their fixes.
