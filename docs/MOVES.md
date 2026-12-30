# Moves nobody saw (1.0.7)

Decided with the user on 2026-12-08, after they moved a note and connected a vault whose notes lay in other folders than
the server's: the two copies went apart on their devices.

## The problem

A note is a document id, not a path (invariant 5), and a move travels as a rename of its index entry. Mycel learns about
the move only from Obsidian's rename event (`DocStore.onRename`, `AttachmentStore.onRename`). Without that event, the next
start sees two things that have nothing to do with each other:

- **At the old place**, the index has a note whose file is missing. `pullMissing` brings it back from the server.
- **At the new place**, there is a file the index does not know. The scan makes a new note of it and uploads it.

The note then exists twice, on every device. A file (attachment) moved like that turns up twice on the other devices. On
this device the old one stays missing, because a file this device had is fetched again only when its entry changes.

**When the event is missing:**

- **(a) Mycel was not running.** Obsidian was closed, *Sync this vault* was off, or the device was signed out. The same
  happens when Obsidian started offline and was closed before the server ever answered. A rename made then waits in
  memory until the vault index arrives (`early`), and is lost when Obsidian closes.
- **(b) The move happened outside Obsidian** (a file manager, git, another sync tool) while Obsidian was closed.
  - While Obsidian is open, it reports such a move as a delete and a create. The note is then deleted and made anew,
    with its history left behind on the deleted one, which stays restorable from the trash. No copy is left twice, so
    this case is not covered here.
- **(c) A device new to the vault** (`Joining`, invariant 34) whose notes lie in other folders than the server's. The
  comparison lists them as *only here* and *only on the server*.

Offline with Mycel running is fine. The rename goes into the device's own copy of the index, which survives a restart
(IndexedDB) and is sent once the server answers.

## Decisions (the user)

- **M1. Always asked.** Every move nobody saw is asked about: at every start of a device that synced before, and in the
  joining window of a device new to the vault. Not only at the first connection.
- **M2. By name.** A candidate is a file with the same name and extension, ignoring case, in another folder. A note both
  renamed and moved is not looked for yet (the user: by name covers most cases; not to over-engineer).
- **M3. Content as a percentage.** The share of lines the two versions have in common, from a line diff, not letter by
  letter: two versions of one note may differ and still be the same note.
  - Every candidate is shown with its percentage, sorted by it. Below 50 % it is marked *differs a lot*.
  - No cosine similarity and no embeddings. Matched by name, the pairs to compare are few, and a line diff of each is
    cheap. Matching by content alone would compare every note with every other, which would want word vectors and an
    index. That is left for later, if names turn out not to be enough.
- **M4. The person decides, every time.** Nothing is chosen in advance, a unique name included. A window shows both
  versions side by side.
- **M5. The place, then the content.**
  - Once a move is confirmed, the person chooses which place stays: this device's or the server's.
  - The content is merged:
    - A device that synced before has a base (the text both last agreed on), so the merge is three ways, as any edit
      made here.
    - Without a base (joining), the merge goes as joining merges.
    - What does not merge cleanly goes to *Compare versions*.
- **M6. Files.** The same content is *identical*. Other content is *different content*, with a preview for pictures. The
  person decides either way.
- **M7. Probably deleted.** A note or file missing here with no candidate is offered as deleted (to the trash,
  restorable) or brought back.
- **M8. The last change, everywhere.** Both sides show when they last changed: in this window, in the joining window,
  and in *Compare versions*.

- **M9. A shared folder first, as a whole** (the user, 2026-12-29, for 1.1.18). Nothing of a shared folder is at its place
  any more: it is asked about once, before its notes - where it is now, deleted, or to be brought back. Only the notes
  that did not come along are asked about by themselves afterwards. Until 1.1.17 where the folder went was concluded from
  the answers about its notes, and four audits in a row found another order of answers that ended its share.

## How it works

### Finding them (`sync/Moves.ts`)

The search reads the vault index, the device's records (`StateStore`) and the vault. It changes nothing.

- **Gone here:** a live index entry (a note or a file) that this device agreed on: it has a record of it, with the path
  where it last had it. The file is missing both at the index's path and at that recorded path. Excluded paths are
  skipped.
- **Renamed by the letters' case alone** (`followCase`, 1.1.20): `Notes` to `notes` is the same place to most devices. Nothing is
  asked: the index is told, a shared folder first with what lies in it, before anything else is looked for.
- **Its place taken** (`findDisplaced`, 1.1.20): "Team" became "Team 2025", and another folder is "Team" now, both with a
  `README.md`. That file is not this folder's, though the index says so. A shared folder counts as gone from its place when nothing
  of it is there as this device last had it, more than half of it lies elsewhere, each at its place in the folder, and
  something of it is either gone from here or, there, exactly the file this device last had. The files at its old place are then
  nobody's until answered (`displaced` in both stores), over a restart too (`FileState.displaced`). A file that is, to the letter, what
  another note last said that is gone from its own place counts as that one's wherever the rest of the folder is - thrown away, say -,
  and also where the note asked about is shared on its own (1.1.21). A copy made beside a folder that was then changed looks the same, so its
  own place is offered as well, last: "It is still here".
- **New here:** a file in the vault that the index does not know at its path and this device has no record of.
- **The match:** a *gone* entry and *new* files with the same name (`pathKey` of the last segment). Each new file can be
  the candidate of several gone entries; once it is taken for one, it drops out of the others.
- **Not unseen:** a path named by any vault event since the session was built - a rename, delete or create - had its
  event, which is carried out (or waits in `early` for the index). Such a path is never taken for an unseen move: a
  rename made while the index was on its way would otherwise be asked about.
- **The percentage for notes:** `listDiff` over the lines of both texts, `2 × common / (lines here + lines there)`. "There"
  is the note's document as the server has it (`serverText`, which opens the note and catches it up); if that is not
  known in time, the percentage is left out ("not compared"), never guessed.
- **For files:** "identical" when the content hash equals the entry's hash, otherwise "different content".

**When it runs:**

- At every start, in `SyncSession.start`, once the index arrived and the joining decided. That is before the store
  starts, so nothing found is pulled or uploaded first.
- A device new to the vault finds nothing then: it has no records. Its joining window asks instead (below).

### Holding

What waits for the person is held. The gone note is not pulled back (`DocStore.pullMissing`, `pull`); a gone file is
not fetched again (`followOne`). The new file is not taken in (`DocStore.syncFile`, `AttachmentStore.syncLocal`).
Everything else syncs.

- Holds live in memory. A start finds the same things again, because nothing about them changed.
- *Later* (closing the window) leaves them held until the next start, which asks again. A notice with a button, kept in
  the notification center, opens the window again.
- **What happens meanwhile** (1.1.20): a file that was found is renamed, and asked about where it is then - or, back at its
  note's place, no more; deleted, it is no candidate any more (`Moves.renamed`, `gone`). A share that ends takes its question along to
  the note that carries on, and a note deleted elsewhere is not asked about (`tidy`).
- **What comes to lie at a place asked about** (1.1.21, `made`, `renamedHere`) - made there, or another note moved there - is held as
  well: the index still has the missing note at it, and the new text would be that note's, for whoever it is shared with. It joins the
  question, a notice with *Decide…* says so, and it is taken in, or gets its place, once the question is answered (`carryOn`), after a
  restart too (`waitsAt`, 1.1.22). Only the missing note itself, put back by hand, answers it: the file that was found elsewhere, or
  one that says what the note last did and no other note says - an empty one never (`asLast`, 1.1.22). A shared folder is back only
  with more than half of what was gone from it. What another device put there is that one's by the index, and answers nothing.
  All of that holds for private notes as for shared ones, after a restart too (`renamedInto`, 1.1.23).
- Where a shared folder lay is kept until it is answered (`asked:` in `folders.json`): another one the person placed there
  makes its record move away, and the next start no longer knew it as gone.
- An answer checks first that its premise still holds: the new file is still there, and the entry is still gone. If not,
  the answer says so and does nothing.

**A shared folder** that is gone (`Moves.findFolders`) is found at the start, before anything is pulled: every note and
file of it this device had there is gone, and its place is no folder any more - or it is one, and what was found
elsewhere lies together in a folder that holds little else (two that swapped names). Or another folder has its place by now, with
files of the same names (`findDisplaced`, 1.1.20, below). A candidate is a folder in which
its notes lie at their places in the shared one, with how many were found there and how many other notes and files it
holds. Until answered, nothing new of the folder comes to this device (`holdFolder`): a note somebody else added made its
old place a folder again, and every note that had moved then left the share. Nor does anything on the device lie in it
(`Folders.missing`): no mark, nothing shared by being made there.

### The window (`history/MovesModal.ts`)

The window opens over everything at the start. It is titled *Moved or deleted while Mycel was not running?* and says
that nothing of these syncs until decided, and everything else syncs as usual. It shows one card per gone note or file:

- **The card's header:** the server's place and the time of the last change there. For a note, that is the author's time
  of its newest change; for a file, the time its entry was written.
- **Each candidate:** its place here, its last change here (the file's modification time) and its percentage. It has
  *View*, *Moved here - keep this place* and *Moved here - keep the server's place*.
- **Under the candidates:** *Deleted* (to the trash, restorable) and *Bring it back*.
- **After an answer:** each answer is carried out at once (`busy`), and the card then says what was done (memory:
  every action confirms when it is done). Candidates no answer took become notes or files of their own.
- **Someone else's note** (shared with this account) offers no *Deleted*: deleting it here would leave the share. It can
  be brought back, and deleted then on purpose.
- **A shared folder** has one card, before all others: *It is here now* and *Put it back* for each folder it may be, then
  *Deleted*, *Bring it back* and *Ask about each note*. What else lies in such a folder is said, with what choosing it
  means: what is added there later is shared.
- **Someone else's folder:** a file in it offers no *Deleted* either, as a note does not.
- **Many at once** (a reorganized vault): with two or more moves that have a single candidate at least half alike (a
  file: identical), *All: keep this device's places* and *All: keep the server's places* answer those, each with its own
  file. The rest is left for a click each. This is not choosing in advance (M4): the person presses it.

*View* opens both versions side by side, read only.

- For a note: line beside line (`alignVersions`), what differs marked, the percentage and both places and times on top.
- For a picture: both images.
- For any other file: name, size, time, and whether the content is the same.

### Carrying it out

- **Moved, this device's place** (`DocStore.takeMove`, `AttachmentStore.takeMove`): first the rename event that never
  came, carried out as it would have been (`onRename(file, the index's path)`): the index entry renamed, the record's
  path moved along, the rename told to whoever listens (shared folders). Then the file and the note are reconciled:
  - A note: three ways against the base, so what was written on both sides stays, and a conflict keeps both and goes to
    *Compare versions*.
  - A file: by its base hash (invariant 24). Changed on both sides, it is kept twice.
- **Moved, the server's place:** the file is moved back to the index's path (`vault.rename`, invariant 22 - links stay as
  they are), the record's path moved, then reconciled the same way. If another file took the place meanwhile, nothing
  is done and the card says so.
- **A shared folder** asked about (M9) is carried out as said, through `Folders`; nothing is concluded from what was
  answered about its notes one by one. A single note's answer is that note's alone: kept outside its folder by the owner,
  it is no longer shared, as with Obsidian open, and its card says so beforehand.
  - *It is here now* (`movedTo`): the folder's record and the place of every note and file in it move there in one step,
    then each file found is taken for its note (`foundAt`). Another shared folder that lay there and is still asked about
    makes room under a free name; one that lies there still refuses it.
  - *Put it back* and *Bring it back* (`staysAt`): a folder is made at its place again, then each of its notes is moved
    back or pulled.
  - *Deleted* (`deletedWhole`): what the vault has of it is deleted, and its share ends; someone else's is left. Only with
    the server reachable.
  - *Ask about each note*: the folder stays at its place, and its notes get cards of their own.
- **Deleted:** the delete event that never came (`onDelete(the index's path)`). The note gets a tombstone and is
  restorable from the trash; the text this device held is backed up first. A file's content stays on the server as a
  version.
- **Brought back:** the hold goes, and the note is pulled (`pull`) or the file fetched again (`pull(fileId, true)`).
- A text is backed up before anything replaces it, as everywhere (invariant 2).

### Joining (case c)

`Joining.compare` matches *only here* with *only on the server* by name, the same way, into `JoinPlan.moves`, with the
percentage (the server's text is read for these notes; a file's hash is compared).

The window shows them before its choices: *Moved, most likely*, one row each with both places, both times, the
percentage, *View*, and a choice of:

- *Same - keep this vault's place*;
- *Same - keep the server's place*;
- *Different*.

For all of them at once: the same three. Choosing *Merge*, *Take the server's* or *Overwrite* with rows left open asks
first, and those rows count as *different*: kept as two, as before.

Carried out after the copy of the vault and before the choice:

- *this vault's place*: the index entry is renamed to the path here;
- *the server's place*: the file here is moved to the server's path.

Either way the two become one path both have, and the chosen mode treats it like any path that differs: merged (without
a base, invariant 3), taken from the server, or overwriting it. *Deleted* and *Bring it back* are not offered there: a
new device has no record of anything.

### The last change

- **A note on the server:** the author's time of the newest change applied to its document, kept in memory as frames
  arrive (`DocStore.lastChange`). If no frame arrived since it was opened, it is the newest in the device's own history
  (`History.entries`), or unknown.
- **A file on the server:** its entry's `updatedAt`.
- **Here:** the file's modification time.
- **Shown in:** this window; the joining window, beside every note or file that differs and every move; *Compare
  versions*, whose reviews record both times when they are made (`Review.mineAt`, `theirsAt`). Reviews from before
  1.0.7 have none, and show none.

## Tests

`test:moves` (in-process server, the harness's devices):

- a note moved while a device was stopped: asked, the percentage, kept here; the other device follows the rename, with
  no duplicate anywhere;
- moved and edited while stopped, edited on the other device meanwhile: merged three ways;
- the server's place: the file moves back;
- deleted while stopped: *Deleted* leaves a tombstone, and the other device trashes it; *Bring it back* creates it again;
- two candidates of one name, sorted;
- a candidate left as different becomes a note of its own;
- *Later*: nothing pulled, nothing uploaded, asked again at the next start;
- a rename made before the index arrived is not asked about;
- a picture moved: identical, kept here, followed elsewhere;
- joining: a vault whose note lies in another folder - the pair listed with its percentage, each place;
- a shared folder, with an owner's two devices and a member: moved while a note was added to it; gone, one note deleted and
  the others brought back; two renamed, one to the other's old name; put into a private folder and back; a member's copy
  moved, then deleted; deleted by its owner.

The window, with a folder's card, in jsdom: `test:sync`. What the audits found about it: `test:audit16` to `test:audit18`.
