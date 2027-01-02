// One player going for a pass: choosing how to take it, getting his body
// behind it, meeting it with his hands, and either tucking it away or
// reaching after it as it gets away.
import { P, Q, fkOf, toLocal, toWorld, socketQ, newPose, copy } from "../../skeleton.js";
import { stepGrip, setSocket } from "../../grip.js";
import { add, sub, mul, mad, mix, dot, len, dist, norm, qi, qm, qv, qa, qs, UP, LEFT, FWD } from "../../vec.js";
import { clamp, lerp, wrap, smooth, damp, qnlerp } from "../../locomotion/math.js";
import { STYLES, OVER, choose, overHigh, heightFor } from "./styles.js";
import { breakNear, tackleAt } from "../../sim-read.js";
import { resetFollow, missDt, beginFollow, turnAfter, homeLeft, lookAfter, lookAhead } from "./follow.js";
import { DT } from "../../../../js/sim/engine.js";
import { arrival, breaks, keptThrough, ranInto, itemOf, screenMan, ownOff } from "./flight.js";
import { BENDS, rivalShare, paceX, paceY } from "./drawn.js";
import { createFeet, resetFeet, feetOn, keepIn, stepFeet, pivot, rollOut, layFeet } from "./feet.js";
import { createDive, resetDive, beginDive, stepDive, layDive } from "./dive.js";
import { createApart, resetApart, stepApart, apartOn, shedRate } from "./apart.js";
import { keepStep, layClear, trims } from "./apart-solid.js";
import { partOf, leaveDuel } from "./contest.js";
import { joinRec, recStyle, recPicked, recGoing, recTurn, recMeet, recHands, recReach, recEnded, recMiss, recTrunk, recLost, recSpread, recTug, recPull, REC } from "./contest-rec.js";
import { ARM, midOf, hipYaw, chestYaw, sizeOf, layTrunk, lookAt, layHead, layClav, handOn, poleOf, stash, layArm, clearBody } from "./body.js";

const TUCK = 0.26; // seconds from both hands into the carry
const MISS = 0.75; // seconds a missed attempt lasts
const ROOM = 0.5; // arm lengths the hands keep in front of a shoulder
const missLen = (C) => (C.duel && C.duel.on ? recMiss(C.duel, missOf(C)) : missOf(C));
const missOf = (C) => (C.style === "swat" ? 0.45 : C.miss === "off" ? MISS : C.miss === "taken" ? 0.45 : 0.6);
// Whether he turns after the ball once it is past him.
const follows = (C, f) => f.loose && !C.lane && C.miss !== "taken" && (!C.def || C.style !== "swat");
const STAYS = new Set(["celebrate", "clap", "pump"]);

const toward = (v, g, up, down = up) => clamp(g, v - down, v + up);

const bez = (a, b, c, t) => { const u = 1 - t; return [0, 1, 2].map((i) => u * u * a[i] + 2 * u * t * b[i] + t * t * c[i]); };
// World offset of a rig-space (x, z) under heading `h`.
const wx = (h, x, z) => z * Math.cos(h) - x * Math.sin(h);
const wy = (h, x, z) => z * Math.sin(h) + x * Math.cos(h);
const dirLocal = (f, v) => { const c = Math.cos(f.face), s = Math.sin(f.face); return [-v[0] * s + v[1] * c, v[2], v[0] * c + v[1] * s]; };

export function createCatcher(m, def) {
  return {
    def, mode: "", key: NaN, of: null, style: "high", S: STYLES.high, side: 1, locked: false, lane: false,
    meet: [0, 0, 0], vel: [0, 0, 0], meetT: 0, left: 0, span: 1, t: 0, size: 0.25,
    pred: { x: 0, y: 0, vx: 0, vy: 0, face: 0 }, predAt: -1,
    g: { up: 0, along: 0, lead: 0, stray: 0, speed: 0, src: 0, foe: 99, T: 0, flip: false, lifts: false, true: false },
    kind: "", lead: 0.27, secure: 0.26, keep: 0.3, cover: 0, coverAt: 0, aim: null, aimAt: [0, 0, 0], aims: 0, yieldTo: 0, room: 0, told: "",
    line: 0, src: 0, face: 0, turned: 0, twist: 0, chest: 0, ox: 0, oy: 0, far: 0,
    eyes: 0, body: 0, hands: 0, reach: 0, lock: 0, live: 1, stays: false,
    look: { yaw: 0, pitch: 0 },
    trunk: { w: 0, twist: 0, pitch: 0, roll: 0, shift: [0, 0, 0], lift: 0, knee: 0, leg: 0, hips: 0 },
    hop: 0, rel: [0, 0, 0.4], c: [0, 0, 0], c0: [0, 0, 0], v0: [0, 0, 0], f0: 0, fresh: true, set: false,
    one: -1, two: 1, foeSide: 0, miss: "", other: "",
    arms: [new Float32Array(24), new Float32Array(24)], bend: { b: [null, null], dt: 0 },
    under: null, aimY: 0, aimX: 0, aimZ: 0, aimP: 0, aimR: 0, aimT: 0, aimH: 0, posed: false, looked: false, relSet: false, relYaw: 0, rebuilt: false,
    two0: 1, hands0: 1, lat: 0, slip: [0, 0, 0], ix: 0, iy: 0, px: 0, py: 0, mx: 0, mz: 0, mset: false, hit: 0, w: 0,
    beaten: false, past: 0, screen: false, rolls: 0, keepTo: 0, way: 0, off: NaN, at: null, spread: 0, shed: false, chases: false, draw: [0, 0, 0], watch: 0, round: 0, face0: 0, home: 0, rise: 0, recall: false, dodge: [0, 0, 0], pull: 0, quick: 0, keepS: STYLES.high, dice: (m.seed * 0.6180339) % 1, apart: createApart(), feet: createFeet(), dive: createDive(),
  };
}

export function resetCatcher(C) {
  C.mode = ""; C.locked = false; C.lane = false; C.turned = C.twist = C.ox = C.oy = 0;
  C.eyes = C.body = C.hands = C.reach = C.lock = C.w = C.hop = C.hit = 0; C.live = 1; C.stays = false; C.shed = false; C.watch = C.round = C.home = C.rise = 0; C.draw[0] = C.draw[1] = C.draw[2] = 0;
  C.look.yaw = C.look.pitch = 0; C.fresh = true; C.set = false; C.predAt = -1; C.one = -1; C.two = 1; C.other = "";
  C.bend.b[0] = C.bend.b[1] = null;
  C.aim = null; C.aims = C.cover = C.coverAt = C.yieldTo = C.room = 0; C.told = "";
  resetApart(C.apart); resetFeet(C.feet); resetDive(C.dive);
  if (C.duel) leaveDuel(C);
  C.beaten = false; C.past = 0;
  C.screen = false; C.rolls = C.keepTo = 0; C.way = 0; C.off = NaN; C.at = null; C.spread = 0; C.aimY = C.aimX = C.aimZ = C.aimR = 0; C.aimP = 0.1; C.posed = C.looked = C.relSet = C.rebuilt = false; C.t = 0;
  C.trunk.shift[0] = C.trunk.shift[1] = C.trunk.shift[2] = 0; C.trunk.lift = C.trunk.knee = C.trunk.hips = 0;
}

const free = (I) => !I.eyes && !I.down && (!I.why || (I.why === "catch" && I.legs && !I.hands.press));

// ---------------------------------------------------------------- reading
function predict(C, m, F, f) {
  if (C.recall) return;
  const p = m.it.p, I = m.intent, o = C.pred, s = F.play;
  // What he is drawn off his place by, apart from the lead between steps.
  const ld = F.ctx.lead || 0, ex = I.x - p.x - (p.vx || 0) * ld, ey = I.y - p.y - (p.vy || 0) * ld;
  if (C.def || f.rec !== m.it) {
    const left = C.left, dx = C.meet[0] - I.x, dy = C.meet[1] - I.y, d = Math.hypot(dx, dy) || 1e-3;
    if (C.def && !C.lane && left > 0 && (breaks(s, p) || (!p.faceTarget && (C.chases || (I.vx * dx + I.vy * dy) / d > 0.5)))) {
      C.chases = true;
      if (C.predAt !== s.t) { arrival(f, s, p, o, true); C.predAt = s.t; C.px = o.x; C.py = o.y; }
      o.x = C.px + ex; o.y = C.py + ey;
      return;
    }
    // Braking for the spot, he covers less than his speed says.
    const go = left * (C.lane ? 1 : 0.75);
    let mx = I.vx * go, my = I.vy * go;
    const along = (mx * dx + my * dy) / d;
    if (along > d && !C.lane) { mx -= ((along - d) * dx) / d; my -= ((along - d) * dy) / d; }
    o.x = I.x + mx; o.y = I.y + my; o.vx = I.vx; o.vy = I.vy; o.face = I.face;
    return;
  }
  const r = f.rec === m.it && f.recT === s.t ? f.recAt : arrival(f, s, p, o);
  o.vx = r.vx; o.vy = r.vy; o.face = r.face;
  // Where he is drawn on the first frame that shows the catch: one more
  // step on, slowed as the simulation slows a man who has just caught it.
  const keep = keptThrough(s, r.x, r.y, r.vx, r.vy, f.tx, f.ty);
  const on = (DT + clamp(f.shown - f.settle, 0, 0.05)) * keep;
  o.x = r.x + ex + r.vx * on; o.y = r.y + ey + r.vy * on;
  if (BENDS) {
    // The drawn ball carries his hands on at the pace he has now.
    const k = smooth(0.4, 0.2, C.left);
    o.x = lerp(o.x, I.x + paceX(m.it) * C.left, k); o.y = lerp(o.y, I.y + paceY(m.it) * C.left, k);
  }
}

function read(C, m, F, f) {
  const sk = m.sk, z = sizeOf(sk), k = m.frame.k, o = C.pred, g = C.g, I = m.intent;
  const sp = Math.hypot(o.vx, o.vy), now = I.speed;
  const src = Math.atan2(f.fy - C.meet[1], f.fx - C.meet[0]);
  let line;
  C.screen = !C.def && f.rec === m.it && !f.flip && screenMan(F.play, m.it.p);
  // A throw that beats him comes down a yard off where he runs.
  C.beaten = !!f.short && !C.def && f.rec === m.it && !C.recall;
  if (C.def) line = I.face;
  else if (C.screen) {
    // On a screen his hips stay nearer the way he is going.
    C.rolls = smooth(1.2, 3.2, sp);
    line = sp > 0.8 ? Math.atan2(o.vy, o.vx) : now > 1.5 ? Math.atan2(I.vy, I.vx) : src;
  } else {
    // As the game turns him: to the passer when slow, along his run fast.
    const run = now > 2.5 ? Math.atan2(I.vy, I.vx) : o.face;
    const way = sp > 2.5 ? run + wrap(Math.atan2(o.vy, o.vx) - run) * 0.6 : run;
    line = way + wrap(src - way) * clamp((5.5 - Math.max(sp, now * 0.8)) / 2, 0, 1);
  }
  C.line = line; C.src = src;
  const dx = C.meet[0] - o.x, dy = C.meet[1] - o.y;
  C.far = Math.hypot(dx, dy);
  const rx = Math.cos(line), ry = Math.sin(line);
  g.up = (C.meet[2] / k - z.usual) / z.arm;
  g.along = f.along; g.lead = dx * rx + dy * ry;
  const ex = f.along * f.ux - f.across * f.uy, ey = f.along * f.uy + f.across * f.ux;
  g.stray = ex * rx + ey * ry;
  g.speed = Math.max(sp, now * 0.8); g.src = wrap(src - line);
  g.foe = f.foe ? Math.max(0, f.foeD - f.wide) : f.foeD; g.T = f.T; g.flip = f.flip; g.true = f.own;
  if (C.duel && C.duel.on && recStyle(C, C.duel)) g.foe = Math.min(g.foe, 0.6);
  g.lifts = BENDS && !C.def && f.rec === m.it && f.rival < 0.15 && C.far < 1.9 && !C.beaten;
  C.lat = -dx * ry + dy * rx;
  // Which catch it is hangs on where the simulation has him, one step on,
  // whatever the frame rate makes of where he is drawn.
  if (g.true && !C.def && f.rec === m.it && (C.recall || f.recT === F.play.t)) {
    const r = C.recall ? o : f.recAt, on = C.recall ? 0 : DT * keptThrough(F.play, r.x, r.y, r.vx, r.vy, f.tx, f.ty);
    const lx = f.tx - r.x - r.vx * on, ly = f.ty - r.y - r.vy * on;
    g.lead = lx * rx + ly * ry;
    C.lat = -lx * ry + ly * rx;
  }
}

function pick(C, m, F, f) {
  const g = C.g;
  let style;
  if (C.def) {
    const rec = f.rec;
    let inside = true;
    if (rec && !C.lane) {
      // Will he be under it first, or in front of the receiver?
      // (Beaten by the throw, the receiver counts from where he made for.)
      const r = f.recAt, rd = ownOff(f, r.x, r.y), md = Math.hypot(C.pred.x - f.tx, C.pred.y - f.ty);
      const ahead = -((C.pred.x - r.x) * f.ux + (C.pred.y - r.y) * f.uy);
      const now = ownOff(f, rec.x, rec.y) - Math.hypot(m.it.x - f.tx, m.it.y - f.ty);
      const edge = (rd - md) * 1.5 + 0.5 * ahead + 0.25 * clamp(now, -3, 3) - Math.max(0, md - 0.7) * 1.5 + 0.3;
      inside = edge > (C.fresh ? 0 : C.style === "swat" ? 0.3 : -0.3);
    }
    if (C.lane) style = g.up > 0.6 ? "point" : "high";
    else if (!inside) style = "swat";
    else style = g.up < -0.75 ? "scoop" : g.up > 0.4 && f.T > 0.6 ? "point" : g.up < -0.3 ? "low" : "high";
  } else if (C.screen) {
    // Taken in front of his chest, however it comes.
    const keep = g.speed; g.speed = Math.min(keep, 4); style = choose(g); g.speed = keep;
  } else style = choose(g);
  if (C.beaten) {
    // Nobody near it, the ball flies on past his fingertips. With a
    // defender there it is knocked away, and his hands get to it.
    const r = f.recAt, far = Math.hypot(r.x - f.tx, r.y - f.ty);
    C.past = f.other ? 0 : Math.max(smooth(f.span - 0.05, f.span + 0.3, f.foeE), smooth(1.8, 2.1, far));
    // Well off to one side at a run, he stretches out for it there.
    if (style !== "contest" && style !== "scoop" && g.speed > 4.2 && g.T > 0.35 && Math.abs(C.lat) > 0.6 && g.lead < 0.5 * Math.abs(C.lat) && g.up < 0.75) style = "back";
  }
  C.style = style; C.S = STYLES[style]; C.kind = style;
  if (style === "basket" && overHigh(g, f.dice)) { C.S = OVER; C.kind = "over"; }
  // Which shoulder it comes over.
  let side = Math.abs(g.src) > (g.true && style === "basket" ? 3.05 : 2.75) || Math.abs(g.src) < 0.35 ? Math.sign(C.lat) || (C.dice < 0.5 ? 1 : -1) : Math.sign(g.src);
  if (style === "back" && Math.abs(C.lat) > 0.3 && Math.abs(g.src) > 2.4) side = Math.sign(C.lat);
  if (style === "swat") side = Math.sign(C.lat) || 1;
  let hold = !C.fresh && C.mode === "go" && Math.abs(g.src) > 2.5;
  if (g.true && !C.def && style === "basket") {
    // He runs onto the ball here, so a hair to either side says nothing.
    // The shoulder follows where the throw comes from, or the throw's own
    // number when that is dead behind, and is held only once he has begun
    // to open to it. A cut in later then finds the same one.
    const a = Math.abs(g.src);
    side = a < 2.95 ? Math.sign(g.src) : Math.abs(C.lat) > 0.3 ? Math.sign(C.lat) : f.dice2 < 0.5 ? 1 : -1;
    hold = hold && C.left < 0.75 && a > 2.8;
  }
  if (C.beaten && Math.abs(C.lat) > 0.3 && (Math.abs(g.src) > 1.5 || Math.abs(g.src) < 0.35 || style === "back")) {
    // He opens on the side the ball goes by on.
    side = Math.sign(C.lat);
    hold = !C.fresh && C.mode === "go" && C.left < 0.6 && Math.abs(C.lat) < 0.5;
  } else if (C.screen && Math.abs(g.src) > 2.5) {
    // Dead behind him, he opens on the side away from upfield, so that
    // coming back round carries him on upfield.
    const up = wrap(Math.PI / 2 - C.line);
    if (Math.abs(up) > 0.4 && Math.abs(up) < 2.8) side = -Math.sign(up);
    hold = !C.fresh && C.mode === "go";
  }
  if (C.def && g.true && !C.lane && Math.abs(g.src) > 2.2 && Math.abs(C.lat) > 0.1) {
    // Running with the receiver, he opens on the side the ball comes
    // down on, so that turning to the passer brings it in front of him.
    side = Math.sign(C.lat);
    hold = !C.fresh && C.mode === "go" && (C.left < 0.5 || Math.abs(C.lat) < 0.2);
  }
  if (hold) side = C.side;
  // A hand already on its way up keeps the job.
  if (!C.fresh && C.mode === "go" && style === "swat" && C.one >= 0 && C.hands > 0.05) side = C.one ? -1 : 1;
  C.side = side;
  C.one = style === "swat" ? (side > 0 ? 0 : 1) : -1;
  C.two = C.one < 0 ? 1 : 0;
  const S = C.S;
  C.hop = S.hop ? S.hop * (style === "contest" ? smooth(0.0, 0.5, g.up) : smooth(0.25, 0.65, g.up)) * (C.lane ? 0.5 : 1) : 0;
  // No higher than leaves the ball up over his head.
  if (style === "point" && !C.lane) C.hop = Math.min(C.hop, Math.max(0, (g.up - 0.45) * sizeOf(m.sk).arm + (g.lifts ? 0.1 : 0)));
  if (C.hop < 0.04 || C.past > 0.5) C.hop = 0;
  if (C.hop && f.T < 0.45) C.hop = 0;
  C.trunk.leg = side > 0 ? 1 : 0;
  // The man he has to keep off the ball.
  C.foeSide = 0;
  const foe = C.def ? f.rec : f.foe;
  if (foe && (style === "contest" || style === "swat" || C.def)) {
    C.other = foe.p.id;
    C.foeSide = Math.sign(wrap(Math.atan2(foe.y - C.pred.y, foe.x - C.pred.x) - C.line)) || 1;
  } else C.other = "";
  // Each catch keeps its own time.
  const vary = 0.9 + 0.2 * f.dice2;
  C.lead = (C.def ? (C.lane ? 0.3 : Math.min(S.lead, 0.33)) : S.lead) * vary;
  C.secure = S.secure * (1.1 - 0.2 * f.dice2);
  C.keep = Math.max(S.keep, C.secure);
  if (C.duel && C.duel.on && !C.def) recPicked(C, C.duel);
}

// Hit `at` seconds into securing it, he clamps it in and keeps both hands on.
function coverUp(C, at) { C.cover = 1; C.coverAt = Math.max(0, at); C.keep = Math.max(C.keep, 0.42); }

// Seconds into the draw-in. Under a hit the rest of it is hurried from
// where it had got to, ending by 0.29 s or 0.14 s after the hit.
function drawnIn(C, t) {
  const S = C.secure, a = C.coverAt;
  if (!C.cover || S <= 0.29 || t <= a || a >= S) return t;
  const b = Math.min(S, Math.max(0.29, a + 0.14));
  return t < b ? a + ((t - a) * (S - a)) / (b - a) : S + (t - b);
}

// What the simulation made of the catch, once it has.
function settleOn(C, m, F, f) {
  C.told = C.def ? "" : f.told;
  const S = C.keepS;
  C.secure = S.secure * (1.1 - 0.2 * f.dice2);
  C.keep = S.keep;
  if (C.told === "contested" || C.def) { C.secure = Math.min(C.secure, 0.29); C.keep = Math.max(C.keep, 0.42); }
  else if (C.told === "gather") C.secure *= 0.92;
  else if (C.told === "adjust") C.secure *= 1.08;
  if (C.screen) { C.secure *= 0.9; C.keep = Math.min(C.keep, Math.max(0.28, C.secure)); }
  if (f.toe && !C.def) { C.secure = Math.min(C.secure, 0.28); C.keep = 0.42; }
  C.keep = Math.max(C.keep, C.secure * 0.9);
}

// ---------------------------------------------------------------- intent
export function start(C, m, f) {
  resetCatcher(C);
  resetFollow(C);
  C.mode = "go"; C.key = f.key; C.of = f.of; C.face = m.intent.face; C.chases = false; C.mx = C.mz = 0; C.mset = false; C.dodge = [0, 0, 0]; C.pull = C.quick = 0; C.aimT = C.aimH = 0; C.keepS = C.S;
  C.span = clamp(f.T, 0.18, 1);
  setMeet(C, f.meet, f.vel, f.meetT);
}
export function startLane(C, m, f, at, vel, t) {
  start(C, m, f);
  C.lane = true; C.span = clamp(t - f.now, 0.18, 1);
  setMeet(C, at, vel, t);
}
export function aimLane(C, at, vel, t, k) {
  for (let i = 0; i < 3; i++) { C.meet[i] += (at[i] - C.meet[i]) * k; C.vel[i] = vel[i]; }
  C.meetT += (t - C.meetT) * k;
}
function setMeet(C, at, vel, t) {
  for (let i = 0; i < 3; i++) { C.meet[i] = at[i]; C.vel[i] = vel[i]; }
  C.meetT = t;
}

// Seconds before arrival each part begins, squeezed into short flights.
const lead = (C, s) => (C.span >= 0.75 ? s : s * Math.max(0.3, C.span / 0.75));
// The hands' own lead is short already and gives up less.
const handsLead = (C) => Math.min(C.lead, Math.max(0.12, C.span * 0.8));

export function stepCatcher(C, m, F, f, dt, cut) {
  if (C.mode === "go") {
    if (f.air && !(C.lane && f.now > C.meetT + 0.06)) going(C, m, F, f, dt, cut);
    else ended(C, m, F, f, dt);
  } else if (C.mode) after(C, m, F, f, dt);
  if (C.mode) { stepApart(C, m, F, f, dt, cut); apply(C, m); }
}

function going(C, m, F, f, dt, cut) {
  const I = m.intent, z = sizeOf(m.sk), k = m.frame.k;
  if (!C.lane) setMeet(C, f.meet, f.vel, f.meetT);
  C.left = Math.max(0, (C.lane ? C.meetT : f.T) - f.now);
  C.ix = I.x; C.iy = I.y;
  predict(C, m, F, f);
  const J = f.duel && f.duel.live && !C.def ? joinRec(C, m, F, f) : null;
  if (J) {
    const fresh = J.fresh;
    recGoing(C, J, m, f, dt, cut);
    if (fresh && C.locked && C.hands < 0.1 && C.left > 0.25) C.locked = false;
  }
  if (!C.locked) {
    read(C, m, F, f);
    pick(C, m, F, f);
    // Settled once the hands are on their way.
    if (C.left < (C.def ? 0.36 : 0.46) || C.hands > (C.def ? 0.2 : 0.1)) C.locked = true;
  } else {
    const o = C.pred;
    C.far = Math.hypot(C.meet[0] - o.x, C.meet[1] - o.y);
    if (C.screen) {
      const sp = Math.hypot(o.vx, o.vy);
      if (sp > 1.5) C.line = wrap(C.line + clamp(wrap(Math.atan2(o.vy, o.vx) - C.line), -3 * dt, 3 * dt));
    } else if (!C.def) {
      // Follow his line as it bends, without swinging round.
      const sp = Math.hypot(o.vx, o.vy), run = I.speed > 2.5 ? Math.atan2(I.vy, I.vx) : C.line;
      const goal = run + wrap(C.src - run) * clamp((5.5 - Math.max(sp, I.speed * 0.8)) / 2, 0, 1);
      C.line = wrap(C.line + clamp(wrap(goal - C.line), -3 * dt, 3 * dt));
    } else {
      C.line = wrap(C.line + clamp(wrap(I.face - C.line), -4 * dt, 4 * dt));
      // Slowing under the ball, he can still come further round.
      if (C.left > 0.32) C.g.speed = Math.max(Math.hypot(o.vx, o.vy), I.speed * 0.8);
    }
  }
  const S = C.S, left = C.left;
  const snap = cut || C.fresh;

  // Facing.
  let off = wrap(C.src - C.line);
  // Once settled he keeps coming round the way he began. (A swat's side
  // is only the hand he uses.)
  if (!snap && C.quick < 0.5 && C.locked && Math.abs(C.off) > 1.6 && Math.abs(C.off) < 5.6) off = C.off + wrap(off - C.off);
  else if (off * C.side < (C.beaten && Math.abs(C.lat) > 0.3 ? -1.5 : -2.2) && (C.style !== "swat" || (C.g.true && Math.abs(C.lat) > 0.15))) off += C.side * 2 * Math.PI;
  C.off = off;
  // A ball well off to one side draws the chest round to it.
  const toBall = wrap(Math.atan2(C.meet[1] - C.pred.y, C.meet[0] - C.pred.x) - C.src);
  const pull = clamp(toBall, -1.6, 1.6) * (C.style === "swat" ? 0.8 : 0.5) * smooth(0.3, 1.0, C.far) * (1 - smooth(2.2, 3, Math.abs(toBall)));
  C.pull = snap ? pull : C.pull + clamp((pull - C.pull) * damp(0.1, dt), -2 * dt, 2 * dt);
  let want = (off + C.pull) * (C.screen ? 0.92 : S.open);
  if ((C.beaten && !C.screen) || (C.def && C.g.true && !C.lane)) {
    // He comes round only so far that the ball stays within reach of his
    // chest. Standing between the passer and the spot, he opens part way
    // and takes it beside him.
    const sg = off < 0 ? -1 : 1, w0 = want * sg;
    let to = sg * wrap(off + toBall);
    if (to < -1.2) to += 2 * Math.PI;
    const slack = C.beaten ? 0.8 : 0.45, keep = to + clamp(w0 - to, -slack, slack);
    const adj = (clamp(keep, Math.min(w0, 0.5), Math.max(w0, 2.6)) - w0) * sg * smooth(0.15, 0.4, C.far);
    C.keepTo = snap ? adj : C.keepTo + clamp((adj - C.keepTo) * damp(0.08, dt), -4 * dt, 4 * dt);
    want += C.keepTo;
  }
  // Over the shoulder the chest opens far enough to reach out beside
  // him and no further, so the ball stays ahead of his run.
  if (S === OVER) want = Math.sign(want) * clamp(Math.abs(want), 0.8, 0.98);
  if (J) want += recTurn(C, J, want, dt, snap);
  const sp = C.g.speed;
  // A throw caught almost as it leaves leaves no time to set the body.
  const quick = 1 - smooth(0.2, 0.45, C.span);
  const back = C.style === "back";
  let most = lerp(C.style === "swat" ? 1.4 : 2.9, S.turn * 0.85, smooth(3, 7.5, sp)) * lerp(1, 0.5, quick);
  // Reaching back, the hips stay nearer his line and the back does more.
  let share = S.twist * (back ? 0.75 : 0.55), bend = S.twist;
  if (C.screen) { most = lerp(3.2, 1.15, C.rolls); share = lerp(0.3, 0.75, C.rolls); bend = 1.0; }
  const turn = clamp(want - clamp(want, -share, share), -most, most);
  const twist = clamp(want - turn, -bend, bend);
  // A break still being run keeps his body until the catch needs it.
  let give = 0;
  if (!C.def && !cut) {
    const B = breakNear(m.it.p, F.play.t);
    if (B && B.kind !== "speed" && F.play.t >= (B.covert ? B.t : Number.isFinite(B.brakeT) ? B.brakeT : B.t - 0.3)) give = smooth(0.35, 0.6, left);
  }
  C.yieldTo = snap ? give : toward(C.yieldTo, give, dt / 0.15, dt / 0.2);
  const openW = C.screen ? 1 - smooth(0.1, Math.max(0.3, Math.min(0.8, C.span)), left) : lerp((1 - smooth(lead(C, 0.18), lead(C, C.def ? 0.7 : 0.95), left)) * (1 - 0.7 * C.yieldTo), 1, quick);
  const goal = C.line + turn * openW;
  // Ease onto our heading from the game's.
  const mine = I.face + (C.def ? turn * openW : wrap(goal - I.face) * openW);
  if (snap && cut) C.face = mine;
  else {
    const rate = lerp(C.def ? 9 : 8, 12, quick) * dt;
    C.face = wrap(C.face + clamp(wrap(mine - C.face) * damp(lerp(0.05, 0.03, quick), dt), -rate, rate));
  }
  C.turned = wrap(C.face - I.face);
  C.chest = C.line + turn + twist;
  C.quick = quick;

  // Where to stand so the ball comes down in front of him.
  const A = z.arm * k;
  // A ball that drives on into the hands is met a little further out.
  let ix = S.at[0] * C.side * A, iz = (S.at[2] + (BENDS && !back ? (C.screen ? 0 : 0.1) : 0)) * A;
  if (C.style === "contest") ix = -C.foeSide * S.at[0] * A;
  if (C.past > 0) {
    // For one that gets by him he stands where it is just beyond a
    // full reach, on the side it comes down.
    const to = wrap(C.src + toBall - C.chest), out = 1.8 * A;
    ix = lerp(ix, Math.sin(to) * out, C.past); iz = lerp(iz, Math.max(0.3, Math.cos(to)) * out, C.past);
  }
  const ch = C.chest;
  // The shoulders hang off the root.
  const hf = C.line + turn;
  let gx = C.meet[0] - wx(ch, ix, iz) - wx(hf, C.mx * k, C.mz * k) - C.pred.x, gy = C.meet[1] - wy(ch, ix, iz) - wy(hf, C.mx * k, C.mz * k) - C.pred.y;
  // A ball at the edge of what can be caught takes a longer stride.
  const stretch = C.def ? 0 : smooth(0.8, 1.5, C.far);
  const cap = (C.def ? (C.lane ? 0.5 : 0.4) + 0.5 * f.wide : lerp(0.6 + 0.3 * stretch, 0.45, C.past)) * Math.max(1, k) * (1 - smooth(C.def ? 1.5 : 1.85, C.def ? 2.6 : 2.8, C.far)) * lerp(1, 0.6 + 0.3 * stretch, quick);
  if (BENDS && !C.def && f.rec === m.it) {
    // The drawn ball comes part of the way to where he likes to take it.
    const sc = f.scale, free0 = C.screen ? (1 - smooth(1.8, 2.4, C.far)) * smooth(0.25, 0.45, f.T) : (1 - quick) * (1 - smooth(1.8, 2.4, C.far)) * smooth(0.35, 0.7, f.T);
    const room = (1 - smooth(0.05, 0.4, f.rival)) * free0 * (1 - C.past);
    // A throw with a height of its own is met there, give or take what
    // that kind of catch asks. One of the fixed kind is taken where such
    // a catch is usually made.
    const dz = clamp(heightFor(S, f.z, C.g, f.dice2) - f.z, -0.36, 0.4) * sc;
    const up = C.style === "contest" ? (1 - 0.6 * smooth(0.1, 0.6, f.rival)) * free0 * (1 - C.past) : room;
    const over = S === OVER, n0 = Math.hypot(gx, gy) || 1e-6, take = Math.min(n0 * (back || over ? 0.6 : C.screen ? 0.5 : lerp(0.3, 0.6, stretch)), (over ? 0.4 : C.screen ? 0.32 : 0.28) * sc) / n0;
    C.room = room;
    let bx = -gx * take * room, by = -gy * take * room, bz = dz * up;
    const bl = Math.hypot(bx, by, bz), bm = (over ? 0.5 : 0.4) * sc;
    if (bl > bm) { bx *= bm / bl; by *= bm / bl; bz *= bm / bl; }
    const e = snap && cut ? 1 : damp(0.08, dt) * (1 - 0.8 * smooth(0.25, 0.1, left));
    C.draw[0] += (bx - C.draw[0]) * e; C.draw[1] += (by - C.draw[1]) * e; C.draw[2] += (bz - C.draw[2]) * e;
    gx += C.draw[0]; gy += C.draw[1];
    for (let i = 0; i < 3; i++) C.meet[i] += C.draw[i];
  }
  if (J) { REC.g[0] = gx; REC.g[1] = gy; recMeet(C, J, REC.g); gx = REC.g[0]; gy = REC.g[1]; }
  const n = Math.hypot(gx, gy);
  if (n > cap) { gx *= cap / n; gy *= cap / n; }
  if (!C.def) {
    // At a run he keeps his pace: the ball comes further along his line
    // to him and he shifts less along it.
    const run = smooth(3, 6, I.speed);
    if (run > 0) {
      const ux = I.vx / I.speed, uy = I.vy / I.speed, al = gx * ux + gy * uy;
      const kept = al * lerp(1, al > 0 ? 0.6 : 0.5, run);
      gx += ux * (kept - al); gy += uy * (kept - al);
    }
    stepFeet(C, m, F, f, dt, cut, free(I));
    gx = keepIn(C, m, f, gx);
  }
  if (f.duel && f.duel.live) { REC.g[0] = gx; REC.g[1] = gy; keepStep(C, m, F, f, REC.g, C.pred.x, C.pred.y, left); gx = REC.g[0]; gy = REC.g[1]; }
  C.apart.gx = gx; C.apart.gy = gy;
  const placeW = C.screen ? 1 - smooth(0.08, Math.max(0.3, Math.min(0.8, C.span)), left) : lerp(1 - smooth(lead(C, 0.1), lead(C, C.def ? 0.7 : 1.0), left), 1, quick);
  C.apart.ramp = placeW;
  gx *= placeW; gy *= placeW;
  if (snap && cut) { C.ox = gx; C.oy = gy; }
  else {
    const e = damp(left < 0.25 ? 0.035 : 0.08, dt);
    let mx = (gx - C.ox) * e, my = (gy - C.oy) * e;
    const lim = (2.2 + 0.25 * I.speed + 0.8 * stretch) * dt * lerp(1, 1.4 + 0.5 * stretch, quick), l = Math.hypot(mx, my);
    if (l > lim) { mx *= lim / l; my *= lim / l; }
    C.ox += mx; C.oy += my;
  }

  // Weights.
  const seen = smooth(0.05, 0.3, f.now + (C.span < 0.5 ? 0.3 : 0));
  const eyes = (1 - smooth(lead(C, C.def ? 0.7 : 1.3) * 0.75, lead(C, C.def ? 0.7 : 1.3) + 0.1, left)) * seen;
  const body = (C.screen ? 1 - smooth(0.1, Math.max(0.3, Math.min(0.65, C.span)), left) : 1 - smooth(lead(C, 0.12), lead(C, C.def ? 0.5 : 0.62), left)) * (1 - C.yieldTo);
  // The hands stay in the swing until late, come together at once and
  // go on out to meet the ball as it arrives.
  const L = handsLead(C), u = clamp(1 - left / L, 0, 1);
  // (Eased where they are posed.)
  let hands = clamp((L - left) / clamp(L - 0.07, 0.06, 0.21), 0, 1);
  if (J) hands = recHands(C, J, L, left, hands);
  // No reaching at air.
  const near = C.lane ? 1 - smooth(1.5, 2.2, C.far) : C.def ? 1 - smooth(1.1 + f.wide, 1.7 + f.wide, C.far) : 1 - smooth(2.6, 4, C.far);
  hands *= near;
  C.aims = near * (C.live > 0.5 && free(I) && !C.lane ? 1 : 0);
  const ok = free(I) ? 1 : 0;
  if (cut) { C.eyes = eyes * ok; C.body = body * ok; C.hands = hands * ok; C.live = ok; }
  else {
    const rise = dt / lerp(0.2, 0.13, quick);
    C.live = toward(C.live, ok, dt / 0.15, dt / 0.2);
    C.eyes = toward(C.eyes, eyes, dt / 0.18, dt / 0.3);
    C.body = toward(C.body, body, rise, dt / 0.3);
    C.hands = toward(C.hands, hands, dt / (J ? clamp(left * 0.6, 0.07, 0.14) : Math.min(0.16, 0.6 * L)), dt / 0.25);
  }
  const swat = C.style === "swat";
  const x = clamp(u / (swat ? 0.95 : 0.97), 0, 1);
  C.reach = swat ? smooth(0, 1, x) : 0.5 * smooth(0, 1, x) + 0.5 * x * (1.5 - 0.5 * x);
  if (J) C.reach = recReach(C, J, u, C.reach);
  C.lock = 1 - smooth(lead(C, 0.14), lead(C, 0.42), left);
  if (J) C.lock = Math.max(C.lock, J.w * (1 - smooth(0.15, 0.4, left)));
  if (quick > 0) C.lock = lerp(C.lock, 1, quick);
  C.twist = snap && cut ? twist : C.twist + (twist - C.twist) * damp(0.06, dt);
  C.fresh = false;
}

// The flight is over for him.
function ended(C, m, F, f, dt) {
  const I = m.intent;
  C.t = 0; C.left = 0; C.face0 = C.face; C.aim = null; C.aims = 0;
  const J = C.def ? null : partOf(C) || (f.duel && f.duel.live ? joinRec(C, m, F, f) : null);
  if (!f.air && f.taker === m.id && I.ball.held) {
    C.mode = "held"; C.past = 0;
    for (let i = 0; i < 3; i++) { C.meet[i] = f.meet[i] + (f.whole ? C.draw[i] : 0); C.vel[i] = f.vel[i]; }
    C.set = false; C.stays = C.def;
    C.keepS = C.style === "swat" ? STYLES.contest : C.S;
    settleOn(C, m, F, f);
    if (J) recEnded(C, J, m, F, f);
    C.two0 = C.two; C.hands0 = C.hands * C.live;
    if (!C.def && free(I) && !C.screen) easeTurn(C, I, dt);
    return;
  }
  C.mode = "miss"; C.set = false;
  // It came loose where it was drawn, bent in to his hands.
  if (J) recEnded(C, J, m, F, f);
  if (BENDS && !C.lane && !f.air && !(J && J.w > 0)) for (let i = 0; i < 3; i++) f.meet[i] += C.draw[i];
  C.miss = f.air ? "past" : f.taker ? "taken" : f.touched ? "off" : "past";
  if (C.hands * C.live < 0.05) C.mode = "out";
  C.hands0 = C.hands;
  C.follow.missed = true; missDt(C, F, dt);
  // Which way round he goes after it, settled once.
  if (follows(C, f)) beginFollow(C, m, F, f);
  if (!f.air && free(I) && beginDive(C, m, F, f, 0)) C.mode = "miss";
}

// The game may whip him round the moment he has it; take that over a
// few frames.
function easeTurn(C, I, dt) {
  const d = wrap(I.face + C.turned - C.face), most = lerp(6, 20, smooth(0.03, 0.3, C.t)) * dt;
  const lim = Math.max(1.1, Math.abs(C.turned));
  C.turned = clamp(C.turned - (d - clamp(d, -most, most)), -lim, lim);
}

function after(C, m, F, f, dt) {
  const I = m.intent, s = F.play;
  dt = missDt(C, F, dt);
  C.t += dt;
  const t = C.t, ok = free(I) ? 1 : 0;
  C.live = toward(C.live, ok, dt / 0.15, dt / 0.2);
  let eyes = 0, body = 0, hands = 0, hold = 0;
  if (C.mode === "held") {
    if (!I.ball.held) { C.mode = "out"; }
    if (t < 0.2 && !C.def && !C.cover && tackleAt(s)) coverUp(C, t - dt);
    const end = C.keep + TUCK;
    hands = t < end ? 1 : 0;
    body = 1 - smooth(C.keep * 0.8, end + 0.14, t);
    eyes = 1 - smooth(0.08, 0.3, t);
    hold = 1 - smooth(C.def ? 0.08 : 0.04, C.def ? 0.45 : 0.3, t);
    C.hands = hands; C.body = Math.min(C.body, body); C.eyes = Math.min(C.eyes, eyes);
    if (t >= end && C.mode === "held") C.mode = "out";
  } else if (C.mode === "miss") {
    const len = missLen(C), tail = follows(C, f) ? (C.def ? 0.4 : 0.6) : 0.35;
    hands = C.hands0 * (1 - smooth(len * 0.45, len, t));
    body = 1 - smooth(len * 0.4 + tail * 0.4, len + tail - 0.1, t);
    eyes = 1 - smooth(len * 0.7 + tail * 0.6, len + tail, t);
    hold = 1 - smooth(len * 0.3, len, t);
    C.hands = Math.min(C.hands, hands); C.body = Math.min(C.body, body); C.eyes = Math.min(C.eyes, eyes);
    if (t > len + tail) C.mode = "out";
  } else {
    C.hands = toward(C.hands, 0, 0, dt / 0.2); C.body = toward(C.body, 0, 0, dt / 0.25); C.eyes = toward(C.eyes, 0, 0, dt / 0.3);
  }
  // A defender who took it as the whistle went stays turned that way.
  if (C.stays) {
    if (!I.ball.held || I.down) C.stays = false;
    else if (s.phase === "dead") C.stays = I.speed < 3.5 && (I.legs || STAYS.has(I.kind) || t < 0.4);
    else if (t > 0.35) C.stays = false;
    if (C.stays) hold = 1;
  }
  if (!C.def) stepFeet(C, m, F, f, dt, false, !!ok);
  // Let the heading go back to the game's.
  if (C.dive.on) stepDive(C, m, I, dt, !!ok);
  else if (!C.def && (C.mode === "held" || C.shed)) {
    // A receiver who has it goes with the game's turn upfield and sheds
    // only the turn he added.
    C.shed = true;
    if (!(ok && (C.screen ? rollOut(C, I, dt) : pivot(C, I, dt)))) {
      const a = Math.abs(C.turned), shed = Math.min(a, (1 + 3.5 * a) * dt * smooth(0.06, 0.3, t) * (ok ? 1 : 2));
      C.turned -= Math.sign(C.turned) * shed;
      if (t < 0.35 && ok) easeTurn(C, I, dt);
      C.face = wrap(I.face + C.turned);
    }
  } else if (C.mode === "miss" && follows(C, f) && ok) {
    // He comes round after the ball that got away, as far as his stride
    // allows, and only then back to the game's heading.
    turnAfter(C, m, F, f, dt, missLen(C));
  } else {
    if (hold < 1) {
      const d = homeLeft(C, I), rate = (C.mode === "held" ? 6 : 4.5) * dt * (1 - hold);
      C.face = wrap(C.face + clamp(d * damp(0.1, dt) * (1 - hold) + Math.sign(d) * Math.min(Math.abs(d), 0.5 * dt), -rate, rate));
    }
    C.turned = wrap(C.face - I.face);
  }
  const n = driftBack(C, I, t, ok, dt);
  if (C.mode === "out" && !C.stays && !C.dive.on && !feetOn(C.feet) && Math.abs(C.turned) < 0.01 && n < 0.01 && !apartOn(C.apart) && !C.hands && !C.body && !C.eyes) resetCatcher(C);
}

// He drifts back onto his spot as he runs. Returns how far off it he was.
function driftBack(C, I, t, ok, dt) {
  const n = Math.hypot(C.ox, C.oy);
  const shed = n > 0 ? shedRate(C) : 0;
  if (n > 0 && (t > 0.12 || shed > 0)) {
    const pace = C.stays ? 0 : ((0.25 + 0.18 * I.speed) * smooth(0.12, 0.4, t) * (ok ? 1 : 2.5) + 0.6 * shed * smooth(0, 0.2, t)) * dt;
    const k = Math.max(0, n - pace) / n;
    const run = C.shed && ok && !shed ? smooth(2.5, 5, I.speed) : 0;
    if (run > 0) {
      // What lies along his run is given back slowly, so he neither
      // checks up nor surges out of the catch.
      const ux = I.vx / I.speed, uy = I.vy / I.speed, al = C.ox * ux + C.oy * uy;
      const cx = C.ox - al * ux, cy = C.oy - al * uy, cn = Math.hypot(cx, cy);
      const ck = cn > 1e-6 ? Math.max(0, cn - pace) / cn : 0;
      const give = Math.min(Math.abs(al), (0.2 + 0.05 * I.speed + 0.8 * smooth(0.9, 1.8, t)) * smooth(0.15, 0.5, t) * dt);
      const na = al - Math.sign(al) * give;
      C.ox = lerp(C.ox * k, cx * ck + ux * na, run); C.oy = lerp(C.oy * k, cy * ck + uy * na, run);
    } else { C.ox *= k; C.oy *= k; }
  }
  return n;
}

// A defender who took the ball in a contest (contest-move.js).
export function takeHeld(C, m, F, f, at) {
  C.mode = "held"; C.past = 0; C.t = 0; C.left = 0; C.face0 = C.face; C.aim = null; C.aims = 0;
  for (let i = 0; i < 3; i++) { C.meet[i] = at[i]; C.vel[i] = f.vel[i]; }
  C.set = false; C.stays = C.def;
  settleOn(C, m, F, f);
  C.two0 = C.two; C.hands0 = C.hands * C.live;
}

export function apply(C, m) {
  const I = m.intent;
  I.x += C.ox + C.apart.x; I.y += C.oy + C.apart.y;
  if (C.turned) I.face = wrap(I.face + C.turned);
  const down = C.dive.on ? Math.max(C.dive.w, 0.02) : 0, steps = feetOn(C.feet) ? C.feet.w : 0;
  C.w = Math.max(Math.max(C.hands, C.body * 0.5) * C.live, down, steps * 0.5);
  const busy = C.mode === "go" ? C.hands > 0.01 || C.body > 0.3 || steps > 0.05 : C.mode === "held" || (C.mode === "miss" && C.hands > 0.05) || down > 0 || steps > 0.05;
  if (free(I)) {
    if (I.why === "catch" || (busy && !C.def)) { I.why = "catch"; }
    if (I.over === "upper" || I.over === "right") I.over = "";
    I.legs = true; I.source = "locomotion";
    I.hands.world = I.hands.pin = 0;
    const c = Math.max(C.body, C.eyes) * C.live;
    I.chest *= 1 - c; I.look *= 1 - c; I.bow *= 1 - C.body * C.live;
    if (down > 0) {
      // On the turf, though still posed over locomotion.
      I.down = C.t > 0.2 && C.t < 1.72 && !C.dive.quit;
      I.chest = I.look = I.bow = 0;
    }
  }
  if (C.mode === "held" && I.ball.on) { I.ball.style = "tuck"; I.ball.both = 0; }
}

// A cut into the moments after the catch.
export function resume(C, m, F, f) {
  const I = m.intent, s = F.play;
  start(C, m, f);
  if (!C.def && !f.seen && f.rec === m.it && f.id === m.id && ranInto(s, m.it.p, C.pred)) return recall(C, m, F, f);
  C.left = 0;
  const o = C.pred, cf = s.catchFrom;
  o.x = I.x; o.y = I.y; o.vx = I.vx; o.vy = I.vy; o.face = I.face;
  read(C, m, F, f);
  if (cf && cf.id === m.id && s.catchPoint) {
    const dx = s.catchPoint.x - cf.x, dy = s.catchPoint.y - cf.y;
    C.g.lead = dx * Math.cos(C.line) + dy * Math.sin(C.line);
  }
  C.g.foe = 99;
  for (const it of F.items) if (it.p.side === "D" && !it.p.rush) C.g.foe = Math.min(C.g.foe, Math.hypot(it.x - f.meet[0], it.y - f.meet[1]) - f.since * 4 - f.wide);
  pick(C, m, F, f);
  C.locked = true; C.fresh = false; C.rebuilt = true;
  C.mode = "held"; C.t = f.since; C.hands = 1; C.hands0 = 1; C.two0 = 1; C.one = -1; C.two = 1;
  C.keepS = C.style === "swat" ? STYLES.contest : C.S;
  settleOn(C, m, F, f);
  if (!C.def && f.duel && f.duel.live && joinRec(C, m, F, f)) recEnded(C, C.duel, m, F, f);
  // Taken without having gone for it, his hands still meet it there.
  if (f.seen) { C.rebuilt = false; C.hands0 = 0.3; C.body = 0; C.eyes = 0; }
  const off = wrap(C.src - C.line) * C.S.open;
  C.twist = C.aimT = clamp(off, -C.S.twist, C.S.twist); C.aimP = C.S.pitch;
  if (C.rebuilt) {
    C.body = 1 - smooth(C.keep * 0.8, C.keep + TUCK + 0.14, C.t);
    C.eyes = 1 - smooth(0.08, 0.3, C.t);
  }
  C.reach = C.lock = 1; C.set = false; C.live = free(I) ? 1 : 0;
  if (C.t >= C.keep + TUCK) { resetCatcher(C); return false; }
  if (!C.def) {
    // The feet he would have had, chosen as before the catch.
    C.mode = "go"; C.left = 0.4;
    stepFeet(C, m, F, f, 0, true, free(I));
    C.mode = "held"; C.left = 0;
    stepFeet(C, m, F, f, 0, true, free(I));
  }
  apply(C, m);
  return true;
}

// The same from how he ran into the catch: settled as it would have been
// then, and carried on to now.
function recall(C, m, F, f) {
  const I = m.intent, s = F.play, o = C.pred, ci = s.catchInfo, since = f.since;
  const x = I.x, y = I.y, vx = I.vx, vy = I.vy, speed = I.speed, face = I.face, now = f.now;
  const sp = Math.hypot(o.vx, o.vy), run = sp > 0.5 ? Math.atan2(o.vy, o.vx) : face;
  const keep = keptThrough(s, o.x, o.y, o.vx, o.vy, f.tx, f.ty), on = DT * keep;
  o.x += o.vx * on; o.y += o.vy * on; o.face = run;
  // Only a defender in view counts.
  let foe = null, fd = 99;
  const named = ci && ci.def && typeof ci.dd === "number" && ci.dd === ci.dd ? ci.def.id || ci.def : "";
  if (named) { foe = itemOf(F, named); if (foe) fd = ci.dd; }
  else if (!(ci && ci.dd === Infinity)) for (const it of F.items) {
    if (it.p.side !== "D" || (it.p.rush && it.p.rush.phase !== "dropped")) continue;
    const d = Math.hypot(it.x - f.tx, it.y - f.ty);
    if (d < fd) { fd = d; foe = it; }
  }
  const k = f.scale, his = fd / k;
  f.foe = foe; f.foeD = fd; f.rival = BENDS && his < 1.4 ? rivalShare(Math.hypot(o.x - f.tx, o.y - f.ty) / k, his) : 0;
  I.x = o.x; I.y = o.y; I.vx = o.vx; I.vy = o.vy; I.speed = sp;
  I.face = run + wrap(Math.atan2(f.fy - f.ty, f.fx - f.tx) - run) * clamp((5.5 - sp) / 2, 0, 1);
  f.now = f.T; C.recall = true;
  going(C, m, F, f, 0, true);
  C.recall = false; f.now = now; f.foe = null; f.foeD = 99; f.rival = 0;
  I.x = x; I.y = y; I.vx = vx; I.vy = vy; I.speed = speed; I.face = face;
  C.rebuilt = true; C.aims = 0;
  C.mode = "held"; C.t = since; C.hands = 1; C.hands0 = 1; C.two0 = 1; C.one = -1; C.two = 1;
  C.keepS = C.S; C.face0 = C.face;
  settleOn(C, m, F, f);
  if (partOf(C)) recEnded(C, C.duel, m, F, f);
  const T = tackleAt(s);
  if (T && T.t0 - s.catchFrom.t < 0.2) coverUp(C, T.t0 - s.catchFrom.t);
  if (since >= C.keep + TUCK) { resetCatcher(C); return false; }
  C.aimT = C.twist; C.aimP = C.S.pitch; C.aimR = (C.style === "contest" ? -C.foeSide : C.side) * C.S.roll;
  C.body = 1 - smooth(C.keep * 0.8, C.keep + TUCK + 0.14, since);
  C.eyes = 1 - smooth(0.08, 0.3, since);
  C.reach = C.lock = 1; C.set = false; C.live = free(I) ? 1 : 0;
  // The heading and the step he took are given back as they would be.
  const ok = C.live, n = Math.ceil(since * 30 - 1e-6), h = n ? since / n : 0;
  C.shed = true; C.feet.held = true;
  C.turned = wrap(C.face - face);
  for (let i = 1; i <= n; i++) {
    const t = (C.t = i * h);
    if (!(ok && (C.screen ? rollOut(C, I, h) : pivot(C, I, h)))) {
      const a = Math.abs(C.turned);
      C.turned -= Math.sign(C.turned) * Math.min(a, (1 + 3.5 * a) * h * smooth(0.06, 0.3, t) * (ok ? 1 : 2));
      C.face = wrap(face + C.turned);
    }
    driftBack(C, I, t, ok, h);
  }
  C.t = since;
  // (The pivot finds its way afresh from here.)
  C.feet.going = false;
  stepFeet(C, m, F, f, 0, true, !!ok);
  apply(C, m);
  return true;
}

// A cut into a dive after a missed pass.
export function resumeMiss(C, m, F, f) {
  const I = m.intent;
  start(C, m, f);
  C.left = 0; C.t = f.since; C.locked = true; C.fresh = false; C.feet.chosen = true;
  if (!free(I) || !beginDive(C, m, F, f, f.since)) { resetCatcher(C); return false; }
  C.miss = f.touched ? "off" : "past"; C.hands0 = 0; C.face0 = C.face = C.dive.dir;
  C.mode = C.t > missLen(C) + 0.6 ? "out" : "miss";
  C.follow.missed = true; missDt(C, F, 0);
  beginFollow(C, m, F, f);
  stepDive(C, m, I, 0, true);
  apply(C, m);
  return true;
}

// ---------------------------------------------------------------- trunk
const level = (fk) => qa(UP, chestYaw(fk));
const hopAt = (hop, half, u) => { const x = (u + 0.02) / half; return Math.abs(x) < 1 ? hop * (1 - x * x) : 0; };
// The meeting point moved back by what he has still to cover, so that it
// sits from him now as it will when he takes it.
function ahead(C) {
  if (C.mode !== "go") return C.meet;
  return [C.meet[0] - (C.pred.x - C.ix), C.meet[1] - (C.pred.y - C.iy), C.meet[2]];
}

export function poseTrunk(C, m, F, f, dt) {
  if (C.follow.missed) dt = C.follow.dt;
  const { sk, base, fk } = m, z = sizeOf(sk), S = C.S, o = C.trunk, live = C.live;
  const w = C.body * live, cut = m.cut;
  const ball = toLocal(m.frame, C.meet);
  const W = C.feet, fw = feetOn(W) ? W.w : 0;
  if (fw > 0) layFeet(C, m, dt);
  if (C.dive.on && C.dive.w >= 1) { C.posed = C.looked = false; C.bend.b[0] = C.bend.b[1] = null; layDive(C, m, f, dt); return; }
  if (w > 1e-3) {
    const mid = midOf(fk), hip = hipYaw(fk);
    let twist = C.twist, pitch = S.pitch, roll = S.roll * C.side, lift = 0, knee = 0, sy = 0, sx = 0, sz = 0, hips = 0;
    const K = C.mode === "held" ? C.keepS : S;
    // Where the shoulders hang from the root, in the hips' frame.
    const hm = qv(qa(UP, -hip), mid), km = m.cut || !C.mset ? 1 : damp(0.15, dt);
    C.mx += (clamp(hm[0], -0.3, 0.3) - C.mx) * km; C.mz += (clamp(hm[2], -0.3, 0.4) - C.mz) * km; C.mset = true;
    // The chest follows the heading asked for, whatever the hips lag.
    // What the back cannot take, the hips do.
    let want = C.twist;
    if (C.mode === "go") {
      let g = wrap(C.chest - m.frame.face - hip);
      // With the ball behind him the chest goes round the way the body
      // turns, and stays that way.
      // Under way, it holds to that side a while longer.
      if (Math.abs(g) > 2.2 || (!cut && C.posed && C.locked && C.body > 0.3 && C.quick < 0.5 && g * C.way < -1.4)) {
        if (!C.way) C.way = C.quick > 0.5 || C.style === "swat" ? Math.sign(wrap(C.chest - m.frame.face)) || C.side : C.side;
        if (g * C.way < 0) g += C.way * 2 * Math.PI;
      } else C.way = Math.sign(g);
      g = lerp(twist, g, 0.85);
      const hm2 = C.screen ? 0.3 : C.style === "back" ? 0.35 : 0.5 * lerp(1, 0.5, C.quick), tm = C.screen ? 1.0 : S.twist * lerp(1, 0.9, C.quick);
      hips = clamp(g - clamp(g, -tm, tm), -hm2, hm2) * (1 - fw);
      want = clamp(g - hips, -tm, tm);
      twist = want;
    }
    // Seconds from the moment of the catch.
    const u = C.mode === "go" ? -C.left : C.t;
    C.rise = 0;
    if (C.hop > 0) {
      const half = Math.sqrt((2 * C.hop) / 10.7) + 0.04;
      lift = hopAt(C.hop, half, u);
      // What is left to climb before he takes it.
      if (C.mode === "go") C.rise = (hopAt(C.hop, half, 0) - lift) * w;
      knee = smooth(-half - 0.1, -half * 0.1, u) * (1 - smooth(half * 0.2, half + 0.12, u)) * smooth(0.03, 0.1, C.hop);
      // Gather before and give on landing.
      sy -= 0.06 * Math.exp(-(((u + half + 0.08) / 0.08) ** 2)) + 0.07 * Math.exp(-(((u - half - 0.08) / 0.09) ** 2));
    }
    if (C.mode === "go" || (C.mode === "held" && !C.set && !C.rebuilt && !C.posed)) {
      // Stand so the ball sits where this catch wants it.
      const wantMid = ball[1] - S.at[1] * z.arm - C.hop;
      const pel = fk.gp[4];
      const under = C.style === "low" || C.style === "scoop";
      const tall = Math.min(Math.max(0, z.pelvis - pel), (under ? 0.14 : 0.12) * z.leg) * (1 - 0.75 * fw);
      // Nobody crouches to take a ball up high: one that comes in lower
      // than this catch would like is met standing tall.
      let sink0 = (S.sink ?? 0.16) * z.leg;
      if (C.style === "contest") sink0 *= 1 - smooth(-0.1, 0.25, C.g.up);
      let dy = clamp(wantMid - mid[1], -sink0, tall) * (1 - C.quick);
      // A scoop of a ball that is not truly low stays more upright. He
      // sinks under it early and comes up through it.
      if (C.style === "scoop") pitch = lerp(S.pitch, 0.12, smooth(0.05, 0.4, wantMid - mid[1]));
      if (under) {
        const sink = (1 - C.lock) * (C.style === "scoop" ? 1 : 0.5);
        dy -= 0.1 * z.leg * sink; pitch += 0.25 * sink;
      }
      // Lean after what is left out of place.
      const ch = qa(UP, hip + hips + twist), r = qv(qi(ch), sub(toLocal(m.frame, ahead(C)), mid));
      const ix = (C.style === "contest" ? -C.foeSide : C.side) * S.at[0] * z.arm, iz = S.at[2] * z.arm;
      const ex = r[0] - ix, ez = r[2] - iz, near = (C.lock * 0.75 + 0.25 * C.reach) * (1 - 0.6 * C.quick);
      const far = C.def ? 0 : smooth(0.9, 1.6, C.far), room = 0.12 + 0.08 * far;
      // (For one that gets by him the arms do most of the reaching.)
      const lean = near * (1 - 0.55 * C.past);
      const lx = clamp(ex, -0.6, 0.6) * lean, lz = clamp(ez, -0.6, 0.6) * lean;
      pitch += clamp(lz * 0.8, -0.25, 0.4 + 0.1 * far);
      if (C.style === "contest") roll = -C.foeSide * S.roll;
      roll += clamp(lx * 0.7, -0.3, 0.3);
      const sh = qv(ch, [clamp(lx * 0.4, -room, room), 0, clamp(lz * 0.4, -room, room)]);
      sx = sh[0]; sz = sh[2]; sy += dy;
      // Giving way to the other man, he leans less into him.
      const Ap = C.apart;
      if (Ap.on > 0.01 && !trims(f)) {
        const c = Math.cos(m.frame.face), sn = Math.sin(m.frame.face), g = Ap.on * smooth(0.3, 0.85, Ap.give);
        const ax = -Ap.ax * sn + Ap.ay * c, az = Ap.ax * c + Ap.ay * sn, into = Math.min(0, sx * ax + sz * az);
        sx -= ax * into * g; sz -= az * into * g;
        const fc = Math.cos(hip + hips + twist), fs = Math.sin(hip + hips + twist);
        const fz = ax * fs + az * fc, fx = ax * fc - az * fs;
        if (pitch > 0 && fz < 0) pitch *= 1 + 0.8 * g * fz;
        if (roll * fx < 0) roll *= 1 - 0.8 * g * Math.abs(fx);
      }
      C.aimY = sy; C.aimX = sx; C.aimZ = sz; C.aimP = pitch; C.aimR = roll; C.aimT = twist; C.aimH = hips;
    } else {
      sy += C.aimY * (1 - smooth(0.03, 0.4, u)); sx = C.aimX * (1 - smooth(0.03, 0.35, u)); sz = C.aimZ * (1 - smooth(0.03, 0.35, u));
      pitch = lerp(C.aimP, S.pitch, smooth(0.03, 0.35, u)); roll = lerp(C.aimR, 0, smooth(0.03, 0.35, u));
      twist = C.aimT; hips = C.aimH * (1 - smooth(0.08, 0.45, u));
      if (C.mode === "held") {
        // Fold over it as it comes in.
        const fold = Math.sin(Math.PI * clamp(u / (C.keep + TUCK), 0, 1)), deep = K.fold || 0.1;
        if (C.screen) pitch = lerp(pitch, 0.16, smooth(0.05, 0.35, u)) + 0.6 * deep * fold;
        else pitch = lerp(pitch, 0.26, smooth(0.05, 0.35, u)) + deep * fold;
        sy -= (K.dip ? 0.3 * deep : C.style === "contest" ? 0.06 : 0.025) * fold;
        if (C.style === "back") {
          // Held out a moment, then dragged back across.
          roll = C.aimR * (1 - smooth(0.08, C.keep + 0.1, u)) - 0.08 * C.side * smooth(0.15, 0.3, u) * (1 - smooth(0.3, 0.5, u));
          twist *= 1 - smooth(0.1, C.keep + 0.2, u);
        } else if (C.screen) twist *= 1 - smooth(0.03, 0.32, u);
        else twist *= 1 - smooth(0.06, C.keep + 0.2, u);
        if (C.style === "contest") twist += -C.foeSide * 0.4 * fold;
      } else if (C.mode === "miss") {
        const k = Math.sin(Math.PI * clamp(u / 0.6, 0, 1));
        if (C.miss === "off") { pitch += 0.3 * k; sy -= 0.08 * k; }
        else if (C.miss === "past") { pitch += 0.15 * k; roll += 0.1 * C.side * k; }
        twist *= 1 - smooth(0.2, 0.6, u);
        if (C.round) {
          // The chest comes round after it.
          const ch = toLocal(m.frame, f.rest);
          let g = wrap(Math.atan2(ch[0] - mid[0], ch[2] - mid[2]) - hip);
          if (g * C.round < -1.6) g += C.round * 2 * Math.PI;
          twist = lerp(C.aimT, clamp(g * 0.8, -0.8, 0.8), smooth(0.05, 0.35, u));
          if (C.miss === "off") pitch += 0.15 * smooth(0.3, 0.7, u);
        }
      }
    }
    if (C.duel && C.duel.on && !C.def) {
      const T = REC.trunk;
      T.twist = twist; T.hips = hips; T.pitch = pitch; T.roll = roll; T.sx = sx; T.sy = sy; T.sz = sz;
      recTrunk(C, C.duel, m, hip, T);
      twist = T.twist; pitch = T.pitch; roll = T.roll; sx = T.sx; sy = T.sy; sz = T.sz;
    }
    if (fw > 0) {
      // The lean his feet call for.
      pitch += W.lean * fw; roll += W.roll * fw; hips *= 1 - fw;
      if (W.kind === "plant") { sx *= 1 - 0.5 * fw; sz *= 1 - 0.5 * fw; }
    }
    const e = cut || !C.posed ? 1 : damp(0.05, dt), et = cut || !C.posed ? 1 : damp(lerp(0.07, 0.035, C.quick), dt);
    const tr = et === 1 ? 9 : C.mode === "miss" ? 5 * dt : lerp(7, 14, C.quick) * dt;
    o.twist += clamp((twist - o.twist) * et, -tr, tr); o.hips += (hips - o.hips) * et;
    o.pitch += (clamp(pitch, -0.25, 0.75) - o.pitch) * e;
    o.roll += (roll - o.roll) * e;
    o.shift[0] += (sx - o.shift[0]) * e; o.shift[1] += (sy - o.shift[1]) * e; o.shift[2] += (sz - o.shift[2]) * e;
    o.lift = lift; o.knee = knee; o.w = w;
    C.posed = true;
    if (f.duel && f.duel.live) layClear(C, m, F, f, o, dt); else layTrunk(sk, base, fk, o);
  } else C.posed = false;

  const ew = C.eyes * live;
  if (ew > 1e-3) {
    let tgt;
    if (C.mode === "go") {
      // Track the ball, settling on where it will be met.
      tgt = mix(toLocal(m.frame, f.at), ball, smooth(0.25, 0.05, C.left));
    } else if (C.mode === "held") tgt = C.set ? C.c : ball;
    else tgt = chase(C, m, F, f) || ball;
    const k = cut || !C.looked ? 1 : damp(0.05, dt);
    if (C.round && f.loose) {
      // Eyes go ahead of the ball to where it will land.
      tgt = mix(tgt, toLocal(m.frame, f.rest), 0.5 * smooth(0, 0.2, C.t));
      lookAfter(C, m, tgt, k, dt);
    } else if (C.mode === "go") lookAhead(C, m, tgt, k, dt);
    else lookAt(sk, fk, tgt, C.look, k, C.side);
    C.looked = true;
    layHead(sk, base, fk, C.look, ew);
    fkOf(sk, base, fk);
  } else C.looked = false;

  if (C.mode !== "held" && C.hands * live > 1e-3) poseReach(C, m, F, f, dt, base);
  else if (C.mode !== "held") {
    C.bend.b[0] = C.bend.b[1] = null;
    // Where the hands will be, for the drawn ball to bend toward.
    if (C.mode === "go" && C.aims > 0.5 && C.left < 0.5 && (C.one < 0 || C.past > 0.5)) poseReach(C, m, F, f, dt, base, true);
    else C.aim = null;
  }
  if (C.dive.on) layDive(C, m, f, dt);
}

function chase(C, m, F, f) {
  if (f.air) return toLocal(m.frame, f.at);
  if (f.loose) return toLocal(m.frame, f.fall);
  if (f.taker) {
    const o = F.last(f.taker);
    if (o) return toLocal(m.frame, toWorld(o.frame, P(o.fk, 27)));
  }
  return null;
}

// ---------------------------------------------------------------- hands
// Draws a point (chest frame) within reach of the hands on it.
function fit(sk, c, size, two, one, give = 0, more = 0, room = 0) {
  const z = sizeOf(sk), L = z.arm + 0.02 + more;
  // Hands stay in front of him or out at his side, never behind his back.
  const out = smooth(z.half * 0.8, z.half + 0.25 * z.arm, Math.abs(c[0]));
  c = clearBody(sk, [c[0], c[1], Math.max(c[2], lerp(z.front, -0.2 * z.arm, out))], size, give);
  c[1] = clamp(c[1], -1.25 * z.arm, 1.05 * z.arm);
  if (room) c = offShoulder(z, c, room);
  for (let pass = 0; pass < 3; pass++) for (let i = 0; i < 2; i++) {
    const wt = one < 0 || one === i ? 1 : two;
    if (wt < 0.05) continue;
    const sg = i ? -1 : 1, S = [sg * z.half * 0.85, 0, 0.03], d = sub(c, S), n = len(d), max = L + 0.06 + 0.3 * (1 - wt);
    if (n > max) c = mad(S, d, max / n);
  }
  return room ? offShoulder(z, c, room) : c;
}
// Over the shoulder the arms reach out and up, clear of the helmet.
function reachOut(c, sx, A, k) {
  c[0] = sx * Math.max(sx * c[0], lerp(0, 0.32, k) * A);
  const n = Math.hypot(c[0], c[1], c[2]) || 1e-3, least = lerp(0.6, 1.04, k) * A;
  if (n >= least) return c;
  const g = least / n;
  c[0] *= g; c[1] *= g; c[2] *= g;
  return c;
}
// Nor are they folded up into a shoulder: near the line of the shoulders
// they are held out in front of it.
function offShoulder(z, c, room) {
  const R = room * z.arm, d = Math.hypot(Math.max(0, Math.abs(c[0]) - z.half), c[1]) / (R * 1.25);
  if (d >= 1) return c;
  const least = lerp(-0.25 * z.arm, R, 1 - smooth(0.35, 1, d));
  return c[2] < least ? [c[0], c[1], least] : c;
}

function handFor(C, i) {
  const S = C.S, far = (i === 0) !== (C.side > 0);
  return far && S.far ? S.far : S.hand;
}
const mirror = (v, i) => (i ? [-v[0], v[1], v[2]] : v);
// Between two directions by way of a third, so opposite ones never flip.
const round3 = (a, b, via, t) => norm(bez(a, via, b, t), b);

// Orientation of the hands' layout: the chest's level frame, turned part
// way toward the ball and tipped with its height.
function layout(C, lv, rel, z) {
  const yaw = clamp(Math.atan2(rel[0], Math.max(0.2, rel[2])), -1.2, 1.2) * (C.style === "back" ? 0.85 : 0.6);
  const up = C.style === "high" || C.style === "point" || C.style === "contest" || C.S === OVER;
  return qm(lv, qm(qa(UP, yaw), qa(LEFT, up ? -0.35 * smooth(0, 0.8, rel[1] / z.arm) : 0)));
}

// Both hands round the ball at the chest, as grip.js holds it.
const SECURE = [{ out: [0.73, -0.17, 0.66], along: [-0.56, 0.4, 0.73] }, { out: [-0.87, 0.15, -0.47], along: [-0.16, 0.81, 0.56] }];
const CARRY = { out: [-0.48, -0.49, 0.73], along: [0.44, 0.58, 0.68] };

// hold: { q, k, tuck } once the ball is in his hands.
function arms(C, m, pose, c, mid, lv, w, spread, curl, two, hold = null) {
  const { sk, fk } = m, z = sizeOf(sk), S = C.S;
  const rel = qv(qi(lv), sub(c, mid)), L = layout(C, lv, rel, z);
  for (let i = 0; i < 2; i++) {
    let wt = w * (C.one < 0 || C.one === i ? 1 : two);
    if (hold && !i) wt *= 1 - hold.off;
    if (wt <= 1e-3) { C.bend.b[i] = null; continue; }
    const H = handFor(C, i), sg = i ? -1 : 1;
    let out = norm(qv(L, mirror(H.out, i))), along = norm(qv(L, mirror(H.along, i)));
    let el = norm(qv(lv, mirror(S.elbow, i)));
    // Reaching across, the far elbow drops under the chest.
    const across = smooth(0.1, 0.5, (-sg * rel[0]) / z.arm);
    if (across > 0) el = C.style === "swat" ? round3(el, norm(qv(lv, [sg * 0.1, -0.9, 0.4])), qv(lv, [sg * 0.6, -1.2, 0]), across) : norm(mix(el, qv(lv, [sg * 0.1, -0.9, 0.4]), across));
    if (hold) {
      let G = SECURE[i];
      if (i) G = { out: round3(G.out, CARRY.out, [-1, -0.3, 0.1], hold.tuck), along: norm(mix(G.along, CARRY.along, hold.tuck)) };
      out = round3(out, qv(hold.q, G.out), qv(hold.q, [sg, -0.5, 0.1]), hold.k);
      along = round3(along, qv(hold.q, G.along), qv(hold.q, [-sg * 0.3, 0.6, 0.8]), hold.k);
      el = norm(mix(el, qv(hold.q, [sg * 0.6, -0.8, -0.1]), hold.k), el);
    }
    const h = handOn(sk, i, c, out, along, C.size, spread);
    const sh = P(fk, sk.sides[i].arm.a), n = dist(sh, h.wrist) / z.arm;
    layClav(sk, pose, fk, i, (0.22 + 0.15 * across + (S === OVER ? 0.12 : 0)) * smooth(0.75, 1.05, n) * wt, 0.2 * smooth(0.1, 0.7, rel[1] / z.arm) * wt);
    const via = add(mid, qv(lv, [sg * 0.3 * z.arm, -0.45 * z.arm, 0.5 * z.arm]));
    layArm(sk, pose, fk, i, h.wrist, h.q, el, curl, wt, via, C.bend);
  }
}

// Keeps a defender's hands out of the receiver's trunk.
function avoid(C, m, F, c, dt) {
  if (!C.def || !C.other) return c;
  const o = F.last(C.other);
  let push = [0, 0, 0];
  if (o) {
    const z = sizeOf(o.sk), b = toLocal(m.frame, toWorld(o.frame, midOf(o.fk)));
    const inY = (1 - smooth(b[1] - 0.05, b[1] + 0.15, c[1])) * smooth(b[1] - 0.9, b[1] - 0.7, c[1]);
    const dx = c[0] - b[0], dz = c[2] - b[2], d = Math.hypot(dx, dz), R = z.wide + 0.06;
    if (d < R && inY > 0) {
      // Round the outside, toward his own side.
      const me = midOf(m.fk), ax = me[0] - b[0], az = me[2] - b[2], an = Math.hypot(ax, az) || 1;
      const nx = dx / (d || 1) + (0.8 * ax) / an, nz = dz / (d || 1) + (0.8 * az) / an, nn = Math.hypot(nx, nz) || 1;
      push = mul([b[0] + (nx / nn) * R - c[0], 0, b[2] + (nz / nn) * R - c[2]], inY);
      const l = len(push);
      if (l > 0.3) push = mul(push, 0.3 / l);
    }
  }
  C.dodge = m.cut ? push : mix(C.dodge, push, damp(0.05, dt));
  return add(c, C.dodge);
}

function poseReach(C, m, F, f, dt, pose, only = false) {
  const { sk, fk } = m, z = sizeOf(sk), S = C.S, mid = midOf(fk), lv = level(fk), inv = qi(lv);
  const h = C.hands * C.live, w = 0.6 * smooth(0, 1, h) + 0.4 * h;
  const A = z.arm, sx = C.style === "contest" ? -C.foeSide : C.side;
  let c, spread = 0, curl = -0.15;
  if (C.mode === "go") {
    const raw = qv(inv, sub(toLocal(m.frame, ahead(C)), mid));
    raw[1] -= C.rise;
    // Out of reach of both hands, the near one goes alone.
    if (C.style !== "swat" && (C.left > 0.05 || m.cut)) {
      const far = Math.hypot(raw[0], raw[2]) / A, side = Math.abs(raw[0]) / A;
      // A ball in front of him and near enough to catch gets both.
      const able = C.def ? 0 : (1 - smooth(1.7, 2.1, C.far)) * (1 - C.past);
      const solo = Math.max(0.75 * C.past * smooth(0.9, 1.4, far) * smooth(0.25, 0.7, side), smooth(1.2 + 0.25 * able, 1.55 + 0.3 * able, far) * smooth(0.3 + 0.3 * able, 0.7 + 0.4 * able, side + (1 - able) * Math.max(0, raw[2] - 0.9 * A) / A)
        * (1 - C.quick * (1 - smooth(0.8, 1.2, side))));
      const hand = raw[0] > 0.05 || (raw[0] > -0.05 && C.side > 0) ? 0 : 1;
      if (C.one < 0 && solo > 0.01) C.one = hand;
      else if (C.one >= 0 && C.one !== hand && C.two > 0.85) C.one = hand;
      const two = C.one >= 0 && C.one !== hand ? 1 : 1 - 0.85 * solo;
      C.two = m.cut ? two : toward(C.two, two, dt * 6, C.left > 0.12 ? dt * 4 : 0);
      if (C.two >= 1 && solo <= 0.01) C.one = -1;
    }
    const ideal = [S.at[0] * sx * A, clamp(raw[1], -1.1 * A, 0.95 * A), S.at[2] * A];
    const duel = C.duel && C.duel.on ? C.duel.w : 0;
    // A shared ball is met a little nearer the chest.
    const room = C.quick > 0.5 ? 0 : ROOM * (1 - 0.2 * duel);
    // Over the shoulder, where the drawn ball follows the hands, they hold
    // nearer the spot beside the helmet.
    const over = S === OVER, follow = over && !C.beaten ? 0.6 - 0.4 * C.room : 0.6;
    // (A defender stretches a little further for a ball that bends less to him.)
    const goal = fit(sk, mix(ideal, raw, 0.4 + follow * C.lock), C.size, C.two, C.one, 0.7 * C.lock, (over ? 0.2 : C.def && C.g.true ? 0.16 : 0.06 + 0.1 * C.past + 0.1 * duel) * A * C.lock, room);
    if (over) reachOut(goal, sx, A, C.lock * (1 - duel));
    // Just short of a ball that gets by him.
    if (C.past > 0) {
      const d = sub(raw, goal), n = len(d), give = Math.max(0, 0.36 * A - n) * C.past * C.lock;
      if (give > 0) {
        const u = norm([raw[0], 0, Math.max(raw[2], 0.3 * A)], FWD);
        goal[0] -= u[0] * give; goal[2] -= u[2] * give;
      }
    }
    // Caught off the release, the hands meet it out in front.
    if (C.quick > 0) goal[2] = lerp(goal[2], Math.max(goal[2], 0.55 * A), C.quick * (1 - duel));
    if (m.cut || !C.relSet) C.rel = goal;
    else {
      // Locked on, the hands hold their spot while the chest turns under them.
      const cy = m.frame.face + chestYaw(fk), spun = wrap(C.relYaw - cy) * C.lock * (1 - smooth(0.1, 0.3, C.left));
      if (spun) C.rel = qv(qa(UP, spun), C.rel);
      // Follows closely once locked on, but never jumps.
      const e = Math.max(damp(0.05, dt), damp(lerp(0.012, 0.03, C.quick), dt) * C.lock * C.lock), d = mul(sub(goal, C.rel), e), l = len(d), most = lerp(9, 11, C.quick) * A * dt;
      C.rel = add(C.rel, l > most ? mul(d, most / l) : d);
      if (room) C.rel = offShoulder(z, C.rel, room);
    }
    C.relSet = true; C.relYaw = m.frame.face + chestYaw(fk);
    C.aim = null;
    if (C.aims > 0.5 && C.past > 0.5) {
      // Left on its own line, it goes by untouched.
      C.aimAt[0] = f.tx + f.bx - paceX(m.it) * C.left; C.aimAt[1] = f.ty + f.by - paceY(m.it) * C.left; C.aimAt[2] = f.meet[2]; C.aim = C.aimAt;
    } else if (C.aims > 0.5 && C.two > 0.6 && C.style !== "swat") {
      const a = toWorld(m.frame, add(mid, qv(lv, [C.rel[0], C.rel[1] + C.rise, C.rel[2]])));
      C.aimAt[0] = a[0]; C.aimAt[1] = a[1]; C.aimAt[2] = a[2]; C.aim = C.aimAt;
    }
    if (only) return;
    let r;
    if (C.style === "swat") r = bez([0.45 * C.side * A, 0.4 * A, 0.4 * A], [C.rel[0], C.rel[1] + 0.45 * A, C.rel[2] * 0.8], C.rel, C.reach);
    else if (S.dip) r = bez([0, S.ready[1] * A, S.ready[2] * A], [C.rel[0], C.rel[1] - 0.5 * A, C.rel[2] + 0.1 * A], C.rel, C.reach);
    else if (C.style === "back") {
      r = bez([S.ready[0] * sx * A, S.ready[1] * A, S.ready[2] * A], [C.rel[0] * 0.4, C.rel[1] - 0.1 * A, Math.max(C.rel[2], 0.6 * A) + 0.25 * A], C.rel, C.reach);
      // Out in front on the way, clear of the near shoulder.
      r[2] += Math.max(0, 0.62 * A - r[2]) * (1 - smooth(0.6, 1, C.reach));
    }
    else r = mix([S.ready[0] * sx * A + 0.5 * C.rel[0] * (S === OVER ? 0.4 : 1), lerp(S.ready[1] * A, C.rel[1], 0.4), S.ready[2] * A], C.rel, C.reach);
    c = avoid(C, m, F, add(mid, qv(lv, r)), dt);
    spread = C.spread = S.spread * A * smooth(0.03, 0.22, C.left);
    C.at = r;
  } else {
    // From wherever the hands had got to.
    if (!C.set) { C.c0 = C.relSet ? (C.at || C.rel).slice() : [0, 0, 0.6 * A]; C.rel = C.c0; C.set = true; C.v0 = qv(inv, norm(dirLocal(m.frame, C.vel), [0, 0, -1])); C.two0 = C.two; }
    const t = C.t;
    let r = C.c0;
    const ch = chase(C, m, F, f);
    const to = ch ? qv(inv, sub(ch, mid)) : mad(C.c0, C.v0, 0.5);
    if (C.style === "swat") {
      // Through and down.
      const thru = add(C.c0, [-0.1 * C.side * A, -0.3 * A, 0.15 * A]);
      thru[2] = Math.max(thru[2], 0.75 * A);
      r = bez(C.c0, thru, [0.1 * C.side * A, -0.7 * A, 0.55 * A], smooth(0, 0.3, t));
      curl = lerp(-0.15, 0.15, smooth(0, 0.1, t));
    } else if (C.miss === "off") {
      // Clap shut on nothing, then grab after it.
      const shut = smooth(0, 0.08, t), grab = smooth(0.1, 0.35, t);
      const low = fit(sk, [to[0], Math.max(to[1], -1.15 * A), Math.max(to[2], 0.2 * A)], C.size, 1, -1, 0, 0, ROOM);
      r = mix(mad(C.c0, C.v0, 0.08 * shut), low, grab * 0.85);
      spread = lerp(-0.03, 0.08, smooth(0.06, 0.18, t)) * shut * (1 - smooth(0.32, 0.45, t));
      curl = lerp(lerp(-0.15, 0.5, shut), 0, smooth(0.08, 0.2, t)) + 0.4 * smooth(0.34, 0.46, t);
    } else {
      // Stretch after it as it goes by.
      const k = smooth(0, 0.3, t);
      const d = norm([to[0], to[1] + 0.1, Math.max(to[2], -0.1)], FWD);
      if (C.one < 0) C.one = d[0] > 0 ? 0 : 1;
      const out = fit(sk, mad([0, -0.05, 0.05], d, A * 1.1), C.size, 0.3, C.one, 0, 0, ROOM);
      r = mix(C.c0, out, k);
      C.two = Math.min(C.two0, 1 - 0.7 * smooth(0.05, 0.35, t));
      spread = 0.03 * k; curl = lerp(-0.15, 0.3, smooth(0.05, 0.25, t));
    }
    if (C.duel && C.duel.on) { r = recLost(C, C.duel, m, inv, C.c0, r, A); spread = recSpread(C, C.duel, spread); }
    if (C.style !== "swat") { C.rel = m.cut || t === 0 ? r : mix(C.rel, r, damp(0.03, dt)); r = C.rel; }
    if (C.spread) spread = lerp(C.spread, spread, smooth(0, 0.1, t));
    c = avoid(C, m, F, add(mid, qv(lv, r)), dt);
  }
  C.c = c;
  C.bend.dt = dt; if (m.cut) C.bend.b[0] = C.bend.b[1] = null;
  arms(C, m, pose, c, mid, lv, w, spread, curl, C.two);
  fkOf(sk, pose, fk);
}

// ---------------------------------------------------------------- holding
export function holdCatch(C, m, F, dt, size, below) {
  const { sk, pose, fk, grip } = m, z = sizeOf(sk), S = C.keepS, A = z.arm, t = C.t;
  C.size = size;
  if (!m.intent.ball.on) return false;
  if (!C.under) C.under = newPose(sk);
  const first = !C.set;
  if (first || grip.on < 1) { stepGrip(grip, "tuck", 1, 0, 0, true); m.grab = [0, 0, 0]; }
  copy(C.under, pose);
  below();
  // The carry layer may lay out the hold this tuck ends in.
  if (C.into) { C.into(); C.into = null; }
  grip.on = 1;
  const endC = P(fk, 27), endQ = Q(fk, 27);
  stash(pose, 0, C.arms[0]); stash(pose, 1, C.arms[1]);
  const endW = P(fk, 20), endH = Q(fk, 20), endE = poleOf(sk, fk, 1);
  copy(pose, C.under); fkOf(sk, pose, fk);

  const own = m.owned > 0 && !m.over ? m.owned * (m.mask ? m.mask[18] : 1) : 0;
  const mid = midOf(fk), cq = Q(fk, 4), lv = own > 0 ? qs(level(fk), cq, own) : level(fk), inv = qi(lv);

  if (first) {
    C.set = true;
    let r;
    if (C.rebuilt) {
      const up = S === OVER && BENDS && !C.def ? lerp(C.g.up, S.at[1], 0.7) : C.g.true ? C.g.up : lerp(C.g.up, S.at[1], 0.6);
      r = fit(sk, [S.at[0] * C.side * A, clamp(up, -1, 0.9) * A, S.at[2] * A], size, 1, -1, 0, S === OVER ? 0.15 * A : 0);
    }
    else r = qv(inv, sub(toLocal(m.frame, C.meet), mid));
    C.rebuilt = false;
    // Never start from further than a hand can be.
    const lim = fit(sk, r, size, 0, r[0] > 0 ? 0 : 1, 1), gap = dist(lim, r);
    const ballAt = r;
    C.slip = [0, 0, 0];
    if (gap > 0.1) r = lim;
    // The hands carry on from where they were. What is left between them
    // and the ball closes as it settles in.
    if (C.relSet && own === 0 && C.hands0 > 0.5) {
      const was = qv(inv, sub(C.c, mid)), off = dist(was, r), most = clamp(3.6 * dt, 0.06, 0.25);
      // A ball that bent in to his hands is where they are.
      if (BENDS && C.two0 > 0.8 && off < 0.5) { r = was; ballAt[0] = was[0]; ballAt[1] = was[1]; ballAt[2] = was[2]; }
      else if (off > most) r = mix(was, r, most / off);
    }
    const sl = sub(ballAt, r), sn = len(sl);
    if (sn > 1e-4) C.slip = mul(sl, Math.min(1, 0.2 / sn));
    C.c0 = r;
    C.v0 = qv(inv, dirLocal(m.frame, C.vel));
    C.f0 = m.frame.face;
    // Which hands have it.
    const solo = (i) => dist(r, [(i ? -1 : 1) * z.half, 0, 0]) / A;
    if (C.one < 0 && !C.relSet && Math.max(solo(0), solo(1)) > 1.25) { C.one = solo(0) < solo(1) ? 0 : 1; C.two0 = 0.6; }
    // (Hands that reached it together keep it together.)
    else if (C.one < 0 && C.relSet && Math.max(solo(0), solo(1)) > (S === OVER || C.hands0 > 0.8 ? 1.7 : 1.3)) { C.one = solo(0) < solo(1) ? 0 : 1; C.two0 = 0.75; }
  }
  // The spot he took it at turns only part way with him at first.
  const lag = clamp(wrap(C.f0 - m.frame.face), -0.6, 0.6) * 0.35 * (1 - own) * (1 - smooth(0.05, 0.3, t));
  const c0 = qv(qa(UP, lag), C.c0), v0 = qv(qa(UP, lag), C.v0);

  const keep = C.keep, into = C.secure, ti = drawnIn(C, t);
  let secure = [S.hold[0] * A, S.hold[1] * A, Math.max(S.hold[2] * A, z.front + size * 0.3)];
  if (C.style === "contest") secure[0] = -C.foeSide * 0.1 * A;
  // Held against the chest as it leans over the ball.
  if (own < 1) {
    const lean = qv(inv, qv(cq, UP)), tilt = clamp(Math.atan2(lean[2], lean[1]), -0.2, 0.8), side = clamp(Math.atan2(lean[0], lean[1]), -0.5, 0.5);
    secure = qv(qm(qa(LEFT, tilt * 0.85 * (1 - own)), qa(FWD, -side * 0.7 * (1 - own))), secure);
  }
  // Ride with the ball, then draw it in.
  const give = S.give * A * clamp(len(v0) / 18, 0.5, 1.2);
  let ctrl = mix(mad(c0, norm(v0, [0, 0, -1]), give * 1.6), secure, 0.25);
  // A low ball is scooped down and up into the belly.
  if (S.dip) { ctrl[1] -= S.dip * A; ctrl[2] += 0.3 * S.dip * A; }
  // One taken from behind is swung round the front.
  if (C.style === "back") { ctrl = mix(c0, secure, 0.3); ctrl[0] += 0.2 * C.side * A; ctrl[2] += 0.25 * A; ctrl[1] -= 0.1 * A; }
  ctrl = clearBody(sk, ctrl, size, 0.5);
  // Round the front of the facemask from above.
  ctrl[2] = Math.max(ctrl[2], lerp(ctrl[2], z.head + 0.24, smooth(0, 0.2, c0[1])));
  // A high ball is held up a moment before it comes down.
  const x = clamp(ti / into, 0, 1), lead0 = S.dip ? 0.4 : C.style === "point" ? 0 : 0.25;
  let u = x * (1.6 - 0.6 * x) * lead0 + (1 - lead0) * smooth(0, 1, x);
  const J = partOf(C);
  if (J && J.tug) u = lerp(recTug(C, J, x, u), u, own);
  let r = bez(c0, ctrl, secure, u);
  if (J && J.tug && own < 0.5) r = recPull(C, J, m, inv, r, A);
  if (t > 0) r = mix(r, clearBody(sk, r, size, 0.3), smooth(0, 0.12, t) * (1 - smooth(0.4, 1, u)));
  let c = add(mid, qv(lv, r));

  // Into the carry, sooner when a tackle has him or he throws a stiff arm.
  if ((own > 0.5 || (m.runner && m.runner.move === "stiff")) && t > 0.1) C.hit = Math.min(1, C.hit + dt / (C.cover ? 0.3 : 0.2));
  const k = Math.max(smooth(keep - 0.08, keep + TUCK, t), smooth(0, 1, C.hit));
  c = mix(c, endC, k);

  // Ball attitude: as it flew, then as it is held.
  const fq = qs(level(fk), cq, 0.7 + 0.3 * own);
  let nose = norm(qv(lv, v0), FWD);
  const held = qv(fq, norm([0.05, 0.95, 0.3]));
  if (dot(nose, held) < 0) nose = mul(nose, -1);
  const sec = smooth(0.03, into + 0.04, ti);
  const q = qs(socketQ(norm(mix(nose, held, 0.1 + 0.9 * sec), held), mul(qv(fq, [-0.8, 0.3, 0.5]), -1)), endQ, k);

  // Hands. The left lets go as the ball goes under the right arm.
  const two = lerp(C.two0, 1, smooth(0.01, C.style === "swat" ? 0.14 : 0.16, t));
  const on = lerp(C.hands0, 1, smooth(0, 0.06 + 0.12 * (1 - C.hands0), t));
  const curl = lerp(-0.1, -0.06, sec);
  const off = Math.max(smooth(keep + 0.02, keep + TUCK, t), smooth(0, 1, C.hit));
  C.bend.dt = dt; if (m.cut) C.bend.b[0] = C.bend.b[1] = null;
  // Underhand catches keep their palms under it through the scoop.
  arms(C, m, pose, c, mid, lv, on, 0, curl, two, { q: fq, k: S.dip ? smooth(into * 0.35, into + 0.08, ti) : sec, tuck: k, off });
  if (k > 0) {
    const L = ARM[1];
    if (k < 1) {
      // Carry the right hand straight across so the ball stays in it.
      const wr = mix(P(fk, 20), endW, k), hq = qs(Q(fk, 20), endH, k);
      layArm(sk, pose, fk, 1, wr, hq, norm(mix(poleOf(sk, fk, 1), endE, k)), curl, 1);
    }
    const e = smooth(0.5, 1, k);
    if (e > 0) for (let j = 0; j < 6; j++) qnlerp(pose.q, L[j] * 4, pose.q, L[j] * 4, C.arms[1], j * 4, e);
  }
  fkOf(sk, pose, fk);
  // A ball taken out of reach closes the last of the gap at once.
  c = add(c, mul(qv(lv, C.slip), 1 - smooth(0, 0.1, t)));
  C.c = c;
  setSocket(sk, pose, fk, c, q, 1);
  return true;
}
