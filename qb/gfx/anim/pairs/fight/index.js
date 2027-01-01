// An engaged block. Pass protection is played in rep/. For any other
// block, authored exchanges (moves.js) are chosen by what the
// simulation shows and played on two planted, stepping bodies, with
// helmets kept clear and arms held in their own lanes.
//
// spec extras, all optional:
//   edge          the rusher is on the edge
//   out           +1 or -1: which of a's sides leads outside
//   shedIn()      seconds until the rusher is due to shed, if known
//   around()      other men nearby: [{ x, y, r, feet?, span?, gain? }]
//   run           a run block: only drives and holds
//   byWay()       world direction the poses underneath part along
//   urgent()      the rusher is about to hit the ball carrier
//   help()        side of a that a helper leans in from, or 0
//   odds()        0..1, how far the rusher is winning the rep
//   deal          { n, o }: this pair's turn in the snap, for variety
//   others()      names of the moves other pairs are playing
//   move          play only this move (for inspection)
//   rush          in pass protection, play this rush (for inspection)
import { Pose, SIDES, tipped, handFrame, finish, upOf, leftOf, fwdOf } from "../rig.js";
import { SHAPES, GIRTH, overlapNow } from "../body.js";
import { setTrunk, moveTrunk, setLeg, setArm, lookFrame } from "../poser.js";
import * as T_ from "../scratch.js";
import { add, sub, mul, madd, dot, len, mix, norm, clamp, lerp, sat, smooth, smoother, ramp, wrap, dir, rng, hash, reject, clampLen, cross, qa, qrot, qm, qi, slerp } from "../math.js";
import { onTrunkNow } from "../approaches/ik/common.js";
import { spanOf, spotSpan, shove } from "../space.js";
import { createSteps } from "./steps.js";
import * as MV from "./moves.js";
import { pickStyles } from "./styles.js";
import { rep } from "./rep/index.js";
import { isPassRep } from "./rep/read.js";
import { hypot2, hypot3 } from "../../../../js/gameday/hypot.js";

const DT = 1 / 60, UP = [0, 0, 1];
export const MOVES = { bull: MV.BULL, swim: MV.SWIM, rip: MV.RIP, speed: MV.SPEED, long: MV.LONG, club: MV.CLUB, duel: MV.DUEL, tug: MV.TUG, stone: MV.STONE, break: { ...MV.BREAK, dur: 0.9 }, drive: MV.driveMove(0, 1), push: MV.driveMove(1, 1) };

// A follower whose stiffness can change from step to step.
const fol = (x = 0) => ({ x, v: 0 });
function to(o, g, w, z = 1) {
  for (let i = 0; i < 2; i++) { o.v += ((g - o.x) * w * w - 2 * z * w * o.v) * (DT / 2); o.x += o.v * (DT / 2); }
  o.g = g;
  return o.x;
}
// Clamps with rounded corners `r` wide.
const soft = (x, lo, hi, r) => (x < lo + r ? lo + r * Math.exp((x - lo - r) / r) : x > hi - r ? hi - r * Math.exp((hi - r - x) / r) : x);
// Quick going out, slower coming back.
const snap = (o, g, fast, slow) => to(o, g, Math.abs(g) > Math.abs(o.x) ? fast : slow, 0.75);

// Trunk volumes for spacing: the fitted capsules plus the collar and a
// helmet that covers the whole shell and facemask.
const VOL = {};
for (const [b, S] of Object.entries(SHAPES)) {
  const big = b === "lineman";
  VOL[b] = {
    trunk: [...S.slice(0, 4).map((c) => ({ bone: c.bone, a: c.a, b: c.b, r: c.r - (big ? 0.02 : 0) })),
      { bone: 4, a: [-0.1, 0.37, 0.08], b: [0.1, 0.37, 0.08], r: big ? 0.14 : 0.12 }],
    head: { bone: 6, a: [0, 0.06, 0.0], b: [0, 0.01, 0.08], r: 0.145 },
  };
}
const blank = () => ({ a: T_.v3(), b: T_.v3(), r: 0.5 });
const cap = (o, P, c, pad = 0) => { P.atTo(o.a, c.bone, c.a); P.atTo(o.b, c.bone, c.b); o.r = c.r * P.k + pad; return o; };
const VA = { trunk: [0, 1, 2, 3, 4].map(blank), head: blank() }, VB = { trunk: [0, 1, 2, 3, 4].map(blank), head: blank() };
const vol = (o, P, tm) => { const V = VOL[P.build]; for (let i = 0; i < 5; i++) cap(o.trunk[i], P, V.trunk[i], tm / 2); cap(o.head, P, V.head); return o; };
// How far two upper bodies must part along `F` (unit, from A to B).
function crowding(A, B, F, hm) {
  let need = -1;
  const look = (x, y, rx, ry) => {
    const o = overlapNow(x, y);
    if (rx + ry - o.l < -0.3) return;
    // Solve along F directly, so that a touch from above cannot flip.
    const d = T_.subTo(CD, o.q, o.p), al = dot(d, F), R = rx + ry;
    const off = hypot3(d[0] - F[0] * al, d[1] - F[1] * al, d[2]);
    if (off < R) need = Math.max(need, Math.sqrt(R * R - off * off) - al);
  };
  for (const x of A.trunk) for (const y of B.trunk) look(x, y, x.r, y.r);
  const ra = A.head.r + hm, rb = B.head.r + hm;
  for (const y of B.trunk) look(A.head, y, ra, y.r);
  for (const x of A.trunk) look(x, B.head, x.r, rb);
  look(A.head, B.head, A.head.r + hm / 2, B.head.r + hm / 2);
  return need;
}
const CD = T_.v3();
const BODY = [0, 1, 2, 3].map(blank), OTHERS = [0, 1, 2].map(blank), FORE = blank(), UPPER = blank();
const ARM = { at: null, q: null, pole: null, soft: 0.05 };
const arm = (P, S, at, h) => { ARM.at = at; ARM.q = h.q; ARM.pole = h.pole; setArm(P, S, ARM); };
const ZERO = [0, 0, 0], CHAN = ["away", "up", "out"], DOWN = [0, 0, -1];
const pushOf = (o, x) => Math.max(0, to(o, Math.min(x, 0.16), x > o.x ? 30 : 12));

export function fight(spec) {
  if (!(spec.move && MOVES[spec.move]) && isPassRep(spec)) return rep(spec);
  const R = rng(hash(`fight|${spec.seed}`));
  const poses = spec.builds.map((b) => new Pose(b));
  const share = poses[1].mass / (poses[0].mass + poses[1].mass);
  const girth = poses.reduce((s, P) => s + GIRTH[P.build].front * P.k, 0);
  const size = (poses[0].k + poses[1].k) / 2.1 + (girth - 0.67) * 0.35;
  const grip = 0.4 + girth * 0.22;
  const pass = !spec.run;
  const lead0 = R() < 0.5 ? 1 : -1;
  const outward = spec.out || (R() < 0.5 ? 1 : -1);
  const edge = !!spec.edge;
  const style = pickStyles(R, edge, spec.deal);
  // The side of the blocker the rusher works on. `lead` moves the blocker
  // the other way.
  let works = edge || R() < 0.6 ? outward : -outward;
  const lead = pass ? -works : lead0;
  const half = pass ? style.b.half * (0.85 + R() * 0.2) : 0.15;
  const drift = [0.7 + R() * 1.9, R() * 6.28, 0.5 + R() * 1.5, R() * 6.28];
  const C = { x: fol(), y: fol(), axis: fol(), go: fol(), across: fol() };
  const pair = { surge: fol(), sway: fol(), twist: fol(), open: fol(), room: fol(), cx: fol(), cy: fol(), odds: fol(), duel: fol(), lead: fol(lead) };
  // -1 the blocker owns the rep, +1 the rusher does.
  const oddsNow = () => {
    if (!pass) return 0;
    if (spec.odds) return clamp(spec.odds() * 2 - 1, -1, 1);
    const due = spec.shedIn ? spec.shedIn() : Infinity;
    return clamp(0.9 - due * 0.6, -0.6, 1);
  };

  let t = 0, first = true, out = null, ot = 0, way = 1;
  let act = null, nextAct = 0.12 + R() * 0.25, nextMove = 0.35 + R() * 0.6, lastMove = "", broke = false, answer = false, count = 0;
  // Most pairs open with a move, staggered so that they do not all go at once.
  if (pass) { nextAct = 0.1 + R() * 0.15 + (spec.deal ? (spec.deal.n % 4) * 0.1 : 0); nextMove = R() < 0.8 ? nextAct : nextAct + 0.5; }
  const CV = [0, 0, 0];

  const men = poses.map((P, k) => {
    const S = SHAPES[P.build], st = k ? style.b : style.a, v = pass ? 1 : 0.5;
    const jit = (a) => (R() - 0.5) * a;
    const foot = R() < 0.5 ? 1 : -1, tilt = R() < 0.5 ? 1 : -1;
    return {
      k, P, s: k ? -1 : 1, r: { u: S[5].r * P.k, f: S[6].r * P.k }, st,
      // In this man's own frame. The rusher leans off the blocker's middle
      // and shows his chest that way.
      cant: st.cant * v * (k && pass ? -1 : tilt) * (0.7 + R() * 0.6),
      blade: st.blade * v * (pass ? (k ? -1 : 0.7 + tilt * 0.4) : tilt) * (0.7 + R() * 0.6),
      busy: st.busy * (0.9 + R() * 0.2), load: fol(),
      steps: createSteps(P, R, { width: (P.build === "lineman" ? 0.22 : 0.21) + (k ? -0.01 : 0.01) + st.wide * v + (pass && !k ? 0.02 : 0) + jit(0.03), stagger: (k ? 0.14 : 0.1) + st.stag * v + jit(0.04),
        lead: pass && edge && !k ? -outward : foot, dur: (pass ? 0.23 : 0.27) + R() * 0.05, lift: 0.06 + R() * 0.015, crisp: pass, rest: pass ? 0.75 * st.tempo : 1, splay: 0.14 + R() * 0.16 }),
      tempo: (0.94 + R() * 0.14) * st.tempo, lean: (pass ? (k ? 0.71 : 0.67) : (k ? 0.72 : 0.66) - 0.06) + st.lean * v + jit(0.08), hip: (pass ? 0.8 : 0.83) + st.hip * v + jit(0.04),
      pitch: fol(), rise: fol(), roll: fol(), turn: fol(), shift: fol(), hipS: fol(), bob: fol(), base: fol(), yaw: fol(), back: fol(), wide: fol(1), gx: fol(), gy: fol(), up: fol(), goalShift: 0, nextShift: 0.4 + R() * 0.6,
      hands: [0, 1].map(() => ({ h: fol(), a: fol(), gh: 0, ga: 0, fl: fol(), gf: 0, o: [fol(), fol(), fol()], carry: null, pole: null, push: [fol(), fol(), fol()] })),
      strikes: [null, null], burst: 0, nextHand: 0.1 + R() * 0.3, lastHand: 0, rel: [null, null],
    };
  });
  pair.surge.v = -0.8; men[0].pitch.v = -2.5; men[0].rise.v = -0.6; men[1].rise.v = -0.5;

  // Hand index of man k on move side `side`.
  const handOn = (k, side) => ((side > 0) === (k === 0) ? 0 : 1);

  // Moves no other pair is playing, where there are any.
  function fresh(pool) {
    const taken = spec.others ? spec.others() : [];
    const left = pool.filter((n) => !taken.includes(n));
    if (left.length || !pool.length) return left;
    const any = ["bull", "swim", "rip", "club", "long", ...(edge ? ["speed"] : [])].filter((n) => n !== lastMove && !taken.includes(n));
    return any.length ? [any[Math.floor(R() * any.length)]] : pool;
  }
  function choose() {
    if (spec.move) return { def: MOVES[spec.move], side: outward };
    if (spec.run) {
      // Whoever is winning drives.
      const side = Math.abs(C.across.x) > 0.5 ? Math.sign(C.across.x) : R() < 0.5 ? 1 : -1, by = R() < clamp(0.75 - C.go.x * 0.3, 0.4, 0.95) ? 0 : 1;
      return { def: R() < 0.2 ? MV.STONE : MV.driveMove(by, 0.6 + 0.4 * sat(Math.abs(C.go.x) / 1.5)), side };
    }
    const go = C.go.x, due = spec.shedIn ? spec.shedIn() : Infinity, odds = pair.odds.x;
    if (!broke && due < 0.75) {
      broke = true;
      // The move that wins goes the way he will come out.
      const W = spec.byWay && spec.byWay(), L = dir(C.axis.x + Math.PI / 2), agree = W ? W[0] * L[0] + W[1] * L[1] : 0;
      const side = Math.abs(agree) > 0.3 ? Math.sign(agree) : works;
      won = works = side;
      if (due < 0.5) return { def: MV.BREAK, side, gain: 1.1 };
      const name = fresh(style.b.moves.filter((n) => n !== lastMove))[0] || style.b.moves[0];
      return { def: MV.finisher(MOVES[name]), side, gain: 1.15 };
    }
    const pressured = clamp(0.5 + odds * 0.4 - go * 0.1, 0.1, 0.92);
    let side = R() < (edge ? 0.8 : 0.65) ? works : -works;
    if (!edge && Math.abs(C.across.x) > 0.8) side = Math.sign(C.across.x);
    // Moves go off the shoulder he is already working on; now and then he
    // crosses the blocker's face to the other.
    const over = !edge && count > 0 && R() < 0.35;
    if (answer) {
      // The blocker takes the rep back.
      answer = false;
      const n = style.a.answers[Math.floor(R() * 3)];
      return { def: n === "drive" ? MV.driveMove(0, 1.1 + 0.3 * sat(-odds)) : MOVES[n], side: -lastSide, gain: 1.1 };
    }
    if (t >= nextMove && (count === 0 || R() < 0.55 + 0.45 * pressured || t > nextMove + 0.6)) {
      const pool = fresh(style.b.moves.filter((n) => n !== lastMove && (edge || n !== "speed")));
      lastMove = count === 0 && R() < 0.7 ? pool[0] : pool[Math.floor(R() * pool.length)];
      count++; side = lastSide = over ? -works : works;
      if (over) works = side;
      nextMove = t + 1.05 + R() * 0.7 - 0.2 * odds;
      answer = R() < 0.75 - 0.6 * pressured;
      return { def: MOVES[lastMove], side, gain: lerp(0.7, 1.15, pressured) };
    }
    const r = R(), amp = 0.9 + 0.4 * Math.abs(odds);
    if (r < 0.3 + 0.15 * (style.b.busy - 1) + 0.1 * (style.a.busy - 1) && !(spec.others && spec.others().includes("duel"))) return { def: MV.DUEL, side: R() < 0.7 ? works : -works, gain: 1 };
    if (r < 0.72) return { def: MV.driveMove(R() < pressured ? 1 : 0, amp), side, gain: 1 };
    const n = style.a.answers[Math.floor(R() * 3)];
    return { def: n === "drive" ? MV.driveMove(0, amp) : MOVES[n], side, gain: 1 };
  }
  let lastSide = 1, won = 0, duelSide = 1;
  function think() {
    if (act && !act.def.finish && (t - act.t0) * act.rate >= act.def.dur) {
      act = null; nextAct = t + (spec.move ? 0.3 : answer ? 0 : 0.02 + R() * R() * (pass ? 0.3 : 0.45));
      for (const m of men) m.nextHand = Math.min(m.nextHand, t + 0.1);
    }
    const due = spec.shedIn && !spec.move ? spec.shedIn() : Infinity;
    const soon = pass ? 0.75 : 0.5;
    if (!act && (t >= nextAct || (!broke && due < soon)) || (act && !broke && due < soon && t - act.t0 > 0.25)) {
      const c = choose();
      act = { gain: 1, ...c, t0: t, rate: c.def === MV.BREAK ? 1 : c.def.finish ? clamp(c.def.hold / Math.max(0.3, due - 0.05), 0.85, 1.3) : 0.9 + R() * 0.25 };
      api.move = c.def.name; api.moves.push(c.def.name);
      if (c.def.duel) duelSide = c.side;
      for (const m of men) { m.steps.kick(c.def.steps[m.k ? "b" : "a"] || 2, !!c.def.rush); for (const h of m.hands) { h.gh = (R() - 0.5) * 0.12; h.ga = (R() - 0.4) * 0.35; } }
    }
    if (!act) api.move = "hold";
    for (const m of men) {
      // Larger, less frequent shifts of weight.
      if (t >= m.nextShift) { m.goalShift = (m.goalShift > 0 ? -1 : 1) * (0.06 + R() * 0.08) * (pass ? m.st.shift * 1.15 : 1); m.nextShift = t + (pass ? 0.35 : 0.45) + R() * 0.55; }
      // Bursts of two or three strikes, then a braced hold.
      if (t >= m.nextHand) {
        const busy = act && act.def.name !== "drive";
        if (m.burst <= 0) m.burst = 2 + Math.floor(R() * 2);
        const i = R() < 0.8 ? m.lastHand ^ 1 : m.lastHand;
        if (!m.strikes[i] && !(act && act.def.duel && i === handOn(m.k, act.side))) {
          const fast = Math.abs(C.go.x), names = pass ? m.st.strikes : m.k ? (i === 0 ? ["club", "chop", "punch"] : ["chop", "club", "punch"]) : fast > 0.8 ? ["punch", "punch", "slip"] : ["punch", "chop", "slip"];
          const s = MV.STRIKES[names[Math.floor(R() * names.length)]];
          m.strikes[i] = { s, t0: t, rate: (0.85 + 0.3 * R()) * (1 + clamp(C.go.x * m.s * 0.15, -0.15, 0.2)), amp: (busy ? (act.def.finish ? 0.3 : 0.55) : 1.05 + R() * 0.4) * (m.k ? 1.25 : pass ? 1.2 : 1) };
          m.lastHand = i;
          const o = men[1 - m.k];
          if (s !== MV.STRIKES.punch && !o.strikes[i ^ 1] && R() < 0.7) o.strikes[i ^ 1] = { s: MV.STRIKES.slip, t0: t + 0.16, rate: 1, amp: 0.9 };
          if (s === MV.STRIKES.punch) o.turn.v += (m.k ? -1 : 1) * SIDES[i].sg * 2.5;
          m.turn.v += -SIDES[i].sg * (pass ? 4.5 : 3.5); m.pitch.v += (m.k ? 2 : 4) * (s === MV.STRIKES.slip ? -1 : 1); m.roll.v += SIDES[i].sg * (m.k ? 1.5 : pass ? 4 : 3);
          const h = m.hands[i]; h.gh = (R() - 0.5) * 0.2; h.ga = (R() - 0.3) * 0.5; h.gf = R() * 0.6;
        }
        m.burst--;
        m.nextHand = t + (m.burst > 0 ? 0.16 + R() * 0.12 - clamp(Math.abs(C.go.x) * 0.03, 0, 0.05) : 0.25 + R() * 0.35) / (pass ? m.busy : 1);
      }
    }
  }

  const api = {
    poses, move: "hold", moves: [], style, blendIn: 0.4, blendOut: 0.55, holdOut: 0.25, holdFor: { shed: 0.65 },
    inertia: { in: { brake: true, stiff: 5.5, ends: true, maxLin: 5 }, out: { stiff: 4, ends: true, maxLin: 4.5, maxV: 8, steady: {}, swing: 0.05, knees: true } },
    part: { way: () => parting() },
    // Keep holding on past `hold` while handing back would merge the two.
    holds(more, E) {
      if (spec.urgent && spec.urgent()) return false;
      const U = spanOf(E[0]), V = spanOf(E[1]), g = hypot2(E[0].p[1][0] - E[1].p[1][0], E[0].p[1][1] - E[1].p[1][1]);
      if (out !== "shed") return more < 0.3 && !!shove(U, V);
      return more < 1 && (g < size || !!shove(U, V, 0, 0, 0.08) || (g < 1.5 * size && dot(sub(E[1].p[1], E[0].p[1]), parting()) < 0.5 * size));
    },
    step(A, Bm, outcome) {
      const inp = [A, Bm];
      if (outcome && !out) leave(A, Bm, outcome);
      const dx = Bm.x - A.x, dy = Bm.y - A.y, gap = hypot2(dx, dy);
      const mx = (A.x + Bm.x) / 2, my = (A.y + Bm.y) / 2;
      const v = clampLen([(A.vx + Bm.vx) / 2, (A.vy + Bm.vy) / 2, 0], 4);
      const raw = gap > 0.25 ? Math.atan2(dy, dx) : first ? A.yaw : C.axis.x;
      if (first) { Object.assign(C.x, { x: mx, v: v[0] }); Object.assign(C.y, { x: my, v: v[1] }); C.axis.x = raw; CV[0] = v[0]; CV[1] = v[1]; }
      if (!out) {
        const w = lerp(10, 22, ramp(t, 0, 0.5));
        CV[0] += (v[0] - CV[0]) * 0.15; CV[1] += (v[1] - CV[1]) * 0.15;
        to(C.x, mx + (2 * CV[0]) / w, w); to(C.y, my + (2 * CV[1]) / w, w);
        C.axis.x = raw + wrap(C.axis.x - raw);
        to(C.axis, raw, 10); C.axis.v = clamp(C.axis.v, -4, 4);
        const F = dir(C.axis.x), gg = clamp(CV[0] * F[0] + CV[1] * F[1], -2.5, 2.5), ga = clamp(-CV[0] * F[1] + CV[1] * F[0], -2.5, 2.5);
        if (first) { C.go.x = gg; C.across.x = ga; }
        to(C.go, gg, 5); to(C.across, ga, 5);
        const od = oddsNow();
        if (first) pair.odds.x = od;
        to(pair.odds, od, 4);
        think();
      } else { ot += DT; for (const o of [C.x, C.y]) { o.v *= 0.93; o.x += o.v * DT; } }
      const sh = act ? Math.min((t - act.t0) * act.rate, act.def.hold ?? 9) : 0, side = act ? act.side : 1, def = act ? act.def : {}, G = act ? act.gain : 1;
      const T = (K) => MV.track(K, sh);
      const around = spec.around ? spec.around().map((n) => (n.span ? n : { ...n, span: spotSpan(n.x, n.y, (n.r || 0.4) * 0.75) })) : [], help = (!out && spec.help && spec.help()) || 0;
      const F0 = dir(C.axis.x), L0 = dir(C.axis.x + Math.PI / 2);
      // Neighbours squeeze the fight and nudge it away, and each man gives
      // ground of his own.
      let squeeze = 0;
      const push = [[0, 0], [0, 0]];
      for (const n of around) {
        const rx = n.x - C.x.x, ry = n.y - C.y.x, d = hypot2(rx, ry) || 1, room = 1.5 + (n.r || 0.4);
        if (!out && d <= room) squeeze = Math.max(squeeze, 1 - sat((d - 0.9) / (room - 0.9)));
        for (const m of men) {
          if (!m.span) continue;
          // Measured from where he would be with no giving way.
          const bx = out ? 0 : pair.cx.x, by = out ? 0 : pair.cy.x;
          const v = shove(m.span, n.span, -(m.gx.x + bx), -(m.gy.x + by), 0.08);
          if (!v) continue;
          const gain = n.gain ?? 0.65;
          push[m.k][0] += v[0] * gain; push[m.k][1] += v[1] * gain;
        }
      }
      const nd = out ? [pair.cx.g * 0.97 || 0, pair.cy.g * 0.97 || 0] : clampLen([(push[0][0] + push[1][0]) * 0.5, (push[0][1] + push[1][1]) * 0.5, 0], 0.4);
      for (const m of men) {
        const v = push[m.k], rest = out ? 1 : 0.6;
        let g = [v[0] * rest, v[1] * rest, 0];
        // Offsets along the pair's axis are left to the spacing between them.
        if (!out) g = madd(g, F0, -dot(g, F0) * 0.6);
        g = clampLen(g, out ? 0.4 : 0.28);
        to(m.gx, g[0], 12); to(m.gy, g[1], 12);
        const f = dir(out ? m.yaw.x : C.axis.x + (m.k ? Math.PI : 0));
        to(m.up, clamp(-(v[0] * f[0] + v[1] * f[1]) * 0.9, 0, 0.15), 8);
      }
      to(pair.cx, nd[0], 10); to(pair.cy, nd[1], 10);
      to(pair.room, squeeze, 6);
      const K = 1 - 0.45 * sat(pair.room.x);
      // Who has the leverage: the winner sits lower and takes ground.
      const od = pair.odds.x, win = out ? 0 : od;
      const surge = snap(pair.surge, (T(def.surge) * G - 0.14 * win) * K, 26, 14), sway = snap(pair.sway, T(def.sway) * G * side * K + 0.025 * Math.sin(t * drift[0] * 2 + drift[1]), 20, 12);
      const twist = snap(pair.twist, clamp((T(def.twist) * G * side * (pass ? 0.8 : 1) + 0.12 * works * sat(win)) * K, -0.45, 0.45), 18, 11);
      to(pair.open, T(def.open) + (edge ? 0.02 : 0) + 0.05 * sat(-win), 16);
      to(pair.duel, sat(T(def.duel)), 18);
      const ld = to(pair.lead, pass ? -works : lead, 7), wk = pass ? -ld : 1;
      const ax = C.axis.x + twist, F = dir(ax), L = dir(ax + Math.PI / 2);
      const mid = madd(madd([C.x.x + pair.cx.x, C.y.x + pair.cy.x, 0], F0, surge), L0, sway);
      const free = out ? smooth(ot / (out === "shed" ? 0.4 : 0.5)) : 0;
      const figs = men.map((m, k) => {
        const P = m.P, D = def[k ? "b" : "a"] || {}, s = m.s, I = inp[k];
        const go = clamp(C.go.x * s, -1.5, 1.5);
        // Rotation in world terms: both turn the way the rusher is going.
        const turnS = k ? -side : side;
        // A move the blocker is beating still shows, with less of the body in it.
        const g2 = lerp(1, G, 0.6);
        let pg = T(D.pitch) * g2, rg = T(D.rise) * g2, tg = T(D.turn) * g2 * turnS, og = T(D.roll) * g2 * side * s, sg = T(D.shift) * G * side;
        const adv = win * -s;
        if (out === "shed") {
          if (k) { pg = -0.12; rg = 0.04; tg = 0; og = 0.12 * -way * (1 - ramp(ot, 0.4, 0.9)); }
          else { pg = 0.22 * (1 - ramp(ot, 0.25, 0.7)) - 0.15 * ramp(ot, 0.4, 0.9); rg = -0.05 * (1 - free) + 0.03; tg = 0; og = 0; }
          sg = 0;
        } else if (out) { const e = ramp(ot, 0, 0.6); pg = -0.25 * e; rg = 0.07 * e; tg = og = sg = 0; }
        const hold = !act && !out ? 1 : 0, tr = 0.008 * hold;
        const pw = out && out !== "shed" ? 10 : 22;
        const live = 1 - free, load = to(m.load, out ? 0 : m.steps.load, 14);
        const lean0 = m.lean - m.up.x + 0.08 * clamp(go, -1, 1.2) + to(m.pitch, pg * (k ? 1.3 : 1.7) + (k && help ? -0.05 : 0) + (adv > 0 ? 0.08 : 0.1) * adv, pw, 0.8) + 0.05 * Math.sin(t * (2 + drift[2] * 2) + drift[3] + k * 2);
        const pitch = pass ? soft(lean0, 0.3, 0.95, 0.1) : clamp(lean0, 0.33, 1.0);
        // Turning stacks up fast, so a move takes over from the steady turn.
        const steady = m.blade * wk * live + (k ? -works * 0.1 * sat(win) : works * 0.12 * sat(win));
        const turn = to(m.turn, clamp(tg * (pass ? 1.25 : 1.35) + steady * (1 - sat(Math.abs(tg) * 2.5)), -0.7, 0.7), 20, 0.8);
        const rise = to(m.rise, rg * (k ? 1.2 : 1.8) - 0.03 * sat(go) - 0.035 * adv, pw === 10 ? 10 : 20, 0.7);
        // A helper on that side keeps him from swinging into it.
        let want = clamp(sg * lerp(1, 0.6, sat(pair.room.x)) * (pass ? 0.6 : 1), -0.2, 0.2);
        if (help) want = help > 0 ? Math.min(want, 0.05) : Math.max(want, -0.05);
        const shiftC = to(m.shift, want, pass ? 13 : 16);
        const hipS = to(m.hipS, out ? 0 : m.goalShift * K, 12);
        const most = pass ? (k ? 0.22 : 0.28) : 0.28;
        const rolled = to(m.roll, og + m.cant * (k ? wk : 1) * live * (1 - sat(Math.abs(og) * 5)) + load * (pass ? 0.07 : 0.03) - clamp(C.across.x * s, -1.5, 1.5) * -0.05 + hipS * 1.8 + 0.06 * Math.sin(t * (2 + drift[0]) + k * 3), 16, 0.8);
        // Eased into its limit, so that it never stops dead.
        const roll = (pass ? most * Math.tanh(rolled / most) : clamp(rolled, -most, most)) * (edge && !pass ? 0.8 : 1);
        // Off to one side, each turns in toward the other.
        let yaw = ax + (k ? Math.PI : 0) + shiftC * s * (pass ? 1.1 : 1.3) - (pass ? ld * 0.1 : 0);
        if (out) {
          const goal = out === "shed" ? (k ? I.yaw : m.y0 + way * 1.1 * ramp(ot, 0.05, 0.6)) : m.y0;
          const d = wrap(goal - m.yaw.x);
          m.yaw.v = clamp(m.yaw.v + (d * 60 - m.yaw.v * 15) * DT, -4.5, 4.5); m.yaw.x += m.yaw.v * DT;
          yaw = m.yaw.x;
        } else { m.yaw.v = first ? 0 : clamp(wrap(yaw - m.y0) / DT, -4.5, 4.5); m.y0 = yaw; }
        const f = dir(yaw), l = dir(yaw + Math.PI / 2);
        to(m.bob, 0, 16, 0.6);
        // Contact point at the chest; the hips hang back from it with the lean.
        const off = (half + (pass ? 0.025 * sat(od) - 0.03 * sat(-od) : 0)) * (1 - 0.3 * sat(pair.room.x));
        let at = madd(madd(madd(mid, F, -s * 0.2), L, shiftC), l, ld * off * (1 - free) + hipS + load * 0.025);
        const hz = Math.max(0.7, m.hip + rise + m.bob.x + tr * Math.sin(t * 23 + k)) * P.k;
        const pos0 = madd([at[0], at[1], hz], f, -(Math.sin(pitch) * 0.6 - (k ? 0.1 : 0.35) * (pitch - m.lean)) * P.k);
        const pos1 = out ? exitAt(m, pos0, I, inp) : pos0, pos = [pos1[0] + m.gx.x, pos1[1] + m.gy.x, pos1[2]];
        m.at = pos;
        const hip = tipped(yaw, pitch * 1.05, roll * 0.4, turn * (pass ? 0.35 : 0.45));
        const chest = tipped(yaw, pitch * 0.78, roll, turn);
        // Eyes up and turned a little off the other helmet.
        const look = dir(yaw - ld * (k || !pass ? 0.3 : 0.2) * (1 - free) + turn * 0.5, k ? -0.15 : -0.1);
        const head = lookFrame(chest, look, 1.0, mix(upOf(chest), UP, 0.65));
        return { pos, hip, chest, head, yaw, f, l, go, reach: 0.65, shrug: 0.12, hands: m.rel.every(Boolean) ? m.rel.map((r) => ({ at: add(P.p[4], r) })) : SIDES.map((S) => ({ at: madd(madd(madd(pos, f, 0.8), l, 0.25 * S.sg), UP, 0.4) })) };
      });
      figures(figs, F, inp, around, sh, side, def, T);
      first = false; t += DT;
    },
  };

  function leave(A, Bm, how) {
    if (first) api.step(A, Bm, null);
    out = how; act = null; api.move = how;
    const L = dir(C.axis.x + Math.PI / 2), d = (Bm.x - A.x) * L[0] + (Bm.y - A.y) * L[1], sv = (Bm.vx - A.vx) * L[0] + (Bm.vy - A.vy) * L[1];
    way = Math.abs(d + 0.25 * sv) > 0.1 ? Math.sign(d + 0.25 * sv) : broke ? won || outward : lead;
    if (how === "shed") {
      // Go round on the side the poses underneath will, so handing back
      // does not cross them. With nothing said there, pick the open side.
      const W = spec.byWay && spec.byWay(), agree = W ? W[0] * L[0] + W[1] * L[1] : 0;
      if (Math.abs(agree) > 0.3) way = Math.sign(agree);
      else if (won && Math.abs(d + 0.25 * sv) < 0.3) way = won;
      else if (spec.around && Math.abs(d + 0.25 * sv) < 0.3) {
        let lean = 0;
        for (const n of spec.around()) { const rx = n.x - Bm.x, ry = n.y - Bm.y, e = hypot2(rx, ry); if (e < 2.5) lean -= ((rx * L[0] + ry * L[1]) / (e || 1)) * (2.5 - e); }
        if (Math.abs(lean) > 0.3) way = Math.sign(lean);
      }
      aside = [L[0] * way, L[1] * way, 0];
    }
    pair.round = fol(); parted = fol();
    [A, Bm].forEach((I, k) => {
      const m = men[k];
      m.yaw.x = m.y0; m.off = [m.at[0] - m.gx.x - I.x, m.at[1] - m.gy.x - I.y, 0]; m.strikes = [null, null];
      // He carries on with whatever speed the move had given him.
      const ev = m.was ? clampLen([(m.at[0] - m.was[0]) / DT - m.gx.v, (m.at[1] - m.was[1]) / DT - m.gy.v, 0], 6) : [C.x.v, C.y.v];
      m.ex = [{ x: m.at[0] - m.gx.x, v: ev[0] }, { x: m.at[1] - m.gy.x, v: ev[1] }];
    });
    if (how === "shed") { men[1].steps.kick(4, true); men[0].rise.v = -0.5; men[0].pitch.v += 3; }
  }
  function exitAt(m, pos, I, inp) {
    const F = dir(C.axis.x), L = dir(C.axis.x + Math.PI / 2), keep = 1 - smoother(ot / 0.7);
    let g = madd([I.x, I.y, 0], m.off, keep);
    if (out === "shed") {
      // The simulation may run the rusher through the blocker: go round.
      if (m.k === 0) {
        const [A, Bm] = inp, rel = [Bm.x - A.x + (men[1].off[0] - men[0].off[0]) * keep, Bm.y - A.y + (men[1].off[1] - men[0].off[1]) * keep, 0];
        const a0 = dot(rel, F), a1 = a0 + 0.25 * ((Bm.vx - A.vx) * F[0] + (Bm.vy - A.vy) * F[1]);
        const al = a0 * a1 <= 0 ? 0 : Math.min(Math.abs(a0), Math.abs(a1));
        // Already opening while they still face each other.
        const need = Math.max(0, 1.2 * size * (1 - ramp(al, 1.1, 1.9)) - dot(rel, L) * way);
        to(pair.round, need, need > pair.round.x ? 20 : 7);
      }
      g = madd(g, L, way * (m.k ? 0.55 : -0.45) * pair.round.x);
    }
    const w = 12, iv = clampLen([I.vx, I.vy, 0], 7);
    return [to(m.ex[0], g[0] + (2 * iv[0]) / w, w), to(m.ex[1], g[1] + (2 * iv[1]) / w, w), pos[2]];
  }
  const apartO = fol(0.1);
  let aside = null, parted = fol(), part = null;
  // The way the two separate after letting go, from the blocker to the
  // rusher. Past a shed it keeps to the chosen side.
  function parting() {
    const U = spanOf(poses[0]), V = spanOf(poses[1]), d = norm([V.a[0] + V.b[0] - U.a[0] - U.b[0], V.a[1] + V.b[1] - U.a[1] - U.b[1], 0], dir(C.axis.x));
    if (!aside) return d;
    const al = dot(d, aside), far = hypot2(poses[1].p[1][0] - poses[0].p[1][0], poses[1].p[1][1] - poses[0].p[1][1]);
    return norm(madd(d, aside, Math.max(0, 0.7 - al) * (1 - ramp(far, 1.5, 2.2))), aside);
  }
  function figures(figs, F, inp, around, sh, side, def, T) {
    men.forEach((m, k) => setTrunk(m.P, figs[k]));
    // Part the trunks along the line between them.
    let apart = 0;
    if (!out) {
      const hm = 0.03, tm = 0.0;
      apart = crowding(vol(VA, poses[0], tm), vol(VB, poses[1], tm), F, hm);
      // Close in as far as the bodies allow, to where arms are just bent.
      const g0 = dot(T_.subTo(CD, poses[1].p[SIDES[1].arm.a], poses[0].p[SIDES[0].arm.a]), F), g1 = dot(T_.subTo(CD, poses[1].p[SIDES[0].arm.a], poses[0].p[SIDES[1].arm.a]), F);
      const close = grip + pair.open.x * 1.2 - (g0 + g1) / 2;
      const need = clamp(apart, -0.7, 0.5);
      apart = Math.max(need, clamp(close, -0.7, 0.3));
      // Further apart at once if need be, closer together gently.
      if (first) apartO.x = apart;
      const sm = first ? apartO.x : to(apartO, apart + 0.005, apart > apartO.x ? 36 : 14);
      apart = Math.max(sm, need - 0.03);
      if (apart > apartO.x) { apartO.x = lerp(apartO.x, apart, 0.5); apart = apartO.x; }
    } else {
      // And keep them apart on the way out.
      const want = parting();
      part = part ? norm(mix(part, want, 0.12), want) : want;
      const need = clamp(crowding(vol(VA, poses[0], 0.04), vol(VB, poses[1], 0.04), part, 0.04), 0, 0.7);
      const sm = to(parted, need, need > parted.x ? 22 : 8);
      const c = Math.max(sm, Math.min(need - 0.08, parted.x + 0.02), 0);
      figs[0].pos = madd(figs[0].pos, part, -c * (out === "shed" ? 0.65 : 0.5)); figs[1].pos = madd(figs[1].pos, part, c * (out === "shed" ? 0.35 : 0.5));
    }
    men.forEach((m, k) => {
      const g = figs[k];
      g.pos = madd(g.pos, F, m.s * -apart * (k ? 1 - share : share));
      m.was = m.now; m.now = m.at = g.pos;
      moveTrunk(m.P, g);
      m.span = spanOf(m.P);
    });

    men.forEach((m, k) => {
      const g = figs[k], P = m.P;
      const want = out ? clampLen([m.ex[0].v, m.ex[1].v, 0], 6) : clampLen([C.x.v, C.y.v, 0], 4);
      let sv = out ? [0, 0, 0] : mul(dir(C.axis.x), pair.surge.v * 0.5);
      // Feet lead a burst, so the hips do not run off them: they aim where
      // the move will have him a moment from now.
      if (pass && !out) {
        const G = act ? act.gain : 1, D = def[k ? "b" : "a"] || {}, ahead = Math.min(sh + 0.22 * (act ? act.rate : 1), def.hold ?? 9), K2 = 1 - 0.45 * sat(pair.room.x);
        const dSway = (MV.track(def.sway, ahead) * G * side * K2 - pair.sway.x), dSurge = (MV.track(def.surge, ahead) * G - 0.14 * pair.odds.x) * K2 - pair.surge.x;
        const dShift = clamp(MV.track(D.shift, ahead) * G * side * lerp(1, 0.6, sat(pair.room.x)) * 0.6, -0.2, 0.2) - m.shift.x;
        const dTwist = clamp((MV.track(def.twist, ahead) * G * side * 0.8 + 0.12 * works * sat(pair.odds.x)) * K2, -0.45, 0.45) - pair.twist.x;
        const F1 = dir(C.axis.x), L1 = dir(C.axis.x + Math.PI / 2), L2 = dir(C.axis.x + pair.twist.x + Math.PI / 2);
        let go = madd(madd(mul(L1, dSway), F1, dSurge), L2, dShift - m.s * 0.6 * dTwist);
        go = clampLen(mul(go, 3.2), 3);
        m.lead = m.lead ? mix(m.lead, go, 0.2) : go;
        sv = m.lead;
      }
      const vel = add(want, sv);
      if (first) { m.steps.init(spec.enter && spec.enter[k], g.pos, g.yaw); m.back.x = 0.12 + 0.12 * sat(g.go * 0.6 + 0.4); }
      const adv = -pair.odds.x * m.s;
      const back = to(m.back, out ? 0.05 : 0.08 + 0.16 * sat(0.45 + g.go * 0.45 + adv * 0.4) + clamp(m.pitch.x, -0.3, 0.2) * 0.4, 8);
      const others = men[1 - k].steps.spots().map((p) => [p[0], p[1], 0.42 * size + 0.05]);
      for (const n of around) {
        if (Math.abs(n.x - g.pos[0]) > 2 || Math.abs(n.y - g.pos[1]) > 2) continue;
        if (n.feet) for (const p of n.feet) others.push([p[0], p[1], 0.42]); else others.push([n.x, n.y, 0.7]);
      }
      const wide = to(m.wide, 1 - 0.3 * sat(pair.room.x), 6);
      g.feet = m.steps.update(g.pos, vel, g.yaw, { back, wide, heel: out ? 0 : 0.08 + 0.15 * sat(g.go) + 0.12 * sat(adv), others, free: !!out, drag: out ? lerp(0.95, 0.8, ramp(ot, 0, 0.5)) : 0.95, tempo: m.tempo * (act ? 0.92 : 1.05) });
      if (m.steps.landed >= 0) m.bob.v = Math.max(-0.8, m.bob.v - 0.5);
      g.feet.forEach((ft, i) => {
        const sg = SIDES[i].sg, hip = P.p[SIDES[i].leg.a];
        // A foot well to one side takes its knee with it.
        const wideF = clamp(((ft.at[0] - hip[0]) * g.l[0] + (ft.at[1] - hip[1]) * g.l[1]) * sg, -0.1, 0.5);
        ft.pole = norm(add(madd(g.f, g.l, (0.3 + wideF * 0.8) * sg), [0, 0, 0.15]));
      });
      // Lower the hips rather than drag a foot.
      let drop = 0;
      for (const S of SIDES) {
        const h = P.p[S.leg.a], a = g.feet[S.i].at, max = (S.leg.lu + S.leg.ll) * P.k * 0.95, hd = Math.min(max * 0.97, hypot2(a[0] - h[0], a[1] - h[1]));
        drop = Math.max(drop, h[2] - a[2] - Math.sqrt(max * max - hd * hd));
      }
      to(m.base, Math.min(drop, 0.08), 24);
      g.pos = [g.pos[0], g.pos[1], g.pos[2] - Math.max(0, m.base.x)];
      moveTrunk(P, g);
      for (const S of SIDES) { setLeg(P, S, g.feet[S.i]); P.planted[S.i] = g.feet[S.i].planted; }
    });

    const L = dir(C.axis.x + Math.PI / 2 + pair.twist.x);
    const dw = sat(pair.duel.x);
    // The blocker's hands work inside and are placed first.
    cap(OTHERS[0], poses[0], SHAPES[poses[0].build][4]);
    men.forEach((m, k) => {
      if (!k) for (let c = 0; c < 4; c++) cap(BODY[c], poses[1], SHAPES[poses[1].build][c + 1]);
      const o = men[1 - k], g = figs[k], P = m.P, D = def[k ? "b" : "a"] || {};
      for (const S of SIDES) {
        T_.rewind();
        const i = S.i, h = m.hands[i], inn = k === 0, os = SIDES[i ^ 1];
        const lat = T_.mul(L, S.sg * m.s), fw = T_.mul(F, m.s);
        const ch = D[i === handOn(k, side) ? "on" : "off"], st = m.strikes[i];
        for (let j = 0; j < 3; j++) {
          const c = CHAN[j];
          let x = ch ? T(ch[c]) * (act && act.gain < 1 ? lerp(1, act.gain, 0.5) : 1) : 0;
          if (st) { const u = (t - st.t0) * st.rate; if (u >= 0) x += MV.track(st.s[c], u) * st.amp; }
          CD[j] = to(h.o[j], x, 28);
        }
        const away = CD[0], up = CD[1], wideH = CD[2];
        if (st && (t - st.t0) * st.rate > st.s.dur) m.strikes[i] = null;
        const hh = to(h.h, h.gh, 10), aa = to(h.a, h.ga, 10);
        const so = P.p[S.arm.a], reach = (S.arm.lu + S.arm.ll) * P.k * 0.97 + 0.05;
        let at, n, fd, pole;
        const flare = pass ? m.st.flare + to(h.fl, h.gf, 9) : 0;
        if (inn) {
          // On his chest, sliding over it, and off it when drawn back or swung far.
          const side0 = dot(T_.sub(so, o.P.p[4]), lat);
          const e = onTrunkNow(o.P, clamp(1.55 + hh * 0.7 + up * 0.55, 1.4, 1.72), -S.sg * clamp(0.45 + side0 * 1.2 + aa * 0.5 + Math.max(0, wideH) * 2.5, 0.1, pass ? 1.2 : 1.0), m.r.f * 0.45);
          const back = Math.max(0, away) + Math.max(0, Math.abs(up) - 0.12) * 0.7;
          const loose = sat(back * 7);
          at = T_.madd(T_.madd(T_.madd(e.p, fw, away < 0 ? -away : -back), UP, up * (0.25 + 0.6 * loose)), lat, Math.max(0, wideH - 0.06) * loose + Math.max(0, wideH - 0.14) + (pass ? 0.5 * Math.max(0, wideH) * loose : 0));
          // Overstretched, take hold nearer the point of his shoulder.
          const over = hypot3(at[0] - so[0], at[1] - so[1], at[2] - so[2]) - reach * 0.9;
          if (over > 0) at = T_.mix(at, T_.add(e.p, T_.clampLen(T_.sub(T_.madd(o.P.p[os.arm.a], fw, -o.r.u), e.p), over * 1.5)), 1 - loose);
          n = T_.norm(T_.madd(T_.mul(e.n, -1), fw, 0.3));
          fd = T_.norm(T_.reject(T_.madd(T_.madd(UP, fw, 0.45), lat, -0.15), n));
          pole = T_.norm(T_.madd(T_.madd(DOWN, lat, -0.05 + flare * 0.9 + Math.max(0, wideH) * (pass ? 6 : 4)), fw, -0.35));
        } else {
          // Clamped on the outside of his arm, nearer the elbow when the shoulder is far.
          const sh0 = o.P.p[os.arm.a], el = o.P.p[os.arm.b], far = dot(T_.sub(sh0, so), fw);
          const u = clamp(0.2 + aa * 0.7 + (far - 0.55) * 2.2, 0.05, 0.7);
          const on = T_.madd(T_.madd(T_.madd(T_.mix(sh0, el, u), lat, o.r.u * lerp(1.1, 0.9, u) + m.r.f * 0.2), UP, 0.02 + o.r.u * 0.25 + hh * 0.3), fw, -0.03);
          at = T_.madd(T_.madd(T_.madd(on, fw, -Math.max(-0.16, away)), UP, up * 0.9), lat, Math.max(-0.02, wideH) + Math.max(0, -up - 0.12) * 0.5 + Math.max(0, -away) * 0.5);
          n = T_.norm(T_.madd(T_.madd(T_.mul(lat, -1), fw, 0.4), UP, -0.5 - up * 2));
          fd = T_.norm(T_.reject(T_.madd(fw, UP, 0.4 - up), n), fw);
          pole = T_.norm(T_.madd(T_.madd(T_.mul(lat, 1.3), UP, -0.6 + flare * 0.5 + up * 4), fw, -0.2));
          // The long arm: locked out into the middle of his chest.
          const lock = def.lock && ch && ch === D[def.lock.hand] ? sat(T(def.lock.w)) : 0;
          const lw = sat(to(h.lock || (h.lock = fol()), lock, 20));
          if (lw > 0.01) {
            const e = onTrunkNow(o.P, 1.7, -S.sg * 0.7, m.r.f * 0.6);
            at = T_.mix(at, e.p, lw);
            n = T_.norm(T_.mix(n, T_.norm(T_.madd(T_.mul(e.n, -1), fw, 0.3)), lw));
            fd = T_.norm(T_.reject(T_.mix(fd, T_.norm(T_.madd(UP, fw, 0.5)), lw), n), fd);
            pole = T_.norm(T_.mix(pole, T_.norm(T_.madd(DOWN, lat, 0.5)), lw));
          }
          // An arc cut short by another move comes down gradually.
          const A = def.arc && ch && ch === D[def.arc.hand] ? def.arc : null, want = A ? sat(T(A.w)) : 0;
          if (A && want >= (h.aw || 0) - 0.08) { h.aw = want; h.arc = norm(T_.madd(T_.madd(T_.mul(fw, Math.cos(T(A.ang))), UP, Math.sin(T(A.ang))), lat, T(A.out))); }
          else if (h.aw > 0) h.aw = Math.max(want, h.aw - 0.07);
          const aw = h.aw || 0;
          if (aw > 0) {
            const d = h.arc;
            at = T_.mix(at, T_.madd(so, d, reach * 0.88), aw);
            fd = T_.norm(T_.mix(fd, d, aw)); n = T_.norm(T_.madd(T_.mix(n, T_.mul(lat, -1), aw), UP, -0.8 * aw));
            pole = T_.norm(T_.mix(pole, T_.norm(T_.madd(lat, UP, -0.2)), aw));
          }
        }
        if (dw > 0.01 && i === handOn(k, duelSide)) {
          // Both hands meet beside the blocker's shoulder and trade swipes:
          // one rises and chops down as the other gives and comes back.
          const A = men[0].P.p[SIDES[handOn(0, duelSide)].arm.a], B = men[1].P.p[SIDES[handOn(1, duelSide)].arm.a];
          const ph = t * 13 + drift[1] + (k ? Math.PI : 0), c = Math.cos(ph), sn = Math.sin(ph), kk = P.k;
          let spot = T_.mix(A, B, 0.45);
          spot = T_.madd(spot, lat, (0.42 - 0.14 * c) * kk);
          spot = T_.madd(T_.madd(spot, UP, (0.1 + 0.26 * sn) * kk), fw, (k ? -0.1 : -0.08) * kk + 0.14 * c * kk);
          at = T_.mix(at, spot, dw);
          n = T_.norm(T_.mix(n, T_.norm(T_.madd(T_.madd(T_.mul(lat, -0.7), fw, 0.6), UP, -0.5 * c)), dw));
          fd = T_.norm(T_.reject(T_.mix(fd, T_.norm(T_.madd(T_.madd(fw, UP, 0.7 + 0.4 * sn), lat, -0.3)), dw), n), fd);
          pole = T_.norm(T_.mix(pole, T_.norm(T_.madd(T_.madd(lat, UP, -0.8), fw, -0.3)), dw));
        }
        at = T_.add(so, T_.clampLen(T_.sub(at, so), reach));
        let q = handFrame(S, fd, n), curl = 0.55 - 0.4 * sat(away * 6 + (i === handOn(k, duelSide) ? dw : 0));
        if (!out) {
          // Read only on the way out, so it is kept in place until then.
          const C0 = h.carry || (h.carry = { at: [0, 0, 0], q: [0, 0, 0, 1], pole: [0, 0, 0], w: null }), iq = T_.qi(P.q[4]);
          T_.qrotTo(C0.at, iq, T_.sub(at, P.p[4])); T_.qmTo(C0.q, iq, q); T_.qrotTo(C0.pole, iq, pole); C0.w = C0.w ? T_.set3(C0.w, at[0], at[1], at[2]) : T_.own3(at);
        }
        else {
          const cq = P.q[4], e = out === "shed" ? (k ? smooth(ot / 0.3) : smooth((ot - 0.05) / 0.4)) : smooth(ot / 0.35);
          const held = T_.add(P.p[4], T_.qrot(cq, h.carry.at));
          const rest = T_.at(P, 4, T_.vec(0.3 * S.sg, -0.12, GIRTH[P.build].front + 0.14));
          const rq = handFrame(S, T_.norm(T_.add(fwdOf(cq), T_.mul(upOf(cq), 0.3))), T_.mul(leftOf(cq), -S.sg));
          const rp = T_.norm(T_.add(T_.add(T_.mul(upOf(cq), -1), T_.mul(leftOf(cq), 0.7 * S.sg)), T_.mul(fwdOf(cq), -0.4)));
          at = T_.mix(held, rest, e);
          at = T_.add(at, T_.mul(lat, 0.06 * Math.sin(Math.PI * e)));
          q = T_.slerp(T_.qm(cq, h.carry.q), rq, e); pole = T_.norm(T_.mix(T_.qrot(cq, h.carry.pole), rp, e)); curl = lerp(curl, 0.4, e);
        }
        const near = T_.sub(at, so), nl = len(near);
        if (nl < 0.36 * P.k) at = T_.madd(so, T_.norm(T_.madd(near, fw, 0.25 * (0.36 * P.k - nl) / P.k)), 0.36 * P.k);
        // Keep the elbow square to the arm and turn it gradually.
        const ax1 = T_.norm(T_.sub(at, so));
        let pl = T_.reject(inn ? pole : T_.madd(pole, lat, h.push[1].x * 6), ax1);
        if (h.pole) { const was = T_.reject(h.pole, ax1); pl = norm(T_.add(was, T_.clampLen(T_.sub(T_.norm(T_.madd(pl, was, 0.3)), was), 0.12)), pole); }
        else pl = norm(pl, pole);
        h.pole = pl;
        h.q = h.q ? slerp(h.q, q, 0.4) : out ? T_.own4(q) : q;
        // Ease any remaining jumps in the hand's path, in the chest's frame.
        const rel = T_.qrot(T_.qi(P.q[4]), T_.sub(at, P.p[4]));
        if (!h.sp) h.sp = rel.map(fol);
        const rs = T_.vec(to(h.sp[0], rel[0], 36), to(h.sp[1], rel[1], 36), to(h.sp[2], rel[2], 36));
        at = T_.add(P.p[4], T_.qrot(P.q[4], rs));
        m.rel[i] = sub(at, P.p[4]);
        let g0 = 0, g1 = 0, g2 = 0;
        if (!out) {
          const caps = k ? OTHERS : BODY;
          if (k) {
            T_.mixTo(OTHERS[1].a, o.P.p[os.arm.a], o.P.p[os.arm.b], 0.3); T_.addTo(OTHERS[1].b, o.P.p[os.arm.b], ZERO); OTHERS[1].r = o.r.u;
            T_.addTo(OTHERS[2].a, o.P.p[os.arm.b], ZERO); T_.addTo(OTHERS[2].b, o.P.p[os.arm.c], ZERO); OTHERS[2].r = o.r.f;
          }
          arm(P, S, at, h);
          const el = P.p[S.arm.b];
          FORE.a = el; FORE.b = P.p[S.hand]; FORE.r = m.r.f * 0.9;
          T_.mixTo(UPPER.a, so, el, 0.4); UPPER.b = el; UPPER.r = m.r.u * 0.85;
          for (const c of caps) {
            for (let w = 0; w < 2; w++) {
              const x = overlapNow(w ? UPPER : FORE, c).depth - 0.012;
              if (x > 0) {
                // Back off along the line, or round the outside.
                g0 = Math.max(g0, inn ? x * 1.3 : 0);
                if (!inn) { g1 = Math.max(g1, x * 1.2); g2 = Math.max(g2, w ? 0 : x * 0.4); }
              }
            }
          }
        }
        const p0 = pushOf(h.push[0], g0), p1 = pushOf(h.push[1], g1), p2 = pushOf(h.push[2], g2);
        at = madd(T_.madd(T_.madd(at, fw, -p0), lat, p1), UP, p2);
        arm(P, S, at, h);
        // Roll the forearm gradually where the wrist would flip it.
        const ax2 = T_.norm(T_.sub(P.p[S.hand], P.p[S.arm.b])), r0 = T_.reject(T_.qrot(P.q[S.arm.b], S.arm.H), ax2), r1 = T_.reject(T_.qrot(P.q[S.arm.a], S.arm.H), ax2);
        const raw = Math.atan2(dot(T_.cross(r1, r0), ax2), dot(r1, r0));
        if (!h.tw) h.tw = fol(raw);
        const aim = Math.abs(wrap(raw - h.tw.x)) > 1.6 ? h.tw.x : raw;
        P.q[S.arm.b] = qm(T_.qa(ax2, to(h.tw, clamp(aim, -1.1, 1.1), 18) - raw), P.q[S.arm.b]);
        P.curl[i] = curl; P.grip[i] = at;
      }
    });
    for (const m of men) finish(m.P);
  }
  return api;
}
