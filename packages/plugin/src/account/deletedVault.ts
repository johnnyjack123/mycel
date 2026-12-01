import type { AccountBundle } from '@mycel/shared'
import type { DeletedVaultInfo } from './Session.js'

// A vault this device synced, deleted on the server - what the device keeps of it until its data is gone (the
// user's design, 2026-12-01). Before, the device stayed signed in and synced nothing, and the window that offered to
// take it back could not be found again once closed. Now the device looks signed out - the sign-in form, for
// another account or another vault name - while it keeps the session that saw the vault deleted, and a card at the
// top of the Account tab offers to take it back: through every sign-in and sign-out, until the vault's data is gone
// from the server. Only then does the kept session go.

export interface DeletedVaultState extends DeletedVaultInfo {
  /** The server and account it was deleted on, which the card's button speaks to whatever is signed in now. */
  serverUrl: string
  username: string
  accountId: string
  /** That account's session, kept to take the vault back. Empty once the server refused it: then signing in as `username` does. */
  token: string
  /**
   * This device's session of that account is kept as it was, its keys in Obsidian's storage, while the device looks
   * signed out: taken back, it syncs again at once. A sign-in of any account here replaces those keys, and ends it.
   */
  dormant: boolean
  /** The "Vault on the server" this device had set, put back when the vault comes back. */
  vaultSetting: string
}

const text = (value: unknown): value is string => typeof value === 'string'
const time = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** What `data.json` holds of it, or null for anything unreadable: a card that cannot be acted on is no use. */
export function parseDeletedVault(stored: unknown): DeletedVaultState | null {
  if (typeof stored !== 'object' || stored === null) return null
  const s = stored as Record<string, unknown>
  if (!text(s.vaultId) || !text(s.serverUrl) || !text(s.username) || !text(s.accountId) || !time(s.deletedAt) || !time(s.purgeAt)) return null
  return {
    vaultId: s.vaultId,
    name: text(s.name) ? s.name : '',
    deletedAt: s.deletedAt,
    purgeAt: s.purgeAt,
    purgedAt: time(s.purgedAt) ? s.purgedAt : null,
    by: s.by === 'admin' ? 'admin' : 'owner',
    device: text(s.device) ? s.device : null,
    replacedBy: text(s.replacedBy) ? s.replacedBy : null,
    restorable: s.restorable === true,
    serverUrl: s.serverUrl,
    username: s.username,
    accountId: s.accountId,
    token: text(s.token) ? s.token : '',
    dormant: s.dormant === true,
    vaultSetting: text(s.vaultSetting) ? s.vaultSetting : ''
  }
}

export type DeletedVaultVerdict =
  /** In the account's vaults again: taken back - on another device, or by the server's admin. */
  | { kind: 'back' }
  /** A vault of its name was made anew in its place: the account's devices find that one by the name. */
  | { kind: 'replaced' }
  /** Its data is gone from the server, or its week is over: nothing left to take back. */
  | { kind: 'gone' }
  /** Still deleted, and still there: the card stays, with what the server says now. */
  | { kind: 'deleted'; state: DeletedVaultState }

/**
 * What became of it. `bundle`: the account as the kept session reads it now, null when it could not be asked -
 * unreachable, or the session refused -, and then only the time decides.
 */
export function deletedVaultVerdict(
  state: DeletedVaultState,
  bundle: Pick<AccountBundle, 'vaults' | 'deletedVaults'> | null,
  now: number
): DeletedVaultVerdict {
  if (!bundle) return now >= state.purgeAt || state.purgedAt !== null ? { kind: 'gone' } : { kind: 'deleted', state }
  if (bundle.vaults.some((vault) => vault.vaultId === state.vaultId)) return { kind: 'back' }
  const deleted = (bundle.deletedVaults ?? []).find((vault) => vault.vaultId === state.vaultId)
  if (!deleted) return { kind: 'gone' }
  if (deleted.replacedBy) return { kind: 'replaced' }
  if (deleted.purgedAt !== null) return { kind: 'gone' }
  // Past its time by this clock, the server may not have cleared it yet: while it still offers it back, so does the card.
  if (now >= deleted.purgeAt && !deleted.restorable) return { kind: 'gone' }
  return {
    kind: 'deleted',
    state: { ...state, purgeAt: deleted.purgeAt, purgedAt: null, by: deleted.by, replacedBy: null, restorable: deleted.restorable }
  }
}
