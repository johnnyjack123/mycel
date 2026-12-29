# Fifteenth audit (1.1.15, the fixes of the fourteenth, 2026-12-29)

A narrow round before 1.2.0 (`CLAUDE.md`, Conventions: "Round after round"): only what 1.1.15 changed. Scope:
`git diff audit-14 audit-15` at 6d2c3c5 (1.1.15) - the fixes of the fourteenth audit's six findings and of one of its notes -,
and the unchanged code those changes meet.

Asked of each fix: is it complete, or is there another path to the same harm; can something it does not expect get around
it; and does it break ordinary use. Read most closely:
- where a shared folder lies on a device (`Folders.placeHere`) and everything that asks: renames, deletes, the explorer's
  marks, sharing, links, the notice `other-name`;
- a shared folder in a rollback (`Rollback.planFolders`, `applyLocked`, `Folders.rolledBack`, `ApplyModal`);
- `KeptNames.placeOf` with `lies`, and every place a kept name is dropped;
- the Time Machine (`step`, `stuck`, `scopeHere`, `scopeInIndex`, the marks, the ticks, the lock another device reads);
- `FolderFiles.publishNow`.

Done in a worktree of its own (branch `audit-15-work`, made from 6d2c3c5). Nothing under `src/` was changed; 1.1.14's
sources were put in its place for single runs, to tell what is new from what was there, and taken out again. Every
reproduction is a script of its own:

```
packages/plugin/scripts/audit15/*.mts   real devices (harness.mts) against in-process servers
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit15/<name>.mts`, or all of them
with `node scripts/test-audit.mjs 15`. As in the audits before, each prints `FAIL` where the harm is done, and
`EXPECTED SAFE` names what a fixed build must do. A name a device cannot give is refused by the vault's stand-in.

Status:
- **reproduced**: run, and the harm seen;
- **reasoned**: traced in the code, not run;
- **suspected**: depends on behaviour outside the code (Android, Obsidian, a file system).

Attackers as in `docs/AUDIT11.md`; none was needed for anything here. Each finding names its class: **ordinary use**,
**one attacker alone**, or **several parties or timing**.

## What became of it (1.1.16, branch `fix/audit-15`, 2026-12-29)

All six are fixed. M1 to M4 are ordinary use, so the fixes are audited again (`CLAUDE.md`, Conventions). The audited commit is
tagged `audit-15` (6d2c3c5). The scripts failed on it as the audit ran them, pass now, and are `npm run test:audit15`, in CI.

**Nothing says any more where a shared folder is by where its notes lie.** The report's thought was taken: the place is
remembered.

- **M1, M2:** each device keeps where every shared folder lies on it (`StateStore.folderPlace`, `folders.json`): its record's
  place while that is a folder here, noted at the start, when a record changes, when Obsidian says a folder was made, and once
  changes made here were weighed. Called something this device cannot call it, the folder is where it last lay
  (`Folders.placeHere`). A folder that never came here has no place here, whatever one note of it lies in; the vote is gone,
  and with it `since` in what the stores tell.
  - It is let go of once it is no folder any more and nothing made here waits to be weighed, so that a private folder made later
    under that name is not taken for it.
  - A folder counts as deleted only by what lay in it here (`goneFolders`), or by Obsidian's word for a folder that did lie
    here. The empty folder left under a kept name says nothing: what is in the shared one by then, this device could not create.
  - A device that kept a folder's old name before 1.1.16 does not know its place. Renamed there, the folder is not followed, and
    nothing of its share ends; given a name every device can give, it is found again.
- **M3:** a shared folder goes back only to where it was *shared* then, and only when nothing else will lie there that did not
  lie in it then. Otherwise it stays, and `leaving` names what moves out of it before anything runs. The report would still have
  let one shared only since go to a place of its own; it stays too: a rollback to before the share is one of its notes too.
- **M4:** `DocStore.makeFolder` says whether the folder is there. Where it is not, the shared folder keeps its name, its notes go
  back to their places within it, and the rollback says so.
- **L1:** a file that cannot be read stands in with nothing, and its content of then comes from the server like any other's.
- **L2:** a target in the folder itself is no move of the folder.
- **Found while fixing them:** the notes of a shared folder put into a private one, and the empty folder deleted within the same
  second or two, read as the folder moving there: M2's outcome once more, older than the diff (0.8). A folder that held
  something else before is no place a folder moved to (`Folders.othersIn`).
- **Found by the suites meanwhile** (`test:folders`, one run in several; from the twelfth audit's M1 fix, so since 1.1.13): a
  shared canvas that held all of someone else's version already is its own merge with it. Nothing new is recorded of it then, so
  `AttachmentIndex.unseen` went on saying it never saw that version, and it was held back for good, with every later change.
  The base names what the merge came out as now (`SharedBase.into`). `test:folders` and `test:vault` hold it fixed, for a
  folder and a note, both failing without it.
- **Checked** besides the scripts in `test:folders` ("kept folder": a restart, `Inbox` renamed, the empty folder deleted, the note
  deleted; notes put into a private folder) and `test:rollback` ("folder": back to before the share, onto a private folder, the
  private one going with the rollback). Of the fourteenth audit's report, M1's "told by what lies in it" and M2's "or where most of
  its notes go" no longer hold.

## Summary

No high finding, four medium and two low, all reproduced. None needs an attacker. The fourteenth's M3, L2 and L3 hold, and
its L1 but for one read. **Its M1 and M2 do not: three of the four medium findings here are regressions of their fixes.**

Both fixes let a shared folder's record go to a place told by where its *notes* are. That is a guess, and where it is wrong
the record lands on a private folder:

- **M3 weighs most.** Rolling back can turn the owner's private folder into the shared one. What the owner writes there from
  then on goes to the others, unasked. No odd name is needed. 1.1.14 ended the shares instead, which was wrong as well, but
  showed nobody anything.
- **M2** is the same outcome through a folder name one device cannot give.
- **M4:** rolled back to a name this device cannot give, the folder's record goes there and its notes stay. The guard
  written against that never triggers.
- **M1** is older. The fourteenth audit's report says it was closed on the way ("found while fixing it, and worse"): one
  note deleted ends the whole folder's share. It is closed only where `placeHere` finds the folder.

By the rule (`CLAUDE.md`, "What starts another round") **another round is called for**: M1 and M4 stop the sync between the
people in a folder, M2 and M3 hand them private notes, all in ordinary use with nobody attacking.

A thought for the fix, since it is the third round on this: a place *remembered* would answer M1 and M2 where a place *told
from the notes* cannot. A device knows where it had the folder before the record took the name it cannot give, as `KeptNames`
knows it for a note.

| # | Severity | Class | Where | 1.1.14 too? | What | Status |
|---|---|---|---|---|---|---|
| M1 | medium | ordinary use | plugin, `Folders.goneFolders` with `placeHere` | yes | On a device where the shared folder is not found, deleting one of its notes still counts as the whole folder deleted: the share ends for everyone | reproduced |
| M2 | medium | ordinary use | plugin, `Folders.placeHere`, `namedAt` (1.1.15) | no | One note of the shared folder in a private folder can make that the shared folder here: it is moved and shared as it, and private notes reach the others | reproduced |
| M3 | medium | ordinary use | plugin, `Rollback.planFolders`, `Folders.rolledBack` (1.1.15) | no | A rollback moves the shared folder's record onto a private folder: new notes there go to the others unasked, and the window does not say so | reproduced |
| M4 | medium | ordinary use | plugin, `Rollback.applyLocked`, `DocStore.makeFolder` (1.1.15) | no | A rollback to a name this device cannot give moves the folder's record there and none of its notes | reproduced |
| L1 | low | ordinary use | plugin, `TimeMachineSession.writeStructure` | yes | A file moved since the moment that cannot be *read* still ends the whole moment | reproduced |
| L2 | low | ordinary use, by the millisecond | plugin, `Folders.findMovedFolders` | yes | All notes of a shared folder put into a subfolder of it read as the folder moving there | reproduced |

---

## Medium

### M1 - one deleted note still ends the share of the whole folder

- **Class:** ordinary use.
- **1.1.14:** the same in all four rounds.
- **Where:** `packages/plugin/src/share/Folders.ts:1186` (`goneFolders`), with `placeHere` (`:412`) answering with the
  record's place when it finds none (`:425`, `:430`, `:435`).
- **How:** a folder counts as deleted when its place here is no folder and one of its notes was deleted. Wherever `placeHere`
  does not find the folder, it answers with the record's path, and that is no folder here. The first half is then always
  true, and any delete completes it. `folderGone` (`:2281`) ends the share for the owner, or leaves it for a member. The ways
  there that were run:
  1. **A note from a private folder** (round 2). The owner's Mac has a shared folder `Team?`. The Windows computer cannot make
     it, and has one note of it, `Inbox/Idea.md`, moved into `Team?` on the Mac. `Inbox`'s other notes outvote it. The note is
     deleted on the Windows computer.
  2. **The same, `Inbox` deleted** (round 5).
  3. **The folder does lie here, under the name it kept** (round 8): `Team` became `Team?` and later `Team 2026?`. In between
     the owner made three notes of their own in `Team` on the Windows computer. They are older than the record's *last*
     change, so they count, and outvote the folder's two. One of those is deleted.
  4. **No odd name at all** (round 7): a member keeps both notes of the folder in `Projects`, and sets up a new laptop. The
     folder itself never came to be there. One note deleted on it, and the member has left the shared folder.
- **Impact:** in 1 to 3 the share ends for everyone in the folder; each keeps a copy that no longer changes. In 4 the member
  is out, and the other note no longer syncs. The owner is told nothing at the device where it happened. No text is lost.
- **Beside it** (round 9): in the third way, `Team` renamed to `Crew` instead of deleting. The record stays at `Team 2026?`
  while everything lies in `Crew`: the fourteenth's M1 once more, where the folder is outvoted.
- **Reproduction:** `packages/plugin/scripts/audit15/one-note-in-a-private-folder.mts`, rounds 2, 5, 7, 8 (and 9). Round 1 is
  the same with a name every device can give, and passes.
- **Fix direction:** "not found here" has to be an answer of its own, not the record's path. A folder that is not here cannot
  be deleted here: a delete is then that note's alone. The folder counts as deleted only when this device had it and it went:
  when Obsidian said so (`named`), or when it was a folder here before the batch.

### M2 - one note can make a private folder the shared one

- **Class:** ordinary use.
- **1.1.14:** did not have it; rounds 3, 4 and 6 pass there.
- **Breaks:** the check meant for this: "one note of it kept in `Inbox` does not make that the shared folder" (`placeHere`).
- **Where:** `packages/plugin/src/share/Folders.ts:427-430`: the others counted are only those with
  `since <= folder.updatedAt`.
- **How:** the setting is M1's first: `Team?` cannot be made here, and one note of it lies in `Inbox`. Notes made in `Inbox`
  *since the folder got its name* "say nothing". An inbox is a folder whose notes are new. With no older one in it, one
  note beats none, and `Inbox` is `Team?`'s place on this device. What asks for the place then acts on it:
  1. **The note is moved** to the private folder `Done` (round 3). That reads as the whole shared folder moving: the record
     goes to `Done`, and on the Mac everything in `Team?` moves into `Done`, among private notes.
  2. **`Inbox` is renamed** to `Eingang` (round 4): the record goes to `Eingang`, and the Mac's notes follow.
  3. **`Inbox` is shared** with Karl (round 6): `namedAt` turns it into `Team?`. Karl gets the notes that were shared with
     Pia, and none of `Inbox`. The window had said "Inbox".
- **Impact:** after 1 and 2 a private folder is a shared one on every device. A note the owner makes in it reaches Pia from
  its first frame, and nothing asked: a note made in a shared folder is meant to. Those that lay there before were not sent
  in these runs. In 3, someone reads a folder never shared with them. Moving the folder back or taking the share away does
  not take back what was read.
- **Also, reasoned:** two shared folders with such names can both be told at `Inbox`, since `apart` (`:431`) compares the
  other folders' *records* only. A rename there would give both records one place.
- **Reproduction:** `packages/plugin/scripts/audit15/one-note-in-a-private-folder.mts`, rounds 3, 4 and 6: `FAIL` seven times.
- **Fix direction:** do not act on a guess where a wrong one shows notes to someone. The device had the folder at a place
  before its record took the name it cannot give, or never had it. In the first case, that place is known and can be kept
  (with the state, so that a restart has it); in the second, the folder has no place here. Then `Inbox` is never asked about.

### M3 - a rollback moves a shared folder onto a private one

- **Class:** ordinary use.
- **1.1.14:** did not have it; there the folder's record stayed, and both rounds pass.
- **Breaks:** `docs/PHASE7.md`, "Rolling back": what a rollback does to a share, the plan says before it runs.
- **Where:** `packages/plugin/src/sync/Rollback.ts:355` (where the folder goes) and `:359` (when it does);
  `packages/plugin/src/share/Folders.ts:1000` (`rolledBack`) carries it out. What else lies at that place is not looked at:
  `clashes` (`:362`) asks for other *shared* folders only.
- **How:**
  1. **Shared only since the moment** (round 1). The owner takes two notes out of `Inbox` into a new folder `Project`, shares
     that with Pia, and later rolls the vault back to before. `Project` was no shared folder then, so it goes "where most of
     its notes go": to `Inbox`. The record names `Inbox`, where the private `Diary`, `Bank` and `Doctor` lie.
  2. **Its old name taken since** (round 2). `Project` is renamed to `Project with Pia`, and the owner makes a private folder
     `Project`. The shared folder alone is rolled back to before the rename. Its record goes onto the private `Project`.
- **Impact:** the private folder is the shared one from then on, on every device. `Inbox/Secret.md`, made afterwards, was with
  Pia seconds later, unasked. The private notes already there: in 1 they were neither sent nor asked about, in 2 a window
  asked about each. The window before the rollback lists `Project → Inbox` under "Shared folders that move back, shared as
  before". That is no warning.
- **Reproduction:** `packages/plugin/scripts/audit15/rollback-into-a-private-folder.mts`: `FAIL` four times, two for each
  round. On 1.1.14 both rounds pass.
- **Fix direction:** a shared folder goes back only where nothing but its own notes and files lies or will lie. Otherwise it
  stays; what the rollback takes out of it leaves it, and `leaving` says so before anything runs. A folder shared only since the
  moment may then still go to a place that was its own (`test:rollback`, "back to before it was shared"), and not to `Inbox`.

### M4 - rolled back to a name this device cannot give, the folder goes and its notes stay

- **Class:** ordinary use, with a second device that cannot give a name the folder once had.
- **1.1.14:** did not have it; the script passes there.
- **Breaks:** what the fourteenth audit's report says of the fix: "A name this device cannot give moves neither the folder
  nor its notes."
- **Where:** `packages/plugin/src/sync/Rollback.ts:904`: `store.makeFolder(move.to)` is to throw for such a name.
  `makeFolder` is `ensureFolder` (`packages/plugin/src/sync/DocStore.ts:919`, `:1972`), which catches every error of
  `createFolder`: "Created concurrently, which is all we wanted." It never throws.
- **How:** `Team?` was made and shared on the Mac, and later renamed to `Group`, which brought it to the Windows computer. Rolled
  back there to before the rename, the record goes to `Team?`. Then each note is refused (`could not move back to
  Team?/Hub.md`) and stays in `Group`. The rollback ends as "failed", with these problems, and says nothing of the folder.
- **Impact:** record and notes are apart on every device. What the owner makes in `Group` afterwards does not reach the
  others. One note deleted there ended the whole share (M1), as the script's last check shows.
- **Why no test saw it:** `audit14/rollback-of-a-kept-folder.mts` rolls back to `Team`, a name both can give. Its kept name is
  the one it comes *from*.
- **Reproduction:** `packages/plugin/scripts/audit15/rollback-to-a-name-refused.mts`: `FAIL` three times.
- **Fix direction:** ask after the call whether the folder is there, or let `makeFolder` say so. Its other caller
  (`Joining.ts:337`) is safe: the rename after it throws, and is caught.

## Low

### L1 - a moved file that cannot be read still ends the moment

- **Class:** ordinary use, on Windows: a program that holds a document for itself alone.
- **1.1.14:** the same.
- **Where:** `packages/plugin/src/history/TimeMachine.ts:833` and `:835`: `currentText(from)` and `currentBytes(from)` are
  read before `put`, outside `step`.
- **How:** what was moved since the moment stands in at its old place with what it holds now, read from where it lies. If that
  read is refused, `writeStructure` ends. The fourteenth's L1 went through the writes; this is a read.
- **Impact:** as in the thirteenth's L2: every note shows the present under the past's time. *Abort* put every file back.
- **Reproduction:** `packages/plugin/scripts/audit15/past-file-unreadable.mts`, its second round. Not moved, the same document
  is marked and the rest is shown (first round, passes).
- **Fix direction:** the read inside a `step` too. It is worth looking for others from `writeStructure` on.

### L2 - everything put into a subfolder reads as the folder moving there

- **Class:** ordinary use; which way it goes is decided by a millisecond.
- **1.1.14:** the same: it is older.
- **Where:** `packages/plugin/src/share/Folders.ts:1118` (`findMovedFolders`): a target inside the folder itself is not left
  out. What stops it, when something does, is `entry.updatedAt < this.batchStart` (`:1147`). The first note moved is still
  inside the folder by its new path, and counts as "stayed" when its entry was written in an earlier millisecond than the one
  the batch began in.
- **How:** the owner moves all notes of the shared folder `Group` into `Group/Old`. Each turned up at its place below
  `Group/Old`, so `Group` is taken for having moved there.
- **Impact:** the shared folder is `Group/Old` from then on. What is made in `Group` is not shared, and nothing says so. The
  others keep the notes at the folder's top. Nothing is lost, and nothing is shown to anyone.
- **Reproduction:** `packages/plugin/scripts/audit15/into-a-subfolder.mts` repeats it: five of eight rounds on 1.1.15, one of
  two on 1.1.14.
- **Fix direction:** a folder does not move into itself: leave out a target inside `mount`.

---

## Notes

Looked at, and not findings. All of them reasoned only.

**What a rollback cannot reach** is not in the plan's moves, and stays where the folder was while its record moves on. The
window lists it as out of reach, not as leaving the shared folder; the next start asks about it (`askOutside`).

**A rollback from a backup alone** (`planFromBackup`, the index itself out of reach) never comes to `planFolders`: it goes by
path, and makes each note anew. The window says so of the names, and nothing of shared folders. Older than the diff.

**A lock of a folder most of whose notes lie elsewhere here** (`scopeInIndex`) names the folder those are in by the index, and
so covers another folder on the other devices than the one shown here. What they write meanwhile is kept by the restore, as
ever.

**A kept name set aside just before a crash:** `makeWay` writes the state before it renames. A crash between the two leaves
the state naming a place where nothing lies. A start then goes the way of a file that is missing, and asks.

## What became of each fix examined

| # | Holds? |
|---|---|
| M1 (a folder under a kept name, renamed or moved here) | holds where the folder lies here with most of what is in it its own, by Obsidian's event for the folder and without it. Not where it is outvoted (M1, round 9), and it takes a private folder for it (M2) |
| Found while fixing M1 (one note deleted) | holds in the same cases, and in no other (M1) |
| M2 (a rollback of a shared folder's rename) | holds for a folder that was shared then, whose place is free, under a name this device can give. Two of them swapping names was read and holds. Not onto a private folder (M3), nor to a name it cannot give (M4) |
| M3 (a kept name outliving its rename or delete) | holds - `lies` is asked by the state everywhere it matters (`pull`, `takeMove`, `bringBack`, `followRename`, `makeWay`, `forkInto`), and every rename and delete drops it |
| L1 (a file another program holds) | holds for every write, the way back to *Now* included; not for a read (L1) |
| L2 (the Time Machine of a kept name) | holds - the record's id, the marks, the ticks by two names, *Undo…*, the lock another device reads |
| L3 (a note made in a folder that lies here under another name) | holds as decided: said once, not shared. Where `placeHere` is wrong, the notice can name a private folder as the shared one (M2) |
| The note on `publishNow` | holds - a publish refused for a base that moved on is weighed again when the index that moved it is applied, and none repeats itself |

Invariant 30 holds in what was run: *Abort* put every file back in both rounds of L1. By reading, no write goes past the
journal, and `step` lets `PastFilesClosed` through.

## Regression check

Nothing under `src/` was changed. Run on 6d2c3c5: `test:rollback`, without a failure. Not run: `test:audit14`, `test:folders`,
`test:timemachine` and the rest, which CI runs on this commit. That they pass says nothing against the findings:
`test:folders` has the note in `Inbox` with older notes beside it and does not delete it, and no suite rolls a shared folder
back onto a private one or to a name the device cannot give.

## Not reached

- Obsidian itself: the windows, the notices and the explorer's marks were read, not seen.
- Windows: names and reads were refused by the vault's stand-in. Which programs hold a file so that nobody else can read it
  (L1) is not known here.
- `showVaultLock` and `lockForRollback` in `main.ts` were read; what they pass on (`scopeHere`, `scopeInIndex`) was not run on
  two devices.
