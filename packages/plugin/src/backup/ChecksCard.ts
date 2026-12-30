import { Setting } from 'obsidian'
import {
  CHECK_PERCENTS,
  checkParts,
  checkPercent,
  unsound,
  type BackupChecksStatus,
  type BackupTaskSetting,
  type CheckOutcome,
  type PartCheckOutcome
} from '@mycel/shared'

// The card in the Backups tab that says what the backups and their checks are at (1.1.3, `docs/PHASE6.md`, "Checks"):
// when the repository last held the vault, when restic last checked it and read a part of it in full, when the
// decrypted copy was last brought level and read again from the disk - and what came of each. A run that found
// something reports it as a notice too (`Backups.problems`); the card is where to look any time.

export interface CheckRow {
  name: string
  desc: string
  failed: boolean
}

/** A moment in words; the settings tab's own, handed in so both say it alike. */
export type When = (ms: number) => string

function outcomeWords(check: CheckOutcome): string {
  return check.ok ? 'no error' : `FAILED - ${check.error ?? 'see the backup server log'}`
}

/** A part read: which, when, and how far the round of all parts has come. */
function partWords(check: PartCheckOutcome, when: When): string {
  const done = check.ok ? check.part : check.part - 1
  const round = check.lastRound
    ? `All of it was read from ${when(check.lastRound.from)} to ${when(check.lastRound.to)}.`
    : `${done} of ${check.parts} parts read so far; all of it once the last part is read.`
  return `Part ${check.part} of ${check.parts}, ${when(check.at)}: ${outcomeWords(check)}. ${round}`
}

/** The card's rows, newest knowledge first per thing; empty when the backup server reports no checks yet. */
export function checkRows(checks: BackupChecksStatus | undefined, task: BackupTaskSetting, when: When): CheckRow[] {
  if (!checks) return []
  const rows: CheckRow[] = []
  const repository = checks.repositories[0]
  if (repository) {
    const upToDate = repository.upToDateAt
    const snapshot = repository.snapshotAt
    rows.push({
      name: 'Backed up',
      desc:
        upToDate === undefined
          ? 'Not yet.'
          : `The repository holds the vault as it was ${when(upToDate)}${snapshot !== undefined && snapshot < upToDate - 60_000 ? ` - nothing changed since its newest backup, ${when(snapshot)}` : ''}.`,
      failed: false
    })
    rows.push({
      name: 'Repository checked',
      desc: repository.structure
        ? `${when(repository.structure.at)}: ${outcomeWords(repository.structure)}. Every day: every backup and index whole and consistent.`
        : 'Not yet - every day once the first backup is in.',
      failed: repository.structure?.ok === false
    })
    rows.push({
      name: 'Repository read in full',
      desc: repository.data
        ? `${partWords(repository.data, when)} Every piece read is decrypted and compared with the hash it was stored under.`
        : 'Not yet - once a week, a part at a time.',
      failed: repository.data?.ok === false
    })
    // Kept so for good, the disk fills: a pack that stays damaged is the operator's to repair (audit 13).
    if (task.keep && unsound(repository)) {
      rows.push({
        name: 'Older backups',
        desc: 'All kept, whatever the retention says, until the check that failed passes: which of them still reads is not known. When it keeps failing, "When a check fails" in the backup server\'s guide says how to repair the repository.',
        failed: true
      })
    }
  }
  if (task.decrypted && checks.copy) {
    const { written, levelAt, read } = checks.copy
    if (written) {
      const level = levelAt === undefined ? 'Not level with the vault yet.' : `Level with the vault since ${when(levelAt)}: ${written.files} files.`
      const wrote = written.ok
        ? written.wrote > 0
          ? ` ${written.wrote} written then, each compared with the hash the vault names for it while written.`
          : ''
        : ` The last try, ${when(written.at)}, FAILED - ${written.error ?? 'see the backup server log'}.`
      rows.push({ name: 'Decrypted copy', desc: `${level}${wrote}`, failed: !written.ok })
    }
    rows.push({
      name: 'Decrypted copy read again',
      desc: read
        ? `${partWords(read, when)} ${read.files} file(s) read from the disk and compared with the hash each was written with${read.damaged + read.missing > 0 ? `; ${read.damaged} damaged and ${read.missing} gone, written anew from the backup - the backup server's disk may be failing` : ''}.`
        : 'Not yet - once a week, a part at a time.',
      failed: read?.ok === false
    })
  }
  return rows
}

/** What the share means, in words: how often all of it is read. */
export function shareWords(percent: number): string {
  const parts = checkParts(percent)
  return parts === 1 ? 'All of it every week.' : `All of it in turn, every ${parts} weeks: each week the next part, what came in since included.`
}

/**
 * The card itself, below the repository and the copy. `setPercent` saves the share in the vault's task, which every
 * device and the backup server read.
 */
export function checksCard(
  containerEl: HTMLElement,
  checks: BackupChecksStatus | undefined,
  task: BackupTaskSetting,
  when: When,
  setPercent: (percent: number) => void
): void {
  const rows = checkRows(checks, task, when)
  const card = containerEl.createDiv({ cls: 'mycel-checks-card' })
  if (rows.some((row) => row.failed)) card.addClass('is-failed')
  card.createDiv({ cls: 'mycel-checks-title', text: 'Checks' })
  if (rows.length === 0) {
    card.createEl('p', {
      cls: 'setting-item-description',
      text: checks === undefined ? 'Shown after the next backup - a backup server older than 1.1.3 reports none.' : 'Shown after the next backup.'
    })
  }
  for (const row of rows) {
    const setting = new Setting(card).setName(row.name).setDesc(row.desc)
    if (row.failed) setting.settingEl.addClass('mycel-check-failed')
  }
  const percent = checkPercent(task.checkPercent)
  new Setting(card)
    .setName('Read in full each week')
    .setDesc(shareWords(percent))
    .addDropdown((dropdown) => {
      for (const value of CHECK_PERCENTS) dropdown.addOption(String(value), `${value} %`)
      dropdown.setValue(String(percent)).onChange((value) => setPercent(Number(value)))
    })
}
