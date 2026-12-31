import { App, ButtonComponent, Modal, Setting, setIcon } from 'obsidian'
import { busy } from '../busy.js'
import { alignVersions, lineChanges, lineText } from '../sync/align.js'
import { ALIKE_LOW, type FolderAnswer, type FolderQuestion, type MoveAnswer, type MoveCandidate, type MoveOutcome, type MoveQuestion, type Moves } from '../sync/Moves.js'
import { log } from '../log.js'
import { formatSize, imageType, imageUrl } from './media.js'
import { marked } from './ReviewModal.js'
import { alikeText, changedText } from './when.js'
import { destructive } from '../buttons.js'

// The window asking about moves nobody saw (docs/MOVES.md): one card per note or file gone from its place here, each file
// of its name found elsewhere beside it, and what the person says carried out at once and confirmed in its card. A shared
// folder gone as a whole has one card, before and instead of its notes' (M9).

/** A candidate as good as certain to be the one: the only one, and at least half alike (M3). */
export function single(question: MoveQuestion): MoveCandidate | null {
  const [only, ...more] = question.candidates
  return only && more.length === 0 && only.alike !== null && only.alike >= ALIKE_LOW ? only : null
}

/** What both sides of a move are, for the window that shows them side by side. */
export interface CompareSource {
  kind: MoveQuestion['kind']
  there: { path: string; changedAt: number | null }
  here: { path: string; changedAt: number; size: number }
  alike: number | null
  texts(): Promise<{ here: string; there: string | null }>
  bytes(): Promise<{ here: Uint8Array | null; there: Uint8Array | null }>
}

export function compareSource(moves: Moves, question: MoveQuestion, candidate: MoveCandidate): CompareSource {
  return {
    kind: question.kind,
    there: { path: question.path, changedAt: question.changedAt },
    here: { path: candidate.path, changedAt: candidate.changedAt, size: candidate.size },
    alike: candidate.alike,
    texts: () => moves.texts(question, candidate.path),
    bytes: () => moves.bytes(question, candidate.path)
  }
}

/** A text's same lines beyond this many are folded, keeping a few on each side. */
const FOLD_OVER = 6
const FOLD_KEEP = 2

/** Both versions of a note or file side by side, read only: this device's and the server's. */
export class MoveCompareModal extends Modal {
  private readonly urls: string[] = []

  constructor(
    app: App,
    private readonly source: CompareSource
  ) {
    super(app)
  }

  onOpen(): void {
    this.modalEl.addClass('mycel-compare-modal')
    this.titleEl.setText(`The same ${this.source.kind}?`)
    const { contentEl, source } = this
    contentEl.createEl('p', { cls: 'mycel-compare-alike', text: alikeText(source.alike, source.kind) })
    const head = contentEl.createDiv({ cls: 'mycel-compare-head' })
    const side = (cls: string, label: string, path: string, at: number | null): void => {
      const cell = head.createDiv({ cls })
      cell.createDiv({ cls: 'mycel-compare-label', text: label })
      cell.createDiv({ cls: 'mycel-compare-path', text: path })
      cell.createDiv({ cls: 'mycel-compare-time', text: changedText(at) })
    }
    side('is-here', 'This device', source.here.path, source.here.changedAt)
    side('is-there', 'On the server', source.there.path, source.there.changedAt)
    const body = contentEl.createDiv({ cls: 'mycel-compare-body' })
    body.createEl('p', { cls: 'setting-item-description', text: 'Reading both versions…' })
    void this.fill(body).catch((error: unknown) => {
      log.warn(`showing ${source.there.path} beside ${source.here.path} failed`, error)
      body.empty()
      body.createEl('p', { text: 'The two could not be read - the server did not answer, most likely.' })
    })
    new Setting(contentEl).addButton((button) => button.setButtonText('Close').onClick(() => this.close()))
  }

  onClose(): void {
    for (const url of this.urls) URL.revokeObjectURL(url)
    this.urls.length = 0
    this.contentEl.empty()
  }

  private async fill(body: HTMLElement): Promise<void> {
    const { source } = this
    if (source.kind === 'note') {
      const { here, there } = await source.texts()
      body.empty()
      if (there === null) {
        body.createEl('p', { text: "The server's version could not be had. This device's version:" })
        body.createEl('pre', { cls: 'mycel-compare-text', text: here })
        return
      }
      this.lines(body, here, there)
      return
    }
    const type = imageType(source.here.path)
    if (type) {
      const { here, there } = await source.bytes()
      body.empty()
      const pictures = body.createDiv({ cls: 'mycel-compare-pictures' })
      for (const [cls, data] of [['is-here', here], ['is-there', there]] as const) {
        const cell = pictures.createDiv({ cls })
        if (!data) {
          cell.createEl('p', { cls: 'setting-item-description', text: 'Not to be had.' })
          continue
        }
        const url = imageUrl(data, type)
        this.urls.push(url)
        cell.createEl('img', { attr: { src: url, alt: '' } })
        cell.createDiv({ cls: 'mycel-compare-time', text: formatSize(data.length) })
      }
      return
    }
    body.empty()
    body.createEl('p', {
      text: `${source.alike === 1 ? 'The content is the same, byte for byte.' : source.alike === 0 ? 'The content differs.' : 'The content was not compared.'} This device's file: ${formatSize(source.here.size)}.`
    })
  }

  /** Line beside line (`alignVersions`): what both have muted, the rest marked; long stretches alike folded. */
  private lines(body: HTMLElement, here: string, there: string): void {
    const aligned = alignVersions(here, there)
    const grid = body.createDiv({ cls: 'mycel-compare-grid' })
    const cell = (side: 'here' | 'there', text: string | null, same: boolean, ranges?: Array<[number, number]>): void => {
      const el = grid.createDiv({ cls: `mycel-compare-line is-${side}${same ? ' is-same' : ''}${text === null ? ' is-gap' : ''}` })
      if (text === null) return
      if (ranges) marked(el, text, ranges)
      else el.setText(text)
    }
    for (const run of aligned.runs) {
      if (run.same) {
        const length = run.mineTo - run.mineFrom
        for (let k = 0; k < length; k++) {
          if (length > FOLD_OVER && k === FOLD_KEEP) {
            grid.createDiv({ cls: 'mycel-compare-fold', text: `${length - 2 * FOLD_KEEP} lines alike` })
            k = length - FOLD_KEEP - 1
            continue
          }
          cell('here', lineText(aligned.mine[run.mineFrom + k] ?? ''), true)
          cell('there', lineText(aligned.theirs[run.theirsFrom + k] ?? ''), true)
        }
        continue
      }
      for (const row of run.rows) {
        const mine = row.mine === null ? null : lineText(aligned.mine[row.mine] ?? '')
        const theirs = row.theirs === null ? null : lineText(aligned.theirs[row.theirs] ?? '')
        const changes = row.paired && mine !== null && theirs !== null ? lineChanges(mine, theirs) : null
        cell('here', mine, false, changes?.mine)
        cell('there', theirs, false, changes?.theirs)
      }
    }
  }
}

/**
 * Moved or deleted while Mycel was not running? Opened at the start that found them; closed, they stay held until
 * answered (a notice and a command open it again). Every answer is carried out at once and its card says what came of it.
 */
export class MovesModal extends Modal {
  /** What each answer did, by the question's id, shown in its card from then on. */
  private readonly outcomes = new Map<string, MoveOutcome>()
  /** Every question shown since it opened: answered ones keep their card, saying what was done. */
  private shown: MoveQuestion[] = []
  private shownFolders: FolderQuestion[] = []
  private bulkEl: HTMLElement | null = null
  private footEl: HTMLElement | null = null

  constructor(
    app: App,
    private readonly moves: Moves,
    /** Closed, with this many questions still open. */
    private readonly closed: (open: number) => void
  ) {
    super(app)
  }

  onOpen(): void {
    this.modalEl.addClass('mycel-moves-modal')
    this.refresh()
  }

  onClose(): void {
    this.contentEl.empty()
    this.closed(this.moves.held)
  }

  /** Questions found since it opened - another start, or a folder answered about whose notes are asked about now - join the list. */
  refresh(): void {
    // Not asked about any more, with no answer given: its share ended, it was deleted elsewhere, or put back by hand.
    this.shownFolders = this.shownFolders.filter((q) => this.moves.folders.includes(q) || this.outcomes.has(q.folderId))
    this.shown = this.shown.filter((q) => this.moves.waiting.includes(q) || this.outcomes.has(q.id))
    for (const folder of this.moves.folders) if (!this.shownFolders.some((q) => q.folderId === folder.folderId)) this.shownFolders.push(folder)
    for (const question of this.moves.waiting) if (!this.shown.some((q) => q.id === question.id)) this.shown.push(question)
    this.render()
  }

  private render(): void {
    const { contentEl } = this
    contentEl.empty()
    const all = [...this.shownFolders, ...this.shown]
    const moved = all.some((q) => q.candidates.length > 0)
    const gone = all.some((q) => q.candidates.length === 0)
    const one = all.length === 1
    const what = this.shownFolders.length > 0 ? (one ? 'This shared folder is' : 'These folders, notes and files are') : one ? 'This note or file is' : 'These notes and files are'
    this.titleEl.setText(moved && gone ? 'Moved or deleted while Mycel was not running?' : moved ? 'Moved while Mycel was not running?' : 'Deleted while Mycel was not running?')
    contentEl.createEl('p', {
      text: `${what} no longer where the server has ${one ? 'it' : 'them'}, and Mycel did not see ${one ? 'it' : 'them'} move or go - it was not running at the time. Until you decide, nothing of ${one ? 'it' : 'them'} syncs: neither brought back nor uploaded. Everything else syncs as usual.`
    })
    this.bulkEl = contentEl.createDiv({ cls: 'mycel-moves-bulk' })
    this.renderBulk()
    const list = contentEl.createDiv({ cls: 'mycel-moves-list' })
    for (const folder of this.shownFolders) this.renderFolder(list.createDiv({ cls: 'mycel-moves-card' }), folder)
    for (const question of this.shown) this.renderCard(list.createDiv({ cls: 'mycel-moves-card' }), question)
    this.footEl = contentEl.createDiv()
    this.renderFoot()
  }

  /** For many moves at once: every one with a single candidate at least half alike, the same place kept for each. */
  private renderBulk(): void {
    const el = this.bulkEl
    if (!el) return
    el.empty()
    const sure = this.moves.waiting.filter((q) => single(q) !== null)
    if (sure.length < 2) return
    new Setting(el)
      .setName(`${sure.length} moves with one file of their name, at least half alike`)
      .setDesc('Answered alike, each one with its own file. Those with several files of their name, or one that differs a lot, are left for you.')
      .addButton((button) => button.setButtonText("All: keep this device's places").onClick(() => void busy(button, () => this.answerAll('here'))))
      .addButton((button) => button.setButtonText("All: keep the server's places").onClick(() => void busy(button, () => this.answerAll('server'))))
      .settingEl.addClass('mycel-wrap-buttons')
  }

  private async answerAll(keep: 'here' | 'server'): Promise<void> {
    for (const question of this.moves.waiting) {
      const candidate = single(question)
      if (!candidate) continue
      const outcome = await this.moves.answer(question, { kind: 'moved', to: candidate.path, keep })
      this.outcomes.set(question.id, outcome)
    }
    this.render()
  }

  private renderFoot(): void {
    const el = this.footEl
    if (!el) return
    el.empty()
    const open = this.moves.waiting.length + this.moves.folders.length
    if (open === 0) {
      el.createEl('p', { cls: 'mycel-moves-done', text: 'All decided.' })
      new Setting(el).addButton((button) =>
        button
          .setButtonText('Close')
          .setCta()
          .onClick(() => this.close())
      )
      return
    }
    new Setting(el)
      .setName('Decide later')
      .setDesc(`${open === 1 ? 'It stays as it is, and nothing of it syncs' : `The ${open} left stay as they are, and nothing of them syncs`}, until you decide. The notification center or the command "Mycel: Moved or deleted while not syncing…" brings this back; so does the next start.`)
      .addButton((button) => button.setButtonText('Later').onClick(() => this.close()))
  }

  /** A shared folder gone as a whole: where it is, asked once. */
  private renderFolder(card: HTMLElement, question: FolderQuestion): void {
    const { path, count, foreign, taken, candidates } = question
    const outcome = this.outcomes.get(question.folderId)
    const head = card.createDiv({ cls: 'mycel-moves-head' })
    setIcon(head.createSpan({ cls: 'mycel-moves-icon' }), 'folder')
    head.createSpan({ cls: 'mycel-moves-path', text: path })
    card.createDiv({
      cls: 'mycel-moves-meta',
      text: `${foreign ? 'A folder shared with you' : 'A folder you share'} · ${count === 1 ? 'one note or file' : `${count} notes and files`}`
    })
    if (outcome) card.createDiv({ cls: `mycel-moves-outcome ${outcome.ok ? 'is-ok' : 'is-failed'}`, text: outcome.text })
    if (!this.moves.folders.includes(question)) return

    const answer = (button: ButtonComponent, given: FolderAnswer): void => {
      void busy(button, async () => {
        this.outcomes.set(question.folderId, await this.moves.answerFolder(question, given))
        // Its notes left to be asked about have cards from now on.
        this.refresh()
      })
    }

    card.createEl('p', {
      cls: 'mycel-moves-text',
      text:
        candidates.length === 0
          ? `The shared folder is gone from this vault, and nothing of it was found elsewhere. Deleted while Mycel was not running, most likely.${taken ? ' Another folder has its place by now: nothing in that one is shared.' : ''}`
          : taken
            ? 'Another folder seems to have the place of this shared folder: what lies there has names it had, too, and says something else. Where is it now?'
            : 'Nothing of the shared folder is left at its place. Where is it now?'
    })
    for (const candidate of candidates) {
      const row = card.createDiv({ cls: 'mycel-moves-candidate' })
      const what = row.createDiv({ cls: 'mycel-moves-candidate-what' })
      what.createDiv({ cls: 'mycel-moves-path', text: candidate.path })
      const meta = what.createDiv({ cls: 'mycel-moves-meta' })
      const found = candidate.found.size
      meta.appendText(found === count ? 'Everything of it was found here' : `${found} of ${count} notes and files of it were found here`)
      if (candidate.others > 0) {
        what.createDiv({
          cls: 'mycel-moves-low mycel-moves-others',
          text: `It also holds ${candidate.others === 1 ? 'one note or file that is' : `${candidate.others} notes and files that are`} not shared. Chosen as the shared folder, what you add here later is shared, and you are asked about each of these.`
        })
      }
      const buttons = row.createDiv({ cls: 'mycel-moves-buttons' })
      const stayed = candidate.path === path
      const here = new ButtonComponent(buttons)
        .setButtonText(stayed ? 'It is still here' : 'It is here now')
        .setTooltip(stayed ? `"${candidate.path}" stays the shared folder: what lies there was changed, not replaced` : `"${candidate.path}" is the shared folder from now on, on all your devices`)
      here.onClick(() => answer(here, { kind: 'moved', to: candidate.path, keep: 'here' }))
      if (stayed) continue
      const back = new ButtonComponent(buttons).setButtonText('Put it back').setTooltip(`Its notes and files go back to ${path} on this device`)
      back.onClick(() => answer(back, { kind: 'moved', to: candidate.path, keep: 'server' }))
    }
    if (candidates.length > 0) card.createEl('p', { cls: 'mycel-moves-text setting-item-description', text: 'None of these? Then it was:' })
    const rest = card.createDiv({ cls: 'mycel-moves-buttons' })
    const deleted = destructive(new ButtonComponent(rest).setButtonText(foreign ? 'Deleted - leave the share' : 'Deleted - end the share')).setTooltip(
      foreign ? 'You leave the shared folder. It stays as it is for everyone else' : 'Deleted on all your devices, and no longer shared. Everyone in it keeps a copy'
    )
    deleted.onClick(() => answer(deleted, { kind: 'deleted' }))
    const back = new ButtonComponent(rest).setButtonText('Bring it back').setTooltip(`Back at ${path} on this device, from the server`)
    back.onClick(() => answer(back, { kind: 'back' }))
    const apart = new ButtonComponent(rest)
      .setButtonText('Ask about each note')
      .setTooltip(`The shared folder stays at ${path}, and you decide about each note and file of it${foreign ? '' : '. One you keep somewhere else is no longer shared'}`)
    apart.onClick(() => answer(apart, { kind: 'apart' }))
  }

  private renderCard(card: HTMLElement, question: MoveQuestion): void {
    card.empty()
    const outcome = this.outcomes.get(question.id)
    const open = this.moves.waiting.includes(question)
    const label = question.kind === 'note' ? 'note' : 'file'
    const head = card.createDiv({ cls: 'mycel-moves-head' })
    setIcon(head.createSpan({ cls: 'mycel-moves-icon' }), question.kind === 'note' ? 'file-text' : 'file')
    head.createSpan({ cls: 'mycel-moves-path', text: question.path })
    card.createDiv({ cls: 'mycel-moves-meta', text: `Its place on the server · ${changedText(question.changedAt)}` })

    if (outcome) card.createDiv({ cls: `mycel-moves-outcome ${outcome.ok ? 'is-ok' : 'is-failed'}`, text: outcome.text })
    if (!open) return

    const answer = (button: ButtonComponent, given: MoveAnswer): void => {
      void busy(button, async () => {
        const result = await this.moves.answer(question, given)
        this.outcomes.set(question.id, result)
        this.renderCard(card, question)
        this.renderBulk()
        this.renderFoot()
      })
    }

    if (question.candidates.length === 0) {
      card.createEl('p', {
        cls: 'mycel-moves-text',
        text: `No ${label} of its name was found elsewhere in this vault. Deleted while Mycel was not running, most likely.`
      })
    } else {
      if (question.folderId !== undefined && !question.foreign) {
        card.createEl('p', { cls: 'mycel-moves-text', text: 'It is in a folder you share. Kept at a place outside that folder, it is no longer shared; everyone in it keeps a copy.' })
      }
      card.createEl('p', {
        cls: 'mycel-moves-text',
        text:
          question.candidates.length === 1
            ? question.candidates[0].path === question.path
              ? `A ${label} lies at its place, which may be another one:`
              : `A ${label} of the same name lies elsewhere in this vault - moved, most likely:`
            : `${question.candidates.length} ${label}s of the same name lie in this vault, the most alike first:`
      })
      for (const candidate of question.candidates) {
        const row = card.createDiv({ cls: 'mycel-moves-candidate' })
        const what = row.createDiv({ cls: 'mycel-moves-candidate-what' })
        what.createDiv({ cls: 'mycel-moves-path', text: candidate.path })
        const meta = what.createDiv({ cls: 'mycel-moves-meta' })
        meta.appendText(`Here · ${changedText(candidate.changedAt)} · `)
        meta.createSpan({ cls: 'mycel-moves-alike', text: alikeText(candidate.alike, question.kind) })
        if (candidate.alike !== null && candidate.alike < ALIKE_LOW) meta.createSpan({ cls: 'mycel-moves-low', text: question.kind === 'note' ? 'differs a lot' : 'other content' })
        const buttons = row.createDiv({ cls: 'mycel-moves-buttons' })
        new ButtonComponent(buttons).setButtonText('View').onClick(() => new MoveCompareModal(this.app, compareSource(this.moves, question, candidate)).open())
        const stayed = candidate.path === question.path
        const here = new ButtonComponent(buttons)
          .setButtonText(stayed ? 'This is it - it was changed' : 'Moved here - keep this place')
          .setTooltip(`One ${label}, at ${candidate.path}, everywhere${question.kind === 'note' ? '; both versions merged' : ''}`)
        here.onClick(() => answer(here, { kind: 'moved', to: candidate.path, keep: 'here' }))
        if (stayed) continue
        const server = new ButtonComponent(buttons)
          .setButtonText("Moved here - keep the server's place")
          .setTooltip(`One ${label}, moved back to ${question.path} on this device${question.kind === 'note' ? '; both versions merged' : ''}`)
        server.onClick(() => answer(server, { kind: 'moved', to: candidate.path, keep: 'server' }))
      }
      card.createEl('p', {
        cls: 'mycel-moves-text setting-item-description',
        text: `Not the same ${label}? Then it is ${question.candidates.length === 1 ? 'a ' + label + ' of its own' : label + 's of their own'}, and this one was:`
      })
    }
    const rest = card.createDiv({ cls: 'mycel-moves-buttons' })
    if (!question.foreign) {
      const deleted = destructive(new ButtonComponent(rest).setButtonText('Deleted'))
        .setTooltip(`Deleted on every device - restorable from "Deleted notes and files"`)
      deleted.onClick(() => answer(deleted, { kind: 'deleted' }))
    }
    const back = new ButtonComponent(rest).setButtonText('Bring it back').setTooltip(`Back at ${question.path} on this device, from the server`)
    back.onClick(() => answer(back, { kind: 'back' }))
    if (question.foreign) {
      rest.createSpan({
        cls: 'setting-item-description',
        text: ` Shared with you: deleting it here would ${question.folderId === undefined ? 'leave the share' : 'delete it for everyone in its folder, if you may edit there'}. Bring it back, and delete it then if you mean to.`
      })
    }
  }
}
