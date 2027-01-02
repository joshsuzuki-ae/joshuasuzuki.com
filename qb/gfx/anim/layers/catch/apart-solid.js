// Room between players at the catch on snaps with solid bodies. The
// simulation already keeps them apart, so they are drawn where it has
// them. This keeps what the catch adds from carrying one body into
// another: a step toward the ball stops short of whoever is there, a
// trunk leans no further into a neighbour than the room between them,
// and what overlap is left is trimmed by moving roots a little apart.
// The two who fight for the ball may meet chest to shoulder; anyone else
// closing in keeps a body's width and gives way to them.
import { clamp, lerp, smooth, damp } from "../../locomotion/math.js";
import { gapOf } from "../../solid-read.js";
import { tackleAt } from "../../sim-read.js";
import { sizeOf, hipYaw, layTrunk } from "./body.js";
import { paceX, paceY } from "./drawn.js";
import { foeOf } from "./contest.js";

export const TRIM = {
  on: true,
  touch: 1.0, // between the trunks of two fighting for the ball, in half widths of the two
  room: 1.15, // and between any others
  fit: 0.66, // and at least this share of the simulation's touching distance
  most: 0.36, // furthest one man is moved, in yards at scale 1
  ahead: 0.2, // seconds ahead a closing pair is judged
  near: 3, // yards from where the ball comes down that count
  before: 1.0, // seconds before arrival it begins
  after: 0.5, // seconds after a catch it lasts
  tail: 1.6, // and after an incompletion
  out: 3.2, // yards a second out at most
  back: 1.1, // and back
  grip: 50, // yards a second each second
  lever: 0.8, // share of the trunk's length the neck swings out on
};

const free = (I) => !I.eyes && !I.down && (!I.why || (I.why === "catch" && I.legs && !I.hands.press));
const hit = (m) => m.owned > 0 && !m.over;
const catcherOf = (m, f) => { const C = m && m.catcher; return C && C.mode && !C.lane && C.key === f.key && C.of === f.of ? C : null; };
const rushing = (p) => !!p.rush && p.rush.phase !== "dropped";

// Whether spacing on this flight is trimmed here.
export const trims = (f) => TRIM.on && !!f.duel && f.duel.live;

// How much of this is on at this moment of the flight.
function windowOf(f) {
  if (!f.on || !trims(f)) return 0;
  if (f.air) return 1 - smooth(TRIM.before - 0.2, TRIM.before, f.left);
  if (f.loose) return 1 - smooth(TRIM.tail - 0.4, TRIM.tail, f.since);
  return 1 - smooth(TRIM.after - 0.25, TRIM.after + 0.1, f.since);
}

const makeMan = (id) => ({
  id, it: null, m: null, C: null, tick: -1, seen: false, in: false,
  x: 0, y: 0, vx: 0, vy: 0, // where the simulation has him
  ox: 0, oy: 0, // what the catch and other layers moved him by
  px: 0, py: 0, nx: 0, ny: 0, // pelvis and neck from his root
  ex: 0, ey: 0, gx: 0, gy: 0, known: false, // where he will be at arrival, and his step there
  half: 0.22, k: 1, rank: 3, able: 1, cap: 0, mine: false, duel: false, fixed: false,
  tx: 0, ty: 0, tvx: 0, tvy: 0, // the correction
  wx: 0, wy: 0, // and what is wanted
  walls: [], n: 0, lx: 0, ly: 0, leaned: false,
});

function crowdOf(f) {
  return (f.crowd ||= { men: new Map(), list: [], ways: new Map(), tick: 0, w: 0, on: false, key: NaN, of: null, settle: false, k: 1 });
}

// Where a man in the contest will be when the ball arrives.
const spotOf = (D, id) => (!D || !D.on ? null : D.rec.id === id ? D.rec : foeOf(D, id));

// Who gives way: the lower number holds his ground.
function rankOf(A, f, D) {
  const id = A.id;
  if (!f.air) return f.taker === id ? 0 : A.duel ? 1 : A.C || id === f.id ? 1.5 : 3;
  const q = spotOf(D, id);
  if (q) {
    if (q === D.rec) return D.play === "pick" || D.shared < 0.5 ? 1 : 0;
    if (q !== D.foes[0]) return 2;
    return D.play === "pick" || D.shared < 0.5 ? 0 : D.play === "breakup" ? 0.5 : 1;
  }
  return id === f.id ? 0.5 : A.C ? 2 : 3;
}

const fighting = (A, B, f, D) => {
  if (!D || !D.on) return false;
  if (f.air) return !!spotOf(D, A.id) && !!spotOf(D, B.id) && (A.id === D.rec.id || B.id === D.rec.id);
  return (A.id === D.def && B.id === D.off) || (A.id === D.off && B.id === D.def);
};

function roomOf(A, B, pair, f) {
  const r = (A.half + B.half) * (pair ? TRIM.touch + (f.air ? 0 : 0.1 * smooth(0.2, 0.7, f.since)) : TRIM.room);
  return Math.max(r, gapOf(A.it.p, B.it.p) * TRIM.fit * (pair ? 0.95 : 1.1));
}

// ---------------------------------------------------------------- geometry
// Closest points of two segments over the ground: from the first to the second.
const near = [0, 0];
function between(ax, ay, ux, uy, bx, by, vx, vy) {
  const wx = ax - bx, wy = ay - by;
  const A = ux * ux + uy * uy, B = ux * vx + uy * vy, C = vx * vx + vy * vy, D = ux * wx + uy * wy, E = vx * wx + vy * wy;
  let s = 0, t = 0;
  if (A > 1e-8 || C > 1e-8) {
    if (A <= 1e-8) t = clamp(E / C, 0, 1);
    else if (C <= 1e-8) s = clamp(-D / A, 0, 1);
    else {
      const den = A * C - B * B;
      s = den > 1e-8 ? clamp((B * E - C * D) / den, 0, 1) : 0;
      t = (B * s + E) / C;
      if (t < 0) { t = 0; s = clamp(-D / A, 0, 1); } else if (t > 1) { t = 1; s = clamp((B - D) / A, 0, 1); }
    }
  }
  near[0] = vx * t - ux * s - wx; near[1] = vy * t - uy * s - wy;
  return Math.hypot(near[0], near[1]);
}

// How far along (ax, ay) B must go from A to leave R between their trunks.
function clear(A, B, dx, dy, ax, ay, R) {
  // (dx, dy): B's root from A's. Sampled along both trunks.
  let need = 0;
  const ux = A.nx - A.px, uy = A.ny - A.py, vx = B.nx - B.px, vy = B.ny - B.py;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const x = dx + B.px + vx * j * 0.5 - A.px - ux * i * 0.5, y = dy + B.py + vy * j * 0.5 - A.py - uy * i * 0.5;
    const d2 = x * x + y * y;
    if (d2 >= R * R) continue;
    const b = x * ax + y * ay;
    const c = -b + Math.sqrt(Math.max(0, b * b - d2 + R * R));
    if (c > need) need = c;
  }
  return need;
}

// ---------------------------------------------------------------- the crowd
function gather(G, F, f, cut, dt) {
  const s = F.play, L = F.items, D = f.duel && f.duel.on ? f.duel : null, k = G.k;
  const lead = f.air ? Math.min(f.left, 1) : 0, far = TRIM.near * Math.max(1, k * 0.85);
  const cx = f.tx + f.bx, cy = f.ty + f.by;
  G.list.length = 0;
  for (let i = 0; i < L.length; i++) {
    const it = L[i], p = it.p;
    let A = G.men.get(p.id);
    const held = !!A && (A.tx !== 0 || A.ty !== 0);
    if (G.w <= 0 && !held) continue;
    const vx = paceX(it), vy = paceY(it);
    // Near where it comes down, or near the man it was thrown to.
    let inside = G.w > 0 && (Math.hypot(it.x + vx * lead * 0.8 - cx, it.y + vy * lead * 0.8 - cy) < far + 1 || (!f.air && Math.hypot(it.x - cx, it.y - cy) < far + 1));
    if (!inside && G.w > 0) {
      const r = f.rec;
      if (r && Math.abs(it.x - r.x) < 2.5 * k && Math.abs(it.y - r.y) < 2.5 * k) inside = true;
      else if (spotOf(D, p.id)) inside = true;
    }
    if (!inside && !held) continue;
    if (!A) G.men.set(p.id, (A = makeMan(p.id)));
    const m = cut ? null : F.last(p.id);
    const again = !m || A.tick !== G.tick - 1;
    if (again) { A.px = A.py = A.nx = A.ny = A.ox = A.oy = A.lx = A.ly = 0; A.leaned = A.seen = false; if (!m) A.tx = A.ty = A.tvx = A.tvy = 0; }
    A.tick = G.tick; A.it = it; A.m = m; A.in = inside;
    A.x = it.x; A.y = it.y; A.vx = vx; A.vy = vy;
    const C = (A.C = catcherOf(m, f));
    const q = f.air ? spotOf(D, p.id) : null;
    A.duel = !!D && (f.air ? !!q : p.id === D.def || p.id === D.off);
    if (m && m.sk) {
      const fr = m.frame, g = m.fk.gp, c = Math.cos(fr.face) * fr.k, n = Math.sin(fr.face) * fr.k;
      A.k = fr.k; A.half = sizeOf(m.sk).wide * fr.k;
      const most = 0.5 * fr.k, e = again ? 1 : damp(0.03, dt);
      let px = g[5] * c - g[3] * n, py = g[5] * n + g[3] * c, nx = g[17] * c - g[15] * n, ny = g[17] * n + g[15] * c;
      let l = Math.hypot(px, py); if (l > most) { px *= most / l; py *= most / l; }
      l = Math.hypot(nx, ny); if (l > most) { nx *= most / l; ny *= most / l; }
      A.px += (px - A.px) * e; A.py += (py - A.py) * e; A.nx += (nx - A.nx) * e; A.ny += (ny - A.ny) * e;
      // What he was drawn off his spot by, less this correction.
      if (A.seen) { A.ox = fr.x - A.ix - A.ux; A.oy = fr.y - A.iy - A.uy; }
      if (Math.hypot(A.ox, A.oy) > 1.5 * k) A.ox = A.oy = 0;
    } else { A.k = k; A.half = 0.22 * k; }
    A.ix = it.x; A.iy = it.y; A.ux = A.uy = 0; A.seen = true;
    // Who may be moved.
    const qb = p === s.qb || (s.qb && p.id === s.qb.id);
    const I = m ? m.intent : null;
    A.down = p.down > 0 || (!!I && I.down) || (!!C && C.dive.on);
    A.fixed = qb || (!!I && (I.eyes || !!I.partner || I.hands.press)) || (!!m && (hit(m) || !m.anim)) || (rushing(p) && !A.duel) || (!!it.v && s.phase !== "dead");
    A.able = A.fixed || !inside ? 0 : !I || free(I) ? 1 : 0.5;
    A.rank = rankOf(A, f, D);
    A.mine = A.duel || !!C || p.id === f.id || p.side === "D";
    A.cap = TRIM.most * k * (A.rank === 0 ? 0.6 : A.rank >= 3 ? 1.3 : 1);
    // Where he will be.
    A.known = false; A.gx = A.gy = 0;
    if (f.air) {
      if (q) { A.ex = q.x; A.ey = q.y; A.known = true; }
      else if (C && C.mode === "go" && !C.fresh) { A.ex = C.pred.x; A.ey = C.pred.y; A.known = true; }
      else {
        const go = lead * lerp(0.95, 0.75, smooth(0.3, 0.8, lead));
        A.ex = it.x + vx * go; A.ey = it.y + vy * go;
      }
      if (C && C.mode === "go") { A.gx = C.apart.gx; A.gy = C.apart.gy; }
      else if (q && q === D.rec) { A.gx = D.sx; A.gy = D.sy; }
    }
    A.wx = A.wy = 0; A.n = 0; A.best = 0;
    G.list.push(A);
  }
}

function wayOf(G, A, B) {
  const key = A.id < B.id ? A.id + "|" + B.id : B.id + "|" + A.id;
  let W = G.ways.get(key);
  if (!W) G.ways.set(key, (W = { x: 0, y: 0, tick: -9 }));
  return W;
}

function wall(A, B, R, pair, share, lead) {
  if (A.n >= 4) return;
  const W = A.walls[A.n] || (A.walls[A.n] = { B: null, R: 0, pair: false, share: 0.5, lead: 0 });
  A.n++;
  W.B = B; W.R = R; W.pair = pair; W.share = share; W.lead = lead;
}

// Once a frame, after stepDuel().
export function stepCrowd(F, f, dt, cut) {
  if (!f.crowd && !trims(f)) return;
  const G = crowdOf(f);
  if (cut || G.key !== f.key || G.of !== f.of) {
    if (cut || G.of !== f.of) { G.men.clear(); }
    G.ways.clear(); G.key = f.key; G.of = f.of;
  }
  if (!(dt > 0) && !cut) dt = F.tape ? clamp(F.shift || 0, 0, 0.1) : 0;
  G.tick++;
  G.k = Math.max(1, F.scale || 1);
  G.w = windowOf(f);
  if (G.w <= 0 && !G.on) { G.list.length = 0; return; }
  gather(G, F, f, cut, dt);
  const L = G.list, k = G.k, D = f.duel && f.duel.on ? f.duel : null, s = F.play;
  const T = f.air || f.loose ? null : tackleAt(s);
  const chase = !f.air && !f.loose && !!f.taker;
  const reach = 3 * k;
  for (let i = 0; i < L.length; i++) {
    const A = L[i];
    if (A.down || !A.in) continue;
    for (let j = i + 1; j < L.length; j++) {
      const B = L[j];
      if (B.down || !B.in || Math.abs(A.x - B.x) > reach || Math.abs(A.y - B.y) > reach) continue;
      if (!A.able && !B.able) continue;
      if (!A.mine && !B.mine) continue;
      // Once it is caught, the chase and the tackle have the carrier.
      let w = G.w;
      if (chase && (A.id === f.taker || B.id === f.taker)) {
        if (T) continue;
        w *= 1 - smooth(0.15, 0.4, f.since);
        if (w <= 0) continue;
      }
      const pair = fighting(A, B, f, D), R = roomOf(A, B, pair, f);
      // Share of the way B gives.
      const give = !A.able ? 1 : !B.able ? 0 : A.rank === B.rank ? 0.5 : lerp(0.5, A.rank < B.rank ? 0.8 : 0.2, Math.min(1, Math.abs(A.rank - B.rank) * 1.2 + 0.3));
      // Where one of them is only guessed at, it counts later.
      const sure = A.known && B.known;
      const lead = !f.air || (!A.known && !B.known) ? 0 : sure ? 1 - smooth(0.3, 0.6, f.left) : 1 - smooth(0.15, 0.4, f.left);
      if (A.C || A.duel || A.id === f.id) wall(A, B, R, pair, A.able && B.able ? 1 - give : A.able ? 1 : 0, lead);
      if (B.C || B.duel || B.id === f.id) wall(B, A, R, pair, A.able && B.able ? give : B.able ? 1 : 0, lead);

      const dx = B.x + B.ox - A.x - A.ox, dy = B.y + B.oy - A.y - A.oy;
      const rvx = B.vx - A.vx, rvy = B.vy - A.vy, vv = rvx * rvx + rvy * rvy;
      const h = vv > 1e-4 ? clamp(-(dx * rvx + dy * rvy) / vv, 0, f.air ? Math.min(TRIM.ahead, f.left) : TRIM.ahead) : 0;
      const hx = dx + rvx * h, hy = dy + rvy * h;
      // Those whose meeting is known are judged there too.
      let ex = 0, ey = 0;
      if (lead > 0) { ex = B.ex + B.gx - A.ex - A.gx; ey = B.ey + B.gy - A.ey - A.gy; }
      const span = R + 1 * k;
      if (Math.hypot(dx, dy) > span && Math.hypot(hx, hy) > span && !(lead > 0 && Math.hypot(ex, ey) < span)) continue;
      const d0 = between(A.px, A.py, A.nx - A.px, A.ny - A.py, dx + B.px, dy + B.py, B.nx - B.px, B.ny - B.py);
      const n0x = near[0], n0y = near[1];
      const d1 = h > 0 ? between(A.px, A.py, A.nx - A.px, A.ny - A.py, hx + B.px, hy + B.py, B.nx - B.px, B.ny - B.py) : 9;
      const d2 = lead > 0 ? between(A.px, A.py, A.nx - A.px, A.ny - A.py, ex + B.px, ey + B.py, B.nx - B.px, B.ny - B.py) : 9;
      if (d0 >= R && d1 >= R && d2 >= R) continue;
      // Out the way the simulation has them, leaning on where they meet.
      const sg = A.id < B.id ? 1 : -1;
      const sx = B.x - A.x, sy = B.y - A.y, sl = Math.hypot(sx, sy) || 1;
      let lx = sx / sl, ly = sy / sl;
      if (d0 > 0.05 * k) { lx += (0.6 * n0x) / d0; ly += (0.6 * n0y) / d0; }
      // How close they are now: near each other already, they part the
      // way they stand, whatever is coming.
      const now = 1 - smooth(R + 0.15 * k, R + 0.9 * k, sl);
      let trust = 1;
      if (d2 < R) {
        const fx = B.ex - A.ex, fy = B.ey - A.ey, fl = Math.hypot(fx, fy);
        if (fl > 0.1) {
          const same = (fx * sx + fy * sy) / (fl * sl);
          trust = lerp(1, smooth(-0.2, 0.5, same), now);
          const u = lead * smooth(0.05, 0.3, f.left) * 1.5 * (1 - 0.8 * now);
          lx += (u * fx) / fl; ly += (u * fy) / fl;
        } else trust = 1 - now;
      }
      lx -= f.uy * 0.05 * sg; ly += f.ux * 0.05 * sg;
      let l = Math.hypot(lx, ly) || 1, ax = lx / l, ay = ly / l;
      const W = wayOf(G, A, B);
      const wx = W.x * sg, wy = W.y * sg;
      // (A way held from before that now leads into him is let go.)
      if (!cut && W.tick >= G.tick - 6 && ((wx * sx + wy * sy) / sl > -0.1 || sl < 0.2 * k)) {
        if (ax * wx + ay * wy < 0.2) { ax = wx; ay = wy; }
        else { const e = damp(0.08, dt); ax = wx + (ax - wx) * e; ay = wy + (ay - wy) * e; l = Math.hypot(ax, ay) || 1; ax /= l; ay /= l; }
      }
      W.x = ax * sg; W.y = ay * sg; W.tick = G.tick;
      // What the two already give between them.
      const hx0 = B.wx - A.wx, hy0 = B.wy - A.wy;
      let need = clear(A, B, dx + hx0, dy + hy0, ax, ay, R);
      if (d1 < R) need = Math.max(need, clear(A, B, hx + hx0, hy + hy0, ax, ay, R) * (1 - 0.4 * (h / TRIM.ahead)));
      if (d2 < R && trust > 0) need = Math.max(need, clear(A, B, ex + hx0, ey + hy0, ax, ay, R) * lead * trust);
      need = Math.min(need, 0.8 * k) * w;
      if (need <= 0) continue;
      // What one cannot give the other does.
      const ca = A.able ? Math.max(0, A.cap * (B.able ? 1 : 1.3) - Math.hypot(A.wx, A.wy)) * A.able : 0;
      const cb = B.able ? Math.max(0, B.cap * (A.able ? 1 : 1.3) - Math.hypot(B.wx, B.wy)) * B.able : 0;
      let b = Math.min(need * give, cb);
      const a = Math.min(need - b, ca);
      b = Math.min(need - a, cb);
      A.wx -= ax * a; A.wy -= ay * a; B.wx += ax * b; B.wy += ay * b;
      if (need > A.best) { A.best = need; A.with = B.id; A.ax = -ax; A.ay = -ay; A.give = 1 - give; }
      if (need > B.best) { B.best = need; B.with = A.id; B.ax = ax; B.ay = ay; B.give = give; }
    }
  }
  // Giving way to one man never carries him into another.
  for (let i = 0; i < L.length; i++) {
    const A = L[i];
    if ((!A.wx && !A.wy) || A.down) continue;
    for (let j = 0; j < L.length; j++) {
      const B = L[j];
      if (B === A || B.down || !B.in || Math.abs(A.x - B.x) > 2 * k || Math.abs(A.y - B.y) > 2 * k) continue;
      const dx = A.x + A.ox - B.x - B.ox, dy = A.y + A.oy - B.y - B.oy, d = Math.hypot(dx, dy);
      if (d < 1e-3) continue;
      const ux = dx / d, uy = dy / d, into = -(A.wx * ux + A.wy * uy);
      if (into <= 0) continue;
      const gap = between(A.px, A.py, A.nx - A.px, A.ny - A.py, -dx + B.px, -dy + B.py, B.nx - B.px, B.ny - B.py);
      const over = into - Math.max(0, Math.min(d, gap) - roomOf(A, B, fighting(A, B, f, D), f));
      if (over > 0) { A.wx += ux * over; A.wy += uy * over; }
    }
  }
  G.on = G.w > 0;
  // Just cut in, it settles at once, and again once the poses are known.
  const snap = cut || G.settle;
  G.settle = cut;
  for (let i = 0; i < L.length; i++) {
    const A = L[i];
    if (snap) { A.tx = A.wx; A.ty = A.wy; A.tvx = A.tvy = 0; }
    else follow(A, dt, k);
    if (A.tx || A.ty) G.on = true;
  }
}

function follow(A, dt, k) {
  const tx = A.wx, ty = A.wy;
  if (!tx && !ty && !A.tx && !A.ty) return;
  if (!(dt > 0)) return;
  const out = Math.hypot(tx, ty) > Math.hypot(A.tx, A.ty) || (tx - A.tx) * tx + (ty - A.ty) * ty > 0;
  const sp = Math.hypot(A.vx, A.vy);
  const pull = out ? 28 : 8, lim = (out ? TRIM.out : TRIM.back) * k + 0.15 * sp, grip = (out ? TRIM.grip : TRIM.grip * 0.5) * k;
  const steps = Math.ceil(dt / 0.017), h = dt / steps;
  for (let i = 0; i < steps; i++) {
    const ex = tx - A.tx, ey = ty - A.ty, e = Math.hypot(ex, ey);
    const want = Math.min(e * pull, lim, Math.sqrt(1.6 * grip * e)), q = e > 1e-6 ? want / e : 0;
    let dvx = ex * q - A.tvx, dvy = ey * q - A.tvy;
    const dv = Math.hypot(dvx, dvy), cap = grip * h;
    if (dv > cap) { dvx *= cap / dv; dvy *= cap / dv; }
    A.tvx += dvx; A.tvy += dvy; A.tx += A.tvx * h; A.ty += A.tvy * h;
  }
  if (!tx && !ty && Math.hypot(A.tx, A.ty) < 0.005 && Math.hypot(A.tvx, A.tvy) < 0.15) A.tx = A.ty = A.tvx = A.tvy = 0;
}

const manOf = (f, id) => { const G = f.crowd, A = G && G.men.get(id); return A && A.tick === G.tick ? A : null; };

// ---------------------------------------------------------------- one man
export function trimApart(C, m, F, f, dt, cut) {
  const P = C.apart, A = manOf(f, m.id);
  if (!f.air && f.taker === m.id) P.took = true;
  if (!A) { P.x = P.y = P.on = 0; return; }
  P.x = A.ux = A.tx; P.y = A.uy = A.ty;
  const crowd = A.best > 0 ? smooth(0, 0.12 * f.crowd.k, A.best) : 0;
  P.on = cut ? crowd : P.on + (crowd - P.on) * damp(0.08, dt);
  if (A.best > 0) { P.id = A.with; P.ax = A.ax; P.ay = A.ay; P.give = A.give; }
  else if (P.on < 0.01) P.on = 0;
}

// Whether anyone is being held off his spot.
export const crowded = (f) => !!f.crowd && f.crowd.on;

// Anyone near the catch who is not going up for it.
export function stepNear(m, F, f) {
  const I = m.intent, C = m.catcher;
  // Only the man the simulation sent up gets a hand up.
  if (f.duel && f.duel.live && f.air && I.over === "right" && m.it.p.side === "D" && !(C && C.mode) && Math.hypot(I.x - f.tx, I.y - f.ty) < 2.4 && f.left < 0.35) { I.over = ""; I.hands.reach = 0; }
  if (C && C.mode && !C.lane && trims(f)) return;
  const A = manOf(f, m.id);
  if (!A || (!A.tx && !A.ty)) return;
  I.x += (A.ux = A.tx); I.y += (A.uy = A.ty);
  if ((!m.layer || m.layer === "loco") && Math.abs(A.tx) + Math.abs(A.ty) > 0.03) m.layer = "contest";
}

// ---------------------------------------------------------------- steps
// Takes out of the step in `g` whatever would carry him into another man,
// at arrival or on the way. (x, y): where he will arrive without it.
export function keepStep(C, m, F, f, g, x, y, left) {
  if (!trims(f) || C.lane || C.recall) return g;
  const G = f.crowd, A = manOf(f, m.id);
  if (!G || !A || G.w <= 0 || (!g[0] && !g[1])) return g;
  const L = G.list, D = f.duel && f.duel.on ? f.duel : null, k = G.k;
  const I = m.intent;
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < L.length; i++) {
    const B = L[i];
    if (B === A || B.down || !B.in) continue;
    if (Math.abs(B.ex - x) > 3 * k + 2 || Math.abs(B.ey - y) > 3 * k + 2) continue;
    const pair = fighting(A, B, f, D);
    // The man whose ball it is may take a little of a bystander's room.
    const R = roomOf(A, B, pair, f) * (!pair && A.rank < B.rank ? 0.9 : 1.05);
    for (let j = 1; j >= 0; j--) {
      const u = j ? 1 : 0.5;
      const mx = lerp(I.x, x, u), my = lerp(I.y, y, u);
      let bx = B.ex + B.gx, by = B.ey + B.gy;
      if (!j) {
        if (left < 0.1) continue;
        bx = lerp(B.x + B.ox, bx, u); by = lerp(B.y + B.oy, by, u);
      }
      const s = j ? 1 : 0.7;
      const dx = mx + g[0] * s - bx, dy = my + g[1] * s - by, d = Math.hypot(dx, dy);
      const d0 = Math.hypot(mx - bx, my - by), lim = Math.min(R, d0);
      if (d >= lim) continue;
      // Back out along the line between them.
      let nx, ny;
      if (d > 0.05 * k && (dx * (mx - bx) + dy * (my - by)) > 0) { nx = dx / d; ny = dy / d; }
      else if (d0 > 1e-3) { nx = (mx - bx) / d0; ny = (my - by) / d0; }
      else continue;
      const b = dx * nx + dy * ny, c = (-b + Math.sqrt(Math.max(0, b * b - d * d + lim * lim))) / s;
      g[0] += nx * c; g[1] += ny * c;
    }
  }
  return g;
}

// ---------------------------------------------------------------- lean
const laid = { w: 0, twist: 0, pitch: 0, roll: 0, shift: [0, 0, 0], lift: 0, knee: 0, leg: 0, hips: 0 };

// Lays his trunk, leaning no further toward a neighbour than the room
// between them allows.
export function layClear(C, m, F, f, o, dt) {
  const { sk, base, fk } = m;
  const A = trims(f) && !C.lane ? manOf(f, m.id) : null;
  if (!A || (!A.n && !A.lx && !A.ly)) { layTrunk(sk, base, fk, o); return; }
  const fr = m.frame, g = fk.gp, w = Math.max(o.w, 0.4);
  const fc = Math.cos(fr.face), fs = Math.sin(fr.face);
  const yaw = hipYaw(fk) + o.hips * o.w + o.twist, yc = Math.cos(yaw), ys = Math.sin(yaw);
  const lever = sk.torso * TRIM.lever;
  // Where the neck will hang from the pelvis, in rig space.
  const lx = Math.sin(o.roll) * lever, lz = Math.sin(o.pitch) * lever;
  const bx = g[15] - g[3], bz = g[17] - g[5];
  const tx = lerp(bx, lx * yc + lz * ys, o.w), tz = lerp(bz, -lx * ys + lz * yc, o.w);
  const px = g[3] + o.shift[0] * o.w, pz = g[5] + o.shift[2] * o.w;
  let cx = 0, cy = 0; // correction in world yards
  for (let i = 0; i < A.n; i++) {
    const W = A.walls[i], B = W.B;
    let dx = B.x + B.ox + B.tx - fr.x, dy = B.y + B.oy + B.ty - fr.y;
    // Before they meet, as they will stand then.
    if (W.lead > 0 && C.mode === "go") {
      const ex = B.ex + B.gx + B.tx - (C.pred.x + C.apart.gx + A.tx), ey = B.ey + B.gy + B.ty - (C.pred.y + C.apart.gy + A.ty);
      if (Math.hypot(ex, ey) < Math.hypot(dx, dy)) { const u = W.lead * smooth(0, 0.15, f.left); dx = lerp(dx, ex, u); dy = lerp(dy, ey, u); }
    }
    const d = Math.hypot(dx, dy);
    if (d < 0.05 || d > W.R + 1.1 * fr.k) continue;
    const ux = dx / d, uy = dy / d;
    // How far toward him his trunk may come from his root.
    const theirs = Math.max(-(B.px * ux + B.py * uy), -(B.nx * ux + B.ny * uy));
    const slack = d - W.R;
    let may;
    if (B.C && B.C.body * B.C.live > 0.3 && B.able) may = Math.max(0, slack) * clamp(1 - W.share, 0.35, 0.65) + Math.min(0, slack) * 0.5;
    else may = slack - theirs;
    may = Math.max(may, -0.12 * fr.k);
    // (ux, uy) in rig space.
    const rx = -ux * fs + uy * fc, rz = ux * fc + uy * fs;
    const p = px * rx + pz * rz, n = p + tx * rx + tz * rz;
    const over = (Math.max(p, n) * fr.k - may) + (cx * ux + cy * uy);
    if (over > 0) { cx -= ux * over; cy -= uy * over; }
  }
  const most = 0.4 * fr.k, cl = Math.hypot(cx, cy);
  if (cl > most) { cx *= most / cl; cy *= most / cl; }
  if (m.cut || !A.leaned) { A.lx = cx; A.ly = cy; }
  else {
    const e = damp(Math.hypot(cx, cy) > Math.hypot(A.lx, A.ly) ? 0.02 : 0.06, dt);
    A.lx += (cx - A.lx) * e; A.ly += (cy - A.ly) * e;
    if (!cx && !cy && Math.abs(A.lx) + Math.abs(A.ly) < 1e-3) A.lx = A.ly = 0;
  }
  A.leaned = true;
  if (!A.lx && !A.ly) { layTrunk(sk, base, fk, o); return; }
  // Into rig space. The shift gives first, then the lean.
  let rx = (-A.lx * fs + A.ly * fc) / fr.k / w, rz = (A.lx * fc + A.ly * fs) / fr.k / w;
  const n = Math.hypot(rx, rz), ux = rx / n, uz = rz / n;
  const into = Math.max(0, -(o.shift[0] * ux + o.shift[2] * uz));
  const sh = Math.min(n, into + 0.04);
  laid.shift[0] = o.shift[0] + ux * sh; laid.shift[1] = o.shift[1]; laid.shift[2] = o.shift[2] + uz * sh;
  const rest = Math.min(n - sh, 0.3);
  rx = ux * rest; rz = uz * rest;
  // Back into the chest's frame.
  const qx = rx * yc - rz * ys, qz = rx * ys + rz * yc;
  laid.roll = clamp(o.roll + qx / lever, -0.6, 0.6); laid.pitch = clamp(o.pitch + qz / lever, -0.4, 0.85);
  laid.w = o.w; laid.twist = o.twist; laid.lift = o.lift; laid.knee = o.knee; laid.leg = o.leg; laid.hips = o.hips;
  layTrunk(sk, base, fk, laid);
}
