import { setIcon } from 'obsidian'
import { userColor, type ShareRole } from '@mycel/shared'
import type { Contact } from '../sync/AccountSettings.js'

/** A contact as the share windows show them: a tile to pick (1.0.14). */
export interface Person {
  accountId: string
  /** What this account calls them. */
  name: string
  /** Their carets' colour: their devices pick it by the name they gave themselves. */
  color: string
  /** The access they have now; null while they have none, or the server has not said. */
  has: ShareRole | null
  /** Why they cannot be picked now; null when they can. */
  blocked: string | null
}

/** Only contacts whose device answered - before that their name is unknown -, in the order of their names. */
export function peopleOf(contacts: Contact[], members: Map<string, ShareRole> | null, unconfirmed: (account: string) => boolean): Person[] {
  return contacts
    .filter((contact) => contact.name || contact.localName)
    .map((contact) => ({
      accountId: contact.accountId,
      name: contact.localName || contact.name,
      color: userColor(contact.name || contact.accountId).color,
      has: members?.get(contact.accountId) ?? null,
      // Nothing is sealed to them, nor taken in their name, until a new friend code went between the two.
      blocked: unconfirmed(contact.accountId) ? 'Their keys changed: confirm them with a new friend code under Contacts first.' : null
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** Two words give their first letters, one word its first two: "Anna Kurz" AK, "Anna" An. */
export function initials(name: string): string {
  const words = name.trim().split(/[\s._-]+/).filter(Boolean)
  const first = (word: string | undefined): string => Array.from(word ?? '')[0] ?? ''
  if (words.length >= 2) return (first(words[0]) + first(words[1])).toUpperCase()
  const letters = Array.from(words[0] ?? '?')
  return (letters[0] ?? '?').toUpperCase() + (letters[1] ?? '').toLowerCase()
}

export function nameList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

function caption(person: Person): string {
  if (person.blocked) return 'keys changed'
  if (person.has === 'write') return 'can edit'
  if (person.has === 'read') return 'can read'
  return ''
}

/**
 * The people as tiles, each picked or let go by a click. Drawn anew on every click, so the tile clicked takes the
 * focus back: a keyboard would otherwise start again at the top of the window.
 */
export function renderPeople(container: HTMLElement, people: Person[], chosen: ReadonlySet<string>, toggle: (accountId: string) => void): void {
  const grid = container.createDiv({ cls: 'mycel-people', attr: { role: 'group', 'aria-label': 'People' } })
  for (const person of people) {
    const picked = chosen.has(person.accountId)
    const tile = grid.createEl('button', {
      cls: 'mycel-person',
      attr: { type: 'button', 'aria-pressed': String(picked), 'data-account': person.accountId }
    })
    tile.toggleClass('is-chosen', picked)
    if (person.blocked) {
      tile.disabled = true
      tile.setAttribute('title', person.blocked)
    }
    const avatar = tile.createSpan({ cls: 'mycel-avatar', text: initials(person.name) })
    avatar.style.setProperty('--mycel-avatar-color', person.color)
    if (picked) setIcon(avatar.createSpan({ cls: 'mycel-avatar-check' }), 'check')
    tile.createSpan({ cls: 'mycel-person-name', text: person.name })
    tile.createSpan({ cls: 'mycel-person-access', text: caption(person) })
    tile.addEventListener('click', () => {
      toggle(person.accountId)
      const again = Array.from(container.querySelectorAll<HTMLButtonElement>('button.mycel-person'))
      again.find((each) => each.getAttribute('data-account') === person.accountId)?.focus()
    })
  }
}

/** What the people picked mean, and what the button says: whoever has it already gets the access chosen anew. */
export function choiceSummary(people: Person[], chosen: ReadonlySet<string>, what: 'note' | 'folder'): { text: string; button: string } {
  const picked = people.filter((person) => chosen.has(person.accountId))
  const verb = what === 'folder' ? 'Share the folder' : 'Share'
  if (picked.length === 0) return { text: `Pick who gets the ${what}.`, button: verb }
  const having = picked.filter((person) => person.has)
  const text =
    having.length === 0
      ? ''
      : `${nameList(having.map((person) => person.name))} ${having.length === 1 ? 'has' : 'have'} the ${what} already: sharing again gives ${having.length === 1 ? 'them' : 'each'} the access chosen below, and what they have stays with them.`
  const again = having.length === picked.length ? ' again' : ''
  return { text, button: picked.length === 1 ? `${verb}${again}` : `${verb}${again} with ${picked.length}` }
}

/** A choice of a few, side by side, the one chosen marked: two options read faster as buttons than as a list. */
export function renderChoice<T extends string>(
  container: HTMLElement,
  label: string,
  options: ReadonlyArray<{ value: T; label: string }>,
  value: T,
  change: (value: T) => void
): void {
  const group = container.createDiv({ cls: 'mycel-segmented', attr: { role: 'radiogroup', 'aria-label': label } })
  const buttons: Array<{ button: HTMLButtonElement; value: T }> = []
  for (const option of options) {
    const button = group.createEl('button', { text: option.label, attr: { type: 'button', role: 'radio' } })
    buttons.push({ button, value: option.value })
    button.addEventListener('click', () => {
      for (const each of buttons) mark(each.button, each.value === option.value)
      change(option.value)
    })
  }
  for (const each of buttons) mark(each.button, each.value === value)
}

function mark(button: HTMLButtonElement, on: boolean): void {
  button.toggleClass('is-active', on)
  button.setAttribute('aria-checked', String(on))
}
