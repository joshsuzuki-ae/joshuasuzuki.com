// How the quarterback turns, sinks and leans through an exchange.
// Angles are off downfield, unwrapped along the way he turns.
import { newPose, makeFK, fkOf, Q } from "../../skeleton.js";
import { clamp, lerp, smooth, wrap, damp } from "../../locomotion/math.js";
import { yawOf } from "../../twist.js";
import { DOWNFIELD, bearing, near, round, reachAt, pullAt } from "./plan.js";
import { meetOf } from "./space.js";
import { createFeet, seedFeet, stepFeet } from "./feet.js";
import { buildBody, mixBody, feetOf, takeOver, carryOff } from "./body.js";

const TAU = Math.PI * 2;
const W = { x: 0, y: 0 };
const HIPS = 0.75; // share of the chest's turn the hips take in the gun

// The shape of one exchange's turn, fixed for the snap.
export function shapeOf(X) {
  meetOf(X, W);
  const to = bearing(W.x, W.y), S = { to, open: 0, at: 0, end: 0, t0: 0, t1: 0, hand: 1, one: !!X.one, out: 0, outWay: 0, watch: 0, follow: 0 };
  const way = X.way, read = X.kind !== "run" && X.kind !== "fake";
  const away = bearing(X.cx, X.cy), far = Math.hypot(X.cx, X.cy);
  if (X.style === "open") {
    // Faces past the back, so that he meets him off the near shoulder.
    const b = round(to, 0, way, 0);
    S.to = b;
    let turn;
    if (X.reverse) turn = 3.45; // about 200 degrees
    else turn = clamp(Math.abs(b) + 0.8, X.kind === "fake" ? 2.9 : 2.75, 3.05);
    if (read) turn = Math.min(turn, 2.5);
    S.at = way * turn;
    S.follow = clamp(wrap(b - S.at), -1.3, 1.3);
    S.end = S.at;
    // One turn, about 250 degrees a second.
    const span = clamp(turn / 3.6, 0.6, 0.9);
    S.t0 = X.run === "draw" ? Math.max(0.25, X.T - 1.1) : Math.max(0.06, Math.min(0.12, X.go));
    S.t1 = Math.min(S.t0 + span, Math.max(S.t0 + 0.4, X.T - 0.15));
    S.open = S.at;
    S.hand = S.follow > 0 ? 0 : 1;
    if (X.kind === "fake") { S.outWay = way; S.out = X.boot ? round(bearing(X.boot, -0.25), S.at, way, 0.3) : 0; }
    else {
      // On the same way into the carry-out, unless that is the long way round.
      const on = round(away, S.at, way, 0.7);
      if (!X.reverse && (on - S.at) * way < 2.0) { S.out = on; S.outWay = way; }
      else { S.out = round(away, S.at, -way, 0.4); S.outWay = -way; }
      S.watch = round(-X.side * 0.5, S.out, S.outWay, 0.2);
    }
  } else if (X.style === "cross") {
    S.at = way * (read ? 1.25 : X.kind === "fake" ? 1.2 : 1.4); S.open = S.at;
    S.end = way * (read ? 0.3 : X.fore ? 0.65 : X.laid ? clamp(to * way, 0.4, 1.0) : 0.4);
    S.t0 = Math.max(0.1, X.snap - (read ? 0.32 : 0.2)); S.t1 = Math.max(S.t0 + 0.3, Math.min(S.t0 + 0.38, X.T - 0.3));
    S.hand = way > 0 ? 0 : 1;
    S.outWay = way;
    if (X.kind === "fake") S.out = X.boot ? bearing(X.boot, 0) * 0.9 : 0;
    else S.out = S.end + clamp(round(away, S.end, way, 0.6) - S.end, -2.6, 2.6);
    S.watch = near(-X.side * 0.4, S.out);
  } else {
    S.at = way * clamp(Math.abs(to) - (read ? 0.25 : 0.05), 0.7, read ? 1.05 : 1.35);
    S.open = S.at; S.end = S.at - way * 0.15;
    S.t0 = Math.max(0.05, Math.min(X.snap - 0.25, X.T - 0.55)); S.t1 = Math.max(S.t0 + 0.28, Math.min(S.t0 + 0.38, X.T - 0.12));
    S.hand = way > 0 ? 0 : 1;
    S.follow = way * 0.25;
    S.outWay = -way;
    if (X.kind === "fake") S.out = X.boot ? bearing(X.boot, 0) * 0.9 : 0;
    else {
      S.out = near(away, S.end - way * 0.6);
      // A few steps back are taken side-on.
      if (!X.carried || far < 1.3) S.out = clamp(S.out, -1.5, 1.5) * 0.75;
    }
    S.watch = near(-X.side * 0.4, S.out);
  }
  return S;
}

// His chest's heading before anything is decided.
function turnAt(X, S, K, t) {
  let a = S.open * smooth(S.t0, S.t1, t);
  if (S.end !== S.at) a = lerp(a, S.end, smooth(K.c0 - 0.08, Math.max(K.c0 + 0.25, X.T + 0.05), t));
  return a;
}

export function createGiver(m) {
  return { m, pose: newPose(m.sk), fk: makeFK(), tmp: newPose(m.sk), took: null, feet: createFeet(), sink: 0, knees: [0, 0], on: false, w: 0, cutOff: 1,
    B: { hip: 0, chest: 0, head: 0, nod: 0, h: 1, lx: 0, ly: 0, ox: 0, oy: 0 },
    G: { x: 0, y: 0, vx: 0, vy: 0, yaw: 0, spin: 0, k: 1, wide: 0.22, deep: 0.08, toe: 0.15, loose: 0, drive: 0 },
    follow: 0, spin: 0, vx: 0, vy: 0, exit: NaN, aimed: false, under: NaN, underSet: false, called: false, short: false, share: 1, lag: 0, lagH: 0,
    head: 0, chest: 0, hip: 0, hurry: 0, left: false, mixed: NaN, run: 0, plan: null, clock: null, handed: false };
}

// How much of him this has at `t`.
export function shareAt(K, t) {
  return K.e1 === Infinity ? 1 : 1 - smooth(K.e0, Math.max(K.e1, K.e0 + 0.05), t);
}

// mate: { x, y } where the back is drawn. look: heading to read, or NaN.
// `aim`: the heading the drop beneath is turning him to, or NaN. `aimHip`: the same for his hips.
export function stepGiver(G, m, X, S, K, s, t, dt, cut, mate, look, allow, aim = NaN, aimHip = NaN) {
  const f = m.frame, k = f.k, I = m.intent, B = G.B;
  let w = shareAt(K, t);
  const first = cut || !G.on;
  // Handed on once, he stays handed on.
  if (cut) G.left = false;
  if (G.left) { G.w = 0; G.on = false; return; }
  if (first) { G.cutOff = allow ? 1 : 0; G.hurry = 0; G.mixed = NaN; }
  else {
    G.cutOff = clamp(G.cutOff + (allow ? dt / 0.2 : -dt / 0.22), 0, 1);
    if (K.hurry && t > K.c1) G.hurry = Math.min(1, G.hurry + dt / 0.25);
  }
  const settles = X.style === "open" && K.known === "keep" && X.kind === "fake" && !!X.laid && !X.boot && !K.quick;
  // A throw called while he is being handed back does not take him again.
  if (settles && !first && t > K.c1) w = Math.min(w, G.share);
  G.share = w;
  w *= smooth(0, 1, G.cutOff) * (1 - smooth(0, 1, G.hurry));
  G.w = w;
  if (w <= 1e-3) { if (G.on || K.known === "keep") G.left = true; G.on = false; return; }
  G.on = true;

  const open = X.style === "open", give = K.known === "give", keep = K.known === "keep";
  const underHip = wrap(f.face + yawOf(Q(m.fk, 1)) - DOWNFIELD), seen = wrap(f.face + yawOf(Q(m.fk, 4)) - DOWNFIELD);
  // Heads for where the drop will have him, then meets where it has.
  const underChest = Number.isFinite(aim) ? seen + wrap(aim - seen) * (1 - smooth(K.e0, K.e1, t)) : seen;
  const dx = mate.x - f.x, dy = mate.y - f.y, gap = Math.hypot(dx, dy) / k;

  // Chest.
  let a = turnAt(X, S, K, t);
  // Follows the back a little as he really goes.
  const track = smooth(K.r0 - 0.2, K.c0, t) * (1 - smooth(1.6, 2.6, gap));
  let want = 0;
  if (track > 0 && gap > 0.2) {
    // In both hands the shoulders stay behind the ball, at his pocket.
    const lead = X.style === "cross" && (X.laid || X.fore) ? (X.kind === "run" || X.kind === "fake" ? 0.25 + 0.05 * X.v : 0.3 + 0.06 * X.v) * k : 0;
    const b = bearing(dx + X.dx * lead, dy + X.dy * lead), off = wrap(b - a);
    want = X.style === "cross" ? clamp(wrap(off - S.follow), -1.1, 1.1) * track : clamp(wrap(off - S.follow), -0.6, 0.6) * track * (open ? (X.reverse ? 0.3 : 0.5) : 0.7);
    // Turned about, he gives ground back toward the back and no further round.
    if (open && !X.reverse) want = X.way * clamp(want * X.way, -0.3, -0.06 * track);
  }
  if (K.out && t > K.c1) want = first ? want * (1 - smooth(K.c1, K.c1 + 0.3, t)) : G.follow;
  const most = (open ? 2.5 : 6) * dt;
  G.follow = first ? want : G.follow + clamp((want - G.follow) * damp(open ? 0.07 : 0.04, dt), -most, most);
  a += G.follow;
  const held = a;

  // Out of it.
  let back = 0, again = false;
  // Out of a laid fake under center, chest and hips go round the same way.
  const named = settles && Number.isFinite(aim), called = settles && K.rel < Infinity && !K.flip;
  const going = !first && Number.isFinite(G.exit);
  if (K.known && t > K.b0) {
    back = smooth(K.b0, Math.max(K.b1, K.b0 + 0.1), t);
    let goal;
    // Cut short to throw, he comes round the short way.
    if (K.quick) goal = near(seen, held);
    else if (give) {
      // Once carried out he comes round to watch, then to where the legs
      // beneath have him.
      const settle = smooth(K.D + X.carryFor * 0.75, K.e0 + 0.15, t);
      // Faces the way he is really going.
      const v0 = Math.hypot(G.vx, G.vy) / k;
      let run0 = S.out;
      // An arc bows further off its chord, and he ends it facing along it.
      const bow = X.arc ? 1.2 : 0.6;
      if (v0 > 0.8 && (X.carried || X.laid) && Math.hypot(X.cx, X.cy) > 1.3) run0 = S.out + clamp(wrap(bearing(G.vx, G.vy) - S.out), -bow, bow) * smooth(0.8, 2, v0);
      else if (X.arc && !first && Number.isFinite(G.exit) && t > K.b1) run0 = G.run;
      G.run = first || !Number.isFinite(G.exit) ? run0 : G.run + clamp((run0 - G.run) * damp(X.arc ? 0.06 : 0.1, dt), -3 * dt, 3 * dt);
      goal = lerp(G.run, S.watch, settle * 0.8);
      goal = lerp(goal, near(underChest, goal), smooth(K.e0 - 0.1, K.e1, t));
    } else if (X.kind === "fake" && X.boot && !open) {
      const out = near(S.out, held);
      goal = lerp(out, near(underChest, out), smooth(K.b0 + 0.3, K.b1, t));
    } else if (Number.isFinite(X.roll)) {
      // Keeps turning the same way, round to the boot side.
      const out = round(bearing(X.boot, 0.6), held, X.way, 0);
      goal = lerp(out, near(underChest, out), smooth(K.e0 - 0.35, K.e1 - 0.1, t));
    } else if (X.kind === "fake" && X.boot && open) {
      // Spins on through toward the boot side, unless the drop opens well
      // back the way he came.
      goal = round(underChest, held, X.way, 0.3);
      if ((goal - held) * X.way > 4.4) goal -= X.way * TAU;
    } else if (X.kind === "shovel" && (K.flip || K.rel === Infinity)) {
      const to = X.flipSide ? -X.flipSide * 0.4 : Number.isFinite(look) ? clamp(look, -0.8, 0.8) * 0.6 : 0;
      goal = lerp(near(to, held * 0.3), near(underChest, to), smooth(K.e0 - 0.3, K.e0, t));
    } else if (open) {
      // Unwinds the way he came, unless he is well round and the drop
      // opens the other way: then he spins on through.
      goal = near(underChest, X.way * 0.6);
      if (goal * X.way > held * X.way + 0.3) goal -= X.way * TAU;
      if (!X.reverse && (held - goal) * X.way > 3.3) goal += X.way * TAU;
      // A throw called just as he sets off takes him the short way.
      if (going && called && (G.short || (!G.called && back < 0.3))) { goal = near(seen, held); G.short = true; }
    } else goal = near(underChest, 0);
    // The way round is chosen once.
    // A drop that takes over meanwhile may name another heading.
    if (!going) { G.exit = goal; G.aimed = named; G.under = NaN; G.lag = G.lagH = 0; G.called = called; G.short = false; }
    else if ((named && !G.aimed && back < 0.25) || (settles && G.short && !G.called)) {
      // The drop names it, or a throw is called, a moment after he sets
      // off: chosen again then, with what shows of the first guess carried off.
      G.lag += (G.exit - goal) * back; G.exit = goal; again = true;
    } else G.exit += clamp(wrap(goal - G.exit) * damp(give && X.arc && t < K.D + X.carryFor * 0.75 ? 0.04 : 0.08, dt), -5 * dt, 5 * dt);
    a = lerp(held, G.exit, back);
    if (settles) { G.aimed = G.aimed || named; G.called = G.called || called; G.lag -= G.lag * damp(0.05, dt); a += G.lag; }
  } else G.exit = NaN;

  // Hips lead the opening and trail the chest in the gun.
  let hip;
  if (open) {
    const lead = turnAt(X, S, K, t + 0.08) + G.follow + X.way * 0.15 * smooth(S.t0, S.t1, t);
    hip = lead;
  } else hip = X.style === "cross" ? lerp(a, turnAt(X, S, K, Math.min(t, K.c0 + 0.1)) + 0.4 * G.follow, track) * HIPS : a * HIPS;
  if (K.known && t > K.b0) {
    let uh = near(underHip, G.exit);
    // Into a carry-out the hips lead.
    const hb = give ? smooth(K.b0 - 0.06, Math.max(K.b1, K.b0 + 0.1) - 0.06, t) : smooth(K.b0, Math.max(K.b1, K.b0 + 0.1) + 0.05, t);
    if (settles) {
      // Heads for where the drop will have them, beside the chest's goal,
      // since the hips beneath may still be half a turn off.
      const set = Number.isFinite(aimHip) && !G.short, to = set ? aimHip : underHip, had = Number.isFinite(G.under);
      uh = near(to, set || !had || again ? G.exit : G.under);
      if (had && (again || set !== G.underSet)) G.lagH += (G.under - uh) * hb;
      G.under = uh; G.underSet = set; G.lagH -= G.lagH * damp(0.05, dt);
    }
    const gh = K.quick ? uh : Number.isFinite(X.roll) ? lerp(round(bearing(X.boot, -0.15), held, X.way, 0), uh, smooth(K.e0 - 0.35, K.e1 - 0.1, t)) : give ? lerp(G.exit, uh, smooth(K.e0 - 0.1, K.e1, t)) : X.kind === "fake" && X.boot ? lerp(open ? G.exit : G.exit * 0.85, uh, smooth(K.b0 + 0.3, K.b1, t)) : X.kind === "shovel" && (K.flip || K.rel === Infinity) ? lerp(G.exit * 0.7, uh, smooth(K.e0 - 0.2, K.e0, t)) : uh;
    hip = lerp(hip, gh, hb);
    if (settles) hip += G.lagH;
  }
  hip = a + clamp(hip - a, -1, 1);

  const sp = first ? 0 : (hip - G.hip) / Math.max(dt, 1e-3);
  if (first) G.spin = 0; else if (dt > 0) G.spin += (clamp(sp, -9, 9) - G.spin) * damp(0.04, dt);
  G.chest = a; G.hip = hip;
  G.plan = X; G.clock = K;

  // Posture.
  const reach = K.none ? 0 : reachAt(K, t), pull = pullAt(K, t), ext = reach * (1 - pull);
  const up = smooth(0, X.under ? 0.3 : 0.25, t);
  const set = open ? smooth(K.r0 - 0.3, K.c0, t) : smooth(K.r0 - 0.4, K.c0 - 0.15, t);
  const kv = first ? 1 : damp(0.05, dt);
  G.vx += (I.vx - G.vx) * kv; G.vy += (I.vy - G.vy) * kv;
  const v = Math.hypot(G.vx, G.vy) / k, run = smooth(1.2, 4, v);
  let h = lerp(X.under ? 0.84 : 0.93, open ? 0.91 : 0.92, up), lean = lerp(X.under ? 0.7 : 0.2, open ? 0.3 : 0.22, up);
  h = lerp(h, open ? 0.9 : 0.82, set); lean = lerp(lean, open ? 0.3 : 0.22, set);
  lean += (open ? 0.06 : 0.02) * ext;
  // Reaches with the arms; the trunk stays off the back.
  let toward = 0.06 * ext * smooth(0.95, 1.2, gap) + (!open ? 0.1 * ext * smooth(1.05, 1.35, gap) : 0);
  let sell = 0;
  if (give) {
    sell = smooth(K.c1, K.c1 + 0.22, t) * (1 - smooth(K.D + X.carryFor * 0.75, K.e0 + 0.15, t));
    const gone = smooth(K.c1, K.c1 + 0.25, t);
    toward *= 1 - gone;
    h = lerp(h, 0.93, gone); lean = lerp(lean, 0.14, gone);
    lean += (open ? 0.42 : 0.44) * sell; h -= (open ? 0.03 : 0.05) * sell;
  } else if (keep) {
    const gone = smooth(K.c1, K.p1 + 0.15, t);
    h = lerp(h, 0.95, gone); lean = lerp(lean, X.boot ? 0.3 : 0.14, gone);
  }
  if (K.flip && K.rel < Infinity) lean += 0.2 * smooth(K.flipAt - 0.15, K.flipAt + 0.05, t) * (1 - smooth(K.flipAt + 0.2, K.flipAt + 0.6, t));
  const bob = 0.012 * Math.sin(G.feet.phase * 2) * run;
  B.h = h + bob;
  const cw = DOWNFIELD + a, hw = DOWNFIELD + hip;
  B.chest = cw; B.hip = hw;
  const gl = Math.hypot(dx, dy) || 1, ux = dx / gl, uy = dy / gl;
  B.lx = Math.cos(cw) * lean + ux * toward + (G.vx / k) * 0.02;
  B.ly = Math.sin(cw) * lean + uy * toward + (G.vy / k) * 0.02;
  B.ox = ux * toward * 0.5 * k; B.oy = uy * toward * 0.5 * k;
  if (!open) {
    // Sat down, the hips go back so that the chest stays over his spot.
    const sit = 0.3 * lean * set * (1 - back) * k;
    B.ox -= Math.cos(cw) * sit; B.oy -= Math.sin(cw) * sit;
  }
  if (sell > 0) {
    // Hunched, the hips sit back under him.
    const sit = (open ? 0.05 : 0.08) * sell * k;
    B.ox -= Math.cos(cw) * sit; B.oy -= Math.sin(cw) * sit;
  }

  // Head: on the back for a handoff, on the man he reads otherwise.
  let look1 = a, nod = 0.1;
  // Under center the back is found the way he turns.
  const toMate = gap > 0.2 ? (open ? round(bearing(dx, dy), a - X.way * 1.6, X.way, 0) : near(bearing(dx, dy), a)) : a;
  const off = clamp(toMate - a, -1.2, 1.2);
  if (X.kind === "run" || X.kind === "fake") {
    const on = smooth(S.t0, S.t0 + 0.3, t);
    let rel = off * on * (open ? 0.8 : 0.6);
    // The head leads the pivot.
    if (open) rel = lerp(X.way * 0.55 * smooth(0, S.t0 + 0.15, t), rel, smooth(S.t0 + 0.2, S.t1, t));
    look1 = a + rel;
    nod = lerp(0.1, 0.4, ext);
  } else {
    look1 = a + clamp(wrap((Number.isFinite(look) ? look : 0) - a), -1.1, 1.1);
    nod = 0.05;
  }
  if (K.known && t > K.c1) {
    const gone = smooth(K.c1, K.c1 + 0.35, t);
    let after;
    if (give) {
      // Eyes where he goes, then round to the play.
      const watch = gap > 0.2 ? (open ? round(bearing(dx, dy), a - S.outWay * 1.2, S.outWay, 0) - a : wrap(bearing(dx, dy) - a)) : 0;
      after = a + clamp(watch, -1.1, 1.1) * 0.9 * smooth(K.D + 0.6, K.D + 1.2, t);
    } else if (K.quick) after = Number.isFinite(G.exit) ? a + clamp(G.exit - a, -1.1, 1.1) : a;
    else if (Number.isFinite(X.roll)) after = a + clamp(round(bearing(X.boot, 1.5), a, X.way, 0.8) - a, -1.1, 1.1);
    else if (open && Number.isFinite(G.exit)) after = a + clamp(G.exit - a, -1.1, 1.1);
    else after = a + clamp(wrap((Number.isFinite(look) ? look : 0) - a), -1.1, 1.1);
    if (X.kind === "read") after = a;
    look1 = lerp(look1, after, gone); nod = lerp(nod, give ? 0.1 + (open ? 0.25 : 0.3) * sell : 0.05, gone);
  }
  const rel = clamp(look1 - a, -1.3, 1.3);
  G.head = first ? rel : G.head + clamp((rel - G.head) * damp(0.07, dt), -7 * dt, 7 * dt);
  B.head = cw + G.head; B.nod = nod;

  // Feet.
  const F = G.G;
  F.x = f.x + B.ox; F.y = f.y + B.oy; F.vx = G.vx; F.vy = G.vy; F.yaw = hw; F.spin = G.spin; F.k = k;
  F.toe = m.sk.sides[0].toeOff[2];
  const stance = set * (1 - back);
  F.wide = lerp(give && t > K.c1 ? lerp(0.22, 0.16, back) : 0.22, open ? 0.18 : 0.34, stance);
  // In the gun the foot on the side he opens to steps out toward the back.
  F.deep = lerp(0.07, open ? 0.16 : 0.26 * X.way, stance);
  // Through the ride the feet stay where they are.
  F.loose = !open && v < 1.5 ? 0.14 * smooth(K.c0 - 0.1, K.c0 + 0.05, t) * (K.known ? 1 - smooth(K.c1, K.c1 + 0.15, t) : 1) : 0;
  F.drive = give ? back * (1 - smooth(K.D + X.carryFor * 0.75, K.e0 + 0.1, t)) : Number.isFinite(X.roll) && !K.quick ? back * 0.6 : 0;
  // Taken over from the pose last shown, whatever differs is carried off.
  const joined = first && !cut;
  if (joined) {
    const was = fkOf(m.sk, m.prev, G.fk), from = feetOf(m, was, m.before);
    seedFeet(G.feet, F, from.every((p) => Math.hypot(p[0] - F.x, p[1] - F.y) < 0.8 * k) ? from : null);
  } else if (first) seedFeet(G.feet, F, null);
  else stepFeet(G.feet, F, dt);
  buildBody(G, m, B, dt, first);
  if (first) { G.took = null; G.handed = false; if (joined) takeOver(G, m, t < 0.1 ? 0.22 : 0.3); }
  carryOff(G, m, dt);
  mixBody(G, m, w, settles || (X.kind === "fake" && !!X.laid && K.rel < Infinity));
}
