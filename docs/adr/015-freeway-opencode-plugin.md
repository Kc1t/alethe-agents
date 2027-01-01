# ADR 015: The core owns the OpenCode code that Freeway turns on

Status: Proposed. Date: 2026-12-29.

## Context

Freeway lets a person use free models in OpenCode with one click. OpenCode reads its settings from
its own folder, and a plugin of Alethe cannot write files. OpenCode also waits up to 15 minutes when
a free quota ends, which on the board looks like a worker that is still running.

## Decision

`agents/opencode_freeway.rs` writes one global OpenCode plugin file, next to the status bridge that
Alethe already installs there. The source is an asset of the app. Freeway sends only data: the combos,
which one is in use and a model picked by hand, each checked against a strict pattern and written as
JSON.

A combo is a list of models in order, which may be the only ones allowed. The file adds each combo to
OpenCode as a model of a provider named `freeway`. Everything that takes a model takes a combo that
way, with nothing new to learn: the menu of OpenCode, `--model freeway/<id>`, a session over ACP, an
agent. That provider answers nothing. A session on a combo moves to the first model of its list that
is not paused before it asks anything, and OpenCode always knows the real model, its limits and its
price. The session remembers its combo until the person picks another model, and its subagents keep to
the same list. A combo may name a model whose source has no key yet: OpenCode does not offer it, so
the file never picks it, and it takes its place in the order once the key is there. Past its list, a
combo that may leave it goes on with the models that did well in tests, and only then with the other
free ones.

That file adds the free models, sets the default one and handles failures through OpenCode's own
hooks. Moving to another model happens inside the running session, so no worker has to be restarted.

The agents that hand work to OpenCode are told what it runs on. `agents/opencode_freeway_report.rs`
reads the same file and the same state each time, and `alethe_status` has the combo in use, the model
each combo is on and what is paused. `alethe_delegate` refuses a model that is known to have no tools
before a worker starts on it. The instructions of a planner name the combos by their id only: a combo
can come from someone else, and its name is free text.

Some failures come without an error, too late, or blame the wrong side. The file handles them itself:

- A silent model. OpenCode waits five minutes for an answer to start, ten for some models, and
  fifteen between two pieces. For Zen and Kilo without an account both limits are two minutes, and
  the first time one runs out the task moves on. On NVIDIA a model has one minute to start: its queue
  says nothing, the models that work start in seconds, and most of the ones that took longer were
  still silent when OpenCode gave up on them. A slow model can lose its turn that way, but the next
  one is quicker than the wait. A limit the person wrote in `opencode.json` goes first, and every
  other provider keeps those of OpenCode: a FreeLLMAPI that tries several models can take longer and
  still answer. The state file has the limits, so the chat can count down to the change.
- A limit of the combo's own, from five seconds to ten minutes. OpenCode has one limit for a whole
  provider, so the file sets it again right before each request, in `experimental.model.resolve`: two
  conversations on two combos each keep to their own, and a paid model gets back the one it had. Kilo
  and OpenRouter open an answer at once and then only say that they are working on it, so the file
  waits for the first real piece.
- A model that cannot call tools, which leaves it nothing to do in OpenCode. A combo skips the ones
  whose provider says so. One that turns the tools down is left out for a day, and one that writes its
  call as text for ten minutes, because it may get it right next time. The state file has all of them,
  so the panel and the chat can say why a model was skipped.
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

Some free sources are not in the catalogue of OpenCode. The file adds them as providers, with a place
for a key, and OpenCode keeps each one off until that key is there. Their addresses and models are
written in the file and not in the list that Freeway downloads: the key goes to that address, so a
change in the list must not be able to send it somewhere else. If OpenCode comes to know one of them,
or the person has it in `opencode.json`, theirs is used.

A new key lifts the pauses of its source, because what stopped the old one says nothing about it. A
key without credit pauses a model for an hour, like a spent quota, and not for six, like a refused
key: some sources start a key at zero until the person moves credit to it.

OpenCode names a conversation with a small model of the same provider. On OpenRouter that one is
paid, so an account with credit would pay for the name of a free conversation. The file gives the
name to the model of the conversation, in `experimental.model.resolve`, unless the person chose a
model for titles or the conversation is on a paid one.

Requesty takes a model named without its provider to any server that has it, and some of those
charge. The file has the provider that serves each free model for nothing and sends the full name,
so a request cannot land on a paid one. Every other model of Requesty counts as paid, whatever price
its list gives.

OpenCode turns on every provider that `opencode.json` names, with a key or not. Freeway counts one
that needs a key only when it has one, there or in the store of OpenCode: without it the panel asks
for the key, and no task starts on a request that can only be refused.

## Alternatives rejected

- **Answer for the combos with a local proxy.** One more process to keep alive, and OpenCode would
  take every model for the same one.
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
- OpenCode 1 is refused, because its plugins have another format. The panel gets OpenCode 2 through
  `AgentInstallButton`, a component of the app: Freeway only says which agent, and the commands stay
  in the app's own list.
- `experimental.idle` may change in OpenCode. Without it dead answers end the task again; the rest
  keeps working. Without `experimental.model.resolve` a combo keeps to the limits of its providers,
  and the name of a conversation may go to a paid model again.
- A `model` in the person's `opencode.json` wins over Freeway. The panel says so.
- Paid models are never replaced: the failure hook ignores every model that is not free.
- Changing a combo rewrites the file, and OpenCode loads it again while it runs. A session on a combo
  that was deleted stays on the model it has and follows the active combo.
- Uninstalling Freeway while it is on leaves the file. It names itself in its first lines and can be
  deleted by hand.
