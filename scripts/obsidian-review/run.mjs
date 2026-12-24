// The checks Obsidian's community directory runs on every release, run here first: its ESLint and Stylelint rulesets
// (`eslint.config.mjs`, `scanner.mjs`) over every file git tracks, which is what the scanner sees of a release. ESLint
// runs twice, with the newest rules and with the stricter ones of 0.5.0 the directory still applies
// (`eslint.strict.config.mjs`); what both find counts once.
// An error keeps the plugin from being installed (1.0.1); a warning shows on its page. CI fails on both, except the
// warnings listed in ACCEPTED, each with the reason it stays - they are counted on every run.
//
//   npm ci --prefix scripts/obsidian-review   (once)
//   npm run lint:obsidian
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')

/**
 * Warnings that stay, by rule, file and message, and why: the scanner reads the whole repository, and its rules about
 * code that runs in Obsidian do not fit code that never does. Everything else fails the check.
 */
const ACCEPTED = [
  {
    rule: 'obsidianmd/no-nodejs-modules',
    files: /^packages\/((server|backup)\/src|shared\/node)\//,
    reason: 'the sync and backup servers run in Node, never in Obsidian, and cannot do without its modules'
  },
  {
    rule: 'no-restricted-globals',
    files: /^packages\/backup\/src\//,
    message: /'fetch'/,
    reason: "the backup server asks the sync server with Node's fetch; requestUrl is Obsidian's"
  },
  {
    rule: /^(no-restricted-globals|obsidianmd\/(prefer-active-doc|prefer-create-el|prefer-instanceof))$/,
    files: /^packages\/web\/src\//,
    reason:
      "the link's page runs in a browser, where Obsidian's activeDocument, createEl, instanceOf, requestUrl and its local storage do not exist"
  },
  {
    rule: 'declaration-no-important',
    files: /^packages\/web\/src\/app\.css$/,
    reason: "the link page's print stylesheet hides what is drawn with inline styles - carets, selections - which only !important outweighs"
  },
  {
    rule: 'plugin/no-unsupported-browser-features',
    files: /\.css$/,
    message: /"text-decoration"/,
    reason:
      'caniuse counts text-decoration as partly supported in Chromium for parts of it not used here; a dashed or dotted underline shows in every Obsidian'
  }
]

if (!fs.existsSync(path.join(here, 'node_modules'))) {
  console.error('The review\'s tools are not installed: npm ci --prefix scripts/obsidian-review')
  process.exit(2)
}

// The next release is reviewed with the plugin's manifest, which the root's becomes for it; until then the root's names
// the version released last, and the oldest Obsidian that one ran on. The rules read `manifest.json` where they run,
// once, and keep it.
const pluginFolder = path.join(root, 'packages/plugin')
const manifest = JSON.parse(fs.readFileSync(path.join(pluginFolder, 'manifest.json'), 'utf8'))
process.chdir(pluginFolder)
for (const rules of ['eslint-plugin-obsidianmd', 'eslint-plugin-obsidianmd-strict']) {
  const { getManifest } = await import(pathToFileURL(path.join(here, 'node_modules', rules, 'dist/lib/manifest.js')).href)
  if (getManifest()?.minAppVersion !== manifest.minAppVersion) throw new Error(`${rules} did not read the plugin's manifest`)
}
process.chdir(root)

const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
const code = tracked.filter((file) => /\.(ts|cts|mts|tsx|js|cjs|mjs|jsx)$/.test(file) || file === 'package.json')
const styles = tracked.filter((file) => file.endsWith('.css'))

/** @type {{ file: string, line: number, rule: string, error: boolean, message: string }[]} */
const findings = []
const relative = (file) => path.relative(root, file).replaceAll('\\', '/')

const { ESLint } = await import('eslint')
const seen = new Set()
for (const config of ['eslint.config.mjs', 'eslint.strict.config.mjs']) {
  const eslint = new ESLint({
    cwd: root,
    overrideConfigFile: path.join(here, config),
    warnIgnored: false,
    errorOnUnmatchedPattern: false
  })
  for (const result of await eslint.lintFiles(code)) {
    for (const message of result.messages) {
      const key = [result.filePath, message.line, message.column, message.ruleId, message.message].join('\0')
      if (seen.has(key)) continue
      seen.add(key)
      findings.push({
        file: relative(result.filePath),
        line: message.line ?? 0,
        // The scanner reports a file it could not read as unchecked; here that is an error, to be seen.
        rule: message.ruleId ?? 'eslint-could-not-check',
        error: message.severity === 2 || message.ruleId === null,
        message: message.message
      })
    }
  }
}

const stylelint = (await import('stylelint')).default
const { stylelintConfig } = await import('./scanner.mjs')
const css = await stylelint.lint({
  files: styles,
  cwd: root,
  config: stylelintConfig(manifest.minAppVersion),
  configBasedir: path.join(here, 'node_modules')
})
for (const result of css.results) {
  for (const warning of result.warnings) {
    findings.push({
      file: relative(result.source),
      line: warning.line ?? 0,
      rule: warning.rule,
      error: warning.severity === 'error',
      message: warning.text
    })
  }
  for (const problem of result.parseErrors ?? []) {
    findings.push({ file: relative(result.source), line: problem.line ?? 0, rule: 'css-parse-error', error: true, message: problem.text })
  }
}

const matches = (pattern, text) => (typeof pattern === 'string' ? pattern === text : pattern.test(text))
const acceptedBy = (finding) =>
  finding.error
    ? undefined
    : ACCEPTED.find(
        (entry) =>
          matches(entry.rule, finding.rule) && entry.files.test(finding.file) && (!entry.message || entry.message.test(finding.message))
      )
const failing = findings.filter((finding) => !acceptedBy(finding))
const byRule = new Map()
for (const finding of failing) byRule.set(finding.rule, [...(byRule.get(finding.rule) ?? []), finding])

for (const [rule, list] of [...byRule].sort(([a], [b]) => a.localeCompare(b))) {
  console.log(`\n${list.some((finding) => finding.error) ? 'ERROR' : 'warning'}  ${rule} (${list.length})`)
  console.log(`  ${list[0].message.split('\n')[0]}`)
  for (const finding of list) console.log(`  ${finding.file}:${finding.line}`)
}
for (const entry of ACCEPTED) {
  const count = findings.filter((finding) => acceptedBy(finding) === entry).length
  if (count > 0) console.log(`\naccepted  ${entry.rule} in ${entry.files} (${count}): ${entry.reason}`)
}

const errors = failing.filter((finding) => finding.error).length
console.log(
  `\n${code.length + styles.length} files as the directory's scanner reads them: ` +
    `${errors} error(s), ${failing.length - errors} warning(s), ${findings.length - failing.length} accepted.`
)
process.exit(failing.length > 0 ? 1 : 0)
