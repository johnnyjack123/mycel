// A frame this device has no key for yet - the first change under a new epoch, whose key it asks the server for - is put off
// and asked for again two seconds later (`VaultSocket.stall`); until then nothing more of the room is applied. But the device
// goes on sending: its own push is refused with `rekey`, which asks for the room again at once - while `stalled` still stands,
// so `applyFrame` passes over what comes -, and the push that follows is acknowledged. The acknowledgement moves the log
// position to its own place ("everything the server sent before this acknowledgement has been applied"): the frame put off is
// behind it now, and is never asked for again. All it takes is a failed request for the keys, and typing within two
// seconds. This device then lacks a change everybody else has, and every later one of the same writer waits for it in Yjs:
// what they write no longer arrives here, whatever happens, and nothing says so.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit18/change-skipped-after-a-failed-key.mts [round]
import { check, delay, end, eventually, round, type Scene } from './scene.js'

const NOTES = { 'Team/Hub.md': 'hub\n' }

async function scene({ mac, pia, quin, share }: Scene, fails: boolean, types: boolean): Promise<void> {
  await share('Team', pia)
  await share('Team', quin)
  const theirs = 'Shared/Team/Hub.md'
  // The note is in use on both: what is written arrives at once.
  await mac.vault.userWrite('Team/Hub.md', 'hub\nfirst\n')
  check(await eventually(() => pia.vault.text(theirs) === 'hub\nfirst\n'), 'a change arrives before')
  // Requests for keys fail for half a second, as a phone's do between two networks; every later one is answered.
  const api = pia.api as unknown as { keys(room: string): Promise<unknown> }
  const real = api.keys.bind(api)
  let failed = 0
  let until = 0
  api.keys = async (room) => {
    if (fails && (until === 0 || Date.now() < until)) {
      if (until === 0) until = Date.now() + 500
      failed += 1
      throw new Error('the network was gone for a moment')
    }
    return real(room)
  }
  // Someone else is taken out of the folder: everything in it moves to a new epoch.
  await mac.folders!.revoke(mac.folders!.ownFolderIds()[0], quin.accountId)
  await mac.vault.userWrite('Team/Hub.md', 'hub\nfirst\nfrom the Mac\n')
  if (fails) check(await eventually(() => until > 0 && Date.now() > until, 8_000), 'the requests for the new key failed for half a second', failed)
  if (types) await pia.vault.userWrite(theirs, `Pia types\n${pia.vault.text(theirs)}`)
  await delay(12_000)
  const text = pia.vault.text(theirs) ?? ''
  check(text.includes('from the Mac'), 'EXPECTED SAFE: the change put off is on Pia\'s device in the end', text)
  await mac.vault.userWrite('Team/Hub.md', `${mac.vault.text('Team/Hub.md')}later from the Mac\n`)
  await delay(3_000)
  check((pia.vault.text(theirs) ?? '').includes('later from the Mac'), 'EXPECTED SAFE: and what is written later', pia.vault.text(theirs))
  if (types) check((mac.vault.text('Team/Hub.md') ?? '').includes('Pia types'), 'what Pia wrote is on the Mac', mac.vault.text('Team/Hub.md'))
  await pia.shutdown()
  await pia.boot()
  await delay(3_000)
  check(pia.vault.text(theirs) === mac.vault.text('Team/Hub.md'), 'EXPECTED SAFE: after a restart both say the same', { pia: pia.vault.text(theirs), mac: mac.vault.text('Team/Hub.md') })
}

await round('for comparison: the key is had at once, Pia types', NOTES, (each) => scene(each, false, true))
await round('for comparison: the requests fail for half a second, Pia does not type', NOTES, (each) => scene(each, true, false))
await round('the requests fail for half a second, and Pia types', NOTES, (each) => scene(each, true, true))

await end()
