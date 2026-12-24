import type { ButtonComponent } from 'obsidian'

/** Marks a button whose action deletes, overwrites or ends something. */
export function destructive<T extends ButtonComponent>(button: T): T {
  button.setDestructive().setCta()
  return button
}
