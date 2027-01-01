// What a player puts into his running on top of the cycles and clips: the
// gather before a break, the load and bank through it, the drive out of it,
// a receiver's head fake, the lower, harder stride of a ball carrier or a
// defender closing on the ball, and each player's own way of running.
import { clamp, smooth, wrap, spring, qrot, qexp, qmul, qinvmul } from "./math.js";
import { stepBreak } from "../layers/routes/body.js";

const S = () => ({ x: 0, v: 0 });
const SPRINGS = ["brake", "load", "bend", "push", "fake", "lead", "flip", "fwd", "back", "side", "own", "carry", "urge", "w", "arms"];

// A number in [-1, 1] fixed for one player and one trait.
function trait(seed, k) {
  let h = Math.imul((seed | 0) ^ Math.imul(k + 1, 0x9e3779b1), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (((h ^ (h >>> 16)) >>> 0) / 4294967296) * 2 - 1;
}

// Seven levels of each trait dealt out so that teammates differ.
const DEAL = [3, 5, 2, 4, 6, 3, 5, 2, 4, 6, 3, 5, 2];

// One player's way of running. `heavy` runs from 0 (a corner) to 1 (a tight
// end). `slot`, when given, is his place among his teammates.
export function styleOf(seed, heavy = 0, slot = -1) {
  const t = (k) => {
    if (slot < 0) return trait(seed, k);
    const level = (slot * DEAL[k] + k * k * 3 + k + (slot >= 7 ? 2 : 0)) % 7;
    return clamp((level - 3) / 3.2 + 0.12 * trait(seed, k), -1, 1);
  };
  return {
    lean: 0.06 * t(0) + 0.02 * heavy, // radians the chest tips forward
    low: 0.006 * (t(1) + 1) + 0.008 * heavy, // how low he sits
    pump: 0.04 + 0.2 * t(2), // share added to the arm swing
    wide: 0.08 + 0.12 * t(3) + 0.08 * heavy, // elbows out
    cross: 0.08 + 0.16 * t(4), // hands across the body
    elbow: 0.05 + 0.22 * t(5), // elbow bend
    carry: 0.1 * t(6), // arms carried forward or back
    roll: 0.06 * (t(7) + 0.3) + 0.05 * heavy, // shoulders turning with the stride
    rock: 0.022 * (t(8) + 1) + 0.02 * heavy, // shoulders rocking side to side
    pace: 0.045 * t(9) - 0.02 * heavy, // quicker, shorter steps
    nod: 0.07 * t(10), // chin up or down
    fakes: 0.45 + 0.3 * t(11) + 0.25 * (1 - heavy),
    sharp: 0.9 + 0.2 * t(12) - 0.15 * heavy,
  };
}

export function createEffort(seed) {
  const E = { seed, heavy: 0, slot: -1, style: styleOf(seed), live: false, fresh: true, cover: false, held: 0, side0: 0, out: 0, known: 0, fakeFor: 0, fakeOn: 0, top: 0,
    cadence: 1, drive: 0, sink: 0, splay: 0, tx: 0, tz: 0, upright: 0,
    pitch: 0, roll: 0, yaw: 0, head: 0, nod: 0, pump: 0, wideL: 0, wideR: 0, cross: 0, elbow: 0, fore: 0, rock: 0, turn: 0, mid: 0, armL: 0, armR: 0, brk: null, soft: false };
  for (const k of SPRINGS) E[k] = S();
  return E;
}
export function resetEffort(E) {
  for (const k of SPRINGS) { E[k].x = 0; E[k].v = 0; }
  E.live = false; E.fresh = true; E.held = 0; E.side0 = 0; E.known = 0; E.fakeFor = 0; E.fakeOn = 0; E.top = 0;
  E.cadence = 1; E.drive = 0; E.sink = E.splay = E.tx = E.tz = E.upright = 0;
}
function ease(E, s, goal, half, dt) {
  if (E.fresh) { s.x = goal; s.v = 0; return goal; }
  const d = s.x - goal;
  if (d > -1e-4 && d < 1e-4 && s.v > -1e-3 && s.v < 1e-3) { s.x = goal; s.v = 0; return goal; }
  return spring(s, goal, half, dt);
}

// Before the gait is chosen. I is inp.steer or null.
export function stepEffort(a, I, dt) {
  // `soft` (layers/loco.js): he moves on the measured body.
  a.effort.soft = !!(I && I.soft);
  gatherEffort(a, I, dt);
  // A route break under way (layers/routes.js).
  const K = a.effort.brk;
  if (K && K.live) stepBreak(K, a, a.effort, dt);
}
function gatherEffort(a, I, dt) {
  const E = a.effort;
  const want = I ? clamp(I.effort || 0, 0, 1) : 0;
  if (!E.live) {
    if (want <= 0) return;
    resetEffort(E);
    // Joining a player already on the move fades in.
    E.live = true; E.fresh = !a.started;
  }
  if (I) {
    const seed = I.style || a.opt.seed, heavy = I.heavy || 0, slot = I.slot ?? -1;
    if (seed !== E.seed || heavy !== E.heavy || slot !== E.slot) { E.seed = seed; E.heavy = heavy; E.slot = slot; E.style = styleOf(seed, heavy, slot); }
  }
  const Y = E.style, st = a.sel.st, v = a.speed, inv = 1 / a.scale;
  const w = ease(E, E.w, want, want > E.w.x ? 0.08 : 0.06, dt);
  if (want <= 0 && w < 0.01) { resetEffort(E); return; }
  const arms = ease(E, E.arms, I ? clamp(I.arms ?? 1, 0, 1) : 0, 0.06, dt);
  const carry = ease(E, E.carry, I && I.carry ? 1 : 0, 0.1, dt);
  const urge = ease(E, E.urge, I ? clamp((I.press || 0) + (I.threat || 0), 0, 1) : 0, 0.12, dt);
  if (I) E.cover = !!I.cover;
  const cover = E.cover;

  // Which gait has him, eased across changes.
  const mode = st.mode, cyc = mode === "loco" || !mode, sec = mode ? st.sector : a.steer.way > 0 && !a.steer.given ? a.steer.way : 0;
  const move = smooth(0.6, 2.2, v), run = smooth(2.2, 4.5, v);
  const fwd = ease(E, E.fwd, (cyc ? sec === 0 : mode !== "idle" && mode !== "turn") ? move : 0, 0.08, dt);
  const back = ease(E, E.back, cyc && sec === 3 && cover ? move : 0, 0.1, dt);
  const side = ease(E, E.side, cyc && (sec === 1 || sec === 2) && cover ? move : 0, 0.1, dt);
  // How much of the shaping is left to this: authored clips bring their own.
  const own = ease(E, E.own, cyc ? 1 : mode === "cut" ? 0.45 : mode === "stop" ? 0.4 : mode === "start" ? 0.15 : 0, 0.07, dt);

  // What the path asks of him.
  const sp = Math.max(0.3, v * a.scale);
  const lat = ((a.vx * a.ay - a.vy * a.ax) / sp) * inv, along = a.along * inv;
  const rate = a.turnRate;
  E.top = Math.max(v, E.top - dt * 4);
  const fast = smooth(2, 4.5, E.top), going = fast * smooth(2.5, 4, v);
  // The measured body brakes at about 4-6 and turns at about 5-7.
  const soft = E.soft, wl = soft ? a.scale : 1, slows = -Math.min(along, a.surge * 0.8) * wl;
  let bend = lat * rate > 0 ? (soft ? smooth(3.6, 7.5, Math.abs(lat) * wl) * (0.25 + 0.75 * smooth(0.7, 1.8, Math.abs(rate))) : smooth(5, 13, Math.abs(lat)) * (0.35 + 0.65 * smooth(0.7, 2, Math.abs(rate)))) * going : 0;
  let brake = (soft ? smooth(2.2, 6.2, slows) : smooth(3, 12, slows)) * fast;
  let sign = lat < 0 ? -1 : 1, lead = 0, fake = 0;

  // A break he knows is coming.
  let R = a.route || (I && I.far) || null;
  if (R && R.sure === false) R = null;
  E.known = Math.max(0, E.known - dt);
  if (R && !cover) {
    const size = Math.abs(R.turn), sg = R.turn < 0 ? -1 : 1, sharp = smooth(0.6, 1.4, size);
    const until = R.ahead > 0 ? R.ahead / Math.max(3, v * a.scale) : 0;
    let left = wrap(R.out - a.heading) * sg; if (left < -0.5 && size > 2.4) left += 2 * Math.PI;
    const near = R.ahead > 0 ? 1 - smooth(0.25, 0.6, until) : 1;
    brake = Math.max(brake, near * sharp * 0.9 * (R.ahead > 0 ? 1 : 1 - smooth(0.5, 2, -R.ahead)) * fast);
    // Eyes and shoulders go first, just as he plants.
    const go = R.ahead > 0 ? 1 - smooth(0.05, 0.22, until) : 1;
    lead = sg * clamp(left, 0, 1.6) * go * 0.6;
    if (R.ahead <= 0.6) { bend = Math.max(bend, sharp * 0.8 * smooth(0.2, 0.7, left) * fast); sign = sg; }
    E.out = R.out; E.known = 0.5; E.side0 = sg;
    // Some receivers sell the other way a few strides before the top.
    if (R.ahead > 0 && R.plain !== false && size > 0.7 && size < 2.2 && (R.stem ?? 99) > 7 && v > 5) {
      const key = Math.round(R.out * 20) + 1000;
      if (key !== E.fakeFor) { E.fakeFor = key; E.fakeOn = trait(E.seed, key) * 0.5 + 0.5 < Y.fakes ? 1 : 0; }
      if (E.fakeOn) fake = -sg * smooth(0.32, 0.5, until) * (1 - smooth(0.68, 0.9, until));
    }
  } else if (E.known > 0 && !cover) lead = E.side0 * clamp(wrap(E.out - a.heading) * E.side0, 0, 1.6) * 0.6;
  if (!R && E.known <= 0) lead = clamp(rate * 0.16, -0.5, 0.5) * bend;

  const load = ease(E, E.load, bend, bend > E.load.x ? 0.05 : 0.12, dt);
  const dirB = ease(E, E.bend, sign * bend, 0.06, dt);
  const gather = ease(E, E.brake, brake, brake > E.brake.x ? 0.05 : 0.1, dt);
  // The harder he worked into a break, the harder he drives out of it.
  E.held = Math.max(E.held - dt * 1.3, Math.max(load, gather * 0.8));
  const St = a.steer, flipping = St.live && St.flipT < 0.5 && St.way === 0;
  const flip = ease(E, E.flip, flipping ? 1 - smooth(0.25, 0.5, St.flipT) : 0, 0.05, dt);
  if (flipping) E.held = Math.max(E.held, 0.6);
  const out = E.held * (soft ? smooth(0.6, 3.5, a.surge * wl) : smooth(1, 6, a.surge)) * (1 - 0.6 * gather) * run * (1 - 0.6 * smooth(8, 10.5, v));
  const push = ease(E, E.push, out, out > E.push.x ? 0.07 : 0.1, dt);
  const fk = ease(E, E.fake, fake, 0.06, dt);
  const ld = ease(E, E.lead, lead, 0.06, dt);
  E.fresh = false;

  // Gait.
  const k = w * fwd, hard = Y.sharp * (1 + 0.25 * carry + 0.2 * urge);
  // A full sprint already has all the snap the legs and arms can show.
  const flat = 1 - 0.5 * smooth(8.5, 10.5, v);
  E.cadence = 1 + w * (Y.pace * fwd * run + 0.12 * gather * fwd + 0.04 * load * fwd + 0.04 * push * fwd + 0.04 * carry * fwd * run + 0.03 * urge * fwd * run + 0.1 * back);
  E.drive = k * clamp(Math.max(0.45 * push * hard, 0.25 * carry * run + 0.18 * urge * run), 0, 0.6);

  // Body.
  const m = k * own;
  // Hips an authored clip has already dropped are left where they are.
  const leg = a.lib.rig.legs[0], tall = leg.reach + leg.ankleH, room = a.started ? smooth(0.8, 0.93, a.raw.p[1] / tall) : 1;
  E.sink = (w * Y.low * fwd * run * own
    + k * (Math.max(0.1 * gather, 0.075 * load * hard) + 0.02 * push + 0.03 * carry * run + 0.02 * urge * run) * (0.6 + 0.4 * own)) * tall;
  E.sink = Math.min(E.sink, 0.1 * tall) * (0.2 + 0.8 * room) + w * tall * (0.05 * back + 0.015 * side + 0.04 * flip);
  E.splay = 0.13 * dirB * m * hard * tall;
  E.tx = 0.12 * dirB * hard * m + 0.08 * fk * k;
  // Whatever the drive gait already leans counts against more.
  const spare = 1 - clamp((st.drive || 0) * 1.6, 0, 1);
  E.tz = w * 0.05 * back + m * spare * Math.max(0.08 * push, 0.08 * carry * run + 0.05 * urge * run);
  // Gentler braking sits him back less by itself.
  if (soft) E.tz -= 0.06 * gather * m * (1 - push);
  E.upright = w * Math.max(back, side);

  // Upper body, in the chest's frame.
  const u = w * arms, g = u * fwd * run * (0.4 + 0.6 * own);
  E.pitch = Y.lean * g * (0.4 + 0.6 * spare) + u * (0.1 * back + spare * Math.max(0.05 * push * fwd * own, 0.05 * carry * fwd * run) + 0.1 * gather * fwd * own);
  E.roll = u * fwd * (0.05 * dirB * own + 0.06 * fk);
  const free = cover ? 0.25 : 1 - 0.4 * carry;
  E.yaw = u * fwd * free * (clamp(ld * 0.55, -0.32, 0.32) + 0.3 * fk);
  E.head = u * fwd * free * (clamp(ld * 0.9, -0.6, 0.6) + 0.55 * fk);
  E.nod = Y.nod * g + u * fwd * 0.06 * carry;
  E.turn = Y.roll * g + 0.05 * u * fwd * push;
  E.rock = Y.rock * g;
  E.pump = (Y.pump > 0 ? Y.pump * flat : Y.pump) * g + u * fwd * ((0.18 * push + 0.3 * carry * run + 0.1 * urge * run) * flat - 0.25 * gather * own) - 0.2 * u * back;
  const wide = Y.wide * g + u * (0.1 * gather * fwd * own + 0.12 * flip + 0.06 * back);
  // The outside arm opens for balance through a break.
  E.wideL = wide + u * fwd * 0.22 * Math.max(0, -dirB) * (0.5 + 0.5 * own);
  E.wideR = wide + u * fwd * 0.22 * Math.max(0, dirB) * (0.5 + 0.5 * own);
  E.cross = Y.cross * g;
  E.elbow = Y.elbow * g + u * (0.15 * back - 0.15 * load * fwd * own);
  E.fore = Y.carry * g + u * 0.25 * back;
  E.mid = -0.03 + 0.4 * (st.drive || 0) * fwd + 0.2 * back + 0.3 * side;
  const W = a.layerW;
  E.armL = u * (1 - W[0]) * (1 - W[2]);
  E.armR = E.armL * (1 - (a.started ? W[1] : a.flags & 2 ? 1 : 0));
}

const G = new Float64Array(28), R = new Float64Array(4), L = new Float64Array(4), T = new Float64Array(4);
const ax = new Float64Array(3), ay = new Float64Array(3), az = new Float64Array(3), U = new Float64Array(3), F = new Float64Array(3);
const SPINE_W = [0.3, 0.35, 0.35];

// Only turns are needed here: G[i * 4] holds the rig-space turn of bone i.
// Turns bone i, whose parent's turn is at `at` in G, by R in rig space.
function turnBy(q, i, at) {
  qinvmul(L, 0, G, at, R, 0); qmul(L, 0, L, 0, G, at);
  qmul(q, i * 4, L, 0, q, i * 4);
}
function bend(q, i, x, y, z) {
  qexp(R, 0, x, y, z); turnBy(q, i, i * 4 - 4);
  qmul(G, i * 4, R, 0, G, i * 4);
}
function axes() {
  qrot(ax, 0, G, 16, 1, 0, 0); qrot(ay, 0, G, 16, 0, 1, 0); qrot(az, 0, G, 16, 0, 0, 1);
}
const ID = new Float64Array([0, 0, 0, 1]), CL = new Float64Array(4), UP = new Float64Array(4), LO = new Float64Array(4);
// The upper arm's direction U, and with `both` the forearm's F.
function armOf(r, q, A, both) {
  qmul(CL, 0, G, 16, q, A.cl * 4); qmul(UP, 0, CL, 0, q, A.up * 4);
  let o = A.lo * 3; qrot(U, 0, UP, 0, r[o], r[o + 1], r[o + 2]);
  if (!both) return;
  qmul(LO, 0, UP, 0, q, A.lo * 4);
  o = A.ha * 3; qrot(F, 0, LO, 0, r[o], r[o + 1], r[o + 2]);
}
const swingOf = () => Math.atan2(U[0] * az[0] + U[1] * az[1] + U[2] * az[2], -(U[0] * ay[0] + U[1] * ay[1] + U[2] * ay[2]));
function turnArm(q, i, par) {
  qinvmul(L, 0, par, 0, R, 0); qmul(L, 0, L, 0, par, 0);
  qmul(q, i * 4, L, 0, q, i * 4);
}

// Lays the upper-body shaping over pose P.
export function shapeUpper(E, rig, P) {
  if (E.armL < 0.01) return;
  const q = P.q, r = rig.rest;
  for (let i = 0; i < 4; i++) G[4 + i] = q[4 + i];
  for (let i = 8; i <= 16; i += 4) qmul(G, i, G, i - 4, q, i);
  axes();
  // Where the stride is, read off the free arm: +1 with the left arm forward.
  const el0 = E.elbow, reach = Math.max(0, E.pump) * 0.6, hinged = Math.abs(el0) + reach > 1e-3;
  armOf(r, q, rig.arms[0], hinged);
  const sw0 = swingOf() - E.mid, beat = clamp(sw0 / 0.9, -1.2, 1.2);

  // Level frame of the chest for the spine's turns.
  const hl = Math.sqrt(ax[0] * ax[0] + ax[2] * ax[2]) || 1, lx = ax[0] / hl, lz = ax[2] / hl;
  const pitch = E.pitch, yaw = E.yaw - E.turn * beat, roll = E.roll + E.rock * beat;
  // Forward is +Z; tipping left is a turn about forward by a negative angle.
  const fx = -lz, fz = lx;
  const bent = Math.abs(pitch) + Math.abs(yaw) + Math.abs(roll) > 1e-3;
  if (bent) {
    const x = lx * pitch - fx * roll, z = lz * pitch - fz * roll;
    for (let i = 0; i < 3; i++) {
      const s = SPINE_W[i], b = 2 + i;
      if (i) qmul(G, b * 4, G, b * 4 - 4, q, b * 4);
      bend(q, b, x * s, yaw * s, z * s);
    }
  }
  // The head stays steadier than the shoulders and looks where it means to.
  const hp = E.nod - pitch * 0.7, hy = E.head - (yaw - E.yaw) * 0.8, hr = -roll * 0.6;
  if (Math.abs(hp) + Math.abs(hy) + Math.abs(hr) > 1e-3) {
    const x = lx * hp - fx * hr, z = lz * hp - fz * hr;
    qmul(G, 20, G, 16, q, 20); bend(q, 5, x * 0.4, hy * 0.4, z * 0.4);
    bend(q, 6, x * 0.6, hy * 0.6, z * 0.6);
  }

  if (bent) axes();
  for (let s = 0; s < 2; s++) {
    const w = s ? E.armR : E.armL;
    if (w < 0.01) continue;
    const A = rig.arms[s], sg = s ? -1 : 1;
    // The spine turns the whole arm alike, so the left one's swing holds.
    let sw = sw0;
    if (s || bent) { armOf(r, q, A, hinged); if (s) sw = swingOf() - E.mid; }
    // The weights are already in the amounts; only a held arm is taken out here.
    const k = s ? w / Math.max(E.armL, 1e-3) : 1;
    // A harder pump drives the elbow back and reaches the hand out in
    // front, opening the elbow so that the hand stays below the chin.
    const front = smooth(0.2, 1, sw), more = E.pump > 0 ? 1 - 0.4 * front : 1;
    const fore = (clamp(sw * E.pump * more, -0.4, 0.4) + (E.fore > 0 ? E.fore * (1 - 0.4 * front) : E.fore)) * k;
    const hinge = (el0 > 0 ? el0 * (1 - 0.6 * front) : el0) - reach * front;
    const out = (s ? E.wideR : E.wideL) * k;
    const cross = E.cross * k * (0.4 + 0.6 * clamp(sw, 0, 1));
    // About +X the arm goes back; about +Z the left arm goes out; about +Y it goes out in front.
    const rx = -fore, rz = sg * out, ry = -sg * cross;
    qexp(R, 0, ax[0] * rx + ay[0] * ry + az[0] * rz, ax[1] * rx + ay[1] * ry + az[1] * rz, ax[2] * rx + ay[2] * ry + az[2] * rz);
    turnArm(q, A.up, CL);
    if (hinged) {
      // Hinge of the elbow, from the two bones as they were.
      const nx = U[1] * F[2] - U[2] * F[1], ny = U[2] * F[0] - U[0] * F[2], nz = U[0] * F[1] - U[1] * F[0];
      const n = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (n > 1e-6) {
        const len = Math.sqrt((U[0] * U[0] + U[1] * U[1] + U[2] * U[2]) * (F[0] * F[0] + F[1] * F[1] + F[2] * F[2]));
        const c = (hinge * k * smooth(0.15, 0.5, n / len)) / n;
        // In the upper arm's own frame the hinge stays put as that arm turns.
        qinvmul(T, 0, UP, 0, ID, 0); qrot(T, 0, T, 0, nx * c, ny * c, nz * c);
        qexp(L, 0, T[0], T[1], T[2]);
        qmul(q, A.lo * 4, L, 0, q, A.lo * 4);
      }
    }
  }
}
