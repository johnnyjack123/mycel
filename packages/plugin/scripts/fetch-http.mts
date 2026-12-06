// A `fetch`-based client for the tests, which run in Node. The plugin itself uses Obsidian's `requestUrl`
// (`obsidianHttp`), as Obsidian's guidelines ask.

import type { HttpClient } from '../src/account/api.js'

export const fetchHttp: HttpClient = async (request) => {
  const headers: Record<string, string> = {}
  if (request.bytes) headers['Content-Type'] = 'application/octet-stream'
  else if (request.body !== undefined) headers['Content-Type'] = 'application/json'
  if (request.token) headers.Authorization = `Bearer ${request.token}`
  const response = await fetch(request.url, {
    method: request.method,
    headers,
    body: request.bytes ? new Uint8Array(request.bytes) : request.body === undefined ? undefined : JSON.stringify(request.body)
  })
  if (request.binary && response.ok) return { status: response.status, json: null, bytes: new Uint8Array(await response.arrayBuffer()) }
  let json: unknown = null
  try {
    json = await response.json()
  } catch {
    // not every error has a body
  }
  return { status: response.status, json }
}
