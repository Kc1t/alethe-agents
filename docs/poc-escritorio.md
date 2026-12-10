# Office plugin — proof of concept

Branch `poc/escritorio`. Nothing is committed; the changes live in the working tree only.

An isometric 3D office where every running terminal session of the workspace (agents and shells)
sits at a desk and acts out its state, with a game-style HUD around it. It ships as a **bundled
plugin** (`alethe.escritorio`) on plugin API 3, opened from the command palette with **Open
office** (`escritorio.open`).

![Office floor, 12 sessions in 5 projects](screenshots/escritorio-v2-12-floor.png)

Round 2 (this document) replaces the single fixed room of round 1 with an office that **grows in
levels**, a realistic dark diorama look and a quieter HUD. Round 1 screenshots are kept as
`docs/screenshots/escritorio-v1-*.png`.

## Levels

The office starts small and grows like a simulation game. The level comes **only from the number
of desks taken** (live sessions plus failed desks still shown); nothing else is scored or invented.

| Level | Desks | Room | What appears |
|---|---|---|---|
| 1 · Bedroom desk | 1 | 4.4 × 3.8 m | desk, gaming chair, curved monitor, tower, shelf with books, plant, tall window, LED tube, hex light panels, desk lamp |
| 2 · Home office | 2–3 | 6.2 × 6.4 m | a row of desks, second window, wall board with notes, neon `>_` sign, rug |
| 3 · Studio | 4–6 | 8.8 × 6.8 m | two rows of desks, third window, coffee bench, lounge (sofa, coffee table, floor lamp), second plant |
| 4 · Office floor | 7+ | ≥ 11 × 8 m, grows with projects | one room per project (carpet tile, glass partition, project name on the floor), up to six windows, lounge kept |

Layout is pure and tested: `stage.ts` (`stageFor`, `nextStage`, `layoutFor`) + `stage.test.ts`.

**Transition.** When the count crosses a threshold the walls slide outwards (the room size is
animated, every wall, rim and window follows it), the camera pulls back a beat later, existing
desks glide to their new spots, new furniture and desks pop in one after another with a small
overshoot, and a *Level up* banner names the new stage. Shrinking runs the same way in reverse
(furniture shrinks away). Within the first 1.5 s after opening, the office is shown as it is
without animating, so opening it never plays a fake level-up.

![Level-up sequence, home office to studio](screenshots/escritorio-v2-transition-sheet.png)

| 1 desk | 3 desks | 6 desks |
|---|---|---|
| ![](screenshots/escritorio-v2-1-room.png) | ![](screenshots/escritorio-v2-3-home-office.png) | ![](screenshots/escritorio-v2-6-studio.png) |

Light theme: `screenshots/escritorio-v2-light.png`.

## How to run

```powershell
npm install        # pulls three@0.187.0, added to package.json
npm run app        # Ctrl+P → "Open office"
```

The scene can also be looked at without the app, against scripted sessions (see *Preview* below).

## What was built

| Piece | File |
|---|---|
| Manifest (command, capabilities) | `src/plugins/escritorio/manifest.ts` |
| Activation: registers the modal and the command | `src/plugins/escritorio/main.tsx` |
| Adapter from the plugin context to what the office reads | `src/plugins/escritorio/source.ts` |
| Pure state logic: moods, ghosts, counters, alerts | `src/plugins/escritorio/officeState.ts` (+ `officeState.test.ts`) |
| Subscriptions and polling while the office is open | `src/plugins/escritorio/useOffice.ts` |
| HUD: level, roster, alert, level-up banner, counters, labels, balloons, project names | `src/plugins/escritorio/OfficeView.tsx`, `OfficeView.module.css` |
| Levels and desk layout (pure) | `src/plugins/escritorio/stage.ts` (+ `stage.test.ts`) |
| Large modal host | `src/plugins/escritorio/OfficeModal.tsx`, `OfficeModal.module.css` |
| Theme tokens → three.js colors | `src/plugins/escritorio/palette.ts` |
| Renderer, bloom, shadows, camera framing and pull-back, picking, label projection | `src/plugins/escritorio/scene/OfficeScene.ts` |
| Room: animated size, cut slab with light rim, walls, windows with city and rain, all level furniture, project rooms | `src/plugins/escritorio/scene/room.ts` |
| Workstation: desk, curved monitor, tower, chair, LED strip and floor glow | `src/plugins/escritorio/scene/workstation.ts` |
| Character with posable arms | `src/plugins/escritorio/scene/character.ts` |
| Pop-in/out and easing | `src/plugins/escritorio/scene/anim.ts` |
| Canvas textures: planks, skyline, rain, soft spot | `src/plugins/escritorio/scene/textures.ts` |
| Confetti (one instanced mesh) | `src/plugins/escritorio/scene/confetti.ts` |
| Geometry/material cache with disposal | `src/plugins/escritorio/scene/kit.ts` |

### Other files touched

- `src/plugins/index.ts` — registers the plugin in `BUNDLED_PLUGINS`.
- `plugins.json` — `builtIn` entry (required by `src/plugins/catalogue.test.ts`).
- `src/lib/plugins/icons.ts` — adds the `building` icon name.
- `src/lib/plugins/types.ts`, `src/lib/plugins/terminals.ts` — **additive API change**:
  `TerminalSession.startedAt` (the PTY runtime's `spawnedAt`), needed for the real running time.
  It only changes on spawn/restart, so `onChange` does not fire more often.
- `src/lib/i18n/messages/{en,pt-BR,zh-CN}.ts` — `escritorio.*` keys.
- `docs/CHANGELOG.md` (`[Unreleased]`), `docs/MAC_PORT.md` (Unreleased), `docs/PLUGINS.md`
  (`startedAt`, example row).
- `package.json` / `package-lock.json` — `three@^0.187.0`, `@types/three@^0.187.0` (dev).
- `previews/escritorio/` — development preview page, not part of the app bundle.

## Where each piece of data comes from

Every value on screen comes from the plugin API; nothing is mocked inside the plugin.

| On screen | Source |
|---|---|
| One desk per session | `context.terminals.sessions()` — live sub-tabs of plain terminals in non-archived projects (`terminalsStore.byPtyId[pty].alive`) |
| Agent type, icon, color | `session.agent`, `session.agentLabel`, `context.components.AgentIcon`, `context.agents.accent()` (resolved to the theme's `--agent-*` token) |
| Terminal / tab / project names, cwd | `session.name`, `session.tabName`, `session.projectName`, `session.cwd` |
| Running time | `session.startedAt` (new) |
| Status | `session.status` (`PtyStatus`: `working` / `waiting` / `offline` / `disabled`) and `session.disabled` |
| Output arriving | `context.terminals.onOutput(id)` — only the time of the last chunk is kept |
| Approval / choice menu on screen | `context.terminals.readScreen(id, 40)` every 1.5 s, checked with the app's own `looksLikeChoicePrompt` (`src/lib/agentPromptDelivery.ts`) |
| Claude permission request | `context.agents.onHook` → `PermissionRequest`, cleared by `PostToolUse`, `PostToolUseFailure`, `Stop`, `UserPromptSubmit` |
| Turn finished | a `working → waiting` transition of a non-shell session, observed while the office is open (the same signal `AgentCompletionMonitor` produces) |
| Process failed | `context.terminals.onExit(id)` with a non-zero exit code |
| Level and progress | number of desks (`stage.ts`) |
| Project rooms (level 4) | `session.projectId` / `session.projectName` |
| Bottom counters | projects and terminals from `context.workspace.snapshot()`; agents, shells and per-state counts from the desks |
| Click a character / card / label | `context.terminals.focus(id)` (selects project, pane and sub-tab); a failed desk uses `context.workspace.focusTerminal(terminalId)` |

## States

| State | Trigger | Character | Balloon | Monitor |
|---|---|---|---|---|
| Typing | `status === 'working'` or output in the last 1.6 s | types, leans in | — | scrolling code |
| Question | choice menu on screen or pending Claude `PermissionRequest` (agents only) | swivels to face you, raises a hand | `?` (waiting color) | `?` |
| Celebrating | `working → waiting` in the last 7 s | jumps, arms up, confetti | *Done!* | check mark |
| Waiting | waiting, quiet for less than 60 s | leans back | — | idle code, blinking cursor |
| Sleeping | waiting and no output seen for 60 s | head down on the desk | `Zzz` | drifting screensaver |
| Error | `status === 'offline'` (CLI not found) or exit with a non-zero code | hands on head, shakes | `!` (offline color) + corner alert | red `!` |
| Off | terminal disabled | empty chair | — | off |

Question and error raise the **New alert** card in the corner, the first one with a count of the
rest. Priority: off → error → question → typing → celebrating → waiting/sleeping.

### Missing or partial signals

- **Waiting for input is not one signal in the app.** The office combines the rendered screen
  (`readScreen`) and Claude's `PermissionRequest` hook. `readScreen` returns `null` for a sub-tab
  that is not mounted, so a menu in a background tab is not seen; the hook only arrives when
  conversation hooks are on (the Voice plugin holds them), and only for Claude.
- **"Finished" is observed, not stored.** `completionUnread` lives on the sub-tab but is not
  exposed by the plugin API, so a turn that ended before the office was opened does not celebrate.
- **Idle time before opening is unknown.** `PtyRuntime.lastIoAt` is not exposed (it changes every
  250 ms and would make `onChange` fire constantly), so sleeping counts from the moment the office
  opened.
- **Errors.** There is no agent-level error state (e.g. API failure inside the CLI). Only a CLI
  that could not start (`offline`) and a non-zero process exit are shown. A failed desk stays for 5
  minutes, or until opened or its terminal restarts.
- **Shells** never celebrate or ask: completion detection and choice menus are agent signals.
- Board, browser, markdown and other non-terminal panes are not sessions and get no desk.

## 3D and look

- three.js 0.187, orthographic camera on the `(1, 0.82, 1)` diagonal. The frame fits the room
  between the HUD (the roster on the right is kept clear) and eases to the new size on a level-up;
  the mouse wheel zooms.
- **Diorama:** the floor slab is cut with a thick light rim; walls are near-black in the dark
  theme; dark oak planks are a canvas texture.
- **Light:** a cool key `DirectionalLight` from behind the back-right corner casts soft VSM shadows
  (including the room's long shadow on the ground); a warm fill, a low hemisphere light and a
  dim `RoomEnvironment` (PMREM) give metals and rough surfaces some variation. Point lights: the
  desk lamp, the neon panels, the lounge floor lamp.
- **Glow:** `UnrealBloomPass`, strength 0.45 at night and 0.12 by day, with a high threshold so
  only emissive parts bloom: monitors, LED strips, neon, lamps, tower fans, lit city windows.
- **Per desk:** the LED strip under the desk and its floor pool use the **agent color**
  (`--agent-*`); the strip turns to `--status-waiting` while the agent needs you and to
  `--status-offline` on error, and dims when sleeping. Hoodie and headphones use the agent color
  too. Each desk has a soft contact shadow.
- **Windows:** night skyline with lit windows plus a scrolling rain layer; in the light theme a
  pale daytime skyline without rain.
- Rounded boxes (`RoundedBoxGeometry`) give chamfers; roughness varies by material.
- **No generated assets** (same reasons as round 1: colors must follow theme tokens, characters
  need posable parts). **Higgsfield credits used: 0, no job ids**, in both rounds.
- Reduced motion keeps poses and stops loops, confetti, the camera ease and CSS animations.

### Colors and derived tones

Every color is read at runtime from `src/styles/theme.css` and mixed in `palette.ts`; the scene
rebuilds on theme change. Dark comes from the dark theme; the light theme gets a daytime version
(pale walls, light oak, day sky, weaker bloom). Tones the theme has no token for are **derived**
by mixing existing tokens:

| Scene tone | Derived from |
|---|---|
| floor planks | `--project-orange` + `--project-red`, 80 % towards the darker of `--bg`/`--fg` (day: orange + yellow towards the lighter) |
| walls, fabric, pants, furniture dark | `--bg`/`--fg` mixed with `--panel` |
| diorama rim, white furniture | the lighter neutral mixed with `--panel` |
| neon (hex panels, tube, sign) | `--status-waiting` |
| warm lamp light, skin, hair | neutrals + `--project-orange` / `--project-yellow` |
| key light, night sky, city | neutrals + `--project-blue` |
| plants | `--project-green` |
| books, notes, confetti | `--project-*` |
| desk LED, hoodie, headphones | `--agent-*` of the session |
| states | `--status-working`, `--status-waiting`, `--status-offline`, `--status-stopped`, `--status-disabled` |

## HUD

Kept quiet so the room is the subject: translucent panels with a blur, small type, no bars.

- **Level** (top left): `Level N · stage`, one segment per desk of the current stage, and
  `count/max desks · next: stage` (at the top level: desks and project rooms).
- **Roster** (right): one row per desk with a state dot, agent icon, name, state, project and
  running time; click opens the terminal, hover highlights the desk.
- **Alert** (under the level): question or error, with *Open*.
- **Level-up banner** (top centre) for 3.6 s when the level goes up.
- **Counters** (bottom): one slim strip, colored only when non-zero for working / need you / errors.
- Labels over the desks, balloons for question / done / sleeping / error, project names on the
  floor at level 4.

## Preview (development only)

`previews/escritorio/` renders `OfficeView` against up to twelve scripted sessions in five
projects so the scene can be seen in a browser, where Tauri commands do not exist. Nothing in
`src/` imports it.

```bash
npm run dev
# http://127.0.0.1:1422/previews/escritorio/index.html?lang=pt-BR&theme=dark
# agents=<1..12>      how many scripted sessions are open (default 7)
# grow=<seconds>      open one more session every N seconds, from start=<n> (default 1) up to agents
#                     e.g. ?agents=4&start=3&grow=6 shows the level-up from home office to studio
# slow=<0..1>         plays the scene slower (used to record the level-up)
# celebrateAt=<seconds> moves the scripted "turn finished"; sleeping needs 60 s on the page
```

## Verification

| Check | Result |
|---|---|
| `npm run build` (tsc + i18n + vite) | passes |
| `npm test` | 235 files / 1725 tests pass (a first run while the machine was saturated by the headless captures had 6 unrelated timeouts; the rerun is clean) |
| `stage.test.ts`, `officeState.test.ts` | pass |
| `eslint`, `prettier --check` on the plugin and preview | clean (one react-refresh warning in the preview file) |
| `npm run mac-port -- --check` | not rerun in round 2; in round 1 it failed on a commit already on `main` (`cb59a4a fix(voice)…`) |
| Seen running | the preview page in headless Chromium with software rendering: levels 1 to 4, the level-up from 3 to 4 desks, dark and light themes, EN and pt-BR |
| **Not** seen running | the plugin inside the Tauri app (`npm run app` was not run): activation from the palette, real PTY output, `readScreen`, hooks and `focus()` were not exercised live; frame rate on a real GPU was not measured |

The level-up frames were taken from a recording of the preview with `slow=0.4`, because software
rendering is too slow to catch a two-second animation at normal speed.

Screenshots (round 2): `docs/screenshots/escritorio-v2-1-room.png`,
`escritorio-v2-3-home-office.png`, `escritorio-v2-6-studio.png`, `escritorio-v2-12-floor.png`,
`escritorio-v2-light.png`, `escritorio-v2-transition-1.png` … `-8.png` and
`escritorio-v2-transition-sheet.png`. Round 1: `escritorio-v1-dark.png`, `escritorio-v1-light.png`,
`escritorio-v1-sleeping-pt-BR.png`.

## Limitations

- Opens as a modal (the plugin API has no full-size workspace surface for plugins besides panes
  bound to a `Terminal.kind`, which would need a persisted terminal). The workspace is hidden while
  it is open; clicking a character closes it and focuses the terminal.
- Capabilities are broad for a viewer: `terminal.write` is only there for `terminals.focus()`, which
  selects the sub-tab; `workspace.control` for focusing a failed desk.
- Desks move when sessions come and go (desk order follows the sidebar order); they glide rather
  than jump. Past ~30 sessions the office floor gets wide and labels crowd.
- Software rendering (no GPU) works but is slow (bloom and VSM shadows add to it); the loop pauses
  while the document is hidden.

## Next steps

1. Run it in the app on Windows and tune light intensities against real hardware.
2. Expose `completionUnread` (and maybe a throttled `lastActivityAt`) to plugins so celebrating and
   sleeping are right from the first frame.
3. Hover card with the last lines of output (`readScreen`), and *answer* buttons for permission
   requests (`agents.decidePermission`, needs `agent.approve`).
4. If generated assets are wanted later, keep them as neutral/untextured meshes tinted by tokens.
