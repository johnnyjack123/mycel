import { App, Modal, Setting, type ButtonComponent, type TFile } from 'obsidian'
import { Notice } from '../notices.js'
import { docRoom, linkAddress, type LinkInfo, type ShareMembersResponse, type ShareRole } from '@mycel/shared'
import { busy } from '../busy.js'
import type { Sharing } from './Sharing.js'
import { renderLinkRows } from './LinkSection.js'
import type { ShareLinkRecord } from '../sync/AccountSettings.js'
import { log } from '../log.js'
import { destructive } from '../buttons.js'

/** Who has access to a note of yours: change what they may do, or take access away. */
export class AccessModal extends Modal {
  private members: ShareMembersResponse | null = null
  /** Whether the note's files go along; null when that is not this account's to say, or unknown. */
  private attachments: boolean | null = null
  /** The note's links (1.1), with the address guests open them at; null where the server allows none. */
  private links: { base: string; listed: LinkInfo[]; recorded: ShareLinkRecord[] } | null = null

  constructor(
    app: App,
    private readonly sharing: Sharing,
    private readonly file: TFile,
    private readonly docId: string,
    /** The owner chooses for the note; and only while attachments sync at all. */
    private readonly decidesFiles = false
  ) {
    super(app)
  }

  async onOpen(): Promise<void> {
    this.titleEl.setText(`Access to "${this.file.basename}"`)
    await this.reload()
  }

  private async reload(): Promise<void> {
    this.contentEl.empty()
    this.contentEl.createEl('p', { text: 'Loading…' })
    try {
      this.members = await this.sharing.members(this.docId)
      if (this.decidesFiles) this.attachments = (await this.sharing.attachmentsShared(this.docId)) ?? false
      this.links = await this.loadLinks()
    } catch (error) {
      log.error('listing access failed', error)
      this.contentEl.empty()
      this.contentEl.createEl('p', { text: 'Could not reach the server, or this note was never synced.' })
      return
    }
    this.render()
  }

  private render(): void {
    const { contentEl } = this
    contentEl.empty()
    const members = this.members
    const links = this.links
    if ((!members || members.members.length === 0) && (!links || links.listed.length === 0)) {
      contentEl.createEl('p', { text: 'Only you have access to this note.' })
      return
    }
    for (const member of members?.members ?? []) {
      new Setting(contentEl)
        .setName(this.sharing.nameOf(member.account))
        .addDropdown((dropdown) =>
          dropdown
            .addOption('write', 'Can edit')
            .addOption('read', 'Can read')
            .setValue(member.role)
            .onChange((value) => void this.setRole(member.account, value as ShareRole))
        )
        .addButton((button) =>
          destructive(button.setButtonText('Remove'))
            .onClick(() => void busy(button, () => this.revoke(member.account)))
        )
    }
    if (this.attachments !== null) {
      new Setting(contentEl)
        .setName('Share its attachments')
        .setDesc(
          'The files the note embeds or links go along, both ways, and land in each share folder\'s Attachments. Turning it off stops new ones; files already received stay.'
        )
        .addToggle((toggle) =>
          toggle.setValue(this.attachments === true).onChange(async (value) => {
            try {
              await this.sharing.setAttachmentsShared(this.docId, value)
              this.attachments = value
            } catch (error) {
              new Notice(`Changing that failed: ${error instanceof Error ? error.message : String(error)}`)
              toggle.setValue(!value)
            }
          })
        )
    }
    if (links && links.listed.length > 0) {
      new Setting(contentEl).setName('Links').setHeading()
      renderLinkRows(contentEl, links.listed, links.recorded, {
        copy: (record) => this.copyLink(links.base, record),
        revoke: (button, linkId) => void this.revokeLink(button, linkId)
      })
    }
    contentEl.createEl('p', {
      cls: 'setting-item-description',
      text: 'Removing someone, or revoking a link, stops new changes from reaching them. The copy they already have stays with them.'
    })
  }

  /** The note's links - only its owner's to list; anything that fails here leaves the people shown as ever. */
  private async loadLinks(): Promise<{ base: string; listed: LinkInfo[]; recorded: ShareLinkRecord[] } | null> {
    if (this.sharing.isOthers(this.docId)) return null
    try {
      const base = await this.sharing.linkBase()
      return base ? { base, ...(await this.sharing.linksOf(docRoom(this.docId))) } : null
    } catch (error) {
      log.warn(`${this.file.path}: listing its links failed`, error)
      return null
    }
  }

  private copyLink(base: string, record: ShareLinkRecord): void {
    navigator.clipboard.writeText(linkAddress(base, record.linkId, record.secret)).then(
      () => new Notice('The link is on the clipboard.'),
      () => new Notice('Copying the link failed.')
    )
  }

  private async revokeLink(button: ButtonComponent, linkId: string): Promise<void> {
    await busy(button, async () => {
      try {
        await this.sharing.revokeLink(this.docId, linkId)
        new Notice('The link was revoked. Whoever opens it now sees that it ended.')
      } catch (error) {
        log.error(`${this.file.path}: revoking a link failed`, error)
        new Notice(`Revoking the link failed: ${error instanceof Error ? error.message : String(error)}`, 10_000)
        return
      }
      await this.reload()
    })
  }

  private async setRole(username: string, role: ShareRole): Promise<void> {
    try {
      await this.sharing.setRole(this.docId, username, role)
      new Notice(`${this.sharing.nameOf(username)} can now ${role === 'read' ? 'only read' : 'edit'} ${this.file.basename}.`)
    } catch (error) {
      new Notice(`Changing access failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    await this.reload()
  }

  private async revoke(username: string): Promise<void> {
    try {
      await this.sharing.revoke(this.docId, username)
      new Notice(`${this.sharing.nameOf(username)} no longer has access to ${this.file.basename}.`)
    } catch (error) {
      new Notice(`Removing access failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    await this.reload()
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
