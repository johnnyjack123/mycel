// Question 2, found by its ordinary use (`on-its-own-in-ordinary-use.mts`, rounds 6 and 10): Pia is given a note without its history,
// and nobody has written in it since. Then someone else is given it as well, or the folder it is in. At Pia's next connection her
// device takes the server for one that lost its data: the note is held, nothing she writes goes out, and she is asked.
//
// Her place in the log is the starting snapshot itself. The second share made that anew under another epoch, of which her device
// heard at once (`rekey`) - and by that epoch being the room's own, the snapshot no longer counts as made anew
// (`VaultSocket.applySnapshot`, `reKeyed`).
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit22/a-second-person-given-the-note.mts [1-5]
import { check, delay, Device, end, eventually, files, holds, offline, round, says } from './scene.js'

const NOTES = { 'Plan.md': 'the plan\n', 'Mine.md': 'mine\n', 'Plans/Hub.md': 'hub\n', 'Plans/P.md': 'p\n' }

async function given(mac: Device, pia: Device, path: string): Promise<string> {
  const docId = mac.index!.docIdForPath(path) as string
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  check(await eventually(() => files(pia).some((each) => each.endsWith(path.slice(path.lastIndexOf('/') + 1))), 15_000), 'Pia has the note', files(pia))
  await delay(1_500)
  return docId
}

async function goesOn(mac: Device, pia: Device, name: string): Promise<void> {
  await delay(2_500)
  const at = files(pia).find((path) => path.endsWith(name)) as string
  check(pia.asked === 0, 'EXPECTED: Pia is not asked whether the server lost its data', pia.askedAbout)
  await pia.vault.userWrite(at, `${pia.vault.text(at)}of Pia\n`)
  const arrives = await eventually(() => says(mac, 'of Pia'), 8_000)
  check(arrives, `EXPECTED: what she writes arrives (cloud: ${String(pia.store!.noteState(pia.vault.file(at)))})`, holds(mac))
}

await round('a note given to Pia, then to Quin; Pia starts again', NOTES, async ({ mac, pia, quin }) => {
  const docId = await given(mac, pia, 'Plan.md')
  await mac.sharing!.share(docId, quin.accountId, 'write', false)
  await delay(2_500)
  await pia.shutdown()
  check(await pia.boot(), 'Pia starts again')
  await goesOn(mac, pia, 'Plan.md')
})

await round('the same, only the network gone for a moment', NOTES, async ({ mac, pia, quin }) => {
  const docId = await given(mac, pia, 'Plan.md')
  await mac.sharing!.share(docId, quin.accountId, 'write', false)
  await delay(2_500)
  const back = offline(pia)
  await delay(500)
  back()
  await goesOn(mac, pia, 'Plan.md')
})

await round('the same, Pia away while Quin is given it', NOTES, async ({ mac, pia, quin }) => {
  const docId = await given(mac, pia, 'Plan.md')
  await pia.shutdown()
  await mac.sharing!.share(docId, quin.accountId, 'write', false)
  await delay(1_000)
  check(await pia.boot(), 'Pia starts again')
  await goesOn(mac, pia, 'Plan.md')
})

await round('a folder given to Pia, then to Quin; Pia starts again', NOTES, async ({ mac, pia, quin, share }) => {
  await share('Plans', pia)
  await share('Plans', quin)
  await delay(1_500)
  await pia.shutdown()
  check(await pia.boot(), 'Pia starts again')
  await goesOn(mac, pia, 'P.md')
})

await round('given, then taken from her and given again while she looks on; Pia starts again', NOTES, async ({ mac, pia }) => {
  const docId = await given(mac, pia, 'Plan.md')
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  await delay(2_500)
  await pia.shutdown()
  check(await pia.boot(), 'Pia starts again')
  await goesOn(mac, pia, 'Plan.md')
})

await end()
