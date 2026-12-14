# Phase 9 - sharing through a link (1.1)

**Status (2026-12-06): decided** - written with the user and signed off the same day (L1 to L11, Q1 to Q4 below).
1.1.0 is the next release (`docs/PROGRESS.md`): it carries this, the fixes since 1.0.1 and the release items
noted for it, after the audit before the minor.

Someone without Obsidian and without an account opens a link and reads or edits a note, or a shared folder,
in their browser - live with everyone else in it, end-to-end encrypted, from the owner's own sync server.
The old plan named it once ("Guest web frontend", `docs/PLAN.md`, Phase 4) and it was never built.

## Decided with the user (2026-12-06)

- **L1 - a link for a note or a shared folder,** to read or to edit, made in the plugin, opened in any
  browser. Nothing to install, no account.
- **L2 - the secret travels in the link's fragment, which never reaches the server.**
  `https://<server>/s/<linkId>#<secret>`: a browser sends nothing after `#` - not in the request, not to a
  reverse proxy's log, not as a referrer. A query parameter would go with every request. The page's script
  reads the secret from `location.hash` on the guest's device. The secret is never put into a cookie either:
  a cookie goes to the server with every request.
- **L3 - no password besides the link.** The secret is the password; one asked for besides would travel the
  same way as the link in nearly every case (the user).
- **L4 - in a folder, a guest who may edit creates, edits, renames and moves notes, and deletes nothing.**
  A delete through a forwarded link is the worst harm one could do.
- **L5 - pictures in notes are shown, read-only. Guests upload nothing in 1.1.** The server cannot look
  into what is uploaded (it is encrypted); uploading needs a quota per link and a check on the owner's
  device first. Only someone who was given a valid link could upload at all (the user).
- **L6 - a link expires after 30 days unless set otherwise;** "never" is a choice, and it can be revoked any
  time.
- **L7 - the web app is served by the sync server,** as part of it (the user): no service of anyone else's.
  Its limit is said in the README (below, "What this does not protect against").
- **L8 - it works offline.** A service worker keeps the app, so a page reloaded without a network opens
  from what it holds; the CRDTs run in the browser, every change is stored there before it counts, and a
  banner that cannot be missed says the page is offline and how many changes wait - they are sent once the
  network is back.
- **L9 - export:** *Print / save as PDF* through the browser's print dialog, with a print stylesheet of its
  own (text stays text; works on phones too); *Download as Markdown*.
- **L10 - a guest vault per browser.** The first link opened makes one; every further link joins it, so a
  guest finds all their shares in one place. It lives in the browser alone - **no temporary account on the
  server** (anyone with any link could otherwise make accounts past the invitation, and an account without a
  password would be lost with the browser's data anyway). A guest has no private notes of their own: only
  what links give them, and new notes in a folder that let them write.
- **L11 - built in stages on `main`, each a 1.0.x the user installs** (`latest-build`, the image `edge`),
  aiming at 1.1.0. Should a fix have to reach everyone before it is done, 1.1.0 is made from a release
  branch at the commit before the first stage, the fix on top, and this moves to 1.2.0.
- **Not in 1.1** (below, "Later"): taking links into an account (optional, no version), and opening one's
  own vault in a browser (noted, probably never).

## What exists (read from the code)

**On the server** (`packages/server/src`):

- A room's members are account ids: `RoomMeta.members: Record<account, Member>` with `role`, `fromSeq`,
  `title`, `acceptedInto` (`log.ts:30-74`), keys sealed to each in `sealedKeys[account][epoch]`, opaque to
  the server (`rooms.ts:150, 178-198`) - it never parses the signer or the writer's certificate in them.
- `access(meta, account)` decides everything (`rooms.ts:362-385`): the owner, a member, or a member of the
  note's folder (`folderAccess`). Subscribe, push (`access.write`, the epoch), log and key reads go through
  it; awareness checks only the subscription (`rooms.ts:908-915`).
- Shares are made only with a connected contact (`recipient()`, `rooms.ts:942-948`).
- A connection needs a `user` token and a vault of the account (`server.ts:194-237`). The `backup` token is
  the nearest thing to a link's: a key stored as its hash, a sign-in through the throttle, a token for one
  vault, an hour long, refused by every route that writes (`auth.ts:66-89`, `http.ts:218-245, 534-548`).
- Everything a member pushes counts against the room's owner (`rooms.ts:867, 899`); a note a writer creates
  in a folder is the folder owner's (`rooms.ts:752, 847-853`).
- The server serves JSON, raw blobs and two WebSockets; no static files, no CSP or other security headers
  (`http.ts:135-1076`, `server.ts:201-245`).
- Forks, notices, the incoming lists and the sweep all work per account (`forks.ts`, `rooms.ts:596-664,
  1115, 2362-2491`).

**In the plugin and shared code:**

- An account has a sealing pair (ECDH P-256) and a signing pair (ECDSA P-256), both random, the private
  halves wrapped and kept on the server; nothing derives a P-256 pair from a secret (`crypto.ts:313, 386`,
  `Session.ts:280, 619`).
- A key sealed to a member: `sealed.signer.signature[.cert]` (`crypto.ts:503-540`), opened only when the
  signer is the room's owner and their signing key is this account's own or a pinned contact's
  (`KeyRing.ts:465-489, 517`). A recipient's public keys come from the contact list alone
  (`Sharing.ts:191-278`).
- **The writer's certificate binds room or folder, epoch, an id and a signing key**
  (`writerCertMessage`, `crypto.ts:582-592`): `writer|<room>|<epoch>|<id>|<signing key>`. A frame's author is
  that id, 16 bytes (`packSignedFrame`, `crypto.ts:595-624`). `frameVerdict` accepts a frame from anyone the
  owner certified, by the owner's key alone (`crypto.ts:673-691`) - **nothing in it requires the author to be
  an account.** Presence alike (`KeyRing.ts:565-582`): a sender who is no contact is drawn only with a valid
  certificate, under the name they sent.
- Roles come from the owner's own record (`AccountSettings.shareRole`, `recordRole`), never from the server;
  a member the server lists that the account never recorded stops the rotation (`UnknownMembersError`,
  `Sharing.ts:251-278`).
- Pure enough for a browser page: `VaultSocket`, `DocHandle` (y-indexeddb), `FolderIndex`, `editor/binding.ts`
  (CodeMirror, host injected), `shared/crypto`, `shared/protocol`. Not: `KeyRing` (assumes an account and a
  vault key), `Sharing`, `Folders` (Obsidian's vault throughout), `EditorSync`, `DocStore`.

## Proposed

### A link is a member without an account

The plugin makes a **link identity** the way an account has one, and the owner's device treats it as a member.
Everything that already holds for members then holds for it: keys sealed per epoch by the owner, frames and
presence signed by their author and certified by the owner, revoking as a new epoch.

- **Making a link** (owner's device, "Share via link…" on a note or a folder): a random 32-byte secret; from
  it by HKDF an **access key** (sent at sign-in; the server keeps its hash) and a **wrapping key** (never
  leaves a device). A random `linkId` of 16 bytes in an account id's shape, so the author field, the sealed
  key's recipient and the certificate take it unchanged. A fresh sealing pair and signing pair; the
  **link bundle** - both private keys, the owner's account id and both public keys of the owner, the room,
  the role - encrypted under the wrapping key and stored on the server with the link. The bundle pins the
  owner for the guest as a friend code pins a contact: the server cannot change it.
- **The owner's record** (`AccountSettings`, the account's settings room, so every device of the account
  sees it): `link:<linkId>` with the secret, room, role, made, expires, a label the owner gives ("for Anna").
  The roles and the start (`shareSince`) of a link are recorded like a member's (`recordRole`), and the
  rotation seals to the links **this account recorded**, with the public keys from its own record, never to
  a link the server lists (invariant 32). A link the server lists that the account never recorded stops the
  rotation, as an unknown member does.
- **Without history, always:** a link starts at a new epoch with a starting snapshot, as sharing without
  history does (`POST /log/:room/start`). The guest sees what the note or folder holds from then on, not what
  was deleted before; the web app shows no history anyway. (Q1.)
- **Writing:** a link that may edit gets the owner's writer certificate with each sealed key, for its
  `linkId` and signing key; its frames carry it. **Every device of every member takes them as they take a
  writer's today** - no change to `frameVerdict`, so a member on an older plugin does not drop a guest's
  edits (dropped, every later change built on them would wait in Yjs, undecodable).
- **Presence:** a guest's caret is signed and certified like a writer's and drawn under the name the guest
  chose. Marked as a guest ("Anna · guest"): on the owner's devices by their record of the link; elsewhere by
  a `guest` flag in the presence state, which the guest sets itself and cannot prove - certifying it would
  need a new kind of certificate older plugins reject (above). A name someone types into a browser proves
  nothing either way, so the owner's label of the link is what the share dialog shows. A guest who may only
  read is not drawn, as a reader who is no contact is not today.
- **Revoking:** as a member - a new epoch sealed to everyone staying, the link's record and its bundle gone
  on the server, its connections closed (`CLOSE_LINK_ENDED`). **Expiry** is enforced by the server (no
  sign-in, connections closed) and by the owner's devices: an expired link is revoked by the first of them
  online, so no epoch after it is sealed to it even by a server that kept serving it.
- **A folder link** is a member of the folder room: the folder's keys sealed to it, the notes' keys derived
  from them (`folderKeys.doc`), new notes' ids from the folder (`folderKeys.ids`, invariant 5's generations
  from the folder document). Creating and renaming write the folder document (`FolderIndex.add`, `rename`);
  the owner's devices mirror it as they mirror a writer's (invariant 29). **No delete (L4) is the web app's:**
  a holder of a link that may edit, with a client of their own, could write a tombstone - and as well empty
  every note, an edit. Both are restored from the folder's trash or the history; a delete there comes with
  the notice that undoes it (`docs/PHASE7.md`, E4.1).
- **Links a guest types** (`[[...]]`) carry no claim (`LinkClaims`, invariant 32): the web app has no account
  to sign one with. Such a link pulls none of the owner's files into a shared note (`SharedFiles.approve`
  takes only claimed links) - to check while building: what `LinkGuard` does with an unclaimed link in the
  owner's vault.

### On the server

- `RoomMeta.links: Record<linkId, { role, fromSeq, made, expires, accessHash, bundle, lastUsed }>` beside
  `members`; sealed keys in `sealedKeys[linkId]` as for a member. `access()` answers for a link from there
  (and, for a folder link, for the folder's notes as `folderAccess` does). Every place that walks
  `members` for accounts - forks, notices, the incoming lists, the sweep - leaves links out; a link ends with
  its room, its owner's account and its vault.
- Routes: make, list (the owner: label-free - the label is in the owner's settings - with `lastUsed`),
  revoke (with the rotation, like `/shares/revoke`), and `POST /links/sign-in` (access key → a `link` token
  for that link, an hour long; through the throttle, `paced`). A link token reads and writes only its rooms;
  every other route refuses it.
- A WebSocket for links (`/link/<linkId>`, the token as subprotocol): subscribe, push, awareness, watch for
  `doc:` and `fld:` rooms the link reaches, never `idx:` or `set:`; creating a note in a folder as a writer
  does (`claimInFolder`); a cap of connections per link. Pushes count against the owner, as a member's do.
- Blob reads (pictures, L5) for a room the link reaches, through `canReadBlob`.
- **The web app**: the built files of `packages/web` from a fixed list (no paths from the request), `/s/<linkId>`
  answering its page. Headers on every one: `Content-Security-Policy: default-src 'none'; script-src 'self';
  style-src 'self'; img-src 'self' blob:; connect-src 'self'; manifest-src 'self'; worker-src 'self';
  base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, `Referrer-Policy: no-referrer`,
  `X-Content-Type-Options: nosniff`, `Cross-Origin-Opener-Policy: same-origin`. No new dependency.
- **Settings:** `MYCEL_LINKS` - off unless set (Q2) - and `MYCEL_PUBLIC_URL`, the address guests open: the plugin
  may reach the server by an address of the local network that no guest can. `GET /auth/config` says both,
  so the plugin offers links only where the server allows them and builds them on the right address.

### The web app (`packages/web`)

- **Editor:** CodeMirror 6 and `@codemirror/lang-markdown`, with decorations of our own in the spirit of a
  live preview - headings sized, `**` and `_` hidden outside the line with the cursor, checkboxes, links,
  code, quotes, lists. Obsidian's interface is not open source; nothing of it is copied. The binding is the
  plugin's (`editor/binding.ts`), the carets the plugin's too.
- **Explorer** for a folder link: its notes as a tree, create, rename, move inside it (L4); on a phone a
  drawer. A guest vault with several links lists each share at the top.
- **The sync core:** `VaultSocket` (its address and token made parameters), `DocHandle`, `FolderIndex`, and
  a small `LinkKeys` in place of `KeyRing` - the link's sealed keys opened with the owner pinned by the
  bundle, frames checked by `frameVerdict` with the owner's key, packed with the link's signing key and its
  certificate. The rules themselves are `shared/crypto`'s, one copy for plugin and web: what of `KeyRing`
  the web needs (opening a sealed key, the floor of epochs, invariant 33) moves into shared code rather than
  being written twice.
- **Storage** (IndexedDB, the browser's): the links of the guest vault with their secrets, each room's Yjs
  state, its outbox - a change stored before it counts (invariant 15) -, each room's place in its log with its
  fingerprints (invariant 19); the guest's name and colour in `localStorage`. *Remove from this browser* for
  a share or everything.
- **Offline (L8):** a service worker keeps the app's files, versioned by its build; a new version is
  announced ("A new version - reload") rather than swapped under a guest typing. A banner over the page
  while offline: "Offline - 3 changes will be sent when you are back online."
- **When the server holds another log** than the guest stood on (restored from a backup, invariant 19):
  nothing is sent; a window offers the guest's version as Markdown and then takes the server's. Uploading on
  its own would undo a restore made on purpose.
- **A link that ended** (revoked, expired) with changes not yet sent: before the share is cleared from the
  browser, a window offers them as Markdown - the guest's fork (invariant 20, for someone without an
  account).
- **Rendering:** nothing from a note becomes HTML. The editor shows its text; decorations are made with the
  DOM's methods; a link opens only `http:`, `https:` and `mailto:`, in a new tab, `noopener noreferrer`;
  a link to another note of a shared folder opens that note in the page (1.0.17);
  pictures only from the share's own files (`blob:`), never from elsewhere - the CSP forbids it too, and a
  picture from a stranger's server would tell it who reads. Paths from the folder document pass
  `vaultPathProblem` (invariant 31) before they are shown or used.
- **Export (L9):** a print stylesheet for *Print / save as PDF*; *Download as Markdown* from the note's text.
- **As in Obsidian (1.0.17, the user's choices):** the **live preview** by default - the marks of what the cursor is in
  shown as written while the editor has the focus, everything else drawn -, switchable to the **source** and the
  **reading view** in the three-dots menu, the choice kept in the browser; a link that may only read opens to read and
  has no live preview; a print is the reading view. **Formulas** through KaTeX, as MathML only (no fonts, no inline
  styles, `trust: false`), letters in a look of their own written as their Unicode letters. **The explorer** at the
  page's left lists every share this browser opened - a folder's notes and files below its row; `/s/` is the same
  page with nothing open.

### In the plugin

- "Share via link…" in the note's and the folder's menu (the section with the plugin's name): read or edit,
  expiry (30 days, 7, 90, never), a label; then the link, *Copy* and a QR code (the library is there for 2FA).
- The links of a note or folder in its share dialog: label, access, expiry, last used, *Copy* again (the
  secret is in the settings), *Revoke*. Their guests' carets marked (above).
- Its network use does not change: the plugin still talks to the sync server alone.

## What this does not protect against (the README says it)

- **The page comes from the server.** Whoever controls the server, its container or the reverse proxy in
  front could serve a page that reads the secret. For links, the promise "the server cannot read a note"
  holds only as far as the server serves the honest app - on one's own server, a matter of keeping it safe.
  The damage is bounded by what links give: never the account, its other notes, its keys.
- **Whoever has the link is in.** A forwarded mail, a chat's history: the expiry and *Revoke* are the answer.
- **The guest's browser keeps what it was given**, decrypted, until *Remove from this browser*, an ended
  link noticed, or the browser's data cleared - on a shared computer, too.
- **A guest's name is what they typed.** The owner's label of the link is the only name anyone vouches for.
- **Guests need to reach the server.** A sync server reachable only inside a home network has to be
  reachable from the internet for links: the page, the sign-in and the WebSocket.

## Tests

- `test:link` (in-process server): a device makes links for a note and a folder; a guest client - the web
  app's sync core in Node with `fake-indexeddb` - reads, edits, creates and renames; the device and a contact
  see the guest's edits and its caret; offline edits sent later; revoking and expiry end it everywhere; a
  restored server holds the guest's changes.
- Attacks (`test:security`): a wrong access key, an ended or expired link, a link token on any other room,
  `idx:`/`set:`, another link's blobs or a route that writes; a reader's push; a link the server adds that
  the owner never made gets nothing sealed; a guest's frame without a valid certificate dropped; a note whose
  text is `<script>`, `<img onerror>`, `javascript:` links; the headers present on every file.
- The web app's editor and explorer in jsdom with real CodeMirror, as `test:sync` tests the binding; layout,
  the service worker, offline and printing in a headless Edge (as for the merge window).
- On devices: the menu and the dialog in Obsidian, a link opened on a phone, offline on a phone, printing.

## Order of work (proposed)

1. **Reading a note through a link** - the server's links, sign-in, token, WebSocket and the web app served
   with its headers; "Share via link…" for a note, read only; the web app shows the note and keeps the guest
   vault.
2. **Editing** - links that may edit, certificates, presence and the guest's name, the links in the share
   dialog, revoking and expiry.
3. **Folders** - folder links, the explorer, creating, renaming and moving, pictures.
4. **Offline** - the service worker, the outbox in the browser, the banner, a restored server, an ended link
   with changes waiting.
5. **Export** - print stylesheet, Markdown; the README, `docs/SERVER.md`, the installer's question.

Each stage is a 1.0.x. Then the audit before 1.1.0 - everything since `audit-10`, this included - and the
release.

## As built

**Stage 1, 1.0.3** (2026-12-06, `docs/CHANGELOG.md`). Where it departs from the proposal above, and why:

- **The link's id derives from its secret** (HKDF, `linkKeys` in `shared/crypto`) instead of being random. The page
  checks that the id in the address is the one its fragment derives, so an address that was cut or mixed up
  says so before anything is asked of the server.
- **The owner's record is `shareLink:<linkId>`**, not `link:` - beside `shareRole:`, and apart from `linkAsked:`,
  which is about links in a note's text. The record carries the role, when the link was made and when it ends,
  the label, the secret and the link's public keys. It is not yet in `recordRole`/`shareSince`: a read-only link
  needs neither a certificate nor a start, and stage 2 adds both with editing.
- **The bundle names the owner's signing key alone**, the one a guest checks seals and frames with; the sealing
  key comes with editing, if it is needed then.
- **The editor highlights the Markdown** (`@lezer/markdown` with GFM, a highlight style of classes in the page's
  stylesheet) instead of `@codemirror/lang-markdown` with a live preview: the text as written, headings sized,
  emphasis, code, links and quotes coloured. Hiding the marks as Obsidian's live preview does is left for a later
  stage. The editor sits in a **shadow root**: in a document CodeMirror writes its styles into a `<style>` element,
  which the policy (`style-src 'self'`) refuses; in a shadow root it uses a constructed stylesheet, which the
  policy allows. The page's stylesheet is linked there once more.
- **Expiry** is enforced by the server alone so far (no sign-in, the sockets closed with 4412). That the owner's
  first device online revokes an expired link comes with stage 2's revoking. A record the server no longer lists
  is dropped when the window lists the note's links (`forgetEndedLinks`), unless it was made in the last ten
  minutes: a link just made on another device may not have reached the list yet.

**Stage 2, 1.0.4** (2026-12-07, `docs/CHANGELOG.md`):

- **A link's role is fixed.** There is no *change access* for a link: a link that should edit is a new link, and the
  old one is revoked. A guest holds the link's address, so changing what it may do would change it for whoever has
  it; and a certificate already sealed cannot be taken back without a rotation either way.
- **A link needs no `recordRole`/`shareSince`.** The account's record of the link (`shareLink:<id>`) carries its role
  and when it was made, and is what `Sharing.linkRecipients` seals by - with the writer's certificate for a link that
  may edit. Links are always without history (Q1), so a link's start is the epoch its making moved the note to.
- **The owner's devices mark a guest by the record's note** ("name · guest (for Carla)"), which the account gave the
  link, before the guest's own name; anyone else marks them "· guest" by the guest's own word. The page marks the
  owner's caret "· owner", by the owner's key in the bundle.
- **The share dialog** is the two windows the plugin has: *Share via link…* makes links and lists them, and "Who has
  access" lists them below the people, with *Copy* and *Revoke* in both.
- **What a guest typed is held in memory** until the server took it, and the page asks before it is closed while
  anything waits. Keeping it in the browser's storage while offline is stage 4.
- **The page's editor is still the text as written**, highlighted; hiding the marks as Obsidian's live preview does is
  still left for later.

**Stage 3, 1.0.10** (2026-12-10, `docs/CHANGELOG.md`):

- **A folder link holds the folder's key of the epoch it was made in, and every later one** - never a note's key apart.
  Notes derive theirs from it under each epoch's tie (`folderKeys.doc`, invariant 28), on the page as in the plugin
  (`LinkFolderKeys`, `LinkFolderNoteCrypto`). The server keeps where the link starts in each note (`meta.folder.from`),
  set when the link is made, as for a member who joined without history.
- **A note in a shared folder gets no link of its own.** Its keys come from the folder's; a link of its own would need
  them sealed apart, and the folder's rotations would have to name it. Sharing the folder through a link is the way.
- **Making a folder link shares a folder not shared yet**, with no members: the link is a member of the folder's room,
  which has to exist for it.
- **Creating a note is written into the folder's document only once the server took the note's room.** A guest's note is
  registered as the folder's, owned by its owner, exactly as a member's (`subscribe` with the folder); entered first, a
  refusal would have left a name in the folder that no note answers.
- **Pictures are read through the room that lists them** (`?room=` on the blob routes): a folder's `files`, a note's
  attachment list. The server checks the list (`canReadBlob` for `link:<id>`) - the same check as for members. A note
  shared through a link shows its pictures only when its files go along, the owner's one choice for everyone in it.
  *Share via link…* now has that switch.
- **Ending a folder's share ends its links**, and *Replace all keys* ends every link as before: its secret lay in the
  settings whoever took them may have read. The server drops them when it writes the rooms anew, and since 1.0.21 the
  devices too: a record names the signing key it was made under, and one from before the replacement is sealed nothing
  and dropped (audit 11, M1). A link whose time ran out is sealed nothing either, revoked yet or not (audit 11, L1).

**Stage 4, also 1.0.10** (2026-12-10): it changed the same files of the page as stage 3, and the user tries them together.

- **One database per room** (`mycel-guest/<linkId>/<room>`), not one per link: a room the server's version replaces is
  deleted alone. The guest vault lists the rooms kept, since not every browser lists its databases.
- **The kept sign-in is the sealed bundle as the server handed it out**, never the opened one: it opens only with the
  link, as on the server.
- **Shown at once only what the server sent before** (`cursor.syncedAt`). A room the browser never held waits for the
  server, as ever (invariant 10).
- **The guest's version, when the server holds another log, is the note as the browser had it when it last met the
  server** - taken at every connection, before anything of it is applied: once caught up, the document holds both.
- **A new note needs the server**: its room is made there before the folder names it (stage 3), which offline cannot be.
- **The service worker answers only when the network does not**, from the files of its own build. Online, every file
  comes from the server, so a page never runs an old build without knowing; it holds nothing of a note.

**Stage 5, 1.0.11** (2026-12-10):

- **Printing is the editor itself under a print stylesheet**, not a copy of the note made for it. CodeMirror draws every
  line once the browser says it prints. A copy would have had to repeat how the editor shows Markdown and pictures.
- **A print waits for the note's pictures** (at most 15 seconds), then prints. A note without pictures waiting prints at
  once, while the click still counts as the guest's: some phones print only from one.
- **Both buttons for every link**, one that may only read too: whoever reads a note can copy its text anyway.
- **One note at a time** from a folder; a folder as a whole would need an archive, which L9 does not ask for.
- **The installer also asks when it keeps an older `.env`**, since servers that ran before 1.1 have none of the lines.

**One share window, 1.0.14** (2026-12-11, the user's design): *Share via link…* was a window and a menu entry of its own
beside *Share…*, which took room in every note's and folder's menu. Now *Share…* and *Share the folder…* hold both:
the contacts as tiles above - their initials in their carets' colour, several picked at once, each given the same
access in turn -, and "Anyone with the link" below, listing the links with *Copy* and *Revoke* and opening the form for
a new one. A note's pictures follow its one choice, "Share its attachments", for people and links alike, instead of a
second switch for the same thing. A note in a shared folder says there that the folder's link opens it.

## Later

- **Taking links into an account - optional, no version** (the user, 2026-12-06: only an addition). Someone
  with an account opening a link: *Open in Obsidian* on the link's page hands the secret to the plugin
  (`obsidian://`, `registerObsidianProtocolHandler`) - never to the server -, which keeps it in the account's
  settings, and the share appears under the share folder on every device; a guest vault's links could move
  into an account the same way. It needs a second kind of membership in the plugin's sharing - the part the
  audits read most (invariants 20, 28, 32, 33) -, while two people with accounts can share as contacts
  already, with identities checked.
- **One's own vault in a browser - noted, probably never** (the user, 2026-12-06: needed rarely, a large
  rebuild, and less safe in the end). Signing in with the password on a page the server serves hands the
  whole account - every vault, the keys, *Replace all keys* - to whoever controls the server; every defence
  against a malicious server the audits built would not hold for anyone using it, and an XSS or a browser
  extension would reach the account. If ever: no password in a browser, but a private link to one vault made
  in the plugin (this phase's mechanism for a whole vault), revocable, unable to change the account, the
  operator switching it on - and a rule for a delegate writing the vault index, for the audit.

## Decided besides (the user, 2026-12-06: every proposal taken)

- **Q1 - links are always without history.** A guest sees from the link's making on; nothing deleted before
  reaches a browser.
- **Q2 - `MYCEL_LINKS` is off unless set,** as `MYCEL_REGISTRATION` is closed unless set: the server then
  serves no page and no sign-in for links at all. The installer asks; the plugin says when a server does not
  allow links.
- **Q3 - no notice when a link is used;** the share dialog shows when each link was last used.
- **Q4 - *Copy* again later:** the secret is kept in the account's settings (encrypted, as everything there).
