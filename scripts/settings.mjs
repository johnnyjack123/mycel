// The servers' settings, as the installers, the compose files and the samples in docs/ name them.
//
//   node scripts/settings.mjs check        every key an installer writes is read by its compose file, and every key a
//                                          compose file reads is in its sample - the sample is what a release's notes
//                                          are made from, so a setting missing there would never be announced; and the
//                                          installers, and every address of them in the docs, name the release the
//                                          root's manifest.json names
//   node scripts/settings.mjs notes <tag>  the release notes' part on the settings new since the release before <tag>;
//                                          nothing when there are none
//
// No dependencies: the publish job runs it without installing anything.
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

/** An installer's address at a release's tag - where the README sends whoever installs that release. */
const raw = (tag) => `https://raw.githubusercontent.com/johnnyjack123/mycel/${tag}/install`

const SERVERS = [
  {
    name: 'Sync server',
    installer: 'install/server.sh',
    compose: 'docker-compose.yml',
    sample: 'docs/server.env',
    // The commands the README gives.
    run: (tag) => [`curl -fsSL ${raw(tag)}/server.sh -o install-server.sh`, 'bash install-server.sh'],
  },
  {
    name: 'Backup server',
    installer: 'install/backup.sh',
    compose: 'docker-compose.backup.yml',
    sample: 'docs/backup.env',
    run: (tag) => [`curl -fsSL ${raw(tag)}/backup.sh -o install-backup.sh`, 'bash install-backup.sh'],
  },
]

const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n')

/** Every key a sample names, set or commented out, with the comment above it. */
function sampleKeys(text) {
  const keys = new Map()
  let comment = []
  let last = ''
  for (const line of text.split('\n')) {
    const key = /^[ \t]*(?:#[ \t]*)?([A-Z][A-Z0-9_]*)=/.exec(line)
    if (key) {
      // Keys right below each other share the comment above the first (PUID, PGID).
      const said = comment.join(' ').replace(/\s+/g, ' ').trim() || last
      if (!keys.has(key[1])) keys.set(key[1], said)
      last = said
      comment = []
    } else if (/^[ \t]*#/.test(line)) {
      comment.push(line.replace(/^[ \t]*#[ \t]?/, ''))
    } else {
      comment = []
      last = ''
    }
  }
  return keys
}

const composeKeys = (text) => new Set([...text.matchAll(/\$\{([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]))
const requiredKeys = (text) => new Set([...text.matchAll(/\$\{([A-Z][A-Z0-9_]*):\?/g)].map((m) => m[1]))
const installerKeys =(text) => new Set([...text.matchAll(/printf "([A-Z][A-Z0-9_]*)='/g)].map((m) => m[1]))

function check() {
  const problems = []
  for (const server of SERVERS) {
    const sample = sampleKeys(read(server.sample))
    const compose = composeKeys(read(server.compose))
    const installer = installerKeys(read(server.installer))
    if (installer.size === 0) problems.push(`${server.installer}: no setting found - has the way it writes them changed?`)
    for (const key of installer) {
      if (!compose.has(key)) problems.push(`${server.installer} writes ${key}, which ${server.compose} never reads`)
    }
    for (const key of compose) {
      if (!sample.has(key)) problems.push(`${server.compose} reads ${key}, which ${server.sample} does not name`)
    }
  }
  // Installed from the release's tag, an installer takes the compose file from there too: a README or an installer
  // naming another release sends people to an older server, or to one never released.
  const release = JSON.parse(read('manifest.json')).version
  for (const server of SERVERS) {
    if (!read(server.installer).includes(`RELEASE="${release}"`)) problems.push(`${server.installer}: RELEASE is not ${release}`)
  }
  for (const doc of ['README.md', 'docs/SERVER.md', 'docs/BACKUP.md', ...SERVERS.map((server) => server.installer)]) {
    const refs = [...read(doc).matchAll(/raw\.githubusercontent\.com\/johnnyjack123\/mycel\/([^/\s]+)\/install\//g)]
    for (const [, ref] of refs) if (ref !== release) problems.push(`${doc} gives an installer's address at ${ref}, not ${release}`)
    if (doc === 'README.md' && refs.length === 0) problems.push('README.md gives no installer address')
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem)
    process.exit(1)
  }
  console.log(`Every setting is named in its installer, compose file and sample; the installers are ${release}'s.`)
}

const RELEASE = /^(\d+)\.(\d+)\.(\d+)$/

function laterThan(a, b) {
  const x = RELEASE.exec(a).slice(1).map(Number)
  const y = RELEASE.exec(b).slice(1).map(Number)
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })

function notes(tag) {
  if (!tag || !RELEASE.test(tag)) throw new Error('notes needs the release being made, such as 1.1.0')
  const before = git('tag', '--list')
    .split('\n')
    .filter((t) => RELEASE.test(t) && laterThan(tag, t))
    .reduce((best, t) => (best === '' || laterThan(t, best) ? t : best), '')
  if (before === '') return ''
  const parts = []
  for (const server of SERVERS) {
    let then = new Map()
    try {
      then = sampleKeys(git('show', `${before}:${server.sample}`).replace(/\r\n/g, '\n'))
    } catch {
      // No sample then: every key is new.
    }
    const added = [...sampleKeys(read(server.sample))].filter(([key]) => !then.has(key))
    if (added.length === 0) continue
    const required = requiredKeys(read(server.compose))
    parts.push(
      `**${server.name}** (\`${server.sample}\`):`,
      '',
      ...added.map(([key, said]) => `- \`${key}\`${required.has(key) ? ' (required)' : ''}${said ? ` - ${said}` : ''}`),
      '',
      'In its folder:',
      '',
      '```bash',
      ...server.run(tag),
      '```',
      '',
    )
  }
  if (parts.length === 0) return ''
  return [
    '## New server settings',
    '',
    `Since ${before} the servers know settings a \`.env\` made before may lack. Run the installer again in the`,
    "server's folder: it keeps every setting of the `.env` there, asks only about the ones it lacks and which version",
    'to run, and restarts the server if you like. Left out, a setting takes its default - one marked required cannot be.',
    '',
    ...parts,
  ].join('\n')
}

const [command, arg] = process.argv.slice(2)
if (command === 'check') check()
else if (command === 'notes') process.stdout.write(notes(arg))
else {
  console.error('usage: node scripts/settings.mjs check | notes <tag>')
  process.exit(2)
}
