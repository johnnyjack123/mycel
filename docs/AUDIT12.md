# Twelfth audit (1.1.12 before 1.2.0, 2026-12-29)

The audit before a new minor (`CLAUDE.md`, Conventions): everything changed since the eleventh audit's tag. Scope:
`git diff audit-11 HEAD` at fc55da5 (1.1.12) - 1.0.21 to 1.1.12, under `packages/*/src` and `packages/shared/node`.
Besides the sources: `docker-compose*.yml`, `docker/`, `Dockerfile*`, `install/`, `renovate.json`,
`scripts/settings.mjs`, `scripts/obsidian-review/` and `.github/workflows/`.

What changed, and what was read most closely:
- the whole sync server backed up and restored (1.1.2);
- the checks in turn, the decrypted copy read again, the run logs (1.1.3);
- a canvas merged (1.1.4), in shares (1.1.6, 1.1.7), and drawn on by two devices at once (1.1.12);
- `threeWayMerge` keeping both sides' lines at one place (1.1.5);
- files Android reports as empty (1.1.8);
- the settings drawn by Obsidian (1.1.9);
- notes held open, and let go while something waits (1.1.10);
- the servers' files through fsguard (1.1.11);
- renames made while a device was off (1.1.12);
- the eleventh audit's fixes (1.0.21), 1.1.1's changes for the directory's review, installers, images, CI.

Done in a worktree of its own (branch `worktree-agent-aec92ccf22a7bfb34`). Nothing under `src/` was changed; a probe put
into `AttachmentStore` to tell two findings apart was taken out again. Every reproduction is a script of its own:

```
packages/plugin/scripts/audit12/*.mts   real devices (harness.mts) against in-process servers
packages/backup/scripts/audit12/*.mts   the backup server's check of a sync server's data
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit12/<name>.mts` (in
`packages/backup` without `--tsconfig`), or all of them with `node scripts/test-audit.mjs 12`. One needs restic
(`MYCEL_RESTIC`) and says so without it. As in the audits before, each prints `FAIL` where the attack or the loss
works, and `EXPECTED SAFE` names what a fixed build must do.

Status:
- **reproduced**: run, and the loss or the attack seen working;
- **reasoned**: traced in the code, not run;
- **suspected**: depends on behaviour outside the code (Android, Obsidian, a file system).

Attackers as in `docs/AUDIT11.md` - *anyone*, an *account*, a *contact*, a *member* of a share, a *guest* of a link, the
*server*, a *thief* of a device's data, a *paired* person (backup server) - and *no attacker at all*, where ordinary use
loses data or stops the sync. Each finding also names its class: **ordinary use**, **one attacker alone**, or
**several parties or timing**.

## What became of it (1.1.13, branch `fix/audit-12`, 2026-12-29)

All nine are fixed. H1, M1 and M2 are ordinary use and M3 needs one attacker alone, so the fixes are audited again
(`docs/AUDIT13.md`; `CLAUDE.md`, Conventions). The audited commit is tagged `audit-12` (fc55da5). The scripts failed on it
as the audit ran them, end without a `FAIL` now, and are `npm run test:audit12`, in CI with the first half of the audits.

| # | Fixed how | Checked by |
|---|---|---|
| H1 | `AttachmentIndex.setContent` and `setMerged` take the version they were decided against and write nothing when the index names another by then. The merge the file holds is then merged with that one, like any change. The older places named under H1 go the same way: a copy kept beside a file and the entry replaced are one write (`setContentKeeping`), and *Restore this version* and a rollback's trashing say that the file changed meanwhile. | `canvas-merge-over-newer.mts` (none of 300 cards gone), `test:merge`, `test:canvas` |
| M1 | An entry that never saw the version the share's base names is told by what both were made from (`AttachmentIndex.unseen`): both are kept, a canvas merged against what it did come from. Nothing goes out either when the entry or the base changed while its blob was handed over. Where the records that would tell are gone - older than the retention, or of a version before 1.1.12 - it is decided as before. | `shared-file-two-devices.mts` (all 16 offsets keep both sides), `test:merge`, `test:folders` |
| M2 | A note or file whose new name this device cannot give keeps its old one here and goes on syncing (`KeptNames`), said once in a notice. Renamed or deleted here, it is so for everyone. Given to another note meanwhile, the old name is made free. The rename is tried again after 30 s, then ever more rarely. | `rename-not-followed.mts`, `test:moves` ("names") |
| M3 | The backup server lets go of no backup of a sync server that is younger than 30 days, whatever that server says (`KEEP_AT_LEAST`). What remains: whoever holds a server for longer than that without anyone noticing. | `server-sets-its-backups-retention.mts`, `test:server-backup` |
| L1 | The Time Machine leaves a file alone that reads as empty, unless this device last agreed on it as empty, and the overview says so. | `past-over-an-empty-read.mts` |
| L2 | Only a card or edge whose id a version brought proves that the view showed it, never one merely alike. | `same-change-on-both-canvases.mts`, `test:merge` |
| L3 | A room that names the time of its oldest frame while its log is missing or holds no frame is damaged. | `emptied-log-is-no-finding.mts` |
| L4 | Backups are let go of last, after the checks, and not at all while the last check of the repository found an error - for a vault's backups and a whole server's. | `test:backup` |
| L5 | On Android a file that reads as empty is held even when it is reported written over (`EmptyReads.writtenOverToo`). Whether the fault does hit a file replaced that way is still not known. | `test:vault`, as far as it can be tried without a phone |

Accepted, not fixed (from L1): a device that meets a vault for the first time while a file it shares with the server reads as
empty takes it for empty, and the server's version is written over what lay behind. It never agreed on that file, so nothing
tells the emptiness from a note left empty on purpose. It takes Android, a file made anew shortly before, and one the server has
too; and the window before says which notes differ.

From the notes, also done: `docs/SERVERBACKUP.md` says that a restore on the same data folder signs devices in again that were
signed out since, and what to do about it.

## Summary

One high finding and three medium ones, all reproduced, and five low ones. **Three of them are ordinary use, two of those
lose data on every device**, so by the rule (`CLAUDE.md`, Conventions) their fixes are audited again.

**H1: a canvas merge replaces a version it never saw.** Two devices of one account draw on one canvas. The merge checks
what the index names, writes the file, and only then writes the index entry, which takes whatever is named by then for
what it replaced. A card that arrived while the file was written is gone everywhere. With nothing arranged, 13 of 300
cards drawn were gone.

**M1: a shared file's version is replaced by an owner's that never saw it**, when the owner has two devices. What the
vault and the share last agreed on is kept apart from the entry it belongs to, so the one can survive where the other
lost. It holds for every kind of file, and is older than this diff; drawing together (1.1.6 to 1.1.12) made it ordinary.

**M2: a note whose rename a device cannot follow stops syncing there**, for good and without a word: `What now?.md`,
named on a Mac, on every Windows computer and Android phone of the account.

**M3: whoever takes the sync server over takes its backups along.** The sync server says how many backups stay; the
backup server, on another machine, forgets every earlier one on its word.

The rest holds. The server key opens the backup's five routes and nothing else. Paths are checked at both ends, and
`jwt-secret` never leaves. A restore cut off is carried on. The guard's layer reads a refusal nowhere as "missing". No
action in the settings lost its question when Obsidian took over drawing them. The eleventh audit's two fixes hold.

| # | Severity | Class | Where | Who | What | Status |
|---|---|---|---|---|---|---|
| H1 | high | ordinary use | plugin, `AttachmentStore.mergeCanvasInto` (1.1.4, 1.1.12) | - | A version of a canvas that comes in while the merge is written into the file is marked as knowingly replaced by it: its cards are gone on every device, and not in the version history | reproduced |
| M1 | medium | ordinary use | plugin, `versionStep` with `folderBases`/`sharedBases` (0.8.1; canvases 1.1.6) | - | The owner has two devices; one takes someone else's version of a shared file while the other saves its own. The entry of one and the base of the other survive, and the owner's version goes out as made from the one it never saw | reproduced |
| M2 | medium | ordinary use | plugin, `DocStore.movedOn` (1.1.12) | - | A note renamed elsewhere to a name this device cannot write is left alone for good: nothing written in it is sent, nothing comes in, after a restart either; only the log says so | reproduced |
| M3 | medium | one attacker alone | backup server, `servers.ts` `taskOf`, `backUp` (1.1.2) | server | The policy of the whole server's backup comes from the server backed up: taken over, it has every earlier backup forgotten, then damages what it holds; the loss guard counts notes and files, and sees nothing | reproduced |
| L1 | low | ordinary use, narrow | plugin, `PastFiles.keep` (0.8.11 against 1.1.8) | - | The Time Machine takes a file that reads as empty for empty, writes the past over it and then the emptiness: what lay behind it is gone | reproduced |
| L2 | low | ordinary use, narrow | shared, `canvasShown` (1.1.12) | - | A card changed alike on both devices counts as proof that the view had shown the other's version: a card that one brought besides counts as deleted | reproduced |
| L3 | low | ordinary use (a damaged disk) | backup server, `serverState.ts` `checkRoom` (1.1.3) | - | A room's log cut to nothing, or missing, is no finding: "0 damaged", and the retention goes on | reproduced |
| L4 | low | ordinary use (a damaged disk) | backup server, `servers.ts` `backUp`, `run.ts` | - | A repository whose check failed goes on forgetting and pruning its earlier backups | reasoned |
| L5 | low | ordinary use, narrow | plugin, `DocStore.onModify`, `AttachmentStore` `overwritten` (1.1.8) | - | An app that replaces a file whole (written new beside it, renamed over it) is reported as a modify: read as empty by Android's fault, it is taken for emptied, and goes to every device | suspected |

---

## High

### H1 - a canvas merge replaces a version it never saw

- **Class:** ordinary use. Two devices of one account draw on one canvas, which 1.1.12 is for.
- **Breaks:** invariant 24 (take another version only if it knew yours), and through it 4.
- **Where:** `packages/plugin/src/sync/AttachmentStore.ts:841-887` (`mergeCanvasInto`):
  - `:864` checks that the index still names the version merged (`index.entry(fileId)?.hash === entry.hash`);
  - `:872` awaits `overwrite`, which writes the file through Obsidian and the gate, and the gate's look at its size;
  - `:873` calls `index.setMerged`, which reads the entry again (`AttachmentIndex.ts:384`) and records whatever it names by
    then as `prev`.
- **How:** devices A and B draw. A merges its own save with B's version B1 and writes the merge M. While the file is
  written, B's next save B2 arrives in the index. `setMerged` records B2 as replaced, and M as made from it. B's file
  holds B2 unchanged, and the entry says that M knew it: B takes M, without the card. A never sees B2 again.
- **Impact:** a card, an edge or a text drawn in that moment is gone on every device, with no notice. A version current
  for less than ten minutes (`ATTACHMENT_MIN_VERSION_AGE_MS`) is left out of the version history and purged, so it
  cannot be had back. The person who drew it sees it vanish, or does not see it.
- **Reproduction:** `packages/plugin/scripts/audit12/canvas-merge-over-newer.mts` (`WRITE_MS`, `ROUNDS`). On fc55da5:
  - with the moment made certain: `FAIL`, the card is on no device;
  - with nothing arranged but how long a disk takes to write: 13 of 300 cards gone in a run of the script's defaults;
    8 of 400 with no added time, 5 of 400 with 1 ms, 20 of 400 with 5 ms.
  - With a temporary probe that checks the index again after the write, 0 of 200 were gone, and every check passed.
- **Fix direction:**
  - `setMerged` takes the hash it was decided against and does nothing when the index names another. The caller then
    settles the file again; it holds M, whose parents are known (`agree(..., parents)`), and is merged with B2 like any
    other change.
  - The same pattern is older in three places, where the window is a download or an upload long. They were read, not run:
    `keepTheirsAside` (`createBinary` and `index.add` before `setContent`), `keepAsideAndAdopt` (`copyIn` and
    `index.add` before `setContent`) and `restoreVersion`. A `setContent` that names what it replaces closes them all.

---

## Medium

### M1 - a shared file's version is replaced by an owner's version that never saw it

- **Class:** ordinary use. The owner of the share has two devices, and someone who may write saves the same file within
  the same half second as one of them. It needs no arrangement but that.
- **Breaks:** invariant 24.
- **Where:**
  - `packages/plugin/src/share/FolderFiles.ts:290-312` and `share/SharedFiles.ts:355-382`: what `versionStep` decides;
  - `packages/plugin/src/share/sharedVersion.ts` (`versionStep`): `listed.hash === known` with another version here
    means "changed here since", and the version goes out with `prev` = the base;
  - `packages/plugin/src/sync/AttachmentStore.ts` `adopt`: the entry (`attachments`) and the base (`folderBases`,
    `sharedBases`) are written into two maps, one after the other.
- **How:** the file is V0 everywhere.
  1. The contact saves S, made from V0; it comes into the folder's list.
  2. The owner's device O1 takes it: the entry becomes S, and the base S.
  3. The owner's device O2 saves H at that moment, made from V0: the entry becomes H. O2 takes nothing, since its entry
     is no longer V0.
  4. The two entries meet. A `Y.Map` keeps one, by client: H, for half of all pairs of devices. The base S, in the other
     map, stays.
  5. Both devices now read: S was agreed on, and changed here to H. H goes into the folder with `prev` = S. The
     contact's device has S unchanged, and takes H for a version that knew it.
- **Impact:** the contact's version is gone on every device, theirs included, without a second file or a notice. A
  canvas loses their cards; any other file loses the whole version. It stays in no version history for the reason in
  H1. A shared note's files are decided by the same function with the same kind of base (read, not run).
- **Reproduction:** `packages/plugin/scripts/audit12/shared-file-two-devices.mts` (`STEPS`, `STEP_MS`, `LATENCY`): a
  canvas and a binary file, saved by the contact and by the owner's second device 0 to 600 ms apart, the second device
  60 ms from the server. On fc55da5 every offset from 360 to 560 ms lost the contact's version on every device (6 of 16:
  three pictures, three cards). The script gives O2 the higher client id, which chance does for half of all pairs. Seen
  without that too: with H1's probe in place, 1 of 160 cards drawn at random was lost this way with two devices of the
  owner, 0 of 160 with one.
- **Fix direction:** publish only what is known to come from the base: the entry's `prev` or `merged` is the base's hash,
  or the index has the base recorded as replaced (`AttachmentIndex.replaced`). Where neither holds, the base's entry lost,
  and the step is `keep-both` - a canvas merged against the base's own `parent`, which is V0. The base could also name
  the write of the entry it belongs to, as `SharedBase.write` does for the list.

### M2 - a note whose rename a device cannot follow stops syncing there

- **Class:** ordinary use.
- **Where:** `packages/plugin/src/sync/DocStore.ts:1112-1159` (`syncFile`, `movedOn`) and `:1755-1783` (`followRename`,
  whose failure is logged and tried again with every change of the index, never otherwise answered).
- **How:** a note is renamed on a Mac or an iPad to `What now?.md`, which Windows and Android cannot write (nor `"`, `*`,
  `<`, `>`, `|`). There the rename fails, and the file stays at `What now.md`. `movedOn` takes every change of it for one
  whose rename is on its way, and leaves it alone.
- **Impact:** what the person writes into the note on that device is never sent, and what others write never arrives,
  after a restart either. The cloud says "unsent", which it also says for a moment after every keystroke; the reason is
  in the log alone. Before 1.1.12 the file became a second note, which was a nuisance and synced. Nothing is deleted: the
  text lies in that one file.
- **Reproduction:** `packages/plugin/scripts/audit12/rename-not-followed.mts`: a vault that refuses `?` in names, as
  Windows does. On fc55da5: `FAIL` twice - what is written there reaches the Mac neither at once nor after a restart.
- **Seen besides, and not a finding:** where the new name is only taken by another note made here meanwhile, the old file
  also stays, but is taken for a note of its own with its next change or the next start, since the note's state moved on.
- **Fix direction:** a rename that failed for its name is remembered as failed: the note goes on syncing with the file
  where it is on this device (the state's path, not the index's, says where), or at least a notice and the list of files
  that stay on this device say so. `movedOn` should hold only while a rename can still come.

### M3 - the sync server says how many of its own backups stay

- **Class:** one attacker alone: whoever takes the sync server over.
- **Where:** `packages/backup/src/servers.ts:142` (`taskOf`), `:382-407` (`look`, which asks the server for its task and
  for backups to make at every tick), `:544-551` (`forget`, `prune`).
- **How:** the server taken over answers `keep: { last: 1 }` with a new `askedAt`. The next run backs up, counts as many
  notes and files as before, and forgets every earlier backup; within a week they are pruned. Then the server changes
  bytes inside the encrypted frames, which no one without a key can tell (`checkServerState` reads whole frames in
  order), and asks again: one backup is left, and it holds the damage.
- **Impact:** the backup is on another machine so that it outlives this one (O1), and nothing handed to one may cost the
  other (O6, "one break-in must not cost both"); here one break-in costs both. The notes on the devices stay, but the
  accounts, shares, history and trash are gone. That the policy is set on the sync server is decided (O5, "taken without
  asking"); what follows from it is written nowhere. A vault's backup is not open to this: its policy lies in the
  account's signed settings, and its guard is the backup server's.
- **Reproduction:** `packages/plugin/scripts/audit12/server-sets-its-backups-retention.mts` (restic): four backups over
  five days, then `keep` set to one, a run, the frames damaged, a run. On fc55da5 one backup is left of four, and both
  runs say `ok` with nothing held.
- **Fix direction:** the backup server decides how fast its backups may go. A policy that keeps less than the one before
  is held until `mycel-backup server-confirm`, as a loss is; or nothing younger than some weeks is ever forgotten on the
  sync server's word. Either is a few lines beside the guard. If it stays as it is, `docs/SERVERBACKUP.md` should say
  that the retention protects from mistakes and disks, not from whoever holds the server.

---

## Low

### L1 - the Time Machine writes the emptiness back

- **Where:** `packages/plugin/src/history/PastFiles.ts:255-276` (`keep`) and `restore`.
- **How:** a file another app or Obsidian wrote new reads as empty on a phone for a while (invariant 37). The sync holds
  it and writes nothing into it. The Time Machine copies what it reads - nothing - as what lay there, writes the past over
  the file, and puts the emptiness back on the way out. A picture just added in Obsidian, not synced yet, is gone. A
  device joining a vault does much the same (read, not run): with no base nothing is held, the copy made before
  connecting is of the emptiness, and the server's version is written over the file.
- **Reproduction:** `packages/plugin/scripts/audit12/past-over-an-empty-read.mts`: `FAIL`, the file is empty once it
  reads whole.
- **Fix direction:** refuse, or leave alone and name, a file whose size and content are 0 where the sync holds it
  (`EmptyReads.holds`) or where it knew it with content. For a file nobody knew, a look at it a second time by another
  way is not to be had; the overview could say how many files read as empty before anything is written.

### L2 - the same change made on both devices hides what the other brought

- **Where:** `packages/shared/src/canvasMerge.ts`, `canvasShown`: "a card or edge just as one of the versions brought
  it: the view showed that one".
- **How:** both devices give one card the same colour (or undo it, or empty it); the other also makes a new card. The view
  here saves over the other's version without having read it. The card alike counts as seen, so the save counts as made
  from the other's version, and the new card as deleted.
- **Reproduction:** `packages/plugin/scripts/audit12/same-change-on-both-canvases.mts`: `FAIL`. A run over 60,000 cases made
  at random picked too new a version in 1,493 of them, and lost 56 cards or edges.
- **Fix direction:** the shortcut only proposes a version; `shows` has to hold for it as for the others. In doubt the
  older one, as the comment above the function already says.

### L3 - a log cut to nothing is no finding

- **Where:** `packages/backup/src/serverState.ts`, `checkRoom`: `if (!raw) return`, and a log without a first frame passes
  every comparison.
- **How:** a file system repaired after a power cut leaves files of length 0, or drops them. The room's metadata still says
  `oldestFrameTs`, and names no snapshot that would hold what the log did. The check says "0 damaged", the retention goes
  on, and the backups that still have the note go by their policy. The devices do notice (invariant 19), if they sync.
- **Reproduction:** `packages/backup/scripts/audit12/emptied-log-is-no-finding.mts`: `FAIL` for both.
- **Fix direction:** a room whose `oldestFrameTs` is set and whose log holds no frame is an error. A log that got shorter
  than the copy of it already had, with no snapshot in between, could be one as well.

### L4 - a repository whose check failed goes on letting go of backups

- **Where:** `packages/backup/src/servers.ts:544-551`, `forget` and `prune` before `restic.check` (`:557`), and in every run
  after a failed one: `checks.structure.ok` and `checks.data.ok` are kept and reported, and decide nothing. A vault's
  `run.ts` has had the same order since 0.7.
- **Impact:** the check failing means that the disk or the repository is damaged, and that it is unknown which backups can
  still be read. That is the moment to keep them all, as for a loss. Reasoned; restic itself refuses to prune in some of
  these cases, not in all.
- **Fix direction:** a failed check holds the retention until it passes again, or until it is confirmed.

### L5 - an app that replaces a file whole gets past the hold

- **Where:** `DocStore.onModify` and `AttachmentStore`'s `overwritten`: a modify event means "written over, so an emptiness
  is meant".
- **How:** many apps save by writing a new file and renaming it over the old one. Obsidian, which knows the path, reports a
  modify; for Android it is a file written new, the kind its fault hits. Suspected: whether the fault survives the rename
  was not to be tried here. The text is backed up before it goes, on each device.
- **Fix direction:** hold these too, and take a modify for an emptying only where the plugin saw the file whole since, or
  where the file reads as empty at a second look some seconds later.

---

## Notes

Looked at, and not findings.

**A restore brings sessions back.** The accounts of a restored state hold the session generation of then. On the same data
folder, which keeps its `jwt-secret`, a token signed out since is good again until the next password change - a stolen
device's, for example. `docs/SERVERBACKUP.md` names the old password and the old members, not this. It should, with the
advice to change the password of an account that signed a device out since.

**A file with a second name.** fsguard refuses to append to a file that has a hard link, so a data folder copied with
`cp -l` stops every write into the rooms copied. Decided, and said in `docs/SERVER.md`.

**`server-check`** holds restic's lock for as long as it reads. Runs due meanwhile fail and are made up an hour later.

**`mycel backup status`** prints what the backup server reported as it came: control characters in an error would reach
the operator's terminal. Each side trusts the other with more than that.

**A canvas made to break the merge.** A card nested thousands of levels deep makes the merge throw. Read, not run: it is
caught per file, logged and tried again with the next pass; other files and notes go on. Only someone who may write can
do it, and they could also just empty the file.

**Two merges of the same two texts in turn** can leave a line of a card twice (`Y`, `X`, `Y`), and settle there: with
`once` nothing grows.

**An expiring link and a clock that is wrong.** The device leaves out a link whose time ran out by its own clock, and the
server asks for its key by the server's. A device whose clock is ahead has its rotations refused for as long as the
difference. It says so, nothing is sent under a wrong key, and another device can do it.

**A plugin that writes into a note within milliseconds of its arrival** (on Obsidian's create event) is not heard
(`creating`), and its file is taken as agreed on by its time and size. The next change of the file brings it. Suspected
only; the plugins known to do so wait longer.

## What became of each fix examined

The eleventh audit's fixes (1.0.21):

| # | Holds? |
|---|---|
| M1 (links made before *Replace all keys*) | holds - records name the signing key they were made under, `links.list` leaves out every other, the next start drops them; `replace-keys-keeps-link-records.mts` passes |
| L1 (a link whose time ran out) | holds - `linkRecipients` leaves it out on the device; every rotation on the server asks `keyRecipients`; `stillReaches` stands before each frame and each caret; `expired-link-still-sealed.mts` passes. See the note on clocks |

The changes since, one line each:

| Change | Holds? |
|---|---|
| The server backup's key and routes (1.1.2) | holds - five routes, by a key that opens no other, and opened by no other; the relay takes it only while it is handed over |
| What is given out and written (`isServerBackupPath`, `SERVER_STATE`) | holds - checked at both ends; `jwt-secret`, `server-backup.json` and the locks are in no backup |
| A room read in one piece, the accounts the same before and after | holds |
| Restoring: checked whole, moved aside, carried on after a crash | holds - see the note on sessions |
| The schedule and the policy from the sync server | does not hold against that server (M3) |
| The loss guard, and damaged data holding the retention (1.1.3) | holds for what is counted and found - an emptied log is not (L3), a failed check does not count (L4) |
| Parts read in turn, for the repository and the copy | holds - every part comes, a failed one again until it passes |
| The decrypted copy read again and written anew | holds - only its own files, by its own list |
| Run logs, and the status with its checks | holds - no key, password or note text in them |
| A canvas merged card by card (1.1.4) | holds as a merge - nothing one side alone has is lost; writing it into the index does not (H1) |
| Canvases in shares (1.1.6, 1.1.7), `versionStep`, `mergeBases` | holds for one device of each person - not for an owner with two (M1) |
| Two devices drawing at once (1.1.12) | does not hold (H1); `canvasShown` errs in a rare case (L2) |
| Lines added at one place (1.1.5), `once` | holds - over 200,000 cases made at random no line that only one side has was lost |
| Every write looked at and made again (`wholeWrites`, 1.1.8) | holds |
| Empty files held (`EmptyReads`) | holds for the sync - not for the Time Machine (L1), nor perhaps for files replaced whole (L5) |
| Notes let go while something waits (1.1.10) | holds - everything that waits goes through `using` or `keep` |
| The settings (1.1.9) | holds - the same actions with the same questions as before; no secret in a row Obsidian's search reads; passwords typed are forgotten with the page |
| The servers' files through fsguard (1.1.11) | holds - "missing" is only the guard's `not-found`; nothing is appended twice; locks work as before |
| Renames made while a device was off (1.1.12) | holds where the rename can be carried out - not where it cannot (M2) |
| 1.1.1's changes for the review, the page's styles adopted | holds |
| Installers, images, compose files | holds - the compose file now comes from the release chosen |
| CI, attestation, `fsguard-update.yml`, `renovate.json` | holds - read-only tokens but for the publishing job, tools fetched by commit |

## Regression check

Nothing under `src/` was changed. Run on fc55da5, each ending without a failure: `test:merge`, `test:files`,
`test:rooms`, `test:security`, `test:sync`, `test:canvas`, `test:audit11`, `test:link` and `test:moves`. `test:canvas`
passes although H1 stands: its canvases are written at once, and the moment is as long as a write takes. Not run, as
nothing read left them in doubt and the machine runs one heavy suite at a time: `test:audit2` to `test:audit10`,
`test:backup`, `test:server-backup`, `test:folders`, `test:vault` and the rest, which CI runs.

## Not reached

- Anything on a real phone: whether Android's fault survives a rename (L5), how often it hits (L1).
- The two images, started: only their files and the workflow were read; there is no Docker where this was done.
- M1 for a shared note's files, and the three older places named in H1: read, not run.
