// What the two servers use of Node, each module named here alone. Neither server ever runs in Obsidian, whose plugins may
// not count on Node: the review of the community directory reads the whole repository, and warned about every one of some
// ninety imports. Files go through `files.ts` and its guard, never through here; starting a program is `restic.ts`'s alone.
export { createHash, createHmac, randomBytes, timingSafeEqual, type Hash } from 'node:crypto'
export { lookup } from 'node:dns/promises'
export { once } from 'node:events'
export type { IncomingMessage } from 'node:http'
export { isIP, type AddressInfo } from 'node:net'
export { hostname, tmpdir } from 'node:os'
export { basename, dirname, join, relative, resolve, sep } from 'node:path'
export type { Duplex, Writable } from 'node:stream'
export { clearInterval, clearTimeout, setInterval, setTimeout } from 'node:timers'
export { fileURLToPath } from 'node:url'
export { parseEnv } from 'node:util'
