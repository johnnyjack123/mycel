# Mycel

Sync your vault across your own devices and work on notes together with others, live -
end-to-end encrypted, through a server you run yourself.

> [!WARNING]
> **Still being tested - a backup first is mandatory.** Mycel is young and is still being tried on real devices.
> Bugs, including critical ones that damage or lose notes, cannot be ruled out. Before you install it, make a
> complete copy of your vault - every vault you connect - and keep backing it up while you use Mycel. Mycel comes with a
> [backup server](docs/BACKUP.md) of its own that makes this easier, but it does not replace backups made by hand: it
> can be affected by bugs as well.

> [!NOTE]
> **Written entirely with AI.** All of Mycel's code - the plugin and the server - was written by an AI (Claude, by
> Anthropic) under its author's direction. Every feature was tried out by a human on real devices, so far mostly on
> desktop. Its security was checked by repeated audits, also done by AI, not by a human security expert. The audit
> reports are in [`docs/`](docs/).

## What you need

- **A server of your own.** Mycel uses no service of ours or anyone else's: you run the Mycel sync server - a Docker
  image - somewhere all your devices can reach. Without it the plugin does nothing.
- **An account on that server.** Every feature needs one. You create it in the plugin, with an invite code from the
  server (or freely, if you open registration on your server).
- **Obsidian 1.7.2 or newer**, on desktop or mobile.

**Network use.** The plugin connects to the sync server you enter, and to nothing else: to sync your vault, the notes
shared with you and your contacts, over a WebSocket and HTTPS. If you set up a backup server of your own, it is reached
through that same sync server. Everything is encrypted on your device before it leaves it - the server stores and
relays only ciphertext. There is no telemetry, and nothing outside your vault is touched.

## What it does

- **Syncs your vault**: every note is a CRDT, so changes from several devices merge by themselves, offline too, and
  nothing is overwritten. Pictures, PDFs and canvases sync as encrypted versions; a file changed in two places is kept
  twice.
- **Shares notes and folders** with contacts, to edit or only to read, with everyone's cursor in Obsidian's own
  editor. Contacts are added with one-time friend codes, so the server cannot slip in a key of its own. When a share
  ends, everyone keeps their copy.
- **Keeps the past**: the history of every note, a trash for notes and files, and a Time Machine that shows the vault,
  a folder or a note as it was - in your own files, read-only - and restores it.
- **Backs up** to a backup server of your own, which keeps every version in a [restic](https://restic.net) repository,
  locally or in a cloud.
- **Protects the account**: the password never leaves the device, a recovery code is the way back in, two-factor sign-in
  is optional, and *Replace all keys* is there after a device is stolen.

## Getting started

**1. Run the server.** On a machine with Docker, the installer downloads the compose file, asks for every setting with
an explanation (a random signing key already suggested), starts the server and makes the first invite code:

```bash
curl -fsSL https://raw.githubusercontent.com/johnnyjack123/mycel/main/install/server.sh -o install-server.sh
bash install-server.sh
```

By hand instead: take `docker-compose.yml` and `docs/server.env` from this repository, then

```bash
cp server.env .env                         # set MYCEL_JWT_SECRET: openssl rand -base64 48
docker compose up -d
docker compose exec mycel mycel invite     # a code for one new account
```

Your devices reach it as `ws://<host>:1234`, or as `wss://<your domain>` behind a reverse proxy with TLS. The proxy
must pass WebSocket upgrades on `/vault/` and `/relay` and allow request bodies of 64 MB; set `MYCEL_TRUST_PROXY` to
the proxy's address. Everything else - updates, accounts, quotas, what the server can see - is in
[`docs/SERVER.md`](docs/SERVER.md).

**2. Install the plugin.** In Obsidian: *Settings → Community plugins → Browse*, search for *Mycel*. Or by hand: unzip
`mycel-<version>.zip` from the [latest release](https://github.com/johnnyjack123/mycel/releases/latest) into
`<vault>/.obsidian/plugins/`, then turn *Mycel* on under *Community plugins*.

**3. Connect.** A setup guide opens by itself: the server's address, then *Create account* with a name, the invite
code and a strong password. **Write down the recovery code it shows** - nobody can reset your password, not even the
server's admin. On every other device, sign in with the same name, password and vault name.

## Good to know

- **Two versions of a note**: what you type merges by itself. Both versions are kept only when a note changed as a
  file in two places at once (another program, two existing vaults meeting); *Compare versions* in the note's menu
  puts it together.
- **The cloud in the status bar** shows where the note in front of you stands - green when the server has everything,
  red while something waits to be sent, orange when it cannot sync and says why. Click it for the note's menu.
- **Everything else** is in the note's "…" menu, the right-click menu under *Mycel*, the command palette and the
  plugin's settings. *Copy the log* is for bug reports; the log never contains the text of a note.
- **Backups with a backup server**: [`docs/BACKUP.md`](docs/BACKUP.md) - installed the same way, with
  [`install/backup.sh`](install/backup.sh).

## Privacy and limits

- The server sees no names, no note titles, no text - only random ids, who shares with whom, and when and how much was
  written.
- A forgotten password without the recovery code cannot be recovered. That is the price of the server knowing nothing.
- Conflicts keep both versions instead of choosing one: duplication can be cleaned up, a lost paragraph cannot.

## More

Bugs and ideas: [issues](https://github.com/johnnyjack123/mycel/issues) - add *Copy the log* from the plugin.
What each version changed: [`docs/CHANGELOG.md`](docs/CHANGELOG.md). Building, testing and how it works inside:
[`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md).

Licensed under the [GNU Affero General Public License v3.0 or later](LICENSE.md).
