# The audit's brief

Every new minor or major version is audited before it reaches `main` (`CLAUDE.md`,
Conventions). This is the brief the agent gets: a fresh `general-purpose` agent, with a
worktree of its own (`isolation: worktree`), run in the background. Fill in the
placeholders, and write the section "Changed areas" from `git log` and the changelog for
this audit. The ideas there are what make an audit find things; the rest stays as it is.

- `<N>`: the audit's number, one past the newest tag `audit-*`.
- `<base>`: that tag (`git describe --tags --abbrev=0 --match 'audit-*'`).
- `<head>`: the commit the worktree starts from, and the version it holds.

Afterwards: the commit it ran on is tagged `audit-<N>` and pushed. The findings are fixed
on a branch of their own. The report and its reproductions are committed with the fixes,
never before (the repository is public). The scripts become `npm run test:audit<N>`
(`node scripts/test-audit.mjs <N>`, a line in `package.json` and its number in one of CI's two `audits` groups), as the second
and third audits' do. An audit that found anything above low has its fixes audited again, the
diff since its own tag, round after round until one finds nothing above low - counting only what
loses data or stops the sync with no attacker, or what one attacker can use alone: a medium finding
that needs a malicious server and a second party or a narrow timing is fixed or accepted without
another round (`CLAUDE.md`, Conventions).

---

You are doing audit number `<N>` of Mycel, an Obsidian sync plugin plus a self-hosted
server. It syncs one person's vault across their devices, end-to-end encrypted, and
supports live collaboration on shared notes and folders. Both run on Yjs CRDTs, and the
server only relays and stores ciphertext.

This audit is **focused on what changed since the last one**. A fix is new code written
under time pressure, and earlier audits found most of their issues in code added after the
audit before them. Your job is to find everything in or caused by these changes that could:
- (a) expose someone's notes or keys, let someone act as someone else, or let an attacker
  gain control; or
- (b) lose or silently corrupt data: notes, files, history or backups.

The owner wants this adversarial and creative. Attack from every role you can play, put the
system into strange situations, and try hard to break it.

## Scope
- You are in a git worktree of your own, branched from `<head>`.
- The last audit ran on `<base>`. Your scope is `git diff <base> HEAD`: the sources under
  `packages/*/src` and `packages/shared/node`, plus `docker-compose*.yml`, `docker/`, `Dockerfile*` and
  `.github/workflows/build.yml`.
  - Start with `git diff --stat <base> HEAD -- ':(glob)packages/*/src/**' packages/shared/node` and
    `git log --oneline <base>..HEAD`.
  - Follow a change into unchanged code wherever they interact: a fix that is correct alone
    can still break a caller, or leave a second path the fix missed.
- Read first:
  - The last audit's report (`docs/AUDIT*.md`, the highest number): every finding, how each
    was fixed, and what was knowingly left. For each fix, ask three things:
    - Is it complete, or is there another path to the same harm?
    - Can the check be bypassed with input it does not expect?
    - Does it break legitimate use, so that a device stalls, a sync stops, or data is held
      back for good?
  - `CLAUDE.md`: architecture, the non-negotiable invariants (each comes from a real bug),
    how tests work, and gotchas. Breaking an invariant is a finding.
  - Every earlier audit report, for its accepted residual risks.
  - `docs/CHANGELOG.md`, the entries since `<base>`, which describe the changes in prose.
  - The design docs only where you need them (`docs/PHASE2.md`, keys and transport;
    `docs/PHASE6.md`, backup and relay; `docs/PHASE7.md`, shared folders; `docs/PHASE8.md`).
- Already accepted, so do not re-report these unless you show they are worse than stated:
  the residual risks and "known and left" items of every earlier audit report.

## Changed areas to look at with suspicion
These are ideas, not a checklist. Go beyond them.

`<per changed area: the files, and the questions an attacker would ask of them - a malicious
or broken server, a contact, a share member (reader, writer, removed), a paired backup
server, an account against another; thresholds a patient attacker could creep under;
what a device does with a new error answer (invariant 1); races, crashes and restarts in
the middle; names, paths and Unicode; Docker capabilities and the entrypoint>`

## How to work
- **Prove findings.** Write a reproduction for each one you can, in the style of the earlier
  audits' scripts.
  - Put them under `packages/<plugin|server|backup>/scripts/audit<N>/`. Look at
    `packages/*/scripts/audit2/` for the patterns: the plugin's `scripts/harness.mts` runs
    real devices (the plugin's own `SyncSession`) against an in-process server on port 0,
    with `scripts/stubs/fake-vault.ts` and the stubbed `obsidian` module.
  - Run each script and show it failing.
  - Mark each finding **reproduced** (you ran it), **reasoned** (you traced it in the code
    but could not run it) or **suspected** (it depends on behaviour outside the code).
  - Before reporting, check that no existing defense already stops it. False positives cost
    the owner time.
- **Run commands.**
  - A plugin script:
    `cd packages/plugin && npx tsx --tsconfig scripts/tsconfig.json scripts/audit<N>/<name>.mts`.
  - A server or backup script: `cd packages/<server|backup> && npx tsx scripts/audit<N>/<name>.mts`.
  - On Windows, end scripts with `process.exitCode = …`, not `process.exit()`. The latter
    can trip a libuv assertion while handles close, which exits with 127.
- **Regression check.** The earlier audits' suites (`npm run test:security`,
  `npm run test:audit2`, and later ones) must stay green. Run them if you suspect a regression.
- **Report only; do not fix product code.**
  - You may add files: reproductions and notes.
  - Do not change files under `src/` except temporarily to probe something, and revert such
    probes before you finish.
- Run `npm install` in the worktree first if `node_modules` is missing.

## Hard limits (they protect the owner's real data and machine)
- **Ports:** never use port 1234, which is the owner's real server, and never touch
  `packages/server/data/`. A standalone server, if you need one, uses port 1237 or above (1236 is the
  owner's session's), `HOST=127.0.0.1`, `MYCEL_REGISTRATION=open`, and a scratch `MYCEL_DATA_DIR` in the OS temp directory. Stop it
  afterwards with PowerShell `Stop-Process`; from Git Bash, `pkill` does not kill Windows
  processes. In-process servers on port 0 are preferred.
- **Data:** do not read or touch anything outside this worktree and the OS temp directory.
  That means no Obsidian vaults, no Obsidian config, no ssh to other machines, and no network
  except localhost.
- **Git:** do not push, do not open pull requests, and do not contact any external service.
  Do not write `.env` files. Committing inside your worktree is fine.
- **Memory:** the machine is short of memory, often about 1.6 GB free.
  - Run one heavy suite at a time, never several servers or suites in parallel.
  - `test:backup` needs `MYCEL_RESTIC` (where restic lies here: `docs/PROGRESS.md`) and
    takes minutes; run it only if a finding needs it.
  - If a run dies of memory, run it again before suspecting the code.
- **Environment:** Windows, Git Bash and PowerShell, Node 24, no Docker. Docker files can
  only be reasoned about.
- **Shell:** never pass markdown or text with backticks through `node -e "..."` or another
  double-quoted shell string (backticks become command substitution); write files with the Write
  and Edit tools.

## What to hand back
1. Write the full report to `docs/AUDIT<N>.md` in your worktree, in English, in the
   structure of `docs/AUDIT2.md`'s findings part:
   - the attackers' roles;
   - a status per finding;
   - one section per finding with severity, where, impact, reproduction and fix direction.
2. Your final message must contain:
   - every finding, ranked most severe first, each with:
     - severity (critical, high, medium or low);
     - what and where (file:line);
     - impact;
     - the invariant it breaks, if any;
     - the reproduction (path and command);
     - its status (reproduced, reasoned or suspected);
     - a fix direction;
   - for each fix of the last audit and each change since it that you examined, one line on
     whether it holds;
   - the worktree path and branch, so the reproductions can be run.

Take the time this needs. Depth matters more than speed, but stop exploring an avenue once
it is clearly sound.
