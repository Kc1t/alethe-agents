// Um quarto = cubo aberto (piso + duas paredes) com os móveis da Higgsfield.
// Os assets são carregados uma vez; cada quarto novo só clona (geometria e textura compartilhadas).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

// Asset URLs resolve against this module, so the page works from any base path (iframe, file server).
const asset = (path) => new URL('../assets/' + path, import.meta.url).href;

// ---------- medidas (1 unidade = 1 metro) ----------
export const ROOM = 3.5;                         // piso interno 3,5 x 3,5
export const WALL_T = 0.16;
export const FLOOR_T = 0.22;
export const CUBE = ROOM + WALL_T;               // lado externo: o quarto é um cubo de verdade
export const WALL_H = CUBE - FLOOR_T;
// centro do cubo externo, medido a partir do canto interno do piso (origem local do quarto)
export const CENTER = new THREE.Vector3((ROOM - WALL_T) / 2, (WALL_H - FLOOR_T) / 2, (ROOM - WALL_T) / 2);

const FACE_X = Math.PI / 2; // gira a frente (+Z do modelo) para +x, o lado da câmera
const DESK_Z = 1.72;        // onde o robô senta

// yawFix corrige a frente nativa de cada GLB (medida inspecionando cada modelo).
const MODELS = [
  { id: 'mesa',     file: 'models/mesa.glb',         fit: { axis: 'z', size: 1.60 }, pos: [0.47, 0, 1.95], yaw: FACE_X, yawFix: 0 },
  { id: 'gabinete', file: 'models/gabinete.glb',     fit: { axis: 'y', size: 0.50 }, pos: [0.45, 0, 3.02], yaw: FACE_X, yawFix: -Math.PI / 2 }, // frente nativa em -X
  { id: 'teclado',  file: 'models/teclado.glb',      fit: { axis: 'z', size: 0.40 }, pos: [0.70, 'desk', DESK_Z], yaw: FACE_X, yawFix: 0 },
  { id: 'caixa1',   file: 'models/caixa-de-som.glb', fit: { axis: 'y', size: 0.30 }, pos: [0.26, 'desk', 1.36], yaw: FACE_X + 0.25, yawFix: 0 },
  { id: 'caixa2',   file: 'models/caixa-de-som.glb', fit: { axis: 'y', size: 0.30 }, pos: [0.26, 'desk', 2.52], yaw: FACE_X - 0.25, yawFix: 0 },
  { id: 'cadeira',  file: 'models/cadeira.glb',      fit: { axis: 'y', size: 1.22 }, pos: [0, 0, 0], yaw: 0, yawFix: 0 }, // o agente posiciona e gira
];

// decoração: normalizada na origem (base no chão, frente em +Z); cada quarto escolhe e posiciona
const DECOR = [
  { id: 'planta',    file: 'models/planta.glb',    h: 1.35, yawFix: 0 },
  { id: 'cacto',     file: 'models/cacto.glb',     h: 1.50, yawFix: 0 },
  { id: 'espada',    file: 'models/espada.glb',    h: 1.00, yawFix: 0 },
  { id: 'luminaria', file: 'models/luminaria.glb', h: 1.65, yawFix: 0 },
  { id: 'estante',   file: 'models/estante.glb',   h: 1.25, yawFix: 0 },
  { id: 'poltrona',  file: 'models/poltrona.glb',  h: 0.85, yawFix: 0 },
].map((d) => ({ ...d, fit: { axis: 'y', size: d.h }, pos: [0, 0, 0], yaw: 0 }));
const STATION = ['mesa', 'gabinete', 'teclado', 'caixa1', 'caixa2'];
const DESK_C = 1.95;        // centro da mesa ao longo da parede, na posição canônica

// Pontos de decoração [x, z, giro] para mesa na parede esquerda; com a mesa na parede direita, espelha (troca x e z).
const SPOTS = {
  corner: [0.55, 0.55, Math.PI / 4], cornerSmall: [0.38, 0.38, Math.PI / 4],
  wallMid: [1.9, 0.26, 0], far: [2.95, 0.62, 0.35],
};
// O quarto do centro fica como era: só a planta virou cacto.
export const CENTER_LAYOUT = { flip: false, c: 1.95, decor: [['cacto', 'corner']], floor: 0xffffff, rug: 0xffffff };
// Demais quartos: mesa em parede/posição diferente e decoração própria.
export const LAYOUTS = [
  { flip: true,  c: 2.45, decor: [['espada', 'corner'], ['estante', 'wallMid']] },
  { flip: false, c: 1.95, decor: [['planta', 'corner'], ['poltrona', 'far']] },
  { flip: true,  c: 2.30, decor: [['luminaria', 'corner'], ['poltrona', 'far']] },
  { flip: false, c: 1.60, decor: [['luminaria', 'cornerSmall'], ['estante', 'wallMid'], ['espada', 'far']] },
  { flip: true,  c: 2.50, decor: [['planta', 'corner'], ['estante', 'wallMid'], ['luminaria', 'far']] },
  { flip: false, c: 1.95, decor: [['espada', 'corner'], ['estante', 'wallMid'], ['luminaria', 'far']] },
];
export const FLOOR_TINTS = [0xc9a58a, 0xead0b4, 0xa98a78, 0xd9b08a, 0xb89a86];
export const RUG_TINTS = [0xffd9c2, 0xd6e4ff, 0xcfe8d2, 0xf2d6f0, 0xffffff];

// quadros fixos (lados) + o quadro do meio, que muda de quarto para quarto
const SIDE_ART = [
  { key: 'quadro-1', w: 0.50, h: 0.66, x: 1.10 },
  { key: 'quadro-3', w: 0.74, h: 0.56, x: 2.76 },
];
const MID_ART = { w: 0.62, h: 0.62, x: 1.90 };
const ART_Y = 1.95;
const SIGN_W = 2.3, SIGN_H = 0.7, SIGN_Y = 2.62;
export const FIRST_ART = 'quadro-2';
export const NEW_ART = ['novo-1', 'novo-2', 'novo-3', 'novo-4', 'novo-5', 'novo-6'];
const RUG = { w: 2.3, d: 1.55, x: 2.15, z: 2.05 };

// cores de parede [esquerda, direita]. O primeiro par é o do quarto original (centro); os demais são escuros.
export const PALETTES = [
  [0xf6c3a8, 0xc6d3ab],
  [0x34506e, 0xb5653f], [0x3f6b57, 0x7a3b47], [0x6a4a73, 0x2f6f73], [0xa5542f, 0x3b4a66],
  [0x2f6f73, 0x8a6a2c], [0x7a3b47, 0x4f6240], [0x454a86, 0x9a4f3a], [0x4f6240, 0x5b3f6b],
  [0x8a6a2c, 0x2f4f5e], [0x5b3340, 0x356257],
];

// ---------- carregamento único ----------
const gltfLoader = new GLTFLoader();
gltfLoader.setMeshoptDecoder(MeshoptDecoder);
const fetchGLB = (file) => gltfLoader.loadAsync(asset(file));
const texLoader = new THREE.TextureLoader();
function loadTex(url) {
  return new Promise((res, rej) => texLoader.load(url, (t) => {
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; res(t);
  }, undefined, () => rej(new Error('Failed to load ' + url))));
}

function plankTexture() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 1024;
  const g = c.getContext('2d');
  const rows = 14, rowH = c.height / rows;
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let r = 0; r < rows; r++) {
    let x = -rnd() * 300;
    while (x < c.width) {
      const len = 260 + rnd() * 240, l = 56 + rnd() * 8;
      g.fillStyle = `hsl(${26 + rnd() * 4}, 50%, ${l + 4}%)`; g.fillRect(x, r * rowH, len, rowH);
      g.fillStyle = 'rgba(90,45,15,0.35)'; g.fillRect(x + len - 2, r * rowH, 2, rowH);
      x += len;
    }
    g.fillStyle = 'rgba(90,45,15,0.4)'; g.fillRect(0, r * rowH, c.width, 2);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.5, 'rgba(255,255,255,0.35)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// normaliza um GLB: escala real, base apoiada, frente virada, já na posição local do quarto
function makeTemplate(gltf, cfg, deskTop) {
  const model = gltf.scene;
  model.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true; o.receiveShadow = true;
      if (o.material && o.material.map) o.material.map.anisotropy = 8;
    }
  });
  const holder = new THREE.Group();
  holder.add(model);
  holder.rotation.y = cfg.yaw + cfg.yawFix;
  holder.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(holder);
  const size = box.getSize(new THREE.Vector3());
  holder.scale.setScalar(cfg.fit.size / size[cfg.fit.axis]);
  holder.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(holder);
  const c = box.getCenter(new THREE.Vector3());
  const baseY = cfg.pos[1] === 'desk' ? deskTop : cfg.pos[1];
  holder.position.set(cfg.pos[0] - c.x, baseY - box.min.y, cfg.pos[2] - c.z);
  holder.updateMatrixWorld(true);
  holder.name = cfg.id;
  return holder;
}

let A = null; // assets compartilhados
export async function loadAssets() {
  const ALL = [...MODELS, ...DECOR];
  const files = [...new Set(ALL.map((m) => m.file))];
  const artKeys = ['quadro-1', 'quadro-2', 'quadro-3', ...NEW_ART];
  const [gltfs, arts, rugTex] = await Promise.all([
    Promise.all(files.map(fetchGLB)),
    Promise.all(artKeys.map((k) => loadTex(asset(`art/${k}.jpg`)))),
    loadTex(asset('art/tapete.jpg')),
  ]);
  const byFile = new Map(files.map((f, i) => [f, gltfs[i]]));
  const templates = {};
  const deskCfg = MODELS[0];
  templates.mesa = makeTemplate({ scene: byFile.get(deskCfg.file).scene.clone(true) }, deskCfg, 0);
  const deskTop = new THREE.Box3().setFromObject(templates.mesa).max.y;
  for (const cfg of ALL.slice(1)) {
    const gltf = byFile.get(cfg.file);
    // cada template recebe a própria cópia da cena (as duas caixas de som usam o mesmo GLB)
    const src = { scene: gltf.scene.clone(true) };
    templates[cfg.id] = makeTemplate(src, cfg, deskTop);
  }
  // altura do assento: raio de cima para baixo, um pouco à frente do encosto
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 3, 0.1), new THREE.Vector3(0, -1, 0));
  const hit = ray.intersectObject(templates.cadeira, true)[0];

  const wood = new THREE.MeshStandardMaterial({ color: 0xc8733a, roughness: 0.8 });
  const rugSide = new THREE.MeshStandardMaterial({ color: 0xe8d5b5, roughness: 1 });
  A = {
    templates, deskTop, seatY: hit ? hit.point.y : 0.5,
    art: Object.fromEntries(artKeys.map((k, i) => [k, arts[i]])),
    glowTex: glowTexture(),
    mats: {
      wood, floorTop: new THREE.MeshStandardMaterial({ map: plankTexture(), roughness: 0.75 }),
      base: new THREE.MeshStandardMaterial({ color: 0xfff1e2, roughness: 0.9 }),
      frame: new THREE.MeshStandardMaterial({ color: 0xb9693a, roughness: 0.6 }),
      rug: [rugSide, rugSide, new THREE.MeshStandardMaterial({ map: rugTex, roughness: 1 }), rugSide, rugSide, rugSide],
      dark: new THREE.MeshStandardMaterial({ color: 0x3a3a40, roughness: 0.5 }),
      sign: new THREE.MeshStandardMaterial({ color: 0x5a3d2e, roughness: 0.7 }),
    },
    geo: {
      floor: new THREE.BoxGeometry(CUBE, FLOOR_T, CUBE),
      wallL: new THREE.BoxGeometry(WALL_T, WALL_H, CUBE),
      wallR: new THREE.BoxGeometry(ROOM, WALL_H, WALL_T),
      baseL: new THREE.BoxGeometry(0.03, 0.1, ROOM),
      baseR: new THREE.BoxGeometry(ROOM, 0.1, 0.03),
      rug: new THREE.BoxGeometry(RUG.w, 0.025, RUG.d),
      monBody: new THREE.BoxGeometry(0.035, 0.40, 0.68),
      monScreen: new THREE.PlaneGeometry(0.64, 0.36),
      monNeck: new THREE.BoxGeometry(0.03, 0.16, 0.06),
      monBase: new THREE.BoxGeometry(0.17, 0.015, 0.26),
      sign: new THREE.BoxGeometry(0.045, SIGN_H, SIGN_W),
      glow: new THREE.PlaneGeometry(2.6, 2.2),
    },
  };
  return A;
}

function lighten(hex, k) { return new THREE.Color(hex).lerp(new THREE.Color(0xffffff), k); }

function drawSign(name) {
  const c = document.createElement('canvas'); c.width = 920; c.height = 280;
  const g = c.getContext('2d');
  g.fillStyle = '#5a3d2e'; g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = '#f0b071'; g.lineWidth = 9;
  g.strokeRect(20, 20, c.width - 40, c.height - 40);
  const text = name.toUpperCase();
  let size = 170;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  do { g.font = `900 ${size}px Nunito, ui-rounded, system-ui, sans-serif`; size -= 4; }
  while (g.measureText(text).width > c.width - 130 && size > 60);
  g.fillStyle = '#fff3dc';
  g.fillText(text, c.width / 2, c.height / 2 + 10);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

// ---------- um quarto ----------
export function createRoom({ name, palette, artKey, layout }) {
  const { templates, deskTop, mats, geo } = A;
  const { flip, c } = layout;
  const outer = new THREE.Group();      // origem = centro do cubo (escala daqui para aparecer/sumir)
  const g = new THREE.Group();          // origem = canto interno do piso
  g.position.copy(CENTER).negate();
  outer.add(g);
  const own = [];                       // materiais e texturas só deste quarto, para descartar depois
  const tinted = (base, tint) => {
    if (tint === 0xffffff) return base;
    const m = base.clone(); m.color.set(tint); own.push(m); return m;
  };

  const floorTop = tinted(mats.floorTop, layout.floor);
  const floor = new THREE.Mesh(geo.floor, [mats.wood, mats.wood, floorTop, mats.wood, mats.wood, mats.wood]);
  floor.position.set(ROOM / 2 - WALL_T / 2, -FLOOR_T / 2, ROOM / 2 - WALL_T / 2);
  floor.receiveShadow = true;
  g.add(floor);

  const faceL = new THREE.MeshStandardMaterial({ color: palette[0], roughness: 0.95 });
  const rimL = new THREE.MeshStandardMaterial({ color: lighten(palette[0], 0.4), roughness: 0.95 });
  const faceR = new THREE.MeshStandardMaterial({ color: palette[1], roughness: 0.95 });
  const rimR = new THREE.MeshStandardMaterial({ color: lighten(palette[1], 0.4), roughness: 0.95 });
  own.push(faceL, rimL, faceR, rimR);
  const wl = new THREE.Mesh(geo.wallL, [faceL, rimL, rimL, rimL, rimL, rimL]);   // parede esquerda, plano x=0
  wl.position.set(-WALL_T / 2, WALL_H / 2, ROOM / 2 - WALL_T / 2); wl.receiveShadow = true;
  const wr = new THREE.Mesh(geo.wallR, [rimR, rimR, rimR, rimR, faceR, rimR]);   // parede direita, plano z=0
  wr.position.set(ROOM / 2, WALL_H / 2, -WALL_T / 2); wr.receiveShadow = true;
  const ba = new THREE.Mesh(geo.baseL, mats.base); ba.position.set(0.015, 0.05, ROOM / 2);
  const bb = new THREE.Mesh(geo.baseR, mats.base); bb.position.set(ROOM / 2, 0.05, 0.015);
  g.add(wl, wr, ba, bb);

  const rugTop = tinted(mats.rug[2], layout.rug);
  const rug = new THREE.Mesh(geo.rug, [mats.rug[0], mats.rug[0], rugTop, mats.rug[0], mats.rug[0], mats.rug[0]]);
  if (flip) { rug.rotation.y = Math.PI / 2; rug.position.set(RUG.z, 0.0125, RUG.x); }
  else rug.position.set(RUG.x, 0.0125, RUG.z);
  rug.receiveShadow = true;
  g.add(rug);

  // quadros na parede oposta à da mesa: dois fixos e o do meio, exclusivo deste quarto
  for (const p of [...SIDE_ART, { ...MID_ART, key: artKey }]) {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(p.w + 0.07, p.h + 0.07, 0.035), mats.frame);
    frame.castShadow = true;
    const artMat = new THREE.MeshStandardMaterial({ map: A.art[p.key], roughness: 0.9 });
    own.push(artMat, frame.geometry);
    const art = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), artMat);
    own.push(art.geometry);
    art.position.z = 0.019;
    const pg = new THREE.Group(); pg.add(frame, art);
    if (flip) { pg.rotation.y = Math.PI / 2; pg.position.set(0.0175, ART_Y, p.x); }   // parede esquerda
    else pg.position.set(p.x, ART_Y, 0.0175);                                          // parede direita
    g.add(pg);
  }

  // letreiro com o nome do agente, na parede da mesa, acima dela
  const signTex = drawSign(name);
  const signFace = new THREE.MeshStandardMaterial({ map: signTex, emissive: 0xffffff, emissiveMap: signTex, emissiveIntensity: 0.3, roughness: 0.7 });
  own.push(signTex, signFace);
  const sign = new THREE.Mesh(geo.sign, [signFace, mats.sign, mats.sign, mats.sign, mats.sign, mats.sign]);
  const signAt = Math.min(Math.max(c, SIGN_W / 2 + 0.12), ROOM - SIGN_W / 2 - 0.12);
  if (flip) { sign.rotation.y = -Math.PI / 2; sign.position.set(signAt, SIGN_Y, 0.0225); }
  else sign.position.set(0.0225, SIGN_Y, signAt);
  sign.castShadow = true;
  g.add(sign);

  // estação de trabalho: mesa, monitor, teclado, caixas, gabinete (e o agente, que entra aqui depois).
  // Montada sempre na posição canônica (parede esquerda) e depois deslocada ou girada para a parede direita.
  const ws = new THREE.Group();
  if (flip) { ws.rotation.y = -Math.PI / 2; ws.position.x = c + DESK_C; }
  else ws.position.z = c - DESK_C;
  g.add(ws);

  const mc = document.createElement('canvas'); mc.width = 512; mc.height = 288;
  const mctx = mc.getContext('2d'); mctx.fillStyle = '#2a2433'; mctx.fillRect(0, 0, 512, 288);
  const mtex = new THREE.CanvasTexture(mc); mtex.colorSpace = THREE.SRGBColorSpace;
  const screenMat = new THREE.MeshStandardMaterial({ map: mtex, emissive: 0xffffff, emissiveMap: mtex, emissiveIntensity: 0.75, roughness: 0.4 });
  own.push(mtex, screenMat);
  const mon = new THREE.Group();
  const body = new THREE.Mesh(geo.monBody, mats.dark); body.position.y = 0.34;
  const screen = new THREE.Mesh(geo.monScreen, screenMat); screen.rotation.y = Math.PI / 2; screen.position.set(0.0185, 0.34, 0);
  const neck = new THREE.Mesh(geo.monNeck, mats.dark); neck.position.set(-0.02, 0.09, 0);
  const mbase = new THREE.Mesh(geo.monBase, mats.dark); mbase.position.set(-0.01, 0.0075, 0);
  mon.add(body, screen, neck, mbase);
  for (const o of [body, neck, mbase]) o.castShadow = true;
  mon.position.set(0.24, deskTop, DESK_Z);
  ws.add(mon);

  // brilho quente na parede atrás do monitor (plano aditivo: barato, sem luz extra por quarto)
  const glowMat = new THREE.MeshBasicMaterial({ map: A.glowTex, color: 0xffa860, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false });
  own.push(glowMat);
  const glow = new THREE.Mesh(geo.glow, glowMat);
  glow.rotation.y = Math.PI / 2; glow.position.set(0.004, 1.2, DESK_Z);
  ws.add(glow);

  for (const id of STATION) ws.add(templates[id].clone(true));
  const chair = templates.cadeira.clone(true);

  // decoração deste quarto
  for (const [id, spot] of layout.decor) {
    const [x, z, yaw] = SPOTS[spot];
    const holder = new THREE.Group();
    holder.add(templates[id].clone(true));
    if (flip) { holder.position.set(z, 0, x); holder.rotation.y = Math.PI / 2 - yaw; }
    else { holder.position.set(x, 0, z); holder.rotation.y = yaw; }
    g.add(holder);
  }

  return {
    outer, g, ws, flip, chair, deskZ: DESK_Z, seatY: A.seatY,
    monitor: { ctx: mctx, tex: mtex, mat: screenMat }, glowMat,
    dispose() { for (const o of own) o.dispose(); },
  };
}
