import { ButtonComponent, Setting } from 'obsidian'
import { insecureLinkBase, linkAddress, type LinkInfo, type ShareRole } from '@mycel/shared'
import { Notice } from '../notices.js'
import { busy } from '../busy.js'
import { renderQr } from '../account/TotpModals.js'
import type { ShareLinkRecord } from '../sync/AccountSettings.js'
import { renderChoice } from './PeoplePicker.js'
import type { Sharing } from './Sharing.js'
import { log } from '../log.js'
import { destructive } from '../buttons.js'

const DAY_MS = 24 * 60 * 60 * 1000
/** How long a new link stands: 30 days unless chosen otherwise (L6). */
const EXPIRIES: ReadonlyArray<{ value: string; label: string; days: number | null }> = [
  { value: '7', label: '7 days', days: 7 },
  { value: '30', label: '30 days', days: 30 },
  { value: '90', label: '90 days', days: 90 },
  { value: 'never', label: 'Never', days: null }
]

function when(time: number): string {
  return new Date(time).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

/**
 * A note's links as the server lists them, a row each: what it gives, when it was made and ends, when it was last
 * opened. The label - and *Copy* - only for a link this account recorded; *Revoke* for every one.
 */
export function renderLinkRows(
  container: HTMLElement,
  listed: LinkInfo[],
  recorded: ShareLinkRecord[],
  actions: { copy(record: ShareLinkRecord): void; revoke(button: ButtonComponent, linkId: string): void }
): void {
  for (const link of listed) {
    const record = recorded.find((candidate) => candidate.linkId === link.linkId) ?? null
    const parts = [
      link.role === 'write' ? 'to edit' : 'to read',
      `made ${when(link.made)}`,
      link.expires === null ? 'never ends' : `ends ${when(link.expires)}`,
      link.lastUsed === null ? 'not opened yet' : `last opened ${when(link.lastUsed)}`
    ]
    const row = new Setting(container).setName(record ? record.label || 'Link' : 'A link you did not make').setDesc(parts.join(' · '))
    if (record) row.addButton((button) => button.setButtonText('Copy').onClick(() => actions.copy(record)))
    row.addButton((button) =>
      destructive(button.setButtonText('Revoke'))
        .onClick(() => actions.revoke(button, link.linkId))
    )
  }
}

/** What a link is made for: a note, or a folder of this vault's - shared already or not (1.0.10). */
export interface LinkTarget {
  kind: 'note' | 'folder'
  /** Its name, as the window shows it. */
  name: string
  /** Its room (`doc:` or `fld:`); null for a folder not shared yet, which has no links. */
  room(): string | null
  make(role: ShareRole, expires: number | null, label: string, progress: (done: number, total: number) => void): Promise<ShareLinkRecord>
  revoke(linkId: string): Promise<void>
  /**
   * A note's pictures and files going along with it (`Sharing.setAttachmentsShared`): one choice for everyone the note
   * is shared with, guests included, made in the share window above the links (1.0.14). `wanted` is null when that
   * choice stands as it is. A folder's go along always.
   */
  pictures?: { wanted(): boolean | null; set(shared: boolean): Promise<void> }
}

/**
 * Sharing a note or a folder through a link, a section of its share window (1.1, `docs/PHASE9.md`; a window of its own
 * until 1.0.14): anyone holding the link opens it in a browser, without an account. The link carries its key after the
 * `#`, which no browser sends anywhere; the server sees only its id.
 */
export class LinkSection {
  private expiry = '30'
  private label = ''
  private role: ShareRole = 'read'
  /** Where guests open links; null while unknown, '' when the server allows none. */
  private base: string | null = null
  private listed: LinkInfo[] | null = null
  private recorded: ShareLinkRecord[] = []
  /** The link just made: shown with its QR code until it is put away. */
  private made: ShareLinkRecord | null = null
  /** The form for a new link is open. */
  private composing = false
  private failed: string | null = null
  /** How far making a folder's link is: its rooms' starting points. */
  private progress: string | null = null

  constructor(
    private readonly el: HTMLElement,
    private readonly sharing: Sharing,
    private readonly target: LinkTarget
  ) {}

  async load(): Promise<void> {
    if (this.base === null) this.render()
    try {
      this.base = (await this.sharing.linkBase()) ?? ''
      const room = this.target.room()
      if (this.base !== '' && room) {
        const { listed, recorded } = await this.sharing.linksOf(room)
        this.sharing.forgetEndedLinks(room, listed)
        this.listed = listed
        this.recorded = recorded
      } else {
        this.listed = []
        this.recorded = []
      }
      this.failed = null
    } catch (error) {
      log.warn(`${this.target.name}: reading its links failed`, error)
      this.failed = 'The server is not reachable.'
    }
    this.render()
  }

  private address(record: ShareLinkRecord): string {
    return linkAddress(this.base ?? '', record.linkId, record.secret)
  }

  private copy(record: ShareLinkRecord): void {
    navigator.clipboard.writeText(this.address(record)).then(
      () => new Notice('The link is on the clipboard.'),
      () => new Notice('Copying the link failed.')
    )
  }

  private render(): void {
    const { el } = this
    el.empty()
    new Setting(el).setName('Anyone with the link').setHeading()
    const say = (text: string): void => {
      el.createEl('p', { cls: 'setting-item-description', text })
    }
    if (this.failed) return say(this.failed)
    if (this.base === null) return say('Asking the server…')
    if (this.base === '') return say('Your server does not allow sharing through a link. Whoever runs it can turn it on (MYCEL_LINKS=on, see SERVER.md).')

    const folder = this.target.kind === 'folder'
    say(
      folder
        ? 'Opens the folder in a browser, without an account: every note in it and the pictures they show. Guests start ' +
            'from the folder as it is now and can keep a copy of what they read. The key travels after the link\'s "#", which ' +
            'the server never sees.'
        : 'Opens the note in a browser, without an account. Guests start from the note as it is now and can keep a copy of ' +
            'what they read. The key travels after the link\'s "#", which the server never sees.'
    )
    if (insecureLinkBase(this.base)) {
      el.createEl('p', {
        cls: 'mycel-folder-warning',
        text:
          `Links open at ${this.base}, a plain http:// address. Browsers allow the encryption a link's page needs only ` +
          'on https://, so no link opens there. Give the server an https:// address for guests: through its reverse ' +
          'proxy, named as MYCEL_PUBLIC_URL (SERVER.md, "Links").'
      })
    }
    if (this.made) this.renderMade(this.made)
    const listed = this.listed ?? []
    renderLinkRows(el, listed, this.recorded, {
      copy: (record) => this.copy(record),
      revoke: (button, linkId) => void this.revoke(button, linkId)
    })
    if (this.composing) this.renderNew()
    else if (!this.made) {
      new Setting(el).addButton((button) =>
        button.setButtonText('New link…').onClick(() => {
          this.composing = true
          this.render()
        })
      )
    }
  }

  private renderNew(): void {
    const form = this.el.createDiv({ cls: 'mycel-link-form' })
    const access = new Setting(form)
      .setName('Access')
      .setDesc(
        this.target.kind === 'folder'
          ? 'Whoever may edit types into its notes live, makes new notes and renames or moves them - and deletes nothing. The history keeps every version.'
          : "Whoever may edit types into the note live, with their caret shown as a guest; the note's history keeps every version."
      )
    renderChoice(
      access.controlEl,
      'Access through the link',
      [
        { value: 'read', label: 'Can read' },
        { value: 'write', label: 'Can edit' }
      ],
      this.role,
      (value) => (this.role = value)
    )
    new Setting(form).setName('Ends after').setDesc('You can revoke it at any time.').addDropdown((dropdown) => {
      for (const option of EXPIRIES) dropdown.addOption(option.value, option.label)
      dropdown.setValue(this.expiry).onChange((value) => (this.expiry = value))
    })
    new Setting(form)
      .setName('Note for yourself')
      .setDesc('Who you gave it to - only you see it.')
      .addText((text) => text.setPlaceholder('optional').setValue(this.label).onChange((value) => (this.label = value)))
    const create = new Setting(form)
    if (this.target.pictures) create.setDesc('Its pictures and files go along as chosen under "Share its attachments" above.')
    create
      .addButton((button) =>
        button.setButtonText('Cancel').onClick(() => {
          this.composing = false
          this.render()
        })
      )
      .addButton((button) =>
        button
          .setButtonText('Create link')
          .setCta()
          .onClick(() => void this.create(button, create))
      )
    if (this.progress) create.setDesc(this.progress)
  }

  private async create(button: ButtonComponent, row: Setting): Promise<void> {
    await busy(button, async () => {
      const days = EXPIRIES.find((option) => option.value === this.expiry)?.days ?? 30
      try {
        this.made = await this.target.make(this.role, days === null ? null : Date.now() + days * DAY_MS, this.label, (done, total) => {
          this.progress = `Preparing the folder: ${done} of ${total}`
          row.setDesc(this.progress)
        })
        this.label = ''
        this.composing = false
        const pictures = this.target.pictures?.wanted() ?? null
        if (this.target.pictures && pictures !== null) {
          await this.target.pictures.set(pictures).catch((error: unknown) => {
            log.warn(`${this.target.name}: choosing whether its pictures go along failed`, error)
            new Notice('The link was made, but whether its pictures go along could not be set. Try again under "Share…".', 10_000)
          })
        }
        new Notice(`A link to "${this.target.name}" was created.`)
      } catch (error) {
        log.error(`${this.target.name}: creating a link failed`, error)
        new Notice(`Creating the link failed: ${error instanceof Error ? error.message : String(error)}`, 10_000)
        return
      } finally {
        this.progress = null
      }
      await this.load()
    })
  }

  private renderMade(record: ShareLinkRecord): void {
    const box = this.el.createDiv({ cls: 'mycel-link-made' })
    box.createEl('p', { text: `Send this link to whoever should ${record.role === 'write' ? 'edit' : 'read'} the ${this.target.kind}:` })
    const field = box.createEl('input', { cls: 'mycel-link-address', attr: { type: 'text', readonly: 'true' } })
    field.value = this.address(record)
    field.addEventListener('focus', () => field.select())
    new Setting(box)
      .addButton((button) =>
        button.setButtonText('Done').onClick(() => {
          this.made = null
          this.render()
        })
      )
      .addButton((button) =>
        button
          .setButtonText('Copy')
          .setCta()
          .onClick(() => this.copy(record))
      )
    renderQr(box, this.address(record), 'QR code of the link')
  }

  private async revoke(button: ButtonComponent, linkId: string): Promise<void> {
    await busy(button, async () => {
      try {
        await this.target.revoke(linkId)
        if (this.made?.linkId === linkId) this.made = null
        new Notice('The link was revoked. Whoever opens it now sees that it ended.')
      } catch (error) {
        log.error(`${this.target.name}: revoking a link failed`, error)
        new Notice(`Revoking the link failed: ${error instanceof Error ? error.message : String(error)}`, 10_000)
        return
      }
      await this.load()
    })
  }
}
