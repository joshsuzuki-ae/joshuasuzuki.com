// A missed tackle: the lunge at a carrier who is no longer there, the
// stumble after it or the dive onto the turf, and the climb back up
// through hands and knees. Whole-body poses are keyed in the frame of the
// dive (+Z along it, +X toward the side the carrier was on) and sized
// from the skeleton.
import { clamp, lerp, smooth, wrap, damp, qexp, qnlerp } from "../../locomotion/math.js";
import { forwardBones, forwardBone, solveLeg, rotateGlobal } from "../../locomotion/rig.js";
import { newPose, makeFK, fkOf, blend, copy } from "../../skeleton.js";
import { q4, v3, qypr, qframe, qmul, qaxis, qrot, qfromto, qmix, setG, getG, fk1, limb, solved, vnorm, vset, vmix, vperp, dice } from "../react/kin.js";
import { sizeOf, leanOf, yawOf } from "./body.js";
import { PASS, createBy, keepBy } from "../bump/pass.js";

// ---- keys
// Body: y hip height, z hips forward, x hips toward the carrier's side,
// pitch of the trunk, tilt toward that side, curl of the spine, roll onto
// that side, twist toward it, nod of the head, turn of the whole body.
// Lengths in leg lengths; feet from the root, x outward; hands from the
// shoulder in arm lengths, x outward; `down` plants the hand on the turf.
const BODY = ["y", "z", "pitch", "curl", "roll", "twist", "nod", "x", "tilt", "turn"];
const FOOT = ["x", "y", "z", "kx", "ky", "kz", "toe"];
const HAND = ["x", "y", "z", "down", "ex", "ey", "ez", "grip"];
const NBODY = BODY.length, NF = FOOT.length, NH = HAND.length, NCH = NBODY + 2 * NF + 2 * NH;
const F0 = NBODY, H0 = NBODY + 2 * NF;

const foot = (x, y, z, toe = 0, kx = 0.2, ky = 0, kz = 1) => [x, y, z, kx, ky, kz, toe];
const hand = (x, y, z, down = 0, grip = 0.3, ex = 0.6, ey = -0.5, ez = -0.5) => [x, y, z, down, ex, ey, ez, grip];
function key(b, f0, f1, h0, h1) {
  const o = new Float64Array(NCH);
  BODY.forEach((n, i) => (o[i] = b[n] || 0));
  o.set(f0, F0); o.set(f1, F0 + NF); o.set(h0, H0); o.set(h1, H0 + NH);
  return o;
}

// Pushing off the trailing leg, arms thrown out.
const LAUNCH = key({ y: 0.74, z: 0.05, pitch: 0.95, curl: 0.1, roll: 0.12, twist: 0.15, nod: -0.5 },
  foot(0.2, 0.2, -0.15, 0.5), foot(0.18, 0.06, -0.62, 0.9),
  hand(0.25, -0.15, 0.92, 0, 0.1), hand(0.05, -0.2, 0.92, 0, 0.1));
// Laid out in the air.
const FLY = key({ y: 0.56, z: 0.15, pitch: 1.3, curl: 0.05, roll: 0.3, twist: 0.1, nod: -0.6 },
  foot(0.22, 0.3, -0.72, 1.2, 0.3, -0.8, 0.5), foot(0.2, 0.22, -0.82, 1.3, 0.2, -0.9, 0.4),
  hand(0.3, -0.25, 0.9, 0, 0.5), hand(0.1, -0.35, 0.9, 0, 0.5));
// Hands and chest meet the turf.
const LAND = key({ y: 0.27, z: 0.15, pitch: 1.5, curl: -0.12, roll: 0.35, twist: 0.05, nod: -0.65 },
  foot(0.3, 0.02, -0.7, 1.3, 0.7, -0.5, 0.5), foot(0.2, 0.06, -0.8, 1.4, 0.3, -0.9, 0.3),
  hand(0.45, -0.6, 0.6, 1, 0.1, 0.9, 0.2, -0.3), hand(0.35, -0.6, 0.55, 1, 0.1, 0.9, 0.2, -0.3));
// Settled partly on his side, one knee drawn up.
const LIE = key({ y: 0.2, z: 0.12, pitch: 1.52, curl: -0.05, roll: 0.5, twist: 0.1, nod: -0.45 },
  foot(0.42, 0.0, -0.45, 1.1, 1, -0.15, 0.6), foot(0.2, 0.02, -0.82, 1.4, 0.4, -0.9, 0.3),
  hand(0.55, -0.6, 0.45, 1, 0.3, 1, 0.3, -0.2), hand(0.3, -0.6, 0.6, 1, 0.3, 0.8, 0.4, -0.4));
// Pressing the chest up.
const PRESS = key({ y: 0.3, z: 0.08, pitch: 1.22, curl: -0.2, roll: 0.15, twist: 0, nod: -0.6 },
  foot(0.3, 0.0, -0.5, 1.2, 0.6, -0.7, 0.5), foot(0.22, 0.02, -0.7, 1.3, 0.3, -0.9, 0.4),
  hand(0.2, -0.9, 0.15, 1, 0.05, 0.6, 0.3, -0.8), hand(0.2, -0.9, 0.15, 1, 0.05, 0.6, 0.3, -0.8));
// Hands and knees.
const FOURS = key({ y: 0.54, z: 0.0, pitch: 1.42, curl: 0.05, roll: 0.05, twist: 0, nod: -0.7 },
  foot(0.2, 0.0, -0.48, 1.2, 0.3, -0.8, 0.6), foot(0.2, 0.0, -0.5, 1.2, 0.15, -0.8, 0.6),
  hand(0.12, -0.95, 0.15, 1, 0.05, 0.5, 0.1, -0.9), hand(0.12, -0.95, 0.15, 1, 0.05, 0.5, 0.1, -0.9));
// One foot brought under him.
const KNEE = key({ y: 0.56, z: 0.0, pitch: 1.05, curl: 0.2, roll: 0.05, twist: 0.1, nod: -0.55 },
  foot(0.26, 0.0, 0.28, 0, 0.5, 0.3, 1), foot(0.2, 0.02, -0.52, 1.1, 0.15, -0.7, 0.7),
  hand(0.25, -0.75, 0.4, 0, 0.3, 0.6, -0.2, -0.7), hand(0.15, -0.95, 0.3, 0.8, 0.05, 0.5, 0, -0.9));
// The lead knee swings out and forward.
const SWING = key({ y: 0.56, z: 0.0, pitch: 1.22, curl: 0.12, roll: 0.0, twist: 0.05, nod: -0.62 },
  foot(0.42, 0.1, -0.08, 0.6, 1, 0.1, 0.6), foot(0.2, 0.01, -0.51, 1.15, 0.15, -0.75, 0.65),
  hand(0.2, -0.85, 0.28, 0.5, 0.15, 0.55, -0.05, -0.8), hand(0.14, -0.95, 0.22, 0.9, 0.05, 0.5, 0.05, -0.9));
// Both feet under, low and driving up.
const CROUCH = key({ y: 0.68, z: 0.0, pitch: 0.85, curl: 0.2, roll: 0, twist: 0.05, nod: -0.5 },
  foot(0.24, 0.0, 0.22, 0, 0.3, 0.2, 1), foot(0.22, 0.05, -0.3, 0.6, 0.2, -0.2, 1),
  hand(0.2, -0.75, -0.2, 0, 0.6), hand(0.1, -0.6, 0.5, 0, 0.6));
const UP = key({ y: 0.86, z: 0.0, pitch: 0.55, curl: 0.1, roll: 0, twist: 0, nod: -0.3 },
  foot(0.2, 0.0, 0.15, 0), foot(0.2, 0.05, -0.25, 0.4),
  hand(0.15, -0.7, -0.25, 0, 0.6), hand(0.05, -0.5, 0.45, 0, 0.6));
// A sprawl: caught on hands and knees without going flat.
const CATCH = key({ y: 0.5, z: 0.08, pitch: 1.3, curl: 0.1, roll: 0.2, twist: 0.1, nod: -0.6 },
  foot(0.26, 0.02, -0.4, 1.1, 0.4, -0.7, 0.6), foot(0.2, 0.04, -0.6, 1.2, 0.2, -0.8, 0.5),
  hand(0.25, -0.9, 0.4, 1, 0.05, 0.6, 0.1, -0.8), hand(0.2, -0.9, 0.35, 1, 0.05, 0.6, 0.1, -0.8));

// A quicker dive that lands on hands and knees and carries on down.
const SKID = key({ y: 0.36, z: 0.12, pitch: 1.42, curl: 0, roll: 0.3, twist: 0.1, nod: -0.6 },
  foot(0.32, 0.0, -0.5, 1.2, 0.8, -0.5, 0.6), foot(0.2, 0.04, -0.72, 1.3, 0.3, -0.9, 0.4),
  hand(0.35, -0.8, 0.5, 1, 0.05, 0.8, 0.2, -0.5), hand(0.25, -0.8, 0.45, 1, 0.05, 0.7, 0.2, -0.6));

// ---- staying on his feet
// Thrown at where the carrier was.
const STAB = key({ y: 0.8, z: 0.12, x: 0.04, pitch: 0.92, tilt: 0.1, curl: 0.1, twist: 0.15, nod: -0.45 },
  foot(0.3, 0.08, 0.32, 0.1, 0.5, 0.2, 1), foot(0.26, 0.05, -0.45, 0.6, 0.3, -0.1, 1),
  hand(0.3, -0.2, 0.92, 0, 0.2), hand(0.0, -0.25, 0.92, 0, 0.2));
// Caught in a deep split: weight over the near knee, the far leg
// stretched out behind, one hand brushing the turf.
const SPLIT = key({ y: 0.58, z: 0.22, x: 0.16, pitch: 0.98, tilt: 0.24, curl: 0.12, twist: 0.25, nod: -0.55 },
  foot(0.46, 0.0, 0.52, 0, 0.7, 0.4, 0.8), foot(0.45, 0.1, -0.48, 0.9, 0.4, -0.6, 0.8),
  hand(0.25, -0.8, 0.65, 1, 0.05, 0.7, 0, -0.7), hand(0.4, -0.35, 0.75, 0, 0.5, 0.6, -0.2, -0.6));
// A second catching step, the near arm dragged round after him.
const STAGGER = key({ y: 0.68, z: 0.1, x: 0.12, pitch: 0.85, tilt: 0.05, curl: 0.18, twist: 0.55, turn: 0.3, nod: -0.5 },
  foot(0.35, 0.04, -0.25, 0.5, 0.5, 0, 1), foot(0.3, 0.0, 0.4, 0, 0.4, 0.3, 1),
  hand(0.85, -0.25, -0.2, 0, 0.8, 0.5, -0.3, -0.8), hand(0.5, -0.7, 0.45, 0, 0.3));
// Gathering himself to turn back.
const GATHER = key({ y: 0.82, z: 0.03, x: 0.04, pitch: 0.6, tilt: 0.05, curl: 0.15, twist: 0.4, turn: 0.45, nod: -0.35 },
  foot(0.3, 0.0, 0.15, 0, 0.4, 0.2, 1), foot(0.28, 0.04, -0.22, 0.4, 0.3, 0, 1),
  hand(0.35, -0.65, 0.1, 0, 0.6), hand(0.15, -0.55, 0.45, 0, 0.6));
const BACK = key({ y: 0.92, z: 0.0, pitch: 0.45, curl: 0.1, twist: 0.2, turn: 0.5, nod: -0.25 },
  foot(0.2, 0.0, 0.08), foot(0.2, 0.02, -0.1, 0.2),
  hand(0.15, -0.7, -0.15, 0, 0.6), hand(0.08, -0.55, 0.4, 0, 0.6));

// Shoved off by a stiff arm: head and chest knocked back and away.
const SHOVED = key({ y: 0.9, z: -0.04, x: -0.1, pitch: -0.14, tilt: -0.34, curl: -0.12, twist: -0.55, turn: -0.25, nod: -0.5 },
  foot(0.3, 0.1, 0.12, 0.1, 0.3, 0.3, 1), foot(0.42, 0.0, -0.3, 0, 0.5, 0.2, 1),
  hand(0.45, -0.2, 0.75, 0, 0.7), hand(0.75, -0.15, -0.2, 0, 0.2, 0.6, -0.5, -0.6));
const REEL = key({ y: 0.82, z: -0.08, x: -0.22, pitch: 0.12, tilt: -0.3, curl: 0.12, twist: -0.4, turn: -0.4, nod: -0.1 },
  foot(0.18, 0.06, 0.1, 0.2, 0.3, 0.3, 1), foot(0.6, 0.0, -0.28, 0, 0.7, 0.3, 0.8),
  hand(0.7, -0.35, 0.45, 0, 0.7), hand(0.6, -0.75, 0.0, 0, 0.2));
const RIGHT = key({ y: 0.84, z: 0.0, x: -0.08, pitch: 0.5, tilt: -0.06, curl: 0.15, twist: 0.3, turn: 0.15, nod: -0.3 },
  foot(0.3, 0.0, 0.12, 0, 0.4, 0.2, 1), foot(0.38, 0.02, -0.22, 0.3, 0.4, 0.1, 1),
  hand(0.4, -0.6, 0.2, 0, 0.6), hand(0.25, -0.6, 0.35, 0, 0.6));

// Knocked off balance, the chest turned away as the legs go.
const KNOCK = key({ y: 0.7, z: 0.04, x: -0.04, pitch: 0.95, tilt: -0.15, curl: 0.08, roll: -0.1, twist: -0.3, nod: -0.5 },
  foot(0.26, 0.12, -0.22, 0.7, 0.35, -0.2, 0.9), foot(0.3, 0.04, -0.55, 0.9, 0.4, -0.3, 0.8),
  hand(0.45, -0.4, 0.75, 0, 0.4), hand(0.35, -0.55, 0.6, 0, 0.2));

// `up`: played on his feet, start to end in one run.
const SEQ = {
  dive: { fall: [[0, LAUNCH], [0.4, FLY], [1, LAND]], lie: LIE, rise: [[0, LIE], [0.18, PRESS], [0.4, FOURS], [0.51, SWING], [0.64, KNEE], [0.82, CROUCH], [1, UP]], tFall: 0.42, tRise: 0.9, least: 1.25 },
  sprawl: { fall: [[0, LAUNCH], [0.45, FLY], [1, SKID]], lie: FOURS, rise: [[0, FOURS], [0.2, SWING], [0.42, KNEE], [0.72, CROUCH], [1, UP]], tFall: 0.34, tRise: 0.6, least: 1.05 },
  trip: { fall: [[0, LAUNCH], [1, CATCH]], lie: FOURS, rise: [[0, FOURS], [0.2, SWING], [0.42, KNEE], [0.72, CROUCH], [1, UP]], tFall: 0.3, tRise: 0.58, least: 1.0 },
  lunge: { up: [[0, STAB], [0.1, STAB], [0.34, SPLIT], [0.44, SPLIT], [0.66, STAGGER], [0.85, GATHER], [1, BACK]] },
  shove: { up: [[0, STAB], [0.3, SHOVED], [0.55, REEL], [0.8, RIGHT], [1, BACK]] },
  // Knocked back off a stiff arm and down onto hands and knees.
  drop: { fall: [[0, LAUNCH], [0.35, KNOCK], [1, CATCH]], lie: FOURS, rise: [[0, FOURS], [0.2, SWING], [0.42, KNEE], [0.72, CROUCH], [1, UP]], tFall: 0.4, tRise: 0.58, least: 1.0 },
};
const OVER = 0.35; // most seconds a climb off the turf may run past the time given

function along(o, L, u) {
  let i = 0;
  while (i < L.length - 2 && u > L[i + 1][0]) i++;
  const a = L[i], b = L[i + 1], t = clamp((u - a[0]) / (b[0] - a[0]), 0, 1);
  // Mostly even, so the motion carries through the keys.
  const e = 0.5 * t + 0.5 * t * t * (3 - 2 * t);
  for (let k = 0; k < NCH; k++) o[k] = a[1][k] + (b[1][k] - a[1][k]) * e;
  // A foot that travels between two plants is lifted over.
  for (let f = 0; f < 2; f++) {
    const j = F0 + f * NF;
    if (a[1][j + 1] > 0.1 || b[1][j + 1] > 0.1 || a[1][j + 6] > 0.9) continue;
    const d = Math.hypot(b[1][j] - a[1][j], b[1][j + 2] - a[1][j + 2]);
    o[j + 1] += Math.sin(Math.PI * t) * Math.min(0.14, d * 0.4);
  }
  return o;
}

// ---- choosing
const GROUND = /dive|fall|ground|launch|layout|flat|turf|down/i;
const KNEES = /sprawl|knee|trip|slip|crawl|low|roll/i;
const FEET = /arm|lunge|stumble|whiff|grab|swipe|overrun|broken|shrug|stagger|reach/i;
// Chance that the carrier's move puts him on the turf.
const ODDS = { juke: 0.8, cut: 0.65, spin: 0.55, truck: 0.8, stiff: 0 };

// How a miss of `kind` lasting `len` seconds is played. `kind` names the
// carrier's move or the miss itself. Chosen without his speed, so that a
// scrub into the middle finds the same.
// `far`: the carrier was out of reach, so he only grabs after him and
// stumbles on.
export function styleOf(kind, len, seed = 1, far = false) {
  const k = typeof kind === "string" ? kind.toLowerCase() : "";
  const d = dice(seed, 3), e = dice(seed, 4);
  if (far) return "grab";
  if (/stiff|shove|push/.test(k)) return len >= 1.6 && d < 0.4 ? "trip" : "shove";
  if (len < 0.7) return "lunge";
  const odds = GROUND.test(k) || KNEES.test(k) ? 1 : FEET.test(k) ? (len >= 1.6 ? 0.5 : 0) : ODDS[k] ?? 0.55;
  if (d >= (len >= 1.6 ? Math.max(odds, 0.6) : odds)) return "lunge";
  if (KNEES.test(k)) return "trip";
  if (len >= 1.5) return "dive";
  return GROUND.test(k) || e < 0.6 ? "sprawl" : "trip";
}

// How a miss is played where the simulation has him on the ground and
// lets others close in on him: he goes down every time.
export function downStyle(kind, len, seed) {
  if (kind === "stiff") return "drop";
  if (len >= 1.5) return "dive";
  return dice(seed, 4) < (len < 0.9 ? 0.3 : 0.55) ? "sprawl" : "trip";
}

export function createMiss(sk) {
  return { on: false, style: "", t: 0, len: 0, end: 0, t0: 0, of: null, had: false, done: NaN, who: null, snap: false, rec: false, dir: 0, side: 1, w: 0, out: 0, quit: false,
    fall: 0, rise: 0, far: false, fling: 0, reach: 0, as: "", ask: false, move: null, open: false, old: false, deep: 1, look: 0, gait: 0, pace: 0, ch: new Float64Array(NCH), pose: newPose(sk), fk: makeFK(), seed: 1, by: createBy() };
}

// Begins a miss. `len` is how long he is kept out of the play.
export function beginMiss(M, style, len, dir, side, seed) {
  M.on = true; M.style = style; M.t = 0; M.len = len; M.dir = dir; M.side = side; M.w = 0; M.quit = false; M.out = 0; M.seed = seed; M.look = 0;
  M.gait = dice(seed, 6); M.pace = 0; M.fling = 0; M.by.on = false;
  M.deep = 0.85 + 0.3 * dice(seed, 5);
  timeMiss(M, len);
}
export function timeMiss(M, len) {
  M.len = len;
  const S = SEQ[M.style];
  if (!S || S.up) { M.fall = M.rise = 0; M.end = Math.max(0.5, len); return; }
  // Short of time the climb runs a little over, and both ends give.
  if (M.by && M.by.on) {
    // Down at once, and kept low for most of the time he is out.
    M.fall = Math.min(S.tFall + 0.04, PASS.fall + (M.style === "drop" ? 0.06 : 0));
    const want = Math.max(len + 0.15, Math.min(S.least + 0.1, len + OVER));
    M.rise = clamp(want - M.fall - 0.2, Math.max(0.58, S.tRise * 0.85), S.tRise * 1.1);
    // Even the shortest leaves time to settle from the landing.
    M.end = Math.max(want, M.fall + M.rise + 0.14);
    return;
  }
  const end = (M.end = Math.max(len, Math.min(S.least, len + OVER)));
  const k = Math.min(1, end / (S.tFall + S.tRise + 0.12));
  M.fall = S.tFall * Math.max(k, 0.8);
  M.rise = Math.min(S.tRise * 1.15, Math.max(0.3, end - M.fall - 0.12 * k));
}
// Seconds from the start until he is wholly his own again.
export const spanOf = (M) => M.end + 0.15;
export const grounded = (M) => !!SEQ[M.style] && !SEQ[M.style].up;

// ---- posing
const C = q4(), Q = q4(), Q2 = q4(), Q3 = q4(), Q4 = q4(), Q5 = q4(), ID = q4(), P = v3(), D = v3(), N = v3(), U = v3(), V = v3();
// Turned to `yaw`, tipped forward by `pitch`, then rolled about the spine.
const Q6 = q4();
function frameQ(o, yaw, pitch, roll, tilt = 0) {
  if (!tilt) return qmul(o, qypr(o, yaw, pitch, 0), qaxis(Q5, 0, 1, 0, roll));
  // Tipped sideways about the way he faces before he pitches.
  qmul(Q6, qypr(Q6, yaw, 0, -tilt), qaxis(Q5, 1, 0, 0, pitch));
  return qmul(o, Q6, qaxis(Q5, 0, 1, 0, roll));
}
const SHARE = [0, 0, 0.35, 0.7, 1];

function lay(sk, pose, fk, ch, yaw0, side, look0, gaze) {
  const z = sizeOf(sk), L = z.leg, A = z.arm, g = fk.gp, q = pose.q;
  for (let i = 0; i < 28; i++) { q[i * 4] = q[i * 4 + 1] = q[i * 4 + 2] = 0; q[i * 4 + 3] = 1; }
  const yaw = yaw0 + ch[9] * side, look = clamp(look0 - ch[9] * side, -1.1, 1.1);
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const y = ch[0], fz = ch[1] * L, pitch = ch[2], curl = ch[3], roll = ch[4] * side, twist = ch[5] * side, nod = ch[6];
  const fx = ch[7] * side * L, tilt = ch[8] * side;
  // Lying flat, the chest's depth holds him off the turf.
  const flat = smooth(1.0, 1.5, pitch);
  const floor = (sk.chest.front * 0.75 + 0.04) * flat;
  pose.p[0] = s * fz + c * fx; pose.p[1] = Math.max(y * L, floor); pose.p[2] = c * fz - s * fx;
  pose.c[0] = pose.c[1] = 0;
  // The hips take the pitch less half the curl; the spine adds the curl.
  const p0 = pitch - curl * 0.6;
  setG(sk, pose, fk, 1, frameQ(Q, yaw, p0, roll, tilt * 0.6));
  for (let b = 2; b <= 4; b++) { const w = SHARE[b]; setG(sk, pose, fk, b, frameQ(Q, yaw, p0 + curl * 1.1 * w, roll + twist * w, tilt * (0.6 + 0.6 * w))); }
  getG(C, fk, 4);
  // Head: nodded off the chest, turned toward what he watches.
  frameQ(Q2, yaw + look * gaze, pitch + curl * 0.5 + nod, roll * 0.6 + twist, tilt * 0.4);
  qmix(Q4, C, Q2, 0.5); setG(sk, pose, fk, 5, Q4);
  setG(sk, pose, fk, 6, Q2);

  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], sg = S.sg, lead = sg === side ? 0 : 1;
    fk1(sk, pose, fk, S.clav); fk1(sk, pose, fk, S.arm.a); fk1(sk, pose, fk, S.leg.a);
    // Leg.
    let o = F0 + lead * NF;
    let lx = ch[o] * sg * L, ly = S.ankle + ch[o + 1] * L + 0.06 * L * smooth(0.6, 1.3, ch[o + 6]), lz = ch[o + 2] * L;
    vset(P, ch[o + 3] * sg, ch[o + 4], ch[o + 5]);
    const px = P[0] * c + P[2] * s, pz = -P[0] * s + P[2] * c; P[0] = px; P[2] = pz;
    const toe = ch[o + 6], ax = lx * c + lz * s, az = -lx * s + lz * c;
    for (let pass = 0; pass < 2; pass++) {
      vset(KNEE_P, P[0], P[1], P[2]);
      kneeUp(g, S.leg, ax, ly, az, KNEE_P, 0.08 * L, sg * c, -sg * s);
      limb(sk, pose, fk, S.leg, ax, ly, az, KNEE_P, 0.03, 0.3 * L);
      qypr(Q, yaw + sg * 0.15, toe, 0);
      // Pointed toes follow the shin.
      getG(Q3, fk, S.leg.b);
      qmul(Q4, Q3, qaxis(Q2, 1, 0, 0, 0.5));
      qmix(Q, Q, Q4, smooth(0.7, 1.3, toe));
      setG(sk, pose, fk, S.foot, Q);
      qput(q, S.toe, qaxis(Q2, 1, 0, 0, -0.6 * smooth(0.3, 0.8, toe) * (1 - smooth(1.0, 1.3, toe))));
      fk1(sk, pose, fk, S.toe);
      // Nor do the toes.
      const under = 0.01 * L - g[S.toe * 3 + 1];
      if (under <= 0.002) break;
      ly += under;
    }

    // Arm.
    o = H0 + lead * NH;
    const a = S.arm.a * 3, down = ch[o + 3];
    lx = ch[o] * sg * A; ly = ch[o + 1] * A; lz = ch[o + 2] * A;
    const tx = g[a] + lx * c + lz * s, tz = g[a + 2] - lx * s + lz * c;
    let ty = g[a + 1] + ly;
    const turf = 0.07 * L;
    ty = Math.max(turf, lerp(ty, turf, down));
    vset(P, ch[o + 4] * sg, ch[o + 5], ch[o + 6]);
    const ex = P[0] * c + P[2] * s, ez = -P[0] * s + P[2] * c; P[0] = ex; P[2] = ez;
    arm(sk, pose, fk, S, tx, ty, tz, P, down, ch[o + 7], s, c);
  }
  fkOf(sk, pose, fk);
}
// Swings the knee about the line from hip to ankle, outward first, just
// far enough to keep it above `floor`.
const KNEE_P = v3(), AX = v3(), UPW = v3(), OUTW = v3();
function kneeUp(g, G, tx, ty, tz, pole, floor, ox, oz) {
  const a = G.a * 3, l1 = G.lu, l2 = G.ll;
  vset(AX, tx - g[a], ty - g[a + 1], tz - g[a + 2]);
  const r = clamp(Math.sqrt(AX[0] * AX[0] + AX[1] * AX[1] + AX[2] * AX[2]), Math.max(0.3 * (l1 + l2), 0.05), l1 + l2 - 0.001);
  vnorm(AX);
  const x = (l1 * l1 - l2 * l2 + r * r) / (2 * r), h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const mid = g[a + 1] + AX[1] * x;
  vnorm(vperp(pole, AX), 0, 1, 0);
  if (mid + pole[1] * h >= floor || h < 1e-4) return;
  vperp(vset(UPW, 0, 1, 0), AX);
  const u = Math.sqrt(UPW[0] * UPW[0] + UPW[1] * UPW[1] + UPW[2] * UPW[2]);
  if (u < 0.05) return;
  vnorm(UPW);
  vset(OUTW, AX[1] * UPW[2] - AX[2] * UPW[1], AX[2] * UPW[0] - AX[0] * UPW[2], AX[0] * UPW[1] - AX[1] * UPW[0]);
  const cu = pole[0] * UPW[0] + pole[1] * UPW[1] + pole[2] * UPW[2], co = pole[0] * OUTW[0] + pole[1] * OUTW[1] + pole[2] * OUTW[2];
  const sg = co + 0.3 * (OUTW[0] * ox + OUTW[2] * oz) >= 0 ? 1 : -1;
  const want = clamp((floor - mid) / (h * u), -1, 1), wide = Math.sqrt(1 - want * want) * sg;
  if (want <= cu) return;
  vset(pole, UPW[0] * want + OUTW[0] * wide, UPW[1] * want + OUTW[1] * wide, UPW[2] * want + OUTW[2] * wide);
}
function qput(q, b, v) { q[b * 4] = v[0]; q[b * 4 + 1] = v[1]; q[b * 4 + 2] = v[2]; q[b * 4 + 3] = v[3]; }

// One arm to a point, the hand on along the forearm or flat on the turf.
function arm(sk, pose, fk, S, tx, ty, tz, pole, down, grip, fx, fz) {
  const A = S.arm.lu + S.arm.ll, q = pose.q, sg = S.sg;
  limb(sk, pose, fk, S.arm, tx, ty, tz, pole, 0.03, 0.3 * A);
  const fa = solved.dir;
  vnorm(vset(D, fa[0] + (fx - fa[0]) * down, fa[1] * (1 - down) - 0.05 * down, fa[2] + (fz - fa[2]) * down));
  // Palm inward and down; flat down on the turf.
  const ix = -fz * sg, iz = fx * sg;
  vnorm(vset(N, ix * 0.8 * (1 - down), -0.6 - down, iz * 0.8 * (1 - down)));
  qmul(Q, qframe(Q, D[0], D[1], D[2], N[0], N[1], N[2]), S.invHand);
  // The forearm takes part of the roll, and the wrist no more than it can.
  getG(Q3, fk, S.arm.b);
  qrot(V, Q3, S.fwd[0], S.fwd[1], S.fwd[2]);
  qmul(Q4, qfromto(Q4, V[0], V[1], V[2], D[0], D[1], D[2]), Q3);
  qmix(Q, Q4, Q, 0.75);
  qrot(V, Q3, S.palm[0], S.palm[1], S.palm[2]); qrot(U, Q, S.palm[0], S.palm[1], S.palm[2]);
  vperp(V, fa); vperp(U, fa); vnorm(V); vnorm(U);
  const cr = (V[1] * U[2] - V[2] * U[1]) * fa[0] + (V[2] * U[0] - V[0] * U[2]) * fa[1] + (V[0] * U[1] - V[1] * U[0]) * fa[2];
  const ang = Math.atan2(cr, V[0] * U[0] + V[1] * U[1] + V[2] * U[2]);
  setG(sk, pose, fk, S.arm.b, qmul(Q3, qaxis(Q4, fa[0], fa[1], fa[2], clamp(ang, -1.8, 1.8) * 0.5), Q3));
  setG(sk, pose, fk, S.hand, Q);
  qput(q, S.fingers, qaxis(Q2, S.curl[0], S.curl[1], S.curl[2], grip));
  fk1(sk, pose, fk, S.fingers);
  getLocal(Q3, q, S.arm.a);
  const Ua = S.arm.U;
  qrot(U, Q3, Ua[0], Ua[1], Ua[2]);
  qmix(Q4, ID, qfromto(Q4, Ua[0], Ua[1], Ua[2], U[0], U[1], U[2]), 0.45);
  qput(q, S.pad, Q4);
}
function getLocal(o, q, b) { o[0] = q[b * 4]; o[1] = q[b * 4 + 1]; o[2] = q[b * 4 + 2]; o[3] = q[b * 4 + 3]; return o; }

// How far through a miss on his feet he is. However long it lasts, the
// stab and the split come at once; the time over goes to gathering.
function phaseOf(M, t) {
  const end = M.end;
  if (end <= 0.8 || t >= end) return t / end;
  const a = 0.36;
  return t < a ? (0.45 * t) / a : 0.45 + (0.55 * (t - a)) / (end - a);
}
// The keyed pose at `t` seconds into the miss.
function channels(M, t) {
  const S = SEQ[M.style], ch = M.ch;
  if (S.up) {
    along(ch, S.up, phaseOf(M, t));
    // Carried on by his speed, the feet keep catching up under him.
    // The split itself is held.
    const u = phaseOf(M, t), k = smooth(0.8, 3.5, M.pace) * (1 - 0.6 * smooth(0.15, 0.3, u) * (1 - smooth(0.45, 0.6, u)));
    if (k > 0) for (let f = 0; f < 2; f++) {
      const j = F0 + f * NF, ph = (M.gait + f * 0.5) % 1, amp = 0.32 * k;
      const sw = ph < 0.5 ? 0 : (ph - 0.5) * 2;
      const dz = ph < 0.5 ? 1 - 4 * ph : -1 + 2 * smooth(0, 1, sw);
      ch[j + 2] = lerp(ch[j + 2], ch[j + 2] * 0.5 + dz * amp, k);
      ch[j + 1] += Math.sin(Math.PI * sw) * 0.16 * k;
      ch[j + 6] = Math.max(ch[j + 6], 0.5 * k * smooth(0.3, 0.6, ph) * (1 - smooth(0.7, 0.95, ph)));
    }
    return ch;
  }
  const up = M.end - M.rise;
  if (t < M.fall) along(ch, S.fall, t / M.fall);
  else if (t < up) {
    const last = S.fall[S.fall.length - 1][1], u = smooth(0, Math.min(0.35, up - M.fall) + 1e-3, t - M.fall);
    for (let k = 0; k < NCH; k++) ch[k] = lerp(last[k], S.lie[k], u);
    // Breathing, and a first stir before he gets up.
    const stir = smooth(up - 0.4, up, t) * smooth(0.3, 0.8, up - M.fall);
    ch[3] += 0.03 * Math.sin(t * 5) * u;
    ch[6] -= 0.25 * stir;
  } else along(ch, S.rise, (t - up) / M.rise);
  return ch;
}

// Lays the miss over m.base. `to` is the world heading of the carrier, or
// NaN when he is out of sight.
// `rel`: where the carrier is from his root and how fast he goes by, in
// body yards, or null.
export function poseMiss(M, m, to, dt, snap, rel = null) {
  const B = M.by;
  const yaw = wrap(M.dir - m.frame.face);
  const want = to === to ? clamp(wrap(to - M.dir), -1.1, 1.1) * (1 - smooth(2.2, 3.0, Math.abs(wrap(to - M.dir)))) : 0;
  M.look = snap ? want : M.look + clamp((want - M.look) * damp(0.08, dt), -5 * dt, 5 * dt);
  if (M.style === "stumble" || M.style === "grab") return stumble(M, m, yaw);
  const S = SEQ[M.style], end = M.end, t = M.t;
  if (S.up) {
    const v = m.intent.speed / (m.frame.k || 1);
    M.pace = snap ? v : M.pace + (v - M.pace) * damp(0.06, dt);
    // One cycle covers about 1.3 leg lengths with half of it planted.
    M.gait = (M.gait + (M.pace * dt) / (1.3 * sizeOf(m.sk).leg)) % 1;
  }
  const ch = channels(M, t);
  // Thrown on through where the carrier was, and back over his feet as
  // he gathers.
  if (M.fling > 0) {
    const k = M.fling * (S.up ? smooth(0, 0.3, phaseOf(M, t)) * (1 - smooth(0.5, 1, phaseOf(M, t))) : smooth(0, M.fall, t) * (1 - smooth(end - M.rise * 0.8, end, t)));
    ch[1] += k; ch[F0 + 2] += k * 0.85; ch[F0 + NF + 2] += k * 0.7;
  }
  let laid = yaw;
  if (B.on && !S.up) {
    const z = sizeOf(m.sk), L = z.leg, c = Math.cos(M.dir), s = Math.sin(M.dir);
    const hz = ch[1] * L, hx = ch[7] * M.side * L, r = z.torso * Math.sin(Math.min(1.5, ch[2])) + 0.15;
    const wx = c * hz - s * hx, wy = s * hz + c * hx, fade = 1 - smooth(end - M.rise * 0.7, end - 0.05, t);
    if (rel) keepBy(B, M.dir, t, rel[0], rel[1], rel[2], rel[3], wx, wy, wx + c * r, wy + s * r, dt, snap, fade);
    else keepBy(B, M.dir, t, 9, 9, 0, 0, wx, wy, wx, wy, dt, snap, 0);
    laid = wrap(yaw + B.swing + B.from * (1 - smooth(0, M.fall, t)));
    const c2 = Math.cos(M.dir + B.swing), s2 = Math.sin(M.dir + B.swing);
    const oz = (B.ox * c2 + B.oy * s2) / L, ox = ((B.oy * c2 - B.ox * s2) / L) * M.side;
    ch[1] += oz; ch[7] += ox;
    for (let f = 0; f < 2; f++) {
      const j = F0 + f * NF;
      ch[j + 2] += oz; ch[j] += f ? -ox : ox;
      // The legs on his side stay in under the hips.
      if (!f) { ch[j] *= 1 - 0.35 * B.tuck; ch[j + 3] *= 1 - 0.4 * B.tuck; }
    }
    ch[4] *= 1 - 0.6 * B.tuck;
  }
  const gaze = S.up ? 0.4 + 0.5 * smooth(0.2, 0.6, phaseOf(M, t)) : 0.3 + 0.6 * smooth(M.fall, M.fall + 0.4, t);
  lay(m.sk, M.pose, M.fk, ch, laid, M.side, B.on ? M.look - B.swing : M.look, gaze);
  const into = S.up ? 0.16 : B.on ? B.into : Math.min(0.18, M.fall * 0.55);
  const w = (M.w = smooth(0, into, t) * (1 - smooth(end - 0.25, end + 0.15, t)) * (1 - M.out));
  if (w >= 1) { copy(m.base, M.pose); fkOf(m.sk, m.base, m.fk); return; }
  if (w > 0) carryOver(m, M, w);
  // The way he gives moves the body he leaves too, from the first frame.
  if (B.on && !S.up && (B.ox || B.oy)) {
    const c = Math.cos(m.frame.face), s = Math.sin(m.frame.face), k = (1 - w) * (1 - M.out);
    m.base.p[0] += (B.oy * c - B.ox * s) * k; m.base.p[2] += (B.ox * c + B.oy * s) * k;
    fkOf(m.sk, m.base, m.fk);
  }
}

// Part way between two poses the joints' own arcs can swing a foot
// through the turf, so the feet travel straight across.
const WAS = new Float64Array(12), LEGQ = new Float32Array(12), FQ = q4();
function carryOver(m, M, w) {
  const sk = m.sk, pose = m.base, fk = m.fk, g = fk.gp, to = M.fk.gp, L = sizeOf(sk).leg;
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], k = S.leg.b * 3, f = S.foot * 3, j = i * 6;
    for (let c = 0; c < 3; c++) { WAS[j + c] = lerp(g[k + c], to[k + c], w); WAS[j + 3 + c] = lerp(g[f + c], to[f + c], w); }
  }
  blend(pose, pose, M.pose, w);
  fkOf(sk, pose, fk);
  const on = smooth(0, 0.15, w) * (1 - smooth(0.9, 1, w));
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], a = S.leg.a, b = S.leg.b, f = S.foot, j = i * 6, q = pose.q;
    for (let c = 0; c < 12; c++) LEGQ[c] = q[a * 4 + c];
    getG(FQ, fk, f);
    const tx = WAS[j + 3], tz = WAS[j + 5];
    let ty = Math.max(WAS[j + 4], 0.6 * S.ankle);
    const hx = g[a * 3], hy = g[a * 3 + 1], hz = g[a * 3 + 2];
    for (let pass = 0; pass < 2; pass++) {
      vnorm(vset(AX, tx - hx, ty - hy, tz - hz));
      vperp(vset(P, WAS[j] - hx, WAS[j + 1] - hy, WAS[j + 2] - hz), AX);
      // A straight leg bends the way the blended one does.
      vset(V, g[b * 3] - hx, g[b * 3 + 1] - hy, g[b * 3 + 2] - hz); vperp(V, AX);
      P[0] += V[0] * 0.3; P[1] += V[1] * 0.3; P[2] += V[2] * 0.3 + 0.01;
      kneeUp(g, S.leg, tx, ty, tz, P, 0.07 * L, S.sg, 0);
      limb(sk, pose, fk, S.leg, tx, ty, tz, P, 0.02, 0.25 * L);
      setG(sk, pose, fk, f, FQ); fk1(sk, pose, fk, S.toe);
      const under = 0.01 * L - g[S.toe * 3 + 1];
      if (under <= 0.002) break;
      ty += under;
    }
    if (on < 1) for (let c = 0; c < 3; c++) qnlerp(q, (a + c) * 4, LEGQ, c * 4, q, (a + c) * 4, on);
  }
  fkOf(sk, pose, fk);
}

// ---- the stumble, over locomotion's legs
const R = new Float64Array(4), L0 = new Float64Array(2), feet = new Float64Array(6), fq = [new Float64Array(4), new Float64Array(4)];
const keep = new Float32Array(20), ARMS = [[8, 9, 10, 11, 16], [18, 19, 20, 21, 26]], G0 = v3(), G1 = v3(), K0 = q4(), K1 = q4(), P0 = v3(), P1 = v3();
function tip(rig, pose, fk, b, x, y, z) {
  qexp(R, 0, x, y, z); rotateGlobal(pose, fk, b, R);
  if (b === 1) for (let k = 0; k < 4; k++) fk.gq[4 + k] = pose.q[4 + k]; else forwardBone(rig, pose.q, fk, b);
}

function stumble(M, m, yaw) {
  const t = M.t, len = Math.max(0.4, M.len), gone = 1 - M.out, short = M.style === "grab";
  // Thrown out at once, off balance through the middle, gathered by the end.
  const grab = smooth(0, 0.14, t) * (1 - smooth(short ? 0.24 : 0.18, Math.min(short ? 0.55 : 0.5, len * 0.65), t)) * gone;
  const fall = smooth(short ? 0.1 : 0.02, Math.min(short ? 0.34 : 0.24, len * 0.45), t) * (1 - smooth(len * 0.5, len + 0.15, t)) * gone;
  const w = (M.w = Math.max(grab, fall));
  if (w < 0.005) return;
  const sk = m.sk, rig = sk.rig, pose = m.base, fk = m.fk, g = fk.gp, q = pose.q, z = sizeOf(sk), L = z.leg, A = z.arm;
  const hip = yawOf(g, 12, 22), aim = hip + clamp(wrap(yaw - hip), -1.0, 1.0);
  const ax = Math.sin(aim), az = Math.cos(aim);
  for (let i = 0; i < 2; i++) {
    const Lg = rig.legs[i];
    for (let k = 0; k < 3; k++) feet[i * 3 + k] = g[Lg.ft * 3 + k];
    for (let k = 0; k < 4; k++) fq[i][k] = fk.gq[Lg.ft * 4 + k];
  }
  leanOf(g, L0);
  const had = L0[0] * ax + L0[1] * az;
  // Each catching step jolts him.
  const jolt = Math.sin(t * 17 + M.seed) * (short ? 0.08 : 0.06) * fall;
  const want = short ? 0.72 * M.deep : 0.1 + 0.78 * M.deep;
  const add = clamp(want - had, 0, 0.7) * Math.max(fall, 0.8 * grab) + jolt;
  const sink = clamp(pose.p[1] - z.tall * ((short ? 0.76 : 0.74) - 0.1 * (M.deep - 0.85)), 0, 0.2 * L) * fall + 0.03 * L * grab;
  // Weight thrown toward where the carrier was.
  const sway = ((short ? 0.18 : 0.12) * grab + (short ? 0.14 : 0.1) * Math.sin(t * 9) * fall) * M.side;
  const on = short ? 0.1 * L * grab : 0;
  pose.p[1] -= sink;
  const aside = (short ? 0.1 : 0.06) * L * M.side * grab;
  pose.p[0] += az * aside + ax * on; pose.p[2] -= ax * aside - az * on;
  g[3] = pose.p[0]; g[4] = pose.p[1]; g[5] = pose.p[2];
  const dx = ax * add + az * sway, dz = az * add - ax * sway;
  const twist = clamp(M.look, -0.8, 0.8) * 0.6 * w + 0.25 * M.side * grab;
  tip(rig, pose, fk, 1, dz * 0.5, 0, -dx * 0.5);
  const k = 0.5 / z.gain / 3;
  for (let b = 2; b <= 4; b++) { forwardBone(rig, q, fk, b); tip(rig, pose, fk, b, dz * k, twist / 3, -dx * k); }
  const look = clamp(M.look - twist, -0.8, 0.8) * w;
  forwardBone(rig, q, fk, 5); tip(rig, pose, fk, 5, -dz * 0.3, look * 0.4, dx * 0.3);
  forwardBone(rig, q, fk, 6); tip(rig, pose, fk, 6, -dz * 0.45, look * 0.6, dx * 0.45);
  forwardBones(rig, q, fk, 7, 28);
  for (let i = 0; i < 2; i++) {
    const Lg = rig.legs[i], lift = feet[i * 3 + 1] - Lg.ankleH;
    solveLeg(rig, pose, fk, Lg, feet[i * 3], feet[i * 3 + 1] - sink * 0.8 * smooth(0.2, 0.5, lift), feet[i * 3 + 2], 0, fq[i]);
  }
  // The near arm grabs and is dragged round after the carrier; the other
  // reaches for the turf to catch him.
  const to = hip + clamp(wrap(yaw - hip) + M.look, -1.5, 1.5);
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], sg = S.sg, near = sg === M.side, a = S.arm.a * 3, h = S.hand * 3, b = S.arm.b * 3;
    const wa = near ? Math.max(grab, 0.7 * fall) : Math.max((short ? 0.5 : 0.8) * grab, (short ? 0.7 : 0.9) * fall);
    if (wa < 0.01) continue;
    const B = ARMS[i];
    for (let j = 0; j < 5; j++) for (let c = 0; c < 4; c++) keep[j * 4 + c] = q[B[j] * 4 + c];
    vset(G0, g[h] - g[a], g[h + 1] - g[a + 1], g[h + 2] - g[a + 2]);
    vnorm(vset(V, G0[0], G0[1], G0[2]));
    vperp(vset(P0, g[b] - g[a], g[b + 1] - g[a + 1], g[b + 2] - g[a + 2]), V);
    P0[0] += az * sg * 0.05; P0[1] -= 0.06; P0[2] -= ax * sg * 0.05; vnorm(P0);
    getG(K0, fk, S.hand);
    const rel = clamp(wrap(to - aim) * sg, -0.4, 1.5), ry = aim + rel * sg + (near ? 0 : sg * 0.35);
    let gx = Math.sin(ry) * 0.95 * A, gy = (short ? -0.1 : -0.2) * A, gz = Math.cos(ry) * 0.95 * A;
    const caught = near ? 0 : smooth(0.08, 0.25, t) * (short ? 0.7 : 1);
    if (near) {
      // Flung out wide for balance once the grab has failed.
      const u = short ? smooth(0.28, 0.55, t) : smooth(0.2, 0.45, t);
      gx = lerp(gx, (az * sg * 0.8 + ax * 0.2) * A, u); gy = lerp(gy, -0.35 * A, u); gz = lerp(gz, (-ax * sg * 0.8 + az * 0.2) * A, u);
    } else {
      gx = lerp(gx, (az * sg * 0.25 + ax * 0.45) * A, caught); gy = lerp(gy, -1.0 * A, caught); gz = lerp(gz, (-ax * sg * 0.25 + az * 0.45) * A, caught);
    }
    vmix(G1, G0, vset(G1, gx, gy, gz), wa);
    vnorm(vmix(P1, P0, vnorm(vset(P1, az * sg * 0.7 - ax * 0.4, -0.6, -ax * sg * 0.7 - az * 0.4)), smooth(0, 0.7, wa)));
    arm(sk, pose, fk, S, g[a] + G1[0], Math.max(0.07 * L, g[a + 1] + G1[1]), g[a + 2] + G1[2], P1, caught * 0.6, near ? 0.9 * grab + 0.3 : 0.2, ax, az);
    getG(K1, fk, S.hand); setG(sk, pose, fk, S.hand, qmix(K1, K0, K1, smooth(0, 0.8, wa)));
    if (wa < 0.3) { const kk = smooth(0, 0.3, wa); for (let j = 0; j < 5; j++) qnlerp(q, B[j] * 4, keep, j * 4, q, B[j] * 4, kk); }
  }
  fkOf(sk, pose, fk);
}
