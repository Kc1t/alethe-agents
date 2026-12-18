# Code standards — detail

The short form of these rules is in [`CLAUDE.md`](../../CLAUDE.md) §4 and applies to every change.
This file has the reasoning, the patterns, and the exceptions. Read it when you split a file, add a
store, write a hook, or are unsure where new code belongs.

All rules apply to **new and changed code**. Existing code that breaks them is cleaned up in
dedicated refactor PRs, never as a drive-by inside a feature or fix.

## 1. File size: 600 lines at most

Every hand-written source file (`.ts`, `.tsx`, `.rs`, `.module.css`, tests included) stays at or
under **600 lines**.

- **Exempt:** locale catalogues in `src/lib/i18n/messages/`, vendored folders (for example
  `src-tauri/assets/skills/`), lockfiles, and generated output.
- **Files already over the limit must not grow.** Put new code in a new sibling module and import
  it. Splitting the old file is its own refactor PR.
- **Split by responsibility, not by line count.** A file approaching the limit usually mixes UI,
  backend orchestration, and local domain logic. Pull each reason to change into its own unit:
  a subcomponent, a hook, a pure module in `lib/`, a store slice.

Split patterns already in the codebase:

| What grows | Split into | Example |
|---|---|---|
| A component | `<Feature>/index.tsx` + subcomponents + local hooks | `components/ChatView/` |
| A Zustand store | `<store>.slices.ts`, `<store>.constants.ts`, `<store>.migrations.ts` | `stores/projectsStore.*` |
| A `lib/` area | a domain subfolder | `lib/tauri/`, `lib/playbooks/` |
| A Rust module | a module folder with `mod.rs` and one file per concern | `src-tauri/src/remote/` |
| A CSS module | one `.module.css` per subcomponent | `ChatView/ChatDiff.module.css` |

## 2. Types

TypeScript runs with `strict`, `noUnusedLocals`, and `noUnusedParameters`. On top of that:

- **No `any`.** Use `unknown` and narrow it, a generic, or a real type. Test files may use `any`
  where a mock needs it (the ESLint override already allows this).
- **Exported functions declare their return type.** Component props have a named `Props` type.
- **Prefer literal unions and `as const` objects** over bare `string` / `number` for modes,
  statuses, kinds, and ids with a known set of values.
- **Every `invoke(...)` call is typed** through its wrapper in `src/lib/tauri/`: typed arguments
  and a typed result, never `invoke<any>`.
- **No non-null assertions (`!`) or `as` casts to silence the checker.** When one is truly needed,
  leave a one-line comment explaining why it is safe.
- **Where types live:** shared domain types in `src/lib/types.ts`. That file is over the size limit,
  so a new group of shared domain types goes in a sibling `src/lib/<domain>.types.ts` and is
  re-exported from `types.ts`. Types used by one module stay in that module or in a sibling
  `<module>.types.ts`.
- **Rust:** model payloads with `#[derive(Serialize, Deserialize)]` structs and enums, not
  `serde_json::Value`, unless the shape is genuinely open (for example third-party JSON that is
  passed through untouched).

## 3. Folders and naming

- **Components:** one folder per feature under `src/components/<Feature>/`, entry `index.tsx`,
  one `.module.css` per component, local hooks as `useSomething.ts`, local constants and types as
  `<feature>.constants.ts` / `<feature>.types.ts`. Component files are PascalCase.
- **Subfolders:** when a feature folder passes roughly a dozen files or has a clear sub-area, group
  that sub-area in a subfolder (see `components/modals/preferences/playbooks/`).
- **`src/lib/`:** pure logic, no React. New modules go in a domain subfolder (`lib/<domain>/`)
  instead of the flat root, which is already crowded.
- **`src/hooks/`:** hooks shared by more than one feature. A hook used by one feature lives in that
  feature's folder.
- **`src/stores/`:** one file per store; split files share the store name as a prefix
  (`projectsStore.slices.ts`).
- **Tests** stay colocated: `foo.ts` → `foo.test.ts`.
- **Rust:** a module that needs more than one file becomes a folder with `mod.rs`.

## 4. Constants instead of loose values

- **No magic numbers or strings** in logic: timeouts, intervals, limits, sizes, retry counts,
  storage keys, event names, file names, and URLs get a named `UPPER_SNAKE_CASE` constant.
- **Group related values** in an `as const` object (`UI_ZOOM_LIMITS = { min, max, step } as const`).
- **Where they live:** constants used by one file at the top of that file; constants shared within
  a feature or store in a sibling `<name>.constants.ts` (see `stores/projectsStore.constants.ts`,
  `lib/plugins/constants.ts`).
- **Not covered by this rule:** `0`, `1`, `-1`, and similar obvious values; colors and spacing,
  which always come from tokens in `src/styles/` (`themes/`); user-facing text, which always goes
  through `t()`.
- **Rust:** `const` items at module level, named `UPPER_SNAKE_CASE`.

## 5. Hooks and `useEffect`

`useEffect` is for synchronizing with something **outside React** (a Tauri event, a DOM API, a
timer, a subscription). Most other uses add a render, a stale value, or a loop. Before writing one:

| You want to… | Do this instead of an effect |
|---|---|
| Compute a value from props or state | Compute it during render; `useMemo` if it is expensive |
| React to a click, keypress, or submit | Do the work in the event handler |
| Reset state when a prop changes | Give the component a `key` |
| React to a store change | A Zustand selector, or `store.subscribe` outside React |
| Read the latest store value in a handler | `useSomeStore.getState()` inside the handler |
| Subscribe to an external source | `useSyncExternalStore`, or a named custom hook |
| Poll | `usePolling` from `src/hooks/usePolling.ts` |

When an effect is the right tool:

- **Wrap it in a named custom hook** with one responsibility (`useOnEscape`, `useOnClickOutside`,
  `usePolling`), not a raw `useEffect` in the component body.
- **Always return a cleanup** for listeners, timers, and subscriptions, and guard async results
  against running after unmount.
- **Keep dependency arrays honest.** `react-hooks/exhaustive-deps` warns; fix the cause (a stable
  callback ref, a narrower dependency) instead of silencing it.
- **Never chain effects** (effect A sets state that triggers effect B).

Custom hooks are named `useSomething`, return a typed value or object, and do not mix unrelated
concerns.

## 6. State: Zustand first

Zustand is the default for any state that is **shared between components or outlives one**. It
avoids prop drilling and Context rerenders, and narrow selectors keep rerenders scoped.

- **`useState` is for state that is truly local** to one component: an input's text, a hover, an
  open/closed toggle nobody else reads. No new React Context for app state.
- **Select narrowly.** One field per selector, or several fields with `useShallow`. Never select a
  whole slice (`s.projects`, `s.groups`): any change anywhere rerenders the component.
- **No `.find()` or other O(n) work inside a selector** that runs on every store change. Look up by
  id through an index or a memoized selector.
- **Actions live in the store**, not in components. Components call actions; they do not build the
  next state themselves.
- **Outside render**, read with `getState()` and react with `subscribe`.
- **Persisted vs ephemeral:** `projectsStore` owns persisted state; `uiStore` and feature stores
  hold ephemeral state. Persistence rules are in [`persistence.md`](persistence.md).
- **Split a growing store into slices** (`<store>.slices.ts`) composed in one `create(...)`.
