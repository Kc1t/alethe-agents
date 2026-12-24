<a id="readme-top"></a>

<br />
<div align="center">
  <a href="https://github.com/Kc1t/alethe-agents">
    <img src="./src/assets/theme-icons/elite-indigo.png" alt="Alethe Logo" width="160">
  </a>

  <h1 align="center">Alethe</h1>

  <p align="center">
    <b>多智能体编程工作区。</b>
    <br />
    在同一款本地优先的桌面应用里，并排运行 Claude Code、Codex、Copilot 以及你的 Shell。
    <br />
    <a href="./README.md">English</a> · <a href="./README.pt-BR.md">Português</a>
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
    <a href="https://github.com/Kc1t/alethe-agents/releases">下载</a>
    ·
    <a href="https://github.com/Kc1t/alethe-agents/issues/new?labels=bug">报告问题</a>
    ·
    <a href="https://github.com/Kc1t/alethe-agents/issues/new?labels=enhancement">功能建议</a>
    ·
    <a href="./SECURITY.md">安全</a>
    ·
    <a href="./docs/PRIVACY.md">隐私</a>
    ·
    <a href="#contributing">参与贡献</a>
  </p>
</div>

> **使用 Mac？** macOS 版 Alethe 是一个独立的原生 SwiftUI 应用：
> **[Kc1t/alethe-agents-mac](https://github.com/Kc1t/alethe-agents-mac)**。本仓库构建的是 Windows 与 Linux 版应用。

> [!IMPORTANT]
> Alethe 目前仍是早期公开发布版本：免费、开源、**本地优先**（local-first），但并非完全离线。「本地优先」描述的是工作区的保存位置，并不保证完全无网络：更新检查与提供商用量轮询默认开启，其他网络功能为可选或由你触发。手动的 GitHub Gist Sync 已经可用。详见
> [隐私与数据流说明](./docs/PRIVACY.md)。

<div align="center">
  <img src="./docs/assets/alethe-preview.gif" alt="Alethe 多智能体编程工作区预览" width="760">
</div>

> 本文为社区中文说明，内容对应英文 [README.md](./README.md)。若中英文不一致，以英文版为准。

## Alethe 是什么

单个终端里跑一个智能体很容易。但当三个仓库里有五个智能体同时干活时，普通终端标签页就不够用了：会话容易丢，MCP 服务在智能体之间不同步，也没人清楚谁在做什么、在哪里做。

**Alethe 就是为这种情况打造的桌面工作区。** 每个智能体都在真实的 PTY 里运行，嵌在已保存的项目布局中，各自保留会话与历史；你调整界面时它们也不会中断。基于 Tauri、Rust、React 与 `xterm.js` 构建，支持 Windows 与 Linux。

<table>
  <tr>
    <td width="50%"><img src="./docs/screenshots/alethe-windows.png" alt="在 Windows 上运行的 Alethe" width="100%"></td>
    <td width="50%"><img src="./docs/screenshots/alethe-linux.png" alt="在 Linux 上运行的 Alethe" width="100%"></td>
  </tr>
  <tr>
    <td align="center">Windows</td>
    <td align="center">Linux</td>
  </tr>
</table>

## 智能体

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

Alethe 会找到你已安装的 CLI，也可以安装、更新或移除其他 CLI。插件还可以添加列表之外的智能体。[各智能体支持的功能](./docs/FEATURES.md#supported-agents)（英文）。

## 它能做什么

- **并行运行智能体。** 每个智能体都有自己的窗格或子标签页、工作目录与会话。关闭容器只会隐藏界面，进程继续运行。
- **会话可恢复。** Claude Code、Codex、Cursor 与 OpenCode 的会话可在崩溃或重启后恢复，并保留终端回滚内容。
- **对话交接。** 通过本地脱敏的上下文包，把 Claude Code 的对话交给 Codex，也可反向。脱敏是尽力而为，请先检查上下文包。
- **统一管理 MCP 与 skills。** 查看哪个智能体装了什么，并在智能体之间复制服务器。
- **Git 与 worktree。** 每个项目的状态、提交、分支与 diff，每个并行任务一个 worktree，并可通过本地 `gh` 审阅 Pull Request。
- **控制内存。** 标题栏显示内存占用；可禁用单个终端或挂起整个分组。
- **远程控制。** 在手机上跟进并回复智能体。默认关闭，在局域网上使用未加密的 HTTP/WebSocket，因此请仅在可信网络启用。新配置档默认为只读，需由你开启输入权限。
- **终端之外。** 文件、Markdown、diff、内嵌浏览器、待办、主题与隔离配置档，支持英文、葡萄牙语与中文。

完整列表见 [`docs/FEATURES.md`](./docs/FEATURES.md)（英文）。

## 插件

Todo List、Git Control 与 Theme Pack 随应用提供。其他插件，例如 [Jev](https://github.com/Kc1t/alethe-jev)（语音命令），可在 Alethe 内的插件目录中一键安装。插件会列出它能访问的内容，并在你启用之前保持关闭。

**[浏览插件](https://www.aletheagents.io/plugins)**（葡萄牙语） · **[制作并发布你自己的插件](./docs/PLUGINS.md)**（英文）

## 编排

与你对话的智能体可以带领其他智能体：它拆分任务，把每一部分交给更便宜的 Claude Code、Codex、Antigravity 或 Kimi 工作器，然后只读取结果。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/orchestration/how-it-works-dark.svg">
    <img src="./docs/assets/orchestration/how-it-works-light.svg" alt="你让智能体编排一次重构。主智能体选择 playbook、编写任务说明并运行一批工作器。工作器把结果写入文件，完整记录保留在磁盘上。主智能体只读取结果，检查并整合，再运行下一批，最后写出编排报告" width="900">
  </picture>
</p>

这就是 [`alethe`](https://github.com/Kc1t/alethe-orchestrate-skill) skill。可在 Skills 窗口安装，也可以不装应用，直接在 Claude Code、Codex 以及任何能读取 `SKILL.md` 的智能体中使用：

```sh
npx skills add Kc1t/alethe-orchestrate-skill
```

Playbook、模型切换与费用说明见 [`docs/ORCHESTRATION.md`](./docs/ORCHESTRATION.md)（英文）。

## 安装

从 [Releases](https://github.com/Kc1t/alethe-agents/releases) 下载安装包。macOS 请使用 [alethe-agents-mac](https://github.com/Kc1t/alethe-agents-mac)。

> [!WARNING]
> Windows 构建**尚未代码签名**，因此 Defender 可能把 `alethe.exe` 标为
> `Trojan:Win32/Bearfoos.A!ml` 并隔离。请确认下载来自官方 Releases 页面；不要对其他来源的文件绕过警告。

<details>
<summary>原因与恢复方法</summary>

<br>

`!ml` 后缀表示机器学习启发式，而非发布者签名；像派生子进程、创建 PTY 这类终端复用行为也可能触发误报。

恢复方式：**Windows 安全中心 → 病毒和威胁防护 → 保护历史记录 → 操作 → 还原**，然后为 `%LOCALAPPDATA%\Alethe` 添加排除项（若从源码构建，也可排除 `src-tauri/target`）。误报可向
[Microsoft Security Intelligence](https://www.microsoft.com/wdsi/filesubmission) 提交。

</details>

### 从源码运行

需要 Node.js 18+ 与稳定版 Rust；Windows 还需要 Visual Studio Build Tools，Linux 还需要 [Tauri 系统依赖](./CONTRIBUTING.md#prerequisites)。

```sh
git clone https://github.com/Kc1t/alethe-agents.git
cd alethe-agents
npm install
npm run app
```

<a id="contributing"></a>

## 参与贡献

欢迎贡献。[`CONTRIBUTING.md`](CONTRIBUTING.md) 介绍了环境搭建、项目结构与约定。

- 认领带 [`good first issue`](https://github.com/Kc1t/alethe-agents/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) 或 [`help wanted`](https://github.com/Kc1t/alethe-agents/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22) 标签的议题，并先留言声明。
- 用清晰的复现步骤报告 bug，或说明能改进的工作流来提功能建议。
- 在 Linux 上测试，它是测试最少的平台。
- 用 Alethe 做出了什么？把它加到 [`SHOWCASE.md`](SHOWCASE.md)。

较大改动请先开 issue。接下来的计划：Windows 发布签名、更广泛的 Linux 验证，以及官方托管同步。

## 视频

<table>
  <tr>
    <td width="33.33%"><a href="https://www.youtube.com/watch?v=8jvrucR7QCU&amp;t=54s"><img src="https://i.ytimg.com/vi/8jvrucR7QCU/hqdefault.jpg" alt="Stop Using One AI Agent at a Time: Orchestrate AI Agents" width="100%"></a></td>
    <td width="33.33%"><a href="https://www.youtube.com/watch?v=ujW-e6w3NQA"><img src="https://i.ytimg.com/vi/ujW-e6w3NQA/hqdefault.jpg" alt="How to Orchestrate AI Agents with a FREE Skill" width="100%"></a></td>
    <td width="33.33%"><a href="https://www.youtube.com/watch?v=reUN7CkMbgM&amp;t=100s"><img src="https://i.ytimg.com/vi/reUN7CkMbgM/hqdefault.jpg" alt="A Day in the Life of a Software Developer, Devlog 1" width="100%"></a></td>
  </tr>
  <tr>
    <td>Stop Using One AI Agent at a Time<br><sub>Kauã Miguel - Dev · 葡萄牙语</sub></td>
    <td>How to Orchestrate AI Agents with a FREE Skill<br><sub>Kauã Miguel - Dev · 葡萄牙语</sub></td>
    <td>A Day in the Life of a Software Developer<br><sub>Guilherme Dev · 葡萄牙语</sub></td>
  </tr>
</table>

在手机上使用远程控制：

https://github.com/user-attachments/assets/ae3aed75-2ead-43c4-a9ca-fd29d83b7e1d

贡献者名单见[英文 README](./README.md#contributors)，会自动更新。

## 许可证

**AGPL-3.0-or-later**。若你分发修改后的版本，或通过网络提供它，必须在相同许可证下提供其源代码。详见 [`LICENSE`](LICENSE) 与 [`NOTICE`](NOTICE)。

官方托管服务可能是专有的，并单独提供。许可证不涵盖 **Alethe** 的名称、徽标与图标：修改后的构建必须使用独立品牌，商业使用该品牌需事先获得 Kauã Miguel 的书面许可。详见 [`TRADEMARK.md`](TRADEMARK.md)。
