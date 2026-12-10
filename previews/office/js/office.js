// The 3D office: one cube room per agent, packed as a honeycomb under an isometric camera.
// This module owns the scene only. It knows nothing about where agents come from (see bridge.js)
// or about the HUD (see ui.js): it takes a list of agents and draws it.
import * as THREE from 'three';
import { loadAssets, createRoom, CUBE, PALETTES, FIRST_ART, NEW_ART, CENTER_LAYOUT, LAYOUTS, FLOOR_TINTS, RUG_TINTS } from './room.js';
import { createAgent, createSub, STATES as BOT_STATES, SUB_SLOTS } from './agent.js';
import * as sound from './sound.js';

export const MAX_ROOMS = 19; // centre plus two rings

// Public state names -> the poses the robot module knows.
const POSE = { working: 'trabalhando', thinking: 'pensando', waiting: 'esperando', idle: 'ocioso', done: 'terminou', error: 'esperando', off: 'ocioso' };
export const STATES = ['working', 'thinking', 'waiting', 'idle', 'done', 'error', 'off'];
export const STATE_COLOR = {
  working: BOT_STATES.trabalhando.color, thinking: BOT_STATES.pensando.color, waiting: BOT_STATES.esperando.color,
  idle: BOT_STATES.ocioso.color, done: BOT_STATES.terminou.color, error: '#e2574c', off: '#8a7568',
};

const HEX_DIRS = [[1, -1, 0], [1, 0, -1], [0, 1, -1], [-1, 1, 0], [-1, 0, 1], [0, -1, 1]];
// n-th cell of the spiral: centre, then ring 1, ring 2...
function spiral(n) {
  if (n === 0) return [0, 0, 0];
  let ring = 1, first = 1;
  while (n >= first + 6 * ring) { first += 6 * ring; ring++; }
  let i = n - first;
  let c = HEX_DIRS[4].map((v) => v * ring);
  for (let side = 0; side < 6; side++) {
    const steps = Math.min(i, ring);
    c = c.map((v, k) => v + HEX_DIRS[side][k] * steps);
    i -= steps;
    if (i === 0) break;
  }
  return c;
}

const easeOutBack = (x) => 1 + 2.2 * Math.pow(x - 1, 3) + 1.2 * Math.pow(x - 1, 2);

export async function createOffice({ canvas, stage, quality = 'light' }) {
  const high = quality === 'high';
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
  // Light by default: this page is meant to sit in an iframe next to terminals, not to own the GPU.
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, high ? 2 : 1.25));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = high ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false; // refreshed only while something moves

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(getComputedStyle(document.documentElement).getPropertyValue('--office-bg').trim() || '#101f3f');

  // True isometric orthographic camera, looking along (-1,-1,-1).
  const VIEW_DIR = new THREE.Vector3(1, 1, 1).normalize();
  const CAM_RIGHT = new THREE.Vector3(1, 0, -1).normalize();
  const CAM_UP = new THREE.Vector3(-1, 2, -1).normalize();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  const HEX_HALF_W = CUBE / Math.SQRT2, HEX_HALF_H = 2 * CUBE / Math.sqrt(6);
  // `pad` keeps the honeycomb clear of the floating HUD (fractions of the viewport height/width).
  const view = { cx: 0, cy: 0, halfH: HEX_HALF_H * 1.12, aspect: 1, padBottom: 0.2, padTop: 0.06 };

  function resize() {
    const w = stage.clientWidth || 1, h = stage.clientHeight || 1;
    renderer.setSize(w, h, false);
    view.aspect = w / h;
    dirty = 4;
  }

  scene.add(new THREE.HemisphereLight(0xfff8ef, 0xa08c7c, 1.35));
  // All three components positive: every cube lies on the plane x+y+z=0, so no room shadows another.
  const SUN_DIR = new THREE.Vector3(6.5, 9, 4.5).normalize();
  const sun = new THREE.DirectionalLight(0xffe8d0, 2.1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(high ? 4096 : 2048, high ? 4096 : 2048);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.025;
  sun.shadow.radius = 4;
  scene.add(sun, sun.target);

  await Promise.race([document.fonts.load('900 64px Nunito'), new Promise((r) => setTimeout(r, 1500))]).catch(() => {});
  await loadAssets();

  const rooms = new Map();   // id -> entry with its own room
  const subs = new Map();    // id -> { parent, sub } for agents drawn inside a parent's room
  const leaving = [];
  const listeners = { select: new Set(), focus: new Set(), change: new Set() };
  const emit = (name, payload) => listeners[name].forEach((f) => f(payload));
  let selectedId = null, roomCount = 0, dirty = 4, running = true;

  function freeSlot() {
    const used = new Set([...rooms.values()].map((e) => e.slot));
    for (let i = 0; i < MAX_ROOMS; i++) if (!used.has(i)) return i;
    return -1;
  }

  function fitShadow() {
    const all = [...rooms.values(), ...leaving];
    const c = new THREE.Vector3();
    for (const e of all) c.add(e.room.outer.position);
    if (all.length) c.divideScalar(all.length);
    let r = 0;
    for (const e of all) r = Math.max(r, e.room.outer.position.distanceTo(c));
    r += CUBE * 0.95;
    sun.target.position.copy(c);
    sun.position.copy(c).addScaledVector(SUN_DIR, r + 30);
    const sc = sun.shadow.camera;
    sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r; sc.near = 1; sc.far = 2 * r + 60;
    sc.updateProjectionMatrix();
    dirty = 4;
  }

  function addRoom(data) {
    const slot = freeSlot();
    if (slot < 0) return null;
    const n = roomCount++;
    const room = createRoom({
      name: data.name || String(data.id),
      palette: n === 0 ? PALETTES[0] : PALETTES[1 + (n - 1) % (PALETTES.length - 1)],
      artKey: n === 0 ? FIRST_ART : NEW_ART[(n - 1) % NEW_ART.length],
      layout: n === 0 ? CENTER_LAYOUT : { ...LAYOUTS[(n - 1) % LAYOUTS.length], floor: FLOOR_TINTS[(n - 1) % FLOOR_TINTS.length], rug: RUG_TINTS[(n - 1) % RUG_TINTS.length] },
    });
    const cube = spiral(slot);
    room.outer.position.set(cube[0] * CUBE, cube[1] * CUBE, cube[2] * CUBE);
    room.outer.scale.setScalar(0.001);
    scene.add(room.outer);
    const entry = { id: data.id, name: data.name, slot, room, bot: createAgent(room), subSlots: new Map(), pop: 0, state: 'working' };
    rooms.set(data.id, entry);
    fitShadow();
    return entry;
  }

  function removeRoom(id) {
    const e = rooms.get(id);
    if (!e) return;
    rooms.delete(id);
    for (const [sid, s] of subs) if (s.parent === e) subs.delete(sid);
    leaving.push(e);
    fitShadow();
  }

  function addSub(data, parent) {
    const used = new Set(parent.subSlots.values());
    const free = SUB_SLOTS.findIndex((_, i) => !used.has(i));
    if (free < 0) return false;
    parent.subSlots.set(data.id, free);
    subs.set(data.id, { parent, sub: createSub(parent.room, free), gone: false });
    dirty = 4;
    return true;
  }

  function removeSub(id) {
    const s = subs.get(id);
    if (!s) return;
    s.gone = true; s.sub.leave();
    s.parent.subSlots.delete(id);
    subs.delete(id);
    (s.parent.dyingSubs ||= []).push(s.sub);
  }

  // Draws exactly this list. Agents with a `parentId` that has a room sit in front of it as
  // subagents; anyone else gets a room of their own, up to MAX_ROOMS.
  function sync(list) {
    const ids = new Set(list.map((a) => a.id));
    for (const id of [...subs.keys()]) if (!ids.has(id)) removeSub(id);
    for (const id of [...rooms.keys()]) if (!ids.has(id)) removeRoom(id);
    let overflow = 0;
    for (const a of list) {
      if (subs.has(a.id)) continue;
      let entry = rooms.get(a.id);
      if (!entry) {
        const parent = a.parentId != null ? rooms.get(a.parentId) : null;
        if (parent && addSub(a, parent)) continue;
        entry = addRoom(a);
        if (!entry) { overflow++; continue; }
      }
      const pose = POSE[a.state] || POSE.idle;
      if (entry.bot.state !== pose) {
        if (a.state === 'done' && entry.state !== 'done' && entry.pop >= 1) sound.play('terminou');
        entry.bot.setState(pose);
        dirty = Math.max(dirty, 90);
      }
      entry.state = a.state;
    }
    if (selectedId != null && !ids.has(selectedId)) select(null);
    emit('change', { overflow });
  }

  function select(id) {
    if (id === selectedId) return;
    selectedId = id;
    dirty = 4;
    emit('select', id);
  }

  function updateCamera(dt) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const e of rooms.values()) {
      const p = e.room.outer.position, x = p.dot(CAM_RIGHT), y = p.dot(CAM_UP);
      minX = Math.min(minX, x - HEX_HALF_W); maxX = Math.max(maxX, x + HEX_HALF_W);
      minY = Math.min(minY, y - HEX_HALF_H); maxY = Math.max(maxY, y + HEX_HALF_H);
    }
    if (rooms.size) {
      const k = 1 - Math.exp(-3.2 * dt);
      const usable = Math.max(0.3, 1 - view.padBottom - view.padTop);
      const halfH = Math.max((maxY - minY) / 2 / usable, (maxX - minX) / 2 / view.aspect) * 1.1 + 0.3;
      // Shift the honeycomb up so the floating prompt bar never covers the bottom rooms.
      const cy = (minY + maxY) / 2 - halfH * (view.padBottom - view.padTop);
      const before = view.halfH + view.cx + view.cy;
      view.cx += ((minX + maxX) / 2 - view.cx) * k;
      view.cy += (cy - view.cy) * k;
      view.halfH += (halfH - view.halfH) * k;
      if (Math.abs(view.halfH + view.cx + view.cy - before) > 1e-4) dirty = Math.max(dirty, 2);
    }
    camera.top = view.halfH; camera.bottom = -view.halfH;
    camera.left = -view.halfH * view.aspect; camera.right = view.halfH * view.aspect;
    camera.updateProjectionMatrix();
    camera.position.set(0, 0, 0).addScaledVector(CAM_RIGHT, view.cx).addScaledVector(CAM_UP, view.cy).addScaledVector(VIEW_DIR, 150);
    camera.up.set(0, 1, 0);
    camera.lookAt(camera.position.clone().sub(VIEW_DIR));
  }

  // Outline of the selected room: the six silhouette edges of the cube.
  const outline = new THREE.Group();
  {
    const h = CUBE / 2 + 0.05;
    const v = [[1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, 1, 1], [-1, -1, 1], [1, -1, 1]].map((p) => new THREE.Vector3(...p).multiplyScalar(h));
    const m = new THREE.MeshBasicMaterial({ color: 0xfff6e8, transparent: true, opacity: 0.9, depthTest: false, toneMapped: false });
    for (let i = 0; i < 6; i++) {
      const a = v[i], b = v[(i + 1) % 6], d = b.clone().sub(a);
      const size = new THREE.Vector3(0.06, 0.06, 0.06);
      size[['x', 'y', 'z'][[Math.abs(d.x), Math.abs(d.y), Math.abs(d.z)].indexOf(2 * h)]] = 2 * h + 0.06;
      const e = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), m);
      e.position.copy(a).add(b).multiplyScalar(0.5);
      e.renderOrder = 5;
      outline.add(e);
    }
    outline.visible = false;
    scene.add(outline);
  }

  const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2(), box = new THREE.Box3(), hitP = new THREE.Vector3();
  function pick(e) {
    const r = canvas.getBoundingClientRect();
    pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    let best = null, bestD = Infinity;
    for (const entry of rooms.values()) {
      box.setFromCenterAndSize(entry.room.outer.position, new THREE.Vector3(CUBE, CUBE, CUBE));
      if (raycaster.ray.intersectBox(box, hitP)) {
        const d = hitP.distanceTo(raycaster.ray.origin);
        if (d < bestD) { bestD = d; best = entry; }
      }
    }
    return best;
  }
  canvas.addEventListener('pointerdown', (e) => { const hit = pick(e); select(hit ? hit.id : null); });
  canvas.addEventListener('dblclick', (e) => { const hit = pick(e); if (hit) emit('focus', hit.id); });

  // Screen position of a room's top corner, for HUD labels.
  const projV = new THREE.Vector3();
  function screenOf(id) {
    const e = rooms.get(id) || subs.get(id)?.parent;
    if (!e) return null;
    projV.copy(e.room.outer.position).addScaledVector(CAM_UP, HEX_HALF_H * 0.98).project(camera);
    return { x: (projV.x + 1) / 2 * stage.clientWidth, y: (1 - projV.y) / 2 * stage.clientHeight };
  }

  const clock = new THREE.Clock();
  let last = 0;
  function frame(now) {
    if (!running) return;
    requestAnimationFrame(frame);
    // 30 fps is plenty for robots at desks, and halves the cost.
    if (!high && now - last < 31) return;
    last = now;
    const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;

    for (const e of rooms.values()) {
      if (e.pop < 1) {
        e.pop = Math.min(1, e.pop + dt * 2.2);
        e.room.outer.scale.setScalar(Math.max(0.001, easeOutBack(e.pop)));
        if (!e.landed && e.pop >= 0.55) { e.landed = true; sound.play('cai'); }
        dirty = Math.max(dirty, 2);
      }
      e.bot.update(dt, t);
      if (e.dyingSubs) {
        for (let i = e.dyingSubs.length - 1; i >= 0; i--) {
          if (!e.dyingSubs[i].update(dt, t)) { e.dyingSubs[i].dispose(); e.dyingSubs.splice(i, 1); }
        }
        dirty = Math.max(dirty, 2);
      }
    }
    for (const s of subs.values()) s.sub.update(dt, t);
    for (let i = leaving.length - 1; i >= 0; i--) {
      const e = leaving[i];
      e.pop = Math.max(0, e.pop - dt * 3.2);
      e.room.outer.scale.setScalar(Math.max(0.001, e.pop * e.pop));
      e.bot.update(dt, t);
      dirty = Math.max(dirty, 2);
      if (e.pop === 0) {
        scene.remove(e.room.outer);
        e.dyingSubs?.forEach((s) => s.dispose());
        e.bot.dispose(); e.room.dispose();
        leaving.splice(i, 1);
        fitShadow();
      }
    }
    const sel = selectedId != null ? rooms.get(selectedId) || subs.get(selectedId)?.parent : null;
    outline.visible = !!sel && rooms.size > 1;
    if (sel) outline.position.copy(sel.room.outer.position);
    updateCamera(dt);
    // Robots animate all the time, so shadows refresh every other frame while anyone is in the room.
    if (dirty > 0 || (rooms.size && (frameNo++ & 1) === 0)) { renderer.shadowMap.needsUpdate = true; if (dirty > 0) dirty--; }
    renderer.render(scene, camera);
  }
  let frameNo = 0;

  // A hidden tab or a collapsed iframe renders nothing at all.
  document.addEventListener('visibilitychange', () => {
    const on = document.visibilityState === 'visible';
    if (on && !running) { running = true; clock.getDelta(); requestAnimationFrame(frame); } else if (!on) running = false;
  });
  new ResizeObserver(resize).observe(stage);
  resize();
  requestAnimationFrame(frame);

  return {
    sync, select, screenOf,
    on: (name, f) => { listeners[name].add(f); return () => listeners[name].delete(f); },
    get selectedId() { return selectedId; },
    get roomCount() { return rooms.size; },
    setBackground: (c) => { scene.background.set(c); dirty = 4; },
    setPadding: (bottom, top) => { view.padBottom = bottom; view.padTop = top; dirty = 4; },
    sound,
    debug: { scene, camera, renderer, rooms, subs, view },
  };
}
