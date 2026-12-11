import { App, Modal, Setting, type TFile } from 'obsidian'
import { Notice } from '../notices.js'
import { docRoom, type ShareRole } from '@mycel/shared'
import { busy } from '../busy.js'
import { formatSize } from '../history/media.js'
import type { Contact } from '../sync/AccountSettings.js'
import { LinkSection } from './LinkSection.js'
import type { LinkedNote } from './LinkedNotes.js'
import { choiceSummary, nameList, peopleOf, renderChoice, renderPeople } from './PeoplePicker.js'
import type { Sharing } from './Sharing.js'
import { log } from '../log.js'

export interface ShareNoteInput {
  file: TFile
  docId: string
  /** Only contacts: their keys are pinned, and the server shares with nobody else. */
  contacts: Contact[]
  /** A contact whose keys changed and who was not confirmed since: nothing is sealed to them. */
  unconfirmed(account: string): boolean
  /** The files the note embeds or links, as they stand; null while attachments do not sync. */
  files: { count: number; bytes: number } | null
  /** The notes it links to, following their links in turn. */
  linked: LinkedNote[]
  /** Why the note gets no link of its own - it lies in a shared folder -, or null. */
  noLink: string | null
}

/**
 * Share this note (1.0.14, one window for both): with people - the contacts picked as tiles, what they may do,
 * whether they see the past, whether its files go along, whether the notes it links to do - and through links.
 */
export class ShareModal extends Modal {
  private readonly chosen = new Set<string>()
  private role: ShareRole = 'write'
  /** The access was picked by hand, not taken from what the person picked has. */
  private roleChosen = false
  private withHistory = false
  private withAttachments = true
  private withLinked = false
  /** Shared already: the files' choice was made then, and applies to everyone in it. */
  private attachmentsChosen: boolean | null = null
  /** Who has the note already, and their access; null until the server answered. */
  private members: Map<string, ShareRole> | null = null
  private peopleEl: HTMLElement | null = null

  constructor(
    app: App,
    private readonly sharing: Sharing,
    private readonly input: ShareNoteInput
  ) {
    super(app)
  }

  async onOpen(): Promise<void> {
    const { file, docId, noLink } = this.input
    this.titleEl.setText(`Share "${file.basename}"`)
    this.modalEl.addClass('mycel-share-modal')
    this.peopleEl = this.contentEl.createDiv()
    const linkEl = this.contentEl.createDiv({ cls: 'mycel-link-section' })
    this.render()
    if (noLink) {
      new Setting(linkEl).setName('Anyone with the link').setHeading()
      linkEl.createEl('p', { cls: 'setting-item-description', text: noLink })
    } else {
      void new LinkSection(linkEl, this.sharing, {
        kind: 'note',
        name: file.basename,
        room: () => docRoom(docId),
        make: (role, expires, label) => this.sharing.makeLink(docId, role, expires, label),
        revoke: (linkId) => this.sharing.revokeLink(docId, linkId),
        pictures: this.input.files
          ? {
              wanted: () => (this.withAttachments !== this.attachmentsChosen ? this.withAttachments : null),
              set: async (shared) => {
                await this.sharing.setAttachmentsShared(docId, shared)
                this.attachmentsChosen = shared
              }
            }
          : undefined
      }).load()
    }
    const [chosen] = await Promise.all([this.input.files ? this.sharing.attachmentsShared(docId).catch(() => null) : null, this.loadMembers()])
    this.attachmentsChosen = chosen
    if (chosen !== null) this.withAttachments = chosen
    this.render()
  }

  private async loadMembers(): Promise<void> {
    this.members = await this.sharing
      .members(this.input.docId)
      .then(({ members }) => new Map(members.map((member) => [member.account, member.role])))
      .catch(() => null)
    this.followTheirs()
  }

  /** One person picked who has the note: the access starts from theirs, as sharing again is how it changes. */
  private followTheirs(): void {
    if (this.roleChosen || this.chosen.size !== 1) return
    const theirs = this.members?.get([...this.chosen][0] ?? '')
    if (theirs) this.role = theirs
  }

  private toggle(account: string): void {
    if (!this.chosen.delete(account)) this.chosen.add(account)
    this.followTheirs()
    this.render()
  }

  private render(): void {
    const el = this.peopleEl
    if (!el) return
    el.empty()
    new Setting(el).setName('People').setHeading()
    const people = peopleOf(this.input.contacts, this.members, (account) => this.input.unconfirmed(account))
    if (people.length === 0) {
      el.createEl('p', {
        cls: 'setting-item-description',
        text: 'Notes are shared with contacts. Add one under Settings → Mycel → Contacts first - a link, below, needs none.'
      })
      return
    }
    renderPeople(el, people, this.chosen, (account) => this.toggle(account))
    const summary = choiceSummary(people, this.chosen, 'note')
    if (summary.text) el.createEl('p', { cls: 'setting-item-description mycel-people-summary', text: summary.text })

    const access = new Setting(el).setName('Access')
    renderChoice(
      access.controlEl,
      'Access',
      [
        { value: 'write', label: 'Can edit' },
        { value: 'read', label: 'Can read' }
      ],
      this.role,
      (value) => {
        this.role = value
        this.roleChosen = true
      }
    )

    new Setting(el)
      .setName('Include the history')
      .setDesc('On: they can see and restore every earlier version. Off: they start from the note as it is now. Either way they see every change from now on.')
      .addToggle((toggle) => toggle.setValue(this.withHistory).onChange((value) => (this.withHistory = value)))

    if (this.input.files) {
      const files = this.input.files
      const what =
        files.count === 0
          ? 'The note embeds or links no files yet;'
          : `${files.count} file(s) (${formatSize(files.bytes)}) the note embeds or links go along, and so do those added later;`
      new Setting(el)
        .setName('Share its attachments')
        .setDesc(
          `${what} whatever the other side adds to the note comes to you. They land in your share folder's Attachments. Applies to everyone the note is shared with, links included.`
        )
        .addToggle((toggle) => toggle.setValue(this.withAttachments).onChange((value) => (this.withAttachments = value)))
    }

    this.renderLinked(el)

    el.createEl('p', {
      cls: 'setting-item-description',
      text: 'Whatever they receive stays with them: taking access away later stops new changes from reaching them, but the copy they have is theirs.'
    })

    new Setting(el).addButton((button) =>
      button
        .setButtonText(summary.button)
        .setCta()
        .setDisabled(this.chosen.size === 0)
        .onClick(() => void busy(button, () => this.submit()))
    )
  }

  /** Only when it links to notes; those that cannot go along are listed with the reason. */
  private renderLinked(el: HTMLElement): void {
    const linked = this.input.linked
    if (linked.length === 0) return
    const shareable = linked.filter((note) => note.docId).length
    const setting = new Setting(el).setName('Also share the notes it links to')
    if (shareable === 0) {
      setting.setDesc(`It links to ${notes(linked.length)}, none of which can be shared:`)
    } else {
      setting
        .setDesc(
          `The ${notes(shareable)} it links to, following their links, ${shareable === 1 ? 'goes' : 'go'} along - now, once, with the same access, history and attachments; notes linked later do not. They land in the share folder at the path of their link, so the links keep working. A note they already have stays as it is.`
        )
        .addToggle((toggle) => toggle.setValue(this.withLinked).onChange((value) => (this.withLinked = value)))
    }
    const list = el.createEl('ul', { cls: 'mycel-linked-notes' })
    for (const note of linked) {
      const item = list.createEl('li', { text: note.path })
      if (note.reason) item.createSpan({ cls: 'mycel-linked-reason', text: ` - ${note.reason}` })
    }
  }

  /** One after the other: a share without history moves the note to a new epoch, and each waits for the last. */
  private async submit(): Promise<void> {
    const accounts = [...this.chosen]
    if (accounts.length === 0) return
    const { file, docId, linked } = this.input
    const withAttachments = this.input.files ? this.withAttachments : undefined
    const role = this.role
    const done: Array<{ name: string; had: ShareRole | null }> = []
    const along = { shared: 0, had: 0, failed: 0 }
    let failed = 0
    for (const account of accounts) {
      const name = this.sharing.nameOf(account)
      try {
        await this.sharing.share(docId, account, role, this.withHistory, withAttachments)
        if (withAttachments !== undefined) this.attachmentsChosen = withAttachments
        if (this.withLinked) {
          const outcome = await this.sharing.shareLinked(linked, account, role, this.withHistory, withAttachments)
          along.shared += outcome.shared
          along.had += outcome.had
          along.failed += outcome.failed
        }
        done.push({ name, had: this.members?.get(account) ?? null })
        this.chosen.delete(account)
      } catch (error) {
        failed += 1
        log.error(`sharing ${docId} with ${account} failed`, error)
        new Notice(`Sharing with ${name} failed: ${error instanceof Error ? error.message : String(error)}`, 10_000)
      }
    }
    if (done.length > 0) {
      const can = role === 'read' ? 'only read' : 'edit'
      const [only] = done
      const parts = [
        done.length === 1 && only?.had
          ? `${only.name} can ${can} ${file.basename}${only.had !== role ? ' now' : ''}.`
          : `${file.basename} is shared with ${nameList(done.map((person) => person.name))}${done.length > 1 ? `, who can ${can} it` : ''}.`
      ]
      if (this.withLinked) {
        parts.push(`${notes(along.shared)} it links to went along.`)
        if (along.had > 0) parts.push(`${notes(along.had)} they had already stayed as they were.`)
        if (along.failed > 0) parts.push(`${notes(along.failed)} could not be shared; see the log.`)
      }
      new Notice(parts.join(' '), along.failed > 0 ? 12_000 : 6_000)
    }
    if (failed === 0) {
      this.close()
      return
    }
    // Those that failed stay picked, to try again; who has it now is asked anew.
    await this.loadMembers()
    this.render()
  }

  onClose(): void {
    this.contentEl.empty()
  }
}

function notes(count: number): string {
  return `${count} note${count === 1 ? '' : 's'}`
}
