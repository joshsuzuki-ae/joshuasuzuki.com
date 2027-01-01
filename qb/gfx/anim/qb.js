// The quarterback's own motion, from the stance to watching his pass come
// down. It reads the simulation and the game's choice of what he is doing,
// and builds the whole pose itself, so nothing the game poses underneath
// is doubled here. Handoffs, mesh rides, flips, runs with the ball, falls,
// reactions and the first-person body stay with the other sources.
import { releaseLag, playLead, isFlip } from "../../js/gameday/motion.js";
import { snapDuration } from "../../js/gameday/ball.js";
import { clamp, lerp, smooth, wrap, damp, spring } from "./locomotion/math.js";
import { sample } from "./locomotion/library.js";
import { NB, solve2, newPose, copy, blend, makeFK, fkOf, P, Q, setQ, place, setLeg, setArm, handQ, socketQ, rebase, toWorld, toLocal } from "./skeleton.js";
import { add, sub, mul, mad, mix, len, norm, perp, put3, put4, get3, get4, ID, qi, qm, qv, qa, qs, between, within, UP, LEFT, FWD } from "./vec.js";
import { BALL, createGrip, stepGrip, hold, clearChest } from "./grip.js";
import { FREE } from "./intent.js";
import { fakeMate, fakePlan, drawnAt } from "./avoid.js";
import { readArms, mixArms } from "./layers/passer/hands.js";
import { planOf } from "./layers/passer/plan.js";
import { fitHeight, fitKnee, fitLead, fitTwist, fitChest, fitShoulders } from "./layers/throw/body.js";
import { ridesOut } from "./layers/throw/live.js";
import { stepCast, castWaits, beneath, over, leftover, castFeet } from "./layers/passer/cast.js";
import { castArms, gatherAt } from "./layers/passer/arms.js";
import { pickThrow, throwBody, throwArm, START, COCK } from "./qb-throw.js";
import { freeQb, freeLook, freeTurn, freeWay, freeLean, freeStyle, freeShapeNow, freeThrowLean, freeDrive, freeHand, freeLand, freeArc, freeGlide } from "./free-animation.js";
import { stepFake, turnFake, driveFake, lookFake, fakeFeet } from "./layers/drop/fake.js";
import { stepDrop, fakeHeld, dropFeet, dropTaken, trackTurn, handedAt } from "./layers/drop/work.js";

const DOWNFIELD = Math.PI / 2;
const IN = 0.28, OUT = 0.3, OUT_DOWN = 0.2;
const MARK = 1; // m.pass.t at the release
// Shown by the game while he holds the ball to pass. Kinds a later game
// adds for the same moments are taken too (see modeOf).
const OWN = new Set(["qbUnder", "qbGun", "pocket", "load", "throw"]);
const THEIRS = new Set(["ride", "flip", "mesh", "carry", "catch", "down", "dive", "huddle", "huddleQb"]);

const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const glide = (t) => { t = clamp(t, 0, 1); return t * t * t * (t * (6 * t - 15) + 10); };
const sp = (x = 0) => ({ x, v: 0 });
const set = (s, x) => { s.x = x; s.v = 0; };
const yawOf = (q) => { const l = qv(q, LEFT); return -Math.atan2(l[2], l[0]); };
const hash = (a) => { const x = Math.sin(a * 91.17 + 17.3) * 43758.5453; return x - Math.floor(x); };
// World offset of a spot `l` left and `f` ahead of someone facing `a`.
const off = (a, l, f) => { const c = Math.cos(a), s = Math.sin(a); return [f * c - l * s, f * s + l * c]; };
const hyp = Math.hypot;

// The set, laid out as the library's qb_set idle has it.
const SETS = new WeakMap();
function readSet(sk, lib) {
  const base = { hip: -0.5, chest: -0.42, h: 0.89, lean: 0.2, L: [0.14, 0.22], R: [-0.1, -0.25], sway: [[0, 0, 0]], dur: 2, clip: null };
  const c = lib && lib.byName && lib.byName.qb_set;
  if (!c) return base;
  const key = lib;
  if (SETS.has(key)) return SETS.get(key);
  const pose = newPose(sk), fk = makeFK(), n = 20, rows = [];
  for (let i = 0; i < n; i++) {
    sample(lib, c, (c.dur * i) / n, pose); fkOf(sk, pose, fk);
    const u = qv(Q(fk, 4), UP), p = P(fk, 1);
    rows.push({ p, hy: yawOf(Q(fk, 1)), cy: yawOf(Q(fk, 4)), lean: u[2], L: P(fk, 14), R: P(fk, 24) });
  }
  const avg = (f) => rows.reduce((a, r) => a + f(r), 0) / n;
  const out = {
    hip: avg((r) => r.hy), chest: avg((r) => r.cy), h: avg((r) => r.p[1]) / sk.rig.world[4], lean: avg((r) => r.lean),
    L: [avg((r) => r.L[0] - r.p[0]), avg((r) => r.L[2] - r.p[2])], R: [avg((r) => r.R[0] - r.p[0]), avg((r) => r.R[2] - r.p[2])], dur: c.dur, clip: c.name,
  };
  const mx = avg((r) => r.p[0]), my = avg((r) => r.p[1]);
  out.sway = rows.map((r) => [r.p[0] - mx, r.p[1] - my, r.cy - out.chest]);
  SETS.set(key, out);
  return out;
}
function swayAt(S, t) {
  const n = S.sway.length, x = ((((t / S.dur) % 1) + 1) % 1) * n, i = Math.floor(x) % n, f = x - Math.floor(x), a = S.sway[i], b = S.sway[(i + 1) % n];
  return [lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)];
}

export function createQb(m, lib) {
  const sk = m.sk;
  const S = readSet(sk, lib);
  const pass = { clip: { mark: MARK }, on: false, gone: false, spent: 0, w: 0, t: 0, kind: "", style: "pocket", both: 1 };
  return {
    S, pass, on: false, fade: 0, w: 0, took: null, want: false, mode: "", next: "", jump: false,
    pose: newPose(sk), fk: makeFK(), tmp: newPose(sk), was: newPose(sk), wasF: { x: 0, y: 0, face: 0, k: 1 },
    grip: createGrip(), size: BALL * 1.5 * 0.72 / m.frame.k,
    hip: sp(), chest: sp(), head: sp(), nod: sp(), lx: sp(), ly: sp(), h: sp(), ox: sp(), oy: sp(),
    fake: sp(), run: sp(), ready: sp(), watch: sp(), show: sp(), line: sp(),
    feet: [0, 1].map((i) => ({ i, sg: i ? -1 : 1, x: 0, y: 0, yaw: 0, lift: 0, heel: 0, sw: null, down: 0 })),
    knees: [0, 0], part: [0, 0], th: null,
  };
}

function sinceThrow(s, ctx) {
  const ti = s.throwInfo;
  if (!ti || s.phase === "live" || s.phase === "presnap" || s.t < ti.t - (s.tape ? 1e-6 : 0)) return -1;
  return Math.max(0, s.t - ti.t) + playLead(ctx) + (s.phase === "dead" && !ctx.replay ? ctx.deadFor || 0 : 0);
}

// Kinds a later game might give the same moments.
const LIKE = /fake|dropback|^drop|quarter|pocket|^qb|^pa[A-Z_]|hitch|boot|throw|release|follow|play.?action|watch|recover|passer|cock|windup|roll|setup|^set$|snapped|^snap/i;
const NOT = /handoff|pitch|toss|shovel|kneel|spike|sack|fall|stumbl|dive|slide|celebr|deject|cheer/i;
const own = (k) => OWN.has(k) || (!FREE.has(k) && LIKE.test(k) && !NOT.test(k));
// Holding the ball in live play, any other new kind is one of these too.
const keeps = (k) => own(k) || (!FREE.has(k) && k !== "block" && k !== "clap" && !NOT.test(k));

// What this layer does with him now: "stance", "pocket", "load", "after"
// or "" to leave him to the rest.
function modeOf(C, m, F) {
  const I = m.intent, s = F.play, q = m.it.pose;
  let k = I.kind;
  // On a tape he leaves a mesh ride in time to wind up.
  if ((k === "ride" || k === "mesh") && s.tape && s.phase === "live" && s.drop && s.drop.mesh && !s.drop.run && !s.drop.shovel && s.throwInfo) {
    const P = planOf(s, m.seed, m.frame.k);
    if (P && s.t >= P.take) k = "pocket";
  }
  // A fake the game may one day draw as a ride.
  if (k === "ride" && s.drop && s.drop.fake && !s.drop.mesh && !s.drop.run && !s.drop.rpo && !s.drop.option && !s.drop.shovel && s.phase === "live") k = "fake";
  if (I.eyes || I.down || I.rising > 0 || Math.abs(q.fall || 0) > 0.05 || THEIRS.has(k) || F.ctx.huddle) return "";
  if (I.partner || q.engaged || (isFlip(s) && s.phase !== "presnap")) return "";
  if (s.phase === "presnap") return OWN.has(k) || (!FREE.has(k) && /qb|presnap|stance/i.test(k)) ? "stance" : "";
  if (s.phase === "live") {
    if (s.ball.state !== "held" || s.carrier || s.qbRunner || !keeps(k)) return "";
    // Up to a handoff he waits with the source that will show the mesh.
    const d = s.drop || {};
    if (d.mesh && (d.run || (!(s.qbPulled && !old(s, F)) && (!s.throwQueue || ridesOut(s, s.throwQueue.t0)) && s.t < (d.shovel || d.mesh)))) {
      // On a tape he comes out of the mesh in time to wind up.
      const P = s.tape && !d.run && !d.shovel ? planOf(s, m.seed, m.frame.k) : null;
      if (!P || s.t < P.take) return "";
    }
    const r = s.throwQueue && s.byId[s.throwQueue.id];
    if (r && (k === "load" || !OWN.has(k))) return r.routeKey !== "shovel" ? "load" : "";
    return "pocket";
  }
  const since = sinceThrow(s, F.ctx);
  if (since < 0) return "";
  const mine = C.on && !m.cut;
  if (own(k)) return since < 2.5 || mine ? "after" : "";
  if (I.ball.on > 0 || !FREE.has(k) || I.bow > 0 || I.over) return "";
  // Walks off once the play is over and the follow-through has run out.
  if (s.phase === "dead" && since > 0.75 && ((k !== "stand" && k !== "wait") || I.speed > 1.2)) return "";
  if (!mine) return since < (s.tape ? 1.3 : 0.5) || (m.cut && s.phase !== "dead") ? "after" : "";
  return "after";
}

// ---- Choosing. Called in core's step, after readIntent.
export function stepQb(C, m, F, dt, cut, off = false) {
  const mode = off ? "" : modeOf(C, m, F);
  C.want = !!mode;
  C.next = mode;
  if (cut || m.intent.eyes) C.took = null;
  if (m.intent.eyes && C.on) { C.on = false; C.w = C.fade = 0; C.th = null; stopPass(C, 0); }
  if (cut) { C.on = !!mode; C.w = C.fade = mode ? 1 : 0; C.fresh = true; C.enter = false; C.th = null; stopPass(C, 0); }
  else if (mode && !C.on) { C.on = C.fresh = C.enter = true; C.th = null; stopPass(C, 0); copy(C.was, m.base); Object.assign(C.wasF, m.before); C.took = null;
    // Out of a mesh ride at once, carrying off what differs from the pose shown.
    const d = F.play.drop;
    if (d && d.mesh && (d.rpo || F.play.tape) && C.fade <= 0 && !(m.owned > 0.05) && !(m.leaving > 0)) {
      copy(C.was, m.prev); C.took = { t: 0, held: m.grip.on > 0, over: 0.22 }; C.fade = C.w = 1;
      const P = F.play.tape ? planOf(F.play, m.seed, m.frame.k) : null;
      if (P) { C.took.over = clamp(P.rel - F.play.t - 0.1, 0.22, 0.32); C.took.calm = true; }
    }
  }
}
function stopPass(C, spent) { const T = C.pass; T.on = T.gone = false; T.w = 0; T.spent = spent; T.t = 0; T.kind = ""; }

// Lays his pose over m.base.
export function applyQb(C, m, F, dt) {
  if (!C.on) return;
  const I = m.intent;
  if (C.want) C.fade = Math.min(1, C.fade + dt / IN);
  else C.fade = Math.max(0, C.fade - dt / (I.down ? OUT_DOWN : OUT));
  C.w = ease(C.fade);
  if (C.fade <= 0 && !C.want) { C.on = false; C.w = 0; C.th = null; stopPass(C, 1); return; }
  if (C.want) C.mode = C.next;
  else if (C.mode === "load" && !(F.play.throwQueue && F.play.byId[F.play.throwQueue.id])) C.mode = "pocket";
  // Long frames are taken in parts.
  const n = Math.max(1, Math.ceil(dt / 0.034 - 1e-6));
  if (!C.want) {
    const ph = F.play.phase, gone = (C.mode === "after") !== (sinceThrow(F.play, F.ctx) >= 0) || (C.mode === "stance") !== (ph === "presnap");
    if (I.down || gone || !C.built) return leave(C, m);
  }
  fakeHeld(C, m);
  for (let i = 0; i < n; i++) think(C, m, F, dt / n, (n - 1 - i) * (dt / n));
  C.metWas = C.met;
  build(C, m, F, dt);
  if (C.took) carryOn(C, m, dt);
  Object.assign(C.wasF, m.frame);
  C.fresh = false; C.enter = false;
  if (C.w >= 1) { copy(m.base, C.pose); fkOf(m.sk, m.base, m.fk); }
  else mixOver(C, m);
}
function carryOn(C, m, dt) {
  const K = C.took, o = C.pose, over = K.over || 0.22;
  if (!K.q) {
    rebase(C.was, C.wasF, m.frame);
    K.q = []; K.p = sub(get3(C.was.p, 0), get3(o.p, 0)); K.s = sub(get3(C.was.s, 0), get3(o.s, 0));
    for (let b = 1; b < NB; b++) K.q[b] = b === 27 && !K.held ? ID : qm(get4(C.was.q, b * 4), qi(get4(o.q, b * 4)));
    if (!K.held) K.s = [0, 0, 0];
  }
  K.t += dt;
  const w = 1 - ease(K.t / over);
  if (w <= 0) { C.took = null; return; }
  for (let b = 1; b < NB; b++) put4(o.q, b * 4, qm(qs(ID, K.q[b], w), get4(o.q, b * 4)));
  put3(o.p, 0, mad(get3(o.p, 0), K.p, w)); put3(o.s, 0, mad(get3(o.s, 0), K.s, w));
}
// Falling, or the play has moved on: the pose he had gives way.
function leave(C, m) {
  rebase(C.pose, C.wasF, m.frame); Object.assign(C.wasF, m.frame);
  if (C.th && !C.th.done) { C.pass.spent = 1; C.pass.w = Math.min(C.pass.w, C.w); }
  mixOver(C, m);
}

function mixOver(C, m) {
  const { sk, base, fk } = m, w = C.w, g = fkOf(sk, C.pose, C.fk), A = copy(C.tmp, base);
  const under = m.intent.down ? null : readArms(sk, base, fk);
  const below = sk.sides.map((S) => [P(fk, S.foot), Q(fk, S.foot), Q(fk, S.toe), P(fk, S.leg.b), P(fk, S.leg.a)]);
  blend(base, A, C.pose, w);
  const a = get4(A.q, 4), b = get4(C.pose.q, 4), ya = yawOf(a), d = wrap(yawOf(b) - ya);
  put4(base.q, 4, qm(qa(UP, ya + d * w), qs(qm(qa(UP, -ya), a), qm(qa(UP, -ya - d), b), w)));
  fkOf(sk, base, fk);
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], B = below[i], to = P(g, S.foot), t = mix(B[0], to, w);
    t[1] += Math.min(0.06, hyp(B[0][0] - to[0], B[0][2] - to[2]) * 0.25) * Math.sin(Math.PI * w);
    const n = norm(sub(t, P(fk, S.leg.a)), [0, -1, 0]);
    const pa = perp(sub(B[3], B[4]), norm(sub(B[0], B[4]))), G = P(g, S.leg.a), pb = perp(sub(P(g, S.leg.b), G), norm(sub(to, G)));
    const hint = qv(Q(fk, 1), [S.sg * 0.2, 0, 1]);
    setLeg(sk, base, fk, i, t, mad(mix(norm(pa, hint), norm(pb, hint), w), norm(perp(hint, n), hint), 0.4), qs(B[1], Q(g, S.foot), w), qs(B[2], Q(g, S.toe), w), 0.006);
  }
  if (under) mixArms(sk, base, fk, under, readArms(sk, C.pose, g), w);
}

// ---- Reading the play.
const old = (s, F) => !!(s.tape || F.ctx.replay);

function lookGoal(C, m, F) {
  const s = F.play, f = m.frame, e = s.qbEyes;
  let a;
  if (C.mode === "after") {
    const b = s.ball, c = s.carrier && s.byId[s.carrier];
    const to = s.phase === "yac" && c && c !== s.qb ? c : s.throwInfo.aim || b.target;
    a = to && hyp(to.x - f.x, to.y - f.y) > 2 ? Math.atan2(to.y - f.y, to.x - f.x) : C.aim ?? DOWNFIELD;
  } else if (!old(s, F) && e && Number.isFinite(e.angle) && s.phase === "live") a = e.angle;
  else { const h = m.it.J.headFwd; a = h ? Math.atan2(h[1], h[0]) : f.face; }
  return a;
}

function reset(C, m, F) {
  const s = F.play, sk = m.sk, f = m.frame, d = s.drop || {};
  C.snap = snapDuration(s); C.underC = C.snap < 0.2;
  C.clock = (m.seed % 100) * 0.137 + (s.t || 0);
  C.vx = m.intent.vx; C.vy = m.intent.vy; C.ax = C.ay = 0;
  C.lastLift = -1; C.sinceLift = 9; C.rest = 0; C.chop = 0.4; C.n = 0; C.gait = 0; C.side = 0; C.ending = 0; C.closing = false; C.way = "";
  C.depth = d.setDepth ? Math.max(0, d.setDepth - (C.underC ? 0.9 : 5)) : 3;
  C.aim = undefined; C.fakeTo = DOWNFIELD - 2.2; C.fakeSide = 0; C.near = 0; C.fakeDone = false; C.met = null; C.swing = 0;
  C.grip = createGrip(); C.low = createGrip(); stepGrip(C.low, "belly", 1, 1, 0, true); C.arms = [null, null]; C.built = false; C.loose = 0; C.fixing = false; C.bob = 0; C.jump = false; C.sock = { s: Array.from(sk.socket), q: Array.from(ID) }; C.sink = 0; C.rest2 = null; C.jumpT = 0; C.jumpH = 0; C.jumpAt = 0; C.deep = 0;
  if (C.enter) {
    const g = fkOf(sk, C.was, makeFK());
    C.seedFrom = { hip: C.wasF.face + yawOf(Q(g, 1)), chest: C.wasF.face + yawOf(Q(g, 4)), head: C.wasF.face + yawOf(Q(g, 6)), feet: sk.sides.map((S) => toWorld(C.wasF, P(g, S.foot))) };
  } else C.seedFrom = null;
}

// What was shown live, so that a replay of the same snap turns as that did.
const TURNED = ["hip", "chest", "head", "line"], EASED = ["fake", "show"], PLAIN = ["fakeSide", "near", "ending"];
const tapes = [];
const tapeOf = (s) => tapes.find((r) => r.of === s.offense);
function remember(C, s, t, cut) {
  let r = tapeOf(s);
  if (!r) { tapes.unshift((r = { of: s.offense, at: [] })); if (tapes.length > 3) tapes.pop(); }
  if (r.at.length && t < r.at[r.at.length - 1].t - 0.1) r.at = [];
  const last = r.at[r.at.length - 1];
  if (last && t <= last.t + 1e-4) return;
  r.at.push({ t, cut: !last || cut || t - last.t > 0.12, a: [...TURNED.map((n) => C[n].x), C.fakeTo], b: [...EASED.map((n) => C[n].x), ...PLAIN.map((n) => C[n])], closing: C.closing, done: C.fakeDone, side: C.side, way: C.way });
}
function recall(s, t) {
  const r = tapeOf(s), L = r ? r.at : [];
  if (L.length < 2) return null;
  let lo = 0, hi = L.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (L[mid].t <= t) lo = mid; else hi = mid - 1; }
  const p = L[lo], q = L[lo + 1];
  if (!q || q.cut || t < p.t) return Math.abs(t - p.t) < 0.04 ? p : null;
  const u = (t - p.t) / (q.t - p.t);
  return { ...p, a: p.a.map((x, i) => x + wrap(q.a[i] - x) * u), b: p.b.map((x, i) => lerp(x, q.b[i], u)) };
}

// When he begins to turn for a fake.
const span0 = (s, plan) => Math.max(snapDuration(s) * 0.9, plan.t - 0.72);

// ---- Thinking: where everything wants to be.
function think(C, m, F, dt, ahead) {
  const I = m.intent, s = F.play, f = m.frame, k = f.k, sk = m.sk, d = s.drop || {};
  if (C.fresh) reset(C, m, F);
  const init = C.fresh; C.fresh = false;
  beneath(C);
  const mode = C.mode, t = (s.t || 0) + playLead(F.ctx) - ahead;
  const X = f.x - I.vx * ahead, Y = f.y - I.vy * ahead;
  C.clock += dt;
  const ease2 = (S, g, h) => (init ? (set(S, g), g) : spring(S, g, h, dt));
  const turn = (S, g, h, rate) => (init ? (set(S, g), g) : follow(S, g, h, rate, dt));

  // Motion of the root.
  let vx = I.vx, vy = I.vy;
  if (F.loose) { vx = m.it.v ? m.it.v[0] : 0; vy = m.it.v ? m.it.v[1] : 0; if (!m.it.v && C.th && C.th.t < 0.5) { vx = C.vx * (1 - damp(0.08, dt)); vy = C.vy * (1 - damp(0.08, dt)); if (hyp(vx, vy) < 0.3) vx = vy = 0; } }
  if (init) { C.vx = vx; C.vy = vy; }
  else if (dt > 0) {
    const kk = damp(0.03, dt), nx = C.vx + (vx - C.vx) * kk, ny = C.vy + (vy - C.vy) * kk, ka = damp(0.1, dt);
    C.ax += (clamp((nx - C.vx) / dt, -15, 15) - C.ax) * ka; C.ay += (clamp((ny - C.vy) / dt, -15, 15) - C.ay) * ka;
    C.vx = nx; C.vy = ny;
  }
  const v = hyp(C.vx, C.vy) / k, mv = Math.atan2(C.vy, C.vx);
  const moving = ease2(C.run, mode === "stance" ? 0 : smooth(0.5, 1.8, v), 0.1);
  const snapT = t - snapDuration(s);
  C.t = t; C.k = k; C.X = X; C.Y = Y; C.v = v;
  const Z = s.free || C.free ? freeQb(C, m, F, dt, init, vx, vy) : null;

  // Play action: turn away and offer the ball to the back as he comes by.
  let fake = 0, offer = 0;
  if (Z) C.fakeDone = true;
  const B = s.playAction || C.laid || init ? stepFake(C, m, F, dt, init) : null;
  const plan = d.fake && s.phase === "live" && !Z && !B ? fakePlan(s, F.ctx) : null;
  if (plan) C.met = plan.t;
  if (plan && mode === "pocket" && !C.fakeDone && t > span0(s, plan)) {
    const mate = fakeMate(s), at = drawnAt(F.ctx, mate.id) || mate, dx = at.x - X, dy = at.y - Y, gap = hyp(dx, dy);
    const to = plan.t - t;
    // He has gone by, or never came near.
    if (to < -0.18 || (dy > 0.9 && to < 0.2) || (to < 0.12 && gap > 1.9)) C.fakeDone = true;
    else {
      fake = 1; offer = to < 0.45 ? 1 : 0;
      C.near = clamp(1 - (gap - 0.8) / 3, 0, 1);
      // C.side > 0 opens anticlockwise, to his left.
      if (!C.side || C.fake.x < 0.1) C.side = -plan.side;
      const sg = C.side, a = Math.atan2(dy, dx), rel = wrap(a - DOWNFIELD);
      const u = (sg < 0 && rel > 0.5 ? rel - 2 * Math.PI : sg > 0 && rel < -0.5 ? rel + 2 * Math.PI : rel) * sg;
      // Faces where they will meet, and then the back himself.
      const goal = DOWNFIELD + sg * lerp(2.05, clamp(u - 0.15, C.underC ? 1.45 : 1.2, 2.2), smooth(3.5, 1.2, gap) * smooth(0.2, 0.6, gap));
      C.fakeTo = init || C.fake.x < 0.05 ? goal : C.fakeTo + clamp((goal - C.fakeTo) * damp(0.08, dt), -3 * dt, 3 * dt);
      const sd = clamp(wrap(a - C.fakeTo) * smooth(0.3, 1.0, gap) * (1 - smooth(2.4, 3.1, Math.abs(wrap(a - C.fakeTo)))), -1, 1);
      C.fakeSide = init ? sd : C.fakeSide + (sd - C.fakeSide) * damp(0.08, dt);
    }
  }
  // Begun part way through, the turn and the offer are as far along as they would be.
  const age = plan && mode === "pocket" && init && !C.seedFrom ? [t - span0(s, plan), t - Math.max(span0(s, plan), plan.t - 0.45), t - plan.t - 0.18] : null;
  let fk_ = B ? C.fake.x : ease2(C.fake, fake, fake || Z ? 0.08 : 0.12);
  if (!B) ease2(C.show, offer ? 0.85 + 0.15 * C.near : 0, offer ? 0.07 : 0.1);
  if (age && age[0] > 0 && age[2] < 0.6) {
    const along = (a, h1, h2) => (fake ? damp(h1 * 1.6, a) : age[2] > 0 ? 1 - damp(h2 * 1.6, age[2]) : 0);
    fk_ = fake || age[2] > 0 ? along(age[0], 0.08, 0.12) : 0; set(C.fake, fk_); set(C.show, fake && !offer ? 0 : along(age[1], 0.07, 0.1));
    if (!fake) { C.fakeTo = DOWNFIELD - plan.side * 1.5; C.side = -plan.side; }
  }
  const kept = old(s, F) && (init || C.kept) && mode !== "stance" && s.phase !== "dead" ? recall(s, t) : null;
  C.kept = !!kept;
  if (kept) {
    [fk_, C.show.x, C.fakeSide, C.near] = kept.b; C.fake.x = fk_; C.fake.v = C.show.v = 0;
    C.fakeTo = DOWNFIELD + wrap(kept.a[4] - DOWNFIELD);
    C.fakeDone = kept.done; C.side = kept.side; C.closing = kept.closing; C.way = kept.way;
  }

  // The ball stays where it was caught until it has arrived.
  const ready = ease2(C.ready, mode !== "stance" && (C.underC ? t > 0.08 : snapT > -0.03) ? 1 : 0, C.underC ? 0.09 : 0.08);
  const watch = ease2(C.watch, mode === "after" ? 1 : 0, 0.25);

  // Where he looks. The simulated eyes sweep wide early in a drop.
  let look = Z && mode !== "after" ? freeLook(m, F) : lookGoal(C, m, F);
  if (mode === "stance") look = DOWNFIELD + (C.underC ? 0.5 : 0.6) * Math.sin(C.clock * 1.3) * smooth(0.2, 0.9, Math.abs(Math.sin(C.clock * 0.45)));
  else if (mode === "pocket" && !Z) {
    const lim = lerp(0.75, 1.25, smooth(0.3, 1.2, t));
    look = DOWNFIELD + clamp(wrap(look - DOWNFIELD), -lim, lim);
  }
  // The line his feet are set on follows his eyes lazily.
  const lineG = mode === "after" ? (C.th ? C.th.aim : look) : Z ? DOWNFIELD + clamp(wrap(look - DOWNFIELD) * 0.8, -1, 1) : DOWNFIELD + clamp(wrap(look - DOWNFIELD) * 0.6, -0.65, 0.65);
  if (kept) set(C.line, lineG + wrap(kept.a[3] - lineG));
  const line = kept ? C.line.x : turn(C.line, lineG, mode === "after" ? 0.5 : Z ? 0.12 : 0.22, Z ? 5 : 2.5);

  stepPass(C, m, F, dt, init, ahead, v);
  const W = stepDrop(C, m, F, dt, init, line), ww = W ? ease(W.w) : 0;

  // Hips.
  const dropping = !Z && (mode === "pocket" || mode === "load") ? (old(s, F) ? t < (d.setTime || 1.5) : !s.qbSet) : false;
  const deep = smooth(1.5, 5.5, C.depth);
  let hipG, chestG;
  const setHip = line + C.S.hip - 0.35, setChest = line + C.S.chest - 0.12;
  if (mode === "stance") { hipG = chestG = DOWNFIELD - (C.underC ? 0 : 0.06); }
  else if (mode === "after") {
    const w = wrap((C.aim ?? look) - line);
    hipG = line + clamp(w, -0.6, 0.6) * 0.5 + 0.05; chestG = line + clamp(w, -0.8, 0.8) * 0.8;
    if (Z && moving > 0.01) { freeTurn(Z, C, C.aim ?? look, DOWNFIELD + wrap(hipG - DOWNFIELD), DOWNFIELD + wrap(chestG - DOWNFIELD)); hipG = Z.hip; chestG = Z.chest; }
  } else if (Z) {
    C.closing = false;
    C.ending = init ? 0 : Math.max(0, C.ending - dt / 0.2);
    freeTurn(Z, C, look, setHip, setChest);
    hipG = Z.hip; chestG = Z.chest;
    const rel = wrap(mv - DOWNFIELD);
    if (v > 0.6) C.way = Math.abs(rel) > 2.25 ? "b" : Math.abs(rel) < 0.7 ? "f" : rel > 0 ? "l" : "r";
    const op = ready;
    if (op < 1) { hipG = lerp(DOWNFIELD, hipG, op); chestG = lerp(DOWNFIELD, chestG, op); }
  } else {
    hipG = setHip; chestG = setChest;
    // He opens as he leaves and squares up over the last step.
    const top = d.setTime || 1.5, braking = v > 0.3 ? -(C.ax * C.vx + C.ay * C.vy) / k / k / v : 0;
    // Goals here are unwound angles about downfield, so that hips and chest
    // always come back the way they went.
    const late = C.met ?? (d.fake || 0), soon = t > clamp(late ? late + 0.8 : 0, top * 0.55, Math.max(top * 0.55, top - 0.5));
    if (!d.boot && dropping && soon && v < 5.5 && (braking > 1.5 || t > top - 0.3)) C.closing = true;
    if (C.closing && !dropping && t > top + 0.5 && v > 1.5 && braking < 0) C.closing = false;
    if (kept) C.closing = kept.closing;
    const cl = C.closing ? 1 : 0;
    C.ending = init ? cl : clamp(C.ending + clamp(cl - C.ending, -dt / 0.4, dt / 0.4), 0, 1);
    const opens = dropping && top - late > 0.4 ? smooth(0.0, 0.12, t) * 0.95 : 0;
    const go = Math.max(moving, init ? 0 : opens) * (1 - 0.85 * ease(C.ending));
    if (go > 0) {
      // Dropping opens the hips, further on a deep drop; rolling out he
      // runs where he goes with his shoulders to the field.
      let rel = v > 0.4 ? wrap(mv - DOWNFIELD) : -Math.PI;
      if (C.way === "l" && rel < -2.4) rel += 2 * Math.PI;
      if (C.way === "r" && rel > 2.4) rel -= 2 * Math.PI;
      const back = (d.boot && dropping ? 2.5 : C.way === "b" ? 1.95 : 2.25);
      C.way = v < 0.4 && !(dropping && !d.boot) ? C.way : Math.abs(rel) > back || (dropping && !d.boot && Math.abs(rel) > 1.4) ? "b" : Math.abs(rel) < 0.7 ? "f" : rel > 0 ? "l" : "r";
      let h, c;
      if (C.way === "b" || !C.way) {
        h = DOWNFIELD + (line - DOWNFIELD) * 0.3 - lerp(1.45, 1.75, deep); c = clamp(line - lerp(0.9, 1.0, deep), h + 0.3, h + 0.7);
      } else if (C.way === "f") { h = setHip + (DOWNFIELD + rel - 0.45 - setHip) * 0.5; c = setChest; }
      else {
        h = DOWNFIELD + clamp(C.way === "l" ? rel - 0.45 : rel + 0.3, -2.2, 2.0);
        c = h + clamp(look - 0.3 - h, -1, 1);
      }
      hipG = lerp(setHip, h, go); chestG = lerp(setChest, c, go);
    }
    const op = dropping ? smooth(C.underC ? 0 : 0.04, C.underC ? 0.15 : 0.2, t) : ready;
    if (op < 1) { hipG = lerp(DOWNFIELD, hipG, op); chestG = lerp(DOWNFIELD, chestG, op); }
    // His chest stays square to the snap until it is in his hands.
    const sq = 1 - smooth(C.snap - 0.08, C.snap + 0.14, t);
    if (sq > 0) { chestG = lerp(chestG, DOWNFIELD, 0.85 * sq); hipG = lerp(hipG, DOWNFIELD, 0.35 * sq); }
    if (fk_ > 0.01 && !kept && !B) {
      hipG = lerp(hipG, C.fakeTo, fk_);
      chestG = lerp(chestG, C.fakeTo + clamp(C.fakeSide * 0.5, -0.4, 0.4), fk_ * (1 - 0.7 * sq));
    }
  }
  if (B) {
    if (init && C.seedFrom) { set(C.hip, C.seedFrom.hip); set(C.chest, C.seedFrom.chest); set(C.head, C.seedFrom.head); }
    turnFake(B, C, s, dt, look, hipG, chestG, mode === "after" ? hipG : setHip, mode === "after" ? chestG : setChest);
    hipG = B.hip; chestG = B.chest;
    if (B.L.boot) C.ending = 0;
  }
  // Both are unwound about downfield, so the blend goes round the front.
  if (ww > 0) {
    if (mode === "after") { hipG = DOWNFIELD + wrap(hipG - DOWNFIELD); chestG = DOWNFIELD + wrap(chestG - DOWNFIELD); }
    hipG = lerp(hipG, W.hip, ww); chestG = lerp(chestG, W.chest, ww);
  }
  if (mode === "after") C.ending = Math.max(0, C.ending - dt / 0.4);
  if (kept) C.ending = kept.b[4];
  C.dropping = dropping;

  // Body height and lean.
  const H0 = sk.rig.world[4];
  const sw = swayAt(C.S, C.clock), breathe = Math.sin(C.clock * 2.1), shift = Math.sin(C.clock * 1.15 + 1) + 0.4 * Math.sin(C.clock * 2.9);
  const live = (1 - moving) * ready;
  let h, lean, ox = 0, oy = 0, lx = 0, ly = 0;
  const stanceH = (C.underC ? 0.825 : 0.972) * H0, stanceL = C.underC ? 0.8 : 0.32;
  // Rhythm: a small hitch up on each beat after the top of the drop.
  let hitch = 0, pulse = 0;
  if ((mode === "pocket" || mode === "load" || mode === "after") && s.beats && !d.boot) {
    const tt = Z ? Z.at : mode === "after" ? s.throwInfo.t : t;
    for (let i = 1; i < s.beats.length; i++) {
      const b = s.beats[i];
      hitch += ease((tt - b + 0.12) / 0.32);
      pulse += Math.sin(Math.PI * clamp((tt - b + 0.15) / 0.4, 0, 1));
    }
    if (Z) pulse = 0;
    else if (s.hitchUntil && !old(s, F)) pulse = Math.max(pulse, Math.sin(Math.PI * clamp((s.hitchUntil - t) / 0.28, 0, 1)));
  }
  C.pulse = mode === "pocket" ? (W && W.on ? W.pulse : pulse) : 0;
  const idle = Math.sin(C.clock * 7.5) * 0.006;
  const setH = (clamp(C.S.h, 0.88, 0.93) + 0.055) * H0;
  h = lerp(stanceH, setH + sw[1] * 2 + idle - 0.025 * C.pulse, ready);
  h = lerp(h, lerp(0.955, 0.94, smooth(2, 5, v)) * H0, moving);
  h = lerp(h, 1.0 * H0 + 0.004 * breathe, watch * (1 - moving * 0.4));
  lean = lerp(stanceL, lerp(C.S.lean, 0.1, 0.6) + 0.06 * C.pulse, ready);
  lean = lerp(lean, 0.1, moving); lean = lerp(lean, 0.32, fk_); lean = lerp(lean, 0.07 + 0.015 * breathe, watch);
  h -= 0.03 * fk_ * (1 - moving);
  if (Z) { h -= 0.025 * H0 * Z.g; lean += 0.04 * Z.run; }
  if (ww > 0) h = lerp(h, lerp(stanceH, W.h * H0, ready), ww);
  if (mode === "stance") h += 0.004 * breathe;

  const still = init && !C.seedFrom;
  if (init && C.seedFrom) { set(C.hip, C.seedFrom.hip); set(C.chest, C.seedFrom.chest); set(C.head, C.seedFrom.head); }
  const turned = (S, g, hl, rate) => (still ? (set(S, g), g) : follow(S, g, hl, rate, dt));

  // Hip rhythm.
  const cast = C.th && C.th.full ? C.th : null, th = cast ? null : C.th;
  chestG += (sw[2] * 1.5) * live;
  let hip, chest;
  const T = th ? throwBody(th.S, th.t) : null;
  const carry = C.swing * moving;
  if (!still && Z) {
    hipG = freeWay(C.hip.x, hipG);
    const cg = hipG + clamp(wrap(chestG - hipG), -1.05, 1.05);
    chestG = C.hip.x + clamp(cg - C.hip.x, -1.15, 1.15); hipG = C.hip.x + clamp(hipG - C.hip.x, -2, 2);
  } else if (!still && B && B.L.boot) {
    unwind(C);
  } else if (!still && W && W.snap) {
    hipG = DOWNFIELD + wrap(hipG - DOWNFIELD); chestG = hipG + wrap(chestG - hipG);
  } else if (!still) {
    if (mode === "after") hipG = C.hip.x + wrap(hipG - C.hip.x);
    else if (!(B && B.wound && B.w > 0)) unwind(C);
    const cg = mode === "after" ? C.hip.x + wrap(chestG - C.hip.x) : chestG;
    hipG = C.hip.x + clamp(hipG - C.hip.x, -2, 2); chestG = C.hip.x + clamp(cg - C.hip.x, -1, 1);
  }
  if ((!th || th.done) && Z) {
    hip = still ? turned(C.hip, hipG) : follow(C.hip, hipG, 0.06 + 0.04 * Z.drop, 10.5 - 3.5 * Z.drop, dt, 140);
    chest = still ? turned(C.chest, chestG) : follow(C.chest, chestG, 0.06 + 0.04 * Z.drop, 11 - 2.5 * Z.drop, dt, 140);
  } else if ((!th || th.done) && B && !still && driveFake(B, C, hipG, chestG, dt)) {
    hip = C.hip.x; chest = C.chest.x;
  } else if ((!th || th.done) && W && W.on && !still) {
    hip = trackTurn(W, C.hip, hipG, "gH", dt); chest = trackTurn(W, C.chest, chestG, "gC", dt);
  } else if (!th || th.done) {
    hip = turned(C.hip, hipG, t < 0.5 || fk_ > 0.1 ? 0.07 : 0.1, t < 0.6 || fk_ > 0.1 ? 8 : C.ending > 0.1 ? 5.5 : 7);
    chest = turned(C.chest, chestG, t < 0.5 ? 0.07 : 0.1, 8.5);
  } else {
    if (th.S.free) freeDrive(C, th, T, hipG, chestG, dt, still);
    else driveThrow(C, th, T, hipG, chestG, dt, init);
    hip = C.hip.x; chest = C.chest.x;
  }
  if (kept) {
    for (let i = 0; i < 2; i++) { const S = i ? C.chest : C.hip; S.x += wrap(kept.a[i] - S.x); }
    hip = C.hip.x; chest = C.chest.x;
    if (th && !th.done && th.S.free) freeHand(th, T, wrap(chest - th.aim - T.chest));
    else if (th && !th.done) { th.rc = th.rcN = wrap(chest - th.aim - T.chest); th.rf = th.rc - clamp(th.rc * 0.5, -0.2, 0.2) * ease((th.t + 0.06) / 0.16); }
  }
  hip += 0.07 * carry; chest -= 0.06 * carry * (th && !th.done ? T.settle : 1);
  if (ww > 0) hip += (W.twist - 0.07 * carry) * ww;
  C.hipOut = hip; C.chestOut = chest;

  // Offset of the hips from his spot.
  const side = off(hip, 1, 0), fwd = off(hip, 0, 1);
  const put = (a, l, fw) => { const o = off(a, l * k, fw * k); ox += o[0]; oy += o[1]; };
  put(DOWNFIELD, 0, (C.underC ? -0.2 : -0.04) * (1 - ready));
  put(line, (0.02 + 0.02 * watch) * shift * live + sw[0] * live, (clamp(hitch, 0, 2.5) * 0.1 - 0.08) * ready * (1 - moving));
  ox += side[0] * 0.025 * k * carry; oy += side[1] * 0.025 * k * carry;
  const bob = (Z ? 0.022 + 0.014 * Z.g : 0.022) * (C.bob || 0) * moving;
  lx = fwd[0] * lean + C.ax / k * 0.012; ly = fwd[1] * lean + C.ay / k * 0.012;
  lx += (C.vx / k) * 0.015 + side[0] * 0.03 * shift * watch; ly += (C.vy / k) * 0.015 + side[1] * 0.03 * shift * watch;
  if (Z) { freeLean(Z, C); lx += Z.lx; ly += Z.ly; }
  if (ww > 0) {
    const q = ww * ready;
    ox = lerp(ox, W.ox, q); oy = lerp(oy, W.oy, q); lx = lerp(lx, W.lx, q); ly = lerp(ly, W.ly, q);
  }

  if (th && !th.done) {
    const e = ease(th.e) * (1 - T.settle), A = th.aim;
    const fa = off(A, 0, 1), la = off(A, 1, 0);
    lx = lerp(lx, la[0] * T.side + fa[0] * T.lean, e); ly = lerp(ly, la[1] * T.side + fa[1] * T.lean, e);
    h = lerp(h, 0.96 * H0 - T.dip * 0.5, e);
    if (th.S.free) { const [x, y] = freeThrowLean(th.S.free, C, th.t); lx += x * e; ly += y * e; h -= 0.02 * H0 * moving * e; }
  }
  const st = th && !th.done ? 0.025 : 0.07;
  ease2(C.lx, lx, st); ease2(C.ly, ly, st);
  ease2(C.h, h + bob * (1 - ww), lerp(st, 0.03, ww));
  if (th) {
    // Weight goes through onto the front foot and slowly comes back.
    const g = off(th.aim, 0, T.drive * k * (1 - ease((th.t - th.S.hold) / 1.4)) * (1 - 0.8 * moving)), ke = ease(th.e);
    ox = lerp(ox, g[0], ke); oy = lerp(oy, g[1], ke);
  }
  const lo = leftover(C, dt);
  if (lo) { ox += lo[0]; oy += lo[1]; }
  const so = th && !th.done ? 0.06 : lerp(0.1, 0.06, ww);
  ease2(C.ox, ox, so);
  ease2(C.oy, oy, so);

  // Head.
  let hg = look;
  if (th && !th.done) hg = th.aim;
  else if (fk_ > 0.01) hg = look + wrap(chest + 0.2 - look) * ease(fk_ * 1.5);
  if (Z && !kept && !still) {
    // The head keeps to the side it is on rather than swinging across.
    const was = wrap(C.head.x - chest);
    let to = wrap(hg - chest);
    if (Math.abs(to) > 2.2 && Math.abs(was) > 0.5 && to * was < 0) to += Math.sign(was) * 2 * Math.PI;
    hg = chest + clamp(to, -1.4, 1.4);
  } else hg = chest + clamp(wrap(hg - chest), -1.4, 1.4);
  if (B && !(th && !th.done) && B.w > 0) hg = lookFake(B, C, chest, look, dt);
  if (kept) set(C.head, chest + wrap(kept.a[2] - chest));
  else if ((B && !(th && !th.done) && B.w > 0) || (W && W.snap)) set(C.head, hg);
  else turned(C.head, hg, th ? 0.05 : Z ? 0.05 : 0.07, Z ? 13 : 9);
  let nod = mode === "stance" ? (C.underC ? -0.05 : 0.05) : 0.06 + 0.15 * fk_;
  if (mode === "after") { const b = s.ball; nod = s.phase === "air" && b.z ? -clamp(Math.atan2((b.z - 2) , Math.max(6, hyp(b.x - X, b.y - Y))), 0, 0.4) : 0.05; }
  ease2(C.nod, nod, 0.12);
  if (!old(s, F) && s.offense && C.want && C.w >= 1 && (s.phase === "live" || s.phase === "air" || s.phase === "yac")) remember(C, s, t, init);
  if (cast) over(C, m, cast, dt, init);
  feet(C, m, dt, init);
}

// Brings the body's angles back near downfield, all together.
function unwind(C) {
  if (C.th && !C.th.done) return;
  const by = C.hip.x - (DOWNFIELD - 0.3 + wrap(C.hip.x - DOWNFIELD + 0.3));
  if (Math.abs(by) < 1) return;
  const sh = Math.round(by / (2 * Math.PI)) * 2 * Math.PI;
  for (const S of [C.hip, C.chest, C.head]) S.x -= sh;
}

// A critically damped turn that never whips round.
function follow(S, g, half, rate, dt, acc = 90) {
  const y = (2 * 0.693147) / half, e = wrap(g - S.x);
  if (dt <= 0) return S.x;
  const want = clamp(e * y * 0.8, -rate, rate);
  S.v += clamp(want - S.v, -acc * dt, acc * dt);
  S.x += S.v * dt;
  return S.x;
}

// ---- The throw.
function beginThrow(C, m, F, ti, to, init, v) {
  const f = m.frame, aim = to ? Math.atan2(to.y - f.y, to.x - f.x) : m.intent.face;
  const dist = to ? hyp(to.x - f.x, to.y - f.y) : 15;
  let S = pickThrow(ti, dist, v, m.seed);
  if (C.free) S = freeStyle(S, freeShapeNow(C, F, aim, ti));
  const full = init && !C.seedFrom;
  C.th = { S, aim, aimTo: aim, t: START, e: full ? 1 : 0, eT: 0.2, gone: false, done: false, rc: 0, strided: false, through: false, armE: full ? 1 : 0, armT: 0.18 };
  C.aim = aim; C.pass.on = true; C.pass.kind = S.name;
  const d = F.play.drop, open = full ? 0 : wrap(C.chest.x - aim);
  C.th.mesh = !full && !!(d && d.rpo && d.mesh) && F.play.t < d.mesh + 0.3;
  // Thrown straight from a body already open past the target.
  C.th.open = C.mode === "after" ? smooth(0.1, 0.45, open) : 0;
  if (C.th.mesh || C.th.open > 0) {
    // With no time to turn away and back, he finishes nearer square.
    const sq = C.th.mesh ? 1 : C.th.open;
    C.th.S = { ...S, turn: S.turn * lerp(1, C.th.mesh ? 0.45 : 0.6, sq), coil: S.coil * lerp(1, 0.6, sq) };
    C.th.sq = sq;
  }
  return C.th;
}
// About where a pass to him will go.
function leadOf(r, f, q) {
  const T = clamp(hyp(r.x - f.x, r.y - f.y) / 22 + 0.3, 0.4, 2), o = q.offset;
  const p = { x: r.x + (r.vx || 0) * T + (o ? o.x || 0 : 0), y: r.y + (r.vy || 0) * T + (o ? o.y || 0 : 0) };
  // A man close by will have got out in front by the time it is thrown.
  const near = 1 - smooth(4, 9, hyp(p.x - f.x, p.y - f.y));
  if (near > 0) { p.y += Math.max(0, f.y + 2.5 - p.y) * near; p.x += (r.vx || 0) * 0.3 * near; }
  return p;
}
function stepPass(C, m, F, dt, init, ahead, v) {
  const s = F.play, f = m.frame, P_ = C.pass;
  let th = C.th;
  const since = C.mode === "after" ? sinceThrow(s, F.ctx) - ahead : -1;
  if (stepCast(C, m, F, dt, init, ahead, v, since, leadOf)) return;
  // A throw called early on a tape waits for its own windup.
  if (C.mode === "load" && s.tape && !C.th && planOf(s, m.seed, f.k)) return;
  if (castWaits(C, F)) return;
  th = C.th;
  if (C.mode === "load") {
    const q = s.throwQueue, known = old(s, F) && s.throwInfo && s.throwInfo.targetId === q.id ? s.throwInfo : null;
    const r = s.byId[q.id] && ((known && known.aim) || leadOf(s.byId[q.id], f, q));
    if (!th) {
      const sim = known || { ...q, type: q.type2 || q.throwType, platform: s.platform, pressure: s.pressure && s.pressure.level };
      th = beginThrow(C, m, F, sim, r, init, v); th.t = COCK - 0.12; th.loaded = true;
      th.eT = th.armT = 0.2;
      // No time for a full coil when he starts turned away.
      th.trim = init && !C.seedFrom ? 0 : clamp(wrap(C.chest.x - (th.aim - 1.2 * th.S.coil)) - 0.4, 0, 1.6) * 0.45;
    }
    if (r) th.aimTo = Math.atan2(r.y - f.y, r.x - f.x);
    th.t = init && !C.seedFrom ? COCK : Math.min(COCK, th.t + dt * Math.min(1.6, 0.3 + (COCK - th.t) * 10));
  } else if (since >= -0.05 && !(th && th.gone)) {
    const ti = s.throwInfo, to = ti.aim || s.ball.target || s.byId[ti.targetId], lag = Math.max(releaseLag(s.ball), 0.03), had = !!th;
    if (!had) { th = beginThrow(C, m, F, ti, to, init, v); if (since > lag + 0.15) th.e = th.armE = 1; }
    else if (since < lag) {
      // What was thrown is known now.
      const S = pickThrow(ti, to ? hyp(to.x - f.x, to.y - f.y) : 15, v, m.seed);
      th.S = { ...S, coil: th.S.coil }; P_.kind = S.name;
      if (C.free) { const R = freeShapeNow(C, F, to ? Math.atan2(to.y - f.y, to.x - f.x) : th.aim, ti); th.S = freeStyle(th.S, R); }
    }
    if (to) th.aimTo = Math.atan2(to.y - f.y, to.x - f.x);
    const from = clamp(since - dt, 0, lag), span = Math.max(lag - from, 0.02);
    th.from = from; th.span = span; th.lag = lag;
    th.start = had ? Math.max(th.t, -span * 1.6) : -Math.min(span, 0.11) * 1.0;
    if (!had) { th.eT = Math.max(span + 0.06, 0.14); th.armT = Math.max(span + 0.03, 0.12); if (th.mesh) th.armT = Math.max(span + 0.08, 0.18); th.t = th.start; }
    th.gone = true;
    P_.gone = true;
    if (since > lag) th.t = since - lag;
  } else if (th && !th.gone) {
    // Called off.
    C.th = th = null; stopPass(C, 0); C.jump = true; C.loose = 0;
  }
  if (!th) return;
  if (th.gone) {
    if (since >= th.lag) th.t = since - th.lag;
    else {
      const u = clamp((since - th.from) / th.span, 0, 1), run = -th.start, r = clamp(th.span / Math.max(run, 1e-4), 0.6, 1.5), a = 0.5;
      th.t = th.start + run * (a * u + (3 - 2 * a - r) * u * u + (a + r - 2) * u * u * u);
    }
  }
  th.e = Math.min(1, th.e + dt / th.eT); th.armE = Math.min(1, th.armE + dt / th.armT);
  th.aim = init && !C.seedFrom ? th.aimTo : th.aim + wrap(th.aimTo - th.aim) * damp(th.gone && th.loaded ? 0.04 : 0.03, dt);
  C.aim = th.aim;
  if (th.gone && th.t > th.S.hold + th.S.out) { th.done = true; stopPass(C, 0); }
  P_.t = MARK + th.t;
  if (P_.on) P_.w = glide(th.e) * (1 - 0.48 * throwBody(th.S, th.t).settle) * (C.want ? 1 : C.w);
}

// Hips and chest through a throw. Whatever turn is too much for the moment
// before the release is carried past it and let out after.
function driveThrow(C, th, T, hipG, chestG, dt, init) {
  const rawH = th.aim + T.hip, rawC = th.aim + T.chest;
  // Thrown with no time to coil, he starts from where he stands.
  if (!th.loaded && !init) {
    if (th.lead === undefined) { const keep = 1 - (th.sq || 0); th.lead = clamp(wrap(C.chest.x - rawC) * 0.6, 0, 0.8) * keep; th.leadH = clamp(wrap(C.hip.x - rawH) * 0.8, 0, 0.9) * lerp(1, 0.5, 1 - keep); }
  }
  const early = ease((th.t + 0.16) / 0.32);
  const trim = th.trim || 0, rH = rawH + (th.leadH || 0) * (1 - early) - (th.loaded ? 0.2 * ease((th.t + 0.12) / 0.12) * (1 - ease(th.t / 0.25)) : 0), rC = rawC + (th.lead || 0) * (1 - early) + trim * (1 - ease((th.t + 0.02) / 0.4));
  // A coil no deeper than he can come out of before the release.
  if (!th.gone) th.held = (th.held || 0) + dt;
  const left = th.gone ? -th.t : Math.max(0.06, 0.2 - th.held);
  const c1 = th.loaded && th.t < 0 && (!init || C.seedFrom) ? Math.max(rC, th.aim - 0.2 - 7 * Math.max(left, 0)) : rC;
  const goalH = rH + wrap(hipG - rH) * T.settle, goalC = c1 + wrap(chestG - c1) * T.settle;
  if (init && !C.seedFrom) { set(C.hip, goalH); set(C.chest, goalC); }
  else {
    const pre = th.t < 0;
    // Track the curve plus the gap that was there, which closes gently.
    const op = th.open || 0;
    track(C.chest, goalC, th, "c", dt, pre ? (th.loaded ? 13.5 : lerp(12, 15, op)) : 13.5, lerp(170, 230, op));
    let gH = goalH;
    // Standing, the hips open no further than the planted feet will bear,
    // short of wringing his trunk.
    if (th.gone && th.t > 0 && C.v < 1.8 && th.S.name !== "run") {
      const [L, R] = C.feet, lx = L.x - R.x, ly = L.y - R.y, k = C.k, most = Math.atan2(ly, lx) - Math.PI / 2;
      const over = wrap(gH - most);
      if (over > 0 && over < 2) gH -= Math.min(over, Math.max(0, 0.78 - wrap(C.chest.x - goalH))) * smooth(0.15, 0.3, hyp(lx, ly) / k) * (1 - smooth(1.2, 1.8, C.v));
    }
    const tw = wrap(C.chest.x - gH), lim = lerp(1.1, 1.2, op);
    track(C.hip, gH + tw - clamp(tw, -lim, lim), th, "h", dt, (pre ? 7.5 : 9) + 2.5 * op, 110 + 30 * op);
  }
  // Past halfway round the nearer way may swap; keep the one taken.
  const rc = C.chest.x - rawC;
  if (th.rcN === undefined) th.rcN = wrap(rc);
  th.rc = th.rcN + wrap(rc - th.rcN);
  th.rcN = th.rc;
  // A body that is only a little behind still lets the hand go to target.
  th.rf = th.rc - clamp(th.rc * 0.5, -0.2, 0.2) * ease((th.t + 0.06) / 0.16);
}
function track(S, g, th, key, dt, rate, acc) {
  if (dt <= 0) return;
  const prev = th[key + "g"];
  const ff = prev === undefined ? 0 : wrap(g - prev) / dt;
  th[key + "g"] = g;
  let e = wrap(g - S.x) - ff * dt;
  // Keep whichever way round the chest set off.
  if (th.rcN !== undefined && Math.abs(th.rcN) > 2 && th.t < 0.2) e = -th.rcN + wrap(e + th.rcN);
  const k = th.t < 0.3 && key === "c" ? th.sq || 0 : 0;
  const close = th.t < 0.3 ? (th.loaded ? (th.gone && key === "c" ? 14 : 11) : lerp(8, th.mesh ? 22 : 16, k)) : 6;
  // Do not wind further away from the target when there is no time.
  const fwd = th.t > -0.2 && !th.loaded ? Math.max(ff, -1 - 8 * k) : ff;
  const most = th.loaded && th.gone && key === "c" ? 10 : 7.5 + (th.mesh ? 7.5 : 4.5) * k;
  const want = clamp(fwd + clamp(e * close, -most, most), -rate, rate);
  S.v += clamp(want - S.v, -acc * dt, acc * dt);
  S.x += S.v * dt;
}

// ---- Feet, planted in the world.
// Where foot i wants to stand when the hips are at (X, Y): [x, y, yaw].
function home(C, i, k, X, Y) {
  // A throw held on past its usual length leaves his feet to his gait.
  const sg = i ? -1 : 1, hip = C.hipOut, th = C.th && C.th.full && !C.th.P && !C.th.gone && C.th.held > 0.4 ? null : C.th, S = C.S, past = C.mode === "after" && (!th || th.done || th.t > 0.1);
  let o, yaw;
  if (C.mode === "stance") {
    o = C.underC ? off(DOWNFIELD, sg * 0.22, sg * 0.04) : off(DOWNFIELD, sg * 0.23, sg * 0.08);
    yaw = DOWNFIELD + sg * 0.2;
  } else if (past) {
    const fin = th && !th.done ? 0.14 + 0.06 * ease(th.t / 0.3) : 0.08; o = off(hip + (fin - 0.08) * 4, sg * (0.15 + (fin - 0.08) * 0.5), sg * fin); yaw = hip + sg * 0.2;
  } else {
    // qb_set's spacing, laid along hips turned a little further closed.
    const setHip = C.line.x + S.hip - 0.35, way = th && !th.done ? th.aim - 0.75 : setHip;
    const c0 = Math.cos(S.hip), s0 = Math.sin(S.hip), dx = (S.L[0] - S.R[0]) / 2, dz = (S.L[1] - S.R[1]) / 2;
    const wl = clamp((dx * c0 - dz * s0) * 1.1, 0.2, 0.24), fl = clamp(dx * s0 + dz * c0 + 0.06, 0.2, 0.26);
    o = off(way, sg * wl, sg * fl);
    const far = Math.max(C.fake.x, C.laid ? C.laid.far : 0, th && !th.done ? 0 : smooth(0.7, 1.3, Math.abs(wrap(hip - setHip))));
    if (far > 0.01) { const q = off(hip, sg * 0.18, sg * 0.1); o = [lerp(o[0], q[0], far), lerp(o[1], q[1], far)]; }
    yaw = hip + (i ? -0.2 : 0.45);
  }
  const mv = C.run.x * (1 - 0.8 * ease(C.ending));
  if (mv > 0.001) {
    // Each foot keeps its own track. Going across his hips at pace the
    // left one crosses in front of the right.
    const n = Math.max(hyp(C.vx, C.vy), 1e-3), ux = C.vx / n, uy = C.vy / n;
    const l = off(hip, 1, 0), fw = off(hip, 0, 1), cross = Math.abs(ux * l[0] + uy * l[1]);
    const x = C.crossK, w = lerp(0.14 + 0.08 * cross, C.free ? 0.12 : 0.08, x), fore = sg * (0.16 * x + 0.04 * cross * (1 - x));
    o = [lerp(o[0], l[0] * sg * w + fw[0] * fore, mv), lerp(o[1], l[1] * sg * w + fw[1] * fore, mv)];
    yaw += wrap(hip + sg * 0.12 - yaw) * mv;
  }
  return [X + o[0] * k, Y + o[1] * k, hip + clamp(wrap(yaw - hip), -0.8, 0.8)];
}

function lift(C, ft, dur, h, to = null) {
  ft.sw = { x: ft.x, y: ft.y, yaw: ft.yaw, l: ft.lift, heel: ft.heel, u: 0, dur, h, to, tx: ft.x, ty: ft.y, tyaw: ft.yaw, set: false };
  C.lastLift = ft.i; C.sinceLift = 0; C.rest = 0; C.n++;
}

function feet(C, m, dt, init) {
  const k = m.frame.k, v = C.v, A = C.feet, BX = C.X + C.ox.x, BY = C.Y + C.oy.x;
  const th = C.th && !C.th.done && !C.th.quit ? C.th : null, waits = !!th && !!th.full && !th.P && !th.K && !th.gone, casting = !!th && th.S.name !== "run";
  const spd = hyp(C.vx, C.vy) || 1e-3, ux = C.vx / spd, uy = C.vy / spd;
  const l = off(C.hipOut, 1, 0), crossG = smooth(0.5, 0.85, Math.abs(ux * l[0] + uy * l[1])) * smooth(2.4, 3.8, v) * (1 - ease(C.ending)) * (th && th.gone ? 0 : 1);
  C.crossK = init ? crossG : C.crossK + (crossG - C.crossK) * damp(0.08, dt);
  if (init && !(C.drop && C.drop.on && !C.seedFrom)) {
    for (const ft of A) {
      const g = home(C, ft.i, k, BX, BY), was = C.seedFrom && C.seedFrom.feet[ft.i];
      Object.assign(ft, { x: g[0], y: g[1], yaw: g[2], lift: 0, heel: C.mode === "stance" ? 0 : 0.1, sw: null, down: 1 });
      if (was) { ft.x = was[0]; ft.y = was[1]; ft.lift = clamp(was[2] / k - m.sk.sides[ft.i].ankle, 0, 0.25); if (ft.lift > 0.04) lift(C, ft, 0.18, 0.03); else ft.lift = 0; }
      else if (v > 1 && !ft.i) { ft.x -= C.vx * 0.06; ft.y -= C.vy * 0.06; }
    }
    if (th && th.gone && th.t > 0) th.strided = th.through = true;
  }
  if (th && th.full && castFeet(C, m, th, dt, init)) { dropTaken(C); return; }
  if (C.drop && dropFeet(C, m, dt, init)) return;
  for (const ft of A) { ft.px = ft.x; ft.py = ft.y; }
  C.sinceLift += dt; C.rest += dt;
  // Steps a second, and how far each foot carries him.
  const Z = C.free, Y = Z || C.stride;
  const cad = Y ? Y.cad : clamp(2.9 + 0.5 * v, 3, 5.6), cyc = 2 / cad, reach = lerp(0.42, 0.62, smooth(2, 5, v));
  const duty = Y ? Y.duty : clamp(reach / Math.max(v * cyc, 1e-3), 0.3, 0.62), half = ((v * cyc * duty) / 2) * k;
  const walking = v > (C.gait || (C.dropping && C.t < 0.6) ? 0.6 : 1.1) && C.mode !== "stance";
  const busy = A[0].sw || A[1].sw;
  const ground = (ft) => { const g = home(C, ft.i, k, BX, BY); return { g, lag: -((ft.x - g[0]) * ux + (ft.y - g[1]) * uy), err: hyp(ft.x - g[0], ft.y - g[1]) / k + Math.max(0, Math.abs(wrap(g[2] - ft.yaw)) - 0.5) * 0.3, out: hyp(ft.x - BX, ft.y - BY) / k }; };
  const G = A.map(ground);
  const plant = !!th && th.gone && th.t < 0.12; // left foot stays down through the release

  if (casting && dt > 0) {
    const [L, R] = A, S = th.S, at = (a, b) => { const o = off(th.aim, a * k, b * k); return [C.X + o[0], C.Y + o[1]]; };
    if (!th.strided && !L.sw && (!busy || (R.sw.loose && R.sw.u > 0.3)) && th.t < -0.1 && !th.gone && v < 1.3) {
      // A short gather step, down before he lets go.
      th.strided = true;
      const g = at(0.12, S.stride), far = hyp(g[0] - L.x, g[1] - L.y) / k, q = Math.min(1, 0.3 / (far || 1));
      if (far > 0.18 && S.stride > 0.2) lift(C, L, 0.12, 0.05, [lerp(L.x, g[0], q), lerp(L.y, g[1], q), th.aim - 0.3]);
    } else if (!th.through && th.t > 0.06 && v < 1.6 && !L.sw) {
      th.through = th.strided = true;
      if (S.through > 0 && !R.sw) {
        const fa = off(th.aim, 0, 1), la = off(th.aim, 1, 0), ll = ((L.x - C.X) * la[0] + (L.y - C.Y) * la[1]) / k, lf = ((L.x - C.X) * fa[0] + (L.y - C.Y) * fa[1]) / k;
        const g = at(Math.min(-0.2, Math.max(-0.45, ll - 0.36)) - 0.04, Math.min(lerp(0.0, 0.2, S.through), lf)), far = hyp(g[0] - R.x, g[1] - R.y) / k;
        if (far > 0.15) lift(C, R, clamp(0.24 + far * 0.2, 0.28, 0.42), 0.06 + S.kick, [g[0], g[1], th.aim + 0.1]);
      }
    } else if (th.t > 0.14 && S.through === 0) th.through = true;
  }
  const held = casting && !waits && v < 1.3 && th.t < Math.min(th.S.hold, 0.55);

  const swinging = A[0].sw || A[1].sw;
  if (dt > 0 && !(C.laid && fakeFeet(C.laid, C, G, lift))) {
    if (walking) {
      let i = C.gait && C.lastLift >= 0 ? 1 - C.lastLift : C.dropping && C.t < 0.5 && uy < -0.7 && !C.n ? (C.laid ? C.laid.lead : 1) : G[0].lag > G[1].lag ? 0 : 1;
      // Whichever foot is left far behind goes first.
      if (!A[1 - i].sw && G[1 - i].lag > G[i].lag + 0.4 * k && (C.t > 0.4 || C.n)) i = 1 - i;
      const ahead = ((A[0].x - BX) * ux + (A[0].y - BY) * uy) / k;
      const stay = !!th && !(waits && th.held > 0.4) && !(Z && v > 3.2) && (th.full ? th.t > -0.18 && th.t < 0.13 && (ahead > -0.4 || (v < 2.6 && G[0].out < 0.62)) : th.gone ? th.t < 0.13 && (ahead > -0.45 || (v < 2.8 && G[0].out < 0.68)) : v < 2.8 && ahead > -0.45);
      if (i === 0 && stay) i = 1;
      // Knowing when he throws, he times his steps to land the front foot just before.
      const timed = !!th && !!th.full && !!(th.P || th.K) && v < (Z ? 3.5 : 4.5) && th.t < -0.2 && th.t > -0.38 && !A[0].sw && C.sinceLift > 0.12 && (!A[1].sw || A[1].sw.u > 0.55);
      if (timed) i = 0;
      const ft = A[i], o = A[1 - i], due = (1 / cad) * 0.8, lg = G[i].lag;
      const free = !o.sw || (stay && i === 1) || (duty < 0.5 && o.sw.u > 1 - (0.5 - duty) / (1 - duty) - 0.05);
      if (timed) {
        lift(C, ft, clamp(-th.t - 0.08, 0.19, 0.28), lerp(0.07, 0.16, smooth(1.5, 5.5, v)));
        C.gait = 1;
      } else if (!ft.sw && !(stay && !i) && ((free && C.sinceLift > due && (lg > half * 0.7 || (C.sinceLift > due * 1.6 && lg > -0.05 * k))) || (stay && i && ft.down > 0.1 && lg > 0.05 * k) || (lg > Math.max(half, 0.2 * k) + 0.1 * k && (!o.sw || o.sw.u > 0.25)) || (!C.n && C.t < 0.6) || (!C.gait && free && lg > 0.1 * k))) {
        if (Y) { lift(C, ft, Y.dur, Y.h); if (!Z) ft.sw.g = Y.g; }
        else lift(C, ft, clamp(cyc * (1 - duty), 0.21, 0.27), lerp(0.07, 0.16, smooth(1.5, 5.5, v)));
        C.gait = 1;
      }
    } else if (!swinging) {
      C.gait = 0;
      const hi = plant ? 1 : C.laid && C.laid.first ? C.laid.lead : G[0].err >= G[1].err ? 0 : 1, i = C.pulse > 0.1 && G[0].err > 0.05 ? 0 : hi;
      const tol = C.pulse > 0.1 ? 0.05 : C.fixing ? 0.1 : C.mode === "after" ? 0.24 : C.mode === "stance" ? 0.12 : 0.16;
      // Feet left crossed under hips that turned step out at once.
      const lw = off(C.hipOut, 1, 0), tangled = !!th && th.gone && th.t > 0.12 && ((A[0].x - A[1].x) * lw[0] + (A[0].y - A[1].y) * lw[1]) < 0.06 * k;
      const may = !held || (G[i].out > 0.65 && th.t > 0.12) || tangled;
      // The first step out of the snap is the back foot going.
      const opening = C.dropping && C.t < 0.35 && !C.n && C.depth > 1 && C.fake.x < 0.01;
      if (may && !opening && (G[i].err > tol || (tangled && G[i].err > 0.04) || (C.laid && C.laid.first)) && C.rest > (tangled ? 0.01 : 0.04)) {
        lift(C, A[i], clamp(0.18 + G[i].err * 0.3, 0.2, 0.34), clamp(0.04 + G[i].err * 0.12, 0.045, 0.1)); C.fixing = true;
      } else {
        if (C.rest > 0.1) C.fixing = false;
        // Loose feet in the set.
        if (!held && C.mode === "pocket" && C.ready.x > 0.9 && C.show.x < 0.1 && C.rest > C.chop && !(C.laid && !C.fakeDone)) {
          const j = C.lastLift >= 0 ? 1 - C.lastLift : 0, r = hash(C.n + m.seed), g = G[j].g, w = off(C.hip.x, (r - 0.5) * 0.07 * k, (hash(r * 50) - 0.5) * 0.07 * k);
          lift(C, A[j], 0.18 + r * 0.05, 0.04 + 0.02 * r, [lerp(A[j].x, g[0], 0.5) + w[0], lerp(A[j].y, g[1], 0.5) + w[1], g[2]]); A[j].sw.loose = true;
          C.chop = 0.2 + 0.45 * hash(C.n * 3.1);
        }
      }
    }
  }

  let sw = 0, bob = 0;
  for (const ft of A) {
    const S = ft.sw;
    if (S) {
      // Bring the front foot down for the release.
      if (th && (th.gone || (th.full && th.P && th.t > -0.25 && v < 3)) && ft.i === 0 && th.t < 0 && v > 0.8 && !S.hurry) S.hurry = v < 3 ? clamp(((1 - S.u) * S.dur) / Math.max(-th.t, 0.1), 1, 1.4) : 1;
      S.rate = (S.rate || 1) + ((S.hurry || 1) - (S.rate || 1)) * damp(0.03, dt);
      S.u = Math.min(1, S.u + (dt / S.dur) * S.rate);
      const rem = ((1 - S.u) * S.dur) / S.rate;
      if (Z && S.g === undefined) S.g = S.to || S.set ? 0 : Z.g;
      if (S.u < 0.75 || !S.set || (Z && !S.to)) {
        let g = S.to;
        if (!g) {
          const brake = Z ? 1 : v > 0.3 ? clamp(1 + (((C.ax * ux + C.ay * uy) / spd) * rem), 0.4, 1.5) : 1;
          const NX = BX + (Z ? Z.vx : C.vx) * rem * brake, NY = BY + (Z ? Z.vy : C.vy) * rem * brake;
          g = home(C, ft.i, k, NX, NY);
          let a = half * smooth(0.4, 1.0, v) * clamp(brake, 0.4, 1.2) * (1 - 0.5 * ease(C.ending) * (1 - smooth(2.5, 4, v))) * (1 - 0.12 * C.crossK);
          // The front foot reaches out to brake through a moving throw.
          if (S.brace === undefined) S.brace = th && !(waits && th.held > 0.4) && !(th.full && th.t < -0.42) && ft.i === 0 && th.t < 0.05 && v > 0.8 ? clamp(v * 0.1, 0.12, 0.3) * k : 0;
          if (S.brace) {
            g[0] = lerp(g[0], NX, 0.6); g[1] = lerp(g[1], NY, 0.6);
            a = Math.max(a, S.brace);
          }
          g[0] += ux * a; g[1] += uy * a;
          // How far a foot may cross the midline.
          const lw = off(C.hipOut, 1, 0), over = -0.16 - (((g[0] - NX) * lw[0] + (g[1] - NY) * lw[1]) * ft.sg) / k;
          if (over > 0 && !S.brace) { g[0] += lw[0] * over * ft.sg * k; g[1] += lw[1] * over * ft.sg * k; }
          const far = hyp(g[0] - NX, g[1] - NY) / ((Y ? Y.far : 0.46) * k);
          if (far > 1) { g[0] = NX + (g[0] - NX) / far; g[1] = NY + (g[1] - NY) / far; }
        }
        if (Z && S.set && !S.to) freeLand(Z, C, S, g, rem, BX, BY, dt);
        else {
          const kk = S.set ? damp(0.03, dt) * (1 - smooth(0.5, 0.75, S.u)) : 1;
          S.tx += (g[0] - S.tx) * kk; S.ty += (g[1] - S.ty) * kk; S.tyaw += wrap(g[2] - S.tyaw) * kk; S.set = true;
        }
      }
      const u = S.u, e = S.g ? freeGlide(u, S.g) : ease(u), arc = Math.sin(Math.PI * u), up = Math.sin(Math.PI * (u + 0.1 * arc));
      if (S.cv) handedAt(S, ft, u); else { ft.x = lerp(S.x, S.tx, e); ft.y = lerp(S.y, S.ty, e); }
      // Carried round the other foot, the left one in front.
      if (!S.by) {
        const o = A[1 - ft.i], px = S.tx - S.x, py = S.ty - S.y, pl = hyp(px, py) || 1e-6, qx = px / pl, qy = py / pl;
        const along = ((o.x - S.x) * qx + (o.y - S.y) * qy) / pl, aside = ((o.x - S.x) * -qy + (o.y - S.y) * qx) / k;
        const fw = off(C.hipOut, 0, ft.sg), want = (-qy * fw[0] + qx * fw[1]) >= 0 ? 1 : -1;
        const way = Math.abs(aside) > 0.06 ? -Math.sign(aside) : want;
        const miss = aside * -way, bend = along > 0.05 && along < 0.95 && !S.loose && pl > 0.08 * k ? clamp(0.2 - miss, 0, 0.14) : 0;
        S.by = [-qy * way * bend * k, qx * way * bend * k];
        if (o.sw) { S.by[0] *= 0.6; S.by[1] *= 0.6; }
      }
      if (arc > 0) { const b = arc * arc; ft.x += S.by[0] * b; ft.y += S.by[1] * b; }
      ft.yaw = S.yaw + wrap(S.tyaw - S.yaw) * e;
      ft.lift = S.l * (1 - e) + S.h * lerp(0.8 * up * up + 0.2 * (1 - (1 - arc) ** 2), 0.35 * up * up + 0.5 * arc + 0.15 * Math.sqrt(Math.max(arc, 0)), S.to ? 0 : smooth(0.06, 0.1, S.h));
      if (S.g) ft.lift = lerp(ft.lift, S.l * (1 - e) + S.h * freeArc(u), S.g);
      ft.heel = lerp(S.heel, 0.1, e) + (0.3 + 0.4 * (S.g || 0)) * arc * clamp(S.h * 6, 0, 1);
      sw += ft.sg * (2 * u - 1) * arc;
      bob += arc * arc;
      if (u >= 1) { ft.sw = null; ft.lift = 0; ft.down = 0; }
      continue;
    }
    ft.down += dt;
    let heel = C.mode === "stance" ? 0 : C.mode === "after" && !th ? 0.02 : 0.1;
    if (walking && !(plant && !ft.i)) heel += (Y ? 0.45 + 0.25 * Y.g : 0.45) * smooth(0, 0.35, G[ft.i].lag / k);
    if (casting && !waits && !ft.i && th.t < 0.5) heel = 0.1 * (1 - ease(th.e * 2));
    if (casting && ft.i === 1) heel = Math.max(heel, 0.5 * ease((th.t + 0.1) / 0.2) * (1 - ease(th.t / 0.5 - 0.6)));
    ft.heel = init ? heel : ft.heel + (heel - ft.heel) * damp(0.04, dt);
    // A planted foot pivots on its ball only as far as it must.
    const d = wrap(ft.yaw - C.hip.x), lim = ft.i === 0 && th && th.t < 0.15 ? 1.5 : 1.0;
    if (Math.abs(d) > lim) {
      const toe = m.sk.sides[ft.i].toeOff[2] * k, a = off(ft.yaw, 0, toe);
      ft.yaw -= clamp(d - Math.sign(d) * lim, -7 * dt, 7 * dt);
      const b = off(ft.yaw, 0, toe); ft.x += a[0] - b[0]; ft.y += a[1] - b[1];
    }
  }
  if (dt > 0) for (const ft of A) { ft.vx = (ft.x - ft.px) / dt; ft.vy = (ft.y - ft.py) / dt; }
  C.swing += (clamp(sw * 1.5, -1, 1) - C.swing) * damp(0.05, dt);
  C.bob += (Math.min(bob, 1) - 0.5 - C.bob) * damp(0.04, dt);
}

// ---- Building the pose.
const leanQ = (l, share) => between(UP, norm([l[0] * share, 1, l[2] * share]));

function build(C, m, F, dt) {
  const { sk, frame: f } = m, o = C.pose, g = C.fk, first = !C.built;
  C.built = true;
  for (let i = 0; i < NB * 4; i++) o.q[i] = i % 4 === 3 ? 1 : 0;
  const yaw = (a) => qa(UP, wrap(a - f.face));
  const hipY = wrap(C.hipOut - f.face), tw = clamp(wrap(C.chestOut - C.hipOut), -1.25, 1.25);
  const l = toLocal({ x: 0, y: 0, face: f.face, k: 1 }, [C.lx.x, C.ly.x, 0]);
  const th = C.th && !C.th.done ? C.th : null, cast = th && th.full ? th : null, T = cast ? cast.T : th && throwBody(th.S, th.t);

  // Feet in rig space.
  const feetAt = C.feet.map((ft, i) => {
    const S = sk.sides[i], flat = toLocal(f, [ft.x, ft.y, 0]), yq = yaw(ft.yaw), fq = qm(yq, qa(LEFT, ft.heel));
    flat[1] = S.ankle + ft.lift;
    const toe = add(flat, qv(yq, S.toeOff));
    const bend = ft.sw ? (ft.sw.cast ? 0.7 * Math.sin(Math.PI * ft.sw.u) : 0.7) : 0;
    return { a: sub(toe, qv(fq, S.toeOff)), fq, tq: bend ? qm(yq, qa(LEFT, ft.heel * bend)) : yq };
  });

  // Hips and trunk.
  const pel = toLocal(f, [f.x + C.ox.x, f.y + C.oy.x, 0]);
  const pq = qm(leanQ(l, 0.4), qa(UP, hipY));
  const H0 = sk.rig.world[4], reach = sk.sides[0].leg.reach;
  let h = C.h.x, need = h;
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], ft = C.feet[i], hp = add(pel, qv(pq, get3(sk.rest, S.leg.a * 3))), a = feetAt[i].a;
    const d = hyp(a[0] - hp[0], a[2] - hp[2]), R = reach * 0.975, top = a[1] + Math.sqrt(Math.max(0.2, R * R - d * d)) - hp[1];
    const w = ft.sw ? (ft.sw.cast ? 1 - 0.7 * Math.sin(Math.PI * ft.sw.u) : clamp(1 - Math.sin(Math.PI * ft.sw.u) * 1.6, 0, 1)) : 1;
    need = Math.min(need, lerp(h, top, w));
  }
  const gw = cast ? cast.gw : 0;
  C.deep = first ? gw : C.deep + clamp(gw - C.deep, -dt / 0.4, dt / 0.2);
  const dw = C.drop ? C.drop.w : 0, drop = clamp(h - need, 0, lerp(lerp(lerp(0.07, 0.1, 1 - C.run.x), 0.14, dw), 0.16, C.deep));
  C.sink = first ? drop : C.sink + (drop - C.sink) * damp(drop > C.sink ? 0.025 : 0.06, dt);
  h = Math.max((0.83 - 0.04 * C.deep) * H0 - 0.06 * (C.underC ? 1 - C.ready.x : 0), h - C.sink);
  if (cast) h = fitHeight(C, m, cast, pel, pq, feetAt, h, dt, first);
  put3(o.p, 0, [pel[0], h, pel[2]]); put4(o.q, 4, pq);
  o.c[0] = C.feet[0].sw ? 0 : 1; o.c[1] = C.feet[1].sw ? 0 : 1;
  fkOf(sk, o, g);
  const put = (b, q) => { place(sk, o, g, b); setQ(sk, o, g, b, q); };
  put(2, qm(leanQ(l, 0.8), qa(UP, hipY + tw * fitTwist(cast, 0.3))));
  put(3, qm(leanQ(l, 1.15), qa(UP, hipY + tw * fitTwist(cast, 0.65))));
  const cq = fitChest(cast, qm(leanQ(l, 1.1), qa(UP, hipY + tw))), up4 = qa(UP, hipY + tw);
  put(4, cq);
  const hd = clamp(wrap(C.head.x - C.hipOut - tw), -1.45, 1.45);
  const hq = qm(qa(UP, hipY + tw + hd), qa(LEFT, C.nod.x));
  put(5, qs(cq, hq, 0.5)); put(6, hq);
  // Shoulders ride up a little with a raised arm.
  const lift1 = cast ? (cast.lift ?? ease((cast.u + 0.3) / 0.2) * (1 - ease((cast.u - 0.08) / 0.25))) * cast.w : th ? ease((th.t + 0.2) / 0.15) * (1 - ease((th.t - 0.08) / 0.25)) * ease(th.armE) : 0;
  if (!fitShoulders(m, cast, o, g)) {
    put4(o.q, 17 * 4, qa(FWD, (cast ? 0 : -0.12) * lift1));
    for (const b of [7, 8, 17, 18, 12, 22]) place(sk, o, g, b);
  }

  // Legs.
  const legs = [];
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], ft = C.feet[i], A = feetAt[i], hp = P(g, S.leg.a);
    let a = A.a;
    const d = sub(a, hp), n = len(d), max = reach * 0.992;
    if (n > max && !ft.sw) {
      // Too far to stand on: the foot is pulled in rather than floating.
      const r0 = hyp(d[0], d[2]) || 1;
      let q = Math.sqrt(Math.max(0, max * max - d[1] * d[1])) / r0;
      // Through a throw it is drawn in over a few frames.
      if ((cast || C.free || C.laid || (C.drop && C.drop.w > 0)) && !first) q = Math.max(q, 1 - (3 * dt) / r0);
      a = [hp[0] + d[0] * q, a[1], hp[2] + d[2] * q];
      const w0 = toWorld(f, A.a), w1 = toWorld(f, a); ft.x += w1[0] - w0[0]; ft.y += w1[1] - w0[1];
    }
    const soft = lerp(0.012, 0.006, C.watch.x);
    let k = wrap(C.hipOut + clamp(wrap(ft.yaw - C.hipOut), -1.1, 1.1) * 0.6 + S.sg * 0.12);
    // Crossed over, the trailing knee follows its foot and the leading one stays out.
    const lw = off(C.hipOut, 1, 0), P0 = C.feet[i], P1 = C.feet[1 - i], end = (F_) => (F_.sw ? [F_.sw.tx, F_.sw.ty] : [F_.x, F_.y]);
    const sep = (p, q) => (((p[0] - q[0]) * lw[0] + (p[1] - q[1]) * lw[1]) * S.sg) / f.k;
    const over = smooth(0.05, -0.2, Math.min(sep([P0.x, P0.y], [P1.x, P1.y]), (sep(end(P0), end(P1)) + sep([P0.x, P0.y], [P1.x, P1.y])) / 2));
    if (over > 0) k += (i ? -0.55 : -0.35) * over;
    if (!i && dw > 0) k += (C.drop.knee || 0) * dw * (1 - C.deep);
    // The back knee drives in toward the target.
    if (i && gw > 0) k = fitKnee(cast, k, C.part, C.feet, dt);
    else if (gw > 0) k = fitLead(cast, k);
    legs.push({ hp, a, dir: norm(sub(a, hp), [0, -1, 0]), k: wrap(k), soft });
  }
  const poleOf = (L, k) => { const p = [Math.sin(k - f.face), 0.15, Math.cos(k - f.face)]; return norm(perp(p, L.dir), p); };
  clearKnees(C, sk, legs, poleOf, dt, first);
  for (let i = 0; i < 2; i++) {
    const A = feetAt[i], L = legs[i];
    let k = wrap(L.k + C.part[i]);
    if (!first && (C.free || (C.laid && C.laid.w > 0 && !(dw > 0)))) k = C.knees[i] + clamp(wrap(k - C.knees[i]) * damp(0.025, dt), -9 * dt, 9 * dt);
    else if (!first && dw > 0 && !cast) k = C.knees[i] + clamp(wrap(k - C.knees[i]) * damp(0.03, dt), -8 * dt, 8 * dt);
    else if (!first) k = C.knees[i] + clamp(wrap(k - C.knees[i]), -12 * dt, 12 * dt);
    C.knees[i] = k;
    setLeg(sk, o, g, i, L.a, poleOf(L, k), A.fq, A.tq, L.soft);
  }
  arms(C, m, F, dt, first, cq, up4, th, T);
}

// Turns the knees apart where crossing legs would run into each other.
function clearKnees(C, sk, legs, poleOf, dt, first) {
  const at = (i, r) => { const L = legs[i], G = sk.sides[i].leg, s = solve2(L.hp, L.a, G.lu, G.ll, poleOf(L, L.k + r), L.soft); return [mix(L.hp, s.mid, 0.55), mix(L.hp, s.mid, 0.8), s.mid, mix(s.mid, s.end, 0.33), mix(s.mid, s.end, 0.66), s.end]; };
  const gapOf = (X, Y) => { let m = 1; for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) if (i < 5 || j < 5) { const a = X[i], b = Y[j], d = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2; if (d < m) m = d; } return Math.sqrt(m); };
  const need = 0.17, X0 = at(0, 0), Y0 = at(1, 0);
  let best = [0, 0];
  if (gapOf(X0, Y0) < need + 0.04 || Math.abs(C.part[0]) + Math.abs(C.part[1]) > 0.02) {
    const A = [-0.6, -0.3, 0, 0.3, 0.6, 0.9], B = [-0.9, -0.6, -0.3, 0, 0.3, 0.6];
    const XS = A.map((a) => at(0, a)), YS = B.map((b) => at(1, b));
    let cost = Infinity;
    A.forEach((a, i) => B.forEach((b, j) => {
      const c = Math.max(0, need - gapOf(XS[i], YS[j])) * 14 + (Math.abs(a) + Math.abs(b) + Math.max(0, -a) + Math.max(0, b)) * 0.2 + (Math.abs(a - C.part[0]) + Math.abs(b - C.part[1])) * 0.3;
      if (c < cost) { cost = c; best = [a, b]; }
    }));
  }
  const calm = C.free || (C.drop && C.drop.on), most = calm ? 5 : 9;
  for (let i = 0; i < 2; i++) C.part[i] = first ? best[i] : C.part[i] + clamp((best[i] - C.part[i]) * damp(calm ? 0.08 : 0.045, dt), -most * dt, most * dt);
}

function armOf(sk, g, i) {
  const S = sk.sides[i], sh = P(g, S.arm.a), p = sub(P(g, S.hand), sh);
  return { p, e: norm(perp(sub(P(g, S.arm.b), sh), norm(p)), [S.sg, -0.5, 0]), q: Q(g, S.hand) };
}
const mixArm = (a, b, w, bow) => {
  if (w <= 0) return a; if (w >= 1) return b;
  let p = mix(a.p, b.p, w);
  if (bow) p = mad(p, bow, Math.sin(Math.PI * w) ** 2 * 0.7);
  return { p, e: norm(mad(mix(a.e, b.e, w), [0, -1, 0], 0.3 * Math.sin(Math.PI * w)), b.e), q: qs(a.q, b.q, w) };
};

function arms(C, m, F, dt, first, cq, up4, th, T) {
  const { sk, frame: f } = m, o = C.pose, g = C.fk, size = C.size, ready = C.ready.x;
  const mid = mix(P(g, 8), P(g, 18), 0.5), deep = sk.chest.front - 0.22;
  const fq = qs(up4, cq, 0.5), A0 = sk.sides[0].arm, L = A0.lu + A0.ll;
  const V = (v) => qv(fq, v), G = (v) => add(mid, V(v));
  const after = C.mode === "after";

  // The hold.
  // Share of the snap gone by. The hands close on where it will arrive.
  const come = C.mode === "stance" ? 0 : after ? 9 : C.t / C.snap;
  const style = ready < 0.4 && C.underC ? "both" : ready < 0.3 ? "hands" : "pocket", show = ease(clamp(C.show.x * 1.1, 0, 1));
  C.faking = show > 0.4 && !th;
  if (first && after) stepGrip(C.grip, "pocket", 1, 1, dt, true);
  stepGrip(C.grip, after ? "pocket" : style, 1, 1, dt, first);
  const t = C.clock, held = G([-0.1 + 0.01 * Math.sin(t * 1.7), -0.01 + 0.012 * Math.sin(t * 3.1) - 0.02 * C.run.x + 0.012 * C.bob * C.run.x, 0.3 + deep]);
  let c = G(C.underC ? [0, -0.5, 0.26] : [0, -0.38, 0.36]);
  if (ready < 1) {
    // On his midline, whichever way he has begun to turn.
    const sq = 1 - smooth(0, 0.6, ready), at = toLocal(f, [f.x, f.y + (C.underC ? 0.08 : 0.4) * f.k, 0]);
    c = mix(c, [lerp(c[0], at[0], 0.8), c[1], lerp(c[2], at[2], 0.5)], sq);
  }
  c = mix(c, held, ease(ready));
  c = mix(c, G([C.fakeSide * 0.16, -0.44 + 0.06 * (1 - C.near), 0.44 + 0.1 * C.near]), show);
  const cast = th && th.full ? th : null;
  if (cast) c = mix(c, G(gatherAt(sk, deep, cast.S)), T.gather * cast.w);
  c = clearChest(sk, g, c, size);
  const poles = [V([0.55, -0.8, 0.1]), V([-0.45, -0.85, -0.1])];
  let A, sock;
  if (!after || (cast ? T.part * cast.w < 1 && T.settle <= 0 : th && th.armE < 1) || (!th && C.loose < 1)) {
    const lay = (grip, at) => {
      const r = hold(sk, o, g, grip, at, size, fq, poles, { w: 1, room: 0.4 });
      const H = [armOf(sk, g, 0), armOf(sk, g, 1)], inv = qi(H[1].q);
      // Keep the left forearm out in front of the chest.
      if (ready > 0.01) H[0].e = norm(mix(H[0].e, V([0.75, -0.65, 0.3]), 0.5 * ready));
      return { H, s: qv(inv, sub(r.c, P(g, 20))), q: qm(inv, r.q) };
    };
    const a0 = show < 1 ? lay(C.grip, c) : null, a1 = show > 0 ? lay(C.low, c) : null, lo = smooth(0.2, 1, show);
    if (a0 && a1) { A = [0, 1].map((i) => mixArm(a0.H[i], a1.H[i], lo)); sock = { s: mix(a0.s, a1.s, lo), q: qs(a0.q, a1.q, lo) }; }
    else { const a = a0 || a1; A = a.H; sock = { s: a.s, q: a.q }; }
    const open = C.underC ? 1 - smooth(0.0, 0.35, ready) : 1 - smooth(0.2, 0.7, come);
    if (open > 0) {
      for (let i = 0; i < 2; i++) {
        const S = sk.sides[i], sg = S.sg;
        const st = C.underC ? { p: V([sg * -0.19, -0.51, 0.16]), e: V([sg * 0.8, -0.3, -0.5]), q: handQ(S, V([-sg * 0.15, -0.85, 0.5]), V([0, -0.3, -1])) }
          : { p: V([sg * -0.08, -0.36, 0.28]), e: V([sg * 0.6, -0.7, -0.4]), q: handQ(S, V([-sg * 0.3, 0.2, 1]), V([-sg, 0, 0.2])) };
        A[i] = mixArm(A[i], { p: st.p, e: norm(st.e), q: st.q }, open);
      }
    }
  }

  // Loose arms while he watches.
  const slack = (i) => {
    const S = sk.sides[i], sg = S.sg, ph = t + i * 1.9, pump = C.swing * -sg * C.run.x, run = C.run.x;
    const a = Math.sin(ph * 1.9) * 0.035 + Math.sin(ph * 3.3) * 0.015;
    const p = mix([sg * 0.13, -0.84 + a * 0.6, 0.14 + a * 1.6], [sg * 0.12, -0.55 - 0.25 * (1 - run), 0.2 + 0.4 * pump], run);
    return { p: V(mul(p, L)), e: norm(V([sg * 0.4, -0.1, -1])), q: handQ(S, V([-sg * 0.1, -1, 0.35 + pump]), V([-sg, 0, -0.1])) };
  };
  if (after && !th) C.loose = Math.min(1, (first ? 1 : C.loose) + dt / 0.4); else if (!after) C.loose = 0;
  if (!A) A = [slack(0), slack(1)];
  else if (C.loose > 0) A = [0, 1].map((i) => mixArm(A[i], slack(i), ease(C.loose)));

  const S1 = sk.sides[1];
  if (cast) {
    const fit = Math.max(size, 0.6 * size + 0.12);
    const hold2 = { s: mad(mad(mul(S1.fwd, 0.31 * fit), S1.palm, 0.265 * fit), S1.thumb, 0.07 * fit), q: socketQ(norm(mad(mul(S1.fwd, 0.8), S1.palm, 0.6)), mul(S1.thumb, -1)) };
    const w = T.part * cast.w, ww = glide(w);
    if (w > 0) {
      const B = castArms(sk, g, cast, qa(UP, wrap(cast.aim - f.face)), fq, L, hold2);
      hold2.q = B[2].q;
      for (let i = 0; i < 2; i++) {
        const S = sk.sides[i], base = T.settle > 0 || !sock ? slack(i) : A[i];
        const bow = i && T.settle <= 0 ? V([-0.05, 0.03, 0.0]) : V([S.sg * 0.06, 0, 0.05]);
        A[i] = mixArm(base, B[i], w * (1 - T.settle), bow);
      }
    }
    sock = sock && ww < 1 ? { s: mix(sock.s, hold2.s, ww), q: qs(sock.q, hold2.q, ww) } : hold2;
    if (T.settle > 0) C.loose = 1;
  } else if (th) {
    const aq = qa(UP, wrap(th.aim - f.face + (th.rf ?? 0))), R = (v) => qv(aq, v);
    const w = ease(th.armE) * (1 - T.settle), fit = Math.max(size, 0.6 * size + 0.12);
    const hold2 = { s: mad(mad(mul(S1.fwd, 0.31 * fit), S1.palm, 0.265 * fit), S1.thumb, 0.07 * fit), q: socketQ(norm(mad(mul(S1.fwd, 0.8), S1.palm, 0.6)), mul(S1.thumb, -1)) };
    for (let i = 0; i < 2; i++) {
      const K = throwArm(th.S, i, th.t, th.off ?? T.off), S = sk.sides[i];
      let p = K.p;

      // Drawn slowly in while the finish is held.
      const linger = ease((th.t - 0.25) / 0.8) * 0.08; p = [p[0], p[1] - linger, p[2] * (1 - linger)];
      const e = i ? R(K.e) : mad(mul(R(K.e), 0.4), qv(up4, [0.45, -0.9, -0.1]), 1); // the guide elbow stays down
      let at = R(mul(p, L));
      if (i && T.u > 0.05) {
        // The finish is carried across in front of his body to the far hip,
        // however far the chest has come round.
        const x = ease((T.u - 0.06) / 0.24), lo = ease((T.u - 0.1) / 0.18), c = clamp(th.S.loft, 0, 1);
        const half = sk.shoulder[0] / L;
        const fin = [half + lerp(0.2, 0.16, c), lerp(0.25, lerp(-0.78, -0.55, c), lo) - linger, lerp(0.8, lerp(0.45, 0.72, c), lo)];
        if (th.S.name === "rushed") fin[0] -= 0.08;
        at = mix(at, V(mul(fin, L)), x);
      }
      if (!i && T.u > 0) at = mix(at, V(mul([0.1, -0.66 - linger, 0.08], L)), ease(T.u / 0.2)); // tucked at his side
      const B = { p: at, e: norm(e), q: handQ(S, R(K.f), R(K.n)) };
      const base = T.settle > 0 || !sock ? slack(i) : A[i];
      const bow = i && T.settle <= 0 ? V([-0.18, 0.04, 0.04]) : V([S.sg * 0.06, 0, 0.05]);
      A[i] = mixArm(base, B, w, bow);
    }
    const ww = glide(th.armE);
    sock = sock && ww < 1 ? { s: mix(sock.s, hold2.s, ww), q: qs(sock.q, hold2.q, ww) } : hold2;
    if (T.settle > 0) C.loose = 1;
  }
  if (!sock) sock = C.sock;

  // Carry over whatever a break in the plan would jump.
  const inv4 = qi(up4);
  if (C.jump) { C.jumpH = C.jumpT; C.jumpT = 0; C.jumpAt = 0; }
  let kept = 0, drift = 0;
  if (C.jumpH) {
    C.jumpAt += dt; const x = Math.min(1, C.jumpAt / C.jumpH); kept = 1 - ease(x); drift = C.jumpAt * (1 - x) * (1 - x);
    if (kept <= 0) { C.jumpH = 0; for (const M of C.arms) if (M) M.dp = null; }
  }
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], sh = P(g, S.arm.a), M = C.arms[i];
    let p = qv(inv4, A[i].p), e = qv(inv4, A[i].e), q = qm(inv4, A[i].q);
    if (M && C.jump) { M.dp = sub(M.p, p); M.de = sub(M.e, e); M.dq = qm(M.q, qi(q)); M.dv = M.v || [0, 0, 0]; }
    if (M && M.dp && C.jumpH) { p = mad(mad(p, M.dp, kept), M.dv, drift); e = norm(mad(e, M.de, kept), e); q = qm(qs(ID, M.dq, kept), q); }
    else if (M && M.dp) {
      const k = 1 - damp(0.06, dt); M.dp = mul(M.dp, k); M.de = mul(M.de, k); M.dq = qs(ID, M.dq, k);
      p = add(p, M.dp); e = norm(add(e, M.de), e); q = qm(M.dq, q);
    }
    const n = norm(p, [0, -1, 0]);
    e = norm(perp(e, n), norm(perp([S.sg * 0.5, -0.5, -0.7], n)));
    if (M) e = norm(perp(within(norm(perp(M.e, n), e), e, 22 * dt), n), e);
    C.arms[i] = { p, e, q, dp: M && M.dp, de: M && M.de, dq: M && M.dq, dv: M && M.dv, v: cast && M && dt > 0 ? mul(sub(p, M.p), 1 / dt) : null };
    const hq = qm(up4, q);
    const curl = lerp(C.underC ? 0.2 : -0.05, i || C.loose < 0.5 ? -0.06 : 0.35, ready) + (after ? 0.3 * ease(th ? (th.t - 0.3) / 0.5 : 1) : 0);
    const sol = setArm(sk, o, g, i, add(sh, qv(up4, p)), qv(up4, e), { hand: hq, curl, soft: 0.012 });
    const fw = qv(hq, S.fwd), bent = within(norm(sub(sol.end, sol.mid)), fw, 1.4);
    if (bent !== fw) { setQ(sk, o, g, S.hand, qm(between(fw, bent), hq)); place(sk, o, g, S.fingers); }
  }
  C.jump = false; C.sock = sock;
  put3(o.s, 0, sock.s); put4(o.q, 108, sock.q);
  fkOf(sk, o, g);
}

// The hands and ball he shows after contact has been mixed in. `below`
// closes them as the other sources would.
export function holdQb(C, m, dt, size, below) {
  C.size = size;
  const { sk, pose, fk, grip, intent: I } = m, own = m.owned * (m.mask ? m.mask[18] : 1), w = C.w * (1 - own);
  if (w <= 0) return below();
  const s = get3(pose.s, 0), q = get4(pose.q, 108), th = C.th;
  let swing = I.ball.on;
  // Closed by seven tenths of the snap, so the ball has a settled socket to fly to.
  const early = C.want && C.mode !== "stance" && C.mode !== "after" && C.t < C.snap + 0.05;
  if (early && C.t > Math.min(C.snap * 0.55, C.snap * 0.7 - 0.07)) swing = 1;
  const style = !C.want ? I.ball.style : C.faking ? "belly" : C.grip.style;
  if (w >= 1) {
    stepGrip(grip, swing ? style : "", swing, th && !(th.full && th.T.part * th.w < 0.3) ? 0 : 1, dt, m.cut || !!C.took);
    if (early && swing && grip.on < 1) grip.on = Math.max(grip.on, clamp((C.t / C.snap - 0.4) / 0.28, 0, 1));
    if (grip.on <= 0) { put3(pose.s, 0, sk.socket); put4(pose.q, 108, ID); }
  } else {
    const ids = [8, 9, 10, 11, 16, 18, 19, 20, 21, 26], keep = ids.map((b) => pose.q.slice(b * 4, b * 4 + 4));
    const mine = I.down || own > 0 ? null : readArms(sk, pose, fk);
    below();
    const two = grip.on > 0;
    if (mine) {
      const theirs = readArms(sk, pose, fk);
      ids.forEach((b, j) => pose.q.set(qs(get4(pose.q, b * 4), keep[j], w), b * 4));
      fkOf(sk, pose, fk);
      // m.base already holds the mix; this adds what the hold beneath did.
      mixArms(sk, pose, fk, theirs, mine, w);
      if (!two) { put3(pose.s, 0, sk.socket); put4(pose.q, 108, ID); }
      return;
    }
    ids.forEach((b, j) => pose.q.set(qs(get4(pose.q, b * 4), keep[j], w), b * 4));
    put3(pose.s, 0, two ? mix(get3(pose.s, 0), s, w) : sk.socket); put4(pose.q, 108, two ? qs(get4(pose.q, 108), q, w) : ID);
  }
  fkOf(sk, pose, fk);
}
