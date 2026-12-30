# Twentieth audit (1.1.21, the fixes of the nineteenth, 2026-12-30)

A narrow round before 1.2.0 (`CLAUDE.md`, Conventions: "Round after round"): only what 1.1.21 changed. Scope:
`git diff audit-19 audit-20` at d53462e (1.1.21) - the fixes of all ten findings of the nineteenth audit with what was found while
fixing them -, and the unchanged code those changes meet.

Asked above all: what these fixes may have broken for ordinary use. A note or file that waits or is held for good, silently; a file
trashed, overwritten or merged that should not be; text that reaches people it should not.
- A file whose delete this device cannot make (`StuckDeletes`, `isAnothers`, `lyingAt`);
- whose file lies at a path, and a text written after its rename (`unwritten`, `arrived`); a delete that waits for the one under way;
- what comes to a place that is asked about (`Moves.made`, `renamed`, `fromHand`, `back`, `carryOn`), and what `findDisplaced` goes by;
- what waits to be weighed in a shared folder (`to-weigh.json`, `deciding`, `LEFT_OPEN_MS`), names passed on (`renameNames`,
  `followNames`), a name given up (`isGivenUp`, `tellCreated`), joining and leaving (`join`, `letGoOfStrays`);
- what an event's handling throws (`SyncSession.hear`), and the fuzz scripts.

Read whole: `Moves.ts`, `DocStore.ts`, `Folders.ts`, `FolderFiles.ts`, `StateStore.ts`, `renames.ts`, `VaultIndex.ts`,
`EditorSync.ts`, `SyncSession.ts`; of `AttachmentStore.ts` and `FolderIndex.ts` everything the diff touches or calls.

Done in a worktree of its own (branch `audit-20-work`, made from d53462e). Nothing under `src/` was changed there. The sources of
1.1.20 (`audit-19`) and of 1.1.1, the version released, were laid out in the temp folder, and the findings' scripts were run on them
too, to tell what is new from what was there. Every reproduction is a script of its own, `scene.ts` what they share:

```
packages/plugin/scripts/audit20/*.mts   real devices (harness.mts) against an in-process server
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit20/<name>.mts [round]`, or all of them
with `node scripts/test-audit.mjs 20`. As in the audits before, each prints `FAIL` where the harm is done, and `EXPECTED SAFE`
names what a fixed build must do. `typed-while-it-is-asked-about.mts` and `restored-with-one-time.mts` pass: they are what was looked
at and found sound. `fuzz-files.mts` (now `scripts/fuzz/files.mts`) is no finding's reproduction and does not belong into CI: notes *and* pictures on two devices, a
trash that refuses, folders renamed, moves with Obsidian closed, by a seed.

Status:
- **reproduced**: run, and the harm seen;
- **reasoned**: traced in the code, not run;
- **suspected**: a doubt neither run nor traced to its end.

Attackers as in `docs/AUDIT11.md` (a malicious server, a contact, a member of a shared folder, someone with a link); none was needed
for anything here. Each finding names its class: **ordinary use**, **one attacker alone**, or **several parties or timing**.

## What became of it (1.1.22, branch `fix/audit-20`, 2026-12-30)

All six are fixed. The four medium ones are ordinary use, so the fixes are audited again (`CLAUDE.md`, Conventions), together with
what was added to 1.1.21 after this audit's commit (`docs/AUDIT19.md`, "Found when a slower computer ran the scripts"). 1.1.21 never
reached `main` alone: M3 and M4 came with it. The audited commit is tagged `audit-20` (d53462e). The scripts are `npm run
test:audit20`, in CI.

- **M1:** an empty text says nothing of which note it is, nor does one that another note of the vault has as well (`asLast` in both
  stores: `other`, `alike`, `itself`). And a shared folder is back by hand only once more than half of what was gone lies at its place
  again, each piece one that can be nothing else (`Moves.isBack`); then all of it is taken in at once. Until then what lies there is
  held, and said to be.
- **M2:** as tried by the audit: what the index has at a place for another note or file is that one's, and no event about it answers
  the question (`Moves.isAnothers`); nothing that is asked about follows a rename meanwhile, in either store.
- **M3:** a file is followed into an excluded folder, as a note is. A leftover from before goes there with the next pass.
- **M4:** a note its folder does not know is told as new, wherever it was renamed to and whether the folder is asked about or not
  (`Folders.tellNew`); a file made in the folder keeps the word that it was (`madeIn`), so nobody is asked about it. And as a net below
  it, a note of the vault's index that is in a folder which never heard of it is told by the folder's pass, after the moment a
  device has to tell its own (`tellForgotten`).
- **L1:** the next try is after the wait, whatever became of this one (`StuckDeletes.tryAgain`).
- **L2:** where a note waits is remembered over a restart (`FileState.waitsAt`), and it goes on waiting, unasked. One moved to such a
  place in the file manager is found by time and size, and the window names the place.

**The scripts:** `next-to-the-findings.mts` was written with the fixes (nine rounds: files as well as notes in M4, a note no folder
heard of, a template's text and one note of three in M1, the folder restored whole, an empty note shared on its own, L2 in the file
manager). `left-behind-by-an-exclusion.mts` got a fifth round, and its third and fourth no longer expect the leftover. The audit's
own fuzz script went to `scripts/fuzz/files.mts`.

**The notes below** are left as they are. An archived picture's changed leftover is gone with M3. The empty note left behind by one
made with no network and moved before the next start, the share that ends while its note is asked about, the candidate that is none
any more, and `letGoOfStrays` right after coming online lose nothing and take a rare order of things.

## Summary

No high finding, four medium and two low, all reproduced. None needs an attacker.

**Five of the six came with 1.1.21, at least in part:** a round of their script fails on it and passes on 1.1.20 (M1 to M4), or the
code is new (L1). What they have in common:
- **M1, M2 and L2** are what is left where the place itself is held (the nineteenth audit's M1). It holds well for what it was made
  for - `next-to-the-place-asked-about.mts` has two rounds in which 1.1.20 sent a private text to the people of a shared note and
  1.1.21 does not. But the first file that says the same as what lay there ends the question, and an empty note says the same as every
  empty note (M1). And the events that hold the place are Obsidian's, which reports the plugin's own writing the same way (M2).
- **M3** comes from asking "whose file is this" at one more place. For one case the answer was wrong before, and harmless there.
- **M4** comes from telling a shared folder of a new note two seconds later instead of at once.

By the rule (`CLAUDE.md`, "What starts another round") **another round is called for**: M1 sends text to the wrong people, M2 replaces
a note's text on every device, with nobody attacking. Unlike the ten of the round before, M3 and M4 are worse in 1.1.21 than in the
released 1.1.1, so 1.2.0 should not go out without them fixed. The fixes needed are small: for M2 one was tried in a copy, a few
lines, and both its scripts pass with it.

| # | Severity | Class | Where | 1.1.20 / 1.1.1 too? | What | Status |
|---|---|---|---|---|---|---|
| M1 | medium | ordinary use, seldom | plugin, `Moves.fromHand`, `putBack`; `isAsLast` in both stores | partly / yes | An empty note made in a new private folder, where a shared folder is asked about, counts as the shared one put back: the folder is shared again there, with all that is private in it | reproduced |
| M2 | medium | ordinary use, seldom | plugin, `Moves.made`, `back`; `followRenames` in both stores | partly / not for notes, for pictures yes | A note asked about is taken to be the one another device put in its place: its text is replaced on every device, or the other one loses its name | reproduced |
| M3 | medium | ordinary use | plugin, `AttachmentStore.onDelete`, `onRename`, `followRenames` | partly / no | A picture moved into an excluded folder leaves the old file on the other device; deleting that one deletes the archived picture | reproduced |
| M4 | medium | ordinary use, by timing | plugin, `Folders.gather`, `renamed` | no / no | A new note at a name just given up, and the shared folder renamed within two seconds: nobody else ever gets the note, and its cloud says synced | reproduced |
| L1 | low | ordinary use | plugin, `StuckDeletes.schedule` | no / no | A file that cannot be deleted here, and no network: read and hashed again every 50 ms until there is one | reproduced |
| L2 | low | ordinary use, seldom | plugin, `Moves.find` | worse there / worse there | Another note put where one is asked about, and Obsidian started again: the window says the other one was most likely deleted | reproduced |

---

## Medium

### M1 - an empty note at the place of a shared folder that is asked about puts the folder back there, private notes and all

**Class:** ordinary use, seldom. **Where:** `packages/plugin/src/sync/Moves.ts:820` (`fromHand`), `:887` (`putBack` calling
`Folders.staysAt`); `DocStore.ts:1052` and `AttachmentStore.ts:1569` (`isAsLast`). **1.1.20 / 1.1.1:** round 1 fails there too (it
is the nineteenth audit's M1); rounds 2 and 3 pass on 1.1.20 and fail on 1.1.1. Round 2 came with this diff. Invariants 29 and 32.

**How.** `Team`, shared with Pia, was renamed to `Team 2025` while Obsidian was closed. The window asks, and is put off. The person
makes a private folder with the name that is free again, `Team`, and in it a note. Obsidian calls it `Untitled.md`, and it is empty.
The shared folder had an empty `Untitled.md`, too. A file at a place asked about that says what this device last had there is "put
back by hand" (`fromHand`): `'' === ''`. With the first note of a folder put back, `staysAt` ends the folder's question: `Team` is
shared, there.

From then on, with nothing answered and no window left to answer: the empty note renamed to `Salaries.md` and written in goes to
Pia (round 1), and so does every other note made in the private folder (round 2). A private note that was there before the empty one
is safe (round 3, `holdsOthers`).

**The same without an empty note:** two notes of one name made from one template say the same, to the letter - a `README.md`, an
`Agenda.md`. And for a note shared on its own, one that is empty. Both read, not run.

**Impact.** Private text goes to a shared folder's people, silently. `docs/MOVES.md` promises that until the answer nothing is shared
by being made there.

**Reproduction:** `an-empty-note-in-its-place.mts`, rounds 1 and 2.

**Fix direction.** Nothing says less than an empty text: `isAsLast` answers false for it, and for a text that another live note of the
vault has as well. And one note should not decide for the folder: `fromHand` may take the *note* for put back and ask about the
folder still, or do so only once most of it is there. "Put back by hand" of a whole folder is what `put-back-by-hand.mts` of the
nineteenth audit checks, and has to go on passing.

### M2 - a note asked about is taken to be the one another device put in its place

**Class:** ordinary use, seldom. **Where:** `packages/plugin/src/sync/Moves.ts:731` (`made`), `:757`, `:763` (`renamed`), `:851`
(`back`); `DocStore.ts:2135` and `AttachmentStore.ts:1394`, `:1486` (following a rename). **1.1.20 / 1.1.1:** see below. Invariants
13 and 23.

**How.** `Plan.md` was moved to `Old/Plan.md` in the file manager, with Obsidian closed on Windows. On the Mac it was renamed as well,
to `Plan 2026.md`, and a new `Plan.md` made, or another note given that name. Windows starts, and has a question about the first
one. Now the other `Plan.md` comes from the server. The plugin writes the file, or renames one to it, and Obsidian reports that as it
reports what a person does. `Moves.made` sees a file at the place of a note asked about. If the note is shared, the file is held and
offered (that is safe: rounds 1 and 2 of `next-to-the-place-asked-about.mts`). If nobody else has it, `back` takes the file for the
note itself, lets go of the question and hands it over. Nobody asks which note the index has at that path.

There is a second way to the same end, older: `followRenames` skips a note that is `displaced`, not one that is held. The file it
finds at the old place is the new note's, and is renamed to `Plan 2026.md`.

What becomes of it:

| | 1.1.21 | 1.1.20 | 1.1.1 |
|---|---|---|---|
| a new `Plan.md` made there, before Windows starts | `Plan 2026.md` says what the new one says, everywhere | the same | right |
| the same, while the window waits | the same; the window's question is gone | right | right |
| the first one deleted here instead of moved | the same; the old text is in no file any more | the same | right |
| pictures | the same, and Windows lacks the new one | the same | the same |
| in a shared folder | the same, for its people too | the same | the others get `Plan 2.md` |
| an older note renamed to `Plan.md` there, before Windows starts | it is called `Plan 2026.md` on both devices once the window is answered | `Plan 2026.md` has the wrong text | right (pictures: Windows has it as `Plan 2026.png`) |
| the same, while the window waits | right | wrong text | right (pictures: wrong) |

**Impact.** The text of a note is replaced by another note's on every device, without a word. The old one is in its history and, if it
was moved, at its new place as a note of its own, without its history. What a person sees is two notes with the same text and a
question that vanished.

**Reproduction:** `pulled-to-a-place-asked-about.mts`, rounds 1 to 5 (6 and 7, the first one deleted on the Mac, are for comparison);
`renamed-to-a-place-asked-about.mts`, rounds 1 and 2.

**Fix direction.** Tried in a copy; with all three, both scripts pass:
- `made` returns false where the index has another live note or file at that path than those asked about (`docIdForPath`,
  `idForPath`): that one is there by right;
- `followRenames` in both stores skips what is held (`heldMoves`), as it skips what is `displaced`;
- `AttachmentStore.followOne` returns for a held file whatever lies at its old path, not only when nothing does.

`work-goes-on-behind-the-window.mts`, `next-to-the-findings.mts` and `put-back-by-hand.mts` of the nineteenth audit pass with it too.

### M3 - deleting what an archived picture left behind deletes the archived picture

**Class:** ordinary use. **Where:** `packages/plugin/src/sync/AttachmentStore.ts:1196` (`onDelete`), `:1164` (`onRename`), `:733`
(`lyingAt`), `:728` (`isAnothers`), `:1394` and `:1486` (`followRenames`, `followOne`). **1.1.20 / 1.1.1:** round 1 passes on both
and came with this diff; rounds 2 and 4 fail on 1.1.20 and pass on 1.1.1. Invariants 13 and 23.

**How.** `Archive/**` is excluded. A picture is moved there on the Mac. That is a rename like any other: its entry says
`Archive/Photo.png`. Windows follows no file into an excluded folder, so `Photo.png` stays there, and stays known as that file's, at a
place its entry has moved on from. That is what `lyingAt` and `movedOn` take for a rename still to be carried out. It never is.

- **Round 1:** the person deletes the leftover on Windows. `onDelete` asks since 1.1.21 whose file lay there, not what the index has
  at that path (nothing, and nothing was done). It is the archived picture's: a tombstone, and the Mac puts `Archive/Photo.png`
  into its trash.
- **Round 4:** the leftover is renamed or moved on Windows: the archived picture leaves the archive on the Mac.
- **Round 2:** a new `Photo.png` made on the Mac never reaches Windows: the place is "another's", for good. The cloud there says that
  it waits, with nothing to wait for. (1.1.20 says synced.)

Notes are not affected: `DocStore.followRenames` follows into an excluded folder.

**Impact.** A file is thrown away on another device that nobody meant. An archive is what people look into seldom. The file is in
Mycel's trash for as long as deleted files are kept, then it is gone. And a new picture is missing on one device for good.

**Reproduction:** `left-behind-by-an-exclusion.mts`, rounds 1, 2 and 4. Round 3 is for the notes below.

**Fix direction.** Follow a file into an excluded folder as a note is followed: it lies in the same place everywhere, and rests there.
Nothing is left behind then, and `movedOn` is true again only for what is on its way. Devices that have such leftovers already are
healed by it at the next pass. If that is not wanted, let go of the file's state where the entry is excluded; then the leftover is a
new file to the next scan, and goes to every device.

### M4 - a new note in a shared folder is never told to it, when the folder is renamed within two seconds

**Class:** ordinary use, by timing. **Where:** `packages/plugin/src/share/Folders.ts:1222` (`gather`), `:1237` (`isGivenUp`), `:1425`
(`tellCreated`); `sync/FolderIndex.ts:199` (`rename`, which does nothing for a note the folder does not know). **1.1.20 / 1.1.1:**
no, both run: it came with this diff. Invariant 29.

**How.** Something in a shared folder is thrown away or renamed, and a new note made at its name. Since the nineteenth audit's L2 the
folder is told of the new one with what is weighed next, two seconds after the last change. If the folder itself is renamed before,
Obsidian reports each note in it as renamed. `gather` keeps "created" for a note renamed within its folder. It asks `placeOf` for both
paths, but the folder's record has moved already, and the old path is in no shared folder any more. So "created" becomes "renamed".
The folder's document is told that a note it never heard of has another name, and ignores that. The vault index says the note is in
the folder, so nobody is asked and no pass looks at it again.

- **Round 1:** the owner. **Round 2:** a person it is shared with, with their own name for the folder - then nobody else has it, the
  owner neither.
- **Round 3:** Obsidian closed within the two seconds, and the folder renamed in the file manager: while the window asks about the
  folder, `placeOf` knows no place for the new note, and `tellCreated` returns.
- **Round 4**, for comparison: the folder renamed after it settled.

Files take the same way (`onLocalFile` gathers them with the same function; read, not run). The faults named by the owner's session
while this audit ran - a name given up before the folder heard of it - are neighbours, and others: there everyone gets the note,
under another name.

**Impact.** A note that silently never syncs. Whoever made it sees it in the shared folder, with its mark, and a cloud that says
synced. Written into, and every device started again, it is still missing; only sharing the folder anew heals it.

**Reproduction:** `new-note-and-the-folder-renamed.mts`, rounds 1 to 3.

**Fix direction.** `gather` keeps "created" for as long as the folder was not told, whatever the paths say, with the newest path.
And as a net below it: a note renamed in a folder that its document does not hold is told as created (`weigh`), and the folder's pass
does the same for one of this vault's index that is in the folder and unknown to it - `letGoOfStrays`, the other way round. The net
heals those that are in this state by then.

## Low

### L1 - a file that cannot be deleted here is tried again every 50 ms while there is no network

**Class:** ordinary use. **Where:** `packages/plugin/src/sync/renames.ts:277` (`StuckDeletes.schedule`), `AttachmentStore.ts:1339`
(`applyDelete`, `blobs.keep` before `trashFile`). **1.1.20 / 1.1.1:** no: `StuckDeletes` is new.

**How.** A PDF deleted elsewhere is open in a reader here. The delete is due again after half a minute. Before the file goes to the
trash, the server is asked whether it has its content (invariant 23). With no network that throws, and `failed` - the only thing that
says when to try next - is never reached. What was due is due still, so the timer comes back after 50 ms, and the file is read and
hashed again. The same where the server refuses the upload, and for a note that cannot be read.

**Impact.** A laptop on a train reads and hashes an 8 MB file 13 times a second until it is online: processor and battery. Nothing is
lost, and it ends by itself.

**Reproduction:** `tried-again-without-a-network.mts`: nothing for 28 seconds, as meant, then 161 tries in 12 seconds.

**Fix direction.** Whatever became of the try, the next one is not before the wait: `schedule` moves `again` on itself for everything
it asks for, or `applyRemoteDeletes` counts what throws as failed.

### L2 - after a restart the window says that the note put in the place asked about was most likely deleted

**Class:** ordinary use, seldom. **Where:** `packages/plugin/src/sync/Moves.ts:790` (`waitsFor`, in memory only), `:309`
(`find`). **1.1.20 / 1.1.1:** both run, both worse: the private text went to the shared note's people (round 3), and the window said
the same.

**How.** The place of a note asked about is held, and another note of the vault renamed to it waits (`renamedHere`). That is kept in
memory. After a restart the waiting note, `Diary.md`, is gone from its place, and nothing in the vault has its name. The file at the
held place counts as nobody's. The window asks about `Diary.md` with no place to choose.

**Impact.** Both answers lead astray: "deleted" gives up a note that is there, "bring it back" makes a second one. The file itself is
taken for a new note once the first question is answered, so its text is on both devices; its history, and whom it was shared with,
stay with the old one. The eighteenth audit's L3 was the same sentence in the window for another reason.

**Reproduction:** `next-to-the-place-asked-about.mts`, rounds 3 and 5.

**Fix direction.** The evidence is there, as for `findDisplaced`: the file at the held place is by time and size what `Diary.md` last
was (`whoseWas`). `find` can name it as that one's place, and `renamedHere` is made again from it.

## Notes

Nothing here needs a fix before 1.2.0.

- **An archived picture's leftover changed** on the other device changes the archived picture (`left-behind-by-an-exclusion.mts`,
  round 3). As old as 1.1.1. The fix of M3 ends it.
- **An empty note besides.** A note made with no network, never sent, and moved in the file manager before the next start leaves an
  empty note at its old name on every device: the server knew its entry and not its text, so this device had agreed on nothing that
  `Moves` could look for. The note itself is at its new place, whole. Found by `fuzz-files.mts 7 60 1`; 1.1.20 has it as well.
- **A share that ends while its note is asked about** (`DocStore.forkInto:2425`): the new note is held, and that another file lies at
  its place is told before there is a state to keep it in (`setDisplaced` does nothing then). After a restart with nothing answered,
  a private file there that was written in meanwhile is taken for the note. It is the person's own by then, so nothing goes to
  anyone. Reasoned.
- **A candidate that is none any more.** After the shared folder was answered for, the window still offers `Team 2025/README.md`, the
  shared one, as the place of the private `Drafts/README.md`. Chosen, it is refused ("Not moved ..."), and asked again
  (`typed-while-it-is-asked-about.mts`, round 3).
- **A note deleted here and written in there, and a new one made at its name** at the same moment, with a network that comes and goes:
  the two become one, both texts in it, one of them twice, and "Compare versions" asked for (`fuzz/vault.mts`, seed 46 with 60 steps
  every time, 41 in two of 11 runs). 1.1.20 does the same with seed 46. It is "two notes at one path folded into one", which the
  nineteenth round left as it is; nothing is lost. Good to know before a red run of these seeds is looked into.
- **`letGoOfStrays` right after coming online.** It compares what the server has in the folder with this vault's index. A note
  another device of the owner moved in moments ago, whose index entry has not arrived here, would be taken out of the folder again.
  It takes sharing the folder with one more person within that moment. Suspected.
- **A note whose file cannot be read** (not only not deleted) ends the pass of deletes at that note (`applyRemoteDelete` reads before
  it guards). As old as 1.1.1.
- **The two faults the owner's session named while this audit ran** - a name given up by a delete and taken before the folder was told,
  in three ways; a note moved out of a shared folder and back - were not looked into.

## What became of each fix of the nineteenth audit

| Fix | Holds? |
|---|---|
| M1, the place is held, not only the file (`made`, `renamedHere`, `carryOn`) | For a shared note or folder yes, also against what other devices put there and over a restart; not against a note that says the same (**M1**). For a note nobody else has, not against another device's (**M2**); the waiting one is not known again after a restart (**L2**) |
| M2, `findDisplaced` goes by the file itself, `FileState.displaced` | Holds. Its evidence is time and size, not the text. Where all files have one time - an archive unpacked - it asks for nothing, and "it is where it was" ends that, one note or the whole folder (`restored-with-one-time.mts`). Lost where the share ends meanwhile (Notes) |
| M3, a file keeps its state until it is gone (`stuck`, `StuckDeletes`) | Holds: nothing read from it or written into it, renamed, changed or deleted by hand it is what the person made of it, and its editor writes beside the new one. Tried without end offline (**L1**) |
| M4, `settle` answers null for another note's file | Holds, also for an editor opened while the delete is stuck, and typed into before and after a question is answered |
| M5, `unwritten` | Holds. That the mark outlives an answered question, and the cloud says "waiting", was suspected; run with two notes held open, it did not |
| L1, a delete waits for the one under way (`leavingAt`) | Holds for notes and files. That `onDelete` asks `lyingAt` since is **M3** |
| L2, told after what gives the place up (`isGivenUp`, `tellCreated`) | Not when the folder is renamed, or asked about, before it is told (**M4**) |
| L3, `to-weigh.json`, `deciding`, `LEFT_OPEN_MS` | Holds. The file goes with a disconnect; a tombstone and its "still to be weighed" arriving in two rooms and either order come out the same |
| L4, `writeToFile` asks whose the file is | Holds |
| L5, `join` looks twice, `letGoOfStrays` | Holds, but for the moment after a reconnect (Notes) |
| Names passed on (`renameNames`, `followNames`) | Holds: 12 new seeds of `fuzz/folder.mts`, 60 steps each, no fault |
| `SyncSession.hear` | Holds: what an event's handling throws is logged with the event, and nothing waits for it |
| The fuzz scripts, the comments, `test:folders` turned round | Hold. The two fuzz scripts know no attachments, no exclusions and no move with Obsidian closed: M2 and M3 could not come up in them |

## Checks

Run on 1.1.21, from this worktree:
- `node scripts/test-audit.mjs 19`: all 13 scripts of the nineteenth audit pass.
- `fuzz/folder.mts`, seeds 38 to 49 with 60 steps: no fault. `fuzz/vault.mts`, seeds 38 to 49 with 60 steps: two seeds with a fault, 41
  and 46, both the one named in the notes.
- `fuzz-files.mts`, seeds 1 to 4 with 40 steps and 5 to 18 with 60: one fault, seed 7, in the notes.
- `typed-while-it-is-asked-about.mts` (five rounds: an editor open on the held file, on the shared one, on a stuck one) and
  `restored-with-one-time.mts` (two rounds) pass.

Not run: the suites that need a server of their own (`test:vault`, `test:folders`, `test:sync` and the others). CI runs them, and the
diff's own changes to them were read.

One slip against the brief: an `npx` call for a program that is not installed here fetched a small public package (`which`) from
the npm registry. Nothing was sent but its name, and nothing in the worktree uses it.

**Not reached.** Files that Android reports as empty (switched off in these scripts, as in the nineteenth audit's, to tell one
fault from another); real programs holding files on Windows - what `trashFile` does then is still assumed; the Time Machine and a rollback
together with a stuck delete or a held place; the merge of a canvas at a held place; a shared folder with more than one other person
who writes.
