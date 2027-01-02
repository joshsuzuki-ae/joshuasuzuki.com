// One rep of pass protection. The rusher meets the blocker with a jolt and
// is held on half of him, turned off the quarterback's line of sight so
// that the fight can be seen from the pocket. The two grapple chest to
// chest in short, hard exchanges, hands locked on, until the block ends.
// A rep about to be lost shows the rusher working onto the blocker's hip
// beforehand.
//
// Takes the same `spec` as fight() and returns the same kind of object.
import { Pose, SIDES, tipped, finish, upOf } from "../../rig.js";
import { SHAPES, GIRTH, overlapNow } from "../../body.js";
import { setTrunk, moveTrunk, setLeg, lookFrame } from "../../poser.js";
import { dot, norm, clamp, lerp, sat, smooth, smoother, ramp, wrap, dir, rng, hash, clampLen, mix, slerp } from "../../math.js";
import { spanOf, spotSpan, shove } from "../../space.js";
import { hypot2, hypot3 } from "../../../../../js/gameday/hypot.js";
import { createReader } from "./read.js";
import { createGait } from "./gait.js";
import { createWay, tellMoved } from "./way.js";
import { mateNow } from "./mate.js";
import { createStage } from "./pass-stage.js";
import { spacing } from "./pass-shell.js";
import { createGrip, strike, placeGrip, mateShort } from "./pass-grip.js";
import { CH, createBeats } from "./pass-beats.js";
import { EXCHANGES } from "./pass-beats.js";
import { driveBeats } from "../../drive/pass-b.js";
import { driveWay } from "../../drive/space.js";

const DT = 1 / 60, UP = [0, 0, 1], PI = Math.PI;
// Tuning: lean in radians, hip height in rest units, `gap` the room left
// between the drawn trunks.
const TUNE = { leanA: 0.6, leanB: 0.66, hipA: 0.83, hipB: 0.86, gap: 0.2, build: 0.75, clear: 1.6, onto: 0.95, share: 0.3, fa: 0.5, fb: 0.8, slip: 0.15, show: 0.72, lo: 0.44, hi: 0.82, most: 0.64, dbl: 0.05, dshare: 0.5, mdbl: 0 };
// Radians round the blocker, off the line from the quarterback, that each
// move has gained as it comes free in the shaped pocket.
const ROUND = { speed: 1.05, power: 0.9, inside: 1.1, swim: 1.0 };
// How each rush is carried while held. `show`: radians off the line of sight.
const RUSHES = {
  power: { name: "power", lean: 0.05, hip: -0.02, wide: 0.03, stag: 0.05, stride: 0.92, lift: 0, show: -0.03 },
  speed: { name: "speed", lean: 0.02, hip: 0.01, wide: -0.02, stag: 0.08, stride: 1.06, lift: 0.02, show: 0.05 },
  inside: { name: "inside", lean: -0.03, hip: 0.01, wide: 0.01, stag: 0.02, stride: 0.95, lift: 0.01, show: 0 },
  swim: { name: "swim", lean: -0.04, hip: 0.02, wide: 0, stag: 0.03, stride: 1, lift: 0.01, show: 0.02 },
};
const BLOCKS = [
  { name: "anchor", lean: 0.04, hip: -0.02, wide: 0.05, stag: 0, stride: 1.04, flare: 0.9 },
  { name: "mirror", lean: -0.04, hip: 0.01, wide: 0.04, stag: -0.02, stride: 0.93, flare: 1.0 },
  { name: "punch", lean: -0.05, hip: 0.02, wide: 0.02, stag: 0.03, stride: 0.97, flare: 0.85 },
  { name: "drive", lean: 0.08, hip: -0.01, wide: 0.03, stag: 0.07, stride: 1, flare: 1.05 },
];
const EDGE = ["speed", "power", "inside", "speed", "power", "swim", "speed", "power"];
const INNER = ["power", "swim", "power", "inside", "power", "swim", "power", "inside"];
// Where hands hold: [round, up, on the arm, kind].
const HOLDS = {
  // The rusher's hand on the side he shows, round the outer edge of the pad.
  lock: [[1.65, 0.2, 0, "shoulder"], [1.85, 0.4, 0, "shoulder"], [1.0, 0.3, 1, "arm"], [1.8, 0.05, 0, "shoulder"]],
  // The blocker's under it, into the rusher's chest.
  under: [[0.4, -0.1, 0, "chest"], [0.6, -0.25, 0, "chest"], [0.2, 0.1, 0, "chest"], [0.55, 0.1, 0, "chest"]],
  edgeUnder: [[0.5, 0.2, 0, "shoulder"], [0.8, 0.1, 0, "shoulder"], [0.3, -0.1, 0, "chest"], [0.9, 0.0, 1, "arm"]],
  // The far side, one high and one low.
  high: [[0.55, 0.45, 0, "shoulder"], [0.8, 0.75, 0, "shoulder"], [0.3, 0.3, 0, "chest"], [0.9, 0.4, 1, "arm"]],
  low: [[0.05, -0.4, 0, "chest"], [0.4, -0.5, 0, "chest"], [-0.2, -0.2, 0, "chest"], [0.5, -0.2, 0, "chest"]],
  edgeHigh: [[0.6, 0.5, 0, "shoulder"], [0.9, 0.7, 0, "shoulder"], [0.7, 0.3, 0, "shoulder"]],
};

const fol = (x = 0) => ({ x, v: 0 });
function to(o, g, w, z = 1) {
  for (let i = 0; i < 2; i++) { o.v += ((g - o.x) * w * w - 2 * z * w * o.v) * (DT / 2); o.x += o.v * (DT / 2); }
  return o.x;
}
// No faster than `most` a second.
function pace(o, g, w, most, z = 1) {
  const x0 = o.x; to(o, g, w, z);
  if (Math.abs(o.v) > most) { o.v = clamp(o.v, -most, most); o.x = x0 + o.v * DT; }
  return o.x;
}
const soft = (x, lo, hi, r) => (x < lo + r ? lo + r * Math.exp((x - lo - r) / r) : x > hi - r ? hi - r * Math.exp((hi - r - x) / r) : x);
// A sharp rise over `a` seconds and a slower fall over `b`.
const pulse = (t, a, b) => (t <= 0 || t >= a + b ? 0 : t < a ? smooth(t / a) : 1 - smooth((t - a) / b));

// Trunk and helmet volumes kept apart once they part.
const VOL = {};
for (const [b, S] of Object.entries(SHAPES)) {
  const big = b === "lineman";
  VOL[b] = [...S.slice(0, 4).map((c) => ({ bone: c.bone, a: c.a, b: c.b, r: c.r - (big ? 0.02 : 0) })),
    { bone: 4, a: [-0.1, 0.37, 0.08], b: [0.1, 0.37, 0.08], r: big ? 0.14 : 0.12 },
    { bone: 6, a: [0, 0.06, 0.0], b: [0, 0.01, 0.09], r: 0.15 }];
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
const blankMan = () => ({ pitch: 0, rise: 0, turn: 0, roll: 0, nod: 0, hip: 0 });

export function rep(spec) {
  const read = createReader(spec), stage = createStage(spec);
  const R = rng(hash(`rep|${read.seed}`));
  const poses = spec.builds.map((b) => new Pose(b));
  const girth = poses.reduce((s, P) => s + GIRTH[P.build].front * P.k, 0);
  const size = (poses[0].k + poses[1].k) / 2.1 + (girth - 0.67) * 0.35;
  const edge = !!spec.edge || read.wide, outward = spec.out || (R() < 0.5 ? 1 : -1);
  const forced = RUSHES[spec.rush] ? spec.rush : null;
  let named = forced || read.rush();
  const dn = read.deal ? read.deal.n : Math.floor(R() * 32), dO = read.deal ? read.deal.o : Math.floor(R() * 4096);
  const pool = edge ? EDGE : INNER;
  let rush = RUSHES[named || pool[((read.deal && read.deal.r != null ? read.deal.r : dn) + dO) % pool.length]];
  const style = { b: rush, a: BLOCKS[(dn * 3 + (dO >> 3)) % BLOCKS.length], quiet: false, head: { name: "beside" } };
  const jit = (a) => (R() - 0.5) * a;
  const gap0 = (TUNE.gap + jit(0.03)) * size;
  // Each pair of a snap is dealt its own angle and rhythm.
  const lot = (dn + (dO >> 7)) % 4, lot2 = (dn * 3 + (dO >> 9)) % 4;
  const show0 = (edge ? 0.6 : TUNE.show) + [-0.16, 0.08, -0.04, 0.14][lot] + jit(0.06);
  const tempo = [0.85, 1.08, 0.98, 0.92][lot2] * (0.95 + R() * 0.1);
  const ph = [R() * 6.28, R() * 6.28, 1.2 + R() * 1.2];
  // Where the first rush goes when nothing else decides it.
  const own = R();
  let meant = 0;
  const sideFor = (n) => meant || (n === "speed" ? outward : n === "inside" ? -outward : edge ? (own < 0.8 ? outward : -outward) : own < 0.5 ? 1 : -1);
  // The side of the blocker the rusher is shown on, +1 his left.
  let side = sideFor(rush.name);
  // Each pair of a snap lets go at its own moment after the throw.
  const turnOf = (((dn * 3 + (dO >> 5)) % 5) + R() * 0.6) / 5;
  const letAt = 0.15 + turnOf * 0.6, drops = R() < 0.5;

  const C = { x: 0, y: 0, vx: 0, vy: 0, axis: fol(), go: fol(), across: fol(), held: null, held0: 0, swung: 0, far: 0, u0: null, du: 0, want: 0 };
  const Q = { off: fol(), surge: fol(), sway: fol(), open: fol(), fa: fol(1), fb: fol(1), room: fol(), cx: fol(), cy: fol(), odds: fol(), win: fol(), D: fol(0.55), push: fol(), round: fol(), drive: fol(), home: fol(), kx: fol(), ky: fol(), near: fol(), more: fol(), calm: fol(), help: fol(), face: fol(), ox: fol(), oy: fol(), skew: fol(), square: fol(), th: fol(), slip: fol(), stall: fol(), mate: fol(), knock: fol(), gone: fol(), amp: fol(1), dodge: fol(), trim: fol(), roam: fol(), give: fol(), work: fol(), piv: fol(0.3), aside: fol() };
  const S = { off: 0, surge: 0, drive: 0, sway: 0, open: 0, fa: 1, fb: 1, arcW: 0, arcA: 0, loose: 0, ang: 0, rip: 0, give: 0, hard: 1, a: blankMan(), b: blankMan() };
  let t = 0, first = true, out = null, ot = 0, way = 0;
  let due = Infinity, won = 0, winAt = 0, from = 0;
  const rounds = read.rounds();
  // In the shaped pocket: the shoulder he comes out by, counted across his
  // way to the quarterback, and how the build is timed.
  let sh = 0, build = rounds ? read.build(rush.name) : TUNE.build, told = 0, sure = false;
  // The hit lands just after the bodies are taken over, so that it is not
  // taken up into the handover.
  const hitAt = spec.enter ? 0.05 : 0.03;
  let twPh = 0, twRate = 1, twGain = 1, overAt = -1, lastReset = -1, farHigh = R() < (edge ? 0.2 : 0.4) ? 1 : 0, sideAt = 0;

  const men = poses.map((P, k) => {
    const Sh = SHAPES[P.build], st = k ? rush : style.a;
    const enter = spec.enter && spec.enter[k];
    const lead = !k && edge ? -outward : R() < 0.5 ? 1 : -1;
    const gait = createGait(P, rng(hash(`gait|${read.seed}|${k}`)), { width: (k ? 0.23 : edge ? 0.27 : 0.3) + st.wide + jit(0.03), stagger: (k ? 0.14 : edge ? 0.13 : 0.1) + st.stag + jit(0.04), lead, stride: st.stride * (0.92 + R() * 0.08), lift: 0.065 + (st.lift || 0) + R() * 0.015, splay: 0.14 + R() * 0.14 });
    return {
      k, P, s: k ? -1 : 1, ru: Sh[5].r * P.k, rf: Sh[6].r * P.k, flare: k ? 0.75 + R() * 0.2 : st.flare, gait, enter,
      lean: (k ? TUNE.leanB : TUNE.leanA) + st.lean + jit(0.08),
      hip: (k ? TUNE.hipB : TUNE.hipA) + st.hip + jit(0.03),
      chin: (k ? 0.12 : 0.16) + jit(0.06), nod: fol(),
      pitch: fol(), rise: fol(), turn: fol(), roll: fol(), load: fol(), bob: fol(), drop: fol(), back: fol(0.05), wide: fol(1), gx: fol(), gy: fol(), up: fol(), yaw: fol(), shift: fol(),
      hands: SIDES.map(createGrip), elbow: [null, null], fig: { pos: [0, 0, 0], reach: 1.1, shrug: 0.12, hands: [{ at: [0, 0, 0] }, { at: [0, 0, 0] }] },
      f: [1, 0, 0], l: [0, 1, 0], vel: [0, 0], was: null, at: [0, 0, 0], others: [[0, 0, 0.45], [0, 0, 0.45]],
      o: { back: 0.05, wide: 1, heel: 0.05, others: null, free: false, tempo: 0.92 },
      rest: [0, 1].map(() => ({ at: [0, 0, 0], n: [0, 0, 0], f: [0, 0, 0], p: [0, 0, 0] })),
      fw: [0, 0, 0], lat: [[0, 0, 0], [0, 0, 0]], hold: [HOLDS.low[0], HOLDS.low[0]],
    };
  });
  const [MA, MB] = men;
  // Lane 0 is the blocker's left.
  const hand = (k, lane) => men[k].hands[k ? lane ^ 1 : lane];
  const laneOf = (sd) => (sd > 0 ? 0 : 1);

  // ---- Hands.
  const pick = (L) => L[Math.floor(R() * L.length)];
  function fit(k, lane) {
    const near = lane === laneOf(side), m = men[k], i = k ? lane ^ 1 : lane;
    let L;
    if (near) L = k ? HOLDS.lock : edge ? HOLDS.edgeUnder : HOLDS.under;
    else if (k === farHigh) L = !k && edge ? HOLDS.edgeHigh : HOLDS.high;
    else L = HOLDS.low;
    let H = pick(L);
    if (H === m.hold[i]) H = L[(L.indexOf(H) + 1) % L.length];
    m.hold[i] = H;
    api.fits[k].push(H[3]);
  }
  function openHands() { for (let l = 0; l < 2; l++) { fit(0, l); fit(1, l); } }
  const laneFor = (c) => (c === "o" ? laneOf(side) : laneOf(side) ^ 1);

  // ---- The course of the rep.
  function onBeat(B, name, opens) {
    if (out) return;
    if (opens) { if (!won) api.move = name; api.moves.push(name); }
    if (won) return;
    men[B.by].gait.kick(2); men[1 - B.by].gait.kick(1);
    if (opens) { twRate = 0.8 + R() * 0.4; twGain = 0.75 + R() * 0.45; }
    let struckBy = null;
    if (B.hit) {
      // One hand of a man leaves at a time, and the grip the quarterback
      // sees stays put.
      const k = B.hit[0][0] === "b" ? 1 : 0, lane = k && !edge ? laneFor("i") : laneFor(B.hit[0][1]), h = hand(k, lane);
      const kind = !edge && B.hit[1] === "swim" ? "chop" : !k && lane === laneOf(side) ? "press" : B.hit[1];
      if (hand(k, lane ^ 1).u >= 1 && h.gOff < 0.3 && h.gMate < 0.3) {
        strike(h, kind, kind === "swim" ? 0.32 : 0.26, 1.0);
        fit(k, lane); struckBy = h;
        if (t - lastReset > 0.5) { lastReset = t; api.resets++; }
      }
    }
    if (!struckBy && t - lastReset > 0.7) {
      lastReset = t; api.resets++;
      if (R() < 0.25 && (!edge || farHigh || R() < 0.3)) { farHigh ^= 1; fit(0, laneOf(side) ^ 1); fit(1, laneOf(side) ^ 1); }
      else fit(B.by, R() < 0.5 ? 0 : 1);
    }
    // Grips move with the beat, the attacker's first, and then hold.
    const shown = laneOf(side);
    for (let j = 0; j < 4; j++) {
      const k = j < 2 ? 0 : 1, lane = j & 1, h = hand(k, lane), mine = k === B.by;
      const at = h === struckBy ? t : Math.max(t + (mine ? 0 : 0.06), h.until);
      if (h !== struckBy && (h.due >= 0 || at - t > 0.15 || !mine && R() > 0.85)) continue;
      const c = k ? (lane === shown ? CH.bou : CH.biu) : (lane === shown ? CH.aou : CH.aiu);
      // The way the beat drives it, a hand's width or so, near its own place.
      const du = B.v[c] - h.su * 0.6 + jit(0.6), dv = B.v[c + 1] - h.sv * 0.6 + jit(0.6);
      const dl = hypot2(du, dv) || 1, go = (0.55 + R() * 0.3) / dl;
      h.nu = clamp(h.su + du * go, -0.75, 0.75); h.nv = clamp(h.sv + dv * go, -0.75, 0.75);
      h.nw = clamp(B.v[c + 3] * 0.6 + jit(0.5), -0.6, 0.6);
      h.due = at; h.until = at + 0.18 + 0.2 + R() * 0.12;
    }
  }
  const beats = driveBeats(spec, () => side, CH, EXCHANGES, createBeats, R, rush.name, hitAt + (stage.brief ? 0.1 : 0.16) + R() * 0.06, onBeat, spec.others, (stage.brief ? 0.75 : 1) * tempo);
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

  // Which side to show him on: away from a helper, toward open space,
  // and where the simulation already leans him.
  const crowd = [0, 0];
  function choose(A, B, help) {
    const q = read.aim(), ax = q ? Math.atan2(A.y - q[1], A.x - q[0]) : C.axis.x;
    const skew = wrap(C.axis.x - ax), fx = Math.cos(ax), fy = Math.sin(ax);
    stage.crowd(fx, fy, crowd);
    help = coming || help || (rounds && !edge ? stage.spare(fx, fy) : 0);
    if (edge) {
      // Off the edge he stays on the side the simulation has him.
      const e = skew * 6 + (meant || side) * 0.5 + outward * 0.3;
      return e >= 0 ? 1 : -1;
    }
    let s = clamp(skew * 3, -1.5, 1.5) + clamp(crowd[1] - crowd[0], -2.5, 2.5) * 0.8 - help * 4;
    s += (meant || side) * 0.4;
    // Often toward the middle, where the quarterback is looking and where
    // a lane would otherwise open.
    s -= clamp(stage.bearing() * 3, -1, 1) * (own < 0.7 ? 0.9 : -0.5);
    return Math.abs(s) < 0.05 ? side : s > 0 ? 1 : -1;
  }
  function turnTo(sd) {
    if (sd === side) return;
    side = sd; sideAt = t; openHands();
  }

  function think(A, B, help) {
    due = forced && !spec.shedIn ? Infinity : read.due();
    // On a screen a rusher let through has not won.
    if (stage.yields) due = Infinity;
    if (!named && !forced && t < 0.3) { const n = read.rush(); if (n) { named = n; rush = style.b = RUSHES[n]; api.rush = n; beats.open(n); if (rounds) build = read.build(n); } }
    if (rounds && !won) {
      const n = read.named();
      if (n && n !== told) { told = n; meant = winSide(A, B); }
    }
    if (!won) {
      // A helper arriving on the shown side sends him round the other.
      helpFor = (coming || help) === side ? helpFor + DT : 0;
      if (helpFor > 0 && t < 0.2 && !edge) { turnTo(-side); Q.home.x = side; }
      else if (helpFor > (coming ? 0.05 : 0.35) && t - sideAt > 0.6 && !edge) turnTo(-side);
      // Before a win he comes over to the side he will take.
      else if (meant && meant !== side && !(coming === meant && !edge && due > build + 0.3) && due < build + 1.0 && due > build * 0.6 && t - sideAt > 0.4) turnTo(meant);
    }
    if (!won && (due < build || (rounds && read.hip() > 0.05 && due < build + 0.3))) {
      // Decided once, as the build begins, so that nothing switches midway.
      sh = rounds ? read.shoulder(due) : 0;
      won = sh ? turnFor(sh, A) : winSide(A, B); winAt = t; C.held = C.axis.x; C.held0 = C.held; C.far = -1; C.u0 = null; C.swung = wrap(Math.atan2(B.y - A.y, B.x - A.x) - C.held); from = Q.surge.x;
      api.move = "shed"; api.moves.push("shed");
      const l = laneOf(won);
      strike(hand(1, l), rush.name === "swim" ? "chop" : R() < 0.5 ? "rip" : "chop", 0.26);
      api.resets++;
      // The blocker keeps his near hand on him.
      MA.hold[l] = edge ? HOLDS.edgeHigh[0] : HOLDS.high[3];
      MB.hold[l] = HOLDS.low[1];
      MB.gait.kick(3);
    } else if (won && !(due < build + 0.4) && t - winAt > 0.1) {
      // Called off: he goes on working the same side.
      const sd = won; won = 0; sh = 0; C.held = null; api.move = beats.name;
      side = sd; sideAt = t; openHands();
      read.show(0);
    }
    if (won && read.told() && Number.isFinite(due)) read.show(sh || across(won, B), due);
  }

  // ---- Shape.
  function body(G, X, o, sg) {
    G.pitch = X[o] * 0.8; G.rise = X[o + 1] * 0.7; G.turn = X[o + 2] * sg * 0.85; G.roll = X[o + 3] * sg * 0.75; G.nod = X[o + 4] * 0.7; G.hip = X[o + 5] * sg;
  }
  function shape(help, M) {
    // With the ball gone they fight on a little less, each pair letting go
    // in its own time.
    const over = !out && read.over();
    if (over && overAt < 0) overAt = t;
    const since = overAt < 0 ? 0 : t - overAt;
    const gone = to(Q.gone, overAt >= 0 && !won && stage.thrown() ? ramp(since, letAt, letAt + 0.3) : out ? Q.gone.x : 0, 10);
    const calm = to(Q.calm, !won && !out && over ? (stage.thrown() ? 0.3 + 0.7 * gone : 1) : out ? Q.calm.x : 0, 4);
    const X = beats.step(to(Q.amp, (1 - 0.3 * calm) * (1 - 0.05 * sat(Q.mate.x)), 8));
    const sg = pace(Q.home, side, 8, 3.2);
    body(S.a, X, CH.apitch, sg); body(S.b, X, CH.bpitch, sg);
    // Locked together, they rock more nearly as one.
    const rr = (S.a.roll + S.b.roll) / 2, tt = (S.a.turn + S.b.turn) / 2, pp = (S.a.pitch - S.b.pitch) / 2;
    S.a.roll = lerp(S.a.roll, rr, 0.35); S.b.roll = lerp(S.b.roll, rr, 0.35);
    S.a.turn = lerp(S.a.turn, tt, 0.15); S.b.turn = lerp(S.b.turn, tt, 0.15);
    S.a.pitch = lerp(S.a.pitch, pp + 0.03, 0.5); S.b.pitch = lerp(S.b.pitch, 0.03 - pp, 0.5) * 0.8 + 0.03;
    S.ang = X[CH.ang] * (X[CH.ang] < 0 ? 1.3 : 1.0); S.sway = X[CH.sway] * sg * 1.1; S.surge = X[CH.surge] * 0.6; S.open = X[CH.gap] * 1.5;
    S.fa = TUNE.fa; S.fb = TUNE.fb; S.arcW = 0; S.loose = 0; S.rip = 0; S.off = 0;

    // The hit: they close hard, are pressed together, and the blocker is
    // thrown up and sideways.
    const u = t - hitAt; S.hard = 1;
    if (u < 0.7) {
      const press = pulse(u, 0.07, 0.12) * (beats.jolt ?? 1), kick = pulse(u - 0.06, 0.08, 0.16) * (beats.jolt ?? 1), snap = pulse(u - 0.06, 0.07, 0.16) * (beats.jolt ?? 1);
      S.hard = 1 + 0.55 * (1 - ramp(t, 0.25, 0.4));
      S.open += 0.03 * (1 - smooth(u / 0.1)) - 0.1 * press - 0.06 * kick;
      S.a.rise += 0.18 * kick - 0.1 * press; S.a.pitch += 0.2 * (1 - smooth(u / 0.12)) - 0.24 * kick; S.a.roll -= 0.48 * sg * kick; S.a.turn -= 0.25 * sg * kick; S.a.nod += 0.5 * snap;
      S.b.rise += 0.1 * kick - 0.1 * (1 - smooth(u / 0.12)); S.b.pitch += 0.2 * (1 - smooth(u / 0.16)) + 0.08 * kick; S.b.roll -= 0.3 * sg * kick; S.b.turn += 0.2 * sg * kick; S.b.nod += 0.4 * snap;
      S.sway -= 0.06 * sg * kick;
    }
    // Strain between beats.
    const tr = Math.sin(t * 17 + ph[0]) * 0.5 + Math.sin(t * 11.3 + ph[1]) * 0.5;
    S.a.roll += 0.015 * tr; S.b.roll -= 0.015 * tr;
    // Shoulders keep working against each other under the beats.
    const wf = t * (9.5 / tempo) + ph[0], wr = Math.sin(wf) * 0.7 + Math.sin(t * 6.1 + ph[1]) * 0.3, wr2 = Math.sin(wf - 1.1);
    const wk = to(Q.work, out || won ? 0 : ramp(t, 0.15, 0.45) * sat(Q.amp.x), 8);
    S.a.roll += 0.06 * wr2 * wk; S.b.roll += 0.06 * wr * wk; S.b.hip += 0.08 * Math.sin(wf * 1.15 + 2) * sg * wk; S.a.hip -= 0.04 * Math.sin(wf * 1.15 + 2) * sg * wk;
    // Each exchange twists at its own pace and size.
    twPh += DT * (10 / tempo) * twRate;
    const tw = Math.sin(twPh + ph[0] + 0.7) * twGain; S.a.turn -= 0.3 * tw * wk; S.b.turn += 0.3 * Math.sin(twPh + ph[0] + 1.2) * twGain * wk;
    S.a.rise += 0.025 * wr * wk; S.b.rise -= 0.025 * wr2 * wk; S.a.pitch += 0.08 * wr2 * wk; S.b.pitch -= 0.06 * wr2 * wk;
    S.ang += (edge ? 0.08 : 0.14) * Math.sin(wf * 1.15 + 2) * wk; S.give = (0.0 + 0.07 * Math.sin(wf * 1.2 + ph[1]) + 0.5 * X[CH.gap]) * wk;

    // Who has the leverage.
    const od = Q.odds.x;
    S.b.pitch += 0.04 * od; S.b.rise -= 0.015 * od; S.a.rise += 0.015 * od;

    // A second blocker knocks him off and he shoves back.
    const mw = to(Q.mate, M && !won && !out ? sat(M.w || 0) : 0, 10);
    const bt = M && !won && !out ? sat(+M.beat || 0) : 0;
    const knock = to(Q.knock, bt, 24, 0.7);
    // He answers each shove once it has landed.
    if (bt > 0.5 && !struck) { struck = true; answerAt = t + 0.2; }
    else if (bt < 0.2) struck = false;
    answer = M && !won && !out ? pulse(t - answerAt, 0.08, 0.22) * sat(mw) : 0;
    if (mw > 0.01) {
      const ms = mateSide || -side, back = answer;
      S.b.roll -= ms * 0.24 * knock * mw; S.b.turn += ms * (0.2 - 0.2 * knock) * mw; S.b.pitch -= 0.12 * knock * mw; S.b.rise += 0.04 * knock * mw;
      S.b.roll += ms * 0.18 * back; S.b.hip += ms * (0.05 * back - 0.06 * knock) * mw;
      S.sway += ms * (0.08 * answer - 0.1 * knock) * mw; S.surge += 0.05 * knock * mw;
      S.a.roll -= ms * 0.1 * knock * mw;
    }

    // The build to a shed.
    // A win that comes early still takes its time getting there.
    let want = won ? Math.min(sat(1.08 - due / build), 0.1 + (t - winAt) / 0.45) : 0;
    if (won && rounds && !out) { const h = read.hip(); if (h !== null) want = Math.max(want, Math.min(h, 0.1 + (t - winAt) / 0.35)); }
    const w = sat(to(Q.win, out === "shed" ? 1 : want, out ? 12 : won ? 20 : 6));
    // Before it he gathers himself; through it he keeps coming on.
    const gather = !won && Number.isFinite(due) ? ramp(-due, -build - 0.9, -build) : 0;
    S.drive = 0.12 * gather;
    if (w > 0.001) {
      const sd = won || way || side, e = smooth(w / 0.75), late = smooth((w - 0.2) / 0.8);
      const gain = 1 - (1 - w) * (1 - 0.6 * w);
      // A counter shows the other way first.
      const fake = rush.name === "inside" && !rounds ? -0.14 * Math.sin(PI * sat(w / 0.45)) : 0;
      S.off = sd * (0.85 * size) * gain + sd * fake;
      S.surge = lerp(S.surge, Math.min(from, 0), e); S.sway = lerp(S.sway, sd * 0.06, gain);
      S.drive = lerp(S.drive, lerp(0.16, -0.25, w * (0.5 + 0.5 * w)), won || out ? 1 : sat(w * 5));
      S.open = lerp(S.open, 0, smooth((w - 0.1) / 0.7));
      if (rounds) { S.drive *= 1 - e; S.sway *= 1 - e; }
      S.fa = lerp(S.fa, rounds ? 0.7 : 0.6, e); S.fb = lerp(S.fb, 0.05, e);
      // He dips under the blocker's arm and comes up through it.
      const dip = Math.sin(PI * sat(w / 0.8));
      S.b.turn = lerp(S.b.turn, sd * 0.4, e); S.b.roll = lerp(S.b.roll, -sd * 0.26, e);
      S.b.pitch = lerp(S.b.pitch, 0.16 + 0.16 * dip, e); S.b.rise = lerp(S.b.rise, -0.02 - 0.09 * dip, e);
      S.a.turn = lerp(S.a.turn, sd * 0.35, late); S.a.roll = lerp(S.a.roll, sd * 0.18, late);
      S.a.pitch = lerp(S.a.pitch, 0.22, late); S.a.rise = lerp(S.a.rise, -0.02, late);
      S.a.nod *= 1 - e; S.b.nod *= 1 - e; S.a.hip *= 1 - e; S.b.hip *= 1 - e;
      S.loose = ramp(w, 0.3, 0.75);
      if (rush.name === "swim" && won) { S.arcW = ramp(w, 0.05, 0.3) * (1 - ramp(w, 0.7, 0.95)); S.arcA = lerp(1.35, 0.1, ramp(w, 0.35, 0.85)); }
      // The inside arm rips up through.
      S.rip = Math.sin(PI * sat((w - 0.1) / 0.7));
    }
    // Neighbours and a man running past leave less room to work sideways.
    const K = 1 - 0.05 * sat(Q.room.x) * (1 - w);
    const Ks = K * (1 - berth.calm * berth.on * (1 - w));
    S.off *= Ks; S.sway *= Ks; S.ang *= Ks; S.surge *= K * (S.surge < 0 ? 1 - Q.near.x : 1);
    if (S.drive < 0) S.drive *= 1 - Q.near.x;
    // They settle back over their own ground before being handed back.
    const c = 1 - 0.8 * calm;
    const c2 = c * (1 - 0.8 * sat(Q.roam.x));
    S.sway *= c2;
    // Nor into the helper beside him.
    if (coming && S.sway * coming > 0) S.sway *= 0.4; S.surge *= c2; S.drive *= c; S.give *= 1 - sat(Q.roam.x);
    to(Q.help, won ? 0 : help, won ? 5 : 8);
    return w;
  }

  // Travel in bursts: the pair checks, then gives ground all at once.
  function stall() {
    const sp = hypot2(C.vx, C.vy);
    let g = 0;
    if (!out && sp > 0.3) {
      const k = Math.min(sp, 3) / 3, u = t - hitAt;
      // Checked by the hit.
      g += 0.2 * k * pulse(u, 0.16, 0.4);
      // Held up while the blocker answers, let run while the rusher drives.
      g += clamp(S.surge * 0.7, -0.1, 0.1) * k * (1 - sat(Q.win.x * 2)) * (1 - Q.calm.x);
    }
    return pace(Q.stall, g * (1 - sat(Q.roam.x)), 14, 1.3);
  }

  const api = {
    poses, move: "hold", moves: [], style, rush: rush.name, quiet: false, resets: 0, fits: [[], []],
    blendIn: stage.brief ? 0.24 : 0.32, blendOut: rounds ? 0.42 : 0.5, holdOut: 0.2,
    holdFor: { get shed() { return rounds ? 0.1 : 0.15; }, get release() { return read.won() && !stage.yields ? (rounds ? 0.1 : 0.15) : stage.brief ? 0.15 : stage.thrown() ? 0.2 + 0.35 * turnOf : 0.3; } },
    inertia: { in: { brake: true, stiff: 5.5, ends: true, maxLin: 5 }, out: { stiff: 4.5, ends: true, maxLin: 5, maxV: 8, steady: {}, swing: 0.05, knees: true } },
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
    dispose() { if (gave[0] || gave[1]) tellMoved(spec.sim.b, null); const m = spec.sim && mateNow(spec.sim.b); if (m) { m.on = 0; m.push = 0; } },
  };
  let th0 = null, wideIn = false, helpFor = 0, span = 0.9, aimA = 0, mateSide = 0, M = null, mateHand = -1, coming = 0, struck = false, answerAt = -9, answer = 0;

  function step(A, B, outcome) {
    if (outcome && !out) leave(A, B, outcome);
    const dx = B.x - A.x, dy = B.y - A.y, gap = hypot2(dx, dy), mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
    let vx = (A.vx + B.vx) / 2, vy = (A.vy + B.vy) / 2;
    const sp = hypot2(vx, vy);
    if (sp > 7) { vx *= 7 / sp; vy *= 7 / sp; }
    const raw = gap > 0.25 ? Math.atan2(dy, dx) : first ? A.yaw : C.axis.x;
    if (first) { C.x = mx; C.y = my; C.vx = vx; C.vy = vy; C.axis.x = raw; }
    let help = (!out && spec.help && spec.help()) || 0;
    {
      const ax0 = C.axis.x, c0 = Math.cos(ax0), s0 = Math.sin(ax0);
      // A double team the simulation records, where neighbours are minded.
      const mate = !help && !out && rounds && spec.around && read.helper();
      if (mate) help = -(mate[0] - A.x) * s0 + (mate[1] - A.y) * c0 > 0 ? 1 : -1;
      M = spec.sim ? mateNow(spec.sim.b) : null;
      coming = M && M.side ? Math.sign(M.side) : 0;
      if (M && !(M.w > 0)) { M.on = 0; M.push = 0; M = null; }
      if (M && !out) {
        const H = M.P && M.P.p && M.P.q && M.P.p[4];
        const ms = M.side ? Math.sign(M.side) : H ? (-(H[0] - A.x) * s0 + (H[1] - A.y) * c0 > 0 ? 1 : -1) : help || -side;
        mateSide = ms; help = ms;
      }
    }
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
        C.go.x = gg; C.across.x = ga; due = stage.yields ? Infinity : read.due(); Q.odds.x = oddsNow();
        if (read.told()) { told = read.named(); meant = winSide(A, B); side = meant; }
        side = choose(A, B, help);
        if (meant && due < build + (coming === meant && !edge ? 0.3 : 0.7)) side = meant;
        Q.home.x = side; Q.help.x = help;
        openHands();
        const E = spec.enter;
        if (E && E[0] && E[1]) {
          const p = E[0].p, o = E[1].p, ex = (o[1][0] + o[5][0] - p[1][0] - p[5][0]) / 2, ey = (o[1][1] + o[5][1] - p[1][1] - p[5][1]) / 2;
          if (hypot2(ex, ey) > 0.3) th0 = clamp(wrap(Math.atan2(ey, ex) - C.axis.x), -0.8, 0.8);
        }
      }
      to(C.go, gg, 6); to(C.across, ga, 6);
      to(Q.odds, oddsNow(), 4);
      think(A, B, help);
    } else { ot += DT; C.vx *= 0.95; C.vy *= 0.95; C.x += C.vx * DT; C.y += C.vy * DT; }

    const around = spec.around ? spec.around() : NONE;
    const ax = C.axis.x, fx0 = Math.cos(ax), fy0 = Math.sin(ax);
    makeWay(around, A, B);
    neighbours(around, fx0, fy0);
    const w = shape(help, M);
    const set = (o, g, k, z) => (first ? (o.x = g) : to(o, g, k, z));
    const off = set(Q.off, S.off * (0.85 + 0.15 * size), 20), surge = first ? (Q.surge.x = S.surge) : pace(Q.surge, S.surge, 14, 1.0), sway = first ? (Q.sway.x = S.sway) : pace(Q.sway, S.sway, 16, 1.4), drive = set(Q.drive, S.drive, 14);
    const open = set(Q.open, S.open, 22), fa = set(Q.fa, S.fa, 10), fb = set(Q.fb, S.fb, 10);
    const D = Q.D.x;
    // Held, he stands off the line of sight. Winning, he comes round.
    const view = sight(A);
    const held = staging(view);
    const wonTh = Math.asin(clamp(off / Math.max(D, 0.7), -0.97, 0.97));
    const into = smooth(w / 0.5);
    if (won) wideIn = rounds && !!sh;
    let th = lerp(held, wonTh + held * (1 - sat(w * 1.5)) * 0.5, wideIn ? smooth(w / 0.8) : into);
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
    th += berth.turn;
    const tc = Math.cos(berth.turn), ts = Math.sin(berth.turn);
    const line = ax + th, fx = Math.cos(line), fy = Math.sin(line);
    // The frame each faces from: the line of sight while held.
    const base = ax - Q.skew.x * view * (1 - smooth(w));
    const rel = th - berth.turn - (base - ax);
    // The blocker stays planted and the rusher swings round him.
    const piv = set(Q.piv, lerp(lerp(lerp(TUNE.share, coming ? TUNE.share : TUNE.dshare, sat(Math.abs(Q.help.x))), 0.5, sat(Q.roam.x)), 0.45, smooth(w)), 8);
    clearOf(fx0, fy0);
    if (rounds && !out) onto(B, w);
    const lag = stall(), cs = hypot2(C.vx, C.vy) || 1;
    const bx = -Math.sin(base), by = Math.cos(base);
    // Sway runs across the line of sight.
    const anchor = (0.5 - piv) * D;
    const give = to(Q.give, out ? 0 : S.give * (1 - into), 20) * size;
    const cx = C.x + Q.cx.x + Q.kx.x + Q.ox.x + fx0 * (surge + drive) + bx * sway - (C.vx / cs) * lag - fx0 * anchor;
    const cy = C.y + Q.cy.x + Q.ky.x + Q.oy.x + fy0 * (surge + drive) + by * sway - (C.vy / cs) * lag - fy0 * anchor;
    mid0 = cx; mid1 = cy;
    // Which way the helmets pass, easing through the middle.
    const pass = clamp(lerp(Q.home.x * 0.5 + rel, rel, into) / 0.3, -1, 1);
    const slip = set(Q.slip, (TUNE.slip + Q.dodge.x) * pass * size * (1 - into) * (1 - 0.6 * sat(Q.roam.x)), 12);
    set(Q.aside, coming && coming * pass < 0 ? 1 : 0, 6);
    if (!out) stage.tell(bx * side, by * side);
    const free = out ? smooth(ot / 0.4) : 0;
    const travel = sat(hypot2(C.vx, C.vy) / 3);

    for (const m of men) {
      const k = m.k, P = m.P, G = k ? S.b : S.a, I = k ? B : A, s = m.s;
      const go = clamp(C.go.x * s, -3.5, 3.5);
      let pg = G.pitch + (k ? 0 : 0.1) * sat(Q.roam.x), rg = G.rise - 0.04 * sat(Q.roam.x), tg = G.turn * (k ? -1 : 1), og = G.roll * s;
      // Each leans off the other's helmet.
      og -= pass * 0.13 * (1 - free) * (1 - w);
      const shift = pace(m.shift, out ? 0 : G.hip * s * (k ? 0.9 : 0.6) * (1 - sat(Q.roam.x)), 14, 0.9);
      // Driving forward he leans in; giving ground he sits back a little.
      pg += (go > 0 ? 0.025 : 0.015) * go; rg -= 0.012 * Math.abs(go);
      og += clamp(C.across.x * s, -3, 3) * 0.02;
      if (out === "shed") {
        const e = ramp(ot, 0, 0.5);
        if (k) { tg *= 1 - e; og = -way * -0.14 * (1 - ramp(ot, 0.3, 0.8)); pg = 0.12; rg = 0.02; }
        else { tg = way * 0.3 * (1 - 0.5 * e); pg = lerp(0.22, 0.12, ramp(ot, 0.1, 0.6)); rg = -0.04 * e; og = lerp(og, way * 0.15, e); }
      } else if (out) { const e = ramp(ot, 0, 0.5); pg = lerp(pg, -0.15, e); rg = lerp(rg, 0.06, e); tg *= 1 - e; og *= 1 - e; }
      const load = to(m.load, m.gait.load, 14);
      to(m.bob, 0, 16, 0.6);
      const breathe = 0.02 * Math.sin(t * ph[2] * 2 + ph[k]);
      const pitch = soft(m.lean - m.up.x + set(m.pitch, pg, 24 * S.hard, 0.9) + breathe, 0.12, k ? 1.1 : 1.0, 0.08);
      const rise = set(m.rise, rg, 28 * S.hard, 0.9);
      const turn = 0.8 * Math.tanh(set(m.turn, tg, 22, 0.9) / 0.8);
      const roll = 0.4 * Math.tanh((set(m.roll, og, 22 * S.hard, 0.9) + load * 0.05) / 0.4);
      let yaw = base + (k ? PI + rel * fb : rel * fa);
      if (rounds && w > 0) {
        // Carried round, the rusher keeps his chest to the quarterback.
        const q = k && read.aim();
        if (q) {
          const d = wrap(Math.atan2(q[1] - B.y, q[0] - B.x) - yaw);
          // With him behind, keep turning the way already begun.
          const g = Math.abs(d) > 2.4 && d * Q.face.x < 0 ? -Math.sign(d) * 1.3 : clamp(d, -1.3, 1.3);
          if (!out) { to(Q.face, g, 18); Q.face.v = clamp(Q.face.v, -6, 6); }
          yaw += Q.face.x * smooth(w);
        } else if (!k) yaw = base + clamp(rel * fa, -1.5, 1.5);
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
      const hz = soft(m.hip + rise + m.bob.x, 0.75, k ? 1.02 : 0.97 + 0.1 * (S.hard - 1), 0.04) * P.k;
      let x, y;
      if (out) { exitAt(m, I, A, B); x = m.ex.x; y = m.ey.x; }
      else {
        // Hips ride under the chest, so that a rock of the shoulders
        // leaves the feet where they are.
        const r = k ? D * (1 - piv) + give * 0.6 : -D * piv - give * 0.4, hang = lerp(Math.sin(m.lean) * 0.5 + (m.pitch.x < 0 ? 0.25 : 0.12) * clamp(m.pitch.x, -0.3, 0.3), Math.sin(pitch) * 0.52, sat(Q.roam.x)) * P.k, sh = load * 0.02 + shift;
        const sl = (k ? 0.6 + 0.3 * Q.aside.x : -0.4 + 0.3 * Q.aside.x) * slip;
        x = cx + fx * r - f[0] * hang + l[0] * sh + bx * sl; y = cy + fy * r - f[1] * hang + l[1] * sh + by * sl;
      }
      m.raw0 = x; m.raw1 = y;
      if (k && !out) { const ux = x - cx, uy = y - cy; back0 = ux * tc + uy * ts - ux; back1 = uy * tc - ux * ts - uy; }
      const fig = m.fig;
      fig.pos = [x + m.gx.x + berth.at[k * 2], y + m.gy.x + berth.at[k * 2 + 1], hz];
      fig.yaw = yaw;
      fig.hip = tipped(yaw, pitch * 1.0 + 0.06, roll * 0.4, turn * 0.4);
      fig.chest = tipped(yaw, pitch * 0.86 - 0.1, roll, turn);
      // Eyes past the other helmet, on the side each has free.
      const glance = clamp(-pass * 0.3, -0.35, 0.35) * (1 - free);
      const chin = lerp(m.chin + set(m.nod, G.nod, 22 * S.hard), 0, free);
      const look = dir(yaw + turn * 0.6 + (k ? -glance * 0.8 : glance * 0.9), chin);
      fig.head = lookFrame(fig.chest, look, 1.2, mix(upOf(fig.chest), UP, 0.6));
      fig.shrug = 0.1 + 0.12 * sat(Math.abs(m.roll.x) * 3 + Math.abs(m.rise.x) * 6);
      for (let i = 0; i < 2; i++) {
        const h = m.hands[i], a = fig.hands[i].at;
        if (h.rel) { a[0] = P.p[4][0] + h.rel[0]; a[1] = P.p[4][1] + h.rel[1]; a[2] = P.p[4][2] + h.rel[2]; }
        else { a[0] = x + f[0] * 0.7 + l[0] * 0.25 * SIDES[i].sg; a[1] = y + f[1] * 0.7 + l[1] * 0.25 * SIDES[i].sg; a[2] = hz + 0.4; }
      }
      m.go = go;
      setTrunk(P, fig);
      P.q[5] = slerp(fig.chest, fig.head, 0.6); P.place(6);
    }

    // Spacing, by the room between the drawn trunks.
    if (!out) {
      const room = spacing(poses[0], poses[1], fx, fy, Math.max(0.12, gap0 + open + 0.2 * sat(Q.roam.x)) * (1 - 0.4 * w), 0.095);
      const need = Math.max(room.trunk, room.head);
      // Helmets in the way slip further past each other.
      to(Q.dodge, clamp(Q.dodge.x + (room.head - room.trunk + 0.06) * 0.3 - 0.002, 0, 0.16), 10);
      // Nor so far apart that the arms lock out.
      const pa = poses[0].p, pb = poses[1].p;
      const s0 = hypot3(pa[8][0] - pb[18][0], pa[8][1] - pb[18][1], pa[8][2] - pb[18][2]), s1 = hypot3(pa[18][0] - pb[8][0], pa[18][1] - pb[8][1], pa[18][2] - pb[8][2]);
      const tight = Math.min(0, (0.74 * size - Math.max(s0, s1)) * 1.2) * (1 - into) * (1 - sat(Q.roam.x));
      const goal = clamp(D + give + clamp(Math.max(room.head - give * 0.2, room.helm - give, Math.min(need, Math.max(tight, room.trunk - 0.04 * size))), -0.4, 0.5), 0.36 * size, 1.2);
      if (first) Q.D.x = goal;
      else {
        to(Q.D, goal, goal > D ? 26 : 22);
        Q.D.x = clamp(Q.D.x, D - 0.025, D + 0.03);
        if (Q.D.x < D + need - 0.08) Q.D.x = Math.min(D + 0.035, lerp(Q.D.x, D + need - 0.08, 0.3));
        if (Q.D.x < D + room.helm - 0.03) Q.D.x = Math.min(D + 0.035, lerp(Q.D.x, D + room.helm - 0.03, 0.4));
      }
      const dd = Q.D.x - D;
      MA.fig.pos[0] -= fx * dd * piv; MA.fig.pos[1] -= fy * dd * piv; MB.fig.pos[0] += fx * dd * (1 - piv); MB.fig.pos[1] += fy * dd * (1 - piv);
      MA.raw0 -= fx * dd * piv; MA.raw1 -= fy * dd * piv; MB.raw0 += fx * dd * (1 - piv); MB.raw1 += fy * dd * (1 - piv);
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
    trim(w);
    arms(fx, fy, w);
    finish(poses[0]); finish(poses[1]);
    if (spec.around && spec.sim && spec.sim.b) tell();
    first = false; t += DT;
  }

  // How far the line from the quarterback guides the pair, 0..1. A
  // quarterback close by or gone round the side is no guide.
  function sight(A) {
    const q = !out && read.aim();
    let on = out ? Q.square.x : 0, skew = Q.skew.x;
    if (q) {
      const dx = A.x - q[0], dy = A.y - q[1], d = hypot2(dx, dy);
      skew = wrap(C.axis.x - Math.atan2(dy, dx));
      on = ramp(d, 0.8, 1.7) * (1 - ramp(Math.abs(skew), edge ? 1.5 : 1.3, edge ? 2.2 : 2.0));
      skew = clamp(skew, -1.6, 1.6);
    }
    // A scrambling quarterback runs among them: the pair stays on its own
    // ground, where room is made for him.
    const roams = out ? Q.roam.x : stage.loose() ? 1 : 0;
    if (first) Q.roam.x = roams; else to(Q.roam, roams, 6);
    on *= 1 - sat(Q.roam.x);
    if (first) { Q.skew.x = skew; Q.square.x = on; }
    else { pace(Q.skew, skew, 8, 2.5); to(Q.square, on, 6); }
    return sat(Q.square.x);
  }

  // How far round from the simulation's line the rusher is held.
  function staging(view) {
    const sg = Q.home.x, mag = Math.abs(sg);
    let a = show0 + rush.show + S.ang;
    // Doubled, he has less room to show.
    a *= 1 - (coming ? TUNE.mdbl : TUNE.dbl) * sat(Math.abs(Q.help.x));
    a = soft(a, TUNE.lo, edge ? 0.95 : TUNE.hi, 0.1);
    // The simulation's own lean counts on the edge.
    if (edge) a = Math.max(a, Math.min(1.0, Q.skew.x * side) + S.ang * 0.6);
    // Nor further beside him than about half a man.
    else a = Math.min(a, Math.asin(clamp((TUNE.most * size) / Math.max(0.7, span), 0.3, 0.95)));
    a = a * sg * (1 - 0.5 * Q.gone.x);
    aimA = a;
    // Unguided, he only works a little off the line between them.
    const most = edge ? 0.45 : 1.0;
    // Less what the slip of the chests and their lean apart already turn them.
    const g = (1 - sat(Q.roam.x)) * clamp(lerp(a * 0.4, a - (Q.slip.x + 0.1 * sg * size) / Math.max(0.7, span) - Q.skew.x + Q.trim.x, view), -most, most);
    // Taken over from where they stood, he works round over the first beats.
    if (first) return (Q.th.x = th0 === null ? g : lerp(th0, g, 0.15));
    return pace(Q.th, g, t < 0.5 && th0 !== null ? 9 : 18, t < 0.5 && th0 !== null ? 1.4 : 2.2);
  }
  // Brings the bodies as drawn round to the angle asked for, seen from
  // the quarterback.
  function trim(w) {
    const a = poses[0].p, b = poses[1].p;
    const ax = (a[1][0] + a[5][0]) / 2, ay = (a[1][1] + a[5][1]) / 2, dx = (b[1][0] + b[5][0]) / 2 - ax, dy = (b[1][1] + b[5][1]) / 2 - ay;
    span += (hypot2(dx, dy) - span) * 0.05;
    const q = !out && read.aim();
    if (!q) return;
    const got = wrap(Math.atan2(dy, dx) - Math.atan2(ay - q[1], ax - q[0]));
    // Slowly, so as not to chase each beat.
    if (w < 0.05 && berth.on < 0.2 && t > 0.3) Q.trim.x = clamp(Q.trim.x + clamp(wrap(aimA - got), -0.4, 0.4) * 0.03 * sat(Q.square.x), -0.3, 0.3);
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
  const berth = driveWay(spec, createWay, size), trunks = new Float64Array(8), going = new Float64Array(4), spots = [0, 0, 0, 0, read.girth(0), read.girth(1)];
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
    // Held, the pair gives way together, so that one is not shoved in
    // front of the other.
    const one = out ? 0 : (1 - sat(Q.win.x * 2)) * (1 - sat(Q.roam.x)), all = 0.5 + 0.2 * one;
    if (out) { to(Q.cx, Q.cx.x * 0.97, 10); to(Q.cy, Q.cy.x * 0.97, 10); }
    else { const nd = clampLen([(push[0] + push[2]) * all, (push[1] + push[3]) * all, 0], 0.55); to(Q.cx, nd[0], 12); to(Q.cy, nd[1], 12); }
    for (const m of men) {
      const vx = push[m.k * 2], vy = push[m.k * 2 + 1], r = out ? 1 : 0.75 - 0.55 * one;
      let gx = vx * r, gy = vy * r;
      if (!out) { const al = (gx * fx + gy * fy) * 0.6; gx -= fx * al; gy -= fy * al; }
      const g = clampLen([gx, gy, 0], out ? 0.4 : 0.34);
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
      m.vel[0] += (C.vx + ex * 0.4 - m.vel[0]) * 0.15; m.vel[1] += (C.vy + ey * 0.4 - m.vel[1]) * 0.15;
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
    o.wide = to(m.wide, 1 - 0.08 * sat(Q.room.x), 6);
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
      const wideF = clamp(((a[0] - h[0]) * m.l[0] + (a[1] - h[1]) * m.l[1]) * sg, -0.1, 0.5), c = (0.2 + wideF * 0.6) * sg;
      ft.pole = [m.f[0] + m.l[0] * c, m.f[1] + m.l[1] * c, 0.15];
      const max = (Sd.leg.lu + Sd.leg.ll) * P.k * 0.96, hd = Math.min(max * 0.97, hypot2(a[0] - h[0], a[1] - h[1]));
      drop = Math.max(drop, h[2] - a[2] - Math.sqrt(max * max - hd * hd));
    }
    if (first) m.drop.x = Math.min(drop, 0.12);
    to(m.drop, Math.min(drop, 0.12), 24);
    fig.pos = [p[0], p[1], p[2] - Math.max(0, m.drop.x)];
    moveTrunk(P, fig);
    for (const Sd of SIDES) { setLeg(P, Sd, feet[Sd.i]); P.planted[Sd.i] = feet[Sd.i].planted; }
  }

  function arms(fx, fy, w) {
    const sd = won || way || side, on = laneOf(sd), shown = laneOf(side), X = beats.x;
    const live = 1 - smooth(w / 0.6);
    for (const m of men) {
      const k = m.k, o = men[1 - k];
      // Toward the other man, steadied by his own facing.
      let tx = fx * m.s + m.f[0] * 0.6, ty = fy * m.s + m.f[1] * 0.6;
      if (out) { tx = o.at[0] - m.at[0] + m.f[0] * 0.5; ty = o.at[1] - m.at[1] + m.f[1] * 0.5; }
      const tl = hypot2(tx, ty) || 1;
      m.fw[0] = tx / tl; m.fw[1] = ty / tl;
    }
    // The rusher's hand nearer a helper goes to him.
    const H = M && M.P && M.P.p && M.P.q && M.P.p[4] && Number.isFinite(M.P.p[4][0]) ? M.P : null;
    let grip = 0;
    if (H && !won && !out) {
      const P = MB.P, L = P.p[8], Rr = P.p[18], c = H.p[4];
      const dl = hypot2(L[0] - c[0], L[1] - c[1]), dr = hypot2(Rr[0] - c[0], Rr[1] - c[1]);
      if (mateHand < 0 || (mateHand === 0 ? dl - dr : dr - dl) > 0.25) mateHand = dl < dr ? 0 : 1;
      const h = MB.hands[mateHand], full = (h.S.arm.lu + h.S.arm.ll) * P.k;
      const short = mateShort(h, H, P.p[h.S.arm.a], full * 0.9 + 0.06 * P.k);
      grip = sat(M.w * 1.5) * (1 - ramp(short, 0.08, 0.3));
    }
    const gone = sat(Q.gone.x);
    for (let j = 0; j < 4; j++) {
      const lane = j & 1, k = j < 2 ? 0 : 1, m = men[k], o = men[1 - k], P = m.P, i = k ? lane ^ 1 : lane;
      const h = m.hands[i], sg = h.S.sg, near = lane === on, Hd = m.hold[i];
      const lat = m.lat[i]; lat[0] = -m.fw[1] * sg; lat[1] = m.fw[0] * sg;
      const c = (k ? (lane === shown ? CH.bou : CH.biu) : (lane === shown ? CH.aou : CH.aiu));
      const lock = k && lane === shown;
      // A grip shifts a short way on a beat and then holds its place. The
      // locked grip the quarterback sees shifts least.
      if (h.due >= 0 && t >= h.due) { h.su = h.nu; h.sv = h.nv; h.sw = h.nw; h.due = -1; }
      const su = lock ? 0.8 : 1.1;
      h.inside = !k && lane === shown && !edge && live > 0.5;
      h.gAz = Hd[0] + h.su * su * live; h.gEl = Math.min(lock ? 0.55 : 0.9, Hd[1] + h.sv * su * live);
      if (h.inside) { h.gAz = clamp(h.gAz, -0.5, 0.7); h.gEl = clamp(h.gEl, -0.6, 0.5); }
      h.gArm = Hd[2];
      h.gFlare = m.flare * (lock ? 0.7 : !k && lane === shown ? 0.6 : 0.9) + X[c + 2] * 0.6 * live;
      h.low = lane === shown ? (k ? 0.6 : 1) : 0; h.gTwist = h.sw * live;
      if (w > 0 && !k && near) { h.gAz = lerp(h.gAz, 0.8, 1 - live); h.gEl = lerp(h.gEl, 0.2, 1 - live); }
      h.gArc = k && !near && !out ? S.arcW : 0;
      if (h.gArc > 0) h.arcA = S.arcA;
      h.gUp = k && !near ? -0.26 * S.rip : 0; h.gAway = k && !near ? 0.16 * S.rip : 0;
      h.gMate = k && i === mateHand ? grip : 0;
      let off = 0;
      if (k) off = near ? S.loose : w > 0 ? ramp(w, 0.6, 1) * 0.8 : 0;
      else off = near ? 0 : ramp(w, 0.3, 0.75);
      // After the throw some rushers drop a hand early.
      if (gone > 0 && k && !near && drops) off = Math.max(off, gone);
      if (out === "shed") off = k ? 1 : near ? ramp(ot, 0.12, 0.4) : 1;
      else if (out) { const d0 = (k ? 0 : 0.06) + (near ? 0.08 : 0) + 0.1 * turnOf; off = Math.max(h.gOff, ramp(ot, d0, d0 + 0.25)); }
      h.gOff = off;
      // Let go: the rusher pumps, the blocker keeps his hands up.
      const r = m.rest[i], so = P.p[h.S.arm.a], K = P.k, f = m.f, l = m.l;
      let fw, dn, wd;
      if (k) { const sw = -m.gait.swing[i] * (0.4 + 0.6 * sat(hypot2(m.vel[0], m.vel[1]) / 2.5)); fw = 0.2 + 0.22 * sw; dn = 0.4 - 0.1 * Math.max(0, sw) + 0.04 * Math.max(0, -sw); wd = 0.04; }
      else if (won || out === "shed") { fw = near ? 0.5 : 0.3; dn = near ? 0.22 : 0.36; wd = near ? 0.3 : 0.18; }
      else { fw = 0.38; dn = 0.24; wd = 0.14; }
      r.at[0] = so[0] + (f[0] * fw + l[0] * wd * sg) * K; r.at[1] = so[1] + (f[1] * fw + l[1] * wd * sg) * K; r.at[2] = so[2] - dn * K;
      r.n[0] = -l[0] * sg; r.n[1] = -l[1] * sg; r.n[2] = 0;
      r.f[0] = f[0] * 0.8; r.f[1] = f[1] * 0.8; r.f[2] = 0.6;
      const pw = k ? 0.15 : 0.4; r.p[0] = -f[0] * 0.7 + l[0] * pw * sg; r.p[1] = -f[1] * 0.7 + l[1] * pw * sg; r.p[2] = -0.7;
      placeGrip(m, o, h, m.fw, lat, r, k && i === mateHand ? H : null);
    }
    if (M) {
      const held = mateHand >= 0 ? sat(MB.hands[mateHand].mate.x) * (1 - sat(MB.hands[mateHand].off.x)) : 0;
      M.on = out || won ? 0 : held;
      M.push = out || won ? 0 : sat(answer);
    }
  }

  // ---- Letting go.
  let by = 0, passX = 0, passY = 0, aside = null, part = null, carry = 0, goX = 0, goY = 0, room = 0, lead = 0;
  function leave(A, B, how) {
    if (first) step(A, B, null);
    if (how !== "shed" && read.won() && !stage.yields) how = "shed";
    out = how; api.move = how;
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
    const keep = 1 - smoother(ot / (own ? 0.6 : shed ? 1.1 : 0.5)), keepB = own ? 1 - smoother(ot / 0.4) : keep, mine = m.k ? keepB : keep;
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
