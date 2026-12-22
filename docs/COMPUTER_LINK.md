# Workspace control and linked computers: shared contract

Implemented twice: the Mac app (Swift) and the Windows/Linux app (Tauri). Both must interoperate, so
names, JSON shapes, crypto and limits below are fixed. If something here cannot work, stop and say so
instead of changing it on one side.

## 1. Tools (MCP, given to planners)

Listed and callable only while the setting "Let agents control your projects and terminals" is on
(off by default). The caller must be an agent in an Alethe terminal or chat (a planner id).

Every tool below except `alethe_computers` takes an optional `computer` (id or name of a linked
computer). Absent, or this computer's own name/`"this"`: it runs here. Present: the call is forwarded
(section 3), and the answer gains `"computer": "<name>"`.

| tool | arguments | result |
|---|---|---|
| `alethe_computers` | none | `{computers:[{computer:"this",name,platform},{computer:id,name,platform,online,allowsControl?}]}` |
| `alethe_terminals` | `project?` | `{projects:[{projectId,name,folder,description?,describedAt?,grids?:[{gridId,name,description?,describedAt?}],terminals:[T]}]}` |
| `alethe_open_project` | `folder`, `name?`, `description?`, `create?` | `{projectId,created}`. `create:true` makes the folder when it does not exist |
| `alethe_open_grid` | `project`, `name`, `description?` | `{projectId,gridId,created}`. Existing name (case-insensitive) returns it with `created:false` |
| `alethe_describe` | `project`, `grid?`, `description` | `{projectId,gridId?,description?,describedAt?}`. Empty text clears it. 2000 characters at most |
| `alethe_open_terminal` | `project`, `grid?`, `agent?`, `message?`, `title?`, `model?` | `{terminalId,projectId,next}` |
| `alethe_prompt_terminal` | `terminalId`, `message` | `{terminalId,resumed,started,next}` |
| `alethe_read_terminal` | `terminalId`, `messages?`, `wait?`, `timeoutMs?` | `{terminal:T,messages?:[{role,text}],screen?,note}` |
| `alethe_suspend_terminals` | `oldest?`+`idleMinutes?` or `terminalIds?` | `{suspended:[...],freedMB,skipped:[{terminalId,title,reason}]}` |
| `alethe_resume_terminal` | `terminalId` | `T` |
| `alethe_list_folder` | `folder?` (home when absent) | `{folder,entries:[{name,kind:"folder"|"file",bytes?}],truncated?}` |
| `alethe_create_folder` | `folder` | `{folder,created}` |
| `alethe_read_file` | `file`, `line?` (1-based), `lines?` | `{file,text,line,totalLines,nextLine?}` |

`T` = `{terminalId,title,agent,state,activity?,quietSeconds?,memoryMB?,onScreen?,liveWorkers?,firstMessagePending?,gridId?,you?}`;
`state` in running, suspended, stopped, exited, failed; `activity` in starting, idle, working, needs_input, done.
`describedAt` is ISO 8601 UTC. `project` accepts id, name or folder; `grid` accepts id or name.

Folder rules (these run on the computer that owns the disk):
- Paths are absolute or start with `~`. Names starting with `.` are never listed. Folders first, then
  files, each by name; 300 entries at most, then `truncated:true`.
- `alethe_read_file` reads only inside the folder of a project open in Alethe, checked on the resolved
  real path (symlinks followed). UTF-8 text, 2 MB at most. 400 lines by default, 2000 at most, 200 KB
  of text at most per call. Refused by name, case-insensitive: `.env*`, `*.pem`, `*.key`, `*.p12`,
  `*.pfx`, `id_rsa*`, `id_ed25519*`, `id_ecdsa*`, `.npmrc`, `.netrc`, `.git-credentials`, and anything
  below a `.ssh`, `.aws` or `.gnupg` folder.
- `alethe_create_folder` (and `create:true`) only below the home folder, inside a project's folder, or
  beside one (same parent). No component of the new part may start with `.`.

Safety rules for terminals are the ones already in the Swift `WorkspaceControl*` files: refusals for
prompting, reasons not to suspend, 120 s grace after start, first message passed as a launch argument
after `--` for claude and codex.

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
- reply 200 `{"box"}`: `{"nonce":<same>,"result":{}}` or `{"nonce":<same>,"error":"text"}`
- Unknown id, or the box does not open: 401 `{"error"}`, counted as an auth failure.
- After opening, refused with an `error`: `from` differs from the link's `machineId` (this also stops a
  reflected request), `time` more than 120 s away, a `nonce` already seen in that window.
- The caller checks that the reply's `nonce` is the one it sent.
- `url`, here and in pair, is stored only when its host is the address the request came from.
- Rate: 120 calls a minute per link. Body 64 KB at most; reply 512 KB at most.
- Tools allowed: all in section 1 except `alethe_computers`, plus two internal ones that work with the
  toggle off: `hello` -> `{"name","platform","allowsControl"}`; `goodbye` -> `{}` and the link is
  removed on that side too (sent when the person removes a computer; best effort).
- Toggle off: `error` "that computer does not let linked computers control it: turn it on there, in
  Remote control settings". A `computer` argument in a forwarded call is refused: no relaying.
- On the receiving side the caller id is `computer:<linkId>`; it has no terminal of its own, so
  `agent` defaults to `claude`.

### Waiting
`alethe_read_terminal` with `wait` is never held open for long: the calling side sends `timeoutMs` of
at most 15000 and repeats, with a new nonce, while the returned `terminal.activity` is `working` or
`starting` and its own deadline has not passed. Every other call has a 40 s client timeout.

A failed connection says: "<name> did not answer: Alethe must be open there, with remote control on".

### Test vector
`secret` = `test-secret`, `purpose` = `call`, request, nonce = twelve bytes of 0x01, plaintext =
`{"hello":1}`. See `VECTOR.json` beside this file; both test suites must open that box and produce it.
