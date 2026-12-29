# Thirteenth audit (1.1.13, the fixes of the twelfth, 2026-12-29)

A narrow round before 1.2.0 (`CLAUDE.md`, Conventions: "Round after round"): only what 1.1.13 changed. Scope:
`git diff audit-12 HEAD` at 417ee68 (1.1.13) - the fixes of the twelfth audit's nine findings, about 900 lines under
`packages/*/src` - and the unchanged code those changes meet.

Asked of each fix: is it complete, or is there another path to the same harm; can something it does not expect get around
it; and does it break ordinary use. Read most closely:
- every caller of `setContent`, `setMerged` and `setContentKeeping` (H1);
- `unseen` with `versionStep`, `mergeBases`, `FolderFiles` and `SharedFiles` (M1);
- `KeptNames` and everything that asks where a note or file lies: `DocStore`, `AttachmentStore`, `Folders`, `Moves`, the
  end of a share, the Time Machine, the rollback (M2);
- `PastFiles`, `EmptyReads`, `canvasShown` (L1, L2, L5);
- `servers.ts`, `run.ts`, `serverState.ts` with `server/src/log.ts` (M3, L3, L4).

Done in a worktree of its own (branch `audit-13-work`, made from 417ee68). Nothing under `src/` was changed; 1.1.12's
sources were put in its place for single runs, to tell what is new from what was there, and taken out again. Every
reproduction is a script of its own:

```
packages/plugin/scripts/audit13/*.mts   real devices (harness.mts) against in-process servers
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit13/<name>.mts`, or all of them
with `node scripts/test-audit.mjs 13` (about four minutes). As in the audits before, each prints `FAIL` where the harm is
done, and `EXPECTED SAFE` names what a fixed build must do.

Status:
- **reproduced**: run, and the harm seen;
- **reasoned**: traced in the code, not run;
- **suspected**: depends on behaviour outside the code (Android, Obsidian, a file system).

Attackers as in `docs/AUDIT11.md`; none was needed for anything here. Each finding names its class: **ordinary use**,
**one attacker alone**, or **several parties or timing**.

## What became of it (1.1.14, branch `fix/audit-13`, 2026-12-29)

All four are fixed. M1 is ordinary use and stopped the sync between the people in a folder, so the fixes are audited again
(`CLAUDE.md`, Conventions). The audited commit is tagged `audit-13` (417ee68). The scripts failed on it as the audit ran
them, end without a `FAIL` now, and are `npm run test:audit13`, in CI with the second half of the audits.

| # | Fixed how | Checked by |
|---|---|---|
| M1 | A rename is told with both places: where the index had the note or file (`from`) and where it lay here (`lay`). `Folders.folderMoves` goes by the second. A note that only got its name back, without moving, says nothing about where its folder is. | `folder-moved-with-a-kept-name.mts` |
| L1 | 1: a file renamed while the index has it elsewhere already is found by what this device last knew there (`AttachmentStore.onItsWay`). 2: `forkInto` takes the file from where it lies here, and the kept name goes on to the new note (`KeptNames.handOver`); a name another device gave the new note and this one cannot is kept likewise. 3: `matchMoves` asks for the name a note or file has here as well. *Keep the server's place* and *Bring it back* end under the name it had here when this device cannot give the server's. | `kept-name-other-paths.mts`, `test:moves` ("names": both answers, for a note and a file) |
| L2 | The Time Machine shows the past of a note under a kept name in its own file. A file that cannot be written - another name of then this device cannot give, or one held by another program - is marked in the overview, and the rest goes on (`TimeMachineSession.put`). The rollback's copy uses names every system takes (`portableName`), `rollback.json` naming those that differ. The item's own file is not in its way. | `kept-name-in-the-past.mts`, with a second look: a name of then this device cannot give |
| L3 | A file the folder has as deleted goes out whatever the base says. Every refusal is in the log. | `folder-file-held-back.mts` |

From the notes, also done:
- a refused publish in a shared note no longer repeats itself where the list names nothing for the link (`SharedFiles.publish`);
- the *Checks* card says that no backup is let go of while a check fails, and `docs/BACKUP.md`, "When a check fails", how a
  repository is repaired (its steps tried on a repository damaged on purpose);
- names a device cannot give are gathered into one notice for the notes and one for the files.

Accepted, not fixed:
- a folder moved elsewhere leaves a note under a kept name in the old folder: it syncs, and is one move away;
- a note *made* elsewhere under a name this device cannot give is not on it, and only the log says so. As ever: nothing is
  lost, and the other devices have it;
- a file deleted by someone who had not seen the last change goes to the trash with that change when the delete is the
  later one. The trash has the last version.

## Summary

No high finding, one medium and three low, all reproduced. **None loses a text or a file's content**, and none needs an
attacker. Eight of the nine fixes hold for what the twelfth audit found; M2's holds for the note itself, and not
everywhere else a note's place is asked for: three of the four findings are that.

**M1: a shared folder moved on a device where one of its notes keeps an old name stays shared at its old place**, when
Obsidian does not name the folder among what moved. What is added on either side no longer arrives, and with the owner's
next move or rename the share of every note in it ends.

**L1 and L2** are the same gap elsewhere: a note or file under a kept name still becomes two on three paths, and on such a
device the Time Machine and a rollback fail for the whole vault.

**L3** is the one new harm a fix brought: a shared folder's file held back for good, without a word, in a rare order.

M1 is ordinary use and stops the sync between the people in a folder. By the rule (`CLAUDE.md`, "What starts another
round") that calls for one, though 1.1.12 ended the share the same way: the fix did not cause it, it does not reach it.
The other three do not.

| # | Severity | Class | Where | Who | What | Status |
|---|---|---|---|---|---|---|
| M1 | medium | ordinary use | plugin, `Folders.findMovedFolders` with `DocStore.onRename`, `AttachmentStore.onRename` (1.1.13; the same harm before) | - | A rename made here is told from the index's path. For a note under a kept name that is not where it lay, so the shared folder is not recognised as moving: its record stays behind, and the shares of its notes end | reproduced |
| L1 | low | ordinary use | plugin, `AttachmentStore.onRename`, `DocStore.forkInto`, `Moves.find` | - | A note or file under a kept name becomes two for everyone who has it: a picture in a shared folder that moves, someone else's note whose share ends, a note moved while Obsidian was closed | reproduced |
| L2 | low | ordinary use | plugin, `TimeMachine.fillContents`, `Rollback.copy`, `Rollback.moveAll` (0.7.8, 0.8.11) | - | One note under a kept name, and on that device the Time Machine shows the present as the past and a rollback of the vault does not start | reproduced |
| L3 | low | several parties or timing | plugin, `FolderFiles.publishNow` (1.1.13) | - | A shared folder's file changed on an owner's device after someone else changed and deleted it is never put back into the folder, nor any later edit; shown as synced | reproduced |

---

## Medium

### M1 - a shared folder that moves is not told as moving when one of its notes keeps an old name

- **Class:** ordinary use. An owner with a Mac and a Windows computer names a note in a shared folder `What now?.md` on the
  Mac, and later moves the folder on the Windows computer.
- **Breaks:** invariant 29 ("a folder moving is told by where each note lay in it *here*, not where the folder has it"),
  which 0.9.12 put there for this very harm.
- **Where:** `packages/plugin/src/sync/DocStore.ts:1570` and `packages/plugin/src/sync/AttachmentStore.ts:1087`: `from` is
  the index's path, `Team/What now?.md`, not `oldPath`, `Team/What now.md`. `packages/plugin/src/share/Folders.ts:1005`
  takes from `move.from` where the note lay, and asks that `move.to` ends with it.
- **How:** the notes' renames arrive, without one for the folder, as Obsidian sometimes reports a move (invariant 29; how
  often is not known here). `Work/Team/What now.md` does not end with `/What now?.md`. One such note is enough: "some of
  its notes went elsewhere than the rest", and the folder counts as not moved. With an event for the folder, before or
  after its files, the move is recognised.
- **Impact:** the shared folder's record stays at `Team`, while everything in it lies at `Work/Team`.
  - What someone else adds lands in a new `Team`, beside the folder. What the owner adds is not shared.
  - With `Team` there again, every note is taken for one moved out at the owner's next move or rename of it: its share
    ends, and each of the others keeps a copy that no longer syncs. A notice per note says so afterwards; nobody was asked.
  - No text is lost. Nothing puts the shares back but sharing again.
- **Reproduction:** `packages/plugin/scripts/audit13/folder-moved-with-a-kept-name.mts`. The same steps without the kept
  name come first and pass. With it, on 417ee68: `FAIL` four times. On 1.1.12 also four times, and the note twice besides.
- **Fix direction:** tell both places - where it lay here and where the index had it -, and let `findMovedFolders` go by the
  first. A check in `test:folders` with `folderEvent: false` and a kept name, for a note and for a file.

## Low

### L1 - a note or file under a kept name still becomes two on three paths

- **Class:** ordinary use.
- **Breaks:** nothing is lost; invariant 13 as 1.1.13 has it ("ask `DocStore.pathOf` and `docIdForPath` where a note lies
  *here*, never the index's entry").
- **Where and how:**
  1. **A picture in a shared folder that moves**, Obsidian naming the folder before its files.
     `Folders.followFolderRename` moves the record and every entry in it; the kept place no longer counts. When the
     picture's own event comes, a note is still found by what the device last knew there (`DocStore.onItsWay`, `:1562`), a
     file is not (`AttachmentStore.ts:1081`). It is taken for a new one.
  2. **Someone else's note whose share ends.** `DocStore.forkInto` (`:2035-2060`) looks for the file at the index's path and
     finds none. The file stays where it is, known to nobody, and the scan takes it for a new note.
  3. **A note moved while Obsidian was closed.** `Moves.ts:122` matches by the name in the index alone: `What now?.md` is
     said to be gone, with no file to choose, `Plans/What now.md` becomes a new note, and "brought back" fails on that
     device, which cannot make the file.
- **Impact:** two of them on every device of the account that can write both names, and for everyone in the folder in the
  first case. In the third, the new note has none of the old one's history, and its share, if it had one, stays with the
  other.
- **Reproduction:** `packages/plugin/scripts/audit13/kept-name-other-paths.mts` (`1`, `2` or `3` runs one). On 417ee68:
  `FAIL` in each. On 1.1.12 as well, with the same files left: the fix does not reach
  these, it did not cause them.
- **Fix direction:** `AttachmentStore.onRename` asks the state for the old path, as `onItsWay` does; `forkInto` takes the
  file from `fileFor` before the index is changed, and hands the kept name on to the new id; `Moves.find` matches the name
  recorded on the device (`known.path`) as well as the index's.

### L2 - one note under a kept name stops the Time Machine and the rollback on that device

- **Class:** ordinary use.
- **Where:**
  - `packages/plugin/src/history/TimeMachine.ts:794`: the moment's text is written to the index's path, `What now?.md`. The
    file cannot be made, the error ends `fillContents`, and with it goes everything still in the queue.
  - `packages/plugin/src/sync/Rollback.ts:678`: the copy made first is named after that path, inside the plugin's folder.
    It cannot be made there either, and the rollback stops before it did anything.
  - `Rollback.ts:895`: back to before the rename, the old name counts as taken - by the note's own file.
- **Impact:** on that Windows computer or Android phone, for as long as one such note was written in since the moment
  chosen: the strip stands at a moment of the past while the notes show the present, under a notice that the moment could
  not be shown; and *Restore this version* of the vault, or of the folder it is in, ends with
  `EINVAL ... rollbacks/<time>/What now?.md`. Every file is put back, nothing is lost, and another device can do both.
  This code is older than the diff. Before 1.1.12 the file became a second note; since 1.1.13 the device is said to go on
  as ever, and here it does not.
- **Reproduction:** `packages/plugin/scripts/audit13/kept-name-in-the-past.mts`. On 417ee68: `FAIL` three times - 0 of 13
  notes rolled back, 13 of 13 still as they are now under the past, the old name "taken". On 1.1.12 the same three.
- **Fix direction:** one file that cannot be written is marked `unreadable` in the overview, as one that cannot be read is,
  and the rest goes on; the past of a note under a kept name is shown in its own file; the copy is named by
  `portablePathProblem`'s rule or by the path here; `moveAll` does not count the item's own file as in its way.

### L3 - a shared folder's file is held back for good, and shown as synced

- **Class:** several parties or timing.
- **Breaks:** no invariant by its letter; "an edit here wins over a delete there" for the folder.
- **Where:** `packages/plugin/src/share/FolderFiles.ts:126`: `publishNow` returns without a word when the entry never saw the
  base's version, "the next pass weighs that". For a file the folder's list has as deleted there is no such pass:
  `reconcileOne` (`:229-241`) leads to `publish` again, before `unseen` is ever asked for a conflict.
- **How:** a contact saves the file (S) and deletes it, and one of the owner's devices takes both: the base names S. The
  owner's other device, its connection quiet, has not heard of it and saves the file after the delete (H), made from the
  version before S. Of the two entries the index keeps H, as in every second pair of devices. H never saw S, and never will.
- **Impact:** the file lies on the owner's devices and goes on syncing between them. Nobody else in the folder gets it, nor
  anything written into it later, after a restart either. It still counts as the folder's, and its cloud says "synced".
  1.1.12 put it back for everyone.
- **Reproduction:** `packages/plugin/scripts/audit13/folder-file-held-back.mts`, with the quiet connection, the request
  under way and the surviving entry arranged. On 417ee68: `FAIL` twice. On 1.1.12: passes. With less arranged - the device
  closed meanwhile, or its request answered in time - it did not happen.
- **Fix direction:** under `listed.deletedAt` there is nobody's version to protect: publish whatever the base says, or take
  the base as the tombstone's version first. Where `publishNow` does refuse, say so in the log.

---

## Notes

Looked at, and not findings.

**A refused publish in a shared note** (`SharedFiles.ts:472`) schedules the next pass itself. Where the list no longer names
the link at all and the entry never saw the base's version, that pass ends in the same place: a request every 300 ms until
the sync stops. Reasoned only. It takes L3's order and a link taken out of the note and put back; the fix is L3's.

**A repository with damage that stays.** While the last check found an error, no backup is let go of (L4 of the twelfth), and
a failed part is read again until it passes. A pack that is damaged for good therefore holds the retention for good, and the
disk fills. The *Checks* card shows the failed check; that nothing is let go of meanwhile is only in the run's log, and
neither `docs/BACKUP.md` nor `docs/SERVERBACKUP.md` says what to do (`restic repair packs`, then the check again). Holding
is the right side to err on. A failure that passes - a cloud not reached - holds it for a day, or a week for a part.

**A folder renamed to a name a device cannot give** (`Questions?`) brings a notice of 15 seconds for each note and file in it,
at once and at every start, since kept names live in memory. One for the folder would do.

**A folder moved on another device** leaves a note under a kept name in the old folder, alone. It syncs from there and says
so; a folder that could be made is not made for it.

**A note made elsewhere under such a name** never reaches the device, and only the log says so. It was so before 1.1.12, and
1.1.13's notice tells of renames alone.

**A file in a shared folder deleted by someone who had not seen the last change** goes to the trash with that change when the
delete is the later of the two by the clock (`FolderFiles.ts:236-247`): saved, Obsidian closed before it was sent, deleted
by someone else meanwhile. Seen on 1.1.13 and 1.1.12 alike, depending on the client ids. The trash has the last version, so
nothing is gone; invariant 24 would keep the file.

**`restoreVersion` and `trashFile`** (H1's older places) can still end with a conflict copy where the file changed between
the entry and the disk. Kept twice, never lost.

## What became of each fix examined

| # | Holds? |
|---|---|
| H1 (a merge over a newer version) | holds - every write of an entry names what it was decided against; refused, the merge in the file meets the newer version as any change does. `canvas-merge-over-newer.mts` and `test:canvas` pass |
| M1 (an owner's version that never saw the other's) | holds - both kept, once each, also with the second device closed right after its save. It brought L3 |
| M2 (a name a device cannot give) | holds for the note and file themselves: edits both ways, restarts, two of them, the old name given to another, a delete, a move here, names that can be given again. Not for a shared folder moving (M1), three other paths (L1), the Time Machine and the rollback (L2) |
| M3 (the server says how many backups stay) | holds - 30 days by the backup server's own clock, whatever policy is sent |
| L1 (the Time Machine and emptiness) | holds - such a file is neither copied nor written nor taken away, and the overview says so |
| L2 (the same change on both canvases) | holds - an id alone proves a view showed a version |
| L3 (an emptied log) | holds - no finding for new, compacted or never written rooms; the time of the oldest frame is written with the frame and taken back with the compaction |
| L4 (letting go while a check failed) | holds - see the note on damage that stays |
| L5 (a file replaced whole on Android) | holds, as far as it can be told without a phone - an editor's note is not affected, and one emptied by another app can be said to be meant |

Of the changes besides: a folder's and a shared note's pass now follow the bases other devices write
(`AttachmentIndex`'s listeners). No pass was seen to call itself again; a base already agreed on is not written anew.

## Regression check

Nothing under `src/` was changed. Run on 417ee68, one at a time, each ending without a failure: `test:audit12` (with
restic), `test:merge`, `test:moves`, `test:canvas` and `test:folders`. Not run, as nothing read left them in doubt:
`test:backup`, `test:server-backup`, `test:vault`, `test:timemachine` and the rest, which CI runs.

## Not reached

- Obsidian itself: how often it reports a folder's move without the folder (M1), and which of the two it reports first
  (L1, 1).
- Windows and Android: names were refused by the vault's stand-in, as `scripts/audit12/rename-not-followed.mts` does it.
- A repository damaged for good, over weeks: read, not run.
