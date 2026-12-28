---
name: orchestrate
description: Split a task between the agents Alethe can run (Codex, Claude, OpenCode, Antigravity) and bring back one result.
argument-hint: "[task]"
disable-model-invocation: true
---

The person typed `/alethe:orchestrate`, so they already said yes to using other agents: do not ask
whether to orchestrate.

Their request: $ARGUMENTS

If the request is empty, orchestrate the task this conversation is about. If there is none, ask
what they want done and stop there.

1. Look before you split. Call `alethe_status`: it lists the workers, the person's roles and how
   much quota is left. If you have no `alethe_*` tools, say that Agent orchestration is off, or that
   this session was opened before it was turned on (Alethe, Preferences, Features), and stop.
2. Read enough of the project to split the work into independent units. If it does not split, say
   so in one sentence and do it yourself.
3. Decide who takes each unit, in this order: the agents the person named (`agy` is Antigravity),
   their roles and routing rules, then the agents available. Without a name or a rule, spread the
   units instead of giving them all to one agent, keep the hardest ones on the agent you trust
   most with them, and prefer whoever has quota left.
4. Tell the person the split in a short list, one line per unit with its agent, and start without
   waiting for an answer.
5. Call `alethe_delegate` once per agent, with every unit of that agent in the same call and the
   same `label` in all of them. Make each task self-contained. Set `isolate` when two units could
   touch the same files.
6. Collect with `alethe_check` until every worker settles. Read what they changed, check that the
   pieces work together, and send a worker back with `alethe_send` when its part is not right.
7. Release the workers and report one result: what was done, by which agent, and what is left.
