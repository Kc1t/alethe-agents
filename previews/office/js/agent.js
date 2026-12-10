// Robô-agente construído só com primitivas, seguindo o desenho robo-referencia.png:
// cabeça grande arredondada com visor escuro e olhos ovais acesos, antena com bolinha,
// "orelhas" laranja, corpo em cápsula creme, luz no peito, mãos e pés escuros.
import * as THREE from 'three';

export const STATES = {
  trabalhando: { label: 'Trabalhando',        color: '#f08a2e' },
  pensando:    { label: 'Pensando',           color: '#a98bea' },
  esperando:   { label: 'Esperando resposta', color: '#f2c230' },
  ocioso:      { label: 'Ocioso',             color: '#9fb39a' },
  terminou:    { label: 'Terminou',           color: '#5fcf86' },
};

const CREAM = 0xf3c495, DARK = 0x4b3f3a, ORANGE = 0xf08a2e, EYE = 0xffc64a;
const S = 1.38;              // escala do robô (m)
const DESK = -Math.PI / 2;   // olhando para a mesa (-x)
const CAM = Math.PI / 4;     // olhando para a câmera (+x,+z)

// Poses-alvo por estado. Ombro x<0 leva o braço para a frente; z abre para o lado.
// armA = braço do lado +x do robô (o que fica virado para a câmera), armB = o outro.
const POSES = {
  trabalhando: { seatX: 1.17, yaw: DESK,        lean: 0.24,  head: [0.02, 0, 0],      armA: [-1.15, 0.05, -1.00], armB: [-1.15, -0.05, -1.00], eye: [1, 1],      screen: 0.85 },
  pensando:    { seatX: 1.36, yaw: DESK + 0.95, lean: -0.06, head: [-0.30, 0.25, 0.16], armA: [-1.05, -0.45, -2.05], armB: [-0.25, 0, -0.75],   eye: [1, 0.8],    screen: 0.7 },
  esperando:   { seatX: 1.50, yaw: CAM,         lean: 0.02,  head: [0, 0, -0.12],     armA: [-0.35, 2.6, -0.2],    armB: [-0.35, 0, -0.95],     eye: [1, 1],      screen: 0.95 },
  ocioso:      { seatX: 1.52, yaw: DESK + 0.6,  lean: -0.26, head: [0.42, 0, 0.10],   armA: [0.05, 0.10, -0.15],  armB: [0.05, -0.10, -0.15],  eye: [1.1, 0.12], screen: 0.22 },
  terminou:    { seatX: 1.52, yaw: CAM,         lean: -0.04, head: [-0.12, 0, 0],     armA: [-0.3, 2.6, -0.15],    armB: [-0.3, -2.6, -0.15],     eye: [1.25, 0.5], screen: 0.95 },
};

const damp = (cur, target, k, dt) => cur + (target - cur) * (1 - Math.exp(-k * dt));
const dampAngle = (cur, target, k, dt) => {
  let d = (target - cur) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return cur + d * (1 - Math.exp(-k * dt));
};

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.55, ...opts });
}

function buildRobot() {
  const cream = mat(CREAM), dark = mat(DARK, { roughness: 0.6 }), orange = mat(ORANGE);
  const glowMat = new THREE.MeshStandardMaterial({ color: EYE, emissive: ORANGE, emissiveIntensity: 1.6, roughness: 0.4 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: EYE, emissive: 0xffb030, emissiveIntensity: 2.2, roughness: 0.4 });

  const root = new THREE.Group();          // origem = ponto de apoio no assento
  const torso = new THREE.Group();         // inclina a partir do quadril
  root.add(torso);

  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.115, 0.07, 8, 20), cream);
  body.scale.set(1.15, 1, 1.0);
  body.position.y = 0.15;
  torso.add(body);

  const chestRing = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.02, 24), orange);
  chestRing.rotation.x = Math.PI / 2; chestRing.position.set(0, 0.185, 0.112);
  const chestLight = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.024, 24), glowMat);
  chestLight.rotation.x = Math.PI / 2; chestLight.position.set(0, 0.185, 0.114);
  torso.add(chestRing, chestLight);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.022, 24), dark);
  neck.position.y = 0.305;
  torso.add(neck);

  // cabeça
  const head = new THREE.Group();
  head.position.y = 0.315;
  torso.add(head);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), cream);
  skull.scale.set(0.19, 0.165, 0.17); skull.position.y = 0.16;
  const visor = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), mat(0x2a211f, { roughness: 0.18, metalness: 0.1 }));
  visor.scale.set(0.152, 0.116, 0.09); visor.position.set(0, 0.155, 0.098);
  head.add(skull, visor);

  const eyes = [];
  for (const sx of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.CapsuleGeometry(0.019, 0.034, 6, 14), eyeMat);
    eye.scale.z = 0.35;
    eye.position.set(sx * 0.056, 0.155, 0.183);
    eye.rotation.y = sx * 0.33;
    head.add(eye); eyes.push(eye);
    const ear = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.035, 24), orange);
    ear.rotation.z = Math.PI / 2; ear.position.set(sx * 0.185, 0.155, 0);
    head.add(ear);
  }
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.07, 10), dark);
  stem.position.y = 0.355;
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.036, 20, 16), glowMat);
  bulb.position.y = 0.415;
  head.add(stem, bulb);

  // braços: ombro -> cotovelo -> mão
  function arm(sx) {
    const shoulder = new THREE.Group();
    shoulder.position.set(sx * 0.145, 0.232, 0);
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.044, 0.07, 6, 14), cream);
    upper.position.y = -0.062;
    const elbow = new THREE.Group();
    elbow.position.y = -0.125;
    const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.041, 0.05, 6, 14), cream);
    fore.position.y = -0.055;
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.054, 18, 14), dark);
    hand.scale.set(1, 1.05, 1); hand.position.y = -0.135;
    elbow.add(fore, hand);
    shoulder.add(upper, elbow);
    torso.add(shoulder);
    return { shoulder, elbow };
  }
  const armA = arm(1), armB = arm(-1);

  // pernas dobradas de quem está sentado
  for (const sx of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(sx * 0.068, 0.055, 0.03);
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.07, 6, 14), cream);
    thigh.rotation.x = Math.PI / 2; thigh.position.z = 0.075;
    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.047, 0.045, 6, 14), cream);
    shin.position.set(0, -0.06, 0.15);
    const foot = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 14), dark);
    foot.scale.set(0.058, 0.04, 0.078); foot.position.set(0, -0.135, 0.17);
    hip.add(thigh, shin, foot);
    root.add(hip);
  }

  root.scale.setScalar(S);
  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { root, torso, head, eyes, armA, armB, glowMat, bulb };
}

// ---------- balão em cima da cabeça ----------
function rr(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

function drawBalloon(g, state, t) {
  const W = 256, H = 208, col = STATES[state].color;
  g.clearRect(0, 0, W, H);
  // corpo do balão + rabinho
  g.fillStyle = '#fff6e8'; g.strokeStyle = '#5a463d'; g.lineWidth = 7; g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(104, 150); g.lineTo(128, 196); g.lineTo(152, 150); g.closePath();
  g.stroke(); g.fill();
  rr(g, 12, 10, 232, 144, 44); g.stroke(); g.fill();
  g.fillStyle = '#fff6e8'; g.fillRect(100, 140, 56, 12); // cobre a emenda do rabinho

  const ink = state === 'ocioso' ? '#7d9478' : col;
  g.fillStyle = ink; g.strokeStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle';
  const cx = 128, cy = 82;
  if (state === 'trabalhando') {
    // </> piscando o cursor
    g.font = '800 76px ui-monospace, Menlo, Consolas, monospace';
    g.fillText('</>', cx - 4, cy + 2);
    if (Math.floor(t * 2.5) % 2 === 0) g.fillRect(206, cy - 30, 9, 60);
  } else if (state === 'pensando') {
    for (let i = 0; i < 3; i++) {
      const b = Math.max(0, Math.sin(t * 4.5 - i * 0.7));
      g.beginPath(); g.arc(cx - 54 + i * 54, cy - b * 20, 17, 0, Math.PI * 2); g.fill();
    }
  } else if (state === 'esperando') {
    g.save(); g.translate(cx, cy + 4); g.rotate(Math.sin(t * 3) * 0.14);
    g.font = '900 118px Nunito, system-ui, sans-serif';
    g.lineWidth = 5; g.strokeStyle = '#5a463d'; g.strokeText('?', 0, 0); g.fillText('?', 0, 0);
    g.restore();
  } else if (state === 'ocioso') {
    const sizes = [44, 62, 84];
    for (let i = 0; i < 3; i++) {
      const p = (t * 0.45 + i / 3) % 1;
      g.globalAlpha = Math.sin(p * Math.PI);
      g.font = `900 ${sizes[i]}px Nunito, system-ui, sans-serif`;
      g.fillText('z', 62 + i * 58, cy + 30 - p * 44 - i * 8);
    }
    g.globalAlpha = 1;
  } else if (state === 'terminou') {
    g.lineWidth = 26; g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(76, 84); g.lineTo(114, 120); g.lineTo(184, 46); g.stroke();
  }
}

// ---------- conteúdo do monitor ----------
const CODE = (() => {
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const cols = ['#f4a261', '#e9c46a', '#8ecae6', '#c9ada7', '#a7c957', '#f28482'];
  return Array.from({ length: 40 }, () => {
    const indent = Math.floor(rnd() * 4);
    const n = 1 + Math.floor(rnd() * 4);
    return { indent, segs: Array.from({ length: n }, () => ({ w: 26 + rnd() * 90, c: cols[Math.floor(rnd() * cols.length)] })) };
  });
})();
const CONFETTI = Array.from({ length: 26 }, (_, i) => ({
  x: (i * 97) % 512, s: 0.5 + ((i * 37) % 10) / 10, c: ['#fff6e8', '#ffd24d', '#f08a2e', '#bff0cf'][i % 4], p: (i * 53) % 288,
}));

function drawScreen(g, state, t, since) {
  const W = 512, H = 288;
  g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.globalAlpha = 1;
  if (state === 'trabalhando') {
    g.fillStyle = '#2a2433'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#3a3344'; g.fillRect(0, 0, W, 30);
    ['#f28482', '#e9c46a', '#a7c957'].forEach((c, i) => { g.fillStyle = c; g.beginPath(); g.arc(20 + i * 20, 15, 6, 0, 7); g.fill(); });
    const lineH = 24, visible = 10, speed = 3.2; // linhas por segundo
    const typed = since * speed;
    const first = Math.max(0, Math.floor(typed) - visible + 1);
    for (let r = 0; r < visible; r++) {
      const idx = first + r; if (idx > typed) break;
      const line = CODE[idx % CODE.length];
      const frac = idx === Math.floor(typed) ? typed - idx : 1;
      const y = 44 + r * lineH;
      g.fillStyle = '#6b6278'; g.fillRect(14, y + 4, 16, 8);
      let x = 46 + line.indent * 22;
      const total = line.segs.reduce((a, s) => a + s.w + 10, 0);
      let budget = total * frac;
      for (const s of line.segs) {
        const w = Math.min(s.w, budget); if (w <= 0) break;
        g.fillStyle = s.c; rr(g, x, y, w, 12, 6); g.fill();
        x += w + 10; budget -= s.w + 10;
      }
      if (frac < 1) { g.fillStyle = '#fff6e8'; g.fillRect(x - 6, y - 3, 7, 18); }
    }
  } else if (state === 'pensando') {
    const grad = g.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#3b2f5c'); grad.addColorStop(1, '#5a4689');
    g.fillStyle = grad; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 10; i++) {
      const a = t * 2.2 + i * (Math.PI * 2 / 10);
      g.globalAlpha = 0.25 + 0.75 * (i / 9);
      g.fillStyle = '#e3d6ff';
      g.beginPath(); g.arc(W / 2 + Math.cos(a) * 62, 118 + Math.sin(a) * 62, 5 + i * 1.1, 0, 7); g.fill();
    }
    g.globalAlpha = 1; g.fillStyle = '#e3d6ff'; g.textAlign = 'center';
    g.font = '800 30px Nunito, system-ui, sans-serif';
    g.fillText('pensando' + '.'.repeat(1 + Math.floor(t * 2) % 3), W / 2, 244);
  } else if (state === 'esperando') {
    g.fillStyle = '#fff3dd'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#f08a2e'; rr(g, 28, 30, 330, 92, 26); g.fill();
    g.fillStyle = '#fff6e8'; g.font = '800 30px Nunito, system-ui, sans-serif';
    g.fillText('Posso continuar?', 54, 72);
    g.font = '700 20px Nunito, system-ui, sans-serif'; g.globalAlpha = 0.85;
    g.fillText('preciso da sua resposta', 54, 102); g.globalAlpha = 1;
    g.strokeStyle = '#e3b98a'; g.lineWidth = 4; g.fillStyle = '#ffffff';
    rr(g, 28, 196, 456, 62, 20); g.fill(); g.stroke();
    if (Math.floor(t * 2) % 2 === 0) { g.fillStyle = '#5a463d'; g.fillRect(52, 210, 5, 34); }
    for (let i = 0; i < 3; i++) { // "digitando" do outro lado
      g.fillStyle = '#e3b98a'; g.beginPath();
      g.arc(410 + i * 22, 156 - Math.max(0, Math.sin(t * 4 - i * 0.8)) * 8, 7, 0, 7); g.fill();
    }
  } else if (state === 'ocioso') {
    g.fillStyle = '#1c1a27'; g.fillRect(0, 0, W, H);
    // protetor de tela: lua quicando devagar
    const px = 60 + Math.abs(((t * 34) % 784) - 392), py = 50 + Math.abs(((t * 23) % 376) - 188);
    g.fillStyle = '#f4cfa6'; g.beginPath(); g.arc(px, py, 26, 0, 7); g.fill();
    g.fillStyle = '#1c1a27'; g.beginPath(); g.arc(px + 12, py - 8, 22, 0, 7); g.fill();
    g.fillStyle = '#6b6278'; g.font = '700 22px Nunito, system-ui, sans-serif'; g.textAlign = 'center';
    g.fillText('em repouso', W / 2, 268);
  } else if (state === 'terminou') {
    g.fillStyle = '#2f9460'; g.fillRect(0, 0, W, H);
    for (const c of CONFETTI) {
      const y = (c.p + t * 70 * c.s) % (H + 20) - 10;
      g.fillStyle = c.c; g.save(); g.translate(c.x, y); g.rotate(t * 2 * c.s + c.x); g.fillRect(-6, -3, 12, 6); g.restore();
    }
    g.fillStyle = '#fff6e8'; g.beginPath(); g.arc(W / 2, 112, 66, 0, 7); g.fill();
    g.strokeStyle = '#2f9460'; g.lineWidth = 16; g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(W / 2 - 30, 114); g.lineTo(W / 2 - 8, 136); g.lineTo(W / 2 + 32, 90); g.stroke();
    g.fillStyle = '#fff6e8'; g.textAlign = 'center'; g.font = '900 34px Nunito, system-ui, sans-serif';
    g.fillText('Concluído!', W / 2, 236);
  }
}

// ---------- agente ----------
const WARM = new THREE.Color(0xffa860);

function disposeTree(obj) {
  obj.traverse((o) => {
    if (o.isMesh) { o.geometry.dispose(); (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose()); }
  });
}

// room = objeto devolvido por createRoom (room.js). Tudo aqui é em coordenadas locais do quarto.
export function createAgent(room) {
  const bot = buildRobot();
  const parent = room.ws, monitor = room.monitor, seatY = room.seatY;
  const mir = room.flip ? -1 : 1;   // mesa na parede direita: giros e braços espelhados

  // cadeira + robô andam e giram juntos
  const seat = new THREE.Group();
  seat.position.set(POSES.trabalhando.seatX, 0, room.deskZ);
  seat.rotation.y = POSES.trabalhando.yaw;
  parent.add(seat);
  seat.add(room.chair);
  bot.root.position.set(0, seatY - 0.005, 0.03);
  seat.add(bot.root);

  // balão
  const bCanvas = document.createElement('canvas'); bCanvas.width = 256; bCanvas.height = 208;
  const bCtx = bCanvas.getContext('2d');
  const bTex = new THREE.CanvasTexture(bCanvas); bTex.colorSpace = THREE.SRGBColorSpace;
  const balloon = new THREE.Sprite(new THREE.SpriteMaterial({ map: bTex, depthTest: false, transparent: true, toneMapped: false }));
  balloon.renderOrder = 10;
  balloon.center.set(0.5, 0);
  parent.add(balloon);

  const cur = { seatX: POSES.trabalhando.seatX, yaw: POSES.trabalhando.yaw, lean: 0, head: [0, 0, 0], armA: [0, 0, 0], armB: [0, 0, 0], eye: [1, 1], screen: 0.8, hop: 0 };
  const phase = Math.random() * 10;          // cada agente se mexe fora de sincronia com os outros
  let state = 'trabalhando', since = 0, pop = 0, blink = 1 + Math.random() * 3, screenAcc = 1, balloonAcc = 1;
  const glowTarget = new THREE.Color(), wallGlow = new THREE.Color(), headPos = new THREE.Vector3();

  function setState(next) {
    if (!STATES[next] || next === state) return;
    state = next; since = 0; pop = 0;
  }

  function update(dt, time) {
    const t = time + phase;
    since += dt;
    const p = POSES[state], k = 7;
    cur.seatX = damp(cur.seatX, p.seatX, 5, dt);
    cur.yaw = dampAngle(cur.yaw, DESK + mir * (p.yaw - DESK), 5, dt);
    cur.lean = damp(cur.lean, p.lean, k, dt);
    for (let i = 0; i < 3; i++) {
      cur.head[i] = damp(cur.head[i], p.head[i], k, dt);
      cur.armA[i] = damp(cur.armA[i], p.armA[i], k, dt);
      cur.armB[i] = damp(cur.armB[i], p.armB[i], k, dt);
    }
    cur.eye[0] = damp(cur.eye[0], p.eye[0], 12, dt);
    cur.eye[1] = damp(cur.eye[1], p.eye[1], 12, dt);
    cur.screen = damp(cur.screen, p.screen, 4, dt);

    // movimento próprio de cada estado, somado à pose
    let lean = cur.lean, hop = 0;
    const head = [...cur.head], a = [...cur.armA], b = [...cur.armB];
    if (state === 'trabalhando') {
      a[2] += Math.max(0, Math.sin(t * 17)) * 0.16;            // dedilhando
      b[2] += Math.max(0, Math.sin(t * 17 + Math.PI)) * 0.16;
      a[1] += Math.sin(t * 1.7) * 0.07; b[1] += Math.sin(t * 1.3 + 1) * 0.07;
      head[0] += Math.sin(t * 8.5) * 0.012; head[1] += Math.sin(t * 0.9) * 0.08;
    } else if (state === 'pensando') {
      head[2] += Math.sin(t * 1.1) * 0.06; head[0] += Math.sin(t * 0.8) * 0.04;
      a[2] += Math.sin(t * 2.2) * 0.05;                         // mão batendo no queixo
    } else if (state === 'esperando') {
      a[1] += Math.sin(t * 6.5) * 0.28;                         // acenando
      head[2] += Math.sin(t * 1.6) * 0.04;
      b[2] += Math.max(0, Math.sin(t * 3)) * 0.05;
    } else if (state === 'ocioso') {
      const br = Math.sin(t * 1.25);
      lean += br * 0.015; head[0] += br * 0.03;
    } else if (state === 'terminou') {
      hop = Math.abs(Math.sin(t * 5.5)) * 0.07;
      a[1] += Math.sin(t * 11) * 0.12; b[1] -= Math.sin(t * 11) * 0.12;
      head[2] += Math.sin(t * 5.5) * 0.07;
    }
    cur.hop = damp(cur.hop, hop, 14, dt);

    seat.position.x = cur.seatX;
    seat.rotation.y = cur.yaw;
    bot.root.position.y = seatY - 0.005 + cur.hop;
    bot.torso.rotation.x = lean;
    bot.head.rotation.set(head[0], mir * head[1], mir * head[2]);
    // "a" é sempre o braço do lado da câmera; no quarto espelhado esse é o outro braço do robô
    const near = room.flip ? bot.armB : bot.armA, off = room.flip ? bot.armA : bot.armB;
    near.shoulder.rotation.set(a[0], 0, mir * a[1]); near.elbow.rotation.x = a[2];
    off.shoulder.rotation.set(b[0], 0, mir * b[1]); off.elbow.rotation.x = b[2];

    // piscada
    blink -= dt;
    let eyeY = cur.eye[1];
    if (blink < 0.12 && state !== 'ocioso') eyeY *= 0.12;
    if (blink < 0) blink = 2.5 + Math.random() * 3;
    for (const e of bot.eyes) e.scale.set(cur.eye[0], eyeY, 0.35);

    // luz do peito / antena acompanha a cor do estado
    const kc = 1 - Math.exp(-6 * dt);
    glowTarget.set(STATES[state].color);
    bot.glowMat.emissive.lerp(glowTarget, kc);
    bot.glowMat.color.lerp(glowTarget, kc);
    bot.glowMat.emissiveIntensity = state === 'ocioso' ? 0.35 + Math.sin(t * 1.25) * 0.15 : 1.5 + Math.sin(t * 5) * 0.3;

    // balão acompanha a cabeça (redesenho a ~15 fps)
    pop = Math.min(1, pop + dt * 4);
    const ease = 1 - Math.pow(1 - pop, 3);
    const s = 0.62 * (0.35 + 0.65 * ease) * (1 + (state === 'terminou' ? Math.sin(t * 5.5) * 0.04 : 0));
    bot.head.getWorldPosition(headPos);
    parent.worldToLocal(headPos);
    balloon.position.set(headPos.x, headPos.y + 0.66, headPos.z);
    balloon.scale.set(s, s * 208 / 256, 1);
    balloon.material.opacity = ease;
    balloonAcc += dt;
    if (balloonAcc > 0.066) { balloonAcc = 0; drawBalloon(bCtx, state, t); bTex.needsUpdate = true; }

    // monitor (~12 fps) e o brilho dele na parede
    screenAcc += dt;
    if (screenAcc > 0.08) {
      screenAcc = 0;
      drawScreen(monitor.ctx, state, t, since);
      monitor.tex.needsUpdate = true;
    }
    monitor.mat.emissiveIntensity = cur.screen;
    wallGlow.copy(WARM).lerp(glowTarget, 0.35);
    room.glowMat.color.lerp(wallGlow, kc);
    room.glowMat.opacity = 0.1 + cur.screen * 0.3;
  }

  function dispose() {
    disposeTree(bot.root);
    bTex.dispose(); balloon.material.dispose();
  }

  return { update, setState, dispose, get state() { return state; } };
}

// ---------- subagente: robô menor num banquinho, com um notebook no colo ----------
export const SUB_SLOTS = [   // na frente do quarto (lado aberto, perto da câmera), em coordenadas locais
  [3.02, 3.02], [3.06, 2.12], [2.12, 3.06], [3.06, 1.25], [1.25, 3.06],
];

export function createSub(room, slotIndex) {
  const [x, z] = SUB_SLOTS[slotIndex];
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = CAM + (slotIndex % 2 ? 0.25 : -0.25) * (slotIndex ? 1 : 0); // virado para a câmera
  room.g.add(group);

  const wood = mat(0xc8733a, { roughness: 0.75 });
  const SEAT_H = 0.44;
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.05, 24), wood);
  top.position.y = SEAT_H - 0.025;
  group.add(top);
  for (let i = 0; i < 3; i++) {
    const a = i * Math.PI * 2 / 3 + 0.5;
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, SEAT_H - 0.04, 10), wood);
    leg.position.set(Math.cos(a) * 0.13, (SEAT_H - 0.04) / 2, Math.sin(a) * 0.13);
    leg.rotation.set(Math.sin(a) * 0.12, 0, -Math.cos(a) * 0.12);
    group.add(leg);
  }

  const bot = buildRobot();
  bot.root.scale.setScalar(1.0);            // menor que o agente (que usa S)
  bot.root.position.set(0, SEAT_H, -0.02);
  group.add(bot.root);
  const teal = new THREE.Color(0x6fd0c4);
  bot.glowMat.color.copy(teal); bot.glowMat.emissive.copy(teal);

  // notebook no colo
  const lap = new THREE.Group();
  const baseM = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.012, 0.14), mat(DARK));
  const lidMat = new THREE.MeshStandardMaterial({ color: 0x2a2433, emissive: 0x8fe0d6, emissiveIntensity: 0.9, roughness: 0.4 });
  const lid = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.13, 0.01), [mat(DARK), mat(DARK), mat(DARK), mat(DARK), mat(DARK), lidMat]);
  lid.position.set(0, 0.062, 0.075); lid.rotation.x = 0.3;
  lap.add(baseM, lid);
  lap.position.set(0, 0.115, 0.15);
  bot.root.add(lap);

  group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });

  const phase = Math.random() * 10;
  let pop = 0, blink = 1 + Math.random() * 3, leaving = false;
  group.scale.setScalar(0.001);

  function update(dt, time) {
    const t = time + phase;
    pop = leaving ? Math.max(0, pop - dt * 4) : Math.min(1, pop + dt * 3);
    const e = 1 - Math.pow(1 - pop, 3);
    group.scale.setScalar(Math.max(0.001, e * (1 + Math.sin(pop * Math.PI) * 0.12)));
    bot.torso.rotation.x = 0.1;
    bot.head.rotation.set(0.22 + Math.sin(t * 7) * 0.01, Math.sin(t * 0.7) * 0.12, Math.sin(t * 1.1) * 0.04);
    const ta = Math.max(0, Math.sin(t * 15)) * 0.14, tb = Math.max(0, Math.sin(t * 15 + Math.PI)) * 0.14;
    bot.armA.shoulder.rotation.set(-0.55, 0, -0.18); bot.armA.elbow.rotation.x = -1.15 + ta;
    bot.armB.shoulder.rotation.set(-0.55, 0, 0.18);  bot.armB.elbow.rotation.x = -1.15 + tb;
    blink -= dt;
    const ey = blink < 0.12 ? 0.12 : 1;
    if (blink < 0) blink = 2.5 + Math.random() * 3;
    for (const eye of bot.eyes) eye.scale.set(1, ey, 0.35);
    bot.glowMat.emissiveIntensity = 1.3 + Math.sin(t * 4) * 0.3;
    return !(leaving && pop === 0);       // false = já sumiu, pode descartar
  }
  function leave() { leaving = true; }
  function dispose() { room.g.remove(group); disposeTree(group); }
  return { update, leave, dispose, slotIndex };
}
