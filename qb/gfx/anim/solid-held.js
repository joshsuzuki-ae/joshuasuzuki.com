// Room for men held in a block or a tackle, on a snap whose bodies are
// solid in the simulation. It runs on the finished poses just ahead of
// the spacing of free men (solid-drawn.js), which then sees where these
// bodies have been put.
//
// A block drawn into a neighbouring block, a tackle or a man running past
// is shifted whole, so the hands on it stay where they hold. Whoever is
// drawn further off his own spot toward the other gives more. A free man
// about to be swept through steps across the way they close. The two men
// of one block keep apart once they let go, in play and after the whistle.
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
  ahead: 0.18, // seconds ahead a closing pair is judged
  far: 0.8, // and the furthest ahead that looks
  sway: 0.8, // share of a held pose's own motion carried ahead
  lead: 0.75, // share of the spacing asked for at the end of the look ahead
  aside: 0.6, // how far a fast closing pair is parted across its path
  home: 0.3, // pull of the roots' own sides on the way out
  turn: 10, // radians a second the way out may swing
  share: 0.35, // share of the room a block gives a free man
  gain: 24, // how quickly the offset closes on what is wanted, per second
  out: 4, // yards a second out at most
  back: 1.2, // and back
  accel: 65, // yards a second each second
  firm: 0.85, // share of the spacing held more firmly
  rush: 6, // yards a second that firmer hold may reach
  grip: 100, // and its acceleration
  rise: 2.2, // yards a second the spacing grows once two men let go
  touch: 0.8, // share of spacing kept where hands reach out with no block behind them
  lens: 0.5, // yards a block keeps off the camera inside the quarterback
  sweeps: 1, // 1: free men are sent round here; 2: only the block gives here; 0: neither
  piles: 1, // whether free men beside a tackle are handled here too
  rest: 0, // share of its spacing the pass after this keeps between men handled here
  passes: 4,
};

const HIP = B.pelvis * 3, NECK = B.neck_01 * 3;
const FREE = 0, BLOCK = 1, PILE = 2, FIXED = 3;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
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
  lx: 0, ly: 0, mx: 0, my: 0, vx: 0, vy: 0, sx: 0, sy: 0, ex: 0, ey: 0,
  mix: 0, top: 0, fall: 0, going: false, mate: null, with: null, U: null, cap: 0, give: 1, gone: false,
  gx: 0, gy: 0, ox: 0, oy: 0, wx: 0, wy: 0,
  px: 0, py: 0, qx: 0, qy: 0, qwx: 0, qwy: 0,
  fresh: false, lens: false, soon: false, side: "", ball: false, down: false,
});
const makeUnit = () => ({ men: [], n: 0, gx: 0, gy: 0, ox: 0, oy: 0, tx: 0, ty: 0, kind: FREE, hard: false });
const makePair = () => ({ A: null, C: null, tick: -9, nx: 0, ny: 0, R: 0, live: false, side: 0, ca: 0, cc: 0, sa: 0.5, h: 0, ex: 0, ey: 0, lead: 0, mine: false, half: false });
// What is remembered of two men who blocked each other.
const makeBond = () => ({ A: null, C: null, tick: -9, going: false, seen: -9, R: 0, nx: 0, ny: 0, live: false, mix: 0, over: false });

export function createHeld() {
  const all = new Map(), bonds = new Map(), ended = new Map(), pairs = new Map(), held = new Set();
  const men = [], units = [], act = [];
  const eye = makeMan(250), F = { x: 0, y: 0, vx: 0, vy: 0 };
  eye.lens = true; eye.kind = FIXED;
  let tick = 0, clock = 0, n = 0, nu = 0, na = 0, scale = 1, dead = false, on = false, meshA = null, meshB = null;

  const manAt = (id) => { const H = id == null ? undefined : all.get(id); return H && H.tick === tick ? H : undefined; };
  const reset = () => { for (const H of all.values()) H.tick = -9; eye.tick = -9; bonds.clear(); pairs.clear(); held.clear(); ended.clear(); on = false; n = 0; };

  function unit(kind) {
    const U = units[nu] || (units[nu] = makeUnit());
    nu++; U.n = 0; U.gx = U.gy = U.ox = U.oy = U.tx = U.ty = 0; U.kind = kind; U.hard = false;
    return U;
  }
  function join(U, H) { U.men[U.n++] = H; H.U = U; }

  function read(M, s, dt) {
    let H = all.get(M.id);
    if (!H) all.set(M.id, (H = makeMan(all.size)));
    const m = M.m, g = m.fk.gp, f = m.frame, k = M.k, ck = M.c * k, sk = M.s * k, K = HELD, I = m.intent;
    const fresh = M.fresh || H.tick !== tick - 1;
    H.M = M; H.id = M.id; H.tick = tick; H.k = k; H.fresh = fresh; H.side = M.side; H.big = m.build === "lineman" ? 1 : 0;
    H.ax = f.x + g[HIP + 2] * ck - g[HIP] * sk + M.jx; H.ay = f.y + g[HIP + 2] * sk + g[HIP] * ck + M.jy; H.az = g[HIP + 1] * k;
    H.ux = (g[NECK + 2] - g[HIP + 2]) * ck - (g[NECK] - g[HIP]) * sk; H.uy = (g[NECK + 2] - g[HIP + 2]) * sk + (g[NECK] - g[HIP]) * ck; H.uz = (g[NECK + 1] - g[HIP + 1]) * k;
    H.cx = H.ax + H.ux / 2; H.cy = H.ay + H.uy / 2; H.rx = M.rx; H.ry = M.ry;
    const mx = H.cx - H.rx, my = H.cy - H.ry;
    if (fresh) {
      H.gx = H.gy = H.ox = H.oy = H.wx = H.wy = H.px = H.py = H.qx = H.qy = H.qwx = H.qwy = 0;
      H.top = H.fall = H.mix = 0; H.going = false; H.with = null;
      H.vx = I.vx || 0; H.vy = I.vy || 0; H.sx = H.sy = 0;
    } else if (dt > 1e-4) {
      // How his spot travels, and how his pose travels over it.
      const e = 1 - Math.exp(-dt / 0.04), top = 12 * scale, sway = 7 * scale;
      let vx = (H.rx - H.lx) / dt, vy = (H.ry - H.ly) / dt, sp = hyp(vx, vy);
      if (sp > top) { vx *= top / sp; vy *= top / sp; }
      H.vx += (vx - H.vx) * e; H.vy += (vy - H.vy) * e;
      vx = (mx - H.mx) / dt; vy = (my - H.my) / dt; sp = hyp(vx, vy);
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
      if (dt > 1e-4 && !fresh) H.fall += (clamp((H.mix - mix) / dt, 0, 10) - H.fall) * (1 - Math.exp(-dt / 0.04));
    } else { H.going = false; H.top = H.fall = 0; }
    H.mix = mix; H.mate = mate; H.U = null; H.gone = false;
    H.soon = !!T && !!m.over && T.kind === "anticipate" && T.role === "rush" && m.mix > 0.3;
    H.ball = M.ball;
    H.down = !!I.down || I.rising > 0 || M.low;
    H.give = 1;
    if (M.pile) { H.kind = PILE; H.cap = 0; }
    else if (posed && mix > 0.3) { H.kind = BLOCK; H.cap = K.most * scale; }
    else if (H.down || M.give <= 0.05) { H.kind = FIXED; H.cap = 0; }
    else {
      H.kind = FREE;
      H.cap = Math.min(M.lim, K.free * scale);
      if (!dead && M.ball) { H.cap = Math.min(H.cap, (M.qb && s.phase !== "yac" ? 0.15 : K.carry) * scale); H.give = 0.6; }
      if (H.soon) { H.cap *= 0.6; H.give *= 0.6; }
      H.give *= clamp(M.give * 1.5, 0.3, 1);
    }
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
        if (o.on !== r.on || o.by === r.by) continue;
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
      if (!H.gone || !(H.mix > 0.02)) continue;
      const u = H.going ? clamp((Math.max(H.fall, 1.5) * 0.3) / H.mix, 0, 1) : 0.3;
      H.ex = -H.mx * u; H.ey = -H.my * u;
    }
    for (let i = 0; i < n; i++) {
      const H = men[i];
      if (H.U) continue;
      const U = unit(H.kind);
      join(U, H);
      if (H.kind !== BLOCK) continue;
      // Everyone in the same block moves as one.
      for (let j = 0; j < U.n; j++) {
        const a = U.men[j];
        for (let q = 0; q < n; q++) {
          const c = men[q];
          if (!c.U && c.kind === BLOCK && (a.mate === c.id || c.mate === a.id)) join(U, c);
        }
      }
    }
    for (let i = 0; i < nu; i++) {
      const U = units[i];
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
      Q.live = between(A, C, 0, 0) < Q.R || d < Q.R || between(A, C, ex / 2, ey / 2) < Q.R * 0.92 || between(A, C, ex, ey) < Q.R * 0.85;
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
      else if (cost(Q.nx, Q.ny) > best + 0.15 * scale) {
        const ang = Math.atan2(Q.nx * by - Q.ny * bx, Q.nx * bx + Q.ny * by), lim = 6 * dt;
        if (Math.abs(ang) <= lim || (Math.abs(ang) > 1.8 && d > 0.3 * scale)) { Q.nx = bx; Q.ny = by; }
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

  function gather(s, t, dt) {
    const K = HELD, far = 3 * scale;
    na = 0;
    for (let i = 0; i < n; i++) {
      const A = men[i];
      for (let j = i + 1; j < n; j++) {
        const C = men[j], ka = A.kind, kc = C.kind;
        const blocky = ka === BLOCK || kc === BLOCK;
        if (!blocky && ka !== PILE && kc !== PILE) continue;
        const rx = C.cx - A.cx, ry = C.cy - A.cy;
        if (rx > far || rx < -far || ry > far || ry < -far) continue;
        if (A.U === C.U || (ka >= PILE && kc >= PILE)) continue;
        if ((A.lens || C.lens) && !blocky) continue;
        const free = ka === FREE || kc === FREE;
        if (free && (!(K.sweeps > 0) || (!blocky && (K.sweeps !== 1 || !(K.piles > 0))))) continue;
        const key = keyOf(A, C), Q = bonds.get(key);
        if (Q && (Q.tick === tick || (Q.going && clock - Q.seen < K.linger))) continue;
        if (meshA !== null && ((A.id === meshA && C.id === meshB) || (A.id === meshB && C.id === meshA))) continue;
        if (!dead && (held.has(key) || unrecorded(A, C, s, t))) continue;
        let R = K.gap + K.bulk * (A.big + C.big) + (dead ? K.loose : 0);
        if (A.lens || C.lens) R = K.lens;
        else if (!dead && A.side !== C.side && (A.ball || C.ball)) R *= K.chase;
        R *= (A.k + C.k) / 2;

        const wa = ka === BLOCK ? K.sway : 1, wc = kc === BLOCK ? K.sway : 1;
        const wx = C.vx + C.sx * wc - A.vx - A.sx * wa, wy = C.vy + C.sy * wc - A.vy - A.sy * wa, w2 = wx * wx + wy * wy;
        // Where they are drawn now.
        const ox = C.ox - A.ox, oy = C.oy - A.oy, dx = rx + ox, dy = ry + oy;
        let h = w2 > 0.25 && K.ahead > 0 ? clamp(-(dx * wx + dy * wy) / w2, 0, K.ahead) : 0;
        const w = Math.sqrt(w2);
        if (h * w > K.far * scale) h = (K.far * scale) / w;
        const fx = wx * h, fy = wy * h, near = R + 1.1 * scale;
        if (hyp(dx, dy) > near && hyp(dx + fx, dy + fy) > near) continue;

        let P = pairs.get(key);
        const known = !!P && P.tick === tick - 1 && P.A === A && P.C === C && !A.fresh && !C.fresh;
        if (!P) pairs.set(key, (P = makePair()));
        P.A = A; P.C = C; P.tick = tick; P.R = R; P.half = free && K.sweeps === 2; P.mine = free && K.sweeps === 1;
        const was = known && P.live;
        if (!was) P.side = 0;
        const sx = C.U.gx - A.U.gx, sy = C.U.gy - A.U.gy;
        const d = between(A, C, sx, sy), now = between(A, C, ox, oy);
        const bx = D3[0], by = D3[1];
        let ex = C.rx - A.rx, ey = C.ry - A.ry;
        const el = hyp(ex, ey);
        if (el > R) { ex *= R / el; ey *= R / el; }
        let nx = bx + dx * 0.5 + ex * K.home, ny = by + dy * 0.5 + ey * K.home;
        let l = hyp(nx, ny);
        if (l > 1e-4) { nx /= l; ny /= l; } else { nx = 1; ny = 0; }

        P.h = 0; P.lead = 0; P.ex = P.ey = 0;
        if (h > 0.005) {
          const e = between(A, C, ox + fx, oy + fy);
          if (e < R * K.lead && e < now) {
            const ux = wx / w, uy = wy / w;
            if (!P.side) {
              const lat = -(D3[0] + dx + fx + ex * K.home) * uy + (D3[1] + dy + fy + ey * K.home) * ux;
              P.side = Math.abs(lat) > 1e-3 ? Math.sign(lat) : 1;
            }
            const kk = smooth(1.5, 5, w / scale) * K.aside;
            nx += (-uy * P.side - nx) * kk; ny += (ux * P.side - ny) * kk;
            P.h = h; P.ex = fx; P.ey = fy; P.lead = K.lead * (1 - 0.4 * (h / K.ahead));
          }
        }
        l = hyp(nx, ny);
        if (l < 1e-3) { nx = was ? P.nx : 1; ny = was ? P.ny : 0; } else { nx /= l; ny /= l; }
        if (was) {
          // Keep to the side taken while it can still be held.
          const dot = nx * P.nx + ny * P.ny;
          if (dot < 0.5 && now > R * 0.6 && needOf(A, C, 0, 0, P.nx, P.ny, R) > (P.ca + P.cc) * 1.1) P.side = 0;
          else {
            if (dot < 0.5) {
              const keep = 1 - smooth(-0.2, 0.5, dot);
              nx += (P.nx - nx) * keep; ny += (P.ny - ny) * keep;
              l = hyp(nx, ny) || 1; nx /= l; ny /= l;
            }
            const ang = Math.atan2(P.nx * ny - P.ny * nx, clamp(nx * P.nx + ny * P.ny, -1, 1)), lim = K.turn * dt;
            if (Math.abs(ang) > lim) {
              const a = ang < 0 ? -lim : lim, c = Math.cos(a), sn = Math.sin(a);
              nx = P.nx * c - P.ny * sn; ny = P.nx * sn + P.ny * c;
            }
          }
        }
        P.nx = nx; P.ny = ny;
        P.live = d < R * 1.1 || now < R * 1.1 || P.lead > 0 || ((sx || sy) && between(A, C, 0, 0) < R);
        if (!P.live) continue;
        P.ca = reach(A, -nx, -ny); P.cc = reach(C, nx, ny);
        const ga = P.ca > 0 ? weight(A, C, Math.max(0, A.mx * nx + A.my * ny) / scale) : 0;
        const gc = P.cc > 0 ? weight(C, A, Math.max(0, -(C.mx * nx + C.my * ny)) / scale) : 0;
        P.sa = ga + gc > 0 ? ga / (ga + gc) : 0.5;
        act[na++] = P;
      }
    }
  }

  function push(U, x, y, cap) {
    const was = hyp(U.gx, U.gy);
    U.gx += x; U.gy += y;
    const l = hyp(U.gx, U.gy), lim = Math.max(cap, was);
    if (l > lim) { const k = lim / l; U.gx *= k; U.gy *= k; }
  }
  // What one man of a block gives on his own.
  function give(H, x, y) {
    if (H.kind !== BLOCK || !(HELD.slack > 0) || H.gone) return;
    H.px += x; H.py += y;
    limit(H, HELD.slack * scale);
  }
  function solve() {
    for (let it = 0; it < HELD.passes; it++) {
      let any = false;
      for (let i = 0; i < na; i++) {
        const P = act[i], A = P.A, C = P.C, U = A.U, V = C.U;
        const sx = V.gx - U.gx + C.px - C.qx - A.px + A.qx, sy = V.gy - U.gy + C.py - C.qy - A.py + A.qy;
        let need = needOf(A, C, sx, sy, P.nx, P.ny, P.R);
        if (P.lead > 0) {
          const soon = needOf(A, C, sx + P.ex, sy + P.ey, P.nx, P.ny, P.R * P.lead);
          if (soon > need) need = soon;
        }
        if (need < 1e-3) continue;
        const fa = P.ca > 0 ? Math.max(0, P.ca + U.gx * P.nx + U.gy * P.ny) : 0, fc = P.cc > 0 ? Math.max(0, P.cc - V.gx * P.nx - V.gy * P.ny) : 0;
        let da, dc;
        if (P.half) {
          // The free man's share is left to the pass after this.
          da = A.kind === BLOCK ? Math.min(fa, need * P.sa) : 0; dc = C.kind === BLOCK ? Math.min(fc, need * (1 - P.sa)) : 0;
          if (it > 0) continue;
        } else {
          const m = Math.min(need, fa + fc);
          da = m > 0 ? clamp(m * P.sa, Math.max(0, m - fc), Math.min(m, fa)) : 0; dc = m - da;
          if (need - m > 0.02 * scale && it === HELD.passes - 1) {
            const left = Math.min(need - m, 2 * HELD.slack * scale) / 2;
            give(A, -P.nx * left, -P.ny * left); give(C, P.nx * left, P.ny * left);
          }
        }
        if (da + dc <= 1e-4) continue;
        any = true;
        if (da > 0) push(U, -P.nx * da, -P.ny * da, P.ca);
        if (dc > 0) push(V, P.nx * dc, P.ny * dc, P.cc);
      }
      if (!any && it < HELD.passes - 1) { it = HELD.passes - 2; if (it < 0) break; }
    }
  }

  // The speed that takes an offset toward its goal, left in F.
  function aim(x, y, gx, gy, dt) {
    const K = HELD, ex = gx - x, ey = gy - y, e = hyp(ex, ey);
    if (e < 1e-6) { F.vx = F.vy = 0; return; }
    const top = (hyp(gx, gy) > hyp(x, y) - 0.02 * scale ? K.out : Math.max(K.back * 1.5, K.out * 0.5)) * scale;
    const v = Math.min(e * K.gain, e / dt, top, Math.sqrt(1.5 * K.accel * scale * e));
    F.vx = (ex / e) * v; F.vy = (ey / e) * v;
  }
  // Whatever the easing would leave deep inside another body is taken out sooner.
  function firm(dt) {
    const K = HELD, soon = Math.max(dt, 0.05);
    for (let it = 0; it < 2; it++) for (let i = 0; i < na; i++) {
      const P = act[i], A = P.A, C = P.C, U = A.U, V = C.U, R = P.R * K.firm;
      if (P.half) continue;
      const sx = C.ox + V.tx * dt - A.ox - U.tx * dt, sy = C.oy + V.ty * dt - A.oy - U.ty * dt;
      if (between(A, C, sx, sy) >= R) continue;
      let nx = P.nx, ny = P.ny;
      // Never through him.
      if (D3[0] * nx + D3[1] * ny < -0.1 * scale) { const l = hyp(D3[0], D3[1]); nx = D3[0] / l; ny = D3[1] / l; }
      const need = clearBy(nx, ny, R);
      if (need < 1e-4) continue;
      const oa = P.ca > 0 && (hyp(U.ox, U.oy) < P.ca + 0.05 * scale || U.ox * nx + U.oy * ny > 0);
      const oc = P.cc > 0 && (hyp(V.ox, V.oy) < P.cc + 0.05 * scale || V.ox * nx + V.oy * ny < 0);
      if (!oa && !oc) continue;
      const sa = !oa ? 0 : !oc ? 1 : P.sa, v = Math.min(need / soon, K.rush * scale);
      if (sa > 0) { U.tx -= nx * v * sa; U.ty -= ny * v * sa; U.hard = true; }
      if (sa < 1) { V.tx += nx * v * (1 - sa); V.ty += ny * v * (1 - sa); V.hard = true; }
    }
  }
  function follow(x, y, vx, vy, gx, gy, tx, ty, dt, hard) {
    const K = HELD, sp = hyp(tx, ty), top = (hard ? K.rush : K.out) * scale;
    if (sp > top) { tx *= top / sp; ty *= top / sp; }
    let ax = tx - vx, ay = ty - vy;
    const a = hyp(ax, ay), most = (hard ? K.grip : K.accel) * scale * dt;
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
      on = true; tick++; clock += dt; scale = sc; dead = s.phase === "dead"; meshA = ma; meshB = mb;
      n = 0;
      for (let i = 0; i < count; i++) { const M = list[i]; M.hx = M.hy = 0; if (!M.eyes) men[n++] = read(M, s, dt); }
      const E = lens(s, me, at);
      if (E) men[n++] = E;
      if (cut || dt > 0) {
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
          const x = H.qx + M.ox, y = H.qy + M.oy;
          H.ax += x; H.ay += y; H.cx += x; H.cy += y;
        }
        gather(s, t, dt);
        solve();
        for (let i = 0; i < nu; i++) { const U = units[i]; aim(U.ox, U.oy, U.gx, U.gy, dt || 1); U.tx = F.vx; U.ty = F.vy; }
        if (!cut && K.firm > 0) firm(dt);
        for (let i = 0; i < nu; i++) {
          const U = units[i];
          for (let j = 0; j < U.n; j++) {
            const H = U.men[j];
            if (H.lens) continue;
            H.gx = U.gx; H.gy = U.gy;
            if (H.fresh) { H.ox = H.gx; H.oy = H.gy; H.qx = H.px; H.qy = H.py; continue; }
            if (U.hard || H.gx || H.gy || H.ox || H.oy || H.wx || H.wy) {
              let tx = U.tx, ty = U.ty;
              if (U.n > 1) {
                // Whoever came in from elsewhere eases into the block's motion.
                if (U.hard) { tx += (U.ox - H.ox) * 8; ty += (U.oy - H.oy) * 8; } else { aim(H.ox, H.oy, H.gx, H.gy, dt); tx = F.vx; ty = F.vy; }
              }
              follow(H.ox, H.oy, H.wx, H.wy, H.gx, H.gy, tx, ty, dt, U.hard); H.ox = F.x; H.oy = F.y; H.wx = F.vx; H.wy = F.vy;
            }
            if (H.px || H.py || H.qx || H.qy || H.qwx || H.qwy) {
              aim(H.qx, H.qy, H.px, H.py, dt);
              follow(H.qx, H.qy, H.qwx, H.qwy, H.px, H.py, F.vx, F.vy, dt, false); H.qx = F.x; H.qy = F.y; H.qwx = F.vx; H.qwy = F.vy;
            }
          }
        }
        if (tick % 120 === 0) {
          for (const [k, Q] of bonds) if (clock - Q.seen > 2) bonds.delete(k);
          for (const [k, P] of pairs) if (tick - P.tick > 120) pairs.delete(k);
        }
      } else for (const P of pairs.values()) if (P.tick === tick - 1) P.tick = tick;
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
      if (!on || HELD.rest === 1) return 1;
      const A = manAt(a), C = manAt(b);
      if (!A || !C) return 1;
      const key = keyOf(A, C), P = pairs.get(key);
      if (P && P.tick === tick && P.mine) return HELD.rest;
      const Q = bonds.get(key);
      return Q && Q.going && clock - Q.seen < HELD.linger && (A.kind < PILE || C.kind < PILE) ? HELD.rest : 1;
    },
    of(id) { const H = on ? manAt(id) : undefined; return H ? [H.ox + H.qx, H.oy + H.qy] : null; },
  };
}
