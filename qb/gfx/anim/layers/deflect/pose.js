// One man meeting a pass in flight: getting his hands up to it, jumping
// or stretching for it, swatting, tipping or taking it, and coming back
// down. Also the flinch of a man the ball strikes.
import { P, Q, fkOf, toLocal, toWorld, socketQ, newPose, copy, handQ } from "../../skeleton.js";
import { stepGrip, setSocket, BALL } from "../../grip.js";
import { add, sub, mul, mad, mix, dot, len, dist, norm, perp, qi, qm, qv, qa, qs, UP, LEFT, FWD } from "../../vec.js";
import { clamp, lerp, wrap, smooth, damp, qnlerp } from "../../locomotion/math.js";
import { ARM, midOf, hipYaw, chestYaw, sizeOf, layTrunk, lookAt, layHead, layClav, fitOf, poleOf, stash, layArm, clearBody } from "../catch/body.js";
import { looseRun } from "../../../../js/gameday/solid-loose.js";
import { ballHeightAt } from "../../../../js/sim/ball.js";
import { DEFLECT, drawnZ, heldAt, aimOf, thrown } from "./read.js";
import { createShape, shapeOf, strike } from "./shape.js";

const TIED = new Set(["block", "set", "help", "chip"]);
const SECURE = 0.26, KEEP = 0.3, TUCK = 0.24; // a picked ball comes in and goes away
const HELD = KEEP + TUCK;

const dirLocal = (f, v) => { const c = Math.cos(f.face), s = Math.sin(f.face); return [-v[0] * s + v[1] * c, v[2], v[0] * c + v[1] * s]; };
const bez = (a, b, c, t) => { const u = 1 - t; return [0, 1, 2].map((i) => u * u * a[i] + 2 * u * t * b[i] + t * t * c[i]); };
const hopAt = (hop, half, u) => { const x = (u + 0.02) / half; return Math.abs(x) < 1 ? hop * (1 - x * x) : 0; };
const easeOut = (x) => { x = clamp(x, 0, 1); return 1 - (1 - x) * (1 - x); };
// Off quickly and to a soft stop, without a jolt at the start.
const follow = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x) * 0.6 + 0.4 * (1 - (1 - x) * (1 - x)); };
// A follower that eases into and out of its pace: moves D[f] toward
// `goal`, keeping its pace in D[g].
function glide(D, f, g, goal, most, pull, dt) {
  const d = goal - D[f], want = clamp(d * 14, -most, most);
  D[g] += clamp(want - D[g], -pull * dt, pull * dt);
  D[f] += D[g] * dt;
}

// m.deflect. `at`: where the ball will be met, in world yards; `meets`:
// whether the drawn ball should come there; `t`: when.
export function createDeflect() {
  return {
    on: false, meets: false, t: 0, e: 0, will: false, quit: 0, goal: { t: 0, e: 0, hit: false, pt: [0, 0, 0], vel: [0, 0, 0] }, at: [0, 0, 0], mode: "", style: "", r: null, k: null, key: NaN, of: null,
    pt: [0, 0, 0], vel: [0, 0, 0], u: 0, span: 0.3, one: -1, tied: false, hit: false, part: "",
    w: 0, body: 0, eyes: 0, hands: 0, live: 1, turned: 0, face: 0, ox: 0, oy: 0, hop: 0, size: 0.25,
    rel: [0, 0, 0.4], c: [0, 0, 0], c0: [0, 0, 0], v0: [0, 0, 0], f0: 0, set: false, posed: false, looked: false, fresh: true,
    look: { yaw: 0, pitch: 0 }, aim: { twist: 0, hips: 0, pitch: 0, roll: 0, x: 0, y: 0, z: 0 },
    trunk: { w: 0, twist: 0, pitch: 0, roll: 0, shift: [0, 0, 0], lift: 0, knee: 0, leg: 0, hips: 0 },
    bend: { b: [null, null], dt: 0 }, arms: new Float32Array(24), under: null, shape: createShape(), give: 0, way: 0, q: {},
    rise: 0, short: 0, pending: [0, 0, 0], fix: null, fixed: false, took: false, hands0: 1, holds: false, into: null, dt: 0, posed2: false,
  };
}

export function stop(D, m) {
  if (D.on && m.reach && !D.yields) { m.reach.w = m.reach.up = m.reach.turned = 0; m.reach.took = -1; m.reach.open = 0; }
  D.on = D.meets = D.holds = D.posed2 = D.yields = D.ahead = D.struck = D.onBody = false; D.into = null; D.mode = ""; D.r = D.k = null; D.w = D.body = D.eyes = D.hands = D.turned = D.ox = D.oy = D.hop = 0;
}

const LOOSE_WHY = new Set(["", "shoved", "rush", "shed", "rise"]);
const freeMan = (I) => !I.eyes && !I.down && (LOOSE_WHY.has(I.why) || (I.why === "catch" && I.legs)) && !I.hands.press;

// The way he wants to face a ball coming at him: square to the throw,
// opened toward one off to a side.
function faceFor(D, px, py, sc, one) {
  const src = Math.atan2(-D.vel[1], -D.vel[0]), to = Math.atan2(D.pt[1] - py, D.pt[0] - px);
  const off = Math.hypot(D.pt[0] - px, D.pt[1] - py) / sc;
  return src + wrap(to - src) * (one < 0 ? 0.5 : 0.35) * smooth(0.2, 0.6, off);
}
const mostTurn = (I, span) => lerp(1.9, 1.0, smooth(3, 7, I.speed)) * lerp(0.5, 1, smooth(0.1, 0.35, span));
const tiedUp = (s, r, m, t) => heldAt(s, r, m.id, t) || (m.owned > 0.3 && !m.over && !!m.took && TIED.has(m.took.kind)) || !!m.intent.hands.press;

function place(D, s, rec, isTouch, scale, e = 1) {
  const g = aimOf(s, rec, isTouch, scale, D.goal);
  D.t = e < 1 ? D.t + (g.t - D.t) * e * 0.4 : g.t; D.e = g.e; D.will = g.hit;
  for (let i = 0; i < 3; i++) { D.pt[i] += (g.pt[i] - D.pt[i]) * e; D.vel[i] = g.vel[i]; }
}
const keyOf = (s) => (thrown(s) ? s.ball.releaseT : -1);

export function begin(D, m, F, r, k, now, cut = false) {
  const s = F.play, I = m.intent, rec = k || r;
  stop(D, m);
  D.on = true; D.ahead = false; D.cut = cut; D.r = r; D.k = k; D.key = keyOf(s); D.of = s.offense; D.quit = 0;
  place(D, s, rec, !!k, F.scale || 1);
  D.part = k ? k.part || "hand" : "";
  D.hit = !!k;
  D.span = r ? clamp(D.t - r.t0, DEFLECT.least, DEFLECT.lead) : DEFLECT.least;
  // Told late, live: the hands still start from where they are.
  D.age = 0; D.late = false; D.tv = D.vx = D.vy = 0; D.quitB = D.quitE = 0; D.quitU = 0; D.aw = [0, 0];
  if (r && !k && !D.cut) {
    if (D.t - now < D.span) D.span = clamp(D.t - now + 0.01, DEFLECT.least, D.span);
    D.late = D.t - now < D.span - 0.005;
  }
  // A miss told late is a gesture after the ball, and takes its time.
  D.come = D.late && !D.will ? 0.28 : Math.max(DEFLECT.least, 0.16);
  D.tied = tiedUp(s, r, m, r ? Math.max(r.t0, Math.min(now, r.t)) : rec.t);
  D.mode = "go"; D.live = 1; D.set = D.posed = D.looked = false; D.fresh = true; D.give = 0; D.way = 0; D.fix = D.fixed = D.took = D.holds = false; D.short = 0; D.rise = 0; D.at = D.pt.slice();
  D.face = I.face; D.look.yaw = D.look.pitch = 0; D.bend.b[0] = D.bend.b[1] = null;
  const o = D.trunk; o.twist = o.pitch = o.roll = o.hips = o.lift = o.knee = 0; o.shift[0] = o.shift[1] = o.shift[2] = 0;
  D.size = (BALL * (F.ballK || 1) * 0.72) / m.frame.k;

  choose(D, m, r, k, now);
}

function choose(D, m, r, k, now) {
  const I = m.intent, o = D.trunk;
  D.hand = r ? r.hand : "";
  // Which hands.
  const left = Math.max(0, D.t - now), px = I.x + I.vx * left, py = I.y + I.vy * left;
  const dx = (D.pt[0] - px) / m.frame.k, dy = (D.pt[1] - py) / m.frame.k, off = Math.hypot(dx, dy);
  // Judged from the way he will face it.
  let face = I.face;
  if (!D.tied && freeMan(I)) { const most = mostTurn(I, D.span); face += clamp(wrap(faceFor(D, px, py, m.frame.k, 0) - I.face) * 0.85, -most, most); }
  const side = -dx * Math.sin(face) + dy * Math.cos(face);
  const hand = r ? r.hand : k.part === "hands" ? "both" : "";
  const near = side >= 0 ? 0 : 1;
  D.one = hand === "left" ? 0 : hand === "right" ? 1 : hand === "both" ? -1 : near;
  // A hand named for the far side of him is not believed.
  if (D.one >= 0 && Math.abs(side) > 0.15 && D.one !== near) D.one = near;
  if (D.one < 0 && (D.tied || off > 0.85)) D.one = near;
  const bat = (r ? r.kind : k.kind) === "bat";
  D.style = !r && (D.part === "helmet" || D.part === "body") ? "struck" : bat ? "swat" : D.one < 0 ? "take" : "tip";
  if (k && (k.part === "helmet" || k.part === "body")) D.style = "struck";
  o.leg = D.one === 0 ? 1 : 0;
}

// A touch still to come, known ahead or foreseen on his body. `k` is a
// stand-in { t, x, y, z, part, kind }.
export function foresee(D, m, F, k, now, cut) {
  const s = F.play;
  if (!D.on) { begin(D, m, F, null, k, now, cut); D.k = null; D.hit = false; D.late = !cut; }
  else place(D, s, k, true, F.scale || 1, D.ahead ? damp(0.03, D.dt) : 1);
  D.ahead = true; D.lapse = 0; D.part = k.part; D.will = true;
  if ((k.part === "helmet" || k.part === "body") && D.hands < 0.3) D.style = "struck";
}

// Called off partway: down again from where he is.
function quit(D, now) {
  D.quit = Math.max(0.02, D.hands); D.quitB = D.body; D.quitE = D.eyes; D.quitU = Math.min(0, now - D.t); D.quitL = D.trunk.lift;
  D.t = now; D.will = false;
}

// Before he is animated. `k`: the touch, once it is his.
export function stepDeflect(D, m, F, k, now, dt, cut) {
  const s = F.play, I = m.intent, b = s.ball, sc = m.frame.k;
  if (D.key < 0 && thrown(s)) {
    // The throw he wound up for has left.
    D.key = b.releaseT;
    if (D.r) { place(D, s, D.r, false, F.scale || 1, damp(0.03, dt)); D.span = clamp(D.t - D.r.t0, D.span, DEFLECT.lead); }
  }
  if (k && !D.k) {
    D.k = k; D.hit = true; D.part = k.part || "hand";
    if (k.part === "helmet" || k.part === "body") { if (D.hands < 0.3) D.style = "struck"; }
    else if (D.style === "struck" && D.r) choose(D, m, D.r, k, now);
    D.ahead = D.yields = false;
    if (D.style !== "struck" && (k.part === "helmet" || k.part === "body")) D.struck = true;
    // (A few hundredths off, his own clock is kept.)
    const was = D.t, keep = !D.fresh && !cut && D.fix;
    D.will0 = D.will && !D.ahead;
    place(D, s, k, true, F.scale || 1);
    if (keep && Math.abs(D.t - was) < 0.06) D.t = was;
  } else if (D.yields) {
    D.will = D.meets = false;
    if (D.live <= 0) { stop(D, m); return; }
  } else if (!D.k && D.ahead) {
    // Foreseen and not come: it went by.
    D.lapse += dt;
    if (D.lapse > 0.05 || now > D.t + 0.08 || b.state !== "air") {
      if (!D.r) { stop(D, m); return; }
      D.ahead = false; D.part = ""; D.meets = false; choose(D, m, D.r, null, now);
      if (now >= D.t) quit(D, now);
    }
  } else if (!D.k && D.r && D.mode === "go" && !D.quit) {
    // He has changed his mind about which hands.
    if (D.r.hand !== D.hand && D.hands < 0.6 && now < D.t - 0.12) {
      // Both hands already going up stay up.
      if (D.one < 0 && D.hands > 0.15 && D.r.hand !== "both") D.hand = D.r.hand;
      else choose(D, m, D.r, null, now);
    }
    // Called off: the ball went elsewhere, or never came.
    const off = (D.key >= 0 && b.state !== "air") || (D.r.t1 != null && D.r.t1 <= D.r.t + 1e-6 && now >= D.r.t1) || (D.key < 0 && D.r.hit === false && now >= D.r.t1 - 0.15 && !s.throwQueue && !s.tape);
    if (off && now < D.t - 0.05) quit(D, now);
    else if (now < D.t) place(D, s, D.r, false, F.scale || 1, cut ? 1 : Math.max(damp(0.03, dt), smooth(-0.12, -0.03, now - D.t)));
  }
  const u = (D.u = now - D.t), R = DEFLECT.recover;
  const took = !!D.k && !D.k.out && b.state === "carried" && I.ball.held;
  if (took && D.mode !== "held") { D.mode = "held"; if (D.style === "struck") { D.style = "take"; D.one = -1; } }
  else if (!took && D.mode === "held") D.mode = "after";
  else if (D.mode === "go" && u >= 0) D.mode = "after";

  const ok = !I.down && !I.eyes && I.why !== "fall" && I.why !== "rising" && !D.yields;
  D.live = cut || D.fresh ? +ok : clamp(D.live + (ok ? dt / 0.15 : -dt / (D.yields ? 0.18 : 0.12)), 0, 1);
  const span = D.span;
  const up = smooth(-span, -span * 0.2, u);
  D.age += dt;
  // Begun inside its own span, it comes in from nothing.
  const come = D.late ? smooth(0, D.come, D.age) : 1;
  if (D.style === "struck") {
    D.hands = 0; D.body = u < 0 ? 0 : 1 - smooth(0.25, R, u); D.eyes = 0;
  } else if (D.mode === "held") {
    D.hands = u < HELD ? 1 : 0;
    D.body = 1 - smooth(KEEP * 0.6, HELD - 0.02, u);
    D.eyes = 1 - smooth(0.08, 0.3, u);
  } else {
    const rise = lerp(clamp((u + span) / (span * 0.85), 0, 1), easeOut((u + span) / (span * 0.85)), 0.5);
    D.hands = u < 0 ? smooth(0, 1, rise) : 1 - smooth(R * 0.3, R * 0.85, u);
    D.body = u < 0 ? up : 1 - smooth(R * 0.3, R, u);
    D.eyes = u < 0 ? smooth(-span - 0.05, -span * 0.5, u) : 1 - smooth(R * 0.6, R + 0.2, u);
    if (D.quit) { D.hands *= D.quit; D.body *= D.quitB; D.eyes *= D.quitE; }
    else { D.hands *= come; D.body *= come; D.eyes *= come; }
  }
  const end = D.mode === "held" ? HELD + 0.15 : R + 0.2;
  const free = freeMan(I) && !D.tied && !D.yields;

  // Turn to the ball.
  if (D.style !== "struck") {
    if (u < 0 && free) {
      const left = -u, px = I.x + I.vx * left, py = I.y + I.vy * left;
      const to = Math.atan2(D.pt[1] - py, D.pt[0] - px);
      const off = Math.hypot(D.pt[0] - px, D.pt[1] - py) / sc;
      let g = wrap(faceFor(D, px, py, sc, D.one) - I.face);
      if (!D.way && Math.abs(g) > 2.4) D.way = Math.sign(g);
      if (D.way && g * D.way < -1.6) g += D.way * 2 * Math.PI;
      const most = mostTurn(I, span);
      const goal = clamp(g * 0.85, -most, most) * smooth(-span, -span * 0.35, u);
      if (cut) { D.turned = goal; D.tv = 0; } else glide(D, "turned", "tv", goal, 9, 70, dt);
      // He has come round the other side of it: the near hand takes over
      // while the hands are still low.
      if (D.one >= 0 && D.hands < 0.25 && u < -0.08) {
        const f = I.face + clamp(g * 0.85, -most, most), side = (-(D.pt[0] - px) * Math.sin(f) + (D.pt[1] - py) * Math.cos(f)) / sc;
        if ((D.one ? side : -side) > 0.2) { D.one = 1 - D.one; D.trunk.leg = D.one ? 0 : 1; }
      }
      // Close what his arms cannot.
      const z = sizeOf(m.sk), reach = (D.one < 0 ? 0.62 : 0.95) * z.arm + (D.one < 0 ? 0 : z.half * 0.6);
      let need = clamp(off - reach, 0, D.will ? DEFLECT.step : DEFLECT.step * 0.4) * sc * smooth(-span, -span * 0.15, u) * lerp(1, 0.6, smooth(4, 8, I.speed));
      // Ground made up is kept, though the ball turns out to go by.
      if (!D.will && u > -0.2) need = Math.max(need, Math.hypot(D.ox, D.oy));
      const gx = Math.cos(to) * need, gy = Math.sin(to) * need;
      if (cut) { D.ox = gx; D.oy = gy; D.vx = D.vy = 0; }
      else { glide(D, "ox", "vx", gx, 2.5 * sc, 25 * sc, dt); glide(D, "oy", "vy", gy, 2.5 * sc, 25 * sc, dt); }
      D.face = wrap(I.face + D.turned);
    } else if (u >= 0) {
      if (D.fresh) { D.face = I.face; D.turned = 0; }
      const hold = D.mode === "held" ? 1 - smooth(0.08, 0.45, u) : 1 - smooth(R * 0.25, R, u);
      D.tv = D.vx = D.vy = 0;
      const rate = (D.mode === "held" ? 7 : 5) * dt;
      // Held where he faced it, then let go back to the game's facing.
      const kept = clamp(wrap(D.face - I.face), -2.2, 2.2);
      const tr = D.turned + clamp(wrap(kept - D.turned) * hold, -8 * dt, 8 * dt);
      const go = Math.min(Math.abs(tr), Math.abs(tr) * damp(0.1, dt) * (1 - hold) + 0.6 * dt * (1 - hold), rate);
      D.turned = tr - Math.sign(tr) * go;
      D.face = wrap(I.face + D.turned);
      const n = Math.hypot(D.ox, D.oy);
      if (n > 0) { const f = Math.max(0, n - (0.5 + 0.2 * I.speed) * sc * smooth(0.1, 0.35, u) * dt) / n; D.ox *= f; D.oy *= f; }
    } else {
      D.turned -= clamp(D.turned, -8 * dt, 8 * dt);
      D.face = wrap(I.face + D.turned);
    }
  }
  if (u > end && Math.abs(D.turned) < 0.02 && Math.hypot(D.ox, D.oy) < 0.01) { stop(D, m); return; }
  if (u > end + 1.2) { stop(D, m); return; }
  if (D.yields) { const g = 1 - damp(0.04, dt); D.ox *= g; D.oy *= g; D.turned *= g; }
  I.x += D.ox; I.y += D.oy;
  if (D.turned) I.face = wrap(I.face + D.turned);

  const live = D.live;
  D.w = Math.max(D.hands, D.body * 0.6) * live;
  if (freeMan(I) && !D.yields && !(D.style === "struck" && !D.k)) {
    if (I.over === "upper" || I.over === "right") { I.over = ""; I.legs = true; I.source = "locomotion"; }
    I.hands.world = I.hands.pin = I.hands.reach = 0;
    const c = Math.max(D.body, D.eyes) * live;
    I.chest *= 1 - c; I.look *= 1 - c; I.bow *= 1 - D.body * live;
  }
  D.holds = holds(D) && !!I.ball.on;
  if (D.mode === "held" && I.ball.on && u < HELD) { I.ball.style = "tuck"; I.ball.both = 0; }
  if (m.reach && !D.yields) {
    const Q0 = m.reach;
    Q0.w = D.tied ? 0 : Math.max(D.w, u < 0 ? 0.02 : 0); Q0.up = D.hands * live; Q0.turned = D.turned;
    Q0.took = D.mode === "held" && u < HELD ? u : -1; Q0.open = D.tied ? 0 : D.body * live;
  }
  if (D.w > 0.05 && !D.tied && !D.yields && (D.mode !== "held" || D.u < HELD)) m.layer = "deflect";
  D.fresh = false;
}

// ---------------------------------------------------------------- trunk
// The point he reaches for, carried with him so it sits from him now as
// it will when the ball gets there.
function aheadOf(D, m) {
  const I = m.intent, left = Math.max(0, -D.u);
  return toLocal(m.frame, [D.pt[0] - I.vx * left, D.pt[1] - I.vy * left, D.pt[2]]);
}

function trunk(D, m, pose, dt) {
  const { sk, fk } = m, z = sizeOf(sk), A = z.arm, o = D.trunk, a = D.aim, u = D.u;
  const own = m.owned > 0 && !m.over ? m.owned : 0;
  const w = D.body * D.live;
  if (w <= 1e-3) { D.rise = 0; return; }
  const mid = midOf(fk), hip = hipYaw(fk), ball = aheadOf(D, m);
  let twist = a.twist, hips = a.hips, pitch = a.pitch, roll = a.roll, sx = a.x, sy = a.y, sz = a.z, lift = 0, knee = 0;

  if (D.style === "struck") {
    const v = dirLocal(m.frame, D.vel), ch = qa(UP, chestYaw(fk)), l = qv(qi(ch), norm([v[0], 0, v[2]], [0, 0, -1]));
    const force = 0.5 + 0.5 * clamp(D.k && Number.isFinite(D.k.force) ? D.k.force : 0.5, 0, 1);
    const jolt = Math.sin(Math.PI * clamp(u / 0.45, 0, 1) ** 0.6) * force * (D.tied ? 0.5 : 1);
    const cq = Q(fk, 4), upv = qv(cq, UP), c0 = chestYaw(fk), cl = qv(qa(UP, -c0), upv);
    o.twist = wrap(c0 - hip); o.hips = 0;
    o.pitch = Math.atan2(cl[2], cl[1]) + l[2] * 0.28 * jolt; o.roll = Math.atan2(cl[0], cl[1]) + l[0] * 0.25 * jolt;
    o.shift[0] = o.shift[2] = 0; o.shift[1] = D.tied ? 0 : -0.04 * jolt; o.lift = o.knee = 0; o.w = w;
    layTrunk(sk, pose, fk, o);
    if (D.part === "helmet") {
      D.look.yaw = -l[0] * 0.5; D.look.pitch = l[2] * 0.5;
      layHead(sk, pose, fk, D.look, jolt * w);
    }
    fkOf(sk, pose, fk);
    D.rise = 0;
    return;
  }

  if (u < 0 || !D.posed) {
    const r0 = sub(ball, mid), flat = Math.hypot(r0[0], r0[2]);
    // Chest toward the ball; one hand leads with its own shoulder.
    let g = wrap(Math.atan2(r0[0], r0[2]) - hip);
    const sg = D.one === 0 ? 1 : D.one === 1 ? -1 : 0;
    const lead = D.one < 0 ? 0 : -sg * (D.style === "swat" ? 0.35 : 0.6);
    g = wrap(g + lead * smooth(0.2, 0.6, flat)) * smooth(0.05, 0.3, flat);
    if (D.one < 0 && !D.tied) {
      const v = dirLocal(m.frame, D.vel), src = wrap(Math.atan2(-v[0], -v[2]) - hip);
      g = wrap(g + wrap(src - g) * 0.35);
    }
    const most = D.tied ? 0.45 : 0.95;
    hips = D.tied ? 0 : clamp(g - clamp(g, -most, most), -0.45, 0.45);
    twist = clamp(g - hips, -most, most);
    if (D.tied) twist = clamp(wrap(chestYaw(fk) - hip) + clamp(wrap(g - wrap(chestYaw(fk) - hip)), -0.4, 0.4), -1, 1);

    // Height: stand tall, then jump.
    const top = (D.one < 0 ? 0.85 : 1.02) * A;
    const tall = D.tied ? 0.04 : Math.min(Math.max(0, z.pelvis - fk.gp[4]), 0.12 * z.leg);
    const over = r0[1] - top;
    sy = over > 0 ? Math.min(tall, over) : clamp((r0[1] + 0.55 * A), -0.22 * z.leg, 0) * (D.tied ? 0.3 : 1);
    const need = over - sy;
    // No higher than there was time to get up.
    const high0 = Math.min(D.tied ? 0.12 : DEFLECT.hop, 5.35 * Math.max(0, D.span - 0.02) ** 2 * 1.3);
    const hop = need > 0.03 && high0 > 0.05 && !(D.late && D.come > 0.2) ? clamp(need + 0.04, Math.min(0.08, high0), high0) : 0;
    // Once off the ground the jump is what it is.
    const aloft = D.trunk.lift > 0.02;
    D.hop = D.posed && !m.cut ? D.hop + (hop - D.hop) * damp(aloft ? 0.4 : 0.05, dt) : hop;

    // Lean after it.
    const ch = qa(UP, hip + hips + twist), r = qv(qi(ch), r0);
    const ix = sg * (0.35 * A + z.half * 0.5), iz = (D.one < 0 ? 0.7 : 0.6) * A;
    const ex = clamp(r[0] - ix, -0.7, 0.7), ez = clamp(r[2] - iz, -0.6, 0.7);
    const high = smooth(0.2, 0.9, r0[1] / A), low = smooth(-0.2, -0.9, r0[1] / A);
    pitch = lerp(0.12, -0.06, high) + 0.3 * low + clamp(ez * 0.7, -0.15, 0.35);
    if (D.style === "swat") pitch += 0.08;
    // Reaching high with one hand, the other shoulder drops.
    roll = clamp(ex * 0.6, -0.3, 0.3) - sg * 0.14 * high;
    const room = D.tied ? 0.04 : 0.12;
    const sh = qv(ch, [clamp(ex * 0.35, -room, room), 0, clamp(ez * 0.35, -room, room)]);
    sx = sh[0]; sz = sh[2];
    if (D.tied) {
      const c0 = chestYaw(fk), cl = qv(qa(UP, -c0), qv(Q(fk, 4), UP));
      pitch = lerp(Math.atan2(cl[2], cl[1]), pitch, 0.5); roll = lerp(Math.atan2(cl[0], cl[1]), roll, 0.5);
    }
    const e = D.posed && !m.cut ? damp(0.04, dt) : 1;
    a.twist += clamp((twist - a.twist) * e, -8 * Math.max(dt, e === 1 ? 1 : 0), 8 * Math.max(dt, e === 1 ? 1 : 0));
    a.hips += (hips - a.hips) * e; a.pitch += (clamp(pitch, -0.2, 0.7) - a.pitch) * e; a.roll += (roll - a.roll) * e;
    a.x += (sx - a.x) * e; a.y += (sy - a.y) * e; a.z += (sz - a.z) * e;
    twist = a.twist; hips = a.hips; pitch = a.pitch; roll = a.roll; sx = a.x; sy = a.y; sz = a.z;
    D.posed = true;
  } else {
    const back = 1 - smooth(0.05, 0.4, u);
    sx *= back; sy *= back; sz *= back;
    const k = Math.sin(Math.PI * clamp(u / 0.5, 0, 1));
    if (D.mode === "held") {
      pitch = lerp(pitch, 0.25, smooth(0.05, 0.3, u)) + 0.1 * k; roll *= back; sy -= 0.04 * k;
      twist *= 1 - smooth(0.06, 0.45, u); hips *= 1 - smooth(0.08, 0.45, u);
    } else {
      const sg = D.one === 0 ? 1 : D.one === 1 ? -1 : 0;
      if (D.style === "swat") { pitch += 0.3 * k; sy -= D.tied ? 0 : 0.06 * k; twist -= sg * 0.35 * k; }
      else if (D.hit) { pitch += 0.12 * k; twist -= sg * 0.15 * k; }
      else { pitch += 0.1 * k; roll += sg * 0.08 * k; }
      roll *= 1 - smooth(0.1, 0.45, u);
      if (!D.tied) { twist *= 1 - smooth(0.2, 0.6, u); hips *= 1 - smooth(0.1, 0.5, u); }
    }
  }
  let rise = 0;
  if (D.hop > 0.01) {
    const half = Math.sqrt((2 * D.hop) / 10.7) + 0.04;
    // Told late, he gets up faster than he comes down.
    const pre = Math.min(half, Math.max(0.08, D.span - 0.02));
    lift = hopAt(D.hop, u < -0.02 ? pre : half, u);
    // Called off in the air, he drops from where he was.
    if (D.quit && D.quitU < 0) lift = D.quitL * Math.max(0, 1 - (u / (half + 0.05)) ** 2);
    if (u < 0) rise = hopAt(D.hop, half, 0) - lift;
    knee = D.tied ? 0 : smooth(-pre - 0.08, -pre * 0.1, u + (D.quit ? D.quitU : 0)) * (1 - smooth(half * 0.2, half + 0.12, u)) * smooth(0.05, 0.15, D.hop);
    if (!D.tied) sy -= 0.07 * Math.exp(-(((u - half - 0.07) / 0.09) ** 2)) * smooth(0.05, 0.25, D.hop);
  }
  const keep = 1 - 0.5 * own * (D.tied ? 0 : 1);
  o.twist = twist; o.hips = hips; o.pitch = pitch; o.roll = roll;
  o.shift[0] = sx; o.shift[1] = sy; o.shift[2] = sz;
  o.w = w * keep;
  o.lift = lift; o.knee = knee;
  D.rise = rise * o.w;
  layTrunk(sk, pose, fk, o);
}

// ---------------------------------------------------------------- hands
const level = (fk) => qa(UP, chestYaw(fk));

// Draws a ball's middle (chest frame) within reach of the hands on it.
function fit(sk, c, size, one, more = 0) {
  const z = sizeOf(sk), L = z.arm + 0.1 + more;
  const out = smooth(z.half * 0.8, z.half + 0.3 * z.arm, Math.abs(c[0]));
  c = clearBody(sk, [c[0], c[1], Math.max(c[2], lerp(z.front + 0.08, -0.15 * z.arm, out))], size, 0);
  c[1] = clamp(c[1], -1.2 * z.arm, 1.3 * z.arm);
  for (let pass = 0; pass < 3; pass++) for (let i = 0; i < 2; i++) {
    if (one >= 0 && one !== i) continue;
    const S = [(i ? -1 : 1) * z.half * 0.85, 0.02, 0.04], d = sub(c, S), n = len(d);
    if (n > L) c = mad(S, d, L / n);
  }
  return c;
}

// How hand i lies on a ball at c: the way out from the ball to the palm,
// the way the fingers point, and the way the elbow bends.
function grip(D, m, i, c, mid, lv) {
  const { sk, fk } = m, z = sizeOf(sk), sg = i ? -1 : 1;
  const sh = P(fk, sk.sides[i].arm.a), arm = norm(sub(c, sh), FWD);
  const rel = qv(qi(lv), sub(c, mid)), v = norm(dirLocal(m.frame, D.vel), [0, 0, -1]);
  const high = smooth(-0.45, 0.05, rel[1] / z.arm);
  let out, along, el;
  if (D.style === "swat") {
    // Palm down and into the ball, chopping through it.
    const S = stroke(D, m, lv, i);
    out = norm(mad(mad(mul(S, -1), v, 0.5), qv(lv, [sg, 0, 0]), D.one < 0 ? 0.9 : 0.25));
    along = norm(mad(arm, S, 0.2));
    el = qv(lv, [sg * 0.8, -0.45, -0.3]);
  } else if (D.style === "tip" && D.mode !== "held") {
    // Fingers up into its path, palm to the ball.
    out = norm(mad(mad(mul(v, 0.8), arm, -0.6), qv(lv, [sg, -0.3, 0]), 0.35));
    along = arm;
    el = qv(lv, [sg * 0.6, -0.75, -0.2]);
  } else {
    const yaw = clamp(Math.atan2(rel[0], Math.max(0.2, rel[2])), -1.1, 1.1) * 0.6, L = qm(lv, qa(UP, yaw));
    out = norm(qv(L, mix([0.7, -0.68, -0.2], [0.92, -0.15, -0.35], high).map((x, j) => (j ? x : x * sg))));
    along = norm(qv(L, mix([-0.28, -0.12, 0.95], [-0.12, 0.95, 0.28], high).map((x, j) => (j ? x : x * sg))));
    if (D.one >= 0) { out = norm(mix(out, norm(mad(mul(arm, -0.7), v, 0.6)), 0.6)); along = norm(mix(along, arm, 0.6)); }
    el = qv(lv, [sg * lerp(0.25, 0.75, high), lerp(-0.95, -0.65, high), lerp(-0.2, 0.05, high)]);
  }
  out = norm(out, [0, 0, -1]);
  const d = norm(perp(along, out), norm(perp(UP, out), FWD));
  return { out, d, el: norm(el) };
}

// The way a swatting hand travels through the ball.
function stroke(D, m, lv, i) {
  const sg = i ? -1 : 1;
  return norm(qv(lv, D.one < 0 ? [0, -0.85, 0.5] : [-sg * 0.4, -0.8, 0.45]));
}

// Wrist for a palm laid on the ball. A tip meets it nearer the fingers.
function wristFor(D, c, g) {
  const f = fitOf(D.size), tip = D.style === "tip" && D.mode !== "held";
  return mad(mad(c, g.out, (tip ? 0.2 : 0.265) * f), g.d, -(tip ? 0.5 : 0.316) * f);
}

function lay(D, m, pose, i, wrist, g, mid, lv, w, curl) {
  const { sk, fk } = m, z = sizeOf(sk), S = sk.sides[i], sg = S.sg;
  if (w <= 1e-3) { D.bend.b[i] = null; return; }
  const rel = qv(qi(lv), sub(wrist, mid));
  const n = dist(P(fk, S.arm.a), wrist) / z.arm;
  layClav(sk, pose, fk, i, 0.25 * smooth(0.75, 1.05, n) * w, 0.25 * smooth(0.1, 0.7, rel[1] / z.arm) * w);
  const via = add(mid, qv(lv, [sg * (z.half + 0.05), -0.3 * z.arm, 0.55 * z.arm]));
  layArm(sk, pose, fk, i, wrist, handQ(S, g.d, mul(g.out, -1)), g.el, curl, w, via, D.bend);
}

function look(D, m, F, pose, dt) {
  const w = D.eyes * D.live * (D.tied ? 0.7 : 1);
  if (w <= 1e-3) return;
  const s = F.play, b = s.ball, now = D.t + D.u;
  let p = D.pt;
  const flown = D.key >= 0 && thrown(s);
  if (D.u < 0 && flown && now > b.releaseT) {
    const e = clamp(D.e + D.u, 0, b.T), k = e / b.T;
    const q = [lerp(b.from.x, b.target.x, k), lerp(b.from.y, b.target.y, k), drawnZ(b, ballHeightAt(b, e), b.releaseT + e, F.scale || 1)];
    p = mix(q, D.pt, smooth(0.2, 0.04, -D.u));
  } else if (D.k && D.k.out) {
    const q = looseRun(D.k, b.from, null).at(D.u + 0.1, D.q);
    p = [q.x + D.at[0] - D.k.x, q.y + D.at[1] - D.k.y, q.z + (D.at[2] - D.k.z) * 0.7];
  } else if (D.mode !== "held" && flown && b.state === "air") {
    const e = clamp(D.e + D.u, 0, b.T), k = e / b.T;
    p = [lerp(b.from.x, b.target.x, k), lerp(b.from.y, b.target.y, k), drawnZ(b, ballHeightAt(b, e), b.releaseT + e, F.scale || 1)];
  }
  const tgt = D.mode === "held" && D.set ? D.c : toLocal(m.frame, p);
  lookAt(m.sk, m.fk, tgt, D.look, D.looked && !m.cut ? damp(0.05, dt) : 1, D.one === 0 ? 1 : D.one === 1 ? -1 : 0, 2.6, NaN, D.looked && !m.cut ? 10 * dt : Infinity);
  D.looked = true;
  layHead(m.sk, pose, m.fk, D.look, w);
  fkOf(m.sk, pose, m.fk);
}

// Lays the reach over the finished pose.
export function poseDeflect(D, m, F, dt) {
  const { sk, fk, pose } = m, z = sizeOf(sk), A = z.arm, u = D.u;
  if (D.style === "struck") {
    if ((D.k || D.ahead) && !D.set) { D.at = struckAt(D, m, F); D.set = u >= 0 && !!D.k; D.meets = true; }
    trunk(D, m, pose, dt);
    return;
  }
  trunk(D, m, pose, dt);
  look(D, m, F, pose, dt);
  const mid = midOf(fk), lv = level(fk), inv = qi(lv), I = m.intent;
  const w = D.hands * D.live;
  D.bend.dt = dt; if (m.cut) D.bend.b[0] = D.bend.b[1] = null;

  let c;
  if (u < 0 || !D.set) {
    const left = Math.max(0, -u), rise = D.rise || 0;
    const top = [mid[0], mid[1] + rise, mid[2]];
    const want = qv(inv, sub(aheadOf(D, m), top));
    let rel = qv(inv, sub(within(D, m, add(mid, qv(lv, fit(sk, want, D.size, D.one, 0.1))), mid, lv), mid));
    // Hands already up follow a moving point without a jolt.
    if (w > 0.05 && D.aw && (D.aw[0] > 0 || D.aw[1] > 0) && !m.cut && D.fix) {
      const go = sub(rel, D.rel), n = len(go), most = (D.will ? 9 : 4) * dt + 1e-6;
      rel = mad(D.rel, go, Math.min(Math.max(damp(0.02, dt), smooth(0.12, 0.03, left)), most / Math.max(n, 1e-6)));
    }
    D.rel = rel; D.c0 = rel; D.f0 = m.frame.face; D.v0 = qv(inv, dirLocal(m.frame, D.vel));
    D.short = dist(rel, want);
    c = add(mid, qv(lv, rel));
    D.meets = D.live > 0.5 && D.will;
    D.pending = [I.vx * left, I.vy * left, rise * m.frame.k];
    if (u >= 0) D.set = true;
  } else {
    const lag = clamp(wrap(D.f0 - m.frame.face), -0.8, 0.8) * 0.5 * (1 - smooth(0.05, 0.35, u));
    c = add(mid, qv(qm(qa(UP, lag), lv), D.c0));
  }
  if (w <= 1e-3) {
    if (u < 0) D.at = D.tied ? add(toWorld(m.frame, c), D.pending) : D.pt.slice();
    D.bend.b[0] = D.bend.b[1] = null; D.aw[0] = D.aw[1] = 0;
    return;
  }

  // The path of the hands through the point.
  const v = norm(dirLocal(m.frame, D.vel), [0, 0, -1]);
  const swing = Math.min(0.14, D.span * 0.5), back = D.quit ? -D.quitU : -u;
  const x = clamp(back / swing, 0, 1) * (D.quit ? 1 - smooth(0, 0.15, u) : 1), go = D.quit ? 0.5 : 1;
  for (let i = 0; i < 2; i++) {
    // A hand taken up or let go partway eases across.
    const on = D.one < 0 || D.one === i ? 1 : 0;
    D.aw[i] = m.cut || w < 0.08 ? on : D.aw[i] + clamp(on - D.aw[i], -dt / 0.12, dt / 0.12);
    const wi = w * smooth(0, 1, D.aw[i]);
    if (wi <= 1e-3) {
      // The free arm balances a one-handed reach.
      if (!D.tied && D.hop > 0.05) {
        const sg = i ? -1 : 1, sh = P(fk, sk.sides[i].arm.a);
        const T = add(sh, qv(lv, [sg * 0.55 * A, -0.45 * A, 0.35 * A]));
        const g = { out: norm(qv(lv, [sg, 0, -0.3])), d: norm(qv(lv, [sg * 0.3, -0.5, 0.8])), el: norm(qv(lv, [sg * 0.5, -0.3, -0.8])) };
        g.d = norm(perp(g.d, g.out), FWD);
        lay(D, m, pose, i, T, g, mid, lv, w * 0.7 * smooth(0.05, 0.2, D.hop), 0.1);
      }
      continue;
    }
    const g = grip(D, m, i, c, mid, lv);
    let off = [0, 0, 0];
    if (D.style === "swat") {
      const S = stroke(D, m, lv, i);
      off = mul(S, -0.25 * A * (1 - (1 - x) * (1 - x)));
      if (u >= 0) off = mad(off, S, go * (D.hit ? 0.7 : 0.55) * A * follow(u / 0.26));
    } else if (D.style === "tip") {
      // Up through it, and on with the ball.
      const S = norm(mad(v, UP, 0.5));
      off = mul(norm(sub(c, mid)), -0.16 * A * x * x);
      if (u >= 0) off = mad(mad(off, S, go * (D.hit ? 0.4 : 0.3) * A * follow(u / 0.28)), UP, -0.25 * A * smooth(0.1, 0.5, u));
    } else {
      const sg = i ? -1 : 1;
      off = mad(mul(g.out, 0.07 * x), v, -0.08 * A * x);
      if (u >= 0 && D.hit) off = mad(mad(off, v, 0.3 * A * follow(u / 0.18)), qv(lv, [sg * 0.5, -0.8, 0]), 0.3 * A * smooth(0.05, 0.4, u));
      else if (u >= 0) off = mad(mad(off, g.out, -0.06 * follow(u / 0.12)), v, go * 0.3 * A * follow(u / 0.3));
    }
    let h = add(c, off);
    if (u > 0) h = mix(h, add(mid, qv(lv, clearBody(sk, qv(inv, sub(h, mid)), D.size))), smooth(0, 0.1, u));
    const wrist = wristFor(D, h, g);
    lay(D, m, pose, i, wrist, g, mid, lv, wi, D.style === "take" && u > 0 ? 0.2 : -0.1);
  }
  fkOf(sk, pose, fk);
  if (D.struck || (D.ahead && (D.part === "helmet" || D.part === "body"))) {
    // Past his hands and onto his body.
    // (Found out only as it lands, it meets him where his hands were.)
    if (!D.onBody || u < 0) { if (!(D.struck && D.fix && D.will0 && dist(D.at, D.pt) < 0.5 * (F.scale || 1))) D.at = struckAt(D, m, F); }
    D.onBody = !!D.k && u >= 0; D.meets = true; D.fix = D.fixed = true;
    return;
  }
  if (u < 0) {
    // Where the ball meets the hand as it will be drawn. While he is
    // still coming round, that is taken to be the point itself.
    // (A reach told late is not yet to be trusted.)
    const now = add(toWorld(m.frame, c), D.pending), win = Math.min(0.24, D.span * 0.7);
    D.at = mix(D.pt, now, D.tied ? 1 : smooth(win, win * 0.4, -u) * smooth(0.3, 0.9, D.hands));
    D.fix = true;
  }
  if (u >= 0 && !D.fixed) { D.fixed = true; if (!D.fix) D.at = toWorld(m.frame, c); }
}

// Where the ball strikes his helmet or pads.
function struckAt(D, m, F) {
  const S = shapeOf(m, D.shape), r = 0.32 * BALL * (F.scale || 1), I = m.intent, left = Math.max(0, -D.u);
  const go = [I.vx * left, I.vy * left, 0];
  const q = add(strike(S, sub(D.pt, go), norm(D.vel, [0, 1, 0]), r, D.part === "helmet" ? "helmet" : "body"), go);
  const off = sub(q, D.pt), n = len(off), most = DEFLECT.bend * (F.scale || 1);
  return mad(D.pt, off, n > most ? most / n : 1);
}

// Pulls c in until every wrist on it is within its arm's length.
function within(D, m, c, mid, lv) {
  const { sk, fk } = m, L = sizeOf(sk).arm * 0.975;
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < 2; i++) {
    if (D.one >= 0 && D.one !== i) continue;
    const sh = P(fk, sk.sides[i].arm.a), wr = wristFor(D, c, grip(D, m, i, c, mid, lv)), d = sub(wr, sh), n = len(d);
    if (n > L) c = mad(c, d, -(n - L) / n);
  }
  return c;
}

// ---------------------------------------------------------------- taken
const HOLD = [{ out: [0.73, -0.17, 0.66], along: [-0.56, 0.4, 0.73] }, { out: [-0.87, 0.15, -0.47], along: [-0.16, 0.81, 0.56] }];

export const holds = (D) => !!D && D.on && D.mode === "held" && D.u < HELD && D.live > 0;

export function holdDeflect(D, m, F, dt, size, below) {
  const { sk, pose, fk, grip: G } = m, z = sizeOf(sk), A = z.arm, t = Math.max(0, D.u);
  if (!m.intent.ball.on) return false;
  D.size = size;
  trunk(D, m, pose, dt);
  look(D, m, F, pose, dt);
  if (!D.under) D.under = newPose(sk);
  const first = !D.took;
  if (first || G.on < 1) { stepGrip(G, "tuck", 1, 0, 0, true); m.grab = [0, 0, 0]; }
  copy(D.under, pose);
  below();
  const Rn = m.runner;
  if (D.into) { D.into(); D.into = null; }
  G.on = 1;
  const endC = P(fk, 27), endQ = Q(fk, 27), endW = P(fk, 20), endH = Q(fk, 20), endE = poleOf(sk, fk, 1);
  stash(pose, 1, D.arms);
  copy(pose, D.under); fkOf(sk, pose, fk);

  const own = m.owned > 0 && !m.over ? m.owned : 0;
  const mid = midOf(fk), cq = Q(fk, 4), lv = own > 0 ? qs(level(fk), cq, own) : level(fk), inv = qi(lv);
  if (first) {
    D.took = true;
    const I = m.intent, back = Math.min(t, 0.1);
    let r = qv(inv, sub(toLocal(m.frame, [D.pt[0] + I.vx * back, D.pt[1] + I.vy * back, D.pt[2]]), mid));
    if (D.fix && t < 0.1) r = qv(inv, sub(toLocal(m.frame, [D.at[0] + I.vx * back, D.at[1] + I.vy * back, D.at[2]]), mid));
    if (t > 0.15) r = [(D.one === 1 ? -0.2 : D.one === 0 ? 0.2 : 0) * A, clamp(r[1], -0.6 * A, 0.6 * A), 0.7 * A];
    D.hands0 = D.fix ? 1 : 0.4;
    D.c0 = qv(inv, sub(within(D, m, add(mid, qv(lv, fit(sk, r, size, D.one, 0.1))), mid, lv), mid));
    D.v0 = qv(inv, dirLocal(m.frame, D.vel)); D.f0 = m.frame.face;
    D.at = toWorld(m.frame, add(mid, qv(lv, D.c0)));
  }
  const lag = clamp(wrap(D.f0 - m.frame.face), -0.6, 0.6) * 0.35 * (1 - own) * (1 - smooth(0.05, 0.3, t));
  const c0 = qv(qa(UP, lag), D.c0), v0 = qv(qa(UP, lag), D.v0);
  const secure = [-0.1 * A, -0.34 * A, Math.max(0.42 * A, z.front + size * 0.3)];
  const ctrl = clearBody(sk, mix(mad(c0, norm(v0, [0, 0, -1]), 0.25 * A), secure, 0.25), size, 0.5);
  ctrl[2] = Math.max(ctrl[2], lerp(ctrl[2], z.head + 0.24, smooth(0, 0.2, c0[1])));
  const x = clamp(t / SECURE, 0, 1), e = x * (1.6 - 0.6 * x) * 0.25 + 0.75 * smooth(0, 1, x);
  let r = bez(c0, ctrl, secure, e);
  if (t > 0) r = mix(r, clearBody(sk, r, size, 0.3), smooth(0, 0.12, t) * (1 - smooth(0.4, 1, e)));
  if ((own > 0.5 || (Rn && Rn.move === "stiff")) && t > 0.1) D.give = Math.min(1, D.give + dt / 0.2);
  const k = Math.max(smooth(KEEP - 0.08, HELD, t), smooth(0, 1, D.give));
  const c = mix(add(mid, qv(lv, r)), endC, k);

  const fq = qs(level(fk), cq, 0.7 + 0.3 * own);
  let nose = norm(qv(lv, v0), FWD);
  const held = qv(fq, norm([0.05, 0.95, 0.3]));
  if (dot(nose, held) < 0) nose = mul(nose, -1);
  const sec = smooth(0.03, SECURE + 0.04, t);
  const q = qs(socketQ(norm(mix(nose, held, 0.1 + 0.9 * sec), held), mul(qv(fq, [-0.8, 0.3, 0.5]), -1)), endQ, k);

  const on = lerp(D.hands0, 1, smooth(0, 0.1, t)), off = Math.max(smooth(KEEP + 0.02, HELD, t), smooth(0, 1, D.give));
  D.bend.dt = dt; if (m.cut) D.bend.b[0] = D.bend.b[1] = null;
  const c1 = add(mid, qv(lv, c0));
  for (let i = 0; i < 2; i++) {
    const sg = i ? -1 : 1;
    let wt = on * (D.one < 0 || D.one === i ? 1 : smooth(0.01, 0.16, t));
    if (!i) wt *= 1 - off;
    if (wt <= 1e-3 && !i) continue;
    const g0 = grip(D, m, i, c1, mid, lv);
    let H = HOLD[i];
    if (i) H = { out: mix(H.out, [-0.48, -0.49, 0.73], k), along: mix(H.along, [0.44, 0.58, 0.68], k) };
    const via = qv(fq, [sg, -0.5, 0.1]);
    const out = norm(bez(g0.out, via, qv(fq, H.out), sec), g0.out);
    const d = norm(perp(norm(bez(g0.d, qv(fq, [-sg * 0.3, 0.6, 0.8]), qv(fq, H.along), sec), g0.d), out), g0.d);
    const g = { out, d, el: norm(mix(g0.el, qv(fq, [sg * 0.6, -0.8, -0.1]), sec), g0.el) };
    const wr = wristFor(D, c, g);
    if (i && k > 0) {
      lay(D, m, pose, 1, wr, g, mid, lv, 1, -0.06);
      layArm(sk, pose, fk, 1, mix(P(fk, 20), endW, k), qs(Q(fk, 20), endH, k), norm(mix(poleOf(sk, fk, 1), endE, k)), -0.06, 1);
      const f = smooth(0.5, 1, k), L = ARM[1];
      if (f > 0) for (let j = 0; j < 6; j++) qnlerp(pose.q, L[j] * 4, pose.q, L[j] * 4, D.arms, j * 4, f);
    } else lay(D, m, pose, i, wr, g, mid, lv, wt, -0.08);
  }
  fkOf(sk, pose, fk);
  D.c = c; D.set = true;
  setSocket(sk, pose, fk, c, q, 1);
  return true;
}
