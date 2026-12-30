// Question 2: Pia has a note on its own and through its folder, and its owner moves it out of the folder. What is hers on its own is
// hers still - whatever becomes of the folder after that.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit22/given-twice-and-moved-out.mts [1-4]
import { check, delay, Device, end, eventually, files, holds, move, round, says } from './scene.js'

const NOTES = { 'Team/Plan.md': 'the plan\n', 'Team/Hub.md': 'hub\n', 'C.md': 'c\n' }
let words = 0

const at = (device: Device): string => files(device).find((path) => path.endsWith('Plan.md')) as string

async function both(mac: Device, pia: Device, what: string): Promise<void> {
  for (const [from, to, who] of [[pia, mac, 'Pia'], [mac, pia, 'the owner']] as Array<[Device, Device, string]>) {
    words += 1
    if (!at(from)) {
      check(false, `EXPECTED: ${what}: ${who} has the note`, files(from))
      continue
    }
    await from.vault.userWrite(at(from), `${from.vault.text(at(from))}word${words}\n`)
    const came = await eventually(() => says(to, `word${words}`), 10_000)
    check(came, `EXPECTED: ${what}: what ${who} writes arrives (cloud: ${String(from.store!.noteState(from.vault.file(at(from))))})`, holds(to))
  }
}

async function twice(scene: Parameters<Parameters<typeof round>[2]>[0]): Promise<{ docId: string; folder: string }> {
  const { mac, pia, share } = scene
  await share('Team', pia)
  const docId = mac.index!.docIdForPath('Team/Plan.md') as string
  const folder = mac.index!.liveFolders()[0].folderId
  await mac.sharing!.share(docId, pia.accountId, 'write', false)
  await delay(2_000)
  await both(mac, pia, 'in the folder and on its own')
  await move(mac, 'Team/Plan.md', 'Plan.md')
  await delay(6_000)
  const entry = pia.index!.entry(docId)
  console.log(`      moved out; Pia: ${files(pia).join(' | ')}; her entry: folder ${String(entry?.folder === folder)}, role ${String(entry?.role)}`)
  return { docId, folder }
}

await round('moved out, written in by both, and Pia starts again', NOTES, async (scene) => {
  const { mac, pia } = scene
  await twice(scene)
  await both(mac, pia, 'moved out')
  await pia.shutdown()
  check(await pia.boot(), 'Pia starts again')
  await delay(3_000)
  await both(mac, pia, 'after a start')
})

await round('moved out, then the folder taken from her', NOTES, async (scene) => {
  const { mac, pia } = scene
  const { folder } = await twice(scene)
  await mac.folders!.revoke(folder, pia.accountId)
  await delay(5_000)
  await both(mac, pia, 'the folder taken')
})

await round('moved out, then the folder is shared no longer', NOTES, async (scene) => {
  const { mac, pia } = scene
  const { folder } = await twice(scene)
  await mac.folders!.end(folder)
  await delay(5_000)
  await both(mac, pia, 'the folder ended')
})

await round('moved out, then she deletes her copy of the folder', NOTES, async (scene) => {
  const { mac, pia } = scene
  await twice(scene)
  const kept = at(pia)
  if (kept?.startsWith('Shared/Team/')) await move(pia, kept, 'Plan.md')
  await delay(3_000)
  await pia.vault.trashFolder('Shared/Team')
  await delay(6_000)
  await both(mac, pia, 'the folder left')
})

await end()
