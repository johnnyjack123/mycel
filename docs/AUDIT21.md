# Twenty-first audit (1.1.22, the fixes of the twentieth, 2026-12-30)

A narrow round before 1.2.0 (`CLAUDE.md`, Conventions: "Round after round"): only what changed since the twentieth. Scope:
`git diff audit-20 audit-21` at 8dbb971 (1.1.22), two commits - what was added to 1.1.21 after the twentieth audit's commit (a folder
or note shared a second time, 33e7abc) and the fixes of the twentieth's six findings (8dbb971) -, and the unchanged code those meet.

Asked above all: what these changes may have broken for ordinary use. A note or file that waits or is held for good, silently; a file
trashed, overwritten or merged that should not be; text that reaches people it should not. In eight questions:
1. shared a second time (`Folders.givenAgain`, `carriedOn`, `Sharing.carryOn`, `mayRead`);
2. files let go with their share (`Folders.letFilesGo`, `SharedFiles.letGo`, `AttachmentIndex.letGoOfNotes`);
3. a name given up (`untold`, `givesUp`, `placeIn`, `untilTold`; `AttachmentStore.syncLocal`'s `event`);
4. new in a folder that does not know it (`gather`, `madeIn`, `tellNew`, `tellForgotten`);
5. what lies at a place asked about (`Moves.isAnothers`, `fromHand`, `returned`, `isBack`, `putFolderBack`, `asLast`, `waitsAt`);
6. nothing asked about follows a rename (`heldMoves` in `followRenames` and `followOne`);
7. files followed into excluded folders;
8. `StuckDeletes.tryAgain`.

Read: the whole diff, and around it `Folders.ts`, `Moves.ts`, `VaultIndex.ts`, `Sharing.ts` and `FolderFiles.ts`, and of `DocStore.ts`,
`AttachmentStore.ts`, `AttachmentIndex.ts`, `FolderIndex.ts`, `SharedFiles.ts`, `StateStore.ts`, `KeyRing.ts` and the server's routes
what the diff touches or calls.

Done in a worktree of its own (branch `audit-21-work`, made from 8dbb971). Nothing under `src/` was changed. The sources of the
twentieth audit's commit (`audit-20`), of 1.1.20 (`audit-19`) and of 1.1.1, the version released, were laid out in the temp folder,
and the findings' scripts were run on them too, to tell what is new from what was there. Every reproduction is a script of its own,
`scene.ts` what they share:

```
packages/plugin/scripts/audit21/*.mts   real devices (harness.mts) against an in-process server
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit21/<name>.mts [round]`, or all of them with
`node scripts/test-audit.mjs 21`. As in the audits before, each prints `FAIL` where the harm is done, and `EXPECTED` or `EXPECTED
SAFE` names what a fixed build must do. Six pass and are what was looked at and found sound: `next-to-the-exclusions.mts`,
`shared-again.mts`, `renamed-elsewhere-while-asked.mts`, `folder-back-in-part.mts`, `files-of-an-ended-share.mts` and
`an-empty-note-and-a-restart.mts`. In `told-to-its-folder.mts` rounds 1 to 3, 5 and 6 pass, and 4, 7 and 8 are O3 and O4.

Status:
- **reproduced**: run, and the harm seen;
- **reasoned**: traced in the code, not run;
- **suspected**: a doubt neither run nor traced to its end.

Attackers as in `docs/AUDIT11.md` (a malicious server, a contact, a member of a shared folder, someone with a link); none was needed
for anything here. Each finding names its class: **ordinary use**, **one attacker alone**, or **several parties or timing**.

## What became of it (1.1.23, branch `fix/audit-21`, 2026-12-30)

All six are fixed, and of the older five O1, O2 and O3. O4 and O5 are accepted, below. The audited commit is tagged `audit-21`
(8dbb971). The scripts are `npm run test:audit21`, in CI.

**What an excluded folder is, decided with M1 and M2:** where a note or file lies travels into one, within one and out of one; what
is in it, and a delete there, is each device's own.

- **M1:** what a person does at a path in an excluded folder is about a note or file of the account only where this device's own
  record has it there (`lyingAt`, `movedTo`, `isAnothers`, in both stores). What is archived elsewhere under a name something of this
  device's has goes beside that one and is let go of (`archiveBeside`); one archived *here* under a name another device has in its
  archive gets a free one everywhere (`nameAt`). What was deleted there with Obsidian closed is let go of at the start
  (`forgetArchived`).
- **M2:** a delete there lets go of this device's record and says nothing to anybody else (`onDelete`). So does the delete of a
  leftover whose note or file is archived already, and that of a shared folder lying in an excluded one (`Folders.goneFolders`).
  Taken out of the folder on another device, it is here again. What is written in there is sent once it is moved out.
- **L1, L2:** as the audit proposed (`Folders.reconcile`, `onLocalFile`).
- **L3:** what lies where another one was renamed to, or where that one's old name was given again, is nobody's before the answer,
  whoever has the notes (`Moves.renamedInto`). `private-note-in-the-place-asked-about.mts` answers by the place now: the window
  offers the file at the old place as well, as it does before the restart.
- **L4:** both go through the deleted ones too.
- **O1:** for someone else's note that this vault has in no folder the server's word is not needed: it is written under the key its
  owner sealed for it, and only under that (`KeyRing.onItsOwn`, `givenKey`). Where this device ever took the folder's key for an epoch,
  nothing is written under it. The folder's floor counts as before.
- **O2, O3:** a file the folder knows as taken out by its owner is no stray for the people who keep it; a file an event told of stays
  made here until it is taken in (`madeHere`).

**Accepted:**
- **O4** (made on one device while the folder is renamed on another): nothing is lost, the owner has it on every device, and dragging
  it into the folder puts it where it belongs. Told from the vault index alone, what lies at a shared folder's old place could as well
  be a private folder made there since, which must never go to its people (audit 18, M4). The two scripts say `KNOWN` there.
- **O5** (`importFrames`): nothing is lost, and the next connection brings it.

**Written with the fixes:** `more-about-the-exclusions.mts` (seven rounds), `exclusion-taken-back.mts` and `on-its-own-and-a-lying-server.mts` (the server ties a
note given on its own to a folder whose key someone else holds: nothing of it opens with that key).

**What follows** (the user, 2026-12-30): one more small round, of the exclusions (M1, M2) and of the key (O1). After it 1.2.0 is
made ready, whatever rare it still finds; only what loses data for good, stops the sync or shows a note to someone it is not for is
fixed before.

## Summary

No high finding, two medium and four low in what this round was to look at, all reproduced; five things as old as 1.1.1 that came up
beside it, one of them medium. None needs an attacker.

**Two came with this diff** (M2 for files, L1). **Four are what its fixes leave open:** M1 of the twentieth audit's M3, L2 of its M4, L3
of its L2, and L4 of the files let go with their share. What they have in common:
- **M1 and M2** are one thing. A file now goes into an excluded folder as a note does, and there it is still tied to the account's
  entry: deleted there, it is deleted for every device. And where its place in there is taken it does not go, and everything the
  twentieth audit's M3 described is back, for notes too.
- **L1** is the price of taking in what is given a second time: the answer is asked for note by note, and what became of the note
  while the others were asked for is not looked at again.
- **L2 and L3** are fixes that cover the case the audit had shown and not its neighbour: another order of Obsidian's events, a note
  nobody else has.

By the rule (`CLAUDE.md`, "What starts another round") **another round is called for**, by the letter: M1 and M2 put files into the
trash of devices where nobody deleted them, with nobody attacking. They can be brought back from Mycel's trash for as long as deleted
files are kept, nothing is overwritten and nothing reaches other people. Both have one fix, in one place of each store, and that fix is
all that round would have to read. 1.2.0 should not go out with M1: it is worse than the released 1.1.1 there.

O1 is no matter of this diff, and as old as 1.1.1. But it is a note that never syncs back from the person it is shared with, in a
thing the design names as decided (E6); it deserves its fix, or a line in the acceptances, before 1.2.0.

| # | Severity | Class | Where | 1.1.1 too? | Brought by this diff? | What | Status |
|---|---|---|---|---|---|---|---|
| M1 | medium | ordinary use, seldom | plugin, `onDelete`, `onRename`, `followRenames` in both stores | partly | no: 1.1.21's, left open by the fix | A note or picture moved into an excluded folder where another device has one of that name of its own: that device's leftover, or its own file, deleted or renamed does the same to the archived one | reproduced |
| M2 | medium | ordinary use | plugin, `onDelete`, `onDeleteFolder` in both stores | notes yes, files moved in no | for files, yes | Deleting something in an excluded folder deletes it on every device | reproduced |
| L1 | low | ordinary use, by timing | plugin, `Folders.reconcile`, `givenAgain` | no (the folder stayed empty) | yes | A folder given again to a person with two devices on: its notes are called `A 2.md` there for good | reproduced |
| L2 | low | ordinary use, by the order of events | plugin, `Folders.onLocalFile` | partly | no, left open by the fix | A picture made in a shared folder, and the folder renamed at once: the person is asked about their own picture as if moved in, and put off, nobody else gets it | reproduced |
| L3 | low | ordinary use, seldom | plugin, `Moves.findDisplaced` | yes | no, left open by the fix | The twentieth audit's L2 for a note nobody else has: after a restart it is "most likely deleted", and its text goes into the other note | reproduced |
| L4 | low | ordinary use, seldom | plugin, `Folders.letFilesGo`, `AttachmentIndex.letGoOfNotes` | yes | no, left open by the fix | A picture of an ended share brought back from the trash is still tied to it: given the share again, what the person made of it replaces the owner's | reproduced |
| O1 | medium, old | ordinary use | plugin, `KeyRing.tieAgrees` | yes | no | A note of a shared folder shared on its own with someone else: nothing they write ever leaves their device | reproduced |
| O2-O5 | low, old | see there | | yes | no | see "Older than this diff" | reproduced |

---

## Medium

### M1 - a name taken in an excluded folder: the leftover is still the archived one's

**Class:** ordinary use, seldom. **Where:** `packages/plugin/src/sync/AttachmentStore.ts:1397` (`followRenames`), `:1496`
(`followOne`: "which is taken here"), `:740` (`lyingAt`), `:1143` (`onRename`), `:1185` (`onDelete`); `DocStore.ts:1227`
(`lyingAt`), `:1876` (`onDelete`), `:1825` (`onRename`). Invariants 13, 23 and 24.

**How.** `Archive/**` is excluded, so what lies in there is each device's own. Windows has a `Photo.png` and a `Note.md` in it that no
other device ever saw - an archive of its own, or a copy made there by hand. On the Mac, a picture and a note of those names are
moved into the archive. Since 1.1.22 a file follows into an excluded folder as a note does, *where its place is free*. Here it is
not: `renameInRounds` skips it, `followOne` says in the log "renamed elsewhere to ..., which is taken here" and nobody else hears of it, and
the old one stays at its old place, known as the archived one's. That is where the twentieth audit's M3 began.

- **Round 1:** the person deletes the leftovers on Windows. Both archived ones go to the trash on the Mac.
- **Round 2:** the person deletes *their own two* in the archive on Windows, which never synced. `onDelete` asks what the index has at
  that path: the Mac's. Both go to the trash on the Mac. And `Note.md` stays on Windows alone, belonging to nothing.
- **Round 3:** the leftovers renamed on Windows: the archived ones leave the archive on the Mac.
- **Round 4:** a new picture and a new note made under the old names on the Mac never reach Windows. The place is another's, for good.

| | 1.1.22 | 1.1.21 (`audit-20`) | 1.1.20 | 1.1.1 |
|---|---|---|---|---|
| rounds 1 and 3, note and picture | harm | harm | right | right |
| round 2, note and picture | harm | harm | harm | harm |
| round 4, the picture | missing | missing | missing | right |
| round 4, the note | missing | missing | missing | missing |

**Impact.** As the twentieth's M3: an archived note or picture is in the trash of a device where nobody deleted it, and an archive is
where people look seldom; once the time deleted files are kept is over, it is gone. A new note under an old name missing on one device
for good, without a word.

**Reproduction:** `name-taken-in-an-excluded-folder.mts`, rounds 1 to 4.

**Fix direction.** With M2: what this device has in an excluded folder is nobody's but its own.
- What cannot go to its place in an excluded folder because something lies there goes there under a free name (as `makeWay` and
  `KeptNames` do already), and its state is let go of with it. Nothing is left behind at the old place then.
- An event about a path in an excluded folder is that file's only when this device's state has it there (`state.docAt`,
  `state.attachmentAt`), never by the index alone: round 2.

### M2 - deleting something in an excluded folder deletes it on every device

**Class:** ordinary use. **Where:** `packages/plugin/src/sync/AttachmentStore.ts:1185` (`onDelete`), `:1239` (`onDeleteFolder`);
`DocStore.ts:1876`, `:1940`. None of them asks `isExcluded`. **1.1.1:** for notes, and for what lay in the folder before it was
excluded, the same. For a picture moved into the folder afterwards 1.1.1 and `audit-20` are right: **this diff brought that** -
until 1.1.21 the picture never came into the other device's archive and could not be deleted there. Invariant 24's reason, and
`docs/PHASE4.md` ("nothing of it syncs from then on").

**How.** `Archive/**` is excluded - it is the example in the settings' own field. `Photo.png` is moved into it on the Mac, and goes there
on Windows too. On Windows, a laptop with a small disk, the person empties the archive: the settings list what is in it under "Files
that stay on this device", with "They reach none of your other devices". The picture's entry is live, at `Archive/Photo.png`,
and `onDelete` marks it deleted. The Mac carries that out: `Archive/Photo.png` is unchanged since it was agreed on, so it goes to the
trash. The same with the whole folder deleted (round 3), and with notes and files that lay in there when the exclusion was made
(round 2).

The other way round it is as the text says: a picture *changed* in the archive changes nowhere else, and one new in it goes nowhere.
Only the delete and the rename travel.

**Impact.** As in M1, and it takes less: no name has to be taken. Restorable from Mycel's trash for as long as that is kept.

**Reproduction:** `deleted-in-an-excluded-folder.mts`, rounds 1 to 3.

**Fix direction.** A delete at an excluded path lets go of this device's state and leaves the entry as it is. The other devices keep
theirs. Nothing brings it back here: `pullMissing`, `pull` and `Moves` leave excluded paths alone. A rename *within* excluded folders
the same; one out of it is told as today. If a delete there is meant to travel, `docs/PHASE4.md`, the settings' text and the README
have to say so - but then M1 is left, whose files never belonged to the account at all.

`next-to-the-exclusions.mts` has what has to go on working: out of the folder again, a picture changed and moved at once, exclusions
that reach one device later, a name taken in the folder and freed, a picture of a shared folder and one of a shared note moved in.

## Low

### L1 - given again to two devices, the notes are called `A 2.md` for good

**Class:** ordinary use, by timing. **Where:** `packages/plugin/src/share/Folders.ts:950` (`reconcile`: `!known || back.has(docId)`),
`:1048` (`givenAgain`). **1.1.1 and `audit-20`:** no; the folder given again stayed empty there, which 33e7abc is the fix of.
Invariant 5's reason (one thing, one place), not its letter.

**How.** The share of `Plans` with Mac and Windows of one person ends, and begins again. Both devices are on. Each asks the server for
every note of the folder whether it may be read again, one after the other, and takes all of them in after the last answer. The one
that is through first takes them in, and its index reaches the other while that one is still asking. For the other, `back` still
names the notes, so `adopt` takes each in once more, `freePlace(target)` finds the name taken - by the note itself - and it becomes
`A 2.md`, for every device of the person. With answers of 30 and 200 ms one of six notes, with 100 and 120 ms five of six. A note
the owner takes out and puts back comes in beside the copy kept, as `A 2.md`, which is meant; one of six came as `A 3.md` (round 3).

**Impact.** Nothing is lost, and the texts are right. But a note that lies here under another name than the folder's counts as put
elsewhere: later renames in the folder are not followed, the names differ from everyone else's, and `[[A]]` opens the old copy kept
from the first share, which looks the same and syncs with nobody.

**Reproduction:** `given-again-on-two-devices.mts`, rounds 1 to 3; round 4, a note moved elsewhere meanwhile, passes.

**Fix direction.** The answer says what may be taken in, the index says at that moment whether it still is to be:
`!known || (back.has(docId) && known.forkedTo)`.

### L2 - a new picture and its shared folder renamed at once: asked about as moved in

**Class:** ordinary use, by the order of events. **Where:** `packages/plugin/src/share/Folders.ts:1329` (`onLocalFile`), `:1354`
(`askedEarly`). **1.1.1:** the writer's round fails there too, the owner's passes. **`audit-20`:** both fail. Invariant 29.

**How.** A picture of a shared folder is thrown away, a new one saved under its name, and the folder renamed before that settled. The
twentieth audit's M4 for files is fixed by `madeIn`, which survives `gather` - when Obsidian reports the files of the folder first. When
it reports the folder first, the record has moved by the time the file's event comes: `placeOf(change.from)` is null, `placeOf(change.to)`
the folder, and `onLocalFile` asks at once, as about a file moved in from outside. It never looks at `madeIn`. Which comes first
Obsidian does not say; the harness can do both.

**Impact.** A window about a picture the person just made, with a sentence that is not true ("goes to everyone in it"). *Share* is
right. Put off or answered *keep it mine*, the picture is with nobody else, and the note that shows it shows nothing there.

**Reproduction:** `new-file-and-the-folder-renamed.mts`, rounds 1 (the owner) and 2 (a writer). Rounds 3 and 4, the files told first,
pass.

**Fix direction.** No early question for a file whose pending change has `madeIn`. Notes are asked about in `askEarly`, which looks at
`entry.folder`: set for a note from the start, so they are safe.

### L3 - the twentieth audit's L2 is open for what nobody else has

**Class:** ordinary use, seldom. **Where:** `packages/plugin/src/sync/Moves.ts:506` (`findDisplaced`), `:567` (`sharedAlone`), `:326`
(`keepDisplaced`). **1.1.1:** the same, all checks. Invariant 13.

**How.** `Plan.md` was moved to `Old/` with Obsidian closed, and is asked about. `Diary.md` is renamed to `Plan.md` in Obsidian
meanwhile and waits, rightly. Nothing is answered, and Obsidian is started again. `waitsAt` of the diary was kept - but whether a file at
a place is another one's is asked only of notes and files that are shared (`sharedAlone`, and those in shared folders), and what was
held as `displaced` is let go of for every other (`keepDisplaced`). Plan and diary are the person's own: `Plan.md` is there, so
nothing is asked about the plan any more, and its file is read as the plan's.

- The window says of `Diary.md` that it was most likely deleted. That is the sentence the L2 was about.
- Before anything is answered, the diary's text is the plan's on every device, `Old/Plan.md` a note of its own, the diary itself
  still at its old name on the others. No text is lost; histories and ids are mixed.
- With a new `Diary.md` made at the name that became free (`the-name-it-left-given-again.mts`), no question is left at all and three
  notes are mixed, again with every text there (round 2; pictures, round 3). Where the diary is shared with someone and the plan is
  not, the window offers the new, private `Diary.md` as the only place of the shared one (round 1): "moved here" sends it to the
  people of the old one. Nothing goes out before that answer. (1.1.1 sends it without asking.)

**Impact.** As the twentieth's L2, and a misleading offer. Four steps within one unanswered question.

**Reproduction:** `private-note-in-the-place-asked-about.mts`, both rounds; `the-name-it-left-given-again.mts`, rounds 1 to 3.

**Fix direction.** What another one's kept `waitsAt` names is taken, whoever the note asked about is shared with: `findDisplaced`
starts from those paths, for every note and file, before it asks `sharedAlone`. The evidence is already written down.

### L4 - a picture brought back from the trash after its share ended is still the share's

**Class:** ordinary use, seldom. **Where:** `packages/plugin/src/share/Folders.ts:2927` (`letFilesGo`), `sync/AttachmentIndex.ts:335`
(`letGoOfNotes`): both go through the live files alone. `AttachmentIndex.ts:570` (`revive`) keeps `folder` and `via`. **1.1.1:** the
same. Invariants 20 and 32's reason.

**How.** Pia deletes a picture of the folder shared with her. The share ends, and the notes and pictures she has are her own from then
on - but for the one in the trash, whose entry still names the folder. She brings it back and changes it; that reaches nobody. Then she
is given the folder again, before any of her devices started Obsidian anew (a start runs `letFilesGo`, and the picture is live by
then; read, not run). The picture is linked to the folder's by its entry, changed since the base: the owner's `P.png`, deleted
before, is there again with what she drew. A picture of a note shared on its own goes the same way, and there the owner's own picture
is replaced (round 3).

**Impact.** What a person made of their own copy goes to everyone in the share, and over the owner's. The owner has the version before
in the picture's history. It takes a rare order of things within one run of Obsidian.

**Reproduction:** `brought-back-after-the-end.mts`, rounds 1 and 2 (a folder's; in 2 Obsidian is started again before the picture is
brought back), 3 (a note's).

**Fix direction.** Both go through all entries, tombstones too, or `restoreDeleted` lets go of a link
whose share is over as it brings the file back.

## Older than this diff

Found beside the questions, the same in 1.1.1 unless it says otherwise. O1 is worth its own fix; the others are here to be known.

### O1 - shared on its own out of a shared folder: what the person writes never leaves their device (medium)

**Class:** ordinary use. **Where:** `packages/plugin/src/account/KeyRing.ts:426` (`tieAgrees`), since 0.9.9. Invariants 28 and 32, and
decision E6 (`docs/PHASE7.md`).

**How.** `Plans` is shared with Quin. The owner shares `Plans/Plan.md` on its own with Pia, to edit. The note's key belongs to an epoch
of the folder's (invariant 28). A device writes under such a key only where its own index has the note in that folder: a server
naming a folder that is not the note's must not get text under that folder's key. Pia's index can never have it there: the folder was
never shared with her. She reads everything the owner writes, and types, and her cloud says that something is not sent, for good. The
same where note and folder were shared with her and the folder's share ended (round 2). In the log: "the server ties it to the folder
..., which this vault does not have it in; nothing written under that key".

**Impact.** Whatever Pia writes is on her devices alone, not even on her second one. The cloud says it; nothing says why, or that it
will never change. Nothing is lost while her device lives.

**Reproduction:** `shared-on-its-own-out-of-a-shared-folder.mts`, rounds 1 and 2; run on 1.1.1 as well.

**Fix direction.** The check protects the account's own notes from a server's word. For someone else's note the owner's word is there:
the key is sealed and signed by the owner, for that epoch. Where the index names another owner, the tie may be taken as it stands as
long as the note's key for that epoch came sealed from that owner. To be thought through with the floors (invariant 33): Pia knows no
floor of a folder she is not in.

### O2 - a picture the owner takes out of a shared folder is asked about at every start (low)

The owner moves `Plans/P.png` out of the folder. Pia keeps it as her own, as she keeps a note - but a note is known as a former one of
the folder (`VaultIndex.forks`), the picture as nothing. `Folders.checkStrays` (`Folders.ts:1195` to `:1216`) finds a file in the
folder that is not in it, and asks whether it "goes to everyone": at every start, for good. *Share* puts back what the owner took out.
`taken-out-and-asked-about.mts`.

### O3 - a picture put into a shared folder with no network is asked about as found there (low)

The upload fails and is tried again by a scan. A scan's find is `found` (`AttachmentStore.ts:712` to `:830`), so the person is asked
about a picture they put there themselves. Put off, nobody else has it while its cloud says "synced", and it is asked about again at
each start. The note made with it arrives. `told-to-its-folder.mts`, rounds 7 (the owner; run on 1.1.1 too) and 8 (a writer). The fix:
what an event said was made here stays so until its entry is written (`madeIn`, or a mark beside `settling`).

### O4 - made on one device while the folder is renamed on another: it stays outside (low, timing)

Windows has no network; a note is made in `Team` there. The Mac renames the shared folder to `Team 2027`. Back online, the note stays at
`Team/New.md` on the owner's devices, beside the folder it belongs to; everyone has it, and it syncs. A picture made with it is with
the owner alone, and nobody is asked about it. `made-while-the-folder-was-renamed.mts`. Whether a note goes along is a matter of timing,
on 1.1.1 as on 1.1.22: round 2 got its note right in one of two runs here. A note at a name just given up (round 3) reached nobody
else on 1.1.1, and does now.

### O5 - a history taken back to the server is told to nobody (low, healed by the next connection)

`importFrames` (`packages/server/src/rooms.ts:2470`) writes the frames a device brings along when it carries on an ended share, and tells
the room's other subscribers nothing. Of two devices of a person that carry on the same share at the same moment, one may show the kept
copy empty, or lack it, until it connects again. Seen in `shared-again.mts`, round 3, where the share ends 150 ms after it began.

## Notes

- **Ended and begun again within 150 ms, twice** (`shared-again.mts`, round 3): a late "ended" can end the share just begun once more.
  What is left is one copy more than needed; both devices agree, and the folder syncs.
- **`StuckDeletes.tryAgain`** after a stop: a trash refusing while the session stops leaves one idle timer. It finds the store stopped.
- **`givenAgain` asks the server for each note at every pass** of the folder for as long as the folder names a note this account may not
  read again. One refused answer per note and pass; seen in the log only.
- **An exclusion that reaches one device later than the move** is followed the ordinary way, since the file is not excluded there yet.

## What became of each change

| Change | Holds? |
|---|---|
| Shared a second time: `givenAgain`, `isIn`, `adopt`, `carriedOn`, `carryOn`, `mayRead` | Holds against loss: no kept copy written over or trashed, none tied to the new share, no share ended for good by an old word of its end; with one or both devices away, twice in a row, from one folder into another and back, answers after 6 s, the note moved by the person meanwhile (`shared-again.mts`, 8 rounds). Names doubled with two devices on (**L1**) |
| Files let go with their share: `letFilesGo`, `letGo`, `letGoOfNotes` | Holds for every live file: a picture two notes show stays with the one whose share stands, a note or folder given again brings its picture beside the person's own, and theirs goes to nobody (`files-of-an-ended-share.mts`, 4 rounds). At a start it goes by the server's index, not one half there. Not for a file in the trash (**L4**) |
| A name given up: `untold`, `givesUp`, `placeIn`, `untilTold`, `wakeTold`, `syncLocal`'s `event` | Holds. `untilTold` cannot wait for good: every round of deciding clears `untold` and wakes it, and so does a stop. An answer given right before a stop is asked for again at the next start. What `event` lets through is what a vault event named in this run, never a scan's find |
| New in a folder that does not know it: `gather`, `madeIn`, `tellNew`, `tellForgotten` | Holds: put into private notes at once it stays private, put into another shared folder it is that one's alone, by a writer too; not told where the writer was made a reader meanwhile; taken out, declined or deleted is known to the folder's document and never told again (`told-to-its-folder.mts`, 1 to 3, 5, 6). Files with the folder told first: **L2** |
| What lies at a place asked about: `isAnothers`, `fromHand`, `returned`, `isBack`, `putFolderBack`, `asLast` | Holds, over restarts too, which the twentieth's own scripts leave out (`an-empty-note-and-a-restart.mts`, 3 rounds). A folder of mostly empty notes put back by hand is offered at its own place instead of taken by itself; two of four put back, the rest brought back or found elsewhere, restored from the trash, the share ending meanwhile: every one has a way out, and nothing stays held (`folder-back-in-part.mts`, 8 rounds) |
| `waitsAt`, `keepWaiting`, `renamedHere` after a restart, `alsoAt` | Holds for what is shared; not where the note asked about is the person's own (**L3**) |
| Nothing asked about follows a rename: `heldMoves` | Holds, and it follows once answered: moved here, the server's place, deleted, brought back, the new name taken here, its place given to a new note on the other device (`renamed-elsewhere-while-asked.mts`, 6 rounds) |
| Files followed into excluded folders | Holds where the place is free, both ways, changed and moved at once, for a shared folder's and a shared note's picture (`next-to-the-exclusions.mts`, 8 rounds). Where the place is taken: **M1**; what a delete there does: **M2** |
| `StuckDeletes.tryAgain` | Holds: each try is later than the last whatever became of it, both stores' passes catch what their deletes throw, and a delete is given up only with its file gone |

## Checks

Run on 1.1.22, from this worktree, one script at a time:
- `node scripts/test-audit.mjs 21`: 11 of the 17 scripts fail, as the findings say, and six pass.
- `node scripts/test-audit.mjs 20` and `19`: every script passes, ten and 15.
- `fuzz/folder.mts`, `fuzz/files.mts` and `fuzz/vault.mts`, seeds 101 to 106 with 60 steps each: 18 runs, no fault. `files.mts` knows no
  exclusion, and neither of the others a share that ends: M1, M2 and L1 could not come up in them.
- The findings' scripts on `audit-20`, `audit-19` and 1.1.1, as named at each.

## Not done

- `SharedFiles.ts` and `StateStore.ts` were read where the diff meets them, not whole; so were the server's routes for members, forks
  and accepting (the diff does not touch the server).
- `docs/MOVES.md` was looked into for single rules, not read against the code from end to end.
- Links (1.1) and the backup server were left out: nothing of the diff reaches them.
- Obsidian itself: the order of its events when a folder is renamed (L2) is the harness's guess at either.
- Exclusions were looked at in pairs of devices, not with a backup or a rollback in between.
