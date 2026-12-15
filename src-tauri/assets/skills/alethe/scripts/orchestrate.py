#!/usr/bin/env python3
"""Run bounded CLI-agent batches without a shell or third-party packages."""

from __future__ import annotations

import argparse
import concurrent.futures
import copy
import datetime as dt
import functools
import hashlib
import json
import math
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple


PLAN_VERSION = 1
STATE_VERSION = 1
POLICY_VERSION = 1
MAX_WORKERS = 16
DEFAULT_TIMEOUT_SECONDS = 1200
ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
SAFE_NAME_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$")
NOTE_LIMITS = {"title": 120, "why": 500, "workerWhy": 300, "note": 300}
WORKTREE_EXCLUDE = "/.alethe/worktrees/"
EXCLUDE_LOCK = threading.Lock()
RAN_STATUSES = ("succeeded", "failed", "timed_out", "stopped")
ORCHESTRATION_FILE = "orchestration.json"
JOURNAL_FILE = "journal.jsonl"
CURRENT_FILE = "current.json"
STOP_FILE = "stop"
NOTE_KINDS = {"change": "Changed", "skip": "Skipped", "add": "Added", "switch": "Switched", "lead": "Lead did"}
MODES_FILE = "modes.json"
MODE_IDLE_SECONDS = 12 * 3600
MODE_REFRESH_SECONDS = 600
MODE_EVERYWHERE_DAYS = 30
MAX_MODE_RULES = 8
MODE_GOALS = {
    "passive": "watch the session's own spend and quota, and hand bounded units to cheaper workers, Codex first while its subscription has room, without a playbook",
    "save": "spend as little as possible: keep small work with the lead and send bounded units to the cheapest capable tier",
    "balanced": "delegate only when the playbook says it pays, on the tier each unit needs",
    "max": "get the most out of the available agents: delegate every bounded unit by default, parallel waves, strong reviewers and best-of-n on hard calls",
    "freestyle": "watch over cost and quota and suggest cheaper routes, without orchestrating",
}
PASSIVE_DEFAULTS = {"checkEveryMinutes": 15, "spendStepUsd": 5, "prefer": ["codex", "claude"], "askAboveWorkers": 2}
MODE_FREESTYLE = (
    "Work as usual, with no playbook, plan or waves. Check quota before long or heavy steps. When a "
    "cheaper or better route exists, say so in one line, at most once per reply and not again after the user "
    "declines it: name the model or worker, why, and what it saves, such as 'This rename is mechanical, so I'll "
    "hand it to a Sonnet worker to keep it cheap.' Take a cheaper route that keeps the quality the step needs "
    "and tell the user in that line; ask before anything that costs more, starts several workers, or passes "
    "the quota stop line. Your own model is the user's to change, so suggest '/model <name>' for it."
)
MODE_CAREFUL = (
    "read before writing, give every writer its own worktree, review every diff before integrating it, "
    "and ask before anything hard to undo"
)
UNSAFE_FLAGS = {
    "--dangerously-bypass-approvals-and-sandbox",
    "--dangerously-skip-permissions",
    "--auto",
    "--trust-all-tools",
    "--allow-all-tools",
    "--yolo",
    "--trust-all",
    "-y",
}
BATCH_SUFFIXES = (".cmd", ".bat")
BATCH_UNSAFE = re.compile(r'["&|<>^%!\r\n]')
PROVIDER_ALIASES = {"antigravity": "agy"}
BUILTIN_PROVIDERS = ("codex", "claude", "agy", "kimi", "opencode", "copilot")
PROVIDER_CAPABILITIES: Dict[str, Dict[str, bool]] = {
    "codex": {
        "structuredOutput": True,
        "readOnly": True,
        "write": True,
        "resume": True,
        "tokenUsage": True,
        "effort": True,
    },
    "claude": {
        "structuredOutput": True,
        "readOnly": True,
        "write": True,
        "resume": True,
        "tokenUsage": True,
        "effort": True,
    },
    "agy": {
        "structuredOutput": True,
        "readOnly": False,
        "write": True,
        "resume": True,
        "tokenUsage": True,
        "effort": True,
    },
    "kimi": {
        "structuredOutput": True,
        "readOnly": False,
        "write": True,
        "resume": True,
        "tokenUsage": False,
        "effort": False,
    },
    "opencode": {
        "structuredOutput": True,
        "readOnly": False,
        "write": True,
        "resume": True,
        "tokenUsage": True,
        "effort": True,
    },
    "copilot": {
        "structuredOutput": True,
        "readOnly": False,
        "write": True,
        "resume": True,
        "tokenUsage": False,
        "effort": True,
    },
    "custom": {
        "structuredOutput": False,
        "readOnly": False,
        "write": True,
        "resume": False,
        "tokenUsage": False,
        "effort": True,
    },
}
STRATEGY_ALIASES = {"performance": "parallel"}
STRATEGIES: Dict[str, Dict[str, Any]] = {
    "auto": {
        "maxWorkers": MAX_WORKERS,
        "maxConcurrent": 4,
        "description": "Choose the smallest strategy supported by the plan.",
    },
    "economy": {
        "maxWorkers": 1,
        "maxConcurrent": 1,
        "description": "Minimize agent usage with one concise worker and no speculative fan-out.",
    },
    "balanced": {
        "maxWorkers": 4,
        "maxConcurrent": 2,
        "description": "Use a small general-purpose batch for independent work.",
    },
    "quality": {
        "maxWorkers": 1,
        "maxConcurrent": 1,
        "description": "Run writer, reviewer, and repair work as separate sequential waves.",
    },
    "research": {
        "maxWorkers": 8,
        "maxConcurrent": 4,
        "description": "Compare independent read-only investigations with compact evidence.",
    },
    "parallel": {
        "maxWorkers": 8,
        "maxConcurrent": 4,
        "description": "Implement disjoint units concurrently; every writer uses a worktree.",
    },
    "rescue": {
        "maxWorkers": 1,
        "maxConcurrent": 1,
        "description": "Resume one interrupted or failed provider session without restarting the work.",
    },
}
DEFAULT_POLICY: Dict[str, Any] = {
    "version": POLICY_VERSION,
    "onboarded": False,
    "backend": "auto",
    "defaultStrategy": "auto",
    "providerSwitch": "ask",
    "providerOrder": list(BUILTIN_PROVIDERS),
    "conserveProviders": [],
    "maxWorkers": MAX_WORKERS,
    "maxConcurrent": 4,
    "budget": {},
    "modelTiers": {},
    "trust": {"allowUnsafe": False, "cwdRoots": [], "workerEnv": []},
}
BUDGET_FIELDS = (
    "maxCalls",
    "maxWallSeconds",
    "maxEstimatedPromptTokens",
    "maxReportedCostUsd",
    "maxReportedTokens",
)
ORCHESTRATION_BUDGET_FIELDS = ("maxCalls", "maxReportedCostUsd", "maxReportedTokens")
ORCHESTRATION_BUDGET_FILE = "budget.json"
MAX_BUDGET_CALLS = 64
MODEL_TIERS = ("cheap", "standard", "strong")
MODEL_TIER_KEYS = ("cheap", "strong")
COST_REPORTING_PROVIDERS = ("claude",)
ARGUMENT_PROMPT_LIMIT = 30000 if os.name == "nt" else 100000
WORKER_ENV_FLAG = "ALETHE_ORCHESTRATE_WORKER"
GIT_TIMEOUT_SECONDS = 300
ATOMIC_REPLACE_ATTEMPTS = 5
ATOMIC_REPLACE_BACKOFF_SECONDS = 0.025
DEFAULT_WAIT_SECONDS = 100
MAX_WAIT_SECONDS = 540
RUNNER_STDOUT_FILE = "runner.stdout.log"
RUNNER_STDERR_FILE = "runner.stderr.log"
UNSAFE_SEED_CHARACTERS = "*?[:"
WINDOWS_CREATE_SUSPENDED = 0x00000004
JOB_OBJECT_EXTENDED_LIMIT_INFORMATION = 9
JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
PROCESS_TERMINATE = 0x0001
WINDOWS_ACCESS_DENIED = 5
PROCESS_STOP_TIMEOUT_SECONDS = 30
STILL_ACTIVE = 259
POLL_SECONDS = 1.0
STATE_REFRESH_SECONDS = 5.0
FINGERPRINT_MAX_BYTES = 20 * 1024 * 1024
SNAPSHOT_LIMIT = 5000
MAX_LISTED_PATHS = 50
NESTED_AGENT_FEATURES = ("multi_agent", "multi_agent_v2")
CLAUDE_AGENT_TOOLS = "Agent,Workflow"
UNIX_DENIED_COMMANDS = (
    "sudo", "su", "doas", "rm", "dd", "shred", "chown", "shutdown", "reboot", "poweroff",
    "git push", "git commit", "git reset", "git checkout", "git clean",
)
DENIED_COMMANDS = {
    "linux": (*UNIX_DENIED_COMMANDS, "pkexec", "mkfs", "systemctl"),
    "darwin": (*UNIX_DENIED_COMMANDS, "diskutil", "launchctl"),
    "win32": (*UNIX_DENIED_COMMANDS, "Remove-Item", "ri", "del", "erase", "rd", "rmdir", "format",
              "Format-Volume", "diskpart", "Stop-Computer", "Restart-Computer", "takeown", "icacls"),
}
CLAUDE_SHELL_TOOLS = ("Bash", "PowerShell") if sys.platform == "win32" else ("Bash",)


KIMI_RULES_PATH = ".kimi-code/local.toml"
KIMI_TRUST_ENV = "KIMI_CODE_TRUST_WORKSPACE"
KIMI_SUBAGENT_TOOLS = ("Agent", "AgentSwarm")
KIMI_EDIT_TOOLS = ("Edit", "Write")
COPILOT_AGENT_TOOLS = ("task", "read_agent", "write_agent", "list_agents", "run_dynamic_workflow", "dynamic_workflows_manage")


def kimi_command_patterns(command: str) -> List[str]:
    tails = ["", " *", " */**"]
    return ([f"{command}{tail}" for tail in tails] + [f"*[;&|] {command}{tail}" for tail in tails]
            + [f"**/*[;&|] {command}{tail}" for tail in tails])


def write_kimi_rules(worktree: Path, trust: Optional[Dict[str, Any]], read_only: bool) -> bool:
    target = worktree / KIMI_RULES_PATH
    if target.exists():
        return False
    patterns = [*KIMI_SUBAGENT_TOOLS, *(KIMI_EDIT_TOOLS if read_only else ())]
    patterns += [f"Bash({pattern})" for command in denied_commands(trust) for pattern in kimi_command_patterns(command)]
    lines = ["# Written by Alethe for one worker: Kimi checks deny rules before its prompt mode approves a tool."]
    for pattern in patterns:
        lines += ["", "[[permission.rules]]", 'decision = "deny"', f"pattern = {json.dumps(pattern)}"]
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return True


def opencode_config(trust: Optional[Dict[str, Any]], read_only: bool) -> str:
    bash: Dict[str, str] = {"*": "allow"}
    for command in denied_commands(trust):
        bash[command] = bash[f"{command} *"] = "deny"
    permission: Dict[str, Any] = {"bash": bash, "external_directory": "deny", "task": "deny"}
    if read_only:
        permission["edit"] = "deny"
    return json.dumps({"permission": permission})


def denied_commands(trust: Optional[Dict[str, Any]]) -> Tuple[str, ...]:
    configured = (trust or {}).get("deniedCommands")
    if configured is not None:
        return tuple(configured)
    platform = "linux" if sys.platform.startswith("linux") else sys.platform
    return DENIED_COMMANDS.get(platform, UNIX_DENIED_COMMANDS)
# Claude Code's Plan Mode silently promotes a Haiku session to Sonnet
# (https://code.claude.com/docs/en/model-config#opusplan-model-setting), which breaks a
# pinned Haiku worker's model and cost. dontAsk plus this read-only allowlist keeps the
# worker read-only without entering Plan Mode, so only Haiku needs the detour.
CLAUDE_HAIKU_READ_ONLY_TOOLS = "Read,Grep,Glob"
WORKER_STATUSES = ("DONE", "DONE_WITH_CONCERNS", "BLOCKED", "NEEDS_CONTEXT")
VERDICTS = ("PASS", "FAIL", "NOT_PROVEN")
MARKS = ("used", "partial", "discarded")
SHORT_TASK_CHARS = 400
HANDOFF_LINE = re.compile(
    r"^[\s>*_`#-]*(STATUS|SUMMARY|VERDICT)[*_`]*\s*:[*_`\s]*(.+?)[*_`\s]*$", re.MULTILINE | re.IGNORECASE
)
FAILURE_HINTS = {
    "permission_denied": "a required tool was denied; give the worker a readable diff or choose a provider/mode that supports the needed tool",
    "rate_limited": "the provider hit a usage limit; ask the user whether to wait for the reset or move the unit to another provider",
    "quota_low": "its provider reached quota.stopAt before it started; ask the user whether to wait, move it or confirm --allow-low-quota",
    "auth_required": "log in to the CLI or check its subscription, then run the unit again",
    "not_installed": "install the CLI or pick another provider",
    "stalled": "it went quiet for too long; resume its session or narrow the task",
    "timed_out": "it ran out of time; resume its session or narrow the task",
    "stopped": "it was stopped on request; resume its session or drop the unit",
    "budget": "a budget stopped it; raise the budget or drop the unit",
    "budget_exceeded": "its own cost cap stopped it; raise maxReportedCostUsd or narrow the task",
    "invalid_output": "its output did not parse; check stderr.log and the CLI version",
    "session_not_found": "the provider could not resume that session and started another; launch a new worker with a compact handoff",
}
ERROR_LINE = re.compile(r"\berror\b|\bfailed\b|denied|forbidden|exception|\b4\d\d\b|\b5\d\d\b", re.IGNORECASE)
FAILURE_PATTERNS = (
    ("permission_denied", re.compile(r"permission denied|denied actions?", re.IGNORECASE)),
    ("rate_limited", re.compile(r"\b429\b|rate.?limit|usage limit|quota|too many requests|hit your (?:\w+ )?limit", re.I)),
    (
        "auth_required",
        re.compile(
            r"\b40[13]\b|auth_error|unauthori[sz]ed|forbidden|not logged in|please log ?in|login required"
            r"|invalid api key|subscription does not have access",
            re.I,
        ),
    ),
    ("budget_exceeded", re.compile(r"max.?budget|budget exceeded", re.I)),
)
WORKER_CONTRACT = """

Runtime contract:
- Work only on this assigned unit and only inside the stated scope.
- Do not delegate, spawn subagents, or launch another agent CLI.
- Do not commit, push, tag, release, or open a pull request.
- End with a concise handoff: outcome, evidence, files changed, checks run, failures, and risks.
- Finish with a line `STATUS: DONE`, `STATUS: DONE_WITH_CONCERNS`, `STATUS: BLOCKED` or
  `STATUS: NEEDS_CONTEXT`, then a line `SUMMARY: <one sentence>`. Use BLOCKED or NEEDS_CONTEXT
  instead of guessing, and put what you need in the handoff.
""".strip()


class PlanError(ValueError):
    pass


def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat()


def atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    try:
        temp.write_text(text, encoding="utf-8")
        for attempt in range(ATOMIC_REPLACE_ATTEMPTS):
            try:
                os.replace(temp, path)
                return
            except PermissionError:
                if attempt == ATOMIC_REPLACE_ATTEMPTS - 1:
                    raise
                time.sleep(ATOMIC_REPLACE_BACKOFF_SECONDS * (2 ** attempt))
    finally:
        if temp.exists():
            temp.unlink()


def atomic_write_json(path: Path, value: Any) -> None:
    atomic_write_text(path, json.dumps(value, indent=2, ensure_ascii=False) + "\n")


def read_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except OSError as error:
        raise PlanError(f"cannot read {path}: {error}") from error
    except json.JSONDecodeError as error:
        raise PlanError(f"invalid JSON in {path}: {error}") from error


def read_optional_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def skill_version() -> Optional[str]:
    try:
        text = (Path(__file__).resolve().parent.parent / "SKILL.md").read_text(encoding="utf-8")
    except OSError:
        return None
    frontmatter = text.split("\n---", 1)[0]
    match = re.search(r'^\s+version:\s*"?([0-9][0-9.]*)"?\s*$', frontmatter, re.MULTILINE)
    return match.group(1) if match else None


def default_policy_path() -> Path:
    configured = os.environ.get("ALETHE_ORCHESTRATE_POLICY")
    if configured:
        return Path(configured).expanduser()
    if os.name == "nt":
        base = Path(os.environ.get("APPDATA", Path.home() / "AppData" / "Roaming"))
        return base / "Alethe" / "alethe-orchestrate.json"
    base = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config"))
    return base / "alethe" / "orchestrate.json"


PLAYBOOKS_FILE = "playbooks.yaml"
USER_PLAYBOOKS_FILE = "alethe-playbooks.yaml"


def bundled_playbooks_path() -> Path:
    return Path(__file__).resolve().parent.parent / PLAYBOOKS_FILE


def user_playbooks_path(policy_path: Path) -> Path:
    configured = os.environ.get("ALETHE_ORCHESTRATE_PLAYBOOKS")
    if configured:
        return Path(configured).expanduser()
    return policy_path.with_name(USER_PLAYBOOKS_FILE)


def effective_playbooks_path(policy_path: Path) -> Path:
    user = user_playbooks_path(policy_path)
    return user if user.is_file() else bundled_playbooks_path()


PLAYBOOKS_VERSION = 1
PLAYBOOK_TOP_FIELDS = {
    "version", "goal", "setup", "principles", "providers", "models", "adapters", "routes",
    "tiers", "quota", "budget", "profile", "profiles", "pickOrder", "playbooks", "routing", "sources", "passive",
}
PLAYBOOK_PHASE_FIELDS = {
    "id", "role", "who", "tier", "provider", "model", "effort", "readOnly", "workers", "isolate",
    "runner", "does", "returns", "limit", "gate", "if", "with", "after", "then", "rules",
}
PLAYBOOK_FIELDS = {"name", "goal", "pickWhen", "saves", "avoidWhen", "source", "next", "phases"}
PLAYBOOK_PROFILE_FIELDS = {"name", "summary", "order", "quota", "tiers"}
PLAYBOOK_PHASE_ENUMS = {
    "who": ("lead", "worker"), "tier": MODEL_TIERS,
    "runner": tuple(name for name in STRATEGIES if name != "auto"), "then": ("next", "recheck", "done"),
}
ADAPTER_ENUMS = {"promptTransport": ("stdin", "argument"), "outputFormat": ("text", "json", "jsonl")}
ADAPTER_WORKER_FIELDS = ("command", "args", "promptTransport", "outputFormat")
EFFORT_ORDER = ("none", "minimal", "low", "medium", "high", "xhigh", "max")
CONFINED_PROVIDERS = ("codex",)
EFFORT_DECISION_SECONDS = 120
CHECKOUT_GUARD_PATH_LIMIT = 50
PLAYBOOK_QUOTA_FIELDS = {
    "criticalThreshold", "stopAt", "whenLow", "onBothCritical", "whenSpare", "spareWithinHours", "spareMinLeft",
    "planEnds",
}
PLAYBOOK_MAX_DEPTH = 100
PLAYBOOK_CACHE_SIZE = 16


class _PlaybookMap(dict):
    def __init__(self, line: int) -> None:
        super().__init__()
        self.line = line
        self.key_lines: Dict[str, int] = {}


class _PlaybookYamlReader:
    def __init__(self, text: str) -> None:
        self.lines: List[Tuple[int, int, str]] = []
        for number, raw in enumerate(text.splitlines(), 1):
            indent = len(raw) - len(raw.lstrip(" \t"))
            if "\t" in raw[:indent]:
                self.fail(number, "tabs are not supported for indentation")
            content = self.uncomment(raw[indent:]).rstrip()
            if content:
                self.lines.append((number, indent, content))
        self.index = 0

    def fail(self, line: int, message: str) -> None:
        raise PlanError(f"line {line}: {message}")

    def uncomment(self, text: str) -> str:
        quote = None
        index = 0
        previous = ""
        while index < len(text):
            char = text[index]
            if quote:
                if char == "\\" and quote == '"':
                    index += 2
                    continue
                if char == quote:
                    if quote == "'" and text[index:index + 2] == "''":
                        index += 2
                        continue
                    quote = None
            elif char == "#" and (index == 0 or text[index - 1].isspace()):
                return text[:index]
            elif char in "\"'" and (not previous or previous in ":,[{-"):
                quote = char
            if not char.isspace():
                previous = char
            index += 1
        return text

    def entry(self, text: str, line: int) -> Tuple[str, str]:
        quote = None
        index = 0
        while index < len(text):
            char = text[index]
            if quote:
                if char == "\\" and quote == '"':
                    index += 2
                    continue
                if char == quote:
                    if quote == "'" and text[index:index + 2] == "''":
                        index += 2
                        continue
                    quote = None
            elif index == 0 and char in "\"'":
                quote = char
            elif char == ":" and (index + 1 == len(text) or text[index + 1].isspace()):
                key = self.value(text[:index].strip(), line)
                if not isinstance(key, str) or not key or key == "<<":
                    self.fail(line, "mapping keys must be non-empty strings; merges are unsupported")
                return key, text[index + 1:].strip()
            index += 1
        self.fail(line, "expected a block mapping entry")

    def value(self, text: str, line: int, depth: int = 0) -> Any:
        value, end = self.flow_value(text, 0, line, depth, False)
        if text[end:].strip():
            self.fail(line, "unexpected text after value")
        return value

    def flow_value(self, text: str, start: int, line: int, depth: int, flow: bool) -> Tuple[Any, int]:
        if depth > PLAYBOOK_MAX_DEPTH:
            self.fail(line, "YAML nesting is too deep")
        index = start
        while index < len(text) and text[index].isspace():
            index += 1
        if index == len(text):
            self.fail(line, "missing scalar value")
        char = text[index]
        if char in "\"'":
            return self.quoted(text, index, line)
        if char in "[{":
            mapping = char == "{"
            closing = "}" if mapping else "]"
            result: Any = _PlaybookMap(line) if mapping else []
            index += 1
            while index < len(text) and text[index].isspace():
                index += 1
            if index < len(text) and text[index] == closing:
                return result, index + 1
            while index < len(text):
                if mapping:
                    if text[index] in "\"'":
                        key, index = self.quoted(text, index, line)
                    else:
                        end = index
                        while end < len(text) and text[end] not in ":,{}[]":
                            end += 1
                        key = self.scalar(text[index:end].strip(), line)
                        index = end
                    while index < len(text) and text[index].isspace():
                        index += 1
                    if not isinstance(key, str) or not key or key == "<<":
                        self.fail(line, "flow mapping keys must be non-empty strings")
                    if index == len(text) or text[index] != ":":
                        self.fail(line, "expected ':' in flow mapping")
                    if key in result:
                        self.fail(line, f"duplicate mapping key {key!r}")
                    value, index = self.flow_value(text, index + 1, line, depth + 1, True)
                    result[key] = value
                    result.key_lines[key] = line
                else:
                    value, index = self.flow_value(text, index, line, depth + 1, True)
                    result.append(value)
                while index < len(text) and text[index].isspace():
                    index += 1
                if index < len(text) and text[index] == closing:
                    return result, index + 1
                if index == len(text) or text[index] != ",":
                    self.fail(line, f"expected ',' or '{closing}'")
                index += 1
                while index < len(text) and text[index].isspace():
                    index += 1
                if index == len(text) or text[index] == closing:
                    self.fail(line, "missing value after ','")
            self.fail(line, f"unclosed flow collection, expected '{closing}'")
        end = index
        while end < len(text) and (not flow or text[end] not in ",]}{"):
            end += 1
        return self.scalar(text[index:end].strip(), line), end

    def quoted(self, text: str, start: int, line: int) -> Tuple[str, int]:
        quote = text[start]
        result = []
        index = start + 1
        escapes = {
            "0": "\0", "a": "\a", "b": "\b", "t": "\t", "n": "\n", "v": "\v", "f": "\f",
            "r": "\r", "e": "\x1b", " ": " ", '"': '"', "/": "/", "\\": "\\",
            "N": "\x85", "_": "\xa0", "L": "\u2028", "P": "\u2029",
        }
        while index < len(text):
            char = text[index]
            if char == quote:
                if quote == "'" and text[index:index + 2] == "''":
                    result.append("'")
                    index += 2
                    continue
                return "".join(result), index + 1
            if char == "\\" and quote == '"':
                index += 1
                if index == len(text):
                    self.fail(line, "unfinished quoted escape")
                escape = text[index]
                if escape in ("x", "u", "U"):
                    count = {"x": 2, "u": 4, "U": 8}[escape]
                    digits = text[index + 1:index + 1 + count]
                    if len(digits) != count or not re.fullmatch(r"[0-9a-fA-F]+", digits):
                        self.fail(line, "invalid Unicode escape")
                    codepoint = int(digits, 16)
                    if codepoint > 0x10ffff or 0xd800 <= codepoint <= 0xdfff:
                        self.fail(line, "invalid Unicode code point")
                    result.append(chr(codepoint))
                    index += count + 1
                    continue
                if escape not in escapes:
                    self.fail(line, f"unsupported escape \\{escape}")
                result.append(escapes[escape])
                index += 1
                continue
            result.append(char)
            index += 1
        self.fail(line, "unterminated quoted string")

    def scalar(self, text: str, line: int) -> Any:
        if not text or text[0] in "&*!|>@%\x60,]}{[?:" or text in ("---", "...", "-"):
            self.fail(line, "unsupported YAML syntax or missing scalar")
        if re.search(r":(?:\s|$)", text):
            self.fail(line, "unexpected mapping in scalar")
        if text in ("true", "false"):
            return text == "true"
        if text.lower() in ("null", "~", "yes", "no", "on", "off", "true", "false", ".inf", "+.inf", "-.inf", ".nan"):
            self.fail(line, "quote this scalar; only true/false booleans are supported")
        if re.fullmatch(r"[-+]?(?:0|[1-9][0-9]*)", text):
            return int(text)
        if re.fullmatch(r"[-+]?(?:[0-9]+\.[0-9]*|\.[0-9]+|[0-9]+)(?:[eE][-+]?[0-9]+)?", text):
            value = float(text)
            if not math.isfinite(value):
                self.fail(line, "non-finite numbers are unsupported")
            return value
        if re.match(r"[-+]?[0-9]", text) and re.fullmatch(r"[-+]?[0-9_:xXoObBa-fA-F.]+", text):
            self.fail(line, "unsupported numeric syntax; use a decimal number or quote it")
        return text

    def block_entry(self, text: str, line: int, indent: int, depth: int) -> Tuple[str, Any]:
        key, value = self.entry(text, line)
        if value:
            return key, self.value(value, line)
        if self.index == len(self.lines):
            self.fail(line, f"{key} needs a value; use {{}} or [] for an empty collection")
        _, child_indent, child_text = self.lines[self.index]
        indentless_list = child_indent == indent and child_text.startswith("- ")
        if child_indent <= indent and not indentless_list:
            self.fail(line, f"{key} needs a value; use {{}} or [] for an empty collection")
        return key, self.block(child_indent, depth + 1)

    def block(self, indent: int, depth: int = 0) -> Any:
        if depth > PLAYBOOK_MAX_DEPTH:
            self.fail(self.lines[self.index][0], "YAML nesting is too deep")
        line, actual_indent, text = self.lines[self.index]
        is_list = text == "-" or text.startswith("- ")
        result: Any = [] if is_list else _PlaybookMap(line)
        while self.index < len(self.lines):
            line, actual_indent, text = self.lines[self.index]
            if actual_indent < indent:
                break
            if actual_indent != indent:
                self.fail(line, "inconsistent indentation")
            item_is_list = text == "-" or text.startswith("- ")
            if is_list and not item_is_list:
                break
            if not is_list and item_is_list:
                self.fail(line, "cannot mix a block list and mapping")
            self.index += 1
            if not is_list:
                key, value = self.block_entry(text, line, indent, depth)
                if key in result:
                    self.fail(line, f"duplicate mapping key {key!r}")
                result[key] = value
                result.key_lines[key] = line
                continue
            item = text[1:].strip()
            if not item:
                self.fail(line, "block list items need a scalar or mapping")
            mapping_item = item[0] not in "[{" and bool(re.search(r":(?:\s|$)", item))
            if item[0] in "\"'":
                _, end = self.quoted(item, 0, line)
                mapping_item = bool(re.match(r":(?:\s|$)", item[end:].lstrip()))
            if not mapping_item:
                result.append(self.value(item, line))
                continue
            mapping_indent = indent + text.index(item)
            entry = _PlaybookMap(line)
            key, value = self.block_entry(item, line, mapping_indent, depth + 1)
            entry[key] = value
            entry.key_lines[key] = line
            if self.index < len(self.lines) and self.lines[self.index][1] > indent:
                continuation = self.block(mapping_indent, depth + 1)
                if not isinstance(continuation, dict):
                    self.fail(self.lines[self.index - 1][0], "expected mapping fields after list item")
                for key, value in continuation.items():
                    if key in entry:
                        self.fail(continuation.key_lines[key], f"duplicate mapping key {key!r}")
                    entry[key] = value
                    entry.key_lines[key] = continuation.key_lines[key]
            result.append(entry)
        return result


def parse_playbooks_yaml(text: str) -> Any:
    reader = _PlaybookYamlReader(text)
    if not reader.lines:
        raise PlanError("line 1: playbooks must not be empty")
    if reader.lines[0][1] != 0:
        reader.fail(reader.lines[0][0], "top-level indentation must be zero")
    if len(reader.lines) == 1 and reader.lines[0][2][0] in "[{":
        return reader.value(reader.lines[0][2], reader.lines[0][0])
    value = reader.block(0)
    if reader.index < len(reader.lines):
        reader.fail(reader.lines[reader.index][0], "unexpected indentation")
    return value


def playbook_structure_errors(data: Any) -> List[str]:
    errors: List[str] = []

    def problem(owner: Any, key: str, label: str, message: str) -> None:
        line = getattr(owner, "key_lines", {}).get(key, getattr(owner, "line", 1))
        errors.append(f"line {line}: {label} {message}")

    def mapping(value: Any, owner: Any, key: str, label: str, allowed: Any = None) -> bool:
        if not isinstance(value, dict):
            problem(owner, key, label, "must be a mapping")
            return False
        if allowed is not None:
            for field in value:
                if field not in allowed:
                    problem(value, field, f"{label}.{field}", "is an unknown field")
        return True

    def strings(value: Any, owner: Any, key: str, label: str) -> bool:
        if not isinstance(value, list) or any(not isinstance(item, str) or not item for item in value):
            problem(owner, key, label, "must be a list of non-empty strings")
            return False
        return True

    def named(value: Any, owner: Any, key: str, label: str) -> None:
        if not isinstance(value, str) or not SAFE_NAME_PATTERN.fullmatch(value) or value.startswith("-"):
            problem(owner, key, label, "must be a safe model or effort name")

    def tiers(value: Any, owner: Any, key: str, label: str) -> None:
        if not mapping(value, owner, key, label, MODEL_TIERS):
            return
        for tier, entries in value.items():
            where = f"{label}.{tier}"
            if not mapping(entries, value, tier, where):
                continue
            for provider, spec in entries.items():
                entry_label = f"{where}.{provider}"
                if provider not in providers:
                    problem(entries, provider, entry_label, "is not in providers")
                if mapping(spec, entries, provider, entry_label, ("model", "effort")):
                    for field, entry in spec.items():
                        named(entry, spec, field, f"{entry_label}.{field}")

    def quota(value: Any, owner: Any, key: str, label: str) -> None:
        if not mapping(value, owner, key, label, PLAYBOOK_QUOTA_FIELDS):
            return
        enums = {
            "whenLow": ("switch-provider", "keep"), "onBothCritical": ("ask", "run-cheapest", "block"),
            "whenSpare": ("spend-strong", "prefer", "ignore"),
        }
        for field, choices in enums.items():
            if field in value and value[field] not in choices:
                problem(value, field, f"{label}.{field}", f"must be one of {', '.join(choices)}")
        for field, upper in (("criticalThreshold", 100), ("stopAt", 100), ("spareWithinHours", 168), ("spareMinLeft", 100)):
            if field not in value:
                continue
            number = value[field]
            if type(number) is not int or not 1 <= number <= upper:
                problem(value, field, f"{label}.{field}", f"must be an integer between 1 and {upper}")
        if "planEnds" in value:
            mapping(value["planEnds"], value, "planEnds", f"{label}.planEnds")

    if not mapping(data, data, "", "playbooks", PLAYBOOK_TOP_FIELDS):
        return errors
    if type(data.get("version")) is not int or data["version"] != PLAYBOOKS_VERSION:
        problem(data, "version", "version", f"must be {PLAYBOOKS_VERSION}")
    providers = data.get("providers")
    if not strings(providers, data, "providers", "providers"):
        providers = []
    elif not providers or len(set(providers)) != len(providers):
        problem(data, "providers", "providers", "must list each provider once and cannot be empty")
    for provider in providers:
        if not re.fullmatch(r"[a-z][a-z0-9-]{0,31}", provider):
            problem(data, "providers", "providers", f"contains invalid provider id {provider!r}")
    tiers(data.get("tiers"), data, "tiers", "tiers")
    if "passive" in data and mapping(data["passive"], data, "passive", "passive", PASSIVE_DEFAULTS):
        passive = data["passive"]
        for field in ("checkEveryMinutes", "spendStepUsd"):
            if field in passive:
                value = passive[field]
                if type(value) not in (int, float) or not math.isfinite(value) or value <= 0:
                    problem(passive, field, f"passive.{field}", "must be a positive finite number")
        if "askAboveWorkers" in passive and (type(passive["askAboveWorkers"]) is not int or passive["askAboveWorkers"] < 1):
            problem(passive, "askAboveWorkers", "passive.askAboveWorkers", "must be a positive integer")
        if "prefer" in passive and strings(passive["prefer"], passive, "prefer", "passive.prefer"):
            prefer = passive["prefer"]
            if not prefer or len(set(prefer)) != len(prefer) or any(provider not in providers for provider in prefer):
                problem(passive, "prefer", "passive.prefer", "must list distinct configured providers and cannot be empty")
    for field in ("principles", "sources"):
        if field in data:
            strings(data[field], data, field, field)
    for field in ("setup", "models", "adapters", "routes", "routing"):
        if field in data:
            mapping(data[field], data, field, field)
    models = data.get("models")
    for provider, entries in (models.items() if isinstance(models, dict) else ()):
        if not isinstance(entries, list):
            problem(models, provider, f"models.{provider}", "must be a list of model ids or { id, cost, efforts }")
            continue
        for entry in entries:
            if not isinstance(entry, dict) or "efforts" not in entry:
                continue
            efforts = entry["efforts"]
            if not isinstance(efforts, list) or any(not isinstance(item, str) or not SAFE_NAME_PATTERN.fullmatch(item) for item in efforts):
                problem(entry, "efforts", f"models.{provider}.{entry.get('id')}.efforts",
                        "must list the effort names the model takes; [] means it takes none")
    adapters = data.get("adapters")
    for adapter_id, adapter in (adapters.items() if isinstance(adapters, dict) else ()):
        where = f"adapters.{adapter_id}"
        if adapter_id in PROVIDER_CAPABILITIES or adapter_id in PROVIDER_ALIASES or adapter_id == "auto":
            problem(adapters, adapter_id, where, "names a built-in provider; adapters are for other CLIs")
        if not mapping(adapter, adapters, adapter_id, where):
            continue
        if not isinstance(adapter.get("command"), str) or not adapter["command"].strip():
            problem(adapter, "command", f"{where}.command", "must be a non-empty string")
        args = adapter.get("args", [])
        if not isinstance(args, list) or any(not isinstance(arg, str) for arg in args):
            problem(adapter, "args", f"{where}.args", "must be a list of strings")
        for field, choices in ADAPTER_ENUMS.items():
            if field in adapter and adapter[field] not in choices:
                problem(adapter, field, f"{where}.{field}", f"must be one of {', '.join(choices)}")
        for field in ("modelFlag", "effortFlag", "promptFlag"):
            if field in adapter and (not isinstance(adapter[field], str) or not adapter[field].startswith("-")):
                problem(adapter, field, f"{where}.{field}", "must be a flag such as --model")
        if "promptFlag" in adapter and adapter.get("promptTransport", "stdin") != "argument":
            problem(adapter, "promptFlag", f"{where}.promptFlag", "needs promptTransport: argument")
        deny = adapter.get("denyArgs")
        if deny is not None and (not isinstance(deny, list) or not deny or any(not isinstance(arg, str) for arg in deny)
                or not any("{command}" in arg for arg in deny)):
            problem(adapter, "denyArgs", f"{where}.denyArgs",
                    "must be a list of strings with {command}, such as [--deny-tool, \"shell({command})\"]")
    if "quota" in data:
        quota(data["quota"], data, "quota", "quota")
    if "budget" in data and mapping(data["budget"], data, "budget", "budget", ("warnAt", "whenLow")):
        budget = data["budget"]
        if "warnAt" in budget and (type(budget["warnAt"]) is not int or not 1 <= budget["warnAt"] <= 100):
            problem(budget, "warnAt", "budget.warnAt", "must be an integer between 1 and 100")
        if "whenLow" in budget and budget["whenLow"] not in ("finish-and-report", "downgrade-tier", "stop"):
            problem(budget, "whenLow", "budget.whenLow", "must be finish-and-report, downgrade-tier or stop")
    profiles = data.get("profiles", {})
    if mapping(profiles, data, "profiles", "profiles"):
        active = data.get("profile")
        if not isinstance(active, str) or active not in profiles:
            problem(data, "profile", "profile", "must name an existing profile")
        for profile, value in profiles.items():
            label = f"profiles.{profile}"
            if not mapping(value, profiles, profile, label, PLAYBOOK_PROFILE_FIELDS):
                continue
            if "tiers" in value:
                tiers(value["tiers"], value, "tiers", f"{label}.tiers")
            if "quota" in value:
                quota(value["quota"], value, "quota", f"{label}.quota")
            if "order" in value and strings(value["order"], value, "order", f"{label}.order"):
                order = value["order"]
                if len(set(order)) != len(order) or any(provider not in providers for provider in order):
                    problem(value, "order", f"{label}.order", "must contain unique ids from providers")
    books = data.get("playbooks")
    if mapping(books, data, "playbooks", "playbooks"):
        for book_id, book in books.items():
            label = f"playbooks.{book_id}"
            if not mapping(book, books, book_id, label, PLAYBOOK_FIELDS):
                continue
            for field in PLAYBOOK_FIELDS - {"phases"}:
                if field in book and (not isinstance(book[field], str) or not book[field]):
                    problem(book, field, f"{label}.{field}", "must be a non-empty string")
            phases = book.get("phases")
            if not isinstance(phases, list):
                problem(book, "phases", f"{label}.phases", "must be a list")
                continue
            seen = set()
            for phase in phases:
                where = f"{label}.phases"
                if not mapping(phase, book, "phases", where, PLAYBOOK_PHASE_FIELDS):
                    continue
                phase_id = phase.get("id")
                if not isinstance(phase_id, str) or not ID_PATTERN.fullmatch(phase_id):
                    problem(phase, "id", f"{where}.id", "must be a safe phase id")
                elif phase_id in seen:
                    problem(phase, "id", f"{where}.id", f"duplicates {phase_id}")
                else:
                    seen.add(phase_id)
                for field, choices in PLAYBOOK_PHASE_ENUMS.items():
                    if field in phase and phase[field] not in choices:
                        problem(phase, field, f"{where}.{field}", f"must be one of {', '.join(choices)}")
                for field in ("readOnly", "isolate"):
                    if field in phase and not isinstance(phase[field], bool):
                        problem(phase, field, f"{where}.{field}", "must be true or false")
                if "workers" in phase and (type(phase["workers"]) is not int or not 1 <= phase["workers"] <= MAX_WORKERS):
                    problem(phase, "workers", f"{where}.workers", f"must be an integer between 1 and {MAX_WORKERS}")
                if "provider" in phase and phase["provider"] not in [*providers, "auto"]:
                    problem(phase, "provider", f"{where}.provider", "must be auto or an id from providers")
                for field in ("model", "effort"):
                    if field in phase:
                        named(phase[field], phase, field, f"{where}.{field}")
                if "rules" not in phase:
                    continue
                if not isinstance(phase["rules"], list):
                    problem(phase, "rules", f"{where}.rules", "must be a list")
                    continue
                for rule in phase["rules"]:
                    if not mapping(rule, phase, "rules", f"{where}.rules", ("if", "use")):
                        continue
                    use = rule.get("use")
                    if not mapping(use, rule, "use", f"{where}.rules.use", ("tier", "provider", "model", "effort")):
                        continue
                    if "tier" in use and use["tier"] not in MODEL_TIERS:
                        problem(use, "tier", f"{where}.rules.use.tier", f"must be one of {', '.join(MODEL_TIERS)}")
                    for field in ("model", "effort"):
                        if field in use:
                            named(use[field], use, field, f"{where}.rules.use.{field}")
    picks = data.get("pickOrder", [])
    if not isinstance(picks, list):
        problem(data, "pickOrder", "pickOrder", "must be a list")
        return errors
    for pick in picks:
        if not mapping(pick, data, "pickOrder", "pickOrder", ("when", "playbook")):
            continue
        target = pick.get("playbook")
        if not isinstance(target, str) or not isinstance(books, dict) or target not in books:
            problem(pick, "playbook", "pickOrder.playbook", "must name an existing playbook")
        if not isinstance(pick.get("when"), str) or not pick["when"]:
            problem(pick, "when", "pickOrder.when", "must be a non-empty string")
    return errors


@functools.lru_cache(maxsize=PLAYBOOK_CACHE_SIZE)
def _cached_playbooks(path: str, modified: int, size: int) -> Tuple[str, Dict[str, Any]]:
    text = read_playbooks(Path(path))
    try:
        data = parse_playbooks_yaml(text)
        errors = playbook_structure_errors(data)
    except PlanError as error:
        raise PlanError(f"invalid playbooks at {path}: {error}") from error
    if errors:
        raise PlanError(f"invalid playbooks at {path}: " + "; ".join(errors))
    return text, data


def loaded_playbooks(policy_path: Path) -> Tuple[str, Dict[str, Any]]:
    path = effective_playbooks_path(policy_path).resolve()
    try:
        status = path.stat()
    except OSError as error:
        raise PlanError(f"cannot read playbooks at {path}: {error}") from error
    return _cached_playbooks(str(path), status.st_mtime_ns, status.st_size)


def playbook_settings(policy_path: Optional[Path] = None) -> Dict[str, Any]:
    _, parsed = loaded_playbooks(policy_path or default_policy_path())
    data = copy.deepcopy(parsed)
    profile = data["profiles"][data["profile"]]
    data["tiers"] = {
        tier: {
            provider: {**data["tiers"].get(tier, {}).get(provider, {}), **profile.get("tiers", {}).get(tier, {}).get(provider, {})}
            for provider in data["providers"]
            if provider in data["tiers"].get(tier, {}) or provider in profile.get("tiers", {}).get(tier, {})
        }
        for tier in MODEL_TIERS
    }
    order = profile.get("order", data["providers"])
    data["providers"] = [*order, *(provider for provider in data["providers"] if provider not in order)]
    data["quota"] = {**data.get("quota", {}), **profile.get("quota", {})}
    data["passive"] = {**copy.deepcopy(PASSIVE_DEFAULTS), **data.get("passive", {})}
    return data


def read_playbooks(path: Path) -> str:
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as error:
        raise PlanError(f"cannot read playbooks at {path}: {error}") from error
    return text


def playbook_doctor(policy_path: Path) -> Dict[str, Any]:
    path = effective_playbooks_path(policy_path)
    try:
        loaded_playbooks(policy_path)
    except PlanError as error:
        return {"path": str(path), "valid": False, "error": str(error)}
    return {"path": str(path), "valid": True, "error": None}


def selected_playbook_block(text: str, parsed: Dict[str, Any], book_id: str) -> str:
    books = parsed["playbooks"]
    lines = text.splitlines()
    start = books.key_lines[book_id] - 1
    first = lines[start]
    if not first.strip().startswith(book_id + ":"):
        return f"{json.dumps(book_id)}: {json.dumps(books[book_id], ensure_ascii=False)}"
    indent = len(first) - len(first.lstrip())
    end = start + 1
    while end < len(lines):
        line = lines[end]
        if line.strip() and not line.lstrip().startswith("#") and len(line) - len(line.lstrip()) <= indent:
            break
        end += 1
    return "\n".join(lines[start:end]).rstrip()


def playbook_output(policy_path: Path, book_id: Optional[str], pick: bool, as_json: bool) -> str:
    text, parsed = loaded_playbooks(policy_path)
    settings = playbook_settings(policy_path)
    if book_id and pick:
        raise PlanError("pass a playbook id or --pick, not both")
    if book_id and book_id not in parsed["playbooks"]:
        raise PlanError(f"unknown playbook {book_id}; choose from {', '.join(parsed['playbooks'])}")
    if pick:
        payload = {
            "profile": settings["profile"], "providers": settings["providers"],
            "pickOrder": settings.get("pickOrder", []),
            "playbooks": [
                {"id": key, "name": book.get("name", key), "pickWhen": book.get("pickWhen", "")}
                for key, book in settings["playbooks"].items()
            ],
        }
        if as_json:
            return json.dumps(payload, indent=2, ensure_ascii=False)
        lines = [f"profile: {payload['profile']}", f"providers: {', '.join(payload['providers'])}"]
        lines.extend(f"pick {index}: {item['when']} -> {item['playbook']}" for index, item in enumerate(payload["pickOrder"], 1))
        lines.extend(f"{item['id']} | {item['name']} | {item['pickWhen']}" for item in payload["playbooks"])
        return "\n".join(lines)
    if not book_id:
        if as_json:
            return json.dumps(parsed, indent=2, ensure_ascii=False)
        return f"# source: {effective_playbooks_path(policy_path)}\n{text.rstrip()}"
    payload = {
        "id": book_id, "playbook": parsed["playbooks"][book_id], "profile": settings["profile"],
        "tiers": settings["tiers"], "providers": settings["providers"],
        "quota": settings.get("quota", {}), "budget": settings.get("budget", {}),
    }
    if as_json:
        return json.dumps(payload, indent=2, ensure_ascii=False)
    lines = [selected_playbook_block(text, parsed, book_id), "", f"profile: {settings['profile']}", "resolved tiers:"]
    for provider in settings["providers"]:
        for tier in MODEL_TIERS:
            spec = settings["tiers"].get(tier, {}).get(provider, {})
            model = spec.get("model", "<CLI default>")
            effort = spec.get("effort", "<CLI default>")
            lines.append(f"  {provider} x {tier} -> model={model} effort={effort}")
    lines.extend([
        f"providers: {', '.join(settings['providers'])}",
        f"quota: {json.dumps(payload['quota'], ensure_ascii=False)}",
        f"budget: {json.dumps(payload['budget'], ensure_ascii=False)}",
    ])
    return "\n".join(lines)


def init_playbooks(policy_path: Path, force: bool) -> Path:
    target = user_playbooks_path(policy_path)
    if target.exists() and not force:
        raise PlanError(f"{target} already exists; pass --force to replace it with the bundled playbooks")
    text = read_playbooks(bundled_playbooks_path())
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_name(f".{target.name}.{uuid.uuid4().hex}.tmp")
    temporary.write_text(text, encoding="utf-8")
    os.replace(temporary, target)
    return target


USAGE_FILE = "alethe-usage.json"
PRICES_FILE = "prices.json"
USER_PRICES_FILE = "alethe-prices.json"
USAGE_STALE_MINUTES = 30
PRICE_STALE_DAYS = 60
DEFAULT_CRITICAL_THRESHOLD = 80
DEFAULT_STOP_THRESHOLD = 95
QUOTA_SAMPLE_LIMIT = 40
QUOTA_FORECAST_SAMPLES = 10
QUOTA_FORECAST_MIN_SAMPLES = 2
QUOTA_WINDOW_SLACK_SECONDS = 600
CLAUDE_PROBE_MODEL = "haiku"
CLAUDE_PROBE_SECONDS = 120
CLAUDE_PROBE_PROMPT = "Reply with OK."
AGY_PROBE_SECONDS = 90
CODEX_TAIL_BYTES = 256 * 1024
CODEX_ROLLOUT_SCAN = 20
TOKENS_PER_MILLION = 1000000
# A provider has the ones its plan reports: ChatGPT Go gives Codex only a 30-day window.
MAIN_QUOTA_WINDOWS = ("5h", "week", "month")
QUOTA_PROVIDERS = ("claude", "codex", "agy")
CLAUDE_QUOTA_WINDOWS = {"five_hour": "5h", "seven_day": "week", "seven_day_opus": "opus", "opus": "opus"}
CODEX_QUOTA_WINDOWS = {300: "5h", 10080: "week", 43200: "month"}
AGY_QUOTA_WINDOWS = {
    "gemini-5h": "5h",
    "gemini-weekly": "week",
    "gemini-argon-wtu-weekly": "argon",
    "3p-5h": "3p-5h",
    "3p-weekly": "3p-week",
}
AGY_THIRD_PARTY_MODELS = ("claude", "opus", "sonnet", "haiku", "gpt")
TOKEN_PARTS = ("inputTokens", "cacheReadTokens", "cacheWriteTokens", "outputTokens")
USAGE_LOCK = threading.Lock()


def timestamp(value: Any) -> Optional[dt.datetime]:
    try:
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            return dt.datetime.fromtimestamp(value, dt.timezone.utc)
        if isinstance(value, str):
            stamp = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
            return stamp.replace(tzinfo=dt.timezone.utc) if stamp.tzinfo is None else stamp
    except (ValueError, OverflowError, OSError):
        pass
    return None


def quota_thresholds(policy_path: Path) -> Tuple[float, float]:
    try:
        quota = playbook_settings(policy_path).get("quota", {})
    except PlanError:
        # doctor and validate report an invalid playbooks copy; usage still answers
        return DEFAULT_CRITICAL_THRESHOLD, DEFAULT_STOP_THRESHOLD
    critical = number(quota.get("criticalThreshold", DEFAULT_CRITICAL_THRESHOLD))
    if critical is None or not 0 <= critical <= 100:
        raise PlanError("quota.criticalThreshold must be between 0 and 100")
    stop = number(quota.get("stopAt", max(DEFAULT_STOP_THRESHOLD, critical)))
    if stop is None or not critical <= stop <= 100:
        raise PlanError("quota.stopAt must be between quota.criticalThreshold and 100")
    return critical, stop


def local_clock(value: Any) -> str:
    stamp = timestamp(value)
    return stamp.astimezone().strftime("%H:%M") if stamp else "unknown"


def quota_window(percent: Any, reset: Any) -> Optional[Dict[str, Any]]:
    value, stamp = number(percent), timestamp(reset)
    if value is None or not math.isfinite(value) or not 0 <= value <= 100 or stamp is None:
        return None
    return {"usedPercent": round(value, 4), "resetsAt": stamp.isoformat()}


def claude_quota(values: Sequence[Any], observed_at: str) -> Optional[Dict[str, Any]]:
    event = next((value for value in reversed(values) if isinstance(value, dict)
                  and value.get("type") == "rate_limit_event"), None)
    if event is None:
        return None
    info = event.get("rate_limit_info")
    if not isinstance(info, dict):
        return None
    unified = info.get("unifiedWindows")
    unified = unified if isinstance(unified, dict) else {}
    windows = {}
    for key, name in CLAUDE_QUOTA_WINDOWS.items():
        raw = unified.get(key)
        if not isinstance(raw, dict):
            continue
        utilization = number(raw.get("utilization"))
        window = quota_window(utilization * 100 if utilization is not None else None, raw.get("resetsAt"))
        if window:
            windows[name] = window
    if not windows:
        return None
    return {"provider": "claude", "windows": windows, "observedAt": observed_at, "source": "stream-json"}


def agy_quota(values: Sequence[Any], observed_at: str) -> Optional[Dict[str, Any]]:
    event = next(
        (
            value
            for value in reversed(values)
            if isinstance(value, dict)
            and value.get("status") == "SUCCESS"
            and isinstance(value.get("command"), dict)
        ),
        None,
    )
    if event is None:
        return None
    data = event["command"].get("data")
    if not isinstance(data, dict) or not isinstance(data.get("groups"), list):
        return None
    windows = {}
    for group in data["groups"]:
        if not isinstance(group, dict) or not isinstance(group.get("buckets"), list):
            continue
        for bucket in group["buckets"]:
            if not isinstance(bucket, dict):
                continue
            name = AGY_QUOTA_WINDOWS.get(bucket.get("id"))
            remaining = number(bucket.get("remaining_fraction"))
            if name is None or remaining is None:
                continue
            window = quota_window((1.0 - remaining) * 100, bucket.get("reset_time"))
            if window:
                windows[name] = window
    if not windows:
        return None
    return {"provider": "agy", "windows": windows, "observedAt": observed_at, "source": "agy -p /usage"}


def codex_home() -> Path:
    return Path(os.environ.get("CODEX_HOME", str(Path.home() / ".codex"))).expanduser()


def codex_quota(thread_id: Optional[str] = None, path: Optional[Path] = None) -> Optional[Dict[str, Any]]:
    if path is not None:
        return codex_file_quota(path)
    try:
        paths = list((codex_home() / "sessions").glob("*/*/*/rollout-*.jsonl"))
    except OSError:
        return None

    def modified(item: Path) -> float:
        try:
            return item.stat().st_mtime
        except OSError:
            return 0.0

    # Codex Desktop leaves rollouts that hold only session_meta, so walk back to the newest reading.
    ranked = sorted(paths, key=lambda item: (bool(thread_id) and thread_id in item.name, modified(item)), reverse=True)
    for candidate in ranked[:CODEX_ROLLOUT_SCAN]:
        quota = codex_file_quota(candidate)
        if quota:
            return quota
    return None


def codex_file_quota(path: Path) -> Optional[Dict[str, Any]]:
    try:
        stat = path.stat()
        with path.open("rb") as handle:
            offset = max(0, stat.st_size - CODEX_TAIL_BYTES)
            handle.seek(offset)
            if offset:
                handle.readline()
            tail = handle.read(CODEX_TAIL_BYTES).decode("utf-8", errors="replace")
    except OSError:
        return None
    for line in reversed(tail.splitlines()):
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(event, dict):
            continue
        payload = event.get("payload")
        payload = payload if isinstance(payload, dict) else event
        limits = payload.get("rate_limits")
        if not isinstance(limits, dict) or limits.get("limit_id", "codex") != "codex":
            continue
        windows = {}
        for key in ("primary", "secondary"):
            raw = limits.get(key)
            if not isinstance(raw, dict):
                continue
            name = CODEX_QUOTA_WINDOWS.get(raw.get("window_minutes"))
            window = quota_window(raw.get("used_percent"), raw.get("resets_at"))
            if name and window:
                windows[name] = window
        if not windows:
            continue
        observed = timestamp(event.get("timestamp")) or timestamp(stat.st_mtime)
        return {"provider": "codex", "windows": windows, "observedAt": observed.isoformat(), "source": str(path)}
    return None


def usage_file(policy_path: Path) -> Dict[str, Any]:
    path = policy_path.with_name(USAGE_FILE)
    if not path.exists():
        return {"providers": {}, "samples": []}
    raw = read_json(path)
    if not isinstance(raw, dict) or not isinstance(raw.get("providers"), dict):
        raise PlanError(f"{path} must contain a providers object")
    for provider, reading in raw["providers"].items():
        if not isinstance(reading, dict) or not isinstance(reading.get("windows"), dict) or timestamp(reading.get("observedAt")) is None:
            raise PlanError(f"invalid cached quota reading for {provider} in {path}")
        for name, window in reading["windows"].items():
            if not isinstance(window, dict) or quota_window(window.get("usedPercent"), window.get("resetsAt")) is None:
                raise PlanError(f"invalid cached quota window for {provider}/{name} in {path}")
    samples = raw.get("samples", [])
    if not isinstance(samples, list) or not all(
        isinstance(sample, dict) and sample.get("provider") in QUOTA_PROVIDERS and isinstance(sample.get("perWorker"), dict)
        and all(number(value) is not None and value >= 0 for value in sample["perWorker"].values())
        for sample in samples
    ):
        raise PlanError(f"invalid quota samples in {path}")
    return {"providers": raw["providers"], "samples": samples}


def saved_usage(policy_path: Path) -> Dict[str, Any]:
    return usage_file(policy_path)["providers"]


def write_usage_file(policy_path: Path, data: Dict[str, Any]) -> None:
    path = policy_path.with_name(USAGE_FILE)
    temporary = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    try:
        temporary.parent.mkdir(parents=True, exist_ok=True)
        temporary.write_text(json.dumps({"version": 1, **data}, indent=2) + "\n", encoding="utf-8")
        os.replace(temporary, path)
    finally:
        if temporary.exists():
            temporary.unlink()


def save_usage(policy_path: Path, quota: Optional[Dict[str, Any]]) -> None:
    with USAGE_LOCK:
        data = usage_file(policy_path)
        providers = dict(data["providers"])
        if quota:
            provider = quota["provider"]
            previous = providers.get(provider, {})
            old = timestamp(previous.get("observedAt"))
            observed = timestamp(quota.get("observedAt"))
            if observed is None:
                raise PlanError("quota.observedAt must be an ISO timestamp")
            if old is None or observed >= old:
                providers[provider] = quota
        write_usage_file(policy_path, {**data, "providers": providers})


def save_quota_samples(policy_path: Path, samples: Sequence[Dict[str, Any]]) -> None:
    if not samples:
        return
    with USAGE_LOCK:
        data = usage_file(policy_path)
        write_usage_file(policy_path, {**data, "samples": [*data["samples"], *samples][-QUOTA_SAMPLE_LIMIT:]})


def usage_payload(
    policy_path: Path, refresh: bool = True, now: Optional[dt.datetime] = None,
    readings: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    current = now or dt.datetime.now(dt.timezone.utc)
    if refresh:
        save_usage(policy_path, codex_quota())
    threshold, stop = quota_thresholds(policy_path)
    readings = saved_usage(policy_path) if readings is None else readings
    providers = {}
    for provider in BUILTIN_PROVIDERS:
        reading = readings.get(provider, {})
        observed = timestamp(reading.get("observedAt"))
        age = max(0.0, (current - observed).total_seconds() / 60) if observed else None
        windows = {}
        for name, raw in reading.get("windows", {}).items():
            window = quota_window(raw.get("usedPercent"), raw.get("resetsAt"))
            if window is None:
                raise PlanError(f"invalid cached quota window for {provider}/{name}")
            reset = timestamp(window["resetsAt"]) <= current
            windows[name] = {**window, "usedPercent": 0 if reset else window["usedPercent"],
                             "observedAt": reading.get("observedAt"), "ageMinutes": round(age, 2) if age is not None else None,
                             "stale": age is None or age > USAGE_STALE_MINUTES, "reset": reset,
                             "low": not reset and window["usedPercent"] >= threshold,
                             "blocked": not reset and window["usedPercent"] >= stop}
        main = [windows[name] for name in MAIN_QUOTA_WINDOWS if name in windows]
        providers[provider] = {"windows": windows, "observedAt": reading.get("observedAt"),
            "ageMinutes": round(age, 2) if age is not None else None,
            "low": any(window["low"] for window in main), "blocked": any(window["blocked"] for window in main),
            "stale": age is None or age > USAGE_STALE_MINUTES, "source": reading.get("source"),
            "missing": not windows, "reset": any(window["reset"] for window in windows.values())}
    return {"version": 1, "criticalThreshold": threshold, "stopAt": stop,
            "cachePath": str(policy_path.with_name(USAGE_FILE)), "providers": providers}


EDITOR_TEMPLATE = Path(__file__).resolve().parent.parent / "assets" / "editor.html"
EDITOR_FILE = "alethe-playbooks.html"
EDITOR_PLAYBOOKS_SLOT = "\n__PLAYBOOKS_YAML__\n"
EDITOR_USAGE_SLOT = '<script type="application/json" id="live-usage">{}</script>'
EDITOR_PRICES_SLOT = '<script type="application/json" id="model-prices">{}</script>'
EDITOR_WINDOWS = {
    "claude": {"5h": "short", "week": "week", "opus": "opus"},
    "codex": {"5h": "short", "week": "week", "month": "month"},
    "agy": {"5h": "short", "week": "week", "argon": "argon"},
}


def editor_usage(usage: Dict[str, Any], providers: Sequence[str], now: Optional[dt.datetime] = None) -> Dict[str, Any]:
    current = now or dt.datetime.now(dt.timezone.utc)
    live = {}
    for provider, keys in EDITOR_WINDOWS.items():
        reading = usage["providers"].get(provider, {})
        if provider not in providers or reading.get("missing", True):
            continue
        windows = reading["windows"]
        entry: Dict[str, Any] = {key: round(windows[name]["usedPercent"]) if name in windows else 0 for name, key in keys.items()}
        cycle = windows.get("week") or windows.get("month")
        reset = timestamp(cycle["resetsAt"]) if cycle and not cycle["reset"] else None
        entry["reset"] = max(1, math.ceil((reset - current).total_seconds() / 3600)) if reset else None
        entry["expires"] = None
        live[provider] = entry
    return live


def script_safe(text: str) -> str:
    return re.sub(r"</(script)", r"<\\/\1", text, flags=re.IGNORECASE)


def write_editor(policy_path: Path, target: Optional[Path] = None) -> Dict[str, Any]:
    text, parsed = loaded_playbooks(policy_path)
    try:
        usage = editor_usage(usage_payload(policy_path), parsed.get("providers", []))
    except PlanError:
        # a broken usage cache only drops the live quota preset
        usage = {}
    try:
        models = load_prices(policy_path)["models"]
        prices = {key: {"input": entry["input"], "output": entry["output"]} for key, entry in models.items()}
    except PlanError:
        prices = {}
    page = read_playbooks(EDITOR_TEMPLATE)
    for slot in (EDITOR_PLAYBOOKS_SLOT, EDITOR_USAGE_SLOT, EDITOR_PRICES_SLOT):
        if page.count(slot) != 1:
            raise PlanError(f"the editor template at {EDITOR_TEMPLATE} has no {slot.strip()} slot")
    page = page.replace(EDITOR_PLAYBOOKS_SLOT, "\n" + script_safe(text.rstrip("\n")) + "\n", 1)
    page = page.replace(EDITOR_USAGE_SLOT, EDITOR_USAGE_SLOT.replace("{}", script_safe(json.dumps(usage))), 1)
    page = page.replace(EDITOR_PRICES_SLOT, EDITOR_PRICES_SLOT.replace("{}", script_safe(json.dumps(prices))), 1)
    path = (target or policy_path.with_name(EDITOR_FILE)).expanduser().resolve()
    atomic_write_text(path, page)
    return {"path": str(path), "playbooks": str(effective_playbooks_path(policy_path)),
            "saveTo": str(user_playbooks_path(policy_path)), "liveUsage": sorted(usage)}


REPORT_TEMPLATE = EDITOR_TEMPLATE.with_name("report.html")
REPORT_PAGE_FILE = "report.html"
REPORT_SLOT = "\n__REPORT_JSON__\n"


def write_report_page(report: Dict[str, Any], target: Path) -> Path:
    page = read_playbooks(REPORT_TEMPLATE)
    if page.count(REPORT_SLOT) != 1:
        raise PlanError(f"the report template at {REPORT_TEMPLATE} has no {REPORT_SLOT.strip()} slot")
    data = json.dumps(report, ensure_ascii=False).replace("</", "<\\/")
    path = target.expanduser().resolve()
    atomic_write_text(path, page.replace(REPORT_SLOT, "\n" + data + "\n", 1))
    return path


def open_page(path: Path) -> bool:
    try:
        if os.name == "nt":
            os.startfile(str(path))
            return True
        opener = shutil.which("open" if sys.platform == "darwin" else "xdg-open")
        if not opener:
            return False
        subprocess.Popen([opener, str(path)], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL, start_new_session=True)
        return True
    except OSError:
        return False


def worker_windows(worker: Dict[str, Any]) -> Tuple[str, ...]:
    model = str(worker.get("model") or "").lower()
    if worker["provider"] == "claude" and "opus" in model:
        return (*MAIN_QUOTA_WINDOWS, "opus")
    if worker["provider"] == "agy":
        if "argon" in model:
            return (*MAIN_QUOTA_WINDOWS, "argon")
        if any(token in model for token in AGY_THIRD_PARTY_MODELS):
            return ("3p-5h", "3p-week")
    return MAIN_QUOTA_WINDOWS


def quota_refusal(workers: Sequence[Dict[str, Any]], policy_path: Path) -> Optional[str]:
    usage = usage_payload(policy_path)
    for worker in workers:
        provider = worker["provider"]
        if provider not in QUOTA_PROVIDERS:
            continue
        reading = usage["providers"][provider]["windows"]
        blocked = [(name, reading[name]) for name in worker_windows(worker) if name in reading and reading[name]["blocked"]]
        if blocked:
            name, window = max(blocked, key=lambda item: item[1]["usedPercent"])
            return (f"{provider} is at {window['usedPercent']:g}% of its {name} window, at or past the "
                    f"{usage['stopAt']:g}% stop line (resets {local_clock(window['resetsAt'])}); ask the user to wait "
                    "for the reset, move the work to another provider, or confirm --allow-low-quota")
    return None


def probe_claude_quota(policy_path: Path) -> Optional[Dict[str, Any]]:
    worker = {"provider": "claude", "mode": "read-only", "model": CLAUDE_PROBE_MODEL, "effort": "low",
              "resume": None, "mcp": False}
    with tempfile.TemporaryDirectory(prefix="alethe-usage-") as folder:
        cwd = Path(folder)
        args, _, _, _ = build_invocation(worker, cwd, cwd, {}, threading.Lock(), CLAUDE_PROBE_SECONDS)
        try:
            completed = subprocess.run(args, input=CLAUDE_PROBE_PROMPT.encode("utf-8"), cwd=cwd,
                env=worker_environment("claude", load_policy(policy_path)["trust"]), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                timeout=CLAUDE_PROBE_SECONDS)
        except subprocess.TimeoutExpired as error:
            raise PlanError(f"Claude did not answer within {CLAUDE_PROBE_SECONDS} seconds") from error
        except OSError as error:
            raise PlanError(f"could not start Claude: {error}") from error
    quota = claude_quota(json_values(completed.stdout.decode("utf-8", errors="replace"), "jsonl"), now_iso())
    save_usage(policy_path, quota)
    return quota


def probe_agy_quota(policy_path: Path) -> Optional[Dict[str, Any]]:
    launch = launch_command(resolve_executable("agy"))
    args = [*launch, "-p", "/usage", "--output-format", "json", "--print-timeout", f"{AGY_PROBE_SECONDS}s"]
    folder = tempfile.mkdtemp(prefix="alethe-usage-")
    try:
        try:
            completed = subprocess.run(args, stdin=subprocess.DEVNULL, cwd=Path(folder),
                env=worker_environment("agy", load_policy(policy_path)["trust"]), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                timeout=AGY_PROBE_SECONDS)
        except subprocess.TimeoutExpired as error:
            raise PlanError(f"Antigravity did not answer within {AGY_PROBE_SECONDS} seconds") from error
        except OSError as error:
            raise PlanError(f"could not start Antigravity: {error}") from error
    finally:
        # On Windows agy can keep the folder busy for a moment; a leftover empty temp folder must not fail the probe.
        shutil.rmtree(folder, ignore_errors=True)
    quota = agy_quota(json_values(completed.stdout.decode("utf-8", errors="replace"), "json"), now_iso())
    save_usage(policy_path, quota)
    return quota


def quota_samples(
    workers: Sequence[Dict[str, Any]], outcomes: Sequence[Dict[str, Any]],
    before: Dict[str, Any], after: Dict[str, Any], started: dt.datetime,
) -> List[Dict[str, Any]]:
    ran = {outcome["id"] for outcome in outcomes if outcome["status"] != "skipped"}
    samples = []
    for provider in QUOTA_PROVIDERS:
        mine = [worker for worker in workers if worker["provider"] == provider and worker["id"] in ran]
        start, end = before.get(provider), after.get(provider)
        if not mine or not start or not end:
            continue
        opened, closed = timestamp(start["observedAt"]), timestamp(end["observedAt"])
        # Claude readings come only from workers, so an old one would hide the lead's own use
        if closed <= opened or (provider == "claude" and (started - opened).total_seconds() > USAGE_STALE_MINUTES * 60):
            continue
        windows = {}
        for name in MAIN_QUOTA_WINDOWS:
            first, last = start["windows"].get(name), end["windows"].get(name)
            if first and last and abs((timestamp(first["resetsAt"]) - timestamp(last["resetsAt"])).total_seconds()) <= QUOTA_WINDOW_SLACK_SECONDS:
                windows[name] = round(max(0.0, last["usedPercent"] - first["usedPercent"]) / len(mine), 4)
        if windows:
            models = {worker["model"] for worker in mine}
            samples.append({"provider": provider, "model": models.pop() if len(models) == 1 else None,
                            "workers": len(mine), "observedAt": end["observedAt"], "perWorker": windows})
    return samples


def quota_forecast(workers: Sequence[Dict[str, Any]], policy_path: Path, usage: Dict[str, Any]) -> Tuple[Dict[str, Any], List[str]]:
    samples = usage_file(policy_path)["samples"]
    forecast, warnings = {}, []
    for provider in QUOTA_PROVIDERS:
        mine = [worker for worker in workers if worker["provider"] == provider]
        if not mine:
            continue
        reading = usage["providers"][provider]
        history = [sample for sample in samples if sample["provider"] == provider]
        entry: Dict[str, Any] = {"workers": len(mine), "samples": len(history), "windows": {}}
        for name in MAIN_QUOTA_WINDOWS:
            if name not in reading["windows"]:
                continue
            window = reading["windows"][name]
            shares: Optional[List[float]] = []
            for worker in mine:
                same = [sample["perWorker"][name] for sample in history if sample["model"] == worker["model"] and name in sample["perWorker"]]
                pool = same if len(same) >= QUOTA_FORECAST_MIN_SAMPLES else [
                    sample["perWorker"][name] for sample in history if name in sample["perWorker"]]
                if len(pool) < QUOTA_FORECAST_MIN_SAMPLES:
                    shares = None
                    break
                recent = sorted(pool[-QUOTA_FORECAST_SAMPLES:])
                shares.append(recent[len(recent) // 2])
            projected = round(sum(shares), 1) if shares is not None else None
            after = round(window["usedPercent"] + projected, 1) if projected is not None else None
            entry["windows"][name] = {"usedPercent": window["usedPercent"], "projectedPercent": projected,
                                      "afterPercent": after, "resetsAt": window["resetsAt"], "stale": window["stale"]}
            if after is not None and after >= usage["stopAt"] and not window["blocked"]:
                warnings.append(f"{provider} may use about {projected:g}% of its {name} window in this wave, from "
                                f"{len(history)} past waves: {window['usedPercent']:g}% now would reach {after:g}%, past the "
                                f"{usage['stopAt']:g}% stop line before the {local_clock(window['resetsAt'])} reset; ask the user first")
        forecast[provider] = entry
    return forecast, warnings


def usage_summary(payload: Dict[str, Any]) -> List[str]:
    lines = []
    for provider, reading in payload["providers"].items():
        if provider not in ("claude", "codex") and reading["missing"]:
            continue
        parts = []
        for name, window in reading["windows"].items():
            reset = timestamp(window["resetsAt"]).astimezone().strftime("%H:%M")
            parts.append(f"{name} {window['usedPercent']:g}% (reset passed)" if window["reset"]
                         else f"{name} {window['usedPercent']:g}% (resets {reset})")
        detail = "; ".join(parts) if parts else "no reading"
        flags = [name for name in ("low", "blocked", "stale") if reading[name]]
        lines.append(f"Usage {provider}: {detail}" + (f" [{', '.join(flags)}]" if flags else ""))
    return lines


def worker_quota(provider: str, values: Sequence[Any], policy_path: Path) -> Optional[Dict[str, Any]]:
    quota = claude_quota(values, now_iso()) if provider == "claude" else None
    if provider == "codex":
        quota = codex_quota(extract_session(values))
    save_usage(policy_path, quota)
    return quota


PRICE_RANKS = ("low", "mid", "high")
CLI_COST_LOW = 1
CLI_COST_HIGH = 3


def load_prices(policy_path: Path) -> Dict[str, Any]:
    bundled = Path(__file__).resolve().parent.parent / PRICES_FILE
    raw = read_json(bundled)
    if not isinstance(raw, dict) or raw.get("version") != 1 or raw.get("currency") != "USD" or raw.get("unit") != "per 1M tokens":
        raise PlanError(f"invalid price table: {bundled}")
    models = raw.get("models")
    if not isinstance(models, dict):
        raise PlanError(f"{bundled} must contain a models object")
    models = dict(models)
    billing = {}
    override = policy_path.with_name(USER_PRICES_FILE)
    if override.exists():
        user = read_json(override)
        if not isinstance(user, dict) or not isinstance(user.get("models", {}), dict) or not isinstance(user.get("billing", {}), dict):
            raise PlanError(f"{override} must contain models and billing objects")
        for key, entry in user.get("models", {}).items():
            if not isinstance(entry, dict):
                raise PlanError(f"price for {key} must be an object")
            models[key] = {**models.get(key, {}), **entry}
        billing = user.get("billing", {})
    for provider, mode in billing.items():
        if mode not in ("subscription", "api"):
            raise PlanError(f"billing for {provider} must be subscription or api")
    for key, entry in models.items():
        if "/" not in key or not isinstance(entry, dict):
            raise PlanError(f"invalid model price: {key}")
        for name in ("input", "output", "cacheRead", "cacheWrite"):
            value = number(entry.get(name))
            if name not in entry and name not in ("input", "output"):
                continue
            if value is None or not math.isfinite(value) or value < 0:
                raise PlanError(f"price {key}.{name} must be a nonnegative number")
        try:
            dt.date.fromisoformat(entry["asOf"])
        except (KeyError, TypeError, ValueError):
            raise PlanError(f"price {key}.asOf must be YYYY-MM-DD")
        if not isinstance(entry.get("source"), str) or not entry["source"].startswith("https://"):
            raise PlanError(f"price {key}.source must be an HTTPS URL")
    return {**raw, "models": models, "billing": billing, "overridePath": str(override)}


def playbook_model_inventory(policy_path: Path) -> Dict[str, Dict[str, Optional[float]]]:
    text = read_playbooks(effective_playbooks_path(policy_path))
    inventory: Dict[str, Dict[str, Optional[float]]] = {}
    section = provider = model = None
    provider_indent = -1
    for line in text.splitlines():
        clean = line.split("#", 1)[0].rstrip()
        if not clean.strip():
            continue
        indent = len(clean) - len(clean.lstrip())
        if indent == 0:
            section = clean.split(":", 1)[0]
            provider = model = None
            continue
        if section not in ("models", "tiers"):
            continue
        content = clean.strip()
        head = re.match(r"([\w.-]+):\s*(.*)", content)
        if head and (head.group(1) in BUILTIN_PROVIDERS or head.group(1) in PROVIDER_ALIASES or (section == "models" and indent == 2)):
            provider = PROVIDER_ALIASES.get(head.group(1), head.group(1))
            provider_indent = indent
            model = None
            inventory.setdefault(provider, {})
            rest = head.group(2)
            if section == "models" and rest.startswith("["):
                for item in re.findall(r"\{[^}]*\}|[^,\[\]]+", rest[1:-1]):
                    match = re.search(r"\bid:\s*['\"]?([\w./:-]+)", item)
                    name = match.group(1) if match else item.strip().strip("'\"")
                    cost = re.search(r"\b(?:cost|costMultiplier):\s*([\d.]+)", item)
                    if name:
                        inventory[provider][name] = float(cost.group(1)) if cost else None
        if provider is None:
            continue
        match = re.search(r"\b(?:model|id):\s*['\"]?([\w./:-]+)", content)
        if match:
            model = match.group(1)
            inventory[provider].setdefault(model, None)
        if section == "models" and indent > provider_indent and not match:
            item = re.match(r"-\s+['\"]?([\w./:-]+)['\"]?\s*$", content)
            mapped = re.match(r"['\"]?([\w./-]+)['\"]?:\s*\{", content)
            if item or mapped:
                model = (item or mapped).group(1)
                inventory[provider].setdefault(model, None)
        cost = re.search(r"\b(?:cost|costMultiplier):\s*([\d.]+)", content)
        if model and cost:
            inventory[provider][model] = float(cost.group(1))
    return inventory


def models_payload(policy_path: Path, now: Optional[dt.datetime] = None) -> Dict[str, Any]:
    current = now or dt.datetime.now(dt.timezone.utc)
    table = load_prices(policy_path)
    inventory = playbook_model_inventory(policy_path)
    cache = read_optional_json(codex_home() / "models_cache.json")
    cached = cache.get("models", []) if isinstance(cache, dict) else []
    for entry in cached if isinstance(cached, list) else []:
        name = entry.get("slug") or entry.get("id") if isinstance(entry, dict) else None
        if isinstance(name, str):
            inventory.setdefault("codex", {}).setdefault(name, None)
    for key in table["models"]:
        provider, model = key.split("/", 1)
        inventory.setdefault(provider, {}).setdefault(model, None)
    providers = {}
    for provider in dict.fromkeys((*BUILTIN_PROVIDERS, *inventory)):
        known = inventory.get(provider, {})
        scores = sorted({entry["input"] + entry["output"] for key, entry in table["models"].items()
                         if key.split("/", 1)[0] == provider})
        models = []
        for model, multiplier in sorted(known.items()):
            price = table["models"].get(f"{provider}/{model}")
            rank = None
            if price:
                score = price["input"] + price["output"]
                index = scores.index(score)
                rank = PRICE_RANKS[min(len(PRICE_RANKS)-1, index * len(PRICE_RANKS) // len(scores))]
            if multiplier is not None:
                rank = "low" if multiplier <= CLI_COST_LOW else "high" if multiplier >= CLI_COST_HIGH else "mid"
            models.append({"model": model, "input": price["input"] if price else None,
                "output": price["output"] if price else None, "cacheRead": price.get("cacheRead") if price else None,
                "cacheWrite": price.get("cacheWrite") if price else None, "rank": rank,
                "costMultiplier": multiplier, "asOf": price["asOf"] if price else None,
                "stale": (current.date() - dt.date.fromisoformat(price["asOf"])).days > PRICE_STALE_DAYS if price else False,
                "missing": price is None, "source": price["source"] if price else None})
        providers[provider] = {"billing": table["billing"].get(provider), "models": models}
    return {"version": 1, "currency": table["currency"], "unit": table["unit"],
            "overridePath": table["overridePath"], "providers": providers}


def preview_usage_cost(workers: Sequence[Dict[str, Any]], policy_path: Path) -> Dict[str, Any]:
    table = load_prices(policy_path)
    usage = usage_payload(policy_path, refresh=False)
    warnings = []
    estimates = []
    for worker in workers:
        provider = worker["provider"]
        price = table["models"].get(f"{provider}/{worker['model']}")
        estimates.append({"listPriceEstimateUsd": round(worker["estimatedPromptTokens"] * price["input"] / TOKENS_PER_MILLION, 8) if price else None,
                          "listPriceAsOf": price["asOf"] if price else None})
        reading = usage["providers"].get(provider, {})
        low_windows = [name for name in worker_windows(worker) if name in reading.get("windows", {}) and reading["windows"][name]["low"]]
        if not low_windows:
            continue
        name = max(low_windows, key=lambda name: reading["windows"][name]["usedPercent"])
        window = reading["windows"][name]
        reset = timestamp(window["resetsAt"]).astimezone().strftime("%H:%M")
        warning = f"{worker['id']}: {provider} is at {window['usedPercent']:g}% of its {name} window (resets {reset})"
        alternatives = [(other, max((entry["windows"][key]["usedPercent"] for key in MAIN_QUOTA_WINDOWS if key in entry["windows"]), default=0))
                        for other, entry in usage["providers"].items() if other != provider and not entry["missing"]
                        and not entry["low"] and not entry["stale"]]
        if window["blocked"]:
            warning += f", past the {usage['stopAt']:g}% stop line, so run refuses it; ask the user"
        if alternatives:
            other, percent = min(alternatives, key=lambda item: item[1])
            warning += f"; consider {other} at {percent:g}%"
        if reading["stale"]:
            warning += "; reading is stale"
        warnings.append(warning)
    forecast, forecast_warnings = quota_forecast(workers, policy_path, usage)
    values = [entry["listPriceEstimateUsd"] for entry in estimates]
    return {"workers": estimates, "warnings": warnings + forecast_warnings, "quotaForecast": forecast,
        "total": round(sum(values), 8) if values and all(value is not None for value in values) else None,
        "asOf": sorted({entry["listPriceAsOf"] for entry in estimates if entry["listPriceAsOf"]}),
        "label": "Standard short-context API list-price estimate for prompt input only; excludes output, cache and provider-side context; not CLI-reported cost"}


def normalized_strategy(value: Any, label: str) -> str:
    strategy = require_string(value, label).lower()
    strategy = STRATEGY_ALIASES.get(strategy, strategy)
    if strategy not in STRATEGIES:
        raise PlanError(f"{label} must be one of {', '.join(STRATEGIES)}")
    return strategy


def validate_provider_list(value: Any, label: str, *, allow_empty: bool) -> List[str]:
    if not isinstance(value, list):
        raise PlanError(f"{label} must be an array")
    providers: List[str] = []
    for raw in value:
        provider = require_string(raw, label).lower()
        provider = PROVIDER_ALIASES.get(provider, provider)
        if provider not in BUILTIN_PROVIDERS:
            raise PlanError(f"{label} contains unsupported provider {provider}")
        if provider not in providers:
            providers.append(provider)
    if not allow_empty and not providers:
        raise PlanError(f"{label} must contain at least one provider")
    return providers


def validate_budget(raw: Any, label: str) -> Dict[str, Any]:
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        raise PlanError(f"{label} must be an object")
    unknown = set(raw) - set(BUDGET_FIELDS)
    if unknown:
        raise PlanError(f"{label} has unknown fields: {', '.join(sorted(unknown))}")
    budget: Dict[str, Any] = {}
    max_calls = raw.get("maxCalls")
    if max_calls is not None:
        if not isinstance(max_calls, int) or isinstance(max_calls, bool):
            raise PlanError(f"{label}.maxCalls must be an integer")
        if not 1 <= max_calls <= MAX_BUDGET_CALLS:
            raise PlanError(f"{label}.maxCalls must be between 1 and {MAX_BUDGET_CALLS}")
        budget["maxCalls"] = max_calls
    max_wall = raw.get("maxWallSeconds")
    if max_wall is not None:
        if not isinstance(max_wall, int) or isinstance(max_wall, bool):
            raise PlanError(f"{label}.maxWallSeconds must be an integer")
        if not 1 <= max_wall <= 86400:
            raise PlanError(f"{label}.maxWallSeconds must be between 1 and 86400")
        budget["maxWallSeconds"] = max_wall
    max_tokens = raw.get("maxEstimatedPromptTokens")
    if max_tokens is not None:
        if not isinstance(max_tokens, int) or isinstance(max_tokens, bool) or max_tokens < 1:
            raise PlanError(f"{label}.maxEstimatedPromptTokens must be a positive integer")
        budget["maxEstimatedPromptTokens"] = max_tokens
    max_cost = raw.get("maxReportedCostUsd")
    if max_cost is not None:
        if not isinstance(max_cost, (int, float)) or isinstance(max_cost, bool) or max_cost <= 0:
            raise PlanError(f"{label}.maxReportedCostUsd must be a positive number")
        budget["maxReportedCostUsd"] = max_cost
    max_reported = raw.get("maxReportedTokens")
    if max_reported is not None:
        if not isinstance(max_reported, int) or isinstance(max_reported, bool) or max_reported < 1:
            raise PlanError(f"{label}.maxReportedTokens must be a positive integer")
        budget["maxReportedTokens"] = max_reported
    return budget


def estimated_prompt_tokens(text: str) -> int:
    """Prompt-only chars/4 heuristic; provider-side context is additional and not estimable."""
    return max(1, -(-len(text) // 4))


RAW_TOKEN_PARTS = ("input_tokens", "output_tokens", "cached_input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")


def normalized_usage(usage: Dict[str, Any]) -> Dict[str, Any]:
    if not any(key in usage for key in TOKEN_PARTS + RAW_TOKEN_PARTS):
        return dict(usage)
    for key in TOKEN_PARTS + RAW_TOKEN_PARTS:
        if key not in usage:
            continue
        value = number(usage[key])
        if value is None or not math.isfinite(value) or value < 0 or int(value) != value:
            raise PlanError(f"usage.{key} must be a nonnegative integer")
    if any(key in usage for key in TOKEN_PARTS):
        return {key: int(usage.get(key, 0)) for key in TOKEN_PARTS}
    cached = int(usage.get("cached_input_tokens", 0))
    uncached = int(usage.get("input_tokens", 0)) - cached
    if uncached < 0:
        raise PlanError("usage.cached_input_tokens exceeds input_tokens")
    return {
        "inputTokens": uncached,
        "cacheReadTokens": int(usage.get("cache_read_input_tokens", cached)),
        "cacheWriteTokens": int(usage.get("cache_creation_input_tokens", 0)),
        "outputTokens": int(usage.get("output_tokens", 0)),
    }


def reported_total_tokens(usage: Any) -> Optional[int]:
    if not isinstance(usage, dict) or not usage:
        return None
    if any(key in usage for key in TOKEN_PARTS + ("input_tokens", "output_tokens", "cached_input_tokens",
                                               "cache_creation_input_tokens", "cache_read_input_tokens")):
        parts = normalized_usage(usage)
        return parts["inputTokens"] + parts["cacheWriteTokens"] + parts["outputTokens"]
    for key in ("total_tokens", "totalTokens"):
        value = number(usage.get(key))
        if value is not None:
            return int(value)
    return None


def validate_model_tiers(raw: Any, label: str) -> Dict[str, Any]:
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        raise PlanError(f"{label} must be an object")
    unknown = set(raw) - set(MODEL_TIER_KEYS)
    if unknown:
        raise PlanError(f"{label} has unknown tiers: {', '.join(sorted(unknown))}")
    tiers: Dict[str, Any] = {}
    for tier, mapping in raw.items():
        if not isinstance(mapping, dict):
            raise PlanError(f"{label}.{tier} must be an object")
        entries: Dict[str, Any] = {}
        for raw_provider, spec in mapping.items():
            provider = PROVIDER_ALIASES.get(str(raw_provider).lower(), str(raw_provider).lower())
            if provider not in BUILTIN_PROVIDERS:
                raise PlanError(f"{label}.{tier} contains unsupported provider {provider}")
            if not isinstance(spec, dict):
                raise PlanError(f"{label}.{tier}.{provider} must be an object")
            unknown_spec = set(spec) - {"model", "effort"}
            if unknown_spec:
                raise PlanError(
                    f"{label}.{tier}.{provider} has unknown fields: {', '.join(sorted(unknown_spec))}"
                )
            model = optional_name(spec.get("model"), f"{label}.{tier}.{provider}.model")
            effort = optional_name(spec.get("effort"), f"{label}.{tier}.{provider}.effort")
            if not model and not effort:
                raise PlanError(f"{label}.{tier}.{provider} must set model or effort")
            entries[provider] = {
                key: value for key, value in (("model", model), ("effort", effort)) if value
            }
        if entries:
            tiers[tier] = entries
    return tiers


def resolve_model_tier(
    worker: Dict[str, Any], policy: Dict[str, Any], settings: Dict[str, Any]
) -> Dict[str, Any]:
    tier = worker["tier"]
    provider = worker.get("adapter") or worker["provider"]
    spec = {
        **settings["tiers"].get(tier, {}).get(provider, {}),
        **policy["modelTiers"].get(tier, {}).get(provider, {}),
        **{key: worker[key] for key in ("model", "effort") if worker[key]},
    }
    if worker.get("effortCleared"):
        spec.pop("effort", None)
    parts = ", ".join(f"{key} {value}" for key, value in spec.items())
    note = f"tier {tier} on {provider}: {parts}" if parts else f"tier {tier}: no model configured for {provider}"
    return {**worker, "model": spec.get("model"), "effort": spec.get("effort"), "modelNote": note}


def validate_trust(raw: Any) -> Dict[str, Any]:
    raw = {} if raw is None else raw
    if not isinstance(raw, dict) or set(raw) - {"allowUnsafe", "cwdRoots", "workerEnv", "deniedCommands"}:
        raise PlanError("policy.trust must be an object with allowUnsafe, cwdRoots, workerEnv and deniedCommands only")
    unsafe = raw.get("allowUnsafe", False)
    if type(unsafe) is not bool:
        raise PlanError("policy.trust.allowUnsafe must be a boolean")
    roots, environment = raw.get("cwdRoots", []), raw.get("workerEnv", [])
    if not isinstance(roots, list) or any(not isinstance(root, str) or not root.strip()
            or not Path(root).expanduser().is_absolute() for root in roots):
        raise PlanError("policy.trust.cwdRoots must list absolute directory paths")
    if not isinstance(environment, list) or any(not isinstance(name, str)
            or re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", name) is None for name in environment):
        raise PlanError("policy.trust.workerEnv must list environment variable names")
    denied = raw.get("deniedCommands")
    if denied is not None and (not isinstance(denied, list) or any(not isinstance(command, str)
            or not command.strip() or re.search(r"[()\r\n]", command) for command in denied)):
        raise PlanError("policy.trust.deniedCommands must list command names without parentheses")
    trust = {"allowUnsafe": unsafe, "cwdRoots": [str(Path(root).expanduser().resolve()) for root in roots],
             "workerEnv": list(dict.fromkeys(environment))}
    if denied is not None:
        trust["deniedCommands"] = list(dict.fromkeys(command.strip() for command in denied))
    return trust


def validate_policy(raw: Any) -> Dict[str, Any]:
    if not isinstance(raw, dict):
        raise PlanError("policy must be a JSON object")
    unknown = set(raw) - set(DEFAULT_POLICY)
    if unknown:
        raise PlanError(f"unknown policy fields: {', '.join(sorted(unknown))}")
    if raw.get("version", POLICY_VERSION) != POLICY_VERSION:
        raise PlanError(f"policy.version must be {POLICY_VERSION}")
    onboarded = raw.get("onboarded", False)
    if not isinstance(onboarded, bool):
        raise PlanError("policy.onboarded must be a boolean")
    backend = raw.get("backend", DEFAULT_POLICY["backend"])
    if backend not in ("auto", "skill", "mcp"):
        raise PlanError("policy.backend must be auto, skill or mcp")
    provider_switch = raw.get("providerSwitch", DEFAULT_POLICY["providerSwitch"])
    if provider_switch not in ("ask", "automatic", "never"):
        raise PlanError("policy.providerSwitch must be ask, automatic or never")
    max_workers = raw.get("maxWorkers", DEFAULT_POLICY["maxWorkers"])
    max_concurrent = raw.get("maxConcurrent", DEFAULT_POLICY["maxConcurrent"])
    for label, value in (("maxWorkers", max_workers), ("maxConcurrent", max_concurrent)):
        if not isinstance(value, int) or isinstance(value, bool) or not 1 <= value <= MAX_WORKERS:
            raise PlanError(f"policy.{label} must be between 1 and {MAX_WORKERS}")
    return {
        "version": POLICY_VERSION,
        "onboarded": onboarded,
        "backend": backend,
        "defaultStrategy": normalized_strategy(
            raw.get("defaultStrategy", DEFAULT_POLICY["defaultStrategy"]),
            "policy.defaultStrategy",
        ),
        "providerSwitch": provider_switch,
        "providerOrder": validate_provider_list(
            raw.get("providerOrder", DEFAULT_POLICY["providerOrder"]),
            "policy.providerOrder",
            allow_empty=False,
        ),
        "conserveProviders": validate_provider_list(
            raw.get("conserveProviders", DEFAULT_POLICY["conserveProviders"]),
            "policy.conserveProviders",
            allow_empty=True,
        ),
        "maxWorkers": max_workers,
        "maxConcurrent": max_concurrent,
        "budget": validate_budget(raw.get("budget"), "policy.budget"),
        "modelTiers": validate_model_tiers(raw.get("modelTiers"), "policy.modelTiers"),
        "trust": validate_trust(raw.get("trust")),
    }


def load_policy(path: Path) -> Dict[str, Any]:
    if not path.exists():
        return copy.deepcopy(DEFAULT_POLICY)
    return validate_policy(read_json(path))


def save_policy(path: Path, policy: Dict[str, Any]) -> None:
    atomic_write_json(path, validate_policy(policy))


def available_builtin_providers() -> List[str]:
    commands = {"agy": "agy"}
    return [
        provider
        for provider in BUILTIN_PROVIDERS
        if shutil.which(commands.get(provider, provider)) is not None
    ]


def choose_provider(requested: str, worker: Dict[str, Any], policy: Dict[str, Any]) -> str:
    if requested == "custom":
        return requested
    available = available_builtin_providers()
    conserved = set(policy["conserveProviders"])
    read_only = worker.get("mode") == "read-only"
    candidates = [
        provider
        for provider in policy["providerOrder"]
        if provider in available
        and provider not in conserved
        and (not read_only or PROVIDER_CAPABILITIES[provider]["readOnly"])
    ]
    if worker.get("resume") and requested == "auto":
        raise PlanError(
            f"worker {worker['id']} must name the provider that owns its resumed session"
        )
    if requested == "auto":
        if worker.get("model") or worker.get("effort"):
            raise PlanError(f"worker {worker['id']} cannot combine provider auto with model or effort")
        if not candidates:
            needed = "read-only " if read_only else ""
            raise PlanError(f"no unconserved built-in provider can run a {needed}worker")
        return candidates[0]
    if requested not in conserved:
        return requested
    switch = policy["providerSwitch"]
    if switch == "never":
        return requested
    if switch == "ask":
        raise PlanError(
            f"provider {requested} is marked for conservation; choose another provider or enable automatic switching"
        )
    alternatives = [provider for provider in candidates if provider != requested]
    if not alternatives:
        raise PlanError(f"no available provider can replace conserved provider {requested}")
    if worker.get("model") or worker.get("effort") or worker.get("resume"):
        raise PlanError(
            f"worker {worker['id']} pins provider-specific state and cannot switch automatically"
        )
    return alternatives[0]


def infer_strategy(workers: Sequence[Dict[str, Any]]) -> Tuple[str, str]:
    if len(workers) == 1:
        if workers[0].get("resume"):
            return "rescue", "one resumed worker session"
        return "economy", "one new worker"
    if all(worker["mode"] == "read-only" for worker in workers):
        return "research", f"{len(workers)} read-only workers"
    writers = [worker for worker in workers if worker["mode"] == "write"]
    if len(writers) >= 2 and all(worker["isolate"] for worker in writers):
        return "parallel", f"{len(writers)} isolated writers"
    return "balanced", "mixed modes or a non-isolated writer"


def enforce_strategy(
    requested: str,
    workers: Sequence[Dict[str, Any]],
    requested_concurrency: Optional[int],
    policy: Dict[str, Any],
) -> Tuple[str, int]:
    strategy = infer_strategy(workers)[0] if requested == "auto" else requested
    rules = STRATEGIES[strategy]
    max_workers = min(rules["maxWorkers"], policy["maxWorkers"])
    if len(workers) > max_workers:
        raise PlanError(f"strategy {strategy} allows at most {max_workers} workers")
    if strategy == "research" and any(worker["mode"] != "read-only" for worker in workers):
        raise PlanError("strategy research accepts read-only workers only")
    if strategy == "parallel" and any(
        worker["mode"] == "write" and not worker["isolate"] for worker in workers
    ):
        raise PlanError("strategy parallel requires every writer to use isolate: true")
    if strategy == "rescue" and (len(workers) != 1 or not workers[0].get("resume")):
        raise PlanError("strategy rescue requires exactly one worker with resume")
    concurrency = requested_concurrency or rules["maxConcurrent"]
    concurrency = min(concurrency, rules["maxConcurrent"], policy["maxConcurrent"])
    return strategy, concurrency


def require_string(value: Any, label: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise PlanError(f"{label} must be a non-empty string")
    return value.strip()


def inside_git_checkout(path: Path) -> bool:
    return any((folder / ".git").exists() for folder in (path, *path.parents))


def optional_name(value: Any, label: str) -> Optional[str]:
    if value is None:
        return None
    text = require_string(value, label)
    if not SAFE_NAME_PATTERN.fullmatch(text) or text.startswith("-"):
        raise PlanError(f"{label} contains unsafe characters")
    return text


def optional_note(value: Any, label: str, limit: int) -> Optional[str]:
    if value is None:
        return None
    text = " ".join(require_string(value, label).split())
    if len(text) > limit:
        raise PlanError(f"{label} must be at most {limit} characters")
    return text


def normalized_provider(value: Any, adapters: Sequence[str] = ()) -> str:
    provider = require_string(value, "worker.provider").lower()
    provider = PROVIDER_ALIASES.get(provider, provider)
    if provider != "auto" and provider not in PROVIDER_CAPABILITIES and provider not in adapters:
        raise PlanError(f"unsupported provider {provider}; use provider custom for another CLI, "
                        "or name a CLI recorded under adapters in the playbooks file")
    return provider


def adapter_worker(item: Dict[str, Any], adapter_id: str, adapter: Dict[str, Any], worker_id: str) -> Dict[str, Any]:
    given = [field for field in ADAPTER_WORKER_FIELDS if field in item]
    if given:
        raise PlanError(f"worker {worker_id} takes {', '.join(given)} from adapters.{adapter_id}; "
                        "drop them, or use provider custom to set them by hand")
    return {
        **{field: adapter[field] for field in ADAPTER_WORKER_FIELDS if field in adapter},
        "allowUnsafe": item.get("allowUnsafe", False),
    }


def validate_relative_path(value: Any, label: str) -> str:
    text = require_string(value, label).replace("\\", "/")
    path = Path(text)
    if any(character in text for character in UNSAFE_SEED_CHARACTERS) or path.is_absolute() or any(part in ("", ".", "..") for part in path.parts):
        raise PlanError(f"{label} must be a safe relative path")
    return text


def load_task(worker: Dict[str, Any], plan_dir: Path, orchestration: Optional[Path] = None) -> str:
    inline = worker.get("task")
    task_file = worker.get("taskFile")
    if (inline is None) == (task_file is None):
        raise PlanError(f"worker {worker.get('id', '?')} must set exactly one of task or taskFile")
    if inline is not None:
        task = require_string(inline, "worker.task")
    else:
        path = Path(require_string(task_file, "worker.taskFile"))
        if not path.is_absolute():
            path = plan_dir / path
        path = path.resolve()
        roots = [plan_dir, *([orchestration] if orchestration is not None else [])]
        if not any(is_inside(path, root) for root in roots):
            raise PlanError(f"taskFile {path} escapes the plan directory or orchestration folder; copy the brief into one of them")
        try:
            task = path.read_text(encoding="utf-8").strip()
        except OSError as error:
            raise PlanError(f"cannot read task file {path}: {error}") from error
        if not task:
            raise PlanError(f"task file {path} is empty")
    return f"{task.rstrip()}\n\n{WORKER_CONTRACT}\n"


def phase_providers(settings: Dict[str, Any], playbook: Optional[str], phase: Optional[str]) -> Optional[Dict[str, Any]]:
    book = (settings.get("playbooks") or {}).get(playbook) if playbook and phase else None
    if not isinstance(book, dict):
        return None
    phases = {step.get("id"): step for step in book.get("phases", []) if isinstance(step, dict)}
    matches = [key for key in phases if isinstance(key, str) and (phase == key or phase.startswith(key + "-"))]
    if not matches:
        return None
    step = phases[max(matches, key=len)]
    provider = step.get("provider")
    if step.get("who") == "lead" or provider in (None, "auto"):
        return None
    allowed = [provider]
    for rule in step.get("rules", []):
        use = rule.get("use") if isinstance(rule, dict) else None
        switched = use.get("provider") if isinstance(use, dict) else None
        if switched and switched not in allowed:
            allowed.append(switched)
    return {"phase": f"{playbook}/{step['id']}", "providers": allowed}


def command_name(command: str) -> str:
    return Path(command.replace("\\", "/")).stem.casefold()


def worker_provider_label(worker: Dict[str, Any], adapters: Dict[str, Any]) -> str:
    if worker.get("adapter"):
        return worker["adapter"]
    if worker["provider"] != "custom":
        return worker["provider"]
    name = command_name(worker["command"])
    for adapter_id, adapter in adapters.items():
        if isinstance(adapter, dict) and isinstance(adapter.get("command"), str) and command_name(adapter["command"]) == name:
            return adapter_id
    return Path(worker["command"]).stem


def phase_provider_warnings(
    check: Optional[Dict[str, Any]], workers: Sequence[Dict[str, Any]], adapters: Dict[str, Any]
) -> List[str]:
    if not check:
        return []
    warnings = []
    for worker in workers:
        label = worker_provider_label(worker, adapters)
        if label in check["providers"]:
            continue
        warnings.append(
            f"{worker['id']} runs on {label}, but phase {check['phase']} names {listed(check['providers'])}; "
            "use that provider, or say in the worker's why what made you switch"
        )
    return warnings


def model_efforts(settings: Dict[str, Any], provider: str, model: Optional[str]) -> Optional[List[str]]:
    for entry in (settings.get("models") or {}).get(provider) or []:
        if isinstance(entry, dict) and entry.get("id") == model and isinstance(entry.get("efforts"), list):
            return list(entry["efforts"])
    return None


def provider_efforts(
    settings: Dict[str, Any], provider: str, model: Optional[str]
) -> Tuple[Optional[List[str]], str]:
    adapter = (settings.get("adapters") or {}).get(provider)
    if isinstance(adapter, dict) and not adapter.get("effortFlag"):
        return [], f"adapters.{provider} has no effortFlag"
    if not PROVIDER_CAPABILITIES.get(provider, {}).get("effort", True):
        return [], f"{provider} takes no effort"
    if provider == "opencode" and not model:
        return [], "opencode takes an effort only as a #variant of a named model"
    efforts = model_efforts(settings, provider, model)
    if efforts is None:
        return None, ""
    shown = model or "its default model"
    return efforts, f"{provider} {shown} takes " + (listed(efforts) if efforts else "no effort")


def closest_effort(effort: str, choices: Sequence[str]) -> Optional[str]:
    ranks = {name: index for index, name in enumerate(EFFORT_ORDER)}
    known = [name for name in choices if name in ranks]
    if effort not in ranks or not known:
        return None
    wanted = ranks[effort]
    return min(known, key=lambda name: (abs(ranks[name] - wanted), -ranks[name]))


def effort_decision(worker: Dict[str, Any], settings: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    effort = worker["effort"]
    if not effort:
        return None
    key = worker.get("adapter") or worker["provider"]
    supported, reason = provider_efforts(settings, key, worker["model"])
    if supported is None or effort in supported:
        return None
    models = [
        entry["id"] for entry in (settings.get("models") or {}).get(key) or []
        if isinstance(entry, dict) and entry.get("id") != worker["model"]
        and effort in (provider_efforts(settings, key, entry.get("id"))[0] or [])
    ]
    providers = []
    for other in settings.get("providers", []):
        if other == key:
            continue
        if worker["mode"] == "read-only" and other in (settings.get("adapters") or {}):
            continue
        spec = settings["tiers"].get(worker["tier"], {}).get(other, {})
        efforts, _ = provider_efforts(settings, other, spec.get("model"))
        if efforts is None or effort in efforts:
            providers.append({"provider": other, "model": spec.get("model"), "verified": efforts is not None})
    default_effort = closest_effort(effort, supported)
    return {
        "worker": worker["id"],
        "kind": "effort",
        "provider": key,
        "model": worker["model"],
        "effort": effort,
        "reason": reason,
        "options": {"effort": supported, "model": models, "provider": providers},
        "default": {"effort": default_effort},
        "defaultLabel": (f"run {worker['id']} at effort {default_effort}" if default_effort
                         else f"run {worker['id']} with no effort flag (plan effort: null)"),
        "askSeconds": EFFORT_DECISION_SECONDS,
    }


def decision_refusal(plan: Dict[str, Any]) -> Optional[str]:
    decisions = plan.get("decisions") or []
    if not decisions:
        return None
    parts = [f"{item['worker']}: effort {item['effort']} is not available ({item['reason']})" for item in decisions]
    return ("; ".join(parts) + ". Ask the user to change the provider, effort or model (dry-run lists the options "
            f"under decisions); after {EFFORT_DECISION_SECONDS} seconds without an answer apply each default, "
            "then edit the plan")


def validate_plan(
    raw: Any,
    plan_path: Path,
    policy: Optional[Dict[str, Any]] = None,
    strategy_override: Optional[str] = None,
    policy_path: Optional[Path] = None,
    orchestration: Optional[Path] = None,
) -> Dict[str, Any]:
    settings = playbook_settings(policy_path)
    policy = validate_policy(policy or DEFAULT_POLICY)
    lead_root = checkout_root(Path.cwd()) or Path.cwd().resolve()
    cwd_roots = [lead_root, *(Path(root) for root in policy["trust"]["cwdRoots"])]
    orchestration = orchestration or current_folder()
    if not isinstance(raw, dict):
        raise PlanError("plan must be a JSON object")
    unknown = set(raw) - {
        "version",
        "title",
        "why",
        "playbook",
        "phase",
        "strategy",
        "preset",
        "maxConcurrent",
        "defaultTimeoutSeconds",
        "budget",
        "workers",
    }
    if unknown:
        raise PlanError(f"unknown plan fields: {', '.join(sorted(unknown))}")
    if raw.get("version") != PLAN_VERSION:
        raise PlanError(f"plan.version must be {PLAN_VERSION}")
    title = optional_note(raw.get("title"), "plan.title", NOTE_LIMITS["title"])
    why = optional_note(raw.get("why"), "plan.why", NOTE_LIMITS["why"])
    playbook = optional_name(raw.get("playbook"), "plan.playbook")
    phase = optional_name(raw.get("phase"), "plan.phase")
    adapters = settings.get("adapters") or {}
    phase_check = phase_providers(settings, playbook, phase)
    if strategy_override is None and "strategy" in raw and "preset" in raw:
        raise PlanError("use strategy, not strategy and legacy preset together")
    strategy_value = strategy_override or raw.get(
        "strategy", raw.get("preset", policy["defaultStrategy"])
    )
    requested_strategy = normalized_strategy(strategy_value, "plan.strategy")
    requested_concurrency = raw.get("maxConcurrent")
    if requested_concurrency is not None:
        if not isinstance(requested_concurrency, int) or isinstance(requested_concurrency, bool):
            raise PlanError("maxConcurrent must be an integer")
        if not 1 <= requested_concurrency <= MAX_WORKERS:
            raise PlanError(f"maxConcurrent must be between 1 and {MAX_WORKERS}")
    default_timeout = raw.get("defaultTimeoutSeconds", DEFAULT_TIMEOUT_SECONDS)
    if not isinstance(default_timeout, int) or isinstance(default_timeout, bool):
        raise PlanError("defaultTimeoutSeconds must be an integer")
    if not 1 <= default_timeout <= 86400:
        raise PlanError("defaultTimeoutSeconds must be between 1 and 86400")
    workers = raw.get("workers")
    if not isinstance(workers, list) or not workers:
        raise PlanError("workers must be a non-empty array")
    if len(workers) > MAX_WORKERS:
        raise PlanError(f"a plan may contain at most {MAX_WORKERS} workers")

    seen = set()
    normalized_workers: List[Dict[str, Any]] = []
    for index, item in enumerate(workers):
        if not isinstance(item, dict):
            raise PlanError(f"workers[{index}] must be an object")
        unknown = set(item) - {
            "id",
            "why",
            "provider",
            "mode",
            "cwd",
            "task",
            "taskFile",
            "timeoutSeconds",
            "isolate",
            "seedPaths",
            "model",
            "effort",
            "tier",
            "resume",
            "command",
            "args",
            "promptTransport",
            "outputFormat",
            "allowUnsafe",
            "mcp",
            "idleTimeoutSeconds",
        }
        if unknown:
            raise PlanError(
                f"worker {item.get('id', index)} has unknown fields: {', '.join(sorted(unknown))}"
            )
        worker_id = require_string(item.get("id"), f"workers[{index}].id")
        if not ID_PATTERN.fullmatch(worker_id):
            raise PlanError(f"worker id {worker_id!r} is not safe")
        if worker_id in seen:
            raise PlanError(f"duplicate worker id {worker_id}")
        seen.add(worker_id)
        requested_provider = normalized_provider(item.get("provider"), tuple(adapters))
        adapter_id = None
        if requested_provider in adapters:
            adapter_id, requested_provider = requested_provider, "custom"
        mode = item.get("mode", "read-only")
        if mode not in ("read-only", "write"):
            raise PlanError(f"worker {worker_id} mode must be read-only or write")
        verify_read_only = (mode == "read-only" and requested_provider != "auto"
                            and not PROVIDER_CAPABILITIES[requested_provider]["readOnly"])
        cwd = Path(require_string(item.get("cwd"), f"worker {worker_id}.cwd")).expanduser()
        if not cwd.is_absolute():
            cwd = (plan_path.parent / cwd).resolve()
        cwd = cwd.resolve()
        if not any(is_inside(cwd, root) for root in cwd_roots):
            raise PlanError(f"worker {worker_id} cwd {cwd} is outside the lead checkout; "
                            "the user must add an allowed directory to policy.trust.cwdRoots")
        if not cwd.is_dir():
            raise PlanError(f"worker {worker_id} cwd is not a directory: {cwd}")
        timeout = item.get("timeoutSeconds", default_timeout)
        if not isinstance(timeout, int) or isinstance(timeout, bool) or not 1 <= timeout <= 86400:
            raise PlanError(f"worker {worker_id} timeoutSeconds must be between 1 and 86400")
        isolate = item.get("isolate", False)
        if not isinstance(isolate, bool):
            raise PlanError(f"worker {worker_id} isolate must be a boolean")
        if verify_read_only:
            isolate = True
        elif isolate and mode != "write":
            raise PlanError(f"worker {worker_id} only needs isolate in write mode")
        if isolate and not inside_git_checkout(cwd):
            if verify_read_only:
                raise PlanError(f"worker {worker_id}: {adapter_id or requested_provider} has no read-only mode, so it runs in "
                                f"a git worktree, but {cwd} is not a git repository; ask the user whether to use codex "
                                "or claude for this read-only work or to run git init there")
            raise PlanError(f"worker {worker_id}: isolate runs it in a git worktree, but {cwd} is not a git repository; "
                            "ask the user whether to drop isolate or to run git init there")
        seed_paths = item.get("seedPaths", [])
        if not isinstance(seed_paths, list):
            raise PlanError(f"worker {worker_id} seedPaths must be an array")
        seed_paths = [
            validate_relative_path(value, f"worker {worker_id}.seedPaths") for value in seed_paths
        ]
        if seed_paths and not isolate:
            raise PlanError(f"worker {worker_id} seedPaths requires isolate")
        model = optional_name(item.get("model"), f"worker {worker_id}.model")
        effort = optional_name(item.get("effort"), f"worker {worker_id}.effort")
        effort_cleared = "effort" in item and item["effort"] is None
        tier = item.get("tier", "standard")
        if tier not in MODEL_TIERS:
            raise PlanError(f"worker {worker_id} tier must be one of {', '.join(MODEL_TIERS)}")
        if tier != "standard" and (model or effort):
            raise PlanError(
                f"worker {worker_id} cannot combine tier {tier} with an explicit model or effort"
            )
        resume = optional_name(item.get("resume"), f"worker {worker_id}.resume")
        if resume and isolate:
            raise PlanError(f"worker {worker_id} cannot combine resume with isolate")
        mcp = item.get("mcp", False)
        if not isinstance(mcp, bool):
            raise PlanError(f"worker {worker_id} mcp must be a boolean")
        idle_timeout = item.get("idleTimeoutSeconds")
        if idle_timeout is not None and (
            not isinstance(idle_timeout, int) or isinstance(idle_timeout, bool) or not 5 <= idle_timeout <= 86400
        ):
            raise PlanError(f"worker {worker_id} idleTimeoutSeconds must be between 5 and 86400")
        task = load_task(item, plan_path.parent, orchestration)
        normalized = {
            "id": worker_id,
            "why": optional_note(item.get("why"), f"worker {worker_id}.why", NOTE_LIMITS["workerWhy"]),
            "provider": requested_provider,
            "requestedProvider": requested_provider,
            "mode": mode,
            "cwd": str(cwd),
            "timeoutSeconds": timeout,
            "isolate": isolate,
            "verifyReadOnly": verify_read_only,
            "seedPaths": seed_paths,
            "model": model,
            "effort": effort,
            "tier": tier,
            "effortCleared": effort_cleared,
            "resume": resume,
            "mcp": mcp,
            "idleTimeoutSeconds": idle_timeout,
            "task": task,
            "trust": copy.deepcopy(policy["trust"]),
        }
        if adapter_id:
            adapter = adapters[adapter_id]
            normalized.update(validate_custom(adapter_worker(item, adapter_id, adapter, worker_id), worker_id, policy["trust"]))
            normalized.update({"adapter": adapter_id, "modelFlag": adapter.get("modelFlag"),
                               "effortFlag": adapter.get("effortFlag"), "denyArgs": adapter.get("denyArgs"),
                               "promptFlag": adapter.get("promptFlag")})
        elif requested_provider == "custom":
            normalized.update(validate_custom(item, worker_id, policy["trust"]))
        chosen_provider = choose_provider(requested_provider, normalized, policy)
        normalized["provider"] = chosen_provider
        if chosen_provider == requested_provider:
            normalized["routingNote"] = None
        elif requested_provider == "auto":
            normalized["routingNote"] = "selected by provider order"
        else:
            normalized["routingNote"] = (
                f"conserved provider {requested_provider} replaced by providerSwitch=automatic"
            )
        prompt_in_argument = chosen_provider in ("agy", "kimi", "opencode", "copilot") or (
            chosen_provider == "custom" and normalized["promptTransport"] == "argument"
        )
        if prompt_in_argument and len(task) > ARGUMENT_PROMPT_LIMIT:
            raise PlanError(
                f"worker {worker_id} task is {len(task)} characters, but {chosen_provider} takes its prompt "
                f"as an argument limited to {ARGUMENT_PROMPT_LIMIT} here; shorten it or point to files"
            )
        normalized["estimatedPromptTokens"] = estimated_prompt_tokens(task)
        normalized_workers.append(normalized)

    budget = {**policy["budget"], **validate_budget(raw.get("budget"), "plan.budget")}
    token_limit = budget.get("maxEstimatedPromptTokens")
    if token_limit is not None:
        estimate = sum(worker["estimatedPromptTokens"] for worker in normalized_workers)
        if estimate > token_limit:
            raise PlanError(
                f"estimated prompt tokens {estimate} exceed budget maxEstimatedPromptTokens {token_limit}"
            )

    strategy, max_concurrent = enforce_strategy(
        requested_strategy, normalized_workers, requested_concurrency, policy
    )
    if strategy == "economy":
        worker = normalized_workers[0]
        if "tier" not in workers[0] and not worker["model"] and not worker["effort"]:
            normalized_workers = [{**worker, "tier": "cheap"}]
    normalized_workers = [resolve_model_tier(worker, policy, settings) for worker in normalized_workers]
    for worker in normalized_workers:
        if worker.get("adapter") and worker["model"] and not worker["modelFlag"]:
            raise PlanError(f"worker {worker['id']} sets model {worker['model']}, but adapters.{worker['adapter']} "
                            "has no modelFlag; add it to the adapter or drop the model from the worker and its tier")
    decisions = [item for item in (effort_decision(worker, settings) for worker in normalized_workers) if item]

    return {
        "version": PLAN_VERSION,
        "title": title,
        "why": why,
        "playbook": playbook,
        "phase": phase,
        "phaseWarnings": phase_provider_warnings(phase_check, normalized_workers, adapters),
        "decisions": decisions,
        "strategy": strategy,
        "requestedStrategy": requested_strategy,
        "maxConcurrent": max_concurrent,
        "defaultTimeoutSeconds": default_timeout,
        "budget": budget,
        "policy": policy,
        "workers": normalized_workers,
    }


def unsafe_argument(args: Sequence[str]) -> Optional[str]:
    def unsafe_setting(setting: str) -> bool:
        key, separator, value = setting.partition("=")
        if not separator:
            return False
        key = key.strip().strip("\"'").lower().replace("-", "_")
        value = value.strip().strip("\"'").lower().replace("_", "-")
        leaf = key.rsplit(".", 1)[-1]
        if leaf in ("sandbox", "sandbox_mode", "sandbox_permissions"):
            return value not in ("read-only", "workspace-write", "use-default", "restricted")
        if leaf in ("approval_policy", "approval", "permission_mode", "defaultmode"):
            return value in ("never", "none", "off", "false", "disabled", "bypasspermissions", "bypass", "yolo", "allow-all")
        if any(word in key for word in ("sandbox", "approval", "permission")):
            if any(word in key for word in ("disable", "skip", "bypass", "dangerously")):
                return value not in ("false", "off", "0")
            return value in ("false", "off", "disabled", "danger-full-access", "bypasspermissions")
        return False

    for index, argument in enumerate(args):
        flag, separator, attached = argument.partition("=")
        value = attached if separator else args[index + 1] if index + 1 < len(args) else ""
        if flag in UNSAFE_FLAGS or flag.startswith("--dangerously-"):
            return argument
        if flag in ("-a", "--ask-for-approval", "--approval-policy") and value.lower() in ("never", "none", "off"):
            return argument
        if flag in ("--sandbox", "-s") and value.lower() not in ("read-only", "workspace-write"):
            return argument
        if argument.startswith("-s") and not argument.startswith("--") and len(argument) > 2:
            if argument[2:].lstrip("=").lower() == "danger-full-access":
                return argument
        if flag == "--permission-mode" and value.lower() in ("bypasspermissions", "bypass", "yolo"):
            return argument
        config = value if flag in ("-c", "--config") else argument[2:] if argument.startswith("-c") and not argument.startswith("--") else ""
        if config and unsafe_setting(config):
            return argument
    return None


def check_custom_safety(args: Sequence[str], allow_unsafe: bool, trust: Dict[str, Any], worker_id: str) -> None:
    if allow_unsafe and not trust.get("allowUnsafe", False):
        raise PlanError(f"worker {worker_id}: allowUnsafe requires the user to set trust.allowUnsafe: true in the saved user policy")
    unsafe = unsafe_argument(args)
    if unsafe and not allow_unsafe:
        raise PlanError(f"worker {worker_id} uses an unsafe flag ({unsafe}); require allowUnsafe in the plan "
                        "and user-authorized trust.allowUnsafe in the saved policy")


def validate_custom(worker: Dict[str, Any], worker_id: str, trust: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    command = require_string(worker.get("command"), f"worker {worker_id}.command")
    args = worker.get("args", [])
    if not isinstance(args, list) or not all(isinstance(arg, str) for arg in args):
        raise PlanError(f"worker {worker_id}.args must be an array of strings")
    transport = worker.get("promptTransport", "stdin")
    if transport not in ("stdin", "argument"):
        raise PlanError(f"worker {worker_id}.promptTransport must be stdin or argument")
    output_format = worker.get("outputFormat", "text")
    if output_format not in ("text", "json", "jsonl"):
        raise PlanError(f"worker {worker_id}.outputFormat must be text, json or jsonl")
    allow_unsafe = worker.get("allowUnsafe", False)
    if not isinstance(allow_unsafe, bool):
        raise PlanError(f"worker {worker_id}.allowUnsafe must be a boolean")
    check_custom_safety(args, allow_unsafe, trust or {}, worker_id)
    return {
        "command": command,
        "args": args,
        "promptTransport": transport,
        "outputFormat": output_format,
        "allowUnsafe": allow_unsafe,
    }


@functools.lru_cache(maxsize=1)
def git_hooks_directory() -> tempfile.TemporaryDirectory:
    return tempfile.TemporaryDirectory(prefix="alethe-empty-hooks-")


def internal_git(cwd: Path, args: Sequence[str], input_bytes: Optional[bytes], timeout: float) -> subprocess.CompletedProcess:
    environment = {key: value for key, value in os.environ.items()
                   if key not in ("GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT")
                   and not key.startswith(("GIT_CONFIG_KEY_", "GIT_CONFIG_VALUE_"))}
    # System config stays: it is admin-owned and carries core.autocrlf on Git for Windows.
    hooks = git_hooks_directory()
    # check-ignore takes literal paths already and rejects pathspec magic.
    literal = [] if args and args[0] == "check-ignore" else ["--literal-pathspecs"]
    return subprocess.run(["git", *literal, "-c", "core.hooksPath=" + hooks.name,
                           "-c", "core.fsmonitor=false", "-C", str(cwd), *args],
                          input=input_bytes, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          timeout=timeout, check=False, env=environment)


def run_git(
    cwd: Path, args: Sequence[str], input_bytes: Optional[bytes] = None, timeout: float = GIT_TIMEOUT_SECONDS
) -> bytes:
    try:
        result = internal_git(cwd, args, input_bytes, timeout)
    except subprocess.TimeoutExpired as error:
        raise PlanError(f"git {' '.join(args)} timed out after {timeout:g}s") from error
    except OSError as error:
        raise PlanError(f"cannot run git; install or repair git: {error}") from error
    if result.returncode != 0:
        message = result.stderr.decode("utf-8", errors="replace").strip()
        raise PlanError(f"git {' '.join(args)} failed: {message}")
    return result.stdout


def is_inside(path: Path, root: Path) -> bool:
    try:
        return os.path.commonpath([str(path.resolve()), str(root.resolve())]) == str(root.resolve())
    except ValueError:
        return False


def reject_seed_symlinks(path: Path) -> None:
    if linked_path(path):
        raise PlanError(f"seed path is a symlink: {path}")
    if not path.is_dir():
        return
    for current, directories, files in os.walk(path, followlinks=False):
        for name in [*directories, *files]:
            candidate = Path(current) / name
            if linked_path(candidate):
                raise PlanError(f"seed path contains a symlink: {candidate}")


def exclude_worktrees(root: Path) -> None:
    with EXCLUDE_LOCK:
        ignored = git_returncode(root, ["check-ignore", "-q", ".alethe/worktrees/probe"]) == 0
        if ignored:
            return
        exclude = Path(run_git(root, ["rev-parse", "--git-path", "info/exclude"]).decode().strip())
        if not exclude.is_absolute():
            exclude = root / exclude
        existing = exclude.read_text(encoding="utf-8") if exclude.is_file() else ""
        exclude.parent.mkdir(parents=True, exist_ok=True)
        with exclude.open("a", encoding="utf-8") as handle:
            if existing and not existing.endswith("\n"):
                handle.write("\n")
            handle.write(WORKTREE_EXCLUDE + "\n")


def linked_path(path: Path) -> bool:
    if path.is_symlink():
        return True
    try:
        return bool(getattr(path.lstat(), "st_file_attributes", 0) & 0x400)
    except FileNotFoundError:
        return False


def safe_destination(root: Path, target: Path) -> Path:
    root = root.resolve()
    target = target.absolute()
    if not is_inside(target, root):
        raise PlanError(f"destination escapes the repository: {target}; use a directory inside {root}")
    try:
        parts = target.relative_to(root).parts
    except ValueError as error:
        raise PlanError(f"destination must be under the repository: {target}") from error
    current = root
    for part in parts:
        current = current / part
        if linked_path(current):
            raise PlanError(f"destination contains a symlink or junction: {current}; remove the link first")
    return target.resolve()


def prepare_worktree(worker: Dict[str, Any], run_id: str) -> Path:
    origin = Path(worker["cwd"])
    root = Path(run_git(origin, ["rev-parse", "--show-toplevel"]).decode().strip()).resolve()
    target = root / ".alethe" / "worktrees" / f"skill-{run_id}-{worker['id']}"
    safe_destination(root, target)
    if target.exists():
        raise PlanError(f"worktree target already exists: {target}")
    exclude_worktrees(root)
    target.parent.mkdir(parents=True, exist_ok=True)
    safe_destination(root, target)
    run_git(root, ["worktree", "add", "--detach", str(target), "HEAD"])

    try:
        populate_submodules(root, target)
        seed_worktree(root, target, worker["seedPaths"])
    except Exception as error:
        raise WorktreeSeedError(target, str(error)) from error
    return target


class WorktreeSeedError(PlanError):
    def __init__(self, worktree: Path, message: str) -> None:
        super().__init__(message)
        self.worktree = worktree


def populate_submodules(source: Path, target: Path) -> None:
    if not (target / ".gitmodules").is_file():
        return
    try:
        listing = run_git(target, ["config", "--file", ".gitmodules", "-z", "--get-regexp", r"^submodule\..*\.path$"])
    except PlanError:
        return
    for entry in listing.decode("utf-8", errors="surrogateescape").split("\0"):
        key, _, path = entry.partition("\n")
        if not path:
            continue
        name = key[len("submodule."):-len(".path")]
        local = source / path
        if not (local / ".git").exists():
            continue
        try:
            run_git(target, ["-c", "protocol.file.allow=always", "-c", f"submodule.{name}.url={local}",
                             "submodule", "update", "--init", "--", path])
        except PlanError as error:
            raise PlanError(f"cannot check out submodule {path} in the worktree from {local}: {error}") from error
        populate_submodules(local, target / path)


def seed_worktree(root: Path, target: Path, seed_paths: Sequence[str]) -> None:
    safe_destination(root, target)
    if not seed_paths:
        return
    for relative in seed_paths:
        validate_relative_path(relative, "seedPaths")
        source = root / relative
        if not is_inside(source, root):
            raise PlanError(f"seed path escapes the repository: {relative}")
        reject_seed_symlinks(source)
        safe_destination(root, target / relative)
        reject_seed_symlinks(target / relative)
    patch = run_git(root, ["diff", "--binary", "HEAD", "--", *seed_paths])
    if patch.strip():
        run_git(target, ["apply", "-"], patch)
    untracked = run_git(root, ["ls-files", "--others", "--exclude-standard", "-z", "--", *seed_paths])
    for raw in untracked.split(b"\0"):
        if not raw:
            continue
        relative = raw.decode("utf-8", errors="surrogateescape")
        source = root / relative
        if not is_inside(source, root):
            raise PlanError(f"seed path escapes the repository: {relative}")
        reject_seed_symlinks(source)
        destination = target / relative
        safe_destination(root, destination)
        destination.parent.mkdir(parents=True, exist_ok=True)
        safe_destination(root, destination)
        shutil.copy2(source, destination, follow_symlinks=False)


def git_returncode(cwd: Path, args: Sequence[str]) -> int:
    try:
        return internal_git(cwd, args, None, GIT_TIMEOUT_SECONDS).returncode
    except subprocess.TimeoutExpired as error:
        raise PlanError(f"git {' '.join(args)} timed out after {GIT_TIMEOUT_SECONDS:g}s") from error


def command_output(args: Sequence[str], cache: Dict[str, str], lock: threading.Lock) -> str:
    key = "\0".join(args)
    with lock:
        if key in cache:
            return cache[key]
    for _attempt in range(2):
        try:
            result = subprocess.run(
                list(args),
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=15,
                check=False,
                env=worker_environment(),
            )
            output = result.stdout or ""
            if result.returncode == 0 and output.strip():
                with lock:
                    cache[key] = output
                return output
        except (OSError, subprocess.TimeoutExpired):
            pass
    return ""


def command_help(launch: Sequence[str], cache: Dict[str, str], lock: threading.Lock) -> str:
    return command_output([*launch, "--help"], cache, lock)


def resolve_executable(name: str) -> str:
    expanded = str(Path(name).expanduser())
    if os.path.dirname(expanded):
        path = Path(expanded)
        if not path.is_file():
            raise PlanError(f"executable not found: {name}")
        return str(path.resolve())
    resolved = shutil.which(name)
    if not resolved:
        raise PlanError(f"executable not found on PATH: {name}")
    return resolved


def is_batch_file(executable: str) -> bool:
    return os.name == "nt" and Path(executable).suffix.lower() in BATCH_SUFFIXES


def shim_target(shim: Path) -> Optional[List[str]]:
    try:
        text = shim.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    lines = [line for line in text.splitlines() if "%*" in line]
    if not lines:
        return None
    head = lines[-1].split("%*", 1)[0].rsplit("&", 1)[-1]
    tokens = re.findall(r'"([^"]+)"', head)
    if not tokens or re.sub(r'"[^"]*"', "", head).strip():
        return None
    folder = str(shim.parent) + "\\"
    launch: List[str] = []
    for token in tokens:
        if token == "%_prog%":
            bundled = shim.parent / "node.exe"
            node = str(bundled) if bundled.is_file() else shutil.which("node")
            if not node:
                return None
            launch.append(node)
            continue
        value = token.replace("%~dp0", folder).replace("%dp0%", folder)
        if "%" in value or not Path(value).is_file():
            return None
        launch.append(str(Path(value).resolve()))
    return launch


def launch_command(executable: str) -> List[str]:
    if not is_batch_file(executable):
        return [executable]
    # cmd.exe cuts a batch argument at a newline and runs what follows an unbalanced quote.
    return shim_target(Path(executable)) or [executable]


def refuse_batch_arguments(args: Sequence[str]) -> None:
    if not is_batch_file(args[0]):
        return
    if any(BATCH_UNSAFE.search(arg) for arg in args[1:]):
        raise PlanError(
            f"{Path(args[0]).name} is a batch file and cmd.exe would rewrite its arguments; "
            "point the worker at the real executable or send the prompt through stdin"
        )


def in_git_worktree(cwd: Path) -> bool:
    return git_returncode(cwd, ["rev-parse", "--is-inside-work-tree"]) == 0


def build_invocation(
    worker: Dict[str, Any],
    cwd: Path,
    worker_dir: Path,
    help_cache: Dict[str, str],
    help_lock: threading.Lock,
    timeout: int,
    cost_cap: Optional[float] = None,
) -> Tuple[List[str], bool, str, Path]:
    provider = worker["provider"]
    mode = worker["mode"]
    model = worker["model"]
    effort = worker["effort"]
    resume = worker["resume"]
    result_path = worker_dir / "result.md"

    if provider == "codex":
        launch = launch_command(resolve_executable("codex"))
        help_text = command_help(launch, help_cache, help_lock)
        if not help_text.strip():
            raise PlanError("cannot read Codex --help; repair the CLI/help command before starting a worker")
        features = command_output([*launch, "features", "list"], help_cache, help_lock) if "--disable" in help_text else ""
        if "--disable" in help_text and not features.strip():
            raise PlanError("cannot read Codex features list to disable nested agents; repair the CLI before starting a worker")
        args = list(launch)
        for feature in NESTED_AGENT_FEATURES:
            if "--disable" in help_text and re.search(rf"^{feature}\s", features, re.MULTILINE):
                args += ["--disable", feature]
        sandbox = "read-only" if mode == "read-only" else "workspace-write"
        args += ["exec", "--sandbox", sandbox]
        if resume:
            args.append("resume")
        args += ["--json", "--output-last-message", str(result_path)]
        if not resume:
            args += ["--cd", str(cwd)]
        if model:
            args += ["--model", model]
        if effort:
            args += ["--config", f"model_reasoning_effort={effort}"]
        if not worker["mcp"]:
            args += ["--config", "mcp_servers={}"]
        if not in_git_worktree(cwd):
            args.append("--skip-git-repo-check")
        if resume:
            args.append(resume)
        args.append("-")
        return args, True, "jsonl", result_path

    if provider == "claude":
        launch = launch_command(resolve_executable("claude"))
        is_haiku = bool(model) and re.fullmatch(r"(?:claude-)?haiku(?:-\d[\d-]*)?", model, re.IGNORECASE) is not None
        # --tools does not limit MCP tools, so a worker with MCP stays in plan mode.
        read_only_haiku = mode == "read-only" and is_haiku and not worker["mcp"]
        permission = "dontAsk" if read_only_haiku else "plan" if mode == "read-only" else "acceptEdits"
        args = [
            *launch,
            "--print",
            "--output-format",
            "stream-json",
            "--verbose",
            "--permission-mode",
            permission,
        ]
        help_text = command_help(launch, help_cache, help_lock)
        if not help_text.strip():
            raise PlanError("cannot read Claude --help for safety flags; repair the CLI/help command before starting a worker")
        if read_only_haiku:
            if "--tools" not in help_text:
                raise PlanError(
                    "this Claude CLI has no --tools flag, so a read-only Haiku worker cannot be "
                    "started: Plan Mode would silently promote it to Sonnet "
                    "(https://code.claude.com/docs/en/model-config#opusplan-model-setting) and no "
                    "other flag proves the same read-only guarantee; update the CLI or pin a "
                    "non-Haiku model for this worker"
                )
            args += ["--tools", CLAUDE_HAIKU_READ_ONLY_TOOLS]
        if "--setting-sources" in help_text:
            args += ["--setting-sources", "user"]
        if "--permission-prompts" in help_text:
            args += ["--permission-prompts", "none"]
        if "--disable-slash-commands" in help_text:
            args.append("--disable-slash-commands")
        if "--disallowedTools" in help_text:
            args += ["--disallowedTools", CLAUDE_AGENT_TOOLS]
            if mode != "read-only":
                args += [f"{tool}({command}:*)" for tool in CLAUDE_SHELL_TOOLS
                         for command in denied_commands(worker.get("trust"))]
        if mode != "read-only" and "--allowedTools" in help_text and "--disallowedTools" in help_text:
            args += ["--allowedTools", *CLAUDE_SHELL_TOOLS]
        if not worker["mcp"] and "--strict-mcp-config" in help_text:
            args.append("--strict-mcp-config")
        if cost_cap is not None and "--max-budget-usd" in help_text:
            args += ["--max-budget-usd", f"{cost_cap:.2f}"]
        if model:
            args += ["--model", model]
        if effort:
            args += ["--effort", effort]
        if resume:
            args += ["--resume", resume]
        return args, True, "jsonl", result_path

    if provider == "agy":
        launch = launch_command(resolve_executable("agy"))
        agent_mode = "plan" if mode == "read-only" else "accept-edits"
        # The prompt must be attached to --print: agy otherwise treats the next flag as the
        # prompt and drops the real one.
        args = [
            *launch,
            "--output-format",
            "json",
            "--mode",
            agent_mode,
            "--print-timeout",
            f"{timeout}s",
        ]
        help_text = command_help(launch, help_cache, help_lock)
        # agy 1.4.9 ignores --mode plan when slash expansion is disabled.
        if mode != "read-only" and "--disable-slash-commands" in help_text:
            args.append("--disable-slash-commands")
        if "--add-dir" in help_text:
            args += ["--add-dir", str(cwd)]
        if model:
            args += ["--model", model]
        if effort:
            args += ["--effort", effort]
        if resume:
            args += ["--conversation", resume]
        if "--settings" in help_text:
            permissions: Dict[str, Any] = {"deny": [f"command({command})" for command in denied_commands(worker.get("trust"))]}
            if mode != "read-only":
                permissions["allow"] = ["command(*)"]
            settings_path = worker_dir / "agy-settings.json"
            settings_path.write_text(json.dumps({"permissions": permissions}, indent=2) + "\n", encoding="utf-8")
            args += ["--settings", str(settings_path)]
        args.append(f"--print={worker['task']}")
        return args, False, "json", result_path

    if provider == "kimi":
        launch = launch_command(resolve_executable("kimi"))
        # Prompt mode always runs in Kimi's auto permission mode and refuses --plan and --yolo.
        args = [*launch, "--output-format", "stream-json"]
        if model:
            args += ["--model", model]
        if resume:
            args += ["--session", resume]
        args.append(f"--prompt={worker['task']}")
        return args, False, "jsonl", result_path

    if provider == "opencode":
        launch = launch_command(resolve_executable("opencode"))
        args = [*launch, "run", "--standalone", "--format", "json", "--archived"]
        if model:
            args += ["--model", f"{model}#{effort}" if effort else model]
        if resume:
            args += ["--session", resume]
        args.append(worker["task"])
        return args, False, "jsonl", result_path

    if provider == "copilot":
        launch = launch_command(resolve_executable("copilot"))
        args = [*launch, "--output-format", "json", "--no-ask-user", "--no-auto-update",
                "--excluded-tools", *COPILOT_AGENT_TOOLS]
        if not worker.get("mcp"):
            args.append("--disable-builtin-mcps")
        if mode == "read-only":
            args += ["--deny-tool", "write"]
        else:
            args += ["--allow-tool", "write", "shell"]
        for command in denied_commands(worker.get("trust")):
            args += ["--deny-tool", f"shell({command})"]
        if model:
            args += ["--model", model]
        if effort:
            args += ["--reasoning-effort", effort]
        if resume:
            args.append(f"--resume={resume}")
        args.append(f"--prompt={worker['task']}")
        return args, False, "jsonl", result_path

    launch = launch_command(resolve_executable(worker["command"]))
    replacements = {"{cwd}": str(cwd), "{result}": str(result_path)}
    custom_args = []
    for raw in worker["args"]:
        value = raw
        for marker, replacement in replacements.items():
            value = value.replace(marker, replacement)
        custom_args.append(value)
    pinned = [
        part
        for field, flag in (("model", "modelFlag"), ("effort", "effortFlag"))
        if worker.get("adapter") and worker.get(field) and worker.get(flag)
        for part in (worker[flag], worker[field])
    ]
    pinned += [arg.replace("{command}", command) for command in denied_commands(worker.get("trust"))
               for arg in (worker.get("denyArgs") or [])]
    if worker.get("promptFlag"):
        custom_args += [*pinned, worker["promptFlag"]]
    else:
        at = len(custom_args)
        if pinned and worker["promptTransport"] == "argument" and custom_args and custom_args[-1].startswith("-"):
            at -= 1
        custom_args[at:at] = pinned
    check_custom_safety(custom_args, worker.get("allowUnsafe", False), worker.get("trust", {}), worker.get("id", "?"))
    stdin_prompt = worker["promptTransport"] == "stdin"
    if not stdin_prompt:
        custom_args.append(worker["task"])
    return [*launch, *custom_args], stdin_prompt, worker["outputFormat"], result_path


def worker_environment(provider: str = "custom", trust: Optional[Dict[str, Any]] = None) -> Dict[str, str]:
    prefixes = {"claude": ("ANTHROPIC_", "CLAUDE_CODE_"), "codex": ("OPENAI_", "CODEX_"),
                "agy": ("GEMINI_", "GOOGLE_"), "kimi": ("MOONSHOT_", "KIMI_"),
                "opencode": ("OPENCODE_",), "copilot": ("COPILOT_",)}.get(provider, ())
    allowed = {name.upper() for name in (trust or {}).get("workerEnv", [])}
    environment = {key: value for key, value in os.environ.items() if key != "CLAUDECODE" and (
        not re.search(r"(?:^|_)(TOKEN|KEY|SECRET|PASSWORD|CREDENTIALS)$", key, re.IGNORECASE)
        or key.upper().startswith(prefixes) or key.upper() in allowed)}
    environment[WORKER_ENV_FLAG] = "1"
    return environment


def windows_kernel() -> Any:
    import ctypes
    from ctypes import wintypes

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    signatures = {
        "CreateJobObjectW": ([ctypes.c_void_p, wintypes.LPCWSTR], wintypes.HANDLE),
        "SetInformationJobObject": ([wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD], wintypes.BOOL),
        "AssignProcessToJobObject": ([wintypes.HANDLE, wintypes.HANDLE], wintypes.BOOL),
        "CloseHandle": ([wintypes.HANDLE], wintypes.BOOL),
        "OpenProcess": ([wintypes.DWORD, wintypes.BOOL, wintypes.DWORD], wintypes.HANDLE),
        "GetExitCodeProcess": ([wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)], wintypes.BOOL),
        "TerminateProcess": ([wintypes.HANDLE, wintypes.UINT], wintypes.BOOL),
    }
    for name, (arguments, result) in signatures.items():
        function = getattr(kernel, name)
        function.argtypes, function.restype = arguments, result
    return kernel


class WindowsJob:
    def __init__(self) -> None:
        import ctypes
        from ctypes import wintypes

        class BasicLimits(ctypes.Structure):
            _fields_ = [
                ("PerProcessUserTimeLimit", ctypes.c_longlong), ("PerJobUserTimeLimit", ctypes.c_longlong),
                ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD),
                ("SchedulingClass", wintypes.DWORD),
            ]

        class IoCounters(ctypes.Structure):
            _fields_ = [(name, ctypes.c_ulonglong) for name in (
                "ReadOperationCount", "WriteOperationCount", "OtherOperationCount",
                "ReadTransferCount", "WriteTransferCount", "OtherTransferCount",
            )]

        class ExtendedLimits(ctypes.Structure):
            _fields_ = [
                ("BasicLimitInformation", BasicLimits), ("IoInfo", IoCounters),
                ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
                ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t),
            ]

        self.lock = threading.Lock()
        self.kernel = windows_kernel()
        self.handle = self.kernel.CreateJobObjectW(None, None)
        if not self.handle:
            raise ctypes.WinError(ctypes.get_last_error())
        limits = ExtendedLimits()
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not self.kernel.SetInformationJobObject(
            self.handle, JOB_OBJECT_EXTENDED_LIMIT_INFORMATION, ctypes.byref(limits), ctypes.sizeof(limits)
        ):
            error = ctypes.WinError(ctypes.get_last_error())
            self.close()
            raise error

    def assign(self, process: subprocess.Popen) -> None:
        import ctypes

        if not self.kernel.AssignProcessToJobObject(self.handle, int(process._handle)):
            raise ctypes.WinError(ctypes.get_last_error())

    def close(self) -> None:
        with self.lock:
            handle, self.handle = self.handle, None
        if handle:
            self.kernel.CloseHandle(handle)


def resume_windows_process(process: subprocess.Popen) -> None:
    import ctypes
    from ctypes import wintypes

    resume = ctypes.WinDLL("ntdll").NtResumeProcess
    resume.argtypes, resume.restype = [wintypes.HANDLE], ctypes.c_long
    if resume(int(process._handle)) != 0:
        raise OSError("could not resume suspended worker")


def close_process_job(process: subprocess.Popen) -> bool:
    job = getattr(process, "_alethe_job", None)
    if job is None:
        return False
    job.close()
    return True


def pid_alive(pid: Any) -> bool:
    if not isinstance(pid, int) or isinstance(pid, bool) or pid <= 0:
        return False
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes

        kernel = windows_kernel()
        handle = kernel.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not handle:
            return ctypes.get_last_error() == WINDOWS_ACCESS_DENIED
        try:
            code = wintypes.DWORD()
            return not kernel.GetExitCodeProcess(handle, ctypes.byref(code)) or code.value == STILL_ACTIVE
        finally:
            kernel.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def stop_windows_pid(pid: int) -> None:
    try:
        result = subprocess.run(
            ["taskkill", "/PID", str(pid), "/T", "/F"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            timeout=PROCESS_STOP_TIMEOUT_SECONDS, check=False,
        )
        if result.returncode == 0:
            return
    except (OSError, subprocess.TimeoutExpired):
        pass
    if not pid_alive(pid):
        return
    import ctypes

    kernel = windows_kernel()
    handle = kernel.OpenProcess(PROCESS_TERMINATE, False, pid)
    if not handle:
        raise PlanError(f"cannot stop worker PID {pid}: {ctypes.WinError(ctypes.get_last_error())}")
    try:
        if not kernel.TerminateProcess(handle, 1):
            raise PlanError(f"cannot stop worker PID {pid}: {ctypes.WinError(ctypes.get_last_error())}")
    finally:
        kernel.CloseHandle(handle)


def process_start_time(pid: int) -> Optional[str]:
    """Return an OS process identity, never an inference from PID liveness."""
    try:
        if sys.platform.startswith("linux"):
            fields = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()
            boot = Path("/proc/sys/kernel/random/boot_id").read_text().strip()
            return f"{boot}:{fields[19]}"
        if os.name == "nt":
            import ctypes
            from ctypes import wintypes

            kernel = windows_kernel()
            handle = kernel.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
            if not handle:
                return None
            try:
                get_times = kernel.GetProcessTimes
                get_times.argtypes = [wintypes.HANDLE] + [ctypes.POINTER(wintypes.FILETIME)] * 4
                get_times.restype = wintypes.BOOL
                times = [wintypes.FILETIME() for _ in range(4)]
                if not get_times(handle, *(ctypes.byref(value) for value in times)):
                    return None
                return str((times[0].dwHighDateTime << 32) | times[0].dwLowDateTime)
            finally:
                kernel.CloseHandle(handle)
        result = subprocess.run(["ps", "-o", "lstart=", "-p", str(pid)], capture_output=True,
                                text=True, timeout=2, check=False, env={**os.environ, "LC_ALL": "C"})
        return result.stdout.strip() if result.returncode == 0 and result.stdout.strip() else None
    except (OSError, ValueError, IndexError, subprocess.TimeoutExpired):
        return None


def stop_recorded_pid(pid: Any, identity: Optional[str] = None) -> bool:
    if not pid_alive(pid) or pid == os.getpid():
        return True
    if not isinstance(identity, str) or not identity or process_start_time(pid) != identity:
        return False
    if os.name == "nt":
        stop_windows_pid(pid)
        return True
    try:
        os.killpg(pid, signal.SIGKILL)
    except ProcessLookupError:
        try:
            os.kill(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    return True


def effective_run_state(state: Dict[str, Any]) -> Dict[str, Any]:
    runner_pid = state.get("runnerPid")
    if state.get("status") != "running" or runner_pid is None or pid_alive(runner_pid):
        return state
    workers = {
        key: {**entry, "status": "interrupted"} if entry.get("status") in ("running", "queued") else entry
        for key, entry in state["workers"].items()
    }
    return {**state, "status": "interrupted", "workers": workers}


def start_process(
    args: Sequence[str],
    cwd: Path,
    stdin: Any,
    stdout: Any,
    stderr: Any,
    env: Optional[Dict[str, str]] = None,
) -> subprocess.Popen:
    refuse_batch_arguments(args)
    options: Dict[str, Any] = {
        "args": list(args),
        "cwd": str(cwd),
        "stdin": stdin,
        "stdout": stdout,
        "stderr": stderr,
        "shell": False,
        "env": env,
    }
    job = None
    if os.name == "nt":
        options["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW
        try:
            job = WindowsJob()
        except OSError:
            pass
        if job is not None:
            # Assign before resuming so descendants inherit job ownership.
            options["creationflags"] |= WINDOWS_CREATE_SUSPENDED
    else:
        options["start_new_session"] = True
    try:
        process = subprocess.Popen(**options)
    except BaseException:
        if job is not None:
            job.close()
        raise
    if job is not None:
        try:
            try:
                job.assign(process)
                process._alethe_job = job
            except OSError:
                job.close()
            resume_windows_process(process)
        except BaseException:
            job.close()
            process.kill()
            process.wait()
            raise
    return process


def stop_process_tree(process: subprocess.Popen) -> None:
    if os.name == "nt":
        if not close_process_job(process):
            stop_windows_pid(process.pid)
    else:
        try:
            os.killpg(process.pid, signal.SIGTERM)
        except (ProcessLookupError, PermissionError):
            pass
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            pass
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            pass
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


def feed_stdin(stream: Any, data: bytes) -> None:
    def write() -> None:
        try:
            stream.write(data)
            stream.close()
        except (OSError, ValueError):
            pass

    threading.Thread(target=write, daemon=True).start()


def exit_code_of(process: subprocess.Popen) -> int:
    return process.returncode if process.returncode is not None else -1


def watch_process(
    process: subprocess.Popen,
    worker_id: str,
    timeout: int,
    idle_timeout: Optional[int],
    logs: Sequence[Path],
    state: "BatchState",
) -> Tuple[int, Optional[str]]:
    started = time.monotonic()
    last_size = 0
    last_change = last_refresh = started
    stop_path = state.path.parent / STOP_FILE
    while True:
        remaining = timeout - (time.monotonic() - started)
        if remaining <= 0:
            stop_process_tree(process)
            return exit_code_of(process), "timed_out"
        try:
            code = process.wait(timeout=min(POLL_SECONDS, remaining))
            return code, "stopped" if stop_path.exists() else None
        except subprocess.TimeoutExpired:
            pass
        if stop_path.exists():
            stop_process_tree(process)
            return exit_code_of(process), "stopped"
        now = time.monotonic()
        size = sum(file_bytes(path) for path in logs)
        if size != last_size:
            last_size, last_change = size, now
        if idle_timeout is not None and now - last_change >= idle_timeout:
            stop_process_tree(process)
            return exit_code_of(process), "stalled"
        if now - last_refresh >= STATE_REFRESH_SECONDS:
            last_refresh = now
            try:
                state.update_worker(worker_id, {"outputBytes": size, "idleSeconds": round(now - last_change)})
            except OSError:
                pass


def json_values(text: str, output_format: str) -> List[Any]:
    if not text.strip():
        return []
    if output_format == "json":
        try:
            return [json.loads(text)]
        except json.JSONDecodeError:
            pass
        for line in reversed(text.splitlines()):
            line = line.strip()
            if line.startswith("{"):
                try:
                    return [json.loads(line)]
                except json.JSONDecodeError:
                    continue
        return []
    if output_format == "jsonl":
        values = []
        for line in text.splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                values.append(json.loads(line))
            except json.JSONDecodeError:
                continue
        return values
    return []


def text_from_value(value: Any) -> str:
    if isinstance(value, str):
        return value.strip()
    if not isinstance(value, dict):
        return ""
    for key in ("result", "output", "text", "content", "response"):
        text = value.get(key)
        if isinstance(text, str) and text.strip():
            return text.strip()
    message = value.get("message")
    if isinstance(message, str):
        return message.strip()
    if isinstance(message, dict):
        content = message.get("content")
        if isinstance(content, str):
            return content.strip()
        if isinstance(content, list):
            parts = []
            for block in content:
                if isinstance(block, dict) and isinstance(block.get("text"), str):
                    parts.append(block["text"])
            return "".join(parts).strip()
    for key in ("part", "data", "response"):
        nested = value.get(key)
        if isinstance(nested, dict):
            text = text_from_value(nested)
            if text:
                return text
    return ""


def result_text_from_values(values: Sequence[Any]) -> str:
    for value in reversed(values):
        if isinstance(value, dict) and value.get("type") == "assistant.message":
            text = text_from_value(value)
            if text:
                return text
    for value in reversed(values):
        if isinstance(value, dict) and value.get("type") == "result":
            text = text_from_value(value)
            if text:
                return text
    chunks = []
    for value in values:
        if not isinstance(value, dict):
            continue
        kind = value.get("type") or value.get("role")
        if kind not in ("assistant", "message", "text", "output"):
            continue
        text = text_from_value(value)
        if text:
            chunks.append(text)
    if chunks:
        return "\n".join(chunks).strip()
    for value in reversed(values):
        if isinstance(value, dict) and value.get("type") in ("rate_limit_event", "system"):
            continue
        text = text_from_value(value)
        if text:
            return text
    return ""


def extract_session(values: Sequence[Any]) -> Optional[str]:
    for value in reversed(values):
        if not isinstance(value, dict):
            continue
        for key in (
            "session_id",
            "sessionId",
            "sessionID",
            "conversation_id",
            "conversationId",
            "thread_id",
        ):
            session = value.get(key)
            if isinstance(session, str) and session.strip():
                return session.strip()
    return None


def extract_metrics(values: Sequence[Any]) -> Dict[str, Any]:
    metrics: Dict[str, Any] = {}
    turns = []
    final = None
    for value in values:
        if not isinstance(value, dict):
            continue
        usage = value.get("usage") or value.get("tokenUsage") or value.get("token_usage")
        if isinstance(usage, dict) and "premiumRequests" in usage:
            requests = number(usage.get("premiumRequests"))
            if requests is not None:
                metrics["premiumRequests"] = requests
        elif isinstance(usage, dict) and usage:
            metrics["usage"] = normalized_usage(usage)
            if value.get("type") == "turn.completed":
                turns.append(normalized_usage(usage))
            if value.get("type") == "result":
                final = metrics["usage"]
        cost = number(value.get("total_cost_usd"))
        if cost is not None:
            metrics["totalCostUsd"] = cost
        models = value.get("modelUsage")
        if isinstance(models, dict):
            metrics["costByModel"] = {str(model): data["costUSD"] for model, data in models.items()
                if isinstance(data, dict) and number(data.get("costUSD")) is not None}
        part = value.get("part")
        if isinstance(part, dict):
            tokens = part.get("tokens")
            if isinstance(tokens, dict) and "input" in tokens:
                cache = tokens.get("cache") if isinstance(tokens.get("cache"), dict) else {}
                turns.append(normalized_usage({
                    "inputTokens": tokens.get("input", 0),
                    "cacheReadTokens": cache.get("read", 0),
                    "cacheWriteTokens": cache.get("write", 0),
                    "outputTokens": (number(tokens.get("output")) or 0) + (number(tokens.get("reasoning")) or 0),
                }))
            elif isinstance(tokens, dict):
                metrics["usage"] = normalized_usage(tokens)
            part_cost = number(part.get("cost"))
            if part_cost is not None:
                metrics["totalCostUsd"] = metrics.get("totalCostUsd", 0) + part_cost
    if turns:
        metrics["usage"] = {key: sum(turn.get(key, 0) for turn in turns) for key in set().union(*turns)}
    if final is not None:
        metrics["usage"] = final
    return metrics


def classify_result(
    provider: str,
    output_format: str,
    stdout_path: Path,
    result_path: Path,
    exit_code: int,
    timed_out: bool,
) -> Tuple[str, str, List[Any], Optional[str]]:
    stdout_text = stdout_path.read_text(encoding="utf-8", errors="replace")
    values = json_values(stdout_text, output_format)
    error: Optional[str] = None
    text = ""

    if result_path.is_file():
        text = result_path.read_text(encoding="utf-8", errors="replace").strip()
    else:
        text = stdout_text.strip() if output_format == "text" else result_text_from_values(values)
        if text:
            result_path.write_text(text + "\n", encoding="utf-8")

    if timed_out:
        return "timed_out", text, values, "worker exceeded its deadline"
    if exit_code != 0:
        return "failed", text, values, f"worker exited with status {exit_code}"
    if output_format in ("json", "jsonl") and not values:
        return "failed", text, values, "worker output was not valid structured JSON"
    if provider in ("claude", "agy") and values:
        final = next((value for value in reversed(values) if not isinstance(value, dict)
                      or value.get("type") not in ("rate_limit_event", "system")), None)
        if isinstance(final, dict):
            if final.get("is_error") is True or str(final.get("subtype", "")).startswith("error"):
                error = f"worker returned {final.get('subtype', 'an error result')}"
            if provider == "claude" and final.get("type") != "result":
                error = "Claude output did not end with a result object"
    if not text and extract_details(values)["permissionDenials"]:
        error = "permission denied: worker produced no result after denied actions"
    if error:
        return "failed", text, values, error
    if not text:
        return "failed", text, values, "worker produced no final result"
    return "succeeded", text, values, None


def capture_diff(
    cwd: Path, worker_dir: Path, isolated: bool, hidden: Sequence[str] = ()
) -> Tuple[Optional[Path], Optional[str]]:
    if not in_git_worktree(cwd):
        return None, None
    try:
        run_git(cwd, ["rev-parse", "--verify", "--quiet", "HEAD"], timeout=30)
    except PlanError:
        return None, "the repository has no commits yet, so there is no diff to capture"
    try:
        if isolated:
            untracked = run_git(cwd, ["ls-files", "--others", "--exclude-standard", "-z"])
            paths = [
                value.decode("utf-8", errors="surrogateescape")
                for value in untracked.split(b"\0")
                if value and value.decode("utf-8", errors="surrogateescape") not in hidden
            ]
            if paths:
                run_git(cwd, ["add", "-N", "--", *paths])
        status = run_git(cwd, ["status", "--short"])
        if hidden:
            def runner_file(line: bytes) -> bool:
                entry = line[3:].decode("utf-8", errors="surrogateescape").strip()
                return any(path == entry or (entry.endswith("/") and path.startswith(entry)) for path in hidden)
            status = b"".join(line for line in status.splitlines(keepends=True) if not runner_file(line))
        (worker_dir / "status.txt").write_bytes(status)
        patch = run_git(cwd, ["diff", "--binary", "HEAD"])
    except PlanError as error:
        return None, str(error)
    if not patch.strip():
        return None, None
    diff_path = worker_dir / "diff.patch"
    diff_path.write_bytes(patch)
    return diff_path, None


def porcelain_paths(status: bytes) -> List[str]:
    tokens = status.decode("utf-8", errors="surrogateescape").split("\0")
    paths, index = [], 0
    while index < len(tokens):
        token = tokens[index]
        index += 1
        if len(token) < 4:
            continue
        if "R" in token[:2] or "C" in token[:2]:
            index += 1
        paths.append(token[3:])
    return sorted(paths)


def written_in_worktree(
    cwd: Path, diff_error: Optional[str], hidden: Sequence[str] = ()
) -> Tuple[Optional[List[str]], Optional[bool]]:
    if diff_error:
        return None, None
    try:
        status = run_git(cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored=no"])
    except PlanError:
        return None, None
    paths = [path for path in porcelain_paths(status) if path not in hidden]
    return paths[:MAX_LISTED_PATHS], bool(paths)


def checkout_root(cwd: Path) -> Optional[Path]:
    try:
        return Path(run_git(cwd, ["rev-parse", "--show-toplevel"], timeout=30).decode().strip()).resolve()
    except PlanError:
        return None


def file_fingerprint(path: Path) -> str:
    try:
        if path.is_symlink():
            return "link:" + os.readlink(path)
        if path.is_dir():
            return "dir"
        size = path.stat().st_size
        if size > FINGERPRINT_MAX_BYTES:
            return f"size:{size}:{path.stat().st_mtime_ns}"
        return hashlib.sha256(path.read_bytes()).hexdigest()
    except OSError:
        return "missing"


def checkout_snapshot(root: Path, ignore: Sequence[Path] = ()) -> Optional[Dict[str, str]]:
    try:
        raw = run_git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"], timeout=120)
    except PlanError:
        return None
    tokens = raw.decode("utf-8", errors="surrogateescape").split("\0")
    entries: Dict[str, str] = {}
    index = 0
    while index < len(tokens):
        token = tokens[index]
        index += 1
        if len(token) < 4:
            continue
        code, path = token[:2], token[3:]
        if "R" in code or "C" in code:
            index += 1
        absolute = root / path
        if any(is_inside(absolute, folder) for folder in ignore):
            continue
        entries[path] = f"{code}:{file_fingerprint(absolute)}"
        if len(entries) > SNAPSHOT_LIMIT:
            return None
    return entries


def guard_snapshot(root: Path, ignore: Sequence[Path] = ()) -> Optional[Dict[str, str]]:
    entries = checkout_snapshot(root, ignore)
    if entries is None:
        return None
    try:
        listing = run_git(root, ["submodule", "status", "--recursive"], timeout=120)
    except PlanError:
        return None
    for line in listing.decode("utf-8", errors="surrogateescape").splitlines():
        match = re.match(r"^[ +U][0-9a-f]+ (.+?)(?: \([^()]*\))?$", line)
        if not match:
            continue
        inner = checkout_snapshot(root / match.group(1), ignore)
        if inner is None:
            return None
        entries.update({f"{match.group(1)}/{path}": value for path, value in inner.items()})
    return entries


def guarded_checkouts(workers: Sequence[Dict[str, Any]]) -> Dict[str, List[str]]:
    roots: Dict[str, List[str]] = {}
    for worker in workers:
        if not worker["isolate"] or worker["provider"] in CONFINED_PROVIDERS:
            continue
        root = checkout_root(Path(worker["cwd"]))
        if root is not None:
            roots.setdefault(str(root), []).append(worker["id"])
    return roots


def checkout_guard(
    roots: Dict[str, List[str]],
    before: Dict[str, Optional[Dict[str, str]]],
    ignore: Sequence[Path],
    workers: Sequence[Dict[str, Any]] = (),
    outcomes: Sequence[Dict[str, Any]] = (),
) -> Optional[Dict[str, Any]]:
    if not roots:
        return None
    touched = {outcome["id"]: [*(outcome.get("touchedFiles") or []), *(outcome.get("sharedChanges") or {})]
               for outcome in outcomes}
    entries = []
    for root, guarded in roots.items():
        shared = [worker["id"] for worker in workers if worker["mode"] == "write" and not worker["isolate"]
                  and str(checkout_root(Path(worker["cwd"])) or "") == root]
        explained = {path for worker_id in shared for path in touched.get(worker_id) or []}
        after = guard_snapshot(Path(root), ignore)
        start = before.get(root)
        if start is None or after is None:
            entries.append({"root": root, "workers": guarded, "sharedWriters": shared, "status": "unverified",
                            "changed": [], "changedCount": None})
            continue
        changed = [path for path in changed_paths(start, after) if path not in explained]
        entries.append({"root": root, "workers": guarded, "sharedWriters": shared,
                        "status": "changed" if changed else "clean",
                        "changed": changed[:CHECKOUT_GUARD_PATH_LIMIT], "changedCount": len(changed)})
    statuses = {entry["status"] for entry in entries}
    status = "changed" if "changed" in statuses else "unverified" if "unverified" in statuses else "clean"
    return {
        "status": status,
        "why": "these workers ran isolated on providers that cannot be confined to their worktree",
        "roots": entries,
        "required": ("Run git status and git diff in every root listed here, and inside changed submodules, before "
                     "reviewing or integrating worker diffs. A change can be the user's own work or a worker that "
                     "left its worktree: show it to the user and ask before keeping, moving or discarding it."),
    }


def changed_paths(before: Dict[str, str], after: Dict[str, str]) -> List[str]:
    return sorted(path for path in set(before) | set(after) if before.get(path) != after.get(path))


class CheckoutRegistry:
    def __init__(self, ignore: Sequence[Path] = ()) -> None:
        self.lock = threading.Lock()
        self.active: Dict[Path, Dict[str, str]] = {}
        self.overlaps: Dict[str, Dict[str, str]] = {}
        self.ignore = list(ignore)
        self.timeline: Dict[Path, List[Tuple[Optional[Dict[str, str]], Dict[str, str]]]] = {}
        self.starts: Dict[str, int] = {}

    def enter(self, root: Path, worker_id: str, mode: str) -> Optional[Dict[str, str]]:
        with self.lock:
            active = self.active.setdefault(root, {})
            mine = self.overlaps.setdefault(worker_id, {})
            for other, other_mode in active.items():
                mine[other] = other_mode
                self.overlaps.setdefault(other, {})[worker_id] = mode
            active[worker_id] = mode
            snapshot = checkout_snapshot(root, self.ignore)
            events = self.timeline.setdefault(root, [])
            events.append((snapshot, dict(active)))
            self.starts[worker_id] = len(events) - 1
            return snapshot

    def leave(self, root: Path, worker_id: str) -> Tuple[Dict[str, str], Optional[Dict[str, Any]]]:
        with self.lock:
            active = self.active.get(root, {})
            active.pop(worker_id, None)
            events = self.timeline.setdefault(root, [])
            events.append((checkout_snapshot(root, self.ignore), dict(active)))
            start = self.starts.pop(worker_id, None)
            attribution = attribute_changes(events[start:], worker_id) if start is not None else None
            return dict(self.overlaps.pop(worker_id, {})), attribution


def attribute_changes(
    events: Sequence[Tuple[Optional[Dict[str, str]], Dict[str, str]]], worker_id: str
) -> Optional[Dict[str, Any]]:
    own: List[str] = []
    shared: Dict[str, List[str]] = {}
    for (start, running), (end, _) in zip(events, events[1:]):
        if start is None or end is None:
            return None
        changed = changed_paths(start, end)
        if not changed:
            continue
        writers = sorted(name for name, mode in running.items() if mode == "write")
        readers = sorted(name for name, mode in running.items() if mode != "write")
        if writers == [worker_id] or (not writers and readers == [worker_id]):
            own += changed
        elif worker_id in writers or not writers:
            others = [name for name in (writers or readers) if name != worker_id]
            for path in changed:
                shared[path] = sorted(set(shared.get(path, [])) | set(others))
    return {"own": sorted(set(own)), "shared": dict(sorted(shared.items()))}


def parse_handoff(text: str) -> Dict[str, Optional[str]]:
    status = verdict = summary = None
    for match in HANDOFF_LINE.finditer(text or ""):
        key, value = match.group(1).upper(), match.group(2).strip()
        if key == "STATUS":
            candidate = value.split()[0].strip(".,;:").upper()
            status = candidate if candidate in WORKER_STATUSES else status
        elif key == "VERDICT":
            candidate = re.sub(r"[\s-]+", "_", value.strip(".,;: ")).upper()
            verdict = next((option for option in VERDICTS if candidate.startswith(option)), verdict)
        else:
            summary = value
    if summary and len(summary) > NOTE_LIMITS["workerWhy"]:
        summary = summary[: NOTE_LIMITS["workerWhy"] - 3].rstrip() + "..."
    return {"workerStatus": status, "workerSummary": summary, "verdict": verdict}


def extract_details(values: Sequence[Any]) -> Dict[str, List[str]]:
    denials: List[str] = []
    billed: List[str] = []
    commands: Dict[str, str] = {}
    for value in values:
        if not isinstance(value, dict):
            continue
        data = value.get("data")
        if isinstance(data, dict) and value.get("type") == "tool.execution_start":
            arguments = data.get("arguments")
            target = (arguments.get("command") or arguments.get("path")) if isinstance(arguments, dict) else None
            label = f"{data.get('toolName') or 'tool'}: {target}" if isinstance(target, str) else str(data.get("toolName") or "tool")
            commands[str(data.get("toolCallId"))] = label
        if isinstance(data, dict) and value.get("type") == "tool.execution_complete" and data.get("success") is False:
            result = data.get("result")
            content = result.get("content") if isinstance(result, dict) else result
            error = data.get("error")
            denied = isinstance(error, dict) and error.get("code") == "denied"
            if denied or (isinstance(content, str) and content.lstrip().startswith("Permission")):
                denials.append(commands.get(str(data.get("toolCallId")), str(data.get("toolName") or "tool")))
        for call in value.get("tool_calls") or [] if value.get("role") == "assistant" else []:
            function = call.get("function") if isinstance(call, dict) else None
            if isinstance(function, dict):
                try:
                    arguments = json.loads(function.get("arguments") or "{}")
                except ValueError:
                    arguments = {}
                command = arguments.get("command") if isinstance(arguments, dict) else None
                name = str(function.get("name") or "tool")
                commands[str(call.get("id"))] = f"{name}: {command}" if isinstance(command, str) else name
        content = value.get("content")
        if value.get("role") == "tool" and isinstance(content, str) and "was denied by permission rule" in content:
            denials.append(commands.get(str(value.get("tool_call_id")), "tool"))
        part = value.get("part")
        state = part.get("state") if isinstance(part, dict) and value.get("type") == "tool_use" else None
        if isinstance(state, dict) and state.get("status") == "error" and str(state.get("error", "")).startswith("Permission denied"):
            command = (state.get("input") or {}).get("command") if isinstance(state.get("input"), dict) else None
            tool = str(part.get("tool") or "tool")
            denials.append(f"{tool}: {command}" if isinstance(command, str) else tool)
        for raw in (value.get("permission_denials"), value.get("denied_actions")):
            if isinstance(raw, list):
                denials.extend(str(item.get("tool_name") or item.get("toolName") or item.get("display_name")
                                   or item.get("action") or item.get("tool") or "tool") if isinstance(item, dict)
                              else item if isinstance(item, str) else "tool" for item in raw)
        usage = value.get("modelUsage")
        if isinstance(usage, dict) and usage:
            billed = sorted(str(key) for key in usage)
    return {"permissionDenials": denials, "billedModels": billed}


def tail_text(path: Path, lines: int = 20) -> str:
    size = file_bytes(path)
    if not size:
        return ""
    with path.open("rb") as handle:
        handle.seek(max(0, size - 65536))
        text = handle.read().decode("utf-8", errors="replace")
    kept = [line for line in text.splitlines() if line.strip()]
    return "\n".join(kept[-lines:])


def classify_failure(
    status: str, error: Optional[str], stderr_path: Path, result_text: str, stalled: bool
) -> Tuple[Optional[str], Optional[str]]:
    if status == "succeeded":
        return None, None
    if stalled:
        return "stalled", None
    if status == "timed_out":
        return "timed_out", None
    if str(error or "").startswith("executable not found"):
        return "not_installed", None
    text = "\n".join(part for part in (error or "", tail_text(stderr_path), (result_text or "")[-4000:]) if part)
    for kind, pattern in FAILURE_PATTERNS:
        if pattern.search(text):
            if kind != "rate_limited":
                return kind, None
            reset = re.search(r"\b(?:resets?|try again|retry)\b[^\n.]{0,60}", text, re.IGNORECASE)
            return kind, reset.group(0).strip() if reset else None
    if "structured JSON" in str(error) or "result object" in str(error):
        return "invalid_output", None
    if "no final result" in str(error):
        return "no_result", None
    return "error", None


class BatchState:
    def __init__(self, path: Path, initial: Dict[str, Any]) -> None:
        self.path = path
        self.value = initial
        self.lock = threading.Lock()
        atomic_write_json(self.path, self.value)

    def update_worker(self, worker_id: str, patch: Dict[str, Any]) -> None:
        with self.lock:
            self.value["workers"][worker_id].update(patch)
            atomic_write_json(self.path, self.value)

    def update_budget(self, usage: Dict[str, Any]) -> None:
        with self.lock:
            self.value["budgetUsage"] = usage
            atomic_write_json(self.path, self.value)

    def finish(self, status: str, extra: Optional[Dict[str, Any]] = None) -> None:
        with self.lock:
            self.value["status"] = status
            self.value["finishedAt"] = now_iso()
            if extra:
                self.value.update(extra)
            atomic_write_json(self.path, self.value)


class ProcessRegistry:
    def __init__(self) -> None:
        self.processes: Dict[int, subprocess.Popen] = {}
        self.stopping = False
        self.lock = threading.Lock()

    def add(self, process: subprocess.Popen) -> None:
        with self.lock:
            self.processes[process.pid] = process
            stopping = self.stopping
        if stopping:
            stop_process_tree(process)

    def remove(self, process: subprocess.Popen) -> None:
        with self.lock:
            self.processes.pop(process.pid, None)

    def stop_all(self) -> None:
        with self.lock:
            processes = list(self.processes.values())
            self.stopping = True
        for process in processes:
            stop_process_tree(process)


def orchestration_refusal(
    limits: Dict[str, Any],
    used: Dict[str, Any],
    calls: int = 0,
    cost: Optional[float] = None,
    tokens: Optional[int] = None,
) -> Optional[str]:
    max_calls = limits.get("maxCalls")
    if max_calls is not None and int(used.get("calls") or 0) + calls >= max_calls:
        return f"orchestration budget maxCalls {max_calls} exhausted"
    spent = [value for value in (number(used.get("reportedCostUsd")), cost) if value is not None]
    max_cost = limits.get("maxReportedCostUsd")
    if max_cost is not None and spent and sum(spent) >= max_cost:
        return f"orchestration budget maxReportedCostUsd {max_cost} exhausted"
    counted = [value for value in (number(used.get("reportedTokens")), tokens) if value is not None]
    max_tokens = limits.get("maxReportedTokens")
    if max_tokens is not None and counted and sum(counted) >= max_tokens:
        return f"orchestration budget maxReportedTokens {max_tokens} exhausted"
    return None


class BudgetTracker:
    """Thread-safe batch budget. Gates are checked at worker submit time, so with
    maxConcurrent > 1 they are approximate: already-running workers finish."""

    def __init__(
        self,
        budget: Dict[str, Any],
        outer: Optional[Dict[str, Any]] = None,
        max_concurrent: int = 1,
        workers: int = 1,
        state: Optional[BatchState] = None,
    ) -> None:
        self.budget = budget
        self.state = state
        self.outer_limits: Dict[str, Any] = (outer or {}).get("limits", {})
        self.outer_used: Dict[str, Any] = (outer or {}).get("used", {})
        self.max_concurrent = max_concurrent
        self.workers = workers
        self.finished: set = set()
        self.reserved: Dict[str, float] = {}
        self.lock = threading.Lock()
        self.calls = 0
        self.started_clock = time.monotonic()
        self.reported_cost = 0.0
        self.cost_seen = False
        self.reported_tokens = 0
        self.tokens_seen = False

    def remaining_wall(self) -> Optional[float]:
        limit = self.budget.get("maxWallSeconds")
        if limit is None:
            return None
        return limit - (time.monotonic() - self.started_clock)

    def remaining_cost(self) -> Optional[float]:
        limits = []
        plan_limit = self.budget.get("maxReportedCostUsd")
        if plan_limit is not None:
            limits.append(plan_limit - self.reported_cost)
        outer_limit = self.outer_limits.get("maxReportedCostUsd")
        if outer_limit is not None:
            limits.append(outer_limit - (number(self.outer_used.get("reportedCostUsd")) or 0) - self.reported_cost)
        return min(limits) if limits else None

    def refusal(self) -> Optional[str]:
        max_calls = self.budget.get("maxCalls")
        if max_calls is not None and self.calls >= max_calls:
            return f"budget maxCalls {max_calls} exhausted"
        max_wall = self.budget.get("maxWallSeconds")
        if max_wall is not None and time.monotonic() - self.started_clock >= max_wall:
            return f"budget maxWallSeconds {max_wall} exhausted"
        max_cost = self.budget.get("maxReportedCostUsd")
        if max_cost is not None and self.cost_seen and self.reported_cost >= max_cost:
            return f"budget maxReportedCostUsd {max_cost} exhausted"
        max_tokens = self.budget.get("maxReportedTokens")
        if max_tokens is not None and self.tokens_seen and self.reported_tokens >= max_tokens:
            return f"budget maxReportedTokens {max_tokens} exhausted"
        return orchestration_refusal(
            self.outer_limits,
            self.outer_used,
            self.calls,
            self.reported_cost if self.cost_seen else None,
            self.reported_tokens if self.tokens_seen else None,
        )

    def admit(self, worker_id: str, wants_cost_cap: bool = False) -> Tuple[Optional[str], Optional[float]]:
        with self.lock:
            refusal = self.refusal()
            if refusal is not None:
                return refusal, None
            cap = None
            remaining = self.remaining_cost() if wants_cost_cap else None
            if remaining is not None:
                free = remaining - sum(self.reserved.values())
                pending = self.workers - len(self.finished)
                slots = max(1, min(self.max_concurrent, pending) - len(self.reserved))
                cap = math.floor(max(0.0, free) / slots * 100) / 100
                if cap < 0.01:
                    return "budget maxReportedCostUsd leaves less than $0.01 for this worker", None
                self.reserved[worker_id] = cap
            self.calls += 1
            if self.state is not None:
                self.state.update_budget(self.usage_snapshot())
            return None, cap

    def finish(self, worker_id: str, metrics: Dict[str, Any]) -> None:
        with self.lock:
            if worker_id in self.finished:
                return
            self.finished.add(worker_id)
            self.reserved.pop(worker_id, None)
            cost = metrics.get("totalCostUsd")
            if isinstance(cost, (int, float)) and not isinstance(cost, bool):
                self.cost_seen = True
                self.reported_cost += cost
            tokens = reported_total_tokens(metrics.get("usage"))
            if tokens is not None:
                self.tokens_seen = True
                self.reported_tokens += tokens
            if self.state is not None:
                self.state.update_budget(self.usage_snapshot())

    def usage_snapshot(self) -> Dict[str, Any]:
        return {
            "calls": self.calls,
            "wallSeconds": round(time.monotonic() - self.started_clock, 3),
            "reportedCostUsd": round(self.reported_cost, 6) if self.cost_seen else None,
            "reportedTokens": self.reported_tokens if self.tokens_seen else None,
        }

    def usage(self) -> Dict[str, Any]:
        with self.lock:
            return self.usage_snapshot()


# Providers whose resume keeps the session id (measured 2026-11-04: Claude and Agy). For them, a different
# session id after a resume means the provider did not find the session and started a new one from scratch.
RESUME_KEEPS_SESSION_ID = ("claude", "agy")


def lost_resume(worker: Dict[str, Any], session: Optional[str]) -> Optional[str]:
    resume = worker.get("resume")
    if not resume or worker["provider"] not in RESUME_KEEPS_SESSION_ID or not session or session == resume:
        return None
    return f"{worker['provider']} could not resume session {resume} and started session {session} instead"


def prior_session_total(folder: Path, provider: str, session: str, skip: Path) -> Optional[Dict[str, Optional[float]]]:
    """Latest running totals reported by an earlier worker of the same provider session in this orchestration."""
    best: Optional[Dict[str, Any]] = None
    for path in folder.glob("*/workers/*/outcome.json"):
        if path == skip:
            continue
        outcome = read_optional_json(path)
        if not isinstance(outcome, dict) or outcome.get("provider") != provider or outcome.get("sessionId") != session:
            continue
        if best is None or str(outcome.get("finishedAt") or "") >= str(best.get("finishedAt") or ""):
            best = outcome
    if best is None:
        return None
    metrics = best.get("metrics") if isinstance(best.get("metrics"), dict) else {}
    return {"costUsd": number(metrics.get("totalCostUsd")), "tokens": reported_total_tokens(metrics.get("usage"))}


def resumed_increment(
    worker: Dict[str, Any], run_dir: Path, session: Optional[str], metrics: Dict[str, Any]
) -> Tuple[Dict[str, Any], Optional[str]]:
    """Metrics the budget should count for a resumed worker, and whether the increment is confirmed.

    Claude's total_cost_usd and Agy's token usage are running totals for the whole conversation, so a resumed
    worker is charged only what it added. Without the earlier total the reported value is kept (never lower)."""
    fields = ACCUMULATING_METRICS.get(worker["provider"], ())
    if not worker.get("resume") or not fields or not session:
        return metrics, None
    prior = prior_session_total(run_dir.parent, worker["provider"], session, run_dir / "workers" / worker["id"] / "outcome.json")
    if prior is None:
        return metrics, "unconfirmed"
    adjusted = dict(metrics)
    now = {"costUsd": number(metrics.get("totalCostUsd")), "tokens": reported_total_tokens(metrics.get("usage"))}
    for name in fields:
        if now[name] is None or prior[name] is None or now[name] < prior[name]:
            return metrics, "unconfirmed"
        if name == "costUsd":
            adjusted["totalCostUsd"] = round(now[name] - prior[name], 6)
        else:
            adjusted["usage"] = {"total_tokens": int(now[name] - prior[name])}
    return adjusted, "confirmed"


def run_worker(
    worker: Dict[str, Any],
    run_id: str,
    run_dir: Path,
    state: BatchState,
    help_cache: Dict[str, str],
    help_lock: threading.Lock,
    registry: ProcessRegistry,
    tracker: BudgetTracker,
    checkouts: CheckoutRegistry,
) -> Dict[str, Any]:
    worker_id = worker["id"]
    worker_dir = run_dir / "workers" / worker_id
    worker_dir.mkdir(parents=True, exist_ok=True)
    prompt_path = worker_dir / "prompt.txt"
    stdout_path = worker_dir / "stdout.log"
    stderr_path = worker_dir / "stderr.log"
    outcome_path = worker_dir / "outcome.json"
    prompt_path.write_text(worker["task"], encoding="utf-8")
    started_clock = time.monotonic()
    outcome: Dict[str, Any] = {
        "id": worker_id,
        "provider": worker["provider"],
        "status": "failed",
        "exitCode": None,
        "timedOut": False,
        "startedAt": now_iso(),
        "finishedAt": None,
        "durationSeconds": 0.0,
        "cwd": worker["cwd"],
        "originCwd": worker["cwd"],
        "worktree": None,
        "resultPath": None,
        "stdoutPath": None,
        "stderrPath": None,
        "diffPath": None,
        "diffError": None,
        "sessionId": None,
        "resumeIncrement": None,
        "metrics": {},
        "costCapUsd": None,
        "error": None,
        "failureKind": None,
        "resetHint": None,
        "workerStatus": None,
        "workerSummary": None,
        "verdict": None,
        "permissionDenials": [],
        "billedModels": [],
        "readOnlyViolation": None,
        "touchedFiles": None,
        "dirtyBefore": None,
        "sharedCheckoutWith": [],
        "sharedChanges": {},
    }

    def settle(**fields: Any) -> Dict[str, Any]:
        outcome.update(fields)
        outcome["finishedAt"] = now_iso()
        outcome["durationSeconds"] = round(time.monotonic() - started_clock, 3)
        try:
            policy_path = Path(state.value["policyPath"])
            if worker["provider"] in QUOTA_PROVIDERS and stdout_path.is_file():
                values = json_values(stdout_path.read_text(encoding="utf-8", errors="replace"), "jsonl")
                outcome["quota"] = worker_quota(worker["provider"], values, policy_path)
            else:
                save_usage(policy_path, None)
        except (OSError, PlanError) as error:
            outcome["quotaError"] = str(error)
        atomic_write_json(outcome_path, outcome)
        state.update_worker(worker_id, outcome)
        return outcome

    if (run_dir / STOP_FILE).exists():
        tracker.finish(worker_id, {})
        return settle(status="skipped", error="stopped on request", failureKind="stopped")
    if not state.value.get("allowLowQuota"):
        try:
            quota_stop = quota_refusal([worker], Path(state.value["policyPath"]))
        except (OSError, PlanError):
            quota_stop = None
        if quota_stop is not None:
            tracker.finish(worker_id, {})
            return settle(status="skipped", error=quota_stop, failureKind="quota_low")
    refusal, cost_cap = tracker.admit(worker_id, worker["provider"] == "claude")
    if refusal is not None:
        tracker.finish(worker_id, {})
        return settle(status="skipped", error=refusal, failureKind="budget")

    process: Optional[subprocess.Popen] = None
    root: Optional[Path] = None
    metrics: Dict[str, Any] = {}
    try:
        cwd = prepare_worktree(worker, run_id) if worker["isolate"] else Path(worker["cwd"])
        kimi_rules = (worker["provider"] == "kimi" and worker["isolate"]
                      and write_kimi_rules(cwd, worker.get("trust"), worker["mode"] == "read-only"))
        hidden = [KIMI_RULES_PATH] if kimi_rules else []
        outcome.update(cwd=str(cwd), worktree=str(cwd) if worker["isolate"] else None)
        timeout = worker["timeoutSeconds"]
        remaining_wall = tracker.remaining_wall()
        if remaining_wall is not None:
            timeout = max(1, int(min(timeout, remaining_wall)))
        args, stdin_prompt, output_format, result_path = build_invocation(
            worker, cwd, worker_dir, help_cache, help_lock, timeout, cost_cap
        )
        applied_cost_cap = cost_cap if "--max-budget-usd" in args else None
        outcome["costCapUsd"] = applied_cost_cap
        before = None
        if not worker["isolate"]:
            root = checkout_root(cwd)
            if root is not None:
                before = checkouts.enter(root, worker_id, worker["mode"])
        state.update_worker(
            worker_id,
            {
                "status": "running",
                "startedAt": outcome["startedAt"],
                "cwd": str(cwd),
                "worktree": outcome["worktree"],
                "costCapUsd": applied_cost_cap,
            },
        )
        with stdout_path.open("wb") as stdout_file, stderr_path.open("wb") as stderr_file:
            stdin_mode = subprocess.PIPE if stdin_prompt else subprocess.DEVNULL
            if (run_dir / STOP_FILE).exists():
                if root is not None:
                    checkouts.leave(root, worker_id)
                tracker.finish(worker_id, {})
                return settle(status="skipped", error="stopped on request", failureKind="stopped")
            environment = worker_environment(worker["provider"], worker.get("trust"))
            environment["PWD"] = str(cwd)
            if kimi_rules:
                environment[KIMI_TRUST_ENV] = "true"
            if worker["provider"] == "opencode":
                environment["OPENCODE_CONFIG_CONTENT"] = opencode_config(worker.get("trust"), worker["mode"] == "read-only")
            process = start_process(args, cwd, stdin_mode, stdout_file, stderr_file, environment)
            registry.add(process)
            outcome["pid"] = process.pid
            outcome["processStartTime"] = process_start_time(process.pid)
            state.update_worker(worker_id, {"pid": process.pid, "processStartTime": outcome["processStartTime"]})
            if stdin_prompt and process.stdin is not None:
                feed_stdin(process.stdin, worker["task"].encode("utf-8"))
            exit_code, ended = watch_process(
                process, worker_id, timeout, None if worker["provider"] == "agy" else worker["idleTimeoutSeconds"],
                (stdout_path, stderr_path), state
            )
            close_process_job(process)
            registry.remove(process)
        overlapped, attribution = checkouts.leave(root, worker_id) if root is not None else ({}, None)
        status, result_text, values, error = classify_result(
            worker["provider"], output_format, stdout_path, result_path, exit_code, ended is not None
        )
        if ended == "stalled":
            error = f"worker printed nothing for {worker['idleTimeoutSeconds']}s"
        metrics = extract_metrics(values)
        details = extract_details(values)
        if not result_text and details["permissionDenials"] and status == "failed":
            error = "permission denied: " + ", ".join(details["permissionDenials"])
        handoff = parse_handoff(result_text)
        kind, reset_hint = classify_failure(status, error, stderr_path, result_text, ended == "stalled")
        session = extract_session(values)
        lost = lost_resume(worker, session) if status == "succeeded" else None
        if lost:
            # The provider answered from a brand new session with only the short resume brief: never let that pass as DONE.
            status, error, kind, reset_hint = "failed", lost, "session_not_found", None
            handoff = {key: None for key in handoff}
            budget_metrics, increment = metrics, None
        else:
            budget_metrics, increment = resumed_increment(worker, run_dir, session, metrics)
        if ended == "stopped":
            status, error, kind, reset_hint = "stopped", "stopped on request", "stopped", None
        verify = worker.get("verifyReadOnly", False)
        diff_path, diff_error = (
            capture_diff(cwd, worker_dir, worker["isolate"], hidden) if worker["mode"] == "write" or verify else (None, None)
        )
        touched = dirty_before = violation = None
        shared: Dict[str, List[str]] = {}
        if verify:
            touched, violation = written_in_worktree(cwd, diff_error, hidden)
        if before is not None and attribution is not None:
            touched = attribution["own"][:MAX_LISTED_PATHS]
            shared = dict(list(attribution["shared"].items())[:MAX_LISTED_PATHS])
            if worker["mode"] == "read-only":
                violation = True if touched else (None if shared else False)
            else:
                diff_paths = []
                if diff_path is not None:
                    diff_paths = run_git(cwd, ["diff", "--name-only", "-z", "HEAD"]).decode(
                        "utf-8", errors="surrogateescape"
                    ).split("\0")
                dirty_before = sorted(set(before).intersection(diff_paths))[:MAX_LISTED_PATHS]
        tracker.finish(worker_id, budget_metrics)
        return settle(
            status=status,
            exitCode=exit_code,
            timedOut=ended is not None,
            resultPath=str(result_path),
            stdoutPath=str(stdout_path),
            stderrPath=str(stderr_path),
            diffPath=str(diff_path) if diff_path else None,
            diffError=diff_error,
            sessionId=session,
            metrics=metrics,
            resumeIncrement=increment,
            error=error,
            failureKind=kind,
            resetHint=reset_hint,
            readOnlyViolation=violation,
            touchedFiles=touched,
            dirtyBefore=dirty_before,
            sharedCheckoutWith=sorted(overlapped),
            sharedChanges=shared,
            **handoff,
            **details,
        )
    except Exception as error:  # Every worker failure must settle the batch state.
        if process is not None:
            stop_process_tree(process)
            registry.remove(process)
        if root is not None:
            checkouts.leave(root, worker_id)
        tracker.finish(worker_id, metrics)
        if isinstance(error, WorktreeSeedError):
            outcome.update(worktree=str(error.worktree), cwd=str(error.worktree))
        message = str(error)
        return settle(
            status="failed",
            error=message,
            failureKind="not_installed" if message.startswith("executable not found") else "error",
            stdoutPath=str(stdout_path),
            stderrPath=str(stderr_path),
        )


def validate_orchestration_limits(raw: Any, label: str) -> Dict[str, Any]:
    limits = validate_budget(raw, label)
    extra = set(limits) - set(ORCHESTRATION_BUDGET_FIELDS)
    if extra:
        raise PlanError(
            f"{label} only takes {', '.join(ORCHESTRATION_BUDGET_FIELDS)}, not {', '.join(sorted(extra))}"
        )
    return limits


def load_orchestration_budget(folder: Path) -> Dict[str, Any]:
    path = folder / ORCHESTRATION_BUDGET_FILE
    if not path.is_file():
        return {}
    raw = read_json(path)
    if not isinstance(raw, dict) or raw.get("version") != 1:
        raise PlanError(f"{path} must be an object with version 1")
    return validate_orchestration_limits(raw.get("limits"), f"{path.name} limits")


def orchestration_usage(folder: Path, exclude: Optional[Path] = None) -> Dict[str, Any]:
    calls, runs = 0, 0
    cost: Optional[float] = None
    tokens: Optional[int] = None
    if not folder.is_dir():
        return {"runs": 0, "calls": 0, "reportedCostUsd": None, "reportedTokens": None}
    for child in sorted(folder.iterdir()):
        if exclude is not None and child.resolve() == exclude.resolve():
            continue
        state = read_optional_json(child / "state.json")
        if not isinstance(state, dict):
            continue
        runs += 1
        usage = state.get("budgetUsage") if isinstance(state.get("budgetUsage"), dict) else {}
        calls += int(number(usage.get("calls")) or 0)
        spent = number(usage.get("reportedCostUsd"))
        if spent is not None:
            cost = (cost or 0.0) + spent
        reported = number(usage.get("reportedTokens"))
        if reported is not None:
            tokens = (tokens or 0) + int(reported)
    return {
        "runs": runs,
        "calls": calls,
        "reportedCostUsd": round(cost, 6) if cost is not None else None,
        "reportedTokens": tokens,
    }


def budget_payload(folder: Path, updates: Dict[str, Any], clear: bool) -> Dict[str, Any]:
    folder = folder.expanduser().resolve()
    path = folder / ORCHESTRATION_BUDGET_FILE
    if clear:
        if path.exists():
            path.unlink()
        limits: Dict[str, Any] = {}
    else:
        limits = load_orchestration_budget(folder)
        if updates:
            limits = validate_orchestration_limits({**limits, **updates}, "budget")
            folder.mkdir(parents=True, exist_ok=True)
            atomic_write_json(path, {"version": 1, "limits": limits, "updatedAt": now_iso()})
    used = orchestration_usage(folder)
    remaining: Dict[str, Any] = {}
    if "maxCalls" in limits:
        remaining["calls"] = max(0, limits["maxCalls"] - used["calls"])
    if "maxReportedCostUsd" in limits:
        remaining["reportedCostUsd"] = round(max(0.0, limits["maxReportedCostUsd"] - (used["reportedCostUsd"] or 0)), 6)
    if "maxReportedTokens" in limits:
        remaining["reportedTokens"] = max(0, limits["maxReportedTokens"] - (used["reportedTokens"] or 0))
    return {
        "path": str(path),
        "limits": limits,
        "used": used,
        "remaining": remaining,
        "note": "Reported cost covers only CLIs that report it; token and call limits cover the rest.",
    }


def run_with_worker(folder: Path, worker_id: str) -> Path:
    for run_dir in reversed(wave_dirs(folder)):
        state = read_optional_json(run_dir / "state.json")
        if isinstance(state, dict) and worker_id in state.get("workers", {}):
            return run_dir
    raise PlanError(f"{folder} has no worker {worker_id}")


def mark_payload(run_dir: Path, worker_id: str, mark: str, why: Optional[str]) -> Dict[str, Any]:
    run_dir = run_with_worker(run_dir.expanduser().resolve(), worker_id)
    entry = {
        "worker": worker_id,
        "mark": mark,
        "why": optional_note(why, "mark why", NOTE_LIMITS["workerWhy"]),
        "markedAt": now_iso(),
    }
    atomic_write_json(run_dir / "workers" / worker_id / "mark.json", entry)
    return entry


def orchestrations_home() -> Path:
    configured = os.environ.get("ALETHE_ORCHESTRATE_HOME")
    if configured:
        return Path(configured).expanduser()
    return default_policy_path().parent / "orchestrations"


def slugify(text: str, fallback: str) -> str:
    plain = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    value = re.sub(r"[^a-z0-9]+", "-", plain.lower()).strip("-")[:40].strip("-")
    return value or fallback


def current_pointer_path() -> Path:
    session = os.environ.get("CLAUDE_CODE_SESSION_ID") or os.environ.get("ALETHE_SESSION")
    home = orchestrations_home()
    return home / "current" / session_state_filename(session) if session else home / CURRENT_FILE


def set_current(folder: Path) -> None:
    path = current_pointer_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    atomic_write_json(path, {"version": 1, "folder": str(folder), "updatedAt": now_iso()})


def current_folder() -> Optional[Path]:
    raw = read_optional_json(current_pointer_path())
    folder = raw.get("folder") if isinstance(raw, dict) else None
    if not isinstance(folder, str) or not Path(folder).is_dir():
        return None
    return Path(folder)


def resolve_folder(raw: Optional[Path]) -> Path:
    if raw is not None:
        return raw.expanduser().resolve()
    current = current_folder()
    if current is None:
        raise PlanError("no current orchestration; pass its folder or start one with new")
    return current


def wave_dirs(folder: Path) -> List[Path]:
    if (folder / "state.json").is_file():
        return [folder]
    if not folder.is_dir():
        return []
    return sorted(child for child in folder.iterdir() if (child / "state.json").is_file())


def next_wave_dir(folder: Path, phase: Any) -> Path:
    if (folder / "state.json").is_file():
        raise PlanError(f"{folder} is a single run; start an orchestration with new to add waves")
    numbered = [child for child in folder.iterdir() if child.is_dir() and re.match(r"^\d{2,}-", child.name)] if folder.is_dir() else []
    return folder / f"{len(numbered) + 1:02d}-{slugify(phase if isinstance(phase, str) else '', 'wave')}"


def lead_identity(spec: Optional[str]) -> Optional[Dict[str, Any]]:
    if spec:
        provider, _, model = spec.partition(":")
        return {"provider": optional_name(provider.lower(), "--lead"), "model": optional_name(model or None, "--lead model"),
                "effort": None, "source": "flag"}
    if os.environ.get("CLAUDECODE") == "1":
        effort = os.environ.get("CLAUDE_EFFORT") or None
        return {"provider": "claude", "model": None,
                "effort": effort if effort and SAFE_NAME_PATTERN.fullmatch(effort) else None, "source": "environment"}
    return None


def lead_text(lead: Optional[Dict[str, Any]]) -> Optional[str]:
    if not lead:
        return None
    detail = ", ".join(str(part) for part in (lead.get("model"), lead.get("effort")) if part)
    return f"{lead.get('provider')} ({detail})" if detail else str(lead.get("provider"))


def new_orchestration(title: str, playbook: Optional[str], why: Optional[str], lead: Optional[str] = None) -> Dict[str, Any]:
    meta = {
        "version": 1,
        "title": optional_note(require_string(title, "title"), "title", NOTE_LIMITS["title"]),
        "playbook": optional_name(playbook, "playbook"),
        "why": optional_note(why, "why", NOTE_LIMITS["why"]),
        "lead": lead_identity(lead),
        "createdAt": now_iso(),
    }
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    folder = orchestrations_home() / f"{stamp}-{slugify(meta['title'], 'orchestration')}"
    folder.mkdir(parents=True)
    atomic_write_json(folder / ORCHESTRATION_FILE, meta)
    set_current(folder)
    return {"folder": str(folder), **meta}


def orchestration_meta(folder: Optional[Path]) -> Dict[str, Any]:
    raw = read_optional_json(folder / ORCHESTRATION_FILE) if folder is not None else None
    return raw if isinstance(raw, dict) else {}


def add_note(folder: Path, text: str, kind: str) -> Dict[str, Any]:
    if not folder.is_dir():
        raise PlanError(f"not an orchestration folder: {folder}")
    note = optional_note(text, "note", NOTE_LIMITS["note"])
    if not note:
        raise PlanError("a note needs text")
    entry = {"at": now_iso(), "kind": kind, "text": note}
    with (folder / JOURNAL_FILE).open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(entry, ensure_ascii=False) + "\n")
    return entry


def read_journal(folder: Optional[Path]) -> List[Dict[str, Any]]:
    if folder is None:
        return []
    try:
        lines = (folder / JOURNAL_FILE).read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    entries = []
    for line in lines:
        try:
            entry = json.loads(line)
        except ValueError:
            continue
        if isinstance(entry, dict) and entry.get("kind") in NOTE_KINDS and isinstance(entry.get("text"), str):
            entries.append(entry)
    return entries


def stop_payload(folder: Path) -> Dict[str, Any]:
    running = []
    unverified = []
    for run_dir in wave_dirs(folder):
        state = read_optional_json(run_dir / "state.json")
        if not isinstance(state, dict) or state.get("status") not in ("running", "interrupted"):
            continue
        if not isinstance(state.get("workers"), dict) or any(not isinstance(entry, dict) for entry in state["workers"].values()):
            raise PlanError(f"invalid worker state in {run_dir / 'state.json'}; repair it before stopping recorded PIDs")
        atomic_write_text(run_dir / STOP_FILE, now_iso() + "\n")
        for worker_id, entry in state.get("workers", {}).items():
            if entry.get("status") in (*RAN_STATUSES, "skipped"):
                continue
            outcome_path = run_dir / "workers" / worker_id / "outcome.json"
            outcome = read_optional_json(outcome_path)
            if outcome_path.exists() and not isinstance(outcome, dict):
                unverified.append(entry.get("pid"))
                continue
            if isinstance(outcome, dict) and outcome.get("status") in (*RAN_STATUSES, "skipped"):
                continue
            if not stop_recorded_pid(entry.get("pid"), entry.get("processStartTime")):
                unverified.append(entry.get("pid"))
        if effective_run_state(state)["status"] == "interrupted":
            atomic_write_json(run_dir / "state.json", effective_run_state(state))
        running.append(str(run_dir))
    return {
        "folder": str(folder),
        "stopping": running,
        "unverifiedPids": unverified,
        "note": ("stop requested; unverified PIDs were not signalled" if unverified else
                 "running workers stop within seconds and queued ones are skipped" if running else "nothing is running"),
    }


def cleanup_refusal(folder: Path, cutoff: float, protected: Sequence[Path]) -> Optional[str]:
    if linked_path(folder):
        return "linked directory"
    if any(is_inside(folder, current) or is_inside(current, folder) for current in protected):
        return "current orchestration"
    if any(child.is_dir() and re.match(r"^\d{2,}-", child.name) and not (child / "state.json").is_file()
           for child in folder.iterdir()):
        return "unverified wave"
    final = (*RAN_STATUSES, "skipped", "done")
    for run in wave_dirs(folder):
        if linked_path(run):
            return "linked wave"
        state = read_optional_json(run / "state.json")
        if not isinstance(state, dict) or state.get("status") not in final:
            return "unfinished wave"
        workers = state.get("workers")
        if not isinstance(workers, dict):
            return "unverified workers"
        for worker_id, worker in workers.items():
            if not isinstance(worker, dict) or worker.get("status") not in final:
                return "unfinished worker"
            outcome_path = run / "workers" / worker_id / "outcome.json"
            outcome = read_optional_json(outcome_path)
            if outcome_path.exists() and not isinstance(outcome, dict):
                return "unverified worker outcome"
            outcome = outcome or {}
            worktree = outcome.get("worktree") or worker.get("worktree")
            if worktree:
                if not isinstance(worktree, str) or Path(worktree).exists():
                    return "open worktree"
                # A missing directory may still be registered in git. Legacy records
                # without the origin cannot prove that it has been removed.
                origin = outcome.get("originCwd") or worker.get("originCwd")
                if not isinstance(origin, str) or not Path(origin).is_dir():
                    return "unverified worktree"
                try:
                    registered = run_git(Path(origin), ["worktree", "list", "--porcelain"]).decode("utf-8", errors="replace")
                except PlanError:
                    return "unverified worktree"
                if any(line.startswith("worktree ") and Path(line[9:]).resolve() == Path(worktree).resolve()
                       for line in registered.splitlines()):
                    return "open worktree"
    latest = folder.stat().st_mtime
    def unreadable(error: OSError) -> None:
        raise error

    for directory, directories, files in os.walk(folder, followlinks=False, onerror=unreadable):
        for name in [*directories, *files]:
            path = Path(directory) / name
            latest = max(latest, path.lstat().st_mtime)
            if linked_path(path) and path.is_dir():
                return "linked directory"
    return "newer than cutoff" if latest >= cutoff else None


def cleanup_current_folders(home: Path) -> List[Path]:
    protected = []
    for pointer in [home / CURRENT_FILE, *(home / "current").glob("*.json")]:
        if not pointer.exists():
            continue
        value = read_optional_json(pointer)
        if not isinstance(value, dict) or not isinstance(value.get("folder"), str) or not value["folder"]:
            raise PlanError(f"cannot verify current orchestration pointer {pointer}; repair or remove it before clean")
        protected.append(Path(value["folder"]).resolve())
    return protected


def clean_payload(older_than: float, yes: bool) -> Dict[str, Any]:
    if not math.isfinite(older_than) or older_than < 0:
        raise PlanError("--older-than must be a nonnegative number of days")
    home = orchestrations_home().resolve()
    protected = cleanup_current_folders(home)
    candidates = list(home.iterdir()) if home.is_dir() else []
    candidates += list(Path(tempfile.gettempdir()).glob("alethe-orchestrate-*"))
    cutoff = time.time() - older_than * 86400
    eligible, deleted, skipped = [], [], []
    for folder in sorted(set(candidates)):
        if not folder.is_dir() or not ((folder / ORCHESTRATION_FILE).is_file() or (folder / "state.json").is_file()):
            continue
        try:
            refusal = cleanup_refusal(folder, cutoff, protected)
            if refusal:
                skipped.append({"folder": str(folder), "reason": refusal})
                continue
            eligible.append(str(folder))
            if yes:
                # Check again immediately before deletion; active/current folders
                # remain protected even when their state changed during the scan.
                protected.extend(cleanup_current_folders(home))
                refusal = cleanup_refusal(folder, cutoff, protected)
                if refusal:
                    skipped.append({"folder": str(folder), "reason": refusal})
                    continue
                shutil.rmtree(folder)
                deleted.append(str(folder))
        except OSError as error:
            skipped.append({"folder": str(folder), "reason": str(error)})
    return {"olderThanDays": older_than, "candidates": eligible, "deleted": deleted, "skipped": skipped,
            "note": "deleted eligible folders" if yes else "preview only; pass --yes to delete"}


def report_target(paths: Sequence[Path]) -> Tuple[List[Path], Optional[Path]]:
    if paths:
        folder = paths[0].expanduser().resolve() if len(paths) == 1 else None
        return find_run_dirs(paths), folder
    current = current_folder()
    if current is None:
        return find_run_dirs([]), None
    runs = wave_dirs(current)
    if not runs:
        raise PlanError(f"{current} has no waves yet; run one with run --in current")
    return runs, current


def list_payload(limit: int) -> List[Dict[str, Any]]:
    home = orchestrations_home()
    folders = [child for child in home.iterdir() if child.is_dir()] if home.is_dir() else []
    current = current_folder()
    if current is not None and current.resolve() not in {folder.resolve() for folder in folders}:
        folders.append(current)
    entries = []
    for folder in folders:
        meta = orchestration_meta(folder)
        runs = wave_dirs(folder)
        entry = {
            "folder": str(folder),
            "current": current is not None and folder.resolve() == current.resolve(),
            "title": meta.get("title"),
            "playbooks": [meta["playbook"]] if meta.get("playbook") else [],
            "startedAt": meta.get("createdAt"),
            "waves": len(runs),
            "status": None,
            "calls": 0,
            "tokens": None,
            "costUsd": None,
            "planChanges": len(read_journal(folder)),
        }
        if runs:
            try:
                report = build_report(runs, folder)
            except (PlanError, OSError):
                report = None
            if report is not None:
                totals = report["totals"]
                entry.update(
                    title=report["title"],
                    playbooks=report["playbooks"],
                    startedAt=entry["startedAt"] or report["startedAt"],
                    status=report["runs"][-1]["status"],
                    calls=totals["calls"],
                    tokens=totals["tokens"],
                    costUsd=totals["costUsd"],
                )
        if runs or meta:
            entries.append(entry)
    entries.sort(key=lambda entry: entry["startedAt"] or "", reverse=True)
    return entries[:limit]


def render_list(entries: Sequence[Dict[str, Any]]) -> str:
    if not entries:
        return "No orchestrations yet.\n"
    lines = []
    for entry in entries:
        started = local_time(entry["startedAt"])
        parts = [entry["title"] or Path(entry["folder"]).name]
        if entry["playbooks"]:
            parts.append("playbook " + ", ".join(entry["playbooks"]))
        parts.append(counted(entry["waves"], "wave") + (f", {entry['status']}" if entry["status"] else ""))
        parts.append(f"{counted(entry['calls'], 'call')}, {spend_text(entry['tokens'], entry['costUsd'])}")
        if entry["planChanges"]:
            parts.append(counted(entry["planChanges"], "plan change"))
        when = started.strftime("%Y-%m-%d %H:%M") if started else "----------------"
        lines.append(f"{'*' if entry['current'] else ' '} {when}  " + " | ".join(parts))
        lines.append(f"    {entry['folder']}")
    return "\n".join(lines) + "\n"


def claude_project_folder(cwd: Path) -> Path:
    config = Path(os.environ.get("CLAUDE_CONFIG_DIR", str(Path.home() / ".claude"))).expanduser()
    slug = "".join(char if char.isalnum() else "-" for char in str(cwd.expanduser().resolve()))
    return config / "projects" / slug


def session_transcript(cwd: Path, session: Optional[str] = None) -> Optional[Path]:
    folder = claude_project_folder(cwd)
    if session:
        if Path(session).name != session or "/" in session or "\\" in session:
            raise PlanError("session must be a session id, not a path")
        path = folder / (session + ".jsonl")
        return path if path.is_file() else None
    return max(folder.glob("*.jsonl"), key=lambda path: path.stat().st_mtime, default=None)


def session_state_filename(session: str) -> str:
    safe = re.sub(r"[^a-zA-Z0-9_-]", "-", session)[:80] or "session"
    digest = hashlib.sha256(session.encode("utf-8")).hexdigest()[:12]
    return f"{safe}-{digest}.json"


def passive_state_path(session: str) -> Path:
    return orchestrations_home() / "passive" / session_state_filename(session)


def token_totals() -> Dict[str, Any]:
    return {**dict.fromkeys(TOKEN_PARTS, 0), "responses": 0, "firstTimestamp": None, "lastTimestamp": None}


def add_token_totals(total: Dict[str, Any], entry: Dict[str, Any]) -> None:
    for field in (*TOKEN_PARTS, "responses"):
        total[field] += entry[field]
    for field, choose in (("firstTimestamp", min), ("lastTimestamp", max)):
        stamps = [value for value in (total[field], entry[field]) if value is not None]
        total[field] = choose(stamps) if stamps else None


def transcript_anchor(handle: Any, offset: int) -> str:
    handle.seek(max(0, offset - 256))
    return hashlib.sha256(handle.read(min(offset, 256))).hexdigest()


def update_session_spend(path: Path, state: Dict[str, Any]) -> bool:
    """Read only appended complete lines. Rebuild all totals if any member was replaced."""
    path = path.expanduser().resolve()
    paths = [path, *sorted((path.parent / path.stem / "subagents").glob("*.jsonl"))]
    statuses = {str(item): item.stat() for item in paths}
    cache = state.get("spend", {})
    reset = cache.get("transcript") != str(path) or cache.get("version") != 1
    files = cache.get("files", {})
    if set(files) - set(statuses):
        reset = True
    for name, status in statuses.items():
        previous = files.get(name)
        if not previous:
            continue
        identity = [status.st_dev, status.st_ino]
        if (previous["identity"] != identity or status.st_size < previous["size"] or
                (status.st_size == previous["size"] and status.st_mtime_ns != previous["mtime"])):
            reset = True
        elif status.st_size != previous["size"] or status.st_mtime_ns != previous["mtime"]:
            with Path(name).open("rb") as handle:
                if transcript_anchor(handle, previous["offset"]) != previous["anchor"]:
                    reset = True
    if reset:
        cache = {"version": 1, "transcript": str(path), "files": {}, "seen": [],
                 "lead": {}, "delegated": {}, "delegatedRuns": []}
    changed = reset
    seen = set(cache["seen"])
    runs = set(cache["delegatedRuns"])
    usage_fields = ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens")
    for name, status in statuses.items():
        previous = cache["files"].get(name, {})
        if previous.get("size") == status.st_size and previous.get("mtime") == status.st_mtime_ns:
            continue
        changed = True
        offset = previous.get("offset", 0)
        subagent = name != str(path)
        with Path(name).open("rb") as handle:
            handle.seek(offset)
            while handle.tell() < status.st_size:
                start = handle.tell()
                line = handle.readline(status.st_size - start)
                if not line.endswith(b"\n"):
                    break  # Retry an unfinished line on the next invocation.
                offset = handle.tell()
                try:
                    event = json.loads(line)
                except (ValueError, UnicodeError):
                    continue
                if not isinstance(event, dict) or event.get("type") != "assistant":
                    continue
                message = event.get("message")
                if not isinstance(message, dict) or not isinstance(message.get("usage"), dict):
                    continue
                identity = message.get("id") or event.get("requestId") or f"{name}:{start}"
                if not isinstance(identity, str) or identity in seen:
                    continue
                seen.add(identity)
                delegated = subagent or event.get("isSidechain") is True
                if delegated:
                    run_id = Path(name).stem if subagent else str(event.get("agentId") or event.get("sessionId") or "sidechain")
                    runs.add(run_id.removeprefix("agent-"))
                model = message.get("model")
                model = model if isinstance(model, str) and model else "unknown"
                models = cache["delegated" if delegated else "lead"]
                total = models.setdefault(model, token_totals())
                entry = token_totals()
                for field, raw_field in zip(TOKEN_PARTS, usage_fields):
                    value = number(message["usage"].get(raw_field))
                    entry[field] = int(value) if value is not None and math.isfinite(value) and value > 0 else 0
                entry["responses"] = 1
                stamp = timestamp(event.get("timestamp"))
                entry["firstTimestamp"] = entry["lastTimestamp"] = stamp.astimezone(dt.timezone.utc).isoformat() if stamp else None
                add_token_totals(total, entry)
            cache["files"][name] = {"offset": offset, "size": status.st_size, "mtime": status.st_mtime_ns,
                                    "identity": [status.st_dev, status.st_ino], "anchor": transcript_anchor(handle, offset)}
    cache["seen"] = sorted(seen)
    cache["delegatedRuns"] = sorted(runs)
    state["spend"] = cache
    return changed


def transcript_price(model: str, prices: Dict[str, Any]) -> Tuple[Optional[str], Optional[Dict[str, Any]]]:
    models = prices["models"]
    exact = "claude/" + model.removeprefix("claude/")
    if exact in models:
        return exact, models[exact]
    family = re.fullmatch(r"(?:claude-)?(opus|sonnet|haiku)(?:-\d[\d-]*)?", model)
    alias = "claude/" + family[1] if family else None
    return (alias, models[alias]) if alias in models else (None, None)


def priced_token_totals(total: Dict[str, Any], price: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    input_total = sum(total[field] for field in TOKEN_PARTS if field != "outputTokens")
    cost = 0.0 if price is not None else None
    for field, rate in zip(TOKEN_PARTS, ("input", "cacheRead", "cacheWrite", "output")):
        if cost is None:
            break
        if total[field] and (price is None or rate not in price):
            cost = None
            break
        cost += total[field] * (price or {}).get(rate, 0) / TOKENS_PER_MILLION
    return {**total, "cacheReadShare": total["cacheReadTokens"] / input_total if input_total else 0,
            "listPriceEstimateUsd": round(cost, 8) if cost is not None else None}


def session_spend_payload(state: Dict[str, Any], policy_path: Path) -> Dict[str, Any]:
    prices = load_prices(policy_path)
    cache = state.get("spend", {})
    result: Dict[str, Any] = {"transcript": cache.get("transcript"), "currency": "USD",
        "costLabel": "List-price estimate; a subscription yardstick, not a per-token bill",
        "delegatedRuns": len(cache.get("delegatedRuns", []))}
    combined: Dict[str, Any] = {}
    for category in ("lead", "delegated", "total"):
        raw = cache.get(category, {}) if category != "total" else combined
        models = {}
        total = token_totals()
        costs = []
        for model, tokens in raw.items():
            price_key, price = transcript_price(model, prices)
            entry = {**priced_token_totals(tokens, price), "priceKey": price_key}
            models[model] = entry
            add_token_totals(total, tokens)
            costs.append(entry["listPriceEstimateUsd"])
            if category != "total":
                add_token_totals(combined.setdefault(model, token_totals()), tokens)
        summary = priced_token_totals(total, None)
        summary["listPriceEstimateUsd"] = round(sum(costs), 8) if all(cost is not None for cost in costs) else None
        result[category] = {"models": models, "total": summary}
        if not cache:
            summary["listPriceEstimateUsd"] = None
    return result


def spend_payload(
    transcript: Optional[Path] = None, session: Optional[str] = None, cwd: Optional[Path] = None,
) -> Dict[str, Any]:
    here = cwd or Path.cwd()
    path = transcript
    if path is None and session is None and os.environ.get("CLAUDE_CODE_SESSION_ID"):
        path = session_transcript(here, os.environ["CLAUDE_CODE_SESSION_ID"])
    path = path or session_transcript(here, session)
    if path is None or not path.expanduser().is_file():
        raise PlanError("no Claude transcript found; pass --transcript PATH or --session ID")
    cache_path = passive_state_path(session or path.stem)
    state = read_optional_json(cache_path) or {}
    if update_session_spend(path, state):
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        atomic_write_json(cache_path, state)
    return session_spend_payload(state, default_policy_path())


def session_spend_text(payload: Dict[str, Any]) -> str:
    lines = ["Claude session spend — list-price estimate (subscription yardstick, not a per-token bill)"]
    for category in ("lead", "delegated"):
        total = payload[category]["total"]
        cost = total["listPriceEstimateUsd"]
        amount = f"~${cost:.2f}" if cost is not None else "cost unknown"
        lines.append(f"{category.capitalize()}: {amount}, {total['responses']} responses, "
                     f"{total['cacheReadShare']:.0%} cache reads; " + ", ".join(f"{field}={total[field]:,}" for field in TOKEN_PARTS))
        for model, entry in payload[category]["models"].items():
            cost = entry["listPriceEstimateUsd"]
            lines.append(f"  {model}: " + (f"~${cost:.2f}" if cost is not None else "cost unknown") +
                         f", {entry['responses']} responses")
    total = payload["total"]["total"]
    cost = total["listPriceEstimateUsd"]
    lines.append("Total: " + (f"~${cost:.2f}" if cost is not None else "cost unknown") +
                 f"; {payload['delegatedRuns']} delegated runs; {total['firstTimestamp'] or 'unknown'} to {total['lastTimestamp'] or 'unknown'}")
    return "\n".join(lines) + "\n"


def mode_scope(cwd: Path) -> Path:
    cwd = cwd.expanduser().resolve()
    return checkout_root(cwd) or cwd


def mode_rule(value: Any) -> Optional[str]:
    if not isinstance(value, str) or len(value) > NOTE_LIMITS["note"]:
        return None
    text = "".join(char for char in value if ord(char) >= 32 and not 127 <= ord(char) <= 159).strip()
    return text if text and len(text) <= NOTE_LIMITS["note"] else None


def mode_date(value: Any) -> Optional[dt.datetime]:
    if isinstance(value, str):
        try:
            stamp = timestamp(value)
            return stamp.astimezone(dt.timezone.utc) if stamp is not None else None
        except (ValueError, OverflowError, OSError):
            pass
    return None


def sanitized_mode(raw: Dict[str, Any], now: float) -> Dict[str, Any]:
    goal, care = raw.get("goal"), raw.get("care")
    since = mode_date(raw.get("since"))
    mode = {
        "goal": goal if isinstance(goal, str) and goal in MODE_GOALS else "balanced",
        "care": care if isinstance(care, str) and care in ("normal", "careful") else "normal",
        "since": (since or timestamp(now)).astimezone(dt.timezone.utc).isoformat(),
        "rules": [],
    }
    rules = raw.get("rules")
    for value in rules if isinstance(rules, list) else []:
        rule = mode_rule(value)
        if rule and rule not in mode["rules"]:
            mode["rules"].append(rule)
            if len(mode["rules"]) == MAX_MODE_RULES:
                break
    seen = number(raw.get("seenAt"))
    if seen is not None and seen >= 0 and timestamp(seen) is not None:
        mode["seenAt"] = seen
    return mode


def read_mode_state(now: float) -> Dict[str, Any]:
    raw = read_optional_json(orchestrations_home() / MODES_FILE)
    raw = raw if isinstance(raw, dict) else {}
    modes = raw.get("modes") if isinstance(raw.get("modes"), dict) else {}
    everywhere = raw.get("everywhere")
    clean = {scope: sanitized_mode(mode, now) for scope, mode in modes.items() if isinstance(mode, dict)}
    off_in = raw.get("offIn")
    state = {
        "modes": {
            scope: mode
            for scope, mode in clean.items()
            if "seenAt" in mode and now - mode["seenAt"] < MODE_IDLE_SECONDS
        },
        "everywhere": sanitized_mode(everywhere, now) if isinstance(everywhere, dict) else None,
        "offIn": [scope for scope in off_in if isinstance(scope, str)] if isinstance(off_in, list) else [],
        "passive": raw.get("passive") is not False,
    }
    if state["everywhere"] is not None:
        expires = mode_date(everywhere.get("expiresAt"))
        migrate = expires is None
        if migrate:
            since = timestamp(state["everywhere"]["since"])
            expires = timestamp(since.timestamp() + MODE_EVERYWHERE_DAYS * 86400) or timestamp(now + MODE_EVERYWHERE_DAYS * 86400)
        state["everywhere"]["expiresAt"] = expires.astimezone(dt.timezone.utc).isoformat()
        if migrate:
            # Anchor legacy modes once; a missing date must not renew on every read.
            save_mode_state(state)
        if expires <= timestamp(now):
            state["everywhere"] = None
    return state


def save_mode_state(state: Dict[str, Any]) -> None:
    home = orchestrations_home()
    home.mkdir(parents=True, exist_ok=True)
    atomic_write_json(home / MODES_FILE, {"version": 1, **state})


def covers(scope: str, here: Path) -> bool:
    return here == Path(scope) or is_inside(here, Path(scope))


def effective_mode(state: Dict[str, Any], here: Path) -> Tuple[Optional[str], Optional[Dict[str, Any]]]:
    matches = [scope for scope in state["modes"] if covers(scope, here)]
    if matches:
        scope = max(matches, key=len)
        return scope, state["modes"][scope]
    if any(covers(scope, here) for scope in state["offIn"]):
        return None, None
    if state["everywhere"]:
        return None, state["everywhere"]
    if state.get("passive", True) and os.environ.get("ALETHE_PASSIVE") != "0":
        return "default", {"goal": "passive", "care": "normal", "rules": []}
    return None, None


def with_everywhere_rules(
    state: Dict[str, Any], scope: Optional[str], mode: Optional[Dict[str, Any]]
) -> Optional[Dict[str, Any]]:
    if mode is None or scope in (None, "default") or not state.get("everywhere"):
        return mode
    global_rules = state["everywhere"].get("rules") or []
    if not global_rules:
        return mode
    merged = list(mode.get("rules") or [])
    for rule in global_rules:
        if rule not in merged and len(merged) < MAX_MODE_RULES:
            merged.append(rule)
    return {**mode, "rules": merged}


def updated_mode(
    mode: Optional[Dict[str, Any]], goal: Optional[str], care: Optional[str], rules: Sequence[str], clear_rules: bool
) -> Dict[str, Any]:
    mode = dict(mode or {"goal": "balanced", "care": "normal", "rules": [], "since": now_iso()})
    if goal:
        mode["goal"] = goal
    if care:
        mode["care"] = care
    kept = [] if clear_rules else list(mode.get("rules") or [])
    for rule in rules:
        text = mode_rule(optional_note(rule, "rule", NOTE_LIMITS["note"]))
        if text and text not in kept:
            kept.append(text)
    if len(kept) > MAX_MODE_RULES:
        raise PlanError(f"keep at most {MAX_MODE_RULES} rules; pass --clear-rules to start over")
    mode["rules"] = kept
    return mode


def mode_payload(
    action: str,
    cwd: Path,
    goal: Optional[str],
    care: Optional[str],
    rules: Sequence[str],
    clear_rules: bool,
    everywhere: bool = False,
) -> Dict[str, Any]:
    now = time.time()
    state = read_mode_state(now)
    if everywhere:
        if action == "off":
            state.update(everywhere=None, offIn=[], passive=False)
            save_mode_state(state)
        elif action == "on":
            state["passive"] = True
            state["everywhere"] = updated_mode(state["everywhere"], goal, care, rules, clear_rules)
            state["everywhere"]["since"] = timestamp(now).isoformat()
            state["everywhere"]["expiresAt"] = timestamp(now + MODE_EVERYWHERE_DAYS * 86400).isoformat()
            save_mode_state(state)
        return {"everywhere": state["everywhere"], "passive": state["passive"],
                "expiresAt": state["everywhere"].get("expiresAt") if state["everywhere"] is not None else None}
    scope = str(mode_scope(cwd))
    if action == "show":
        found, mode = effective_mode(state, Path(scope))
        mode = with_everywhere_rules(state, found, mode)
        source = "off" if mode is None else "default" if found == "default" else "project" if found else "everywhere"
        reason = source
        if mode is None:
            reason = ("project off" if any(covers(entry, Path(scope)) for entry in state["offIn"]) else
                      "ALETHE_PASSIVE=0" if os.environ.get("ALETHE_PASSIVE") == "0" else "everywhere off")
        return {"scope": scope, "on": mode is not None, "source": source, "reason": reason,
                "passive": mode is not None and mode.get("goal") == "passive", **(mode or {})}
    if action == "off":
        state["modes"].pop(scope, None)
        if scope not in state["offIn"]:
            state["offIn"].append(scope)
        save_mode_state(state)
        return {"scope": scope, "on": False}
    state["offIn"] = [entry for entry in state["offIn"] if entry != scope]
    mode = updated_mode(state["modes"].get(scope), goal, care, rules, clear_rules)
    mode["seenAt"] = now
    state["modes"][scope] = mode
    save_mode_state(state)
    return {"scope": scope, "on": True, "source": "project", **mode}


def mode_reminder(mode: Dict[str, Any], everywhere: bool) -> str:
    goal = mode.get("goal") if mode.get("goal") in MODE_GOALS else "balanced"
    where = "in every project" if everywhere else "for this project"
    parts = [
        f"Alethe orchestration is on {where}, so the user does not need to call it.",
        f"Goal: {goal}, {MODE_GOALS[goal]}.",
    ]
    if mode.get("care") == "careful":
        parts.append(f"Careful: {MODE_CAREFUL}.")
    rules = [rule for rule in mode.get("rules") or [] if isinstance(rule, str)]
    if rules:
        parts.append("User rules: " + "; ".join(rules) + ".")
    if goal == "max":
        parts.append(
            f"Commands: {runner_command()} <command>. "
            "Under max, delegation is the default. Before your first tool call on each request, write one line: "
            "'Alethe: N units -> who does each'. Stay direct only for one file, one obvious edit or about 5 tool calls. "
            "For anything larger, delegate every bounded unit (reading, research, batch edits with a check, tests, audits) "
            "through new, run --detach and wait, and keep only decisions, design and integration. "
            "Another skill or spec keeps its steps and gates, but those steps are still units, as in the skill's Join mid-task section. "
            "The Agent tool's limit on spawning covers that tool only; these are CLI workers. "
            "A user rule that says to go ahead is the approval the skill asks for. "
            "'/alethe off' turns this off here."
        )
        return " ".join(parts)
    if goal == "freestyle":
        parts.append(MODE_FREESTYLE + " '/alethe off' turns this off here.")
        return " ".join(parts)
    parts.append(
        "Follow the alethe skill for each request: do it yourself when that is cheaper, "
        "delegate bounded units when it pays, and leave any other skill or spec workflow in charge of "
        "its own steps. '/alethe off' turns this off here."
    )
    return " ".join(parts)


def runner_command() -> str:
    """How the lead should call this runner: the interpreter running the hook, isolated (-I).

    A bare python3 is missing on many Windows installs (or is the Store stub); sys.executable is the
    interpreter that already works here, and -I keeps the current folder and PYTHON* variables out.
    """
    interpreter = sys.executable or "python3"
    quoted = f'"{interpreter}"' if " " in interpreter or os.name == "nt" else interpreter
    return f'{quoted} -I "{Path(__file__).resolve()}"'


def hook_stdin() -> str:
    stream = getattr(sys.stdin, "buffer", None)
    if stream is None:
        return sys.stdin.read().lstrip("\ufeff")
    # Windows shells may prefix stdin with a UTF-8 BOM, which json.loads rejects.
    return stream.read().decode("utf-8-sig", errors="replace")


def hook_output(stdin_text: str) -> str:
    if os.environ.get(WORKER_ENV_FLAG) == "1":
        return ""
    try:
        event = json.loads(stdin_text) if stdin_text.strip() else {}
        cwd = Path(event.get("cwd") or os.getcwd()) if isinstance(event, dict) else Path(os.getcwd())
        event_name = event.get("hook_event_name", "UserPromptSubmit")
        if event_name not in ("UserPromptSubmit", "PostToolUse"):
            return ""
        now = time.time()
        state = read_mode_state(now)
        scope, mode = effective_mode(state, cwd.expanduser().resolve())
        if mode is None:
            return ""
        if scope not in (None, "default") and now - float(number(mode.get("seenAt")) or 0) > MODE_REFRESH_SECONDS:
            mode["seenAt"] = now
            save_mode_state(state)
        if mode.get("goal") == "passive":
            return passive_hook(event, cwd, mode, now)
        mode = with_everywhere_rules(state, scope, mode)
        return mode_reminder(mode, scope is None) + "\n" if event_name == "UserPromptSubmit" else ""
    except Exception:  # A hook must never block the user's prompt.
        return ""


def file_signature(path: Path) -> Optional[List[int]]:
    try:
        status = path.stat()
        return [status.st_mtime_ns, status.st_size, status.st_dev, status.st_ino]
    except OSError:
        return None


def passive_usage(
    state: Dict[str, Any], policy_path: Path, now: float, scan: bool,
) -> Tuple[Dict[str, Any], bool]:
    """Scan Codex sessions only for a due check; otherwise inspect its last known file."""
    check = state.setdefault("check", {})
    reading = check.get("codexReading")
    source = Path(reading["source"]) if reading and reading.get("source") else None
    signature = file_signature(source) if source else None
    usage_signature = file_signature(policy_path.with_name(USAGE_FILE))
    changed = scan or signature != check.get("codexSignature") or usage_signature != check.get("usageSignature")
    if scan or (source and signature != check.get("codexSignature")):
        reading = codex_quota(path=None if scan else source)
        check["codexReading"] = reading
        source = Path(reading["source"]) if reading and reading.get("source") else None
        check["codexSignature"] = file_signature(source) if source else None
    if changed or "readings" not in check:
        readings = saved_usage(policy_path)
        if reading:
            readings["codex"] = reading
        check["readings"] = readings
        check["usageSignature"] = usage_signature
    usage = usage_payload(policy_path, refresh=False, now=dt.datetime.fromtimestamp(now, dt.timezone.utc),
                          readings=check["readings"])
    previous = check.get("quotaState", {})
    current = {}
    transition = False
    for provider in passive_quota_providers(usage):
        for name, window in usage["providers"][provider]["windows"].items():
            key = provider + "/" + name
            flags = {"low": window["low"] and not window["stale"],
                     "blocked": window["blocked"] and not window["stale"], "reset": window["reset"],
                     "resetsAt": window["resetsAt"], "usedPercent": window["usedPercent"]}
            old = previous.get(key, {})
            if old:
                transition |= any(flags[field] and not old.get(field) for field in ("low", "blocked", "reset"))
                transition |= (flags["resetsAt"] != old.get("resetsAt") and
                               flags["usedPercent"] < old.get("usedPercent", 0))
            elif "quotaState" in check:
                transition |= flags["low"] or flags["blocked"]
            current[key] = flags
    check["quotaState"] = current
    return usage, bool(transition)


PASSIVE_PROVIDER_LABELS = {"codex": "Codex", "claude": "Claude", "agy": "Antigravity"}


def passive_quota_providers(usage: Dict[str, Any]) -> List[str]:
    """Codex and Claude always; Antigravity only once it has a reading, so it adds no noise without it."""
    providers = ["codex", "claude"]
    agy = usage["providers"].get("agy")
    if agy and not agy["missing"]:
        providers.append("agy")
    return providers


def passive_quota_text(usage: Dict[str, Any], prices: Dict[str, Any], settings: Dict[str, Any]) -> str:
    parts = []
    for provider in passive_quota_providers(usage):
        windows = usage["providers"][provider]["windows"]
        labels = []
        available = []
        # Without a reading, name the usual 5h and week windows as unknown.
        for name in [name for name in MAIN_QUOTA_WINDOWS if name in windows] or MAIN_QUOTA_WINDOWS[:2]:
            window = windows.get(name)
            known = window is not None and not window["stale"] and not window["reset"]
            label = f"{name} {window['usedPercent']:g}%" if known else f"{name} unknown"
            stamp = timestamp(window["resetsAt"]) if known else None
            if stamp:
                # A short window resets within hours; a longer one needs the date, not only the weekday.
                label += stamp.astimezone().strftime(" (resets %H:%M)" if name == "5h" else " (resets %a %b %d %H:%M)")
            labels.append(label)
            available.append(known and not window["low"] and not window["blocked"])
        text = PASSIVE_PROVIDER_LABELS.get(provider, provider) + " " + ", ".join(labels)
        # Spare room is worth spending only on a subscription worker the user prefers; the lead's own
        # Claude is never "spare", and an API-billed provider costs money per token.
        if (provider != "claude" and provider in settings["prefer"] and all(available)
                and prices["billing"].get(provider, "subscription") == "subscription"):
            text += ": room to spare, hand it bounded units"
        if usage["providers"][provider]["blocked"] and not usage["providers"][provider]["stale"]:
            text += ": blocked, ask before using"
        elif usage["providers"][provider]["low"] and not usage["providers"][provider]["stale"]:
            text += ": low, ask before using"
        parts.append(text + ".")
    return " ".join(parts)


def passive_spend_line(payload: Dict[str, Any], quota_text: str) -> str:
    lead = payload["lead"]["total"]
    if not lead["responses"]:
        # A new session's transcript has no responses yet: nothing to estimate, so say so plainly.
        return f"Alethe passive: this session has no lead responses yet, {payload['delegatedRuns']} delegated runs. {quota_text}"
    cost = lead["listPriceEstimateUsd"]
    amount = f"~${cost:.2f} list" if cost is not None else "list-price estimate unknown"
    models = ", ".join(model.removeprefix("claude-") for model in payload["lead"]["models"]) or "model unknown"
    return (f"Alethe passive: this session {amount} on {models} ({lead['cacheReadShare']:.0%} cache reads), "
            f"{payload['delegatedRuns']} delegated runs. {quota_text}")


def passive_brief(settings: Dict[str, Any]) -> str:
    return (
        f"Use the alethe skill; commands: {runner_command()} <command>. "
        "Alethe passive: work normally, without a playbook/plan/waves unless asked. Autonomously delegate cheaper "
        "bounded scouting, checked edits, tests or finished-diff reviews; keep small/ambiguous/design/coupled "
        "work and integration. Honor billing/passive.prefer: Codex first with fresh 5h/week (or month) below "
        "quota.criticalThreshold; unused subscription quota expires. Use one-worker economy via "
        "new/run --detach/wait; pin model/effort. If low/context-bound, use cheaper Agent haiku/sonnet. "
        "Announce delegation in one line. Auto-delegate only to fresh-room subscription workers (default billing); "
        "API/unknown/stale needs approval. "
        f"Ask above {settings['askAboveWorkers']} parallel workers, on low providers, higher cost or past quota.stopAt. "
        "Suggest /model sonnet once as routine spend climbs; user chooses. "
        "/alethe off: project; /alethe off everywhere: all."
    )


def passive_hook(event: Dict[str, Any], cwd: Path, mode: Dict[str, Any], now: float) -> str:
    session = event.get("session_id")
    transcript = Path(event["transcript_path"]).expanduser() if event.get("transcript_path") else None
    session = str(session or (transcript.stem if transcript else "cwd:" + str(cwd.resolve())))
    cache_path = passive_state_path(session)
    state = read_optional_json(cache_path) or {}
    before = copy.deepcopy(state)
    settings = playbook_settings()["passive"]
    check = state.setdefault("check", {})
    check["checkEveryMinutes"] = settings["checkEveryMinutes"]
    prompt = event.get("hook_event_name", "UserPromptSubmit") == "UserPromptSubmit"
    first = prompt and not check.get("briefPrinted")
    check.setdefault("lastPrinted", now)
    timed = now - check["lastPrinted"] >= settings["checkEveryMinutes"] * 60
    if transcript is None:
        transcript = session_transcript(cwd, event.get("session_id"))
    if transcript is not None and transcript.is_file():
        update_session_spend(transcript, state)
    payload = session_spend_payload(state, default_policy_path())
    cost = payload["lead"]["total"]["listPriceEstimateUsd"]
    step = int(cost / settings["spendStepUsd"]) if cost is not None else 0
    spent = step > check.get("spendStep", step)
    usage, transition = passive_usage(state, default_policy_path(), now, scan=first or timed or spent)
    due = first or timed or spent or transition
    output = ""
    if due:
        quota_text = passive_quota_text(usage, load_prices(default_policy_path()), settings)
        output = passive_spend_line(payload, quota_text)
        if first:
            output = passive_brief(settings) + "\n" + output
            check["briefPrinted"] = True
        if mode.get("care") == "careful":
            output += " Careful: " + MODE_CAREFUL + "."
        rules = [rule for rule in mode.get("rules", []) if isinstance(rule, str)]
        if rules:
            output += " User rules: " + "; ".join(rules) + "."
        check.update(lastPrinted=now, spendStep=step)
    else:
        check.setdefault("spendStep", step)
    if state != before:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        atomic_write_json(cache_path, state)
    if not output:
        return ""
    if not prompt:
        return json.dumps({"hookSpecificOutput": {"hookEventName": "PostToolUse", "additionalContext": output}}) + "\n"
    return output + "\n"


def task_text(worker: Dict[str, Any]) -> str:
    return worker["task"].split("\n\nRuntime contract:", 1)[0]


def dirty_checkout(cwd: str) -> bool:
    try:
        return bool(run_git(Path(cwd), ["status", "--porcelain"], timeout=60).strip())
    except PlanError:
        return False


def unseeded_changes(cwd: str, seed_paths: Sequence[str]) -> List[str]:
    root = checkout_root(Path(cwd))
    if root is None:
        return []
    try:
        status = run_git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored=no"], timeout=60)
    except PlanError:
        return []
    seeds = [seed.rstrip("/") for seed in seed_paths]
    return [path for path in porcelain_paths(status)
            if not any(path == seed or path.startswith(seed + "/") for seed in seeds)]


def plan_warnings(plan: Dict[str, Any]) -> List[str]:
    workers = plan["workers"]
    warnings: List[str] = list(plan.get("phaseWarnings", []))
    for item in plan.get("decisions", []):
        warnings.append(
            f"{item['worker']}: effort {item['effort']} is not available ({item['reason']}); run refuses this plan "
            f"until the user picks a provider, effort or model from decisions, or {item['askSeconds']} seconds pass "
            f"and you {item['defaultLabel']}"
        )
    blind = []
    for worker in workers:
        label = Path(worker["command"]).stem if worker["provider"] == "custom" else worker["provider"]
        if worker["provider"] not in COST_REPORTING_PROVIDERS and label not in blind:
            blind.append(label)
    if "maxReportedCostUsd" in plan["budget"] and blind:
        warnings.append(
            f"maxReportedCostUsd only sees cost that Claude reports; {listed(blind)} "
            f"{'report' if len(blind) > 1 else 'reports'} none, so cap {'them' if len(blind) > 1 else 'it'} "
            "with maxReportedTokens or maxCalls"
        )
    writers = [worker for worker in workers if worker["mode"] == "write"]
    small = [worker for worker in writers if len(task_text(worker).split()) <= 50]
    if len(writers) >= 2 and len(small) == len(writers):
        warnings.append(
            f"{len(writers)} writers with short briefs: each worker first loads its own CLI context, "
            "so these may cost less done directly or as one worker"
        )
    for worker in workers:
        name = worker["id"]
        if worker.get("verifyReadOnly"):
            warnings.append(
                f"{name}: {worker.get('adapter') or worker['provider']} cannot enforce read-only, so it runs in a disposable "
                "worktree and the runner checks with git status that it wrote nothing; check its worktree and "
                "checkoutGuard with git status and git diff yourself before using its answer"
            )
        if worker["provider"] == "agy" and worker["idleTimeoutSeconds"] is not None:
            warnings.append(f"{name}: agy only emits JSON at completion; idleTimeoutSeconds is ignored")
        custom_args = worker.get("args", []) if worker["provider"] == "custom" else []
        if not (worker["model"] or flag_value(custom_args, "--model")):
            warnings.append(
                f"{name} runs on {worker['provider']}'s default model, which may be its most expensive; set a tier or a model"
            )
        if worker["provider"] == "claude" and worker["mode"] == "read-only" and worker["mcp"] and str(worker["model"] or "").lower() == "haiku":
            warnings.append(
                f"{name}: Claude Code bills the haiku alias as Sonnet in plan mode, which read-only workers with mcp: true use; "
                "set the full model id, such as claude-haiku-5-5, to be billed as Haiku"
            )
        if worker["mode"] == "write" and not worker["isolate"] and worker["provider"] not in CONFINED_PROVIDERS:
            cli = worker.get("adapter") or (Path(worker["command"]).stem if worker["provider"] == "custom" else worker["provider"])
            approves = (", approves every tool, gets the denied commands only in a worktree"
                        if worker["provider"] == "kimi" else "")
            warnings.append(
                f"{name}: {cli} is not confined to its cwd{approves} and writes straight into your checkout; "
                "give it isolate: true so it works in a worktree that checkoutGuard watches"
            )
        if (
            worker["provider"] in ("codex", "claude")
            and not worker["mcp"]
            and re.search(r"\bmcp\b", task_text(worker), re.IGNORECASE)
        ):
            warnings.append(f"{name} mentions MCP, but workers start without MCP servers; set mcp: true if it needs one")
        if worker["mode"] == "write" and not worker["isolate"] and dirty_checkout(worker["cwd"]):
            warnings.append(
                f"{name} writes in a checkout with uncommitted changes, so its diff will include them; "
                "use isolate: true or commit first"
            )
        unseeded = unseeded_changes(worker["cwd"], worker["seedPaths"]) if worker["isolate"] else []
        if unseeded:
            shown = listed(unseeded) if len(unseeded) <= 3 else f"{', '.join(unseeded[:3])} and {len(unseeded) - 3} more"
            warnings.append(
                f"{name} runs in a worktree made from HEAD, so it will not see "
                f"{counted(len(unseeded), 'uncommitted path')} of its checkout ({shown}); "
                "commit them or list the ones it needs in seedPaths"
            )
    return warnings


def default_run_dir() -> Path:
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    suffix = uuid.uuid4().hex[:8]
    return Path(tempfile.gettempdir()) / f"alethe-orchestrate-{stamp}-{suffix}"


def wait_for_workers(futures: Sequence[concurrent.futures.Future]) -> List[Dict[str, Any]]:
    pending = set(futures)
    outcomes = []
    while pending:
        done, pending = concurrent.futures.wait(
            pending, timeout=POLL_SECONDS, return_when=concurrent.futures.FIRST_COMPLETED
        )
        outcomes.extend(future.result() for future in done)
    return outcomes


def install_interruption_handlers() -> Dict[int, Any]:
    if threading.current_thread() is not threading.main_thread():
        return {}
    interrupted = False

    def interrupt(signum: int, frame: Any) -> None:
        nonlocal interrupted
        if interrupted:
            return
        interrupted = True
        raise KeyboardInterrupt

    names = ("SIGINT", "SIGBREAK") if os.name == "nt" else ("SIGINT", "SIGTERM", "SIGHUP")
    previous = {}
    for name in names:
        signum = getattr(signal, name)
        previous[signum] = signal.signal(signum, interrupt)
    return previous


def refuse_low_quota(workers: Sequence[Dict[str, Any]], policy_path: Path) -> None:
    refusal = quota_refusal(workers, policy_path)
    if refusal is not None:
        raise PlanError(refusal)


def detach_run(
    plan_path: Path, run_dir: Optional[Path], policy_path: Path, strategy: Optional[str], allow_low_quota: bool = False
) -> Dict[str, Any]:
    if os.environ.get(WORKER_ENV_FLAG):
        raise PlanError("this process is an orchestration worker, and workers cannot start orchestrations")
    orchestration = run_dir.parent if run_dir and (run_dir.parent / ORCHESTRATION_FILE).is_file() else None
    plan = validate_plan(read_json(plan_path), plan_path.resolve(), load_policy(policy_path), strategy,
                         policy_path, orchestration)
    refusal = decision_refusal(plan)
    if refusal:
        raise PlanError(refusal)
    if not allow_low_quota:
        refuse_low_quota(plan["workers"], policy_path)
    target = (run_dir or default_run_dir()).expanduser().resolve()
    if target.exists() and any(target.iterdir()):
        raise PlanError(f"run directory is not empty: {target}")
    target.mkdir(parents=True, exist_ok=True)
    args = [
        sys.executable, str(Path(__file__).resolve()), "run", str(plan_path.resolve()),
        "--run-dir", str(target), "--policy", str(policy_path), "--_background",
    ]
    if strategy is not None:
        args += ["--strategy", strategy]
    if allow_low_quota:
        args.append("--allow-low-quota")
    options: Dict[str, Any] = {"shell": False}
    if os.name == "nt":
        options["creationflags"] = (
            subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW
        )
    else:
        options["start_new_session"] = True
    with (target / RUNNER_STDOUT_FILE).open("wb") as stdout, (target / RUNNER_STDERR_FILE).open("wb") as stderr:
        process = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=stdout, stderr=stderr, **options)
    try:
        atomic_write_json(target / "plan.json", plan_payload(plan, plan_path.resolve(), policy_path, dry_run=False))
        atomic_write_json(target / "state.json", {
            "version": STATE_VERSION, "status": "running", "runnerPid": process.pid,
            "runDir": str(target), "startedAt": now_iso(),
            "workers": {worker["id"]: {
                "id": worker["id"], "provider": worker["provider"], "status": "queued",
            } for worker in plan["workers"]},
        })
        set_current(target.parent if (target.parent / ORCHESTRATION_FILE).is_file() else target)
        process.stdin.write(b"1")
        process.stdin.close()
    except BaseException:
        process.kill()
        process.wait()
        raise
    return {"status": "started", "runDir": str(target), "pid": process.pid}


def wait_payload(folder: Optional[Path], timeout: int) -> Dict[str, Any]:
    if not 0 <= timeout <= MAX_WAIT_SECONDS:
        raise PlanError(f"--timeout must be between 0 and {MAX_WAIT_SECONDS} seconds")
    paths = [folder] if folder is not None else []
    deadline = time.monotonic() + timeout
    while True:
        report = build_report(*report_target(paths))
        done = all(run["status"] != "running" for run in report["runs"])
        remaining = deadline - time.monotonic()
        if done or remaining <= 0:
            return {**report, "done": done}
        time.sleep(min(POLL_SECONDS, remaining))


def run_batch(
    plan_path: Path,
    requested_run_dir: Optional[Path],
    policy_path: Path,
    strategy_override: Optional[str],
    background: bool = False,
    allow_low_quota: bool = False,
) -> int:
    if os.environ.get(WORKER_ENV_FLAG):
        raise PlanError("this process is an orchestration worker, and workers cannot start orchestrations")
    orchestration = requested_run_dir.parent if requested_run_dir and (requested_run_dir.parent / ORCHESTRATION_FILE).is_file() else None
    plan = validate_plan(read_json(plan_path), plan_path.resolve(), load_policy(policy_path),
                         strategy_override, policy_path, orchestration)
    refusal = decision_refusal(plan)
    if refusal:
        raise PlanError(refusal)
    if not (allow_low_quota or background):
        refuse_low_quota(plan["workers"], policy_path)
    started = dt.datetime.now(dt.timezone.utc)
    try:
        save_usage(policy_path, codex_quota())
        quota_before = saved_usage(policy_path)
    except (OSError, PlanError):
        quota_before = {}
    run_dir = (requested_run_dir or default_run_dir()).expanduser().resolve()
    allowed = {RUNNER_STDOUT_FILE, RUNNER_STDERR_FILE, "state.json", "plan.json"} if background else set()
    if run_dir.exists() and any(path.name not in allowed for path in run_dir.iterdir()):
        raise PlanError(f"run directory is not empty: {run_dir}")
    outer = None
    if requested_run_dir is not None:
        limits = load_orchestration_budget(run_dir.parent)
        if limits:
            used = orchestration_usage(run_dir.parent, exclude=run_dir)
            refusal = orchestration_refusal(limits, used)
            if refusal:
                raise PlanError(f"{refusal}; raise it with budget {run_dir.parent}")
            outer = {
                "path": str(run_dir.parent / ORCHESTRATION_BUDGET_FILE),
                "limits": limits,
                "used": used,
            }
    run_dir.mkdir(parents=True, exist_ok=True)
    atomic_write_json(
        run_dir / "plan.json", plan_payload(plan, plan_path.resolve(), policy_path, dry_run=False)
    )
    try:
        set_current(run_dir.parent if (run_dir.parent / ORCHESTRATION_FILE).is_file() else run_dir)
    except OSError:
        pass
    suffix = run_dir.name[-8:]
    run_id = suffix if re.fullmatch(r"[0-9a-f]{8}", suffix) else uuid.uuid4().hex[:8]
    initial_workers = {
        worker["id"]: {
            "id": worker["id"],
            "provider": worker["provider"],
            "status": "queued",
            "cwd": worker["cwd"],
            "originCwd": worker["cwd"],
            "worktree": None,
        }
        for worker in plan["workers"]
    }
    state = BatchState(
        run_dir / "state.json",
        {
            "version": STATE_VERSION,
            "runId": run_id,
            "runnerPid": os.getpid(),
            "status": "running",
            "strategy": plan["strategy"],
            "requestedStrategy": plan["requestedStrategy"],
            "maxConcurrent": plan["maxConcurrent"],
            "policyPath": str(policy_path),
            "allowLowQuota": allow_low_quota,
            "planPath": str(plan_path.resolve()),
            "runDir": str(run_dir),
            "startedAt": now_iso(),
            "finishedAt": None,
            "budget": plan["budget"],
            "orchestrationBudget": outer,
            "workers": initial_workers,
        },
    )
    guard_roots = guarded_checkouts(plan["workers"])
    guard_before = {root: guard_snapshot(Path(root), [run_dir]) for root in guard_roots}
    help_cache: Dict[str, str] = {}
    help_lock = threading.Lock()
    registry = ProcessRegistry()
    checkouts = CheckoutRegistry(ignore=[run_dir])
    tracker = BudgetTracker(plan["budget"], outer, plan["maxConcurrent"], len(plan["workers"]), state)
    state.update_budget(tracker.usage())
    previous_signals = install_interruption_handlers()
    executor = concurrent.futures.ThreadPoolExecutor(max_workers=plan["maxConcurrent"])
    futures: List[concurrent.futures.Future] = []
    try:
        futures = [
            executor.submit(
                run_worker,
                worker,
                run_id,
                run_dir,
                state,
                help_cache,
                help_lock,
                registry,
                tracker,
                checkouts,
            )
            for worker in plan["workers"]
        ]
        outcomes = wait_for_workers(futures)
    except KeyboardInterrupt:
        try:
            atomic_write_text(run_dir / STOP_FILE, now_iso() + "\n")
        finally:
            registry.stop_all()
        for future in futures:
            future.cancel()
        executor.shutdown(wait=True, cancel_futures=True)
        state.finish("interrupted", {"budgetUsage": tracker.usage()})
        print(json.dumps({"status": "interrupted", "runDir": str(run_dir)}))
        return 130
    finally:
        executor.shutdown(wait=True, cancel_futures=True)
        for signum, previous in previous_signals.items():
            signal.signal(signum, previous)

    succeeded = sum(outcome["status"] == "succeeded" for outcome in outcomes)
    status = "done" if succeeded == len(outcomes) else "partial" if succeeded else "failed"
    if any(outcome["failureKind"] == "stopped" for outcome in outcomes):
        status = "stopped"
    try:
        save_quota_samples(policy_path, quota_samples(plan["workers"], outcomes, quota_before, saved_usage(policy_path), started))
    except (OSError, PlanError):
        pass
    budget_usage = tracker.usage()
    guard = checkout_guard(guard_roots, guard_before, [run_dir], plan["workers"], outcomes)
    state.finish(status, {"budgetUsage": budget_usage, "checkoutGuard": guard})
    print(
        json.dumps(
            {
                "status": status,
                "runDir": str(run_dir),
                "budget": plan["budget"],
                "budgetUsage": budget_usage,
                "checkoutGuard": guard,
                "workers": outcomes,
            },
            ensure_ascii=False,
        )
    )
    return 0 if status == "done" else 1


def flag_value(args: Sequence[str], flag: str) -> Optional[str]:
    for index, arg in enumerate(args):
        if arg == flag and index + 1 < len(args):
            return args[index + 1]
        if arg.startswith(flag + "="):
            return arg[len(flag) + 1 :]
    return None


def plan_payload(
    plan: Dict[str, Any], plan_path: Path, policy_path: Path, dry_run: bool = True
) -> Dict[str, Any]:
    if plan["requestedStrategy"] == "auto":
        strategy_reason = f"auto inferred: {infer_strategy(plan['workers'])[1]}"
    else:
        strategy_reason = "requested explicitly"
    wall_limit = plan["budget"].get("maxWallSeconds")
    workers = []
    for worker in plan["workers"]:
        effective_timeout = worker["timeoutSeconds"]
        if wall_limit is not None:
            effective_timeout = min(effective_timeout, wall_limit)
        custom_args = worker.get("args", []) if worker["provider"] == "custom" else []
        workers.append(
            {
                "id": worker["id"],
                "why": worker["why"],
                "requestedProvider": worker["requestedProvider"],
                "provider": worker["provider"],
                "command": Path(worker["command"]).stem if worker["provider"] == "custom" else None,
                "adapter": worker.get("adapter"),
                "switched": worker["provider"] != worker["requestedProvider"],
                "routingNote": worker["routingNote"],
                "tier": worker["tier"],
                "model": worker["model"] or flag_value(custom_args, "--model"),
                "effort": worker["effort"] or flag_value(custom_args, "--effort"),
                "modelNote": worker["modelNote"],
                "mode": worker["mode"],
                "verifyReadOnly": worker.get("verifyReadOnly", False),
                "isolate": worker["isolate"],
                "resume": worker.get("resume"),
                "seedPaths": worker["seedPaths"],
                "timeoutSeconds": worker["timeoutSeconds"],
                "effectiveTimeoutSeconds": effective_timeout,
                "promptChars": len(worker["task"]),
                "estimatedPromptTokens": worker["estimatedPromptTokens"],
                "subagents": "blocked by the CLI"
                if worker["provider"] in ("codex", "claude")
                else "refused by the worker contract",
                "mcp": worker["mcp"] if worker["provider"] in ("codex", "claude") else None,
                "idleTimeoutSeconds": worker["idleTimeoutSeconds"],
                "telemetry": {
                    "tokenUsage": PROVIDER_CAPABILITIES.get(worker["provider"], {}).get(
                        "tokenUsage", False
                    )
                },
            }
        )
    advisory = preview_usage_cost(workers, policy_path)
    workers = [{**worker, **estimate} for worker, estimate in zip(workers, advisory["workers"])]
    return {
        "dryRun": dry_run,
        "skillVersion": skill_version(),
        "planPath": str(plan_path),
        "policyPath": str(policy_path),
        "title": plan["title"],
        "why": plan["why"],
        "playbook": plan["playbook"],
        "phase": plan["phase"],
        "strategy": plan["strategy"],
        "requestedStrategy": plan["requestedStrategy"],
        "strategyReason": strategy_reason,
        "maxConcurrent": plan["maxConcurrent"],
        "budget": plan["budget"],
        "workers": workers,
        "totals": {
            "workers": len(workers),
            "estimatedPromptTokens": sum(worker["estimatedPromptTokens"] for worker in workers),
            "listPriceEstimateUsd": advisory["total"],
        },
        "estimates": (
            "prompt-only chars/4 heuristic; provider-side context such as repository reads "
            "and tool calls is additional and cannot be estimated"
        ),
        "listPriceEstimate": {"label": advisory["label"], "asOf": advisory["asOf"]},
        "quotaForecast": advisory["quotaForecast"],
        "decisions": plan.get("decisions", []),
        "warnings": plan_warnings(plan) + advisory["warnings"],
    }


def find_run_dirs(paths: Sequence[Path]) -> List[Path]:
    if not paths:
        runs = [
            candidate
            for candidate in Path(tempfile.gettempdir()).glob("alethe-orchestrate-*")
            if (candidate / "state.json").is_file()
        ]
        if not runs:
            raise PlanError("no runs found; pass the run directory that run printed")
        return [max(runs, key=lambda candidate: (candidate / "state.json").stat().st_mtime)]
    found: List[Path] = []
    for raw in paths:
        path = raw.expanduser().resolve()
        if (path / "state.json").is_file():
            candidates = [path]
        elif path.is_dir():
            candidates = sorted(child for child in path.iterdir() if (child / "state.json").is_file())
        else:
            raise PlanError(f"not a run directory: {path}")
        if not candidates:
            raise PlanError(f"no runs found in {path}")
        for candidate in candidates:
            if candidate not in found:
                found.append(candidate)
    return found


def number(value: Any) -> Optional[float]:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return value
    return None


def cached_tokens(usage: Any) -> Optional[int]:
    if not isinstance(usage, dict):
        return None
    for key in ("cacheReadTokens", "cache_read_input_tokens", "cached_input_tokens"):
        value = number(usage.get(key))
        if value is not None:
            return int(value)
    return None


def file_bytes(path: Path) -> int:
    try:
        return path.stat().st_size
    except OSError:
        return 0


def diff_stats(path: Path) -> Optional[Dict[str, int]]:
    if not path.is_file():
        return None
    files = insertions = deletions = 0
    in_hunk = False
    with path.open("r", encoding="utf-8", errors="replace") as handle:
        for line in handle:
            if line.startswith("diff --git "):
                files += 1
                in_hunk = False
            elif line.startswith("@@"):
                in_hunk = True
            elif in_hunk and line.startswith("+"):
                insertions += 1
            elif in_hunk and line.startswith("-"):
                deletions += 1
    return {"files": files, "insertions": insertions, "deletions": deletions}


def result_summary(path: Path, limit: int = 200) -> Optional[str]:
    if not path.is_file():
        return None
    first = None
    for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = re.sub(r"^(?:[-*+>]|\d+[.)])\s+", "", raw.strip()).replace("**", "").strip()
        if not line or line.startswith(("#", "|", "```")) or set(line) <= set("-*_=| ") or HANDOFF_LINE.match(line):
            continue
        first = first or line
        if len(line.split()) >= 3 or re.search(r"[.!?]$", line):
            first = line
            break
    if first is None:
        return None
    return first if len(first) <= limit else first[: limit - 3].rstrip() + "..."


def last_line(path: Path, limit: int = 200) -> Optional[str]:
    size = file_bytes(path)
    if not size:
        return None
    with path.open("rb") as handle:
        handle.seek(max(0, size - 4096))
        tail = handle.read().decode("utf-8", errors="replace")
    lines = [line.strip() for line in tail.splitlines() if line.strip()]
    if not lines:
        return None
    errors = [line for line in lines[-20:] if ERROR_LINE.search(line)]
    line = errors[-1] if errors else lines[-1]
    return line if len(line) <= limit else line[: limit - 3].rstrip() + "..."


def seconds_between(started: Any, finished: Any) -> Optional[float]:
    try:
        return (dt.datetime.fromisoformat(finished) - dt.datetime.fromisoformat(started)).total_seconds()
    except (TypeError, ValueError):
        return None


def collect_run(run_dir: Path) -> Dict[str, Any]:
    state = read_json(run_dir / "state.json")
    if not isinstance(state, dict) or not isinstance(state.get("workers"), dict):
        raise PlanError(f"{run_dir} has no valid state.json")
    state = effective_run_state(state)
    plan = read_optional_json(run_dir / "plan.json")
    plan = plan if isinstance(plan, dict) else {}
    planned = {
        entry["id"]: entry
        for entry in plan.get("workers", [])
        if isinstance(entry, dict) and isinstance(entry.get("id"), str)
    }
    workers = []
    for worker_id, entry in state["workers"].items():
        worker_dir = run_dir / "workers" / worker_id
        outcome = read_optional_json(worker_dir / "outcome.json")
        outcome = outcome if isinstance(outcome, dict) else entry
        intent = planned.get(worker_id, {})
        metrics = outcome.get("metrics") if isinstance(outcome.get("metrics"), dict) else {}
        result_path = worker_dir / "result.md"
        stderr_path = worker_dir / "stderr.log"
        diff_path = worker_dir / "diff.patch"
        provider = outcome.get("provider") or entry.get("provider")
        status = outcome.get("status", "unknown")
        handoff = {key: outcome.get(key) for key in ("workerStatus", "workerSummary", "verdict")}
        if not any(handoff.values()) and result_path.is_file():
            handoff = parse_handoff(result_path.read_text(encoding="utf-8", errors="replace"))
        mark = read_optional_json(worker_dir / "mark.json")
        mark = mark if isinstance(mark, dict) and mark.get("mark") in MARKS else {}
        workers.append(
            {
                "id": worker_id,
                "why": intent.get("why"),
                "provider": provider,
                "label": intent.get("command") or provider,
                "requestedProvider": intent.get("requestedProvider"),
                "routingNote": intent.get("routingNote"),
                "tier": intent.get("tier"),
                "model": intent.get("model"),
                "effort": intent.get("effort"),
                "modelNote": intent.get("modelNote"),
                "mode": intent.get("mode"),
                "isolate": intent.get("isolate"),
                "status": status,
                "error": outcome.get("error"),
                "stderrTail": last_line(stderr_path) if status != "succeeded" else None,
                "durationSeconds": number(outcome.get("durationSeconds")),
                "tokens": reported_total_tokens(metrics.get("usage")),
                "cachedTokens": cached_tokens(metrics.get("usage")),
                "cacheReadTokens": cached_tokens(metrics.get("usage")),
                "costByModel": metrics.get("costByModel", {}),
                "quotaError": outcome.get("quotaError"),
                "costUsd": number(metrics.get("totalCostUsd")),
                "resume": intent.get("resume"),
                "incremental": None,
                "sessionId": outcome.get("sessionId"),
                "worktree": outcome.get("worktree"),
                "summary": handoff["workerSummary"] or result_summary(result_path),
                "workerStatus": handoff["workerStatus"],
                "verdict": handoff["verdict"],
                "failureKind": outcome.get("failureKind"),
                "resetHint": outcome.get("resetHint"),
                "permissionDenials": list(outcome.get("permissionDenials") or []),
                "billedModels": list(outcome.get("billedModels") or []),
                "readOnlyViolation": outcome.get("readOnlyViolation"),
                "touchedFiles": outcome.get("touchedFiles"),
                "dirtyBefore": outcome.get("dirtyBefore"),
                "sharedChanges": outcome.get("sharedChanges") if isinstance(outcome.get("sharedChanges"), dict) else {},
                "costCapUsd": number(outcome.get("costCapUsd")),
                "diffError": outcome.get("diffError"),
                "mark": mark.get("mark"),
                "markWhy": mark.get("why"),
                "resultPath": str(result_path) if result_path.is_file() else None,
                "resultBytes": file_bytes(result_path),
                "transcriptBytes": file_bytes(worker_dir / "stdout.log") + file_bytes(stderr_path),
                "stderrPath": str(stderr_path) if file_bytes(stderr_path) else None,
                "diff": diff_stats(diff_path),
                "diffPath": str(diff_path) if diff_path.is_file() else None,
            }
        )
    usage = state.get("budgetUsage") if isinstance(state.get("budgetUsage"), dict) else {}
    wall = number(usage.get("wallSeconds"))
    if wall is None:
        wall = seconds_between(state.get("startedAt"), state.get("finishedAt"))
    return {
        "runDir": str(run_dir),
        "runId": state.get("runId"),
        "status": state.get("status"),
        "title": plan.get("title"),
        "why": plan.get("why"),
        "playbook": plan.get("playbook"),
        "phase": plan.get("phase"),
        "strategy": state.get("strategy"),
        "requestedStrategy": state.get("requestedStrategy"),
        "strategyReason": plan.get("strategyReason"),
        "maxConcurrent": state.get("maxConcurrent"),
        "startedAt": state.get("startedAt"),
        "finishedAt": state.get("finishedAt"),
        "wallSeconds": wall,
        "budget": state.get("budget") if isinstance(state.get("budget"), dict) else {},
        "budgetUsage": usage,
        "checkoutGuard": state.get("checkoutGuard") if isinstance(state.get("checkoutGuard"), dict) else None,
        "workers": workers,
    }


def concerns(worker: Dict[str, Any]) -> List[str]:
    reasons = []
    said = worker["workerStatus"]
    if said in ("BLOCKED", "NEEDS_CONTEXT"):
        reasons.append(
            f"it said {said.replace('_', ' ').lower()}; change its context, tier or scope before sending it again"
        )
    elif said == "DONE_WITH_CONCERNS":
        reasons.append("it finished with concerns to review")
    if worker["verdict"] in ("FAIL", "NOT_PROVEN"):
        reasons.append(f"its verdict is {worker['verdict'].replace('_', ' ').lower()}")
    if worker["readOnlyViolation"]:
        touched = list(worker["touchedFiles"] or [])[:5]
        reasons.append(f"it changed the checkout while read-only ({listed(touched)})")
    shared = worker.get("sharedChanges") or {}
    if shared:
        others = sorted({name for names in shared.values() for name in names})
        reasons.append(
            f"{counted(len(shared), 'path')} changed while it shared the checkout with {listed(others)} "
            f"({listed(list(shared)[:5])}); check which of them made each"
        )
    if worker.get("quotaError"):
        reasons.append(f"quota cache failed: {worker['quotaError']}")
    denials = worker["permissionDenials"]
    if denials:
        reasons.append(
            f"{counted(len(denials), 'tool call')} denied ({listed(sorted(set(denials)))}), so its checks may not have run"
        )
    return reasons


def value_totals(workers: Sequence[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not any(worker["mark"] for worker in workers):
        return None
    groups: Dict[str, Any] = {}
    for key in (*MARKS, "unmarked"):
        members = [
            worker
            for worker in workers
            if (worker["mark"] or "unmarked") == key and (key != "unmarked" or worker["status"] in RAN_STATUSES)
        ]
        groups[key] = {
            "workers": [worker["id"] for worker in members],
            "tokens": summed([worker["tokens"] for worker in members]),
            "costUsd": summed([worker["costUsd"] for worker in members]),
        }
    return groups


def report_budget(runs: Sequence[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    folders = {Path(run["runDir"]).parent for run in runs}
    if len(folders) != 1:
        return None
    folder = folders.pop()
    try:
        limits = load_orchestration_budget(folder)
    except PlanError:
        return None
    if not limits:
        return None
    return {"path": str(folder / ORCHESTRATION_BUDGET_FILE), "limits": limits, "used": orchestration_usage(folder)}


def summed(values: Sequence[Any]) -> Optional[float]:
    known = [value for value in values if value is not None]
    return sum(known) if known else None


# Provider CLIs differ in what a resumed session reports. Claude's total_cost_usd and the agy token usage are
# running totals for the whole conversation, so summing them per worker counts the earlier turns again.
# Measured 2026-11-04: Claude cost accumulates (tokens do not); agy tokens accumulate. Others: not known.
ACCUMULATING_METRICS = {"claude": ("costUsd",), "agy": ("tokens",)}


def apply_resume_increments(workers: Sequence[Dict[str, Any]]) -> None:
    """Turn the running totals of resumed workers into increments, in order, without inventing numbers.

    Sets worker["incremental"] to "confirmed" (value is now this worker's own spend), "unconfirmed" (it continued
    a session whose earlier total this report cannot see, so its figures may include earlier spend) or None.
    The value as the provider reported it stays in worker["costUsdReported"] / worker["tokensReported"].
    """
    totals: Dict[Any, Dict[str, Any]] = {}
    for worker in workers:
        worker["costUsdReported"] = worker["costUsd"]
        worker["tokensReported"] = worker["tokens"]
        session, provider = worker.get("sessionId"), worker.get("provider")
        if not session or worker["status"] not in RAN_STATUSES:
            continue
        fields = ACCUMULATING_METRICS.get(provider, ())
        key = (provider, session)
        earlier = totals.get(key)
        if earlier is None:
            if worker.get("resume"):
                worker["incremental"] = "unconfirmed"
            totals[key] = {name: worker[name] for name in ("costUsd", "tokens")}
            continue
        reported = {name: worker[name] for name in ("costUsd", "tokens")}
        if not fields:
            worker["incremental"] = "unconfirmed"
        else:
            worker["incremental"] = "confirmed"
            for name in fields:
                now, before = reported[name], earlier[name]
                if now is None or before is None or now < before:
                    worker["incremental"] = "unconfirmed"
                else:
                    worker[name] = round(now - before, 6)
        totals[key] = reported


def build_report(run_dirs: Sequence[Path], folder: Optional[Path] = None) -> Dict[str, Any]:
    meta = orchestration_meta(folder)
    runs = sorted((collect_run(path) for path in run_dirs), key=lambda run: run["startedAt"] or "")
    workers = [worker for run in runs for worker in run["workers"]]
    apply_resume_increments(workers)
    ran = [
        worker
        for worker in workers
        if worker["status"] == "succeeded"
        or (worker["status"] in RAN_STATUSES and worker["transcriptBytes"])
    ]
    labels: List[str] = []
    for worker in workers:
        if worker["label"] and worker["label"] not in labels:
            labels.append(worker["label"])
    statuses: Dict[str, int] = {}
    for worker in workers:
        statuses[worker["status"]] = statuses.get(worker["status"], 0) + 1
    by_provider = {
        label: {
            "workers": sum(worker["label"] == label for worker in workers),
            "seconds": summed([w["durationSeconds"] for w in workers if w["label"] == label]),
            "tokens": summed([w["tokens"] for w in workers if w["label"] == label]),
            "costUsd": summed([w["costUsd"] for w in workers if w["label"] == label]),
        }
        for label in labels
    }

    def silent(key: str) -> List[str]:
        reporting = {w["label"] for w in workers if w[key] is not None}
        return sorted({w["label"] for w in ran if w["label"] not in reporting})

    changed = [worker for worker in workers if worker["diff"]]
    attention = [worker for worker in workers if worker["status"] != "succeeded" or concerns(worker)]
    said: Dict[str, int] = {}
    for worker in workers:
        if worker["status"] in RAN_STATUSES:
            key = worker["workerStatus"] or "unreported"
            said[key] = said.get(key, 0) + 1
    titles = [run["title"] for run in runs if run["title"]]
    if meta.get("title"):
        titles.insert(0, meta["title"])
    playbooks: List[str] = [meta["playbook"]] if meta.get("playbook") else []
    for run in runs:
        if run["playbook"] and run["playbook"] not in playbooks:
            playbooks.append(run["playbook"])
    return {
        "version": 1,
        "generatedAt": now_iso(),
        "skillVersion": skill_version(),
        "title": titles[0] if titles else None,
        "playbooks": playbooks,
        "why": meta.get("why"),
        "lead": meta.get("lead") if isinstance(meta.get("lead"), dict) else None,
        "journal": read_journal(folder),
        "startedAt": runs[0]["startedAt"] if runs else None,
        "finishedAt": max((run["finishedAt"] or "" for run in runs), default="") or None,
        "totals": {
            "runs": len(runs),
            "workers": len(workers),
            "statuses": statuses,
            "wallSeconds": summed([run["wallSeconds"] for run in runs]),
            "workerSeconds": summed([worker["durationSeconds"] for worker in workers]),
            "calls": int(sum(number(run["budgetUsage"].get("calls")) or 0 for run in runs)),
            "workerStatuses": said,
            "tokens": summed([worker["tokens"] for worker in workers]),
            "cachedTokens": summed([worker["cachedTokens"] for worker in workers]),
            "cacheReadTokens": summed([worker["cachedTokens"] for worker in workers]),
            "tokensNotReportedBy": silent("tokens"),
            "costUsd": summed([worker["costUsd"] for worker in workers]),
            "costReportedBy": sorted({w["label"] for w in workers if w["costUsd"] is not None}),
            "costNotReportedBy": silent("costUsd"),
            "resumedIncremental": [w["id"] for w in workers if w["incremental"] == "confirmed"],
            "resumedUnconfirmed": [w["id"] for w in workers if w["incremental"] == "unconfirmed"],
            "transcriptBytes": sum(worker["transcriptBytes"] for worker in workers),
            "resultBytes": sum(worker["resultBytes"] for worker in workers),
            "changes": {
                "writers": len(changed),
                "files": sum(worker["diff"]["files"] for worker in changed),
                "insertions": sum(worker["diff"]["insertions"] for worker in changed),
                "deletions": sum(worker["diff"]["deletions"] for worker in changed),
            },
            "budgetStops": [
                worker["error"]
                for worker in workers
                if worker["status"] == "skipped"
                and str(worker["error"] or "").startswith(("budget", "orchestration budget"))
            ],
            "value": value_totals(workers),
        },
        "orchestrationBudget": report_budget(runs),
        "byProvider": by_provider,
        "runs": runs,
        "followUps": {
            "checkouts": [
                {"runDir": run["runDir"], **entry}
                for run in runs
                for entry in (run["checkoutGuard"] or {}).get("roots", [])
                if entry.get("status") in ("changed", "unverified")
            ],
            "worktrees": [
                {"worker": w["id"], "path": w["worktree"], "diff": w["diff"]}
                for w in workers
                if w["worktree"]
            ],
            "mainCheckoutChanges": [
                {"worker": w["id"], "diffPath": w["diffPath"], "diff": w["diff"]}
                for w in changed
                if not w["worktree"]
            ],
            "attention": [
                {
                    "worker": w["id"],
                    "status": w["status"],
                    "error": w["error"],
                    "reasons": concerns(w),
                    "failureKind": w["failureKind"],
                    "hint": FAILURE_HINTS.get(w["failureKind"] or ""),
                    "resetHint": w["resetHint"],
                    "stderrTail": w["stderrTail"],
                    "stderrPath": w["stderrPath"],
                    "provider": w["provider"],
                    "resume": w["sessionId"]
                    if w["status"] in ("failed", "timed_out", "stopped")
                    and PROVIDER_CAPABILITIES.get(w["provider"], {}).get("resume")
                    else None,
                }
                for w in attention
            ],
        },
    }


def human_seconds(seconds: Optional[float]) -> str:
    if seconds is None:
        return "-"
    total = int(round(seconds))
    hours, rest = divmod(total, 3600)
    minutes, secs = divmod(rest, 60)
    if hours:
        return f"{hours}h {minutes:02d}m"
    if minutes:
        return f"{minutes}m {secs:02d}s"
    return f"{secs}s"


def human_bytes(size: float) -> str:
    for unit in ("B", "KB", "MB"):
        if size < 1024:
            return f"{size:.0f} {unit}" if unit == "B" else f"{size:.1f} {unit}"
        size /= 1024
    return f"{size:.1f} GB"


def human_cost(value: Optional[float]) -> str:
    if value is None:
        return "-"
    return f"${value:.4f}" if 0 < value < 0.01 else f"${value:.2f}"


def human_count(value: Optional[float]) -> str:
    return "-" if value is None else f"{int(value):,}"


def local_time(stamp: Any) -> Optional[dt.datetime]:
    try:
        return dt.datetime.fromisoformat(stamp).astimezone()
    except (TypeError, ValueError):
        return None


def cell(value: Any) -> str:
    if value in (None, ""):
        return "-"
    return " ".join(str(value).split()).replace("|", "\\|")


def listed(names: Sequence[str]) -> str:
    if len(names) <= 1:
        return "".join(names)
    return ", ".join(names[:-1]) + " and " + names[-1]


def counted(count: int, noun: str) -> str:
    return f"{count} {noun}" if count == 1 else f"{count} {noun}s"


def change_text(diff: Dict[str, int]) -> str:
    return f"{counted(diff['files'], 'file')} (+{diff['insertions']} -{diff['deletions']})"


def ran_on(worker: Dict[str, Any]) -> str:
    provider = worker["provider"] or "?"
    requested = worker["requestedProvider"]
    head = worker["label"] or provider
    if requested and requested not in ("auto", provider):
        head = f"{requested} -> {head}"
    parts = [head]
    if worker["model"]:
        parts.append(worker["model"])
    elif worker["billedModels"]:
        parts.append(", ".join(worker["billedModels"]))
    elif provider != "custom":
        parts.append("default model")
    if worker["effort"]:
        parts.append(worker["effort"])
    return ", ".join(parts)


def status_text(worker: Dict[str, Any]) -> str:
    parts = [worker["status"].replace("_", " ")]
    if worker["workerStatus"] and worker["workerStatus"] != "DONE":
        parts.append(worker["workerStatus"].replace("_", " ").lower())
    if worker["verdict"]:
        parts.append(worker["verdict"].replace("_", " ").lower())
    if worker["readOnlyViolation"]:
        parts.append("wrote while read-only")
    return ", ".join(parts)


def spend_text(tokens: Optional[float], cost: Optional[float]) -> str:
    parts = [human_cost(cost) if cost is not None else "no cost reported"]
    parts.append(f"{human_count(tokens)} tokens" if tokens is not None else "no tokens reported")
    return ", ".join(parts)


def value_text(value: Dict[str, Any]) -> str:
    labels = {"used": "used", "partial": "partly used", "discarded": "discarded"}
    parts = []
    for key, label in labels.items():
        group = value[key]
        if group["workers"]:
            parts.append(f"{counted(len(group['workers']), 'result')} {label} ({spend_text(group['tokens'], group['costUsd'])})")
    text = "; ".join(parts) or "nothing marked yet"
    unmarked = value["unmarked"]["workers"]
    if unmarked:
        text += f"; {counted(len(unmarked), 'result')} not marked"
    return text


def limits_text(limits: Dict[str, Any], calls: Any, cost: Any, tokens: Any) -> str:
    parts = []
    if "maxCalls" in limits:
        parts.append(f"{int(number(calls) or 0)} of {limits['maxCalls']} calls")
    if "maxReportedCostUsd" in limits:
        spent = number(cost)
        limit = human_cost(limits["maxReportedCostUsd"])
        parts.append(f"{human_cost(spent)} of {limit}" if spent is not None else f"no cost reported against {limit}")
    if "maxReportedTokens" in limits:
        counted_tokens = number(tokens)
        limit = human_count(limits["maxReportedTokens"])
        parts.append(
            f"{human_count(counted_tokens)} of {limit} reported tokens"
            if counted_tokens is not None
            else f"no tokens reported against {limit}"
        )
    return ", ".join(parts)


def verb_for(names: Sequence[str], singular: str, plural: str) -> str:
    return f"{listed(names)} {singular if len(names) == 1 else plural}"


def mode_text(worker: Dict[str, Any]) -> str:
    if worker["mode"] == "write":
        return "write, worktree" if worker["isolate"] else "write"
    if worker["mode"] == "read-only" and worker.get("worktree"):
        return "read, checked in worktree"
    return "read" if worker["mode"] == "read-only" else "-"


def budget_text(run: Dict[str, Any]) -> Optional[str]:
    budget, usage = run["budget"], run["budgetUsage"]
    parts = []
    text = limits_text(budget, usage.get("calls"), usage.get("reportedCostUsd"), usage.get("reportedTokens"))
    if text:
        parts.append(text)
    if "maxWallSeconds" in budget:
        parts.append(f"{human_seconds(run['wallSeconds'])} of {human_seconds(budget['maxWallSeconds'])}")
    if "maxEstimatedPromptTokens" in budget:
        parts.append(f"prompts within {human_count(budget['maxEstimatedPromptTokens'])} estimated tokens")
    return ", ".join(parts) or None


def render_markdown(report: Dict[str, Any]) -> str:
    totals = report["totals"]
    runs = report["runs"]
    lines = ["# Orchestration report", ""]
    heading = []
    if report["title"]:
        heading.append(f"**{cell(report['title'])}**")
    if report["playbooks"]:
        heading.append("playbook " + ", ".join(f"`{name}`" for name in report["playbooks"]))
    heading.append(counted(totals["runs"], "wave"))
    started, finished = local_time(report["startedAt"]), local_time(report["finishedAt"])
    if started:
        span = started.strftime("%Y-%m-%d %H:%M")
        if finished:
            span += finished.strftime(" to %H:%M" if finished.date() == started.date() else " to %Y-%m-%d %H:%M")
        heading.append(span)
    lines += [", ".join(heading), ""]
    if lead_text(report["lead"]):
        lines += [f"Lead: {cell(lead_text(report['lead']))} planned the waves and wrote the prompts", ""]
    if report["why"]:
        lines += [f"Why: {cell(report['why'])}", ""]
    elif len(runs) == 1 and runs[0]["why"]:
        lines += [f"Why: {cell(runs[0]['why'])}", ""]

    statuses = totals["statuses"]
    others = [
        f"{count} {status.replace('_', ' ')}"
        for status, count in sorted(statuses.items())
        if status != "succeeded"
    ]
    result = f"{statuses.get('succeeded', 0)} of {counted(totals['workers'], 'worker')} succeeded"
    lines.append(f"- **Result:** {result}" + (f", {', '.join(others)}" if others else ""))
    lines.append(
        f"- **Time:** {human_seconds(totals['wallSeconds'])} running, "
        f"{human_seconds(totals['workerSeconds'])} of worker time"
    )
    if totals["tokens"] is not None:
        tokens = f"{human_count(totals['tokens'])} reported"
        if totals["cachedTokens"]:
            tokens += f"; {human_count(totals['cachedTokens'])} cache reads separately (excluded from budgets and Value)"
    else:
        tokens = "none reported"
    if totals["tokensNotReportedBy"]:
        tokens += f"; {verb_for(totals['tokensNotReportedBy'], 'reports', 'report')} no tokens"
    lines.append(f"- **Tokens:** {tokens}")
    if totals["costUsd"] is not None:
        cost = f"{human_cost(totals['costUsd'])} reported by {listed(totals['costReportedBy'])}"
    else:
        cost = "none reported"
    if totals["costNotReportedBy"]:
        cost += f"; {verb_for(totals['costNotReportedBy'], 'reports', 'report')} no cost"
    lines.append(f"- **Cost:** {cost}")
    if totals["resumedIncremental"]:
        lines.append(
            f"- **Resumed sessions:** {counted(len(totals['resumedIncremental']), 'worker')} counted as the increment "
            "over the earlier turns of the same session (providers report running totals)"
        )
    if totals["resumedUnconfirmed"]:
        lines.append(
            f"- **Incremental not confirmed:** {listed(totals['resumedUnconfirmed'])} continued a session whose earlier "
            "spend this report cannot see, so their figures may include it"
        )
    lines.append(
        f"- **Lead context:** {human_bytes(totals['transcriptBytes'])} of worker transcripts stayed on disk, "
        f"{human_bytes(totals['resultBytes'])} of results to read"
    )
    changes = totals["changes"]
    if changes["writers"]:
        lines.append(
            f"- **Changes:** {change_text(changes)} from {counted(changes['writers'], 'writer')}"
        )
    if totals["budgetStops"]:
        stops = sorted(set(totals["budgetStops"]))
        lines.append(f"- **Budget:** stopped {counted(len(totals['budgetStops']), 'worker')} ({'; '.join(stops)})")
    outer = report["orchestrationBudget"]
    if outer:
        used = outer["used"]
        spent = limits_text(outer["limits"], used["calls"], used["reportedCostUsd"], used["reportedTokens"])
        lines.append(f"- **Orchestration budget:** {spent}")
    if totals["value"]:
        lines.append(f"- **Value:** {value_text(totals['value'])}")

    for index, run in enumerate(runs, 1):
        name = run["phase"] or f"Wave {index}"
        lines += ["", f"## {index}. {name}" if len(runs) > 1 else f"## {name}", ""]
        if len(runs) > 1 and run["why"]:
            lines += [f"Why: {cell(run['why'])}", ""]
        strategy = str(run["strategy"] or "?")
        reason = run["strategyReason"] or ""
        if reason.startswith("auto inferred: "):
            strategy += f" (auto: {reason[len('auto inferred: '):]})"
        elif run["requestedStrategy"] and run["requestedStrategy"] == run["strategy"]:
            strategy += " (requested)"
        meta = [
            f"Strategy {strategy}",
            f"up to {run['maxConcurrent']} at a time",
            f"{run['status']} in {human_seconds(run['wallSeconds'])}",
        ]
        started = local_time(run["startedAt"])
        if started:
            meta.append(f"started {started.strftime('%H:%M')}")
        lines.append(", ".join(meta) + ".")
        budget = budget_text(run)
        if budget:
            lines.append(f"Budget: {budget}.")
        lines.append("")
        with_role = any(worker["why"] for worker in run["workers"])
        header = ["Worker"] + (["Role"] if with_role else []) + ["Ran on", "Mode", "Status", "Time", "Tokens", "Cache reads", "Cost"]
        lines.append("| " + " | ".join(header) + " |")
        lines.append("|" + "|".join(" --- " for _ in header) + "|")
        for worker in run["workers"]:
            row = [f"`{worker['id']}`"] + ([cell(worker["why"])] if with_role else [])
            row += [
                cell(ran_on(worker)),
                mode_text(worker),
                status_text(worker),
                human_seconds(worker["durationSeconds"]),
                human_count(worker["tokens"]),
                human_count(worker["cachedTokens"]),
                human_cost(worker["costUsd"]),
            ]
            lines.append("| " + " | ".join(row) + " |")
        lines.append("")
        for worker in run["workers"]:
            detail = []
            if worker["summary"]:
                detail.append(cell(worker["summary"]))
            if worker["error"]:
                reason = cell(worker["error"])
                if worker["stderrTail"]:
                    reason += f" ({cell(worker['stderrTail'])})"
                detail.append(f"{worker['status'].replace('_', ' ').capitalize()}: {reason}.")
            if worker["diff"]:
                detail.append(f"Changed {change_text(worker['diff'])}.")
            if worker["dirtyBefore"]:
                detail.append(
                    f"{counted(len(worker['dirtyBefore']), 'file')} in its diff already had uncommitted changes."
                )
            if worker["diffError"]:
                detail.append(f"No diff: {cell(worker['diffError'])}.")
            if worker["readOnlyViolation"]:
                detail.append(f"Changed while read-only: {cell(listed(list(worker['touchedFiles'] or [])[:5]))}.")
            if worker.get("sharedChanges"):
                shared = worker["sharedChanges"]
                others = sorted({name for names in shared.values() for name in names})
                detail.append(f"Changed beside {cell(listed(others))}, author unclear: {cell(listed(list(shared)[:5]))}.")
            if worker["permissionDenials"]:
                denied = listed(sorted(set(worker["permissionDenials"])))
                detail.append(f"Denied {counted(len(worker['permissionDenials']), 'tool call')} ({cell(denied)}).")
            if worker["mark"]:
                marked = f"Marked {worker['mark']}"
                detail.append(marked + (f": {cell(worker['markWhy'])}." if worker["markWhy"] else "."))
            notes = [note for note in (worker["modelNote"], worker["routingNote"]) if note]
            text = " ".join(detail) or "No result."
            if notes:
                text += f" _({cell('; '.join(notes))})_"
            lines.append(f"- `{worker['id']}`: {text}")

    if report["journal"]:
        lines += ["", "## Changes to the plan", ""]
        for entry in report["journal"]:
            stamp = local_time(entry.get("at"))
            when = stamp.strftime("%H:%M ") if stamp else ""
            lines.append(f"- {when}{NOTE_KINDS[entry['kind']]}: {cell(entry['text'])}")

    if len(report["byProvider"]) > 1:
        lines += ["", "## By provider", "", "| Provider | Workers | Time | Tokens | Cost |", "| --- | --- | --- | --- | --- |"]
        for provider, entry in report["byProvider"].items():
            lines.append(
                f"| {provider} | {entry['workers']} | {human_seconds(entry['seconds'])} | "
                f"{human_count(entry['tokens'])} | {human_cost(entry['costUsd'])} |"
            )

    follow = report["followUps"]
    todo = []
    for item in follow["attention"]:
        text = f"- `{item['worker']}` {item['status'].replace('_', ' ')}"
        if item["error"]:
            text += f": {cell(item['error'])}"
        if item["reasons"]:
            text += ("; " if item["error"] else ": ") + "; ".join(item["reasons"])
        if item["hint"]:
            text += f". {item['hint'][0].upper()}{item['hint'][1:]}"
        if item["resetHint"]:
            text += f" ({cell(item['resetHint'])})"
        if item["stderrPath"] and item["status"] != "succeeded":
            text += f". Logs: `{item['stderrPath']}`"
        if item["resume"]:
            text += f". Resume {item['provider']} session `{item['resume']}` with the rescue strategy"
        todo.append(text + ".")
    for item in follow["checkouts"]:
        found = (f"{counted(item['changedCount'], 'path')} changed during the wave" if item["status"] == "changed"
                 else "could not be compared")
        todo.append(
            f"- Check `{item['root']}` with git status and git diff before integrating: {found}, and "
            f"{listed(item['workers'])} cannot be confined to a worktree. Ask the user before keeping or discarding."
        )
    for item in follow["worktrees"]:
        changed = f": {change_text(item['diff'])}" if item["diff"] else ", no changes"
        todo.append(f"- Review worktree `{item['path']}` from `{item['worker']}`{changed}. Remove it once handled.")
    for item in follow["mainCheckoutChanges"]:
        todo.append(
            f"- `{item['worker']}` changed the main checkout: {change_text(item['diff'])}, see `{item['diffPath']}`."
        )
    value = totals["value"]
    if value and value["unmarked"]["workers"]:
        names = ", ".join(f"`{name}`" for name in value["unmarked"]["workers"])
        todo.append(f"- Mark {names} as used, partial or discarded.")
    if todo:
        lines += ["", "## Left to do", ""] + todo

    lines += ["", "---", ""]
    note = "Tokens and cost are only what each CLI reported; nothing is estimated."
    if "claude" in totals["costReportedBy"]:
        note += " Claude Code reports cost at API prices, so on a subscription that work used plan limits instead of money."
    lines.append(note)
    version = report["skillVersion"]
    lines.append(
        f"Generated by alethe-orchestrate{' v' + version if version else ''} from {counted(totals['runs'], 'run')}."
    )
    return "\n".join(lines) + "\n"


def render_status(report: Dict[str, Any]) -> str:
    totals = report["totals"]
    head = [report["title"] or "Orchestration"]
    if report["playbooks"]:
        head.append("playbook " + ", ".join(report["playbooks"]))
    head.append(counted(totals["runs"], "wave"))
    if lead_text(report["lead"]):
        head.append("lead " + lead_text(report["lead"]))
    lines = [" | ".join(head)]
    waves = []
    for index, run in enumerate(report["runs"], 1):
        done = sum(worker["status"] == "succeeded" for worker in run["workers"])
        waves.append(f"{index}. {run['phase'] or 'wave'} {run['status']} ({done}/{len(run['workers'])})")
    lines.append("Waves: " + "; ".join(waves))
    lines.append(f"Spent: {counted(totals['calls'], 'worker call')}, {spend_text(totals['tokens'], totals['costUsd'])}")
    if report["journal"]:
        last = report["journal"][-1]
        lines.append(f"Plan changes: {len(report['journal'])}, last: {NOTE_KINDS[last['kind']].lower()} {last['text'][:90]}")
    outer = report["orchestrationBudget"]
    if outer:
        used = outer["used"]
        lines.append("Budget: " + limits_text(outer["limits"], used["calls"], used["reportedCostUsd"], used["reportedTokens"]))
    follow = report["followUps"]
    if follow["attention"]:
        items = []
        for item in follow["attention"]:
            why = item["error"] or "; ".join(item["reasons"]) or item["status"]
            items.append(f"{item['worker']} ({why[:90]})")
        lines.append("Needs attention: " + "; ".join(items))
    if follow["checkouts"]:
        lines.append("Check with git status/diff: " + ", ".join(
            f"{item['root']} ({item['status']})" for item in follow["checkouts"]))
    if follow["worktrees"]:
        lines.append("Open worktrees: " + ", ".join(item["worker"] for item in follow["worktrees"]))
    value = totals["value"]
    if value and value["unmarked"]["workers"]:
        lines.append("Not marked: " + ", ".join(value["unmarked"]["workers"]))
    return "\n".join(lines) + "\n"


def probe_provider(provider: str) -> Dict[str, Any]:
    command = "agy" if provider == "agy" else provider
    executable = shutil.which(command)
    launch = launch_command(executable) if executable else None
    version = None
    if launch:
        try:
            result = subprocess.run(
                [*launch, "--version"],
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                timeout=5,
                check=False,
            )
            version = result.stdout.strip().splitlines()[0] if result.stdout.strip() else None
        except (OSError, subprocess.TimeoutExpired):
            pass
    return {
        "provider": provider,
        "installed": executable is not None,
        "executable": executable,
        "launch": launch,
        "version": version,
        "capabilities": PROVIDER_CAPABILITIES[provider],
    }


AUTH_COMMANDS = {"claude": ("auth", "status"), "codex": ("login", "status"), "kimi": ("provider", "list")}


def provider_logged_in(provider: str, launch: Optional[List[str]]) -> Optional[bool]:
    command = AUTH_COMMANDS.get(provider)
    if not launch or not command:
        return None
    try:
        result = subprocess.run(
            [*launch, *command],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    output = result.stdout or ""
    if provider == "claude":
        try:
            return bool(json.loads(output).get("loggedIn"))
        except (json.JSONDecodeError, AttributeError):
            return None
    if provider == "codex":
        if re.search(r"not logged in", output, re.IGNORECASE):
            return False
        return True if result.returncode == 0 and re.search(r"logged in", output, re.IGNORECASE) else None
    return bool(re.search(r"source=(oauth|api)", output))


def doctor_payload(policy_path: Path) -> Dict[str, Any]:
    python_ok = sys.version_info >= (3, 9)
    exists = policy_path.exists()
    policy: Optional[Dict[str, Any]] = None
    error: Optional[str] = None
    try:
        policy = load_policy(policy_path)
    except PlanError as plan_error:
        error = str(plan_error)
    playbooks = playbook_doctor(policy_path)
    providers = [probe_provider(provider) for provider in BUILTIN_PROVIDERS]
    for entry in providers:
        entry["loggedIn"] = provider_logged_in(entry["provider"], entry["launch"]) if entry["installed"] else None
    installed = [entry["provider"] for entry in providers if entry["installed"]]
    hints: List[str] = []
    for entry in providers:
        if entry["loggedIn"] is False:
            hints.append(f"{entry['provider']} is installed but not logged in")
    if not python_ok:
        hints.append("python 3.9 or newer is required")
    if not installed:
        hints.append("no built-in provider is installed; install one or use provider custom")
    if not policy or not policy["onboarded"]:
        hints.append("orchestration onboarding is incomplete; offer the setup choices")
    if not playbooks["valid"]:
        hints.append(playbooks["error"])
    if policy and policy["modelTiers"]:
        hints.append(f"policy.modelTiers is deprecated; move it into {user_playbooks_path(policy_path)} tiers")
    if error:
        hints.append(f"saved policy is invalid: {error}")
    elif policy and not policy["budget"]:
        hints.append("no default budget; policy set can add hard limits such as --max-calls")
    usage = usage_payload(policy_path, refresh=False)
    return {
        "usage": usage,
        "usageSummary": usage_summary(usage),
        "mode": mode_payload("show", Path.cwd(), None, None, [], False),
        "skill": {"version": skill_version(), "path": str(Path(__file__).resolve().parent.parent)},
        "python": {"version": sys.version.split()[0], "ok": python_ok},
        "policyPath": str(policy_path),
        "policy": {
            "exists": exists,
            "valid": error is None,
            "error": error,
            "configured": exists and error is None and bool(policy and policy["onboarded"]),
            "budget": policy["budget"] if policy else None,
        },
        "providers": providers,
        "playbooks": playbooks,
        "installedProviders": installed,
        "hints": hints,
    }


def scaffold_plan(
    strategy: str, workers: int, cwd: str, provider: str, adapters: Sequence[str] = ()
) -> Dict[str, Any]:
    strategy = normalized_strategy(strategy, "scaffold strategy")
    provider = normalized_provider(provider, adapters)
    if strategy == "auto":
        strategy = "economy"
        workers = 1
    rules = STRATEGIES[strategy]
    if not 1 <= workers <= rules["maxWorkers"]:
        raise PlanError(f"strategy {strategy} allows between 1 and {rules['maxWorkers']} workers")
    if strategy == "rescue" and provider == "auto":
        raise PlanError("a rescue scaffold needs --provider naming the session owner")
    write_mode = strategy in ("parallel", "quality")
    entries: List[Dict[str, Any]] = []
    for index in range(workers):
        entry: Dict[str, Any] = {
            "id": f"worker-{index + 1}",
            "provider": provider,
            "mode": "write" if write_mode else "read-only",
            "cwd": cwd,
            "task": "TODO: one bounded unit — goal, definition of done, owned paths, checks.",
        }
        if strategy == "parallel":
            entry["isolate"] = True
        if strategy == "rescue":
            entry["resume"] = "TODO-session-id"
        if provider == "custom":
            entry["command"] = "TODO-executable"
        entries.append(entry)
    return {"version": PLAN_VERSION, "strategy": strategy, "workers": entries}


def strategies_payload() -> List[Dict[str, Any]]:
    return [
        {
            "strategy": name,
            "maxWorkers": rules["maxWorkers"],
            "maxConcurrent": rules["maxConcurrent"],
            "description": rules["description"],
        }
        for name, rules in STRATEGIES.items()
    ]


def update_policy(args: argparse.Namespace, policy_path: Path) -> Dict[str, Any]:
    policy = load_policy(policy_path)
    if args.policy_action == "reset":
        policy = dict(DEFAULT_POLICY)
        save_policy(policy_path, policy)
        return policy
    if args.policy_action == "show":
        return policy
    if args.strategy:
        policy["defaultStrategy"] = normalized_strategy(args.strategy, "policy strategy")
    if args.backend:
        policy["backend"] = args.backend
    if args.provider_switch:
        policy["providerSwitch"] = args.provider_switch
    if args.provider_order:
        policy["providerOrder"] = validate_provider_list(
            args.provider_order, "provider order", allow_empty=False
        )
    if args.conserve_providers is not None:
        policy["conserveProviders"] = validate_provider_list(
            args.conserve_providers, "conserve providers", allow_empty=True
        )
    if args.max_workers is not None:
        policy["maxWorkers"] = args.max_workers
    if args.max_concurrent is not None:
        policy["maxConcurrent"] = args.max_concurrent
    budget = dict(policy.get("budget", {}))
    for key, value in (
        ("maxCalls", args.max_calls),
        ("maxWallSeconds", args.max_wall_seconds),
        ("maxEstimatedPromptTokens", args.max_estimated_prompt_tokens),
        ("maxReportedCostUsd", args.max_reported_cost_usd),
        ("maxReportedTokens", args.max_reported_tokens),
    ):
        if value is not None:
            budget[key] = value
    policy["budget"] = validate_budget(budget, "policy.budget")
    tiers = {
        tier: {provider: dict(spec) for provider, spec in mapping.items()}
        for tier, mapping in policy.get("modelTiers", {}).items()
    }
    for tier, key, values in (
        ("cheap", "model", args.cheap_model),
        ("cheap", "effort", args.cheap_effort),
        ("strong", "model", args.strong_model),
    ):
        if values:
            for pair in values:
                provider, separator, value = pair.partition("=")
                if not separator or not provider.strip() or not value.strip():
                    raise PlanError(f"expected PROVIDER={key.upper()}, got {pair!r}")
                tiers.setdefault(tier, {}).setdefault(provider.strip(), {})[key] = value.strip()
    policy["modelTiers"] = validate_model_tiers(tiers, "policy.modelTiers")
    policy["onboarded"] = True
    policy = validate_policy(policy)
    save_policy(policy_path, policy)
    return policy


def main(argv: Optional[Sequence[str]] = None) -> int:
    reconfigure = getattr(sys.stdout, "reconfigure", None)
    if reconfigure and (sys.stdout.encoding or "").lower().replace("-", "") != "utf8":
        reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--version", action="version", version=f"alethe-orchestrate {skill_version() or 'unknown'}"
    )
    subparsers = parser.add_subparsers(dest="command", required=True)
    subparsers.add_parser("strategies", help="list orchestration strategies and limits")
    playbook_parser = subparsers.add_parser(
        "playbook", help="print the strategy playbooks the planner follows"
    )
    playbook_parser.add_argument("id", nargs="?", help="print one playbook and its active settings")
    playbook_parser.add_argument("--pick", action="store_true", help="print a compact playbook selection index")
    playbook_parser.add_argument("--json", action="store_true", help="print structured playbook data")
    playbook_parser.add_argument("--policy", type=Path)
    playbook_parser.add_argument("--path", action="store_true", help="print only the effective file path")
    playbook_parser.add_argument("--init", action="store_true", help="copy the bundled playbooks for editing")
    playbook_parser.add_argument("--force", action="store_true", help="with --init, replace an existing copy")
    editor_parser = subparsers.add_parser(
        "editor", help="write the playbooks as an interactive HTML flow editor and open it"
    )
    editor_parser.add_argument("--policy", type=Path)
    editor_parser.add_argument("--out", type=Path, help=f"where to write the page; default {EDITOR_FILE} next to the policy")
    editor_parser.add_argument("--no-open", action="store_true", help="write the page without opening a browser")
    probe_parser = subparsers.add_parser("probe", help="report available built-in providers")
    probe_parser.add_argument("providers", nargs="*", choices=list(BUILTIN_PROVIDERS))
    doctor_parser = subparsers.add_parser("doctor", help="check the environment and saved policy")
    doctor_parser.add_argument("--policy", type=Path)
    for command in ("usage", "models"):
        information_parser = subparsers.add_parser(command, help=f"show provider {command} as JSON")
        information_parser.add_argument("--policy", type=Path)
        information_parser.add_argument("--json", action="store_true", help="JSON output (the default)")
        if command == "usage":
            information_parser.add_argument(
                "--refresh-claude", action="store_true", help="read Claude's quota now with a one-line Haiku call"
            )
            information_parser.add_argument(
                "--refresh-agy", action="store_true", help="read Antigravity's quota now with agy -p /usage (zero tokens)"
            )
    scaffold_parser = subparsers.add_parser(
        "scaffold", help="print a starter plan for a strategy"
    )
    scaffold_parser.add_argument("strategy", choices=list(STRATEGIES))
    scaffold_parser.add_argument("--workers", type=int, default=1)
    scaffold_parser.add_argument("--cwd", default=".")
    scaffold_parser.add_argument("--provider", default="auto")
    scaffold_parser.add_argument("--write", type=Path)
    validate_parser = subparsers.add_parser("validate", help="validate a batch plan without running it")
    validate_parser.add_argument("plan", type=Path)
    validate_parser.add_argument("--policy", type=Path)
    validate_parser.add_argument("--strategy", choices=list(STRATEGIES))
    dry_run_parser = subparsers.add_parser(
        "dry-run", help="explain the strategy, providers, and budget a plan would use"
    )
    dry_run_parser.add_argument("plan", type=Path)
    dry_run_parser.add_argument("--policy", type=Path)
    dry_run_parser.add_argument("--strategy", choices=list(STRATEGIES))
    dry_run_parser.add_argument("--write", type=Path, help="save the resolved preview as JSON")
    run_parser = subparsers.add_parser("run", help="run a batch plan")
    run_parser.add_argument("plan", type=Path)
    run_parser.add_argument("--run-dir", type=Path)
    run_parser.add_argument("--detach", action="store_true", help="start the run in the background")
    run_parser.add_argument("--_background", action="store_true", help=argparse.SUPPRESS)
    run_parser.add_argument(
        "--in", dest="into", metavar="FOLDER", help="add the run as the next wave of an orchestration folder, or 'current'"
    )
    run_parser.add_argument("--policy", type=Path)
    run_parser.add_argument("--strategy", choices=list(STRATEGIES))
    run_parser.add_argument(
        "--allow-low-quota", action="store_true", help="start workers past quota.stopAt; only after the user agrees"
    )
    report_parser = subparsers.add_parser(
        "report", help="explain what runs did, why, and what they reported spending"
    )
    report_parser.add_argument(
        "runs",
        nargs="*",
        type=Path,
        help="run directories, or a folder holding one per wave; defaults to the latest run",
    )
    report_parser.add_argument("--format", choices=["markdown", "json", "html"], default="markdown")
    report_parser.add_argument(
        "--write", type=Path, help=f"also save the report to this file; html defaults to {REPORT_PAGE_FILE} in the folder"
    )
    report_parser.add_argument("--no-open", action="store_true", help="with --format html, write the page without opening it")
    status_parser = subparsers.add_parser(
        "status", help="print a few lines on where an orchestration stands, to pick it up again"
    )
    status_parser.add_argument("runs", nargs="*", type=Path)
    status_parser.add_argument("--policy", type=Path)
    status_parser.add_argument("--format", choices=["text", "json"], default="text")
    wait_parser = subparsers.add_parser("wait", help="wait for running waves to finish")
    wait_parser.add_argument("folder", nargs="?", type=Path)
    wait_parser.add_argument("--timeout", type=int, default=DEFAULT_WAIT_SECONDS)
    new_parser = subparsers.add_parser("new", help="start an orchestration folder and make it the current one")
    new_parser.add_argument("title")
    new_parser.add_argument("--playbook")
    new_parser.add_argument("--why")
    new_parser.add_argument("--lead", help="the CLI and model leading it, as provider:model, such as claude:opus")
    list_parser = subparsers.add_parser("list", help="list recent orchestrations; * marks the current one")
    list_parser.add_argument("--limit", type=int, default=10)
    list_parser.add_argument("--format", choices=["text", "json"], default="text")
    use_parser = subparsers.add_parser("use", help="make an orchestration folder the current one")
    use_parser.add_argument("folder", type=Path)
    note_parser = subparsers.add_parser(
        "note", help="record a change to the plan, such as a skipped phase or a switched playbook"
    )
    note_parser.add_argument("text")
    note_parser.add_argument("--kind", choices=list(NOTE_KINDS), default="change")
    note_parser.add_argument("--in", dest="into", type=Path, metavar="FOLDER")
    stop_parser = subparsers.add_parser("stop", help="stop the running waves of an orchestration")
    stop_parser.add_argument("folder", nargs="?", type=Path)
    clean_parser = subparsers.add_parser("clean", help="preview or delete old, completed orchestration folders and runs")
    clean_parser.add_argument("--older-than", type=float, default=14, metavar="DAYS")
    clean_parser.add_argument("--yes", action="store_true", help="delete eligible folders")
    mode_parser = subparsers.add_parser(
        "mode", help="keep orchestration on for a project, with a goal, care level and the user's standing rules"
    )
    mode_parser.add_argument("action", choices=["on", "off", "show"])
    mode_parser.add_argument("--goal", choices=list(MODE_GOALS))
    mode_parser.add_argument("--care", choices=["normal", "careful"])
    mode_parser.add_argument("--rule", action="append", default=[], help="a standing instruction, in the user's words")
    mode_parser.add_argument("--clear-rules", action="store_true")
    mode_parser.add_argument("--cwd", type=Path, default=Path("."))
    mode_parser.add_argument(
        "--everywhere", action="store_true", help="the default for every project; mode off still turns it off in one"
    )
    subparsers.add_parser("hook", help="print due passive checks or explicit mode reminders; never fails")
    spend_parser = subparsers.add_parser("spend", help="estimate lead and delegated Claude transcript spend at list price")
    spend_parser.add_argument("--transcript", type=Path)
    spend_parser.add_argument("--session")
    spend_parser.add_argument("--json", action="store_true")
    budget_parser = subparsers.add_parser(
        "budget", help="show or set the limits for every wave in an orchestration folder"
    )
    budget_parser.add_argument("folder", nargs="?", type=Path)
    budget_parser.add_argument("--max-calls", type=int)
    budget_parser.add_argument("--max-reported-cost-usd", type=float)
    budget_parser.add_argument("--max-reported-tokens", type=int)
    budget_parser.add_argument("--clear", action="store_true", help="remove the orchestration budget")
    mark_parser = subparsers.add_parser(
        "mark", help="record whether a worker's result was used, so the report shows what the spend bought"
    )
    mark_parser.add_argument("target", nargs="+", metavar="[FOLDER] WORKER MARK")
    mark_parser.add_argument("--why")
    policy_parser = subparsers.add_parser("policy", help="show or change skill-only preferences")
    policy_parser.add_argument("policy_action", choices=["show", "set", "reset"])
    policy_parser.add_argument("strategy", nargs="?", choices=list(STRATEGIES))
    policy_parser.add_argument("--file", type=Path)
    policy_parser.add_argument("--backend", choices=["auto", "skill", "mcp"])
    policy_parser.add_argument("--provider-switch", choices=["ask", "automatic", "never"])
    policy_parser.add_argument("--provider-order", nargs="+", choices=list(BUILTIN_PROVIDERS))
    policy_parser.add_argument(
        "--conserve-providers", nargs="*", choices=list(BUILTIN_PROVIDERS)
    )
    policy_parser.add_argument("--max-workers", type=int)
    policy_parser.add_argument("--max-concurrent", type=int)
    policy_parser.add_argument("--max-calls", type=int)
    policy_parser.add_argument("--max-wall-seconds", type=int)
    policy_parser.add_argument("--max-estimated-prompt-tokens", type=int)
    policy_parser.add_argument("--max-reported-cost-usd", type=float)
    policy_parser.add_argument("--max-reported-tokens", type=int)
    policy_parser.add_argument("--cheap-model", nargs="*", metavar="PROVIDER=MODEL")
    policy_parser.add_argument("--cheap-effort", nargs="*", metavar="PROVIDER=EFFORT")
    policy_parser.add_argument("--strong-model", nargs="*", metavar="PROVIDER=MODEL")
    args = parser.parse_args(argv)

    try:
        if args.command == "strategies":
            print(json.dumps(strategies_payload(), indent=2))
            return 0
        if args.command == "playbook":
            policy_path = (args.policy or default_policy_path()).expanduser().resolve()
            if (args.init or args.path) and (args.id or args.pick or args.json):
                raise PlanError("--init and --path cannot be combined with an id, --pick or --json")
            if args.init:
                print(str(init_playbooks(policy_path, args.force)))
                return 0
            path = effective_playbooks_path(policy_path)
            if args.path:
                print(str(path))
                return 0
            print(playbook_output(policy_path, args.id, args.pick, args.json))
            return 0
        if args.command == "editor":
            policy_path = (args.policy or default_policy_path()).expanduser().resolve()
            payload = write_editor(policy_path, args.out)
            payload["opened"] = not args.no_open and open_page(Path(payload["path"]))
            print(json.dumps(payload, indent=2, ensure_ascii=False))
            return 0
        if args.command == "probe":
            providers = args.providers or list(BUILTIN_PROVIDERS)
            print(json.dumps([probe_provider(provider) for provider in providers], indent=2))
            return 0
        if args.command in ("usage", "models"):
            policy_path = (args.policy or default_policy_path()).expanduser().resolve()
            if args.command == "usage" and args.refresh_claude and probe_claude_quota(policy_path) is None:
                print("warning: Claude printed no rate-limit event, so its quota stays unknown", file=sys.stderr)
            if args.command == "usage" and args.refresh_agy and probe_agy_quota(policy_path) is None:
                print("warning: Antigravity printed no quota buckets, so its quota stays unknown", file=sys.stderr)
            payload = usage_payload(policy_path) if args.command == "usage" else models_payload(policy_path)
            print(json.dumps(payload, indent=2, ensure_ascii=False))
            return 0
        if args.command == "doctor":
            policy_path = (args.policy or default_policy_path()).expanduser().resolve()
            print(json.dumps(doctor_payload(policy_path), indent=2, ensure_ascii=False))
            return 0
        if args.command == "report":
            runs, folder = report_target(args.runs)
            report = build_report(runs, folder)
            if args.format == "html":
                path = write_report_page(report, args.write or (folder or runs[-1]) / REPORT_PAGE_FILE)
                opened = not args.no_open and open_page(path)
                print(json.dumps({"path": str(path), "opened": opened}, indent=2))
                return 0
            if args.no_open:
                raise PlanError("--no-open only applies to --format html")
            if args.format == "json":
                text = json.dumps(report, indent=2, ensure_ascii=False) + "\n"
            else:
                text = render_markdown(report)
            if args.write:
                atomic_write_text(args.write.expanduser(), text)
            print(text, end="")
            return 0
        if args.command == "status":
            report = build_report(*report_target(args.runs))
            if args.format == "json":
                print(json.dumps(report, indent=2, ensure_ascii=False))
            else:
                print(render_status(report), end="")
                policy_path = (args.policy or default_policy_path()).expanduser().resolve()
                print("\n".join(usage_summary(usage_payload(policy_path, refresh=False))))
            return 0
        if args.command == "wait":
            print(json.dumps(wait_payload(args.folder, args.timeout), indent=2, ensure_ascii=False))
            return 0
        if args.command == "new":
            print(json.dumps(new_orchestration(args.title, args.playbook, args.why, args.lead), indent=2, ensure_ascii=False))
            return 0
        if args.command == "list":
            entries = list_payload(max(1, args.limit))
            if args.format == "json":
                print(json.dumps(entries, indent=2, ensure_ascii=False))
            else:
                print(render_list(entries), end="")
            return 0
        if args.command == "use":
            folder = args.folder.expanduser().resolve()
            if not folder.is_dir():
                raise PlanError(f"not an orchestration folder: {folder}")
            set_current(folder)
            print(json.dumps({"current": str(folder)}, indent=2))
            return 0
        if args.command == "note":
            print(json.dumps(add_note(resolve_folder(args.into), args.text, args.kind), indent=2, ensure_ascii=False))
            return 0
        if args.command == "mode":
            if args.action != "on" and (args.goal or args.care or args.rule or args.clear_rules):
                raise PlanError("--goal, --care and --rule go with mode on")
            payload = mode_payload(
                args.action, args.cwd, args.goal, args.care, args.rule, args.clear_rules, args.everywhere
            )
            print(json.dumps(payload, indent=2, ensure_ascii=False))
            return 0
        if args.command == "hook":
            try:
                print(hook_output(hook_stdin()), end="")
            except Exception:  # Even an unreadable stdin must leave the prompt unblocked.
                pass
            return 0
        if args.command == "spend":
            payload = spend_payload(args.transcript, args.session)
            print(json.dumps(payload, indent=2) if args.json else session_spend_text(payload), end="\n" if args.json else "")
            return 0
        if args.command == "stop":
            print(json.dumps(stop_payload(resolve_folder(args.folder)), indent=2))
            return 0
        if args.command == "clean":
            print(json.dumps(clean_payload(args.older_than, args.yes), indent=2))
            return 0
        if args.command == "budget":
            updates = {
                key: value
                for key, value in (
                    ("maxCalls", args.max_calls),
                    ("maxReportedCostUsd", args.max_reported_cost_usd),
                    ("maxReportedTokens", args.max_reported_tokens),
                )
                if value is not None
            }
            if args.clear and updates:
                raise PlanError("pass --clear or new limits, not both")
            print(json.dumps(budget_payload(resolve_folder(args.folder), updates, args.clear), indent=2))
            return 0
        if args.command == "mark":
            if len(args.target) not in (2, 3) or args.target[-1] not in MARKS:
                raise PlanError(f"usage: mark [FOLDER] WORKER {{{','.join(MARKS)}}}")
            folder = resolve_folder(Path(args.target[0]) if len(args.target) == 3 else None)
            entry = mark_payload(folder, args.target[-2], args.target[-1], args.why)
            print(json.dumps(entry, indent=2, ensure_ascii=False))
            return 0
        if args.command == "scaffold":
            policy_path = (getattr(args, "policy", None) or default_policy_path()).expanduser().resolve()
            adapters = tuple(playbook_settings(policy_path).get("adapters") or {})
            plan = scaffold_plan(args.strategy, args.workers, args.cwd, args.provider, adapters)
            if args.write:
                atomic_write_json(args.write, plan)
            print(json.dumps(plan, indent=2))
            return 0
        if args.command == "policy":
            policy_path = (args.file or default_policy_path()).expanduser().resolve()
            policy = update_policy(args, policy_path)
            print(json.dumps({"path": str(policy_path), "policy": policy}, indent=2))
            return 0
        if args.command == "validate":
            policy_path = (args.policy or default_policy_path()).expanduser().resolve()
            plan = validate_plan(
                read_json(args.plan),
                args.plan.resolve(),
                load_policy(policy_path),
                args.strategy,
                policy_path,
            )
            summary = {
                "valid": True,
                "strategy": plan["strategy"],
                "requestedStrategy": plan["requestedStrategy"],
                "maxConcurrent": plan["maxConcurrent"],
                "budget": plan["budget"],
                "policyPath": str(policy_path),
                "decisions": plan.get("decisions", []),
                "warnings": plan_warnings(plan),
                "workers": [
                    {
                        "id": worker["id"],
                        "provider": worker["provider"],
                        "requestedProvider": worker["requestedProvider"],
                        "adapter": worker.get("adapter"),
                        "mode": worker["mode"],
                        "verifyReadOnly": worker.get("verifyReadOnly", False),
                        "isolate": worker["isolate"],
                    }
                    for worker in plan["workers"]
                ],
            }
            print(json.dumps(summary, indent=2))
            return 0
        if args.command == "dry-run":
            policy_path = (args.policy or default_policy_path()).expanduser().resolve()
            plan = validate_plan(
                read_json(args.plan),
                args.plan.resolve(),
                load_policy(policy_path),
                args.strategy,
                policy_path,
            )
            preview = plan_payload(plan, args.plan.resolve(), policy_path)
            if args.write:
                atomic_write_json(args.write, preview)
            print(
                json.dumps(
                    preview,
                    indent=2,
                    ensure_ascii=False,
                )
            )
            return 0
        policy_path = (args.policy or default_policy_path()).expanduser().resolve()
        run_dir = args.run_dir
        if args.into:
            if run_dir is not None:
                raise PlanError("pass --run-dir or --in, not both")
            raw = read_json(args.plan)
            folder = resolve_folder(None if args.into == "current" else Path(args.into))
            run_dir = next_wave_dir(folder, raw.get("phase") if isinstance(raw, dict) else None)
        if args.detach:
            print(json.dumps(detach_run(args.plan, run_dir, policy_path, args.strategy, args.allow_low_quota)))
            return 0
        if args._background and sys.stdin.buffer.read(1) != b"1":
            raise PlanError("detached launcher exited before preparing the run")
        return run_batch(args.plan, run_dir, policy_path, args.strategy, args._background, args.allow_low_quota)
    except PlanError as error:
        print(f"error: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
