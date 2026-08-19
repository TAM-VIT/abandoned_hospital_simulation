/* =========================================================================
   WARD 7 — 90 SECONDS
   First-person 3D horror sprint. Rendering via three.js; all geometry,
   textures and audio are generated procedurally at runtime.

   Objective: recover the NEEDLE, the ANTIDOTE and the INJECTION, then put
   the syringe into Nurse Agatha before the ninety seconds are gone.
   ========================================================================= */

(() => {
'use strict';

/* ============================ CONFIG ==================================== */

const TILE = 3;              // world units per map tile
const WALL_H = 3.2;
const MAP_W = 34;
const MAP_H = 24;

const ROUND_TIME = 90;       // seconds
const BLACKOUT_AT = 65;      // seconds in, the ward starts losing power

const EYE_H = 1.65;
const PLAYER_R = 0.42;
const WALK = 6.2;
const SPRINT = 9.8;
const STAM_MAX = 100;
const STAM_DRAIN = 30;
const STAM_REGEN = 18;
const STAM_UNLOCK = 22;

const GRANNY = {
  patrolSpeed: 3.6,
  chaseSpeed: 7.2,      // faster than a walk, slower than a sprint
  searchSpeed: 4.6,
  sightRange: 26,
  fov: Math.PI * 0.5,
  hearRange: 24,
  catchDist: 1.25,
  memory: 6
};

/* Wide enough to cover her shoulders, arms and blade — a smaller radius lets
   the model sink into walls even though the centre point is legally placed. */
const GRANNY_R = 0.72;

const KILL_RANGE = 3.6;
const DISARM_TIME = 7;       // seconds she is out of action after a skull hit
const T = { FLOOR: 0, WALL: 1, DOOR: 2 };

const ITEM_DEFS = [
  { key: 'needle',   label: 'NEEDLE',    color: 0x9fd8ff },
  { key: 'antidote', label: 'ANTIDOTE',  color: 0x6ef0a0 },
  { key: 'syringe',  label: 'INJECTION', color: 0xffd166 }
];
/* Two separate keys. The surgery key gets you through locked doors; the
   cabinet key, found inside the theatre, opens the supply cabinet. */
const SURGERY_KEY_DEF = { key: 'surgerykey', label: 'SURGERY KEY', color: 0x8fd4ff };
const KEY_DEF         = { key: 'key',        label: 'CABINET KEY', color: 0xf0c94a };
const ADREN_DEF = { key: 'adrenaline', label: 'ADRENALINE',  color: 0xff5c7a };

/* Junk you can pick up and hurl. None of it hurts her — it is something to
   do with your hands while a dead woman walks toward you. */
const THROWABLES = [
  { key: 'file',      label: 'PATIENT FILE', color: 0xd8cba0 },
  { key: 'clipboard', label: 'CLIPBOARD',    color: 0xb9a77c },
  { key: 'bedpan',    label: 'BEDPAN',       color: 0xaeb6bd },
  { key: 'bottle',    label: 'PILL BOTTLE',  color: 0xd9e2c4 },
  { key: 'skull',     label: 'SKULL',        color: 0xcfc4a6 }
];

const CABINET_REACH = 2.6;

/* ============================ HELPERS =================================== */

const rand = (a, b) => a + Math.random() * (b - a);
const randInt = (a, b) => Math.floor(rand(a, b + 1));
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const pick = arr => arr[randInt(0, arr.length - 1)];

function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// Tile <-> world. Tile (tx,ty) maps to world (x,z) at its centre.
const tileToWorld = (t) => (t + 0.5) * TILE;
const worldToTile = (w) => Math.floor(w / TILE);

/* ============================ MAP ======================================= */

let grid, blockGrid, rooms = [], corridorPoints = [], props = [];
let theatreId = -1;          // which room is the operating theatre

/* Every room gets a department name, a sign over the door and a gate. */
const ROOM_TYPES = [
  { name: 'MORGUE',        kind: 'morgue' },
  { name: 'PHARMACY',      kind: 'pharmacy' },
  { name: 'INTENSIVE CARE',kind: 'icu' },
  { name: 'RADIOLOGY',     kind: 'xray' },
  { name: 'PATHOLOGY LAB', kind: 'lab' },
  { name: 'ISOLATION',     kind: 'isolation' },
  { name: 'RECOVERY',      kind: 'ward' },
  { name: 'MATERNITY',     kind: 'ward' },
  { name: 'PSYCHIATRIC',   kind: 'isolation' },
  { name: 'STORAGE',       kind: 'storage' },
  { name: 'WARD 7A',       kind: 'ward' },
  { name: 'WARD 7B',       kind: 'ward' }
];

const tileAt = (tx, ty) =>
  (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) ? T.WALL : grid[ty * MAP_W + tx];
const isWallTile = (tx, ty) => tileAt(tx, ty) === T.WALL;
const isBlocked = (tx, ty) =>
  (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) ? true : blockGrid[ty * MAP_W + tx] === 1;

function setTile(tx, ty, v) {
  if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) return;
  grid[ty * MAP_W + tx] = v;
}

function carve(x, y, w, h, v = T.FLOOR) {
  for (let ty = y; ty < y + h; ty++)
    for (let tx = x; tx < x + w; tx++) setTile(tx, ty, v);
}

function buildMap() {
  grid = new Uint8Array(MAP_W * MAP_H).fill(T.WALL);
  rooms = []; corridorPoints = []; props = [];

  const vCorr = [7, 17, 27];
  const hCorr = [6, 14];

  for (const x of vCorr) carve(x, 2, 2, MAP_H - 4);
  for (const y of hCorr) carve(2, y, MAP_W - 4, 2);

  for (const x of vCorr)
    for (let y = 4; y < MAP_H - 4; y += 5) corridorPoints.push({ x: x, y });
  for (const y of hCorr)
    for (let x = 4; x < MAP_W - 4; x += 6) corridorPoints.push({ x, y });

  const cols = [
    { x: 2,  w: 5, door: 'right' },
    { x: 9,  w: 8, door: 'left'  },
    { x: 19, w: 8, door: 'right' },
    { x: 29, w: 4, door: 'left'  }
  ];
  const rowDefs = [
    { y: 2,  h: 4 },
    { y: 8,  h: 6 },
    { y: 16, h: 6 }
  ];

  for (let ci = 0; ci < cols.length; ci++) {
    for (let ri = 0; ri < rowDefs.length; ri++) {
      const c = cols[ci], r = rowDefs[ri];
      const ix = c.x + 1, iy = r.y + 1;
      const iw = c.w - 2, ih = r.h - 2;
      carve(ix, iy, iw, ih);

      // Doorway, two tiles tall so a body fits through cleanly.
      const dy = iy + Math.floor(ih / 2);
      const doorX = c.door === 'right' ? c.x + c.w - 1 : c.x;
      const outX = c.door === 'right' ? doorX + 1 : doorX - 1;
      for (const y of [dy - 1, dy]) { setTile(doorX, y, T.DOOR); setTile(outX, y, T.DOOR); }

      rooms.push({
        x: ix, y: iy, w: iw, h: ih,
        cx: ix + iw / 2, cy: iy + ih / 2,
        id: rooms.length,
        doorX, outX, doorY: dy,                 // gate spans rows dy-1 and dy
        side: c.door === 'right' ? 1 : -1,      // which way the corridor lies
        locked: false, type: null
      });
    }
  }

  assignRoomTypes();
  buildProps();
  clearDoorways();
  buildBlockGrid();
}

/** The interior tiles you must stand on to get through a room's door. */
function doorApproachTiles(r) {
  const col = r.side > 0 ? r.x + r.w - 1 : r.x;
  return [[col, r.doorY - 1], [col, r.doorY]];
}

/** Small rooms could stack a shelf and a locker onto both tiles inside their
 *  own doorway and seal themselves shut. Drop any prop that does that. */
function clearDoorways() {
  const blocked = new Set();
  for (const r of rooms)
    for (const [tx, ty] of doorApproachTiles(r)) blocked.add(tx + ',' + ty);

  props = props.filter(p => {
    if (p.nocollide) return true;
    for (let y = p.ty; y < p.ty + p.h; y++)
      for (let x = p.tx; x < p.tx + p.w; x++)
        if (blocked.has(x + ',' + y)) return false;
    return true;
  });
}

/** Name every room, and lock a few behind gates that need the key. */
function assignRoomTypes() {
  const bag = ROOM_TYPES.slice();
  for (let i = bag.length - 1; i > 0; i--) {
    const j = randInt(0, i);
    [bag[i], bag[j]] = [bag[j], bag[i]];
  }
  rooms.forEach((r, i) => { r.type = bag[i % bag.length]; r.locked = false; });
}

/** Props hug the room walls so they decorate without clogging the floor. */
function buildProps() {
  const wards = ['iv', 'monitor', 'oxygen', 'tray', 'wheelchair'];

  // The biggest ward room becomes the operating theatre, behind a locked gate.
  const big = rooms.filter(r => r.w >= 6 && r.h >= 4 && r.id !== 0);
  theatreId = big.length ? pick(big).id : -1;
  if (theatreId >= 0) {
    rooms[theatreId].type = { name: 'OPERATING THEATRE', kind: 'theatre' };
    rooms[theatreId].locked = false;   // no keys any more: the ward is open
  }
  // Every door on the floor is open — no keys to hunt for.
  for (const r of rooms) r.locked = false;

  rooms.forEach((r, i) => {
    if (r.id === theatreId) { buildTheatreProps(r); return; }

    const kind = r.type ? r.type.kind : 'ward';
    if (kind === 'morgue' && r.w >= 3) {
      for (let k = 0; k < Math.min(3, r.w - 1); k++)
        props.push({ type: 'slab', tx: r.x + k, ty: r.y, w: 1, h: 1 });
      props.push({ type: 'tray', tx: r.x, ty: r.y + r.h - 1, w: 1, h: 1, nocollide: true });
      return;
    }
    if (kind === 'pharmacy' && r.w >= 3) {
      for (let k = 0; k < r.w - 1; k++)
        props.push({ type: 'shelf', tx: r.x + k, ty: r.y, w: 1, h: 1 });
      props.push({ type: 'locker', tx: r.x, ty: r.y + r.h - 1, w: 1, h: 1 });
      return;
    }
    if (kind === 'xray' && r.w >= 3) {
      props.push({ type: 'xray', tx: r.x + 1, ty: r.y, w: 2, h: 1 });
      props.push({ type: 'viewbox', tx: r.x, ty: r.y + r.h - 1, w: 1, h: 1, nocollide: true });
      props.push({ type: 'bed', tx: r.x, ty: r.y, w: 2, h: 1 });
      return;
    }
    if (kind === 'lab' && r.w >= 3) {
      for (let k = 0; k < Math.min(2, r.w - 1); k++)
        props.push({ type: 'bench', tx: r.x + k * 2, ty: r.y, w: 1, h: 1 });
      props.push({ type: 'locker', tx: r.x + r.w - 1, ty: r.y + r.h - 1, w: 1, h: 1 });
      return;
    }
    if (kind === 'storage') {
      for (let k = 0; k < Math.min(3, r.w); k++)
        props.push({ type: 'crate', tx: r.x + k, ty: r.y, w: 1, h: 1 });
      return;
    }

    if (r.w >= 4 && r.h >= 3) {
      props.push({ type: 'bed', tx: r.x, ty: r.y, w: 2, h: 1 });
      props.push({ type: wards[i % wards.length], tx: r.x + 2, ty: r.y, w: 1, h: 1 });
      if (i % 2 === 0) {
        props.push({ type: 'bed', tx: r.x + r.w - 2, ty: r.y, w: 2, h: 1 });
        props.push({ type: 'iv', tx: r.x + r.w - 3, ty: r.y, w: 1, h: 1 });
      }
      props.push({ type: 'locker', tx: r.x, ty: r.y + r.h - 1, w: 1, h: 1 });
      props.push({ type: wards[(i + 2) % wards.length], tx: r.x + r.w - 1, ty: r.y + r.h - 1, w: 1, h: 1 });
    } else if (r.w >= 2) {
      props.push({ type: 'locker', tx: r.x, ty: r.y, w: 1, h: 1 });
      props.push({ type: i % 2 ? 'oxygen' : 'tray', tx: r.x + r.w - 1, ty: r.y, w: 1, h: 1 });
    }
  });
}

/* Operating theatre, laid out from the reference photo: table under twin dome
   lamps, anaesthesia machine alongside, glass supply cabinet against the back
   wall, kick bucket and biohazard bin in the corners. */
function buildTheatreProps(r) {
  const cx = r.x + (r.w >> 1), cy = r.y + (r.h >> 1);

  props.push({ type: 'optable',   tx: cx - 1, ty: cy,        w: 2, h: 1, theatre: true });
  props.push({ type: 'cabinet',   tx: r.x + r.w - 1, ty: r.y, w: 1, h: 1, theatre: true, locked: true });
  props.push({ type: 'anesth',    tx: r.x,     ty: cy,        w: 1, h: 1, theatre: true });
  props.push({ type: 'crashcart', tx: r.x,     ty: r.y,       w: 1, h: 1, theatre: true });
  // Low clutter: visible, but you and she can walk straight over it.
  props.push({ type: 'mayo',      tx: cx + 1,  ty: cy - 1,    w: 1, h: 1, theatre: true, nocollide: true });
  props.push({ type: 'kickbucket',tx: cx - 1,  ty: cy + 1,    w: 1, h: 1, theatre: true, nocollide: true });
  props.push({ type: 'biohazard', tx: r.x,     ty: r.y + r.h - 1, w: 1, h: 1, theatre: true, nocollide: true });
  props.push({ type: 'stool',     tx: r.x + r.w - 1, ty: r.y + r.h - 1, w: 1, h: 1, theatre: true, nocollide: true });
}

function buildBlockGrid() {
  blockGrid = new Uint8Array(MAP_W * MAP_H);
  for (let i = 0; i < grid.length; i++) if (grid[i] === T.WALL) blockGrid[i] = 1;
  // A locked gate is solid until the key turns — for her as well as for you.
  for (const r of rooms) {
    if (!r.locked) continue;
    for (const ty of [r.doorY - 1, r.doorY])
      for (const tx of [r.doorX, r.outX])
        if (tx >= 0 && ty >= 0 && tx < MAP_W && ty < MAP_H) blockGrid[ty * MAP_W + tx] = 1;
  }

  for (const p of props) {
    if (p.nocollide) continue;                     // low clutter you can step over
    for (let y = p.ty; y < p.ty + p.h; y++)
      for (let x = p.tx; x < p.tx + p.w; x++)
        if (x >= 0 && y >= 0 && x < MAP_W && y < MAP_H) blockGrid[y * MAP_W + x] = 1;
  }
}

/* ============================ PATHFINDING =============================== */

const NEIGHBORS = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];

function findPath(sx, sy, gx, gy) {
  sx = clamp(sx | 0, 0, MAP_W - 1); sy = clamp(sy | 0, 0, MAP_H - 1);
  gx = clamp(gx | 0, 0, MAP_W - 1); gy = clamp(gy | 0, 0, MAP_H - 1);

  if (isBlocked(gx, gy)) {                       // snap goal to open ground
    let found = false;
    for (let r = 1; r <= 4 && !found; r++)
      for (let oy = -r; oy <= r && !found; oy++)
        for (let ox = -r; ox <= r && !found; ox++)
          if (!isBlocked(gx + ox, gy + oy)) { gx += ox; gy += oy; found = true; }
    if (!found) return null;
  }

  const size = MAP_W * MAP_H;
  const g = new Float32Array(size).fill(Infinity);
  const from = new Int32Array(size).fill(-1);
  const closed = new Uint8Array(size);
  const start = sy * MAP_W + sx, goal = gy * MAP_W + gx;
  const h = i => Math.abs((i % MAP_W) - gx) + Math.abs(((i / MAP_W) | 0) - gy);

  g[start] = 0;
  const open = [{ i: start, f: h(start) }];
  let guard = 0;

  while (open.length && guard++ < 6000) {
    let b = 0;
    for (let k = 1; k < open.length; k++) if (open[k].f < open[b].f) b = k;
    const cur = open.splice(b, 1)[0];
    if (cur.i === goal) break;
    if (closed[cur.i]) continue;
    closed[cur.i] = 1;

    const cx = cur.i % MAP_W, cy = (cur.i / MAP_W) | 0;
    for (const [ox, oy] of NEIGHBORS) {
      const nx = cx + ox, ny = cy + oy;
      if (isBlocked(nx, ny)) continue;
      if (ox && oy && (isBlocked(cx + ox, cy) || isBlocked(cx, cy + oy))) continue;
      const ni = ny * MAP_W + nx;
      if (closed[ni]) continue;
      const t = g[cur.i] + ((ox && oy) ? 1.414 : 1);
      if (t < g[ni]) { g[ni] = t; from[ni] = cur.i; open.push({ i: ni, f: t + h(ni) }); }
    }
  }

  if (from[goal] === -1 && goal !== start) return null;
  const path = [];
  let n = goal;
  while (n !== -1 && n !== start) {
    path.push({ x: tileToWorld(n % MAP_W), z: tileToWorld((n / MAP_W) | 0) });
    n = from[n];
  }
  return path.reverse();
}

/* ============================ COLLISION ================================= */

function blockedAt(x, z, r) {
  const minX = worldToTile(x - r), maxX = worldToTile(x + r);
  const minY = worldToTile(z - r), maxY = worldToTile(z + r);
  for (let ty = minY; ty <= maxY; ty++)
    for (let tx = minX; tx <= maxX; tx++)
      if (isBlocked(tx, ty)) return true;
  return false;
}

/** Slide along surfaces instead of sticking to them. */
function moveEntity(ent, dx, dz, r) {
  if (dx && !blockedAt(ent.x + dx, ent.z, r)) ent.x += dx;
  if (dz && !blockedAt(ent.x, ent.z + dz, r)) ent.z += dz;
}

/** Last-resort recovery: if an entity ends up embedded in geometry, shove it
    to the nearest tile centre it actually fits in. */
/** True if you can slide straight from A to B without crossing solid tiles.
 *  The tile B itself sits in is ignored — B may be an entity embedded in
 *  geometry that we are trying to get out of. */
function clearPathBetween(x0, z0, x1, z1) {
  const endX = worldToTile(x1), endZ = worldToTile(z1);
  const dist = Math.hypot(x1 - x0, z1 - z0);
  const steps = Math.max(1, Math.ceil(dist / (TILE * 0.25)));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const tx = worldToTile(x0 + (x1 - x0) * t);
    const tz = worldToTile(z0 + (z1 - z0) * t);
    if (tx === endX && tz === endZ) continue;
    if (isBlocked(tx, tz)) return false;
  }
  return true;
}

function unstick(ent, r) {
  // Only rescue an entity that is genuinely INSIDE solid geometry. Using the
  // radius here meant merely leaning on a locked gate counted as stuck, and
  // the rescue below would then hop her straight through it.
  if (!isBlocked(worldToTile(ent.x), worldToTile(ent.z))) return false;

  const tx = worldToTile(ent.x), tz = worldToTile(ent.z);

  // Work outwards a ring at a time so the escape is always the smallest hop
  // available, and prefer somewhere reachable without crossing more solid
  // ground. The fallback exists so an embedded entity is never stranded.
  for (let ring = 1; ring <= 3; ring++) {
    let best = null, bestD = Infinity;
    let fallback = null, fallbackD = Infinity;

    for (let oz = -ring; oz <= ring; oz++) {
      for (let ox = -ring; ox <= ring; ox++) {
        if (Math.max(Math.abs(ox), Math.abs(oz)) !== ring) continue;   // this ring only
        const nx = tx + ox, nz = tz + oz;
        if (isBlocked(nx, nz)) continue;
        const cx = tileToWorld(nx), cz = tileToWorld(nz);
        if (blockedAt(cx, cz, r)) continue;

        const d = (cx - ent.x) ** 2 + (cz - ent.z) ** 2;
        if (clearPathBetween(cx, cz, ent.x, ent.z)) {
          if (d < bestD) { bestD = d; best = [cx, cz]; }
        } else if (d < fallbackD) {
          fallbackD = d; fallback = [cx, cz];
        }
      }
    }
    const pick2 = best || fallback;
    if (pick2) { ent.x = pick2[0]; ent.z = pick2[1]; return true; }
  }
  return false;
}

/** Grid-marched line of sight on the XZ plane. */
function hasLOS(x0, z0, x1, z1) {
  const d = Math.hypot(x1 - x0, z1 - z0);
  const steps = Math.ceil(d / (TILE * 0.35));
  const dx = (x1 - x0) / steps, dz = (z1 - z0) / steps;
  let x = x0, z = z0;
  for (let i = 0; i < steps; i++) {
    x += dx; z += dz;
    if (isWallTile(worldToTile(x), worldToTile(z))) return false;
  }
  return true;
}

/* ============================ AUDIO ===================================== */

const Sound = {
  ctx: null, master: null, drone: null, chase: null,

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);

    const o = this.ctx.createOscillator();
    o.type = 'sawtooth'; o.frequency.value = 40;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 150;
    this.drone = this.ctx.createGain();
    this.drone.gain.value = 0.07;
    o.connect(f).connect(this.drone).connect(this.master);
    o.start();

    this.chase = this.ctx.createGain();
    this.chase.gain.value = 0;
    this.chase.connect(this.master);
    [104, 110.5].forEach(fr => {
      const osc = this.ctx.createOscillator();
      osc.type = 'square'; osc.frequency.value = fr;
      const gg = this.ctx.createGain(); gg.gain.value = 0.045;
      osc.connect(gg).connect(this.chase);
      osc.start();
    });
  },

  setChase(v) {
    if (!this.ctx) return;
    this.chase.gain.setTargetAtTime(clamp(v, 0, 1) * 0.5, this.ctx.currentTime, 0.3);
  },

  blip({ freq = 220, type = 'sine', dur = 0.12, vol = 0.2, slide = 0 }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  },

  noise(dur = 0.3, vol = 0.3, cut = 1200) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const s = this.ctx.createBufferSource(); s.buffer = buf;
    const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cut;
    const g = this.ctx.createGain(); g.gain.value = vol;
    s.connect(f).connect(g).connect(this.master);
    s.start(t);
  },

  step()    { this.noise(0.06, 0.07, 600); },
  // Sprinting: a harder heel strike with a low thud under it.
  sprintStep() {
    this.noise(0.09, 0.16, 1100);
    this.blip({ freq: 92, type: 'sine', dur: 0.09, vol: 0.15, slide: -34 });
  },
  // Ragged breathing while running, pitched by how spent you are.
  breath(exhausted) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const dur = exhausted ? 0.5 : 0.34;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const k = i / len;                       // swell then fall away
      d[i] = (Math.random() * 2 - 1) * Math.sin(k * Math.PI) * 0.9;
    }
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = exhausted ? 620 : 900;
    f.Q.value = 1.4;
    const g = this.ctx.createGain();
    g.gain.value = exhausted ? 0.3 : 0.17;
    src.connect(f).connect(g).connect(this.master);
    src.start(t);
  },
  creak()   { this.blip({ freq: 90, type: 'sawtooth', dur: 0.55, vol: 0.09, slide: 40 });
              this.noise(0.4, 0.05, 900); },
  trap()    { this.noise(0.18, 0.34, 3500);
              this.blip({ freq: 300, type: 'square', dur: 0.22, vol: 0.26, slide: -190 }); },
  struggle(){ this.noise(0.07, 0.12, 1400); },
  throwWhoosh() { this.noise(0.16, 0.10, 900); },
  // Climbing into a locker / shuffling under a bed.
  hide() {
    this.noise(0.22, 0.13, 700);
    this.blip({ freq: 120, type: 'sine', dur: 0.16, vol: 0.11, slide: -40 });
  },
  // Transformers letting go somewhere below you.
  powerDown() {
    this.blip({ freq: 150, type: 'sawtooth', dur: 1.5, vol: 0.22, slide: -128 });
    this.noise(1.1, 0.16, 700);
  },
  // Bone off bone — the skull connecting.
  skullHit() {
    this.noise(0.16, 0.34, 2600);
    this.blip({ freq: 210, type: 'square', dur: 0.2, vol: 0.28, slide: -150 });
    setTimeout(() => this.blip({ freq: 90, type: 'sine', dur: 0.3, vol: 0.2, slide: -40 }), 70);
  },
  clatter() { this.noise(0.09, 0.16, 4200);
              this.blip({ freq: 520 + Math.random() * 400, type: 'square', dur: 0.06, vol: 0.09 }); },
  pickup()  { this.blip({ freq: 620, type: 'triangle', dur: 0.18, vol: 0.24, slide: 420 }); },
  deny()    { this.blip({ freq: 150, type: 'square', dur: 0.15, vol: 0.18, slide: -60 }); },
  unlock()  { this.noise(0.12, 0.18, 2600);
              this.blip({ freq: 420, type: 'square', dur: 0.1, vol: 0.16 });
              setTimeout(() => this.blip({ freq: 700, type: 'triangle', dur: 0.22, vol: 0.18, slide: 180 }), 90); },
  tick()    { this.blip({ freq: 1100, type: 'square', dur: 0.04, vol: 0.10 }); },
  heart(v)  { this.blip({ freq: 56, type: 'sine', dur: 0.16, vol: 0.10 + v * 0.2, slide: -20 }); },
  scream()  { this.blip({ freq: 880, type: 'sawtooth', dur: 0.55, vol: 0.3, slide: -700 });
              this.noise(0.5, 0.22, 3000); },
  stab()    { this.noise(0.25, 0.35, 2400);
              this.blip({ freq: 240, type: 'square', dur: 0.3, vol: 0.25, slide: -180 }); },
  jumpscare(){ this.noise(1.1, 0.55, 6000);
              this.blip({ freq: 1400, type: 'sawtooth', dur: 1.0, vol: 0.4, slide: -1340 }); },
  win()     { [392, 523, 659, 784].forEach((f, i) =>
                setTimeout(() => this.blip({ freq: f, type: 'triangle', dur: 0.35, vol: 0.2 }), i * 150)); }
};

/* ============================ TEXTURES ================================== */
/* Drawn to canvases at boot — nothing is loaded from disk or network. */

let maxAniso = 1;

function makeCanvas(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  // Keeps floors and long walls sharp at grazing angles instead of smearing.
  tex.anisotropy = maxAniso;
  return tex;
}

/** Non-square variant, for things like door signs. */
function makeCanvasWH(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

/* Checkerboard lino, filthy — the floor from the ward reference. */
function floorTexture() {
  return makeCanvas(256, (g, s) => {
    const cell = s / 4;
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      g.fillStyle = (x + y) % 2 ? '#2b2c25' : '#8d8b74';
      g.fillRect(x * cell, y * cell, cell, cell);
      g.strokeStyle = 'rgba(0,0,0,.45)';
      g.strokeRect(x * cell + .5, y * cell + .5, cell - 1, cell - 1);
    }
    // Ground-in filth, heaviest along the grout lines.
    for (let i = 0; i < 130; i++) {
      g.fillStyle = `rgba(38,36,24,${Math.random() * .22})`;
      g.beginPath();
      g.arc(Math.random() * s, Math.random() * s, Math.random() * 26 + 4, 0, 6.28);
      g.fill();
    }
    for (let i = 0; i < 30; i++) {
      g.fillStyle = `rgba(74,80,48,${Math.random() * .18})`;   // mould creep
      g.beginPath();
      g.arc(Math.random() * s, Math.random() * s, Math.random() * 18 + 3, 0, 6.28);
      g.fill();
    }
    for (let i = 0; i < 7; i++)
      bloodSplatter(g, Math.random() * s, Math.random() * s, .7 + Math.random(), .3 + Math.random() * .25);
    // Drag streaks.
    for (let i = 0; i < 3; i++) {
      const y = Math.random() * s;
      const grad = g.createLinearGradient(0, y, s, y);
      grad.addColorStop(0, 'rgba(70,12,10,0)');
      grad.addColorStop(.5, `rgba(70,12,10,${.18 + Math.random() * .16})`);
      grad.addColorStop(1, 'rgba(70,12,10,0)');
      g.fillStyle = grad;
      g.fillRect(0, y, s, 10 + Math.random() * 14);
    }
  });
}

/* Wall of steel body-storage drawers, from the morgue reference. */
function morgueTexture() {
  return makeCanvas(256, (g, s) => {
    g.fillStyle = '#5c6355';
    g.fillRect(0, 0, s, s);
    const cols = 3, rows = 3, pad = 4;
    const w = s / cols, h = s / rows;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x = c * w + pad, y = r * h + pad, dw = w - pad * 2, dh = h - pad * 2;
      const grad = g.createLinearGradient(x, y, x, y + dh);
      grad.addColorStop(0, '#9aa392');
      grad.addColorStop(.5, '#7e876f');
      grad.addColorStop(1, '#68715c');
      g.fillStyle = grad;
      g.fillRect(x, y, dw, dh);
      g.strokeStyle = 'rgba(20,24,16,.75)';
      g.lineWidth = 2;
      g.strokeRect(x, y, dw, dh);
      // Latch handle and the little card holder.
      g.fillStyle = '#3f4638';
      g.fillRect(x + dw * .40, y + dh * .44, dw * .20, dh * .09);
      g.fillStyle = '#c9c9b4';
      g.fillRect(x + dw * .12, y + dh * .16, dw * .24, dh * .12);
      // Streaked rust running out of the seams.
      for (let i = 0; i < 5; i++) {
        g.fillStyle = `rgba(96,58,24,${Math.random() * .3 + .1})`;
        g.fillRect(x + Math.random() * dw, y + dh * .5, 2, Math.random() * dh * .5);
      }
    }
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(30,38,22,${Math.random() * .3})`;
      g.beginPath();
      g.arc(Math.random() * s, Math.random() * s, Math.random() * 20 + 3, 0, 6.28);
      g.fill();
    }
    for (let i = 0; i < 3; i++)
      bloodSplatter(g, Math.random() * s, Math.random() * s, .8, .3);
  });
}

/* --- gore helpers, shared by the wall variants --- */

function bloodSplatter(g, x, y, scale, alpha) {
  g.fillStyle = `rgba(${86 + Math.random() * 30 | 0}, ${10 + Math.random() * 8 | 0}, 8, ${alpha})`;
  g.beginPath();
  g.arc(x, y, 7 * scale, 0, 6.28);
  g.fill();
  for (let i = 0; i < 12; i++) {
    const a = Math.random() * 6.28, r = (8 + Math.random() * 26) * scale;
    g.beginPath();
    g.arc(x + Math.cos(a) * r, y + Math.sin(a) * r, (1 + Math.random() * 3.4) * scale, 0, 6.28);
    g.fill();
  }
}

function bloodDrip(g, x, y, len, alpha) {
  g.fillStyle = `rgba(94, 12, 9, ${alpha})`;
  g.fillRect(x, y, 2 + Math.random() * 2, len);
  g.beginPath();
  g.arc(x + 1, y + len, 2.4, 0, 6.28);
  g.fill();
}

/** A smeared palm print — the reliably unpleasant one. */
function handPrint(g, x, y, scale, alpha) {
  g.save();
  g.translate(x, y);
  g.scale(scale, scale);
  g.fillStyle = `rgba(88, 11, 9, ${alpha})`;
  g.beginPath();
  g.ellipse(0, 0, 9, 11, 0, 0, 6.28);
  g.fill();
  for (let i = 0; i < 5; i++) {                       // fingers
    const a = -1.9 + i * 0.42;
    g.save();
    g.translate(Math.cos(a) * 10, Math.sin(a) * 10 - 2);
    g.rotate(a + Math.PI / 2);
    g.beginPath();
    g.ellipse(0, 0, 2.6, 7.5, 0, 0, 6.28);
    g.fill();
    g.restore();
  }
  g.restore();
}

function scratches(g, x, y, len, count) {
  for (let i = 0; i < count; i++) {
    g.strokeStyle = `rgba(28, 20, 18, ${0.35 + Math.random() * 0.3})`;
    g.lineWidth = 1 + Math.random() * 1.6;
    g.beginPath();
    const ox = x + i * (5 + Math.random() * 4);
    g.moveTo(ox, y);
    g.quadraticCurveTo(ox + 8, y + len * 0.5, ox + 3 + Math.random() * 10, y + len);
    g.stroke();
  }
}

/** variant: 0 = decayed, 1 = stained + blood, 2 = a very bad room */
function wallTexture(variant) {
  return makeCanvas(256, (g, s) => {
    // Sickly olive plaster, blotchy rather than flat.
    g.fillStyle = '#7c7a58';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 120; i++) {
      const tone = ['#6d6b4a', '#8a8865', '#5f5e40', '#918f6c'][randInt(0, 3)];
      g.globalAlpha = 0.10 + Math.random() * 0.22;
      g.fillStyle = tone;
      g.beginPath();
      g.arc(Math.random() * s, Math.random() * s, Math.random() * 34 + 6, 0, 6.28);
      g.fill();
    }
    g.globalAlpha = 1;

    // Paint peeling away to darker plaster underneath.
    for (let i = 0; i < 14; i++) {
      const x = Math.random() * s, y = Math.random() * s * .72;
      const rw = 12 + Math.random() * 44, rh = 10 + Math.random() * 40;
      g.fillStyle = 'rgba(58,54,38,.55)';
      g.beginPath();
      g.ellipse(x, y, rw * .5, rh * .5, Math.random() * 3, 0, 6.28);
      g.fill();
      g.strokeStyle = 'rgba(150,148,120,.35)';
      g.lineWidth = 1.5;
      g.stroke();
    }

    // Water running down from the ceiling — the signature of a dead building.
    for (let i = 0; i < 9; i++) {
      const x = Math.random() * s, w = 6 + Math.random() * 20;
      const grad = g.createLinearGradient(x, 0, x, s * .8);
      grad.addColorStop(0, 'rgba(40,44,26,.5)');
      grad.addColorStop(1, 'rgba(40,44,26,0)');
      g.fillStyle = grad;
      g.fillRect(x, 0, w, s * .8);
    }

    // Mould blooming in the damp.
    for (let i = 0; i < 26; i++) {
      g.fillStyle = `rgba(46,58,28,${Math.random() * .34 + .08})`;
      g.beginPath();
      g.arc(Math.random() * s, Math.random() * s, Math.random() * 22 + 4, 0, 6.28);
      g.fill();
    }

    // Lower tiled band with a chair rail.
    g.fillStyle = '#6b7256';
    g.fillRect(0, s * 0.62, s, s * 0.38);
    const cell = s / 8;
    g.strokeStyle = 'rgba(0,0,0,.30)';
    for (let y = s * 0.62; y < s; y += cell)
      for (let x = 0; x < s; x += cell) g.strokeRect(x + .5, y + .5, cell - 1, cell - 1);
    for (let i = 0; i < 40; i++) {      // grime settled into the tile band
      g.fillStyle = `rgba(28,32,18,${Math.random() * .3})`;
      g.beginPath();
      g.arc(Math.random() * s, s * .62 + Math.random() * s * .38, Math.random() * 14 + 3, 0, 6.28);
      g.fill();
    }
    g.fillStyle = '#4a4f36';
    g.fillRect(0, s * 0.60, s, 4);

    // Rust bleeding from fixings.
    for (let i = 0; i < 12; i++) {
      g.fillStyle = `rgba(104, 60, 22, ${Math.random() * .22 + .06})`;
      g.fillRect(Math.random() * s, Math.random() * s, 2 + Math.random() * 3, 20 + Math.random() * 70);
    }

    if (variant >= 1) {
      for (let i = 0; i < 5; i++)
        bloodSplatter(g, Math.random() * s, Math.random() * s * .8, .6 + Math.random() * .7, .35 + Math.random() * .3);
      for (let i = 0; i < 7; i++)
        bloodDrip(g, Math.random() * s, Math.random() * s * .5, 20 + Math.random() * 70, .3 + Math.random() * .35);
      scratches(g, Math.random() * s * .7, s * .2, 60, 4);
    }

    if (variant >= 2) {
      handPrint(g, 40 + Math.random() * 60, 90 + Math.random() * 60, 1.5 + Math.random(), .55);
      handPrint(g, 150 + Math.random() * 70, 70 + Math.random() * 90, 1.3 + Math.random(), .45);
      for (let i = 0; i < 4; i++)
        bloodSplatter(g, Math.random() * s, Math.random() * s, 1 + Math.random(), .4);
      // A long smear, as if something was dragged along the wall.
      const sy = 100 + Math.random() * 60;
      const grad = g.createLinearGradient(0, sy, s, sy);
      grad.addColorStop(0, 'rgba(84,10,8,0)');
      grad.addColorStop(.5, 'rgba(84,10,8,.5)');
      grad.addColorStop(1, 'rgba(84,10,8,0)');
      g.fillStyle = grad;
      g.fillRect(0, sy, s, 16 + Math.random() * 12);
      scratches(g, 20, s * .3, 90, 5);
    }
  });
}

/* Suspended panel ceiling: grid tiles, stains, and the odd vent grille. */
function ceilingTexture() {
  return makeCanvas(128, (g, s) => {
    g.fillStyle = '#585c46'; g.fillRect(0, 0, s, s);
    g.strokeStyle = 'rgba(12,14,8,.55)'; g.lineWidth = 3;
    g.strokeRect(1.5, 1.5, s - 3, s - 3);

    // Water damage soaking through the tile.
    for (let i = 0; i < 12; i++) {
      g.fillStyle = `rgba(58,52,26,${Math.random() * .35})`;
      g.beginPath();
      g.arc(Math.random() * s, Math.random() * s, Math.random() * 24 + 5, 0, 6.28);
      g.fill();
    }
    // Vent grille on some tiles.
    if (Math.random() < .5) {
      g.fillStyle = '#3d4232';
      g.fillRect(s * .28, s * .28, s * .44, s * .44);
      g.fillStyle = '#7d8468';
      for (let i = 0; i < 6; i++)
        g.fillRect(s * .30, s * .31 + i * (s * .066), s * .40, s * .026);
    }
    for (let i = 0; i < 20; i++) {
      g.fillStyle = `rgba(0,0,0,.16)`;
      g.beginPath();
      g.arc(Math.random() * s, Math.random() * s, Math.random() * 10 + 2, 0, 6.28);
      g.fill();
    }
  });
}

/* ============================ SCENE ===================================== */

let renderer, scene, camera, flashlight, worldGroup;
let ambientLight = null, hemiLight = null;
let grannyObj = null, viewSyringe = null;
let itemMeshes = [];

function initThree() {
  const canvas = document.getElementById('game');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputEncoding = THREE.sRGBEncoding;
  // Filmic response: rolls off highlights instead of clipping them, which is
  // what stops the torch blowing out to white when you face a near wall.
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
  maxAniso = renderer.capabilities.getMaxAnisotropy();

  scene = new THREE.Scene();
  // Sickly green haze, like the morgue reference.
  scene.background = new THREE.Color(0x070c07);
  scene.fog = new THREE.FogExp2(0x0a1109, 0.055);

  camera = new THREE.PerspectiveCamera(78, window.innerWidth / window.innerHeight, 0.05, 160);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  ambientLight = new THREE.AmbientLight(0x35422a, 0.12);
  scene.add(ambientLight);
  hemiLight = new THREE.HemisphereLight(0x556b3f, 0x0b100a, 0.12);
  scene.add(hemiLight);

  // Flashlight rides with the camera.
  flashlight = new THREE.SpotLight(0xf6f0d4, 1.35, 30, Math.PI * 0.22, 0.7, 1.75);
  flashlight.castShadow = true;
  flashlight.shadow.mapSize.set(512, 512);
  flashlight.shadow.camera.near = 0.4;
  flashlight.shadow.camera.far = 34;
  flashlight.shadow.bias = -0.0022;
  flashlight.position.set(0.22, -0.12, 0);
  flashlight.target.position.set(0, -0.05, -1);
  camera.add(flashlight);
  camera.add(flashlight.target);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
}

function buildWorld() {
  if (worldGroup) {
    scene.remove(worldGroup);
    worldGroup.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose());
    });
  }
  worldGroup = new THREE.Group();
  scene.add(worldGroup);

  const W = MAP_W * TILE, H = MAP_H * TILE;

  // --- Floor ---
  const fTex = floorTexture();
  fTex.repeat.set(MAP_W / 2, MAP_H / 2);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(W, H),
    new THREE.MeshStandardMaterial({ map: fTex, roughness: 0.92, metalness: 0.04 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(W / 2, 0, H / 2);
  floor.receiveShadow = true;
  worldGroup.add(floor);

  // --- Ceiling ---
  const cTex = ceilingTexture();
  cTex.repeat.set(MAP_W, MAP_H);
  const ceil = new THREE.Mesh(
    new THREE.PlaneGeometry(W, H),
    new THREE.MeshStandardMaterial({ map: cTex, roughness: 1 })
  );
  ceil.rotation.x = Math.PI / 2;
  ceil.position.set(W / 2, WALL_H, H / 2);
  worldGroup.add(ceil);

  // --- Walls (instanced; only tiles that actually face open space) ---
  const visible = [];
  for (let ty = 0; ty < MAP_H; ty++)
    for (let tx = 0; tx < MAP_W; tx++) {
      if (!isWallTile(tx, ty)) continue;
      if (isWallTile(tx + 1, ty) && isWallTile(tx - 1, ty) &&
          isWallTile(tx, ty + 1) && isWallTile(tx, ty - 1)) continue;   // fully buried
      visible.push([tx, ty]);
    }

  // Three gore levels, three instanced meshes — still only three draw calls,
  // but the ward stops looking like one repeated tile.
  const buckets = [[], [], [], []];         // 3 = morgue drawers
  for (const w of visible) {
    const r = Math.random();
    buckets[r < 0.44 ? 0 : r < 0.72 ? 1 : r < 0.88 ? 2 : 3].push(w);
  }

  const m = new THREE.Matrix4();
  buckets.forEach((bucket, variant) => {
    if (!bucket.length) return;
    const tex = variant === 3 ? morgueTexture() : wallTexture(variant);
    const mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(TILE, WALL_H, TILE),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.88, metalness: 0.04 }),
      bucket.length
    );
    mesh.castShadow = mesh.receiveShadow = true;
    bucket.forEach(([tx, ty], i) => {
      m.makeTranslation(tileToWorld(tx), WALL_H / 2, tileToWorld(ty));
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
    worldGroup.add(mesh);
  });

  buildProps3D();
  buildCeilingLamps();
  buildGates();
  buildTraps();
  buildWallMessages();
  buildMinimap();
}

let monitors = [];
let cabinet = null;          // the locked supply cabinet in the theatre
let theatreRig = null;       // swinging lamps + chains, animated each frame

function buildProps3D() {
  monitors = [];
  cabinet = null;
  theatreRig = null;
  hideSpots = [];
  const sheet = new THREE.MeshStandardMaterial({ color: 0xc9c6bd, roughness: .9 });
  const frame = new THREE.MeshStandardMaterial({ color: 0x59606a, roughness: .6, metalness: .5 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x47554e, roughness: .55, metalness: .55 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0xaeb6bd, metalness: .85, roughness: .3 });
  const caseMat = new THREE.MeshStandardMaterial({ color: 0x2f3640, roughness: .7, metalness: .2 });
  const bagMat = new THREE.MeshStandardMaterial({
    color: 0xd8e8c0, roughness: .35, transparent: true, opacity: .85 });
  const lineMat = new THREE.MeshStandardMaterial({ color: 0x8f2320, roughness: .5 });
  const tankMat = new THREE.MeshStandardMaterial({ color: 0x2f6b8a, metalness: .6, roughness: .35 });
  const bloodBowl = new THREE.MeshStandardMaterial({ color: 0x6b1410, roughness: .45, metalness: .3 });
  const screenMat = new THREE.MeshStandardMaterial({
    color: 0x0a1a12, emissive: 0x39ff88, emissiveIntensity: .9, roughness: .4 });
  const bloodPlane = new THREE.MeshStandardMaterial({
    color: 0x2e0705, roughness: .28, metalness: .15,
    transparent: true, opacity: .82, side: THREE.DoubleSide });

  for (const p of props) {
    const x = tileToWorld(p.tx) + (p.w - 1) * TILE / 2;
    const z = tileToWorld(p.ty) + (p.h - 1) * TILE / 2;

    let g = null;

    if (p.type === 'bed') {
      g = new THREE.Group();
      const base = new THREE.Mesh(new THREE.BoxGeometry(p.w * TILE * .8, .18, p.h * TILE * .8), frame);
      base.position.y = .55;
      const mattress = new THREE.Mesh(new THREE.BoxGeometry(p.w * TILE * .74, .22, p.h * TILE * .72), sheet);
      mattress.position.y = .74;
      const head = new THREE.Mesh(new THREE.BoxGeometry(.12, .8, p.h * TILE * .78), frame);
      head.position.set(-p.w * TILE * .38, .75, 0);
      // A stained sheet — somebody was in this bed.
      const stain = new THREE.Mesh(
        new THREE.PlaneGeometry(p.w * TILE * .5, p.h * TILE * .5),
        new THREE.MeshStandardMaterial({ color: 0x6d1210, roughness: 1, transparent: true, opacity: .75 }));
      stain.rotation.x = -Math.PI / 2;
      stain.position.set(0, .86, 0);
      [base, mattress, head, stain].forEach(o => { o.castShadow = true; o.receiveShadow = true; g.add(o); });

    } else if (p.type === 'iv') {
      g = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(.03, .03, 1.9, 8), steelMat);
      pole.position.y = .95;
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(.26, .26, .04, 12), steelMat);
      const bag = new THREE.Mesh(new THREE.BoxGeometry(.22, .34, .1), bagMat);
      bag.position.set(.14, 1.62, 0);
      const line = new THREE.Mesh(new THREE.CylinderGeometry(.008, .008, .7, 6), lineMat);
      line.position.set(.14, 1.1, 0);
      [pole, foot, bag, line].forEach(o => { o.castShadow = true; g.add(o); });

    } else if (p.type === 'monitor') {
      g = new THREE.Group();
      const stand = new THREE.Mesh(new THREE.CylinderGeometry(.04, .04, 1.2, 8), steelMat);
      stand.position.y = .6;
      const box = new THREE.Mesh(new THREE.BoxGeometry(.5, .38, .3), caseMat);
      box.position.y = 1.35;
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(.38, .26), screenMat);
      screen.position.set(0, 1.36, .151);
      [stand, box, screen].forEach(o => { o.castShadow = true; g.add(o); });
      g.userData.screen = screen;
      monitors.push(g);

    } else if (p.type === 'oxygen') {
      g = new THREE.Group();
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(.17, .17, 1.15, 14), tankMat);
      tank.position.y = .58;
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(.06, .06, .18, 10), steelMat);
      neck.position.y = 1.24;
      const valve = new THREE.Mesh(new THREE.TorusGeometry(.08, .022, 6, 12), steelMat);
      valve.position.y = 1.34; valve.rotation.x = Math.PI / 2;
      [tank, neck, valve].forEach(o => { o.castShadow = true; g.add(o); });

    } else if (p.type === 'tray') {
      g = new THREE.Group();
      const top = new THREE.Mesh(new THREE.BoxGeometry(.72, .05, .48), steelMat);
      top.position.y = .95;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(.03, .03, .95, 8), steelMat);
      leg.position.y = .47;
      g.add(top, leg);
      // Instruments laid out on the tray.
      for (let i = 0; i < 4; i++) {
        const tool = new THREE.Mesh(
          new THREE.BoxGeometry(.04 + Math.random() * .03, .012, .2 + Math.random() * .12), steelMat);
        tool.position.set(-.24 + i * .16, 1.0, rand(-.1, .1));
        tool.rotation.y = rand(-.5, .5);
        g.add(tool);
      }
      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(.12, .09, .07, 12), bloodBowl);
      bowl.position.set(.22, 1.0, .08);
      g.add(bowl);
      g.children.forEach(o => o.castShadow = true);

    } else if (p.type === 'wheelchair') {
      g = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.BoxGeometry(.5, .06, .5), caseMat);
      seat.position.y = .5;
      const back = new THREE.Mesh(new THREE.BoxGeometry(.5, .55, .06), caseMat);
      back.position.set(0, .78, -.24);
      const wheelGeo = new THREE.TorusGeometry(.29, .035, 6, 16);
      const wl = new THREE.Mesh(wheelGeo, steelMat);
      wl.position.set(-.3, .3, 0);
      const wr = new THREE.Mesh(wheelGeo, steelMat);
      wr.position.set(.3, .3, 0);
      [seat, back, wl, wr].forEach(o => { o.castShadow = true; g.add(o); });

    } else if (p.type === 'slab') {
      g = new THREE.Group();
      const top = new THREE.Mesh(new THREE.BoxGeometry(TILE * .6, .1, 1.0), steelMat);
      top.position.y = .8;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(.06, .06, .8, 8), steelMat);
      leg.position.y = .4;
      g.add(top, leg);
      if (Math.random() < .75) {                      // most slabs are occupied
        const body = makeCorpse(Math.random() < .5 ? 'lying' : 'curled');
        body.position.y += .85;         // slab top height, so it rests on it
        body.rotation.y = Math.PI / 2;
        g.add(body);
      }

    } else if (p.type === 'shelf') {
      g = new THREE.Group();
      const frame = new THREE.Mesh(new THREE.BoxGeometry(TILE * .7, 2.2, .5), caseMat);
      frame.position.y = 1.1;
      g.add(frame);
      for (let s = 0; s < 4; s++) {                   // rows of bottles
        for (let b = 0; b < 5; b++) {
          if (Math.random() < .3) continue;
          const bottle = new THREE.Mesh(
            new THREE.CylinderGeometry(.05, .05, .18, 7),
            Math.random() < .5 ? bagMat : bloodBowl);
          bottle.position.set(-.7 + b * .34, .45 + s * .52, .18);
          g.add(bottle);
        }
      }

    } else if (p.type === 'xray') {
      g = new THREE.Group();
      const column = new THREE.Mesh(new THREE.BoxGeometry(.3, 2.3, .3), caseMat);
      column.position.set(-.8, 1.15, 0);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.6, .16, .2), caseMat);
      arm.position.set(0, 2.1, 0);
      const emitter = new THREE.Mesh(new THREE.CylinderGeometry(.26, .34, .4, 12), caseMat);
      emitter.position.set(.6, 1.75, 0);
      const bedTop = new THREE.Mesh(new THREE.BoxGeometry(1.9, .1, .8), sheet);
      bedTop.position.set(.2, .85, 0);
      g.add(column, arm, emitter, bedTop);
      g.children.forEach(o => o.castShadow = true);

    } else if (p.type === 'viewbox') {
      g = new THREE.Group();
      const box = new THREE.Mesh(new THREE.BoxGeometry(1.2, .9, .1),
        new THREE.MeshStandardMaterial({ color: 0xdfe8ef, emissive: 0xbcd0e0,
                                         emissiveIntensity: .9, roughness: .5 }));
      box.position.y = 1.6;
      // Films clipped to the light box.
      for (let i = 0; i < 2; i++) {
        const film = new THREE.Mesh(new THREE.PlaneGeometry(.5, .7),
          new THREE.MeshStandardMaterial({ color: 0x1c2630, transparent: true, opacity: .8 }));
        film.position.set(-.28 + i * .56, 1.6, .06);
        g.add(film);
      }
      g.add(box);

    } else if (p.type === 'bench') {
      g = new THREE.Group();
      const top = new THREE.Mesh(new THREE.BoxGeometry(TILE * .8, .09, .7), caseMat);
      top.position.y = .95;
      const under = new THREE.Mesh(new THREE.BoxGeometry(TILE * .75, .8, .6), metal);
      under.position.y = .5;
      g.add(top, under);
      for (let i = 0; i < 6; i++) {                   // glassware
        const flask = new THREE.Mesh(
          new THREE.CylinderGeometry(.06, .09, .22, 8),
          Math.random() < .4 ? bloodBowl : bagMat);
        flask.position.set(rand(-.9, .9), 1.1, rand(-.2, .2));
        g.add(flask);
      }
      g.children.forEach(o => o.castShadow = true);

    } else if (p.type === 'crate') {
      g = new THREE.Group();
      const n = randInt(1, 3);
      for (let i = 0; i < n; i++) {
        const c = new THREE.Mesh(new THREE.BoxGeometry(.9, .6, .8),
          new THREE.MeshStandardMaterial({ color: 0x5a5340, roughness: .95 }));
        c.position.set(rand(-.2, .2), .3 + i * .62, rand(-.2, .2));
        c.rotation.y = rand(-.3, .3);
        c.castShadow = true;
        g.add(c);
      }

    } else if (p.type === 'optable') {
      g = new THREE.Group();
      const top = new THREE.Mesh(new THREE.BoxGeometry(2.3, .12, 1.0), steelMat);
      top.position.y = .95;
      const column = new THREE.Mesh(new THREE.CylinderGeometry(.14, .2, .9, 10), steelMat);
      column.position.y = .45;
      const base = new THREE.Mesh(new THREE.BoxGeometry(.9, .1, .7), steelMat);
      base.position.y = .05;
      g.add(top, column, base);

      // A body under a stained sheet. The shape is what sells it.
      const sheetMat = new THREE.MeshStandardMaterial({ map: sheetTexture(), roughness: 1 });
      const torso = new THREE.Mesh(new THREE.CapsuleGeometry(.28, .95, 5, 12), sheetMat);
      torso.rotation.z = Math.PI / 2;
      torso.position.set(-.1, 1.16, 0);
      const skull = new THREE.Mesh(new THREE.SphereGeometry(.2, 12, 10), sheetMat);
      skull.position.set(.83, 1.14, 0);
      const feet = new THREE.Mesh(new THREE.BoxGeometry(.22, .2, .42), sheetMat);
      feet.position.set(-.95, 1.1, 0);
      g.add(torso, skull, feet);

      // Restraint straps across the sheet.
      const strapMat = new THREE.MeshStandardMaterial({ color: 0x2a2a26, roughness: .9 });
      for (const sx of [-.6, .25]) {
        const strap = new THREE.Mesh(new THREE.BoxGeometry(.1, .5, 1.04), strapMat);
        strap.position.set(sx, 1.05, 0);
        g.add(strap);
      }
      // Blood running off the table edge into a pool.
      const drip = new THREE.Mesh(new THREE.PlaneGeometry(1.6, .16), bloodPlane);
      drip.position.set(0, .84, .5);
      const pool = new THREE.Mesh(new THREE.CircleGeometry(.85, 20), bloodPlane);
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(0, .015, .35);
      g.add(drip, pool);
      g.children.forEach(o => { o.castShadow = true; o.receiveShadow = true; });

    } else if (p.type === 'cabinet') {
      g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.5, 2.3, .6), caseMat);
      body.position.y = 1.15;
      const glassMat = new THREE.MeshStandardMaterial({
        color: 0xb8d0c8, roughness: .05, metalness: .2, transparent: true, opacity: .32 });
      // Two doors, hinged at their outer edges so they can swing open.
      const doors = [];
      for (const side of [-1, 1]) {
        const hinge = new THREE.Group();
        hinge.position.set(side * .74, 1.2, .3);
        const door = new THREE.Mesh(new THREE.BoxGeometry(.72, 2.0, .06), glassMat);
        door.position.x = -side * .36;
        const bar = new THREE.Mesh(new THREE.BoxGeometry(.72, .07, .08), steelMat);
        bar.position.set(-side * .36, 0, .02);
        hinge.add(door, bar);
        g.add(hinge);
        doors.push(hinge);
      }
      // Shelves, and a padlock that says "not yet".
      for (let i = 0; i < 3; i++) {
        const shelf = new THREE.Mesh(new THREE.BoxGeometry(1.4, .04, .5), steelMat);
        shelf.position.set(0, .5 + i * .62, 0);
        g.add(shelf);
      }
      const lock = new THREE.Mesh(new THREE.TorusGeometry(.08, .025, 6, 12),
        new THREE.MeshStandardMaterial({ color: 0xd9c46a, metalness: .9, roughness: .3,
                                          emissive: 0x3a2f08, emissiveIntensity: .6 }));
      lock.position.set(0, 1.2, .36);
      g.add(body, lock);
      lock.visible = false;                       // no padlock: nothing is locked
      g.userData = { doors, lock, locked: false };
      cabinet = { group: g, doors, lock, locked: false, x: 0, z: 0, open: 1 };
      // Stand its doors open so it reads as already ransacked.
      doors[0].rotation.y = -1.9;
      doors[1].rotation.y = 1.9;

    } else if (p.type === 'anesth') {
      g = new THREE.Group();
      const box = new THREE.Mesh(new THREE.BoxGeometry(.8, 1.1, .6), caseMat);
      box.position.y = 1.0;
      const cart = new THREE.Mesh(new THREE.BoxGeometry(.85, .5, .65), steelMat);
      cart.position.y = .3;
      const face = new THREE.Mesh(new THREE.PlaneGeometry(.5, .3), screenMat);
      face.position.set(0, 1.25, .301);
      for (let i = 0; i < 2; i++) {                       // gas cylinders
        const cyl = new THREE.Mesh(new THREE.CylinderGeometry(.11, .11, .8, 10), tankMat);
        cyl.position.set(-.28 + i * .56, .95, -.4);
        g.add(cyl);
      }
      const hose = new THREE.Mesh(new THREE.TorusGeometry(.22, .035, 6, 14), lineMat);
      hose.position.set(.3, .8, .35);
      hose.rotation.y = .6;
      g.add(box, cart, face, hose);
      g.children.forEach(o => o.castShadow = true);

    } else if (p.type === 'crashcart') {
      g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(.8, 1.0, .55),
        new THREE.MeshStandardMaterial({ color: 0x6b2420, roughness: .7 }));
      body.position.y = .55;
      for (let i = 0; i < 3; i++) {
        const drawer = new THREE.Mesh(new THREE.BoxGeometry(.72, .22, .04), steelMat);
        drawer.position.set(0, .3 + i * .28, .28);
        g.add(drawer);
      }
      const defib = new THREE.Mesh(new THREE.BoxGeometry(.45, .25, .35), caseMat);
      defib.position.y = 1.18;
      const paddle = new THREE.Mesh(new THREE.BoxGeometry(.12, .06, .18), steelMat);
      paddle.position.set(.2, 1.34, 0);
      g.add(body, defib, paddle);
      g.children.forEach(o => o.castShadow = true);

    } else if (p.type === 'mayo') {
      g = new THREE.Group();
      const tray = new THREE.Mesh(new THREE.BoxGeometry(.6, .04, .4), steelMat);
      tray.position.y = 1.15;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(.03, .03, 1.15, 8), steelMat);
      post.position.y = .57;
      const foot = new THREE.Mesh(new THREE.BoxGeometry(.5, .04, .3), steelMat);
      g.add(tray, post, foot);
      for (let i = 0; i < 5; i++) {                        // bloodied instruments
        const t = new THREE.Mesh(new THREE.BoxGeometry(.03, .01, .22), steelMat);
        t.position.set(-.2 + i * .1, 1.18, rand(-.08, .08));
        t.rotation.y = rand(-.6, .6);
        g.add(t);
      }
      const smear = new THREE.Mesh(new THREE.PlaneGeometry(.5, .3), bloodPlane);
      smear.rotation.x = -Math.PI / 2;
      smear.position.set(0, 1.175, 0);
      g.add(smear);

    } else if (p.type === 'kickbucket') {
      g = new THREE.Group();
      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(.3, .24, .34, 16), steelMat);
      bowl.position.y = .17;
      const fill = new THREE.Mesh(new THREE.CylinderGeometry(.27, .27, .02, 16), bloodBowl);
      fill.position.y = .3;
      g.add(bowl, fill);

    } else if (p.type === 'biohazard') {
      g = new THREE.Group();
      const bin = new THREE.Mesh(new THREE.BoxGeometry(.5, .75, .5),
        new THREE.MeshStandardMaterial({ color: 0x3f7a2c, roughness: .8 }));
      bin.position.y = .38;
      const lid = new THREE.Mesh(new THREE.BoxGeometry(.55, .07, .55),
        new THREE.MeshStandardMaterial({ color: 0x2c5a1e, roughness: .8 }));
      lid.position.y = .78;
      g.add(bin, lid);
      g.children.forEach(o => o.castShadow = true);

    } else if (p.type === 'stool') {
      g = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.CylinderGeometry(.22, .22, .07, 14), caseMat);
      seat.position.y = .6;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(.04, .04, .6, 8), steelMat);
      post.position.y = .3;
      g.add(seat, post);
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2;
        const leg = new THREE.Mesh(new THREE.BoxGeometry(.24, .03, .04), steelMat);
        leg.position.set(Math.cos(a) * .12, .04, Math.sin(a) * .12);
        leg.rotation.y = a;
        g.add(leg);
      }

    } else {
      g = new THREE.Group();
      const l = new THREE.Mesh(new THREE.BoxGeometry(TILE * .7, 2.1, TILE * .55), metal);
      l.position.y = 1.05;
      l.castShadow = l.receiveShadow = true;
      const handle = new THREE.Mesh(new THREE.BoxGeometry(.05, .3, .04), steelMat);
      handle.position.set(TILE * .3, 1.05, TILE * .28);
      g.add(l, handle);
    }

    if (g) {
      g.position.set(x, 0, z);
      // Theatre equipment sits square to the room; ward clutter can be askew.
      g.rotation.y = p.theatre ? 0 : rand(-.25, .25);
      worldGroup.add(g);
      if (p.type === 'cabinet' && cabinet) { cabinet.x = x; cabinet.z = z; }

      // Somewhere to disappear into. Beds are hidden under, so the spot sits
      // beside the frame; lockers you step into, so the spot is the locker.
      if (p.type === 'locker') registerHideSpot('locker', x, z);
      else if (p.type === 'bed') registerHideSpot('bed', x, z);
    }
  }

  if (theatreId >= 0) buildTheatreRig(rooms[theatreId]);
  scatterDead();
  scatterEquipment();
}

/* Loose medical kit dropped wherever it fell. All of it is low enough to walk
   over, so it dresses the floor without ever blocking a route. */
function scatterEquipment() {
  const steel  = new THREE.MeshStandardMaterial({ color: 0xa8b0b6, metalness: .8, roughness: .35 });
  const enamel = new THREE.MeshStandardMaterial({ color: 0xc7cdc6, roughness: .55 });
  const gauze  = new THREE.MeshStandardMaterial({ color: 0xded7c4, roughness: 1 });
  const fluid  = new THREE.MeshStandardMaterial({ color: 0xcadfae, roughness: .35,
                                                  transparent: true, opacity: .85 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x33383a, roughness: .95 });
  const gore   = new THREE.MeshStandardMaterial({ color: 0x5c100d, roughness: .45, metalness: .1 });

  // Shared geometry — this gets placed a lot.
  const G = {
    bowl:   new THREE.CylinderGeometry(.14, .11, .05, 12),
    tray:   new THREE.BoxGeometry(.34, .025, .24),
    vial:   new THREE.CylinderGeometry(.032, .032, .1, 8),
    bag:    new THREE.BoxGeometry(.2, .28, .07),
    roll:   new THREE.CylinderGeometry(.06, .06, .12, 10),
    tube:   new THREE.TorusGeometry(.14, .018, 5, 12),
    scalpel:new THREE.BoxGeometry(.02, .008, .16),
    cylin:  new THREE.CylinderGeometry(.1, .1, .62, 10),
    clip:   new THREE.BoxGeometry(.22, .015, .3),
    crutch: new THREE.BoxGeometry(.045, .04, 1.1)
  };

  const makers = [
    () => new THREE.Mesh(G.bowl, steel),                       // kidney dish
    () => { const m = new THREE.Mesh(G.bowl, gore); m.scale.y = .6; return m; },
    () => new THREE.Mesh(G.tray, steel),                       // dropped tray
    () => new THREE.Mesh(G.vial, fluid),                       // vial
    () => new THREE.Mesh(G.bag, fluid),                        // burst drip bag
    () => new THREE.Mesh(G.roll, gauze),                       // bandage roll
    () => new THREE.Mesh(G.tube, rubber),                      // coiled tubing
    () => new THREE.Mesh(G.scalpel, steel),                    // scalpel
    () => new THREE.Mesh(G.clip, enamel),                      // clipboard
    () => new THREE.Mesh(G.crutch, enamel),                    // crutch
    () => { const m = new THREE.Mesh(G.cylin, steel); m.rotation.z = Math.PI / 2; return m; }
  ];

  const place = (x, z) => {
    const n = randInt(1, 3);                    // things land in little piles
    for (let i = 0; i < n; i++) {
      const m = makers[randInt(0, makers.length - 1)]();
      m.position.set(x + rand(-.6, .6), .055 + Math.random() * .04, z + rand(-.6, .6));
      m.rotation.y = rand(0, 6.28);
      m.rotation.x += rand(-.25, .25);          // knocked over, not placed
      m.rotation.z += rand(-.25, .25);
      m.castShadow = false;
      worldGroup.add(m);
    }
  };

  // A scattering in most rooms, plus trails down the corridors.
  for (const r of rooms) {
    const drops = randInt(1, 3);
    for (let i = 0; i < drops; i++) {
      const tx = randInt(r.x, r.x + r.w - 1), tz = randInt(r.y, r.y + r.h - 1);
      if (isBlocked(tx, tz)) continue;
      place(tileToWorld(tx), tileToWorld(tz));
    }
  }
  for (const p of corridorPoints) {
    if (Math.random() < .45) continue;
    place(tileToWorld(p.x) + rand(-.9, .9), tileToWorld(p.y) + rand(-.9, .9));
  }
}

/** Bodies left where they fell — slumped on walls, curled in corners. */
function scatterDead() {
  const placed = [];
  const tooClose = (x, z) => placed.some(p => Math.hypot(p[0] - x, p[1] - z) < 2.5);
  const poolMat = new THREE.MeshStandardMaterial({
    color: 0x2b0605, roughness: .3, metalness: .15, transparent: true, opacity: .8 });

  /** Every body leaves a stain. */
  const addBody = (x, z, pose) => {
    const body = makeCorpse(pose);
    body.position.set(x, 0, z);
    body.rotation.y = rand(0, 6.28);
    worldGroup.add(body);
    if (pose !== 'slumped') {
      const pool = new THREE.Mesh(new THREE.CircleGeometry(rand(.6, 1.05), 16), poolMat);
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(x + rand(-.3, .3), .012, z + rand(-.3, .3));
      worldGroup.add(pool);
    }
    placed.push([x, z]);
  };

  for (const r of rooms) {
    if (r.id === 0) continue;                       // not in the room you wake in
    const n = Math.random() < .55 ? 1 : 0;
    for (let i = 0; i < n; i++) {
      const tx = randInt(r.x, r.x + r.w - 1), tz = randInt(r.y, r.y + r.h - 1);
      if (isBlocked(tx, tz)) continue;
      const x = tileToWorld(tx) + rand(-.7, .7), z = tileToWorld(tz) + rand(-.7, .7);
      if (tooClose(x, z)) continue;
      addBody(x, z, pick(['lying', 'curled', 'slumped', 'reaching']));
    }
  }

  // A few in the corridors, so the halls are not empty either.
  const spots = corridorPoints.slice();
  for (let i = 0; i < 3 && spots.length; i++) {
    const p = spots.splice(randInt(0, spots.length - 1), 1)[0];
    const x = tileToWorld(p.x) + rand(-.8, .8), z = tileToWorld(p.y) + rand(-.8, .8);
    if (tooClose(x, z)) continue;
    addBody(x, z, pick(['lying', 'curled', 'reaching']));
  }
}

/* The ceiling of the theatre: twin dome lamps on arms and a curtain of chains,
   both of which swing. Moving shadows do more for dread than any texture. */
function buildTheatreRig(r) {
  theatreRig = { lamps: [], chains: [], tube: null };
  const cx = (r.x + r.w / 2) * TILE, cz = (r.y + r.h / 2) * TILE;

  const steel = new THREE.MeshStandardMaterial({ color: 0x9aa39a, metalness: .8, roughness: .35 });
  const lensMat = new THREE.MeshStandardMaterial({
    color: 0xfffdf0, emissive: 0xfff6d8, emissiveIntensity: 2.2, roughness: .1 });
  const deadLens = new THREE.MeshStandardMaterial({ color: 0x6e746a, roughness: .5, metalness: .4 });

  // Two dome lamps: one alive, one dead — exactly like the reference.
  [[-1.5, true], [1.5, false]].forEach(([off, alive], i) => {
    const pivot = new THREE.Group();
    pivot.position.set(cx + off, WALL_H, cz + (i ? -.8 : .8));

    const arm = new THREE.Mesh(new THREE.CylinderGeometry(.05, .05, 1.0, 8), steel);
    arm.position.y = -.5;
    const dome = new THREE.Mesh(new THREE.CylinderGeometry(.52, .42, .22, 18), steel);
    dome.position.y = -1.05;
    pivot.add(arm, dome);

    // Ring of lenses on the underside.
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(.11, .11, .04, 12),
        alive ? lensMat : deadLens);
      lens.position.set(Math.cos(a) * .26, -1.17, Math.sin(a) * .26);
      pivot.add(lens);
    }

    if (alive) {
      const spot = new THREE.SpotLight(0xfff4d6, 1.7, 14, Math.PI * 0.34, .55, 1.6);
      spot.position.set(0, -1.2, 0);
      spot.target.position.set(0, -4, 0);
      pivot.add(spot, spot.target);
      theatreRig.lampLight = spot;
    }
    worldGroup.add(pivot);
    theatreRig.lamps.push({ pivot, phase: rand(0, 6.3), amp: alive ? .055 : .085 });
  });

  // Hanging chains. Every link is its own draw call, so keep them few and
  // chunky — in torchlight the silhouette is all that reads anyway.
  const linkGeo = new THREE.TorusGeometry(.06, .02, 4, 7);
  for (let i = 0; i < 5; i++) {
    const pivot = new THREE.Group();
    pivot.position.set(cx + rand(-2.6, 2.6), WALL_H, cz + rand(-2.2, 2.2));
    const linkCount = randInt(5, 8);
    for (let k = 0; k < linkCount; k++) {
      const link = new THREE.Mesh(linkGeo, steel);
      link.position.y = -k * .21 - .1;
      link.rotation.x = Math.PI / 2;
      link.rotation.z = k % 2 ? Math.PI / 2 : 0;
      pivot.add(link);
    }
    worldGroup.add(pivot);
    theatreRig.chains.push({ pivot, phase: rand(0, 6.3), amp: rand(.03, .09) });
  }

  // The buzzing tube from the photo.
  const tube = new THREE.Mesh(new THREE.BoxGeometry(2.4, .1, .3),
    new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xdff0c0, emissiveIntensity: 1.6 }));
  tube.position.set(cx, WALL_H - .18, cz - 2.4);
  worldGroup.add(tube);
  const tubeLight = new THREE.PointLight(0xdaf0b8, 1.1, 12, 1.6);
  tubeLight.position.set(cx, WALL_H - .5, cz - 2.4);
  worldGroup.add(tubeLight);
  theatreRig.tube = { mesh: tube, light: tubeLight, phase: rand(0, 6.3) };
}

/** Dying fluorescent tubes over the corridors — the only fixed light. */
let lamps = [];
function buildCeilingLamps() {
  lamps = [];
  const tubeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, emissive: 0xbfd4ff, emissiveIntensity: 1.4, roughness: .4
  });
  // Each live light costs every fragment, so keep the fixture count small and
  // let the flickering do the work instead.
  const MAX_LAMPS = 3;      // the theatre adds its own lights; keep the budget
  const spots = corridorPoints.slice();
  for (let i = spots.length - 1; i > 0; i--) {
    const j = randInt(0, i);
    [spots[i], spots[j]] = [spots[j], spots[i]];
  }
  for (const p of spots.slice(0, MAX_LAMPS)) {
    const x = tileToWorld(p.x), z = tileToWorld(p.y);
    const tube = new THREE.Mesh(new THREE.BoxGeometry(1.9, .09, .28), tubeMat.clone());
    tube.position.set(x, WALL_H - 0.09, z);
    worldGroup.add(tube);
    const light = new THREE.PointLight(0xd6e8c0, 0.9, 13, 1.6);
    light.position.set(x, WALL_H - 0.35, z);
    worldGroup.add(light);
    lamps.push({ tube, light, phase: rand(0, 6.3), base: 0.9, dead: Math.random() < 0.25 });
  }
}

/* ============================ WALL WRITING ============================== */

const WALL_MESSAGES = [
  'HELP ME', 'KILLED', 'SHE IS COMING', 'RUN', 'NO WAY OUT',
  'DO NOT SLEEP', 'THEY ALL DIED', 'GET OUT', 'IT WAS THE NURSE',
  'ROOM 7', 'BEHIND YOU', 'WE BEGGED'
];

/** Smeared, dripping handwriting on a transparent decal. */
function wallTextTexture(text) {
  return makeCanvasWH(512, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.font = 'bold 92px Georgia, "Times New Roman", serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const fit = Math.min(1, (w - 50) / g.measureText(text).width);

    g.save();
    g.translate(w / 2, h * .42);
    g.rotate(rand(-.05, .05));
    g.scale(fit, 1);
    // Layered so the strokes look wet and uneven.
    g.fillStyle = 'rgba(96,10,8,.95)';
    g.fillText(text, 0, 0);
    g.fillStyle = 'rgba(58,4,4,.75)';
    g.fillText(text, 3, 3);
    g.restore();

    // Drips running down out of the letters.
    const drips = randInt(6, 12);
    for (let i = 0; i < drips; i++) {
      const x = rand(w * .16, w * .84), y = h * .52;
      const len = rand(20, 92), wd = rand(3, 7);
      const grad = g.createLinearGradient(x, y, x, y + len);
      grad.addColorStop(0, 'rgba(92,8,7,.9)');
      grad.addColorStop(1, 'rgba(70,4,4,0)');
      g.fillStyle = grad;
      g.fillRect(x, y, wd, len);
      g.beginPath();
      g.arc(x + wd / 2, y + len, wd * .6, 0, 6.28);
      g.fill();
    }
    // Fingertip smears at the ends of strokes.
    for (let i = 0; i < 5; i++) {
      g.fillStyle = `rgba(88,8,7,${rand(.2, .5)})`;
      g.beginPath();
      g.ellipse(rand(w * .1, w * .9), rand(h * .25, h * .6),
                rand(6, 20), rand(3, 7), rand(0, 3), 0, 6.28);
      g.fill();
    }
  });
}

/** Paint messages onto wall faces that actually front onto open floor. */
function buildWallMessages() {
  const faces = [];
  for (let ty = 1; ty < MAP_H - 1; ty++) {
    for (let tx = 1; tx < MAP_W - 1; tx++) {
      if (!isWallTile(tx, ty)) continue;
      // Which side of this wall block is open floor?
      if (!isWallTile(tx + 1, ty)) faces.push([tx, ty,  1, 0]);
      if (!isWallTile(tx - 1, ty)) faces.push([tx, ty, -1, 0]);
      if (!isWallTile(tx, ty + 1)) faces.push([tx, ty, 0,  1]);
      if (!isWallTile(tx, ty - 1)) faces.push([tx, ty, 0, -1]);
    }
  }
  for (let i = faces.length - 1; i > 0; i--) {
    const j = randInt(0, i);
    [faces[i], faces[j]] = [faces[j], faces[i]];
  }

  const count = Math.min(randInt(7, 10), faces.length);
  const used = [];
  let placed = 0;
  for (const [tx, ty, ox, oz] of faces) {
    if (placed >= count) break;
    const x = tileToWorld(tx) + ox * (TILE / 2 + 0.03);
    const z = tileToWorld(ty) + oz * (TILE / 2 + 0.03);
    if (used.some(u => Math.hypot(u[0] - x, u[1] - z) < 7)) continue;

    const mat = new THREE.MeshStandardMaterial({
      map: wallTextTexture(pick(WALL_MESSAGES)),
      transparent: true, roughness: .95, depthWrite: false
    });
    const decal = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 1.25), mat);
    decal.position.set(x, rand(1.5, 2.1), z);
    // Face out from the wall.
    decal.rotation.y = ox ? (ox > 0 ? Math.PI / 2 : -Math.PI / 2) : (oz > 0 ? 0 : Math.PI);
    worldGroup.add(decal);
    used.push([x, z]);
    placed++;
  }
}

/* ============================ GATES & SIGNS ============================= */

let gates = [];

/** Department sign: dark board, worn lettering, faintly lit so it reads. */
function signTexture(text, locked) {
  return makeCanvasWH(512, 148, (g, w, h) => {
    g.fillStyle = locked ? '#3a1f18' : '#1b2718';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = locked ? '#8a4a34' : '#5b7a4e';
    g.lineWidth = 6;
    g.strokeRect(5, 5, w - 10, h - 10);

    g.font = 'bold 62px "Courier New", monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const fit = Math.min(1, (w - 44) / g.measureText(text).width);
    g.save();
    g.translate(w / 2, h / 2);
    g.scale(fit, 1);
    g.fillStyle = locked ? '#f2b9a0' : '#d6ecc6';
    g.fillText(text, 0, 0);
    g.restore();

    if (locked) {                       // a struck-through padlock hint
      g.font = 'bold 26px "Courier New", monospace';
      g.fillStyle = '#e8927a';
      g.fillText('— LOCKED —', w / 2, h - 22);
    }

    // Grime over the lettering.
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(8,12,7,${Math.random() * .45})`;
      g.beginPath();
      g.arc(Math.random() * w, Math.random() * h, Math.random() * 11 + 2, 0, 6.28);
      g.fill();
    }
  });
}

function buildGates() {
  gates = [];
  const barMat = new THREE.MeshStandardMaterial({ color: 0x6d7468, metalness: .75, roughness: .45 });

  for (const r of rooms) {
    // The gate sits in the doorway, spanning both door rows.
    const gx = tileToWorld(r.doorX) + r.side * TILE * 0.5;
    const gz = r.doorY * TILE;

    const group = new THREE.Group();
    group.position.set(gx, 0, gz);

    // Two barred leaves hinged at the outer edges.
    const leaves = [];
    for (const dir of [-1, 1]) {
      const hinge = new THREE.Group();
      hinge.position.set(0, 0, dir * TILE);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(.09, 2.5, .09), barMat);
      frame.position.set(0, 1.25, 0);
      hinge.add(frame);
      for (let b = 0; b < 5; b++) {                 // vertical bars
        const bar = new THREE.Mesh(new THREE.BoxGeometry(.06, 2.4, .06), barMat);
        bar.position.set(0, 1.25, -dir * (b + 1) * (TILE / 5.4));
        hinge.add(bar);
      }
      for (const yy of [.35, 1.25, 2.15]) {          // horizontal rails
        const rail = new THREE.Mesh(new THREE.BoxGeometry(.05, .07, TILE * .98), barMat);
        rail.position.set(0, yy, -dir * TILE * .5);
        hinge.add(rail);
      }
      group.add(hinge);
      leaves.push(hinge);
    }

    // Sign board hung above the opening, facing the corridor.
    const signMat = new THREE.MeshStandardMaterial({
      map: signTexture(r.type.name, r.locked),
      emissive: 0xffffff, emissiveIntensity: .22, roughness: .8, transparent: true
    });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 0.87), signMat);
    sign.position.set(r.side * .09, 2.74, 0);
    sign.rotation.y = r.side > 0 ? Math.PI / 2 : -Math.PI / 2;
    group.add(sign);

    worldGroup.add(group);
    gates.push({ room: r, group, leaves, open: 0, locked: r.locked, x: gx, z: gz, sign: signMat });
  }
}

/** Open unlocked gates as you near them; locked ones need the key. */
function updateGates(dt) {
  for (const g of gates) {
    const d = Math.hypot(g.x - player.x, g.z - player.z);
    const near = d < 4.0;

    if (g.locked) {
      if (d < 2.8) {
        if (state.hasSurgeryKey) {
          g.locked = false;
          g.room.locked = false;
          // Clear the doorway so both of you can move through it.
          for (const ty of [g.room.doorY - 1, g.room.doorY])
            for (const tx of [g.room.doorX, g.room.outX])
              if (tx >= 0 && ty >= 0 && tx < MAP_W && ty < MAP_H) blockGrid[ty * MAP_W + tx] = 0;
          g.sign.map = signTexture(g.room.type.name, false);
          g.sign.map.needsUpdate = true;
          Sound.unlock();
          message(`${g.room.type.name} UNLOCKED`, 2);
        } else if (state.gateHintT <= 0) {
          state.gateHintT = 2.4;
          Sound.deny();
          message(`${g.room.type.name} — LOCKED. FIND THE SURGERY KEY`, 2);
        }
      }
      continue;
    }

    const target = near ? 1 : 0;
    if (g.open !== target) {
      const prev = g.open;
      g.open += Math.sign(target - g.open) * dt * 1.7;
      g.open = clamp(g.open, 0, 1);
      if (prev === 0 && g.open > 0) Sound.creak();
      const a = g.open * 1.55;
      g.leaves[0].rotation.y = a * g.room.side;
      g.leaves[1].rotation.y = -a * g.room.side;
    }
  }
  state.gateHintT -= dt;
}

/* ============================ ITEMS ===================================== */

function makeItemMesh(def) {
  const g = new THREE.Group();
  const glow = new THREE.MeshStandardMaterial({
    color: def.color, emissive: def.color, emissiveIntensity: 1.5, roughness: .3, metalness: .3
  });
  const glass = new THREE.MeshStandardMaterial({
    color: 0xdfe9f2, roughness: .12, metalness: .1, transparent: true, opacity: .75
  });

  if (def.key === 'needle') {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(.018, .006, .62, 10), glow);
    shaft.rotation.z = Math.PI * .12;
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(.06, .06, .12, 10), glass);
    hub.position.y = -.32;
    g.add(shaft, hub);
  } else if (def.key === 'antidote') {
    const body = new THREE.Mesh(new THREE.CylinderGeometry(.16, .16, .42, 14), glass);
    const fluid = new THREE.Mesh(new THREE.CylinderGeometry(.13, .13, .26, 14), glow);
    fluid.position.y = -.06;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(.08, .08, .12, 12),
      new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: .8, roughness: .3 }));
    cap.position.y = .27;
    g.add(body, fluid, cap);
  } else if (def.key === 'key' || def.key === 'surgerykey') {
    const bow = new THREE.Mesh(new THREE.TorusGeometry(.13, .035, 8, 16), glow);
    bow.position.y = .2;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(.032, .032, .46, 8), glow);
    shaft.position.y = -.05;
    const tooth1 = new THREE.Mesh(new THREE.BoxGeometry(.11, .05, .035), glow);
    tooth1.position.set(.06, -.20, 0);
    const tooth2 = new THREE.Mesh(new THREE.BoxGeometry(.08, .05, .035), glow);
    tooth2.position.set(.045, -.28, 0);
    g.add(bow, shaft, tooth1, tooth2);

  } else if (def.key === 'file' || def.key === 'clipboard') {
    const board = new THREE.Mesh(new THREE.BoxGeometry(.3, .02, .4),
      new THREE.MeshStandardMaterial({ color: def.color, roughness: .9 }));
    g.add(board);
    for (let i = 0; i < 3; i++) {                 // loose pages
      const page = new THREE.Mesh(new THREE.BoxGeometry(.26, .004, .34),
        new THREE.MeshStandardMaterial({ color: 0xe8e2d0, roughness: 1 }));
      page.position.set(rand(-.02, .02), .015 + i * .006, rand(-.02, .02));
      page.rotation.y = rand(-.14, .14);
      g.add(page);
    }
    if (def.key === 'clipboard') {
      const clip = new THREE.Mesh(new THREE.BoxGeometry(.12, .02, .04),
        new THREE.MeshStandardMaterial({ color: 0x9aa3aa, metalness: .8, roughness: .3 }));
      clip.position.set(0, .04, -.17);
      g.add(clip);
    }

  } else if (def.key === 'bedpan') {
    const pan = new THREE.Mesh(new THREE.CylinderGeometry(.19, .15, .1, 14),
      new THREE.MeshStandardMaterial({ color: def.color, metalness: .7, roughness: .4 }));
    g.add(pan);

  } else if (def.key === 'bottle') {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(.06, .06, .18, 10),
      new THREE.MeshStandardMaterial({ color: def.color, roughness: .5,
                                        transparent: true, opacity: .85 }));
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(.055, .055, .04, 10),
      new THREE.MeshStandardMaterial({ color: 0x8a2f2a, roughness: .6 }));
    cap.position.y = .11;
    g.add(b, cap);

  } else if (def.key === 'skull') {
    const cranium = new THREE.Mesh(new THREE.SphereGeometry(.12, 12, 10),
      new THREE.MeshStandardMaterial({ color: def.color, roughness: .8 }));
    cranium.scale.set(.9, 1, 1.1);
    const jawB = new THREE.Mesh(new THREE.BoxGeometry(.1, .05, .09),
      new THREE.MeshStandardMaterial({ color: 0xbfb191, roughness: .8 }));
    jawB.position.set(0, -.1, .04);
    g.add(cranium, jawB);

  } else if (def.key === 'adrenaline') {
    const body = new THREE.Mesh(new THREE.CylinderGeometry(.07, .07, .4, 12), glass);
    const juice = new THREE.Mesh(new THREE.CylinderGeometry(.05, .05, .24, 12), glow);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(.05, .12, 10),
      new THREE.MeshStandardMaterial({ color: 0xc9d2da, metalness: .9, roughness: .2 }));
    tip.position.y = -.26;
    g.add(body, juice, tip);

  } else {
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(.1, .1, .58, 14), glass);
    const fluid = new THREE.Mesh(new THREE.CylinderGeometry(.075, .075, .34, 14), glow);
    fluid.position.y = -.07;
    const plunger = new THREE.Mesh(new THREE.CylinderGeometry(.05, .05, .26, 10),
      new THREE.MeshStandardMaterial({ color: 0xd8d8dc, roughness: .5 }));
    plunger.position.y = .36;
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, .3, 8),
      new THREE.MeshStandardMaterial({ color: 0xc9d2da, metalness: .9, roughness: .2 }));
    tip.position.y = -.43;
    g.add(barrel, fluid, plunger, tip);
  }

  // Only objective items get a halo light; every live light costs fill rate.
  if (['needle', 'antidote', 'syringe', 'key', 'surgerykey'].includes(def.key))
    g.add(new THREE.PointLight(def.color, 1.5, 6, 1.6));
  g.userData.key = def.key;
  return g;
}

function spawnItems(spawnRoomId) {
  itemMeshes.forEach(o => worldGroup.remove(o));
  itemMeshes = [];

  // Pick three rooms that are far from spawn and far from each other.
  const spawn = rooms[spawnRoomId];
  // Spread out enough to force a route, close enough to still be runnable.
  // Never behind a locked gate: the key is only guaranteed to be findable if
  // the pieces it does not open are all out in the open.
  const pool = rooms.filter(r => {
    const d = Math.hypot(r.cx - spawn.cx, r.cy - spawn.cy);
    return r.id !== spawnRoomId && !r.locked && d > 4 && d < 22;
  });
  const chosen = [];
  while (chosen.length < 3 && pool.length) {
    const r = pool.splice(randInt(0, pool.length - 1), 1)[0];
    if (chosen.every(c => Math.hypot(c.cx - r.cx, c.cy - r.cy) > 4)) chosen.push(r);
  }
  const fallback = rooms.filter(r => r.id !== spawnRoomId && !r.locked);
  while (chosen.length < 3) chosen.push(pick(fallback.length ? fallback : rooms));

  // One of the three is locked in the theatre cabinet — you can see it through
  // the glass long before you can take it.
  const lockedIdx = cabinet ? randInt(0, 2) : -1;

  ITEM_DEFS.forEach((def, i) => {
    const mesh = makeItemMesh(def);
    if (i === lockedIdx) {
      mesh.position.set(cabinet.x, 1.42, cabinet.z);
      mesh.userData.locked = true;
      cabinet.holds = def.label;
    } else {
      const r = chosen[i];
      mesh.position.set(r.cx * TILE, 1.15, r.cy * TILE);
    }
    worldGroup.add(mesh);
    itemMeshes.push(mesh);
  });

  // The surgery key opens the locked doors, so it must sit somewhere you can
  // reach without one — never behind a locked gate, never in the theatre.
  if (theatreId >= 0) {
    const theatre = rooms[theatreId];
    const keyPool = rooms.filter(r => {
      if (r.id === theatreId || r.id === spawnRoomId || r.locked) return false;
      const dSpawn = Math.hypot(r.cx - spawn.cx, r.cy - spawn.cy);
      const dTheatre = Math.hypot(r.cx - theatre.cx, r.cy - theatre.cy);
      return dSpawn > 3 && dSpawn < 18 && dTheatre < 20;
    });
    const kr = keyPool.length ? pick(keyPool)
             : pick(rooms.filter(r => r.id !== theatreId && !r.locked));
    const sKey = makeItemMesh(SURGERY_KEY_DEF);
    sKey.position.set(kr.cx * TILE, 1.15, kr.cy * TILE);
    worldGroup.add(sKey);
    itemMeshes.push(sKey);
  }

  // The cabinet key waits inside the theatre, dropped clear of the cabinet so
  // you still have to cross the room for it.
  if (lockedIdx >= 0 && cabinet) {
    const t = rooms[theatreId];
    // Farthest interior corner from the cabinet, so it is never sitting on it.
    let bx = t.cx * TILE, bz = t.cy * TILE, bestD = -1;
    for (const [ox, oz] of [[0.22, 0.22], [0.78, 0.22], [0.22, 0.78], [0.78, 0.78]]) {
      const wx = (t.x + t.w * ox) * TILE, wz = (t.y + t.h * oz) * TILE;
      if (blockedAt(wx, wz, 0.5)) continue;
      const d = Math.hypot(wx - cabinet.x, wz - cabinet.z);
      if (d > bestD) { bestD = d; bx = wx; bz = wz; }
    }
    const cKey = makeItemMesh(KEY_DEF);
    cKey.position.set(bx, 1.05, bz);
    worldGroup.add(cKey);
    itemMeshes.push(cKey);
  }

  // Adrenaline, scattered as optional relief. Count varies run to run.
  const adrPool = rooms.filter(r => r.id !== spawnRoomId && !r.locked);
  const adrCount = randInt(2, 3);
  for (let i = 0; i < adrCount && adrPool.length; i++) {
    const r = adrPool.splice(randInt(0, adrPool.length - 1), 1)[0];
    const a = makeItemMesh(ADREN_DEF);
    a.position.set(r.cx * TILE + rand(-1, 1), 1.05, r.cy * TILE + rand(-1, 1));
    worldGroup.add(a);
    itemMeshes.push(a);
  }

  // Junk to pick up and throw — random type, random count, random places.
  const junkPool = rooms.filter(r => !r.locked);
  const junkCount = randInt(5, 8);
  for (let i = 0; i < junkCount; i++) {
    const r = pick(junkPool);
    if (!r) break;
    // The skull is the only throwable that does anything to her, so make sure
    // at least a couple are out there rather than leaving it to chance.
    const def = i < 2 ? THROWABLES.find(t => t.key === 'skull') : pick(THROWABLES);
    const j = makeItemMesh(def);
    j.userData.label = def.label;
    j.userData.throwable = true;
    j.position.set(r.cx * TILE + rand(-1.6, 1.6), 1.0, r.cy * TILE + rand(-1.6, 1.6));
    worldGroup.add(j);
    itemMeshes.push(j);
  }
}

/* ============================ MINIMAP =================================== */

/* The static floor plan is drawn once per level into an offscreen canvas and
   blitted each frame; only the live markers are redrawn. */
let miniBase = null, miniScale = 1, miniPad = 2;

function buildMinimap() {
  const cvs = el('minimap');
  if (!cvs) return;
  miniScale = Math.floor(Math.min((cvs.width - miniPad * 2) / MAP_W,
                                  (cvs.height - miniPad * 2) / MAP_H));

  miniBase = document.createElement('canvas');
  miniBase.width = cvs.width;
  miniBase.height = cvs.height;
  const g = miniBase.getContext('2d');
  g.clearRect(0, 0, cvs.width, cvs.height);

  for (let ty = 0; ty < MAP_H; ty++) {
    for (let tx = 0; tx < MAP_W; tx++) {
      const solid = isWallTile(tx, ty);
      if (solid) continue;                       // leave walls as the backdrop
      g.fillStyle = tileAt(tx, ty) === T.DOOR ? '#4a5f3e' : '#2b3a2a';
      g.fillRect(miniPad + tx * miniScale, miniPad + ty * miniScale, miniScale, miniScale);
    }
  }

  // Room outlines, so the plan reads as rooms rather than a blob.
  g.strokeStyle = 'rgba(150,180,130,.22)';
  g.lineWidth = 1;
  for (const r of rooms) {
    g.strokeRect(miniPad + r.x * miniScale + .5, miniPad + r.y * miniScale + .5,
                 r.w * miniScale - 1, r.h * miniScale - 1);
  }
}

function drawMinimap() {
  const cvs = el('minimap');
  if (!cvs || !miniBase) return;
  const g = cvs.getContext('2d');
  g.clearRect(0, 0, cvs.width, cvs.height);
  g.drawImage(miniBase, 0, 0);

  const px = v => miniPad + v * miniScale;        // tile units -> canvas px
  const dot = (wx, wz, col, rad) => {
    g.fillStyle = col;
    g.beginPath();
    g.arc(px(wx / TILE), px(wz / TILE), rad, 0, 6.28);
    g.fill();
  };

  // Locked gates, so you know which doors still need the key.
  for (const gt of gates) {
    if (!gt.locked) continue;
    g.fillStyle = '#d8a03a';
    g.fillRect(px(gt.x / TILE) - 2, px(gt.z / TILE) - 2, 4, 4);
  }

  // Objectives still out there.
  for (const it of itemMeshes) {
    const k = it.userData.key;
    if (k === 'adrenaline') continue;
    if (it.userData.locked) continue;
    const col = k === 'surgerykey' ? '#8fd4ff'
              : k === 'key' ? '#f0c94a'
              : k === 'skull' ? '#cfc4a6'
              : ['needle', 'antidote', 'syringe'].includes(k) ? '#7fe0a0' : null;
    if (col) dot(it.position.x, it.position.z, col, k === 'skull' ? 1.6 : 2.4);
  }

  // The cabinet, while it still holds something.
  if (cabinet && cabinet.locked) {
    g.fillStyle = '#e0762f';
    g.fillRect(px(cabinet.x / TILE) - 3, px(cabinet.z / TILE) - 3, 6, 6);
  }

  // Her, but only once she is actively hunting you — otherwise the map would
  // hand over the whole game.
  if (granny.alive && (granny.state === 'chase' || granny.stunT > 0)) {
    dot(granny.x, granny.z, granny.stunT > 0 ? '#7fe0a0' : '#ff3b2f', 3);
  }

  // You, as an arrow pointing where you are looking.
  const cx = px(player.x / TILE), cy = px(player.z / TILE);
  const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
  g.fillStyle = '#eaf4ff';
  g.beginPath();
  g.moveTo(cx + fx * 5, cy + fz * 5);
  g.lineTo(cx - fz * 3.2 - fx * 3, cy + fx * 3.2 - fz * 3);
  g.lineTo(cx + fz * 3.2 - fx * 3, cy - fx * 3.2 - fz * 3);
  g.closePath();
  g.fill();
}

/* ============================ HIDING ==================================== */

/* Lockers and the space under a bed. She loses track of you completely while
   you are tucked away — unless she was close enough to watch you climb in. */
const HIDE_REACH = 2.6;      // how near you must be to climb in
const HIDE_SEEN_DIST = 8;    // if she is this close as you hide, she saw it

let hideSpots = [];

function registerHideSpot(kind, x, z) {
  hideSpots.push({ kind, x, z });
}

function nearestHideSpot() {
  let best = null, bestD = HIDE_REACH;
  for (const s of hideSpots) {
    const d = Math.hypot(s.x - player.x, s.z - player.z);
    if (d < bestD) { bestD = d; best = s; }
  }
  return best;
}

function enterHiding(spot) {
  state.hidden = spot;
  state.hideBusted = false;
  // Remember where to put you back down when you climb out.
  state.hideReturn = { x: player.x, z: player.z };
  player.x = spot.x; player.z = spot.z;

  // Did she watch you get in?
  const d = Math.hypot(granny.x - player.x, granny.z - player.z);
  const watched = d < HIDE_SEEN_DIST ||
    (granny.state === 'chase' && hasLOS(granny.x, granny.z, player.x, player.z));

  if (watched) {
    state.hideBusted = true;
    granny.state = 'chase';
    granny.lastSeen = { x: spot.x, z: spot.z };
    granny.memory = GRANNY.memory * 2;
    granny.alert = 1;
    grannyGoal(spot.x, spot.z);
    message('SHE SAW YOU GET IN', 2.4);
    Sound.scream();
  } else {
    message(spot.kind === 'bed' ? 'UNDER THE BED — [E] TO CRAWL OUT'
                                : 'INSIDE THE LOCKER — [E] TO CLIMB OUT', 2.4);
  }

  Sound.hide();
  el('hide-overlay').classList.remove('hidden');
  el('hide-overlay').classList.toggle('bed', spot.kind === 'bed');
}

function exitHiding() {
  const back = state.hideReturn;
  state.hidden = null;
  state.hideBusted = false;
  if (back && !blockedAt(back.x, back.z, PLAYER_R)) { player.x = back.x; player.z = back.z; }
  unstick(player, PLAYER_R);
  el('hide-overlay').classList.add('hidden');
  Sound.hide();
}

function toggleHiding() {
  if (state.mode !== 'play' || state.trapT > 0) return;
  if (state.hidden) { exitHiding(); return; }
  const spot = nearestHideSpot();
  if (spot) enterHiding(spot);
}

/** Camera treatment plus the "she is right there" tension while hidden. */
function updateHiding(dt) {
  const prompt = el('hide-prompt');
  const overlay = el('hide-overlay');

  // The overlay mirrors the hiding state every frame rather than relying on
  // enter/exit both firing. Anything that ends a hide clears the slats too.
  overlay.classList.toggle('hidden', !state.hidden);

  if (!state.hidden) {
    const spot = nearestHideSpot();
    prompt.classList.toggle('hidden', !spot);
    if (spot) prompt.textContent = spot.kind === 'bed' ? '[E] HIDE UNDER BED' : '[E] HIDE IN LOCKER';
    return;
  }

  // Trying to walk is the natural way to say "get me out of here".
  if (input.f || input.b || input.l || input.r) { exitHiding(); return; }

  prompt.classList.add('hidden');
  const s = state.hidden;

  // Sit low under a bed, upright in a locker; breathing shifts the view a little.
  const eye = s.kind === 'bed' ? 0.42 : 1.35;
  const breathe = Math.sin(performance.now() * 0.0022) * 0.012;
  camera.position.set(s.x, eye + breathe, s.z);
  camera.rotation.y = player.yaw;
  camera.rotation.x = player.pitch;
  camera.rotation.z = 0;

  // If she watched you climb in, she comes straight for the spot and hauls you
  // out. The locker itself is solid, so she can never stand closer than about
  // 2.2 units — the radius has to clear that or she would hover forever.
  if (state.hideBusted) {
    const d = Math.hypot(granny.x - s.x, granny.z - s.z);
    if (d < 3.0) { exitHiding(); caught(); }
  }
}

/* ============================ THROWING ================================== */

let projectiles = [];

function throwHeld() {
  if (state.mode !== 'play' || !state.held) return;

  const def = state.held.def;
  const mesh = makeItemMesh(def);
  const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
  const up = Math.sin(player.pitch);
  mesh.position.set(player.x + fx * .5, EYE_H - .1, player.z + fz * .5);
  worldGroup.add(mesh);

  const speed = 14;            // flat enough to actually reach what you aim at
  projectiles.push({
    mesh,
    kind: def.key,                       // only a skull can disarm her
    vx: fx * speed, vz: fz * speed, vy: up * speed + 2.6,
    spin: rand(-9, 9), rest: false, hitGranny: false
  });

  state.held = null;
  setHeldViewItem(null);
  state.throwT = 0.22;                 // hand recoils after the throw
  el('held-row').classList.remove('have');
  el('held-name').textContent = '—';
  Sound.throwWhoosh();
}

/** Simple ballistics. Deliberately harmless — it will not touch her. */
/** A skull to the head knocks the blade and syringe out of her hands. */
function disarmGranny() {
  granny.stunT = DISARM_TIME;
  granny.path = null;
  granny.repath = 0;
  granny.state = 'search';
  granny.alert = 0;
  granny.memory = 0;

  const ud = grannyObj.userData;
  if (ud.weapon) ud.weapon.visible = false;
  if (ud.blade) ud.blade.visible = false;

  Sound.skullHit();
  message('SKULL TO THE HEAD — SHE IS DISARMED', 2.6);
}

function rearmGranny() {
  const ud = grannyObj && grannyObj.userData;
  if (!ud) return;
  if (ud.weapon) ud.weapon.visible = true;
  if (ud.blade) ud.blade.visible = true;
}

function updateProjectiles(dt) {
  for (const p of projectiles) {
    if (p.rest) continue;
    // Lighter than real gravity on purpose: at 17 the skull hit the floor
    // before it reached anything past about six metres.
    p.vy -= 9 * dt;

    // Did it catch her? Only a skull counts, and only once per throw.
    if (p.kind === 'skull' && !p.hitGranny && granny.alive && granny.stunT <= 0) {
      const m = p.mesh.position;
      const flat = Math.hypot(m.x - granny.x, m.z - granny.z);
      // Her whole body counts. A narrow head-only band meant a normal throw
      // arced under her and silently missed.
      if (flat < 1.0 && m.y > 0.25 && m.y < 2.4) {
        p.hitGranny = true;
        p.vx *= -0.3; p.vz *= -0.3; p.vy = 2.2;       // bounces off her
        disarmGranny();
      }
    }

    const nx = p.mesh.position.x + p.vx * dt;
    const nz = p.mesh.position.z + p.vz * dt;
    if (blockedAt(nx, p.mesh.position.z, .18)) { p.vx *= -0.32; p.vz *= .7; Sound.clatter(); }
    else p.mesh.position.x = nx;
    if (blockedAt(p.mesh.position.x, nz, .18)) { p.vz *= -0.32; p.vx *= .7; Sound.clatter(); }
    else p.mesh.position.z = nz;

    p.mesh.position.y += p.vy * dt;
    p.mesh.rotation.x += p.spin * dt;
    p.mesh.rotation.z += p.spin * .6 * dt;

    if (p.mesh.position.y <= .12) {              // hit the floor
      p.mesh.position.y = .12;
      if (Math.abs(p.vy) > 1.4) { p.vy = -p.vy * .34; Sound.clatter(); }
      else {
        p.vy = 0; p.vx *= .55; p.vz *= .55; p.spin *= .5;
        if (Math.hypot(p.vx, p.vz) < .35) { p.rest = true; p.mesh.rotation.set(0, rand(0, 6.3), 0); }
      }
    }
  }
}

/* ============================ THEATRE SCARE ============================= */

let scareCorpse = null;

/** Built once, hidden until the theatre is entered for the first time. */
function buildScare() {
  scareCorpse = makeCorpse('lying');
  scareCorpse.rotation.set(0, 0, 0);
  scareCorpse.visible = false;
  scareCorpse.scale.set(1.6, 1.6, 1.6);
  scene.add(scareCorpse);
}

function triggerTheatreScare() {
  state.theatreScareDone = true;
  state.scareT = 1.25;

  // It lunges from just off the muzzle of the torch.
  const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
  scareCorpse.position.set(player.x + fx * 2.4, 1.5, player.z + fz * 2.4);
  scareCorpse.rotation.set(0, Math.atan2(-fx, -fz), 0);
  scareCorpse.visible = true;

  if (theatreRig && theatreRig.lampLight) theatreRig.lampLight.intensity = 0;
  el('damage-flash').classList.add('show');
  Sound.scream();
  Sound.jumpscare();
}

function updateScare(dt) {
  if (state.scareT <= 0) return;
  state.scareT -= dt;

  const k = 1 - clamp(state.scareT / 1.25, 0, 1);
  // Rushes the camera, then is simply gone.
  const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
  const dist = lerp(2.4, 0.85, k);
  scareCorpse.position.set(player.x + fx * dist, lerp(1.5, 1.62, k), player.z + fz * dist);
  scareCorpse.rotation.y = Math.atan2(-fx, -fz);
  scareCorpse.rotation.z = Math.sin(k * 22) * .13;

  if (state.scareT <= 0) {
    scareCorpse.visible = false;
    message('SOMETHING WAS ON THE TABLE', 2.4);
  }
}

/** Fires the first time the player steps inside the theatre. */
function checkTheatreScare() {
  if (state.theatreScareDone || theatreId < 0 || !scareCorpse) return;
  const r = rooms[theatreId];
  const px = worldToTile(player.x), pz = worldToTile(player.z);
  if (px >= r.x && px < r.x + r.w && pz >= r.y && pz < r.y + r.h) triggerTheatreScare();
}

/* ============================ TRAPS ===================================== */

let traps = [];

/** Rusted jaw traps and snarls of cable, left in the corridors. */
function buildTraps() {
  traps = [];
  const rust = new THREE.MeshStandardMaterial({ color: 0x6b4a2a, metalness: .6, roughness: .75 });
  const wire = new THREE.MeshStandardMaterial({ color: 0x2b2f2a, roughness: .9 });

  const spots = corridorPoints.slice();
  for (let i = spots.length - 1; i > 0; i--) {
    const j = randInt(0, i);
    [spots[i], spots[j]] = [spots[j], spots[i]];
  }

  const count = randInt(4, 6);
  for (const p of spots.slice(0, count)) {
    const x = tileToWorld(p.x) + rand(-.8, .8);
    const z = tileToWorld(p.y) + rand(-.8, .8);
    const kind = Math.random() < .55 ? 'jaws' : 'wire';
    const g = new THREE.Group();
    g.position.set(x, 0, z);

    if (kind === 'jaws') {
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(.3, .3, .04, 12), rust);
      plate.position.y = .02;
      g.add(plate);
      for (const dir of [-1, 1]) {                   // open jaws with teeth
        const jaw = new THREE.Mesh(new THREE.TorusGeometry(.28, .035, 5, 10, Math.PI), rust);
        jaw.position.set(0, .1, 0);
        jaw.rotation.set(0, dir > 0 ? 0 : Math.PI, dir > 0 ? -.5 : .5);
        g.add(jaw);
        for (let t = 0; t < 5; t++) {
          const tooth = new THREE.Mesh(new THREE.ConeGeometry(.03, .1, 4), rust);
          tooth.position.set(-.22 + t * .11, .2, dir * .2);
          tooth.rotation.x = dir > 0 ? .5 : -.5;
          g.add(tooth);
        }
      }
    } else {
      for (let k = 0; k < 7; k++) {                  // tangle of cable
        const loop = new THREE.Mesh(new THREE.TorusGeometry(rand(.16, .34), .028, 4, 10), wire);
        loop.position.set(rand(-.3, .3), .03, rand(-.3, .3));
        loop.rotation.set(Math.PI / 2 + rand(-.3, .3), 0, rand(0, 3));
        g.add(loop);
      }
    }
    worldGroup.add(g);
    traps.push({ x, z, kind, group: g, used: false });
  }
}

/** Standing in one pins you; the clock keeps running while you pull free. */
function updateTraps(dt) {
  if (state.trapT > 0) {
    state.trapT -= dt;
    if (state.trapT <= 0) message('FREE', 1.2);
    return;
  }
  for (const t of traps) {
    if (t.used) continue;
    if (Math.hypot(t.x - player.x, t.z - player.z) < 0.85) {
      t.used = true;
      state.trapT = rand(5, 8);
      state.trapStruggle = 0;
      t.group.visible = t.kind === 'jaws';           // wire drags away with you
      Sound.trap();
      message(t.kind === 'jaws'
        ? 'YOUR LEG IS IN A TRAP — MASH [W] TO PULL FREE'
        : 'TANGLED IN CABLE — MASH [W] TO TEAR LOOSE', 3);
      break;
    }
  }
}

/* ============================ GRANNY ==================================== */

/* ============================ THE DEAD ================================== */

/** Dried, leathery flesh with sinew showing through — from the references. */
function fleshTexture() {
  return makeCanvas(128, (g, s) => {
    // Dried and darkened — pale pink reads as plastic, not as a body.
    g.fillStyle = '#4a2419';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 90; i++) {
      const tone = ['#38180f', '#5c2f20', '#241009', '#6b3a26'][randInt(0, 3)];
      g.globalAlpha = .12 + Math.random() * .3;
      g.fillStyle = tone;
      g.beginPath();
      g.arc(Math.random() * s, Math.random() * s, Math.random() * 18 + 3, 0, 6.28);
      g.fill();
    }
    g.globalAlpha = 1;
    // Sinew and muscle striation.
    for (let i = 0; i < 40; i++) {
      g.strokeStyle = `rgba(150,108,84,${Math.random() * .26 + .08})`;
      g.lineWidth = .8 + Math.random();
      g.beginPath();
      const x = Math.random() * s, y = Math.random() * s;
      g.moveTo(x, y);
      g.quadraticCurveTo(x + rand(-14, 14), y + 12, x + rand(-18, 18), y + 26);
      g.stroke();
    }
    // Dark splits in the dried skin.
    for (let i = 0; i < 14; i++) {
      g.strokeStyle = `rgba(28,12,8,${Math.random() * .5 + .25})`;
      g.lineWidth = 1 + Math.random() * 1.6;
      g.beginPath();
      const x = Math.random() * s, y = Math.random() * s;
      g.moveTo(x, y);
      g.lineTo(x + rand(-16, 16), y + rand(-16, 16));
      g.stroke();
    }
  });
}

let fleshMat = null, boneMat = null;

/** A ruined face: hollow sockets, bared teeth, skin pulled tight. */
function corpseFaceTexture() {
  return makeCanvas(128, (g, s) => {
    g.fillStyle = '#8a5138';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 60; i++) {
      g.fillStyle = `rgba(${60 + Math.random() * 50 | 0},${28 + Math.random() * 26 | 0},20,${Math.random() * .4})`;
      g.beginPath();
      g.arc(Math.random() * s, Math.random() * s, Math.random() * 14 + 3, 0, 6.28);
      g.fill();
    }
    // Sunken sockets on the front of the skull.
    for (const ex of [s * .34, s * .66]) {
      const grad = g.createRadialGradient(ex, s * .42, 1, ex, s * .42, s * .13);
      grad.addColorStop(0, '#050403');
      grad.addColorStop(.7, 'rgba(8,5,4,.85)');
      grad.addColorStop(1, 'rgba(8,5,4,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(ex, s * .42, s * .14, 0, 6.28);
      g.fill();
    }
    // A lipless grin.
    g.fillStyle = '#120b08';
    g.beginPath();
    g.ellipse(s * .5, s * .68, s * .16, s * .09, 0, 0, 6.28);
    g.fill();
    g.fillStyle = '#cabb96';
    for (let i = 0; i < 7; i++)
      g.fillRect(s * .36 + i * s * .04, s * .63, s * .028, s * .055);
    // Dried runnels.
    for (let i = 0; i < 6; i++) {
      g.fillStyle = `rgba(58,10,8,${.3 + Math.random() * .4})`;
      g.fillRect(Math.random() * s, s * .45, 2, 20 + Math.random() * 30);
    }
  });
}

let corpseFaceMat = null;
// Geometry is shared across every body — building it per corpse uploaded
// dozens of identical buffers and tanked the frame rate.
let CG = null;
function corpseGeo() {
  if (CG) return CG;
  CG = {
    torso: new THREE.CapsuleGeometry(.155, .42, 3, 8),
    hips:  new THREE.CapsuleGeometry(.145, .1, 3, 8),
    head:  new THREE.SphereGeometry(.145, 12, 10),
    jaw:   new THREE.BoxGeometry(.1, .055, .08),
    upper: new THREE.CapsuleGeometry(.045, .2, 3, 6),   // upper arm / thigh
    lower: new THREE.CapsuleGeometry(.036, .2, 3, 6),   // forearm / shin
    neck:  new THREE.CylinderGeometry(.055, .07, .14, 7),
    chest: new THREE.BoxGeometry(.34, .3, .19),         // shoulders / ribcage
    rib:   new THREE.BoxGeometry(.3, .022, .17)
  };
  return CG;
}

/** A limb that bends: shoulder pivot -> upper -> elbow pivot -> lower. */
function makeLimb(mat, upperGeo, lowerGeo, upLen, loLen) {
  const root = new THREE.Group();                 // pivot at the joint
  const up = new THREE.Mesh(upperGeo, mat);
  up.position.y = -upLen / 2;                     // hangs down from the pivot
  root.add(up);

  const knee = new THREE.Group();
  knee.position.y = -upLen;                       // sits at the far end
  const lo = new THREE.Mesh(lowerGeo, mat);
  lo.position.y = -loLen / 2;
  knee.add(lo);
  root.add(knee);

  root.userData.knee = knee;
  return root;
}

/** A gaunt cadaver. pose: 'lying' | 'slumped' | 'curled' | 'reaching'
 *  Returns an OUTER group: set .position and .rotation.y on it freely — the
 *  pose lives on an inner group so yaw never rolls the body onto its side. */
function makeCorpse(pose = 'lying') {
  if (!fleshMat) {
    fleshMat = new THREE.MeshStandardMaterial({ map: fleshTexture(), roughness: .82 });
    boneMat  = new THREE.MeshStandardMaterial({ color: 0xcfc4a6, roughness: .7 });
    corpseFaceMat = new THREE.MeshStandardMaterial({ map: corpseFaceTexture(), roughness: .85 });
  }
  const g = new THREE.Group();

  const G = corpseGeo();
  const UP = .29, LO = .27;                        // limb segment lengths
  const LEG = UP + LO;                             // .56 — hip height when standing

  // Laid out with the FEET at y=0 so the model stands on the floor; limbs hang
  // from joints, so no pose can detach them.
  const HIP_Y = LEG, SHOULDER_Y = LEG + .66, HEAD_Y = LEG + .89;

  const torso = new THREE.Mesh(G.torso, fleshMat);
  torso.position.y = HIP_Y + .37;
  const hips = new THREE.Mesh(G.hips, fleshMat);
  hips.position.y = HIP_Y + .04;

  // Ribcage and shoulders break the plain capsule silhouette.
  const chest = new THREE.Mesh(G.chest, fleshMat);
  chest.position.y = SHOULDER_Y - .06;
  const ribs = [];
  for (let i = 0; i < 3; i++) {
    const rib = new THREE.Mesh(G.rib, boneMat);
    rib.position.set(0, SHOULDER_Y - .26 - i * .1, .015);
    rib.scale.x = 1 - i * .12;
    ribs.push(rib);
  }

  // Neck: without it the head reads as floating.
  const neck = new THREE.Mesh(G.neck, fleshMat);
  neck.position.y = SHOULDER_Y + .12;

  const head = new THREE.Mesh(G.head, corpseFaceMat);
  head.scale.set(.86, 1.14, .98);                  // elongated, skull-like
  head.position.y = HEAD_Y;
  head.rotation.y = -Math.PI / 2;                  // face the sphere seam to +Z
  const jaw = new THREE.Mesh(G.jaw, boneMat);
  jaw.position.set(0, HEAD_Y - .1, .085);

  const armL = makeLimb(fleshMat, G.upper, G.lower, UP, LO);
  const armR = makeLimb(fleshMat, G.upper, G.lower, UP, LO);
  armL.position.set(-.17, SHOULDER_Y, 0);
  armR.position.set(.17, SHOULDER_Y, 0);

  const legL = makeLimb(fleshMat, G.upper, G.lower, UP, LO);
  const legR = makeLimb(fleshMat, G.upper, G.lower, UP, LO);
  legL.position.set(-.085, HIP_Y, 0);
  legR.position.set(.085, HIP_Y, 0);

  // Arms rest slightly out from the ribs; knees carry a little bend.
  armL.rotation.z = .16; armR.rotation.z = -.16;
  armL.userData.knee.rotation.x = -.25;
  armR.userData.knee.rotation.x = -.25;
  legL.userData.knee.rotation.x = .16;
  legR.userData.knee.rotation.x = .12;

  g.add(torso, hips, chest, neck, head, jaw, armL, armR, legL, legR, ...ribs);

  // Poses rotate joints, never detach them. The body is built standing with
  // its feet at y=0, so laying it down is a single rotation about X.
  const LIE = -Math.PI / 2;

  if (pose === 'lying') {
    g.rotation.x = LIE;               // flat on its back
    g.position.y = .17;
    armL.rotation.z = .5; armR.rotation.z = -.5;
    armL.rotation.x = .2; armR.rotation.x = .15;
    legL.rotation.x = .1; legR.rotation.x = -.08;
    legL.rotation.z = .12; legR.rotation.z = -.14;
    head.rotation.x = .35;            // chin tipped back
  } else if (pose === 'slumped') {
    // Sitting on the floor, spine tipped back as if propped on a wall. The
    // offset drops the hips from standing height down onto the ground.
    g.rotation.x = .38;
    g.position.y = -.38;
    legL.rotation.x = -1.5; legR.rotation.x = -1.42;      // legs out in front
    legL.userData.knee.rotation.x = .38;
    legR.userData.knee.rotation.x = .55;
    armL.rotation.z = .55; armR.rotation.z = -.42;
    armL.rotation.x = .35; armR.rotation.x = .2;
    armL.userData.knee.rotation.x = -.7;
    armR.userData.knee.rotation.x = -.5;
    head.rotation.z = .4; head.rotation.x = .45;          // head lolled forward
    jaw.position.y -= .03;
  } else if (pose === 'curled') {
    g.rotation.x = LIE;
    g.rotation.z = .35;               // rolled slightly onto one side
    g.position.y = .19;
    legL.rotation.x = 1.35; legR.rotation.x = 1.2;        // knees drawn up
    legL.userData.knee.rotation.x = 1.5;
    legR.userData.knee.rotation.x = 1.65;
    armL.rotation.x = .95; armR.rotation.x = 1.1;         // arms tucked in
    armL.rotation.z = .5; armR.rotation.z = -.45;
    armL.userData.knee.rotation.x = -1.5;
    armR.userData.knee.rotation.x = -1.6;
    head.rotation.x = -.4;
  } else if (pose === 'reaching') {
    g.rotation.x = LIE;
    g.position.y = .17;
    // One arm thrown back over the head, toward whoever finds it.
    armR.rotation.x = 2.7; armR.rotation.z = -.3;
    armR.userData.knee.rotation.x = -.35;
    armL.rotation.z = .65; armL.rotation.x = .3;
    legL.rotation.x = .22; legR.rotation.x = -.16;
    legR.userData.knee.rotation.x = .5;
    head.rotation.x = .55;
  }

  // Bodies do not cast shadows: there are a lot of them, they lie in the dark,
  // and the shadow pass was costing more than the shadows were worth.
  g.traverse(o => { if (o.isMesh) o.castShadow = false; });

  // Outer wrapper: callers yaw and place THIS, so the pose is never rolled.
  // The skeleton above is built roughly 1 unit tall; adults are about 1.75,
  // so scale here and every pose offset scales with it.
  const outer = new THREE.Group();
  outer.add(g);
  const s = rand(1.02, 1.14);        // skeleton is ~1.6 tall; adults are ~1.75
  outer.scale.set(s, s, s);
  return outer;
}

/** A morgue sheet: grubby cream, with the stains that soak through a body. */
function sheetTexture() {
  return makeCanvas(256, (g, s) => {
    g.fillStyle = '#cfc9b4';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 70; i++) {
      g.fillStyle = `rgba(150,144,124,${Math.random() * .35})`;
      g.beginPath();
      g.arc(Math.random() * s, Math.random() * s, Math.random() * 26 + 5, 0, 6.28);
      g.fill();
    }
    for (let i = 0; i < 18; i++) {                 // yellowed damp
      g.fillStyle = `rgba(146,132,78,${Math.random() * .28})`;
      g.beginPath();
      g.arc(Math.random() * s, Math.random() * s, Math.random() * 20 + 4, 0, 6.28);
      g.fill();
    }
    // A few soaked-through patches, dark rather than bright.
    for (let i = 0; i < 4; i++) {
      const x = Math.random() * s, y = Math.random() * s, r = 14 + Math.random() * 26;
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, 'rgba(74,14,12,.72)');
      grad.addColorStop(.6, 'rgba(74,14,12,.34)');
      grad.addColorStop(1, 'rgba(74,14,12,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(x, y, r, 0, 6.28);
      g.fill();
    }
  });
}

/** Her face: gauze-wrapped skull, black pits for eyes, blood running down. */
function nurseFaceTexture() {
  return makeCanvas(256, (g, s) => {
    g.fillStyle = '#cdc6bb';
    g.fillRect(0, 0, s, s);

    // Bandage wrapping, wound at an angle across the whole head.
    for (let i = -6; i < 22; i++) {
      g.save();
      g.translate(s / 2, s / 2);
      g.rotate(-0.22);
      g.fillStyle = i % 2 ? 'rgba(238,233,222,.95)' : 'rgba(206,199,186,.95)';
      g.fillRect(-s, -s / 2 + i * 13, s * 2, 12);
      g.strokeStyle = 'rgba(120,112,100,.4)';
      g.lineWidth = 1;
      g.strokeRect(-s, -s / 2 + i * 13, s * 2, 12);
      g.restore();
    }
    // Grubby, yellowed with age.
    for (let i = 0; i < 60; i++) {
      g.fillStyle = `rgba(${150 + Math.random() * 40 | 0},${138 + Math.random() * 30 | 0},96,${Math.random() * .22})`;
      g.beginPath();
      g.arc(Math.random() * s, Math.random() * s, Math.random() * 22 + 4, 0, 6.28);
      g.fill();
    }

    // Black hollows around dead white eyes. These u-offsets are chosen to land
    // where the eye meshes sit once the head is turned to face front (±22°).
    for (const ex of [s * .44, s * .56]) {
      const grad = g.createRadialGradient(ex, s * .44, 2, ex, s * .44, s * .16);
      grad.addColorStop(0, 'rgba(0,0,0,.97)');
      grad.addColorStop(.55, 'rgba(6,4,4,.85)');
      grad.addColorStop(1, 'rgba(10,8,8,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(ex, s * .44, s * .17, 0, 6.28);
      g.fill();
      g.fillStyle = '#e8e4dc';                     // blank eye
      g.beginPath();
      g.arc(ex, s * .44, s * .045, 0, 6.28);
      g.fill();
    }

    // A black, torn mouth.
    g.fillStyle = '#0b0706';
    g.beginPath();
    g.ellipse(s * .5, s * .70, s * .13, s * .06, 0, 0, 6.28);
    g.fill();

    // Blood pouring from the eyes and mouth — the signature of the reference.
    const runnel = (x, y, len, w) => {
      const grad = g.createLinearGradient(x, y, x, y + len);
      grad.addColorStop(0, 'rgba(104,10,8,.95)');
      grad.addColorStop(1, 'rgba(74,6,6,.15)');
      g.fillStyle = grad;
      g.fillRect(x, y, w, len);
      g.beginPath();
      g.arc(x + w / 2, y + len, w * .7, 0, 6.28);
      g.fill();
    };
    for (const ex of [s * .44, s * .56]) {
      runnel(ex - 4, s * .48, 60 + Math.random() * 50, 5);
      runnel(ex + 3, s * .49, 34 + Math.random() * 40, 3);
    }
    runnel(s * .48, s * .73, 46, 6);
    runnel(s * .53, s * .74, 30, 4);
    for (let i = 0; i < 5; i++)
      runnel(rand(s * .36, s * .64), s * .12, rand(20, 50), rand(2, 4));
    for (let i = 0; i < 8; i++)
      bloodSplatter(g, Math.random() * s, Math.random() * s, .4 + Math.random() * .5, .3);
  });
}

/** Her uniform: white, and very much not clean any more. */
function uniformTexture() {
  return makeCanvas(256, (g, s) => {
    g.fillStyle = '#e8e4da';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(190,185,172,${Math.random() * .3})`;
      g.beginPath();
      g.arc(Math.random() * s, Math.random() * s, Math.random() * 16 + 3, 0, 6.28);
      g.fill();
    }
    for (let i = 0; i < 14; i++)
      bloodSplatter(g, Math.random() * s, Math.random() * s, .8 + Math.random() * 1.6, .45 + Math.random() * .4);
    for (let i = 0; i < 10; i++)
      bloodDrip(g, Math.random() * s, Math.random() * s * .6, 25 + Math.random() * 80, .4 + Math.random() * .4);
    handPrint(g, 70 + Math.random() * 100, 120 + Math.random() * 80, 1.9, .6);
  });
}

function makeGranny() {
  const g = new THREE.Group();
  const skin  = new THREE.MeshStandardMaterial({ color: 0xcfae92, roughness: .9 });
  const dress = new THREE.MeshStandardMaterial({ map: uniformTexture(), roughness: .92 });
  const blood = new THREE.MeshStandardMaterial({ color: 0x6f100d, roughness: .75 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xb9c2c8, metalness: .9, roughness: .22 });
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x9a958c, roughness: 1 });
  const maskMat = new THREE.MeshStandardMaterial({ color: 0xbfc9c4, roughness: .85 });

  const body = new THREE.Mesh(new THREE.CapsuleGeometry(.36, .82, 6, 14), dress);
  body.position.y = 1.0;

  // Soaked apron: dark, uneven, and wearing the same gore texture as the dress.
  const apron = new THREE.Mesh(
    new THREE.BoxGeometry(.5, .66, .05),
    new THREE.MeshStandardMaterial({ map: uniformTexture(), color: 0x8c1a15, roughness: .95 }));
  apron.position.set(0, .92, .34);

  // Gauze-wrapped head; the texture carries the face, sockets and blood.
  const faceMat = new THREE.MeshStandardMaterial({ map: nurseFaceTexture(), roughness: .88 });
  const head = new THREE.Mesh(new THREE.SphereGeometry(.27, 20, 18), faceMat);
  head.position.y = 1.78;
  head.scale.set(.94, 1.06, .96);
  // Sphere UVs put u=0.5 at +X; turn the head so the face lands on +Z (front).
  head.rotation.y = -Math.PI / 2;

  // Loose bandage ends trailing from the wrapping.
  const tufts = [];
  for (let i = 0; i < 4; i++) {
    const a = rand(2.2, 4.1);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(.055, .3 + Math.random() * .22, .012), maskMat);
    strip.position.set(Math.cos(a) * .23, 1.68 + rand(-.08, .06), Math.sin(a) * .23);
    strip.rotation.set(rand(-.35, .35), rand(0, 3), rand(-.5, .5));
    tufts.push(strip);
  }
  // A collar of wrapping where the gauze meets the uniform.
  const hair = new THREE.Mesh(new THREE.CylinderGeometry(.235, .28, .2, 16), maskMat);
  hair.position.set(0, 1.53, 0);

  // Surgical mask, pulled down under the chin and soaked through.
  const mask = new THREE.Mesh(new THREE.BoxGeometry(.28, .14, .11), maskMat);
  mask.position.set(0, 1.585, .2);
  mask.rotation.x = .4;
  const maskBlood = new THREE.Mesh(new THREE.PlaneGeometry(.22, .09), blood);
  maskBlood.position.set(0, 1.583, .265);
  maskBlood.rotation.x = .4;

  const cap = new THREE.Mesh(new THREE.CylinderGeometry(.24, .26, .14, 16), dress);
  cap.position.y = 1.97;
  // Local +Z is her forward axis, so every facial feature lives on +Z.
  const cross1 = new THREE.Mesh(new THREE.BoxGeometry(.12, .02, .04), blood);
  cross1.position.set(0, 2.03, .2);
  const cross2 = new THREE.Mesh(new THREE.BoxGeometry(.04, .02, .12), blood);
  cross2.position.set(0, 2.03, .2);

  // Blank white eyes, as in the reference — they still glow enough to spot
  // her down a dark corridor.
  const eyeMat = new THREE.MeshStandardMaterial({
    color: 0xf2efe6, emissive: 0xdfe8e2, emissiveIntensity: 1.6
  });
  const eyeL = new THREE.Mesh(new THREE.SphereGeometry(.05, 10, 8), eyeMat);
  const eyeR = eyeL.clone();
  // Pushed clear of the skull sphere (r=.27) so they actually read as eyes.
  eyeL.position.set(-.1, 1.83, .26);
  eyeR.position.set(.1, 1.83, .26);

  const armL = new THREE.Mesh(new THREE.CapsuleGeometry(.09, .55, 4, 8), skin);
  armL.position.set(-.42, 1.15, .12);
  armL.rotation.x = 0.85;
  const armR = armL.clone();
  armR.position.x = .42;

  // An oversized syringe in the right hand — she is, after all, a nurse.
  const weapon = new THREE.Group();
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(.075, .075, .42, 12),
    new THREE.MeshStandardMaterial({ color: 0xdfe7ee, roughness: .2, transparent: true, opacity: .85 }));
  const fluid = new THREE.Mesh(new THREE.CylinderGeometry(.055, .055, .26, 12),
    new THREE.MeshStandardMaterial({ color: 0x86d14a, emissive: 0x86d14a, emissiveIntensity: .8 }));
  fluid.position.y = -.05;
  const plunge = new THREE.Mesh(new THREE.CylinderGeometry(.035, .035, .2, 8), steel);
  plunge.position.y = .3;
  const spike = new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, .34, 6), steel);
  spike.position.y = -.36;
  weapon.add(barrel, fluid, plunge, spike);
  weapon.position.set(.46, 1.02, .5);
  weapon.rotation.x = 1.35;

  // Cleaver in the left hand.
  const blade = new THREE.Mesh(new THREE.BoxGeometry(.05, .46, .17), steel);
  blade.position.set(-.5, 1.0, .5);
  blade.rotation.x = 0.5;

  [body, apron, head, hair, ...tufts, mask, maskBlood, cap, cross1, cross2,
   eyeL, eyeR, armL, armR, blade, weapon]
    .forEach(o => { o.castShadow = true; g.add(o); });

  // No lantern: her eyes and the torchlight are enough, and every dynamic
  // light is paid for on every shaded fragment in the ward.
  // weapon/blade are kept so a skull to the head can knock them out of her hands.
  g.userData = { head, armL, armR, eyeMat, weapon, blade };
  return g;
}

const granny = {
  x: 0, z: 0, angle: 0, targetAngle: 0,
  state: 'patrol', path: null, pathIndex: 0, repath: 0,
  lastSeen: null, memory: 0, alert: 0, scan: 0, bob: 0,
  alive: true, deathT: 0, screamCd: 0,
  stunT: 0                 // seconds left disarmed after a skull to the head
};

function grannySees() {
  // Tucked into a locker or under a bed, you are simply not there to her —
  // unless she watched you climb in, in which case she knows exactly where.
  if (state.hidden && !state.hideBusted) return false;
  const d = Math.hypot(granny.x - player.x, granny.z - player.z);
  if (d > GRANNY.sightRange) return false;
  const a = Math.atan2(player.x - granny.x, player.z - granny.z);
  if (Math.abs(angleDiff(a, granny.angle)) > GRANNY.fov / 2) return false;
  return hasLOS(granny.x, granny.z, player.x, player.z);
}

function grannyGoal(x, z) {
  granny.path = findPath(worldToTile(granny.x), worldToTile(granny.z), worldToTile(x), worldToTile(z));
  granny.pathIndex = 0;
  granny.repath = 0.5;
}

function updateGranny(dt) {
  // Disarmed: she is doubled over hunting for her blade and cannot act.
  if (granny.alive && granny.stunT > 0) {
    granny.stunT -= dt;
    const t = performance.now() * 0.001;
    grannyObj.position.set(granny.x, 0, granny.z);
    grannyObj.rotation.y = granny.angle + Math.sin(t * 5) * 0.22;
    grannyObj.rotation.z = Math.sin(t * 3.3) * 0.13;      // reeling
    grannyObj.rotation.x = 0.22;                           // bent forward
    grannyObj.userData.eyeMat.emissiveIntensity = 0.5;
    if (granny.stunT <= 0) {
      granny.stunT = 0;
      grannyObj.rotation.set(0, granny.angle, 0);
      rearmGranny();
      granny.state = 'search';
      granny.scan = 0;
      message('SHE HAS HER BLADE BACK', 1.8);
    }
    return;
  }

  if (!granny.alive) {
    granny.deathT += dt;
    grannyObj.rotation.x = lerp(grannyObj.rotation.x, -Math.PI / 2, 1 - Math.pow(0.001, dt));
    grannyObj.position.y = lerp(grannyObj.position.y, 0.35, 1 - Math.pow(0.01, dt));
    return;
  }

  // If anything ever wedges her into a wall, recover before she acts.
  if (unstick(granny, GRANNY_R)) { granny.path = null; granny.repath = 0; }

  const d = Math.hypot(granny.x - player.x, granny.z - player.z);
  const sees = grannySees();

  if (sees) {
    granny.alert = Math.min(1, granny.alert + dt * (d < 12 ? 3.2 : 1.6));
    granny.lastSeen = { x: player.x, z: player.z };
    granny.memory = GRANNY.memory;
    if (granny.alert >= 1 && granny.state !== 'chase') {
      granny.state = 'chase';
      granny.path = null;
      if (granny.screamCd <= 0) {
        Sound.scream();
        message('SHE SEES YOU');
        granny.screamCd = 5;
      }
    }
  } else {
    granny.alert = Math.max(0, granny.alert - dt * 0.6);
  }
  granny.screamCd = Math.max(0, granny.screamCd - dt);

  // Hearing: sprinting carries down the hall. You make no noise while hidden.
  if (!sees && !state.hidden && granny.state !== 'chase' && player.noise > 0 &&
      d < GRANNY.hearRange && hasLOS(granny.x, granny.z, player.x, player.z)) {
    granny.state = 'search';
    granny.lastSeen = { x: player.x, z: player.z };
    granny.memory = GRANNY.memory;
    grannyGoal(player.x, player.z);
  }

  // Stop and stare while suspicion builds, or she walks right past you.
  if (sees && granny.state !== 'chase') {
    granny.targetAngle = Math.atan2(player.x - granny.x, player.z - granny.z);
    granny.path = null;
    return finishGranny(dt, 0);
  }

  let speed = GRANNY.patrolSpeed;

  if (granny.state === 'chase') {
    speed = GRANNY.chaseSpeed;
    granny.memory -= dt;

    // Hidden and unseen, she can walk right past the locker without knowing.
    if (d < GRANNY.catchDist && !(state.hidden && !state.hideBusted)) return caught();

    if (sees) {
      // Straight-line lunge — a grid path only reaches your tile, not you.
      const a = Math.atan2(player.x - granny.x, player.z - granny.z);
      moveEntity(granny, Math.sin(a) * speed * dt, Math.cos(a) * speed * dt, GRANNY_R);
      granny.targetAngle = a;
      granny.path = null;
      return finishGranny(dt, speed);
    }
    if (granny.memory <= 0) {
      granny.state = 'search'; granny.scan = 0; granny.alert = 0.35;
      if (granny.lastSeen) grannyGoal(granny.lastSeen.x, granny.lastSeen.z);
    } else {
      granny.repath -= dt;
      if (granny.repath <= 0 && granny.lastSeen) grannyGoal(granny.lastSeen.x, granny.lastSeen.z);
    }
  } else if (granny.state === 'search') {
    speed = GRANNY.searchSpeed;
    if (!granny.path || granny.pathIndex >= granny.path.length) {
      granny.scan += dt;
      granny.angle += dt * 2.2;
      granny.targetAngle = granny.angle;
      if (granny.scan > 1.3) {
        granny.scan = 0;
        granny.memory -= 1.3;
        const b = granny.lastSeen || { x: granny.x, z: granny.z };
        const a = rand(0, 6.28), r = rand(TILE * 2, TILE * 6);
        grannyGoal(clamp(b.x + Math.cos(a) * r, TILE, (MAP_W - 1) * TILE),
                   clamp(b.z + Math.sin(a) * r, TILE, (MAP_H - 1) * TILE));
        if (granny.memory <= 0) { granny.state = 'patrol'; granny.path = null; granny.alert = 0; }
      }
      return finishGranny(dt, 0);
    }
  } else {
    // patrol
    if (!granny.path || granny.pathIndex >= granny.path.length) {
      const p = Math.random() < 0.4 ? pick(rooms) : null;
      if (p) grannyGoal(p.cx * TILE, p.cy * TILE);
      else { const c = pick(corridorPoints); grannyGoal(tileToWorld(c.x), tileToWorld(c.y)); }
    }
  }

  // Follow the path.
  let moved = 0;
  if (granny.path && granny.pathIndex < granny.path.length) {
    const wp = granny.path[granny.pathIndex];
    const wd = Math.hypot(wp.x - granny.x, wp.z - granny.z);
    if (wd < 0.45) granny.pathIndex++;
    else {
      const a = Math.atan2(wp.x - granny.x, wp.z - granny.z);
      const bx = granny.x, bz = granny.z;
      moveEntity(granny, Math.sin(a) * speed * dt, Math.cos(a) * speed * dt, GRANNY_R);
      moved = Math.hypot(granny.x - bx, granny.z - bz);
      granny.targetAngle = a;
      if (moved < 0.004) { granny.path = null; granny.repath = 0; }  // wedged — re-plan
    }
  }
  finishGranny(dt, moved > 0 ? speed : 0);
}

function finishGranny(dt, speed) {
  const diff = angleDiff(granny.targetAngle, granny.angle);
  granny.angle += clamp(diff, -4.5 * dt, 4.5 * dt);

  grannyObj.position.set(granny.x, 0, granny.z);
  grannyObj.rotation.y = granny.angle;

  if (speed > 0) {
    granny.bob += dt * (granny.state === 'chase' ? 13 : 7);
    const sw = Math.sin(granny.bob);
    grannyObj.position.y = Math.abs(sw) * 0.055;
    grannyObj.userData.armL.rotation.x = 0.85 + sw * 0.5;
    grannyObj.userData.armR.rotation.x = 0.85 - sw * 0.5;
    granny.stepT = (granny.stepT || 0) - dt;
    if (granny.stepT <= 0) {
      granny.stepT = granny.state === 'chase' ? 0.3 : 0.55;
      const d = Math.hypot(granny.x - player.x, granny.z - player.z);
      if (d < 30) Sound.noise(0.06, 0.09 * (1 - d / 30), 500);
    }
  }
  grannyObj.userData.eyeMat.emissiveIntensity = granny.state === 'chase' ? 3.2 : 1.4;
}

/* ============================ PLAYER ==================================== */

const player = {
  x: 0, z: 0, yaw: 0, pitch: 0,
  stamina: STAM_MAX, exhausted: false,
  bob: 0, stepT: 0, noise: 0
};

const input = { f: 0, b: 0, l: 0, r: 0, sprint: false };
const held = new Set();

function updatePlayer(dt) {
  // Hidden: no walking, no footsteps, no stamina drain — just waiting.
  if (state.hidden) {
    player.noise = 0;
    player.stamina = Math.min(STAM_MAX, player.stamina + STAM_REGEN * dt);
    if (player.exhausted && player.stamina >= STAM_UNLOCK) player.exhausted = false;
    return;
  }

  // Pinned in a trap: you can still look and be found, but you cannot run.
  if (state.trapT > 0) {
    const shake = Math.min(.05, state.trapStruggle * .012);
    camera.position.set(player.x + rand(-shake, shake), EYE_H + rand(-shake, shake), player.z);
    camera.rotation.y = player.yaw;
    camera.rotation.x = player.pitch;
    camera.rotation.z = rand(-shake, shake);
    return;
  }

  let fx = 0, fz = 0;
  const sinY = Math.sin(player.yaw), cosY = Math.cos(player.yaw);
  // forward = (-sin, -cos), right = (cos, -sin)
  if (input.f) { fx += -sinY; fz += -cosY; }
  if (input.b) { fx += sinY;  fz += cosY;  }
  if (input.l) { fx += -cosY; fz += sinY;  }
  if (input.r) { fx += cosY;  fz += -sinY; }

  const moving = fx !== 0 || fz !== 0;
  const wantSprint = input.sprint && moving && !player.exhausted;

  if (wantSprint) {
    player.stamina -= STAM_DRAIN * dt;
    if (player.stamina <= 0) { player.stamina = 0; player.exhausted = true; }
  } else {
    player.stamina = Math.min(STAM_MAX, player.stamina + STAM_REGEN * dt);
    if (player.exhausted && player.stamina >= STAM_UNLOCK) player.exhausted = false;
  }

  player.noise = 0;
  if (moving) {
    const len = Math.hypot(fx, fz);
    fx /= len; fz /= len;
    const sp = wantSprint ? SPRINT : WALK;
    moveEntity(player, fx * sp * dt, fz * sp * dt, PLAYER_R);
    player.bob += dt * (wantSprint ? 13 : 8.5);
    player.noise = wantSprint ? 1 : 0;         // only sprinting is loud enough to track

    player.stepT -= dt;
    if (player.stepT <= 0) {
      player.stepT = wantSprint ? 0.28 : 0.46;
      if (wantSprint) Sound.sprintStep(); else Sound.step();
    }
  }

  // Breathing runs on its own clock so it keeps going for a moment after you
  // stop sprinting, and gets heavier as stamina drains.
  if (wantSprint || player.stamina < STAM_MAX * .55) {
    state.sprintSndT -= dt;
    if (state.sprintSndT <= 0) {
      const spent = player.exhausted || player.stamina < 30;
      state.sprintSndT = spent ? 0.62 : wantSprint ? 0.85 : 1.5;
      Sound.breath(spent);
    }
  } else {
    state.sprintSndT = 0;
  }

  // Camera: eye height + walk bob + a little roll while sprinting.
  const bobY = Math.sin(player.bob * 2) * (wantSprint ? 0.055 : 0.032);
  const bobX = Math.cos(player.bob) * (wantSprint ? 0.035 : 0.018);

  // Hands swing opposite the camera bob so they feel attached to a body.
  if (viewHandR) {
    const sw = Math.sin(player.bob) * (wantSprint ? .045 : .022);
    const swY = Math.abs(Math.cos(player.bob)) * (wantSprint ? .035 : .016);
    state.throwT = Math.max(0, state.throwT - dt);
    const kick = state.throwT / 0.22;         // 1 right after a throw, easing to 0

    viewHandR.position.set(.23 + sw * .5, -.25 - swY, -.44);
    viewHandR.rotation.set(-.95 + sw, -.34, .22);

    viewHandL.position.set(-.23 - sw * .5, -.25 - swY + kick * .06, -.44 + kick * .18);
    viewHandL.rotation.set(-.95 - sw - kick * .9, .34, -.22);
  }
  camera.position.set(player.x + bobX * 0.25, EYE_H + bobY, player.z);
  camera.rotation.y = player.yaw;
  camera.rotation.x = player.pitch;
  camera.rotation.z = bobX * 0.06;

  // Standing at the cabinet with the key opens it.
  if (cabinet && cabinet.locked) {
    const cd = Math.hypot(cabinet.x - player.x, cabinet.z - player.z);
    if (cd < CABINET_REACH) {
      if (state.hasKey) {
        cabinet.locked = false;
        cabinet.lock.visible = false;
        // The cabinet body is solid, so its centre is never within pickup
        // range. Bring the contents out to the open floor in front of it.
        const ux = (player.x - cabinet.x) / cd, uz = (player.z - cabinet.z) / cd;
        itemMeshes.forEach(m => {
          if (!m.userData.locked) return;
          m.userData.locked = false;
          m.position.set(cabinet.x + ux * 1.7, 1.15, cabinet.z + uz * 1.7);
        });
        Sound.unlock();
        message('CABINET OPEN', 2);
      } else if (state.cabinetHintT <= 0) {
        state.cabinetHintT = 2.6;
        Sound.deny();
        message(`LOCKED — THE ${cabinet.holds || 'ITEM'} IS INSIDE. FIND THE KEY`, 2.4);
      }
    }
  }
  state.cabinetHintT -= dt;

  // Item pickups.
  for (let i = itemMeshes.length - 1; i >= 0; i--) {
    const it = itemMeshes[i];
    if (it.userData.locked) continue;                 // sealed in the cabinet
    const d = Math.hypot(it.position.x - player.x, it.position.z - player.z);
    if (d >= 1.5) continue;

    const key = it.userData.key;
    worldGroup.remove(it);
    itemMeshes.splice(i, 1);
    Sound.pickup();

    if (it.userData.throwable) {
      const tdef = THROWABLES.find(t => t.key === key);
      state.held = { def: tdef };
      setHeldViewItem(tdef);
      el('held-row').classList.add('have');
      el('held-name').textContent = it.userData.label;
      message(`${it.userData.label} — [Q] TO THROW`, 2);
      continue;
    }
    if (key === 'adrenaline') {
      player.stamina = STAM_MAX;
      player.exhausted = false;
      message('ADRENALINE — STAMINA FULL', 1.8);
      continue;
    }
    if (key === 'surgerykey') {
      state.hasSurgeryKey = true;
      el('surgery-key-row').classList.add('have');
      message('SURGERY KEY — IT OPENS THE LOCKED DOORS', 2.6);
      continue;
    }
    if (key === 'key') {
      state.hasKey = true;
      el('key-row').classList.add('have');
      message('CABINET KEY — IT OPENS THE SUPPLY CABINET', 2.6);
      continue;
    }

    state.items.add(key);
    document.querySelector(`.item[data-item="${key}"]`).classList.add('have');
    message(state.items.size === 3
      ? 'SYRINGE LOADED — PUT IT IN HER NECK'
      : `${ITEM_DEFS.find(d2 => d2.key === key).label} RECOVERED (${state.items.size}/3)`);
    if (state.items.size === 3 && viewSyringe) viewSyringe.visible = true;
  }
}

/* ============================ VIEW MODEL ================================ */

let viewHandR = null, viewHandL = null, heldViewMesh = null;

/** Your own skin: pale, filthy, and bloodied at the fingers. */
function handTexture() {
  return makeCanvas(128, (g, s) => {
    g.fillStyle = '#c9a288';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 60; i++) {
      g.fillStyle = `rgba(${140 + Math.random() * 40 | 0},${100 + Math.random() * 30 | 0},80,${Math.random() * .35})`;
      g.beginPath();
      g.arc(Math.random() * s, Math.random() * s, Math.random() * 16 + 3, 0, 6.28);
      g.fill();
    }
    for (let i = 0; i < 14; i++) {            // grime in the creases
      g.strokeStyle = `rgba(70,48,36,${Math.random() * .35 + .1})`;
      g.lineWidth = 1 + Math.random();
      g.beginPath();
      const x = Math.random() * s, y = Math.random() * s;
      g.moveTo(x, y);
      g.quadraticCurveTo(x + rand(-12, 12), y + 10, x + rand(-16, 16), y + 22);
      g.stroke();
    }
    for (let i = 0; i < 5; i++)
      bloodSplatter(g, Math.random() * s, Math.random() * s, .35 + Math.random() * .4, .4);
  });
}

/** A forearm, palm and fingers. side: +1 right, -1 left. */
function makeViewHand(side) {
  const g = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ map: handTexture(), roughness: .88 });
  const sleeve = new THREE.MeshStandardMaterial({ map: uniformTexture(), roughness: .95 });

  const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(.040, .30, 4, 8), skin);
  forearm.position.set(0, -.19, .04);
  forearm.rotation.x = .28;

  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(.048, .056, .085, 10), sleeve);
  cuff.position.set(0, -.33, .00);
  cuff.rotation.x = .28;

  const palm = new THREE.Mesh(new THREE.BoxGeometry(.076, .092, .055), skin);

  const fingers = [];
  for (let i = 0; i < 4; i++) {
    const f = new THREE.Mesh(new THREE.CapsuleGeometry(.0105, .042, 3, 6), skin);
    // Curled well over, so it reads as a relaxed fist rather than a paddle.
    f.position.set(-.030 + i * .020, .058, .026 - i * .003);
    f.rotation.x = -1.15 - i * .07;
    fingers.push(f);
  }
  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(.013, .036, 3, 6), skin);
  thumb.position.set(side * .048, .022, .03);
  thumb.rotation.set(-1.0, 0, side * -.8);

  g.add(forearm, cuff, palm, thumb, ...fingers);
  g.userData.fingers = fingers;

  // Low in the corner of the view but clear of the bottom crop, and inside
  // the torch's bright cone rather than out in its penumbra. Pitched well
  // forward so the fingers point into the scene instead of up at the camera.
  g.position.set(side * .23, -.25, -.44);
  g.rotation.set(-.95, side * -.34, side * .22);
  g.scale.setScalar(.86);
  camera.add(g);
  return g;
}

function buildViewHands() {
  if (viewHandR) return;
  viewHandR = makeViewHand(1);
  viewHandL = makeViewHand(-1);
}

/** Put a small copy of whatever you picked up into the left hand. */
function setHeldViewItem(def) {
  if (heldViewMesh) { viewHandL.remove(heldViewMesh); heldViewMesh = null; }
  if (!def) return;
  const m = makeItemMesh(def);
  m.scale.set(.55, .55, .55);
  m.position.set(0, .07, .03);
  m.rotation.set(.4, .6, .2);
  viewHandL.add(m);
  heldViewMesh = m;
}


function buildViewSyringe() {
  const g = new THREE.Group();
  const glass = new THREE.MeshStandardMaterial({
    color: 0xe6eef5, roughness: .1, metalness: .1, transparent: true, opacity: .8
  });
  const fluid = new THREE.MeshStandardMaterial({
    color: 0x6ef0a0, emissive: 0x6ef0a0, emissiveIntensity: 1.3, roughness: .3
  });
  const steel = new THREE.MeshStandardMaterial({ color: 0xc9d2da, metalness: .9, roughness: .2 });

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(.055, .055, .34, 14), glass);
  const juice = new THREE.Mesh(new THREE.CylinderGeometry(.04, .04, .2, 14), fluid);
  juice.position.y = -.04;
  const plunger = new THREE.Mesh(new THREE.CylinderGeometry(.028, .028, .16, 10),
    new THREE.MeshStandardMaterial({ color: 0xdadade, roughness: .5 }));
  plunger.position.y = .22;
  const needle = new THREE.Mesh(new THREE.CylinderGeometry(.007, .007, .22, 8), steel);
  needle.position.y = -.27;
  g.add(barrel, juice, plunger, needle);

  g.rotation.set(-0.5, 0.25, 0.35);
  g.position.set(0.34, -0.28, -0.62);
  g.visible = false;
  camera.add(g);
  return g;
}

/* ============================ GAME STATE ================================ */

const state = {
  mode: 'menu',            // menu | play | caught | dead | win
  paused: false,           // mouse escaped — clock held until they click back in
  hasSurgeryKey: false,    // opens locked doors, including the theatre
  hasKey: false,           // cabinet key — opens the supply cabinet
  cabinetHintT: 0,
  gateHintT: 0,
  trapT: 0,                // seconds still pinned in a trap
  trapStruggle: 0,
  throwT: 0,               // hand-recoil timer after throwing
  sprintSndT: 0,
  powerCut: 1,             // 1 = lights on, dips toward 0 during a brown-out
  hidden: null,            // the hide spot you are tucked into, if any
  hideBusted: false,       // she watched you climb in
  hideReturn: null,
  theatreScareDone: false,
  scareT: 0,
  time: ROUND_TIME,
  items: new Set(),
  danger: 0,
  heartT: 0,
  tickT: 0,
  stabT: 0,
  caughtT: 0,
  msgT: 0
};

const el = id => document.getElementById(id);

function message(text, time = 2.2) {
  const m = el('message');
  m.textContent = text;
  m.classList.add('show');
  state.msgT = time;
}

/* ============================ START / END =============================== */

function startGame() {
  buildMap();
  buildWorld();

  const spawnRoom = rooms[0];
  player.x = spawnRoom.cx * TILE;
  player.z = spawnRoom.cy * TILE;
  player.yaw = 0; player.pitch = 0;
  player.stamina = STAM_MAX; player.exhausted = false;

  spawnItems(spawnRoom.id);

  // Granny starts in the far corner of the ward.
  if (grannyObj) scene.remove(grannyObj);
  grannyObj = makeGranny();
  scene.add(grannyObj);
  // Far from the player, and never sealed behind a locked gate.
  const openRooms = rooms.filter(r => !r.locked && r.id !== spawnRoom.id);
  let far = openRooms[0] || rooms[rooms.length - 1];
  let bestD = -1;
  for (const r of openRooms) {
    const d = Math.hypot(r.cx - spawnRoom.cx, r.cy - spawnRoom.cy);
    if (d > bestD) { bestD = d; far = r; }
  }
  Object.assign(granny, {
    x: far.cx * TILE, z: far.cy * TILE, angle: 0, targetAngle: 0,
    state: 'patrol', path: null, pathIndex: 0, repath: 0,
    lastSeen: null, memory: 0, alert: 0, scan: 0, bob: 0,
    alive: true, deathT: 0, screamCd: 0, stepT: 0, stunT: 0
  });
  rearmGranny();
  unstick(granny, GRANNY_R);
  unstick(player, PLAYER_R);
  grannyObj.position.set(granny.x, 0, granny.z);
  grannyObj.rotation.set(0, 0, 0);

  if (!viewSyringe) viewSyringe = buildViewSyringe();
  viewSyringe.visible = false;
  buildViewHands();
  setHeldViewItem(null);

  state.mode = 'play';
  state.time = ROUND_TIME;
  state.items = new Set();
  state.danger = 0;
  state.caughtT = 0;
  state.hasKey = false;
  state.hasSurgeryKey = false;
  state.cabinetHintT = 0;
  state.gateHintT = 0;
  state.trapT = 0;
  state.trapStruggle = 0;
  state.theatreScareDone = false;
  state.scareT = 0;
  state.blackoutWarned = false;
  state.hidden = null;
  state.hideBusted = false;
  state.hideReturn = null;
  el('hide-overlay').classList.add('hidden');
  el('hide-prompt').classList.add('hidden');
  el('disarm').classList.add('hidden');
  state.held = null;
  // Restore anything the power failure dimmed on the previous run.
  flashlight.intensity = 1.35;
  scene.fog.density = 0.055;
  if (ambientLight) ambientLight.intensity = 0.12;
  if (hemiLight) hemiLight.intensity = 0.12;
  state.powerCut = 1;
  const bo = el('blackout');
  bo.style.transition = '';
  bo.style.opacity = '0';
  projectiles.forEach(p => worldGroup.remove(p.mesh));
  projectiles = [];
  el('held-row').classList.remove('have');
  el('held-name').textContent = '—';
  if (!scareCorpse) buildScare();
  scareCorpse.visible = false;

  document.querySelectorAll('.item').forEach(n => n.classList.remove('have'));
  el('key-row').classList.remove('have');
  el('surgery-key-row').classList.remove('have');
  el('hud').classList.remove('hidden');
  el('start-screen').classList.add('hidden');
  el('gameover-screen').classList.add('hidden');
  el('win-screen').classList.add('hidden');
  el('damage-flash').classList.remove('show');

  Sound.init();
  if (Sound.ctx && Sound.ctx.state === 'suspended') Sound.ctx.resume();
  message('FIND THE NEEDLE, THE ANTIDOTE AND THE INJECTION', 3);

  setPaused(false);
  requestLook();
}

function caught() {
  if (state.mode !== 'play') return;
  state.mode = 'caught';
  state.caughtT = 1.5;
  Sound.jumpscare();
  Sound.setChase(0);
  el('damage-flash').classList.add('show');
  document.exitPointerLock();
}

function gameOver(title, text) {
  state.mode = 'dead';
  el('gameover-title').textContent = title;
  el('gameover-text').textContent = text;
  el('hud').classList.add('hidden');
  el('gameover-screen').classList.remove('hidden');
  Sound.setChase(0);
  document.exitPointerLock();
}

function win() {
  state.mode = 'win';
  granny.alive = false;
  Sound.stab();
  Sound.win();
  Sound.setChase(0);
  el('win-text').textContent =
    `You put her down with ${state.time.toFixed(1)} seconds to spare.`;
  setTimeout(() => {
    if (state.mode !== 'win') return;
    el('hud').classList.add('hidden');
    el('win-screen').classList.remove('hidden');
    document.exitPointerLock();
  }, 1400);
}

function tryInject() {
  if (state.mode !== 'play') return;

  if (state.items.size < 3) {
    Sound.deny();
    message(`SYRINGE NOT LOADED — ${3 - state.items.size} PIECE(S) MISSING`, 1.6);
    return;
  }
  state.stabT = 0.28;

  const dx = granny.x - player.x, dz = granny.z - player.z;
  const d = Math.hypot(dx, dz);
  const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
  const facing = d > 0.001 ? (dx / d) * fx + (dz / d) * fz : 1;

  if (granny.alive && d < KILL_RANGE && facing > 0.5) win();
  else if (granny.alive && d < KILL_RANGE) { Sound.deny(); message('AIM AT HER', 1.2); }
  else { Sound.deny(); message('TOO FAR — GET CLOSE TO HER', 1.4); }
}

/* ============================ INPUT ===================================== */

/* Mouse look has two modes, and neither needs a button held down.
   'lock'   — pointer lock: raw deltas, classic FPS feel.
   'cursor' — used when the browser refuses pointer lock (embeds, iframes):
              the cursor's distance from screen centre becomes a turn rate,
              so you can spin freely without ever running out of desk. */
const look = {
  mode: 'lock',
  sens: 0.0026,            // base radians per pixel of mouse movement
  gain: 1,                 // user multiplier, 0.3 .. 3 (saved between runs)
  x: null, y: null,        // last known cursor position
  turnRate: 2.3,           // rad/sec at full deflection (edge steering)
  pitchRate: 1.5,
  dead: 0.05,              // fraction of the half-screen that is neutral
  curve: 1.4               // >1 is finer near centre; 2 was mushy
};

function isLocked() { return document.pointerLockElement === renderer.domElement; }

/* Opened straight from disk (file://), some browsers throw on localStorage.
   Saving preferences is a nicety; it must never stop the game from booting. */
function prefsGet(k) {
  try { return localStorage.getItem(k); } catch (e) { return null; }
}
function prefsSet(k, v) {
  try { localStorage.setItem(k, v); } catch (e) { /* not saved; no matter */ }
}

/** Read the saved sensitivity and wire the slider up to it. */
function initSensitivity() {
  const saved = parseFloat(prefsGet('ss_sens'));
  if (!isNaN(saved)) look.gain = clamp(saved, 0.3, 3);

  const slider = el('sens-slider'), out = el('sens-value');
  if (!slider) return;
  const show = () => { if (out) out.textContent = look.gain.toFixed(2) + '×'; };
  slider.value = String(look.gain);
  show();
  slider.addEventListener('input', () => {
    look.gain = clamp(parseFloat(slider.value) || 1, 0.3, 3);
    prefsSet('ss_sens', String(look.gain));
    show();
  });
}

/** Nudge sensitivity mid-run with [ and ]. */
function bumpSensitivity(delta) {
  look.gain = clamp(+(look.gain + delta).toFixed(2), 0.3, 3);
  prefsSet('ss_sens', String(look.gain));
  const slider = el('sens-slider'), out = el('sens-value');
  if (slider) slider.value = String(look.gain);
  if (out) out.textContent = look.gain.toFixed(2) + '×';
  message(`SENSITIVITY ${look.gain.toFixed(2)}×`, 1.2);
}

function applyLook(dx, dy) {
  // A single non-finite delta would poison yaw for the rest of the run.
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
  player.yaw -= dx * look.sens * look.gain;
  player.pitch = clamp(player.pitch - dy * look.sens * look.gain, -1.45, 1.45);
}

/** Repair the camera if anything ever knocks it out of the reals. */
function sanitiseLook() {
  if (!Number.isFinite(player.yaw)) player.yaw = 0;
  if (!Number.isFinite(player.pitch)) player.pitch = 0;
}

function requestLook() {
  if (look.mode !== 'lock') { setPaused(false); return; }
  // Embedded/iframed pages reject this outright; swallow it and fall back.
  try {
    const r = renderer.domElement.requestPointerLock();
    if (r && typeof r.then === 'function') r.then(null, onLockFail);
  } catch (e) {
    onLockFail();
    return;
  }
  // If the lock never lands, drop to drag-look so the game stays playable.
  setTimeout(() => {
    if (state.mode === 'play' && look.mode === 'lock' && !isLocked()) onLockFail();
  }, 500);
}

function onLockFail() {
  if (look.mode === 'cursor') return;
  look.mode = 'cursor';
  setPaused(false);
  el('lock-prompt').classList.add('hidden');
  el('hud').classList.add('cursor-look');
  message('MOVE THE MOUSE TOWARD A SCREEN EDGE TO TURN · CLICK OR [F] TO INJECT', 4.5);
}

/** Rate-based steering for when pointer lock is unavailable. */
/* Edge steering. This runs *alongside* the 1:1 response in the mousemove
   handler: moving the mouse turns you immediately, and holding it away from
   centre keeps the turn going so you never run out of desk. */
function updateCursorLook(dt) {
  if (look.mode !== 'cursor' || look.x === null) return;
  const cx = window.innerWidth / 2, cy = window.innerHeight / 2;
  // A minimised window, a hidden tab or a fullscreen transition can report a
  // zero-sized viewport; dividing by that turns the camera into NaN forever.
  if (!(cx > 0) || !(cy > 0)) return;
  const dead = look.dead;

  let nx = (look.x - cx) / cx;                  // -1 .. 1
  let ny = (look.y - cy) / cy;
  nx = Math.abs(nx) < dead ? 0 : (nx - Math.sign(nx) * dead) / (1 - dead);
  ny = Math.abs(ny) < dead ? 0 : (ny - Math.sign(ny) * dead) / (1 - dead);

  const shape = v => Math.sign(v) * Math.pow(Math.abs(v), look.curve);
  player.yaw -= shape(nx) * look.turnRate * look.gain * dt;
  player.pitch = clamp(player.pitch - shape(ny) * look.pitchRate * look.gain * dt,
                       -1.45, 1.45);
}

function setPaused(p) {
  state.paused = p;
  el('lock-prompt').classList.toggle('hidden', !p);
}

function setupInput() {
  const canvas = renderer.domElement;

  const syncInput = () => {
    input.f = (held.has('w') || held.has('arrowup')) ? 1 : 0;
    input.b = (held.has('s') || held.has('arrowdown')) ? 1 : 0;
    input.l = (held.has('a') || held.has('arrowleft')) ? 1 : 0;
    input.r = (held.has('d') || held.has('arrowright')) ? 1 : 0;
    input.sprint = held.has('shift');
  };

  document.addEventListener('keydown', e => {
    const k = e.key.toLowerCase();
    held.add(k);
    if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
    if (!e.repeat && (k === 'f' || k === ' ')) tryInject();
    if (!e.repeat && k === 'q') throwHeld();
    if (!e.repeat && k === 'e') toggleHiding();
    if (!e.repeat && k === '[') bumpSensitivity(-0.1);
    if (!e.repeat && k === ']') bumpSensitivity(0.1);
    // Mashing a movement key drags you out of a trap faster.
    if (!e.repeat && state.trapT > 0 && ['w', 'a', 's', 'd'].includes(k)) {
      state.trapStruggle++;
      state.trapT = Math.max(0, state.trapT - 0.42);
      Sound.struggle();
    }
    syncInput();
  });
  document.addEventListener('keyup', e => { held.delete(e.key.toLowerCase()); syncInput(); });
  window.addEventListener('blur', () => { held.clear(); syncInput(); });

  document.addEventListener('mousemove', e => {
    const prevX = look.x, prevY = look.y;
    // Always remember where the cursor is — edge steering reads it per frame.
    look.x = e.clientX; look.y = e.clientY;
    if (state.mode !== 'play' || state.paused) return;

    if (look.mode === 'lock') {
      if (isLocked()) applyLook(e.movementX || 0, e.movementY || 0);
    } else if (prevX !== null) {
      // Without pointer lock, movementX is unreliable, but client coords are
      // exact. Applying that delta directly is what makes the look feel sharp
      // instead of drifting.
      applyLook(e.clientX - prevX, e.clientY - prevY);
    }
  });

  canvas.addEventListener('mousedown', e => {
    if (e.button !== 0 || state.mode !== 'play') return;
    if (look.mode === 'lock' && !isLocked()) requestLook();   // re-lock after an escape
    else tryInject();
  });

  canvas.addEventListener('contextmenu', e => e.preventDefault());

  document.addEventListener('pointerlockerror', onLockFail);
  document.addEventListener('pointerlockchange', () => {
    if (state.mode !== 'play' || look.mode !== 'lock') return;
    // Losing the mouse mid-run would be a death sentence, so hold the clock.
    setPaused(!isLocked());
  });

  el('lock-prompt').addEventListener('click', requestLook);
}

/* ============================ LOOP ====================================== */

let last = performance.now();

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  if (state.mode === 'play' && !state.paused) {
    state.time -= dt;

    updateCursorLook(dt);
    sanitiseLook();
    updateTraps(dt);
    updatePlayer(dt);
    updateHiding(dt);
    updateProjectiles(dt);
    updateGates(dt);
    checkTheatreScare();
    updateScare(dt);
    updateGranny(dt);

    // Items bob and spin so they read as pickups.
    itemMeshes.forEach((it, i) => {
      it.rotation.y += dt * 1.6;
      it.position.y = 1.15 + Math.sin(now * 0.003 + i) * 0.12;
    });

    // Nearest-item readout — there is not enough time to wander blind.
    // Point at whatever actually advances the run: the key while something is
    // still sealed in the cabinet, otherwise the nearest reachable piece.
    const tr = el('tracker');
    // Walk the chain in order: surgery key -> cabinet key -> loose pieces.
    const anyGateLocked = gates.some(g => g.locked);
    const needSurgery = anyGateLocked && !state.hasSurgeryKey;
    const needCabinet = !needSurgery && cabinet && cabinet.locked && !state.hasKey;
    const want = needSurgery ? 'surgerykey' : needCabinet ? 'key' : null;

    let best = Infinity;
    let label = needSurgery ? 'SURGERY KEY' : needCabinet ? 'CABINET KEY' : 'NEAREST ITEM';
    for (const it of itemMeshes) {
      const k = it.userData.key;
      if (k === 'adrenaline' || it.userData.locked) continue;
      if (want) { if (k !== want) continue; }
      else if (k === 'key' || k === 'surgerykey') continue;
      best = Math.min(best, Math.hypot(it.position.x - player.x, it.position.z - player.z));
    }
    if (best < Infinity) {
      el('tracker-label').textContent = label;
      el('tracker-dist').textContent = best.toFixed(1);
      tr.style.display = '';
    } else if (cabinet && cabinet.locked && state.hasKey) {
      // Everything left is behind the cabinet doors — steer them to it.
      el('tracker-label').textContent = 'CABINET';
      el('tracker-dist').textContent =
        Math.hypot(cabinet.x - player.x, cabinet.z - player.z).toFixed(1);
      tr.style.display = '';
    } else {
      tr.style.display = 'none';
    }

    // The floor starts losing power near the end: lights sag and stutter, the
    // fog thickens, and your torch begins to give out.
    const elapsed = ROUND_TIME - state.time;
    const fail = clamp((elapsed - BLACKOUT_AT) / 12, 0, 1);
    if (fail > 0 && !state.blackoutWarned) {
      state.blackoutWarned = true;
      message('THE POWER IS GOING', 3);
      Sound.powerDown();
      // A hard drop to black at the moment it starts, so it cannot be missed.
      const bo = el('blackout');
      bo.style.transition = 'none';
      bo.style.opacity = '1';
      setTimeout(() => { bo.style.transition = 'opacity .45s'; bo.style.opacity = '0'; }, 420);
      setTimeout(() => { bo.style.transition = ''; }, 1000);
    }

    // Flickering tubes, increasingly unreliable as the power fails.
    for (const l of lamps) {
      let f = l.dead
        ? (Math.sin(now * 0.02 + l.phase) > 0.9 ? 1 : 0.04)
        : 0.72 + 0.28 * Math.sin(now * 0.004 + l.phase) * Math.sin(now * 0.011 + l.phase);
      if (fail > 0) {
        // Faster, harsher stutter on top of a falling baseline.
        const stutter = Math.sin(now * 0.03 + l.phase * 3) * Math.sin(now * 0.017 + l.phase);
        const cut = stutter > (0.72 - fail * 0.5) ? 0.05 : 1;
        f *= cut * (1 - fail * 0.72);
      }
      l.light.intensity = l.base * f;
      l.tube.material.emissiveIntensity = 0.25 + f * 1.5;
    }

    if (fail > 0) {
      // One shared stutter drives everything, so the whole ward browns out
      // together rather than a few lamps you might never walk past.
      const s1 = Math.sin(now * 0.013 + 1.7);
      const s2 = Math.sin(now * 0.047);
      const s3 = Math.sin(now * 0.0071 + 4.2);
      const beat = s1 * s2 * s3;
      // Cuts get deeper and more frequent as the power goes.
      const cutting = beat > (0.55 - fail * 0.62);
      const cut = cutting ? 0.10 : 1;
      state.powerCut = cut;

      // Torch is what you actually look through, so it has to visibly fail.
      flashlight.intensity = 1.35 * (1 - fail * 0.55) * cut;
      ambientLight.intensity = 0.12 * (1 - fail * 0.8) * (cutting ? 0.3 : 1);
      hemiLight.intensity   = 0.12 * (1 - fail * 0.8) * (cutting ? 0.3 : 1);
      scene.fog.density = 0.055 + fail * 0.035;

      if (theatreRig && theatreRig.lampLight)
        theatreRig.lampLight.intensity *= (1 - fail * 0.8) * cut;
      if (theatreRig && theatreRig.tube)
        theatreRig.tube.light.intensity *= (1 - fail * 0.85) * cut;

      // A screen-level dip guarantees you see it wherever you are standing.
      const dip = cutting ? 0.72 * fail : 0.28 * fail;
      el('blackout').style.opacity = dip.toFixed(3);
    } else {
      state.powerCut = 1;
      el('blackout').style.opacity = '0';
    }

    // The theatre never quite settles: lamps and chains sway, and the moving
    // shadows make the room feel occupied.
    if (theatreRig) {
      const t = now * 0.001;
      for (const l of theatreRig.lamps) {
        l.pivot.rotation.z = Math.sin(t * 0.9 + l.phase) * l.amp;
        l.pivot.rotation.x = Math.cos(t * 0.7 + l.phase) * l.amp * 0.6;
      }
      for (const c of theatreRig.chains) {
        c.pivot.rotation.z = Math.sin(t * 1.3 + c.phase) * c.amp;
        c.pivot.rotation.x = Math.cos(t * 1.1 + c.phase) * c.amp;
      }
      const tb = theatreRig.tube;
      if (tb) {
        const f = Math.sin(t * 9 + tb.phase) * Math.sin(t * 23) > .55 ? .12 : 1;
        tb.light.intensity = 1.1 * f;
        tb.mesh.material.emissiveIntensity = .2 + f * 1.5;
      }
      if (theatreRig.lampLight)
        theatreRig.lampLight.intensity = 1.7 * (0.85 + 0.15 * Math.sin(t * 5.5));
    }

    // Cabinet doors swinging open once unlocked.
    if (cabinet && !cabinet.locked && cabinet.open < 1) {
      cabinet.open = Math.min(1, cabinet.open + dt * 1.6);
      const a = cabinet.open * 1.9;
      cabinet.doors[0].rotation.y = -a;
      cabinet.doors[1].rotation.y = a;
    }

    // Heart monitors still running for patients who are long gone.
    for (let i = 0; i < monitors.length; i++) {
      const sc = monitors[i].userData.screen.material;
      const beat = Math.sin(now * 0.004 + i * 1.7);
      sc.emissiveIntensity = 0.35 + Math.max(0, beat) * 1.3;
    }

    // Syringe stab animation.
    if (viewSyringe && viewSyringe.visible) {
      state.stabT = Math.max(0, state.stabT - dt);
      const s = state.stabT / 0.28;
      viewSyringe.position.z = -0.62 + s * 0.3;
      viewSyringe.rotation.x = -0.5 - s * 0.5;
    }

    // Danger drives the music, the heartbeat and the vignette.
    const gd = Math.hypot(granny.x - player.x, granny.z - player.z);
    const target = granny.state === 'chase'
      ? clamp(1 - gd / 30, 0.45, 1)
      : clamp(1 - gd / 26, 0, 1) * 0.5 + granny.alert * 0.4;
    state.danger = lerp(state.danger, clamp(target, 0, 1), 1 - Math.pow(0.02, dt));
    Sound.setChase(granny.state === 'chase' ? 1 : state.danger * 0.4);

    // The vignette answers to whichever is worse: proximity, or the scare.
    const flash = el('damage-flash');
    const dangerK = state.danger > 0.55 ? (state.danger - 0.55) * 1.4 : 0;
    const scareK = state.scareT > 0 ? clamp(state.scareT / 1.25, 0, 1) : 0;
    const flashK = Math.max(dangerK, scareK);
    flash.classList.toggle('show', flashK > 0.01);
    flash.style.opacity = flashK;

    if (state.danger > 0.2) {
      state.heartT -= dt;
      if (state.heartT <= 0) {
        state.heartT = lerp(1.05, 0.32, state.danger);
        Sound.heart(state.danger);
      }
    }

    // HUD
    const t = Math.max(0, state.time);
    const timer = el('timer');
    timer.textContent = t.toFixed(1);
    timer.className = t <= 15 ? 'critical' : t <= 35 ? 'warn' : '';
    if (t <= 15) {
      state.tickT -= dt;
      if (state.tickT <= 0) { state.tickT = 1; Sound.tick(); }
    }

    drawMinimap();

    const dis = el('disarm');
    dis.classList.toggle('hidden', granny.stunT <= 0);
    if (granny.stunT > 0) el('disarm-time').textContent = granny.stunT.toFixed(1);

    const fill = el('stamina-fill');
    fill.style.width = (player.stamina / STAM_MAX * 100) + '%';
    fill.classList.toggle('low', player.exhausted || player.stamina < 30);

    if (state.msgT > 0) {
      state.msgT -= dt;
      if (state.msgT <= 0) el('message').classList.remove('show');
    }

    if (state.time <= 0)
      gameOver('TOO SLOW', 'The poison finished you before you finished her.');

  } else if (state.mode === 'caught') {
    // She fills the screen while the scare plays out.
    state.caughtT -= dt;
    const k = 1 - clamp(state.caughtT / 1.5, 0, 1);
    const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    granny.x = lerp(granny.x, player.x + fx * 0.9, 0.25);
    granny.z = lerp(granny.z, player.z + fz * 0.9, 0.25);
    grannyObj.position.set(granny.x, 0, granny.z);
    grannyObj.rotation.y = Math.atan2(-fx, -fz);
    grannyObj.userData.eyeMat.emissiveIntensity = 3 + k * 6;

    camera.position.set(player.x + rand(-.06, .06), EYE_H + rand(-.06, .06), player.z);
    camera.rotation.z = rand(-.09, .09);
    camera.rotation.x = lerp(camera.rotation.x, -0.1, 0.1);

    if (state.caughtT <= 0)
      gameOver('CAUGHT', 'Nurse Agatha reached you first. The ward keeps its patient.');

  } else if (state.mode === 'win') {
    updateGranny(dt);
    if (state.msgT > 0) { state.msgT -= dt; if (state.msgT <= 0) el('message').classList.remove('show'); }
  }

  if (state.mode !== 'menu') renderer.render(scene, camera);
}

/* ============================ BOOT ====================================== */

/** Use a real logo image if one is present; otherwise keep the drawn title. */
function initLogo() {
  const img = el('logo-img'), fallback = el('logo-fallback');
  if (!img) return;
  const candidates = ['logo.png', 'logo.jpg', 'logo.jpeg', 'logo.webp'];
  let i = 0;

  img.style.display = 'none';
  img.onload = () => {
    img.style.display = 'block';
    if (fallback) fallback.style.display = 'none';
  };
  img.onerror = () => {
    if (i < candidates.length) img.src = candidates[i++];
    else img.removeAttribute('src');       // nothing found — drawn title stays
  };
  img.onerror();
}

function boot() {
  if (typeof THREE === 'undefined') {
    el('loading-text').textContent =
      'Could not load the 3D library (three.js). Check your internet connection and reload.';
    return;
  }
  initThree();
  setupInput();
  // Cosmetic extras — never let one of these stop the game from starting.
  try { initLogo(); } catch (e) { console.warn('logo skipped:', e); }
  try { initSensitivity(); } catch (e) { console.warn('sensitivity prefs skipped:', e); }
  el('loading').classList.add('hidden');

  window.__probe = { player, granny, state, TILE, worldToTile, findPath, isBlocked,
                     get items() { return itemMeshes; },
                     get cabinet() { return cabinet; },
                     get gates() { return gates; },
                     get theatre() { return theatreId >= 0 ? rooms[theatreId] : null; } };

  el('start-btn').addEventListener('click', startGame);
  el('retry-btn').addEventListener('click', startGame);
  el('playagain-btn').addEventListener('click', startGame);

  requestAnimationFrame(frame);
}

if (document.readyState === 'complete' || document.readyState === 'interactive') boot();
else window.addEventListener('DOMContentLoaded', boot);

})();
