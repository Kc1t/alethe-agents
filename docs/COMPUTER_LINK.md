# Workspace control and linked computers: shared contract

Implemented twice: the Mac app (Swift) and the Windows/Linux app (Tauri). Both must interoperate, so
names, JSON shapes, crypto and limits below are fixed. If something here cannot work, stop and say so
instead of changing it on one side.

## 1. Tools (MCP, given to planners)

Listed and callable only while the setting "Let agents control your projects and terminals" is on
(off by default). The caller must be an agent in an Alethe terminal or chat (a planner id).

Every tool below except `alethe_computers`, `alethe_wait` and `alethe_report` takes an optional `computer` (id or name of a linked
computer). Absent, or this computer's own name/`"this"`: it runs here. Present: the call is forwarded
(section 3), and the answer gains `"computer": "<name>"`.

| tool | arguments | result |
|---|---|---|
| `alethe_computers` | none | `{computers:[{computer:"this",name,platform},{computer:id,name,platform,online,allowsControl?,problem?}]}`. `problem`: what it said when it was reached and refused |
| `alethe_terminals` | `project?` | `{projects:[{projectId,name,folder,description?,describedAt?,grids?:[{gridId,name,description?,describedAt?}],terminals:[T]}]}` |
| `alethe_open_project` | `folder`, `name?`, `description?`, `create?` | `{projectId,created}`. `create:true` makes the folder when it does not exist. The home folder, one above it and a disk's root are refused unless they already are a project |
| `alethe_open_grid` | `project`, `name`, `description?` | `{projectId,gridId,created}`. Existing name (case-insensitive) returns it with `created:false` |
| `alethe_describe` | `project`, `grid?`, `description` | `{projectId,gridId?,description?,describedAt?}`. Empty text clears it. 2000 characters at most |
| `alethe_open_terminal` | `project`, `grid?`, `agent?`, `message?`, `title?`, `model?` | `{terminalId,projectId,next}` |
| `alethe_prompt_terminal` | `terminalId`, `message` | `{terminalId,resumed,started,next}` |
| `alethe_read_terminal` | `terminalId`, `messages?`, `wait?`, `timeoutMs?` | `{terminal:T,messages?:[{role,text}],screen?,note}` |
| `alethe_wait` | `terminalIds?`, `timeoutMs?` | `{news:[N],working:[{terminalId,computer?,report?}],note?}` (section 1.1) |
| `alethe_report` | `status`, `text` | `{status,next}` (section 1.1) |
| `alethe_suspend_terminals` | `oldest?`+`idleMinutes?` or `terminalIds?` | `{suspended:[...],freedMB,skipped:[{terminalId,title,reason}]}` |
| `alethe_resume_terminal` | `terminalId` | `T` |
| `alethe_list_folder` | `folder?` (home when absent) | `{folder,entries:[{name,kind:"folder"|"file",bytes?}],truncated?}` |
| `alethe_create_folder` | `folder` | `{folder,created}` |
| `alethe_read_file` | `file`, `line?` (1-based), `lines?` | `{file,text,line,totalLines,nextLine?}` |

`T` = `{terminalId,title,agent,state,activity?,quietSeconds?,memoryMB?,onScreen?,liveWorkers?,firstMessagePending?,backgroundCommand?,report?,gridId?,you?}`;
`state` in running, suspended, stopped, exited, failed; `activity` in starting, idle, working, needs_input, done.
`describedAt` is ISO 8601 UTC. `project` accepts id, name or folder; `grid` accepts id or name.

Folder rules (these run on the computer that owns the disk):
- Paths are absolute or start with `~`. Names starting with `.` are never listed. Folders first, then
  files, each by name; 300 entries at most, then `truncated:true`.
- `alethe_read_file` reads only inside the folder of a project open in Alethe, checked on the resolved
  real path (symlinks followed). UTF-8 text, 2 MB at most. 400 lines by default, 2000 at most, 200 KB
  of text at most per call. Refused by name, case-insensitive: `.env*`, `*.pem`, `*.key`, `*.p12`,
  `*.pfx`, `id_rsa*`, `id_ed25519*`, `id_ecdsa*`, `.npmrc`, `.netrc`, `.git-credentials`,
  `.credentials.json`, `auth.json` in a `.codex` folder, and anything below a `.ssh`, `.aws`, `.gnupg` or
  `com.kc1t.alethe*` folder.
- `alethe_create_folder` (and `create:true`) only below the home folder, inside a project's folder, or
  beside one (same parent). No component of the new part may start with `.`.

Safety rules for terminals are the ones already in the Swift `WorkspaceControl*` files: refusals for
prompting, reasons not to suspend, 120 s grace after start, first message passed as a launch argument
after `--` for claude and codex.

### 1.1 Following the agents a planner puts to work

Nobody polls: the app watches and tells. It works the same on one computer and across two.

**Follow.** `alethe_open_terminal` with a message and `alethe_prompt_terminal` make the calling computer
follow that terminal for that planner (kept in memory, one per planner and terminal; a new message
replaces it and clears the terminal's report). `alethe_wait` with the id of another agent on this
computer follows it too. A follow ends when its news is read.

**Report.** `alethe_report` stores, for the calling terminal, `{status,text,at}`: `status` in working,
done, question, blocked; `text` 2000 characters at most; `at` ISO 8601. It shows in `T.report`. Only
an agent in a terminal of that computer can call it.

**Outcome** of a terminal, decided on the computer that has it:
- waiting for a question or permission: `needs_person`, at once;
- not running: `stopped`, at once; terminal gone: `closed`, at once;
- working or starting: none yet;
- started with a message it has not begun on (it stopped at a screen such as the folder trust question):
  `needs_person`, once calm for 3 s;
- otherwise, once calm for 3 s: the report's status when it is done, question or blocked; without one,
  `turn_over`. Without a report, an agent whose terminal still runs a background command, has live
  workers, or follows other agents counts as working until its terminal has been quiet for 10 minutes.
- A follow whose agent has not been seen working yet waits up to 2 minutes before calm counts.
- `needs_person` is told once; the follow stays and tells the end later.
- A question on screen gives `needs_input` even while the terminal prints: Claude blinks a dot next to its
  permission question. A screen that keeps changing is read again at most every 5 s.
- `alethe_report` is allowed in the settings each app gives to Claude, so a report never waits for the person.
- `turn_over` also needs a terminal that printed nothing for 5 s (`quietSeconds`; absent counts as quiet),
  because an agent can start again by itself. After 10 minutes of calm it counts even while printing.
- Reading with `wait` ends the follow only when the turn is over for good: not with `needs_input`,
  `firstMessagePending`, `backgroundCommand`, `liveWorkers` or a `quietSeconds` under 5.
- A wait the planner gave up on (`notifications/cancelled`, or its connection closed) takes no news: they
  are told later.

The longest wait a planner may ask for is each app's own limit (macOS 600000 ms, Windows/Linux 40000 ms), and
each app says its own in the tool's description. Calls between computers always use 15000 ms.

`N` = `{terminalId,outcome,project?,terminal?:T,lastMessage?:{role,text},computer?}`; `lastMessage` only
with `turn_over`.

**Notice.** When there is news and the planner is running, with its turn over for 3 s, asked nothing,
and nobody is typing there (no unsent text, no key in the last 5 s), the app types one message into its
terminal. It names only project, terminal id, computer and outcome, never text another agent wrote
(names cut to one line of 60 characters), and asks it to call `alethe_wait`. Told once per news; 20
notices an hour per planner at most, the rest wait. A planner that is not running is never started.

**Signature.** Messages sent with the two sending tools end with a line saying they came through Alethe
from an agent on the person's behalf, and asking for `alethe_report` before the turn ends. The line
always opens with a blank line and `[Sent through Alethe by `; conversation titles leave it out.

**Linked computers.** The calling side keeps the follows and calls `alethe_wait` on the other one with
`terminalIds` (required there) and `timeoutMs` 15000, one call at a time per computer, while some
follow there has no news. The answering side keeps no state: it answers as soon as one of the
terminals has an outcome, or lists all in `working` at the timeout. An answer with nothing new
(a `needs_person` already told) pauses 15 s; a failure, 30 s; failing for 10 minutes, and at least 5 times
in a row so that time asleep does not count, gives `unreachable`. The answering side holds an outcome back
while another of the terminals is within its 3 s of calm, or one that waits for the person would hide the
end of the others every time.

## 2. Identity and storage

- `computers.json` in the app's data folder, permissions 0600 where the system has them:
  `{"machineId":"<32 url-safe random chars>","computers":[{"id","name","platform","url","secret","linkedAt","machineId"}]}`
- `platform`: `macos`, `windows` or `linux`. `name`: the computer's name, 48 characters at most.
- At most 8 linked computers. They do not count against the phone device limit, do not expire, and
  survive "off" and restarts. Removing one is the only way to end the link. "Disconnect all" for
  phones does not touch them.
- While at least one computer is linked, the 4 h idle auto-off of remote control does not apply.
- With the toggle on and at least one computer linked, remote control turns on by itself when the app
  starts; otherwise a restart would silently end the link.
- The listeners follow the computer: when the address they are on is no longer its own, or they started on
  127.0.0.1 before the network was up, they start again on the new one, within a minute. If they cannot,
  and a computer is linked, the app tries again after 5 s, 15 s, 60 s and then every 5 minutes.
- While remote control is on, each app says `hello` to its linked computers when its own address becomes
  known or changes, and once a minute after that. That is how the other side learns a new address after a
  restart or a change of network.
- Never log a secret, a pairing token or a box.

Settings, on the remote control page:
- Toggle "Let linked computers control this Alethe", **off by default**. It is separate from read-only
  mode, which is about phones; say so in its detail text.
- List of linked computers with a Remove button; a field to paste a link from the other computer and a
  Connect button. The link is the existing pairing link (`http://host:port/?pair=TOKEN`), so the
  computer being linked must have remote control on and its pairing window open.
- Linking is done only by the person here. **No agent tool links or removes a computer.**

## 3. Wire

Carried by the existing remote control HTTP server. Traffic is encrypted because the server is plain
HTTP and a call can start an agent.

- `key(secret, purpose)` = HKDF-SHA256, input = UTF-8 of `secret`, no salt (empty), info = UTF-8 of
  `alethe-link/1 <purpose>`, 32 bytes. `purpose` is `pair` or `call`.
- `box` = standard base64 (padded) of `nonce(12) || ciphertext || tag(16)`, ChaCha20-Poly1305,
  random nonce, associated data = UTF-8 of `alethe-link/1 <purpose> request` or `... reply`.
- Plaintext is a UTF-8 JSON object.

### `POST /api/computers/pair` (no bearer)
Body `{"box"}`, `secret` = the pairing token from the link, `purpose` = `pair`.
- request: `{"from":machineId,"name","platform","url":string|null}`; `url` = the caller's own
  `http://host:port` when its server is on.
- reply 200 `{"box"}`: `{"id":linkId,"secret":<43 url-safe random chars>,"computer":{"machineId","name","platform","url"}}`
- Window closed, or the box does not open: 401 `{"error"}`, counted as an auth failure.
- Success closes the pairing window. A computer already linked with the same `machineId` is replaced.
  Linking to yourself (`from` equals your own machineId) is refused. Limit reached: 409 `{"error"}`.
- Both sides store the link under the same `id` and `secret`, so either can call the other.

### `POST /api/computers/call` (no bearer)
Body `{"id":linkId,"box"}`, `secret` = the link's secret, `purpose` = `call`.
- request: `{"from":machineId,"url":string|null,"time":<unix ms>,"nonce":<random>,"tool":name,"arguments":{}}`
- A call that changes something (`alethe_open_project`, `alethe_open_grid`, `alethe_describe`,
  `alethe_create_folder`, `alethe_open_terminal`, `alethe_prompt_terminal`, `alethe_suspend_terminals`,
  `alethe_resume_terminal`) also carries `"request":<24 random characters>`, the same in every try. The
  receiver keeps what each request of each link answered, errors included, for 5 minutes: sent again, it
  gets that answer, or waits for it while the first is still running. It never runs twice. 128
  characters at most.
- reply 200 `{"box"}`: `{"nonce":<same>,"result":{}}` or `{"nonce":<same>,"error":"text"}`
- Unknown id, or the box does not open: 401 `{"error"}`, counted as an auth failure.
- After opening, refused with an `error`: `from` differs from the link's `machineId` (this also stops a
  reflected request), `time` more than 120 s away, a `nonce` already seen in that window.
- The caller checks that the reply's `nonce` is the one it sent.
- `url`, here and in pair, is stored only when its host is the address the request came from.
- Rate: 120 calls a minute per link. Body 64 KB at most; reply 512 KB at most.
- Tools allowed: all in section 1 except `alethe_computers` and `alethe_report`, plus two internal ones that work with the
  toggle off: `hello` -> `{"name","platform","allowsControl"}`; `goodbye` -> `{}` and the link is
  removed on that side too (sent when the person removes a computer; best effort).
- Toggle off: `error` "that computer does not let linked computers control it: turn it on there, in
  Remote control settings". A `computer` argument in a forwarded call is refused: no relaying.
- On the receiving side the caller id is `computer:<linkId>`; it has no terminal of its own, so
  `agent` defaults to `claude`.

### Waiting
`alethe_read_terminal` with `wait` is never held open for long: the calling side sends `timeoutMs` of
at most 15000 and repeats, with a new nonce, while the returned `terminal.activity` is `working` or
`starting` and its own deadline has not passed. Every other call has 40 s, in tries of at most 20 s with
1 s between them, each with a new nonce and time.

A connection that fails before anything was sent is not tried again, and says: "<name> did not answer:
Alethe must be open there, with remote control on". When the call may have arrived and its answer never
came, one that changes something says: "<name> did not answer in time, so it may have run: check with
alethe_terminals or alethe_read_terminal there before sending it again".

### Test vector
`secret` = `test-secret`, `purpose` = `call`, request, nonce = twelve bytes of 0x01, plaintext =
`{"hello":1}`. See `VECTOR.json` beside this file; both test suites must open that box and produce it.
