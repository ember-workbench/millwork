import js from '@eslint/js'
import emberTemplates from 'eslint-plugin-ember/configs/template-lint-migration'
import ember from 'eslint-plugin-ember/recommended'
import globals from 'globals'
import tseslint from 'typescript-eslint'

// The example app. It has its own project (ember-tsc).
const emberFiles = ['examples/ember-app/{app,tests}/**/*.{ts,gts}']

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/*.d.ts',
      '.claude/**',
      // The build tooling of the example app, kept as ember-cli generates it.
      'examples/*/config/**',
      'examples/*/*.{mjs,cjs}',
      'docs/**',
      // The site assembled for a local preview (CONTRIBUTING.md, The website).
      '_site/**',
      // The Workbench footer kit, a copy from joegaudet.github.io (workbench-footer.json).
      'scripts/workbench-footer/**',
      'scripts/release-kit/**',
      // The copy of buildIndex from the Scribe bundle (scripts/scribe-palette/sync.mjs).
      'scripts/scribe-palette/build-index.mjs',
      // The copies that the CLI gives, built from packages/*/src (packages/cli/lib/build-registry.mjs).
      'packages/cli/registry/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['packages/*/src/**/*.{ts,gts}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "BinaryExpression > UnaryExpression[operator='typeof']",
          message: 'Check types with @sindresorhus/is (isString, isFunction, …), not typeof.',
        },
      ],
    },
  },
  {
    // Tests and build tooling are outside the publishable projects on purpose, so type-aware
    // linting is pointed at a project that includes them.
    files: [
      '*.config.ts',
      'eslint.config.js',
      'packages/*/tsup.config.ts',
      'packages/*/vitest.config.ts',
      'packages/*/tests/**/*.ts',
      'packages/*/tests/**/*.tsx',
      'scripts/*.mjs',
      'scripts/scribe-palette/*.mjs',
      // The copy CLI: plain Node ES modules, with no build step.
      'packages/cli/**/*.mjs',
      // A command stub outside dist.
      'packages/*/bin/*.js',
      // The Ember addon's entry points: plain JS that Ember's build loads.
      'packages/*/addon-main.cjs',
      'packages/*/app/**/*.js',
    ],
    languageOptions: {
      parserOptions: {
        projectService: false,
        project: './tsconfig.tools.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // ember-cli loads addon-main.cjs with require(), so it is CommonJS.
    files: ['packages/*/addon-main.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: { require: 'readonly', module: 'writable', __dirname: 'readonly' },
    },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    files: ['scripts/*.mjs', 'scripts/scribe-palette/*.mjs'],
    languageOptions: {
      globals: { console: 'readonly', fetch: 'readonly', process: 'readonly' },
    },
  },
  {
    // The copy engine (packages/cli/lib) is the same file in each Workbench library: give it
    // the Node globals, do not change it.
    files: ['packages/cli/**/*.mjs'],
    languageOptions: {
      globals: { console: 'readonly', process: 'readonly' },
    },
  },
  // The example app: `.gts` needs the Ember parser. These rules do not use type information.
  ...[ember.configs.base, ember.configs.gts].map(config => ({ ...config, files: emberFiles })),
  // The rules of ember-template-lint, as rules of eslint-plugin-ember.
  ...emberTemplates.map(config => ({ ...config, files: emberFiles })),
  {
    files: emberFiles,
    languageOptions: {
      parser: ember.parser,
      parserOptions: { projectService: false, project: null },
      globals: globals.browser,
    },
  },
)
