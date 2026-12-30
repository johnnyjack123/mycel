# Twenty-second audit (1.1.23, the fixes of the twenty-first, 2026-12-30)

The last round before 1.2.0, narrowed to two questions about what 1.1.23 changed. Scope: `git diff audit-21 audit-22` at 0b5e451
(1.1.23), and the unchanged code it meets.

1. **Is what an excluded folder means right, in every order of things?** The rule: where a note or file lies travels into an excluded
   folder, within it and out of it; what is in it, and a delete there, is each device's own.
2. **Does what someone writes in a note given to them on its own, out of a shared folder, always come back - and never under a key
   someone else holds?**

Everything else in the diff was looked at only as far as these lead there. By the user's decision for this round, only what **loses
data for good, stops the sync, or shows a note to someone it is not for** is fixed before the release; the rest goes into a patch
after it. So each finding says first whether it is one of those three, then how likely an ordinary person is to meet it, and whether
1.1.1, the version released, has it too.

Read: the diff, and around it `DocStore.ts` and `AttachmentStore.ts` where a place is decided (`lyingAt`, `movedTo`, `nameAt`,
`freeBeside`, `isAnothers`, `archiveBeside`, `forgetArchived`, `onRename`, `onDelete`, `onDeleteFolder`, `followOne`,
`applyRemoteRenames`, `mergeDuplicates`, `writeToFile`, `reconcileFile`), `EditorSync.ts`, `Folders.ts`, `Moves.ts` at a start,
`KeyRing.ts` (`onItsOwn`, `givenKey`, `readByFolder`, `writtenUnder`, `folderBehind`, `tieAgrees`, `noteCrypto`), and
`VaultSocket.ts` (`preparePush`, `applySnapshot`).

Done in a worktree of its own (branch `audit-22-work`, from the tag `audit-22`). Nothing under `src/` was changed; one probe that
confirmed the cause of M4 was reverted at once. The findings' scripts were run on 1.1.1 too, laid out in the temp folder, its harness
given the exclusions this one has. The scripts:

```
packages/plugin/scripts/audit22/*.mts   real devices (harness.mts) against an in-process server
```

Run one with `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit22/<name>.mts [round]`, or all with
`node scripts/test-audit.mjs 22`. Each prints `FAIL` where the harm is done; `EXPECTED` or `EXPECTED SAFE` names what a fixed build
must do. `KNOWN` is something noted, not failed. Everything below was **reproduced** unless it says *reasoned* (traced in the code, not run).

## Summary

No high finding. Five medium, five low. **Nothing found loses data for good**: every text that went where it should not, or away from
where it should be, is still in a file, the note's history or a backup.

| # | Severity | Question | One of the three? | How likely | 1.1.1 too? | What |
|---|---|---|---|---|---|---|
| M1 | medium | 1 | **shows a note to someone** | likely, for whoever archives something still shared and writes on in it | notes yes, files no | What is written in the archive goes out with the next change from elsewhere, or, in an editor left open, with every keystroke |
| M2 | medium | 1 | **shows a note to someone** | seldom | yes, mostly | A private note at the place of an own *shared* one is folded into it |
| M3 | medium | 1 | **shows a note to someone** | seldom | no | A private folder where an archived shared folder lay is taken for that one once it is renamed or moved |
| M4 | medium | 2 | **stops the sync**, of those notes, until answered | likely: the ordinary way to share with a second person | yes | "The server lost its data" is asked where it did not, and answered the wrong way it drops what was not sent |
| M5 | medium | 2 | shows a note to someone, but needs a malicious server **and** a member of the folder | not ordinary use | yes | A note that left a shared folder, given to someone on its own, is written under the folder's key |
| L1 | low | 1 | no | seldom | no | Deleted in the archive with Obsidian closed and taken out elsewhere meanwhile: asked about instead of brought back |
| L2 | low | 2 | no | seldom | yes | Given a note to write and its folder to read, one may only read it |
| L3 | low | 2 | no | seldom | not run | Keys not answered for once: the change waits for the next one or the next connection |
| L4 | low | 2 | no (one member alone, recoverable) | not ordinary use | yes | A member of a folder can take a note that left it out of the vault of someone who has it on its own |
| L5 | low | 1 | no | seldom, then every other time | files did not go there | A picture changed offline while another device archives it: the change stays in one device's archive, as a "conflict" |

**M1 to M4 are of the three kinds and need no attacker: by the user's rule they are to be fixed before 1.2.0.** M1 and M4 are the ones
people would meet; M2 and M3 need two things of one name. M4 stops only the notes it asks about, and says so on the screen - whether
that is "stops the sync" is the user's to say; nothing written in them goes out meanwhile, and the question itself is wrong. M5 falls under the project's rule for findings that need two parties
(`CLAUDE.md`, "What starts another round") and may be accepted, but its fix is small.

---

## What became of it (1.1.24, branch `fix/audit-22`, 2026-12-30)

The five medium findings are fixed. The five low ones wait for a patch after 1.2.0, by the user's decision above: none of them loses data
for good, stops the sync or shows a note to anyone it is not for. The audited commit is tagged `audit-22` (0b5e451). The scripts are
`npm run test:audit22`, in CI; what is accepted is `KNOWN` there.

- **M1:** in an excluded folder a file as it was when note and file last agreed goes on following the note; one written in is neither
  sent nor written over until it leaves the folder (`keptApart` in both stores). An editor lets go of a note moved in there, before
  the next keystroke is applied, and binds again once it is out (`EditorSync.isStale`, `hasLeft`). A delete elsewhere leaves such a file
  as this device's alone. What was written *before* the note was archived elsewhere still goes out.
- **M2:** whose a file is, only this device's own record says, or the person joining a vault (`DocStore.isForeign`, `liesElsewhere`,
  `mergeAsChosen`). A file nobody knew, lying where an own shared note or a renamed one is to come, makes way as `(own copy)` and is a
  note of its own (`giveWay`, `freePlace`); a picture alike, asked about before a shared folder's people get it. One that says the
  same as what is to come goes to the trash instead, a note with a copy in the backups: the first version of this fix made second
  notes of what a share ended and begun again at once leaves, and `audit21/shared-again.mts` found it, now and then. Two notes at one
  place are no longer made one where either is shared, or in an excluded folder.
- **M3:** in an excluded folder, a folder at a shared one's place is that one only while something of it lies there
  (`Folders.isHere`).
- **M4:** the place in the log keeps the epoch its starting snapshot was made under (`RoomCursor.snapshotEpoch`). A place kept by an
  earlier version has none: such a snapshot, made anew, is taken as the same log.
- **M5:** where the key its owner sealed for an epoch is another than the folder's, the note is written and read under that one alone,
  whatever index and server say (`KeyRing.sealedApart`); a push that already held the folder's key is made again. The second half of
  the proposal, taking the folder off an entry whose note left it, is not done: it does not close L4, as a folder may take in a note
  its owner had shared on its own. **Left:** a malicious server that also keeps the sealed key back from a device that never had it.
  Together with a member of the folder it gets what M5 describes; two parties, so accepted.
- **L1 to L5** as described below. For L5, round 3 of `audit21/next-to-the-exclusions.mts` sets the client ids now.

Seen on the way, and left for the same patch, neither new nor losing anything:

- **A note carries on as `Shared (own copy).md`** where a device took a share in, went off before it had sent that, and came back after
  the share had ended: the entry it still had to send may win over the tombstone, by client id, and the note and the one it carries on as
  lie at one place for a moment. `mergeDuplicates` moves one of them aside, by their ids; where it is the ended one, the note keeps that
  name. Found by `test:recovery` in CI, once. Forced by holding back the device's index and setting the client ids: 4 of 8 runs on
  1.1.23.
- A folder shared again within a moment, taken in by two devices at once, may be placed by each somewhere
  else, and the place that stays may hold copies kept of the share before. In one of 24 runs under load of round 3 of
  `shared-again.mts` a kept PDF went to the owner that way, with the harness's person answering every question with "share". The round
  leaves the question open now, and nothing went out in 36 runs; the order itself did not come up again in them.
- **Asked about a file made in the folder**: a file new in a shared folder is on its way into it - its content still to be handed over -
  as the folder is renamed, Obsidian telling of the folder first. `Folders.onLocalFile` then takes it for one moved in from outside and
  asks whether it goes to everyone; closed unanswered, the file goes back to the folder's old place. Audit 21 closed this for a file
  still to be weighed, not for one going in. Found by `new-file-and-the-folder-renamed.mts` in CI, once; forced by an answer held back
  for 700 ms, it comes up every time, on 1.1.23 as on 1.1.24.

Written with the fixes: `next-to-the-archive.mts`, what is written in the archive coming out again, once and whole, and private notes and
pictures lying where others come to lie.

---

## Medium

### M1 - what is written in the archive goes out after all

**Shows a note to someone it is not for.** Ordinary use. `private-text-in-an-archived-shared-note.mts`,
`typing-on-in-an-archived-note.mts`, `drawn-on-in-the-archive.mts`.

The settings say, new in 1.1.23, "What lies in there is each device's own". The person moves a note that Pia has, too, into the
excluded folder and writes there what is for themselves. At once nothing goes out. Then:

- **Pia writes in her copy.** The archived file is reconciled with the document, the private text is taken for an edit made here, and
  goes to Pia and to the owner's other device (round 1; after a start, round 2; a note of a shared folder, round 3). The other way
  round too: what Pia writes in *her* archive reaches the owner with the owner's next change (round 5).
- **The archived text was shortened.** The same merge deletes those lines from Pia's note (round 6). They are in its history.
- **The note was open while it was moved.** The editor stays bound: every keystroke goes to the other device and to Pia at once, while
  the cloud calls the note untracked (`typing-on-…`, rounds 1 and 2). Opened only in the archive, nothing goes out (round 3).
- **A picture** of an archived shared folder is drawn on, and Pia draws on hers: the owner's drawing is published to her as a conflict
  copy (`drawn-on-…`, round 1). A canvas's cards are merged into hers (round 2). An own file does the same between one's own devices
  (round 3, `KNOWN`).

What is written in the archive in a note shared with nobody goes nowhere (round 4).

Cause: whether something is excluded is asked where it is taken in and where it moves, not where file and document meet.
`DocStore.writeToFile`, `reconcileFile` and `catchUp` do not ask `isExcluded`; `AttachmentStore.followOne` hands on to `takeIn` and
from there to `conflict` and `created` without asking; `EditorSync` lets go of an editor whose note changes, not of one whose note
moves into an excluded folder.

Fix: what lies in an excluded folder is not reconciled, not written into and not bound, whatever the document does; the document goes
on, and file and document meet three ways, from the base they last agreed on, once the note is out again. An editor lets go when its
note moves into one. Files alike: a version from elsewhere is only noted while the file lies there.

1.1.1: the same for notes (rounds 1, 5, 6, and both of `typing-on-…`). Files did not go into an excluded folder there. Its settings did
not promise it either.

### M2 - a private note at the place of an own shared one is folded into it

**Shows a note to someone it is not for.** Ordinary use, seldom. `private-note-where-an-own-shared-one-is.mts`,
`archived-on-two-devices.mts`.

This is the case the brief left to be judged, and it reaches further than the exclusion being taken back. *Someone else's* note at a
place where this device has one of its own is kept apart (1.1.23). An *own* note that others have as well is not: two of the account's
notes at one path are taken for one note, and what comes of it goes to everyone the shared one is shared with.

After the exclusion is taken back:
- the shared note deleted in the archive on Windows, a private one of that name made there (round 1; without a start, by writing on
  in the private one, round 2): Pia gets the private text;
- Windows had a private one of that name in its archive before (round 3): the same. `archiveBeside` had put the shared one beside it as
  `Plan 2.md`, and forgets it once it lies there, so nothing remembers that they are two;
- the same with Windows closed meanwhile (round 4): the private text **replaces** the plan, for Pia and on the Mac. The plan's text is
  left in its history and in a file on Windows.

With the exclusion standing, and without any at all:
- two notes of one name moved to one place on two devices before either heard of the other. `mergeDuplicates` puts them together, and
  keeps the id that sorts first. If that is the shared one's, Pia gets the private text: added to hers in the archive (round 1), and
  outside of it in place of hers, the shared text then being left only in a file at its old place on the device that moved it (round 3).
  If it is the private one's, nothing goes to Pia (rounds 2 and 4), but outside the archive the private text is left only in such a
  file (round 4). Pictures are both kept (round 5).

Which of the two it is, is chance: half of the cases.

Judged: it should be fixed for the archive. Two notes of one account are the same note only where neither is shared with anyone, or
both with the same people. Everything else is what 1.1.23 already does for someone else's note: one of the two is put aside under
another name. In an excluded folder `mergeDuplicates` has nothing to do at all.

1.1.1: rounds 3 and 4 of the first script leak there too, and rounds 1 to 4 of the second fail. Round 1 of the first does not leak
there, because the delete in the archive still travelled.

### M3 - a private folder is taken for the shared one that lay there

**Shows a note to someone it is not for.** Ordinary use, seldom. New since 1.1.1. `shared-folder-in-the-archive.mts`, rounds 3 and 4.

The owner's shared folder `Team` lies in the archive. On Windows it was deleted there - each device's own since 1.1.23 -, and later
the person makes a private folder `Team` in the archive (round 3), or had one there all along (round 4). They rename that private
folder, or move it out. `Folders` takes it for the shared folder moving: its record goes to the new place on every device, the notes
in it whose names both folders have are merged, and Pia reads the private `Hub.md` in hers. Nobody is asked. One private note that
Pia's folder does not have is asked about, as something moved in.

Cause: `followFolderRename` and `moveFolder` go by the path alone: a folder renamed at the record's place is the shared one. Whether
this device has anything of the shared folder there is not asked - `placeHere` returns the record's place outright as long as any
folder lies at it, and looks no further. Nor would `holdsAt` see that the folder is a private one: it counts what the index knows, and
what a person makes in an excluded folder is in no index.

Fix: a folder renamed at the record's place is the shared one only where this device has something of it there (what `liveIn` tells
by where each note lay here). In an excluded folder, where a delete says nothing to the others, that has to be asked each time.

### M4 - "the server lost its data", where it did not

**Stops the sync of these notes until answered.** Ordinary use, likely. `a-second-person-given-the-note.mts`.

A note is shared with Pia without its history, which is what the dialog offers first. Nobody writes in it. Then the owner shares it
with a second person as well, or takes it from Pia and gives it to her again, while her device is on. At her next connection - a start,
or the network gone for a moment - Pia's device holds the note and asks her what to do about a server that has lost its data. Until
she answers, nothing she writes in it goes out. If she takes the server's version, what she had not sent is taken out of the note; a
copy is in the backups. For a shared folder it is every note in it that nobody wrote in since (round 4). With one line written in the
note in between (`on-its-own-in-ordinary-use.mts`, 6 and 10), or Pia away while it is shared (round 3), it does not happen.

Cause: what stands at the start of Pia's log is a starting snapshot. Sharing with the next person makes it anew under the next epoch,
at the same place. Invariant 19 knows this case - `VaultSocket.applySnapshot`, `reKeyed` -, but it compares the snapshot's epoch with
the *room's*, which the rotation has already moved on while the device looked on. So the new snapshot looks like the old one at the
same place with other bytes: another log. Confirmed: with that one condition taken out for a moment, rounds 1 and 4 passed.

Fix: the place in the log keeps the epoch its snapshot was made under, and that is what is compared.

*Reasoned:* making a link does the same, since it moves the epoch and makes a starting snapshot.

1.1.1: the same (rounds 1, 2 and 4 run there). It came up while asking whether what Pia writes always arrives.

### M5 - a note that left the folder is written under its key

**Shows a note to someone it is not for, but needs a malicious server and a member of the folder.**
`put-into-the-folder-by-a-writer.mts`, rounds 1 and 3.

Pia has a note on its own, by the key its owner sealed for her. 1.1.23 uses that key only while her index does not have the note in the
folder the server names, and her index can be brought to say so:

- **round 3**: the note was in `Team`, which Pia has too, and its owner moved it out. Her entry goes on naming the folder - nothing
  takes that off it. The server says that the note's *new* epoch is tied to `Team` as well. Pia's next change goes out under a key that
  everyone in `Team` holds;
- **round 1**: the note was never in `Team`. Quin, who may write there, names its id in the folder's document, and the server ties it.
  Pia's device takes the note into the folder and writes under the folder's key. The owner's device is not taken in.

In both the owner never sees what she wrote, and her cloud says "synced".

Fix: where the owner sealed a key for the epoch to this account, that key is the one to write with, whatever the index and the server
say about a folder. For an honest server the two are the same key. And an entry whose folder's document says it left (`leftAt`) should
not go on naming the folder.

1.1.1: the same, both rounds.

---

## Low

### L1 - asked about instead of brought back

`folders-in-and-out-of-the-archive.mts`, round 2. A note in the archive is deleted on Windows while Obsidian is closed, and taken out
of the archive on the Mac. `docs/PHASE4.md` says it is out on every device then, "those that had deleted it included". At its start
Windows asks instead where the note went. Nothing is lost by it, but whoever answers "deleted" deletes it everywhere. Pictures come
back as written. 1.1.1 does not ask, and brings it back.

### L2 - the folder's role wins, not the higher one

`on-its-own-in-ordinary-use.mts`, rounds 12 and 13. Pia is given a note to write and its folder to read, in either order.
`docs/PHASE7.md` says that the higher role counts, and the server goes by that. Her device goes by the folder alone (`Folders.roleOf`): the
editor is read-only, and what she writes into the file is taken back - a copy is in the backups - under a cloud that says "synced".
1.1.1: the same.

### L3 - a change that waits for its key is not tried again by itself

`on-its-own-in-ordinary-use.mts`, round 15 (`KNOWN`). When the server does not answer for a note's keys at the moment something is to
be sent, `VaultSocket.preparePush` gives up ("no key to send") and sets no timer, unlike where the packing waits. The change goes out
with the next one or the next connection. The cloud says "unsent" until then, which is true. Not run on 1.1.1.

### L4 - a member of the folder takes away a note that left it

`put-into-the-folder-by-a-writer.mts`, round 2 (`KNOWN`). As in M5, round 3, Pia's entry still names the folder the note was moved out
of. Quin, who may write in the folder, brings the note back in the folder's document and deletes it there: it goes into the trash of
Pia's vault, who has it on its own. The owner's is untouched. The honest server suffices. 1.1.1: the same. The second half of M5's fix
closes it.

### L5 - the only change there is, left in the archive as a conflict

`changed-away-while-it-is-archived.mts`, round 1. A picture is changed on Windows without a network, outside the archive, while the Mac
moves it into the archive. Back online both have written the file's entry, and a `Y.Map` keeps one of the two, by client id. If it is
the Mac's, Windows takes its own change for one side of a conflict - the Mac only moved the picture -, and puts it beside the picture
as `Pic (conflict ...).png`, in the archive by then. There it stays: taken out again, the picture is the old one on every device, and the
change lies in the archive of Windows, where a notice named it when it happened. If it is Windows', the change arrives and the
archiving is undone (round 2, `KNOWN`).

Without an exclusion the same happens, but the second file reaches both devices (round 3): a conflict too many, and old. New is that in
an excluded folder the copy goes nowhere. Fix: an entry that differs only in its path, its content the one this device's change was made
from, is no other version - the change is sent into it. Or at least the copy lies outside the archive, where the picture was.

**`npm run test:audit21` fails by this every other time or so**: round 3 of `next-to-the-exclusions.mts` leaves the client ids to chance
(5 of 8 runs of it here failed, and the one in the whole set). Where it was green on 1.1.23, that was luck. Whatever is decided about
L5, that round needs the ids set, as here.

---

## What held

Question 1, all with notes, most with pictures too:
- a whole folder moved in and out with something of the other device's own at one of the places, with that device closed meanwhile,
  edited by another app while closed, deleted with only the folder's event, moved in by hand while Obsidian was closed (asked, nothing
  gone); moved out and deleted right after: that delete travels (`folders-in-and-out-of-the-archive.mts`, rounds 1 and 3 to 6);
- a shared folder in the archive while others add to it; deleted on one device and taken out on the other; a private note moved into it
  is asked about; one note taken out of it (`shared-folder-in-the-archive.mts`, rounds 1, 2, 5, 6);
- the other side of it (`deleted-or-ended-elsewhere-while-archived.mts`, 6 rounds): deleted outside the archive on a device without a
  network while archived and written in on the other - what was written stays; the share of an archived note or folder ends - the
  person's file is as they left it and goes to nobody; someone else's shared folder deleted in the archive leaves the owner's alone;
- an exclusion made while things lie there, known on one device before the other, and taken back by one before the other
  (`an-exclusion-that-comes-late.mts`, 5 rounds): both sides' texts and pictures are kept, nothing is deleted elsewhere, and what was
  deleted in the archive comes back as `docs/PHASE4.md` says;
- **by chance**: `fuzz-exclusions.mts`, two devices making, writing, deleting, renaming, archiving, moving about in the archive and
  taking out again, with things of their own at the same names in it, with or without a network, restarted in between. 38 runs with
  notes and 35 with files, of 40 to 55 steps: no text in another's file, nothing private on the other device, nothing gone that nobody
  deleted. It leaves out M2's case on purpose, two notes moved to one place at one moment, and shares nothing with anyone.

Question 2:
- ordinary use (`on-its-own-in-ordinary-use.mts`, 16 rounds; all but those of L2 pass): given before the folder is shared and after,
  Pia away with unsent changes while the note joins the folder, while someone is revoked, while it is given again; restarted, edited
  while closed; the folder given too and taken again; the folder's share ended and begun anew; moved into another shared folder; read
  to write and back; the epoch moved by the owner's other device; made a reader of the folder with unsent changes. Each time what she
  wrote arrived, and so did the owner's, and the cloud said "synced" once it had;
- a note she has both ways, moved out of the folder, and the folder then taken from her, ended, or deleted by her: the note goes on both
  ways (`given-twice-and-moved-out.mts`, 4 rounds);
- the server's lies of the twenty-first audit (`audit21/on-its-own-and-a-lying-server.mts`) still get nothing. *Reasoned:* a tie to a
  folder epoch below the folder's floor is refused (`folderBehind`), one to another folder is written under the owner's sealed key or
  not at all, no tie at all gives that same key, and presence and the check before a push take the same way (`writtenUnder`). A server
  that keeps back a newer key keeps Pia writing under the older one until she hears: the residual risk already accepted.

## Notes

- **Two devices that do not know of the exclusion alike.** Deleted on Windows before it hears of the exclusion, an unchanged picture in
  the Mac's archive goes into the trash there too; one written in since stays (`an-exclusion-that-comes-late.mts`, round 2, `KNOWN`).
  The same for a note deleted outside the archive while the Mac put it in (`deleted-or-ended-…`, round 2, `KNOWN`). By the rule either
  is right: the delete was one outside an excluded folder.
- **A shared folder deleted in a member's archive** stays in their list of shared folders with its place in the archive, and nothing of
  it comes back there. As documented; the Shared tab is where to leave it.

## Checks

Run on 1.1.23 from this worktree, one script at a time:

- `node scripts/test-audit.mjs 22`, every script and round once more at the end: failing are `a-second-person-given-the-note` 1, 2, 4, 5
  (M4); `private-text-in-an-archived-shared-note` 1, 2, 3, 5, 6, `typing-on-in-an-archived-note` 1, 2 and `drawn-on-in-the-archive` 1, 2
  (M1); `private-note-where-an-own-shared-one-is` 1 to 4 and `archived-on-two-devices` 1, 3, 4 (M2); `shared-folder-in-the-archive` 3, 4
  (M3); `put-into-the-folder-by-a-writer` 1, 3 (M5); `folders-in-and-out-of-the-archive` 2 (L1); `on-its-own-in-ordinary-use` 12, 13
  (L2); `changed-away-while-it-is-archived` 1 (L5). Every other round passes, L3 and L4 as `KNOWN`.
- `node scripts/test-audit.mjs 21`: 19 of 20 scripts pass. `next-to-the-exclusions.mts` failed in round 3, by chance: L5.
- `fuzz-exclusions.mts`: seeds 1 to 8 and 20 to 49 with notes, 1 to 10 and 50 to 74 with files (`MYCEL_FUZZ_FILES=1`): no fault. The
  first run of seeds 1 to 8 named one, seed 7: a note archived and deleted there by the one device that ever had it. That was the
  script's rule, not the plugin's fault; the rule now goes by who had what, and those seeds were run again with it.
- On 1.1.1: the rounds named at each finding.

## Not done

- Obsidian itself. That an editor stays bound while its note is moved (M1) is the harness's view of it; the code has nothing that
  would let go.
- A rollback, the Time Machine, links and the backup server together with exclusions.
- The fuzz shares nothing: the leaks of M1 to M3 are not what it can find.
- `drawn-on-in-the-archive.mts` was not run on 1.1.1 (files did not follow there), nor L3.
