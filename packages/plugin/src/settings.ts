import {
  App,
  ButtonComponent,
  PluginSettingTab,
  Setting,
  SettingGroup,
  SettingPage,
  type SettingDefinitionItem,
  type SettingDefinitionPage,
  type SettingDefinitionRender
} from 'obsidian'
import { Notice } from './notices.js'
import { generatePassword } from './account/password'
import { describeProbe, type ServerProbe } from './account/probe'
import { PasswordReveal } from './account/reveal'
import { busy, type BusyButton } from './busy'
import {
  scheduleDays,
  scheduleHours,
  type BackupAt,
  type BackupDestinationStatus,
  type BackupRunStatus,
  type BackupTaskSetting,
  type BackupVaultStatus
} from '@mycel/shared'
import { describeGuard, describeKeep, describeRepository } from './backup/BackupModals'
import { NO_LONGER_HAS_VAULT, defaultSchedule, deviceZone, type Backups } from './backup/Backups'
import { checksCard } from './backup/ChecksCard'
import { describeReach } from './backup/reach'
import type { TickChoice } from './history/TimeMachine'
import type MycelPlugin from './main'
import { NewKeysError, type OpenCode } from './share/Contacts'
import { NewKeysModal } from './share/NewKeysModal'
import { describeAccess, describeSharedWithMe, type ShareAccess, type SharedItem } from './share/Overview'
import type { Contact, SharedSettings } from './sync/AccountSettings'
import { log, logEntries } from './log'
import type { DeletedVaultState } from './account/deletedVault'
import { deletedStory } from './account/VaultDeleteModals'
import { destructive } from './buttons.js'

/** What the log box under This device shows at most: enough for two days of an ordinary log, little for the page. */
const LOG_VIEW_CHARS = 400_000
const LOG_VIEW_ENTRIES = 2_000
/** The paths an exclusion's group under This device lists at most: it may cover a folder of thousands. */
const EXCLUDED_SHOWN = 200

function when(ms: number): string {
  const date = new Date(ms)
  return date.toDateString() === new Date().toDateString() ? `today ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : date.toLocaleString()
}

const DAY_MS = 24 * 60 * 60 * 1000

/** A moment soon, as a person says it: today, tomorrow, a weekday, a date - with the time, never the seconds. */
function soon(ms: number): string {
  const date = new Date(ms)
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  const midnight = (day: Date): number => new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime()
  const days = Math.round((midnight(date) - midnight(new Date())) / DAY_MS)
  if (days === 0) return `today, ${time}`
  if (days === 1) return `tomorrow, ${time}`
  if (days > 1 && days < 7) return `${date.toLocaleDateString('en-GB', { weekday: 'long' })}, ${time}`
  return `${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}, ${time}`
}

/** One line about a backup server: reachable, what its last backup did. When the next comes is the schedule's to say. */
function describeBackupServer(error: string | null, status: BackupVaultStatus | null): string {
  // It answered that: reachable, but of no use to this vault any more.
  if (error && NO_LONGER_HAS_VAULT.test(error)) return 'It no longer has this vault. Remove it here, then connect it again with a new invitation.'
  if (error) return `Not reachable: ${error}`
  if (!status) return 'Asking the backup server…'
  if (status.running) return 'Backing up now…'
  if (status.waitingUntil) return `A backup is due and waits until nobody writes in the vault - at the latest until ${when(status.waitingUntil)}.`
  const last = status.runs[0]
  if (!last) return 'No backup yet.'
  if (!last.ok) return `The last backup, ${when(last.startedAt)}, failed: ${last.error ?? 'see below'}.`
  if (last.destinations.length > 0 && last.destinations.every((destination) => destination.unchanged)) {
    return `Last backup ${when(last.finishedAt)}: ${last.notes} notes, ${last.files} files - nothing changed since the one before, which holds them.`
  }
  const checked = last.destinations.every((destination) => destination.checked || destination.unchanged) ? ', read back and checked' : ''
  return `Last backup ${when(last.finishedAt)}: ${last.notes} notes, ${last.files} files${checked}.`
}

function describeRepositoryState(task: BackupTaskSetting, outcome: BackupDestinationStatus | undefined, status: BackupVaultStatus | null): string {
  if (status && !status.ready) {
    return status.problems.length > 0 ? 'The backup server cannot carry this out - see why below.' : 'The backup server has not read this yet.'
  }
  const keep = describeKeep(task.keep)
  if (!outcome) return `Encrypted with its own password. Filled by the next backup. ${keep}`
  if (!outcome.ok) return `Failed: ${outcome.error ?? 'unknown'}`
  if (outcome.unchanged) return `Encrypted with its own password. Nothing changed since its last snapshot, which holds the vault as it is. ${keep}`
  return `Encrypted with its own password. Last backup ${outcome.checked === 'deep' ? 'read back in full' : 'checked'}. ${keep}`
}

/** The week from Monday, as the day buttons show it; 0 is Sunday, as `Date` counts. */
const WEEK_FROM_MONDAY = [1, 2, 3, 4, 5, 6, 0]
const DAY_SHORT = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** Which entry of the schedule's dropdown a task is. */
function scheduleChoice(task: BackupTaskSetting): string {
  if (task.at) return 'days'
  if (task.everyHours <= 0) return 'manual'
  return task.everyHours === 1 || task.everyHours === 6 ? `every-${task.everyHours}` : 'custom'
}

/** The schedule in a few words: when the next backup comes, and by whose clock. */
function describeSchedule(task: BackupTaskSetting, status: BackupVaultStatus | null): string {
  if (!task.at && task.everyHours <= 0) return 'Only when started here - and before a rollback.'
  const next = status?.nextRunAt ? `Next backup: ${soon(status.nextRunAt)}` : ''
  if (!task.at) return next ? `${next}.` : ''
  const zone = deviceZone()
  if (task.at.zone !== zone) return `${next ? `${next} - ` : ''}by the clock of ${task.at.zone}, where it was set; a change here takes this device's (${zone}).`
  return next ? `${next} (${zone}).` : `By the clock here (${zone}).`
}

function describeCopy(task: BackupTaskSetting, trusted: BackupRunStatus['trusted']): string {
  const guard = describeGuard(task.guard)
  if (!trusted) return `Decrypted, the newest version. Filled by the next backup. ${guard}`
  if (trusted.error) return `Not brought up to date: ${trusted.error}`
  return `Decrypted, the newest version. Up to date with the last backup. ${guard}`
}

/**
 * What stays on this device. Everything that must match across an account's
 * devices lives in the account settings document instead.
 */
export interface MycelSettings {
  serverUrl: string
  /** The account this device is signed in to; empty when signed out. */
  username: string
  token: string
  /** The vault on the server this Obsidian vault syncs with; empty means its own name. */
  vaultName: string
  syncEnabled: boolean
  writeDebounceMs: number
  syncTimeoutMs: number
  /** Log every detail to the plugin's log file, not just what matters. */
  verboseLog: boolean
  /**
   * Attachments up to this many MB are downloaded as they come; larger ones
   * when a note needs them. Negative: everything. A phone starts at 10.
   */
  attachmentDownloadLimitMb: number
  /** Route id -> when this device last saw a good backup there, for warning when there has been none for long. */
  backupLastGood: Record<string, number>
  /** Whether the Time Machine shows backups older than the history as ticks too. */
  timeMachineBackups: boolean
  /** How fine the Time Machine's ticks are (`docs/TIMEMACHINE.md`, V1). */
  timeMachineTicks: TickChoice
  /** Whether a note showing its past marks the changes against now. */
  timeMachineMarks: boolean
  /** The setup wizard was opened on this device: it never opens by itself again. */
  setupShown: boolean
  /** What the account's other devices call this one - in comparing versions, in a lock's window. Empty: by its kind. */
  deviceName: string
  /** Tells this device's records apart from another's of the same note - made once, never shown. */
  deviceId: string
  /**
   * *Disconnect this vault* was chosen and is not done yet: written before anything goes, gone with
   * the rest of these settings at its end. A start that finds it carries it on before anything syncs.
   */
  disconnecting: { keepCopies: boolean; vaultIds: string[] } | null
  /**
   * The vault this device synced was deleted on the server (0.9.40): what the card at the top of the Account tab
   * offers until its data is gone, through every sign-in and sign-out (`account/deletedVault.ts`).
   */
  deletedVault: DeletedVaultState | null
  /** Owners' vault deletions this device said once (`owner/deletedAt`, 0.9.41): not again at every start. */
  ownerVaultsTold: string[]
}

export const DEFAULT_SETTINGS: MycelSettings = {
  serverUrl: 'ws://localhost:1234',
  username: '',
  token: '',
  vaultName: '',
  syncEnabled: true,
  writeDebounceMs: 700,
  syncTimeoutMs: 5_000,
  verboseLog: false,
  attachmentDownloadLimitMb: -1,
  backupLastGood: {},
  timeMachineBackups: false,
  timeMachineTicks: 'auto',
  timeMachineMarks: true,
  setupShown: false,
  deviceName: '',
  deviceId: '',
  disconnecting: null,
  deletedVault: null,
  ownerVaultsTold: []
}

/** Where a phone starts: its storage and data plan are not a desktop's. */
export const MOBILE_DOWNLOAD_LIMIT_MB = 10

/** Signed out, the account box leads to one of these forms, each a screen of its own. */
type Screen = 'overview' | 'sign-in' | 'create' | 'recover'

/** The pages whose content comes and goes with the account and the server: drawn here, in Obsidian's page and rows. */
type Part = 'account' | 'contacts' | 'shares' | 'backups'

/** One of them, opened by Obsidian from its entry; what it shows is the tab's to draw. */
class PartPage extends SettingPage {
  constructor(
    private readonly tab: MycelSettingTab,
    readonly part: Part
  ) {
    super()
  }

  display(): void {
    this.tab.drawPage(this)
  }

  hide(): void {
    this.tab.leavePage(this)
  }
}

/** A row's own part below its name and controls, across its whole width; returns what stops it and takes it off again. */
function below(row: Setting, build: (el: HTMLElement) => void, stop?: () => void): () => void {
  row.settingEl.addClass('mycel-setting-below')
  const el = row.settingEl.createDiv({ cls: 'mycel-setting-extra' })
  build(el)
  // Obsidian keeps the row and draws into it again: what it did not make would stay, once more each time.
  return () => {
    stop?.()
    el.remove()
    row.settingEl.removeClass('mycel-setting-below')
  }
}

/** Obsidian's group: rows in one card, under a heading or none. Rows go into what it returns. */
function group(containerEl: HTMLElement, heading?: string): HTMLElement {
  const made = new SettingGroup(containerEl)
  if (heading) made.setHeading(heading)
  return made.listEl
}

/**
 * The settings, drawn by Obsidian since 1.1.9 (its declarative settings, 1.13): an entry per page, its navigation, and the
 * rows of This device and All devices, which its search finds. The four other pages are drawn here (`PartPage`).
 */
export class MycelSettingTab extends PluginSettingTab {
  private screen: Screen = 'overview'
  /** The page of ours that is open; null on the overview, and on a page Obsidian draws. */
  private page: PartPage | null = null
  /** A row drawn last by Obsidian from our definitions: where the focus is asked about. */
  private lastRow: HTMLElement | null = null
  private username = ''
  private password = ''
  private repeat = ''
  private recoveryCode = ''
  private reveal = new PasswordReveal()
  private invite = ''
  private contactCode = ''
  /** What was typed into a contact's own field for their code, by account: kept while the tab is drawn again. */
  private readonly reconnectCodes = new Map<string, string>()
  private removing: string | null = null
  /** A backup server waiting for "Really disconnect?". */
  private disconnecting: string | null = null
  /** Backup servers asked for their state since the tab opened: asked once, not on every redraw. */
  private readonly backupsAsked = new Set<string>()
  /** Backup servers whose repository password is shown, until the tab closes. */
  private readonly passwordsShown = new Set<string>()
  /** Who has each of this account's shares, asked once while the settings are open (Shared), by room. */
  private readonly accessLoads = new Map<string, Promise<ShareAccess>>()
  /** The exclusions whose files are unfolded under This device, until the tab closes. */
  private readonly openExclusions = new Set<string>()
  /** The log shown under This device follows what is written while its row is there; this stops it. */
  private stopLogView: (() => void) | null = null
  private busy = false
  /** Between Obsidian opening the tab and closing it: only then is there anything to bring up to date. */
  private shown = false
  private refreshWaits = false

  /** What the configured server answered; undefined while asking. */
  private probe: ServerProbe | undefined = undefined
  /** The question to the server under way, 0 when none is; `probeRun` counts them, so a late answer is known as one. */
  private probing = 0
  private probeRun = 0
  private probeTimer: number | null = null
  private serverStatus: Setting | null = null
  private useServerButton: ButtonComponent | null = null
  /** Signing in and creating an account: usable only once the server answered properly. */
  private gated: Array<{ setDisabled(disabled: boolean): unknown }> = []

  constructor(
    app: App,
    private readonly plugin: MycelPlugin
  ) {
    super(app, plugin)
  }

  /** Asked for by Obsidian when the plugin loads (for its search), whenever the settings open here, and by `update`. */
  getSettingDefinitions(): SettingDefinitionItem[] {
    const settings = this.plugin.settings
    const signedIn = Boolean(settings.username)
    const about: SettingDefinitionRender = {
      name: signedIn ? `Signed in as ${settings.username}` : 'Not signed in',
      desc: `${signedIn ? `${this.plugin.statusLine()} · ` : ''}Mycel ${this.plugin.manifest.version}`,
      searchable: false,
      render: (row) => {
        this.lastRow = row.settingEl
        // Obsidian draws this row when the settings open here, and after every page: only the first is an opening.
        if (!this.shown) {
          this.shown = true
          window.setTimeout(() => this.opened(), 0)
        }
        if (!signedIn)
          row.addButton((button) =>
            button
              .setButtonText('Set up step by step…')
              .setCta()
              .onClick(() => this.plugin.openSetup())
          )
      }
    }
    const items: SettingDefinitionItem[] = [{ type: 'group', items: [about] }]
    const pages: SettingDefinitionPage[] = [
      this.part('account', 'Account', 'The server, the vault on it, and your account.', settings.deletedVault ? 'Vault deleted on the server' : '')
    ]
    if (signedIn) {
      const unconfirmed = this.plugin.contactsOpen() && this.plugin.contactList().some((contact) => this.plugin.contactUnconfirmed(contact.accountId))
      const backups = this.plugin.backupsOf()
      const held = backups?.servers().some((server) => backups.heldCopy(server.routeId)) ?? false
      pages.push(
        this.part('contacts', 'Contacts', 'The people you share notes with.', unconfirmed ? 'Not connected' : ''),
        this.part('shares', 'Shared', 'What you share, with whom, and what others share with you.', ''),
        this.part('backups', 'Backups', 'The Time Machine and your backup server.', held ? 'Waits for you' : '')
      )
    }
    const locked = this.plugin.vaultLockState() !== null
    pages.push({
      type: 'page',
      name: 'This device',
      desc: 'Applies on this device only: syncing, attachments, the log.',
      ...(locked ? { displayValue: 'Vault locked', status: 'warning' as const } : {}),
      items: this.deviceItems()
    })
    if (signedIn) {
      pages.push({
        type: 'page',
        name: 'All devices',
        desc: 'Belongs to your account: exclusions, history, the trash.',
        items: this.allDevicesItems()
      })
    }
    items.push({ type: 'group', items: pages })
    return items
  }

  /** The entry of a page of ours; `warns`: what needs a look there, in a word, or nothing. */
  private part(part: Part, name: string, desc: string, warns: string): SettingDefinitionPage {
    return { type: 'page', name, desc, page: () => new PartPage(this, part), ...(warns ? { displayValue: warns, status: 'warning' as const } : {}) }
  }

  /** The settings opened here: what the account says may have changed on another device while this one was not listening. */
  private opened(): void {
    if (!this.shown) return
    if (this.plugin.settings.username) void this.plugin.refreshAccount()
    if (this.plugin.settings.deletedVault) void this.plugin.checkDeleted()
    this.watchBackups()
  }

  drawPage(page: PartPage): void {
    this.page = page
    const { containerEl, rootEl } = page
    // Drawn again in place: whoever scrolled down stays there.
    const scrolled = rootEl.scrollTop
    containerEl.empty()
    this.gated = []
    this.serverStatus = null
    this.useServerButton = null
    // The fields are built anew; whether passwords show carries over.
    this.reveal = new PasswordReveal(this.reveal.revealed)
    const signedIn = Boolean(this.plugin.settings.username)
    if (signedIn) this.screen = 'overview'
    if (page.part === 'contacts') this.contactsSection(containerEl)
    else if (page.part === 'shares') this.sharesSection(containerEl)
    else if (page.part === 'backups') this.backupSection(containerEl)
    else {
      if (this.screen !== 'overview') this.accountForm(containerEl)
      else this.account(containerEl)
      if (!signedIn) {
        if (this.probe === undefined && this.probing === 0) void this.checkServer()
        else this.showProbe()
      }
    }
    rootEl.scrollTop = scrolled
  }

  /** Back to the overview, or the settings closed: a form half filled in is left, the passwords typed into it forgotten. */
  leavePage(page: PartPage): void {
    if (this.page !== page) return
    this.page = null
    this.screen = 'overview'
    this.removing = null
    this.disconnecting = null
    this.passwordsShown.clear()
    this.forgetPasswords()
    this.stopProbe()
  }

  /** Draws what is open again. Obsidian's `update` does it for the overview and its own pages, never for one of ours. */
  private redraw(): void {
    if (!this.shown) return
    this.update()
    if (this.page) this.drawPage(this.page)
    this.watchBackups()
  }

  /**
   * Every backup server asked once while the settings are open, whatever the
   * tab - its answer, and every run it finishes meanwhile, draws the tab
   * again. A decrypted copy the guard holds is then asked about over
   * everything: with backups at night, nobody saw the run that held it.
   */
  private watchBackups(): void {
    const backups = this.plugin.settings.username ? this.plugin.backupsOf() : null
    if (!backups) return
    for (const server of backups.servers()) {
      if (!this.backupsAsked.has(server.routeId)) {
        this.backupsAsked.add(server.routeId)
        void backups.ask(server.routeId)
        continue
      }
      if (this.plugin.openCopyWaits(server.routeId)) return
    }
  }

  /**
   * Shows what changed - on another device, or here outside the tab - if the
   * tab is open. Not while something typed here would be lost: rebuilding
   * takes the focus from the field, so it waits until the focus leaves it.
   * Not during a click being worked on either; that one rebuilds when done.
   */
  refresh(): void {
    if (!this.shown || this.busy) return
    // An open page lies beside the tab's own element, not in it.
    const open = this.page?.rootEl ?? this.lastRow?.closest('.vertical-tab-content') ?? this.containerEl
    const focused = open.ownerDocument.activeElement
    if (focused?.instanceOf(HTMLElement) && open.contains(focused) && (focused.tagName === 'INPUT' || focused.tagName === 'TEXTAREA')) {
      if (this.refreshWaits) return
      this.refreshWaits = true
      focused.addEventListener(
        'blur',
        () => {
          this.refreshWaits = false
          // After the field's own change was taken in.
          window.setTimeout(() => this.refresh(), 0)
        },
        { once: true }
      )
      return
    }
    this.redraw()
  }

  /**
   * The setup wizard closed or signed in. It may have changed the server's
   * address underneath the tab, so what the tab knew of the server is stale.
   */
  afterSetup(): void {
    if (!this.shown) return
    this.stopProbe()
    this.refresh()
  }

  hide(): void {
    this.shown = false
    this.lastRow = null
    this.accessLoads.clear()
    this.backupsAsked.clear()
    this.openExclusions.clear()
    if (this.page) this.leavePage(this.page)
  }

  /** The server is asked again every time the account's page opens: it may have come up meanwhile. */
  private stopProbe(): void {
    if (this.probeTimer !== null) window.clearTimeout(this.probeTimer)
    this.probeTimer = null
    // An answer still on its way is not this page's any more.
    this.probeRun += 1
    this.probing = 0
    this.probe = undefined
  }

  private async checkServer(): Promise<void> {
    const run = ++this.probeRun
    this.probing = run
    this.probe = undefined
    this.showProbe()
    const probe = await this.plugin.probeServer()
    if (run !== this.probeRun) return
    this.probing = 0
    const inviteFieldChanges = this.screen === 'create' && this.inviteNeeded(probe) !== this.inviteNeeded()
    this.probe = probe
    // Rebuilding would take the focus from whatever is being typed; only the
    // invite field appearing or going away needs it.
    if (inviteFieldChanges) this.redraw()
    else this.showProbe()
  }

  private scheduleCheck(): void {
    if (this.probeTimer !== null) window.clearTimeout(this.probeTimer)
    this.probe = undefined
    this.probing = ++this.probeRun
    this.showProbe()
    this.probeTimer = window.setTimeout(() => {
      this.probeTimer = null
      void this.checkServer()
    }, 700)
  }

  /**
   * Shown only once the server said it wants one. Until it answered the form
   * cannot be sent anyway, and a field that disappears again is noise.
   */
  private inviteNeeded(probe = this.probe): boolean {
    return probe?.state === 'ok' && probe.registration === 'invite'
  }

  private showProbe(): void {
    const probe = this.probe
    const changed = probe?.state === 'ok' && probe.changed
    for (const control of this.gated) control.setDisabled(this.busy || probe?.state !== 'ok' || changed)
    this.useServerButton?.buttonEl.classList.toggle('mycel-hidden', !changed)
    this.serverStatus?.setDesc(describeProbe(probe))
  }

  /** `button`: the one clicked, greyed out and spinning until the task is done. */
  private async run(task: () => Promise<void>, button?: BusyButton): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      await busy(button, task)
    } catch (error) {
      new Notice(`Mycel: ${error instanceof Error ? error.message : String(error)}`, 8_000)
    } finally {
      this.busy = false
      this.redraw()
    }
  }

  private go(screen: Screen): void {
    this.screen = screen
    this.forgetPasswords()
    this.redraw()
  }

  private serverStatusRow(containerEl: HTMLElement, name: string): void {
    this.serverStatus = new Setting(containerEl)
      .setName(name)
      .addButton((button) => {
        // Shown only for a server whose id changed; the person decides, nothing is assumed.
        this.useServerButton = button
        button.buttonEl.classList.add('mycel-hidden')
        destructive(button.setButtonText('Use this server')).onClick(
          () =>
            void busy(button, async () => {
              this.plugin.useNewServer()
              await this.checkServer()
            })
        )
      })
      .addButton((button) => button.setButtonText('Check again').onClick(() => void busy(button, () => this.checkServer())))
  }

  /**
   * A vault deleted on the server, offered back at the top of the Account tab until its data is gone - through every
   * sign-in and sign-out meanwhile (the user, 2026-12-01: once its window was closed, nothing led back to it).
   */
  private deletedCard(containerEl: HTMLElement): void {
    const state = this.plugin.settings.deletedVault
    if (!state) return
    const name = state.name || 'A vault'
    const story = deletedStory(state, false)
    // Kept through a change of server too: without the address it read as the server this device uses now (1.0.13).
    const elsewhere = state.serverUrl !== this.plugin.settings.serverUrl
    const card = containerEl.createDiv({ cls: 'mycel-deleted-card' })
    card.createDiv({ cls: 'mycel-deleted-title', text: `"${name}" was deleted on the server` })
    if (elsewhere) card.createEl('p', { text: `On ${state.serverUrl} - not the server this device uses now.` })
    card.createEl('p', { text: `${story.who} ${story.left}` })
    if (story.restorable && !state.token) {
      card.createEl('p', { text: `This device's session of ${state.username} has ended: sign in as ${state.username} to take it back.` })
    }
    const actions = new Setting(card).setDesc(
      state.dormant
        ? `Or sign in below: as ${state.username} with another vault name, or as another account. This card stays, whatever you sign in to, until the vault's data is gone.`
        : story.restorable
          ? elsewhere
            ? `Taken back, it syncs again on the devices of ${state.username} that synced it. This one goes on with the server it uses now; to sync the vault here again, set the server URL back to ${state.serverUrl} and sign in as ${state.username} with "${name}" as the vault on the server.`
            : `Taken back, it syncs again on the devices of ${state.username} that synced it. This one goes on as it is; to sync it here, sign in as ${state.username} with "${name}" as the vault on the server.`
          : ''
    )
    if (story.restorable && state.token) {
      actions.addButton((button) =>
        button
          .setButtonText('Take it back')
          .setCta()
          .onClick(() => void this.run(() => this.plugin.takeDeletedBack(), button))
      )
    }
    // The window says what uploading anew means before anything is made.
    if (state.dormant) actions.addButton((button) => button.setButtonText('Upload anew…').onClick(() => this.plugin.showDeleted()))
  }

  private account(containerEl: HTMLElement): void {
    const settings = this.plugin.settings
    this.deletedCard(containerEl)
    const rows = group(containerEl)
    if (!settings.username) {
      new Setting(rows)
        .setName('Set up step by step')
        .setDesc('A short guide: how Mycel works, then this device connected to your server - the address, your account, the vault.')
        .addButton((button) => button.setButtonText('Open the guide…').onClick(() => this.plugin.openSetup()))
    }
    new Setting(rows)
      .setName('Server URL')
      .setDesc('WebSocket endpoint of your Mycel server, e.g. wss://notes.example.com')
      .addText((text) =>
        text
          .setPlaceholder('ws://localhost:1234')
          .setValue(settings.serverUrl)
          .setDisabled(Boolean(settings.username))
          .onChange(async (value) => {
            settings.serverUrl = value.trim()
            await this.plugin.saveSettings()
            this.scheduleCheck()
          })
      )

    const vaultName = new Setting(rows)
      .setName('Vault on the server')
      .setDesc(
        `Devices that name the same vault sync with each other. Empty means "${this.app.vault.getName()}". Changing it switches this vault to another one.`
      )
      .addText((text) =>
        text
          .setPlaceholder(this.app.vault.getName())
          .setValue(settings.vaultName)
          .onChange(async (value) => {
            settings.vaultName = value.trim()
            await this.plugin.saveSettings()
          })
      )
    if (settings.username) {
      vaultName.addButton((button) => button.setButtonText('Switch').onClick(() => void this.run(() => this.plugin.restartSync(), button)))
    }

    if (settings.username) {
      const account = group(containerEl, 'Your account')
      new Setting(account)
        .setName(`Signed in as ${settings.username}`)
        .setDesc(this.plugin.statusLine())
        .addButton((button) => button.setButtonText('Change password').onClick(() => this.plugin.openPasswordChange()))
        .addButton((button) => destructive(button.setButtonText('Sign out')).onClick(() => void this.run(() => this.plugin.signOut(), button)))
      this.totpRow(account)
      new Setting(account)
        .setName('Replace all keys')
        .setDesc(
          'If someone may have your password or one of your devices: a new password and new keys for everything, and your vaults written anew under them on the server. Your contacts confirm you again with a new friend code.'
        )
        .addButton((button) => destructive(button.setButtonText('Replace all keys…')).onClick(() => this.plugin.openReplaceKeys()))
      const ids = this.plugin.ids()
      if (ids) {
        // The server knows no names; these are what it knows, and what the
        // admin's `mycel user list` shows.
        new Setting(account)
          .setName('Account ID')
          .setDesc(ids.account)
          .addButton((button) => button.setButtonText('Copy').onClick(() => void navigator.clipboard.writeText(ids.account)))
      }
      this.recoveryCard(containerEl)
      return
    }

    this.serverStatusRow(rows, 'Server')
    new Setting(rows)
      .setName('Your account')
      .setDesc('Sign in with the name and password of an existing account, or create a new one on this server.')
      .addButton((button) =>
        button
          .setButtonText('Sign in…')
          .setCta()
          .onClick(() => this.go('sign-in'))
      )
      .addButton((button) => button.setButtonText('Create account…').onClick(() => this.go('create')))
  }

  /** A card of its own, a row for each thing to do: three buttons in one row stood in a heap (the user, 2026-12-24). */
  private recoveryCard(containerEl: HTMLElement): void {
    const recovery = this.plugin.recoveryState()
    if (!recovery) return
    const card = group(containerEl, 'Recovery code')
    if (recovery.state === 'none') {
      new Setting(card)
        .setName('No recovery code')
        .setDesc(
          'Without one, a forgotten password means losing access to this account: your notes stay on your devices, but they no longer sync.'
        )
        .addButton((button) =>
          button
            .setButtonText('Make one…')
            .setCta()
            .onClick(() => this.plugin.openMakeRecoveryCode())
        )
      return
    }
    new Setting(card)
      .setName(`Made on ${new Date(recovery.createdAt).toLocaleDateString()}`)
      .setDesc('It opens this account on its own if you forget your password or name - keep it apart from both. A new one replaces it.')
      .addButton((button) => button.setButtonText('Make a new one…').onClick(() => this.plugin.openMakeRecoveryCode()))
    new Setting(card)
      .setName('Check your code')
      .setDesc('Whether the code you kept is the right one. Checking does not use it up.')
      .addButton((button) => button.setButtonText('Check…').onClick(() => this.plugin.openCheckRecoveryCode()))
    new Setting(card)
      .setName('Delete the recovery code')
      .setDesc('Without one, a forgotten password means losing access to this account.')
      .addButton((button) => destructive(button.setButtonText('Delete…')).onClick(() => this.plugin.openDeleteRecoveryCode()))
  }

  private totpRow(containerEl: HTMLElement): void {
    const state = this.plugin.totpState()
    if (!state) return
    const row = new Setting(containerEl).setName('Two-factor sign-in')
    if (state === 'off') {
      row
        .setDesc(
          'Off. When on, signing in on a device also asks for a code from an authenticator app on your phone. It guards the sign-in only: your notes are encrypted with your password either way.'
        )
        .addButton((button) => button.setButtonText('Turn on…').onClick(() => this.plugin.openTotpSetup()))
      return
    }
    row
      .setDesc(
        'On. Signing in on a device asks for a code from your authenticator app. Lost your phone? On a device still signed in, your password turns it off; elsewhere, your recovery code gets you in without one.'
      )
      .addButton((button) => destructive(button.setButtonText('Turn off…')).onClick(() => this.plugin.openTotpOff()))
  }

  /** The screen for signing in, creating an account, or recovering one. */
  private accountForm(containerEl: HTMLElement): void {
    const headings: Record<Exclude<Screen, 'overview'>, string> = {
      'sign-in': 'Sign in',
      create: 'Create an account',
      recover: 'Recover your account'
    }
    new Setting(containerEl)
      .setName(headings[this.screen === 'overview' ? 'sign-in' : this.screen])
      .setHeading()
      .addExtraButton((button) =>
        button
          .setIcon('arrow-left')
          .setTooltip('Back')
          .onClick(() => this.go(this.screen === 'recover' ? 'sign-in' : 'overview'))
      )
    const rows = group(containerEl)
    this.serverStatusRow(rows, this.plugin.settings.serverUrl || 'Server')
    if (this.screen === 'create') this.createForm(rows)
    else if (this.screen === 'recover') this.recoverForm(rows)
    else this.signInForm(rows)
  }

  private recoverForm(containerEl: HTMLElement): void {
    new Setting(containerEl).setDesc(
      'Your recovery code opens your account on its own. Choose the name and password to sign in with from now on - your old name, or a new one. Your other devices sign in again with them.'
    )
    new Setting(containerEl).setName('Recovery code').addText((text) => {
      text
        .setPlaceholder('XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX')
        .setValue(this.recoveryCode)
        .onChange((value) => {
          this.recoveryCode = value.trim()
        })
      text.inputEl.addClass('mycel-code')
      this.gated.push(text)
    })
    this.nameField(containerEl)
    this.passwordField(containerEl, 'New password', 'Never leaves this device.', this.password, (value) => {
      this.password = value
    })
    this.passwordField(containerEl, 'New password again', '', this.repeat, (value) => {
      this.repeat = value
    })
    new Setting(containerEl).setDesc('Or let this device make one: 20 random characters. Keep it in a password manager.').addButton((button) => {
      button.setButtonText('Generate').onClick(() => {
        const generated = generatePassword()
        this.password = generated
        this.repeat = generated
        this.reveal.set(true)
        this.redraw()
      })
      this.gated.push(button)
    })
    new Setting(containerEl).addButton((button) => {
      button
        .setButtonText('Recover')
        .setCta()
        .onClick(
          () =>
            void this.run(async () => {
              await this.plugin.recoverAccount(this.recoveryCode, this.username, this.password, this.repeat)
              this.forgetPasswords()
              this.screen = 'overview'
            }, button)
        )
      this.gated.push(button)
    })
  }

  private passwordField(containerEl: HTMLElement, name: string, desc: string, value: string, set: (value: string) => void): void {
    const setting = new Setting(containerEl).setName(name)
    setting.addText((text) => {
      text.setValue(value).onChange(set)
      this.gated.push(text)
      this.reveal.attach(setting, text.inputEl)
    })
    if (desc) setting.setDesc(desc)
  }

  private nameField(containerEl: HTMLElement): void {
    new Setting(containerEl).setName('Name').addText((text) => {
      text.setValue(this.username).onChange((value) => {
        this.username = value.trim()
      })
      this.gated.push(text)
    })
  }

  private forgetPasswords(): void {
    this.password = ''
    this.repeat = ''
    this.recoveryCode = ''
    this.reveal.set(false)
  }

  private signInForm(containerEl: HTMLElement): void {
    this.nameField(containerEl)
    this.passwordField(containerEl, 'Password', 'Never leaves this device.', this.password, (value) => {
      this.password = value
    })
    new Setting(containerEl)
      .addButton((button) => {
        button
          .setButtonText('Sign in')
          .setCta()
          .onClick(
            () =>
              void this.run(async () => {
                await this.plugin.signIn(this.username, this.password)
                this.forgetPasswords()
                this.screen = 'overview'
              }, button)
          )
        this.gated.push(button)
      })
      .addButton((button) => button.setButtonText('No account yet? Create one').onClick(() => this.go('create')))
    new Setting(containerEl)
      .setDesc('Forgot your password or name? Your recovery code gets you back in.')
      .addButton((button) => button.setButtonText('Use a recovery code…').onClick(() => this.go('recover')))
  }

  private createForm(containerEl: HTMLElement): void {
    this.nameField(containerEl)
    this.passwordField(
      containerEl,
      'Password',
      'Never leaves this device. The recovery code you get next is the only other way into your account.',
      this.password,
      (value) => {
        this.password = value
      }
    )
    this.passwordField(containerEl, 'Password again', '', this.repeat, (value) => {
      this.repeat = value
    })
    new Setting(containerEl).setDesc('Or let this device make one: 20 random characters. Keep it in a password manager.').addButton((button) => {
      button.setButtonText('Generate').onClick(() => {
        const generated = generatePassword()
        this.password = generated
        this.repeat = generated
        // Shown, so it can go into a password manager; the eye hides it again.
        this.reveal.set(true)
        this.redraw()
      })
      this.gated.push(button)
    })

    if (this.inviteNeeded()) {
      new Setting(containerEl)
        .setName('Invite code')
        .setDesc('This server creates accounts only with a code from its admin (mycel invite).')
        .addText((text) => {
          text.setValue(this.invite).onChange((value) => {
            this.invite = value.trim()
          })
          this.gated.push(text)
        })
    }

    new Setting(containerEl)
      .addButton((button) => {
        button
          .setButtonText('Create account')
          .setCta()
          .onClick(
            () =>
              void this.run(async () => {
                // A code typed for another server that wanted one would be checked, and refused, by one that does not.
                await this.plugin.createAccount(this.username, this.password, this.repeat, this.inviteNeeded() ? this.invite : '')
                this.forgetPasswords()
                this.screen = 'overview'
              }, button)
          )
        this.gated.push(button)
      })
      .addButton((button) => button.setButtonText('I already have an account').onClick(() => this.go('sign-in')))
  }

  /**
   * Everything shared in this vault in one place (1.0.18): this account's notes and folders with who has them - people
   * and links -, then what others share with it. Who has what is asked of the server once while the settings are open,
   * and again for a share whose access window was closed.
   */
  private sharesSection(containerEl: HTMLElement): void {
    const overview = this.plugin.sharedOverview()
    if (!overview) {
      new Setting(group(containerEl)).setDesc('Shares are shown while this vault syncs.')
      return
    }
    const nameOf = (account: string): string => this.plugin.contactName(account)
    const mine = group(containerEl, 'Shared by you')
    new Setting(mine).setDesc(
      'Your notes and folders that others have, through you sharing them with a contact or through a link. Access… changes what someone may do or removes them, and copies or revokes a link.'
    )
    if (overview.mine.length === 0) new Setting(mine).setDesc('Nothing of yours is shared.')
    for (const item of overview.mine) {
      const row = this.sharedRow(mine, item)
      row.setDesc('Asking the server who has it…')
      // Never return the row from here: a Setting has a `then` of its own, so the promise took it for one and resolved
      // it with itself, forever - Obsidian froze (1.0.18; `npm run lint:thenables`).
      this.accessOf(item).then(
        (access) => {
          row.setDesc(describeAccess(access, nameOf))
        },
        (error: unknown) => {
          log.warn(`${item.path}: listing who has it failed`, error)
          row.setDesc('Could not ask the server who has it.')
        }
      )
    }

    const theirs = group(containerEl, 'Shared with you')
    if (overview.theirs.length === 0) new Setting(theirs).setDesc('Nothing anyone shares with you is in this vault.')
    for (const item of overview.theirs) this.sharedRow(theirs, item).setDesc(describeSharedWithMe(item, nameOf))
    new Setting(theirs)
      .setName('Not added yet')
      .setDesc('Notes and folders shared with you that are in none of your vaults yet: with more than one vault, you choose where each goes.')
      .addButton((button) => button.setButtonText('Show…').onClick(() => this.plugin.openIncoming()))
  }

  /** A shared note or folder: its path, *Open* for a note, *Access…* for both. */
  private sharedRow(containerEl: HTMLElement, item: SharedItem): Setting {
    const row = new Setting(containerEl).setName(item.kind === 'folder' ? `${item.path}/` : item.path.replace(/\.md$/i, ''))
    if (item.kind === 'note') row.addButton((button) => button.setButtonText('Open').onClick(() => this.plugin.openSharedNote(item)))
    row.addButton((button) =>
      button.setButtonText('Access…').onClick(() =>
        this.plugin.manageShare(item, () => {
          // What the window changed: asked anew.
          this.accessLoads.delete(`${item.kind}:${item.id}`)
          this.refresh()
        })
      )
    )
    return row
  }

  private accessOf(item: SharedItem): Promise<ShareAccess> {
    const key = `${item.kind}:${item.id}`
    let load = this.accessLoads.get(key)
    if (!load) {
      load = this.plugin.accessOf(item)
      this.accessLoads.set(key, load)
      // A failure is asked again when the tab is drawn next.
      load.catch(() => this.accessLoads.delete(key))
    }
    return load
  }

  private contactsSection(containerEl: HTMLElement): void {
    if (!this.plugin.settings.username) return
    // They live in the account's settings, which only a running sync holds: written meanwhile, a contact was lost.
    if (!this.plugin.contactsOpen()) {
      new Setting(group(containerEl)).setDesc('Contacts are shown while this vault syncs.')
      return
    }
    const add = group(containerEl)
    new Setting(add).setDesc(
      'You share notes with contacts only. The server never learns their names: those travel encrypted between your devices and theirs.'
    )
    new Setting(add)
      .setName('Invite someone')
      .setDesc(
        'Creates a code for one person. Whoever enters it becomes your contact, without you having to confirm. A code works once, for seven days - send it any way but through this server.'
      )
      .addButton((button) =>
        button
          .setButtonText('Create a code')
          .setCta()
          .onClick(
            () =>
              void this.run(async () => {
                const code = await this.plugin.createContactCode()
                await navigator.clipboard.writeText(code).catch(() => undefined)
                new Notice('Code created and copied.')
              }, button)
          )
      )
    const codes = add.createDiv({ cls: 'mycel-open-codes' })
    void this.plugin.contactCodes().then((open) => this.renderCodes(codes, open))

    new Setting(add)
      .setName('Add a contact')
      .setDesc('Enter the code someone gave you.')
      .addText((text) =>
        text
          .setPlaceholder('XXXXX-XXXXX-…')
          .setValue(this.contactCode)
          .onChange((value) => {
            this.contactCode = value
          })
      )
      .addButton((button) =>
        button.setButtonText('Add').onClick(
          () =>
            void this.run(async () => {
              const redeemed = await this.redeemAsking(this.contactCode)
              if (!redeemed) return
              this.contactCode = ''
              new Notice(
                redeemed.again
                  ? `You and ${this.plugin.contactName(redeemed.accountId)} are connected again; everything you share syncs once their device has answered.`
                  : 'Added. Their name appears once one of their devices answers.'
              )
            }, button)
        )
      )

    const contacts = this.plugin.contactList()
    const list = contacts.length > 0 ? group(containerEl, 'Your contacts') : containerEl
    for (const contact of contacts) {
      const confirming = this.removing === contact.accountId
      const own = contact.localName && contact.name && contact.localName !== contact.name ? ` · calls themselves ${contact.name}` : ''
      // Listed as ever, the contact looked connected while nothing between the two synced (the device run of 2026-12-04);
      // and the contact, why and what to do are one card: in rows of their own they read as two things (0.9.43).
      const unconfirmed = this.plugin.contactUnconfirmed(contact.accountId)
      const parent = unconfirmed ? list.createDiv({ cls: 'mycel-contact-card' }) : list
      new Setting(parent)
        .setName(contact.localName || contact.name || 'Waiting for their device to answer…')
        .setDesc(`${contact.accountId}${own}`)
        .addText((text) =>
          text
            .setPlaceholder('Your name for them')
            .setValue(contact.localName ?? '')
            .onChange((value) => this.plugin.renameContact(contact.accountId, value))
        )
        .addButton((button) =>
          destructive(button.setButtonText(confirming ? 'Really remove?' : 'Remove')).onClick(() => {
            if (!confirming) {
              this.removing = contact.accountId
              this.redraw()
              return
            }
            this.removing = null
            // Ends every share between the two first; each keeps what they have.
            void this.run(() => this.plugin.removeContact(contact.accountId), button)
          })
        )
      if (unconfirmed) this.reconnectRows(parent, contact, unconfirmed)
    }
  }

  /**
   * In the card of a contact nothing syncs with until a new friend code (0.9.41): why, a code made for them, and a field
   * of its own for theirs (0.9.42, the user: the field for new contacts read as making a second one). It takes only their code.
   */
  private reconnectRows(card: HTMLElement, contact: Contact, unconfirmed: 'theirs' | 'ours'): void {
    const who = contact.localName || contact.name || 'this contact'
    const Who = who.charAt(0).toUpperCase() + who.slice(1)
    const why = unconfirmed === 'theirs' ? `${Who} replaced all their keys.` : `You replaced all your keys, and ${who} still knows the ones before.`
    card.createEl('p', {
      cls: 'mycel-contact-warning',
      text: `Not connected. ${why} Nothing you share with each other syncs - either way - until a new friend code goes between you. This entry stays, your name for them too.`
    })
    new Setting(card)
      .setName(`Send ${who} a code`)
      .setDesc('Made for them, and copied.')
      .addButton((button) =>
        button
          .setButtonText('New friend code')
          .setCta()
          .onClick(
            () =>
              void this.run(async () => {
                const code = await this.plugin.createContactCode(contact.accountId)
                await navigator.clipboard.writeText(code).catch(() => undefined)
                new Notice(
                  `A code for ${who} is created and copied - send it to them. Once they enter it, you are connected again and everything you share syncs.`
                )
              }, button)
          )
      )
    new Setting(card)
      .setName(`Or enter the one ${who} sends you`)
      .setDesc('Only their code is taken here.')
      .addText((text) =>
        text
          .setPlaceholder('Their code')
          .setValue(this.reconnectCodes.get(contact.accountId) ?? '')
          .onChange((value) => {
            this.reconnectCodes.set(contact.accountId, value)
          })
      )
      .addButton((button) =>
        button.setButtonText('Connect').onClick(
          () =>
            void this.run(async () => {
              const code = (this.reconnectCodes.get(contact.accountId) ?? '').trim()
              if (!code) throw new Error(`Enter the code ${who} sent you first.`)
              if (!(await this.redeemAsking(code, contact.accountId))) return
              this.reconnectCodes.delete(contact.accountId)
              new Notice(`You and ${who} are connected again; everything you share syncs once their device has answered.`)
            }, button)
        )
      )
  }

  /**
   * Redeems a code; one with other keys for a contact who, as far as this device knows, did not replace theirs is taken
   * only once the person says it came from them (0.9.45). Null when they did not.
   */
  private async redeemAsking(code: string, from?: string): Promise<{ accountId: string; again: boolean } | null> {
    try {
      return await this.plugin.redeemContactCode(code, from)
    } catch (error) {
      if (!(error instanceof NewKeysError)) throw error
      const take = await new Promise<boolean>((resolve) => new NewKeysModal(this.app, error.contactName, resolve).open())
      return take ? this.plugin.redeemContactCode(code, from, true) : null
    }
  }

  /** Every code handed out and not redeemed yet, on whichever device it was made. */
  private renderCodes(containerEl: HTMLElement, codes: OpenCode[]): void {
    containerEl.empty()
    for (const open of codes) {
      const setting = new Setting(containerEl)
        .setName(open.code)
        .setDesc(
          `Not redeemed yet${open.for ? ` · for ${this.plugin.contactName(open.for)}, to connect again` : ''} · valid until ${new Date(open.expiresAt).toLocaleString()}`
        )
        .addExtraButton((button) =>
          button
            .setIcon('copy')
            .setTooltip('Copy')
            .onClick(() => {
              void navigator.clipboard.writeText(open.code)
              new Notice('Copied.')
            })
        )
        .addExtraButton((button) =>
          button
            .setIcon('trash')
            .setTooltip('Delete: nobody can redeem it any more')
            .onClick(() => void this.run(() => this.plugin.revokeContactCode(open.codeId), button))
        )
      setting.nameEl.addClass('mycel-code')
    }
  }

  private backupSection(containerEl: HTMLElement): void {
    if (!this.plugin.settings.username) return
    new Setting(group(containerEl))
      .setName('Time Machine')
      .setDesc(
        'The vault as it was at any moment its history reaches (Keep history for, under All devices), and further back from the backups if you like - looked at first, taken over only when you apply it, after a fresh backup. A folder or a note alone: in its menu. Applying can be undone.'
      )
      .addButton((button) =>
        button
          .setButtonText('Open the Time Machine')
          .setCta()
          .onClick(() => void this.plugin.openTimeMachine({ kind: 'vault' }))
      )
    const backups = this.plugin.backupsOf()
    if (!backups) {
      new Setting(group(containerEl)).setDesc('Backups are set up while this vault syncs.')
      return
    }
    const servers = backups.servers()
    for (const server of servers) this.backupServerRows(group(containerEl, 'Your backup server'), backups, server.routeId)
    const connect = group(containerEl, servers.length === 0 ? 'Your backup server' : undefined)
    new Setting(connect).setDesc(
      'A backup server of your own pulls this vault, decrypts it in its memory and keeps it in a restic repository - every backup, for as long as you choose. These settings apply on all your devices.'
    )
    if (servers.length === 0) {
      new Setting(connect)
        .setName('Connect a backup server')
        .setDesc(
          "With an invitation from its operator. It runs on a computer of yours or someone's you trust, with Docker - see the Mycel documentation."
        )
        .addButton((button) => button.setButtonText('Connect…').onClick(() => this.plugin.openBackupConnect()))
    } else {
      new Setting(connect)
        .setName('Another backup server')
        .setDesc('A vault has one backup server. Connecting another replaces this one; its backups stay where they are.')
        .addButton((button) => button.setButtonText('Replace…').onClick(() => this.plugin.openBackupConnect()))
    }
  }

  private backupServerRows(containerEl: HTMLElement, backups: Backups, routeId: string): void {
    const view = backups.view(routeId)
    if (!view) return
    const status = view.status
    const last = status?.runs[0]
    const confirming = this.disconnecting === routeId
    // Its key ended: a new one over the pairing, with the password.
    const needsKey = last?.accessEnded === true || /connect it again/.test(view.error ?? '')
    // It lost the vault: only a new invitation pairs it again.
    const lost = NO_LONGER_HAS_VAULT.test(view.error ?? '')
    const head = new Setting(containerEl).setName(view.setting.label).setDesc(describeBackupServer(view.error, status))
    if (needsKey && !lost) {
      head.addButton((button) =>
        button
          .setButtonText('Connect again…')
          .setCta()
          .onClick(() => this.plugin.openBackupConnect({ routeId, label: view.setting.label }))
      )
    }
    if (lost) {
      head.addButton((button) => destructive(button.setButtonText('Remove')).onClick(() => void this.run(() => backups.forget(routeId), button)))
    }
    head
      .addButton((button) =>
        button
          .setButtonText('Back up now')
          .setDisabled(Boolean(view.error) || status?.running === true || !view.task)
          .onClick(
            () =>
              void this.run(async () => {
                await backups.runNow(routeId)
                new Notice(`Mycel: ${view.setting.label} is backing up the vault.`)
              }, button)
          )
      )
      .addButton((button) =>
        destructive(button.setButtonText(confirming ? 'Really disconnect?' : 'Disconnect')).onClick(() => {
          if (!confirming) {
            this.disconnecting = routeId
            this.redraw()
            return
          }
          this.disconnecting = null
          void this.run(() => backups.disconnect(routeId), button)
        })
      )
      .settingEl.addClass('mycel-backup-server')

    new Setting(containerEl)
      .setName('Connection')
      .setDesc(describeReach(view.reach, when))
      .addButton((button) =>
        button.setButtonText('Check reachability').onClick(
          () =>
            void this.run(async () => {
              await backups.checkReach(routeId)
            }, button)
        )
      )

    const task = view.task
    if (!task) {
      new Setting(containerEl)
        .setName('Back up this vault')
        .setDesc('Nothing is backed up yet: say where the repository lies, and whether a decrypted copy is kept too.')
        .addButton((button) =>
          button
            .setButtonText('Set up…')
            .setCta()
            .onClick(() => void this.run(() => this.plugin.openBackupTask(routeId), button))
        )
    } else {
      this.scheduleRow(containerEl, backups, routeId, task, status)
      const repository = new Setting(containerEl)
        .setName(`Repository: ${describeRepository(task, status?.folders.encrypted ?? null)}`)
        .setDesc(describeRepositoryState(task, last?.destinations[0], status))
      // Shown rather than copied: a clipboard history, or one synced across devices, would keep it.
      const shown = this.passwordsShown.has(routeId)
      repository.addExtraButton((button) =>
        button
          .setIcon(shown ? 'eye-off' : 'eye')
          .setTooltip(shown ? 'Hide the repository password' : 'Show the repository password')
          .onClick(() => {
            if (shown) this.passwordsShown.delete(routeId)
            else this.passwordsShown.add(routeId)
            this.redraw()
          })
      )
      repository.addExtraButton((button) =>
        button
          .setIcon('pencil')
          .setTooltip('Change how long backups are kept, the credentials, the decrypted copy')
          .onClick(() => void this.plugin.openBackupTask(routeId, task))
      )
      repository.addExtraButton((button) =>
        button
          .setIcon('trash')
          .setTooltip('Remove: no more backups. The repository and the decrypted copy stay where they are.')
          .onClick(() => void this.run(() => backups.removeTask(routeId), button))
      )
      if (shown) {
        const row = new Setting(containerEl)
          .setName('Repository password')
          .setDesc('Write it down, or keep it in a password manager: without it nobody can read the repository, not even you.')
        row.controlEl.createEl('code', { cls: 'mycel-code', text: task.password })
      }
      if (task.decrypted) {
        new Setting(containerEl)
          .setName(`Decrypted copy: on the backup server${status ? `, ${status.folders.decrypted}` : ''}`)
          .setDesc(describeCopy(task, last?.trusted))
      }
      checksCard(containerEl, status?.checks, task, when, (checkPercent) => void this.run(() => backups.updateTask(routeId, { checkPercent })))
    }

    if (backups.following(routeId)) {
      new Setting(containerEl)
        .setName(last?.trusted?.held ? 'The decrypted copy follows the vault' : 'Confirmed')
        .setDesc('Backing up once more - as long as a backup takes. A notice says when it is done.')
        .settingEl.addClass('mycel-copy-waits')
    } else if (backups.heldCopy(routeId)) {
      const copy = Boolean(last?.trusted?.held)
      const row = new Setting(containerEl)
        .setName(copy ? 'The decrypted copy waits' : 'Every backup is kept')
        .setDesc(
          `${last?.trusted?.held ?? last?.retention?.held ?? ''}. If that was on purpose, ${copy ? 'let it follow' : 'confirm'}; if not, find out first - the server may have lost data.`
        )
        .addButton((button) => destructive(button.setButtonText('Decide…')).onClick(() => this.plugin.openCopyWaits(routeId, true)))
      row.settingEl.addClass('mycel-copy-waits')
    }
    for (const problem of status?.problems ?? []) {
      new Setting(containerEl).setName(status?.ready ? 'Note' : 'Not carried out').setDesc(problem)
    }
  }

  /**
   * When the backup server backs up on its own: every so many hours, or at a
   * time of day on the days chosen - by this device's time zone. A day button
   * is saved a moment after the last click, so a few clicks in a row are one
   * change, not one each.
   */
  private scheduleRow(containerEl: HTMLElement, backups: Backups, routeId: string, task: BackupTaskSetting, status: BackupVaultStatus | null): void {
    const choice = scheduleChoice(task)
    const set = (schedule: { everyHours: number; at?: BackupAt }): void =>
      void this.run(() => backups.setSchedule(routeId, schedule.everyHours, schedule.at))
    // A time of day; all seven days are every day, and need no list.
    const timed = (days: number[], minutes: number): { everyHours: number; at: BackupAt } => {
      const at: BackupAt = { minutes, zone: deviceZone() }
      if (days.length < 7) at.weekdays = [...days].sort((a, b) => a - b)
      return { everyHours: scheduleHours({ everyHours: 0, at }), at }
    }
    const row = new Setting(containerEl).setName('Backs up').setDesc(describeSchedule(task, status))
    row.addDropdown((dropdown) => {
      dropdown.addOption('days', 'On these days')
      dropdown.addOption('every-6', 'Every 6 hours')
      dropdown.addOption('every-1', 'Every hour')
      dropdown.addOption('manual', 'Only when started here')
      if (choice === 'custom') dropdown.addOption('custom', `Every ${task.everyHours} hours`)
      dropdown.setValue(choice).onChange((value) => {
        if (value === 'manual') set({ everyHours: 0 })
        else if (value === 'every-1') set({ everyHours: 1 })
        else if (value === 'every-6') set({ everyHours: 6 })
        else if (value === 'days') set(timed(scheduleDays({}), defaultSchedule().at.minutes))
      })
    })
    if (!task.at) return

    const minutes = task.at.minutes
    const chosen = new Set(scheduleDays(task.at))
    const days = new Setting(containerEl)
    days.settingEl.addClass('mycel-schedule')
    const buttons = days.infoEl.createDiv({ cls: 'mycel-days', attr: { role: 'group', 'aria-label': 'Days' } })
    let saving: number | null = null
    for (const day of WEEK_FROM_MONDAY) {
      const button = buttons.createEl('button', { cls: 'mycel-day', text: DAY_SHORT[day], attr: { type: 'button', title: DAY_NAMES[day] ?? '' } })
      const show = (): void => {
        button.toggleClass('is-active', chosen.has(day))
        button.setAttr('aria-pressed', String(chosen.has(day)))
      }
      show()
      button.addEventListener('click', () => {
        // One day stays: a schedule of no days is "only when started here", which the dropdown says.
        if (chosen.has(day) && chosen.size === 1) return
        if (chosen.has(day)) chosen.delete(day)
        else chosen.add(day)
        show()
        if (saving !== null) window.clearTimeout(saving)
        saving = window.setTimeout(() => {
          saving = null
          set(timed(Array.from(chosen), minutes))
        }, 800)
      })
    }

    days.controlEl.addClass('mycel-time')
    days.controlEl.createSpan({ cls: 'mycel-time-word', text: 'at' })
    days.addDropdown((hour) => {
      for (let value = 0; value < 24; value += 1) hour.addOption(String(value), String(value).padStart(2, '0'))
      hour.setValue(String(Math.floor(minutes / 60))).onChange((value) => set(timed(Array.from(chosen), Number(value) * 60 + (minutes % 60))))
      hour.selectEl.setAttr('aria-label', 'Hour')
    })
    days.controlEl.createSpan({ cls: 'mycel-time-word', text: ':' })
    days.addDropdown((minute) => {
      const options = new Set([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, minutes % 60])
      for (const value of Array.from(options).sort((a, b) => a - b)) minute.addOption(String(value), String(value).padStart(2, '0'))
      minute.setValue(String(minutes % 60)).onChange((value) => set(timed(Array.from(chosen), Math.floor(minutes / 60) * 60 + Number(value))))
      minute.selectEl.setAttr('aria-label', 'Minute')
    })
  }

  /**
   * The log of today and yesterday, the newest entry on top, in a box of its own that scrolls (the user: copying it
   * somewhere to read it every time was in the way). Entries written while it is open come in at the top; whoever
   * scrolled down to read keeps their place.
   */
  private logView(containerEl: HTMLElement): void {
    const view = containerEl.createDiv({ cls: 'mycel-log-view', attr: { tabindex: '0', 'aria-label': 'Log, newest first' } })
    const placeholder = view.createDiv({ cls: 'mycel-log-empty', text: 'Reading the log…' })
    const render = (entry: string): HTMLElement => {
      const level = /^\S+ (ERROR|WARN|DEBUG)/.exec(entry)?.[1]?.toLowerCase() ?? 'info'
      return createDiv({ cls: `mycel-log-entry mycel-log-${level}`, text: entry })
    }
    const add = (entry: string): void => {
      placeholder.remove()
      const kept = view.scrollTop > 0
      const before = view.scrollHeight
      view.prepend(render(entry))
      if (kept) view.scrollTop += view.scrollHeight - before
      while (view.childElementCount > LOG_VIEW_ENTRIES) view.lastElementChild?.remove()
    }
    // Listening before reading: what is written meanwhile is held, and left out where the read has it already.
    const meanwhile: string[] = []
    let read = false
    const stop = log.onEntry((entry) => {
      if (read) add(entry)
      else meanwhile.push(entry)
    })
    this.stopLogView = stop
    void log
      .recent(LOG_VIEW_CHARS)
      .then((text) => {
        if (this.stopLogView !== stop) return
        const entries = logEntries(text).slice(-LOG_VIEW_ENTRIES)
        const known = new Set(entries.slice(-meanwhile.length - 1))
        if (entries.length > 0) placeholder.remove()
        else placeholder.setText('Nothing logged today or yesterday.')
        for (let i = entries.length - 1; i >= 0; i -= 1) view.append(render(entries[i]))
        read = true
        for (const entry of meanwhile) if (!known.has(entry)) add(entry)
      })
      .catch((error: unknown) => {
        placeholder.setText(`Reading the log failed: ${error instanceof Error ? error.message : String(error)}`)
      })
  }

  /** The rows of This device, for Obsidian to draw. Obsidian tells them apart by their names. */
  private deviceItems(): SettingDefinitionItem[] {
    const settings = this.plugin.settings
    const items: SettingDefinitionRender[] = []
    // Another device's lock, liftable here too: a phone has no status bar, and its window may have been closed.
    const locked = this.plugin.vaultLockState()
    if (locked) {
      items.push({
        name: 'The vault is locked',
        desc: `${locked} Lift it only if that device hangs or is gone.`,
        render: (row) => {
          this.lastRow = row.settingEl
          row.addButton((button) => destructive(button.setButtonText('Unlock…')).onClick(() => this.plugin.openLockModal()))
        }
      })
    }
    items.push(
      {
        name: 'Name of this device',
        desc: 'What your other devices call this one: in "Compare versions", and while it locks the vault.',
        render: (row) => {
          this.lastRow = row.settingEl
          row.addText((text) =>
            text
              .setPlaceholder(this.plugin.deviceName())
              .setValue(settings.deviceName)
              .onChange(async (value) => {
                settings.deviceName = value.trim()
                await this.plugin.saveSettings()
              })
          )
        }
      },
      {
        name: 'Sync this vault',
        desc: 'Notes, and every other file of the vault - images, PDFs. Turning this off stops all syncing on this device.',
        render: (row) => {
          this.lastRow = row.settingEl
          row.addToggle((toggle) =>
            toggle.setValue(settings.syncEnabled).onChange(async (value) => {
              settings.syncEnabled = value
              await this.plugin.saveSettings()
              await this.plugin.restartSync()
            })
          )
        }
      },
      {
        name: 'Download attachments up to',
        desc: 'In MB. Larger images, PDFs and other files stay on the server until a note that embeds or links them is opened. Empty downloads everything; 0 downloads only what a note needs.',
        render: (row) => {
          this.lastRow = row.settingEl
          row
            .addText((text) =>
              text
                .setPlaceholder('everything')
                .setValue(settings.attachmentDownloadLimitMb < 0 ? '' : String(settings.attachmentDownloadLimitMb))
                .onChange(async (value) => {
                  const trimmed = value.trim()
                  const parsed = Number.parseFloat(trimmed)
                  if (trimmed !== '' && (!Number.isFinite(parsed) || parsed < 0)) return
                  settings.attachmentDownloadLimitMb = trimmed === '' ? -1 : parsed
                  await this.plugin.saveSettings()
                })
            )
            .addButton((button) =>
              button.setButtonText('Download everything now').onClick(
                () =>
                  void busy(button, async () => {
                    const fetched = await this.plugin.downloadAllAttachments()
                    new Notice(fetched > 0 ? `Mycel: ${fetched} attachment(s) downloaded.` : 'Mycel: every attachment is already here.')
                  })
              )
            )
        }
      }
    )
    const kept = this.keptHere()
    if (kept) items.push(kept)
    const log: SettingDefinitionRender[] = [
      {
        name: 'What Mycel did',
        desc: 'Always on: what the plugin does is written to a log in its folder, a week of it - never the text of a note. Below, today and yesterday, the newest first and growing as it is written. "Copy log" puts them on the clipboard, errors and warnings first.',
        render: (row) => {
          this.lastRow = row.settingEl
          row.addButton((button) => button.setButtonText('Copy log').onClick(() => void busy(button, () => this.plugin.copyLog())))
          return below(
            row,
            (el) => this.logView(el),
            () => {
              this.stopLogView?.()
              this.stopLogView = null
            }
          )
        }
      },
      // A row of its own: next to "Log", the switch read as turning the log on and off.
      {
        name: 'Detailed logging',
        desc: 'Adds every change sent and received, and who comes and goes in a shared note, to the log above. Makes it much longer; turn it on to follow a problem, and off again after.',
        render: (row) => {
          this.lastRow = row.settingEl
          row.addToggle((toggle) =>
            toggle.setValue(settings.verboseLog).onChange(async (value) => {
              settings.verboseLog = value
              await this.plugin.saveSettings()
            })
          )
        }
      }
    ]
    return [
      { type: 'group', items },
      { type: 'group', heading: 'Log', items: log },
      {
        type: 'group',
        items: [
          {
            name: 'Disconnect this vault',
            desc: settings.username
              ? 'Signs out and removes everything Mycel keeps on this device for syncing - its copies of the notes, what it agreed on with the server, its log and settings. The notes and files of this vault, the server and your other devices are not touched. Signed in again, this device meets the vault as a new one: it compares and asks first.'
              : 'Removes everything Mycel still keeps on this device for syncing - its copies of the notes, what it agreed on with the server, its log and settings. The notes and files of this vault are not touched. Signed in again, this device meets the vault as a new one.',
            render: (row) => {
              this.lastRow = row.settingEl
              row.addButton((button) =>
                destructive(button.setButtonText('Disconnect…')).onClick(() => void this.run(() => this.plugin.disconnectVault(), button))
              )
            }
          }
        ]
      }
    ]
  }

  /**
   * What reaches none of the other devices, and why: files too large for the server (1.0.6), notes and files the
   * account's exclusions keep off the sync (1.0.8). Before, only the log and a file's cloud told.
   */
  private keptHere(): SettingDefinitionRender | null {
    const kept = this.plugin.filesKeptHere()
    const limit = this.plugin.fileLimit()
    const excluded = this.plugin.filesExcluded() ?? []
    const tooLarge = limit === null ? null : kept
    if (tooLarge === null && excluded.length === 0) return null
    const mb = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(1)} MB`
    const most = limit === null ? '' : `${Math.round(limit / 1024 / 1024)} MB`
    const hidden = 'Hidden ones (a name starting with a dot) are no part of the vault in Obsidian: they never sync and are not listed.'
    return {
      name: 'Files that stay on this device',
      desc:
        excluded.length === 0 && tooLarge?.length === 0
          ? `None: nothing is excluded, and every file is ${most} or smaller, the most the server takes. ${hidden}`
          : `What is in them reaches none of your other devices, and deleting one here deletes it nowhere else. ${hidden}`,
      render: (row) => {
        this.lastRow = row.settingEl
        return below(row, (el) => {
          if (tooLarge && tooLarge.length > 0) {
            el.createEl('p', {
              cls: 'setting-item-description',
              text: `Larger than the ${most} the server takes (MYCEL_MAX_FILE_MB): ${tooLarge.length}. Raised on the server, they upload on the next connection.`
            })
            const list = el.createEl('ul', { cls: 'mycel-kept-here' })
            for (const { path, size } of tooLarge) {
              const item = list.createEl('li')
              item.createSpan({ cls: 'mycel-kept-here-path', text: path })
              item.createSpan({ cls: 'mycel-kept-here-size', text: mb(size) })
            }
          }
          for (const { pattern, paths } of excluded) {
            // Folded: an exclusion often covers a whole folder. Kept open across a redraw of the tab.
            const group = el.createEl('details', { cls: 'mycel-kept-here-group' })
            group.open = this.openExclusions.has(pattern)
            group.addEventListener('toggle', () => {
              if (group.open) this.openExclusions.add(pattern)
              else this.openExclusions.delete(pattern)
            })
            group.createEl('summary', { text: `Excluded by "${pattern}" (All devices, Exclude): ${paths.length}` })
            const list = group.createEl('ul', { cls: 'mycel-kept-here' })
            for (const path of paths.slice(0, EXCLUDED_SHOWN)) list.createEl('li').createSpan({ cls: 'mycel-kept-here-path', text: path })
            if (paths.length > EXCLUDED_SHOWN) list.createEl('li', { cls: 'mycel-kept-here-more', text: `and ${paths.length - EXCLUDED_SHOWN} more` })
          }
        })
      }
    }
  }

  /** The rows of All devices, for Obsidian to draw. */
  private allDevicesItems(): SettingDefinitionItem[] {
    const current = this.plugin.sharedSettings()
    if (!current) return [{ name: 'These show once this vault syncs', desc: 'They belong to your account and apply on all your devices.' }]
    const update = (patch: Partial<SharedSettings>): void => this.plugin.updateSharedSettings(patch)
    const items: SettingDefinitionItem[] = [
      {
        type: 'group',
        items: [
          {
            name: 'Exclude',
            desc: 'One glob per line, matched against the vault-relative path. Example: Private/**. What lies in there is each device\'s own: only moving a note or file in or out reaches the others. A line taken away counts from the next start of Obsidian.',
            render: (row) => {
              this.lastRow = row.settingEl
              row.addTextArea((area) =>
                area
                  .setPlaceholder('Templates/**\nArchive/**')
                  .setValue(current.excludeGlobs.join('\n'))
                  .onChange((value) =>
                    update({
                      excludeGlobs: value
                        .split('\n')
                        .map((line) => line.trim())
                        .filter((line) => line.length > 0)
                    })
                  )
              )
            }
          },
          {
            name: 'Folder for shared notes',
            desc: 'Where a note someone shares with you is created. Move it anywhere afterwards; it stays shared.',
            render: (row) => {
              this.lastRow = row.settingEl
              row.addText((text) =>
                text
                  .setPlaceholder('Shared')
                  .setValue(current.sharedFolder)
                  .onChange((value) => update({ sharedFolder: value.trim().replace(/^\/+|\/+$/g, '') }))
              )
            }
          },
          {
            name: 'Keep history for',
            desc: 'Days of individually restorable versions of notes and files, and how long deleted ones can be restored. After that, versions are folded together and deleted notes and files are removed from the server. 0 keeps everything. Also applies to notes you share.',
            render: (row) => {
              this.lastRow = row.settingEl
              row.addText((text) =>
                text.setValue(String(current.historyRetentionDays)).onChange((value) => {
                  const parsed = Number.parseInt(value, 10)
                  if (Number.isFinite(parsed) && parsed >= 0) update({ historyRetentionDays: parsed })
                })
              )
            }
          },
          {
            name: 'Deleted notes and files',
            desc: "Restore what was deleted on any of your devices, within the time above. Also in a folder's menu, and as a command.",
            render: (row) => {
              this.lastRow = row.settingEl
              row.addButton((button) => button.setButtonText('Open the trash').onClick(() => this.plugin.openTrash()))
            }
          },
          {
            name: 'Attachments on the server',
            desc: 'Asking the server…',
            render: (usage) => {
              this.lastRow = usage.settingEl
              void this.plugin.attachmentUsage().then((answer) => {
                if (!answer) {
                  usage.setDesc('Not known while the server cannot be reached.')
                  return
                }
                const mb = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(1)} MB`
                // Since 0.9.9 the quota covers the notes' history too.
                const notes = answer.roomBytes === undefined ? '' : `; notes and their history ${mb(answer.roomBytes)}`
                const used = answer.bytes + (answer.roomBytes ?? 0)
                const limit = this.plugin.fileLimit()
                // Otherwise found only in the log: a video that never synced, and no way to tell why or where it is set.
                const largest =
                  limit === null
                    ? ''
                    : ` Files up to ${Math.round(limit / 1024 / 1024)} MB sync; a larger one stays on the device it is on, listed under This device. The server sets this limit (MYCEL_MAX_FILE_MB).`
                usage.setDesc(
                  `${mb(answer.bytes)}, encrypted, including earlier versions and deleted files${notes}${answer.quotaBytes === null ? '' : `. ${mb(used)} of ${mb(answer.quotaBytes)} this server allows your account`}.${largest}`
                )
              })
            }
          },
          {
            name: 'Keep backups for',
            desc: 'Days. Backups are written before every merge, into the plugin folder.',
            render: (row) => {
              this.lastRow = row.settingEl
              row.addText((text) =>
                text.setValue(String(current.backupRetentionDays)).onChange((value) => {
                  const parsed = Number.parseInt(value, 10)
                  if (Number.isFinite(parsed) && parsed >= 0) update({ backupRetentionDays: parsed })
                })
              )
            }
          }
        ]
      }
    ]
    // The vault itself, for every device at once: what the server and the admin's `mycel user list` know it by, and deleting it there.
    const vault = this.plugin.ids()?.vault
    if (vault)
      items.push({
        type: 'group',
        items: [
          {
            name: 'Vault ID',
            desc: vault,
            render: (row) => {
              this.lastRow = row.settingEl
              row.addButton((button) => button.setButtonText('Copy').onClick(() => void navigator.clipboard.writeText(vault)))
            }
          },
          {
            name: 'Delete this vault on the server',
            desc: 'Locks it on every device at once. It can be taken back for 7 days, then it is gone on the server. The files on your devices stay.',
            render: (row) => {
              this.lastRow = row.settingEl
              row.addButton((button) => destructive(button.setButtonText('Delete on the server…')).onClick(() => this.plugin.deleteThisVault()))
            }
          }
        ]
      })
    return items
  }
}
