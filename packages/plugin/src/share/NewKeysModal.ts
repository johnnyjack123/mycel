import { App, Modal, Setting } from 'obsidian'
import { destructive } from '../buttons.js'

/**
 * A friend code with other keys for a contact who, as far as this account knows, did not replace theirs (0.9.45, audit
 * 9, M1): their word that they replaced them never reached this device - replaced twice while it was away, say. Refused
 * outright, the two could only connect again by removing the contact, which ends every share. Taken only once the person
 * says the code came from that contact themselves: the trust a new contact's code asks for, said out loud.
 */
export class NewKeysModal extends Modal {
  private decided = false

  constructor(
    app: App,
    private readonly contactName: string,
    private readonly decide: (take: boolean) => void
  ) {
    super(app)
  }

  onOpen(): void {
    const { contentEl, contactName } = this
    this.titleEl.setText(`New keys for ${contactName}?`)
    contentEl.createEl('p', {
      text: `This code carries other keys than the ones you know for ${contactName}, and no word of theirs that they replaced them has reached this device. They may have replaced them while it was away.`
    })
    contentEl.createEl('p', {
      text: `Only take it if ${contactName} gave you this code themselves - in person, or over a way of talking you trust. Taken, everything you share with each other uses the new keys; someone else's code would make them the one you share with.`
    })
    new Setting(contentEl)
      .addButton((button) => button.setButtonText('Cancel').onClick(() => this.close()))
      .addButton((button) =>
        destructive(button.setButtonText(`It is from ${contactName}: take it`))
          .onClick(() => {
            this.decided = true
            this.decide(true)
            this.close()
          })
      )
  }

  onClose(): void {
    this.contentEl.empty()
    if (!this.decided) this.decide(false)
  }
}
