# Seventeenth audit (1.1.17, the fixes of the sixteenth, 2026-12-29)

A narrow round before 1.2.0 (`CLAUDE.md`, Conventions: "Round after round"): only what 1.1.17 changed. Scope:
`git diff audit-16 audit-17` at f2022ed (1.1.17) - the fixes of the sixteenth audit's five findings -, and the unchanged code
those changes meet. M4 and L4 lie outside of that: they came up because a script of the sixteenth audit failed now and then.

Asked above all, since each of the last four rounds found something in how a shared folder is taken to have moved or gone:
- can a private folder still become the shared one, so that what is written there reaches others unasked;
- can the share of a whole folder still end, or a folder stop being shared, when nobody meant it;
- and the other way round: is a shared folder that really moved, was renamed or deleted still handled as in 1.1.1, the version
  released, or better - Obsidian open or closed, answered at once, one by one, in part or over several starts, by the owner or a
  member, with a second device.

Read most closely: `Folders.holdsAt`, `placeHere`, `rememberPlaces`, `findMovedFolders` with `answered`, `answeredFrom`, `apart`
and `stays`, `othersIn` with `arrived`, `goneFolders` with `unseen` and `liesHere`, `sayOtherName`; `takeMove`, `deleteUnseen`,
`bringBack` and `heldMove` in `DocStore` and `AttachmentStore`; `Moves`; `blocks` in `Rollback`; the new notices in `main.ts`.

Done in a worktree of its own (branch `audit-17-work`, made from f2022ed). Nothing under `src/` was changed; 1.1.16's and 1.1.1's
sources were put in its place for single runs, to tell what is new from what was there, and taken out again. Every reproduction
is a script of its own:

```
packages/plugin/scripts/audit17/*.mts   real devices (harness.mts) against in-process servers
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit17/<name>.mts [round]`, or all of them
with `node scripts/test-audit.mjs 17`. As in the audits before, each prints `FAIL` where the harm is done, and `EXPECTED SAFE`
names what a fixed build must do. Rounds named "for comparison" pass.

Status:
- **reproduced**: run, and the harm seen;
- **reasoned**: traced in the code, not run.

Attackers as in `docs/AUDIT11.md`; none was needed for anything here. Each finding names its class: **ordinary use**, **one
attacker alone**, or **several parties or timing**.

## What became of it (1.1.18, branch `fix/audit-17`, 2026-12-30)

All eight are fixed. M1, M2 and M4 are ordinary use, so the fixes are audited again (`CLAUDE.md`, Conventions). The audited commit
is tagged `audit-17` (f2022ed). The scripts failed on it as the audit ran them, pass now, and are `npm run test:audit17`, in CI.

**The question asked for below was the user's decision, and is built** (`docs/MOVES.md`, M9): a shared folder gone from its place at
a start is asked about once, as a whole, before its notes. Nothing is concluded from the answers about its notes any more, and
what 1.1.17 had built for that is gone, the notice `not-followed` with it.

- **M1, M2, L3 and the third case of L1:** the person says where the folder is, that it was deleted, or that it is to come back,
  and that is carried out in one step (`Folders.movedTo`, `staysAt`, `deletedWhole`). Until then nothing of it is pulled
  (`holdFolder`) and nothing on the device lies in it (`Folders.missing`). A member is asked as the owner is. A single note
  answered about later never says anything of its folder, and a file of someone else's folder offers no *Deleted*.
- **L1, the first two, and L2:** the window says how much else lies in the folder found. Chosen, that folder is the shared one, on
  every device; not chosen, its notes are asked about one by one, and each card says that one kept outside the shared folder is
  no longer shared.
- **M3:** a folder is moved by its id, with those lying in it (`movedTo`; `findMovedFolders` for moves Obsidian reports). One asked
  about whose old place another takes makes room under a free name until it is answered.
- **M4:** the state and the place in the log it stands for are read together, before anything is awaited
  (`DocHandle.startingState`), in all four places. **Shares made before are not mended by it**: ending such a share and sharing
  anew is what helps, and the release's notes say so.
- **L4:** what could not be signed is sent as soon as the room has its new epoch, not five seconds later (`VaultSocket`, `rekey`):
  that was the delay after every share. And a delete made before the folder's document names the note is kept, and marked there
  once it does (`Folders.deleteEarly`).

**The scripts were changed for the new question:** where the window asked about notes, they answer about the folder first, and run on
earlier versions as before. Two were made to set their scene reliably: round 7 of `starting-point-behind.mts` waits until the
folder's first change is out - an empty log gets no starting point, and nothing was deleted then -, and round 3 of
`delete-comes-back.mts` leaves a delete to its device for longer than the change waits, as on a device.

## Summary

No high finding, four medium and four low, all reproduced. None needs an attacker, and none takes text from the one who wrote it; by
M4 it does not reach the others. **None is new:** the four medium ones, L3 and L4 behave the same in 1.1.16 and in 1.1.1, the
version released. The fixes of the sixteenth audit do what they say in the scenes they were made for. What is left there are the
same questions asked in another order, or of two folders:

- **M1 and M2 are the order of the answers, and what Mycel did before them.** The window asks note by note, long after the fact.
  Where the folder went is concluded from the answers and from the vault as it is *by then*: a note pulled into the old place, or
  brought back there, turns a folder that moved into one whose notes were all taken out; and one "Deleted" before two "Bring it
  back" is a whole folder deleted. M1 needs nothing unusual: a shared folder is one that others write in.
- **M3 is a slip of its own:** the record of one shared folder is moved by its path, and takes another one along.
- **A private folder that was there before is no longer taken for the shared one**, in any scene tried. 1.1.1 did it in the plainest
  of them (L1 and L2, round 1). Here 1.1.17 is clearly better than what is released.

**M4 has nothing to do with folders that moved, and weighs most.** Whoever a note or folder is shared with *without its history*
gets a starting point that can lack the last change it claims to hold. That change never comes, nor anything built on it, and
nobody is told: the cloud says "synced" on both sides. It takes a change from another device within milliseconds, but for a folder
Mycel makes that change itself, with every share, on an owner's second device. The fix is small: two lines in another order, in
four places.

By the rule (`CLAUDE.md`, "What starts another round") **another round is called for**: M1, M2 and M4 end the sync between the people
in a note or folder in ordinary use with nobody attacking, which the fifteenth and the sixteenth audit called one for. To weigh
against that: all of them are as old as the release, so 1.2.0 makes nobody worse off by them. In M1 and M2 the owner is told that
something left the share, though not why; a member who leaves by M2 is told nothing, and of M4 nobody is. M4 should not wait.

**For the fix, rather than three more conditions.** Four rounds have now found the same thing at its edges: whether a *folder* moved
or went is concluded from answers about its *notes*. At the start all of it is known at once - every note of the folder missing, its
place gone, and where the files lie. One question per shared folder there ("The shared folder "Team" is no longer where it was.
Moved to "Work/Team" / deleted / bring it back"), answered before its notes are asked about and before anything is pulled into it,
leaves no order to get wrong. It settles M1, M2 and L3, and the third case of L1 with them. That is a change of the window and so
the user's decision (`docs/MOVES.md`).

| # | Severity | Class | Where | 1.1.16 / 1.1.1 too? | What | Status |
|---|---|---|---|---|---|---|
| M1 | medium | ordinary use | plugin, `Folders.findMovedFolders`, `renamed` | yes / yes | A shared folder moved while Obsidian was closed; its old place is a folder again before the answers - a note somebody added, or one brought back: every note that moved leaves its share | reproduced |
| M2 | medium | ordinary use | plugin, `Folders.liesHere`, `goneFolders` | yes / yes | A shared folder gone while Obsidian was closed: "Deleted" for one note first ends the share of all of it, though the others are brought back; a member leaves the folder by one picture | reproduced |
| M3 | medium | ordinary use, seldom | plugin, `Folders.findMovedFolders` with `followFolderRename` | yes / yes | Two shared folders renamed while Obsidian was closed, one to the other's old name: both become one, and what is meant for the one's people goes to the other's | reproduced |
| M4 | medium | ordinary use, by timing | plugin, `Sharing.share`, `makeLinkKept`, `Folders.startingPointOf`, `folderStart` | yes / yes | Shared without history, a note or folder can lack a change made at that moment, and every later one built on it, for good and unsaid | reproduced |
| L1 | low | ordinary use | plugin, `Folders.goneFolders`, `renamed`, `othersIn` | yes / other harm | "They stay shared", says the notice; deleting the empty folder left behind, or renaming a note once the old place exists again, ends it | reproduced |
| L2 | low | ordinary use, seldom | plugin, `Folders.othersIn` | yes / yes, and worse | A private folder begun while Obsidian was closed becomes the shared one | reproduced |
| L3 | low | ordinary use | plugin, `Folders.findMovedFolders` | yes / yes | A member's copy of a shared folder moved while Obsidian was closed is not followed, and nothing says so | reproduced |
| L4 | low | ordinary use, by timing | plugin, `Folders.deleted`, `FolderIndex.markDeleted` | yes / yes | A note deleted in a folder shared a moment ago is said to be deleted for everyone, and comes back on every device | reproduced |

---

## Medium

### M1 - a shared folder moved while Obsidian was closed: every note leaves its share once the old place is a folder again

- **Class:** ordinary use. Two ordinary steps: the owner moves the folder with Obsidian closed, and somebody adds a note to it
  before the owner's next start. Or one: a note of it was deleted too, and "Bring it back" is pressed first.
- **1.1.16, 1.1.1:** the same, in rounds 2, 3 and 4. In round 1 both left the record at the old place; 1.1.17 follows.
- **Where:** `packages/plugin/src/share/Folders.ts:1263-1266` (`findMovedFolders`, `stayed` and `leftEmpty`, asked of the vault as it
  is when the *answers* are weighed) and `:1404` (`renamed`: the old place is a folder, so the owner took the note out).
- **How:** the window asks after the start, and by then Mycel itself may have made the old place anew. A held note is not pulled,
  but any other note of the folder is.
  1. **Somebody adds a note meanwhile** (rounds 3 and 4). `Team`, shared with Pia, was moved into `Work`. Pia adds `News.md`. The
     start pulls `Team/News.md` first, so `Team` is a folder and holds a note of the shared folder. The owner presses "All: keep
     this device's places". `News.md` counts as a note that stayed, the folder as one that did not move, and each of the others
     as taken out by its owner. The same with a note made on the owner's own other device.
  2. **"Bring it back" first** (round 2). One note was deleted besides. Brought back while the folder's place is still the old one,
     it lands in `Team`. The other order (round 1) is right: the folder is followed, and the note comes back at its new place.
- **Impact:** every note that moved leaves the share, one after the other: the others keep a copy that no longer changes, and what
  either side writes from then on reaches the other no more. The shared folder is `Team`, with only the new note in it. A notice per
  note says that it is no longer in the shared folder; nothing says why. No text is lost. Moved back, the notes are shared anew
  after a question each, and the others then have each twice (by the design, `docs/PHASE7.md`; not run).
- **Reproduction:** `packages/plugin/scripts/audit17/old-place-comes-back.mts`, rounds 2, 3 and 4: `FAIL` three times each. Round 1
  passes.
- **Fix direction:** whether the folder's place was gone is known at the start, before anything is pulled (`Moves.find` runs then).
  Keep that, and let nothing that came to the place since say that the folder stayed: what this start pulled or brought back is a
  newcomer and moves along (`moveFolder` does that already). And an answered move is never "taken out of the folder"
  (`moveOut`): the person said where a file lies, not that it should leave the share.

### M2 - "Deleted" pressed for one note ends the share of the whole folder, though the others are brought back

- **Class:** ordinary use: a shared folder gone while Obsidian was closed - deleted by mistake, lost with a drive or a cloud
  client -, one of its notes not wanted any more, and that one answered first.
- **1.1.16, 1.1.1:** the same, in both rounds; there no notice told the owner. The sixteenth audit's M2 was this harm where the
  other notes are still on the device; that is closed.
- **Breaks:** what the sixteenth audit's report says of the fix: "one note deleted is that note's alone."
- **Where:** `packages/plugin/src/share/Folders.ts:1368` (`liesHere`), asked by `goneFolders` (`:1358`).
- **How:** a delete answered about counts for the folder unless something of the folder is here "or may be". What may be here is
  taken from `held === 'elsewhere'`, a note with a likely place in the window. A note gone without a trace is held as `'gone'`,
  and counts as nothing here - but it is still asked about, and one of its two answers is "Bring it back". The moves wait for the
  last answer (`:1218`); the deletes do not.
  1. **The owner** (round 2): `Team` is gone. "Deleted" for `Log`: the share ends for everyone at once. "Bring it back" for the other
     two makes them private notes. In the other order (round 1) only `Log` is deleted.
  2. **A member** (round 3): the window offers a member no "Deleted" for the owner's *notes*, but does for a *file* (`Moves.ts:192`
     sets `foreign` for notes alone). Pia presses it for a picture: she has left the whole folder. Then "Bring it back" fails for
     each note ("Not brought back: the server's version could not be had, or the note was deleted meanwhile"), and the picture is
     not deleted for anyone, although the window said "Deleted on every device".
- **Impact:** as M1, for the whole folder. The owner gets the notice that the folder was deleted and is no longer shared, while
  still answering; a member gets none on the device it happened on. No text is lost.
- **Reproduction:** `packages/plugin/scripts/audit17/one-deleted-the-rest-back.mts`, rounds 2 and 3: `FAIL` twice each. Round 1 passes.
- **Fix direction:** weigh such a delete as the moves are weighed: once no note or file of that folder is asked about any more,
  whatever it is held as. Only if by then everything of it was answered "Deleted" did the folder go. And set `foreign` for a file
  of someone else's folder too, as for a note.

### M3 - two shared folders become one when one takes the other's old name while Obsidian is closed

- **Class:** ordinary use, seldom: two shared folders of one owner, both renamed with Obsidian closed, one to the name the other
  had. Three steps.
- **1.1.16, 1.1.1:** the same, line for line.
- **Where:** `packages/plugin/src/share/Folders.ts:1274`: `this.followFolderRename(folder.path, moved)` moves *every* record at that
  path (`:1033`), not the one of the folder found. The folders are taken one after the other, and `folder` is what it was before
  the loop began.
- **How:** `Crew` (shared with Quin) became `Crew 2026`, `Team` (shared with Pia) became `Crew`. `Team` comes first: its record goes to
  `Crew`. Then `Crew` is taken to `Crew 2026`, and every record at `Crew` goes along: its own, and `Team`'s, there since a moment
  ago. Swapping the two names does the same. The other way round - the folder that makes room comes first - it is right (round 1).
- **Impact:** both records name one folder, on every device of the owner. `Team`'s notes are moved into `Crew 2026` after it. The notes
  of `Crew` leave their share, so Quin gets nothing more, and are asked about as moved into the folder shared with Pia. **What is
  written into that folder from then on reaches Pia, unasked, instead of Quin**; what is written into `Crew` reaches nobody. One
  notice says that a note is no longer in its shared folder.
- **With Obsidian open** it is right: each rename is told in its order.
- **Reproduction:** `packages/plugin/scripts/audit17/two-shared-folders-renamed.mts`, rounds 2 and 3: `FAIL` six times each. Round 1
  passes.
- **Fix direction:** move the folder that was found, by its id (`moveFolder(folderId, folder, moved)`), and those lying *inside* it.
  Better, find where every folder went first, then move the records: no record then lies at a place only because this pass put it
  there.

### M4 - someone a note or folder is shared with, without its history, can miss a change for good

- **Class:** ordinary use, by timing: no step is unusual, but another device's change must arrive within a few milliseconds.
- **1.1.16, 1.1.1:** the same (run on both; 1.1.16 with a note and a folder).
- **Where:** in four places the document's state is read, then signed and encrypted, and only then the log position it stands for:
  - `packages/plugin/src/share/Sharing.ts:779-781` (`share`, a note shared without history) and `:406-408` (`makeLinkKept`, a link);
  - `packages/plugin/src/share/Folders.ts:1834-1836` (`startingPointOf`: every note of a folder shared, or moved into one);
  - `packages/plugin/src/share/Folders.ts:2293-2295` (`folderStart`: the folder's document).
- **How:** a frame of another device applied while the state is being signed moves the position on. The starting point then says "the
  log up to #N" and does not hold #N. The server compares N with its log, finds the head (`packages/server/src/rooms.ts:1172`),
  and takes it. The new member's device asks for what comes after N, and never for N. Yjs holds back every change
  that builds on a missing one, silently and for good, but carries out its deletes at once.
- **When:**
  - **A folder, with nobody doing anything.** Each of the owner's devices writes the folder's name into a document it finds empty
    (`Folders.ts:742`), just when the starting point is made. That was the frame missing in the case recorded in full. Without
    any forcing, a member's device lacked something in 4 of 182 folders shared here, server and devices on one computer.
  - **A note, while it is written in** on another device of the owner, or by somebody it is shared with already. With seven
    changes a second, 1 of 64 links lacked one. The gap is under a millisecond for a small note and 7 ms at 200 KB.
- **Impact:**
  - **A note** (rounds 2, 3, 5 and 6): the new member, a reader as a writer, and a link's guest see the note without that change. In
    the script nothing the owner's two devices wrote afterwards reached them either. What the member writes does reach the
    owner. Replaced whole by the owner, the note was *empty* for the member: the old text is taken out, the new one held back.
  - **A folder** (round 7): every later change of that *device* to the folder's document is lost on the member: the notes it makes never
    reach her, what it deletes stays with her. What the other device does arrives.
  - **Nobody is told.** The room counts as caught up, and the cloud says "synced" on both sides (checked for a note).
  - **What does not mend it:** a restart, later changes, sharing again with or without history. After sharing again a *new*
    device of the member has all of it. Ended and shared anew, the note is there whole, beside the member's old copy.
  - Not affected: a note shared with its history (round 4), and the account's own devices. The compaction's snapshots count the
    frames they were made of (`Compactor.ts`, by reading).
- **Reproduction:** `packages/plugin/scripts/audit17/starting-point-behind.mts`, which holds the signing until the other device's change
  has arrived: rounds 2, 3, 5, 6 and 7 fail, 16 times in all; rounds 1 and 4 pass, for comparison.
- **Fix direction:**
  - Read the position in the same step as the state, before anything is awaited. The document is changed and the position moved on in
    one step too (`VaultSocket.ts:1078-1083`), so they fit. A frame arriving afterwards then makes the server refuse a note's
    starting point, as the comments there intend, and the loop tries again; a folder's is taken, and the member gets the frame
    after it (reasoned: the change was not tried).
  - That mends nothing already shared, and 1.1.1 is out. A device can tell: a room caught up whose document still holds changes back
    (`doc.store.pendingStructs`) lacks something. It could read the room from its start again, which brings the newest starting
    point, once the owner has shared it again; and it should say so. At least a line in the release's notes.

## Low

### L1 - "They stay shared", says the notice, and the next ordinary step ends it

- **Class:** ordinary use.
- **1.1.16:** the same, with no notice at all. **1.1.1:** another harm, and a worse one: `Work` itself became the shared folder. In
  round 4 it followed the folder; 1.1.16 and 1.1.17 do not.
- **Where:** `packages/plugin/src/share/Folders.ts:1357` (`named`), `:1404` (`renamed`), `:1309` (`othersIn`); the notice in
  `packages/plugin/src/main.ts:3080`.
- **How:** the notes of the shared `Team` were put into the private `Work` with Obsidian closed, and `Team` deleted. `Work` held
  something else, so it is rightly not taken for the folder, and `not-followed` says: "They stay shared". So they are, but the
  folder's record goes on naming `Team`:
  1. **The empty folder left behind** (round 2). On the owner's other device the notes moved out of `Team`, which stays there, empty
     and marked as shared. Tidied away, it is the whole folder deleted: the share ends, of the notes in `Work` too.
  2. **`Team` is a folder again** (round 3), because Pia added a note. The next rename of one of the notes *within* `Work` takes it out
     of the share. Before her note it did not. The notice's advice - rename `Work` to `Team` and back - can no longer be followed
     either.
  3. **Not followed although nothing private is in it** (round 4). A private `Crew` became `Crew 2026`, `Team` became `Crew`, and the
     cards of `Team` are answered first. The notes of `Crew` are still asked about, count as lying in `Crew`, and `Team` is weighed
     only this once. Answered with "All", it is followed.
- **Impact:** the sync of these notes ends between the people in the folder, a while after a notice said the opposite. Low, because the
  owner did take them out of the folder: with Obsidian open the same step ends their share at once, and says so.
- **Reproduction:** `packages/plugin/scripts/audit17/after-not-followed.mts`, rounds 2, 3 and 4: `FAIL` once or twice each. Round 1
  passes.
- **Fix direction:** a folder deleted while live notes of it lie elsewhere on the device is no folder deleted. For 3, leave out of
  `othersIn` what is held as `'elsewhere'`, or weigh again once it is answered.

### L2 - a private folder begun while Obsidian was closed becomes the shared one

- **Class:** ordinary use, seldom.
- **1.1.16:** the same. **1.1.1:** the same, and in round 1 too, with a private folder there for long.
- **Where:** `packages/plugin/src/share/Folders.ts:1252`: for a move answered about later `since` is 0, so `othersIn` leaves out every
  note that arrived in this session, those the start's scan found too.
- **How:** with Obsidian closed, the owner begins `Papers` with `Bill.md`, puts the notes of the shared `Team` into it and deletes
  `Team`. The scan finds `Bill.md` at the start, before any answer. `Papers` is the shared folder.
- **Impact:** a note made in `Papers` later reached Pia unasked. `Bill.md` itself is not sent: the window asks about it, naming Pia, so
  the owner learns of it. Low for that, and because the two cannot always be told apart: `Team` renamed `Papers` and a note then
  written into it, all with Obsidian closed, looks the same.
- **Reproduction:** `packages/plugin/scripts/audit17/begun-while-closed.mts`, round 2: `FAIL` twice. Round 1, `Papers` there before,
  passes.
- **Fix direction:** what a *scan* found at the start counts as there before; what was made in the running session does not. A folder
  really renamed, with a note written into it while closed, is then not followed - said, and mended by the notice's advice. Not
  sharing is the safe side.

### L3 - a member's copy of a shared folder moved while Obsidian was closed is not followed, and nothing says so

- **Class:** ordinary use.
- **1.1.16, 1.1.1:** the same.
- **Where:** `packages/plugin/src/share/Folders.ts:1206`: `if (folder.owner) continue` - the pass is for the owner's folders alone, and
  `not-followed` with it.
- **How:** Pia moves her copy into `Work` with Obsidian closed and answers "All: keep this device's places". Her record of the folder
  stays at `Shared/Team`. With Obsidian open it follows the folder's rename event.
- **Impact:** the notes that moved go on syncing. A note she makes next to them reaches nobody, and what the others add lands in a
  new `Shared/Team`. This is what L1 of the sixteenth audit was for the owner.
- **Reproduction:** `packages/plugin/scripts/audit17/member-moved-while-closed.mts`, round 2: `FAIL` once. Round 1, Obsidian open, passes.
- **Fix direction:** the same pass for a member's folder; its record is theirs alone, and nothing reaches the others by it. At least
  the notice.

### L4 - a note deleted in a folder shared a moment ago comes back on every device

- **Class:** ordinary use, by timing: a note deleted on the owner's other device within seconds of the folder being shared.
- **1.1.16, 1.1.1:** the same, with round 3. Left to chance it did not happen in nine runs of round 2 on 1.1.1.
- **Where:** `packages/plugin/src/share/Folders.ts:1416` (`deleted` marks the note in the document as this device has it, and says so
  whatever came of it); `packages/plugin/src/sync/FolderIndex.ts:206` (`markDeleted` does nothing for a note the document does not
  hold); `Folders.ts:840` (`undecided`).
- **How:** a folder shared without history moves to a new epoch. Now and then the sharing device's first change to the folder's document
  falls between the two epochs, is not signed, and goes out only at the next try, five seconds later (`UNSIGNED_RETRY_MS`,
  `VaultSocket.ts:30`). Until then the owner's other device has an empty document that counts as synced. A note deleted there is
  marked nowhere. After 30 seconds (`decideMs`; 2 in the harness) the delete counts as one never decided on, and the note is revived.
- **Impact:** the notice said "deleted for everyone", and the note is back for everyone. Nothing is lost; deleted again, it is gone. But
  a note that comes back while a moved folder is being asked about makes the old place a folder again, a third way into M1.
- **It makes `npm run test:audit16` fail now and then**, in CI too: `deleted-while-closed.mts`, round 4, in 4 of 17 runs of the whole
  script.
- **Reproduction:** `packages/plugin/scripts/audit17/delete-comes-back.mts`. Round 3 refuses the first signature once, and failed all five
  times; round 2 leaves it to chance (2 of 6 folders in one run, none in most). Round 1, the note deleted six seconds later, passes -
  unless M4 strikes, which it does not look for.
- **Fix direction:** decide a delete only once the document holds the note: wait for the entry as long as the vault index names the note
  in the folder, and mark it then. Say "deleted for everyone" only when something was marked.

---

## Notes

Looked at, and not findings. All of them reasoned only, unless said otherwise.

**The notice's advice** ("rename it to "Team" and back") is run in `test:folders` ("closed"). It cannot be followed where this
device cannot give that name (`Team?` on Windows), and for a folder that lay deeper it names a path (`Work/Team`), which
Obsidian's rename field does not take.

**"Its notes lie in several folders"** is also said when they were only flattened into one: a subfolder's notes put next to the
others.

**"Keep the server's place" answered first for one note** makes the old place a folder again, as in M1. Then the owner did say that
one note belongs there; the others leave the share all the same.

**The last answer being "Bring it back" or "Keep the server's place"** weighs nothing by itself. What was answered before waits for
the next change of a note or file of any folder, or the next start, which asks no more. The folder is followed late, not wrongly.

**A note made in the moved folder between two starts, the window left open the first time,** lies there before the second start. The
folder is then not followed, and the notice says so. The safe side; 1.1.1 followed it.

**A kept name let go of at a start** (`Team?` lying here as `Team`), when every note of it is held as gone and a private one lies
there: brought back afterwards, its place is taken from the notes that come. Nothing goes out.

## What became of each fix examined

| # of the sixteenth | Holds? |
|---|---|
| M1 (the remembered place now private) | holds: the four ways to it were traced again, `holdsAt` takes the place away in each, and the notice on a first private note says the truth |
| M2 (one note deleted while closed) | holds where the folder's other notes are here or have a likely place; not while they are gone too and still asked about (M2 here) |
| M3 (notes put into a private folder) | holds for every private folder that was there before, however this device came to know it; not for one begun while Obsidian was closed (L2) |
| L1 (a folder renamed while closed) | holds for the owner, answered at once, one by one and over two starts; not when the old place is a folder again (M1), for two folders at once (M3), nor for a member (L3) |
| L2 (two folders in one place after a rollback) | holds: `blocks` asks again until no more folder stays, and `landing` takes the notes of each that stays with it |
| `folder-deleted`, `not-followed` | both are said when they should be; what `not-followed` promises does not last (L1) |

## Regression check

Nothing under `src/` was changed; it was compared with f2022ed at the end. `node scripts/test-audit.mjs 16` was run once on it: four
scripts pass, and `deleted-while-closed.mts` failed once (L4) and passed when run again. The other suites were not run; CI runs
them on this commit.

## Not reached

- M4 over a real network and with a phone: how often it happens there is not known. A slower device leaves a longer gap. A note
  moved into a shared folder goes the same way (`join` calls `startingPointOf`) and was not run by itself, nor was a folder's link.
- Obsidian itself: the window, the notices and the explorer's marks were read, not seen. That a file manager's move with Obsidian
  *closed* reaches the plugin only through `Moves` is as `docs/MOVES.md` says.
- The real two seconds (`settleMs`): the harness settles in 0.3 s, and the scripts wait between answers as a person would.
- M1 to M3 on a phone, where moves with Obsidian closed are made in the system's file app: no reason to expect anything else.
