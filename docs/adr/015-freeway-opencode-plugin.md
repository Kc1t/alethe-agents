# ADR 015: The core owns the OpenCode code that Freeway turns on

Status: Proposed. Date: 2026-12-29.

## Context

Freeway lets a person use free models in OpenCode with one click. OpenCode reads its settings from
its own folder, and a plugin of Alethe cannot write files. OpenCode also waits up to 15 minutes when
a free quota ends, which on the board looks like a worker that is still running.

## Decision

`agents/opencode_freeway.rs` writes one global OpenCode plugin file, next to the status bridge that
Alethe already installs there. The source is an asset of the app. Freeway sends only data: the first
model, the order and private mode, each checked against a strict pattern and written as JSON.

That file adds the free models, sets the default one and handles failures through OpenCode's own
hooks. Moving to another model happens inside the running session, so no worker has to be restarted
and the orchestrator needed no change.

Some failures come without an error, too late, or blame the wrong side. The file handles them itself:

- A silent model. OpenCode waits up to ten minutes for a first byte and fifteen between two pieces;
  for Zen and Kilo without an account the limit is two minutes, and the first time it runs out the
  task moves on. Every other provider keeps OpenCode's limits: NVIDIA's queue and a FreeLLMAPI that
  tries several models can take longer and still answer.
- An empty answer, or a tool call written as text. OpenCode would end the task as done. The
  `experimental.idle` hook asks the next model to go on. Each dead answer pauses its model, so this
  ends when no model is left.
- A failure OpenCode no longer retries. It counts tries over all models, so the last ones would get
  a single one.
- No internet. Every model fails alike, so before blaming one the file checks that a gateway answers;
  if none does, OpenCode's own retries wait for the connection.
- An image in the conversation, which a model that only reads text would lose.

`freellmapi` is the one source without a price that counts as free: it is a router the person runs
and set up. Private mode leaves it out, because nobody knows where it sends a request.

A free key typed in the panel goes to OpenCode's own store (`agents/opencode_freeway_key.rs`):
`opencode auth import` reads it from stdin, so it is never in a command line, a log or a file of
Alethe. Only the sources of Freeway are accepted, each has one credential named after Alethe, and no
command reads a key back. NVIDIA is asked first whether the key works, with a request of one token.

## Alternatives rejected

- **Edit `opencode.json`.** It belongs to the person, may be JSONC, which Alethe does not rewrite,
  and undoing an edit is harder than deleting a file.
- **Let the plugin send the source.** Any plugin with that permission could run code in OpenCode.
- **Keep the keys in Alethe.** OpenCode would need them handed over at every start, also when it runs
  without Alethe, and they would exist twice.
- **`opencode plugin add`.** Needs the network and a shell, and changes `opencode.json`.
- **Treat a long wait as a failure in the orchestrator.** It would only report the problem, and would
  not help someone using OpenCode without a planner.

## Consequences

- A fix in the OpenCode side ships with Alethe, not with Freeway. The model list does not: it is data
  in the Freeway repository.
- OpenCode 1 is refused, because its plugins have another format.
- `experimental.idle` may change in OpenCode. Without it dead answers end the task again; the rest
  keeps working.
- A `model` in the person's `opencode.json` wins over Freeway. The panel says so.
- Paid models are never replaced: the failure hook ignores every model that is not free.
- Uninstalling Freeway while it is on leaves the file. It names itself in its first lines and can be
  deleted by hand.
