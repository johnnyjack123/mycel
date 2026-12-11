import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import esbuild from 'esbuild'

// The page a link opens (1.1, docs/PHASE9.md): one script, one stylesheet, its icon, the page and its service worker,
// which the sync server serves from a fixed list (`server/src/webapp.ts`) - nothing else is ever loaded, and the
// policy it serves them under forbids it.

/** Where the script names its build until the build is known: the build is named from the files, the script among them. */
const STAND_IN = '__MYCEL_PAGE_BUILD__'

await mkdir('dist', { recursive: true })
await esbuild.build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  format: 'esm',
  target: 'es2020',
  outfile: 'dist/app.js',
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  define: { PAGE_BUILD: JSON.stringify(STAND_IN) },
  logLevel: 'info'
})
await copyFile('src/index.html', 'dist/index.html')
await copyFile('src/app.css', 'dist/app.css')
await copyFile('src/icon.svg', 'dist/icon.svg')

// The worker names the build its files belong to: another build is another worker, which keeps a set of its own. The
// page names it too, so that a worker taking over tells the guest to reload only when it brings another build than the
// page runs - online the page always comes from the network, so a worker new since the last visit brings the same
// one (1.0.16).
const digest = createHash('sha256')
for (const name of ['index.html', 'app.js', 'app.css', 'icon.svg']) digest.update(await readFile(`dist/${name}`))
const build = digest.digest('hex').slice(0, 16)
const app = await readFile('dist/app.js', 'utf8')
if (!app.includes(STAND_IN)) throw new Error('the page does not name its build')
await writeFile('dist/app.js', app.split(STAND_IN).join(build))
await esbuild.build({
  entryPoints: ['src/sw.ts'],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  outfile: 'dist/sw.js',
  minify: true,
  legalComments: 'none',
  define: { BUILD: JSON.stringify(build) },
  logLevel: 'info'
})
