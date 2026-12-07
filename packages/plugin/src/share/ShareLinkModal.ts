import { App, ButtonComponent, Modal, Setting, type TFile } from 'obsidian'
import { linkAddress, type LinkInfo, type ShareRole } from '@mycel/shared'
import { Notice } from '../notices.js'
import { busy } from '../busy.js'
import { renderQr } from '../account/TotpModals.js'
import type { ShareLinkRecord } from '../sync/AccountSettings.js'
import type { Sharing } from './Sharing.js'
import { log } from '../log.js'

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
      button
        .setButtonText('Revoke')
        .setWarning()
        .onClick(() => actions.revoke(button, link.linkId))
    )
  }
}

/**
 * Share a note through a link (1.1, `docs/PHASE9.md`): anyone holding the link opens the note in a browser, without an
 * account. The link carries its key after the `#`, which no browser sends anywhere; the server sees only its id.
 */
export class ShareLinkModal extends Modal {
  private expiry = '30'
  private label = ''
  private role: ShareRole = 'read'
  /** Where guests open links; null while unknown, '' when the server allows none. */
  private base: string | null = null
  private listed: LinkInfo[] | null = null
  private recorded: ShareLinkRecord[] = []
  /** The link just made: shown with its QR code until the dialog closes. */
  private made: ShareLinkRecord | null = null
  private failed: string | null = null

  constructor(
    app: App,
    private readonly sharing: Sharing,
    private readonly file: TFile,
    private readonly docId: string
  ) {
    super(app)
  }

  async onOpen(): Promise<void> {
    this.titleEl.setText(`Share "${this.file.basename}" via link`)
    this.render()
    await this.load()
  }

  private async load(): Promise<void> {
    try {
      this.base = (await this.sharing.linkBase()) ?? ''
      if (this.base !== '') {
        const { listed, recorded } = await this.sharing.linksOf(this.docId)
        this.sharing.forgetEndedLinks(this.docId, listed)
        this.listed = listed
        this.recorded = recorded
      }
      this.failed = null
    } catch (error) {
      log.warn(`${this.file.path}: reading its links failed`, error)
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
    const { contentEl } = this
    contentEl.empty()
    if (this.failed) {
      contentEl.createEl('p', { text: this.failed })
      return
    }
    if (this.base === null) {
      contentEl.createEl('p', { text: 'Asking the server…' })
      return
    }
    if (this.base === '') {
      contentEl.createEl('p', {
        text: 'Your server does not allow sharing through a link. Whoever runs it can turn it on (MYCEL_LINKS=on, see SERVER.md).'
      })
      return
    }

    contentEl.createEl('p', {
      text:
        'Anyone with the link can open this note in a browser, without an account - and keep a copy of what they read. ' +
        'The link carries the note\'s key after its "#", which the server never sees. It starts from the note as it is now: ' +
        'no earlier versions.'
    })
    if (this.made) this.renderMade(contentEl, this.made)
    else this.renderNew(contentEl)
    this.renderList(contentEl)
  }

  private renderNew(contentEl: HTMLElement): void {
    new Setting(contentEl)
      .setName('Access')
      .setDesc('Whoever may edit types into the note live, with their caret shown as a guest; the note\'s history keeps every version.')
      .addDropdown((dropdown) => {
        dropdown.addOption('read', 'Read only')
        dropdown.addOption('write', 'Can edit')
        dropdown.setValue(this.role).onChange((value) => (this.role = value === 'write' ? 'write' : 'read'))
      })
    new Setting(contentEl).setName('Ends after').setDesc('You can revoke it at any time.').addDropdown((dropdown) => {
      for (const option of EXPIRIES) dropdown.addOption(option.value, option.label)
      dropdown.setValue(this.expiry).onChange((value) => (this.expiry = value))
    })
    new Setting(contentEl)
      .setName('Note for yourself')
      .setDesc('Who you gave it to - only you see it.')
      .addText((text) => text.setPlaceholder('optional').setValue(this.label).onChange((value) => (this.label = value)))
    new Setting(contentEl).addButton((button) =>
      button
        .setButtonText('Create link')
        .setCta()
        .onClick(() => void this.create(button))
    )
  }

  private async create(button: ButtonComponent): Promise<void> {
    await busy(button, async () => {
      const days = EXPIRIES.find((option) => option.value === this.expiry)?.days ?? 30
      try {
        this.made = await this.sharing.makeLink(this.docId, this.role, days === null ? null : Date.now() + days * DAY_MS, this.label)
        this.label = ''
        new Notice(`A link to "${this.file.basename}" was created.`)
      } catch (error) {
        log.error(`${this.file.path}: creating a link failed`, error)
        new Notice(`Creating the link failed: ${error instanceof Error ? error.message : String(error)}`, 10_000)
        return
      }
      await this.load()
    })
  }

  private renderMade(contentEl: HTMLElement, record: ShareLinkRecord): void {
    const box = contentEl.createDiv({ cls: 'mycel-link-made' })
    box.createEl('p', { text: `Send this link to whoever should ${record.role === 'write' ? 'edit' : 'read'} the note:` })
    const field = box.createEl('input', { cls: 'mycel-link-address', attr: { type: 'text', readonly: 'true' } })
    field.value = this.address(record)
    field.addEventListener('focus', () => field.select())
    new Setting(box)
      .addButton((button) =>
        button
          .setButtonText('Copy')
          .setCta()
          .onClick(() => this.copy(record))
      )
      .addButton((button) =>
        button.setButtonText('Another link').onClick(() => {
          this.made = null
          this.render()
        })
      )
    renderQr(box, this.address(record), 'QR code of the link')
  }

  private renderList(contentEl: HTMLElement): void {
    const listed = this.listed
    if (!listed || listed.length === 0) return
    new Setting(contentEl).setName('Links to this note').setHeading()
    renderLinkRows(contentEl, listed, this.recorded, {
      copy: (record) => this.copy(record),
      revoke: (button, linkId) => void this.revoke(button, linkId)
    })
  }

  private async revoke(button: ButtonComponent, linkId: string): Promise<void> {
    await busy(button, async () => {
      try {
        await this.sharing.revokeLink(this.docId, linkId)
        if (this.made?.linkId === linkId) this.made = null
        new Notice('The link was revoked. Whoever opens it now sees that it ended.')
      } catch (error) {
        log.error(`${this.file.path}: revoking a link failed`, error)
        new Notice(`Revoking the link failed: ${error instanceof Error ? error.message : String(error)}`, 10_000)
        return
      }
      await this.load()
    })
  }
}
