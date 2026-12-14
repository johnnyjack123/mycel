// What Obsidian's community directory scanner leaves out and how it checks stylesheets, as obsidianmd/obsidian-workflows
// runs it (src/lint.ts, commit b73148d). Copied unchanged: the point is to see here what the directory will see.

export const IGNORES = [
  'node_modules',
  'dist',
  'build',
  'pkg',
  'test-vault',
  '.obsidian',
  '**/.obsidian/**',
  'esbuild.config.mjs',
  'version-bump.mjs',
  '**/*.test.*',
  '**/*.tests.*',
  '**/*.spec.*',
  '**/*.specs.*',
  '**/test/**',
  '**/tests/**',
  '**/__tests__/**',
  '**/mocks/**',
  '**/__mocks__/**',
  '**/*.cjs',
  '**/*.mjs',
  '**/*.cts',
  '**/*.mts',
  '**/vite*',
  '**/scripts/**',
  '**/docs/**',
  '**/i18n/**',
  '**/i18next/**',
  '**/locale/**',
  '**/locales/**',
  '**/translations/**',
  '**/l10n/**',
  '.pnpm-store',
  '**/*.spec.ts',
  '**/testUtils**',
  'automation/**',
  'e2e-tests/**'
]

// Source: community-workers/src/worker/electronVersions.json
const ELECTRON_VERSIONS = {
  25: '1.4.5',
  28: '1.5.8',
  30: '1.6.5',
  31: '1.7.4',
  37: '1.9.12',
  39: '1.11.4'
}

function semverToNum(v) {
  const [major = 0, minor = 0, patch = 0] = v.split('.').map(Number)
  return major * 100_000 + minor * 1_000 + patch
}

function minElectronVersion(minAppVersion) {
  if (!minAppVersion) return 39
  const target = semverToNum(minAppVersion)
  let result = Math.min(...Object.keys(ELECTRON_VERSIONS).map(Number))
  for (const [electron, obsidian] of Object.entries(ELECTRON_VERSIONS)) {
    if (semverToNum(obsidian) <= target) result = Math.max(result, Number(electron))
  }
  return result
}

export function stylelintConfig(minAppVersion) {
  return {
    plugins: ['stylelint-no-unsupported-browser-features'],
    ignoreDisables: true,
    ignoreFiles: IGNORES,
    rules: {
      'function-url-scheme-disallowed-list': [
        ['http', 'https', 'file'],
        {
          severity: 'error',
          message:
            'External URLs are not allowed in themes. To embed images & fonts encode them as base64 <https://docs.obsidian.md/Themes/App+themes/Embed+fonts+and+images+in+your+theme>'
        }
      ],
      'function-url-scheme-allowed-list': ['data'],
      'declaration-no-important': [
        true,
        {
          severity: 'warning',
          message: 'Avoid !important — override styles by increasing selector specificity or using CSS variables instead.'
        }
      ],
      'color-named': [
        'never',
        {
          severity: 'warning',
          message:
            'Use hex colors or Obsidian CSS variables instead of named colors to ensure proper light/dark theme support. <https://docs.obsidian.md/Reference/CSS+variables/CSS+variables>'
        }
      ],
      'custom-property-no-missing-var-function': null,
      'no-duplicate-selectors': null,
      'no-duplicate-at-import-rules': null,
      'declaration-block-no-duplicate-properties': [true, { severity: 'warning' }],
      'shorthand-property-no-redundant-values': null,
      'plugin/no-unsupported-browser-features': [
        true,
        {
          severity: 'warning',
          browsers: [`electron >= ${minElectronVersion(minAppVersion)}`],
          ignore: ['css-nesting', 'css-cascade-layers']
        }
      ],
      'selector-pseudo-class-disallowed-list': [
        ['has'],
        {
          severity: 'warning',
          message: 'Avoid :has() — it can cause significant performance issues due to broad selector invalidation.'
        }
      ],
      'selector-pseudo-class-no-unknown': [true, { ignorePseudoClasses: ['global', 'local'], severity: 'warning' }],
      'selector-pseudo-element-no-unknown': [true, { severity: 'warning' }],
      'selector-type-no-unknown': [true, { ignoreTypes: [], severity: 'warning' }],
      'at-rule-no-unknown': [true, { ignoreAtRules: ['layer', 'property', 'container'], severity: 'warning' }],
      'unit-no-unknown': [true, { severity: 'warning' }],
      'property-disallowed-list': [['all'], { severity: 'warning' }]
    }
  }
}
