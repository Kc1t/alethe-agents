//! The MCP tool definitions.

use super::*;

pub(super) fn offer_chat_tool() -> Value {
    json!({
        "name": "alethe_offer_chat",
        "description": "Offer the person to continue a side topic in a new chat next to this one, so it does not fill this conversation's context. Alethe shows the offer in the chat with yes and no; on yes it opens a new chat in the same folder and sends your brief as its first message. Returns at once: carry on with your own work and do not wait for the answer.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "title": { "type": "string", "description": "A short name for the new chat, a few words." },
                "role": { "type": "string", "description": "What kind of agent the new chat is, in one or two lowercase words in the person's language (frontend, database, tests). Shown as: start a <role> agent in another chat." },
                "reason": { "type": "string", "description": "One sentence the person reads on why a separate chat is better." },
                "brief": { "type": "string", "description": "The new chat's first message: self-contained, with the goal, the decisions made so far, the files involved and what is still open. The new chat sees nothing else." },
                "agent": { "type": "string", "enum": ["claude", "codex", "opencode"], "description": "The agent for the new chat. Defaults to this chat's agent." }
            },
            "required": ["title", "brief"]
        }
    })
}

pub(super) fn shell_tools() -> Vec<Value> {
    vec![
        json!({
            "name": "alethe_open_shell",
            "description": "Start a long-running command (a dev server, docker compose up, a watcher, a long build) as a shell Alethe keeps running and shows the person on its board, where they can stop and restart it. Keep the command in the foreground: a detached one returns at once. If a shell with the same command and cwd is already running - for example because you reconnected and forgot about it - this adopts that shell as yours instead of starting a duplicate, and the result carries \"reused\": true. Returns a shellId for alethe_shell_output.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "command": { "type": "string", "description": "The command line, run by the system shell exactly as typed." },
                    "cwd": { "type": "string", "description": "Folder to run it in. Pass the project's folder; without it the shell starts in your terminal's folder." },
                    "name": { "type": "string", "description": "A short name the person will recognise on the board. Defaults to the command's first word." }
                },
                "required": ["command"]
            }
        }),
        json!({
            "name": "alethe_shell_output",
            "description": "Read what a shell printed last, with terminal escape codes removed, and whether it is still running or has exited, with its exit code.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "shellId": { "type": "string" },
                    "lines": { "type": "number", "description": "How many lines from the end, 40 by default, at most 200." }
                },
                "required": ["shellId"]
            }
        }),
    ]
}

pub fn tools() -> Value {
    json!([
        {
            "name": "alethe_delegate",
            "description": "Hand independent units of work to Codex, Claude, OpenCode or Antigravity workers that Alethe runs as separate processes. These are NOT your own subagents: they are a different agent on its own token budget, so their reading and writing costs you nothing but the task text. Prefer this over launching subagents of your own for the same work. They also outlive the turn, can be corrected mid-run with alethe_steer, and can each take an isolated git worktree. Returns job ids immediately; the workers run in parallel. Delegate when the work splits into units that each need their own reading and judgement, and there are at least two of them: one unit per area of the codebase, per service, per feature. Send every unit in ONE call so they run at the same time, and make each task self contained. Always say what the work is in kind, and set effortClass when you can tell how much thinking it needs. Name neither role nor model and Alethe picks the role from the person's routing rules - kind, effortClass and the live quotas decide; a role or model you name always wins over the rules. To run a worker phase of one of the person's playbooks (see alethe_playbooks), pass playbook and phase instead: the phase, its rules, your facts and the live quotas then pick agent, model, effort, readOnly and isolate, and the response says why. Do NOT delegate work that is uniform across its inputs, that one command or script does in a single pass, or that is quicker to finish than to describe.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "tasks": {
                        "type": "array",
                        "items": { "type": "string" },
                        "description": "One self contained instruction per worker."
                    },
                    "agent": {
                        "type": "string",
                        "enum": ["codex", "claude", "opencode", "antigravity"],
                        "description": "Which CLI runs the worker, among the ones installed: your instructions list them. Defaults to codex, or to an installed one without it. Antigravity is the CLI people call agy. Claude, OpenCode and Antigravity workers run without an approval channel (they bypass permissions) and report their diff when a turn ends, not live. Fitness is known for Codex and Claude only. Each vendor meters a different set of windows - Codex a 5 hour and a weekly one, Claude those two plus a separate weekly budget for Opus - so how much room one has left says nothing about the other. Do not reason about that from here: every response these tools return carries a fitness block with the current reading and names the side with room in headroom. Read it and prefer that side when one is running out."
                    },
                    "cwd": { "type": "string", "description": "Working directory. Defaults to your own terminal's folder; pass it when Alethe does not know that folder." },
                    "rules": {
                        "type": "string",
                        "description": "Name of the rule set this work belongs to (for example Backend or Frontend). The general rules always apply; this adds the ones for the area. Omit it when none fits. An unknown name is refused with the list of valid ones."
                    },
                    "label": { "type": "string", "description": "A short name for this batch, in the user's words - what it is for, not how it is done. It is how the person watching tells one round of delegation from another." },
                    "isolate": {
                        "type": "boolean",
                        "description": "Give each worker its own detached git worktree. Use it whenever two units could touch the same files; without it parallel workers share one directory and can overwrite each other. Requires a git repository. The worktree path comes back with the job and is left in place for review."
                    },
                    "askForApproval": {
                        "type": "boolean",
                        "description": "Make each worker stop and ask you before it reaches outside its own working directory - the network, another folder, anything the sandbox would otherwise refuse. Work inside the directory still proceeds on its own. Use it whenever the work touches a repository that matters. A worker that is asking shows up as blocked and is answered with alethe_answer. Not available for OpenCode and Antigravity workers."
                    },
                    "webSearch": {
                        "type": "boolean",
                        "description": "Give each worker a live web search tool, on top of its shell and files. Use it for research: real cases, current facts, sources you can cite - not for work confined to a repository, where it adds nothing."
                    },
                    "model": {
                        "type": "string",
                        "description": "The model each worker runs, as the chosen CLI names it (for example a Codex model for agent codex, a Claude model for agent claude, provider/model for agent opencode). Omit it to use the CLI's own default. Pick a different model when the unit needs one - such as an independent review by another model than the one that wrote the code."
                    },
                    "effort": {
                        "type": "string",
                        "description": "Reasoning effort. For Codex, one the model supports (commonly low, medium, high or xhigh); for Claude, low, medium, high, xhigh or max; for Antigravity, one the model supports (none, low, medium, high, xhigh or max). Not available for OpenCode, whose models carry it in their name. Omit it to keep the CLI's own setting."
                    },
                    "kind": {
                        "type": "string",
                        "enum": ["research", "code", "review", "command", "scrap", "docs"],
                        "description": "What the work is. Always set it: with no role and no model named, it is what Alethe's routing rules match on to pick the role."
                    },
                    "effortClass": {
                        "type": "string",
                        "enum": ["light", "standard", "deep"],
                        "description": "How much thinking the work needs, coarse: light, standard or deep. Routing rules can send deep work to stronger roles. Omit it when you cannot tell; rules that ask for an effort class then do not match."
                    },
                    "readOnly": {
                        "type": "boolean",
                        "description": "Start each Codex worker in a read-only sandbox: it can read files and run commands, but cannot write. Use it for reviews and audits that must not change anything. Cannot be combined with askForApproval. Codex workers only."
                    },
                    "timeoutSeconds": {
                        "type": "number",
                        "description": "Budget per worker before Alethe stops it, default 900 unless the person changed it in the Orchestration settings. The worker is told its budget when it starts, and a worker that is stopped still delivers what it had written. Pass 0 to let a worker run without a limit."
                    },
                    "role": {
                        "type": "string",
                        "description": "A role the person configured in Alethe's Orchestration settings, such as a reviewer. alethe_status lists the roles and what each one runs on; a row whose orchestrator is your own agent wins over the row with no orchestrator of the same name. The role sets agent, model, effort, readOnly and the time budget, so do not pass any of those with it. Prefer a role over spelling those out when one fits the work. Not with playbook."
                    },
                    "playbook": {
                        "type": "string",
                        "description": "The id of a playbook from alethe_playbooks whose worker phase this batch runs. It replaces the routing rules; agent, model, effort, readOnly or isolate you pass still win and are noted in the response's playbook.why."
                    },
                    "phase": {
                        "type": "string",
                        "description": "The phase of that playbook to run, required with playbook. A phase with who: lead is yours to do and is refused."
                    },
                    "facts": {
                        "type": "array",
                        "items": { "type": "string" },
                        "description": "Conditions from the phase's if and rules that you know hold, such as narrow, risky, checks-failed, checks-failed-twice, report-weak, conflict, stuck, no-pass, findings-left, budget-low or codex-spare. Every other condition counts as false unless kind, effortClass or the live quota makes it true."
                    }
                },
                "required": ["tasks"]
            }
        },
        {
            "name": "alethe_check",
            "description": "Collect what workers reported. With wait set it blocks until they settle, but never longer than 45 seconds: if it returns with workers still busy, call it again. Process every delivery it returns, then pass the ack it returned on your next call. A delivery you have not acknowledged comes back marked repeat, so nothing is lost when a response fails to reach you.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "wait": { "type": "boolean" },
                    "untilAllSettled": {
                        "type": "boolean",
                        "description": "Default true: block until every worker has settled, so you never report on a partial set. Set false only when you want to react to the first worker that finishes."
                    },
                    "timeoutMs": {
                        "type": "number",
                        "description": "How long to block, at most 45000. Longer values are cut to 45000."
                    },
                    "ack": {
                        "type": "number",
                        "description": "The ack from the last alethe_check response you received. Deliveries up to it are dropped; later ones come back again."
                    }
                }
            }
        },
        {
            "name": "alethe_guide",
            "description": "How to use and configure Alethe: its workspace model, how to open terminals and agents, the orchestration board, every Preferences page, shortcuts and where its data lives. Call it before answering the person's questions about Alethe itself.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "alethe_rules",
            "description": "The engineering rules Alethe applies here. Without a name it lists the sets; with one it returns that set's text. Read the set that matches before writing code yourself.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "Set name, for example Backend." }
                }
            }
        },
        {
            "name": "alethe_playbooks",
            "description": "The person's orchestration playbooks from Preferences > Playbooks. Without id: the active profile, the provider order, pickOrder (which playbook fits which kind of task, checked top to bottom) and every playbook with its phases. With id: that playbook with each worker phase resolved to the agent, model and effort it runs on, plus every phase's if, gate, with, after, then and rules, so you know which facts to pass to alethe_delegate.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string", "description": "A playbook id from the list, for example scout-then-build." }
                }
            }
        },
        {
            "name": "alethe_status",
            "description": "Your workers and shells without blocking: status, elapsed time, the last plan steps and token usage, with long texts trimmed. Lists the ones still active plus your most recent settled ones; omitted, omittedPlanners and omittedShells say how many were left out. opencode, when it is there, tells what OpenCode works on: the free model or combo in use, the one each combo is on now and what is paused. Use alethe_check for what a worker reported.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "all": {
                        "type": "boolean",
                        "description": "Also list other planners, their workers and shells, and older settled workers, still trimmed and capped."
                    }
                }
            }
        },
        {
            "name": "alethe_steer",
            "description": "Correct a worker while its turn is still running, without killing it or losing its context. Use this instead of cancelling when the worker is heading the wrong way.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "jobId": { "type": "string" },
                    "message": { "type": "string" }
                },
                "required": ["jobId", "message"]
            }
        },
        {
            "name": "alethe_send",
            "description": "Give a worker more work on its existing thread, keeping everything it already learned. If it is still busy the message waits and starts as its next turn, so you never have to interrupt it or poll for it to be free. Use alethe_steer instead when the turn it is running now is going the wrong way.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "jobId": { "type": "string" },
                    "message": { "type": "string" }
                },
                "required": ["jobId", "message"]
            }
        },
        {
            "name": "alethe_answer",
            "description": "Answer the question a worker is stopped on; alethe_check reports it as a worker_blocked delivery. Until it is answered that worker does nothing and holds its slot. Decline lets it carry on down another path; cancel ends its turn.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "jobId": { "type": "string" },
                    "decision": {
                        "type": "string",
                        "enum": ["accept", "acceptForSession", "decline", "cancel"]
                    }
                },
                "required": ["jobId", "decision"]
            }
        },
        {
            "name": "alethe_cancel",
            "description": "Interrupt running workers.",
            "inputSchema": {
                "type": "object",
                "properties": { "jobIds": { "type": "array", "items": { "type": "string" } } },
                "required": ["jobIds"]
            }
        },
        {
            "name": "alethe_release",
            "description": "Let go of settled workers you have no more work for. Account for every worker you started: either send it more work or release it.",
            "inputSchema": {
                "type": "object",
                "properties": { "jobIds": { "type": "array", "items": { "type": "string" } } },
                "required": ["jobIds"]
            }
        },
        {
            "name": "alethe_diff",
            "description": "Read the unified diff a worker has produced so far.",
            "inputSchema": {
                "type": "object",
                "properties": { "jobId": { "type": "string" } },
                "required": ["jobId"]
            }
        }
    ])
}
