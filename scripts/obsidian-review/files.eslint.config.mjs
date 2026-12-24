// npm run lint:files: every file the two servers touch goes through `shared/node/files.ts`, and that through fsguard.
// The rules are fsguard's own, copied as they are (`fsguard.eslint.config.mjs`); the tools are the review's.
import tseslint from 'typescript-eslint'
import fsguard from './fsguard.eslint.config.mjs'

export default [
  ...fsguard,
  { files: ['**/*.{ts,mts,cts,tsx}'], languageOptions: { parser: tseslint.parser } },
  // The one file that may: four calls the guard has no operation for, each checked by it first. Obsidian's review
  // refuses comments that turn a rule off, so it is named here; fsguard's scan (CI) reads it line by line.
  { files: ['packages/shared/node/files.ts'], rules: { 'no-restricted-imports': 'off' } }
]
