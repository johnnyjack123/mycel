import { App, Modal, Setting, type ButtonComponent } from 'obsidian'
import { Notice } from '../notices.js'
import { folderRoom, linkAddress, type FolderStateResponse, type LinkInfo, type ShareRole } from '@mycel/shared'
import { busy } from '../busy.js'
import type { Contact, ShareLinkRecord } from '../sync/AccountSettings.js'
import { LinkSection, renderLinkRows } from './LinkSection.js'
import { choiceSummary, nameList, peopleOf, renderChoice, renderPeople } from './PeoplePicker.js'
import type { Folders, MoveInAnswer, MoveInQuestion, OutsideQuestion } from './Folders.js'
import type { LinkedNote } from './LinkedNotes.js'
import type { Sharing } from './Sharing.js'
import { log } from '../log.js'

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '')
}

function list(names: string[]): string {
  if (names.length <= 1) return names[0] ?? 'nobody else'
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

function notes(count: number): string {
  return `${count} note${count === 1 ? '' : 's'}`
}

/**
 * Share a folder (1.0.14, one window for both): with people - the contacts picked as tiles, what they may do, whether
 * they see the past, and, before anything is shared, that everything put into it later goes along and that a note
 * deleted in it is deleted for everyone in it - and through links.
 */
export class ShareFolderModal extends Modal {
  private readonly chosen = new Set<string>()
  private role: ShareRole = 'write'
  private roleChosen = false
  private withHistory = false
  private linkedFiles: boolean
  private withLinked = false
  private members: Map<string, ShareRole> | null = null
  private peopleEl: HTMLElement | null = null

  constructor(
    app: App,
    private readonly folders: Folders,
    private readonly sharing: Sharing,
    private readonly path: string,
    private readonly contacts: Contact[],
    /** A contact whose keys changed and who was not confirmed since: nothing is sealed to them. */
    private readonly unconfirmed: (account: string) => boolean,
    /** The notes outside the folder its notes link to, following their links. */
    private readonly linked: LinkedNote[] = []
  ) {
    super(app)
    this.linkedFiles = folders.linkedFilesAt(path) ?? true
  }

  async onOpen(): Promise<void> {
    const { folders, path } = this
    this.titleEl.setText(`Share the folder "${baseName(path)}"`)
    this.modalEl.addClass('mycel-share-modal')
    if (folders.preview(path).nested) {
      this.contentEl.createEl('p', {
        text: 'This folder lies inside a shared folder, or holds one. Share the outer folder instead.'
      })
      return
    }
    this.peopleEl = this.contentEl.createDiv()
    this.render()
    void new LinkSection(this.contentEl.createDiv({ cls: 'mycel-link-section' }), this.sharing, {
      kind: 'folder',
      name: baseName(path),
      room: () => {
        const shared = folders.folderAt(path)
        return shared ? folderRoom(shared.folderId) : null
      },
      make: (role, expires, label, progress) => folders.makeLink(path, role, expires, label, progress),
      revoke: async (linkId) => {
        const shared = folders.folderAt(path)
        if (shared) await folders.revokeLink(shared.folderId, linkId)
      }
    }).load()
    await this.loadMembers()
    this.render()
  }

  private async loadMembers(): Promise<void> {
    const shared = this.folders.folderAt(this.path)
    const state = shared ? await this.folders.members(shared.folderId).catch(() => null) : null
    this.members = state ? new Map(state.members.map((member) => [member.account, member.role])) : null
    this.followTheirs()
  }

  /** One person picked who has the folder: the access starts from theirs, as sharing again is how it changes. */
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
    const people = peopleOf(this.contacts, this.members, this.unconfirmed)
    if (people.length === 0) {
      el.createEl('p', {
        cls: 'setting-item-description',
        text: 'Folders are shared with contacts. Add one under Settings → Mycel → Contacts first - a link, below, needs none.'
      })
      return
    }
    renderPeople(el, people, this.chosen, (account) => this.toggle(account))
    const summary = choiceSummary(people, this.chosen, 'folder')
    if (summary.text) el.createEl('p', { cls: 'setting-item-description mycel-people-summary', text: summary.text })

    const access = new Setting(el).setName('Access')
    renderChoice(
      access.controlEl,
      'Access',
      [
        { value: 'write', label: 'Can edit, add and delete' },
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
      .setDesc(
        'On: they can see and restore every earlier version of the notes in it. Off: they start from the notes as they are now. A note moved into the folder later is shared from then on, either way.'
      )
      .addToggle((toggle) => toggle.setValue(this.withHistory).onChange((value) => (this.withHistory = value)))

    new Setting(el)
      .setName('Files outside the folder that its notes embed or link')
      .setDesc(
        "On: they go along too, and so do those linked later; they land in each share folder's Attachments. Files inside the folder always go along. Applies to everyone the folder is shared with."
      )
      .addToggle((toggle) => toggle.setValue(this.linkedFiles).onChange((value) => (this.linkedFiles = value)))
    this.renderLinked(el)

    const preview = this.folders.preview(this.path)
    const warning = el.createDiv({ cls: 'mycel-folder-warning' })
    warning.createEl('p', {
      text: `Everything in this folder is shared - ${notes(preview.notes)} now, and its files - and everything added to it later, by you or by anyone who may edit it, goes along by itself.`
    })
    warning.createEl('p', {
      text: "A note deleted in the folder is deleted for everyone in it. It stays in the folder's deleted notes for as long as the history is kept, and can be brought back from there."
    })
    if (preview.others.length > 0) {
      el.createEl('p', { text: `${notes(preview.others.length)} in it belong to someone else and stay out:` })
      const others = el.createEl('ul', { cls: 'mycel-linked-notes' })
      for (const path of preview.others) others.createEl('li', { text: path })
    }
    el.createEl('p', {
      cls: 'setting-item-description',
      text: 'Whatever they receive stays with them: taking access away later stops new changes from reaching them, but the copy they have is theirs.'
    })

    const status = el.createEl('p', { cls: 'setting-item-description mycel-follow-status' })
    new Setting(el).addButton((button) =>
      button
        .setButtonText(summary.button)
        .setCta()
        .setDisabled(this.chosen.size === 0)
        .onClick(() => void busy(button, () => this.submit(status)))
    )
  }

  /** Only when its notes link to notes outside it; those that cannot go along are listed with the reason. */
  private renderLinked(el: HTMLElement): void {
    if (this.linked.length === 0) return
    const shareable = this.linked.filter((note) => note.docId).length
    const setting = new Setting(el).setName('Also share the notes outside the folder that its notes link to')
    if (shareable === 0) {
      setting.setDesc(`Its notes link to ${notes(this.linked.length)} outside it, none of which can be shared:`)
    } else {
      setting
        .setDesc(
          `The ${notes(shareable)} outside the folder its notes link to go along - now, once, with the same access and history; notes linked later do not. They land in the share folder at the path of their link.`
        )
        .addToggle((toggle) => toggle.setValue(this.withLinked).onChange((value) => (this.withLinked = value)))
    }
    const list = el.createEl('ul', { cls: 'mycel-linked-notes' })
    for (const note of this.linked) {
      const item = list.createEl('li', { text: note.path })
      if (note.reason) item.createSpan({ cls: 'mycel-linked-reason', text: ` - ${note.reason}` })
    }
  }

  /** One after the other: each share moves the folder's epoch, and each waits for the last. */
  private async submit(status: HTMLElement): Promise<void> {
    const accounts = [...this.chosen]
    if (accounts.length === 0) return
    const role = this.role
    const done: Array<{ name: string; had: ShareRole | null }> = []
    let along = { shared: 0, failed: 0 }
    let failed = 0
    for (const account of accounts) {
      const name = this.sharing.nameOf(account)
      try {
        status.setText(accounts.length > 1 ? `Sharing with ${name}…` : 'Sharing…')
        await this.folders.share(
          this.path,
          account,
          role,
          this.withHistory,
          (count, total) => status.setText(`Preparing the notes${accounts.length > 1 ? ` for ${name}` : ''}: ${count} of ${total}…`),
          this.linkedFiles
        )
        if (this.withLinked) {
          status.setText('Sharing the notes it links to…')
          const outcome = await this.sharing.shareLinked(this.linked, account, role, this.withHistory, this.linkedFiles)
          along = { shared: along.shared + outcome.shared, failed: along.failed + outcome.failed }
        }
        done.push({ name, had: this.members?.get(account) ?? null })
        this.chosen.delete(account)
      } catch (error) {
        failed += 1
        log.error(`sharing the folder with ${account} failed`, error)
        new Notice(`Sharing the folder with ${name} failed: ${error instanceof Error ? error.message : String(error)}`, 10_000)
      }
    }
    status.setText('')
    if (done.length > 0) {
      const alongside = this.withLinked
        ? ` ${notes(along.shared)} it links to went along${along.failed > 0 ? `; ${notes(along.failed)} could not be shared, see the log` : ''}.`
        : ''
      const [only] = done
      new Notice(
        done.length === 1 && only?.had
          ? `${only.name} can ${role === 'read' ? 'only read' : 'edit'} the folder ${baseName(this.path)} now.${alongside}`
          : `The folder ${baseName(this.path)} is shared with ${nameList(done.map((person) => person.name))}. Everything added to it later goes along.${alongside}`
      )
    }
    if (failed === 0) {
      this.close()
      return
    }
    await this.loadMembers()
    this.render()
  }

  onClose(): void {
    this.contentEl.empty()
  }
}

/** Who has a shared folder: its owner changes access or ends the share; a member keeps a copy of their own. */
export class FolderAccessModal extends Modal {
  private state: FolderStateResponse | null = null
  /** The folder's links (1.0.10), with the address guests open them at; null where the server allows none. */
  private links: { base: string; listed: LinkInfo[]; recorded: ShareLinkRecord[] } | null = null

  constructor(
    app: App,
    private readonly folders: Folders,
    private readonly sharing: Sharing,
    private readonly folderId: string,
    private readonly path: string
  ) {
    super(app)
  }

  async onOpen(): Promise<void> {
    this.titleEl.setText(`Access to the folder "${baseName(this.path)}"`)
    await this.reload()
  }

  private async reload(): Promise<void> {
    this.contentEl.empty()
    this.contentEl.createEl('p', { text: 'Loading…' })
    try {
      this.state = await this.folders.members(this.folderId)
      this.links = await this.loadLinks()
    } catch (error) {
      log.error('listing access to a folder failed', error)
      this.contentEl.empty()
      this.contentEl.createEl('p', { text: 'Could not reach the server.' })
      return
    }
    this.render()
  }

  private render(): void {
    const { contentEl } = this
    contentEl.empty()
    const state = this.state
    if (!state) return
    const folder = this.folders.folderAt(this.path)?.folder
    if (folder?.owner) {
      contentEl.createEl('p', {
        text: `${this.sharing.nameOf(folder.owner)} shares this folder with you; you can ${folder.role === 'read' ? 'only read' : 'edit, add and delete'} in it.`
      })
      const others = state.members.filter((member) => member.account !== this.sharing.accountId)
      if (others.length > 0) contentEl.createEl('p', { text: `It is shared with ${list(others.map((member) => this.sharing.nameOf(member.account)))} as well.` })
      contentEl.createEl('p', {
        cls: 'setting-item-description',
        text: 'Making your own copy ends the share for you and keeps every note as one of your own, with the history you could read. To keep nothing, delete the folder.'
      })
      new Setting(contentEl).addButton((button) =>
        button
          .setButtonText('Make my own copy')
          .setWarning()
          .onClick(() => void busy(button, () => this.detach()))
      )
      return
    }
    const links = this.links
    const linked = links !== null && links.listed.length > 0
    if (state.members.length === 0) {
      contentEl.createEl('p', { text: linked ? 'No contact has access to this folder; links do, below.' : 'Only you have access to this folder.' })
    }
    for (const member of state.members) {
      new Setting(contentEl)
        .setName(this.sharing.nameOf(member.account))
        .addDropdown((dropdown) =>
          dropdown
            .addOption('write', 'Can edit, add and delete')
            .addOption('read', 'Can read')
            .setValue(member.role)
            .onChange((value) => void this.setRole(member.account, value as ShareRole))
        )
        .addButton((button) =>
          button
            .setButtonText('Remove')
            .setWarning()
            .onClick(() => void busy(button, () => this.revoke(member.account)))
        )
    }
    if (links && linked) {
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
    if (state.members.length > 0 || linked) {
      new Setting(contentEl)
        .setName('Stop sharing the folder')
        .setDesc('Ends the share for everyone, its links included; each of them keeps the folder as their own. Your notes stay yours.')
        .addButton((button) =>
          button
            .setButtonText('Stop sharing')
            .setWarning()
            .onClick(() => void busy(button, () => this.end()))
        )
    }
  }

  /** The folder's links - only its owner's to list; anything that fails here leaves the people shown as ever. */
  private async loadLinks(): Promise<{ base: string; listed: LinkInfo[]; recorded: ShareLinkRecord[] } | null> {
    if (this.folders.folderAt(this.path)?.folder.owner) return null
    try {
      const base = await this.sharing.linkBase()
      return base ? { base, ...(await this.sharing.linksOf(folderRoom(this.folderId))) } : null
    } catch (error) {
      log.warn(`${this.path}: listing its links failed`, error)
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
        await this.folders.revokeLink(this.folderId, linkId)
        new Notice('The link was revoked. Whoever opens it now sees that it ended.')
      } catch (error) {
        log.error(`${this.path}: revoking a link failed`, error)
        new Notice(`Revoking the link failed: ${error instanceof Error ? error.message : String(error)}`, 10_000)
        return
      }
      await this.reload()
    })
  }

  private async setRole(account: string, role: ShareRole): Promise<void> {
    try {
      await this.folders.setRole(this.folderId, account, role)
      new Notice(`${this.sharing.nameOf(account)} can now ${role === 'read' ? 'only read' : 'edit'} the folder ${baseName(this.path)}.`)
    } catch (error) {
      new Notice(`Changing access failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    await this.reload()
  }

  private async revoke(account: string): Promise<void> {
    try {
      await this.folders.revoke(this.folderId, account)
      new Notice(`${this.sharing.nameOf(account)} no longer has access to the folder ${baseName(this.path)}.`)
    } catch (error) {
      new Notice(`Removing access failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    await this.reload()
  }

  private async end(): Promise<void> {
    try {
      await this.folders.end(this.folderId)
      new Notice(`The folder ${baseName(this.path)} is no longer shared. Everyone who had it keeps their copy.`)
      this.close()
    } catch (error) {
      new Notice(`Stopping the share failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async detach(): Promise<void> {
    try {
      await this.folders.detach(this.folderId)
      new Notice(`The folder ${baseName(this.path)} is now yours. The share ended for you; the others keep theirs.`)
      this.close()
    } catch (error) {
      new Notice(`Making a copy failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  onClose(): void {
    this.contentEl.empty()
  }
}

/**
 * Over everything, on every device of the account until answered on one: a
 * note moved into a shared folder becomes visible to the others only once
 * someone said so. Answered elsewhere, or moved again, it closes by itself.
 */
export class MoveInModal extends Modal {
  private answer: MoveInAnswer | null = null
  private withLinked = false
  private settle: (answer: MoveInAnswer | null) => void = () => undefined
  readonly answered: Promise<MoveInAnswer | null>

  constructor(
    app: App,
    private readonly question: MoveInQuestion
  ) {
    super(app)
    this.answered = new Promise((resolve) => {
      this.settle = resolve
    })
    void question.moot.then(() => this.close())
  }

  onOpen(): void {
    const { question } = this
    const note = baseName(question.path)
    const folder = baseName(question.folderPath)
    this.titleEl.setText(question.copy ? `Copy "${note}" into the shared folder?` : `Share "${note}"?`)
    const { contentEl } = this
    const everyone = question.people.length > 0 ? `everyone the folder is shared with - ${list(question.people)} -` : 'everyone the folder is shared with'
    contentEl.createEl('p', {
      text: question.copy
        ? `"${note}" was moved into "${folder}", a folder someone shares with you. Copied in, it becomes a note of the folder, owned by the folder's owner, and ${everyone} can read it and everything written in it from then on. Your own note ends here. Its earlier versions do not go along: the folder gets the text as it is now, and its history stays with you.`
        : `"${note}" was moved into "${folder}", which you share. Shared, ${everyone} sees it and everything written in it from now on. Its earlier versions stay yours: nobody sees what it said before.`
    })
    if (question.files.length > 0) {
      contentEl.createEl('p', {
        text: `It embeds or links ${question.files.length === 1 ? 'a file' : `${question.files.length} files`} outside the folder, which go${question.files.length === 1 ? 'es' : ''} along with it - everyone in the folder gets ${question.files.length === 1 ? 'it' : 'them'}:`
      })
      const files = contentEl.createEl('ul', { cls: 'mycel-linked-notes' })
      for (const file of question.files) files.createEl('li', { text: file })
    }
    this.renderLinked(contentEl)
    const slash = question.backTo.lastIndexOf('/')
    const where =
      slash < 0
        ? `at the top of the vault, as "${question.backTo}"`
        : `into "${question.backTo.slice(0, slash)}", as "${question.backTo.slice(slash + 1)}"`
    contentEl.createEl('p', {
      cls: 'setting-item-description',
      text: `Until you decide it stays here, unshared. "Move it back" puts it ${where} - and nobody ever sees it.`
    })
    const buttons: ButtonComponent[] = []
    new Setting(contentEl)
      .addButton((button) => {
        buttons.push(button)
        button.setButtonText('Move it back').onClick(() => this.choose('back'))
      })
      .addButton((button) => {
        buttons.push(button)
        button
          .setButtonText(question.copy ? 'Copy it in' : 'Share it')
          .setCta()
          .onClick(() => this.choose('share'))
      })
  }

  /** Only when it links to notes outside the folder; those that cannot go along are listed with the reason. */
  private renderLinked(contentEl: HTMLElement): void {
    const { linked, strangers } = this.question
    if (linked.length === 0) return
    const shareable = linked.filter((note) => note.docId).length
    const setting = new Setting(contentEl).setName('Also share the notes it links to')
    if (shareable === 0) {
      setting.setDesc(`It links to ${notes(linked.length)} outside the folder, none of which can be shared:`)
    } else {
      const missing =
        strangers > 0 ? ` ${strangers === 1 ? 'One person' : `${strangers} people`} in the folder ${strangers === 1 ? 'is' : 'are'} not among your contacts and get${strangers === 1 ? 's' : ''} none of them.` : ''
      setting
        .setDesc(
          `The ${notes(shareable)} outside the folder it links to, and the notes those link to, are shared with everyone in the folder as well - now, once, each with the access they have in the folder and without earlier versions. They stay where they are and remain yours; they land in the others' share folder. Notes linked later do not go along.${missing}`
        )
        .addToggle((toggle) =>
          toggle.setValue(this.withLinked).onChange((value) => {
            this.withLinked = value
          })
        )
    }
    const list = contentEl.createEl('ul', { cls: 'mycel-linked-notes' })
    for (const note of linked) {
      const item = list.createEl('li', { text: note.path })
      if (note.reason) item.createSpan({ cls: 'mycel-linked-reason', text: ` - ${note.reason}` })
    }
  }

  private choose(choice: 'share' | 'back'): void {
    this.answer = { choice, withLinked: choice === 'share' && this.withLinked }
    this.close()
  }

  onClose(): void {
    this.contentEl.empty()
    this.settle(this.answer)
  }
}

/** After a crash: a note of the owner's lies outside its shared folder while still shared there. */
export class OutsideModal extends Modal {
  private answer: 'end' | 'back' | null = null
  private settle: (answer: 'end' | 'back' | null) => void = () => undefined
  readonly answered: Promise<'end' | 'back' | null>

  constructor(
    app: App,
    private readonly question: OutsideQuestion
  ) {
    super(app)
    this.answered = new Promise((resolve) => {
      this.settle = resolve
    })
    void question.moot.then(() => this.close())
  }

  onOpen(): void {
    const note = baseName(this.question.path)
    const folder = baseName(this.question.folderPath)
    this.titleEl.setText(`"${note}" lies outside its shared folder`)
    this.contentEl.createEl('p', {
      text: `"${note}" was moved out of "${folder}", but is still shared there with ${list(this.question.people)}. Moving it out ends its share: they keep their copy, and what you write from then on stays yours.`
    })
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText('Move it back').onClick(() => this.choose('back')))
      .addButton((button) =>
        button
          .setButtonText('End its share')
          .setWarning()
          .onClick(() => this.choose('end'))
      )
  }

  private choose(answer: 'end' | 'back'): void {
    this.answer = answer
    this.close()
  }

  onClose(): void {
    this.contentEl.empty()
    this.settle(this.answer)
  }
}
