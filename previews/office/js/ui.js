// The HUD over the scene: agent roster, floating prompt bar, top bar and notices.
import { STATE_COLOR } from './office.js';

const STRINGS = {
  en: {
    loading: 'Loading the office…', loadFailed: 'The office could not load.',
    agents: (n) => (n === 1 ? '1 agent' : `${n} agents`),
    demo: 'Demo', live: 'Live', source: 'Read-only',
    empty: 'No agents yet. Type a task below to start one.', emptyLive: 'Waiting for agents…',
    newAgent: 'New agent', placeholderNew: 'Describe a task for a new agent…', placeholderTo: (n) => `Message ${n}…`,
    send: 'Send', mute: 'Mute', unmute: 'Unmute', roster: 'Agents', clearTarget: 'Send to a new agent instead',
    overflow: (n) => `${n} more agents do not fit in the office`,
    readOnly: 'This source is read-only: prompts are not delivered.',
    busy: 'That agent is still working. Wait for it or pick another.', limit: 'Too many agents running. Wait for one to finish.', sendFailed: 'The prompt could not be delivered.',
    sourceDown: 'Lost the agent source. Retrying…', sourceBack: 'Agent source is back.',
    state: { working: 'Working', thinking: 'Thinking', waiting: 'Waiting for you', idle: 'Idle', done: 'Done', error: 'Failed', off: 'Off' },
  },
  'pt-BR': {
    loading: 'Carregando o office…', loadFailed: 'Não foi possível carregar o office.',
    agents: (n) => (n === 1 ? '1 agente' : `${n} agentes`),
    demo: 'Demo', live: 'Ao vivo', source: 'Só leitura',
    empty: 'Nenhum agente ainda. Escreva uma tarefa abaixo pra começar.', emptyLive: 'Esperando agentes…',
    newAgent: 'Novo agente', placeholderNew: 'Descreva uma tarefa pra um novo agente…', placeholderTo: (n) => `Mensagem pra ${n}…`,
    send: 'Enviar', mute: 'Silenciar', unmute: 'Ativar som', roster: 'Agentes', clearTarget: 'Enviar pra um novo agente',
    overflow: (n) => `Mais ${n} agentes não cabem no office`,
    readOnly: 'Esta fonte é só leitura: os prompts não são entregues.',
    busy: 'Esse agente ainda está trabalhando. Espere ou escolha outro.', limit: 'Agentes demais rodando. Espere um terminar.', sendFailed: 'Não foi possível entregar o prompt.',
    sourceDown: 'A fonte dos agentes caiu. Tentando de novo…', sourceBack: 'A fonte dos agentes voltou.',
    state: { working: 'Trabalhando', thinking: 'Pensando', waiting: 'Esperando você', idle: 'Ocioso', done: 'Terminou', error: 'Falhou', off: 'Desligado' },
  },
};

const pickLang = (v) => (String(v || '').toLowerCase().startsWith('pt') ? 'pt-BR' : 'en');
const elapsed = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}:${String(s % 60).padStart(2, '0')}`;
};
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

export function createUI({ office, bridge, params = new URLSearchParams(location.search) }) {
  const $ = (id) => document.getElementById(id);
  const dom = { status: $('status'), count: $('count'), mode: $('mode'), mute: $('mute'), roster: $('roster'), list: $('roster-list'),
    rosterTitle: $('roster-title'), empty: $('empty'), form: $('prompt'), input: $('prompt-input'), target: $('prompt-target'),
    send: $('prompt-send'), notice: $('notice'), detail: $('detail') };
  let t = STRINGS[pickLang(params.get('lang') || navigator.language)];
  let agents = [], overflow = 0, noticeTimer = null;

  function notice(text) {
    dom.notice.textContent = text;
    dom.notice.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { dom.notice.hidden = true; }, 4200);
  }

  const selected = () => agents.find((a) => a.id === office.selectedId) || null;

  function renderPrompt() {
    const a = selected();
    dom.target.textContent = a ? a.name : t.newAgent;
    dom.target.classList.toggle('is-agent', !!a);
    dom.target.title = a ? t.clearTarget : '';
    dom.input.placeholder = a ? t.placeholderTo(a.name) : t.placeholderNew;
    dom.send.setAttribute('aria-label', t.send);
    dom.form.hidden = !bridge.canPrompt;
    // What the selected agent last said, so a delegated task can be read without leaving the office.
    dom.detail.hidden = !a || !a.note;
    if (a && a.note && dom.detail.textContent !== a.note) { dom.detail.textContent = a.note; dom.detail.scrollTop = dom.detail.scrollHeight; }
  }

  function renderRoster() {
    const now = Date.now();
    dom.count.textContent = t.agents(agents.length);
    dom.rosterTitle.textContent = `${t.roster} · ${agents.length}`;
    dom.mode.textContent = bridge.mode === 'host' || (bridge.mode === 'source' && bridge.canPrompt) ? t.live : bridge.mode === 'source' ? t.source : t.demo;
    dom.mode.dataset.mode = bridge.mode === 'source' && bridge.canPrompt ? 'host' : bridge.mode;
    dom.empty.textContent = bridge.canPrompt ? t.empty : t.emptyLive;
    dom.empty.hidden = agents.length > 0;
    dom.roster.hidden = agents.length === 0;
    const rows = agents.map((a) => {
      const row = el('li', 'agent' + (a.id === office.selectedId ? ' is-selected' : '') + (a.parentId ? ' is-sub' : ''));
      row.dataset.id = a.id;
      const dot = el('span', 'dot'); dot.style.background = STATE_COLOR[a.state];
      const main = el('span', 'agent-main');
      const head = el('span', 'agent-head');
      head.append(el('span', 'agent-name', a.name));
      if (a.provider) head.append(el('span', 'agent-provider', a.provider));
      main.append(head, el('span', 'agent-task', a.task || t.state[a.state]));
      const side = el('span', 'agent-side');
      side.append(el('span', 'agent-state', t.state[a.state]), el('span', 'agent-time', elapsed(now - a.startedAt)));
      row.append(dot, main, side);
      return row;
    });
    if (overflow > 0) rows.push(el('li', 'agent-overflow', t.overflow(overflow)));
    dom.list.replaceChildren(...rows);
  }

  function render() { renderRoster(); renderPrompt(); }

  dom.list.addEventListener('click', (e) => {
    const row = e.target.closest('.agent');
    if (row) office.select(row.dataset.id === office.selectedId ? null : row.dataset.id);
  });
  dom.list.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.agent');
    if (row) bridge.focus(row.dataset.id);
  });
  // The roster folds into its title; it starts folded when the page is narrow (a side panel iframe).
  const setCollapsed = (v) => { dom.roster.classList.toggle('is-collapsed', v); dom.rosterTitle.setAttribute('aria-expanded', String(!v)); };
  setCollapsed(window.innerWidth < 720);
  dom.rosterTitle.addEventListener('click', () => setCollapsed(!dom.roster.classList.contains('is-collapsed')));
  dom.target.addEventListener('click', () => { office.select(null); dom.input.focus(); });
  dom.form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = dom.input.value.trim();
    if (!text) return;
    bridge.prompt(text, selected()?.id ?? null);
    dom.input.value = '';
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement !== dom.input) { e.preventDefault(); dom.input.focus(); }
    else if (e.key === 'Escape') { if (document.activeElement === dom.input) dom.input.blur(); else office.select(null); }
  });

  // Browsers only allow audio after a gesture.
  const unlock = () => office.sound.unlock();
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });
  dom.mute.addEventListener('click', () => office.sound.setMuted(!office.sound.isMuted()));
  office.sound.onMuteChange((m) => {
    dom.mute.setAttribute('aria-pressed', String(m));
    dom.mute.setAttribute('aria-label', m ? t.unmute : t.mute);
    dom.mute.title = m ? t.unmute : t.mute;
  });

  office.on('select', (id) => { bridge.select(id); render(); });
  office.on('focus', (id) => bridge.focus(id));
  office.on('change', (c) => { overflow = c.overflow; renderRoster(); });
  bridge.on('agents', (list) => { agents = list; office.sync(list); render(); });
  bridge.on('mode', renderPrompt);
  bridge.on('mode', render);
  bridge.on('select', (id) => office.select(id));
  bridge.on('notice', (n) => notice(t[n.key] || n.key));
  bridge.on('config', (c) => {
    if (c.lang) t = STRINGS[pickLang(c.lang)];
    if (typeof c.muted === 'boolean') office.sound.setMuted(c.muted);
    if (c.theme && typeof c.theme === 'object') {
      for (const [k, v] of Object.entries(c.theme)) if (/^[a-z-]+$/.test(k)) document.documentElement.style.setProperty(`--office-${k}`, String(v));
      if (c.theme.bg) office.setBackground(c.theme.bg);
    }
    render();
  });

  setInterval(() => { if (!document.hidden && agents.length) renderRoster(); }, 1000);
  dom.status.hidden = true;
  document.body.classList.add('is-ready');
  render();
  return { notice, strings: () => t };
}

export const loadingText = (params = new URLSearchParams(location.search)) => STRINGS[pickLang(params.get('lang') || navigator.language)];
