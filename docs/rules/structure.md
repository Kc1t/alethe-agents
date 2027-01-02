# Project structure — where code goes

Read this before you add a file, a folder, a stylesheet, or a reusable component. The short form
lives in [`CLAUDE.md`](../../CLAUDE.md) §4; size, typing, hook, and store rules are in
[`code-standards.md`](code-standards.md).

The goal: anyone can guess where a piece of code lives from what it does, and nothing visual is
written twice.

## 1. Frontend map (`src/`)

```
src/
  main.tsx, App.tsx, windowRoots.tsx, bootstrap.ts   app entry points only
  styles/                 global CSS: the only place with unscoped selectors
    theme.css             entry; @imports the files below, in cascade order
    fonts.css             embedded @font-face faces
    motion.css            theme-switch transitions
    themes/<id>.css       one [data-theme='<id>'] block per built-in theme
    effects/<name>.css    global effects (rainbow project theme)
    tokens.css            tokens derived from every theme (loaded last)
    reset.css, accessibility.css, visual-clean.css
  components/
    ui/<Component>/       the design system kit (see §3)
    <Feature>/            one folder per feature (see §2)
    modals/               AppModals, ModalSlot and lazyModals (the modal host) at the root
    modals/<area>/        modals grouped by area (see §2.1)
  hooks/                  hooks used by more than one feature
  lib/<domain>/           pure logic, no React; IPC wrappers in lib/tauri/
  stores/                 Zustand stores; split files share the store name as a prefix
  plugins/<plugin>/       bundled first-party plugins
```

### 1.1 `lib/` map

Pure logic lives in a domain folder under `src/lib/`; a test sits next to its module. Put new code
in the folder whose domain it serves, and start a new folder only once a domain has more than one
module.

| Folder | What goes there |
| --- | --- |
| `agents/` | agent providers, CLI path and install, versions, canvas, prompt delivery, relaunch, custom agents |
| `chat/` | chat stream, diff, media, orchestration cards |
| `orchestrator/` | orchestrator runs, shells, graph, subagents, worker rules and display, routing presets |
| `usage/` | per-provider usage caches, usage access, cost formatting, limit resets, activity stats |
| `sessions/` | session discovery and polling, launch, resume, per-provider session tracking |
| `terminals/` | terminal factory and lifecycle, spawn and mount queues, terminal usage |
| `pty/` | PTY clocks, launch target, visibility, replay, forgetters |
| `layout/` | grid layout, layout presets, panel persistence, project grids, focus emphasis |
| `workspace/` | pane actions, pane focus, workspace navigation |
| `sidebar/` | sidebar order, drag, panel state, view placement, group move targets |
| `browser/` | browser URLs, resource policy, native surface geometry and overlay presence |
| `appearance/` | built-in themes, theme switch and sync, theme icons, boot appearance |
| `keyboard/` | app shortcuts, focus targets, keybinding suspension |
| `platform/` | OS paths, WSL, dialogs, CLI open, file drag, notifications, window close, updater, releases, changelog |
| `mcp/`, `skills/`, `remote/`, `projects/` | MCP configs; skills and tooling manifest; Remote Control; profiles, backup, project sync |
| `onboarding/` | what the first-launch choices change: goals to delegation settings, tools of each agent |
| `plugins/`, `playbooks/`, `sync/`, `events/`, `startup/`, `i18n/` | their subsystem |
| `tauri/` | the typed IPC wrappers (every `invoke` goes through here) |
| `voice/`, `speech/` | voice plugin glue: engine install watcher, error keys, model download stats |

The `lib/` root keeps shared types (`types.ts` and its `<domain>.types.ts` siblings), small generic
helpers (`errors.ts`, `ttlCache.ts`, `storageNamespace.ts`, `featureFlags.ts`, `auditLogger.ts`),
and single-module features that have no domain folder yet.

## 2. A feature folder

```
components/HomeView/
  index.tsx               the feature's entry component
  HomeView.module.css     styles for index.tsx only
  UsageStrip.tsx          a subcomponent…
  UsageStrip.module.css   …with its own stylesheet
  useUsageCards.ts        a hook only this feature uses
  homeView.constants.ts   constants shared inside the feature
  homeView.types.ts       types shared inside the feature
  usage/                  a sub-area once the folder passes ~12 files
```

- Entry file is `index.tsx`; component files are PascalCase; hooks are `useSomething.ts`.
- Tests sit next to the file they cover (`UsageStrip.test.tsx`).
- A subcomponent used by two features moves to `components/ui/` if it is generic, or to the
  feature that owns the concept, exported from that feature's `index.tsx`.

## 2.1 Modals

A modal is a feature that lives in `components/modals/<area>/`, next to the modals of the same area.
The shell (`Modal`) is in `components/ui/Modal`. Only the modal host (`AppModals.tsx`,
`ModalSlot.tsx`, `lazyModals.ts`) sits at the root of `modals/`.

| Area | What goes there |
| --- | --- |
| `project/` | create, edit and lay out projects |
| `group/` | project groups |
| `panes/` | new terminals, sub-tabs, browser panes, the layout designer |
| `git/` | branch testing, worktree commit, merge center |
| `sessions/` | chat history, recent chats, handoff |
| `preferences/` | Settings and its pages, theme picker, top bar settings, profiles |
| `remote/` | remote control and pairing |
| `sync/`, `mcp/`, `onboarding/`, `plugins/` | their feature's modals and parts |
| `usage/`, `diagnostics/` | AI usage and credits; audit log and memory analytics |
| `find/` | the find-and-jump palette |
| `shared/` | pieces two areas use: image input, WSL path picker and hint, file browser |

A modal used by one area stays in that area; it moves to `shared/` only when a second area needs it.

## 3. The `ui/` kit

`src/components/ui/` holds the generic building blocks: Button, IconButton, form controls, Toggle,
Tabs, Badge, Spinner, EmptyPreview (the one empty-state pattern: a faded preview, a title, one sentence and the next step), Modal, Dropdown, Collapse, Avatar, and the like.

- One folder per component: `ui/Button/index.tsx`, `ui/Button/Button.module.css`,
  `ui/Button/Button.test.tsx`. Import from the folder (`components/ui/Button`).
- Props are typed; variants and sizes are literal unions (`variant: 'secondary' | 'primary' | 'danger'`). Native
  props are forwarded (`...rest`), so a `Button` takes everything a `<button>` takes.
- No store access, no IPC, no feature logic. Visible text arrives through props (already passed
  through `t()` by the caller).
- Styles use tokens from `styles/` only; no hardcoded colors.

What the kit has today:

| Need | Use |
| --- | --- |
| Text button | `Button` with `variant` `secondary` (default), `primary`, `danger`, `danger-quiet` or `link`, and `size` `md` or `sm` |
| Icon-only button | `IconButton` with `size` `md` (bordered, 36px) or `sm` (quiet, 26px), plus an `aria-label` |
| Form row | `Field` (or `Field as="label"`), `FieldLabel`, `FieldHint` |
| Text input | `Input`, `Textarea`; `inputClassName` for a control that renders its own element, such as `Dropdown` |
| Menu select | `Dropdown` |
| Control plus its buttons in one row | `FieldRow` |
| Tab strip | `TabList` and `Tab` (sets the tab roles and `aria-selected`) |
| Pick one of a few short values | `PillGroup` and `Pill` |
| Pick one of a few described options | `OptionCard`, `OptionCardText`, `OptionCardIndicator` |
| Warning strip that offers a fix | `Banner` and `BannerButton` |
| Icon and text on one line | `IconLabel` |

To tweak one use, pass `className`; the kit's stylesheet loads first, so a class of the same
weight in the feature's own stylesheet wins.

**Reuse first.** Before writing a button, input, select, toggle, tab strip, badge, spinner, empty
state, or modal shell, use the `ui/` component. When the kit lacks a variant, add the variant to
the kit instead of styling a one-off copy. When the same visual pattern appears a third time,
turn it into a `ui/` component (or a shared component inside its feature) and point all three
places at it.

## 4. CSS rules

- **A component imports only its own stylesheet** (`./<Component>.module.css`). Importing another
  folder's `.module.css` is a lint error. Shared looks come from a `ui/` component or from a
  shared component inside the feature, never from borrowing another file's classes.
- **One `.module.css` per component**, named after it. A stylesheet that serves several
  components is split so each component owns its rules. Selectors that tie two components
  together (`.card .title` across files) belong to the parent that renders both.
- **Unscoped selectors live only in `styles/`.** Inside a module, use `:global(...)` only to read
  an attribute set outside the component (`[data-visual-style='clean']`, `[data-panel]`).
- **Animations:** a module may define its own `@keyframes`, but a loop used in several places (a
  spinner, a pulse) is a `ui/` component, not a copied keyframe.
- **New built-in theme:** add `styles/themes/<id>.css` and import it from `styles/theme.css`.
- **600 lines at most** per `.module.css` (same rule as code).

The lint has no exceptions to this rule: every component imports only its own stylesheet.

## 5. Backend map (`src-tauri/src/`)

Every multi-file concern is a module folder with `mod.rs`; `lib.rs` only declares the domains,
builds the app, and registers commands. A new module goes inside its domain, never loose at the
crate root.

| Folder | Holds |
|---|---|
| `pty/` | PTY sessions: spawn, output decoding, scrollback, visibility gate, wait |
| `orchestrator/` | the orchestrator as the app runs it: setup, shell host, playbooks bundle |
| `orchestrator_core/` | the delegation core shared with the `alethe-orchestrator-mcp` binary and `tests/orchestrator.rs`; it must not use anything else from the crate |
| `chat/` | chat runtime, history, store, lifecycle, cleanup |
| `sessions/` | session discovery per provider (`claude/`, `codex`, `opencode`, `cursor`, `antigravity`) and the watcher |
| `usage/` | provider usage readers, `agent_cost/`, `activity_stats/` |
| `agents/` | agent library, CLI resolve/launch/shim, `events/`, hand-off, custom icons, ai-memory, provider helpers |
| `mcp/` | MCP agents, catalog, store, health, model |
| `git/` | git control, GitHub PRs and sync, worktrees, merge analysis, conflict resolution |
| `process/` | process tree, resources, resource manager, health probe, crash watch, leftovers, child env, supervisor, scheduler |
| `browser/` | browser pane, session, CDP, webview media |
| `plugins/` | plugins, catalog, packages, assets, skills |
| `projects/` | projects, profiles, backup, cloud sync, planning, project detection, graphify, contract check |
| `system/` | paths, logging, diagnostics, windows, release install, secure store, WSL, telemetry, event bus, app exit |
| `integrations/` | Spotify, Discord presence, Router9 |
| `remote/` | remote control server |
| `voice_engine/`, `voice_providers/`, `voice_servers/`, `jev`, `agent_voice`, `voice_hud` | voice: the speech engine is a separate binary (`alethe-voice-engine`) downloaded when a voice plugin needs it; `voice_engine/` installs and talks to it, the rest forward commands or own the HUD. The types it shares with the app live in `src-tauri/crates/alethe-voice-common` until the engine repo is published |

Inside a module folder, `mod.rs` holds the public surface and the commands; each concern gets its
own file (`pty/scrollback.rs`). Child modules are declared `pub(crate) mod x;` and reached as
`crate::<domain>::x`; never use `#[path]` to pull a sibling file in. Keep items `pub(crate)`
unless another crate needs them.

## 6. Moving code

Structure refactors ship as their own commits (`refactor(<area>): …`, `Mac-Port: n/a`), never
mixed with a behavior change. Move files with `git mv` so history follows them, update every
import in the same commit, and keep `npm test`, `npm run build`, `npm run lint`, and
`npm run test:rust` green after each step.
