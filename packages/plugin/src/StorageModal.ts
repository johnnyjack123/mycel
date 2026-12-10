import { Modal, Platform, Setting, type App } from 'obsidian'
import { busy } from './busy'

/**
 * Over everything: the sync stopped because this device's databases do not open (`sync/storage.ts`, 1.0.9). On an iPad
 * only "see the console" said so before, and the device looked connected while nothing synced.
 */
export class StorageModal extends Modal {
  constructor(
    app: App,
    private readonly problem: string,
    /** Starts the sync again; whether the databases opened. */
    private readonly retry: () => Promise<boolean>,
    private readonly closed: () => void
  ) {
    super(app)
  }

  onOpen(): void {
    const { contentEl } = this
    this.titleEl.setText('Mycel stopped syncing')
    contentEl.createEl('p', {
      text: "The system closed the database Mycel keeps on this device, and it does not open again. On an iPhone or iPad this happens when memory runs short while Obsidian is in the background, and only a new start of Obsidian opens it again."
    })
    contentEl.createEl('p', {
      text: Platform.isMobile
        ? 'Close Obsidian completely - swipe it away in the app switcher - and open it again. The sync then carries on where it stopped.'
        : 'Close Obsidian and open it again. The sync then carries on where it stopped.'
    })
    contentEl.createEl('p', {
      text: 'Nothing is lost: what you write meanwhile is in your notes and files, and goes to your other devices once the sync runs again.'
    })
    contentEl.createEl('p', { text: `What the device said: ${this.problem}`, cls: 'setting-item-description' })
    const outcome = contentEl.createEl('p')
    new Setting(contentEl)
      .addButton((button) =>
        button
          .setButtonText('Try again')
          .setCta()
          .onClick(() =>
            void busy(button, async () => {
              outcome.setText('')
              if (await this.retry()) {
                this.close()
                return
              }
              outcome.setText('It still does not open. Restart Obsidian.')
            })
          )
      )
      .addButton((button) => button.setButtonText('Close').onClick(() => this.close()))
  }

  onClose(): void {
    this.contentEl.empty()
    this.closed()
  }
}
