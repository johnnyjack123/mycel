import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import esbuild from 'esbuild'

// The page a link opens (1.1, docs/PHASE9.md): one script, one stylesheet, its icon, the page and its service worker,
// which the sync server serves from a fixed list (`server/src/webapp.ts`) - nothing else is ever loaded, and the
// policy it serves them under forbids it.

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
  logLevel: 'info'
})
await copyFile('src/index.html', 'dist/index.html')
await copyFile('src/app.css', 'dist/app.css')
await copyFile('src/icon.svg', 'dist/icon.svg')

// The worker names the build its files belong to: another build is another worker, which keeps a set of its own.
const build = createHash('sha256')
for (const name of ['index.html', 'app.js', 'app.css', 'icon.svg']) build.update(await readFile(`dist/${name}`))
await esbuild.build({
  entryPoints: ['src/sw.ts'],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  outfile: 'dist/sw.js',
  minify: true,
  legalComments: 'none',
  define: { BUILD: JSON.stringify(build.digest('hex').slice(0, 16)) },
  logLevel: 'info'
})
