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

## Alternatives rejected

- **Edit `opencode.json`.** It belongs to the person, may be JSONC, which Alethe does not rewrite,
  and undoing an edit is harder than deleting a file.
- **Let the plugin send the source.** Any plugin with that permission could run code in OpenCode.
- **`opencode plugin add`.** Needs the network and a shell, and changes `opencode.json`.
- **Treat a long wait as a failure in the orchestrator.** It would only report the problem, and would
  not help someone using OpenCode without a planner.

## Consequences

- A fix in the OpenCode side ships with Alethe, not with Freeway. The model list does not: it is data
  in the Freeway repository.
- OpenCode 1 is refused, because its plugins have another format.
- A `model` in the person's `opencode.json` wins over Freeway. The panel says so.
- Paid models are never replaced: the failure hook ignores every model that is not free.
- Uninstalling Freeway while it is on leaves the file. It names itself in its first lines and can be
  deleted by hand.
