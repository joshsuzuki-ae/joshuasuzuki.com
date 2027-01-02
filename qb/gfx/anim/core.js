// The animation layer without any drawing: from one driven frame to a pose
// per player. Each pose mixes the retargeted Gameday figure (bridge.js) and
// blend-space locomotion, then takes whatever the contact slot returns, and
// last closes the hands on the ball.
import { createAnimator, FLAG } from "./locomotion/animator.js";
import { readGait } from "./locomotion/gait-read.js";
import { UPPER, rotateGlobal, forwardBone } from "./locomotion/rig.js";
import { clamp, wrap, damp, qnlerp, qaxis } from "./locomotion/math.js";
import { socketQ, NB, restFrom, createSkeleton, measure, makeFK, newPose, copy, fkOf, P, Q, at, setQ, setArm, setLeg, rebase, toWorld, dirWorld, toLocal, blend } from "./skeleton.js";
import { within, add, sub, mul, mad, len, mix, norm, perp, put3, put4, get4, ID, qi, qm, qv, qa, qs, UP, LEFT, FWD } from "./vec.js";
import { ballInHands } from "../../js/gameday/rig.js";
import { createDriver } from "./driver.js";
import { holdFall } from "../camera/hold-fall.js";
import { bridge, oldBody, createBridgeMemo } from "./bridge.js";
import { createGrip, stepGrip, weight, clearChest, hold, setSocket } from "./grip.js";
import { EYES_BODY, EYES_BALL, heldLength, eyesLength } from "../football/ball-size.js";
import { createIntent, readIntent } from "./intent.js";
import { fitLibrary } from "./fit.js";
import { routeBreak, createBreakHint } from "./route.js";
import { createSoften, soften } from "./soften.js";
import { seatChest, settleHips } from "./twist.js";
import { createDrawnGuard, createSeat } from "./guard.js";
import { aroundEye } from "./solid-drawn.js";
import { carry, createCarry } from "./lanes.js";
import { createReach, stepReach, applyReach, bringDown, sourceFrame } from "./reach.js";
import { fitThrow, createThrow, stepThrow, applyThrow } from "./throw.js";
import { contactBlend, resetContactBlend } from "./contact-blend.js";
import { createQb, stepQb, applyQb, holdQb } from "./qb.js";
import { createLayers } from "./layers/index.js";
import { createAftermath } from "./aftermath.js";
import { createHandover } from "../camera/handover-ease.js";
import { hypot2 } from "../../js/gameday/hypot.js";
import { report, tookOf, rebaseFrom, copyFrame, splay, leftOf, easeHands, toldOf, keepArm, mixArm } from "./report.js";

export const BUILDS = { quarterback: 1.01, receiver: 0.98, lineman: 1.05 };
export const buildFor = (pos) => (pos === "QB" ? "quarterback" : pos === "OL" || pos === "DL" || pos === "EDGE" ? "lineman" : "receiver");

// How long a change between locomotion and the bridge takes, in seconds.
const FADE = { in: 0.3, out: 0.2, throw: 0.12, load: 0.14, down: 0.22, contact: 0.24, over: 0.16, reach: 0.2 };
// Where a ball carried on the run sits from spine_03 (rig space at chest
// depth 0.22).
const CARRY = [-0.2, 0.13, 0.27];
// The body hangs this far back and down from the first-person eye.
// `size` and `ball` scale that body and the ball it holds; what a caller
// leaves out keeps these. By default the ball keeps its true size beside
// the body.
export const EYES = { dx: 0, dy: -0.02, dz: -0.04, size: EYES_BODY, ball: EYES_BALL };

// Share of the upper-body weight each bone takes.
const TOP = Float32Array.from(UPPER); TOP[3] = 0.75; TOP[2] = 0.45; TOP[4] = 1;
const RIGHT = new Float32Array(NB); for (const i of [17, 18, 19, 20, 21, 26]) RIGHT[i] = 1;
const LEGS = [13, 14, 23, 24];
const SPLAY = [[8, 1], [18, -1], [12, 0.45], [14, -0.45], [22, -0.45], [24, 0.45]];

const seedOf = (id) => { let h = 7; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return (h % 9973) + 1; };
const GHOST = 0.25; // seconds to leave a pose the contact slot dropped
const OVERLAID = new Set(["anticipate", "help", "chip"]); // contact laid over a pose
const ease = (t) => t * t * (3 - 2 * t);
const DOWN = [0, -1, 0], SHARES = [[2, 0.4], [3, 0.6], [4, 1]];
const uprightOf = (_, n) => (n === "load" || n === "release" || n === "pocket" ? 1 : 0), eyesOf = (_, n) => (n === "eyes" ? 1 : 0), pocketOf = (_, n) => (n === "pocket" ? 1 : 0);
const pinArm = { palm: true, hand: null };

// models: { quarterback, receiver, lineman }, each a parsed model
// ({ bones, prims?, extras? }), optionally with `scale` and `calibration`.
export function describeBuilds(models, lib = null) {
  const first = models.receiver || Object.values(models).find(Boolean);
  const builds = {}, fitted = [];
  for (const name of new Set([...Object.keys(BUILDS), ...Object.keys(models)])) {
    const m = models[name] || first, ex = models[name] ? m.extras || {} : {};
    const cal = measure(m);
    for (const [k, v] of Object.entries(m.calibration || {})) cal[k] = { ...cal[k], ...v };
    const sk = createSkeleton(restFrom(m.bones), cal);
    let same = fitted.find((f) => f.rest.every((v, i) => v === sk.rest[i]));
    if (!same) fitted.push((same = { rest: sk.rest, lib: lib && fitLibrary(lib, sk) }));
    builds[name] = { name, sk, lib: same.lib, scale: m.scale || ex.scale || BUILDS[name] || 1, splay: ex.splay || 0 };
  }
  return builds;
}

// opts.builds from describeBuilds(); opts.locomotion=false keeps everyone
// on the bridge; opts.contact fills the contact slot (see contact.js);
// opts.buildOf(player) may pick another build; opts.passer=false keeps the
// game's throw, or another baked clip (tools/bake-throw.mjs) replaces this one;
// opts.soft=false leaves fades undamped; opts.clear=false lets bystanders
// stand where the game has them after the whistle; opts.layers=false turns
// off the motion layers (layers/index.js).
export function createCore({ clips, theme, builds, locomotion = true, contact = null, buildOf = (p) => buildFor(p.pos), eyes = EYES, loco = {}, passer = true, soft = true, clear = true, layers = true }) {
  const inside = eyes.size ?? EYES.size, inBall = eyes.ball ?? EYES.ball;
  const passes = new Map();
  const passFor = (sk) => { if (!passes.has(sk)) passes.set(sk, fitThrow(sk, passer === true ? undefined : passer)); return createThrow(sk, passes.get(sk)); };
  const driver = createDriver(clips, theme, clear);
  const men = new Map(), info = new Map();
  const tmp = makeFK();
  const F = { play: null, ctx: null, holder: null, dt: 0, cut: false, made: driver.captured.made, down: driver.captured.down };
  let slot = contact || null, list = [], tick = 0, broke = null;
  // `field` is the state a play was shown live on; `again` a copy of it
  // that shows its aftermath over.
  let field = null, again = null, watcher = null;
  const ground = new Map();
  const keepOut = aroundEye(createDrawnGuard()), seat = createSeat();
  let guardT = 0;
  const over = createLayers(locomotion ? layers : false, { builds, theme, eyes: { ...EYES, ...eyes } }), hooks = over.on;
  let lens = null, pace = null;
  Object.assign(F, { frame: null, tape: null, rewound: false, shift: 0, items: [], eye: null, lens: null, windup: null, contact: null,
    // A player posed this frame, or null.
    man: (id) => { const m = men.get(id); return m && m.tick === tick ? m : null; },
    // A player as last posed, this frame or the one before, or null.
    last: (id) => { const m = men.get(id); return m && m.tick >= tick - 1 ? m : null; } });

  function make(it, k, b) {
    const sk = b.sk, seed = seedOf(it.p.id);
    const m = {
      id: it.p.id, build: b.name, sk, splay: b.splay, seed, it, intent: createIntent(),
      frame: { x: it.x, y: it.y, face: 0, k }, before: { x: 0, y: 0, face: 0, k },
      pose: newPose(sk), fk: makeFK(), base: newPose(sk), src: newPose(sk), run: newPose(sk), prev: newPose(sk),
      runFk: makeFK(), srcFk: makeFK(),
      anim: locomotion && b.lib ? createAnimator(b.lib, { ...loco, scale: k, seed }) : null,
      inp: { x: 0, y: 0, vx: 0, vy: 0, face: 0, flags: 0, match: null, sink: 0, route: null, gait: undefined, steer: undefined }, bend: createBreakHint(),
      about: [0, 0], grab: [0, 0, 0], elbow: null, sim: [it.p.x, it.p.y], simBefore: [it.p.x, it.p.y],
      knees: [null, null], shift: [0, 0, 0], dt: 0, lean: [0, 0, 0], near: [0, 0, 0], room: { room: 0.45 }, memo: createBridgeMemo(), grip: createGrip(), key: new Float32Array(12),
      soft: createSoften(), legs: 0, top: 0, arm: 0, look: 0, chest: 0, bow: 0, fade: FADE.out, warm: false,
      owned: 0, mix: 0, give: 1, over: false, took: null, leaving: 0, other: newPose(sk), left: {}, far: false, keeps: false, mask: null, tick: -1, fresh: true, cut: true, eyes: false, dressed: false, wL: 0, wT: 0, old: null,
      // Filled in later by core and the layers. Declaring them here keeps
      // every player the same shape; undefined reads as a missing field.
      low: undefined, size: undefined, held: undefined, offX: undefined, offZ: undefined, twist: undefined, hipTurn: undefined, leftAt: undefined, leftW: undefined,
      pace: undefined, reach: undefined, qb: undefined, pass: undefined, carry: undefined, heldWay: undefined,
      react: undefined, trench: undefined, coverage: undefined, catcher: undefined, runner: undefined, pursuit: undefined, calm: undefined, release: undefined, runblock: undefined, exch: undefined,
    };
    if (passer === true && locomotion) m.qbLib = b.lib;
    m.lib = b.lib; m.layer = "";
    men.set(m.id, m);
    return m;
  }

  // ---- Locomotion and the extra turns the game asks of it.
  function runLoco(m, dt, from) {
    const a = m.anim, I = m.intent, inp = m.inp, sk = m.sk;
    inp.x = I.x; inp.y = I.y; inp.vx = I.vx; inp.vy = I.vy; inp.face = I.face; inp.match = null;
    inp.route = I.legs && !m.it.v ? routeBreak(m.bend, m.it.p, F.play, F.ctx.replay) : null;
    inp.flags = I.ball.on ? FLAG.BALL : 0;
    const sink = I.kind === "rush" ? 0.07 : 0;
    inp.sink = a.started && m.dressed ? inp.sink + (sink - inp.sink) * damp(0.12, dt) : sink;
    if (!a.started && from) {
      // Pick the stride up where the legs already are.
      fkOf(sk, from, tmp);
      LEGS.forEach((b, i) => put3(m.key, i * 3, sub(P(tmp, b), P(tmp, 1))));
      inp.match = m.key;
    }
    readGait(m, inp, F);
    if (hooks.loco.length) over.call("loco", m, inp, F, dt);
    if (m.carry) { inp.x -= m.carry[0]; inp.y -= m.carry[1]; }
    a.scale = m.frame.k;
    // Leaving for the bridge, the body turns round to meet it.
    if (!I.legs && a.started) a.face.x += wrap(I.face - a.face.x) * damp(0.06, dt);
    const n = Math.max(1, Math.ceil(dt / 0.05 - 1e-6));
    if (n === 1 || !a.started) a.update(inp, dt);
    else {
      // The runtime steps at most 1/20 s.
      const cx = m.carry ? m.carry[0] : 0, cy = m.carry ? m.carry[1] : 0;
      for (let i = n - 1; i >= 0; i--) { inp.x = I.x - cx - (I.vx * dt * i) / n; inp.y = I.y - cy - (I.vy * dt * i) / n; a.update(inp, dt / n); }
    }
    copy(m.run, a.pose);
    m.run.q[108] = m.run.q[109] = m.run.q[110] = 0; m.run.q[111] = 1;
    put3(m.run.s, 0, sk.socket);
    rebaseFrom(m.run, a.x + (m.carry ? m.carry[0] : 0), a.y + (m.carry ? m.carry[1] : 0), a.heading, a.scale, m.frame);
    dress(m, dt);
    if (hooks.run.length) over.call("run", m, F, dt);
  }

  const R = new Float64Array(4);
  function turn(m, b, ax, ang) {
    if (Math.abs(ang) < 1e-4) return;
    qaxis(R, 0, ax[0], ax[1], ax[2], ang); rotateGlobal(m.run, m.runFk, b, R);
    forwardBone(m.sk.rig, m.run.q, m.runFk, b);
  }
  function dress(m, dt) {
    const I = m.intent, q = m.run.q, snap = m.fresh || !m.dressed;
    const k = snap ? 1 : damp(0.05, dt), kb = snap ? 1 : damp(0.14, dt);
    m.dressed = true;
    m.chest += (I.chest - m.chest) * k; m.look += (clamp(I.look, -1.3, 1.3) - m.look) * k; m.bow += (I.bow - m.bow) * kb;
    if (m.splay) for (let i = 0; i < SPLAY.length; i++) { const b = SPLAY[i][0]; if (!(b === 18 && I.ball.on)) splay(q, b, m.splay * SPLAY[i][1]); }
    if (Math.abs(m.chest) + Math.abs(m.look) + m.bow > 2e-3) {
      const fk = fkOf(m.sk, m.run, m.runFk);
      for (let b = 2; b <= 6; b++) {
        forwardBone(m.sk.rig, q, fk, b);
        if (b <= 4) turn(m, b, UP, m.chest * 0.3334);
        else turn(m, b, UP, m.look * (b === 5 ? 0.4 : 0.6));
        if (m.bow > 1e-3 && b >= 3) turn(m, b, leftOf(fk, b), m.bow * (b <= 4 ? 0.075 : 0.22));
      }
    }
    fkOf(m.sk, m.run, m.runFk);
  }

  // ---- Mixing the two sources.
  function mixSources(m, wLegs, wTop, wArm) {
    const { sk, base: o, src: s, run: r } = m;
    for (let i = 1; i < NB; i++) {
      const t = TOP[i] ? wLegs + (wTop - wLegs) * TOP[i] : wLegs, w = RIGHT[i] ? t * (1 - wArm) : t, j = i * 4;
      if (w >= 1) for (let c = j; c < j + 4; c++) o.q[c] = r.q[c];
      else qnlerp(o.q, j, s.q, j, r.q, j, w);
    }
    for (let c = 0; c < 3; c++) { o.p[c] = s.p[c] + (r.p[c] - s.p[c]) * wLegs; o.s[c] = sk.socket[c]; }
    for (let c = 0; c < 2; c++) o.c[c] = s.c[c] + (r.c[c] - s.c[c]) * wLegs;
    fkOf(sk, o, m.fk);
    const other = m.it.p !== F.play.qb;
    if (other && wTop < wLegs - 1e-3) seatChest(m, qs(Q(m.srcFk, 4), Q(m.runFk, 4), wTop), Math.min(1, (wLegs - wTop) / 0.2));
    else if (wTop < wLegs - 1e-3) {
      // The chest keeps facing as the bridge has it, whatever the hips do.
      const q4 = qs(Q(m.srcFk, 4), Q(m.runFk, 4), wTop), d = qm(q4, qi(Q(m.fk, 4)));
      for (const [b, sh] of SHARES) {
        setQ(sk, o, m.fk, b, qm(qs(ID, d, sh), Q(m.fk, b)));
        for (let c = b; c <= 4; c++) forwardBone(sk.rig, o.q, m.fk, c);
      }
      fkOf(sk, o, m.fk);
    }
    if (wLegs > 0 && wLegs < 1) {
      // Feet travel straight between the two, lifted a little on the way.
      const lift = Math.sin(Math.PI * wLegs);
      for (let i = 0; i < 2; i++) {
        const S = sk.sides[i], A = P(m.srcFk, S.foot), C = P(m.runFk, S.foot), t = mix(A, C, wLegs);
        const far = hypot2(A[0] - C[0], A[2] - C[2]);
        t[1] = Math.max(t[1] + Math.min(0.1, far * 0.35) * lift, S.ankle * 0.75);
        // The knee aims between the two knees and turns no faster than a
        // knee can, should the two disagree.
        const n = norm(sub(t, P(m.fk, S.leg.a)), DOWN);
        const aim = (k) => mad(perp(sub(k, P(m.fk, S.leg.a)), n), norm(perp(norm(qv(Q(m.fk, S.leg.a), FWD)), n), FWD), 0.03);
        let pole = aim(mix(P(m.srcFk, S.leg.b), P(m.runFk, S.leg.b), wLegs));
        const last = m.knees[i] ? norm(perp(m.knees[i], n), norm(pole)) : null;
        pole = norm(pole, FWD);
        if (last && wLegs > 0.04 && wLegs < 0.96) pole = norm(within(last, pole, 14 * m.dt), pole);
        m.knees[i] = pole;
        setLeg(sk, o, m.fk, i, t, pole, qs(Q(m.srcFk, S.foot), Q(m.runFk, S.foot), wLegs), qs(Q(m.srcFk, S.toe), Q(m.runFk, S.toe), wLegs), 0.015);
      }
    }
    if (other) settleHips(m, wTop < wLegs - 1e-3);
  }

  // Carries the right hand round the outside of the shoulder between the
  // two sources. Blending joint turns instead can swing it through the
  // body or flip halfway when the arm is overhead.
  function raiseArm(m, w) {
    const { sk, base, fk } = m, S = sk.sides[1], sh = P(fk, S.arm.a);
    const a = sub(P(m.runFk, S.hand), P(m.runFk, S.arm.a)), b = sub(P(m.srcFk, S.hand), P(m.srcFk, S.arm.a));
    const bow = Math.min(1, len(sub(a, b)) / (S.arm.lu + S.arm.ll)) * Math.sin(Math.PI * w);
    const t = mad(add(sh, mix(a, b, w)), [-0.2, 0, 0.22], bow), n = norm(sub(t, sh), DOWN);
    const out = [-0.7, -0.5, -0.3];
    const pa = norm(mad(perp(poleOf(m, m.runFk, 1), n), perp(out, n), 0.1)), pb = norm(mad(perp(poleOf(m, m.srcFk, 1), n), perp(out, n), 0.1));
    let pole = norm(perp(mad(mad(mul(pa, 1 - w), pb, w), out, 0.5 * bow), n), pa);
    if (m.elbow && w > 0.08 && w < 0.92) pole = norm(perp(within(norm(perp(m.elbow, n), pole), pole, 16 * m.dt), n), pole);
    m.elbow = pole;
    keepArm(base.q, S);
    setArm(sk, base, fk, 1, t, pole, { hand: qs(Q(m.runFk, S.hand), Q(m.srcFk, S.hand), w) });
    // Meet the pure poses exactly at either end.
    const k = Math.min(1, w / 0.2, (1 - w) / 0.2);
    mixArm(base.q, k);
    fkOf(sk, base, fk);
  }

  function poleOf(m, fk, i) {
    const S = m.sk.sides[i], sh = P(fk, S.arm.a), n = norm(sub(P(fk, S.hand), sh), DOWN);
    return mad(perp(sub(P(fk, S.arm.b), sh), n), qv(Q(fk, 4), [S.sg * 0.5, -0.7, -0.5]), 0.12);
  }

  // In first person the game carries the ball far out in front. The body
  // leans after it, and rises with a raised camera, so the hands get there.
  function reachIn(m, old, J, dt, cut) {
    const I = m.intent, A = m.sk.sides[0].arm, L = ((A.lu + A.ll) * m.frame.k) / inside;
    // A smaller body keeps its shorter arms the same share of their reach
    // from the hands.
    let near = [0, 0, 0];
    if (inside !== 1) {
      const d = sub(mix(J.arms[0].hand, J.arms[1].hand, 0.5), old.sh), n = len(d);
      near = mul(d, Math.min(1, (L + 0.1) / (n || 1)) * (1 - inside));
      // Never up into the eye.
      near[2] = Math.min(near[2], 0.6 * Math.max(0, old.eye[2] - old.sh[2]) * (1 - inside));
    }
    m.near = cut ? near : mix(m.near, near, damp(0.06, dt));
    let want = [0, 0, 0];
    if (I.ball.style === "eyes") {
      const d = sub(ballInHands(J, { tuck: 1 }), old.sh), up = clamp(F.ctx.eyesUp || 0, 0, 0.25);
      want = toLocalDir(m.frame, mul(norm(d), clamp(len(d) - L * 1.02, Math.min(up, len(d)), up + 0.22)));
    } else if (I.ball.on) want = m.lean;
    const k = cut ? 1 : damp(0.06, dt);
    m.lean = mix(m.lean, want, k);
    const o = dirWorld(m.frame, m.lean), z = m.frame.k / inside;
    return [old.sh[0] + o[0] * z + m.near[0], old.sh[1] + o[1] * z + m.near[1], old.sh[2] + o[2] * z + m.near[2]];
  }
  const toLocalDir = (f, v) => toLocal({ x: 0, y: 0, face: f.face, k: f.k }, v);

  function step(m, it, dt, cut, old) {
    const I = readIntent(m.intent, it, F), sk = m.sk;
    m.it = it;
    const rel = it.J.release, lim = 1.5 * Math.max(1, F.scale);
    let jump = !m.fresh && hypot2(I.x - m.frame.x, I.y - m.frame.y) > lim;
    // Getting up moves the root under the body on purpose.
    if (jump && rel && hypot2(I.x - rel[0] - m.frame.x, I.y - rel[1] - m.frame.y) <= lim) jump = false;
    cut = cut || m.fresh || I.eyes !== m.eyes;
    if (jump) cut = true;
    m.eyes = I.eyes;
    copyFrame(m.before, m.frame);
    copy(m.prev, m.pose);
    // What carries over leaves out the move off the eye camera.
    if (m.offX || m.offZ) { m.prev.p[0] -= m.offX; m.prev.p[2] -= m.offZ; m.offX = m.offZ = 0; }
    if (m.anim && it.p.side === "D" && !I.eyes) stepReach((m.reach ||= createReach()), m, F, heldLength(F.ballK, F.scale) / m.frame.k, dt, cut);
    m.layer = ""; I.fade = 0;
    if (hooks.intent.length) over.call("intent", m, F, dt, cut);
    m.frame.x = I.x; m.frame.y = I.y; m.frame.face = I.face;
    m.cut = cut; m.dt = dt;
    if (passer === true && locomotion && it.p === F.play.qb) { if (!m.qb) { m.qb = createQb(m, m.qbLib); m.pass = m.qb.pass; } stepQb(m.qb, m, F, dt, cut); }
    else if (m.qb) { if (m.qb.on) stepQb(m.qb, m, F, dt, cut, true); m.pass = m.qb.pass; }
    else if (passer && it.p === F.play.qb) {
      const T = (m.pass ||= passFor(sk)), was = T.on;
      stepThrow(T, m, F, dt, cut);
      if (T.on && (!was || cut)) { T.style = cut || !m.grip.on ? "load" : m.grip.style; T.both = cut || !m.grip.on ? 0 : m.grip.tuck; }
    } else if (m.pass) { m.pass.on = false; m.pass.w = 0; }
    if (cut) m.knees[0] = m.knees[1] = null;
    // Where the simulation has him, now and a frame ago.
    m.simBefore[0] = cut ? it.p.x : m.sim[0]; m.simBefore[1] = cut ? it.p.y : m.sim[1]; m.sim[0] = it.p.x; m.sim[1] = it.p.y;
    // Getting up moves his root under him at once. The figure stays scaled
    // about the old spot and eases over, so the body does not shift.
    if (cut) { m.about[0] = m.about[1] = 0; m.elbow = null; }
    else {
      if (it.J.release) { m.about[0] -= it.J.release[0]; m.about[1] -= it.J.release[1]; }
      const a = 1 - damp(0.25, dt); m.about[0] *= a; m.about[1] *= a;
    }

    easeHands(m.memo, I.hands, cut || (m.legs === 1 && m.top === 1 && m.arm === 0 && !I.over && I.legs), dt);

    // Weights.
    const wantL = m.anim && I.legs ? 1 : 0, wantT = wantL && I.over !== "upper" ? 1 : 0, wantA = wantL && I.over === "right" ? 1 : 0;
    if (cut) { m.legs = wantL; m.top = wantT; m.arm = wantA; if (m.anim) { m.anim.reseed(m.seed); m.dressed = false; } }
    else {
      if (!wantL) m.fade = I.fade || FADE[I.why] || FADE.out;
      m.top = wantT ? Math.min(1, m.top + dt / (I.fade || FADE.in)) : Math.max(0, m.top - dt / (wantL ? I.fade || FADE.over : m.fade));
      m.legs = wantL ? Math.min(1, m.legs + dt / (I.fade || FADE.in)) : Math.max(0, m.legs - dt / m.fade);
      m.arm = clamp(m.arm + ((wantA ? 1 : -1) * dt) / FADE.reach, 0, 1);
    }
    m.top = Math.min(m.top, m.legs);
    m.low = cut ? +I.down : clamp(m.low + ((I.down ? 1 : -1) * dt) / 0.2, 0, 1);
    const wL = ease(m.legs), wT = ease(m.top), wA = ease(m.arm);
    m.wL = wL; m.wT = wT;

    let B0 = null;
    const veiled = pace !== null && m.pace && pace.veils(m, wL, cut, dt, soft && !I.eyes);
    if (!veiled && (wL < 1 || wT < 1 || wA > 0)) {
      B0 = bridge(sk, m.src, it.J, sourceFrame(m), m.memo, old ? { about: [I.x + m.about[0], I.y + m.about[1]], down: m.low, leanOnly: it.p !== F.play.qb, eyes: { sh: reachIn(m, old, it.J, dt, cut), ...eyes } } : toldOf(I.x + m.about[0], I.y + m.about[1], m.low, it.p !== F.play.qb));
      m.srcFk.gq.set(B0.fk.gq); m.srcFk.gp.set(B0.fk.gp);
      if (hooks.src.length) over.call("src", m, F, dt, B0);
    }
    if (m.anim) {
      // Locomotion runs on as if a detour round the eye camera were not there.
      if (it.lane || m.carry) carry((m.carry ||= createCarry()), it.lane, cut || !m.anim.started);
      // Kept ready through a stance so the start leaves from it.
      if (!wantL && wL > 0 && I.down && m.anim.started && m.dressed) {
        // Cut down mid-stride: he falls from the stride he was in.
        rebaseFrom(m.run, m.frame.x, m.frame.y, m.before.face, m.frame.k, m.frame);
        fkOf(sk, m.run, m.runFk);
      } else if (wL > 0 || wantL) {
        const t = pace !== null && m.pace ? pace.loco(m, dt, cut) : dt;
        if (t >= 0) runLoco(m, t, cut ? null : m.prev);
      }
      else if (I.stance && !I.eyes && I.speed < 0.5) {
        if (!m.warm) m.anim.reseed(m.seed);
        const a = m.anim, inp = m.inp;
        inp.x = I.x - (m.carry ? m.carry[0] : 0); inp.y = I.y - (m.carry ? m.carry[1] : 0); inp.vx = 0; inp.vy = 0; inp.face = I.face; inp.match = null; inp.sink = 0; inp.route = null; inp.flags = I.stance === "three" || I.stance === "two" ? FLAG.STANCE_LOW : FLAG.STANCE_WR;
        a.scale = m.frame.k; a.update(inp, dt);
        m.dressed = false;
        m.warm = true;
      } else if (m.anim.started) { m.anim.reseed(m.seed); m.warm = m.dressed = false; }
      if (wL > 0 || wantL) m.warm = false;
    }
    if (veiled) { /* the stance covers all of him */ }
    else if (!B0) { copy(m.base, m.run); m.fk.gq.set(m.runFk.gq); m.fk.gp.set(m.runFk.gp); }
    else if (wL <= 0) { copy(m.base, m.src); m.fk.gq.set(m.srcFk.gq); m.fk.gp.set(m.srcFk.gp); }
    else {
      mixSources(m, wL, wT, wA);
      if (wA > 0 && wA < 1) raiseArm(m, wA);
      // Hands reaching for the ball go where the bridge has them.
      if (wT < 1) for (let i = 0; i < 2; i++) {
        const w = (1 - wT) * m.memo.pin;
        if (w < 0.01) continue;
        const S = sk.sides[i];
        keepArm(m.base.q, S);
        pinArm.hand = Q(m.srcFk, S.hand);
        setArm(sk, m.base, m.fk, i, B0.targets[i], B0.poles[i], pinArm);
        mixArm(m.base.q, w);
        fkOf(sk, m.base, m.fk);
      }
    }
    if (!(wL > 0 && wL < 1)) m.knees[0] = m.knees[1] = null;
    if (!(wA > 0 && wA < 1)) m.elbow = null;
    // Hands closing on the ball keep up with it.
    if (soft && !I.eyes && !veiled) soften(m.soft, m, (wL > 0 && wL < 1) || (wT > 0 && wT < 1) || (wA > 0 && wA < 1), m.memo.world, dt, pace !== null && !!m.pace && m.pace.long, pace !== null && m.pace ? m.pace.most : 0.06);
    if (m.qb) applyQb(m.qb, m, F, dt);
    else if (m.pass && m.pass.on) applyThrow(m.pass, m, dt);
    if (m.reach && m.reach.w > 0) applyReach(m.reach, m, dt);
    if (hooks.base.length) over.call("base", m, F, dt);
    m.fresh = false; m.tick = tick;
  }

  // ---- The contact slot; contact.js describes it.
  const view = {
    state: null, live: null, frame: null, ctx: null, holder: null, dt: 0, cut: false, scale: 1, list: [],
    deadFor: 0, replay: false, tape: null, rewound: false,
    get(id) { const m = men.get(id); return m && m.tick === tick && !m.intent.eyes ? m : null; },
  };
  // With a pace (pace.js), whoever reads a man's own pose has it made.
  const peek = view.get, need = (id) => pace.need(peek(id));
  // A slot that throws is dropped for good, and play goes on without it.
  function fail(err) {
    console.warn("[anim] contact failed and is off:", err);
    broke = err; slot = null; ground.clear();
  }
  function takeContact() {
    let out = null;
    if (slot) try { out = slot.update(view); } catch (err) { fail(err); }
    ground.clear();
    if (out) {
      try { out = holdFall(out, slot, view); take(out); if (F.loose) groundOf(out); return; } catch (err) {
        fail(err);
        for (const m of list) { m.owned = m.leaving = m.mix = 0; resetContactBlend(m); copy(m.pose, m.base); fkOf(m.sk, m.pose, m.fk); }
        return;
      }
    }
    take(null);
  }
  // Where the bodies contact has taken down lie, for bystanders to avoid.
  function groundOf(out) {
    ground.clear();
    const bodies = out.bodies || slot.bodies;
    if (bodies instanceof Map) {
      for (const [id, b] of bodies) {
        const c = out.get(id), m = peek(id);
        if (!b || !c || !m || !m.owned || m.over || (m.took && (m.took.kind === "clear" || m.took.kind === "second"))) continue;
        const fell = c.kind === "tackle" || c.kind === "sack";
        if (!fell && !b.down && !(c.kind == null)) continue;
        const x = b.pelvis[0], y = b.pelvis[1];
        // A tackle is in the way from the hit on, while the two are still up.
        if (!fell && !b.down && b.pelvis[2] / view.scale > 0.8 && b.head[2] / view.scale > 1.3) { ground.set(id, null); continue; }
        const ends = [b.head[0] + (b.head[0] - x) * 0.2, b.head[1] + (b.head[1] - y) * 0.2];
        for (const p of b.feet) ends.push(p[0], p[1]);
        for (const p of b.hands || []) ends.push(p[0], p[1]);
        ground.set(id, { id, x, y, ends, line: [b.head[0], b.head[1], x, y, (ends[2] + ends[4]) / 2, (ends[3] + ends[5]) / 2] });
      }
    } else if (typeof slot.lying === "function") {
      const L = slot.lying([]) || [];
      for (let i = 0; i + 5 < L.length; i += 6) {
        const [hx, hy, x, y, fx, fy] = L.slice(i, i + 6);
        ground.set(i, { id: null, x, y, ends: [hx, hy, fx, fy], line: [hx, hy, x, y, fx, fy] });
      }
    }
    if (ground.size) driver.lie(ground);
  }
  function take(out) {
    for (const m of list) {
      let c = out && !m.intent.eyes ? out.get(m.id) : null;
      // Whoever is on the man we look out of stays where the eye guard has him.
      if (c && watcher !== null && c.partner === watcher) c = null;
      if (pace !== null) pace.settle(m, c);
      copy(m.pose, m.base);
      if (m.cut) { m.owned = 0; m.leaving = 0; resetContactBlend(m); }
      const over = !!c && (c.over ?? OVERLAID.has(c.kind));
      let share = 1;
      if (over) {
        // Reaching for a hit gives way to catching, throwing and falling.
        const I = m.intent, free = I.down ? 0 : 1 - Math.max(I.why === "catch" ? 1 : 0, m.memo.world, m.pass && m.pass.on ? m.pass.w : 0, m.reach ? m.reach.w : 0);
        m.give = m.cut || !(m.owned || m.held) || !m.over ? free : clamp(m.give + clamp(free - m.give, -view.dt / 0.15, view.dt / 0.3), 0, 1);
        share = ease(m.give);
      }
      // Held off altogether, it still eases back in afterwards.
      m.held = over && share < 1;
      if (c) {
        const w = (c.w ?? 1) * share;
        const L = c.local;
        if (L) {
          // The local form toLocal() of the contact module returns.
          m.other.q.set(L.rot.length === NB * 4 ? L.rot : L.rot.flat()); put3(m.other.p, 0, L.pelvis); m.other.c.fill(0);
          put3(m.other.s, 0, L.socket || m.sk.socket);
          rebaseFrom(m.other, L.x, L.y, L.yaw, L.k ?? m.frame.k, m.frame);
        } else {
          copy(m.other, c.pose);
          if (!c.pose.s) put3(m.other.s, 0, m.sk.socket);
          if (c.frame) { const o = c.frame; rebaseFrom(m.other, o.x, o.y, o.face, "k" in o ? o.k : m.frame.k, m.frame); }
        }
        m.far = hypot2(m.other.p[0] - m.base.p[0], m.other.p[2] - m.base.p[2]) > 0.5 && m.intent.speed < 2;
        contactBlend(m, c, w, F);
        m.owned = w; m.leaving = 0; m.keeps = !!c.keepBall; m.mask = c.mask || null;
        m.over = over; m.mix = w > 0 ? clamp(c.mix ?? w, 0, 1) * (c.mix === undefined ? 1 : share) : 0;
        m.took = tookOf(m.took, c);
        fkOf(m.sk, m.pose, m.fk);
        if (!Number.isFinite(m.fk.gp[3] + m.fk.gp[4] + m.fk.gp[5] + m.fk.gp[18] + m.fk.gp[30] + m.fk.gp[60] + m.fk.gp[42] + m.fk.gp[72])) throw new Error(`bad pose for ${m.id}`);
        continue;
      }
      if (m.owned > 0.05) { m.leaving = m.leftAt = (m.far ? 2.5 : 1) * GHOST * m.owned; m.leftW = m.owned; copy(m.other, m.prev); Object.assign(m.left, m.before); }
      else if (m.leaving > 0) m.leaving = Math.max(0, m.leaving - view.dt);
      m.owned = 0; resetContactBlend(m);
      if (m.leaving > 0) {
        // Let go without an ease of its own: carry the old pose along, or
        // leave it where it was if that was well away from him.
        if (m.far) rebase(m.other, m.left, m.frame); else rebaseFrom(m.other, m.frame.x, m.frame.y, m.left.face, m.frame.k, m.frame);
        Object.assign(m.left, m.frame);
        blend(m.pose, m.base, m.other, ease(m.leaving / m.leftAt) * m.leftW);
        fkOf(m.sk, m.pose, m.fk);
      }
    }
  }

  // ---- The ball in his hands.
  const midOf = (fk) => mix(P(fk, 8), P(fk, 18), 0.5);
  const yawQ = (q) => { const l = qv(q, LEFT); return qa(UP, -Math.atan2(l[2], l[0])); };
  function holdBall(m, dt, size) {
    if (m.qb && m.qb.on) return holdQb(m.qb, m, dt, size, () => placeBall(m, dt, size));
    // On the throw clip the ball rides in the clip's own hand.
    const ride = m.pass && m.pass.on ? m.pass.w * (1 - m.owned) : 0;
    if (ride > 0) return rideBall(m, dt, size, ride);
    placeBall(m, dt, size);
  }

  // Under the clip the hold he had carries on, mixed into the clip's hand.
  function rideBall(m, dt, size, ride) {
    const { sk, pose, fk, grip, intent: I, pass: T } = m, S = sk.sides[1];
    const fit = Math.max(size, 0.6 * size + 0.12), off = mad(mad(mul(S.fwd, 0.31 * fit), S.palm, 0.265 * fit), S.thumb, 0.07 * fit);
    const turn = T.clip.hold || (T.clip.hold = socketQ(norm(mad(mul(S.fwd, 0.8), S.palm, 0.6)), mul(S.thumb, -1)));
    let o = off, r = turn;
    if (ride < 1) {
      const ids = [8, 9, 10, 11, 16, 18, 19, 20, 21, 26], keep = ids.map((b) => pose.q.slice(b * 4, b * 4 + 4));
      placeBall(m, dt, size, { style: I.ball.on ? T.style : "", on: I.ball.on, both: T.both });
      if (grip.on <= 0) return;
      // Where the ball was against the palm, carried over onto the palm.
      const palm = mul(S.fwd, S.palmLen), was = sub(Array.from(pose.s), palm), next = sub(off, palm);
      r = qs(get4(pose.q, 108), turn, ride); o = mad(palm, norm(mix(was, next, ride), norm(next)), len(was) + (len(next) - len(was)) * ride);
      ids.forEach((i, j) => pose.q.set(qs(keep[j], get4(pose.q, i * 4), 1 - ride), i * 4));
      fkOf(sk, pose, fk);
    } else stepGrip(grip, I.ball.on ? T.style : "", I.ball.on, T.both, dt, m.cut);
    put3(pose.s, 0, grip.on > 0 ? o : sk.socket); put4(pose.q, 108, grip.on > 0 ? r : ID);
    forwardBone(sk.rig, pose.q, fk, 27); put3(fk.gp, 81, add(P(fk, 20), qv(Q(fk, 20), pose.s)));
  }
  function placeBall(m, dt, size, as = m.intent.ball) {
    const { sk, pose, fk, grip, intent: I } = m;
    const took = !m.cut && !grip.fresh && I.ball.on > 0 && grip.on <= 0 && !I.eyes && F.play.ball.state === "carried";
    stepGrip(grip, as.style, as.on, as.both, dt, m.cut);
    if (grip.on <= 0) {
      if (!m.owned) { put3(pose.s, 0, sk.socket); put4(pose.q, 108, ID); forwardBone(sk.rig, pose.q, fk, 27); }
      return;
    }
    const own = m.owned * (m.mask ? m.mask[18] : 1);
    if (own >= 1 && m.keeps) return;
    const J = m.it.J, world = ballInHands(J, { tuck: I.eyes ? grip.tuck : grip.mid }), cq = Q(fk, 4), mid = midOf(fk);
    // Laid out square to the chest, partly upright. The high pocket carry
    // and the throw follow the way he faces.
    const upright = weight(grip, uprightOf);
    let fq = I.eyes ? ID : qs(yawQ(cq), cq, 0.7 + 0.3 * Math.max(m.low, m.over ? own * m.mix : own > 0 ? 1 : 0));
    if (upright > 0.01) fq = qs(fq, ID, upright * 0.75);
    const swing = I.eyes ? 0 : grip.swing;
    let c, down = null;
    if (I.eyes) {
      c = toLocal(m.frame, world);
      // Lifted a little into view over where the plain hold has it.
      c[1] += ((0.4 * size * 0.132) / inBall) * weight(grip, eyesOf);
    } else {
      const w = m.wT, fresh = m.wL < 1 || m.wT < 1 || m.arm > 0;
      const deep = [CARRY[0] + 0.22 - Math.max(0.22, sk.chest.half), CARRY[1], CARRY[2] + sk.chest.front - 0.22];
      if (own < 1) {
        if (w < 1 && fresh) {
          // Against the shoulders as the source has it, following the
          // shoulders this pose ended with.
          const g = mix(J.arms[0].sh, J.arms[1].sh, 0.5);
          const rel = toLocal({ x: g[0], y: g[1], face: m.frame.face - (m.reach ? m.reach.turned : 0), k: J.k / sk.fit }, [world[0], world[1], world[2] - g[2]]);
          c = add(mid, rel);
          // Up by the throwing shoulder, clear of pads and facemask.
          const high = weight(grip, pocketOf);
          const throwing = grip.style === "load" || grip.style === "release";
          if (throwing) m.shift = m.cut ? [0, 0, 0] : mul(m.shift, 1 - damp(0.1, dt));
          else {
            const t = [rel[0] * 0.85, Math.min(rel[1], -0.03), Math.max(rel[2] + 0.08, 0.22 + deep[2] - CARRY[2])];
            m.shift = high > 0.01 ? mul(sub(t, rel), high) : [0, 0, 0];
          }
          c = add(c, m.shift);
          if (swing > 0.01) {
            // The throw goes round and over the outside of the shoulder.
            const S1 = P(fk, 18), d = sub(c, S1), L = sk.sides[1].arm.lu + sk.sides[1].arm.ll;
            const out = norm([Math.min(d[0], -0.12) - 0.04, d[1] + 0.1, d[2]]);
            c = mix(c, mad(S1, out, clamp(len(d), 0.62 * L, 0.98 * L)), swing);
          }
          c = mix(c, toLocal(sourceFrame(m), world), m.memo.world);
        }
        if (!c || w > 0) c = c ? mix(c, at(fk, 4, deep), w) : at(fk, 4, deep);
        // A ball taken with the hand far from where it will be carried, as
        // on an interception, is brought down from that hand.
        if (took) {
          const S = sk.sides[1], off = sub(at(fk, S.hand, mul(S.fwd, S.palmLen)), c);
          m.grab = len(off) > 0.35 ? off : [0, 0, 0];
        } else if (m.cut) m.grab = [0, 0, 0];
        else m.grab = mul(m.grab, 1 - damp(0.07, dt));
        if (m.reach && (down = bringDown(m.reach, fk, c, fq, [poleOf(m, fk, 0), poleOf(m, fk, 1)]))) { m.grab = [0, 0, 0]; c = down.c; fq = down.q; }
        else if (len(m.grab) > 2e-3) c = add(c, m.grab);
        c = mix(clearChest(sk, fk, c, size), c, Math.max(m.memo.world, swing));
      }
      if (own > 0) c = c ? mix(c, P(fk, 27), own) : P(fk, 27);
    }
    c = [c[0], Math.max(c[1], size * 0.3), c[2]];
    const want = (0.45 - 0.07 * m.low - 0.15 * swing) * (1 - m.memo.world);
    m.room.room = m.cut || grip.on < 0.3 ? want : m.room.room + (want - m.room.room) * damp(0.08, dt);
    const room = m.room;
    if (swing > 0) room.room -= (room.room - want) * damp(0.03, dt);
    room.snug = I.eyes && inBall < 0.6;
    const r = hold(sk, pose, fk, grip, c, size, fq, down ? down.elbows : [poleOf(m, fk, 0), poleOf(m, fk, 1)], room);
    fkOf(sk, pose, fk);
    setSocket(sk, pose, fk, r.c, r.q, grip.on);
  }

  // f: the frame scene.js and the renderer take. Returns the driven frame
  // with `men` (one per drawn player) and `info`.
  let held = null, after = null, drawn = null, handover = null;
  const last = { eyes: null, scale: 0, ballK: 0, n: 0, phase: "", of: null, list: null };
  let holder = null, holdDt = 0, holdK = 0;
  const below = () => holdBall(holder, holdDt, holdK);
  function update(f) {
    drawn = f;
    if (after) try { f = after.frame(f) || f; } catch (err) { console.warn("[anim] aftermath failed and is off:", err); after = null; f = drawn; }
    drawn = f;
    // `frame.lens` may also carry the lighting's depth-of-field settings.
    const cam = f.lens && f.lens.fwd ? f.lens : lens;
    driver.look(cam);
    const d = driver.update(f), scale = f.scale || 1, dt = d.dt;
    let eyeMan = null;
    if (f.eyes !== undefined && f.eyes !== null) for (let i = 0; i < d.list.length; i++) if (d.list[i].p.id === f.eyes) { eyeMan = d.list[i]; break; }
    const old = eyeMan ? oldBody(eyeMan.J) : null;
    driver.eyeGuard.clear(d.list, eyeMan ? f.eyes : undefined, f.now || 0, old ? old.eye : null, d.ctx.snap);
    // A held frame keeps every pose exactly as it was.
    // While the game clock, or the tape, stands still the same moment is
    // shown, even if the source figures underneath still settle.
    const ballK = f.ballScale || scale, seenFrom = f.eyes ?? null;
    if (held && !dt && !d.cut && !d.shift && seenFrom === held.eyes && scale === held.scale && ballK === held.ballK && d.list.length === held.n && d.play.phase === held.phase && held.of === f.state.offense && d.list.every((it, i) => it.p.id === held.list[i].p.id && (!d.loose || Math.abs(it.x - held.list[i].x) + Math.abs(it.y - held.list[i].y) < 0.01))) {
      // Bystanders must go on seeing the bodies where they are drawn.
      if (ground.size) driver.lie(ground);
      d.men = list; d.info = info;
      return d;
    }
    held = last; held.eyes = seenFrom; held.scale = scale; held.ballK = ballK; held.n = d.list.length; held.phase = d.play.phase; held.of = f.state.offense; held.list = d.list;
    tick++;
    F.loose = d.loose;
    watcher = eyeMan ? f.eyes : null;
    // A replay may show the time after the whistle as live play on a copy
    // of the state. Contact then plays back what it recorded, from the
    // whistle on, as it does for `contactReplay`.
    let shown = d.ctx.replay;
    if (slot && !shown && !d.tape) {
      const s = f.state;
      if (s.phase !== "dead") { if (field !== s) field = s; }
      else if (f.contactReplay !== undefined) shown = !!f.contactReplay;
      else if (s !== field && field && s.offense === field.offense && (s === again || (F.ctx && F.ctx.replay))) { again = s; shown = true; }
    }
    // Back from a replay to the field after the whistle. A replay's own
    // aftermath plays straight on from its tape, so it is no exit.
    const back = !!F.ctx && F.ctx.replay && !shown && !d.tape && d.play.phase === "dead" && f.contactReplay === undefined && f.fallers === undefined;
    F.play = d.play; F.ctx = d.ctx; F.holder = d.holder; F.dt = dt; F.cut = d.cut; F.scale = scale; F.ballK = ballK;
    F.frame = f; F.tape = d.tape; F.rewound = d.rewound; F.shift = d.shift; F.items = d.list; F.eye = old ? old.eye : null; F.lens = cam; F.windup = f.windup || null; F.contact = slot;
    if (pace !== null) pace.unshow();
    if (hooks.frame.length) over.call("frame", F, dt, d.cut);
    if (pace !== null) pace.framed();
    list = [];
    for (const it of d.list) {
      if (it.headless && (it.hideBody || it.pose.kind === "down")) {
        // Nothing of him is drawn, but the camera still needs his eye.
        if (men.has(it.p.id)) men.get(it.p.id).fresh = true;
        continue;
      }
      const b = builds[buildOf(it.p)] || builds.receiver, k = b.scale * scale * (it.headless ? inside : 1);
      let m = men.get(it.p.id);
      if (!m || m.sk !== b.sk || Math.abs(m.frame.k - k) > 1e-4) m = make(it, k, b);
      m.old = it === eyeMan ? old : null;
      // Back in view: nothing from before he left carries over.
      if (m.tick < tick - 1) m.fresh = true;
      if (back && m.anim && m.anim.started) m.anim.body.back = true;
      if (pace !== null) pace.step(m, it, dt, d.cut, m.old);
      else step(m, it, dt, d.cut, m.old);
      list.push(m);
    }
    // `shift` is the time a tape scrubbed forward covers when dt is zero.
    view.state = d.play; view.live = f.state; view.frame = f; view.ctx = d.ctx; view.holder = d.holder; view.dt = dt || (d.cut ? 0 : clamp(d.shift, 0, 0.25)); view.cut = d.cut; view.scale = scale; view.list = list;
    view.deadFor = d.ctx.deadFor; view.replay = shown; view.tape = d.tape; view.rewound = d.rewound;
    takeContact();
    info.clear();
    for (const m of list) {
      const size = m.intent.eyes ? eyesLength(ballK, inBall) : heldLength(ballK, scale);
      const k = size / m.frame.k;
      holder = m; holdDt = dt; holdK = k;
      if (!hooks.hold.length || !over.hold(m, F, dt, k, below)) holdBall(m, dt, k);
      if (hooks.post.length) over.call("post", m, F, dt);
      m.size = size;
    }
    holder = null;
    if (hooks.all.length) over.call("all", list, F, dt);
    if (pace !== null) pace.show(list);
    if (f.handover) (handover ||= createHandover())(list, F, dt);
    const from = eyeMan ? eyeMan.p : seenFrom !== null && f.state.byId ? f.state.byId[seenFrom] : null;
    guardT += view.dt;
    keepOut(list, seenFrom, guardT, seat(seenFrom, from, old ? old.eye : null, F.lens, scale), d.cut, view, F.lens);
    for (const m of list) info.set(m.id, pace !== null ? pace.report(m, report) : report(m, m.size));
    if (eyeMan && !info.has(f.eyes)) {
      const hands = eyeMan.J.arms.map((a) => a.hand.slice());
      info.set(f.eyes, { head: old.head, eye: old.eye, look: eyeMan.J.headFwd.slice(), chest: old.chest, hands, ball: ballInHands(eyeMan.J, eyeMan.pose), ballPose: null, ballSize: eyesLength(ballK, inBall), kind: eyeMan.pose.kind, owned: 0, contact: null });
    }
    d.men = list; d.info = info;
    return d;
  }
  const core = {
    update, driver, info, men,
    // The frame last animated, as the aftermath left it.
    get drawn() { return drawn; },
    get aftermath() { return after; },
    eyesBall: inBall, // what to scale a ball held in first person by
    get contact() { return slot; },
    get contactError() { return broke; },
    get layerErrors() { return over.errors; },
    // The camera the next frames are drawn from (see layers/index.js).
    look(l) { lens = l || null; },
    // How often each player is posed (pace.js); null poses all of them.
    get pace() { return pace; },
    set pace(p) {
      if (pace) pace.unshow();
      pace = p || null; driver.setPace(pace);
      if (pace) { pace.bind({ F, step, tick: () => tick }); view.get = need; view.peek = peek; }
      else { view.get = peek; delete view.peek; for (const m of men.values()) m.pace = null; }
    },
    setContact(c) {
      try { if (slot && slot.reset) slot.reset(); } catch (err) { fail(err); }
      slot = c || null; broke = null; held = null; field = again = null;
      for (const m of men.values()) resetContactBlend(m);
    },
  };
  try { after = createAftermath(core) || null; } catch (err) { console.warn("[anim] aftermath failed and is off:", err); }
  return core;
}
