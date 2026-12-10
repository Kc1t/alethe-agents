// Where agents come from. Three sources, picked in this order:
//   1. host   - a parent page (Alethe) talks to this iframe through postMessage.
//   2. source - `?source=<url>` is polled for JSON (an agent list or an orchestration state.json).
//   3. demo   - nothing is connected: prompts drive scripted agents so the page can be tried alone.
// The bridge keeps the agent list and hands a normalised copy to whoever listens.

export const PROTOCOL_VERSION = 1;
const STATES = new Set(['working', 'thinking', 'waiting', 'idle', 'done', 'error', 'off']);
const POLL_MS = 2000;
const THINKING_AFTER_IDLE_S = 20; // a running worker that has printed nothing for this long reads as thinking

export function normalize(raw, now = Date.now()) {
  if (!raw || raw.id == null) return null;
  const id = String(raw.id);
  return {
    id,
    name: String(raw.name ?? id).slice(0, 40),
    provider: raw.provider ? String(raw.provider).slice(0, 24) : '',
    state: STATES.has(raw.state) ? raw.state : 'idle',
    task: raw.task ? String(raw.task).slice(0, 400) : '',
    startedAt: Number.isFinite(raw.startedAt) ? raw.startedAt : now,
    parentId: raw.parentId != null ? String(raw.parentId) : null,
    note: raw.note ? String(raw.note).slice(-1500) : '',
  };
}

const WORKER_STATE = { queued: 'idle', running: 'working', succeeded: 'done', failed: 'error', skipped: 'off', interrupted: 'waiting' };

// An orchestration `state.json` (alethe-orchestrate skill): one room for the run, one per worker.
export function fromOrchestration(json) {
  const workers = Array.isArray(json.workers) ? json.workers : Object.entries(json.workers || {}).map(([id, w]) => ({ id, ...w }));
  const started = Date.parse(json.startedAt || json.createdAt || '') || undefined;
  const leadId = String(json.id || json.name || 'orchestration');
  const list = [{
    id: leadId, name: json.name || json.phase || 'orchestrator', provider: 'orchestrator',
    state: json.status === 'running' ? 'working' : WORKER_STATE[json.status] || 'done',
    task: json.goal || json.title || '', startedAt: started,
  }];
  for (const w of workers) {
    let state = WORKER_STATE[w.status] || 'idle';
    if (state === 'working' && (w.idleSeconds ?? 0) >= THINKING_AFTER_IDLE_S) state = 'thinking';
    list.push({
      id: `${leadId}/${w.id}`, name: w.name || w.id, provider: w.provider || '', state,
      task: w.task || w.title || w.failureKind || '', startedAt: Date.parse(w.startedAt || '') || started,
    });
  }
  return list;
}

export function createBridge({ params = new URLSearchParams(location.search) } = {}) {
  const agents = new Map();
  const listeners = { agents: new Set(), config: new Set(), mode: new Set(), select: new Set(), notice: new Set() };
  const emit = (name, payload) => listeners[name].forEach((f) => f(payload));
  const publish = () => emit('agents', [...agents.values()]);
  const embedded = window.parent !== window;
  const pinnedOrigin = params.get('origin');
  const sourceUrl = params.get('source');
  // Same-origin endpoint that accepts prompts (see server.mjs). Other origins are ignored.
  const promptUrl = (() => {
    const raw = params.get('prompt');
    try { return raw && new URL(raw, location.href).origin === location.origin ? raw : null; } catch { return null; }
  })();
  let mode = 'demo';

  function setMode(next) {
    if (mode === next) return;
    if (mode === 'demo') demo.stop();
    mode = next;
    emit('mode', mode);
  }

  function replaceAll(list) {
    const now = Date.now();
    const next = new Map();
    for (const raw of list) {
      const a = normalize(raw, now);
      if (!a) continue;
      // Keep the first time we saw an agent when the source gives no start time.
      if (!Number.isFinite(raw.startedAt) && agents.has(a.id)) a.startedAt = agents.get(a.id).startedAt;
      next.set(a.id, a);
    }
    agents.clear();
    for (const [id, a] of next) agents.set(id, a);
    publish();
  }

  function patch(raw) {
    if (!raw || raw.id == null) return;
    const id = String(raw.id);
    if (raw.remove) { agents.delete(id); publish(); return; }
    const merged = normalize({ ...(agents.get(id) || {}), ...raw });
    if (merged) { agents.set(id, merged); publish(); }
  }

  // ---- 1. host (postMessage) ----
  const post = (type, payload) => {
    if (embedded) window.parent.postMessage({ type, ...payload }, pinnedOrigin || '*');
  };
  window.addEventListener('message', (e) => {
    if (!embedded || e.source !== window.parent) return;
    if (pinnedOrigin && e.origin !== pinnedOrigin) return;
    const m = e.data;
    if (!m || typeof m.type !== 'string' || !m.type.startsWith('office:')) return;
    if (m.type === 'office:sync' && Array.isArray(m.agents)) { setMode('host'); replaceAll(m.agents); }
    else if (m.type === 'office:event') { setMode('host'); patch(m); }
    else if (m.type === 'office:config') emit('config', m);
    else if (m.type === 'office:select') emit('select', m.id != null ? String(m.id) : null);
  });

  // ---- 2. source (polling) ----
  let pollTimer = null, pollFailed = false;
  async function poll() {
    try {
      const res = await fetch(sourceUrl, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      replaceAll(Array.isArray(json) ? json : Array.isArray(json.agents) ? json.agents : fromOrchestration(json));
      if (pollFailed) { pollFailed = false; emit('notice', { key: 'sourceBack' }); }
    } catch (err) {
      if (!pollFailed) { pollFailed = true; emit('notice', { key: 'sourceDown', detail: String(err.message || err) }); }
    }
    if (!document.hidden) pollTimer = setTimeout(poll, POLL_MS);
  }
  document.addEventListener('visibilitychange', () => {
    if (mode === 'source' && !document.hidden) { clearTimeout(pollTimer); poll(); }
  });

  // ---- 3. demo (scripted agents) ----
  const demo = (() => {
    const timers = new Set();
    const providers = ['claude', 'codex', 'gemini'];
    let seq = 0;
    const later = (ms, f) => { const t = setTimeout(() => { timers.delete(t); if (mode === 'demo') f(); }, ms); timers.add(t); };
    function run(id, text) {
      patch({ id, state: 'thinking', task: text, startedAt: Date.now() });
      later(1800, () => {
        patch({ id, state: 'working' });
        const helpers = text.length > 40 ? 2 : text.length > 16 ? 1 : 0;
        for (let i = 0; i < helpers; i++) {
          const sid = `${id}/sub-${++seq}`;
          later(900 + i * 700, () => patch({ id: sid, name: `sub-${seq}`, parentId: id, state: 'working', task: text }));
          later(5200 + i * 900, () => patch({ id: sid, remove: true }));
        }
        later(7500 + Math.random() * 3000, () => patch({ id, state: 'done' }));
      });
    }
    return {
      prompt(text, targetId) {
        if (targetId && agents.has(targetId)) return run(targetId, text);
        const n = ++seq;
        const id = `demo-${n}`;
        patch({ id, name: `agent-${n}`, provider: providers[(n - 1) % providers.length] });
        run(id, text);
      },
      seed() {
        ['Review the open pull request', 'Write tests for the parser', 'Update the changelog'].forEach((t, i) => later(400 + i * 900, () => demo.prompt(t)));
      },
      stop() { timers.forEach(clearTimeout); timers.clear(); agents.clear(); },
    };
  })();

  return {
    on: (name, f) => { listeners[name].add(f); return () => listeners[name].delete(f); },
    get mode() { return mode; },
    get agents() { return [...agents.values()]; },
    get canPrompt() { return mode !== 'source' || !!promptUrl; },
    start() {
      if (sourceUrl) { setMode('source'); poll(); }
      else if (params.get('demo') === '1') demo.seed();
      post('office:ready', { version: PROTOCOL_VERSION, states: [...STATES] });
      emit('mode', mode);
    },
    // A prompt typed in the floating bar. `targetId` is the selected agent, or null for a new one.
    prompt(text, targetId) {
      if (mode === 'host') post('office:prompt', { text, target: targetId });
      else if (mode === 'demo') demo.prompt(text, targetId);
      else if (promptUrl) {
        fetch(promptUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, target: targetId }) })
          .then(async (res) => {
            if (res.ok) { clearTimeout(pollTimer); poll(); return; }
            const body = await res.json().catch(() => ({}));
            emit('notice', { key: body.error === 'busy' ? 'busy' : body.error === 'limit' ? 'limit' : 'sendFailed' });
          })
          .catch(() => emit('notice', { key: 'sendFailed' }));
      }
      else emit('notice', { key: 'readOnly' });
    },
    select(id) { if (mode === 'host') post('office:select', { id }); },
    focus(id) { if (mode === 'host') post('office:focus', { id }); },
  };
}
