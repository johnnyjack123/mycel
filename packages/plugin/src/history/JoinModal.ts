import { App, ButtonComponent, DropdownComponent, Modal, Setting, setIcon } from 'obsidian'
import { pathKey } from '@mycel/shared'
import type { JoinChoice, JoinDecision, JoinPlan, JoinResult, JoinSide, JoinStage } from '../sync/Joining'
import { ALIKE_LOW, type MoveCandidate, type MoveQuestion } from '../sync/Moves.js'
import { MoveCompareModal, single, type CompareSource } from './MovesModal.js'
import { ConfirmModal } from './TimeMachineModals.js'
import { alikeText, changedText } from './when.js'
import { destructive } from '../buttons.js'

/** What the window says about where things are. */
export interface JoinModalInfo {
  /** The vault's name on the server. */
  vaultName: string
  /** Where the copy of the vault goes. */
  backupFolder: string
  retentionDays(): number
  /** "Try again" after a copy that failed. */
  again(): void
  /** Both sides of a move, for "View"; null while the sync that would read them is not there. */
  compare?(question: MoveQuestion, candidate: MoveCandidate): CompareSource | null
}

/** What was said about a move: the same as one of its candidates (by index), keeping a place, or different. */
type MoveSaid = { same: number; keep: 'here' | 'server' } | 'different'

function saidAlike(a: MoveSaid | undefined, b: MoveSaid): boolean {
  if (a === undefined || a === 'different' || b === 'different') return a === b
  return a.same === b.same && a.keep === b.keep
}

/** Paths listed per group; a vault of thousands lists the first ones. */
const LISTED_MAX = 300
/** Up to so many pairs of moves are shown at once; more are folded under the buttons that say for all of them. */
const PAIRS_OPEN = 10

function size(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

function notesAndFiles(notes: number, files: number): string {
  return `${count(notes, 'note', 'notes')} and ${count(files, 'file', 'files')}`
}

/**
 * A device meeting a vault on the server for the first time (`Joining`): the comparison while it
 * runs, what it found with what each choice does, the copy and the choice being carried out, and
 * what came of it - one window over everything, from the first step to the last. Closed while
 * comparing, it comes back with what was found; closed while a choice is carried out, it comes
 * back to say it is done. Closed while asking, it decides nothing: the sync waits.
 */
export class JoinModal extends Modal {
  private plan: JoinPlan | null = null
  private result: JoinResult | null = null
  private stage: { stage: JoinStage; done: number; total: number } | null = null
  private resolve: ((choice: JoinDecision) => void) | null = null
  /** What was chosen here, for the words while it is carried out. */
  private chosen: JoinChoice | null = null
  /** What was said about each move so far, by its question's id; nothing said is undecided (M4). */
  private readonly said = new Map<string, MoveSaid>()
  /** The dropdown of each move, set again by the buttons for all of them. */
  private readonly moveDropdowns = new Map<string, DropdownComponent>()
  private shown = false
  /** Closed by the person while nothing was asked: not opened again for progress alone. */
  private dismissed = false
  private progressEl: HTMLElement | null = null
  /** Where the counts are drawn above the moves and below them, drawn again whenever a move is said. */
  private countsEl: HTMLElement | null = null
  private restEl: HTMLElement | null = null

  constructor(
    app: App,
    private readonly info: JoinModalInfo,
    /** Closed with nothing more to come. */
    private readonly gone: () => void
  ) {
    super(app)
  }

  progress(stage: JoinStage, done: number, total: number): void {
    const before = this.stage?.stage
    this.stage = { stage, done, total }
    if (this.resolve || this.result) return
    if (!this.shown) {
      if (!this.dismissed) this.open()
      return
    }
    if (before === stage && this.progressEl) this.progressEl.setText(this.progressText())
    else this.render()
  }

  ask(plan: JoinPlan): Promise<JoinDecision> {
    this.plan = plan
    this.result = null
    this.dismissed = false
    this.said.clear()
    return new Promise((resolve) => {
      this.resolve = resolve
      if (this.shown) this.render()
      else this.open()
    })
  }

  finished(result: JoinResult): void {
    this.result = result
    this.dismissed = false
    if (this.shown) this.render()
    else this.open()
  }

  onOpen(): void {
    this.shown = true
    this.modalEl.addClass('mycel-join')
    this.render()
  }

  onClose(): void {
    this.shown = false
    this.contentEl.empty()
    this.progressEl = null
    if (this.resolve) {
      const resolve = this.resolve
      this.resolve = null
      resolve({ choice: 'later', moves: [] })
      this.gone()
    } else if (this.result) {
      this.gone()
    } else {
      this.dismissed = true
    }
  }

  /** A choice that carries the moves along: asked first when some were left undecided, which then count as different. */
  private async choose(choice: Exclude<JoinChoice, 'later'>): Promise<void> {
    const open = (this.plan?.moves ?? []).filter((q) => !this.said.has(q.id)).length
    if (open > 0) {
      const sure = await new ConfirmModal(
        this.app,
        'Some moves are not decided',
        `${open === 1 ? 'One pair under "Moved, most likely" is' : `${open} pairs under "Moved, most likely" are`} not decided yet. ${open === 1 ? 'It counts' : 'They count'} as different: both kept, each at its own place, as two notes or files.`,
        'Go on'
      ).ask()
      if (!sure) return
    }
    this.pick(choice)
  }

  private pick(choice: JoinChoice): void {
    const resolve = this.resolve
    if (!resolve) return
    this.resolve = null
    this.chosen = choice
    const moves: JoinDecision['moves'] = []
    for (const question of this.plan?.moves ?? []) {
      const said = this.said.get(question.id)
      const candidate = said && said !== 'different' ? question.candidates[said.same] : undefined
      if (said && said !== 'different' && candidate) moves.push({ id: question.id, answer: { kind: 'moved', to: candidate.path, keep: said.keep } })
    }
    resolve({ choice, moves: choice === 'later' ? [] : moves })
    if (choice === 'later') {
      this.result = null
      this.close()
      this.gone()
      return
    }
    this.stage = null
    this.renderWorking()
  }

  private render(): void {
    if (!this.shown) return
    this.contentEl.empty()
    this.progressEl = null
    this.countsEl = null
    this.restEl = null
    if (this.result) this.renderResult(this.result)
    else if (this.resolve && this.plan) this.renderPlan(this.plan)
    else this.renderWorking()
  }

  private progressText(): string {
    const stage = this.stage
    if (!stage) return 'Starting…'
    if (stage.total === 0) return 'Nothing to do.'
    return `${stage.done} of ${stage.total}`
  }

  private renderWorking(): void {
    const { contentEl } = this
    contentEl.empty()
    const stage = this.stage?.stage ?? null
    if (stage === null) {
      // Chosen a moment ago: the copy or the choice takes over from here.
      this.titleEl.setText('Connecting this vault')
      contentEl.createEl('p', { text: 'One moment…' })
      return
    }
    if (stage === 'compare') {
      this.titleEl.setText('Comparing this vault with the server')
      contentEl.createEl('p', {
        text: `This device has not synced with "${this.info.vaultName}" on the server before. Mycel compares the two first - every note and file both have is read on both sides. Nothing is changed meanwhile.`
      })
    } else if (stage === 'backup') {
      this.titleEl.setText('Copying this vault')
      contentEl.createEl('p', { text: `A copy of every file of this vault, before anything is changed, into ${this.info.backupFolder}.` })
    } else if (this.chosen === 'here') {
      this.titleEl.setText('Overwriting the server with this vault')
      contentEl.createEl('p', {
        text: "Notes and files that differ go up in this vault's version, the server's backed up first; what only the server has is deleted there."
      })
    } else {
      this.titleEl.setText("Taking the server's version")
      contentEl.createEl('p', { text: 'Notes and files that differ take the server\'s version; what only this vault has goes to the trash.' })
    }
    this.progressEl = contentEl.createEl('p', { cls: 'mycel-join-progress', text: this.progressText() })
    contentEl.createEl('p', {
      cls: 'setting-item-description',
      text:
        stage === 'compare'
          ? 'You can close this window; it comes back with what was found.'
          : 'You can close this window; it comes back to say when it is done.'
    })
  }

  private renderPlan(plan: JoinPlan): void {
    const { contentEl } = this
    const { notes, files } = plan
    const name = this.info.vaultName
    switch (plan.kind) {
      case 'upload':
        this.titleEl.setText('Upload this vault?')
        contentEl.createEl('p', {
          text: `"${name}" on the server is empty. This vault goes up as it is: ${notesAndFiles(notes.onlyHere.length, files.onlyHere.length)}.`
        })
        break
      case 'download':
        this.titleEl.setText('Download the vault?')
        contentEl.createEl('p', {
          text: `This vault is empty. Everything comes from "${name}" on the server: ${notesAndFiles(notes.onlyThere.length, files.onlyThere.length)}.`
        })
        break
      case 'same':
        this.titleEl.setText('This vault matches the server')
        contentEl.createEl('p', {
          text: `Every note and file this vault has, "${name}" on the server has alike.${
            notes.onlyThere.length + files.onlyThere.length > 0
              ? ` What only the server has comes down: ${notesAndFiles(notes.onlyThere.length, files.onlyThere.length)}.`
              : ''
          }`
        })
        break
      case 'related':
        this.titleEl.setText('This vault and the server differ')
        contentEl.createEl('p', {
          text: `This vault and "${name}" on the server have most names in common, but not everything alike - another state of the same vault, most likely. Nothing has been changed yet.`
        })
        break
      case 'unrelated':
        this.titleEl.setText('This vault and the server have almost nothing in common')
        contentEl.createEl('p', {
          text: `Hardly a note or file has the same name in this vault and in "${name}" on the server. Nothing has been changed yet.`
        })
        contentEl.createEl('p', {
          text: 'Another vault? Choose "Not now" and give it a name of its own: Settings → Mycel → Account, "Vault on the server". A vault Obsidian has just made, with nothing but its welcome note, is best replaced by the server\'s.'
        })
        break
      case 'empty':
        break
    }

    this.countsEl = contentEl.createDiv()
    if (plan.moves.length > 0) this.moves(contentEl, plan.moves)
    this.restEl = contentEl.createDiv()
    this.renderCounts()
  }

  /**
   * Everything that counts, as the moves said so far make it: a pair said the same is one note or file from then on, alike
   * on both sides or differing, no longer one only here and one only on the server - and nearly everything only one side
   * has may be such a pair (the user, 2026-12-20). Drawn again whenever a move is said.
   */
  private renderCounts(): void {
    const { countsEl, restEl, plan: found } = this
    if (!countsEl || !restEl || !found) return
    countsEl.empty()
    restEl.empty()
    const plan = this.effective(found)
    if (plan.kind === 'same' || plan.kind === 'related' || plan.kind === 'unrelated') this.table(countsEl, plan)
    if (plan.kind === 'related' || plan.kind === 'unrelated') this.summary(restEl, plan, plan.notes.different.length - found.notes.different.length)
    this.lists(restEl, plan)
    this.choices(restEl, plan)
  }

  /**
   * The plan as the moves said so far make it - as `Joining.placeMoves` will: each pair said the same one path, at the
   * place kept, alike when identical and differing otherwise; a file here taken for two of the server's only the first.
   */
  private effective(plan: JoinPlan): JoinPlan {
    const copy = (side: JoinSide): JoinSide => ({
      same: [...side.same],
      different: [...side.different],
      unknown: [...side.unknown],
      onlyHere: [...side.onlyHere],
      onlyThere: [...side.onlyThere]
    })
    const notes = copy(plan.notes)
    const files = copy(plan.files)
    const used = new Set<string>()
    for (const question of plan.moves) {
      const said = this.said.get(question.id)
      const candidate = said && said !== 'different' ? question.candidates[said.same] : undefined
      if (!said || said === 'different' || !candidate || used.has(pathKey(candidate.path))) continue
      used.add(pathKey(candidate.path))
      const side = question.kind === 'note' ? notes : files
      side.onlyHere = side.onlyHere.filter((path) => path !== candidate.path)
      side.onlyThere = side.onlyThere.filter((path) => path !== question.path)
      ;(candidate.alike === 1 ? side.same : side.different).push(said.keep === 'here' ? candidate.path : question.path)
    }
    return { ...plan, notes, files }
  }

  private choices(contentEl: HTMLElement, plan: JoinPlan): void {
    const { notes, files } = plan
    const differ = notes.different.length + notes.unknown.length + files.different.length
    const onlyHere = notes.onlyHere.length + files.onlyHere.length
    if (plan.backup.files > 0) {
      const days = this.info.retentionDays()
      contentEl.createEl('p', {
        cls: 'mycel-join-backup',
        text: `Whatever you choose, a copy of every file of this vault goes first into ${this.info.backupFolder} - ${count(plan.backup.files, 'file', 'files')}, ${size(plan.backup.bytes)} - and is kept ${
          days > 0 ? `for ${count(days, 'day', 'days')}` : 'until you delete it'
        } (Settings → Mycel → All devices, "Keep backups for").`
      })
    }

    const choices = contentEl.createDiv({ cls: 'mycel-join-choices' })
    if (plan.kind === 'related' || plan.kind === 'unrelated') {
      new Setting(choices)
        .setName('Merge both')
        .setDesc(
          differ > 0
            ? 'Nothing is lost: what only one side has goes to the other, and what differs keeps both versions, as listed above.'
            : 'Nothing is lost: what only one side has goes to the other.'
        )
        .addButton((button) =>
          button
            .setButtonText('Merge')
            .setCta()
            .onClick(() => void this.choose('merge'))
        )
      new Setting(choices)
        .setName("Take the server's version")
        .setDesc(
          `This vault becomes what the server has: ${count(differ, 'note or file that differs takes', 'notes and files that differ take')} the server's version${
            onlyHere > 0 ? `, and ${count(onlyHere, 'note or file', 'notes and files')} only this vault has ${onlyHere === 1 ? 'goes' : 'go'} to the trash` : ''
          }. Nothing of this vault reaches the server or your other devices. For an older copy of the vault, or a new one.`
        )
        .addButton((button) =>
          destructive(button.setButtonText("Take the server's"))
            .onClick(() => void this.choose('server'))
        )
      this.overwriteChoice(choices, plan)
    } else {
      const label = plan.kind === 'upload' ? 'Upload' : plan.kind === 'download' ? 'Download' : 'Connect'
      new Setting(choices).addButton((button) =>
        button
          .setButtonText(label)
          .setCta()
          .onClick(() => void this.choose('merge'))
      )
      // The same state, but the server has more: what it has besides may be what went wrong.
      if (plan.kind === 'same' && plan.notes.onlyThere.length + plan.files.onlyThere.length > 0) this.overwriteChoice(choices, plan)
    }
    new Setting(choices)
      .setName('Not now')
      .setDesc('Nothing syncs on this device until you choose. The command "Mycel: Compare this vault with the server…" brings this back.')
      .addButton((button) => button.setButtonText('Not now').onClick(() => this.pick('later')))
  }

  /**
   * The other direction of taking the server's version (the user, 2026-11-13; built 0.9.33): for
   * when the server's state went wrong. Asked again before: it changes the vault for every device.
   */
  private overwriteChoice(containerEl: HTMLElement, plan: JoinPlan): void {
    const { notes, files } = plan
    const differ = notes.different.length + notes.unknown.length + files.different.length
    const gone = notes.onlyThere.length + files.onlyThere.length
    const what = [
      differ > 0 ? `${count(differ, 'note or file that differs takes', 'notes and files that differ take')} this vault's version` : '',
      gone > 0 ? `${count(gone, 'note or file', 'notes and files')} only the server has ${gone === 1 ? 'is' : 'are'} deleted there` : ''
    ]
      .filter(Boolean)
      .join(', and ')
    new Setting(containerEl)
      .setName('Overwrite the server with this vault')
      .setDesc(
        `The server becomes what this vault has${what ? `: ${what}` : ''}. Your other devices follow; what was changed on them since stays. What the server had stays restorable from the trash and the Time Machine. Shared notes - yours with others, or others' with you - and shared folders are merged as ever. For when the server's state went wrong.`
      )
      .addButton((button) =>
        destructive(button.setButtonText('Overwrite the server'))
          .onClick(() => void this.confirmOverwrite(what))
      )
  }

  private async confirmOverwrite(what: string): Promise<void> {
    const sure = await new ConfirmModal(
      this.app,
      'Overwrite the server with this vault?',
      `${what ? `${what.charAt(0).toUpperCase()}${what.slice(1)}. ` : ''}This changes the vault for all your devices, not only this one. A copy of this vault is made first, and what the server had stays restorable from the trash and the Time Machine.`,
      'Overwrite the server'
    ).ask()
    if (sure) await this.choose('here')
  }

  /**
   * Notes and files only one side has, of a name the other side has elsewhere (docs/MOVES.md, case c): one row each, said
   * the same - at whose place - or different. Nothing is chosen for the person (M4); undecided counts as different.
   */
  private moves(containerEl: HTMLElement, questions: MoveQuestion[]): void {
    this.moveDropdowns.clear()
    const box = containerEl.createDiv({ cls: 'mycel-join-moves' })
    // Which of the buttons for all of them says what is chosen now, after a single pair was changed too (1.2.3).
    const marks: Array<() => void> = []
    const recount = (): void => {
      for (const mark of marks) mark()
      this.renderCounts()
    }
    box.createDiv({ cls: 'mycel-join-summary-title', text: `Moved, most likely (${questions.length})` })
    box.createEl('p', {
      cls: 'setting-item-description',
      text: 'These lie in another folder here than on the server, under the same name - moved on one side, most likely. The same: they become one note or file, at the place you choose, and the choice below treats it as any that differs - merging keeps the text of both. Different: both are kept, each at its place. Undecided counts as different.'
    })
    const sure = questions.filter((q) => single(q) !== null)
    if (sure.length > 1) {
      const setting = new Setting(box).setName(`${sure.length} with one of their name, at least half alike`)
      const forAll = (text: string, of: MoveQuestion[], said: MoveSaid): void => {
        setting.addButton((button) => {
          button.setButtonText(text).onClick(() => {
            for (const question of of) this.setSaid(question, said)
            recount()
          })
          marks.push(() => {
            const chosen = of.every((question) => saidAlike(this.said.get(question.id), said))
            button.buttonEl.toggleClass('is-active', chosen)
            button.buttonEl.setAttr('aria-pressed', String(chosen))
          })
        })
      }
      forAll("All the same: this vault's places", sure, { same: 0, keep: 'here' })
      forAll("All the same: the server's places", sure, { same: 0, keep: 'server' })
      forAll('All different', questions, 'different')
      setting.settingEl.addClass('mycel-wrap-buttons')
      setting.settingEl.addClass('mycel-join-for-all')
      for (const mark of marks) mark()
    }
    // Folded when there are many, which the buttons above say for at once: on a phone the rows are a long way down to the
    // choices, and a list scrolling inside the scrolling window traps the finger.
    const pairs = box.createEl('details', { cls: 'mycel-join-moves-pairs' })
    pairs.open = questions.length <= PAIRS_OPEN
    pairs.createEl('summary', { text: `Each pair (${questions.length})` })
    const list = pairs.createDiv({ cls: 'mycel-join-moves-list' })
    for (const question of questions.slice(0, LISTED_MAX)) {
      const row = list.createDiv({ cls: 'mycel-join-move' })
      const there = row.createDiv({ cls: 'mycel-join-move-side' })
      there.createSpan({ cls: 'mycel-join-move-label', text: 'Server' })
      there.createSpan({ cls: 'mycel-join-move-path', text: question.path })
      there.createSpan({ cls: 'mycel-join-move-meta', text: changedText(question.changedAt) })
      question.candidates.forEach((candidate) => {
        const here = row.createDiv({ cls: 'mycel-join-move-side' })
        here.createSpan({ cls: 'mycel-join-move-label', text: 'Here' })
        here.createSpan({ cls: 'mycel-join-move-path', text: candidate.path })
        const meta = here.createSpan({ cls: 'mycel-join-move-meta', text: `${changedText(candidate.changedAt)} · ${alikeText(candidate.alike, question.kind)}` })
        if (candidate.alike !== null && candidate.alike < ALIKE_LOW) meta.createSpan({ cls: 'mycel-moves-low', text: question.kind === 'note' ? 'differs a lot' : 'other content' })
        const source = this.info.compare?.(question, candidate) ?? null
        if (source) new ButtonComponent(here).setButtonText('View').onClick(() => new MoveCompareModal(this.app, source).open())
      })
      const several = question.candidates.length > 1
      const dropdown = new DropdownComponent(row.createDiv({ cls: 'mycel-join-move-choice' }))
      dropdown.addOption('', 'Not decided')
      question.candidates.forEach((candidate, at) => {
        const which = several ? ` as ${candidate.path}` : ''
        dropdown.addOption(`${at}:here`, `The same${which} - keep this vault's place`)
        dropdown.addOption(`${at}:server`, `The same${which} - keep the server's place`)
      })
      dropdown.addOption('different', 'Different - keep both')
      const said = this.said.get(question.id)
      dropdown.setValue(said === undefined ? '' : said === 'different' ? 'different' : `${said.same}:${said.keep}`)
      dropdown.onChange((value) => {
        if (value === '') this.said.delete(question.id)
        else if (value === 'different') this.said.set(question.id, 'different')
        else {
          const [at, keep] = value.split(':')
          this.said.set(question.id, { same: Number(at), keep: keep === 'server' ? 'server' : 'here' })
        }
        recount()
      })
      this.moveDropdowns.set(question.id, dropdown)
    }
    if (questions.length > LISTED_MAX) {
      box.createEl('p', { cls: 'setting-item-description', text: `And ${questions.length - LISTED_MAX} more, which count as different unless set by the buttons above.` })
    }
  }

  private setSaid(question: MoveQuestion, said: MoveSaid): void {
    this.said.set(question.id, said)
    this.moveDropdowns.get(question.id)?.setValue(said === 'different' ? 'different' : `${said.same}:${said.keep}`)
  }

  private table(containerEl: HTMLElement, plan: JoinPlan): void {
    const table = containerEl.createEl('table', { cls: 'mycel-join-table' })
    const head = table.createEl('tr')
    for (const label of ['', 'The same', 'Differ', 'Only here', 'Only on the server']) head.createEl('th', { text: label })
    const row = (label: string, side: JoinSide): void => {
      const tr = table.createEl('tr')
      tr.createEl('th', { text: label })
      tr.createEl('td', { text: String(side.same.length) })
      tr.createEl('td', { text: side.unknown.length > 0 ? `${side.different.length + side.unknown.length} (${side.unknown.length} not compared)` : String(side.different.length) })
      tr.createEl('td', { text: String(side.onlyHere.length) })
      tr.createEl('td', { text: String(side.onlyThere.length) })
    }
    row('Notes', plan.notes)
    row('Files', plan.files)
  }

  /**
   * What "Merge both" does, before it is chosen: how much merges by itself and how much
   * is worth a look (the user, 2026-11-17) - told apart by `JoinPlan.merges`, which is what
   * the merge will do.
   */
  private summary(containerEl: HTMLElement, plan: JoinPlan, movedDiffer: number): void {
    const { notes, files, merges } = plan
    const box = containerEl.createDiv({ cls: 'mycel-join-summary' })
    box.createDiv({ cls: 'mycel-join-summary-title', text: 'If you merge both' })
    const line = (icon: string, cls: string, text: string): void => {
      const row = box.createDiv({ cls: `mycel-join-summary-row ${cls}` })
      setIcon(row.createSpan({ cls: 'mycel-join-summary-icon' }), icon)
      row.createSpan({ text })
    }
    const alike = notes.same.length + files.same.length
    const up = notes.onlyHere.length + files.onlyHere.length
    const down = notes.onlyThere.length + files.onlyThere.length
    if (alike + up + down > 0) {
      const parts = [
        alike > 0 ? `${alike} alike on both sides` : '',
        up > 0 ? `${up} only in this vault, which go${up === 1 ? 'es' : ''} up` : '',
        down > 0 ? `${down} only on the server, which come${down === 1 ? 's' : ''} down` : ''
      ].filter(Boolean)
      line('check', 'is-fine', `Nothing to decide for ${count(alike + up + down, 'note or file', 'notes and files')}: ${parts.join(', ')}.`)
    }
    const longer = merges.server.length + merges.here.length
    if (longer > 0) {
      line(
        'check',
        'is-fine',
        `${count(longer, 'note differs', 'notes differ')} only by text one side added: one version holds all of the other, and the note becomes that longer version - most likely right. A passage deleted on one side since comes back.`
      )
    }
    if (movedDiffer > 0) {
      line(
        'alert-triangle',
        'is-look',
        `${count(movedDiffer, 'note said moved differs', 'notes said moved differ')} from the server's version. Merged like any that differs: what one side added is taken, and text of its own on both sides is kept one after the other.`
      )
    }
    if (merges.both.length > 0) {
      line(
        'alert-triangle',
        'is-look',
        `${count(merges.both.length, 'note has', 'notes have')} text of its own on both sides. Every passage of both is kept, one after the other - worth a look.`
      )
    }
    if (files.different.length > 0) {
      line(
        'alert-triangle',
        'is-look',
        `${count(files.different.length, 'file differs', 'files differ')} - a canvas, a picture, a PDF are not merged: each is kept twice, under its name and as "name (conflict date time)".`
      )
    }
    if (notes.unknown.length > 0) {
      line('help-circle', 'is-look', `${count(notes.unknown.length, 'note', 'notes')} could not be compared - the server did not answer in time. Merged like the others.`)
    }
    if (notes.different.length + notes.unknown.length > 0) {
      box.createDiv({
        cls: 'mycel-join-summary-note',
        text: 'Every note that is merged gets a mark in the file explorer. "Compare versions" in its menu shows both versions and lets you choose per passage; "Done" there takes the mark away.'
      })
    }
  }

  private lists(containerEl: HTMLElement, plan: JoinPlan): void {
    const { notes, files, merges } = plan
    const group = (label: string, paths: string[]): void => {
      if (paths.length === 0) return
      const details = containerEl.createEl('details', { cls: 'mycel-join-list' })
      details.createEl('summary', { text: `${label} (${paths.length})` })
      const list = details.createEl('ul')
      for (const path of paths.slice(0, LISTED_MAX)) {
        const item = list.createEl('li', { text: path })
        // Both last changes, for whatever differs (M8).
        const times = plan.times[path]
        if (times) item.createSpan({ cls: 'mycel-join-times', text: `here ${changedText(times.here)} · server ${changedText(times.there)}` })
      }
      if (paths.length > LISTED_MAX) list.createEl('li', { text: `and ${paths.length - LISTED_MAX} more` })
    }
    if (plan.kind === 'upload' || plan.kind === 'download') return
    group('Notes that keep text of both sides', merges.both)
    group("Notes that become the server's longer version", merges.server)
    group("Notes that stay as this vault's longer version", merges.here)
    group('Files kept twice', files.different)
    group('Not compared: the server did not answer in time', notes.unknown)
    group('Only in this vault', [...notes.onlyHere, ...files.onlyHere])
    group('Only on the server', [...notes.onlyThere, ...files.onlyThere])
    group('Left on the server - larger than this device downloads, never deleted from here', plan.heldBack)
    group("On the server under a file's name here but for its case - merging or overwriting leaves it there, taking the server's version puts it here in place of that file", plan.clashing)
  }

  private renderResult(result: JoinResult): void {
    const { contentEl } = this
    if (!result.ok) {
      this.titleEl.setText(result.resumes ? 'Joining stopped' : 'Nothing was changed')
      contentEl.createEl('p', {
        text: result.resumes
          ? `${result.problem}. Your choice is kept: the next time the sync starts it carries on where it stopped, without asking again - "Try again", or restart Obsidian. Nothing syncs on this device until then.`
          : `${result.problem}. Nothing of this vault was changed, and nothing syncs on this device yet.`
      })
      new Setting(contentEl)
        .addButton((button) =>
          button
            .setButtonText('Try again')
            .setCta()
            .onClick(() => {
              this.close()
              this.info.again()
            })
        )
        .addButton((button) => button.setButtonText('Close').onClick(() => this.close()))
      return
    }
    this.titleEl.setText(result.resumed ? 'Connected - finished after a restart' : 'Connected')
    if (result.choice === 'server') {
      contentEl.createEl('p', {
        text: `This vault took the server's state: ${count(result.taken, 'note or file', 'notes and files')} took the server's version, ${result.trashed} only this vault had went to the trash. What only the server has comes down now.`
      })
    } else if (result.choice === 'here') {
      contentEl.createEl('p', {
        text: `The server takes this vault's state: ${count(result.taken, 'note or file goes', 'notes and files go')} up in this vault's version, and ${count(result.trashed, 'note or file', 'notes and files')} only the server had ${result.trashed === 1 ? 'was' : 'were'} deleted there - restorable from the trash. Your other devices follow as they sync.`
      })
    } else {
      contentEl.createEl('p', { text: 'The sync runs now. A large vault takes a while; keep Obsidian open.' })
      if (result.merging > 0) {
        contentEl.createEl('p', {
          text: `${count(result.merging, 'note that differed is', 'notes that differed are')} merged as the sync reaches ${result.merging === 1 ? 'it' : 'them'}, and marked in the file explorer until you looked: "Compare versions" in a note's menu, then "Done". "Notes with two versions…" in the command palette lists them all.`
        })
      }
    }
    if (result.notTaken.length > 0) {
      contentEl.createEl('p', {
        text:
          result.choice === 'here'
            ? 'These are merged as ever instead, keeping both sides - shared with you, in a shared folder, or the server did not answer in time:'
            : "For these the server's version could not be had in time; they are merged instead, keeping both sides:"
      })
      const list = contentEl.createEl('ul', { cls: 'mycel-join-list' })
      for (const path of result.notTaken) list.createEl('li', { text: path })
    }
    if (result.backup) contentEl.createEl('p', { cls: 'mycel-join-backup', text: `The copy of this vault from before: ${result.backup}.` })
    new Setting(contentEl).addButton((button) =>
      button
        .setButtonText('Close')
        .setCta()
        .onClick(() => this.close())
    )
  }
}
