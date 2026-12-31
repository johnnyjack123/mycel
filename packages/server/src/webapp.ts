import { join } from '@mycel/shared/builtins'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { LINK_PAGE } from '@mycel/shared'
import { openFolder, readBytes } from '@mycel/shared/files'

// The web app a link opens (1.1, docs/PHASE9.md): the files `packages/web` builds,
// served from a fixed list - no path of a request ever names a file. The secret
// of a link stays in the page's fragment, which no request carries; what these
// headers guard is the page holding it: no script but its own, nothing loaded
// from anywhere else, no referrer, never inside someone else's frame.

const PAGE = 'index.html'
const FILES: Readonly<Record<string, string>> = {
  'app.js': 'text/javascript; charset=utf-8',
  'app.css': 'text/css; charset=utf-8',
  // Without an icon of its own a browser asks for /favicon.ico, which the server answers with 401.
  'icon.svg': 'image/svg+xml',
  // Keeps the files above for a link opened offline (1.0.10); its scope is the page's address, where it lies.
  'sw.js': 'text/javascript; charset=utf-8'
}
const HOST = /^[a-z0-9.-]+(:\d{1,5})?$/i

/** The page's policy: its own scripts and styles, pictures it made itself, and connections to this server alone. */
function policy(request: FastifyRequest): string {
  // `'self'` covers a WebSocket to the same host only in browsers of the last few years; the host named as well.
  const host = request.headers.host ?? ''
  const sockets = HOST.test(host) ? ` wss://${host} ws://${host}` : ''
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' blob:",
    `connect-src 'self'${sockets}`,
    "manifest-src 'self'",
    "worker-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'"
  ].join('; ')
}

function headers(request: FastifyRequest): Record<string, string> {
  return {
    'content-security-policy': policy(request),
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'cross-origin-opener-policy': 'same-origin',
    'cache-control': 'no-cache'
  }
}

/** Registers the web app's routes; returns their patterns, which take no token. */
export function registerWebApp(app: FastifyInstance, webDir: string): string[] {
  // Opened with the first page asked for: not built is no reason not to start.
  let opened = false
  async function send(request: FastifyRequest, reply: FastifyReply, name: string, type: string): Promise<FastifyReply> {
    let body: Buffer
    try {
      if (!opened) openFolder(webDir, 'read-only')
      opened = true
      body = await readBytes(join(webDir, name))
    } catch {
      app.log.warn(`the web app is not built in ${webDir}: npm run build -w @mycel/web`)
      return reply.code(503).headers(headers(request)).type('text/plain; charset=utf-8').send('The web app is not available on this server.')
    }
    return reply.code(200).headers(headers(request)).type(type).send(body)
  }

  const page = (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> => send(request, reply, PAGE, 'text/html; charset=utf-8')
  app.get(LINK_PAGE, page)
  app.get<{ Params: { linkId: string } }>(`${LINK_PAGE}:linkId`, async (request, reply) => {
    if (!/^[0-9a-f]{32}$/.test(request.params.linkId)) return reply.code(404).headers(headers(request)).send({ error: 'not a link' })
    return page(request, reply)
  })
  for (const [name, type] of Object.entries(FILES)) {
    app.get(`${LINK_PAGE}${name}`, (request, reply) => send(request, reply, name, type))
  }
  return [LINK_PAGE, `${LINK_PAGE}:linkId`, ...Object.keys(FILES).map((name) => `${LINK_PAGE}${name}`)]
}
