// The account itself with real devices: signing the other devices out when
// the password changes, the recovery code and two-factor sign-in. The server
// runs in this process, on a port and in a directory of its own, never near
// the user's.
//
//   npm run test:account
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, Device, eventually, finish, useServer } from './harness.mjs'

const { docRoom } = await import('@mycel/shared')
const { TOTP_STEP_SECONDS, encodeRecoveryCode, newRecoverySecret, newTotpSecret, totpCode, totpStep } = await import(
  '@mycel/shared/crypto'
)
const { loadConfig } = await import('../../server/src/config.js')
const { startServer } = await import('../../server/src/server.js')

const root = mkdtempSync(join(tmpdir(), 'oc-account-selftest-'))
// The clock codes are checked against, shared with the "phone" below: every
// code it shows is for a step of its own, as if half a minute had passed, so
// no test waits for the next one.
let clock = Date.now()
const server = await startServer(
  loadConfig({
    HOST: '127.0.0.1',
    PORT: '0',
    MYCEL_DATA_DIR: root,
    MYCEL_REGISTRATION: 'open',
    MYCEL_JWT_SECRET: 'account-selftest-secret-of-32-characters'
  }),
  // Wrong passwords and codes on purpose, many more than an address may try.
  { logger: false, paceMs: 0, now: () => clock, maxFailures: 1_000 }
)

/** An authenticator app. */
class Phone {
  readonly secret = newTotpSecret()

  async code(): Promise<string> {
    clock += TOTP_STEP_SECONDS * 1000
    return totpCode(this.secret, totpStep(clock))
  }
}
useServer(`ws://127.0.0.1:${server.port}`)

/**
 * Runs `act` and answers how long the device's socket, which the server closes
 * meanwhile, took from being closed to being connected again, in milliseconds.
 */
async function reconnectTime(device: Device, act: () => Promise<unknown>): Promise<number> {
  let closedAt = 0
  let openedAt = 0
  const off = device.socket?.onStatus((status) => {
    if (status === 'disconnected' && closedAt === 0) closedAt = Date.now()
    else if (status === 'connected' && closedAt !== 0 && openedAt === 0) openedAt = Date.now()
  })
  await act()
  await eventually(() => openedAt !== 0, 10_000)
  off?.()
  return openedAt === 0 ? Number.POSITIVE_INFINITY : openedAt - closedAt
}

const run = Date.now().toString(36)
const NEW_PASSWORD = 'a different horse, battery and staple'
const A1 = new Device(`anna${run}`, true, { 'One.md': 'first\n', 'Two.md': 'second\n' })
const A2 = new Device(`anna${run}`, false)
const devices = [A1, A2]
try {
  check(await A1.boot(), 'A1 creates the account')
  check(await A2.boot(), 'A2 signs in')
  check(await eventually(() => A2.vault.text('One.md') === 'first\n' && A2.vault.text('Two.md') === 'second\n'), 'A2 has both notes')

  // --- a password change signs out the other devices -----------------------------
  const afterPassword = await reconnectTime(A1, () => A1.changePassword(NEW_PASSWORD))
  check(await eventually(() => A2.signedOut === 1 && !A2.signedIn && A2.store === null), 'A1 changes the password, and A2 is signed out while it runs')
  check(
    await eventually(() => A1.socket?.connected === true) && A1.signedOut === 0 && A1.signedIn,
    'A1, whose socket the server closed as well, carries on with its new token'
  )
  check(afterPassword < 500, 'and is connected again within half a second', { ms: afterPassword })
  await A1.vault.userWrite('One.md', 'first\nwritten after the change\n')
  const one = docRoom(A1.index?.docIdForPath('One.md') as string)
  check(await eventually(() => A1.socket?.isSettled(one) === true), 'and its edits still reach the server')
  check(A2.vault.text('One.md') === 'first\n', 'A2, signed out, hears nothing of it')

  // Nothing on the device is lost by being signed out.
  A2.vault.offlineWrite('Two.md', 'second\nwritten while signed out\n')
  check(await A2.boot().then(() => false, () => true), 'the old password no longer signs A2 in')
  A2.password = NEW_PASSWORD
  check(await A2.boot(), 'the new one does')
  check(
    await eventually(
      () =>
        A2.vault.text('One.md') === 'first\nwritten after the change\n' &&
        A1.vault.text('Two.md') === 'second\nwritten while signed out\n'
    ),
    'and both devices have both edits again',
    { a1: A1.vault.text('Two.md'), a2: A2.vault.text('One.md') }
  )

  // --- the recovery code: name and password forgotten ---------------------------------
  check(typeof A1.recoveryCode === 'string' && A1.hasRecoveryCode === true, 'the account got a recovery code when it was made')
  const firstCode = A1.recoveryCode as string
  const RECOVERED = 'recovered horse, battery and staple'
  const newName = `berta${run}`
  const A3 = new Device('', false)
  devices.push(A3)
  const typo = `${firstCode[0] === 'A' ? 'B' : 'A'}${firstCode.slice(1)}`
  check(
    await A3.recover(typo, newName, RECOVERED).then(
      () => false,
      (error: unknown) => error instanceof Error && error.message.includes('typo')
    ),
    'a typo in the code is caught on the device'
  )
  const unknown = await encodeRecoveryCode(newRecoverySecret())
  check(
    await A3.recover(unknown, newName, RECOVERED).then(
      () => false,
      (error: unknown) => error instanceof Error && error.message.includes('not known')
    ),
    'a code the server does not know is refused'
  )
  // Checked without being spent (1.0.5): the first step of a recovery alone, the keys opened and compared on the device.
  check((await A1.checkRecoveryCode(firstCode)) === 'valid', 'a signed-in device checks the code: it works')
  check((await A1.checkRecoveryCode(firstCode)) === 'valid', 'and checked again it still works: checking spent nothing')
  check((await A1.checkRecoveryCode(typo)) === 'not-a-code', 'checking a code with a typo says so')
  check((await A1.checkRecoveryCode(unknown)) === 'unknown', 'checking a code the server does not know says so')
  const other = new Device(`otto${run}`, true)
  devices.push(other)
  check(await other.boot(), 'another account starts')
  check((await A1.checkRecoveryCode(other.recoveryCode as string)) === 'other-account', "checking another account's code says it is another account's")
  await other.shutdown()
  await A3.recover(firstCode, newName, RECOVERED)
  check(typeof A3.recoveryCode === 'string' && A3.recoveryCode !== firstCode, 'the code alone sets a new name and password, and a new code comes back')
  check(await A3.boot(), 'the device that recovered opens the vault')
  check(
    await eventually(() => A3.vault.text('One.md') === 'first\nwritten after the change\n' && A3.vault.text('Two.md') === 'second\nwritten while signed out\n'),
    'the same vault, every note readable: the keys survived'
  )
  check(await eventually(() => A1.signedOut === 1 && A2.signedOut === 2), 'every other device is signed out', { a1: A1.signedOut, a2: A2.signedOut })
  check(
    await new Device('', false).recover(firstCode, newName, RECOVERED).then(
      () => false,
      () => true
    ),
    'the code used is spent'
  )
  check((await A3.checkRecoveryCode(firstCode)) === 'unknown', 'and checking it says it no longer works')
  check((await A3.checkRecoveryCode(A3.recoveryCode as string)) === 'valid', 'while the new one does')
  check(await A2.boot().then(() => false, () => true), 'the old name and password no longer sign in')
  A1.username = newName
  A1.password = RECOVERED
  check(await A1.boot(), 'the new ones do')
  await A1.vault.userWrite('One.md', 'first\nafter the recovery\n')
  check(await eventually(() => A3.vault.text('One.md') === 'first\nafter the recovery\n'), 'and the devices sync as before')

  // --- in the settings: a new code, or none ---------------------------------------------
  check(await A1.makeRecoveryCode('not the password at all').then(() => false, () => true), 'a new code needs the password')
  const before = A3.recoveryCode as string
  await A1.makeRecoveryCode()
  check(typeof A1.recoveryCode === 'string' && A1.recoveryCode !== before && A1.hasRecoveryCode === true, 'with it, one is made')
  check(await new Device('', false).recover(before, newName, RECOVERED).then(() => false, () => true), 'and the one before stops working at once')
  check((await A1.checkRecoveryCode(before)) === 'unknown' && (await A1.checkRecoveryCode(A1.recoveryCode as string)) === 'valid', 'as checking them says')
  check(await A1.deleteRecoveryCode('not the password at all').then(() => false, () => true), 'deleting it needs the password too')
  await A1.deleteRecoveryCode()
  check(A1.hasRecoveryCode === false, 'and leaves the account without one')
  check(
    await new Device('', false).recover(A1.recoveryCode as string, newName, RECOVERED).then(() => false, () => true),
    'so that no code opens it'
  )

  // --- two-factor sign-in ---------------------------------------------------------------
  const phone = new Phone()
  check(await A1.enableTotp(phone.secret, '000000').then(() => false, () => true), 'two-factor sign-in needs a code the app made')
  const code = await phone.code()
  const afterTotp = await reconnectTime(A1, () => A1.enableTotp(phone.secret, code))
  check(A1.hasTotp === true, 'with one, A1 turns it on')
  check(await eventually(() => A3.signedOut === 1 && !A3.signedIn), 'and every other device is signed out', { a3: A3.signedOut })
  check(await eventually(() => A1.socket?.connected === true) && A1.signedOut === 1, 'A1 itself carries on')
  check(afterTotp < 500, 'connected again within half a second', { ms: afterTotp })

  check(
    (await A3.boot().then(
      () => false,
      (error: unknown) => error instanceof Error && error.message.includes('cancelled')
    )) && A3.askedForCode.join() === 'false',
    'the password alone no longer signs A3 in: it asks for a code',
    A3.askedForCode
  )
  let wrongFirst = true
  A3.authenticator = {
    code: async () => {
      if (!wrongFirst) return phone.code()
      wrongFirst = false
      return '000000'
    }
  }
  check(await A3.boot(), 'with a code from the app it does')
  check(A3.askedForCode.slice(-2).join() === 'false,true', 'after asking again for a wrong one', A3.askedForCode)
  await A1.vault.userWrite('Two.md', 'second\nwith two factors\n')
  check(await eventually(() => A3.vault.text('Two.md') === 'second\nwith two factors\n'), 'and syncs as before')
  check(await A1.disableTotp('not the password at all').then(() => false, () => true), 'turning it off needs the password')

  // The password is forgotten, the phone is not: the recovery keeps two-factor
  // sign-in, and the entry in the app goes on working.
  await A1.makeRecoveryCode()
  const KEPT = 'forgotten horse, battery and staple'
  const A5 = new Device('', false)
  devices.push(A5)
  A5.keepTotp = async () => null
  check(
    await A5.recover(A1.recoveryCode as string, newName, KEPT).then(
      () => false,
      (error: unknown) => error instanceof Error && error.message.includes('cancelled')
    ),
    'closing the question about two-factor sign-in cancels the recovery'
  )
  let wrongKeep = true
  A5.keepTotp = async () => {
    if (!wrongKeep) return { code: await phone.code() }
    wrongKeep = false
    return { code: '000000' }
  }
  await A5.recover(A1.recoveryCode as string, newName, KEPT)
  check(JSON.stringify(A5.askedToKeep) === '[null,null,"wrong"]', 'the code still worked after that, and a wrong code from the app is asked for again', A5.askedToKeep)
  check(!A5.totpWasOn && (await A5.boot()) && A5.hasTotp === true, 'with the right one the recovery keeps two-factor sign-in')
  check(await eventually(() => A1.signedOut === 2 && A3.signedOut === 2), 'and still signs out every other device', { a1: A1.signedOut, a3: A3.signedOut })
  A1.password = KEPT
  A1.authenticator = { code: () => phone.code() }
  const asked = A1.askedForCode.length
  check(
    (await A1.boot()) && A1.askedForCode.length === asked + 1,
    'they sign in with the new password and a code from the entry the app had all along',
    A1.askedForCode
  )

  // The phone is lost, and the codes of an old entry do not fit: once codes
  // are blocked the question offers only to turn it off - the recovery code
  // still gets in.
  await A1.makeRecoveryCode()
  const RECOVERED_AGAIN = 'phone gone, horse, battery and staple'
  const A4 = new Device('', false)
  devices.push(A4)
  A4.keepTotp = async (problem) => (problem === 'blocked' ? 'off' : { code: '000000' })
  await A4.recover(A1.recoveryCode as string, newName, RECOVERED_AGAIN)
  check(
    A4.askedToKeep[0] === null && A4.askedToKeep.at(-1) === 'blocked' && A4.askedToKeep.slice(1, -1).every((problem) => problem === 'wrong'),
    'five wrong codes block keeping it',
    A4.askedToKeep
  )
  check(A4.totpWasOn && (await A4.boot()) && A4.hasTotp === false, 'and the recovery turns two-factor sign-in off')
  A1.password = RECOVERED_AGAIN
  A1.authenticator = null
  check(await eventually(() => A1.signedOut === 3) && (await A1.boot()), 'the other devices sign in with the password alone again')

  const newPhone = new Phone()
  await A4.enableTotp(newPhone.secret, await newPhone.code())
  check(A4.hasTotp === true, 'it can be turned on again, with the new phone')
  // The phone gone again, the device still signed in: the password is enough.
  await A4.disableTotp()
  check(A4.hasTotp === false, 'and off with the password alone, no code from the app')
  check(await eventually(() => A1.signedOut === 4), 'A1 was signed out when it went on', { a1: A1.signedOut })
  const askedBefore = A1.askedForCode.length
  check((await A1.boot()) && A1.askedForCode.length === askedBefore, 'and signs in again with no code', A1.askedForCode)

  // What the account says changes on one device, and the others show it at
  // once - before, only after a restart.
  // Both connected, so the server's word is what brings it, not a reconnect.
  await eventually(() => A1.socket?.connected === true && A4.socket?.connected === true)
  await A1.makeRecoveryCode()
  check(
    await eventually(() => typeof A1.recoveryMadeAt === 'number' && A4.recoveryMadeAt === A1.recoveryMadeAt),
    'a recovery code made on A1 shows on A4 without a restart',
    { a1: A1.recoveryMadeAt, a4: A4.recoveryMadeAt }
  )
  await A4.deleteRecoveryCode()
  check(await eventually(() => A1.hasRecoveryCode === false), 'and deleted on A4, on A1')

  // --- deleting the vault on the server (0.9.24) ------------------------------------------------
  await eventually(() => A1.socket?.connected === true && A4.socket?.connected === true)
  check(await A1.deleteVault('not the password at all').then(() => false, () => true), 'deleting the vault on the server needs the password')
  const heardBefore = A4.vaultDeletions
  const deletedId = await A1.deleteVault()
  check(
    await eventually(() => A4.vaultDeletions > heardBefore && A4.socket?.connected === false),
    "deleted from A1, the vault's connection on A4 closes and says why - and does not try again",
    { heard: A4.vaultDeletions, connected: A4.socket?.connected }
  )
  await new Promise((resolve) => setTimeout(resolve, 1_500))
  check(A4.socket?.connected === false, 'still closed a moment later')
  const found = await A4.vaultState()
  check(
    'deleted' in found &&
      found.deleted.vaultId === deletedId &&
      found.deleted.by === 'owner' &&
      found.deleted.device === A1.username &&
      found.deleted.restorable &&
      found.deleted.purgedAt === null,
    'a start finds it deleted - by its owner, from which device, restorable for its week - and makes nothing anew unasked',
    found
  )
  await A4.restoreVault(deletedId)
  const back = await A1.vaultState()
  check('vaultId' in back && back.vaultId === deletedId, 'taken back on A4, it is the same vault again on A1', back)
  await A4.shutdown()
  check(await A4.boot(), 'and A4 syncs it again')
  check(await eventually(() => A4.socket?.connected === true), 'connected', { connected: A4.socket?.connected })

  await A1.deleteVault()
  const anew = await A4.createVaultAnew(deletedId)
  check(anew !== deletedId, 'uploaded anew, the vault of that name takes another id')
  const onA1 = await A1.vaultState()
  check('vaultId' in onA1 && onA1.vaultId === anew, 'and every device of the account finds the new one by its name', onA1)
  check(await A1.restoreVault(deletedId).then(() => false, () => true), 'the deleted one can no longer be taken back next to it')
} catch (error) {
  check(false, 'the scenario ran to the end', error instanceof Error ? error.stack : String(error))
} finally {
  for (const device of devices) await device.shutdown()
  await server.close()
  rmSync(root, { recursive: true, force: true })
}

finish()
