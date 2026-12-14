import { requireApiVersion, type ButtonComponent } from 'obsidian'

/**
 * Marks a button whose action deletes, overwrites or ends something. Obsidian 1.13 replaced `setWarning` by
 * `setDestructive` and made `setWarning` mean `setDestructive().setCta()`, which this keeps; before 1.13, which the
 * plugin still runs on, there is no `setDestructive`, and `setWarning` added `mod-warning`.
 */
export function destructive<T extends ButtonComponent>(button: T): T {
  if (requireApiVersion('1.13.0')) button.setDestructive().setCta()
  else button.buttonEl.addClass('mod-warning')
  return button
}
