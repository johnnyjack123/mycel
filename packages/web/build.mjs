import { copyFile, mkdir } from 'node:fs/promises'
import esbuild from 'esbuild'

// The page a link opens (1.1, docs/PHASE9.md): one script, one stylesheet, its icon and the page, which the sync server serves
// from a fixed list (`server/src/webapp.ts`) - nothing else is ever loaded, and the policy it serves them under
// forbids it.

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
