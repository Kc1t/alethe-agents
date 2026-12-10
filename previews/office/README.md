# Office preview

A standalone HTML page that draws agents as robots in a honeycomb of isometric rooms, with a
floating prompt bar and an agent roster. It has no build step and no network dependency: Alethe
is meant to embed it in an iframe and feed it through `postMessage`.

Status: preview. Nothing in the app loads it yet.

## Run it

Serve this folder with any static server (ES modules do not load from `file://`):

```
python3 -m http.server 4477 --bind 127.0.0.1
```

| URL | What it shows |
|---|---|
| `/index.html` | Demo mode: type a task, a scripted agent appears and works through it |
| `/index.html?demo=1` | Demo mode with three agents already started |
| `/host-demo.html` | A fake host embedding the office in an iframe (the Alethe contract) |
| `/index.html?source=./examples/orchestration-state.json` | Read-only view of an orchestration run |

Query parameters: `lang=en|pt-BR`, `q=high` (4096 shadow map, device pixel ratio up to 2, 60 fps;
the default is light: ratio 1.25, 2048 shadows, 30 fps), `origin=<host origin>` (only accept and
send messages for that origin), `source=<url>`, `demo=1`, `ambient=0` (turns off
the background music loop; the two effect sounds still play unless muted), `prompt=<path>` (same-origin
endpoint that receives prompts, used by `server.mjs`).

## Delegate for real (local bridge)

`server.mjs` serves this folder and starts one headless agent CLI per prompt, in the folder you give it:

```
node server.mjs --cwd ~/code/my-project        # then open http://127.0.0.1:4477/
```

- A prompt with no room selected starts a new agent (`claude -p`). Start it with `@codex ` to use `codex exec`.
- A prompt with a room selected continues that agent's session (`--resume`). A busy agent refuses it.
- The selected agent's last message shows above the prompt bar.
- At most six agents run at once. `POST /api/stop` and `/api/remove` take `{ id }`; there is no button for them yet.
- Headless Claude runs with default permissions, so it can read and answer but edits and shell commands are
  denied. To let it edit: `OFFICE_CLAUDE_ARGS="--permission-mode acceptEdits" node server.mjs --cwd ...`.
- It binds to 127.0.0.1, checks the `Host` header and only accepts prompts whose `Origin` is itself.

## Agent shape

```js
{
  id: 's1',               // required, unique
  name: 'session-1',      // shown on the room sign and in the roster
  provider: 'claude',     // free text
  state: 'working',       // working | thinking | waiting | idle | done | error | off
  task: 'Fix the login',  // one line
  startedAt: 1731580000000, // ms; defaults to the first time the office saw the agent
  parentId: null          // set it to draw the agent as a subagent in the parent's room
}
```

Up to 19 rooms fit (centre plus two rings) and each room holds five subagents. A subagent whose
parent is unknown or full gets a room of its own. Agents beyond 19 rooms stay in the roster and
are counted in an "N more agents do not fit" row.

## iframe protocol (version 1)

Host to office:

| Message | Effect |
|---|---|
| `{ type: 'office:sync', agents: [...] }` | Replaces the whole list |
| `{ type: 'office:event', id, state?, task?, name?, remove? }` | Patches or removes one agent |
| `{ type: 'office:select', id }` | Selects an agent (`null` clears) |
| `{ type: 'office:config', lang?, muted?, theme? }` | `theme` keys map to `--office-<key>` CSS variables (`bg`, `surface`, `surface-sunken`, `border`, `text`, `text-muted`, `accent`, `accent-text`) |

Office to host:

| Message | When |
|---|---|
| `{ type: 'office:ready', version, states }` | The scene finished loading. Send the first `office:sync` after this |
| `{ type: 'office:prompt', text, target }` | The user sent the prompt bar. `target` is the selected agent id, or `null` for a new agent |
| `{ type: 'office:select', id }` | The user selected a room or a roster row |
| `{ type: 'office:focus', id }` | The user double-clicked an agent |

The office only accepts messages whose `source` is its parent window. The first `office:sync` or
`office:event` switches it from demo to live mode. Without `?origin=`, outgoing messages use `*`
as the target origin, so pass `origin` when embedding.

## Mapping Alethe onto it

Terminal sessions (plugin API 3): build the list from `context.terminals.sessions()`, update it on
`context.agents.onHook` and `onOutput`, and send `office:sync`. `office:prompt` writes to the
target session (or opens a new one), and `office:focus` calls `context.terminals.focus`. The state
mapping used by the earlier proof of concept is in `docs/poc-escritorio.md` on `poc/escritorio`.

Orchestration runs (alethe-orchestrate skill): CLI workers do not appear on the board, so the
office reads the run's `state.json` instead. `?source=` polls a URL every 2 s and accepts either
`{ agents: [...] }` or a `state.json`. Worker status maps as: `queued` to idle, `running` to
working (thinking after 20 s without output, from `idleSeconds`), `succeeded` to done, `failed` to
error, `skipped` to off, `interrupted` to waiting. This mode is read-only: the prompt bar is hidden.

## Files

- `js/office.js` scene, camera, room placement, selection. Takes a list, draws it.
- `js/bridge.js` agent sources (host, polling, demo) and the protocol.
- `js/ui.js` roster, prompt bar, strings (`en`, `pt-BR`).
- `js/room.js`, `js/agent.js`, `js/sound.js` room builder, robots and audio, ported from the
  original prototype. Their comments and internal pose names are still in Portuguese.
- `assets/` 11 meshopt GLB models (about 1.9 MB), 10 wall pictures, 3 MP3 sounds.
- `vendor/` three.js r170, GLTFLoader, meshopt decoder.

## Known gaps

- Strings live in `js/ui.js`, not in the app's i18n files, and there is no `zh-CN`.
- No changelog or `docs/MAC_PORT.md` entry yet: the page is not wired into the app.
- The camera keeps the honeycomb clear of the prompt bar but not of an expanded roster, which can
  cover the leftmost room.
- Tested only with software rendering (SwiftShader) at 900x560. Frame rate on a real GPU and the
  `q=high` mode are unmeasured.
- The `state.json` reader was tested against `examples/orchestration-state.json`, not a live run.
