// A blocker in pass protection with nobody on him. A tackle kick-slides
// with his outside foot back; a guard sets square on a wide base with
// short steps. He scans for work, mirrors the man in front of him, gathers
// and strikes one who closes, and lends a hand to a teammate. Beaten, he
// reaches after the man who got by, turns and chases.
//
//   const S = createSet({ build, seed, enter, deal, role, out, beaten });
//   S.step({ x, y, vx, vy, yaw, foes, around, deep, under });   // one 1/60 s step
//
// role: "tackle", "guard" or "back". out: the side (+1 left) away from the
//   ball, or 0. beaten: id of the rusher who has just got past him, `ago`
//   seconds before. was: the pose a step before `from`.
//
// foes: [{ id, x, y, vx, vy, kind, P }] with kind "own" (the man coming at
//   him), "free" (a loose rusher), "held" (one a teammate has) or "near"
//   (any other defender). P is his drawn body where contact has it; with
//   `pass` he has just got by and is watched without being hit.
// around: [{ span, feet, gain }] bodies he keeps out of.
// deep: yards behind the line of scrimmage, where downfield is +y.
// under: how much of him a block he is leaving still shows.
// job: the double team or loose rusher he goes to work on (double/).
import { Pose, SIDES, tipped, handFrame, finish, upOf } from "../rig.js";
import { GIRTH } from "../body.js";
import { setTrunk, setLeg, setArm, lookFrame } from "../poser.js";
import { add, sub, mul, madd, len, mix, norm, clamp, lerp, sat, smooth, wrap, dir, rng, hash, reject, clampLen, slerp } from "../math.js";
import { DT, UP, osc as fol, drive as to, onTrunk, trunkAngle } from "../approaches/ik/common.js";
import { spanOf, shove } from "../space.js";
import { createFeet } from "../../layers/rush/feet.js";
import { createDouble } from "./double/index.js";
import { hypot2 } from "../../../../js/gameday/hypot.js";

const folV = (p = [0, 0, 0]) => p.map(fol);
const toV = (o, g, w) => [to(o[0], g[0], w), to(o[1], g[1], w), to(o[2], g[2], w)];
const setV = (o, g) => { for (let i = 0; i < 3; i++) { o[i].x = g[i]; o[i].v = 0; } };
const left = (yaw) => dir(yaw + Math.PI / 2);

const WEIGHT = { own: 3, free: 2.4, held: 1, near: 0.7 };
const RANGE = { own: 10, free: 7, held: 4, near: 6 };
// How he waits. out, up, wide: where his palms ride from between his
// shoulders. scan: seconds on one man. jab: how often he feints a punch.
const SETS = [
  { name: "patient", out: 0.31, up: -0.2, wide: 0.17, hip: 0, lean: 0, scan: 0.9, jab: 0.25, bounce: 0.006, tempo: 1.05, flare: 0.3, shift: 0.8, base: 0.01 },
  { name: "eager", out: 0.34, up: -0.17, wide: 0.16, hip: 0.01, lean: 0.05, scan: 0.65, jab: 0.55, bounce: 0.011, tempo: 0.95, flare: 0.45, shift: 1.2, base: 0 },
  { name: "low", out: 0.31, up: -0.21, wide: 0.19, hip: -0.03, lean: 0.06, scan: 0.8, jab: 0.3, bounce: 0.006, tempo: 1.02, flare: 0.55, shift: 1, base: 0.02 },
  { name: "busy", out: 0.32, up: -0.19, wide: 0.18, hip: 0.015, lean: -0.04, scan: 0.5, jab: 0.5, bounce: 0.013, tempo: 0.92, flare: 0.4, shift: 1.4, base: -0.01 },
];
// How each kind of blocker sets. hip and lean: his carriage. The rest
// shapes his feet (layers/rush/feet.js), where his hands ride and how far
// they and his trunk work with each step.
const ROLES = {
  tackle: { hip: 0.95, lean: 0.58, width: 0.37, stagger: 0.13, beat: 0.48, stride: 0.44, lift: 0.1, pair: 0.4, open: 0.45, splay: 0.2, keep: 1, apart: 0.43, hands: 0.02, reach: 0, low: 0.02, split: 0.05, gather: 0.035, blade: 0.1, rest: 1, work: 1, turn: 0.45 },
  guard: { hip: 0.92, lean: 0.6, width: 0.37, stagger: 0.05, beat: 0.4, stride: 0.42, lift: 0.075, pair: 0.47, open: 0.1, splay: 0.3, keep: 0, apart: 0.42, hands: -0.02, reach: 0.02, low: -0.02, split: 0.015, gather: 0.04, blade: 0, rest: 0.7, work: 0.6, turn: 0 },
  back: { hip: 0.95, lean: 0.56, width: 0.33, stagger: 0.07, beat: 0.4, stride: 0.48, lift: 0.08, pair: 0.46, open: 0.15, splay: 0.22, keep: 0, apart: 0.36, hands: 0, reach: 0, low: 0.02, split: 0.02, gather: 0.04, blade: 0, rest: 0.8, work: 0.7, turn: 0 },
};

// A slow wander in -1..1.
function wander(R, hz) {
  const a = hz * (0.8 + R() * 0.4) * 6.28, b = a * 1.73, p = R() * 6.28, q = R() * 6.28;
  return (t) => 0.65 * Math.sin(t * a + p) + 0.35 * Math.sin(t * b + q);
}

export function createSet({ build = "lineman", seed = 1, enter = null, deal = null, from = null, role = null, out = 0, beaten = null, ago = 0, was = null, works = false } = {}) {
  const R = rng(hash(`set|${seed}`)), rr = (a, b) => a + (b - a) * R();
  const P = new Pose(build), k = P.k, G = GIRTH[P.build];
  const n = deal ? deal.n + deal.o : Math.floor(R() * 16);
  const H = SETS[n % SETS.length];
  const kind = ROLES[role] ? role : P.build === "lineman" ? "guard" : "back", Q = ROLES[kind], edge = kind === "tackle";
  const coin = R() < 0.5 ? 1 : -1;
  // The inside foot leads; the outside one kicks back.
  const lead = out ? -out : coin, outside = -lead;
  const steps = createFeet(P, R, { width: Q.width + H.base + rr(-0.01, 0.015), stagger: Q.stagger + rr(-0.01, 0.03), lead, beat: Q.beat, stride: Q.stride, lift: Q.lift, pair: Q.pair, rest: Q.rest, splay: Q.splay + rr(0, 0.08), open: Q.open, keep: Q.keep, apart: Q.apart });
  const W = { sway: wander(R, 0.5), bob: wander(R, 0.7), turn: wander(R, 0.4), nod: wander(R, 0.6) };
  // An uncovered man on the edge checks inside first.
  const hz = rr(2.2, 3) * 6.28, ph = rr(0, 6.28), asym = rr(-0.02, 0.02) + lead * Q.split, first0 = out ? lead : coin;
  const C = { x: fol(), y: fol(), vx: fol(), vy: fol(), yaw: fol(), twist: fol(), look: fol(), nod: fol(), lf: fol(), ll: fol(), hip: fol(), lean: fol(), ready: fol(), meet: fol(), hit: fol(), one: fol(), aim: fol(), load: fol(), drop: fol(), bob: fol(), wide: fol(1), pace: fol(), jam: fol(),
    cock: fol(), brake: fol(), run: fol(), lost: fol(), grab: fol(), stride: fol(), stag: fol(1), slow: fol(), beat: fol(), pulse: fol(), work: fol(), pump: fol(), deep: fol(), hips: fol(), two: fol(), wary: fol() };
  const hands = SIDES.map(() => ({ at: folV(), jab: -1, next: rr(0.2, 1.4), use: fol(), a: wander(R, 1.1), b: wander(R, 0.9), pole: null, q: null, goal: [0, 0, 0], n: [1, 0, 0] }));
  const shade = fol();
  const dbl = works ? createDouble(P, seed) : null;
  let dw = 0, alive = 0;
  let t = 0, first = true, foe = null, foeFor = 0, scan = 0, scanT = out ? rr(0.05, 0.25) : rr(0.1, 0.5), scans = 0, span = null;
  let hit = null, cool = rr(0.05, 0.2), grabSide = 0, mirrored = 0, turnSide = 0, lookSide = 0, backSide = 0, seen = 0, chaseV = 0;
  // How long he minds the man who beat him, and how much longer while he
  // is still running after him.
  const MINDS = 2.2, KEEPS = 2.5;
  let kept = 0, grabs = null, way = null, minds = 0, trails = false;
  // A bearing off his front that stays on the side it was on while the
  // man is behind him.
  const keep = (b, side) => (side && Math.abs(b) > 2.2 && b * side < 0 ? b + side * 2 * Math.PI : b);

  function score(o, I, f) {
    const dx = o.x - I.x, dy = o.y - I.y, d = hypot2(dx, dy) || 1e-3, range = RANGE[o.kind];
    // The man who beat him has his eyes for a while.
    if (o.id === beaten && t + ago < MINDS + kept && d < 9) return 6;
    if (o.down) return 0;
    // The man he has joined a teammate on keeps him.
    if (o.two && d < 3) return 5;
    if (d > range) return 0;
    const front = (dx * f[0] + dy * f[1]) / d;
    if (front < -0.4 && o.kind !== "free" && o.kind !== "own") return 0;
    const closing = -((o.vx - I.vx) * dx + (o.vy - I.vy) * dy) / d;
    // One standing about out there is less pressing.
    const idle = o.kind === "free" && d > 3 ? lerp(0.45, 1, sat(hypot2(o.vx, o.vy) / 2.5)) : 1;
    // A held man about to get loose draws his eye.
    const wary = o.threat > 0 ? 1 + 1.2 * o.threat : 1;
    return idle * wary * WEIGHT[o.kind] * (1.2 - d / range) * (0.5 + 0.5 * sat(front + 0.5)) * (1 + 0.1 * clamp(closing, -2, 5));
  }
  function choose(I) {
    foeFor += DT;
    const f = dir(I.yaw);
    let best = null, bs = 0, cur = null, cs = 0, alt = null, as = 0;
    for (const o of I.foes) {
      const s = score(o, I, f);
      if (s <= 0) continue;
      if (s > bs) { bs = s; best = o; }
      if (o.id === foe) { cur = o; cs = s; } else if (s > as) { as = s; alt = o; }
    }
    let pick = best;
    // He stays on one man a while, then checks on another.
    if (cur) {
      const urgent = best !== cur && (best.two || best.kind === "own" || best.kind === "free" || (best.threat > 0.4 && cur.kind === "held")) && bs > cs * 1.2;
      if (!urgent && (foeFor < H.scan || bs < cs * 1.4)) pick = cur;
      if (!urgent && alt && cur.id !== beaten && !cur.two && !(cur.threat > 0.3) && foeFor > H.scan * 1.4 && cur.kind !== "own" && (cur.kind !== "free" || hypot2(cur.x - I.x, cur.y - I.y) > 3.5)) pick = alt;
    }
    if (hit && hit.t < hit.len) {
      if (best && best.two && best.id !== hit.id) hit.len = hit.t;
      else pick = I.foes.find((o) => o.id === hit.id) || pick;
    }
    const id = pick ? pick.id : null;
    if (id !== foe) { foe = id; foeFor = 0; turnSide = lookSide = 0; if (pick && (pick.kind === "own" || pick.kind === "free")) steps.kick(2); }
    return pick;
  }

  // The spot he is given may jump or be held for a few steps; he follows
  // it no more abruptly than a body can.
  const G0 = { x: 0, y: 0, vx: 0, vy: 0 };
  function follow(I) {
    if (first) { G0.x = I.x; G0.y = I.y; G0.vx = I.vx; G0.vy = I.vy; return; }
    const ex = I.x - (G0.x + G0.vx * DT), ey = I.y - (G0.y + G0.vy * DT), e = hypot2(ex, ey);
    const pull = clampLen([ex * 9, ey * 9, 0], 3 + e * 4);
    const dv = clampLen([I.vx + pull[0] - G0.vx, I.vy + pull[1] - G0.vy, 0], 0.55 + 6 * sat((e - 0.3) / 0.5));
    G0.vx += dv[0]; G0.vy += dv[1];
    G0.x += G0.vx * DT; G0.y += G0.vy * DT;
  }

  function step(given) {
    follow(given);
    const I = { x: G0.x, y: G0.y, vx: G0.vx, vy: G0.vy, yaw: given.yaw, foes: given.foes, around: given.around };
    const shaped = !!given.shaped;
    if (first) { C.vx.x = I.vx; C.vy.x = I.vy; }
    const vx = to(C.vx, I.vx, 14), vy = to(C.vy, I.vy, 14), sp = hypot2(vx, vy);
    if (dbl) {
      const f0 = dir(first ? (from ? from.yaw : I.yaw) : C.yaw.x), b0 = Math.sin(Q.lean) * 0.14 * k;
      if (first && from) { const g = clampLen([from.p[1][0] + f0[0] * b0 - I.x, from.p[1][1] + f0[1] * b0 - I.y, 0], 0.5); C.x.x = g[0]; C.y.x = g[1]; }
      dbl.step(given.job || null, I, I.x + C.x.x - f0[0] * b0, I.y + C.y.x - f0[1] * b0, I.vx + C.x.v, I.vy + C.y.v, first ? (from ? from.yaw : I.yaw) : C.yaw.x);
      dw = dbl.w; alive = dbl.live;
      if (dbl.kick) steps.kick(dbl.kick);
    }
    let o = choose(I);
    const working = dw > 0.5;
    if (working && dbl.going !== null) { o = I.foes.find((q) => q.id === dbl.going) || o; if (hit) hit.len = Math.min(hit.len, hit.t); }
    let yaw = I.yaw, d = 99, closing = 0, across = 0;
    const since = t + ago;
    if (beaten && o && o.id === beaten && since > MINDS - 0.8 && kept < KEEPS && chaseV > 1.8) kept += DT;
    const twoG = o && o.two ? 1 : 0;
    if (first) C.two.x = twoG;
    const two = sat(to(C.two, twoG, 10));
    const waryG = o && o.threat > 0 ? o.threat : 0;
    if (first) C.wary.x = waryG;
    const wary = sat(to(C.wary, waryG, 8));
    const lostG = beaten && o && o.id === beaten ? 1 - smooth((since - (MINDS + kept - 0.6)) / 0.6) : 0;
    minds = lostG;
    if (first) C.lost.x = lostG;
    const lost = sat(to(C.lost, lostG, 8));
    // How far into a deep set he is.
    const deepG = Q.turn && out && Number.isFinite(given.deep) ? smooth((given.deep - 1.2) / 2.2) * (1 - lostG) : 0;
    if (first) C.deep.x = deepG;
    const deep = sat(to(C.deep, deepG, 6));
    // The clock of his recovery runs once he is seen out of the block.
    if (!(given.under > 0.5) || t > 1.5) seen += DT;
    chaseV = 0;
    if (o) {
      const dx = o.x - I.x, dy = o.y - I.y;
      d = hypot2(dx, dy) || 1e-3;
      closing = -((o.vx - vx) * dx + (o.vy - vy) * dy) / d;
      const l0 = left(I.yaw);
      across = (o.vx - vx) * l0[0] + (o.vy - vy) * l0[1];
      let bearing = Math.atan2(dy, dx);
      if (lostG > 0) {
        // Bodies on top of each other give no steady bearing: he goes by
        // where that man is headed.
        const ov = hypot2(o.vx, o.vy), ahead = 0.35 * (1 - sat((d - 0.5) / 1)) + (ov > 0.5 ? 0.04 : 0);
        const raw = Math.atan2(dy + o.vy * ahead, dx + o.vx * ahead);
        way = way === null ? raw : way + clamp(wrap(raw - way), -0.12, 0.12) * lerp(0.3, 1, sat((d - 0.3) / 0.6));
        bearing = way;
      }
      const b = keep(wrap(bearing - I.yaw), turnSide), big = o.kind === "own" || o.kind === "free";
      turnSide = Math.abs(b) > 0.3 ? Math.sign(b) : 0;
      // Square to a loose man beside him; half turned to one further off.
      const close = big ? sat((3.4 - d + Math.max(0, closing) * 0.25) / 1.4) : 0, most = big ? 0.8 + 0.4 * close : 0.6;
      // A man well behind him is only glanced at.
      let turnTo = clamp(b * (big ? 0.7 + 0.3 * close : 0.55) * sat((6.5 - d) / 3), -most, most) * (1 - 0.6 * sat((Math.abs(b) - 2) / 0.8));
      if (wary > 0.001 && !big) turnTo = lerp(turnTo, clamp(b * 0.8, -1, 1) * sat((6.5 - d) / 3) * (1 - 0.6 * sat((Math.abs(b) - 2) / 0.8)), wary);
      // Doubling a man he squares up to him, and comes round after him
      // as that one works onto his teammate's hip.
      if (two > 0.001) {
        const lim = 1.25 + 0.5 * Math.max(o.hip || 0, 0.4 * wary);
        turnTo = lerp(turnTo, clamp(b * 0.9, -lim, lim), two);
      }
      if (lostG > 0) {
        // Beaten, he comes round after him, along the way he chases. Sent
        // back the other way he keeps his chest to him and gives ground.
        const off = wrap(Math.atan2(vy, vx) - bearing), moving = sat((sp - 0.6) / 1.2);
        // Where beaten blockers chase, one sent off another way at a run
        // is trailing the play, and turns to go there.
        if (shaped) trails = trails ? sp > 1.6 : sp > 2.4 && seen > 0.3;
        const along = trails ? 1 : 1 - sat((Math.abs(off) - 1) / 0.8);
        const chase = bearing + off * lerp(0.6, 0.85, sat((sp - 2.5) / 2)) * moving * along;
        chaseV = sp * along;
        const now = first && from ? from.yaw : first ? I.yaw : C.yaw.x;
        const after = now + wrap(chase - now);
        const plain = I.yaw + turnTo;
        let back = wrap(plain - after);
        if (backSide && Math.abs(back) > 1.8 && back * backSide < 0) back += backSide * 2 * Math.PI;
        if (lostG < 1 && !backSide) backSide = back >= 0 ? 1 : -1;
        yaw = after + back * (1 - lostG);
      } else yaw += turnTo;
    } else turnSide = 0;
    let opened = 0;
    if (deep > 0.001) {
      // Deep in his set a tackle opens his hips out toward the rusher,
      // and turns in after a man only once that one is close.
      const DOWN = Math.PI / 2, now = wrap(yaw - DOWN) * out;
      const big = !!o && (o.kind === "own" || o.kind === "free");
      const b = o ? wrap(Math.atan2(o.y - I.y, o.x - I.x) - DOWN) * out : 0;
      const sliding = sat((-vy - 0.4) / 1.2), close = big ? sat((2.6 - d) / 1.2) : 0;
      let want = Q.turn * (0.6 + 0.4 * sliding);
      if (big) {
        // Toward him, a little past square to him while he is in front.
        want = clamp(b + 0.3, Q.turn * 0.8, 1.05);
        want = lerp(want, clamp(b, -0.5, 1.2), close * (b < 0.1 ? 1 : 0.4));
      } else if (o && d < 3) want = lerp(want, clamp(b, -0.3, 1), 0.5 * sat((3 - d) / 1.5));
      opened = deep * (1 - smooth((Math.abs(now) - 1.5) / 0.6)) * (1 - two);
      yaw += wrap(DOWN + want * out - yaw) * opened;
    }
    if (dbl && dbl.turn > 0.001) yaw = dbl.turn > 0.98 && !first ? C.yaw.x + wrap(dbl.yaw - C.yaw.x) : yaw + clamp(wrap(dbl.yaw - yaw), -2.6, 2.6) * dbl.turn;
    if (first) C.yaw.x = from ? yaw + clamp(wrap(from.yaw - yaw), -1.2, 1.2) : yaw;
    C.yaw.x = yaw + wrap(C.yaw.x - yaw);
    const spin0 = C.yaw.v, yaw0 = C.yaw.x;
    to(C.yaw, yaw, lostG > 0 ? 14 : dbl && dbl.going !== null ? 14 : 9);
    const spin = lostG > 0 ? 7 : dbl && dbl.going !== null ? 6.5 : 4.5;
    if (dbl && !beaten) { C.yaw.v = clamp(C.yaw.v, spin0 - 0.7, spin0 + 0.7); C.yaw.x = yaw0 + C.yaw.v * DT; }
    C.yaw.v = clamp(C.yaw.v, -spin, spin);
    if (beaten) { C.yaw.v = clamp(C.yaw.v, spin0 - 0.8, spin0 + 0.8); C.yaw.x = yaw0 + C.yaw.v * DT; }
    const face = C.yaw.x, f = dir(face), l = left(face);
    const rel = o ? keep(wrap((lostG > 0 && way !== null ? way : Math.atan2(o.y - I.y, o.x - I.x)) - face), lookSide) : 0;
    lookSide = Math.abs(rel) > 0.3 ? Math.sign(rel) : 0;
    const threat = !o ? 0 : o.kind === "own" || o.kind === "free" ? 1 : o.kind === "held" ? 0.6 + 0.4 * wary : 0.45;
    const near = o ? sat((5.5 - d) / 3.5) * threat : 0;
    const soon = d - Math.max(0, closing) * 0.3;
    const open = o && o.kind !== "held" ? (o.kind === "near" ? 0.5 : 0.45 + 0.55 * sat(closing / 2.5)) * sat(1.6 - Math.abs(rel)) * (1 - lostG) : 0;
    // He gathers and loads his hands as the man comes, then strikes.
    const meetG = working ? 0.6 * (1 - dbl.hold) : sat((2.2 - soon) / 0.9) * open;
    const cockG = o && o.two ? (0.6 + 0.3 * wary) * (1 - lostG) : o && (o.kind === "own" || o.kind === "free") ? sat((4 - soon) / 1.3) * sat(1.8 - Math.abs(rel)) * (0.5 + 0.5 * sat(closing / 2)) * (1 - lostG) : o ? 0.7 * wary * sat((4.5 - d) / 1.5) * sat(1.8 - Math.abs(rel)) * (1 - lostG) : 0;
    if (first) { C.ready.x = near; C.meet.x = meetG; C.cock.x = cockG; }
    const meet = sat(to(C.meet, meetG, 18)), ready = sat(to(C.ready, near, 10)), cock = sat(to(C.cock, cockG, 12));

    // A man who comes within reach gets hit.
    cool -= DT;
    let tgt = hit ? I.foes.find((q) => q.id === hit.id) : null;
    if (!hit && !working && o && o.two && lostG <= 0.5 && d < 2.2) {
      const b = wrap(Math.atan2(o.y - I.y, o.x - I.x) - face);
      if (Math.abs(b) < 1.6) {
        tgt = o;
        hit = { id: o.id, t: 0, len: 1, side: Math.abs(b) < 1.1 ? 0 : Math.sign(b), rel: b, x: 0, y: 0, two: true };
        C.lean.v += 1.2; C.bob.v -= 0.3; steps.kick(2);
      }
    }
    if (!hit && !working && !(dbl && (dbl.turn > 0.1 || dbl.hold > 0.05)) && cool <= 0) {
      let bd = 1.55;
      for (const q of I.foes) {
        if (q.kind === "near" || q.down || (q.pass && t < 1) || (q.id === beaten && since < MINDS + kept - 0.4)) continue;
        // Recovering, he has no hands for anyone else.
        if (lostG > 0.5) continue;
        const dx = q.x - I.x, dy = q.y - I.y, e = hypot2(dx, dy), b = wrap(Math.atan2(dy, dx) - face);
        // A man somebody else has is helped on from close by and in front.
        const held = q.kind === "held", far = held ? e - 0.05 : e;
        if (far < bd && Math.abs(b) < (held ? 1.4 : 1.6)) { bd = far; tgt = q; }
      }
      if (tgt) {
        const b = wrap(Math.atan2(tgt.y - I.y, tgt.x - I.x) - face);
        hit = { id: tgt.id, t: 0, len: tgt.kind === "held" ? rr(0.7, 1.2) : rr(0.8, 1.4), side: Math.abs(b) < 0.8 ? 0 : Math.sign(b), rel: b, x: 0, y: 0 };
        C.lean.v += 1.4; C.bob.v -= 0.35; steps.kick(2);
      }
    }
    let on = false;
    if (hit) {
      hit.t += DT;
      if (tgt && hit.t < hit.len) {
        const dx = tgt.x - I.x, dy = tgt.y - I.y, e = hypot2(dx, dy) || 1e-3, b = wrap(Math.atan2(dy, dx) - face);
        if (e < (hit.two ? 2.4 : tgt.kind === "held" ? 1.85 : 1.8) && (Math.abs(b) < 1.9 || (e < 0.5 && hit.t > DT))) {
          on = true;
          // He stays on a double team for as long as it lasts.
          if (hit.two) hit.len = tgt.two ? Math.max(hit.len, hit.t + 0.3) : Math.min(hit.len, hit.t + 0.15);
          // He stays on a loose man for as long as that one stays close.
          if (tgt.kind !== "held" && e < 1.4 && hit.t > hit.len - 0.1 && hit.t < 3) hit.len = hit.t + 0.4;
          // Bodies this close give no steady bearing.
          const aimAt = face + b;
          hit.way = hit.way === undefined ? aimAt : hit.way + clamp(wrap(aimAt - hit.way), -0.06, 0.06) * sat((e - 0.3) / 0.4);
          hit.rel = wrap(hit.way - face);
          const w = dir(hit.way); hit.x = w[0]; hit.y = w[1];
        } else hit.len = hit.t;
      } else if (!tgt) hit.len = Math.min(hit.len, hit.t);
      if (hit.t > hit.len + 0.3) { cool = tgt && tgt.kind !== "held" ? rr(0.15, 0.35) : rr(0.35, 0.9); hit = null; }
    }
    const hw = sat(to(C.hit, on ? 1 : 0, on ? 22 : 10)), one = to(C.one, hit ? hit.side : 0, 14);
    // How little room is left between him and the man he hits.
    const gapTo = on ? hypot2(tgt.x - I.x, tgt.y - I.y) : 9, jam = sat(to(C.jam, sat((1.25 - gapTo) / 0.5), 10));

    // Where he stands: out of other bodies, shading toward his man.
    let px = 0, py = 0;
    if (span) for (const q of I.around) {
      const v = shove(span, q.span, -C.x.x, -C.y.x, 0.06);
      if (v) { px += v[0] * q.gain; py += v[1] * q.gain; }
    }
    const give = clampLen([px, py, 0], 0.45);
    // Mirroring: his weight goes where his man goes, and his feet follow.
    // Judged from the way he was set, so that turning to him keeps it.
    const side = o ? Math.sin(wrap(Math.atan2(o.y - I.y, o.x - I.x) - I.yaw)) : 0, sl = left(I.yaw);
    const mirror = o ? clamp((side * Math.min(d, 3) * 0.09 + across * 0.08) * (0.4 + threat), -0.18, 0.18) * (1 - lost) : 0;
    if (Math.abs(mirror - mirrored) > 0.12) { mirrored = mirror; steps.kick(2); }
    const sh = to(shade, mirror + (o ? 0 : C.look.x * 0.06) + W.sway(t) * 0.05 * H.shift + alive * 0.16 * Math.sin(t * 5.5 + ph), 8);
    let want = madd(mul(sl, sh), f, 0.05 * meet - 0.03 * cock * (1 - meet) + W.bob(t) * 0.02);
    if (o && o.kind === "held" && !hit && d < 2.8) {
      // Edging over to help a teammate.
      const e = (0.12 + 0.06 * wary) * sat((2.8 - d) / 1) * sat(1.5 - Math.abs(rel));
      want = [want[0] + ((o.x - I.x) / d) * e, want[1] + ((o.y - I.y) / d) * e, 0];
    }
    if (hit) {
      // He steps in to reach a man, and holds off one who is already on him.
      const into = (on ? clamp(gapTo - 1.0, -0.15, hit.two ? 0.35 : tgt.kind === "held" ? 0.18 : 0.12) : 0) * hw;
      want = [want[0] + hit.x * into, want[1] + hit.y * into, 0];
    }
    want = add(want, give);
    if (first && from && !dbl) {
      const back = Math.sin(Q.lean) * 0.14 * k, g = clampLen([from.p[1][0] + f[0] * back - I.x, from.p[1][1] + f[1] * back - I.y, 0], 0.5);
      C.x.x = g[0]; C.y.x = g[1];
    }
    // He shifts his weight about his spot no faster than his feet can follow.
    const x0 = C.x.x, y0 = C.y.x;
    to(C.x, want[0], 10); to(C.y, want[1], 10);
    const mv = clampLen([C.x.x - x0, C.y.x - y0, 0], 2.2 * DT);
    C.x.x = x0 + mv[0]; C.y.x = y0 + mv[1]; C.x.v = mv[0] / DT; C.y.v = mv[1] / DT;
    const x = I.x + C.x.x, y = I.y + C.y.x;

    // Trunk.
    const vf = vx * f[0] + vy * f[1], vl = vx * l[0] + vy * l[1];
    // Arriving: as he slows out of his slide he sits into it.
    if (first) C.slow.x = sp;
    const brake = sat(to(C.brake, sat((C.slow.x - sp) * 2.2), 10));
    to(C.slow, sp, 5);
    // Chasing, or running forward to get somewhere, he strides.
    const plainRun = sat((vf - (beaten ? 2.2 : 3)) / 1.2) * (1 - cock);
    const runG = working ? dbl.run : lostG > 0 ? Math.max(sat((chaseV - 0.6) / 1.2) * lostG, plainRun * (1 - lostG)) : plainRun;
    if (first) C.run.x = runG;
    const run = sat(to(C.run, runG, lostG > 0 ? 12 : 7));
    // Beaten, his arms leave their guard at once.
    const pumpG = lostG > 0 ? Math.max(lostG * lerp(0.75, 1, sat(chaseV / 1.5)), run) : run;
    if (first) C.pump.x = pumpG;
    const pumping = sat(to(C.pump, pumpG, 14));
    const lf = to(C.lf, clamp(vf * 0.03, -0.06, 0.1), 8), ll = to(C.ll, clamp(vl * 0.04, -0.13, 0.13), 8);
    const pace = to(C.pace, sat((sp - 2.5) / 2.5), 6);
    scanT -= DT;
    if (scanT <= 0) {
      scans++; scanT = H.scan * rr(0.6, 1.3);
      scan = (scans % 2 ? 1 : -1) * first0 * rr(0.6, 1.05) * (scans % 4 === 0 ? 0.15 : 1);
      if (!o && scans % 2 === 0) steps.kick(1);
    }
    const lookG = o ? clamp(rel, -1.2, 1.2) * (lostG > 0 ? 1 : 1 - 0.7 * sat((Math.abs(rel) - 2.2) / 0.8)) : scan;
    const look = to(C.look, (dw > 0.001 ? lerp(lookG, dbl.look, dw) : lookG) + W.turn(t) * 0.06, 16);
    const aim = to(C.aim, clamp(rel, -1, 1), 10);
    // The near hand stays after the man who beat him for a moment, once
    // he is seen. Decided then, so that it plays out whole.
    if (grabs === null && lostG > 0 && seen > 0) grabs = d < 7 && ago < 1;
    const grabG = lostG > 0 && (grabs === null ? d < 7 && ago < 1 : grabs) ? 1 - smooth((seen - 0.3) / 0.2) : 0;
    if (grabG > 0 && !grabSide) grabSide = Math.abs(rel) > 0.15 ? Math.sign(rel) : outside;
    if (first) C.grab.x = grabG;
    const grab = sat(to(C.grab, grabG, grabG > C.grab.x ? 16 : 14));
    const stride = to(C.stride, clamp(steps.split / (0.55 * k), -1, 1), 24);
    // The beat of his feet, carried up through trunk and arms.
    const work = to(C.work, sat((sp - 0.4) / 1.2) * Q.work * (1 - run) * (1 - 0.6 * hw), 8);
    const beat = to(C.beat, steps.rhythm, 26), pulse = to(C.pulse, steps.pulse, 22);
    let twist = to(C.twist, clamp(look * (o ? 0.4 + 0.25 * cock : 0.5) + (hit ? clamp(hit.rel, -1, 1) * 0.3 * hw : 0) + one * 0.2 * hw + grabSide * 0.2 * grab + outside * Q.blade * (1 - cock) * (1 - lost) - stride * 0.16 * run, -0.7, 0.7), 10) - beat * 0.1 * work;
    const load = to(C.load, steps.load, 14);
    const bounce = Math.sin(t * hz + ph) * H.bounce * (1 - sat(sp / 2));
    to(C.bob, 0, 16, 0.6);
    const lurch = lost * (1 - smooth((since - 0.1) / 0.6));
    const leanG = Q.lean + H.lean + lf + 0.02 * ready + 0.04 * meet + 0.04 * hw - 0.14 * jam + 0.03 * brake + 0.08 * lurch - 0.16 * run + 0.06 * grab + W.bob(t + 3) * 0.025;
    const hipG = Q.hip + H.hip - 0.01 * ready - Q.gather * Math.max(cock, hw) - 0.03 * brake + 0.03 * jam + 0.01 * pace + 0.07 * run - 0.02 * lurch;
    if (first) { C.lean.x = leanG; C.hip.x = hipG; }
    // He sits into each plant and comes up a little between them.
    let pitch = clamp(to(C.lean, leanG, 12, 0.8) + (pulse - 0.4) * 0.08 * work, 0.25, 0.8);
    let roll = clamp(ll + sh * 0.5 + load * 0.04 + beat * 0.05 * work + one * 0.08 * hw + grabSide * 0.1 * grab, -0.22, 0.22);
    let hz0 = (to(C.hip, hipG, 10) + bounce + C.bob.x - (pulse - 0.4) * 0.035 * work) * k;
    const sway = load * 0.02 + beat * 0.025 * work;
    const pos = [x + l[0] * sway - f[0] * Math.sin(pitch) * 0.14 * k, y + l[1] * sway - f[1] * Math.sin(pitch) * 0.14 * k, hz0];
    if (alive > 0.001) {
      // Looking for work, he keeps his weight and shoulders going.
      const a = Math.sin(t * 5.5 + ph), b = Math.sin(t * 8.3 + ph * 2);
      roll += 0.1 * a * alive; twist += 0.22 * b * alive; pitch += 0.06 * b * alive; pos[2] -= (0.03 + 0.03 * a) * alive * k;
    }
    if (dw > 0.001) {
      pitch = lerp(pitch, dbl.pitch, dw); roll = lerp(roll, dbl.roll + load * 0.04, dw); twist = lerp(twist, dbl.twist, dw);
      pos[0] = lerp(pos[0], dbl.x, dw); pos[1] = lerp(pos[1], dbl.y, dw); pos[2] = lerp(pos[2], (dbl.hip + C.bob.x) * k, dw);
    }
    // The hips open a little ahead of the chest.
    const hips = to(C.hips, outside * 0.12 * opened, 8);
    const hip = tipped(face, pitch * 1.1, roll * 0.4, twist * 0.35 + hips), chest = tipped(face, pitch * 0.9, roll, twist);
    const nod = to(C.nod, working ? dbl.nod : -0.06 - 0.05 * ready + 0.06 * jam + W.nod(t) * 0.04, 10);
    const head = lookFrame(chest, dir(face + look, nod), 1.1, mix(upOf(chest), UP, 0.7));
    const cf = dir(face + twist), cl = left(face + twist);
    const g = { pos, hip, chest, head, yaw: face, reach: 0.5, shrug: 0.1, hands: SIDES.map((S) => ({ at: madd(madd(madd(pos, cf, 0.7), cl, 0.2 * S.sg), UP, 0.45) })) };
    setTrunk(P, g);
    span = spanOf(P);
    if (dbl && dw > 0.001) dbl.fit(I.around, span);

    // Feet.
    if (first) steps.init(from || enter, pos, face, was);
    const others = [];
    const fx = dw > 0.001 ? pos[0] : x, fy = dw > 0.001 ? pos[1] : y;
    for (const q of I.around) if (q.feet && Math.abs(q.span.a[0] - fx) < 2 && Math.abs(q.span.a[1] - fy) < 2) for (const p of q.feet) others.push([p[0], p[1], 0.32]);
    const vel = dw > 0.001 ? clampLen([lerp(I.vx + C.x.v, dbl.vx, dw), lerp(I.vy + C.y.v, dbl.vy, dw), 0], 8) : clampLen([I.vx + C.x.v, I.vy + C.y.v, 0], beaten ? 10 : 7);
    const wide = to(C.wide, working ? 0.8 : lerp(1.06, 0.9, sat(sp / 4)) + 0.03 * cock, 6);
    // Sliding back deep, the split opens; shuffling across, he squares it.
    const stag = to(C.stag, (1 + 0.1 * sat(-vf / 3)) * (1 - 0.5 * sat(Math.abs(vl) / 2.5 - Math.abs(vf) / 5)), 6);
    const plant = (cock > 0.5 || on) && sp < 1.5 && !working ? lead : 0;
    if (alive > 0.5 && (scanT % 0.5) < DT) steps.kick(2);
    const gw3 = dbl ? dbl.hold : 0;
    g.feet = steps.update(pos, vel, face, { back: 0.06 + 0.04 * sat(vf * 0.4) + 0.08 * gw3, wide, stag: stag + 1.2 * gw3, heel: 0.03 + 0.05 * pace + 0.08 * dw, others, run, plant, hurry: dw, tempo: H.tempo * (1 - 0.08 * ready) * (1 - 0.15 * dw) });
    if (steps.landed >= 0) C.bob.v = Math.max(-0.6, C.bob.v - 0.2 - 0.15 * pace);
    let drop = 0;
    for (const S of SIDES) {
      const ft = g.feet[S.i], h = P.p[S.leg.a];
      const outw = clamp(((ft.at[0] - h[0]) * l[0] + (ft.at[1] - h[1]) * l[1]) * S.sg, -0.1, 0.5);
      ft.pole = norm(add(madd(f, l, (0.3 + outw * 1.1 + (S.sg === outside ? Q.open * 0.6 : 0)) * S.sg * (1 - 0.6 * run)), [0, 0, 0.15]));
      const max = (S.leg.lu + S.leg.ll) * k * 0.96, hd = Math.min(max * 0.97, hypot2(ft.at[0] - h[0], ft.at[1] - h[1]));
      const need = h[2] - ft.at[2] - Math.sqrt(max * max - hd * hd);
      drop = Math.max(drop, ft.planted ? need : need * (1 - 0.6 * run));
    }
    g.pos = [pos[0], pos[1], pos[2] - Math.max(0, to(C.drop, Math.min(drop, 0.2), drop > C.drop.x ? 28 : 14))];
    setTrunk(P, g);
    for (const S of SIDES) { setLeg(P, S, g.feet[S.i]); P.planted[S.i] = g.feet[S.i].planted; }

    // Hands.
    const A = P.p[SIDES[0].arm.a], B = P.p[SIDES[1].arm.a], mid = mix(A, B, 0.5);
    const af = dir(face + lerp(twist, aim, 0.6)), al = [-af[1], af[0], 0];
    const gripping = !!dbl && dbl.hands(), gw2 = dbl ? dbl.hold : 0;
    for (const S of SIDES) {
      const h = hands[S.i], sg = S.sg, so = P.p[S.arm.a], lat = mul(cl, sg);
      const reach = (S.arm.lu + S.arm.ll) * k * 0.96 + 0.05;
      h.next -= DT;
      if (h.jab < 0 && h.next <= 0) {
        h.next = rr(0.6, 1.8) / (0.6 + H.jab);
        if (alive > 0.5) h.next *= 0.4;
        if (!hit && !working && lost < 0.2 && run < 0.3 && R() < H.jab + 0.3 * ready + alive) { h.jab = 0; C.twist.v -= sg * 1.5; if (R() < 0.3 && hands[S.i ^ 1].jab < 0) hands[S.i ^ 1].jab = 0; }
      }
      let jab = 0;
      if (h.jab >= 0) {
        h.jab += DT / 0.45;
        jab = h.jab < 0.3 ? smooth(h.jab / 0.3) : 1 - smooth((h.jab - 0.3) / 0.7);
        if (h.jab >= 1) h.jab = -1;
      }
      const na = h.a(t), nb = h.b(t);
      const coil = cock * (1 - meet);
      // Each hand works against the leg on its side, and both give as a
      // foot comes down.
      const sw0 = -sg * beat * work, give0 = (pulse - 0.4) * work;
      const out = (H.out + Q.reach + 0.03 * ready - 0.03 * coil + 0.16 * jab + na * 0.025 + sg * asym + 0.08 * sw0) * k + (G.front - 0.3) * 0.5;
      const up = (H.up - Q.low + 0.04 * ready - 0.02 * coil + 0.06 * jab + nb * 0.02 - bounce + 0.06 * sw0 - 0.05 * give0 - (edge && sg === outside ? 0.02 : 0)) * k;
      const wd = (H.wide + Q.hands + 0.01 * ready - 0.02 * jab + na * 0.012 + 0.03 * sw0) * k;
      let at = [mid[0] + cf[0] * out + lat[0] * wd, mid[1] + cf[1] * out + lat[1] * wd, mid[2] + up];
      let fw = cf;
      if (meet > 0.005) {
        // A tackle's outside hand goes a little higher and wider, for the shoulder.
        const sh2 = edge && sg === outside ? 1 : 0;
        const r = (0.58 + 0.02 * sh2) * k, w2 = (0.12 + Q.hands + 0.05 * sh2) * k * sg;
        at = mix(at, [mid[0] + af[0] * r + al[0] * w2, mid[1] + af[1] * r + al[1] * w2, mid[2] + (-0.06 + 0.07 * sh2) * k], meet * 0.85);
        fw = norm(mix(cf, af, meet * 0.85), cf);
      }
      // Running after him, the arms pump against the legs.
      const gw = sg === grabSide ? grab : 0, pumpW = pumping * (1 - meet);
      if (pumpW > 0.005) {
        const sw = -sg * clamp(stride * 1.5, -1, 1) * lerp(0.3, 1, run);
        const pf = (0.12 + 0.3 * sw) * k, pl2 = 0.06 * k;
        at = mix(at, [so[0] + cf[0] * pf + lat[0] * pl2, so[1] + cf[1] * pf + lat[1] * pl2, so[2] + (-0.38 + 0.15 * sw) * k], pumpW);
      }
      if (gw > 0.005 && o) {
        const to2 = dir(face + clamp(rel, -1.7, 1.7)), r = clamp(d - 0.25, 0.6, 0.7) * k;
        at = mix(at, [so[0] + to2[0] * r + lat[0] * 0.08 * k, so[1] + to2[1] * r + lat[1] * 0.08 * k, so[2] - 0.02 * k], gw);
        fw = norm(mix(fw, to2, gw * 0.8), cf);
      }
      const using = on && (hit.side === 0 || hit.side === sg);
      if (using) {
        // One hand re-fits about once a second.
        const cyc = (hit.t - 0.45) / 1.1, ph2 = cyc - Math.floor(cyc);
        const pump = cyc > 0 && (Math.floor(cyc) + (lead > 0 ? 0 : 1)) % 2 === S.i ? Math.sin(Math.PI * sat(ph2 / 0.35)) * 0.1 * k : 0;
        const sh2 = edge && sg === outside ? 1 : 0;
        let goal, nn;
        const toward = [hit.x, hit.y, 0];
        if (tgt.P) {
          const ang = trunkAngle(tgt.P, [-hit.x, -hit.y, 0]);
          const e = onTrunk(tgt.P, 1.6 + 0.08 * sh2, ang - sg * (0.32 + 0.2 * sh2), 0.03);
          goal = e.p; nn = e.n;
        } else {
          goal = [tgt.x - hit.x * 0.25 - hit.y * 0.12 * sg, tgt.y - hit.y * 0.25 + hit.x * 0.12 * sg, 1.36 * k]; nn = mul(toward, -1);
        }
        // Kept in front of the shoulder and on its own side.
        const r = sub(madd(goal, toward, -pump), so);
        const rf = Math.max(0.22 * k, r[0] * cf[0] + r[1] * cf[1]), rl = clamp(r[0] * lat[0] + r[1] * lat[1], -0.3 * k, 0.4 * k), ru = clamp(r[2], -0.15 * k, 0.2 * k);
        goal = sub(add(so, clampLen([cf[0] * rf + lat[0] * rl, cf[1] * rf + lat[1] * rl, ru], reach)), mid);
        h.goal = h.use.x > 0.02 ? add(h.goal, clampLen(sub(goal, h.goal), 0.08)) : goal; h.n = nn;
      }
      const use = sat(to(h.use, using ? 1 : 0, using ? 24 : 12));
      // Carried, the fingers point on and the palms half in; to strike,
      // the fingers come up.
      const strike = Math.max(meet, use, gw, jab * 0.6);
      let nrm = norm(madd(madd(fw, lat, lerp(-0.7, -0.25, strike)), UP, -0.6 * (1 - strike))), fd = norm(madd(madd(mul(UP, lerp(0.55, 1, strike)), fw, lerp(1, 0.5, strike)), lat, -0.2));
      const pw = pumpW * (1 - gw);
      const pole = norm(madd(madd([0, 0, -1], lat, 0.3 + H.flare * 0.4), fw, -0.4 - 0.6 * pw));
      if (pw > 0.005) { nrm = norm(mix(nrm, mul(lat, -1), pw), nrm); fd = norm(mix(fd, madd(fw, UP, 0.3), pw), fd); }
      if (use > 0.005) {
        at = mix(at, add(mid, h.goal), use);
        nrm = norm(mix(nrm, norm(madd(mul(h.n, -1), fw, 0.3)), use), nrm);
      }
      let pole2 = pole;
      if (gw2 > 0.005) {
        const G2 = dbl.grips[S.i];
        // Kept in his own frame, so that it comes round with him as he lets go.
        if (gripping) { const gx = G2.at[0] - mid[0], gy = G2.at[1] - mid[1]; h.held = [gx * f[0] + gy * f[1], gx * l[0] + gy * l[1], G2.at[2] - mid[2]]; }
        if (h.held) {
          const q = h.held;
          at = mix(at, [mid[0] + f[0] * q[0] + l[0] * q[1], mid[1] + f[1] * q[0] + l[1] * q[1], mid[2] + q[2]], gw2);
          const w3 = gripping ? gw2 : gw2 * gw2;
          nrm = norm(madd(mix(nrm, G2.n, w3), fw, 0.3 * w3 * (1 - w3)), nrm); fd = norm(madd(mix(fd, G2.f, w3), UP, 0.5 * w3 * (1 - w3)), fd); pole2 = norm(mix(pole, G2.pole, w3), pole);
        }
      } else if (h.held) h.held = null;
      fd = norm(reject(fd, nrm), UP);
      // Carried with his shoulders, so that moving does not drag them.
      const dx = at[0] - mid[0], dy = at[1] - mid[1], loc = [dx * f[0] + dy * f[1], dx * l[0] + dy * l[1], at[2] - mid[2]];
      if (first) setV(h.at, loc);
      const c0 = [h.at[0].x, h.at[1].x, h.at[2].x], v0 = [h.at[0].v, h.at[1].v, h.at[2].v];
      const firm = gripping ? gw2 : 0;
      let c = toV(h.at, loc, 30 + 30 * firm);
      // No faster, and no more abruptly, than a hand goes.
      const hv = add(v0, clampLen(sub(clampLen(mul(sub(c, c0), 60), 6 + 3 * firm), v0), 1.6 + 0.8 * firm));
      c = madd(c0, hv, DT);
      for (let i = 0; i < 3; i++) { h.at[i].x = c[i]; h.at[i].v = hv[i]; }
      at = [mid[0] + f[0] * c[0] + l[0] * c[1], mid[1] + f[1] * c[0] + l[1] * c[1], mid[2] + c[2]];
      let arm = sub(at, so);
      const ln = len(arm), most = gw2 > 0.005 ? reach + 0.03 * gw2 : reach, least = (0.28 - 0.06 * gw2) * k;
      if (ln > most) arm = mul(arm, most / ln);
      else if (ln < least) arm = mul(norm(madd(arm, cf, (least - ln) * 1.5 + 0.02), cf), least);
      at = add(so, arm);
      const ax = norm(arm);
      let pl = norm(reject(pole2, ax), lat);
      if (h.pole) { const was = norm(reject(h.pole, ax), pl); pl = norm(add(was, clampLen(sub(pl, was), 0.12)), pl); }
      h.pole = pl;
      const q = handFrame(S, fd, nrm);
      h.q = h.q ? slerp(h.q, q, 0.35) : q;
      setArm(P, S, { at, q: h.q, pole: pl, soft: 0.05 });
      P.curl[S.i] = 0.3 + 0.2 * use + 0.4 * pw + 0.3 * gw + 0.25 * gw2;
    }
    finish(P);
    first = false; t += DT;
    return P;
  }
  return { step, pose: P, style: H.name, role: kind, lead, get chasing() { return C.run.x; }, get reaching() { return C.grab.x; }, get recovering() { return minds; }, get span() { return span; }, get foe() { return foe; }, get hitting() { return dbl && dbl.id !== null ? dbl.id : hit && hit.t < hit.len ? hit.id : null; }, double: dbl, feet: () => steps.spots() };
}
