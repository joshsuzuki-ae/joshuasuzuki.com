// A contested pass on snaps with solid bodies. The simulation says who
// goes up for it, where and how (s.reaches) and, once it has happened,
// what came of it (s.ballTouch). From that this settles one point in the
// world where the hands and the drawn ball meet, and reads each man's
// part in it. While the ball flies only the reaches are read.
import * as engine from "../../../../js/sim/catch-body.js";
import { isSolid, bulkOf, gapOf, touchAt, bumpAt } from "../../solid-read.js";
import { clamp, lerp, wrap, smooth, damp } from "../../locomotion/math.js";
import { flightAt, flightVel, itemOf, arrival } from "./flight.js";
import { BENDS, paceX, paceY } from "./drawn.js";
import { sizeOf } from "./body.js";
import { heightFor } from "./styles.js";

const K = engine.CATCH_BODY || {};
export const CONTEST = {
  on: true,
  lead: 0.5, // seconds before the touch the hands start up
  rise: 0.14, // seconds they take to get up
  strike: 0.12, // seconds a single hand drives in over
  down: 0.34, // seconds after the touch the hands are down by
  fight: 0.16, // seconds a defender keeps a hand on a caught ball
  step: 0.42, // furthest a defender steps off his spot, in yards
  bend: 0.45, // furthest the drawn ball leaves the end of its arc
  give: 0.12, // furthest a receiver backs off a ball that comes down on him
  early: 0.5, // seconds before the touch a receiver's hands start up
  // Whether the engine writes these records at all.
  told: typeof engine.arriveCatch === "function",
};

const KINDS = new Set(["breakup", "contest", "catch", "pick"]);
const idOf = (v) => (v && typeof v === "object" ? v.id || "" : v || "");
const fin = (r) => !!r && Number.isFinite(r.x + r.y + r.z + r.t);
const ours = (k) => !!k && !k.lane && KINDS.has(k.kind) && fin(k);
const knob = (k, d) => (Number.isFinite(K[k]) ? K[k] : d);

// Whether contests on this snap are drawn from the engine's records.
export const contests = (s) => CONTEST.on && CONTEST.told && K.on !== false && isSolid(s) && Array.isArray(s.reaches);

// The contest reach `id` has under way at `t`, or ended within `after`.
export function contestReach(s, id, t, after = 0) {
  const L = s.reaches;
  if (!L) return null;
  for (let i = L.length - 1; i >= 0; i--) {
    const r = L[i];
    if (r.id !== id || r.kind !== "contest" || r.t0 > t + 1e-6) continue;
    const end = Number.isFinite(r.t1) ? r.t1 : r.t + 0.3;
    if (t <= Math.max(end, r.t) + after && fin(r)) return r;
  }
  return null;
}

const spot = () => ({ id: "", it: null, r: null, x: 0, y: 0, vx: 0, vy: 0, at: -1, px: 0, py: 0, pvx: 0, pvy: 0, arm: 0.6, mid: 1.58, wide: 0.22, far: 0, face: 0, ix: 0, iy: 0, iz: 0, led: false, run: 0, open: 9, cx: 0, cy: 0 });

function duelOf(f) {
  return (f.duel ||= {
    live: false, on: false, key: NaN, of: null, clock: 0, t: 0, left: 0, set: false, play: "",
    at: [0, 0, 0], raw: [0, 0, 0], vel: [0, 0, 0], aim: { x: 0, y: 0, z: 0, t: 0, w: 0, over: 0.3, key: 0 }, age: 0,
    rec: spot(), foes: [spot(), spot(), spot()], n: 0, shared: 0, ang: NaN, sx: 0, sy: 0,
    touch: null, kind: "", by: "", def: "", off: "", force: 0, part: "", out: [0, 0, 0], nx: 0, ny: 0, gap: 9, met: false, hand: [0, 0, 0],
  });
}

function clear(D, f) {
  D.key = f.key; D.of = f.of; D.on = D.set = D.met = false; D.n = 0; D.shared = 0; D.aim.w = 0; D.aim.key = f.key; D.age = 0; D.ang = NaN; D.sx = D.sy = 0;
  D.touch = null; D.kind = D.by = D.def = D.off = D.part = D.play = ""; D.force = 0; D.gap = 9; D.nx = D.ny = 0;
  D.rec.id = ""; D.rec.at = -1; D.rec.it = null;
  for (const q of D.foes) { q.id = ""; q.it = q.r = null; q.at = -1; }
}

// Seconds into the flight a record's moment falls. The engine settles a
// catch on its first step past the end of the arc.
function moment(f, t) {
  const e = t - f.key;
  return e > f.T - 0.04 ? f.T : Math.max(0.05, e);
}

const ghost = { x: 0, y: 0, vx: 0, vy: 0, face: 0 };
function take(q, it, F, f) {
  const p = it.p;
  if (q.id !== p.id) { q.id = p.id; q.at = -1; }
  q.it = it;
  const m = F.last(p.id), k = f.scale;
  if (m && m.sk) { const z = sizeOf(m.sk); q.arm = z.arm * m.frame.k; q.mid = z.usual * m.frame.k; q.wide = z.wide * m.frame.k; }
  else { q.arm = 0.6 * k; q.mid = 1.58 * k; q.wide = 0.22 * k; }
  return m;
}
// What he is drawn off his place by, apart from the lead between steps.
const offX = (it, F) => it.x - it.p.x - (it.p.vx || 0) * (F.ctx.lead || 0);
const offY = (it, F) => it.y - it.p.y - (it.p.vy || 0) * (F.ctx.lead || 0);

function foresee(D, q, it, F, f, left, r, cut) {
  const s = F.play, p = it.p, vx = paceX(it), vy = paceY(it);
  const m = take(q, it, F, f);
  const told = Number.isFinite(r.rx + r.ry);
  if (told) { q.px = r.rx; q.py = r.ry; q.pvx = vx; q.pvy = vy; }
  else if (q.at !== s.t) {
    const g = it === f.rec && f.recT === s.t ? f.recAt : arrival(f, s, p, ghost, false);
    q.at = s.t; q.px = g.x; q.py = g.y; q.pvx = g.vx; q.pvy = g.vy;
  }
  // Near the end, where he is going now says more than the forecast. So
  // it does when the man taking it edges him off the ball.
  const w = told ? smooth(0.12, 0.03, left) : D.play === "pick" ? 1 : smooth(0.3, 0.1, left);
  q.x = lerp(q.px + offX(it, F), it.x + vx * left, w); q.y = lerp(q.py + offY(it, F), it.y + vy * left, w);
  q.vx = lerp(q.pvx, vx, w); q.vy = lerp(q.pvy, vy, w);
  // Which way his chest will face, and where he likes to take it. (What
  // was drawn before a cut says nothing of that.)
  const C = !cut && m && m.catcher && m.catcher.mode === "go" && m.catcher.key === f.key && !m.catcher.fresh ? m.catcher : null;
  q.led = !!C;
  if (C) {
    const S = C.S, k = m.frame.k, side = C.style === "contest" ? -C.foeSide : C.side;
    const ch = C.chest - (C.duel && C.duel.on ? C.duel.turn : 0);
    const ix = S.at[0] * side * q.arm, iz = S.at[2] * q.arm, c = Math.cos(ch), n = Math.sin(ch);
    const hc = Math.cos(C.face), hn = Math.sin(C.face);
    q.face = ch;
    q.cx = (C.mz * hc - C.mx * hn) * k; q.cy = (C.mz * hn + C.mx * hc) * k;
    q.ix = iz * c - ix * n + q.cx; q.iy = iz * n + ix * c + q.cy;
    q.iz = (heightFor(S, f.z, C.g, f.dice2) - f.z) * k;
  } else {
    const src = Math.atan2(-f.uy, -f.ux), sp = Math.hypot(q.vx, q.vy), run = Math.atan2(q.vy, q.vx);
    q.face = sp > 1 ? run + wrap(src - run) * Math.max(0.6, clamp((5.5 - sp) / 2, 0, 1)) : src;
    q.cx = q.cy = 0;
    q.ix = Math.cos(q.face) * 0.7 * q.arm; q.iy = Math.sin(q.face) * 0.7 * q.arm; q.iz = 0.12 * f.scale;
  }
}

// Where the defender will be. The engine closes him onto a spot beside
// the ball or the receiver, as his play asks.
function foreseeFoe(D, q, it, F, f, left, cut) {
  take(q, it, F, f);
  const r = q.r, p = it.p, vx = paceX(it), vy = paceY(it), R = D.rec.it ? D.rec : null;
  let x = it.x + vx * left, y = it.y + vy * left;
  const play = r.play;
  if (Number.isFinite(r.ax + r.ay)) {
    const w = smooth(0.12, 0.03, left);
    x = lerp(r.ax + offX(it, F), x, w); y = lerp(r.ay + offY(it, F), y, w);
  } else if (KINDS.has(play) && left > 0) {
    const body = R ? (knob("body", 0.54) * gapOf(p, R.it.p)) / 0.6 : 0.54;
    const cx = R ? R.x : D.raw[0], cy = R ? R.y : D.raw[1];
    let ux = x - cx, uy = y - cy, n = Math.hypot(ux, uy);
    const his = play === "contest" || play === "catch";
    let g = play === "contest" ? body : clamp(n, body + 0.08, Math.max(body + 0.08, knob("show", 0.72)));
    if (his && R && (r.x !== f.tx || r.y !== f.ty)) {
      // There the point he reaches for lies part way to his spot.
      const part = play === "contest" ? 0.45 : 0.2, sx = f.tx + (r.x - f.tx) / part, sy = f.ty + (r.y - f.ty) / part;
      const tx = sx - (cx - offX(R.it, F)), ty = sy - (cy - offY(R.it, F)), tn = Math.hypot(tx, ty);
      if (tn > body * 0.6 && tn < body + 0.6) {
        const w = smooth(0.08, 0.25, left);
        ux = lerp(ux / (n || 1), tx / tn, w); uy = lerp(uy / (n || 1), ty / tn, w); n = Math.hypot(ux, uy);
        if (play === "catch") g = clamp(tn, body + 0.08, Math.max(body + 0.08, knob("show", 0.72)));
      }
    }
    if (n < 0.1) { ux = it.x - cx; uy = it.y - cy; n = Math.hypot(ux, uy); }
    if (n < 1e-3) { ux = f.ux; uy = f.uy; n = 1; }
    ux /= n; uy /= n;
    let gx, gy;
    if (R && his) { gx = cx + ux * g; gy = cy + uy * g; }
    else {
      const off = play === "pick" ? knob("take", 0.24) : knob("swat", 0.5);
      gx = D.raw[0] + ux * off; gy = D.raw[1] + uy * off;
      if (R) {
        let nx = gx - cx, ny = gy - cy;
        const d = Math.hypot(nx, ny);
        if (d < body) { if (d < 0.05) { nx = ux; ny = uy; } else { nx /= d; ny /= d; } gx = cx + nx * body; gy = cy + ny * body; }
      }
    }
    // As much of that as his burst can still make up.
    const mx = gx - x, my = gy - y, ml = Math.hypot(mx, my), most = 0.5 * knob("burst", 12) * left * left + 1.5 * left;
    const k = ml > most ? most / ml : 1;
    x += mx * k; y += my * k;
  }
  q.x = x; q.y = y; q.vx = vx; q.vy = vy;
  // How far round from his run he can open his chest at this pace.
  const sp = Math.hypot(vx, vy), m = cut ? null : F.last(p.id), C = m && m.catcher && m.catcher.mode === "go" ? m.catcher : null;
  q.run = m ? wrap(m.intent.face - (C ? C.turned : 0)) : Math.atan2(vy, vx);
  q.open = sp > 3 ? lerp(9, 2.2, smooth(3, 7.5, sp)) : 9;
}

// How far from his middle a man's hands meet a ball at `z` without strain.
function span(q, z, two) {
  const up = (z - q.mid) / q.arm, high = Math.max(0, Math.abs(up) - 0.4);
  return q.arm * ((two ? 0.95 : 1.2) - 0.35 * Math.min(1, high));
}
// How near his middle it may come without being inside him.
const inner = (q, z) => lerp(q.wide + 0.3 * q.arm, 0.3 * q.arm, smooth(0.7, 1.2, (z - q.mid) / q.arm));
// And how near the receiver can take it in front of his chest.
const close = (q, z) => lerp(q.wide + 0.28 * q.arm, 0.3 * q.arm, smooth(0.7, 1.2, (z - q.mid) / q.arm));

const goal = [0, 0, 0];
const W = { ox: 0, oy: 0, rx: 0, ry: 0, face: 0, fx: 1, fy: 0, slack: 0.5, X: null, lo: 0, hi: 0, wx: 1, most: 1, was: NaN, k: 1, side: 1, open: 0, keep: 0.12, run: 0, turn: 9,
  in: 0, out: 0, wo: 1, give: 0, go: 0, room: 0, sx: 0, sy: 0, cap: 1, pref: 0.6 };

// The step the man whose ball it is takes to meet it at (x, y): back off
// one that comes down on him, out after one beyond his reach.
function shift(x, y) {
  W.sx = W.sy = 0;
  if (!W.give && !W.go) return;
  let dx = x - W.ox, dy = y - W.oy, d = Math.hypot(dx, dy), n = 0;
  if (d < W.in) n = -Math.min(W.give, W.in - d);
  else if (d > W.out) n = Math.min(W.go, d - W.out);
  if (!n) return;
  if (d < 0.05 * W.k) { dx = W.fx; dy = W.fy; d = 1; }
  W.sx = (dx / d) * n; W.sy = (dy / d) * n;
  if (W.X) {
    // Short of the other man.
    const gx = W.X.x - W.ox, gy = W.X.y - W.oy, g = Math.hypot(gx, gy);
    if (g > 1e-3) {
      const into = (W.sx * gx + W.sy * gy) / g, room = Math.max(0, g - W.room);
      if (into > room) { W.sx -= (gx / g) * (into - room); W.sy -= (gy / g) * (into - room); }
    }
  }
}

function cost(D, x, y) {
  shift(x, y);
  const ox = W.ox + W.sx, oy = W.oy + W.sy, dx = x - ox, dy = y - oy, k = W.k;
  const b = Math.hypot(x - D.raw[0], y - D.raw[1]) / k;
  let c = 0.6 * (b + 2 * b * b) + W.pref * Math.hypot(x - W.rx, y - W.ry) / k;
  if (W.give || W.go) {
    const d = Math.hypot(dx, dy) / k, lo = W.in / k, hi = W.out / k;
    if (d < lo) c += W.wo * (24 * (lo - d) * (lo - d) + (lo - d));
    if (d > hi) c += W.wo * (8 * (d - hi) * (d - hi) + (d - hi));
    c += 1.2 * Math.hypot(W.sx, W.sy) / k;
  }
  const a = Math.atan2(dy, dx);
  const off = Math.max(0, Math.abs(wrap(a - W.face)) - W.slack);
  c += 0.5 * off * off;
  if (W.X) {
    const d = Math.hypot(x - W.X.x, y - W.X.y) / k, lo = W.lo / k, hi = W.hi / k;
    if (d < lo) c += 6 * (lo - d) * (lo - d) * 4 + (lo - d);
    if (d > hi) c += W.wx * (8 * (d - hi) * (d - hi) + (d - hi));
    if (W.turn < 9) {
      // Not behind a man running too fast to come round.
      const back = Math.max(0, Math.abs(wrap(Math.atan2(y - W.X.y, x - W.X.x) - W.run)) - W.turn);
      c += Math.min(1, W.wx + 0.3) * (0.5 * back + 0.6 * back * back);
    }
    const gap = Math.hypot(W.X.x - ox, W.X.y - oy);
    if (gap > 0.05) {
      // Not round the far side of either man, where the other would
      // have to reach through him, nor squeezed in between two bodies.
      const ux = (W.X.x - ox) / gap, uy = (W.X.y - oy) / gap;
      const al = dx * ux + dy * uy, ac = Math.abs(dx * uy - dy * ux);
      const near = 1 - smooth(1.1, 1.7, gap / k);
      const behind = Math.max(0, 0.15 * gap - al) / k, past = Math.max(0, al - 0.85 * gap) / k;
      const wide = 1 - smooth(0.3, 0.7, ac / k);
      c += W.side * near * wide * (1.2 * behind + 3 * behind * behind);
      c += near * wide * (1.5 * past + 4 * past * past);
      const tight = Math.max(0, W.open - ac) / k;
      if (al > 0 && al < gap) c += near * 4 * tight * tight;
    }
  }
  if (b > W.most) c += 4 * (b - W.most);
  // Keep to the side chosen.
  if (W.was === W.was) c += W.keep * Math.abs(wrap(a - W.was));
  return c;
}

const B = { c: 0, x: 0, y: 0 };
// Tries (x, y), drawn in to no further off the arc than reads as the same throw.
function tryAt(D, x, y) {
  const bx = x - D.raw[0], by = y - D.raw[1], b = Math.hypot(bx, by);
  if (b > W.cap) { x = D.raw[0] + (bx * W.cap) / b; y = D.raw[1] + (by * W.cap) / b; }
  const c = cost(D, x, y);
  if (c < B.c) { B.c = c; B.x = x; B.y = y; }
}

// The point the hands meet the ball at. It stays near the end of the arc,
// in front of the man whose ball it is and where the other can get a
// hand to it. On a catch the receiver's hands come first.
function settle(D, f) {
  const k = f.scale, A = D.foes[0], R = D.rec.it ? D.rec : null, play = D.play;
  const o = goal;
  o[0] = D.raw[0]; o[1] = D.raw[1]; o[2] = D.raw[2];
  const his = play === "contest" || play === "catch";
  A.far = Math.hypot(o[0] - A.x, o[1] - A.y);
  let share = 0;
  if (R) {
    R.far = Math.hypot(o[0] - R.x, o[1] - R.y);
    share = his ? 1 - smooth(1.9, 2.4, R.far) : play === "pick" ? 0 : 1 - smooth(0.9, 1.5, R.far);
  }
  D.shared = share; D.sx = D.sy = 0;
  if (!BENDS) return o;
  const mine = !!R && share >= 0.5, O = mine ? R : A, X = mine ? A : R;
  const lift = f.T > 0.45 ? (mine ? clamp(R.iz, -0.1 * k, 0.36 * k) : play === "pick" ? 0.08 * k : 0.12 * k) : 0;
  o[2] = clamp(D.raw[2] + lift, 0.9 * k, 2.35 * k);
  const src = Math.atan2(-f.uy, -f.ux);
  const to = O.far > 0.05 ? Math.atan2(D.raw[1] - O.y, D.raw[0] - O.x) : src;
  const lo = mine ? close(O, o[2]) : inner(O, o[2]), hi = Math.max(lo + 0.05 * k, span(O, o[2], mine || play === "pick"));
  W.k = k; W.ox = O.x; W.oy = O.y;
  // His hands go out from his chest, which hangs off his root.
  if (mine) { W.ox += R.cx * 0.6; W.oy += R.cy * 0.6; }
  W.X = X; W.was = D.ang; W.cap = CONTEST.bend * k; W.most = CONTEST.bend * 0.8; W.turn = mine ? A.open : 9; W.run = A.run;
  W.keep = lerp(0.12, 0.6, smooth(0.4, 0.15, D.left));
  W.in = lo; W.out = hi; W.give = W.go = 0;
  if (mine) {
    W.face = R.face; W.slack = 0.45;
    // A little toward where he would take it alone.
    const far = smooth(0.5, 1.2, R.far);
    W.rx = lerp(R.x + R.ix, D.raw[0], far); W.ry = lerp(R.y + R.iy, D.raw[1], far);
    W.pref = 0.5;
    W.wx = play === "contest" ? 0.5 : play === "catch" ? 0.3 : 1.4;
    W.wo = play === "catch" ? 2 : play === "contest" ? 1.2 : 0.8;
    // He gives a little ground to a ball that comes down on him, and
    // steps out after one well off him.
    W.give = CONTEST.give * k; W.go = (play === "catch" ? 0.5 : 0.45) * k;
    W.room = (A.wide + R.wide) * 1.2;
  } else {
    W.face = src + clamp(wrap(to - src), -2.6, 2.6) * 0.7 * smooth(0.1, 0.4, O.far);
    W.slack = 0.6;
    W.rx = D.raw[0]; W.ry = D.raw[1]; W.pref = 0.6;
    W.wx = 0;
  }
  W.fx = Math.cos(W.face); W.fy = Math.sin(W.face);
  if (X) {
    W.lo = inner(X, o[2]) - 0.02 * k;
    // What his step and lean make up.
    W.hi = span(X, o[2], false) + (play === "contest" ? 0.35 : 0.2) * k;
    W.side = mine ? (play === "contest" ? 0.6 : play === "catch" ? 0.6 : 1) : 0.5;
    W.open = (O.wide + X.wide) * lerp(0.75, 0.35, smooth(0.5, 1.1, (o[2] - O.mid) / O.arm));
  }
  const mid = mine ? clamp(Math.hypot(R.ix, R.iy), lo, hi) : clamp(O.far, lo, hi);
  const N = 24;
  B.c = Infinity; B.x = D.raw[0]; B.y = D.raw[1];
  if (mine) {
    tryAt(D, D.raw[0], D.raw[1]);
    for (let i = 0; i < N; i++) {
      const a = W.face + ((i - N / 2) / N) * 2 * Math.PI, ca = Math.cos(a), sa = Math.sin(a);
      for (let j = 0; j < 4; j++) {
        const r = j === 0 ? lo : j === 1 ? Math.max(0.1 * k, lo - W.give) : j === 2 ? lerp(lo, hi, 0.6) : hi + W.go * 0.6;
        if (j === 3 && R.far < hi) break;
        tryAt(D, W.ox + ca * r, W.oy + sa * r);
      }
      for (let j = 1; j <= 2; j++) tryAt(D, D.raw[0] + ca * W.cap * j * 0.5, D.raw[1] + sa * W.cap * j * 0.5);
    }
    for (let st = 0.08 * k; st > 0.008 * k; st /= 2) {
      const x = B.x, y = B.y;
      tryAt(D, x + st, y); tryAt(D, x - st, y); tryAt(D, x, y + st); tryAt(D, x, y - st);
    }
    shift(B.x, B.y);
    D.sx = W.sx; D.sy = W.sy;
  } else {
    for (let i = 0; i < N; i++) {
      const a = W.face + ((i - N / 2) / N) * 2 * Math.PI;
      for (let j = 0; j < 3; j++) {
        const r = j === 0 ? mid : j === 1 ? lerp(mid, hi, 0.8) : lerp(mid, lo, 0.7);
        tryAt(D, O.x + Math.cos(a) * r, O.y + Math.sin(a) * r);
      }
    }
    const ba = Math.atan2(B.y - O.y, B.x - O.x), br = Math.hypot(B.x - O.x, B.y - O.y);
    let at = ba;
    for (let st = Math.PI / N; st > 0.02; st /= 2) {
      for (const s of [-1, 1]) {
        const a = at + s * st, was = B.c;
        tryAt(D, O.x + Math.cos(a) * br, O.y + Math.sin(a) * br);
        if (B.c < was) at = a;
      }
    }
  }
  D.ang = Math.atan2(B.y - W.oy - D.sy, B.x - W.ox - D.sx);
  o[0] = B.x; o[1] = B.y;
  return o;
}

function rawOf(D, f, r) {
  if (D.t >= f.T) {
    // Settled at arrival, the ball is at the end of its arc.
    flightAt(f, D.t, D.raw);
    return;
  }
  D.raw[0] = r.x + f.bx; D.raw[1] = r.y + f.by;
  D.raw[2] = r.z * (f.lift ? f.lift.scale : 1);
}

// Once a frame, after stepFlight().
export function stepDuel(F, f, dt, cut) {
  const s = F.play;
  if (!f.on || f.flip || !contests(s)) { if (f.duel) { f.duel.live = f.duel.on = false; f.duel.aim.w = 0; } return null; }
  const D = duelOf(f);
  if (cut || D.key !== f.key || D.of !== f.of || (f.air && D.kind)) clear(D, f);
  D.live = true;
  const clock = (D.clock = s.t - f.skew);
  if (f.air) {
    // Who is going up for it. The first named leads.
    const L = s.reaches;
    for (let i = 0; i < L.length; i++) {
      const r = L[i];
      if (r.kind !== "contest" || r.t0 > clock + 1e-6 || r.t < f.key || !fin(r)) continue;
      // Called off before the ball got there.
      if (r.t - f.key < f.T - 0.06) continue;
      let q = foeOf(D, r.id);
      if (!q) {
        if (D.n >= D.foes.length) continue;
        const it = itemOf(F, r.id);
        if (!it || it.p.side !== "D") continue;
        q = D.foes[D.n++]; q.id = r.id; q.at = -1; q.it = it;
      }
      q.r = r;
    }
    for (let j = 0; j < D.n; j++) {
      const q = D.foes[j];
      q.it = itemOf(F, q.id);
      if (!q.it) { D.foes.splice(j, 1); D.foes.push(q); q.id = ""; q.r = null; D.n--; j--; }
    }
    if (!D.n) { D.on = D.set = false; D.aim.w = 0; return D; }
    const A = D.foes[0];
    D.play = KINDS.has(A.r.play) ? A.r.play : "";
    D.t = moment(f, A.r.t);
    D.left = Math.max(0, D.t - f.now);
    rawOf(D, f, A.r);
    const wid = idOf(A.r.with), rit = (wid && itemOf(F, wid)) || f.rec;
    if (rit && rit.p.side !== "D") foresee(D, D.rec, rit, F, f, D.left, A.r, cut);
    else { D.rec.it = null; D.rec.id = ""; }
    for (let j = 0; j < D.n; j++) foreseeFoe(D, D.foes[j], D.foes[j].it, F, f, D.left, cut);
    flightVel(f, D.t, D.vel);
    const sx = D.sx, sy = D.sy, o = settle(D, f);
    const e = !D.set || cut ? 1 : damp(lerp(0.06, 0.02, smooth(0.3, 0.08, D.left)), dt);
    // No faster across than hands can follow.
    const mv = Math.hypot(o[0] - D.at[0], o[1] - D.at[1]) * e, cap = lerp(2.5, 5, smooth(0.25, 0.1, D.left)) * f.scale * dt;
    if (e < 1 && mv > cap) { const q = cap / mv; for (let i = 0; i < 2; i++) o[i] = D.at[i] + (o[i] - D.at[i]) * q; }
    const had = D.left + (D.set ? D.age : 0);
    D.aim.over = had > CONTEST.lead - 0.06 ? CONTEST.lead : Math.max(0.16, had);
    D.age += dt;
    D.sx = sx + (D.sx - sx) * e; D.sy = sy + (D.sy - sy) * e;
    for (let i = 0; i < 3; i++) D.at[i] += (o[i] - D.at[i]) * e;
    D.set = D.on = true;
    D.aim.x = D.at[0]; D.aim.y = D.at[1]; D.aim.z = D.at[2]; D.aim.t = D.t;
    D.aim.w = cut ? 1 : Math.min(1, D.aim.w + dt / Math.max(0.02, Math.min(0.12, D.left * 0.5)));
    if (D.left < 0.06) D.aim.w = 1;
    if (D.rec.it) between(D, D.rec.x, D.rec.y, A.x, A.y);
    else D.gap = 9;
    return D;
  }
  D.aim.w = 0;
  if (!D.kind) {
    // The flight is over, so the touch may be read.
    const k = touchAt(s, Math.max(clock, s.t) + 0.05);
    D.kind = "-";
    if (ours(k) && k.t >= f.key - 0.01) {
      D.touch = k; D.kind = k.kind; D.by = idOf(k.by); D.part = k.part || "hand";
      D.force = Number.isFinite(k.force) ? clamp(k.force, 0, 1) : 0.6;
      const a = itemOf(F, D.by), b = itemOf(F, idOf(k.with));
      let def = a && a.p.side === "D" ? a : b && b.p.side === "D" ? b : null;
      let off = a && a.p.side !== "D" ? a : b && b.p.side !== "D" ? b : null;
      if (!def && D.n) def = itemOf(F, D.foes[0].id);
      if (!off && (k.kind === "contest" || D.n)) off = f.rec;
      D.def = def ? def.p.id : ""; D.off = off ? off.p.id : "";
      const o = k.out;
      D.out[0] = o ? o.vx || 0 : 0; D.out[1] = o ? o.vy || 0 : 0; D.out[2] = o ? o.vz || 0 : 0;
      D.t = moment(f, k.t);
      if (!D.set) {
        rawOf(D, f, k);
        flightVel(f, D.t, D.vel);
        for (let i = 0; i < 3; i++) D.at[i] = D.raw[i];
        D.play = k.kind;
        if (def && (!f.seen || k.kind === "catch" || k.kind === "pick")) {
          // Cut in after it: where it would have been met.
          const A = D.foes[0], ago = Math.min(f.since, 0.5);
          D.n = 1; A.r = contestReach(s, def.p.id, k.t, 0.1) || k;
          stand(A, def, F, f, ago, A.r.ax, A.r.ay);
          if (off) stand(D.rec, off, F, f, ago, A.r.rx, A.r.ry); else { D.rec.it = null; D.rec.id = ""; }
          const o = settle(D, f);
          for (let i = 0; i < 3; i++) D.at[i] = o[i];
        } else D.at[2] = clamp(D.at[2], 0.8 * f.scale, 2.5 * f.scale);
      }
      for (let i = 0; i < 3; i++) D.hand[i] = D.at[i];
      D.met = Number.isFinite(k.cx + k.cy);
      if (def && off) {
        between(D, off.x, off.y, def.x, def.y);
        const B = bumpAt(s, def.p.id, k.t + 0.05, 0.3);
        if (B && (B.a === off.p.id || B.b === off.p.id)) { D.met = true; if (Number.isFinite(B.force)) D.force = Math.max(D.force, clamp(B.force, 0, 1)); }
      }
      D.on = true;
      if (f.loose) {
        f.touched = true;
        for (let i = 0; i < 3; i++) f.meet[i] = D.at[i];
      }
    }
  }
  return D;
}

function stand(q, it, F, f, ago, x, y) {
  take(q, it, F, f);
  q.vx = paceX(it); q.vy = paceY(it);
  const told = Number.isFinite(x + y) && Math.hypot(x - it.x, y - it.y) < 6;
  q.x = told ? x : it.x - q.vx * ago; q.y = told ? y : it.y - q.vy * ago;
  q.face = Math.atan2(-f.uy, -f.ux); q.led = false; q.open = 9; q.cx = q.cy = 0;
  q.ix = -f.ux * 0.7 * q.arm; q.iy = -f.uy * 0.7 * q.arm; q.iz = 0.12 * f.scale;
}

function between(D, rx, ry, dx, dy) {
  const x = dx - rx, y = dy - ry, n = Math.hypot(x, y);
  D.gap = n;
  if (n > 1e-3) { D.nx = x / n; D.ny = y / n; } else { D.nx = 1; D.ny = 0; }
}

// The duel under way on this flight, or null.
export const duelOn = (f) => (f.duel && f.duel.live && f.duel.on ? f.duel : null);
export const duelsLive = (f) => !!(f.duel && f.duel.live);

export function foeOf(D, id) {
  for (let j = 0; j < D.n; j++) if (D.foes[j].id === id) return D.foes[j];
  return null;
}

// ---------------------------------------------------------------- one man
export function createPart() {
  return { on: false, D: null, r: null, m: null, play: "", w: 0, kind: "", force: 0, nx: 0, ny: 0, gap: 9, other: "", left: 0,
    one: -1, two: 1, brace: 0, age: 0, span: 0.45, hop: 0, set: false, posed: false, took: false, fresh: true,
    at: [0, 0, 0], c0: [0, 0, 0], thru: [0, 0, 0], hand: [0, 0, 0], was: [0, 0, 0],
    jolt: 1, chest: 0, turn: 0, twist: 0, way: 0, off: 0, gx: 0, gy: 0, px: 0, py: 0, face: 0, lunge: 0, shared: 0, lead: 0, tug: 0, lag: 0, bw: 0, bt: [0, 0, 0], arm: null, held: null, room: 0 };
}
export function joinDuel(C, D, m) {
  const J = (C.duel ||= createPart());
  J.on = true; J.D = D; J.r = null; J.m = m; J.play = D.play; J.w = 0; J.kind = ""; J.force = 0; J.other = "";
  J.one = -1; J.two = 1; J.brace = J.age = J.hop = J.way = J.off = J.lunge = J.gx = J.gy = J.px = J.py = J.turn = J.twist = J.shared = J.tug = J.left = J.bw = J.lag = 0;
  J.jolt = 1; J.set = J.took = J.posed = false; J.arm = J.held = null; J.room = 0; J.fresh = true; J.nx = J.ny = 0; J.gap = 9; J.lead = C.lead;
  return J;
}
export function leaveDuel(C) {
  const J = C.duel;
  if (J) { if (J.m && J.D && J.m.deflectAt === J.D.hand) J.m.deflectAt = null; J.on = false; J.D = J.r = J.m = null; J.kind = ""; }
  C.duelAt = null;
}
export const partOf = (C) => (C.duel && C.duel.on ? C.duel : null);

// What came of it for this man. (nx, ny) points from him to the other;
// `gap` is in touching distances of the two bodies.
export function closePart(J, C, m, F, f) {
  const D = J.D, id = m.id;
  J.kind = "miss"; C.duelAt = null;
  if (!D || !D.touch) return J;
  const mine = C.def ? D.def === id : D.off === id || f.taker === id;
  if (!mine) return J;
  J.kind = D.kind; J.force = D.force;
  J.other = C.def ? D.off : D.def;
  const sg = C.def ? -1 : 1, o = J.other ? itemOf(F, J.other) : null;
  J.nx = D.nx * sg; J.ny = D.ny * sg; J.gap = 9;
  if (o) {
    const x = o.x - m.it.x, y = o.y - m.it.y, n = Math.hypot(x, y);
    if (n > 1e-3) { J.nx = x / n; J.ny = y / n; }
    const g = Number.isFinite(D.touch.gap) ? D.touch.gap : n;
    J.gap = g / Math.max(0.4, gapOf(m.it.p, o.p));
    // The lighter man is moved more.
    J.jolt = clamp((2 * bulkOf(o.p).mass) / (bulkOf(o.p).mass + bulkOf(m.it.p).mass), 0.75, 1.25);
  } else { J.other = ""; J.jolt = 1; }
  if (D.touch.out && (J.kind === "breakup" || J.kind === "contest")) m.deflectAt = D.hand;
  return J;
}

// The jolt of the two bodies meeting, `t` seconds after.
export const joltAt = (t) => smooth(0, 0.06, t) * (1 - smooth(0.1, 0.45, t));
// How hard the bodies met, 0..1.
export function struck(J) {
  if (!J.other) return 0;
  const close = 1 - smooth(1.25, 1.8, J.gap);
  if (J.kind === "contest") return Math.min(1.1, (0.65 + 0.35 * J.force) * J.jolt);
  if (J.kind === "catch" || J.kind === "breakup") return (0.35 + 0.4 * J.force) * close * J.jolt;
  return 0;
}
