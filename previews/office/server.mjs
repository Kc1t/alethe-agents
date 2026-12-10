#!/usr/bin/env node
// Local bridge that makes the office preview really delegate: every prompt typed in the floating
// bar starts a headless agent CLI (Claude Code or Codex) in a project folder, and the office polls
// this server for the agents' state. No dependencies. Binds to 127.0.0.1 only.
//
//   node server.mjs --cwd ~/code/my-project [--port 4477]
//
// Extra CLI flags come from the environment, for example:
//   OFFICE_CLAUDE_ARGS="--permission-mode acceptEdits" node server.mjs --cwd ~/code/my-project
// Without them a headless Claude can read and answer but is denied edits and shell commands.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const PORT = Number(arg('port', 4477));
const ROOT = fileURLToPath(new URL('.', import.meta.url));
const CWD = resolve(String(arg('cwd', process.cwd())).replace(/^~(?=\/|$)/, homedir()));
const MAX_RUNNING = 6;
const THINKING_AFTER_MS = 20000;
const split = (s) => (s || '').split(/\s+/).filter(Boolean);

if (!existsSync(CWD) || !statSync(CWD).isDirectory()) { console.error(`Not a folder: ${CWD}`); process.exit(1); }

const PROVIDERS = {
  claude: {
    bin: process.env.OFFICE_CLAUDE_BIN || 'claude',
    args: (a, text) => ['-p', text, '--output-format', 'stream-json', '--verbose', ...(a.sessionId ? ['--resume', a.sessionId] : []), ...split(process.env.OFFICE_CLAUDE_ARGS)],
    // One JSON event per line.
    onLine(a, line) {
      let ev; try { ev = JSON.parse(line); } catch { return; }
      if (ev.session_id) a.sessionId = ev.session_id;
      if (ev.type === 'assistant') {
        for (const part of ev.message?.content || []) {
          if (part.type === 'text' && part.text.trim()) { a.note = part.text.trim(); a.state = 'thinking'; }
          else if (part.type === 'tool_use') { a.state = 'working'; a.activity = part.name; }
        }
      } else if (ev.type === 'result') {
        if (typeof ev.result === 'string' && ev.result.trim()) a.note = ev.result.trim();
        a.failed = !!ev.is_error;
      }
    },
  },
  codex: {
    bin: process.env.OFFICE_CODEX_BIN || 'codex',
    args: (a, text) => ['exec', ...split(process.env.OFFICE_CODEX_ARGS), text],
    onLine(a, line) { if (line.trim()) { a.tail = [...(a.tail || []), line].slice(-12); a.note = a.tail.join('\n'); a.state = 'working'; } },
  },
};

const agents = new Map();
let seq = 0;
const running = () => [...agents.values()].filter((a) => a.proc).length;

function run(a, text) {
  const p = PROVIDERS[a.provider];
  a.task = text; a.state = 'thinking'; a.note = ''; a.activity = ''; a.failed = false; a.tail = [];
  a.startedAt = Date.now(); a.lastOutputAt = Date.now();
  const proc = spawn(p.bin, p.args(a, text), { cwd: CWD, stdio: ['ignore', 'pipe', 'pipe'] });
  a.proc = proc;
  let buf = '', err = '';
  proc.stdout.on('data', (d) => {
    a.lastOutputAt = Date.now();
    buf += d;
    const lines = buf.split('\n'); buf = lines.pop();
    for (const line of lines) p.onLine(a, line);
  });
  proc.stderr.on('data', (d) => { err = (err + d).slice(-600); });
  proc.on('error', (e) => { a.proc = null; a.state = 'error'; a.note = `Could not start ${p.bin}: ${e.message}`; });
  proc.on('close', (code) => {
    if (buf) p.onLine(a, buf);
    a.proc = null; a.activity = '';
    if (a.stopped) { a.state = 'off'; return; }
    a.state = code === 0 && !a.failed ? 'done' : 'error';
    if (a.state === 'error' && !a.note) a.note = err.trim() || `Exited with code ${code}`;
  });
}

function prompt(text, targetId) {
  let provider = 'claude';
  const m = /^@(claude|codex)\s+/i.exec(text);
  if (m) { provider = m[1].toLowerCase(); text = text.slice(m[0].length); }
  if (!text.trim()) return { status: 400, error: 'Empty prompt' };
  const target = targetId ? agents.get(targetId) : null;
  if (target?.proc) return { status: 409, error: 'busy' };
  if (running() >= MAX_RUNNING) return { status: 429, error: 'limit' };
  const a = target || { id: `a${++seq}`, name: `${provider}-${seq}`, provider };
  agents.set(a.id, a);
  run(a, text.trim());
  return { status: 200, id: a.id };
}

const view = () => ({
  cwd: CWD,
  agents: [...agents.values()].map((a) => ({
    id: a.id, name: a.name, provider: a.provider, task: a.task, startedAt: a.startedAt, note: (a.note || '').slice(-1500),
    state: a.proc && a.state === 'working' && Date.now() - a.lastOutputAt > THINKING_AFTER_MS ? 'thinking' : a.state,
  })),
});

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.glb': 'model/gltf-binary', '.jpg': 'image/jpeg', '.png': 'image/png', '.mp3': 'audio/mpeg', '.md': 'text/plain; charset=utf-8' };
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };

createServer(async (req, res) => {
  // Only this machine's browser, on this page, may talk to the bridge: it starts processes.
  if (!HOSTS.has(req.headers.host)) return json(res, 403, { error: 'host' });
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith('/api/')) {
    if (req.method === 'GET' && url.pathname === '/api/agents') return json(res, 200, view());
    const origin = req.headers.origin;
    if (req.method !== 'POST' || !origin || !HOSTS.has(origin.replace(/^http:\/\//, '')) || !String(req.headers['content-type']).startsWith('application/json')) return json(res, 403, { error: 'forbidden' });
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > 20000) return json(res, 413, { error: 'too large' }); }
    let data; try { data = JSON.parse(body); } catch { return json(res, 400, { error: 'json' }); }
    if (url.pathname === '/api/prompt') { const r = prompt(String(data.text || ''), data.target ? String(data.target) : null); return json(res, r.status, r); }
    if (url.pathname === '/api/stop') { const a = agents.get(String(data.id)); if (a?.proc) { a.stopped = true; a.proc.kill('SIGTERM'); } return json(res, 200, { ok: true }); }
    if (url.pathname === '/api/remove') { const a = agents.get(String(data.id)); if (a?.proc) { a.stopped = true; a.proc.kill('SIGTERM'); } agents.delete(String(data.id)); return json(res, 200, { ok: true }); }
    return json(res, 404, { error: 'not found' });
  }
  if (url.pathname === '/') { res.writeHead(302, { location: '/index.html?source=/api/agents&prompt=/api/prompt' }); return res.end(); }
  const file = join(ROOT, normalize(decodeURIComponent(url.pathname)));
  if (!file.startsWith(ROOT)) return json(res, 403, { error: 'path' });
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(data);
  } catch { res.writeHead(404); res.end('Not found'); }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Office bridge: http://127.0.0.1:${PORT}/`);
  console.log(`Agents run in: ${CWD}`);
});

const stopAll = () => { for (const a of agents.values()) a.proc?.kill('SIGTERM'); process.exit(0); };
process.on('SIGINT', stopAll); process.on('SIGTERM', stopAll);
