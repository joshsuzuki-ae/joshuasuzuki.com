// One man meeting a pass in flight: getting his hands up to it, jumping
// or stretching for it, swatting, tipping or taking it, and coming back
// down. Also the flinch of a man the ball strikes.
import { P, Q, at, fkOf, toLocal, toWorld, socketQ, newPose, copy, handQ } from "../../skeleton.js";
import { stepGrip, setSocket, BALL } from "../../grip.js";
import { heldLength, broadcastBall } from "../../../football/ball-size.js";
import { add, sub, mul, mad, mix, dot, len, dist, norm, perp, qi, qm, qv, qa, qs, UP, LEFT, FWD } from "../../vec.js";
import { clamp, lerp, wrap, smooth, damp, qnlerp } from "../../locomotion/math.js";
import { ARM, midOf, hipYaw, chestYaw, sizeOf, layTrunk, lookAt, layHead, layClav, fitOf, poleOf, stash, layArm, clearBody } from "../catch/body.js";
import { looseRun } from "../../../../js/gameday/solid-loose.js";
import { ballHeightAt } from "../../../../js/sim/ball.js";
import { FIELD_WIDTH } from "../../../../js/sim/field.js";
import { DEFLECT, drawnZ, heldAt, aimOf, thrown, looksRound } from "./read.js";
import { createShape, shapeOf, strike } from "./shape.js";
import { viewsOf, clearOf } from "./view.js";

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
  D.on = D.meets = D.holds = D.posed2 = D.yields = D.ahead = D.struck = D.onBody = D.known = false; D.into = null; D.mode = ""; D.r = D.k = null; D.w = D.body = D.eyes = D.hands = D.turned = D.ox = D.oy = D.hop = 0;
}

const LOOSE_WHY = new Set(["", "shoved", "rush", "shed", "rise"]);
const freeMan = (I) => !I.eyes && !I.down && (LOOSE_WHY.has(I.why) || (I.why === "catch" && I.legs)) && !I.hands.press;

// The way he wants to face a ball coming at him: square to the throw,
// opened toward one off to a side.
function faceFor(D, px, py, sc, one) {
  const src = Math.atan2(-D.vel[1], -D.vel[0]), to = Math.atan2(D.pt[1] - py, D.pt[0] - px);
  const off = Math.hypot(D.pt[0] - px, D.pt[1] - py) / sc;
  if (tips(D)) {
    // In the lane he squares up to where he meets it, one hand leading
    // with its own shoulder.
    const lead = one < 0 ? 0 : (one ? 1 : -1) * 0.6;
    return src + wrap(to + lead - src) * (one < 0 ? 0.8 : 0.5) * smooth(0.2, 0.6, off);
  }
  return src + wrap(to - src) * (one < 0 ? 0.5 : 0.35) * smooth(0.2, 0.6, off);
}
// How far a man looking round over shoulder D.way opens his chest from
// `face`: back toward the passer, though not so far that where he meets
// the ball, (dx, dy) off him, is left behind that shoulder.
function roundBy(D, dx, dy, face) {
  const w = D.way, over = (a) => { const g = wrap(a - face) * w; return g < -1 ? g + 2 * Math.PI : g; };
  const back = over(Math.atan2(-D.vel[1], -D.vel[0])) - 0.75;
  const to = over(Math.atan2(dy, dx)) + 0.5;
  return clamp(Math.min(back, lerp(back, Math.max(to, back - 0.9), smooth(0.1, 0.4, Math.hypot(dx, dy)))), 0, 2.4);
}
const mostTurn = (I, span) => lerp(1.9, 1.0, smooth(3, 7, I.speed)) * lerp(0.5, 1, smooth(0.1, 0.35, span));
// A reach in the lane, which is drawn long and held out to be read.
const tips = (D) => D.style === "tip" || D.style === "take";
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
  // A tip told late still has the hand there to meet it.
  if (!D.cut && (r ? r.kind : k.kind) !== "bat" && (D.will || k)) {
    if (k) D.late = true;
    if (D.late) D.come = clamp(D.t - now, 0.09, 0.16);
  }
  D.known = false; D.gone = [0, 0, 0]; D.exit = null; D.arms0 = null; D.turnTo = D.gx = D.gy = 0; D.kept = NaN; D.then = null; D.trunk.w = 0; D.awNew = true; D.fx = D.fy = 0; D.raw = NaN; D.spin = 0;
  D.tied = tiedUp(s, r, m, r ? Math.max(r.t0, Math.min(now, r.t)) : rec.t);
  D.mode = "go"; D.live = 1; D.set = D.posed = D.looked = false; D.fresh = true; D.give = 0; D.way = 0; D.fix = D.fixed = D.took = D.holds = false; D.short = 0; D.rise = 0; D.at = D.pt.slice();
  D.face = I.face; D.look.yaw = D.look.pitch = 0; D.bend.b[0] = D.bend.b[1] = null;
  const o = D.trunk; o.twist = o.pitch = o.roll = o.hips = o.lift = o.knee = 0; o.shift[0] = o.shift[1] = o.shift[2] = 0;
  // (Sized for the ball as it will be held, whatever it is enlarged to now.)
  const sc = F.scale || 1, bk = F.ballK || sc;
  D.size = heldLength(broadcastBall(bk, sc) ? bk : sc, sc) / m.frame.k;

  D.views = viewsOf(D.pt, D.vel, FIELD_WIDTH / 2);
  D.round = !D.tied && !!(r && r.look); D.aimT = NaN; D.joined = NaN;
  // A miss by such a man may turn into one at the last: his eyes at least.
  D.glance = !D.round && !D.tied && looksRound(s, r);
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
  const bat = (r ? r.kind : k.kind) === "bat";
  D.style = bat ? "swat" : "tip";
  if (!D.tied && freeMan(I)) { const most = mostTurn(I, D.span); face += clamp(wrap(faceFor(D, px, py, m.frame.k, -1) - I.face) * 0.85, -most, most); }
  const side = -dx * Math.sin(face) + dy * Math.cos(face);
  const hand = r ? r.hand : k.part === "hands" ? "both" : "";
  const near = side >= 0 ? 0 : 1;
  D.one = hand === "left" ? 0 : hand === "right" ? 1 : hand === "both" ? -1 : near;
  // A hand named for the far side of him is not believed.
  if (D.one >= 0 && Math.abs(side) > 0.15 && D.one !== near) D.one = near;
  if (D.one < 0 && (D.tied || off > (bat ? 0.85 : 0.7) || (!bat && Math.abs(side) > 0.45))) D.one = near;
  // Both hands together in front of the helmet are lost against it from
  // the high camera behind the passer. There one arm leads out to the
  // side and the other goes up beside it.
  D.beside = null;
  D.pair = D.one < 0 && !bat && hides(D, m, face, dx, dy);
  if (D.pair) D.one = near;
  D.cross = bat ? null : crossFor(D, face, dx, dy);
  if (D.round) {
    // The hand on the side the ball comes past him, or, straight behind
    // him, the shorter way round. He turns over that shoulder.
    D.pair = false;
    const now1 = -dx * Math.sin(I.face) + dy * Math.cos(I.face), round = wrap(Math.atan2(-D.vel[1], -D.vel[0]) - I.face);
    const lean = clamp(now1 / 0.2, -1.5, 1.5) + clamp(round * 2, -1, 1) * smooth(3.1, 2.5, Math.abs(round));
    D.one = Math.abs(lean) > 0.15 ? (lean > 0 ? 0 : 1) : hand === "left" ? 0 : hand === "right" ? 1 : near;
    D.way = D.one ? -1 : 1;
    D.cross = crossFor(D, I.face + D.way * roundBy(D, dx, dy, I.face), dx, dy);
  }
  const struck = (D.part === "helmet" || D.part === "body") && !(k && k.kind === "tip");
  D.style = struck ? "struck" : bat ? "swat" : D.one < 0 ? "take" : "tip";
  o.leg = D.one === 0 ? 1 : 0;
}

// The level way across both views that hand D.one goes out, in the
// world. Chosen once, so it never swaps sides partway.
function crossFor(D, face, dx, dy) {
  const [a, b] = D.views;
  const vx = a[0] + b[0] / 0.85, vy = a[1] + b[1] / 0.85, n = Math.hypot(vx, vy) || 1, ax = -vy / n, ay = vx / n;
  const sg = D.one === 1 ? -1 : 1, lx = -Math.sin(face) * sg, ly = Math.cos(face) * sg;
  const lean = lx * ax + ly * ay + 0.5 * (Math.cos(face) * ax + Math.sin(face) * ay) + 0.8 * (dx * ax + dy * ay);
  return lean < 0 ? [-ax, -ay, 0] : [ax, ay, 0];
}

function hides(D, m, face, dx, dy) {
  const z = sizeOf(m.sk), f = { face };
  const want = dirLocal(f, [dx, dy, D.pt[2] / m.frame.k - z.usual]);
  const el = clamp(Math.atan2(want[1], Math.max(0.05, want[2])), 0.72, 0.97), L = z.arm * DEFLECT.stretch;
  const palm = [0, Math.sin(el) * L, Math.cos(el) * L], H = [0, z.neck, 0.04];
  return D.views.some((v) => clearOf(palm, dirLocal(f, v), H, z) < DEFLECT.clearOf * 0.75);
}

// A touch still to come, known ahead or foreseen on his body. `k` is a
// stand-in { t, x, y, z, part, kind }.
export function foresee(D, m, F, k, now, cut) {
  const s = F.play;
  if (!D.on) { begin(D, m, F, null, k, now, cut); D.k = null; D.hit = false; D.late = !cut; }
  else place(D, s, k, true, F.scale || 1, D.ahead ? damp(0.03, D.dt) : 1);
  D.ahead = true; D.lapse = 0; D.part = k.part; D.will = true;
  if ((k.part === "helmet" || k.part === "body") && k.kind !== "tip" && D.hands < 0.3) D.style = "struck";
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
    if (D.r && D.r.look && !D.tied) D.glance = true;
    D.k = k; D.hit = true; D.part = k.part || "hand";
    const body = (k.part === "helmet" || k.part === "body") && k.kind !== "tip";
    if (body) { if (D.hands < 0.3) D.style = "struck"; }
    else if (D.style === "struck" || D.quit || D.yields) {
      if (D.r || k.kind === "tip") {
        const low = D.hands * D.live < 0.3;
        place(D, s, k, true, F.scale || 1);
        if (D.style === "struck") choose(D, m, D.r, k, now);
        D.quit = 0; D.quitU = 0; D.mode = "go"; D.set = D.posed = D.fix = D.fixed = D.known = false;
        if (low && !cut) { D.late = true; D.age = 0; D.come = 0.1; }
      }
    }
    D.ahead = D.yields = false;
    if (D.style !== "struck" && body) D.struck = true;
    if (k.out) D.exit = [k.out.vx || 0, k.out.vy || 0, k.out.vz || 0];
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
    if (D.r.look && !D.round && !D.tied && now < D.t) {
      if (D.hands < 0.05 && Math.abs(D.turned) < 0.05) {
        D.round = true; choose(D, m, D.r, null, now); D.span = clamp(D.t - now, DEFLECT.least, D.span); D.raw = NaN;
      } else if (D.one >= 0 && D.hands < 0.5 && now < D.t - 0.14) {
        // Already reaching: on with that hand, coming round from here.
        D.round = true; D.pair = false; D.way = D.one ? -1 : 1; D.joined = 0;
      } else D.glance = true;
    }
    // He has changed his mind about which hands.
    if (D.round) D.hand = D.r.hand;
    else if (D.r.hand !== D.hand && D.hands < (tips(D) ? 0.3 : 0.6) && now < D.t - 0.12) {
      // Both hands already going up stay up.
      if ((D.one < 0 && D.hands > 0.15 && D.r.hand !== "both") || (D.pair && D.hands > 0.1)) D.hand = D.r.hand;
      else choose(D, m, D.r, null, now);
    }
    // Called off: the ball went elsewhere, or never came.
    const off = (D.key >= 0 && b.state !== "air") || (D.r.t1 != null && D.r.t1 <= D.r.t + 1e-6 && now >= D.r.t1) || (D.key < 0 && D.r.hit === false && now >= D.r.t1 - 0.15 && !s.throwQueue && !s.tape);
    if (off && now < D.t - 0.05) quit(D, now);
    else if (now < D.t) place(D, s, D.r, false, F.scale || 1, cut ? 1 : Math.max(damp(0.03, dt), smooth(-0.12, -0.03, now - D.t)));
  }
  const u = (D.u = now - D.t), long = tips(D), R = long ? DEFLECT.show : DEFLECT.recover;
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
  } else if (long) {
    // Out early, and held out after it so the reach can be read.
    const x = clamp((u + span) / (span * 0.7), 0, 1);
    D.hands = u < 0 ? smooth(0, 1, lerp(x, easeOut(x), 0.4)) : 1 - smooth(R * 0.5, R, u);
    D.body = u < 0 ? smooth(-span, -span * 0.3, u) : 1 - smooth(R * 0.45, R + 0.1, u);
    D.eyes = u < 0 ? smooth(-span - 0.05, -span * 0.5, u) : 1 - smooth(R * 0.55, R + 0.15, u);
    // Looking round, the head leads.
    if (D.joined === D.joined) D.joined += dt;
    else if (D.round && u < 0) { D.eyes = smooth(-span, -span * 0.6, u); D.body = smooth(-span, -span * 0.25, u); }
    if (D.round && D.late && u < 0.3 && D.joined !== D.joined) D.body *= smooth(0, 0.14, D.age);
    if (D.quit) { D.hands *= D.quit; D.body *= D.quitB; D.eyes *= D.quitE; }
    else { D.hands *= come; D.body *= come; D.eyes *= come; }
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
      if (D.round) g = D.way * roundBy(D, (D.pt[0] - px) / sc, (D.pt[1] - py) / sc, I.face) * 0.65;
      if (!D.way && Math.abs(g) > 2.4) D.way = Math.sign(g);
      if (D.way && g * D.way < -1.6) g += D.way * 2 * Math.PI;
      const most = D.round ? lerp(1.5, 1.1, smooth(3, 7, I.speed)) * lerp(0.6, 1, smooth(0.12, 0.25, span)) : mostTurn(I, span) * (long && D.late ? smooth(0.06, 0.16, D.come) : 1) * (long && D.one >= 0 ? 0.75 : 1);
      // (The game may be turning him round already.)
      if (long && D.raw === D.raw && dt > 0 && !cut) D.spin += (clamp(wrap(I.face - D.raw) / dt, -12, 12) - D.spin) * damp(0.05, dt);
      D.raw = I.face;
      if (long) g -= clamp(D.spin * left * 0.8, -Math.max(0, -g), Math.max(0, g));
      D.turnTo = clamp(g * 0.85, -most, most);
      // Settled by the time the hand is out.
      if (D.round) {
        // Little time to come round: on a set course from the first.
        if (D.late) D.turnTo *= smooth(0.08, 0.16, D.come);
        D.aimT = D.aimT === D.aimT && !cut ? D.aimT + (D.turnTo - D.aimT) * damp(0.04, dt) * smooth(-0.08, -0.16, u) : D.turnTo;
        D.turnTo = D.aimT;
        const goal = D.turnTo * smooth(-span, -span * 0.15, u) * (D.late ? come : 1), most1 = (D.joined === D.joined ? 12 * smooth(0, 0.08, D.joined) : 14) * dt;
        D.turned = cut ? goal : D.turned + clamp(goal - D.turned, -most1, most1);
        D.tv = 0;
      } else {
        if (long && u > -0.16 && !D.fresh) D.turnTo = lerp(D.turned, D.turnTo, smooth(-0.08, -0.16, u));
        const goal = D.turnTo * smooth(-span, -span * (long ? 0.55 : 0.35), u);
        if (cut) { D.turned = goal; D.tv = 0; } else glide(D, "turned", "tv", goal, 9, 70, dt);
      }
      // He has come round the other side of it: the near hand takes over
      // while the hands are still low.
      if (D.one >= 0 && !D.round && D.hands < (D.cross ? 0.12 : 0.25) && u < -0.08) {
        const f = I.face + clamp(g * 0.85, -most, most), side = (-(D.pt[0] - px) * Math.sin(f) + (D.pt[1] - py) * Math.cos(f)) / sc;
        if ((D.one ? side : -side) > 0.2) { D.one = 1 - D.one; D.trunk.leg = D.one ? 0 : 1; if (D.cross) D.cross = crossFor(D, f, (D.pt[0] - px) / sc, (D.pt[1] - py) / sc); }
      }
      // Close what his arms cannot.
      const z = sizeOf(m.sk), reach = (D.one < 0 ? 0.62 : 0.95) * z.arm + (D.one < 0 ? 0 : z.half * 0.6);
      let need = clamp(off - reach, 0, D.will ? DEFLECT.step : DEFLECT.step * 0.4) * sc * smooth(-span, -span * 0.15, u) * lerp(1, 0.6, smooth(4, 8, I.speed));
      // Ground made up is kept, though the ball turns out to go by.
      if (!D.will && u > -0.2) need = Math.max(need, Math.hypot(D.ox, D.oy));
      let gx = Math.cos(to) * need, gy = Math.sin(to) * need;
      if (long) {
        // Far enough off it to stretch the arm out to it.
        const L = z.arm * DEFLECT.stretch + 0.14, up = clamp(D.pt[2] / sc - z.usual, 0, L * 0.9);
        const flat = Math.sqrt(Math.max(0, L * L - up * up));
        const ideal = D.one < 0 ? clamp(flat * 0.95, 0.4, 0.6) : clamp(flat + z.half * 0.5, 0.45, 0.9);
        const gap = off - ideal, most = (D.will ? DEFLECT.step : DEFLECT.step * 0.6) * lerp(1, 0.7, smooth(4, 8, I.speed));
        const all = Math.sign(gap) * Math.min(most, Math.max(0, Math.abs(gap) - 0.06)) * sc, go = all * smooth(-span, -span * 0.3, u);
        // Straight under it, he backs off the way the ball is going.
        const vn = Math.hypot(D.vel[0], D.vel[1]) || 1, k0 = smooth(0.05, 0.25, off);
        const dx = lerp(-D.vel[0] / vn, Math.cos(to), k0), dy = lerp(-D.vel[1] / vn, Math.sin(to), k0);
        const dn = Math.hypot(dx, dy) || 1;
        gx = (dx / dn) * go; gy = (dy / dn) * go;
        D.gx = (dx / dn) * all; D.gy = (dy / dn) * all;
        if (D.one >= 0 && D.will && D.cross) {
          // Off to the side of it, so the arm goes across the view.
          const [ax, ay] = D.cross;
          const have = ((D.pt[0] - px - D.gx) * ax + (D.pt[1] - py - D.gy) * ay) / sc;
          const more = clamp(z.half + 0.15 - have, 0, 0.25) * sc;
          D.gx -= ax * more; D.gy -= ay * more;
        }
        // And on toward wherever his hand would otherwise miss it.
        if (D.will && D.known && !cut) {
          const pull = 8 * dt * smooth(-span, -span * 0.7, u) * smooth(-0.06, -0.14, u);
          D.fx -= D.gone[0] * pull; D.fy -= D.gone[1] * pull;
          const fn = Math.hypot(D.fx, D.fy), fm = 0.3 * sc;
          if (fn > fm) { D.fx *= fm / fn; D.fy *= fm / fn; }
        }
        let tx = D.gx + D.fx, ty = D.gy + D.fy;
        const tn = Math.hypot(tx, ty), tm = (most + 0.1) * sc;
        if (tn > tm) { tx *= tm / tn; ty *= tm / tn; }
        D.gx = tx; D.gy = ty;
        const in1 = smooth(-span, -span * 0.45, u);
        gx = tx * in1; gy = ty * in1;
        if (!D.will && u > -0.2) { gx = D.gx = D.ox; gy = D.gy = D.oy; }
      }
      if (cut) { D.ox = gx; D.oy = gy; D.vx = D.vy = 0; }
      else { glide(D, "ox", "vx", gx, 2.5 * sc, 25 * sc, dt); glide(D, "oy", "vy", gy, 2.5 * sc, 25 * sc, dt); }
      // What is still to come of that before the ball gets there.
      const can = 2.2 * sc * Math.max(0, left - 0.05);
      D.gx = clamp(D.gx - D.ox, -can, can); D.gy = clamp(D.gy - D.oy, -can, can);
      const can1 = (D.round ? 12 : 7) * left;
      D.turnTo = clamp(D.turnTo - D.turned, -can1, can1);
      D.face = wrap(I.face + D.turned);
    } else if (u >= 0) {
      if (D.fresh) { D.face = I.face; D.turned = 0; }
      D.turnTo = D.gx = D.gy = 0;
      const hold = D.mode === "held" ? 1 - smooth(0.08, 0.45, u) : 1 - smooth(R * (long ? 0.4 : 0.25), R, u);
      D.tv = D.vx = D.vy = 0;
      const rate = (D.mode === "held" ? 7 : 5) * dt;
      // Held where he faced it, then let go back to the game's facing.
      // (Followed round, so it never flips to the other side.)
      D.kept = clamp(D.kept === D.kept ? D.kept + wrap(D.face - I.face - D.kept) : wrap(D.face - I.face), -2.2, 2.2);
      const kept = D.kept;
      const tr = D.turned + clamp((kept - D.turned) * hold, -8 * dt, 8 * dt);
      const go = Math.min(Math.abs(tr), Math.abs(tr) * damp(0.1, dt) * (1 - hold) + 0.6 * dt * (1 - hold), rate);
      D.turned = tr - Math.sign(tr) * go;
      D.face = wrap(I.face + D.turned);
      const n = Math.hypot(D.ox, D.oy);
      if (n > 0) { const f = Math.max(0, n - (0.5 + 0.2 * I.speed) * sc * smooth(0.1, 0.35, u) * dt) / n; D.ox *= f; D.oy *= f; }
    } else {
      D.turnTo = D.gx = D.gy = 0;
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
// The same, from where he will stand and face once he has come round.
function thenOf(D, m) {
  const I = m.intent, left = Math.max(0, -D.u);
  return qv(qa(UP, -D.turnTo), toLocal(m.frame, [D.pt[0] - I.vx * left - D.gx, D.pt[1] - I.vy * left - D.gy, D.pt[2]]));
}

function trunk(D, m, pose, dt) {
  const { sk, fk } = m, z = sizeOf(sk), A = z.arm, o = D.trunk, a = D.aim, u = D.u;
  const own = m.owned > 0 && !m.over ? m.owned : 0;
  const w = D.body * D.live;
  const long = tips(D) && D.mode !== "held";
  if (w <= 1e-3 && !(long && u < 0 && !D.quit)) { D.rise = 0; return; }
  const mid = midOf(fk), hip = hipYaw(fk), ball = long && u < 0 ? thenOf(D, m) : aheadOf(D, m);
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
    const lead = D.one < 0 ? 0 : -sg * (D.style === "swat" ? 0.35 : 0.7);
    g = wrap(g + lead * smooth(0.2, 0.6, flat)) * smooth(0.05, 0.3, flat);
    if (D.one < 0 && !D.tied) {
      const v = dirLocal(m.frame, D.vel), src = wrap(Math.atan2(-v[0], -v[2]) - hip);
      const src1 = long ? src - D.turnTo : src;
      g = wrap(g + wrap(src1 - g) * (long ? 0.2 : 0.35));
    }
    if (D.round && D.one >= 0) {
      // Chest opened back toward the passer over that shoulder.
      const f = m.frame.face + D.turnTo, I = m.intent, left = Math.max(0, -u);
      const by = roundBy(D, (D.pt[0] - I.x - I.vx * left - D.gx) / m.frame.k, (D.pt[1] - I.y - I.vy * left - D.gy) / m.frame.k, f);
      g = sg * clamp(by - hip * sg, -0.3, 1.4);
    }
    const most = D.tied ? 0.45 : long && D.late && !D.round ? lerp(0.5, 0.95, smooth(0.07, 0.16, D.come)) : 0.95;
    hips = D.tied ? 0 : clamp(g - clamp(g, -most, most), -0.45, 0.45);
    twist = clamp(g - hips, -most, most);
    if (D.tied) twist = clamp(wrap(chestYaw(fk) - hip) + clamp(wrap(g - wrap(chestYaw(fk) - hip)), -0.4, 0.4), -1, 1);

    // Height: stand tall, then jump.
    let top = (D.one < 0 ? 0.85 : 1.02) * A, sink = r0[1] + 0.55 * A, stand = 0;
    if (tips(D)) {
      // Only so high that the arm is at full stretch to meet it.
      const L = A * DEFLECT.stretch + 0.5 * fitOf(D.size);
      const c1 = qv(qa(UP, -(hip + hips + twist)), r0);
      const flat = D.one < 0 ? Math.hypot(clamp(c1[2], 0.45 * L, 0.7 * L), z.half * 0.6) : Math.hypot(Math.max(0.3 * L, c1[0] * sg - z.half), Math.max(-0.3 * L, c1[2]));
      top = Math.sqrt(Math.max(0.2 * L * L, L * L - flat * flat));
      // (Judged from how he stands upright, not from a crouch he is in.)
      if (!D.tied) stand = clamp(z.usual - mid[1], 0, 0.25) * 0.5;
      top += stand;
      sink = Math.max(Math.min(sink, (r0[1] - top) * 0.8), -0.16 * z.leg);
    }
    const tall = D.tied ? 0.04 : Math.min(Math.max(0, z.pelvis - fk.gp[4]), 0.12 * z.leg);
    const over = r0[1] - top;
    sy = over > 0 ? Math.min(tall, over) : clamp(sink, -0.22 * z.leg, 0) * (D.tied ? 0.3 : 1);
    const need = over - sy;
    // No higher than there was time to get up.
    const high0 = Math.min(D.tied ? 0.12 : DEFLECT.hop, 5.35 * Math.max(0, D.span - 0.02) ** 2 * 1.3);
    const hop = need > 0.03 && high0 > 0.05 && !(D.late && (D.come > 0.2 || D.come < 0.1)) ? clamp(need + (tips(D) ? 0 : 0.04), Math.min(tips(D) ? 0.05 : 0.08, high0), high0) : 0;
    // Once off the ground the jump is what it is.
    const aloft = D.trunk.lift > 0.02;
    D.hop = D.posed && !m.cut ? D.hop + (hop - D.hop) * damp(aloft ? (long && u < -0.08 ? 0.12 : 0.4) : 0.05, dt) : hop;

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
    let sh = qv(ch, [clamp(ex * 0.35, -room, room), 0, clamp(ez * 0.35, -room, room)]);
    if (tips(D) && !D.tied) {
      // Leans off a ball too near to stretch for, and into one far off.
      const L = A * DEFLECT.stretch + 0.5 * fitOf(D.size), dy = r0[1] - stand - sy - hop;
      const S0 = [sg * z.half, 0, 0], hx = r[0] - S0[0], hz = r[2], hn = Math.hypot(hx, hz) || 1e-3;
      const want = Math.sqrt(Math.max(0.04, L * L - dy * dy - (D.one < 0 ? (z.half * 0.6) ** 2 : 0)));
      const give = clamp(hn - want, -0.1, 0.12), sure = smooth(0.02, 0.15, hn);
      const ux = lerp(sg * 0.7, hx / hn, sure), uz = lerp(0.7, hz / hn, sure);
      sh = qv(ch, [ux * give, 0, uz * give]);
      pitch = lerp(0.1, -0.08, high) + 0.25 * low + clamp(uz * give * 1.6, -0.12, 0.3);
      roll = clamp(ux * give * 1.4, -0.2, 0.2) - sg * 0.16 * high;
      // Both hands up: the helmet stays back out of their way.
      if (D.one < 0) { pitch = Math.min(pitch, 0.05) - 0.06; roll *= 0.4; }
    }
    sx = sh[0]; sz = sh[2];
    if (D.tied) {
      const c0 = chestYaw(fk), cl = qv(qa(UP, -c0), qv(Q(fk, 4), UP));
      pitch = lerp(Math.atan2(cl[2], cl[1]), pitch, 0.5); roll = lerp(Math.atan2(cl[0], cl[1]), roll, 0.5);
    }
    if (long) {
      const keep = 1 - 0.5 * own * (D.tied ? 0 : 1), c0 = chestYaw(fk), yaw = c0 + wrap(hip + hips + twist - c0) * keep;
      // His shoulders come round over his hips as he leans.
      const pel = P(fk, 1), lean = qv(qa(UP, yaw), [Math.sin(roll) * 0.45, 0, Math.sin(clamp(pitch, -0.2, 0.7)) * 0.45]);
      const up1 = D.tied ? 0 : keep;
      D.then = { yaw, mid: [lerp(mid[0], pel[0] + lean[0], up1) + sx * keep, mid[1] + (stand + sy + (D.hop > 0.01 ? hopAt(D.hop, Math.sqrt((2 * D.hop) / 10.7) + 0.04, 0) : 0)) * keep, lerp(mid[2], pel[2] + lean[2], up1) + sz * keep] };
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
    } else if (tips(D)) {
      const sg = D.one === 0 ? 1 : D.one === 1 ? -1 : 0, stay = 1 - smooth(0.3, 0.8, u), k2 = Math.sin(Math.PI * clamp(u / 0.7, 0, 1));
      sx = a.x * stay; sy = a.y * stay; sz = a.z * stay;
      pitch -= 0.06 * k2; roll = roll * stay - sg * 0.05 * k2;
      if (!D.tied) { twist *= 1 - smooth(0.35, 0.85, u); hips *= 1 - smooth(0.3, 0.8, u); }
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
  } else if (tips(D) && D.mode !== "held") {
    return stretchGrip(D, i, arm, v, lv);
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

// A hand at the end of a stretched arm: fingers on along it, palm to the
// ball coming.
function stretchGrip(D, i, arm, v, lv) {
  const sg = i ? -1 : 1, two = D.one < 0;
  const side = qv(lv, two ? [sg, 0, -0.2] : [sg * 0.5, -0.4, -0.6]);
  let out = mad(perp(v, arm), perp(side, arm), two ? 1.6 : 0.45);
  out = norm(perp(out, arm), norm(perp(side, arm), norm(perp(FWD, arm), LEFT)));
  return { out, d: arm, el: norm(qv(lv, [sg * 0.8, -0.6, -0.1])) };
}

// The way a swatting hand travels through the ball.
function stroke(D, m, lv, i) {
  const sg = i ? -1 : 1;
  return norm(qv(lv, D.one < 0 ? [0, -0.85, 0.5] : [-sg * 0.4, -0.8, 0.45]));
}

// Wrist for a palm laid on the ball. A tip meets it nearer the fingers.
function wristFor(D, c, g) {
  const f = fitOf(D.size);
  if (tips(D) && D.mode !== "held") return stretchWrist(D, c, g);
  return mad(mad(c, g.out, 0.265 * f), g.d, -0.316 * f);
}
function stretchWrist(D, c, g) {
  const f = fitOf(D.size);
  return mad(mad(c, g.out, (D.one < 0 ? 0.4 : 0.16) * f), g.d, -(D.one < 0 ? 0.34 : 0.5) * f);
}

function lay(D, m, pose, i, wrist, g, mid, lv, w, curl, wide = false) {
  const { sk, fk } = m, z = sizeOf(sk), S = sk.sides[i], sg = S.sg;
  if (w <= 1e-3) { D.bend.b[i] = null; return; }
  const rel = qv(qi(lv), sub(wrist, mid));
  const n = dist(P(fk, S.arm.a), wrist) / z.arm;
  if (!wide) layClav(sk, pose, fk, i, 0.25 * smooth(0.75, 1.05, n) * w, 0.25 * smooth(0.1, 0.7, rel[1] / z.arm) * w);
  const via = add(mid, qv(lv, wide ? [sg * (z.half + 0.75 * z.arm), -0.15 * z.arm, 0.45 * z.arm] : [sg * (z.half + 0.05), -0.3 * z.arm, 0.55 * z.arm]));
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
  let side = D.one === 0 ? 1 : D.one === 1 ? -1 : 0;
  if ((D.round || D.glance) && side && D.u < 0.2 && D.mode !== "held") {
    // Back over his shoulder at the ball coming, then onto his hand.
    const v = dirLocal(m.frame, D.vel), c = chestYaw(m.fk);
    let yaw = wrap(Math.atan2(-v[0], -v[2]) - c);
    if (!D.round && Math.abs(yaw) < 2.6) side = yaw < 0 ? -1 : 1;
    if (yaw * side < -0.8) yaw += side * 2 * Math.PI;
    yaw = side * clamp(yaw * side, 0.2, 1.25);
    lookAt(m.sk, m.fk, tgt, D.look, D.looked && !m.cut ? damp(0.03, dt) : 1, side, 0.8, yaw, D.looked && !m.cut ? 16 * dt : Infinity);
  } else lookAt(m.sk, m.fk, tgt, D.look, D.looked && !m.cut ? damp(0.05, dt) : 1, side, 2.6, NaN, D.looked && !m.cut ? 10 * dt : Infinity);
  D.looked = true;
  layHead(m.sk, pose, m.fk, D.look, w);
  fkOf(m.sk, pose, m.fk);
}

// ---------------------------------------------------------------- stretch
// The way one arm goes out to a ball in direction `d` (chest frame): up
// and off to its own side, clear of the helmet, and not far behind him.
function armWay(d, sg, low = -0.1, out = 0.38) {
  let x = d[0] * sg, y = d[1], f = d[2];
  const n = Math.hypot(x, y, f) || 1; x /= n; y /= n; f /= n;
  x = Math.max(x, out); y = Math.max(y, low); f = Math.max(f, -0.45);
  const k = Math.hypot(x, y, f);
  return [(x / k) * sg, y / k, f / k];
}

// Turns an arm going out along `way` from shoulder `S` across the views
// the game has of him, toward where its hand stands clear of his
// outline. `most` bounds how far the hand moves.
function inSight(D, m, way, S, H, L, inv, most) {
  const z = sizeOf(m.sk), V = D.views.map((v) => qv(inv, dirLocal(m.frame, v)));
  const p = mad(S, way, L), gap = Math.min(clearOf(p, V[0], H, z), clearOf(p, V[1], H, z)), room = DEFLECT.clearOf;
  if (gap >= room + 0.1) return way;
  const to = norm(mad(qv(inv, dirLocal(m.frame, D.cross)), UP, clamp(way[1] + 0.2, 0.5, 1.1)));
  const d = sub(to, way), far = len(d) * L || 1e-6;
  // Eased in, so that a small change in where he stands moves it little.
  return norm(mad(way, d, Math.min(clamp((room + 0.1 - gap) / 0.3, 0, 1) * 0.8, most / far)), way);
}

// Where a lane reach meets a ball wanted at `want` (chest frame, from
// between the shoulders): at full stretch of the arms on it. `S` are the
// shoulders and `H` the helmet's middle in that frame.
function stretch(D, m, want, S, H, lv, turn = 0) {
  const z = sizeOf(m.sk), W = z.arm * DEFLECT.stretch, inv = qi(lv), v = norm(dirLocal(m.frame, D.vel), [0, 0, -1]);
  const reachOf1 = (c, i) => {
    const g = stretchGrip(D, i, qv(lv, norm(sub(c, S[i]), FWD)), v, lv);
    return sub(stretchWrist(D, c, { out: qv(inv, g.out), d: qv(inv, g.d) }), S[i]);
  };
  if (D.one >= 0) {
    const i = D.one, sg = i ? -1 : 1, d0 = sub(want, S[i]);
    // A little give in the elbow for a ball just inside full stretch.
    const W1 = clamp(len(d0) - 0.12, W * 0.94, W);
    let way = armWay(d0, sg, 0.1, 0.2);
    // Off his outline, as the game looks at him.
    if (D.cross) way = armWay(inSight(D, m, way, S[i], H, W1 + 0.08, turn ? qm(inv, qa(UP, -turn)) : inv, 0.25), sg, 0.1, 0.2);
    let c = mad(S[i], way, W1 + 0.12);
    for (let pass = 0; pass < 3; pass++) {
      const r = reachOf1(c, i);
      c = mad(c, r, (W1 - len(r)) / (len(r) || 1));
      // Room between the hand and the helmet.
      const palm = mad(S[i], r, (W1 + 0.08) / (len(r) || 1)), off = sub(palm, H), gap = len(off), room = z.head + 0.34;
      if (gap < room) {
        way = armWay(mad(way, norm(mad(off, [sg, 0.3, 0.3], 0.25), [sg, 0, 0]), (room - gap) / W1), sg, 0.1, 0.2);
        c = mad(S[i], way, len(sub(c, S[i])));
        const r2 = reachOf1(c, i); c = mad(c, r2, (W1 - len(r2)) / (len(r2) || 1));
      }
    }
    return c;
  }
  // Both hands: up in front of the helmet, square between the shoulders
  // so that each arm is at stretch.
  const across = norm(sub(S[0], S[1]), LEFT), x = clamp(want[0], -0.08, 0.08);
  const el = clamp(Math.atan2(want[1], Math.max(0.05, want[2])), 0.72, 0.97);
  const way = norm(perp([0, Math.sin(el), Math.cos(el)], across), UP);
  let c = mad(mul(across, x), way, W);
  const W2 = clamp(Math.hypot(len(want) - 0.1, z.half * 0.6), W * 0.95, W);
  for (let pass = 0; pass < 4; pass++) {
    const a = reachOf1(c, 0), b = reachOf1(c, 1), r = len(a) > len(b) ? a : b, n = len(r) || 1;
    c = mad(c, way, ((W2 - n) * n) / Math.max(0.2, dot(r, way)));
  }
  return c;
}

// The way hand i carries on after the ball: up and out, a little after it.
function carryOn(D, m, i, from, lv) {
  const sg = i ? -1 : 1, inv = qi(lv);
  const go = qv(inv, norm(dirLocal(m.frame, D.exit || D.vel), [0, 0, -1]));
  // Two hands part a little and go on up; one sweeps up and out.
  const two = D.one < 0, out = two ? 0.12 : 0.38;
  let to = two ? [sg * 0.18, 0.92, 0.36] : [sg * 0.62, 0.8, 0.12];
  to = norm(mad(to, [go[0], 0, Math.max(-0.5, go[2])], two ? 0.2 : 0.3));
  to = armWay(to, sg, 0.6, out);
  // Never still: a hand already there goes on out to the side.
  to = armWay(mad(to, [sg, 0, 0], (two ? 0.15 : 0.4) * smooth(0.85, 1, dot(to, from))), sg, 0.5, out);
  if (two) return to;
  if (!D.cross) return to;
  const z = sizeOf(m.sk);
  return armWay(inSight(D, m, to, [sg * z.half, 0, 0], [0, z.neck, 0.04], z.arm + 0.05, inv, 0.6), sg, 0.3, out);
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

  const long = tips(D) && D.mode !== "held";
  const S = [0, 1].map((i) => qv(inv, sub(P(fk, sk.sides[i].arm.a), mid)));
  let c;
  if (u < 0 || !D.set) {
    const left = Math.max(0, -u), rise = D.rise || 0;
    const top = [mid[0], mid[1] + rise, mid[2]];
    let want = qv(inv, sub(aheadOf(D, m), top)), rel, soon = null;
    if (long) {
      const H = qv(inv, sub(at(fk, 6, sk.head.mid), mid));
      rel = stretch(D, m, want, S, H, lv);
      // While he is still coming round, judged as he will stand then.
      const trust = D.then && u < 0 ? smooth(0.06, Math.max(0.2, D.span * 0.75), left) : 0;
      if (trust > 0) {
        const T = D.then, lv1 = qa(UP, T.yaw), want1 = qv(qi(lv1), sub(thenOf(D, m), T.mid));
        const S1 = [[z.half, 0, 0], [-z.half, 0, 0]], rel1 = stretch(D, m, want1, S1, [0, z.neck, 0.04], lv1, D.turnTo);
        const there = toWorld(m.frame, qv(qa(UP, D.turnTo), add(T.mid, qv(lv1, rel1))));
        soon = [there[0] + I.vx * left + D.gx, there[1] + I.vy * left + D.gy, there[2]];
        rel = mix(rel, rel1, trust); want = mix(want, want1, trust);
        soon = mix(add(toWorld(m.frame, add(top, qv(lv, rel))), [I.vx * left, I.vy * left, 0]), soon, trust);
      }
    } else rel = qv(inv, sub(within(D, m, add(mid, qv(lv, fit(sk, want, D.size, D.one, 0.1))), mid, lv), mid));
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
    if (long && u < 0 && !D.quit) {
      // Known from the start, so the ball has all that time to come over.
      let off = sub(soon || add(toWorld(m.frame, c), D.pending), D.pt);
      // (Less sure of it the further off it is.)
      off = mul(off, lerp(1, 0.6, smooth(0.1, 0.3, left)));
      // Told late, the ball has little time to come over.
      if (D.late) off = mul(off, lerp(0.4, 1, smooth(0.09, 0.16, D.come)));
      D.gone = !D.known || m.cut ? off : mix(D.gone, off, Math.max(damp(0.05, dt), smooth(0.14, 0.03, left)));
      D.known = true; D.at = add(D.pt, D.gone);
    }
  } else {
    const lag = clamp(wrap(D.f0 - m.frame.face), -0.8, 0.8) * 0.5 * (1 - smooth(0.05, 0.35, u));
    c = add(mid, qv(qm(qa(UP, lag), lv), D.c0));
  }
  if (w <= 1e-3) {
    if (u < 0) D.at = long && D.known ? add(D.pt, D.gone) : D.tied ? add(toWorld(m.frame, c), D.pending) : D.pt.slice();
    D.bend.b[0] = D.bend.b[1] = null; D.aw[0] = D.aw[1] = 0; D.awNew = true;
    return;
  }

  // The path of the hands through the point.
  const v = norm(dirLocal(m.frame, D.vel), [0, 0, -1]);
  const swing = Math.min(0.14, D.span * 0.5), back = D.quit ? -D.quitU : -u;
  const x = clamp(back / swing, 0, 1) * (D.quit ? 1 - smooth(0, 0.15, u) : 1), go = D.quit ? 0.5 : 1;
  if (long && u >= 0 && !D.arms0) D.arms0 = [0, 1].map((i) => norm(qv(inv, sub(wristFor(D, c, grip(D, m, i, c, mid, lv)), add(mid, qv(lv, S[i]))))));
  for (let i = 0; i < 2; i++) {
    // A hand taken up or let go partway eases across.
    const on = D.one < 0 || D.one === i ? 1 : 0;
    D.aw[i] = m.cut || w < 0.08 || (long && D.awNew) ? on : D.aw[i] + clamp(on - D.aw[i], -dt / 0.12, dt / 0.12);
    const wi = w * smooth(0, 1, D.aw[i]);
    if (long && wi > 1e-3) {
      const sh = add(mid, qv(lv, S[i])), W = A * DEFLECT.stretch;
      let g = grip(D, m, i, c, mid, lv), wrist = wristFor(D, c, g);
      if (D.one < 0) {
        // The nearer arm of the two reaches on past the ball.
        const r = sub(wrist, sh), n = len(r) || 1;
        wrist = mad(sh, r, clamp(W / n, 1, 1 + 0.08 / n));
      }
      if (u < 0) wrist = mad(wrist, g.d, -0.08 * A * x * x);
      else {
        const from = D.arms0[i], k = follow(u / 0.3) * go;
        const way = qv(lv, norm(mix(from, carryOn(D, m, i, from, lv), 0.85 * k)));
        const g1 = stretchGrip(D, i, way, v, lv);
        const out = norm(perp(mix(g.out, g1.out, k), way), g1.out);
        g = { out, d: way, el: g1.el };
        wrist = mix(wrist, mad(sh, way, W + 0.01), smooth(0, 0.08, u));
      }
      lay(D, m, pose, i, wrist, g, mid, lv, wi, -0.15, true);
      continue;
    }
    if (wi <= 1e-3 && long && D.pair && !D.tied) {
      // The other hand of a pair goes up beside the leading one.
      const sg = i ? -1 : 1, sh = add(mid, qv(lv, S[i])), lead = norm(sub(c, add(mid, qv(lv, S[1 - i]))), UP);
      const beside = norm(mad(mad(lead, qv(lv, [sg, 0, 0]), 0.55), UP, 0.35));
      const way = qv(lv, armWay(qv(inv, beside), sg, 0.5, 0.05));
      const k = u < 0 ? 0 : follow(u / 0.3) * go;
      const way1 = norm(mad(way, qv(lv, [sg * 0.25, 0.2, 0]), k));
      const g = stretchGrip(D, i, way1, v, lv), wrist = mad(sh, way1, A * DEFLECT.stretch * (0.95 - (u < 0 ? 0.08 * x * x : 0)));
      D.beside = { r: sub(wrist, sh), g };
      lay(D, m, pose, i, wrist, g, mid, lv, w, -0.15, true);
      continue;
    }
    if (wi <= 1e-3) {
      // The free arm balances a one-handed reach.
      if (!D.tied && (D.hop > 0.05 || long)) {
        const sg = i ? -1 : 1, sh = P(fk, sk.sides[i].arm.a);
        const T = add(sh, qv(lv, [sg * 0.55 * A, -0.45 * A, 0.35 * A]));
        const g = { out: norm(qv(lv, [sg, 0, -0.3])), d: norm(qv(lv, [sg * 0.3, -0.5, 0.8])), el: norm(qv(lv, [sg * 0.5, -0.3, -0.8])) };
        g.d = norm(perp(g.d, g.out), FWD);
        lay(D, m, pose, i, T, g, mid, lv, long ? 0.6 * D.body * D.live : w * 0.7 * smooth(0.05, 0.2, D.hop), 0.1);
      }
      continue;
    }
    const g = grip(D, m, i, c, mid, lv);
    let off = [0, 0, 0];
    if (D.style === "swat") {
      const S = stroke(D, m, lv, i);
      off = mul(S, -0.25 * A * (1 - (1 - x) * (1 - x)));
      if (u >= 0) off = mad(off, S, go * (D.hit ? 0.7 : 0.55) * A * follow(u / 0.26));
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
  D.awNew = false;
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
    if (!(long && D.known)) D.at = mix(D.pt, now, D.tied ? 1 : smooth(win, win * 0.4, -u) * smooth(0.3, 0.9, D.hands));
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
    D.c0 = tips(D) && D.fix && t < 0.1 ? r : qv(inv, sub(within(D, m, add(mid, qv(lv, fit(sk, r, size, D.one, 0.1))), mid, lv), mid));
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
    const beside = D.pair && D.beside && D.one >= 0 && D.one !== i && D.fix && D.hands0 === 1 ? D.beside : null;
    let wt = on * (D.one < 0 || D.one === i || beside ? 1 : smooth(0.01, 0.16, t));
    if (!i) wt *= 1 - off;
    if (wt <= 1e-3 && !i) continue;
    let g0 = grip(D, m, i, c1, mid, lv), wr0 = null;
    if (beside) {
      wr0 = sub(add(P(fk, sk.sides[i].arm.a), beside.r), wristFor(D, c1, g0));
      g0 = beside.g;
    } else if (tips(D) && D.fix) {
      const gs = stretchGrip(D, i, norm(sub(c1, P(fk, sk.sides[i].arm.a)), FWD), norm(dirLocal(m.frame, D.vel), [0, 0, -1]), lv);
      wr0 = sub(stretchWrist(D, c1, gs), wristFor(D, c1, g0));
      g0 = gs;
    }
    let H = HOLD[i];
    if (i) H = { out: mix(H.out, [-0.48, -0.49, 0.73], k), along: mix(H.along, [0.44, 0.58, 0.68], k) };
    const via = qv(fq, [sg, -0.5, 0.1]);
    const out = norm(bez(g0.out, via, qv(fq, H.out), sec), g0.out);
    const d = norm(perp(norm(bez(g0.d, qv(fq, [-sg * 0.3, 0.6, 0.8]), qv(fq, H.along), sec), g0.d), out), g0.d);
    const g = { out, d, el: norm(mix(g0.el, qv(fq, [sg * 0.6, -0.8, -0.1]), sec), g0.el) };
    const wr = wr0 ? mad(wristFor(D, c, g), wr0, 1 - sec) : wristFor(D, c, g);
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
