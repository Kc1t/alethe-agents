<a id="readme-top"></a>

<br />
<div align="center">
  <a href="https://github.com/Kc1t/alethe-agents">
    <img src="./src/assets/theme-icons/elite-indigo.png" alt="Alethe Logo" width="160">
  </a>

  <h1 align="center">Alethe</h1>

  <p align="center">
    <b>The multi-agent coding workspace.</b>
    <br />
    Run Claude Code, Codex, Copilot and your shells side by side — in one local-first desktop app.
    <br />
    <a href="./README.pt-BR.md">Português</a> · <a href="./README.zh-CN.md">中文说明</a>
  </p>

  <p align="center">
    <b>Video:</b> <a href="https://www.youtube.com/watch?v=8jvrucR7QCU">Stop Using One AI Agent at a Time: Orchestrate AI Agents</a>
    <br />
    <b>Author:</b> <a href="https://kc1t.com">Kauã Miguel</a> · <a href="https://www.youtube.com/@kc_1t">YouTube @kc_1t</a>
  </p>

  <p align="center">
    <a href="https://github.com/Kc1t/alethe-agents/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Kc1t/alethe-agents/ci.yml?branch=main&label=ci&style=flat-square"></a>
    <a href="https://github.com/Kc1t/alethe-agents/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/Kc1t/alethe-agents?style=flat-square"></a>
    <a href="https://github.com/Kc1t/alethe-agents/blob/main/LICENSE"><img alt="License" src="https://img.shields.io/github/license/Kc1t/alethe-agents?style=flat-square"></a>
    <a href="https://github.com/Kc1t/alethe-agents/graphs/contributors"><img alt="Contributors" src="https://img.shields.io/github/contributors/Kc1t/alethe-agents?style=flat-square"></a>
    <a href="https://github.com/Kc1t/alethe-agents/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/Kc1t/alethe-agents?style=flat-square"></a>
    <a href="https://github.com/Kc1t/alethe-agents/issues"><img alt="Open issues" src="https://img.shields.io/github/issues/Kc1t/alethe-agents?style=flat-square"></a>
  </p>

  <p align="center">
    <a href="https://github.com/Kc1t/alethe-agents/releases">Download</a>
    ·
    <a href="https://github.com/Kc1t/alethe-agents/issues/new?labels=bug">Report Bug</a>
    ·
    <a href="https://github.com/Kc1t/alethe-agents/issues/new?labels=enhancement">Request Feature</a>
    ·
    <a href="./SECURITY.md">Security</a>
    ·
    <a href="./docs/PRIVACY.md">Privacy</a>
    ·
    <a href="#contributing">Contribute</a>
  </p>
</div>

> **On a Mac?** Alethe for macOS is a separate native SwiftUI app:
> **[Kc1t/alethe-agents-mac](https://github.com/Kc1t/alethe-agents-mac)**. This repository builds
> the Windows and Linux app.

> [!IMPORTANT]
> Alethe is an early public release: free, open source, and local-first, not local-only.
> “Local-first” describes workspace persistence, not an internet-free guarantee:
> update checks and provider usage polling are on by default, and other network features are optional
> or triggered by you. Manual GitHub Gist Sync is already available. See the
> [privacy and data-flow guide](./docs/PRIVACY.md).

<div align="center">

https://github.com/user-attachments/assets/e5e52485-51e8-476c-acf3-4a5a5400dacf

</div>

## What Alethe Is

One agent in one terminal is easy. With five agents across three repositories, terminal tabs stop
working: sessions get lost, MCP servers drift out of sync, and nobody knows which agent is doing
what, where.

**Alethe is a desktop workspace built for that.** Every agent runs in a real PTY inside a saved
project layout, keeps its own session and history, and stays alive when you rearrange the UI. Built
with Tauri, Rust, React, and `xterm.js` for Windows and Linux.

<table>
  <tr>
    <td width="50%"><img src="./docs/screenshots/alethe-windows.png" alt="Alethe running on Windows" width="100%"></td>
    <td width="50%"><img src="./docs/screenshots/alethe-linux.png" alt="Alethe running on Linux" width="100%"></td>
  </tr>
  <tr>
    <td align="center">Windows</td>
    <td align="center">Linux</td>
  </tr>
</table>

## Agents

<table>
  <tr>
    <td align="center" width="14.28%"><img src="./src/assets/claude-code.png" width="32" height="32" alt=""><br><sub>Claude Code</sub></td>
    <td align="center" width="14.28%"><img src="./src/assets/codex.png" width="32" height="32" alt=""><br><sub>Codex</sub></td>
    <td align="center" width="14.28%"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/agents/copilot-dark.svg"><img src="./docs/assets/agents/copilot-light.svg" width="32" height="32" alt=""></picture><br><sub>Copilot CLI</sub></td>
    <td align="center" width="14.28%"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/agents/cursor-dark.svg"><img src="./docs/assets/agents/cursor-light.svg" width="32" height="32" alt=""></picture><br><sub>Cursor</sub></td>
    <td align="center" width="14.28%"><img src="./src/assets/antigravity.png" width="32" height="32" alt=""><br><sub>Antigravity</sub></td>
    <td align="center" width="14.28%"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/agents/opencode-dark.png"><img src="./docs/assets/agents/opencode-light.png" width="32" height="32" alt=""></picture><br><sub>OpenCode</sub></td>
    <td align="center" width="14.28%"><img src="./src/assets/kiro.svg" width="32" height="32" alt=""><br><sub>Kiro CLI</sub></td>
  </tr>
  <tr>
    <td align="center" width="14.28%"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/agents/kimi-dark.svg"><img src="./docs/assets/agents/kimi-light.svg" width="32" height="32" alt=""></picture><br><sub>Kimi Code</sub></td>
    <td align="center" width="14.28%"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/agents/grok-dark.svg"><img src="./docs/assets/agents/grok-light.svg" width="32" height="32" alt=""></picture><br><sub>Grok Build</sub></td>
    <td align="center" width="14.28%"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/agents/codewhale-dark.svg"><img src="./docs/assets/agents/codewhale-light.svg" width="32" height="32" alt=""></picture><br><sub>Codewhale</sub></td>
    <td align="center" width="14.28%"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/agents/mimo-dark.svg"><img src="./docs/assets/agents/mimo-light.svg" width="32" height="32" alt=""></picture><br><sub>Mimo</sub></td>
    <td align="center" width="14.28%"><img src="./docs/assets/agents/freebuff.png" width="32" height="32" alt=""><br><sub>Freebuff</sub></td>
    <td align="center" width="14.28%"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/agents/shell-dark.svg"><img src="./docs/assets/agents/shell-light.svg" width="32" height="32" alt=""></picture><br><sub>Shell</sub></td>
    <td align="center" width="14.28%"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/agents/wsl-dark.svg"><img src="./docs/assets/agents/wsl-light.svg" width="32" height="32" alt=""></picture><br><sub>WSL</sub></td>
  </tr>
</table>

Alethe finds the CLIs you already have and installs, updates, or removes the others. A plugin can add
an agent that is not on this list. [What each one supports](./docs/FEATURES.md#supported-agents).

## What It Does

- **Agents in parallel.** Each one gets its own pane or sub-tab, working directory, and session.
  Closing a container hides it; the process keeps running.
- **Sessions that come back.** Claude Code, Codex, Cursor, and OpenCode resume after a crash or a
  restart, with their scrollback.
- **Handoff.** Move a Claude Code conversation to Codex, and back, through a locally redacted context
  packet. Redaction is best effort, so review the packet first.
- **MCP servers and skills in one place.** See which agent has what, and copy a server from one agent
  to another.
- **Git and worktrees.** Status, commits, branches, and diffs per project, a worktree per parallel
  task, and pull request review through your local `gh`.
- **Memory under control.** RAM readout in the title bar; disable a terminal or suspend a whole group.
- **Remote Control.** Follow and answer agents from your phone. It is off by default and uses
  unencrypted HTTP/WebSocket transport on the LAN, so enable it only on a trusted network. Clean
  profiles are read-only until you allow input.
- **Beside the terminals.** Files, Markdown, diffs, an embedded browser, todos, themes, and isolated
  profiles, in English, Portuguese, and Chinese.

The full list is in [`docs/FEATURES.md`](./docs/FEATURES.md).

## Plugins

Todo List, Git Control, and Theme Pack ship with the app. Others, like
[Jev](https://github.com/Kc1t/alethe-jev) (voice commands), install in one click from the catalogue
inside Alethe. A plugin shows what it can access and stays off until you turn it on.

**[Browse the plugins](https://www.aletheagents.io/plugins)** ·
**[Make and publish your own](./docs/PLUGINS.md)**

## Orchestration

The agent you talk to can lead the others: it splits the task, hands each part to a cheaper Claude
Code, Codex, Antigravity, or Kimi worker, and reads back only the results.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/orchestration/how-it-works-dark.svg">
    <img src="./docs/assets/orchestration/how-it-works-light.svg" alt="You ask your agent to orchestrate a refactor. The lead agent picks a playbook, writes the briefs and dry-runs the plan, then runs one wave of workers. They leave results, a patch and an outcome file while full transcripts stay on disk. The lead reads only the results, checks and integrates them, runs the next wave, and writes the orchestration report" width="900">
  </picture>
</p>

This is the [`alethe`](https://github.com/Kc1t/alethe-orchestrate-skill) skill. Install it from the
Skills window, or use it without the app in Claude Code, Codex, and any agent that reads `SKILL.md`:

```sh
npx skills add Kc1t/alethe-orchestrate-skill
```

Playbooks, model switching, and cost are covered in
[`docs/ORCHESTRATION.md`](./docs/ORCHESTRATION.md).

## Install

Download the installer from [Releases](https://github.com/Kc1t/alethe-agents/releases). For macOS, use
[alethe-agents-mac](https://github.com/Kc1t/alethe-agents-mac).

> [!WARNING]
> Windows builds are **not code-signed yet**, so Defender may quarantine `alethe.exe` as
> `Trojan:Win32/Bearfoos.A!ml`. Verify that the download came from the official Releases page; do not
> bypass a warning for an artifact from another source.

<details>
<summary>Why this happens and how to restore the file</summary>

<br>

The `!ml` suffix denotes a machine-learning heuristic rather than a publisher signature, and
terminal-multiplexer behavior such as spawning child processes and creating PTYs can produce false
positives.

To recover it: **Windows Security → Virus & threat protection → Protection history → Actions →
Restore**, then add an exclusion for `%LOCALAPPDATA%\Alethe` (and `src-tauri/target` if you build
from source). Reports of incorrect detection go to
[Microsoft Security Intelligence](https://www.microsoft.com/wdsi/filesubmission).

</details>

### Run from source

You need Node.js 18+ and Rust stable, plus Visual Studio Build Tools on Windows or the
[Tauri system dependencies](./CONTRIBUTING.md#prerequisites) on Linux.

```sh
git clone https://github.com/Kc1t/alethe-agents.git
cd alethe-agents
npm install
npm run app
```

## Contributing

Contributions are welcome. [`CONTRIBUTING.md`](CONTRIBUTING.md) covers setup, project layout, and
house rules.

- Pick a [`good first issue`](https://github.com/Kc1t/alethe-agents/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) or [`help wanted`](https://github.com/Kc1t/alethe-agents/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22) issue and comment to claim it.
- Report a bug with steps to reproduce it, or request a feature with the workflow it improves.
- Test on Linux, the platform with the least coverage.
- Built something with Alethe? Add it to [`SHOWCASE.md`](SHOWCASE.md).

For larger changes, open an issue first. Next up: Windows release signing, broader Linux validation,
and first-party hosted sync.

## Videos

<table>
  <tr>
    <td width="33.33%"><a href="https://www.youtube.com/watch?v=8jvrucR7QCU&amp;t=54s"><img src="https://i.ytimg.com/vi/8jvrucR7QCU/hqdefault.jpg" alt="Stop Using One AI Agent at a Time: Orchestrate AI Agents" width="100%"></a></td>
    <td width="33.33%"><a href="https://www.youtube.com/watch?v=ujW-e6w3NQA"><img src="https://i.ytimg.com/vi/ujW-e6w3NQA/hqdefault.jpg" alt="How to Orchestrate AI Agents with a FREE Skill" width="100%"></a></td>
    <td width="33.33%"><a href="https://www.youtube.com/watch?v=reUN7CkMbgM&amp;t=100s"><img src="https://i.ytimg.com/vi/reUN7CkMbgM/hqdefault.jpg" alt="A Day in the Life of a Software Developer, Devlog 1" width="100%"></a></td>
  </tr>
  <tr>
    <td>Stop Using One AI Agent at a Time<br><sub>Kauã Miguel - Dev · Portuguese</sub></td>
    <td>How to Orchestrate AI Agents with a FREE Skill<br><sub>Kauã Miguel - Dev · Portuguese</sub></td>
    <td>A Day in the Life of a Software Developer<br><sub>Guilherme Dev · Portuguese</sub></td>
  </tr>
</table>

Remote Control on a phone:

https://github.com/user-attachments/assets/ae3aed75-2ead-43c4-a9ca-fd29d83b7e1d

## Contributors

Thanks to everyone helping shape Alethe.

<p align="center">

  <!-- contributors:start -->
  <a href="https://github.com/Kc1t"><img src="https://github.com/Kc1t.png?size=100" width="80" height="80" alt="Kc1t" title="Kc1t" /></a>
  <a href="https://github.com/HumbertoCG18"><img src="https://github.com/HumbertoCG18.png?size=100" width="80" height="80" alt="HumbertoCG18" title="HumbertoCG18" /></a>
  <a href="https://github.com/Jbnado"><img src="https://github.com/Jbnado.png?size=100" width="80" height="80" alt="Jbnado" title="Jbnado" /></a>
  <a href="https://github.com/claude"><img src="https://github.com/claude.png?size=100" width="80" height="80" alt="claude" title="claude" /></a>
  <a href="https://github.com/MiguelSilvaPorto"><img src="https://github.com/MiguelSilvaPorto.png?size=100" width="80" height="80" alt="MiguelSilvaPorto" title="MiguelSilvaPorto" /></a>
  <a href="https://github.com/SrAmaral"><img src="https://github.com/SrAmaral.png?size=100" width="80" height="80" alt="SrAmaral" title="SrAmaral" /></a>
  <a href="https://github.com/HayatoG"><img src="https://github.com/HayatoG.png?size=100" width="80" height="80" alt="HayatoG" title="HayatoG" /></a>
  <a href="https://github.com/Kc1tDev"><img src="https://github.com/Kc1tDev.png?size=100" width="80" height="80" alt="Kc1tDev" title="Kc1tDev" /></a>
  <a href="https://github.com/lucapohl-angel"><img src="https://github.com/lucapohl-angel.png?size=100" width="80" height="80" alt="lucapohl-angel" title="lucapohl-angel" /></a>
  <a href="https://github.com/slegarraga"><img src="https://github.com/slegarraga.png?size=100" width="80" height="80" alt="slegarraga" title="slegarraga" /></a>
  <a href="https://github.com/HyperTechDevelopment"><img src="https://github.com/HyperTechDevelopment.png?size=100" width="80" height="80" alt="HyperTechDevelopment" title="HyperTechDevelopment" /></a>
  <a href="https://github.com/AiurArtanis"><img src="https://github.com/AiurArtanis.png?size=100" width="80" height="80" alt="AiurArtanis" title="AiurArtanis" /></a>
  <a href="https://github.com/Tavaressan"><img src="https://github.com/Tavaressan.png?size=100" width="80" height="80" alt="Tavaressan" title="Tavaressan" /></a>
  <a href="https://github.com/S1LV4"><img src="https://github.com/S1LV4.png?size=100" width="80" height="80" alt="S1LV4" title="S1LV4" /></a>
  <a href="https://github.com/Jhonata-Anderson"><img src="https://github.com/Jhonata-Anderson.png?size=100" width="80" height="80" alt="Jhonata-Anderson" title="Jhonata-Anderson" /></a>
  <a href="https://github.com/pinhaum"><img src="https://github.com/pinhaum.png?size=100" width="80" height="80" alt="pinhaum" title="pinhaum" /></a>
  <a href="https://github.com/afthex"><img src="https://github.com/afthex.png?size=100" width="80" height="80" alt="afthex" title="afthex" /></a>
  <a href="https://github.com/MarkHiarley"><img src="https://github.com/MarkHiarley.png?size=100" width="80" height="80" alt="MarkHiarley" title="MarkHiarley" /></a>
  <a href="https://github.com/potatoiscompiled"><img src="https://github.com/potatoiscompiled.png?size=100" width="80" height="80" alt="potatoiscompiled" title="potatoiscompiled" /></a>
  <a href="https://github.com/Arthurandrealmeida"><img src="https://github.com/Arthurandrealmeida.png?size=100" width="80" height="80" alt="Arthurandrealmeida" title="Arthurandrealmeida" /></a>
  <a href="https://github.com/Erikkaso"><img src="https://github.com/Erikkaso.png?size=100" width="80" height="80" alt="Erikkaso" title="Erikkaso" /></a>
  <a href="https://github.com/GustavoAlmeidaDoNascimento"><img src="https://github.com/GustavoAlmeidaDoNascimento.png?size=100" width="80" height="80" alt="GustavoAlmeidaDoNascimento" title="GustavoAlmeidaDoNascimento" /></a>
  <a href="https://github.com/chintanparmar011"><img src="https://github.com/chintanparmar011.png?size=100" width="80" height="80" alt="chintanparmar011" title="chintanparmar011" /></a>
  <a href="https://github.com/jo20132012"><img src="https://github.com/jo20132012.png?size=100" width="80" height="80" alt="jo20132012" title="jo20132012" /></a>
  <a href="https://github.com/AshSgDe29071999"><img src="https://github.com/AshSgDe29071999.png?size=100" width="80" height="80" alt="AshSgDe29071999" title="AshSgDe29071999" /></a>
  <a href="https://github.com/sthevan027"><img src="https://github.com/sthevan027.png?size=100" width="80" height="80" alt="sthevan027" title="sthevan027" /></a>
  <a href="https://github.com/rlevidev"><img src="https://github.com/rlevidev.png?size=100" width="80" height="80" alt="rlevidev" title="rlevidev" /></a>
  <a href="https://github.com/mapsiva"><img src="https://github.com/mapsiva.png?size=100" width="80" height="80" alt="mapsiva" title="mapsiva" /></a>
  <a href="https://github.com/moisesz10"><img src="https://github.com/moisesz10.png?size=100" width="80" height="80" alt="moisesz10" title="moisesz10" /></a>
  <a href="https://github.com/verdejodev"><img src="https://github.com/verdejodev.png?size=100" width="80" height="80" alt="verdejodev" title="verdejodev" /></a>
  <a href="https://github.com/diegoliveiraa"><img src="https://github.com/diegoliveiraa.png?size=100" width="80" height="80" alt="diegoliveiraa" title="diegoliveiraa" /></a>
  <a href="https://github.com/aryansk"><img src="https://github.com/aryansk.png?size=100" width="80" height="80" alt="aryansk" title="aryansk" /></a>
  <a href="https://github.com/beb0pp"><img src="https://github.com/beb0pp.png?size=100" width="80" height="80" alt="beb0pp" title="beb0pp" /></a>
  <a href="https://github.com/davidwallaci"><img src="https://github.com/davidwallaci.png?size=100" width="80" height="80" alt="davidwallaci" title="davidwallaci" /></a>
  <a href="https://github.com/dudukings1"><img src="https://github.com/dudukings1.png?size=100" width="80" height="80" alt="dudukings1" title="dudukings1" /></a>
  <a href="https://github.com/eudehh"><img src="https://github.com/eudehh.png?size=100" width="80" height="80" alt="eudehh" title="eudehh" /></a>
  <a href="https://github.com/feejunior"><img src="https://github.com/feejunior.png?size=100" width="80" height="80" alt="feejunior" title="feejunior" /></a>
  <a href="https://github.com/fernando-c-lima"><img src="https://github.com/fernando-c-lima.png?size=100" width="80" height="80" alt="fernando-c-lima" title="fernando-c-lima" /></a>
  <a href="https://github.com/hgshreyas"><img src="https://github.com/hgshreyas.png?size=100" width="80" height="80" alt="hgshreyas" title="hgshreyas" /></a>
  <a href="https://github.com/lb1192176991-lab"><img src="https://github.com/lb1192176991-lab.png?size=100" width="80" height="80" alt="lb1192176991-lab" title="lb1192176991-lab" /></a>
  <a href="https://github.com/lucianoschirmer"><img src="https://github.com/lucianoschirmer.png?size=100" width="80" height="80" alt="lucianoschirmer" title="lucianoschirmer" /></a>
  <a href="https://github.com/valencestoredigital-design"><img src="https://github.com/valencestoredigital-design.png?size=100" width="80" height="80" alt="valencestoredigital-design" title="valencestoredigital-design" /></a>
  <a href="https://github.com/rad4manthys"><img src="https://github.com/rad4manthys.png?size=100" width="80" height="80" alt="rad4manthys" title="rad4manthys" /></a>
  <a href="https://github.com/utsxvrai"><img src="https://github.com/utsxvrai.png?size=100" width="80" height="80" alt="utsxvrai" title="utsxvrai" /></a>
  <a href="https://github.com/VicktorMS"><img src="https://github.com/VicktorMS.png?size=100" width="80" height="80" alt="VicktorMS" title="VicktorMS" /></a>
  <a href="https://github.com/tomatotomata"><img src="https://github.com/tomatotomata.png?size=100" width="80" height="80" alt="tomatotomata" title="tomatotomata" /></a>
  <a href="https://github.com/ThiagoSales17"><img src="https://github.com/ThiagoSales17.png?size=100" width="80" height="80" alt="ThiagoSales17" title="ThiagoSales17" /></a>
  <a href="https://github.com/opedrooz"><img src="https://github.com/opedrooz.png?size=100" width="80" height="80" alt="opedrooz" title="opedrooz" /></a>
  <a href="https://github.com/Noggurix"><img src="https://github.com/Noggurix.png?size=100" width="80" height="80" alt="Noggurix" title="Noggurix" /></a>
  <a href="https://github.com/devmatheusmota"><img src="https://github.com/devmatheusmota.png?size=100" width="80" height="80" alt="devmatheusmota" title="devmatheusmota" /></a>
  <a href="https://github.com/AjudanteMaciel"><img src="https://github.com/AjudanteMaciel.png?size=100" width="80" height="80" alt="AjudanteMaciel" title="AjudanteMaciel" /></a>
  <a href="https://github.com/Laiirton"><img src="https://github.com/Laiirton.png?size=100" width="80" height="80" alt="Laiirton" title="Laiirton" /></a>
  <a href="https://github.com/JohnPss"><img src="https://github.com/JohnPss.png?size=100" width="80" height="80" alt="JohnPss" title="JohnPss" /></a>
  <a href="https://github.com/GabrielKLopes"><img src="https://github.com/GabrielKLopes.png?size=100" width="80" height="80" alt="GabrielKLopes" title="GabrielKLopes" /></a>
  <a href="https://github.com/floze-the-genius"><img src="https://github.com/floze-the-genius.png?size=100" width="80" height="80" alt="floze-the-genius" title="floze-the-genius" /></a>
  <a href="https://github.com/BrunoSSantana"><img src="https://github.com/BrunoSSantana.png?size=100" width="80" height="80" alt="BrunoSSantana" title="BrunoSSantana" /></a>
  <a href="https://github.com/sousaakira"><img src="https://github.com/sousaakira.png?size=100" width="80" height="80" alt="sousaakira" title="sousaakira" /></a>
  <a href="https://github.com/AFSFerreira"><img src="https://github.com/AFSFerreira.png?size=100" width="80" height="80" alt="AFSFerreira" title="AFSFerreira" /></a>
  <!-- contributors:end -->
</p>

## License

**AGPL-3.0-or-later**. If you distribute a modified version, or offer it over a network, you must
provide its source under the same license. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).

Official hosted services may be proprietary and offered separately. The license does not cover the
**Alethe** name, logo, or icon: modified builds need their own branding, and commercial use of the
brand requires written permission from Kauã Miguel. See [`TRADEMARK.md`](TRADEMARK.md).
