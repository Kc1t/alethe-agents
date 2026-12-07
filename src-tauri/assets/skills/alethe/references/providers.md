# Provider adapters

Read this reference when choosing a provider, resuming a worker, or defining a custom adapter. The
runner uses argument arrays. An unreadable `.cmd` shim runs through `cmd.exe` only under the
argument restrictions in the Windows section below.

## Built-in adapters

| Provider | Executable | Read-only | Write | Resume | Structured result |
|---|---|---:|---:|---:|---:|
| Codex | `codex` | sandbox `read-only` | sandbox `workspace-write` | `codex exec resume` | JSONL events + final message |
| Claude Code | `claude` | permission mode `plan` | `acceptEdits` | `--resume` | stream JSON |
| Agy / Antigravity | `agy` | mode `plan`, in a checked worktree (see below) | `accept-edits` | `--conversation` | JSON result |
| Kimi Code | `kimi` | none (see below) | prompt mode | `--session` | stream JSON |
| OpenCode | `opencode` | editors denied, in a checked worktree (see below) | `run --standalone` with permission rules | `--session` | JSON events |
| Copilot CLI | `copilot` | `write` denied, in a checked worktree (see below) | `write` and `shell` allowed | `--resume` | JSON events |

`antigravity` is accepted as an alias for `agy` in plans.

Use `provider: auto` for a new worker with no provider-specific model, effort, or session. The
runner selects the first installed provider in the saved `providerOrder` that is not listed in
`conserveProviders` and can run the worker: read-only work goes only to Codex or Claude. Explicit providers
are switched only when `providerSwitch` is `automatic`; otherwise they are honored or validation
asks for a decision.

The runner probes optional flags from local help where needed. CLI behavior changes over time, so
unreadable Claude/Codex safety help refuses the worker (retry or repair the CLI). Readable help
without an optional flag keeps compatibility. Claude uses `--setting-sources user` when available
to exclude repository settings, hooks and allow rules. In `plan` mode Claude Code bills the
`haiku` alias as Sonnet, so read-only Haiku workers run with `dontAsk` and `--tools Read,Grep,Glob` instead (no
shell); a CLI without `--tools` refuses them. With `mcp: true` they stay in plan mode, because `--tools` does not
limit MCP tools, and `dry-run` warns about the alias. Check the generated `stderr.log` and `outcome.json` rather than treating process exit alone as
success.

The equivalent new-session command shapes are:

```text
codex --disable multi_agent exec --sandbox read-only|workspace-write --json --output-last-message <result> --cd <cwd> --config mcp_servers={} -
claude --print --output-format stream-json --verbose --permission-mode plan|acceptEdits --disallowedTools Agent,Workflow [Bash(<cmd>:*)...] [--allowedTools Bash] --strict-mcp-config [--max-budget-usd <cap>]
agy --output-format json --mode plan|accept-edits --print-timeout <seconds>s --add-dir <cwd> [--settings <session file>] --print=<task>
kimi --output-format stream-json --prompt=<task>
opencode run --standalone --format json --archived [--model <provider/model>[#<effort>]] <task>
copilot --output-format json --no-ask-user --no-auto-update --excluded-tools task ... --disable-builtin-mcps --allow-tool write shell|--deny-tool write [--deny-tool shell(<cmd>)...] --prompt=<task>
```

Codex and Claude receive the task through standard input. Agy and Kimi require it attached to the
prompt flag: Agy's `--print` otherwise swallows the next flag as the prompt and ignores the real
one. OpenCode takes it as the last argument and Copilot as `--prompt=<task>`. Because the prompt is an argument for them, validation refuses a task longer than about 30,000
characters on Windows or 100,000 elsewhere. Keep stdout and stderr in separate files and enforce an
external deadline even when a provider also offers its own timeout.

## What the runner turns off

- **Subagents.** Codex workers run with its `multi_agent` features disabled and Claude workers with
  the `Agent` and `Workflow` tools denied when the installed CLIs advertise those flags. Isolated
  Kimi workers get deny rules for `Agent` and `AgentSwarm` OpenCode workers a `task` deny rule and
  Copilot workers run without their `task` and agent tools (below). Agy, other Kimi and custom
  workers rely on the worker contract. Every worker also runs with `ALETHE_ORCHESTRATE_WORKER=1`,
  and `run` refuses to start inside a worker.
- **MCP servers.** Codex gets an empty `mcp_servers` table and Claude `--strict-mcp-config`, so
  workers skip the startup time and the tool definitions of every server the user configured. In
  one check, a one-line Claude haiku answer took about half the tokens this way. Set `mcp: true` on
  a worker whose brief needs a server.
- **Overspending.** When the installed CLI supports `--max-budget-usd`, a Claude worker gets the
  reported-cost budget left for it through that flag and stops after the call that crosses it.
  Without that flag, the runner's reported-cost gate can only prevent later workers from starting.

Claude `acceptEdits` does not approve every shell command. The runner requests non-interactive
permission handling when the installed CLI supports it, so a command that would prompt is denied.
A Claude write worker therefore gets `--allowedTools Bash` (Bash and PowerShell on Windows), and
Agy gets a session-only `--settings` file that allows every command in write mode; both also get
the denied commands below. Read-only workers get no shell allow. A denied command shows up as
`permissionDenials` in `outcome.json` for Claude, Copilot and adapters, and the report warns
that the worker's checks may not have run. Agy's JSON result carries no denials, so read its answer.

## Denied commands

One list of shell commands is denied to every worker, each provider in its own rule syntax: Claude
`--disallowedTools Bash(<cmd>:*)` (and `PowerShell(<cmd>:*)` on Windows), Agy `permissions.deny`
`command(<cmd>)` in its session settings, Copilot `--deny-tool shell(<cmd>)`, and an adapter through its
`denyArgs` template. Deny rules
win over allows. An isolated Kimi worker gets them as rules in its worktree and an OpenCode worker
in its session configuration (below). Codex relies on
its sandbox instead. The default list depends on the platform: Unix gets `sudo`, `su`, `doas`, `rm`,
`dd`, `shred`, `chown`, `shutdown`, `reboot`, `poweroff` and `git push/commit/reset/checkout/clean`;
Linux adds `pkexec`, `mkfs` and `systemctl`; macOS adds `diskutil` and `launchctl`; Windows adds
`Remove-Item`, `ri`, `del`, `erase`, `rd`, `rmdir`, `format`, `Format-Volume`, `diskpart`,
`Stop-Computer`, `Restart-Computer`, `takeown` and `icacls`; other platforms get the Unix list.
`trust.deniedCommands` in the saved policy replaces it. Rules match the command name, so a denied
command run from a Makefile or a script still runs.

Kimi's prompt mode always runs in Kimi's auto permission mode, which approves every tool, and it
refuses `--plan`, `--yolo` and `--auto` together with `--prompt`. Its one brake is deny rules, which
Kimi checks before that approval. For an isolated Kimi worker the runner writes them to
`.kimi-code/local.toml` in the worktree, never in the lead checkout, and sets
`KIMI_CODE_TRUST_WORKSPACE=true` so Kimi loads them: the subagent tools `Agent` and `AgentSwarm`,
the editors `Edit` and `Write` for a read-only worker, and each denied command as `Bash(<glob>)`
rules matching it alone, with arguments and after `;`, `&` or `|`. A worktree that already has a
`local.toml` keeps it and gets no rules. That file stays out of the worker's diff, `status.txt` and
read-only check, and a denied call shows up in `permissionDenials`. A Kimi worker without
`isolate: true` gets no rules. Kimi has no read-only mode, so a `mode: read-only` worker still runs
in a disposable worktree and is checked with git status afterwards, as below for custom CLIs; its
shell can still write. Prefer Codex or Claude for read-only work.

Agy's `plan` mode does not stop its file editor: a read-only Agy worker has written a file in the
lead checkout. The runner therefore treats Agy like Kimi and custom CLIs for read-only work: it runs
in a disposable worktree and is checked with git status afterwards (`verifyReadOnly`). Agy read-only
reviewers cannot run shell commands: give them the diff as a file to read. The
runner keeps slash expansion enabled in plan mode because agy 1.4.9 ignores `--mode plan` without
it. Denied actions appear as `permissionDenials`; an empty denied response is a permission failure.

OpenCode workers run `opencode run --standalone`, and the runner passes them a session-only
configuration through `OPENCODE_CONFIG_CONTENT`, which OpenCode merges with the user's own
configuration and login. It allows every shell command except the denied ones (`permission.bash`,
each as `<cmd>` and `<cmd> *`), denies `external_directory` so the editors cannot write outside the
cwd, and denies `task` so the worker cannot start subagents; a read-only worker also gets `edit`
denied, which removes OpenCode's write and edit tools. `--standalone` is required: a running
OpenCode background service ignores that configuration. Its shell can still write outside the cwd,
so a read-only worker runs in a disposable worktree and is checked with git status afterwards, as
for Agy. The effort goes into the model as OpenCode's `#<variant>` suffix, so an effort without a
model becomes an effort decision. Denied calls appear as `permissionDenials`, and each `step_finish` event's tokens
and cost are summed into the worker's metrics.

Copilot workers run in `-p` mode, where a tool request that would prompt is denied. Write workers
get `--allow-tool write shell`, read-only workers `--deny-tool write` and no shell allow, and both
get the denied commands as `--deny-tool shell(<cmd>)`, which wins over every allow, even inside
`&&`. `--excluded-tools` hides `task`, the agent tools and the dynamic workflow tools from the model,
so it cannot start subagents. Copilot's editor stays in the cwd and the temp directory; its shell
can still write elsewhere, so a read-only worker runs in a disposable worktree and is checked with
git status afterwards. Denied calls appear as `permissionDenials`. Copilot reports no tokens: the
metrics carry `premiumRequests` instead.
Use Codex or Claude when a read-only unit needs shell commands.

## Windows

npm installs CLIs such as `codex`, `claude`, `kimi` and `gemini` as `.cmd` shims. cmd.exe re-parses
every argument of a batch file: it cuts an argument at its first newline and runs whatever follows
an unbalanced quote. The runner reads npm's shim and launches its real target directly, either
`node <script>` or the native executable, and `probe` shows that as `launch`. A batch file it cannot
read runs through `cmd.exe` only when no argument holds a newline, a quote, `&`, `|`, `<`, `>`,
`^`, `%` or `!`. Otherwise it is refused; point the worker at the real executable instead.

## Resuming

Copy a successful worker's `sessionId` into a later worker's `resume` field. Keep the provider the
same. Codex resumes with the sandbox of the new worker's mode and its effort; Claude, Agy, Kimi,
OpenCode and Copilot keep the settings of the original session. Claude streams its events, so a Claude worker that timed
out or went quiet still leaves its session id for runner strategy `rescue`.

Resume only a closely related follow-up. If no session ID was emitted, create a new worker with a
compact handoff instead.

How providers behave when a session cannot be resumed (measured 2026-11-04):

- Claude: an unknown session id fails in about 2 seconds with a failed worker and no cost.
- Agy: an unknown session id is not an error for the CLI. It starts a new session with a different id and
  does the task with only the resume brief. The runner compares the returned `sessionId` with the one sent
  (Claude and Agy keep it on a real resume) and fails the worker with `failureKind: session_not_found` and
  no handoff status, so it never ends as `DONE`. Its spend is still reported.
- `resume` cannot be combined with `isolate`. To continue an isolated writer, set `cwd` to its worktree
  and `isolate: false`; the worktree survives `NEEDS_CONTEXT`. A removed worktree is refused before the
  worker starts (`cwd is not a directory`).
- Read-only Agy, Kimi, OpenCode and Copilot workers always run in a disposable worktree, so they cannot be
  resumed; launch a new worker with a compact handoff.

Claude's `total_cost_usd` and Agy's token usage of a resumed worker are running totals for the whole
conversation, so `report` shows the increment over the earlier turns of the same session and the
budgets (`maxReportedCostUsd`, `maxReportedTokens`) count only what the resumed worker added. When the earlier
turns are not in the report, the worker is marked `incremental: "unconfirmed"`. Claude token counts and the
cost of other providers are not adjusted.

## Custom CLIs

Use `provider: "custom"` with:

- `command`: executable name or explicit executable path
- `args`: argument array; `{cwd}` and `{result}` placeholders are replaced without shell expansion
- `promptTransport`: `stdin` or `argument`
- `outputFormat`: `text`, `json`, or `jsonl`

Custom adapters cannot enforce read-only. A `mode: read-only` custom or Kimi worker runs in a
disposable worktree (`isolate` is set for it), and after it ends the runner checks with git status
that nothing changed there: any change sets `readOnlyViolation` and lists `touchedFiles`, and
`checkoutGuard` covers writes that escaped to the source checkout. The lead still checks both with
`git status` and `git diff` before using the answer. Prefer a built-in read-only provider when one
has room. Enforce
provider-specific restrictions in arguments; custom adapters do not claim resume, token or quota support.
Onboarding records each checked adapter in the playbooks file under `adapters`. Name that adapter
as the worker's provider, such as `provider: "kiro"`, and the runner builds the custom worker
from the entry: `command`, `args`, `promptTransport` and `outputFormat` come from it and may not be
set on the worker, the tier's model and effort go through `modelFlag` and `effortFlag`, and
`denyArgs` repeats once per denied command with `{command}` replaced, all after `args`. With
`promptFlag`, such as `-p`, the runner adds that flag last, right before the prompt;
without it, a last argument that is a flag is taken to be the prompt flag and they go before it. A model
without its flag is refused. An effort without its flag, or one the model's `efforts` list in
`models` leaves out, becomes a decision in `dry-run` that `run` refuses until the user chooses
(see Effort decisions in SKILL.md). Use `provider: "custom"` only for a CLI with no entry.

Custom adapters, Kimi, Agy, OpenCode, Copilot and Claude are not confined to their cwd, so they can write outside
their worktree: their shell commands can reach any path, Claude's included, since its write workers
get Bash to run their own checks. Only Codex is confined, by its sandbox. When they run with `isolate: true`, `run` snapshots each source checkout and its
submodules before and after the wave and reports the difference as `checkoutGuard`; the lead
still checks with `git status` and `git diff`. A writer on one of them without `isolate: true`
writes straight into the checkout, so `validate` and `dry-run` warn about it.

Give a custom CLI the narrowest tool permission that still lets it write, such as Kiro's
`--trust-tools=fs_read,fs_write`. Known unsafe flags, including
ones that approve every tool such as `--trust-all-tools`, `--allow-all-tools` and `--yolo`, are
rejected unless both plan `allowUnsafe: true` and saved policy `trust.allowUnsafe: true` are set.
Only the user can authorize the policy exception; the plan cannot grant it. Checks include
flag/value pairs, `--flag=value`, config overrides and substituted arguments.

## Unsupported MCP features

Plain CLI workers do not appear on Alethe's orchestration board. The runner cannot provide live
mid-turn steering or approval dialogs. Claude and Codex quota readings are available through
`usage` without MCP; other readings still need Alethe or the user as [playbooks.md](playbooks.md)
describes. Use the `alethe_*` MCP tools when board or steering capabilities matter.
