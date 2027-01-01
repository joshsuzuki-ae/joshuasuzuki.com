// The quarterback's own motion (qb.js) once the player has taken him out
// of his drop. His hips go where he runs, his shoulders and eyes stay on
// the field, his stride lengthens and his feet follow a cut. Throws on the
// run are shaped by how the throw sits against the run. Everything is read
// from positions, velocities and timestamps.
import { scrambling, freeSince, freeRegains, freeThrown, freeDecel, freeRun, freeEyes, freeOpen, freeHips, freeThrowShape, freeThrowGuess, freeSure, freeNotice, freeWatch } from "../../js/gameday/free-animation.js";
import { clamp, lerp, smooth, wrap, damp } from "./locomotion/math.js";
import { readEscape, fitEscape, leanEscape } from "./layers/drop/escape.js";

const DOWNFIELD = Math.PI / 2;
const hyp = Math.hypot;
const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const about = (a) => DOWNFIELD + wrap(a - DOWNFIELD);

// Whether the throw of this play was made after he broke out.
export { freeThrown };

// This frame's state for him, or null while he has not broken out.
export function freeQb(C, m, F, dt, init, vx, vy) {
  const s = F.play;
  if (init) C.free = null;
  if (!s.free || !scrambling(s) || C.mode === "stance" || (s.throwInfo && C.mode === "after" && !freeThrown(s))) { C.free = null; return null; }
  const Z = (C.free ||= { side: 0, dir: DOWNFIELD, run: 0, vx, vy, hip: 0, chest: 0, lx: 0, ly: 0, cad: 0, duty: 0, dur: 0, h: 0, far: 0.46, g: 0, drop: 0 });
  const v = hyp(vx, vy) / C.k;
  Z.vx = vx; Z.vy = vy;
  if (v > 0.7) Z.dir = Math.atan2(vy, vx);
  readEscape(Z, C, dt, init, s);
  const run = freeRun(Z.soft ? Z.lead : v);
  Z.run = init ? run : Z.run + (run - Z.run) * damp(0.07, dt);
  Z.at = freeSince(s.free);
  // Taken up again, the drop opens his hips as it carries him back.
  const drop = freeRegains(s) && v > 0.7 ? smooth(1.9, 2.5, Math.abs(wrap(Z.dir - DOWNFIELD))) * smooth(1.5, 4, C.v) : 0;
  Z.drop = init ? drop : Z.drop + (drop - Z.drop) * damp(0.1, dt);
  // The stride of a runner: fewer, longer steps with the heels coming up.
  const g = (Z.g = smooth(2.5, 6.5, C.v) * (1 - 0.6 * Z.drop));
  Z.cad = lerp(clamp(2.9 + 0.5 * C.v, 3, 5.6), 4.1 + 0.1 * C.v, g);
  const cyc = 2 / Z.cad, reach = lerp(lerp(0.42, 0.62, smooth(2, 5, C.v)), 0.74, g);
  Z.duty = clamp(reach / Math.max(C.v * cyc, 1e-3), lerp(0.3, 0.22, g), 0.62);
  Z.dur = clamp(cyc * (1 - Z.duty), 0.21, lerp(0.27, 0.33, g));
  Z.h = lerp(lerp(0.07, 0.16, smooth(1.5, 5.5, C.v)), 0.27, g);
  Z.far = lerp(0.46, 0.5, g);
  return fitEscape(Z, C);
}

// Where his eyes go.
export function freeLook(m, F) {
  const s = F.play, p = m.it.p, e = s.qbEyes;
  const a = F.ctx.replay && e && Number.isFinite(e.angle) && !s.tape ? p.facing : freeEyes(s, p);
  return DOWNFIELD + clamp(wrap((Number.isFinite(a) ? a : DOWNFIELD) - DOWNFIELD), -1.5, 1.5);
}

// Hips and chest, unwound about downfield. `setHip`, `setChest`: how he
// stands set. Fills Z.hip and Z.chest.
export function freeTurn(Z, C, look, setHip, setChest) {
  const L = about(look);
  const v = Z.soft ? Math.max(C.v, Z.lead) : C.v;
  const [turn, side] = freeHips(Z.dir, L, v * C.k, Z.side);
  Z.side = side;
  const go = smooth(0.6, 2.2, v), r = Z.run;
  // Running right his hips open a little past square; running left they
  // stay a little shy of it, as a right-hander's do.
  const bias = lerp(-0.3, turn > 0 ? -0.12 : 0.08, r);
  let hip = L + turn * 1.08 + bias * (1 - 0.5 * smooth(1.2, 1.75, Math.abs(turn)));
  hip = DOWNFIELD + clamp(hip - DOWNFIELD, -2.2, 1.75);
  // The chest gives part of the way to the run.
  const want = L - lerp(0.4, 0.15, r) + clamp(hip - L, -2, 2) * 0.22 * r;
  const chest = hip + clamp(want - hip, -1.1, 1.1);
  if (Z.drop > 0.001) {
    const open = DOWNFIELD + (L - DOWNFIELD) * 0.3 - lerp(1.45, 1.75, smooth(1.5, 5.5, C.depth || 0));
    hip = lerp(hip, open, Z.drop);
    Z.hip = lerp(setHip, hip, go); Z.chest = lerp(setChest, lerp(chest, clamp(L - 0.95, open + 0.3, open + 0.7), Z.drop), go);
    return Z;
  }
  Z.hip = lerp(setHip, hip, go); Z.chest = lerp(setChest, chest, go);
  return Z;
}

// Which way round his hips go from `now` to `goal`: through the field,
// unless that is far the longer way.
export function freeWay(now, goal) {
  let d = about(goal) - about(now);
  // Facing away out of a fake, he goes on round the nearer way.
  if (Math.abs(d) > Math.PI && Math.abs(about(now) - DOWNFIELD) > 2.2) d = wrap(d);
  return now + d;
}

const LEAN = [0, 0];
// Lean into the run and against a cut or a stop, added to what he has.
export function freeLean(Z, C) {
  const k = C.k, r = Z.run;
  let x = (C.vx / k) * 0.012 * r + (C.ax / k) * 0.005, y = (C.vy / k) * 0.012 * r + (C.ay / k) * 0.005;
  if (Z.soft) [x, y] = leanEscape(Z, C, LEAN);
  const n = hyp(x, y), q = n > 0.16 ? 0.16 / n : 1;
  Z.lx = x * q; Z.ly = y * q;
  return Z;
}

// ---- Throws.

// Reshapes a throw's style `S` for the run it is made on. `R` from
// freeThrowShape(). Returns `S` itself when he was nearly set.
export function freeStyle(S, R) {
  if (!R || R.k <= 0.02) return S;
  const { flow, across, back, closed } = R, off = Math.max(across, closed * 0.8);
  return {
    ...S, free: R,
    // With the flow he drives through it; across his body the arm does the
    // work from a lower slot; falling away he leans back and finishes high.
    coil: S.coil * (1 - 0.15 * off - 0.1 * back - 0.08 * flow),
    turn: S.turn * (1 + 0.1 * flow - 0.3 * off - 0.25 * back),
    lean: S.lean * (1 + 0.35 * flow - 0.4 * off - 0.6 * back),
    arch: Math.min(Math.max(S.arch, 0.3), S.arch + 0.16 * back + 0.05 * off),
    side: S.side * (1 + 0.3 * off),
    slot: Math.min(Math.max(S.slot, 0.5), S.slot + 0.22 * off - 0.05 * back),
    loft: clamp(S.loft + 0.3 * back + 0.1 * off, 0, 1),
    hold: S.hold * (1 - 0.15 * off),
  };
}

// The run a throw is made on, as of now.
export function freeShapeNow(C, F, aim, ti) {
  const s = F.play;
  if (ti && ti.t !== undefined && s.t > ti.t + 0.05) {
    const [vx, vy] = freeThrowGuess(s, s.qb, ti.qb || s.qb);
    return freeThrowShape(vx, vy, aim, ti.run, freeSure(ti));
  }
  const Z = C.free;
  return freeThrowShape(Z ? Z.vx : C.vx, Z ? Z.vy : C.vy, aim, ti && ti.run, freeSure(ti));
}

// How far his hips stay toward the run through a throw, from `hip`.
export function freePull(R, hip, aim, v, t) {
  if (!R || R.k <= 0) return 0;
  const [rel] = freeOpen(R.dir, aim, 0);
  const on = smooth(1, 4, v) * R.k * (1 - 0.6 * smooth(0.05, 0.5, t));
  // Backing away there is no run to keep the hips on.
  return clamp(aim + rel * 0.85 - hip, -0.85, 0.85) * on * (1 - 0.7 * R.back / Math.max(R.k, 1e-3));
}

// Lean the run adds through a throw, in world axes.
export function freeThrowLean(R, C, t) {
  if (!R) return [0, 0];
  const left = (1 - smooth(0, 0.6, t)) * R.k, a = 0.012 * left;
  return [R.vx * a, R.vy * a];
}

// The quick throw's hips and chest. `T` is throwBody()'s.
export function freeDrive(C, th, T, hipG, chestG, dt, still) {
  const R = th.S.free, rawH = th.aim + T.hip, rawC = th.aim + T.chest;
  if (!th.gone) th.held = (th.held || 0) + dt;
  // Thrown with his chest already past the target, he has no time to wind
  // up: he turns back to square and finishes there.
  if (th.past === undefined) {
    const gap = still ? 0 : wrap(C.chest.x - th.aim);
    th.past = clamp(gap + 0.1, 0, 1.6);
    // Caught facing away, there is too far to go for the hand to lead.
    th.calm = 1 - smooth(1.7, 2.4, Math.abs(gap));
  }
  const sq = smooth(0.2, 1.1, th.past);
  let c = rawC;
  if (!th.gone && !still) c = Math.max(rawC, th.aim - 0.35 - 6 * Math.max(0.05, 0.25 - th.held));
  else if (th.gone && !still && th.t < 0) c = Math.max(rawC, th.aim - 0.2 - 8 * -th.t);
  // He keeps some of the turn he came in with and lets it out after.
  c = lerp(c, th.aim + th.past * 0.35 * (1 - 0.6 * ease(th.t / 0.5)) + clamp(T.chest, -0.3, 1.2) * 0.45 - 0.1, sq);
  const pull = freePull(R, rawH, th.aim, C.v, th.t);
  th.pull = still || th.pull === undefined ? pull : th.pull + (pull - th.pull) * damp(0.05, dt);
  let h = rawH + th.pull;
  h = c - clamp(c - h, -1.05, 1.05);
  const goalH = h + wrap(hipG - h) * T.settle, goalC = c + wrap(chestG - c) * T.settle;
  if (still) { C.hip.x = goalH; C.chest.x = goalC; C.hip.v = C.chest.v = 0; }
  else if (dt > 0) {
    const hot = th.t < 0.25, left = Math.max(0.06, -th.t + 0.05);
    const chase = (S, g, key, rate, acc) => {
      const prev = th[key], ff = prev === undefined ? 0 : clamp(wrap(g - prev) / dt, -16, 16);
      th[key] = g;
      let e = wrap(g - S.x);
      if (th.rcN !== undefined && Math.abs(th.rcN) > 2 && th.t < 0.2) e = -th.rcN + wrap(e + th.rcN);
      const gain = th.gone ? (hot ? lerp(10, clamp(1.8 / left, 12, 22), th.calm) : 7) : 12;
      const want = clamp(ff * 0.7 + e * gain, -rate, rate);
      S.v += clamp(want - S.v, -acc * dt, acc * dt);
      S.x += S.v * dt;
    };
    chase(C.chest, goalC, "cg", th.gone ? lerp(14, lerp(18, 12, sq), th.calm) : 14, th.gone ? lerp(200, lerp(300, 200, sq), th.calm) : 200);
    const tw = wrap(C.chest.x - goalH);
    chase(C.hip, goalH + tw - clamp(tw, -1.15, 1.15), "hg", th.gone ? 13 : 11, th.gone ? 200 : 160);
  }
  const rc = C.chest.x - rawC;
  freeHand(th, T, th.rcN === undefined ? wrap(rc) : th.rcN + wrap(rc - th.rcN));
}

// Through the release the hand keeps to the line of the throw.
export function freeHand(th, T, rc) {
  th.rc = th.rcN = rc;
  const line = ease((th.t + 0.16) / 0.16) * (1 - ease((th.t - 0.08) / 0.25)) * (th.calm ?? 1);
  th.rf = rc - clamp(rc * lerp(0.3, 0.8, line), -lerp(0.2, 0.7, line), lerp(0.2, 0.7, line));
  th.off = T.off * (1 - 0.9 * line);
}

// ---- The path about a throw on a tape nobody watched live.
export function freePath(s, ti, at, rec) {
  let [vx, vy] = rec ? [rec[2], rec[3]] : ti.run && Number.isFinite(ti.run.vx) && freeSure(ti) ? [ti.run.vx, ti.run.vy] : freeThrowGuess(s, s.qb, at);
  // Seen only while he was still gathering pace, a moving throw is taken
  // to be made at a run.
  if (!rec && !(ti.run && Number.isFinite(ti.run.vx)) && ti.platform === "moving" && ti.t - s.t > 0.1) {
    const g = hyp(vx, vy), least = Math.min(6, g + 8 * (ti.t - s.t));
    if (g > 0.3 && least > g) { vx *= least / g; vy *= least / g; }
    else if (g <= 0.3 && s.scramble) vx = (s.scramble.dir || 1) * 5;
  }
  const sp = hyp(vx, vy), dec = freeDecel(s) * 0.96;
  return (t) => {
    const e = t - ti.t;
    if (e < 0) return [at.x + vx * e, at.y + vy * e, vx, vy];
    const b = Math.min(e, sp / dec), g = b - (dec * b * b) / (2 * (sp || 1)), f = 1 - (dec * b) / (sp || 1);
    return [at.x + vx * g, at.y + vy * g, vx * f, vy * f];
  };
}

// ---- Feet.

// Moves a swinging foot's landing after him when he changes his way. Late
// in the swing it moves only as far as keeps the landing in reach, and
// never so fast that the foot jumps.
export function freeLand(Z, C, S, g, rem, BX, BY, dt) {
  const k = C.k, NX = BX + Z.vx * rem, NY = BY + Z.vy * rem;
  const late = smooth(0.5, 0.8, S.u);
  let gx = g[0], gy = g[1];
  if (late > 0) {
    const dx = S.tx - NX, dy = S.ty - NY, d = hyp(dx, dy), most = (Z.far + 0.03) * k, q = d > most ? most / d : 1;
    gx = lerp(gx, NX + dx * q, late); gy = lerp(gy, NY + dy * q, late);
  }
  const kk = damp(0.025, dt), share = Math.max(0.25, ease(S.u));
  let mx = (gx - S.tx) * kk, my = (gy - S.ty) * kk;
  const n = hyp(mx, my), most = (7 * k * dt) / share;
  if (n > most) { mx *= most / n; my *= most / n; }
  S.tx += mx; S.ty += my;
  S.tyaw += wrap(g[2] - S.tyaw) * kk * (1 - late);
}

// Height of a runner's swinging foot: up behind him early, reaching late.
export const freeArc = (u) => { const a = Math.sin(Math.PI * Math.pow(u, 0.75)); return a * a * 0.6 + a * 0.4; };


// Where a swinging foot is between lift-off and landing. It leaves the
// turf before it travels and arrives before it settles.
export const freeGlide = (u, g) => lerp(ease(u), ease((u - 0.04) / 0.9), g);

// ---- The rest of the field.

// 0..1: how much a defender `gap` yards off treats a scrambling
// quarterback who still has the ball up as a man to chase.
export function freeChase(s, gap, closing) {
  const n = freeNotice(s);
  if (n <= 0) return 0;
  const near = 1 - smooth(6, 14, gap);
  return n * near * smooth(1.5, 4, closing);
}

// What a player minds while the quarterback scrambles, eased in and out.
// `o` is { w, to, side }. Returns how far to turn from `watch`, radians.
export const createFreeMind = () => ({ w: 0, to: 0, side: 0, turn: 0 });
export function freeMind(o, s, p, watch, dt, fresh, notice = freeNotice(s)) {
  const W = notice > 0 ? freeWatch(s, p, watch, notice) : null;
  const want = W ? W.w : 0;
  if (W) o.to = W.to;
  o.w = fresh ? want : clamp(want, o.w - dt / 0.4, o.w + dt / 0.35);
  if (o.w <= 0) { o.side = 0; o.turn = 0; return 0; }
  let to = wrap(o.to - watch);
  if (o.side && to * o.side < -2.5) to += o.side * 2 * Math.PI;
  else if (Math.abs(to) > 0.4) o.side = Math.sign(to);
  const goal = to * smooth(0, 1, o.w);
  // Changing sides goes round the front at a pace a body manages.
  o.turn = fresh ? goal : o.turn + clamp(goal - o.turn, -7 * dt, 7 * dt);
  return o.turn;
}
