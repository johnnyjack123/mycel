// A shared folder moved in the file manager while Obsidian was closed is asked about, and the person sets it right by hand instead of
// answering: renames it back in Obsidian, or moves on with it.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit19/put-back-by-hand.mts [1-5]
import { arrives, asked, check, delay, end, files, news, places, round, type Device, type Scene } from './scene.js'

const NOTES = { 'Team/Hub.md': 'hub\n', 'Team/Plan.md': 'plan\n', 'Team/Sub/Deep.md': 'deep\n', 'Mine.md': 'mine\n' }

async function moved({ share, pia }: Scene, device: Device, from: string, to: string): Promise<void> {
  await share('Team', pia)
  device.moveInAnswer = null
  await device.shutdown()
  await device.vault.renameFolder(from, to)
  check(await device.boot(), 'the device starts again')
  await delay(1_000)
  console.log(`      the window asks: ${asked(device)}`)
}

/** Nothing is asked any more, everyone has everything, and it still reaches the people in it. */
async function whole({ mac, windows, pia }: Scene, device: Device, at: string, other: Device, there: string): Promise<void> {
  await delay(4_000)
  console.log(`      the window asks: ${asked(device)}; news: ${news(device)}`)
  check(asked(device) === 'nothing', 'EXPECTED SAFE: nothing is asked any more')
  check(files(mac).length === 4 && files(windows).length === 4 && files(pia).length === 3, 'EXPECTED SAFE: each note is there once, everywhere', [files(mac), files(windows), files(pia)])
  check(places(pia) !== '' && places(mac) !== '', 'EXPECTED SAFE: the folder is still shared', [places(mac), places(pia)])
  for (const name of ['Hub.md', 'Sub/Deep.md']) {
    check(await arrives(device, `${at}/${name}`, other), `EXPECTED SAFE: what is written into ${name} arrives`)
    check(await arrives(other, `${there}/${name}`, device), 'EXPECTED SAFE: and the other way')
  }
}

await round('the owner renames it back in Obsidian', NOTES, async (scene) => {
  const { windows, pia } = scene
  await moved(scene, windows, 'Team', 'Team A')
  await windows.vault.renameFolder('Team A', 'Team')
  await whole(scene, windows, 'Team', pia, 'Shared/Team')
})

await round('a member renames it back in Obsidian', NOTES, async (scene) => {
  const { mac, pia } = scene
  await moved(scene, pia, 'Shared/Team', 'Shared/Team A')
  await pia.vault.renameFolder('Shared/Team A', 'Shared/Team')
  await whole(scene, pia, 'Shared/Team', mac, 'Team')
})

await round('note by note', NOTES, async (scene) => {
  const { windows, pia } = scene
  await moved(scene, windows, 'Team', 'Team A')
  for (const name of ['Hub.md', 'Plan.md', 'Sub/Deep.md']) {
    windows.vault['ensureParents'](`Team/${name}`)
    await windows.vault.rename(windows.vault.file(`Team A/${name}`), `Team/${name}`)
    await delay(3_000)
    console.log(`      the window asks: ${asked(windows)}`)
  }
  await whole(scene, windows, 'Team', pia, 'Shared/Team')
})

await round('put back in the file manager instead, before the next start', NOTES, async (scene) => {
  const { windows, pia } = scene
  await moved(scene, windows, 'Team', 'Team A')
  await windows.shutdown()
  await windows.vault.renameFolder('Team A', 'Team')
  check(await windows.boot(), 'Windows starts once more')
  await whole(scene, windows, 'Team', pia, 'Shared/Team')
})

await round('renamed once more, then restarted, then renamed back', NOTES, async (scene) => {
  const { windows, pia } = scene
  await moved(scene, windows, 'Team', 'Team A')
  await windows.vault.renameFolder('Team A', 'Team B')
  await delay(1_500)
  await windows.shutdown()
  check(await windows.boot(), 'Windows starts once more')
  await delay(1_000)
  console.log(`      the window asks: ${asked(windows)}`)
  await windows.vault.renameFolder('Team B', 'Team')
  await whole(scene, windows, 'Team', pia, 'Shared/Team')
})

await end()
