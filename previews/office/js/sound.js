// Som da página: ambiente em loop + dois efeitos, com mudo.
// O navegador só libera áudio depois de um gesto do usuário, então tudo começa no primeiro clique ou tecla.
const asset = (path) => new URL('../assets/audio/' + path, import.meta.url).href;
const FILES = { ambiente: asset('ambiente.mp3'), cai: asset('quarto-cai.mp3'), terminou: asset('terminou.mp3') };
const LEVEL = { ambiente: 0.22, cai: 0.8, terminou: 0.7 };

let ctx = null, master = null, buffers = {}, ambient = null, loading = null;
let muted = false;
try { muted = localStorage.getItem('alethe-office-muted') === '1'; } catch { /* sem armazenamento: começa com som */ }
const listeners = new Set();

async function load() {
  const entries = await Promise.all(Object.entries(FILES).map(async ([k, url]) => {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(res.status);
      return [k, await ctx.decodeAudioData(await res.arrayBuffer())];
    } catch (e) { console.warn('Som indisponível:', url, e); return [k, null]; }
  }));
  buffers = Object.fromEntries(entries);
}

function startAmbient() {
  if (ambient || !buffers.ambiente) return;
  const g = ctx.createGain(); g.gain.value = LEVEL.ambiente; g.connect(master);
  ambient = ctx.createBufferSource();
  ambient.buffer = buffers.ambiente; ambient.loop = true;   // o arquivo já foi preparado para emendar sem corte
  ambient.connect(g); ambient.start();
}

// chamado em qualquer gesto: cria o contexto, carrega e liga o ambiente
export function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      ctx = new AC();
      master = ctx.createGain(); master.gain.value = muted ? 0 : 1; master.connect(ctx.destination);
      // Quiet lo-fi loop in the background; `?ambient=0` turns it off and leaves only the two effects.
      loading = load().then(() => { if (new URLSearchParams(location.search).get('ambient') !== '0') startAmbient(); });
    } catch (e) { console.warn('Áudio indisponível', e); ctx = null; return; }
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
}

export function play(name) {
  if (!ctx || muted || !buffers[name]) return;
  const g = ctx.createGain(); g.gain.value = LEVEL[name]; g.connect(master);
  const src = ctx.createBufferSource(); src.buffer = buffers[name];
  src.connect(g); src.start();
}

export function setMuted(v) {
  muted = !!v;
  try { localStorage.setItem('alethe-office-muted', muted ? '1' : '0'); } catch { /* ok */ }
  if (master) master.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.05);
  listeners.forEach((f) => f(muted));
}
export const isMuted = () => muted;
export const onMuteChange = (f) => { listeners.add(f); f(muted); };
export const debug = () => ({ ctx: ctx?.state ?? null, muted, loaded: Object.fromEntries(Object.entries(buffers).map(([k, b]) => [k, b ? +b.duration.toFixed(2) : null])), ambient: !!ambient, ready: loading });
