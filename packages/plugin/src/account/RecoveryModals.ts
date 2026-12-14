import { App, Modal, Setting, TextComponent } from 'obsidian'
import { Notice } from '../notices.js'
import { busy, type BusyButton } from '../busy'
import { PasswordReveal } from './reveal'
import type { RecoveryCheck } from './Session.js'
import { destructive } from '../buttons.js'

/**
 * A new recovery code, its Copy button and "I have written it down" - in a
 * window of its own, and as a step of the setup wizard. `noted`: told whenever
 * the switch moves; whoever shows it lets the person on only once it is on.
 */
export function showRecoveryCode(containerEl: HTMLElement, code: string, noted: (value: boolean) => void, initially = false): void {
  containerEl.createEl('p', {
    text: 'The code alone opens your account - your name and password are not needed with it. Keep it apart from your password: on paper, or in a password manager under its own entry. It is shown only now.'
  })
  const shown = containerEl.createDiv({ cls: 'mycel-recovery-code mycel-code', text: code })
  shown.setAttr('aria-label', 'Recovery code')
  new Setting(containerEl).addButton((button) =>
    button.setButtonText('Copy').onClick(() => {
      void navigator.clipboard.writeText(code).then(
        () => new Notice('Recovery code copied.'),
        () => new Notice('Copying failed; select the code and copy it by hand.')
      )
    })
  )
  new Setting(containerEl).setName('I have written it down').addToggle((toggle) => toggle.setValue(initially).onChange(noted))
}

/**
 * Shows a recovery code, once: it is not kept anywhere it could be shown
 * again. "Done" waits for the person to say they wrote it down; closing the
 * dialog otherwise is allowed - a new code can be made at any time.
 */
export class RecoveryCodeModal extends Modal {
  private settle: () => void = () => {}
  /** Settled once the dialog is gone, however it was closed. */
  readonly closed = new Promise<void>((resolve) => (this.settle = resolve))

  constructor(
    app: App,
    private readonly code: string,
    private readonly intro: string,
    /** Once the dialog is gone, however it was closed. */
    private readonly onDone: (() => void) | null = null
  ) {
    super(app)
  }

  onOpen(): void {
    this.titleEl.setText('Your recovery code')
    this.contentEl.createEl('p', { text: this.intro })
    let noted = false
    let done: { setDisabled(disabled: boolean): unknown } | null = null
    showRecoveryCode(this.contentEl, this.code, (value) => {
      noted = value
      done?.setDisabled(!noted)
    })
    new Setting(this.contentEl).addButton((button) => {
      done = button
      button
        .setButtonText('Done')
        .setCta()
        .setDisabled(true)
        .onClick(() => {
          if (noted) this.close()
        })
    })
  }

  onClose(): void {
    this.contentEl.empty()
    this.settle()
    this.onDone?.()
  }
}

const CHECKED: Record<RecoveryCheck, { fine: boolean; text: string }> = {
  valid: { fine: true, text: 'This code works: it opens your account with the keys it uses now. It was not used up and goes on working.' },
  unknown: {
    fine: false,
    text: 'The server does not know this code: a newer one replaced it, it was used or deleted - or a character is wrong. Check it, or make a new one.'
  },
  'not-a-code': { fine: false, text: 'That is not a recovery code. Check it for a typo.' },
  'other-account': { fine: false, text: 'This code works, but for another account on this server - not the one this device is signed in to.' },
  'other-keys': {
    fine: false,
    text: 'This code opens your account, but not with the keys it uses now: a recovery with it would lose them. Make a new one.'
  }
}

/**
 * Whether a recovery code still works, without spending it (1.0.5, asked for by the user): the answer shown in the
 * window, which stays open for another code.
 */
export class RecoveryCheckModal extends Modal {
  private code = ''
  private busy = false
  private resultEl: HTMLElement | null = null

  constructor(
    app: App,
    private readonly check: (code: string) => Promise<RecoveryCheck>
  ) {
    super(app)
  }

  onOpen(): void {
    this.titleEl.setText('Check a recovery code')
    this.contentEl.createEl('p', {
      text: 'Whether a recovery code still opens your account. Nothing is used up and nothing changes: the code goes on working. A code the server does not know counts like a wrong password - after many, this address is blocked for a while.'
    })
    const setting = new Setting(this.contentEl).setName('Recovery code')
    const text = new TextComponent(setting.controlEl)
    text.inputEl.addClass('mycel-code')
    text.onChange((value) => {
      this.code = value.trim()
    })
    let action: BusyButton | null = null
    text.inputEl.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') void this.submit(action)
    })
    new Setting(this.contentEl).addButton((button) => {
      action = button
      button
        .setButtonText('Check')
        .setCta()
        .onClick(() => void this.submit(button))
    })
    this.resultEl = this.contentEl.createDiv({ cls: 'mycel-recovery-check' })
    window.setTimeout(() => text.inputEl.focus(), 0)
  }

  private async submit(button: BusyButton | null): Promise<void> {
    if (this.busy || !this.code) return
    this.busy = true
    this.resultEl?.empty()
    try {
      let found: RecoveryCheck = 'unknown'
      await busy(button, async () => {
        found = await this.check(this.code)
      })
      const { fine, text } = CHECKED[found]
      this.resultEl?.createDiv({ cls: fine ? 'mycel-recovery-check-fine' : 'mycel-recovery-check-problem', text })
    } catch (error) {
      this.resultEl?.createDiv({
        cls: 'mycel-recovery-check-problem',
        text: `Checking failed: ${error instanceof Error ? error.message : String(error)}`
      })
    } finally {
      this.busy = false
    }
  }

  onClose(): void {
    this.code = ''
    this.contentEl.empty()
  }
}

/** Asks for the current password before something that replaces what the server keeps for the account. */
export class PasswordPromptModal extends Modal {
  private password = ''
  private busy = false

  constructor(
    app: App,
    private readonly title: string,
    private readonly description: string,
    private readonly action: string,
    private readonly run: (password: string) => Promise<void>,
    private readonly warning = false
  ) {
    super(app)
  }

  onOpen(): void {
    this.titleEl.setText(this.title)
    this.contentEl.createEl('p', { text: this.description })
    const reveal = new PasswordReveal()
    const setting = new Setting(this.contentEl).setName('Current password')
    const text = new TextComponent(setting.controlEl)
    text.onChange((value) => {
      this.password = value
    })
    reveal.attach(setting, text.inputEl)
    let action: BusyButton | null = null
    text.inputEl.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') void this.submit(action)
    })
    new Setting(this.contentEl).addButton((button) => {
      action = button
      button.setButtonText(this.action).onClick(() => void this.submit(button))
      if (this.warning) destructive(button)
      else button.setCta()
    })
    window.setTimeout(() => text.inputEl.focus(), 0)
  }

  private async submit(button: BusyButton | null): Promise<void> {
    if (this.busy || !this.password) return
    this.busy = true
    try {
      await busy(button, () => this.run(this.password))
      this.close()
    } catch (error) {
      new Notice(`Mycel: ${error instanceof Error ? error.message : String(error)}`, 8_000)
    } finally {
      this.busy = false
    }
  }

  onClose(): void {
    this.password = ''
    this.contentEl.empty()
  }
}
