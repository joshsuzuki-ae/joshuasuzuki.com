// One rep of pass protection. The two meet with a hit and grapple chest
// to chest, the rusher swung onto half the blocker where the quarterback
// sees him. Exchange follows exchange until the block ends. A rep about
// to be lost shows the rusher working onto the blocker's hip beforehand.
//
// Takes the same `spec` as fight() and returns the same kind of object.
import { Pose, SIDES, tipped, finish, upOf } from "../../rig.js";
import { SHAPES, GIRTH, overlapNow } from "../../body.js";
import { setTrunk, moveTrunk, setLeg, lookFrame } from "../../poser.js";
import { dot, norm, clamp, lerp, sat, smooth, smoother, ramp, wrap, dir, rng, hash, clampLen, mix, slerp } from "../../math.js";
import { spanOf, spotSpan, shove } from "../../space.js";
import { hypot2, hypot3 } from "../../../../../js/gameday/hypot.js";
import { createReader } from "./read.js";
import { createStage, SHOW } from "./pass-show.js";
import { createGait } from "./gait.js";
import { createWay, tellMoved } from "./way.js";
import { createHand, holdOf, refit, placeHand, leanIn } from "./hands.js";
import { RUSHES, deal } from "./plan.js";
import { createGrapple, blankShape, MANNERS } from "./pass-grapple.js";
import { mateNow } from "./mate.js";

const DT = 1 / 60, UP = [0, 0, 1], PI = Math.PI;
// Tuning: lean in radians, hip height in rest units, room between shoulders.
const TUNE = { leanA: 0.56, leanB: 0.6, spreadA: 0.1, spreadB: 0.1, hipA: 0.85, hipB: 0.85, gap: 0.6, hang: 0.52, build: 0.75, clear: 1.6, onto: 0.95, press: 0.055 };
// Radians round the blocker, off the line from the quarterback, that each
// move has gained as it comes free in the shaped pocket.
const ROUND = { speed: 1.15, power: 1.05, inside: 1.15, swim: 1.1 };

const fol = (x = 0) => ({ x, v: 0 });
// `top` caps how fast it moves.
function to(o, g, w, z = 1, top = 0) {
  for (let i = 0; i < 2; i++) { o.v += ((g - o.x) * w * w - 2 * z * w * o.v) * (DT / 2); if (top) o.v = clamp(o.v, -top, top); o.x += o.v * (DT / 2); }
  return o.x;
}
// Radians off the line from the quarterback at which a held rusher shows
// on half his blocker, how far the exchanges carry him either way, and
// the bounds that keep him looking held. `plant` is the share of the
// swing the rusher takes, so the blocker stays on his spot. `faceA`
// and `faceB` turn each man off the line between them.
const HELD = { inner: { at: SHOW, swing: 1.6, lo: 0.66, most: 1.15, plant: 0.6, faceA: -0.2, faceB: -0.1 }, outer: { at: 0.74, swing: 1.6, lo: 0.55, most: 1.1, plant: 0.6, faceA: -0.22, faceB: -0.1 }, plain: { at: 0.6, swing: 1.2, lo: 0.4, most: 0.8, plant: 0.7, faceA: -0.25, faceB: -0.1 } };
const soft = (x, lo, hi, r) => (x < lo + r ? lo + r * Math.exp((x - lo - r) / r) : x > hi - r ? hi - r * Math.exp((hi - r - x) / r) : x);

// Trunk and helmet volumes kept apart.
const VOL = {};
for (const [b, S] of Object.entries(SHAPES)) {
  const big = b === "lineman";
  VOL[b] = [...S.slice(0, 4).map((c) => ({ bone: c.bone, a: c.a, b: c.b, r: c.r - (big ? 0.01 : 0) })),
    { bone: 4, a: [-0.1, 0.37, 0.06], b: [0.1, 0.37, 0.06], r: big ? 0.12 : 0.1 },
    { bone: 6, a: [0, 0.05, 0.0], b: [0, 0.02, 0.08], r: 0.145 }];
}
const caps = () => VOL.lineman.map(() => ({ a: [0, 0, 0], b: [0, 0, 0], r: 0 }));
const VA = caps(), VB = caps();
function vol(o, P) { const V = VOL[P.build]; for (let i = 0; i < 6; i++) { P.atTo(o[i].a, V[i].bone, V[i].a); P.atTo(o[i].b, V[i].bone, V[i].b); o[i].r = V[i].r * P.k; } return o; }
// How far B must move along (fx, fy) to clear A.
function crowding(A, B, fx, fy, tm, hm) {
  vol(VA, A); vol(VB, B);
  let need = -1;
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
    const x = VA[i], y = VB[j], R = x.r + y.r + (i === 5 || j === 5 ? hm : tm), o = overlapNow(x, y);
    if (R - o.l < -0.3) continue;
    const dx = o.q[0] - o.p[0], dy = o.q[1] - o.p[1], al = dx * fx + dy * fy, off = hypot3(dx - fx * al, dy - fy * al, o.q[2] - o.p[2]);
    if (off < R) need = Math.max(need, Math.sqrt(R * R - off * off) - al);
  }
  return need;
}

export function rep(spec) {
  const read = createReader(spec), stage = createStage(spec);
  const R = rng(hash(`rep|${read.seed}`));
  const poses = spec.builds.map((b) => new Pose(b));
  const girth = poses.reduce((s, P) => s + GIRTH[P.build].front * P.k, 0);
  const size = (poses[0].k + poses[1].k) / 2.1 + (girth - 0.67) * 0.35;
  const edge = !!spec.edge || read.wide, outward = spec.out || (R() < 0.5 ? 1 : -1);
  const forced = RUSHES[spec.rush] ? spec.rush : null;
  let named = forced || read.rush();
  const style = deal(R, edge, read.deal, named);
  let rush = style.b;
  const jit = (a) => (R() - 0.5) * a;
  const head = style.head;
  const gap0 = (TUNE.gap + jit(0.03)) * size * (girth / 0.672) ** 0.6;
  const ph = [R() * 6.28, R() * 6.28, 1.2 + R() * 1.2];
  const own = R();
  let meant = 0;
  const sideFor = (n) => meant || (n === "speed" ? outward : n === "inside" ? -outward : edge ? (own < 0.8 ? outward : -outward) : own < 0.5 ? 1 : -1);
  let side = sideFor(rush.name);

  const C = { x: 0, y: 0, vx: 0, vy: 0, axis: fol(), go: fol(), across: fol(), held: null, held0: 0, swung: 0, far: 0, u0: null, du: 0, want: 0, lagX: 0, lagY: 0 };
  const Q = { off: fol(), surge: fol(), sway: fol(), open: fol(), fa: fol(1), fb: fol(1), room: fol(), cx: fol(), cy: fol(), odds: fol(), win: fol(), D: fol(0.5), push: fol(), round: fol(), drive: fol(), home: fol(), kx: fol(), ky: fol(), near: fol(), more: fol(), calm: fol(), help: fol(), face: fol(), ox: fol(), oy: fol(), skew: fol(), square: fol(), back: fol(), shown: fol(), mate: fol(), shove: fol(), back2: fol(), calmB: fol(), th: 0, old: fol() };
  const S = blankShape();
  let t = 0, first = true, out = null, ot = 0, way = 0;
  let home = side, lastStrike = -1, strikes = 0, swimAt = -9;
  let due = Infinity, won = 0, winAt = 0, from = 0;
  const rounds = read.rounds();
  // In the shaped pocket: the shoulder he comes out by, counted across his
  // way to the quarterback, and how the build is timed.
  let sh = 0, build = rounds ? read.build(rush.name) : TUNE.build, told = 0, sure = false;
  // After the throw each pair lets go in its own time.
  const stagger = ((style.n * 3 + (style.o >> 4)) % 5) / 4;
  let gone = -1, lingered = false;
  // Who has the inside hand on each lane: 0 the blocker, 1 the rusher.
  const inner = [0, 0];
  // The second blocker, when one is drawn holding this rusher.
  let mate = null, mateSide = 0, mateWas = 0, mateN = 0, pushAt = -9, pushG = 1, fitted = false;
  const eye = [0, 0, 1.8];

  const men = poses.map((P, k) => {
    const Sh = SHAPES[P.build], st = k ? rush : style.a;
    const enter = spec.enter && spec.enter[k];
    const lead = !k && edge ? -outward : R() < 0.5 ? 1 : -1;
    const gait = createGait(P, R, { width: (k ? 0.26 : 0.3) + st.wide + jit(0.03), stagger: (k ? 0.15 : edge ? 0.16 : 0.1) + st.stag + jit(0.03), lead, stride: st.stride * (0.95 + R() * 0.1), lift: 0.07 + (st.lift || 0) + R() * 0.015, splay: 0.14 + R() * 0.14, chop: 1.4 });
    return {
      k, P, s: k ? -1 : 1, ru: Sh[5].r * P.k, rf: Sh[6].r * P.k, flare: k ? 0.55 + R() * 0.25 : st.flare, gait, enter,
      lean: k ? TUNE.leanB + rush.lean + style.spread * TUNE.spreadB * 0.5 + jit(0.06) : TUNE.leanA + st.lean + rush.give + style.spread * TUNE.spreadA + jit(0.05),
      hip: (k ? TUNE.hipB - head.tall * 0.4 : TUNE.hipA + head.tall) + st.hip + jit(0.02),
      chin: head.chin[k] + jit(0.06), chest: head.chest * (k ? 0.7 : 1), nod: fol(),
      pitch: fol(), rise: fol(), turn: fol(), roll: fol(), load: fol(), bob: fol(), drop: fol(), back: fol(0.05), wide: fol(1), gx: fol(), gy: fol(), up: fol(), yaw: fol(), shift: fol(), gShift: 0, heft: (k ? 1 : st.shift) * (0.9 + R() * 0.3), cant: st.cant, blade: st.blade,
      hands: SIDES.map(createHand), elbow: [null, null], fig: { pos: [0, 0, 0], reach: 0.8, shrug: 0.12, hands: [{ at: [0, 0, 0] }, { at: [0, 0, 0] }] },
      f: [1, 0, 0], l: [0, 1, 0], vel: [0, 0], was: null, at: [0, 0, 0], others: [[0, 0, 0.4], [0, 0, 0.4]],
      o: { back: 0.05, wide: 1, heel: 0.05, others: null, free: false, tempo: 0.92 },
      rest: [0, 1].map(() => ({ at: [0, 0, 0], n: [0, 0, 0], f: [0, 0, 0], p: [0, 0, 0] })),
      fw: [0, 0, 0], lat: [[0, 0, 0], [0, 0, 0]],
    };
  });
  const [MA, MB] = men;
  // Lane 0 is the blocker's left.
  const hand = (k, lane) => men[k].hands[k ? lane ^ 1 : lane];
  const laneOf = (sd) => (sd > 0 ? 0 : 1);

  // ---- Hands.
  // On the side the rusher shows, his hand clamps the outer or top edge
  // of the blocker's pad, in the quarterback's sight, and the blocker's
  // hand works inside it. On the far side the blocker has the outside.
  const SEEN_B = ["cap", "rim", "crown"], IN_B = ["high", "chest", "high"], IN_A = ["shoulder", "high", "top"], OUT_A = ["chest", "high", "shoulder"];
  const EDGE_A = ["shoulder", "arm", "top"], EDGE_B = ["edge", "top", "edge"];
  function pickKind(k, lane, not) {
    const near = lane === laneOf(home);
    const pool = k ? (near ? (edge ? EDGE_B : SEEN_B) : IN_B) : near ? (edge ? EDGE_A : IN_A) : edge ? EDGE_A : OUT_A;
    let i = Math.floor(R() * pool.length);
    if (pool[i] === not) i = (i + 1) % pool.length;
    return pool[i];
  }
  const fitFor = (k, lane, not) => holdOf(pickKind(k, lane, not), R(), R());
  function openHands() {
    api.fits[0].length = api.fits[1].length = 0;
    for (const lane of [0, 1]) {
      inner[lane] = lane === laneOf(home) ? 0 : 1;
      for (const k of [0, 1]) { const h = hand(k, lane); h.fit = fitFor(k, lane); api.fits[k].push(h.fit.kind); }
    }
  }
  // One hand takes a new hold. Most slide there; now and then one lifts
  // for a short strike, never two at once.
  function reset(by, lane, strike) {
    const h = hand(by, lane);
    if (h.gOff > 0.5 || h.gMate > 0.3) return;
    const fit = fitFor(by, lane, h.fit.kind);
    const hit = strike && t - lastStrike > 0.55;
    if (hit) { lastStrike = t; strikes++; }
    refit(h, fit, hit ? (by ? "chop" : "refit") : "slide", hit ? 0.2 : 0.22);
    api.fits[by].push(fit.kind);
    if (hit) api.resets++;
  }

  // A hold known to be short gets its exchanges in sooner.
  const brief = stage.span < 1.1;
  const fight = createGrapple(rng(hash(`grapple|${read.seed}`)), {
    rush: rush.name, block: style.a.name, start: (brief ? 0.12 : 0.2) + R() * 0.08, tempo: (brief ? 0.7 : stage.loose ? 0.85 : 1) * (0.92 + R() * 0.16), force: 1,
    manner: MANNERS[(style.n + (style.o >> 6)) % MANNERS.length],
    onBeat(b, n) {
      api.move = b.name; api.moves.push(b.name);
      const lane = laneOf(b.off >= 0 ? home : -home);
      if (n > 0 || brief) reset(b.by, n % 3 === 2 ? lane ^ 1 : lane, n % 3 === 1 || (b.name === "club" && strikes % 2 === 0));
      if (n % 2 === 0) reset(1 - b.by, lane ^ 1, false);
      if (b.name === "swim" && edge) swimAt = t;
      const m = men[b.by], o = men[1 - b.by], dirn = Math.sign(b.sway || b.off) * home;
      m.gShift = dirn * m.s * 0.05 * m.heft; o.gShift = dirn * o.s * 0.08 * o.heft;
      MA.gait.kick(1); MB.gait.kick(1);
    },
  });

  // ---- The course of the rep.
  const oddsNow = () => {
    const o = clamp(read.odds(due) * 2 - 1, -1, 1);
    return Number.isFinite(due) ? Math.max(o, clamp(1 - (due - 0.5) / 1.2, -1, 1)) : o;
  };
  // The side he will come out on.
  function winSide(A, B) {
    const ax = C.held ?? C.axis.x, lx = -Math.sin(ax), ly = Math.cos(ax);
    const k = rounds && read.shoulder(Number.isFinite(due) ? due : 0.6);
    if (k) return turnFor(k, A);
    const W = read.way(), agree = W ? W[0] * lx + W[1] * ly : 0;
    if (read.told() && Math.abs(agree) > 0.05) return Math.sign(agree);
    const moved = (B.x - A.x) * lx + (B.y - A.y) * ly + 0.25 * ((B.vx - A.vx) * lx + (B.vy - A.vy) * ly);
    if (Math.abs(agree) > 0.3) return Math.sign(agree);
    if (Math.abs(moved) > 0.15) return Math.sign(moved);
    return side;
  }

  // Which way the line between them turns to bring him out by shoulder k.
  function turnFor(k, A) {
    const q = read.aim();
    if (!q) return -k;
    const ax = C.held ?? C.axis.x, goal = Math.atan2(A.y - q[1], A.x - q[0]) - k * 1.2;
    const d = wrap(goal - ax);
    return Math.abs(d) > 0.3 ? Math.sign(d) : -k;
  }

  // The shoulder, counted the same way, that turning `sd` brings him out by.
  function across(sd, B) {
    const q = read.aim();
    if (!q) return 0;
    const ax = C.held ?? C.axis.x, c = ((q[0] - B.x) * Math.cos(ax) + (q[1] - B.y) * Math.sin(ax)) * sd;
    return c > 0 ? 1 : -1;
  }

  // The side the rusher shows on.
  function showSide(A, B) {
    const q = read.aim();
    if (!q) return meant || side;
    const led = stage.led();
    if (led) return led;
    if (meant && due < build + 1.2) return meant;
    const skew = wrap(Math.atan2(B.y - A.y, B.x - A.x) - Math.atan2(A.y - q[1], A.x - q[0]));
    if (edge) return Math.abs(skew) > 0.15 ? Math.sign(skew) : meant || side;
    return stage.side() || meant || side;
  }

  function think(A, B) {
    due = forced && !spec.shedIn ? Infinity : read.due();
    if (!named && !forced && t < 0.3) { const n = read.rush(); if (n) { named = n; rush = style.b = RUSHES[n]; api.rush = fight.rush = n; if (rounds) build = read.build(n); } }
    if (rounds && !won) {
      const n = read.named();
      if (n && n !== told) { told = n; meant = winSide(A, B); }
    }
    if (gone < 0 && read.over()) gone = t;
    if (gone >= 0 && !lingered && stage.lingers()) lingered = true;
    if (!won && (due < build || (rounds && read.hip() > 0.05 && due < build + 0.3))) {
      // Decided once, as the build begins, so that nothing switches midway.
      sh = rounds ? read.shoulder(due) : 0;
      won = sh ? turnFor(sh, A) : winSide(A, B); winAt = t; C.held = C.axis.x; C.held0 = C.held; C.far = -1; C.u0 = null; C.swung = wrap(Math.atan2(B.y - A.y, B.x - A.x) - C.held); from = Q.surge.x;
      api.move = "shed"; api.moves.push("shed");
      const l = laneOf(won);
      refit(hand(1, l), holdOf("shoulder"), "chop", 0.2); api.resets++;
      // The blocker keeps his near hand on him.
      refit(hand(0, l), holdOf(edge ? "shoulder" : "arm"), "slide", 0.25);
      MB.gait.kick(3);
    } else if (won && !(due < build + 0.4) && t - winAt > 0.1) {
      // Called off: he goes on working the same side.
      won = 0; sh = 0; C.held = null; api.move = fight.beat ? fight.beat.name : "hold";
      read.show(0);
    }
    if (won && read.told() && Number.isFinite(due)) read.show(sh || across(won, B), due);
  }

  // ---- Shape.
  const BODY = ["pitch", "rise", "turn", "roll", "nod"];
  function shape(help) {
    S.drive = 0; S.fa = 1; S.fb = 1; S.loose = 0; S.arcW = 0;
    fight.step(S, t, !won && !out, stage.loose ? 0.85 : 1.05);
    const hm = first ? (Q.home.x = home) : to(Q.home, home, 8);
    S.off *= hm; S.sway *= hm; S.a.turn *= hm; S.a.roll *= hm; S.b.turn *= hm; S.b.roll *= hm;
    if (edge) {
      const u = (t - swimAt) / 0.5;
      S.arcW = ramp(u, 0, 0.25) * (1 - ramp(u, 0.65, 1)); S.arcA = lerp(1.3, 0.1, ramp(u, 0.3, 0.9));
    }
    const od = Q.odds.x;
    S.surge -= 0.04 * od; S.b.pitch += 0.04 * od; S.a.rise += 0.015 * od;

    // A second blocker's shoves rock the rusher away from him, and he
    // shoves back.
    const mw = sat(to(Q.mate, mate && !out && !won ? sat(mate.w || 0) : 0, 10));
    if (mw > 0.01) {
      // Between two men the pair's own fight gives some way to his.
      const own2 = 1 - 0.15 * mw;
      S.off *= own2; S.sway *= own2; S.b.roll *= own2; S.b.turn *= own2;
      const beat = mate ? sat(mate.beat || 0) : 0, n = mate && mate.n > 0 ? mate.n : 0, kind = mate ? mate.kind : "";
      if (n ? n !== mateN : beat > 0.5 && mateWas <= 0.5) {
        pushAt = t + (kind === "drive" ? 0.3 : 0.18); pushG = kind === "hit" ? 1 : 0.85;
        MB.gait.kick(1);
      }
      mateWas = beat; mateN = n;
      const sv = to(Q.shove, beat, 24, 0.7) * mw, u = (t - pushAt) / 0.32;
      const bk = (Q.back2.x = u > 0 && u < 1 ? (u < 0.3 ? smooth(u / 0.3) : 1 - smooth((u - 0.3) / 0.7)) * mw * pushG : 0);
      const wrench = kind === "wrench" ? 1.4 : 1, low = kind === "drive" ? -1 : 1;
      S.b.roll += -mateSide * 0.26 * sv + mateSide * 0.2 * bk; S.b.turn += -mateSide * 0.3 * sv * wrench + mateSide * 0.28 * bk;
      S.b.rise += 0.05 * sv * low - 0.04 * bk; S.b.pitch += -0.12 * sv + 0.08 * bk; S.b.nod += 0.2 * sv;
      S.sway += -mateSide * 0.1 * sv + mateSide * 0.05 * bk;
      S.a.roll -= mateSide * 0.1 * sv;
      if (mate) mate.push = sat(bk);
    } else { mateWas = 0; mateN = 0; Q.back2.x = 0; Q.shove.x = Q.shove.v = 0; if (mate) mate.push = 0; }

    // The build to a shed.
    // A win that comes early still takes its time getting there.
    let want = won ? Math.min(sat(1.08 - due / build), 0.1 + (t - winAt) / 0.45) : 0;
    if (won && rounds && !out) { const h = read.hip(); if (h !== null) want = Math.max(want, Math.min(h, 0.1 + (t - winAt) / 0.35)); }
    const w = sat(to(Q.win, out === "shed" ? 1 : want, out ? 12 : won ? 20 : 6));
    const gather = !won && Number.isFinite(due) ? ramp(-due, -build - 0.9, -build) : 0;
    S.drive = 0.12 * gather;
    if (w > 0.001) {
      const sd = won || way || side, e = smooth(w / 0.75), late = smooth((w - 0.2) / 0.8);
      const gain = 1 - (1 - w) * (1 - 0.6 * w);
      const fake = rush.name === "inside" && !rounds ? -0.14 * Math.sin(PI * sat(w / 0.45)) : 0;
      S.off = lerp(S.off, sd * (0.85 * size), gain) + sd * fake;
      S.surge = lerp(S.surge, Math.min(from, 0), e); S.sway = lerp(S.sway, sd * 0.06, gain);
      S.stall *= 1 - e;
      S.drive = lerp(S.drive, lerp(0.16, -0.25, w * (0.5 + 0.5 * w)), won || out ? 1 : sat(w * 5));
      S.open = lerp(S.open, -0.04, smooth((w - 0.1) / 0.7));
      if (rounds) { S.drive *= 1 - e; S.sway *= 1 - e; }
      S.fa = lerp(S.fa, rounds ? 0.7 : 0.6, e); S.fb = lerp(S.fb, 0.05, e);
      // He dips under the blocker's arm and comes up through it.
      const dip = Math.sin(PI * sat(w / 0.8));
      S.b.turn = lerp(S.b.turn, sd * 0.4, e); S.b.roll = lerp(S.b.roll, -sd * 0.26, e);
      S.b.pitch = lerp(S.b.pitch, 0.06 + 0.16 * dip, e); S.b.rise = lerp(S.b.rise, -0.02 - 0.09 * dip, e);
      S.a.turn = lerp(S.a.turn, sd * 0.35, late); S.a.roll = lerp(S.a.roll, sd * 0.18, late);
      S.a.pitch = lerp(S.a.pitch, 0.1, late); S.a.rise = lerp(S.a.rise, -0.02, late);
      S.a.nod *= 1 - e; S.b.nod *= 1 - e;
      S.loose = Math.max(S.loose, ramp(w, 0.3, 0.75));
      if (rush.name === "swim" && won) { S.arcW = ramp(w, 0.05, 0.3) * (1 - ramp(w, 0.7, 0.95)); S.arcA = lerp(1.35, 0.1, ramp(w, 0.35, 0.85)); }
      else S.arcW *= 1 - e;
    }
    // Neighbours and a man running past leave less room to work sideways.
    const K = 1 - 0.2 * sat(Q.room.x) * (1 - w);
    const Ks = K * (1 - berth.calm * berth.on * (1 - w));
    const Kb = 1 - to(Q.calmB, sat(2.5 * berth.calm * berth.on + 2 * hypot2(berth.at[2], berth.at[3])), 8) * 0.85 * (1 - w);
    if (Kb < 1) for (const c of BODY) { S.a[c] *= Kb; S.b[c] *= Kb; }
    S.surge *= Kb; S.stall *= Kb; S.off *= Kb; S.sway *= Kb;
    S.off *= Ks; S.sway *= Ks; S.surge *= K * (S.surge < 0 ? 1 - Q.near.x : 1);
    if (S.drive < 0) S.drive *= 1 - Q.near.x;
    // With the ball gone they fight on, easing off a little in turn.
    const calm = 1 - 0.35 * to(Q.calm, !won && !out && gone >= 0 && t - gone > 0.2 + 0.5 * stagger ? 1 : out ? Q.calm.x : 0, 5);
    S.off *= calm; S.sway *= calm; S.surge *= calm; S.drive *= calm; S.stall *= calm;
    if (calm < 1) for (const c of BODY) { S.a[c] *= calm; S.b[c] *= calm; }
    const hp = to(Q.help, won ? 0 : help, won ? 5 : 8);
    // Beside a helper who does not fit himself round the pair, it works
    // in less room.
    if (mate) fitted = true;
    const og = out ? Q.old.x : !fitted && spec.around && (help || (rounds && stage.doubled())) ? 0.3 : 0;
    const old = sat(first ? (Q.old.x = og) : to(Q.old, og, og ? 10 : 6));
    if (old > 0) {
      if (hp) S.off = lerp(S.off, hp > 0 ? Math.min(S.off, 0.06) : Math.max(S.off, -0.06), Math.min(1, Math.abs(hp)) * old);
      S.off *= 1 - 1.2 * old; S.sway *= 1 - 1.5 * old; S.surge *= 1 - 1.2 * old;
    }
    return w;
  }

  const api = {
    poses, move: "hold", moves: [], style, rush: rush.name, quiet: false, resets: 0, fits: [[], []],
    blendIn: stage.loose ? 0.22 : 0.3, blendOut: rounds ? 0.42 : stage.loose ? 0.32 : 0.45, holdOut: 0.2,
    holdFor: {
      get shed() { return rounds ? 0.1 : 0.15; },
      get release() { return read.won() ? (rounds ? 0.1 : 0.15) : gone >= 0 && !read.pile() && !stage.loose ? (lingered ? 0.05 + 0.2 * stagger : 0.05 + 0.5 * stagger) : stage.loose ? 0.1 : 0.3; },
    },
    inertia: { in: { brake: true, stiff: 6, ends: true, maxLin: 5 }, out: { stiff: 4.5, ends: true, maxLin: 5, maxV: 8, steady: {}, swing: 0.05, knees: true } },
    part: { way: () => parting() },
    // Held on only while handing back would put one man inside the other.
    holds(more, E) {
      if (spec.urgent && spec.urgent()) return false;
      // A rep ended as it began finishes taking the bodies over first.
      if (spec.enter && t < api.blendIn) return true;
      const U = spanOf(E[0]), V = spanOf(E[1]);
      if (out !== "shed" && !by) return more < 0.25 && !!shove(U, V);
      if (more > (by ? 0.6 : rounds ? 0.3 : 0.45)) return false;
      const g = hypot2(E[0].p[1][0] - E[1].p[1][0], E[0].p[1][1] - E[1].p[1][1]);
      // Nor while the poses underneath have them the other way about.
      const crossed = !!aside && g < 1.5 * size && dot([E[1].p[1][0] - E[0].p[1][0], E[1].p[1][1] - E[0].p[1][1], 0], aside) < 0.1 * size;
      return crossed || g < 0.8 * size || !!shove(U, V, 0, 0, 0.02);
    },
    step,
    dispose() { if (gave[0] || gave[1]) tellMoved(spec.sim.b, null); if (mate) { mate.on = 0; mate.push = 0; } },
  };

  function step(A, B, outcome) {
    if (outcome && !out) leave(A, B, outcome);
    const dx = B.x - A.x, dy = B.y - A.y, gap = hypot2(dx, dy), mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
    let vx = (A.vx + B.vx) / 2, vy = (A.vy + B.vy) / 2;
    const sp = hypot2(vx, vy);
    if (sp > 7) { vx *= 7 / sp; vy *= 7 / sp; }
    const raw = gap > 0.25 ? Math.atan2(dy, dx) : first ? A.yaw : C.axis.x;
    if (first) { C.x = mx; C.y = my; C.vx = vx; C.vy = vy; C.axis.x = raw; }
    if (!out) {
      // Carried along at the pair's own speed, so the bodies never trail it.
      C.vx += (vx - C.vx) * 0.3; C.vy += (vy - C.vy) * 0.3;
      C.x += C.vx * DT; C.y += C.vy * DT;
      const pull = lerp(0.12, 0.3, ramp(t, 0, 0.4));
      C.x += (mx - C.x) * pull; C.y += (my - C.y) * pull;
      // Through a shed the axis stays where it was, unless the simulation
      // swings the pair far round.
      let goal = raw;
      if (C.held !== null) {
        if (gap > 0.25) C.swung += wrap(raw - C.held0 - C.swung);
        if (!rounds) { const d = wrap(raw - C.held); C.held += (d - clamp(d, -0.6, 0.6)) + d * 0.004; }
        goal = C.held;
      }
      C.axis.x = goal + wrap(C.axis.x - goal);
      to(C.axis, goal, 10); C.axis.v = clamp(C.axis.v, -4, 4);
      const fx = Math.cos(C.axis.x), fy = Math.sin(C.axis.x);
      const gg = clamp(C.vx * fx + C.vy * fy, -4, 4), ga = clamp(-C.vx * fy + C.vy * fx, -4, 4);
      if (first) {
        C.go.x = gg; C.across.x = ga; due = read.due(); Q.odds.x = oddsNow();
        if (read.told()) { told = read.named(); meant = winSide(A, B); }
        side = home = showSide(A, B);
        openHands();
      }
      to(C.go, gg, 6); to(C.across, ga, 6);
      to(Q.odds, oddsNow(), 4);
      think(A, B);
    } else { ot += DT; C.vx *= 0.95; C.vy *= 0.95; C.x += C.vx * DT; C.y += C.vy * DT; }

    const around = spec.around ? spec.around() : NONE;
    const ax = C.axis.x, fx0 = Math.cos(ax), fy0 = Math.sin(ax);
    let help = (!out && spec.help && spec.help()) || 0;
    // A double team the simulation records, where neighbours are minded.
    const mate0 = !help && !out && rounds && spec.around && read.helper();
    if (mate0) help = -(mate0[0] - A.x) * fy0 + (mate0[1] - A.y) * fx0 > 0 ? 1 : -1;
    const M0 = spec.sim ? mateNow(spec.sim.b) : null;
    if (M0 !== mate) { if (mate) { mate.on = 0; mate.push = 0; } mate = M0; }
    if (mate && (mate.w > 0 || mate.side)) {
      const H0 = mate.P && mate.P.p ? mate.P.p[4] : null;
      mateSide = mate.side ? Math.sign(mate.side) : H0 ? (-(H0[0] - A.x) * fy0 + (H0[1] - A.y) * fx0 > 0 ? 1 : -1) : mateSide;
      if (!out && mateSide && mate.w > 0) help = mateSide;
    }
    makeWay(around, A, B);
    neighbours(around, fx0, fy0);
    const w = shape(help);
    const set = (o, g, k, z, top) => (first ? (o.x = g) : to(o, g, k, z, top));
    // Past the hit, bodies move no faster than this.
    const cap = t < 0.32 ? 3 : 1;
    const off = set(Q.off, S.off * (0.85 + 0.15 * size), 30), surge = set(Q.surge, S.surge * 0.7, 24), sway = set(Q.sway, S.sway, 24), drive = set(Q.drive, S.drive, 14);
    const open = set(Q.open, S.open, 30), fa = set(Q.fa, S.fa, 10), fb = set(Q.fb, S.fb, 10);
    const D = Q.D.x;
    // The line between the chests turns as the rusher works to one side.
    let th = Math.asin(clamp((off + Q.home.x * 0.12) / Math.max(D, 0.6), -0.97, 0.97));
    const swung = held(A, th, off, w);
    th += swung;
    // The same, in yards across.
    const lat = off + Q.back.x * Math.max(D, 0.6) + Q.home.x * 0.1;
    if (rounds) {
      let more = 0;
      const q = won && !out && sh && read.aim();
      if (q) {
        // Round him off the line from the quarterback: a little ahead of
        // the simulation, and never less far than it has gone.
        let u = Math.atan2(A.y - q[1], A.x - q[0]);
        // A quarterback running past close by does not drag the pair round.
        const begun = C.u0 !== null;
        if (!begun) { C.u0 = u; C.du = 0; }
        C.du += wrap(u - C.u0 - C.du);
        const du = clamp(C.du, Math.min(0, C.swung) - 0.75, Math.max(0, C.swung) + 0.75);
        if (du !== C.du) u = C.u0 + du;
        const got = clamp(-wrap(raw - u) * sh, -1.2, 2.2);
        const far = (ROUND[rush.name] || 0.95) * w * (1.7 - 0.7 * w);
        // Once round that far he stays round.
        C.far = Math.max(C.far, got + 0.2 * w, lerp(Math.max(got, -0.4), Math.max(far, got), smooth(w / 0.6)));
        const goal = u - sh * Math.min(C.far, 1.9);
        // Kept continuous, so that the long way round never flips.
        const from0 = begun ? C.want : C.swung, want = (C.want = from0 + wrap(goal - ax - from0));
        more = clamp(C.swung + clamp(want - C.swung, -1.8, 1.8) - th, -2.4, 2.4) * smooth(w / 0.35);
      } else if (out) more = Q.more.x;
      // No faster than a blocker can be carried round.
      to(Q.more, more, 20); Q.more.v = clamp(Q.more.v, -4.5, 4.5); th += Q.more.x;
    }
    // All of it together turns no faster than bodies can.
    const spin = (won || out || !rounds ? 3.6 : 3.0) * DT;
    if (first) Q.th = th; else Q.th += clamp(th - Q.th, -spin, spin);
    th = Q.th + berth.turn;
    const tc = Math.cos(berth.turn), ts = Math.sin(berth.turn);
    const line = ax + th, fx = Math.cos(line), fy = Math.sin(line);
    // Gaining the hip, the rusher does more of the going.
    const piv = 0.5 - 0.12 * w;
    clearOf(fx0, fy0);
    if (rounds && !out) onto(B, w);
    // Checked travel: the pair hangs back while a stall lasts and makes
    // the ground up after.
    if (!out) {
      const ll = hypot2(C.lagX, C.lagY), st = sat(S.stall) * (1 - w) * (1 - ramp(ll, 0.1, 0.3));
      const back = (1 - st) * 2.2 * DT;
      C.lagX -= C.vx * st * 0.7 * DT + C.lagX * back; C.lagY -= C.vy * st * 0.7 * DT + C.lagY * back;
    }
    // The rusher swings round a blocker who stays planted.
    const pl = H.plant * Q.shown.x * 0.6 * piv, ux = Math.cos(ax), uy = Math.sin(ax);
    const px = (fx - ux) * pl, py = (fy - uy) * pl;
    let ox = Q.cx.x + Q.kx.x + Q.ox.x + C.lagX + px + fx0 * (surge + drive) - fy0 * sway, oy = Q.cy.x + Q.ky.x + Q.oy.x + C.lagY + py + fy0 * (surge + drive) + fx0 * sway;
    // All told the pair strays only so far from where it is played.
    const ol = hypot2(ox, oy), leash = 0.45 + 0.4 * w;
    if (ol > leash) { const c = (leash + 0.25 * Math.tanh((ol - leash) / 0.25)) / ol; ox *= c; oy *= c; }
    const cx = C.x + ox, cy = C.y + oy;
    mid0 = cx; mid1 = cy;
    // Which way the helmets pass, easing through the middle.
    const pass = clamp(lat / 0.2, -1, 1);
    const free = out ? smooth(ot / 0.4) : 0;
    const travel = sat(hypot2(C.vx, C.vy) / 3);

    for (const m of men) {
      const k = m.k, P = m.P, G = k ? S.b : S.a, I = k ? B : A, s = m.s;
      const go = clamp(C.go.x * s, -3.5, 3.5);
      let pg = G.pitch, rg = G.rise, tg = G.turn * (k ? -1 : 1), og = G.roll * s;
      // A steady tilt and turn, given up when a move takes over.
      const live = 1 - free, ws = (won || home) * s;
      tg += (won || home) * (k ? -1 : 1) * m.blade * live * (1 - sat(Math.abs(tg) * 2.5));
      og += ws * m.cant * live * (1 - sat(Math.abs(og) * 5));
      // Each leans off the other's helmet.
      og -= pass * head.slip * 0.5 * live * (1 - w);
      const shift = to(m.shift, out ? 0 : m.gShift * (1 - 0.4 * sat(Q.room.x)) * (1 - w), 16);
      og += shift * 0.6;
      // Driving forward he leans in; giving ground he sits back a little.
      pg += (go > 0 ? 0.025 : 0.015) * go; rg -= 0.012 * Math.abs(go);
      og += clamp(C.across.x * s, -3, 3) * 0.02;
      if (out === "shed") {
        const e = ramp(ot, 0, 0.5);
        if (k) { tg *= 1 - e; og = -way * -0.14 * (1 - ramp(ot, 0.3, 0.8)); pg = 0.02; rg = 0.02; }
        // Beaten, he stumbles on after him, off balance.
        else { tg = way * 0.25 * (1 - 0.5 * e); pg = lerp(0.1, 0.22, ramp(ot, 0, 0.25)) - 0.2 * ramp(ot, 0.3, 0.7); rg = -0.05 * (1 - ramp(ot, 0.3, 0.7)); og = lerp(og, way * 0.2, ramp(ot, 0, 0.2)) * (1 - 0.6 * ramp(ot, 0.3, 0.7)); }
      } else if (out) { const e = ramp(ot, 0, 0.5); pg = lerp(pg, -0.25, e); rg = lerp(rg, 0.06, e); tg *= 1 - e; og *= 1 - e; }
      const load = to(m.load, m.gait.load, 14);
      to(m.bob, 0, 16, 0.6);
      const breathe = 0.025 * Math.sin(t * ph[2] * 2 + ph[k]);
      const pitch = soft(m.lean - m.up.x + set(m.pitch, pg, 34, 1, 2.8 * cap) + breathe, 0.15, 0.86, 0.1);
      const rise = set(m.rise, rg, 34, 1, 1.4 * cap);
      let turn = clamp(set(m.turn, tg, 34, 1, 4.5 * cap), -0.5, 0.5);
      const roll = 0.3 * Math.tanh((set(m.roll, og * 0.75, 34, 1, 2.6 * cap) + load * 0.04) / 0.3);
      // Shown on half a man, each keeps some of his squareness, so the
      // helmets pass beside each other.
      const sq = Q.shown.x;
      let yaw = ax + (k ? PI + th * fb + H.faceB * Q.home.x * sq : th * fa + H.faceA * Q.home.x * sq);
      // The blocker's chest stays mostly toward the play.
      if (!k && sq > 0 && !out) { const tot = Q.skew.x + (yaw - ax) + turn, lim = 1.15; if (Math.abs(tot) > lim * 0.7) turn -= (tot - soft(tot, -lim, lim, 0.3)) * sq; }
      if (rounds && w > 0) {
        // Carried round, the rusher keeps his chest to the quarterback.
        const q = k && read.aim();
        if (q) {
          const d = wrap(Math.atan2(q[1] - B.y, q[0] - B.x) - yaw);
          // With him behind, keep turning the way already begun.
          const g = Math.abs(d) > 2.4 && d * Q.face.x < 0 ? -Math.sign(d) * 1.3 : clamp(d, -1.3, 1.3);
          if (!out) { to(Q.face, g, 18); Q.face.v = clamp(Q.face.v, -6, 6); }
          yaw += Q.face.x * smooth(w);
        } else if (!k) yaw = ax + clamp(th * fa, -1.5, 1.5) + H.faceA * Q.home.x * sq;
      }
      if (out) {
        let goal = m.y0;
        if (out === "shed") {
          if (k) { const q = read.aim(); goal = q ? Math.atan2(q[1] - m.at[1], q[0] - m.at[0]) : I.yaw; goal = m.y0 + clamp(wrap(goal - m.y0), -1.2, 1.2); }
          else goal = m.y0 + clamp(wrap(Math.atan2(MB.at[1] - m.at[1], MB.at[0] - m.at[0]) - m.y0) * 0.8, way > 0 ? -0.2 : -1.6, way > 0 ? 1.6 : 0.2);
        } else if (k && !by) {
          // Let go to chase, he starts round toward where he is running,
          // and goes on round the way he began.
          const sp = hypot2(I.vx, I.vy);
          if (sp > 1.5) {
            const d = wrap(Math.atan2(I.vy, I.vx) - m.y0);
            if (!m.spin || Math.abs(d) < 2.2) m.spin = d < 0 ? -1 : 1;
            m.chased = m.spin * Math.min(1.2, Math.max(0, d * m.spin)) * ramp(sp, 1.5, 3.5) * ramp(ot, 0.05, 0.35);
          }
          goal = m.y0 + (m.chased || 0);
        }
        const d = wrap(goal - m.yaw.x);
        m.yaw.v = clamp(m.yaw.v + (d * 70 - m.yaw.v * 16) * DT, -5, 5); m.yaw.x += m.yaw.v * DT;
        yaw = m.yaw.x;
      } else { yaw += berth.turn; m.yaw.v = first ? 0 : clamp(wrap(yaw - m.yaw.x) / DT, -5, 5); m.yaw.x = yaw; }
      const f = m.f, l = m.l;
      f[0] = Math.cos(yaw); f[1] = Math.sin(yaw); l[0] = -f[1]; l[1] = f[0];
      const hz = soft(m.hip + rise + m.bob.x, 0.77, 1.08, 0.04) * P.k;
      let x, y;
      if (out) { exitAt(m, I, A, B); x = m.ex.x; y = m.ey.x; }
      else {
        const r = k ? D * (1 - piv) : -D * piv, hang = (Math.sin(pitch) * TUNE.hang - 0.2 * clamp(m.pitch.x, -0.3, 0.3)) * P.k, sh = load * 0.02 + shift;
        x = cx + fx * r - f[0] * hang + l[0] * sh; y = cy + fy * r - f[1] * hang + l[1] * sh;
        // Each exchange also carries the rusher across the view.
        if (sq > 0 && H !== HELD.plain) { const u = ax - Q.skew.x, c = (off + 0.06 * Q.home.x) * (k ? 0.45 : -0.15) * sq; x -= Math.sin(u) * c; y += Math.cos(u) * c; }
        // However the pieces add up, neither body lurches against the pair.
        if (!first && m.ox !== undefined) {
          let ex = x - C.x - m.ox, ey = y - C.y - m.oy;
          const el = hypot2(ex, ey), lim = (won || !rounds ? 3.3 : 2.6) * DT;
          if (el > lim) { ex *= lim / el; ey *= lim / el; }
          x = C.x + m.ox + ex; y = C.y + m.oy + ey;
        }
      }
      m.raw0 = x; m.raw1 = y;
      if (k && !out) { const ux = x - cx, uy = y - cy; back0 = ux * tc + uy * ts - ux; back1 = uy * tc - ux * ts - uy; }
      const fig = m.fig;
      fig.pos = [x + m.gx.x + berth.at[k * 2], y + m.gy.x + berth.at[k * 2 + 1], hz];
      fig.yaw = yaw;
      fig.hip = tipped(yaw, pitch * 1.0 + m.chest * 0.8, roll * 0.55, turn * 0.4);
      fig.chest = tipped(yaw, pitch * 0.9 - m.chest * 1.2, roll, turn);
      fig.shrug = 0.1 + 0.12 * sat(fight.strain * (k ? fight.gb[3] : fight.ga[3])) * live;
      // Eyes past the other helmet, on the side each has free.
      const glance = clamp(-lat * 1.2, -0.35, 0.35) * (1 - free);
      const chin = lerp(m.chin + set(m.nod, G.nod, 18), 0, free);
      const look = dir(yaw + turn * 0.6 + (k ? -glance * 0.8 : glance * 0.9), chin);
      fig.head = lookFrame(fig.chest, look, 1.2, mix(upOf(fig.chest), UP, 0.75));
      for (let i = 0; i < 2; i++) {
        const h = m.hands[i], a = fig.hands[i].at;
        if (h.rel) { a[0] = P.p[4][0] + h.rel[0]; a[1] = P.p[4][1] + h.rel[1]; a[2] = P.p[4][2] + h.rel[2]; }
        else { a[0] = x + f[0] * 0.8 + l[0] * 0.25 * SIDES[i].sg; a[1] = y + f[1] * 0.8 + l[1] * 0.25 * SIDES[i].sg; a[2] = hz + 0.4; }
      }
      m.go = go;
      setTrunk(P, fig);
      // The neck follows a lifted chin further than setTrunk takes it.
      if (m.chest > 0) { P.q[5] = slerp(fig.chest, fig.head, 0.45 + m.chest * 2); P.place(6); }
    }

    // Spacing.
    if (!out) {
      const need = clamp(crowding(poses[0], poses[1], fx, fy, TUNE.press, 0.04), -0.6, 0.5);
      const a0 = poses[0].p, b0 = poses[1].p;
      const now = ((b0[8][0] + b0[18][0] - a0[8][0] - a0[18][0]) * fx + (b0[8][1] + b0[18][1] - a0[8][1] - a0[18][1]) * fy) / 2;
      const close = clamp(gap0 + open - now, -0.5, 0.4);
      const goal = clamp(D + Math.max(need + 0.03, close), 0.45, 1.4);
      if (first) Q.D.x = goal;
      else {
        to(Q.D, goal, goal > D ? 26 : 18, 1, goal > D ? 2.2 : 1.6);
        if (Q.D.x < D + need - 0.01) Q.D.x += Math.min(0.03, (D + need - 0.01 - Q.D.x) * 0.5);
      }
      const dd = Q.D.x - D;
      MA.fig.pos[0] -= fx * dd * piv; MA.fig.pos[1] -= fy * dd * piv; MB.fig.pos[0] += fx * dd * (1 - piv); MB.fig.pos[1] += fy * dd * (1 - piv);
      MA.raw0 -= fx * dd * piv; MA.raw1 -= fy * dd * piv; MB.raw0 += fx * dd * (1 - piv); MB.raw1 += fy * dd * (1 - piv);
      MA.ox = MA.raw0 - C.x; MA.oy = MA.raw1 - C.y; MB.ox = MB.raw0 - C.x; MB.oy = MB.raw1 - C.y;
    } else {
      const want = parting();
      part = part ? norm(mix(part, want, 0.15), want) : want;
      const wide = out === "shed" || !!by;
      const need = clamp(crowding(poses[0], poses[1], part[0], part[1], wide ? 0.1 : 0.04, wide ? 0.1 : 0.05), 0, 0.7);
      const sm = to(Q.push, need, need > Q.push.x ? (wide ? 32 : 24) : 8), c = Math.max(sm, Math.min(need - 0.06, Q.push.x + 0.02), 0);
      const sa = out === "shed" ? 0.7 : 0.5;
      MA.fig.pos[0] -= part[0] * c * sa; MA.fig.pos[1] -= part[1] * c * sa; MB.fig.pos[0] += part[0] * c * (1 - sa); MB.fig.pos[1] += part[1] * c * (1 - sa);
    }

    for (const m of men) legs(m, around, travel);
    arms(fx, fy, w);
    finish(poses[0]); finish(poses[1]);
    if (spec.around && spec.sim && spec.sim.b) tell();
    first = false; t += DT;
  }

  // While he is held, the rusher is swung onto half the blocker as the
  // quarterback sees them, so that his helmet, shoulder and arm show. The
  // exchanges work him further round and back, never so far that he looks
  // free. Only the build to a win lets this go. Returns what to add to `th`.
  const H = edge ? HELD.outer : rounds || stage.loose ? HELD.inner : HELD.plain;
  function held(A, th, off, w) {
    const q = !out && read.aim();
    let on = 0, skew = Q.skew.x;
    if (q) {
      const dx = A.x - q[0], dy = A.y - q[1], d = hypot2(dx, dy);
      skew = wrap(C.axis.x - Math.atan2(dy, dx));
      // A quarterback close by or gone round the side is no guide.
      on = ramp(d, 0.6, 1.3) * (1 - ramp(Math.abs(skew), 1.6, 2.3));
      skew = clamp(skew, -1.6, 1.6);
    }
    if (first) { Q.skew.x = skew; Q.square.x = on; }
    else { to(Q.skew, skew, 10); to(Q.square, on, 8); }
    const k = sat(Q.square.x) * (1 - smooth(w / 0.7)) * (1 - sat(Q.old.x));
    if (first) Q.shown.x = k; else to(Q.shown, k, 12);
    let g = 0;
    if (k > 0) {
      const s0 = Q.skew.x, mine = s0 * home;
      // Where the simulation already has him further round, keep some of that.
      let at = H.at + style.spread * 0.03 + 0.2 * Math.max(0, mine - H.at);
      // Doubled from that side, he shows a little less of himself.
      if (Q.help.x * home > 0) at = lerp(at, 0.7, sat(Math.abs(Q.help.x)));
      const want = soft(at + off * home * H.swing, Math.min(H.lo, at), H.most, 0.1) * home;
      // Nor is he swung too far off where the simulation has him.
      g = (soft(want - s0, -1.15, 1.15, 0.2) - th) * k;
    }
    if (first) return (Q.back.x = g);
    to(Q.back, g, won ? 10 : 18); Q.back.v = clamp(Q.back.v, -3, 3);
    return Q.back.x;
  }

  // Gaining the hip, the rusher comes over his own ground, where he will
  // be handed back, and the blocker gives the room.
  function onto(B, w) {
    let gx = 0, gy = 0;
    if (won && MB.was) {
      const k = TUNE.onto * smooth(w);
      gx = (B.x + B.vx * DT - (MB.raw0 + back0 - Q.ox.x)) * k; gy = (B.y + B.vy * DT - (MB.raw1 + back1 - Q.oy.x)) * k;
      const l = hypot2(gx, gy), most = 0.7 * size;
      if (l > most) { gx *= most / l; gy *= most / l; }
    }
    to(Q.ox, gx, won ? 10 : 6); to(Q.oy, gy, won ? 10 : 6);
  }

  // Keeps the drawn pair off the quarterback, from whose eyes it is seen.
  function clearOf(fx, fy) {
    const q = read.aim();
    let gx = 0, gy = 0, near = 0;
    if (q && !out) {
      // Where the blocker's back would be.
      const bx = C.x - fx * 0.75 * size - q[0], by = C.y - fy * 0.75 * size - q[1], d = hypot2(bx, by) || 1;
      const want = TUNE.clear, need = clamp((want - d) * 0.7, 0, 0.45);
      near = 1 - ramp(d, want, want + 1.2);
      gx = (bx / d) * need; gy = (by / d) * need;
    } else if (out) { gx = Q.kx.x * 0.97; gy = Q.ky.x * 0.97; }
    if (first) { Q.kx.x = gx; Q.ky.x = gy; Q.near.x = near; }
    to(Q.kx, gx, 8); to(Q.ky, gy, 8); to(Q.near, near, 6);
  }

  // Off the path of men running past. `back0`, `back1` undo the turn made
  // for them, so that it is not taken for ground the rusher has lost.
  const berth = createWay(size), trunks = new Float64Array(8), going = new Float64Array(4), spots = [0, 0, 0, 0, read.girth(0), read.girth(1)];
  let mid0 = 0, mid1 = 0, back0 = 0, back1 = 0;
  function makeWay(around, A, B) {
    if (!spec.around || !spec.sim || !MA.was) return;
    const c = Math.cos(berth.turn), sn = Math.sin(berth.turn);
    for (const m of men) {
      const k = m.k * 4, P = m.P.p, ox = berth.at[m.k * 2] + mid0, oy = berth.at[m.k * 2 + 1] + mid1;
      let x = P[1][0] - ox, y = P[1][1] - oy;
      trunks[k] = mid0 + x * c + y * sn; trunks[k + 1] = mid1 - x * sn + y * c;
      x = P[5][0] - ox; y = P[5][1] - oy;
      trunks[k + 2] = mid0 + x * c + y * sn; trunks[k + 3] = mid1 - x * sn + y * c;
      going[m.k * 2] = out ? m.ex.v : C.vx; going[m.k * 2 + 1] = out ? m.ey.v : C.vy;
    }
    spots[0] = A.x; spots[1] = A.y; spots[2] = B.x; spots[3] = B.y;
    // Making way turns a shown rusher no further in behind his blocker.
    const keepIn = rounds && !won && Q.shown.x > 0.5 ? Math.max(0.1, (Q.skew.x + Q.th) * home - 0.55) : 1;
    berth.lo = home > 0 ? -keepIn : -1; berth.hi = home < 0 ? keepIn : 1;
    berth.step(read.passers(C.x, C.y, 8), around, trunks, going, !!out, mid0, mid1, spots);
  }

  // What others are told of the rusher's shift. Once he is let go it fades
  // out before he is handed back.
  const gave = [0, 0];
  function tell() {
    const k = out ? 1 - smooth(ot / 0.4) : 1;
    gave[0] = (berth.at[2] - back0) * k; gave[1] = (berth.at[3] - back1) * k;
    tellMoved(spec.sim.b, gave[0] || gave[1] ? gave : null);
  }

  const push = [0, 0, 0, 0];
  function neighbours(around, fx, fy) {
    let squeeze = 0;
    push[0] = push[1] = push[2] = push[3] = 0;
    for (const n of around) {
      if (berth.taken.length && berth.taken.includes(n)) continue;
      const d = hypot2(n.x - C.x, n.y - C.y) || 1, room = 1.5 + (n.r || 0.4);
      if (!out && d <= room) squeeze = Math.max(squeeze, 1 - sat((d - 0.9) / (room - 0.9)));
      const sp = n.span || spotSpan(n.x, n.y, (n.r || 0.4) * 0.75);
      for (const m of men) {
        if (!m.span) continue;
        const v = shove(m.span, sp, -(m.gx.x + (out ? 0 : Q.cx.x)), -(m.gy.x + (out ? 0 : Q.cy.x)), 0.14);
        if (!v) continue;
        const g = Math.max(n.gain ?? 0.65, 0.8);
        push[m.k * 2] += v[0] * g; push[m.k * 2 + 1] += v[1] * g;
      }
    }
    if (out) { to(Q.cx, Q.cx.x * 0.97, 10); to(Q.cy, Q.cy.x * 0.97, 10); }
    else { const nd = clampLen([(push[0] + push[2]) * 0.5, (push[1] + push[3]) * 0.5, 0], 0.5); to(Q.cx, nd[0], 12); to(Q.cy, nd[1], 12); }
    for (const m of men) {
      const vx = push[m.k * 2], vy = push[m.k * 2 + 1], r = out ? 1 : 0.75;
      let gx = vx * r, gy = vy * r;
      if (!out) { const al = (gx * fx + gy * fy) * 0.9; gx -= fx * al; gy -= fy * al; }
      const g = clampLen([gx, gy, 0], out ? 0.4 : 0.3);
      to(m.gx, g[0], 14); to(m.gy, g[1], 14);
      to(m.up, clamp(-(vx * m.f[0] + vy * m.f[1]) * 0.9, 0, 0.15), 8);
    }
    to(Q.room, squeeze, 6);
  }

  function legs(m, around, travel) {
    const P = m.P, fig = m.fig, p = fig.pos, k = m.k;
    moveTrunk(P, fig);
    m.span = spanOf(P);
    // How fast his hips travel, with the pair's own speed underneath.
    if (out) { m.vel[0] = m.ex.v + berth.vel[k * 2]; m.vel[1] = m.ey.v + berth.vel[k * 2 + 1]; }
    else if (m.was) {
      let ex = (p[0] - m.was[0]) / DT - C.vx, ey = (p[1] - m.was[1]) / DT - C.vy;
      const e = hypot2(ex, ey); if (e > 3) { ex *= 3 / e; ey *= 3 / e; }
      m.vel[0] += (C.vx + ex * 0.8 - m.vel[0]) * 0.2; m.vel[1] += (C.vy + ey * 0.8 - m.vel[1]) * 0.2;
    } else { m.vel[0] = C.vx; m.vel[1] = C.vy; }
    if (!m.was) m.was = [0, 0];
    m.was[0] = p[0]; m.was[1] = p[1];
    m.at[0] = p[0]; m.at[1] = p[1]; m.at[2] = p[2];
    // The man driving keeps his feet behind him; the man giving ground
    // keeps them under him.
    const drive = sat(0.5 + m.go * 0.35 - Q.odds.x * m.s * 0.3);
    const backG = out ? 0.04 : (k ? 0.04 : -0.02) + 0.08 * drive + clamp(m.pitch.x, -0.2, 0.2) * 0.2;
    const o = m.o;
    if (first) {
      m.back.x = backG;
      const ld = m.gait.leadOf(m.enter, fig.yaw);
      if (ld && (k || !edge)) m.gait.lead = ld;
      m.gait.init(m.enter, p, fig.yaw, backG);
    }
    o.back = to(m.back, backG, 8);
    o.wide = to(m.wide, 1 - 0.2 * sat(Q.room.x), 6);
    o.heel = out ? 0 : 0.04 + 0.12 * drive;
    o.free = !!out;
    const O = m.others, sp = men[1 - k].gait.spots();
    O.length = 2;
    for (let i = 0; i < 2; i++) { O[i][0] = sp[i][0]; O[i][1] = sp[i][1]; O[i][2] = 0.32 * size; }
    for (const n of around) {
      if (Math.abs(n.x - p[0]) > 2 || Math.abs(n.y - p[1]) > 2) continue;
      if (n.feet) for (const q of n.feet) O.push([q[0], q[1], 0.4]); else O.push([n.x, n.y, 0.65]);
    }
    o.others = O;
    const feet = m.gait.update(p, m.vel, fig.yaw, o);
    if (m.gait.landed >= 0) m.bob.v = Math.max(-0.7, m.bob.v - 0.35 - 0.2 * travel);
    let drop = 0;
    for (const Sd of SIDES) {
      const ft = feet[Sd.i], h = P.p[Sd.leg.a], a = ft.at, sg = Sd.sg;
      const wideF = clamp(((a[0] - h[0]) * m.l[0] + (a[1] - h[1]) * m.l[1]) * sg, -0.1, 0.5), c = (0.25 + wideF * 0.8) * sg;
      ft.pole = [m.f[0] + m.l[0] * c, m.f[1] + m.l[1] * c, 0.15];
      const max = (Sd.leg.lu + Sd.leg.ll) * P.k * 0.96, hd = Math.min(max * 0.97, hypot2(a[0] - h[0], a[1] - h[1]));
      drop = Math.max(drop, h[2] - a[2] - Math.sqrt(max * max - hd * hd));
    }
    if (first) m.drop.x = Math.min(drop, 0.1);
    to(m.drop, Math.min(drop, 0.1), 24);
    fig.pos = [p[0], p[1], p[2] - Math.max(0, m.drop.x)];
    moveTrunk(P, fig);
    for (const Sd of SIDES) { setLeg(P, Sd, feet[Sd.i]); P.planted[Sd.i] = feet[Sd.i].planted; }
  }

  function arms(fx, fy, w) {
    const sd = won || way || home, on = laneOf(sd), seen = laneOf(home);
    for (const m of men) {
      const k = m.k, o = men[1 - k];
      // Toward the other man, steadied by his own facing.
      let tx = fx * m.s + m.f[0] * 0.6, ty = fy * m.s + m.f[1] * 0.6;
      if (out) { tx = o.at[0] - m.at[0] + m.f[0] * 0.5; ty = o.at[1] - m.at[1] + m.f[1] * 0.5; }
      const tl = hypot2(tx, ty) || 1;
      m.fw[0] = tx / tl; m.fw[1] = ty / tl;
    }
    const live = (1 - sat(w * 2)) * (out ? 0 : 1);
    let grip = 0;
    const q = read.aim();
    if (q) { eye[0] = q[0]; eye[1] = q[1]; eye[2] = 1.75 * MA.P.k; }
    // On each side the inside arm is placed first and the other goes round it.
    for (let j = 0; j < 4; j++) {
      const lane = j & 1, k = j < 2 ? inner[lane] : 1 - inner[lane], m = men[k], o = men[1 - k], P = m.P, i = k ? lane ^ 1 : lane;
      const h = m.hands[i], sg = h.S.sg, near = lane === on, mine = lane === seen, gr = k ? fight.gb : fight.ga, mir = mine ? 1 : -0.8;
      const lat = m.lat[i]; lat[0] = -m.fw[1] * sg; lat[1] = m.fw[0] * sg;
      // The hand in sight holds its edge and works within it.
      const keep = k && mine ? 0.8 : 1;
      h.eye = q ? eye : null;
      h.gSeen = k && mine && q && !(won && w > 0.3) ? 1 : 0;
      h.gA = gr[0] * mir * keep * live; h.gY = gr[1] * mir * keep * live; h.gTw = gr[2] * mir * live; h.gFl = sat(gr[3] * (mine ? 1 : 0.7)) * live + fight.kick * 0.6;
      h.gArc = k && !near && !out ? S.arcW : 0;
      if (h.gArc > 0) h.arcA = S.arcA;
      // The rusher's hand nearer the second blocker goes to him.
      const toMate = k && mate && mate.P && mate.P.atTo && mateSide && lane === laneOf(mateSide) && !out && !won;
      if (toMate) h.mateP = mate.P;
      h.gMate = toMate ? sat(mate.w || 0) : 0;
      if (!toMate && h.mate.x < 0.01) h.mateP = null;
      let off = 0;
      if (k) off = near ? S.loose : w > 0 ? ramp(w, 0.6, 1) * 0.8 : 0;
      else off = near ? 0 : ramp(w, 0.3, 0.75);
      if (out === "shed") off = k ? 1 : near ? ramp(ot, 0.15, 0.45) : 1;
      else if (out) off = Math.max(h.gOff, ramp(ot - (k ? 0 : 0.08) - (mine ? 0 : 0.06), 0, 0.28));
      h.gOff = off;
      if (first) h.off.x = off;
      // Let go: the rusher pumps, the blocker keeps his hands up.
      const r = m.rest[i], so = P.p[h.S.arm.a], K = P.k, f = m.f, l = m.l;
      let fw, dn, wd;
      if (k) { const sw = -to(h.pump || (h.pump = fol()), m.gait.swing[i], 18) * (0.4 + 0.6 * sat(hypot2(m.vel[0], m.vel[1]) / 2.5)); fw = 0.2 + 0.22 * sw; dn = 0.4 - 0.1 * Math.max(0, sw) + 0.04 * Math.max(0, -sw); wd = 0.04; }
      else if (out === "shed" || (won && w > 0.5)) {
        // Beaten: one arm trails after him, the other swings out for balance.
        if (near) { fw = 0.55; dn = 0.22; wd = 0.22; } else { fw = 0.12; dn = 0.42; wd = 0.26; }
      } else { fw = 0.4; dn = 0.2; wd = 0.1; }
      r.at[0] = so[0] + (f[0] * fw + l[0] * wd * sg) * K; r.at[1] = so[1] + (f[1] * fw + l[1] * wd * sg) * K; r.at[2] = so[2] - dn * K;
      r.n[0] = -l[0] * sg; r.n[1] = -l[1] * sg; r.n[2] = 0;
      r.f[0] = f[0] * 0.8; r.f[1] = f[1] * 0.8; r.f[2] = 0.6;
      const pw = k ? 0.15 : 0.4; r.p[0] = -f[0] * 0.7 + l[0] * pw * sg; r.p[1] = -f[1] * 0.7 + l[1] * pw * sg; r.p[2] = -0.7;
      if (k) leanIn(m, h, h.gSeen && !out ? sat(0.3 + h.pull * 2) : 0);
      placeHand(m, o, h, m.fw, lat, r, j >= 2);
      if (k && h.mate.x > 0.01) {
        const miss = hypot3(P.grip[i][0] - h.mateAt[0], P.grip[i][1] - h.mateAt[1], P.grip[i][2] - h.mateAt[2]);
        grip = Math.max(grip, sat(h.mate.x) * (1 - sat(h.off.x)) * (1 - ramp(miss, 0.15, 0.4)));
      }
    }
    if (mate) mate.on = grip;
  }

  // ---- Letting go.
  let by = 0, passX = 0, passY = 0, aside = null, part = null, carry = 0, goX = 0, goY = 0, room = 0, lead = 0;
  function leave(A, B, how) {
    if (first) step(A, B, null);
    if (how !== "shed" && read.won()) how = "shed";
    out = how; api.move = how;
    if (mate) { mate.on = 0; mate.push = 0; }
    berth.drop();
    const ax = C.axis.x, lx = -Math.sin(ax), ly = Math.cos(ax);
    if (how === "shed") {
      const now = winSide(A, B);
      // Keep the side he has been building on unless told otherwise.
      way = won && (read.told() || !spec.byWay) ? won : now;
      won = won || way;
      aside = [lx * way, ly * way, 0];
      if (rounds) {
        sh = sh || read.shoulder(0);
        // Across his way on, on the side he has been drawn coming out.
        if (sh) { partBy(sh, B); if (drawnBy() < -0.3) partBy(-sh, B); }
      }
      if (read.told()) read.show(sh || across(way, B));
    }
    for (const m of men) {
      const I = m.k ? B : A;
      m.y0 = m.yaw.x; m.off0 = m.raw0 - I.x; m.off1 = m.raw1 - I.y;
      // The shift off a passing man's path goes on by itself.
      m.ex = { x: m.raw0, v: m.vel[0] - berth.vel[m.k * 2] * 0.8 }; m.ey = { x: m.raw1, v: m.vel[1] - berth.vel[m.k * 2 + 1] * 0.8 };
    }
    carry = clamp(hypot2(MB.vel[0], MB.vel[1]) + 0.5, 1.8, 5);
    const q = read.aim();
    const qx = q ? q[0] - MB.raw0 : -Math.cos(ax), qy = q ? q[1] - MB.raw1 : -Math.sin(ax), ql = hypot2(qx, qy) || 1;
    // Out past the hip and on toward the quarterback.
    let ux = qx / ql + lx * way * 0.35, uy = qy / ql + ly * way * 0.35;
    const ul = hypot2(ux, uy) || 1; goX = ux / ul; goY = uy / ul;
    room = q ? clamp((ql - 1.8) * 0.25, 0, 0.35) : 0.3;
    if (how === "shed") { MA.rise.v = -0.4; MA.pitch.v += 2; }
  }
  function partBy(k, B) {
    const q = read.aim();
    if (!q) return;
    const dx = q[0] - B.x, dy = q[1] - B.y, l = hypot2(dx, dy) || 1;
    sh = k; aside = [(-dy / l) * k, (dx / l) * k, 0];
  }
  const drawnBy = () => (MB.raw0 - MA.raw0) * aside[0] + (MB.raw1 - MA.raw1) * aside[1];
  function exitAt(m, I, A, B) {
    const ax = C.axis.x, shed = out === "shed", own = shed && rounds;
    // Should the drawing underneath send him by the other shoulder, and he
    // is not far round this one, go with it.
    if (own && sh && !sure && !m.k && ot < 0.2) {
      const k = read.drawn();
      if (k) { sure = true; if (k !== sh && drawnBy() < 0.6 * size) { partBy(k, B); read.show(k); Q.round.x = Q.round.v = 0; } }
    }
    const lx = own ? aside[0] * way : -Math.sin(ax), ly = own ? aside[1] * way : Math.cos(ax), fx = ly, fy = -lx;
    // Let go, each steps back over his own ground before he is handed back.
    const keep = 1 - smoother(ot / (own ? 0.6 : shed ? 1.1 : lingered ? 0.55 : 0.35)), keepB = own ? 1 - smoother(ot / 0.4) : keep, mine = m.k ? keepB : keep;
    let gx = I.x + m.off0 * mine, gy = I.y + m.off1 * mine;
    let ivx = I.vx, ivy = I.vy;
    if (!shed && m.k === 0) passBy(A, B, keep);
    if (by) {
      const r = (m.k ? 0.5 : -0.5) * Q.round.x;
      gx += aside[0] * r; gy += aside[1] * r;
    }
    if (shed) {
      if (m.k === 0) {
        // Should the simulation run him through the blocker, go round.
        const rx = B.x - A.x + MB.off0 * keepB - MA.off0 * keep, ry = B.y - A.y + MB.off1 * keepB - MA.off1 * keep;
        const a0 = rx * fx + ry * fy, a1 = a0 + 0.3 * ((B.vx - A.vx) * fx + (B.vy - A.vy) * fy);
        const al = a0 * a1 <= 0 ? 0 : Math.min(Math.abs(a0), Math.abs(a1));
        const need = Math.max(0, 1.2 * size * (1 - ramp(al, 1.0, 1.8)) - (rx * lx + ry * ly) * way);
        to(Q.round, need, need > Q.round.x ? (own ? 22 : 18) : 7);
      }
      const share = own ? 0.25 : 0.4, r = way * (m.k ? share : share - 1) * Q.round.x;
      gx += lx * r; gy += ly * r;
      if (m.k) {
        // He carries his speed through, even where the simulation checks it.
        const sp = ivx * goX + ivy * goY, c = carry * (1 - ramp(ot, 0.15, 0.7));
        let more = sp < c && lead < room ? c - sp : 0;
        if (more > 0) { lead = Math.min(room, lead + more * DT); ivx += goX * more; ivy += goY * more; }
        else { more = -Math.min(lead / DT, 0.5 * ramp(ot, 0.4, 0.8)); lead += more * DT; }
        gx += goX * lead; gy += goY * lead;
      }
    }
    const w = shed && m.k ? (own ? 24 : 16) : own ? 13 : 11;
    to(m.ex, gx + (2 * ivx) / w, w); to(m.ey, gy + (2 * ivy) / w, w);
  }
  // Let go once the tackle is made, a rusher may be run straight through
  // his blocker on the way to the pile. Take him round one side.
  function passBy(A, B, keep) {
    const rx = B.x - A.x, ry = B.y - A.y, vx = B.vx - A.vx, vy = B.vy - A.vy, v = hypot2(vx, vy);
    if (!by) {
      if (ot > 0.3 || v < 0.8 || !read.pile()) return;
      // He is making for the carrier.
      const q = read.pileAt();
      let ux = vx / v, uy = vy / v;
      if (q) {
        const dx = q[0] - B.x, dy = q[1] - B.y, l = hypot2(dx, dy);
        if (l > 1 && (dx * ux + dy * uy) / l > 0.5) { ux = dx / l; uy = dy / l; }
      }
      const ahead = -(rx * ux + ry * uy), off = -rx * uy + ry * ux;
      if (ahead < 0.1 || ahead > 2 || Math.abs(off) > 0.6) return;
      const drawn = -(MB.raw0 - MA.raw0) * uy + (MB.raw1 - MA.raw1) * ux;
      by = (Math.abs(off) > 0.06 ? off : drawn) >= 0 ? 1 : -1;
      passX = ux; passY = uy; aside = [-uy * by, ux * by, 0];
    }
    const qx = rx + (MB.off0 - MA.off0) * keep, qy = ry + (MB.off1 - MA.off1) * keep;
    const a0 = qx * passX + qy * passY, a1 = a0 + 0.35 * (vx * passX + vy * passY);
    const al = a0 * a1 <= 0 ? 0 : Math.min(Math.abs(a0), Math.abs(a1));
    const need = Math.min(1.3, Math.max(0, 1.2 * size * (1 - ramp(al, 1.0, 1.8)) - (qx * aside[0] + qy * aside[1])));
    to(Q.round, need, need > Q.round.x ? 20 : 7);
  }
  function parting() {
    const U = spanOf(poses[0]), V = spanOf(poses[1]);
    const d = norm([V.a[0] + V.b[0] - U.a[0] - U.b[0], V.a[1] + V.b[1] - U.a[1] - U.b[1], 0], dir(C.axis.x));
    if (!aside) return d;
    const al = dot(d, aside), far = hypot2(poses[1].p[1][0] - poses[0].p[1][0], poses[1].p[1][1] - poses[0].p[1][1]), e = Math.max(0, 0.7 - al) * (1 - ramp(far, 1.5, 2.2));
    return norm([d[0] + aside[0] * e, d[1] + aside[1] * e, 0], aside);
  }
  return api;
}
const NONE = [];
