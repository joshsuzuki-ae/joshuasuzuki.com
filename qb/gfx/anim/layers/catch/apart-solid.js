// Room between players at the catch on snaps with solid bodies. The
// simulation already keeps them apart, so they are drawn where it has
// them. This only trims what overlap a step, a lean or a larger figure
// adds, between everyone near the catch: the men going for the ball and
// defenders closing in beside them.
import { clamp, lerp, smooth, damp } from "../../locomotion/math.js";
import { gapOf } from "../../solid-read.js";
import { sizeOf } from "./body.js";
import { paceX, paceY } from "./drawn.js";
import { foeOf } from "./contest.js";

export const TRIM = {
  on: true,
  room: 1.2, // between trunks, in half widths of the two
  fit: 0.82, // and at least this share of the simulation's touching distance
  most: 0.28, // furthest one man is moved, in yards at scale 1
  ahead: 0.15, // seconds ahead a closing pair is judged
  near: 2.6, // yards from where the ball comes down that count
  before: 0.9, // seconds before arrival it begins
  after: 0.6, // seconds after a catch it lasts
};

const free = (I) => !I.eyes && !I.down && (!I.why || (I.why === "catch" && I.legs && !I.hands.press));
const hit = (m) => m.owned > 0 && !m.over;
const halfOf = (m) => sizeOf(m.sk).wide * m.frame.k;
const make = () => ({ x: 0, y: 0, vx: 0, vy: 0, gx: 0, gy: 0, ramp: 0, cx: 0, cy: 0, id: "", ax: 0, ay: 0, give: 0, on: 0, tx: 0, ty: 0, took: false });
function wipe(A) { A.x = A.y = A.vx = A.vy = A.cx = A.cy = A.ax = A.ay = A.give = A.on = A.tx = A.ty = 0; A.id = ""; A.took = false; }

// Middle of his trunk from his root, over the ground, as last posed.
const off = [0, 0];
function trunkOff(m) {
  const g = m.fk.gp, f = m.frame, c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k;
  const X = 0.5 * g[3] + 0.25 * (g[24] + g[54]), Z = 0.5 * g[5] + 0.25 * (g[26] + g[56]);
  off[0] = Z * c - X * s; off[1] = Z * s + X * c;
  const n = Math.hypot(off[0], off[1]), most = 0.3 * f.k;
  if (n > most) { off[0] *= most / n; off[1] *= most / n; }
  return off;
}

const catcherOf = (m, f) => { const C = m && m.catcher; return C && C.mode && !C.lane && C.key === f.key && C.of === f.of ? C : null; };

// How much of this is on at this moment of the flight.
function windowOf(f, s) {
  if (!TRIM.on || !f.on || !f.duel || !f.duel.live) return 0;
  if (f.air) return 1 - smooth(TRIM.before - 0.2, TRIM.before, f.left);
  if (f.loose) return 1 - smooth(1.2, 2, f.since);
  return 1 - smooth(TRIM.after - 0.25, TRIM.after + 0.1, f.since);
}
const nearBall = (f, it) => Math.hypot(it.x - f.tx, it.y - f.ty) < TRIM.near;

// Who gives way: the lower number holds his ground.
function rank(C, id, f) {
  if (!f.air && f.taker === id) return 0;
  if (!C) return 3;
  if (!f.air) return 1;
  const J = C.duel && C.duel.on ? C.duel : null;
  if (J) return (J.play === "pick") === C.def ? 0 : 1;
  return C.def ? 2 : 1;
}

function clear(dx, dy, ax, ay, R) {
  const d2 = dx * dx + dy * dy;
  if (d2 >= R * R) return 0;
  const b = dx * ax + dy * ay;
  return -b + Math.sqrt(Math.max(0, b * b - d2 + R * R));
}
const sum = [0, 0];
function join(px, py) {
  const n = Math.hypot(px, py);
  if (n < 1e-5) return;
  const have = (sum[0] * px + sum[1] * py) / n;
  if (have < n) { const a = (n - Math.max(0, have)) / n; sum[0] += px * a; sum[1] += py * a; }
}

// Where a man in the contest will be when the ball arrives.
function spotOf(D, id) { return !D || !D.on ? null : D.rec.id === id ? D.rec : foeOf(D, id); }

function trim(A, C, m, F, f, x0, y0, dt, cut) {
  const I = m.intent, s = F.play, k = Math.max(1, F.scale || 1);
  if (!f.air && f.taker === m.id) A.took = true;
  if (!cut) {
    trunkOff(m);
    const e = damp(0.08, dt);
    A.cx += (off[0] - A.cx) * e; A.cy += (off[1] - A.cy) * e;
  }
  let w = windowOf(f, s);
  if (w > 0 && (hit(m) || I.hands.press || I.down)) w = 0;
  else if (w > 0 && !free(I)) w *= 0.5;
  const ox = C ? C.ox : 0, oy = C ? C.oy : 0;
  const mx = x0 + ox + A.cx, my = y0 + oy + A.cy, mine = rank(C, m.id, f), half = halfOf(m);
  const D = f.air && f.duel && f.duel.on ? f.duel : null, me = C && C.mode === "go" ? spotOf(D, m.id) : null;
  sum[0] = sum[1] = 0;
  let best = 0, bid = "", bax = 0, bay = 0, bgive = 0, alone = false;
  if (w > 0) {
    const L = F.items, reach = 2.5 * k;
    for (let i = 0; i < L.length; i++) {
      const it = L[i], p = it.p;
      if (Math.abs(it.x - x0) > reach || Math.abs(it.y - y0) > reach || p.id === m.id || p === s.qb) continue;
      const o = F.man(p.id) || (cut ? null : F.last(p.id));
      if (o && (o.intent.eyes || o.intent.down || (!cut && hit(o)))) continue;
      const O = catcherOf(o, f);
      // Only among those at the catch.
      if (!O && !(p.side === "D" && nearBall(f, it)) && !(it === f.rec)) continue;
      if (o && (o.intent.partner || (p.rush && p.rush.phase !== "dropped" && !O))) continue;
      const B = O ? O.apart : o && o.catchNear ? o.catchNear : null;
      let hcx = 0, hcy = 0;
      if (B) { hcx = B.cx; hcy = B.cy; } else if (o && !cut) { trunkOff(o); hcx = off[0]; hcy = off[1]; }
      const hx = it.x + (O ? O.ox : 0) + hcx, hy = it.y + (O ? O.oy : 0) + hcy;
      const R = Math.max((half + halfOf(o || m)) * TRIM.room, gapOf(m.it.p, p) * TRIM.fit);
      const dx = mx - hx, dy = my - hy;
      const rvx = I.vx - paceX(it), rvy = I.vy - paceY(it), vv = rvx * rvx + rvy * rvy;
      const h = vv > 1e-4 ? clamp(-(dx * rvx + dy * rvy) / vv, 0, TRIM.ahead) : 0;
      let ex = dx + rvx * h, ey = dy + rvy * h, lead = 1;
      // The two in the contest know where they will meet.
      const he = me && O && O.mode === "go" ? spotOf(D, p.id) : null;
      if (he) {
        const ra = Math.min(1, A.ramp + 0.5), rb = Math.min(1, B.ramp + 0.5);
        ex = me.x + A.gx * ra + A.cx - (he.x + B.gx * rb + hcx); ey = me.y + A.gy * ra + A.cy - (he.y + B.gy * rb + hcy);
        lead = 1 - smooth(0.25, 0.5, D.left);
      }
      if (dx * dx + dy * dy >= R * R && (lead <= 0 || ex * ex + ey * ey >= R * R)) continue;
      const sg = m.id < p.id ? 1 : -1;
      // Out the way the simulation has them.
      let lx = (x0 - it.x) + 0.5 * dx + 0.5 * ex - f.uy * 0.02 * sg, ly = (y0 - it.y) + 0.5 * dy + 0.5 * ey + f.ux * 0.02 * sg;
      let l = Math.hypot(lx, ly) || 1, ax = lx / l, ay = ly / l;
      if (A.id === p.id && !cut) {
        if (ax * A.ax + ay * A.ay < 0.2) { ax = A.ax; ay = A.ay; }
        else { const e = damp(0.12, dt); ax = A.ax + (ax - A.ax) * e; ay = A.ay + (ay - A.ay) * e; l = Math.hypot(ax, ay) || 1; ax /= l; ay /= l; }
      }
      const need = Math.min(Math.max(clear(dx, dy, ax, ay, R), clear(ex, ey, ax, ay, R) * lead), 0.6 * k);
      const able = !o || (free(o.intent) && (!!O || p.side === "D"));
      const his = rank(O, p.id, f);
      const give = !able ? 1 : mine < his ? 0.25 : mine > his ? 0.75 : 0.5;
      const got = B && give > 0.5 ? Math.max(0, -(B.x * ax + B.y * ay)) : 0;
      const t = (give > 0.5 ? Math.max(0, need - got) : need * give) * w;
      if (!able) alone = true;
      join(ax * t, ay * t);
      if (need > best) { best = need; bid = p.id; bax = ax; bay = ay; bgive = give; }
    }
  }
  if (best > 0) { A.give = cut || A.on < 0.01 ? bgive : A.give + (bgive - A.give) * damp(0.08, dt); A.id = bid; A.ax = bax; A.ay = bay; }
  let tx = sum[0], ty = sum[1];
  const n = Math.hypot(tx, ty), most = TRIM.most * k * (alone ? 1.4 : mine === 0 ? 0.6 : 1);
  if (n > most) { tx *= most / n; ty *= most / n; }
  const crowd = best > 0 ? smooth(0, 0.15 * k, best) * w : 0;
  if (cut) { A.x = tx; A.y = ty; A.vx = A.vy = 0; A.on = crowd; return; }
  A.on += (crowd - A.on) * damp(0.08, dt);
  if (!tx && !ty && !A.x && !A.y) { if (A.on < 0.01) { A.on = 0; A.id = ""; A.ax = A.ay = 0; } return; }
  if (!(dt > 0)) return;
  const out = Math.hypot(tx, ty) > Math.hypot(A.x, A.y);
  const pull = out ? lerp(14, 20, f.air ? smooth(0.4, 0.1, f.left) : 0) : 7;
  const lim = (out ? 2.2 : 1.2) * k + 0.1 * I.speed, grip = 30 * k;
  const steps = Math.ceil(dt / 0.02), h = dt / steps;
  for (let i = 0; i < steps; i++) {
    const ex = tx - A.x, ey = ty - A.y, e = Math.hypot(ex, ey);
    const want = Math.min(e * pull, lim, Math.sqrt(1.6 * grip * e)), q = e > 1e-6 ? want / e : 0;
    let dvx = ex * q - A.vx, dvy = ey * q - A.vy;
    const dv = Math.hypot(dvx, dvy), cap = grip * h;
    if (dv > cap) { dvx *= cap / dv; dvy *= cap / dv; }
    A.vx += dvx; A.vy += dvy; A.x += A.vx * h; A.y += A.vy * h;
  }
  if (!tx && !ty && Math.hypot(A.x, A.y) < 0.005 && Math.hypot(A.vx, A.vy) < 0.15) A.x = A.y = A.vx = A.vy = 0;
}

// Whether spacing on this flight is trimmed here.
export const trims = (f) => TRIM.on && !!f.duel && f.duel.live;

export function trimApart(C, m, F, f, dt, cut) {
  const A = C.apart, N = m.catchNear;
  // What he carried before he went up for it.
  if (N) { if (!cut) { A.x = N.x; A.y = N.y; A.vx = N.vx; A.vy = N.vy; A.cx = N.cx; A.cy = N.cy; A.id = N.id; A.ax = N.ax; A.ay = N.ay; A.on = N.on; } m.catchNear = null; }
  trim(A, C, m, F, f, m.intent.x, m.intent.y, dt, cut);
}

// A defender near the catch who is not going up for it.
export function stepNear(m, F, f, dt, cut) {
  const I = m.intent, C = m.catcher, live = !!f.duel && f.duel.live;
  // Only the man the simulation sent up gets a hand up.
  if (live && f.air && I.over === "right" && !(C && C.mode) && Math.hypot(I.x - f.tx, I.y - f.ty) < 2.4 && f.left < 0.35) { I.over = ""; I.hands.reach = 0; }
  if (C && C.mode && !C.lane && trims(f)) return;
  let N = m.catchNear;
  if (cut && N) { wipe(N); }
  const p = m.it.p;
  const on = windowOf(f, F.play) > 0 && nearBall(f, m.it) && !(p.rush && p.rush.phase !== "dropped") && !m.it.v && !I.partner;
  if (!on && !N) return;
  if (!N) N = m.catchNear = make();
  if (on) trim(N, null, m, F, f, I.x, I.y, dt, cut);
  else {
    // Home again.
    const n = Math.hypot(N.x, N.y), g = n > 0 ? Math.max(0, n - (0.4 + 0.15 * I.speed) * dt) / n : 0;
    N.x *= g; N.y *= g; N.vx = N.vy = 0; N.on = 0;
  }
  if (!on && !N.x && !N.y) { m.catchNear = null; return; }
  I.x += N.x; I.y += N.y;
  if ((!m.layer || m.layer === "loco") && Math.abs(N.x) + Math.abs(N.y) > 0.03) m.layer = "contest";
}
