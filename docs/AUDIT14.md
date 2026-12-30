# Fourteenth audit (1.1.14, the fixes of the thirteenth, 2026-12-29)

A narrow round before 1.2.0 (`CLAUDE.md`, Conventions: "Round after round"): only what 1.1.14 changed. Scope:
`git diff audit-13 audit-14` at dc38f7e (1.1.14) - the fixes of the thirteenth audit's four findings and of its notes -,
and the unchanged code those changes meet.

Asked of each fix: is it complete, or is there another path to the same harm; can something it does not expect get around
it; and does it break ordinary use. Read most closely:
- renames told with two places, and everything that reads them: `DocStore` and `AttachmentStore` (`onRename`, `takeMove`,
  `bringBack`, `pull`), `Folders` (`onLocal`, `folderMoves`, `findMovedFolders`, `askMoveIn`), `Moves.matchMoves`;
- `KeptNames` with `handOver`, and `DocStore.forkInto`;
- the Time Machine (`TimeMachineSession.placed`, `put`), `PastFiles`, and what is done from it (`TimeMachineControl`,
  `main.ts`);
- `Rollback.copy`, `Rollback.moveAll`;
- `FolderFiles.publishNow`, `SharedFiles.publish`.

Done in a worktree of its own (branch `audit-14-work`, made from dc38f7e). Nothing under `src/` was changed; 1.1.13's
sources were put in its place for single runs, to tell what is new from what was there, and taken out again. Every
reproduction is a script of its own:

```
packages/plugin/scripts/audit14/*.mts   real devices (harness.mts) against in-process servers
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit14/<name>.mts`, or all of them
with `node scripts/test-audit.mjs 14`. As in the audits before, each prints `FAIL` where the harm is done, and
`EXPECTED SAFE` names what a fixed build must do. A name a device cannot give is refused by the vault's stand-in, as in
the audits before.

Status:
- **reproduced**: run, and the harm seen;
- **reasoned**: traced in the code, not run;
- **suspected**: depends on behaviour outside the code (Android, Obsidian, a file system).

Attackers as in `docs/AUDIT11.md`; none was needed for anything here. Each finding names its class: **ordinary use**,
**one attacker alone**, or **several parties or timing**.

## What became of it (1.1.15, branch `fix/audit-14`, 2026-12-29)

All six are fixed, and one of the notes. M1 to M3 are ordinary use, so the fixes are audited again (`CLAUDE.md`,
Conventions). The audited commit is tagged `audit-14` (dc38f7e). **The fifteenth audit found M1's and M2's fixes wrong in part**, and 1.1.16 replaced them
(`docs/AUDIT15.md`): where a shared folder lies is remembered, never told by its notes. The scripts failed on it as the audit ran them, end without a
`FAIL` now, `kept-name-remembered.mts` with `WAIT=31` too, and are `npm run test:audit14`, in CI with the first half of the audits.

- **M1:** a shared folder has a place on this device (`Folders.placeHere`), told by what lies in it: from each of its notes
  and files as many steps up here as in the index. A folder renamed, moved or deleted, and one left, are measured against that.
  It counts only where most of what lay there when the folder got its name is the folder's, so that one of its notes kept in
  `Inbox` does not take `Inbox` along; what was made there since says nothing. A member's own place for the folder moves alike.
  - **Found while fixing it, and worse:** in 1.1.13 and 1.1.14, *deleting one note* on a device where the folder has a kept
    name counted as the whole folder deleted - the record's place is no folder there - and ended every share in it. The same
    place answers it.
  - Checked in `test:folders` ("kept folder"): one note deleted, more made there than it holds, renamed, a member's place, `Inbox`.
- **M2:** the plan names the shared folders that move back whole (`RollbackPlan.folders`) - to where the index had them then,
  or where most of their notes go if shared only since -, and their records go first (`Folders.rolledBack`). What was not in the
  folder then leaves it as before, and the window says so before anything runs (`leaving`), as `docs/PHASE7.md` had promised. Two
  shared folders never go to one place, nor one into another: the one that would stays, and what leaves it is named. A name this
  device cannot give moves neither the folder nor its notes. Checked in `test:rollback` ("folder").
- **M3:** a kept name holds only as long as this device last had the file at that place, by its state - the report's second
  way -, and every rename and delete drops it besides.
- **L1:** all three go through one step that marks the file and goes on. What did not follow is said in a notice, once a file:
  at *Now* there is no overview to mark it in.
- **L2:** the record of a note restored keeps its id. Scopes are turned from the index's names into this device's and back
  (`scopeHere`, `scopeInIndex`), for the marks, *Undo…*, the ticks of a folder, and the locks another device reads. A rollback of
  a folder takes in what lies in it here, whatever the index calls it.
- **L3:** said, not shared: a notice, once a folder, names the folder and what to do. Where the folder lies here is told by its
  notes, not known, and a note that is nobody else's business would go out on a guess. Given a name every device can give, it is
  the shared folder again, and what was made in it is asked about as any note moved in. The script's last check says that now.
- **The notes:** `FolderFiles.publishNow` asks whether the base is still the one it began with. The other two are left: a copy
  aside too many, and a file named `rollback.json` at the top of the vault.

**Known, and left:** a note made on another device under a name this one cannot give does not arrive here until it is renamed;
the log says so.

## Summary

No high finding, three medium and three low, all reproduced. None needs an attacker. The four fixes do what the thirteenth
audit asked of them, and its scripts pass. **One of them brought the thirteenth's M1 back from the other side.**

**M1 is a regression of 1.1.14.** A folder moving is now told from where its notes lay on this device. When the shared
folder *itself* has a name this device cannot give, that is not where its record says it is, and renaming it there - what
the notice proposes - is no longer recognised. 1.1.13 recognised it.

**M2 is older (0.9.12) and has nothing to do with odd names:** rolling back the rename of a shared folder ends the share of
every note in it. It was found by the comparison round of a script for the kept names.

**M3 came with 1.1.13:** the name a note kept here is remembered after the note was renamed or deleted here. Given its odd
name once more, the note is looked for at its first place, which may be another note's by then, and the two are mixed: in
one order the text of the one replaces the other's on every device. It takes a rare order of ordinary steps.

**L1 to L3** are the rest of the thirteenth's L2 (the Time Machine) and a gap beside M1. Every file came back from the Time
Machine in all of them, by the hash it had before (invariant 30).

By the rule (`CLAUDE.md`, "What starts another round") **another round is called for**: M1 and M2 stop the sync between the
people in a folder in ordinary use, and M3 replaces a note's text, with nobody attacking.

| # | Severity | Class | Where | 1.1.13 too? | What | Status |
|---|---|---|---|---|---|---|
| M1 | medium | ordinary use | plugin, `Folders.folderMoves`, `findMovedFolders` (1.1.14) | no | A shared folder that lies here under a kept name, renamed or moved here, is not told as moving: its record stays behind, and the shares of its notes end | reproduced |
| M2 | medium | ordinary use | plugin, `Folders.findMovedFolders` with `Rollback.moveAll` (0.9.12) | yes | A rollback to before a shared folder was renamed ends the share of every note in it, and the plan does not say so | reproduced |
| M3 | medium | ordinary use, partly timing | plugin, `KeptNames`, `DocStore.onRename`/`onDelete`, `AttachmentStore` likewise (1.1.13) | yes | A name kept here outlives the rename or delete that ended it: later the note is taken for another note's file | reproduced |
| L1 | low | ordinary use | plugin, `TimeMachineSession.show`, `writeStructure` | partly | A file held by another program still ends the moment when it is to be taken away; and back at *Now*, the files behind it keep showing the past (new) | reproduced |
| L2 | low | ordinary use | plugin, `restoreNoteFromPast`, `openBefore`, `marksFor`, `applyAt` | partly | For a note or folder under a kept name, *Undo…* does not open (new), the marks are missing, and *Restore this version* of the folder restores nothing | reproduced |
| L3 | low | ordinary use | plugin, `Folders.placeOf` | yes | A note made here in a shared folder that lies here under a kept name is not shared, and nothing says so | reproduced |

---

## Medium

### M1 - a shared folder under a kept name is not told as moving when it is renamed here

- **Class:** ordinary use. An owner with a Mac and a Windows computer names a shared folder `Team?` on the Mac, reads on the
  Windows computer that "renaming one here renames it on every device", and does that.
- **1.1.13:** did not have it.
- **Breaks:** invariant 29, for the case the fix of the thirteenth's M1 did not look at: not a note, the folder.
- **Where:** `packages/plugin/src/share/Folders.ts:902-915` (`folderMoves` passes `lay` as the place a note came from) and
  `:1008` (`findMovedFolders` measures it against `folder.path`, the record's).
- **How:** the record is the index's, `Team?`; the notes lay here in `Team/`. `inside('Team/Hub.md', 'Team?')` is false for
  every one of them, so each counts as gone elsewhere and the folder as not moved. Obsidian's own event for the folder does
  not help: `followFolderRename` (`:877`) compares record paths with `Team`, the place here, and finds no record. Before,
  the index's place was compared with the index's record, and it fitted.
- **Impact:** what the thirteenth's M1 described:
  - the record stays at `Team?` on every device, while everything in it lies in `Crew`;
  - a note the owner adds in `Crew` never reaches the others; one they add lands in a new `Team?` on the Mac, and nowhere on
    the Windows computer;
  - at the owner's next rename of a note in it, on the Mac here, that note's share ends.
  - No text is lost. Nothing puts the shares back but sharing again.
- **Reproduction:** `packages/plugin/scripts/audit14/folder-under-a-kept-name.mts`. The same steps with a name every device
  can give come first and pass. With `Team?`, once with Obsidian's event for the folder and once without: `FAIL` four times
  each. On 1.1.13's sources all three rounds pass.
- **Fix direction:** neither place alone is right. A note was in the folder when `from` lies in the record's path, *or*
  `lay` lies where the folder is here; whichever fits says how the rest of the path has to go on. `followFolderRename`
  needs the same second look, or a folder's place here has to be something `Folders` can ask for, as `pathOf` is for a note
  (which would close L3 too). By reading, a member's own mount renamed so (`Shared/Team?`) is in the same place, and there
  `findMovedFolders` leaves out folders with an owner. A check in `test:folders`: the folder under a kept name, renamed
  here, with and without `folderEvent`.

### M2 - rolling back a shared folder's rename ends the share of every note in it

- **Class:** ordinary use. An owner renames a shared folder, and later goes back to a moment before that: *Restore this
  version* of the vault in the Time Machine.
- **1.1.13:** the same, and since 0.9.12 by the code (2438fc7). No kept name is needed.
- **Breaks:** `docs/PHASE7.md`, "Rolling back": "one's own folder goes back for everyone", and a rollback that ends a share
  "says so before it runs". `Rollback.ts` and `ApplyModal.ts` know nothing of a share ending.
- **Where:** `packages/plugin/src/share/Folders.ts:1029`: `leftEmpty`.
- **How:** the rollback moves every note and file by itself (`Rollback.moveAll`, `Rollback.ts:905`). `findMovedFolders` sees
  all of them turn up together in `Team`, and then that `Group` is still there and empty: "a folder that stayed while its
  notes went". Dragged out by a person, that is what it means. Moved by a rollback, the old folder is always left empty.
  From the log: `Group: its notes went to Team, but its old place is left empty; not the folder moving`, then `left its
  shared folder` for each.
- **Impact:** for everyone in the folder, the share of each note and file in it ends; each keeps a copy that no longer syncs.
  The shared folder itself stays, at the name rolled back, empty: what someone adds goes there. The owner is told by a
  notice per note, afterwards. No text is lost.
- **With a kept name** (`Team?`, rolled back on the Windows computer) the end is nearly the same by another way: the notes
  never left `Team/` there, so they are told with `lay` equal to `to`, and `folderMoves` leaves all of them out. The record
  stays at `Team?`, and the shares end at the next rename. In 1.1.13 the rollback moved nothing there (the thirteenth's
  L2); now it does, and reaches this.
- **Reproduction:** `packages/plugin/scripts/audit14/rollback-of-a-kept-folder.mts`. On dc38f7e: `FAIL` four times with the
  ordinary name, four times with `Team?`. On 1.1.13 the same four with the ordinary name.
- **Fix direction:** a rollback knows what it does, a pass that weighs events can only guess. It could tell `Folders` before
  it moves (as `RollbackDeps.trashing` tells what it is about to trash) that these moves are the folder's, or move the
  record itself: the index's history has the folder's place then. If a share is to end after all, the plan has to say so.
  A check in `test:rollback` or `test:folders`: rename, roll back, and a note added on either side afterwards.

### M3 - a name kept here is remembered after the note was renamed or deleted here

- **Class:** ordinary use. The first two of the three orders below need their last step to come in time; the third does not.
- **1.1.13:** the same; it came with `KeptNames`.
- **Breaks:** "ask `DocStore.pathOf` where a note lies *here*" (invariant 13), whose answer is wrong here; and in the second
  order a note's text is replaced without a copy (`adopt-local` takes it for an edit made here).
- **Where:** `packages/plugin/src/sync/renames.ts:127`: `placeOf` answers with the kept place whenever the index has the
  note at the name that failed. `DocStore.onRename` (`DocStore.ts:1553`) and `onDelete` (`:1593`) change the index and
  leave the entry; so do `AttachmentStore.onRename` (`:1065`) and `onDelete` (`:1106`). Only a rename from another device
  that went through drops it (`:1853`).
- **How:** `Untitled.md` is named `What now?.md` on the Mac, and stays `Untitled.md` on the Windows computer.
  1. Renamed there to `What now.md`, and on the Mac back to `What now?.md`: the note counts as lying at `Untitled.md`, where
     nothing is. **What is written on either side no longer reaches the other**, and nothing says so. Forty seconds later,
     past the device's next try, it had not mended itself.
  2. The same, with a new `Untitled.md` made on the Windows computer in between - the name every new note has: `makeWay`
     moves the *new* note's file aside for the old one. What is written into it then goes into the old note: **its text is
     replaced by the new note's on every device.** The new note is pulled again beside it. The history has the old text, and
     so has the file on the Windows computer; no backup is made.
  3. Deleted, a new `Untitled.md` made there, and the first one restored from the trash on the Mac: it has no file of its
     own on the Windows computer and counts as the new one. The next word written into that goes to the restored note, where
     both texts are put together; the new note no longer gets anything written there.
- **How likely:** the odd name has to be given twice, letter by letter. 1 and 2 also need the second time to come before the
  device would have tried the first name again. It tries as long as the name is kept, 30 seconds after the first failure,
  then twice as long each time, up to an hour (`KeptNames.failed`): the longer the note had lain there under its old name,
  the longer the time, up to an hour. Given the name later than that, both come out right, which was run too (`WAIT=31`).
  3 has no such limit within a run of Obsidian; kept names live in memory, and a start begins without any.
- **Impact:** the mixing is silent. Where one of the two notes is shared, the other's text goes to the people in it.
- **Reproduction:** `packages/plugin/scripts/audit14/kept-name-remembered.mts` (`1` to `4` runs one; 4 is the second for a
  picture). On dc38f7e: `FAIL` seven times; with `WAIT=31` only the third order fails, twice. On 1.1.13 the same seven.
- **Fix direction:** `onRename` and `onDelete` drop the kept name once they changed the index, and so does a delete from
  elsewhere that was carried out. Or `placeOf` holds only as long as the state has the note at that place
  (`state.get(id)?.path === kept.at`), which closes every path at once: the state is right in 1 and 2, and empty in 3. Then
  `pull` and `takeMove` need care, which name the kept place before the file is there.

## Low

### L1 - a file another program holds still stops the Time Machine in two places

- **Class:** ordinary use, on Windows: a document open in a program that lets others read it, not write it.
- **1.1.13:** the first the same, the second new in 1.1.14.
- **Where and how:** `put` (`packages/plugin/src/history/TimeMachine.ts:643`) marks a file that cannot be written and goes
  on. Three writes do not go through it:
  1. **A file of now the moment does not have** is taken away by `files.show(path, null)` (`:787`). Refused, that ends the
     whole moment: the notes show the present under the past's time, as the thirteenth's L2 had it. `showOriginal` at `:779`
     is alike.
  2. **Back at *Now*** (`:743`) the first file that cannot be put back ends the loop. Everything behind it keeps the past,
     under "Now", and `showsPast` says of none of it that it does, so an editor there may be written in. Before, the past
     never got beyond such a file; since `put` goes on, it lies in the others too.
- **Impact:** the wrong state on screen until *Abort*, which goes by the journal and put every file back in every run. What
  is typed meanwhile into a file that shows the past is kept aside by `PastFiles.restore` (reasoned).
- **Reproduction:** `packages/plugin/scripts/audit14/past-file-held.mts`: `FAIL` twice on dc38f7e, one for each. On 1.1.13
  also twice, both of them on the way into the past.
- **Fix direction:** both through `put`, or a like it for "nothing" and for the original; at *Now*, go on past a file that
  fails, and say which did.

### L2 - what is done from the Time Machine of a kept name goes by the index's path

- **Class:** ordinary use, on the device that kept the name.
- **Where and how:** since 1.1.14 the session goes by the places here. What meets it does not:
  1. ***Undo…* of a note restored** (new in 1.1.14): `main.ts:2562` records `store.entry(docId).path`, `What now?.md`.
     `openBefore` (`TimeMachineControl.ts:409`) opens the Time Machine there: "What now?.md is not synced."
  2. **The marks**: `rollbackMarks` (`TimeMachine.ts:85`), `marksFor` and `waitingToCompare` (`TimeMachineControl.ts:334`,
     `:340`) compare the index's path with the scope's, the place here. The moment before the restore is not on the strip,
     nor are the note's other marks, nor is its open comparison mentioned. As in 1.1.13.
  3. ***Restore this version* of a folder** that lies here as `Team`: `applyAt` hands `Team` to the rollback, which looks for
     notes the index has below it (`Rollback.plan`, `Rollback.ts:295`), and finds none. The Time Machine shows both notes as
     they were, and the rollback has nothing to do. In 1.1.13 it showed nothing there.
- **Impact:** nothing is lost. The note's Time Machine opened by hand still shows the moment, and another device can do all
  three.
- **Reproduction:** `packages/plugin/scripts/audit14/time-machine-of-a-kept-name.mts`: `FAIL` three times on dc38f7e. The
  record is made in the script as `main.ts` makes it, which no test runs.
- **Fix direction:** the record keeps the note's id beside its path, and scopes are compared by it; a folder's scope is
  turned back into the index's path before it goes to the rollback.

### L3 - a note made in a shared folder that lies here under a kept name is not shared

- **Class:** ordinary use.
- **1.1.13:** the same.
- **Where:** `Folders.placeOf`, which goes by the record's path: `Team/New.md` is not in `Team?`.
- **Impact:** on the Windows computer the note is in the folder like every other. The rest of the account has it in a folder
  `Team` of its own beside `Team?`; nobody else in the folder gets it. Nothing says so. Nothing is lost.
- **Reproduction:** `packages/plugin/scripts/audit14/kept-name-and-a-shared-folder.mts`, its last check.
- **Fix direction:** M1's: a folder's place here, asked for wherever `folder.path` is compared with a file's path on this
  device.

---

## Notes

Looked at, and not findings.

**"Move it back" for a note under a kept name** needs two answers. Dragged into a shared folder, it is to go back to where the
index had it (`Folders.ts:808`, `:1485`: `from`, not `lay`), which this device cannot give. The first click does nothing
and says nothing; the window comes again, and the second puts the note at the top of the vault. Seen in
`kept-name-and-a-shared-folder.mts`, on 1.1.13 as well. Nothing was shared meanwhile. `lay` is the answer here.

**`FolderFiles.publishNow` where the folder has the file deleted** (`FolderFiles.ts:129`) now asks for nothing but the hash.
Should another device of the account bring the same file back at that moment, its base here and its entry in the folder
still on its way, this one goes out and names that version among those it holds, without having seen it (the twelfth's M1).
Reasoned only. Both changed the same file, so the vault's own index meets the two as a conflict and keeps both.
`SharedFiles.publish` also asks whether the base is still the one it began with (`:473`); the same question would do here.

**A write that failed after the journal had it** (`PastFiles.write`): *Abort* finds a hash it did not expect and may keep a
copy aside as "written over meanwhile". One copy too many, never one too few.

**A vault with a file `rollback.json` at its top**: the rollback's copy has its own summary there under that name. Older than
the diff; the copy lacks that one file.

## What became of each fix examined

| # | Holds? |
|---|---|
| M1 (a shared folder with a note under a kept name) | holds for what it was made for: notes and files under kept names inside the folder. Not for the folder itself, which it broke (M1), nor for one rolled back (M2) |
| L1, 1 (a picture in a folder that moves) | holds - `onItsWay` never answers with a deleted entry |
| L1, 2 (a share that ends) | holds - the file is taken from where it lies, the kept name goes on, a name that fails is kept |
| L1, 3 (moves nobody saw) | holds - both names are asked for, and *Keep the server's place* and *Bring it back* end under the name it had here only where nothing lies |
| L2 (the Time Machine) | holds for a note whose name cannot be given, there and back. Not for every write another program refuses (L1), nor for what is done from it (L2) |
| L2 (the rollback) | holds - the copy, the summary's names, and an item's own file not in its way. It now goes through where it stopped before, and meets M2 |
| L3 (a file held back) | holds - and every refusal is in the log; see the note on `publishNow` |
| The notes: a refused publish in a shared note, one notice for many names | hold - no pass repeats itself, and a stop clears the notice waiting |

Invariant 30 was tried hardest: a file held by another program on the way in and on the way to *Now*, closed before *Abort*; a
note under a kept name; a file that reads as empty. *Abort* put every file back in each. Still held at *Abort*, the file is
named as not put back and the sync stays off, by reading. One run seemed to say otherwise: that
was the harness's own fault for Android, which had emptied a file the script made around the gate; the Time Machine had
left it alone, as it should. The scripts here turn that fault off.

## Regression check

Nothing under `src/` was changed. Run on dc38f7e, one at a time, each ending without a failure: `test:audit13`,
`test:timemachine`, `test:rollback` and `test:moves`. Not run: `test:folders`, `test:vault` and the rest, which CI runs on this
commit. That they pass says nothing against the findings: no suite renames a shared folder that lies under a kept name, or
rolls back the rename of a shared one.

## Not reached

- Obsidian itself: whether it reports a folder's rename with the folder or without it. M1 was run both ways.
- Windows and Android: names and writes were refused by the vault's stand-in. Which programs hold a file so that it can be
  read and not written (L1) is not known here.
- `main.ts` and the windows: `restoreNoteFromPast`, `applyAt`, `openBefore` were read, and what they pass on was run (L2).
