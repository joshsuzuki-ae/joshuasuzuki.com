// The bodies in a tackle at any moment of it. A pure function of the plan,
// the clock and where the simulation has the men, so a replay or a scrub
// lands on the same picture.
import { Pose, SIDES, upOf, fwdOf, leftOf } from "../rig.js";
import { GIRTH, SHAPES, overlapNow } from "../body.js";
import { moveTrunk } from "../poser.js";
import { add, sub, mul, madd, mix, norm, cross, dot, len, clamp, sat, lerp, ramp, wrap, slerp } from "../math.js";
import { leaned, bent, axes, flatDir, trunk, liftFor, spine, square, leg, arm, noteLimbs, clearTwist, armTrack, holdBall, done, TUCK, CRADLE } from "./figure.js";
import { laySteps, stepAt } from "./steps.js";

const D = Math.PI / 180, Z = [0, 0, 1], TAU = 2 * Math.PI;
const ease = (x) => { x = sat(x); return x * x * (3 - 2 * x); };
// A toppling body: gathers speed, then a short cushion at the ground.
const topple = (x) => { x = sat(x); return lerp(x * x * (1.5 - 0.5 * x), ease(x), 0.45); };
// Driven over from the first touch.
const driven = (x) => { x = sat(x); return lerp(1 - (1 - x) ** 1.7, ease(x), 0.35); };
// Spun down: under way early and steady to the ground.
const spun = (x) => { x = sat(x); return lerp(x, ease(x), 0.6); };
const bump = (x) => (x <= 0 || x >= 1 ? 0 : Math.sin(Math.PI * x) ** 2);
// Carried on and brought to a stop.
const coast = (x) => { x = sat(x); return 1 - (1 - x) ** 2.2; };
const girth = (b) => GIRTH[b] || GIRTH.receiver;
const atZ = (p, z) => [p[0], p[1], z];
const tipOf = (P, f) => (P.kind === "hit" ? driven(f) : P.kind === "wrap" || P.kind === "sack" || P.kind === "gang" ? spun(f) : topple(f));
// Hips hold up while the trunk goes over, then drop.
const sinkOf = (P, f) => {
  f = sat(f);
  const late = f * f * (2.2 - 1.2 * f), x = lerp(late, f * f * (3 - 2 * f), 0.25);
  if (P.kind === "wrap") return lerp(x, lerp(f, ease(f), 0.5), 0.5);
  if (P.kind === "hit") return lerp(x, f, 0.15);
  return P.low ? lerp(x, 1 - (1 - f) ** 1.6, 0.25 * P.prone) : x;
};
// How far through his turn the carrier is.
const turned = (P, age) => {
  const u = sat((age - 0.03) / Math.max(0.2, P.total * 0.95 - 0.03));
  return P.kind === "wrap" || P.kind === "sack" ? lerp(u, ease(u), 0.5) : ease((u - 0.15) / 0.85);
};

// Shared timing at `t`.
function clock(P, t, cx, cy) {
  const age = Math.max(0, t - P.t0);
  const s = P.drive > 1e-3 ? sat(age / P.drive) : 1; // through the struggle
  const f = P.held ? 0 : sat((t - P.fallT) / P.drop); // through the fall
  const g = P.held ? 0 : Math.max(0, t - P.t1); // since down
  const dx = cx - P.at[0] / P.scale, dy = cy - P.at[1] / P.scale;
  const gone = clamp(dx * Math.cos(P.travel) + dy * Math.sin(P.travel), -0.5, P.far + 1);
  // How many more men have hold of him.
  let pile = 0;
  for (let i = 2; i < P.men.length; i++) pile += ease((t - P.men[i].from) / 0.3);
  // Still to go over the turf: taken up before landing, spent just after.
  const left = P.slide * ease((f - 0.1) / 0.7) * (1 - coast((t - P.t1 + 0.06) / 0.34));
  return { t, age, s, f, g, u: sat(age / P.total), e: tipOf(P, f), z: sinkOf(P, f), turned: turned(P, age), gone, cx, cy, pile: Math.min(1.5, pile),
    ox: -Math.cos(P.onward) * left, oy: -Math.sin(P.onward) * left };
}

// Rhythm of the body over its steps: carried by the ground covered,
// churning on the spot besides.
const gait = (P, C, phase, rate = 1) => phase + (C.gone / P.cycle) * rate + Math.min(C.age, P.drive + P.drop) * P.S.churn * rate;

// Where the simulation is expected to have the carrier at `t`.
function pathAt(P, t) {
  const u = sat((t - P.t0) / P.total), e = 1 - (1 - u) * (1 - u);
  if (P.way) { const w = P.way(u); return [w[0] / P.scale, w[1] / P.scale]; }
  return [lerp(P.at[0], P.spot[0], e) / P.scale, lerp(P.at[1], P.spot[1], e) / P.scale];
}

const STEP = { x: 0, y: 0, z: 0, yaw: 0, down: 0, up: 0, gone: -1 };
// A foot on its laid-out steps, carried along by however far the carrier
// is off the expected path.
function stepped(P, C, m, i) {
  const st = stepAt(C.steps, i, Math.max(0, C.t - m.from), STEP), E = pathAt(P, C.t);
  st.x += C.cx - E[0]; st.y += C.cy - E[1];
  return st;
}
// Heel up at the end of a stance and through the start of a swing.
const heel = (st) => (st.down >= 0 ? ramp(st.down, 0.55, 1) : 1 - ramp(st.up, 0, 0.7));
// A foot on its steps. Once off the ground for good it comes along with
// the hip `o`.
function footOf(st, o, k) {
  const z = 0.105 * k + st.z;
  if (st.gone < 0) return [st.x, st.y, z];
  const w = ease(st.gone / 0.25), r = st.rel, up = ease(st.gone / 0.08);
  return [lerp(st.x, o[0] + r[0] * (1 - 0.4 * w), w), lerp(st.y, o[1] + r[1] * (1 - 0.4 * w), w), z + (0.07 * up + 0.05 * w) * k];
}
// From a foot on the ground to one carried off it: lifted first.
function liftOff(foot, to, w, rise) {
  const h = ease((w - 0.08) / 0.92);
  return [lerp(foot[0], to[0], h), lerp(foot[1], to[1], h), lerp(foot[2], to[2], ease(w)) + rise * ease(w / 0.2) * (1 - ease((w - 0.65) / 0.35))];
}

// ---- The carrier.
function carrierTrunk(P, C) {
  const S = P.S, m = P.men[0], k = m.k, kind = P.kind, hit = kind === "hit", drag = kind === "drag";
  const ph = gait(P, C, P.phase), sw = Math.sin(ph * TAU);
  const on = ramp(C.age, -0.04, 0.12);

  // Turning.
  let yaw = P.head + P.turn * C.turned;
  // Fighting to get free.
  const fight = on * (P.held ? 1 - ramp(C.t - P.t1, 0, 0.5) : 1 - ramp(C.f, 0.1, 0.7));
  const twistAmp = kind === "sack" ? 0.1 + 0.5 * P.long : kind === "gang" ? 0.3 : kind === "wrap" ? 0.22 + 0.08 * C.pile : drag ? 0.14 : 0.08 + 0.06 * C.pile;
  const wiggle = Math.sin(C.age * (kind === "sack" ? 12 : 9) + P.u[3] * 6) * twistAmp * fight;
  if (kind === "sack") yaw += wiggle * 0.6;
  const settle = ease(C.g / P.settle);
  // Down, he carries on over onto a side and comes a little back.
  const over = ease((C.t - P.t1 + 0.06) / 0.32);
  const roll = P.roll * (over + 0.25 * bump((C.g - 0.1) / (P.settle - 0.05)));
  yaw += roll;

  // Lean while up: into his run, knocked along the push, and giving way.
  const jolt = S.jolt * (0.6 + 0.8 * P.hard) * (C.age < 0.1 ? ease((C.age + 0.04) / 0.14) : Math.exp(-(C.age - 0.1) * 4));
  const run = lerp(S.cLean[0], S.cLean[1], drag ? ease(C.u / 0.85) : ease(C.s)) * D * (drag ? 1 : 0.5 + 0.5 * sat(P.speed / 3));
  const give = (hit ? 0 : drag ? 0.05 : kind === "gang" ? 0.08 : kind === "wrap" ? 0.22 : 0.14) * ease(C.s) * sat(P.drive / 0.2);
  const sway = (S.sway + 0.04 * C.pile) * Math.sin(C.age * 7 + P.u[4] * 6) * fight;
  const fx = Math.cos(P.F), fy = Math.sin(P.F), pk = hit ? 0.3 * ease((C.age + 0.03) / 0.16) : jolt + 0.05 * on;
  const pa = hit ? P.F : P.push;
  let lx = Math.cos(yaw) * run + Math.cos(pa) * pk + fx * give - fy * sway;
  let ly = Math.sin(yaw) * run + Math.sin(pa) * pk + fy * give + fx * sway;
  const lie = 1.5 - 0.1 * (1 - settle) - 0.06 * settle * Math.abs(Math.sin(P.relR));
  lx = lerp(lx, fx * lie, C.e); ly = lerp(ly, fy * lie, C.e);
  const tilt = Math.hypot(lx, ly), toward = tilt > 1e-5 ? Math.atan2(ly, lx) : P.F;

  // Height.
  let up = S.hip - 0.03 * on + 0.015 * Math.cos(ph * 2 * TAU) * fight;
  if (drag) up -= 0.1 * ease(C.u / 0.8);
  else if (kind === "dive") up -= 0.1 * C.s * C.s;
  else if (kind === "gang") up -= 0.03 * ease(C.s);
  else if (hit) up += 0.04 * bump(C.age / 0.35);
  else up -= 0.04 * ease(C.s);
  const low = lerp(0.19, 0.23, 1 - Math.abs(Math.cos(P.relF - P.roll * 0.5))) + (m.build === "lineman" ? 0.05 : 0);
  const bounce = 0.025 * bump(C.g / 0.26) * (hit ? 1.8 : 1 + 0.5 * P.rush);
  const z = (lerp(up, low, C.z) + bounce) * k;

  // Over the ground. Hit, his hips are driven back ahead of the rest.
  const shift = P.rest * ease(C.f) + (hit ? 0.2 * bump(C.u) : 0), rock = 0.03 * sw * fight;
  // Wrapped, he is taken a little into the man meeting him.
  const into = kind === "wrap" || kind === "gang" ? 0.1 * (1 - ease(C.age / 0.5)) : 0;
  const x = C.cx + fx * shift - Math.sin(yaw) * rock + C.ox + Math.cos(P.bearing) * into, y = C.cy + fy * shift + Math.cos(yaw) * rock + C.oy + Math.sin(P.bearing) * into;

  // The chest carries more of the lean than the hips while he is up.
  // Hit, he folds round the shoulder in his ribs, hips driven back under it.
  const fold = hit ? 0.32 * ease((C.age + 0.02) / 0.16) * (1 - ease((C.f - 0.5) / 0.5)) : 0;
  const hip = leaned(yaw, toward, tilt * lerp(hit ? 0.9 : 0.6, 1, C.e) + fold);
  const back = 1 - P.prone;
  let curl = fold + lerp(0.1, 0.06, C.e) + (kind === "gang" ? 0.12 : 0.06 * C.pile * (1 - C.e)) + (kind === "sack" ? 0.12 + 0.1 * P.long * (1 - C.e) : 0);
  if (P.over) curl += 0.2 * bump(C.age / P.total);
  if (drag) curl += 0.22 * bump((C.u - 0.4) / 0.65);
  curl += (hit ? 0.05 : 0.14) * bump(C.f) * back;
  // Curled up a little as he comes to rest.
  curl += (0.04 + 0.16 * Math.abs(Math.sin(P.relR))) * settle;
  // The shoulders lead the turn.
  const lead = clamp(P.turn * 0.35, -0.5, 0.5) * bump(C.u / 0.95) * (kind === "wrap" || kind === "sack" ? 1 : 0.5);
  const chest = bent(leaned(yaw, toward, tilt * lerp(1.15, 1, C.e) + (fold + 0.06 * C.e * back) * back), curl, 0, wiggle * 0.7 + lead + (drag ? 0.14 : 0.08) * sw * (1 - C.e));
  // Chin in on the way down, then the head rests turned aside.
  const nod = lerp(0.05 - 0.3 * run, lerp(0.4, -0.25, P.prone), C.e) * (1 - 0.6 * settle) + 0.15 * bump(C.g / 0.3);
  const head = bent(chest, nod, 0, -P.lie * 0.5 * C.e * (0.4 + P.prone) + 0.4 * roll);
  return { pos: [x, y, z], hip, chest, head, yaw, ph, sw, fight, settle };
}

// Where a foot lies: `reach` down the body, `out` to its side, `fore`
// ahead of the hips, then let down toward the turf by `drop`.
function lyingFoot(o, hip, sg, k, reach, out, fore, drop, floor = 0.1) {
  const p = add(o, mul(axes(hip, sg * out, -reach, fore), k));
  return [p[0], p[1], lerp(Math.max(p[2], floor * k), floor * k, drop)];
}

// Where the carrier's feet would stand.
function carrierStance(P, B, f) {
  const lt = flatDir(f.yaw + Math.PI / 2, 0.17 * B.k);
  return { at: SIDES.map((L) => [f.pos[0] + lt[0] * L.sg, f.pos[1] + lt[1] * L.sg]), hip: SIDES.map((L) => B.p[L.leg.a].slice()), yaw: f.yaw };
}
// When the carrier's feet leave the ground. Dragged, he keeps stepping
// well into the fall.
function carrierOff(P) {
  if (P.held) return P.total;
  if (P.kind === "hit") return 0.06;
  let share = P.kind === "drag" ? 0.4 : P.kind === "dive" ? 0.15 : lerp(0.12, 0.35, P.prone);
  // Stopped short, he has no ground left to step on.
  if (P.checked > 0) share *= 1 - 1.5 * P.checked;
  return Math.max(0, Math.min(P.drive + share * P.drop, P.total - 0.32));
}
// A foot swung from one place to another round its hip `o`, so that it
// never cuts through the hip.
function swing(o, from, to, w, rise) {
  const h = ease((w - 0.05) / 0.95), a = sub(from, o), b = sub(to, o), la = len(a), lb = len(b);
  // Round under the hip where the two lie opposite.
  const c = mix(mul(a, 1 / (la || 1)), mul(b, 1 / (lb || 1)), h), cl = len(c);
  c[2] -= 0.5 * sat(1 - cl);
  const n = norm(c, norm(b));
  const p = madd(o, n, lerp(la, lb, h) * lerp(0.75, 1, sat(cl * 1.2)));
  p[2] = Math.max(lerp(p[2], lerp(from[2], to[2], ease(w)), 0.3), lerp(from[2], 0.18, ease(w / 0.2))) + rise * ease(w / 0.2) * (1 - ease((w - 0.72) / 0.28));
  return p;
}

function carrierLimbs(P, C, B, f, legs = false) {
  const S = P.S, k = B.k, kind = P.kind, hit = kind === "hit", drag = kind === "drag";
  const hip = B.q[1], chest = B.q[4];
  const moving = sat(P.speed / 3.5);
  const lt = flatDir(f.yaw + Math.PI / 2), fv = flatDir(P.F);
  const hl = leftOf(hip), back = 1 - P.prone;
  const offAt = carrierOff(P), span = clamp((P.total - offAt) * 0.95, 0.32, hit || kind === "dive" ? 0.55 : 0.45);
  for (const L of SIDES) {
    const st = stepped(P, C, P.men[0], L.i);
    const o = B.p[L.leg.a];
    let foot = footOf(st, o, k), gone = 0;
    const top = sat(0.5 + hl[2] * L.sg * 1.5); // 1 for the upper leg
    const v = P.u[L.i ? 6 : 8], odd = L.i === (P.u[9] < 0.5 ? 0 : 1) ? 1 : 0;
    // A hard hit takes his feet off the ground.
    if (hit) {
      const off = sat((C.age - offAt + 0.06 - 0.05 * odd) / 0.3);
      const air = [f.pos[0] + lt[0] * 0.17 * L.sg * k - fv[0] * 0.32, f.pos[1] + lt[1] * 0.17 * L.sg * k - fv[1] * 0.32, 0.105 * k + 0.3 * (odd ? 1 : 0.6)];
      foot = liftOff(foot, air, off, 0.06);
      gone = ease(off);
    }
    // Lying: one knee drawn up, the other leg longer. They land straighter
    // and draw in as he settles.
    const bendK = clamp(lerp(lerp(0.2, 0.75, odd), lerp(0.25, 0.85, top), Math.abs(hl[2])) * (0.8 + 0.4 * v), 0, 1) * lerp(0.25, 1, ease((C.g + 0.02) / 0.36));
    const kick = (hit ? 0.55 : kind === "dive" ? 0.35 : 0.3 + 0.15 * P.rush) * bump((C.t - P.t1 + 0.2) / (0.2 + P.settle)) * (odd ? 1 : 0.55);
    const lying = lyingFoot(o, hip, L.sg, k, lerp(0.96, 0.6, bendK), 0.08 + 0.12 * v + 0.1 * back, 0.05 + 0.42 * bendK, lerp(0.9, 0.45, top * Math.abs(hl[2])));
    lying[2] += kick * (0.45 + 0.55 * back) * k;
    lying[0] += fv[0] * kick * (0.25 - 0.5 * back); lying[1] += fv[1] * kick * (0.25 - 0.5 * back);
    // One knee touches first going forward or sideways.
    const first = L.sg === (P.relF >= 0 ? 1 : -1) ? sat((P.prone - 0.25) / 0.3) : 0;
    const w = sat((C.age - offAt + 0.04 + 0.05 * first) / span);
    let to = lying;
    if (first > 0) {
      const under = [o[0] - fv[0] * 0.65 * k, o[1] - fv[1] * 0.65 * k, 0.14 * k];
      to = mix(lying, under, bump((w - 0.1) / 0.9) * first * 0.75);
    }
    if (drag && first < 0.5) {
      // The other leg reaches on for one more step.
      const reach = [o[0] + fv[0] * 0.2 * k, o[1] + fv[1] * 0.2 * k, 0.2 * k];
      to = mix(to, reach, bump(w) * 0.5);
    }
    const at = w > 0 ? swing(o, foot, to, w, (0.14 + 0.14 * back) * k) : foot;
    leg(B, L, at, C.tw[L.i], st.yaw + 0.15 * L.sg, 0.4 * heel(st) * moving, Math.max(ease(w), hit ? gone * 0.6 : 0), 0.5);
  }

  if (legs) return;
  // Ball arm.
  const G = kind === "sack" ? CRADLE : TUCK;
  const tight = ramp(C.age, 0, 0.2);
  const off = kind === "sack" ? [0.02 * tight, -0.06 * tight, -0.03 * tight] : [0.05 * tight + 0.06 * P.prone * C.e, 0.04 * tight + 0.06 * P.prone * C.e, -0.03 * P.prone * C.e];
  holdBall(B, G, off, C.tw[3]);
  const ball = add(B.p[20], mul(axes(B.q[20], ...G.socket.p), k));

  // Free arm.
  const L = SIDES[0], sh = B.p[L.arm.a], T = P.men[1];
  const pump = add(sh, mul(axes(chest, 0.1, -0.34, 0.2 + (drag ? 0.3 : 0.2) * f.sw * (drag ? 1 : moving)), k));
  // Toward the tackler, inside what the left arm reaches.
  const rel = clamp(wrap(T.bearing - P.head), -0.5, 1.6);
  const shove = add(sh, mul(axes(chest, 0.4 * Math.sin(rel) + 0.05, -0.15, 0.4 * Math.cos(rel) + 0.08), k));
  const front = sat(Math.cos(wrap(T.bearing - P.head)) + 0.6) * sat(Math.sin(wrap(T.bearing - P.head)) + 1);
  let hand = mix(pump, shove, (drag ? 0.2 : 0.7) * front * ramp(C.age, -0.03, 0.15));
  const cover = add(ball, mul(axes(chest, 0.08, 0.03, 0.05), k));
  // The hand is out for the ground a moment before he lands.
  const out = ease((C.t - (P.t1 - Math.min(drag ? 0.36 : 0.42, P.total * 0.7))) / 0.2);
  const cov = kind === "sack" ? 1 : Math.min(1, S.cover + (P.low ? 0.3 : 0.6) * C.pile) * ramp(C.age, 0, 0.2) * (1 - out);
  hand = mix(hand, cover, cov);
  // Reaching for the ground, or flung out going over backward.
  const b0 = add(sh, mul(axes(chest, 0.28, 0.15, 0.45), k));
  const brace = [b0[0] + fv[0] * 0.32 * k, b0[1] + fv[1] * 0.32 * k, Math.max(0.08 * k, Math.min(b0[2], sh[2] - 0.5 * k))];
  const flung = add(sh, mul(axes(chest, 0.55, -0.05, 0.25), k));
  flung[2] = Math.max(0.1 * k, Math.min(flung[2], sh[2] + 0.15 * k));
  const fling = hit ? Math.max(out, ease((C.age - 0.02) / 0.2) * 0.8) : out;
  const reachW = fling * (kind === "sack" ? 0 : 1);
  let h2 = mix(hand, mix(flung, brace, ramp(P.prone, 0.2, 0.6)), reachW);
  // At rest on the turf beside him.
  const restAt = add(sh, mul(axes(chest, lerp(0.45, 0.38, P.prone), lerp(-0.2, 0.3, P.prone) + 0.2 * (P.u[2] - 0.5), lerp(0.15, 0.35, P.prone)), k));
  const rest = atZ(restAt, 0.08 * k + 0.5 * Math.max(0, Math.min(restAt[2], sh[2]) - 0.08 * k) * (1 - Math.abs(Math.cos(P.relR))));
  h2 = kind === "sack" ? mix(cover, rest, (P.u[5] < 0.5 ? 0.7 : 0) * f.settle) : mix(h2, rest, 0.5 * ease((C.t - P.t1 + 0.12) / 0.2) + 0.5 * f.settle);
  arm(B, L, { at: h2, n: mix(axes(chest, -1, 0, 0), [0, 0, -1], reachW * 0.7), track: C.arms, curl: lerp(0.45, 0.2, reachW) });
}

// ---- A tackler.
// Share of the carrier's turn the man holding him goes round with.
const carried = (P, m) => (m.lead ? (P.kind === "wrap" ? 0.3 : P.kind === "hit" ? 0 : 0.2) : 0);
// Where round the carrier he holds on at this moment.
function bearingOf(P, C, m) {
  // Carried part way round as the carrier turns, and drawn to his side.
  let b = m.bearing + P.turn * carried(P, m) * C.turned;
  if (m.lead && P.kind === "drag") b += m.swing * 0.6 * ease(C.u / 0.7);
  return b;
}

function restOf(P, m) {
  const k = m.k, fx = Math.cos(P.F), fy = Math.sin(P.F);
  const ox = P.spot[0] / P.scale + fx * P.rest, oy = P.spot[1] / P.scale + fy * P.rest;
  return [ox + fx * m.along - fy * m.across, oy + fy * m.along + fx * m.across, (0.2 + (m.build === "lineman" ? 0.05 : 0) + 0.03 * m.over) * k];
}

// Drag: he hangs on up high, then slides down the legs.
const slipOf = (u) => ease((u - 0.46) / 0.44);

const HELD = { f: 0, e: 0, z: 0, g: 0 };

// How far down this tackler is: `f` through his fall, `e` how far over,
// `z` how far his hips have dropped.
function downOf(P, C, m) {
  if (P.held) return HELD;
  if (m.lead) {
    if (P.kind === "drag") {
      const f = sat((C.u - 0.5) / 0.5), e = 0.6 * ease(f / 0.8) + 0.4 * ease((f - 0.3) / 0.7);
      return { f, e, z: ease(f), g: C.g };
    }
    // A diver is on the ground well before the man he tripped.
    if (P.kind === "dive") { const T = clamp(P.total * 0.5, 0.35, 0.5), f = sat(C.age / T), e = topple(f); return { f, e, z: e, g: Math.max(0, C.age - T) }; }
    const lag = P.kind === "hit" ? 0 : 0.03, f = sat((C.t - P.fallT - lag) / (P.drop - lag));
    return { f, e: tipOf(P, f), z: sinkOf(P, f), g: C.g };
  }
  const [start, end] = m.goes;
  const f = sat((C.t - start) / (end - start));
  return { f, e: spun(f), z: lerp(topple(f), sinkOf(P, f), 0.6), g: Math.max(0, C.t - end) };
}
// When a tackler's feet leave the ground, in seconds after he joined.
function tacklerOff(P, m) {
  if (P.held) return Math.max(0.3, P.t1 - m.from);
  if (m.lead) {
    if (P.kind === "dive") return 0;
    if (P.kind === "drag") return 0.48 * P.total;
    if (P.kind === "hit") return P.drive + 0.22 * P.drop;
    return P.drive + 0.25 * P.drop;
  }
  const [start, end] = m.goes;
  return (m.stays ? end + 0.1 : start + 0.2 * (end - start)) - m.from;
}

function tacklerPose(P, C, m, B, K, others, bare = false) {
  const k = B.k, kind = P.kind, lead = m.lead;
  const age = Math.max(0, C.t - m.from);
  const W = downOf(P, C, m), e = m.stays ? W.e * 0.4 : W.e, ez = m.stays ? W.z * 0.4 : W.z;
  const settle = ease(W.g / P.settle);
  const ph = gait(P, C, m.phase, 1.15), sw = Math.sin(ph * TAU);
  const b = bearingOf(P, C, m), out = flatDir(b), face = b + Math.PI;
  const gc = girth(K.build), gt = girth(m.build);
  const drag = lead && kind === "drag", dive = lead && kind === "dive", hit = lead && kind === "hit";
  const ride = m.ride || 0;

  // Holding on.
  let gripH = m.grip;
  if (drag) gripH = lerp(m.grip, -0.42, slipOf(C.u));
  if (dive) gripH = lerp(0.05, -0.3, ease(W.f));
  if (lead && kind === "wrap") gripH -= 0.04 * ease(C.u);
  const hold = spine(K, Math.max(gripH, -0.15));
  const sIn = lead ? ease(C.u / 0.6) : ease(age / 0.4);
  const tilt = lerp(m.lean[0], m.lean[1], sIn) + 0.03 * sw;
  const leftT = flatDir(face + Math.PI / 2), hs = m.hs, sq = P.held ? 0.35 : 1;
  const kup = upOf(K.q[3]), facing = dot(fwdOf(K.q[3]), out);
  const depth = (facing > 0 ? lerp(gc.half, gc.front, facing) : lerp(gc.half, gc.back, -facing)) * K.k;

  // Lying. Before the carrier has arrived the place travels with him.
  const rest = restOf(P, m), axis = m.axis, sideC = m.sideC;
  let posR = [rest[0] + C.cx - P.spot[0] / P.scale + C.ox, rest[1] + C.cy - P.spot[1] / P.scale + C.oy, rest[2]];
  if (m.stays) posR = [posR[0] - Math.cos(axis) * 0.25, posR[1] - Math.sin(axis) * 0.25, 0.62 * k];
  else {
    // He lands further over the carrier and slides off to his side.
    const g = dive ? C.g : W.g, offC = 0.14 * (1 - ease((g + 0.06) / 0.36)) * ramp(W.f, 0.5, 0.95);
    const sx = -Math.sin(axis) * sideC, sy = Math.cos(axis) * sideC;
    posR[0] += sx * offC; posR[1] += sy * offC;
    posR[2] += (0.06 * m.over * (1 - settle) + 0.03 * bump(W.g / 0.25)) * k;
  }
  // Part way onto the side nearer the carrier.
  const rollIn = m.stays ? 0.1 : lerp(0.2 + 0.15 * m.over, 0.7 + 0.3 * ((m.phase * 5) % 1), ease((W.g + 0.04) / 0.34)) + 0.15 * bump((W.g - 0.1) / (P.settle - 0.05));
  const tiltR = m.stays ? 0.6 : 1.44 - 0.08 * m.over + 0.08 * settle;

  // Between the two. Riding him down, he stays on the carrier's ribs.
  const wr = drag ? e : ease(W.f * 1.05), wrot = m.stays ? wr * 0.8 : lerp(wr, e, ride);
  // Turned and tipped by angle, so a long turn keeps to one way round.
  const toward = face + (m.turnBy + wrap(axis - face - m.turnBy)) * wrot;
  const yaw = toward + lerp(hs * 0.1 * sq, sideC * rollIn, wrot);
  const tiltN = lerp(tilt, tiltR, wrot);
  const chest = bent(leaned(yaw, toward, tiltN), lerp(0.08, 0.1, wrot), 0, lerp(-hs * 0.18 * sq, sideC * 0.15, wrot));
  const hip = leaned(yaw, toward, lerp(tilt * 0.8, tiltR + 0.06, wrot));
  // Head up and slipped to the side of the man.
  const slip = (drag || dive ? 0.3 : 0.6) * (1 - wrot) * sq;
  const head = bent(leaned(yaw, toward + hs * 0.9 * (1 - wrot), lerp(tilt * (P.held ? 0.4 : 0.6), tiltR, wrot)), lerp(P.held ? -0.12 : -0.05, -0.2 + 0.15 * settle, wrot), hs * slip, lerp(hs * 0.45 * sq, sideC * 0.6, wrot));

  // His shoulders meet the carrier, offset so one shoulder leads.
  const gapC = depth + gt.chestFront * k * (lead ? 0.4 : 0.55);
  const aside = (hit ? 0.24 : drag || dive ? 0.16 : 0.2) * k + (lead ? 0 : 0.06);
  // Over the top of him as he goes down.
  const side = ride > 0 ? norm(add(out, [0, 0, 1.1 * ride * e * e])) : out;
  const meet = madd(madd(hold, side, gapC), leftT, hs * aside);
  meet[2] += (dive ? 0.16 : drag ? 0.14 : hit ? 0.06 : 0.08) * k * (1 - 0.6 * ride * e);
  const stand = upOf(leaned(face + hs * 0.1, face, tilt * 0.92));
  let posS = madd(meet, ride > 0 ? norm(mix(stand, upOf(slerp(hip, chest, 0.6)), ride)) : stand, -0.52 * k);
  const floorS = lerp((dive ? 0.7 : drag ? 0.82 : 0.74) * k, rest[2], ride * ez);
  if (posS[2] < floorS) {
    // Too low to stand: step the hips back instead.
    const dz = meet[2] - floorS, hz = Math.sqrt(Math.max(0.06, 0.27 * k * k - dz * dz));
    const hz0 = Math.hypot(posS[0] - meet[0], posS[1] - meet[1]), more = Math.min(0.4 * k, Math.max(0, hz - hz0)) * (1 - ride * ez);
    posS = [posS[0] + out[0] * more, posS[1] + out[1] * more, floorS];
  }
  // Hips kept low under the drive, as he arrived.
  if (P.held) posS[2] = (0.95 - 0.05 * ease(C.u / 0.8)) * k;
  const top = (P.held ? 1.1 : hit ? 0.86 : lead ? 0.9 : 0.96) * k, over = posS[2] - top;
  posS[2] = (over > 0.08 ? top : over < -0.08 ? posS[2] : top - ((0.08 - over) ** 2) / 0.32) + 0.012 * sw;

  // He goes over with the carrier, swinging round him.
  const wpos = drag ? ease((C.u - 0.5) / 0.5) : lerp(ease(W.f), ease((W.f - 0.4) / 0.6), ride);
  const c0 = K.p[1];
  const a0 = Math.atan2(posS[1] - c0[1], posS[0] - c0[0]), r0 = Math.hypot(posS[0] - c0[0], posS[1] - c0[1]);
  const a1 = Math.atan2(posR[1] - c0[1], posR[0] - c0[0]), r1 = Math.hypot(posR[0] - c0[0], posR[1] - c0[1]);
  const arc = m.arc + wrap(a1 - a0 - m.arc);
  const aa = a0 + arc * wpos, rr = lerp(r0, r1, wpos) + 0.1 * bump(wpos) * sat(Math.abs(m.arc) - 0.6);
  let pos = [c0[0] + Math.cos(aa) * rr, c0[1] + Math.sin(aa) * rr, lerp(posS[2], posR[2], lerp(ez, wpos, ride))];
  if (ride > 0) pos = mix(pos, [lerp(posS[0], posR[0], wpos), lerp(posS[1], posR[1], wpos), pos[2]], lead ? ride : ride * (1 - sat((Math.abs(m.arc) - 0.4) / 0.6)));
  if (dive) pos[2] += 0.08 * bump(W.f * 1.4);
  else if (ride > 0) {
    // Never floating above the man he rides down.
    const cap = Math.max(c0[2] + 0.14 * k, posR[2] + 0.12 * k), d = pos[2] - cap;
    if (d > -0.1) pos[2] = lerp(pos[2], d > 0.1 ? cap : cap - ((0.1 - d) ** 2) / 0.4, ease(W.f / 0.3));
  }

  const f = { pos, hip, chest, head, yaw };
  trunk(B, f);
  if (others) {
    snug = lead ? lerp(0.8, 0.9, e) : 0.88;
    core(B, CA);
    const moved = [0, 0, 0];
    for (let q = 0; q < others.length; q++) separate(others[q], moved, out, e);
    return moved;
  }
  if (C.off) {
    f.pos = add(f.pos, C.off); moveTrunk(B, f);
    if (f.pos[2] < 0.75 * k) { const up = liftFor(B); if (up > 1e-4) { f.pos = [f.pos[0], f.pos[1], f.pos[2] + up]; moveTrunk(B, f); } }
  }
  if (bare === true) return B;
  if (bare) {
    // Where his feet would stand: driving legs reach back behind the hips,
    // one ahead of the other.
    const hl = leftOf(B.q[1]);
    return {
      hip: SIDES.map((L) => B.p[L.leg.a].slice()), yaw,
      at: SIDES.map((L) => {
        const o = B.p[L.leg.a], trail = (0.1 + (hit ? 0.5 : 0.32) * tiltN) * k + (L.sg === hs ? -0.14 : 0.14);
        const a = [o[0] + out[0] * trail + leftT[0] * 0.08 * L.sg * k, o[1] + out[1] * trail + leftT[1] * 0.08 * L.sg * k];
        if (!m.stays) return a;
        const g = L.i ? 0.5 : -0.3;
        return [lerp(a[0], o[0] - Math.cos(axis) * g + hl[0] * 0.12 * L.sg, ease(W.f)), lerp(a[1], o[1] - Math.sin(axis) * g + hl[1] * 0.12 * L.sg, ease(W.f))];
      }),
    };
  }

  // Legs.
  const offAt = tacklerOff(P, m), endAt = (lead ? P.t1 : m.goes[1]) - m.from;
  const off = P.held ? 0 : dive ? 0.5 + 0.5 * sat(age / 0.2) : sat((age - offAt + 0.04) / clamp((endAt - offAt) * 0.9, 0.36, 0.46));
  const free = m.stays ? ease(W.f) * 0.25 : ease(off);
  for (const L of SIDES) {
    const st = stepped(P, C, m, L.i);
    const o = B.p[L.leg.a];
    const foot = footOf(st, o, k);
    if (m.stays) { leg(B, L, foot, C.tw[L.i], st.yaw, 0.3 + 0.15 * heel(st), free, 0.6); continue; }
    const inner = L.sg === sideC;
    // Straight through the drive; one knee draws up as he settles.
    const bendK = (inner ? 0.3 : 0.85) * lerp(0.12, 1, ease((W.g + 0.02) / 0.36)) * (0.8 + 0.4 * ((m.phase * 7) % 1));
    const lying = lyingFoot(o, B.q[1], L.sg, k, lerp(1.0, 0.64, bendK), inner ? 0.12 : 0.14, 0.02 + 0.4 * bendK, lerp(0.4, inner ? 0.8 : 0.55, ease((W.f - 0.3) / 0.7)));
    // Legs trail out behind him, one still driving.
    const air = dive ? (1 - ease((W.f - 0.4) / 0.6)) * 0.35 : drag ? (1 - ease((C.u - 0.75) / 0.25)) * 0.2 : (hit ? 0.16 : 0.08) * bump((W.f - 0.2) / 0.8);
    lying[2] += (air * (L.i ? 1 : 0.5) + 0.22 * bump((W.g + 0.06) / 0.4) * (inner ? 0.4 : 1)) * k;
    const at = dive ? mix(foot, lying, ease(off)) : off > 0 ? swing(o, foot, lying, off, 0.12 * k) : foot;
    leg(B, L, at, C.tw[L.i], st.yaw, (hit ? 0.45 : 0.3) + 0.2 * heel(st), free, 0.6);
  }

  // Arms round the carrier.
  const ch = B.q[4], cf = fwdOf(ch);
  const grab = ease((age + 0.08) / (lead ? 0.14 : 0.2));
  const loosen = ease(((dive ? C.g : W.g) - 0.02) / 0.4);
  const mid0 = spine(K, Math.max(gripH, -0.1));
  // The side of the carrier he is on, steadied by where he came from and,
  // once down, by the sky.
  const rel = sub(B.p[4], mid0);
  const mid = square(add(add(rel, mul(out, 0.35 * (1 - 0.6 * e))), [0, 0, 0.45 * e]), kup, mul(cf, -1));
  const across = norm(cross(mid, kup)); // to his left as he faces the carrier
  const give = dive ? ease((C.f - 0.2) / 0.8) : drag ? ease((C.u - 0.9) / 0.3) : ease((W.f - 0.6) / 0.5);
  if (P.held) {
    // Reaching round either side of the lens, below the face.
    const fw = flatDir(face), shut = ease((age + 0.05) / 0.3), pump = 0.03 * sw;
    for (const L of SIDES) {
      const sh = B.p[L.arm.a], wide = (lerp(0.3, 0.1, shut) + (L.sg === hs ? 0.02 : 0)) * L.sg * k, fore = lerp(0.42, 0.58, shut) * k;
      const at = [sh[0] + fw[0] * fore + leftT[0] * wide, sh[1] + fw[1] * fore + leftT[1] * wide, sh[2] - (0.2 - 0.04 * shut + pump * L.sg) * k];
      arm(B, L, { at, f: norm([fw[0] - leftT[0] * L.sg * 0.4, fw[1] - leftT[1] * L.sg * 0.4, 0.1]), n: mul(leftT, -L.sg), track: C.arms, curl: lerp(0.25, 0.5, shut) });
    }
    B.socket = null;
    return done(B);
  }
  for (const L of SIDES) {
    const sh = B.p[L.arm.a];
    const hh = gripH + (L.sg === hs ? 0.05 : -0.05) - (dive ? 0.06 : drag ? lerp(0, 0.06, slipOf(C.u)) : hit ? -0.16 : 0.0);
    let c = spine(K, hh);
    const thigh = sat((-hh - 0.02) * 5);
    if (thigh > 0) {
      const T = SIDES[m.thigh];
      c = mix(c, mix(K.p[T.leg.a], K.p[T.leg.b], sat(-hh * 2.2)), thigh);
    }
    const sd = mul(across, m.wrapSign * L.sg);
    const rad = lerp(gc.half + 0.04, 0.15, thigh) * K.k;
    // From reaching in at his sides to locked behind him.
    const round = lerp(0.9, 2.3, grab) - 0.8 * loosen - 0.6 * give;
    const dirH = add(mul(mid, Math.cos(round)), mul(sd, Math.sin(round)));
    let at = madd(c, dirH, rad);
    // Out of reach, the hand stays on the near side.
    const near = madd(c, norm(add(mid, mul(sd, 0.6))), rad);
    const far = sat((len(sub(c, sh)) - 0.62 * k) / 0.4);
    if (far > 0) at = mix(at, near, far);
    const inner = L.sg === sideC;
    const slack = add(sh, mul(axes(ch, L.sg * 0.3, inner ? 0.05 : -0.1, 0.36), k));
    const slackAt = atZ(slack, Math.max(0.09 * k, Math.min(slack[2], 0.3 * k)));
    at = mix(at, slackAt, inner ? 0.2 * give + 0.25 * loosen : 0.4 * give + 0.45 * loosen);
    if (m.stays) at = mix(at, add(sh, mul(axes(ch, L.sg * 0.1, -0.45, 0.25), k)), ease(W.g / 0.4));
    if (!C.arms) { arm(B, L, { at }); continue; }
    const tang = add(mul(mid, -Math.sin(round)), mul(sd, Math.cos(round)));
    arm(B, L, { at, f: tang, n: mul(dirH, -1), track: C.arms, curl: lerp(0.3, 0.65, grab) });
  }
  B.socket = null;
  return done(B);
}

// Moves a tackler's trunk off another's where the two overlap.
// Pads give while they grapple; lying, the bodies keep more room.
let snug = 0.8;
// A trunk's capsules, each with the box round it, and the box round all.
function core(P, out = null) {
  const S = SHAPES[P.build];
  if (!out) { out = []; out.box = [0, 0, 0, 0, 0, 0]; for (let i = 0; i < 5; i++) out.push({ a: [0, 0, 0], b: [0, 0, 0], r: 0, r0: 0, box: [0, 0, 0, 0, 0, 0] }); }
  const all = out.box;
  for (let d = 0; d < 3; d++) { all[d] = Infinity; all[d + 3] = -Infinity; }
  for (let i = 0; i < 5; i++) {
    const c = S[i], o = out[i];
    P.atTo(o.a, c.bone, c.a); P.atTo(o.b, c.bone, c.b); o.r0 = c.r * P.k;
    for (let d = 0; d < 3; d++) {
      const lo = (o.box[d] = Math.min(o.a[d], o.b[d])), hi = (o.box[d + 3] = Math.max(o.a[d], o.b[d]));
      if (lo - o.r0 < all[d]) all[d] = lo - o.r0;
      if (hi + o.r0 > all[d + 3]) all[d + 3] = hi + o.r0;
    }
  }
  return out;
}
const apart = (A, B, x, y, z, r) => A[0] + x - B[3] > r || B[0] - A[3] - x > r || A[1] + y - B[4] > r || B[1] - A[4] - y > r || A[2] + z - B[5] > r || B[2] - A[5] - z > r;
const CA = core(new Pose("receiver")), MOVED = { a: [0, 0, 0], b: [0, 0, 0], r: 0 };
// `CB`: the other trunk's capsules. Returns how far `CA` is moved.
function separate(CB, off, out, e) {
  for (let it = 0; it < 4; it++) {
    const x = off[0], y = off[1], z = off[2];
    if (apart(CA.box, CB.box, x, y, z, 0)) break;
    let px = 0, py = 0, pz = 0, most = 0;
    for (let i = 0; i < 5; i++) {
      const A = CA[i], ra = A.r0 * (i === 4 ? 0.7 : snug);
      let set = false;
      for (let j = 0; j < 5; j++) {
        const B = CB[j];
        B.r = B.r0 * (j === 4 ? 0.7 : snug);
        if (apart(A.box, B.box, x, y, z, ra + B.r + 1e-6)) continue;
        if (!set) {
          set = true; MOVED.r = ra;
          for (let d = 0; d < 3; d++) { MOVED.a[d] = A.a[d] + off[d]; MOVED.b[d] = A.b[d] + off[d]; }
        }
        const o = overlapNow(MOVED, B);
        if (o.depth <= 0) continue;
        let nx = out[0], ny = out[1], nz = out[2];
        if (o.l > 1e-4) { const k = 1 / o.l; nx = (o.p[0] - o.q[0]) * k; ny = (o.p[1] - o.q[1]) * k; nz = (o.p[2] - o.q[2]) * k; }
        // Apart along the ground while up; over the top once down.
        const dx = nx + out[0] * 0.4, dy = ny + out[1] * 0.4, dz = (Math.max(0, nz) * 0.6 + 0.15) * e, l = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (l > 1e-9) { px += (dx / l) * o.depth; py += (dy / l) * o.depth; pz += (dz / l) * o.depth; } else pz += o.depth;
        most = Math.max(most, o.depth);
      }
    }
    if (most < 1e-3) break;
    const l = Math.sqrt(px * px + py * py + pz * pz), by = Math.min(most, 0.12) * 0.7;
    if (l > 1e-9) { off[0] += (px / l) * by; off[1] += (py / l) * by; off[2] += (pz / l) * by; } else off[2] += by;
  }
}

// Settles what depends on the finished layout, so that no choice flips
// part way through.
export function prepare(P) {
  P.cycle = Math.max(P.S.stride, (2 * P.speed) / Math.max(1.2, 2.8 - P.S.churn));
  const ox = P.spot[0] / P.scale + Math.cos(P.F) * P.rest, oy = P.spot[1] / P.scale + Math.sin(P.F) * P.rest;
  for (const m of P.men) {
    if (!m.i) continue;
    const r = restOf(P, m), face = m.bearing + Math.PI, lt = flatDir(face + Math.PI / 2);
    const d = (r[0] - ox) * lt[0] + (r[1] - oy) * lt[1];
    if (!m.lead) {
      // Down with the others, or as soon after as a late arrival can be.
      const start = Math.max(P.fallT + 0.03 * (m.i - 1), m.from + 0.08);
      m.goes = [start, Math.max(start + 0.42, Math.min(P.t1 + 0.05, start + clamp(P.drop, 0.42, 0.65)))];
    }
    m.hs = Math.abs(d) > 0.08 ? Math.sign(d) : P.side;
    m.swing = m.lead ? wrap(P.travel + Math.PI - m.lie * 0.55 - m.bearing) : 0;
    const held = m.bearing + (m.lead ? P.turn * carried(P, m) + (P.kind === "drag" ? 0.6 * m.swing : 0) : 0);
    m.arc = wrap(Math.atan2(r[1] - oy, r[0] - ox) - held);
    const toC = Math.atan2(oy + Math.sin(P.F) * 0.3 - r[1], ox + Math.cos(P.F) * 0.3 - r[0]);
    m.sideC = Math.sign(wrap(toC - m.axis)) || -m.lie;
    m.turnBy = wrap(m.axis - held - Math.PI);
    // The carrier's thigh nearer him.
    m.thigh = Math.sin(wrap(m.bearing - P.head)) >= 0 ? 0 : 1;
    m.wrapSign = 1;
  }
  return P;
}

// ---- Corrections laid out once over the expected path and smoothed, so
// that keeping bodies apart and limbs out of the turf never jumps.
const RATE = 15;
// Most samples worked out for one man in each pass. Ordinary struggles
// stay under these; a very long one is sampled more sparsely.
const MOST_APART = 36, MOST_STEPS = 60, MOST_LIMBS = 42;
function blur(v, n, dim, passes, wide) {
  let a = Float32Array.from(v), b = new Float32Array(v.length);
  const w = (wide + 1) * (wide + 1);
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < n; i++) for (let d = 0; d < dim; d++) {
      let s = 0;
      for (let j = -wide; j <= wide; j++) {
        const q = i + j < 0 ? 0 : i + j > n - 1 ? n - 1 : i + j;
        s += a[q * dim + d] * (wide + 1 - Math.abs(j));
      }
      b[i * dim + d] = s / w;
    }
    const c = a; a = b; b = c;
  }
  return a;
}
// Spreads each peak over its neighbours before blurring.
function spread(v, n, dim, wide) {
  const o = new Float32Array(v.length);
  const size = new Float64Array(n);
  for (let i = 0; i < n; i++) for (let d = 0; d < dim; d++) size[i] += v[i * dim + d] ** 2;
  for (let i = 0; i < n; i++) {
    let best = i, bs = size[i];
    for (let j = Math.max(0, i - wide); j <= Math.min(n - 1, i + wide); j++) { const s = size[j]; if (s > bs) { bs = s; best = j; } }
    for (let d = 0; d < dim; d++) o[i * dim + d] = v[best * dim + d];
  }
  return o;
}
function sample(v, n, dim, u, out) {
  const x = clamp(u * RATE, 0, n - 1), i = Math.min(n - 2, Math.floor(x)), w = x - i;
  for (let d = 0; d < dim; d++) out[d] = lerp(v[i * dim + d], v[(i + 1) * dim + d], w);
  return out;
}

// The same along a curve, for what moves fast.
function curve(v, n, dim, u, out) {
  const x = clamp(u * RATE, 0, n - 1), i = Math.min(n - 2, Math.floor(x)), w = x - i, w2 = w * w;
  const a = Math.max(0, i - 1) * dim, b = i * dim, c = b + dim, e = Math.min(n - 1, i + 2) * dim;
  for (let d = 0; d < dim; d++) {
    const p0 = v[a + d], p1 = v[b + d], p2 = v[c + d], p3 = v[e + d];
    out[d] = p1 + 0.5 * w * (p2 - p0 + w * (2 * p0 - 5 * p1 + 4 * p2 - p3) + w2 * (3 * (p1 - p2) + p3 - p0));
  }
  return out;
}

// What is worked out for one plan's layout, kept for whoever joins later.
function layFor(P) {
  // Long enough for the latest man who could still join, so that one more
  // joining changes nothing for the others.
  const n = Math.max(4, Math.ceil((P.total + 1.1 + P.settle + 0.3) * RATE) + 1);
  const bodies = [], clocks = [], carrier = [], cores = [], knees = [], fix = [];
  const L = { n, fix, bodies, clocks, carrier, cores, knees, men: [] };
  L.clock = (i) => {
    let C = clocks[i];
    if (!C) {
      const t = P.t0 + i / RATE, E = pathAt(P, t);
      C = clocks[i] = clock(P, t, E[0], E[1]);
      C.pile = 0;
    }
    return C;
  };
  // The carrier's trunk at sample i, put on bodies[0].
  L.at = (i) => {
    let K = carrier[i];
    if (!K) {
      const B = bodies[0], f = carrierTrunk(P, L.clock(i));
      trunk(B, f);
      K = carrier[i] = { f, p: B.p.slice(), q: B.q.slice(), yaw: B.yaw, root: B.root, core: core(B) };
    }
    return K;
  };
  return L;
}
function putOn(B, K) {
  for (let i = 0; i < B.p.length; i++) { B.p[i] = K.p[i]; B.q[i] = K.q[i]; }
  B.yaw = K.yaw; B.root = K.root;
  return K.f;
}

// When everyone up to man `j` has come to rest.
function stillAt(P, j) {
  let t = P.t1;
  for (let q = 2; q <= j; q++) t = Math.max(t, P.men[q].goes[1], P.men[q].from + 0.4);
  return t + Math.max(P.settle + 0.1, 0.6);
}

// Lays out man `j`, after those before him. Gives way now and then, so
// that the work can be spread.
function* layMan(L, P, j) {
  const { n, fix, bodies } = L, m = P.men[j], K = bodies[0];
  const F = { off: new Float32Array(n * 3), tw: new Float32Array(n * 4), arms: new Float32Array(n * 12) };
  const zero = [0, 0, 0, 0], off = [0, 0, 0];
  // Bodies apart, each from those before him.
  if (j) {
    const v = F.off, i0 = clamp(Math.ceil((m.from - P.t0 - 1 / RATE) * RATE), 0, n - 1);
    const i1 = clamp(Math.ceil((stillAt(P, j) - P.t0) * RATE), i0, n - 1);
    const others = [];
    const by = Math.max(1, Math.ceil((i1 - i0) / MOST_APART));
    for (let i = i0, was = i0; ; i = Math.min(i1, i + by)) {
      const C = L.clock(i), A = L.at(i);
      putOn(K, A);
      others.length = 0;
      others.push(A.core);
      for (let q = 1; q < j; q++) {
        if (C.t < P.men[q].from - 1 / RATE) continue;
        const row = L.cores[q] || (L.cores[q] = []);
        if (!row[i]) {
          C.off = sample(fix[q].off, n, 3, C.age, off);
          row[i] = core(tacklerPose(P, C, P.men[q], bodies[q], K, null, true));
        }
        others.push(row[i]);
      }
      v.set(tacklerPose(P, C, m, bodies[j], K, others), i * 3);
      for (let q = was + 1; q < i; q++) for (let d = 0; d < 3; d++) v[q * 3 + d] = lerp(v[was * 3 + d], v[i * 3 + d], (q - was) / (i - was));
      was = i;
      if (i >= i1) break;
      if ((i - i0) % (2 * by) === by) yield;
    }
    for (let i = 0; i < i0; i++) v.copyWithin(i * 3, i0 * 3, i0 * 3 + 3);
    for (let i = i1 + 1; i < n; i++) v.copyWithin(i * 3, i1 * 3, i1 * 3 + 3);
    // Lying, he is never held up in the air.
    for (let i = 0; i < n; i++) v[i * 3 + 2] = Math.min(v[i * 3 + 2], lerp(0.04, 0.14, L.clock(Math.min(i, i1)).e));
    F.off = blur(spread(v, n, 3, 2), n, 3, 2, 2);
    yield;
  }
  // Footsteps.
  {
    const until = j ? tacklerOff(P, m) : carrierOff(P), rests = !!m.stays || !!P.held, track = [];
    const span = until + (rests ? 0.5 : 0.2), dt = Math.max(1 / 30, span / MOST_STEPS), cnt = Math.max(3, Math.ceil(span / dt) + 1);
    // Every other one falls on a sample already worked out.
    const even = dt === 1 / 30 && m.from === P.t0;
    for (let i = 0; i < cnt; i++) {
      let C, f;
      if (even && !(i & 1) && i / 2 < n) { C = L.clock(i / 2); f = putOn(K, L.at(i / 2)); }
      else {
        const t = m.from + i * dt, E = pathAt(P, t);
        C = clock(P, t, E[0], E[1]);
        C.pile = 0;
        f = carrierTrunk(P, C);
        trunk(K, f);
      }
      if (!j) track.push(carrierStance(P, K, f));
      else { C.off = sample(F.off, n, 3, C.age, off); track.push(tacklerPose(P, C, m, bodies[j], K, null, "stance")); }
      if ((i & 7) === 7) yield;
    }
    const moving = sat(P.speed / 3.5);
    F.steps = laySteps(track, dt, {
      until, rest: rests, k: m.k, reach: (j ? 0.97 : 0.98) * m.k, phase: j ? m.phase : P.phase,
      stride: (j ? 2.4 : P.kind === "drag" ? 2.8 : 2.6) * m.k, churn: Math.max(1.1, P.S.churn),
      lift: lerp(0.1, !j && P.kind === "drag" ? 0.32 : 0.16, moving),
    });
    yield;
  }
  // Knees and elbows clear of the turf, and the arms' paths.
  const was = [0, 0, 0, 0], seen = [[], []], list = [];
  const low = j > 0 && !P.held && ((m.lead && P.low) || m.grip < 0.1);
  const knee = j ? SIDES[m.thigh].leg.b : 0;
  let i0 = 0;
  while (i0 < n && L.clock(i0).t < m.from - 1e-4) i0++;
  // Past his own settling there is nothing more to lay out.
  const over = Math.max(P.t1, m.from + 0.65) + P.settle + 0.3 + 0.2;
  let i1 = i0;
  while (i1 < n && !(P.t0 + i1 / RATE > over)) i1++;
  const gap = Math.max(1, Math.ceil((i1 - i0) / MOST_LIMBS));
  for (let i = i0; i < i1; i += gap) {
    const C = L.clock(i);
    C.tw = zero; C.arms = null; C.steps = fix[0] ? fix[0].steps : F.steps;
    list.length = 0;
    const f = putOn(K, L.at(i));
    if (!j) { noteLimbs(list, SIDES[1].arm); carrierLimbs(P, C, K, f); }
    else {
      if (low) {
        // Only the carrier's thigh is read off his limbs.
        const N = L.knees[i] || (L.knees[i] = (carrierLimbs(P, C, K, f, true), [K.p[SIDES[0].leg.b], K.p[SIDES[1].leg.b]]));
        K.p[knee] = N[m.thigh];
      }
      C.steps = F.steps;
      noteLimbs(list);
      C.off = sample(F.off, n, 3, C.age, off); tacklerPose(P, C, m, bodies[j], K, null);
    }
    noteLimbs(null);
    for (const N of list) {
      if (N.slot === 2 || (j && N.slot === 3)) { seen[N.slot - 2].push(N); continue; }
      const w = was[N.slot];
      let a = clearTwist(N, w);
      if (a === 0) a = w * 0.5 ** gap;
      a = clamp(a, -2.2, 2.2);
      was[N.slot] = a;
      for (let q = i; q < i + gap && q < i1; q++) F.tw[q * 4 + N.slot] = a;
    }
    if ((i & 3) === 3) yield;
  }
  for (let i = i1; i < n; i++) F.tw.copyWithin(i * 4, (i1 - 1) * 4, i1 * 4);
  const one = new Float32Array(n);
  for (let d = 0; d < (j ? 2 : 4); d++) {
    if (d === 2) continue;
    for (let i = 0; i < n; i++) one[i] = F.tw[i * 4 + d];
    const s = blur(spread(one, n, 1, 2), n, 1, 2, 2);
    for (let i = 0; i < n; i++) F.tw[i * 4 + d] = s[i];
  }
  for (let a = 0; a < (j ? 2 : 1); a++) {
    const run = armTrack(seen[a], (j ? 0.14 : 0.21) * gap);
    for (let q = 0; q < run.length; q++) {
      const T = run[q], U = run[Math.min(q + 1, run.length - 1)];
      for (let g = 0; g < gap && i0 + q * gap + g < i1; g++) {
        const o = (i0 + q * gap + g) * 12 + a * 6;
        for (let d = 0; d < 3; d++) { F.arms[o + d] = lerp(T.d[d], U.d[d], g / gap); F.arms[o + 3 + d] = lerp(T.b[d], U.b[d], g / gap); }
      }
    }
  }
  for (let i = 0; i < i0; i++) F.arms.copyWithin(i * 12, i0 * 12, i0 * 12 + 12);
  for (let i = i1; i < n; i++) F.arms.copyWithin(i * 12, (i1 - 1) * 12, i1 * 12);
  F.arms = blur(F.arms, n, 12, 2, 1);
  fix[j] = F; L.men[j] = m;
}

// The same tackle with nobody going down: each tackler drives on through
// to the whistle where he met the carrier. For a camera that stays up
// (lens.js).
export function heldPlan(P) {
  const kind = P.kind === "sack" || P.kind === "gang" ? P.kind : "wrap";
  return {
    ...P, held: true, kind, S: P.low || P.kind === "hit" ? { ...P.S, grip: 0.3, cLean: [8, 12], jolt: 0.18, sway: 0.1, churn: 1.4 } : P.S,
    low: false, over: false, turn: 0, roll: 0, slide: 0, drive: P.total,
    men: P.men.map((m) => (!m.i ? { ...m } : { ...m, stays: false, ride: 0, grip: clamp(m.grip, 0.28, 0.4), lean: [clamp(m.lean[0] * 0.7, 24 * D, 32 * D), clamp(m.lean[1] * 0.7, 30 * D, 36 * D)] })),
  };
}

// What a layout was worked out from, so that the same one asked for again
// (a scrub, a replay in another view, a reset) is not worked out twice.
const KEPT = [], MOST_KEPT = 12;
function keyOf(P) {
  const w = P.way ? [0.2, 0.5, 0.8].map((u) => P.way(u)) : null;
  return JSON.stringify([{ ...P.R, helpers: null, named: null }, !!P.held, P.scale, P.bearing, P.angle, P.at, P.spot, w, P.men[0].build, P.men[1].build]);
}
const sameMan = (a, b) => a.id === b.id && a.from === b.from && a.bearing === b.bearing && a.build === b.build;
function keptFor(P) {
  const key = keyOf(P), at = KEPT.findIndex((e) => e.key === key);
  const e = at < 0 ? { key, L: layFor(P) } : KEPT.splice(at, 1)[0];
  KEPT.push(e);
  if (KEPT.length > MOST_KEPT) KEPT.shift();
  return e.L;
}

// `keep`: share the layout with any other poser of the same plan, or of
// it with fewer men. Men who join after `now` are laid out when first
// posed, or before that by `pose.ahead()`.
export function createPoser(P, { keep = false, now = Infinity, lay = null } = {}) {
  prepare(P);
  const bodies = P.men.map((m) => new Pose(m.build));
  const L = lay || (keep ? keptFor(P) : layFor(P)), { n } = L;
  // This poser's own list, whatever others lay out in the shared one.
  const fix = [], has = (j) => !!L.fix[j] && (j < 2 || sameMan(L.men[j], P.men[j]));
  const take = () => {
    const j = fix.length;
    if (!has(j)) {
      if (L.fix.length !== j || (j > 2 && L.fix[j - 1] !== fix[j - 1])) {
        // Other men were laid out here since: go on from this poser's own.
        L.fix.length = L.men.length = L.cores.length = 0;
        for (let q = 0; q < j; q++) { L.fix[q] = fix[q]; L.men[q] = P.men[q]; }
      }
      for (let q = 0; q <= j; q++) if (!L.bodies[q] || L.bodies[q].build !== P.men[q].build) L.bodies[q] = new Pose(P.men[q].build);
      const g = layMan(L, P, j);
      try { while (!g.next().done); } finally { noteLimbs(null); }
    }
    fix[j] = L.fix[j];
  };
  const need = (upto) => { while (fix.length <= upto) take(); };
  need(1);
  while (fix.length < P.men.length && (has(fix.length) || P.men[fix.length].from <= now + 1e-4)) take();
  const tw = [0, 0, 0, 0], off = [0, 0, 0], arms = new Float32Array(12);
  // cx, cy: the carrier's place in unscaled yards.
  function pose(t, cx, cy) {
    const C = clock(P, Math.min(t, P.end), cx, cy);
    const K = bodies[0], f = carrierTrunk(P, C);
    trunk(K, f);
    C.tw = sample(fix[0].tw, n, 4, C.age, tw); C.steps = fix[0].steps;
    C.arms = curve(fix[0].arms, n, 12, C.age, arms);
    carrierLimbs(P, C, K, f);
    done(K);
    for (let i = 1; i < P.men.length; i++) {
      if (C.t < P.men[i].from - 1e-4) continue;
      if (!fix[i]) need(i);
      C.tw = sample(fix[i].tw, n, 4, C.age, tw); C.steps = fix[i].steps;
      C.arms = curve(fix[i].arms, n, 12, C.age, arms);
      C.off = sample(fix[i].off, n, 3, C.age, off);
      tacklerPose(P, C, P.men[i], bodies[i], K, null);
    }
    return bodies;
  }
  pose.fix = fix;
  // Lays out one more man. Whether any are left.
  pose.ahead = () => { if (fix.length < P.men.length) take(); return fix.length < P.men.length; };
  return pose;
}

// The same work in small pieces, for running it through ahead of the
// first tackle.
export function* rehearse(P) {
  prepare(P);
  const L = layFor(P);
  for (let j = 0; j < P.men.length; j++) { L.bodies.push(new Pose(P.men[j].build)); yield* layMan(L, P, j); }
  const pose = createPoser(P, { lay: L });
  for (let u = 0; u <= 1.4; u += 0.35) { const t = P.t0 + u * P.total; pose(t, ...pathAt(P, t)); yield; }
}
