# Developing Mycel

What the README leaves out: building, testing, releasing, and how it works inside. The architecture, the invariants
every change must keep and the full list of test suites are in `CLAUDE.md` - the brief of the AI that writes the code,
and the reference for anyone working on it.

In these documents *the user* means the project's maintainer: the design records keep who decided what, and when.

## Requirements

- Node.js 22+ (npm workspaces). Node 20 is end-of-life, and jsdom, used by the self-tests, does not support it. CI
  builds on Node 24.
- No Docker is needed to develop: the images are built in CI only.

## Build the plugin

```bash
npm install
npm run build:plugin        # packages/plugin/main.js
npm run dev:plugin          # rebuilds on save
```

Copy `manifest.json`, `main.js` and `styles.css` from `packages/plugin` into `<vault>/.obsidian/plugins/mycel/` and turn
*Mycel* on in Obsidian.

The page a link opens in a browser (1.1) is a package of its own, which the server serves with `MYCEL_LINKS=on`:

```bash
npm run build -w @mycel/web # packages/web/dist, which the server reads (MYCEL_WEB_DIR)
```

## Run the server without Docker

```bash
npm install
npm run start:server        # reads the .env in the repository root, if there is one
npm run cli -- invite       # in a second terminal: a code for one new account
```

The running server takes the code at once. Server and CLI keep their data in `packages/server/data` - set
`MYCEL_DATA_DIR` for both, or neither. Other account commands: `npm run cli -- user list`, `npm run cli -- user remove
<accountId>`.

## Tests

```bash
npm run test:merge          # merge, reconcile, identity and crypto - no server, no DOM
npm run test:load           # the built bundle loads, starts and unloads
npm run test:sync           # the editor binding in real CodeMirror (jsdom)
npm run test:security       # every attack of the first audit
npm run test:files          # the servers touch nothing outside the folders they opened
```

`CLAUDE.md`, "Testing", lists every suite. The end-to-end ones need a server that lets them create accounts - always on
its own port and data folder, never the one you use:

```bash
PORT=1235 MYCEL_REGISTRATION=open MYCEL_DATA_DIR=/tmp/mycel-test-data npm run start:server
npm run test:vault -- ws://localhost:1235
```

## Releases and CI

`.github/workflows/build.yml` builds and tests everything on every push. The plugin's build and four groups of suites
run side by side - the backup server's, the audits in two halves, and everything else -, each about seven minutes;
releases and images follow once all of them passed. A suite that is added goes into the group that is shortest then.

- Every push to `main` refreshes the **`latest-build`** pre-release: `mycel-<version>.zip` (the plugin folder, for a
  first install into `<vault>/.obsidian/plugins/`), `mycel-<version>-update.zip` (the three files, to unzip over an
  install) and the loose `main.js`, `manifest.json` and `styles.css`. It also builds the server and backup images,
  starts each once and publishes them to `ghcr.io/johnnyjack123/mycel-server` and `mycel-backup` as `edge`.
- **A release is made from a minor version alone** (`1.1.0`, no `v`), after the audit before it: the tag publishes the
  release Obsidian's community directory installs from - `main.js`, `manifest.json` and `styles.css` alone, each attested
  (`gh attestation verify main.js --repo johnnyjack123/mycel`: built here, from the commit the tag names) -, and the
  images as `latest`, `1.1.0` and `1.1`. The installers are fetched from the release's tag: the release commit sets their
  `RELEASE` and the addresses in the README, `docs/SERVER.md` and `docs/BACKUP.md` to it, and `node scripts/settings.mjs
  check` fails on any that names another than the root's `manifest.json`. An installer takes the compose file from its
  release, or from `main` for *newest*. Patches between releases reach only whoever installs `latest-build` or pulls `edge`. The release's notes start
  with the server settings new since the release before, if any, and the installer's commands that add them
  (`node scripts/settings.mjs notes 1.1.0` shows them beforehand); a setting is new when `docs/server.env` or
  `docs/backup.env` did not name it then. `node scripts/settings.mjs check`, in the build job, makes sure every setting
  an installer writes or a compose file reads is named there.
- Every change that is installed gets a new version, the same in every `package.json` and the plugin's
  `manifest.json` and `versions.json`. The copies at the repository's root, which Obsidian reads to know what to install,
  change only for a release: have the directory scan the release branch first (*Review branch* at the plugin's entry on
  community.obsidian.md - an error takes the whole plugin out of the directory, 1.1.0), tag the branch's last commit, and
  merge it once the release is out (`CLAUDE.md`, Conventions).
- The directory reviews every release automatically - Obsidian's ESLint and Stylelint rulesets over the whole
  repository -, and an error keeps the plugin from being installed. CI runs the same review on every push (1.0.20):

  ```bash
  npm ci --prefix scripts/obsidian-review   # once: its tools, pinned, apart from the repository's own
  npm run lint:obsidian
  ```

  `scripts/obsidian-review/` holds the scanner's configuration as `obsidianmd/obsidian-workflows` runs it, copied
  unchanged, with the newest `eslint-plugin-obsidianmd` (the action's 0.4.1 crashes on this repository) and again with 0.5.0:
  the directory reported for 1.1.0 what 0.5.0's stricter rules report and the newest allow (`eslint.strict.config.mjs`). It lints what
  git tracks, as the scanner sees a release, and fails on every error and every warning but those `run.mjs` accepts,
  each with its reason - mostly rules about code that runs in Obsidian, read in the servers (Node's modules) and in
  the link's page (a browser, without `activeDocument` or `createEl`). Comments that turn a rule off are no way out: the
  scanner refuses them for its own rules, the console's, `no-deprecated` and the restricted globals. So: no `<style>`
  element (`RuleSheet` for rules made at run time), no style set to a fixed value from code (a class, or `setCssProps`
  with a property of the stylesheet's), no API newer than `minAppVersion` unless behind `requireApiVersion` (each has
  its `@since` in `obsidian.d.ts`; `destructive` in `buttons.ts` does so for `setDestructive`), `window.setTimeout` in
  the plugin and the page and Node's own timers, imported, in the servers, and `print` for a server's output instead of
  `console.log`.
- **Never let one of Obsidian's components reach a promise.** `Setting`, `ButtonComponent` and the others chain through
  a `then(cb)`, which makes each a thenable: returned from a `.then` callback or an async function, or awaited, it
  resolves itself with itself forever, and Obsidian freezes (1.0.18). The plugin's `npm run typecheck` runs
  `scripts/thenable-check.mjs`, which finds it through TypeScript's types (`npm run lint:thenables` alone).

## Files in the servers

The sync server and the backup server touch files only through `packages/shared/node/files.ts`, a layer over
[fsguard](https://github.com/johnnyjack123/fsguard): never `node:fs`. A folder is opened first (`openFolder`), for what it
is used for and no more; anything outside the open folders is refused. `npm run lint:files` (its tools:
`npm ci --prefix scripts/obsidian-review`) and fsguard's scan in CI fail on a file call going around it. A justified
exception is a line in that one file with `fsguard: allow(<reason>)`, after a `guard.check` of its path.

Build scripts and tests use Node's own calls: they run on a developer's machine, on the repository and temporary folders.

fsguard is pinned: the release in `packages/shared/package.json`, its commit as `FSGUARD_REF` in both workflows.
`renovate.json` moves them together, once Renovate is installed for the repository.

## How it works

- Every note is a Yjs document, identified by an id derived from the vault key and its path. The **vault index**
  document maps ids to paths, so a rename keeps a note's history.
- Every change is encrypted on the device before it is sent. The server keeps an ordered log of those ciphertext frames
  per note and relays them; it cannot merge or read them. The password unlocks the keys, and a shared note's key is
  sealed to each member's.
- One WebSocket carries the whole vault, and every note stays live: notes not open are watched and opened for a moment
  when they change.
- Documents are stored locally (IndexedDB) before anything touches the network, so offline edits survive closing
  Obsidian.
- The file on disk is a projection of the document. When they disagree, a three-way merge against the last agreed text
  reconciles them, with a backup first; regions both sides changed keep both versions.
- Version history is decrypted and replayed on the device. After the history retention (30 days by default) the owner's
  device folds older versions into an encrypted snapshot.
- Attachments do not travel through Yjs: each version of a file is an encrypted blob, named by a keyed hash of its
  content and uploaded in 4 MiB chunks. A file is replaced or trashed only once the server holds its current content.

## Documents

- `docs/PHASE2.md` to `docs/PHASE8.md`, `docs/TIMEMACHINE.md`: the design of each milestone.
- `docs/SERVER.md`, `docs/BACKUP.md`: running the sync and the backup server.
- `docs/AUDIT.md` to `docs/AUDIT10.md`, `docs/AUDIT-BRIEF.md`: the security audits and how they are briefed.
- `docs/PERFORMANCE.md`: what a first sync, a restart, typing and a catch-up cost.
- `docs/PROGRESS.md`, `docs/CHANGELOG.md`: where the work stands, and what each version changed.
- `docs/PLAN.md`: the first plan, from before Phase 1 - kept for its history, not maintained.
