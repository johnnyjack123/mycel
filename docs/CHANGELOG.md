# Changelog

Newest first. What each version changed and, where it fixed a bug, how the fix was
verified. `docs/PROGRESS.md` holds only the current state.

"Checked by putting the bug back" means: the old behaviour was restored in the source,
the suite run, the new checks seen failing (and nothing else), the fix restored.

## 1.2 - the operator's backup, and merging a canvas, released (2026-12-31)

- **1.2.0** (2026-12-31, branch `release/1.2.0`, tagged `1.2.0`) - **the third release.** Everything since 1.1.1, built as 1.1.2 to
  1.1.24, with the audits before it (`docs/AUDIT12.md` to `docs/AUDIT22.md`). Above all:
  - **The whole sync server backed up** by a backup server, as ciphertext, and restored whole (1.1.2, `docs/SERVERBACKUP.md`); every
    backup read again in turn, so that a damaged one is found early (1.1.3).
  - **A canvas changed on two devices is merged** card by card, also while both draw on it (1.1.4, 1.1.6, 1.1.12).
  - **Files Android reports as empty** no longer empty a note or picture elsewhere (1.1.7, 1.1.8).
  - **A name one device cannot give** - `What now?` on Windows - no longer stops a note there (1.1.13), and a note renamed while
    another device was off no longer comes back at its old place (1.1.12).
  - **What lies in an excluded folder is each device's own** (1.1.22 to 1.1.24).
  - **The settings are Obsidian's own pages** now (1.1.9): 1.2 needs Obsidian 1.13.1. An older one keeps Mycel 1.1.1.
  - **New since 1.1.24,** found when 1.2.0 ran in Obsidian itself before the release:
    - **A start cut short made the device forget what it had agreed on with the server** (since September). Stopped before the
      server had answered - Mycel updated or its sync restarted right after Obsidian started, a database that did not open -, the
      sync saved that state before it had read it. The next start then asked about nothing moved while Obsidian was closed, took
      the moved files for new ones, and brought back for everyone what had been deleted elsewhere. No text was lost. The state is
      read before anything else is built now, and never saved unread (`StateStore.load`; `test:moves`, "cut short", failing on
      1.1.24).
    - **A share ended and given again twice within a second** could leave an empty copy, or the note given last standing still until
      a restart. The word that a first copy was made reached the server only after the second end and was taken for that one's,
      whose history was dropped; and a second end arriving before the server had answered was taken for the first. The word names
      its end now (`ForkDoneRequest.endedAt`), and the note is free as soon as it carries on here (`test:audit21`,
      `shared-again.mts`, 9 and 10, failing before; the release's own CI run found it).
    - **`ws` 8.23.4** on the server: four advisories of 2026-12-30 let anyone who reaches a server fill its memory or end its
      process. Notes were never at risk. Update the server.
    - **The directory's review names some twenty places now, not 130:** what the servers use of Node is imported in one file
      (`shared/node/builtins.ts`), and so are the backup server's requests and the elements the link's page makes. The page's
      print styles do without `!important`.
  - **Known:** a share that lacked something before 1.1.18 is not mended by the update - end it and share anew. The low findings of the
    last audit (`docs/AUDIT22.md`, L1 to L5), three older things seen on its way and five small ones seen in Obsidian
    (`docs/PROGRESS.md`, "Next") come in a patch.
- **1.1.24** (2026-12-30, branch `fix/audit-22`) - **The twenty-second audit's medium findings, fixed** (`docs/AUDIT22.md`: five
  medium, five low; the last round before 1.2.0, of two questions).
  - **What is written in an excluded folder stays there.** A note still shared, moved into the archive and written on there, sent that
    text to its people with the next change from elsewhere, or with every keystroke in an editor left open; a picture or canvas did
    the same (M1). A copy written in is neither sent nor written over until it is moved out, and merged then.
  - **A private note is never folded into a shared one of its name** (M2): lying where an own shared note came to lie, it was taken for
    that one, and its text went to everyone in it. It is a note of its own beside it now, `(own copy)`; so is a picture.
  - **A private folder where an archived shared one had lain** became the shared one when it was moved out (M3).
  - **"The server lost its data" was asked where it did not** (M4): sharing a note with a second person makes its starting point anew
    at the same place in the log, and the first person's device took that for another log.
  - **A note that had left a shared folder,** given to someone on its own, was written under the folder's key where a malicious server
    said so (M5). The key its owner sealed decides now.
  - **Checked by** the audit's scripts (`test:audit22`, each with a finding failing on 1.1.23) and one written with the fixes.
- **1.1.23** (2026-12-30, branch `fix/audit-21`) - **The twenty-first audit's findings, fixed** (`docs/AUDIT21.md`: two medium, four
  low, and three of the five older ones it came across).
  - **What lies in an excluded folder is each device's own.** Deleted there, a note or picture went to the trash on every device; so did
    the one another device had archived under the name of something this one had there. A delete in an excluded folder is this device's
    alone now, a name taken there gets a second one, and only a move out of it is told (M1, M2; `docs/PHASE4.md`).
  - **A note of a shared folder given to someone on its own:** what they wrote never left their device (O1, since 0.9.9). It is written
    under the key its owner sealed for them, and never under a folder's the server names.
  - **A folder given again** to someone with two devices on left its notes as `A 2.md` (L1); **a picture made in a shared folder** that
    was renamed at once, or made with no network, was asked about as if moved in (L2, O3), and one its owner took out, at every start
    (O2); **one brought back from the trash** after its share had ended was still the share's (L4).
  - **A private note renamed to a place asked about** was mixed with the one missing there after a restart (L3).
  - **Checked by** the audit's scripts (`test:audit21`, each with a finding failing on 1.1.22) and two written with the fixes, one with
    a server that lies about a note's folder.
- **1.1.22** (2026-12-30, branch `fix/audit-20`) - **The twentieth audit's findings, fixed** (`docs/AUDIT20.md`: four medium, two
  low; it read the fixes of 1.1.21, which never reached `main` without these).
  - **A picture moved into an excluded folder** stayed where it was on the other devices, and deleting that leftover threw the
    archived one away (M3, new in 1.1.21). It goes to the excluded folder everywhere now, as a note does.
  - **A new note in a shared folder never reached anyone** when it was made at a name just given up and the folder was renamed within
    two seconds (M4, new in 1.1.21); its cloud said synced. A note its folder never heard of is told by the next pass, whatever came
    in between.
  - **While the window asks where something is:** an empty note made in a private folder of the shared one's old name had the folder
    shared there again, with everything private in it (M1). It takes more than half of the folder now, by texts no other note has. And
    a note another device put at the place of one asked about was taken for that one, whose text it replaced everywhere (M2).
  - **A file that cannot be deleted while there is no network** was read again every 50 ms (L1), and a note put at a place asked about
    was "most likely deleted" after a restart (L2).
  - **Checked by** the audit's scripts (`test:audit20`, each with a finding failing on 1.1.21) and one written with the fixes.
- **1.1.21** (2026-12-30, branch `fix/audit-19`) - **The nineteenth audit's findings, fixed** (`docs/AUDIT19.md`: five medium, five
  low; it read the fixes of 1.1.18 to 1.1.20). None came with those; most are as old as 1.1.1.
  - **A file another program has open could not be deleted, and then took the place of the one that has its name now** (M3): the old
    report, open in a PDF reader on Windows, replaced the new one on every device. It stays what it was until it can be deleted, a
    notice says so after a while, and the new one comes then.
  - **A note opened just as another one took its place** got the text of the deleted one, on every device (M4).
  - **Moved and changed at once on one device**, a folder with many notes kept old texts on another, and the cloud said synced (M5).
  - **While the window asks where a shared folder is,** a private file made anew at its old place went to the folder's people (M1);
    so did one of the same name when the shared folder had been thrown away and a private one had its name (M2). Whatever comes to lie
    there waits for the answer now, and a notice says so.
  - **In a shared folder:** a file deleted and made anew within two seconds was `Plan 2.md` for everyone else for good (L2), and so
    were names passed on from one note to another; Obsidian closed within two seconds of a delete or a rename undid the one and lost
    the other (L3); a note thrown away while its folder was being shared kept the folder from being shared without history (L5) - a
    folder in that state heals by itself.
  - **A note thrown away right after another at its name** came back (L1), and a copy put in the original's place left a file behind (L4).
  - **Shared a second time:** someone taken out of a shared folder and given it again got an empty one, for good. The same for a note
    its owner took out of the folder and put back, or moved into another folder the same person is in. They come in again now, beside
    the copies kept.
  - **A picture or PDF kept from a share that was over** stayed tied to it: what the person changed in it went to everyone once the
    folder or note was shared with them again. And a folder its owner stopped sharing went out without its files when shared anew.
  - **Checked by** the audit's scripts (`test:audit19`, each with a finding failing on 1.1.20) and four written with the fixes, one of
    them after a red run in CI, on a computer slower than the one they were written on.
- **1.1.20** (2026-12-30, branch `fix/audit-18`) - **The eighteenth audit's findings, fixed** (`docs/AUDIT18.md`: six medium, three
  low; it read the fixes of 1.1.18), **and what turned up while fixing them.** Most are as old as 1.1.1.
  - **A note deleted and another put in its place** - a new `README.md` for the old one, the next "Untitled" - came out wrong on a
    device that was away: the deleted text was merged into the new note, everywhere, or took the place of a note moved there.
  - **A change could be missing on one device for good** (M1), with everything its writer wrote after it, when the server did not
    answer for a moment just as access to a note or folder had changed, and something was typed meanwhile.
  - **A folder or note renamed by its letters' case alone while Obsidian was closed** (`Notes` to `notes`) became two that never
    met (M2). It is followed as any rename now, on every device.
  - **A picture or canvas renamed, or moved with its folder, and then changed** lost the version before from its history, and the
    server its content (M3).
  - **A folder that took a shared one's old name while Obsidian was closed** sent its `README.md` to the shared folder's people (M4).
    The window asks where the shared folder is now, before anything is sent.
  - **A note taken out of a shared folder while someone renamed the rest** took the share along to where it went (M6).
  - **The window about a shared folder:** both questions about two folders are there again after a restart (M5); private things in
    the place chosen are asked about, and no longer go out when the folder is shared with one more person (L1); a "Deleted" that failed
    leaves nothing behind (L2); a share that ends or a rename meanwhile is followed while the window is open (L3).
  - **Waiting for the next change, or a restart, with a slow server or device:** a new note whose server answered later than five
    seconds stayed where it was made; a note renamed and written in at once kept its old text elsewhere; a link to a note the others
    lack was not asked about.
  - **Checked by** the audit's scripts (`test:audit18`, each failing on 1.1.18) and three written with the fixes.
- **1.1.19** (2026-12-30, branch `fix/audit-18`) - **A note or file deleted in a shared folder came back when someone's device was
  just taking it over.** Taken over, or renamed because the folder said so, it was recorded as changed at that moment; a delete made
  a little earlier and still on its way was then older than the "change", and that device brought it back for everyone. As old as
  shared folders. What a vault records doing as the folder says now carries when the change it followed was made (`Followed`,
  `changedAt`), and only that is weighed. 1.1.18 itself was never published: its CI run failed on this - the last scene of
  `test:audit17` on a slow machine -, and it was merged into `main` all the same, by mistake.
  - **Checked by** `test:folders` ("taken over": three of its checks fail on 1.1.17) and that scene, four at once on one core.
  - CI runs the audits' scripts four at once, in two of six groups: 8 minutes instead of 18.
- **1.1.18** (2026-12-30, branch `fix/audit-17`) - **The seventeenth audit's findings, fixed** (`docs/AUDIT17.md`: four medium, four
  low; it read the fixes of 1.1.17). All of them are as old as 1.1.1.
  - **Someone a note or folder is shared with, without its history or through a link, could miss a change for good** (M4), and
    everything built on it, when another device sent it in the moment of sharing - for a folder, Mycel itself did. Nothing said
    so. **A share made before that lacks something is not mended by this version:** end it and share anew.
  - **A shared folder gone from its place while Obsidian was closed is asked about once, as a whole** (the user's decision,
    `docs/MOVES.md`, M9): where it is now, put back, deleted, brought back, or each note by itself. Until 1.1.17 that was
    concluded from the answers about its notes, and in some orders every note left its share (M1), the whole share ended (M2),
    or two shared folders became one (M3).
  - **A member is asked too** when their copy of a shared folder moved (L3), and a picture in someone else's folder no longer
    offers *Deleted*, which left the whole folder.
  - **A note deleted in a folder shared a moment ago came back on every device** (L4). A folder's first change also reaches the
    account's other devices at once now, not up to five seconds later.
  - **Checked by** the audit's scripts (`test:audit17`, each failing on 1.1.17) and new checks in `test:moves` ("shared folder")
    and `test:sync` (the folder's card).
- **1.1.17** (2026-12-29, branch `fix/audit-16`) - **The sixteenth audit's findings, fixed** (`docs/AUDIT16.md`: three medium, two
  low; it read the fixes of 1.1.16). All concern when a shared folder counts as moved or deleted. No text was lost by any of them.
  - **A private folder begun in the empty one a shared folder left behind** was marked as shared there, and renamed it was the shared
    one (M1, new in 1.1.16). Such a folder is the vault's own now, and a notice says so with the first note made in it.
  - **One note deleted while Obsidian was closed could end the share of its whole folder** (M2, since 1.0.7), when the folder had
    moved meanwhile. Only a folder of which nothing is left on the device counts as deleted.
  - **A private folder the notes of a shared one were put into** no longer becomes the shared one when its own notes were written
    while Obsidian was closed, or the vault had just been connected (M3).
  - **A shared folder renamed while Obsidian was closed** is followed again (L1): a note made in it before the question was answered,
    or an old name kept on the device, stopped that in 1.1.16. The answers about its notes are weighed together, not one by one.
  - **Two shared folders in one place after a rollback** (L2), when one of them had to keep its name.
  - **Two notices more:** a shared folder deleted here is no longer shared; and one whose notes went where nothing says it moved
    too, with how to make that the shared folder.
  - **Checked by** the audit's scripts (`test:audit16`, each failing on 1.1.16) and new checks in `test:folders`.
- **1.1.16** (2026-12-29, branch `fix/audit-15`) - **The fifteenth audit's findings, fixed** (`docs/AUDIT15.md`: four medium, two
  low; it read the fixes of 1.1.15). **1.1.15 could make a private folder a shared one** (M2, M3): it told where a shared folder
  lies by where its notes are, and new notes in that folder then reached the others unasked. No text was lost by any of them.
  - **Each device remembers where a shared folder lies on it**, and nothing is concluded from its notes any more (M1, M2). One note
    of a folder this device cannot name (`Team?`), kept in `Inbox`, says nothing about `Inbox`; deleted, moved or renamed with
    it, the share of the folder goes on.
  - **A rollback moves a shared folder only to where it was shared then**, and never onto something else that lies there now (M3).
    Otherwise it stays, and the window names beforehand which notes leave it. Back to before it was shared, its notes leave it.
  - **Rolled back to a name this device cannot give** (M4), a shared folder keeps its name, its notes and its shares.
  - A moved file another program holds for itself alone no longer ends a moment of the Time Machine (L1). All notes of a shared
    folder put into its own subfolder no longer move the share there (L2).
  - **Found besides:** a shared folder's notes put into a private folder and the empty one deleted at once made the private one
    the shared one. In every version since 0.8.
  - **Found besides:** a shared canvas could stop going out, without a word, and stay so (since 1.1.13): when what this vault had
    held everything of someone else's version already, merging the two changed nothing, and the merge was taken for one that had
    never seen the other. Every later change on that canvas stayed in this vault with it, in a shared folder or note alike.
  - **Checked by** the audit's scripts (`test:audit15`, each failing on 1.1.15) and new checks in `test:folders`, `test:vault`,
    `test:merge` and `test:rollback`.
- **1.1.15** (2026-12-29, branch `fix/audit-14`) - **The fourteenth audit's findings, fixed** (`docs/AUDIT14.md`: three medium, three
  low; it read the fixes of 1.1.14). Most concern names one device gives and another cannot (`Team?` on Windows and Android).
  - **A shared folder with such a name**, renamed on the device that kept its old one, was not recognised as moving, and the share
    of its notes ended (M1, new in 1.1.14). Found besides: one note deleted in it there ended the share of the whole folder.
  - **Rolling back a shared folder's rename ended the share of every note in it** (M2, since 0.9.12, with any name). The folder
    goes back as one now and stays shared, and the window says before it runs which notes leave a shared folder.
  - **Two notes could be mixed** (M3, new in 1.1.13): named so a second time after it was renamed or deleted on the other device,
    a note was looked for at its old place, where another one lay by then, and in one order took that one's text.
  - **A file another program holds open** (L1) no longer stops the Time Machine, nor leaves the rest in the past at *Now*. It is named.
  - ***Undo…*, the marks and *Restore this version*** (L2) work for notes and folders under a name of their own on the device.
  - **A note made in such a folder** (L3) is not shared until the folder has a name every device can give; a notice says so.
  - **Checked by** the audit's scripts (`test:audit14`, each failing on 1.1.14) and new checks in `test:folders` ("kept
    folder", 12 of 18 failing on 1.1.14, nothing else) and `test:rollback` ("folder").
- **1.1.14** (2026-12-29, branch `fix/audit-13`) - **The thirteenth audit's findings, fixed** (`docs/AUDIT13.md`: one medium, three
  low; it read the fixes of 1.1.13). No text or file was lost by any of them. Three concern names one device gives and another cannot
  (`What now?.md` on Windows and Android), where the note keeps its old name.
  - **A shared folder moved on such a device** (M1) stayed shared at its old place when Obsidian did not name the folder among
    what moved: new notes no longer arrived on either side, and with the next move the share of every note in it ended.
  - **Such a note or file became two** (L1): a picture in a shared folder that moved, someone's note whose share ended, one
    moved while Obsidian was closed. Moved or deleted then, it is found, and comes back under the name it has there.
  - **The Time Machine and a rollback failed there for the whole vault** (L2). The past is shown in the note's own file now,
    and a file that cannot be written is marked in the overview while the rest goes on - whatever the reason.
  - **A shared folder's file could be held back for good**, shown as synced (L3): changed on one device of the one who shares
    it, after someone else had changed and deleted it. Only in 1.1.13.
  - Several such names bring one notice, not one each. The *Checks* card in *Backups* says that no older backup is let go of
    while a check fails, and `docs/BACKUP.md` how a damaged repository is repaired.
  - **Checked by** the audit's scripts (`test:audit13`, each failing on 1.1.13) and new checks in `test:moves`.
- **1.1.13** (2026-12-29, branch `fix/audit-12`) - **The twelfth audit's findings, fixed** (`docs/AUDIT12.md`: one high, three
  medium, five low; the audit before 1.2.0).
  - **A canvas drawn on by two devices could lose a card** (H1): one that arrived while the other device wrote its merge into the
    file counted as replaced by that merge. 13 of 300 cards were gone with nothing arranged, none now.
  - **A file in a shared folder or note could lose someone's version** (M1), when the one who shares it has two devices and one
    of them saved within the same half second. Both are kept now, a canvas merged. In every version since 0.8.1.
  - **A note renamed to a name another device cannot use stopped syncing there** (M2): `What now?.md`, named on a Mac, on
    Windows and Android. It keeps its old name there now, goes on syncing, and a notice says so; renamed there, it is
    renamed everywhere. The same for every other file. Only since 1.1.12.
  - **The backup server lets go of no backup of a sync server younger than 30 days** (M3), whatever that server says is to be
    kept: someone who took it over could have every earlier backup forgotten.
  - The Time Machine leaves a file alone that reads as empty on Android (L1), and such a file is held also when another app
    replaced it whole (L5). The same change made to a card on both devices no longer hides a card the other one added (L2).
  - The backup server finds a note's log that was emptied or is gone (L3), and lets go of no backup while the last check of
    the repository found an error (L4).
  - **Checked by** the audit's scripts (`test:audit12`, each failing on 1.1.12), new checks in `test:merge`, `test:moves`,
    `test:vault`, `test:backup` and `test:server-backup`.
- **1.1.12** (2026-12-28, branch `fix/canvas-sooner`) - **A canvas on two devices at once** (the user: closer to live than it
  is; `docs/PHASE4.md`, "Two devices drawing at the same time").
  - **Sent 0.2 s after Obsidian saved it**, not 2 s. Obsidian's own two seconds before it saves stay.
  - **One canvas instead of two files** when both devices save at the same moment, one of them saves twice before it hears of the
    other, or an open canvas saves over the version that just came in: merged against the last version both were made from.
  - **The later change is the one made later** - by when the canvas was saved, not when it was sent: a device back after
    hours won with a move older than the other's, and renaming the canvas counted as changing it.
  - **A card could go missing**: a canvas saved over the other device's version and sent only seconds later, the network
    slow or away, counted as an edit of that version, and its new cards as deleted.
  - Lines both devices have in a card come once, however often it is merged.
  - **Someone who may only read a shared folder** no longer gets a second file when two writers merged its canvas at the same
    moment and the version one of them started from never reached the reader: an older one both hold will do. Seen once, in CI.
  - **Checked by** `test:canvas` (new, eleven cases; run against 1.1.11's code first: seven of its checks failed, one of
    them with a card gone) with two devices changing three canvases at random over a slowed network - 72 canvases in 24 runs of its `chaos`, no card lost, no second file -; new checks in
    `test:merge`. `test:vault`'s check that an open view's save keeps a second file is made with a drawing now, a canvas
    being merged.
  - **A note renamed or moved while another device was off came back at its old place, on every device** - its text
    twice, nothing lost. Found while testing this version, as `test:moves` failed once under load; in every version
    released so far, 1.1.1 included. A start read the vault's files before it carried out the renames of other devices, and took
    the file at the old place for a new note. The same within a moment on a running device, when the plugin's
    own write was reported just after the rename or delete had reached the index. Renames go before the scan now, and a file whose note
    another device moved or deleted is left to that (`DocStore.movedOn`); what was written into it meanwhile goes along.
    Files other than notes were never affected.
  - **Checked by** new cases in `test:moves`: notes, a picture and a folder renamed while a device was off, two notes that
    swapped names, a note written into meanwhile, and a write, a rename and a delete meeting. Checked by putting the bug back.
- **1.1.11** (2026-12-25, branch `feat/fsguard`) - **The two servers touch files through a guard** (the user: fsguard,
  their own library, in place of Node's file calls). A path built wrong - from an id, a name in a vault, a setting left
  empty - fails now instead of reading, writing or deleting somewhere else on the machine. The plugin is the same as
  1.1.10's: it has no file access of its own, only Obsidian's behind its gate (`guard.ts`).
  - **One layer for both** (`packages/shared/node/files.ts`), and in it every folder opened for no more than it is used
    for: the server's data folder; the page's files to be read; in the backup server its data folder without rclone's
    remotes, the decrypted copies, the RAM disk - and the **repositories to be read and made only**: what is in one, restic
    alone changes or deletes. `.git`, `.env`, `*.key` and `*.pem` are nobody's in the data folders.
  - **What changes for an operator**: a link inside a data folder that leads out of it is no longer followed, and a file
    there with a second name (a hard link) is not written over (`docs/SERVER.md`, `docs/BACKUP.md`).
  - Private files of the backup server are private from their first byte on, and a new folder for a vault's keys too.
  - A file operation costs about 0.3 to 2 ms more than Node's own (measured on a laptop: an append with its sync 0.65 ms
    instead of 0.34, a file read 1.1 instead of 0.24).
  - **Checked by** `test:files` (new: outside the folders, through `..` and through a link leading out, read-only folders,
    a repository, an account's folder deleted with a link in it, a file replaced 200 times while it is read), every other
    suite and audit, fsguard's lint rules (`npm run lint:files`) and its scan in CI, and
    `e2e:server-backup` with the published images on a Raspberry Pi. Pinned to fsguard 1.0.0;
    Renovate proposes the next one, and a weekly check fails when a newer one is a security fix.
- **1.1.10** (2026-12-24, branch `fix/twenty-open-notes`) - **Every device holds 20 notes open** (the user), a phone as a
  computer, instead of 500 and 50 (`NOTES_HELD_OPEN`). Every note syncs whether it is open or not (0.9.2); an open one only
  saves opening it when it changes. The setting *Documents kept in memory* is gone, and the number a device stored with it.
  - **A note something works with stays open** (`DocStore.keep`, `using`). Notes let go often made a gap matter that was
    always there: whoever went on with a note after waiting - a shared note's files uploading, sharing, a link just typed
    being named - could find it let go meanwhile, and what it then wrote reached neither the database nor the server. And
    letting go asks again, note by note, whether an editor opened it since. Found by reading, never seen on a device.
  - **Shared notes without files are no longer opened every minute** (`SharedFiles.scheduleAll`): with more of them than
    are held open, each went in and out of memory for nothing.
  - **The recovery code has a card of its own** under Account, a row for each thing to do (the user: its three buttons in
    one row were a heap).
  - **Checked by** every suite with 20 notes held open, and `test:vault`, `test:folders`, `test:link`, `test:recovery`,
    `test:join`, `test:moves` and `test:replace` with 2 (`MYCEL_HELD_OPEN=2`), so notes are let go all the time; new in
    `test:vault`: a note worked with stays open however many are opened, what is written into it then arrives, and it is let
    go afterwards. With 2, a check of `test:vault` failed before this version too: it stopped a device before its editor had
    saved, and both sides were rightly kept; it waits for the save now. The Account page looked at in a headless Chrome.
- **1.1.9** (2026-12-24, branch `feat/native-settings`) - **The settings are Obsidian's own** (the user: more consistent,
  and drawn by Obsidian on a phone). Our row of tabs is gone: the settings open on an overview, an entry per former tab,
  each a page with Obsidian's back button and its cards (its declarative settings, `getSettingDefinitions`). **Needs
  Obsidian 1.13.1**; who runs an older one keeps 1.1.1.
  - This device and All devices are declared row by row, so Obsidian's settings search finds them. Account, Contacts,
    Shared and Backups come and go with the account and the server and are drawn by the plugin into Obsidian's pages.
  - An entry says when something needs a look inside: a contact not connected, a decrypted copy that waits, a vault
    deleted on the server, the vault locked.
  - On a phone the three buttons of the recovery code no longer run off the screen's edge.
  - The review (`lint:obsidian`) reads the plugin's manifest, which the root's becomes with the release: by the root's,
    still naming 1.1.1's oldest Obsidian, it refused what the next release may use.
  - **Checked by** `test:sync` (an entry per page, the warning on an entry, rows with names of their own, a change drawn
    into the open page once, a page left not drawn into), `test:load` (the definitions asked for as the plugin loads),
    and every page looked at in a headless Chrome with the stylesheet of Obsidian 1.16.2, wide and as a phone - around a
    stand-in for Obsidian's settings window, not in Obsidian itself.
- **1.1.8** (2026-12-20, branch `fix/android-empty-files`) - **A file Android reports as empty is no longer taken for an
  edit** (invariant 37), the user's question after 1.1.7: would a note the phone pulls from the server, read back empty,
  go out emptied? It would have. Android reports a file written new on a phone's shared storage now and then as empty -
  its size 0, its content nothing - for minutes or hours, one file in twenty to one in a thousand depending on the phone,
  until something writes it over (Obsidian's forum, 2025 and 2026: a cache below Obsidian, reported to Google). A note
  read so was one emptied on the phone - backed up, and the emptiness sent to every device -, a picture went out as
  nothing. Every suite meets the fault now (the harness's vaults: one new file in twenty reads empty until written over);
  with it, before the rest of this version, `test:vault` failed in 19 places - notes arriving empty, files missing,
  typing never reaching the other device.
  - **Every write is checked** in the gate every file operation already passed (`wholeWrites`, `guard.ts`): a write that
    left its file empty is made again, three more times, and then fails as any write that failed, tried again by whoever
    made it. A write added later is covered without a thought. The copy before connecting writes through it too, instead
    of its own tries (1.1.7).
  - **A file someone else wrote new** - a picture Obsidian saved, a note another app made - the gate cannot write again.
    Read as empty where this device last agreed on it with content, it is held (`EmptyReads`): nothing sent for it,
    nothing written into it, no editor bound to it, a notice with *It is meant to be empty*. It is looked at by its size
    every minute and taken up again once it reads whole; what it holds then, if not the note's text, is kept beside it,
    merged without a base. A file Obsidian reports written over is emptied as before - Android's fault is a file written
    new.
  - **A phone holds 50 notes open**, not 500 (`MOBILE_LOADED_DOCUMENTS`; the 500 every phone stored with its settings
    becomes 50, a number someone typed stays). Joining compared every note both sides had, opening each, and the last 500
    stayed open - a database and a document each, in the WebView that then drew windows only in parts. Every note syncs
    whether it is open or not (0.9.2).
  - **Checked by** `test:vault` (a note and a picture another app wrote anew while Obsidian was closed read as empty:
    held, nothing emptied elsewhere, a change from elsewhere in the note's document but not in its file; read whole again,
    the change taken and nothing doubled; another app's text behind the emptiness kept beside the note's, everywhere; a
    note shown in an editor not bound while it reads empty, bound with both once whole; a note emptied on purpose held
    until said to be meant empty, then emptied everywhere), `test:join` (a copy reported empty is written again by the
    gate; one that never holds stops the copy after four writes and is cleared away), `test:load` (what a phone starts
    from), and every suite with the fault on: `test:merge`, `test:load`, `test:join`, `test:vault`, `test:folders`,
    `test:moves`, `test:sync`, `test:rollback`, `test:timemachine`, `test:recovery`, `test:account`, `test:replace`,
    `test:link`, `test:security` and `test:socket` all pass here; the audits and the backups in CI. `test:timemachine`
    failed at first: it handed the Time Machine the vault past the gate, as the plugin never does, and *Abort* could not put
    back a file the fault hit. It gets the vault behind the gate now (`Device.gatedVault`).
  - **A test made certain**, found by CI on `main`: `test:server-backup` asked for a backup a week on and took the
    newest report once one came - a run the moved clock had made due followed 0.7 s behind, found the week's checks done,
    and "a week on, another share starts the parts again" saw none. It takes the first report after asking now.
- **1.1.7** (2026-12-20, branch `fix/phone-setup`) - **Found by the user setting up an Android phone** with 1.1.1 from
  the directory:
  - **The copy before connecting failed**, "Excalidraw/Alphastrahlung.excalidraw.svg was not copied whole", and nothing
    was changed. Android reports a file just made on a phone's shared storage now and then as empty - its size 0, for
    minutes or hours, by some reports for good -, about one file in a hundred to a thousand, while a file written over
    comes out whole (Obsidian's forum, "Android: newly written note reads back as 0 bytes", taken up by Obsidian and
    reported to Google): a copy of 833 files met it all but surely. A file of the copy that does not hold all of it is
    written again now, three times at most, and the message names both sizes.
  - **The joining window counts what the moves said**: a pair said to be the same is one note or file from then on -
    alike on both sides when identical, differing otherwise -, so the table, "If you merge both", the lists of what only
    one side has and what each choice does are counted again whenever a move is said (the user: nearly everything only
    one side had was such a pair). More than ten pairs fold under the buttons that say for all of them.
  - **On a phone**: the setup guide's fields stood far below their names - a phone stacks a setting's name and control
    in a column, where the fields' basis of 14em became a height -, and an empty field had no border to see; the buttons
    for all moves ran off the window's left edge and go onto lines of their own now, the moves window's too; the joining
    window's lists no longer scroll inside the scrolling window. Windows drawn only in parts until the phone was turned,
    Obsidian's own settings with them, are the phone's WebView not drawing, not a layout of ours: open, in
    `docs/PROGRESS.md`.
  - **Found by CI on this branch, 1.1.6's**: with every device running, a reader met the two writers' merges one after
    the other - the second made from the first one's other side - and kept their own canvas as a second file, their
    card in it. Merged against the version both were made from (`mergeBases`) had found none: the list's version named
    neither what the reader agreed on nor anything it held as the one it replaced. It names what it holds, though, and
    what the reader agreed on is among them - the reader's version is merged against that now (`docs/PHASE4.md`). Then
    CI on `main` found the same round fail another way: the version the reader took for the one both were made from was
    one it knew only by name, as held, never in its own store - "the server has no blob". Every version that fits is
    named now, the one this vault agreed on first, and the merge takes the first its store has. And once more, a third
    way, seen with the versions each decision weighed now in the log: the two writers' merges of the same two versions
    went back and forth until one writer got its own back and put it in made from the other's, which the reader had taken
    in before - a version it had, so not merged at all. Such a version is merged now against the one its writer made it
    from, and only that one.
  - **A test made certain**: `test:vault`'s picture two people change at once held the pushes of both, but not those of
    the other device of the first, which put the same version into the note from the vault index - it reached the second
    person first, now and then, and they saw it before putting theirs in. Its pushes are held too.
  - **Checked by** `test:join` (a copy reported empty right after it was made is written again and the copy of the vault
    goes on; one that never holds all of it stops it after three tries, naming both sizes, and is cleared away) and
    `test:sync` (the joining window: every pair two before anything is said, one said the same that differs counted as
    one that differs - in what taking the server's version says too -, an identical one as alike, undecided again two),
    `test:merge` (the merge base of a list's version that holds what this vault agreed on, and of one that holds others)
    and `test:folders`, four runs here after the fix, the canvas clean in each (the reader's round failed once in CI before it). How it looks on a phone only a phone shows.
- **1.1.6** (2026-12-19, branch `feat/shared-canvas-merge`) - **A canvas of a shared note or a shared folder is merged
  too**, asked for by the user, someone else's time for the later of two changes to one field accepted: changed in this
  vault and in the note's or folder's list since both agreed, it is merged by 1.1.4's rules against the version both
  were made from (`docs/PHASE4.md`, "A shared canvas merged") instead of kept twice; whoever may write puts the merge
  back into the list, a reader keeps theirs. A canvas in a browser through a link is put off, maybe for good (the user,
  the same day).
  - Found while testing it, and fixed with it, for every file of a share: two people putting in a version at the same
    moment, each with two devices running, ended in a cascade of conflict copies. Two devices of one account both put
    the same new version in; one of them, late, took the list back from the merge after it - a `Y.Map` keeps one of
    two writes made at the same moment by their client, not by which knew more -, and the merging vault waited for its
    own write for good. A base now names the write that put its version into a shared note's list, as it did in a
    folder's; a list that holds it and names the older version lost it, and the version goes in again. A device that
    took one person's version and then sees the other's arrive merges the two against the version both replaced
    (`SharedBase.parent`), where it kept two files. A version put back knowingly - naming this vault's as the one it
    replaced - is taken, where the vault waited for good. And with every device running, a version written before a
    merge and arriving after it came back into the list: every device that had the merge from someone else took it
    for news and kept a copy, shared into the folder in turn. A list's entry now names the versions it holds
    (`holds`), and such a version is no news - this vault's goes back in from someone who may write. Two merges of the
    same two versions made on both sides, alike but for their cards' order, are merged once more instead of kept twice.
  - **Checked by** `test:merge` (which version a shared canvas is merged against, five cases; the version step's new
    case), `test:vault` (two people change a canvas a shared note embeds at once, neither seeing the other's: one canvas
    with both changes on all three devices, no second file, both versions in the history of the vault that merged) and
    `test:folders` (the owner and a writer change a folder's canvas at once, each with one device running: everyone's
    canvas has both changes, the other devices take it as they come back, nobody has a second file; the reader's own
    card stays theirs and the owner's next version is merged into it; then the same with every device running, the
    held writes coming in after the merge: one canvas everywhere, the reader's with their card, and nobody has a second
    file). Before the fixes of the lists, the first race with the second devices running left conflict copies on every
    device; before `holds`, the second did in two of three runs. `test:folders` ran five times after the last fix,
    the canvas clean in each; once a picture brought back from the trash did not come back for everyone - a race of the
    kind fixed in `b0cfb9b`, in code this does not touch, left for its own fix.

- **1.1.5** (2026-12-19, branch `fix/same-place-insertions`) - **Lines added at the same place on both sides are a
  conflict** in the notes' merge (`threeWayMerge`), the user's wish: it took them for two changes one after the other,
  so a line added at a note's end on two devices, neither with a line break after it, became one line (`- milk` and
  `- bread` as `- milk- bread`), and no conflict was counted - no "Compare versions", no mark in the Time Machine.
  Now both lines stand one under the other and the merge counts a conflict, whatever their breaks; the same line added
  at the same place on both sides is there once (it stood there twice). And a last line without its line break, a line
  added after it on both sides, stands there once (it was taken for changed on both, and kept twice): the three texts
  are merged with a break each, and the break the result ends in is decided apart. It is the merge of a note whose file
  changed while its document did - edited outside Obsidian, or while Mycel did not run -, of "Compare versions"
  applied, and of a canvas card's text (whose own workaround for it went). Typing in Obsidian on two devices at once
  goes through the CRDT, not this merge.
  - **Checked by** `test:merge` (11 checks: the user's case, with and without breaks, an empty base, the last line
    without its break, the same line added on both, changes next to an insertion that stay no conflict, the break at the
    end decided, markers, a note's reconcile counting the conflict, a canvas card added on both sides). Without the fix
    eight of them fail. `test:sync`, `test:join`, `test:moves`, `test:rollback`, `test:vault` pass.

- **1.1.4** (2026-12-19, branch `feat/canvas-merge`) - **A canvas changed on two devices is merged**, no longer kept
  twice; the rules are the user's (`docs/PHASE4.md`, "A canvas merged"). Card by card and edge by edge, by their ids,
  against the version both devices last agreed on: what one side added is taken, what one side deleted goes unless the
  other changed it, a card's text is merged as a note's - the same line changed twice keeps both lines in the card, with
  a notice -, a card moved, resized or coloured on both the later change. No agreed version, or a side that is no
  canvas: two files, as before; also for a canvas of a shared note or folder. Both versions stay in the version history.
  - Found on the way, fixed in 1.1.5: the notes' merge (`threeWayMerge`) joined two lines added at the same place
    without a line break after them into one line (`X` and `Y` became `XY`), and counted no conflict. A card's text
    was given a line break for its merge meanwhile.
  - **Checked by** `test:merge` (each rule, 18 checks) and `test:vault`: the canvas B and A both added a card to while
    B was away - B's saved again while A's version came - is merged on both devices, with no second file, both versions
    in its history (the test made two files before).

- **1.1.3** (2026-12-19, branch `feat/backup-checks`) - **The backups checked, and what came of it shown**, asked for by
  the user (`docs/PHASE6.md`, "Checks").
  - **A part of each repository read in full every week, in turn**: `--read-data-subset=<n>/<t>` instead of a random
    `5%`, so every part - what came in since included - is read within `t` weeks; a part that failed is read again
    until it passes. The share is set in *Backups* (a vault) or with `mycel backup set check <percent>` (a server):
    5, 10, 20, 25, 50 or 100 %.
  - **The decrypted copy**: each file compared with the hash the vault names for it while written; its size every run,
    and once a week a part of it read again from the disk by its hash; damaged or gone, written anew at once, with a
    notice - the disk may be failing.
  - **A *Checks* card in *Backups***: when the repository last held the vault, when it was checked and read in part (and
    all of it from when to when), when the copy was brought level and read again, and what came of each.
  - **A whole server's backups**: after every run its rooms and files are looked at without a key, all of them once a
    week; a damaged one holds the retention until confirmed. `mycel-backup server-check` reads everything and restores
    the newest backup to look at it. `mycel backup status` shows every check.
  - **A log per vault and per server** on the backup server (`logs/vault-<id>.log`, `logs/server-<id>.log`), a line
    per step with `INFO`, `WARN` or `ERROR`, for grep.
  - `mycel backup status` said "2 KB new of 1 KB": restic counts what it adds with its own metadata. Now "1 KB of
    data, the repository grew by 2 KB".
  - **CI**: the server image's smoke test failed on main with exit 141 - `mycel backup status | grep -q` under
    `pipefail`, grep leaving before the output ended. The status is read whole first (`3cc4b57`, on main).
  - **Checked by** `test:backup` (270 checks): the parts in turn, a day and a week on; a note turned and a picture gone
    in the copy found and written anew; a byte turned in the repository failing the week's part, with restic's words in
    the log. `test:server-backup` (97): the same for a server, a log broken in its middle on the sync server named and
    holding the retention until confirmed, `server-check` passing and then failing on a turned byte. Seen failing with
    the parts not moving on and with a broken log taken for whole. `test:sync`: the card's words, a failed check marked,
    the share saved.

- **1.1.2** (2026-12-16, branch `feat/server-backup`) - **The whole sync server backed up by a backup server**, asked for
  by the user (`docs/SERVERBACKUP.md`, O1 to O3 theirs). Not released; the plugin is unchanged.
  - **Connected as a vault is**: `mycel backup connect <invitation>` on the sync server. `mycel backup` shows how the last
    backup went, sets when and how many stay, asks for one, and ends it; `mycel-backup server-…` lists the states, lays
    one out to restore, and confirms a loss.
  - **What lies in the data folder, as it lies there** - ciphertext -, in restic with a history; only what changed
    travels. The secret that signs tokens stays out.
  - **Restored at the server's start** from `data/restore`, checked whole first, what was there moved aside.
  - `writeDurable` waits out a file Windows has open for a moment.
  - **Checked by** `test:server-backup` (79 checks, new, in CI beside `test:backup`): its first run found a backup
    nobody heard of - Windows refused to replace the sync server's record while it was being read; an outcome not taken
    is told later now, as when the server is away -, and a guard that counted each account's
    index and settings among the rooms, so a server that lost every note of a small household passed it (it counts notes
    now). Seen failing with a room read outside its queue of writes, a copy not compared, and no guard. In CI both images
    do it too: connected, backed up, laid out.

## 1.1 - sharing through a link, released (2026-12-15)

- **1.1.1** (2026-12-15, branches `fix/review-strict` and `release/1.1.1`, tagged `1.1.1`) - **The two errors the
  directory's review found in 1.1.0**, released at once as an exception to releasing minor versions alone (the user): an
  error takes the whole plugin out of the directory, and Mycel was gone from Obsidian's list 90 minutes after 1.1.0. The
  directory's preview scan of `main` showed no error before the tag. Both lines passed `npm run lint:obsidian`: the directory runs older rules
  than the newest `eslint-plugin-obsidianmd`, whose 0.5.1 and 0.6.0 allow both. Run with 0.5.0, the local review reported
  the two and four more of the same rule the directory did not.
  - **A style set from code** (`no-static-styles-assignment`, "Compare versions"): a height dragged by hand was cleared
    with `style.height = ''`, now `removeProperty`; a passage's row, the dragged lines beside the pointer and the drop
    marker are custom properties the stylesheet places (`--mycel-merge-row`, `--mycel-ghost-x`/`-y`,
    `--mycel-drop-top`/`-left`/`-width`) instead of `setCssStyles`.
  - **A `<link>` made on the link's page** (`no-forbidden-elements`): its stylesheet reached the editor's shadow root
    through a second `<link>` to the same file. Its rules are copied into a constructed stylesheet now, adopted in front
    of CodeMirror's - the same place in the cascade (`adoptPageStyles`).
  - **The local review runs both rule sets** (`eslint.strict.config.mjs`, `eslint-plugin-obsidianmd` 0.5.0 beside the
    newest); what both find counts once.
  - Verified: the review with 0.5.0 reported both errors on 1.1.0's two files and none now. In a headless Edge, the link
    page drawn with the copied stylesheet and with the old `<link>` gave every one of 266 elements of a note the same
    colours, fonts, spacing and borders, on screen and in print - only heights CodeMirror measured anew differed -, with
    no complaint of the page's policy; the merge window's rows, its drop marker and the dragged lines sat where their
    properties said. `test:sync`, `test:link`, `test:load`, the typecheck.
  - **A race in `test:link`**, found as CI failed on `main` with the code it had passed on the branch: a guest's page
    opened a folder's note and closed before the owner's text had reached the server, and kept the note as empty as it
    was. 2 of 24 runs under load failed, each with the note empty online too, so nothing was lost in keeping it; waiting
    for the text, 32 of 32 passed.

- **1.1.0** (2026-12-15, branch `release/1.1.0`, tagged `1.1.0`; the user: the links work on the newest version, release
  it) - **the second release.** Everything since 1.0.1, built as 1.0.2 to 1.0.21 and tried on the user's devices, the
  audit before it done (`docs/AUDIT11.md`, fixed in 1.0.21). Above all a note or a folder shared through a link opened in
  a browser (`docs/PHASE9.md`); besides, moves made while Mycel was not running found and asked about (1.0.7), one share
  window (1.0.14), the Shared tab (1.0.18), databases the system closed noticed (1.0.9), the installers asking for a
  version and bringing a `.env` up to date (1.0.12), and Obsidian's directory review run here first (1.0.20) - each
  version below says what it changed.
  - **The installers from the release** (the user's choice of the two in `docs/PROGRESS.md`, 2026-12-15): the README,
    `docs/SERVER.md` and `docs/BACKUP.md` give the installers' address at the release's tag, and an installer takes the
    compose file from its release - or from `main` for *newest*, whose image is built there -, now once the version is
    chosen. Before, both came from `main`, which is what is being developed. `node scripts/settings.mjs check` fails
    when an installer's `RELEASE` or an address in the docs names another release than the root's `manifest.json`, and
    a release's notes give the installers' commands at its tag.
  - **The directory's scorecard** (its two notes, the user, 2026-12-06): a release carries `main.js`, `manifest.json`
    and `styles.css` alone - the zips stay in `latest-build` -, and the three are attested
    (`actions/attest-build-provenance`): `gh attestation verify main.js --repo johnnyjack123/mycel` shows a file was
    built here, from the commit the tag names. The README's install by hand names the three files.
  - Verified: both installers run with a stand-in for `docker` and scripted answers - *newest* fetched `main`'s compose
    file, *stable* asked for the tag's, and run again over *newest* with *stable* chosen, the `.env` said `latest` and the
    tag's file was asked for. `settings.mjs check` failed on the addresses at `main` before they were changed.

## 1.0 - released (2026-12-05)

- **1.0.21** (2026-12-14, branch `fix/audit11`; not released) - **The eleventh audit's findings fixed** (`docs/AUDIT11.md`:
  the audit before 1.1.0, of everything since the tenth - 1.0.0 to 1.0.20, the links of 1.1 above all -, run on 516c43e,
  tagged `audit-11`; asked for by the user). One medium finding and one low, both needing a malicious server and a second
  party, so neither starts another round.
  - **M1 - *Replace all keys* ended the links on the server alone.** Every link's record stayed in the account's
    settings, its secret with it, and the devices went on sealing each new epoch to a link whenever the server listed it
    again: the thief the replacement is for, with a server's help, read on - and wrote, for a link that may edit. A
    record now names the account's public signing key it was made under (`signer`); one from before the replacement is
    no longer the account's - never listed, never sealed to, and dropped at the next start (`SyncSession.forgetOldLinks`).
    A server listing it again meets a link the account never made, and the rotation stops. A record made before 1.0.21
    names no key; the time of the account's last replacement decides it.
  - **L1 - a link whose time ran out was still sealed keys** until one of the owner's devices revoked it, on connecting
    or within the hour; the honest server even asked for them. The owner's device now seals nothing to it, the server asks
    no key of it and keeps none (`keyRecipients`), and its guest's open connection is closed the moment something written
    would reach it, not at the server's next sweep (`RoomHub.stillReaches`). A plugin of 1.0.21 with a server before it:
    a rotation is refused while a link that ran out is not revoked yet - which the plugin does on connecting and hourly.
  - From the audit's notes: CI's token reads only, but in the job that publishes the release; the installers hand awk a
    value through its environment, so a backslash in it stays one.
  - Verified: both reproductions (`npm run test:audit11`) failed on 1.0.20 as the audit ran them and pass now; `test:link`
    checks the server's part - a guest connected while its link runs out gets nothing written after, two rotations are
    taken without a key for it and none is kept - and fails with the server's fix put back; `test:merge`, `test:load`,
    `test:rooms`, `test:sync`, `test:replace`, `test:security`, `test:account`, `test:audit8` to `test:audit10`,
    `test:vault` and `test:folders` against a scratch server.

- **1.0.20** (2026-12-14, branch `fix/review-warnings`; not released) - **Obsidian's review run here first, and what it
  warned about fixed** (asked for by the user, with the warnings the directory showed for 1.0.1).
  - **`npm run lint:obsidian`**, in CI on every push: the community directory's ESLint and Stylelint rulesets over every
    file git tracks, as its scanner reads a release - the configuration `obsidianmd/obsidian-workflows` runs, copied
    unchanged into `scripts/obsidian-review/`, its tools pinned there apart from the repository's. Only
    `eslint-plugin-obsidianmd` is newer than the action's (0.6.0 for 0.4.1, which crashes on this repository): run on
    1.0.1, it finds what the directory listed for 1.0.1 - the console, timers, rejections and unused types to the line,
    Node's modules nearly so - and more, which later versions of the scanner will. It fails on every error and every
    warning not accepted in `run.mjs` with its reason. Turning a rule off by a comment is no way out: the rules refuse it
    for theirs (`no-restricted-disable`).
  - **What it found, fixed:**
    - an *error* the newer rules raise (none in 1.0.1's list): four styles the merge window set to fixed values from
      code - the rows of a passage, the height of the field written in, the drop marker shown or hidden - now classes
      and properties of the stylesheet's (`setCssProps`);
    - `setWarning`, deprecated since Obsidian 1.13 (31 buttons): `destructive` (`buttons.ts`) calls `setDestructive`
      behind `requireApiVersion("1.13.0")` - looking as `setWarning` does there - and adds `mod-warning` before;
    - the command *Moved or deleted while Mycel was not running…* named the plugin, which Obsidian shows beside it: now
      *Moved or deleted while not syncing…*;
    - the document of the window an element is in, not the main window's (the QR code, the settings' focus), and the
      file explorer's marks explicitly in the main window's;
    - the servers: their output through `print` (the process's output) instead of `console.log` (47), Node's timers
      imported from `node:timers` (44 - `window.setTimeout` does not exist in Node), rejections always an `Error`, and the
      control characters taken out of a backup's paths without a regular expression;
    - the link's page: a sign-in retried with `window.setTimeout`, the service worker's timers its own (`self`), a guest
      asked before leaving by `preventDefault` alone (`returnValue` is deprecated), and the page's frame marked by a class
      instead of `:has()` - which Firefox before 121 does not know;
    - stylesheets: `gap` for `column-gap`, `clip` for `clip-path`, `text-decoration` in one, `page-break-inside`.
  - **What stays, accepted with its reason** (137 warnings, of 278 on 1.0.19): Node's modules in the servers, the
    backup server's `fetch`, the link page's rules about Obsidian's windows (`activeDocument`, `createEl` - a browser has
    neither), its print stylesheet's two `!important`, three underlines caniuse counts as partly supported, and the
    settings not declared for Obsidian 1.13's settings search (that needs 1.13, and would take the place of the tabs).
  - Verified: the review passes with no error and no warning but those; typecheck and every build; `test:merge`,
    `test:load`, `test:sync` (the merge window's drop marker by its class), `test:rooms`, `test:link`, `test:join`,
    `test:account`, `test:recovery`, `test:moves`, `test:rollback`, `test:timemachine`, `test:security`, `test:replace`,
    `test:backup` with restic, `test:vault` and `test:folders` against a scratch server; the link page's frame (bar, explorer
    and note at full height, on a phone too, and for print) looked at in a headless Edge.

- **1.0.19** (2026-12-14, branch `fix/web-brackets`; not released) - **The Shared tab froze Obsidian; brackets pair on a
  link's page** (found and asked for by the user on 1.0.18).
  - **Obsidian froze whole** as soon as the Shared tab had its first answer from the server: the rows stayed at "Asking
    the server who has it…", nothing could be clicked, and the window took a whole processor core until it was ended.
    The cause, found with the user's stack trace (DevTools paused in the frozen window, Obsidian 1.15.1): every component
    of Obsidian's - `Setting`, `ButtonComponent` and the others - has a `then(cb)` that calls `cb(this)` for chaining
    (since 0.9.7, in its typings too), so to JavaScript each is a thenable. The row's callback was `(access) =>
    row.setDesc(…)`, which returns the row; the promise took it for a promise and resolved with it, which called its
    `then`, which handed the row back - in a microtask, forever, so nothing else ever ran, not even drawing the answer.
    The callback returns nothing now.
  - **The same mistake anywhere is caught before a build** (`scripts/thenable-check.mjs`, part of the plugin's
    `typecheck` and so of CI; alone `npm run lint:thenables`): through TypeScript's types it finds every component of
    Obsidian's returned from a `.then`, `.catch` or `.finally` callback or an async function, awaited, handed to a
    `resolve` or `Promise.all`. It found that row and nothing else in the plugin. TypeScript says nothing about it.
  - `test:sync` draws the Shared tab by its own code in jsdom with the stubs' components chaining as Obsidian's do, and
    checks no row reaches a promise and each says who has it once the server answered. Checked by putting the bug back:
    the check stops the spin after a few rounds and the suite fails with "a promise resolves itself with a setting,
    forever" (before, it would have hung); the scanner names `settings.ts` and the line.
  - **Brackets pair on a link's page**, as Obsidian's "Auto pair brackets" does: `(`, `[` and `{` bring their closing
    one, the cursor between - `[[` gives `[[]]` -, a closing one typed where it stands is typed over, a Backspace
    between an empty pair takes both, and a selection is wrapped. CodeMirror's `closeBrackets` (`@codemirror/autocomplete`
    6.20.4), for those three only - a quote in prose is an apostrophe as often as not; like it, a bracket typed right in
    front of a word stays alone. `test:sync` types through the page's own editor as CodeMirror hands it what is typed.

- **1.0.18** (2026-12-13, branch `feat/shared-overview`; not released) - **Everything shared, in one place** (asked for by
  the user after trying 1.0.16; they chose their own shares and those shared with them).
  - A tab **Shared** in the settings, after Contacts. *Shared by you*: every note and folder of this account's that
    someone has, folders first, each with who has it as the server lists it - "Anna can edit, Ben can read. A link to
    read, ends 5 Jan 2027." -, asked once while the settings are open and again for a share whose access window was
    closed. A note in a shared folder is the folder's and not listed of its own; a note shared through a link alone is
    listed too. *Shared with you*: whose each is and what this account may do with it, from the vault index alone.
    Every row has *Access…* - the window the note's or folder's menu opens, where someone is removed, their role
    changed, a link copied or revoked -, a note *Open* as well, which closes the settings over it. *Not added yet*
    opens "Notes shared with me", for what waits for a vault (an account with more than one).
  - What it lists comes from `share/Overview.ts` (`sharedItems`, `accessOf`, `describeAccess`), checked with real
    shares: `test:folders` - the owner's shared folder at its place, not its notes one by one, a note shared with them
    by the writer, who has the folder in a line; the writer's and the reader's lists -, `test:link` - a note shared
    through a link alone, and not one never shared, with what its link gives and when it ends. The tab itself only on a
    device. `test:merge`, `test:load`, `test:sync` too.

- **1.0.17** (2026-12-13, branch `feat/page-preview`; not released) - **A link's page shows a note as Obsidian does**
  (asked for by the user after trying 1.0.16; the user chose live preview switchable to source and reading, formulas as
  MathML through KaTeX, and the explorer).
  - **Markdown rendered.** The page only coloured the Markdown, its marks all visible - "the rendering does not work".
    It now has Obsidian's three modes, in the three-dots menu (it was three lines) above *Download* and *Print*: the
    **live preview** by default, the marks of what the cursor is in shown as written and everything else drawn; the
    **source**; the **reading view**. Drawn are headings without `#`, bold, italic, struck, `==highlights==`, code,
    `#tags`, links with their text alone, wikilinks with their alias, bullets, tasks as checkboxes (ticked by a click
    for a link that may edit), quotes, callouts in their kind's colour, rules, code blocks, tables with their cells read
    as Markdown, the properties at the top as a box, pictures in their place with their width (`![[pic.png|200]]`), a
    note embedded as a link to it, and `%%comments%%`, left out when reading. Everything is made with the DOM's own
    methods (`view/livePreview.ts`); raw HTML stays text. The marks under the cursor show only while the editor has
    the focus, so a note just opened shows drawn. The mode is kept in the browser, apart for links that may only read,
    which open to read and have no live preview. A print is always the reading view.
  - **Formulas** (`$…$`, `$$…$$`, as Obsidian reads them: not "$5 and $10") are KaTeX's MathML, drawn by the
    browser: no fonts to load, no inline styles, which the page's policy forbids. Letters in a look of their own
    (`\mathbb{R}`, `\mathcal{F}`) are written as the Unicode letters for it - MathML Core leaves that look to the
    font, which drew a plain R. A formula opens nothing (`trust: false`). A click on one shows its source to edit.
  - **Links between notes** of a shared folder open that note in the page, found as Obsidian finds it
    (`OpenFolder.resolveNote`); one to a note the share lacks is drawn faded and leads nowhere. Web links open only
    `http:`, `https:` and `mailto:`, in a new tab, as before.
  - **The explorer** (the user): no page of its own for "Your shares in this browser" any more. Every share this
    browser opened is listed at the page's left, as in Obsidian - a folder's notes and files below its row, another
    share a click away, removing one behind its "…" button (with the offer to download what never reached the server,
    as before). On a phone it is a drawer the button at the bar's left opens; `/s/` is the same page with nothing open.
    The page is a frame now, explorer and note each scrolled on its own.
  - **Someone's caret on the first line** was cut off: the editor's scroller clips what reaches above its content. The
    content has room above its first line now.
  - **A guest opening a note saw the owner's caret only up to 15 seconds later.** Whoever joins announces their
    presence at once, but the others answered only at their next renewal. A device now answers someone new in a note
    at once, once (`VaultSocket.applyAwareness`) - in the plugin and on the page. A guest who may only read sends no
    presence, so for them it stays at the renewal. `test:link`: a guest opening a note sees the owner's caret within
    three seconds, the owner changing nothing. Checked by putting the bug back: the new check failed.
  - Verified: `test:sync` reads Obsidian's syntax and draws the preview in jsdom - every element above, the marks under
    the cursor, the focus, a click on a note link, ticking a box and a reader who cannot, the properties, a formula's
    letters and that it opens nothing. In a headless Edge with a scratch server (port 1238) and a device of the harness
    as owner, light and dark, desktop and phone: a note alone, one to read with the owner's caret on its first line
    (drawn whole), and a folder; the three modes and the mode kept; the cursor into a bold word and a formula; a link
    to another note of the folder; a picture with its width; printing as read and back; the explorer, its "…", the
    drawer, the overview. No policy violation in the console. `test:merge`, `test:load`, `test:link`,
    `test:rooms`, `test:security`; `test:vault`, `test:folders` and `test:socket` against a scratch server
    (port 1235).

- **1.0.16** (2026-12-11, branch `fix/link-page`; not released) - **The owner's caret on a link's page, and the page
  itself** (found by the user on the temporary server).
  - **The owner's caret reached a guest only until a note was unshared once.** Revoking a note's last link (or its
    last member leaving) unshares it, and unsharing removes this device's presence state, so the others stop drawing
    its caret. Shared again, `DocHandle.setShared` set the user with `setLocalStateField`, which y-protocols ignores
    on a state that is not there: the device sent no caret in that note again until Obsidian restarted, while it still
    drew everyone else's. The user had revoked a link and made a new one twice that day (the test vault's log).
    `setShared` now sets the state whole. `test:link` revokes a note's last link, makes another, and checks that the
    owner's device announces itself and the new guest sees its caret - set only as the editor's binding sets it.
    Checked by putting the bug back: both new checks failed, nothing else.
  - **"A new version of this page is here" came when there was none.** Online, the page always comes from the
    network, so after the server was updated the page already ran the new build, and the new service worker taking
    over announced it all the same; reloading changed nothing. The page now carries its build as the worker does
    (`build.mjs` writes it into both), asks the worker taking over which build it keeps, and says so only when that
    differs: "This page was updated on the server. Reload to use the new version." Back online, it looks for a newer
    build once.
  - **Download and print in a menu** (the user): a button with three lines in the bar's top right corner, however the
    bar wraps, with *Download as Markdown* and *Print / save as PDF*; on a folder's page only while a note is open.
    Opened by a click or the down arrow, moved through with the arrow keys, closed by Escape, a click elsewhere or a
    choice.
  - **The guest's own caret** was black on the dark page: CodeMirror's light theme names the caret's colour at the
    same weight as the page's rule and after it. One class more, and it takes the text's colour.
  - Verified: `test:link`. In a headless Edge with a scratch server (port 1238) and a device of the harness as owner,
    shared through a link without its presence set by hand: the owner's caret drawn as "· owner"; the menu opened,
    moved through, closed by Escape and by a click elsewhere, on a desktop and a phone; on a folder's page the menu
    hidden until a note is open and again for a picture; the own caret in the dark scheme the text's colour (before:
    black). The service worker: the first visit says nothing, a page reloaded onto a new build with its new worker
    says nothing, a newer build found while the page is open says to reload.

- **1.0.15** (2026-12-11, branch `fix/emptied-note-backup`; not released) - **A note emptied elsewhere keeps a copy.**
  - Found by CI: `test:vault` failed once on 1.0.14's branch ("keeping a backup of the text it had") and passed run
    again. A device that was away while another emptied a note took the empty text in one of two ways, by timing
    alone: the start's reconcile, which backs the file's text up, or the write-back of a change from the server, which
    did not. Since 1.0.x a start opens only notes that changed, and when the server's frames came before the reconcile,
    the write-back came first. The text was never lost - the note's history and the Time Machine hold it - but the
    backup was there only sometimes.
  - Now, the user's choice: a note emptied elsewhere keeps a copy of its text on every device it reaches, through the
    write-back (`DocStore.writeToFile`) and the reconcile alike (`applyOutcome`, `adopt-remote`, also for text this
    device wrote itself a moment ago). Other changes from elsewhere still leave no backup each: while someone types,
    every write is superseded by the next.
  - Verified: `test:vault` on a scratch server (port 1237) - the check that failed, and a new one for a device online
    while the note is emptied, which always takes the write-back -; `test:folders` the same way. Every other check
    that no backup is buried held.

- **1.0.14** (2026-12-11, branch `feat/share-dialog`; not released) - **One share window, the contacts as tiles** (the
  user's design: tiles picked several at once, the links as a section below the people, the folder's window alike).
  - *Share…* and *Share the folder…* show the contacts as tiles instead of a list to pick from: their initials on the
    colour of their carets (`userColor` of the name they gave themselves, as their devices draw it), under it the
    name given them and the access they have. A click picks or lets go of a tile; the button says how many
    ("Share with 2", "Share again" when everyone picked has it), and a line says who has it already and gets the
    access chosen anew. Shared one after the other, each as before; one that fails is said by name and stays picked,
    the window open. A contact whose keys changed shows "keys changed" and cannot be picked. The access is two
    buttons side by side instead of a list.
  - **"Anyone with the link"** below the people, in the same window: the links with *Copy* and *Revoke*, *New link…*
    opening the form (access, end, a note for yourself), the made link with its QR code. *Share via link…* is gone
    from the menus and the command palette, and so is *Share the folder again…* (*Share the folder…* says who has it).
    A note's pictures go along with a link by "Share its attachments" in the same window, the one choice for everyone
    in it, instead of a second switch. A note in a shared folder says there that the folder's link opens it. Links
    work without a contact too: a window without contacts says so above and offers the link below.
  - Code: `share/PeoplePicker.ts` (tiles, initials, the summary, the two buttons), `share/LinkSection.ts` (what
    `ShareLinkModal` was, as a section), both windows rebuilt on them.
  - Verified:
    - `test:sync` in jsdom: initials, the contacts in order with their access and colour, a tile picked and let go
      with its mark and the focus kept, the blocked one, the summary and the button for one, two and a folder, the
      access buttons.
    - In a headless Edge with the real stylesheet and Obsidian's look stood in for, desktop and a phone's width: two
      tiles clicked with real mouse events ("Share with 2", the line about who has it), the link list and *New link…*
      opened.
    - Obsidian's lint rules: no errors.
    - Not run: the window in Obsidian itself, on a desktop and a phone, sharing with several for real.

- **1.0.13** (2026-12-11, branch `fix/windows-and-links`; not released) - **What the user found with 1.0.12.**
  - **The vault's window over the recovery code.** An account made in the settings (not through the setup guide)
    showed its recovery code and at once, over it, the window of a device new to the vault ("the vault on the server is
    empty…"). `createAccount` opened the code's window and started the sync without waiting for it; the joining window
    waited only for the setup guide. In 1.0.1 already. The sync now starts once the code's window is closed
    (`RecoveryCodeModal.closed`), after a recovery too.
  - **A link opened at a plain http:// address** showed "Something went wrong - Cannot read properties of undefined
    (reading 'importKey')". Browsers hand out WebCrypto only on a secure address - https, or the computer itself -, and
    a link made by a device that reaches the server by an address of its network, with no `MYCEL_PUBLIC_URL`, names
    that address. Now:
    - the page says so and what to do ("This link needs an https:// address"), before it touches a key;
    - the link window warns when links would open at such an address (`insecureLinkBase` in `@mycel/shared`);
    - the installer says it when the guests' address it is given starts with http://.
  - **The card of a vault deleted on another server** read as if the vault were on the server the device uses now. It
    names that server, and says that to sync the vault here again the server URL goes back to it. Taking it back
    changes nothing on this device: it speaks to that server through the session kept for it.
  - Verified:
    - `test:link`: `insecureLinkBase` for addresses of another computer, https and this computer's own.
    - In a headless Edge against a scratch server on port 1236: a link opened as `http://<the laptop's name>:1236`
      shows the new message (`isSecureContext` false), and the same link at `http://localhost:1236` goes on as before
      to "This link is incomplete" (its key was made up).
    - The installer with `http://192.168.1.5:1234` as the guests' address: the note shown, the address written.
    - Not run: the two windows in Obsidian's own window, and the card after a change of server - only on a device.

- **1.0.12** (2026-12-10, branch `feat/installer-update`; not released) - **The installers: a version to choose, and a
  `.env` brought up to date** (the user's wish). The plugin and the servers are as in 1.0.11.
  - **Which version runs** is a setting now: `MYCEL_TAG` for the sync server, `MYCEL_BACKUP_TAG` for the backup server,
    which the compose files put into the image's name (`latest` unless set). The installers ask for it:
    - *stable*, the newest release;
    - *newest*, the image's `edge`, every push to `main`;
    - or a release's version, such as `1.1`.

    Before, both compose files named `latest`, and running `edge` meant editing them.
  - **Run again, an installer brings the `.env` up to date.** It keeps every setting and asks only about those the
    `.env` lacks, then adds them below the others under a line saying when.
    - Every setting is a pair of functions, one that asks and one that writes, in a list that says which key shows it
      is there. A new setting is added to that list, and every installation that runs the installer again is asked
      about it. Before, a kept `.env` was asked about links alone, by a branch of its own.
    - A setting a hand-made `.env` names in a comment counts as there: `docs/server.env` leaves the optional ones
      commented out.
    - The version is asked on every run, the current one suggested, and replaced in its line if changed: running the
      installer again is also how a server changes between stable and newest.
    - A copy of the `.env` as it was is kept before the first change.
    - In a folder the sync server and the backup server share, the `.env` is always kept. Before, the sync server's
      installer could write it anew and drop the backup server's settings. A backup server installed beside a sync
      server running newest is suggested newest.
    - Reinstalled, an installer fetches the image and restarts the server, and offers no invite code or invitation.
  - **A release's notes list the server settings new since the release before** (`scripts/settings.mjs notes`): read
    from `docs/server.env` and `docs/backup.env` at both tags, each with the comment above it, marked when compose
    requires it, followed by the installer's two commands. The publish job puts them at the top of the notes GitHub
    generates.
  - **The settings are named everywhere** (`scripts/settings.mjs check`, in the build job, with `bash -n` on both
    installers): every key an installer writes is read by its compose file, and every key a compose file reads is in
    its sample. `docs/backup.env` lacked `MYCEL_BACKUP_ALLOW_HOSTS`; it is there now.
  - README, `docs/SERVER.md` and `docs/BACKUP.md` say how to bring a `.env` up to date, and name the two new settings.
  - `test:link` failed once in CI ("The folder has no such note"). Its offline folder case looked up a note on the
    folder's page right after the page caught up. The owner's device writes a new note into the folder's document only
    once its events settled, which can be after the link was made. A race in the test, not in the page: it now waits
    until the page lists the note.
  - Verified: both installers run in Git Bash with scripted answers, the settings written to a file of another name
    (`MYCEL_ENV_FILE`), without Docker and with a stand-in for `docker` that logs its calls:
    - fresh, *newest* with links and an address;
    - again, switched to *stable* - the one line replaced, the copy beside it -, and once more with nothing asked but
      the version and nothing changed;
    - over `docs/server.env` of 1.0.1, made by hand: only the version, links and the address asked and added;
    - over a file the installer of 1.0.1 wrote: the same;
    - the guests' address refused with another scheme and with a `?`, its trailing slashes dropped;
    - versions `foo`, `1..1`, `1.` and `11` refused, `1.1` taken;
    - the backup server added beside the sync server: its settings added and `PUID` kept, *newest* suggested; both
      installers run again there, the `.env` kept without asking;
    - the sync server added to a backup server's folder: every setting asked but `PUID`, then *Start the server now?*
      and the invite code made;
    - a sync server's `.env` written anew on request, the old one kept as a copy;
    - with the stand-in: fresh, `compose pull`, `up -d` and `mycel invite`; run again, *Fetch the image and restart
      the server now?*, `pull` and `up -d` and no invite code; the backup server's the same with its compose file.
    - `settings.mjs notes 1.1.0` lists `MYCEL_TAG`, `MYCEL_LINKS` and `MYCEL_PUBLIC_URL` against 1.0.1, and
      `MYCEL_BACKUP_TAG` and `MYCEL_BACKUP_ALLOW_HOSTS`.
    - Not run here: the installers with a real Docker, which the laptop does not have, and the notes in a real release.

- **1.0.11** (2026-12-10, branch `feat/link-export`; not released) - **1.1, stage 5: export, and links for the operator**
  (`docs/PHASE9.md`, L9, Q2). Page, installer and documents; the server and the plugin are as in 1.0.10.
  - **Download as Markdown and Print / save as PDF** above a note opened through a link, and beside a folder's note,
    for every link - one that may only read, too, and one that ended. A download is the note's text as it is in the
    browser, named after the note.
  - **Printing:**
    - The page has a print stylesheet of its own: the note alone, black on white, its text kept as text. Nothing of the
      page around it is printed - bar, tree, buttons, banners, other people's carets.
    - CodeMirror draws every line once printing starts, by itself.
    - A print waits for the note's pictures first. Otherwise a picture never scrolled to was still being decrypted when
      printing drew it, and was printed as its name. A picture's address is handed out at once once it is made
      (`PictureResolver` may return it), so the print draws the picture itself.
    - The PDF is named after the note: the page's title is the note's while it prints, also when printing through
      Ctrl+P.
  - **The installer asks about links:**
    - whether to allow them, explained with what it means for the server;
    - the address guests use (`MYCEL_PUBLIC_URL`), checked as the server checks it;
    - that the proxy passes `/link/` and that offline needs https.

    A `.env` it keeps from before links is asked once, and only the two lines are added.
  - **README** (what links do, what they cannot protect against, as PHASE9 says it must) and `docs/SERVER.md` (a
    section of its own).
  - Verified:
    - `test:link`: the pictures a print waits for - each once, none from an address with a scheme, no note.
    - In a headless Edge, against a demo server, on a folder's note of 300 lines with a picture at line 281:
      - the buttons beside the note's name, on a phone below it;
      - the download, the note's text named `Journal.md`;
      - the print button waiting for the picture and then printing;
      - the page's title "Journal" while printing and back after it, also with a second print announced meanwhile;
      - in print every one of the 303 lines drawn and the picture loaded, and the PDF 9 pages long.

      Found there: the title went back wrong when a print was announced twice (printing to PDF announces one of its
      own). Fixed.
    - The installer run with answers in a scratch folder: links on, an address with a slash at the end taken without
      it, the `.env` written. Not run: the path that keeps an older `.env`, since preparing one meant writing a `.env`,
      which a permission rule here refuses. Read through instead.

- **1.0.10** (2026-12-10, branch `feat/link-folders`; not released) - **1.1, stages 3 and 4: a shared folder through a
  link, pictures, and the page offline** (`docs/PHASE9.md`, L1, L4, L5, L8). Server, plugin and page. Both stages in one
  version: they changed the same files of the page, and the user tries them together.
  - **Making one:** *Share via link…* in a folder's menu, to read or to edit, as for a note. A folder not shared yet becomes
    one with no members. The window counts the notes as their starting points are taken. On the server the link is a
    member of the folder's room (`meta.links` of the `fld:` room). Its key is the folder's current epoch, sealed to it,
    with the owner's writer certificate for a link that edits. It starts where the making moved the folder and each of
    its notes (`from`), without history as every link (Q1). It reaches every note whose meta names the folder, from that
    place on (`linkAccess`), and nothing else: no note outside the folder, no `idx:` or `set:` room.
  - **A note in a shared folder has no link of its own:** "share the folder through a link instead". Its keys derive from
    the folder's (invariant 28), and a link of its own would have needed them sealed apart.
  - **Revoking** is a rotation of the folder, every note in it named, excluding the link (`Folders.revokeLink`,
    `checkFolderRotation` with the link leaving). The other links and the members read on under the new epoch, and the
    revoked guest reads nothing written after it. The owner's devices revoke an expired folder link as a note's
    (`revokeExpired`). Ending the folder's share ends its links, and the account forgets their records.
  - **The folder's access window** lists its links beside the people, with *Copy* and *Revoke*. A folder shared only
    through links is no longer "only you", and can be stopped sharing.
  - **The page** shows a folder as Obsidian does: its notes, subfolders and pictures as a tree on the left, a drawer on a
    phone, the note open on the right. A guest who may edit:
    - creates a note, its folders by its path (`Days/Sunday`). The id is from the folder's key and the first generation
      the folder's document does not know (invariant 5). The note is registered as one of the folder's, owned by its
      owner (`subscribe` with the folder), and written into the folder's document only once the server took it;
    - renames or moves a note inside the folder;
    - deletes nothing (L4). A name taken, regardless of case (`pathKey`), or a path out of the folder is refused with a
      word under the field (`notePathProblem`, invariant 31).
    Someone else's rename moves the open note's title along; a note moved out of the folder or deleted closes.
  - **Pictures, read-only (L5):** a note's embedded pictures (`![[map.png]]`, `![](map.png)`) are shown below the line
    that names them (`view/embeds.ts`). A folder's pictures can also be opened from the tree. They come only from the
    share's own files, resolved as Obsidian would within the folder, or by the note's list for a note shared with its
    files. An address with a scheme is never asked. Read through the blob routes with the link's token, the room named
    (`?room=`), and allowed only for a blob that room's list names (`canReadBlob` for the link's principal). Each is
    decrypted and checked by its hash in the browser, 25 MB at most, and shown from a `blob:` address, which the
    policy allows. *Share via link…* for a note has a switch, *Show its pictures*: the note's files going along, the same
    choice as for contacts.
  - **The guest's list at `/s/`** says which shares are folders.
  - Verified by `test:link`, extended: a folder shared with a contact and through a link.
    - The guest reads and edits, and the owner's devices and the contact see the edits. The caret is marked
      "Dana · guest (for Dana)".
    - The guest creates `Ideas/New.md`, which reaches every device, and renames a note. A name taken and a path climbing
      out are refused.
    - The folder's picture and a shared note's picture are read and match their bytes.
    - The token reaches the folder's keys and its notes, not a note outside it, and no picture through a room that does
      not list it.
    - A note in the folder gets no link of its own, and a reading link creates nothing.
    - Revoked: the guest is told, the other link and the contact read on, and the revoked guest reads nothing written
      after. An expired folder link is revoked by the other device. Ending the folder's share ends the remaining link.
  - Looked at in a headless Edge, against a demo server: the tree, a note with its picture, a new note in a subfolder, a
    rename, a name taken, a picture opened, and on a phone's width the drawer closing when a note is picked. No console
    message beyond the connection's, and no policy violation.
  - **Offline (stage 4, L8).** The guest's browser keeps every room a link opened in IndexedDB, one database per room
    (`mycel-guest/<linkId>/<room>`, `web/src/core/storage.ts`). It holds the document, the outbox and the place in the
    log with both fingerprints, through the plugin's own `LocalCursor` and y-indexeddb: a change typed is in the browser
    before it counts (invariant 15). The guest vault keeps the last sign-in's sealed bundle (`signIn`) and the rooms kept
    (`rooms`).
    - **Opened offline**, the link opens from the kept sign-in (`LinkSession.resume`): the bundle opens with the secret
      alone, and the page has no token. A note or folder this browser held as the server sent it is shown at once
      (`known`). Never an empty document the server has not sent yet (invariant 10). Its keys are asked for with its
      first frame, and the first connection signs in.
    - **The service worker** (`web/src/sw.ts`, served at `/s/sw.js`) keeps the page's files per build, all at once, and
      answers from them only when the network does not; it answers nothing else - no key, picture or socket. A new
      version is said at the bottom of the page, and swapped in only when the guest reloads.
    - **A banner while offline** for longer than three seconds: "Offline - your changes to 2 notes are kept in this
      browser and sent once you are back online". Where the browser keeps nothing, it says to keep the page open, and
      the page asks before it is left.
    - **A folder's notes written in on an earlier visit** are opened at the folder's start, so they are sent without the
      guest opening them again. No new note is made offline: its room is made on the server first.
    - **The server holds another log** (a backup restored, invariant 19): the room is held, nothing is sent, and a window
      over everything offers the guest's version as Markdown - the note as the browser had it when it last met the
      server -, then takes the server's: what the browser held of the room goes, and the page opens again. A link that
      may only read takes the server's without asking.
    - **A link that ended** opens from what was kept, read only, and the banner offers what never reached the server as
      Markdown. *Remove from this browser* deletes every room kept, after offering the same.
    - **Closing writes the outbox before the document goes:** y-indexeddb closes the database with the document, and the
      outbox written after that was lost (found by the new tests).
    - Verified by `test:link`, its guests' rooms in fake-indexeddb:
      - opened again with no network: the note at once, from the kept sign-in;
      - typed offline, kept after the page closed, sent once online, the session signing in by itself;
      - a log whose last frame does not match: held, the page told, the guest's version the one from before, nothing
        typed meanwhile sent; reloaded, still held, the version offered still the one from before (kept in the room:
        once caught up, the document holds both); and the server's taken;
      - an ended link showing what was never sent;
      - a room removed;
      - a folder opened offline with its note, no note made offline, and the note written offline sent without being
        opened;
      - `sw.js` served as a script under the page's headers.
    - Looked at in a headless Edge with the network switched off. Reloaded offline, the page came from the worker and
      the folder and its note from IndexedDB, with the banner. What was typed survived another reload. Back online the
      page signed in by itself (`4401`, then a token) and the owner's file had the text. And the window of another log:
      the guest typed, the fingerprint of their acknowledged frame was changed in the browser's database, and opened
      again the note was held - the window on a desktop and a phone, *Download Friday.md*, and the server's version
      taken. A fingerprint changed where only the link's starting snapshot had come is no other log, and was rightly
      not held (invariant 19: a snapshot reaching the place is compaction).
- **1.0.9** (2026-12-10, branch `fix/storage-lost`; not released) - **databases the system closed, noticed.** Plugin only.
  - **Found by the user** on an iPad with 1.0.1 and the cause confirmed with them. The joining window was left open for two
    days, Obsidian in the background (not closed), the iPad at its memory limit. On coming back, the log had three
    "saving the local log position failed … The database connection is closing" in one millisecond. Thirteen minutes later
    the answer:
    - made the copy of the vault;
    - recorded the choice;
    - threw on the next write, the Time Machine's mark into the account's settings;
    - stopped the start with "Mycel could not start; see the console".

    The window still looked done, and nothing synced.
  - **The cause:** iOS ends the process that holds every page's IndexedDB when memory runs short (WebKit bugs 277615,
    273827, 309386). Every connection is closing from then on. Often nothing opens again until the page starts anew,
    which in Obsidian means a restart. Mycel never noticed. Its writes went into closed connections:
    - y-indexeddb's writes threw out of the Yjs transaction that made the change;
    - the outbox and log positions failed with only a log line.

    It was not only joining: any device in that state stopped keeping and sending changes until Obsidian restarted.
    Nothing was lost. Each change is in its file, which a start merges three ways; what came from the server is read
    again from the last log position kept.
  - **Watched** (`sync/storage.ts`): every connection the plugin opens. A connection is lost when:
    - it gets a `close` event, which comes only for a closing the page did not do itself;
    - a transaction is refused on a connection the plugin did not close. This is checked after every failed write, when
      Obsidian comes back to the foreground, and on every reconnect, since WebKit does not always send the event;
    - a database does not open.

    A database the plugin deletes itself (a disconnect) is no loss. A failed write no longer throws out of its
    transaction (`guardWrites`); thrown into an editor's binding, CodeMirror would have switched it off for good
    (invariant 6). An open that fails now says so, where before everything after it waited for good.
  - **What follows** (`storageLost` in `main.ts`; the session tells its host, `SyncHost.storageLost`):
    - The sync stops and starts anew, as a restart of Obsidian would, with a notice saying so.
    - If the databases do not open (`probeStorage`, also before every start), or are lost again within two minutes of
      starting anew, the sync stays stopped. A window over everything (`StorageModal`) says to close Obsidian completely
      and open it again, with *Try again*; the status bar reads "stopped - restart Obsidian".
  - **A choice carried on keeps its pairs:** the join record holds what was said of the moved pairs (`JoinRecord.moves`).
    The carry-on places them; those placed before the stop are no question any more. Before, every pair became two notes.
  - **The Time Machine's mark** of a joining no longer stops the joining it marks.
  - **A choice that failed half way says so in the joining window:** "Joining stopped", with the reason, and that it carries
    on at the next start (`JoinStopped`); before, the window stayed waiting.
  - **A start that fails names its reason** in its notice, never "see the console".
  - Verified by `test:join`, extended, with fake-indexeddb:
    - a database closed with a `close` event is a loss, and a change made then throws nothing;
    - one closing without the event is found by the first write that fails;
    - one the plugin deleted itself is no loss;
    - a database that refuses to open says so, and the check before a start finds it, and one that never answers;
    - the iPad's case: a device new to the vault, its databases closing while its window waits, with a moved pair. The
      start stops at the first write after the answer, starts anew, carries the choice on unasked with the pair as
      chosen, and the vault on the server follows;
    - the same device, syncing, has its databases closed with the event, starts anew, and edits go both ways;
    - a record left with a pair is carried on with it placed.

    Checked by putting the bugs back: without the guard the first case throws and the iPad's case stops the suite; without
    the pairs in the record, the four checks of pairs fail.

    Obsidian's ESLint rules: no new finding. On a device: WebKit's behaviour itself, the window and the notice.

- **1.0.8** (2026-12-09, branch `fix/excluded-list`; not released) - **excluded notes and files listed too.** Plugin only.
  Asked for by the user after 1.0.6: the list of what stays on this device should name everything that does not sync,
  not only the files too large for the server.
  - Under This device, *Files that stay on this device* now also lists every note and file the account's exclusions
    (All devices, *Exclude*) keep off the sync, folded per exclusion, with how many each covers. A path several match is
    the first one's (`excludedBy`, `sync/glob.ts`); a group shows at most 200 paths and says how many more. The text
    adds that hidden files and folders are not part of the vault in Obsidian, so they never sync either.
  - Verified: `test:merge` - the grouping, in the exclusions' order, empty ones left out. All suites and the plugin's
    typecheck. The settings tab itself only on a device.

- **1.0.7** (2026-12-08, branch `feat/moves`; not released) - **moves nobody saw, found and asked about.** Plugin only.
  Designed with the user (`docs/MOVES.md`, decisions M1 to M8) after they moved a note and connected a vault whose notes
  lay in other folders than the server's.
  - **The bug:** a move travels only through Obsidian's rename event. Without the event, the next start saw two
    unrelated things: a note missing at its old place, which it brought back from the server, and a file at the new
    place, which it took for a new note. Every device then had the note twice. A file moved like that turned up twice
    on the other devices, while on this device it stayed missing. The event is missing when:
    - Mycel was not running: Obsidian closed, *Sync this vault* off, signed out, or started offline and closed before the
      server answered;
    - the move was made outside Obsidian while it was closed;
    - a device new to the vault had its notes in other folders (case c).

    Offline with Mycel running was never affected: the rename waits in the device's own copy of the index.
  - **Found at every start** (`sync/Moves.ts`), before the store starts. *Gone* is a note or file this device agreed on
    whose file is missing both where the index has it and where the device last had it. *Fresh* is a file the index does
    not know and the device has no record of. A gone one and fresh ones of the same name (ignoring case) are a question.
    For a note, each candidate shows how alike the two are: the share of lines both have, by a line diff against the
    server's text; below 50 % it is marked *differs a lot*. For a file it shows *identical* (same hash) or *different
    content*. A gone one with no candidate is asked about as deleted. A path any vault event named since the session
    began is never asked about, since its event is carried out.
  - **Held until answered:** the gone note is not pulled back and the gone file not fetched again; the candidates are
    neither taken in nor uploaded. Everything else syncs. The holds live in memory, and the next start finds the same
    again.
  - **The window** (`history/MovesModal.ts`): *Moved or deleted while Mycel was not running?* It shows one card per note
    or file, with the server's place and its last change, and each candidate with its place, its last change, its
    percentage and these choices:
    - *View*: both versions line beside line; both pictures for a picture.
    - *Moved here - keep this place*: the rename that never came, carried out.
    - *Moved here - keep the server's place*: the file moved back.

    The content is merged three ways against the base, so a conflict keeps both and goes to *Compare versions*. Under the
    candidates, *Deleted* (to the trash, restorable) and *Bring it back*. Someone else's shared note offers no *Deleted*,
    which would leave the share. Every answer is carried out at once and its card says what came of it. With two or more
    moves that have a single candidate at least half alike, one button answers them all, either place (a choice of mine,
    for a reorganized vault). *Later* leaves them held, and a notice kept in the notification center, the command *Moved
    or deleted while Mycel was not running…* and the next start bring the window back.
  - **Joining** (case c): the joining window lists *Moved, most likely*. Each pair shows both places, both last changes,
    the percentage and *View*, with a choice of *the same - this vault's place*, *the same - the server's place* or
    *different*, and buttons for all at once. Nothing is chosen in advance. A choice with pairs left open asks first;
    those count as different, kept as two as before. A pair said the same becomes one path before the choice is carried
    out (`Joining.placeMoves`), either by renaming the index entry or by moving the file here, which the chosen mode then
    treats like any path that differs. A pair moved counts as in common, so a reorganized vault is no longer *almost
    nothing in common*.
  - **The last change, everywhere** (M8):
    - in this window and the joining window: the author's time of the newest change of a note (`DocStore.lastChange`),
      a file's `updatedAt`, and the file's modification time here;
    - beside every note or file that differs in the joining window;
    - in *Compare versions*, whose reviews now record both times (`Review.mineAt`, `theirsAt`); reviews from before have
      none, and show none.
  - Verified:
    - `test:moves` (new, in CI):
      - a note moved while a device was stopped is asked about with its percentage and kept here, and the other device
        follows with no copy anywhere;
      - moved and edited there while edited on the other device: merged three ways;
      - the server's place with a conflict, which records both times in its review;
      - deleted, which the other device trashes, and brought back;
      - two candidates sorted by percentage;
      - *Later*: nothing pulled or uploaded meanwhile, asked again at the next start;
      - a rename the session saw is not asked about;
      - a candidate left over becomes a note of its own;
      - a picture moved, identical, followed elsewhere;
      - a device joining with its note in another folder: the pair listed, the plan *related*, kept at this vault's
        place, and the other devices move it and get its new line.
    - `test:sync` (jsdom): the window's cards, percentages and marks, no delete for someone else's note, an answer and its
      confirmation, the button for all, *Later*. Also both versions side by side with what both have folded and the
      changed words marked, and the joining window's rows, undecided by default and asked about before merging.
    - All suites, the plugin's typecheck and Obsidian's ESLint rules (no new finding).

- **1.0.6** (2026-12-08, branch `fix/local-files`; not released) - **the files that stay on this device, listed.** Plugin
  only. Asked for by the user. Under This device, *Files that stay on this device* lists every file larger than the
  server takes, with its size, the largest first; with none, it says so and names the limit. Before, only the log and a
  file's own cloud ("local") said which they were. Only the device itself knows its own, so the list is per device; the
  limit under All devices points to it.
  - A file renamed or deleted while too large left its old path in the set behind the list and the cloud; both are
    dropped now, and the list drops whatever is gone, excluded or within the limit since.
  - Verified: `test:join` - the 1.5 MB video on a server taking 1 MB is listed with its size, moved into a folder it is
    listed under its new name alone, and once the server takes 3 MB and it went up the list is empty. All suites, the
    plugin's typecheck and Obsidian's ESLint rules (no new finding).

- **1.0.5** (2026-12-08, branch `fix/file-limit`; not released) - **a new device's files counted, the server's file limit
  shown, and a recovery code checked without spending it.** Plugin only.
  - **"Upload this vault? … 0 files"** (found by the user, installing on a new vault with pictures). The window of a device
    new to a vault leaves out files larger than the server takes (audit 2, L7). The plugin learned that limit only once
    the attachments started, after the window, so until then it was 0 and every file seemed too large. Not only the
    count was wrong: the comparison held no file at all, so *Take the server's version* and *Overwrite the server* did
    nothing for files. Files the server had under the same name were then kept twice where they differed. Nothing was
    lost: the files went up once the attachments started.
    - **Fix:** the session asks the server for its limits before the comparison (`SyncSession.loadLimits`), retrying
      until it answers, and again on every connection. A limit raised on the server therefore holds from the device's
      next connection on, without restarting Obsidian.
    - The attachment store keeps the limit itself, null until the server said it: unknown, nothing is uploaded and the
      comparison refuses to count.
    - The tests' harness had asked for the limit before the session, which is why every suite passed. It now leaves that
      to the session, as the plugin does.
  - **The limit is shown** under All devices, "Attachments on the server": files up to so many MB sync, set on the server
    by `MYCEL_MAX_FILE_MB`. Before, a video that never synced said so only in the log.
  - **Check a recovery code** (asked for by the user): *Check a code…* beside the recovery code in Account. It runs only
    the first step of a recovery, which hands out the second wrapping and changes nothing, opens the keys on the device
    and compares them with the account's own. The answer is one of:
    - it works;
    - the server does not know it (replaced, used, deleted, or mistyped);
    - not a recovery code;
    - another account's;
    - this account's, but not its current keys.

    The code is not spent, and the server learns nothing a recovery begun would not tell it. It paces and counts the
    check like that step: a code it does not know counts against the address like a wrong password.
  - Verified:
    - `test:join` (a server of its own taking files up to 1 MB): the window counts a new device's note and picture and
      leaves out a 1.5 MB video, whose cloud says it stays on the device; the server restarted with 3 MB, the device
      knows the new limit on its next connection, and the video goes up without a restart. Checked by putting the bug
      back (the limit asked for only after the comparison): 15 checks fail, among them those of the earlier cases of
      taking the server's version and overwriting the server, which now go through the session as the plugin does.
    - `test:account`: a code checked works twice in a row (nothing spent), a typo, an unknown code and another account's
      code say so, the code used in a recovery no longer works while the new one does, and a code replaced in the
      settings no longer works.

- **1.0.4** (2026-12-07, branch `feat/link-edit`; not released) - **editing a note through a link: 1.1, stage 2**
  (`docs/PHASE9.md`). Plugin and page; the server is as in 1.0.3.
  - **Links that may edit.** *Share via link…* offers *Can edit* beside *Read only*. Every epoch's key sealed to such a
    link carries the owner's writer certificate for the link's signing key, as a writer's does (invariant 32). The page
    signs every change with that key and the certificate, and every device checks it by `frameVerdict`, as it checks a
    member's. The server refuses a push from a link that may only read (`denied read-only`). A link's role is fixed: to
    change it, make a new link and revoke the old one.
  - **Typing on the page**: the plugin's own editor binding (`editorSyncExtension`), with undo and redo of the guest's
    own typing alone, and the keys of a plain editor. The page says whether everything was taken ("Live"), is being sent
    ("Live · sending…"), or waits ("Offline - your changes wait"), and asks before it is closed while anything is unsent.
    What was typed is held in memory until the server took it; keeping it in the browser while offline is stage 4.
  - **Presence and the guest's name.** A guest who may edit names themself in a field of the page; name and colour are
    kept in that browser. Their caret is signed with the link's key and certificate:
    - the owner's devices draw it as "name · guest (the link's note)", from the account's record of the link;
    - anyone else in the note draws it as "name · guest", from the guest's own word (a contact claiming to be a guest is
      still shown by the name given to them);
    - the page draws the owner's caret as "name · owner", checked against the owner's key from the bundle, and anyone
      else's only with a certificate of the owner's;
    - a guest who may only read has no certificate, so sends no caret and has none drawn.
  - **The links in "Who has access"**: below the people, each link with its note, when it was made, when it ends and
    when it was last opened, *Copy* and *Revoke*; the window reads "Only you have access" only with neither people nor
    links.
  - **The owner's devices revoke an expired link** on every connection and hourly. The server already refuses it; revoked,
    the note also moves to an epoch the link never gets, so nothing after its end is sealed to it, even by a server that
    went on serving it. Another device finding it gone forgets its record.
  - Verified by `test:link`, extended:
    - a link made to edit, the guest's edit reaching both of the owner's devices and the reading guest, and the owner's
      edit reaching the guest;
    - the guest's caret on the owner's device, marked with the link's note;
    - the owner's caret on the page, marked as the owner's;
    - the other guest's caret on a reading guest's page;
    - a reading guest unable to sign a change, its forged push refused by the server and never reaching the file, and its
      caret never drawn;
    - the owner's other device revoking an expired link it knew only from the settings, the note moving on, the record
      gone, a second pass finding nothing, and the editing guest reading on under the new epoch.

    **Looked at in a headless Edge** with the real build and a demo server:
    - the badge, the name field, typing with Enter reaching the owner's file;
    - the owner's caret drawn on the page in its colour, and the guest's on the owner's device with the link's note;
    - undo taking back the guest's typing on both sides;
    - a phone's width;
    - no policy violation and no exception.

- **1.0.3** (2026-12-06, branch `feat/link-read`; not released) - **reading a note through a link: 1.1, stage 1**
  (`docs/PHASE9.md`, the user's decisions L1 to L11 and Q1 to Q4). Server, plugin, CI, the server's image, and a package of
  its own for the page, `packages/web`.
  - **A link is a member without an account.** Its secret lies in the address's fragment, which no request carries. Three
    things derive from it: the link's id, the key it signs in with (the server keeps its hash), and the key that seals its
    bundle. The bundle holds the note's room, the role, the title, the owner and the owner's signing key, and the link's
    own key pairs. The server keeps the link in the note's meta beside the members (`link:<id>`), and every rotation seals
    the new epoch's key to every link as to every member. A revoked link gets none.
  - **On the owner's devices**: *Share via link…* in a note's menu and as a command, for the account's own notes outside
    shared folders, to read only for now. The window offers:
    - an expiry of 7, 30 (the default) or 90 days, or none, and a note for oneself;
    - the address with *Copy* and a QR code;
    - the note's links, each with when it was made, when it ends and when it was last opened, *Copy* again (the secret
      kept in the account's settings, `shareLink:<id>`, never in the backup server's copy) and *Revoke*, which moves the
      note to a new epoch.

    Keys are sealed to a link only when this account recorded making it *and* the server lists it (invariant 32). A link
    the server lists that this account never made stops the rotation.
  - **The server**, with `MYCEL_LINKS=on` (off unless set):
    - making, listing and revoking a note's links (`/links`); listing and revoking work with links turned off, so an
      owner can still end them;
    - the guest's sign-in (`/links/sign-in`, paced like a sign-in), which gives a token of scope `link` for that one
      room: its keys and its WebSocket `/link/<id>`, nothing else;
    - the page at `/s/`, from a fixed list of files, under a strict policy: no script but its own, nothing from anywhere
      else, no referrer, never in a frame.

    A link that ends, revoked or expired, closes its sockets with 4412. `MYCEL_PUBLIC_URL` names the address links point
    to, when the devices reach the server by another one.
  - **The page** (`packages/web`, built into the server's image):
    - it signs in with the link and opens its bundle;
    - it checks every key's seal and every frame's signature against the owner's key from the bundle;
    - it shows the note read only, in CodeMirror with the Markdown highlighted, and nothing from a note ever becomes
      HTML;
    - it follows the owner's changes live and says when the link ended;
    - it keeps the links opened in that browser (IndexedDB) and lists them at `/s/`, the guest's vault.
  - Verified by `test:link` (new, in CI): two devices of the owner and guests built from the page's own code. It covers:
    - the link made, listed by the server and synced to the other device;
    - a guest reading live;
    - a second link made, which rotates the note, and the first guest still reading;
    - a revoke ending that guest alone, its sign-in refused afterwards;
    - the token's scope: its own room's keys, and nothing of another room, the index, the settings, a log or the
      account;
    - an expiry;
    - a link this account has no record of stopping the rotation;
    - the page's headers and policy, the script's type, no path naming a file.

    **A bug it found:** the guest never asked for the key of an epoch it had not loaded, so after a rotation (another
    link made) it stopped reading. It now asks again, at most every two seconds per epoch.

    **Looked at in a headless Edge** with the real build and a demo server: the note shown, the owner's edit arriving
    live, a phone's width, the guest's vault, and a reload without the fragment. CodeMirror writes its styles into a
    `<style>` element, which the policy refuses. The editor therefore lives in a shadow root, where CodeMirror uses a
    constructed stylesheet instead, and no violation is left. The page also has an icon of its own, so the browser asks
    for no `/favicon.ico`, which the server answered with 401.

- **1.0.2** (2026-12-06, branch `chore/minor-releases`; not released - see below) - **the plugin's own warnings from the
  directory's review, and releases from minor versions only.** Plugin and CI.
  - **The window's timers**: every `setTimeout` and `clearTimeout` of the plugin is the window's, as Obsidian's guidelines
    ask (in Electron the bare ones may be Node's, which hand back objects); a timer is typed as the number it is. The
    tests that run without a window give it one.
  - **Obsidian's element helpers**: carets, the Time Machine's marks and its bar, a notice's button and the log in the
    settings are made with `createSpan`, `createDiv`, `createEl` and `createFragment` instead of `document.createElement`.
    The tests' stub of Obsidian has them too.
  - **A release only from a minor version** (the user: develop on `main`, and release only a good state, so nobody gets
    something error-prone): CI makes a release from a tag `x.y.0` alone, and the server's and the backup server's images
    are `latest` only for one; `main` publishes them as `edge`, and the plugin as the `latest-build` pre-release, as before.
    The root's `manifest.json` and `versions.json`, which Obsidian reads to know what to install, stay at the last release
    (1.0.1) until the next, and the root's `versions.json` lists releases alone: listing every version made Obsidian offer
    an older app versions that have no release to fetch. A release tag that disagrees with the manifests fails.
  - What the directory still reports are the servers' code read as if it ran in Obsidian, and what needs Obsidian 1.13.
  - The audits' ten releases are gone, their tags kept (2026-12-06): each audit tag had made a release of its own.

- **1.0.1** (2026-12-06, branch `fix/community-review`) - **what the community directory's automatic review found.**
  Plugin, and the server's dependencies.
  - **No style elements any more** (its two errors, the first): the marks in the file explorer - notes to compare, shared
    folders, what the Time Machine greys out - are rules by path, which no stylesheet file can know. They now go into a
    constructed stylesheet the document adopts (`RuleSheet`) instead of a `<style>` element. A system web view without
    constructed stylesheets (iOS before 16.4) shows no marks and logs so.
  - **Obsidian 1.8.7 or newer** (the second): the keys in Obsidian's local storage (`app.loadLocalStorage`) need it,
    while the manifest said 1.7.2. `versions.json` names 1.8.7 for 1.0.0 too, which needed it as well.
  - **The server's dependencies updated** past their advisories: fastify 5.12.8 (a denial of service through HTTP/2
    trailers, a header check bypassed), fast-uri, and ws 8.23.1 (memory exhausted through pongs).
  - **Its warnings in the plugin's code**: promises left running on purpose marked as such (`void`), `onunload` no longer
    returns a promise Obsidian would drop (`unloading` holds it, for the tests), the console shows errors and warnings
    only (the rest at its verbose level, all of it in the log file as before), `noticeEl` replaced by `messageEl`, type
    assertions that changed nothing removed (in the server and the backup server too), and the `fetch` client the tests
    use moved out of the plugin into `scripts/`. What stays: the server's and the backup server's code is read as if
    it ran in Obsidian - Node's modules, its timers, its console -, and `setWarning` and `display` would need Obsidian
    1.13. Checked with Obsidian's own rules (`eslint-plugin-obsidianmd` 0.6.0, its recommended config) before release.

- **1.0.0** (2026-12-05, branch `feat/release-1.0.0`, tagged `1.0.0`; the user: "now we are really ready for v1.0.0") - **the first release.** Everything of 0.9, verified on the user's devices, the audits before it done
  (`docs/AUDIT8.md` to `docs/AUDIT10.md`). The plugin only.
  - **A README for users**, as Obsidian's community directory shows it (the user's wishes): at the top, that Mycel is
    still being tested and a complete backup before installing it is mandatory, and that it was written entirely with
    AI; then what Obsidian's developer policies require to be said - a server of one's own and an account on it are
    needed, and what goes over the network (only that server, and a backup server of one's own through it; no
    telemetry). Then what it does, getting started, and its limits. Everything about developing - building, testing,
    releases, how it works inside - moved to `docs/DEVELOPMENT.md`.
  - **Installers for the servers** (the user's wish): `install/server.sh` and `install/backup.sh` download the compose
    file into a folder of one's choice (the current one by default), ask for every setting with an explanation and a
    default - the sync server's signing key already suggested, at random -, write the `.env` (readable only by its
    owner), and start the server and make the first invite code or invitation if wanted. Beside the sync server, the
    backup server's settings are added to the same `.env`. Tried with scripted answers (the settings written to another
    file by `MYCEL_ENV_FILE`): wrong answers asked again, the file as meant, the shared folder kept intact.
  - **Tidied for publishing**: `manifest.json` and `versions.json` at the repository's root too, which Obsidian's
    directory reads (`test:load` checks they match the plugin's); what was personal or stale left the docs, and the
    maintainer's words are quoted in English.
  - **Styles from the stylesheet** (Obsidian's plugin guidelines): remote carets and selections take their colour as a
    CSS variable, the Time Machine's tooltip its place, and *Use this server* is hidden by a class.

## 0.9 - hardening (from 2026-11-03, spec `docs/PHASE8.md`)

- **0.9.46** (2026-12-05, branch `fix/audit10`) - **the tenth audit's findings fixed; the audit rounds before 1.0.0 end.**
  Plugin and server.
  - **The tenth audit** (`docs/AUDIT10.md`) read 0.9.45's fixes and found **nothing above low**: five low findings, one of
    them one contact alone. By the rule they are fixed without another round. The scripts are `npm run test:audit10`, in CI.
  - **A contact can no longer flood another's inbox** by replacing their keys again and again (L1): one word of a
    replacement per account waits, the oldest.
  - **Replacing one's own keys keeps the contacts' word of theirs** (L2), so nothing is sealed to keys they replaced.
  - **A note waiting for its folder is told about once** also in a vault with two shared folders (L3).
  - **The maker of a code is told** when a contact entered it with keys never heard replaced, and how to connect instead
    (L4).
  - **A lost answer to a redemption is sent again** (L5), so neither card stays at "not connected" while everything syncs.
  - **Verified**: each script of the tenth audit failed on `fix/audit10` before its fix and ends without a `FAIL` after (L4's
    reaches its state another way now that L2 keeps the word); the suites listed in the report's table passed.

- **0.9.45** (2026-12-05, branch `fix/audit9`; the user: "yes, do it exactly like that") - **the ninth audit's findings fixed.**
  Plugin and server.
  - **The ninth audit** (`docs/AUDIT9.md`) read 0.9.44's fixes (`audit-8`..`audit-9`): every one holds, and nothing one
    attacker can use alone. One medium finding, caused by 0.9.44, and four low ones. The scripts are `npm run
    test:audit9`, in CI.
  - **A contact whose key replacement never reached this device can be connected again** (M1): replaced twice while
    the other was away, only the newest word was kept on the server, signed with a key the other never knew - and since
    0.9.44 the new code was refused, for good. Now the server keeps every such word; "connected" is shown only once the
    other side answered; and a code with new keys for such a contact asks: "New keys for Anna?", taken only if the
    person says it came from them.
  - **A note moved into a folder that waits** is no longer asked about again and again: said once, and asked again once
    the folder moved on (L1).
  - **The catch-up after a refused removal is tried again** until it goes through (L2).
  - **Ending the share of a large folder** no longer blocks the window - 5,000 notes in 37 ms instead of 10 s (L3) - and
    the notes in its trash are included (L4).
  - **Verified**: each script of the ninth audit failed on `fix/audit9` before its fix and ends without a `FAIL` after (the
    large folder's script now calls what ending a folder calls); `test:replace` takes a contact's code with new keys only
    once asked; the suites listed in the report's table passed, one after another.

- **0.9.44** (2026-12-05, branch `fix/audit8`; the user: "then go ahead with the fixes") - **the eighth audit's
  findings fixed.** The plugin only.
  - **The eighth audit** (`docs/AUDIT8.md`), the one before 1.0.0, narrowed as the seventh, read everything since
    `audit-7` (0.9.39 to 0.9.43) and found nothing one attacker can use alone: 3 medium findings in ordinary use, all
    reproduced, and 3 low ones. The scripts are `npm run test:audit8`, in CI.
  - **A note moved into a shared folder waits while the folder does** (M1): after a server was restored from a backup
    taken before someone was removed from the folder, a note moved in was written whole under the folder key they kept.
    Nothing joins a folder behind the epoch this account knows it in; the note is asked about again once the folder
    moved on.
  - **A removal the server refuses no longer stops the folder** (M2): refused - the person had left meanwhile, say -,
    every note of the folder stayed unwritable on all the owner's devices until a reconnect more than a minute later. The
    folder, or the note, is moved on at once.
  - **A network change while a note catches up no longer asks whether the server lost data** (M3): what a connection
    given up still had waiting to be applied was taken for the next connection's answer - since 0.9.41, which gives a
    connection up within seconds. It is dropped now; the next connection asks for it again.
  - **Smaller** (L1 to L3): the card of a deleted vault goes once that vault opens here, and nothing clears the databases
    of the vault that syncs; where someone's access to a note began goes also when the note leaves the folder or the
    folder's share ends; a friend code with other keys for a contact who did not replace theirs is refused. Left: the
    "not connected" mark for one's own replacement still trusts the server's time - it decides nothing.
  - **Verified**: each script of the eighth audit failed on `fix/audit8` before its fix and ends without a `FAIL` after;
    the suites listed in the report's table passed, one after another.

- **0.9.43** (2026-12-04, branch `fix/contact-card`) - **a contact not connected is one card** (the user: the contact
  and the row under it read as two separate cards, not as belonging together). The contact's row - name, id, the name
  given to them, *Remove* - why nothing syncs, *Send … a code* with *New friend code*, and *Or enter the one … sends
  you* with the field and *Connect* lie in one card with an orange edge, as the card of a deleted vault does. The plugin
  only; nothing but the layout changed (`test:load`, `test:replace` as before).
  - **Found on the device run with 0.9.42**: the field of its own and *Connect* work as meant; the layout was the one
    finding.

- **0.9.42** (2026-12-04, branch `fix/contact-code-field`) - **a field of its own for the code of a contact not
  connected** (the user: the field for new contacts read as making a second one, though it updates the entry). Under
  such a contact a row says why, offers *New friend code*, and takes their code in a field of its own with *Connect*.
  Only a code of that contact is taken there; anyone else's is refused before anything is sent, and stays theirs to
  use. The plugin only. **Verified**: `test:replace` enters A's code at another entry (refused, the code still open),
  then at A's (connected again, one entry, the name kept).
  - **Found on the device run with 0.9.41** (both test vaults' logs): the ping is answered since the server's update
    (12:10; before, an image pulled before CI had published 0.9.41 answered it as unknown), and no connection was given
    up wrongly; the friend code from the guest's entry connected the two again. The two lines written on both sides
    while unconnected came out one under the other as they were written, not on one line: a note's text merges
    letter by letter, and each side had made its line itself (an empty line here, the guest's unsent `test` of
    12-01 there), so neither line was the other's. Both kept whole, as meant (invariant 4).

- **0.9.41** (2026-12-04, branch `fix/share-states`) - **the user's findings of the device run with 0.9.40: why a shared
  note stops syncing is said where it shows, and a network gone is noticed within seconds.** Plugin and server.
  - **The red cloud the user asked about** came from *Replace all keys*, run five minutes before the vault was deleted
    (both test vaults' logs, read with the user's leave): the contact took nothing the owner sealed until a new friend code,
    as designed, so their edit waited unsent - and the one notice about it was easily missed. Now:
    - **The contact is marked on both sides** in Contacts - *not connected*, why (they replaced their keys, or you did
      and they still know the ones before: the server now keeps when, `keysReplacedAt`; a code exchange records
      `confirmedAt`), that nothing shared between the two syncs either way - with *New friend code*: the code is for
      them, the entry is updated when it is entered, the name given to them kept. Confirmed anew, the notice says
      "connected again", not "1 contact added".
    - **A note of a contact who replaced their keys shows an orange cloud** saying so, and that what is written waits.
  - **A note or folder whose owner deleted the vault it is in says so** (the user's decision: the share goes on for the
    others during the week, then ends with everyone's copy). The server tells the members when an owner's vault is
    deleted or taken back (`owner-vault`) and lists them (`GET /shares/owner-deleted`); a device asks on every
    connection. Said once in the notification center, and on the note's share mark (orange) until it is cleared;
    when the share ends, its notice says why.
  - **A network gone is noticed within ten seconds** (the user: the plugin did not notice the internet gone). A socket
    over a network gone quietly stays open for minutes, and the server's pings the browser answers unseen. Now the
    device asks after five quiet seconds (`MUX.ping`, answered `pong` ahead of the connection's queue) and gives the
    connection up after five more without an answer; a phone after fifteen and ten, as agreed. The system saying it is
    offline ends the connection at once, back online connects at once rather than after the backoff, and a connection
    that does not open within ten seconds is tried again. An answer late behind a long message doubles the wait for the
    next connection, so a slow line is not given up on for good. A server before 0.9.41 answers the ping as unknown,
    which serves as well.
  - **The user's scenario run as a test** (their question): the keys replaced, the contact not confirming them, the
    vault deleted and its week over - the contact keeps every note as its own, with what it wrote while waiting, and
    nothing is left unsent (`test:replace`).
  - **Verified**: `test:socket` swallows everything between device and server without closing anything: the connection
    counts as lost in under two seconds (at 300 ms each in the test), and connects again once the network is back.
    Checked by putting the bug back: without the check both checks failed. `test:replace` checks both contacts'
    states, the code for a contact, the entry kept with its name, the member hearing of the deleted vault (said once)
    and the scenario above; `test:rooms` the members' notice and list, and nothing left after the vault is taken back.

- **0.9.40** (2026-12-01, branch `fix/deleted-vault-card`) - **the user's findings of the device run with 0.9.39, and
  their design for a vault deleted on the server.** The plugin only.
  - **A vault deleted on the server is offered back until its data is gone** (the user: once its window was closed,
    nothing led back to it; and signed in while nothing synced was a state between the two). The device now looks
    signed out - the sign-in form, for this account with another vault name or another account - while it keeps
    that account's session, keys and all, in `settings.deletedVault` (`account/deletedVault.ts`). A card at the top of
    Account offers *Take it back* through that session, whatever is signed in meanwhile, and *Upload anew…*; the status
    bar and a notice in the notification center open the window again. Taken back - here or on another device, which
    every device asks about at its start, when the settings open and every five minutes -, a device whose session was
    kept syncs again by itself; made anew elsewhere, it meets the new vault by its name. Once the data is gone, the
    card and the kept session go. A sign-in meanwhile replaces the kept keys, and the card stays with the kept token. A
    start never unlocks the kept session: with no token in the settings the server refuses, and the refusal forgot the
    keys.
  - **The log under This device**: today's and yesterday's, the newest entry on top, growing while the tab is open,
    in a box of its own that scrolls (the user's wish: no more copying it somewhere to read it).
  - **The move-in window says where *Move it back* puts the note**: back where it came from, or, for a note found
    in the folder's place, the top of the vault (the user: in a large vault one wondered where it went). A file moved
    back beside one of its name keeps its extension (`x 2.png`, not `x.png 2.md`).
  - **Verified**: `test:load` starts a device whose deleted vault's session is kept - nothing unlocked, the keys kept,
    the vault asked about through the kept session -, then has the vault taken back on another device (signed in
    again and syncing), a sign-in meanwhile (the card keeps its token), and the data gone (card and keys go). Checked
    by putting the bug back: without the start's guard the keys were forgotten and both checks failed. `test:merge`
    checks the card's verdicts and how the log splits into entries; `test:folders` and the found-note scripts of the
    fourth and fifth audits pass, the log naming where a note was moved back to.

- **0.9.39** (2026-11-30, branch `fix/audit7`; the user: "start the last audit") - **the seventh and last audit's
  findings fixed; the audit loop before 1.0.0 ends.**
  - **The seventh audit** (`docs/AUDIT7.md`), narrowed to ordinary use first, read 0.9.38 (`audit-6`..`audit-7`) and
    found 1 high, 1 medium and 3 low findings. Every one is fixed; the scripts are `npm run test:audit7`, in CI. As
    agreed beforehand, no further round.
  - **A folder's notes stay safe after a server is restored** (H1, ordinary use): once a member was revoked from a
    shared folder and the server restored from a backup taken before, the owner went on writing the folder's notes
    under the folder key the revoked member kept. A note is never written under a folder epoch below the one the
    account knows the folder in - it waits for the folder to move on -, and every rotation of a folder raises the floor
    of every note in it.
  - **A catch-up goes past the floor again** (M1), so it never lands on a key sealed up to the floor.
  - **Smaller** (L1 to L3): a damaged frame of one's own note now asks instead of waiting for good (0.9.38's fix had
    missed the notes); a revocation raises the floor before it is sent; a folder's revocation ends the history its
    notes recorded for the member.
  - **Verified**: every script of the seventh audit ends without a `FAIL` (`test:audit7`; each failed before its fix -
    H1's script changed to assert that nothing is written while the folder waits, then to deal with the listed member),
    the second's to sixth's still do, and every suite passed, one after another (`test:backup` with restic, `socket`,
    `vault` and `folders` against a scratch server).

- **0.9.38** (2026-11-29, branch `fix/audit6`) - **the sixth audit's findings fixed.**
  - **The sixth audit** (`docs/AUDIT6.md`) read the fixes of 0.9.37 (`audit-5`..`audit-6`) and found 1 high, 2 medium
    and 4 low findings, all reproduced. Every one is fixed; the scripts are `npm run test:audit6`, in CI. By the
    user's new rule the medium ones start no round; whether the high one does is the user's call.
  - ***Replace all keys* goes by this device's own copy of the settings and the index too** (H1): the server could
    hand over an earlier state of either - every item of it genuine - and have a note's new keys sealed to someone
    revoked, or to a folder the note had left.
  - **A revocation is never lost to a catch-up** (M2): a catch-up the server started while a revocation waited took
    its place, and the floor never reached the revocation. Every rotation is kept until answered, and no catch-up
    starts meanwhile.
  - **A folder shared with history seals a note's own epochs only as far as the account knows the note** (M1).
  - **Smaller** (L1 to L4): a folder's catch-up no longer creeps its notes' floors; a catch-up whose request failed is
    tried again in the same run; a frame damaged on the server's disk in one of the account's own rooms is held as
    another log - the index merged, a note asked about - instead of waited on for good, and no longer stops *Replace
    all keys* on a device with its own copy of the index; a folder's history is recorded on its notes too, so a member
    who also has a note on its own is renewed.
  - **Verified**: every script of the sixth audit ends without a `FAIL` (`test:audit6`; each failed before its fix -
    one script changed to confirm the owner's new keys first, as the design requires), the second's to fifth's still
    do, and every suite passed, one after another (`test:backup` with restic, `socket`, `vault` and `folders` against a
    scratch server).

- **0.9.37** (2026-11-29, branch `fix/audit5`) - **the fifth audit's findings fixed.**
  - **The fifth audit** (`docs/AUDIT5.md`) read the fixes of 0.9.36 (`audit-4`..`audit-5`) and found 1 high, 1
    medium and 2 low findings, all reproduced - the high one a regression of 0.9.36's own fix. Every one is fixed; the
    scripts are `npm run test:audit5`, in CI. Since it found more than low ones, a sixth audit reads these fixes.
  - ***Replace all keys* needs the whole vault index again** (H1): 0.9.36 took the server's word for the folder of a
    note no index names - and the server could make every note unnamed by withholding or damaging the index, so a
    private note's keys went to a member of one of the person's shared folders. The replacement now stops without the
    whole index, and a room the index does not name gets nothing sealed to anyone.
  - **Renewing a contact seals only what this account gave them** (M1): it sealed whatever epochs the server listed -
    history a share without history withheld, and keys of epochs the note never reached, which a later revocation then
    landed on. The account records where each person's access began; renewals and shares with history seal nothing
    before it or past what the account knows the note in.
  - **Smaller** (L1, L2): a catch-up after the server went back moves the note to the floor itself, so a lying server
    can no longer creep the floor through catch-ups it starts, and the floor follows a rotation as soon as the server
    took it; a note found in a shared folder's place stays the vault's own across a restart before it first synced.
  - **Verified**: every script of the fifth audit ends without a `FAIL` (`test:audit5`; each failed before its fix),
    the second's to fourth's still do, and every suite passed, one after another (`test:backup` with restic, `socket`,
    `vault` and `folders` against a scratch server). `test:security`'s check of a server moving a note back was
    changed: it asked for an epoch past the revocation's and now asks for none the attacker holds - a catch-up goes to
    the revocation's epoch itself.

- **0.9.36** (2026-11-29, branch `fix/audit4`; the user's rule of rounds: audits go on "bis der Audit Agent maximal
  unkritische Dinge findet") - **the fourth audit's findings fixed.**
  - **The fourth audit** (`docs/AUDIT4.md`) read the fixes of 0.9.35 (`audit-3`..`audit-4`) and found 1 high, 2
    medium and 2 low findings, all reproduced. Every one is fixed; the scripts are `npm run test:audit4`, in CI.
    Since it found more than low ones, a fifth audit reads these fixes.
  - ***Replace all keys* no longer stops on a note's folder** (H1): a note that ever left a shared folder, a note
    deleted in a folder whose share ended since, and a room a folder's writer made that no index names each stopped
    the replacement - and with it, carried on at every start before anything syncs, all sync on every device, for
    good. Past folder epochs are read, an unnamed room is written anew as the folder's, and where index and server
    disagree only the note's own members count.
  - **A note found in a writable folder's place stays this vault's until taken in** (M1): 0.9.35 asked before it
    went into the folder, but its room had gone to the folder's owner already; answered "move it back out", it
    never synced again.
  - **A contact renewed after replacing their keys gets every epoch** (M2): the epoch a replacement began while they
    were left out was never sealed to them, and what was written under it - in a note, or a whole shared folder -
    was lost to them for good. The server takes keys of the epochs since the newest a member holds now (a **server
    update**).
  - **Smaller** (L1, L2): the migration of 0.9.35 still compares where a log stood while reading it again, so a
    server restored meanwhile is noticed at the first start too; and the account's own frames no longer prove an
    epoch, so a lying server cannot creep the floor up through them - a device writes only within a jump of what
    it has proof of.
  - Of the audit's notes: the joining window says what each choice does with a case clash.
  - **Verified**: every script of the fourth audit ends without a `FAIL` (`test:audit4`; each failed before its fix),
    the second's and third's still do, and every suite passed, one after another (`test:backup` with restic,
    `socket`, `vault` and `folders` against a scratch server; `test:recovery` passed in its one run).

- **0.9.35** (2026-11-29, branch `fix/audit3`; the user: "fix every finding, the small ones too") - **the
  third audit's findings fixed.**
  - **The third audit** (`docs/AUDIT3.md`): a fresh agent attacked what changed since the second
    (`audit-2`..`audit-3`, the fixes of 0.9.33 and 0.9.34) and found 4 high, 3 medium and 9 low findings -
    most of them fixes of the second audit that were incomplete or broke something beside them. Every one
    is fixed; the scripts are `npm run test:audit3`, in CI. From now on every new minor or major version
    gets such an audit of what changed since the last, round after round until one finds nothing above
    low (`CLAUDE.md`, Conventions; the brief in `docs/AUDIT-BRIEF.md`).
  - **Honest changes after a compaction are kept** (H1): 0.9.33 took a compaction snapshot's epoch for a
    place in the log and dropped the frames of older epochs after it - which any rotation within the
    retention leaves -, so a new device, one after *Disconnect*, one away longer than the retention, missed
    text for good, and merging it back doubled lines. A room's epoch comes from its frames alone again. A
    device of 0.9.33 or 0.9.34 reads each log it may have passed over again from the start, once, and its
    **first start opens every note once**, as before 0.9.15.
  - **Replacing all keys** (H2, H3, M3): a note's folder comes from this vault's index, never the server's
    answer - a server naming a folder for a private note had its keys sealed to that folder's members; an
    item no key opens keeps its bytes instead of stopping everything - a writer's garbage as an epoch's
    only frame stopped the replacement and all sync for good; and a contact who replaced their keys gets
    nothing sealed until they confirmed the new ones, renewed then (the server lets a rewrite leave them
    out).
  - **A file found in a writable folder's place is asked about** (H4): what a start's scan finds there - a
    device meeting the vault with its own files, files written while the sync stood still - went into
    someone else's folder at once. It is asked about now, as a note moved in is.
  - **Names in shared folders** (M1, L5): every name beginning with con, prn, aux, nul, comN or lptN
    (`Contacts.md`, `Concepts/`) was refused in a shared folder, by a dot left unescaped; and names are
    folded as NTFS and APFS fold them (`ſ`, `ς`, `µ`, `ı`).
  - **Backups** (M2, L8): unreadable notes are measured against the fewest of the week's runs, so nine more
    a run no longer slip under the hold; and a task's check gives up after two minutes.
  - **Smaller** (L1 to L4, L6, L7, L9): an epoch the server names raises the floor only a jump past one
    proven; the trash goes by the earlier of the device's and the server's clock (the server's health names
    its time); a folder's writer takes back a reader's squatted note id even when written into; *Overwrite
    the server* leaves what this device holds back for a name a case apart; a `null` link claim no longer
    stops claiming; a note counts as written by others once someone else's frame is found in it; and a
    deleted vault is denied its owner from the server's start, a restore during a sweep no longer undone.
  - **Verified**: every script of the audit ends without a `FAIL` (`test:audit3`), the second audit's
    still do (`test:audit2`), and every suite passed on the finished branch, one after another (`test:backup`
    with restic, `socket`, `vault` and `folders` against a scratch server). The new scripts of L4, L6 and L7
    were run against the code before their fix and failed. `test:recovery`'s known race ("carries on in the
    same note", still open since 2026-11-06) failed in 2 of 5 runs of this branch and none of 3 of `main`;
    the failing runs all took the path where P2 moves the ended note aside (audit 2, H3), which the passing
    ones never did.

- **0.9.34** (2026-11-29, branch `fix/audit2-rest`; the user: "what you left open, so 1.0 is clean") -
  **what the second audit left, closed or accepted with its reason.**
  - **The server reads whole logs a few at a time** (H5): whole logs and `GET /times` at most 8 at once
    per account and 24 in all; 256 wait, anything beyond is `429` (`RoomHub.heavy`). A deleted vault's
    rooms answer its owner as no one's until it is restored, and `user remove` keeps the removed
    account's vault ids as `retired`, never to be made again (L9, invariant 35). Checked in
    `test:rooms`.
  - **A contact is taken for replaced only on their own word** (M11): *Replace all keys* signs the notice
    with the signing key it replaces, the server puts it into each contact's inbox - a device that was
    away hears it too, which before it never did - and a device marks the contact only when the key it
    pinned says so. Checked in `test:replace`, with a notice the server forged itself.
  - **More unreadable than before holds the retention** (M6): a backup run that could not read ten or
    more notes and files more than the run before - content the sync server withheld or damaged,
    frames no key opens - keeps every earlier backup until confirmed, as one that saw much vanish
    does. The first run after updating only starts the count. Checked in `test:backup`.
  - **Names a case apart** (L10): `Plan.md` and `plan.md` are one file on Windows, macOS and most
    phones, and so are the two ways of writing `é`. Every search for a free name - a folder placing a
    note, a copy set aside, a version restored, a conflict copy - takes such a name as taken now
    (`pathKey`, `vaultFind`, `pathTaken`), and a note or file the index has at such a name is not
    created from the server, said once, instead of opening the other one. Found by its own check: two
    pulls running side by side both found the name free - asked again right before creating, with the
    names being created counted. `scripts/audit2/case-only-collision.mts`, in `test:audit2`.
  - **The backup server, smaller** (L8): a session idle for 30 minutes ends, repositories are checked
    one at a time, and `GOOGLE_APPLICATION_CREDENTIALS` is no longer passed to restic.
  - **Docker hardened**: both compose files drop every capability but the five the start needs and
    set `no-new-privileges`; CI starts both images exactly so. `docs/BACKUP.md`, "Keeping it out of
    your network", says how to keep a taken-over container away from the home network with
    `DOCKER-USER`, and the host's own services with `INPUT`.
  - **Accepted, with the reason in `docs/AUDIT2.md`**: free space before the joining copy (L6, no API
    for it inside the gate), a pairing replaced on the sync server's word (L8), and a note's past
    folder ties for a device new to it (needs signed ties; after 1.0.0).

- **0.9.33** (2026-11-27, branches `fix/cosmetics` and `fix/audit2`; the user's findings on 0.9.32,
  the wish of 2026-11-13, and the second audit) - **the second audit's findings fixed; overwriting the
  server with this vault; the timeline, the backup and undo windows clearer.**
  - **The second audit** (`docs/AUDIT2.md`, asked for by the user before 1.0.0): a fresh agent attacked
    the project from every role and found 3 critical, 5 high, 12 medium and 10 low findings, a
    reproduction script for each serious one. Every reproduction was run again here before the fixes,
    and each worked. Critical: a person paired with a backup server ran any command on it (a snapshot
    id taken by restic for an option); a malicious server could read what contacts share (the device
    took its own public keys from the server's copy of the account); one relay message ended the sync
    server. High: *Replace all keys* sealed a private note's keys to any contact the server listed;
    sharing again sent a writer's linked file of this vault; a private note made offline merged into
    someone else's shared note; one unreadable frame stopped *Replace all keys* for good; presence
    could exhaust the server's memory. All fixed, the mediums and most lows too - each and what was
    left is in `docs/AUDIT2.md`, "What became of it". The scripts are `npm run test:audit2` now, in CI.
    Found along the way: the fix of H4 alone would have let a wrong folder tie empty a note's whole
    history during a replacement - only an epoch whose key opens something else drops what does not
    open; and the fix of H3 first set a writer's own new note in a folder aside again and again - it
    holds only against a note already written. Checked by every suite, `test:folders` and
    `test:replace` among them.
  - **Overwrite the server with this vault** - the other direction of taking the server's version,
    for when the server's state went wrong: a third choice in the window of a device meeting the
    vault (invariant 34), for another state of the vault, another vault, or the same state when the
    server has more; asked again before it is done. A device that synced before reaches it through
    *Disconnect this vault*. What differs goes up in this vault's version as an edit made here: the
    server's text or file is taken for the base both last agreed on (`DocStore.serverAsBase`,
    `AttachmentStore.serverAsBase`), the server's text backed up first, and the start sends this
    vault's against it - three ways, so what another device writes meanwhile stays; a file's new
    version names the server's as the one it replaced. What only the server has is deleted there as a
    delete made here: restorable from the trash and the history, and carried out on the other devices
    only where nothing changed since. Notes and files someone else shared, and those of shared
    folders, are merged as ever. An empty vault never overwrites the server. The Time Machine marks
    the moment before. Checked in `test:join` (a device overwriting: what goes up, what is deleted
    and in the trash, the file's version naming the one it replaced, the backup of the server's text,
    the other device following, nothing merged or pulled down on the device itself, the mark).
  - **The same state twice on the timeline** (found by the user): the mark of a restore came right
    after the version before it, which said the same. The ticks never repeat a state, but the marks
    were added beside them unchecked. Now a plain tick beside a mark goes when the two are found
    alike (`TimeMachineSession.dropRepeats`): a note's text at both moments compared; for a folder
    or the vault every path, every file's content, and the text of each note the server took a
    change of after the earlier moment - by its author's clock it may lie between (more than twelve
    such notes: both stay). A folder's tick shows its state until shortly after its last change, so
    there the repeat may follow the mark - the case `test:timemachine` met. Checked in
    `test:timemachine`: a restore's mark after a version alike (the version goes), one after a version
    that differs (both stay), a folder's tick after its mark alike (it goes, the empty folder before
    stays).
  - **"This backup is only on this device"** read, without a backup server, as if something had
    failed. Without one it now says "Backed up on this device": none is set up, so every backup is on
    this device only, nothing went wrong, and where to set one up; the rollback's window says the same
    before. With a backup server that did not hold the same, it says so as before.
  - **Undo of a rollback or restore** did not say that it goes through the Time Machine and lands at
    the moment before. The button is *Undo in the Time Machine…*, and the window that opens it says
    so: it goes straight to the moment before, *Restore this version* takes it back, *Abort* leaves
    everything as it is.
  - **Cosmetics** (on 0.9.32): the line under the buttons of "Compare versions" is always there and as
    high as it gets, so selecting no longer pushes the list down (measured in a headless Edge from
    360 to 1200 px); the Time Machine's legend is a group of its own in the bar, each kind of line
    drawn as on the timeline, instead of the end of the text's second line.

- **0.9.32** (2026-11-27, branch `feat/merge-drag`, the user's finding on 0.9.31 and their
  decision) - **lines dragged in "Compare versions", as cards on a board.**
  - **Why.** The range of 0.9.31 worked on the device but was, in the user's words, unintuitive
    and hard to follow: the second click rebuilt the window - passages joined - without showing
    beforehand what would happen. Their idea: every line dragged on its own, several selected and
    moved at once, anywhere in the middle, between lines already there too. *Take* stays.
  - **How it works now.** A version's lines are dragged by their number into the middle and copied
    there - the version stays as it was, its lines in the middle marked. A click on a number selects
    the line (no longer takes it), Shift-click every line from the one clicked before; dragging one
    selected line carries all of them, in their version's order. The middle is a list of lines
    (`MergeDraft`: `Slot.items`, each a version's line by its number or one written by hand), each
    with a handle: dragged within the middle it moves, onto a version it goes out (Delete does that
    for the selected ones). A line marks where they would go, the place's middle is lit, and a label
    by the pointer says what is carried; near the list's edge it scrolls. Let go between two lines
    both have, a place of their own opens there (`Passage.inserted`, `MergeDraft.put`): a gap on both
    sides, no passage to decide, gone again once empty - which is how the user's two blocks go one
    under the other: this device's block taken, the other's lines 11 to 17 dragged below its closing
    `---`. Clicked into, the middle is a field to write in as before; lines left as they were keep
    where they came from (`edit` diffs the text against the lines), so *Give back* still takes them
    out. Pointer events, not the browser's drag and drop, which a finger does not reliably start: the
    numbers and handles take no scrolling (`touch-action: none`), the rest of the window does.
    *Range of lines*, Shift-click ranges that join passages, and splitting with the eraser are gone.
  - **Checked** in `test:merge` (the user's two blocks; putting lines before, after and between
    lines both have, at the top and at the bottom; a place reused from above and below; moving
    within and between passages, several at once, before one of themselves; a place going once
    empty; text written by hand keeping its lines' origin; *All from*, *Empty again*) and `test:sync`
    (in jsdom, with the hit test told what lies under the pointer: a click selects and lets go,
    Shift-click selects the seven lines, dragging carries them with its label and line, the place
    opened, Apply; a handle moving a line, onto a version taking it out, Delete; writing in the
    middle; the eraser, the last line dragged out and *Empty again* closing a place). And looked at
    in a headless Edge driven over the DevTools protocol, the real stylesheet with Obsidian's
    variables stood in for: the two blocks dragged with a real mouse, a line moved and dragged out,
    the middle written in, Apply; at a phone's width with a finger, a line dragged into the middle.
    That a tap selects could not be seen there - the emulation made no click from a tap on any
    button, *Take* included.

- **0.9.31** (2026-11-27, branch `feat/merge-ranges`, the user's findings on 0.9.30 and their
  decision) - **a note open while its device joined is listed too; a range of lines in "Compare
  versions".**
  - **The bug.** A note that differed only by text the other side added - one version holding all
    of the other - should be marked in the explorer and listed in "Compare versions" like every
    note merged without a base, and was not always, as the user found. A note shown in an editor
    when its device joined is merged by the editor's binding (`resolveEditorEdits`), not by the
    file's reconcile; where the editor's version was the shorter one, the note took the longer one
    there and no review was made - the one branch without it. Now it makes one, as the file's
    does. Whether that was the user's case is not known for certain: the device was not reachable
    to read its log. Checked in `test:join` (a device joining with such a note open in an editor),
    the new check seen failing without the fix, and nothing else.
  - **A range of lines** (the user's case: a block `PC: --- … ---` written in the same place on
    each device). The window lays out the lines both versions have on the same rows, `---` and the
    empty lines too, and those cut each block into passages; neither block could be put under the
    other whole. A line's number clicked, then another one of the same side Shift-clicked - or,
    without Shift on a phone, two numbers tapped with *Range of lines* on - brings everything from
    the first to the last into the middle as one piece, lines both have included. Where the range
    reaches past its passage, everything it touches becomes one passage (`MergeDraft.takeRange`):
    what the passages held stays in front, the lines both have in it are the range's from then on,
    shown fainter. The numbers of lines both have begin or end a range too. The passage's eraser
    splits it again into the passages it was made of, *Empty again* splits all of them. The first
    number is marked, and a line under the buttons says what comes next. Checked in `test:merge`
    (the user's two blocks, one under the other; splitting; earlier choices, text written by hand,
    a range inside one passage, *All from*) and `test:sync` (Shift-click, *Range of lines*, the
    eraser and *Empty again* in the window, in jsdom).

- **0.9.30** (2026-11-26, branch `feat/disconnect-vault`, the user's finding on 0.9.29 and their
  decision) - **disconnecting a vault, instead of resetting a device's sync.**
  - **The bug.** *Reset this device's sync* waited about twenty seconds on a device and then said
    "the database mycel-history/… is still open", leaving the device stopped, signed in, its copies
    of the notes gone but its records kept. The local history (`indexedDbHistory`) never closed its
    database - not when the sync stopped, nor when someone asked to delete it, which the notes'
    databases do (lib0's `openDB`). Deleting it waited for that, timed out, and the reset ended
    there, before it started the sync again. Every reset on a real device went so; the tests ran
    with stores in memory. The history now closes with the sync (`HistoryStore.close`) and gives
    way to a deletion (`onversionchange`). Checked by putting the bug back: with the close taken
    out, `test:join` fails with the device's very message.
  - **Disconnect this vault** (This device, also signed out) replaces the reset, as the user asked:
    signing out and being disconnected had been two states with no use for the one in between, and
    a vault should be separable from the sync without a trace. It signs out and removes everything
    the device kept for syncing: the databases of each vault of the server this Obsidian vault
    holds here (`VaultClaims.held`), what it agreed on and how it met the vault, notes to compare
    kept on this device alone, the Time Machine's copies (never while a journal needs them), the
    keys in Obsidian's storage (`forgetSecrets`), its claims, its log and notifications, and its
    settings - the server's address kept. The safety copies (`backups/`, `rollbacks/`) go too,
    unless the window's box keeps them; it says how much they hold. Files of the vault, the
    server and the other devices are not touched; the server knows no devices, so nothing there
    names this one. What was not sent the window says first - connected, it waits for it a while
    -, since it then stays in the files alone. Signed in again, the device meets the vault as a new
    one (invariant 34). Its record is written before anything goes and leaves with the settings at
    the end (`settings.disconnecting`): a start that finds it carries it on before anything syncs,
    and a failure says so in the status bar and a notice, with *Try again*. *Sign out* still keeps
    everything, to carry on where it stood. Checked in `test:join` (disconnecting, signing in
    again as a new device, the copies kept on request, a journal's copies kept) and `test:load`
    (the real plugin carrying on a disconnect at its start: only this vault's databases, keys and
    claim gone, the settings as new, nothing started).

- **0.9.29** (2026-11-26, branch `feat/reviews-everywhere`, the user's findings and decisions of
  the day after 0.9.28) - **notes to compare on every device, the Time Machine's marks, resetting
  a device's sync, one Obsidian vault per vault of the server, and smaller things.**
  - **Notes to compare on every device.** A note merged without a base, or with both sides
    kept, was listed only on the device where its versions met: the review lay in its plugin
    folder. Nothing required that. The reviews live in the account's settings now, encrypted and
    signed like the rest of it and never seen by people a note is shared with: every device marks
    the notes and can put one together, *Apply* or *Done* takes it off everywhere. Each names the
    device where the versions met, so the window says "This device" only there and that device's
    name elsewhere (`versionNames`). A later merge on the same device takes its earlier review's
    place; another device's review of the same note stays beside it. *Apply* checks the review is
    still there - put together on another device meanwhile, it would merge a second result into
    the first. Reviews from before move into the settings the first time they are read; one too
    large to send to every device (3 MB of text), or beyond 500 waiting, stays in the plugin
    folder. The backup server leaves reviews and marks out of the settings it writes into the
    decrypted copy.
  - **No conflict markers.** A three-way merge where both sides changed the same passage wrapped
    it in `<<<<<<<` markers unless an account-wide setting said otherwise; since "Compare versions"
    every such note is listed anyway. Both sides now stay one after the other, as a merge without a
    base keeps them, and the setting is gone. What one side alone changed - a line deleted there
    too - still merges as before.
  - **The Time Machine marks the moments before** a merge that kept both versions, "Compare
    versions" applied, a device joining the vault (and how), the answer when the server had other
    data, a note's or a folder's share begun or ended - recorded in the account's settings as they
    happen, their time taken before anything changed, the last 300 kept: a note's past shows its
    own, a folder's what lay in it and what concerns the whole vault. A merge's review used to be
    stamped after the merge was written - marked at its time, the merged note would have shown -,
    and is stamped before now. Opening the Time Machine where notes still wait to be compared says
    so instead of refusing, as the user decided: a restore keeps both versions, and going back is
    how a merge gone wrong is undone.
  - **Reset this device's sync** (This device): signing out kept the device's databases and what
    it agreed on, so signing in again carried on where it stood. The reset forgets them - the
    databases, the bases, how the device met the vault - and starts again: the vault copied,
    compared with the server and the person asked, as on a new device. Files, server and the other
    devices are not touched; the device stays signed in. Refused while anything written here has
    not reached the server (`SyncSession.whyNotForget`). Plugin and tests reset through the same
    `SyncSession.forgetDevice`.
  - **One Obsidian vault per vault of the server and computer** (invariant 36). The databases are
    named by the server's vault id alone, and every Obsidian vault on a computer sees the same
    ones: two syncing the same vault of the server would share copies, outboxes and log positions,
    and a reset or a deleted vault in one would clear the other's. The first to sync it claims it
    (`VaultClaims`, in `localStorage`, which all of them share); another one syncs nothing, says
    which one holds it and offers to take over, and the first stops the moment it hears. Clearing
    a deleted vault's databases now waits for them to go (`deleteLocalStores`), and only in the
    vault that holds them.
  - **Smaller things.** The status bar said "synced 2/16" - notes open of notes synced, read as
    two of sixteen synced; it says how many notes sync, and the open ones in its tooltip. The
    vault's id and deleting it on the server shared one row under Account; they are two rows under
    All devices. A device has a name (This device), its kind until given one, used in lock windows,
    "Compare versions" and the marks, and an id that tells its reviews from another's.

  Checked in `test:join` (reviews on another device, *Done* there taking them off here, a review
  from before moving into the settings, two devices' reviews of one note side by side, a later
  merge replacing the earlier on its device, a review put together while another device merged
  anew staying, one too large staying local, the names; the marks of a device joining and of
  each merge on another device; a device forgetting its sync only with everything sent, its
  databases and records gone, meeting the vault as new and merging nothing twice; the claims of
  two Obsidian vaults), `test:timemachine` (each kind of mark in a note's, a folder's and the
  vault's past, their words, the last 300) and `test:merge` (a conflict without markers, a line
  deleted on one side staying deleted). On a device only: the settings rows, the window when
  another Obsidian vault holds the vault, a real reset, the hint on opening the Time Machine,
  the marks on the strip.

- **0.9.28** (2026-11-25, branch `fix/readonly-folders`, found by the user, the cause found with
  them) - **nothing waits any more for a folder Windows will not remove, and
  the Time Machine no longer takes its own lock for another device's.** On one of the user's computers - the
  same versions as on the others - the plugin took a minute to start, half of the settings missing
  meanwhile; opening, aborting and restoring in the Time Machine took a minute each; and a second
  window came up beside the Time Machine's own. The plugin's log said, about 56 seconds after each
  start, opening and leaving, `removing the copies of the Time Machine failed … EPERM: operation
  not permitted, rmdir '…\timemachine\copies'` (once Obsidian's own "File system operation timed
  out", after 60). The cause, found on that computer: **Google Drive for desktop synced the vault and set
  the read-only attribute on every folder in it**, about seven seconds after the folder appeared.
  Shown there: a new folder in the vault was read-only after 7 s, with Obsidian closed too; one in
  `Documents` outside the vault, or in `C:\Temp`, was not; with Google Drive stopped, or the vault
  no longer in it, none was after 60 s. Windows refuses to remove a read-only folder (`rd`:
  "Access is denied"), while its files go. Obsidian's recursive `rmdir` removed the copies,
  refused the folder and took about eleven seconds per try to say so (by the log's times); 0.9.27
  tried five times, and waited for it before the sync started, before the past was shown and
  before leaving it. Each opening made `copies` anew, and it turned read-only again. **0.9.27's
  diagnosis - Windows holding the copies a moment - was wrong**: it was this attribute from the
  first EPERM on, which no retry outlasts. Now:
  - The plugin never relies on removing a folder (`emptyFolder`, `pluginFolder.ts`): files one by
    one, then the folders as far as the system lets them, and once one refuses no other is asked.
    So for the Time Machine's copies (whose folders simply stay), for old merge backups and a
    vault's copy before joining (`BackupStore.prune`), and for rollback copies
    (`pruneRollbackCopies`, and `Rollback.copyIsBackedUp` - which removed the copy whole, failed
    on the folder once its files were gone, and then said the copy lay on this device alone).
  - Nothing waits for clearing the Time Machine's copies. `PastFiles.finish` removes the journal -
    it alone says the past may still lie in the files (invariant 30) - and clears behind it; a
    start clears behind the start of the sync; an opening clears nothing. A clearing never takes
    the copies of an opening going on beside it, never runs while a journal waits, runs one at a
    time, and the plugin's unload waits for it (invariant 26).
  - A folder of now that the past lacks, emptied and then refusing to go, stays empty in the past
    instead of failing the moment shown.
  - **The lock.** The server tells every device of the account about a lock, the device taking it
    too, before it answers. The Time Machine knew its lock only from the answer, so its own lock
    reached it first - in the PC's log 4 to 6 ms before `locked the vault for a preview`, at every
    opening: a second window (`LockedModal`) over the Time Machine's own, whose *Lift the lock*
    lifted the Time Machine's own lock; the editors read-only by "another device"; the connection
    holding what it wrote. A rollback's lock had been known beforehand all along, and so had the
    tests' harness's - which is why no test saw it. Every lock now goes through one `OwnLocks.take`
    (`VaultLock.ts`), known as this device's before the request goes out: the rollback's, the Time
    Machine's and the harness's.

  Checked in `test:timemachine` with a plugin folder whose folders refuse as on the PC, each
  refusal taking four seconds: leaving the past, a start (`TimeMachineControl.recoverAtStart`) and
  an opening wait for no folder; the copies go behind them, file by file, an old name too, and no
  folder is asked; a copy still being read is waited for; leftovers are not cleared while a journal
  waits; a clearing running beside a new opening leaves that opening's copies; a journal that
  cannot go still fails leaving and is finished by the next try; old backups, a vault's copy among
  them, and rollback copies go file by file with one folder asked; where folders may go, they go
  along. A lock is known as its own while asked for and forgotten when refused; a real device
  taking a lock never locks itself, while the other device does. Checked by putting both bugs
  back: 11 checks fail, among them the device locking itself on its own lock - in the test's own
  server, too, the notice arrives before the answer. On the PC the vault was taken out of Google
  Drive; its folders stay read-only until cleared, and the stuck `timemachine\copies` is kept for
  trying 0.9.28 there.

- **0.9.27** (2026-11-24, branch `fix/timemachine-cleanup`, found by the user) - **a rollback from
  the Time Machine failed on Windows after every file was already back.** The user merged a note,
  opened the Time Machine at the moment before it and chose *Restore this version*: nothing
  happened but "Leaving the Time Machine failed: EPERM: operation not permitted, rmdir
  '…\timemachine\copies'". Every file had gone back and been checked; then removing the plugin
  folder's `timemachine/` - journal and copies in one `rmdir` - was refused by Windows, which
  still held the copies a moment (a copy just read; a virus scanner or the index reading what was
  just written). That failed the whole way out, so the rollback never ran and the past stayed
  on screen. Now `PastFiles.finish` waits for any copy still being read (an editor's marks, the
  overview), removes the journal - the one file that says the past may still be in the files -,
  and then the copies as far as the system lets them. Both are tried again for a few seconds while
  Windows answers EPERM, EBUSY, EACCES or ENOTEMPTY (`untilFree`, `pluginFolder.ts`). Copies
  that still will not go are only logged. The next start, or the next Time Machine, clears them
  (`PastFiles.clearLeftovers`), never while a journal waits. Copies are named per opening, so a
  leftover the system still holds is never written over. Only a journal that cannot be removed
  still fails leaving, with journal and copies intact for *Abort* or the next start. Checked in
  `test:timemachine` with a plugin folder refusing as Windows did:
  - refusing twice: tried again, and everything goes;
  - refusing for good: leaving goes all the same and the journal is gone, and the next opening
    clears the leftovers first;
  - leftovers are not cleared while a journal waits;
  - a journal that cannot go: leaving fails, and the next try finishes it;
  - a copy being read is waited for.

  Checked by putting the bug back: against the old `PastFiles.ts` the suite stops at the first
  refusal, as on the user's device. The diagnosis was wrong - a read-only folder, not a moment's
  hold: see 0.9.28.

- **0.9.26** (2026-11-21, branch `feat/merge-align`, the user's design of the day after trying
  0.9.25) - **"Compare versions" shows both versions whole, line beside line**, and the setup
  guide shows the first comparison while it runs. The user's case: a note of two lines on both
  devices; on one, a line put between them, the last one changed and one added below; the line
  both had showed only under *This device*. It was drawn once as a strip across the whole
  window, outside the three columns, and every line after it was one block, the other side's
  "Zeile 2" beside the new line instead of beside its changed self. Now
  (`sync/align.ts`, `alignVersions`): every line is a row across the three columns - a long line
  wraps and its row grows on all sides alike -, what both have stands in all three (in the middle
  already, a long run folded), and where they differ lines that resemble each other are paired
  (letter pairs in common, or a line gone into a longer one), their changed words marked, a
  hatched gap opposite a line only one side has. A stretch only one side has is a passage of its
  own, stretches both sides have run together into one: the user's case is three passages, two of
  them from one side only. As decided, every passage still starts empty. Besides *Take*, a line's
  number brings that line alone into the middle (and takes it out again), in the order clicked
  (`MergeDraft.toggleLine`); a selection begun in one version copies that version's text alone,
  without numbers or the other columns. A line added below a last line that had no break no
  longer makes that last line differ (lines are compared without their break). Since the
  passages are finer than the merge's, the other side then this one everywhere keeps exactly the
  lines the merge kept, but not always in its order (`test:merge`, restated). On a phone each
  passage stands as this device's lines, the other's, then the middle. The setup guide's last
  step said the comparison would start once it was closed; it starts with signing in. That step
  now shows it live - a bar while it compares, "Compared" with the question waiting for the guide
  to close, or why there was nothing to compare (`JoinHost.skipped`). Checked in `test:merge` (the
  user's case laid out row by row, a line added below the last one, unlike lines replaced, lines
  changed one after another, a large passage laid out quickly without pairing, single lines in and
  out, after text written by hand) and `test:sync` (the line both have in all three columns, line
  numbers and gaps, a line taken by its number, copying from one version, Apply); the layout looked
  at in a browser, wide and narrow, from the window rendered with the real stylesheet.

- **0.9.25** (2026-11-21, on `main`, the user's question after trying it) - **`mycel vault remove`
  and `mycel vault restore` take the vault's id alone.** 0.9.24 asked for the account's id too,
  for no good reason: the server never gives a vault id to two accounts (`addVault` refuses one
  another account holds, deleted ones included), so the CLI looks the account up
  (`accountsOfVault`) and names it in what it says. Restoring is then: find the vault marked
  deleted in `mycel user list`, `mycel vault restore <vaultId>`. Should an `accounts.json` put
  together by hand list the id twice, it changes nothing and says so; given an account id the
  way 0.9.24 wanted, it says that the vault's id alone is enough. Checked in `test:rooms`
  (the id finds its account, live or deleted, and an unknown one none) and by hand against a
  scratch data folder (remove, list, restore by the id alone, an unknown id, the old form).

- **0.9.24** (2026-11-21, branch `feat/vault-delete`, the user's decisions of the day) - **a vault
  can be deleted on the server: by its owner in the plugin, and by the admin through the CLI**
  (invariant 35). Until now only a whole account could go (`mycel user remove`). Deleting moves
  the vault out of the account's `vaults` into `deletedVaults` - every check of access on the
  server asks `vaults`, so its socket, files, backup keys, lock and history are closed at once;
  open connections are closed with a code of their own (`CLOSE_VAULT_DELETED`, 4410), which a
  device reads instead of retrying. Its data stays for 7 days (`VAULT_DELETE_GRACE_MS`, the
  user's choice over deleting at once) and can be taken back until then - by the owner, unless
  the admin deleted it, a vault was made anew in its place, or the account's keys were replaced
  since. Then the server's sweep clears it: the shares accepted into it are left (the server
  knows where a share was accepted, `acceptedInto`, so this holds for the CLI too), its own
  shares end as when an account goes - everyone in them keeps a copy with its history (fork
  reason `vault-deleted`) -, its folder goes and its record stays, marked as cleared: an id is
  never taken again, and a name made anew gets the next generation of its id
  (`accountKeys.vaultId(secret, name, generation)`). In the plugin: *Delete on the server…* beside
  the vault id in Settings → Account (only the vault this device syncs, the user's choice), with a
  fresh backup first when a backup server is connected (failing, nothing is deleted), the name
  typed and the password - a token alone deletes nothing. Every device of the account, the
  deleting one too, stops and shows a window over everything: by whom and when (the device
  sealed under the vault-name key), how long it can be taken back, and *Take it back*, *Upload
  this vault anew* (a new vault of the name, compared first as any first connection),
  *Connect to another vault* or *Not now*; a command brings it back, and a start never makes a
  deleted vault anew unasked (`VaultDeletedError`). What a device kept of a vault for the sync -
  never its files - is cleared once it is gone or made anew. The CLI: `mycel user list` shows
  each vault's id, size and last change and every deleted one; `mycel vault remove` and
  `mycel vault restore`. Checked in `test:rooms` (the password, the lock at once and its close
  code, the account's other vault going on, the record, the id never taken again, a sweep before
  its time, taking it back, the admin's deletion and its sweep, one made anew in its place, the
  week over: the participant's copy, the shares accepted into it left, only its folder gone, not
  cleared twice) and `test:account` with real devices (the password, the other device closed and
  not retrying, a start finding it deleted with who and from where, taking it back and syncing
  again, made anew under another id that every device finds by name). On a device only: the two
  windows, and Obsidian's IndexedDB listing its databases for the clearing.

- **0.9.23** (2026-11-18, branch `feat/merge-window`, the user's design of the day) - **"Compare
  versions" puts the note together as git's merge tools do.** This device's version on the left,
  the other on the right, the result in the middle, one row per passage that differs. What both
  versions have stands in the middle already; each differing passage starts empty and is brought
  in one at a time - *Take* on either side, both in the order taken, *Give back* to take one out
  again, or written by hand (the middle is editable per passage; what is taken after that comes
  after the text). A side with nothing there can be taken too (*Take: nothing*), which decides the
  passage as empty. Above: how many passages are still open, *Next open passage*, all from this
  device, all from the other, empty again. *Apply* with a passage still empty asks first and then
  leaves it out (the user's choice); *Done* leaves the note as the merge made it. On a narrow screen
  the two versions and the result stand one below the other. The model is `MergeDraft`
  (`sync/Reviews.ts`), checked in `test:merge` (order, giving back, text by hand, an empty side,
  every side at once, both everywhere being the merge's own result, a last line without a
  break); the window itself in `test:sync`, in jsdom (opening, *Take*, writing by hand, *Apply*
  asking about an empty passage, *Stop*, *Apply anyway*, *Done*) - the test stub of `obsidian`
  has a `Modal`, a `Setting` and Obsidian's element helpers for that now. A canvas in it waits for
  the canvas merge, after 1.0.0.

- **0.9.22** (2026-11-17, branch `feat/join-overview`, the user's wishes of the day) - **the
  joining window says before the choice what "Merge both" does, and every note merged is marked
  in the file explorer until looked at.** The comparison now merges each differing note the way
  the sync will - without a base (`baselessMerge`, the same rule as `reconcile`) - and tells
  them apart (`JoinPlan.merges`): the server's version holds every line of this one, this one
  holds every line of the server's (the note becomes the longer version - most likely right,
  though a passage deleted on one side comes back), or each has text of its own (both kept,
  passage by passage - worth a look). The window sums it up above the choices - nothing to decide
  for what is alike or on one side only, the longer versions, the notes worth a look, the files
  kept twice (a canvas is not merged), the notes not compared - and lists each group; the result
  says how many notes are being merged. Each note with a review (every merge without a base, and
  every conflict) carries a mark in the explorer, and its folders a dot, as the shared folders'
  marks do (a stylesheet by path, `ReviewMarks`), following renames; "Compare versions" has
  *Done* (was *Keep it as it is*), which takes the note off the list - mark and menu item go
  with it. The list holds 2,000 reviews instead of 100: joining an older copy merges every
  differing note at once. `test:join` checks what the window is told against what the merge
  then does, the marks' stylesheet (quotes in a path, every folder above) and *Done*; `test:merge`
  that the prediction is `reconcile`'s outcome. Also fixed in the test: the first device's
  uploads were not awaited, and the empty device after it now and then found the server's index
  still empty (`compared with the server: empty`) - the server truly had nothing yet, no fault of
  the plugin. The canvas merge goes after 1.0.0 (the user; PROGRESS, Roadmap).

- **0.9.21** (2026-11-17, on `main`, found by the user on a device) - **the Time Machine's *Abort*
  could hang for good: the bar greyed out, the sync off, and the vault locked on every device**, the
  lock renewed for as long as Obsidian ran. *Abort* first waited for the moment on screen to be
  filled in - its notes' histories and files read from the server -, with no limit, and a read that
  never answered held it there; anything thrown on the way out left the bar's busy state set, its
  buttons disabled, and no word. Now putting the files back waits for nothing that reads: the files
  refuse to be written once they go back (`PastFilesClosed`) and wait only for a write under way,
  and a read answering later writes nothing (`TimeMachineSession.restore`, `PastFiles.restore`).
  Leaving that fails says so and leaves *Abort* to press again (`failedToLeave`); a failed start
  of the sync afterwards lets go of the lock. Putting many files back shows how far it got, in the
  bar and at a start that finds a journal - a long put-back looked like a hang. Checked by putting
  the old `restore` back: `test:timemachine`'s new case (every read from the server held, *Abort*
  pressed while the moment is being filled) waited past its five seconds, and the files took the
  past after *Abort* began; with the fix both pass. Which read hung on the user's device is not
  known yet - their log of that day says.

- **0.9.20** (2026-11-13, branch `fix/plugin-folders`, found by the user on the first device of the
  fresh start) - **the copy before connecting failed on every device, and so did the copy before a
  rollback and the Time Machine's keeping aside of what was written over its past.** Each made its
  folders in the plugin's folder by walking the path from the top of the vault and asking about
  every folder on the way - `.obsidian` first, which the gate (invariant 31, 0.9.8) refuses: *"Mycel
  does not touch ".obsidian": looking for: outside the vault and the plugin folder"*. The joining
  window said nothing was changed, and nothing synced. The gate was right; the three walks now start
  at the plugin's folder and never ask about anything above it (`makePluginFolder`,
  `pluginFolder.ts`). The tests had missed it because their plugin folder was `plugin` - an ordinary
  folder of the vault, which the gate lets through - and the adapter handed to the sync was not the
  gated one: the harness now uses `.obsidian/plugins/mycel` behind the gate everywhere, as `main.ts`
  has it (`PLUGIN_DIR`, `Device.pluginAdapter`). Checked by putting the old walks back: `test:join`
  failed with exactly the user's message, `test:rollback` at the copy, `test:timemachine` putting a
  file back that was written over the past (since 0.9.8 such a file could not be put back on a
  device, and the sync stayed off). The setup wizard's first page also says now what merges and what
  does not: notes always, offline on two devices too, colliding passages kept both; every other file
  - a canvas, an image, a PDF - not at all, kept twice when changed on two devices at once (the
  user's wording, 2026-11-13).

- **0.9.19** (2026-11-13, branch `feat/join-check`, the user's design of 2026-11-13) - **a device
  meeting a vault on the server for the first time compares before it touches anything, and asks**
  (invariant 34). Until now such a device - a new one, another server, another vault name -
  merged at once: what only it had went up, what only the server had came down, a note that
  differed kept the lines of both (lines deleted on one side came back) and a file that differed
  was kept twice. Safe, and for an older copy of the vault a mess. Now `Joining`
  (`sync/Joining.ts`) runs once the index arrived and before the store starts (`SyncSession.start`
  in place of `store.start`): every note and file both sides have is read on both and compared -
  notes by text, files by size and hash -, and a window over everything (`history/JoinModal.ts`)
  says what it found: the server empty (*Upload*), this vault empty (*Download*), everything here
  alike on the server (*Connect*), another state of the same vault or hardly anything in common
  (fewer than a tenth of the smaller side's names) - then *Merge both* or *Take the server's
  version*. The table counts the same, different, only here, only on the server, for notes and
  files; the lists name each. *Not now* touches nothing; the status bar, a notice and the command
  *Compare this vault with the server…* bring the window back.
  - **A copy of the whole vault first,** whatever is chosen: every file, excluded ones too, into
    `backups/<day>/<time> before connecting/` in the plugin's folder, each checked by its size;
    it goes with that day's merge backups, after *Keep backups for* (14 days unless set). A copy
    that fails changes nothing, and the window says so.
  - **Taking the server's version** writes the server's text or content over what both have,
    taken as agreed (`DocStore.takeServerText`, `AttachmentStore.takeServerVersion`), and moves what
    only this vault has to the trash. Nothing that the server has is trashed: its delete event,
    replayed once the store started, deleted the note for everyone - checked by putting that back
    (trashing what differs, and letting its events through): the first device lost two files.
    The trash events of what only this vault had are dropped as well (`SyncSession.leaving`).
  - **Nothing written before the start** (`DocStore.writeToFile`): opening a note to compare made
    its frames schedule a write, which merged the file without a base and sent the merge up - the
    comparison changing what it compared. Checked by putting it back: after *Not now*, the older
    lines reached the other device.
  - **Asked once.** The choice is kept per vault in the plugin's `joined.json` before it is
    carried out and marked done after; a device that stopped in between carries it on unasked. A
    device that synced before 0.9.19 has no record but agreed on notes, and is not asked either -
    checked by putting that back.
  - **Fixed:** two merge backups of one note in the same second - an adopt, then a merge - wrote
    the same file, the second over the first. A second one gets ` (2)` and so on. Checked in
    `test:join` by putting it back.
  - The setup guide's last page says the comparison comes once it is closed; the window waits for
    it. New suite `test:join` (in CI): every kind of comparison, the copy byte for byte, *Not now*,
    the server's version with nothing reaching the other device, merging, a choice carried on.
  - A first sync now copies the vault before it starts, and a device with notes the server has
    reads each on both sides once more: `npm run bench`'s first sync includes that and was not
    measured again.

- **0.9.18** (2026-11-12, branch `refactor/vault-locks`, the code review's last proposal) - **the
  server's vault lock in a module of its own.** `RoomHub` kept every vault's lock - the map,
  `locks.json`, the lease, the sweep, which connections write under it - among its rooms, shares
  and folders; `VaultLocks` (`server/src/vaultLocks.ts`) holds it now, and the hub asks it.
  `rooms.ts` is 143 lines shorter; nothing it does changed. Checked: `test:rooms`,
  `test:timemachine`, `test:rollback`, `test:replace`, `test:recovery`, and every other suite.
  - **`Folders.ts` stays whole**, though the review proposed splitting it: its parts - sharing a
    folder, someone else's folders, moving in and out - each call a dozen of its private helpers
    (`ready`, `join`, `rotate`, `startingPoints`, `retrying`, `ownNotesIn`, ...). Split, those would
    all become public: the code would move and the interface inside widen, not narrow.

- **0.9.17** (2026-11-11, branch `refactor/frame-rule`, the code review's next proposals) - **one
  rule where there were two copies, and two bugs the review found.**
  - **One rule for a frame's signature** (`frameVerdict`, `shared/crypto`): the devices'
    `KeyRing.checkFrame` and the backup server's `signedByWriter` were the same rule in two
    copies. Checked by loosening it (a frame without a certificate taken): `test:vault` failed for
    the devices, `test:security` for the backup server.
  - **One decision for a shared file's version** (`versionStep`, `share/sharedVersion.ts`):
    `SharedFiles` and `FolderFiles` each decided in their own words whether the listed version is
    taken, sent out or kept beside this vault's (invariant 24). `test:merge` checks every case; a
    careless variant (unchanged here, so take whatever the list says) fails there.
  - **One way of following renames in rounds** (`renameInRounds`, `sync/renames.ts`): notes and
    files did it line for line alike (invariant 27); the four copies of the helpers naming a place
    beside a taken one are two. `test:merge` swaps two, turns three round and crowds the free name;
    without the detour it fails.
  - **Fixed (server):** two processes finding the same stale lock file - the server and the admin
    CLI on `accounts.lock`, two servers on `server.lock` - each removed it, the later one the fresh
    lock the first had just made, and both held it. A stale lock is now removed under a short
    takeover lock and checked again there; on Windows, making a lock file another process is
    deleting that moment (`EPERM`) is waited out. `test:rooms` sets six takers on a stale lock, five
    times: the old code failed there (with `EPERM` on Windows), now one takes it over each time.
  - **Fixed (backup server):** a backup's `settings.json` - the settings without the contacts -
    carried the account's records too: every role in a share with a contact's account id, the epoch
    floors, the links asked about, the rollbacks. Left out now; `test:backup` found two epochs and a
    role with the old pattern.
  - Checked: every suite.

- **0.9.16** (2026-11-11, branch `refactor/sync-session`, the code review's first proposal) - **the
  tests run the plugin's own wiring.** `main.ts` built the sync - twenty parts and every line
  between them - in `openSync` and took it down in `stopSync`; the test harness had a copy of
  both, kept by hand, and the two had drifted: the index applied by a debounce of its own, a lock
  notice taken for any of the account's vaults, a folder's pass started at once on a file change,
  the settings' changes reaching neither store. Now one
  `SyncSession` (`src/SyncSession.ts`) builds every part in the order they need each other, wires
  them, dispatches the server's notices about shares and folders and the vault's events, renews
  the shares of a contact confirmed again, compacts, and takes it all down in reverse; the plugin
  and the harness give it only a `SyncHost` - storage, timings, the windows and notices, or a
  test's answers. `main.ts` is 260 lines shorter; nothing it does changed but what follows.
  - A lock notice of another vault of the account is left out by the session, for the plugin as
    before and now for the tests too.
  - A stop and a start in quick succession: the stopping session took down its own socket and
    store, never the next one's - before, `stopSync` destroyed `this.socket` after a wait, which a
    start meanwhile could have replaced. A stopped session is never built on again.
  - **Fixed:** while the sync was stopped (the Time Machine, sync turned off on the device) the
    Contacts tab kept the contacts of the stopped sync, whose settings document was closed: a
    friend code redeemed there was written nowhere. The tab now says contacts are shown while the
    vault syncs.
  - Checked: every suite, with the harness on the session - `test:load`, `merge`, `sync`,
    `recovery`, `account`, `rollback`, `timemachine`, `replace`, `security`, `socket`, `vault`,
    `folders`, `backup`; `npm run bench` through the harness. `test:backup` failed once in four runs
    (the third run fetched more rooms than the two notes changed, and restic's diff named more -
    the account's settings changed between the runs, by every sign) and passed the other three;
    kept under Known issues.

- **0.9.15** (2026-11-11, branch `perf/quiet-start`, the benchmark's second finding) - **a start
  opens only what changed.** Every start opened every note - its database, its document, a
  subscribe that downloaded its last frame again -, 5,000 databases on a phone each time the
  system had closed Obsidian. Now a note is only watched from where this device left it when it
  is certain nothing waits there: its file as when file and note last agreed (`restsAtStart`), the
  log's place then recorded with the agreement (`FileState.seq` and `hash`; only when caught up
  with nothing unsent), and the note in no list of unsent notes (`StateStore.markUnsent`, written
  before the outbox's first piece reaches the disk, and waited for - so a crash between typing and
  Obsidian saving the file still sends the change). Anything else is opened as before; so is a note
  an editor shows, and one whose file changed.
  - **Server: a watch tells a log anywhere else** - further on as before, now also behind (a log
    restored from a copy) and at the same seq with another frame there, by the fingerprint of its
    last frame the device sends with the watch (after the entries, so neither side before 0.9.15
    minds it); a note the server does not have at all is told as at #0. Invariant 19 holds for
    notes left unopened: a restored server is found at the start as before. The device takes every
    `changed` for a note it watches - it took only "further on".
  - Measured (`npm run bench`, 1,000 notes, the second device's restart): 0 notes opened instead of
    1,000, 2 subscribes instead of 1,002, 1 KB downloaded instead of 5.3 MB, nothing written to the
    plugin folder instead of 5.1 MB, 0-0.1 s of the device's CPU instead of 0.3-0.5 s.
  - Checked: `test:vault` - a restart opens only the note changed meanwhile, the rest hears of a
    later change all the same, and a note stopped with a change unsent and its file unchanged is
    opened and sent (with the list taken out, exactly that check failed); `test:rooms` - a log
    behind, a lost note, another frame at the same seq.

- **0.9.14** (2026-11-10, branch `perf/outbox`, the benchmark's first finding) - **typing offline
  as quick as online.** Every keystroke merged the whole outbox again (`Y.mergeUpdates`) and wrote
  it whole, base64 in the cursor's JSON: the cost of a keystroke grew with every one not sent - 15 ms
  after 20,000. Now each change enters the outbox as a piece of its own, stored at once and alone
  under `outbox:<n>` (invariant 15 as before); the pieces are merged when they are sent, or once
  there are 256 of them, and the payload in flight has a key of its own (`sending`), written only
  when it changes. A crash between any two writes leaves a piece twice at worst, which Yjs takes
  once; a start reads every piece from the first the cursor names, one written just before a crash
  too. A cursor of before is read and written anew. Measured (`npm run bench -- --scenarios
  offline`): 20,000 keystrokes offline take 1.5 s instead of 161-176 s, 0.03-0.08 ms a keystroke
  from the first to the last (14-15 ms at the end before), 17.8 MB written instead of several GB.
  Building a push from the document instead - the benchmark's idea - would have sent the note's whole
  delete set with every one. `test:socket`: 600 keystrokes offline are a few pieces on the disk, and
  after a crash the outbox holds every one of them. The benchmark counts what the cursor writes, not
  what it holds.

- **0.9.13** (2026-11-10, branch `feat/backup-retention-hold`, the user's question of 2026-11-09:
  can the sync server have backups deleted?) - **every backup kept after a suspicious run, until
  confirmed.** The sync server cannot change a backup task - it is signed - nor send the backup
  server a command; but it decides what the backup server reads, and a server taken over could
  hand out older states, run after run, until restic's retention had let go of every good backup.
  The guard held only the decrypted copy. Now a run that sees as much vanish as the guard holds the
  copy for - with a decrypted copy or without one -, or another history of some notes than the one
  it followed, is backed up but forgets nothing, and neither do the runs after it until the person
  confirms (`retentionHold`, `retentionHeld` in the job's state; `retention` in the run's status).
  The device asks in the copy's window - *Every backup is kept* when the copy does not wait - and one
  confirmation lets both go on. A guard set to never ends a hold for what vanished, not one for
  another history. A run with nothing changed still starts no restic meanwhile: it forgets nothing
  either way. `test:backup`: a repository that keeps one backup keeps two, three, then one again
  once confirmed; the restored sync server's run holds and the next one too. With the hold taken
  out, exactly the three checks of the repository's backups failed.

- **0.9.12** (2026-11-10, straight on `main`) - **a shared folder moved, taken for every note
  moving out** (`test:folders`, seen in the CI of 0.9.11's merge). The owner's device ended every
  share of a folder that had only moved. Two causes, each made certain in a test and checked by
  putting the bug back (exactly its own checks failed):
  - **A note that lies elsewhere than the folder has it** - `Clash 2.md`, its name taken when two
    notes were moved in under one name at once - moves along with its folder all the same. The
    owner's pass asked whether each note lay at its place in the folder, took that one for a note
    gone elsewhere, and so the move for every note leaving one by one. It now goes by where the
    note lay in the folder here (`findMovedFolders`), and says in the log why a move was not taken
    for the folder's.
  - **A note moved into a folder on another device of the account was copied in twice**: the
    writer's other device saw it lie in the folder without being in it, asked as well and, with a
    yes, copied it in a second time - the owner got two notes of that name, the second one lying
    elsewhere than the folder had it (the first cause). As a delete is, such a note is now left to
    the device it was moved on for `decideMs`, and asked about here only after (`checkStrays`), as
    after a crash.

- **0.9.11** (2026-11-09, branch `feat/link-owners`, the user's decisions of the same day) -
  **whose a link in a shared note is.** `[[Recipe]]` is text, and every vault resolved it by
  name in itself: a link one person typed opened - or, with "also share the notes it links
  to", shared - a note of that name of someone else's. And P4's fix had a hole (P11 in
  `docs/AUDIT.md`): it asked whether every letter of a link was this account's, passing over
  deleted ones, so a writer could cut the victim's own words down to `![[passport.pdf]]` and
  the victim's device shared that file.
  - **A link is someone's by a signed claim** (`LinkClaim`, `share/LinkClaims.ts`,
    `share/links.ts`): in the note's document, under the Yjs id of the link's first character,
    written by the device whose own edit - typed into the editor or the file - made or changed
    the link, a moment after the typing stopped, signed by its account over the note, that
    character, the link's path and what it means in that vault (a note by its id, a file, or
    nothing). A change of someone else's touching the link afterwards leaves it unclaimed; a
    restore or a fork claims nothing. Checked with the account's own key or a contact's pinned
    one; anyone else's claim is nobody's.
  - **Someone else's link opens what it means here**: their note, where this vault has it
    (shared with this account, anywhere in the vault), the file the note brought - or nothing,
    with a notice, never a note of this vault of that name or a new, empty one. Marked in the
    editor (dashed; struck through and faded when it leads nowhere) and in the reading view
    (`share/LinkGuard.ts`; opening goes through Obsidian's `openLinkText`, wrapped while the
    plugin runs). A link nobody claimed - typed before 0.9.11 - behaves as before.
  - **A link typed to a note of one's own** that people in the note lack is asked about once
    per note and linked note, on the device it was typed on, a few seconds after the typing
    stopped: a notice with *Share*, kept in the notification center - it shares the note with
    each of them who is a contact, with their access in the note (the owner to edit), without
    its history, landing at the link's path. Asked is asked on every device of the account
    (`linkAsked:` in the settings). Sharing a note claims the links it holds that nobody
    claimed: what a note holds when it is shared is its owner's.
  - **Files**: one goes into a shared note's list only for a link of this account's claim
    (or the note shared from here with its files). Nobody is asked about anyone else's link any
    more - 0.9.9's question after ten seconds is gone; its button in old notices still works.
  - **"Also share the notes it links to"**, and the notes a note moved into a folder links to,
    follow only links that are not all someone else's.
  - **Server (S11, found by the code review below)**: within a shared folder's rotation, its
    end and a note leaving it, a note moved to the epoch after the server's own, while its owner
    had sealed the members' keys for a later one (0.9.9's jump). It moves to that one now.
    Checked by putting the `+1` back: the new check in `test:rooms` failed.
  - Checked by loosening the rule to claim whatever any change touched: P11's check and 15 more
    failed. Tests: `test:security` (the assembled link, a forged claim, both of the user's
    cases - a link to a note only the other side has -, a question answered yes and one left,
    the owner's file going along), `test:merge` (finding links and their ids), `test:rooms`.
  - Removed: `DocHandle.writtenByThisAccount` and the `authored` callback of the socket, which
    only P4's rule used.
  - **A change could be lost before it was sent** (found by the benchmark below, `perf/benchmark`):
    while one push awaited its keys and signature, a second one could start beside it
    (`VaultSocket.sendNext`); acknowledged in the wrong order, the stale one sent a change the
    server had already taken, took the slot of the change after it, and its acknowledgement cleared
    that change - never sent, with no error anywhere. Under load an upload lost 110 changes of the
    vault index, and the second device stopped at 2,954 of 5,000 notes. Now one push is made at a
    time (`preparing`), and an acknowledgement clears only the payload it acknowledges.
    `test:recovery`: pushes slowed while edits keep coming, every edit arrives and never two are
    made at once; with the guard taken out, exactly that check failed.
  - **A share coming in before its sharer's contact record** (seen once in CI, `test:rollback`):
    the account's second device heard of the share before the settings brought the contact the
    first device had just made. It took the share in under a plain name - the title's signature
    could not be checked - and that name won on both devices, and it gave up on the note's keys
    after three tries: the note stayed empty until a restart. A share or folder from someone whose
    keys a device does not know yet now waits, and the contact's record arriving takes in what
    waits and catches up the rooms that met keys it could not open (`Contacts.onKnown`).
    `test:rollback` makes that order certain; without the waiting nine checks failed (the six CI
    saw among them), without the catching up four.
  - **A code review** by a separate agent (read-only, 2026-11-09) measured 1.0 % duplicated
    lines and ranked what to split and merge; besides S11 it found a stale-lock race in
    `server/src/durable.ts` (two processes taking a stale lock at once). Its proposals are the
    next round (`docs/PROGRESS.md`).
  - **A benchmark** by another (`npm run bench`, `docs/PERFORMANCE.md`, merged with this): 5,000
    notes and 2,000 files, first upload, a new device, a restart, typing on- and offline, a week's
    catch-up, idle. Besides the lost change above: typing offline grows to 15 ms a keystroke
    after 20,000 unsent ones (the outbox rewritten whole each time), a restart opens every note,
    and each subscribe downloads a note's last frame again. Ranked in `docs/PERFORMANCE.md`.

- **0.9.10** (2026-11-08, branch `fix/ci-races`, found and fixed by a separate agent) - **the
  races that showed only in CI.** Each
  was made certain in a test first - one device's folder frames, uploads, blob touches or backup
  writes held back with the harness's new `slowed` -, seen failing, fixed, and checked by putting
  the bug back: with each fix taken out alone, exactly its own checks failed and nothing else.
  - **A writer's offline version of a shared folder's file ended up only in its version
    history.** The folder's pass found the file unchanged here and went to take the owner's
    version (`AttachmentStore.adopt`), but waited for the file's lock while the scan took in the
    version written while away; then it set the owner's version over it and recorded the
    writer's as replaced knowingly (`setContent`), so the file was overwritten with no copy kept.
    `adopt` now goes ahead only while the index still names the version the source replaced,
    and the folder's pass - and a shared note's, `SharedFiles` - agrees only then; the next pass
    keeps both. `test:folders`: both of the writer's devices away, its uploads slow as it comes
    back.
  - **A rename inside a shared folder went back and forth** on the writer's devices, a note's as
    well as a file's. The vault index - a file's base, a note's `folderPath` - and the folder's
    document are two rooms, applied apart, and the writer's other device could have the vault's
    record of the rename before the folder's frame: it took the older document for a rename back,
    and the writer's own device followed. What a vault records from a folder now names the Yjs
    item it was taken from (`FolderWrite`: `SharedBase.write`, `IndexEntry.folderWrite`), and a
    folder document that does not hold it yet decides nothing (`FolderIndex.holds`).
    `test:folders`: the writer's other device's folder frames held back during the rename.
  - **A file brought back from the trash in a shared folder was deleted again for everyone.**
    The owner's other device, still carrying out the delete, trashed its file after the owner's
    restore had arrived, and took its own trash event for a delete made there. A device carrying
    out another's delete now checks it still stands right before trashing, and never takes its
    own trashing for a delete made here (`AttachmentStore.trashing`). The same for notes, found
    with it (`DocStore.applyRemoteDelete`): a note restored from the trash the moment another
    device trashed it went back to the trash on every device. `test:folders` and `test:vault`.
  - The harness runs the folders' pass on every change of the vault index, as main.ts does.
  - Not reproduced: `test:recovery`'s fork on return (P2 started from an index without P1's fork,
    the order the failing log shows, passes) and `test:backup`'s starting point (`docs/PROGRESS.md`).
  - Tests: `test:folders` 133 (9 new), `test:vault` 267 (4 new), `test:recovery` (1 new).

- **0.9.9** (2026-11-07) - **the audit's residual risks closed** (R1 to R9 in `docs/AUDIT.md`,
  asked for by the user) **and a setup wizard.** No device writes under an epoch below the
  highest one its account knew a room in - a server moving a note back to a key someone
  revoked still holds had new text written under it - and the owner's device moves the room
  past it (invariant 33). `MYCEL_QUOTA_MB` covers an account's rooms and their logs, not only
  its files (`full`). The access token travels as a WebSocket subprotocol instead of in the URL a
  proxy logs. Presence and a share's title are signed; a caret is drawn only for someone this
  device can tell, under the name it knows them by. The backup server checks every frame's
  signature, and refuses a cloud location in its own network (`MYCEL_BACKUP_ALLOW_HOSTS`).
  Someone else's change counts as made no earlier than an hour before the server took it. A
  contact goes only on their own signature. A link typed on another of the account's devices
  counts as typed here (P4). Small: the settings sent an invite code to a server that wanted
  none, and "an Mycel server". **Server, backup server and devices together**: a 0.9.9 device
  needs a 0.9.9 server for its token; an older device still signs in to a 0.9.9 server, but
  its carets and contact removals are not taken. Checked by putting the bugs back for R1 (the
  victim's device wrote under the revoked epoch), R4 (a caret in another account's id was
  drawn) and R6 (a forged frame went into the backup); the rest by checks of their own in
  `test:security` and `test:merge`.

- **The setup wizard** (`account/SetupWizard.ts`; asked for by the user): a window that says
  in a few sentences what Mycel is and connects a device step by step. The server's address,
  checked against the server as the settings check it (`describeProbe`, now shared with the
  settings tab; an `https://` address copied from a browser is taken as `wss://`); the vault's
  name - before the account, since signing in starts the sync under that name, and every other
  device gives the same one; creating an account (the password's strength said while typing,
  the generator, an invite code when the server asks for one) or signing in (the 2FA code
  asked for over it, as from the settings); a new account's recovery code as a step of its own
  (`showRecoveryCode`, the block its own window shows too), with why to keep it apart from the
  password, and *Next* only once "I have written it down" is on; then what next - the cloud,
  other devices, contacts and sharing, backups, two-factor sign-in. It calls what the settings
  tab calls (`signIn`, `createAccount`, which now tell their caller once the account is open,
  before the sync's first start), so the device ends up as the tab would leave it. It opens by
  itself once, on a device never connected - nobody signed in and the address still the default
  (`setupShown` in `data.json`); a device signed out later keeps its address and is not asked.
  Otherwise: the command *Set up this device…*, and a button on the Account tab while signed
  out. Checked headlessly: the bundle loads, the command is registered, and the decision to
  open it by itself (`test:load`); the window itself only on a device. Built by a separate
  agent on `feat/setup-wizard` and merged into 0.9.9.

- **0.9.8** (2026-11-07) - **the security audit** (`docs/PHASE8.md`, A; every finding with its
  fix and its check in **`docs/AUDIT.md`**, the attacks kept as `npm run test:security`).
  Server: one malformed or oversized WebSocket message - to `/relay?role=backup`, no token
  needed - ended the whole process (every socket has an `error` listener now); without
  `MYCEL_JWT_SECRET` tokens were signed with a secret from the sources (now a random one kept
  in the data folder; a configured one needs 32 characters, or the server does not start);
  behind a proxy ten wrong passwords from anyone blocked everybody's sign-in
  (`MYCEL_TRUST_PROXY`); bodies of 64 MiB were parsed before any token was looked at; friend
  codes' answers without size or number could make contacts.json unreadable for everyone;
  titles, keys and attachment lists of any size went into a room's metadata; frames of
  100 MiB were taken; another account's vault id could be registered. Plugin: paths in a
  shared folder's document wrote outside the folder - `../../.obsidian/plugins/mycel/main.js`,
  code that runs at the next start - and every file operation now passes a gate that allows
  the vault's own files and the plugin's folder only (`guard.ts`, invariant 31); a folder's
  document naming another note of the victim took it over and deleted it; a link typed into a
  shared note had the other devices publish their own files of that name (now only links
  typed here, a note shared from here with its files, or the user's yes); a friend code did
  not bind its creator's account; keys were sealed to whoever the server listed, taken from
  any contact, and written under any folder tie the server named (invariant 32); a caret's
  colour went into a style attribute as it came. Backup server: a task's environment reached
  restic whole (`LD_PRELOAD`, `RCLONE_CONFIG` - code on the backup server), and an `sftp:` or
  `rclone:` location starting with `-` was an option to ssh or rclone. **Friend codes made
  before 0.9.8 no longer redeem; every device and the server need 0.9.8 together.** Checked
  by putting the bugs back (S1 to S9, P1, P3, P4 in `docs/AUDIT.md`): the old server failed 17
  checks and exited on the relay message, the old plugin wrote the plugin's `main.js` through
  the folder and deleted the victim's note; every other suite passes with the fixes and with
  the gate in front of the test devices.

- **0.9.7** (2026-11-06) - **the name: Mycel** (`docs/PHASE8.md`, N; the user, 2026-11-05).
  Since the user starts once afresh, everything is renamed, the internal names included -
  nothing has to stay readable: the plugin (id `mycel`, name *Mycel*, its folder
  `.obsidian/plugins/mycel/`), the packages (`@mycel/shared`, `@mycel/server`, `@mycel/plugin`,
  `@mycel/backup`), the environment variables (`OBSIDIAN_CONNECT_*` → `MYCEL_*`), the images
  (`ghcr.io/<owner>/mycel-server`, `mycel-backup`), the command lines (`mycel`, `mycel-backup`),
  every key derivation's label (`mycel salt`, `mycel login`, …), the `localStorage` keys and
  IndexedDB names, the tokens' issuer, the server's `/health` answer, restic's host and tag,
  the log prefix `[mycel]`, the CSS classes (`mycel-…`), the notification center's title. The
  historical design documents keep the names they were written with only where they discuss
  the choice of a name; this changelog keeps them for everything before 0.9.7. The repository
  on GitHub keeps its name until the user renames it. Checked by every suite, run under the
  new names. Also: **a starting point no longer has to reach past a frame that never landed**
  - a folder shared without history right after a note in it was made failed now and then in
  CI with "the starting point does not fit the log (epoch from #2, head #1)", since 0.9.2: the
  server had counted a frame still being written when the note's epoch moved, and that frame
  is not in the log. A starting point now has to hold every frame of an earlier epoch and every
  counted one that landed (`docs/PROGRESS.md`, known issues, for what is still unexplained).

- **0.9.6** (2026-11-05) - ***Replace all keys*** (`docs/PHASE8.md`, S2, as the user decided
  on 2026-11-05). A new password signs every other device out, but whoever had the keys
  before could still read what they got of the notes. A button in the account's settings now
  replaces **every key**: the password, the account secret, the identity (sealing and signing
  key), every vault's key, the recovery code - on the server in one step (`POST
  /auth/replace`), every other device signed out and every backup key ended. Then **every
  room the account owns is written anew in place** (`GET /log/:room/whole`, `POST
  /log/:room/rewrite`, under a vault lock of kind `replace`): every frame at its seq and in
  its epoch, every snapshot, every key a member holds sealed anew - the account's own frames
  signed with the new key, a writer's keeping their signature under a new certificate,
  anything no signature holds for an empty change; a room others write in moves on to a new
  epoch with it, so nothing under a key from before is taken any more. **Every file is
  uploaded anew** under the new key and the content before purged (without the 10 minutes'
  grace, for the replacement under way only). The account secret before stays, wrapped under
  a key from the new one, until the vaults are written anew (`KeyReplacement` in the bundle):
  whichever device of the account gets there next carries it on, a room already written anew
  is marked (`rewrittenBy`), a room a crash left half written is read with both kinds of keys.
  A vault keeps its id: devices find it by its sealed name now. **A device knows the frame its
  cursor ends at by its bytes, and - when they differ - by what it says** (author, time,
  change; only a key holder can make them): written anew, the log is still the one it knew,
  and such a frame it cannot open yet confirms nothing and refutes nothing (`unreadable`:
  nothing sent, caught up again once a key comes) instead of holding the note for the user. The
  first build of this compared what the frames say only, which needs their key - a frame whose
  key was missing for a moment would have left a room unconfirmed and unsent; comparing the
  bytes first, as before, is what every case outside a replacement does again. The CI failures
  seen meanwhile (`test:backup` "the starting point does not fit the log", `test:folders` "no
  file at Shared/X/Sub/byPia.png") turned out to be older races, seen in CI before 0.9.6 too
  (`docs/PROGRESS.md`, known issues). **Contacts:** the server tells them
  (`contact-replaced`); their devices then seal nothing to the account and take nothing in its
  name until a **new friend code** confirmed the new keys - redeemed either way, it replaces
  the pinned ones, and their device seals what it shares with the account anew and moves it to
  a new epoch (`Sharing.renewFor`, `Folders.renewFor`; kept in the settings until done, by
  whichever device). Keys sealed to a key the account no longer has, or ones whose owner
  sealed them anew, are asked for again instead of failing the room. **Backup servers** are
  taken off before (their pairing lay in settings the keys before opened); their task is kept
  and carried on by the next one invited. Checked in `test:replace` (new): two devices and a
  contact, a shared note both ways, a shared folder, a file - nothing of a note opens with the
  keys before afterwards, everything with the new; history, the old password and recovery code,
  the second device signing in, nobody asked whether the server lost data, the contact paused
  and then confirming, both ways, the folder; and a replacement that broke off right after the
  server's step, carried on by the other device. `test:rooms` checks the routes.

- **0.9.5** (2026-11-05) - **a clean slate** (protocol 9). Nothing runs in production yet, and
  the user will start once afresh (the user, 2026-11-05): every path that only served data
  or devices from before is gone, and a server, device or backup server of 0.9.5 reads
  nothing an earlier version wrote. **Contacts pin both keys from the start**: a friend code
  carries the fingerprint of the creator's *identity* - sealing and signing key together
  (`identityFingerprint`) - and the two introductions carry both keys, MAC'd with the code;
  attestations, their routes and `contact-key` are gone. Redeeming a code from someone who is
  a contact already replaces the keys pinned for them (how 0.9.6 confirms a contact who
  replaced their keys). Every account has its signing key from registration (the server
  refuses one without). **No unsigned frame is read anywhere**: the legacy mark and
  `packFrame` are gone; a frame that does not unpack is dropped like a forged one, never
  stopping the room; the histories - Time Machine, rollback, a note's versions - take only
  what the live room would take, as the fork and compaction already did; a compaction never
  folds a snapshot that is not the owner's into its own. **Roles come from the owner's record
  alone**, never the server's word (nobody unrecorded writes), and **every change of role moves
  the note or folder to a new epoch** (`POST /shares/rotate` for a note): made a writer, the
  certificate is in the new epoch's key before the server lets them write - resealing the
  current one left a device that had asked for it once without it until a restart. Sharing
  again with history, from writer to reader, rotates too. Removed besides: the fallbacks for
  servers without attachments, recovery codes, 2FA, blob touching or listing, the Time
  Machine's frame times or the rollback's changed notes; a vault lock without a scope; tokens
  without a session generation; the backup schedule's single `weekday`, its counts without
  files and its status without a version; keys sealed without a signature on the backup
  server. Checked in `test:merge` (identity fingerprints, a code whose signing key the server
  swapped, frames cut short), `test:rooms` (no account without a signing key, the rotation
  route, a token without a generation refused) and every other suite.

- **0.9.4** (2026-11-04) - **signed frames** (`docs/PHASE8.md`, S-b; protocol 8). A frame named no
  author: everyone holding a note's key could write what every other holder took - a reader
  through a server that let them, a writer as someone else. Now every frame and snapshot of a
  note or folder is **signed by its author inside the encryption** (the server sees no author
  and cannot take the signature off). Whoever is not the room's owner adds the owner's
  **writer's certificate** - the owner's signature over the room or folder, the epoch, the
  writer and the writer's signing key - which comes with the key sealed to them; a reader gets
  none. A device takes a frame only when its author is the owner, or carries such a
  certificate, and the signature holds; snapshots and starting points only from the owner. A
  frame that fails is dropped (logged as an error), one whose key is not known yet waits and
  the room is caught up again. The owner issues certificates by its **own record of roles**
  (in the account's settings), not by the server's word; made a reader, a member's note or
  folder moves to a new epoch, so the certificate they held stops counting; made a writer, they
  get one for the current epoch. **Frames from before** pass up to the owner's signed **legacy
  mark** (`POST /keys/:room/mark`), set once per room before anyone else reads it - when it is
  shared or its folder is, and once for the shares of 0.9.3 by the owner's first device on
  0.9.4 (with the writers' certificates). A share that ends keeps only what passes (the fork
  checks the kept log the same way), and the owner's compaction folds in only what passes.
  A writer whose certificate has not come yet keeps what it writes until it has one. Every
  frame grows by about 90 bytes (the owner's) or 220 (a writer's). Checked in `test:merge`
  (signatures, certificates, marks) and `test:vault` (a member's frame signed as the owner,
  one without a certificate, one unsigned: none reaches the owner, nor the member's own copy
  when the share ends, while what she writes properly does).

- **0.9.3** (2026-11-04) - **signed keys** (`docs/PHASE8.md`, S-a; protocol 7). A server could
  hand a member of a share a key of its own, sealed to them, and frames under it: nothing told
  them the owner had not sealed it. Now every account has a **signing key** (ECDSA P-256, made
  at registration, or by the first device of an older account; wrapped under a key from the
  account secret, so a password change or a recovery leaves it as it is). Contacts learn it
  from an **attestation**: a MAC under the secret their two pinned sealing keys share, which
  only the two of them can make - no new friend code, for contacts old and new. Every key the
  owner seals for a note or folder carries **the owner's signature** over room, epoch,
  recipient and the sealed box; a device opens only a key signed by itself or by a contact
  whose signing key it pinned, and asks the server again once when the one it kept does not
  hold. **Keys sealed before** are sealed anew and signed once per vault by the owner's first
  device on 0.9.3, for exactly the epochs each member holds (`GET /keys/:room/sealed`,
  `POST /keys/:room/reseal`; the server refuses any epoch a member did not hold). Sharing
  vouches for the signing key to the recipient first, so a contact made a moment before can
  check the key at once. A frame there was no key for no longer lets the frames after it move
  the cursor past it: the room is caught up again a little later, three times at most.
  Checked in `test:merge` (signatures, a box swapped under one, attestations), `test:rooms`
  (the routes) and `test:vault` (a key the server swapped for one without the owner's
  signature is refused; sealed anew, it opens again). The backup server reads signed keys
  without checking the signature - it holds no contact list. A contact's attestation is
  announced as `contact-key`, which reads only the attestations: announced as `contact`, every
  device of the other account read its contact inbox again on each one.
  Also: **a room let go while a frame was still being written** - someone subscribed, pushed and
  left while the room was being closed for being idle - was read again from the disk before
  that frame was there; its next frame took a seq already used, and the epoch it moved to
  started after a frame it never knew (`test:folders` once: "the starting point does not fit
  the log", seen in 0.9.1's CI too). A room is let go only once nothing is being written, and
  loading one waits for what its predecessor still writes.

- **0.9.2** (2026-11-03) - **every note live** (`docs/PHASE8.md`, L). A device holds at most
  *Documents kept in memory* notes open (500); a note beyond it heard of nothing until it was
  opened or the next start, and its file stayed old. Now a note let go is **watched**: the
  device names it to the server with the seq it knows (`watch`, protocol 6 - an older server
  or plugin is refused with "update the server/plugin"), the server says `changed` when its log
  is further on - at once, and whenever a frame lands - and the device opens it for a moment
  the normal way (catch-up, the check of invariant 19, the file through the reconcile), at
  most eight at once, and lets it go again when the limit needs the room. The server reads a
  head it does not hold from the log's frame headers, once, and keeps it; nothing about the
  content travels, and only for notes the account may read. Fixed on the way: **letting go no
  longer drops a note whose change the server has not acknowledged** (it was stored, not sent,
  until opened again, and the cloud said *synced*) **nor one held** for the user's decision;
  **a note opened while it was being let go** waits for its database to close; **reconnecting
  catches up the notes let go before** (the watch is named again). A note's cloud says
  *waiting* while a change is on its way to a note let go. A shared note caught up this way has
  its files compared again. Checked in `test:vault` (a device holding two of five notes open:
  every change of another device reaches all five files, an unacknowledged change keeps its
  note open, changes made while the connection was down arrive after it; the first and last
  fail with watching taken out) and `test:rooms` (heads, access, after a restart).

- **0.9.1** (2026-11-03) - **durable writes on the sync server** (`docs/PHASE8.md`, D; asked for
  by the user, 2026-10-18). Server only - the plugin's version moves along.
  - **A change is acknowledged once it is on the disk:** written, synced, and only then in the
    room's log in memory, acknowledged and sent to the others. Before, an acknowledgement meant
    the operating system had it - a power cut on the Pi lost frames the device had already
    dropped from its outbox. A frame nobody could read before it was written can no longer come
    back under its seq with another content after a crash, and a write that failed leaves
    nothing behind in memory or in the file (cut back to the last whole frame, the connection
    closed so the device sends it again). The first build acknowledged without holding up the
    connection's next message; its CI run failed in `test:backup` (a folder shared without
    history right after a note was created there: the owner's starting point never reached
    the epoch's start within the retries), so a connection's messages are handled in order
    again, and a starting point waits for this device's own last change to be acknowledged.
  - **A frame torn by a crash is cut off** when the log is read - frames follow seq by seq;
    whatever does not ends the log. Before, the next push was appended behind it and the room
    read as garbage from there on (checked by putting the bug back). A frame written twice by
    the next bug is read once.
  - **A push during a compaction was written twice**; a compaction now writes snapshot,
    metadata, log - in the order a crash between them survives - from what is on the disk.
  - **Every other file** (metadata, snapshots, forks, blobs and their chunks, accounts,
    contacts) is synced before its rename and its folder after; `server.json` - every salt
    depends on it - is created whole or not at all.
  - **The CLI and the server no longer overwrite each other's `accounts.json`** - an
    invitation made with the CLI during a sign-in could vanish, a removed account come back
    (checked by putting the bug back). A change that changes nothing writes nothing: most 2FA
    attempts and backup logins wrote the whole file.
  - **One server per data folder** (`server.lock`); shutting down waits for every write.
  - **The vault lock outlives a restart of the server** (D1, `locks.json`) for as long as its
    lease. Checked in `test:rooms` (a torn frame and the push after it, a push during a
    compaction, a crash between its steps, the lock over a restart, the CLI and the server at
    once, a second server).

- **0.9.0** (2026-11-03) - **a key is sealed only to a pinned key** (`docs/PHASE8.md`, S finding
  1). When a note or folder moved to a new epoch, the owner's device sealed the new key to
  every member the server listed, and for one who was no contact it took the key the server
  gave: a server that listed a member of its own would have received every later key, and
  read the share. Now every key comes from the contact list; a member who is not a contact -
  once the contacts are surely here, the settings caught up - stops the whole rotation before
  anything is sealed (`Sharing.memberKeys`), and a window over everything says so and offers
  to take that member out (`UnknownMembersModal`), with the reason kept in the notification
  center. The server's route that handed out anyone's public key by account id is gone - the
  plugin was its only reader. Checked in `test:folders` (a revocation with a member the
  owner's device no longer knows stops, the folder keeps its epoch, the window is asked
  for). The licence: AGPL-3.0-or-later, in `LICENSE.md` (the user). Plugin and server.

## 0.8 - sharing a folder (from 2026-10-22, spec `docs/PHASE7.md`)

- **0.8.17** (2026-11-03) - **the notification center is called *Connect*** (the user: it holds
  more than notifications now) - its tab, the bell's tooltip, the command (*Open Connect:
  notifications and rollbacks*, the same id, so a hotkey stays) and every text that pointed to
  it. The *Rollbacks* tab says that *Undo…* backs up first like every restore. Plugin only.
- **0.8.16** (2026-11-02) - **the Time Machine's fourth round** (`docs/TIMEMACHINE.md`, the
  user's try of 0.8.15). Plugin only.
  - **The rollbacks in the notification center**, under a tab of their own, as the user drew
    it: every rollback and every note restored from the Time Machine, on any device, the last
    50, not cleared with the notices. *Undo…* opens the Time Machine of what it took back at
    the moment before it, from anywhere; *Restore this version* there undoes it. A rollback's
    notice carries the same *Undo…*. The overview's list of earlier rollbacks is gone: it
    showed every rollback, a folder's in the vault's too, and undone from there the whole
    vault went back.
  - **A lock that ended while a device was away** stayed on there: the device asked only when
    it started, and believing the vault locked it sent nothing until Obsidian restarted. Every
    reconnect asks now (checked by putting the bug back).
  - **What was written after the lock was taken is kept:** lifted on another device and typed
    into there, the note's text was overwritten by the restore. A restore - of a note, or a
    rollback's of each note - now takes back what the note said when the lock was taken and
    merges in what came after, both kept where the two changed the same lines. With nothing
    written meanwhile, the note is exactly the version chosen. The rollback's window names the
    notes merged.
  - **The timeline:** the moment shown is a thick bar in the accent on a band of its own, long
    whatever the pointer does; the moments before earlier rollbacks are cyan and dashed - they
    were purple, the accent of Obsidian's own theme, so the moment shown hid among them. Only
    a place's own rollbacks are marked on it, a note's restores on a note's. The bar above says
    what the colors mean.
  - **Under another device's lock:** a bar at the top of a locked note's editor with the
    reason and *Unlock…*, the view framed in reading mode too; the status bar says *locked -
    sending waits* instead of *synced*.
  - A rollback in a shared folder: the notes it moved to the trash get one notice that the
    rollback did it, instead of an *Undo* per note.
  - Tests: `test:timemachine` 89 (was 66), `test:rollback` 78 (was 72). `test:recovery`
    waits for the sweep to delete a removed account's folder: the participant's fork is
    written first, and CI checked in between.

- **0.8.15** (2026-11-01) - **the Time Machine's third round** (`docs/TIMEMACHINE.md`,
  the user's first try of 0.8.13, X1 to X4 decided as recommended). Sync server, backup
  server and plugin; the sync server first.
  - **Abort** instead of *Back to now*; **Restore this version** for a folder and the vault
    too, instead of *Apply…*.
  - **A restore under the lock:** the backup while the past is still shown, then the files
    back and the sync started with this device writing under the lock it took - the server
    lets a lock's holder write whatever its kind -, and the lock let go only once the
    restore reached the server. The note showed its old text for seconds and could be typed
    into, and what was typed there or on another device meanwhile the restore overwrote: the
    backup ran after the lock was let go. *Restore this version* of a folder or the vault
    hands the lock on to the rollback's window.
  - **Read-only on every device:** what the Time Machine shows, or a rollback changes, is
    read-only in the editor on this device and on the other devices (the lock seals what it
    covers). The editor's read-only lost to Obsidian's own, given first, and could be typed
    into - reproduced with Obsidian's facets in front, checked by putting the bug back;
    typing is now also dropped by a transaction filter. The lock can be lifted from a note's
    header, the cloud's menu and *This device* once its window was closed.
  - **The explorer** stays inside what the Time Machine shows, caught before Obsidian's own
    handlers; outside is greyed. Links, the quick switcher and a search go back too.
  - **The timeline** at the left, in a column of its own, a fixed distance between bars and
    scrolling, a gap where a day begins (the longer bars were that, unexplained). The moment
    before an earlier rollback is a place on it; clicking the rollback in the overview goes
    there, and *Restore this version* undoes it - no *Undo…* button.
  - **Notices with a button** reached the notification center empty and were dropped:
    Obsidian takes a fragment's nodes into its notice, and the text was read after that
    (checked by putting the bug back). Read before now, and the button is kept and works
    from the center, once, after a restart too.
  - **Backups:** a run with nothing changed since the last one starts no restic and is done
    at once; restic's check of the whole repository once a day instead of every run; the
    time of each step in the log; the device asks every half second at first. So the rule is
    simply: a backup before the past is shown and before every restore. `test:backup` found
    a changed retention not forgetting when nothing else changed; it is part of the
    comparison.
  - Tests: `test:timemachine` 66 (was 48), `test:rooms` 401, `test:backup` 231, `test:load`
    16 (the explorer's guard installed).

- **0.8.14** (2026-10-31) - the Time Machine's bar and timeline, from the user's first try
  on a device. Plugin only.
  - **The bar lay in the row of the tabs**, and on Windows the window's own buttons sit at
    the right end of that row, over everything: they hid *Apply…* and *Back to now* and
    cut *Changes: shown* in half, so there seemed to be no way back. The bar now lies under
    the tabs of the top row, whose editors move down by its height, so it covers neither
    the tabs nor the editors; the timeline starts under it and ends above the status bar.
  - **Two tooltips on the timeline:** Obsidian shows a tooltip of its own for every
    element with an `aria-label`, and the strip and each bar had one besides the moment's
    own. They are named by hidden text now.
  - Only verifiable on a device (`test:load` and `test:timemachine` pass).

- **0.8.13** (2026-10-30) - **the Time Machine's second round** (`docs/TIMEMACHINE.md`,
  the user's decisions U1 to U5, V1 to V6, W1 to W3). Wants the sync server of 0.8.13 (the
  vault lock): with an older one the Time Machine and the rollback refuse and say so.
  - **The past in the files themselves:** the explorer and the normal editor show the
    moment, read-only; the sync stops on the device, the vault is locked on the others.
    Every file is copied into the plugin folder with a journal line before it is
    replaced, and put back from there byte for byte with its times - after a crash
    before the sync may start (CLAUDE.md, invariant 30). The structure at once, the
    contents in the background, the note in front first, large files when opened.
    Someone writing over the past meanwhile is kept aside, not lost. The tab and its
    slider of 0.8.11 are gone; the overview of what differs stays, beside the explorer.
  - **A timeline as in macOS:** upright at the right edge of the editors, a bar per
    moment, growing towards the pointer like a wave, the moment under it to the second.
    Its fineness chosen on the device: as usual, every change, a minute, five, an hour, a
    day. A bar above the editors: the moment, the changes shown or hidden, *Apply…* or
    *Restore this version*, *Back to now*.
  - **A note's changes in its editor:** lines there then and not now highlighted, lines
    there now and not then struck through between them.
  - **The vault lock** (server and plugin): while it holds, the server answers the
    account's pushes into the vault with `locked` and the devices keep them; under a
    rollback only the connection that holds it writes. It lapses after two minutes
    unrenewed; any device can lift it in the window every other device shows. A rollback
    takes it too.
  - **Backups:** before the past is shown, a backup when the last one is older than the
    last change; before a single restore, always. A rollback's copy goes when the backup
    holds the same, by hash; otherwise, and when a restore's backup is only local, a
    window says it lies on this device alone, for *Keep backups for*.
  - **A synced file carries the time its change was made**, not the time it arrived:
    *Update time on Edit* (the user's plugin, read from its source) took the arrival for
    an edit, stamped it and sent the stamp back; two devices stamping at once garbled the
    date.
  - **The notification center:** every notice is kept on the device (`notices.json`, 500
    or 30 days), a bell counts the unseen and opens the list.
  - Tests: `test:timemachine` 48, new (the past written and put back, also after a crash,
    nothing of it reaching the other device, a folder, a note's editor read-only with its
    marks, the lock against the other device and for a rollback, a synced file's time,
    the notices, the timeline's wave); `test:rooms` (the lock: who hears it, what it
    refuses, the holder under a rollback, lifting, lapsing, the routes); `test:load` 16
    (the views, the commands, both editor extensions).

- **0.8.12** (2026-10-29) - the Time Machine's fixes from the user's first test
  (`docs/TIMEMACHINE.md`, "How it is built"). Plugin only.
  - **After *Restore this version*, *now* showed the text the restore replaced** until
    the file was written a moment later: what a note says now was read from its file,
    which follows the document. It is the document now wherever that is ahead - a change
    still to be written, or an editor Obsidian saves when it likes
    (`DocStore.currentText`; the rollback's plan reads it too). The view moves to *now*
    at once and reads the past again, quietly, once the server has the restore
    (`DocStore.whenSent`); the vault's or a folder's view stays at its tick.
  - **The newest tick always equalled *now*:** a tick shows the state after its
    changes. It is left out when it shows what now shows, and *now* says when the last
    change was. A note's version that left its text as it was is no tick either.
  - ***Changed since* was the server's word only**, so a note restored to its text of a
    tick was marked changed at that tick. The notes it names are compared by their text
    then and now, up to 200 per tick; beyond that the view says so.
  - The Time Machine's button moved from *All devices* to *Backups*.
  - Checked by putting the bugs back: with the file read first and versions without a
    change of text kept, exactly the two new checks fail. Tests: `test:rollback` 72
    (seven new: the text now right after a restore, its file following, the restore on
    the server, a restored note equal then and now though the server's minutes say
    changed, the newest tick's text, a change beside the text making no tick).

- **0.8.11** (2026-10-27) - **the Time Machine** (`docs/TIMEMACHINE.md`, the user's
  decisions of 2026-10-27). Wants the sync server of 0.8.11 (`GET /times`) - with an
  older one only notes and files added, moved or deleted make ticks, and the view says
  so -; *Backups too* needs the backup server of 0.8.11 (`backupTimes`).
  - **A tab of its own** for the vault, a folder or a note (the note's or folder's menu,
    two commands, *All devices*): a slider over the past with a tick per version of a
    note, or per change of a folder or the vault - those less than five minutes apart
    as one -, *earlier*/*later*/*Now*. Sliding changes nothing in the vault. The vault
    or a folder shows its tree as it was, by default only what differs from now
    (*deleted since*, *added since*, *moved*, *changed*); a note is shown rendered -
    its pictures as they were then -, as text, or as its changes against now; a
    picture as it was.
  - **Apply…** is the rollback of 0.7.8 to the tick's moment, with its list, its backups
    and its gate (`history/ApplyModal.ts`, what is left of `RollbackModal`); *Restore
    this version* for a note (a backup of its text first); *Restore just this note* /
    *this file* in the vault's or a folder's view; the earlier rollbacks with *Undo…*.
    Someone else's folder can be looked at, not applied; a note shared to read only
    cannot be restored.
  - **Backups too** (a switch, off unless turned on, kept on the device): the backup
    server's backups older than the history are ticks of their own, read by path.
  - **The ticks without reading every note:** the server lists per note room the
    minutes its frames arrived in, only frames the caller may read, from memory or the
    headers of `log.bin` (`RoomHub.frameTimes`); the device walks the vault index's
    history once into events (`VaultTimeline`). A note's text at a moment is replayed
    forward from where it stood and back from a checkpoint (`Replay`), not from the
    start each time.
  - **Replaced** (the user: not in productive use yet): *Version history* of a note and
    *Roll back…* are gone; a file's *Version history* stays.
  - Tests: `test:rooms` 379 (the minutes, who may hear them, from disk after a restart),
    `test:merge` 174 (the replay against one from the start, forward and back, from a
    snapshot), `test:rollback` 65 (the entries at a moment, ticks of the vault and of a
    folder, where a note was, edited since, a note's text forward and back, a server
    without `/times`), `test:backup` 229 (when the vault was backed up), `test:load` 15
    (the view and its commands registered). The view itself only on a device.

- **0.8.10** (2026-10-25) - the notes a note links to go along when it moves into a
  shared folder, and a share's end is announced once.
  - **Moving a note into a shared folder offers the notes it links to** (the user's
    decision: shared on their own, as E8 has it, not moved in). The window lists every
    note outside the folder it reaches through links, the notes those link to included,
    each that cannot go along with the reason - and with the switch on, they are shared
    once with everyone in the folder who is a contact of the mover: each with the access
    they have in the folder, the owner to edit, without earlier versions, as the note
    itself went in. They stay where they are and land in the others' share folder at the
    path of their link. The window says how many in the folder are not contacts and get
    none of them (`Folders.shareAlong`).
  - **The end of a share was announced twice** on the revoked person's device: the
    server says it as a message and as a notice, and both said so. For a folder, every
    note of it said so as well. One of them announces it now, and a folder's notes leave
    it to the folder (`Sharing.onRevoked`). Checked by putting the bug back: "and says
    so once" (`test:vault`) and "the reader is told once, for the folder"
    (`test:folders`) failed.
  - **Deleting someone's shared folder** announced on that very device that the share had
    ended and the copy was kept as notes of one's own - the server's word came before its
    answer to the leave. Leaving and keeping a copy are no news on the device that did
    it, and another device of the account no longer says a copy was kept when nothing
    was. Checked by putting the bug back.
  - The window asking about a note moved in counted nobody as a stranger: 0.8.9 took
    `Contacts.name`, which falls back to the id, for "is a contact".
  - **A rollback left someone else's shared folder's notes alone, but not its files**:
    planned on a member's device, a picture that came into the folder after the moment
    was to be trashed - for everyone, from a writer. Files of a folder whose record has
    an owner, then or now, are counted as left alone, as that folder's notes are
    (`Rollback.planFromHistory`). Found while reading the code for the Time Machine's
    design; checked by putting the bug back ("leaves someone else's shared folder
    alone, its files too" failed: the picture was to be trashed).
  - Tests: `test:vault` 243, `test:folders` 121, `test:rollback` 55.

- **0.8.9** (2026-10-25) - what the user found testing 0.8 on their devices.
  - **Carets no longer flicker while someone types.** The letters and the typist's
    caret travel apart, either first. Text first, the caret sat in front of each new
    letter until the caret came; caret first, it named a letter not here yet and
    vanished. Now the caret of whoever typed a change moves along with it, and one that
    cannot be placed yet stays where it was drawn (`EditorBinding.buildCursors`). The
    authors are read from the transaction: a Y.Text event's `changes.added` is always
    empty. `test:sync` 31 (5 new) - the check "behind the letter as soon as it is
    there" failed before (9 instead of 10).
  - **Moving a note into a shared folder asks at once**, not once the move's events
    settled (2 s), since a note from outside cannot be part of the folder moving. The
    window names everyone the folder is shared with - contacts by name, others counted -
    says plainly that the earlier versions do not go along, and lists the files outside
    the folder the note embeds that go along with it.
  - **Sharing a folder again with someone who deleted their copy** asked on their
    devices whether the server had lost data. They had stood on the start snapshot of
    the first share; the new one, of the same state at the same place but under the new
    epoch, differed in its bytes. A snapshot made anew under another epoch is taken for
    what it is (`VaultSocket.applySnapshot`); a server restored from a backup hands its
    snapshot back as it was. Single notes shared again without history had the same
    problem. And the folder came back as `X 2`: the empty folder the delete had left on
    the member's other device counted as taken. Both reproduced in a new `test:folders`
    scenario before the fixes.
  - The window asking about a server with other data **names the notes**.
  - **The owner is told when someone leaves** a shared folder (`left` in the folder's
    notice).
  - **Restoring a note from its history backs up what it said first** (invariant 2): the
    history undoes a restore only as long as it reaches back.
  - A note copied into someone's folder at once could leave its old file behind on the
    account's other device, which had not applied the rename yet; the fork moves it
    along (`DocStore.forkInto`). The window coming at once made that race likely.
  - A rollback on a participant's device says why it lists nothing: notes others share
    are rolled back by their owner, for everyone.
  - The shared-folder mark in the file explorer is grey, like the explorer's own icons.
  - **Files reach the others sooner.** The device that typed a link names its file at
    once instead of after 10 s - that wait is for the other devices, so a file of the
    same name of theirs never gets there first -, and a file copied in from someone's
    store is written from the bytes just fetched instead of being downloaded again.
  - Tests: `test:sync` 31, `test:vault` 242, `test:folders` 105, `test:recovery` 72.

- **0.8.8** (2026-10-23) - planning a rollback reads only the notes that changed since
  the moment (PHASE7, small fix 6). It read every note's log, since the server kept no
  time of a room's last frame. The server now lists the rooms of a vault that took a
  frame at or after a moment (`GET /changed`): the time is the loaded log's last frame,
  or when `log.bin` was last written - never earlier than the truth, and nothing is
  written per frame for it. Planning skips a note that stayed where it was and is not
  listed, with an hour's margin, since the server's clock is not the authors' clock the
  rollback goes by. A server before 0.8.8 lists nothing, and every note is read as
  before.
  - Tests: `test:rooms` 374 (2 new: listed after a compaction, and after a restart
    before the log is loaded), `test:rollback` 53 (the same plan, reading fewer notes).
  - With this the six small fixes of PHASE7 are done.

- **0.8.7** (2026-10-23) - a note whose share ended while a device was away no longer
  keeps the words that device replaced meanwhile. `test:recovery`'s check "carries on
  in the same note, and what it wrote while away reaches P1" failed again (once on
  2026-10-16, now once more), and its log said why: the device came back, and the
  index change of the fork - the old note's tombstone and the new note, one change -
  arrived after it had applied the remote deletes but before its scan reached the
  file. The scan reconciled the file against the new note, which had no base on this
  device - the device that forked moves the base along, this one had not yet -, so
  replaced text was merged as a union. A note without a base now takes the base of the
  note it carries on (`DocStore.baseFor`, the tombstone's `forkedTo`), wherever a base
  is read: the scan, the write-back and the binding's merge.
  - A race: not reproduced on demand, and not put back. Before the fix it failed now
    and then - twice since 2026-10-16, over many runs -, so five passing runs with it
    show little; the log line `merge (no common base, union)` is the sign to look for.

- **0.8.6** (2026-10-23) - signing the account's devices out ends their sessions with
  backup servers too (PHASE7, small fix 5). The relay checked a device's token only
  when its connection opened, and did not know a device's connection by its account, so
  a session opened before a password change, a recovery, turning 2FA on or the account's
  removal went on. The relay now keeps the devices' connections per account and closes
  them with `4401` on the same hook that closes the vault sockets (`RoomHub.onDisconnect`,
  `Relay.signOut`); a device that changed the password itself closes its sessions before
  it reaches its backup servers again with the new token.
  - Server only, and the device's order of closing; a 0.8.5 plugin opens new sessions
    the same way after the close.
  - Tests: `test:rooms` 372 (2 new, the relay with fake sockets), `test:backup` 228
    (a session opened before a password change ends with it). Checked by putting the
    bug back: without the hook in `server.ts`, `test:backup`'s new check fails, and
    nothing else.

- **0.8.5** (2026-10-23) - the device that changes the password or turns two-factor
  sign-in on is connected again at once (PHASE7, small fix 4). The hypothesis was
  confirmed first with timestamps in `test:account`: from the server's `4401` close to
  the socket's next connect took 1016 ms after a password change and 1011 ms after
  turning 2FA on - the reconnect's backoff of a second, plus a `refresh` the device
  asked although its own request had just brought the new token. A token known to hold
  now reconnects at once with the backoff reset (`VaultSocket.reconnect`), and a close
  within ten seconds of the device's own request moving the session generation is
  taken for that request's, once, without asking (`Session.stillSignedIn`). A server
  that could not be asked still means the backoff.
  - Tests: `test:account` 52 (2 new: connected again within half a second after a
    password change and after turning 2FA on - both failed at a second before the fix).

- **0.8.4** (2026-10-23) - a note purged on one device is cleared on every device of
  the account (PHASE7, small fix 3). Only the purging device cleared its local copy -
  the note's database and its decrypted history; the others had dropped the note
  without clearing it and never opened its database again, so they kept it for good.
  The trash pass, which runs on every device, now clears the copy of every purged
  tombstone that is not loaded (`DocStore.clearPurged`), once: `StateStore` remembers
  it (`cleared.json`), so no database is opened - and so made - again. The text was
  backed up when the file went to the trash (invariant 2).
  - Checked by putting the bug back: with the trash pass not clearing, the two new
    checks fail (the other device still holds the database and history), and nothing
    else.
  - Tests: `test:vault` 241 (2 new).

- **0.8.3** (2026-10-23) - content uploaded but never named no longer stays on the
  server for good (PHASE7, small fix 2). A crash, stop or delete between an upload and
  its index entry - the order invariant 23 demands - left a blob nothing names, and
  nothing could find it. The server lists a store to its owner (`GET
  /blobs/:account/:vault/list`: complete blobs with their size and last touch, uploads
  under way with their last chunk), and the trash pass lets go of what no entry,
  tombstone, version or shared base names and was untouched for longer than the
  retention - a week at least; a retention of 0 still keeps everything. Two hazards
  next to it, fixed too: content a device found on the server was named without
  touching it, so a device cleaning up could delete it under the new name - now every
  reuse touches it (`POST .../touch`, `Blobs.keep`) and uploads it again if a purge was
  first; and a purge dropped an upload still under way, with no grace - now it keeps
  one whose last chunk is recent.
  - Server: the two routes; a 0.8.2 plugin never calls them, a 0.8.3 plugin against an
    older server treats them as absent (no listing, reuse as before).
  - Tests: `test:rooms` 370 (8 new: the listing, a touch, an upload under way kept and
    then dropped, the routes for the owner only), `test:recovery` 71 (7 new: unnamed
    content kept while new and for a week, gone past the retention, nothing a file
    names touched, content a purge took uploaded again before it is named).

- **0.8.2** (2026-10-23) - typing into an open note while sync restarts (signing out
  and in, a changed setting) no longer loses keystrokes (PHASE7, small fix 1). The new
  store settled the note against what Obsidian had last saved and wrote the file;
  Obsidian reloaded the editor, and whatever was typed since that save was gone. A note
  an editor shows is now Obsidian's to write even while no binding holds it
  (`DocStore.watchEditors`, `settleShown`): the store makes the server's state known
  and seeds an empty document as every device does, and leaves buffer and document to
  the binding, which merges them against what both said when it let go (`released`,
  backups first). Nothing writes such a file meanwhile; once its editor closes, the file
  is brought level. The texts the stopped store's editors held pass to the next store
  of the same vault (invariant 25).
  - Checked by putting the bug back: `test:vault`'s new restart with both people typing
    failed (`ABCDsFGHIJ…tart` - B's keystrokes and A's text mixed), and passes with the
    fix. The check for a restart where only the other person types passes either way:
    the held texts passed on are not shown to matter by a test.
  - Tests: `test:vault` 239 (9 new); the harness restarts sync with its views kept
    (`shutdown({ keepViews })`).
  - The backup server's tests for shared folders over time came before it, without a
    version (`test:backup` 227).

- **0.8.1** (2026-10-23) - the files of a shared folder (E8): every file inside it
  belongs to it, lies at the same place for everyone and follows the rules of the
  notes - a writer's new file, rename, new version and delete are everyone's (the
  delete in the same notice with Undo), a reader's stay theirs, an existing file
  moved in is asked about in the same window as a note. Each vault copies a file into
  its own store and keeps it as a file of its own, linked to the folder's; versions
  follow the rules of a shared note's files (invariants 23, 24): a base per file, the
  version each entry replaced, both kept when both sides changed - and the second
  version goes into the folder too when it was made by someone who may write, so
  everyone keeps both. Content in the store of someone who left is taken over by the
  owner's.
  - The share dialog asks about files outside the folder that its notes embed or link
    (on by default, the folder's choice for everyone, as a shared note's): they land
    in each share folder's `Attachments`. And it offers to share, once, the notes
    outside the folder its notes link to, as the note's dialog does - inside the folder
    nothing is listed, that goes along anyway.
  - A conflict copy the plugin makes is now announced as a file new on this device,
    as one the user made is - otherwise it never reached a shared folder.
  - A file deleted for everyone and brought back from one's own trash comes back for
    everyone (from someone who may write; a reader keeps it as their own) - the
    folder's next pass deleted it again at once.
  - Three bugs of 0.8.0 that files made visible, all three fixed for notes too:
    - Sharing a folder asked about every note and file already in it as moved in -
      on the sharing device and the owner's others -, while the share was taking them
      in: on a device a window per note. What lay in the folder when it was shared
      (`VaultFolder.sharedAt`) is never asked about now.
    - Another device of the account brought a note or file back that a writer's device
      was still deleting for everyone: it saw the delete in the vault index before the
      folder's decision. A delete there is left to its device for `decideMs` (30 s)
      before it counts as never decided on.
    - A file published from one device arrived on the account's other device before its
      link in the vault index, which then fetched it a second time (`pic 2.png`). The
      link goes first now, and a file of the vault's own with that content at that place
      is taken for the folder's.
    Each made `test:folders` fail in one of the runs before its fix - the first showed
    as a file published twice, the window answered by the harness. Its own check ("no
    window for what the folder held") came with the fix and was checked by putting the
    bug back: it alone failed, the owner's device asking about `Plan.md`, `Sub/Deep.md`
    and `pic.png`. The other two are races and were not put back.
  - Tests: `test:folders` 88 (25 new: a file reaching every device, a writer's new
    file, the owner's version, a reader's version staying, both sides changed with the
    writer away, rename, delete with Undo, a reader's delete, a file moved in, deleted
    and brought back from the trash, a file outside embedded by a folder note, no window
    for what the folder held when shared).
- **0.8.0** (2026-10-23) - a folder is shared with people, everything added to it later
  included, as the user decided it (E0 to E8 in `docs/PHASE7.md`). The folder's menu
  shares it - the dialog says first that whatever is added later goes along and that a
  delete in the folder is a delete for everyone -, shows who has it, changes access,
  removes someone and stops sharing; a member makes a copy of their own there. The
  folder is a room of its own on the server, whose members reach every note in it;
  one key per folder epoch, sealed to each member once, opens them all, so a note
  added tomorrow needs nothing sealed. It lands in the share folder of everyone it is
  shared with and is marked in the file explorer.
  - Notes added by anyone who may write belong to the folder's owner and take their id
    from the folder, the same for everyone. A reader's own note stays theirs.
  - A rename or delete inside the folder by the owner or a writer is everyone's; a
    delete says so in a notice that undoes it, and the folder's trash brings it back. A
    reader deleting lets the note go for their account only. The owner moving a note
    out ends its share there (everyone keeps a fork); a member moving one out only puts
    it elsewhere. An existing note moved in is asked about in a window over everything
    on every device of the account until one answers - a participant's own is copied in
    as the owner's. Revoking someone, the owner deleting the folder and a member leaving
    end the share; every note is forked, one shared on its own as well stays shared.
  - Single shares of a note in a folder take each new key from the folder's epoch, and
    the backup server reads folder notes with the folder's keys - a frame it cannot
    open is now a problem of that note, never a failed run.
  - Two bugs found on the way, both now invariants (28, 29): a note's folder epochs
    were kept with its membership of the folder and lost when it left, so its owner
    could no longer read them; and a note another device of the owner placed at a
    folder's old place while the folder moved brought the folder back there, the move
    then read as every note moving out - each share would have ended.
    `test:folders` reproduced the second before its fix (two failures) and passes
    since; the first is checked in `test:rooms` (the ties after leaving).
  - Server: protocol 5 - the folder routes, a subscribe that creates a note in a
    folder, the folder epoch in `caughtUp` and `rekey`, trailing so a 0.7 plugin reads
    both as before. Every device needs 0.8, the server first.
  - Tests: `test:rooms` 362 (72 new: access, joining and leaving, rotations, revoking
    with forks, ending, the sweep, restart, the routes), `test:merge` 171 (the folder
    keys, ids and ties), `test:folders` 63 (new), `test:backup` with an own and a
    shared-in folder restored exactly.

## 0.7 - the backup server (from 2026-10-15, spec `docs/PHASE6.md`)

- **0.7.19** (2026-10-21) - the schedule looks better (asked for by the user, the
  time above all): *On these days* with a button per day, Monday first - all seven
  are every day, and workdays only or one day a week are a click away -, the time as
  an hour and a minute in Obsidian's own dropdowns instead of the browser's time
  field, and the next backup said under it ("Next backup: tomorrow, 03:00
  (Europe/Berlin)"), the server's line no longer repeating it. A few clicks on the
  days are saved as one change. The schedule holds several days now (`weekdays`);
  0.7.18's single day is still read. The notice for an overdue backup waits for the
  longest gap between the days - three days over a weekend for workdays. Asked on
  the way: the trash does not count for the guard, only what is in the vault.

  And a held decrypted copy can no longer go unseen (the user tried the guard: only
  a row at the very bottom said so, and after *Follow anyway* it stayed, so nobody
  knew whether it had worked). A window over everything asks about it - opened when
  the settings open, whatever the tab, and live when a run holds the copy while they
  are open; the backup notice opens it with a click. It says what vanished in
  numbers ("Notes: 9 now - 24 at most in the week before, 63 % gone"), and offers
  *Deleted notes…*, *Not now* and *Let the copy follow*. Letting it follow is waited
  for to the end: the button spins, the window says what goes on, and it closes only
  once the run is done, with a notice of what was written and removed - or it says
  why not. Meanwhile the row in the Backups tab says that the copy follows, and
  nothing asks again. *Not now* is kept until the copy waits for another reason or
  the plugin starts again. The backup server's report carries the numbers
  (`trusted.shrunk`). `test:backup`: the copy held after twenty notes deleted -
  however the deletions reach the backup server -, the numbers on the device, "not
  now" kept for that hold only, nothing asking while the copy follows, and following
  waited for to the end.
  `test:backup`: the next workday across the weekend and the change of the clocks,
  the same night midweek, the days read sorted and once, a week of days as every
  day, 0.7.18's single day, the longest gap.

- **0.7.18** (2026-10-20) - when the backup server backs up, rclone, the password
  (asked for by the user after the first backups on the Pi; `docs/PHASE6.md`, "When it
  backs up, rclone, the password"). A backup at a time of day - every night at three
  unless set otherwise, or weekly on one day - by the clock of the device that set it,
  summer time included; every hour, every 6 hours and only by hand stay. A scheduled
  backup that is due waits until the vault's notes and files stayed as they were for
  five minutes, at most an hour; a device merely connected holds nothing up, and *Back
  up now* never waits. The first backup runs as soon as a task is saved. The image has
  rclone (1.75.1, checksum pinned), so a repository can lie in any cloud rclone knows
  (`rclone:<remote>:<path>`); `rclone config` in the container keeps its remotes in the
  data folder and runs as the backup server's user even through `docker exec`. The
  repository password is shown behind an eye instead of copied - a clipboard history
  would keep it. `test:backup` 187: the next time across both changes of the clocks,
  weekly, in another zone and in one not known; the backup that waits while someone
  writes, runs after five quiet minutes, and after an hour of writing all the same; the
  default of three by this device's clock. CI makes and lists a restic repository
  through rclone in the image, and checks that `rclone config` through `docker exec`
  leaves the configuration to user 1000.

  Two bugs the user found the same day, fixed in 0.7.18 before it went out:
  - **The guard let a large loss through in two steps.** The user deleted more than
    half of a vault and backed up at once; the first attempt said the backup server
    could not be reached, the second backed up - and the decrypted copy followed
    the loss. The guard measured each run only against the last run the copy
    followed: a loss that reached the backup server over two runs - deletions still
    on their way during the first, or a run started just as its answer got lost -
    passed in two halves, each below the limit. It now measures against the most
    the vault had at the runs the copy followed in the week before the newest; only
    *Follow anyway*, or following with the guard off, starts that afresh, and
    nothing is counted while the copy waits. The deleted notes were not lost: they
    are in the copy's hidden trash, in the repository and in the vault's trash.
    `test:backup` 201: a third of the notes deleted and backed up, then as many
    again - each step below half of the run before, together more than half - holds
    the copy; checked by putting the bug back (measuring by the last run): exactly
    the three new checks failed.
  - **The relay connection went every minute behind a reverse proxy.** The vault
    socket was always pinged by the server, the relay never: nginx closes a WebSocket
    on which the server sent nothing for a minute, so a backup server waiting for
    devices lost its connection - and every route with it - every minute, and a
    device asking in that moment heard "the backup server is not connected". The
    backup server called each such closing "the WebSocket on /relay was refused".
    The server now pings every relay connection every 30 s and lets go of one that
    stops answering; the backup server says "closed after it worked" for a connection
    that worked, and asks over HTTP only for one that never opened. `test:rooms`: a
    backup server's and a device's connection pinged and kept, one that stops
    answering let go with its routes. The sync server needs the update too.
  - And one CI found on the way: disconnecting a vault held its route back until
    the answer was out (0.7.9), but the backup server works its routes out again
    every tick, and a tick in between dropped the route - and, with no other left,
    the relay connection - first, so the device heard "the other side went away".
    The route now stays among the pairings until announced, and is announced even
    when no answer got out.

- **0.7.17** (2026-10-18) - one backup task per vault, and the backup server picks
  the paths (decided with the user after the first real test, `docs/PHASE6.md`, "One
  backup task per vault"). The test had set up a decrypted copy on its own - a backup
  without a repository and without history, not what the user meant: now there is
  always a restic repository, and *trusted* adds a decrypted copy beside it. The task
  says where the repository lies - *on the backup server* or *in a cloud* (a location
  restic reaches, with credentials) -, its password, retention and schedule, and
  whether to keep the copy, with its guard. Nobody types a path any more: the backup
  server has three folders, each a bind mount set in `.env` (`SERVER_DATA` at `/data`,
  `ENCRYPTED_VAULTS` at `/encrypted`, `DECRYPTED_VAULTS` at `/decrypted`), and keeps a
  vault's repository in `encrypted/<vault id>/` and its copy in
  `decrypted/<account name>/<vault name>/` - a second account of the same name gets
  its id added. The copy holds the vault at its top, so it opens in Obsidian; its
  trash and settings lie in the hidden `.obsidian-connect/`. It follows only once the
  repository took the run. A vault has one backup server: connecting another replaces
  it, its backups staying where they are. A task is checked before it is saved, the
  repository on the backup server taken up again with its password when the vault
  comes back, another password refused, saying so. `vaults` names vault and account
  and lists both folders. The image gets openssh-client for `sftp:`; `rclone:` is no
  longer offered (no rclone in the image). Settings of 0.7.16 do not carry over.
  `test:backup` 168: the task read and refused as it should, the folders by id and by
  name, the name taken by another account, the copy staying put while the repository
  refuses a run, a repository from before taken up with its password and another
  refused, the copy's folder refused when someone else filled it, a second backup
  server replacing the first. CI starts the image with all three folders bind-mounted
  and checks that each is handed over.

- **0.7.16** (2026-10-18) - the user's backup server, given the same `wss://` address
  as the devices that sync fine through a reverse proxy, reported "HTTP 403 on
  /health - is it the sync server?": something in front of the sync server refused
  it. The status now says so, with the usual reasons - the proxy's access list, a
  filter on the user agent, or a container resolving the name to another address
  (Docker falls back to public DNS when the host's resolver is 127.0.0.1, as on a
  Pi-hole). `check` shows the address the name resolves to inside the container and
  who answered (the `Server` header). `docs/BACKUP.md` gives the ways out: the
  container's `dns:`, `extra_hosts:`, the proxy's access list. `test:backup` 154: a
  proxy answering 403 recognised as such by `check`.

- **0.7.15** (2026-10-18) - no more `chown` by hand (asked for by the user: "other
  containers manage that too"). Both images start as root only long enough to hand
  their data folder - and the backup server its backup folder itself, not what lies in
  it - to the user they run as, `PUID`:`PGID` (1000:1000 unless set), and then run as
  that user (`docker/entrypoint.sh`, `su-exec`), as many images do. `docker exec` goes
  past an entrypoint and runs as root; the `obsidian-connect` and
  `obsidian-connect-backup` commands therefore drop to the same user themselves - an
  `accounts.json` or an invitation written as root could not be written or read by the
  running server afterwards. Started with `user:` in compose, nothing is handed over,
  and 0.7.14's check says what to do. CI now starts both images on a bind-mounted
  folder that is someone else's - the runner's - and checks that it is taken over,
  that what the commands write through `docker exec` belongs to user 1000, that the
  program does not run as root, and that the backup server still answers an invitation
  made that way; and that started as another user, an unwritable folder is refused.

- **0.7.14** (2026-10-18) - the sync server checks at start that it can write its
  data folder. With the compose file's bind mount, a `data` folder Docker made
  belongs to root while the image runs as user 1000: the user's server started,
  failed on the first request that wrote (`EACCES ... /data/server.json`), and the
  plugin only said it "answers, but not as expected". Now it stops at once, saying to
  give the folder to user 1000. `docs/SERVER.md` and the README make and hand over the
  folder before the first start, and say what a reverse proxy must pass on (`/vault/`
  and `/relay` as WebSockets). CI's smoke test of the server image checks the refusal.

- **0.7.13** (2026-10-18) - with `ws://192.168.1.10:1234` the user's backup server
  still said only "closed (1006)": the container does not reach the host's LAN
  address, as on many hosts where the sync server runs too. And the status could
  not tell an old image from a new one, and lost 0.7.12's explanation with every new
  attempt. Now: `status` names the running version; what asking over HTTP found stays
  beside every new attempt; common failures are said plainly (no answer - a firewall;
  refused - nothing listens there; a name that does not resolve); and `check` tries the
  way to the relay from inside the container, now, step by step, with what works on
  one host - both compose files in one folder and `ws://obsidian-connect:1234`, or
  `network_mode: host` and `ws://127.0.0.1:1234`. `test:backup` 153: `check` against
  a port nothing listens on and against the sync server, the plain explanation kept.

- **0.7.12** (2026-10-18) - 0.7.11's `status` on the user's Pi said "NOT connected:
  the connection closed (1006)" for `wss://192.168.1.10:1234`: TLS to the sync
  server's own port, which speaks plain `ws://` - and 1006 says nothing more. A
  connection that fails without a reason now makes the backup server ask the sync
  server's `/health` over HTTP and over TLS, and say what it found: no TLS on that
  port (use `ws://`), TLS where `ws://` was given (use `wss://`), or a server that
  answers while its proxy does not pass `/relay` on as a WebSocket. The backup
  server's data folder in `docker-compose.backup.yml` is `./backup-data` (asked for by
  the user), so it can lie next to the sync server's compose file, whose is `./data`.
  `test:backup` 150: a backup server given `wss://` for the test server's port says to
  use `ws://`.

- **0.7.11** (2026-10-17) - the backup server says whether it reaches the sync
  server. The user's first connect on a Pi failed with "the backup server is not
  connected", and nothing on the backup server said why: the running server only
  logged "cannot be reached", without a reason. Now it keeps how its relay
  connection stands - connected since when, or not, and the reason the last attempt
  gave (`ECONNREFUSED`, a name that does not resolve, a proxy's close code) - and
  writes it for the command line (`status.json` in the data folder). New:
  `obsidian-connect-backup status` (the connection, every open invitation answered or
  not); `invite` waits until the running backup server answers the new invitation and
  says so, or why not, with what to look at - on the same host as the sync server the
  public address often does not work from a container. An address without its
  scheme, which failed silently, and a data folder it cannot write - a bind mount
  Docker made as root - stop it at start, saying what to do. The device says what
  "not connected" means for an invitation. `test:backup` 149: the status of a
  backup server that reaches the sync server and of one that does not, `invite` and
  `status` run as the operator runs them. CI now starts the image against a real
  sync server and checks that it registers its invitation, and that it refuses a
  data folder it cannot write.

- **0.7.10** (2026-10-17) - a fix the user ran into deploying the server on a Pi:
  signed in, the server set up again from scratch, the device signed out by the new
  one - and then stuck. The device still pinned the old server's id, so signing in
  and creating an account both said "sign out first", and there was nothing to sign
  out of. The settings now see that the server at the address has another id, say
  so - with a warning that someone may be posing as the server otherwise - and offer
  "Use this server", signed out only; signing in and creating an account wait for
  that choice instead of failing. The error, when it still comes, names the way out.
  `test:recovery` 64: exactly that sequence, ending in a new account on the new
  server that the vault's notes go to and a second device finds. Checked by putting
  the bug back: with "Use this server" letting go of nothing, the device stayed stuck
  where the user was.

- **0.7.9** (2026-10-17) - rolling back further than the history reaches, from restic
  (decided with the user: "history first, restic where it no longer reaches - a
  manual restore would be a nuisance"). The backup server reads a vault's own backups
  back over its pairing, read only: the newest backup at or before a moment, what it
  holds by path with SHA-256, and the paths asked for, in pieces. A rollback takes
  what the history no longer reaches from there - a note's text, a file's content
  the sync server let go of -, and when the vault index itself is out of reach, the
  whole vault by path. Content the sync server still has comes from there; only what
  it lost is read back and uploaded before an index entry names it. The backup a
  rollback makes first forgets no snapshot, so the one it reads from next is still
  there. The dialog says where content comes from. And a fix: the backup server
  sealed session messages concurrently, so a message could overtake another and end
  the session at the device (a run finishing during a request could do it; a stream
  of pieces made it likely) - its sends are in order now. `test:backup` 144: a vault
  rolled back by name from a real backup with its history compacted away - texts,
  a note that came later, one deleted since, a picture whose content only the backup
  still had, a note someone else shares in kept -; one note filled from the backup
  while the other comes from the history; a repository not the vault's refused.
  Checked by putting the bugs back: with the fresh backup forgetting as usual, the
  rollback from the backup failed - its snapshot was gone - and with any repository
  accepted, the refusal check failed; nothing else. CI on the branch then found a
  race the development machine never lost: disconnecting a backup server's last
  vault dropped its last route, its relay connection closed, and that overtook the
  answer to `disconnect` - "the other side went away". The route now goes only once
  the answer is out, as a spent invitation's does (0.7.6).

- **0.7.8** (2026-10-17) - rolling back, from the history (asked for by the user, with
  a backup of everything first). *Roll the vault back…* (command, *All devices*, the
  root folder's menu) or *Roll this folder back…*: choose a moment, see per kind what
  changes - texts, what came later and goes to the trash, what comes back, renames
  undone, files likewise -, which of them are shared with others, and what the
  history no longer reaches. Before anything changes, every backup server makes a
  fresh, checked backup; if one fails, nothing changes unless the person says so. A
  copy of everything that changes goes into the plugin folder, `rollbacks/<date
  time>/`, and a record into the account's settings, from which every device offers
  "Undo…". Then the plan is applied as changes a person could make, so every device
  follows. Others' shared notes stay as they are. A compaction now stamps its snapshot
  with the time of the newest change it holds, so the history reaches as far as it
  can. And a sync bug the new test found: two notes, or files, that swapped names on
  one device never swapped on the others - each rename waited for the place the other
  held - and a restart's scan then took each file for an edit of the other note
  (invariant 27). `test:rollback` 52 (new, in CI): the plan, the gate refusing before
  anything changes, the vault as it was on every device and for the person a note is
  shared with, the copy, the trash, undoing the rollback, a folder alone, a note
  compacted past the moment out of reach and left alone only when agreed, the index
  compacted past it. `test:backup` 126: a fresh backup started and waited for. Checked
  by putting the bugs back: without the swap via a free name, without the gate in the
  core, and with the compaction stamped with its own time, exactly those checks
  failed, plus those that follow from a rollback the gate let through. The dialog is
  for a device.

- **0.7.7** (2026-10-17) - the settings in tabs (Account, Contacts, Backups, This
  device, All devices; signed out, Account and This device), asked for by the user as
  the one long page grew. A destination can be changed afterwards (the pencil next to
  it): a repository's retention - a preset or numbers of one's own per rule - and
  credentials, checked by the backup server before they are saved; the trusted copy's
  guard. Each row says what it keeps or when it waits. **The guard counts notes and
  files, apart:** the trusted copy waits when more than its share (50 % unless set, 10
  to 90 %, or never) of the notes, or of the files, vanished since it last followed -
  counted together, a vault of many pictures could lose all its notes unnoticed. And a
  fix the new check found on its first run: after a change of retention a backup
  started right away went by the settings before it - the device waited only until the
  backup server listed the same destinations, and the ids had not changed (the
  repository kept 4 snapshots where `last 1` should have left 2). The status now
  carries a hash of the settings the backup server read for its route, and the device
  waits for the hash of its own. `test:backup` 125: the guard's arithmetic (notes and
  files apart, the limits, off, too few to count), its value as read from the
  settings, the settings hash the same on both ends, pictures vanishing holding the
  copy and naming the files, a guard turned off following at once, a retention changed
  from the settings taking effect with the next backup. The tabs and the dialog are
  for a device.

- **0.7.6** (2026-10-17) - invitations, and a pairing per vault, instead of one code
  per backup server (asked for by the user: one code for everyone could not be taken
  from one person without taking it from all, and let anyone with it use the disk).
  The operator invites per person (`obsidian-connect-backup invite [name]`, `invites`,
  `revoke`, `vaults`, `disconnect`); an invitation connects one vault, once, within a
  week. Connecting gives the vault a secret of its own with the backup server, kept in
  the account's encrypted settings; a session on it reaches that vault and nothing
  else, and the backup server keeps whose vault it is, so another account cannot take
  it over. A password change hands out a new key over the pairing - no new invitation;
  connecting the same vault again replaces its pairing and keeps its destinations. The
  relay keeps many routes per connection (an invitation, every vault) and ends a
  route's sessions when it goes; the backup server's code and `code` command are gone.
  Two orderings the first run of the test found: the invitation was spent before the
  answer, so the relay ended the session before the device heard its pairing; and a
  vault connected again named its new route as the one replaced, so its destinations
  stayed behind. `test:rooms` 284 (routes, unregistering, limits), `test:merge` 164,
  `test:backup` 103: invitations made, mistyped, expired, made and withdrawn on the
  command line, spent; a vault's pairing, someone with only its route turned away,
  another account neither connecting nor rekeying someone else's vault, the operator
  disconnecting one vault while the others carry on, the password change, connecting
  again. Checked by putting the protections back out: without spending an invitation,
  and without the check that a grant belongs to the paired vault, the checks for them
  failed, and one more that follows from the takeover (Ben's destination check then
  ran against Anna's vault), nothing else. CI's smoke test makes and lists an invitation in the data volume.
  The dialogs are for a device.

- **0.7.5** (2026-10-16) - a backup server whose key ended - a password change while it
  could not be reached - or which lost what it knew of the vault shows "Connect
  again…" in the settings: the code is filled in, the password gives it a new key,
  its destinations stay. Before, it had to be disconnected and connected anew. Only
  for a device to see; `test:backup` covers the connecting again underneath (0.7.3).
  And a fix CI's first start of the image found: with the sync server not answering,
  the backup server ended quietly a second after starting - between two attempts
  nothing kept the process alive (every timer was unref'd, and waiting for a signal
  does not count). The schedule's timer now does. Checked by CI's smoke test, which
  failed on 0.7.4 with "the backup server stopped".

- **0.7.4** (2026-10-16) - the backup server as an image, `obsidian-connect-backup`
  (`Dockerfile.backup`: restic 0.19.1 from its release, checked per architecture,
  amd64 and arm64), with `docker-compose.backup.yml` (the data volume, the backup
  folder, the RAM disk) and `docs/backup.env`; `docs/BACKUP.md` for running it,
  setting it up in Obsidian and restoring with restic. CI's new `docker-backup` job
  builds and starts the image on every push - restic runs, the code is made and kept
  in the data volume as the unprivileged user, the server keeps running when the sync
  server does not answer - and publishes it from `main`. The backup server logs when
  it cannot reach the sync server. Milestone 0.7 is built.

- **0.7.3** (2026-10-16) - backups in the plugin's settings. *Settings → Backup
  servers*: connect one with its code and the password, add destinations - a restic
  repository (a folder below the backup server's backup folder or a cloud location,
  its password made on request, credentials, how long backups are kept) or the
  trusted copy -, each checked by the backup server before it is saved; choose how
  often; start a backup; see how the last one went per destination; let a waiting
  trusted copy follow; disconnect (from any device, which deletes its key). A
  password change and a recovery give every backup server a new key at once. A notice
  when a backup failed, the trusted copy waits, or there has been no good backup for
  twice the schedule - also when the backup server cannot be reached. A command backs
  up on every backup server. `test:backup` 91: the settings' side against a real
  backup server - connected, a repository made, a folder outside refused before it
  is saved, the schedule, a run, a password change ending the key and the device that
  made it handing out a new one, another device of the account seeing and
  disconnecting it. The dialogs, the settings section and the notice are for a device.

- **0.7.2** (2026-10-15) - the backup server reachable from a device, through the sync
  server; no settings screen yet (0.7.3). The sync server has a relay (`/relay`): a
  backup server registers under the hash of a token from its code, a signed-in device
  opens a session to it, and the frames pass unread. The backup server makes its code
  on its first start (`npm run start:backup`, or `obsidian-connect-backup code`). The
  session's key depends on the code, which never travels: the backup server proves it
  knows the code before the device says anything but an ephemeral key, and the device
  proves it in turn (`shared/crypto.ts`). Over the session a device connects a vault
  (the grant), checks a destination, starts a run and hears how it went, asks the
  status, disconnects; everything about a connected vault needs that vault's key
  shown for the session. The backup server reads where to back up from the vault's
  settings (`backupTarget:`, `backupSchedule:`), keeps local folders below its backup
  folder and out of other vaults' folders, and runs on its schedule. `test:merge` 163
  (the code, the handshake against a relay posing as the backup server, messages
  tampered with, replayed, reordered, reflected), `test:rooms` 278 (the relay),
  `test:backup` 76 (a backup server in the process, reached with its code: a wrong
  code reaches nothing, someone who knows only the route is turned away, another
  account can neither see nor start nor claim the vault nor write into its folder,
  the schedule, disconnecting). Checked by taking three protections out - the vault
  shown per session, the vault's proof, other vaults' folders -: exactly their four
  checks failed.

- **0.7.1** (2026-10-15) - the backup run, in a new package `packages/backup`; not
  reachable from the plugin yet (that comes with the relay, 0.7.2, and the settings,
  0.7.3). A device grants a backup server one vault (`Session.makeBackupGrant`: a
  backup key and the vault's keys); a run fetches what changed into an encrypted cache,
  decides from the index what the backup holds - the vault, the trash, the settings
  without contacts -, lays the notes and canvases out in a RAM disk for restic and
  streams the attachments to it as a tar, per destination, checks the snapshots back,
  and brings the trusted copy level (details under "As built (0.7.1)" in
  `docs/PHASE6.md`). New `test:backup` (55, with a real restic 0.19.1; CI installs it):
  restored with restic and the system's tar, the vault is all there; a run without
  changes fetches nothing and makes no files snapshot; `restic diff` names exactly the
  notes that changed; a deleted note moves to the backup's trash; the trusted copy
  follows and waits when half the vault vanishes; a sync server restored from an old
  copy is noticed and its note backed up whole; a deleted backup key ends the backups.
  Checked by taking three protections out at once - restic killed before a failing
  stream ends, the trusted copy waiting, the frame compared at a partial fetch -: their
  checks failed (plus one that follows from the third), nothing else. `test:load` now
  compares the version of every package, not only the plugin's.

- **0.7.0** (2026-10-15) - the sync server's side of backups; nothing for the user to
  see yet. A **backup key** reads one vault: made by a signed-in device with the
  current password (`POST /account/backup-keys`), listed in the account bundle,
  deleted from a device (`/delete`), and ended with every other by a password change,
  a recovery and the account's removal. `POST /auth/backup` signs a backup server in
  with it (paced and guarded like a sign-in) and answers a token of scope `backup`,
  valid an hour: it reads the vault's index, settings, notes - its own and those
  shared into it - their sealed keys and the vault's blobs, and nothing else; every
  route that writes refuses it, and the key is looked up on every request, so deleting
  it ends its tokens at once. For fetching only what changed: `GET /backup/rooms` (the
  vault's rooms with a tag that changes with the log, from the metadata and the log's
  size - no log loaded) and `GET /log/:room?from=<seq>` (the frames from that seq on,
  that frame included, while it is still there; the whole log otherwise). `/auth/config`
  names the feature `backup`; `user list` counts backup keys. `test:rooms` 268 (32
  new). Checked by taking the protections out: without the vault check on reading
  routes, and without a password change ending the keys, exactly their checks failed.

## 0.6 - recovery codes and two-factor sign-in (from 2026-10-12, spec `docs/PHASE5.md`)

- **0.6.8** (2026-10-14) - an open settings tab shows what changed on another device,
  without a restart. Asked by the user: 2FA turned off on one device still showed as
  on elsewhere, and so did every setting of all devices. Those settings were applied
  live all along (they are a synced document); only the tab was not drawn again - now
  it is, on every change from elsewhere (`AccountSettings.onChange(…, remote)`). The
  account's state - 2FA, the recovery code - lives on the server: it now tells the
  account's devices (`account-changed`) when 2FA is turned off or a recovery code
  made or deleted, and a device asks again on reconnecting and whenever the tab
  opens (`refreshAccount`). A field being typed in is not rebuilt under the cursor:
  the tab waits until it loses the focus. Turning 2FA on, a password change and a
  recovery sign the other devices out, as before. Server and plugin both change; an
  older plugin ignores the notice. `test:rooms` 236, `test:account` 50, `test:merge`
  150. Checked by putting the bug back: without the server's notice, the two new
  checks in `test:rooms` and the two in `test:account` failed, and nothing else.

- **0.6.7** (2026-10-14) - every button that waits for the server or the disk greys
  out and spins the moment it is clicked, and takes no second click meanwhile
  (`busy`, `src/busy.ts`; `.connect-busy` in `styles.css`). Asked by the user: clicks
  in the settings often showed nothing for seconds. The settings (sign in, create,
  recover, sign out, switch vault, contacts, check the server, download, copy log),
  the password, recovery-code and 2FA dialogs - Enter spins the button it stands
  for - and sharing, access, incoming shares, the trash, backups, version history and
  "Compare versions". `test:merge` 149. Seen only in tests with a stand-in button;
  how it looks is for a device.

- **0.6.6** (2026-10-14) - turning two-factor sign-in off takes the password alone.
  Asked by the user: it is what someone does whose phone is gone while a device is
  still signed in, and the code added no security - device and password already make
  a new recovery code, and a recovery with it turns 2FA off. Server and plugin both
  change: `/account/totp/off` ignores a code, the dialog is the password prompt, and
  a plugin talking to an older server that still wants a code says to update it.
  `test:rooms` 233, `test:account` 48. With the 0.6.5 server code, the new steps of
  both suites failed.

- **0.6.5** (2026-10-13) - the cause of the conflict markers the user saw (invariant
  26). The user had typed on one device; on the other the note was only open, and no
  third device was online. That other computer had loaded 0.6.3 at 19:59:47 and was
  unloaded 12 s later without having connected: its start was still waiting, went on
  after the unload and built a whole second copy of the plugin - connection, store,
  documents - with no editor and a log already closed. That copy wrote the file on
  every change from the typing device and took Obsidian's saves of the editor of the
  live copy, a few keystrokes behind, for edits made there: two merges, nested
  conflict markers, and no merge in any log file. It was the third client in
  `3 present` - one that renewed its presence in all three shared notes at the same
  moment, never with a caret. 0.6.4's fix covers a rebinding editor, not this, since
  that copy never had an editor. Now every stop bumps a run number (`syncRun`), a
  start checks it after every wait and builds nothing once it moved, and an unloaded
  plugin never starts again (`onLayoutReady` calls it back too). A stop during
  `store.start()` no longer leaves `started` set for the next start. `test:load` 14.
  Checked by putting the bug back: with the 0.6.4 `main.ts`, the start went on after
  the unload and built a socket, and both new checks failed.

- **0.6.4** (2026-10-13) - conflict markers on a device nobody typed on, and keystrokes
  lost while an editor bound again (invariant 25). Reported by the user: two devices
  online, fast typing on one, and the note came out with nested `<<<<<<<` blocks.
  When an editor binds again while someone types elsewhere - the note shared or
  unshared, its access changed, the editor letting go - the file Obsidian last saved
  lags the document by a few keystrokes, and so does the editor. Both were taken for
  edits made on that device and merged three ways against an older base, which saw
  both sides change the same line. Now a text the document already held is an older
  copy, never an edit (`DocStore.heldBefore`: fingerprints of every text a note with
  an editor had), and a save the document went past counts as an agreement. An editor
  binding again compares itself with what it and the document said when it let go
  (`released`), and the file stays Obsidian's meanwhile (`EditorSync.rebinding`):
  writing it made Obsidian reload the editor, and whatever was typed in between was
  gone. The log: a note or file kept in two versions is an error, "Copy log" puts
  errors and warnings first, presence and carets are logged only when they change, an
  editor binding again is logged, and a signed-out device's file transfers no longer
  log an error with a stack. "Detailed logging" is a setting of its own, apart from
  "Log". `test:vault` 230, `test:merge` 145. Checked by putting the bug back: with the
  0.6.3 sources, the three new checks of A typing while the note is shared and
  unshared and B's editor binds again failed (conflict markers, characters lost), and
  nothing else. Neither of the user's two logs shows the merge that happened; the
  third client present in the note turned out to be a second copy of the plugin
  (0.6.5).

- **0.6.3** (2026-10-12) - a recovery can keep two-factor sign-in. Asked by the user
  after trying 0.6.2: a forgotten password meant a new entry in the authenticator app.
  `/auth/recover` now says whether the account has 2FA, and the plugin asks
  (`askKeepTotp`): a current code from the app keeps it with the same secret,
  "Turn it off" does what 0.6.2 did, closing cancels the recovery. The code travels
  with `/auth/recover/commit` (`totpCode`). It is checked like a sign-in code: its
  step is spent, and a wrong one counts against the account and changes nothing,
  so the recovery code is not spent and the plugin asks again. Once codes are
  blocked, the dialog offers only to turn it off. A 0.6.2 plugin sends no code and
  gets the old behaviour. `test:rooms` 233, `test:account` 46. Checked by putting
  the bug back: with the recovery always turning 2FA off, the 12 new checks in
  `test:rooms` and 5 in `test:account` failed, and nothing else.

- **0.6.2** (2026-10-12) - two-factor sign-in with TOTP, optional per account. The
  settings turn it on in three steps (`TotpSetupModal`): the password, checked on the
  device against its master key; whether the recovery code is at hand, offering a
  new one (or making the first); then a QR code (`qrcode-generator` 2.0.4, drawn as
  an SVG of its own, dark on light), an `otpauth://` link for a phone running
  Obsidian, the key to type, and a first code checked on the device before the
  server is asked. Turning it on signs out every other device. Signing in is two
  steps: the right password answers `403` with a challenge token of scope `2fa`
  (5 minutes), `/auth/login/totp` takes it with the code (`askTotpCode`). A used
  time step is spent; five wrong codes block codes for that account for 15 minutes,
  on top of the address throttle. Off with password and a current code, by a
  recovery (which offers to turn it on again), or by the admin
  (`obsidian-connect user 2fa-off <accountId>`); `user list` shows `2fa`. A 0.5 or
  0.6.0/0.6.1 plugin signing in to such an account shows a message to update.
  `test:merge` 142 (RFC 6238 vectors, RFC 4648 key, the link), `test:rooms` 220,
  `test:account` 40. Checked by putting the bug back: without `lastStep` the server
  took a code twice - four checks failed.

- **0.6.1** (2026-10-12) - the recovery code. Every new account gets one, shown once
  (`RecoveryCodeModal`: copy, "I have written it down"); the settings show whether
  the account has one and make a new one or delete it, asking for the password
  (`PasswordPromptModal`). "Use a recovery code…" on the sign-in screen opens the
  account with the code alone and sets a new name and password; the code is spent,
  the new one shown, every other device signed out. 30 characters in six groups,
  128 random bits and a 22-bit check, so a typo is caught on the device
  (`encodeRecoveryCode`); the server finds the account by the hash of a key from
  it (`recoveries` in `accounts.json`) and keeps a second wrapping of private key
  and account secret, which only the code opens. Every new wrapping is checked to
  open again before it is sent. `user list` shows which accounts have a code.
  `test:merge` 138, `test:rooms` 190, `test:account` 27.

- **0.6.0** (2026-10-12) - a password change signs out every other device on the
  server, not only the honest ones. Every account has a session generation, every
  token carries it (`gen`; tokens from before count as 0, so the update signs
  nobody out), and a token of an older generation is refused by every route, the
  refresh and the socket upgrade. The server closes the account's open sockets with
  `4401` (`CLOSE_SIGNED_OUT`); a stale or invalid token at the upgrade is closed the
  same way rather than refused, which a browser WebSocket would only retry forever.
  The plugin asks the server on `4401` (`Session.stillSignedIn`) and either carries on
  with its token or stops and says to sign in again; files and unsent edits stay. A
  removed account's devices are closed the same way instead of seeing every note of
  theirs revoked. New suite `test:account` (in-process server), `test:rooms` 165.
  Checked by putting the bug back: without waiting for its own password change
  (`Session.moving`), the device that changed the password read the server closing
  its socket as being signed out and signed itself out, 3 of 3 runs.

## 0.5 - attachments (2026-10-10 to 12, spec `docs/PHASE4.md`)

- **0.5.7** (2026-10-12) - the plugin's items in every file menu sit in a section of
  their own under a label with the plugin's name (`MENU_SECTION`, `setIsLabel`;
  submenus are not public API). Clicking the cloud opens the same menu, plus the
  trash and incoming shares. The cloud shows for attachments too
  (`AttachmentStore.fileState`; `local` for a file the server does not take). Beside
  it a mark for a shared note - a lock when only to read - and a lock in the header
  of every view of a read-only note, for phones (`markReadOnlyViews`). "Earlier
  versions" became "Version history", one command for notes and files. `test:vault`
  224.
- **0.5.6** (2026-10-11) - the share dialog says when the person has the note
  already, starts from their access and reads "Share again": sharing again is how
  the server changes their access, and the default "Can edit" turned a reader into
  an editor without a word.
- **0.5.5** (2026-10-11) - "Also share the notes it links to" (`share/LinkedNotes.ts`):
  the notes a note reaches through links, listed with the reason when one cannot go
  along, shared once with the same choices, landing below the share folder at their
  link's path (the sealed title carries folders; `DocStore.freePath`). A note the
  person has already is skipped. Incoming shares are taken one pass at a time, one
  notice for several; notices name contacts instead of account ids. Checked by
  putting the bug back: a title's folders flattened (`Shared/Ideas Roadmap.md`) and a
  note the person had shared again (their access overwritten) - four checks failed.
- **0.5.4** (2026-10-11) - shared notes carry their files, both ways, by the owner's
  choice per note (`share/SharedFiles.ts`), copied into each account's own store,
  landing in `<share folder>/Attachments/`; deleting a received file leaves it for
  good. Fixed on the way: compaction up to exactly a device's last frame was taken
  for a server restored from a backup, so every note untouched for longer than the
  retention would have been held and asked about (from about 2026-10-18 on).
  Checked by putting the bug back (B held every old note). The shared files'
  conflict and lineage paths are covered but were not each checked with the bug back.
- **0.5.3** (2026-10-11) - the trash in every folder's menu and in the settings; a
  note's version history renders each version, pictures deleted since shown from
  the trash with a Restore button.
- **0.5.2** (2026-10-11) - the trash and earlier versions of files, a preview for
  images, restore and save as a copy, cleaning up the server's blobs in the trash
  pass (10-minute grace on the server), the account's usage in the settings. Checked
  by putting the bug back: a clean-up that forgets what the server kept (trash entry
  lost) and one that purges content a live file needs (the server lost the scan).
- **0.5.1** (2026-10-10) - canvas card names that never left the device, and a
  conflict copy without the latest save: the base recorded the stat after the
  upload, and a conflict overwrote a file without checking it still held what was
  read (invariant 23). Events always read now, a scan every minute catches missed
  events, a view saving over another device's version keeps that version as a
  second file. All five old behaviours put back at once: each of the five new checks
  failed, nothing else.
- **0.5.0** (2026-10-10) - attachments between one's own devices: blobs encrypted in
  chunks, the server's blob store, `AttachmentStore`, conflicts as two files, the
  download limit, self-healing; a note renamed to another extension no longer comes
  back. Checked by putting the bug back: two racing writes of one attachment without
  the lineage rule (one version lost - invariant 24), healing only on start, a note
  renamed to `.txt` (pulled back in).

## 0.4 - the first device run (2026-09-27 to 10-10)

- **0.4.2** - another device's rename is applied with `vault.rename` (invariant 22):
  `fileManager.renameFile` rewrote links a second time (`[[RenamedRenamed]]`).
  Reproduced in `test:vault` by holding back both devices' note changes; fails with
  the old code.
- **0.4.1** - carets only of other people: the owner is told when the last
  participant leaves, and the awareness state names the account, not the name.
- **0.4.0** - "Compare versions" for notes kept in two versions; a log file per day;
  the note cloud; sharing in the note menus; friend codes listed and deletable;
  account screens; show-password eye; carets redrawn robustly. Version numbers
  introduced. A bundle built during a `git stash` check shipped old code;
  `test:load` now fails when a source is newer than `main.js`.

## Before version numbers

- **Phase 3** (2026-09-24 to 26, `docs/PHASE3.md`) - surviving a server that lost or
  rolled back data, accounts without names, contacts by one-time code, forking a
  share with its history, removing accounts, the trash; Docker image built by CI.
- **Phase 2** (2026-09-23, `docs/PHASE2.md`) - accounts, end-to-end encryption,
  sharing by person, Docker; fixes from the first device run of Phase 1.
- **Phase 1** (2026-09-18 to 22) - vault-wide CRDT sync, multiplexed transport, file
  bridge, three-way reconcile with backups, vault index, history. Found the
  ViewPlugin CodeMirror silently deactivated (invariant 6) and the text doubling
  between devices (invariants 7-9).
