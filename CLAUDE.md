# Alethe — working guide (AI)

> Identical in content to [`AGENTS.md`](AGENTS.md) in this directory. Keep both in sync, and keep
> each at **200 lines or fewer**: only rules that apply to every task belong here. Rules needed only
> for some tasks go in [`docs/rules/`](docs/rules/) and get a line in the routing table (§7).
> Contributing from outside? Start with [`CONTRIBUTING.md`](CONTRIBUTING.md).

## 1. What it is

**Alethe** is a **Windows-first** desktop app (Windows + Linux) that organizes, operates, and
resumes multiple coding agents (Claude Code, Codex, Copilot CLI, Cursor, OpenCode, and more — full
list in [`README.md`](README.md)) and shells in parallel, inside a persistent workspace with real
terminals (PTYs), layouts, themes, history, and RAM control. macOS lives in a separate native
SwiftUI app: [`Kc1t/alethe-agents-mac`](https://github.com/Kc1t/alethe-agents-mac).

> Tagline: **Reveal the state of every agent, shell, and project.**
> Status: functional MVP in polish. Identifier: `com.kc1t.alethe`.

## 2. Commands (from `package.json`)

```powershell
npm install
npm run app      # = tauri dev — runs the full app with hot reload (RECOMMENDED WAY)
npm run dev      # Vite frontend only, at http://localhost:1422 (strictPort)
npm run build    # tsc + vite build — tsc typechecks and VALIDATES i18n (see §3)
npm test         # vitest run over src/**/*.test.{ts,tsx}
npm run test:rust # cargo test --lib in src-tauri/
npm run lint     # eslint
```

Building the Windows installer: see [`docs/rules/windows-build.md`](docs/rules/windows-build.md).

## 3. Non-negotiable rules

1. **DO NOT stop or restart the app or the dev server** (`tauri dev` / Vite). Do not kill the
   process, do not run `npm run app` "just to test" if it is already running. Apply changes through
   **HMR** and trust the reload.
2. **DO NOT commit / push / tag / release without explicit permission from the owner at that
   moment.** Make changes **in the working tree only** and stop — committing is his call. When he
   authorizes a commit, **DO NOT add a co-author** (`Co-Authored-By: Claude …`) or any tool
   signature to the message — he is the only author.
3. **Strict design system — no gradients, nothing "vibecoded".** No generic template UI. Dashboards
   and widgets show **real data**, never placeholder/mock. Style through CSS Modules + tokens from
   `src/styles/` (`theme.css` and `themes/`); **never** hardcode a color — use the variables (`--bg`, `--fg`,
   `--accent`, `--agent-*`, `--status-*`, etc.).
4. **i18n is mandatory.** Every visible string goes through `t()`. When adding text, register the key
   in `src/lib/i18n/messages/en.ts` (**source of truth**, default EN) **and** in every other
   locale: `src/lib/i18n/messages/pt-BR.ts` and `src/lib/i18n/messages/zh-CN.ts`. Each is typed
   against the keys of `en.ts`, so `npm run build` **fails** if a translation is missing.
5. **Changelog is mandatory for features.** Every feature addition, change, or removal must update
   [`docs/CHANGELOG.md`](docs/CHANGELOG.md) in the same task, under the **`[Unreleased]`** section
   (top of the file), with a short, objective, user-facing description. Never skip this step — the
   changelog is the source for release notes.
6. **Track the macOS port.** The Mac app is a separate Swift codebase. Every `feat`/`fix` that
   changes behavior gets an entry in [`docs/MAC_PORT.md`](docs/MAC_PORT.md) under **Unreleased**,
   in the same task, and its commit carries a `Mac-Port: required | skip (<reason>) | n/a` trailer.
   Changes to synced or persisted data are kind `contract`. `npm run mac-port -- --check` must pass.

## 4. Code standards

These apply to every new or changed line. Existing code that breaks them is fixed in dedicated
refactor PRs, never as a drive-by. Patterns, examples, and exceptions:
[`docs/rules/code-standards.md`](docs/rules/code-standards.md).

1. **600 lines per file, at most.** Applies to `.ts`, `.tsx`, `.rs`, and `.module.css`, tests
   included (locale catalogues, vendored, and generated files are exempt). A file already over the
   limit must not grow: put new code in a new sibling module. Split by responsibility.
2. **Type everything you can.** No `any` (use `unknown` and narrow). Exported functions declare
   their return type; props have a named type; known value sets are literal unions or `as const`.
   Every `invoke(...)` goes through a typed wrapper in `src/lib/tauri/`. No `!` or `as` just to
   silence the checker. In Rust, prefer typed serde structs over `serde_json::Value`.
3. **Break code into subfolders with consistent patterns.** Components: `components/<Feature>/`
   with `index.tsx`, one `.module.css` per component, local hooks, and
   `<feature>.constants.ts` / `<feature>.types.ts`. New `lib/` code goes in a domain subfolder
   (`lib/<domain>/`), not the flat root. Big stores split into `<store>.slices.ts`. A multi-file
   Rust module becomes a folder with `mod.rs`.
   Reusable UI (buttons, inputs, tabs, badges, spinners, modals) comes from `components/ui/`, and a
   component imports only its own `.module.css`. Folder map: [`docs/rules/structure.md`](docs/rules/structure.md).
4. **Constants instead of loose values.** Timeouts, intervals, limits, sizes, storage keys, event
   names, and URLs are named `UPPER_SNAKE_CASE` constants (`as const` for groups), at the top of the
   file or in a sibling `<name>.constants.ts` when shared. Colors come from tokens; text from `t()`.
5. **Use hooks deliberately; avoid `useEffect`.** Derive values during render (`useMemo` if
   costly), do work in event handlers, reset with `key`, react to stores with selectors or
   `subscribe`, and read current store values with `getState()`. Use an effect only to sync with
   something outside React, wrapped in a named custom hook (`usePolling`, `useOnEscape`) with
   cleanup. Never chain effects or silence `exhaustive-deps`.
6. **Zustand for shared state.** Any state shared between components or that outlives one lives in
   a Zustand store; `useState` only for truly local UI state; no new React Context for app state.
   Select one field per selector or use `useShallow` — never a whole slice, and no `.find()` inside
   a selector. Actions live in the store.

## 5. Conventions

- **Frontend ↔ backend:** the frontend calls `invoke(...)` through `src/lib/tauri/`; the terminal
  streams through the Tauri events `pty://data/{id}`, `pty://activity/{id}`, and `pty://exit/{id}`.
- **Domain types:** shared ones in `src/lib/types.ts` (new groups in a sibling
  `src/lib/<domain>.types.ts`, re-exported from it); reuse before defining a near-duplicate.
- **Tests** are colocated (`foo.ts` → `foo.test.ts`) and run with Vitest only.
- **Persisted data** (`projects.json`, profiles, backups, sync) has its own rules: read
  [`docs/rules/persistence.md`](docs/rules/persistence.md) before touching it.

## 6. Language and comments

- English is the default language for all versioned repository content, including source comments,
  JSDoc, documentation, changelog entries, user-facing strings, commit messages, and pull requests.
- Never add Portuguese prose to source comments, JSDoc, internal logs, or documentation. Translate
  any non-English comment encountered in a file being changed.
- Use another language only when the target file explicitly requires it. Locale files are the
  standard exception: translated UI text belongs in the matching locale file.
- When editing existing mixed-language content, translate the touched content to English when
  practical instead of extending the language inconsistency.
- Keep comments concise. Add them only when they explain non-obvious behavior, constraints, or
  decisions.

## 7. Routing — read these only when the task needs them

| When you are… | Read |
|---|---|
| Splitting a file, adding a store or hook, unsure where code goes | [`docs/rules/code-standards.md`](docs/rules/code-standards.md) |
| Adding a file, folder, stylesheet, or reusable UI component | [`docs/rules/structure.md`](docs/rules/structure.md) |
| Changing `projects.json`, persisted stores, profiles, backups, or sync | [`docs/rules/persistence.md`](docs/rules/persistence.md) |
| Touching CSP, `spawn_pty`, rendered external input, or tokens | [`docs/rules/security.md`](docs/rules/security.md) |
| Building the Windows installer or fixing the Windows toolchain | [`docs/rules/windows-build.md`](docs/rules/windows-build.md) |
| Changing the official `alethe` skill or vendored skills | [`docs/rules/skills.md`](docs/rules/skills.md) |
| Writing a `Mac-Port` entry or trailer | [`docs/MAC_PORT.md`](docs/MAC_PORT.md) |
| Preparing a release | [`docs/RELEASING.md`](docs/RELEASING.md) |
| Working on plugins or themes | [`docs/PLUGINS.md`](docs/PLUGINS.md), [`docs/THEMES.md`](docs/THEMES.md) |
| Needing the domain model (Group, Project, Container, Pane, Sub-tab, PTY) | [`docs/OVERVIEW.md`](docs/OVERVIEW.md) |
| Looking up what a feature does | [`docs/FEATURES.md`](docs/FEATURES.md) |
| Writing UI copy or visuals | [`docs/BRAND.md`](docs/BRAND.md) |
| Planning a refactor | [`docs/DIAGNOSTICO_MATURIDADE_TECNICA.md`](docs/DIAGNOSTICO_MATURIDADE_TECNICA.md) |
| Answering codebase-structure questions and `graphify-out/` exists | the `graphify-query` skill |

`graphify-out/` is a locally generated knowledge graph (gitignored, absent in a fresh clone). When
it exists, prefer the `graphify-query` skill over raw grep for architecture, god nodes, and
cross-file relationships.

When you add a rule that is not needed on every task, put it in `docs/rules/` and add a row above
instead of growing this file.
