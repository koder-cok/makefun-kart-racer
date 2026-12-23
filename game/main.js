'use strict';
/* Sambal Sprint — an original night-market kart racer.
   Top-down canvas racing: 8 karts, 3 laps, item boxes, AI rivals,
   chili boosts, kerupuk traps and iced-tea shields. No network, no assets. */

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = 1280, H = 720;
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
function angDiff(a, b) { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }
function mulberry(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const params = new URLSearchParams(location.search);
const rng = mulberry(Number(params.get('seed') || 7));

/* ---------------- Track: closed Catmull-Rom spline ---------------- */
const CTRL = [
  [0, -720], [620, -680], [960, -380], [790, -40], [1010, 330], [660, 660],
  [170, 540], [-260, 760], [-760, 610], [-960, 240], [-700, -120],
  [-960, -460], [-560, -720]
];
const HALF_W = 118;                 // half track width in world units
const SAMPLES = [];
(function buildTrack() {
  const n = CTRL.length, per = 60;
  for (let i = 0; i < n; i++) {
    const p0 = CTRL[(i - 1 + n) % n], p1 = CTRL[i], p2 = CTRL[(i + 1) % n], p3 = CTRL[(i + 2) % n];
    for (let j = 0; j < per; j++) {
      const t = j / per, t2 = t * t, t3 = t2 * t;
      const x = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      SAMPLES.push({ x, y, s: 0, tx: 0, ty: 1, nx: 1, ny: 0 });
    }
  }
  let len = 0;
  for (let i = 0; i < SAMPLES.length; i++) {
    const a = SAMPLES[i], b = SAMPLES[(i + 1) % SAMPLES.length];
    a.s = len; len += Math.hypot(b.x - a.x, b.y - a.y);
  }
  for (let i = 0; i < SAMPLES.length; i++) {
    const a = SAMPLES[(i - 1 + SAMPLES.length) % SAMPLES.length], b = SAMPLES[(i + 1) % SAMPLES.length];
    const dx = b.x - a.x, dy = b.y - a.y, m = Math.hypot(dx, dy) || 1;
    SAMPLES[i].tx = dx / m; SAMPLES[i].ty = dy / m;
    SAMPLES[i].nx = -dy / m; SAMPLES[i].ny = dx / m;
  }
  SAMPLES.total = len;
})();
const TRACK_LEN = SAMPLES.total;
function pointAt(s, lateral) {
  s = ((s % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
  let lo = 0, hi = SAMPLES.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (SAMPLES[mid].s <= s) lo = mid; else hi = mid - 1; }
  const a = SAMPLES[lo], b = SAMPLES[(lo + 1) % SAMPLES.length];
  const seg = ((b.s - a.s + TRACK_LEN) % TRACK_LEN) || 1;
  const t = clamp((s - a.s) / seg, 0, 1);
  return {
    x: lerp(a.x, b.x, t) + a.nx * lateral,
    y: lerp(a.y, b.y, t) + a.ny * lateral,
    angle: Math.atan2(a.ty, a.tx), idx: lo
  };
}
function nearestOnTrack(kart) {
  let best = kart.idx || 0, bestD = Infinity;
  for (let o = -70; o <= 90; o++) {
    const i = (kart.idx + o + SAMPLES.length * 2) % SAMPLES.length;
    const p = SAMPLES[i], d = (p.x - kart.x) ** 2 + (p.y - kart.y) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  kart.idx = best;
  const p = SAMPLES[best];
  kart.lateral = (kart.x - p.x) * p.nx + (kart.y - p.y) * p.ny;
  return p.s;
}

/* ---------------- Racers ---------------- */
const RACERS = [
  { name: 'YOU · Rara', body: '#e63946', trim: '#ffd166', helmet: '#fff3b0', skill: 1 },
  { name: 'Bimo', body: '#4361ee', trim: '#90e0ef', helmet: '#caf0f8', skill: 0.97 },
  { name: 'Sinta', body: '#f72585', trim: '#ffe5ec', helmet: '#fff0f3', skill: 0.95 },
  { name: 'Dimas', body: '#2a9d8f', trim: '#e9c46a', helmet: '#fefae0', skill: 0.93 },
  { name: 'Putri', body: '#9b5de5', trim: '#f1c0e8', helmet: '#ffe5ec', skill: 0.91 },
  { name: 'Eko', body: '#fb8500', trim: '#023047', helmet: '#ffb703', skill: 0.89 },
  { name: 'Nadia', body: '#06d6a0', trim: '#073b4c', helmet: '#e0fbfc', skill: 0.87 },
  { name: 'Fajar', body: '#ffd60a', trim: '#003566', helmet: '#ffffff', skill: 0.85 }
];
const ITEMS = [
  { id: 'chili', label: 'SAMBAL BOOST', icon: '🌶', color: '#e63946' },
  { id: 'trap', label: 'KERUPUK TRAP', icon: '◎', color: '#f4a261' },
  { id: 'shield', label: 'ES TEH SHIELD', icon: '◍', color: '#48cae4' }
];
const LAPS = 3;
let karts = [], boxes = [], traps = [], particles = [], floaters = [];
let state = 'title';            // title | countdown | race | finished
let countdown = 0, raceTime = 0, paused = false, soundOn = true, shake = 0;
let cam = { x: 0, y: -720, zoom: 0.92 };
const keys = {};
const shot = params.get('shot');

function makeKart(i, gridS, lateral) {
  const p = pointAt(gridS, lateral);
  return {
    ...RACERS[i], i, x: p.x, y: p.y, angle: p.angle, speed: 0, idx: p.idx,
    s: gridS, lap: 1, progress: gridS, lateral, item: null, itemTimer: 0,
    boost: 0, spin: 0, shield: 0, finished: false, finishTime: 0,
    lane: lateral, wobble: rng() * TAU, drift: 0, place: i + 1, aiUseAt: 0
  };
}
function resetRace() {
  karts = RACERS.map((_, i) => {
    const row = Math.floor(i / 2), col = i % 2;
    return makeKart(i, -70 - row * 86, col === 0 ? -52 : 52);
  });
  boxes = [];
  for (const frac of [0.10, 0.30, 0.52, 0.74, 0.92]) {
    for (const lat of [-58, 0, 58]) boxes.push({ s: frac * TRACK_LEN, lat, active: true, respawn: 0, spin: rng() * TAU });
  }
  traps = []; particles = []; floaters = [];
  raceTime = 0; shake = 0;
  updatePlaces();
  const p = karts[0]; cam.x = p.x; cam.y = p.y;
}
function startRace() { resetRace(); state = 'countdown'; countdown = 3.6; beep(440, 0.12); }

/* ---------------- Sound (tiny WebAudio blips) ---------------- */
let audio = null;
function beep(freq, dur, type = 'square', vol = 0.05) {
  if (!soundOn) return;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + dur);
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + dur);
  } catch (e) { /* sound is optional */ }
}

/* ---------------- Race logic ---------------- */
function updatePlaces() {
  const order = [...karts].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1; if (b.finished) return 1;
    return b.progress - a.progress;
  });
  order.forEach((k, i) => k.place = i + 1);
  return order;
}
function giveItem(k) {
  if (k.item) return;
  k.item = ITEMS[Math.floor(rng() * ITEMS.length)];
  k.aiUseAt = raceTime + 1 + rng() * 3;
  if (k.i === 0) { floater(k.x, k.y - 60, k.item.label + '!', k.item.color); beep(880, 0.1, 'triangle', 0.06); }
}
function useItem(k) {
  if (!k.item || k.finished) return;
  const item = k.item; k.item = null;
  if (item.id === 'chili') {
    k.boost = 2.2; burst(k.x, k.y, '#ff7b00', 26);
    if (k.i === 0) { floater(k.x, k.y - 70, 'SAMBAL BOOST!', '#ff5964'); beep(220, 0.35, 'sawtooth', 0.05); }
  } else if (item.id === 'trap') {
    traps.push({ x: k.x - Math.cos(k.angle) * 52, y: k.y - Math.sin(k.angle) * 52, owner: k.i, life: 25 });
    if (k.i === 0) floater(k.x, k.y - 70, 'KERUPUK DROPPED', '#f4a261');
  } else {
    k.shield = 7;
    if (k.i === 0) { floater(k.x, k.y - 70, 'ES TEH SHIELD!', '#48cae4'); beep(660, 0.2, 'sine', 0.06); }
  }
}
function burst(x, y, color, n) {
  for (let i = 0; i < n; i++) particles.push({
    x, y, vx: (rng() - 0.5) * 320, vy: (rng() - 0.5) * 320,
    life: 0.5 + rng() * 0.6, color, r: 3 + rng() * 5
  });
}
function floater(x, y, text, color) { floaters.push({ x, y, text, color, life: 1.6 }); }

function stepKart(k, dt) {
  const prevS = k.s;
  k.s = nearestOnTrack(k);
  let ds = k.s - prevS;
  if (ds < -TRACK_LEN / 2) ds += TRACK_LEN;
  if (ds > TRACK_LEN / 2) ds -= TRACK_LEN;
  if (state === 'race' && !k.finished) {
    k.progress += ds;
    const newLap = Math.floor(k.progress / TRACK_LEN) + 1;
    if (newLap > k.lap && newLap <= LAPS) {
      k.lap = newLap;
      if (k.i === 0) { floater(k.x, k.y - 80, newLap === LAPS ? 'FINAL LAP!' : 'LAP ' + newLap, '#ffd166'); beep(1046, 0.18, 'triangle', 0.07); }
    }
    if (k.progress >= LAPS * TRACK_LEN) {
      k.finished = true; k.finishTime = raceTime; k.lap = LAPS;
      burst(k.x, k.y, k.body, 40);
      if (k.i === 0) { state = 'finished'; beep(784, 0.4, 'triangle', 0.08); }
    }
  }
  k.boost = Math.max(0, k.boost - dt);
  k.shield = Math.max(0, k.shield - dt);
  if (k.spin > 0) { k.spin -= dt; k.angle += dt * 11; k.speed = lerp(k.speed, 0, dt * 4); }
}

function drivePlayer(k, dt) {
  const up = keys.ArrowUp || keys.KeyW, down = keys.ArrowDown || keys.KeyS;
  const left = keys.ArrowLeft || keys.KeyA, right = keys.ArrowRight || keys.KeyD;
  const drifting = (keys.ShiftLeft || keys.ShiftRight) && Math.abs(k.speed) > 180 && (left || right);
  k.drift = lerp(k.drift, drifting ? (left ? -1 : 1) : 0, dt * 8);
  const off = Math.abs(k.lateral) > HALF_W;
  const top = (k.boost > 0 ? 565 : 430) * (off ? 0.52 : 1);
  if (k.spin <= 0) {
    if (up) k.speed += (k.boost > 0 ? 430 : 300) * dt;
    else if (down) k.speed -= 340 * dt;
    else k.speed = lerp(k.speed, 0, dt * (off ? 1.5 : 0.55));
    const steer = (left ? -1 : 0) + (right ? 1 : 0);
    const grip = clamp(Math.abs(k.speed) / 150, 0, 1);
    k.angle += steer * dt * (drifting ? 3.1 : 2.15) * grip * Math.sign(k.speed || 1);
  }
  k.speed = clamp(k.speed, -150, top + (k.speed > top ? -dt * 260 : 0));
  if (k.boost > 0 && rng() < 0.75) particles.push({
    x: k.x - Math.cos(k.angle) * 34, y: k.y - Math.sin(k.angle) * 34,
    vx: -Math.cos(k.angle) * 160 + (rng() - 0.5) * 60, vy: -Math.sin(k.angle) * 160 + (rng() - 0.5) * 60,
    life: 0.35, color: rng() < 0.5 ? '#ff7b00' : '#ffd166', r: 6 + rng() * 7
  });
}
function driveAI(k, dt) {
  if (k.spin > 0) return;
  const ahead = 150 + Math.abs(k.speed) * 0.55;
  const laneTarget = clamp(k.lane + Math.sin(raceTime * 0.45 + k.wobble) * 34, -72, 72);
  const target = pointAt(k.s + ahead, laneTarget);
  const want = Math.atan2(target.y - k.y, target.x - k.x);
  const diff = angDiff(want, k.angle);
  k.angle += clamp(diff, -2.0 * dt, 2.0 * dt);
  const curve = clamp(1 - Math.abs(diff) * 0.85, 0.42, 1);
  const rubber = clamp(1 + (karts[0].progress - k.progress) / 5200, 0.92, 1.10);
  const off = Math.abs(k.lateral) > HALF_W;
  const top = (k.boost > 0 ? 545 : 432 * k.skill) * curve * rubber * (off ? 0.55 : 1);
  k.speed = lerp(k.speed, k.finished ? 190 : top, dt * (k.speed < top ? 0.85 : 2.2));
  if (k.item && raceTime >= k.aiUseAt) useItem(k);
}
function moveKart(k, dt) {
  k.x += Math.cos(k.angle) * k.speed * dt;
  k.y += Math.sin(k.angle) * k.speed * dt;
  stepKart(k, dt);
}
function collide() {
  for (let i = 0; i < karts.length; i++) for (let j = i + 1; j < karts.length; j++) {
    const a = karts[i], b = karts[j];
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    if (d > 0 && d < 54) {
      const push = (54 - d) / 2, ux = dx / d, uy = dy / d;
      a.x -= ux * push; a.y -= uy * push; b.x += ux * push; b.y += uy * push;
      const avg = (a.speed + b.speed) / 2;
      a.speed = lerp(a.speed, avg, 0.35); b.speed = lerp(b.speed, avg, 0.35);
      if (a.i === 0 || b.i === 0) shake = Math.max(shake, 3);
    }
  }
}
function update(dt) {
  if (paused) return;
  if (state === 'countdown') {
    const before = Math.ceil(countdown);
    countdown -= dt;
    if (Math.ceil(countdown) !== before && countdown > 0) beep(440, 0.12);
    if (countdown <= 0) { state = 'race'; beep(880, 0.3, 'triangle', 0.08); floater(karts[0].x, karts[0].y - 90, 'GO!', '#06d6a0'); }
  }
  if (state === 'race' || state === 'finished') {
    raceTime += dt;
    for (const k of karts) {
      if (k.i === 0 && state === 'race') drivePlayer(k, dt); else driveAI(k, dt);
      moveKart(k, dt);
    }
    collide();
    for (const box of boxes) {
      if (!box.active) { box.respawn -= dt; if (box.respawn <= 0) box.active = true; continue; }
      const p = pointAt(box.s, box.lat);
      for (const k of karts) {
        if (!k.item && !k.finished && Math.hypot(k.x - p.x, k.y - p.y) < 46) {
          box.active = false; box.respawn = 6; giveItem(k); burst(p.x, p.y, '#ffd166', 14); break;
        }
      }
    }
    traps = traps.filter(t => (t.life -= dt) > 0);
    for (const t of traps) for (const k of karts) {
      if (k.i !== t.owner && k.spin <= 0 && Math.hypot(k.x - t.x, k.y - t.y) < 40) {
        t.life = 0;
        if (k.shield > 0) { k.shield = 0; burst(k.x, k.y, '#48cae4', 20); }
        else { k.spin = 1.15; burst(k.x, k.y, '#f4a261', 22); if (k.i === 0) { shake = 7; beep(160, 0.3, 'sawtooth', 0.06); } }
      }
    }
    updatePlaces();
  }
  particles = particles.filter(p => (p.life -= dt) > 0);
  for (const p of particles) { p.x += p.vx * dt; p.y += p.vy * dt; }
  floaters = floaters.filter(f => (f.life -= dt) > 0);
  for (const f of floaters) f.y -= 42 * dt;
  const p = karts[0];
  cam.x = lerp(cam.x, p.x + Math.cos(p.angle) * 90, 1 - Math.pow(0.001, dt));
  cam.y = lerp(cam.y, p.y + Math.sin(p.angle) * 90, 1 - Math.pow(0.001, dt));
  shake = Math.max(0, shake - dt * 22);
}

/* ---------------- Drawing ---------------- */
function worldToScreen(x, y) {
  return [(x - cam.x) * cam.zoom + W / 2, (y - cam.y) * cam.zoom + H / 2];
}
function trackPath(width, style) {
  ctx.strokeStyle = style; ctx.lineWidth = width * cam.zoom;
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.beginPath();
  SAMPLES.forEach((p, i) => {
    const [x, y] = worldToScreen(p.x, p.y);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.closePath(); ctx.stroke();
}
const DECOR = [];
(function makeDecor() {
  const r = mulberry(99);
  for (let i = 0; i < 150; i++) {
    const s = r() * TRACK_LEN, side = r() < 0.5 ? -1 : 1;
    const lat = side * (HALF_W + 78 + r() * 240);
    const p = pointAt(s, lat);
    DECOR.push({ x: p.x, y: p.y, kind: r(), hue: r(), size: 0.7 + r() * 0.9, angle: r() * TAU });
  }
})();
function drawDecor(d) {
  const [x, y] = worldToScreen(d.x, d.y);
  if (x < -140 || x > W + 140 || y < -140 || y > H + 140) return;
  const z = cam.zoom * d.size;
  ctx.save(); ctx.translate(x, y); ctx.rotate(d.angle);
  if (d.kind < 0.42) {                       // market stall with striped awning
    ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.fillRect(-34 * z, -20 * z + 7 * z, 68 * z, 44 * z);
    ctx.fillStyle = '#7f4f24'; ctx.fillRect(-32 * z, -18 * z, 64 * z, 40 * z);
    const cols = ['#e63946', '#ffb703', '#2a9d8f', '#4361ee', '#f72585'];
    for (let i = 0; i < 6; i++) { ctx.fillStyle = i % 2 ? '#fff8e7' : cols[Math.floor(d.hue * 5)]; ctx.fillRect((-36 + i * 12) * z, -30 * z, 12 * z, 20 * z); }
    ctx.fillStyle = '#ffd166';
    for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.arc((-24 + i * 16) * z, 8 * z, 5 * z, 0, TAU); ctx.fill(); }
  } else if (d.kind < 0.78) {                // tree with lantern dots
    ctx.fillStyle = '#14532d'; ctx.beginPath(); ctx.arc(0, 0, 34 * z, 0, TAU); ctx.fill();
    ctx.fillStyle = '#1b7a43'; ctx.beginPath(); ctx.arc(-9 * z, -8 * z, 24 * z, 0, TAU); ctx.fill();
    ctx.fillStyle = '#ffd166';
    for (let i = 0; i < 6; i++) { const a = i * 1.15 + d.hue * 6; ctx.beginPath(); ctx.arc(Math.cos(a) * 20 * z, Math.sin(a) * 20 * z, 3.4 * z, 0, TAU); ctx.fill(); }
  } else {                                   // glowing lantern pole
    ctx.strokeStyle = '#3b2f2f'; ctx.lineWidth = 5 * z;
    ctx.beginPath(); ctx.moveTo(0, 24 * z); ctx.lineTo(0, -22 * z); ctx.stroke();
    const cols = ['#ff5964', '#ffd166', '#06d6a0', '#48cae4', '#f72585'];
    ctx.fillStyle = cols[Math.floor(d.hue * 5)];
    ctx.beginPath(); ctx.ellipse(0, -30 * z, 13 * z, 17 * z, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,240,180,.85)';
    ctx.beginPath(); ctx.ellipse(0, -30 * z, 6 * z, 10 * z, 0, 0, TAU); ctx.fill();
  }
  ctx.restore();
}
function drawStartLine() {
  const p = pointAt(0, 0), a = pointAt(0, -HALF_W), b = pointAt(0, HALF_W);
  ctx.save();
  const [x, y] = worldToScreen(p.x, p.y);
  ctx.translate(x, y); ctx.rotate(p.angle); ctx.scale(cam.zoom, cam.zoom);
  const rows = 8, cols = 4, cw = (HALF_W * 2) / rows, ch = 15;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    ctx.fillStyle = (r + c) % 2 ? '#111' : '#fff';
    ctx.fillRect(-ch * 2 + c * ch, -HALF_W + r * cw, ch, cw);
  }
  // gantry banner
  ctx.fillStyle = '#26324d'; ctx.fillRect(-12, -HALF_W - 46, 24, 34); ctx.fillRect(-12, HALF_W + 12, 24, 34);
  ctx.restore();
  void a; void b;
}
function drawBox(box, time) {
  if (!box.active) return;
  const p = pointAt(box.s, box.lat);
  const [x, y] = worldToScreen(p.x, p.y);
  if (x < -70 || x > W + 70 || y < -70 || y > H + 70) return;
  const bob = Math.sin(time * 3 + box.spin) * 5, z = cam.zoom;
  ctx.save(); ctx.translate(x, y + bob * z); ctx.rotate(Math.sin(time * 2 + box.spin) * 0.16);
  ctx.fillStyle = 'rgba(255,183,3,.30)'; ctx.beginPath(); ctx.arc(0, 0, 42 * z, 0, TAU); ctx.fill();
  ctx.fillStyle = '#ffb703'; ctx.strokeStyle = '#fff3b0'; ctx.lineWidth = 4 * z;
  ctx.beginPath(); ctx.roundRect(-27 * z, -27 * z, 54 * z, 54 * z, 11 * z); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#7c2d12'; ctx.font = `900 ${40 * z}px Verdana`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('?', 0, 2 * z);
  ctx.restore();
}
function drawKart(k, time) {
  const [x, y] = worldToScreen(k.x, k.y);
  if (x < -120 || x > W + 120 || y < -120 || y > H + 120) return;
  const z = cam.zoom;
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = 'rgba(0,0,0,.35)';
  ctx.beginPath(); ctx.ellipse(4 * z, 9 * z, 38 * z, 25 * z, k.angle, 0, TAU); ctx.fill();
  if (k.shield > 0) {
    ctx.strokeStyle = 'rgba(72,202,228,.9)'; ctx.lineWidth = 5 * z;
    ctx.beginPath(); ctx.arc(0, 0, 50 * z, 0, TAU); ctx.stroke();
    ctx.fillStyle = 'rgba(72,202,228,.16)'; ctx.beginPath(); ctx.arc(0, 0, 50 * z, 0, TAU); ctx.fill();
  }
  ctx.rotate(k.angle + k.drift * 0.35);
  // wheels
  ctx.fillStyle = '#141414';
  for (const [wx, wy] of [[24, -25], [24, 25], [-24, -27], [-24, 27]]) {
    ctx.beginPath(); ctx.roundRect((wx - 11) * z, (wy - 8) * z, 22 * z, 16 * z, 6 * z); ctx.fill();
    ctx.fillStyle = '#9ca3af'; ctx.beginPath(); ctx.arc(wx * z, wy * z, 4.5 * z, 0, TAU); ctx.fill(); ctx.fillStyle = '#141414';
  }
  // body
  ctx.fillStyle = k.body; ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.lineWidth = 3 * z;
  ctx.beginPath(); ctx.roundRect(-36 * z, -24 * z, 74 * z, 48 * z, 17 * z); ctx.fill(); ctx.stroke();
  ctx.fillStyle = k.trim;
  ctx.beginPath(); ctx.roundRect(8 * z, -19 * z, 27 * z, 38 * z, 12 * z); ctx.fill();       // nose
  ctx.beginPath(); ctx.roundRect(-42 * z, -29 * z, 13 * z, 58 * z, 6 * z); ctx.fill();       // spoiler
  ctx.fillStyle = '#22223b';
  ctx.beginPath(); ctx.roundRect(-22 * z, -16 * z, 30 * z, 32 * z, 10 * z); ctx.fill();      // seat
  // driver: suit + helmet with visor
  ctx.fillStyle = k.trim; ctx.beginPath(); ctx.arc(-8 * z, 0, 14 * z, 0, TAU); ctx.fill();
  ctx.fillStyle = k.helmet; ctx.strokeStyle = 'rgba(0,0,0,.4)';
  ctx.beginPath(); ctx.arc(-6 * z, 0, 12.5 * z, 0, TAU); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#14213d';
  ctx.beginPath(); ctx.ellipse(1 * z, 0, 7 * z, 10 * z, 0, -1.25, 1.25); ctx.fill();
  ctx.fillStyle = k.body; ctx.fillRect(-16 * z, -3 * z, 12 * z, 6 * z);                      // helmet stripe
  ctx.restore();
  // name tag
  ctx.save(); ctx.translate(x, y - 52 * z);
  ctx.font = `700 ${Math.max(12, 15 * z)}px Verdana`; ctx.textAlign = 'center';
  const label = k.i === 0 ? '▼ YOU' : k.name;
  const w = ctx.measureText(label).width + 16;
  ctx.fillStyle = k.i === 0 ? 'rgba(230,57,70,.92)' : 'rgba(10,14,28,.72)';
  ctx.beginPath(); ctx.roundRect(-w / 2, -13, w, 24, 12); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(label, 0, 0);
  ctx.restore();
  void time;
}
function panel(x, y, w, h, alpha = 0.72) {
  ctx.fillStyle = `rgba(9,13,28,${alpha})`;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 16); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 2; ctx.stroke();
}
function fmtTime(t) {
  const m = Math.floor(t / 60), s = t - m * 60;
  return m + ':' + s.toFixed(1).padStart(4, '0');
}
function drawHUD(time) {
  const p = karts[0];
  // position + lap, top-left
  panel(18, 16, 252, 104);
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffd166'; ctx.font = '900 54px Verdana';
  ctx.fillText(p.place + suffix(p.place), 36, 74);
  ctx.fillStyle = '#fff'; ctx.font = '800 25px Verdana';
  ctx.fillText('LAP ' + Math.min(p.lap, LAPS) + '/' + LAPS, 140, 58);
  ctx.font = '700 19px Verdana'; ctx.fillStyle = '#b8c4e0';
  ctx.fillText(fmtTime(raceTime), 140, 88);
  // item slot, top-center
  panel(W / 2 - 130, 16, 260, 78);
  ctx.textAlign = 'center';
  if (p.item) {
    ctx.font = '34px Verdana'; ctx.fillText(p.item.icon, W / 2 - 82, 68);
    ctx.fillStyle = p.item.color; ctx.font = '900 21px Verdana';
    ctx.fillText(p.item.label, W / 2 + 24, 52);
    ctx.fillStyle = '#fff'; ctx.font = '700 15px Verdana';
    ctx.fillText('SPACE to use', W / 2 + 24, 76);
  } else {
    ctx.fillStyle = '#8fa3c8'; ctx.font = '800 19px Verdana';
    ctx.fillText('ITEM — hit a ? box', W / 2, 62);
  }
  // speed, bottom-right
  panel(W - 218, H - 112, 200, 94);
  ctx.textAlign = 'right';
  ctx.fillStyle = p.boost > 0 ? '#ff7b00' : '#fff'; ctx.font = '900 52px Verdana';
  ctx.fillText(String(Math.round(Math.abs(p.speed) * 0.36)), W - 74, H - 48);
  ctx.fillStyle = '#b8c4e0'; ctx.font = '800 18px Verdana';
  ctx.fillText('km/h', W - 34, H - 48);
  if (p.boost > 0) { ctx.fillStyle = '#ff5964'; ctx.font = '900 17px Verdana'; ctx.fillText('🌶 BOOST!', W - 34, H - 88); }
  drawMinimap();
  void time;
}
function suffix(n) { return n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'; }
function drawMinimap() {
  const mx = 18, my = H - 196, mw = 218, mh = 178;
  panel(mx, my, mw, mh, 0.62);
  const sx = v => mx + mw / 2 + v * 0.088, sy = v => my + mh / 2 + v * 0.088;
  ctx.strokeStyle = '#e5e7eb'; ctx.lineWidth = 7; ctx.lineJoin = 'round';
  ctx.beginPath();
  SAMPLES.forEach((p, i) => i === 0 ? ctx.moveTo(sx(p.x), sy(p.y)) : ctx.lineTo(sx(p.x), sy(p.y)));
  ctx.closePath(); ctx.stroke();
  for (const k of [...karts].reverse()) {
    ctx.fillStyle = k.body; ctx.strokeStyle = k.i === 0 ? '#fff' : 'rgba(0,0,0,.5)';
    ctx.lineWidth = k.i === 0 ? 3 : 1.5;
    ctx.beginPath(); ctx.arc(sx(k.x), sy(k.y), k.i === 0 ? 8 : 6, 0, TAU); ctx.fill(); ctx.stroke();
  }
}
function drawTitle() {
  ctx.fillStyle = 'rgba(8,10,24,.45)'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.font = '900 92px Verdana';
  ctx.lineWidth = 14; ctx.strokeStyle = '#7c2d12';
  ctx.strokeText('SAMBAL SPRINT', W / 2, 196);
  ctx.fillStyle = '#ffd166'; ctx.fillText('SAMBAL SPRINT', W / 2, 196);
  ctx.font = '800 30px Verdana'; ctx.fillStyle = '#fff';
  ctx.fillText('🌶 Night-market kart racing · 8 racers · 3 laps 🌶', W / 2, 248);
  panel(W / 2 - 330, 292, 660, 196, 0.82);
  ctx.font = '700 24px Verdana'; ctx.fillStyle = '#e5ecff';
  const lines = [
    'Drive  W A S D / Arrow keys      Drift  Shift',
    'Use item  Space      Pause  P      Restart  R',
    'Hit ? boxes: 🌶 Sambal Boost · ◎ Kerupuk Trap · ◍ Es Teh Shield',
    'Cross the finish first — grass is slow, curbs are friendly!'
  ];
  lines.forEach((l, i) => ctx.fillText(l, W / 2, 342 + i * 40));
  ctx.font = '900 30px Verdana'; ctx.fillStyle = '#06d6a0';
  ctx.fillText('Press ENTER or click ▶ Start Race', W / 2, 556);
}
function drawCountdown() {
  const n = Math.ceil(countdown);
  ctx.textAlign = 'center';
  ctx.font = '900 170px Verdana';
  ctx.lineWidth = 20; ctx.strokeStyle = 'rgba(9,13,28,.85)';
  const label = n >= 1 ? String(n) : 'GO!';
  ctx.strokeText(label, W / 2, H / 2 + 40);
  ctx.fillStyle = n === 1 ? '#06d6a0' : '#ffd166';
  ctx.fillText(label, W / 2, H / 2 + 40);
  ctx.font = '800 27px Verdana'; ctx.fillStyle = '#fff';
  ctx.fillText('Sambal Sprint · 3 laps · good luck, Rara!', W / 2, 92);
}
function drawResults() {
  const order = updatePlaces();
  ctx.fillStyle = 'rgba(8,10,24,.52)'; ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 320, 92, 640, 500, 0.9);
  ctx.textAlign = 'center';
  const won = order[0].i === 0;
  ctx.font = '900 54px Verdana'; ctx.fillStyle = won ? '#ffd166' : '#fff';
  ctx.fillText(won ? '🏆 YOU WIN!' : '🏁 FINISH — ' + karts[0].place + suffix(karts[0].place), W / 2, 168);
  ctx.font = '700 21px Verdana'; ctx.fillStyle = '#b8c4e0';
  ctx.fillText('Sambal Sprint · your time ' + fmtTime(karts[0].finishTime || raceTime), W / 2, 204);
  order.forEach((k, i) => {
    const y = 252 + i * 40;
    if (k.i === 0) { ctx.fillStyle = 'rgba(230,57,70,.35)'; ctx.beginPath(); ctx.roundRect(W / 2 - 280, y - 27, 560, 36, 10); ctx.fill(); }
    ctx.fillStyle = k.body; ctx.beginPath(); ctx.arc(W / 2 - 238, y - 8, 13, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
    ctx.textAlign = 'left'; ctx.fillStyle = '#fff'; ctx.font = '800 23px Verdana';
    ctx.fillText((i + 1) + '.  ' + k.name, W / 2 - 208, y);
    ctx.textAlign = 'right'; ctx.fillStyle = '#b8c4e0'; ctx.font = '700 20px Verdana';
    ctx.fillText(k.finished ? fmtTime(k.finishTime) : 'lap ' + Math.min(k.lap, LAPS), W / 2 + 252, y);
    ctx.textAlign = 'center';
  });
  ctx.font = '900 25px Verdana'; ctx.fillStyle = '#06d6a0';
  ctx.fillText('Press R or ▶ Start Race to race again', W / 2, 562);
}
function render(time) {
  ctx.save();
  if (shake > 0) ctx.translate((rng() - 0.5) * shake, (rng() - 0.5) * shake);
  // night-market ground: deep green with mowed stripes
  ctx.fillStyle = '#1d4d2b'; ctx.fillRect(-20, -20, W + 40, H + 40);
  ctx.fillStyle = 'rgba(255,255,255,.045)';
  const stripe = 120 * cam.zoom, off = ((-cam.x * cam.zoom) % (stripe * 2) + stripe * 2) % (stripe * 2);
  for (let x = off - stripe * 2; x < W + stripe; x += stripe * 2) ctx.fillRect(x, 0, stripe, H);
  for (const d of DECOR) if (d.kind >= 0.42) drawDecor(d);
  // curbs then asphalt then centre dashes
  trackPath(HALF_W * 2 + 34, '#e63946');
  ctx.setLineDash([46 * cam.zoom, 46 * cam.zoom]); ctx.lineDashOffset = 46 * cam.zoom;
  trackPath(HALF_W * 2 + 34, '#f8f9fa');
  ctx.setLineDash([]);
  trackPath(HALF_W * 2, '#3d4457');
  trackPath(HALF_W * 2 - 26, '#454e63');
  ctx.setLineDash([34 * cam.zoom, 40 * cam.zoom]);
  trackPath(7, 'rgba(255,209,102,.9)');
  ctx.setLineDash([]);
  drawStartLine();
  for (const d of DECOR) if (d.kind < 0.42) drawDecor(d);
  for (const t of traps) {
    const [x, y] = worldToScreen(t.x, t.y), z = cam.zoom;
    ctx.save(); ctx.translate(x, y);
    ctx.fillStyle = '#f6bd60'; ctx.strokeStyle = '#9c6644'; ctx.lineWidth = 3 * z;
    ctx.beginPath(); ctx.arc(0, 0, 21 * z, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#e76f51';
    for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.arc((rng() - 0.5) * 18 * z, (rng() - 0.5) * 18 * z, 5 * z, 0, TAU); ctx.stroke(); }
    ctx.restore();
  }
  for (const box of boxes) drawBox(box, time);
  for (const p of particles) {
    const [x, y] = worldToScreen(p.x, p.y);
    ctx.globalAlpha = clamp(p.life * 1.6, 0, 1);
    ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(x, y, p.r * cam.zoom, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (const k of [...karts].sort((a, b) => a.y - b.y)) drawKart(k, time);
  ctx.textAlign = 'center';
  for (const f of floaters) {
    const [x, y] = worldToScreen(f.x, f.y);
    ctx.globalAlpha = clamp(f.life, 0, 1);
    ctx.font = '900 30px Verdana'; ctx.lineWidth = 7; ctx.strokeStyle = 'rgba(9,13,28,.85)';
    ctx.strokeText(f.text, x, y); ctx.fillStyle = f.color; ctx.fillText(f.text, x, y);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
  if (state !== 'title') drawHUD(time);
  if (state === 'title') drawTitle();
  if (state === 'countdown') drawCountdown();
  if (state === 'finished') drawResults();
  if (paused && state !== 'title') {
    ctx.fillStyle = 'rgba(8,10,24,.5)'; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center'; ctx.font = '900 64px Verdana'; ctx.fillStyle = '#fff';
    ctx.fillText('PAUSED', W / 2, H / 2);
    ctx.font = '700 23px Verdana'; ctx.fillText('Press P to keep racing', W / 2, H / 2 + 46);
  }
}

/* ---------------- Shot setups (deterministic screenshots) ---------------- */
function placeKart(k, s, lat, speed, lap, progressExtra) {
  const p = pointAt(s, lat);
  k.x = p.x; k.y = p.y; k.angle = p.angle; k.idx = p.idx; k.s = ((s % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
  k.lateral = lat; k.speed = speed; k.lap = lap;
  k.progress = (lap - 1) * TRACK_LEN + k.s + (progressExtra || 0);
}
function setupShot(name) {
  resetRace();
  if (name === 'grid') {
    state = 'countdown'; countdown = 2.4;
    cam.x = karts[3].x; cam.y = karts[3].y - 40; cam.zoom = 0.86;
  } else if (name === 'item') {
    state = 'race'; raceTime = 74.2;
    const s = TRACK_LEN * 0.52;
    placeKart(karts[0], s, -30, 470, 2); karts[0].boost = 1.6; karts[0].item = null;
    placeKart(karts[1], s + 120, 44, 390, 2);
    placeKart(karts[2], s - 130, 40, 375, 2);
    placeKart(karts[3], s - 260, -48, 360, 2);
    for (let i = 4; i < 8; i++) placeKart(karts[i], s - 420 - i * 90, (i % 2 ? 46 : -46), 340, 2);
    traps.push({ x: karts[2].x - 70, y: karts[2].y + 30, owner: 0, life: 20 });
    floater(karts[0].x, karts[0].y - 95, 'SAMBAL BOOST!', '#ff5964');
    burst(karts[0].x - 40, karts[0].y, '#ff7b00', 22);
    cam.x = karts[0].x + 60; cam.y = karts[0].y; cam.zoom = 0.95;
    updatePlaces();
  } else if (name === 'finish') {
    state = 'finished'; raceTime = 168.4;
    const s = TRACK_LEN * 0.995;
    placeKart(karts[0], s + 60, -20, 300, 3);
    karts[0].finished = true; karts[0].finishTime = 168.4; karts[0].progress = 3 * TRACK_LEN + 60;
    const times = [171.2, 174.8, 179.5];
    for (let i = 1; i < 8; i++) {
      placeKart(karts[i], s - i * 150, (i % 2 ? 44 : -44), 320, 3);
      if (i <= 3) { karts[i].finished = true; karts[i].finishTime = times[i - 1]; karts[i].progress = 3 * TRACK_LEN - i * 40; }
    }
    burst(karts[0].x, karts[0].y - 40, '#ffd166', 36);
    cam.x = karts[0].x; cam.y = karts[0].y; cam.zoom = 0.9;
    updatePlaces();
  } else { // cover: mid-race pack, player boosting toward item boxes
    state = 'race'; raceTime = 96.7;
    const s = TRACK_LEN * 0.10 - 260;
    placeKart(karts[0], s, -26, 492, 2); karts[0].boost = 1.8; karts[0].item = ITEMS[0];
    placeKart(karts[1], s + 150, 48, 398, 2);
    placeKart(karts[2], s - 140, 52, 384, 2); karts[2].shield = 5;
    placeKart(karts[3], s - 280, -52, 366, 2);
    placeKart(karts[4], s + 330, -44, 402, 2);
    placeKart(karts[5], s - 430, 30, 350, 2);
    placeKart(karts[6], s - 580, -38, 338, 2);
    placeKart(karts[7], s - 730, 44, 326, 2);
    burst(karts[0].x - 45, karts[0].y + 10, '#ff7b00', 20);
    floater(karts[0].x, karts[0].y - 100, 'LAP 2/3', '#ffd166');
    cam.x = karts[0].x + 130; cam.y = karts[0].y + 30; cam.zoom = 0.82;
    updatePlaces();
  }
}

/* ---------------- Input + main loop ---------------- */
addEventListener('keydown', e => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  keys[e.code] = true;
  if (e.code === 'Enter' && state === 'title') startRace();
  if (e.code === 'KeyR' && state !== 'title') startRace();
  if (e.code === 'KeyP' && state !== 'title') paused = !paused;
  if (e.code === 'Space' && state === 'race') useItem(karts[0]);
});
addEventListener('keyup', e => keys[e.code] = false);
canvas.addEventListener('pointerdown', () => {
  if (state === 'title') startRace();
  else if (state === 'race') useItem(karts[0]);
});
document.getElementById('startBtn').addEventListener('click', startRace);
document.getElementById('pauseBtn').addEventListener('click', () => { if (state !== 'title') paused = !paused; });
document.getElementById('soundBtn').addEventListener('click', e => {
  soundOn = !soundOn; e.target.textContent = 'Sound: ' + (soundOn ? 'On' : 'Off');
});

resetRace();
if (shot) setupShot(shot);
let last = performance.now();
function frame(now) {
  const dt = clamp((now - last) / 1000, 0, 0.05);
  last = now;
  if (!shot) update(dt);
  render(now / 1000);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
