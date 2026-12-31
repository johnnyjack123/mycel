/** Every request the backup server makes of the sync server. `requestUrl` is Obsidian's; this is Node's own. */
export function request(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, init)
}
