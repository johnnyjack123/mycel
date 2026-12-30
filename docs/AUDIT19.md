# Nineteenth audit (1.1.20, the fixes of the eighteenth, 2026-12-30)

A narrow round before 1.2.0 (`CLAUDE.md`, Conventions: "Round after round"): only what 1.1.19 and 1.1.20 changed. Scope:
`git diff audit-18 audit-19` at 0a990a0 (1.1.20) - a delete no longer undone by a device taking the note over (1.1.19), and the
fixes of all nine findings of the eighteenth audit with what was found while fixing them -, and the unchanged code those changes
meet.

Asked above all: what an ordinary user can run into first - text lost, text sent to the wrong people, a note that silently never
syncs.
- A delete made elsewhere, and what comes to lie in its place (`applyRemoteDelete`, `isAnothers`, `movedOn`, `keepRevived`,
  `leavingPaths`; the same for files, and in shared folders);
- a frame put off that holds the place in the log (`VaultSocket`, `unanswered`);
- a note the server answers late, a file written after its rename, a link asked about late;
- a shared folder whose place another one has (`Moves.findDisplaced`), and every answer to it;
- names a case apart; since when a file has its content; the window's edges; whose time a followed change carries;
- what the changes to the harness and to older scripts could hide.

Read most closely: `DocStore` (`settle`, `syncFile`, `reconcileFile`, `writeToFile`, `catchUp`, `onRename`, `onDelete`,
`applyRemoteDelete`, `followRename`, `forkInto`), `AttachmentStore` (the same), `Moves` whole, `Folders` (`onLocal`, `created`,
`weigh`, `reconcile`, `taken`, `checkStrays`, `goesAlong`, `movedTo`), `FolderFiles.reconcile`, `folderCase.ts`, `VaultSocket`
(`stall`, `passedOver`, `applyFrame`, `applySnapshot`), `KeyRing.fetchKeys`.

Done in a worktree of its own (branch `audit-19-work`, made from 0a990a0). Nothing under `src/` was changed. 1.1.18's and 1.1.1's
sources were laid out beside it for single rounds, to tell what is new from what was there, and removed again. Every reproduction is
a script of its own, `scene.ts` what they share:

```
packages/plugin/scripts/audit19/*.mts   real devices (harness.mts) against an in-process server
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit19/<name>.mts [round]`, or all of them
with `node scripts/test-audit.mjs 19`. As in the audits before, each prints `FAIL` where the harm is done, and `EXPECTED SAFE`
names what a fixed build must do. Rounds named "for comparison" pass. `fuzz.mts` and `fuzz-folder.mts` (since the fixes
`packages/plugin/scripts/fuzz/vault.mts` and `folder.mts`, so CI does not run them) are no finding's
reproduction: devices doing whatever comes, by a seed, with every note's text marked, so that none can turn up in another unseen.

Status:
- **reproduced**: run, and the harm seen;
- **reasoned**: traced in the code, not run;
- **suspected**: a doubt neither run nor traced to its end.

Attackers as in `docs/AUDIT11.md`; none was needed for anything here. Each finding names its class: **ordinary use**, **one
attacker alone**, or **several parties or timing**.

## What became of it (1.1.21, branch `fix/audit-19`, 2026-12-30)

All ten are fixed. The five medium ones are ordinary use, so the fixes are audited again (`CLAUDE.md`, Conventions). The audited
commit is tagged `audit-19` (0a990a0). The scripts failed on it as the audit ran them, pass now, and are `npm run test:audit19`, in
CI.

- **M1:** what is held is the place, not only the file (`Moves.made`, `renamedHere`). Whatever comes to lie where the index has a
  note asked about - made, moved or renamed there - is held as what lay there was, before the stores see it, and a notice with
  *Decide…* says so. Another note of the vault put there keeps its own id and gets the place once the question is answered
  (`Moves.carryOn`). Only the note's own file, put back by hand with what it last said or something alike, is taken for it again.
- **M2:** `findDisplaced` goes by the file itself: one that is, to the letter, what another note last said that is gone from its own
  place is that one's, wherever the rest of the folder is. The same now for a note or file shared on its own. What was held is
  remembered over a restart (`FileState.displaced`): written in meanwhile, the private file was not known again.
- **M3:** a file keeps its state until it is gone. One that cannot be deleted stays the deleted note's (`stuck`): nothing is read
  from it or written into it, the note that has its name waits - its cloud says so -, the delete is tried again (`StuckDeletes`: after
  half a minute, then ever less often, and at every start), and a notice names it after the third time. Deleted, renamed or
  changed by hand meanwhile, it is what the person made of it: gone, a note of its own, or beside the new one.
- **M4:** an editor is not bound while the file is another note's (`settle`), and is tried again once the pass is through.
- **M5:** a note whose text could not be written is remembered (`unwritten`) and written once its rename is carried out, held open
  or not. Until then its cloud does not say synced.
- **L1:** a delete waits for one under way at its place, as renames do, and looks again (`leavingAt`).
- **L2:** what is new at a place that is being given up is told the folder after the delete or rename that gives it up
  (`Folders.tellCreated`).
- **L3:** what waits to be weighed is kept in `to-weigh.json`, also what is told only while the sync stops, and weighed at the next
  start (`Folders.takeUp`; rounds 7 and 8 were added). The tombstone says that it is still to be weighed (`deciding`), and the
  account's other devices then leave it to its device for a day, not half a minute.
- **L4:** `writeToFile` asks whose the file is, too.
- **L5:** `join` looks before and after whether its note is still in the folder and takes it out again if not. The owner's device
  takes out of a folder what the server has in it and the vault has not (`letGoOfStrays`), so one already in that state heals.

**Found while fixing, as old as shared folders, and fixed with them:** a name passed on in a shared folder - `B` renamed to `C` and `A`
to `B` at once, two notes swapping names, a new note at the old name of one just renamed - left everyone else with other names for
good (`B 2.md`): the names were followed one by one, each finding its place still taken. They are followed together now, as a
vault's own renames are (`renameNames` in `sync/renames.ts`, for notes and files; invariant 27). `names-passed-on.mts`, four of its
checks fail on the audited commit.

**Found when a slower computer ran the scripts, after the audited commit of the twentieth round was tagged:** `same-name-again.mts`
failed once in CI. What followed from it, each shown failing on 1.1.20 and fixed in 1.1.21 as well (ten of the eleven rounds of
`name-given-up.mts` fail there, and eleven of the first twelve of `given-again.mts`; its last three came with the fix):
- **L2 by other ways** (`name-given-up.mts`): the scan of every minute came across the new file before its event was taken in, and it
  was then "found", asked about and in the folder before the delete was told; something moved there from outside and shared at once;
  what lay there renamed first, then deleted. What is shared at such a place waits until the folder was told (`Folders.untilTold`),
  and a file whose event was told is never taken for found.
- **A share that begins again in a folder** (`given-again.mts`, as old as shared folders): someone taken out of a shared folder and
  given it again got an empty one, for good; a note its owner took out and put back, or moved into another folder the same person is
  in, never reached them again. The share's end had left a mark that this vault's note carries on as another (`forkedTo`), and no
  folder ever passed it. Now the server is asked whether the account may read the note again (`Folders.givenAgain`), and it comes in
  beside the copy kept, as a note shared on its own always did. The copies are remembered as such (`carriedOn`), so nobody is asked
  about them.
- **What was changed in a kept copy of a file went to everyone** once the person was given the folder, or the note, again: the file
  had stayed linked to the share that was over. And a folder its owner no longer shared, then shared anew, went out without its
  files. The links go with the share now, at a start those an earlier version left behind too (`Folders.letFilesGo`,
  `SharedFiles.letGo`).

**The scripts:** two were written with the fixes, `names-passed-on.mts` and `next-to-the-findings.mts` (what lies next to M1, M2 and
M3; eight of its ten rounds fail on the audited commit). `fuzz/folder.mts` compares names too now: 37 seeds with 50 steps pass but
for what is named below, and 25 seeds with 60 steps of `fuzz/vault.mts`. `test:folders` said the opposite of L3 and was turned round.

**The notes below:** the two comments stand where they belong, and what an event's handling throws is caught and logged
(`SyncSession.hear`). Left as they are:
- **A frame whose keys the server refuses is asked for without end.** Given up, its content would be missing here for good if the
  refusal was a passing one (a share just being made); a request every six seconds, while the room is open, costs nothing.
- **Folders a case apart where a note is new:** suspected only, and nothing but a device can show it.
- **A clock that is behind:** as any order made from clocks. Nothing is lost by it, a delete comes back.
- **Two notes at one path folded into one:** by design.
- **A note deleted by one and written in by another at once, whose name a third note took meanwhile** (seen in 3 of the 37 seeds). It
  comes back, as an edit wins over a delete, and the folder has two at one name. Every vault keeps the one it had there and
  calls the other `X 2.md`, so the names differ between them; both notes are with everyone, whole, and sync. To settle it, one device
  would have to rename a note for everyone in the folder that nobody renamed: more to go wrong than there is to gain.
- **The run not explained** did not come again; it looks like M5.

**What is left of L3:** a device that deletes in a shared folder, is closed within two seconds and never runs again: the note is
back for everyone after a day. A folder's share its owner ended by deleting it, refused by the server at that moment, is not tried
again (as before).

## Summary

No high finding, five medium and five low, all reproduced. None needs an attacker.

**None of them came with 1.1.19 or 1.1.20.** M1, M2, M3, M5, L1, L2, L3 and L5 were run on 1.1.1, the version released, and fail
there too; M4 and L4 are read in its code. Eight of the ten are what is left of faults the eighteenth round named or fixed: its fixes
hold where its scripts look, and stop short of the neighbouring case. L3 and L5 are faults of their own.

- **M1 and M2** are what is left of its M4, and weigh most: a private text goes to a shared folder's people with nothing answered.
  M1 behind the window that says these files are nobody's until then, M2 without that window.
- **M3 and M4** are what is left of "a note deleted, and another one put in its place". The question whose file it is
  (`isAnothers`) is asked where a file is synced and where a delete is carried out - not where an editor is opened (M4) nor where a
  file is written (L4) -, and the answer is lost when the file cannot be deleted (M3).
- **M5** is what is left of "renamed and written in at once": the text is written after the rename only for a note that is held open,
  and only twenty are.
- **L1** is what is left of `leavingPaths`: a rename waits for the delete under way, a second delete does not. **L2** is what is left
  of "X 2.md".

By the rule (`CLAUDE.md`, "What starts another round") **another round is called for**: M1 and M2 send text to the wrong people, M3
and M4 lose the text of a note everywhere (it is in the history and the safety copies), with nobody attacking. To weigh against that,
as before: all ten are as old as the release, so 1.2.0 makes nobody worse off by them, and nothing in the diff itself was found
broken. M3 is the one people will meet most easily: a PDF open in a reader on Windows is enough.

| # | Severity | Class | Where | 1.1.18 / 1.1.1 too? | What | Status |
|---|---|---|---|---|---|---|
| M1 | medium | ordinary use, seldom | plugin, `Moves.renamed`, `dropped`; `VaultIndex.ensure`, `AttachmentStore.syncLocal` | yes / yes | While the window asks where a shared folder is, a private note or picture made anew at the taken place goes to the folder's people | reproduced |
| M2 | medium | ordinary use, seldom | plugin, `Moves.findDisplaced` | yes / yes | A shared folder thrown away while Obsidian was closed and a private one given its name: a note both have goes to the shared one's people | reproduced |
| M3 | medium | ordinary use | plugin, `DocStore.applyRemoteDelete`, `AttachmentStore.applyDelete` | yes / yes | A file that cannot be deleted here because a program has it open: the old one takes the new one's place everywhere, or comes back | reproduced |
| M4 | medium | ordinary use, by timing | plugin, `DocStore.settle` | yes / yes, both reasoned | A note opened just as another one takes its place: the deleted text overwrites the other one's on every device | reproduced |
| M5 | medium | ordinary use | plugin, `DocStore.catchUp`, `followRename` | yes / yes | Moved and changed at once elsewhere, a note not held open keeps its old text here, and the cloud says it is synced | reproduced |
| L1 | low | ordinary use, by timing | plugin, `DocStore.onDelete`, `AttachmentStore.onDelete` | yes / yes | A delete made while another at that name still waits is lost: the note comes back, or the next one made there becomes an edit of it | reproduced |
| L2 | low | ordinary use | plugin, `Folders.created`, `createdFile`, `scheduleDecide` | yes / yes | Deleted and made anew within two seconds in a shared folder: everyone else has it as `Plan 2.md` for good | reproduced |
| L3 | low | ordinary use | plugin, `Folders.pending` | yes / yes | Obsidian closed within two seconds: a delete in a shared folder is undone for everyone, a rename never reaches the others | reproduced |
| L4 | low | ordinary use, by timing | plugin, `DocStore.writeToFile` | yes / yes, both reasoned | A copy put in the original's place and written in: the device is left with the copy's old file besides | reproduced |
| L5 | low | ordinary use, by timing | plugin, `Folders.join`, `share` | yes / yes | A note thrown away while its folder is being shared: from then on the folder cannot be shared without history | reproduced |

---

## Medium

### M1 - behind the window that asks where a shared folder is, a private note made at the taken place goes to its people

**Class:** ordinary use, seldom. **Where:** `sync/Moves.ts:608` (`renamed`), `:652` (`dropped`); `sync/VaultIndex.ts:166` (`ensure`),
`AttachmentStore.syncLocal`. **1.1.18 / 1.1.1:** yes, both run. Invariants 29 and 32.

**How.** `Team` was renamed and `Drafts` given its name while Obsidian was closed. `findDisplaced` sees it, and the private
`Team/README.md` is held: nobody's until the person said where the folder is. What is held is the *file*, by its path. Renamed in
Obsidian, or deleted, it lets go of the path - rightly for that file. But the index still has the shared README at `Team/README.md`,
so the next file made there is that note's: `ensure` returns the id the path has, `attachmentAt` the file's. The private text is an
edit of the shared note, and goes out.

Three ways there, none far-fetched with a window left open ("Later"): the private README renamed and a new one begun; deleted and
begun anew; a picture replaced, which another program does as a delete and a create.

**Impact.** The people in the folder read private text or see a private picture; the shared one's content is replaced for everyone
(its history has it). `docs/MOVES.md` promises: until answered, "nothing shared by being made there".

**Reproduction:** `work-goes-on-behind-the-window.mts`, rounds 2, 3 and 6. Rounds 1, 4, 5 and 7 - the file written in, a new note or
picture beside it, a private note moved in - pass.

**Fix direction.** Hold the place, not only the file: as long as an id is `displaced`, whatever comes to lie where the index has it is
held like what lay there, and joins the question. `idAt`, `attachmentAt` and `ensure` never answer with a displaced id. Giving the new
file an id of its own at the same path will not do: two ids at one path are merged on every device (`mergeDuplicates`).

### M2 - a shared folder thrown away while Obsidian was closed, a private one given its name: a note both have goes out

**Class:** ordinary use, seldom. **Where:** `sync/Moves.ts:441` (`findDisplaced`, its condition `there.size * 2 <= had.length`).
**1.1.18 / 1.1.1:** yes, both run. Invariant 29.

**How.** The eighteenth audit's M4 with one step different: `Team` is not renamed but thrown away in the file manager, and `Drafts`
renamed to `Team`. The fix asks about a folder only when most of it lies somewhere else on the device. Here it lies nowhere. So the
folder counts as being at its place with two notes gone, `Team/README.md` - the private one - is read as an edit of the shared
README, and goes to its people at the start, before any window. The window then asks about the other notes, one by one.

**Impact.** As M1, without a question that could have prevented it. The shared README's text is replaced for everyone in the folder.

**Reproduction:** `orders-of-answers.mts`, round 6.

**Fix direction.** The evidence is there: the file at `Team/README.md` is, to the letter, the last known text of another note
(`Drafts/README.md`) that is gone from its own place - `liesAt` says `other`. That alone is enough to hold the file, wherever the
rest of the folder is, and to ask about the folder as a whole when nothing of it is as this device last had it.

### M3 - a file that cannot be deleted here replaces the one that has its name now

**Class:** ordinary use. **Where:** `sync/DocStore.ts:1958` (`forget` before `trashFile`, whose failure is only logged), the same in
`sync/AttachmentStore.ts:1305`. **1.1.18 / 1.1.1:** yes, both run. Invariants 13, 23, 24.

**How.** Another device deleted `Report.pdf` and renamed `Report v2.pdf` to `Report.pdf`. Here `Report.pdf` is open in a PDF reader,
and Windows refuses to move or delete a file a program has open. The device lets go of what it knew of the file first and trashes it
then. The trashing fails, and from then on nothing says whose file it is: it lies at the path the index has for the other one, so it
is that one's, changed here. With a note it takes a program holding it for a moment - a virus scanner, a cloud client.

What becomes of it, by round:

1. PDF, the new one renamed there: the old content replaces the new `Report.pdf` on every device; `Report v2.pdf` turns up again.
2. PDF, a new one saved there: the old one is back on every device as `Report (conflict ...).pdf`.
3. Note, the new one renamed there: after a restart the old text replaces the new plan on the other device too; an extra
   `Plan new.md` stays here.
4. The same without a restart, once someone writes in the new one: the two texts are merged.
5. Note, a new one made there: the old text is added to it on every device, with a review.
6. Nothing takes the name: the deleted note comes back on every device.

**Impact.** The current version of a file or note is replaced by one that was thrown away, everywhere, without a word. What was
replaced is in the file's versions, the note's history or the safety copies.

**Reproduction:** `delete-this-device-cannot-make.mts`, rounds 1 to 6, all failing. The harness's vault refuses the way Windows does
(`EBUSY`); that Obsidian's `trashFile` then throws is assumed, and for a device to show.

**Fix direction.** Let go of the state only once the file is gone. While it is not, the file stays the deleted note's
(`isAnothers` then holds back everything else), and the delete is tried again with the next pass, the next start, and before another
note needs the place. A rename that cannot be carried out has had its memory since 1.1.13 (`KeptNames`); a delete needs one as well.

### M4 - a note opened just as another one takes its place is bound to that one, with the deleted text

**Class:** ordinary use, by timing. **Where:** `sync/DocStore.ts:1340` (`settle`). **1.1.18 / 1.1.1:** reasoned for
both: `settle` never asked whose file it is, and there the deleted text was merged without an editor, too. (The script does not get
that far on 1.1.18: the rename is lost on the device that made it, the fault `leavingPaths` was made for.) Invariants 10 and 13.

**How.** Another device threw the old `Plan.md` away and renamed `Plan new.md` to `Plan.md`. The index says so at once; the delete and
the rename are carried out in a pass, half a second after the index last changed (`INDEX_APPLY_MS`) and after the pass before it,
which may wait five seconds for each note a slow server owes. Until then the file at `Plan.md` is the old plan. `syncFile` knows
(`isAnothers`) and does nothing. `settle` calls it and then asks only what the index has at the path: the new plan's id. The editor
binds to the new plan and shows the old plan's text, which counts as typed: the new plan now says what the old one said, on every
device. Opening Obsidian on a phone and tapping the note at once is this moment.

**Impact.** The current text is replaced everywhere by the one thrown away; it is in the history and a safety copy. The two devices'
files differed afterwards in the run.

**Reproduction:** `the-place-of-a-deleted-one.mts`, round 1 (opened in the half second) and round 2 (while the pass waits). Round 3,
the editor already showing the deleted note, passes.

**Fix direction.** `settle` answers null while the file is another note's, as it does for a note not settled yet; the binding tries
again once the pass is through (`readyListeners`).

### M5 - a note moved and changed at once elsewhere keeps its old text here, and the cloud says it is synced

**Class:** ordinary use. **Where:** `sync/DocStore.ts:831` (`catchUp`), `followRename` (its `if (this.handles.has(docId))`).
**1.1.18 / 1.1.1:** yes, both run.

**How.** Only twenty notes are held open; the others are watched and opened when the server says they changed. A device comes online
having renamed a folder of forty notes and written in each. The change of each note arrives before the pass has carried out the
rename: `catchUp` looks for the file at the new place, finds none, brings the *document* up to date and lets the note go again. The
pass then moves the file. The eighteenth round's fix writes the text after a rename - if the note is held open. It no longer is, so
the file keeps the old text. Nothing looks at it again: the note is level with the server's log, so it rests.

**Impact.** In the run 19 of 40 notes had their old text on the other device, with a cloud that says synced. A person who reads, or
another program that uses the files - a backup, a search, git -, gets the old text. Nothing is lost: opening the note, the next
change to it or a restart sets it right.

**Reproduction:** `changed-and-moved-at-once.mts`, round 2, and `the-place-of-a-deleted-one.mts`, round 4 (one note in a vault of
33, which prints what the cloud says). It needs the plugin's own delay before a pass, 500 ms: with the harness's 100 ms round 2
passed, so no suite could see it. Rounds 1, 3, 4 and 5 of the first pass: four notes, nobody offline, only changed, only moved.

**Fix direction.** `catchUp` remembers a note whose text it could not write, and `followRename` writes for those as for the ones held
open. Until then `noteState` should not say synced. And one round of a suite should run with `INDEX_APPLY_MS` as the plugin has it.

## Low

### L1 - a delete made while another at the same name still waits is lost

**Class:** ordinary use, by timing. **Where:** `sync/DocStore.ts:1763` and `sync/AttachmentStore.ts:1151` (`onDelete`).
**1.1.18 / 1.1.1:** yes, both run.

**How.** A delete made here waits for whatever is being done with the note: up to five seconds for one made or opened over a network
gone quiet - noticed after ten seconds, on a phone after 25 -, and for a file as long as its upload takes. `onRename` and `syncFile`
wait for it since 1.1.20 (`leavingPaths`). `onDelete` does not. A note begun and thrown away, another given its name and thrown away
too: the second delete still finds the first note at that path and deletes it once more. Then the waiting rename runs and puts the
second note at the path in the index, alive, with no file.

**Impact.** The note thrown away comes back on every device. A note made at that name meanwhile is taken for an edit of it: its text
goes into that note's document and history, for whoever that note is shared with, and is mixed with what another device wrote in it
(round 4). Low because it takes two deletes at one name within seconds.

**Reproduction:** `deleted-while-a-delete-waits.mts`, rounds 2 to 5; rounds 1 and 6 pass. Found by `fuzz.mts`, seed 123, which shows it
in about every second run.

**Fix direction.** `onDelete` waits for a delete under way at its path and then looks again, as `onRename` does, so the events of one
place are carried out in their order.

### L2 - deleted and made anew within two seconds in a shared folder, it is `Plan 2.md` for everyone else

**Class:** ordinary use. **Where:** `share/Folders.ts:1278` (`created`), `:1165` (`createdFile`), `:1265` (`scheduleDecide`).
**1.1.18 / 1.1.1:** yes, both run.

**How.** What is new in a shared folder is told the folder at once, a delete two seconds after the last event. Replacing a PDF, or a
program that saves by deleting and creating, makes both within that time: for two seconds the folder has two at one name. Everyone
else puts the new one beside the old, and when the old one goes, nothing gives the name back. 1.1.20's fix (`Folders.taken`,
deletes first) sees the delete only when it is in the folder's document already.

**Impact.** The name differs for good between the people in the folder, and links and embeds to `Report.pdf` lead nowhere for the
others. The content is right and goes on syncing. Five of the first 25 runs of `fuzz-folder.mts`, which compared names too, ended with
such a name.

**Reproduction:** `same-name-again.mts`, rounds 1, 2, 4 and 5; the same four seconds apart (3, 6) pass.

**Fix direction.** When something is made at a place whose delete is still pending, tell the folder that delete first.

### L3 - Obsidian closed within two seconds: a delete in a shared folder is undone, a rename never arrives

**Class:** ordinary use. **Where:** `share/Folders.ts:214` (`pending`, `pendingFiles`: in memory only). **1.1.18 / 1.1.1:** yes / yes,
1.1.1 run, 1.1.18 the same code.

**How.** The decision about a delete or a rename in a shared folder waits two seconds for its events to settle. Obsidian closed
before - a phone put away - forgets it. The vault index has the change, the folder's document does not. At the next pass a delete
counts as "never decided on" and the note is brought back; for a rename, the note just lies elsewhere in this vault.

**Impact.** The note deleted comes back for everyone in the folder, the person who deleted it included; a renamed one keeps its old
name for the others for good. Nothing is lost, nobody is told. `CLAUDE.md` names the first as the rule for a delete nobody decided
on (invariant 29); that two seconds are enough for it is what is reported here. A note its owner moves *out* is asked about at the
next start (`askOutside`; read, not run).

**Reproduction:** `closed-right-after.mts`, rounds 2, 3, 5 and 6; closed four seconds later (1, 4) passes.

**Fix direction.** Keep the pending changes in the plugin's folder until they are decided, and weigh them at the next start; or
decide when the sync stops.

### L4 - a copy put in the original's place leaves its old file behind

**Class:** ordinary use, by timing. **Where:** `sync/DocStore.ts:1161` (`writeToFile`). **1.1.18 / 1.1.1:** reasoned for both: the
function never asked whose file it is.

**How.** As M4, without an editor: the note that took the place is written in, and held open here. Its text is written into the file
at its path, which is still the deleted note's. Where both said the same - a copy put in the original's place - nothing stops it. The
rename then finds its place taken, and the copy's old file stays.

**Impact.** An extra `Plan copy.md` on that device, taken for a new note at the next start.

**Reproduction:** `the-place-of-a-deleted-one.mts`, round 6; round 5, for comparison, passes.

**Fix direction.** `writeToFile` asks `isAnothers`; `followRename` writes once the file is there.

### L5 - a note thrown away while its folder is being shared: it cannot be shared without history any more

**Class:** ordinary use, by timing. **Where:** `share/Folders.ts:2004` (`join`), `:2206` (`share`, which lists what goes in once).
**1.1.18 / 1.1.1:** yes / yes, 1.1.1 run.

**How.** Sharing a folder takes its notes in one after the other, several requests each: minutes for a large one. `join` does not look
again whether its note is still there. One thrown away meanwhile joins all the same: the server and the folder's document have it in
the folder, the vault index has it deleted. Sharing without history then needs a starting point of every
note the server has in the folder, no device makes one for that note, and the server refuses: "has no starting point in its current
epoch yet".

**Impact.** The sharing breaks off, and so does every later try, after a restart too. Nothing of the note reaches anyone. The same
state comes of a note moved into a shared folder, "Share" answered, and the note thrown away within that second; there everyone else
is left with an empty note of its name that its owner does not see (`fuzz-folder.mts`, seed 11, now and then). That such a folder
can be given to no further person without history, and gets no link, is reasoned (the server checks both alike); with history the
server does not ask for a starting point. A note *taken out* meanwhile makes the sharing fail once; the next try
works, and nothing of it goes out.

**Reproduction:** `taken-out-while-it-is-shared.mts`, round 4; rounds 1, 2, 3 and 5 - taken out before, meanwhile, on the other device, a
picture - pass.

**Fix direction.** `join` asks right before it begins, and once more when it is through, whether the note is still live and in the
folder, and takes it out again if not. And a note the server has in the folder that the index has deleted is taken out of it by the
owner's device, instead of a starting point being waited for: a folder in that state heals then.

## Notes

- **One run not explained.** `fuzz-folder.mts`, seed 10, ended once with a device missing one line another had written in a note, on a
  note it had just renamed back and forth and stopped after. In 15 more runs of that seed it did not come back, nor in 40 other seeds. It
  looks like M5, whose restart sets it right; it was not traced.
- **Two notes at one path are folded into one** (`mergeDuplicates`), as designed, and nothing is lost by it. `fuzz-folder.mts` came to it
  in one of 40 runs: a note deleted by one and changed by another is revived at its old name in the moment another one is renamed
  there. Both texts then stand in one note.
- **A frame whose keys the server refuses is asked for without end** (reasoned). `KeyRing.fetchKeys` counts every error as "no answer",
  a refusal (403, 404) too; the link's page leaves refusals out (`LinkRefusedError`). A frame under a key this account is refused for
  good is asked for about every six seconds, as long as the room is open, instead of being given up after a few tries.
- **Folders a case apart, where a note is new** (suspected). `FolderCase` runs before a rename, not before a note is made from the
  server. Renamed `Notes` to `notes` here while another device made `Notes/new.md`: on Windows or macOS that file lands in `notes/`, and
  how Obsidian then names it decides whether it is one note or two. The harness tells the two folders apart, so it cannot show it
  (`letters-case.mts`, round 3).
- **A clock that is behind.** A delete in a shared folder is weighed by the clock of the device it was made on: one an hour behind has
  its delete undone where the note was renamed within that hour. 1.1.19 did not change that; as old as shared folders.
- **A stop just after a note was replaced** (reasoned): what this device knew is written a second after it changed. Ended in between,
  the deleted note's file is no longer known as its own, and it can come back beside the new one. Nothing is lost.
- **A file gone while it is read** ends in a rejection nobody catches (`reconcileFile`, from the vault's events): a line in Obsidian's
  console, nothing else. Two scripts here silence it.
- **Two comments stand above the wrong function:** `VaultIndex.together` has `rename`'s, and one in `KeyRing` lies above `ownNoteTie`.
- **`fuzz.mts` in CI:** `scripts/test-audit.mjs` runs every script of the folder, these two with their first seed. What they do is by the
  seed, when it happens is not; if one run without a cause is one too many, they belong in another folder.

## What became of each fix examined

- **M1** (a frame put off holds the place): holds. A later frame, an acknowledgement, a snapshot past it, a reconnect, another log, a
  new epoch and giving up were traced; no way found for a room to stand still for good or for a change to be sent twice. Read, not run
  beyond its own script.
- **M2** (names a case apart): holds: folders in folders, renamed elsewhere to another word meanwhile, a member's folder, one inside a
  shared one while a writer writes, with Obsidian open (`letters-case.mts`, all six rounds pass).
- **M3** (`since`): holds by reading; an entry of an earlier version says nothing, and its version is kept.
- **M4** (a taken place asked about): incomplete, M1 and M2 here. Every order of answers tried holds: nothing private went out, no text
  was lost (`orders-of-answers.mts`, rounds 1 to 5). One answer is refused until the folder's is given, and says so.
- **M5** (`askedPlace`): holds; asked again after a restart, the folder found renamed in between, too.
- **M6** (`batchHad`): holds by reading.
- **L1** (`placedAt`, `goesAlong`): holds by reading.
- **L2** (the mark off again): holds by reading.
- **L3** (the window left open): holds: a folder or its notes renamed back by hand, by the owner and by a member, renamed again and
  restarted (`put-back-by-hand.mts`, all five rounds pass).
- **A note put in a deleted one's place:** incomplete, M3, M4 and L4 here.
- **`leavingPaths`:** incomplete, L1 here.
- **A new note at the name of one just deleted in a shared folder:** incomplete, L2 here.
- **`answeredInTime`:** holds.
- **A file written after its rename:** incomplete, M5 here.
- **`LinkClaims.askAbout`:** holds by reading; the count of work under way is taken back in every case.
- **1.1.19** (`Followed`, `changedAt`): holds by reading, for notes and files.
- **The harness and the scripts:** `fake-vault.ts` renames a folder given to `rename`, as Obsidian does. Round 3 of
  `while-the-window-is-open.mts` still asks what it asked, with a longer time. `build.yml` and `test-audit.mjs` run every suite and every
  audit they ran before, and a script that cannot start counts as failed. What the harness hides is a time, not a fault of these
  changes: its pass runs after 100 ms, the plugin's after 500 (M5).

## Regression check

On 0a990a0, unchanged: `node scripts/test-audit.mjs 18`, all 13 scripts refused, and `npm run test:moves`, all pass. No other suite was
run, and nothing was built: nothing under `src/` changed.

This audit's own scripts, all in one run, two at a time: the nine with a finding fail, in the rounds named above and no other;
`letters-case.mts`, `put-back-by-hand.mts` and the two randomized ones pass.

`fuzz.mts`: 38 seeds, 40 or 60 steps, two devices: one with faults, L1. `fuzz-folder.mts`, an owner's two devices and a writer, 50 steps:
25 seeds compared by names and text, nine with faults (L2 and L3 mostly, L5 one, and the one not explained above), then 40 seeds by
text alone, two with faults: L3, and the two notes at one path named above. Nothing private reached the writer in any of them.

## Not reached

- **A real device:** what Obsidian does when a file cannot be trashed (M3), and folders a case apart on Windows, macOS and phones.
- **Rollback and the Time Machine** together with a folder asked about, or with a file this device could not delete.
- **M1, M3, L1 and L2 of the eighteenth audit, 1.1.19 and the link's page** by scripts beyond the ones there are: read only.
- **A guest offline, a member revoked and *Replace all keys*** while a frame is put off: read only.
- **The suites that need a server of their own** (`test:socket`, `test:vault`, `test:folders`) and the backup's.
