// A PDF is deleted on one device while a reader has it open on the other: it cannot go to the trash there, and is tried again
// after half a minute (`StuckDeletes`). Before it goes, the server is asked whether it holds the content - and without a
// network that fails before the trash is tried, so nothing says when to try next: the moment it was due lies in the past, and
// the timer comes back every 50 ms. Each time the file is read and hashed anew, for as long as there is no network; and a
// file that takes longer than 50 ms leaves a queue of passes behind that everything else of the attachments waits in.
//
// Run: tsx --tsconfig scripts/tsconfig.json scripts/audit20/tried-again-without-a-network.mts
import { check, delay, duo, end, eventually, files, offline } from './scene.js'

const report = Uint8Array.from({ length: 8 * 1024 * 1024 }, (_, at) => (at * 7) % 251)

await duo('a PDF open in a reader, and the network gone', { 'Report.pdf': report, 'C.md': 'c\n' }, async ({ mac, windows }) => {
  const manager = windows.fileManager as unknown as { trashFile(file: { path: string }): Promise<void> }
  const trash = manager.trashFile.bind(manager)
  let open = true
  let tried = 0
  manager.trashFile = async (file) => {
    if (open && file.path === 'Report.pdf') {
      tried += 1
      throw new Error(`EBUSY: resource busy or locked, rename '${file.path}'`)
    }
    return trash(file)
  }
  await mac.vault.trash(mac.vault.getAbstractFileByPath('Report.pdf') as never)
  check(await eventually(() => tried === 1, 6_000), 'the trash refuses it once', tried)

  // The network goes: the socket, and every request.
  const back = offline(windows)
  const api = windows.api as unknown as { http: unknown }
  const http = api.http
  api.http = async () => {
    throw new Error('net::ERR_INTERNET_DISCONNECTED')
  }

  const store = windows.attachments as unknown as { applyRemoteChanges(): Promise<void>; applyDelete(id: string): Promise<void> }
  let asked = 0
  let done = 0
  const pass = store.applyRemoteChanges.bind(store)
  store.applyRemoteChanges = () => {
    asked += 1
    return pass()
  }
  const one = store.applyDelete.bind(store)
  store.applyDelete = async (id) => {
    try {
      await one(id)
    } finally {
      done += 1
    }
  }
  await delay(28_000)
  const before = { asked, done }
  await delay(12_000)
  console.log(`      in 28 s until it was due: ${before.asked} passes asked for; in the 12 s after: ${asked - before.asked} asked for, the file read and hashed ${done - before.done} times`)
  check(asked - before.asked < 20, 'EXPECTED: tried again now and then, not without end', { asked: asked - before.asked, readAndHashed: done - before.done })
  const waiting = Date.now()
  const queue = asked - before.asked - (done - before.done)
  api.http = http
  open = false
  back()
  check(await eventually(() => !files(windows).includes('Report.pdf'), 30_000), 'it goes to the trash once it can', files(windows))
  console.log(`      online again, ${queue} passes still queued; gone after ${Date.now() - waiting} ms`)
})

await end()
