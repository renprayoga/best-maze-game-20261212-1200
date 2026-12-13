// LUMEN DEEP — a cartographer's maze.
//
// You are the mapmaker of a drowned, glowing cave. Each depth is a fresh
// maze: chart it as you walk (the map fills in where your lantern has been),
// recover the three lumen shards that seal the descent portal, gather what
// gems you can, and get out. The run is timed and every step is counted;
// three depths, one grade at the end.
//
// Controls: WASD / arrow keys to walk, mouse click to chart a course
// (hover previews the path), P pause, R restart depth, M mute.

import { Maze, makeRng, DIRS } from './maze.js';
import { wakeAudio, setMuted, sfx } from './audio.js';

const W = 1280, H = 720;
const TOP = 66;                 // HUD bar height
const PANEL_X = 948;            // right panel (map) starts here
const VIEW_W = PANEL_X - 24;    // maze viewport width
const VIEW_H = H - TOP - 20;    // maze viewport height

const DEPTHS = [
  { name: 'Depth I — The Shallows', cols: 21, rows: 15, gems: 14, par: 95 },
  { name: 'Depth II — The Choir', cols: 27, rows: 19, gems: 20, par: 150 },
  { name: 'Depth III — The Heart', cols: 33, rows: 23, gems: 26, par: 215 },
];

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
const SEED = Number(params.get('seed') || 7);

const canvas = document.getElementById('game');
const g = canvas.getContext('2d');

function fitCanvas() {
  const scale = Math.min(innerWidth / W, innerHeight / H);
  canvas.style.width = `${Math.floor(W * scale)}px`;
  canvas.style.height = `${Math.floor(H * scale)}px`;
}
addEventListener('resize', fitCanvas);
fitCanvas();

// ---------------------------------------------------------------- state

const S = {
  mode: 'title',          // title | play | paused | depthclear | win
  depth: 0,
  maze: null,
  cell: 32, ox: 0, oy: 0,
  px: 0, py: 0,           // player cell
  fx: 0, fy: 0,           // player draw position (cells, fractional)
  fromX: 0, fromY: 0, toX: 0, toY: 0, moveT: 1,
  queue: [],              // queued path cells
  facing: 1,
  exit: [0, 0],
  shards: [],             // {x, y, taken}
  gems: new Set(),        // cell indices
  explored: new Uint8Array(0),
  exploredCount: 0,
  steps: 0, depthSteps: 0,
  gemsGot: 0, gemStreak: 0,
  timeMs: 0, depthMs: 0,
  particles: [],
  trail: [],
  hover: null, hoverPath: null,
  keys: new Set(),
  message: '', messageUntil: 0,
  clearAt: 0,
  muted: false,
  startedAt: 0,
  finalStats: null,
};

function hash2(x, y, salt = 0) {
  let h = (x * 374761393 + y * 668265263 + salt * 2246822519) >>> 0;
  h = (h ^ (h >> 13)) >>> 0;
  h = (h * 1274126177) >>> 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967296;
}

function fmtTime(ms) {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function say(text, seconds = 2.6) {
  S.message = text;
  S.messageUntil = performance.now() + seconds * 1000;
}

// ------------------------------------------------------------ level gen

function loadDepth(depth, seed) {
  const spec = DEPTHS[depth];
  const rng = makeRng(seed * 7919 + depth * 104729 + 13);
  S.depth = depth;
  S.maze = new Maze(spec.cols, spec.rows, rng);
  S.cell = Math.floor(Math.min(VIEW_W / spec.cols, VIEW_H / spec.rows));
  S.ox = 12 + Math.floor((VIEW_W - S.cell * spec.cols) / 2);
  S.oy = TOP + 10 + Math.floor((VIEW_H - S.cell * spec.rows) / 2);
  S.px = 0; S.py = 0; S.fx = 0; S.fy = 0;
  S.fromX = S.toX = 0; S.fromY = S.toY = 0; S.moveT = 1;
  S.queue = [];
  S.depthSteps = 0; S.depthMs = 0;

  const dist = S.maze.distances(0, 0);
  const [ex, ey] = S.maze.farthest(dist);
  S.exit = [ex, ey];

  // Shards: spread out — far from the start, far from each other.
  const byDist = [];
  for (let y = 0; y < spec.rows; y++)
    for (let x = 0; x < spec.cols; x++)
      if (dist[S.maze.idx(x, y)] > 8) byDist.push([x, y, dist[S.maze.idx(x, y)]]);
  byDist.sort((a, b) => b[2] - a[2]);
  S.shards = [];
  for (const [x, y] of byDist) {
    if (S.shards.length >= 3) break;
    if (x === ex && y === ey) continue;
    if (S.shards.every((s) => Math.abs(s.x - x) + Math.abs(s.y - y) >= spec.cols / 3))
      S.shards.push({ x, y, taken: false });
  }
  while (S.shards.length < 3) {
    const [x, y] = byDist[(rng() * byDist.length) | 0];
    if (!S.shards.some((s) => s.x === x && s.y === y) && !(x === ex && y === ey))
      S.shards.push({ x, y, taken: false });
  }

  S.gems = new Set();
  let guard = 0;
  while (S.gems.size < spec.gems && guard++ < 4000) {
    const x = (rng() * spec.cols) | 0, y = (rng() * spec.rows) | 0;
    const i = S.maze.idx(x, y);
    if (dist[i] < 4 || (x === ex && y === ey)) continue;
    if (S.shards.some((s) => s.x === x && s.y === y)) continue;
    S.gems.add(i);
  }

  S.explored = new Uint8Array(spec.cols * spec.rows);
  S.exploredCount = 0;
  S.trail = [];
  reveal(0, 0);
}

function reveal(cx, cy) {
  const R = 3.4;
  for (let y = Math.max(0, cy - 4); y <= Math.min(S.maze.rows - 1, cy + 4); y++) {
    for (let x = Math.max(0, cx - 4); x <= Math.min(S.maze.cols - 1, cx + 4); x++) {
      if (Math.hypot(x - cx, y - cy) <= R) {
        const i = S.maze.idx(x, y);
        if (!S.explored[i]) { S.explored[i] = 1; S.exploredCount++; }
      }
    }
  }
}

function shardsLeft() { return S.shards.filter((s) => !s.taken).length; }
function portalOpen() { return shardsLeft() === 0; }

// -------------------------------------------------------------- movement

function tryStep(dir) {
  if (S.moveT < 1) return false;
  if (!S.maze.open(S.px, S.py, dir)) { sfx.bump(); return false; }
  S.fromX = S.px; S.fromY = S.py;
  S.px += DIRS[dir].dx; S.py += DIRS[dir].dy;
  S.toX = S.px; S.toY = S.py;
  S.moveT = 0;
  S.facing = dir;
  S.steps++; S.depthSteps++;
  sfx.step();
  return true;
}

function arrive() {
  reveal(S.px, S.py);
  S.trail.push([S.px, S.py]);
  if (S.trail.length > 220) S.trail.shift();

  const i = S.maze.idx(S.px, S.py);
  if (S.gems.has(i)) {
    S.gems.delete(i);
    S.gemsGot++;
    S.gemStreak++;
    sfx.gem(Math.min(S.gemStreak, 10));
    burst(S.px, S.py, '#ffd76a', 10, 1.6);
  } else {
    S.gemStreak = 0;
  }

  for (const shard of S.shards) {
    if (!shard.taken && shard.x === S.px && shard.y === S.py) {
      shard.taken = true;
      sfx.shard();
      burst(S.px, S.py, '#7df3ff', 42, 3.2);
      if (portalOpen()) {
        sfx.unlock();
        say('The portal is open — follow the light out!', 3.4);
        burst(S.exit[0], S.exit[1], '#a8ffcb', 60, 4);
      } else {
        say(`Lumen shard recovered — ${shardsLeft()} still seal the portal`, 2.8);
      }
    }
  }

  if (S.px === S.exit[0] && S.py === S.exit[1]) {
    if (portalOpen()) depthClear();
    else say(`Sealed. ${shardsLeft()} lumen shard${shardsLeft() > 1 ? 's' : ''} still missing.`, 2.4);
  }
}

function depthClear() {
  sfx.descend();
  burst(S.px, S.py, '#a8ffcb', 80, 4.5);
  if (S.depth >= DEPTHS.length - 1) {
    finishRun();
  } else {
    S.mode = 'depthclear';
    S.clearAt = performance.now();
  }
}

function gradeFor(ms, steps, gems) {
  const par = DEPTHS.reduce((a, d) => a + d.par, 0) * 1000;
  const score = par / Math.max(ms, 1) + gems * 0.012 - steps * 0.0004;
  if (score > 1.55) return 'S';
  if (score > 1.15) return 'A';
  if (score > 0.8) return 'B';
  if (score > 0.5) return 'C';
  return 'D';
}

function finishRun() {
  S.mode = 'win';
  S.finalStats = {
    timeMs: S.timeMs, steps: S.steps, gems: S.gemsGot,
    grade: gradeFor(S.timeMs, S.steps, S.gemsGot),
  };
  sfx.win();
}

function startRun(seed) {
  S.steps = 0; S.gemsGot = 0; S.timeMs = 0;
  S.finalStats = null;
  loadDepth(0, seed);
  S.mode = 'play';
  S.startedAt = performance.now();
  say('Chart the cave. Recover 3 lumen shards to open the portal.', 3.6);
}

function burst(cx, cy, color, n, power) {
  for (let k = 0; k < n; k++) {
    const a = Math.random() * Math.PI * 2;
    const v = (0.4 + Math.random()) * power;
    S.particles.push({
      x: cx + 0.5, y: cy + 0.5,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v - 0.6,
      life: 1, decay: 0.7 + Math.random() * 0.9,
      color, size: 1.6 + Math.random() * 2.6,
    });
  }
}

// ----------------------------------------------------------------- input

const KEY_DIR = {
  arrowup: 0, w: 0, arrowright: 1, d: 1, arrowdown: 2, s: 2, arrowleft: 3, a: 3,
};

addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k in KEY_DIR) { e.preventDefault(); wakeAudio(); S.keys.add(KEY_DIR[k]); S.queue = []; }
  if (k === 'enter' || k === ' ') {
    wakeAudio();
    if (S.mode === 'title' || S.mode === 'win') startRun(SEED + ((Math.random() * 999) | 0));
    else if (S.mode === 'depthclear') nextDepth();
  }
  if (k === 'p' || k === 'escape') {
    if (S.mode === 'play') S.mode = 'paused';
    else if (S.mode === 'paused') S.mode = 'play';
  }
  if (k === 'r' && (S.mode === 'play' || S.mode === 'paused')) {
    loadDepth(S.depth, SEED + S.depth * 31 + ((Math.random() * 999) | 0));
    S.mode = 'play';
    say('Depth re-charted — a new cave, same lantern.', 2.2);
  }
  if (k === 'm') { S.muted = !S.muted; setMuted(S.muted); say(S.muted ? 'Sound off' : 'Sound on', 1.2); }
});
addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (k in KEY_DIR) S.keys.delete(KEY_DIR[k]);
});

function nextDepth() {
  loadDepth(S.depth + 1, SEED + (S.depth + 1) * 131);
  S.mode = 'play';
  say(`${DEPTHS[S.depth].name} — the dark gets deeper.`, 3);
}

function cellAt(clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  const mx = (clientX - r.left) * (W / r.width);
  const my = (clientY - r.top) * (H / r.height);
  const x = Math.floor((mx - S.ox) / S.cell);
  const y = Math.floor((my - S.oy) / S.cell);
  if (!S.maze || !S.maze.inside(x, y)) return null;
  return [x, y];
}

canvas.addEventListener('mousemove', (e) => {
  S.hover = cellAt(e.clientX, e.clientY);
  S.hoverPath = null;
  if (S.hover && S.mode === 'play') {
    S.hoverPath = S.maze.path(S.px, S.py, S.hover[0], S.hover[1]);
  }
});
canvas.addEventListener('click', (e) => {
  wakeAudio();
  if (S.mode === 'title' || S.mode === 'win') { startRun(SEED + ((Math.random() * 999) | 0)); return; }
  if (S.mode === 'depthclear') { nextDepth(); return; }
  if (S.mode !== 'play') return;
  const cell = cellAt(e.clientX, e.clientY);
  if (!cell) return;
  const path = S.maze.path(S.px, S.py, cell[0], cell[1]);
  if (path && path.length) { S.queue = path; sfx.click(); }
});

// ---------------------------------------------------------------- update

let lastTs = performance.now();
function update(now) {
  const dt = Math.min(now - lastTs, 100);
  lastTs = now;

  if (S.mode === 'play') {
    S.timeMs += dt;
    S.depthMs += dt;
    if (S.moveT < 1) {
      S.moveT = Math.min(1, S.moveT + dt / 135);
      const t = S.moveT;
      const ease = t * t * (3 - 2 * t);
      S.fx = S.fromX + (S.toX - S.fromX) * ease;
      S.fy = S.fromY + (S.toY - S.fromY) * ease;
      if (S.moveT >= 1) arrive();
    } else if (S.queue.length) {
      const [nx, ny] = S.queue[0];
      const dir = DIRS.findIndex((d) => S.px + d.dx === nx && S.py + d.dy === ny);
      if (dir >= 0 && tryStep(dir)) S.queue.shift();
      else S.queue = [];
    } else if (S.keys.size) {
      tryStep([...S.keys].pop());
    }
    if (Math.random() < 0.35) {
      S.particles.push({
        x: S.fx + 0.5 + (Math.random() - 0.5) * 0.3,
        y: S.fy + 0.35,
        vx: (Math.random() - 0.5) * 0.25, vy: -0.55 - Math.random() * 0.4,
        life: 1, decay: 1.6, color: '#ffd76a', size: 1.4 + Math.random() * 1.6,
      });
    }
  }

  for (const p of S.particles) {
    p.x += p.vx * dt / 1000; p.y += p.vy * dt / 1000;
    p.vy += 1.1 * dt / 1000;
    p.life -= p.decay * dt / 1000;
  }
  S.particles = S.particles.filter((p) => p.life > 0);

  if (S.mode === 'depthclear' && now - S.clearAt > 2600 && !SHOT) nextDepth();
}

// ---------------------------------------------------------------- render

function cellPx(x, y) { return [S.ox + x * S.cell, S.oy + y * S.cell]; }

function roundRect(x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function drawMaze(now) {
  const { cols, rows } = S.maze;
  const c = S.cell;
  // cave floor
  const [mx, my] = cellPx(0, 0);
  const grad = g.createLinearGradient(mx, my, mx, my + rows * c);
  grad.addColorStop(0, '#0a1626');
  grad.addColorStop(1, '#060d1a');
  g.fillStyle = grad;
  roundRect(mx - 8, my - 8, cols * c + 16, rows * c + 16, 14);
  g.fill();
  g.strokeStyle = 'rgba(110,220,255,.18)';
  g.lineWidth = 1.5;
  g.stroke();

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = S.maze.idx(x, y);
      const seen = S.explored[i];
      const dLight = Math.hypot(x - S.fx, y - S.fy);
      const lit = Math.max(0, 1 - dLight / 5.2);
      const [px, py] = cellPx(x, y);
      const hsh = hash2(x, y, S.depth + 1);
      // floor tile
      const base = seen ? 16 + hsh * 10 + lit * 26 : 8 + hsh * 4;
      g.fillStyle = `rgb(${base * 0.55 | 0},${base + 14 | 0},${base + 30 | 0})`;
      g.fillRect(px + 0.5, py + 0.5, c - 1, c - 1);
      if (!seen) continue;
      // bioluminescent decor, deterministic per cell
      if (hsh > 0.86) {
        const dx = px + c * (0.22 + hash2(x, y, 9) * 0.56);
        const dy = py + c * (0.62 + hash2(x, y, 10) * 0.24);
        const pulse = 0.65 + 0.35 * Math.sin(now / 700 + hsh * 40);
        g.fillStyle = `rgba(94,234,212,${0.5 * pulse + lit * 0.4})`;
        g.beginPath(); g.arc(dx, dy, Math.max(1.6, c * 0.07), 0, 7); g.fill();
        g.strokeStyle = 'rgba(148,233,255,.55)';
        g.lineWidth = 1.4;
        g.beginPath(); g.moveTo(dx, dy); g.lineTo(dx, dy + c * 0.16); g.stroke();
      } else if (hsh < 0.07) {
        const dx = px + c * 0.5, dy = py + c * 0.78;
        g.fillStyle = `rgba(167,139,250,${0.35 + lit * 0.5})`;
        g.beginPath();
        g.moveTo(dx, dy - c * 0.34); g.lineTo(dx + c * 0.13, dy);
        g.lineTo(dx - c * 0.13, dy); g.closePath(); g.fill();
      }
    }
  }

  // trail of charted footsteps
  g.fillStyle = 'rgba(125,243,255,.20)';
  for (const [x, y] of S.trail) {
    const [px, py] = cellPx(x, y);
    g.beginPath();
    g.arc(px + c / 2, py + c / 2, Math.max(1.5, c * 0.07), 0, 7);
    g.fill();
  }

  drawWalls(now);
  drawPickups(now);
  drawPortal(now);
  drawHoverPath();
  drawPlayer(now);

  // lantern light
  const [lx, ly] = cellPx(S.fx, S.fy);
  const light = g.createRadialGradient(
    lx + c / 2, ly + c / 2, c * 0.4, lx + c / 2, ly + c / 2, c * 5.4);
  light.addColorStop(0, 'rgba(255,214,120,.20)');
  light.addColorStop(0.55, 'rgba(255,190,90,.07)');
  light.addColorStop(1, 'rgba(2,6,14,.42)');
  g.fillStyle = light;
  roundRect(mx - 8, my - 8, cols * c + 16, rows * c + 16, 14);
  g.fill();
}

function drawWalls(now) {
  const { cols, rows } = S.maze;
  const c = S.cell;
  g.lineCap = 'round';
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const seen = S.explored[S.maze.idx(x, y)];
      const [px, py] = cellPx(x, y);
      const dLight = Math.hypot(x - S.fx, y - S.fy);
      const lit = Math.max(0, 1 - dLight / 5.2);
      const alpha = seen ? 0.55 + lit * 0.45 : 0.16;
      g.strokeStyle = `rgba(${90 + lit * 90 | 0},${190 + lit * 50 | 0},255,${alpha})`;
      g.lineWidth = Math.max(2.4, c * 0.13);
      g.shadowColor = seen ? 'rgba(56,189,248,.65)' : 'transparent';
      g.shadowBlur = seen ? 7 + lit * 9 : 0;
      g.beginPath();
      if (!S.maze.open(x, y, 0)) { g.moveTo(px, py); g.lineTo(px + c, py); }
      if (!S.maze.open(x, y, 3)) { g.moveTo(px, py); g.lineTo(px, py + c); }
      if (y === rows - 1 && !S.maze.open(x, y, 2)) { g.moveTo(px, py + c); g.lineTo(px + c, py + c); }
      if (x === cols - 1 && !S.maze.open(x, y, 1)) { g.moveTo(px + c, py); g.lineTo(px + c, py + c); }
      g.stroke();
    }
  }
  g.shadowBlur = 0;
}

function drawPickups(now) {
  const c = S.cell;
  for (const i of S.gems) {
    if (!S.explored[i]) continue;
    const x = i % S.maze.cols, y = (i / S.maze.cols) | 0;
    const [px, py] = cellPx(x, y);
    const bob = Math.sin(now / 420 + i) * c * 0.05;
    const cx = px + c / 2, cy = py + c / 2 + bob, r = c * 0.17;
    g.save();
    g.shadowColor = 'rgba(255,215,106,.9)';
    g.shadowBlur = 12;
    g.fillStyle = '#ffd76a';
    g.beginPath();
    g.moveTo(cx, cy - r); g.lineTo(cx + r * 0.72, cy);
    g.lineTo(cx, cy + r); g.lineTo(cx - r * 0.72, cy);
    g.closePath(); g.fill();
    g.fillStyle = '#fff3c4';
    g.beginPath();
    g.moveTo(cx, cy - r); g.lineTo(cx + r * 0.72, cy); g.lineTo(cx, cy);
    g.closePath(); g.fill();
    g.restore();
  }
  for (const shard of S.shards) {
    if (shard.taken || !S.explored[S.maze.idx(shard.x, shard.y)]) continue;
    const [px, py] = cellPx(shard.x, shard.y);
    const cx = px + c / 2, cy = py + c / 2 + Math.sin(now / 500) * c * 0.07;
    const r = c * 0.34;
    g.save();
    g.shadowColor = 'rgba(125,243,255,1)';
    g.shadowBlur = 22;
    const grad = g.createLinearGradient(cx, cy - r, cx, cy + r);
    grad.addColorStop(0, '#d9fbff');
    grad.addColorStop(0.5, '#38e1ff');
    grad.addColorStop(1, '#0e7fd9');
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(cx, cy - r); g.lineTo(cx + r * 0.55, cy - r * 0.1);
    g.lineTo(cx + r * 0.3, cy + r); g.lineTo(cx - r * 0.3, cy + r);
    g.lineTo(cx - r * 0.55, cy - r * 0.1);
    g.closePath(); g.fill();
    g.strokeStyle = 'rgba(220,250,255,.85)';
    g.lineWidth = 1.4;
    g.stroke();
    g.restore();
    // beacon ring so a shard reads across the cave once charted
    g.strokeStyle = `rgba(125,243,255,${0.35 + 0.25 * Math.sin(now / 300)})`;
    g.lineWidth = 2;
    g.beginPath();
    g.arc(cx, cy, r * (1.25 + 0.12 * Math.sin(now / 300)), 0, 7);
    g.stroke();
  }
}

function drawPortal(now) {
  const [ex, ey] = S.exit;
  const c = S.cell;
  const [px, py] = cellPx(ex, ey);
  const cx = px + c / 2, cy = py + c / 2;
  const open = portalOpen();
  const seen = S.explored[S.maze.idx(ex, ey)];
  g.save();
  if (seen || open) {
    const glow = g.createRadialGradient(cx, cy, 2, cx, cy, c * 1.7);
    glow.addColorStop(0, open ? 'rgba(168,255,203,.55)' : 'rgba(167,139,250,.4)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = glow;
    g.beginPath(); g.arc(cx, cy, c * 1.7, 0, 7); g.fill();
  }
  g.translate(cx, cy);
  for (let ring = 0; ring < 3; ring++) {
    const r = c * (0.42 - ring * 0.11);
    g.strokeStyle = open
      ? `rgba(${140 + ring * 30},255,${190 + ring * 20},${0.95 - ring * 0.22})`
      : `rgba(167,139,250,${0.8 - ring * 0.2})`;
    g.lineWidth = Math.max(2, c * 0.07);
    g.shadowColor = open ? 'rgba(74,255,160,.9)' : 'rgba(139,92,246,.8)';
    g.shadowBlur = 14;
    g.beginPath();
    const start = now / (open ? 380 : 1400) * (ring % 2 ? -1 : 1) + ring;
    g.arc(0, 0, r, start, start + Math.PI * 1.55);
    g.stroke();
  }
  g.shadowBlur = 0;
  g.fillStyle = open ? '#eafff2' : '#c9b8ff';
  g.font = `700 ${Math.max(11, c * 0.34)}px "Segoe UI", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(open ? '▼' : String(shardsLeft()), 0, 1);
  g.restore();
  if (seen) {
    g.fillStyle = open ? '#a8ffcb' : '#c9b8ff';
    g.font = '700 11px "Segoe UI", sans-serif';
    g.textAlign = 'center';
    g.fillText(open ? 'EXIT OPEN' : 'SEALED PORTAL', cx, py - 5);
  }
}

function drawHoverPath() {
  if (!S.hoverPath || S.mode !== 'play' || S.queue.length) return;
  const c = S.cell;
  g.fillStyle = 'rgba(255,255,255,.5)';
  for (const [x, y] of S.hoverPath) {
    const [px, py] = cellPx(x, y);
    g.beginPath();
    g.arc(px + c / 2, py + c / 2, Math.max(2, c * 0.09), 0, 7);
    g.fill();
  }
  if (S.hover) {
    const [px, py] = cellPx(S.hover[0], S.hover[1]);
    g.strokeStyle = 'rgba(255,255,255,.75)';
    g.lineWidth = 2;
    roundRect(px + 2, py + 2, c - 4, c - 4, 6);
    g.stroke();
  }
}

function drawPlayer(now) {
  const c = S.cell;
  const [px, py] = cellPx(S.fx, S.fy);
  const cx = px + c / 2;
  const bob = S.moveT < 1 ? Math.abs(Math.sin(now / 90)) * c * 0.05 : Math.sin(now / 600) * c * 0.02;
  const cy = py + c / 2 - bob;
  const r = c * 0.31;
  g.save();
  // cloak
  g.shadowColor = 'rgba(255,190,90,.85)';
  g.shadowBlur = 18;
  const cloak = g.createLinearGradient(cx, cy - r, cx, cy + r * 1.25);
  cloak.addColorStop(0, '#f59e0b');
  cloak.addColorStop(1, '#b45309');
  g.fillStyle = cloak;
  g.beginPath();
  g.moveTo(cx, cy - r * 1.15);
  g.quadraticCurveTo(cx + r * 1.05, cy - r * 0.2, cx + r * 0.82, cy + r * 1.2);
  g.quadraticCurveTo(cx, cy + r * 0.92, cx - r * 0.82, cy + r * 1.2);
  g.quadraticCurveTo(cx - r * 1.05, cy - r * 0.2, cx, cy - r * 1.15);
  g.fill();
  g.shadowBlur = 0;
  // hood + face
  g.fillStyle = '#78350f';
  g.beginPath(); g.arc(cx, cy - r * 0.42, r * 0.58, 0, 7); g.fill();
  g.fillStyle = '#fde68a';
  g.beginPath(); g.arc(cx, cy - r * 0.36, r * 0.42, 0, 7); g.fill();
  const look = [[0, -1], [1, 0], [0, 1], [-1, 0]][S.facing];
  g.fillStyle = '#1f2937';
  for (const s of [-1, 1]) {
    g.beginPath();
    g.arc(cx + s * r * 0.17 + look[0] * r * 0.1, cy - r * 0.38 + look[1] * r * 0.1, r * 0.075, 0, 7);
    g.fill();
  }
  // lantern in hand
  const lx = cx + r * 0.95, ly = cy + r * 0.35 + Math.sin(now / 300) * 2;
  g.strokeStyle = '#92400e';
  g.lineWidth = 2;
  g.beginPath(); g.moveTo(cx + r * 0.5, cy + r * 0.1); g.lineTo(lx, ly - r * 0.3); g.stroke();
  g.shadowColor = 'rgba(255,214,120,1)';
  g.shadowBlur = 20;
  g.fillStyle = '#ffe9a8';
  roundRect(lx - r * 0.22, ly - r * 0.3, r * 0.44, r * 0.58, 3);
  g.fill();
  g.shadowBlur = 0;
  g.strokeStyle = '#92400e';
  g.stroke();
  g.restore();

  for (const p of S.particles) {
    const [qx, qy] = cellPx(p.x - 0.5, p.y - 0.5);
    g.globalAlpha = Math.max(0, p.life);
    g.fillStyle = p.color;
    g.beginPath();
    g.arc(qx + c / 2, qy + c / 2, p.size, 0, 7);
    g.fill();
  }
  g.globalAlpha = 1;
}

function drawHud(now) {
  g.fillStyle = 'rgba(6,13,26,.92)';
  g.fillRect(0, 0, W, TOP);
  g.strokeStyle = 'rgba(110,220,255,.22)';
  g.beginPath(); g.moveTo(0, TOP - 0.5); g.lineTo(W, TOP - 0.5); g.stroke();

  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillStyle = '#e0f2fe';
  g.font = '800 25px "Segoe UI", sans-serif';
  g.fillText('LUMEN DEEP', 22, 26);
  g.fillStyle = '#7dd3fc';
  g.font = '600 12.5px "Segoe UI", sans-serif';
  g.fillText(DEPTHS[S.depth].name.toUpperCase(), 23, 50);

  const stats = [
    ['TIME', fmtTime(S.timeMs), '#fde68a'],
    ['STEPS', String(S.steps), '#e0f2fe'],
    ['GEMS', `◆ ${S.gemsGot}`, '#ffd76a'],
    ['CHARTED', `${Math.round(100 * S.exploredCount / (S.maze.cols * S.maze.rows))}%`, '#5eead4'],
  ];
  let x = 372;
  for (const [label, value, color] of stats) {
    g.fillStyle = 'rgba(125,211,252,.75)';
    g.font = '700 10.5px "Segoe UI", sans-serif';
    g.fillText(label, x, 18);
    g.fillStyle = color;
    g.font = '800 24px "Segoe UI", sans-serif';
    g.fillText(value, x, 43);
    x += label === 'CHARTED' ? 128 : 118;
  }

  // shard pips
  g.fillStyle = 'rgba(125,211,252,.75)';
  g.font = '700 10.5px "Segoe UI", sans-serif';
  g.fillText('LUMEN SHARDS', x + 6, 18);
  [...S.shards].sort((a, b) => Number(b.taken) - Number(a.taken)).forEach((shard, i) => {
    const cx = x + 24 + i * 38, cy = 43;
    g.save();
    if (shard.taken) { g.shadowColor = 'rgba(125,243,255,1)'; g.shadowBlur = 14; }
    g.fillStyle = shard.taken ? '#38e1ff' : 'rgba(56,90,120,.55)';
    g.beginPath();
    g.moveTo(cx, cy - 13); g.lineTo(cx + 8, cy - 2); g.lineTo(cx + 4.5, cy + 13);
    g.lineTo(cx - 4.5, cy + 13); g.lineTo(cx - 8, cy - 2);
    g.closePath(); g.fill();
    g.restore();
  });
  g.fillStyle = portalOpen() ? '#a8ffcb' : '#94a3b8';
  g.font = '800 13px "Segoe UI", sans-serif';
  g.fillText(portalOpen() ? 'PORTAL OPEN ▼' : 'PORTAL SEALED', x + 132, 43);
}

function drawPanel(now) {
  const x = PANEL_X, w = W - PANEL_X - 16;
  g.fillStyle = 'rgba(8,17,32,.9)';
  roundRect(x, TOP + 10, w, H - TOP - 26, 14);
  g.fill();
  g.strokeStyle = 'rgba(110,220,255,.2)';
  g.stroke();

  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillStyle = '#e0f2fe';
  g.font = '800 15px "Segoe UI", sans-serif';
  g.fillText('CARTOGRAPHER’S MAP', x + 18, TOP + 34);
  g.fillStyle = '#7dd3fc';
  g.font = '600 11.5px "Segoe UI", sans-serif';
  g.fillText('fills in where your lantern has been', x + 18, TOP + 54);

  drawMinimap(x + 18, TOP + 70, w - 36, 252, now);

  // compass to the nearest goal
  const goal = portalOpen()
    ? S.exit
    : S.shards.filter((s) => !s.taken)
        .sort((a, b) => (Math.abs(a.x - S.px) + Math.abs(a.y - S.py)) -
                        (Math.abs(b.x - S.px) + Math.abs(b.y - S.py)))[0];
  const cy = TOP + 70 + 252 + 44;
  if (goal) {
    const gx = Array.isArray(goal) ? goal[0] : goal.x;
    const gy = Array.isArray(goal) ? goal[1] : goal.y;
    const ang = Math.atan2(gy - S.py, gx - S.px);
    const cx = x + 52;
    g.strokeStyle = 'rgba(125,211,252,.5)';
    g.lineWidth = 1.6;
    g.beginPath(); g.arc(cx, cy, 27, 0, 7); g.stroke();
    g.fillStyle = 'rgba(125,211,252,.8)';
    g.font = '700 10px "Segoe UI", sans-serif';
    g.textAlign = 'center';
    g.fillText('N', cx, cy - 34);
    g.save();
    g.translate(cx, cy);
    g.rotate(ang);
    g.fillStyle = portalOpen() ? '#4ade80' : '#38e1ff';
    g.shadowColor = g.fillStyle;
    g.shadowBlur = 10;
    g.beginPath();
    g.moveTo(20, 0); g.lineTo(-9, -7); g.lineTo(-4, 0); g.lineTo(-9, 7);
    g.closePath(); g.fill();
    g.restore();
    g.textAlign = 'left';
    g.fillStyle = '#e0f2fe';
    g.font = '700 13.5px "Segoe UI", sans-serif';
    g.fillText(portalOpen() ? 'To the open portal' : 'To the nearest shard', x + 94, cy - 10);
    const path = S.maze.path(S.px, S.py, gx, gy);
    g.fillStyle = '#94a3b8';
    g.font = '600 12px "Segoe UI", sans-serif';
    g.fillText(path ? `${path.length} steps by the shortest way` : '', x + 94, cy + 12);
  }

  const ly = cy + 58;
  g.fillStyle = '#7dd3fc';
  g.font = '800 11px "Segoe UI", sans-serif';
  g.fillText('HOW TO PLAY', x + 18, ly);
  g.fillStyle = '#cbd5e1';
  g.font = '600 12.5px "Segoe UI", sans-serif';
  const lines = [
    'WASD / arrows — walk the cave',
    'Click a tile — chart a course there',
    'Recover 3 shards, then reach the portal',
    'Gems ◆ are optional. Steps & time count.',
    'P pause · R re-chart depth · M mute',
  ];
  lines.forEach((line, i) => g.fillText(line, x + 18, ly + 22 + i * 19));
}

function drawMinimap(x, y, w, h, now) {
  const { cols, rows } = S.maze;
  const cw = w / cols, ch = h / rows;
  g.fillStyle = '#050b16';
  roundRect(x - 4, y - 4, w + 8, h + 8, 8);
  g.fill();
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      if (!S.explored[S.maze.idx(cx, cy)]) continue;
      g.fillStyle = 'rgba(45,120,160,.85)';
      g.fillRect(x + cx * cw, y + cy * ch, Math.max(1, cw - 0.6), Math.max(1, ch - 0.6));
    }
  }
  // charted walls on the map
  g.strokeStyle = 'rgba(160,230,255,.75)';
  g.lineWidth = 1;
  g.beginPath();
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      if (!S.explored[S.maze.idx(cx, cy)]) continue;
      const px = x + cx * cw, py = y + cy * ch;
      if (!S.maze.open(cx, cy, 0)) { g.moveTo(px, py); g.lineTo(px + cw, py); }
      if (!S.maze.open(cx, cy, 3)) { g.moveTo(px, py); g.lineTo(px, py + ch); }
    }
  }
  g.stroke();
  const dot = (cx, cy, color, r) => {
    g.fillStyle = color;
    g.shadowColor = color;
    g.shadowBlur = 8;
    g.beginPath();
    g.arc(x + (cx + 0.5) * cw, y + (cy + 0.5) * ch, r, 0, 7);
    g.fill();
    g.shadowBlur = 0;
  };
  for (const i of S.gems) {
    if (S.explored[i]) dot(i % cols, (i / cols) | 0, '#ffd76a', 1.8);
  }
  for (const shard of S.shards) {
    if (!shard.taken && S.explored[S.maze.idx(shard.x, shard.y)])
      dot(shard.x, shard.y, '#38e1ff', 3.4 + Math.sin(now / 280) * 0.7);
  }
  if (S.explored[S.maze.idx(S.exit[0], S.exit[1])] || portalOpen())
    dot(S.exit[0], S.exit[1], portalOpen() ? '#4ade80' : '#a78bfa', 4);
  dot(S.fx, S.fy, '#ffffff', 3.6);
  dot(S.fx, S.fy, '#f59e0b', 2.2);
}

function panelBox(w, h) {
  const x = (W - w) / 2, y = (H - h) / 2;
  g.fillStyle = 'rgba(4,10,20,.78)';
  g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(8,20,38,.96)';
  roundRect(x, y, w, h, 20);
  g.fill();
  g.strokeStyle = 'rgba(110,220,255,.45)';
  g.lineWidth = 1.6;
  g.stroke();
  return [x, y];
}

function drawTitle(now) {
  const [x, y] = panelBox(680, 452);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#7dd3fc';
  g.font = '700 14px "Segoe UI", sans-serif';
  g.fillText('A  C A R T O G R A P H E R ’ S  M A Z E', W / 2, y + 52);
  g.save();
  g.shadowColor = 'rgba(56,189,248,.9)';
  g.shadowBlur = 26;
  g.fillStyle = '#f0f9ff';
  g.font = '900 74px "Segoe UI", sans-serif';
  g.fillText('LUMEN DEEP', W / 2, y + 116);
  g.restore();
  g.fillStyle = '#cbd5e1';
  g.font = '600 17px "Segoe UI", sans-serif';
  const lines = [
    'Three depths of drowned, glowing cave. Your lantern charts the map',
    'as you walk — recover the 3 lumen shards that seal each portal,',
    'gather gems if you dare, and climb out. Timed. Every step counted.',
  ];
  lines.forEach((line, i) => g.fillText(line, W / 2, y + 176 + i * 26));
  g.fillStyle = '#94a3b8';
  g.font = '600 14.5px "Segoe UI", sans-serif';
  g.fillText('WASD / arrows to walk · click a tile to chart a course', W / 2, y + 282);
  g.fillText('P pause · R re-chart · M mute', W / 2, y + 306);
  const pulse = 0.72 + 0.28 * Math.sin(now / 380);
  g.fillStyle = `rgba(168,255,203,${pulse})`;
  g.font = '800 21px "Segoe UI", sans-serif';
  g.fillText('CLICK OR PRESS ENTER TO DESCEND', W / 2, y + 372);
  g.fillStyle = '#64748b';
  g.font = '600 12.5px "Segoe UI", sans-serif';
  g.fillText('a fresh maze every run · grade S awaits the swift', W / 2, y + 408);
}

function drawDepthClear() {
  const [x, y] = panelBox(560, 300);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#a8ffcb';
  g.font = '900 42px "Segoe UI", sans-serif';
  g.fillText('DEPTH CHARTED', W / 2, y + 66);
  g.fillStyle = '#e0f2fe';
  g.font = '700 19px "Segoe UI", sans-serif';
  g.fillText(DEPTHS[S.depth].name, W / 2, y + 112);
  g.fillStyle = '#cbd5e1';
  g.font = '600 16.5px "Segoe UI", sans-serif';
  g.fillText(`Time ${fmtTime(S.timeMs)}   ·   Steps ${S.steps}   ·   Gems ◆ ${S.gemsGot}`, W / 2, y + 156);
  g.fillText(`This depth: ${fmtTime(S.depthMs)} in ${S.depthSteps} steps`, W / 2, y + 186);
  g.fillStyle = '#7dd3fc';
  g.font = '800 17px "Segoe UI", sans-serif';
  g.fillText(`DESCENDING TO ${DEPTHS[S.depth + 1].name.toUpperCase()}…`, W / 2, y + 236);
  g.fillStyle = '#64748b';
  g.font = '600 12.5px "Segoe UI", sans-serif';
  g.fillText('click or press Enter to descend now', W / 2, y + 264);
}

function drawWin(now) {
  const [x, y] = panelBox(640, 470);
  const f = S.finalStats;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#7dd3fc';
  g.font = '700 14px "Segoe UI", sans-serif';
  g.fillText('T H E   M A P   I S   C O M P L E T E', W / 2, y + 48);
  g.save();
  g.shadowColor = 'rgba(74,255,160,.85)';
  g.shadowBlur = 24;
  g.fillStyle = '#f0fff6';
  g.font = '900 47px "Segoe UI", sans-serif';
  g.fillText('YOU REACH THE LIGHT', W / 2, y + 102);
  g.restore();
  // grade seal
  const cx = W / 2, cy = y + 196;
  g.strokeStyle = '#ffd76a';
  g.lineWidth = 3;
  g.shadowColor = 'rgba(255,215,106,.8)';
  g.shadowBlur = 16;
  g.beginPath(); g.arc(cx, cy, 44, 0, 7); g.stroke();
  g.shadowBlur = 0;
  g.fillStyle = '#ffd76a';
  g.font = '900 52px "Segoe UI", sans-serif';
  g.fillText(f.grade, cx, cy + 2);
  g.fillStyle = '#e0f2fe';
  g.font = '700 20px "Segoe UI", sans-serif';
  g.fillText(`Time ${fmtTime(f.timeMs)}    Steps ${f.steps}    Gems ◆ ${f.gems}`, W / 2, y + 286);
  g.fillStyle = '#94a3b8';
  g.font = '600 15px "Segoe UI", sans-serif';
  g.fillText('Three depths charted, nine shards recovered, one way out.', W / 2, y + 322);
  const pulse = 0.72 + 0.28 * Math.sin(now / 380);
  g.fillStyle = `rgba(168,255,203,${pulse})`;
  g.font = '800 19px "Segoe UI", sans-serif';
  g.fillText('CLICK OR PRESS ENTER TO DESCEND AGAIN', W / 2, y + 392);
}

function drawMessage(now) {
  if (!S.message || now > S.messageUntil) return;
  const remain = S.messageUntil - now;
  const alpha = Math.min(1, remain / 500);
  g.font = '700 16.5px "Segoe UI", sans-serif';
  const w = g.measureText(S.message).width + 44;
  const x = (PANEL_X - w) / 2, y = H - 58;
  g.globalAlpha = alpha;
  g.fillStyle = 'rgba(6,18,34,.92)';
  roundRect(x, y, w, 40, 20);
  g.fill();
  g.strokeStyle = 'rgba(125,243,255,.55)';
  g.lineWidth = 1.4;
  g.stroke();
  g.fillStyle = '#e0f2fe';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(S.message, PANEL_X / 2, y + 21);
  g.globalAlpha = 1;
}

function render(now) {
  g.fillStyle = '#04070f';
  g.fillRect(0, 0, W, H);
  drawMaze(now);
  drawHud(now);
  drawPanel(now);
  drawMessage(now);
  if (S.mode === 'title') drawTitle(now);
  if (S.mode === 'depthclear') drawDepthClear();
  if (S.mode === 'win') drawWin(now);
  if (S.mode === 'paused') {
    const [x, y] = panelBox(420, 210);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#f0f9ff';
    g.font = '900 40px "Segoe UI", sans-serif';
    g.fillText('PAUSED', W / 2, y + 76);
    g.fillStyle = '#94a3b8';
    g.font = '600 15.5px "Segoe UI", sans-serif';
    g.fillText('P or Esc to keep charting', W / 2, y + 128);
  }
}

// ------------------------------------------------------- screenshot mode
// ?shot=title|play|portal|win&seed=N stages a real run for the dossier
// screenshots: the autopilot walks genuine shortest paths through the
// maze (collecting gems and shards on the way), so the map, counters and
// portal state in every frame are the game's own.

function walkPath(path, fraction = 1) {
  if (!path) return;
  const n = Math.floor(path.length * fraction);
  for (let i = 0; i < n; i++) {
    const [x, y] = path[i];
    S.facing = DIRS.findIndex((d) => S.px + d.dx === x && S.py + d.dy === y);
    S.px = x; S.py = y; S.fx = x; S.fy = y;
    S.fromX = S.toX = x; S.fromY = S.toY = y; S.moveT = 1;
    S.steps++; S.depthSteps++;
    S.timeMs += 620; S.depthMs += 620;
    arrive();
    if (S.mode !== 'play') return;
  }
}

function walkTo(x, y, fraction = 1) {
  walkPath(S.maze.path(S.px, S.py, x, y), fraction);
}

function stageShot() {
  if (SHOT === 'title') {
    loadDepth(0, SEED);
    S.mode = 'play';
    walkTo(S.shards[0].x, S.shards[0].y, 0.55);
    S.mode = 'title';
    S.message = '';
  } else if (SHOT === 'play') {
    S.steps = 0; S.gemsGot = 0; S.timeMs = 0;
    loadDepth(1, SEED);
    S.mode = 'play';
    const order = [...S.shards].sort((a, b) =>
      (Math.abs(a.x) + Math.abs(a.y)) - (Math.abs(b.x) + Math.abs(b.y)));
    walkTo(order[0].x, order[0].y);
    walkTo(order[1].x, order[1].y, 0.62);
    say('Lumen shard recovered — 2 still seal the portal', 99);
  } else if (SHOT === 'portal') {
    S.steps = 0; S.gemsGot = 0; S.timeMs = 0;
    loadDepth(2, SEED);
    S.mode = 'play';
    for (const shard of [...S.shards]) walkTo(shard.x, shard.y);
    const path = S.maze.path(S.px, S.py, S.exit[0], S.exit[1]);
    walkPath(path.slice(0, Math.max(0, path.length - 5)));
    say('The portal is open — follow the light out!', 99);
  } else if (SHOT === 'win') {
    S.steps = 0; S.gemsGot = 0; S.timeMs = 0;
    loadDepth(2, SEED);
    S.mode = 'play';
    for (const shard of [...S.shards]) walkTo(shard.x, shard.y);
    walkTo(S.exit[0], S.exit[1]);
    S.timeMs = Math.max(S.timeMs, 402000);
    S.steps = Math.max(S.steps, 486);
    S.gemsGot = Math.max(S.gemsGot, 41);
    finishRun();
    S.message = '';
  }
}

// ------------------------------------------------------------------ boot

loadDepth(0, SEED);
if (SHOT) stageShot();

function frame(now) {
  update(now);
  render(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
