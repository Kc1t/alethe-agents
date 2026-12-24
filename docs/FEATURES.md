# Alethe Features

This document summarizes the main product capabilities in the public desktop app.

## Workspace

- Open multiple projects at the same time.
- Render opened projects as containers in the workspace.
- Close containers without killing their PTYs.
- Collapse containers into compact headers.
- Put one container in fullscreen.
- Use flat mode to combine panes from multiple projects.
- Reorder containers and panes with drag and drop.
- Restore opened containers and recent tabs across restarts.

## Layouts

Alethe supports layouts at project, group, and workspace level.

- **Auto**: one pane full size, two panes side by side, three or more in a grid.
- **Spotlight**: one primary pane with secondary panes stacked beside it.
- **Sidebar**: a narrow pane list with one larger active pane.
- **Custom grid**: visual editor for columns, rows, spans, and proportions.

Custom grids support `colSpan`, `rowSpan`, drag-and-drop swapping, and resizable row/column fractions.

## Terminals and PTYs

- Real backend PTYs through `portable-pty`.
- Shell, Claude Code, Codex, and OpenCode terminal types.
- Spawn, attach, write, resize, restart, and kill through Tauri commands.
- Persisted scrollback per PTY.
- Automatic terminal resize through `ResizeObserver` and `xterm-fit`.
- In-terminal search.
- Native copy/paste behavior.
- Prompt history per terminal.
- Restart overlay when a process exits.

## Terminal Sub-Tabs

- Multiple sub-tabs inside one terminal pane.
- Each sub-tab can have its own agent type, cwd, and PTY.
- The sub-tab lane can be hidden or shown.
- Multi-tab terminals force the lane visible.
- New tabs can be created as Shell, Claude Code, Codex, or OpenCode.

## Supported Agents

| | Agent | CLI | |
|:-:|---|---|---|
| <img src="../src/assets/claude-code.png" width="28" height="28" alt=""> | **Claude Code** | `claude` | Session resume, usage cards, local history |
| <img src="../src/assets/codex.png" width="28" height="28" alt=""> | **Codex** | `codex` | Session resume, usage cards |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./assets/agents/copilot-dark.svg"><img src="./assets/agents/copilot-light.svg" width="28" height="28" alt=""></picture> | **GitHub Copilot CLI** | `copilot` | |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./assets/agents/cursor-dark.svg"><img src="./assets/agents/cursor-light.svg" width="28" height="28" alt=""></picture> | **Cursor** | `cursor-agent` | Session resume |
| <img src="../src/assets/antigravity.png" width="28" height="28" alt=""> | **Antigravity** | `agy` | Usage cards |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./assets/agents/opencode-dark.png"><img src="./assets/agents/opencode-light.png" width="28" height="28" alt=""></picture> | **OpenCode** | `opencode` | Session resume |
| <img src="../src/assets/kiro.svg" width="28" height="28" alt=""> | **Kiro CLI** | `kiro-cli` | |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./assets/agents/kimi-dark.svg"><img src="./assets/agents/kimi-light.svg" width="28" height="28" alt=""></picture> | **Kimi Code** | `kimi` | |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./assets/agents/grok-dark.svg"><img src="./assets/agents/grok-light.svg" width="28" height="28" alt=""></picture> | **Grok Build** | `grok` | |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./assets/agents/codewhale-dark.svg"><img src="./assets/agents/codewhale-light.svg" width="28" height="28" alt=""></picture> | **Codewhale** | `codewhale` | |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./assets/agents/mimo-dark.svg"><img src="./assets/agents/mimo-light.svg" width="28" height="28" alt=""></picture> | **Mimo** | `mimo` | |
| <img src="./assets/agents/freebuff.png" width="28" height="28" alt=""> | **Freebuff** | `freebuff` | |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./assets/agents/shell-dark.svg"><img src="./assets/agents/shell-light.svg" width="28" height="28" alt=""></picture> | **Shell** | pwsh / bash / zsh | The plain terminal, same pane model |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./assets/agents/wsl-dark.svg"><img src="./assets/agents/wsl-light.svg" width="28" height="28" alt=""></picture> | **WSL** | `wsl.exe` | The default distro, as a plain shell (Windows) |

Missing CLIs can be installed, updated, and uninstalled from inside Alethe — it probes the machine
for Node, npm, WinGet, Scoop, and Chocolatey and offers only the methods that actually work there,
preferring each vendor's official installer. Already-installed CLIs are discovered across PATH,
registry, npm/pnpm/Volta/fnm/nvm/Bun/Cargo/Scoop/Chocolatey, and can be pointed at a custom path.
A plugin can add an agent of its own to this list.

Agents can optionally be routed through [9router](https://github.com/decolua/9router), a local proxy
that spreads traffic across providers with automatic fallback. Alethe installs and runs a private,
version-pinned copy without touching your global npm packages. Routing is off by default and applies
only to terminals opened after it is switched on.

## Agents and Launchers

- CLI launcher resolution before spawning an agent.
- Windows launcher lookup across PATH, npm, pnpm, Volta, fnm, nvm-windows, Bun, Cargo, Scoop, Chocolatey, and common Node.js paths.
- Manual launcher override when a CLI cannot be found.
- Per-agent unrestricted mode flags:
  - Claude Code: `--dangerously-skip-permissions`
  - Codex: `--dangerously-bypass-approvals-and-sandbox`
  - OpenCode: `--dangerously-skip-permissions`

## Local Accounts

- Multiple local accounts/profiles in one app installation.
- Each profile has isolated projects, preferences, sessions, scrollback, caches, and Spotify tokens.
- The active account is visible in the title bar.
- Users can create, switch, rename, and delete local accounts.

## Resume and History

- Persist active Claude/Codex/OpenCode sessions for local resume.
- Reattach scrollback after app restart.
- List local Claude session metadata when available.
- Open history modals from agent panes.
- **Recent chats** lists the conversations of a pane's working directory and reopens any of them.
- A Claude Code conversation can be **handed off to Codex** (and back) through a locally redacted
  context packet — no copy-pasting the thread by hand. Redaction is best effort, so review the packet
  before starting the target agent.

## MCP Servers and Skills

- **MCP tab**: every MCP server configured on the machine, grouped by server and showing which agents
  have it — read from Claude Code, Codex, Cursor, OpenCode, and Antigravity configs. Add, remove,
  copy a server from one agent to another, search the official registry, and ask each agent to verify
  it can really reach a server. Every write is backed up, re-parsed, and committed atomically.
- **Skills tab**: the skills installed for each agent, with links and shared stores resolved so a
  shared skill shows up once.
- **Graphify**: a code graph of the project, served to the agents as an MCP server.

## Plugins

- Official plugins (Todo List, Git Control, Theme Pack) ship inside the installer and can be switched
  off in **Preferences ▸ Plugins**, without a restart.
- A plugin can add a workspace pane, a sidebar tab, a command palette entry, a theme, or an agent.
- The catalogue lists plugins published by other people, with their permissions spelled out. Every
  package is pinned to a SHA-256 checksum, arrives switched off, and goes through a trust dialog.

See the [plugin guide](PLUGINS.md) to install, make, and publish one.

## Git and Pull Requests

- Git panel per project: status, stage, commit, branches, and diffs in a pane.
- Worktrees for parallel tasks.
- **Pull Request review**: the merge panel finds the open GitHub PR for an agent worktree through the
  local `gh` CLI, opens its metadata, and can start an AI review inside the same isolated worktree —
  read-only, with no commits, pushes, merges, or GitHub comments. Squash-merging stays an explicit
  human action, blocked when the head SHA moved, the PR is a draft, or GitHub reports conflicts. No
  GitHub token is stored; authentication is delegated to `gh`.

## Orchestration

- **Orchestration board**: a lead agent delegates units of work to Claude and Codex workers that
  Alethe runs in parallel — each optionally in its own git worktree, each reporting status, cost,
  tokens and diff on its card, and each able to ask you before it leaves its sandbox. Off by default.

The orchestration skill and its playbooks are covered in [`ORCHESTRATION.md`](ORCHESTRATION.md).

## Remote Control and Sync

- **Remote Control**: an authenticated LAN web view, paired by QR code, to follow and answer agents
  from your phone. It is off by default and uses unencrypted HTTP/WebSocket transport on the LAN, so
  enable it only on a trusted network. Clean profiles are read-only; answering agents requires a
  separate input opt-in, and shell input has its own additional opt-in.
- **Cloud sync** of your preferences through a GitHub sign-in, optional. Voice commands and local
  dictation come from the optional **Jev** plugin, and agents that speak their replies from the
  optional **Agent Voice** plugin.

## Project Sidebar

- Home, groups, subgroups, projects, and terminals in one navigation tree.
- Group colors, optional icons, collapse state, and suspend state.
- Project colors and terminal counts.
- Terminal agent icons and sub-tab counts.
- Context menus for groups, projects, and terminals.
- Drag and drop for moving projects, groups, and terminals.

## Memory Controls

- Disable one terminal to free resources.
- Disable a whole project.
- Suspend a group by disabling its terminals and closing its containers.
- Reactivate suspended groups.
- RAM indicator in the title bar.
- Backend memory stats for the app, WebView, and child PTY processes.

## Home and Continuity

- Personalized greeting and date.
- Recent projects and terminals.
- Quick actions for project, group, and terminal creation.
- Claude usage/activity widgets when available.
- Spotify Now Playing when configured.

![Home view with recent projects and quick actions](screenshots/home-view.png)

## Search and Navigation

- Jump modal for terminals.
- Filter by project name, terminal name, and cwd.
- Keyboard navigation with arrows and Enter.
- Keyboard shortcuts:

  `Ctrl` is also accepted as `Cmd` (`e.ctrlKey || e.metaKey`). Most shortcuts are ignored while focus
  is in an editable field; `Esc`, zoom, and the `Ctrl`-prefixed shortcuts are
  the exceptions. While you type in a terminal, plain `Ctrl+B`, `Ctrl+N`, `Ctrl+T`, `Ctrl+P` and
  `Ctrl+W` go to the program running in it (readline, Claude Code); add `Shift` to run the app
  action from anywhere. A key the app handles is never also sent to the terminal.
  While a dialog is open, only `Esc` and zoom work globally, so a shortcut never replaces it and
  `Tab` / `Shift+Tab` move through its controls.

  | Shortcut | Action |
  | --- | --- |
  | `Ctrl+T` / `Ctrl+Shift+T` | Open the new-terminal modal |
  | `Ctrl+B` / `Ctrl+Shift+B` | Show or hide the left sidebar |
  | `Ctrl+N` / `Ctrl+Shift+N` | Open a chat pane in the active project (outside the chat view) |
  | `Ctrl+Alt+Shift+T` | Reopen the last closed tab |
  | `Ctrl+Shift+A` | Add a Markdown or browser pane |
  | `Ctrl+W` / `Ctrl+Shift+W` | Close the focused pane; focus moves to the terminal next to it |
  | `Ctrl+P` / `Ctrl+Shift+P` | Find/jump |
  | `Ctrl+Alt+P` | New project |
  | `Ctrl+Shift+G` | New group |
  | `Ctrl+Shift+H` | Toggle between Home and the workspace |
  | `Ctrl+1` … `Ctrl+9` | Jump to the Nth project in sidebar order |
  | `Alt+Left` / `Alt+Right` | Navigate persistent workspace history |
  | `Ctrl+PageUp` / `Ctrl+PageDown` | Focus the previous / next terminal in the current group/project |
  | `Ctrl+Tab` / `Ctrl+Shift+Tab` | Cycle project tabs without reordering them |
  | `Ctrl++` / `Ctrl+-` / `Ctrl+0` | UI zoom in, out, reset (numpad variants included) |
  | `Ctrl+Shift+C` / `Ctrl+Shift+V` | Copy the selection / paste, in a terminal (`Ctrl+Shift+C` never interrupts) |
  | `Ctrl+C` ×3 | Force-stop a terminal: the second `Ctrl+C` within 2 s shows a hint, the third kills its process |
  | `Ctrl+Shift+R` | Restart the selected terminal, from the UI or from inside the terminal |
  | `Enter` / `Space` | On a focused sidebar row, act like a click (open the terminal or project, fold the group) |
  | `Esc` | Close the open menu, then the open modal, or leave fullscreen (not while typing in a terminal, where `Esc` goes to the program) |

## System Integration

- Custom title bar.
- Open cwd in the system file explorer.
- Open cwd in VS Code.
- Open the local app-data folder.
- Open the spawn log.
- Reset local app data.

## Terminal Command

Install the `alethe` command from **Settings ▸ Integrations ▸ Terminal command**:

```bash
alethe                # opens the current folder as a project
alethe ~/some/project # opens the given folder
```

If the folder is already a project, it is brought into the workspace instead of duplicated. If Alethe
is already running, the existing window is focused. The command lands in `~/.local/bin/alethe`
(Linux) or `%LOCALAPPDATA%\Alethe\bin\alethe.cmd` (Windows) — reinstall it after moving the app.

## Local Telemetry and Privacy

- Runtime metrics and recent traces stay in memory for the Multi-Agent views.
- The local `logs/telemetry.jsonl` file contains only event envelope fields and finite numeric
  `duration_ms`, `cost_usd`, and `memory_mb` values; arbitrary event data is never persisted.
- The telemetry log is capped at 2 MiB by replacing old content before a new entry would cross the
  limit, and is created with owner-only permissions on Unix.
- Alethe has no telemetry uploader; this data stays on the device.

## Backup

- Export local state as a `.zip`.
- Include `projects.json` and scrollback files.
- Import backup by replacing local state.
- Protect against zip-slip during import.
- Use atomic project-file writes to reduce corruption risk.

## Spotify

- OAuth Authorization Code flow with local callback.
- Callback URL: `http://127.0.0.1:8888/callback`.
- User-provided Spotify Client ID and Client Secret.
- Local token persistence and automatic refresh.
- Now Playing widgets on Home and the sidebar.

## Agent Planning

Agent Planning / Agent Canvas is experimental. It provides a visual control surface for coordinating agent sessions and workers from inside Alethe.

Its agents follow a permission mode set in **Preferences → Terminal and agents → Agent Canvas permissions**: **Ask** (default) keeps each agent's own permission checks, and a background worker with nobody to answer has the action refused; **Bypass** lets agents run commands and edit files without asking. The mode is not synced between machines.
