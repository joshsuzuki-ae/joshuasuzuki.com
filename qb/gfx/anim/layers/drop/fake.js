// How the quarterback turns and strides through a fake the simulation lays
// out itself (s.playAction, read by laidOf in read.js). Under center he
// opens toward the fake from the snap. On a dropback he holds that until
// the planned drop takes him; on a bootleg he spins on through and rolls
// out. From the gun he turns partway to the back and comes round through
// the front. Angles inside are off downfield, unwound the way he turns.
import { clamp, lerp, smooth, wrap, damp } from "../../locomotion/math.js";
import { replayed, tackleAt } from "../../sim-read.js";
import { laidOf, spotAt } from "./read.js";

const DOWNFIELD = Math.PI / 2, TAU = Math.PI * 2, hyp = Math.hypot;
const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const bearing = (x, y) => Math.atan2(-x, y);
const P0 = { x: 0, y: 0 }, P1 = { x: 0, y: 0 };
const PULL = 0.12; // seconds after the mesh the ball is back

// How far toward the boot side his path runs at `t`, and how fast.
function course(L, t, o) {
  const last = L.path[L.path.length - 1].t, a = clamp(t - 0.1, 0, Math.max(0, last - 0.2));
  spotAt(L.path, a, P0); spotAt(L.path, a + 0.2, P1);
  const dx = P1.x - P0.x, dy = P1.y - P0.y;
  o.v = hyp(dx, dy) / 0.2;
  o.r = o.v > 0.3 ? Math.atan2(dx * L.boot, dy) : 2.4;
  if (o.r < 0) o.r = o.r < -1.5 ? TAU + o.r : 0;
  return o;
}

// The shape of the turn, fixed for the snap.
function shapeOf(L) {
  if (L.shape) return L.shape;
  const way = -L.from, meet = L.at ? bearing(L.at.x - L.qb.x, L.at.y - L.qb.y) * way : L.under ? 1.85 : 0.75;
  const S = { way, spin: !!L.boot && L.under, t0: 0, t1: 0, open: 0, at: 0, b0: L.t + 0.06, b1: 0, roll: L.t + 0.8 };
  if (L.under) {
    S.t0 = 0.05; S.t1 = Math.max(0.5, Math.min(S.t0 + 0.8, L.t - 0.2));
    S.open = L.boot ? clamp(meet + 0.5, 2.3, 2.55) : way < 0 ? clamp(meet + 0.3, 1.95, 2.25) : clamp(meet + 0.6, 2.3, 2.5);
    // Opened to his left, the drop's side lies on round his back.
    S.through = !L.boot && way > 0;
    S.at = S.open;
  } else {
    S.t0 = clamp(L.snap - 0.15, 0.08, Math.max(0.08, L.t - 0.5)); S.t1 = Math.max(S.t0 + 0.25, Math.min(S.t0 + 0.42, L.t - 0.2));
    if (L.cross) { S.open = 1.05; S.at = clamp(meet, 0.35, 0.75); }
    else { S.open = clamp(meet + 0.25, 0.75, 1.2); S.at = S.open - 0.1; }
  }
  if (L.boot) {
    const o = {};
    for (let t = L.t; t < L.end; t += 0.05) if (course(L, t, o).r < 2.4) { S.roll = t; break; }
    S.b1 = S.spin ? clamp(S.roll + 0.3, L.t + 1.0, L.t + 1.3) : L.t + (L.cross ? 0.7 : 0.9);
  }
  return (L.shape = S);
}

// How far he has turned for the fake at `t`, along `way`.
function opened(L, S, t) {
  const a = S.open * ease((t - S.t0) / (S.t1 - S.t0));
  return S.at === S.open ? a : lerp(a, S.at, smooth(L.t - 0.25, L.t + 0.05, t));
}

// Hips and chest rolling out along a path `r` toward the boot side.
function rollPose(L, r, look, o) {
  const q = clamp(r, 1.3, 2.15), want = look - 0.4;
  if (L.boot > 0) { o.h = -Math.min(q - 0.25, 1.8); o.c = o.h + clamp(want - o.h, 0.3, 0.9); }
  else { o.h = Math.min(q - 0.35, 1.6); o.c = o.h + clamp(want - o.h, -1.05, -0.3); }
  return o;
}

const itemOf = (F, id) => {
  const L = F.items;
  if (id == null || !L) return null;
  for (let i = 0; i < L.length; i++) { const it = L[i]; if (it && it.p && it.p.id === id) return it; }
  return null;
};

// ---- Once a step, in place of the usual fake. Returns the state, or null
// on any other snap. Sets C.met, C.fakeDone, C.fake, C.show, C.fakeSide.
export function stepFake(C, m, F, dt, init) {
  const s = F.play, t = C.t;
  if (init) C.laid = null;
  C.stride = null;
  if (C.mode === "stance" || C.laid === false) return null;
  let B = C.laid;
  if (!B) {
    const L = laidOf(s);
    if (!L) { C.laid = false; return null; }
    const S = shapeOf(L), still = init && !C.seedFrom;
    B = C.laid = {
      L, S, w: 1, hip: DOWNFIELD, chest: DOWNFIELD, h: 0, c: 0, now: 0, head: 0, gH: undefined, gC: undefined,
      b1: S.b1, hurry: 0, calm: 0, r: 2, look: 0, follow: 0, o: {}, q: {}, fresh: still, hidden: false, left: false,
      lead: S.way > 0 ? 0 : 1, Z: { cad: 4, duty: 0.4, dur: 0.27, h: 0.1, far: 0.46, g: 0 },
    };
    if (L.boot && replayed(s, F.ctx) && s.throwInfo && s.throwInfo.t > L.t) B.b1 = clamp(s.throwInfo.t - 0.3, Math.min(S.b1, S.b0 + 0.5), S.b1);
    if (C.mode === "after" && !L.boot) { C.laid = false; return null; }
    B.late = !init;
  }
  const L = B.L, S = B.S, still = init && !C.seedFrom, X = m.exch;
  B.hidden = !init && !!X && X.on && X.w >= 1;
  B.snap = false;
  if (C.free) { C.laid = false; return null; }
  const met = L.id != null;
  if (met) C.met = L.t;
  // Whoever plays the fake over him may hold it longer.
  if (!C.fakeDone && t >= L.t + PULL && !(C.held > 0 && t < Math.min(C.held, L.t + 1.2))) C.fakeDone = true;
  if (!C.fakeDone && C.mode !== "pocket") C.fakeDone = true;
  C.side = S.way;

  // The back, where he is drawn; else where they will meet.
  const it = met && t < L.t + 0.4 ? itemOf(F, L.id) : null;
  let dx = 0, dy = 0;
  if (met) {
    if (it && Number.isFinite(it.x + it.y)) { dx = it.x - C.X; dy = it.y - C.Y; }
    else { dx = L.at.x - L.qb.x; dy = L.at.y - L.qb.y; }
  }
  const gap = hyp(dx, dy), to = bearing(dx, dy);
  const chest0 = S.way * opened(L, S, t);
  const off = met && gap > 0.3 ? clamp(wrap(to - chest0), -1.2, 1.2) : 0;
  const k = init ? 1 : damp(0.08, dt);
  if (!C.fakeDone) {
    B.follow += (clamp(off, -0.5, 0.5) * smooth(L.t - 0.6, L.t - 0.2, t) - B.follow) * k;
    C.fakeSide += (clamp(off, -1, 1) - C.fakeSide) * k;
    C.near = it ? clamp(1 - (gap - 0.8) / 3, 0, 1) : smooth(L.t - 0.7, L.t - 0.1, t);
  } else B.follow -= B.follow * (init ? 1 : damp(0.15, dt));

  // The ball goes out for about 0.6 s and comes straight back.
  const live = met && C.mode === "pocket" && !(C.th && !C.th.done) && !(C.fakeDone && t < L.t);
  const show = live ? smooth(L.t - 0.42, L.t - 0.18, t) * (1 - smooth(L.t + 0.04, L.t + 0.28, t)) : 0;
  const fake = live ? smooth(S.t0, S.t0 + 0.3, t) * (1 - smooth(L.t + 0.1, L.t + 0.5, t)) : 0;
  const go = (S2, g) => { S2.x = init || B.hidden ? g : S2.x + clamp(g - S2.x, -dt / 0.2, dt / 0.2); S2.v = 0; };
  go(C.show, show * (0.9 + 0.1 * C.near)); go(C.fake, fake);
  C.fakeTo = DOWNFIELD + chest0;
  B.still = still; B.seed = (init && !still) || B.late; B.late = false; B.off = off;
  return B;
}

// ---- Hips and chest. `hipG`, `chestG` are what he would have without
// this; `setHip`, `setChest` how he stands set. Fills B.hip and B.chest.
export function turnFake(B, C, s, dt, look, hipG, chestG, setHip, setChest) {
  const L = B.L, S = B.S, t = C.t, way = S.way, still = B.still, th = C.th && !C.th.done && !C.th.quit ? C.th : null;
  const rel = (a) => wrap(a - DOWNFIELD);
  const lk = clamp(rel(look), -1.2, 1.2);
  B.look = still || B.fresh ? lk : B.look + (lk - B.look) * damp(0.15, dt);
  B.fresh = false;
  const a = way * opened(L, S, t) + 0.3 * B.follow;
  let h, c;
  if (L.under) { h = way * (opened(L, S, t + 0.07) + 0.1 * smooth(S.t0, S.t1, t)); c = a; }
  else { h = a * 0.8; c = a; }
  B.u = 0;

  if (!L.boot) {
    // No drop took him: back to his own turn.
    const D = C.drop;
    if (B.wound && C.mode === "after") { B.wound = false; B.left = true; B.w = 0; }
    if (!B.left && ((C.fakeDone && (!D || (!D.on && D.stage !== "wait") || t > L.t + 1.2)) || (th && !(D && D.on)))) {
      B.left = true;
      if (B.wound && C.hip.x < DOWNFIELD - 2.8) { B.wound = false; for (const Q of [C.hip, C.chest, C.head]) Q.x += TAU; }
    }
    if (B.left) B.w = still ? 0 : Math.max(0, B.w - dt / (th ? 0.25 : 0.5));
    const w = ease(B.w);
    if (B.wound && D && D.w >= 1) B.wound = false;
    if (B.wound) { h -= TAU; c -= TAU; }
    h = lerp(hipG - DOWNFIELD, h, w); c = lerp(chestG - DOWNFIELD, c, w);
  } else {
    // A throw begun early hurries him round.
    if (th && t < B.b1) B.hurry += dt * 1.5;
    const tt = t + B.hurry, u = ease((tt - S.b0) / (B.b1 - S.b0));
    B.u = u;
    const q = course(L, Math.max(t, S.roll), B.q);
    let r = q.r;
    // Off his path, he runs the way he is really going.
    if (t > L.end && C.v > 1.5) {
      const seen = Math.atan2(C.vx * L.boot, C.vy);
      if (seen > 0.8 && seen < 2.3) r = lerp(r, seen, smooth(L.end, L.end + 0.4, t) * smooth(2, 3.5, C.v));
    }
    B.r = still || u <= 0 ? r : B.r + (r - B.r) * damp(0.08, dt);
    const o = rollPose(L, B.r, B.look, B.o);
    // Come to rest past the set point, he sets his feet.
    const rest = t > Math.max(B.b1, L.end - 0.3) || tackleAt(s, t) || (C.mode === "after" && u >= 1) ? 1 - smooth(0.8, 2.6, C.v) : 0;
    B.calm = still ? rest : clamp(B.calm + clamp(rest - B.calm, -dt / 0.5, dt / 0.45), 0, 1);
    const calm = ease(B.calm);
    let rh = lerp(o.h, rel(setHip), calm), rc = lerp(o.c, rel(setChest), calm);
    if (S.spin) { rh += way * TAU; rc = rh + wrap(rc - rh); }
    // The chest leads the hips round.
    const uc = ease((tt - S.b0 + 0.05) / (B.b1 - S.b0));
    h = lerp(h, rh, u); c = lerp(c, rc, uc);
    c = h + clamp(c - h, -1.05, 1.05);
  }
  B.h = h; B.c = c;
  // A throw may have taken him round the other way; after it he goes on
  // from wherever it left him.
  const cast = !!C.th && !C.th.done;
  if (cast) B.thrown = true;
  const back = B.thrown && (!cast || C.th.quit || C.th.t > 0.5);
  if (still) B.now = h;
  else if (B.seed || back) B.now = h + wrap(C.hip.x - DOWNFIELD - h);
  else B.now += wrap(C.hip.x - DOWNFIELD - B.now);
  if (!L.boot) B.now = C.hip.x - DOWNFIELD;
  B.hip = DOWNFIELD + h; B.chest = DOWNFIELD + c;
  B.snap = B.hidden && !th && !B.left;
  // Feet wait in the stance until he turns.
  B.hold = !th && t < S.t0 + 0.05;
  B.mesh = !th && !L.under && !L.boot && !B.left && t < L.t + 0.4 && !!(C.drop && C.drop.stage === "wait");
  B.first = !th && !C.n && t < S.t1;
  B.far = C.fakeDone ? 0 : 1;
  stride(B, C, th);
  return B;
}

// Longer strides at the pace these plays are run.
function stride(B, C, th) {
  const L = B.L, v = C.v;
  if ((!L.boot && (!L.under || B.left)) || (th && (th.gone || th.t > -0.3))) return;
  const Z = B.Z, g = (Z.g = smooth(2.2, 5, v) * (L.boot && B.u > 0.5 ? 0.85 : 0.6));
  Z.cad = lerp(clamp(2.9 + 0.5 * v, 3, 5.6), 3.9 + 0.1 * v, g);
  const cyc = 2 / Z.cad, reach = lerp(lerp(0.42, 0.62, smooth(2, 5, v)), 0.76, g);
  Z.duty = clamp(reach / Math.max(v * cyc, 1e-3), lerp(0.3, 0.26, g), 0.62);
  Z.dur = clamp(cyc * (1 - Z.duty), 0.21, lerp(0.27, 0.34, g));
  Z.h = lerp(lerp(0.07, 0.16, smooth(1.5, 5.5, v)), 0.24, g);
  Z.far = lerp(0.46, 0.5, g);
  C.stride = Z;
}

// ---- Feet before the drop. Returns true when this has them for the step.
// `lift` is qb.js's.
export function fakeFeet(B, C, G, lift) {
  const L = B.L, S = B.S, t = C.t, A = C.feet, k = C.k;
  if (B.hold && C.v < 2 && G[0].out < 0.6 && G[1].out < 0.6) { C.gait = 0; return true; }
  if (!B.mesh || C.v > 2.2) return false;
  // In the gun each foot steps once into the mesh, and both are down
  // about where he will be when the drop takes him.
  C.gait = 0;
  if (A[0].sw || A[1].sw) return true;
  const n = B.stepped || 0, i = n ? 1 - B.lead : B.lead;
  if (n > 1) return G[0].out < 0.62 && G[1].out < 0.62;
  if (t < Math.max(S.t0 + 0.08, L.t - 0.5) && G[i].out < 0.45) return true;
  const hip = DOWNFIELD + S.way * S.at * 0.8, sg = i ? -1 : 1, c = Math.cos(hip), s = Math.sin(hip);
  const at = spotAt(L.path, L.t + PULL, P0);
  // The left foot a little ahead, so that the right sets off.
  const lx = (-0.21 * s * sg) * k, ly = (0.21 * c * sg) * k * 0.5 + sg * 0.08 * k;
  let x = at.x + C.ox.x + lx, y = at.y + C.oy.x + ly;
  const far = hyp(x - C.X, y - C.Y) / (0.5 * k);
  if (far > 1) { x = C.X + (x - C.X) / far; y = C.Y + (y - C.Y) / far; }
  const dur = clamp(L.t + PULL - 0.04 - t - (n ? 0 : 0.26), 0.16, 0.26);
  lift(C, A[i], dur, 0.07, [x, y, hip + (i ? -0.15 : 0.3)]);
  B.stepped = n + 1;
  return true;
}

// Beneath a throw laid over him (layers/passer/cast.js) he turns the way
// that throw chose, so that the two do not pull apart.
function beneathCast(B, C, dt) {
  const th = C.th;
  if (!th || !th.full || th.done || th.quit || th.out || !Number.isFinite(th.eH)) return false;
  if (B.seen !== th) {
    B.seen = th;
    const raw = th.eH + (th.tr || 0);
    if (Math.abs(raw) < 1.5 || (C.drop && C.drop.on && C.drop.w >= 1)) return false;
    B.under = th;
    // Caught with his back to the field, he comes round the way a throw
    // turns (anticlockwise) rather than the long way back. Once his chest
    // is round toward the field, the throw's own way stands.
    const away = raw > Math.PI || Math.abs(wrap(C.chest.x - DOWNFIELD)) > 2;
    if (raw > 2.2 && away && th.t < -0.15 && !th.gone) th.eH -= TAU;
  }
  if (B.under !== th) return false;
  if (dt <= 0) return true;
  const want = clamp(-th.eH * 5, -7, 7), tw = wrap(C.chest.x - C.hip.x);
  C.hip.v += clamp(want - C.hip.v, -100 * dt, 100 * dt);
  C.hip.x += C.hip.v * dt;
  C.chest.v = C.hip.v; C.chest.x = C.hip.x + tw;
  B.gH = B.gC = undefined;
  if (C.drop) C.drop.gH = C.drop.gC = undefined;
  return true;
}

// Follows the turn the way it was laid. Returns false when this has let go.
export function driveFake(B, C, hipG, chestG, dt) {
  if (beneathCast(B, C, dt)) return true;
  if (B.w <= 0 || (C.drop && C.drop.on)) return false;
  if (B.at !== undefined && C.t - B.at > dt * 1.5 + 1e-4) B.gH = B.gC = undefined;
  B.at = C.t;
  let dh, dc;
  if (B.L.boot) { dh = B.h - B.now; dc = B.c - (B.now + wrap(C.chest.x - C.hip.x)); }
  else { dh = hipG - C.hip.x; dc = chestG - C.chest.x; }
  if (B.snap) {
    C.hip.x += dh; C.chest.x += dc; C.hip.v = C.chest.v = 0; B.gH = B.gC = undefined;
    return true;
  }
  drive(B, C.hip, hipG, dh, "gH", dt); drive(B, C.chest, chestG, dc, "gC", dt);
  return true;
}
function drive(B, S, g, e, key, dt) {
  if (dt <= 0) return;
  const prev = B[key], ff = prev === undefined ? 0 : clamp(wrap(g - prev) / dt, -10, 10);
  B[key] = g;
  const want = clamp(ff + clamp((e - ff * dt) * 9, -7, 7), -10, 10);
  S.v += clamp(want - S.v, -120 * dt, 120 * dt);
  S.x += S.v * dt;
}

// Where his head goes.
export function lookFake(B, C, chest, look, dt) {
  const L = B.L, S = B.S, t = C.t, way = S.way;
  let to = wrap(look - chest);
  if (L.boot) {
    // The field lies the way he is turning.
    const c = B.now + wrap(chest - C.hip.x), field = (S.spin ? way * TAU : 0) + B.look - c;
    if (Math.abs(field) < 4.5) to = field;
  } else if (S.through && t > L.t && !B.left) to = (B.wound ? 0 : TAU) + B.look - (chest - DOWNFIELD);
  const on = L.id != null ? smooth(S.t0, S.t0 + 0.3, t) * (1 - smooth(L.t + 0.05, L.t + 0.4, t)) * ease(B.w) : 0;
  let mine = clamp(B.off, -1, 1) * (L.under ? 0.8 : 0.6);
  if (L.under) mine = lerp(way * 0.5, mine, smooth(S.t0 + 0.2, S.t1, t));
  const g = lerp(clamp(to, -1.3, 1.3), mine, on);
  // Back from a throw, or taken over, from where the head is.
  if (B.seed || (B.headAt !== undefined && t - B.headAt > dt * 1.5 + 1e-4)) B.head = wrap(C.head.x - chest);
  B.headAt = t;
  B.head = B.still || B.snap ? g : B.head + clamp((g - B.head) * damp(0.06, dt), -8 * dt, 8 * dt);
  return chest + B.head;
}
