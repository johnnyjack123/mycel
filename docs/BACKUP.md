# Backing up a vault

A **backup server** is a small server of your own - on a NAS, a home server, a
Raspberry Pi - that pulls a vault from the sync server, decrypts it in its memory
and hands it to [restic](https://restic.net), which encrypts it again into a
repository - on the backup server, or in a cloud. Every backup is kept for as long
as you say, and restic shows which notes changed between two of them. Optionally a
**decrypted copy** (*trusted*) - the newest version of everything, decrypted, on the
backup server - is kept up to date as well, for the day the repository password is
lost.

It is set up from the plugin. On the backup server itself you only start it.

The operator of a sync server can have **the whole server** backed up by one too (1.1.2): everything in its data folder,
which stays ciphertext to the backup server. How: `docs/SERVER.md`, "Backing up the whole server".

How it is built and why: `docs/PHASE6.md`, the whole server: `docs/SERVERBACKUP.md`.

## What it can and cannot do

- **It reads, it never writes.** A vault is connected with a backup key that reads
  that one vault and nothing else. A stolen backup server cannot change or delete
  a note.
- **Whoever runs it can read every vault connected to it.** Its data volume holds the
  keys of those vaults, restic passwords pass through it, and the decrypted copies are
  plaintext. It is for you, or a household - not a service for strangers.
- **A vault has one backup server.** Connecting another replaces it; the first one's
  backups stay where they are.
- **The sync server learns nothing new.** It only relays between your device and the
  backup server, and what it relays is encrypted between the two with a key that
  depends on a secret only the two know, which never leaves either.
- **It backs up what your devices show** (0.9.9): every change is checked against its
  author's signature - the account's own signing key, which a device hands over when it
  connects, and the contacts' keys from the account's settings - and one nobody who may
  write in the note signed is left out, as every device leaves it out. A sync server, or
  someone who left a share, cannot slip text of their own into a backup.
- **A vault is connected with an invitation, once.** The operator makes one per
  person (`mycel-backup invite`); it connects one vault, once, within a
  week. From then on the vault has a secret of its own with the backup server - kept
  in the account's encrypted settings, so all its devices and nobody else reach it -
  and the backup server knows which account the vault belongs to. Nobody else can see
  it, start it, change where it goes or take it over, not even with an invitation of
  their own.

## Running it

You need Linux with Docker, and a sync server the backup server can reach.

**With the installer**, in the folder the backup server should live in (it asks for that too):

```bash
curl -fsSL https://raw.githubusercontent.com/johnnyjack123/mycel/1.1.1/install/backup.sh -o install-backup.sh
bash install-backup.sh
```

It downloads `docker-compose.backup.yml`, asks for every setting below with an explanation and a default, writes them to
a `.env` readable only by you, and starts the backup server and makes the first invitation if you like. In the sync
server's folder it adds its settings to that `.env`, changing nothing in it. It asks which version to run: *stable*, the
newest release, or *newest*, every push to `main` (the image's `edge`) - beside a sync server that runs it, that one is
suggested. Run again in the same folder, it brings the `.env` up to date as the sync server's installer does
(`docs/SERVER.md`): it keeps every setting, asks only about those it lacks and which version to run, and restarts the
backup server if you like.

**By hand**: two files from this repository, `docker-compose.backup.yml` and `docs/backup.env`.

```bash
cp backup.env .env                    # then edit it: the sync server, its three folders
docker compose -f docker-compose.backup.yml up -d
docker compose -f docker-compose.backup.yml exec mycel-backup mycel-backup invite Anna
```

The last line prints an invitation for Anna; pass it on as you would a password. It
waits until the running backup server answers the invitation at the sync server and
says so - or says why not.

**Its three folders**, each set in `.env`:

| `.env` | In the container | What lies there |
|---|---|---|
| `SERVER_DATA` (`./backup-data`) | `/data` | Its invitations, the keys of the vaults connected to it, their encrypted cache, rclone's remotes. |
| `ENCRYPTED_VAULTS` | `/encrypted` | The restic repositories of the vaults that keep theirs on the backup server: `<vault id>/`. |
| `DECRYPTED_VAULTS` | `/decrypted` | The decrypted copies: `<account name>/<vault name>/`. |

The backup server names the folders in them itself; nobody types a path. A vault's
id says nothing about it - `vaults` lists which id is which vault of whom. An account
name is not unique: a second account of the same name gets its account's id added
(`anna (3f2a9c01)/Notes`). The decrypted copy holds the vault itself at its top, so it
opens in Obsidian as a vault; its trash and settings lie beside the notes, in the
hidden `.mycel/`. Every backup brings it up to date and overwrites what was
changed in it - copy a note out before you edit it.

The encrypted folder may be a NAS share or a mounted cloud folder: restic encrypts
everything in it. The decrypted folder is plaintext: only a disk you trust - and if
you mount a cloud folder there, only a cloud that is your own, since its provider can
read every note otherwise.

No folder needs preparing: the image starts as root only long enough to hand each of
them - the folder itself, not what already lies in it - to the user it runs as
(`PUID`:`PGID`, 1000:1000 unless set), and runs as that user; so do its commands
through `docker compose exec`. Its data folder is `./backup-data` unless set, so the
file can lie next to the sync server's `docker-compose.yml`, whose is `./data`.

The operator's commands, all through `docker compose -f docker-compose.backup.yml exec mycel-backup mycel-backup …`:

| Command | What it does |
|---|---|
| `invite [name]` | An invitation for one person to connect one vault, or for the operator to connect the whole sync server, once, within 7 days. |
| `status` | Whether it reaches the sync server - and why not -, and which invitations it answers. |
| `check` | Tries the way to the sync server's relay from inside the container, now, step by step. |
| `invites` | The invitations not used yet. |
| `revoke <id>` | Withdraws an invitation. |
| `vaults` | The vaults connected: id, vault and account name, the invitation's name, the last backup, their two folders. |
| `disconnect <vault>` | Forgets a vault: its keys go, it is backed up no more. Its repository and decrypted copy stay. |
| `server-backups` | The whole sync server's backups, if it is connected. |
| `server-restore <id>` | Lays one of them out in `restored/` beside the repositories, to put into the sync server's data folder. |
| `server-confirm` | Much of the server vanished and that is right: lets go of old backups again. |
| `server-disconnect` | Forgets the sync server: its key and the copy go. Its repository stays, and its password is shown. |

The running backup server takes each of them up within seconds.

Updating: `docker compose -f docker-compose.backup.yml pull && docker compose -f docker-compose.backup.yml up -d`. Like the
sync server's, the image's `latest` moves only with a release (a minor version); `edge` is what `main` builds. When a
release's notes list new server settings, run the installer again instead: it adds them and restarts the backup server.

| Variable | Default | Meaning |
|---|---|---|
| `MYCEL_BACKUP_TAG` | `latest` | The image run: `latest`, the newest release; `edge`, every push to `main`; or a release, `1.1` or `1.1.0`. |
| `MYCEL_SERVER` | — (required) | The sync server, `wss://…` as devices are given it - or any address this container reaches it by (see "When connecting fails"). |
| `MYCEL_BACKUP_NAME` | the host name | What devices are shown it as. |
| `MYCEL_BACKUP_ALLOW_HOSTS` | none | Hosts in the backup server's own network a backup task may name as its cloud location - a NAS with a rest-server, `nas.lan,192.168.1.20`. Every other location that names, or resolves to, a private, loopback or link-local address is refused before restic starts (0.9.9): whoever is paired here writes the task, and restic would knock on any address in this network for them. |
| `SERVER_DATA` | `./backup-data` | Its own data, mounted at `/data`. |
| `ENCRYPTED_VAULTS` | `./encrypted-vaults` | The repositories kept on the backup server, mounted at `/encrypted`. |
| `DECRYPTED_VAULTS` | `./decrypted-vaults` | The decrypted copies, mounted at `/decrypted`. |
| `RAM_DISK` | `1g` | The memory a vault's notes may take during a backup. |
| `MYCEL_BACKUP_DEBUG` | `false` | More in the log. |
| `PUID`, `PGID` | `1000` | The user and group it runs as; the image hands its folders to them at every start. |

The container's own paths, if you run it some other way: `MYCEL_BACKUP_DATA`
(`/data`), `MYCEL_BACKUP_ENCRYPTED` (`/encrypted`),
`MYCEL_BACKUP_DECRYPTED` (`/decrypted`), `MYCEL_BACKUP_WORK`
(`/run/mycel-backup`, the RAM disk), `MYCEL_RESTIC` (restic).

**Memory.** Notes and canvases lie in the RAM disk during a run, decrypted; pictures,
PDFs and other files never do - they stream into restic one at a time. A vault of
5000 notes takes a few dozen megabytes. A vault bigger than the RAM disk fails its
backup with "no space left"; give it more.

**The data folder** holds the invitations, the keys and secret of every vault
connected, an encrypted cache of them (so a backup fetches only what changed) and
rclone's remotes. Back it up only if you want to keep the connections; losing it means
connecting the vaults again with new invitations, and setting rclone's remotes up
again, nothing more - the repositories are not in it. A
vault connected again finds its repository in its folder and carries on with it,
given the password it had.

With a whole sync server connected, the folder also holds a copy of that server's data folder, as large as it is
(`servers/`): only what changed travels then. Lost, it is fetched again.

**What it touches** (1.1.11): only its four folders, and a link in one of them that leads out is not followed. In
`encrypted/` the backup server itself can only read and make folders; restic alone changes or deletes what is in a
repository. The folders are recognised by their inode numbers, so a network share has to keep those the
same; one that does not is refused.

### Keeping it out of your network

Whoever takes the container over - through a flaw in the backup server, restic, rclone
or Node - has what the container has: the keys of the vaults connected to it, and the
network. The compose file leaves it only the capabilities its start needs and sets
`no-new-privileges` (0.9.34, `docs/SERVER.md`); without the Docker socket mounted and
without `privileged`, getting from the container onto the host takes a flaw in the Linux
kernel itself, so keep the host updated. The network is the open side: by default a
container reaches everything its host reaches - the router's page, a NAS, the host's own
SSH. Close it on the host. Docker leaves the chain `DOCKER-USER` to you for that and never
rewrites it; the host's own services - SSH, Pi-hole's page - are reached through `INPUT`
instead.

Give the backup server's network a fixed name, in `docker-compose.backup.yml` (on a running
setup, `docker compose -f docker-compose.backup.yml down` first, then `up -d`):

```yaml
networks:
  default:
    driver_opts:
      com.docker.network.bridge.name: br-mycel-backup
```

Then, on the host as root - the addresses are examples. Let through the address the sync
server's name resolves to *inside the container* (`mycel-backup check` shows it) and a NAS
you named in `MYCEL_BACKUP_ALLOW_HOSTS`; everything else in private address space is
refused, the internet stays open for the clouds:

```bash
iptables -N MYCEL-BACKUP 2>/dev/null || iptables -F MYCEL-BACKUP
iptables -A MYCEL-BACKUP -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
iptables -A MYCEL-BACKUP -o br-mycel-backup -j RETURN    # its own network: the sync server's container, in one compose project
iptables -A MYCEL-BACKUP -d 192.168.1.10 -p tcp -m multiport --dports 443,1234 -j RETURN    # the sync server
iptables -A MYCEL-BACKUP -d 10.0.0.0/8 -j REJECT
iptables -A MYCEL-BACKUP -d 172.16.0.0/12 -j REJECT
iptables -A MYCEL-BACKUP -d 192.168.0.0/16 -j REJECT
iptables -A MYCEL-BACKUP -d 100.64.0.0/10 -j REJECT
iptables -A MYCEL-BACKUP -d 169.254.0.0/16 -j REJECT
iptables -C DOCKER-USER -i br-mycel-backup -j MYCEL-BACKUP 2>/dev/null || iptables -I DOCKER-USER -i br-mycel-backup -j MYCEL-BACKUP
# The host itself, on every one of its addresses:
iptables -C INPUT -i br-mycel-backup -m conntrack --ctstate NEW -j REJECT 2>/dev/null || iptables -I INPUT -i br-mycel-backup -m conntrack --ctstate NEW -j REJECT
```

Name resolution keeps working: Docker answers the container's queries itself and asks on from
the host. Try it - this should print `refused`:

```bash
docker compose -f docker-compose.backup.yml exec mycel-backup sh -c 'wget -q -T 3 -O /dev/null http://192.168.1.1 && echo reached || echo refused'
```

The rules are gone after a reboot unless kept: `iptables-save > /etc/iptables/rules.v4` with
the package `iptables-persistent`, for example. With IPv6 on Docker's networks, the same with
`ip6tables` for `fc00::/7` and `fe80::/10`. The sync server's container can be closed in the
same way; it needs nothing in your network at all.

### When connecting fails

"No backup server answers this invitation" in Obsidian means the sync server knows no
backup server for it. `mycel-backup status` on the backup server says why:

- **NOT connected**, with a reason: the container does not reach the sync server at
  `MYCEL_SERVER`; `check` tries it step by step. On the same host as the
  sync server, a container often reaches neither the public address (the router does
  not loop it back) nor the host's LAN address (a firewall such as ufw drops traffic
  from Docker's networks). What works there:
  - both compose files in one folder - one compose project, one network - and
    `MYCEL_SERVER=ws://mycel:1234`, the sync server's container;
  - or `network_mode: host` for the backup server in `docker-compose.backup.yml` and
    `MYCEL_SERVER=ws://127.0.0.1:1234`. It needs no port of its own, so
    nothing else changes.

  On another machine, use an address it reaches the sync server by, such as
  `ws://192.168.1.10:1234`. It does not have to be the address your devices use; it
  only has to be the same server. **`ws://`, not `wss://`, on the sync server's own port:** it speaks no TLS
  there - `wss://` is for an address with TLS in front of it, a reverse proxy. The
  backup server asks the sync server over HTTP when a connection fails without a
  reason, and `status` then says which it is. Behind a reverse proxy, `/relay` must
  be passed on as a WebSocket, like `/vault/`.
- **HTTP 403** (or 401) on `/health`: something in front of the sync server refuses the
  backup server - the sync server itself never answers so. `check` shows the address the
  name resolves to inside the container and who answered. A container often resolves
  differently from your devices: Docker falls back to public DNS when the host's
  resolver is `127.0.0.1` (a Pi running Pi-hole), so it reaches the public address
  and takes another way. Give the container your DNS (`dns: [<Pi-hole's LAN
  address>]` in the compose file) or pin the name (`extra_hosts:
  ["sync.example.com:<the proxy's address>"]`), and let the proxy's access list admit
  the address the container comes from. A filter on the user agent would see `node`.
- **connected**, but the invitation **NOT answered**: the running backup server has
  not taken it up - made with another data folder than the one it runs with, or
  already used or withdrawn (`invites` lists the open ones).
- No status at all: the backup server has not run with this data folder.

## Setting it up in Obsidian

*Settings → Mycel → Backups*:

1. **Connect a backup server…** - the invitation and your password. Your other
   devices find it in the settings by themselves. A vault has one backup server:
   connecting another replaces it.
2. **Back up this vault** - its backup task, asked for right after connecting:
   - **The repository**: *on the backup server* - in its folder for encrypted vaults,
     under the vault's id - or *in a cloud*: a location restic reaches,
     `s3:s3.amazonaws.com/bucket/obsidian`, `b2:bucket:obsidian`,
     `rest:https://…`, `azure:…`, `gs:…`, `sftp:user@host:/backups/obsidian`, with the
     credentials it needs (`AWS_ACCESS_KEY_ID`, …) - or `rclone:<remote>:<path>` for any
     cloud rclone knows (see "A cloud through rclone" below). For `sftp:` the backup
     server needs an SSH key: mount it with a `known_hosts` at `/home/node/.ssh` (for
     `PUID` 1000).
   - **The repository password**: "Make one" makes a strong one. It is kept in your
     account's settings, end-to-end encrypted, so every device can show it - the eye
     next to the repository, rather than the clipboard, whose history may keep it.
     **Write it down as well**: without it nobody can read the repository.
   - **How long backups are kept**: a preset, or numbers of your own - the last so
     many, and the newest of each of so many hours, days, weeks, months, years.
   - **Decrypted copy (trusted)**: also the newest version of everything, decrypted, in
     the backup server's folder for decrypted vaults - whether the repository lies
     there or in a cloud. It follows only once the repository took the backup, so
     what it deletes is in a snapshot first.
3. The first backup runs as soon as the task is saved. **When** after that: every
   night at three unless you choose otherwise - *On these days*, a button per day
   (all seven are every day; workdays only, or Sundays only, work too) and the hour
   and minute -, or every hour, or every 6 hours, or only by hand -, and **Back up
   now** whenever you like. The settings say when the next backup comes.

**When it backs up.** A time of day goes by the clock of the device that set it - its
time zone, summer time included -, not the container's, which runs in UTC. A backup
that is due first waits for nobody to write in the vault: once its notes and files
stayed as they were for five minutes, it runs - a device that is merely connected
holds nothing up, and after an hour it runs whatever goes on. Taking a backup while
someone writes would not harm it: the backup server reads the vault's encrypted log,
not files half written, so at worst a note is caught mid-sentence and the next backup
has the rest. *Back up now* and the backup before a rollback never wait. The settings
say when a backup waits, and until when at the latest.

The pencil changes the task afterwards: how long backups are kept, the credentials,
the decrypted copy and when it waits. The repository's place and password stay - for
another repository, remove the task (the bin; the repository stays where it is) and
set up a new one. A repository kept on the backup server is always the vault's folder
there: a new task finds the one from before and takes it up again with its password,
and refuses another password.

The backup server checks the task before it is saved: whether it can write its
folders, whether the repository opens with that password (it is made where there is
none), whether the copy's folder is empty or its own. It shows how each backup went;
Obsidian tells you when a backup failed, when the decrypted copy waits, when it was
never given a task, or when there was no good backup for a while - also when the
backup server cannot be reached.

**After a password change** the device that made it hands every backup server a new
key at once, over the vault's own connection; a password change ends the old keys,
as it signs out every other device. One that was not reachable then says so in the
settings: *Connect again…* asks for the password - no new invitation is needed. Only
a backup server that lost the vault (its operator disconnected it, or its data volume
is gone) needs a new invitation; until then it looks like one that cannot be reached.

**Connecting the same vault again** with a new invitation replaces its connection;
its task carries on.

### A cloud through rclone

The image has [rclone](https://rclone.org), through which restic reaches Google
Drive, OneDrive, Dropbox, Nextcloud and WebDAV, pCloud, Mega and most others. Its
operator sets a cloud up once, as a *remote*, on the backup server:

```bash
docker compose -f docker-compose.backup.yml exec mycel-backup rclone config
```

It asks for the kind of cloud and its credentials. For a cloud you sign in to in a
browser it says so and prints a command (`rclone authorize …`) to run on a computer
with a browser and rclone; its answer goes back into the prompt. The remotes lie in
the data folder (`rclone/rclone.conf`): they survive an update, and rclone keeps the
tokens it renews there. `rclone config` runs as the backup server's user, also
through `docker compose exec`. Then, in the task: *In a cloud*, location
`rclone:<remote>:<path>` - for a remote called `gdrive`, `rclone:gdrive:obsidian`.
The cloud's credentials then lie on the backup server, not in the vault's settings;
restoring elsewhere needs rclone with the same remote (`rclone config` there, or that
`rclone.conf`).

**The decrypted copy waits** when more than half of the vault's notes, or more than
half of its files, are gone - measured against the most the vault had at the backups
the copy followed in the week before: the sync server may have lost data, and the
copy must not follow that. Measured against the last backup alone, a loss spread over
two backups went through, each half below the limit (0.7.18). Notes and files are
counted apart, so a vault of many pictures that lost its notes is caught too; fewer
than ten of either are not counted. The share is the copy's own setting - 10 to 90 %,
or never. Every backup is measured, those started by hand too. The restic backups go
on as always. Obsidian asks about it in a window over everything - when the settings
open, whatever the tab, and at once when a backup holds the copy while they are open;
the backup notice opens it with a click. It says how many notes and files there are
now and at most in the week before. If you deleted them on purpose, *Let the copy
follow*: the window stays until that backup is done and a notice says what was
removed. *Not now* leaves it waiting - the Backups tab keeps a *Decide…* for later.
Letting it follow, or setting the guard to never, starts the measuring afresh. Deleted notes stay in the copy's hidden
trash (`.mycel/trash/`) as long as the vault's trash keeps them.

**Every backup is kept** (0.9.13) after a backup that saw as much vanish as the guard holds
the copy for - with or without a decrypted copy - or found another history of some notes on
the sync server than the one it followed (a server restored from a copy, or rolled back):
that backup is made, but restic forgets none of the earlier ones, and neither do the
backups after it, past the retention, until you confirm. A backup is what is left when the
sync server lost data - and a sync server taken over could hand out older states backup
after backup, until the retention had let go of every good one. The same window asks,
titled *Every backup is kept* when the copy does not wait: *Confirm* if it was on purpose -
you deleted that much, or restored the sync server yourself -, and the retention applies
again from that backup on. Setting the guard to never ends a hold for what vanished, not one
for another history. Meanwhile a backup with nothing changed still starts no restic.

## What a backup holds

```
<Vault>/                     the vault: notes, canvases, pictures, PDFs, the notes others share with you
<Vault> (trash)/             what the trash can still restore, under its last path
<Vault> settings.json        the account-wide settings (without contacts, without backup settings)
```

restic keeps it as two snapshots per backup: one of the notes (`<Vault>/` with its
notes and canvases, the trash's notes, the settings), and one stream of all other
files, `<Vault> files.tar`, made only when a file changed. The decrypted copy holds
all of it in one folder: the vault at its top, the trash in `.mycel/trash/`,
the settings in `.mycel/settings.json`.

Every backup is checked: every note's path and size in the new snapshot, the newest
notes read back byte for byte; once a day restic's own check of the whole repository;
once a week a part of the stored data is read in full - each week the next, so all of it
in turn: 10 % a week unless set otherwise in *Backups* - and every file of the files
snapshot is read back and compared by its hash. The decrypted copy is compared with each
file's hash while it is written, and once a week a part of it is read again from the disk;
what is damaged or gone is written anew at once (1.1.3). The *Checks* card in *Backups*
shows when each of these last ran and what came of it, and a notice says when one failed.
Every run is also a line or a few in `logs/vault-<vault id>.log` in the data folder,
each with its level (`INFO`, `WARN`, `ERROR`): `grep ERROR /data/logs/*.log`. A run that finds nothing changed since
the last one - every note and file, and the retention, as they were - starts no restic
at all and says so: the last snapshot holds the vault as it is (0.8.15). The log names
how long each step of a run took, for a run that seems slow.

### When a check fails

A check that found an error is tried again with the next one - the repository's daily, a part read in full weekly -, and
an error that does not come back (a cloud not reached) is over with it. Until then **no backup is let go of**, whatever
the retention says (1.1.13): which of them still reads is not known. The backups go on, and the repository only grows.

An error that stays is a damaged piece on the disk, and it is yours to repair. Look at the disk first, and copy the
repository elsewhere if you can. Then see what restic says, as the user the backup server runs as (`PUID`:`PGID`). It
asks for the repository's password: a vault's is in *Backups* on a device; the whole sync server's was shown when it was
connected, and its repository is `/encrypted/server-<server id>`:

```bash
docker compose -f docker-compose.backup.yml exec -u 1000:1000 mycel-backup restic --no-cache -r /encrypted/<vault id> check --read-data
```

It names the damaged pack and the two commands that take it out of the repository, run in the same way:

```bash
… restic --no-cache -r /encrypted/<vault id> repair packs <pack id>
… restic --no-cache -r /encrypted/<vault id> repair snapshots --forget
```

What only that piece held is gone from the older backups; everything else in them stays, and the next run
stores anew what the vault holds now. Once the checks pass again, the retention goes on as set.

## Rolling back from Obsidian

The plugin's *Time Machine* (for the vault, or a folder from its menu) takes the vault
back to a moment from the history on the sync server - and where that no longer
reaches, from the newest backup at or before that moment on a backup server, read back
over the same encrypted connection; nothing to restore by hand. With *Backups too* in
the Time Machine, every backup older than the history is a tick of its own to look at
(this needs the backup server of 0.8.11 or newer). Before anything changes, the backup
server makes a fresh backup (forgetting no older one this time, so the backup rolled
back from stays); so it does before the past is shown at all, and before a single note or
file is restored - done at once when nothing changed since the last one. A rollback's copy in
the plugin folder is compared with the backup by hash and goes when they match. See the
README.

## Restoring

With restic on any computer (or in a container: `docker run --rm -it -v …:/repo restic/restic …`):

```bash
export RESTIC_REPOSITORY=/srv/obsidian-backups/encrypted/<vault id>   # or the cloud location
export RESTIC_PASSWORD='the repository password'
restic snapshots                                   # every backup; tags "notes" and "files"
restic diff <older notes snapshot> <newer one>     # which notes changed in between
restic restore <notes snapshot> --target ~/restore
restic dump <files snapshot> "/<Vault> files.tar" | tar -x -f - -C ~/restore
```

A single note: `restic restore <snapshot> --target ~/restore --include "/<Vault>/Folder/Note.md"`.
A single picture: `restic dump <files snapshot> "/<Vault> files.tar" | tar -x -f - -C ~/restore "<Vault>/Pictures/x.png"`.

`~/restore/<Vault>` can be opened in Obsidian as a vault of its own. To bring notes
back into the vault that syncs, copy them in one by one: copying an old version over
a note makes that old version the newest everywhere.

## Without Docker

For trying it on a laptop: restic on the PATH (or `MYCEL_RESTIC`), then

```bash
MYCEL_SERVER=ws://localhost:1234 MYCEL_BACKUP_DATA=./backup-data \
MYCEL_BACKUP_ENCRYPTED=./encrypted-vaults MYCEL_BACKUP_DECRYPTED=./decrypted-vaults \
npm run start:backup
# in a second terminal:
MYCEL_BACKUP_DATA=./backup-data node packages/backup/bin/mycel-backup.mjs invite me
```

Outside Linux there is no RAM disk; the notes then lie in the system's temporary
folder during a backup.
