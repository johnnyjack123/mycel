# Sixteenth audit (1.1.16, the fixes of the fifteenth, 2026-12-29)

A narrow round before 1.2.0 (`CLAUDE.md`, Conventions: "Round after round"): only what 1.1.16 changed. Scope:
`git diff audit-15 audit-16` at 5508710 (1.1.16) - the fixes of the fifteenth audit's six findings and of the two things found
with them -, and the unchanged code those changes meet.

Asked of each fix: is it complete, or is there another path to the same harm; can something it does not expect get around
it; and does it break ordinary use. Read most closely:
- the place of a shared folder, remembered (`StateStore.folderPlace`, `Folders.rememberPlaces`, `placeHere`), what makes it
  stale, and everything measured by it: `findMovedFolders` with `othersIn`, `goneFolders`, `followKept`, `namedAt`, `marks`;
- a shared folder that really moved: still recognised, or not;
- `Rollback.planFolders` with `IndexPast`, `staying`, `landing` and `leaving`; `DocStore.makeFolder`;
- `TimeMachineSession.readNow`, `nowTexts`;
- `SharedBase.into` (`AttachmentIndex.unseen`, `FolderFiles`, `SharedFiles`).

Done in a worktree of its own (branch `audit-16-work`, made from 5508710). Nothing under `src/` was changed; 1.1.15's and
1.1.14's sources were put in its place for single runs, to tell what is new from what was there, and taken out again. Every
reproduction is a script of its own:

```
packages/plugin/scripts/audit16/*.mts   real devices (harness.mts) against in-process servers
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit16/<name>.mts`, or all of them
with `node scripts/test-audit.mjs 16`. As in the audits before, each prints `FAIL` where the harm is done, and
`EXPECTED SAFE` names what a fixed build must do. Rounds named "for comparison" pass. A name a device cannot give is refused by
the vault's stand-in.

Status:
- **reproduced**: run, and the harm seen;
- **reasoned**: traced in the code, not run;
- **suspected**: depends on behaviour outside the code (Android, Obsidian, a file system).

Attackers as in `docs/AUDIT11.md`; none was needed for anything here. Each finding names its class: **ordinary use**,
**one attacker alone**, or **several parties or timing**.

## What became of it (1.1.17, branch `fix/audit-16`, 2026-12-29)

All five are fixed. M1 and M2 are ordinary use, so the fixes are audited again (`CLAUDE.md`, Conventions). The audited commit is
tagged `audit-16` (5508710). The scripts failed on it as the audit ran them, pass now, and are `npm run test:audit16`, in CI.

**The root named below was taken, not the five edges.** Whether a shared folder itself moved or went asks three things now that
were one before: what Obsidian reported, what the person answered about later, and what was there before.

- **M1:** a remembered place that holds other things and nothing of the folder is no place of it (`Folders.holdsAt`), and is let
  go of. The notes only ever take a place away. A first note made *here* in a folder left behind empty makes it this vault's own
  too, and a notice says so.
- **M2:** what the person answered is told as such (`unseen` in `LocalChange`, with where the file lay here). Such a delete counts
  for the folder only when nothing of it is on this device or may be (`liesHere`): a whole folder deleted while Obsidian was
  closed ends its share, as it does with Obsidian open, and one note deleted is that note's alone.
- **M3 and L1, 1:** what lay in a folder before counts however this device came to know it (`othersIn`, `arrived`): for a move
  Obsidian reported, before the move; for one answered about later, before this start.
- **L1, 2:** a place is kept while a note that lay there is still asked about.
- **L2:** once the places were tried, one that would go where a folder stays now stays too, asked again until none does.
- **Answers are weighed together** (`answered`): the folder's place is decided once every note that may lie elsewhere was
  answered about. Told one by one, the last alone said where the folder went. What lies in neither place, answered in an earlier
  start, says that it did not go as a whole.
- **Said now:** a shared folder deleted here is no longer shared (`folder-deleted`), and one gone from its place that nothing
  followed, with what brings it back (`not-followed`). Both were in the log alone.
- **Checked** besides the scripts in `test:folders` ("closed": a whole folder deleted, its notes put into two folders and answered
  over two starts, into a private one, and the notice's advice taken; "left behind").

Of the notes: a private folder going back in a rollback to where a shared one stays is left as it is; the window asks about each
of its notes, and nothing goes out unasked.

## Summary

No high finding, three medium and two low, all reproduced. None needs an attacker, and none loses text. The fixes of M4, L1 and
L2 hold, and so does `SharedBase.into`. Remembering the place was the right turn: none of the fifteenth's scenes comes back. What
is left lies at its edges:

- **M1 is a regression.** The remembered place is trusted for as long as a folder of that name is there. A shared folder
  emptied elsewhere leaves an empty folder behind, and that can be a private one by the time the place is asked for.
- **M2 is older, and the fifteenth's M1 by another door.** A delete nobody saw - Obsidian was closed - is told with the index's
  path, not with where the file lay. It passes the new check, and one note deleted ends the share of the whole folder. No odd
  name is needed.
- **M3 is older, and what 1.1.16 set out to close** ("found while fixing them"). It is closed only for private notes this session
  saw being made. It takes a folder deleted within two seconds.
- **L1 is a regression:** a shared folder renamed while Obsidian was closed is no longer followed in two cases, without a word.

By the rule (`CLAUDE.md`, "What starts another round") **another round is called for**: M2 ends the sync between the people in a
folder, and M1 hands them private notes, both in ordinary use with nobody attacking - what the fifteenth audit called one for.
To weigh against that: M1 takes four steps on two devices in one order, M3 a short moment, and L1 and L2 lose nothing.

M2, M3 and L1 have one root. Which folder a note belongs to is well known by now. *Whether the folder itself went or moved* is
still concluded from single notes, by one rule for what Obsidian reported and what a person answered about later. An answer about
a delete or a move nobody saw comes long after it, one note at a time, and with work done in between.

| # | Severity | Class | Where | 1.1.15 / 1.1.14 too? | What | Status |
|---|---|---|---|---|---|---|
| M1 | medium | ordinary use | plugin, `Folders.placeHere`, `rememberPlaces` (1.1.16) | no / no | The place remembered for a shared folder can be a private folder by now: marked as shared, and renamed there it is the shared one; notes made in it reach the others unasked | reproduced |
| M2 | medium | ordinary use | plugin, `DocStore.deleteUnseen` with `Folders.goneFolders` | yes / yes | A note deleted while Obsidian was closed, its folder moved or never made here: "Deleted" ends the share of the whole folder for everyone | reproduced |
| M3 | medium | ordinary use, within two seconds | plugin, `Folders.othersIn` (1.1.16) | yes / yes | Notes of a shared folder put into a private one, the empty folder deleted at once: still taken for the folder moving when a scan had found the private notes | reproduced |
| L1 | low | ordinary use | plugin, `Folders.othersIn`, `rememberPlaces` (1.1.16) | no / not run | A shared folder renamed while Obsidian was closed is not followed when a note was made in it before the answer, or when it lay here under a kept name | reproduced |
| L2 | low | ordinary use | plugin, `Rollback.applyLocked` (1.1.16) | not run | A shared folder that has to stay in a rollback, and another one that goes back to that very place: two in one folder | reproduced |

---

## Medium

### M1 - the place remembered for a shared folder can be a private folder by now

- **Class:** ordinary use, on two devices.
- **1.1.15, 1.1.14:** did not have it. The script passes on 1.1.15; 1.1.14 looks at the record's place alone (read, not run).
- **Breaks:** what the fix promises: "so that a private folder made later under that name is not taken for it".
- **Where:** `packages/plugin/src/share/Folders.ts:411` (`placeHere`) and `:440` (`rememberPlaces`): the place is let go of only
  once it is no folder.
- **How:** a folder emptied from another device stays behind, empty: nothing removes it, and nothing should. If the shared
  folder is empty at that moment and is renamed there, its new name never comes to be here either. So the record names no folder
  of this device, and the old place still is one.
  1. **No odd name** (round 2). `Project`, shared with Pia, is emptied on the Mac, renamed `Project with Pia`, and a private
     `Project` is begun. On the Windows computer the private note lands in the folder left behind.
  2. **A name Windows cannot give** (round 3). `Team` became `Team?`. The note that kept lying in `Team` is deleted, new ones in
     `Team?` cannot come here, and a private `Team` is begun.
- **Impact:** on the Windows computer the private folder is marked as shared. Renamed there, to `Journal`, it takes the shared
  folder's record with it, on every device: in round 3 the Mac's shared note moved in among the private ones. The next note made
  in `Journal` was with Pia seconds later, unasked. The private note already there was asked about, and not sent. The place is
  in `folders.json`, so a restart changes nothing.
- **Also, reasoned:** *Share this folder…* on the private folder goes through `namedAt` (`:1897`, `:1925`) and shares the *other*
  folder with whoever was picked - the third way of the fifteenth's M2.
- **Reproduction:** `packages/plugin/scripts/audit16/old-place-now-private.mts`, rounds 2 and 3: `FAIL` three times each. Round 1,
  the folder left behind removed first, passes.
- **Fix direction:** a remembered place holds while something of the shared folder still lies in it here (`lastAt`), or while it
  is empty. Once it holds other things and nothing of the folder, let go of it, as when it is gone. That is no return to the
  vote: the notes can only take a place away, never give one.

### M2 - a note deleted while Obsidian was closed ends the share of the whole folder

- **Class:** ordinary use.
- **1.1.15, 1.1.14:** the same, in rounds 2 and 3. Round 4 was not run on them.
- **Breaks:** what the fifteenth audit's report says of the fix: "A folder counts as deleted only by what lay in it here."
- **Where:** `packages/plugin/src/sync/DocStore.ts:994` (`deleteUnseen`) and `packages/plugin/src/sync/AttachmentStore.ts:1484`
  call `onDelete` with the *index's* path. `packages/plugin/src/share/Folders.ts:1230` (`goneFolders`) takes the path it is told
  for where the note lay.
- **How:** the window *Moved or deleted while Mycel was not running?* asks note by note. "Deleted" tells a delete at the index's
  path, which is inside the shared folder by definition. The folder counts as deleted when its place here is no folder. That
  holds whenever it moved while Obsidian was closed, or could never be made here.
  1. **The folder moved, no odd name** (round 2). With Obsidian closed, the owner moves the shared `Team` into `Work` with the
     file manager and deletes one of its notes there. The window offers "All: keep this device's places" for the two that moved,
     and leaves the third. That one still counts as a note that stayed (`findMovedFolders`), so the record does not follow.
     "Deleted" on the last card then ends the share.
  2. **"Deleted" pressed first** (round 4): the share ends while the other two still wait to be asked about.
  3. **A name this device cannot give** (round 3): the fifteenth's M1, round 2, with the note in `Inbox` deleted while Obsidian
     was closed.
- **Impact:** the share ends for everyone in the folder; each keeps a copy that no longer changes. The window says "Deleted on
  every device. 'Deleted notes and files' can restore it.", and nothing says on the owner's devices that the folder is no longer
  shared. No text is lost.
- **Also, reasoned:** a member is not offered "Deleted" for a *note* of someone else (`foreign`), but is for a *file*
  (`Moves.find` sets it for notes alone). Their folder moved while closed, one picture deleted, and they have left it.
- **Reproduction:** `packages/plugin/scripts/audit16/deleted-while-closed.mts`, rounds 2, 3 and 4: `FAIL` twice each. Round 1, the
  folder where it always was, passes.
- **Fix direction:** a delete nobody saw says nothing about the folder, wherever the file lay: told as such, it is that note's
  alone while anything else of the folder is live. Only when nothing is left did the folder go. For 1, `findMovedFolders` has to
  leave out the notes still held by a question, or weigh the folder again once the last one is answered.

### M3 - a private folder is still taken for the place a shared one moved to

- **Class:** ordinary use, by timing: the emptied folder deleted within two seconds of the last note moved, by a quick hand or by
  a plugin that removes empty folders.
- **1.1.15, 1.1.14:** the same, and for private notes made in Obsidian too (round 1). 1.1.16 closed that one.
- **Breaks:** "A folder that held something else before is no place a folder moved to" (`docs/AUDIT15.md`, invariant 29).
- **Where:** `packages/plugin/src/share/Folders.ts:1196`: `othersIn` leaves out every note in `found`.
- **How:** `found` holds what a scan came across, "no sign that the folder they lie in was there before", and is kept until the
  plugin stops. That is more than notes written while nothing was looking:
  1. **Every note of a vault, in the session that first connected it** (round 2). `Papers/Bill.md` was there for years.
  2. **A note written while Obsidian was closed**, for the whole session after (round 3).

  The owner moves the notes of the shared `Choir` into the private `Papers` and deletes `Choir`. Nobody else is seen in `Papers`,
  so `Choir` moved there.
- **Impact:** `Papers` is the shared folder from then on. A note made in it was with Pia seconds later, unasked, and nothing said
  that the folder is shared but the explorer's mark. `Bill.md` was neither sent nor asked about.
- **Why no test saw it:** `test:folders` makes its private note with `userCreate`, in the running session.
- **Reproduction:** `packages/plugin/scripts/audit16/private-folder-not-seen.mts`, rounds 2 and 3: `FAIL` twice each.
- **Fix direction:** `found` is meant for a note that came with the folder. Leave out only what was found in the same batch, or
  what lay at the shared folder's old place before; a note known since before the batch counts, however it became known. See L1:
  both want "did it lie there before the notes came", not "when was it made".

## Low

### L1 - a shared folder renamed while Obsidian was closed is not followed, and nothing says so

- **Class:** ordinary use.
- **1.1.15:** did not have it; all three rounds pass there. **1.1.14:** not run.
- **Where and how:** two of the new checks, each in a case of its own.
  1. **A note made before the answer** (round 2), `packages/plugin/src/share/Folders.ts:1198`. `Team` was renamed `Crew` with the
     file manager. The owner works on - a note is made in `Crew` - and then answers "Moved here - keep this place". The note is
     older than the answer, so `Crew` "holds something else".
  2. **A kept name** (round 3), `:440`. `Team` on the Windows computer is `Team?` everywhere else. Renamed `Crew` while closed, it
     is no folder at the start, nothing waits to be weighed yet, and its place is let go of before the person was asked.
- **Impact:** the record stays at a place where no folder is. The notes that were in it go on syncing with everyone. What is made
  in `Crew` from then on reaches nobody, on any device, and a restart does not mend it. Neither note made there was asked about,
  then or at the next start. Only the explorer's missing mark shows it. No share ends: one note deleted afterwards is that note's
  alone. In 1, renaming the folder back in Obsidian brings it together again (both by reading).
- **Reproduction:** `packages/plugin/scripts/audit16/moved-while-closed.mts`, rounds 2 and 3: `FAIL` twice each. Round 1, answered at
  once, passes.
- **Fix direction:** keep the place while a question about a note of that folder is open. For 1 see M3. And where every note of a
  shared folder went to one place but the folder is not followed, say so: a notice is cheap, and the log alone knows it now.

### L2 - two shared folders in one place after a rollback in which one has to stay

- **Class:** ordinary use, seldom: two shared folders, one going back to the place of the other, and a name this device cannot
  give.
- **1.1.15, 1.1.14:** not run. 1.1.15 moved the record to the name it cannot give (the fifteenth's M4) and had no `staying`.
- **Breaks:** "Never two in one place, nor one in another" (`Rollback.planFolders`).
- **Where:** `packages/plugin/src/sync/Rollback.ts:909-921`: a folder whose place cannot be made is put in `staying`, and the
  others are moved by the plan as it was. `clashes` (`:367`) was asked before that.
- **How:** `Alpha?` and `Beta` are both shared. `Beta` became `Gamma`, then `Alpha?` became `Beta`. Rolled back on the Windows
  computer, `Alpha?` cannot be made, so that folder stays at `Beta`; `Gamma` goes back to `Beta` all the same.
- **Impact:** both records say `Beta`, on every device. In the run a note of one lost its share (`Beta/B1.md: left its shared
  folder`), a note made there afterwards went to one of the two, and deleting the folder ended both. The rollback names the folder
  that stays, not the one that joined it.
- **Reproduction:** `packages/plugin/scripts/audit16/two-folders-one-stays.mts`: `FAIL` once.
- **Fix direction:** try the places first (`makeFolder` for each move), then look for clashes again with the ones that stay, and
  move the records last.

---

## Notes

Looked at, and not findings. All of them reasoned only.

**`into` and a merge that comes out as an older version.** `unseen` answers "seen" when the entry's lineage holds the hash the
merge came out as. If that content is, byte for byte, one an earlier version already had, and the account's other device wrote an
entry of that lineage at the same moment, a version never merged in would count as seen. It takes a canvas put back exactly as it
was, and two writes at once; nothing in the runs below came near it. A plugin before 1.1.16 beside this one ignores the field and
does not go round in circles with it.

**Two shared folders one inside the other, both under kept names,** are at their records' places here (`taken`), as `apart` had
it in 1.1.15: neither is found on this device. Their shares do not end.

**A rollback with a folder that stays and a *private* one going back to its place** ends as L2 does, with private notes among
shared ones. The window asks about each as moved in, and the rollback says which folder stays.

**`leaving` does not name notes the rollback brings back from the trash** outside the folder. They were not in it.

**The Time Machine's first read** (`TimeMachine.ts:378`) can still fail for a note another program holds. It does before anything
is written: the Time Machine then does not open.

**A folder renamed by a file manager while Obsidian runs** reaches the plugin as deletes and creates, as `docs/MOVES.md` says. For
a shared folder that is the whole folder deleted. Not touched by this diff.

## What became of each fix examined

| # | Holds? |
|---|---|
| M1 (one note deleted) | holds for every delete Obsidian reports and for a rollback's (`trashNote` tells where the note lay); not for one nobody saw (M2) |
| M2 (a private folder as the shared one) | holds - a note of the folder lying elsewhere no longer says anything. Not where the remembered place itself has become private (M1) |
| M3 (a rollback onto a private folder) | holds - what lies at the place is asked by where it *will* lie, and what was not in it then keeps the folder where it is |
| M4 (a rollback to a name refused) | holds for the folder itself - `makeFolder` looks after the call; not for another shared folder going to the place it stays at (L2) |
| L1 (a file that cannot be read) | holds - `readNow` and `nowTexts` stand in with nothing and forget the failure; no read is left outside a `step` after the first write |
| L2 (a subfolder of its own) | holds |
| Found while fixing (`othersIn`) | holds for private notes the session saw being made; not for found ones (M3), and it stops a real move (L1) |
| Found by the suites (`SharedBase.into`) | holds - see the note, and the runs below |

`folders.json` itself: unreadable or lost, every place is taken anew from the records at the next start; a crash before the
debounced save leaves the place before, which is let go of or replaced as soon as it is no folder or the record's place is one; a
share that ended is pruned, and one made again starts without a place; *Disconnect this vault* removes the file. By reading.

## Regression check

Nothing under `src/` was changed. `test:audit15` was run on 5508710, without a failure. Besides the reproductions, two more
trials, without a failure and not kept:
- **a canvas of a shared folder drawn on by three devices** (two of the owner, one of a writer), at random over a slowed network,
  devices restarted in between: six runs of 40 cards each. All three ended with one file and every card.
- **two shared folders swapping names**, with the owner's other device on, off, and all at once; then, on that device, a note
  deleted, the folder moved into another one and a note made in it; the folder above renamed; the folder moved back to the top
  past the empty one left there. Records, notes and shares were right each time.

Not run: the other suites, which CI runs on this commit. That they pass says nothing against the findings: no suite has a folder left
behind empty and used again, answers a delete or a late move in the window for a shared folder, or rolls back two shared folders
of which one cannot go.

## Not reached

- Obsidian itself: the windows, the notices and the explorer's marks were read, not seen. That *Share this folder…* names the
  wrong folder in M1 was read.
- The real two seconds of M3: the harness settles in 0.3 s, and the script deletes the folder at once.
- 1.1.14 for M1, L1 and L2, and 1.1.15 for L2.
- An index that arrives in parts was read only: the pass starts after the index synced, and a record without its notes yet
  decides nothing until a change is made here.
