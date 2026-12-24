# Running the server

## With Docker

CI builds the image once all tests have passed, starts it once as a smoke test and publishes it as
`ghcr.io/johnnyjack123/mycel-server`, for amd64 and arm64: **`latest`** only for a release, which is made from a minor
version alone (`1.1.0`), also as `1.1.0` and `1.1`; **`edge`** (and `sha-<commit>`) for every push to `main`, to try
what is being developed - never for a server others rely on. `docker-compose.yml` runs the one `MYCEL_TAG` names in
`.env`, `latest` unless set; the installer asks for it as *stable* or *newest*.

**With the installer**, in the folder the server should live in (it asks for that too):

```bash
curl -fsSL https://raw.githubusercontent.com/johnnyjack123/mycel/1.1.1/install/server.sh -o install-server.sh
bash install-server.sh
```

It downloads `docker-compose.yml`, asks for every setting below one by one, with an explanation and a default - a random
signing key already filled in -, writes them to a `.env` readable only by you, and starts the server and makes the first
invite code if you like.

**Run again in the same folder, it brings the `.env` up to date** (1.0.12): it keeps every setting there and asks only
about those it lacks - the ones a newer version brought -, adds them below the others and asks which version to run;
then it fetches the image and restarts the server if you like. A setting a hand-made `.env` names in a comment counts as
there. The `.env` as it was stays beside it as a copy, and so does one written anew, if you choose that instead. A
release that brings new server settings lists them in its notes, under *New server settings*, read from
`docs/server.env` and `docs/backup.env` (`scripts/settings.mjs`). In a folder the backup server shares, the `.env` is
always kept.

**By hand**, you only need two files from this repository, `docker-compose.yml` and
`docs/server.env`:

```bash
cp server.env .env           # then edit it
docker compose up -d
docker compose exec mycel mycel invite
```

The data folder `./data` next to `docker-compose.yml` needs no preparing: the image
starts as root only long enough to hand it to the user the server runs as -
`PUID`:`PGID`, 1000:1000 unless set in `.env` - and runs the server as that user. The
`mycel` command runs as that user too, also through `docker compose exec`.
Started as another user instead (`user:` in compose), it hands nothing over; the
server then stops at start if it cannot write the folder, saying so.

Updating: `docker compose pull && docker compose up -d` - `latest` moves only with a release, `edge` with every push to
`main`. The data folder stays. When a release's notes list new server settings, run the installer again instead: it adds
them and restarts the server. Another version is `MYCEL_TAG` in `.env`, or the installer run again.

**Hardened** (0.9.34): `docker-compose.yml` drops every capability but the five the start
needs - `CHOWN`, `DAC_OVERRIDE` and `FOWNER` to hand `./data` over, `SETUID` and `SETGID`
to run the server as `PUID`:`PGID` - and sets `no-new-privileges`, so nothing inside the
container gains a privilege again, through a setuid binary or otherwise. The server itself
runs as user 1000 with none of them. CI starts both images exactly so. Never mount the
Docker socket into it, and never run it `privileged`: either hands whoever takes the
container over the whole host. Kept to that, getting from a taken-over container to the
host needs a flaw in the Linux kernel itself - keep the host's kernel updated. What the
container can reach in your network is another matter: `docs/BACKUP.md`, "Keeping it out
of your network", applies to this container just as well.

Behind a reverse proxy with TLS, devices are given `wss://<your domain>`. The proxy
must pass WebSocket upgrades on `/vault/` and on `/relay` (backup servers) to port
1234 - and on `/link/` with `MYCEL_LINKS=on` (a browser opening a link); plain `ws://` on the port itself is what the
server speaks. A link's page opens offline only from an `https://` address: browsers keep a page for offline use only
from a secure one.

To build the image yourself instead: `docker build -t mycel-server .` in the
repository root, and point `image:` in `docker-compose.yml` at that name.

`invite` prints a code that lets one person create one account. In Obsidian:
*Settings → Mycel → Create a new account*, with a name, the code and a
password. The server never learns the name or the password: it finds an account by a
key derived from both together, and knows accounts only by random ids. Losing the
password means losing access to the encrypted notes (the devices keep their files).

Data lives in the `data` folder next to `docker-compose.yml`. Everything in it is
ciphertext or a random id. What the server can tell: which account ids exist, which note ids, who is
whose contact and who shares with whom by id, and when and how much was written.
Attachments - images, PDFs, every file that is not a note - lie encrypted under
`users/<account>/<vault>/blobs/`, named by a keyed hash of their content: the server
sees how many there are and how large, never a name or a byte of them.
`contacts.json` holds the contact pairs, open friend codes (as a hash) and messages
waiting for a device; without it, contacts would have to exchange codes again.

Backups of the notes themselves - decrypted, in restic repositories - are what a
backup server is for, which every account sets up for its own vaults: `docs/BACKUP.md`.
The sync server only relays to it (`/relay`) and hands it a read-only key.

**Back up the whole data folder, and keep `server.json` with `accounts.json`.** It holds
the server's id, which is part of every account's salt: a server with another id opens
no account, even with the right name and password. A backup server does it by itself: "Backing up the whole server"
below.

**What the server answered for is on the disk** (0.9.1): a change is acknowledged to a
device only once it is synced to the disk, not merely handed to the operating system - on
an SD card a power cut otherwise lost changes the device had already let go of. Every
other file is written whole under another name and renamed. Beside the data:

- `server.lock` - the one server running on this folder, kept fresh every ten seconds. A
  second server on the same folder does not start; one left by a server that was killed
  is waited out (half a minute) and taken over, so a restart right after a crash just
  takes a little longer.
- `accounts.lock` - for a moment, while the server or the CLI changes `accounts.json`: the
  CLI waits for the server and the server for the CLI, so neither undoes the other.
- `locks.json` - the vaults locked by the Time Machine on a device: a lock outlives a
  restart of the server for as long as its lease, two minutes, unless its device renews it.

The server leaves everything outside this folder alone (1.1.11): a link in it that leads somewhere else is refused, not
followed. To keep the data on another disk, mount that disk or make `data` itself the link, never a folder inside it. A
file in it with a second name (a hard link, as `cp -l` makes) is not written over either; copy the folder for real.

## Backing up the whole server

A backup server (`docs/BACKUP.md`) can back up this whole server as it lies in its data folder (1.1.2): ciphertext, which
the backup server cannot read either, in a restic repository with a history of its own. It is for the operator's
mistakes and for a disk that dies; what someone loses in a vault of theirs is what their own backups are for. Best on
another machine. Why it is built so: `docs/SERVERBACKUP.md`.

1. On the backup server, an invitation, as for a vault: `mycel-backup invite`.
2. Here: `docker compose exec mycel mycel backup connect <invitation>`. It prints the repository's **password**: keep it
   on neither of the two machines. The first backup starts within a minute.

```bash
docker compose exec mycel mycel backup status             # who backs this server up, when, and how the last one went
docker compose exec mycel mycel backup now
docker compose exec mycel mycel backup set every 12       # hours; 24 unless set
docker compose exec mycel mycel backup set at 03:30 Europe/Berlin
docker compose exec mycel mycel backup set keep 3 7 5 12 3   # last, daily, weekly, monthly, yearly; these unless set
docker compose exec mycel mycel backup set check 10       # percent of the repository read in full each week, in turn
docker compose exec mycel mycel backup off                # end it; the backups stay where they are
```

**What is checked** (1.1.3): after every backup the backup server looks at what it fetched - every room whole, every
file as long as its record says - and once a week at all of it; restic checks the repository every day and reads a part
of it in full every week, the next part each time. `backup status` shows how each went, and the backup server writes
every run into `logs/server-<id>.log` (`grep ERROR`). `mycel-backup server-check` on the backup server reads all of
it at once and restores the newest backup to look at it - run it now and then, it takes a while.

**Look at `backup status` now and then**: nothing else says that backups stopped. It warns when none went well for twice
the time between two. `NO EARLIER BACKUP IS LET GO OF` means more than half of the notes or files went within a week:
if that is right, `mycel-backup server-confirm` on the backup server.

**Restoring** - only the whole server, and everything since the backup is gone from it:

1. On the backup server: `mycel-backup server-backups` lists the states, `mycel-backup server-restore <id>` lays one out
   and says where, below its folder of repositories (`restored/<time>/restore`).
2. Stop this server, and copy that folder into its data folder as `restore`: `data/restore/restore.json` is there then.
3. Start it. It checks every file first; one missing or damaged, and it does not start, changes nothing and says so in its
   log. Otherwise what it had moves to `data/before-restore-<time>`, yours to delete once everything is as it should be.

On a new machine it is the same with an empty data folder; every device then signs in once again, and the backup server
is connected with a new invitation - it carries on with the repository it has. Without a backup server left, restic
alone does it: `docs/SERVERBACKUP.md`.

**What to expect:** every device that was further on notices, keeps what it has and asks once whether its notes or the
server's count. Passwords, shares and accounts are those of the backup: someone removed from a note since has to be
removed again, and an account made since is made anew - its notes are on its devices.

## `.env`

A template sits in `docs/server.env`:

| Variable | Default | Meaning |
|---|---|---|
| `MYCEL_TAG` | `latest` | Docker only: the image run. `latest`, the newest release; `edge`, every push to `main`, neither released nor audited - for trying what comes next on a server of its own, its devices on the plugin's `latest-build`; or a release, `1.1` or `1.1.0`. |
| `MYCEL_JWT_SECRET` | — (required with Docker) | Signs access tokens. `openssl rand -base64 48`. At least 32 characters, or the server does not start (0.9.8): every account holds a token, and a short secret falls to an offline search from it. Unset outside Docker, the server makes a random one and keeps it in its data folder (`jwt-secret`). |
| `MYCEL_TRUST_PROXY` | none | The reverse proxy's address as the server sees it (`10.0.0.1`), a subnet (`10.0.0.0/24`), a list (`10.0.0.1,10.0.0.2`) or `loopback` for one on the same machine. Its `X-Forwarded-For` then names the client: without it every request seems to come from the proxy, and ten wrong passwords from anyone block everybody's sign-in for 15 minutes. Never set it without a proxy in front: anyone could then write the header. |
| `MYCEL_REGISTRATION` | `invite` | `invite`: accounts only with a code from `invite`. `open`: anyone who reaches the server can create one. |
| `MYCEL_TOKEN_TTL` | `2592000` | Seconds a device stays signed in without being used. |
| `MYCEL_LOG_UPDATES` | `false` | A log line per document frame. |
| `MYCEL_MAX_FILE_MB` | `100` | The largest attachment taken. Larger files stay on their device. Raised later (restart the server), the devices learn it on their next connection and upload what stayed behind. The plugin shows it under All devices. |
| `MYCEL_QUOTA_MB` | none | What one account may store: its attachments and, since 0.9.9, the rooms it owns - every note's log and snapshots, index, settings, folders, each room counted with 4 KB more. Past it a device keeps what it writes and offers it again later. Set it with open registration (the server warns at its start otherwise): a stranger could fill the disk. |
| `MYCEL_PURGE_GRACE_S` | `600` | How long an attachment's content survives being cleaned up after its last upload. Leave it. |
| `MYCEL_LINKS` | off | `on`: notes and folders may be shared through a link that anyone opens in a browser, without an account, to read or to edit (1.1; "Links" below). The server then serves the page such a link opens at `/s/`. Links need the server reachable from wherever they are opened: the page, its sign-in and its WebSocket. Turned off again, existing links no longer open; their owners can still revoke them. |
| `MYCEL_PUBLIC_URL` | none | The address guests open links at (`https://notes.example.org`), when it differs from the one the devices use - a device may reach the server by an address of the home network no guest can. Unset, a link names the address the device that made it uses. |
| `MYCEL_WEB_DIR` | the image's | Where the built page of links lies (`npm run build -w @mycel/web` makes `packages/web/dist`). Leave it. |
| `PORT` | `1234` | Published port. |

## Accounts

```bash
docker compose exec mycel mycel invite                    # a code for one new account
docker compose exec mycel mycel user list                 # account ids, created, recovery code, 2fa, backup keys; each vault's id, size, last change
docker compose exec mycel mycel user remove <accountId>
docker compose exec mycel mycel user 2fa-off <accountId>  # a lost phone, no recovery code
docker compose exec mycel mycel vault remove <vaultId>    # one vault: locked at once, restorable for 7 days
docker compose exec mycel mycel vault restore <vaultId>   # taken back within those 7 days
```

There are no names to list: everyone finds their account id in the plugin's settings,
under *Signed in as*. A code works once. Sign-in and registration always answer after
one second, and an address that keeps failing is turned away for 15 minutes.

The admin cannot reset a password: the server holds no key that could open an
account. A forgotten password is what the account's **recovery code** is for - made
with every new account, and in the plugin's settings for older ones. It is checked
like a password, and an address trying unknown codes is turned away the same way.

Two-factor sign-in is the account's own choice, in the plugin's settings. Someone
who lost their phone and has no recovery code needs `user 2fa-off`: it lowers the
sign-in back to name and password, which are still needed - the admin gets no way
into anyone's notes from it. Five wrong codes block codes for that account for 15
minutes.

`user remove` stops the account from signing in at once. The running server then ends
everything it shared, within a few minutes: everyone a note was shared with keeps it
as a note of their own, with the history they could read. The server holds that part
for them for 90 days if none of their devices is online meanwhile. Then it deletes the
account's data. Only accounts removed this way are ever deleted.

`vault remove` deletes one vault of an account (0.9.24); the person tells you its id -
the plugin shows it in the settings, *Vault ID* - or you pick it by size and last change
from `user list`. The vault's id alone is enough: the server never gives one id to two
accounts, so the CLI finds the account itself and names it (0.9.25). `user list` marks a
deleted vault as such, with the day it is cleared - `vault restore` with that id takes it
back. Its owner can do the same from the plugin, with their password. The
vault is locked at once (from the CLI within five minutes, the server's next sweep): no
device of the account syncs it any more, and each shows a window saying so; the files on
the devices stay as they are. Its data stays for 7 days, and `vault restore` takes it
back until then - a vault you deleted only you take back, one its owner deleted they can
take back themselves. After that the server ends its shares - everyone in them keeps a
copy, as when an account goes -, leaves the shares others made into it, and deletes its
folder. Its record stays, marked as cleared: the id is never given out again.

## Links

With `MYCEL_LINKS=on` (1.1) a note or a folder can be shared through a link anyone opens in a browser, without an
account - to read, or to edit, create, rename and move notes in a folder; nothing is deleted through a link. The guest's
page is served by this server, at `/s/`; a link signs in there, reads its keys and pictures with a token for that share
alone, and syncs over `/link/<id>`. Nothing readable reaches the server through a link either: the secret lies in
the part of the address after `#`, which no browser sends.

- **Reachable from wherever links are opened** - from the internet, most likely: the page, its sign-in and the
  WebSocket. Set `MYCEL_PUBLIC_URL` when your devices reach the server by an address of your home network that no guest
  can; a link then names that address.
- **Behind a reverse proxy with TLS**, as for the devices: the proxy passes WebSocket upgrades on `/link/` as well, and a
  link's page opens offline only from an `https://` address.
- **The page comes from this server.** Whoever controls the server, its container or the proxy in front could serve a
  page that reads the links opened on it, and with them what those links give - never an account, its other notes or
  its keys. Keep the server and its host updated and safe.

The installer asks about links, also when it keeps an older `.env`. Turned off again, links no longer open, and the
plugin says the server does not allow them; their owners can still list and revoke them.

## Without Docker

```bash
copy docs\server.env .env      # Windows; cp on Linux/macOS. Then edit it.
npm install
npm run start:server
npm run cli -- invite
```

Both read the `.env` in the repository root, so the CLI writes to the same data
directory the server uses. Variables set in the shell win over the file, and a byte
order mark at its start (Windows PowerShell 5.1 writes one) is ignored.

Data goes to `packages/server/data`, or `MYCEL_DATA_DIR`. Without
`MYCEL_JWT_SECRET` the server makes a random secret on its first start and keeps
it in the data folder as `jwt-secret`, readable by its own user only (before 0.9.8
it used one built into the sources, which anyone could read). `HOST` defaults to
`0.0.0.0`.

Put TLS in front of it (a reverse proxy) as soon as it leaves your own network:
the notes are encrypted either way, but the access token is not. The proxy has to
pass WebSocket upgrades on `/vault/…` (the devices), `/relay` (backup servers,
and devices talking to them) and, with links on, `/link/…` (browsers opening a link). The server pings every connection on both every 30
seconds, so a proxy's idle timeout (nginx's is a minute) closes none of them; before
0.7.18 it did on `/relay`, and the backup server lost its connection every minute.
Let the proxy pass
request bodies of at least 8 MB - attachments travel in chunks of 4 MB, and nginx
refuses anything over 1 MB unless told otherwise (`client_max_body_size 64m;`, which
also covers large note snapshots). Set `MYCEL_TRUST_PROXY` to the proxy's address, so
that a sign-in that keeps failing blocks its sender and not everyone behind the proxy.
Since 0.9.9 a device sends its access token as a WebSocket subprotocol
(`Sec-WebSocket-Protocol`), a header no access log writes; before, it was in the URL, and the
server still reads it there from older plugins - as long as one of those is in use, keep the
proxy's access log off for `/vault/` and `/relay`, or out of anyone else's reach (Nginx Proxy
Manager keeps one per host under `/data/logs`). A proxy has to pass that header on, as every
WebSocket proxy does.

What the server takes is bounded (0.9.8, `docs/AUDIT.md`): requests without a valid
token are turned away before their body is read, signing in takes 64 KB at most, a
socket message 32 MiB, a share's title 16 KB and each key sealed with it 4 KB, a
note's list of attachments 4096 names, open friend codes 50 per account. A malformed
or oversized WebSocket message ends that connection, never the server.
