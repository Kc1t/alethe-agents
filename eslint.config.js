import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import simpleImportSort from 'eslint-plugin-simple-import-sort'
import globals from 'globals'
import tseslint from 'typescript-eslint'

// Files that still import another folder's stylesheet (see docs/rules/structure.md §4). This list
// only shrinks: move the shared look into a ui/ component instead of adding a file here.
const LEGACY_CROSS_FOLDER_CSS = [
  'src/components/AgentInstall/AgentInstallModal.tsx',
  'src/components/AgentInstall/AgentUninstallButton.tsx',
  'src/components/McpPanel/index.tsx',
  'src/components/OfficialSkills/index.tsx',
  'src/components/OrchestratorPane/index.tsx',
  'src/components/RightSidebar/AgentsSettingsModal.tsx',
  'src/components/Router9/Router9InstallModal.tsx',
  'src/components/Router9/Router9RemoteFields.tsx',
  'src/components/Router9/Router9Settings.tsx',
  'src/components/ToolingManifestPanel/index.tsx',
  'src/components/modals/MergeCenterModal.tsx',
  'src/components/modals/mcp/AddServerFlow.tsx',
  'src/components/modals/mcp/SkillsBrowser.tsx',
  'src/components/modals/onboarding/McpStep.tsx',
  'src/components/modals/preferences/AboutPage.tsx',
  'src/components/modals/preferences/AccountPage.tsx',
  'src/components/modals/preferences/AiMemoryPage.tsx',
  'src/components/modals/preferences/AiMemoryPanel.tsx',
  'src/components/modals/preferences/AppearancePage.tsx',
  'src/components/modals/preferences/CustomAgentsSection.tsx',
  'src/components/modals/preferences/FeaturesPage.tsx',
  'src/components/modals/preferences/IntegrationsPage.tsx',
  'src/components/modals/preferences/MultiagentPage.tsx',
  'src/components/modals/preferences/OrganizationPage.tsx',
  'src/components/modals/preferences/PluginCatalog.tsx',
  'src/components/modals/preferences/PluginsPage.tsx',
  'src/components/modals/preferences/RemoteControlPage.tsx',
  'src/components/modals/preferences/RoutingSection.tsx',
  'src/components/modals/preferences/TerminalPage.tsx',
  'src/components/modals/preferences/TutorialsPage.tsx',
  'src/components/modals/preferences/orchestration/RoleCard.tsx',
  'src/components/modals/preferences/orchestration/RolesSettings.tsx',
  'src/components/modals/preferences/orchestration/StrategySettings.tsx',
  'src/components/modals/preferences/orchestration/WorkersSettings.tsx',
  'src/components/modals/preferences/primitives.tsx',
  'src/components/modals/preferences/voice/CloudKeyForm.tsx',
  'src/components/modals/preferences/voice/LocalModelsView.tsx',
  'src/components/modals/preferences/voice/ModelTable.tsx',
  'src/components/modals/preferences/voice/ProviderDetail.tsx',
  'src/components/modals/preferences/voice/ProviderGrid.tsx',
  'src/components/modals/preferences/voice/ServerDetail.tsx',
  'src/components/modals/preferences/voice/ServerGroup.tsx',
  'src/components/modals/sync/CloudCard.tsx',
  'src/components/modals/sync/FileCard.tsx',
  'src/components/modals/sync/LegacyGistCard.tsx',
  'src/components/modals/sync/MachinesSection.tsx',
  'src/plugins/todos/TodoSettingsModal.tsx',
]

const INVOKE_RESTRICTION = {
  name: '@tauri-apps/api/core',
  importNames: ['invoke'],
  message: 'Use the functions in lib/tauri.ts instead of a raw invoke().',
}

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
    files: LEGACY_CROSS_FOLDER_CSS,
    rules: { 'no-restricted-imports': ['error', { paths: [INVOKE_RESTRICTION] }] },
  },
  {
    // IPC wrappers: the only files allowed to call invoke() directly.
    files: ['src/lib/tauri/**', 'src/lib/spotify.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    // Tests: relax rules that get in the way of setup and mocks.
    files: ['**/*.test.{ts,tsx}'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  prettier,
)
