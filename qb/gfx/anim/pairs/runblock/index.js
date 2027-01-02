// An engaged run block. `spec` is what fight/ takes, plus `sim`:
// { state(), a, b, scale }. `spec.tech` names a technique outright and
// `spec.side` the play side in world x, for inspection. `spec.cover`
// marks a pair taken up for the picture alone.
//
// The two collide, the defender's pads are knocked up and back, and from
// there they trade shoves, twists and shed attempts with their pads close
// and their hands working (fight/). How they fit depends on the call and
// on the record the simulation keeps.
import { Pose, SIDES, tipped, handFrame, finish, upOf, leftOf, fwdOf } from "../rig.js";
import { GIRTH } from "../body.js";
import { setTrunk, moveTrunk, setLeg, setArm, lookFrame } from "../poser.js";
import { add, sub, mul, madd, dot, len, mix, norm, clamp, lerp, sat, smooth, smoother, ramp, wrap, dir, rng, hash, reject, clampLen, cross, qa, qrot, qm, qi, slerp } from "../math.js";
import { trunkAngle } from "../approaches/ik/common.js";
import { pressing, spanOf, spotSpan, shove } from "../space.js";
import { hypot2 } from "../../../../js/gameday/hypot.js";
import { createFeet } from "./feet.js";
import { STEPS } from "./handover.js";
import { TECH, BEAT } from "./kinds.js";
import { createExchange, SURGE, SWAY, SLIP, TWIST, OPEN, A as XA, B as XB } from "./fight/exchange.js";
import { driveExchange } from "../drive/run.js";
import { drawnDx, drawnDy, drawnAt } from "../drive/sway.js";
import { driveTandem } from "../drive/tandem.js";
import { createHands } from "./fight/hands.js";
import { createRoom, measure, padsOf } from "./fight/room.js";
import { STAGE, eyeOf, endOn, openBy, across, wayOf } from "./fight/stage.js";
import { createTandem, tandemAt, tandemSeed, tandemTurn } from "./fight/tandem.js";
import { FRONT, LINERS, under, calledRun as called, callOf, anyRecord, recordOf, partnerOf, runRecord, detailed, screening, carrierOf, tackling, doublerOf, spare, beside, backerAhead, meshTime, fitOf, jobOf, mateOf, tracked, sinceOf, cameOff, screenOf, frontOf, optionOf, lateOf } from "./read.js";

const DT = 1 / 60, UP = [0, 0, 1], DOWN = [0, 0, -1], RAD = Math.PI / 180;
const stateOf = (spec) => (spec.sim && spec.sim.state ? spec.sim.state() : null);

// An RPO or shovel whose line fires out from the snap counts as a called run.
const firesOut = (s) => !!(s && s.rpoRun && s.rpoRun.line && s.phase !== "presnap");
const calledRun = (s) => called(s) || firesOut(s);

// Whether this pair is a run block. `s.run` is only set at the handoff.
export function isRunBlock(spec) {
  if (spec.tech) return true;
  const s = stateOf(spec);
  if (!s || !spec.sim.a || !spec.sim.b) return !!spec.run;
  const { a, b } = spec.sim, r = anyRecord(s, a.id, b.id, s.t || 0);
  if (r && runRecord(s, r)) return true;
  if (screening(a, b)) return true;
  if (firesOut(s) && (s.phase === "live" || s.phase === "air") && LINERS[a.pos] && !a.screenBlock) return true;
  // A tape holds `s.run` before the handoff, when live play has none.
  if (spec.run && !(s.tape && s.phase === "live")) return true;
  return calledRun(s) && a.pos !== "QB" && !(a.routeKey === "mesh");
}

// The technique a pair plays.
export function techOf(spec) {
  if (spec.tech && TECH[spec.tech]) return spec.tech;
  const s = stateOf(spec);
  if (!s || !spec.sim.a || !spec.sim.b) return "drive";
  const { a, b } = spec.sim, r = recordOf(s, a.id, b.id, s.t || 0), kind = r ? r.kind : "";
  const wide = a.pos === "WR" || (!LINERS[a.pos] && a.pos !== "RB" && a.pos !== "QB");
  if (kind === "stalk") return "stalk";
  if (kind === "screen" || (!r && screening(a, b))) return wide ? "stalk" : "screen";
  const F = fitOf(s), j = jobOf(F, a.id), two = kind === "double" || !!(r && partnerOf(s, r, s.t || 0));
  if (j) {
    const tech = jobTech(s, F, j, b, kind, two);
    if (tech) return tech;
  }
  if (kind === "pull") return !FRONT[b.pos] && Number.isFinite(s.los) && b.y - s.los > 1.8 ? "climb" : "kick";
  if (kind === "climb") return "climb";
  if (two) return "double";
  if (wide) return "stalk";
  if (!r && !calledRun(s) && !s.run) return "screen";
  const deep = Number.isFinite(s.los) ? b.y - s.los : 0;
  // Where climbs are recorded, a plain block on a backer is at the line.
  if (!FRONT[b.pos] && (deep > 1.8 || b.pos === "CB" || b.pos === "S") && !(r && tracked(s) && deep < 1.8)) return "climb";
  if (a.pos === "FB" || a.pos === "RB") return "kick";
  const C = callOf(s);
  if (C.scheme === "wide") return "reach";
  if (C.scheme === "inside") return "zone";
  if (C.scheme === "draw") return "draw";
  if (C.scheme === "gap") {
    const home = (a.home ? a.home.x : a.x) - (s.ballX ?? 26.65);
    // A man who has come across from the backside is pulling.
    if (home * C.side < -0.5 && (a.x - (a.home ? a.home.x : a.x)) * C.side > 2) return "kick";
    return home * C.side > -0.5 ? "down" : "drive";
  }
  return "drive";
}

// The technique of a planned job, or "" for one not known here.
function jobTech(s, F, j, b, kind, two) {
  const C = callOf(s), own = j.on === b.id;
  const byCall = C.scheme === "wide" ? "reach" : C.scheme === "inside" ? "zone" : C.scheme === "gap" ? "down" : C.scheme === "draw" ? "draw" : "drive";
  // Two men on one defender. On zone they keep to their track.
  const pair = (one) => (two || (own && mateOf(F, j) && (s.t || 0) < (F.t0 || 0) + 1.6) ? (one === "reach" || one === "zone" ? one : "double") : one);
  if (kind === "climb" && j.job !== "stalk") return "climb";
  switch (j.job) {
    case "stalk": return "stalk";
    case "kick": return own || FRONT[b.pos] ? "kick" : "climb";
    case "wrap": case "climb": case "lead": return "climb";
    case "reach": return pair(C.scheme === "wide" ? "reach" : "zone");
    case "down": return pair("down");
    case "combo": return own || two ? pair(byCall) : "climb";
    case "hinge": return "drive";
    case "base": return pair(C.scheme === "draw" ? "draw" : "drive");
    default: return "";
  }
}

const fol = (x = 0) => ({ x, v: 0 });
function to(o, g, w, z = 1) {
  for (let i = 0; i < 2; i++) { o.v += ((g - o.x) * w * w - 2 * z * w * o.v) * (DT / 2); o.x += o.v * (DT / 2); }
  return o.x;
}
const pulse = (u) => (u <= 0 || u >= 1 ? 0 : Math.sin(Math.PI * u) ** 2);
// Where the defender holds the second man of a double team.
const PAL = { skin: 0.16, out: 0.06, up: -0.1 };
const mid = (P) => mix(P.p[SIDES[0].arm.a], P.p[SIDES[1].arm.a], 0.5);

export function runBlock(spec) {
  const R = rng(hash(`runblock|${spec.seed}`));
  const poses = spec.builds.map((b) => new Pose(b));
  const name = techOf(spec), T = TECH[name];
  const sim = spec.sim && spec.sim.a && spec.sim.b ? spec.sim : null, s0 = sim ? stateOf(spec) : null, scale = (sim && sim.scale) || 1;
  const call = s0 ? callOf(s0) : { type: "", scheme: name === "reach" ? "wide" : name === "zone" ? "inside" : "man", side: spec.side || 1 };
  const rec = s0 ? recordOf(s0, sim.a.id, sim.b.id, s0.t || 0) : null;
  // `sure`: the records are the whole truth about this block.
  const sure = !!rec && !spec.tech && (tracked(s0) || (firesOut(s0) && runRecord(s0, rec))), fit = sure ? fitOf(s0) : null, job = jobOf(fit, sim && sim.a.id);
  // Begun before the exchange of a zone read or shovel. A plan made at
  // the handoff may carry it on.
  const early = sure && !fit && !!optionOf(s0);
  // `held`: a screen block the simulation keeps between the defender and
  // the ball, turning with them.
  const held = !!rec && !sure && !spec.tech && (rec.kind === "screen" || rec.kind === "stalk") && !!screenOf(s0);
  // Taken over from a partner who has left, the defender is already met.
  const taken = sure && (s0.t || 0) - sinceOf(s0, rec) > (lateOf(fit) ? 0.1 : 0.3);
  const girth = poses.reduce((g, P) => g + GIRTH[P.build].front * P.k, 0);
  const size = (poses[0].k + poses[1].k) / 2.1 + (girth - 0.67) * 0.35, unit = (poses[0].k + poses[1].k) / 2.1;
  const jit = (a) => (R() - 0.5) * 2 * a;
  // Each pair keeps its own spacing, from snug to a little open.
  const dealt = spec.deal ? (((spec.deal.n * 3 + spec.deal.o) % 5) / 4 - 0.5) * 2 : jit(1);
  const gap0 = (T.gap + dealt * 0.03) * unit, pads = (padsOf(poses[0]) + padsOf(poses[1])) / 2;
  // Taken up for the picture: the simulation's marks are not about it.
  const picked = !!spec.cover;
  const hard = name === "drive" || name === "down" || name === "double" || name === "kick" || name === "zone" || name === "climb";
  const line = name !== "stalk" && name !== "screen" && name !== "kick";
  const A0 = spec.a || { x: 0, y: 0, vx: 0, vy: 0, yaw: Math.PI / 2 }, B0 = spec.b || { x: 0, y: 1, vx: 0, vy: 0, yaw: -Math.PI / 2 };

  // The line from blocker to defender.
  function axisOf(A, Bm, was) {
    const dx = Bm.x - A.x, dy = Bm.y - A.y, g = hypot2(dx, dy);
    let raw = g > 0.2 ? Math.atan2(dy, dx) : was ?? A.yaw;
    // Two on one defender drive him the same way, straight ahead.
    if (Q.dbl.x > 0.01 && line && (s0 || spec.tech)) raw += wrap(Math.PI / 2 + clamp(wrap(raw - Math.PI / 2), -1.2, 1.2) * 0.15 - raw) * sat(Q.dbl.x);
    if (T.square > 0 && !held && (s0 || spec.tech)) {
      // At the line a run block faces downfield while the two drift. The
      // further apart they stand, the less it turns them off their spots.
      let off = wrap(raw - Math.PI / 2);
      // Keep to the side it turned to when he is right behind.
      if (was !== null && Math.abs(off) > 2.2) off = Math.abs(off) * (Math.sign(wrap(was - Math.PI / 2)) || 1);
      const most = lerp(1.7, 0.95, T.square);
      // Once he has got round beside him the pair turns with them.
      const give = lerp(0.45, 0.2, ramp(g, 0.6, 1.4)) * (1 - 0.6 * sat(Q.room.x)) * (1 - 0.7 * ramp(Math.abs(off), 0.9, 1.5));
      const want = clamp(off * (1 - T.square * 0.5), -most, most);
      raw = Math.PI / 2 + off + clamp(want - off, -give, give);
    }
    // Where the blocking is only guessed, a man drifting past is not
    // swung round after.
    if (line && s0 && !sure && !spec.tech) raw = Math.PI / 2 + clamp(wrap(raw - Math.PI / 2), -1.1, 1.1);
    if (held && was !== null) return was + wrap(raw - was) * ramp(g, 0.2, 0.5);
    // In space the simulation may run one man through the other. The
    // blocker then keeps driving the way he met him.
    if (!line && was !== null && home !== null) {
      const trust = sure ? ramp(g, 0.25, 0.6) : ramp(g, 0.35, 0.9);
      let aim = was + wrap(raw - was) * trust;
      const v = hypot2(C.vx, C.vy);
      if (v > 1) aim += wrap(Math.atan2(C.vy, C.vx) - aim) * (1 - trust) * ramp(v, 1, 3) * 0.8;
      let off = wrap(aim - home);
      if (Math.abs(off) > 2.4) off = Math.abs(off) * (Math.sign(wrap(was - home)) || 1);
      raw = home + clamp(off, sure ? -1.6 : -1.1, sure ? 1.6 : 1.1);
    }
    return raw;
  }
  const Q = { surge: fol(), sway: fol(), twist: fol(), open: fol(), cx: fol(), cy: fol(), room: fol(), lev: fol(), ease: fol(), dbl: fol(), slip: fol(), push: fol(), pre: fol(), flow: fol(), share: fol(), fore: fol() };
  let home = null;
  // Already doubled when they meet, the pair starts out facing ahead.
  if (line && (rec ? !!partnerOf(s0, rec, s0.t || 0) : name === "double" || !!spec.helpSide)) Q.dbl.x = 1;
  const ax0 = axisOf(A0, B0, null), L0 = dir(ax0 + Math.PI / 2);
  // The play side as one of the blocker's sides.
  const play = Math.abs(L0[0]) > 0.3 ? Math.sign(L0[0] * call.side) : 1;
  const coin = R() < 0.5 ? 1 : -1;
  const sideOf = (x, y) => { const d = (x - B0.x) * L0[0] + (y - B0.y) * L0[1]; return Math.abs(d) < 0.15 ? 0 : Math.sign(d); };
  let lev = coin;
  const car = s0 ? carrierOf(s0) : null;
  const toBall = car ? sideOf(car.x / scale, car.y / scale) : 0;
  if (name === "zone" || name === "reach" || name === "down") lev = play;
  else if (name === "kick") lev = s0 ? sideOf((s0.ballX ?? 26.65) / scale, B0.y) || -play : -play;
  else if (name === "draw") lev = toBall || -play;
  else if (!line || name === "climb") lev = toBall || coin;
  else if (name === "drive") lev = toBall && R() < 0.6 ? toBall : coin;
  // Where the simulation itself has him off to one side, agree with it.
  const nat = (A0.x - B0.x) * L0[0] + (A0.y - B0.y) * L0[1];
  if ((name === "drive" || name === "climb" || name === "screen") && Math.abs(nat) > 0.35) lev = Math.sign(nat);
  if (sure) {
    // The simulation sets him on the half he means to take.
    if (name === "kick") lev = -play;
    else if (job && job.job === "hinge") lev = Math.abs(nat) > 0.1 ? Math.sign(nat) : -play;
    else if (name === "drive" || name === "draw") {
      const out = (B0.x * scale - (s0.ballX ?? 26.65));
      // At the edge he walls his man out; inside he takes the play side.
      lev = Math.abs(out) > 3.5 * frontOf(s0) ? -(Math.sign(out * L0[0]) || 1) : name === "drive" ? play : lev;
    }
  }

  // Seen end-on from the quarterback, the pair opens to one side. Where
  // the technique fixes the side, that side is kept.
  const eyeAt = [0, 0], eye0 = s0 && (!spec.tech || picked) ? eyeOf(s0, scale, eyeAt) : null;
  const mx0 = (A0.x + B0.x) / 2, my0 = (A0.y + B0.y) / 2;
  if (eye0 && !Q.dbl.x && endOn(eye0, mx0, my0, ax0) > 0.3 && (name === "drive" || name === "draw" || name === "climb" || name === "screen" || name === "stalk" || name === "double")) {
    lev = -wayOf(eye0, mx0, my0, ax0, spec.around ? spec.around() : [], -lev);
  }
  const C = { x: fol(), y: fol(), axis: fol(ax0), go: fol(), across: fol(), vx: 0, vy: 0 };
  Q.lev.x = lev; Q.stage = fol(); Q.fit = fol(0.6 * unit); Q.duck = fol(); Q.give = fol(); Q.calm = fol(1); Q.side = fol(); Q.mate = fol(); Q.left = fol(1); Q.right = fol(1); Q.trade = fol(); Q.work = fol(); Q.tan = fol(); Q.lag = fol();
  const clock = { beat: R() };
  const drift = [R() * 6.28, 0.8 + R() * 1.2, R() * 6.28];
  const shedBy = R() < 0.5 ? "club" : "tug";
  const keeps = R() < 0.5; // some keep fighting after the carrier has gone
  let t = 0, first = true, out = null, ot = 0, way = 1, how = "", helper = 0, lookAt = null, mate = null, now0 = rec, guess = !!s0 && !spec.tech && !picked && line && name !== "climb" && !sure && !detailed(s0), pal = null, win = 0, due0 = Infinity;

  const men = poses.map((P, k) => {
    const big = P.build === "lineman";
    // Each man's outer foot leads, clear of the other's legs.
    const lead = k ? -lev : lev;
    const width = (k ? 0.33 : T.width) + (big ? 0.01 : 0) + jit(0.02), stag = (k ? 0.1 : T.stag) + jit(0.02);
    return {
      k, P, s: k ? -1 : 1, lead, width, stag,
      feet: createFeet(P, R, { width, stagger: stag, lead, dur: (k ? T.dur + 0.03 : T.dur) + jit(0.012), lift: (k ? T.lift * 0.8 : T.lift) * (0.9 + R() * 0.2), splay: 0.12 + R() * 0.12, rest: k ? 0.06 : 0.02, chop: k ? 0.1 : 0.15, clock: !k && line ? clock : null }),
      lean: (k ? T.leanB : T.lean) + jit(0.03) + dealt * 0.05, knee: T.knee + (k ? -2 : 1) + jit(3), cant: jit(0.07), blade: jit(0.1), tempo: 0.93 + R() * 0.14,
      pitch: fol(), bend: fol(), roll: fol(), turn: fol(), hips: fol(), z: fol(), trim: fol(), drop: fol(), load: fol(), bob: fol(), back: fol(), wide: fol(1), gx: fol(), gy: fol(), up: fol(), look: fol(), yaw: fol(),
      o: { back: 0.1, wide: 1, stag: 1, heel: 0, churn: 0, tempo: 1, others: [], cross: !k && T.cross, free: false, drag: 0.72 },
      hands: [0, 1].map(() => ({ carry: null, pole: null, q: null, sp: null, tw: null, rel: null, ride: null, pal: 0 })),
      grips: createHands(k, R), wall: [0, 0, 0, 0],
      fig: { pos: [0, 0, 1], hip: null, chest: null, head: null, yaw: 0, reach: 0.6, shrug: k ? 0.12 : 0, hands: [{ at: [0, 0, 0] }, { at: [0, 0, 0] }] },
      at: [0, 0, 0], was: null, y0: 0, span: null,
    };
  });
  // The blow lands a moment in, so that the handover carries it whole.
  const moves = [];
  const X = driveExchange(spec, () => lev, createExchange, name, R, { hit: taken ? 0 : T.hit * (1 + 0.25 * dealt), gain: T.fight, wait: 0.08, log: moves });
  const room = createRoom(poses[0], poses[1]);
  const turns = [0, 0, 0, 0], D2 = createTandem(), dseed = tandemSeed(sim ? sim.b.id : String(spec.seed));
  // Pairs the quarterback watches from behind work harder across his view.
  const watched = firesOut(s0) || picked || (s0 && screenOf(s0)) ? 1.25 : 1;
  const trades = watched * (name === "stalk" ? 0.4 : line ? 1 : 0.8);
  // The hand nearer the other man holds on; the far one works.
  const lockOf = () => (lev > 0 ? 1 : 0);
  // One hand of each man grips on the outline the quarterback sees: the
  // blocker's where the defender shows past him, the defender's over the
  // blocker's shoulder on that side. Doubled, the blocker grips in the gap
  // between the two blockers and the defender over the blocker's outside.
  let view = eye0 ? 1 - ramp(Math.abs(wrap(ax0 - Math.atan2(my0 - eye0[1], mx0 - eye0[0]))), 0.9, 1.5) : 0, shown = -lev;
  const sideShown = (k) => (Q.dbl.x > 0.5 ? (!k && pal && pal !== mate ? -lev : lev) : shown);
  const showOf = (k) => ((sideShown(k) > 0) !== !!k ? 0 : 1);
  for (const m of men) {
    const a = eye0 ? Math.atan2(my0 - eye0[1], mx0 - eye0[0]) : ax0, s = sideShown(m.k);
    m.grips.sx = -Math.sin(a) * s; m.grips.sy = Math.cos(a) * s;
    m.grips.init(lockOf(), showOf(m.k), view);
  }

  const api = {
    poses, move: "", moves, tech: name, style: { a: name, b: shedBy }, blendIn: name === "kick" || name === "climb" ? 0.22 : 0.32, blendOut: 0.5, holdOut: 0.25, holdFor: { shed: 0.55, release: 0.25 },
    inertia: { in: { brake: true, stiff: 5.5, ends: true, maxLin: 5, knees: true }, out: { stiff: 5.5, ends: true, maxLin: 4.5, maxV: 8, steady: {}, swing: 0.05, knees: true } },
    part: { way: () => parting() },
    // The man beside him on a double team, who fits in close.
    mate: (p) => (pal && !out && line && pal !== mate && p.id === pal.id ? 1 : 0),
    holds(more, E) {
      if ((spec.urgent && spec.urgent()) || pressed()) return false;
      const U = spanOf(E[0]), V = spanOf(E[1]);
      if (how === "off") return more < (sure ? 0 : 0.15) && !!shove(U, V);
      if (how !== "shed") return more < 0.3 && !!shove(U, V);
      const g = hypot2(E[0].p[1][0] - E[1].p[1][0], E[0].p[1][1] - E[1].p[1][1]);
      return more < 0.4 && (g < size || !!shove(U, V, 0, 0, 0.05));
    },
    step(A, Bm, outcome) {
      if (outcome && !out) leave(A, Bm, outcome);
      const inp = [A, Bm];
      if (X.pile) { X.pile.step(C.axis.x, Q.dbl.x, !!out); X.steady.step(A, Bm, X.pile.on && X.pile.u < 0.5 ? 1 : 0, !!out || X.breaking, X.pile.soon); }
      if (!out) follow(A, Bm); else { ot += DT; X.stop(0.08); for (const o of [C.x, C.y]) { o.v *= 0.93; o.x += o.v * DT; } }
      // Two men on one defender keep the same beat.
      const s = sim && stateOf(spec);
      clock.beat = s && Number.isFinite(s.t) ? s.t * BEAT : clock.beat + DT * BEAT;
      const around = spec.around ? spec.around() : [];
      give(around);
      pose(inp, around);
      first = false; t += DT;
    },
  };

  // Out in space the two often meet facing well apart, and a block begun
  // before the exchange of an option is often let go standing.
  if (name === "stalk" || early) api.steps = STEPS;

  // What the simulation shows now.
  function watch(A, Bm) {
    const s = sim && stateOf(spec);
    helper = (spec.help && spec.help()) || 0; lookAt = null;
    let ease = 0, due = spec.shedIn ? spec.shedIn() : Infinity, urgent = !!(spec.urgent && spec.urgent());
    if (s) {
      const now = s.t || 0, L = dir(C.axis.x + Math.PI / 2);
      const r = (now0 = recordOf(s, sim.a.id, sim.b.id, now) || now0);
      const sideTo = (h) => (drawnDx(s, sim.a, h) * L[0] + drawnDy(s, sim.a, h) * L[1] > 0 ? 1 : -1);
      let h = null;
      if (r) {
        const q = partnerOf(s, r, now);
        h = (q && s.byId[q.by]) || null;
      }
      if (!h && guess && now > 0.3 && now < meshTime(s) + 0.6) {
        if (mate && !(spare(s, mate, now) && beside(mate, sim.a, sim.b, 0.3))) mate = null;
        if (!mate && (first || Math.round(t * 60) % 6 === 0) && now < meshTime(s) + 0.5) mate = doublerOf(s, sim.a, sim.b, now);
        h = mate;
      }
      if (sure) helper = 0;
      if (h) helper = sideTo(h);
      pal = h;
      if (helper && lookAt === null && t > 0.6 && s.defense) {
        const m = job ? (job.next != null && s.byId[job.next]) || null : backerAhead(s, sim.a, 7);
        if (m) lookAt = Math.atan2(drawnDy(s, sim.a, m), drawnDx(s, sim.a, m));
      }
      const rs = sim.b.rush;
      if (sure) {
        // Nearly every block has an end set. He works off it only once
        // the ball is out, or when he has won early.
        due = Infinity;
        if (rs && !s.tape && !h && rs.blockerId === sim.a.id && Number.isFinite(rs.shedAt) && rs.shedAt >= now - 0.1 && (s.phase === "yac" || rs.shedAt - sinceOf(s, r) < 0.95)) due = Math.max(0, rs.shedAt - now);
        if (rs && Number.isFinite(rs.winSide)) win = Math.abs(L[0]) > 0.3 ? Math.sign(L[0] * rs.winSide) : 0;
        if (!win && s.phase === "yac" && s.byId[s.carrier]) { const c = s.byId[s.carrier]; win = Math.sign((c.x - sim.b.x) * L[0] + (c.y - sim.b.y) * L[1]) || 0; }
      } else if (held) {
        // What a rusher's marks say belongs to the protection before.
        due = Infinity;
      } else if (rs && s.phase === "live" && Number.isFinite(rs.shedAt) && rs.shedAt >= now) due = Math.min(due, rs.shedAt - now);
      // Before a handoff every block has an end set at the exchange.
      if (!sure && s.phase === "live" && optionOf(s) && due > 0 && (s.t || 0) + due > meshTime(s) - 0.15) due = Infinity;
      // After a throw, and on a pair kept for the picture, the end the
      // simulation set says nothing about when they part.
      if (picked || (s.throwInfo && !s.run && s.phase !== "live" && (firesOut(s) || (sure && r && !under(r, now)))) || (sure && r && r.t1 != null && now - r.t1 > 0.1)) due = Infinity;
      if (tackling(s, sim.b.id, now)) urgent = true;
      const c = s.phase === "yac" && s.byId ? s.byId[s.carrier] : null;
      if (c && line) ease = (sure ? ramp(c.y - sim.b.y, 5, 11) : ramp(c.y - sim.b.y, 3, 8)) * (keeps || picked || (s.throwInfo && !s.run) ? 0.2 : 0.6);
    }
    if (spec.helpSide) helper = spec.helpSide;
    to(Q.ease, ease, 4);
    due0 = due;
    const lead = sure ? 0.55 : 0.45;
    to(Q.pre, due < lead ? 1 - sat(due / lead) : 0, 10);
    // Decided ahead, since the hold is read as the block ends.
    const way1 = urgent || t < 0.3 || pressed() ? "" : leaving(A, Bm);
    api.holdFor.release = way1 === "shed" ? (sure ? 0.45 : 0.35) : way1 === "release" ? 0.2 : sure && helper ? 0 : 0.1;
  }
  // Whether the ball carrier is about to reach either man, so that both
  // are better handed back.
  function pressed() {
    const s = sim && stateOf(spec);
    if (!s || s.phase !== "yac" || !s.byId) return false;
    if (tackling(s, sim.b.id, s.t || 0)) return true;
    const c = s.byId[s.carrier];
    if (!c) return false;
    return sure ? reaches(c, sim.b, 1.8) || reaches(c, sim.a, 1.1) : reaches(c, sim.b, 2.2) || reaches(c, sim.a, 1.3);
  }
  function reaches(c, p, r) {
    const dx = c.x - p.x, dy = c.y - p.y;
    return hypot2(dx, dy) < r || hypot2(dx + ((c.vx || 0) - (p.vx || 0)) * 0.3, dy + ((c.vy || 0) - (p.vy || 0)) * 0.3) < r;
  }
  // How a block that simply ends is let go.
  function leaving(A, Bm) {
    const s = sim && stateOf(spec);
    if (!s) return spec.exit || "release";
    if (s.phase === "dead" || t < 0.3) return "release";
    const now = s.t || 0, r = now0;
    if (r && sure) {
      // Coming off a double team, or beaten.
      if (helper || (r.t1 != null && cameOff(s, r))) return "off";
      const n = recordOf(s, sim.a.id, null, now + 0.02);
      if (n && n.on !== sim.b.id) return "off";
      // Let go as a plan made at the handoff gives him another man.
      if (early && lateOf(fitOf(s)) && now - lateOf(fitOf(s)) < 0.2) return "off";
      const c = s.phase === "yac" ? s.byId[s.carrier] : null;
      if (c && c.y - sim.b.y > 4) return "release";
      return due0 < 0.4 || (c && hypot2(c.x - sim.b.x, c.y - sim.b.y) < 6) || s.phase === "live" ? "shed" : "release";
    }
    if (r) {
      const n = recordOf(s, sim.a.id, null, now + 0.02);
      if (n && n.on !== sim.b.id) return "off";
      if (partnerOf(s, r, now + 0.05)) return "off";
    }
    const F = dir(C.axis.x), rv = -((Bm.vx - A.vx) * F[0] + (Bm.vy - A.vy) * F[1]);
    const c = s.phase === "yac" && s.byId ? s.byId[s.carrier] : null;
    if (c) {
      const dx = c.x / scale - Bm.x, dy = c.y / scale - Bm.y, g = hypot2(dx, dy) || 1;
      if (g < 3.2 || (Bm.vx * dx + Bm.vy * dy) / g > 1.5) return "shed";
    }
    return rv > 1.2 ? "shed" : "release";
  }

  function follow(A, Bm) {
    const mx = (A.x + Bm.x) / 2, my = (A.y + Bm.y) / 2;
    const v = clampLen([(A.vx + Bm.vx) / 2, (A.vy + Bm.vy) / 2, 0], 5);
    if (first) {
      C.x.x = mx; C.y.x = my; C.x.v = C.vx = v[0] * 0.6; C.y.v = C.vy = v[1] * 0.6;
      C.axis.x = home = axisOf(A, Bm, null);
    }
    C.vx += (v[0] - C.vx) * 0.12; C.vy += (v[1] - C.vy) * 0.12;
    const w = lerp(10, 20, ramp(t, 0, 0.5));
    to(C.x, mx + (2 * C.vx) / w, w); to(C.y, my + (2 * C.vy) / w, w);
    const raw = axisOf(A, Bm, C.axis.x);
    C.axis.x = raw + wrap(C.axis.x - raw);
    // Left far behind, it hurries after them.
    const lag = ramp(Math.abs(C.axis.x - raw), 0.5, 1.4);
    let most = line || held ? 3.5 + 2.5 * lag : 3;
    if (X.steady) most = X.steady.rate(most);
    to(C.axis, raw, line || held ? 8 + 6 * lag : 8); C.axis.v = clamp(C.axis.v, -most, most);
    const F = dir(C.axis.x), gg = clamp(C.vx * F[0] + C.vy * F[1], -3, 3), ga = clamp(-C.vx * F[1] + C.vy * F[0], -4, 4);
    if (first) { C.go.x = gg * 0.5; C.across.x = ga * 0.5; }
    to(C.go, gg, 5); to(C.across, ga, 5);
    watch(A, Bm);
    think();
  }

  function think() {
    const soon = sure ? due0 < 0.45 : Q.pre.x > 0.25;
    X.step(C.go.x, (sure && win) || toBall || -lev, soon);
    // On a double team the hands keep time with the turns.
    const s = sim && stateOf(spec), was = D2.n;
    driveTandem(tandemAt, D2, s, sim && sim.b.id, s && Number.isFinite(s.t) ? s.t : t, dseed);
    if (D2.n !== was && Q.tan.x > 0.5) {
      const mine1 = D2.kind === 0, odd = D2.n % 4 > 1;
      X.hands[0].kind = mine1 ? (odd ? "punch" : "ride") : "slide"; X.hands[0].t = 0; X.hands[0].n++;
      X.hands[1].kind = mine1 ? "ride" : odd ? "wrench" : "slide"; X.hands[1].t = 0; X.hands[1].n++;
    }
    for (const m of men) m.grips.step(X.hands[m.k], lockOf(), showOf(m.k), view);
  }

  const push = [[0, 0], [0, 0]], lane = [1, 1];
  function give(around) {
    let squeeze = 0;
    push[0][0] = push[0][1] = push[1][0] = push[1][1] = 0;
    const F = dir(C.axis.x);
    lane[0] = lane[1] = 1;
    palAt = null;
    if (pal && !out) {
      let best = (pal === mate ? 1.1 : 1.7) * size;
      const q = drawnAt(stateOf(spec), pal), qx = q.x / scale, qy = q.y / scale;
      for (const n of around) { const e = n.feet ? 9 : hypot2(n.x - qx, n.y - qy); if (e < best) { best = e; palAt = n; } }
    }
    for (const n of around) {
      // The man beside him on a double team belongs there.
      if (pal && !out && n === palAt && pal !== mate) continue;
      const d = hypot2(n.x - C.x.x, n.y - C.y.x), room = 1.5 + (n.r || 0.4);
      if (!out && d < room) squeeze = Math.max(squeeze, 1 - sat((d - 0.9) / (room - 0.9)));
      const S = n.span || spotSpan(n.x, n.y, (n.r || 0.4) * 0.75);
      // Room to rock toward each side.
      const rx = n.x - C.x.x, ry = n.y - C.y.x, lat = -rx * F[1] + ry * F[0];
      if (Math.abs(rx * F[0] + ry * F[1]) < 1.3 * unit) { const j = lat > 0 ? 0 : 1; lane[j] = Math.min(lane[j], ramp(Math.abs(lat), 0.8 * unit, 1.6 * unit)); }
      const bx = out ? 0 : Q.cx.x, by = out ? 0 : Q.cy.x;
      for (const m of men) {
        if (!m.span) continue;
        const v = shove(m.span, S, -(m.gx.x + bx), -(m.gy.x + by), n.feet ? 0.18 : 0.1);
        if (!v) continue;
        const g = n.gain ?? 0.65;
        push[m.k][0] += v[0] * g; push[m.k][1] += v[1] * g;
      }
    }
    const nd = out ? [Q.cx.x * 0.97, Q.cy.x * 0.97] : clampLen([(push[0][0] + push[1][0]) * 0.6, (push[0][1] + push[1][1]) * 0.6, 0], 0.45);
    for (const m of men) {
      const v = push[m.k], rest = out ? 1 : 0.75, f = dir(out ? m.yaw.x : C.axis.x + (m.k ? Math.PI : 0));
      to(m.up, clamp(-(v[0] * f[0] + v[1] * f[1]) * 0.9, 0, 0.1), 8);
      let g = [v[0] * rest, v[1] * rest, 0];
      if (!out) g = madd(g, F, -dot(g, F) * 0.6);
      g = clampLen(g, out ? 0.4 : 0.25);
      to(m.gx, g[0], 12); to(m.gy, g[1], 12);
    }
    to(Q.cx, nd[0], 10); to(Q.cy, nd[1], 10);
    to(Q.room, squeeze, 6);
    to(Q.left, lane[0], 6); to(Q.right, lane[1], 6);
  }

  let aside = null, part = null, palAt = null, palX = 0, palY = 0, palHX = 0, palHY = 0;
  const round = fol(), parted = fol();
  function leave(A, Bm, outcome) {
    if (first) api.step(A, Bm, null);
    out = outcome;
    how = outcome === "shed" ? "shed" : leaving(A, Bm);
    if (how === "shed" && api.holdFor.release < 0.3 && outcome !== "shed") how = "release";
    const L = dir(C.axis.x + Math.PI / 2), now = (Bm.x - A.x) * L[0] + (Bm.y - A.y) * L[1], d = now + 0.3 * ((Bm.vx - A.vx) * L[0] + (Bm.vy - A.vy) * L[1]);
    way = Math.abs(now) > 0.35 ? Math.sign(now) : sure && win && how === "shed" ? win : Math.abs(d) > 0.15 ? Math.sign(d) : -lev;
    // One running through the other goes round him, however it ended.
    const F = dir(C.axis.x), a0 = (Bm.x - A.x) * F[0] + (Bm.y - A.y) * F[1], a1 = a0 + 0.4 * ((Bm.vx - A.vx) * F[0] + (Bm.vy - A.vy) * F[1]);
    const through = how !== "off" && Math.min(a0, a1) < 0.5 && Math.abs(d) < 0.9;
    if (how === "shed" || through) {
      const W = outcome === "shed" && spec.byWay && spec.byWay(), agree = W ? W[0] * L[0] + W[1] * L[1] : 0;
      if (Math.abs(agree) > 0.3) way = Math.sign(agree);
      else if (!(sure && win) && spec.around && Math.abs(d) < 0.3 && Math.abs(now) < 0.3) {
        let lean = 0;
        for (const n of spec.around()) { const rx = n.x - Bm.x, ry = n.y - Bm.y, e = hypot2(rx, ry); if (e < 2.5) lean -= ((rx * L[0] + ry * L[1]) / (e || 1)) * (2.5 - e); }
        if (Math.abs(lean) > 0.3) way = Math.sign(lean);
      }
      aside = [L[0] * way, L[1] * way, 0];
    }
    if (how === "shed") {
      men[0].pitch.v += shedBy === "tug" ? 4 : 2.5; men[0].turn.v += way * 3; men[1].turn.v += way * -3;
    }
    [A, Bm].forEach((I, k) => {
      const m = men[k];
      m.yaw.x = m.y0; m.yaw.v = 0;
      m.off = [m.at[0] - m.gx.x - I.x, m.at[1] - m.gy.x - I.y, 0];
      // Far off his spot, he takes longer to get back to it.
      m.long = clamp(0.6 + (hypot2(m.off[0], m.off[1]) - 0.3) * 0.8, 0.6, 1);
      const ev = m.was ? clampLen([(m.at[0] - m.was[0]) / DT - m.gx.v, (m.at[1] - m.was[1]) / DT - m.gy.v, 0], 6) : [C.x.v, C.y.v, 0];
      m.ex = [{ x: m.at[0] - m.gx.x, v: ev[0] }, { x: m.at[1] - m.gy.x, v: ev[1] }];
      m.o.free = true; m.o.churn = 0;
    });
  }
  function exitAt(m, I, inp, z) {
    const F = dir(C.axis.x), L = dir(C.axis.x + Math.PI / 2), keep = 1 - smoother(ot / (m.long || 0.6));
    let g = madd([I.x, I.y, 0], m.off, keep);
    if (aside) {
      if (m.k === 0) {
        const [A, Bm] = inp, rel = [Bm.x - A.x + (men[1].off[0] - men[0].off[0]) * keep, Bm.y - A.y + (men[1].off[1] - men[0].off[1]) * keep, 0];
        const a0 = dot(rel, F), a1 = a0 + 0.25 * ((Bm.vx - A.vx) * F[0] + (Bm.vy - A.vy) * F[1]);
        const al = a0 * a1 <= 0 ? 0 : Math.min(Math.abs(a0), Math.abs(a1));
        const need = Math.max(0, 1.15 * size * (1 - ramp(al, 1.1, 1.9)) - dot(rel, L) * way);
        to(round, need, need > round.x ? 20 : 7);
      }
      // The defender keeps nearer his own path, which leads to the ball.
      g = madd(g, L, way * (m.k ? 0.4 : -0.6) * Math.min(round.x, (sure || !s0 ? 1.1 : 0.7) * size));
      // Thrown on past him.
      if (!m.k && how === "shed") g = madd(g, F, 0.15 * pulse(ot / 0.7));
    }
    const w = 12, iv = clampLen([I.vx, I.vy, 0], 7);
    to(m.ex[0], g[0] + (2 * iv[0]) / w, w); to(m.ex[1], g[1] + (2 * iv[1]) / w, w);
    // No faster than a man can go.
    const sp = hypot2(m.ex[0].v, m.ex[1].v), top = Math.max(6, hypot2(iv[0], iv[1]) + 1.8);
    if (sp > top) { m.ex[0].v *= top / sp; m.ex[1].v *= top / sp; }
    return [m.ex[0].x, m.ex[1].x, z];
  }
  function parting() {
    const U = spanOf(poses[0]), V = spanOf(poses[1]), d = norm([V.a[0] + V.b[0] - U.a[0] - U.b[0], V.a[1] + V.b[1] - U.a[1] - U.b[1], 0], dir(C.axis.x));
    if (!aside) return d;
    const al = dot(d, aside), far = hypot2(poses[1].p[1][0] - poses[0].p[1][0], poses[1].p[1][1] - poses[0].p[1][1]);
    return norm(madd(d, aside, Math.max(0, 0.7 - al) * (1 - ramp(far, 1.5, 2.2))), aside);
  }

  // Hip height at which the knees bend `deg` over his base.
  function heightFor(m, deg, back, wide, stag) {
    const Lg = SIDES[0].leg, k = m.P.k, a = Lg.lu * k, c = Lg.ll * k;
    const r = Math.sqrt(a * a + c * c + 2 * a * c * Math.cos(deg * RAD));
    let z = 0;
    for (const S of SIDES) {
      const u = (-0.04 - back + S.sg * m.lead * m.stag * stag) * k, v = (m.width * wide - 0.13) * k;
      z += Math.sqrt(Math.max(0.3, r * r - u * u - v * v)) + (0.105 + Math.max(0, -u) * 0.12) * k;
    }
    return z / 2;
  }

  function pose(inp, around) {
    const V = X.now, K = (1 - 0.2 * sat(Q.room.x)) * (1 - 0.4 * Q.ease.x);
    const free = out ? smooth(ot / 0.45) : 0, live = 1 - free, ease = Q.ease.x;
    const dbl = sat(to(Q.dbl, !out && (helper || (name === "double" && !rec)) ? 1 : 0, 8));
    if (helper && !out) lev = -helper;
    if (first) { Q.lev.x = lev; if (helper || (name === "double" && !rec)) Q.dbl.x = 1; }
    const two = line ? (first ? Q.dbl.x : dbl) : 0, solo = 1 - 0.45 * two;
    // Turns taken with the second blocker. `tan`: how much they rule.
    const real = !!pal && pal !== mate && line && !out;
    const tan = sat(to(Q.tan, real ? 1 : 0, 8)) * ramp(t, 0.25, 0.5);
    // The jolt of a ball carrier piling in, which their own fighting gives way to.
    const J = X.pile && X.pile.on ? X.pile : null, own = (1 - 0.85 * tan) * (J ? 1 - 0.5 * J.w : 1), tj = tan;
    // Thrown about, the ground they cover and the turns they take hold.
    const S = X.steady, ownS = 1 - 0.85 * tan;
    let dl = D2.lead * tj, dm = D2.mate * tj, db = D2.both * tj, dk = D2.back * tj;
    if (S) {
      const tj1 = tan * (J ? 1 - 0.3 * J.w : 1), kp = S.keep;
      dl = turns[0] += (D2.lead * tj1 - turns[0]) * kp; dm = turns[1] += (D2.mate * tj1 - turns[1]) * kp;
      db = turns[2] += (D2.both * tj1 - turns[2]) * kp; dk = turns[3] += (D2.back * tj1 - turns[3]) * kp;
    }
    const alt = dl - dm;
    const lv = to(Q.lev, lev, 6);
    const flow = to(Q.flow, clamp(C.across.x * play / 2.5, -1, 1.2), 5);
    // Travelling fast, the pair has less to spare for shoving about.
    const calm = to(Q.calm, 1 - 0.2 * ramp(hypot2(C.vx, C.vy), 1.8, 4.5), 6);
    // Working across at pace, they surge and stall along the way.
    const work = to(Q.work, out ? 0 : ramp(Math.abs(C.across.x), 1.3, 3), 5), flowWay = C.across.x >= 0 ? 1 : -1;
    const blow = 1 - ramp(t, 0.35, 0.6), G = lerp(K * calm, 1, blow) * unit, KB = lerp(K, 1, blow);
    const surge = to(Q.surge, V[SURGE] * G * ownS + (0.1 * dl + 0.06 * dm + 0.14 * db - 0.14 * dk) * unit + to(Q.push, out ? Q.push.x : T.push * unit * ramp(t, 0.2, 1.4) * (1 - sat(Q.room.x)), 6) + (J ? J.surge * unit : 0), 30);
    const across1 = (V[SWAY] * 0.5 + X.rock * 0.8) * ownS;
    const lag = to(Q.lag, X.trade * flowWay * 0.2 * work * unit, 18);
    const sway = to(Q.sway, across1 * G * (1 - 0.3 * two) * lerp(0.55, 1.2, across1 > 0 ? Q.left.x : Q.right.x) - lv * alt * 0.12 * unit + (J ? J.sway * unit : 0), 30) + lag;
    let twist = to(Q.twist, V[TWIST] * K * calm * solo * ownS + lv * alt * 0.12 + (J ? J.twist : 0), 30);
    const open = to(Q.open, V[OPEN] * (0.6 + 0.4 * K) * unit * ownS + (0.03 * Math.max(0, -alt) - 0.06 * Math.max(0, alt) + 0.02 * dk - 0.03 * tan - 0.03 * Math.abs(X.trade)) * unit + 0.03 * ease + (J ? J.open * unit : 0), 30);
    const slipX = to(Q.slip, V[SLIP] * G * solo, 30);
    // Less of it where the exchange itself is already carrying him that way.
    const carried = (slipX - lv * Q.sway.x * 0.3) / (0.15 * unit);
    const trade = to(Q.trade, X.trade * STAGE.trade * trades * unit * (0.85 + 0.15 * K) * (1 - two) * (1 - 0.5 * sat(carried * Math.sign(X.trade))), 24) * live;
    // Opened to the quarterback's eyes.
    let stage = 0, seen = 0;
    const eye = eye0 && !out ? eyeOf(stateOf(spec), scale, eyeAt) : null;
    if (eye) {
      seen = endOn(eye, C.x.x, C.y.x, C.axis.x) * (1 - two); stage = openBy(eye, C.x.x, C.y.x, C.axis.x, -lev) * seen * T.stage;
      if (real) stage = tandemTurn(eye[0], eye[1], inp[1].x, inp[1].y, helper);
    }
    else if (out) stage = Q.stage.x;
    if (first) Q.stage.x = stage;
    if (S) twist = S.turn(C.axis.x + Q.stage.x, twist);
    const F0 = dir(C.axis.x), L0 = dir(C.axis.x + Math.PI / 2), ax = C.axis.x + to(Q.stage, stage, 7) + twist, F = dir(ax), L = dir(ax + Math.PI / 2);
    // On a double team the defender stands between the two blockers.
    let sh0 = 0, fo0 = 0;
    if (pal && line && !out) {
      const [A, Bm] = inp, q = drawnAt(stateOf(spec), pal), mx = (A.x + (q.x / scale)) / 2 - C.x.x, my = (A.y + (q.y / scale)) / 2 - C.y.x;
      // A guessed partner stays near his own spot, and so does he.
      const most = pal === mate ? 0.12 : 0.45;
      sh0 = clamp((mx * L0[0] + my * L0[1]) * 0.9 + ((Bm.x - C.x.x) * L0[0] + (Bm.y - C.y.x) * L0[1]) * 0.1, -most, most);
      // And up on the ground the simulation gives the three of them.
      fo0 = (pal === mate ? 0.05 : 0.15) * size;
    }
    if (first) { Q.share.x = sh0; Q.fore.x = fo0; }
    const c = madd(madd([C.x.x + Q.cx.x, C.y.x + Q.cy.x, 0], F0, surge + to(Q.fore, fo0, 6)), L0, sway + to(Q.share, sh0, 6));
    // Each head goes past the other's. On a double team he takes his half.
    const half = lerp(clamp((T.half + dealt * 0.04) * size + slipX, 0.16 * unit, (T.half + 0.1) * size) + Q.give.x, (0.34 + dealt * 0.03 + 0.08 * sat(Q.tan.x)) * size + Q.give.x + alt * 0.2 * unit, two) * live;
    const off1 = sure && win ? 0.12 * size * sat(Q.pre.x) * win * live : 0;
    const gap = Q.fit.x;
    // Shown past the blocker, with the blocker's pads still in front of
    // most of him.
    let side = 0;
    if (eye && seen > 0.001) {
      const lat = off1 - lv * half, dx = F[0] * gap + L[0] * lat + men[1].gx.x - men[0].gx.x, dy = F[1] * gap + L[1] * lat + men[1].gy.x - men[0].gy.x;
      side = across(eye, c[0], c[1], dx, dy, -lev, pads, T.stage, 0.12 * unit * sat(Q.pre.x)) * seen;
      const ex = c[0] - eye[0], ey = c[1] - eye[1], el = hypot2(ex, ey) || 1;
      // Along the pair's own cross line, which keeps the pads' spacing.
      side /= Math.max(0.5, (-ey * L[0] + ex * L[1]) / el);
      side = clamp(side, -0.45 * unit, 0.45 * unit);
    }
    if (first) Q.side.x = side;
    // Each exchange works him out past that and back in.
    let shift = (to(Q.side, side, 20) - lv * trade * (trade > 0 ? 0.8 : 1)) * live;
    if (S && !out) shift += S.shift(off1 - lv * half + shift) - (off1 - lv * half + shift);
    if (eye) {
      const ex = c[0] - eye[0], ey = c[1] - eye[1], el = hypot2(ex, ey) || 1, lat = off1 - lv * half + shift;
      const by = ((-ey * (F[0] * gap + L[0] * lat) + ex * (F[1] * gap + L[1] * lat)) / el);
      if (Math.abs(by) > 0.08 * unit) shown = by > 0 ? 1 : -1;
      view = 1 - ramp(Math.abs(wrap(C.axis.x - Math.atan2(ey, ex))), 0.9, 1.5);
      for (const m of men) {
        const G1 = m.grips, s = sideShown(m.k), w = first ? 1 : 0.12;
        G1.sx += ((-ey / el) * s - G1.sx) * w; G1.sy += ((ex / el) * s - G1.sy) * w;
      }
    }

    for (const m of men) {
      const k = m.k, P = m.P, I = inp[k], o5 = k ? XB : XA, go = clamp(C.go.x * m.s, -2, 2);
      let pg = V[o5] * KB * own, kg = V[o5 + 1] * KB * own, tg = V[o5 + 2] * K * solo * own, rg = V[o5 + 3] * K * m.s * (1 - 0.4 * two) * own;
      // Shoulders tip against the trade, so that the hips travel with it.
      const tr1 = (trade / (STAGE.trade * unit)) * (out ? 0 : 1);
      rg += (k ? lv * 0.08 : -lv * 0.1) * tr1 * m.s; if (!k && !line) pg += 0.03 + 0.04 * Math.abs(tr1); tg += (k ? -0.2 : 0.12) * lv * tr1;
      if (tan > 0.001) {
        if (!k) { pg += 0.26 * dl - 0.12 * dm - 0.06 * dk; kg += 8 * dl - 3 * dm; tg += -lv * 0.3 * alt; rg += -lv * 0.22 * alt; }
        else { pg += -0.14 * dl - 0.04 * dm - 0.1 * db + 0.22 * dk; kg += -4 * dl + 6 * dk; tg += lv * 0.22 * alt; rg += -lv * 0.28 * alt * m.s; }
      }
      if (work > 0.01) {
        // Leaning into the way they go, and fighting it.
        const st = X.trade * work;
        rg += flowWay * m.s * (0.1 * work + 0.14 * st) + 0.08 * m.feet.swing * work; pg += 0.1 * st * (k ? -1 : 1); kg += 6 * Math.abs(st); tg += 0.25 * st * flowWay + 0.12 * m.feet.swing * work;
      }
      // Settled shape of this technique.
      // Giving ground he still braces into it.
      let lean = m.lean + (go > 0 ? 0.04 : k && hard ? -0.03 : 0.02) * clamp(go, -1.5, 1.5) - 0.08 * ease + 0.02 * Math.sin(t * (2 + drift[1]) + drift[2] + k * 2);
      let knee = m.knee + 2 * clamp(go, -1, 1.5) + 4 * sat(Math.abs(C.across.x) / 2.5) - 6 * ease;
      let turn = m.blade, hips = 0, roll = m.cant;
      const mine = lv * m.s; // the side of himself he is offset toward
      if (!k) {
        // Shoulders and hips turn down the track; more as the pair flows.
        const tr = T.turn * (name === "down" ? -play : play) * (0.9 + 0.3 * sat(flow)) * (flow < -0.3 ? 0.4 : 1) * (1 - 0.5 * two);
        hips = tr; turn += tr * 0.75;
        // Off to one side, he angles in and leans his head across.
        if (name === "reach") { roll += 0.08 * play; hips += 0.1 * play; turn -= mine * 0.15; }
        else if (name === "kick" || name === "down") { turn -= mine * 0.3; hips = -mine * 0.2; roll -= 0.06 * mine; }
        else if (name === "zone") { turn -= mine * 0.15; hips -= mine * 0.05; }
        else { turn -= mine * 0.2; hips = -mine * 0.1; roll += 0.04 * mine; }
        turn = lerp(turn, -mine * (0.08 + 0.22 * sat(Q.tan.x)) + tr * 0.5, two); hips = lerp(hips, tr * 0.6 - mine * 0.15 * sat(Q.tan.x), two); roll = lerp(roll, m.cant * 0.5 - 0.03 * mine, two); 
        knee += 5 * tan; // under the defender's pads, so that he shows over them
        if (name === "draw") { const on = ramp(t, 0.5, 1.1); lean += 0.05 * on; turn -= mine * 0.2 * on; }
      } else {
        // He squares up to the half he is hit on and fights back across.
        turn -= mine * 0.2 * (1 - two); roll += 0.04 * mine * (1 - two);
        hips = -play * T.turn * 0.4 * sat(flow + 0.3) - mine * 0.1 * (1 - two);
        if (name === "kick") lean -= 0.05 * (1 - ramp(t, 0.1, 0.7));
        lean -= 0.02 * dbl + 0.03 * tan; knee -= 3 * dbl + 8 * tan;
        turn += (sure && win ? win : toBall || -lev) * 0.25 * Q.pre.x;
      }
      if (out) {
        const x = ramp(ot, 0, 0.5);
        if (how === "shed") {
          if (k) { pg += -0.1 * x; kg += -4 * x; tg += -way * 0.3 * pulse(ot / 0.5); rg += -way * 0.12 * pulse(ot / 0.6); }
          else { pg += (shedBy === "tug" ? 0.25 : 0.15) * pulse(ot / 0.6) - 0.15 * ramp(ot, 0.4, 0.8); kg += 4 * pulse(ot / 0.5); tg += way * 0.4 * x; rg += -way * 0.12 * pulse(ot / 0.6); }
        } else { pg += (how === "off" && !k ? -0.1 : -0.2) * x; kg += -8 * x; }
        // Let go at a run, the defender comes up into his stride.
        if (k) { const go1 = ramp(hypot2(I.vx, I.vy), 2, 4.5) * x; pg = lerp(pg, 0.3 - lean, go1); kg = lerp(kg, -12, go1); }
        turn *= live; hips *= live; roll *= live;
      }
      const jm = J ? J.men[k] : null, jw = J ? J.w : 0;
      if (jm) { pg += jm.pitch; kg += jm.knee; tg += jm.turn; rg += jm.roll; }
      const load = to(m.load, out ? 0 : m.feet.load, 14);
      // Held, the blocker keeps driving forward and both keep their knees bent.
      const pitch = clamp(lean - m.up.x * (k ? 0.6 : 1) + to(m.pitch, pg, 28, 0.9), lerp(k ? lerp(0.2, 0.4 - 0.06 * tan, 1 - blow) : T.lean - 0.07, 0.2, Math.max(free, jw)), 0.86 + 0.1 * jw);
      const bend = clamp(knee + to(m.bend, kg, 22, 0.9), lerp(k ? 46 - 6 * tan : T.knee - 4, 40, Math.max(free, jw)), 76 + 8 * jw);
      const tw = to(m.turn, clamp(turn + tg, -0.95, 0.95), 26, 0.9), hp = to(m.hips, hips, 8);
      // Each tips his shoulders out so the helmets pass.
      const rl = clamp(to(m.roll, roll + rg + mine * (0.06 + 0.16 * Q.duck.x) * live + load * 0.06 + clamp(C.across.x * m.s, -2, 2) * 0.03, 26, 0.9), -0.4 - 0.1 * jw, 0.4 + 0.1 * jw);
      let yaw = ax + (k ? Math.PI : 0);
      if (out) {
        let goal = m.y0;
        if (how === "shed") goal = k ? (Number.isFinite(I.yaw) ? I.yaw : m.y0) : m.y0 + way * 0.8 * ramp(ot, 0.05, 0.6);
        else if (how === "off" && !k && hypot2(I.vx, I.vy) > 1) goal = Math.atan2(I.vy, I.vx);
        // Running off, he starts round at once, so that the handover has
        // less of a turn left to make.
        else if (k && how === "release" && Number.isFinite(I.yaw) && Math.abs(wrap(I.yaw - m.y0)) > 0.8) goal = I.yaw;
        else if (k && hypot2(I.vx, I.vy) > 1.5) goal = Number.isFinite(I.yaw) ? I.yaw : Math.atan2(I.vy, I.vx);
        const top = k && how !== "shed" ? 5.5 : 4;
        m.yaw.v = clamp(m.yaw.v + (wrap(goal - m.yaw.x) * 50 - m.yaw.v * 14) * DT, -top, top); m.yaw.x += m.yaw.v * DT;
        yaw = m.yaw.x;
      } else m.y0 = yaw;
      const base = yaw + hp, f = dir(base), l = dir(base + Math.PI / 2);

      const o = m.o;
      const back = to(m.back, out ? 0.04 : (k ? 0.2 + 0.05 * sat(go) - (hard ? 0 : 0.02) * sat(-go) : T.back * (0.95 + 0.15 * sat(go)) * (1 - 0.4 * ease)) * (1 - 0.4 * sat(Math.abs(C.across.x) / 3)), 8);
      const wide = to(m.wide, (1 - 0.15 * sat(Q.room.x)) * (k ? 1 : 1 - 0.2 * two), 6);
      o.clocked = dbl > 0.5;
      if (first) { m.back.x = k ? 0.2 : T.back * 0.95; }
      o.back = first ? m.back.x : back; o.wide = wide; o.stag = 1 - 0.6 * sat(Math.abs(C.across.x) / 2.5);
      to(m.bob, 0, 18, 0.6);
      m.bendNow = bend;
      const zg = heightFor(m, bend, o.back, wide, o.stag) + m.trim.x;
      if (first) m.z.x = zg;
      const z = to(m.z, zg, 18) + m.bob.x * 0.5;

      const g = m.fig;
      // Hips stay under the pads; the upper back carries the lean.
      g.hip = tipped(yaw, pitch * 0.85, rl * 0.5, hp + (tw - hp) * 0.3);
      g.chest = tipped(yaw, pitch * 1.08, rl, tw);
      g.yaw = base;
      // Eyes: the blocker's up through his man, the defender's in the backfield.
      let look = yaw + tw * 0.6 + mine * (k ? 0.15 : 0.3), lz = (k ? -0.2 : -0.15) + (k ? -0.8 * Math.min(0, pg) : 0);
      if (!k && name === "reach") look = yaw + tw * 0.8 + play * 0.1;
      if (k && !out) {
        const s = sim && stateOf(spec), cr = s && carrierOf(s);
        const aim = cr ? clamp(wrap(Math.atan2(cr.y / scale - m.at[1], cr.x / scale - m.at[0]) - yaw), -0.7, 0.7) : 0;
        look = yaw + lerp(tw * 0.5, aim, 0.6 * ramp(t, 0.15, 0.5));
      }
      if (!k && lookAt !== null && !out) look = yaw + clamp(wrap(lookAt - yaw), -0.8, 0.8);
      if (first) m.look.x = wrap(look - yaw);
      look = yaw + to(m.look, wrap(look - yaw), 9);
      // Each head slips past the other's.
      const slip = (k ? -lv : lv) * live;
      if (jm) { look += jm.look; lz += jm.nod; }
      g.head = lookFrame(g.chest, dir(look, lz), 1.2, madd(mix(upOf(g.chest), UP, 0.8 + 0.2 * Q.duck.x), L, (0.7 + 1.0 * Q.duck.x) * slip + (jm ? jm.tilt : 0)));

      // Shoulders on their mark, hips hung back from them.
      g.pos = [0, 0, z];
      for (const S of SIDES) g.hands[S.i].at = m.hands[S.i].rel ? add(g.pos, m.hands[S.i].rel) : madd(madd([0, 0, z + 0.35], dir(yaw), 0.8), dir(yaw + Math.PI / 2), 0.2 * S.sg);
      setTrunk(P, g);
      const sh = mid(P);
      let at;
      if (out) at = exitAt(m, I, inp, z);
      else {
        // The defender swings out round a blocker who stays nearer his spot.
        const mineShare = k ? -0.6 * (1 - two) - 0.6 * tan : 0.4 + 0.6 * two - 0.6 * tan;
        const mark = madd(madd(c, F, -m.s * gap / 2), L, lv * half * mineShare + (k ? off1 + shift * 0.6 : -shift * 0.4));
        at = [mark[0] - sh[0] + l[0] * load * 0.03, mark[1] - sh[1] + l[1] * load * 0.03, z];
        if (jm) { at[0] += (L[0] * jm.slip + F[0] * m.s * jm.fore) * unit; at[1] += (L[1] * jm.slip + F[1] * m.s * jm.fore) * unit; }
      }
      g.pos = [at[0] + m.gx.x, at[1] + m.gy.x, z];
      for (const S of SIDES) { const h = g.hands[S.i].at; g.hands[S.i].at = [h[0] + g.pos[0], h[1] + g.pos[1], h[2]]; }
      moveTrunk(P, g);
      m.f = f; m.l = l; m.base = base; m.go = go;
    }

    // Hold the trunks the wanted distance apart, and the helmets clear.
    if (!out) {
      measure(room);
      const want = Math.max(0.03 * unit, gap0 + open);
      // Closing along the axis gains less where the two meet at a slant.
      const tl = hypot2(room.tx, room.ty) || 1, slant = clamp((room.tx * F[0] + room.ty * F[1]) / tl, 0.5, 1);
      const err = (room.trunk - want) / slant;
      let move = first ? -clamp(err, -0.5, 0.5) : clamp(-err * (err < 0 ? 0.5 : 0.35), -0.035, 0.05);
      const duck = 1 - ramp(room.head, 0.02, 0.14 * unit);
      if (first) Q.duck.x = duck; else to(Q.duck, duck, 10);
      // Helmets in the way: each gives a little more ground sideways.
      Q.give.x = clamp(Q.give.x + (room.head < 0.04 * unit && err > 0.02 ? 0.006 : room.head > 0.1 * unit ? -0.002 : 0), 0, 0.1 * unit);
      const clear = 0.01 * unit - room.head;
      if (clear > 0) move = Math.max(move, first ? clear : Math.min(clear * 1.3, 0.06));
      const next = clamp(Q.fit.x + move, 0.3, 1.2 * unit);
      move = next - Q.fit.x; Q.fit.x = next;
      men[0].fig.pos = madd(men[0].fig.pos, F, -move / 2); men[1].fig.pos = madd(men[1].fig.pos, F, move / 2);
      if (S) {
        const p = men[0].fig.pos, q = men[1].fig.pos, by = S.hips(q[0] - p[0], q[1] - p[1]);
        if (by) {
          const hx = (q[0] - p[0]) / 2, hy = (q[1] - p[1]) / 2, cs = Math.cos(by) - 1, sn = Math.sin(by), ex = hx * cs - hy * sn, ey = hx * sn + hy * cs;
          p[0] -= ex; p[1] -= ey; q[0] += ex; q[1] += ey;
        }
      }
      if (first) {
        for (let i = 0; i < 4; i++) {
          for (const m of men) moveTrunk(m.P, m.fig);
          measure(room);
          let d = clamp(Math.max(want - room.trunk, 0.01 * unit - room.head), -0.3, 0.3);
          const nx = clamp(Q.fit.x + d, 0.3, 1.2 * unit); d = nx - Q.fit.x; Q.fit.x = nx;
          men[0].fig.pos = madd(men[0].fig.pos, F, -d / 2); men[1].fig.pos = madd(men[1].fig.pos, F, d / 2);
        }
      }
    } else {
      const want = parting();
      part = part ? norm(mix(part, want, 0.12), want) : want;
      const need = clamp(pressing(poses[0], poses[1], part, 0.05), 0, 0.6);
      const ap = Math.max(0, to(parted, need, need > parted.x ? 22 : 8), Math.min(need - 0.08, parted.x + 0.02));
      men[0].fig.pos = madd(men[0].fig.pos, part, -ap / 2); men[1].fig.pos = madd(men[1].fig.pos, part, ap / 2);
    }
    for (const m of men) { m.was = first ? null : m.at; m.at = m.fig.pos; moveTrunk(m.P, m.fig); m.span = spanOf(m.P); }

    for (const m of men) {
      const g = m.fig, P = m.P, o = m.o, other = men[1 - m.k];
      let vel = out ? clampLen([m.ex[0].v, m.ex[1].v, 0], 6) : clampLen(madd(madd([C.x.v, C.y.v, 0], F0, Q.surge.v * 0.5 + Q.fore.v * 0.8), L0, Q.sway.v * 0.5 + Q.share.v * 0.8 + lv * Q.slip.v * (m.k ? -0.4 : 0.25) + Q.lag.v * 0.6 - lv * Q.trade.v * (m.k ? 0.4 : -0.2)), 5);
      if (out) o.wall = null;
      else {
        const W = m.wall, A0p = men[0].fig.pos, B0p = men[1].fig.pos, keep = 0.16 * unit;
        W[0] = (A0p[0] + B0p[0]) / 2 - F[0] * m.s * keep; W[1] = (A0p[1] + B0p[1]) / 2 - F[1] * m.s * keep; W[2] = F[0] * m.s; W[3] = F[1] * m.s;
        o.wall = W;
      }
      if (first) m.feet.init(spec.enter && spec.enter[m.k], g.pos[0], g.pos[1], m.base, o);
      o.others.length = 0;
      if (!first) for (let i = 0; i < 2; i++) { const p = other.feet.spot(i); o.others.push([p[0], p[1], 0.4 * size]); }
      for (const n of around) {
        if (Math.abs(n.x - g.pos[0]) > 2 || Math.abs(n.y - g.pos[1]) > 2) continue;
        if (n.feet) for (const p of n.feet) o.others.push([p[0], p[1], 0.4]); else if (n !== palAt) o.others.push([n.x, n.y, 0.7]);
      }
      if (!out) o.churn = sat((m.k ? T.churnB : T.churn) * (1 - 0.6 * ease) + ((V[SURGE] > 0.05) === !m.k ? 0.3 : 0));
      o.heel = out ? 0 : (m.k ? 0.06 : 0.12) + 0.12 * sat(m.go);
      o.tempo = m.tempo; o.drag = out ? lerp(0.74, 0.8, ramp(ot, 0, 0.3)) : lerp(0.74, 0.7, work); o.held = !out; o.work = work;
      const feet = m.feet.update(g.pos[0], g.pos[1], vel[0], vel[1], m.base, o);
      if (m.feet.landed >= 0) m.bob.v = Math.max(-1 - work, m.bob.v - 0.7 - 0.8 * work);
      let drop = 0, fit = 0;
      const Lg = SIDES[0].leg, lu = Lg.lu * P.k, ll = Lg.ll * P.k, span = Math.sqrt(lu * lu + ll * ll + 2 * lu * ll * Math.cos(m.bendNow * RAD));
      for (const S of SIDES) {
        const h = P.p[S.leg.a], a = feet[S.i].out.at, max = (lu + ll) * 0.975, hd = Math.min(max * 0.97, hypot2(a[0] - h[0], a[1] - h[1]));
        drop = Math.max(drop, h[2] - a[2] - Math.sqrt(max * max - hd * hd));
        fit += (a[2] + Math.sqrt(Math.max(0.2, span * span - hd * hd)) - h[2]) / 2;
      }
      // Settle where the knees really bend that much.
      const trim = clamp(m.trim.x + fit, -0.12, 0.12);
      if (first) { m.trim.x = trim; m.z.x += trim; g.pos = [g.pos[0], g.pos[1], g.pos[2] + trim]; drop -= trim; }
      else to(m.trim, trim, 5);
      to(m.drop, clamp(drop, 0, 0.1), 20);
      g.pos = [g.pos[0], g.pos[1], g.pos[2] - Math.max(0, m.drop.x)];
      moveTrunk(P, g);
      for (const S of SIDES) {
        const ft = feet[S.i].out, h = P.p[S.leg.a];
        const wf = clamp(((ft.at[0] - h[0]) * m.l[0] + (ft.at[1] - h[1]) * m.l[1]) * S.sg, -0.15, 0.5);
        ft.pole = norm(add(madd(m.f, m.l, (0.3 + wf * 0.8) * S.sg), [0, 0, 0.2]));
        setLeg(P, S, ft); P.planted[S.i] = ft.planted;
      }
    }
    // Doubled, the defender puts his other hand on the second man.
    const palOn = !!palAt && pal !== mate && !out && line && !!palAt.span;
    if (palOn) {
      const px = lerp(palAt.span.a[0], palAt.span.b[0], 0.8), py = lerp(palAt.span.a[1], palAt.span.b[1], 0.8);
      const hx = palAt.span.a[0], hy = palAt.span.a[1];
      if (Q.mate.x < 0.01) { palX = px; palY = py; palHX = hx; palHY = hy; }
      else { palX += (px - palX) * 0.5; palY += (py - palY) * 0.5; palHX += (hx - palHX) * 0.5; palHY += (hy - palHY) * 0.5; }
    }
    to(Q.mate, palOn ? 1 : 0, 9);
    for (const m of men) {
      const o = men[1 - m.k];
      const face = clamp(trunkAngle(o.P, sub(mid(m.P), o.P.p[4])), -1.2, 1.2);
      for (const S of SIDES) {
        const h = m.hands[S.i];
        if (m.k) h.pal += clamp((palOn && S.sg === Math.sign(lv || 1) ? 1 : 0) - h.pal, -0.06, 0.07);
        hand(m, o, S, F, L, face, lv, dbl, smooth(h.pal));
      }
    }
    for (const m of men) finish(m.P);
  }

  function hand(m, o, S, F, L, face, lv, dbl, onPal) {
    const P = m.P, i = S.i, h = m.hands[i], k = m.k;
    const lat = mul(L, S.sg * m.s), fw = mul(F, m.s), so = P.p[S.arm.a];
    const reach = (S.arm.lu + S.arm.ll) * P.k * 0.95 + 0.08 * P.k;
    let at, q, pole, curl = 0.5;
    if (!out) {
      const H = m.grips.place(i, o.P, face, so, reach * 0.97, 0.005 * P.k);
      at = [H.p[0], H.p[1], H.p[2]];
      const en = [H.n[0], H.n[1], H.n[2]];
      const n = norm(madd(mul(en, -1), fw, 0.25));
      const over = Math.max(H.top, H.rim);
      const fd = norm(reject(madd(madd(UP, fw, 0.6 + over), lat, -0.15 - 0.3 * over), n), UP);
      pole = k ? norm(madd(madd(mul(lat, 1.0), UP, -0.8 + 0.5 * H.busy + 0.4 * H.rim), fw, -0.2)) : norm(madd(madd(DOWN, lat, 0.45 + 0.3 * H.busy + 0.6 * H.rim), fw, -0.4));
      // Doubling, the inside arm is tucked against his partner.
      if (!k && dbl > 0.01 && S.sg === -Math.sign(lv || 1) && name !== "stalk") {
        const tuck = P.at(4, [0.16 * S.sg, 0.12, GIRTH[P.build].front + 0.12]);
        at = mix(at, mix(tuck, at, 0.8), dbl * 0.5 * (1 - sat(Q.tan.x)));
      }
      at = madd(madd(madd(madd(at, en, H.off * 0.6 * P.k), fw, -H.off * 0.7 * P.k), UP, H.up * P.k), lat, H.wide * P.k);
      if (onPal > 0.001) {
        // On the front of his shoulder, working there. Crowded, the
        // hand goes down onto his chest; stretched, to its near side.
        const w = Math.sin(t * 7 + i), low = ramp(0.62 * P.k - hypot2(so[0] - palX, so[1] - palY), 0, 0.4 * P.k) * 0.6;
        const qx = lerp(palX, palHX, low), qy = lerp(palY, palHY, low), dx = so[0] - qx, dy = so[1] - qy, dl = hypot2(dx, dy) || 1;
        const far = ramp(dl, 0.55 * P.k, 0.85 * P.k), skin = lerp(PAL.skin, 0.26, far) * P.k, wide1 = (lerp(PAL.out, 0, Math.max(far, low)) + 0.03 * w) * P.k;
        const on = [qx + (dx / dl) * skin + lat[0] * wide1, qy + (dy / dl) * skin + lat[1] * wide1, so[2] + (PAL.up - 0.06 * far - 0.2 * low + 0.03 * w) * P.k];
        at = mix(at, on, onPal);
      }
      const off = H.off;
      at = add(so, clampLen(sub(at, so), reach));
      q = handFrame(S, fd, n); curl = 0.55 - 0.3 * sat(off * 8);
      const iq = qi(P.q[4]);
      h.carry = { at: qrot(iq, sub(at, P.p[4])), q: qm(iq, q), pole: qrot(iq, pole) };
    } else {
      const cq = P.q[4], x = how === "shed" ? (k ? smooth(ot / 0.3) : smooth((ot - 0.08) / 0.4)) : smooth(ot / 0.3);
      const held = add(P.p[4], qrot(cq, h.carry.at));
      const sw = m.feet.swing * S.sg * 0.12;
      const rest = P.at(4, [0.3 * S.sg, -0.1 + sw * 0.5, GIRTH[P.build].front + 0.12 - sw]);
      const rq = handFrame(S, norm(add(fwdOf(cq), mul(upOf(cq), 0.3))), mul(leftOf(cq), -S.sg));
      const rp = norm(add(add(mul(upOf(cq), -1), mul(leftOf(cq), 0.6 * S.sg)), mul(fwdOf(cq), -0.4)));
      at = madd(mix(held, rest, x), lat, 0.05 * Math.sin(Math.PI * x));
      if (how === "shed" && k) {
        // The arm on the blocker's side clubs down over him, or both pull.
        const inner = S.sg === way;
        if (shedBy === "club" && inner) { const w = pulse(ot / 0.45); at = add(at, add(mul(UP, 0.3 * pulse(ot / 0.3) - 0.1 * pulse((ot - 0.2) / 0.3)), mul(fw, 0.15 * w))); }
        else if (shedBy === "tug") at = madd(at, fw, -0.12 * pulse(ot / 0.35));
      }
      q = slerp(qm(cq, h.carry.q), rq, x); pole = norm(mix(qrot(cq, h.carry.pole), rp, x), rp); curl = lerp(0.55, 0.4, x);
    }
    const near = sub(at, so), nl = len(near), least = (0.34 - 0.1 * onPal) * P.k;
    // Crowded against his own shoulder, the hand stays out in front of it.
    if (nl < least) at = madd(so, norm(madd(madd(near, fw, 1.2 * (least - nl)), lat, 0.6 * (least - nl)), fw), least);
    h.q = h.q ? slerp(h.q, q, 0.4) : q;
    const iq2 = qi(P.q[4]), rel = qrot(iq2, sub(at, P.p[4]));
    if (!h.sp) h.sp = rel.map(fol);
    // A hand that holds on rides with the body it holds.
    const ride = qrot(iq2, sub(o.P.p[4], P.p[4])), stick = out ? 0 : 0.8 * (1 - sat(m.grips.hands[i].off * 12)) * (1 - onPal);
    if (h.ride && stick > 0) for (let j = 0; j < 3; j++) h.sp[j].x += clamp(ride[j] - h.ride[j], -0.06, 0.06) * stick;
    h.ride = ride;
    const hw = out ? 32 : 40 + 20 * onPal;
    at = add(P.p[4], qrot(P.q[4], [to(h.sp[0], rel[0], hw), to(h.sp[1], rel[1], hw), to(h.sp[2], rel[2], hw)]));
    const ax1 = norm(sub(at, so), fw);
    // The elbow bends out and down, never along the arm.
    let pl = reject(madd(madd(pole, lat, 0.5), fw, -0.3), ax1);
    if (len(pl) < 0.2) pl = reject(add(lat, DOWN), ax1);
    pl = norm(pl, lat);
    if (h.pole) { const was = norm(reject(h.pole, ax1), pl); pl = norm(add(was, clampLen(sub(norm(madd(pl, was, 0.3), was), was), 0.1)), pl); }
    h.pole = pl;
    h.rel = sub(at, P.p[1]);
    setArm(P, S, { at, q: h.q, pole: h.pole, soft: 0.05 });
    const ax2 = norm(sub(P.p[S.hand], P.p[S.arm.b])), r0 = reject(qrot(P.q[S.arm.b], S.arm.H), ax2), r1 = reject(qrot(P.q[S.arm.a], S.arm.H), ax2);
    const raw = Math.atan2(dot(cross(r1, r0), ax2), dot(r1, r0));
    if (!h.tw) h.tw = fol(raw);
    const aim = Math.abs(wrap(raw - h.tw.x)) > 1.6 ? h.tw.x : raw;
    P.q[S.arm.b] = qm(qa(ax2, to(h.tw, clamp(aim, -1.1, 1.1), 18) - raw), P.q[S.arm.b]);
    P.curl[i] = curl; P.grip[i] = at;
  }
  return api;
}
