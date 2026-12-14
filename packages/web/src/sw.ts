// The page's service worker (1.0.10, L8): keeps the page's own files, so a link opened again without a network still
// opens - what the notes hold is in the browser's IndexedDB (`core/storage.ts`). Online, every file comes from the server
// as ever; the files kept are only the fallback. They are kept per build, all of them at once, so a page offline never
// mixes two versions. Nothing else is ever answered from here: no key, no picture, no socket.

/** The build these files belong to, set by `build.mjs`: a new build is a new worker, which keeps its own files. */
declare const BUILD: string

interface WaitingEvent extends Event {
  waitUntil(work: Promise<unknown>): void
}

interface RequestEvent extends WaitingEvent {
  readonly request: Request
  respondWith(response: Promise<Response>): void
}

/** A page asking something of the worker; it answers where the question came from. */
interface PageMessage extends Event {
  readonly data: unknown
  readonly source: { postMessage(message: unknown): void } | null
}

interface WorkerScope {
  readonly location: Location
  addEventListener(type: 'install' | 'activate', listener: (event: WaitingEvent) => void): void
  addEventListener(type: 'fetch', listener: (event: RequestEvent) => void): void
  addEventListener(type: 'message', listener: (event: PageMessage) => void): void
  skipWaiting(): Promise<void>
  readonly clients: { claim(): Promise<void> }
}

const scope = self as unknown as WorkerScope
const PREFIX = 'mycel-page-'
const CACHE = `${PREFIX}${BUILD}`
const PAGE = '/s/'
const FILES = [PAGE, '/s/app.js', '/s/app.css', '/s/icon.svg']
const LINK = /^\/s\/[0-9a-f]{32}\/?$/
/** A network that answers nothing - a train's, a hotel's - is given up on after this, and the kept page shown. */
const NETWORK_WAIT_MS = 6_000

scope.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(FILES))
      .then(() => scope.skipWaiting())
  )
})

scope.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name.startsWith(PREFIX) && name !== CACHE).map((name) => caches.delete(name))))
      .then(() => scope.clients.claim())
  )
})

// A page asks which build this worker keeps, once it took over: told to reload only when it runs another (1.0.16).
scope.addEventListener('message', (event) => {
  if (event.data === 'build') event.source?.postMessage({ build: BUILD })
})

scope.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== scope.location.origin) return
  // Every link's address is the one page; its fragment, the secret, never reaches here.
  const kept = url.pathname === PAGE || LINK.test(url.pathname) ? PAGE : FILES.includes(url.pathname) ? url.pathname : null
  if (!kept) return
  event.respondWith(fromNetwork(request, kept))
})

async function fromNetwork(request: Request, kept: string): Promise<Response> {
  try {
    return await withTimeout(fetch(request), NETWORK_WAIT_MS)
  } catch {
    const cached = await caches.open(CACHE).then((cache) => cache.match(kept))
    return cached ?? Response.error()
  }
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = self.setTimeout(() => reject(new Error('the network does not answer')), ms)
    work.then(
      (value) => {
        self.clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        self.clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    )
  })
}
