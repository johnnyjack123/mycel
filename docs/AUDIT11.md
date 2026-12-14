# Eleventh audit (1.0.20 before 1.1.0, 2026-12-14)

The audit before the first version of a new minor (`CLAUDE.md`, Conventions): everything changed since the tenth audit's
tag. Scope: `git diff audit-10 HEAD` at 516c43e (1.0.20) - 69 commits, 1.0.0 to 1.0.20; under `packages/*/src` 123 files,
about 10,400 lines added. Besides the sources: `docker-compose*.yml`, `docker/`, `Dockerfile*`, `install/`,
`scripts/settings.mjs`, `scripts/obsidian-review/` and `.github/workflows/build.yml`.

What changed, and what was read most closely:
- **links (1.0.3, 1.0.4, 1.0.10, 1.0.11, 1.0.14, 1.0.16, 1.0.17)**:
  - on the server: `meta.links`, `linkAccess`, the link token, `/links`, `/link/<id>`, the blob reads, a folder's
    links, `rewrite`, the sweep;
  - on the owner's devices: `Sharing` and `Folders` making, sealing, revoking and expiring, `KeyRing.setLinkLabels`,
    `VaultSocket`'s `link` route and newcomer answer;
  - the page (`packages/web`): parsing, live preview, KaTeX, pictures, the guest vault, offline storage, the service
    worker, export;
- moves nobody saw (1.0.7);
- databases the system closes (1.0.9);
- an emptied note's backup (1.0.15);
- the file limit before joining and the files kept here (1.0.5, 1.0.6, 1.0.8);
- checking a recovery code (1.0.5);
- the installers and images (1.0.12);
- CI;
- 1.0.20's changes for Obsidian's review.

The malicious server serving a page that reads a link's secret is accepted by design (`docs/PHASE9.md`). In scope was
everyone else reaching script on the page, the secret, or more than a link grants.

Done in a worktree of its own (branch `worktree-agent-a34f6c73bc2e0e53e`). Nothing under `src/` was changed. Every
reproduction is a script of its own:

```
packages/plugin/scripts/audit11/*.mts   real devices (harness.mts) and a guest built from the page's code, against an in-process server
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit11/<name>.mts`, or all of
them with `node scripts/test-audit.mjs 11`. As in the audits before, each prints `FAIL` where the attack works, and
`EXPECTED SAFE` names what a fixed build must do.

Status:
- **reproduced**: run, and the attack seen working;
- **reasoned**: traced in the code, not run;
- **suspected**: depends on behaviour outside the code (a browser, Obsidian, a file system).

Attackers as in `docs/AUDIT.md`, and one more since 1.1:
- *anyone*;
- an *account*;
- a *contact*;
- a *member* (reader or writer) of a share or a shared folder;
- a *guest*: whoever holds a link's address, to read or to edit;
- the *server*;
- a *thief* of a device's data - whom *Replace all keys* is for;
- a *paired* person (backup server);
- and *no attacker at all*, where ordinary use loses data or stops the sync.

Each finding also names its class: **ordinary use** (no attacker, or one who only reads what an honest server hands
them), **one attacker alone**, or **several parties or timing**.

## What became of it (1.0.21, branch `fix/audit11`, 2026-12-14)

Neither finding starts another round: both need a malicious server and a second party (`CLAUDE.md`, Conventions). Both
are fixed, and the next minor's audit reads the fixes. The audited commit is tagged `audit-11` (516c43e). The two
scripts failed on 516c43e as the audit ran them, end without a `FAIL` now, and are `npm run test:audit11`, in CI with
the first half of the audits.

| # | Fixed how | Checked by |
|---|---|---|
| M1 | A link's record names the account's public signing key it was made under (`ShareLinkRecord.signer`). *Replace all keys* replaces that key, so every record from before is no longer the account's: never listed by `links.list` (`SyncSession`, `linkUnderKeys`), never sealed to, and dropped from the settings at the next start (`forgetOldLinks`). A server listing such a link again meets a link this account never made, and the rotation stops. A record made before 1.0.21 names no key; the time of the account's last replacement decides it. | `replace-keys-keeps-link-records.mts` |
| L1 | The owner's device seals nothing to a link whose time ran out, revoked or not (`Sharing.linkRecipients`). The server asks no key of it and keeps none (`keyRecipients` where every rotation is checked and stored; `keyHolders`, which still counts it, only where a room's being shared or claimed is decided). And its open connection is closed the moment a frame or a caret would reach it (`RoomHub.stillReaches`), not at the next sweep. | `expired-link-still-sealed.mts` (the device); `test:link` (the server: a guest connected while its link runs out gets nothing written after, and two rotations are taken without a key for it, none kept) - seen failing with `keyRecipients` and `stillReaches` put back |

From the notes, also done:
- **CI:** the workflow's token reads only; the job that publishes the release alone writes.
- **The installers:** `replace` hands awk the value through its environment, which it reads as it is, not through `-v`;
  a backslash stays a backslash (tried with both installers' function on a scratch file).

## Summary

One medium finding and one low, both reproduced. Both are of class *several parties*, so by the rule (`CLAUDE.md`,
Conventions: a medium finding that needs a malicious server and a second party is fixed or accepted without another round)
neither starts another round. Nothing was found in ordinary use or for one attacker alone.

**M1: *Replace all keys* does not end the links.** It leaves every link's record in the account's settings: the secret,
the link's public sealing key, its signing key. The server ends the links when it writes the rooms anew. The devices,
though, go on sealing every later epoch to a link whenever the server lists it again. So the thief the replacement is
for, who read the settings, and a server that keeps the link, read every note written after the replacement. If the link
may edit, the thief also writes in it as a certified writer. `docs/PHASE9.md` promises the opposite.

**L1: an expired link is still sealed keys.** It keeps getting the keys of every rotation made before an owner's device
revokes it, which happens on a connection or once an hour. The honest server even demands that key.

The rest holds:
- the link's token reaches nothing but its room's keys, blobs and WebSocket;
- a link never reaches an index, the settings or a room of its own;
- the server checks a guest's write access and its folder;
- the page builds no HTML from a note, opens only `http(s):`/`mailto:` addresses, renders KaTeX untrusted as MathML, and
  takes only owner-signed keys for its own room;
- a backup leaves the link secrets out;
- the tenth audit's five fixes hold (`npm run test:audit10`: every attack refused).

| # | Severity | Class | Where | Who | What | Status |
|---|---|---|---|---|---|---|
| M1 | medium | several parties | plugin, *Replace all keys* and the link records (1.0.3, 1.0.10) | thief + server | `KeyReplacement` carries every `shareLink:<id>` record (secret, public keys) into the rewritten settings, and `Sharing.linkRecipients` seals each later epoch - signed with the new signing key, with a writer's certificate for an editing link - to any recorded link the server lists. The server alone ends a link at the replacement (`RoomHub.rewrite`); a server that keeps listing it, and can start a rotation itself (`catchUpEpoch`), hands the thief who read the settings every later epoch's key: the notes written after the replacement read, and written in as a certified writer | reproduced |
| L1 | low | several parties or timing | plugin `Sharing.linkRecipients`, server `keyHolders` (1.0.3, 1.0.4) | former guest + server | A link whose time ran out is sealed the key of every rotation made before an owner's device revokes it (on a connection, then hourly); the honest server demands that key and keeps it in `meta.links[id].keys`. A server handing it over lets the former guest read what is written in that epoch. Up to five minutes after the end its open socket also keeps receiving the frames themselves (the sweep) | reproduced |

---

## Medium

### M1 - *Replace all keys* leaves every link's record, and the devices go on sealing to it

- **Class:** several parties. It needs a thief who read the settings (the person replaces the keys because of them) and
  a server that keeps listing the link. Neither alone gets anything: the honest server ends every link when it writes a
  room anew. The thief alone holds only the old keys, which the replacement made worthless.
- **Where:**
  - `packages/plugin/src/account/KeyReplacement.ts:167-192`: the settings, the device's own copy merged with the
    server's, are written anew under the new keys, `shareLink:<id>` records included. Nothing in `KeyReplacement` or
    `Session.replaceKeys` drops them (the only places that drop a record are `Sharing.revokeLink`, a failed
    `makeLink`, `Folders.forgetLink`/`forgetLinksOf`, and `forgetEndedLinks` from the share window).
  - `packages/plugin/src/sync/AccountSettings.ts:54-69`: the record holds the link's secret, its public sealing key and
    its public signing key.
  - `packages/plugin/src/share/Sharing.ts:337-359` (`linkRecipients`): seals to every recorded link the server lists.
    For a link that may edit it adds a writer's certificate for the link's signing key (`:356`), reached from every
    rotation through `memberKeys` (`:317`) - a link made, a member shared or revoked, a role changed, `catchUpEpoch`
    (`:896`), a renewal - and from `Folders.rotate` (`Folders.ts:1817`) for a folder's links.
  - `packages/server/src/rooms.ts:2608-2611` (`rewrite`): only here does a link end at a replacement - the server's word.
  - `packages/plugin/src/share/Sharing.ts:476` (`forgetEndedLinks`): would forget a record the server no longer lists, but
    only when the person opens that note's share window, and never while the server lists it.
  - `docs/PHASE9.md:316`: "*Replace all keys* ends every link as before: its secret lay in the settings whoever took them
    may have read."
- **How:**
  1. Anna shares a note through a link that may edit, for a printer shop. The link's record, secret included, lies in her
     account's settings, on every device.
  2. Her laptop is stolen. The thief reads the settings and with them the link's secret. The secret opens the link's
     bundle, which holds the link's private sealing and signing keys.
  3. Anna replaces every key. The honest server writes each room anew and drops `meta.links`, and the thief's sign-in is
     refused from then on. Her devices still hold the record, under the new keys now.
  4. The server - malicious, or taken over later - keeps (or puts back) the link in the note's meta and lists it.
  5. Anna's next rotation of the note seals the new epoch's key to the link, signed with her new signing key and with a
     writer's certificate. The rotation can come from another link made, someone shared with or revoked, or a renewal.
     The server need not wait for one: it can move the note back an epoch, and her device catches up by itself.
  6. The server hands the key, the frames and the snapshot to the thief. The thief reads everything written after the
     replacement. Their frames, signed with the link's key and certificate, are taken by every device of Anna's and by
     everyone in the note as a writer's.

  A folder's links go the same way through `Folders.rotate`, for every note in the folder.
- **Impact:**
  - The promise of *Replace all keys* breaks for every note or folder that ever had a link: after a theft, what is written
    later is read by the thief, and written by them in the owner's name for a writer. Invariant 32 is broken in spirit:
    the account recorded giving the link, but before the theft, and the replacement is the account taking every such
    decision back.
  - Nothing is lost, and only with a server's help.
- **Reproduction:** `packages/plugin/scripts/audit11/replace-keys-keeps-link-records.mts`.
  - Steps:
    - the owner makes a link that may edit;
    - the thief signs in with its address, as the stolen secret allows;
    - the owner replaces every key and starts again;
    - the honest server lists no link any more;
    - the owner writes a line;
    - a wrapper around the device's `links` call keeps listing the old link, as a server keeping it would;
    - the owner makes another link (any rotation);
    - the key sealed to the old link is taken from the rotation and opened with the link's private key.
  - Run on 516c43e:
    - `FAIL: ... leaves no record of a link made before it`: one record is left;
    - `FAIL: ... nothing written after the replacement is sealed to a link whose secret lay in the settings`: the
      thief reads `"the plan as it was\nwritten after every key was replaced\n"`, and the key came with a writer's
      certificate.
- **Fix direction:**
  - *Replace all keys* drops every `shareLink:` record when it writes the settings anew (`KeyReplacement`, on the
    merged settings before they are rewritten).
  - To be robust against a record coming back from another device's older copy, `linkRecipients` should also refuse a
    record made before the account's `keysReplacedAt`. The record has `made`, and the replacement's time is known to
    every device of the account.
  - The share window should then say that the links ended, so the owner makes new ones. Before, the server alone said
    so.

---

## Low

### L1 - a link whose time ran out is still sealed the keys of rotations until it is revoked

- **Class:** several parties or timing. The former guest kept the address, and only a server that hands over what it
  holds turns the sealed key into reading. The window is the time between the link's end and an owner device's
  revocation. A malicious server can always fill that window with a rotation of its own making (`catchUpEpoch`).
- **Where:**
  - `packages/plugin/src/share/Sharing.ts:353-356` (`linkRecipients`): seals to every recorded and listed link and never
    reads `record.expires`.
  - `packages/server/src/rooms.ts:265-267` (`keyHolders`): counts every link in `meta.links`, expired or not.
    - `:1485` (`makeLink`), `share` (`:1163`), `revoke` (`:1245`), `rotateNote` (`:1288`), `revokeLink` (`:1574`),
      the folder rotations (`:1753`) and `joinNote` (`:2011`) demand a key for each, so a device that left an expired
      link out would be refused (400).
    - `storeKey` (`:270-273`) keeps it in `meta.links[id].keys`.
  - `packages/plugin/src/share/Sharing.ts:524-572` (`revokeExpiredLinks`, `watchLinkExpiry`): the revocation comes on a
    connection and every `LINK_EXPIRY_CHECK_MS` (an hour, `:138`); no rotation revokes expired links first.
  - `packages/server/src/rooms.ts:995` (fan-out without an access check) and `server.ts:59` (the sweep every 5 minutes,
    `closeExpiredLinks`): an expired link's open socket keeps receiving every frame until the next sweep. Those frames
    are under the epoch whose key it holds.
  - The CHANGELOG (1.0.4) and `Sharing.ts:527-531`: "revoked, the note also moves to an epoch the link never gets, so no
    key after its end is sealed to it, even by a server that went on serving it".
- **How:** a link made for a week runs out. Within the next hour (or before an owner device connects), the owner makes
  another link, shares the note with someone, or revokes someone. Or the server moves the note back and the device
  catches up. That rotation seals its new epoch to the link that ended, and the honest server stores the key. A server
  that goes on serving the link hands it to the former guest, who reads what is written in that epoch until the
  revocation moves the note on.
- **Impact:** an expiry is not the end the window and the docs promise: whatever is written in the epochs made after it
  and before the revocation reaches the former guest, if the server helps. These are minutes to an hour, or longer while
  the revocation keeps failing. Nothing is lost.
- **Reproduction:** `packages/plugin/scripts/audit11/expired-link-still-sealed.mts`.
  - Steps:
    - a link for three seconds, opened by its guest while it lasts;
    - after it ran out the server refuses its sign-in;
    - the owner writes a line and makes another link;
    - the key the device sends for the ended link (the honest server takes it) is opened with the link's private key.
  - Run on 516c43e: `FAIL: EXPECTED SAFE: no key of an epoch made after a link ended is sealed to it`. The former guest
    reads `"the plan\nwritten after the link ended\n"`.
- **Fix direction:**
  - On the device, a rotation revokes the expired links it records first (or leaves them out and has
    `revokeExpiredLinks` run before it).
  - On the server, `keyHolders` leaves out expired links, so a key for one is neither demanded nor stored, and
    `closeExpiredLinks` also drops them from the rooms' subscribers at once (or `push` checks each subscriber's access
    before fanning a frame out).

---

## Notes

Looked at, and not findings.

**A guest's power.** A guest who may edit has a writer's power in the note or folder - by design. The same holds for:
- the owner's quota and disk (frames no device takes are still stored and counted);
- rooms claimed in a folder (`claimInFolder`);
- the ids of a folder's future notes (the folder key derives them);
- an empty room the squat path drops (`unused`/`squatted`).

A writer contact had all of this before. A link widens it to whoever holds the address, and that is the owner's choice.
`docs/PHASE9.md` could say it in so many words.

**A guest's mark.** Members other than the owner see a guest marked "· guest" only by the guest's own word
(`user.guest`). A guest who leaves it out appears under any name it chooses, unmarked, as every certified writer who is
not a contact does. Accepted by design (`CLAUDE.md`, Links).

**The page.**
- No HTML is made from a note. Wikilinks, embeds, tags, properties and `%%` become DOM through `textContent` and
  `setAttribute`.
- Addresses open only through `window.open(..., 'noopener,noreferrer')` and only for `http(s):` and `mailto:`
  (`safeAddress`).
- KaTeX runs with `trust: false`, `output: 'mathml'`, `maxExpand` and `maxSize` bounded.
- Pictures are `blob:` addresses of content checked by hash. An SVG is shown only in an `<img>`, where no script runs; the
  page never navigates to such an address, and a `blob:` document would inherit the page's policy anyway.
- A link to another link's page that someone wrote into a note opens in a new tab and joins the clicking guest's list of
  links. It gives no access to anything.
- `beforeunload` asks by `preventDefault` alone since 1.0.20. A browser that still needs `returnValue` closes without
  asking, but what was typed waits in the room's outbox in IndexedDB (1.0.10) - suspected only where the browser keeps no
  IndexedDB.

**Links on the server.**
- The link token (scope `link`) fails `user()` and `reader()`. Only the keys route and the blob reads take it, through
  `linkOf`, which checks `linkStands` every time.
- A link subscribes to `doc:` and `fld:` rooms alone, creates a note only in a folder it writes in, and is refused every
  push without write access (`denied read-only`, `revoked` once ended).
- A lock is never its: `holdLock` finds no lock for `link:<id>`, and pushes are never `locked`, as for every other person
  in a shared note.
- Removing the owner's account closes the links' rooms (`closeOwnerless`); their sockets close at the next sweep.

**Databases the system closes (1.0.9).**
- y-indexeddb's write is issued before the outbox's piece. That order is unchanged since before 1.0.9: `guardWrites`
  re-registers the handler at once, before anything else listens.
- A connection the system closes between the two leaves an edit in the local document and in no outbox. That is the
  window a crash always had (invariant 15), and the file then reads back equal to the document.
- 1.0.9 makes such a close visible; it does not widen the window. Holds otherwise: the restart builds a new session
  (invariant 26), and a second loss within two minutes stops the sync for good.

**The server's file limit on the device.** It is taken unchecked. A lying server answering 0 or less keeps every file on
the device and out of the joining comparison, so nothing is trashed or overwritten. Answering more than the device can
hold read whole was possible before 1.0.5 too.

***Check a code…***
- It runs `POST /auth/recover`, which keeps no state, is paced and counts an unknown code against the address. Holds.
- A lying server can make a replaced code look valid by handing out its old wrapping. That is informational only: a real
  recovery goes to the same server.

**The installers.**
- Values are written single-quoted, with quotes taken out. The `.env` is made under `umask 077`, and its copies keep the
  mode (`cp` takes it from the file).
- `replace` passes the value through awk's `-v`, which reads backslashes as escapes. A signing key typed by hand with a
  `\` would be written changed, on an update only. Cosmetic.
- The compose file comes from `main` whatever version is chosen - availability, not security.

**CI.**
- The review's tools are 461 packages under their own lockfile, none with an install script. They run in the build job
  with the workflow's `contents: write` token and the checkout's persisted credentials, as everything in the build and
  test jobs does.
- Hardening, not a finding: `permissions: contents: read` for every job but the one that publishes the release.

**1.0.20.**
- `withoutControls` drops exactly the characters the old expression did (code points up to 0x1f).
- `print` writes to the process's output.
- Node's timers are the same functions.
- The rejections keep their `AccountError` and its status.
- `RuleSheet.replaceSync` takes the same text the `<style>` elements did. The paths in it are quoted as before.
- `destructive` changes only a class.

## What became of each fix examined

The tenth audit's fixes (0.9.46), checked by running `npm run test:audit10` on 516c43e - every attack refused (5) - and
by reading what changed around them since:

| # | Holds? |
|---|---|
| L1 (one `replaced` word per account in an inbox) | holds - `replaced-notices-flood-inbox.mts` passes; `contacts.ts` changed only in its rejections' type |
| L2 (the replacing account keeps its contacts' words) | holds - `own-replacement-drops-contacts-word.mts` passes |
| L3 (the waiting mark cleared per folder) | holds - `waiting-note-told-again-two-folders.mts` passes |
| L4 (the creator told of other keys) | holds - `code-dropped-on-creator-side.mts` passes; `SyncSession` wires `contactOtherKeys` |
| L5 (a failed answer tried again, else kept) | holds - `lost-reply-card-stays.mts` passes |

The changes since, one line each:

| Change | Holds? |
|---|---|
| Links on the server (1.0.3, 1.0.4, 1.0.10, 1.0.11): `meta.links`, `linkAccess`, tokens, `/links`, `/link/<id>`, blob reads by `?room=`, folder links, revocation, expiry, `rewrite`, the sweep | holds - except that `keyHolders` counts expired links (L1) |
| Links on the owner's devices: making, recording, sealing (recorded *and* listed), revoking, expiring, labels, a folder's links | holds for what the account decided - but *Replace all keys* keeps the records (M1), and expiry is not checked when sealing (L1) |
| The link's page: parser, live preview, reading view, KaTeX, pictures, guest vault, offline rooms, service worker, export, menu | holds - no script, secret or access reached from a note, another guest, another site or a contact |
| Presence: guest marks, `MARKED_NAME_MAX`, the newcomer answer (1.0.16, 1.0.17), `setShared` with `setLocalState` | holds |
| Moves nobody saw (1.0.7): found, held, asked, carried out | holds - held notes and files are never pulled, fetched or taken in; `deleteUnseen` backs up first; the person decides |
| Databases the system closes (1.0.9) | holds - see the note on invariant 15 |
| An emptied note's backup (1.0.15) | holds - `writeToFile` and `adopt-remote` back up before writing nothing |
| The file limit before joining, files kept here, exclusions listed (1.0.5, 1.0.6, 1.0.8) | holds |
| Checking a recovery code (1.0.5) | holds - nothing spent, nothing kept on the server |
| Installers and images (1.0.12): settings, tags, the web build in the image, capabilities as before | holds |
| CI (1.0.2, 1.0.20): releases from `x.y.0` tags only, the review in the build job | holds - see the note on permissions |
| 1.0.20's changes for the review | holds |
| The Shared tab (1.0.18), the share window as tiles (1.0.14), brackets on the page (1.0.19) | holds - nothing sealed or shared that the account did not choose |
| The backup server's layout: `shareLink` left out of the settings it keeps | holds |

## Regression check

`npm run test:audit10` on 516c43e: every attack of the tenth audit refused. No other suite was run: no change examined
touched what the earlier audits' scripts attack in a way the reading left in doubt, and the machine runs one heavy suite at
a time.
