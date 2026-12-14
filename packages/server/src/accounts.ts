import { createHash, randomBytes } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { createDurable, ensureDir, withFileLock, writeDurable } from './durable.js'
import type {
  AccountBundle,
  KeyReplacement,
  PasswordChangeRequest,
  RecoverCommitRequest,
  RecoveryRecord,
  RegisterRequest,
  RegistrationMode,
  ReplaceKeysRequest,
  VaultRecord
} from '@mycel/shared'
import { TOTP_SECRET_BYTES, totpMatch } from './totp.js'

// Accounts live in one JSON file. The server and the CLI (`docker exec …
// mycel invite`) both write it, so every change re-reads the file
// first and replaces it atomically, and the server reloads it when it changed.
//
// The server knows no names. An account is a random id; it is found by the
// hash of a login key the device derived from name and password together, so
// neither part alone leads anywhere, and nothing stored here says who anyone
// is. Nothing here can decrypt anything either: the key material is wrapped
// under a master key that never leaves a device.

export interface StoredVault {
  sealedName: string
  wrappedKey: string
  createdAt: number
}

/**
 * A vault deleted on the server (0.9.24): out of `vaults`, so nothing opens it any
 * more - every check of access asks `vaults` -, its data kept until `purgeAt`,
 * then cleared by the running server's sweep. The record stays for good: its id
 * is never taken again, and a device that synced it learns what happened.
 */
export interface StoredDeletedVault {
  sealedName: string
  /** Kept while it can be restored; gone with its data. */
  wrappedKey?: string
  createdAt: number
  deletedAt: number
  purgeAt: number
  purgedAt?: number
  by: 'owner' | 'admin'
  sealedBy?: string
  /** The vault made anew in its place. */
  replacedBy?: string
  /** The account's keys were replaced since: what it holds no key opens any more. */
  keysReplaced?: boolean
}

export interface StoredAccount {
  accountId: string
  createdAt: number
  /** sha256 of the login key. */
  loginHash: string
  kdfVersion: number
  publicKey: string
  wrappedPrivateKey: string
  wrappedAccountSecret: string
  vaults: Record<string, StoredVault>
  /** Vaults deleted on the server, by id: being cleared, or gone. */
  deletedVaults?: Record<string, StoredDeletedVault>
  /**
   * The session generation every valid token carries. Moving it on signs out
   * every device holding an older token; absent is 0.
   */
  sessions?: number
  /** The recovery code: the hash of its key, and the account's keys wrapped under it. */
  recovery?: StoredRecovery
  /** Two-factor sign-in, when it is on. */
  totp?: StoredTotp
  /** Backup keys, by id: each reads one vault for a backup server. */
  backupKeys?: Record<string, StoredBackupKey>
  /** The signing key: public, and private wrapped under a key from the account secret. */
  signingPublicKey: string
  wrappedSigningKey: string
  /** A replacement of every key under way (`replaceKeys`). */
  replacing?: KeyReplacement
  /** When every key was last replaced: its devices tell which contacts still know the keys before (0.9.41). */
  keysReplacedAt?: number
}

export interface StoredBackupKey {
  /** sha256 of the key. */
  hash: string
  vaultId: string
  label: string
  createdAt: number
  lastUsedAt?: number
}

export interface StoredTotp {
  /** Base64. The server has to read it to check a code. */
  secret: string
  createdAt: number
  /** The last time step a code was accepted for; it and every one before are spent. */
  lastStep: number
}

export interface StoredRecovery {
  /** sha256 of the recovery key. */
  hash: string
  wrappedPrivateKey: string
  wrappedAccountSecret: string
  createdAt: number
}

/** The generation a token of this account must carry. */
export function sessionOf(account: StoredAccount): number {
  return account.sessions ?? 0
}

export interface StoredInvite {
  createdAt: number
}

interface AccountFile {
  accounts: Record<string, StoredAccount>
  /** loginHash -> account id. */
  logins: Record<string, string>
  /** Recovery hash -> account id: a code alone finds its account, no name needed. */
  recoveries: Record<string, string>
  /** Backup key hash -> whose key it is. */
  backupLogins: Record<string, { account: string; id: string }>
  /** sha256 of an invite code -> the invite. Consumed by registering. */
  invites: Record<string, StoredInvite>
  /**
   * Account id -> when it was removed, until the server has ended its shares
   * and deleted its folder. Only what is listed here is ever deleted: an
   * account merely missing - a damaged or half-restored file - takes nothing
   * with it.
   */
  removed: Record<string, number>
  /**
   * Vault ids of accounts removed - live or deleted then - with when: never taken again (invariant 35). Dropped with
   * the account, they were free for anyone who had learned one (audit 2, L9).
   */
  retired?: Record<string, number>
}

export class AccountError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

const HEX_ID = /^[0-9a-f]{32}$/
const VAULTS_PER_ACCOUNT = 100

/**
 * A record's own entry under a key someone sent, or nothing. `replaces: "__proto__"` found
 * `Object.prototype` in `deletedVaults`, and setting a field on it changed every object of the process -
 * every deleted vault refused when restored, until a restart (audit 2, M4).
 */
export function own<T>(record: Record<string, T> | undefined, key: unknown): T | undefined {
  return typeof key === 'string' && record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined
}

export function isAccountId(value: unknown): value is string {
  return typeof value === 'string' && HEX_ID.test(value)
}

function decoded(value: unknown, minBytes: number): Buffer | null {
  if (typeof value !== 'string' || value.length === 0) return null
  const buffer = Buffer.from(value, 'base64')
  return buffer.length >= minBytes ? buffer : null
}

function loginHash(loginKey: Buffer): string {
  return createHash('sha256').update(loginKey).digest('hex')
}

function inviteHash(code: string): string {
  return createHash('sha256').update(code.trim().toLowerCase()).digest('hex')
}

function newInviteCode(): string {
  const hex = randomBytes(10).toString('hex')
  return hex.match(/.{4}/g)?.join('-') ?? hex
}

function empty(): AccountFile {
  return { accounts: {}, logins: {}, recoveries: {}, backupLogins: {}, invites: {}, removed: {} }
}

/** Plenty for a few backup servers per vault; a bound on what a token can pile up. */
const MAX_BACKUP_KEYS = 32
const MAX_LABEL = 100

/**
 * Ends every backup key of the account, as a password change or a recovery
 * signs out every other device: a key made with a stolen password goes too.
 */
function dropBackupKeys(data: AccountFile, account: StoredAccount): void {
  for (const key of Object.values(account.backupKeys ?? {})) delete data.backupLogins[key.hash]
  delete account.backupKeys
}

/** A recovery code as the device sent it, checked, or why not. */
function recoveryOf(record: unknown, now: number): StoredRecovery {
  const { recoveryKey, wrappedPrivateKey, wrappedAccountSecret } = (record ?? {}) as Partial<RecoveryRecord>
  const key = decoded(recoveryKey, 32)
  if (!key || !decoded(wrappedPrivateKey, 16) || !decoded(wrappedAccountSecret, 16)) {
    throw new AccountError(400, 'incomplete recovery code')
  }
  return {
    hash: loginHash(key),
    wrappedPrivateKey: wrappedPrivateKey as string,
    wrappedAccountSecret: wrappedAccountSecret as string,
    createdAt: now
  }
}

/** Why a deleted vault cannot be taken back by `by` now; null when it can. */
export function restoreRefusal(deleted: StoredDeletedVault, by: 'owner' | 'admin', now = Date.now()): string | null {
  if (deleted.purgedAt !== undefined || !deleted.wrappedKey) return 'its data is gone already'
  // Its time up, the sweep may be clearing it this moment: restored meanwhile, a vault came back whose data was gone (audit 2, L9).
  if (deleted.purgeAt <= now) return 'its data is being deleted'
  if (deleted.replacedBy) return 'a vault was made anew in its place'
  if (deleted.keysReplaced) return "the account's keys were replaced since; nothing opens what it holds"
  if (deleted.by === 'admin' && by === 'owner') return "the server's admin deleted it; only the admin takes it back"
  return null
}

/** Replaces the account's recovery code in the account and the index, in one change of the file. */
function setRecoveryIn(data: AccountFile, account: StoredAccount, recovery: StoredRecovery | null): void {
  // 128 random bits do not collide; a code already in use - this account's
  // own too, which a recovery has to replace - was sent twice.
  if (recovery && data.recoveries[recovery.hash] !== undefined) throw new AccountError(409, 'make another recovery code')
  if (account.recovery) delete data.recoveries[account.recovery.hash]
  if (recovery) {
    account.recovery = recovery
    data.recoveries[recovery.hash] = account.accountId
  } else {
    delete account.recovery
  }
}

export class AccountStore {
  private cache: { mtimeMs: number; data: AccountFile } | null = null
  private writes: Promise<unknown> = Promise.resolve()
  private serverIdOnce: Promise<string> | null = null

  constructor(private readonly dataDir: string) {}

  private get file(): string {
    return join(this.dataDir, 'accounts.json')
  }

  private async load(): Promise<AccountFile> {
    let mtimeMs: number
    try {
      mtimeMs = (await stat(this.file)).mtimeMs
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      return empty()
    }
    if (this.cache && this.cache.mtimeMs === mtimeMs) return this.cache.data
    const parsed = JSON.parse(await readFile(this.file, 'utf8')) as Partial<AccountFile>
    const data = { ...empty(), ...parsed }
    this.cache = { mtimeMs, data }
    return data
  }

  private async save(data: AccountFile, json: string): Promise<void> {
    await ensureDir(this.dataDir)
    await writeDurable(this.file, json)
    this.cache = { mtimeMs: (await stat(this.file)).mtimeMs, data }
  }

  /**
   * Read, change, write - one at a time within this process, and under
   * `accounts.lock` against the admin CLI, which changes the same file: each
   * read it, changed it and wrote it back, and one could undo the other - an
   * invitation gone, a removed account back without its mark. A change that
   * changes nothing - most 2FA attempts, most backup logins - writes nothing.
   */
  private update<T>(mutate: (data: AccountFile) => T | Promise<T>): Promise<T> {
    const run = this.writes.then(async () => {
      await ensureDir(this.dataDir)
      return withFileLock(join(this.dataDir, 'accounts.lock'), async () => {
        this.cache = null
        const loaded = await this.load()
        const before = JSON.stringify(loaded, null, 2)
        const data = structuredClone(loaded)
        const result = await mutate(data)
        const after = JSON.stringify(data, null, 2)
        if (after !== before) await this.save(data, after)
        return result
      })
    })
    this.writes = run.catch(() => undefined)
    return run
  }

  /** Waits for the writes this process queued. */
  flush(): Promise<unknown> {
    return this.writes
  }

  /**
   * 128 random bits, made on the very first start and kept with the data:
   * every account's salt includes it, so it must never change - and it moves
   * with the data when the server moves.
   */
  serverId(): Promise<string> {
    this.serverIdOnce ??= (async () => {
      const file = join(this.dataDir, 'server.json')
      try {
        const stored = JSON.parse(await readFile(file, 'utf8')) as { serverId?: unknown }
        if (typeof stored.serverId === 'string' && HEX_ID.test(stored.serverId)) return stored.serverId
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
      const serverId = randomBytes(16).toString('hex')
      await ensureDir(this.dataDir)
      // Whole or not at all; another process that made it first counts.
      await createDurable(file, JSON.stringify({ serverId }, null, 2))
      const kept = JSON.parse(await readFile(file, 'utf8')) as { serverId: string }
      return kept.serverId
    })()
    return this.serverIdOnce
  }

  async get(accountId: string): Promise<StoredAccount | undefined> {
    return (await this.load()).accounts[accountId]
  }

  async list(): Promise<StoredAccount[]> {
    return Object.values((await this.load()).accounts).sort((a, b) => a.createdAt - b.createdAt)
  }

  async invites(): Promise<number> {
    return Object.keys((await this.load()).invites).length
  }

  /** A code that lets one person create one account. It names nobody. */
  invite(): Promise<string> {
    const code = newInviteCode()
    return this.update((data) => {
      data.invites[inviteHash(code)] = { createdAt: Date.now() }
      return code
    })
  }

  register(request: RegisterRequest, mode: RegistrationMode): Promise<StoredAccount> {
    const loginKey = decoded(request.loginKey, 32)
    if (!loginKey) return Promise.reject(new AccountError(400, 'the login key is missing'))
    if (!Number.isInteger(request.kdfVersion) || request.kdfVersion < 1) {
      return Promise.reject(new AccountError(400, 'unknown key derivation version'))
    }
    if (
      !decoded(request.publicKey, 65) ||
      !decoded(request.wrappedPrivateKey, 16) ||
      !decoded(request.wrappedAccountSecret, 16) ||
      !decoded(request.signingPublicKey, 65) ||
      !decoded(request.wrappedSigningKey, 16)
    ) {
      return Promise.reject(new AccountError(400, 'incomplete key material'))
    }
    let recovery: StoredRecovery | null
    try {
      recovery = request.recovery === undefined ? null : recoveryOf(request.recovery, Date.now())
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)))
    }
    return this.update((data) => {
      const hash = loginHash(loginKey)
      // Only someone who typed exactly these name and password gets here, and
      // they could sign in with them just as well - refusing tells nothing new.
      if (data.logins[hash]) throw new AccountError(409, 'choose another name or password')
      const invite = request.invite ? inviteHash(request.invite) : null
      if (mode === 'invite' || invite) {
        if (!invite || !data.invites[invite]) throw new AccountError(403, 'a valid invite code is required')
        delete data.invites[invite]
      }
      const accountId = randomBytes(16).toString('hex')
      const account: StoredAccount = {
        accountId,
        createdAt: Date.now(),
        loginHash: hash,
        kdfVersion: request.kdfVersion,
        publicKey: request.publicKey,
        wrappedPrivateKey: request.wrappedPrivateKey,
        wrappedAccountSecret: request.wrappedAccountSecret,
        signingPublicKey: request.signingPublicKey,
        wrappedSigningKey: request.wrappedSigningKey,
        vaults: {}
      }
      if (recovery) setRecoveryIn(data, account, recovery)
      data.accounts[accountId] = account
      data.logins[hash] = accountId
      return account
    })
  }

  /** The account a login key opens, or null - never why. */
  async login(loginKey: unknown): Promise<StoredAccount | null> {
    const key = decoded(loginKey, 32)
    if (!key) return null
    const data = await this.load()
    const accountId = data.logins[loginHash(key)]
    return accountId ? (data.accounts[accountId] ?? null) : null
  }

  /**
   * Registers a vault under the id the device derived, or returns the one it already has.
   * `replaces`: the deleted vault it is made anew in place of.
   */
  addVault(accountId: string, vaultId: unknown, sealedName: unknown, wrappedKey: unknown, replaces?: unknown): Promise<VaultRecord> {
    if (!isAccountId(vaultId)) return Promise.reject(new AccountError(400, 'not a vault id'))
    if (!decoded(sealedName, 16) || !decoded(wrappedKey, 16)) {
      return Promise.reject(new AccountError(400, 'a vault needs its sealed name and wrapped key'))
    }
    return this.update((data) => {
      const account = data.accounts[accountId]
      if (!account) throw new AccountError(401, 'unknown account')
      const existing = account.vaults[vaultId]
      // First writer wins: a second device creating the same vault at the same
      // moment gets the first one's key back and uses that.
      if (existing) return { vaultId, sealedName: existing.sealedName, wrappedKey: existing.wrappedKey }
      // Never the id of a deleted vault: a device that synced it would take the
      // new one for the old, whose notes it still holds under another key.
      if (account.deletedVaults?.[vaultId]) throw new AccountError(409, 'that vault was deleted on this server; a vault made anew takes another id')
      // An id derived from another account's secret never comes out of this
      // one's: whoever sends it learned it, and with it would open a vault
      // socket of that id and claim its index room before its owner's device did.
      for (const other of Object.values(data.accounts)) {
        if (other.accountId !== accountId && (other.vaults[vaultId] || other.deletedVaults?.[vaultId])) throw new AccountError(409, 'that vault id is taken')
      }
      if (own(data.retired, vaultId) !== undefined) throw new AccountError(409, 'that vault id is taken')
      // A bound on what one account keeps in memory and on the disk for its vaults (audit 2, L9).
      if (Object.keys(account.vaults).length >= VAULTS_PER_ACCOUNT) throw new AccountError(409, `an account keeps at most ${VAULTS_PER_ACCOUNT} vaults`)
      account.vaults[vaultId] = { sealedName: sealedName as string, wrappedKey: wrappedKey as string, createdAt: Date.now() }
      const replaced = own(account.deletedVaults, replaces)
      if (replaced && !replaced.replacedBy) replaced.replacedBy = vaultId
      return { vaultId, sealedName: sealedName as string, wrappedKey: wrappedKey as string }
    })
  }

  // --- deleting a vault (0.9.24) ---------------------------------------------------

  /**
   * Deletes a vault on the server: locked at once, its data kept for `graceMs`, then
   * cleared by the running server's sweep - its own shares ending as forks, the
   * shares accepted into it left. Its owner proves the password (`loginKey`), as for a
   * recovery code: a token alone - stolen, say - deletes nothing. The admin's CLI does
   * not ask (`'admin'`).
   */
  deleteVault(
    accountId: string,
    vaultId: unknown,
    who: { loginKey: unknown } | 'admin',
    sealedBy: unknown,
    graceMs: number,
    now = Date.now()
  ): Promise<StoredDeletedVault> {
    const current = who === 'admin' ? null : decoded(who.loginKey, 32)
    if (who !== 'admin' && !current) return Promise.reject(new AccountError(400, 'the login key is missing'))
    if (!isAccountId(vaultId)) return Promise.reject(new AccountError(400, 'not a vault id'))
    if (sealedBy !== undefined && sealedBy !== null && (!decoded(sealedBy, 16) || (sealedBy as string).length > 2048)) {
      return Promise.reject(new AccountError(400, 'the note on who deleted it is malformed'))
    }
    return this.update((data) => {
      const account = data.accounts[accountId]
      if (!account) throw new AccountError(who === 'admin' ? 404 : 401, 'unknown account')
      if (current && account.loginHash !== loginHash(current)) throw new AccountError(403, 'the current password is wrong')
      const vault = account.vaults[vaultId]
      if (!vault) throw new AccountError(404, account.deletedVaults?.[vaultId] ? 'that vault is deleted already' : 'no such vault')
      const deleted: StoredDeletedVault = {
        sealedName: vault.sealedName,
        wrappedKey: vault.wrappedKey,
        createdAt: vault.createdAt,
        deletedAt: now,
        purgeAt: now + graceMs,
        by: who === 'admin' ? 'admin' : 'owner',
        ...(typeof sealedBy === 'string' ? { sealedBy } : {})
      }
      delete account.vaults[vaultId]
      ;(account.deletedVaults ??= {})[vaultId] = deleted
      return deleted
    })
  }

  /**
   * Takes a deleted vault back while its data is still there. A vault the admin
   * deleted only the admin takes back; one made anew in its place, or keys replaced
   * since, leave it where it is.
   */
  restoreVault(accountId: string, vaultId: unknown, by: 'owner' | 'admin'): Promise<StoredAccount> {
    return this.update((data) => {
      const account = data.accounts[accountId]
      if (!account) throw new AccountError(by === 'admin' ? 404 : 401, 'unknown account')
      const deleted = isAccountId(vaultId) ? own(account.deletedVaults, vaultId) : undefined
      if (!deleted) throw new AccountError(404, 'no such deleted vault')
      const why = restoreRefusal(deleted, by)
      if (why) throw new AccountError(409, why)
      account.vaults[vaultId as string] = { sealedName: deleted.sealedName, wrappedKey: deleted.wrappedKey as string, createdAt: deleted.createdAt }
      delete account.deletedVaults?.[vaultId as string]
      return account
    })
  }

  /**
   * The accounts that hold a vault id, live or deleted - one, since `addVault` never gives an
   * id out twice; the admin's CLI finds a vault's account by it (0.9.25).
   */
  async accountsOfVault(vaultId: string): Promise<string[]> {
    return Object.values((await this.load()).accounts)
      .filter((account) => account.vaults[vaultId] !== undefined || account.deletedVaults?.[vaultId] !== undefined)
      .map((account) => account.accountId)
  }

  /** Deleted vaults whose time is up, for the sweep. */
  async vaultPurges(now = Date.now()): Promise<Array<{ accountId: string; vaultId: string }>> {
    const due: Array<{ accountId: string; vaultId: string }> = []
    for (const account of Object.values((await this.load()).accounts)) {
      for (const [vaultId, deleted] of Object.entries(account.deletedVaults ?? {})) {
        if (deleted.purgedAt === undefined && deleted.purgeAt <= now) due.push({ accountId: account.accountId, vaultId })
      }
    }
    return due
  }

  /** Deleted vaults whose data is still there - their connections are closed, the CLI's deletions too. */
  async pendingVaultDeletions(): Promise<Array<{ accountId: string; vaultId: string; deletedAt: number }>> {
    const pending: Array<{ accountId: string; vaultId: string; deletedAt: number }> = []
    for (const account of Object.values((await this.load()).accounts)) {
      for (const [vaultId, deleted] of Object.entries(account.deletedVaults ?? {})) {
        if (deleted.purgedAt === undefined) pending.push({ accountId: account.accountId, vaultId, deletedAt: deleted.deletedAt })
      }
    }
    return pending
  }

  /** The sweep cleared a deleted vault: its key and its backup keys go, the record stays. */
  settleVaultPurge(accountId: string, vaultId: string, now = Date.now()): Promise<void> {
    return this.update((data) => {
      const account = data.accounts[accountId]
      const deleted = account?.deletedVaults?.[vaultId]
      if (!account || !deleted) return
      deleted.purgedAt = now
      delete deleted.wrappedKey
      for (const [id, key] of Object.entries(account.backupKeys ?? {})) {
        if (key.vaultId !== vaultId) continue
        delete data.backupLogins[key.hash]
        delete account.backupKeys?.[id]
      }
    })
  }

  changePassword(accountId: string, request: PasswordChangeRequest): Promise<StoredAccount> {
    const current = decoded(request.loginKey, 32)
    const next = decoded(request.newLoginKey, 32)
    if (!current || !next) return Promise.reject(new AccountError(400, 'the login keys are missing'))
    if (!Number.isInteger(request.kdfVersion) || request.kdfVersion < 1) {
      return Promise.reject(new AccountError(400, 'unknown key derivation version'))
    }
    if (!decoded(request.wrappedPrivateKey, 16) || !decoded(request.wrappedAccountSecret, 16)) {
      return Promise.reject(new AccountError(400, 'incomplete key material'))
    }
    return this.update((data) => {
      const account = data.accounts[accountId]
      // A token alone - it travels in the socket URL - is not enough to
      // replace every wrapped key of the account.
      if (!account || account.loginHash !== loginHash(current)) throw new AccountError(403, 'the current password is wrong')
      const hash = loginHash(next)
      if (data.logins[hash] && data.logins[hash] !== accountId) throw new AccountError(409, 'choose another name or password')
      delete data.logins[account.loginHash]
      data.logins[hash] = accountId
      account.loginHash = hash
      account.kdfVersion = request.kdfVersion
      account.wrappedPrivateKey = request.wrappedPrivateKey
      account.wrappedAccountSecret = request.wrappedAccountSecret
      // Whoever signed in with the old password keeps the account secret, but
      // not the server: their token stops working here.
      account.sessions = sessionOf(account) + 1
      dropBackupKeys(data, account)
      return account
    })
  }

  /**
   * Makes or replaces the recovery code, or removes it (`record` null). Needs
   * the current password: a token alone could otherwise plant a code its
   * holder knows - with wrappings of nothing - and through a recovery replace
   * the account's keys.
   */
  setRecovery(accountId: string, loginKey: unknown, record: unknown, now = Date.now()): Promise<StoredAccount> {
    const current = decoded(loginKey, 32)
    if (!current) return Promise.reject(new AccountError(400, 'the login key is missing'))
    let recovery: StoredRecovery | null
    try {
      recovery = record === null ? null : recoveryOf(record, now)
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)))
    }
    return this.update((data) => {
      const account = data.accounts[accountId]
      if (!account || account.loginHash !== loginHash(current)) throw new AccountError(403, 'the current password is wrong')
      setRecoveryIn(data, account, recovery)
      return account
    })
  }

  /** The account a recovery key opens, or null - never why. */
  async findByRecovery(recoveryKey: unknown): Promise<StoredAccount | null> {
    const key = decoded(recoveryKey, 32)
    if (!key) return null
    const data = await this.load()
    const accountId = data.recoveries[loginHash(key)]
    return accountId ? (data.accounts[accountId] ?? null) : null
  }

  /**
   * A forgotten password: the recovery code sets a new name and password and
   * is spent - the request carries the next one. Every device signed in so far
   * is signed out. Null when the code opens no account. A wrong `totpCode`
   * changes nothing, so the code is not spent by a typo.
   */
  recover(request: RecoverCommitRequest, now = Date.now()): Promise<StoredAccount | null> {
    const key = decoded(request.recoveryKey, 32)
    const next = decoded(request.newLoginKey, 32)
    if (!key) return Promise.resolve(null)
    if (!next) return Promise.reject(new AccountError(400, 'the login key is missing'))
    if (!Number.isInteger(request.kdfVersion) || request.kdfVersion < 1) {
      return Promise.reject(new AccountError(400, 'unknown key derivation version'))
    }
    if (!decoded(request.wrappedPrivateKey, 16) || !decoded(request.wrappedAccountSecret, 16)) {
      return Promise.reject(new AccountError(400, 'incomplete key material'))
    }
    let recovery: StoredRecovery
    try {
      recovery = recoveryOf(request.recovery, now)
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)))
    }
    return this.update((data) => {
      const accountId = data.recoveries[loginHash(key)]
      const account = accountId ? data.accounts[accountId] : undefined
      if (!account) return null
      const hash = loginHash(next)
      if (data.logins[hash] && data.logins[hash] !== account.accountId) throw new AccountError(409, 'choose another name or password')
      // The code stands in for every factor: a lost phone is a reason to use
      // it. Whoever still has the app proves it with a code and keeps it -
      // never weaker than turning it off, which the code allows anyway.
      if (account.totp && request.totpCode !== undefined) {
        const step = totpMatch(Buffer.from(account.totp.secret, 'base64'), request.totpCode, now, account.totp.lastStep)
        if (step === null) throw new AccountError(401, 'wrong code')
        account.totp.lastStep = step
      } else {
        delete account.totp
      }
      setRecoveryIn(data, account, recovery)
      delete data.logins[account.loginHash]
      data.logins[hash] = account.accountId
      account.loginHash = hash
      account.kdfVersion = request.kdfVersion
      account.wrappedPrivateKey = request.wrappedPrivateKey
      account.wrappedAccountSecret = request.wrappedAccountSecret
      account.sessions = sessionOf(account) + 1
      dropBackupKeys(data, account)
      return account
    })
  }

  // --- backup keys -------------------------------------------------------------

  /**
   * A key a backup server reads one vault with. Needs the current password, as
   * a recovery code does: a token alone - it travels in the socket URL - must
   * not hand out a vault for good.
   */
  addBackupKey(accountId: string, loginKey: unknown, vaultId: unknown, backupKey: unknown, label: unknown, now = Date.now()): Promise<string> {
    const current = decoded(loginKey, 32)
    const key = decoded(backupKey, 32)
    if (!current) return Promise.reject(new AccountError(400, 'the login key is missing'))
    if (!key) return Promise.reject(new AccountError(400, 'the backup key is missing'))
    if (!isAccountId(vaultId)) return Promise.reject(new AccountError(400, 'not a vault id'))
    if (typeof label !== 'string' || label.length > MAX_LABEL) return Promise.reject(new AccountError(400, 'the label is missing or too long'))
    return this.update((data) => {
      const account = data.accounts[accountId]
      if (!account || account.loginHash !== loginHash(current)) throw new AccountError(403, 'the current password is wrong')
      if (!account.vaults[vaultId]) throw new AccountError(403, 'not your vault')
      const keys = (account.backupKeys ??= {})
      if (Object.keys(keys).length >= MAX_BACKUP_KEYS) throw new AccountError(409, 'too many backup keys; delete one first')
      const hash = loginHash(key)
      // 256 random bits do not collide: this one was sent twice.
      if (data.backupLogins[hash]) throw new AccountError(409, 'make another backup key')
      const id = randomBytes(8).toString('hex')
      keys[id] = { hash, vaultId, label: label.trim(), createdAt: now }
      data.backupLogins[hash] = { account: accountId, id }
      return id
    })
  }

  /** Removing one only takes access away, so the signed-in device is enough. */
  deleteBackupKey(accountId: string, id: unknown): Promise<StoredAccount> {
    return this.update((data) => {
      const account = data.accounts[accountId]
      if (!account) throw new AccountError(401, 'unknown account')
      const key = own(account.backupKeys, id)
      if (key && account.backupKeys) {
        delete data.backupLogins[key.hash]
        delete account.backupKeys[id as string]
      }
      return account
    })
  }

  /** The account and key a backup key opens, or null - never why. */
  async findBackupKey(backupKey: unknown): Promise<{ account: StoredAccount; id: string; key: StoredBackupKey } | null> {
    const key = decoded(backupKey, 32)
    if (!key) return null
    const data = await this.load()
    const found = data.backupLogins[loginHash(key)]
    const account = found ? data.accounts[found.account] : undefined
    const stored = found ? own(account?.backupKeys, found.id) : undefined
    return account && stored && found ? { account, id: found.id, key: stored } : null
  }

  async touchBackupKey(accountId: string, id: string, now = Date.now()): Promise<void> {
    await this.update((data) => {
      const key = own(data.accounts[accountId]?.backupKeys, id)
      if (key) key.lastUsedAt = now
    })
  }

  // --- two-factor sign-in ------------------------------------------------------

  /**
   * Turns two-factor sign-in on, with the secret the device made, once a code
   * from the app proves the app has it. Signs out every other device: they
   * sign in again, with a code.
   */
  enableTotp(accountId: string, loginKey: unknown, secret: unknown, code: unknown, now = Date.now()): Promise<StoredAccount> {
    const current = decoded(loginKey, 32)
    const key = decoded(secret, TOTP_SECRET_BYTES)
    if (!current) return Promise.reject(new AccountError(400, 'the login key is missing'))
    if (!key) return Promise.reject(new AccountError(400, 'the secret is missing'))
    return this.update((data) => {
      const account = data.accounts[accountId]
      if (!account || account.loginHash !== loginHash(current)) throw new AccountError(403, 'the current password is wrong')
      if (account.totp) throw new AccountError(409, 'two-factor sign-in is on already')
      const step = totpMatch(key, code, now, -1)
      if (step === null) throw new AccountError(403, 'the code does not match')
      account.totp = { secret: secret as string, createdAt: now, lastStep: step }
      account.sessions = sessionOf(account) + 1
      return account
    })
  }

  /**
   * Whether the code is right for the account now, and if so spends its step.
   * Null for an account without two-factor sign-in.
   */
  checkTotp(accountId: string, code: unknown, now = Date.now()): Promise<boolean | null> {
    return this.update((data) => {
      const totp = data.accounts[accountId]?.totp
      if (!totp) return null
      const step = totpMatch(Buffer.from(totp.secret, 'base64'), code, now, totp.lastStep)
      if (step === null) return false
      totp.lastStep = step
      return true
    })
  }

  /**
   * In the settings, on a device signed in: the password alone. Asking for a
   * code as well added nothing - session and password already make a new
   * recovery code, and that turns it off - and it locked out exactly the
   * person it is for: someone whose phone is gone.
   */
  disableTotp(accountId: string, loginKey: unknown): Promise<StoredAccount> {
    const current = decoded(loginKey, 32)
    if (!current) return Promise.reject(new AccountError(400, 'the login key is missing'))
    return this.update((data) => {
      const account = data.accounts[accountId]
      if (!account || account.loginHash !== loginHash(current)) throw new AccountError(403, 'the current password is wrong')
      delete account.totp
      return account
    })
  }

  /**
   * The admin's way, for a lost phone without a recovery code. The password
   * is still needed to sign in - and to decrypt anything.
   */
  turnOffTotp(accountId: string): Promise<boolean> {
    return this.update((data) => {
      const account = data.accounts[accountId]
      if (!account?.totp) return false
      delete account.totp
      return true
    })
  }

  /** The account can no longer sign in at once; its data goes with the server's next sweep. */
  remove(accountId: string, now = Date.now()): Promise<boolean> {
    return this.update((data) => {
      const account = data.accounts[accountId]
      if (!account) return false
      delete data.logins[account.loginHash]
      if (account.recovery) delete data.recoveries[account.recovery.hash]
      dropBackupKeys(data, account)
      data.retired ??= {}
      for (const vaultId of [...Object.keys(account.vaults), ...Object.keys(account.deletedVaults ?? {})]) data.retired[vaultId] = now
      delete data.accounts[accountId]
      data.removed[accountId] = now
      return true
    })
  }

  /** Accounts removed whose data the server has not cleared yet, with when. */
  async removed(): Promise<Record<string, number>> {
    return { ...(await this.load()).removed }
  }

  /** The server has cleared everything of a removed account. */
  settleRemoval(accountId: string): Promise<void> {
    return this.update((data) => {
      delete data.removed[accountId]
    })
  }

  bundle(account: StoredAccount): AccountBundle {
    return {
      accountId: account.accountId,
      signingPublicKey: account.signingPublicKey,
      wrappedSigningKey: account.wrappedSigningKey,
      kdfVersion: account.kdfVersion,
      publicKey: account.publicKey,
      wrappedPrivateKey: account.wrappedPrivateKey,
      wrappedAccountSecret: account.wrappedAccountSecret,
      vaults: Object.entries(account.vaults).map(([vaultId, vault]) => ({
        vaultId,
        sealedName: vault.sealedName,
        wrappedKey: vault.wrappedKey
      })),
      deletedVaults: Object.entries(account.deletedVaults ?? {})
        .map(([vaultId, deleted]) => ({
          vaultId,
          sealedName: deleted.sealedName,
          deletedAt: deleted.deletedAt,
          purgeAt: deleted.purgeAt,
          purgedAt: deleted.purgedAt ?? null,
          by: deleted.by,
          sealedBy: deleted.sealedBy ?? null,
          replacedBy: deleted.replacedBy ?? null,
          restorable: restoreRefusal(deleted, 'owner') === null
        }))
        .sort((a, b) => a.deletedAt - b.deletedAt),
      recovery: account.recovery ? { createdAt: account.recovery.createdAt } : null,
      totp: Boolean(account.totp),
      backupKeys: Object.entries(account.backupKeys ?? {})
        .map(([id, key]) => ({ id, vaultId: key.vaultId, label: key.label, createdAt: key.createdAt, lastUsedAt: key.lastUsedAt }))
        .sort((a, b) => a.createdAt - b.createdAt),
      replacing: account.replacing ?? null,
      keysReplacedAt: account.keysReplacedAt ?? null
    }
  }

  /**
   * Every key of the account at once (`docs/PHASE8.md`, S2): password,
   * account secret, identity, signing key, recovery code, every vault's key.
   * Needs the current password, signs out every device and ends every backup
   * key, as a password change does. What the devices need of the keys before
   * is kept with it, wrapped under the new secret, until one of them has
   * written the vaults anew (`finishReplacement`). One at a time.
   */
  replaceKeys(accountId: string, request: ReplaceKeysRequest, now = Date.now()): Promise<StoredAccount> {
    const current = decoded(request.loginKey, 32)
    const next = decoded(request.newLoginKey, 32)
    if (!current || !next) return Promise.reject(new AccountError(400, 'the login keys are missing'))
    if (!Number.isInteger(request.kdfVersion) || request.kdfVersion < 1) {
      return Promise.reject(new AccountError(400, 'unknown key derivation version'))
    }
    if (
      !decoded(request.publicKey, 65) ||
      !decoded(request.wrappedPrivateKey, 16) ||
      !decoded(request.wrappedAccountSecret, 16) ||
      !decoded(request.signingPublicKey, 65) ||
      !decoded(request.wrappedSigningKey, 16)
    ) {
      return Promise.reject(new AccountError(400, 'incomplete key material'))
    }
    const replacing = request.replacing
    if (
      !replacing ||
      typeof replacing.id !== 'string' ||
      !HEX_ID.test(replacing.id) ||
      !decoded(replacing.wrappedSecret, 16) ||
      !decoded(replacing.signingPublicKey, 65) ||
      !replacing.vaults ||
      typeof replacing.vaults !== 'object'
    ) {
      return Promise.reject(new AccountError(400, 'what the replacement needs of the keys before is missing'))
    }
    let recovery: StoredRecovery
    try {
      recovery = recoveryOf(request.recovery, now)
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)))
    }
    return this.update((data) => {
      const account = data.accounts[accountId]
      if (!account || account.loginHash !== loginHash(current)) throw new AccountError(403, 'the current password is wrong')
      if (account.replacing) throw new AccountError(409, 'the keys are being replaced already')
      if (request.signingPublicKey === account.signingPublicKey || request.publicKey === account.publicKey) {
        throw new AccountError(400, 'those are the keys from before')
      }
      const vaults = request.vaults ?? {}
      const ids = Object.keys(account.vaults)
      if (Object.keys(vaults).length !== ids.length || Object.keys(replacing.vaults).length !== ids.length) {
        throw new AccountError(400, 'every vault of the account needs its new key and its key before')
      }
      for (const id of ids) {
        const vault = vaults[id]
        if (!vault || !decoded(vault.sealedName, 16) || !decoded(vault.wrappedKey, 16) || !decoded(replacing.vaults[id], 16)) {
          throw new AccountError(400, 'every vault of the account needs its new key and its key before')
        }
      }
      const hash = loginHash(next)
      if (data.logins[hash] && data.logins[hash] !== accountId) throw new AccountError(409, 'choose another name or password')
      delete data.logins[account.loginHash]
      data.logins[hash] = accountId
      account.loginHash = hash
      account.kdfVersion = request.kdfVersion
      account.publicKey = request.publicKey
      account.wrappedPrivateKey = request.wrappedPrivateKey
      account.wrappedAccountSecret = request.wrappedAccountSecret
      account.signingPublicKey = request.signingPublicKey
      account.wrappedSigningKey = request.wrappedSigningKey
      for (const id of ids) {
        const vault = vaults[id]
        account.vaults[id] = { ...(account.vaults[id]), sealedName: vault.sealedName, wrappedKey: vault.wrappedKey }
      }
      // A deleted vault is not written anew: its key stays under the secret before.
      for (const deleted of Object.values(account.deletedVaults ?? {})) if (deleted.purgedAt === undefined) deleted.keysReplaced = true
      setRecoveryIn(data, account, recovery)
      account.replacing = {
        id: replacing.id,
        startedAt: now,
        wrappedSecret: replacing.wrappedSecret,
        signingPublicKey: replacing.signingPublicKey,
        vaults: Object.fromEntries(ids.map((id) => [id, replacing.vaults[id]]))
      }
      account.keysReplacedAt = now
      account.sessions = sessionOf(account) + 1
      dropBackupKeys(data, account)
      return account
    })
  }

  /** The vaults are written anew: what the replacement kept of the keys before goes. */
  finishReplacement(accountId: string, id: unknown): Promise<StoredAccount> {
    return this.update((data) => {
      const account = data.accounts[accountId]
      if (!account) throw new AccountError(401, 'unknown account')
      if (account.replacing && account.replacing.id === id) delete account.replacing
      return account
    })
  }
}
