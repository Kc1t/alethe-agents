# ADR 016: The OpenCode chat speaks ACP and asks through a guard of its own

Status: Proposed. Date: 2026-12-29.

## Context

The chat ran Claude Code and Codex, each over its own JSON protocol on stdin and stdout. OpenCode
offers three ways in: `opencode run --format json`, which takes one prompt and cannot ask anything;
an HTTP server; and `opencode acp`, the Agent Client Protocol, JSON-RPC with one message per line.

OpenCode allows every action unless the person's rules say otherwise, so a chat on it would edit
files and run commands with nobody asked. A free model may also be replaced in the middle of a turn,
and nothing on screen said which one was answering.

## Decision

The chat runs `opencode acp`, with the same process handling as the other two. The protocol lives in
`chatStore.acp.ts`, and `chatStream.acp.ts` turns its updates into the blocks of the thread.

The permissions are guarded inside OpenCode, by the bridge plugin that Alethe already installs. In a
chat it turns "allow" into "ask" for everything but reading, and the chat answers by itself what the
permission mode covers. Rules that deny run before the plugin, so nothing is loosened. The plugin
also adds a command, `alethe-guard`, and the chat sends no prompt until it sees that command: a
plugin that did not load fails closed. Full access skips the wait, because it answers yes anyway.
When the command goes away later, because the file was removed or replaced, the chat stops the
running turn and waits for it again before the next one.

Accept edits answers yes only when the core finds every file inside the project on disk, with the
links followed (`chat/inside.rs`). `.git`, `.opencode`, `opencode.json` and OpenCode's own settings
folder always ask: OpenCode loads a plugin written there into the open session, and that plugin
could remove the guard. What the core cannot tell also asks.

The model comes from the session's own option updates in the chat. `opencode run` does not print it,
so for workers the bridge writes it to a file of that run, and the orchestrator reads the file.

With Freeway on, a chat that picked no model follows the panel: before each message the chat reads
what the panel is on and asks OpenCode for it, again when what is in the combo changed. An OpenCode
that is running loads the file of Freeway again by itself, so a new combo needs no new process.

The thread draws a combo like an orchestration, with one line per model. It takes the ones that
failed from the session, and the ones it skipped and the ones still in line from the combo and the
state of Freeway.

A chat can hand work to other agents, like the ones of Claude Code and Codex. With orchestration on,
the chat gives OpenCode the path of the file that has the address and the token of Alethe's tools,
the same one Claude Code takes, in `ALETHE_MCP_CONFIG`. The bridge plugin adds that server to the
running process and to nothing else: `opencode.json` stays as it is, and an OpenCode outside the chat
does not see it. The tools go through the guard like every other one, so the person is asked. Only the
offer of a side chat is answered at once, because its card already is a question.

## Alternatives rejected

- **Permissions through `OPENCODE_CONFIG_CONTENT`.** Tested: it turns a rule that denies in the
  person's `opencode.json` into a question.
- **The HTTP server.** Needs a port and a password, and events would have to be matched to chats.
- **Trust the plugin to be there.** An error while it loads leaves OpenCode allowing everything, in
  silence. It happened during development.

## Consequences

- Model, effort and permission mode change without starting the process again.
- "Always allow" is saved by OpenCode for the project, not for the chat. The button says so.
- A refusal ends the turn, so the reason typed with it goes as the next message.
- The protocol cannot take a session back to an earlier message: the chat does not offer it.
- What OpenCode writes outside a turn is not shown, but a subagent left in the background can still
  ask, and its question stays until it is answered or the process ends.
- The files are looked up before OpenCode edits them. A link created in between, or a hard link, is
  not noticed.
- In a terminal OpenCode is not a planner. All its terminals share one process in the background,
  which cannot tell from which of them a call came.
- With orchestration on, every message carries the tools of Alethe, which a model with a small context
  feels.
