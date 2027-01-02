// Missed tackles between solid bodies. The man who misses goes down, and
// goes down beside the carrier; the carrier's move is under way as they
// meet.
import { clamp, lerp, smooth, wrap, spring } from "../../locomotion/math.js";
import { isSolid } from "../../solid-read.js";
import { measured } from "../../sim-read.js";

export const PASS = {
  on: true,
  // The man who misses.
  clear: 0.62, // body yards kept between his trunk and the carrier's
  low: 0.42, // and once he is flat on the turf
  turn: 0.9, // most radians he turns off the way he faces
  swing: 0.5, // most radians more he swings off the carrier as he falls
  push: 0.35, // most body yards his body gives way
  fling: 0.22, // most leg lengths he throws himself on
  near: 0.3, // body yards more room he keeps coming in on a man he will miss
  into: 0.24, // seconds a fall takes to take over his body
  yield: 0.08, // half-life of the way he gives
  onset: 0.1, // seconds over which he starts to give way
  fall: 0.38, // most seconds it takes to reach the turf
  // The carrier.
  spinAt: 0.3, // seconds before the meeting a spin begins
  plantAt: 0.18, // and a juke or cut plants
  late: 0.04, // seconds a move told of at the miss takes to gather
  give: 0.08, // seconds a cut of his own takes to make way for it
  roll: 0.1, // seconds after the catch a spin out of it is keyed from
  room: 0.45, // seconds of room a recorded spin needs in live play
  trust: 0.75, // share kept of a long wait foreseen after the catch, which tends to run long
  spinWait: 0.5, // most seconds of that wait a spin is held for
  runRoom: 0.65, // least room credited to an escape on a run, which is laid out with yards to spare
};
export const passing = (s) => PASS.on && isSolid(s) && measured(s);

// ---- Records of a run.
// On a called run the cuts laid out ahead last half a second or less; the
// move at a man who will miss is recorded later and lasts longer.
const lenOf = (r) => (Number.isFinite(r.t1) ? r.t1 - r.t0 : 0.6);
export const onRun = (s) => !!s && !!s.runFit;
export function runEscape(s, r) {
  if (!r || !onRun(s) || (s.qb && r.id === s.qb.id)) return false;
  if (r.on != null) return true;
  if (r.kind !== "cut") return true;
  return lenOf(r) > 0.52;
}
// Seconds from such a move's start to its miss.
export const runLead = (r) => (Number.isFinite(r.at) ? r.at - r.t0 : clamp(lenOf(r) - 0.35, 0, 0.6));
// Whether plain cut `r` falls in the middle of an escape.
export function swamped(s, r) {
  if (!r || r.kind !== "cut" || !onRun(s) || runEscape(s, r)) return false;
  const L = s.moves;
  for (let i = L.length - 1; i >= 0; i--) {
    const o = L[i];
    if (o && o !== r && o.id === r.id && r.t0 > o.t0 - 0.35 && r.t0 < o.t0 + runLead(o) + 0.4 && runEscape(s, o)) return true;
  }
  return false;
}
// The man a move is meant to beat, where its record names him.
export const namedBy = (r) => (r && r.on != null ? r.on.id ?? r.on : null);
// Whether a move's record says when it expects to beat him.
export const told = (r) => !!r && r.on != null && Number.isFinite(r.at);
// Seconds from such a move's start to its miss.
export function toldLead(s, r) {
  const lead = clamp(r.at - r.t0, 0, 1);
  if (onRun(s) || lead <= 0.25) return lead;
  const wait = 0.25 + (lead - 0.25) * PASS.trust;
  return r.kind === "spin" ? Math.min(wait, PASS.spinWait) : wait;
}
// Whether miss `q` is the one move `r` was recorded for.
export const answers = (r, q) => !!q && r.on != null && q.id === namedBy(r) && q.t0 >= r.t0 - 0.05 && q.t0 <= r.t0 + 1.25;
// The move recorded to beat the man of miss `q`, if any.
export function moveFor(moves, q, who) {
  let best = null;
  if (moves) for (let i = 0; i < moves.length; i++) {
    const r = moves[i];
    if (r && r.id === who && answers(r, q) && (!best || r.t0 >= best.t0)) best = r;
  }
  return best;
}

// In live play, the defender a run's escape is most likely meant for.
// (x, y, vx, vy) is the carrier; `lead` seconds remain to the miss.
export function guessFoe(F, me, x, y, vx, vy, side, lead, busy) {
  const v = Math.hypot(vx, vy), h = v > 1 ? Math.atan2(vy, vx) : Math.PI / 2, L = F.items;
  let best = null, top = Infinity;
  for (let i = 0; i < L.length; i++) {
    const it = L[i], p = it.p;
    if (p.side === me || p.down > 0) continue;
    const dx = it.x - x, dy = it.y - y, g = Math.hypot(dx, dy);
    if (g > 5.5) continue;
    const wx = (p.vx || 0) - vx, wy = (p.vy || 0) - vy;
    const then = Math.hypot(dx + wx * lead, dy + wy * lead);
    const rel = wrap(Math.atan2(dy, dx) - h) * side;
    let c = then + 0.5 * g;
    // He comes from the side the carrier leaves, and is closing.
    c += 1.5 * smooth(-0.5, 0.3, rel) * (1 - smooth(2.6, 3.1, rel));
    if (Math.hypot(p.vx || 0, p.vy || 0) < 1.5) c += 1;
    if (c < top && busy && busy(it)) c += 2;
    if (c < top) { top = c; best = it; }
  }
  return best;
}

// ---- The fall.
// The carrier's way past him over the next moments, from his root, in
// body yards: N samples STEP apart.
const N = 13, STEP = 0.05;
const sp = () => ({ x: 0, v: 0 });
export const createBy = () => ({ at: new Float64Array(N * 2), on: false, ox: 0, oy: 0, swing: 0, tuck: 0, dir: 0, side: 1, fling: 0, gap: 0, style: "", from: 0, into: 0.24,
  sx: sp(), sy: sp(), ss: sp(), st: sp(), gx: 0, gy: 0, gs: 0, gt: 0 });
export function resetBy(B) {
  B.ox = B.oy = B.swing = B.tuck = B.gx = B.gy = B.gs = B.gt = 0;
  B.sx.x = B.sx.v = B.sy.x = B.sy.v = B.ss.x = B.ss.v = B.st.x = B.st.v = 0;
}
export const BY_N = N, BY_STEP = STEP;

// Carries both on from where they are: (dx, dy) to the carrier in yards,
// the misser slowing to a stop.
export function foreBy(B, dx, dy, vx, vy, cvx, cvy, k) {
  const v = Math.hypot(vx, vy);
  for (let i = 0; i < N; i++) {
    const u = i * STEP, b = Math.min(u, v / 7), go = b - (v > 0 ? (3.5 * b * b) / v : 0);
    B.at[i * 2] = (dx + cvx * u - vx * go) / k; B.at[i * 2 + 1] = (dy + cvy * u - vy * go) / k;
  }
}
export function setBy(B, i, dx, dy, k) { B.at[i * 2] = dx / k; B.at[i * 2 + 1] = dy / k; }

// Gap from point (x, y) to the segment from (ax, ay) along (ux, uy).
const G2 = new Float64Array(2);
function toSeg(x, y, ax, ay, ux, uy) {
  const l2 = ux * ux + uy * uy, t = l2 > 1e-8 ? clamp(((x - ax) * ux + (y - ay) * uy) / l2, 0, 1) : 0;
  G2[0] = x - ax - ux * t; G2[1] = y - ay - uy * t;
  return Math.hypot(G2[0], G2[1]);
}
// How far his trunk reaches ahead of his hips `u` seconds into the fall.
const reachBy = (u, torso) => torso * Math.sin(lerp(0.7, 1.45, smooth(0, 0.3, u))) + 0.12;
const wantBy = (u) => lerp(PASS.clear, PASS.low, smooth(0.2, 0.45, u));

// What falling along `dir` with `fling` costs in bodies met.
function costOf(B, dir, fling, torso, leg) {
  const c = Math.cos(dir), s = Math.sin(dir);
  let cost = 0;
  for (let i = 0; i < N; i++) {
    const u = i * STEP, on = fling * leg * smooth(0, 0.32, u), r = reachBy(u, torso) + 0.12 * leg;
    const back = 0.45 * leg * smooth(0.05, 0.3, u);
    const d = toSeg(B.at[i * 2], B.at[i * 2 + 1], c * (on - back), s * (on - back), c * (r + back), s * (r + back));
    const lack = wantBy(u) - d;
    if (lack > 0) cost += lack * lack * (i < 2 ? 0.5 : 1);
  }
  return cost;
}

// Chooses the way he falls. `dir` is the way he would, `face` the way his
// body faces, `pref` the side the carrier is on.
export function aimBy(B, dir, face, torso, leg, pref, fling) {
  // Where the carrier is as the two pass.
  let j = 0, gap = Infinity;
  for (let i = 0; i < N; i++) { const d = Math.hypot(B.at[i * 2], B.at[i * 2 + 1]); if (d < gap) { gap = d; j = i; } }
  B.gap = gap;
  const want = clamp(wrap(dir - face), -PASS.turn, PASS.turn);
  let best = want, top = Infinity;
  for (let a = -PASS.turn; a <= PASS.turn + 1e-6; a += PASS.turn / 10) {
    const c = costOf(B, face + a, 0, torso, leg) * 10 + 0.3 * Math.abs(a - want) + 0.4 * Math.abs(a);
    if (c < top - 1e-9) { top = c; best = a; }
  }
  B.dir = wrap(face + best);
  // He comes round to it as he goes down.
  B.from = -best * 0.6;
  B.into = PASS.into + 0.08 * Math.abs(best);
  // Thrown on only as far as the way is clear.
  let f = Math.min(fling, PASS.fling);
  const still = costOf(B, B.dir, 0, torso, leg);
  while (f > 0.02 && costOf(B, B.dir, f, torso, leg) > still + 0.002) f *= 0.6;
  B.fling = f > 0.04 ? f : 0;
  // The carrier's side of that way, a moment after they pass.
  let side = 0;
  for (let i = j; i < Math.min(N, j + 5); i++) side += Math.cos(B.dir) * B.at[i * 2 + 1] - Math.sin(B.dir) * B.at[i * 2];
  B.side = Math.abs(side) > 0.3 ? (side > 0 ? 1 : -1) : pref;
  B.on = true; resetBy(B);
  return B;
}

// Follows the carrier through the fall. (dx, dy) from the root to him and
// (wx, wy) his velocity past it, in body yards. (hx, hy) hips and (nx, ny)
// head of the pose as keyed, from the root.
export function keepBy(B, dir, u, dx, dy, wx, wy, hx, hy, nx, ny, dt, snap, fade) {
  const want = wantBy(u);
  let ox = 0, oy = 0, swing = 0, tuck = 0;
  if (fade > 0 && Math.hypot(dx, dy) < 4) {
    const ux = nx - hx, uy = ny - hy, len = Math.hypot(ux, uy);
    const c = Math.cos(dir), s = Math.sin(dir);
    // Away from the side the carrier passes on.
    const ax = s * B.side, ay = -c * B.side;
    // Now and a little ahead, so he gives way before they meet.
    let lack = 0, px = 0, py = 0;
    for (let i = 0; i < 5; i++) {
      const a = i * 0.06, x = dx + wx * a, y = dy + wy * a, d = toSeg(x, y, hx, hy, ux, uy), l = (want - d) * (1 - i * 0.12);
      if (l > lack) {
        lack = l;
        let qx = d > 1e-3 ? -G2[0] / d : 0, qy = d > 1e-3 ? -G2[1] / d : 0;
        // Never across him.
        const k = smooth(-0.1, 0.4, qx * ax + qy * ay) * smooth(0.05, 0.3, d);
        qx = lerp(ax, qx, k); qy = lerp(ay, qy, k);
        const n = Math.hypot(qx, qy) || 1;
        px = qx / n; py = qy / n;
      }
    }
    if (lack > 0) {
      // The trunk swings off him first; the hips give the rest.
      const x = dx + wx * 0.1 - hx, y = dy + wy * 0.1 - hy;
      const ahead = x * c + y * s, across = (y * c - x * s) * B.side;
      const need = Math.asin(clamp((want - Math.max(0, across)) / Math.max(len, 0.4), 0, 1));
      const sw = Math.min(PASS.swing, need * smooth(0, 0.25, lack) * smooth(-0.1, 0.4, ahead));
      swing = -B.side * sw;
      tuck = smooth(0.05, 0.35, lack);
      const give = Math.min(PASS.push, lack * (1 - 0.5 * (sw / PASS.swing) * smooth(0.05, 0.25, u)));
      ox = px * give; oy = py * give;
    }
  }
  if (snap) {
    B.gx = B.sx.x = B.ox = ox * fade; B.gy = B.sy.x = B.oy = oy * fade;
    B.gs = B.ss.x = B.swing = swing * fade; B.gt = B.st.x = B.tuck = tuck * fade;
    B.sx.v = B.sy.v = B.ss.v = B.st.v = 0;
    return;
  }
  // Room once given is kept a while, so he never sways in and out.
  const back = Math.exp(-dt / 0.6);
  if (Math.hypot(ox, oy) >= Math.hypot(B.gx, B.gy)) { B.gx = ox; B.gy = oy; } else { B.gx *= back; B.gy *= back; }
  B.gs = Math.abs(swing) >= Math.abs(B.gs) ? swing : B.gs * back;
  B.gt = tuck >= B.gt ? tuck : B.gt * back;
  // Eased in, so that the hips never set off with a jerk.
  const give = fade * smooth(0, PASS.onset, u);
  B.ox = spring(B.sx, B.gx * give, PASS.yield, dt); B.oy = spring(B.sy, B.gy * give, PASS.yield, dt);
  B.swing = spring(B.ss, B.gs * fade, PASS.yield * 1.2, dt); B.tuck = spring(B.st, B.gt * fade, 0.08, dt);
}
