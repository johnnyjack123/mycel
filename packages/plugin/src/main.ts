import {
  MarkdownView,
  Menu,
  Platform,
  Plugin,
  TFile,
  TFolder,
  editorInfoField,
  requestUrl,
  setIcon,
  type TAbstractFile
} from 'obsidian'
import type { EditorState } from '@codemirror/state'
import * as Y from 'yjs'
import { Notice, noticeWithAction, notices } from './notices.js'
import { gateApp } from './guard.js'
import {
  VAULT_DELETE_GRACE_MS,
  roomKind,
  roomSubject,
  type AccountBundle,
  type OwnerVaultDeleted,
  type BlobUsageResponse,
  userColor,
  type BackupTaskSetting,
  type CollabUser,
  type ContactNotice,
  type Notice as ServerNotice,
  type VaultLockInfo,
  type VaultLockNotice
} from '@mycel/shared'
import { bytes, randomBytes, toBase64, toHex } from '@mycel/shared/crypto'
import { ApiError, ConnectApi, type HttpClient } from './account/api'
import { deletedVaultVerdict, parseDeletedVault, type DeletedVaultState } from './account/deletedVault'
import { judgePassword } from './account/password'
import { probeServer, type ServerProbe } from './account/probe'
import { hashWasmArgon2id } from './account/argon2'
import type { KeyRing } from './account/KeyRing'
import { KeyReplacement, KeyReplacementError } from './account/KeyReplacement'
import { PasswordModal } from './account/PasswordModal'
import { PasswordPromptModal, RecoveryCheckModal, RecoveryCodeModal } from './account/RecoveryModals'
import { TotpSetupModal, askKeepTotp, askTotpCode } from './account/TotpModals'
import { Session, VaultDeletedError, type DeletedVaultInfo, type OpenVault, type SecretStore, type Unlocked } from './account/Session'
import { DeleteVaultModal, VaultDeletedModal } from './account/VaultDeleteModals'
import { SetupWizard } from './account/SetupWizard'
import { Backups } from './backup/Backups'
import { BackupConnectModal, BackupTaskModal } from './backup/BackupModals'
import { CopyWaitsModal } from './backup/CopyWaitsModal'
import { EditorSync } from './editor/EditorSync'
import { BackupModal } from './history/BackupModal'
import { ApplyModal } from './history/ApplyModal'
import type { PastItem, TimeMachineScope } from './history/TimeMachine'
import { TimeMachineControl, type HandedLock, type Prepared } from './history/TimeMachineControl'
import { ConfirmModal, LocalOnlyModal, LockedModal } from './history/TimeMachineModals'
import { TIME_MACHINE_VIEW, TimeMachineView } from './history/TimeMachineView'
import { pastEditorExtension } from './history/pastEditor'
import { EditLocks } from './history/EditLocks'
import { ExplorerGuard, type ExplorerPolicy } from './history/ExplorerGuard'
import { NOTIFICATIONS_VIEW, NotificationsView } from './NotificationsView'
import { AccessModal } from './share/AccessModal'
import { FolderMarks } from './share/FolderMarks'
import { ReviewMarks } from './history/ReviewMarks'
import { FolderAccessModal, MoveInModal, OutsideModal, ShareFolderModal } from './share/FolderModals'
import type { DeletedBatch, FolderNews, Folders } from './share/Folders'
import { IncomingModal } from './share/IncomingModal'
import { ShareModal } from './share/ShareModal'
import { linkedNotes, linkedOutside, type ForeignLink } from './share/LinkedNotes'
import type { LinkClaims, LinkPerson, LinkQuestion } from './share/LinkClaims'
import { describeTheirs, guardLinkOpening, linkGuardExtension, markRendered, type LinkGuardHost } from './share/LinkGuard'
import type { Contacts, OpenCode } from './share/Contacts'
import { endedBecause, type MemberPlace, type Sharing } from './share/Sharing'
import { UnknownMembersModal } from './share/UnknownMembersModal'
import { accessOf, sharedItems, type ShareAccess, type SharedItem } from './share/Overview'
import type { SharedFiles } from './share/SharedFiles'
import { AccountSettings, DEFAULT_SHARED_SETTINGS, type Contact, type RollbackRecord, type SharedSettings } from './sync/AccountSettings'
import type { AttachmentOptions, AttachmentStore, AttachmentSyncState } from './sync/AttachmentStore'
import type { BackupStore } from './sync/BackupStore'
import { Blobs } from './sync/Blobs'
import { openIndexedDb } from './sync/DocHandle'
import { probeStorage, storageWatch } from './sync/storage'
import { StorageModal } from './StorageModal'
import { NOTES_HELD_OPEN, type DocStore, type DocStoreOptions, type NoteSyncState } from './sync/DocStore'
import { indexedDbHistory } from './sync/History'
import { deleteLocalStores } from './sync/LocalStores'
import { forgetDevice, safetyCopiesSize } from './sync/Disconnect'
import { EMPTY_MEANT } from './sync/EmptyReads'
import { excludedBy } from './sync/glob'
import { DisconnectModal } from './DisconnectModal'
import { VaultClaims, claimKey, memoryClaimStorage, type ClaimHolder, type ClaimStorage } from './sync/VaultClaims'
import { RecoveryModal } from './history/RecoveryModal'
import { JoinModal } from './history/JoinModal'
import { MovesModal, compareSource } from './history/MovesModal'
import { JoinStopped, type JoinHost } from './sync/Joining'
import type { Moves, MovesHost } from './sync/Moves'
import type { Trash } from './sync/Trash'
import { TrashModal } from './history/TrashModal'
import { Rollback, pruneRollbackCopies } from './sync/Rollback'
import { FileVersionsModal } from './history/FileVersionsModal'
import { versionNames, type Review, type ReviewStore } from './sync/Reviews'
import { ReviewListModal, ReviewModal } from './history/ReviewModal'
import type { VaultIndex } from './sync/VaultIndex'
import { DESKTOP_LIVENESS, PHONE_LIVENESS, type SocketStatus, type VaultSocket } from './sync/VaultSocket'
import { LockSeal, OwnLocks, inLockScope, lockNonce, type LockPurpose, type LockScope } from './sync/VaultLock'
import { scopeHere } from './sync/vaultPaths'
import { MycelSettingTab, DEFAULT_SETTINGS, MOBILE_DOWNLOAD_LIMIT_MB, type MycelSettings } from './settings'
import { defaultDeviceName, deviceWords } from './device'
import { CarriedTexts, SyncSession, type AccountNoticeKind, type SyncHost, type SyncTiming } from './SyncSession'
import { log, withSummary } from './log'

// Settings of earlier versions that moved to the account, and are handed over
// once to its settings document.
const MOVED_TO_ACCOUNT = ['excludeGlobs', 'backupRetentionDays'] as const
const COMPACT_EVERY_MS = 6 * 60 * 60 * 1000
const COMPACT_DELAY_MS = 60 * 1000
const NOTE_STATUS_MS = 400
// How long IndexedDB may take to open a database before the sync starts; it opens one in milliseconds when it works.
const STORAGE_PROBE_MS = 15_000
// The databases lost again this soon after the sync started anew: only a restart of Obsidian helps (WebKit bug 309386).
const STORAGE_AGAIN_MS = 2 * 60 * 1000
const MB = 1024 * 1024
// Programs write a file in pieces; it is taken in once it stayed unchanged this long.
const ATTACHMENT_SETTLE_MS = 2_000
// A canvas is written by Obsidian, in one go. Any wait at all only takes two saves right after each other as one.
const CANVAS_SETTLE_MS = 200
// How often attachments are compared against what was last agreed, for changes no event reported.
const ATTACHMENT_RESCAN_MS = 60_000
// A version current for less than this keeps no content once the trash is emptied.
const ATTACHMENT_MIN_VERSION_AGE_MS = 10 * 60 * 1000
// The events of one move or delete in a shared folder are gathered this long
// before it is weighed: Obsidian reports a folder moved as an event per file.
const FOLDER_SETTLE_MS = 2_000
// A delete another device of the account made in a shared folder is left to it
// this long - its decision travels a moment behind the delete itself.
const FOLDER_DECIDE_MS = 30_000
// What a rollback moved to the trash counts as its own this long: a shared folder
// announces a delete once it settled, and a large rollback runs for a while.
const TRASHED_BY_ROLLBACK_MS = 10 * 60 * 1000
// Shared notes' files are compared with their lists this often, besides on every change.
const SHARED_FILES_EVERY_MS = 60_000
/** How often a vault deleted on the server is asked about while the card offers it back. */
const DELETED_CHECK_EVERY_MS = 5 * 60_000
// A link no list names yet waits this long for this account's claim before it is left alone.
const SHARED_FILES_CLAIM_MS = 10_000
// Changes of the vault index are applied together, this long after the last one.
const INDEX_APPLY_MS = 500
// A link typed into a shared note is named as this account's this long after the last keystroke there,
const LINK_SETTLE_MS = 1_200
// and asked about - a note of this vault that the people in it lack - only once the typing stopped.
const LINK_ASK_MS = 5_000
// How often the backup servers are asked whether the vault's backups are well; the first time a minute after starting.
const BACKUP_CHECK_EVERY_MS = 6 * 60 * 60 * 1000
const BACKUP_CHECK_DELAY_MS = 60 * 1000

/** `unconfirmed`: a note of a contact who replaced their keys - it syncs with them again after a new friend code (0.9.41). */
type SyncState = Exclude<NoteSyncState | AttachmentSyncState, 'untracked'> | 'unconfirmed'

/** What the cloud says: briefly at the top of its menu, in full as its tooltip. */
const SYNC_STATUS: Record<SyncState, { label: string; note?: string; file?: string }> = {
  synced: {
    label: 'Synced',
    note: 'This note is synced: everything written here has reached the server.',
    file: 'This file is synced: the server holds it as it is here.'
  },
  unsent: {
    label: 'Not confirmed by the server yet',
    note: 'This note has changes the server has not confirmed yet.',
    file: 'This file has changes the server has not confirmed yet.'
  },
  waiting: {
    label: 'Waiting for the server',
    note: 'Not known yet whether this note is up to date: the server has not answered.',
    file: "Another device's version of this file is on its way."
  },
  held: {
    label: 'Waiting for your decision',
    note: "The server's copy of this note differs from what this device knew. It waits for your decision."
  },
  local: {
    label: 'Only on this device',
    file: 'This file is larger than the server takes; it stays on this device.'
  },
  unconfirmed: {
    label: 'Waits for a new friend code',
    note: "Its owner replaced their keys: it does not sync with them until you exchange a new friend code (Settings → Mycel → Contacts). What you write here waits and goes out then."
  }
}

// Obsidian's menus have no headings; this section, under a label naming the
// plugin, keeps its items together and says where they come from.
const MENU_SECTION = 'mycel'

interface MenuAction {
  title: string
  icon: string
  run: () => unknown
}

/** Obsidian's own request function: no CORS, works on mobile. */
const obsidianHttp: HttpClient = async (request) => {
  const headers: Record<string, string> = {}
  if (request.token) headers.Authorization = `Bearer ${request.token}`
  const bytes = request.bytes
  const response = await requestUrl({
    url: request.url,
    method: request.method,
    headers,
    contentType: bytes ? 'application/octet-stream' : request.body === undefined ? undefined : 'application/json',
    // A copy, so the body is exactly the chunk and not the buffer it was cut from.
    body: bytes ? bytes.slice().buffer : request.body === undefined ? undefined : JSON.stringify(request.body),
    throw: false
  })
  if (request.binary && response.status >= 200 && response.status < 300) {
    return { status: response.status, json: null, bytes: new Uint8Array(response.arrayBuffer) }
  }
  let json: unknown = null
  try {
    json = response.json
  } catch {
    // not every error has a body
  }
  return { status: response.status, json }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export default class MycelPlugin extends Plugin {
  settings: MycelSettings = { ...DEFAULT_SETTINGS }

  private readonly secrets: SecretStore = {
    load: (key) => {
      const value: unknown = this.app.loadLocalStorage(key)
      return typeof value === 'string' ? value : null
    },
    save: (key, value) => this.app.saveLocalStorage(key, value)
  }
  private readonly api = new ConnectApi(
    () => this.settings.serverUrl,
    obsidianHttp,
    () => this.settings.token || null
  )
  private readonly session = new Session(
    this.api,
    this.secrets,
    hashWasmArgon2id,
    (token, username) => this.storeToken(token, username),
    () => this.settings.serverUrl
  )
  private readonly editors = new EditorSync(
    () => this.store,
    (state) => state.field(editorInfoField, false)?.file ?? null
  )
  /** The vault's backup servers; the merge backups in the plugin folder are `backups`. */
  private readonly backupServers = new Backups({
    serverUrl: () => this.settings.serverUrl,
    token: () => this.settings.token || null,
    settings: () => this.accountSettings ?? this.frozenSettings,
    makeGrant: async (password, label) => {
      if (!this.unlocked || !this.vault) throw new Error('Sync is not running.')
      const made = await this.session.makeBackupGrant(this.unlocked, password, this.vault, label)
      this.unlocked = made.unlocked
      return made.grant
    },
    deleteKey: async (keyId) => {
      if (!this.unlocked) throw new Error('Sign in first.')
      this.unlocked = await this.session.deleteBackupKey(this.unlocked, keyId)
    },
    signingPublicKey: () => (this.unlocked ? toBase64(this.unlocked.signing.publicKey) : null),
    lastGood: () => this.settings.backupLastGood,
    saveLastGood: async (value) => {
      this.settings.backupLastGood = value
      await this.saveSettings()
    }
  })
  private backupCheck: number | null = null
  /** The window about a held decrypted copy, while it is open. */
  private copyWaits: CopyWaitsModal | null = null
  /** The window a device new to the vault on the server is asked in, from comparing to done. */
  private joinModal: JoinModal | null = null
  /** The window asking about moves made while Mycel was not running here, while it is open (docs/MOVES.md). */
  private movesModal: MovesModal | null = null
  /** The setup guide while it is open: the question above waits for it. */
  private wizard: SetupWizard | null = null
  /** The Time Machine: the past in the files, the sync stopped meanwhile (`docs/TIMEMACHINE.md`). */
  private timeMachine!: TimeMachineControl
  /** The account settings as they were when the sync stopped for the Time Machine: backups and rollbacks read them meanwhile. */
  private frozenSettings: AccountSettings | null = null
  /** Locks of the vault this device took itself - a rollback's, the Time Machine's: their notices are no news here. */
  private readonly ownLocks = new OwnLocks()
  /** Another device's lock, shown here once. */
  private lockShown: string | null = null
  private lockModal: LockedModal | null = null
  /** Another device's lock as it stands, for the window that lifts it again once its first one was closed. */
  private otherLock: { lock: VaultLockInfo; purpose: LockPurpose | null } | null = null
  /** What may not be edited here: the Time Machine's own scope, another device's lock. */
  private readonly editLocks = new EditLocks()
  /** The id of the vault lock this device writes under - a restore or a rollback -, named to every new connection. */
  private heldLockId: string | null = null
  private explorerGuard: ExplorerGuard | null = null
  private refusedAt = 0
  private noticeBadge: HTMLElement | null = null
  /** The notification center's list of rollbacks, drawn again when the account's settings change. */
  private readonly rollbackListeners = new Set<() => void>()
  /**
   * Notes and files a rollback here moved to the trash, until when: in a shared
   * folder that is a delete for everyone, whose notice then offers to undo the
   * rollback rather than the delete alone.
   */
  private readonly trashedByRollback = new Map<string, number>()

  private unlocked: Unlocked | null = null
  /** The sync while it runs, from the moment it starts being built until it is taken down (`SyncSession`). */
  private sync: SyncSession | null = null
  private get vault(): OpenVault | null {
    return this.sync?.vault ?? null
  }
  private get keys(): KeyRing | null {
    return this.sync?.keys ?? null
  }
  private get socket(): VaultSocket | null {
    return this.sync?.socket ?? null
  }
  private get index(): VaultIndex | null {
    return this.sync?.index ?? null
  }
  private get store(): DocStore | null {
    return this.sync?.store ?? null
  }
  private get attachments(): AttachmentStore | null {
    return this.sync?.attachments ?? null
  }
  private get backups(): BackupStore | null {
    return this.sync?.backups ?? null
  }
  private get accountSettings(): AccountSettings | null {
    return this.sync?.accountSettings ?? null
  }
  private get sharing(): Sharing | null {
    return this.sync?.sharing ?? null
  }
  private get folders(): Folders | null {
    return this.sync?.folders ?? null
  }
  private get sharedFiles(): SharedFiles | null {
    return this.sync?.sharedFiles ?? null
  }
  private get linkClaims(): LinkClaims | null {
    return this.sync?.linkClaims ?? null
  }
  private get contacts(): Contacts | null {
    return this.sync?.contacts ?? null
  }
  private get trash(): Trash | null {
    return this.sync?.trash ?? null
  }
  private get reviews(): ReviewStore | null {
    return this.sync?.reviews ?? null
  }
  private get started(): boolean {
    return this.sync?.started ?? false
  }
  /** What the stopped store knew of the texts its editors held, for the next store of the same vault. */
  private readonly carried = new CarriedTexts()
  /** Notes and folders whose unknown members are being asked about right now. */
  private readonly unknownMembersShown = new Set<string>()
  private readonly folderMarks = new FolderMarks()
  /** Notes merged without anyone choosing, marked in the explorer until looked at. */
  private readonly reviewMarks = new ReviewMarks()
  private unwatchReviews: (() => void) | null = null
  private reviewMarksTimer: number | null = null
  /** The window about a vault deleted on the server (0.9.24); what it offers stays in `settings.deletedVault` (0.9.40). */
  private deletedModal: VaultDeletedModal | null = null
  private deletionHandling: Promise<void> | null = null
  private deletedCheck: Promise<void> | null = null
  /** The vault this device is deleting this very moment. */
  private deletingHere: string | null = null
  /** Editors and the reading view follow the links of shared notes across restarts of the sync, through this. */
  private readonly linkListeners = new Set<(docId: string) => void>()
  private readonly linkHost: LinkGuardHost = {
    docIdFor: (path) => this.store?.docIdForPath(path) ?? null,
    linksOf: (docId) => this.linkClaims?.linksOf(docId) ?? [],
    onChange: (listener) => {
      this.linkListeners.add(listener)
      return () => this.linkListeners.delete(listener)
    },
    leadsNowhere: (link) => {
      new Notice(`"${link.ref}" is ${describeTheirs(link)} - it leads nowhere here.`, 8_000)
    }
  }
  /** Whether every link to `ref` in a note is someone else's: notes shared along with it follow only this account's. */
  private readonly foreignLink: ForeignLink = (path, ref) => this.sync?.foreignLink(path, ref) ?? false
  private movedSettings: Partial<SharedSettings> | null = null
  private settingTab: MycelSettingTab | null = null
  private statusBar!: HTMLElement
  private noteStatus!: HTMLElement
  private shareStatus!: HTMLElement
  private noteStatusKey = ''
  /** The lock in the header of each view showing a note shared to read only - where one tries to type. */
  private readonly readOnlyMarks = new Map<MarkdownView, { text: string; el: HTMLElement }>()
  private status: SocketStatus = 'disconnected'
  private opening = false
  /**
   * Bumped by every stop. A start still waiting for the server or the disk
   * when it happens builds nothing after it: one that went on after the
   * plugin was unloaded left a second copy of the plugin running, unseen -
   * its own connection, no editor, a log nobody reads - which took
   * Obsidian's saves of the note open in the live copy for edits, and
   * merged them in with conflict markers.
   */
  private syncRun = 0
  private unloaded = false
  /** Why this device's databases do not open (`sync/storage.ts`): the sync stays stopped until Obsidian restarts or it is tried again. */
  private storageTrouble: string | null = null
  private storageModal: StorageModal | null = null
  private storageRecovering = false
  private storageRestartedAt = 0

  async onload(): Promise<void> {
    // Before anything else: every file this plugin touches from here on goes
    // through the gate - the vault's own notes and files and this plugin's
    // folder, nothing hidden, nothing outside (`guard.ts`).
    this.app = gateApp(this.app, this.pluginDir())
    await this.loadSettings()
    log.verbose = this.settings.verboseLog
    await log.attach(this.app.vault.adapter, `${this.pluginDir()}/logs`)
    log.info(`loaded ${this.manifest.version}${Platform.isMobile ? ' on mobile' : ''}`)
    await notices.attach(this.app.vault.adapter, `${this.pluginDir()}/notices.json`)
    this.timeMachine = this.makeTimeMachine()

    this.statusBar = this.addStatusBarItem()
    this.statusBar.addEventListener('click', () => {
      if (this.storageTrouble !== null && !this.store) this.showStorageTrouble()
      else if (this.settings.disconnecting) void this.finishDisconnect()
      else if (this.sync?.joinWaiting) this.joinAgain()
      else if (this.claimedElsewhere && !this.store) void this.askToTakeOver()
      else if (this.settings.deletedVault && !this.store) this.showDeleted()
    })
    // Back in the foreground: on a phone or tablet the system may have closed the databases meanwhile, and WebKit does not
    // always say so (`sync/storage.ts`).
    this.registerDomEvent(activeDocument, 'visibilitychange', () => {
      if (activeDocument.visibilityState === 'visible') storageWatch.check()
    })
    // Another Obsidian vault on this computer took over the vault of the server this one syncs: its window says so here.
    this.registerDomEvent(window, 'storage', (event: StorageEvent) => {
      const vaultId = this.vault?.vaultId
      if (vaultId && event.key === claimKey(vaultId)) void this.claimTaken(vaultId)
    })
    this.noteStatus = this.addStatusBarItem()
    this.noteStatus.addClass('mycel-note-status')
    this.noteStatus.addEventListener('click', (event) => this.openConnectMenu(event))
    this.shareStatus = this.addStatusBarItem()
    this.shareStatus.addClass('mycel-share-status')
    this.shareStatus.addEventListener('click', () => this.openAccess())
    this.register(this.timeMachine.onChange(() => this.renderStatus()))
    this.register(() => this.unmarkReadOnlyViews())
    // Cheap - a few lookups for one note - and it catches every way a note
    // changes state without wiring each of them up.
    this.registerInterval(window.setInterval(() => this.renderNoteStatus(), NOTE_STATUS_MS))
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.renderNoteStatus()))
    // A shared note's links may have changed: its files follow.
    this.registerEvent(this.app.metadataCache.on('changed', (file) => this.sync?.linksRead(file)))
    // Files over this device's download limit come when a note needs them.
    this.registerEvent(
      this.app.workspace.on('file-open', (file) => {
        if (file?.extension === 'md') void this.attachments?.fetchFor(file)
        void this.timeMachine.opened(file)
        this.renderNoteStatus()
      })
    )
    // A lock taken or let go: the headers' locks, the status and the explorer follow at once.
    this.register(
      this.editLocks.onChange(() => {
        this.noteStatusKey = ''
        this.renderStatus()
        this.renderNoteStatus()
        this.explorerGuard?.refresh()
        this.settingTab?.refresh()
      })
    )
    this.register(this.timeMachine.onChange(() => this.explorerGuard?.refresh()))
    this.register(notices.handle('folder-undelete', (data) => this.undoFolderDelete(data as DeletedBatch)))
    this.register(notices.handle('rollback-undo', async (data) => this.undoRollback(data as string)))
    this.register(
      notices.handle('share-linked-file', async (data) => {
        const { docId, ref } = (data ?? {}) as { docId?: unknown; ref?: unknown }
        if (typeof docId !== 'string' || typeof ref !== 'string') return
        if (!this.sharedFiles) throw new Error('Sync is not running.')
        this.sharedFiles.approve(docId, ref)
      })
    )
    this.register(notices.handle('share-linked-note', async (data) => this.shareLinkedNote(data)))
    this.register(notices.handle('join-vault', async () => this.joinAgain()))
    this.register(
      notices.handle('moves', async () => {
        const moves = this.sync?.moves
        if (moves && moves.waiting.length > 0) this.showMoves(moves)
        else new Notice('Mycel: nothing moved or deleted waits for you any more.')
      })
    )
    this.register(notices.handle('disconnect-finish', async () => this.finishDisconnect()))
    this.register(
      notices.handle(EMPTY_MEANT, async (data) => {
        if (typeof data !== 'string') return
        const emptyReads = this.sync?.emptyReads
        if (!emptyReads) throw new Error('Sync is not running.')
        emptyReads.meantEmpty(data)
      })
    )
    this.register(notices.handle('vault-deleted', async () => this.showDeleted()))
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => this.noteMenu(menu, file)))
    this.registerEvent(
      this.app.workspace.on('editor-menu', (menu, _editor, info) => {
        if (info.file) this.noteMenu(menu, info.file)
      })
    )
    this.settingTab = new MycelSettingTab(this.app, this)
    this.addSettingTab(this.settingTab)
    this.register(this.backupServers.onChange(() => this.settingTab?.refresh()))
    // Obsidian adds this to every Markdown editor and keeps it there across
    // file switches and mode changes.
    this.registerEditorExtension(this.editors.extension)
    // Someone else's links in a shared note: marked, and opening what they mean here or nothing (`LinkClaims`).
    const fileOf = (state: EditorState): { path: string } | null => state.field(editorInfoField, false)?.file ?? null
    this.registerEditorExtension(linkGuardExtension(this.linkHost, fileOf))
    this.registerMarkdownPostProcessor((el, context) => markRendered(this.linkHost, el, context.sourcePath))
    this.register(guardLinkOpening(this.app.workspace, this.linkHost))
    // A note showing its past: read-only, its changes against now marked. A locked note: read-only, and says so.
    this.registerEditorExtension(
      pastEditorExtension(
        {
          pastOf: (path) => this.timeMachine.pastOf(path),
          lockedWhy: (path) => this.editLocks.lockOf(path)?.why ?? null,
          banner: (path) => this.lockBanner(path),
          onChange: (listener) => {
            const unwatchMachine = this.timeMachine.onChange(listener)
            const unwatchLocks = this.editLocks.onChange(listener)
            return () => {
              unwatchMachine()
              unwatchLocks()
            }
          }
        },
        (state) => state.field(editorInfoField, false)?.file ?? null
      )
    )
    this.registerView(
      TIME_MACHINE_VIEW,
      (leaf) =>
        new TimeMachineView(leaf, {
          session: () => this.timeMachine.current,
          onChange: (listener) => this.timeMachine.onChange(listener),
          open: (path) => {
            const file = this.app.vault.getAbstractFileByPath(path)
            if (file instanceof TFile) void this.app.workspace.getLeaf(false).openFile(file)
          },
          restore: (item) => void this.timeMachine.restoreItem(item)
        })
    )
    this.registerView(
      NOTIFICATIONS_VIEW,
      (leaf) =>
        new NotificationsView(leaf, {
          rollbacks: () => this.rollbackRecords(),
          onRollbacks: (listener) => {
            this.rollbackListeners.add(listener)
            return () => this.rollbackListeners.delete(listener)
          },
          undo: (record) => void this.timeMachine.openBefore(record)
        })
    )
    this.addNotificationsRibbon()

    this.addRibbonIcon('refresh-cw', 'Mycel status', () => this.showStatus())
    this.addCommand({ id: 'setup', name: 'Set up this device…', callback: () => this.openSetup() })
    this.addCommand({
      id: 'join-vault',
      name: 'Compare this vault with the server…',
      checkCallback: (checking) => {
        if (!this.sync?.joinWaiting) return false
        if (!checking) this.joinAgain()
        return true
      }
    })
    this.addCommand({
      id: 'moves',
      name: 'Moved or deleted while not syncing…',
      checkCallback: (checking) => {
        const moves = this.sync?.moves
        if (!moves || moves.waiting.length === 0) return false
        if (!checking) this.showMoves(moves)
        return true
      }
    })
    this.addCommand({ id: 'show-status', name: 'Show sync status', callback: () => this.showStatus() })
    this.addCommand({ id: 'notifications', name: 'Open notifications and rollbacks', callback: () => void this.openNotifications() })
    this.addCommand({
      id: 'time-machine-note',
      name: 'Open the Time Machine for this note',
      callback: () => {
        const file = this.app.workspace.getActiveFile()
        if (file && file.extension !== 'md') this.openFileVersions(file)
        else this.openNoteTimeMachine()
      }
    })
    this.addCommand({ id: 'time-machine', name: 'Open the Time Machine for the vault', callback: () => void this.openTimeMachine({ kind: 'vault' }) })
    this.addCommand({
      id: 'time-machine-close',
      name: 'Time Machine: abort - every file back as it was',
      checkCallback: (checking) => {
        if (!this.timeMachine.current) return false
        if (!checking) void this.timeMachine.backToNow()
        return true
      }
    })
    this.addCommand({ id: 'open-backups', name: 'Browse backups', callback: () => this.openBackups() })
    this.addCommand({ id: 'deleted-notes', name: 'Deleted notes and files…', callback: () => this.openTrash() })
    this.addCommand({ id: 'copy-log', name: 'Copy the log (for a bug report)', callback: () => void this.copyLog() })
    this.addCommand({ id: 'compare-versions', name: 'Compare the two versions of this note', callback: () => void this.openReview() })
    this.addCommand({ id: 'review-notes', name: 'Notes with two versions…', callback: () => void this.openReviews() })
    this.addCommand({
      id: 'vault-deleted',
      name: 'The vault was deleted on the server…',
      checkCallback: (checking) => {
        if (!this.settings.deletedVault) return false
        if (!checking) this.showDeleted()
        return true
      }
    })
    this.addCommand({ id: 'resync-note', name: 'Force resync of this note', callback: () => void this.resyncActive() })
    this.addCommand({
      id: 'restart-sync',
      name: 'Reconnect and rescan the vault',
      callback: () => void this.restartSync()
    })
    this.addCommand({ id: 'backup-now', name: 'Back up this vault now, on every backup server', callback: () => void this.backUpNow() })
    this.addCommand({ id: 'share-note', name: 'Share this note…', callback: () => this.openShare() })
    this.addCommand({ id: 'note-access', name: 'Who has access to this note', callback: () => this.openAccess() })
    this.addCommand({ id: 'shared-with-me', name: 'Notes shared with me', callback: () => this.openIncoming() })
    this.addCommand({
      id: 'detach-note',
      name: 'Make this shared note my own copy',
      callback: () => void this.detachActive()
    })

    this.registerVaultEvents()
    this.registerInterval(window.setInterval(() => void this.compact(), COMPACT_EVERY_MS))
    this.registerInterval(window.setInterval(() => this.sharedFiles?.scheduleAll(), SHARED_FILES_EVERY_MS))
    // A vault deleted on the server: taken back on another device, made anew, or gone meanwhile - no socket says so.
    this.registerInterval(window.setInterval(() => void this.checkDeleted(), DELETED_CHECK_EVERY_MS))

    // The vault is not fully indexed while Obsidian is still starting, and a
    // scan that races it would treat half the notes as missing. A past the
    // Time Machine left in the files goes back first: started before that,
    // the sync would take it for edits and send it everywhere.
    this.app.workspace.onLayoutReady(() => {
      this.installExplorerGuard()
      if (!this.unloaded && this.offersSetup()) this.openSetup()
      void this.timeMachine.recoverAtStart().then((free) => {
        // Disconnecting stopped half way - Obsidian closed, a failure -: carried on before anything syncs.
        if (this.settings.disconnecting) void this.finishDisconnect()
        else if (free) void this.startSync()
        void this.checkDeleted()
      })
    })
  }

  /** The explorer while something is locked: what the Time Machine does not show stays shut, a locked note unchanged. */
  private installExplorerGuard(): void {
    if (this.unloaded || this.explorerGuard) return
    const guard = new ExplorerGuard(this.app.workspace.containerEl.doc, () => this.explorerPolicy(), (why) => {
      // A notice per refused click would pile up.
      if (Date.now() - this.refusedAt < 3_000) return
      this.refusedAt = Date.now()
      new Notice(why, 6_000)
    })
    this.explorerGuard = guard
    const uninstall = guard.install()
    this.register(() => {
      uninstall()
      this.explorerGuard = null
    })
    guard.refresh()
  }

  private explorerPolicy(): ExplorerPolicy | null {
    const own = this.timeMachine.explorerPolicy()
    if (own) return own
    const other = this.editLocks.otherLock
    if (!other) return null
    return { refuseOpen: () => null, refuseChange: (path) => (inLockScope(other.scope, path) ? other.why : null), dimOutside: null }
  }

  /** Every rollback and restore of the account, newest first - from the settings frozen while the sync is stopped. */
  private rollbackRecords(): RollbackRecord[] {
    return (this.accountSettings ?? this.frozenSettings)?.rollbacks() ?? []
  }

  /** *Undo…* of a rollback's notice: the Time Machine at the moment before it. */
  private async undoRollback(id: string): Promise<void> {
    const record = this.rollbackRecords().find((each) => each.id === id)
    if (!record) {
      new Notice('That rollback is no longer listed: the last 50 are kept. Open the Time Machine and go to the moment before it.')
      return
    }
    await this.timeMachine.openBefore(record)
  }

  /**
   * The bar at the top of an editor showing a locked note - the lock in its
   * header was missed (the user, 0.8.16). Not while this device shows the past:
   * the Time Machine's own bar says it there.
   */
  private lockBanner(path: string): { text: string; unlock: (() => void) | null } | null {
    const lock = this.editLocks.lockOf(path)
    if (!lock || (lock.own && this.timeMachine.current)) return null
    return lock.own
      ? { text: lock.why, unlock: null }
      : { text: this.lockSentence(), unlock: () => this.openLockModal() }
  }

  /** Another device's lock in a sentence: what it is for. */
  private lockSentence(): string {
    const other = this.otherLock
    const device = other?.purpose ? deviceWords(other.purpose.device) : 'another device of yours'
    const what = other?.purpose?.what ?? 'the vault'
    return other?.lock.kind === 'rollback'
      ? `Read-only while ${device} rolls back ${what}.`
      : `Read-only while the Time Machine on ${device} shows the past of ${what}.`
  }

  /** Obsidian waits for nothing here; `unloading` is what still runs, for whoever must wait for it (the tests). */
  onunload(): void {
    this.unloading = this.tearDown()
  }

  unloading: Promise<void> = Promise.resolve()

  // Not `unload`: that is Obsidian's own, which calls `onunload`.
  private async tearDown(): Promise<void> {
    this.unloaded = true
    await this.timeMachine.unload()
    await this.stopSync()
    this.frozenSettings?.destroy()
    this.frozenSettings = null
    log.info('unloaded')
    notices.detach()
    await log.detach()
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings)
    log.verbose = this.settings.verboseLog
    this.store?.setOptions(this.storeOptions())
    this.attachments?.setOptions(this.attachmentOptions())
    // A higher limit may let files in that waited.
    void this.attachments?.applyRemoteChanges()
  }

  /** Everything still only on the server, whatever this device's limit. */
  async downloadAllAttachments(): Promise<number> {
    if (!this.attachments?.isReady) throw new Error('Mycel is not connected yet.')
    return this.attachments.fetchAll()
  }

  /** The recent log, onto the clipboard - for a bug report. */
  async copyLog(): Promise<void> {
    const header = `Mycel ${this.manifest.version}${Platform.isMobile ? ' on mobile' : ''}, log of today and yesterday (UTC)`
    await navigator.clipboard.writeText(withSummary(await log.recent(), header))
    new Notice('Mycel: the log of today and yesterday is on the clipboard.')
  }

  private async loadSettings(): Promise<void> {
    const stored = ((await this.loadData()) ?? {}) as Record<string, unknown>
    const settings = { ...DEFAULT_SETTINGS }
    for (const key of Object.keys(DEFAULT_SETTINGS) as Array<keyof MycelSettings>) {
      const value = stored[key]
      if (typeof value === typeof DEFAULT_SETTINGS[key]) (settings as Record<string, unknown>)[key] = value
    }
    if (stored.attachmentDownloadLimitMb === undefined && Platform.isMobile) settings.attachmentDownloadLimitMb = MOBILE_DOWNLOAD_LIMIT_MB
    const marker = stored.disconnecting as { keepCopies?: unknown; vaultIds?: unknown } | null | undefined
    if (marker !== null && marker !== undefined) {
      // Unreadable, it is still a disconnect under way: carried on, keeping what it is unsure of.
      const vaultIds = Array.isArray(marker.vaultIds) ? marker.vaultIds.filter((id): id is string => typeof id === 'string') : []
      settings.disconnecting = { keepCopies: marker.keepCopies !== false, vaultIds }
    }
    settings.deletedVault = parseDeletedVault(stored.deletedVault)
    this.settings = settings
    if (!settings.deviceId) {
      settings.deviceId = toHex(randomBytes(8))
      await this.saveData(settings)
    }
    const moved: Partial<SharedSettings> = {}
    for (const key of MOVED_TO_ACCOUNT) {
      if (stored[key] !== undefined) (moved as Record<string, unknown>)[key] = stored[key]
    }
    this.movedSettings = Object.keys(moved).length > 0 ? moved : null
  }

  private async storeToken(token: string | null, username: string | null): Promise<void> {
    this.settings.token = token ?? ''
    this.settings.username = username ?? ''
    // A session stored while a deleted vault's is kept is a sign-in here - of any account -, and it replaced the kept
    // keys in Obsidian's storage: taken back, the vault no longer syncs here by itself. In the same write, so a crash
    // between the two never leaves the card believing in keys that are another account's.
    const kept = this.settings.deletedVault
    if (token && kept?.dormant) kept.dormant = false
    await this.saveData(this.settings)
  }

  private vaultName(): string {
    return this.settings.vaultName || this.app.vault.getName()
  }

  /** What the account's other devices call this one. */
  deviceName(): string {
    return this.settings.deviceName.trim() || defaultDeviceName(Platform)
  }

  /** The account id, not the name: names are not unique, and a caret of one's own other device is told apart by it. */
  private user(): CollabUser {
    const name = this.unlocked?.username ?? 'me'
    return { id: this.unlocked?.accountId ?? name, name, ...userColor(name) }
  }

  private pluginDir(): string {
    return this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`
  }

  private shared(): SharedSettings {
    return this.accountSettings?.get() ?? DEFAULT_SHARED_SETTINGS
  }

  sharedSettings(): SharedSettings | null {
    return this.accountSettings?.get() ?? null
  }

  updateSharedSettings(patch: Partial<SharedSettings>): void {
    this.accountSettings?.set(patch)
    this.store?.setOptions(this.storeOptions())
    this.attachments?.setOptions(this.attachmentOptions())
  }

  private attachmentOptions(): AttachmentOptions {
    const limit = this.settings.attachmentDownloadLimitMb
    return {
      excludeGlobs: this.shared().excludeGlobs,
      downloadLimitBytes: limit < 0 ? null : Math.round(limit * MB),
      settleMs: ATTACHMENT_SETTLE_MS,
      canvasSettleMs: CANVAS_SETTLE_MS,
      rescanMs: ATTACHMENT_RESCAN_MS,
      minVersionAgeMs: ATTACHMENT_MIN_VERSION_AGE_MS
    }
  }

  private storeOptions(): DocStoreOptions {
    const shared = this.shared()
    return {
      vaultId: this.vault?.vaultId ?? '',
      user: this.user(),
      excludeGlobs: shared.excludeGlobs,
      maxLoadedDocuments: NOTES_HELD_OPEN,
      syncTimeoutMs: this.settings.syncTimeoutMs,
      writeDebounceMs: this.settings.writeDebounceMs
    }
  }

  // --- account -------------------------------------------------------------

  /**
   * `signedIn`: told as soon as the account is open, before the sync starts -
   * the first start reads the whole vault, and the setup wizard goes on meanwhile.
   */
  async signIn(username: string, password: string, signedIn?: () => void): Promise<void> {
    if (!username || !password) throw new Error('Enter your name and password.')
    await this.stopSync()
    await this.session.login(username, password, (again) => askTotpCode(this.app, again))
    new Notice(`Mycel: signed in as ${this.settings.username}.`)
    // Whatever the caller draws, signed in means syncing.
    try {
      signedIn?.()
    } finally {
      await this.startSync()
    }
  }

  /** Whether the configured server can be signed in to, and how it takes new accounts. */
  probeServer(): Promise<ServerProbe> {
    return probeServer(this.api, this.session.pinnedServerId())
  }

  /** Signed out: the server at this address was set up anew, or is another one; it is the one to use from now on. */
  useNewServer(): void {
    this.session.forgetServer()
    log.info(`the server at ${this.settings.serverUrl} is taken as a new one`)
  }

  /**
   * `showCode`: shows the new account's recovery code, before the sync starts -
   * the first start reads the whole vault. Without it, a window of its own does;
   * the setup wizard shows it as one of its steps.
   */
  async createAccount(username: string, password: string, repeat: string, invite: string, showCode?: (code: string) => void): Promise<void> {
    if (!username) throw new Error('Choose a name.')
    const verdict = judgePassword(password, [username])
    if (!verdict.ok) throw new Error(verdict.reason)
    // A typo here, and only the recovery code still opens the account.
    if (password !== repeat) throw new Error('The passwords differ.')
    await this.stopSync()
    const { recoveryCode } = await this.session.register(username, password, invite)
    new Notice(`Mycel: account ${this.settings.username} created. Keep the password safe.`, 8_000)
    // Whatever the caller draws, signed in means syncing.
    let shown: Promise<void> = Promise.resolve()
    try {
      if (showCode) showCode(recoveryCode)
      else {
        const modal = new RecoveryCodeModal(
          this.app,
          recoveryCode,
          'Your account is ready. If you ever forget your password - or the name you signed up with - this code gets you back in.'
        )
        modal.open()
        shown = modal.closed
      }
    } finally {
      // Only once the code is gone: the first start asks about the vault in a window of its own, which opened over
      // the code (1.0.13).
      await shown
      await this.startSync()
    }
  }

  /**
   * Offered by itself once, on a device never connected: nobody signed in and
   * the address never changed from the default. A device signed out later -
   * by hand, or by the server - keeps its address and is not asked.
   */
  private offersSetup(): boolean {
    const settings = this.settings
    return !settings.setupShown && !settings.username && !settings.token && settings.serverUrl === DEFAULT_SETTINGS.serverUrl
  }

  /** The setup wizard: how Mycel works, and this device connected step by step. */
  openSetup(): void {
    if (!this.settings.setupShown) {
      this.settings.setupShown = true
      void this.saveSettings()
    }
    const wizard = new SetupWizard(this.app, this, () => this.settingTab?.afterSetup())
    this.wizard = wizard
    void wizard.closed.then(() => {
      if (this.wizard === wizard) this.wizard = null
    })
    wizard.open()
  }

  /**
   * "Forgot your password?": the recovery code opens the account's keys, which
   * the name and password chosen now wrap anew. The code is spent; the new one
   * is shown once. Every other device of the account is signed out.
   */
  async recoverAccount(code: string, username: string, password: string, repeat: string): Promise<void> {
    if (!code.trim()) throw new Error('Enter your recovery code.')
    if (!username) throw new Error('Choose the name to sign in with from now on.')
    const verdict = judgePassword(password, [username])
    if (!verdict.ok) throw new Error(verdict.reason)
    if (password !== repeat) throw new Error('The passwords differ.')
    await this.stopSync()
    const { unlocked, recoveryCode, totpWasOn } = await this.session.recover(code, username, password, (problem) => askKeepTotp(this.app, problem))
    // Already, not only once sync started: the offer below may come first.
    this.unlocked = unlocked
    const withCode = unlocked.bundle.totp ? ' and a code from your authenticator app, as before' : ''
    new Notice(`Mycel: account recovered, signed in as ${this.settings.username}. Your other devices sign in again with the new password${withCode}.`, 12_000)
    // The recovery turned two-factor sign-in off - the phone was lost, or
    // its entry. Offered again once the new code is written down.
    const offerTotp = totpWasOn
      ? () => this.openTotpSetup('Two-factor sign-in was on, and the recovery turned it off. Turn it on again, with your phone - or close this to do it later in the settings.')
      : null
    const shown = new RecoveryCodeModal(this.app, recoveryCode, 'The code you used no longer works. This is your new one.', offerTotp)
    shown.open()
    // A device new to the vault would ask about it over the code otherwise, as after creating an account.
    await shown.closed
    await this.startSync()
    void this.reconnectBackups(password)
  }

  /** What the settings show about two-factor sign-in; null while not signed in. */
  totpState(): 'on' | 'off' | null {
    const bundle = this.unlocked?.bundle
    if (!bundle) return null
    return bundle.totp ? 'on' : 'off'
  }

  /**
   * What the server says about the account now - 2FA, the recovery code - and
   * an open settings tab shows it. Another device changed it, or this one was
   * away when that happened. Offline, what this device knew stays.
   */
  async refreshAccount(): Promise<void> {
    const unlocked = this.unlocked
    if (!unlocked) return
    try {
      const refreshed = await this.session.refreshBundle(unlocked)
      // Signed out or in again meanwhile: that is the account now.
      if (this.unlocked !== unlocked) return
      this.unlocked = refreshed
    } catch (error) {
      log.debug(`asking the server about the account failed: ${error instanceof Error ? error.message : String(error)}`)
      return
    }
    this.settingTab?.refresh()
    const bundle = this.unlocked.bundle
    const running = this.vault?.vaultId
    // Deleted from another device or by the admin: its connection may still be open here.
    if (running && (bundle.deletedVaults ?? []).some((vault) => vault.vaultId === running)) {
      void this.handleVaultDeleted(running, false)
      return
    }
    void this.checkDeleted()
  }

  /**
   * Someone deleted the vault that notes or folders they share with this account are in (0.9.41): said once per
   * deletion, in the notification center too. Nothing stops - the others go on writing - until the vault is cleared.
   */
  private async ownerVaultNews(rooms: OwnerVaultDeleted[]): Promise<void> {
    const told = new Set(this.settings.ownerVaultsTold ?? [])
    const fresh = new Map<string, OwnerVaultDeleted[]>()
    for (const room of rooms) {
      const key = `${room.owner}/${room.deletedAt}`
      if (!told.has(key)) fresh.set(key, [...(fresh.get(key) ?? []), room])
    }
    if (fresh.size === 0) return
    const base = (path: string): string => (path.split('/').pop() ?? path).replace(/\.md$/, '')
    for (const [key, each] of fresh) {
      const first = each[0]
      const folders = new Set(each.filter((room) => roomKind(room.room) === 'fld').map((room) => roomSubject(room.room)))
      const names: string[] = []
      for (const room of each) {
        const id = roomSubject(room.room)
        if (roomKind(room.room) === 'fld') {
          const path = this.sync?.index?.folder(id)?.path
          if (path) names.push(`the folder "${base(path)}"`)
          continue
        }
        const entry = this.store?.entry(id)
        // A folder's notes go with the folder named.
        if (entry && !entry.deletedAt && !(entry.folder && folders.has(entry.folder))) names.push(`"${base(entry.path)}"`)
      }
      const name = this.contactName(first.owner)
      const what = names.length > 0 ? names.slice(0, 5).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '') : 'what they share with you'
      new Notice(
        `Mycel: ${name} deleted their vault on the server - ${what} ${names.length === 1 ? 'is' : 'are'} in it. Until ${new Date(first.purgeAt).toLocaleString()} the share goes on: you can keep writing, and if ${name} takes the vault back, they get everything. Then it ends, and you keep your copy, with its history.`,
        0
      )
      told.add(key)
    }
    this.settings.ownerVaultsTold = Array.from(told).slice(-50)
    await this.saveData(this.settings)
  }

  // --- a vault deleted on the server (0.9.24; offered back on a card since 0.9.40) ---------------------

  /**
   * The vault this device synced, deleted on the server (the user's design, 2026-12-01): the device looks signed
   * out - the sign-in form, for another account or another vault name - while it keeps this account's session, keys
   * and all, and the card at the top of the Account tab offers the vault back until its data is gone. Signed in and
   * syncing nothing, as before, read as half signed in; and once its window was closed, nothing offered it back.
   */
  private async vaultWasDeleted(info: DeletedVaultInfo, deletedHere: boolean): Promise<void> {
    // The server closes this device's socket too: whichever hears of it first, it was deleted here.
    const own = deletedHere || this.deletingHere === info.vaultId
    const before = this.settings.deletedVault
    const told = before !== null && before.vaultId === info.vaultId
    const token = this.settings.token
    this.settings.deletedVault = {
      ...info,
      serverUrl: this.settings.serverUrl,
      username: this.settings.username || (told ? before.username : ''),
      accountId: this.unlocked?.bundle.accountId ?? (told ? before.accountId : ''),
      token: token || (told ? before.token : ''),
      // The session signed in now is the one that found it deleted: kept as it is, and looking signed out.
      dormant: token !== '',
      vaultSetting: this.settings.vaultName
    }
    this.settings.username = ''
    this.settings.token = ''
    await this.saveData(this.settings)
    this.unlocked = null
    log.warn(
      `the vault was deleted on the server (${info.by}, ${new Date(info.deletedAt).toISOString()}): nothing syncs; this device looks signed out and keeps the session that can take it back`
    )
    // Its data gone, what this device kept of it for the sync is of no use any more.
    if (info.purgedAt !== null) void this.clearLocalVault(info.vaultId)
    this.renderStatus()
    this.settingTab?.refresh()
    if (!told) {
      // Kept in the notification center: the window closed, it is found there, in the status bar and in the settings.
      noticeWithAction(
        `Mycel: "${info.name || this.vaultName()}" was deleted on the server. Nothing syncs here; Settings → Mycel → Account offers it back until ${new Date(info.purgeAt).toLocaleString()}.`,
        10_000,
        { label: 'What now…', kind: 'vault-deleted', data: null }
      )
    }
    this.showDeleted(own)
  }

  /** The window about the deleted vault - what happened, the way on. Also from the status bar, the command and the notification center. */
  showDeleted(own = false): void {
    const state = this.settings.deletedVault
    if (!state) {
      new Notice('Mycel: no deleted vault waits for a choice any more.')
      return
    }
    this.deletedModal?.close()
    const modal = new VaultDeletedModal(this.app, state, own, {
      restore: () => this.takeDeletedBack(),
      uploadAnew: state.dormant ? () => this.uploadDeletedAnew() : null,
      otherVault: () => this.openOwnSettings()
    })
    modal.onClose = () => {
      modal.contentEl.empty()
      if (this.deletedModal === modal) this.deletedModal = null
    }
    this.deletedModal = modal
    modal.open()
  }

  /** The server and session a deleted vault was seen on, whatever this device is signed in to now. */
  private keptApi(state: DeletedVaultState): ConnectApi {
    return new ConnectApi(() => state.serverUrl, obsidianHttp, () => state.token || null)
  }

  /** "Take it back", from the card or the window: through the kept session, whatever is signed in now. */
  async takeDeletedBack(): Promise<void> {
    const state = this.settings.deletedVault
    if (!state) return
    const signIn = `Sign in as ${state.username}, then take it back.`
    if (!state.token) throw new Error(`this device's session of ${state.username} has ended. ${signIn}`)
    try {
      await this.keptApi(state).restoreVault(state.vaultId)
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await this.keptSessionRefused(state)
        throw new Error(`the server no longer takes this device's session of ${state.username}. ${signIn}`)
      }
      throw error
    }
    log.info(`took the deleted vault ${state.vaultId} back on the server`)
    await this.deletedSettled('back', state)
  }

  /** "Upload anew", for the session kept as it was: a new vault of the name, from this device's files, compared first. */
  async uploadDeletedAnew(): Promise<void> {
    const state = this.settings.deletedVault
    if (!state?.dormant || !state.token || this.settings.token) throw new Error(`sign in as ${state?.username ?? 'the account'} first.`)
    // The kept session signed in again for it - and the card back as it was if anything fails.
    this.settings.deletedVault = null
    this.settings.username = state.username
    this.settings.token = state.token
    this.settings.vaultName = state.vaultSetting
    await this.saveData(this.settings)
    let unlocked: Unlocked | null = null
    try {
      unlocked = await this.session.unlock()
      if (unlocked) {
        this.unlocked = unlocked
        await this.session.createVaultAnew(unlocked, state.name || this.vaultName(), state.vaultId)
      }
    } catch (error) {
      await this.keepDeleted({ ...state, token: this.settings.token || state.token })
      throw error
    }
    if (!unlocked) {
      // Refused, and its keys forgotten with it: signing in as the account does it now.
      await this.keepDeleted({ ...state, token: '', dormant: false })
      throw new Error(`the server no longer takes this device's session of ${state.username}. Sign in as ${state.username}, then choose again.`)
    }
    log.info(`made the deleted vault ${state.vaultId} anew under its name`)
    void this.clearLocalVault(state.vaultId)
    this.renderStatus()
    this.settingTab?.refresh()
    await this.startSync()
  }

  /** The card back, its session looking signed out. */
  private async keepDeleted(state: DeletedVaultState): Promise<void> {
    this.settings.deletedVault = state
    this.settings.username = ''
    this.settings.token = ''
    this.unlocked = null
    await this.saveData(this.settings)
    this.renderStatus()
    this.settingTab?.refresh()
  }

  /** The server no longer takes the kept session - a password changed, the devices signed out: signing in as its account takes over. */
  private async keptSessionRefused(state: DeletedVaultState): Promise<void> {
    log.info(`the session kept for the deleted vault ${state.vaultId} is no longer taken; signing in as its account takes it back`)
    state.token = ''
    const dormant = state.dormant && !this.settings.token
    state.dormant = false
    // Its keys are as stale: a password changed elsewhere wrapped them anew.
    if (dormant) await this.session.signOut()
    await this.saveData(this.settings)
    this.settingTab?.refresh()
  }

  /**
   * What became of the deleted vault - asked through the kept session, whatever is signed in now: taken back
   * elsewhere, made anew, gone. At the start, when the settings open, and every few minutes while the card stands.
   */
  checkDeleted(): Promise<void> {
    if (!this.settings.deletedVault) return Promise.resolve()
    this.deletedCheck ??= (async () => {
      const state = this.settings.deletedVault
      if (!state) return
      let bundle: AccountBundle | null = null
      if (state.token) {
        try {
          bundle = await this.keptApi(state).account()
        } catch (error) {
          if (error instanceof ApiError && error.status === 401) await this.keptSessionRefused(state)
          else log.debug(`asking about the deleted vault failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      // Taken back or made anew here meanwhile: that answered it.
      if (this.settings.deletedVault !== state) return
      const verdict = deletedVaultVerdict(state, bundle, Date.now())
      if (verdict.kind !== 'deleted') {
        await this.deletedSettled(verdict.kind, state)
        return
      }
      if (JSON.stringify(verdict.state) !== JSON.stringify(state)) {
        this.settings.deletedVault = verdict.state
        await this.saveData(this.settings)
        this.settingTab?.refresh()
      }
    })().finally(() => {
      this.deletedCheck = null
    })
    return this.deletedCheck
  }

  /** What became of the deleted vault, settled: the card goes, and the kept session syncs again or goes with it. */
  private async deletedSettled(kind: 'back' | 'replaced' | 'gone', state: DeletedVaultState): Promise<void> {
    if (this.settings.deletedVault?.vaultId !== state.vaultId) return
    this.deletedModal?.close()
    this.settings.deletedVault = null
    const name = state.name || 'The vault'
    const kept = state.dormant && state.token !== '' && !this.settings.token
    log.info(`the deleted vault ${state.vaultId}: ${kind}${kept ? ', its session signed in again' : ''}`)
    if (kept && kind !== 'gone') {
      // Kept as it was: signed in again, it syncs - the vault itself, or the one made anew in its place, met as a new one.
      this.settings.username = state.username
      this.settings.token = state.token
      this.settings.vaultName = state.vaultSetting
      await this.saveData(this.settings)
      if (kind === 'replaced') void this.clearLocalVault(state.vaultId)
      new Notice(
        kind === 'back' ? `Mycel: "${name}" is back on the server; it syncs again.` : `Mycel: "${name}" was made anew on another device of yours; this one connects to it.`,
        10_000
      )
      this.renderStatus()
      this.settingTab?.refresh()
      await this.startSync()
      return
    }
    // Nothing left to come back to, or another session signed in here: the kept one goes.
    if (state.dormant && !this.settings.token) await this.session.signOut()
    if (kind !== 'back') void this.clearLocalVault(state.vaultId)
    await this.saveData(this.settings)
    const sameAccount = this.unlocked?.bundle.accountId === state.accountId
    new Notice(
      kind === 'back'
        ? `Mycel: "${name}" is back on the server. ${sameAccount ? `To sync it here, choose "${name}" as the vault on the server and switch.` : `To sync it here, sign in as ${state.username} with "${name}" as the vault on the server.`}`
        : kind === 'replaced'
          ? `Mycel: "${name}" was made anew on another device; the deleted one can no longer be taken back.`
          : `Mycel: "${name}" is gone from the server - the time to take it back is over.${kept ? ' Sign in to sync this vault again.' : ''}`,
      12_000
    )
    this.renderStatus()
    this.settingTab?.refresh()
  }

  /** The socket or the account says the running vault was deleted: the sync stops, and the person is asked. One at a time. */
  private handleVaultDeleted(vaultId: string | null, own: boolean): Promise<void> {
    this.deletionHandling ??= (async () => {
      await this.stopSync()
      const unlocked = this.unlocked
      if (unlocked) {
        try {
          this.unlocked = await this.session.refreshBundle(unlocked)
        } catch (error) {
          log.warn('asking the server about the deleted vault failed', error)
        }
      }
      const info = vaultId && this.unlocked ? await this.session.describeDeleted(this.unlocked, vaultId) : null
      if (info) await this.vaultWasDeleted(info, own)
      // Not deleted after all - taken back meanwhile.
      else void this.startSync()
    })().finally(() => {
      this.deletionHandling = null
    })
    return this.deletionHandling
  }

  /** "Delete this vault on the server…", from the settings: the window, a backup first if asked, then the deletion. */
  deleteThisVault(): void {
    const vault = this.vault
    const unlocked = this.unlocked
    if (!vault || !unlocked) {
      new Notice('Mycel: the vault is deleted on the server while it syncs.')
      return
    }
    const backups = this.backupsOf()
    const servers = backups?.servers() ?? []
    new DeleteVaultModal(this.app, {
      name: vault.name,
      vaultId: vault.vaultId,
      backups: servers.map((server) => server.label),
      graceDays: Math.round(VAULT_DELETE_GRACE_MS / (24 * 60 * 60 * 1000)),
      checkPassword: (password) => this.session.checkPassword(unlocked, password),
      run: async (password, backUpFirst) => {
        if (backUpFirst && backups) {
          for (const server of servers) {
            const outcome = await backups.backUpFresh(server.routeId)
            if (!outcome.ok) throw new Error(`the backup on ${server.label} did not go through (${outcome.error ?? 'no reason given'})`)
          }
        }
        if (!this.unlocked) throw new Error('Sign in first.')
        this.deletingHere = vault.vaultId
        try {
          this.unlocked = await this.session.deleteVault(this.unlocked, vault.vaultId, password, this.deviceName())
          log.info(`deleted the vault ${vault.vaultId} on the server, restorable until ${new Date(Date.now() + VAULT_DELETE_GRACE_MS).toISOString()}`)
          await this.handleVaultDeleted(vault.vaultId, true)
        } finally {
          this.deletingHere = null
        }
      }
    }).open()
  }

  /** What this device keeps of a vault for the sync - never its files - once that vault is of no use any more. */
  private async clearLocalVault(vaultId: string): Promise<void> {
    // Another Obsidian vault on this computer holds it: they are its databases, not this one's (0.9.29).
    if (!this.claims.mine(vaultId)) return
    // Never the vault this device syncs right now, whatever led here (audit 8, L1).
    if (this.vault?.vaultId === vaultId) {
      log.warn(`not clearing the local stores of ${vaultId}: this device syncs it`)
      return
    }
    try {
      const cleared = await deleteLocalStores(vaultId)
      if (cleared > 0) log.info(`cleared ${cleared} local store(s) of the deleted vault ${vaultId}`)
      // Its databases gone, there is nothing left here to hold for it.
      this.claims.release(vaultId)
    } catch (error) {
      log.warn('clearing the local stores of a deleted vault failed', error)
    }
  }

  // --- one Obsidian vault per vault of the server and computer (0.9.29) ------------------------------

  /** Another Obsidian vault on this computer holds the vault of the server this one names: nothing syncs here until it is taken over. */
  private claimedElsewhere: { vaultId: string; holder: ClaimHolder } | null = null

  private claimsMade: VaultClaims | null = null

  private get claims(): VaultClaims {
    if (!this.claimsMade) {
      let storage: ClaimStorage
      try {
        storage = window.localStorage
      } catch {
        storage = memoryClaimStorage()
      }
      this.claimsMade = new VaultClaims(storage ?? memoryClaimStorage(), {
        id: (this.app as unknown as { appId?: string }).appId ?? this.app.vault.getName(),
        name: this.app.vault.getName()
      })
    }
    return this.claimsMade
  }

  /** Asked before this Obsidian vault takes over a vault of the server another one here syncs. */
  private async askToTakeOver(): Promise<void> {
    const claimed = this.claimedElsewhere
    if (!claimed) return
    const take = await new ConfirmModal(
      this.app,
      'Another vault on this computer syncs this one',
      `The Obsidian vault "${claimed.holder.name}" on this computer syncs "${this.vaultName()}" on the server. Two Obsidian vaults on one computer would share the copies Mycel keeps of it - what waits to be sent, where each note stands -, and disconnecting or deleting it in one would clear the other's. Sync it here instead? "${claimed.holder.name}" stops syncing it, and starts again only when taken back there.`,
      'Sync it here instead'
    ).ask()
    if (!take || this.claimedElsewhere !== claimed) return
    this.claims.take(claimed.vaultId)
    this.claimedElsewhere = null
    log.info(`this Obsidian vault took over syncing ${claimed.vaultId} from "${claimed.holder.name}"`)
    await this.startSync()
  }

  /** Taken over by another Obsidian vault on this computer, while this one synced it. */
  private async claimTaken(vaultId: string): Promise<void> {
    const holder = this.claims.holder(vaultId)
    if (!holder || this.claims.mine(vaultId)) return
    await this.stopSync()
    this.claimedElsewhere = { vaultId, holder }
    log.warn(`the Obsidian vault "${holder.name}" on this computer took over syncing ${vaultId}: stopped here`)
    new Notice(`Mycel: the Obsidian vault "${holder.name}" on this computer syncs "${this.vaultName()}" now, so this one stopped. Click the status bar to take it back.`, 0)
    this.renderStatus()
  }

  /** Opens this plugin's settings; Obsidian has no public way to, so a notice says where they are when it fails. */
  private openOwnSettings(): void {
    const setting = (this.app as unknown as { setting?: { open?: () => void; openTabById?: (id: string) => void } }).setting
    try {
      setting?.open?.()
      setting?.openTabById?.(this.manifest.id)
    } catch {
      // Below.
    }
    new Notice('Mycel: choose the vault under Settings → Mycel → Account, "Vault on the server".', 10_000)
  }

  openTotpSetup(intro: string | null = null): void {
    new TotpSetupModal(
      this.app,
      {
        checkPassword: async (password) => {
          if (!this.unlocked) throw new Error('Sign in first.')
          return this.session.checkPassword(this.unlocked, password)
        },
        hasRecoveryCode: () => this.recoveryState()?.state === 'made',
        makeRecoveryCode: async (password) => {
          if (!this.unlocked) throw new Error('Sign in first.')
          const made = await this.session.makeRecoveryCode(this.unlocked, password)
          this.unlocked = made.unlocked
          this.settingTab?.refresh()
          return made.code
        },
        label: () => this.settings.username,
        enable: async (password, secret, code) => {
          if (!this.unlocked) throw new Error('Sign in first.')
          this.unlocked = await this.session.enableTotp(this.unlocked, password, secret, code)
          this.settingTab?.refresh()
        }
      },
      intro
    ).open()
  }

  openTotpOff(): void {
    new PasswordPromptModal(
      this.app,
      'Turn off two-factor sign-in',
      'Signing in will ask for your name and password only. Devices signed in now stay signed in. Your password confirms it is you - no code needed, so a lost phone is no obstacle.',
      'Turn off',
      async (password) => {
        if (!this.unlocked) throw new Error('Sign in first.')
        this.unlocked = await this.session.disableTotp(this.unlocked, password)
        this.settingTab?.refresh()
        new Notice('Mycel: two-factor sign-in is off.')
      },
      true
    ).open()
  }

  /** What the settings show about the recovery code; null while not signed in. */
  recoveryState(): { state: 'made'; createdAt: number } | { state: 'none' } | null {
    const bundle = this.unlocked?.bundle
    if (!bundle) return null
    return bundle.recovery ? { state: 'made', createdAt: bundle.recovery.createdAt } : { state: 'none' }
  }

  openMakeRecoveryCode(): void {
    const replacing = this.recoveryState()?.state === 'made'
    new PasswordPromptModal(
      this.app,
      replacing ? 'Make a new recovery code' : 'Make a recovery code',
      replacing
        ? 'The code you have now stops working at once. Your password confirms it is you.'
        : 'With a recovery code, a forgotten password is not the end of your account. Your password confirms it is you.',
      'Make the code',
      async (password) => {
        if (!this.unlocked) throw new Error('Sign in first.')
        const made = await this.session.makeRecoveryCode(this.unlocked, password)
        this.unlocked = made.unlocked
        this.settingTab?.refresh()
        new RecoveryCodeModal(this.app, made.code, replacing ? 'The code before this one no longer works.' : 'Your account now has a recovery code.').open()
      }
    ).open()
  }

  openCheckRecoveryCode(): void {
    new RecoveryCheckModal(this.app, async (code) => {
      if (!this.unlocked) throw new Error('Sign in first.')
      const found = await this.session.checkRecoveryCode(this.unlocked, code)
      log.info(`a recovery code was checked: ${found}`)
      return found
    }).open()
  }

  openDeleteRecoveryCode(): void {
    new PasswordPromptModal(
      this.app,
      'Delete the recovery code',
      'Without a recovery code, a forgotten password means losing access to this account. Your notes stay on your devices, but they no longer sync.',
      'Delete',
      async (password) => {
        if (!this.unlocked) throw new Error('Sign in first.')
        this.unlocked = await this.session.deleteRecoveryCode(this.unlocked, password)
        this.settingTab?.refresh()
        new Notice('Mycel: the recovery code is deleted.')
      },
      true
    ).open()
  }

  async signOut(): Promise<void> {
    // The past goes out of the files first: signed out, the next sign-in's sync would take it for edits.
    if (this.timeMachine.current && !(await this.timeMachine.backToNow())) return
    await this.stopSync()
    await this.session.signOut()
    this.unlocked = null
    this.renderStatus()
    new Notice('Mycel: signed out. Your notes stay in this vault.')
  }

  /**
   * *Disconnect this vault* (0.9.30): signed out, and everything this device kept for syncing gone -
   * the databases of each vault of the server this Obsidian vault holds here, what it agreed on and
   * how it met the vault, the keys in Obsidian's storage, its claims, its log, notices and settings
   * (the server's address kept), and the safety copies unless kept. Never a file of the vault, and
   * nothing on the server, which knows no devices. Signed in again, the device meets the vault as a
   * new one (invariant 34). What was not sent stays in the files only; the window says so first.
   */
  async disconnectVault(): Promise<void> {
    if (this.settings.disconnecting) {
      await this.finishDisconnect()
      return
    }
    // The past goes out of the files first: forgotten with it there, a sign-in would send it as edits.
    if (this.timeMachine.current && !(await this.timeMachine.backToNow())) return
    if (this.timeMachine.blocksSync) throw new Error('The Time Machine has not put every file back yet. Disconnect once they are back.')
    const vaultIds = new Set(this.claims.held())
    const current = this.vault?.vaultId
    if (current && this.claims.mine(current)) vaultIds.add(current)
    const sync = this.sync
    const unsent = sync
      ? await sync.notYetSent(10_000)
      : this.settings.token || vaultIds.size > 0
        ? 'This device is not connected, so it cannot tell whether everything written here reached the server.'
        : null
    const choice = await new DisconnectModal(this.app, {
      vault: this.vaultName(),
      signedIn: Boolean(this.settings.username),
      unsent,
      copies: await safetyCopiesSize(this.app.vault.adapter, this.pluginDir())
    }).ask()
    if (!choice || this.settings.disconnecting) return
    this.settings.disconnecting = { keepCopies: choice.keepCopies, vaultIds: Array.from(vaultIds) }
    await this.saveData(this.settings)
    log.info(`disconnecting this vault: ${vaultIds.size} vault(s) of the server held here, the safety copies ${choice.keepCopies ? 'kept' : 'removed'}`)
    await this.finishDisconnect()
  }

  private disconnectRunning = false

  /**
   * Carries a chosen disconnect out - or on, after a failure or a restart: every step can run
   * again, and its record goes last, with the rest of the settings. Nothing syncs meanwhile.
   */
  private async finishDisconnect(): Promise<void> {
    const marker = this.settings.disconnecting
    if (!marker || this.disconnectRunning) return
    this.disconnectRunning = true
    this.renderStatus()
    try {
      await this.stopSync()
      await this.session.signOut()
      this.unlocked = null
      this.forgetSecrets()
      const vaultIds = Array.from(new Set([...marker.vaultIds, ...this.claims.held()]))
      await forgetDevice(
        {
          adapter: this.app.vault.adapter,
          root: this.pluginDir(),
          carried: this.carried,
          clearLocal: async (vaultId) => {
            // Taken over by another Obsidian vault here meanwhile: its databases now, not this one's.
            if (!this.claims.mine(vaultId)) return
            const cleared = await deleteLocalStores(vaultId)
            log.info(`cleared ${cleared} local store(s) of ${vaultId}`)
          }
        },
        vaultIds,
        { keepCopies: marker.keepCopies }
      )
      for (const vaultId of vaultIds) this.claims.release(vaultId)
      this.frozenSettings?.destroy()
      this.frozenSettings = null
      this.movedSettings = null
      this.deletedModal?.close()
      this.claimedElsewhere = null
      notices.clear()
      await log.clear()
      this.settings = this.settingsAfterDisconnect()
      await this.saveData(this.settings)
      log.verbose = false
      log.info('disconnected this vault: signed out, and nothing of its sync is left on this device')
      new Notice('Mycel: this vault is disconnected and you are signed out. Its notes and files are all still here. To sync again, sign in - this device then meets the vault as a new one.', 15_000)
    } catch (error) {
      log.error('disconnecting this vault stopped half way; it is carried on at the next start', error)
      noticeWithAction(
        `Mycel: disconnecting this vault stopped half way (${error instanceof Error ? error.message : String(error)}). Nothing syncs until it is done; it carries on at the next start, or now.`,
        0,
        { label: 'Try again', kind: 'disconnect-finish', data: null }
      )
    } finally {
      this.disconnectRunning = false
      this.renderStatus()
      this.settingTab?.refresh()
    }
  }

  /** This device's settings as on a new install - the server's address kept, and whether the setup guide opened by itself. */
  private settingsAfterDisconnect(): MycelSettings {
    const fresh: MycelSettings = {
      ...DEFAULT_SETTINGS,
      backupLastGood: {},
      serverUrl: this.settings.serverUrl,
      setupShown: this.settings.setupShown,
      deviceId: toHex(randomBytes(8))
    }
    if (Platform.isMobile) fresh.attachmentDownloadLimitMb = MOBILE_DOWNLOAD_LIMIT_MB
    return fresh
  }

  /**
   * Everything this plugin keeps in Obsidian's storage for this vault (`mycel:…`): the account's,
   * and each room's sealed keys, ties and epoch floors (`KeyRing`). Obsidian names no format for
   * its keys, so each is found by how it ends and removed through Obsidian's own call - which reads
   * and removes this vault's alone.
   */
  private forgetSecrets(): void {
    const names = new Set<string>()
    try {
      const storage = window.localStorage
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index)
        const at = key?.indexOf('mycel:') ?? -1
        if (key && at >= 0) names.add(key.slice(at))
      }
    } catch (error) {
      log.warn('reading what this vault keeps in local storage failed', error)
      return
    }
    let removed = 0
    for (const name of names) {
      if (this.app.loadLocalStorage(name) === null) continue
      this.app.saveLocalStorage(name, null)
      removed += 1
    }
    log.info(`removed ${removed} entr${removed === 1 ? 'y' : 'ies'} of this vault from local storage`)
  }

  /**
   * The server closed the socket as signed out. Either this device changed the
   * password a moment ago and carries on with its new token, or another device
   * did - then this one stops. Files and unsent edits stay; they go out once
   * it is signed in to the account again.
   */
  private async checkSignedIn(socket: VaultSocket): Promise<void> {
    const still = await this.session.stillSignedIn()
    if (this.socket !== socket) return
    if (still !== false) {
      socket.reconnect(still === true)
      return
    }
    log.info('signed out by the server: the password was changed or the account recovered elsewhere')
    await this.stopSync()
    this.unlocked = null
    this.renderStatus()
    this.settingTab?.refresh()
    new Notice(
      'Mycel: this device was signed out - on another device the password was changed, the account recovered or two-factor sign-in turned on. Sign in again in the plugin settings.',
      0
    )
  }

  openPasswordChange(): void {
    new PasswordModal(this.app, async (current, next) => {
      if (!this.unlocked) throw new Error('Sign in first.')
      this.unlocked = await this.session.changePassword(this.unlocked, current, next)
      void this.reconnectBackups(next)
    }).open()
  }

  /** *Replace all keys* (`docs/PHASE8.md`, S2): after a suspected theft of the password or a device. */
  openReplaceKeys(): void {
    new PasswordModal(this.app, (current, next) => this.replaceAllKeys(current, next), {
      title: 'Replace all keys',
      intro: [
        'For when someone may have your password or one of your devices. A new password signs every other device out, but whoever had the keys before could still read what they get of your notes. This replaces every key: the account, your identity, every vault, every file - and writes all of it on the server anew, so the keys before open nothing there any more.',
        'It takes a while for a large vault - every file is uploaded anew. Afterwards: your contacts confirm you again with a new friend code (until then, what you share with each other waits); your backup servers need a new invitation; you get a new recovery code.'
      ],
      note: 'Every other device of yours is signed out. Your notes stay as they are on every device.',
      button: 'Replace all keys',
      done: 'Every key of your account is replaced.',
      failed: 'Replacing the keys failed'
    }).open()
  }

  /**
   * Every key replaced on the server, then the vaults written anew under them
   * (`startSync` carries that out, before anything syncs). The backup servers
   * are taken off first: their pairing lies in settings whoever had the keys
   * could read. Their tasks stay, for when they are invited again.
   */
  private async replaceAllKeys(current: string, next: string): Promise<void> {
    const signedIn = this.unlocked
    if (!signedIn) throw new Error('Sign in first.')
    // The past in the files would be written anew as the present.
    if (this.timeMachine.current) throw new Error('Close the Time Machine first.')
    // Before the backup servers are taken off: a typo must change nothing.
    if (!(await this.session.checkPassword(signedIn, current))) throw new Error('The current password is wrong.')
    for (const server of this.backupServers.servers()) await this.backupServers.disconnect(server.routeId, true)
    await this.stopSync()
    try {
      const { unlocked, recoveryCode } = await this.session.replaceKeys(signedIn, current, next)
      this.unlocked = unlocked
      new RecoveryCodeModal(
        this.app,
        recoveryCode,
        'Every key of your account is new, and so is this recovery code - the one before no longer works. Next, every vault is written anew under the new keys.'
      ).open()
    } finally {
      await this.startSync()
    }
  }

  /**
   * Writes the vaults anew under replaced keys - a replacement begun here a
   * moment ago, or one another device began and did not finish. Nothing
   * syncs before: the keys before must not write anything. Null while it is
   * not done; it goes on with the next start.
   */
  private async carryOnReplacement(unlocked: Unlocked): Promise<Unlocked | null> {
    const notice = new Notice('Mycel: writing your vaults anew under the new keys…', 0)
    try {
      const vaults = await this.session.allVaults(unlocked)
      await new KeyReplacement(this.api, unlocked, vaults, {
        device: this.deviceName(),
        // Only a vault whose databases this Obsidian vault holds: nothing is made for one it does not.
        local: (vaultId) => (this.claims.held().includes(vaultId) ? openIndexedDb : null),
        progress: ({ vault, what, done, of }) => notice.setMessage(`Mycel: writing "${vault}" anew under the new keys - ${what} ${done} of ${of}`)
      }).run()
      const finished = await this.session.finishReplacement(unlocked)
      notice.hide()
      new Notice(
        'Mycel: every vault is written anew under your new keys. Give each contact a new friend code - until they redeemed it, what you share waits - and invite your backup servers again.',
        0
      )
      return finished
    } catch (error) {
      notice.hide()
      log.error('writing the vaults anew under the new keys failed', error)
      const why = error instanceof KeyReplacementError ? error.message : `It goes on with the next start. (${error instanceof Error ? error.message : String(error)})`
      new Notice(`Mycel: your vaults are not written anew under the new keys yet; nothing syncs until they are. ${why}`, 0)
      return null
    }
  }

  /** A contact confirmed anew after they replaced their keys: what is shared with them is sealed to the new ones. */
  private async renewShares(account: string): Promise<void> {
    const sync = this.sync
    try {
      if (sync && (await sync.renewShares(account))) {
        new Notice(`Mycel: what you share with ${sync.contacts?.name(account) ?? account.slice(0, 8)} is sealed to their new keys.`)
      }
    } catch (error) {
      log.warn(`sealing the shares with ${account.slice(0, 8)} anew failed; tried again at the next start`, error)
    }
  }

  // --- backup servers --------------------------------------------------------

  /** The vault's backup servers, while the vault syncs. */
  backupsOf(): Backups | null {
    return this.accountSettings && this.vault ? this.backupServers : null
  }

  /** `again`: one paired before whose key ended; it gets a new one with the password. */
  openBackupConnect(again: { routeId: string; label: string } | null = null): void {
    if (!this.backupsOf()) {
      new Notice('Mycel: backups are set up while this vault syncs.')
      return
    }
    new BackupConnectModal(
      this.app,
      this.backupServers,
      (connected) => {
        this.settingTab?.refresh()
        // A backup server backs up nothing before it has a task: that comes next, unless it carried one over.
        if (connected && !this.accountSettings?.backupTask(connected.routeId)) void this.openBackupTask(connected.routeId)
        else if (connected) new Notice(`Mycel: ${connected.label} is connected and backs up as before.`, 8_000)
      },
      again
    ).open()
  }

  /** `existing`: the task to change; none sets one up. */
  async openBackupTask(routeId: string, existing: BackupTaskSetting | null = null): Promise<void> {
    // Asked first when it was not yet, so the form can name the backup server's folders for this vault.
    if (!this.backupServers.view(routeId)?.status) await this.backupServers.ask(routeId)
    new BackupTaskModal(this.app, this.backupServers, routeId, () => this.settingTab?.refresh(), existing).open()
  }

  private async backUpNow(): Promise<void> {
    const servers = this.backupsOf()?.servers() ?? []
    if (servers.length === 0) {
      new Notice('Mycel: this vault has no backup server. Connect one in the settings.')
      return
    }
    for (const server of servers) {
      try {
        await this.backupServers.runNow(server.routeId)
        new Notice(`Mycel: ${server.label} is backing up the vault.`)
      } catch (error) {
        new Notice(`Mycel: ${server.label} - ${error instanceof Error ? error.message : String(error)}`, 10_000)
      }
    }
  }

  /**
   * A password change or a recovery ended every backup key. The password is
   * at hand right now, so every backup server gets a new one at once.
   */
  private async reconnectBackups(password: string): Promise<void> {
    const servers = this.backupServers.servers()
    if (servers.length === 0) return
    // The server ended the sessions opened with the old token; new ones carry the new.
    this.backupServers.closeSessions()
    const done = await this.backupServers.reconnectAll(password)
    if (done === servers.length) new Notice(`Mycel: your backup server(s) got new keys and back up as before.`)
    else new Notice(`Mycel: ${servers.length - done} backup server(s) could not be reached and need connecting again - see the settings.`, 0)
  }

  /**
   * Asks about a decrypted copy the guard holds, over everything: one window
   * at a time, and not for a hold the person already said "not now" to
   * unless `again`. True when one is open now.
   */
  openCopyWaits(routeId: string, again = false): boolean {
    if (this.copyWaits) return true
    const held = this.backupServers.heldCopy(routeId)
    if (!held || (!again && this.backupServers.holdDismissed(held.key))) return false
    const label = this.backupServers.servers().find((server) => server.routeId === routeId)?.label ?? 'The backup server'
    this.copyWaits = new CopyWaitsModal(this.app, this.backupServers, routeId, label, held.run, held.key, () => this.openTrash(), () => {
      this.copyWaits = null
      this.settingTab?.refresh()
    })
    this.copyWaits.open()
    return true
  }

  /** A notice when backups are not well: failed, waiting, or overdue. Asked now and then while the vault syncs. */
  private scheduleBackupCheck(): void {
    if (this.backupCheck !== null) return
    const check = async (): Promise<void> => {
      const backups = this.backupsOf()
      if (!backups || backups.servers().length === 0) return
      const problems = await backups.problems()
      if (problems.length === 0) return
      const held = backups.servers().filter((server) => backups.heldCopy(server.routeId))
      const notice = new Notice(`Mycel - backups:\n${problems.join('\n')}${held.length > 0 ? '\nClick here to decide what the decrypted copy does.' : ''}`, 0)
      if (held.length > 0) {
        notice.messageEl.addEventListener('click', () => {
          for (const server of held) if (this.openCopyWaits(server.routeId, true)) break
        })
      }
    }
    window.setTimeout(() => void check(), BACKUP_CHECK_DELAY_MS)
    this.backupCheck = window.setInterval(() => void check(), BACKUP_CHECK_EVERY_MS)
    this.registerInterval(this.backupCheck)
  }

  // --- lifecycle -----------------------------------------------------------

  private async startSync(): Promise<void> {
    // Obsidian still calls back an unloaded plugin, `onLayoutReady` included.
    if (this.unloaded || !this.settings.syncEnabled || this.store || this.opening) return
    // A disconnect not finished: a sign-in in between would meet databases half cleared.
    if (this.settings.disconnecting) {
      this.renderStatus()
      return
    }
    // The past is in the files: the sync would send it everywhere (`docs/TIMEMACHINE.md`).
    if (this.timeMachine.blocksSync) {
      log.info('the sync stays stopped while the Time Machine shows the past')
      return
    }
    // The databases did not open: tried again from the window or the status bar, or by restarting Obsidian.
    if (this.storageTrouble !== null) {
      this.renderStatus()
      return
    }
    const run = this.syncRun
    this.opening = true
    try {
      await this.openSync(run)
    } finally {
      // A stop in between let a newer start begin; the flag is its flag then.
      if (run === this.syncRun) this.opening = false
    }
  }

  /** Checked after every wait: whatever it built is torn down by the stop that bumped `syncRun`. */
  private async openSync(run: number): Promise<void> {
    const stopped = (): boolean => run !== this.syncRun
    // The session of a vault deleted on the server, kept as it was while this device looks signed out: unlocked now,
    // it would ask with a token the settings no longer hold, and the refusal would forget its keys.
    if (this.settings.deletedVault?.dormant && !this.settings.token) {
      this.renderStatus()
      return
    }
    let unlocked = await this.session.unlock()
    if (stopped()) return
    if (!unlocked) {
      if (this.settings.username) {
        new Notice('Mycel: sign in again in the plugin settings.', 10_000)
        await this.storeToken(null, null)
      }
      this.renderStatus()
      return
    }
    this.unlocked = unlocked
    const kept = this.settings.deletedVault
    if (kept && !kept.dormant && kept.accountId === unlocked.bundle.accountId && kept.serverUrl === this.settings.serverUrl && kept.token !== this.settings.token) {
      // Signed in as its account again: this session takes the deleted vault back too - also once the kept one was refused.
      kept.token = this.settings.token
      await this.saveData(this.settings)
    }
    if (unlocked.previous) {
      const carriedOn = await this.carryOnReplacement(unlocked)
      if (stopped() || !carriedOn) {
        this.renderStatus()
        return
      }
      unlocked = carriedOn
      this.unlocked = unlocked
    }

    let vault: OpenVault
    try {
      vault = await this.session.openVault(unlocked, this.vaultName())
    } catch (error) {
      if (stopped()) return
      if (error instanceof VaultDeletedError) {
        await this.vaultWasDeleted(error.info, false)
        return
      }
      log.error('opening the vault failed', error)
      new Notice(`Mycel could not open the vault "${this.vaultName()}". Is the server reachable?`, 10_000)
      return
    }
    if (stopped()) return
    // The card's vault opened: taken back elsewhere, and signed in to here. Left standing, a check offline after its old
    // time took the vault for gone and cleared the databases it syncs from (audit 8, L1).
    if (this.settings.deletedVault?.vaultId === vault.vaultId) {
      this.settings.deletedVault = null
      await this.saveData(this.settings)
      log.info(`the deleted vault ${vault.vaultId} opened again: its card goes`)
      this.settingTab?.refresh()
      if (stopped()) return
    }
    // One Obsidian vault per vault of the server on this computer: their databases would be the same (0.9.29).
    const holder = this.claims.claim(vault.vaultId)
    if (holder) {
      this.claimedElsewhere = { vaultId: vault.vaultId, holder }
      log.warn(`the Obsidian vault "${holder.name}" on this computer syncs ${vault.vaultId}: nothing syncs here until it is taken over`)
      this.renderStatus()
      void this.askToTakeOver()
      return
    }
    this.claimedElsewhere = null
    // The account's settings are the session's from here on; backups and rollbacks read them again.
    this.frozenSettings?.destroy()
    this.frozenSettings = null
    // Whether IndexedDB opens anything at all: one that never answered left the start waiting for good, unsaid (1.0.9).
    const problem = await probeStorage(window.indexedDB, STORAGE_PROBE_MS)
    if (stopped()) return
    if (problem !== null) {
      this.storageUnavailable(problem)
      return
    }
    storageWatch.reset()
    const sync = new SyncSession(this.syncHost(), unlocked, vault)
    this.sync = sync
    try {
      if (!(await sync.open(stopped))) return
    } catch (error) {
      if (stopped()) return
      log.error('opening the sync failed', error)
      // Its databases lost: `storageLost` answers that.
      if (storageWatch.lost === null) {
        new Notice(`Mycel could not start: ${errorText(error)}. It tries again when Obsidian restarts or "Sync this vault" is turned off and on.`, 0)
        await this.stopSync()
      }
      return
    }
    const { store, accountSettings, backups } = sync
    if (!store || !accountSettings || !backups) return
    this.unwatchReviews?.()
    this.unwatchReviews = sync.reviews?.onChange(() => this.renderReviewMarks()) ?? null
    this.renderReviewMarks()
    if (this.movedSettings && accountSettings.empty) accountSettings.set(this.movedSettings)
    this.movedSettings = null
    store.setOptions(this.storeOptions())
    void backups.prune(this.shared().backupRetentionDays)
    void pruneRollbackCopies(this.app.vault.adapter, this.pluginDir(), this.shared().backupRetentionDays)

    await this.runStart()
  }

  /**
   * What the sync gets from the plugin: Obsidian's storage, the settings, and
   * the person told and asked through windows and notices. Made for each start:
   * `app` is the gated one `onload` put in place (invariant 31).
   */
  private syncHost(): SyncHost {
    const settings = (): MycelSettings => this.settings
    return {
      app: this.app,
      api: this.api,
      secrets: this.secrets,
      serverUrl: this.settings.serverUrl,
      token: () => this.settings.token,
      adapter: this.app.vault.adapter,
      root: this.pluginDir(),
      openLocal: openIndexedDb,
      history: (vaultId) => indexedDbHistory(vaultId),
      storage: storageWatch,
      storageLost: (sync, reason) => void this.storageLost(sync, reason),
      editors: this.editors,
      carried: this.carried,
      get timing(): SyncTiming {
        return {
          syncTimeoutMs: settings().syncTimeoutMs,
          folderSettleMs: FOLDER_SETTLE_MS,
          folderDecideMs: FOLDER_DECIDE_MS,
          linkSettleMs: LINK_SETTLE_MS,
          linkAskMs: LINK_ASK_MS,
          sharedFilesClaimMs: SHARED_FILES_CLAIM_MS,
          indexApplyMs: INDEX_APPLY_MS,
          liveness: Platform.isMobile ? PHONE_LIVENESS : DESKTOP_LIVENESS
        }
      },
      heldLock: () => this.heldLockId,
      storeOptions: () => this.storeOptions(),
      attachmentOptions: () => this.attachmentOptions(),
      shareFolder: () => this.shared().sharedFolder,
      autoAccept: () => (this.unlocked?.bundle.vaults.length ?? 0) <= 1,
      retentionDays: () => this.shared().historyRetentionDays,
      device: () => ({ id: this.settings.deviceId, name: this.deviceName() }),
      notify: (kind, payload) => this.onNotify(kind, payload),
      signedOut: (socket) => void this.checkSignedIn(socket),
      vaultDeleted: () => void this.handleVaultDeleted(this.vault?.vaultId ?? null, false),
      locked: () => void this.checkVaultLock(),
      full: (room) => this.storageFull(room),
      askRecovery: (notes) => new RecoveryModal(this.app, notes).choose(),
      unknownMembers: (accounts, place) => this.showUnknownMembers(accounts, place),
      folderPrompts: {
        moveIn: (question) => {
          const modal = new MoveInModal(this.app, question)
          modal.open()
          return modal.answered
        },
        outside: (question) => {
          const modal = new OutsideModal(this.app, question)
          modal.open()
          return modal.answered
        }
      },
      folderNews: (news) => this.showFolderNews(news),
      joining: this.joinHost(),
      moves: this.movesHost(),
      askLinkedNote: (question) => this.askLinkedNote(question),
      contactConfirmed: (account) => void this.renewShares(account),
      contactReplaced: (account) => {
        new Notice(
          `Mycel: ${this.contactName(account)} replaced all their keys. What you share with each other waits until you exchange a new friend code with them.`,
          0
        )
        this.settingTab?.refresh()
        this.renderNoteStatus()
      },
      contactOtherKeys: (account) => {
        const name = this.contactName(account)
        new Notice(
          `Mycel: ${name} entered your friend code with keys you never heard ${name} replace, so it was not taken. To connect again, ask ${name} for a code and enter it at their entry in Contacts - you will be asked about the new keys there.`,
          0
        )
      },
      ownerVaultNews: (rooms) => void this.ownerVaultNews(rooms),
      ownerVaultsChanged: () => this.renderNoteStatus(),
      status: (sync, status) => {
        this.status = status
        this.renderStatus()
        if (status !== 'connected' || this.sync !== sync || !sync.store) return
        // Connected again after a while away, the databases may be gone with it.
        if (!storageWatch.check()) return
        // The first attempt gives up if the index does not arrive in time;
        // reconnecting is the moment to try again, otherwise a server that was
        // down at startup leaves the vault untracked until Obsidian restarts.
        if (!sync.started) void this.runStart()
        else {
          void sync.store.resume().then(() => this.editors.refresh())
          void this.resumeAttachments()
          // What changed on the account while this device was away was not told to it -
          // a lock lifted meanwhile too: held, nothing written here went out again (0.8.16).
          void this.refreshAccount()
          void this.checkVaultLock()
        }
      },
      linksChanged: (docId) => {
        for (const listener of this.linkListeners) listener(docId)
      },
      foldersChanged: () => this.renderFolderMarks(),
      transfer: () => this.renderStatus(),
      settingsChanged: (remote) => {
        // Changed on another device: an open settings tab shows it at once.
        if (remote) this.settingTab?.refresh()
        for (const listener of this.rollbackListeners) listener()
      },
      indexApplied: () => {
        // New notes may have arrived, and a share may have started or ended.
        this.editors.refresh()
        this.renderStatus()
      }
    }
  }

  /**
   * The window a device new to the vault on the server is asked in (`Joining`): one for each
   * join, opened by the first thing it has to show - after the setup guide, whose last steps
   * come first.
   */
  private joinHost(): JoinHost {
    const modal = (): JoinModal => {
      if (this.joinModal) return this.joinModal
      const made: JoinModal = new JoinModal(
        this.app,
        {
          vaultName: this.vaultName(),
          backupFolder: `${this.pluginDir()}/backups`,
          retentionDays: () => this.shared().backupRetentionDays,
          again: () => this.joinAgain(),
          compare: (question, candidate) => {
            const moves = this.sync?.moves
            return moves ? compareSource(moves, question, candidate) : null
          }
        },
        () => {
          if (this.joinModal === made) this.joinModal = null
          this.renderStatus()
        }
      )
      this.joinModal = made
      this.renderStatus()
      return made
    }
    return {
      // While the setup guide is open, its last step shows the comparison; the question waits for it to close.
      progress: (stage, done, total) => {
        if (this.wizard) this.wizard.joinUpdate({ state: stage === 'compare' ? 'comparing' : 'working', done, total })
        else modal().progress(stage, done, total)
      },
      ask: async (plan) => {
        this.wizard?.joinUpdate({ state: 'compared' })
        await this.wizard?.closed
        return modal().ask(plan)
      },
      skipped: (reason) => this.wizard?.joinUpdate({ state: 'skipped', reason }),
      finished: (result) => {
        modal().finished(result)
        this.renderStatus()
        // Kept in the notification center, where the copy's folder can be looked up later.
        if (!result.ok) {
          new Notice(
            result.resumes
              ? `Mycel: ${result.problem}. Your choice is kept and carried on the next time the sync starts.`
              : `Mycel: ${result.problem}. Nothing was changed.`,
            10_000
          )
        }
        else if (result.backup) new Notice(`Mycel: this vault is connected. The copy of it from before is in ${result.backup}.`, 10_000)
      }
    }
  }

  private movesHost(): MovesHost {
    return { found: (_questions, moves) => this.showMoves(moves) }
  }

  /** The window about moves nobody saw: opened, or brought up to date if it is open already. */
  private showMoves(moves: Moves): void {
    if (this.movesModal) {
      this.movesModal.refresh()
      return
    }
    const made: MovesModal = new MovesModal(this.app, moves, (open) => {
      if (this.movesModal !== made) return
      this.movesModal = null
      if (open === 0) return
      // Kept in the notification center, whose button opens the window again for as long as anything waits.
      noticeWithAction(
        `Mycel: ${open === 1 ? 'a note or file moved or deleted while Mycel was not running waits' : `${open} notes and files moved or deleted while Mycel was not running wait`} for you to decide. Until then nothing of ${open === 1 ? 'it' : 'them'} syncs.`,
        0,
        { label: 'Decide…', kind: 'moves', data: null, again: true }
      )
    })
    this.movesModal = made
    made.open()
  }

  /** "Compare this vault with the server…": the question a device new to the vault put off. */
  joinAgain(): void {
    const sync = this.sync
    if (!sync) {
      new Notice('Mycel: sign in first, and turn on "Sync this vault" under This device.')
      return
    }
    sync.joinAgain()
    void this.runStart()
  }

  private async runStart(): Promise<void> {
    const sync = this.sync
    const store = sync?.store
    if (!sync || !store || sync.started || sync.starting) return
    sync.starting = true
    const wasWaiting = sync.joinWaiting
    const run = this.syncRun
    try {
      const outcome = await sync.start()
      // Stopped meanwhile - signed out while the joining window asked, say -: that stop
      // reset these, for the next start, and says nothing of waiting.
      if (sync.store !== store || run !== this.syncRun) return
      sync.started = outcome === 'started'
      if (outcome === 'stopped') {
        // Its stop took down what it built.
      } else if (outcome === 'waiting') {
        if (!wasWaiting) {
          noticeWithAction(
            `Mycel: nothing syncs on this device until you choose how this vault joins "${this.vaultName()}" on the server.`,
            0,
            { label: 'Compare…', kind: 'join-vault', data: null, again: true }
          )
        }
      } else if (outcome === 'unreachable') {
        new Notice(
          `Mycel: no answer from ${this.settings.serverUrl}. Nothing is synced until it responds.`,
          8_000
        )
        // A slow index is not a dead server; start the moment it arrives.
        void store.whenIndexSynced().then(() => {
          if (sync.store === store) void this.runStart()
        })
      } else {
        this.folders?.start()
        this.renderFolderMarks()
        this.renderReviewMarks()
        // In the background: a first scan may have gigabytes to upload.
        void this.startAttachments()
        // Contacts first: a share may come from someone who became a contact while this device was away.
        await this.processContacts()
        // Contacts confirmed anew whose shares no device sealed to their new keys yet.
        for (const account of this.contacts?.awaitingRenewal() ?? []) await this.renewShares(account)
        void this.folders?.checkIncoming().then(
          (waiting) => {
            if (waiting > 0) new Notice(`${waiting} folder(s) were shared with you. Run "Notes shared with me".`, 10_000)
          },
          (error: unknown) => log.warn('checking for shared folders failed', error)
        )
        void this.sharing?.checkEnded().then(
          (forked) => {
            if (forked > 0) new Notice(`${forked} shared note(s) ended while this device was away. Your copies are kept as notes of your own.`, 10_000)
            this.editors.refresh()
          },
          (error: unknown) => log.warn('checking for ended shares failed', error)
        )
        void this.sharing?.checkIncoming().then(
          (waiting) => {
            if (waiting > 0) new Notice(`${waiting} note(s) were shared with you. Run "Notes shared with me".`, 10_000)
            this.editors.refresh()
          },
          (error: unknown) => log.warn('checking for shared notes failed', error)
        )
        window.setTimeout(() => void this.compact(), COMPACT_DELAY_MS)
        this.scheduleBackupCheck()
        // A lock taken while this device was away was not told to it.
        void this.checkVaultLock()
      }
    } catch (error) {
      log.error('starting sync failed', error)
      // "See the console" helped nobody on a tablet (1.0.9). A choice that stopped half way said so in its window; lost
      // databases are `storageLost`'s.
      if (!(error instanceof JoinStopped) && storageWatch.lost === null) {
        new Notice(
          `Mycel could not start: ${errorText(error)}. It tries again when Obsidian restarts or "Sync this vault" is turned off and on; the log under This device has the details.`,
          0
        )
      }
    } finally {
      if (sync.store === store) sync.starting = false
    }
    this.editors.refresh()
    this.renderStatus()
  }

  /** After the notes started - by then the session knows how large a file the server takes (`SyncSession.loadLimits`). */
  private async startAttachments(): Promise<void> {
    const attachments = this.attachments
    if (!attachments || attachments.isReady) return
    try {
      await attachments.start()
      this.sharedFiles?.start()
    } catch (error) {
      log.warn('starting to sync attachments failed; trying again on the next connection', error)
    }
    this.renderStatus()
  }

  private async resumeAttachments(): Promise<void> {
    if (this.attachments?.isReady) await this.attachments.resume()
    else await this.startAttachments()
  }

  private async compact(): Promise<void> {
    await this.sync?.compact()
  }

  /** Everything deleted - or only what was deleted in `folder`. */
  openTrash(folder: string | null = null): void {
    if (!this.trash || !this.store?.ready) {
      new Notice(this.settings.username ? 'Mycel is not connected yet.' : 'Sign in to Mycel first.')
      return
    }
    new TrashModal(this.app, this.trash, this.shared().historyRetentionDays, folder).open()
  }

  /**
   * The Time Machine for the vault, a folder or a note: the past in the files
   * themselves, the sync stopped here and the vault locked everywhere meanwhile.
   */
  async openTimeMachine(scope: TimeMachineScope): Promise<void> {
    if (!this.timeMachine.current && !this.prepareTimeMachine(false)) {
      new Notice(this.settings.username ? 'Mycel is not connected yet.' : 'Sign in to Mycel first.')
      return
    }
    await this.timeMachine.open(scope)
  }

  private openNoteTimeMachine(file?: TFile): void {
    const note = this.activeNote(file)
    if (note) void this.openTimeMachine({ kind: 'note', path: note.file.path })
  }

  private makeTimeMachine(): TimeMachineControl {
    return new TimeMachineControl({
      app: this.app,
      vault: this.app.vault,
      adapter: this.app.vault.adapter,
      root: this.pluginDir(),
      api: this.api,
      locks: this.editLocks,
      ownLocks: this.ownLocks,
      settings: () => ({ ticks: this.settings.timeMachineTicks, backups: this.settings.timeMachineBackups, marks: this.settings.timeMachineMarks }),
      saveSettings: async (patch) => {
        if (patch.ticks !== undefined) this.settings.timeMachineTicks = patch.ticks
        if (patch.backups !== undefined) this.settings.timeMachineBackups = patch.backups
        if (patch.marks !== undefined) this.settings.timeMachineMarks = patch.marks
        await this.saveSettings()
      },
      fileLimit: () => {
        const limit = this.settings.attachmentDownloadLimitMb
        return limit < 0 ? Number.POSITIVE_INFINITY : limit * MB
      },
      prepare: () => this.prepareTimeMachine(true),
      backups: () => {
        const backups = this.backupsOf() ?? (this.frozenSettings ? this.backupServers : null)
        return backups && backups.servers().length > 0 ? backups : null
      },
      device: () => this.deviceName(),
      stopSync: () => this.stopSync(),
      emptyOnPurpose: async () => {
        const meant = new Set<string>()
        for (const { path, extension, stat } of this.app.vault.getFiles()) {
          if (stat.size > 0) continue
          const agreed = extension === 'md' ? await this.store?.agreedEmpty(path) : this.attachments?.agreedEmpty(path)
          if (agreed) meant.add(path)
        }
        return meant
      },
      startSync: () => this.startSync(),
      whenSyncing: async (timeoutMs) => {
        const until = Date.now() + timeoutMs
        while (!(this.started && this.store?.ready)) {
          if (Date.now() > until || this.unloaded) return false
          await delay(200)
        }
        return true
      },
      writeUnderLock: (id) => {
        this.heldLockId = id
        this.socket?.holdLock(id)
      },
      whenSent: async (docIds, timeoutMs) => {
        const store = this.store
        if (!store) return false
        if (docIds === 'all') return store.whenAllSent(timeoutMs)
        const until = Date.now() + timeoutMs
        for (const docId of docIds) if (!(await store.whenSent(docId, Math.max(0, until - Date.now())))) return false
        return store.whenIndexSent(Math.max(0, until - Date.now()))
      },
      rollbacks: () => this.rollbackRecords(),
      events: () => (this.accountSettings ?? this.frozenSettings)?.events() ?? [],
      reviewsWaiting: () => this.reviews?.pending() ?? [],
      openOverview: () => this.openTimeMachineOverview(),
      closeOverview: () => {
        for (const leaf of this.app.workspace.getLeavesOfType(TIME_MACHINE_VIEW)) leaf.detach()
      },
      applyAt: (folder, at, lock) => this.applyAt(folder, at, lock),
      restoreNote: (docId, path, text, at, backedUp, base) => this.restoreNoteFromPast(docId, path, text, at, backedUp, base),
      restoreFile: (item, content, at) => this.restoreFileFromPast(item, content, at)
    })
  }

  /**
   * What the Time Machine needs of the running sync - now, and the keys to read
   * the past - taken before the sync stops for it. `freeze`: the account
   * settings are kept too, for the backups and the rollbacks meanwhile.
   */
  private prepareTimeMachine(freeze: boolean): Prepared | null {
    const { store, keys, accountSettings, index } = this
    if (!store?.ready || !keys || !accountSettings || !index) return null
    if (freeze) {
      this.frozenSettings?.destroy()
      const frozen = new AccountSettings()
      Y.applyUpdate(frozen.doc, Y.encodeStateAsUpdate(accountSettings.doc))
      this.frozenSettings = frozen
    }
    const notes = store.allEntries()
    const owners = new Map(notes.map(({ docId, entry }) => [docId, entry.owner]))
    const attachments = this.attachments
    const files = attachments?.isReady ? attachments.allEntries() : []
    // Asked now: the sync stops, and with it goes what it knows of names this device could not give.
    const places = new Map<string, string | undefined>([
      ...notes.map(({ docId }): [string, string | undefined] => [docId, store.pathOf(docId)]),
      ...files.map(({ fileId }): [string, string | undefined] => [fileId, attachments?.pathOf(fileId)])
    ])
    const readOnly = new Set(notes.filter(({ docId }) => store.isReadOnly(docId)).map(({ docId }) => docId))
    const shared = index
      .liveFolders()
      .filter(({ folder }) => folder.owner)
      .map(({ folder }) => ({ path: folder.path, owner: this.sharing?.nameOf(folder.owner as string) ?? (folder.owner as string) }))
    const blobs = new Blobs(this.api, keys)
    return {
      vaultId: keys.vaultId,
      seal: new LockSeal(keys.settingsCrypto(), keys.vaultId),
      now: {
        notes,
        files,
        placeOf: (id) => places.get(id),
        isExcluded: (path) => store.isExcluded(path),
        folderOwner: (path) => shared.filter((folder) => path.startsWith(`${folder.path}/`)).sort((a, b) => b.path.length - a.path.length)[0]?.owner ?? null,
        readOnly: (docId) => readOnly.has(docId)
      },
      source: {
        api: this.api,
        vaultId: keys.vaultId,
        indexCrypto: keys.indexCrypto(),
        // Which epochs a shared folder's key opens is asked once: the history reads every one.
        noteCrypto: (docId) => keys.noteCrypto(docId, { owned: !owners.get(docId), folder: true, owner: owners.get(docId) ?? null }),
        download: (hash) => blobs.download(hash),
        backups: this.backupsOf() ?? this.backupServers
      }
    }
  }

  private async openTimeMachineOverview(): Promise<void> {
    const { workspace } = this.app
    const leaf = workspace.getLeavesOfType(TIME_MACHINE_VIEW)[0] ?? workspace.getRightLeaf(false)
    if (!leaf) return
    await leaf.setViewState({ type: TIME_MACHINE_VIEW, active: false })
    await workspace.revealLeaf(leaf)
  }

  /**
   * The rollback to a moment, once the Time Machine put the files back and the
   * sync runs again - under the Time Machine's lock, which the rollback's window
   * lets go of when it is done or closed.
   */
  private applyAt(folder: string, at: number, held: HandedLock): void {
    const { store, keys, accountSettings } = this
    if (!store || !keys || !accountSettings) {
      new Notice('Mycel is not connected yet.')
      void held.release()
      return
    }
    const rollback = this.makeRollback(store, keys, accountSettings, true)
    new ApplyModal(
      this.app,
      rollback,
      this.backupsOf(),
      folder,
      at,
      (outcome, done) =>
        void done.copyIsBackedUp(outcome).then((backedUp) => {
          if (!backedUp) {
            new LocalOnlyModal(
              this.app,
              'The copy of everything the rollback changed',
              outcome.copy,
              this.shared().backupRetentionDays,
              this.backupsOf() ? 'the backup server did not hold the same' : null
            ).open()
          }
        }),
      held
    ).open()
  }

  private localOnly(what: string, why: string | null): void {
    new LocalOnlyModal(this.app, what, `${this.pluginDir()}/backups`, this.shared().backupRetentionDays, why).open()
  }

  /**
   * One note back to its text at a moment - the backup servers backed up first
   * (`backedUp`); what it says now goes into the plugin folder. Listed with the
   * rollbacks, so the notification center undoes it (0.8.16); what was written
   * in it after `base` is kept.
   */
  private async restoreNoteFromPast(
    docId: string,
    path: string,
    text: string,
    at: number,
    backedUp: boolean,
    base: string | null
  ): Promise<{ text: string; undo: string | null }> {
    const store = this.store
    if (!store) throw new Error('the sync is not running')
    const moment = new Date(at).toLocaleString()
    if (!docId) return { text: `${await store.createNote(path, text)} is back, from the backup of ${moment}.`, undo: null }
    const settings = this.accountSettings
    const record: RollbackRecord = { id: toHex(randomBytes(8)), startedAt: Date.now(), to: at, folder: store.entry(docId)?.path ?? path, kind: 'note', docId, state: 'running', notes: 1, files: 0 }
    settings?.setRollback(record)
    let message: string
    try {
      if (store.entry(docId)?.deletedAt) {
        const back = await store.reviveNote(docId, path)
        await store.restoreFromPast(docId, text, null)
        message = `${back ?? path} is back from the trash, as it was at ${moment}.`
      } else {
        // What it says now goes into a backup in the plugin folder first.
        const outcome = await store.restoreFromPast(docId, text, base)
        message =
          outcome === 'merged'
            ? `${store.entry(docId)?.path ?? path} is back to ${moment} - and what was written in it after the Time Machine locked it is kept, merged in.`
            : `${store.entry(docId)?.path ?? path} is back to ${moment}.`
      }
    } catch (error) {
      settings?.setRollback({ ...record, state: 'failed', finishedAt: Date.now(), error: error instanceof Error ? error.message : String(error) })
      throw error
    }
    settings?.setRollback({ ...record, folder: store.entry(docId)?.path ?? record.folder, state: 'done', finishedAt: Date.now() })
    if (!backedUp) this.localOnly('What the note said before', this.backupsOf() ? 'the backup server did not back up first' : null)
    return { text: message, undo: record.id }
  }

  /** One file back to its content at a moment. */
  private async restoreFileFromPast(item: PastItem, content: { data: Uint8Array; hash: string; size: number }, at: number): Promise<string> {
    const attachments = this.attachments
    if (!attachments?.isReady) throw new Error('attachments are not synced yet')
    const moment = new Date(at).toLocaleString()
    const path = item.pathThen as string
    if (!item.id) return `${await attachments.createFile(path, bytes(content.data), content.hash)} is back, from the backup of ${moment}.`
    await attachments.uploadContent(bytes(content.data), content.hash)
    if (item.pathNow === null) {
      const back = await attachments.reviveFile(item.id, path, content.hash, content.size)
      return `${back ?? path} is back from the trash, as it was at ${moment}.`
    }
    // What it holds now stays a version of its own.
    await attachments.setFileContent(item.id, content.hash, content.size)
    return `${item.pathNow} is back to ${moment}. The version it replaced is kept.`
  }

  /** `locked`: the vault is locked already, by the Time Machine that hands its lock on. */
  private makeRollback(store: DocStore, keys: KeyRing, settings: AccountSettings, locked = false): Rollback {
    return new Rollback({
      api: this.api,
      vaultId: keys.vaultId,
      indexCrypto: keys.indexCrypto(),
      docCrypto: (docId) => keys.noteCrypto(docId, { owned: true, folder: true, owner: null }),
      store,
      attachments: this.attachments?.isReady ? this.attachments : null,
      settings,
      backups: this.backupsOf(),
      adapter: this.app.vault.adapter,
      root: this.pluginDir(),
      isExcluded: (path) => store.isExcluded(path),
      lock: locked ? async () => ({ release: async () => undefined }) : (folder) => this.lockForRollback(keys, folder),
      trashing: (ids) => {
        // The shared folder's notice comes once its events settled, seconds later.
        const until = Date.now() + TRASHED_BY_ROLLBACK_MS
        for (const id of ids) this.trashedByRollback.set(id, until)
      },
      movingFolders: (moves) => this.folders?.rolledBack(moves)
    })
  }

  /** The vault locked on the account's other devices while a rollback runs - `folder` read-only there; this connection writes under it. */
  private async lockForRollback(keys: KeyRing, folder: string): Promise<{ release(): Promise<void> }> {
    const seal = new LockSeal(keys.settingsCrypto(), keys.vaultId)
    const scope: LockScope = folder ? { kind: 'folder', path: folder } : { kind: 'vault' }
    const what = folder ? `the folder ${folder.slice(folder.lastIndexOf('/') + 1)}` : 'the vault'
    const sealed = await seal.seal({ what, device: this.deviceName(), nonce: lockNonce(), scope })
    const lock = await this.ownLocks.take(this.api, keys.vaultId, 'rollback', sealed, () =>
      new Notice('The lock of the vault was lifted on another device while the rollback runs: what they write merges in as usual.', 12_000)
    )
    this.heldLockId = lock.id
    this.socket?.holdLock(lock.id)
    return {
      release: async () => {
        // What the rollback changed reaches the server before the others write again.
        await this.store?.whenAllSent(30_000)
        this.heldLockId = null
        this.socket?.holdLock(null)
        await lock.release()
        this.ownLocks.delete(sealed)
      }
    }
  }

  /** When the user was last told the server is full: once an hour is enough, it is refused per room. */
  private fullNoticeAt = 0

  /** The server refused a change or a new note: the room's owner used up what it lets them store. */
  private storageFull(room: string): void {
    if (Date.now() - this.fullNoticeAt < 60 * 60 * 1000) return
    this.fullNoticeAt = Date.now()
    const own = !this.store?.entry(roomSubject(room))?.owner
    new Notice(
      own
        ? 'Mycel: the server has no room left for your account. What you write stays on this device and goes out once there is room again - delete files or old history, or ask whoever runs the server for more.'
        : 'Mycel: the server has no room left for the owner of a note shared with you. What you write in it stays on this device until there is room again.',
      15_000
    )
  }

  // --- the vault lock on the other devices ---------------------------------------------

  private async checkVaultLock(): Promise<void> {
    const vault = this.vault
    if (!vault) return
    try {
      const { lock } = await this.api.vaultLock(vault.vaultId)
      await this.showVaultLock(lock)
    } catch (error) {
      log.debug(`asking whether the vault is locked failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /**
   * Another device locked the vault, or let go: this one holds what it writes
   * meanwhile, what the lock covers is read-only here, and it says so.
   */
  private async showVaultLock(lock: VaultLockInfo | null): Promise<void> {
    if (!lock) {
      this.socket?.setLocked(false)
      this.lockModal?.close()
      this.lockModal = null
      this.otherLock = null
      this.editLocks.set(false, null)
      if (this.lockShown) new Notice('The vault is unlocked again: what was written here meanwhile goes out now.')
      this.lockShown = null
      return
    }
    if (this.ownLocks.has(lock.sealed)) return
    this.socket?.setLocked(true)
    if (this.lockShown === lock.sealed) return
    this.lockShown = lock.sealed
    const keys = this.keys
    const purpose = keys ? await new LockSeal(keys.settingsCrypto(), keys.vaultId).open(lock.sealed) : null
    this.otherLock = { lock, purpose }
    // A lock this device cannot read covers the vault. One of a note or folder names it as the index does.
    const { store, attachments } = this
    const named: LockScope = purpose?.scope ?? { kind: 'vault' }
    const scope = store
      ? scopeHere(named, {
          notes: store.allEntries(),
          files: attachments?.isReady ? attachments.allEntries() : [],
          placeOf: (id) => store.pathOf(id) ?? attachments?.pathOf(id)
        })
      : named
    const what = purpose ? `${purpose.what}, on ${deviceWords(purpose.device)}` : 'another device of yours'
    this.editLocks.set(false, {
      scope,
      why: `Locked: ${lock.kind === 'rollback' ? 'a rollback of' : 'the Time Machine shows the past of'} ${what}. Click to see more, or to lift the lock.`,
      own: false
    })
    this.openLockModal()
  }

  /** The window about another device's lock - again, after its first one was closed: from a note's lock, the cloud, the settings. */
  openLockModal(): void {
    const other = this.otherLock
    if (!other) return
    const vaultId = this.keys?.vaultId ?? this.vault?.vaultId
    this.lockModal?.close()
    this.lockModal = new LockedModal(this.app, other.lock, other.purpose, async () => (vaultId ? this.timeMachine.unlock(vaultId) : false))
    this.lockModal.open()
  }

  /** Another device's lock, in a sentence for the settings; null when none holds. */
  vaultLockState(): string | null {
    const other = this.otherLock
    if (!other) return null
    const what = other.purpose ? `${other.purpose.what}, on ${deviceWords(other.purpose.device)}` : 'another device of yours'
    return `${other.lock.kind === 'rollback' ? 'A rollback of' : 'The Time Machine shows the past of'} ${what}, since ${new Date(other.lock.takenAt).toLocaleString()}.`
  }

  /** What a delete for everyone in a shared folder took, back for everyone - its notice's *Undo*, also from the notification center. */
  private async undoFolderDelete(batch: DeletedBatch): Promise<void> {
    const folders = this.folders
    if (!folders) throw new Error('Mycel is not syncing.')
    try {
      await folders.undoDeleted(batch)
      new Notice(`${batch.names.length === 1 ? `"${batch.names[0]}" is` : 'They are'} back, for everyone.`)
    } catch (error) {
      new Notice(`Bringing it back failed: ${error instanceof Error ? error.message : String(error)}`)
      throw error
    }
  }

  // --- the notification center ------------------------------------------------------------

  private addNotificationsRibbon(): void {
    const ribbon = this.addRibbonIcon('bell', 'Mycel: notifications and rollbacks', () => void this.openNotifications())
    ribbon.addClass('mycel-notices-ribbon')
    this.noticeBadge = ribbon.createSpan({ cls: 'mycel-notices-badge' })
    const update = (): void => {
      const unseen = notices.unseen()
      this.noticeBadge?.setText(unseen > 99 ? '99+' : String(unseen))
      this.noticeBadge?.toggleClass('is-hidden', unseen === 0)
    }
    this.register(notices.onChange(update))
    update()
  }

  private async openNotifications(): Promise<void> {
    const { workspace } = this.app
    const leaf = workspace.getLeavesOfType(NOTIFICATIONS_VIEW)[0] ?? workspace.getRightLeaf(false)
    if (!leaf) return
    await leaf.setViewState({ type: NOTIFICATIONS_VIEW, active: true })
    await workspace.revealLeaf(leaf)
    notices.markSeen()
  }

  /** The version history of a file that is not a note - the active one unless given. */
  private openFileVersions(file?: TFile): void {
    const active = this.app.workspace.getActiveFile()
    const target = file ?? (active instanceof TFile ? active : null)
    if (!this.attachments?.isReady) {
      new Notice(this.settings.username ? 'Mycel is not connected yet.' : 'Sign in to Mycel first.')
      return
    }
    if (!target || target.extension === 'md') {
      new Notice('Open an image, a PDF or another file that is not a note first. A note has its Time Machine.')
      return
    }
    if (!this.attachments.knows(target)) {
      new Notice(`${target.name} is not synced yet.`)
      return
    }
    new FileVersionsModal(this.app, this.attachments, target, this.shared().historyRetentionDays).open()
  }

  /** The largest file the server takes, once it said; larger ones stay on the device they are on. */
  fileLimit(): number | null {
    return this.attachments?.maxFileBytes ?? null
  }

  /** The files that stay on this device, too large for the server; null while the attachments do not sync. */
  filesKeptHere(): Array<{ path: string; size: number }> | null {
    return this.attachments?.isReady ? this.attachments.keptHere() : null
  }

  /**
   * The notes and files the account's exclusions keep off the sync, by the exclusion that matches; null while those are
   * not known. Hidden ones Obsidian lists for no plugin, so none of them syncs or is named here.
   */
  filesExcluded(): Array<{ pattern: string; paths: string[] }> | null {
    const shared = this.sharedSettings()
    if (!shared) return null
    return excludedBy(
      this.app.vault.getFiles().map((file) => file.path),
      shared.excludeGlobs
    )
  }

  /** What this account stores in attachments, as the server reports it; null while unknown. */
  async attachmentUsage(): Promise<BlobUsageResponse | null> {
    if (!this.unlocked || !this.attachments?.isReady) return null
    try {
      return await this.api.blobUsage(this.unlocked.accountId)
    } catch {
      return null
    }
  }

  private async stopSync(): Promise<void> {
    // A start under way stops at its next step; what it built so far goes below.
    this.syncRun += 1
    this.opening = false
    this.copyWaits?.close()
    // Closed while asking, it decides nothing: the next start asks again.
    this.joinModal?.close()
    this.joinModal = null
    // Its questions belong to the session going; the next start finds them again.
    const movesModal = this.movesModal
    this.movesModal = null
    movesModal?.close()
    this.backupServers.closeSessions()
    // Editors first: releasing them hands their files back to the store,
    // which must still be there to take them.
    this.editors.unbindAll()
    const sync = this.sync
    // Each part goes as it is stopped; a start meanwhile builds a session of its own.
    await sync?.stop()
    if (this.sync === sync) this.sync = null
    this.folderMarks.destroy()
    this.unwatchReviews?.()
    this.unwatchReviews = null
    if (this.reviewMarksTimer !== null) window.clearTimeout(this.reviewMarksTimer)
    this.reviewMarksTimer = null
    this.reviewMarks.destroy()
    this.statusBar?.setText('')
  }

  async restartSync(): Promise<void> {
    await this.stopSync()
    await this.startSync()
  }

  /**
   * The system closed this device's databases under the sync (`sync/storage.ts`, 1.0.9): stopped, and started anew as a
   * restart of Obsidian would - a choice of joining half carried out carries on, unasked. Unless IndexedDB opens nothing
   * any more, or it happened again right after starting anew: then only a restart of Obsidian helps, and a window says so.
   */
  private async storageLost(sync: SyncSession, reason: string): Promise<void> {
    if (this.unloaded || this.sync !== sync || this.storageRecovering) return
    this.storageRecovering = true
    try {
      await this.stopSync()
      if (this.unloaded) return
      const again = Date.now() - this.storageRestartedAt < STORAGE_AGAIN_MS
      const problem = again ? `lost again right after the sync started anew (${reason})` : await probeStorage(window.indexedDB, STORAGE_PROBE_MS)
      if (this.unloaded) return
      if (problem !== null) {
        this.storageUnavailable(problem)
        return
      }
      this.storageRestartedAt = Date.now()
      log.info(`the databases open again (${reason}): the sync starts anew`)
      new Notice('Mycel: the system closed what Mycel keeps on this device while Obsidian was in the background. The sync started again.', 8_000)
      await this.startSync()
    } finally {
      this.storageRecovering = false
    }
  }

  /** The databases do not open: the sync stays stopped, and a window over everything says to restart Obsidian. */
  private storageUnavailable(problem: string): void {
    this.storageTrouble = problem
    log.error(`the sync stays stopped: this device's databases do not open (${problem})`)
    new Notice('Mycel stopped syncing: the database it keeps on this device does not open. Close Obsidian completely and open it again; nothing is lost.', 10_000)
    this.renderStatus()
    this.showStorageTrouble()
  }

  private showStorageTrouble(): void {
    const problem = this.storageTrouble
    if (problem === null || this.storageModal) return
    const modal: StorageModal = new StorageModal(
      this.app,
      problem,
      async () => {
        this.storageTrouble = null
        this.storageRestartedAt = 0
        await this.startSync()
        return this.storageTrouble === null
      },
      () => {
        if (this.storageModal === modal) this.storageModal = null
      }
    )
    this.storageModal = modal
    modal.open()
  }

  // --- vault events --------------------------------------------------------

  private registerVaultEvents(): void {
    // While the Time Machine shows the past the sync is stopped, and it hears
    // them instead: what someone else changes in the past it puts back.
    this.registerEvent(
      this.app.vault.on('modify', (file: TAbstractFile) => {
        this.timeMachine.vaultEvent(file.path)
        this.sync?.modified(file)
      })
    )
    this.registerEvent(
      this.app.vault.on('create', (file: TAbstractFile) => {
        this.timeMachine.vaultEvent(file.path)
        this.sync?.created(file)
      })
    )
    this.registerEvent(
      this.app.vault.on('delete', (file: TAbstractFile) => {
        this.timeMachine.vaultEvent(file.path)
        this.sync?.deleted(file)
      })
    )
    this.registerEvent(
      this.app.vault.on('rename', (file: TAbstractFile, oldPath: string) => {
        this.timeMachine.vaultEvent(oldPath)
        this.timeMachine.vaultEvent(file.path)
        this.sync?.renamed(file, oldPath)
        if (file instanceof TFolder) this.renderFolderMarks()
        // The index learns the new name a moment after the event.
        this.scheduleReviewMarks()
      })
    )
    this.registerEvent(
      this.app.vault.on('delete', () => this.scheduleReviewMarks())
    )
  }

  private scheduleReviewMarks(): void {
    if (!this.reviews || this.reviewMarksTimer !== null) return
    this.reviewMarksTimer = window.setTimeout(() => {
      this.reviewMarksTimer = null
      this.renderReviewMarks()
    }, 1_000)
  }

  /** The explorer's mark on every note waiting for a look - at its path now, gone with the note. */
  private renderReviewMarks(): void {
    const reviews = this.reviews
    if (!reviews) {
      this.reviewMarks.destroy()
      return
    }
    const index = this.index
    const paths: string[] = []
    for (const review of reviews.pending()) {
      const path = index ? (this.store?.pathOf(review.docId) ?? index.pathFor(review.docId)) : review.path
      if (path) paths.push(path)
    }
    this.reviewMarks.render(paths)
  }

  /** The explorer's mark on every shared folder: this vault's own, and the ones shared into it. */
  private renderFolderMarks(): void {
    const index = this.index
    if (!index) {
      this.folderMarks.destroy()
      return
    }
    const live = this.folders?.marks() ?? index.liveFolders().map(({ folder }) => ({ path: folder.path, own: !folder.owner }))
    this.folderMarks.render(
      live.filter(({ own }) => own).map(({ path }) => path),
      live.filter(({ own }) => !own).map(({ path }) => path)
    )
  }

  /**
   * The server listed members of a share who are not contacts, and nothing
   * was sealed for them: said over everything, once per note or folder while
   * its window is open, and kept in the notification center.
   */
  private showUnknownMembers(accounts: string[], place: MemberPlace): void {
    const key = place.kind === 'note' ? `note:${place.docId}` : `folder:${place.folderId}`
    if (this.unknownMembersShown.has(key)) return
    this.unknownMembersShown.add(key)
    const where =
      place.kind === 'note'
        ? (this.store?.entry(place.docId)?.path ?? place.docId)
        : (this.index?.folder(place.folderId)?.path ?? place.folderId)
    new Notice(`Mycel: "${where}" could not move to a new key - the server lists someone in it who is not one of your contacts, and nothing was sealed for them.`, 10_000)
    new UnknownMembersModal(this.app, {
      where,
      kind: place.kind,
      accounts,
      remove: (account) => {
        if (place.kind === 'note') {
          if (!this.sharing) throw new Error('Sign in first.')
          return this.sharing.revoke(place.docId, account)
        }
        if (!this.folders) throw new Error('Sign in first.')
        return this.folders.revoke(place.folderId, account)
      },
      closed: () => this.unknownMembersShown.delete(key)
    }).open()
  }

  /** What shared folders have to say, as a notice; a delete for everyone offers to undo it. */
  private showFolderNews(news: FolderNews): void {
    const name = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '')
    const people = (names: string[]): string =>
      names.length <= 1 ? (names[0] ?? 'nobody else') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
    switch (news.kind) {
      case 'deleted': {
        const what = news.names.length === 1 ? `"${news.names[0]}" was` : `${news.names.length} notes were`
        const said = `${what} deleted for everyone in "${name(news.folderPath)}" (${people(news.people)}).`
        // A rollback's: undone with the rollback, from its own notice or the notification center (the user, 0.8.16).
        const now = Date.now()
        const ids = [...news.batch.docIds.map((note) => note.docId), ...news.batch.files.map((file) => file.file)]
        const byRollback = ids.length > 0 && ids.every((id) => (this.trashedByRollback.get(id) ?? 0) > now)
        if (byRollback) new Notice(`${said} The rollback did it - "Undo in the Time Machine…" under Rollbacks in the notification center (the bell) takes it back.`, 10_000)
        else noticeWithAction(said, 15_000, { label: 'Undo', kind: 'folder-undelete', data: news.batch })
        return
      }
      case 'moved-out':
        new Notice(`"${name(news.path)}" is no longer in its shared folder. ${people(news.people)} keep${news.people.length === 1 ? 's' : ''} their copy.`, 10_000)
        return
      case 'stays-yours':
        new Notice(`You can only read "${name(news.folderPath)}": "${name(news.path)}" stays yours and does not go into the folder.`, 10_000)
        return
      case 'not-yours':
        new Notice(`"${name(news.path)}" belongs to ${news.owner}; it stays out of your shared folder.`, 10_000)
        return
      case 'accepted':
        new Notice(`${news.owner} shared the folder "${name(news.path)}" with you. It is in ${news.path}, and everything added to it comes along.`, 10_000)
        return
      case 'ended':
        new Notice(
          `The share of the folder "${name(news.path)}" with ${news.owner} ended${endedBecause(news.reason, news.owner)}.${news.kept > 0 ? ' Your copy is kept as notes of your own, with their history.' : ''}`,
          12_000
        )
        return
      case 'left':
        new Notice(`${news.who} left the shared folder "${name(news.path)}". They no longer get what is written in it; what they had stays with them.`, 12_000)
        return
      case 'waits':
        new Notice(
          `"${name(news.path)}" was not shared: its folder "${name(news.folderPath)}" waits to move past an earlier state of the server. It stays where it is, and you are asked again once the folder has moved on.`,
          15_000
        )
        return
      case 'other-name':
        new Notice(
          news.emptied
            ? `"${name(news.path)}" is not in the shared folder "${name(news.folderPath)}". That folder was still called "${name(news.here)}" on this device, but nothing of it was left there: "${name(news.here)}" is a folder of your own from now on.`
            : `"${name(news.path)}" is not in the shared folder "${name(news.folderPath)}": on this device that folder is still called "${name(news.here)}". Rename it here to a name every device can give, and it is the shared folder on all of them again.`,
          15_000
        )
        return
      case 'folder-deleted':
        new Notice(`The shared folder "${name(news.path)}" was deleted here, so it is no longer shared. ${people(news.people)} keep${news.people.length === 1 ? 's' : ''} a copy.`, 12_000)
        return
      case 'not-followed':
        new Notice(
          news.to === null
            ? `The shared folder "${name(news.folderPath)}" is gone here, and its notes lie in several folders. They stay shared, but a note you add next to them is not. Moved back into a folder "${news.folderPath}", they are the shared folder again.`
            : `The notes of the shared folder "${name(news.folderPath)}" lie in "${news.to}" now, together with others. They stay shared, but "${news.to}" is not: a note you add there reaches nobody. To make it the shared folder, rename it to "${news.folderPath}" and back.`,
          20_000
        )
        return
      case 'linked':
        new Notice(
          `The ${news.shared === 1 ? 'note' : `${news.shared} notes`} "${name(news.path)}" links to ${news.shared === 1 ? 'is' : 'are'} shared with ${people(news.people)} as well.${news.failed > 0 ? ` ${news.failed} could not be shared; see the log.` : ''}`,
          10_000
        )
        return
    }
  }

  // --- sharing -------------------------------------------------------------

  /** A note and its id - the active one unless given - or a notice saying why there is none. */
  private activeNote(file: TFile | null = this.activeFile()): { file: TFile; docId: string } | null {
    if (!this.store?.ready) {
      new Notice(this.settings.username ? 'Mycel is not connected yet.' : 'Sign in to Mycel first.')
      return null
    }
    if (!file) {
      new Notice('Open a markdown note first.')
      return null
    }
    const docId = this.store.docIdForPath(file.path)
    if (!docId) {
      new Notice('This note is not synced yet.')
      return null
    }
    return { file, docId }
  }

  private openShare(file?: TFile): void {
    const note = this.activeNote(file)
    if (!note || !this.sharing || !this.store) return
    const owner = this.store.entry(note.docId)?.owner
    if (owner) {
      new Notice(`This note belongs to ${this.sharing.nameOf(owner)}; only they can share it.`)
      return
    }
    const files = this.attachments?.isReady && this.sharedFiles ? this.sharedFiles.summary(note.file) : null
    const sharing = this.sharing
    const linked = linkedNotes(this.app.metadataCache, this.store, note.file, (account) => sharing.nameOf(account), this.foreignLink)
    // A note of a shared folder is shared through the folder's link (1.0.10).
    const inFolder = this.folders?.folderOf(note.docId) ?? null
    const folderName = inFolder ? inFolder.folder.path.slice(inFolder.folder.path.lastIndexOf('/') + 1) : ''
    new ShareModal(this.app, sharing, {
      file: note.file,
      docId: note.docId,
      contacts: this.contactList(),
      unconfirmed: (account) => this.contactUnconfirmed(account) !== null,
      files,
      linked,
      noLink: inFolder ? `This note lies in the shared folder "${folderName}": a link to the folder opens it - "Share the folder…" in the folder's menu.` : null
    }).open()
  }

  /**
   * A link typed here into a shared note names a note of this vault that
   * people in it do not have: for them it leads nowhere. Asked once, in a
   * notice that stays - typing goes on -, and in the notification center.
   */
  private askLinkedNote(question: LinkQuestion): void {
    const title = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '')
    const names = question.people.map((person) => `${person.name} (${person.role === 'write' ? 'to edit' : 'to read'})`)
    const who = names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
    const them = question.people.length === 1 ? (question.people[0]?.name ?? 'them') : 'them'
    noticeWithAction(
      `"${title(question.notePath)}" links "${title(question.targetPath)}", a note of yours that ${who} ${question.people.length === 1 ? 'does' : 'do'} not have - for ${them} the link leads nowhere. Share it with ${them}, without its history?`,
      0,
      {
        label: `Share "${title(question.targetPath)}"`,
        kind: 'share-linked-note',
        data: { target: question.target, ref: question.ref, people: question.people.map(({ account, role }) => ({ account, role })) }
      }
    )
  }

  private async shareLinkedNote(data: unknown): Promise<void> {
    const { target, ref, people } = (data ?? {}) as { target?: unknown; ref?: unknown; people?: unknown }
    const valid = (person: unknown): person is LinkPerson =>
      typeof person === 'object' && person !== null && typeof (person as LinkPerson).account === 'string' && ['read', 'write'].includes((person as LinkPerson).role)
    if (typeof target !== 'string' || typeof ref !== 'string' || !Array.isArray(people) || !people.every(valid)) return
    if (!this.linkClaims) throw new Error('Sync is not running.')
    const outcome = await this.linkClaims.shareLinked({ target, ref, people })
    const path = this.store?.entry(target)?.path ?? ref
    if (outcome.failed > 0) new Notice(`Sharing ${path} failed for ${outcome.failed} of ${people.length}. The log says why.`, 10_000)
    else new Notice(outcome.shared > 0 ? `${path} is shared - the link leads to it now.` : `${path} was shared with them already.`, 6_000)
  }

  private openAccess(file?: TFile, closed?: () => void): void {
    const note = this.activeNote(file)
    if (!note || !this.sharing) return
    const decidesFiles = Boolean(this.attachments?.isReady) && !this.store?.entry(note.docId)?.owner
    const modal = new AccessModal(this.app, this.sharing, note.file, note.docId, decidesFiles)
    if (closed) afterClosing(modal, closed)
    modal.open()
  }

  /** What is shared in this vault, for the settings' Shared tab (1.0.18); null until the sync knows the index. */
  sharedOverview(): { mine: SharedItem[]; theirs: SharedItem[] } | null {
    return this.index && this.store?.ready ? sharedItems(this.index) : null
  }

  /** Who has one of this account's own shares, as the server lists them - people, and links where the server has any. */
  accessOf(item: SharedItem): Promise<ShareAccess> {
    if (!this.sharing) return Promise.reject(new Error('Mycel is not connected yet.'))
    return accessOf(item, this.sharing, this.folders)
  }

  /**
   * Opens a shared note from the Shared tab, in the active tab as a click in the file explorer would, and closes the
   * settings over it - Obsidian has no public way to, so they stay open where that fails.
   */
  openSharedNote(item: SharedItem): void {
    const file = this.app.vault.getAbstractFileByPath(item.path)
    if (!(file instanceof TFile)) {
      new Notice(`${item.path} is not in this vault right now.`)
      return
    }
    try {
      ;(this.app as unknown as { setting?: { close?: () => void } }).setting?.close?.()
    } catch {
      // The note opens behind them.
    }
    void this.app.workspace.getLeaf(false).openFile(file)
  }

  /** The access window of a shared note or folder, from the Shared tab; `closed` once it closes, to list it anew. */
  manageShare(item: SharedItem, closed: () => void): void {
    if (item.kind === 'folder') {
      if (!this.folders || !this.sharing) return
      const modal = new FolderAccessModal(this.app, this.folders, this.sharing, item.id, item.path)
      afterClosing(modal, closed)
      modal.open()
      return
    }
    const file = this.app.vault.getAbstractFileByPath(item.path)
    if (!(file instanceof TFile)) {
      new Notice(`${item.path} is not in this vault right now.`)
      return
    }
    this.openAccess(file, closed)
  }

  /**
   * The note's own menus - its "..." menu, the file explorer's, the editor's
   * right click - carry what the command palette does for the active note,
   * together and under the plugin's name.
   */
  private noteMenu(menu: Menu, file: TAbstractFile): void {
    const actions = this.connectActions(file)
    if (actions.length === 0) return
    menu.addItem((item) => item.setTitle(this.manifest.name).setIsLabel(true).setSection(MENU_SECTION))
    for (const action of actions) {
      menu.addItem((item) =>
        item
          .setTitle(action.title)
          .setIcon(action.icon)
          .setSection(MENU_SECTION)
          .onClick(() => void action.run())
      )
    }
  }

  /** The cloud's menu: where the file in front of you stands, and what can be done with it. */
  private openConnectMenu(event: MouseEvent): void {
    const active = this.activeState()
    const menu = new Menu()
    if (active) menu.addItem((item) => item.setTitle(SYNC_STATUS[active.state].label).setIsLabel(true))
    for (const action of active ? this.connectActions(active.file) : []) {
      menu.addItem((item) =>
        item
          .setTitle(action.title)
          .setIcon(action.icon)
          .onClick(() => void action.run())
      )
    }
    menu.addSeparator()
    if (this.otherLock) menu.addItem((item) => item.setTitle('The vault is locked - unlock…').setIcon('lock-open').onClick(() => this.openLockModal()))
    menu.addItem((item) => item.setTitle('Deleted notes and files…').setIcon('trash-2').onClick(() => this.openTrash()))
    menu.addItem((item) => item.setTitle('Notes shared with me').setIcon('inbox').onClick(() => this.openIncoming()))
    menu.showAtMouseEvent(event)
  }

  /** What this plugin offers for a note, a file or a folder. */
  private connectActions(file: TAbstractFile): MenuAction[] {
    const store = this.store
    // Where a deleted note or picture was is where one looks for it.
    if (file instanceof TFolder) {
      if (!store?.ready) return []
      const folder = file.isRoot() ? null : file.path
      return [
        ...(folder ? this.folderActions(folder) : []),
        { title: 'Deleted notes and files…', icon: 'trash-2', run: () => this.openTrash(folder) },
        { title: 'Time Machine', icon: 'history', run: () => this.openTimeMachine(folder ? { kind: 'folder', path: folder } : { kind: 'vault' }) }
      ]
    }
    if (!(file instanceof TFile)) return []
    if (file.extension !== 'md') {
      return this.attachments?.knows(file) ? [{ title: 'Version history', icon: 'history', run: () => this.openFileVersions(file) }] : []
    }
    if (!store?.ready) return []
    const docId = store.docIdForPath(file.path)
    if (!docId) return []
    const entry = store.entry(docId)
    const actions: MenuAction[] = []
    const inFolder = this.folders?.folderOf(docId) ?? null
    if (inFolder) {
      const path = inFolder.folder.path
      actions.push({ title: 'Who has the folder', icon: 'users', run: () => this.openFolderAccess(path) })
    }
    if (entry?.owner) {
      // A note of someone else's folder is the folder's: its copy is made for the whole folder.
      if (!inFolder) {
        actions.push({ title: 'Who has access', icon: 'users', run: () => this.openAccess(file) })
        actions.push({ title: 'Make my own copy', icon: 'copy', run: () => this.detachActive(file) })
      }
    } else {
      actions.push({ title: 'Share…', icon: 'share-2', run: () => this.openShare(file) })
      if (entry?.shared && !inFolder) actions.push({ title: 'Who has access', icon: 'users', run: () => this.openAccess(file) })
    }
    actions.push({ title: 'Time Machine', icon: 'history', run: () => this.openNoteTimeMachine(file) })
    if (this.attachments?.isReady && this.settings.attachmentDownloadLimitMb >= 0) {
      actions.push({
        title: 'Download attachments',
        icon: 'download',
        run: async () => {
          const fetched = (await this.attachments?.fetchFor(file)) ?? 0
          new Notice(fetched > 0 ? `${fetched} attachment(s) of ${file.basename} downloaded.` : `${file.basename} has everything it embeds or links.`)
        }
      })
    }
    if (this.reviews?.pendingFor(docId)) {
      actions.push({ title: 'Compare versions', icon: 'git-compare', run: () => this.openReview(file) })
    }
    return actions
  }

  /** Sharing a folder, from its menu: its own, shared or not yet, or one shared into the vault. */
  private folderActions(path: string): MenuAction[] {
    const folders = this.folders
    if (!folders) return []
    const shared = folders.folderAt(path)
    if (shared?.folder.owner) return [{ title: 'Who has the folder', icon: 'users', run: () => this.openFolderAccess(path) }]
    // Inside someone else's folder, or inside one of this vault's shared ones: shared as part of that.
    const around = folders.placeOf(`${path}/x`)
    if (!shared && around) return []
    // People and links in one window (1.0.14).
    const actions: MenuAction[] = [{ title: 'Share the folder…', icon: 'share-2', run: () => this.openShareFolder(path) }]
    if (shared) actions.push({ title: 'Who has the folder', icon: 'users', run: () => this.openFolderAccess(path) })
    return actions
  }

  private openShareFolder(path: string): void {
    if (!this.folders || !this.sharing || !this.store?.ready) {
      new Notice(this.settings.username ? 'Mycel is not connected yet.' : 'Sign in to Mycel first.')
      return
    }
    const sharing = this.sharing
    const inside = this.app.vault.getMarkdownFiles().filter((file) => file.path.startsWith(`${path}/`))
    const linked = linkedOutside(this.app.metadataCache, this.store, inside, path, (account) => sharing.nameOf(account), this.foreignLink)
    new ShareFolderModal(this.app, this.folders, sharing, path, this.contactList(), (account) => this.contactUnconfirmed(account) !== null, linked).open()
  }

  private openFolderAccess(path: string): void {
    const shared = this.folders?.folderAt(path)
    if (!this.folders || !this.sharing || !shared) {
      new Notice('This folder is not shared.')
      return
    }
    new FolderAccessModal(this.app, this.folders, this.sharing, shared.folderId, path).open()
  }

  /** The two versions of a note that were merged, to choose from. */
  private async openReview(file?: TFile): Promise<void> {
    const note = this.activeNote(file)
    const reviews = this.reviews
    if (!note || !reviews) return
    const review = (await reviews.list()).find((candidate) => candidate.docId === note.docId)
    if (!review) {
      new Notice(`${note.file.basename} has one version on all your devices; there is nothing to compare.`)
      return
    }
    this.showReview(review)
  }

  private async openReviews(): Promise<void> {
    const reviews = this.reviews
    if (!reviews) {
      new Notice('Sign in to Mycel first.')
      return
    }
    new ReviewListModal(this.app, await reviews.list(), (review) => this.showReview(review), this.settings.deviceId).open()
  }

  private showReview(review: Review): void {
    const store = this.store
    const reviews = this.reviews
    if (!store || !reviews) return
    new ReviewModal(
      this.app,
      review,
      async (text) => {
        // Every device shows it: put together on another one meanwhile, applying here would merge a second result into the first.
        if (!reviews.has(review.id)) throw new Error('this note was put together on another of your devices meanwhile')
        const at = Date.now()
        const outcome = await store.applyReview(review.docId, review.merged, text)
        this.sync?.mark({ kind: 'compared', at, docId: review.docId, path: store.entry(review.docId)?.path ?? review.path })
        await reviews.remove(review.id)
        return outcome
      },
      () => reviews.remove(review.id),
      versionNames(review, this.settings.deviceId)
    ).open()
  }

  openIncoming(): void {
    if (!this.sharing || !this.store?.ready) {
      new Notice('Sign in to Mycel first.')
      return
    }
    new IncomingModal(this.app, this.sharing, this.vault?.name ?? this.vaultName(), this.folders).open()
  }

  private async detachActive(file?: TFile): Promise<void> {
    const note = this.activeNote(file)
    if (!note || !this.sharing || !this.store) return
    if (!this.store.entry(note.docId)?.owner) {
      new Notice('This note is already yours.')
      return
    }
    try {
      await this.sharing.detach(note.docId)
      this.editors.refresh()
      new Notice(`${note.file.basename} is now a note of your own. The share ended for you; the others keep theirs.`)
    } catch (error) {
      log.error('detaching failed', error)
      new Notice(`Making a copy failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // --- commands ------------------------------------------------------------

  private onNotify(kind: AccountNoticeKind, payload: ServerNotice): void {
    if (kind === 'contact') {
      void this.processContacts()
      return
    }
    if (kind === 'contact-replaced') {
      // Their signed word waits in the inbox; the server's notice alone decides nothing.
      void this.processContacts()
      return
    }
    if (kind === 'contact-removed') {
      const notice = payload as ContactNotice
      void this.contacts?.forget(notice).then((forgotten) => {
        if (!forgotten && this.contacts) {
          new Notice(
            `Mycel: the server says ${this.contacts.name(notice.account)} removed you as a contact, but without their signature. They stay in your contacts; remove them yourself if that is right.`,
            0
          )
        }
        this.settingTab?.refresh()
      })
      return
    }
    if (kind === 'account-changed') {
      void this.refreshAccount()
      return
    }
    // Only this vault's: the session leaves out the account's others.
    if (kind === 'vault-lock') void this.showVaultLock((payload as VaultLockNotice).lock)
  }

  private async processContacts(): Promise<void> {
    try {
      const waiting = this.contactList().filter((contact) => this.contactUnconfirmed(contact.accountId) !== null)
      const known = new Set(this.contactList().map((contact) => contact.accountId))
      const added = (await this.contacts?.processInbox()) ?? 0
      if (added > 0) {
        // A contact confirmed anew is no contact added: "1 contact added" for someone listed all along read as a second one.
        const again = waiting.filter((contact) => this.contactUnconfirmed(contact.accountId) === null)
        const fresh = this.contactList().filter((contact) => !known.has(contact.accountId)).length
        for (const contact of again) new Notice(`Mycel: you and ${this.contactName(contact.accountId)} are connected again - everything you share syncs.`)
        if (fresh > 0) new Notice(`Mycel: ${fresh} contact(s) added.`)
        this.settingTab?.refresh()
        this.renderNoteStatus()
      }
    } catch (error) {
      log.warn('reading the contact inbox failed', error)
    }
  }

  // --- contacts, for the settings tab --------------------------------------

  /** Whether the contacts can be shown and changed: only while the sync runs. */
  contactsOpen(): boolean {
    return this.contacts !== null
  }

  contactList(): Contact[] {
    return this.contacts?.list() ?? []
  }

  contactName(accountId: string): string {
    return this.contacts?.name(accountId) ?? accountId.slice(0, 8)
  }

  /** `forAccount`: a code to confirm that contact anew, named so in the list of open codes. */
  async createContactCode(forAccount?: string): Promise<string> {
    if (!this.contacts) throw new Error('Sign in first.')
    return this.contacts.createCode(Date.now(), forAccount)
  }

  /** Whether nothing shared with this contact syncs until a new friend code, and whose keys were replaced (0.9.41). */
  contactUnconfirmed(accountId: string): 'theirs' | 'ours' | null {
    return this.contacts?.unconfirmed(accountId, this.unlocked?.bundle.keysReplacedAt ?? null) ?? null
  }

  async contactCodes(): Promise<OpenCode[]> {
    return (await this.contacts?.openCodes()) ?? []
  }

  async revokeContactCode(codeId: string): Promise<void> {
    if (!this.contacts) throw new Error('Sign in first.')
    await this.contacts.revokeCode(codeId)
  }

  /**
   * The contact the code is from, and whether they were one already - confirmed anew then (0.9.41). `from`: entered at
   * that contact's entry, so only their code is taken (0.9.42). `takeNewKeys`: the person said a code with other keys for
   * a contact came from them (`NewKeysError`, 0.9.45).
   */
  async redeemContactCode(code: string, from?: string, takeNewKeys = false): Promise<{ accountId: string; again: boolean }> {
    if (!this.contacts) throw new Error('Sign in first.')
    const before = new Set(this.contactList().map((contact) => contact.accountId))
    const accountId = await this.contacts.redeem(code.trim(), Date.now(), from, takeNewKeys)
    this.renderNoteStatus()
    return { accountId, again: before.has(accountId) }
  }

  renameContact(accountId: string, name: string): void {
    this.contacts?.rename(accountId, name)
  }

  /** Ends every share with them first, each side keeping what it has. */
  async removeContact(accountId: string): Promise<void> {
    if (!this.contacts || !this.sharing) throw new Error('Sign in first.')
    await this.sharing.endWith(accountId)
    await this.folders?.endWith(accountId)
    await this.contacts.remove(accountId)
    this.editors.refresh()
  }

  /** For debugging and for the admin: the server knows accounts and vaults only by these. */
  ids(): { account: string; vault: string } | null {
    if (!this.unlocked) return null
    return { account: this.unlocked.accountId, vault: this.vault?.vaultId ?? '' }
  }

  statusLine(): string {
    if (this.timeMachine.current) return 'The Time Machine shows the past: the sync is stopped on this device until you restore a version or abort.'
    if (!this.store) return this.settings.syncEnabled ? 'Not syncing yet.' : 'Sync is off on this device.'
    if (this.otherLock && this.status === 'connected') {
      return `Vault "${this.vault?.name ?? ''}": locked by another device - what comes from it and the others arrives, what is written here waits until the lock ends. ${this.lockSentence()}`
    }
    const label =
      this.status === 'connected' ? 'synced' : this.status === 'connecting' ? 'connecting' : 'offline'
    return `Vault "${this.vault?.name ?? ''}": ${label}, ${this.store.trackedCount()} notes`
  }

  private renderStatus(): void {
    this.statusBar.removeAttribute('aria-label')
    if (this.storageTrouble !== null && !this.store) {
      this.statusBar.setText('Mycel: stopped - restart Obsidian (click)')
      return
    }
    if (this.timeMachine.current) {
      this.statusBar.setText('Mycel: Time Machine - sync stopped')
      return
    }
    if (this.settings.disconnecting) {
      this.statusBar.setText(this.disconnectRunning ? 'Mycel: disconnecting this vault…' : 'Mycel: disconnecting not finished - click')
      return
    }
    if (this.settings.deletedVault && !this.store && !this.settings.username) {
      this.statusBar.setText('Mycel: vault deleted on the server - click')
      return
    }
    if (this.claimedElsewhere && !this.store) {
      this.statusBar.setText(`Mycel: "${this.claimedElsewhere.holder.name}" on this computer syncs it - click`)
      return
    }
    if (this.sync?.joinWaiting) {
      this.statusBar.setText('Mycel: waiting for you - click to compare and connect')
      return
    }
    if (this.joinModal && !this.sync?.started) {
      this.statusBar.setText('Mycel: connecting this vault - see the window')
      return
    }
    if (!this.store) {
      this.statusBar.setText(this.settings.username ? '' : 'Mycel: signed out')
      return
    }
    // Receiving goes on under another device's lock; sending waits (0.8.16: it said "synced").
    const label =
      this.status !== 'connected' ? (this.status === 'connecting' ? 'connecting' : 'offline') : this.otherLock ? 'locked - sending waits' : 'synced'
    const transfers = this.attachments?.activeTransfers()
    const moving = [transfers?.uploads ? `↑${transfers.uploads}` : '', transfers?.downloads ? `↓${transfers.downloads}` : '']
      .filter(Boolean)
      .join(' ')
    // Not "loaded/tracked": "synced 2/16" read as two of sixteen synced, when the other fourteen were merely at rest (0.9.29).
    const notes = this.store.trackedCount()
    this.statusBar.setText(`Mycel: ${label} · ${notes} ${notes === 1 ? 'note' : 'notes'}${moving ? ` · ${moving}` : ''}`)
    this.statusBar.setAttribute(
      'aria-label',
      `${this.store.loadedCount()} of them open right now. The others are synced too: the server says when one changes, and it opens then.`
    )
  }

  /** The note or file in front of you and where it stands; null when it is not synced at all. */
  private activeState(): { file: TFile; state: SyncState; text: string } | null {
    const file = this.app.workspace.getActiveFile()
    if (!(file instanceof TFile)) return null
    const note = file.extension === 'md'
    const state = note ? (this.store?.noteState(file) ?? 'untracked') : (this.attachments?.fileState(file) ?? 'untracked')
    if (state === 'untracked') return null
    // Red said only "not confirmed", and nothing said why it stayed so (the device run of 2026-12-04).
    const owner = note ? this.sharedBy(file) : undefined
    if (owner && this.contacts?.isReplaced(owner)) {
      const name = this.contactName(owner)
      return {
        file,
        state: 'unconfirmed',
        text: `${name} replaced all their keys: this note does not sync with ${name} until you exchange a new friend code (Settings → Mycel → Contacts). What you write here waits and goes out then; nothing is lost.`
      }
    }
    const status = SYNC_STATUS[state]
    return { file, state, text: (note ? status.note : status.file) ?? status.label }
  }

  /** The owner of a note someone else shared with this account - on its own or in their folder. */
  private sharedBy(file: TFile): string | undefined {
    const store = this.store
    const docId = store?.ready ? store.docIdForPath(file.path) : undefined
    const entry = docId ? store?.entry(docId) : undefined
    return entry && !entry.deletedAt ? entry.owner : undefined
  }

  /** Whether a note is shared, whether only to read, and whether something keeps it from syncing with someone; null for one nobody else is in. */
  private shareState(file: TFile): { readOnly: boolean; warning: boolean; text: string } | null {
    const store = this.store
    const docId = file.extension === 'md' && store?.ready ? store.docIdForPath(file.path) : undefined
    const entry = docId ? store?.entry(docId) : undefined
    if (!docId || !entry || entry.deletedAt) return null
    if (entry.owner) {
      const name = this.sharing?.nameOf(entry.owner) ?? 'Someone'
      const readOnly = store?.isReadOnly(docId) === true
      const shared = readOnly
        ? `${name} shared this note with you to read only, so you cannot change it. "Make my own copy" ends the share for you and gives you a copy you can edit.`
        : `${name} shared this note with you; you can edit it.`
      const notes: string[] = []
      if (this.contacts?.isReplaced(entry.owner)) {
        notes.push(`${name} replaced all their keys: it does not sync with ${name} until you exchange a new friend code (Settings → Mycel → Contacts).`)
      }
      const deleted = this.sharing?.ownerVaultDeleted(docId)
      if (deleted) {
        notes.push(
          `${name} deleted the vault it is in on the server, on ${new Date(deleted.deletedAt).toLocaleString()}. Until ${new Date(deleted.purgeAt).toLocaleString()} the share goes on: you${readOnly ? '' : ' can keep writing, and'} see what the others write, and if ${name} takes the vault back, they get everything. Then the share ends, and you keep your copy, with its history.`
        )
      }
      return { readOnly, warning: notes.length > 0, text: [shared, ...notes].join(' ') }
    }
    return entry.shared ? { readOnly: false, warning: false, text: 'You share this note with others.' } : null
  }

  /**
   * The cloud next to the connection status: where the note or file in front
   * of you stands. Beside it, whether the note is shared and how.
   */
  private renderNoteStatus(): void {
    this.markReadOnlyViews()
    const active = this.activeState()
    const share = active ? this.shareState(active.file) : null
    const offline = this.status !== 'connected'
    const key = `${active?.state}:${active?.text}:${offline}:${share?.text}`
    if (key === this.noteStatusKey) return
    this.noteStatusKey = key

    const cloud = this.noteStatus
    cloud.empty()
    cloud.removeClass('is-synced', 'is-unsent', 'is-waiting', 'is-held', 'is-local', 'is-unconfirmed')
    if (active) {
      cloud.show()
      cloud.addClass(`is-${active.state}`)
      setIcon(cloud, (active.state === 'waiting' && offline) || active.state === 'local' ? 'cloud-off' : 'cloud')
      cloud.setAttribute('aria-label', active.text)
      cloud.setAttribute('data-tooltip-position', 'top')
    } else {
      cloud.hide()
    }

    const mark = this.shareStatus
    mark.empty()
    mark.toggleClass('is-read-only', Boolean(share?.readOnly))
    mark.toggleClass('is-warning', Boolean(share?.warning))
    if (share) {
      mark.show()
      setIcon(mark, share.readOnly ? 'lock' : 'users')
      mark.setAttribute('aria-label', share.text)
      mark.setAttribute('data-tooltip-position', 'top')
    } else {
      mark.hide()
    }
  }

  /**
   * A lock in the header of every view showing a note shared to read only, or
   * locked - by the Time Machine here, by another device's lock. The status bar
   * says it too, but a phone has none, and the header is where one looks when
   * typing does nothing. Another device's lock opens the window that lifts it.
   */
  private markReadOnlyViews(): void {
    const shown = new Set<MarkdownView>()
    this.app.workspace.iterateAllLeaves((leaf) => {
      const view = leaf.view
      if (!(view instanceof MarkdownView)) return
      shown.add(view)
      const share = view.file ? this.shareState(view.file) : null
      const locked = view.file ? this.editLocks.lockOf(view.file.path) : null
      // Framed as well, in reading view too - the editor's bar is the editor's only (0.8.16).
      view.containerEl.toggleClass('mycel-locked-view', Boolean(view.file && this.lockBanner(view.file.path)))
      const text = locked?.why ?? (share?.readOnly ? share.text : null)
      const mark = this.readOnlyMarks.get(view)
      if (mark?.text === text) return
      mark?.el.remove()
      this.readOnlyMarks.delete(view)
      if (!text) return
      const click = locked && !locked.own ? () => this.openLockModal() : () => new Notice(text, 10_000)
      this.readOnlyMarks.set(view, { text, el: view.addAction('lock', text, click) })
    })
    for (const [view, mark] of this.readOnlyMarks) {
      if (shown.has(view)) continue
      mark.el.remove()
      this.readOnlyMarks.delete(view)
    }
  }

  private unmarkReadOnlyViews(): void {
    for (const mark of this.readOnlyMarks.values()) mark.el.remove()
    this.readOnlyMarks.clear()
    this.app.workspace.containerEl.doc.querySelectorAll('.mycel-locked-view').forEach((el) => el.removeClass('mycel-locked-view'))
  }

  private showStatus(): void {
    if (!this.store) {
      new Notice(
        this.settings.username
          ? 'Mycel is not syncing. Enable it in the plugin settings.'
          : 'Mycel: sign in in the plugin settings.'
      )
      return
    }
    new Notice(
      [
        `Connection: ${this.status}`,
        `Server: ${this.settings.serverUrl}`,
        `Account: ${this.settings.username}`,
        `Vault: ${this.vault?.name ?? '-'}`,
        `Notes tracked: ${this.store.trackedCount()}`,
        `Attachments tracked: ${this.attachments?.isReady ? this.attachments.trackedCount() : 'not yet'}`,
        `Shared notes: ${this.store.sharedCount()}`,
        `Documents in memory: ${this.store.loadedCount()}`,
        `Editors bound: ${this.editors.boundCount()}`
      ].join('\n'),
      15_000
    )
  }

  private activeFile(): TFile | null {
    const file = this.app.workspace.getActiveFile()
    return file instanceof TFile && file.extension === 'md' ? file : null
  }

  private openBackups(): void {
    if (!this.backups) {
      new Notice('Mycel is off.')
      return
    }
    new BackupModal(this.app, this.backups).open()
  }

  private async resyncActive(): Promise<void> {
    const file = this.activeFile()
    if (!file || !this.store) {
      new Notice('Open a markdown note first.')
      return
    }
    try {
      await this.store.syncFile(file)
      new Notice(`${file.basename} resynced.`)
    } catch (error) {
      log.error('resync failed', error)
      new Notice('Resync failed; see the console.')
    }
  }
}

/** Runs `then` once a window closed, after its own closing. */
function afterClosing(modal: { onClose(): void }, then: () => void): void {
  const own = modal.onClose.bind(modal)
  modal.onClose = () => {
    own()
    then()
  }
}
