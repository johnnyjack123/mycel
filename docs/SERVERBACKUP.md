# Backing up the whole sync server

The operator's backup: everything the sync server holds, as it lies there - ciphertext and who may do what -, taken by
a backup server into a restic repository with a history of its own. It is for the operator's mistakes and a disk that
dies. A person's own mistakes in a vault are what their own backup server and the Time Machine are for (the user,
2026-12-16).

## Decided with the user (2026-12-16)

- **O1. The backup server does it**, not the sync server itself: the backup outlives the machine the server runs on.
- **O2. Connected exactly as a vault is**: an invitation from the backup server (`mycel-backup invite`), entered once.
  A vault enters it in Obsidian, a server on its command line (`mycel backup connect <invitation>`). What connects - a
  vault or a whole server - the backup server tells by the request; the invitation is the same.
- **O3. Only the whole server is restored**, on the command line. A single vault would need its shares and contacts
  taken out of other accounts.

Taken without asking:

- **O4. The repository lies on the backup server** (`encrypted/server-<server id>`), not in a cloud. Put that folder
  into one to have it there too.
- **O5. The schedule and what is kept are set on the sync server** (`mycel backup set`), where the operator is; the
  repository's password is made by the backup server, shown once, and kept there - it has to open the repository.
  Whatever is set, the backup server lets go of nothing younger than 30 days (1.1.13): the setting comes from the machine
  the backups are for, and whoever took that over had every earlier backup forgotten within two runs.
- **O6. The secret that signs tokens is never handed out** (`jwt-secret`). With it, whoever takes the backup server over
  could act as any device and delete what the server holds; without it they can read what the server can read, and
  nothing else: one break-in must not cost both. A server restored on its own data folder keeps the secret it has; one
  set up anew makes another, and every device signs in once again.

## What restic sees

Files it cannot read, which it need not: it cuts them into pieces by their content and stores each piece once. A file's
blob never changes, a room's log only grows at its end. Measured with 134 MB of data as the server lays it out: the
first backup stored 134 MB, one with nothing changed 0, one after 2 MB of changes 6.5 MB.

## The way

```
mycel backup connect  --- session through the server's own relay, keyed by the invitation --->  backup server
backup server         --- GET /server-backup…, with the key it was handed --->                  sync server
```

- The sync server makes a **server key**, keeps its hash (`server-backup.json`) and hands it over inside the session
  (`connect-server`). The relay takes the key as a device's token for that: the command line has no account.
- The key opens five routes and nothing else: `GET /server-backup` (the server's id, its task, whether a backup was
  asked for), `/list`, `/room`, `/file`, and `POST /report`, which keeps how the last backup went for `mycel backup
  status`. It writes nothing else. `mycel backup off` ends it.
- **Only named files are given out** (`isServerBackupPath`): `server.json`, `accounts.json`, `contacts.json`, rooms,
  blobs, forks. Both ends check each path - the server what it is asked for, the backup server what it is told to write.
- **The key is the server's only once the backup server took it.** Until then it is one being handed over, good for ten
  minutes and for the relay alone, and a connection that stands goes on: a mistyped invitation ends nothing.

**A room is read in one piece**: its metadata, log and snapshots between two writes of it (`readRoomFiles`, in the
room's own queue of writes). Copied file by file, a compaction in between left metadata from before it beside a log
from after it - frames that nothing holds any more. Rooms come before blobs, and the accounts last: a blob is uploaded
before a log names it.

**The accounts must be the same before and after a pass** (`ServerBackupInfo.accounts`, the file's size, time and
number): *Replace all keys* writes every room anew under new keys, and rooms from before it beside accounts from after
it could be read by nobody. Changed meanwhile, another pass follows, of what changed since; after five the run gives up
and is tried again an hour later.

**A run:** the list of rooms with a tag each, those whose tag changed fetched; the list of files, those changed
fetched; what is gone removed. All of it into a **copy on the backup server** (`servers/<server id>/state`), which
restic then backs up: without the copy every file would travel every time. It costs the server's size once more on that
disk. The copy is compared by its sizes before every run, and what is not in the list goes: damaged or left over, it is
put right from the server. Nothing changed: restic is not started.

**The checks** (1.1.3, the user): what is in the copy is looked at after every run without a key - every room's log whole
frames without a gap (a frame torn at its end is only a warning: the server cuts it off at its start), its metadata naming
only snapshots that are there, every file as long as its record says, every other JSON file readable -, what came in
anew every run and all of it once a week. A damaged file is backed up as it is, named, and holds the retention until
`mycel-backup server-confirm`. restic's own check of the repository runs daily, and once a week one part of its data is
read in full, decrypted and compared with the hash each piece was stored under - each week the next part, so all of it in
turn (10 % unless `mycel backup set check <percent>` says otherwise; a part that failed is read again until it passes).
`mycel-backup server-check` reads the whole repository and restores the newest backup beside it, looked at the same way.
Every run and check is a line in `logs/server-<server id>.log` with its level (`INFO`, `WARN`, `ERROR`), and
`mycel backup status` on the sync server shows how each went.

**How it went is told to the sync server**, for `mycel backup status`. Away just then, it is told later, with how long
ago the run ended (`untold`, 1.1.2).

**Nothing is forgotten after a loss.** A run that finds less than half of the notes, or of the other files, of the week
before still backs up, but lets go of no earlier backup, nor do the runs after it, until `mycel-backup server-confirm`.
A server that lost its data would otherwise push every good backup out in time. Nor is any let go of while the last check
of the repository found an error (1.1.13; one that stays is repaired as `docs/BACKUP.md`, "When a check fails", says), nor
ever one younger than 30 days (O5). Someone who holds the sync server for
longer than that and damages nothing the checks see still outlasts the backups: look at `mycel backup status` now and then.

## Restoring

1. `mycel-backup server-backups` lists the states; `mycel-backup server-restore <id>` lays one out in
   `restored/<time>/restore` beside the repositories, with the SHA-256 of every file in `restore.json`.
2. That folder goes into the sync server's data folder, as `data/restore`.
3. The sync server is restarted. Before it reads anything it checks every file against `restore.json` - one missing or
   different and it changes nothing and says so -, moves what it has to `data/before-restore-<time>`, and the restored
   state into its place (`applyRestore`). A crash in between is carried on at the next start.

**The backup server lost as well:** the repository and its password are enough. `restic restore --target <folder>
latest:/state` lays the server's files out as they were; put into an **empty** data folder, they are a server.

Then the devices find a server that is further back than they are. That is nothing new: each compares the last frame it
had, holds what it wrote since, and asks (invariant 19, `docs/PHASE3.md`).

**What comes back with it:** the server as it was. An account made since is gone, and its person makes a new one; their
notes are on their devices. A password changed since is the old one again, someone removed from a note since is a member
again until removed once more (what was written since stays closed to them: no device writes under an epoch below the
one it knew, invariant 33), and an invite code used since works again. A device signed out since - by a password change, say,
after a theft - is signed in again on a server restored on its own data folder, which keeps the secret its tokens were
signed with: change the password once more after such a restore.

## Checked by

`npm run test:server-backup`: a sync server with real devices, a backup server and a real restic - connecting, backups
while devices write, nothing changed, the paths refused, the key's reach, a copy damaged, accounts changing during a
run, the schedule, a loss that forgets nothing, restoring on the same server and on an empty one, with restic alone, a
restore that is incomplete, one cut off in between. In CI the two images do it too.
