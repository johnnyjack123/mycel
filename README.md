# Mycel

> [!IMPORTANT]
> **This repository is a mirror.** It holds the plugin as it was released, for Obsidian to install. Mycel is developed in
> **[johnnyjack123/mycel-dev](https://github.com/johnnyjack123/mycel-dev)** - the servers, the tests and the documentation are there. Please go there for
> [bugs and ideas](https://github.com/johnnyjack123/mycel-dev/issues) and to [contribute](https://github.com/johnnyjack123/mycel-dev/blob/main/CONTRIBUTING.md); neither is taken here.

Sync your vault across your own devices and work on notes together with others, live -
end-to-end encrypted, through a server you run yourself.

- **Sync and sharing in one plugin.** Your own devices and the people you work with: share a single note or a whole
  folder, to edit or only to read, and see everyone's cursor live in Obsidian's own editor.
- **No conflicts in your notes.** Edits from every device and every person merge by themselves, letter by letter,
  offline too. No conflict copies, nothing overwritten.
- **Easy to use.** Once signed in, it runs in the background. Sharing and a fine-grained version history are in the
  menus you already know.
- **Simple to set up.** The server is a single Docker container. An installer asks for every setting, explains it and
  hands you the first invite code.
- **Backups built in.** An optional backup server of your own, configured from the plugin, makes incremental backups of your
  vault on a schedule against data loss - every version kept, locally or in a cloud. It can back up the whole sync server too.

> [!WARNING]
> **Still being tested - a backup first is mandatory.** Mycel is young and is still being tried on real devices.
> Bugs, including critical ones that damage or lose notes, cannot be ruled out. Before you install it, make a
> complete copy of your vault - every vault you connect - and keep backing it up while you use Mycel. Mycel comes with a
> [backup server](https://github.com/johnnyjack123/mycel-dev/blob/main/docs/BACKUP.md) of its own that makes this easier, but it does not replace backups made by hand: it
> can be affected by bugs as well.

> [!NOTE]
> **Written entirely with AI.** All of Mycel's code - the plugin and the server - was written by an AI (Claude, by
> Anthropic) under its author's direction. Every feature was tried out by a human on real devices, so far mostly on
> desktop. Its security was checked by repeated audits, also done by AI, not by a human security expert. The audit
> reports are in [`docs/`](https://github.com/johnnyjack123/mycel-dev/tree/main/docs/).

## What you need

- **A server of your own.** Mycel uses no service of ours or anyone else's: you run the Mycel sync server - a Docker
  image - somewhere all your devices can reach. Without it the plugin does nothing.
- **An account on that server.** Every feature needs one. You create it in the plugin, with an invite code from the
  server (or freely, if you open registration on your server).
- **Obsidian 1.13.1 or newer**, on desktop or mobile. An older Obsidian gets the last version made for it, Mycel 1.1.1.

**Network use.** The plugin connects to the sync server you enter, and to nothing else: to sync your vault, the notes
shared with you and your contacts, over a WebSocket and HTTPS. If you set up a backup server of your own, it is reached
through that same sync server. Everything is encrypted on your device before it leaves it - the server stores and
relays only ciphertext. There is no telemetry, and nothing outside your vault is touched. Links, if your server allows
them, change nothing here: the browser opening one loads its page from your sync server and talks to it alone.

## What it does

- **Syncs your vault**: every note is a CRDT, so changes from several devices merge by themselves, offline too, and
  nothing is overwritten. Pictures, PDFs and canvases sync as encrypted versions. A canvas changed in two places is
  merged card by card (since 1.2); any other file is kept twice then.
- **Shares notes and folders** with contacts, to edit or only to read, with everyone's cursor in Obsidian's own
  editor. Contacts are added with one-time friend codes, so the server cannot slip in a key of its own. When a share
  ends, everyone keeps their copy.
- **Shares through a link** (since 1.1, when your server allows it): a note or a folder opened in any browser, without
  an account - to read, or to edit live with everyone else, offline too; printed or downloaded as Markdown from there.
  A link expires when you choose and can be revoked at any time.
- **Keeps the past**: the history of every note, a trash for notes and files, and a Time Machine that shows the vault,
  a folder or a note as it was - in your own files, read-only - and restores it.
- **Backs up** to a backup server of your own, which keeps every version in a [restic](https://restic.net) repository,
  locally or in a cloud, and reads its backups again in turn to find a damaged one early.
- **Protects the account**: the password never leaves the device, a recovery code is the way back in, two-factor sign-in
  is optional, and *Replace all keys* is there after a device is stolen.

## Getting started

**1. Run the server.** On a machine with Docker, the installer downloads the compose file, asks for every setting with
an explanation (a random signing key already suggested), starts the server and makes the first invite code:

```bash
curl -fsSL https://raw.githubusercontent.com/johnnyjack123/mycel/1.2.3/install/server.sh -o install-server.sh
bash install-server.sh
```

It asks which version to run: *stable*, the newest release, or *newest* - every change as it is made, not yet released,
for trying what comes next on a server of its own. The address is the newest release's; this README always gives it.

**Bringing `.env` up to date:** run the installer again in the server's folder, with the same two commands. It keeps
every setting there, asks only about the ones it lacks and which version to run, adds them below the others and restarts
the server if you like. A release that brings new server settings lists them in its notes under *New server settings*.

By hand instead: take `docker-compose.yml` and `docs/server.env` from this repository, then

```bash
cp server.env .env                         # set MYCEL_JWT_SECRET: openssl rand -base64 48
docker compose up -d
docker compose exec mycel mycel invite     # a code for one new account
```

Your devices reach it as `ws://<host>:1234`, or as `wss://<your domain>` behind a reverse proxy with TLS. The proxy
must pass WebSocket upgrades on `/vault/` and `/relay` (and `/link/` with links on) and allow request bodies of 64 MB;
set `MYCEL_TRUST_PROXY` to the proxy's address. Sharing through links is off unless the installer, or `MYCEL_LINKS=on`
in `.env`, turns it on; it needs the server reachable from wherever links are opened.

What you run on the server later, in its folder:

```bash
docker compose exec mycel mycel invite                    # a code for one new account, valid once
docker compose exec mycel mycel user list                 # every account by id: created, recovery code, 2FA, backup keys;
                                                          # each vault's id, size and last change
docker compose exec mycel mycel user remove <accountId>   # remove an account; whoever it shared with keeps a copy
docker compose exec mycel mycel user 2fa-off <accountId>  # someone lost their phone and has no recovery code
docker compose exec mycel mycel vault remove <vaultId>    # delete one vault: locked at once, restorable for 7 days
docker compose exec mycel mycel vault restore <vaultId>   # take it back within those 7 days
docker compose pull && docker compose up -d               # update the server; ./data stays
bash install-server.sh                                    # a release's new settings into .env, or another version
docker compose logs -f mycel                              # follow its log
```

Back up the folder `./data` with `.env`: it is everything the server holds. A backup server does it on a schedule (since 1.2),
without being able to read anything in it - connected with `mycel backup connect <invitation>` on the sync server, restored
as a whole: [`docs/SERVER.md`](https://github.com/johnnyjack123/mycel-dev/blob/main/docs/SERVER.md), "Backing up the whole server". Names are never listed - everyone finds
their account id and vault id in the plugin's settings. Quotas, what the server can see, and running it without Docker:
[`docs/SERVER.md`](https://github.com/johnnyjack123/mycel-dev/blob/main/docs/SERVER.md).

**2. Install the plugin.** In Obsidian: *Settings → Community plugins → Browse*, search for *Mycel*. Or by hand: put `main.js`,
`manifest.json` and `styles.css` from the [latest release](https://github.com/johnnyjack123/mycel/releases/latest) into
`<vault>/.obsidian/plugins/mycel/`, then turn *Mycel* on under *Community plugins*.

**3. Connect.** A setup guide opens by itself: the server's address, then *Create account* with a name, the invite
code and a strong password. **Write down the recovery code it shows** - nobody can reset your password, not even the
server's admin. On every other device, sign in with the same name, password and vault name.

**4. Optional: a backup server.** A small server of your own - a NAS, a home server, a Raspberry Pi, or the sync
server's machine - that backs your vault up on a schedule:

- It pulls the vault from the sync server, decrypts it in its memory and hands it to [restic](https://restic.net),
  which encrypts it again into a repository - on the backup server, or in a cloud (S3, B2, SFTP, and through rclone
  Google Drive, OneDrive, Dropbox, Nextcloud and most others). Every backup is kept for as long as you choose, and
  checked after it is made. If you like, a decrypted copy of the newest state is kept on it too, openable as a vault.
- It connects to the sync server itself, so nothing needs to be opened up for it; the sync server only relays,
  encrypted between your device and the backup server. It reads a vault and never writes: a stolen backup server
  cannot change a note. But whoever runs it can read every vault on it - it is for you or your household.
- The Time Machine reaches into its backups too, for moments the history on the sync server no longer holds.

On a Linux machine with Docker, the installer asks for the sync server's address and the backup server's folders,
starts it and makes an invitation:

```bash
curl -fsSL https://raw.githubusercontent.com/johnnyjack123/mycel/1.2.3/install/backup.sh -o install-backup.sh
bash install-backup.sh
```

Run again there, it brings the backup server's `.env` up to date as the sync server's installer does.

Then in Obsidian, *Settings → Mycel → Backups*: *Connect a backup server…* with the invitation and your password, and
set up the backup task - where the repository lies, its password (**write it down**: without it nobody can read the
backups), how long backups are kept and when they run.

What you run on the backup server later, in its folder:

```bash
alias backup='docker compose -f docker-compose.backup.yml'   # once per shell, to save typing

backup exec mycel-backup mycel-backup invite Anna     # an invitation for Anna: connects one vault, once, within 7 days
backup exec mycel-backup mycel-backup invites         # the invitations not used yet
backup exec mycel-backup mycel-backup revoke <id>     # withdraw an invitation
backup exec mycel-backup mycel-backup vaults          # the vaults connected: whose, the last backup, their folders
backup exec mycel-backup mycel-backup disconnect <vault>  # back a vault up no more; its backups stay
backup exec mycel-backup mycel-backup status          # whether it reaches the sync server - and why not
backup exec mycel-backup mycel-backup check           # try the way to the sync server, step by step
backup exec mycel-backup rclone config                # set up a cloud for rclone (Google Drive, OneDrive, ...)
backup pull && backup up -d                           # update it; backups and connections stay
backup logs -f                                        # follow its log
```

Its folders, a cloud through rclone, and restoring with restic on any computer, without Obsidian:
[`docs/BACKUP.md`](https://github.com/johnnyjack123/mycel-dev/blob/main/docs/BACKUP.md).

## Good to know

- **Two versions of a note**: what you type merges by itself. Both versions are kept only when a note changed as a
  file in two places at once (another program, two existing vaults meeting); *Compare versions* in the note's menu
  puts it together.
- **Names one device cannot use**: a note named `What now?` on a Mac keeps its old name on Windows and Android, which allow
  no `?` in a file's name, and goes on syncing there. A notice says so.
- **The cloud in the status bar** shows where the note in front of you stands - green when the server has everything,
  red while something waits to be sent, orange when it cannot sync and says why. Click it for the note's menu.
- **Everything else** is in the note's "…" menu, the right-click menu under *Mycel*, the command palette and the
  plugin's settings. *Copy the log* is for bug reports; the log never contains the text of a note.

## Privacy and limits

- The server sees no names, no note titles, no text - only random ids, who shares with whom, and when and how much was
  written.
- A forgotten password without the recovery code cannot be recovered. That is the price of the server knowing nothing.
- Conflicts keep both versions instead of choosing one: duplication can be cleaned up, a lost paragraph cannot.
- **Links are only as safe as the server serving their page.** The page a link opens comes from your sync server:
  whoever controls it, its container or the proxy in front could serve one that reads the links opened on it, and what
  they give - never an account, its other notes or its keys. Whoever has a link is in until it expires or is revoked;
  a guest's browser keeps what it was given until it is removed there; a guest's name is what they typed.

## More

Bugs and ideas: [issues](https://github.com/johnnyjack123/mycel-dev/issues) - add *Copy the log* from the plugin.
What each version changed: [`docs/CHANGELOG.md`](https://github.com/johnnyjack123/mycel-dev/blob/main/docs/CHANGELOG.md). Building, testing and how it works inside:
[`docs/DEVELOPMENT.md`](https://github.com/johnnyjack123/mycel-dev/blob/main/docs/DEVELOPMENT.md).

Licensed under the [GNU Affero General Public License v3.0 or later](LICENSE.md).
