# Progress

_Last updated: 2026-12-30 · **1.2.0 is released** (tagged `1.2.0`): the operator's backup of the whole sync server, merging a
canvas, and every patch since 1.1.1. 1.0.0 was released on 2026-12-05, 1.1.0 - sharing through a link - on 2026-12-15, 1.1.1 the
same day, as 1.1.0's two errors in the directory's review had taken the plugin out of it. Bugs found from now on are fixed as they
come (the user). A release is made from a minor version alone (the user, 2026-12-06; 1.1.1 their exception): the next is 1.3.0,
after its audit (`audit-22..HEAD`). The audits before 1.2.0 were the twelfth to the twenty-second (`docs/AUDIT12.md` to
`docs/AUDIT22.md`); what the last one left, five low findings and three older things, comes in a patch._

## Where we are

Monorepo (`npm` workspaces): `packages/shared`, `packages/server`, `packages/plugin`,
`packages/backup`, `packages/web`. **Read `CLAUDE.md` first.** It has:
- 38 invariants, each from a real bug or a risk the user named;
- the architecture;
- the roadmap;
- the conventions: a branch per milestone, push after every commit, a version for every change
  the user installs.

Designs: `docs/PHASE2.md` (keys, sharing), `docs/PHASE3.md` (accounts without names, contacts,
forks, trash, surviving the server), `docs/PHASE4.md` (attachments), `docs/PHASE5.md` (recovery
codes, 2FA), `docs/PHASE6.md` (the backup server), `docs/PHASE7.md` (shared folders),
`docs/TIMEMACHINE.md` (the Time Machine), `docs/PHASE8.md` (0.9), `docs/PHASE9.md` (1.1: sharing through a link),
`docs/MOVES.md` (moves nobody saw), `docs/SERVERBACKUP.md` (the whole server backed up). The audits are in
`docs/AUDIT.md` to `docs/AUDIT22.md` (`audit-22` the last before 1.2.0); how the next one is briefed, `docs/AUDIT-BRIEF.md`. Running them: `docs/SERVER.md`, `docs/BACKUP.md`. Every version and how its
fixes were verified: `docs/CHANGELOG.md`.

### How 1.0.0 came about: the device run

The roadmap's last step before 1.0.0 is "all of the above done and verified on devices"
(CLAUDE.md, Conventions). Everything planned for 1.0.0 is built:
- **0.8** - shared folders, the small fixes, the Time Machine.
- **0.9** - built and audited from 2026-11-03 to 2026-11-12 (CHANGELOG):
  - signing: keys sealed only to pinned contacts (0.9.0), signed sealed keys and frames (0.9.3,
    0.9.4);
  - durable writes on the server (0.9.1);
  - every note live (0.9.2);
  - a clean slate (0.9.5);
  - *Replace all keys* (0.9.6);
  - the name Mycel (0.9.7);
  - the security audit and its residual risks (0.9.8, 0.9.9, `docs/AUDIT.md`);
  - the setup wizard (0.9.9);
  - CI races, link claims, the benchmark's findings and the code review's proposals (0.9.10 to
    0.9.18).

**The fresh start** came on 2026-11-13. Nothing written before 0.9.5 is read, and nothing named
before 0.9.7 is found. The steps are below, kept for a device or host set up later. Since then
the user runs the new setup and reports back. Each finding or wish was a version of its own:

| Version | Date | What |
|---|---|---|
| 0.9.19 | 11-13 | The user's design: a device new to a vault on the server compares first and asks - merge both, take the server's version, or not now (invariant 34). |
| 0.9.20 | 11-13 | Found on the first device of the fresh start: the copy before connecting was refused by the gate. |
| 0.9.21 | 11-17 | Found by the user: the Time Machine's *Abort* hung. |
| 0.9.22 | 11-17 | The user's wishes: the joining window says what merging does, and merged notes are marked in the explorer. |
| 0.9.23 | 11-18 | The user's design: "Compare versions" as git's merge tools. |
| 0.9.24 | 11-21 | The user's decisions: a vault can be deleted on the server (invariant 35). |
| 0.9.25 | 11-21 | The CLI takes the vault's id alone. |
| 0.9.26 | 11-21 | The user's design: both versions line beside line, and the setup guide's live comparison. |
| 0.9.27 | 11-24 | Found by the user: a rollback from the Time Machine failed on Windows (EPERM while removing the copies). |
| 0.9.28 | 11-25 | Found by the user, the cause found with them: Google Drive made every folder of a vault read-only, Windows refused to remove them, and the start, opening and leaving the Time Machine waited a minute each; the Time Machine took its own lock for another device's. |
| 0.9.29 | 11-26 | The user's findings and decisions: notes to compare on every device, no conflict markers, the Time Machine's marks, resetting a device's sync, one Obsidian vault per vault of the server, a device's name, the status bar's count, the vault's rows under All devices. |
| 0.9.30 | 11-26 | Found by the user: the reset waited and failed half done (the local history held its database open). Their decision: *Disconnect this vault* - signed out, nothing of the sync left on the device - instead of the reset. |
| 0.9.31 | 11-27 | Found by the user: a note one side only added to was not always listed to compare (one open in an editor while its device joined). Their decision: a range of lines in "Compare versions", across what both have. |
| 0.9.32 | 11-27 | Found by the user: the range worked but was unintuitive. Their design: lines dragged in "Compare versions", as cards on a board - anywhere in the middle, several at once. |
| 0.9.33 | 11-27 | The user's findings around a rollback and a restore, *Overwrite the server with this vault* (their wish of 11-13), and the second audit: 3 critical, 5 high, 12 medium, 10 low findings, fixed (`docs/AUDIT2.md`). |
| 0.9.34 | 11-29 | The user: what the second audit left, closed for a clean 1.0 - heavy reads queued, a signed notice of replaced keys, more unreadable holding the retention, names a case apart, the backup server's smaller points, Docker hardened; three points accepted with their reason (`docs/AUDIT2.md`). |
| 0.9.35 | 11-29 | The third audit, on what 0.9.33 and 0.9.34 changed: 4 high, 3 medium, 9 low findings, all fixed on the user's word (`docs/AUDIT3.md`) - among them honest changes dropped after a compaction (H1), whose fix reads such logs again once. |
| 0.9.36 | 11-29 | The fourth audit, on the fixes of 0.9.35: 1 high, 2 medium, 2 low, all fixed (`docs/AUDIT4.md`) - *Replace all keys* stopped for good by a note that ever left a shared folder (H1), a found note's room going to the folder's owner (M1), a renewed contact missing the replacement's epoch (M2). |
| 0.9.37 | 11-29 | The fifth audit, on the fixes of 0.9.36: 1 high, 1 medium, 2 low, all fixed (`docs/AUDIT5.md`) - *Replace all keys* sealing a private note's keys to a folder member once the server withheld the index (H1, a regression of 0.9.36), renewals sealing whatever epochs the server listed (M1). |
| 0.9.38 | 11-29 | The sixth audit, on the fixes of 0.9.37: 1 high, 2 medium, 4 low, all fixed (`docs/AUDIT6.md`) - *Replace all keys* trusting an earlier state of the account's records the server handed over (H1), a revocation lost to a catch-up (M2), a damaged frame stopping all sync (L3). |
| 0.9.39 | 11-30 | The seventh and last audit, narrowed to ordinary use: 1 high, 1 medium, 3 low, all fixed (`docs/AUDIT7.md`) - a folder's notes written under the key of a revoked member once the server was restored (H1); the audit loop before 1.0.0 ends. |
| 0.9.40 | 12-01 | The user's findings and design: a vault deleted on the server is offered back on a card at the top of Account until its data is gone, the device looking signed out meanwhile; the log shown in the settings; the move-in window saying where *Move it back* puts a note. |
| 0.9.41 | 12-04 | Found by the user, the cause read from both test vaults' logs: a shared note's red cloud came from *Replace all keys*, not from deleting the vault. Contacts not connected are marked on both sides with *New friend code*; their notes' cloud is orange; a note whose owner deleted the vault says so until it ends; a network gone is noticed within ten seconds (a ping). |
| 0.9.42 | 12-04 | The user: a field of its own at a contact not connected, for their code - only theirs taken there. |
| 0.9.43 | 12-04 | The user: such a contact, why and both ways to connect again in one card - in rows of their own they read as two. |
| 0.9.44 | 12-05 | The eighth audit, the one before 1.0.0, on everything since the seventh: nothing one attacker can use alone; 3 medium findings in ordinary use and 3 low, fixed (`docs/AUDIT8.md`) - a note moved into a folder after a restore written under a revoked member's key (M1), a refused removal stopping a folder (M2), a network change while catching up asking whether the server lost data (M3). |
| 0.9.45 | 12-05 | The ninth audit, of 0.9.44's fixes: every fix holds; 1 medium, caused by 0.9.44 - a contact whose key replacement never arrived could not be connected again (M1) - and 4 low, fixed (`docs/AUDIT9.md`); the server keeps every word of a replacement, and a code with new keys asks. |
| 0.9.46 | 12-05 | The tenth audit, of 0.9.45's fixes: nothing above low - five low findings fixed without another round (`docs/AUDIT10.md`); the rounds before 1.0.0 end. |
| 1.0.0 | 12-05 | The first release: a README for users with the warnings and the disclosures Obsidian requires, the developer docs in `docs/DEVELOPMENT.md`, styles from the stylesheet. |
| 1.0.1 | 12-06 | What the community directory's review found: no style elements (a constructed stylesheet for the explorer's marks), Obsidian 1.8.7 or newer, the server's fastify and ws past their advisories, its warnings in the plugin's code. |
| 1.0.2 | 12-06 | Not released: the window's timers and Obsidian's element helpers in the plugin; releases from minor versions only, the images `edge` from `main` and `latest` from a release. |
| 1.0.3 | 12-06 | 1.1, stage 1 (`docs/PHASE9.md`): a note shared through a link and read in a browser without an account - *Share via link…*, the server's links behind `MYCEL_LINKS=on`, the page in `packages/web`. |
| 1.0.4 | 12-07 | 1.1, stage 2: a link that may edit - typing on the page, signed with the owner's certificate; the guest's name and carets both ways; the links in "Who has access"; an expired link revoked by the owner's devices. |
| 1.0.5 | 12-08 | A new device's files counted in its first window (the server's file limit asked for before the comparison, and on every connection), the limit shown in the settings, and *Check a code…* for a recovery code, which spends nothing. |
| 1.0.6 | 12-08 | The files too large for the server listed under This device, with their sizes. |
| 1.0.7 | 12-08 | Moves nobody saw (`docs/MOVES.md`): a note or file moved while Mycel was not running found by name at every start, held, and asked about - kept here or at the server's place, deleted, or brought back; pairs in the joining window; both last changes shown everywhere. |
| 1.0.8 | 12-09 | Excluded notes and files listed under This device too, folded per exclusion. |
| 1.0.9 | 12-10 | Found by the user on an iPad (1.0.1), the cause confirmed with them: the system closed the device's databases while the joining window waited two days, and the device never joined. A lost database is noticed, the sync started anew or a window says to restart Obsidian; a choice carried on keeps its moved pairs; a failed start names its reason. |
| 1.1.8 | 12-20 | A file Android reports as empty is no edit (invariant 37): every write checked in the gate and a file left empty written again, a file someone else wrote new that reads as empty held until it reads whole, or the person says it is meant to be; every suite meets the fault. A phone holds 50 notes open, not 500. |
| 1.1.9 | 12-24 | The settings drawn by Obsidian: an overview with a page per former tab, its cards, navigation and search. Needs Obsidian 1.13.1. |
| 1.2.0 | 12-30 | The third release: the operator's backup of the whole sync server, a canvas merged, and every patch since 1.1.1. Needs Obsidian 1.13.1. |
| 1.1.13 to 1.1.24 | 12-29 to 12-30 | The twelfth to the twenty-second audit and their fixes, a version per round (`docs/CHANGELOG.md`); the user ended the rounds with the twenty-second. |
| 1.1.12 | 12-28 | A canvas sent 0.2 s after Obsidian saved it instead of 2 s, and two devices drawing on it at the same time end as one canvas: merged against the last version both were made from, the later change by when it was saved. And a bug of every version released so far: a note renamed while another device was off came back at its old place, on all of them. |
| 1.1.11 | 12-25 | Both servers touch files only through fsguard, one layer (`shared/node/files.ts`) and each folder opened for no more than it needs; the plugin unchanged. |
| 1.1.10 | 12-24 | Every device holds 20 notes open, the setting for it gone; a note something works with is not let go; the recovery code in a card of its own. |
| 1.1.7 | 12-20 | Found setting up an Android phone: the copy before connecting writes a file again that Android reports empty right after it was made; the joining window counts what the moves said; the setup guide's fields and the buttons for all moves fit a phone. A reader meeting two writers' merges of a shared canvas one after the other merges instead of keeping two files. |
| 1.1.6 | 12-19 | A canvas of a shared note or folder merged too, against the version both were made from; the merge goes back into the list from whoever may write. Writes to a share's list lost to one made at the same moment are made again. |
| 1.1.5 | 12-19 | Lines added at the same place on both sides are a conflict in the notes' merge - two lines, one under the other, "Compare versions" and a mark in the Time Machine -, no longer one line (`XY`) and no conflict. |
| 1.1.4 | 12-19 | A canvas changed on two devices merged card by card against the version both agreed on, by the user's rules, instead of kept twice. |
| 1.1.3 | 12-19 | The backups checked, asked for by the user: a part of each repository read in full every week, in turn, the share set by the user; the decrypted copy hashed while written and read again from the disk; a *Checks* card in *Backups*; a whole server's data looked at after every run, `mycel-backup server-check`; a log per vault and server on the backup server. |
| 1.1.2 | 12-16 | The operator's backup, asked for by the user: a backup server backs up the whole sync server as it lies there, connected with an invitation as a vault is, and the whole server is restored from it (`docs/SERVERBACKUP.md`, `test:server-backup`). |
| 1.1.1 | 12-15 | The two errors the directory's review found in 1.1.0 - a style set from code in "Compare versions", a `<link>` made on the link's page -, which the local review missed: the directory runs older, stricter rules, and the local review runs them too now. Released as an exception, the directory's preview scan clean. |
| 1.1.0 | 12-15 | The second release, asked for by the user: the links of 1.1 and every patch since 1.0.1. The installers are fetched from the release's tag (the user's choice), a release carries the three plugin files alone, attested. |
| 1.0.21 | 12-14 | The eleventh audit, before 1.1.0 (asked for by the user): one medium finding - *Replace all keys* left the links' records, and the devices sealed to a link the server listed again - and one low - a link whose time ran out was sealed keys until revoked -, both fixed; CI's token reads only. |
| 1.0.20 | 12-14 | Asked for by the user, with the warnings the directory showed for 1.0.1: Obsidian's review runs here first (`npm run lint:obsidian`, in CI), and what it found is fixed - an error the newer rules raise in the merge window, `setWarning`, a command naming the plugin, the servers' console and timers, the link page's `:has()`; what stays is accepted with its reason. |
| 1.0.19 | 12-14 | Found by the user, the cause pinned down with their stack trace: the Shared tab froze Obsidian - a row returned from a promise's callback, and Obsidian's components are thenables; a check in CI finds that anywhere. Asked for by them: brackets pair on a link's page. |
| 1.0.18 | 12-13 | Asked for by the user: a tab *Shared* in the settings lists every note and folder of the vault that is shared - the user's own with who has them, people and links, then what others share with them -, each with *Access…*. |
| 1.0.17 | 12-13 | Asked for by the user: a link's page renders a note as Obsidian does - live preview, source and reading view in a three-dots menu, formulas through KaTeX as MathML, links between a folder's notes; the shares of the browser in an explorer at the left instead of a page of their own; room above the first line for a caret's name; a guest sees the owner's caret at once. |
| 1.0.16 | 12-11 | Found by the user on a link's page: the owner's caret is sent again in a note unshared and shared again (a link revoked, another made); the page says it was updated only when it runs an older build; download and print in a menu at the bar's top right; the guest's own caret no longer black on the dark page. |
| 1.0.15 | 12-11 | A note emptied on another device keeps a copy of its text on every device it reaches, live or coming back - before, a device that was away kept one or not by timing alone (a CI run caught it). |
| 1.0.14 | 12-11 | One share window: the contacts as tiles in their carets' colour, several picked at once; the links as "Anyone with the link" below them, *Share via link…* gone from the menus; the folder's window alike. |
| 1.0.13 | 12-11 | The sync starts once the recovery code's window is closed (the vault's window opened over it); a link at a plain http:// address says it needs https, and the link window and the installer warn of one; the card of a vault deleted on another server names that server. |
| 1.0.12 | 12-10 | The installers ask which version to run (*stable*, *newest* - `MYCEL_TAG`, `MYCEL_BACKUP_TAG`), and run again they bring a `.env` up to date: only what it lacks is asked and added. A release's notes list the server settings new since the one before. |
| 1.0.11 | 12-10 | 1.1, stage 5: *Download as Markdown* and *Print / save as PDF* on a link's page, with a print stylesheet; the installer asks about links; the README and `docs/SERVER.md` say what links do and what they cannot protect against. |
| 1.0.10 | 12-10 | 1.1, stages 3 and 4: a shared folder through a link - made and revoked like a note's, listed in the folder's access window; the page's tree, creating, renaming and moving notes; pictures in notes and folders, read-only; the page offline - rooms kept in the browser, opened without a network, a banner, a server restored, an ended link's unsent changes as Markdown. |

**Next** (what came before it is in `docs/CHANGELOG.md`):
1. A patch: the five low findings of the last audit and the three older things seen on its way (`docs/AUDIT22.md`), and what
   1.2.0 showed in Obsidian itself (2026-12-31), none of it losing or giving away anything:
   - a shared *folder*'s notes keep the links they held unnamed (`LinkClaims.claimAll` runs for a note shared on its own, not in
     `Folders.share` nor for a note moved in): the other person sees no mark, and such a link opens their own note of that name;
   - a second device logs "a shared folder names …, a note of this vault that is not in it" as an error whenever the folder's
     document arrives before the vault index;
   - the notice that nothing syncs until one chooses how the vault joins stays after the device joined;
   - the link's page draws another guest's selection grey: its colour is a `style` attribute, which the page's policy refuses;
   - on an update of the plugin the new instance does not wait for the old one to have written its state.
2. The phone with the user's large vault, and what "Still to try on devices" names.
3. What the user finds is fixed as patches.

Left since the audits before 1.0.0 (`docs/AUDIT7.md`, known and left): a member who leaves on their own keeps their role in
the owner's record; `renewFor` never rotates a note in a folder the person is not a member of; the "not connected" mark for
one's own replacement trusts the server's time (display only).

### Confirmed on devices

**Before the fresh start:**
- Account, sign-in, 2FA and recovery code; note sync, sharing and live editing; attachments with
  conflict copies; trash and version history; linked notes (0.6.8, 2026-10-14).
- The backup server (0.7.19, 2026-10-21): connecting with an invitation; a task with the
  repository on the backup server and the decrypted copy; backups by hand and on schedule; the day
  buttons and the time; the guard holding the copy with its window.
- Sharing a folder, its explorer mark, files coming along (0.8.8, 2026-10-24/25); carets with
  0.8.9.
- The Time Machine (0.8.15, 2026-11-02): the lock, a restore at once, a folder's rollback and
  undoing it, the explorer's guard and links, a dense timeline. 0.8.16 was tried the next day
  without findings.

**In this run:**
- "Compare versions" of 0.9.26: the user called it much better, and a note merged with it went
  well (2026-11-24).
- 0.9.24's deletion through the CLI was tried; the question it raised became 0.9.25.
- *Disconnect this vault* of 0.9.30 "seems to work well" (2026-11-27), and a note merged on
  meeting again was put together in "Compare versions" - which found what became 0.9.31.
- The range of lines of 0.9.31 worked with Shift-click (2026-11-27), but was unintuitive and
  hard to follow - which became 0.9.32.
- Lines dragged in "Compare versions" of 0.9.32 "really looks very good now"
  (2026-11-27); two cosmetic findings became part of 0.9.33.
- A rollback and a restore from the Time Machine on the PC (0.9.32, 2026-11-27) - the three
  findings around them (the window without a backup server, a mark beside the same state, undo
  not saying where it goes) became part of 0.9.33. *Disconnect this vault* and *Replace all keys*
  tried too (2026-11-27), and shared notes and folders with a second account long before.
- 2026-12-01, with 0.9.39 on every device and the servers updated:
  - the first start after updating, and a name a case apart on Windows (`plan.md` beside `Plan.md`);
  - a note moved into a shared folder through the explorer, asked about - the window should say where *Move it back*
    puts it, which became part of 0.9.40;
  - the joining window on real vaults - every choice, *Overwrite the server with this vault* too, and its copy;
  - "Backed up on this device"; notes to compare, on both devices;
  - Obsidian restarted while the Time Machine showed the past: back to now, the lock lifted, as meant;
  - everything with a second account: the friend code, notes shared with their files, links, someone else's link,
    carets, a writer made a reader and back, a contact told of *Replace all keys*;
  - the sync behind Nginx Proxy Manager with `MYCEL_TRUST_PROXY` (the Pi has an SSD: the push time on an SD card is
    moot).
  - Obsidian closed during a disconnect cannot be provoked by hand; `test:load` carries it on.
  - Found: once closed, nothing led back to the window of a vault deleted on the server, and the device stayed signed
    in while nothing synced - the user's design became 0.9.40, with the log shown in the settings, their wish.
- 2026-12-04, with 0.9.40: the card of a deleted vault, the log in the settings and the move-in window's text work; *Take
  it back* from the card synced again. Found: a shared note's cloud turned red with nothing saying why - *Replace all keys*
  five minutes before the deletion, its contact waiting for a new friend code (both test vaults' logs, read with the
  user's leave); the contact listed as ever, as if connected; the plugin slow to notice the internet gone. All three
  became 0.9.41, with the user's decision that a share goes on for the others while its owner's vault can be taken back.
- 2026-12-04, with 0.9.41 and the server updated: the ping answered, no connection given up wrongly; the guest's
  *New friend code*, entered on the owner's side, connected the two again (the guest's unsent line went out). Two lines
  written on both sides meanwhile came out one under the other, as each side had written its own line - as meant.
  The field for new contacts read as making a second one: a field at the contact became 0.9.42.
- 2026-12-04, with 0.9.42: *Connect* with the contact's code in its own field works as meant ("everything works as it should"); the contact and its row read as two separate cards - one card became 0.9.43.

- 2026-12-24, on the user's test servers (a Raspberry Pi, both images `edge` at 1.1.8), by `npm run e2e:server-backup`:
  the whole server's backup, 26 checks - connected with an invitation (a wrong one refused), the first backup by itself,
  one with nothing changed, the settings, `backup status`, `server-check`, a backup laid out and restored through
  `data/restore`, a new device getting every note and picture as backed up, a device that was further on bringing its later
  note back, the next backup going well. The user's own account on that server came through the restore byte for byte.

- 2026-12-28, on an Android phone with a much smaller test vault: the settings drawn by Obsidian look much better, nothing
  lags any more, and the user found nothing wrong. A large vault on that phone has not been tried again since.
- 2026-12-29, 1.1.12 on two devices: two cards of one canvas moved at the same time ended as one canvas with both moves; a
  note renamed while Obsidian was closed on the other device was there once on both.

**1.2.0 in Obsidian itself** (2026-12-31, 1.16.2 and 1.13.4 on Windows, mock vaults, three devices of two accounts, the test
servers): the setup guide with a new account and with a second device; typing on both at once, renames with links, pictures,
folders moved and renamed by case alone; notes, files and a shared folder moved and deleted with Obsidian closed, and their
window; a canvas both draw on; contacts by code; a folder shared, both typing in it, a note moved in, deletes and renames by the
other person; a file a program holds open, deleted elsewhere; a backup on a backup server; a note's Time Machine with the other
device locked, and its restore; every page of the settings. What it found is in `docs/CHANGELOG.md`, 1.2.0. Not tried there: a
phone, iOS, macOS, and a large vault.

### Still to try on devices

What only a device can show (CLAUDE.md, Testing) and nobody has tried yet, newest first. A phone the user tries after
1.0.0, and the backup server's rarer paths they leave as they are for now (2026-12-01).
The user tries 1.0.6 to 1.0.8 on a temporary server of the newest image (`edge`) first, never their productive one
(2026-12-09). Their productive devices run only the release from the community directory (2026-12-10): 1.0.9 and the
stages of 1.1 are tried together, before the audit before 1.1.0, so 1.1.0 brings the fixes out soon.
- **1.1.21:** a PDF open in a program that holds it (Adobe's reader) deleted on another device: whether Obsidian says so when it
  cannot move it to the trash, as the fix assumes. The file should stay, with a notice after a minute or two, and go once closed.
- **1.1.20:** a folder renamed by its letters' case alone, `Notes` to `notes`: with Obsidian open and closed, on Windows and on a
  Mac or phone, whether the other device's folder gets the new name. Obsidian's own rename of a folder is assumed to do it.
- **1.1.18:** a shared folder moved in the explorer while Mycel is paused: the window's card about the folder, and *It is here
  now*, on a computer and on a phone.
- **1.1.12** (two cards moved at once and the renamed note: confirmed 2026-12-29)**:** whether the open canvas jumps, or
  drops a card being written in, when the other device's version is read into it. One card moved on two devices while
  both are offline: the later move stays, whichever comes back first.
- **1.1.11:** nothing on a device: the plugin is 1.1.10's. The servers' new images ran the whole server backup, end to end,
  on the test servers (2026-12-25, `e2e:server-backup`). Not tried: folders on a network share.
- **1.1.10:** with 20 notes held open: whether opening a note not opened for long is felt, on a phone above all; the
  recovery code's card.
- **1.1.9:** the settings, found good on a computer (2026-12-24) and on an Android phone (2026-12-28); in detail: the overview and its
  pages, the way back (the phone's own gesture too), a page redrawn while it is open (a contact added, a backup running)
  without jumping or losing what is typed, signing in and out from the Account page, Obsidian's search finding a row of
  This device. Whether the settings on Android still come up drawn in parts: Obsidian's own did as well, so that may be
  the WebView's trouble, not ours.
- **1.1.8:** on an Android phone with its vault on shared storage: joining a large vault, taking the server's version
  (the log says when a file was written again: "read as empty after it was written"); a picture pasted and a note made
  there reaching the other devices whole, or held with the notice until they read whole; the windows drawn whole now that
  a phone holds 20 notes open (1.1.10), not 500 - whether that was the WebView's trouble only the phone shows.
- **1.1.7:** on an Android phone: the setup guide's fields right under their names, with a border before they have the
  focus; the joining window upright - the buttons for all moves on lines of their own, the pairs folded when there are
  more than ten, the lists scrolling with the window -, its counts following each move said; the copy before
  connecting a large vault going through (the log says when a file had to be written again).
- **1.1.6:** a canvas in a shared folder, and one a shared note embeds, changed by two people at about the same time
  (one of them offline for a while, then both online with two devices each): one canvas with both changes for everyone,
  no `(conflict …)` file; a reader's own card stays with the reader, and the next version of the others is merged into it.
- **1.1.5:** a note with a line added at its end on another device while it was edited here outside Obsidian (another
  editor, or Obsidian with *Sync this vault* off) the same way, neither line followed by a break: both lines in the note,
  one under the other, a notice, "Compare versions" in its menu, a mark in the Time Machine.
- **1.1.4:** a canvas changed on two devices while one was offline - a card added on each, one card moved on both, the
  same card's text edited on both -: one canvas on both devices, both cards there, the later move, both lines in the card;
  the canvas open while the other device's change comes in; *Version history* of the canvas lists both versions.
- **1.1.3:** Settings → Mycel → *Backups*: the *Checks* card under the repository - when it held the vault, was checked
  and read in part, when the decrypted copy was written and read again -, red-edged once a check failed; the share in its
  dropdown, and the backup server going by it from its next run. On the backup server: `grep ERROR /data/logs/*.log`.
- **1.0.21:** a link made now opens and edits as before (*Share…* → "Anyone with the link"), on the edge server. What
  changed - links after *Replace all keys*, a link past its end (seven days at the shortest) - the suites cover.
- **1.0.20:** the buttons that delete or overwrite - *Sign out*, *Remove*, *Delete on the server…* - still look so (red),
  in "Compare versions" dragging lines shows the line where they go and the field written in grows as you type, the
  2FA QR code still shows, and the command palette lists *Mycel: Moved or deleted while not syncing…*. On a link's page:
  the bar on top and explorer and note beside each other as before, also in Firefox, and printing a note.
  (1.0.19's Shared tab and brackets: confirmed by the user, 2026-12-14.)
- **1.0.18:** Settings → Mycel → *Shared*: the notes and folders you share, with who can edit or read and each link's end;
  what others share with you below. *Open* a note, *Access…* - remove someone or revoke a link there, and the line
  changes once the window closes. On a phone too.
- **1.0.17:** on a link's page, with a plugin of 1.0.17 (the owner's device answers newcomers):
  - A note with headings, lists, tasks, a table, a callout, properties, a picture and formulas (`$x^2$`, `$$…$$`,
    `\mathbb{R}`): drawn as in Obsidian in the live preview, the marks where the cursor is; source and reading view
    from the three dots, the choice kept; on a phone too. A print as read.
  - In a shared folder, a `[[link]]` to another of its notes opens it.
  - The explorer at the left: the shares opened in this browser, a folder's notes below it, *Remove from this browser*
    behind "…"; on a phone the drawer.
  - A guest who may edit sees Obsidian's caret at once on opening, and its name whole on the first line.
- **1.0.16:** on a link's page, with a plugin of 1.0.16:
  - Revoke a note's link, make another, open it: the caret of Obsidian's editor shows on the page ("· owner"), without
    restarting Obsidian.
  - The menu with three lines at the top right: *Download as Markdown* and *Print / save as PDF* from it, on a desktop
    and a phone; on a folder's page once a note is open.
  - The own caret on the page in the dark scheme: light, not black.
  - After the server's image is updated, a link opened again says nothing about a new version; open while it is
    updated, it says "This page was updated on the server" once the browser finds the new build.
- **1.0.14:**
  - *Share…* on a note and *Share the folder…*: the tiles, their colours and initials, picking two and sharing with both,
    "Share again" for someone who has it, a contact whose keys changed greyed out; on a phone too.
  - "Anyone with the link" in the same window: *New link…*, *Copy*, the QR code, *Revoke*; a note in a shared folder
    pointing to the folder's link; the note's pictures following "Share its attachments".
- **1.0.13:**
  - An account made in the settings, on a server whose vault is empty: the recovery code's window alone; the vault's
    window only once it is closed.
  - A link made (*Share…*, "Anyone with the link", since 1.0.14) on a server reached at a plain `http://` address of the home network, without `MYCEL_PUBLIC_URL`:
    the window warns; the link opened shows "This link needs an https:// address". Through the reverse proxy's https
    address the link opens.
  - After a change of server, the card of the vault deleted on the server before names that server.
- **1.0.12:** the installers on a machine with Docker (the temporary server, say):
  - Fresh, *newest*: `docker compose ps` shows the image `mycel-server:edge`.
  - Run again with the same two commands: only the version asked, *stable* chosen, the server restarted on `latest`.
  - On a copy of the productive server's folder, or the productive server itself once 1.1.0 is out: run again, it asks
    about links (and their address) and the version, and adds three lines; nothing else in the `.env` changes.
  - The backup server's installer run again beside it.
- **1.0.11:** on a link's page, a note and a folder's note:
  - *Download as Markdown*: the file is named after the note and holds its text.
  - *Print / save as PDF*: on a desktop, and on a phone (iOS shares a print as PDF too). The note alone, black on white,
    its pictures included, and a long note whole; the PDF named after the note.
- **1.0.10:** on a server with `MYCEL_LINKS=on`:
  - *Share via link…* in a folder's menu, to edit, with "Preparing the folder: x of y" while it is made. Opened in a
    browser: the tree, a note, its pictures. *New note* with a path like `Days/Sunday`, *Rename or move*, a name taken.
    On the devices of the account and of a contact in the folder, everything arrives in place.
  - The same page on a phone: *Files* opens the drawer, picking a note closes it.
  - The folder's *Access…* window lists the link; *Revoke* there, and the page says it ended.
  - *Share via link…* for a note with a picture, *Show its pictures* on: the page shows the picture below its line.
  - Offline, on a phone above all: a link opened once, then the network off (airplane mode) and the page reloaded. It
    opens, says it is offline, and what is typed is sent once the network is back. The same after closing the browser.
    Behind the reverse proxy: the service worker needs HTTPS, which the proxy gives.
- **1.0.9:** hard to provoke on purpose. On the iPad: Obsidian left in the background for long while other apps fill
  the memory. On coming back, either nothing is to be seen and the sync goes on, or the notification center holds "the
  system closed what Mycel keeps on this device … The sync started again", or the window *Mycel stopped syncing* asks to
  restart Obsidian (also behind the status bar on a desktop). The log says `Mycel lost its databases on this device`
  with the reason. A device joining whose window stayed open that long carries its choice on after the restart, its
  moved pairs as chosen.
- **1.0.8:** with an exclusion under All devices (say `Archive/**`), *Files that stay on this device* shows it folded,
  with its count; unfolded, its notes and files. It stays unfolded when the tab redraws, and the hidden files' sentence
  reads right.
- **1.0.7:**
  - With *Sync this vault* off (or Obsidian closed), move a note and a picture into another folder, delete another note,
    then turn the sync on again. The window lists all three: the moved ones with their files, percentage and times, the
    deleted one with no file. Try *View* (the note side by side, the picture as two pictures), *keep this place* on one
    and *keep the server's place* on another, and *Deleted* on the third. Each card says what was done, and the other
    device follows with no copy anywhere.
  - *Later*, then the notice's *Decide…* in the notification center and the command; meanwhile nothing of them reaches
    the other device.
  - A device new to the vault with a note in another folder: the joining window's *Moved, most likely*, its dropdown,
    *View*, and the question about pairs left open.
  - *Compare versions* of a note that kept two versions after 1.0.7: both columns show their last change.
- **1.0.6:** under This device, *Files that stay on this device* lists the video that stayed behind, with its size;
  renamed, it is listed under its new name.
- **1.0.5:**
  - A new vault with pictures connected: the window counts them.
  - Under All devices, "Attachments on the server" names the limit. With `MYCEL_MAX_FILE_MB` raised and the server
    restarted, the video that stayed on the device goes up without restarting Obsidian.
  - *Check a code…* in Account: the code that works, a mistyped one, and the old one after *Make a new one…*.
- **1.0.4** (together with 1.0.3, the user):
  - *Share via link…* with *Can edit*; the link opened in a browser, a name typed in, typing reaching the note in
    Obsidian and Obsidian's typing reaching the page.
  - Carets both ways: the guest's in Obsidian as "name · guest (the link's note)" in its colour, the owner's on the page
    as "name · owner"; a contact in the note seeing the guest as "name · guest".
  - The page's status while sending, the question when closing it with something unsent, undo on the page.
  - "Who has access" listing the note's links, with *Copy* and *Revoke*.
  - A link with an expiry revoked by the first device online after it ran out (it takes the shortest expiry, 7 days, to pass).
- **1.0.3:**
  - What it needs: the server's `edge` image with `MYCEL_LINKS=on`; `MYCEL_PUBLIC_URL` where guests reach the server
    by another address than the devices; a reverse proxy that passes WebSocket upgrades on `/link/` as well.
  - In Obsidian: *Share via link…* in a note's menu, and its window - the expiry, a note for oneself, the address,
    *Copy*, the QR code scanned by a phone.
  - On another device of the account: the note's links listed, *Copy* there too, and *Revoke*.
  - In a browser, on a laptop and on a phone: the link opened, the owner's typing arriving live, "Ended" once the link
    is revoked, and the guest's list at `/s/` with a link opened again from it.
  - Behind the user's reverse proxy: the page's policy, and the WebSocket.
- **1.0.0:** remote carets and selections in each person's colour, the Time Machine's tooltip beside the bar under the
  pointer, and *Use this server* shown only for a server whose id changed - all now drawn from the stylesheet.
- **0.9.45:** the window "New keys for …?" when a contact's code carries keys this device never heard them replace (hard
  to provoke by hand: it needs the word of a replacement lost); the notice of a note moved into a folder that waits.
- **0.9.43:** a contact not connected as one card - the contact's row, why, both ways to connect again.
- **0.9.42:** someone else's code refused in a contact's own field.
- **0.9.41:**
  - Contacts on both sides after *Replace all keys*: the contact marked *not connected* with the reason, *New friend
    code* from its row, the code listed "for" them, entered on the other side: "connected again", the one entry kept
    with its name, the shared notes syncing again (the existing exchange of 2026-12-04 was made before 0.9.41, so the
    side that replaced its keys shows nothing for it - the next replacement does);
  - the orange cloud of a note whose owner replaced their keys, and its tooltip;
  - a vault holding notes shared with someone deleted on the server: their notice once, the orange share mark and its
    tooltip on the note (and on a folder's notes), gone again when the vault is taken back; the notice at the end saying
    why;
  - the internet gone (the Wi-Fi off, and the router's line pulled with the Wi-Fi still up): "offline" within ten seconds,
    and back within seconds of the network coming back; after the laptop slept; a large first sync over a slow line
    not given up on.
- **0.9.40:**
  - the log under This device: the newest entry on top, growing while the tab is open, the place kept when scrolled
    down to read;
  - the move-in window naming where *Move it back* puts the note - where it came from, or the top of the vault for a
    note found in the folder's place;
  - *Delete on the server…* anew: afterwards the device looks signed out, and the card at the top of Account offers
    the vault back - after the window was closed, after a restart, after signing in to another vault name or account
    and out again; *Take it back* from the card syncs again at once; the account's other devices, looking signed out
    too, sync again by themselves within five minutes (or when their settings open); *Upload anew…* from the card;
    the status bar ("vault deleted on the server - click") and the notification center opening the window.
- **0.9.39:** after a server was restored from a backup, a shared folder's notes may wait - shown as unsent - until
  the window about a member the server lists again was answered; then they go out.
- **0.9.38:** a note of the account's own whose frame on the server is damaged asks whether the server lost data
  instead of never syncing again.
- **0.9.36:** answered *Move it back*, a note found in a writable shared folder's place syncs to the account's other
  devices.
- **0.9.35:** a note written into a writable shared folder's place while Obsidian was closed is asked about in the
  move-in window instead of going in (moving one in through the explorer was tried).
- **0.9.34:** both containers started with the hardened compose files (they start, `invite` works through
  `docker compose exec`, the backup server still reaches the sync server and backs up).
- **0.9.33:** *Undo in the Time Machine…* and its window, landing at the moment before; a restore's mark no longer
  beside the same version; the legend in the bar; the line under the buttons of "Compare versions" not moving.
- **0.9.32:** on a phone, dragging by the number with a finger while the rest still scrolls, and a tap selecting (not
  seen in the emulation: it made no click from a tap on any button).
- **0.9.31:** a note only one side added to, open in an editor on the device that joins and shorter there: marked in
  the explorer and listed in "Compare versions" afterwards (on the PC: if not, its log says `editor held text the note
  did not; adopt-remote … base none` for the note).
- **0.9.29:**
  - the name of a device in the window, the list and a lock's window;
  - the marks on the Time Machine's strip, and the hint when notes still wait to be compared;
  - a second Obsidian vault on one computer naming the same vault: the window, taking over, the first one stopping;
  - the status bar's count and tooltip; the vault's rows under All devices.
- **0.9.28:** on the PC, whose vault Google Drive makes read-only folder by folder: nothing to do in
  `timemachine\copies` itself - open the Time Machine and abort it at once, and start Obsidian. Each should take
  seconds, with no second window beside the Time Machine's own (before 0.9.28 each waited a minute). On another
  device, `timemachine/` and old backups cleared as before.
- **0.9.26:** "Compare versions" on a phone (the passages one below the other); copying a selection from one version
  in Obsidian; the setup guide's live comparison on a newly connected vault.
- **0.9.22:** the explorer's marks of notes to look at, and *Done* taking them off.
- **0.9.13:** the window *Every backup is kept* after a suspicious run.
- **0.9.9:** the setup wizard on a phone.
- **0.8.16:** a device offline while the lock is lifted; the bars under a lock; typing after lifting it.
- **0.7:**
  - a cloud repository (S3/B2, `rclone:`, `sftp:` with a mounted key);
  - the RAM disk's size with a large vault;
  - restoring with restic by hand;
  - opening the decrypted copy as a vault.

## Roadmap

Ordered by the user on 2026-10-14; the table is in CLAUDE.md, Conventions.

- ~~**0.8** - sharing a folder, the small fixes, the Time Machine~~ - done (0.8.0 to 0.8.17).
- ~~**0.9** - hardening and a security audit~~ - built (0.9.0 to 0.9.18, `docs/PHASE8.md`).
  Since 0.9.19: what the device run finds.
- ~~**The device run**~~ - 0.9.19 to 0.9.46; what is left is in "Still to try on devices" above.
- ~~**1.0.0**~~ - released on 2026-12-05.
- **Publishing** (P in `docs/PHASE8.md`): the repository is public, with `LICENSE.md`, a name without "Obsidian", a
  README for users, the release `1.0.0` and public Docker images. Left: the submission to Obsidian's community
  directory, by the user.
- ~~**1.1**~~ - sharing a note or folder through a link, opened in a browser by someone without an account
  (the user, 2026-12-06; `docs/PHASE9.md`, decided the same day). Built in stages on `main` as 1.0.x, released as
  1.1.0 on 2026-12-15; its "Later" notes taking links into an account (optional) and one's own vault in a browser (probably never).
- ~~**1.2**~~ (the user, 2026-12-16, in this order):
  - ~~the operator's backup of the whole server~~ - built as 1.1.2 (`docs/SERVERBACKUP.md`);
  - ~~the checks of every backup, and a card that shows them~~ - built as 1.1.3 (the user, 2026-12-19);
  - ~~merging a canvas three ways~~ - built as 1.1.4 (below, `docs/PHASE4.md`); a shared note's or folder's canvas
    as 1.1.6 (the user, 2026-12-19).
  Released as 1.2.0 on 2026-12-30.
- **Later:**
  - a canvas in a browser through a link - put off, maybe for good: too rare a case for what it takes (the user,
    2026-12-19). A read-only view would be our own small one (cards in the page, edges drawn, our Markdown); the library
    there is (`json-canvas-viewer`) writes its styles into the page and its cards' text as HTML, which the page's policy
    and "Nothing from a note becomes HTML" refuse. Editing would let guests write files, which links never do (L5);
  - syncing plugins and their settings (direction in CLAUDE.md) - not wanted for now (the user, 2026-12-16);
  - **a comparison on a device already connected** (the user's wish, 2026-12-10; to be designed with them): everything
    only this vault has goes up, everything only the server has comes down, and where the contents differ nothing happens
    by itself - each is chosen, this device's version or the server's. Close to the joining window, but for a device that
    syncs already, per note or file, and without merging.

**The canvas merge** (rules decided by the user, 2026-12-19; no CRDT; built as 1.1.4). Today a canvas changed on two devices at
once is kept twice (`name (conflict date time).canvas`). Instead:
- It is merged per card and per edge, by their `id`, against the version both devices last
  agreed on; the version history holds it.
- What one side added is taken.
- What one side deleted and the other left untouched is dropped; edited on one side and deleted
  on the other, it stays.
- Text changed on both sides goes through the notes' merge; only the same line changed two ways
  keeps both lines, inside the card (invariant 4).
- Position, size or colour changed on both sides - the same card moved on two devices offline -:
  the later change wins. Text on one side and position on the other: both are taken.
- Fields of other plugins are kept, and the result is always valid JSON.
- No base, or a side that is not valid JSON: two files, as today.

## In flight / half-finished

Nothing (2026-12-24). Every branch on the remote is merged into `main`; deleting the merged ones, and the audits' old
worktrees under `.claude/worktrees/`, is the user's call.

## Decisions made (not visible in the code)

- Per milestone, the decisions taken with the user, and what was taken without asking, are in its
  design document:
  - attachments: `docs/PHASE4.md`;
  - recovery and 2FA: `docs/PHASE5.md`;
  - the backup server: `docs/PHASE6.md` (up to 0.7.19);
  - shared folders: `docs/PHASE7.md`;
  - the Time Machine: `docs/TIMEMACHINE.md`;
  - 0.9: `docs/PHASE8.md`.
- The user's way of working:
  - they shape the architecture themselves when shown the mechanics;
  - they want states that guard data shown where they cannot be missed: a window over
    everything, not a row at the bottom;
  - they want every action to say when it is done;
  - they test on real devices and hosts and report back.
- Menus: our items stay in Obsidian's file menus (the only place on a phone), grouped under a
  label with the plugin's name. No submenus: they are not public API.
- The log: a note or file kept in two versions is logged as an error, as the user asked. Nothing
  failed, but it is what someone has to look at.
- The settings tab is not rebuilt while one of its fields has the focus.
- The roadmap order, a branch per milestone merged when done, and pushing after every commit are
  the user's.
- **The repository is public since 2026-11-18.** The user decided this because the private
  one's Actions minutes were used up, and CI had not run since `2522f02` (0.9.20).
  - Its history was rewritten before that with `git filter-repo` (the user agreed): every
    commit's address is the GitHub noreply one; the host names, subnets, a local path and a
    first name in the docs are placeholders; commit hashes quoted in the docs were mapped to the
    new ones.
  - The old history is in a bundle beside the project folder
    (`mycel-history-before-rewrite-2026-11-18.bundle`).
  - The Actions runs on commits of the old history were deleted on 2026-12-05 (the user), with
    the branches already merged into `main`. GitHub still keeps the old commits reachable by their
    hash; only its support could remove them.
  - Nothing personal goes into the docs: the repository is public.

## Open questions for the user

None (2026-12-24).

## Known issues / debt

**Open:**
- **Android draws a window only in parts** (found 2026-12-20, setting up a phone with 1.1.1): the joining window, the
  question over it and Obsidian's own settings under it showed stale pieces of what lay below until the phone was turned,
  and once turning it broke a window drawn right. Obsidian's own window broke with ours, so the WebView stopped drawing -
  out of memory for its tiles, most likely, with three windows stacked over a large vault. 1.1.7 makes the joining window
  lighter on a phone (no list scrolling inside it, the pairs folded); 1.1.8 held 50 notes open on a phone, 1.1.10 holds 20, instead of
  500, which joining left open after comparing; whether that is enough only the phone shows.
- **Android reports a file just made as empty, now and then** (Obsidian's forum, 2026; a phone's shared storage, about
  one file in a hundred to a thousand, for minutes or hours, in some reports for good; an app-storage vault is said to be
  spared). Since 1.1.8 the sync is guarded against it (invariant 37): what Mycel writes is written again, what someone
  else wrote is held until it reads whole. What is left is Obsidian's: a picture pasted or a note made on such a phone
  can look empty in Obsidian itself for that long, and only a vault in the app's storage avoids it. Reported to Google by
  Obsidian (issue 563732794, 2026-12-08).
- **A device older than 1.1 stops a note that has a link** (found 2026-12-16 with devices of 1.0.1 and 1.1.1 on one
  server). Revoking someone there moves the note to a new epoch without a key for the link, which that plugin does not
  know; the server refuses it, and the note then syncs on no device. Nothing is lost: revoked again on a device of 1.1,
  it carries on with what every device wrote. So: every device of the account on 1.1 before a link is made. Besides
  that the two versions went together: `test:vault`, `test:folders` and `test:socket` of each against the other's
  server, and a 1.0.1 server with data updated to 1.1.1 and put back.
- **The directory took a fixed release back after 17 hours** - 1.1.1 was out on 2026-12-15 at 21:43 UTC, and Mycel in
  Obsidian's list again on 2026-12-16 at 14:21 UTC. Other plugins mostly came back about an hour after their release.
- **The benchmark's remaining findings** (`docs/PERFORMANCE.md`):
  - each subscribe downloads a note's last frame again;
  - eviction and the indexes do O(n) work per change.
  - Read and not reproduced: `DocStore.evict` can let go of a note an editor just bound (its
    re-check misses the pinned and editor-owned tests).
  - Read and not reproduced: a vault index slower than `syncTimeoutMs` at a start says the server
    does not answer.
- **A flake seen once** (2026-11-11, `test:backup`, 1 of 4 runs). "Only the rooms that changed
  are fetched" and "restic diff ... names exactly the notes that changed" failed together. By
  every sign the account's settings changed between the first and the third run; the trusted copy
  still wrote exactly the two notes. Not reproduced; its detail lines were not kept.
- **`test:recovery`'s "carries on in the same note, and what it wrote while away reaches P1"**
  failed in CI on `main` on 2026-11-06 (0.9.7's merge; passed on rerun).
  - Its race in the fork on return was fixed in 0.8.7. If it fails again with `merge (no common
    base, union)` for `Shared/Shared.md` in the log, the base did not move along some other way.
  - In the 2026-11-06 failure that line was missing. P2, back, logged "adopt-local, file 48 chars,
    note 19, base 19" and "carries on as 8bff2dba, 128 B held here", then "merged 1 duplicate(s)"
    twice. P1 kept "from anna\nand more\n" while P2 had its own "and less" text.
  - **Still open** (looked into on 2026-11-08, `fix/ci-races`). The failing log shows:
    - P2 starting from a vault index without P1's fork ("vault index arrived: 1 notes, 0
      deleted");
    - its scan waiting the full 4 s (`syncTimeoutMs`) on the old note's revoked room before
      "adopt-local";
    - the end of the share carried out twice ("another device forked it already" at +0 and
      +140 ms), so the first `carryOn` finished without moving anything;
    - the second duplicate merge waiting 4 s too.
  - So the old note's entry was live again at the path of the new one on some device. A
    duplicate merge keeps the sorted-first id, which may be the old, revoked one. What revives
    the tombstone was not found; `VaultIndex.rename` revives one (`live()`) and is a candidate.
  - The test now holds P1's index frames back until P2 has started, the order of the failing
    log. It passes with that alone (twice locally), so another timing is needed as well.
  - **Again on 2026-12-10**, in CI on `main` at 1.0.10's merge (the same tree passed on its branch and locally;
    rerun). A new sign this time: after P2's index arrived with one note and the end was found "forked already",
    P2 logged "two notes of different people lay here; efda4db8 moved to Shared/Shared (own copy).md" - the old
    note, still the owner's, and the fork at one path -, then "adopt-local, file 48 chars" for `Shared/Shared.md`
    and "carries on as 5f04d582, 128 B held here" for the copy. So the fork went on at the copy's path, and the test
    looked for it at the old one. Still not chased: what keeps the old entry live beside the fork, as above.
- **Seen only in CI, never locally: `test:backup` "the starting point (#1) does not fit the log
  (epoch from #2, head #1)"** (0.9.2, 0.9.3, three times for 0.9.6/0.9.7).
  - The case: a note created, and its folder shared without history a moment later. The server
    moved the note's epoch while counting a frame still being written (`epochSince` 2), and later
    its head is 1. The device's `lastSeq` is 1 too and nothing of it is unacknowledged, so the
    share failed with "try again" five times over.
  - Since 0.9.7 a starting point has to hold every frame of an earlier epoch on the disk, and
    every one counted when the epoch moved that did land (`min(epochSince, head)`). A server that
    finds its epoch beginning after its head says so in its log ("its epoch began after").
  - Why a counted frame does not land is not found. Server-side logs (a branch since deleted) caught
    no failing run. Passing runs show the creation frame written under the old epoch while the
    note joined its folder, and sent again under the new one after the `rekey`.
  - No failure since 0.9.7's change. `RoomLog.appendAll` counts a frame in `pending` only once
    the push passed the epoch check, and always takes it off again, written or failed. A counted
    frame that never landed therefore means either a write that failed - which logs "a frame
    could not be written" - or a `headOf` taken from another `RoomLog` than the one the frame
    went to. Neither was seen.
- **Two notes created under one path in a folder at once**, on devices that knew different folder
  epochs, get two ids and stay as `X.md` and `X 2.md`. Nothing is lost. PHASE7 planned a merge of
  such duplicates; it is not built.
- **Seen once in CI, at 1.1.7 (2026-12-20): `test:folders` "both moved in at once: the owner has one of them under
  another name"** (1 of 2 runs of the suites on one commit). The owner and a writer each moved a note `Clash.md` into
  the folder at once; instead of the writer's landing as `Projects/Y/Clash 2.md`, the owner's device found two notes of
  different people at one path and moved one aside, out of the folder (`DocStore.moveAside`: "two notes of different
  people lay here; … moved to Projects/Clash (own copy).md"). Both notes kept, nothing lost; the test looked for both
  inside the folder. Not chased yet: which order of the index's entries lets the duplicate pass see the two at one path
  before the rename to `Clash 2.md` lands.
- **Under another device's lock, what is written anywhere in the vault waits**, not only in what
  the lock covers: the server knows rooms, not paths. Letting the rest through would need the
  lock to name its rooms - a note's own, a folder's notes and the index. Not asked for.
- **A rollback's notes whose text comes from a backup** are restored without the text at the
  lock. What was written into them after the lock is overwritten there; it stays in the history
  and in the rollback's copy.
- **The Time Machine's ticks of a folder or the vault** go by the server's minutes for edits
  (rounded down, by its clock) and by the authors' clocks for the rest.
  - So an edit made in the minute a note moved into a folder can make a tick of that folder.
  - A tick whose edits left every text as it was is still one.
  - The overview compares texts as a moment's contents are filled in.
- **A folder's past shows a note that moved out of it since twice**: there, as it was, and where
  it is now. Outside the folder nothing is touched.
- **Plugins that stamp a note on every `modify`**, such as *Update time on Edit*. Since 0.8.13 a
  file another device's change wrote carries that change's time. That leaves only an editor open
  on two devices at a minute's edge, which Obsidian saves with its own time. Setting that plugin's
  minimum minutes between saves to 5 closes even that.
- **Shared notes are still compared with their files once a minute**
  (`SharedFiles.scheduleAll`), which opens each that links or lists files (the others stay closed since 1.1.10). Beyond
  20 of those, they go in and out of memory.
- ***Replace all keys* (0.9.6) has limits:**
  - A contact's device learns of it from the server (`contact-replaced`). A server that keeps
    quiet lets them go on sealing to the keys before, until they exchange a new friend code.
  - A member who replaced their own keys and was not confirmed again yet gets this account's
    rewritten keys sealed to the key pinned for them - the one before.
  - A member who is no contact stops the replacement until taken out.
  - Files of this account's named in someone else's shared note's list stay under the key before,
    until this account's device next lists them.
  - Forks kept for someone whose share ended before the replacement are signed with the signing
    key before.
  - The plugin's own progress shows in a notice; a vault of thousands of notes has not been
    measured.

**About the environment:**
- **The development machine is short of memory** (often under 2 GB free).
  - A `test:backup` run takes four to ten minutes, and twice died at its start (restic, then Node
    out of memory).
  - On 2026-11-24 a `test:timemachine` run died the same way and ran through when started
    again.
  - Rerun before suspecting the code.
- **The Docker images are public** since 2026-12-05 (made so in the package settings; `gh` cannot).
- **What can only be verified on a device** is listed in CLAUDE.md, Testing.

## Verification state

restic on the development machine: `%USERPROFILE%\tools\restic\restic_0.19.1_windows_amd64.exe`.
It is the official release, checksum checked, put there with the user's consent on 2026-10-15.
`test:backup` needs `MYCEL_RESTIC="$HOME/tools/restic/restic_0.19.1_windows_amd64.exe"`.
rclone runs only in the image (CI).

**CI runs every suite on every push** - the end-to-end ones (`test:socket`, `test:vault`,
`test:folders`) against a server of its own - and builds and starts both images. It publishes
them, and the `latest-build` release, from `main` only.

At 0.9.27 (2026-11-24):
- Locally: `typecheck`, `build`, `test:merge`, `test:load` and `test:timemachine` pass. The new
  checks were seen failing with the old `PastFiles.ts`.
- CI is green on the branch (`de10d32`) and on `main` (`a238828`), and both images are published.
- `latest-build` is "Development build 0.9.27 (a238828)".

At 0.9.26 (2026-11-21): CI green on the branch and on `main` (`ea2d364`).

The last full local run listed here was at 0.8.16 (2026-11-02, on `feat/time-machine-4`). All
passed:
- `typecheck` and `build`;
- `test:merge` 174, `test:load` 17, `test:rooms` 401, `test:sync` 31, `test:recovery` 72,
  `test:account` 52, `test:rollback` 78, `test:timemachine` 89, `test:backup` 231;
- on a scratch server started fresh from 0.8.16: `test:socket` 19, `test:vault` 243,
  `test:folders` 121.

Earlier versions: what ran for each is in `docs/CHANGELOG.md` and in this file's git history.
How to run the end-to-end suites without touching the user's server is in CLAUDE.md, Gotchas.
`test:socket` and `test:vault` default to 1234, so always pass `ws://localhost:1235`.

---

## Log

### 2026-11-30
- The user asked whether another round made sense; Claude recommended one more, narrowed to ordinary use and one
  attacker alone, with no eighth round - agreed.
- The seventh audit came back: 1 high, 1 medium, 3 low (`docs/AUDIT7.md`). Its high one was ordinary use and lay outside
  0.9.38's diff: after a folder's revocation and a server restored from before it, the owner wrote the folder's notes under
  the folder key the revoked member kept. Fixed as 0.9.39 on `fix/audit7`. Along the way: with the fix nothing is written
  while the folder waits, so H1's script now asserts that and then deals with the listed member; 0.9.38's fix for damaged
  frames had never applied to notes (L1). The audit loop before 1.0.0 ends here.

### 2026-11-29
- The user asked about Docker: whether a taken-over container reaches the home network (by default
  yes, whatever the host reaches), whether 192.168.x can be closed with the internet left open (yes:
  `DOCKER-USER`, plus `INPUT` for the host's own services), how far root is (without the socket and
  `privileged`, a kernel flaw away), and whether someone patient with Claude Code could break out
  (not without such a flaw). Their wish: "what you left open, so 1.0 is clean". Built as 0.9.34 on
  `fix/audit2-rest`: H5, M6, M11, L8, L9 and L10 closed, Docker hardened and the network closing
  written up in `docs/BACKUP.md`; L6, the pairing of L8 and a note's past ties for a device new to
  it accepted with their reasons in `docs/AUDIT2.md`. The case check found a race of its own (two
  pulls side by side). Recommended a third, focused audit of 0.9.33 and 0.9.34. Merged; main's CI
  green, both images published.
- The user asked for the third audit, on the diff since the second, and for a rule: an audit before
  every new minor or major version. Started; the rule is in `CLAUDE.md` (Conventions), its brief in
  `docs/AUDIT-BRIEF.md`, and the commits the audits ran on are tagged (`audit-1` 5f92c33, `audit-2`
  75b73f4, `audit-3` 1470050).
- The third audit came back: 4 high, 3 medium, 9 low (`docs/AUDIT3.md`), most of them fixes of the
  second audit that were incomplete or broke something beside them. H1 and M1 were checked in the code
  before reporting. The user: every finding fixed, the small ones too - and the audits go on round after
  round until one finds nothing above low (written into the rule). Built as 0.9.35 on `fix/audit3`, a
  commit per finding or pair. Along the way: M3 could not stop the replacement (sync stopped, no friend code
  to exchange - a dead end), so the server lets a rewrite leave a replaced contact out; L2's script runs the
  server in-process on the same clock, so the laptop is told the server's real time apart.
  `test:recovery`'s open race failed in 2 of 5 runs here and none of 3 on `main`; every failing run
  took the aside path of audit 2's H3 (CHANGELOG, 0.9.35). Merged once every suite passed, one after
  another (the first run of them all died of memory). The fourth audit started on the merge.
- The fourth audit came back: 1 high, 2 medium, 2 low (`docs/AUDIT4.md`), all reproduced and all five
  confirmed here before anything changed. Fixed as 0.9.36 on `fix/audit4`, a commit per finding. Along the
  way: M1's first fix (the folder from the index alone) broke "share" for a found note - `copyIn` makes its new
  note before the index has it in the folder -, which the script, extended to answer "share", caught; M2 needed
  the server to take keys of epochs a member never held, bounded on both sides so no key of an epoch the room
  never reached is sealed; L2 turned out wider than reported - a device wrote under any epoch the server named,
  so one round could carry the floor anywhere - and writes are now capped too. `test:recovery` passed. The
  fourth found more than low ones, so a fifth audit reads 0.9.36.
- The fifth audit came back: 1 high, 1 medium, 2 low (`docs/AUDIT5.md`), all reproduced and confirmed here first.
  The high one was 0.9.36's own: taking the server's folder for a room no index names let the server make every
  note unnamed. Fixed as 0.9.37 on `fix/audit5`. Along the way: raising the floor already when an epoch is chosen
  would have left the device's own unsent edits waiting before a share - it rises once the server took the rotation
  (`KeyRing.moved`); `test:security`'s server-moves-back check asked for an epoch past the revocation's, which a
  catch-up to the floor no longer gives, and now asks for none the attacker holds. Two script runs died of memory
  (1.2 to 2.5 GB free) and passed on a second try. A sixth audit reads 0.9.37.
- The user, asked how long the loop would take: the rule now counts only what loses data or stops the sync with no
  attacker, or what one attacker can use alone (`CLAUDE.md`, Conventions); and at the day's end, "start no new agent,
  we go on tomorrow".
- The sixth audit came back: 1 high, 2 medium, 4 low (`docs/AUDIT6.md`), all reproduced and confirmed here first.
  Fixed as 0.9.38 on `fix/audit6`. Along the way: L3's script also showed that a device standing on a frame its own
  key does not open waited for a key for good - such a room is held as another log now (`RoomCrypto.derived`); the
  first M2 fix held back the retry of a failed catch-up - catch-ups wait for no rotation; L4's script read on the
  contact's new device before the contact confirmed the owner's new keys, which the design refuses - it confirms
  first now. The CI run of 0.9.37's merge was cancelled by the next push to `main` (the rule change) and passed on
  that one.

### 2026-11-27
- The second audit came back: 3 critical, 5 high, 12 medium, 10 low (`docs/AUDIT2.md`). Every
  reproduction was run again before anything was fixed; each attack worked. The three critical ones
  explained to the user (the backup server running a paired person's command; a server choosing the
  key friend codes vouch for; a relay message ending the server). Their decisions: H3 as proposed (the
  local note set aside, the shared one beside it), and M9 to M12 before 1.0.0 too - "eine cleane
  Version". All fixed on `fix/audit2`, what is left listed in the audit; the scripts are
  `test:audit2`. Two of my own fixes needed fixing: H4 alone let a wrong tie empty a history, H3 set
  a writer's new note aside endlessly (`test:folders` found it).
- 0.9.32 tried on the PC: dragging looks very good; two cosmetic findings, and three around a
  rollback and a restore there (the window without a backup server, a restore's mark beside the
  same version, undo not saying it goes through the Time Machine). The user asked for these and
  for *Overwrite the server with this vault* before the second audit - "ready for v1.0 from my side". Built on `fix/cosmetics` as 0.9.33, not yet versioned. The window of a device meeting the
  vault was explained to them again: tried with merging after a disconnect, the rest left to
  `test:join` unless it comes up. Then the second audit was started: a fresh agent, a worktree of
  its own, finding and reproducing, fixing nothing.
- The user tried 0.9.31's range of lines: it works with Shift, but is unintuitive and hard to
  follow. Their idea, agreed: lines dragged as cards on a board - each on its own or several
  selected, anywhere in the middle, between lines already there too; *Take* stays. Settled with
  them: a click on a number only selects now (taking a single line is dragging it); lines both
  have stay fixed in the middle, things go between them (striking one out offered, not asked
  for). Built as 0.9.32: the middle a list of lines, lines put between lines both have opening a
  place of their own; pointer events, the numbers and handles taking no scrolling. Looked at in a
  headless Edge driven over the DevTools protocol (the Chrome extension was not connected).
- 0.9.30 seemed to work well on a device. The user's findings after it, built as 0.9.31: a note
  one side only added to should be marked and listed like any merged without a base - the code
  meant it to be, but a note open in an editor while its device joined, shorter there, was not
  (the editor's binding lacked the review; the user's own case could not be checked, the PC being
  off). And "Compare versions" could not put two blocks written in the same place one under the
  other: the lines both have (`---`, empty lines) cut them into passages. Proposed and agreed: a
  range of lines, from one number to another Shift-clicked, or with *Range of lines* on a phone,
  joining what it touches into one passage. Rejected: git's rule of joining passages separated by
  lines without letters or digits - each block's closing `---` would still stand once, after both.

### 2026-11-26
- 0.9.28 confirmed on the PC: fast again, and the stuck read-only folder of the Time Machine
  resolved by itself.
- The user's findings and wishes after it, decided together and built as 0.9.29: "synced 2/16"
  misread; the vault's id and its deletion in one row; conflict markers (removed, conflicts go
  into "Compare versions" as merges without a base do); notes to compare only on the device where
  they met (now on every device, named by the device); the Time Machine for such notes (a hint, not
  a lock); marks for important events in the Time Machine; a reset for testing a first connection
  again without a new account. Checking whether two Obsidian vaults on one computer get in each
  other's way found that they would, for the same vault of the server: one claims it now.
- The reset of 0.9.29 failed on the device: it waited and said `mycel-history/…` was still open,
  since the local history never closed its database. The user decided against a reset that keeps the
  device signed in: signed in should mean syncing, the switch is the pause, and a vault should be
  separable without a trace. Built as 0.9.30: *Disconnect this vault*, signing out and clearing
  everything of the sync on the device, the safety copies kept only when asked, the settings as
  new but for the server's address. The server knows no devices, so there is nothing to remove
  there. 0.9.29 is on `main` and `latest-build`; the read-only attribute is off that test vault.

### 2026-11-25
- The docs were brought to the phase: this file's head, "Where we are", "Still to try on
  devices", the roadmap, known issues and the log; CLAUDE.md's pointer to 0.9.
- On one of the user's computers: the plugin took a minute to start, half of the
  settings missing meanwhile; opening, aborting and restoring in the Time Machine took a minute
  each, with a second window beside its own. Found together: Google Drive for desktop synced that vault and made every folder in it
  read-only after ~7 s, Windows refuses to remove such a folder, and 0.9.27 waited for removing
  the copies' folder at all three places. 0.9.27's diagnosis (Windows holding the copies a
  moment) was wrong. The user took the vault out of Google Drive. Fixed as 0.9.28, with the lock
  the Time Machine took for another device's, seen in the same log.

### 2026-11-24
- The user: "Compare versions" of 0.9.26 is much better, and a merge went well.
- A rollback from the Time Machine on Windows did nothing. Removing the plugin folder's copies
  failed with EPERM after every file was back, and that failed the way out. Fixed as 0.9.27 -
  taken for Windows holding the copies a moment; it was a read-only folder (0.9.28).

### 2026-11-21
- 0.9.24: deleting a vault on the server, the user's decisions of the day.
- 0.9.25: the CLI takes the vault's id alone, the user's question after trying 0.9.24.
- 0.9.26: both versions line beside line in "Compare versions", and the setup guide's live
  comparison, the user's design.

### 2026-11-18
- The repository made public, its history rewritten first ("Decisions made").
- 0.9.23: "Compare versions" as git's merge tools, the user's design.

### 2026-11-17
- 0.9.21: the Time Machine's *Abort* hanging, found by the user.
- 0.9.22: the joining window's overview and the explorer's marks, the user's wishes.
- The canvas merge moved after 1.0.0.

### 2026-11-13
- The user's design of the joining choice, built as 0.9.19.
- The fresh start. Its first device found the copy before connecting refused by the gate:
  0.9.20.

### 2026-11-08 to 12
- 0.9.10: three CI races.
- 0.9.11: links in shared notes by who typed them, the user's decisions.
- 0.9.12: a shared folder's move.
- 0.9.13: every backup kept after a suspicious run.
- 0.9.14 and 0.9.15: the benchmark's first findings.
- 0.9.16 to 0.9.18: the code review's proposals.

### 2026-11-03 to 07
- 0.9 designed with the user (`docs/PHASE8.md`) and built: 0.9.0 to 0.9.7.
- The security audit by a separate agent (0.9.8, `docs/AUDIT.md`) and its residual risks closed
  (0.9.9), with the setup wizard.
- 0.8.17: the notification center's title.

### 2026-11-02
- The user tried 0.8.15 and drew the rollbacks' tab. Built as 0.8.16 on `feat/time-machine-4`,
  with what else they found. The lock that ended while a device was away was a real bug - the
  device sent nothing until a restart -, checked by putting it back.

### 2026-11-01
- The user's further try of the Time Machine: X1 to X4 were proposed and decided as recommended.
  Built as 0.8.15 on `feat/time-machine-3`:
  - a restore under the lock;
  - the editors read-only everywhere (Obsidian's own read-only came first);
  - the explorer guarded;
  - the timeline on the left;
  - rollbacks as moments;
  - notices with a button;
  - backups with nothing changed done at once.

### 2026-10-31
- The user's first try of the 0.8.13 Time Machine: the bar's buttons hidden under the window's
  own, two tooltips on the timeline. 0.8.14 fixes both.

### 2026-10-30
- The user decided V1 to V6 and W1 to W3 of the Time Machine's second round and asked for all of
  it at once. Built as 0.8.13 on `feat/time-machine-2`:
  - the vault lock (server and plugin);
  - the past in the files, with its journal and copies;
  - the timeline, the bar, the overview, a note's marks;
  - backups before;
  - the notification center;
  - synced files' times.
- New suite `test:timemachine`.

### 2026-10-29
- The user tested the Time Machine (0.8.11): it works. 0.8.12 fixes what they found; both new
  checks were seen failing with the old behaviour put back. Their larger wishes were proposed as
  U1 to U5 in `docs/TIMEMACHINE.md`, for them to decide.

### 2026-10-24 to 27
- 0.8.9 (the user's first test of 0.8), 0.8.10 (linked notes on moving in), the Time Machine
  designed with the user (T1 to T8) and built as 0.8.11.

### 2026-10-23
- The six small fixes of PHASE7, each with its test and a version (0.8.2 to 0.8.6, 0.8.8), and
  the race in the fork on return that `test:recovery` showed again (0.8.7).
  - Three of them were checked by putting the bug back (1, 3, 5).
  - The 2FA reconnect was measured first (a second, the backoff), its new checks failing before
    the fix.
- `test:backup` follows shared folders over time (13 checks, all passed at once).
- 0.8.1 built on `feat/folder-files`: files in shared folders, and the share dialog's options for
  files and notes outside the folder. The new checks found three races of 0.8.0, fixed: windows
  while sharing, a delete undone by another device of the account, a file fetched twice.
- 0.8.0 built on `feat/folder-share`:
  - server: folder rooms, access, API, ties;
  - plugin: keys, folder document, mirror, moves, deletes, revoking, ending, UI;
  - backup server: keys for folder notes.
  - Two bugs found and fixed on the way (CLAUDE.md invariants 28, 29). New suite
    `test:folders`.

### 2026-10-22
- 0.8 designed with the user. How sharing a note works was laid out, with options per case, and
  the user chose:
  - a folder room of its own;
  - a window before an existing note joins;
  - deletes in the folder for everyone, with a notice;
  - files inside the folder belong to it, and linked ones outside travel as a note's.
- `docs/PHASE7.md` written and signed off, with the small fixes investigated and specified in it.

### 2026-10-21
- 0.7.18 merged: a time of day, waiting while someone writes, rclone, the password shown. Also
  two bugs from the user's test: the guard let a loss over two runs through, and the relay had no
  ping behind the proxy.
- 0.7.19:
  - the schedule's day buttons and hour and minute dropdowns, as the user chose;
  - a held decrypted copy asked about in a window over everything, letting it follow waited for
    to the end;
  - the trash does not count for the guard.
  - Merged; the user confirmed it and considers 0.7 done.

### 2026-10-20
- 0.7.17 on the Pi; backups by hand work. Asked about rclone, the copyable password, backups
  while someone writes, the guard on runs by hand; built 0.7.18.

### 2026-10-18
- The backup server's 403 came from the host's network setup (name resolution inside Docker, a firewall dropping
  answers). Fixed there, without a new image.
- First real test. Decided together: one backup task per vault, paths picked by the backup
  server, one backup server per vault - 0.7.17.
- 0.7.12 to 0.7.16: diagnostics of the backup server, its data folder, the images handing their
  folders over.

### 2026-10-17
- 0.7.6 to 0.7.9 (invitations and pairings, settings in tabs, rolling back from the history and
  from restic), merged. 0.7.10 "Use this server"; 0.7.11 the backup server's `status`.

### Before
- 2026-10-15/16: 0.7 designed with the user (`docs/PHASE6.md`) and built as 0.7.0 to 0.7.5.
- 2026-10-12 to 14: 0.6 (signing out, recovery code, 2FA) and 0.6.4 to 0.6.8; `feat/accounts`
  merged into `main`.
- 2026-10-10/11: 0.5 (attachments).
- Older: `docs/CHANGELOG.md`.
