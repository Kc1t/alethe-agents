import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import simpleImportSort from 'eslint-plugin-simple-import-sort'
import globals from 'globals'
import tseslint from 'typescript-eslint'

const INVOKE_RESTRICTION = {
  name: '@tauri-apps/api/core',
  importNames: ['invoke'],
  message: 'Use the functions in lib/tauri.ts instead of a raw invoke().',
}

const CONFIRM_MESSAGE =
  'Tauri makes confirm() async and it never asks. Use `await confirmAction()` from lib/platform/dialog.'

export default tseslint.config(
  {
    ignores: [
      'dist',
      'node_modules',
      'src-tauri',
      'src-tauri/target*/**',
      '.alethe/**',
      '.codex-worktrees/**',
      '.cache/**',
      'graphify-out',
      'scripts',
      'tests',
      '*.config.js',
      '*.config.ts',
      'vite.config.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Plugin examples are plain scripts that run in the webview and reach Alethe via window.alethe.
    files: ['docs/examples/**/*.js'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
      'simple-import-sort': simpleImportSort,
    },
    rules: {
      // Terminal app: regexes match ANSI/control sequences (, …) on purpose,
      // so the rule is only a false positive here.
      'no-control-regex': 'off',
      // Hooks: the hard rule stays an error (a real bug), dependencies stay a warning.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      // Deterministic import/export order (autofix).
      'simple-import-sort/imports': 'warn',
      'simple-import-sort/exports': 'warn',
      // Type strictness: warn for now (the `any`s are part of the store migration).
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
      'no-restricted-globals': ['error', { name: 'confirm', message: CONFIRM_MESSAGE }],
      'no-restricted-properties': [
        'error',
        { object: 'window', property: 'confirm', message: CONFIRM_MESSAGE },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector:
            ":matches(UnaryExpression, LogicalExpression, IfStatement, ConditionalExpression, VariableDeclarator) > CallExpression[callee.name='confirmAction']",
          message: 'confirmAction() returns a promise, which is always truthy: await it.',
        },
      ],
      // All backend IPC goes through a lib wrapper (tauri.ts / spotify.ts), never a raw invoke()
      // in a component, store or hook (project convention).
      // A component styles itself with its own ./<Component>.module.css only.
      'no-restricted-imports': [
        'error',
        {
          paths: [INVOKE_RESTRICTION],
          patterns: [
            {
              regex: '^\\.{1,2}/.*/.*\\.module\\.css$|^\\.\\./[^/]*\\.module\\.css$',
              message:
                "Import only this folder's own stylesheet; share a look through a components/ui/ component (docs/rules/structure.md).",
            },
          ],
        },
      ],
    },
  },
  {
    // IPC wrappers: the only files allowed to call invoke() directly.
    files: ['src/lib/tauri/**', 'src/lib/spotify.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    // Tests: relax rules that get in the way of setup and mocks.
    files: ['**/*.test.{ts,tsx}'],
    rules: { '@typescript-eslint/no-explicit-any': 'off', 'no-restricted-syntax': 'off' },
  },
  prettier,
)
