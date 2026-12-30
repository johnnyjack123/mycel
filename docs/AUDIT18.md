# Eighteenth audit (1.1.18, the fixes of the seventeenth, 2026-12-30)

A narrow round before 1.2.0 (`CLAUDE.md`, Conventions: "Round after round"): only what 1.1.18 changed. Scope:
`git diff audit-17 audit-18` at 176f294 (1.1.18) - the question about a shared folder gone as a whole (`docs/MOVES.md`, M9) and the
fixes of the seventeenth audit's M3, M4 and L4 -, and the unchanged code those changes meet.

Asked above all:
- can any order of answers to the new question end a share, or delete something for others, that nobody meant; can anything private
  go out; is anything held for good, pulled twice, or shown nowhere;
- a folder moved by its id, with those in it, and the room made for it under a free name;
- a starting point and its place in the log, read together - and any other place where the two come apart;
- what was not signed yet sent with the room's new epoch, and a delete made before the folder's document names the note;
- what the changes to the harness and to older scripts could hide.

And, asked for while this ran: other places that take the time of merely following someone else's word for the time of a change made
here. The place that raised it, `Folders.reconcile` (`known.updatedAt > entry.deletedAt`) with `FolderFiles.ts:246`, was known
already and is being fixed as 1.1.19; it is no finding here. M3 and M6 are its siblings.

Read most closely: `Moves.find`, `findFolders`, `answerFolder`, `carryOutFolder`, `deleteWhole`, `placesNow`; `Folders.layAt`,
`movedTo`, `moveWhole`, `staysAt`, `deletedWhole`, `findMovedFolders`, `checkStrays`, `notesToJoin`, `deleteEarly`;
`VaultSocket` (`rekey`, `ack`, `stall`, `applyFrame`, `preparePush`); `KeyRing.noteCrypto`; `AttachmentIndex.recordVersion` and
`AttachmentStore.cleanUp`; every use of `updatedAt` in the plugin.

Done in a worktree of its own (branch `audit-18-work`, made from 176f294). Nothing under `src/` was changed; 1.1.17's and 1.1.1's
sources were put in its place for single runs, to tell what is new from what was there, and taken out again. Every reproduction is a
script of its own, `scene.ts` what they share:

```
packages/plugin/scripts/audit18/*.mts   real devices (harness.mts) against an in-process server
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit18/<name>.mts [round]`, or all of them
with `node scripts/test-audit.mjs 18`. As in the audits before, each prints `FAIL` where the harm is done, and `EXPECTED SAFE`
names what a fixed build must do. Rounds named "for comparison" pass.

Status:
- **reproduced**: run, and the harm seen;
- **reasoned**: traced in the code, not run.

Attackers as in `docs/AUDIT11.md`; none was needed for anything here. Each finding names its class: **ordinary use**, **one
attacker alone**, or **several parties or timing**.

## What became of it (1.1.20, branch `fix/audit-18`, 2026-12-30)

All nine are fixed. The six medium ones are ordinary use, so the fixes are audited again (`CLAUDE.md`, Conventions), and with them
1.1.19's. The audited commit is tagged `audit-18` (176f294). The scripts failed on it as the audit ran them, pass now, and are
`npm run test:audit18`, in CI.

- **M1:** the place of a frame put off is kept (`putOff` in `VaultSocket`), and the place in the log never moves past it before it
  came again: not by a later frame, nor by this device's own change acknowledged. A new epoch ends the wait it answers. And a room
  gives up on a frame only when every request for its key was answered (`RoomCrypto.unanswered`): with the server's REST side away
  for longer, the same change was skipped after the fourth try. The link's page does the same.
- **M2:** `Moves.find` looks for such notes, files and folders first (`followCase`) and tells them as the rename that never came -
  a shared folder first, with what is in it, all in one change of the index. The other devices rename the *folder* then
  (`sync/folderCase.ts`): moved file by file into a folder of another case, on Windows and macOS each stayed in the old one, and
  the next start would have found the case "changed" back. How Obsidian itself renames a folder by its case is for a device to show.
- **M3:** an entry says since when it has its content (`AttachmentEntry.since`), and a version is as old as that. From before
  1.1.20 it does not say: such a version is kept, whatever its age. The windows that say when a file changed go by it, too.
- **M4:** `Moves.findDisplaced`: a shared folder at whose place nothing is as this device last had it, and most of which lies
  elsewhere, each at its place in the folder, is asked about as a whole. The files at its old place count as nobody's until then -
  no edit of its notes, not even while one is open. Its own place is offered last, "It is still here": a copy kept beside a folder
  that was changed looks the same.
- **M5:** where a folder asked about lay is kept over a restart (`asked:` in `folders.json`).
- **M6:** what is new in a folder is told by what was in it when the changes began (`Folders.batchHad`).
- **L1:** a folder remembers when the person said where it is (`VaultFolder.placedAt`). From then on nothing in it counts as having
  come with the share: notes and files are asked about, at once on the device that was answered on, and by the others only once
  half a minute passed. Sharing the folder with one more person, or through a link, takes along only what was in it.
- **L2:** every answer takes the mark off again.
- **L3:** a share that ends takes its question along: the note that carries on is held as the one before was, and the window asks
  about it. A file found is followed when it is renamed or deleted (`Moves.renamed`, `gone`); renamed back to its place, the question
  is answered. The half minute counts from the answer.

**Found while fixing, as old as the vault index, and fixed with them:** a note deleted on one device, and another one put in its
place - a new one of that name, or one moved there. A device that was away took the file it still had there, the deleted note's, for
the other note's: the deleted text was merged into the new note on every device, and a note moved there was made to say what the
deleted one had said. A delete made elsewhere is now carried out by whose file it is on this device (`DocStore.applyRemoteDelete`),
and a file that is still another note's is read into none (`isAnothers`). With both devices on and both steps made at once, as a
plugin does, the second note never reached the others: what comes to lie where a note was just deleted waits for that delete now
(`leavingPaths`). `another-one-in-its-place.mts`: seven of its eight rounds fail on the audited commit.

**And four orders a loaded machine showed**, three suites failing now and then while every check ran at once. Each was then made
certain in a script, `answered-late.mts`, and each fails on the audited commit, so none came with these fixes. Nothing is lost by any
of them; it waits for the next change, or a restart:
- **The server answers for one note later than a device waits for it** (`syncTimeoutMs`, five seconds), the connection standing: a
  note made there stayed there, empty for everyone else (round 1), and one made elsewhere did not come (round 2). Such a note is
  looked at again by itself once the answer is there (`DocStore.answeredInTime`).
- **A note renamed and written in at once** on one device kept its old text on another (round 3): its file still lay at the old place
  when the text was to be written. It is written once the rename is carried out (`followRename`).
- **A link typed to a note the people in the note lack** was not asked about when signing it took longer than the question waits
  (round 4). The question waits for the claim and the view now (`LinkClaims.askAbout`).

**The scripts:** three were written with the fixes, `another-one-in-its-place.mts`, `answered-late.mts` and
`answers-about-a-taken-place.mts` (each answer the window offers about M4). Round 3 of `while-the-window-is-open.mts` was changed: the harness leaves a decision to its device for two
seconds, and the script looked after five, when the other device may ask. It uses a longer time now, and fails on the audited commit
as before.

## Summary

No high finding, six medium and three low, all reproduced. None needs an attacker.

**The new question does what it was built for.** Three shared folders that exchanged their names, two in a folder that was renamed,
two devices that moved the same folder to different places and answered at once, a rename or a rollback on another device while the
window is open, a picture changed on both sides meanwhile: every folder ended where the person said, and every share held
(`orders-that-hold.mts`, which passes, keeps five of these scenes). What the four rounds before found with the answers about single
notes does not come back.

**What is left of it is at its edges.** M5: a restart between the answers about two folders takes the second question away, and the
seventeenth audit's M1 is back for that one. L1: the promise "you are asked about each of these" is not kept. L2 and L3: a failed
delete, and a window left open.

**M1 to M4 and M6 are older: all five behave the same in 1.1.17 and in 1.1.1, the version released.** They turned up beside what
1.1.18 changed, and the first four weigh more than anything in it:

- **M1:** a request for a key that fails once, and a person typing within the next two seconds: that device never gets the change it
  had no key for, nor anything the same writer adds later, and nothing says so. Everyone else is fine. It is the seventeenth audit's
  M4 from another side: a place in the log that claims what the document does not hold.
- **M2:** a folder or note renamed by its letters' case alone while Obsidian was closed becomes two notes that never meet again.
- **M3:** a file's earlier version is deleted on the server at the next trash pass when the file was renamed, by anybody, within ten
  minutes of being changed. No test could see it: the harness sets the ten minutes to none.
- **M4:** a folder renamed and another given its old name while Obsidian was closed: a note both had, a `README.md`, is sent to the
  wrong people before any window is answered.

By the rule (`CLAUDE.md`, "What starts another round") **another round is called for**: M1 and M2 stop the sync of a note, M3
loses data and M4 sends text to the wrong people, with nobody attacking. To weigh against that:
all four are as old as the release, so 1.2.0 makes nobody worse off by them, and M1 to M3 each have a small fix in one place. What 1.1.18 itself brought are M5, L1, L2 and L3; of these only M5 weighs in, and it needs two
shared folders, a name taken over and a restart between the answers.

| # | Severity | Class | Where | 1.1.17 / 1.1.1 too? | What | Status |
|---|---|---|---|---|---|---|
| M1 | medium | ordinary use, by timing | plugin, `VaultSocket`, `MUX.rekey` and `MUX.ack` | yes / yes | A change there was no key for at first is skipped for good once this device sends something of its own, and every later change of that writer with it | reproduced |
| M2 | medium | ordinary use | plugin, `Moves.find`, `DocStore`, `AttachmentStore` | yes / yes | Renamed by the letters' case alone while Obsidian was closed: every note becomes two, each device keeps its own | reproduced |
| M3 | medium | ordinary use | plugin, `AttachmentIndex.recordVersion`, `AttachmentStore.cleanUp`, `versionsOf` | yes / yes | A file renamed and then changed within ten minutes loses the version before, however long that stood | reproduced |
| M4 | medium | ordinary use, seldom | plugin, `Moves.find`, `findFolders`, the start's scan | yes / yes | A folder that took a shared one's old name while Obsidian was closed: a note of a name both have goes to the shared one's people | reproduced |
| M5 | medium | ordinary use, seldom | plugin, `Folders.movedTo`, `Moves.findFolders` | as audit 17's M1 | Of two shared folders asked about, one has to make room for the other; after a restart it is not asked about any more, and "keep here" for its notes ends its share | reproduced |
| M6 | medium | ordinary use, by timing | plugin, `Folders.findMovedFolders` | yes / yes | A note taken out of a shared folder while someone renames the rest: the share moves to the private folder it was put in | reproduced |
| L1 | low | ordinary use | plugin, `Folders.checkStrays`, `notesToJoin`; `MovesModal` | new | The private things in the place chosen are not asked about, and go out with the next share or link of the folder | reproduced |
| L2 | low | ordinary use, a server failing | plugin, `Folders.deletedWhole`, `saidGone` | new | "Deleted" failed once: until the next start, notes deleted in that folder come back | reproduced |
| L3 | low | ordinary use | plugin, `Moves`, `Folders.movedTo`, `deletedWhole`, `checkStrays` | new | The window left open: a share that ended cannot be answered about, a found folder renamed is lost sight of, and two devices ask the same | reproduced |

---

## Medium

### M1 - a change there was no key for yet is skipped for good once this device writes something itself

- **Class:** ordinary use, by timing: a request that fails once, and typing within two seconds.
- **1.1.17, 1.1.1:** the same.
- **Where:** `packages/plugin/src/sync/VaultSocket.ts:899-902` (`MUX.rekey`), `:867-873` (`MUX.ack`), `:1047` (`applyFrame`),
  `:993-1003` (`stall`).
- **How:** the first change under a new epoch needs a key the device asks the server for. Not had, the frame is put off: `stalled`
  is set, the room asked for again two seconds later, and `applyFrame` takes nothing meanwhile, so that nothing moves the place in
  the log past it. The device goes on sending, though. Its push, still under the old epoch, is answered with `rekey`. That sets
  `stalls` back and asks for the room again at once - but not `stalled`, which only the timer clears: what the server sends now is
  dropped by the first line of `applyFrame`. `caughtUp` follows, the push goes out under the new epoch, and its `ack` sets
  `cursor.lastSeq` to its own place. "Everything the server sent before this acknowledgement has been applied", says the comment
  there; it was dropped. When the timer fires, the room is asked for from behind the frame.
- **Impact:** the change is missing on that device for good. Every later change of the same writer builds on it, so Yjs keeps them
  back too: nothing that person writes in the note arrives any more, over restarts as well. The cloud says synced. What this device
  writes reaches everyone, so nobody else notices either. In a shared folder's document it is the folder's new notes, renames and
  deletes. And if it is the owner's device, the starting point it makes for the next person claims the change as well
  (`DocHandle.startingState`, audit 17, M4). A new epoch comes with every person or link removed, every change of a role, every
  share without history.
- **Reproduction:** `change-skipped-after-a-failed-key.mts`: the owner revokes one member and writes; the other member's requests
  for keys fail for half a second, and they type. Round 1 (no failure) and 2 (a failure, nothing typed) pass.
- **Fix direction:** `rekey` ends the stall it answers: `stalled` false and its timer cleared before `subscribe`. And `ack` never
  moves the place in the log while the room is `stalled`; its own frame, come back later, changes nothing. The second alone
  suffices and holds whatever else stalls a room: tried (`seq > cursor.lastSeq && !registration.stalled`), the script passes.

### M2 - renamed by the letters' case alone while Obsidian was closed, a note becomes two that never meet

- **Class:** ordinary use. `Notes` made `notes` in the file manager, by a cloud client or by git.
- **1.1.17, 1.1.1:** the same.
- **Where:** `packages/plugin/src/sync/Moves.ts:253` (`holds`), and the start's scan with `VaultIndex.docIdForPath`; for what follows
  `DocStore.ts:2016` (`clashes`) and `AttachmentStore.ts:235`.
- **How:** two ways of comparing names meet. `Moves.find` asks `vaultHolds`, which does not look at the case: the note's file is there,
  nothing is gone, nothing asked. The scan asks by the letters: no note has `notes/a.md`, so it is a new one, seeded from the file.
  Now the index has two live notes with one name but for the case, and `clashes` keeps each device from creating the other's.
- **Impact:** what is written on one device never reaches the other, for every note and file of the folder; in a shared folder, nobody
  hears anything from that device any more, and it hears nothing (round 4). The cloud says synced. For a note, a notice says that
  "Notes/a.md" is not created on this device because of "notes/a.md" and to "rename one of them": done, there are two notes for good.
  For a folder that is one notice per note, on every device and at every start. For a file only the log has it.
- **Reproduction:** `letters-case-while-closed.mts`, rounds 2 (a private folder), 3 (one note) and 4 (a shared folder); round 1,
  renamed to another word, passes.
- **Fix direction:** a note or file whose place is held by a file of the same `pathKey` that no other note has, and by none with its
  exact letters, is that file: renamed, without a question - before the scan, where `Moves.find` skips it now. The other devices
  follow as they do when it is renamed with Obsidian open.

### M3 - a file renamed and then changed loses the version before it

- **Class:** ordinary use.
- **1.1.17, 1.1.1:** the same.
- **Where:** `packages/plugin/src/sync/AttachmentIndex.ts:349-350` (`recordVersion`: `since: entry.updatedAt`), `:524` (`rename`),
  `:541` (`revive`); `AttachmentStore.ts:1968` (`versionsOf`) and `:2178` (`cleanUp`); ten minutes in `main.ts:128`.
- **How:** a version that was a file's for less than ten minutes is left out of the version history and its content purged, on
  purpose: a canvas is saved every few seconds. How long it stood is `at - since`, and `since` is when the entry was last *written*.
  A rename writes it, whoever made it: the person, a folder that moves with everything in it, another device, someone else in a shared
  folder; so does bringing the file back from the trash. A sibling of the fault in `Folders.reconcile`: the time of following
  something, taken for that of a change.
- **Impact:** a picture kept for a year, renamed and then cropped, or a shared folder moved by someone and a drawing in it changed
  after: the version of that year is not in "Version history", and the next trash pass has the server delete it. `docs/PHASE4.md`
  promises it for the retention, and invariant 23 counts on it: "the blob is the backup". It is the only copy, and gone without a
  word. The server keeps a blob for ten minutes after its last upload, which is long past.
- **Not seen by any suite:** `minVersionAgeMs` is 0 in `harness.mts:975`.
- **Reproduction:** `version-of-a-renamed-file.mts`, with four seconds in place of the ten minutes: rounds 2 (renamed by the person)
  and 3 (moved by someone else in a shared folder); round 1, not moved, passes.
- **Fix direction:** the entry says since when it has its *content* (a field of its own, set where `hash` changes, as `saved` is for a
  canvas), and `recordVersion` takes that. An entry without it, from an earlier version, counts as old enough: rather a version too
  many. The harness gets a suite, or one round, with the real rule.

### M4 - a folder that takes a shared one's old name while Obsidian is closed: a note of a name both have goes to the wrong people

- **Class:** ordinary use, seldom: "Team" becomes "Team 2025", a new "Team" takes its place, and both have a `README.md`.
- **1.1.17, 1.1.1:** the same crossing (round 2 was run on both). The question that names the wrong place is 1.1.18's.
- **Where:** `packages/plugin/src/sync/Moves.ts:320-331` (`items.length === had.length`), `:351` (the candidates left out), and the
  start's scan (`DocStore.reconcileFile`).
- **How:** at the shared folder's old place lies a file of the same name as one of its notes, the other folder's. For Mycel that is
  the note, changed while Obsidian was closed: an edit, sent at the start. And as one of its notes is "there", the folder is not gone
  as a whole: it is asked about note by note. Of two shared folders, the one that took the name is then told as found where the
  *other* one is, by the one name they share, or nowhere; its true place is left out because a shared folder still lies there.
- **Impact:** what was written for one folder's people, or for nobody, is sent to the other's, before any window is answered: in round
  3 a private `README.md` to the people of the shared folder. The note's own text is replaced for them; it is in the history, and on
  the owner's device at the new place. This is what audit 17's M3 was rated for, by another way.
- **Reproduction:** `a-name-both-folders-have.mts`, rounds 2 (two shared folders) and 3 (a private one takes the name); round 1, no
  name in both, passes.
- **Fix direction:** a folder most of whose notes are gone, and found together elsewhere, is asked about as a whole though a file of a
  note's name lies at its old place - above all when the same name lies in the place found as well. Until it is answered, those files
  are held like the candidates: neither taken for an edit nor for a note of their own. Then `movedTo` as now; what lies at the old
  place is new.

### M5 - the shared folder that made room for another is not asked about any more after a restart

- **Class:** ordinary use, seldom. Audit 17's M3 with "Later" in between: two shared folders renamed while Obsidian was closed, one to
  the other's old name.
- **1.1.17, 1.1.1:** they had audit 17's M1 and M3 here. The way it happens is new.
- **Where:** `packages/plugin/src/share/Folders.ts:578-581` (`movedTo`), `:554-558` (`layAt`); `Moves.ts:317-331`.
- **How:** "Team" is said to be at "Crew", where the record of the shared "Crew" still is. That one makes room: its record goes to
  "Crew 2", and where it lay here is forgotten (`setFolderPlace(..., undefined)`). As long as this run lasts, its own question stands.
  At the next start `layAt` says "Crew 2"; the notes' recorded places are below "Crew"; none counts as having lain in the folder, so
  it is not lost, and not asked about. Its notes are, one by one, as `Crew 2/Anna.md`. Nothing holds the folder any more: a note
  somebody added is pulled to "Crew 2", which is a folder then, and every "keep this device's place" takes a note out of it.
- **Impact:** with a note added in between (round 3) the share of every note answered about ends: the people in it get copies of
  their own, and nothing either side writes reaches the other. The owner hears "moved out", per note. Without one (round 2) the
  notes stay shared, but the folder's record is at a place where nothing is: a note added at its true place reaches
  nobody in the share.
- **Reproduction:** `folder-asked-again-after-a-restart.mts`, rounds 2 and 3; round 1, both answered in one go, passes.
- **Fix direction:** what made room is remembered as still to be asked about, over a restart: `folders.json` keeps where it lay (its
  old place, with a mark that another took it) rather than nothing, and `findFolders` counts what the state has below *that*.

### M6 - a note taken out of a shared folder while someone renames the rest takes the share along

- **Class:** ordinary use, by timing: within the two seconds a move settles in.
- **1.1.17, 1.1.1:** the same.
- **Where:** `packages/plugin/src/share/Folders.ts:1347` (`entry.updatedAt < this.batchStart`).
- **How:** whether the folder moved, or only some notes left it, is told by what stayed. What came into it since the changes began is
  not to count, and is told by when its index entry was written. A device of the account that follows a rename made by someone else in
  the folder writes the entry anew as well. Every note left in the folder touched like that - the one other note of a small folder,
  or all of them in a subfolder somebody renames - counts as not having stayed, and the folder as moved to where the one note went.
- **Impact:** the owner takes a note out to have it alone. Instead the folder it went to is the shared one, on all devices; the note
  is still everybody's, and what is written beside it goes to them: in the script a diary. Nobody is told. The place must have held
  nothing else (`othersIn`).
- **Reproduction:** `taken-out-while-someone-renames.mts`, round 2; round 1, nobody else doing anything, passes.
- **Fix direction:** what is new in the folder is told by when this device first knew the note in it (as `arrived` does for what is
  made here), not by when its entry was written.

## Low

### L1 - the private things in the place chosen are not asked about, and go out with the next share

- **Class:** ordinary use. New with the question.
- **Where:** `packages/plugin/src/share/Folders.ts:1014-1016` (`before`), `:1039-1047` (files, only when the folder's document opens),
  `:2090-2099` (`notesToJoin`); the words in `history/MovesModal.ts:304`.
- **How:** the window names how many things in the folder found are not shared, and says: "Chosen as the shared folder, what you add
  here later is shared, and you are asked about each of these." `checkStrays` leaves out whatever was last written before the folder
  was shared: that went in with the share then. Here it did not; it lay elsewhere. So nothing older than the share is asked about, on
  no device, at no start. `share` and `makeLink` take everything of this vault's in the folder along.
- **Impact:** nothing goes out by the answer. But shared with one more person, or through a link, later, the private things reach that
  person *and* everyone who was in it before. The dialog says then that everything in the folder is shared, and how many notes it
  is, which is why this is low; whoever remembers the window expects to have been asked.
- **Reproduction:** `private-things-in-the-place-chosen.mts`.
- **Fix direction:** `movedTo` asks about what lies in the place itself, or records with the folder the time it got there, which
  `before` then goes by instead of `sharedAt`. Until something is answered, `notesToJoin` leaves it out.

### L2 - "Deleted" that failed once: notes deleted in the folder come back until the next start

- **Class:** ordinary use, with a server that fails for a moment. New.
- **Where:** `packages/plugin/src/share/Folders.ts:623-632` (`deletedWhole`), `:1268` (`saidGone` in the weighing).
- **How:** `saidGone` keeps the notes' deletes from being taken for ones meant for everyone, and stays set when the server fails at the
  end, for the retry. The person may answer otherwise: "Bring it back". Nothing takes it off then.
- **Impact:** every note deleted in that folder from then on, one at a time and on purpose, is taken for part of the folder going: the
  folder's document never hears of it, and after half a minute the note is back on every device. A restart ends it. Nothing is lost.
- **Reproduction:** `delete-that-failed.mts`, round 2; round 1 passes.
- **Fix direction:** `movedTo` and `staysAt` take it off, as they take the folder off `missing`.

### L3 - what goes on while the window is left open

- **Class:** ordinary use. New for a folder as a whole; the second is as old as `Moves` for a single note.
- **Where:** `packages/plugin/src/share/Folders.ts:571` and `:624`, `:1030` (`undecided` by `updatedAt`); `Moves` has no part in a
  rename or in a share that ends.
- **How and impact**, each a round of `while-the-window-is-open.mts`:
  1. **The share ends while a member is asked.** "It is here now" is refused with "it is no longer shared", "Deleted" with "the server
     cannot be reached. Try again once it can", which is wrong and stays so. Every note is there twice: the fork made at the old
     place, and the files found, held until a restart takes them in as further notes.
  2. **The folder found is renamed in Obsidian before the answer.** Its files are taken in as new private notes, so the other device
     has all of them twice; what is written at the new place no longer reaches anybody in the share. The card finds "Team A is no
     longer there", and after a restart says that nothing was found and that the folder was most likely deleted. "Deleted" then ends
     the share of a folder that was only renamed.
  3. **Private notes newer than the share in the place chosen** are asked about on both devices of the account at once: `checkStrays`
     leaves them to one device for half a minute counted from when the note was written, and that is long ago. Answered on both, the
     note was taken in once in the one run tried.
- **Fix direction:** a share that ended takes its question along, its found files becoming the notes the fork is made of; a rename of
  a candidate, or of a folder on its way, is followed in the open questions; the half minute counts from when the folder came there.

## Notes

- **The siblings asked for.** Every use of `updatedAt`, `deletedAt`, `sharedAt` and `since` in the plugin was looked at. Besides the
  known one and its counterpart for files, these take following for a change: `recordVersion` (M3), `findMovedFolders` (M6), and, only shown to
  the person, the times of files in the joining window and in the window of moves (`Joining.ts:624`, `Moves.ts:194`): "changed there
  at" is when the file was last renamed or its folder moved. The person decides by it which version is newer, so it should be the
  content's time, as M3's fix would give. `checkStrays` errs the other way (L1, L3): a time from before, for something that came to
  lie there now. `undecided(known.deletedAt)` can name a delete that was only followed, which delays bringing a note back by half a
  minute and no more. A canvas's `savedTime` falls back to it only for entries of before 1.1.12.
- **Other places where a state and its place in the log are read apart:** none beside the four mended. The compactor counts exactly the
  frames it folded; a fork and *Replace all keys* work on the server's log; `FileState.seq` is written only when caught up with
  nothing unsent. A note rotated has to name the head the server has, or is refused and made again. A state holding what is not in the
  log yet is harmless: the frame comes again and changes nothing. M1 is the one way left to a place that claims too much.
- **What waits unsigned is sent at the new epoch:** no loop without a pause was found with a server that keeps to the protocol. `rekey`
  can cut short the wait after `full` once; the server says `full` again and the wait starts anew. A server that answers every push
  with `rekey` has the device push without a pause: it could always keep a device busy.
- **A delete made early** (`deleteEarly`) lives in memory: Obsidian closed within that second, the note comes back once, which is the
  safe side. Undoing it brings note and file back everywhere. No way was found for it to reach a note that came back or was made anew:
  an id once used is never taken again, and the vault's tombstone is asked.
- **Two buttons of one card** can be pressed while an answer is carried out: `busy` greys out only the one pressed. Reasoned; the second
  answer finds the question gone, or the folder no longer missing.

## What became of each fix examined

| Finding of audit 17 | Holds? |
|---|---|
| M1 - moved while closed, its old place a folder again | Yes, asked about as a whole and held until then, with a note added, brought back, or on two devices. After a restart between two folders' answers it is back for one of them (M5) |
| M2 - "Deleted" for one note ends the share | Yes: nothing is concluded from a note's answer, in any order tried, for a note or a file, by the owner or a member |
| M3 - two shared folders become one | Yes: two, three exchanging names, and two inside a folder renamed each end where the person said. Not when both have a note of one name (M4) |
| M4 - a starting point behind its place in the log | Yes, in all four places, and no fifth was found. A device that skipped a change by M1 still makes such a starting point |
| L1 - "They stay shared" | Yes: the notice is gone, the window says what else lies there. That each of it is asked about is not so (L1 here) |
| L2 - a private folder begun while closed becomes the shared one | Yes, unless it is chosen |
| L3 - a member's copy moved while closed | Yes, asked about as the owner's is. Not when the share ends meanwhile (L3 here) |
| L4 - a delete a moment after sharing comes back | The delay and the early delete: yes. Round 3 of its script still fails on a slow machine by the fault known and being fixed as 1.1.19 |

**The harness and the older scripts:** `folderAnswer` leaves the window open unless a test says otherwise, and hides nothing. The
scripts of audits 16 and 17 answer the folder's question first now; where nothing was found they say "Ask about each note" before
"Deleted", so none of them presses "Deleted" on the folder's own card - `test:moves` does, once for the owner and once for a member,
with a server that answers. `folderDecideMs` is still 2 s in every suite but one script, against 30 on a device: what depends on the
order of a delete's two rooms is seen less often there than it happens. And `minVersionAgeMs: 0` hid M3.

## Regression check

Run on 1.1.18, one after another: `test:moves` and `test:audit16` pass. Of `test:audit17` seven of eight scripts pass; round 3 of
`delete-comes-back.mts` failed ("the note deleted is gone"), the known fault. The machine ran a second script beside it, as slow as
CI's. The other suites were not run: nothing under `src/` was changed.

## Not reached

- Obsidian itself: whether a folder renamed by its case alone reaches the plugin at the start as the fake vault has it - `getFiles` with
  the new letters - is assumed; the window on screen; IndexedDB.
- A shared folder inside another one's place, which only a member can arrange by moving their copy.
- The backup server, the links' page beyond `VaultSocket`, which it shares with the plugin (M1 therefore meets a guest who may edit as
  well), and *Replace all keys*: unchanged since audit 17, read only where state and log meet.
