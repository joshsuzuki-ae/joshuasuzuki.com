// Room for men held in a block or a tackle, on a snap whose bodies are
// solid in the simulation. It runs on the finished poses just ahead of
// the spacing of free men (solid-drawn.js), which then sees where these
// bodies have been put.
//
// A block drawn into a neighbouring block, a tackle or a man running past
// is shifted whole, so the hands on it stay where they hold. Whoever is
// drawn further off his own spot toward the other gives more, and may be
// brought back toward that spot. A free man about to be swept through
// steps round, across his path when he is running past. The two men of
// one block keep apart once they let go, in play and after the whistle.
import { B } from "./skeleton.js";
import { fightHelpAt } from "./solid-read.js";

export const HELD = {
  on: true,
  gap: 0.42, // yards kept between two trunks' axes at scale 1
  bulk: 0.02, // and more for each lineman
  loose: 0.05, // and more after the whistle
  chase: 0.9, // share of that between a carrier and a defender in a block
  part: 0.42, // between the two men of a block letting go
  over: 0.4, // and while their pose outlasts the block in the simulation
  partPost: 0.48, // and after the whistle
  grace: 0.15, // seconds after a block ends in the simulation before its men part
  linger: 0.4, // seconds two men let go of are still watched here
  most: 0.3, // furthest a block is shifted
  trim: 0.7, // share of how far its pose stands off its spot that may be taken back besides
  trimMost: 0.55, // furthest in all
  slack: 0.08, // furthest one man of a block gives on his own when the whole block cannot
  free: 0.7, // furthest a free man is sent round
  carry: 0.5, // and the ball carrier
  split: 0.35, // furthest each man of a block letting go is moved
  share: 0.35, // share of the room a block gives a free man
  home: 0.3, // pull of the roots' own sides on the way out
  ahead: 0.3, // seconds ahead two groups are judged
  far: 1.2, // and the furthest ahead that looks
  sway: 0.6, // share of a pose's own motion carried ahead
  swayFar: 0.3, // and the furthest that carries
  lead: 0.85, // share of the spacing asked for at the end of the look ahead
  trust: 0.6, // and how much it counts there
  pace: 6, // yards a second two groups are reckoned to part at
  settle: 1, // weight of where the way out ends up
  deep: 3, // how much more a deep overlap counts
  pen: 4, // what an overlap costs
  cross: 6, // what passing through a body on the way costs
  crowd: 0.7, // and moving into a third man
  effort: 0.5, // what moving off costs
  travel: 0.4, // what changing the way out costs
  stay: 0.15, // what another way out must save to be taken
  pass: 1, // how much the room left where a runner passes a block counts; 0 turns all below off
  passAhead: 0.4, // seconds ahead such a pass is looked for
  passFrom: 2.5, // yards a second he runs and closes at before it counts as a pass
  passFull: 4.5, // and where it counts in full
  passNear: 0.3, // yards before the two draw level by which it has faded out
  passAge: 0.3, // seconds a block has held before a runner is sent round it this way
  passAlong: 0.5, // how closely the two must close along the way he runs (cosine)
  bend: 1, // share of how his path is bending carried ahead
  lag: 6, // what holding a runner back along his path costs
  wrong: 15, // what passing on the other side from the one his path takes costs
  every: 0.1, // seconds between full searches
  budget: 2, // full searches a frame, unless one has waited three times that
  gain: 24, // how quickly the offset closes on what is wanted, per second
  out: 4, // yards a second out at most
  back: 1.2, // and back
  accel: 65, // yards a second each second
  firm: 0.85, // share of the spacing held more firmly
  rush: 5.5, // yards a second that firmer hold may reach
  grip: 80, // and its acceleration
  push: 0.7, // how hard that hold pushes straight off a body
  brace: 0.4, // share of that left to a man bracing for a tackle
  calm: 0.5, // share of the acceleration left to a man whose own pose is jolting
  calmFor: 0.15, // seconds that lasts after he goes into or out of a hold
  jolt: 150, // yards a second each second of his pose that counts as a jolt
  turn: 0.3, // what another way apart must save for two men letting go
  rise: 2.2, // yards a second the spacing grows once two men let go
  touch: 0.8, // share of spacing kept where hands reach out with no block behind them
  lens: 0.5, // yards a block keeps off the camera inside the quarterback
  sweeps: true, // whether free men are sent round here
  piles: true, // whether free men beside a tackle are handled here too
  rest: 0, // share of its spacing the pass after this keeps between men handled here
};

const HIP = B.pelvis * 3, NECK = B.neck_01 * 3;
const FREE = 0, BLOCK = 1, PILE = 2, FIXED = 3;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hyp = (x, y) => Math.sqrt(x * x + y * y);
const keyOf = (a, b) => (a.slot < b.slot ? a.slot * 256 + b.slot : b.slot * 256 + a.slot);
const DIRS = 12, DX = new Float64Array(DIRS), DY = new Float64Array(DIRS);
for (let i = 0; i < DIRS; i++) { DX[i] = Math.cos((i * 2 * Math.PI) / DIRS); DY[i] = Math.sin((i * 2 * Math.PI) / DIRS); }

const D3 = [0, 0, 0];
function between(A, C, sx, sy) {
  const ux = A.ux, uy = A.uy, uz = A.uz, vx = C.ux, vy = C.uy, vz = C.uz;
  const wx = A.ax - C.ax - sx, wy = A.ay - C.ay - sy, wz = A.az - C.az;
  const a = ux * ux + uy * uy + uz * uz, b = ux * vx + uy * vy + uz * vz, c = vx * vx + vy * vy + vz * vz;
  const d = ux * wx + uy * wy + uz * wz, e = vx * wx + vy * wy + vz * wz, den = a * c - b * b;
  let s = den > 1e-7 ? clamp((b * e - c * d) / den, 0, 1) : 0, t = c > 1e-9 ? (b * s + e) / c : 0;
  if (t < 0) { t = 0; s = a > 1e-9 ? clamp(-d / a, 0, 1) : 0; } else if (t > 1) { t = 1; s = a > 1e-9 ? clamp((b - d) / a, 0, 1) : 0; }
  D3[0] = vx * t - ux * s - wx; D3[1] = vy * t - uy * s - wy; D3[2] = vz * t - uz * s - wz;
  return Math.sqrt(D3[0] * D3[0] + D3[1] * D3[1] + D3[2] * D3[2]);
}
function clearBy(nx, ny, R) {
  const q = D3[0] * D3[0] + D3[1] * D3[1] + D3[2] * D3[2] - R * R;
  if (q >= 0) return 0;
  const b = D3[0] * nx + D3[1] * ny;
  return -b + Math.sqrt(b * b - q);
}
// How far C must go along (nx, ny) to stand R off A, with C moved by (sx, sy).
function needOf(A, C, sx, sy, nx, ny, R) {
  if (between(A, C, sx, sy) >= R) return 0;
  let need = clearBy(nx, ny, R);
  if (between(A, C, sx + nx * need, sy + ny * need) < R * 0.98) need += clearBy(nx, ny, R);
  return need;
}

const makeMan = (slot) => ({
  slot, M: null, id: "", tick: -9, kind: FREE, big: 0, k: 1, ax: 0, ay: 0, az: 0, ux: 0, uy: 0, uz: 0, cx: 0, cy: 0, rx: 0, ry: 0,
  lx: 0, ly: 0, mx: 0, my: 0, vx: 0, vy: 0, bx: 0, by: 0, sx: 0, sy: 0, ex: 0, ey: 0,
  mix: 0, top: 0, fall: 0, going: false, mate: null, with: null, U: null, cap: 0, give: 1, gone: false,
  gx: 0, gy: 0, ox: 0, oy: 0, wx: 0, wy: 0,
  px: 0, py: 0, qx: 0, qy: 0, qwx: 0, qwy: 0,
  fresh: false, since: 9, jolt: 0, jx: 0, jy: 0, jolted: false, G: null, half: 0, lens: false, soon: false, side: "", ball: false, down: false,
});
const makeUnit = () => ({ men: [], n: 0, gx: 0, gy: 0, ox: 0, oy: 0, tx: 0, ty: 0, kind: FREE, hard: false, key: 0, busy: 0 });
const QX = new Float64Array(16), QY = new Float64Array(16);
for (let i = 0; i < 16; i++) { QX[i] = Math.cos((i * Math.PI) / 8); QY[i] = Math.sin((i * Math.PI) / 8); }
// Two men of neighbouring groups.
const makeLink = () => ({ A: null, C: null, E: null, key: 0, R: 0, span: 0, room: 0, c0: 9, dx: 0, dy: 0, f: new Float64Array(8), moving: false,
  pass: 0, h: 0, rx: 0, ry: 0, rr: 0, wx: 0, wy: 0, wz: 0, ux: 0, uy: 0, uz: 0, vx: 0, vy: 0, vz: 0, a: 0, b: 0, c: 0, den: 0 });
// Two groups near each other.
const makeMeet = () => ({ U: null, V: null, links: [], n: 0, near: [], nn: 0, live: false, low: 0, worst: null, W: null, fresh: false, cu: false, cv: false,
  bux: 0, buy: 0, bvx: 0, bvy: 0, bu: 0, bv: 0, cx: 0, cy: 0, px: 0, py: 0, best: 0, bx: 0, by: 0, span: 0, flat: 1, pass: 0, fx: 0, fy: 0, side: 0,
  ca: new Float64Array(16), cc: new Float64Array(16), sa: new Float64Array(16) });
// What is remembered of two men who blocked each other.
const makeBond = () => ({ A: null, C: null, tick: -9, going: false, seen: -9, R: 0, nx: 0, ny: 0, live: false, mix: 0, over: false });

export function createHeld() {
  const all = new Map(), bonds = new Map(), ended = new Map(), ways = new Map(), mine = new Map(), held = new Set();
  const men = [], units = [], blocks = [];
  const eye = makeMan(250), F = { x: 0, y: 0, vx: 0, vy: 0 };
  const pile = makeUnit(); pile.kind = PILE; pile.key = 240;
  eye.lens = true; eye.kind = FIXED;
  let tick = 0, clock = 0, ease = 1, busy = false, n = 0, nu = 0, scale = 1, dead = false, on = false, meshA = null, meshB = null;

  const manAt = (id) => { const H = id == null ? undefined : all.get(id); return H && H.tick === tick ? H : undefined; };
  const reset = () => { for (const H of all.values()) H.tick = -9; eye.tick = -9; bonds.clear(); ways.clear(); mine.clear(); held.clear(); ended.clear(); on = false; n = 0; };

  function unit(kind) {
    const U = units[nu] || (units[nu] = makeUnit());
    nu++; U.n = 0; U.gx = U.gy = U.ox = U.oy = U.tx = U.ty = 0; U.kind = kind; U.hard = false; U.key = 999; U.busy = 0;
    return U;
  }
  function join(U, H) { U.men[U.n++] = H; H.U = H.G = U; if (H.slot < U.key) U.key = H.slot; }

  function read(M, s, dt) {
    let H = all.get(M.id);
    if (!H) all.set(M.id, (H = makeMan(all.size)));
    const m = M.m, g = m.fk.gp, f = m.frame, k = M.k, ck = M.c * k, sk = M.s * k, K = HELD, I = m.intent;
    const fresh = M.fresh || H.tick !== tick - 1;
    H.M = M; H.id = M.id; H.tick = tick; H.k = k; H.fresh = fresh; H.side = M.side; H.big = m.build === "lineman" ? 1 : 0;
    H.ax = f.x + g[HIP + 2] * ck - g[HIP] * sk + M.jx; H.ay = f.y + g[HIP + 2] * sk + g[HIP] * ck + M.jy; H.az = g[HIP + 1] * k;
    H.ux = (g[NECK + 2] - g[HIP + 2]) * ck - (g[NECK] - g[HIP]) * sk; H.uy = (g[NECK + 2] - g[HIP + 2]) * sk + (g[NECK] - g[HIP]) * ck; H.uz = (g[NECK + 1] - g[HIP + 1]) * k;
    H.half = hyp(H.ux, H.uy) / 2; H.cx = H.ax + H.ux / 2; H.cy = H.ay + H.uy / 2; H.rx = M.rx; H.ry = M.ry;
    const mx = H.cx - H.rx, my = H.cy - H.ry;
    if (fresh) {
      H.gx = H.gy = H.ox = H.oy = H.wx = H.wy = H.px = H.py = H.qx = H.qy = H.qwx = H.qwy = 0;
      H.top = H.fall = H.mix = 0; H.going = false; H.with = null;
      H.vx = I.vx || 0; H.vy = I.vy || 0; H.sx = H.sy = H.bx = H.by = 0; H.since = 9; H.jolt = 0; H.jolted = false;
    } else if (dt > 1e-4) {
      // How his spot travels, and how his pose travels over it.
      const e = ease, top = 12 * scale, sway = 7 * scale;
      let vx = (H.rx - H.lx) / dt, vy = (H.ry - H.ly) / dt, sp = hyp(vx, vy);
      if (sp > top) { vx *= top / sp; vy *= top / sp; }
      // How his path is bending.
      const eb = 1 - Math.exp(-dt / 0.1);
      H.bx += ((vx - H.vx) / 0.04 - H.bx) * eb; H.by += ((vy - H.vy) / 0.04 - H.by) * eb;
      H.vx += (vx - H.vx) * e; H.vy += (vy - H.vy) * e;
      const jx = vx, jy = vy;
      vx = (mx - H.mx) / dt; vy = (my - H.my) / dt; sp = hyp(vx, vy);
      // How abruptly his pose itself moves.
      H.jolt = H.jolted ? Math.max(hyp(jx + vx - H.jx, jy + vy - H.jy) / dt / scale, H.jolt * Math.exp(-dt / 0.05)) : 0;
      H.jx = jx + vx; H.jy = jy + vy; H.jolted = true; H.since += dt;
      if (sp > sway) { vx *= sway / sp; vy *= sway / sp; }
      H.sx += (vx - H.sx) * e; H.sy += (vy - H.sy) * e;
    }
    H.lx = H.rx; H.ly = H.ry; H.mx = mx; H.my = my; H.ex = H.ey = 0;

    const T = m.took;
    const posed = !!T && !m.over && (m.owned > 0 || m.leaving > 0) && T.partner != null && T.kind !== "tackle" && T.kind !== "sack" && T.kind !== "set" && T.kind !== "space" && T.kind !== "clear" && T.kind !== "second";
    const mix = posed ? (m.owned > 0 ? m.mix : m.leftAt > 0 ? (m.leaving / m.leftAt) * m.leftW : 0) : 0;
    const mate = posed ? T.partner : null;
    if (mate !== H.with) { H.with = mate; H.top = mix; H.going = false; H.fall = 0; H.mix = mix; }
    if (posed) {
      if (mix > H.top) H.top = mix;
      if (T.kind === "release" || mix < H.top - 0.02 || !(m.owned > 0)) H.going = true;
      else if (H.going && mix > H.mix + 0.005 && mix > 0.3) { H.going = false; H.top = mix; }
      if (dt > 1e-4 && !fresh) H.fall += (clamp((H.mix - mix) / dt, 0, 10) - H.fall) * ease;
    } else { H.going = false; H.top = H.fall = 0; }
    H.mix = mix; H.mate = mate; H.U = null; H.gone = false;
    H.soon = !!T && !!m.over && T.kind === "anticipate" && T.role === "rush" && m.mix > 0.3;
    H.ball = M.ball;
    H.down = !!I.down || I.rising > 0 || M.low;
    H.give = 1;
    const was = H.kind;
    // Taken into a tackle, he goes no further.
    if (M.pile && was !== PILE && !fresh) { H.gx = H.ox; H.gy = H.oy; }
    if (M.pile) { H.kind = PILE; H.cap = 0; }
    else if (posed && mix > 0.3) { H.kind = BLOCK; H.cap = K.most * scale; }
    else if (H.down || M.give <= 0.05) { H.kind = FIXED; H.cap = 0; }
    else {
      H.kind = FREE;
      H.cap = Math.min(M.lim, K.free * scale);
      if (!dead && M.ball) { H.cap = Math.min(H.cap, (M.qb && s.phase !== "yac" ? 0.15 : K.carry) * scale); H.give = 0.6; }
      if (H.soon) { H.cap *= 0.6; H.give *= 0.6; }
      else if (T && m.over && T.kind === "anticipate" && T.role === "brace" && m.mix > 0.3) { H.cap *= K.brace; H.give *= K.brace; }
      H.give *= clamp(M.give * 1.5, 0.3, 1);
    }
    if (was !== H.kind && !fresh) H.since = 0;
    return H;
  }

  // The camera inside a quarterback whose body is left out.
  function lens(s, me, at) {
    if (me == null || !at || !(HELD.lens > 0) || manAt(me)) return null;
    const p = s.byId && s.byId[me];
    if (!p) return null;
    eye.fresh = eye.tick !== tick - 1 || eye.id !== me;
    eye.id = me; eye.tick = tick; eye.k = scale; eye.side = p.side;
    eye.ax = eye.cx = at[0]; eye.ay = eye.cy = at[1]; eye.az = Math.max(0.3 * scale, at[2] - 0.8 * scale);
    eye.ux = eye.uy = 0; eye.uz = Math.max(0.1, at[2] - eye.az);
    eye.rx = p.x; eye.ry = p.y; eye.vx = p.vx || 0; eye.vy = p.vy || 0; eye.cap = 0; eye.U = null;
    return eye;
  }

  // Records of the simulation: what holds now, and how long ago the rest ended.
  function record(a, c, t0, t1, t) {
    const A = manAt(a), C = manAt(c);
    if (!A || !C || t < t0 - 1e-6) return;
    const key = keyOf(A, C);
    if (t1 == null || t <= t1) held.add(key);
    else { const ago = t - t1, was = ended.get(key); if (was === undefined || ago < was) ended.set(key, ago); }
  }
  function records(s, t) {
    held.clear(); ended.clear();
    const L = s.blocks;
    if (L) for (let i = 0; i < L.length; i++) {
      const r = L[i];
      if (t < r.t0 - 1e-6 || (r.t1 != null && t - r.t1 > 4)) continue;
      record(r.by, r.on, r.t0, r.t1, t);
      for (let j = 0; j < i; j++) {
        const o = L[j];
        if (o.on !== r.on || o.by === r.by || (o.t1 != null && t - o.t1 > 4)) continue;
        const t0 = Math.max(o.t0, r.t0), t1 = o.t1 == null ? r.t1 : r.t1 == null ? o.t1 : Math.min(o.t1, r.t1);
        if (t1 == null || t1 >= t0) record(r.by, o.by, t0, t1, t);
      }
    }
    const G = s.fights;
    if (G) for (let i = 0; i < G.length; i++) {
      const f = G[i];
      if (t < f.t0 - 1e-6 || (f.t1 != null && t - f.t1 > 4)) continue;
      record(f.by, f.on, f.t0, f.t1, t);
      if (!f.help) continue;
      const t0 = f.helpT0 !== undefined ? Math.max(f.t0, f.helpT0) : f.t0;
      if (t < t0 || fightHelpAt(f, t0) == null) continue;
      const t1 = f.helpT1 == null ? f.t1 : f.t1 == null ? f.helpT1 : Math.min(f.t1, f.helpT1);
      record(f.help, f.on, t0, t1, t); record(f.help, f.by, t0, t1, t);
    }
  }
  // A hold the simulation keeps with no record of it.
  function unrecorded(A, C, s, t) {
    if (A.side === C.side || !A.M || !C.M || s.tape) return false;
    const o = A.side === "O" ? A.M.m.it.p : C.M.m.it.p, d = A.side === "O" ? C.M.m.it.p : A.M.m.it.p;
    if (o.screenBlock && o.screenBlock.engaged === d.id) return true;
    return d.blockedUntil > t + 0.02 && hyp(o.x - d.x, o.y - d.y) < 1.5 && !recorded(d.id, s, t);
  }
  function recorded(id, s, t) {
    const L = s.blocks;
    if (L) for (let i = L.length - 1; i >= 0; i--) if (L[i].on === id && t >= L[i].t0 && (L[i].t1 == null || t - L[i].t1 < 0.1)) return true;
    return false;
  }

  function group(s, t) {
    const K = HELD;
    nu = 0;
    for (let i = 0; i < n; i++) {
      const H = men[i];
      if (H.mate == null) continue;
      const O = manAt(H.mate);
      if (!O) continue;
      const key = keyOf(H, O);
      let Q = bonds.get(key);
      if (!Q) { bonds.set(key, (Q = makeBond())); Q.A = H; Q.C = O; }
      if (Q.tick === tick) continue;
      const mutual = O.mate === H.id, mix = mutual ? Math.min(H.mix, O.mix) : H.mix;
      if (Q.tick !== tick - 1 || H.fresh || O.fresh) { Q.going = false; Q.live = false; Q.R = 0; }
      Q.tick = tick; Q.seen = clock; Q.mix = mix;
      const ago = ended.get(key), now = held.has(key);
      const falling = H.going || (mutual && O.going) || (!mutual && !now);
      const over = !now && ago !== undefined && ago > K.grace && !unrecorded(H, O, s, t);
      const going = falling || over || dead;
      if (going && !Q.going) Q.R = 0;
      Q.going = going; Q.over = going && !falling;
      if (going) { H.gone = true; if (mutual) O.gone = true; }
    }
    // Where a man letting go is headed: back over his own spot.
    for (let i = 0; i < n; i++) {
      const H = men[i];
      if (!H.gone || !H.going || !(H.mix > 0.02)) continue;
      const u = clamp((Math.max(H.fall, 1.5) * 0.3) / H.mix, 0, 1);
      H.ex = -H.mx * u; H.ey = -H.my * u;
    }
    let nb = 0;
    for (let i = 0; i < n; i++) if (men[i].kind === BLOCK) blocks[nb++] = men[i];
    for (let i = 0; i < n; i++) {
      const H = men[i];
      if (H.U) continue;
      const U = unit(H.kind);
      join(U, H);
      if (H.kind !== BLOCK) continue;
      // Everyone in the same block moves as one.
      for (let j = 0; j < U.n; j++) {
        const a = U.men[j];
        for (let q = 0; q < nb; q++) {
          const c = blocks[q];
          if (!c.U && (a.mate === c.id || c.mate === a.id)) join(U, c);
        }
      }
    }
    for (let i = 0; i < nu; i++) {
      const U = units[i];
      // All in one tackle stand as one obstacle.
      if (U.kind === PILE) U.men[0].G = pile;
      for (let j = 0; j < U.n; j++) { const H = U.men[j]; U.gx += H.gx / U.n; U.gy += H.gy / U.n; U.ox += H.ox / U.n; U.oy += H.oy / U.n; }
    }
  }

  // ---- The two men of one block, letting go.
  function limit(H, cap) { const l = hyp(H.px, H.py); if (l > cap) { H.px *= cap / l; H.py *= cap / l; } }
  function partWant(A, C, sx, sy, nx, ny, R, ex, ey) {
    let need = needOf(A, C, sx, sy, nx, ny, R);
    if (ex || ey) for (let i = 1; i <= 3; i++) {
      const u = i / 3, e = needOf(A, C, sx + ex * u, sy + ey * u, nx, ny, R * (1 - 0.15 * u));
      if (e > need) need = e;
    }
    return need;
  }
  function part(dt) {
    const K = HELD, cap = K.split * scale;
    for (const Q of bonds.values()) {
      const A = Q.A, C = Q.C;
      if (A.tick !== tick || C.tick !== tick) continue;
      const posed = Q.tick === tick;
      if (!Q.going || (!posed && (clock - Q.seen > K.linger || A.fresh || C.fresh))) { Q.live = false; continue; }
      if (!posed && !dead && held.has(keyOf(A, C))) continue;
      if (A.kind >= PILE && C.kind >= PILE) continue;
      const full = (((dead ? K.partPost : Q.over && posed ? K.over : K.part) + K.bulk * 0.5 * (A.big + C.big)) * (A.k + C.k)) / 2;
      const sx = C.px - A.px + C.U.gx - A.U.gx, sy = C.py - A.py + C.U.gy - A.U.gy;
      const d = between(A, C, sx, sy);
      Q.R = A.fresh || C.fresh ? full : Math.min(full, Math.max(Q.R, Math.min(d, full)) + K.rise * scale * dt);
      const ex = C.ex - A.ex + (C.vx - A.vx) * 0.2, ey = C.ey - A.ey + (C.vy - A.vy) * 0.2;
      const was = Q.live;
      Q.live = d < Q.R || (d - hyp(sx, sy) - hyp(ex, ey) - 2 * (A.half + C.half) < Q.R && (between(A, C, 0, 0) < Q.R || between(A, C, ex / 2, ey / 2) < Q.R * 0.92 || between(A, C, ex, ey) < Q.R * 0.85));
      if (!Q.live) continue;
      const ca = A.kind >= PILE ? 0 : A.kind === FREE ? Math.min(cap, A.cap) : cap, cc = C.kind >= PILE ? 0 : C.kind === FREE ? Math.min(cap, C.cap) : cap;
      if (ca + cc <= 0) continue;
      let best = Infinity, bx = 1, by = 0;
      const rx = C.rx - A.rx, ry = C.ry - A.ry, rl = hyp(rx, ry) || 1;
      const cost = (nx, ny) => {
        const need = partWant(A, C, 0, 0, nx, ny, full, ex, ey);
        return need + Math.max(0, need - ca - cc) * 3 - K.home * 0.5 * clamp((A.mx - C.mx) * nx + (A.my - C.my) * ny, -scale, scale) - (0.08 * scale * (rx * nx + ry * ny)) / rl;
      };
      for (let q = 0; q < DIRS; q++) { const c = cost(DX[q], DY[q]); if (c < best) { best = c; bx = DX[q]; by = DY[q]; } }
      if (!was) { Q.nx = bx; Q.ny = by; }
      else if (cost(Q.nx, Q.ny) > best + K.turn * scale) {
        const ang = Math.atan2(Q.nx * by - Q.ny * bx, Q.nx * bx + Q.ny * by), lim = 6 * dt;
        if (Math.abs(ang) <= lim || (Math.abs(ang) > 1.8 && d > full)) { Q.nx = bx; Q.ny = by; }
        else if (Math.abs(ang) <= 1.8) {
          const a = ang < 0 ? -lim : lim, c = Math.cos(a), s = Math.sin(a), x = Q.nx;
          Q.nx = x * c - Q.ny * s; Q.ny = x * s + Q.ny * c;
        }
      }
      const need = partWant(A, C, sx, sy, Q.nx, Q.ny, Q.R, ex, ey);
      if (need < 1e-3) continue;
      const fa = Math.max(0, ca + A.px * Q.nx + A.py * Q.ny), fc = Math.max(0, cc - C.px * Q.nx - C.py * Q.ny);
      const m = Math.min(need, fa + fc);
      if (m <= 1e-4) continue;
      const wa = 0.2 * scale + Math.max(0, A.mx * Q.nx + A.my * Q.ny), wc = 0.2 * scale + Math.max(0, -(C.mx * Q.nx + C.my * Q.ny));
      const da = clamp((m * wa) / (wa + wc), Math.max(0, m - fc), Math.min(m, fa)), dc = m - da;
      A.px -= Q.nx * da; A.py -= Q.ny * da; C.px += Q.nx * dc; C.py += Q.ny * dc;
      limit(A, cap); limit(C, cap);
    }
  }

  // ---- Neighbours.
  // Two groups that come near each other, now or in the next moments, are
  // moved off one another as wholes. The way out is the cheapest of many
  // tried: least overlap on the way there and once there, least moved,
  // never straight through a body, and not into anyone else.

  // How far H's unit may stand off along (nx, ny).
  function reach(H, nx, ny) {
    const K = HELD;
    if (H.kind === BLOCK) return Math.min(K.trimMost * scale, K.most * scale + Math.max(0, -(H.mx * nx + H.my * ny)) * K.trim);
    return H.cap;
  }
  function weight(H, O, t) {
    if (H.kind === BLOCK) return O.kind === BLOCK ? 0.2 + t : HELD.share + t;
    return (1 - HELD.share) * H.give;
  }
  const movable = (G) => G.kind === BLOCK || (G.kind === FREE && G.men[0].cap > 0);
  const mostOf = (G) => (G.kind === BLOCK ? HELD.trimMost * scale : G.kind === FREE ? G.men[0].cap : 0);

  const links = [], meets = [], kept = [];
  let nl = 0, nm = 0, deepK = 3, penK = 4;
  const AT = [0, 0.25, 0.55, 1], RR = new Float64Array(4).fill(1), WW = new Float64Array(4).fill(1), TT = new Float64Array(4);
  const L0 = { ux: 0, uy: 0, vx: 0, vy: 0 };

  function gather(s, t) {
    const K = HELD, far = 3.2 * scale, most = K.swayFar * scale, top = K.far * scale;
    nl = nm = 0; deepK = K.deep; penK = K.pen;
    for (let i = 1; i < 4; i++) { TT[i] = K.ahead * AT[i]; RR[i] = 1 - (1 - K.lead) * AT[i]; WW[i] = 1 - (1 - K.trust) * AT[i]; }
    let nk = 0;
    for (let i = 0; i < n; i++) if (men[i].kind === BLOCK || men[i].kind === PILE) kept[nk++] = i;
    for (let i = 0, q0 = 0; i < n && q0 < nk; i++) {
      const A0 = men[i], ka = A0.kind, own = kept[q0] === i;
      if (own) q0++;
      for (let j = own ? i + 1 : q0, end = own ? n : nk; j < end; j++) {
        const C0 = men[own ? j : kept[j]], kc = C0.kind;
        const rx = C0.cx - A0.cx, ry = C0.cy - A0.cy;
        if (rx > far || rx < -far || ry > far || ry < -far) continue;
        const blocky = ka === BLOCK || kc === BLOCK;
        if (A0.G === C0.G || (ka >= PILE && kc >= PILE)) continue;
        if ((A0.lens || C0.lens) && !blocky) continue;
        const free = ka === FREE || kc === FREE;
        if (free && (!K.sweeps || (!blocky && !K.piles))) continue;
        const key = keyOf(A0, C0), Q = bonds.get(key);
        if (Q && (Q.tick === tick || (Q.going && clock - Q.seen < K.linger))) continue;
        if (meshA !== null && ((A0.id === meshA && C0.id === meshB) || (A0.id === meshB && C0.id === meshA))) continue;
        if (!dead && (held.has(key) || unrecorded(A0, C0, s, t))) continue;
        if (free) mine.set(key, tick);
        let R = K.gap + K.bulk * (A0.big + C0.big) + (dead ? K.loose : 0);
        if (A0.lens || C0.lens) R = K.lens;
        else if (!dead && A0.side !== C0.side && (A0.ball || C0.ball)) R *= K.chase;
        R *= (A0.k + C0.k) / 2;
        const flip = A0.G.key > C0.G.key, A = flip ? C0 : A0, C = flip ? A0 : C0;
        const wx = C.vx - A.vx, wy = C.vy - A.vy, sx = (C.sx - A.sx) * K.sway, sy = (C.sy - A.sy) * K.sway;
        const dx = C.cx - A.cx, dy = C.cy - A.cy, span = R + A.half + C.half;
        const go = Math.min(top, hyp(wx + sx, wy + sy) * K.ahead);
        const all2 = span + go + 1.1 * scale;
        if (dx * dx + dy * dy > all2 * all2) continue;
        const L = links[nl] || (links[nl] = makeLink());
        nl++; L.A = A; L.C = C; L.R = R; L.span = span * span; L.dx = dx; L.dy = dy; L.key = key;
        L.wx = A.ax - C.ax; L.wy = A.ay - C.ay; L.wz = A.az - C.az;
        L.ux = A.ux; L.uy = A.uy; L.uz = A.uz; L.vx = C.ux; L.vy = C.uy; L.vz = C.uz;
        L.a = A.ux * A.ux + A.uy * A.uy + A.uz * A.uz; L.b = A.ux * C.ux + A.uy * C.uy + A.uz * C.uz; L.c = C.ux * C.ux + C.uy * C.uy + C.uz * C.uz;
        L.den = L.a * L.c - L.b * L.b;
        const sl = hyp(sx, sy), f = L.f;
        for (let q = 1; q < 4; q++) {
          const h = TT[q], ks = sl * h > most ? most / sl : h;
          let fx = wx * h + sx * ks, fy = wy * h + sy * ks;
          const l = hyp(fx, fy);
          if (l > top) { fx *= top / l; fy *= top / l; }
          f[q * 2] = fx; f[q * 2 + 1] = fy;
        }
        L.moving = go > 0.03 * scale;
        // The nearest their middles come.
        const fl = f[6] * f[6] + f[7] * f[7], u = fl > 1e-9 ? clamp(-(dx * f[6] + dy * f[7]) / fl, 0, 1) : 0;
        L.room = hyp(dx + f[6] * u, dy + f[7] * u) - span;
        // A runner about to pass a block.
        L.pass = 0;
        if (free && blocky && !dead && K.pass > 0) {
          const H = A.kind === FREE ? A : C, g = A.kind === FREE ? -1 : 1, w2 = wx * wx + wy * wy;
          const sp = Math.min(hyp(H.vx, H.vy), Math.sqrt(w2)) / scale;
          const O = g < 0 ? C : A;
          if (sp > K.passFrom && O.since >= K.passAge && (g * (H.vx * wx + H.vy * wy)) / (hyp(H.vx, H.vy) * Math.sqrt(w2)) > K.passAlong) {
            const h0 = clamp(-(dx * wx + dy * wy) / w2, 0, 0.4) * 0.5 * K.bend * g, qx = wx + H.bx * h0, qy = wy + H.by * h0, rr = qx * qx + qy * qy;
            const h = rr > 1 ? -(dx * qx + dy * qy) / rr : 0;
            if (h > 0 && h < K.passAhead * 1.5) {
              L.h = h; L.rx = qx; L.ry = qy; L.rr = rr;
              L.pass = clamp((sp - K.passFrom) / (K.passFull - K.passFrom), 0, 1) * clamp(3 - (2 * h) / K.passAhead, 0, 1)
                * clamp((h * Math.sqrt(rr)) / scale / K.passNear - 1, 0, 1);
            }
          }
        }
        let E = null;
        for (let q = 0; q < nm; q++) if (meets[q].U === A.G && meets[q].V === C.G) { E = meets[q]; break; }
        if (!E) {
          E = meets[nm] || (meets[nm] = makeMeet());
          nm++; E.U = A.G; E.V = C.G; E.n = E.nn = 0; E.live = false; E.low = 0; E.worst = L; E.W = null; E.fresh = false;
        }
        E.links[E.n++] = L; L.E = E;
      }
    }
  }

  // Gap between the two trunks of L with C moved (sx, sy); 9 when well clear.
  function gapAt(L, sx, sy) {
    const x = L.dx + sx, y = L.dy + sy;
    if (x * x + y * y > L.span) return 9;
    const ux = L.ux, uy = L.uy, uz = L.uz, vx = L.vx, vy = L.vy, vz = L.vz;
    const wx = L.wx - sx, wy = L.wy - sy, wz = L.wz, a = L.a, b = L.b, c = L.c;
    const d = ux * wx + uy * wy + uz * wz, e = vx * wx + vy * wy + vz * wz;
    let s = L.den > 1e-7 ? (b * e - c * d) / L.den : 0;
    s = s < 0 ? 0 : s > 1 ? 1 : s;
    let t = c > 1e-9 ? (b * s + e) / c : 0;
    if (t < 0) { t = 0; s = a > 1e-9 ? -d / a : 0; s = s < 0 ? 0 : s > 1 ? 1 : s; } else if (t > 1) { t = 1; s = a > 1e-9 ? (b - d) / a : 0; s = s < 0 ? 0 : s > 1 ? 1 : s; }
    const gx = (D3[0] = vx * t - ux * s - wx), gy = (D3[1] = vy * t - uy * s - wy), gz = (D3[2] = vz * t - uz * s - wz);
    return Math.sqrt(gx * gx + gy * gy + gz * gz);
  }
  function bite(L, sx, sy, q) {
    const R = L.R * RR[q], d = gapAt(L, sx + L.f[q * 2], sy + L.f[q * 2 + 1]);
    if (d >= R) return 0;
    const p = R - d;
    return (p + (deepK * p * p) / R) * WW[q];
  }
  // The overlap where the two pass each other, whenever that comes.
  function passing(L, sx, sy) {
    const h = clamp(-((L.dx + sx) * L.rx + (L.dy + sy) * L.ry) / L.rr, 0, HELD.passAhead * 2);
    const R = L.R * 0.95, e = (0.5 * R) / Math.sqrt(L.rr);
    let worst = 0;
    for (let i = -1; i <= 1; i++) {
      const q = h + i * e;
      if (q < 0) continue;
      const d = gapAt(L, sx + L.rx * q, sy + L.ry * q);
      if (d < R && R - d > worst) worst = R - d;
    }
    return (worst + (deepK * worst * worst) / R) * L.pass * HELD.pass;
  }
  function still(L, sx, sy) {
    let c = bite(L, sx, sy, 0);
    if (L.moving) c += bite(L, sx, sy, 1) + bite(L, sx, sy, 2) + bite(L, sx, sy, 3);
    return c;
  }
  function gcap(G, E, nx, ny) {
    if (G.kind === FREE) return G.men[0].cap;
    let c = 0;
    for (let i = 0; i < E.n; i++) {
      const L = E.links[i], r = reach(G === E.U ? L.A : L.C, nx, ny);
      if (r > c) c = r;
    }
    return c;
  }
  // How far each group may go and how the move is shared, by direction.
  function table(E) {
    const A = E.worst.A, C = E.worst.C;
    for (let q = 0; q < 16; q++) {
      const nx = QX[q], ny = QY[q];
      const ca = (E.ca[q] = E.cu ? gcap(E.U, E, -nx, -ny) : 0), cc = (E.cc[q] = E.cv ? gcap(E.V, E, nx, ny) : 0);
      const ga = ca > 0 ? weight(A, C, Math.max(0, A.mx * nx + A.my * ny) / scale) : 0;
      const gc = cc > 0 ? weight(C, A, Math.max(0, -(C.mx * nx + C.my * ny)) / scale) : 0;
      E.sa[q] = ga / (ga + gc || 1);
    }
    E.bu = hyp(E.bux, E.buy); E.bv = hyp(E.bvx, E.bvy);
  }
  // Shares the offset (sx, sy) of V against U out between the two.
  function lay(E, sx, sy) {
    L0.ux = E.bux; L0.uy = E.buy; L0.vx = E.bvx; L0.vy = E.bvy;
    const dx = sx - (E.bvx - E.bux), dy = sy - (E.bvy - E.buy), d = hyp(dx, dy);
    if (d < 1e-6) return;
    const nx = dx / d, ny = dy / d;
    let q = (Math.atan2(ny, nx) * 8) / Math.PI;
    if (q < 0) q += 16;
    const q0 = Math.floor(q) & 15, q1 = (q0 + 1) & 15, w = q - Math.floor(q);
    const ca = E.ca[q0] + (E.ca[q1] - E.ca[q0]) * w, cc = E.cc[q0] + (E.cc[q1] - E.cc[q0]) * w;
    const fa = ca > 0 ? Math.max(0, ca + E.bux * nx + E.buy * ny) : 0, fc = cc > 0 ? Math.max(0, cc - E.bvx * nx - E.bvy * ny) : 0;
    const m = Math.min(d, fa + fc);
    if (m <= 1e-6) return;
    const da = clamp(m * (E.sa[q0] + (E.sa[q1] - E.sa[q0]) * w), Math.max(0, m - fc), Math.min(m, fa)), dc = m - da;
    if (da > 0) {
      L0.ux -= nx * da; L0.uy -= ny * da;
      if (E.bu > 0) { const l = hyp(L0.ux, L0.uy), lim = Math.max(ca, E.bu); if (l > lim) { L0.ux *= lim / l; L0.uy *= lim / l; } }
    }
    if (dc > 0) {
      L0.vx += nx * dc; L0.vy += ny * dc;
      if (E.bv > 0) { const l = hyp(L0.vx, L0.vy), lim = Math.max(cc, E.bv); if (l > lim) { L0.vx *= lim / l; L0.vy *= lim / l; } }
    }
  }
  function score(E, sx, sy, stop) {
    const K = HELD;
    lay(E, sx, sy);
    const ux = L0.ux, uy = L0.uy, vx = L0.vx, vy = L0.vy, rx = vx - ux, ry = vy - uy;
    const tx = rx - E.cx, ty = ry - E.cy, tl = hyp(tx, ty), lu = hyp(ux, uy), lv = hyp(vx, vy);
    let c = K.effort * (lu + lv + (lu * lu + lv * lv) / scale);
    if (!E.fresh) c += K.travel * (tl + 0.5 * hyp(rx - E.px, ry - E.py));
    if (E.pass > 0) {
      // Holding him back only puts the meeting off.
      const lag = -(rx * E.fx + ry * E.fy);
      if (lag > 0) c += K.lag * E.pass * (lag + (2 * lag * lag) / scale);
      const lat = (ry * E.fx - rx * E.fy) * E.side;
      if (lat < 0) c -= K.wrong * E.pass * lat;
    }
    if (c >= stop) return c;
    const v = E.fresh ? 1e9 : (K.pace * scale) / (tl || 1);
    const r1 = Math.min(1, v * TT[1]), r2 = Math.min(1, v * TT[2]), r3 = Math.min(1, v * TT[3]);
    const crosses = !E.fresh && tl > 0.06 * scale && K.cross > 0;
    for (let i = 0; i < E.n; i++) {
      const L = E.links[i];
      if (L.room > E.span) continue;
      let p = bite(L, rx, ry, 0);
      if (L.moving || r3 < 1 || r1 < 1) {
        p += bite(L, E.cx + tx * r1, E.cy + ty * r1, 1) + bite(L, E.cx + tx * r2, E.cy + ty * r2, 2) + bite(L, E.cx + tx * r3, E.cy + ty * r3, 3);
        if (K.settle > 0) p += K.settle * (r1 < 1 ? bite(L, rx, ry, 1) + bite(L, rx, ry, 2) + bite(L, rx, ry, 3) : p - bite(L, rx, ry, 0));
      } else p *= E.flat;
      if (L.pass > 0) p += passing(L, rx, ry);
      c += penK * p;
      if (crosses) {
        // Never straight through him.
        const R = L.R * 0.75, a = L.c0 < R ? L.c0 : R;
        if (a > 0.02 * scale) {
          const b = gapAt(L, rx, ry), floor = a < b ? a : b;
          for (let j = 1; j <= 3; j++) {
            const u = j / 4, d = gapAt(L, E.cx + tx * u + L.f[2] * u, E.cy + ty * u + L.f[3] * u);
            if (d < floor) c += (K.cross * (floor - d)) / 2;
          }
        }
      }
      if (c >= stop) return c;
    }
    for (let i = 0; i < E.nn; i++) {
      const L = E.near[i], GA = L.A.G, GC = L.C.G;
      const ax = GA === E.U ? ux : GA === E.V ? vx : GA.gx, ay = GA === E.U ? uy : GA === E.V ? vy : GA.gy;
      const cx = GC === E.U ? ux : GC === E.V ? vx : GC.gx, cy = GC === E.U ? uy : GC === E.V ? vy : GC.gy;
      c += penK * K.crowd * (bite(L, cx - ax, cy - ay, 0) + bite(L, cx - ax, cy - ay, 2));
      if (c >= stop) return c;
    }
    return c;
  }
  function tryAt(E, x, y) {
    const c = score(E, x, y, E.best);
    if (c < E.best - 1e-6) { E.best = c; E.bx = x; E.by = y; }
  }
  function refine(E, st, steps) {
    for (let k = 0; k < steps; k++, st /= 2) {
      const x = E.bx, y = E.by;
      for (let q = (k & 1) * 2; q < 16; q += 4) tryAt(E, x + QX[q] * st, y + QY[q] * st);
    }
  }
  function plan() {
    const K = HELD;
    for (let i = 0; i < nu; i++) units[i].busy = 0;
    for (let j = 0; j < nm; j++) {
      const E = meets[j], U = E.U, V = E.V;
      E.cu = movable(U); E.cv = movable(V);
      if (!E.cu && !E.cv) continue;
      E.cx = V.ox - U.ox; E.cy = V.oy - U.oy; E.px = V.gx - U.gx; E.py = V.gy - U.gy;
      const off = Math.max(hyp(E.cx, E.cy), hyp(E.px, E.py));
      for (let i = 0; i < E.n; i++) {
        const L = E.links[i];
        if (L.A.fresh || L.C.fresh) E.fresh = true;
        if (L.room > off) continue;
        let d = still(L, 0, 0);
        if (off > 0) {
          d += still(L, E.px, E.py) + bite(L, E.cx, E.cy, 0) + bite(L, E.cx / 2, E.cy / 2, 0);
          if (L.moving) d += bite(L, E.cx / 2, E.cy / 2, 2);
        }
        if (d > E.low) { E.low = d; E.worst = L; }
      }
      E.live = E.low > 0;
      if (!E.live) continue;
      U.busy++; V.busy++;
      if (!E.fresh) for (let i = 0; i < E.n; i++) {
        const W = ways.get(E.links[i].key);
        if (W && clock - W.at < 0.2 && (!E.W || W.at > E.W.at)) E.W = W;
      }
    }
    let budget = K.budget;
    for (let j = 0; j < nm; j++) {
      const E = meets[j];
      if (!E.live) continue;
      const U = E.U, V = E.V;
      E.px = V.gx - U.gx; E.py = V.gy - U.gy;
      const ku = !E.cu || U.busy > 1, kv = !E.cv || V.busy > 1;
      E.bux = ku ? U.gx : 0; E.buy = ku ? U.gy : 0; E.bvx = kv ? V.gx : 0; E.bvy = kv ? V.gy : 0;
      const bx = E.bvx - E.bux, by = E.bvy - E.buy;
      const R0 = Math.min(mostOf(U) + mostOf(V), 1.1 * scale);
      E.span = R0 + Math.max(hyp(bx, by), hyp(E.cx, E.cy), hyp(E.px, E.py));
      E.flat = 1 + (1 + K.settle) * (WW[1] + WW[2] + WW[3]);
      table(E);
      // The first man of the block in his way settles the side.
      let P = E.worst;
      if (K.pass > 0) for (let i = 0; i < E.n; i++) {
        const L = E.links[i];
        if (L.pass > 0 && L.room < 0 && (P.pass <= 0 || L.h < P.h)) P = L;
      }
      E.pass = P.pass;
      if (E.pass > 0) {
        const w = Math.sqrt(P.rr); E.fx = P.rx / w; E.fy = P.ry / w;
        E.side = clamp(((P.C.ry - P.A.ry) * E.fx - (P.C.rx - P.A.rx) * E.fy) / (0.4 * scale), -1, 1);
      }
      for (let i = 0; i < E.n; i++) E.links[i].c0 = gapAt(E.links[i], E.cx, E.cy);
      if (K.crowd > 0) for (let i = 0; i < nl; i++) {
        const L = links[i];
        if (L.E === E || L.room > 0.9 * scale) continue;
        const GA = L.A.G, GC = L.C.G;
        if ((E.cu && (GA === U || GC === U)) || (E.cv && (GA === V || GC === V))) E.near[E.nn++] = L;
      }
      E.bx = E.px; E.by = E.py; E.best = score(E, E.px, E.py, Infinity);
      const W = E.W;
      const full = !W || (clock - W.full >= K.every - 1e-6 && (budget > 0 || clock - W.full > 3 * K.every));
      if (W) refine(E, R0 / 10, 2);
      if (full) {
        budget--;
        const kx = E.bx, ky = E.by, kept = E.best;
        if (W) E.best -= K.stay * scale;
        tryAt(E, bx, by);
        tryAt(E, E.cx, E.cy);
        if (E.pass > 0) for (let r = 1; r <= 4; r++) {
          const l = (R0 * r) / 4;
          tryAt(E, bx - E.fy * l, by + E.fx * l);
          tryAt(E, bx + E.fy * l, by - E.fx * l);
        }
        for (let r = 1; r <= 4; r++) {
          const l = (R0 * r) / 4;
          for (let q = r & 1; q < 16; q += 2) tryAt(E, bx + QX[q] * l, by + QY[q] * l);
        }
        if (W && E.bx === kx && E.by === ky) E.best = kept;
        else refine(E, R0 / 6, 3);
      }
      lay(E, E.bx, E.by);
      if (E.cu) { U.gx = L0.ux; U.gy = L0.uy; }
      if (E.cv) { V.gx = L0.vx; V.gy = L0.vy; }
      const at = full ? clock : W.full;
      for (let i = 0; i < E.n; i++) {
        const key = E.links[i].key;
        let w = ways.get(key);
        if (!w) ways.set(key, (w = { at: 0, full: 0 }));
        w.at = clock; w.full = at;
      }
    }
    // What the whole block could not give, one man of it gives a little of.
    if (K.slack > 0) for (let i = 0; i < nl; i++) {
      const L = links[i];
      if (!L.E.live) continue;
      const A = L.A, C = L.C, R = L.R * 0.95;
      const d = gapAt(L, C.G.gx - A.G.gx + C.px - C.qx - A.px + A.qx, C.G.gy - A.G.gy + C.py - C.qy - A.py + A.qy);
      if (d >= R) continue;
      const l = hyp(D3[0], D3[1]);
      if (l < 1e-3) continue;
      const left = Math.min(R - d, 2 * K.slack * scale) / 2, x = (D3[0] / l) * left, y = (D3[1] / l) * left;
      give(A, -x, -y); give(C, x, y);
    }
  }
  function give(H, x, y) {
    if (H.kind !== BLOCK) return;
    H.px += x; H.py += y;
    limit(H, (H.gone ? HELD.split : HELD.slack) * scale);
  }

  // The speed that takes an offset toward its goal, left in F.
  function aim(x, y, gx, gy, dt, hard, free) {
    const K = HELD, ex = gx - x, ey = gy - y, e = hyp(ex, ey);
    if (e < 1e-6) { F.vx = F.vy = 0; return; }
    const top = (hard ? K.rush : free || hyp(gx, gy) > hyp(x, y) - 0.02 * scale ? K.out : Math.max(K.back * 1.5, K.out * 0.5)) * scale;
    const v = Math.min(e * K.gain * (hard ? 1.3 : 1), e / dt, top, Math.sqrt(1.5 * (hard ? K.grip : K.accel) * scale * e));
    F.vx = (ex / e) * v; F.vy = (ey / e) * v;
  }
  const open = (G, H, nx, ny) => hyp(G.ox, G.oy) < reach(H, nx, ny) + 0.03 * scale || G.ox * nx + G.oy * ny < 0;
  // Bends the way to a goal round any body in it, and hurries out of one.
  function steer(dt) {
    const K = HELD, soon = Math.max(dt, 0.06);
    for (let it = 0; it < 2; it++) for (let i = 0; i < nl; i++) {
      const L = links[i];
      if (!L.E.live) continue;
      const A = L.A, C = L.C, U = A.G, V = C.G, R = L.R * K.firm;
      const wx = V.tx - U.tx, wy = V.ty - U.ty, k = L.moving ? (soon * 0.5) / TT[1] : 0;
      const d = gapAt(L, C.ox - A.ox + wx * soon + L.f[2] * k, C.oy - A.oy + wy * soon + L.f[3] * k);
      if (d >= R) continue;
      const l = hyp(D3[0], D3[1]);
      if (l < 0.03 * scale) continue;
      const nx = D3[0] / l, ny = D3[1] / l, into = wx * nx + wy * ny;
      let add = into < 0 ? -into : 0;
      if (K.push > 0) add = Math.max(add, Math.min((R - d) / soon, K.rush * scale) * K.push);
      if (add <= 0) continue;
      const mu = L.E.cu && open(U, A, -nx, -ny) ? hyp(U.tx, U.ty) + 0.2 : 0, mv = L.E.cv && open(V, C, nx, ny) ? hyp(V.tx, V.ty) + 0.2 : 0;
      if (mu + mv <= 0) continue;
      const sa = mu / (mu + mv);
      U.tx -= nx * add * sa; U.ty -= ny * add * sa; V.tx += nx * add * (1 - sa); V.ty += ny * add * (1 - sa);
    }
  }
  function follow(x, y, vx, vy, gx, gy, tx, ty, dt, hard, acc) {
    const K = HELD, sp = hyp(tx, ty), top = (hard ? K.rush : K.out) * scale;
    if (sp > top) { tx *= top / sp; ty *= top / sp; }
    let ax = tx - vx, ay = ty - vy;
    const a = hyp(ax, ay), most = (hard ? K.grip : K.accel) * scale * dt * acc;
    if (a > most) { ax *= most / a; ay *= most / a; }
    F.vx = vx + ax; F.vy = vy + ay; F.x = x + F.vx * dt; F.y = y + F.vy * dt;
    if (!gx && !gy && !hard && hyp(F.x, F.y) < 3e-3 && hyp(F.vx, F.vy) < 0.3 * scale) F.x = F.y = F.vx = F.vy = 0;
  }
  const drift = (l, rate, dt) => { const q = Math.max(0, l - Math.min(rate, l * 5 + 0.15 * scale) * dt) / l; return l * q < 1e-3 ? 0 : q; };

  return {
    reset,
    // `list`: the first `count` men of solid-drawn.js. `me`, `at`: whose
    // eyes the picture is seen from, and where.
    keep(list, count, v, t, dt, cut, sc, ma, mb, me, at) {
      const s = v.state, K = HELD;
      if (!K.on || s.phase === "presnap") { if (on) reset(); return; }
      if (cut) reset();
      if (all.size > 200) { all.clear(); reset(); }
      on = true; tick++; clock += dt; ease = 1 - Math.exp(-dt / 0.04); busy = false; scale = sc; dead = s.phase === "dead"; meshA = ma; meshB = mb;
      n = 0;
      for (let i = 0; i < count; i++) { const M = list[i]; M.hx = M.hy = 0; if (M.eyes) continue;
        const H = (men[n++] = read(M, s, dt));
        if (!busy) busy = H.kind === BLOCK || H.kind === PILE || H.mate != null || !!(H.gx || H.gy || H.ox || H.oy || H.wx || H.wy || H.px || H.py || H.qx || H.qy || H.qwx || H.qwy);
      }
      const E = lens(s, me, at);
      if (E) men[n++] = E;
      if (!busy && bonds.size === 0 && (cut || dt > 0)) {
        // Nobody held and nobody moved.
        records(s, t); nl = nm = nu = 0;
        if (mine.size) mine.clear();
      } else if (cut || dt > 0) {
        records(s, t);
        group(s, t);
        const rate = K.back * scale * (dead ? 0.6 : 1);
        for (let i = 0; i < nu; i++) {
          const U = units[i], l = hyp(U.gx, U.gy);
          if (l > 0) { const q = drift(l, U.kind >= PILE ? rate * 1.6 : rate, dt); U.gx *= q; U.gy *= q; }
        }
        for (let i = 0; i < n; i++) {
          const H = men[i], l = hyp(H.px, H.py);
          if (l > 0) { const q = drift(l, rate, dt); H.px *= q; H.py *= q; }
        }
        part(dt);
        // Neighbours are judged with each man where the rest puts him.
        for (let i = 0; i < n; i++) {
          const H = men[i], M = H.M;
          if (!M) continue;
          let x = H.qx + M.ox, y = H.qy + M.oy;
          // What a man brought into a tackle with him stays his own.
          if (H.kind === PILE) { x += H.ox; y += H.oy; }
          H.ax += x; H.ay += y; H.cx += x; H.cy += y;
        }
        gather(s, t);
        plan();
        for (let j = 0; j < nm; j++) {
          const M2 = meets[j];
          if (!M2.live) continue;
          for (let i = 0; i < M2.n; i++) {
            const L = M2.links[i];
            if (gapAt(L, M2.cx + L.f[2] * 0.5, M2.cy + L.f[3] * 0.5) < L.R * K.firm) { M2.U.hard = M2.V.hard = true; break; }
          }
        }
        for (let i = 0; i < nu; i++) {
          const U = units[i];
          if (!U.busy || cut) U.hard = false;
          aim(U.ox, U.oy, U.gx, U.gy, dt || 1, U.hard, U.busy > 0); U.tx = F.vx; U.ty = F.vy;
        }
        if (!cut) steer(dt);
        for (let i = 0; i < nu; i++) {
          const U = units[i];
          for (let j = 0; j < U.n; j++) {
            const H = U.men[j];
            if (H.lens) continue;
            H.gx = U.gx; H.gy = U.gy;
            if (H.fresh) { H.ox = H.gx; H.oy = H.gy; H.qx = H.px; H.qy = H.py; continue; }
            if (H.gx || H.gy || H.ox || H.oy || H.wx || H.wy || U.tx || U.ty) {
              let tx = U.tx, ty = U.ty;
              if (U.n > 1) {
                // Whoever came in from elsewhere eases into the block's motion.
                tx += (U.ox - H.ox) * 8; ty += (U.oy - H.oy) * 8;
              }
              follow(H.ox, H.oy, H.wx, H.wy, H.gx, H.gy, tx, ty, dt, U.hard, (H.qwx || H.qwy ? 0.75 : 1) * (H.kind !== PILE && (H.since < K.calmFor || H.jolt > K.jolt) ? K.calm : 1)); H.ox = F.x; H.oy = F.y; H.wx = F.vx; H.wy = F.vy;
            }
            if (H.px || H.py || H.qx || H.qy || H.qwx || H.qwy) {
              aim(H.qx, H.qy, H.px, H.py, dt, false, false);
              follow(H.qx, H.qy, H.qwx, H.qwy, H.px, H.py, F.vx, F.vy, dt, false, H.wx || H.wy ? 0.4 : 1); H.qx = F.x; H.qy = F.y; H.qwx = F.vx; H.qwy = F.vy;
            }
          }
        }
        if (tick % 120 === 0) {
          for (const [k, Q] of bonds) if (clock - Q.seen > 2) bonds.delete(k);
          for (const [k, W] of ways) if (clock - W.at > 1) ways.delete(k);
          for (const [k, w] of mine) if (w !== tick) mine.delete(k);
        }
      } else for (const [k, w] of mine) if (w === tick - 1) mine.set(k, tick);
      for (let i = 0; i < n; i++) {
        const H = men[i], M = H.M, x = H.ox + H.qx, y = H.oy + H.qy;
        if (!M || (!x && !y)) continue;
        M.hx = x; M.hy = y;
        M.ax += x; M.ay += y; M.cx += x; M.cy += y;
      }
    },
    // Whether a tie the pass after this would honour no longer holds.
    loose(a, b) {
      if (!on) return false;
      const A = manAt(a), C = manAt(b);
      if (!A || !C) return false;
      const Q = bonds.get(keyOf(A, C));
      return !!Q && clock - Q.seen < 0.1 && Q.going && !Q.over && Q.mix < 0.5;
    },
    // The share of spacing kept between two men only a reach of the hands ties.
    touch(a, b, s, t) {
      if (!on || !(HELD.touch > 0)) return 0;
      const A = manAt(a), C = manAt(b);
      if (!A || !C || A.kind === PILE || C.kind === PILE) return 0;
      const key = keyOf(A, C);
      if (held.has(key) || unrecorded(A, C, s, t)) return 0;
      const Q = bonds.get(key);
      if (Q && clock - Q.seen < 0.1) return 0;
      return HELD.touch;
    },
    // The share kept between two men handled here.
    rest(a, b) {
      if (!on || HELD.rest === 1 || (!mine.size && !bonds.size)) return 1;
      const A = manAt(a), C = manAt(b);
      if (!A || !C) return 1;
      const key = keyOf(A, C);
      if (mine.get(key) === tick) return HELD.rest;
      const Q = bonds.get(key);
      return Q && Q.going && clock - Q.seen < HELD.linger && (A.kind < PILE || C.kind < PILE) ? HELD.rest : 1;
    },
    of(id) { const H = on ? manAt(id) : undefined; return H ? [H.ox + H.qx, H.oy + H.qy] : null; },
  };
}
