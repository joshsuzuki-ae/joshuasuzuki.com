import { hypot2, hypot3, unit3, unitInto, square3, set3, v3, apartSegs } from "./legacy-math.js";
import { DIM, solve, solveInto, buildOf, hashId, basePose } from "./rig.js";
import { LATER, createFrames, createWaiting, made as madeNow, wait, waited, unpack, oweHands, waitingOf, rewind, done, forget, settleNear, stateOf, keepRaw, mendArms } from "./captured-later.js";
import { createClocks, keyOf } from "./captured-clocks.js";
import { ballHeightAt } from "../sim/ball.js";
import { FIGHT, createFight, stepFight, fighting, rockBody, chopSpot, clearOf, nextChop, chopDue, snapKey } from "./player-fight.js";
import { createFreeSteps, stepFree, legsFree, throwFree, trunkFree, easeFree, seedFree, keepFree, levelFree } from "./free-animation-steps.js";
import { cycleAt, stepLegs, dropOpen, turnStride, throwBase, plantFeet } from "./player-steps.js";
import { releaseLag, overShoulder, glideAhead, PIVOTS, POCKET_HIPS, FALL, FALL_BACK, upTimes, tacklePlan, tackleCarry, animDt, onPlayClock, playLead, catchBent, CARRY } from "./motion.js";

export { FALL };

// Players moved by recorded human motion instead of poses eased together.
// Clips come from the Carnegie Mellon motion-capture database
// (see scripts/qb-mocap/); each frame is 22 points of the body in the
// player's own space. For every player this picks what to play from what the
// simulation says he is doing, mixes it with the pose motion.js makes for
// him, and hands back joints the bodies are drawn from.
//
// What is recorded, and where it is used:
//   run, jog           anyone going forward, by how fast
//   back               the offense going backward (the quarterback's drop)
//   backLow            the defense going backward (a backpedal in a crouch),
//                      and a lineman giving ground in his pass set
//   side, sideOther    a shuffle
//   push               the legs of a man driving a block or a bull rush
//   idle               a man standing between plays
//   ready              a defender set before the snap, shifting his weight
//   throw              the arm coming through, from cocked to the
//                      follow-through, timed to the ball leaving his hand
//   catch              hands to the ball as it arrives, and bringing it in
//   fallBack           a man hit from in front (a sacked quarterback, a
//                      runner met head on), onto his back; and a
//                      quarterback sliding, who goes down the same way,
//                      feet first, and slides on
//   fallFront          a man lying on his front, and settling there: where
//                      the man tackled and his tackler end up
//   dive               one pose of it: the tackler's lunge
//   upFront, upBack    a man who went down at the whistle getting up, from
//                      his front and from his back
//   walk               a man heading back to the huddle
//   celebrate, clap,   after a touchdown or a takeaway: arms thrown up and
//   dejected           pumped, clapping, and a hand to his head
//
// What nobody has recorded for free, and so is posed in code: every stance,
// the snap, the handoff and the mesh, the shovel flip, the way the ball is
// carried, everything a blocker's or a rusher's arms do (they are aimed at
// the man in front of him, which no recording could know), and going to the
// ground forward: the tackle itself, and a man knocked over inside the play
// and back up (see goDown). The tackler's wrap of the man he hit is posed
// too, against where that man's hips are (see WRAP). So are the arms of
// three reactions made to be seen from behind him (both arms straight up,
// clapping over his head, a fist pumped: see CHEERS), on the recorded man
// clapping. A take played faster than it was walked is given
// a longer step instead of quicker feet (see gait).
//
// What a man is made of changes many times a play (which stride, whose
// arms, a catch, a throw). Each change is eased in, so nothing of him ever
// jumps from one frame to the next.

const N = 22;
const [PELVIS, CHEST, NECK, HEAD, HEAD_TOP, HEAD_FRONT, L_HIP, , , , R_HIP, , , , L_SH, , , , R_SH] = Array.from({ length: N }, (_, i) => i);
const TRUNK_HEAD = [CHEST, NECK, HEAD, HEAD_TOP, HEAD_FRONT];
const UPPER = [CHEST, NECK, HEAD, HEAD_TOP, HEAD_FRONT, 14, 15, 16, 17, 18, 19, 20, 21];
// Above laptop figure sizes (1.25x), hold forward torso/pelvis reach to the
// 1.25x world extent so phone-portrait linemen keep height and build without
// projecting through the man across from them.
const REACH_CAP = 1.25;
const THREE_RISE = 0.22;
const TRENCH_POSE = { block: 1, rush: 1 };
const TRENCH_MEN = { OL: 1, DL: 1 };
const REACH_SKIP = { down: 1, throw: 1, load: 1, pocket: 1, catch: 1, three: 1, qbUnder: 1, qbGun: 1, celebrate: 1, clap: 1, dejected: 1, up: 1, over: 1, pump: 1 };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

export async function loadClips(url, opts) {
  const t0 = performance.now();
  const res = await (opts ? fetch(url, opts) : fetch(url));
  if (!res.ok) throw new Error(`motion clips: ${res.status}`);
  const lib = parseClips(await res.arrayBuffer());
  lib.ms = performance.now() - t0;
  return lib;
}

// The packed clips (an ArrayBuffer) as a library to sample from.
export function parseClips(buf) {
  const len = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len)));
  const data = new Int16Array(buf, 4 + len);
  const clips = {};
  for (const c of head.clips) clips[c.name] = { ...c, seconds: c.frames / head.fps };
  const q = 1 / head.scale;
  // The clip `name` at `t` seconds (a loop wraps, a one-off holds its ends),
  // written into `out` (66 numbers).
  function sample(name, t, out) {
    const c = clips[name];
    let f = t * head.fps;
    let i;
    let j;
    if (c.loop) {
      f = ((f % c.frames) + c.frames) % c.frames;
      i = Math.floor(f);
      j = (i + 1) % c.frames;
    } else {
      f = clamp(f, 0, c.frames - 1);
      i = Math.floor(f);
      j = Math.min(c.frames - 1, i + 1);
    }
    const k = f - i;
    const a = (c.at + i) * N * 3;
    const b = (c.at + j) * N * 3;
    for (let n = 0; n < N * 3; n++) out[n] = (data[a + n] + (data[b + n] - data[a + n]) * k) * q;
    return out;
  }
  return { clips, sample, bytes: buf.byteLength, ms: 0, source: head.source };
}

const mix = (a, b, k, out = a) => {
  for (let n = 0; n < N * 3; n++) out[n] = a[n] + (b[n] - a[n]) * k;
  return out;
};

function slerpDir(a, b, k, fb) {
  const d = clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1);
  if (d > 0.9995) return unit3(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k);
  if (d < -0.9995) {
    let ax = cross(a, fb);
    if (hypot3(ax[0], ax[1], ax[2]) < 1e-4) ax = cross(a, [1, 0, 0]);
    ax = unit(ax);
    const ang = Math.PI * k;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const t = cross(ax, a);
    return unit3(a[0] * c + t[0] * s, a[1] * c + t[1] * s, a[2] * c + t[2] * s);
  }
  const ang = Math.acos(d);
  const s = Math.sin(ang);
  const wa = Math.sin((1 - k) * ang) / s;
  const wb = Math.sin(k * ang) / s;
  return [a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb, a[2] * wa + b[2] * wb];
}

// The upper body of `up` (turned `twist` radians to his left) set on the hips
// of `low`, mixed in by `k`. Optional `armK` blends arm segments independently
// so a free pass rusher can keep his low rush pad level while pumping recorded
// sprint arms, rotating arm segments on an arc instead of linear zero-crossings.
function wear(low, up, twist, k, armK = k) {
  const c = Math.cos(twist);
  const s = Math.sin(twist);
  const blendArms = armK < 0.999 && (k > 0.001 || armK > 0.001);
  let armSave = null;
  if (blendArms) {
    const yawOf = (P, rot) => {
      let df = P[R_SH * 3] - P[L_SH * 3];
      let dr = P[R_SH * 3 + 1] - P[L_SH * 3 + 1];
      if (rot) [df, dr] = [df * c + dr * s, -df * s + dr * c];
      return Math.atan2(df, dr);
    };
    const pitchOf = (P, rot) => {
      let df = P[CHEST * 3] - P[PELVIS * 3];
      const dr = P[CHEST * 3 + 1] - P[PELVIS * 3 + 1];
      const dz = P[CHEST * 3 + 2] - P[PELVIS * 3 + 2];
      if (rot) df = df * c + dr * s;
      return Math.atan2(df, dz);
    };
    const dy = angleDiff(yawOf(up, true), yawOf(low, false)) * k;
    const dp = clamp(pitchOf(up, true) - pitchOf(low, false), -0.45, 0.45) * 0.5 * k;
    const cy = Math.cos(dy), sy = Math.sin(dy), cp = Math.cos(dp), sp = Math.sin(dp);
    armSave = [];
    for (const [sh, side] of [[L_SH, -1], [R_SH, 1]]) {
      const seg = (P, i, j, rot, alignLow) => {
        let df = P[j * 3] - P[i * 3];
        let dr = P[j * 3 + 1] - P[i * 3 + 1];
        let dz = P[j * 3 + 2] - P[i * 3 + 2];
        if (rot) [df, dr] = [df * c + dr * s, -df * s + dr * c];
        if (alignLow) {
          [df, dz] = [df * cp + dz * sp, -df * sp + dz * cp];
          [df, dr] = [df * cy + dr * sy, -df * sy + dr * cy];
        }
        const l = hypot3(df, dr, dz) || 1e-6;
        return [[df / l, dr / l, dz / l], l];
      };
      armSave.push([
        sh,
        side,
        seg(low, sh, sh + 1, false, true),
        seg(low, sh + 1, sh + 2, false, true),
        seg(low, sh + 2, sh + 3, false, true),
        seg(up, sh, sh + 1, true, false),
        seg(up, sh + 1, sh + 2, true, false),
        seg(up, sh + 2, sh + 3, true, false),
      ]);
    }
  }
  for (let n = 0; n < UPPER.length; n++) {
    const i = UPPER[n];
    const f = up[i * 3] - up[PELVIS * 3];
    const r = up[i * 3 + 1] - up[PELVIS * 3 + 1];
    const z = up[i * 3 + 2] - up[PELVIS * 3 + 2];
    const tf = low[PELVIS * 3] + f * c + r * s;
    const tr = low[PELVIS * 3 + 1] - f * s + r * c;
    const tz = low[PELVIS * 3 + 2] + z;
    low[i * 3] += (tf - low[i * 3]) * k;
    low[i * 3 + 1] += (tr - low[i * 3 + 1]) * k;
    low[i * 3 + 2] += (tz - low[i * 3 + 2]) * k;
  }
  if (armSave) {
    for (const [sh, side, u1L, u2L, u3L, u1U, u2U, u3U] of armSave) {
      const fb = [0, side, -0.5];
      const d1 = armK <= 0.001 ? u1L[0] : slerpDir(u1L[0], u1U[0], armK, fb);
      const d2 = armK <= 0.001 ? u2L[0] : slerpDir(u2L[0], u2U[0], armK, fb);
      const d3 = armK <= 0.001 ? u3L[0] : slerpDir(u3L[0], u3U[0], armK, fb);
      const l1 = u1L[1] + (u1U[1] - u1L[1]) * armK;
      const l2 = u2L[1] + (u2U[1] - u2L[1]) * armK;
      const l3 = u3L[1] + (u3U[1] - u3L[1]) * armK;
      for (let j = 0; j < 3; j++) {
        low[(sh + 1) * 3 + j] = low[sh * 3 + j] + d1[j] * l1;
        low[(sh + 2) * 3 + j] = low[(sh + 1) * 3 + j] + d2[j] * l2;
        low[(sh + 3) * 3 + j] = low[(sh + 2) * 3 + j] + d3[j] * l3;
      }
    }
  }
  return low;
}

// The right arm of the posed man, on whatever he is made of. armOf keeps
// it aside, from its shoulder; armOn hangs it from that shoulder of `to`,
// `k` of the way (0 to 1). It is not turned with his shoulders as arms()
// turns a pair: a hand up for a ball is where the ball is, and a stride's
// shoulders swing.
const KEPT = new Float64Array(9);
function armOf(P) {
  for (let i = 0; i < 9; i++) KEPT[i] = P[(R_SH + 1) * 3 + i] - P[R_SH * 3 + (i % 3)];
  return KEPT;
}
function armOn(to, kept, k) {
  for (let i = 0; i < 9; i++) to[(R_SH + 1) * 3 + i] += (to[R_SH * 3 + (i % 3)] + kept[i] - to[(R_SH + 1) * 3 + i]) * k;
  return to;
}
// A defender's hand up for the ball (motion.js: pose.reach, how far up
// it is): that arm is the pose's, whatever the rest of him is made of. On the run his stride's arms were over it, and
// standing the idle take's, so it never showed. The arm is all the
// pose's from ARM_BY[1] of the way up, and none of it under ARM_BY[0]:
// it is handed over low, going up and coming down, while the pose's arm
// is still near where a running man carries his. (Handed over by how far
// up it is, the drawn hand was a quarter of the way there when the
// pose's was half way. And coming down, half an arm overhead and half an
// arm swung back is an arm of nearly no length, which points anywhere:
// the hand of a man at a sprint went a third of his size in a frame.)
const ARM_BY = [0.03, 0.2];
// The arms of `from` (below the shoulder) hung from the shoulders of `to`,
// turned as far round as its shoulders are from `from`'s.
function arms(to, from) {
  const yaw = (P) => Math.atan2(P[R_SH * 3 + 1] - P[L_SH * 3 + 1], P[R_SH * 3] - P[L_SH * 3]);
  const a = yaw(to) - yaw(from);
  const c = Math.cos(a);
  const s = Math.sin(a);
  for (let sh = L_SH; sh <= R_SH; sh += 4)
    for (let i = sh + 1; i <= sh + 3; i++) {
      const f = from[i * 3] - from[sh * 3];
      const r = from[i * 3 + 1] - from[sh * 3 + 1];
      to[i * 3] = to[sh * 3] + f * c - r * s;
      to[i * 3 + 1] = to[sh * 3 + 1] + f * s + r * c;
      to[i * 3 + 2] = to[sh * 3 + 2] + from[i * 3 + 2] - from[sh * 3 + 2];
    }
  return to;
}

// His trunk (everything above his hips) leaned `fwd` radians forward and
// `right` to his right about his hips, and turned `turn` to bring his
// right shoulder forward: as rig.js leans and twists a pose.
function lean(P, fwd, right, turn) {
  const cf = Math.cos(fwd), sf = Math.sin(fwd), cr = Math.cos(right), sr = Math.sin(right), ct = Math.cos(turn), st = Math.sin(turn);
  const f0 = P[PELVIS * 3], r0 = P[PELVIS * 3 + 1], z0 = P[PELVIS * 3 + 2];
  for (let n = 0; n < UPPER.length; n++) {
    const i = UPPER[n] * 3;
    const f = P[i] - f0, r = P[i + 1] - r0, z = P[i + 2] - z0;
    const f1 = f * ct + r * st, r1 = -f * st + r * ct;
    const f2 = f1 * cf + z * sf, z1 = -f1 * sf + z * cf;
    P[i] = f0 + f2;
    P[i + 1] = r0 + (r1 * cr + z1 * sr);
    P[i + 2] = z0 + (-r1 * sr + z1 * cr);
  }
  return P;
}
// A shoulder goes up with an arm that is up: by SHRUG (of his size) with
// his hand `SHRUGS[1]` above it, not at all with it `SHRUGS[0]` above.
const SHRUG = 0.045;
const SHRUGS = [0.1, 0.5];
function shrug(P) {
  for (let sh = L_SH; sh <= R_SH; sh += 4) {
    const up = SHRUG * smooth(SHRUGS[0], SHRUGS[1], P[(sh + 2) * 3 + 2] - P[sh * 3 + 2]);
    for (let i = sh; i <= sh + 3; i++) P[i * 3 + 2] += up;
  }
  return P;
}

// The points of a leg below the hip, and that hip.
const LEGS = [[L_HIP, 7, 8, 9], [R_HIP, 11, 12, 13]];

// How a looped take is stepped through when the man covers ground faster
// than it was recorded: no leg turns over more than CADENCE times a second,
// so each stride has to cover more ground than the take's. `stride` is that
// ground, in yards a cycle, and `reach` how much longer than the take's own
// it is (legs are drawn reaching that much farther, up to REACH).
export const CADENCE = 2.4;
const REACH = 1.7;
export function gait(clip, speed) {
  const own = clip.speed * clip.seconds;
  const stride = Math.max(own, speed / CADENCE);
  return { stride, reach: Math.min(REACH, stride / own) };
}

// Legs swinging `k` times as far from under the hips: fore and aft, or to
// the side for a sidestep (`axis` 1).
function reachOut(P, k, axis = 0) {
  if (k <= 1.001) return P;
  for (let hip = L_HIP; hip <= R_HIP; hip += 4) for (let i = hip + 1; i < hip + 4; i++) P[i * 3 + axis] = P[hip * 3 + axis] + (P[i * 3 + axis] - P[hip * 3 + axis]) * k;
  return P;
}

const ORIGIN = { x: 0, y: 0, facing: 0 };
// fromPose() solves at life size into the same joints every time.
const LIFE = { h: 0.5, w: 0.5 };
LIFE.h = 1;
const SOLVED = solve(basePose(), ORIGIN, LIFE, 1);
const put = (out, i, x, y, z) => {
  out[i * 3] = x;
  out[i * 3 + 1] = -y;
  out[i * 3 + 2] = z;
};
const putAt = (out, i, p) => put(out, i, p[0], p[1], p[2]);

// A pose from motion.js as the same 22 points.
function fromPose(pose, build, out) {
  const face = pose.face;
  pose.face = 0;
  LIFE.w = build.w;
  const J = solveInto(SOLVED, pose, ORIGIN, LIFE, 1, 0, 0);
  pose.face = face;
  putAt(out, PELVIS, J.pelvis);
  putAt(out, CHEST, J.chest);
  putAt(out, NECK, J.neck);
  putAt(out, HEAD, J.head);
  const H = J.head, U = J.headUp, Fw = J.headFwd;
  put(out, HEAD_TOP, H[0] + U[0] * 0.15, H[1] + U[1] * 0.15, H[2] + U[2] * 0.15);
  put(out, HEAD_FRONT, H[0] + Fw[0] * 0.1, H[1] + Fw[1] * 0.1, H[2] + Fw[2] * 0.1);
  for (let s = 0; s < 2; s++) {
    const L = J.legs[s];
    const b = s ? R_HIP : L_HIP;
    putAt(out, b, L.hip);
    putAt(out, b + 1, L.knee);
    putAt(out, b + 2, L.ankle);
    putAt(out, b + 3, L.toe);
    const A = J.arms[s], h = A.hand, e = A.elbow;
    const a = s ? R_SH : L_SH;
    putAt(out, a, A.sh);
    putAt(out, a + 1, e);
    putAt(out, a + 2, h);
    put(out, a + 3, h[0] + (h[0] - e[0]) * 0.3, h[1] + (h[1] - e[1]) * 0.3, h[2] + (h[2] - e[2]) * 0.3);
  }
  return out;
}

const unit = (v) => {
  const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const subInto = (o, a, b) => {
  o[0] = a[0] - b[0];
  o[1] = a[1] - b[1];
  o[2] = a[2] - b[2];
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const along = (a, d, l) => [a[0] + d[0] * l, a[1] + d[1] * l, a[2] + d[2] * l];
// `v` with what lies along unit `n` taken out.
const square = (v, n) => {
  const d = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
  return unit3(v[0] - n[0] * d, v[1] - n[1] * d, v[2] - n[2] * d);
};

// The 22 points set on the field at (x, y) facing `face`, as the joints the
// bodies are drawn from: the directions are the recording's, the bone
// lengths the rig's, and the lower foot is put back at the height the
// recording had it.
// The head of the player the camera sits in, as he gets up: from how it
// was turned when he started, it comes level (over `SLOW_RISE.levels`
// seconds) and then round to face downfield, the shorter way, at
// `SLOW_RISE.turnsAt` radians a second (the offense goes toward higher y).
// It is his to turn however his body is bent: nobody sees it but him.
//
// `aim` is kept between frames: { yaw, tip } where it started, and yaw goes
// on from there. Its tip is measured over the top: flat on his back his
// head is tipped a quarter turn up or past it, facing the way his body
// does, and it comes forward through straight up. (Measured as a compass
// bearing, a head past straight up faces the other way, and a view that
// follows it would spin half a turn as it came through.) `since`: seconds
// since he started.
function aimHead(J, aim, since, dt, k) {
  if (aim.yaw === undefined) {
    const f = J.headFwd;
    const flat = hypot2(f[0], f[1]);
    if (flat > 0.3) [aim.yaw, aim.tip] = [Math.atan2(f[1], f[0]), Math.atan2(f[2], flat)];
    else {
      // (His face to the sky: the way his body faces, a quarter turn from
      // the line of his shoulders and hips.)
      const rx = J.right[0] + J.hipRight[0], ry = J.right[1] + J.hipRight[1];
      aim.yaw = Math.atan2(rx, -ry);
      aim.tip = Math.atan2(f[2], f[0] * Math.cos(aim.yaw) + f[1] * Math.sin(aim.yaw));
    }
    aim.from = [...f];
    aim.up = [...J.headUp];
  }
  const tip = aim.tip * (1 - smooth(SLOW_RISE.levels[0], SLOW_RISE.levels[1], since));
  // (It turns once it is nearly level: turning a head that is tipped
  // right back or right down is rolling it.)
  const rate = SLOW_RISE.turnsAt * (1 - smooth(0.35, 0.6, Math.abs(tip))) * dt;
  aim.yaw += clamp(angleDiff(Math.PI / 2, aim.yaw), -rate, rate);
  const cy = Math.cos(aim.yaw), sy = Math.sin(aim.yaw), ct = Math.cos(tip), st = Math.sin(tip);
  // (Over the first tenth of a second, from exactly how it was.)
  const was = 1 - smooth(0, 0.1, since);
  const fwd = unit3(cy * ct * (1 - was) + aim.from[0] * was, sy * ct * (1 - was) + aim.from[1] * was, st * (1 - was) + aim.from[2] * was);
  const up = unit3(-st * cy * (1 - was) + aim.up[0] * was, -st * sy * (1 - was) + aim.up[1] * was, ct * (1 - was) + aim.up[2] * was);
  const d = up[0] * fwd[0] + up[1] * fwd[1] + up[2] * fwd[2];
  J.headUp = unit3(up[0] - fwd[0] * d, up[1] - fwd[1] * d, up[2] - fwd[2] * d);
  J.headFwd = fwd;
  J.head = along(J.neck, J.headUp, DIM.head * k);
  return J;
}

// From point a to point b, on the field, as a unit vector (square to `n`
// when given).
function span(P, b, a, cf, sf, k, n) {
  const f = (P[b * 3] - P[a * 3]) * k, r = (P[b * 3 + 1] - P[a * 3 + 1]) * k;
  const x = f * cf + r * sf, y = f * sf - r * cf, z = (P[b * 3 + 2] - P[a * 3 + 2]) * k;
  return n ? square3(x, y, z, n) : unit3(x, y, z);
}
// A bone `l` long from `o`, the way point b is from point a.
function bone(P, cf, sf, k, o, b, a, l) {
  const f = P[b * 3] - P[a * 3], r = P[b * 3 + 1] - P[a * 3 + 1];
  const dx = (f * cf + r * sf) * k, dy = (f * sf - r * cf) * k, dz = (P[b * 3 + 2] - P[a * 3 + 2]) * k;
  const n = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
  return [o[0] + (dx / n) * l, o[1] + (dy / n) * l, o[2] + (dz / n) * l];
}

export function place(P, x, y, face, k, build) {
  const cf = Math.cos(face);
  const sf = Math.sin(face);
  const i = PELVIS * 3;
  const pelvis = [x + (P[i] * cf + P[i + 1] * sf) * k, y + (P[i] * sf - P[i + 1] * cf) * k, P[i + 2] * k];
  const T = span(P, CHEST, PELVIS, cf, sf, k, null);
  const hipRight = span(P, R_HIP, L_HIP, cf, sf, k, null);
  const right = span(P, R_SH, L_SH, cf, sf, k, T);
  const chest = along(pelvis, T, DIM.torso * k);
  const neck = along(chest, T, DIM.neck * k);
  const headUp = span(P, HEAD_TOP, HEAD, cf, sf, k, null);
  const head = along(neck, headUp, DIM.head * k);
  const headFwd = span(P, HEAD_FRONT, HEAD, cf, sf, k, headUp);
  const J = { pelvis, chest, neck, head, headUp, headFwd, spine: T, right, hipRight, legs: [], arms: [], k };
  const hipW = DIM.hipHalf * (0.9 + build.w * 0.1) * k;
  const shW = DIM.shHalf * build.w * k;
  let low = Infinity;
  let was = Infinity;
  for (let s = 0; s < 2; s++) {
    const side = s ? 1 : -1;
    const b = s ? R_HIP : L_HIP;
    const hip = [pelvis[0] + hipRight[0] * side * hipW, pelvis[1] + hipRight[1] * side * hipW, pelvis[2] - 0.02 * k];
    const knee = bone(P, cf, sf, k, hip, b + 1, b, DIM.thigh * k);
    const ankle = bone(P, cf, sf, k, knee, b + 2, b + 1, DIM.shin * k);
    const toe = bone(P, cf, sf, k, ankle, b + 3, b + 2, 0.16 * k);
    J.legs.push({ hip, knee, ankle, toe });
    low = Math.min(low, ankle[2]);
    was = Math.min(was, P[(b + 2) * 3 + 2] * k);
    const a = s ? R_SH : L_SH;
    const sh = [chest[0] + right[0] * side * shW - T[0] * 0.03 * k, chest[1] + right[1] * side * shW - T[1] * 0.03 * k, chest[2] + right[2] * side * shW - T[2] * 0.03 * k];
    const elbow = bone(P, cf, sf, k, sh, a + 1, a, DIM.upperArm * k);
    const hand = bone(P, cf, sf, k, elbow, a + 2, a + 1, DIM.foreArm * k);
    J.arms.push({ sh, elbow, hand });
  }
  const dz = Math.max(was, 0.05 * k) - low;
  pelvis[2] += dz;
  chest[2] += dz;
  neck[2] += dz;
  head[2] += dz;
  const floor = 0.03 * k;
  for (let s = 0; s < 2; s++) {
    const L = J.legs[s], A = J.arms[s];
    L.hip[2] = Math.max(floor, L.hip[2] + dz);
    L.knee[2] = Math.max(floor, L.knee[2] + dz);
    L.ankle[2] = Math.max(floor, L.ankle[2] + dz);
    L.toe[2] = Math.max(floor, L.toe[2] + dz);
    A.sh[2] = Math.max(floor, A.sh[2] + dz);
    A.elbow[2] = Math.max(floor, A.elbow[2] + dz);
    A.hand[2] = Math.max(floor, A.hand[2] + dz);
  }
  return J;
}

// Whatever he is made of, a hand or a foot goes no faster than a man's
// does (yards a second for a man of life size, over the ground he covers;
// he is drawn up to 1.6 times life size, and his hands and feet go that
// much further), as motion.js holds a pose's to. Not his arms while he
// throws: the throw is one take, its hand goes at thirty yards a second,
// and the ball leaves from where the take has it. The takes and the poses
// each keep to it, but what is made of two of them need not. A man is
// built from the directions of his points' limbs, so part way through a
// change from arms reaching to arms pumping an arm that is nearly no
// length swings right round, and his hand went two thirds of a yard in a
// frame. A defender's hand up for the ball was under his stride's arms
// until he slowed, and was then uncovered in two frames. (That arm is
// the pose's now whatever he is made of, ARM_BY, and when the ball is
// nearly on him as it comes within his reach, it is in one.) A defender's foot
// through a change from a run to a shuffle, as his hips swing round, was
// at a sprinter's. The end of the limb is held to the speed, and its
// elbow or knee set to suit.
const FASTEST = { hand: 25, foot: 21 };
const NOWHERE = [0, 0];
// The middle joint of a limb from `a` to `b` whose bones are `l1` and `l2`
// long, on the side `m` (where it was) is. Returns [middle, end]: the end
// is `b`, or as near it as the limb reaches.
function jointed(a, b, m, l1, l2) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const far = hypot3(abx, aby, abz) || 1e-6;
  const d = clamp(far, Math.abs(l1 - l2) + 1e-4, l1 + l2 - 1e-4);
  const ux = abx / far, uy = aby / far, uz = abz / far;
  const on = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const out = Math.sqrt(Math.max(0, l1 * l1 - on * on));
  const amx = m[0] - a[0], amy = m[1] - a[1], amz = m[2] - a[2];
  const dot = amx * ux + amy * uy + amz * uz;
  let nx = amx - ux * dot, ny = amy - uy * dot, nz = amz - uz * dot;
  // (A limb that was straight bends the way a knee or an elbow does not
  // matter much: it is nearly straight still.)
  if (hypot3(nx, ny, nz) < 1e-5) {
    if (Math.abs(uz) < 0.9) { nx = uy * 1 - uz * 0; ny = uz * 0 - ux * 1; nz = ux * 0 - uy * 0; }
    else { nx = 1; ny = 0; nz = 0; }
  }
  const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
  nx /= l; ny /= l; nz /= l;
  return [[a[0] + ux * on + nx * out, a[1] + uy * on + ny * out, a[2] + uz * on + nz * out], [a[0] + ux * d, a[1] + uy * d, a[2] + uz * d]];
}
// J's hands and feet held to FASTEST since they were at `was` ([left hand,
// right hand, left ankle, right ankle], each from where he stands), `dt`
// seconds ago (his feet only, while he is `throwing`). Returns where they
// are now, to keep for the next frame.
function heldTo(J, was, x, y, dt, throwing, held = false) {
  const k = J.k;
  const ends = was || [v3(), v3(), v3(), v3()];
  for (let i = 0; i < 4; i++) {
    const arm = i < 2;
    const limb = arm ? J.arms[i] : J.legs[i - 2];
    const end = arm ? limb.hand : limb.ankle;
    let ax = end[0] - x, ay = end[1] - y, az = end[2];
    const w = ends[i];
    if (was && !(arm && throwing)) {
      const most = (arm ? FASTEST.hand : FASTEST.foot) * dt * k;
      const far = hypot3(ax - w[0], ay - w[1], az - w[2]);
      if (far > most && (dt > 0 || held)) {
        const f = most / far;
        const to = set3(HELD_TO, x + w[0] + (ax - w[0]) * f, y + w[1] + (ay - w[1]) * f, Math.max(0.03 * k, w[2] + (az - w[2]) * f));
        const sol = arm ? jointed(limb.sh, to, limb.elbow, DIM.upperArm * k, DIM.foreArm * k) : jointed(limb.hip, to, limb.knee, DIM.thigh * k, DIM.shin * k);
        const mid = sol[0], got = sol[1];
        if (arm) { limb.elbow = mid; limb.hand = got; }
        else {
          limb.toe = [limb.toe[0] + got[0] - end[0], limb.toe[1] + got[1] - end[1], Math.max(0.03 * k, limb.toe[2] + got[2] - end[2])];
          limb.knee = mid; limb.ankle = got;
        }
        ax = got[0] - x; ay = got[1] - y; az = got[2];
      }
    }
    w[0] = ax; w[1] = ay; w[2] = az;
  }
  return ends;
}
const HELD_TO = v3();

// A blocker in his set (pose.sets), or turning to a man who has got by him
// (pose.pivots), steps, however fast he is going. His legs are his set's
// take, drawn from his hips, and a take advances with the ground he
// covers: sliding with his man, kicking back into his set, or turned on
// the spot, his feet slid over the turf with him or went round with him as
// on a turntable. Each foot stays on the turf where it is, pointing as it
// was, until his hips have left it `reach` yards from where it belongs;
// then it steps over `takes` seconds, `lifts` yards up in the middle. It
// lands where it will belong by then, as his hips are going and turning,
// and on the way the simulation has him going as far as `leads` seconds
// of it take him (no more than `reach`): a foot that went after a mark
// moving with his hips came down still going. The feet take turns, the
// next once the other is `lands` of the way down (either, at once, `far`
// yards out). The one ahead goes first: along the way the simulation has
// him going, or, with it under `moving` yards a second, the way his hips
// are drawn going. Turning faster than `opens` radians a second it is the
// one on the side he turns to, which drops back, and it may go again.
// Where a foot belongs is where the take has it from his hips on the
// whole of its stride (as it had it at each of `phases` points through
// the stride, the last time he was there): a take's own feet swing on
// through it, and a foot set down where the take's was when it landed had
// to go again at once. A foot down is at the height a man's ankle is
// standing. Out of his set the take has his legs again (`eases`).
// A man who has been beaten (turns: pose.beaten) is stepping aside as his
// man goes by (glide: motion.js glideAhead) and turning to run after him:
// his foot lands where his hips will be by then as the simulation has him
// going and as he steps aside (the hips drawn going lagged that, and the
// foot came down behind him), and never across the other foot, as his hips
// will be turned by then (`apart` yards from it at least). A foot his
// turning has brought that near across the other steps at once. His first
// step is with the foot on the side his head has gone (look, over `looks`
// radians): the other waits for it (unless it is `far` out), as it was
// the foot his stepping aside left behind that went first. It opens his
// hips: it lands where it will belong with them turned that way as fast
// as they turn to the man (PIVOTS), ahead of them (as they were turning,
// it landed under him, as soon as it was picked up a frame sooner).
// goes: how fast the simulation has him going, [x, y] yards a second.
// r.feet: { hold, hips and a: where his hips were and which way across,
// moves: how fast they are going and turning ([x, y] yards and radians a
// second), last: the foot that stepped last, at: [each foot: where it is
// on the turf, which way it points, how far through a step (-1: down),
// where the step began and where it lands, where the take had it from his
// hips (along them and across) at each point of its stride] }.
const PIVOT = { reach: 0.15, far: 0.4, leads: 0.15, phases: 8, takes: 0.14, lands: 0.8, lifts: 0.06, eases: 8, opens: 2, moving: 0.5, apart: 0.1, looks: 0.1, strides: [0.5, 1.3] };
// Scratch for stepsRound().
const WANT = [[0.5, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]], BELONGS = [[0.5, 0.5], [0.5, 0.5]], OFFS = [0.5, 0.5], HIPS = [0.5, 0.5];
const LEFT_FIRST = [0, 1], RIGHT_FIRST = [1, 0], NO_WAY = [0, 0], FOOT_TO = v3(), FOOT_POLE = v3();
function stepsRound(J, r, on, dt, k, jump, goes, { turns = false, look = 0, glide = null, strides = false, keeps = false, fight = null, chop = 0, own = -1, near = null, sought = false } = {}) {
  // (From the frame he sets: his feet are where they are. Not in protection
  // (strides: out in front of a screen, or run-blocking), his stride has
  // his legs once he goes faster than a man steps, and at once.)
  const most = own >= 0 ? own : strides ? 1 - smooth(PIVOT.strides[0], PIVOT.strides[1], r.sp) : 1;
  const holds = on ? most : 0;
  if (jump || sought) sought = sought && holds > 0.9;
  if (sought) r.feet = null;
  if ((jump && !sought) || (holds < 0.02 && !r.feet)) {
    r.feet = null;
    return;
  }
  const want = WANT;
  for (let i = 0; i < 2; i++) {
    const L = J.legs[i], w = want[i];
    w[0] = L.ankle[0]; w[1] = L.ankle[1]; w[2] = L.toe[0] - L.ankle[0]; w[3] = L.toe[1] - L.ankle[1];
  }
  const h0 = J.legs[0].hip, h1 = J.legs[1].hip;
  // (A fighter's hips move over his feet, which then step after a share of
  // the way they went sideways.)
  const moved = fight && fight.over;
  const hips = HIPS;
  if (moved) { hips[0] = (h0[0] + h1[0]) / 2 - moved[0]; hips[1] = (h0[1] + h1[1]) / 2 - moved[1]; }
  else { hips[0] = (h0[0] + h1[0]) / 2; hips[1] = (h0[1] + h1[1]) / 2; }
  const wentX = moved ? fight.went[0] * FIGHT.follows : 0, wentY = moved ? fight.went[1] * FIGHT.follows : 0;
  const a = Math.atan2(h1[1] - h0[1], h1[0] - h0[0]);
  const ca = Math.cos(a), sa = Math.sin(a);
  const fresh = !r.feet;
  if (!r.feet) r.feet = { hold: holds, hips: [hips[0], hips[1]], a, moves: [0, 0, 0], at: want.map((w) => ({ x: w[0], y: w[1], tx: w[2], ty: w[3], t: -1, from: [0, 0, 0, 0], was: [] })) };
  const F = r.feet;
  // (own: a rusher who otherwise strides takes up chopping feet. They ease
  // in, and go on easing when he leaves them.)
  if (own >= 0) F.own = true;
  if (fresh && F.own && !sought) F.hold = 0;
  const ease = (holds - F.hold) * (1 - Math.exp(-dt * (F.own ? 12 : PIVOT.eases)));
  F.hold = F.own ? F.hold + clamp(ease, -dt * 4, dt * 6) : Math.min(most, F.hold + ease);
  if (holds < 0.02 && F.hold < 0.02) {
    r.feet = null;
    return;
  }
  if (dt > 0) {
    const e = 1 - Math.exp(-dt * 12), M = F.moves;
    M[0] += ((hips[0] - F.hips[0]) / dt - M[0]) * e;
    M[1] += ((hips[1] - F.hips[1]) / dt - M[1]) * e;
    M[2] += (angleDiff(a, F.a) / dt - M[2]) * e;
  }
  F.hips[0] = hips[0]; F.hips[1] = hips[1]; F.a = a;
  const phase = Math.floor((((r.ph % 1) + 1) % 1) * PIVOT.phases);
  const belongs = BELONGS;
  for (let i = 0; i < 2; i++) {
    const f = F.at[i], dx = want[i][0] - hips[0], dy = want[i][1] - hips[1], seen = f.was;
    const here = seen[phase] || (seen[phase] = [0, 0]);
    here[0] = dx * ca + dy * sa; here[1] = -dx * sa + dy * ca;
    let u = 0, v = 0, n = 0;
    for (let j = 0; j < seen.length; j++) {
      const w = seen[j];
      if (!w) continue;
      u += w[0]; v += w[1]; n++;
    }
    u /= n; v /= n;
    belongs[i][0] = hips[0] + u * ca - v * sa; belongs[i][1] = hips[1] + u * sa + v * ca;
  }
  // A fighting man keeps chopping his feet whether or not he covers ground,
  // over a stance of his own, his weight on the foot that is down.
  if (fight) {
    if (F.n === undefined) { F.n = 1; F.at[0].n = 0; F.at[1].n = 1; }
    F.rest = F.at[0].t < 0 && F.at[1].t < 0 ? (F.rest || 0) + dt : 0;
    F.stance = (F.stance || 0) + (chop - (F.stance || 0)) * (fresh && sought ? 1 : F.own && own < 0 ? 0 : 1 - Math.exp(-dt * 8));
    if (F.stance > 1e-3)
      for (let i = 0; i < 2; i++) {
        const spot = chopSpot(fight, i, F.at[i].n);
        const bx = hips[0] + wentX + (spot[0] * ca - spot[1] * sa) * k, by = hips[1] + wentY + (spot[0] * sa + spot[1] * ca) * k;
        belongs[i][0] += (bx - belongs[i][0]) * F.stance; belongs[i][1] += (by - belongs[i][1]) * F.stance;
      }
  }
  // (Sought in a replay, his feet are already under him.)
  if (fresh && sought && F.stance > 0.5)
    F.at.forEach((f, i) => {
      f.base = moved ? [wentX, wentY] : NO_WAY;
      const sp = i ? 0.3 : -0.3, l = 0.155 * k;
      f.x = belongs[i][0]; f.y = belongs[i][1]; f.tx = (-sa + ca * sp) * l; f.ty = (ca + sa * sp) * l;
    });
  const chopping = !!fight && chop > 0.5 && !turns;
  const due = chopping && dt > 0 && chopDue(fight, F.rest);
  // (His weight gone well over to one side, the foot on that side steps
  // out under it, then the other comes after.)
  let after = -1;
  if (chopping && fight.w > 0.5 && dt > 0) {
    const lead = F.led;
    const b0 = F.at[0].base || NO_WAY, b1 = F.at[1].base || NO_WAY;
    const lagX = wentX - b0[0], lagY = wentY - b0[1];
    const far0 = hypot2(lagX, lagY) > 0.1 * k, far1 = hypot2(wentX - b1[0], wentY - b1[1]) > 0.1 * k;
    if (far0 && far1) after = lagX * ca + lagY * sa > 0 ? 1 : 0;
    else if (lead !== undefined && (lead ? far0 : far1)) after = 1 - lead;
  }
  const follows = after >= 0;
  const next = follows ? after : F.last === undefined ? (fight && fight.seed > 0.5 ? 1 : 0) : 1 - F.last;
  // (legs[0] is his left: turning left, to positive angles, it is his left foot.)
  const opening = turns && !F.opened && Math.abs(look) > PIVOT.looks ? (look > 0 ? 0 : 1) : -1;
  const spins = opening >= 0 ? opening : Math.abs(F.moves[2]) > PIVOT.opens ? (F.moves[2] > 0 ? 0 : 1) : -1;
  // (Which way he goes: as the simulation has him going, or, stopped
  // there, as he is drawn going, given way.)
  const way = hypot2(goes[0], goes[1]) > PIVOT.moving ? goes : F.moves;
  const ahead = (spins >= 0 ? spins : (belongs[1][0] - belongs[0][0]) * way[0] + (belongs[1][1] - belongs[0][1]) * way[1] > 0) ? RIGHT_FIRST : LEFT_FIRST;
  const offs = OFFS;
  for (let i = 0; i < 2; i++) offs[i] = hypot2(belongs[i][0] - F.at[i].x, belongs[i][1] - F.at[i].y);
  const gap = PIVOT.apart * k;
  // (How far his right foot is to the right of his left, across his hips.)
  const across = ((F.at[1].x - hips[0]) * ca + (F.at[1].y - hips[1]) * sa) - ((F.at[0].x - hips[0]) * ca + (F.at[0].y - hips[1]) * sa);
  for (let nth = 0; nth < 2; nth++) {
    const i = ahead[nth];
    const f = F.at[i], o = F.at[1 - i], L = J.legs[i], w = want[i];
    const off = offs[i];
    // (The feet take turns, unless the other one is where it belongs or
    // he is opening to this one's side.)
    const turn = F.last !== i || offs[1 - i] < off / 2 || i === spins;
    const crossing = (turns || (keeps && across < 0)) && across < gap / 2 && (o.t < 0 || o.t >= PIVOT.lands);
    const waits = opening >= 0 && i !== opening && off <= PIVOT.far * k;
    const chops = (due || follows) && i === next && f.t < 0 && o.t < 0 && spins < 0;
    // (Before a foot is left trailing, it goes.)
    const trails = chopping && o.t < 0 && f.t < 0 && off > 0.18 * k && hypot2(f.x - L.hip[0], f.y - L.hip[1]) > 0.42 * k;
    if (dt > 0 && f.t < 0 && !waits && (chops || trails || (off > (chopping ? (fight.left > 0 || fight.w <= 0.5 ? 0.22 : 0.3) : PIVOT.reach) * k && turn && (o.t < 0 || o.t >= PIVOT.lands)) || off > PIVOT.far * k || crossing)) {
      F.last = i;
      if (i === opening) F.opened = true;
      [f.takes, f.lifts] = chopping ? nextChop(fight) : [PIVOT.takes, PIVOT.lifts];
      f.base = moved ? [wentX, wentY] : NO_WAY;
      if (follows && chops) F.led = F.led === 1 - i ? undefined : i;
      else if (F.led === 1 - i) F.led = undefined;
      if (chopping && off > 0.3 * k) f.takes = Math.min(f.takes, PIVOT.takes);
      const T = f.takes, M = F.moves;
      const [lx, ly] = chopping && hypot2(goes[0], goes[1]) < PIVOT.moving ? M : goes;
      const lead = chopping
        ? Math.min(fight.plant, (0.24 * k) / Math.max(1e-6, hypot2(lx, ly)))
        : Math.min(PIVOT.leads, (PIVOT.reach * k) / Math.max(1e-6, hypot2(goes[0], goes[1])));
      if (chopping) {
        f.n = ++F.n;
        const spot = chopSpot(fight, i, f.n);
        belongs[i][0] = hips[0] + wentX + (spot[0] * ca - spot[1] * sa) * k; belongs[i][1] = hips[1] + wentY + (spot[0] * sa + spot[1] * ca) * k;
      }
      const by = turns && glide ? glideAhead(glide, T) : null;
      const [gx, gy] = chopping ? [lx * T, ly * T] : turns ? [goes[0] * T + (by ? by[0] : 0), goes[1] * T + (by ? by[1] : 0)] : [M[0] * T, M[1] * T];
      const spin = i === opening ? Math.sign(look) * Math.max(Math.abs(M[2]), PIVOTS) : M[2];
      const u = belongs[i][0] - hips[0], v = belongs[i][1] - hips[1], cw = Math.cos(spin * T), sw = Math.sin(spin * T);
      const to = [hips[0] + gx + u * cw - v * sw + lx * lead, hips[1] + gy + u * sw + v * cw + ly * lead];
      if (chopping) {
        const hx = hips[0] + wentX + gx, hy = hips[1] + wentY + gy;
        if (near && near.wake) near.wake(to[0], to[1], 2.5 * k);
        if (near) clearOf(to, [L.hip[0] + gx, L.hip[1] + gy], near, fight.id, k);
        // Within his own stance: not far toward his man, out to the side
        // or behind him.
        const sg = i ? 1 : -1;
        const u0 = ((to[0] - hx) * ca + (to[1] - hy) * sa) * sg / k, v0 = (-(to[0] - hx) * sa + (to[1] - hy) * ca) / k;
        const onward = Math.max(0, (-lx * sa + ly * ca) * lead) / k;
        const u1 = clamp(u0, 0.06, 0.3) * sg * k, v1 = clamp(v0, fight.def ? -0.33 : -0.38, 0.02 + 0.4 * onward) * k;
        to[0] = hx + u1 * ca - v1 * sa; to[1] = hy + u1 * sa + v1 * ca;
      }
      if (turns || keeps)
        for (const w of new Set([spin, M[2]])) {
          const cb = Math.cos(a + w * T), sb = Math.sin(a + w * T);
          const side = (q) => (q[0] - hips[0] - gx) * cb + (q[1] - hips[1] - gy) * sb;
          const there = o.t >= 0 ? o.to : [o.x, o.y];
          const over = i === 0 ? side(to) - (side(there) - gap) : side(there) + gap - side(to);
          if (over > 0) [to[0], to[1]] = [to[0] + (i === 0 ? -over : over) * cb, to[1] + (i === 0 ? -over : over) * sb];
        }
      [f.t, f.from, f.to, f.spin] = [0, [f.x, f.y, f.tx, f.ty], to, spin];
    }
    let up = 0;
    if (f.t >= 0 && turns) {
      // (Beaten with a foot in the air, picked up before or turning faster
      // than it was aimed for: it is brought to its own side of the other,
      // from where it is, and lands apart. The other is where it will be as
      // this one lands: one picked up since is not yet where it is going.)
      const u = smooth(0, 1, f.t), R = (1 - Math.min(1, f.t)) * (f.takes || PIVOT.takes);
      const ot = o.t >= 0 ? o.t + 1 - f.t : -1;
      const there = ot < 0 ? [o.x, o.y] : ot >= 1 ? o.to : [0, 1].map((n) => o.from[n] + (o.to[n] - o.from[n]) * smooth(0, 1, ot));
      let d = 0;
      const cb = Math.cos(a), sb = Math.sin(a);
      for (const w of new Set([f.spin, F.moves[2]])) {
        const cw = Math.cos(a + w * R), sw = Math.sin(a + w * R);
        const side = (q) => q[0] * cw + q[1] * sw;
        const to = [f.to[0] + d * cb, f.to[1] + d * sb];
        const over = i === 0 ? side(to) - side(there) + gap : side(there) + gap - side(to);
        if (over > 0) d += ((i === 0 ? -over : over) / Math.max(0.5, cb * cw + sb * sw));
      }
      if (d && u < 0.95) {
        const dx = d * cb, dy = d * sb;
        f.to[0] = f.to[0] + dx; f.to[1] = f.to[1] + dy;
        f.from[0] = f.from[0] - (dx * u) / (1 - u); f.from[1] = f.from[1] - (dy * u) / (1 - u);
      }
    }
    if (f.t >= 0) {
      f.t += dt / (f.takes || PIVOT.takes);
      const u = smooth(0, 1, f.t);
      // (Chopping, his toes point ahead and a little out.)
      let tx = w[2], ty = w[3];
      if (f.lifts > PIVOT.lifts) {
        const sp = i ? 0.3 : -0.3, l = 0.155 * k;
        tx = (-sa + ca * sp) * l;
        ty = (ca + sa * sp) * l;
      }
      const fr = f.from;
      f.x = fr[0] + (f.to[0] - fr[0]) * u; f.y = fr[1] + (f.to[1] - fr[1]) * u;
      f.tx = fr[2] + (tx - fr[2]) * u; f.ty = fr[3] + (ty - fr[3]) * u;
      up = (f.lifts || PIVOT.lifts) * k * Math.sin(Math.PI * Math.min(1, f.t));
      if (f.t >= 1) f.t = -1;
    }
    const to = set3(FOOT_TO, w[0] + (f.x - w[0]) * F.hold, w[1] + (f.y - w[1]) * F.hold, L.ankle[2] + (DIM.ankleZ * k + up - L.ankle[2]) * F.hold);
    // (The knee bends over the planted toe and ahead of the hips, a little
    // out, and that way turns no faster than a knee does. Bent toward the
    // take's knee, which swings on elsewhere, it flipped across the leg.)
    const out = (i ? 0.25 : -0.25) * (1 - 0.6 * (F.stance || 0));
    const tl = hypot2(f.tx, f.ty) || 1;
    const wantA = Math.atan2(ca * 0.6 + (f.ty / tl) * 0.4 + sa * out, -sa * 0.6 + (f.tx / tl) * 0.4 + ca * out);
    f.bend = f.bend === undefined ? wantA : f.bend + clamp(angleDiff(wantA, f.bend), -KNEE_TURNS * dt, KNEE_TURNS * dt);
    const pole = set3(FOOT_POLE, L.hip[0] + Math.cos(f.bend) * k, L.hip[1] + Math.sin(f.bend) * k, L.hip[2] + 0.1 * k);
    for (let n = 0; n < 3; n++) pole[n] = L.knee[n] + (pole[n] - L.knee[n]) * F.hold;
    // (Over the last of a leg's length the knee comes straight gradually.)
    if (F.stance > 1e-3 || F.own) {
      const full = (DIM.thigh + DIM.shin) * k, far = hypot3(to[0] - L.hip[0], to[1] - L.hip[1], to[2] - L.hip[2]);
      const from0 = 0.9 * full;
      if (far > from0) {
        const q = (from0 + 0.099 * full * (1 - Math.exp(-(far - from0) / (0.099 * full)))) / far;
        const hard = Math.min(1, full / far), m = hard + (q - hard) * (F.own ? 1 : Math.min(1, F.stance * 3));
        for (let n = 0; n < 3; n++) to[n] = L.hip[n] + (to[n] - L.hip[n]) * m;
      }
    }
    const sol = jointed(L.hip, to, pole, DIM.thigh * k, DIM.shin * k), mid = sol[0], got = sol[1];
    L.toe = [got[0] + w[2] + (f.tx - w[2]) * F.hold, got[1] + w[3] + (f.ty - w[3]) * F.hold, Math.max(0.03 * k, L.toe[2] + got[2] - L.ankle[2])];
    if (F.stance > 1e-3) L.toe[2] += (Math.max(0.03 * k, got[2] - 0.05 * k - up * 0.25) - L.toe[2]) * F.stance * F.hold;
    L.knee = mid; L.ankle = got;
  }
  if (fight) {
    const t0 = F.at[0].t, t1 = F.at[1].t;
    const air0 = t0 >= 0 ? Math.sin(Math.PI * Math.min(1, t0)) : 0, air1 = t1 >= 0 ? Math.sin(Math.PI * Math.min(1, t1)) : 0;
    const e = 1 - Math.exp(-dt * 14);
    fight.chop += (Math.max(air0, air1) * F.hold - fight.chop) * e;
    // (Weight over the foot that is down.)
    fight.weight += ((air0 - air1) * F.hold - fight.weight) * e;
  }
}

function drawnAt(out, i, v) {
  out[i * 3] = v[0]; out[i * 3 + 1] = v[1]; out[i * 3 + 2] = v[2];
}
function drawnAhead(out, i, J, d) {
  out[i * 3] = J.head[0] + d[0] * 0.1 * J.k; out[i * 3 + 1] = J.head[1] + d[1] * 0.1 * J.k; out[i * 3 + 2] = J.head[2] + d[2] * 0.1 * J.k;
}
// The joints as drawn, laid out as the 22 points are.
function drawnOf(J, out = new Float64Array(N * 3)) {
  drawnAt(out, 0, J.pelvis); drawnAt(out, 1, J.chest); drawnAt(out, 2, J.neck); drawnAt(out, 3, J.head);
  drawnAhead(out, 4, J, J.headUp); drawnAhead(out, 5, J, J.headFwd);
  for (let i = 0; i < 2; i++) {
    const L = J.legs[i], b = L_HIP + i * 4;
    drawnAt(out, b, L.hip); drawnAt(out, b + 1, L.knee); drawnAt(out, b + 2, L.ankle); drawnAt(out, b + 3, L.toe);
    const A = J.arms[i], a = i ? R_SH : L_SH;
    drawnAt(out, a, A.sh); drawnAt(out, a + 1, A.elbow); drawnAt(out, a + 2, A.hand); drawnAt(out, a + 3, A.hand);
  }
  return out;
}
// The pose P moved by however far the joints drawn (`now`) are from the
// joints P alone gives (`was`), so that a fall starts from the man on
// screen.
function asDrawn(P, was, now, face, k) {
  const c = Math.cos(face) / k, s = Math.sin(face) / k;
  for (let i = 0; i < N * 3; i += 3) {
    const dx = now[i] - was[i], dy = now[i + 1] - was[i + 1];
    P[i] += dx * c + dy * s;
    P[i + 1] += dx * s - dy * c;
    P[i + 2] += (now[i + 2] - was[i + 2]) / k;
  }
}

function keepLegs(byId, all, id, J, now) {
  let o = byId.get(id);
  if (!o) {
    o = { id, x: 0, y: 0, t: now, legs: [[0, 0, 0, 0], [0, 0, 0, 0]] };
    byId.set(id, o);
    all.push(o);
  }
  o.x = J.pelvis[0]; o.y = J.pelvis[1]; o.t = now;
  for (let i = 0; i < 2; i++) {
    const L = J.legs[i], q = o.legs[i];
    q[0] = L.knee[0]; q[1] = L.knee[1]; q[2] = L.ankle[0]; q[3] = L.ankle[1];
  }
}

// Hands to the ball itself. The recorded catch reaches one fixed spot in
// front of him; over the last `from` seconds of the flight both hands go to
// where the ball will be, as far as his arms reach and no nearer his chest
// than `near` (yards of his size), and stay on it as he brings it in.
const MEET = { from: 0.24, by: 0.03, near: 0.3, low: 0.55, high: 2.15, apart: 0.085, back: 0.05, follows: 30 };
// Where his hands meet a ball arriving at `at` (world), for the body J
// turned `turn` radians to his left from `face`.
function meetAt(J, at, face, turn) {
  const k = J.k;
  const a = J.arms[0].sh, b = J.arms[1].sh;
  const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const way = face + turn;
  const fx = Math.cos(way), fy = Math.sin(way);
  let f = ((at[0] - c[0]) * fx + (at[1] - c[1]) * fy) / k;
  let r = ((at[0] - c[0]) * fy - (at[1] - c[1]) * fx) / k;
  f = Math.max(MEET.near, f);
  r = clamp(r, -0.35, 0.35);
  const far = hypot2(f, r);
  if (far > 0.5) [f, r] = [(f * 0.5) / far, (r * 0.5) / far];
  const z = clamp(at[2] / k, MEET.low, MEET.high);
  return [c[0] + (f * fx + r * fy) * k, c[1] + (f * fy - r * fx) * k, z * k];
}
// Both of J's hands `w` of the way to either side of `to`.
function handsTo(J, to, way, w) {
  const k = J.k;
  const fx = Math.cos(way), fy = Math.sin(way);
  for (let i = 0; i < 2; i++) {
    const A = J.arms[i];
    const s = (i ? 1 : -1) * MEET.apart * k;
    const goal = [to[0] + fy * s - fx * MEET.back * k, to[1] - fx * s - fy * MEET.back * k, to[2] - 0.03 * k];
    const hint = [A.sh[0] + (fy * (i ? 0.5 : -0.5) - fx * 0.2) * k, A.sh[1] + (-fx * (i ? 0.5 : -0.5) - fy * 0.2) * k, A.sh[2] - 0.6 * k];
    const [, got] = jointed(A.sh, goal, hint, DIM.upperArm * k * 0.97, DIM.foreArm * k * 0.97);
    const end = [0, 1, 2].map((n) => A.hand[n] + (got[n] - A.hand[n]) * w);
    const pole = [0, 1, 2].map((n) => A.elbow[n] + (hint[n] - A.elbow[n]) * w * 0.7);
    [A.elbow, A.hand] = jointed(A.sh, end, pole, DIM.upperArm * k, DIM.foreArm * k);
  }
}

// How fast a planted leg's knee turns (radians a second).
const KNEE_TURNS = 7;
// How far a forward stride turns toward the way he goes (radians), and how
// much of the pose's bank a free runner is given.
const STRIDE_TURNS = 0.55;
const BANKS = 0.8;
// Seconds after the whistle over which a forward stride eases back onto
// its own line. (Other steps are eased over to the takes at once.)
const COASTS = 0.3;

// J's arms as drawn, from each shoulder in his own space: elbow and hand of
// the left, then of the right.
function armsDrawn(J, cf, sf, k) {
  const out = [];
  for (const A of J.arms)
    for (const q of [A.elbow, A.hand]) {
      const dx = (q[0] - A.sh[0]) / k, dy = (q[1] - A.sh[1]) / k;
      out.push(dx * cf + dy * sf, dx * sf - dy * cf, (q[2] - A.sh[2]) / k);
    }
  return out;
}
// What `drawn` (armsDrawn) moved the arms of the points `was` by.
function reachOff(was, drawn) {
  return drawn.map((v, n) => {
    const sh = (n < 6 ? L_SH : R_SH) * 3 + (n % 3);
    return v - (was[sh + (n % 6 < 3 ? 3 : 6)] - was[sh]);
  });
}
// Moves the arms of the points P by `w` of that, so that a fall or a blend
// starts from the reach.
function giveArms(P, off, w = 1) {
  for (let i = 0; i < 2; i++)
    for (let j = 1; j <= 3; j++) {
      const o = ((i ? R_SH : L_SH) + j) * 3, d = (i * 2 + Math.min(j, 2) - 1) * 3;
      for (let c = 0; c < 3; c++) P[o + c] += off[d + c] * w;
    }
}
// The share of the steps round it under which a step is a sliver of time.
const SLIVER = 0.25;
// Seconds over which arms still reaching come in as he goes down.
const REACH_LETS = 0.3;

const STILL = { stand: 1, wait: 1 };
// The shuffle's stepping foot: how much higher it is carried (yards) at a
// walk and at speed, between `from` yards a second; and how fast a foot
// has to be going his way over the ground, as a share of his own speed, to
// count as stepping (none of the lift at the first, all of it at the
// second).
const SHUFFLE = { lifts: [0.03, 0.1], from: [1.2, 3.2], steps: [0.9, 2.4] };
// A man the picture stops in one frame (after the whistle, running on into
// a man who is in front of him: motion.js, `into`) had the speed his legs
// are drawn at follow in a twelfth of a second: from a sprint's stride
// through a jog's and a walk's to a stand in a fifth of a second. The
// takes are a long way apart at one place in the stride (a foot ahead of
// him in one is behind him in the next), so a foot went at twenty-five
// yards a second and a hand at thirty. After the whistle his legs lose
// their speed no faster than this (yards a second, each second): a hard
// stop, in a quarter of a second from a sprint. (In play the simulation
// slows him, and the line's legs follow it as they did: held to this, a
// lineman stopped by his man was drawn a third of a yard from where he
// had been.)
const STOPS = 28;
// The fastest a receiver's shoulders come round to the ball while he is
// catching it (radians a second: from one shoulder to the other in a tenth
// of a second, his hands at about twelve yards a second. Slower, and they are
// not round by the time it lands).
const CATCH_TURNS = 24;
// And how far into the catch his arms are up for it (the share of the
// recorded catch he is wearing): before that, turning them is not seen.
const CATCH_SET = 0.25;
// How far a man walking off hangs his head (radians), and the speeds
// (yards a second) between which it comes up: it hangs at a walk, and a
// man jogging off has it up.
const BOW = 0.6;
const BOWS = [2.2, 3.2];
// How long a reaction takes to begin, to become the next, and to be let
// go (seconds): arms flung wide to hands clapping, or a hand down from
// his head, is a long way for a hand.
const TURNS_TO = 0.45;
// Reactions that are whole recorded takes (motion.js, SCORE).
const REACTS = { celebrate: 1, clap: 1, dejected: 1 };
// And those whose arms are made in motion.js (CHEERS: arms the man behind
// him can see), on the recorded man clapping: his legs, his weight going
// from foot to foot, his shoulders turning.
const CHEERS = { up: "clap", over: "clap", pump: "clap" };
// (How far forward a pose leans standing: basePose's pitch.)
const STANDS = basePose().pitch;
// Poses whose arms and lean are the point: they keep their own upper body
// on the recorded legs.
const HELD = { carry: 1, pocket: 1, rush: 1, block: 1 };
// Men with a man on them, who move a step at a time: their legs are
// recorded from slower than anyone else's.
const CLOSE = { rush: 1, block: 1 };
// Set before the snap on two feet, and free to move: they shift their weight.
const SHIFTS = { lb: 1, db: 1 };
// How much of the recorded stance's shifting they are given.
const SHIFT = 0.6;
// (A leg's points below the hip: its knee, its ankle and its toe.)
const LEG_POINT = [];
for (const b of [L_HIP, R_HIP]) for (let i = 1; i <= 3; i++) LEG_POINT[b + i] = true;
const LEG_AXIS = Uint8Array.from({ length: N * 3 }, (_, i) => (LEG_POINT[(i / 3) | 0] ? 1 : 0));
// How far above the height he stands at in the pocket recorded legs may
// carry a quarterback (yards).
const TALLER = 0.02;
// How high a lineman's hips are in his pass set, of his size, on whatever
// legs he is drawn (the low pedal's are 0.85).
const SET_HIPS = 0.86;
// How long a change of what a man is made of takes to ease in (seconds).
const BLEND = 0.2;
// Cross-fade length for locomotion/contact gait switches (~6 frames) and
// transitions between held-arm and free-arm takes (~10 frames).
const TAKE_CROSS = 0.1;
const TAKE_SWITCH = 0.16;
// The recorded throw about its mark: how long before it the arm is cocked,
// and how long after it the hand is at full reach (seconds).
// After the catch: from when to when the recorded hands let go (seconds).
const TUCK = [0.06, 0.3];
const COCKED = 0.1;
const FULL_REACH = 0.035;
// The arm is there before the ball leaves: a change to the throw is eased
// in this quickly.
// The recorded back-fall stands tall for its first 0.2 s before buckling;
// start there, ease directly out of how he stood (over BACK_BLEND s, fast
// out of the gate and gentler as the clip's own drop builds), and play the
// remaining fall across the 1 s settle window so his head and eyes drop
// from the whistle in step with his tackler without doubling up speeds.
const BACK_TRIM = 0.2;
const BACK_RATE = 0.68;
const BACK_BLEND = 0.38;
const QUICK = 0.1;
const FIXED = { down: 1, load: 1, ride: 1, mesh: 1, flip: 1, three: 1, two: 1, huddle: 1, huddleQb: 1, qbUnder: 1, qbGun: 1, rb: 1, wr: 1, lb: 1, db: 1 };
// Going to the ground. Nobody has recorded a tackle for free (the forward
// fall on file is the landing of a stunt jump, and the dive is the start of
// a roll), so a man taken off his feet is built here: from however he stood,
// through two poses of a man going over his own knees, to the recorded
// man lying on his front, who then settles as he did. The tackler's first
// pose is the recorded dive's lunge.
//
// FALL (motion.js): seconds from his feet to the turf. LAND: where in the
// recorded fall its man is down (before it he is in the air, feet above
// his head). STUMBLE: how far down a man knocked over inside the play gets
// (the simulation has him back in it in half a second), and UP: how long
// he takes to be back on his feet.
// The wrap. by: seconds after the whistle his arms are round the man.
// girth, round: his hands are that far from the middle of the man's hips,
// that many radians round from straight through them. under: how far under
// the man's hips they are, at the top of his thighs.
const WRAP = { by: 0.44, girth: 0.2, round: 0.9, under: 0.1 };
// A quarterback's slide: he gives himself up feet first, sitting down and
// going onto his back as a man hit from in front does, and slides on the
// way he was running, losing `slows` yards a second each second (more, from
// a sprint, so that he never slides further than `most` yards).
const SLIDE = { slows: 10, most: 3 };
// How far he has slid `u` seconds after the whistle, from `v` yards a
// second.
function slideFar(v, u) {
  const a = Math.max(SLIDE.slows, (v * v) / (2 * SLIDE.most));
  const t = Math.min(Math.max(0, u), v / a);
  return v * t - 0.5 * a * t * t;
}
// The player the camera sits in gets up too, but only once he is alone:
// no sooner than `after` seconds after the whistle, with nobody within
// `room` yards of his eyes (the eye guard says), and slower than the take
// was recorded (`slow` times its length). His head comes level first (over
// `levels`, seconds from when he starts) and then turns to face downfield
// (at `turnsAt` radians a second), so a camera in his eyes is looking
// level down the field well before it is a yard off the ground.
// From his back he sits up, draws his feet under him and stands, facing
// the way he lay, over `sits` seconds (the recorded man rolls over and gets
// up facing the other way). Getting to his feet he comes round to face
// downfield himself (over `spins`, as shares of the way up), and from his
// front he straightens up from the take's last stoop (`straightens`,
// seconds).
export const SLOW_RISE = { after: 3.5, room: 2.5, slow: 1.6, sits: 4, levels: [0.05, 0.7], turnsAt: 1.5, spins: [0.58, 0.96], straightens: 0.8 };
const LAND = 5 / 30;
const STUMBLE = 0.62;
const UP = 0.45;
const A0 = DIM.ankleZ;
const posed = (o) => ({ ...basePose(), ...o });
// His knees going: hips dropping, chest over his front foot, the free hand
// coming out.
const BUCKLE = posed({ pelvisF: 0.3, pelvisZ: 0.74, pitch: 0.85, headPitch: -0.3, feet: [[0.04, -0.15, A0], [-0.32, 0.16, A0 + 0.03]], hands: [[0.78, -0.24, 0.72], [0.5, 0.15, 0.82]] });
// On his knees and going over them, hands to the turf.
const KNEES = posed({ pelvisF: 0.66, pelvisZ: 0.4, pitch: 1.26, headPitch: -0.5, feet: [[-0.2, -0.16, 0.1], [-0.44, 0.17, 0.15]], hands: [[1.3, -0.3, 0.2], [1.0, 0.2, 0.3]] });
// The tackler laid out, arms round his man's legs.
const LAID_OUT = posed({ pelvisF: 0.74, pelvisZ: 0.4, pitch: 1.36, headPitch: -0.55, feet: [[-0.22, -0.15, 0.1], [-0.52, 0.17, 0.18]], hands: [[1.5, -0.2, 0.34], [1.5, 0.2, 0.34]] });
// When each of the two poses is passed, as a share of the fall.
const PASSED = { tackled: [0.36, 0.7], tackler: [0.34, 0.68] };
// Sitting up: on the turf with his knees up and his hands beside him, his
// head level. Then over his feet in a crouch, hands coming off his knees.
// Then standing where his feet were. (Each from where his hips lay.)
const SAT = posed({ pelvisZ: 0.17, pitch: 0.12, headPitch: -0.12, feet: [[0.5, -0.2, 0.09], [0.58, 0.2, 0.09]], hands: [[0.08, -0.4, 0.1], [0.08, 0.4, 0.1]] });
const CROUCHED = posed({ pelvisF: 0.42, pelvisZ: 0.56, pitch: 0.5, headPitch: -0.5, feet: [[0.5, -0.2, DIM.ankleZ], [0.58, 0.2, DIM.ankleZ]], hands: [[0.72, -0.26, 0.52], [0.72, 0.26, 0.52]] });
const STOOD = posed({ pelvisF: 0.52, pitch: 0.06, feet: [[0.5, -0.16, DIM.ankleZ], [0.56, 0.16, DIM.ankleZ]], hands: [[0.58, -0.3, 0.98], [0.58, 0.3, 0.98]] });
// When he is sitting and when he is crouched, as shares of the way up.
const SIT_UP = [0.42, 0.74];

// A pose passing through four others in turn: `K0` at 0, `K1` at `a`, `K2`
// at `b` and `K3` at 1, without stopping at any of them. `lead` is how much
// faster than that it leaves the first (a man who was running goes down
// faster than one who stood). `out` may be `K0`.
function through(K0, K1, K2, K3, a, b, s, lead, out, vIn = null, span = 1) {
  const t = clamp(s, 0, 1);
  for (let n = 0; n < N * 3; n++) {
    const m1 = (K2[n] - K0[n]) / b;
    const m2 = (K3[n] - K1[n]) / (1 - a);
    let p0;
    let p1;
    let v0;
    let v1;
    let h;
    let u;
    if (t < a) [p0, p1, v0, v1, h, u] = [K0[n], K1[n], vIn && LEG_POINT[(n / 3) | 0] ? vIn[n] * span : ((K1[n] - K0[n]) / a) * lead, m1, a, t / a];
    else if (t < b) [p0, p1, v0, v1, h, u] = [K1[n], K2[n], m1, m2, b - a, (t - a) / (b - a)];
    else [p0, p1, v0, v1, h, u] = [K2[n], K3[n], m2, (K3[n] - K2[n]) / (1 - b), 1 - b, (t - b) / (1 - b)];
    const u2 = u * u;
    const u3 = u2 * u;
    out[n] = (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * h * v0 + (3 * u2 - 2 * u3) * p1 + (u3 - u2) * h * v1;
  }
  // Between two poses the points of a leg are not a leg: each knee is put
  // back where a thigh and a shin of his own length meet, bent forward.
  // (Otherwise a leg comes out straight where it should be bent, and he is
  // lifted to make room for it.)
  const fit = smooth(0, 0.15, t) * (1 - smooth(0.9, 1, t));
  for (const [hip, knee, ankle] of LEGS) bend(out, hip, knee, ankle, fit);
  // Nothing of him under the turf on the way.
  for (let i = 0; i < N; i++) out[i * 3 + 2] = Math.max(0.02, out[i * 3 + 2]);
  return out;
}

// An arm put to a place: the elbow and wrist of the shoulder `sh` set so
// that his hand is at `to` (his own space), or as near as the arm reaches,
// the elbow out to his own side (`side`: 1 his left) and down. `k` is how
// much of that he is given.
function reach(P, sh, to, side, k, build) {
  if (k <= 0) return;
  const S = sh * 3;
  // From where the shoulder is drawn (place), which is not where a take
  // had its shoulder joint.
  const at = shoulderAt(P, -side, build);
  let ux = to[0] - at[0];
  let uy = to[1] - at[1];
  let uz = to[2] - at[2];
  const far = hypot3(ux, uy, uz) || 1e-6;
  ux /= far;
  uy /= far;
  uz /= far;
  const maxD = DIM.upperArm + DIM.foreArm - 0.015;
  const soft = maxD * 0.92;
  const d = far <= soft ? far : soft + (maxD - soft) * Math.tanh((far - soft) / (maxD - soft));
  const along = (DIM.upperArm * DIM.upperArm - DIM.foreArm * DIM.foreArm + d * d) / (2 * d);
  const out = Math.sqrt(Math.max(0, DIM.upperArm * DIM.upperArm - along * along));
  // Out to his side and down, squared to the arm.
  const hint = [-0.2, -side * 0.7, -0.7];
  const dot = hint[0] * ux + hint[1] * uy + hint[2] * uz;
  let px = hint[0] - dot * ux;
  let py = hint[1] - dot * uy;
  let pz = hint[2] - dot * uz;
  let pl = hypot3(px, py, pz);
  if (pl < 1e-4) {
    px = Math.abs(uz) < 0.9 ? -uy : 0;
    py = Math.abs(uz) < 0.9 ? ux : -uz;
    pz = Math.abs(uz) < 0.9 ? 0 : uy;
    pl = hypot3(px, py, pz) || 1;
  }
  px /= pl;
  py /= pl;
  pz /= pl;
  const elbow = [at[0] + ux * along + px * out, at[1] + uy * along + py * out, Math.max(0.03, at[2] + uz * along + pz * out)];
  const wrist = [at[0] + ux * d, at[1] + uy * d, Math.max(0.03, at[2] + uz * d)];
  const hand = [wrist[0] + (wrist[0] - elbow[0]) * 0.3, wrist[1] + (wrist[1] - elbow[1]) * 0.3, wrist[2] + (wrist[2] - elbow[2]) * 0.3];
  // (Only the arm's directions are drawn: they are taken from the shoulder
  // joint the points have.)
  [elbow, wrist, hand].forEach((q, n) => {
    for (let j = 0; j < 3; j++) {
      const want = P[S + j] + q[j] - at[j];
      P[S + (n + 1) * 3 + j] += (want - P[S + (n + 1) * 3 + j]) * k;
    }
  });
}

// Where a shoulder is drawn, in the points' own space (as place has it):
// `side` -1 his left, 1 his right.
function shoulderAt(P, side, build) {
  const at = (i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
  const T = unit(sub(at(CHEST), at(PELVIS)));
  // (The points' second number is to his right; the field's is not.)
  const right = square(sub(at(R_SH), at(L_SH)), T);
  const w = side * DIM.shHalf * build.w;
  return [P[0] + T[0] * (DIM.torso - 0.03) + right[0] * w, P[1] + T[1] * (DIM.torso - 0.03) + right[1] * w, P[2] + T[2] * (DIM.torso - 0.03) + right[2] * w];
}

// The points with his hips `d` yards lower and his feet where they were:
// his knees bend to make it up (`bk` fades the knee-IK weight smoothly out
// as `d` approaches zero so the knee never snaps off in a single frame).
function crouch(P, d, bk = 1) {
  P[PELVIS * 3 + 2] -= d;
  for (let n = 0; n < UPPER.length; n++) P[UPPER[n] * 3 + 2] -= d;
  // (His legs are drawn from just under his hips' middle, wherever the
  // take had its hip joints: the knees are bent from there.)
  for (let hip = L_HIP; hip <= R_HIP; hip += 4) {
    const knee = hip + 1, ankle = hip + 2;
    const raw = P[hip * 3 + 2] - d;
    P[hip * 3 + 2] = raw + (P[PELVIS * 3 + 2] - 0.02 - raw) * bk;
    bend(P, hip, knee, ankle, bk);
  }
  return P;
}

// The knee between a hip and an ankle, where a thigh and a shin meet, bent
// toward his front; `k` is how much of that it is given.
function bend(P, hip, knee, ankle, k) {
  if (k <= 0) return;
  const H = hip * 3;
  const A = ankle * 3;
  let ux = P[A] - P[H];
  let uy = P[A + 1] - P[H + 1];
  let uz = P[A + 2] - P[H + 2];
  const d = hypot3(ux, uy, uz) || 1e-6;
  ux /= d;
  uy /= d;
  uz /= d;
  const reach = Math.min(d, DIM.thigh + DIM.shin - 1e-4);
  const along = (DIM.thigh * DIM.thigh - DIM.shin * DIM.shin + reach * reach) / (2 * reach);
  const out = Math.sqrt(Math.max(0, DIM.thigh * DIM.thigh - along * along));
  // Forward and a little up, squared to the leg.
  const dot = ux + 0.2 * uz;
  let px = 1 - dot * ux;
  let py = -dot * uy;
  let pz = 0.2 - dot * uz;
  const pl = hypot3(px, py, pz) || 1e-6;
  px /= pl;
  py /= pl;
  pz /= pl;
  const K = knee * 3;
  P[K] += (P[H] + ux * along + px * out - P[K]) * k;
  P[K + 1] += (P[H + 1] + uy * along + py * out - P[K + 1]) * k;
  P[K + 2] += (P[H + 2] + uz * along + pz * out - P[K + 2]) * k;
}

// Above REACH_CAP (1.25x), hold forward trunk and pelvis reach to the 1.25x
// world extent while keeping full height, build, gaze level, and arm elevation.
function capReach(P, pose, scale, posePf, w, capW = 1) {
  if (scale <= REACH_CAP) return P;
  const kind = pose.kind;
  if (REACH_SKIP[kind]) return P;
  const rt = clamp((scale - REACH_CAP) / 0.25, 0, 1);
  const ramp = rt * rt * rt * (rt * (rt * 6 - 15) + 10);
  const kScale = ramp * capW;
  const sRaw = REACH_CAP / scale;
  const s = kScale >= 1 ? sRaw : 1 + (sRaw - 1) * kScale;
  let pf = P[PELVIS * 3];
  let shiftF = 0;
  // While rising out of a stance at the snap, keep the stride-mixed pelvis from
  // lurching forward ahead of the stance's own hip-back pelvisF.
  const riseBack = pose.rise !== undefined && pose.rise < 1 ? 1 - pose.rise : 0;
  if (TRENCH_POSE[kind] && w > 0 && riseBack > 0 && posePf < pf) {
    const want = pf + (posePf - pf) * riseBack * ramp;
    shiftF += want - pf;
    pf = want;
  }
  if (pf > 0) {
    shiftF += pf * (s - 1);
    pf *= s;
  }
  if (shiftF !== 0) {
    for (let i = 0; i < N; i++) P[i * 3] += shiftF;
  }
  const f0 = P[PELVIS * 3];
  const z0 = P[PELVIS * 3 + 2];
  const df = P[CHEST * 3] - f0;
  const dz = P[CHEST * 3 + 2] - z0;
  if (df > 1e-4 && dz >= 0) {
    const r = hypot2(df, dz);
    if (r > 1e-4) {
      const a0 = Math.atan2(df, dz);
      const a1 = Math.asin(clamp((df / r) * sRaw, -1, 1));
      const da = kScale >= 1 ? a1 - a0 : (a1 - a0) * kScale;
      const ca = Math.cos(da);
      const sa = Math.sin(da);
      const hfx = P[HEAD_FRONT * 3] - P[HEAD * 3];
      const hfz = P[HEAD_FRONT * 3 + 2] - P[HEAD * 3 + 2];
      const htx = P[HEAD_TOP * 3] - P[HEAD * 3];
      const htz = P[HEAD_TOP * 3 + 2] - P[HEAD * 3 + 2];
      for (const i of TRUNK_HEAD) {
        const f = P[i * 3] - f0;
        const z = P[i * 3 + 2] - z0;
        P[i * 3] = f0 + f * ca + z * sa;
        P[i * 3 + 2] = z0 - f * sa + z * ca;
      }
      P[HEAD_FRONT * 3] = P[HEAD * 3] + hfx;
      P[HEAD_FRONT * 3 + 2] = P[HEAD * 3 + 2] + hfz;
      P[HEAD_TOP * 3] = P[HEAD * 3] + htx;
      P[HEAD_TOP * 3 + 2] = P[HEAD * 3 + 2] + htz;
      for (let sh = L_SH; sh <= R_SH; sh += 4) {
        const f = P[sh * 3] - f0;
        const z = P[sh * 3 + 2] - z0;
        const nf = f0 + f * ca + z * sa;
        const nz = z0 - f * sa + z * ca;
        const dsf = nf - P[sh * 3];
        const dsz = nz - P[sh * 3 + 2];
        for (let i = sh; i <= sh + 3; i++) {
          P[i * 3] += dsf;
          P[i * 3 + 2] += dsz;
        }
      }
    }
  }
  return P;
}

const keepsGait = (r, name) => (r.gait.startsWith(name) ? 0.12 : 0);
const riseBase = (k) => k === "pose" || k === "held" || k === "still" || k === "free";
const riseGait = (k) => (k.startsWith("held:") || k.startsWith("still:") || k.startsWith("free:")) && !k.endsWith(":catch");
const baseTag = (k) => (k.startsWith("held") ? 1 : k.startsWith("free") ? 2 : k.startsWith("still") ? 3 : 0);

// What stepFight() and stepsRound() are handed each frame.
const FIGHT_IN = { engaged: false, man: undefined, idle: false, clock: 0.5, dt: 0.5, sought: false, gap: 0.5, heads: 0.5, square: 0.5, ax: 0.5, ay: 0.5, gain: 0.5, size: 0.5, stands: false };
const STEPS_IN = { turns: false, look: 0.5, glide: null, strides: false, keeps: false, fight: null, chop: 0.5, own: 0.5, near: null, sought: false };
const GOES = [0.5, 0.5];
// snapKey(), made again only when the snap changes.
const SNAP = { has: false, seed: null, los: null, concept: null, formation: null, key: "" };
function snapOf(state) {
  const S = state.setup, has = !!S, seed = S ? S.seed : "";
  if (SNAP.has !== has || SNAP.seed !== seed || SNAP.los !== state.los || SNAP.concept !== state.concept || SNAP.formation !== state.formation || !SNAP.key) {
    SNAP.has = has; SNAP.seed = seed; SNAP.los = state.los; SNAP.concept = state.concept; SNAP.formation = state.formation;
    SNAP.key = snapKey(state);
  }
  return SNAP.key;
}

// Kinds whose joints may wait (captured-later.js): nothing of them depends
// on another man or on the ball.
const WAITS = { run: 1, stand: 1, backpedal: 1, shuffle: 1, carry: 1, wait: 1, rush: 1, celebrate: 1, clap: 1, dejected: 1, up: 1, over: 1, pump: 1, huddle: 1, three: 1, two: 1, rb: 1, wr: 1, lb: 1, db: 1 };

// `later`: { may(it, ctx) } when the caller reads most figures only now and
// then (captured-later.js). Without it every figure is made at once.
export function createCaptured(lib, later = null) {
  const { clips, sample } = lib;
  const recs = new Map();
  const A = new Float32Array(N * 3);
  const B = new Float32Array(N * 3);
  const C = new Float32Array(N * 3);
  const D = new Float32Array(N * 3);
  const E = new Float32Array(N * 3);
  const hips = new Map();
  const strideOf = (c) => c.speed * c.seconds;
  // The ready stance's own middle: what a man set in it shifts about.
  const settle = new Float32Array(N * 3);
  {
    const n = clips.ready.frames;
    for (let f = 0; f < n; f++) {
      sample("ready", f / 30, B);
      for (let i = 0; i < N * 3; i++) settle[i] += B[i] / n;
    }
  }
  // One stride of a looped take, stepped by the ground he covers.
  function step(r, name, moved, scale, jump, out) {
    const clip = clips[name], own = clip.speed * clip.seconds, stride = Math.max(own, r.sp / CADENCE);
    if (!jump) r.ph += moved / scale / stride;
    const at = r.ph * clip.seconds, side = name.startsWith("side");
    reachOut(sample(name, at, out), Math.min(REACH, stride / own), side ? 1 : 0);
    return side ? stepUp(out, name, at, r.sp) : out;
  }

  // The shuffle was recorded by a man who barely lifts the foot he steps
  // with: it crosses a hand's breadth over the turf, and at a defender's
  // pace that is a foot going nine yards a second along the ground. It
  // reads as sliding. The foot that is stepping (going his way over the
  // ground, in the take) is lifted, more the faster he shuffles; the foot
  // he stands on is left where it is.
  function stepUp(P, name, at, sp) {
    const c = clips[name];
    const high = SHUFFLE.lifts[0] + (SHUFFLE.lifts[1] - SHUFFLE.lifts[0]) * smooth(SHUFFLE.from[0], SHUFFLE.from[1], sp);
    const d = 1 / 30;
    sample(name, at - d, C);
    sample(name, at + d, D);
    for (const [hip, knee, ankle, toe] of LEGS) {
      // How fast the foot goes his way over the ground in the take, as a
      // share of how fast he does.
      const goes = 1 + ((D[ankle * 3 + 1] - C[ankle * 3 + 1]) / (2 * d)) / (c.speed * c.dirR);
      const up = high * smooth(SHUFFLE.steps[0], SHUFFLE.steps[1], goes);
      if (up <= 0) continue;
      P[ankle * 3 + 2] += up;
      P[toe * 3 + 2] += up;
      // (His knee bends to carry it: where his thigh and shin meet.)
      bend(P, hip, knee, ankle, Math.min(1, up / 0.02));
    }
    return P;
  }

  // The recorded man looking round `look` radians to his left: his
  // shoulders turned and his head turned further (motion.js, overShoulder),
  // as the pose he is mixed with has them (and his shoulders' share,
  // `chest`, if the pose has it).
  function lookRound(P, look, chest = null) {
    const [twist, yaw] = overShoulder(look, chest);
    wear(P, D.set(P) || D, twist, 1);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    for (const i of [HEAD_TOP, HEAD_FRONT]) {
      const f = P[i * 3] - P[HEAD * 3];
      const rt = P[i * 3 + 1] - P[HEAD * 3 + 1];
      P[i * 3] = P[HEAD * 3] + f * c + rt * s;
      P[i * 3 + 1] = P[HEAD * 3 + 1] - f * s + rt * c;
    }
    return P;
  }

  // His head hung `a` radians, and his shoulders a little with it.
  function bow(P, a) {
    for (const [about, list, k] of [[CHEST, UPPER, 0.25], [NECK, [HEAD, HEAD_TOP, HEAD_FRONT], 0.75]]) {
      const c = Math.cos(a * k);
      const s = Math.sin(a * k);
      const f0 = P[about * 3], z0 = P[about * 3 + 2];
      for (const i of list) {
        if (i === about) continue;
        const f = P[i * 3] - f0;
        const z = P[i * 3 + 2] - z0;
        P[i * 3] = f0 + f * c + z * s;
        P[i * 3 + 2] = z0 - f * s + z * c;
      }
    }
    return P;
  }

  // A man `s` of the way from how he stood (`from`) to lying on his front.
  // `out` may be `from`.
  function goDown(out, from, s, role, build, lead = 1, vIn = null, span = 1) {
    let K1;
    if (role === "tackler") {
      // The lunge, where he is: the recorded dive carries its man a yard.
      K1 = sample("dive", 4 / 30, B);
      const df = 0.24 - K1[PELVIS * 3];
      const dr = -K1[PELVIS * 3 + 1];
      for (let i = 0; i < N; i++) {
        K1[i * 3] += df;
        K1[i * 3 + 1] += dr;
      }
    } else K1 = fromPose(BUCKLE, build, B);
    const [a, b] = PASSED[role === "tackler" ? "tackler" : "tackled"];
    return through(from, K1, fromPose(role === "tackler" ? LAID_OUT : KNEES, build, C), sample("fallFront", LAND, D), a, b, s, lead, out, vIn, span);
  }

  // it: { p, pose, x, y, build, v } from the scene; ctx: { state, deadFor,
  // replay, fallers, snap, carry, eyes, alone }. Returns the joints to draw
  // him from.
  // Where every man's legs were last drawn, for fighting feet to avoid.
  const legsOf = new Map(), nearby = [];
  let legsAt = 0;
  // Whether this call of joints() makes a frame that waited.
  let catching = false;
  const clocks = later ? createClocks(clips, { REACTS, CHEERS, SHIFTS, FIXED, HELD, STILL, CLOSE, TRENCH_MEN, ARM_BY, STOPS, COASTS, BANKS, BOW, BOWS, THREE_RISE, SLIVER, CADENCE, BLEND, TAKE_CROSS, TAKE_SWITCH, QUICK, TURNS_TO }) : null;
  const waiting = later ? new Map() : null, frames = later ? createFrames((seq) => { for (const S of waiting.values()) if (S.n && S.list[0].G.seq < seq) wake(S); }) : null;
  const counts = { made: 0, waited: 0, woken: 0, caught: 0, cut: 0 };

  // Whether nothing this frame does to him depends on another man, on the
  // ball or on where his hands and feet have been.
  function mayWait(it, ctx, now, r) {
    const p = it.p, q = it.pose, s = ctx.state;
    if (!r.has || r.down || r.rise >= 0 || r.free || r.feet || r.reached || r.met || r.lets || r.dropped || r.stood || r.fought || r.level) return false;
    if (!WAITS[q.kind] || q.handTarget || q.engaged || q.beaten || q.free || q.helmet || it.glide || !it.build || q.face == null || ctx.snap || ctx.eyes === p.id || p === s.qb || p.pos === "QB") return false;
    const dx = it.x - r.x, dy = it.y - r.y;
    if (dx * dx + dy * dy > 2.2) return false;
    if (s.catchFrom && s.catchFrom.id === p.id && s.carrier === p.id && s.t - s.catchFrom.t < TUCK[1] + 0.05) return false;
    const F = r.fight;
    if (!F && CLOSE[q.kind]) return false;
    if (F) {
      if (F.w > 0 || F.up > 0 || F.idle > 0 || F.snap !== snapOf(s)) return false;
      if (ctx.replay && !ctx.huddle && s.phase !== "presnap") {
        const ran = s.t + playLead(ctx) - r.seen;
        if (ran < -0.03 || ran > Math.max(0, now - r.t) + 0.06) return false;
      }
    }
    return true;
  }

  // Makes the frames a man has waiting.
  function wake(S) {
    const n = S.n;
    counts.woken++; counts.caught += n;
    if (S.dropped) counts.cut++;
    rewind(S);
    // Hands let go of a man before the frames kept are taken as back.
    const H = S.dropped ? handState.get(S.id) : null;
    if (H) for (const a of H.arms) a.active = a.wasEng = false;
    let J = null;
    for (let i = 0; i < n; i++) {
      const R = S.list[i], G = R.G;
      G.ctx.playDt = R.playDt;
      catching = true;
      const it = unpack(S, R);
      J = it.J = step1(it, G.ctx, R.now, R.scale);
      catching = false;
      if (i === n - 1) keepRaw(S, J);
      if (G.hands) {
        // (Frames let go may have given him a hand state.)
        if (S.owedRush && !handState.has(S.id)) handState.set(S.id, newHands(G.handsAt));
        S.owedRush = false;
        if (R.rush || handState.has(S.id)) handsLater(it, G);
        else if (G.live) noteHands(it, G.handsAt);
      }
    }
    if (S.heldAt >= 0) {
      const was = lastHands.get(S.id);
      if (was && !handState.has(S.id)) was.t = S.heldAt;
      S.heldAt = -1;
    }
    const o = legsOf.get(S.id);
    if (o) keepLegs(legsOf, nearby, S.id, J, o.t);
    done(S, J);
  }
  const wakeId = (id) => { const S = waiting.get(id); if (S && S.n) wake(S); };

  function joints(it, ctx, now, scale) {
    if (!later) return step1(it, ctx, now, scale);
    const id = it.p.id;
    let S = waiting.get(id);
    if (S !== undefined && LATER.on && (now - S.awake >= LATER.stays || now < S.awake) && S.n < LATER.limit && mayWait(it, ctx, now, S.r) && later.may(it, ctx)) {
      const R = wait(S, it, frames.of(ctx, now), ctx, now, scale);
      R.rush = it.pose.kind === "rush" && !ctx.huddle && ctx.state.phase !== "presnap" && ctx.state.phase !== "dead";
      const C = clocks(S.r, it, ctx, now, scale);
      if (now !== legsAt) ageLegs(now);
      let o = legsOf.get(id);
      if (!o) legsOf.set(id, (o = { id, x: 0, y: 0, t: now, legs: [[0, 0, 0, 0], [0, 0, 0, 0]] })), nearby.push(o);
      o.x = it.x; o.y = it.y; o.t = now;
      counts.waited++;
      return waited(S, R, C.dt, C.cf, C.sf, C.clean);
    }
    if (S && S.n) {
      // A cut keeps nothing of the frames before it, unless he goes down.
      if (ctx.snap && it.pose.kind !== "down") { forget(S); S.r.ends = null; S.r.plant = null; }
      else wake(S);
    }
    const J = step1(it, ctx, now, scale);
    counts.made++;
    if (!S) waiting.set(id, (S = createWaiting(it.p, recs.get(id), wake)));
    madeNow(S, J, S.r.x, S.r.y, (it.pose.face ?? it.p.facing) + (it.bend || 0), it.pose.pelvisZ);
    return J;
  }

  if (later) nearby.wake = (x, y, d) => {
    for (let i = 0; i < nearby.length; i++) { const o = nearby[i]; if (Math.abs(o.x - x) < d && Math.abs(o.y - y) < d) wakeId(o.id); }
  };
  function ageLegs(now) {
    legsAt = now;
    for (let i = nearby.length - 1; i >= 0; i--) {
      if (Math.abs(now - nearby[i].t) <= 0.3) continue;
      legsOf.delete(nearby[i].id);
      nearby.splice(i, 1);
    }
  }

  function step1(it, ctx, now, scale) {
    const { p, pose } = it;
    const state = ctx.state;
    const build = it.build || (it.build = buildOf(p, it.uni));
    let r = recs.get(p.id);
    if (!r) {
      r = { t: now, x: it.x, y: it.y, ph: (hashId(p.id) % 97) / 97, idle: (hashId(p.id) % 53) / 13, sp: 0, drive: 0, hold: null, holdV: 0, fast: null, steps: 0, key: "", w: 0, off: new Float32Array(N * 3), from: new Float32Array(N * 3), fromV: new Float32Array(N * 3), cross: false, fade: 1, out: new Float32Array(N * 3), prev: new Float32Array(N * 3), has: false, hasPrev: false, took: 0, usual: 0, stood: null, vel: null, over0: 0, lead: 1, gait: "", floored: 0, rise: -1, turn: 0, turned: -9, over: BLEND, down: null, rose: null, bow: 0, fromThree: 0, clock: 0, turnedAt: -9, way: 0, wayOf: "", stepped: "", onSteps: false, bank: 0, met: null, reached: null, lets: null, plant: null, coast: 0 };
      recs.set(p.id, r);
    }
    const wall = clamp(now - r.t, 0, 0.1);
    // (On the play's clock while it runs: a held frame holds every blend.)
    const clocked = onPlayClock(ctx);
    const dt = !clocked ? wall : state.phase === "dead" ? 0 : clamp(ctx.playDt, 0, 0.1);
    const ahead = playLead(ctx);
    r.clock += dt;
    // (A replay sought further than it could have played in the time.)
    const seen = ctx.replay && !ctx.huddle && state.phase !== "presnap" ? state.t + ahead : undefined;
    const ran = seen - r.seen;
    const skipped = ran < -0.03 || ran > Math.max(0, now - r.t) + 0.06;
    r.seen = seen;
    const moved = hypot2(it.x - r.x, it.y - r.y);
    const jump = moved > 1.5 || ctx.snap;
    const reseat = skipped && !jump && !!(r.fight || CLOSE[pose.kind]);
    const wasFighting = !!r.fight && (fighting(r.fight) || !!(r.feet && r.feet.stance > 1e-3));
    if (reseat) [r.fight, r.fought] = [null, null];
    r.t = now;
    r.x = it.x;
    r.y = it.y;
    // (Where his hands and feet were, for FASTEST: kept only from one
    // frame on his feet to the next.)
    const ends = jump ? null : r.ends;
    const threw = r.key === "throw";
    r.ends = null;
    r.slid = null;
    // How fast he is going, and which way. The simulation stops at the
    // whistle and leaves everyone the speed he had: drawn, he comes to a
    // stand in under half a second, as motion.js has him. A man the picture
    // runs on after it (it.v, yards a second) goes as he is drawn.
    const after = state.phase === "dead" && !ctx.replay ? Math.max(0, 1 - (ctx.deadFor || 0) * 2.2) : 1;
    const vx = it.v ? it.v[0] : it.joltV ? it.joltV[0] : (p.vx || 0) * after;
    const vy = it.v ? it.v[1] : it.joltV ? it.joltV[1] : (p.vy || 0) * after;
    const speed = hypot2(vx, vy);
    // (After the whistle his legs lose their speed no faster than a man
    // can, STOPS: see it.)
    r.sp = jump ? speed : Math.max(r.sp + (speed - r.sp) * (1 - Math.exp(-dt * 12)), state.phase === "dead" && !ctx.replay ? r.sp - STOPS * dt : 0);
    const face = (pose.face ?? p.facing) + (it.bend || 0);
    const cf = Math.cos(face);
    const sf = Math.sin(face);
    const dF = speed > 0.3 ? (vx * cf + vy * sf) / speed : 1;
    const dR = speed > 0.3 ? (vx * sf - vy * cf) / speed : 0;
    const kind = pose.kind;
    const live = state.phase !== "presnap" || r.sp > 0.6;

    // What motion.js has him doing: the base, and all of it for what was
    // never recorded.
    const P = fromPose(pose, build, A);
    const posePf = P[PELVIS * 3];
    // What he is made of this frame (which take, whose arms). A change of
    // it is eased in below.
    let key = "pose";
    // (Where his hands go to meet the ball, and how far they have gone.)
    let meet = null;
    let stepped = false;
    const strode = r.stepped;
    r.stepped = "";
    let restep = false;
    let tucked = false;
    // (How much of a turned stride is left after the whistle.)
    const whistled = state.phase === "dead" && !ctx.replay;
    r.coast = !whistled ? 1 : jump ? 0 : Math.max(0, r.coast - dt / COASTS);
    // (How much of an arm up for the ball is the pose's.)
    let hand = 0;
    let w = 0;

    const ti = state.throwInfo;
    const k = scale * build.h;
    // A man down at the whistle: going down, lying there, getting up.
    const fell = kind === "down" && pose.role !== "floored" && !!ctx.fallers && ctx.fallers.has(p.id);
    // Where getting up has left him standing, the frame he is up: how far
    // from where he is put (the scene keeps him there from then on).
    let rel = null;
    if (r.down && !fell) {
      // (Still down when the next snap is set under him, he stays down
      // and gets up as he would have: ctx.carry.)
      // (Not the player the camera sits in, down or getting up: he is in
      // the huddle with everyone else, at once.)
      const keep = state.phase === "presnap" && !ctx.replay && ctx.eyes !== p.id && (ctx.carry || r.down.kept) && Number.isFinite(r.down.t.up) && now - r.down.t0 < r.down.t.up;
      if (keep) r.down.kept = true;
      else {
        if (r.rose && r.has && !ctx.replay && ctx.eyes !== p.id && !(ctx.snap && !ctx.carry)) {
          // On his feet: the get-up ends with him standing a step from
          // where he went down.
          const end = sample(r.rose, clips[r.rose].seconds, B);
          const ef = end[PELVIS * 3], er = end[PELVIS * 3 + 1];
          for (let i = 0; i < N; i++) {
            r.out[i * 3] -= ef;
            r.out[i * 3 + 1] -= er;
          }
          const c = Math.cos(r.down.face), s2 = Math.sin(r.down.face);
          rel = [r.down.x + r.down.hx + (ef * c + er * s2) * k - it.x, r.down.y + r.down.hy + (ef * s2 - er * c) * k - it.y];
        }
        r.down = null;
        r.rose = null;
      }
    }
    if (fell) {
      const was = r.down && !r.down.kept ? r.down : { hx: 0, hy: 0, tOff: 0 };
      // (A quarterback who slides: the way he was running, and how fast.)
      const sp = hypot2(p.vx || 0, p.vy || 0);
      const slide = pose.role !== "slid" ? null : was.slide || { ux: sp > 0.5 ? p.vx / sp : cf, uy: sp > 0.5 ? p.vy / sp : sf, v: sp };
      const plan = was.plan !== undefined ? was.plan : tacklePlan(state, ctx.fallers);
      const tOff = r.down && !r.down.kept ? was.tOff : !ctx.deadFor && r.has && !jump && dt > 0 ? dt : 0;
      r.down = { t0: now - Math.max(0, ctx.deadFor || 0), tOff, role: pose.role, back: !!pose.back, wrap: pose.wrap || null, plan, slide, t: was.rises || upTimes(pose, p.id, ctx.eyes === p.id), rises: was.rises || null, lay: was.lay || null, rel0: was.rel0 || null, face, x: it.x, y: it.y, hx: was.hx, hy: was.hy, kept: false };
    }
    const d = r.down;
    const going = !!d;
    const floored = kind === "down" && pose.role === "floored";
    if (!going && !floored) {
      r.stood = null;
      r.vel = null;
      r.over0 = 0;
    } else if (!r.stood) {
      // How he stood, how fast his joints were moving, and how fast he was going.
      r.stood = new Float32Array(r.has ? r.out : P);
      const fought = r.has && !jump ? r.fought : null;
      if (fought) asDrawn(r.stood, fought.was, fought.now, fought.face, fought.k);
      r.fought = null;
      if (r.fight && !jump) [r.fight, r.feet] = [null, null];
      r.lets = r.reached && r.has && !jump ? { off: reachOff(r.out, r.reached), t: 0 } : null;
      r.reached = r.met = null;
      if (r.has && r.hasPrev && !jump && dt > 1e-4 && r.took > 1e-4) {
        r.vel = new Float32Array(N * 3);
        for (let i = 0; i < N * 3; i++) {
          let v = clamp((r.out[i] - r.prev[i]) / r.took, -6, 6);
          const j = (i / 3) | 0;
          if (i % 3 === 2 && v > 0 && (j === PELVIS || UPPER.includes(j))) v = 0;
          if (fought && j >= L_HIP && j < L_SH) v = 0;
          r.vel[i] = v;
        }
      } else r.vel = null;
      r.over0 = d && d.back ? Math.max(0, sample("fallBack", BACK_TRIM, B)[PELVIS * 3 + 2] - r.stood[PELVIS * 3 + 2]) : 0;
      r.lead = d && d.role === "tackler" ? (d.plan && d.plan.carry ? 0 : 1) : clamp(0.7 + r.sp / 4, 1, 2);
      r.floored = 0;
    }
    // A freely scrambled quarterback (free-animation-steps.js).
    const free = pose.free && !going && !floored && r.rise < 0 && (kind === "pocket" || kind === "carry" || kind === "load" || kind === "throw") ? (r.free ||= createFreeSteps()) : null;
    if (!free && r.free) {
      // Left in the middle of a throw, he eases out of it.
      if (r.free.on && r.free.throwing && !ctx.driven) restep = true;
      r.free = null;
    }
    if (free) {
      if (!free.on && r.has && !jump) {
        seedFree(free, r.out, r.faceWas ?? face);
        stepFree(free, r.drawn || place(r.out, it.x, it.y, r.faceWas ?? face, k, build), r.drawn ? r.drawnX : it.x, r.drawn ? r.drawnY : it.y, vx, vy, face, k, 0, false, r.drawn ? r.drawnV : null);
      }
      const throws = kind === "throw" || kind === "load";
      if (throws) {
        const c = clips.throw, lag = releaseLag(state.ball), since = kind === "throw" && ti ? Math.max(0, state.t - ti.t + ahead + (pose.free.past || 0)) : 0;
        const at = kind !== "throw" ? c.mark - COCKED : since >= lag || jump ? c.mark + FULL_REACH + since - lag : c.mark - COCKED + (COCKED + FULL_REACH) * (since / lag);
        throwFree(free, sample("throw", at, P), pose.free, face, build, kind === "throw" ? since - lag : -1, dt, jump);
        key = "throw";
      } else {
        free.throwing = false;
        trunkFree(free, P, pose.free, face, build, CARRY, it.x, it.y, dt, jump);
        key = "held:fwd";
      }
      easeFree(free, P, throws ? "throw" : "held", face, dt, jump, throws ? (kind === "throw" ? Math.max(0.08, releaseLag(state.ball)) : 0.16) : 0.25);
      r.key = key; r.fade = 1; r.cross = false; r.gait = "fwd"; r.stepped = "fwd";
    } else if (kind === "throw" || kind === "load") {
      // The throw. He carries the ball up by his shoulder, so cocking the
      // arm is a short pull back, and that is where he holds it while the
      // simulation waits for his eyes to be on his man. When it lets the
      // ball go, the ball is drawn in his hand a moment longer (motion.js,
      // releaseLag), and in that moment the arm comes through from cocked
      // at the speed it was recorded, so the hand is at full reach as the
      // ball leaves it and the arm never jumps.
      const c = clips.throw;
      let at = c.mark - COCKED;
      if (kind === "throw") {
        const lag = releaseLag(state.ball);
        const since = ti ? Math.max(0, state.t - ti.t + ahead) : 0;
        at = since >= lag || jump ? c.mark + FULL_REACH + since - lag : c.mark - COCKED + (COCKED + FULL_REACH) * (since / lag);
      }
      sample("throw", at, P);
      key = "throw";
      // (Seen from outside, he throws off a base: player-steps.js.)
      if (ctx.eyes !== p.id) {
        const t = kind === "throw" && ti ? Math.max(0, state.t - ti.t + ahead) - releaseLag(state.ball) : -1;
        throwBase(P, t, build);
        // (His weight carries on over the front knee.)
        lean(P, 0.1 * smooth(0.08, 0.35, t), 0, 0);
      }
    } else if (going) {
      // Going to the ground at the whistle, timed from it.
      const u = now - d.t0;
      const t = d.t;
      // (The player the camera sits in: up once the men round him have
      // gone, in the take's own time.)
      if (ctx.eyes === p.id && !d.rises && ctx.alone && u > SLOW_RISE.after) {
        d.rises = { rise: u, up: u + (d.back ? SLOW_RISE.sits : clips.upFront.seconds * SLOW_RISE.slow), aim: {}, spin: 0 };
        // (How far round he has to come to end facing downfield: the take
        // from his front ends turned from the way it began, by the line
        // of its shoulders.)
        let ends = 0;
        if (!d.back) {
          const end = sample("upFront", clips.upFront.seconds, B);
          ends = Math.atan2(end[R_SH * 3] - end[L_SH * 3], end[R_SH * 3 + 1] - end[L_SH * 3 + 1]);
        }
        d.rises.spin = angleDiff(Math.PI / 2, d.face + ends);
        d.t = d.rises;
        // (How he lay when he started.)
        d.lay = new Float32Array(r.out);
      }
      if (d.rises && d.back && u >= d.t.rise) {
        // From his back: he sits up and stands, in poses, from how he lay.
        const f = d.lay[PELVIS * 3], rt = d.lay[PELVIS * 3 + 1];
        const from = (pose, out) => {
          fromPose(pose, build, out);
          for (let i = 0; i < N; i++) {
            out[i * 3] += f;
            out[i * 3 + 1] += rt;
          }
          return out;
        };
        // (Eased in and out: a man sitting up starts slowly.)
        through(d.lay, from(SAT, B), from(CROUCHED, C), from(STOOD, D), SIT_UP[0], SIT_UP[1], smooth(0, 1, (u - d.t.rise) / (d.t.up - d.t.rise)), 1, P);
        key = "sitUp";
      } else if (u >= d.t.rise) {
        // Getting up: the recorded get-up for the way he lies, from where
        // his fall left him, played over the time motion.js gives it.
        const name = d.back ? "upBack" : "upFront";
        sample(name, clamp((u - d.t.rise) / (d.t.up - d.t.rise), 0, 1) * clips[name].seconds, P);
        // (The take ends in a stoop that the walk back takes a man out of.
        // The player the camera sits in walks nowhere: he straightens up
        // where the take leaves his hips.)
        if (d.rises && u > d.t.up) {
          fromPose(STOOD, build, B);
          const f0 = P[PELVIS * 3] - B[PELVIS * 3], r0 = P[PELVIS * 3 + 1] - B[PELVIS * 3 + 1];
          for (let i = 0; i < N; i++) {
            B[i * 3] += f0;
            B[i * 3 + 1] += r0;
          }
          mix(P, B, smooth(0, SLOW_RISE.straightens, u - d.t.up));
        }
        r.rose = name;
        key = "up";
      } else if (d.back) {
        // A man hit from in front (a sacked quarterback, a runner met in
        // the hole) sits down where he stands and goes onto his back.
        const ug = u + d.tOff;
        sample("fallBack", BACK_TRIM + ug * BACK_RATE, B);
        sample("fallBack", BACK_TRIM, C);
        if (r.over0 > 0) crouch(C, r.over0, smooth(0, 0.06, r.over0));
        // (He starts from however he stood, and never rises from there; fade
        // the crouch out smoothly so the knee IK never drops out in one frame.)
        const over = B[PELVIS * 3 + 2] - r.stood[PELVIS * 3 + 2];
        const drop = Math.max(over, r.over0 * (1 - smooth(0, 0.35, ug)));
        if (drop > 0) crouch(B, drop, smooth(0, 0.06, drop));
        const s = clamp(ug / BACK_BLEND, 0, 1);
        const w0 = 1 - s;
        const k = w0 * w0 * w0 * (1 + 3 * s);
        for (let i = 0; i < N * 3; i++) P[i] = B[i] + (r.stood[i] - C[i]) * k;
        const kb = k * smooth(0, 0.08, ug);
        if (kb > 0)
          for (const [hip, knee, ankle] of LEGS) {
            P[hip * 3 + 2] += (P[PELVIS * 3 + 2] - 0.02 - P[hip * 3 + 2]) * kb;
            bend(P, hip, knee, ankle, kb);
          }
        key = "fallBack";
      } else {
        // The man tackled and the man who tackled him: down in FALL seconds
        // (the tackler with his man, who takes longer onto his back), then
        // settling as the recorded man did.
        const fall = d.wrap && d.wrap.back ? FALL_BACK : FALL;
        const ug = u + d.tOff;
        if (ug < fall) goDown(P, r.stood, ug / fall, d.role, build, r.lead, r.vel, fall);
        else sample("fallFront", LAND + (ug - fall), P);
        key = "fall";
      }
    } else if (floored) {
      // Knocked off his feet inside the play, and back in it in half a
      // second: onto his hands and knees, no further.
      r.floored = jump ? 1 : r.floored + dt;
      goDown(P, r.stood, STUMBLE * smooth(0, 0.34, r.floored), "tackled", build, r.lead);
      r.rise = 0;
      key = "fall";
    } else if (REACTS[kind]) {
      // Reacting after a score or a takeaway: the acted take, from when he
      // began (the clapping goes round; the others hold their last frame).
      sample(kind, pose.since || 0, P);
      key = kind;
    } else if (CHEERS[kind]) {
      // Reacting with his arms where the man behind him sees them: the
      // pose's arms, on the recorded man at his own place in the clapping
      // (pose.beat), so going from one to the other only his arms move.
      // His trunk goes with them: leaned and turned as the pose's is
      // from standing (the recorded man clapping stands upright, and
      // under arms straight up that was a post), and each shoulder up
      // with its arm.
      lean(sample(CHEERS[kind], pose.beat || 0, B), pose.pitch - STANDS, pose.roll || 0, pose.twist || 0);
      P.set(shrug(arms(B, P)));
      key = kind;
    } else if (SHIFTS[kind] && state.phase === "presnap") {
      // Set, and alive: the recorded stance's shifting laid over his own.
      // (Not over his legs while he takes a step, pose.steps: the recorded
      // man lifts and shifts his feet a little, and under a foot that was
      // stepping that put it back on the ground and sat him down instead.)
      r.idle += dt;
      r.steps += ((pose.steps ? 1 : 0) - r.steps) * (jump ? 1 : 1 - Math.exp(-dt * 14));
      sample("ready", r.idle, B);
      const legK = 1 - r.steps;
      for (let i = 0; i < N * 3; i++) P[i] += (B[i] - settle[i]) * SHIFT * (LEG_AXIS[i] ? legK : 1);
      key = "ready";
    } else if (!FIXED[kind] && live) {
      // A free pass rusher keeps his low pass-rush torso while pumping
      // recorded sprint arms once out of his stance until he engages a blocker
      // or closes within tackle-strike reach of the quarterback.
      const rushArms = !!(pose.engaged || pose.rise < 1 || (pose.handTarget && pose.handTarget.role === "sackReach"));
      const wantHold = HELD[kind] && (kind !== "rush" || rushArms) ? 1 : 0;
      if (kind === "rush") {
        if (jump || r.hold === null) {
          r.hold = wantHold;
          r.holdV = 0;
        } else if (dt > 0) {
          const wH = 12;
          const ew = Math.exp(-wH * dt);
          const d = r.hold - wantHold;
          const t = r.holdV + wH * d;
          r.hold = clamp(wantHold + (d + t * dt) * ew, 0, 1);
          r.holdV = (r.holdV - wH * t * dt) * ew;
        }
      } else {
        r.hold = wantHold;
        r.holdV = 0;
      }
      key = HELD[kind] ? "held" : STILL[kind] ? "still" : "free";
      // (A hand up for the ball: the pose's arm is kept aside, and put
      // back on him below, ARM_BY. Not with his hands on a man: all of
      // him above the waist is the pose's already.)
      const up = pose.reach > ARM_BY[0] && !HELD[kind] ? armOf(P) : null;
      // A standing man breathes and shifts his weight.
      if (STILL[kind]) {
        r.idle += dt;
        const iw = (1 - smooth(0.3, 1.0, r.sp)) * (pose.rise ?? 1);
        if (iw > 0) mix(P, sample("idle", r.idle, B), iw);
      }
      // Strides: the clip for the way he is moving, advanced by the ground
      // he covers, so a slowed or frozen play slows or freezes his legs.
      // (A man the picture is walking to a place after a score,
      // pose.walks, steps from the first of it, as a man with a man on
      // him does: setting off, and coming to his place, he was under a
      // yard and a half a second with his legs half standing, and slid.)
      const close = !!CLOSE[kind];
      const drops = kind === "pocket" && ctx.eyes !== p.id && !pose.walks && state.phase !== "presnap" && !whistled;
      w = close || pose.walks ? smooth(0.25, 0.9, r.sp) : smooth(0.5, 1.5, r.sp);
      if (w > 0) {
        // Sideways, backward or forward, by where he is going against the
        // way he faces. Near the line between two of them he keeps the legs
        // he has (a blocker's or a shuffling defender's heading wanders
        // across it many times a second).
        let g = r.gait;
        if (speed > 0.3 || !g) {
          const ks = keepsGait(r, "side");
          if (Math.abs(dR) > 0.72 - ks && dF > -0.5 - ks) g = dR > 0 === clips.side.dirR > 0 ? "side" : "sideOther";
          else if (dF < -0.35 + keepsGait(r, "fwd") - keepsGait(r, "back")) g = p.side === "D" || kind === "block" ? "backLow" : "back";
          else g = "fwd";
          // (From one side to the other he passes through forward or back.)
          if (g.startsWith("side") && r.gait.startsWith("side") && Math.abs(dR) < 0.9) g = r.gait;
          // (A quarterback seen from outside drops on one gait, back and
          // across: it takes him until he is clearly going forward.)
          if (drops && !(g === "fwd" && dF > (r.gait === "fwd" ? 0.35 : 0.6))) g = "back";
        } else if (drops && g !== "fwd") g = "back";
        r.gait = g;
        key = keyOf(key, g);
        let L;
        // (How much of his legs is the pushing take's: a man driving another.)
        let driven = 0;
        const own = ctx.eyes !== p.id && !close && !pose.walks && !pose.beaten && !TRENCH_MEN[p.pos] && state.phase !== "presnap" && (!whistled || (r.coast > 0 && g === "fwd" && strode === g));
        const left = whistled ? smooth(0, 1, r.coast) : 1;
        // (Which way he goes against his facing, eased.)
        const dropping = drops && own && g !== "fwd";
        if (own && speed > 0.3) {
          let ang = Math.atan2(-dR, dF);
          // (Going round the quarterback his stride leans the way he is
          // drawn going, on the same gait.)
          if (it.bendV && !it.v) ang += clamp(angleDiff(Math.atan2(vy + it.bendV[1], vx + it.bendV[0]), Math.atan2(vy, vx)), -0.5, 0.5) * smooth(1, 3, speed);
          // (Dropping, that way is kept on the field, so his feet hold
          // their line while he turns.)
          if (dropping && !jump && r.dropped) {
            const from = angleDiff(r.dropped.way, face);
            r.way = from + angleDiff(ang, from) * (1 - Math.exp(-dt * 14));
          } else r.way = jump || r.wayOf !== g ? ang : r.way + angleDiff(ang, r.way) * (1 - Math.exp(-dt * 14));
        } else if (dropping && !jump && r.dropped) r.way = angleDiff(r.dropped.way, face);
        r.stepped = r.wayOf = own ? g : "";
        const way = r.way;
        if (g !== "fwd" && own) {
          const style = kind === "pocket" ? "drop" : g === "backLow" ? "pedal" : g === "back" ? "back" : "side";
          const sp = r.sp / k;
          if (!jump) r.ph += moved / k / cycleAt(style, sp);
          L = sample(g, r.ph * clips[g].seconds, B);
          let open = 0;
          if (style === "drop") {
            // (His hips ride over the spot he is on.)
            L[0] = P[0];
            L[1] = 0;
            const was = !jump && r.dropped ? r.dropped.open : dropOpen(way);
            open = was + (dropOpen(way) - was) * (1 - Math.exp(-dt * 8));
            // (Into the drop or out of it on the same gait: eased over.)
            if (!jump && r.onSteps && !r.dropped) restep = true;
            r.dropped = { way: face + way, open };
          } else if (!jump && r.dropped) restep = true;
          stepLegs(L, style, r.ph, sp, way, build, open);
          stepped = true;
        } else if (g !== "fwd") {
          L = step(r, g, moved, scale, jump, B);
          // (Back on the take's legs after the whistle: eased over.)
          if (r.onSteps && !jump) restep = true;
        } else {
          const wantFast = smooth(3.4, 6.6, r.sp);
          r.fast = jump || r.fast === null || !close || wantFast >= r.fast ? wantFast : Math.max(wantFast, r.fast - 5 * dt);
          const fast = r.fast;
          // (Under a jog he walks: a man heading back to the huddle.)
          const slow = close ? 0 : 1 - smooth(1.5, 2.8, r.sp);
          const stride = strideOf(clips.jog) + (strideOf(clips.run) - strideOf(clips.jog)) * wantFast + (strideOf(clips.walk) - strideOf(clips.jog)) * slow;
          // A man with his hands on another, driving him, goes on the legs
          // of a man pushing; free of him, or running, on a runner's.
          r.drive += ((close && pose.engaged ? 1 : 0) - r.drive) * (jump ? 1 : 1 - Math.exp(-dt * 8));
          const drive = r.drive * (1 - smooth(1.8, 3.2, r.sp));
          driven = drive;
          if (!jump) r.ph += moved / (own ? scale + (k - scale) * left : scale) / (drive > 0.5 ? gait(clips.push, r.sp).stride : stride);
          L = sample("jog", r.ph * clips.jog.seconds, B);
          if (fast > 0) mix(L, sample("run", r.ph * clips.run.seconds, C), fast);
          if (slow > 0) mix(L, sample("walk", r.ph * clips.walk.seconds, C), slow);
          if (drive > 0) mix(L, reachOut(sample("push", r.ph * clips.push.seconds, C), gait(clips.push, r.sp).reach), drive);
          if (own) turnStride(L, left * clamp(way, -STRIDE_TURNS, STRIDE_TURNS) * (1 - smooth(1.6, 2.2, Math.abs(way))));
        }
        // The ball stays where he carries it, and his hands on the man he
        // has: his own upper body on the recorded legs. A free pass rusher
        // keeps his rush torso and eases his arms smoothly into the sprint.
        if (HELD[kind]) wear(L, P, 0, 1, kind === "rush" ? r.hold : 1);
        else if ((Math.abs(pose.look || 0) > 0.01 || pose.chest != null)) lookRound(L, pose.look || 0, pose.chest ?? null);
        if (kind === "pocket") {
          // A quarterback with the ball keeps one height, dropping, set and
          // hitching. The takes were walked upright, their hips a sixth of
          // a yard above his when he is set: on them he stood up every time
          // he moved and sat down every time he stopped, and from his own
          // helmet the ball went up and down the picture with him. His
          // knees bend instead.
          const over = L[PELVIS * 3 + 2] - POCKET_HIPS - TALLER;
          if (over > 0 && !stepped) crouch(L, over);
        }
        // A lineman in his pass set keeps its height whichever way he
        // steps. Going back he is on the low pedal, which sits him as a
        // set does. The sideways shuffle and the forward stride were
        // recorded nearly upright (hips 1.04 of his size), and he stood
        // up into them: six inches taller every time he slid, the top of
        // his helmet that far over the quarterback's eyes. His knees
        // bend instead. (Not on the pushing take, stepping into a man he
        // has his hands on: that one is drawn lower than its hips say,
        // and bent to the set's height he came up an inch or two.)
        if (pose.sets && driven < 1) {
          const over = L[PELVIS * 3 + 2] - SET_HIPS;
          if (over > 0) mix(L, crouch(D.set(L) || D, over), 1 - driven);
        }
        // Coming out of a stance at the snap, keep the clip's feet grounded
        // and its hips down with the rising pose instead of lifting him into
        // a mid-stride hop when his legs start moving. A rusher already up
        // to speed drops this gate so his swinging stride foot is not pulled
        // onto the turf or carried into a gait blend past 0.30 s.
        const riseLow = pose.rise < 1 ? (1 - pose.rise) * (p.side === "D" ? 1 - smooth(1.2, 2.5, r.sp) : 1) : 0;
        if (riseLow > 0) {
          const drop = Math.max(0, Math.min(L[LEGS[0][2] * 3 + 2], L[LEGS[1][2] * 3 + 2]) - DIM.ankleZ) * riseLow * riseLow;
          if (drop > 0) for (let i = 0; i < N; i++) L[i * 3 + 2] -= drop;
          const over = L[PELVIS * 3 + 2] - P[PELVIS * 3 + 2];
          if (over > 0) mix(L, crouch(D.set(L) || D, over), riseLow);
        }
        // (Into a cut, a free runner banks as the pose asks.)
        const bank = own && g === "fwd" && !HELD[kind] && kind !== "catch" ? clamp((pose.roll || 0) * BANKS, -0.22, 0.22) : 0;
        if (jump) r.bank = bank;
        else if (bank !== r.bank) r.bank += (bank - r.bank) * (1 - Math.exp(-dt * 10));
        if (Math.abs(r.bank) > 1e-3) lean(L, 0, r.bank, 0);
        mix(P, L, w);
        const kbMix = riseLow > 0 ? riseLow * 4 * w * (1 - w) : 0;
        if (kbMix > 0) mix(P, crouch(D.set(P) || D, 0), kbMix);
      }
      // The catch: recorded hands to the ball, turned toward it, landing on
      // the moment it arrives.
      const ball = state.ball;
      if (kind === "catch" && ball.state === "air" && ball.T) {
        const tta = Math.max(0, ball.T - (state.t - ball.releaseT) - ahead);
        const k = smooth(0, 1, 1 - (tta - 0.04) / 0.42);
        // (Toward where it was thrown from: the bearing of the ball itself
        // swings right round as it gets to him.)
        // (Thrown from behind him it comes over one shoulder or the other,
        // and as the bearing goes through straight behind him it changes
        // which. Once his arms are up for it, CATCH_SET, he comes round to
        // the other at CATCH_TURNS: a back on a swing had his arms thrown
        // from one side of him to the other in a frame, two thirds of a
        // yard, and back again in the next.)
        const from = ball.from || ball;
        let turn = clamp(angleDiff(Math.atan2(from.y - p.y, from.x - p.x), face), -1.2, 1.2);
        if (!jump && (clocked ? r.clock - r.turnedAt : now - r.turned) < 0.1 && k > CATCH_SET) turn = r.turn + clamp(turn - r.turn, -CATCH_TURNS * dt, CATCH_TURNS * dt);
        wear(P, sample("catch", clips.catch.mark - Math.max(0, tta), B), turn, k);
        r.turn = turn;
        r.turned = now;
        r.turnedAt = r.clock;
        if (k > 0) key += ":catch";
        if (ball.target && Number.isFinite(ball.vz0) && tta < MEET.from) meet = { at: [ball.target.x, ball.target.y, ballHeightAt(ball, ball.T)], w: 1 - smooth(MEET.by, MEET.from, tta), air: true };
          const bent = meet && catchBent(state);
          if (bent && bent.id === p.id) {
            meet.at[0] += bent.dx;
            meet.at[1] += bent.dy;
        }
      } else if (state.catchFrom && state.catchFrom.id === p.id && state.carrier === p.id) {
        // And bringing it in: the recorded hands go on for a quarter of a
        // second after the catch, letting go to the way he carries it.
        // (The play's clock stops at the whistle; he goes on tucking it.)
        const since = state.t - state.catchFrom.t + ahead + (whistled ? ctx.deadFor || 0 : 0);
        const k = 1 - smooth(TUCK[0], TUCK[1], since);
        tucked = k <= 0;
        if (k > 0) {
          wear(P, sample("catch", clips.catch.mark + since, B), r.turn, k);
          key += ":catch";
          if (r.met && !jump) meet = { w: k, air: false };
        }
      }
      if (up) armOn(P, up, (hand = smooth(ARM_BY[0], ARM_BY[1], pose.reach)));
    }
    if (r.lets) {
      const w0 = going || floored ? 1 - smooth(0, REACH_LETS, r.lets.t) : 0;
      if (w0 > 0) {
        giveArms(P, r.lets.off, w0);
        r.lets.t += dt;
      } else r.lets = null;
    }
    // Back on his feet after being knocked off them: up through his knees
    // into whatever he is doing now.
    if (!floored && r.rise >= 0) {
      r.rise = jump || going ? -1 : r.rise + dt;
      if (r.rise >= UP) r.rise = -1;
      if (r.rise >= 0) goDown(P, P, STUMBLE * (1 - smooth(0, UP, r.rise)), "tackled", build);
    }

    // Walking off after the other side has scored, his head hangs (the
    // takes were walked with it up).
    r.bow += ((pose.low && !going && !floored ? BOW * (1 - smooth(BOWS[0], BOWS[1], r.sp)) : 0) - r.bow) * (jump ? 1 : 1 - Math.exp(-dt * 5));
    if (r.bow > 0.01) bow(P, r.bow);
    if (kind === "three") r.fromThree = 1;
    else if (jump || r.fromThree <= 0) r.fromThree = 0;
    else r.fromThree = Math.max(0, r.fromThree - (ctx.playDt !== undefined ? Math.max(0, ctx.playDt) : dt) / THREE_RISE);
    const capW = r.fromThree > 0 ? smooth(0, 1, 1 - r.fromThree) : 1;
    if (scale > REACH_CAP && !going && !floored && r.rise < 0 && !key.endsWith(":catch")) capReach(P, pose, scale, posePf, w, capW);

    // A change of what he is made of is eased, never cut: the difference
    // between how he was drawn and what he is now is kept, and let go over a
    // fifth of a second. (What he is now goes on moving under it.)
    // Moving between a posed stance and a still/held/free pose (all pure
    // fromPose while rising), or easing into or out of a stride at w near
    // zero, has no jump in P; resetting the fade there only froze a rising
    // lineman for a frame and popped him forward on the next.
    const sameBase = key !== r.key && baseTag(r.key) > 0 && baseTag(r.key) === baseTag(key);
    // Crossing w near zero between a base pose and its own stride (e.g.
    // free:back <-> free as a lineman slows on a throw) has no jump in P;
    // restarting a fade there only froze the joints for a frame.
    const nearZeroW = sameBase && ((riseBase(r.key) && riseGait(key) && w < 0.1) || (riseGait(r.key) && riseBase(key) && r.w < 0.1));
    const snapSmooth = pose.rise < 1 && ((riseBase(r.key) && riseBase(key)) || (riseBase(r.key) && riseGait(key) && w < 0.15) || (riseGait(r.key) && riseBase(key) && r.w < 0.15));
    const riseLegsOnly = key !== r.key && pose.rise < 0.5 && r.key.startsWith("held:") && key.startsWith("held:") && !r.key.endsWith(":catch") && !key.endsWith(":catch");
    r.onSteps = stepped;
    if (!stepped || kind !== "pocket") r.dropped = null;
    // A reach cut short (an incompletion, a change of pose): the arms ease
    // out of it from where they were drawn.
    if (r.reached && (!meet || r.rise >= 0)) {
      if (!tucked && !jump && r.has) {
        const off = reachOff(r.out, r.reached);
        if (r.hasPrev) giveArms(r.prev, off);
        giveArms(r.out, off);
        restep = true;
      }
      r.reached = r.met = null;
    }
    if (restep && key === r.key && r.has) {
      for (let i = 0; i < N * 3; i++) r.off[i] = r.out[i] - P[i];
      r.cross = false;
      r.fade = 0;
      r.over = BLEND;
    }
    if (key !== r.key) {
      // (A fall starts from how he stood: there is nothing to ease.)
      if (r.has && !jump && key !== "fall" && key !== "fallBack" && !snapSmooth && !nearZeroW) {
        const gaitSwap = pose.rise >= 1 && p.pos !== "QB" && (riseBase(r.key) || riseGait(r.key)) && (riseBase(key) || riseGait(key)) && !riseLegsOnly && hand <= 0;
        if (gaitSwap) {
          r.from.set(r.out);
          // (Over the time that movement took, r.took: the first step of
          // the play's clock can be a sliver after a whole frame before it.)
          if (r.hasPrev && dt > 0 && r.took > 0) {
            const invDt = 1 / r.took;
            for (let i = 0; i < N * 3; i++) r.fromV[i] = clamp((r.out[i] - r.prev[i]) * invDt, -12, 12);
          } else r.fromV.fill(0);
          r.cross = true;
          r.fade = 0;
          r.over = sameBase && r.key !== "free:backLow" && key !== "free:backLow" ? TAKE_CROSS : TAKE_SWITCH;
        } else {
          for (let i = 0; i < N * 3; i++) r.off[i] = !riseLegsOnly || LEG_POINT[(i / 3) | 0] || i % 3 !== 2 ? r.out[i] - P[i] : 0;
          r.cross = false;
          r.fade = 0;
          r.over = key === "throw" || (p.side === "D" && riseLegsOnly) ? QUICK : REACTS[key] || REACTS[r.key] || CHEERS[key] || CHEERS[r.key] ? TURNS_TO : BLEND;
        }
      } else if (!snapSmooth && !nearZeroW) {
        r.fade = 1;
        r.cross = false;
      }
      r.key = key;
    }
    r.w = w;
    if (jump) {
      r.fade = 1;
      r.cross = false;
    }
    if (r.has && !jump) {
      // (Held: what he was doing before the hold is kept.)
      if (!clocked || dt > 0) {
        // (r.took: the seconds he took from r.prev to r.out. A step far
        // shorter than those round it is measured with the one before.)
        if (r.hasPrev && r.took > 0 && dt < r.usual * SLIVER && r.took < r.usual * 1.5) r.took += dt;
        else {
          r.prev.set(r.out);
          r.hasPrev = true;
          r.took = dt;
        }
        r.usual = Math.max(dt, r.usual * 0.7);
      }
    } else if (jump) r.hasPrev = false;
    if (r.fade < 1) {
      r.fade = Math.min(1, r.fade + dt / r.over);
      const s = smooth(0, 1, r.fade);
      const k = 1 - s;
      if (r.cross) {
        const damp = Math.exp(-dt * 16);
        const move = dt > 1e-6 ? (1 - damp) / 16 : dt;
        for (let i = 0; i < N * 3; i++) {
          r.from[i] += r.fromV[i] * move;
          r.fromV[i] *= damp;
          r.out[i] = r.from[i] + (P[i] - r.from[i]) * s;
        }
        if (hand > 0) for (let i = (R_SH + 1) * 3; i < (R_SH + 4) * 3; i++) r.out[i] = P[i] + (r.out[i] - P[i]) * (1 - hand);
      } else {
        for (let i = 0; i < N * 3; i++) r.out[i] = P[i] + r.off[i] * k;
        // (An arm up for the ball is not held back by it. A defender who
        // has just pulled up, or who sets off as the ball gets there, had
        // his hand half his size under where the pose had it while how he
        // stood, his arms hanging, was let go: up after the ball.)
        if (hand > 0) for (let i = (R_SH + 1) * 3; i < (R_SH + 4) * 3; i++) r.out[i] = P[i] + r.off[i] * k * (1 - hand);
      }
      // Part way from a stride to sitting down the points of a leg are not
      // a leg: a knee comes out straighter than a thigh and a shin allow,
      // and he is lifted to make room for it (a runner going onto his back
      // rose an eighth of a yard first). Each knee is put back where they
      // meet.
      const kb = pose.rise < 1 ? k * (1 - pose.rise) * (p.side === "D" ? 1 - smooth(1.2, 2.5, r.sp) : 1) : 0;
      if (kb > 0)
        for (const [hip, knee, ankle] of LEGS) {
          r.out[hip * 3 + 2] += (r.out[PELVIS * 3 + 2] - 0.02 - r.out[hip * 3 + 2]) * kb;
          bend(r.out, hip, knee, ankle, kb);
        }
    } else r.out.set(P);
    r.has = true;
    if (d) {
      // Down: he is where he went down (and stays there when the next snap
      // moves the player under him), turned as he fell.
      const u = now - d.t0;
      if (!d.kept) [d.face, d.x, d.y] = [face, it.x, it.y];
      const cf = Math.cos(d.face);
      const sf = Math.sin(d.face);
      // Momentum carry into the turf when createAfter is not driving his spot
      // (the player the camera sits in, replays, or callers without createAfter).
      const carried = !it.v && d.plan && !d.slide ? tackleCarry(d.plan, p.id, u, scale) : null;
      // The tackler wraps the man he hit: his shoulders at the man's hips,
      // his head to one side of them, his arms round them, all the way
      // down. He lets go as he gets up.
      const hip = d.wrap ? hips.get(d.wrap.carrier) : null;
      const on = !!hip && now - hip.t < 0.2 ? smooth(0.02, WRAP.by, u) : 0;
      // (A man who stays down never lets go.)
      const w = on * (Number.isFinite(d.t.rise) ? 1 - smooth(d.t.rise - 0.15, d.t.rise + 0.25, u) : 1);
      if (d.wrap && u < d.t.rise) {
        const [bx, by] = carried ? [carried.dx, carried.dy] : [0, 0];
        if (hip && now - hip.t < 0.2) {
          // Track the carrier's pelvis from the first frame of contact so both
          // bodies travel as one mass at one shared direction and speed; only
          // ease onto the near side of the hips as they hit the turf so the
          // helmet clears the waist without ever overtaking or yanking back.
          const px = (r.out[0] * cf + r.out[1] * sf) * k;
          const py = (r.out[0] * sf - r.out[1] * cf) * k;
          if (!d.rel0) {
            const rx0 = d.x + bx + px - hip.x;
            const ry0 = d.y + by + py - hip.y;
            const cw = Math.cos(d.wrap.way);
            const sw = Math.sin(d.wrap.way);
            const a0 = rx0 * cw + ry0 * sw;
            const b0 = rx0 * sw - ry0 * cw;
            const p0 = hypot2(rx0, ry0);
            const cx0 = d.x + bx + (r.out[CHEST * 3] * cf + r.out[CHEST * 3 + 1] * sf) * k;
            const cy0 = d.y + by + (r.out[CHEST * 3] * sf - r.out[CHEST * 3 + 1] * cf) * k;
            const cz0 = r.out[CHEST * 3 + 2] * k;
            const c0 = hip.cx !== undefined ? hypot3(cx0 - hip.cx, cy0 - hip.cy, cz0 - hip.cz) : p0;
            const close = clamp((0.39 * k - c0) / (0.07 * k), 0, 1);
            const pClose = clamp((0.5 * k - p0) / (0.12 * k), 0, 1);
            const rush = Math.max(close, pClose);
            // Keep the side of the carrier the tackler arrived from: a defender
            // meeting a runner in front along `way` (a0 > 0) stays in front
            // instead of dragging backward through his hips. On head-on behind
            // contact (|b0| tiny), slip to the tackler's left (-1), matching
            // the lunge's natural head tilt so his helmet never crosses the spine.
            const inFront = a0 > 0;
            const side = Math.abs(b0) >= 0.12 * k ? Math.sign(b0) : !inFront && Math.abs(b0) < 0.08 * k ? -1 : d.wrap.side;
            const minB = (side > 0 ? 0.32 : 0.28) * k;
            const maxB = Math.max(0.42 * k, Math.min(0.56 * k, Math.abs(b0)));
            const b1 = side * clamp(Math.abs(b0), minB, maxB);
            const minA = Math.sqrt(Math.max(0, (0.74 * k) ** 2 - b1 * b1));
            const needA = Math.max(0.58 * k - Math.max(0, Math.abs(b1) - 0.36 * k), minA);
            const a1 = inFront ? clamp(a0, needA, 0.82 * k) : clamp(a0, -0.78 * k, -needA);
            d.rel0 = [rx0, ry0, cw * a1 + sw * b1, sw * a1 - cw * b1, 0.16 * (1 - rush), 0.5 - 0.22 * rush];
          }
          const settle = smooth(d.rel0[4], d.rel0[5], u);
          const wantX = hip.x + d.rel0[0] + (d.rel0[2] - d.rel0[0]) * settle;
          const wantY = hip.y + d.rel0[1] + (d.rel0[3] - d.rel0[1]) * settle;
          d.hx = wantX - (d.x + px);
          d.hy = wantY - (d.y + py);
        } else if (!d.rel0) [d.hx, d.hy] = [bx, by];
      } else if (!d.wrap && carried && u < d.t.rise) {
        d.hx = carried.dx; d.hy = carried.dy;
      }
      // A slide: feet first, on over the turf the way he was running until
      // it stops him.
      if (d.slide) {
        const far = slideFar(d.slide.v, u);
        d.hx = d.slide.ux * far * k; d.hy = d.slide.uy * far * k;
        r.slid = [d.hx, d.hy];
      }
      const x = d.x + d.hx;
      const y = d.y + d.hy;
      if (w <= 0) {
        // (Getting up, the player the camera sits in comes round to face
        // downfield as he gets to his feet.)
        const rising = d.rises && u >= d.rises.rise ? (u - d.rises.rise) / (d.rises.up - d.rises.rise) : -1;
        const J = place(r.out, x, y, d.face + (rising >= 0 ? d.rises.spin * smooth(SLOW_RISE.spins[0], SLOW_RISE.spins[1], rising) : 0), k, build);
        if (rising >= 0) aimHead(J, d.rises.aim, u - d.rises.rise, dt, k);
        // Where the hips of a man going down are, for the man wrapping them.
        if (!d.wrap) {
          const h = hips.get(p.id) || {};
          h.x = J.pelvis[0]; h.y = J.pelvis[1]; h.z = J.pelvis[2]; h.cx = J.chest[0]; h.cy = J.chest[1]; h.cz = J.chest[2]; h.t = now;
          hips.set(p.id, h);
        }
        return J;
      }
      // His hands: round the far side of the man's hips, at the top of his
      // thighs, one from each side.
      E.set(r.out);
      for (const [sh, way] of [[L_SH, 1], [R_SH, -1]]) {
        const tx = hip.x + Math.cos(d.face + way * WRAP.round) * WRAP.girth * k;
        const ty = hip.y + Math.sin(d.face + way * WRAP.round) * WRAP.girth * k;
        const tz = Math.max(0.09 * k, hip.z - WRAP.under * k);
        reach(E, sh, [((tx - x) * cf + (ty - y) * sf) / k, ((tx - x) * sf - (ty - y) * cf) / k, tz / k], way, w, build);
      }
      return place(E, x, y, d.face, k, build);
    }
    const x = rel ? it.x + rel[0] : it.x, y = rel ? it.y + rel[1] : it.y;
    const J = place(r.out, x, y, face, k, build);
    if (!ctx.driven && ctx.eyes === p.id && (pose.helmet || r.level)) {
      const on = !!pose.helmet && kind === "pocket" && !going && !floored && r.rise < 0;
      if (jump) r.level = null;
      r.level = going || floored ? null : levelFree(r.level || null, J, on, POCKET_HIPS + TALLER, r.drawn && !jump ? r.drawn.pelvis[2] / k : null, dt, jointed);
    } else if (r.level) r.level = null;
    if (free) { const c = pose.free.coast ?? 1, [fx, fy] = c < 1 ? [(p.vx || 0) * c, (p.vy || 0) * c] : [vx, vy]; stepFree(free, J, x, y, fx, fy, face, k, dt, jump || !free.on); legsFree(free, J); keepFree(free, r.out, J, x, y, face); r.plant = null; }
    const stepDt = (pose.beaten || it.glide) && ctx.playDt !== undefined ? Math.max(0, ctx.playDt) : dt;
    const set = kind === "block" && !!(pose.sets || pose.pivots) && !floored && !going;
    // The fight in the trenches (player-fight.js).
    let fight = r.fight;
    let plainly = null;
    const lineman = !!CLOSE[kind] && ctx.eyes !== p.id && r.rise < 0 && !ctx.huddle;
    if (jump) fight = r.fight = null;
    r.fought = null;
    let sought = !!jump && !!ctx.replay && state.t > 1.1;
    // (Sought, one who was fighting or comes into a fight starts afresh.)
    let reset = reseat && wasFighting;
    if (reset) r.feet = null;
    if (lineman || fight) {
      const snap = snapOf(state);
      if (!fight || fight.snap !== snap) fight = r.fight = createFight(p.id, p.side, snap);
      const up = lineman && (state.phase === "live" || state.phase === "air" || state.phase === "yac") && state.t > 0.3 && !(pose.rise < 1) && !pose.beaten && !pose.freed && !pose.airFree;
      const ht = pose.handTarget;
      const engaged = !!(up && pose.engaged && ht && ht.role !== "sackReach");
      const at = fight.at || (fight.at = [0, 0, 0, 0, 0, 0, 0, 0, 0]);
      at[0] = J.pelvis[0]; at[1] = J.pelvis[1]; at[2] = J.head[0]; at[3] = J.head[1]; at[4] = J.head[2]; at[5] = cf; at[6] = sf; at[7] = vx; at[8] = vy;
      if (engaged && waiting) wakeId(ht.id);
      const foe = engaged && recs.get(ht.id) && recs.get(ht.id).fight ? recs.get(ht.id).fight.at : null;
      let gap = 1, heads = 0.4, squarely = 1, ax = cf, ay = sf;
      if (foe) {
        const dx = foe[0] - fight.at[0], dy = foe[1] - fight.at[1], dl = hypot2(dx, dy) || 1e-6;
        gap = dl / k;
        ax = dx / dl; ay = dy / dl;
        heads = hypot3(foe[2] - fight.at[2], foe[3] - fight.at[3], foe[4] - fight.at[4]) / k;
        squarely = smooth(0.5, 0.9, Math.min((dx * cf + dy * sf) / dl, -(dx * foe[5] + dy * foe[6]) / dl));
      }
      const idle = !!(up && !engaged && kind === "block" && pose.sets && !pose.pivots && !pose.strides && state.t > 1);
      if (!r.feet) { const e = Math.exp(-dt * 14); fight.chop *= e; fight.weight *= e; }
      if (engaged) { fight.rush = ht.role === "rush"; fight.brief = ht.role === "runBlock" || ht.role === "fight"; }
      const gain = vx * cf + vy * sf;
      if (reseat) {
        sought = !!ctx.replay && state.t > 1.1 && (engaged || idle);
        reset = wasFighting || sought;
        if (reset) r.feet = null;
      }
      fight.drove += ((pose.engaged ? 0.4 + 0.6 * smooth(-0.5, 1.5, gain) : 0.2) - fight.drove) * (sought ? 1 : 1 - Math.exp(-dt * 5));
      const O = FIGHT_IN;
      O.engaged = engaged; O.man = ht && ht.id; O.idle = idle; O.clock = state.t + ahead; O.dt = dt; O.sought = sought; O.gap = gap; O.heads = heads; O.square = squarely; O.ax = ax; O.ay = ay;
      O.gain = foe ? ((vx + foe[7]) / 2) * ax + ((vy + foe[8]) / 2) * ay : gain; O.size = scale; O.stands = (set && !pose.strides) || (engaged ? ht.role === "rush" : fight.rush);
      stepFight(fight, O);
      if (fighting(fight) || (r.feet && r.feet.stance > 1e-3)) {
        if (!r.shown) r.shown = { was: new Float64Array(N * 3), now: new Float64Array(N * 3), face: 0, k: 1 };
        plainly = drawnOf(J, r.shown.was);
      }
      if (fighting(fight)) rockBody(J, fight, cf, sf, jointed);
    }
    const paced = reset ? speed : r.sp;
    const chop = fight ? Math.max(fight.w * (1 - smooth(2, 3, paced)), fight.idle * (1 - smooth(1.2, 2, paced))) : 0;
    // (A pass rusher fighting at a walk chops his feet too. Run blocks are
    // brief and mostly at a run: their stride keeps their legs.)
    const own = !set && lineman && fight && fight.w > 0 && fight.on > 0 && fight.rush ? 1 - smooth(FIGHT.strides[0], FIGHT.strides[1], paced) : -1;
    if (r.feet || set || own > 0.02) {
      const O = STEPS_IN;
      GOES[0] = vx; GOES[1] = vy;
      O.turns = !!pose.beaten; O.look = pose.look || 0; O.glide = it.glide || null; O.strides = !!pose.strides; O.keeps = !pose.strides; O.fight = fight || null;
      O.chop = pose.pivots || pose.strides ? 0 : chop; O.own = own > 0.02 ? own : -1; O.near = nearby; O.sought = sought;
      stepsRound(J, r, set || own > 0.02, stepDt, k, jump, GOES, O);
    } else r.feet = null;
    if (meet && meet.w > 0 && r.rise < 0) {
      const way = face + r.turn;
      if (meet.air) {
        const to = meetAt(J, meet.at, face, r.turn);
        const dx = to[0] - x, dy = to[1] - y;
        const at = [dx * cf + dy * sf, dx * sf - dy * cf, to[2]];
        // (Settled on him as the ball gets there: a late shift of his body
        // does not throw his hands across.)
        const follow = r.met && !jump ? 1 - Math.exp(-dt * MEET.follows * (1 - 0.7 * meet.w)) : 1;
        r.met = r.met && !jump ? at.map((v, n) => r.met[n] + (v - r.met[n]) * follow) : at;
      }
      handsTo(J, [x + r.met[0] * cf + r.met[1] * sf, y + r.met[0] * sf - r.met[1] * cf, r.met[2]], way, meet.w);
      r.reached = armsDrawn(J, cf, sf, k);
    } else if (!meet) r.met = null;
    if (jump) r.plant = null;
    const runs = state.phase !== "dead" && state.phase !== "presnap";
    const plants = !free && runs && r.sp > 1.5 && r.rise < 0 && ctx.eyes !== p.id && !CLOSE[kind] && !TRENCH_MEN[p.pos] && !pose.walks && !(pose.rise < 1) && (key.startsWith("free:") || key.startsWith("held:"));
    if (plants || r.plant) {
      if (!r.plant) r.plant = [];
      plantFeet(J, r.plant, plants, dt, !!state.qb && state.qb.id === p.id);
      if (!plants && Math.abs(r.plant[0].ox) + Math.abs(r.plant[0].oy) < 1e-3 && Math.abs(r.plant[1].ox) + Math.abs(r.plant[1].oy) < 1e-3) r.plant = null;
    }
    r.ends = heldTo(J, reset ? null : ends, x, y, dt, threw || key === "throw", clocked);
    if (!free && p === state.qb && (state.free || (state.setup && state.setup.freeScramble))) {
        r.drawnV = r.drawn && !jump && dt > 0 ? J.legs.map((L, i) => [(L.ankle[0] - r.drawn.legs[i].ankle[0]) / dt, (L.ankle[1] - r.drawn.legs[i].ankle[1]) / dt]) : null;
        r.faceWas = face; r.drawn = J; r.drawnX = x; r.drawnY = y;
      }
    if (plainly) { r.fought = r.shown; drawnOf(J, r.shown.now); r.shown.face = face; r.shown.k = k; }
    if (!catching) {
      if (now !== legsAt) ageLegs(now);
      keepLegs(legsOf, nearby, p.id, J, now);
    }
    if (!rel) return J;
    J.release = rel;
    // (From the next frame he is put there. That step is not ground his
    // legs cover: his stride goes on from where it was.)
    r.x += rel[0];
    r.y += rel[1];
    return J;
  }

  const handState = new Map();
  const isDown = (id) => { const r = recs.get(id); return !!(r && r.down); };
  const byId = new Map();
  const capsPool = new Map();
  const capsCache = new Map();
  const blockers = [];
  const rushers = [];
  const rest = [];
  const nbrCaps = [];
  const nbrArmPool = [];
  const targetArmCaps = [
    [null, null, 0],
    [null, null, 0],
    [null, null, 0],
    [null, null, 0],
  ];
  const avoidCaps = [];

  // Where each man's hands were from his shoulders on the last frame, for
  // one whose hands are first placed mid-play.
  const lastHands = new Map();
  const solo = [null];
  const newHands = (t) => ({
    t,
    arms: [
      { active: false, wasEng: false, hasRel: false, hasGPrev: false, hasElN: false, rel: [0, 0, 0], vel: [0, 0, 0], gPrev: [0, 0, 0], elN: [0, 0, 0], uPrev: [0, 0, 0], angV: 0 },
      { active: false, wasEng: false, hasRel: false, hasGPrev: false, hasElN: false, rel: [0, 0, 0], vel: [0, 0, 0], gPrev: [0, 0, 0], elN: [0, 0, 0], uPrev: [0, 0, 0], angV: 0 },
    ],
  });
  function handsLater(it, G) {
    solo[0] = it;
    G.ctx.playDt = G.handsDt;
    placeHands(solo, G.ctx, G.handsAt, true);
    solo[0] = null;
  }
  // Figures handed back from an earlier frame (captured-later.js). Those
  // whose hands are placed are made now and take this pass as any other.
  function handedBack(list, now, live) {
    for (let i = 0; i < list.length; i++) {
      const it = list[i], S = it.J ? stateOf(it.J) : undefined;
      if (S === undefined || !S.given || S.at === now) continue;
      if (S.n) {
        const q = it.pose;
        if (!handState.has(S.id) && !(live && q && CLOSE[q.kind]) && !(q && q.handTarget)) { if (live) S.heldAt = now; continue; }
        wake(S);
      }
      mendArms(S);
    }
  }
  // Figures that wait and that this frame's hands would read are made
  // first. A rusher with nobody near has nothing to keep his hands off.
  function handsAhead(list, live) {
    if (!live) return;
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (!it.J || !it.pose) continue;
      const ht = it.pose.handTarget, line = CLOSE[it.pose.kind];
      if (ht) { wakeId(it.p.id); wakeId(ht.id); }
      if (!line) continue;
      for (let j = 0; j < list.length; j++) {
        const o = list[j];
        if (o === it || !o.J) continue;
        const dx = o.x - it.x, dy = o.y - it.y;
        if (dx * dx + dy * dy > 2.56 || isDown(o.p.id) || o.pose.kind === "down") continue;
        wakeId(o.p.id);
        wakeId(it.p.id);
      }
    }
  }
  function placeHands(list, ctx, now, alone = false) {
    if (!list || !list.length) return;
    if (ctx.snap) {
      handState.clear();
      lastHands.clear();
    }
    const live = !ctx.huddle && ctx.state.phase !== "presnap" && ctx.state.phase !== "dead";
    const waits = waiting !== null && !alone;
    if (waits) { handedBack(list, now, live); handsAhead(list, live); }
    byId.clear();
    capsCache.clear();
    if (live) for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (it.J) byId.set(it.p.id, it);
    }
    const capsOf = (it) => {
      const pid = it.p.id;
      let c = capsCache.get(pid);
      if (!c) {
        c = bodyCaps(it, capsPool);
        capsCache.set(pid, c);
      }
      return c;
    };
    const stateOf = (id) => {
      let st = handState.get(id);
      if (!st) {
        st = newHands(now);
        handState.set(id, st);
        // (Coming into a block from a run, his hands set off from where
        // they were, not from the man.)
        const was = lastHands.get(id);
        if (was && now > was.t && now - was.t < 0.1) {
          st.t = was.t;
          st.arms.forEach((a, h) => {
            a.rel = [...was.rel[h]]; a.gPrev = [...was.rel[h]]; a.uPrev = unit(was.rel[h]);
            a.elN = orthoDir(was.el[h], a.uPrev, null);
            a.hasRel = a.hasGPrev = a.hasElN = true;
          });
        }
      }
      return st;
    };

    const gatherNeighbors = (it, htId, locked) => {
      nbrCaps.length = 0;
      let nbrArmN = 0;
      let sumX = 0;
      let sumY = 0;
      let sumN = 0;
      const ix = it.x;
      const iy = it.y;
      const itBlock = it.pose.kind === "block";
      for (let i = 0; i < list.length; i++) {
        const other = list[i];
        const dx = other.x - ix;
        const dy = other.y - iy;
        const d2 = dx * dx + dy * dy;
        if (d2 > 2.56 || other === it || !other.J || isDown(other.p.id) || other.pose.kind === "down") continue;
        if (other.p.id === htId) continue;
        const sameBlock = itBlock && other.pose.kind === "block";
        const lim = sameBlock ? 1.5625 : 2.56;
        if (d2 > lim) continue;
        const cO = capsOf(other);
        const oc = cO.caps;
        for (let j = 0; j < oc.length; j++) nbrCaps.push(oc[j]);
        if (!locked && sameBlock && d2 < 1.44) {
          const rU = HAND_THICK.upperArm * cO.b.d * cO.k;
          const rF = HAND_THICK.foreArm * cO.b.d * cO.k;
          const a0 = other.J.arms[0];
          const a1 = other.J.arms[1];
          while (nbrArmPool.length < nbrArmN + 4) nbrArmPool.push([null, null, 0]);
          const c0 = nbrArmPool[nbrArmN++];
          c0[0] = a0.sh; c0[1] = a0.elbow; c0[2] = rU;
          const c1 = nbrArmPool[nbrArmN++];
          c1[0] = a0.elbow; c1[1] = a0.hand; c1[2] = rF;
          const c2 = nbrArmPool[nbrArmN++];
          c2[0] = a1.sh; c2[1] = a1.elbow; c2[2] = rU;
          const c3 = nbrArmPool[nbrArmN++];
          c3[0] = a1.elbow; c3[1] = a1.hand; c3[2] = rF;
          nbrCaps.push(c0, c1, c2, c3);
        }
        sumX += other.J.chest[0];
        sumY += other.J.chest[1];
        sumN++;
      }
      NBR.sumX = sumX; NBR.sumY = sumY; NBR.sumN = sumN;
      return NBR;
    };

    const processOne = (it, withTargetArms) => {
      const id = it.p.id;
      const J = it.J;
      const pose = it.pose;
      const st = stateOf(id);
      const jump = now < st.t || now - st.t > 0.25;
      const clocked = onPlayClock(ctx);
      const dt = jump ? 0 : Math.min(animDt(ctx, now - st.t), 0.05);
      st.t = now;
      if (clocked && !jump && dt <= 0 && st.kept) {
        // Held on the play's clock: his arms stay as they were drawn.
        for (let h = 0; h < 2; h++) {
          const [el, hd] = st.kept[h];
          const arm = J.arms[h];
          arm.elbow = [arm.sh[0] + el[0], arm.sh[1] + el[1], arm.sh[2] + el[2]];
          arm.hand = [arm.sh[0] + hd[0], arm.sh[1] + hd[1], arm.sh[2] + hd[2]];
        }
        return;
      }
      if (jump || ctx.state.phase === "presnap" || ctx.huddle) {
        for (let h = 0; h < 2; h++) {
          const a = st.arms[h];
          a.active = false;
          a.wasEng = false;
          a.hasRel = false;
          a.hasGPrev = false;
          a.hasElN = false;
          a.vel[0] = 0; a.vel[1] = 0; a.vel[2] = 0;
          a.angV = 0;
        }
        return;
      }
      const upright = live && !isDown(id) && pose.kind !== "down" && (pose.rise === undefined || pose.rise >= 0.7);
      const isLine = upright && (pose.kind === "block" || pose.kind === "rush");
      const ht = upright && pose.handTarget ? pose.handTarget : null;
      const B = ht ? byId.get(ht.id) : null;
      const cB = B && !isDown(B.p.id) && B.pose.kind !== "down" ? capsOf(B) : null;
      const kA = J.k;
      // With nobody to put his hands on or keep them off, idle arms only
      // remember where they are.
      const nbr = isLine ? gatherNeighbors(it, cB ? B.p.id : null, !!(cB && ht)) : ((nbrCaps.length = 0), NO_NBR);
      if (!(cB && ht) && !nbrCaps.length && !st.arms[0].active && !st.arms[1].active) {
        restArm(st.arms[0], J.arms[0], dt, kA);
        restArm(st.arms[1], J.arms[1], dt, kA);
        return;
      }
      const bA = it.build || buildOf(it.p, it.uni);
      const l1 = DIM.upperArm * kA;
      const l2 = DIM.foreArm * kA;
      const rUp = HAND_THICK.upperArm * bA.d * kA;
      const rFore = HAND_THICK.foreArm * bA.d * kA;
      const rHand = HAND_THICK.hand * kA;
      const rSurf = rHand + 0.012 * kA;
      const rShClear = rFore + 0.022 * kA;
      const rClear = Math.max(rHand, rFore) + 0.015 * kA;
      const spineA = unit(J.spine);
      const rightA = unit(J.right);
      const fwdA = unit(cross(spineA, rightA));
      const fwdFlatA = fwdA[0] * fwdA[0] + fwdA[1] * fwdA[1] > 1e-8 ? unit3(fwdA[0], fwdA[1], 0) : fwdA;
      let hasTargetArms = false;
      avoidCaps.length = 0;
      if (cB) {
        const bc = cB.caps;
        for (let i = 0; i < bc.length; i++) avoidCaps.push(bc[i]);
        if (withTargetArms && ht && (ht.role === "rush" || ht.role === "fight")) {
          const bB = cB.b;
          const kB = cB.k;
          const rUB = HAND_THICK.upperArm * bB.d * kB;
          const rFB = HAND_THICK.foreArm * bB.d * kB;
          const ba0 = B.J.arms[0];
          const ba1 = B.J.arms[1];
          targetArmCaps[0][0] = ba0.sh; targetArmCaps[0][1] = ba0.elbow; targetArmCaps[0][2] = rUB;
          targetArmCaps[1][0] = ba0.elbow; targetArmCaps[1][1] = ba0.hand; targetArmCaps[1][2] = rFB;
          targetArmCaps[2][0] = ba1.sh; targetArmCaps[2][1] = ba1.elbow; targetArmCaps[2][2] = rUB;
          targetArmCaps[3][0] = ba1.elbow; targetArmCaps[3][1] = ba1.hand; targetArmCaps[3][2] = rFB;
          hasTargetArms = true;
          avoidCaps.push(targetArmCaps[0], targetArmCaps[1], targetArmCaps[2], targetArmCaps[3]);
        }
      }
      for (let i = 0; i < nbrCaps.length; i++) avoidCaps.push(nbrCaps[i]);
      const awayNbr = nbr.sumN ? unit3(J.chest[0] - nbr.sumX / nbr.sumN, J.chest[1] - nbr.sumY / nbr.sumN, 0) : fwdFlatA;
      const isRusher = !!(cB && ht && (ht.role === "rush" || ht.role === "fight"));
      const tgtArms = hasTargetArms ? targetArmCaps : null;

      for (let h = 0; h < 2; h++) {
        const as = st.arms[h];
        const arm = J.arms[h];
        const sideA = h ? 1 : -1;
        const rawHand = arm.hand;
        const rawRel = [rawHand[0] - arm.sh[0], rawHand[1] - arm.sh[1], rawHand[2] - arm.sh[2]];
        const rawU = unit(rawRel);
        const rawPole = unit3(arm.elbow[0] - arm.sh[0], arm.elbow[1] - arm.sh[1], arm.elbow[2] - arm.sh[2]);
        const rawN = orthoDir(rawPole, rawU, null);
        const minD = Math.max(0.28 * (l1 + l2), Math.abs(l1 - l2) + 0.03);
        const maxD = HAND_REACH * (l1 + l2);

        let wantHand = rawHand;
        let wantPole = rawPole;
        let engage = false;
        let capMaxZ = Infinity;

        if (cB && ht) {
          const rec = recs.get(id);
          const work = rec && rec.fight && rec.fight.up > 1e-4 && ht.role !== "sackReach" ? rec.fight.hands[h] : null;
          const tgt = handTargetOnMan(it, B, h, ht.role, cB.caps, tgtArms, spineA, rightA, fwdFlatA, rSurf, rShClear, rUp, rFore, l1, l2, work);
          wantHand = tgt.pt;
          wantPole = tgt.pole;
          capMaxZ = tgt.maxZ;
          engage = true;
        }
        if (nbrCaps.length) {
          if (cB && ht) {
            if (pointCapPen(wantHand, rSurf, nbrCaps) > 0) wantHand = pushOutCaps(wantHand, rSurf, nbrCaps, awayNbr, -1, -1, capMaxZ);
          } else {
            const pen = armPen(arm.sh, arm.elbow, wantHand, nbrCaps, rUp, rFore, rClear);
            if (pen > -0.025) {
              const blend = smooth(-0.025, 0.03, pen);
              const compact = [
                J.chest[0] + (fwdFlatA[0] * 0.24 + rightA[0] * sideA * 0.16 - spineA[0] * 0.14) * kA,
                J.chest[1] + (fwdFlatA[1] * 0.24 + rightA[1] * sideA * 0.16 - spineA[1] * 0.14) * kA,
                J.chest[2] + (fwdFlatA[2] * 0.24 + rightA[2] * sideA * 0.16 - spineA[2] * 0.14) * kA,
              ];
              const tucked = pushOutCaps(compact, rClear, nbrCaps, awayNbr, -1, -1);
              wantHand = [
                wantHand[0] + (tucked[0] - wantHand[0]) * blend,
                wantHand[1] + (tucked[1] - wantHand[1]) * blend,
                wantHand[2] + (tucked[2] - wantHand[2]) * blend,
              ];
              const tuckPole = unit([
                rightA[0] * sideA * 0.32 - spineA[0] * 0.88 - fwdFlatA[0] * 0.42,
                rightA[1] * sideA * 0.32 - spineA[1] * 0.88 - fwdFlatA[1] * 0.42,
                rightA[2] * sideA * 0.32 - spineA[2] * 0.88 - fwdFlatA[2] * 0.42,
              ]);
              wantPole = unit([
                wantPole[0] + (tuckPole[0] - wantPole[0]) * blend,
                wantPole[1] + (tuckPole[1] - wantPole[1]) * blend,
                wantPole[2] + (tuckPole[2] - wantPole[2]) * blend,
              ]);
              engage = true;
            }
          }
        }

        const wantRel = engage ? clampRelLen([wantHand[0] - arm.sh[0], wantHand[1] - arm.sh[1], wantHand[2] - arm.sh[2]], minD, maxD, wantPole) : rawRel;
        if (engage && capMaxZ < Infinity && arm.sh[2] + wantRel[2] > capMaxZ) {
          const maxRelZ = clamp(capMaxZ - arm.sh[2], -maxD * 0.92, maxD * 0.92);
          wantRel[2] = maxRelZ;
          const xy2 = wantRel[0] * wantRel[0] + wantRel[1] * wantRel[1];
          const lim2 = Math.max(0, maxD * maxD - maxRelZ * maxRelZ);
          if (xy2 > lim2 && xy2 > 1e-8) {
            const s = Math.sqrt(lim2 / xy2);
            wantRel[0] *= s;
            wantRel[1] *= s;
          }
        }
        if (!engage && !as.active) {
          if (as.hasRel && dt > 0) {
            setCapVec3(as.vel, (rawRel[0] - as.rel[0]) / dt, (rawRel[1] - as.rel[1]) / dt, (rawRel[2] - as.rel[2]) / dt, 4.5 * kA);
            const pn = as.hasElN ? transportN(as.elN, as.uPrev, rawU) : null;
            if (pn) {
              const ppx = rawU[1] * pn[2] - rawU[2] * pn[1];
              const ppy = rawU[2] * pn[0] - rawU[0] * pn[2];
              const ppz = rawU[0] * pn[1] - rawU[1] * pn[0];
              as.angV = clamp(
                Math.atan2(
                  rawN[0] * ppx + rawN[1] * ppy + rawN[2] * ppz,
                  rawN[0] * pn[0] + rawN[1] * pn[1] + rawN[2] * pn[2]
                ) / dt,
                -9,
                9
              );
            } else {
              as.angV = 0;
            }
          } else {
            as.vel[0] = 0; as.vel[1] = 0; as.vel[2] = 0;
            as.angV = 0;
          }
          as.rel[0] = rawRel[0]; as.rel[1] = rawRel[1]; as.rel[2] = rawRel[2];
          as.gPrev[0] = rawRel[0]; as.gPrev[1] = rawRel[1]; as.gPrev[2] = rawRel[2];
          as.elN[0] = rawN[0]; as.elN[1] = rawN[1]; as.elN[2] = rawN[2];
          as.uPrev[0] = rawU[0]; as.uPrev[1] = rawU[1]; as.uPrev[2] = rawU[2];
          as.hasRel = true;
          as.hasGPrev = true;
          as.hasElN = true;
          as.wasEng = false;
          continue;
        }
        const flipped = engage !== !!as.wasEng;
        as.wasEng = engage;
        if (engage) as.active = true;

        if (!as.hasRel || dt === 0) {
          as.rel[0] = wantRel[0]; as.rel[1] = wantRel[1]; as.rel[2] = wantRel[2];
          as.vel[0] = 0; as.vel[1] = 0; as.vel[2] = 0;
          as.gPrev[0] = wantRel[0]; as.gPrev[1] = wantRel[1]; as.gPrev[2] = wantRel[2];
          as.hasRel = true;
          as.hasGPrev = true;
          as.hasElN = false;
          as.angV = 0;
        } else {
          let vgx = 0, vgy = 0, vgz = 0;
          if (as.hasGPrev && !flipped) {
            vgx = (wantRel[0] - as.gPrev[0]) / dt;
            vgy = (wantRel[1] - as.gPrev[1]) / dt;
            vgz = (wantRel[2] - as.gPrev[2]) / dt;
            const vgl2 = vgx * vgx + vgy * vgy + vgz * vgz;
            const vMax = 4.2 * kA;
            if (vgl2 > vMax * vMax) {
              const s = vMax / Math.sqrt(vgl2);
              vgx *= s;
              vgy *= s;
              vgz *= s;
            }
            // During approach into contact, a closing rusher's target moves
            // toward his own shoulder; strip any opposing feed-forward component
            // while the hand is still far from the pad so it never kicks back.
            const ex = wantRel[0] - as.rel[0], ey = wantRel[1] - as.rel[1], ez = wantRel[2] - as.rel[2];
            const el2 = ex * ex + ey * ey + ez * ez;
            const elMin = 0.05 * kA;
            if (el2 > elMin * elMin) {
              const proj = (vgx * ex + vgy * ey + vgz * ez) / el2;
              if (proj < 0) {
                const strip = smooth(elMin, 0.12 * kA, Math.sqrt(el2));
                vgx -= ex * proj * strip;
                vgy -= ey * proj * strip;
                vgz -= ez * proj * strip;
              }
            }
          }
          as.gPrev[0] = wantRel[0]; as.gPrev[1] = wantRel[1]; as.gPrev[2] = wantRel[2];
          as.hasGPrev = true;
          // (A blocker's re-strike is let through a little quicker.)
          const brisk = cB && ht && !isRusher && recs.get(id) && recs.get(id).fight ? recs.get(id).fight.up : 0;
          stepTrack3Into(as.rel, as.vel, wantRel, vgx, vgy, vgz, isRusher ? 22 : 18 + 8 * brisk, (isRusher ? 68 : 55 + 30 * brisk) * kA, dt);
          const rawD = Math.sqrt(rawRel[0] * rawRel[0] + rawRel[1] * rawRel[1] + rawRel[2] * rawRel[2]);
          const dMin = engage ? minD : Math.abs(l1 - l2) * 1.01 + 0.005;
          const dMax = engage ? maxD : Math.min((l1 + l2) * 0.985, Math.max(maxD, rawD + 0.01 * kA));
          const nl2 = as.rel[0] * as.rel[0] + as.rel[1] * as.rel[1] + as.rel[2] * as.rel[2];
          if (nl2 < dMin * dMin) {
            const nl = Math.sqrt(nl2);
            const dx = nl > 1e-4 ? as.rel[0] / nl : (as.hasElN ? as.uPrev[0] : rawU[0]);
            const dy = nl > 1e-4 ? as.rel[1] / nl : (as.hasElN ? as.uPrev[1] : rawU[1]);
            const dz = nl > 1e-4 ? as.rel[2] / nl : (as.hasElN ? as.uPrev[2] : rawU[2]);
            as.rel[0] = dx * dMin; as.rel[1] = dy * dMin; as.rel[2] = dz * dMin;
            const vr = as.vel[0] * dx + as.vel[1] * dy + as.vel[2] * dz;
            if (vr < 0) { as.vel[0] -= dx * vr; as.vel[1] -= dy * vr; as.vel[2] -= dz * vr; }
          } else if (nl2 > dMax * dMax) {
            const nl = Math.sqrt(nl2);
            const dx = as.rel[0] / nl, dy = as.rel[1] / nl, dz = as.rel[2] / nl;
            as.rel[0] = dx * dMax; as.rel[1] = dy * dMax; as.rel[2] = dz * dMax;
            const vr = as.vel[0] * dx + as.vel[1] * dy + as.vel[2] * dz;
            if (vr > 0) { as.vel[0] -= dx * vr; as.vel[1] -= dy * vr; as.vel[2] -= dz * vr; }
          }
          setCapVec3(as.vel, as.vel[0], as.vel[1], as.vel[2], 4.5 * kA);
        }

        let chx = arm.sh[0] + as.rel[0], chy = arm.sh[1] + as.rel[1], chz = arm.sh[2] + as.rel[2];
        if (engage && cB) {
          const bc = cB.caps;
          if (!isRusher) {
            const pref = unit3(arm.sh[0] - B.J.chest[0], arm.sh[1] - B.J.chest[1], 0);
            const maxPush = (dt > 0 ? 1.35 * dt : 0.022) * kA;
            for (let ti = 0; ti < 3; ti++) {
              const tc = bc[ti];
              const a = tc[0], b = tc[1];
              const sx = b[0] - a[0], sy = b[1] - a[1], sz = b[2] - a[2];
              const len = sx * sx + sy * sy + sz * sz;
              const uT = len > 1e-9 ? clamp(((chx - a[0]) * sx + (chy - a[1]) * sy + (chz - a[2]) * sz) / len, 0, 1) : 0;
              const qx = a[0] + sx * uT, qy = a[1] + sy * uT, qz = a[2] + sz * uT;
              const rx = chx - qx, ry = chy - qy, rz = chz - qz;
              const tNeed = tc[2] + rSurf;
              const td2 = rx * rx + ry * ry + rz * rz;
              if (td2 < tNeed * tNeed) {
                const td = Math.sqrt(td2);
                const rzc = capMaxZ < Infinity && (ti === 1 || chz >= capMaxZ) ? Math.min(0, rz) : rz;
                const tdc = Math.sqrt(rx * rx + ry * ry + rzc * rzc);
                let dx, dy, dz;
                if (tdc > 1e-4 && rx * pref[0] + ry * pref[1] >= -0.1 * tdc) {
                  dx = rx / tdc; dy = ry / tdc; dz = rzc / tdc;
                } else {
                  dx = pref[0]; dy = pref[1]; dz = 0;
                }
                const push = Math.min(tNeed - td, maxPush);
                const nz = capMaxZ < Infinity ? Math.min(capMaxZ, chz + dz * push) : chz + dz * push;
                const pr = clampRelLen([chx + dx * push - arm.sh[0], chy + dy * push - arm.sh[1], nz - arm.sh[2]], minD, maxD, wantPole);
                as.rel[0] = pr[0]; as.rel[1] = pr[1]; as.rel[2] = pr[2];
                const vn = as.vel[0] * dx + as.vel[1] * dy + as.vel[2] * dz;
                if (vn < 0) { as.vel[0] -= dx * vn; as.vel[1] -= dy * vn; as.vel[2] -= dz * vn; }
                chx = arm.sh[0] + pr[0]; chy = arm.sh[1] + pr[1]; chz = arm.sh[2] + pr[2];
              }
            }
          }
          for (let hi = 3; hi < bc.length; hi++) {
            const hc = bc[hi];
            const hdx = chx - hc[0][0], hdy = chy - hc[0][1], hdz = chz - hc[0][2];
            const hNeed = hc[2] + rHand + 0.008 * kA;
            const hd2 = hdx * hdx + hdy * hdy + hdz * hdz;
            if (hd2 < hNeed * hNeed) {
              const hd = Math.sqrt(hd2);
              let dx, dy, dz;
              if (hd > 1e-4) {
                if (capMaxZ < Infinity) {
                  const rzc = Math.min(-0.35 * hd, hdz);
                  const dl = Math.sqrt(hdx * hdx + hdy * hdy + rzc * rzc) || 1;
                  dx = hdx / dl; dy = hdy / dl; dz = rzc / dl;
                } else {
                  dx = hdx / hd; dy = hdy / hd; dz = hdz / hd;
                }
              } else {
                const fl = Math.sqrt(fwdFlatA[0] * fwdFlatA[0] + fwdFlatA[1] * fwdFlatA[1] + 0.16) || 1;
                dx = fwdFlatA[0] / fl; dy = fwdFlatA[1] / fl; dz = -0.4 / fl;
              }
              const nz = capMaxZ < Infinity ? Math.min(capMaxZ, hc[0][2] + dz * hNeed) : hc[0][2] + dz * hNeed;
              const pr = clampRelLen([hc[0][0] + dx * hNeed - arm.sh[0], hc[0][1] + dy * hNeed - arm.sh[1], nz - arm.sh[2]], minD, maxD, wantPole);
              as.rel[0] = pr[0]; as.rel[1] = pr[1]; as.rel[2] = pr[2];
              chx = arm.sh[0] + pr[0]; chy = arm.sh[1] + pr[1]; chz = arm.sh[2] + pr[2];
            }
          }
          if (capMaxZ < Infinity && chz > capMaxZ) {
            // (Faster when his man's shoulders have dropped from under it.)
            const top = Math.max(B.J.arms[0].sh[2], B.J.arms[1].sh[2]) - 0.01 * B.J.k;
            const maxDrop = Math.max((dt > 0 ? 1.6 * dt : 0.026) * kA, dt > 0 ? Math.min(chz - top, 4 * dt * kA) : 0);
            const nz = Math.max(capMaxZ, chz - maxDrop);
            const relZ = clamp(nz - arm.sh[2], -maxD * 0.92, maxD * 0.92);
            let relX = as.rel[0], relY = as.rel[1];
            const xy2 = relX * relX + relY * relY;
            const maxXY2 = Math.max(0, maxD * maxD - relZ * relZ);
            if (xy2 > maxXY2 && xy2 > 1e-8) {
              const s = Math.sqrt(maxXY2 / xy2);
              relX *= s; relY *= s;
            } else {
              const minXY2 = Math.max(0, minD * minD - relZ * relZ);
              if (xy2 < minXY2) {
                const xy = Math.sqrt(xy2);
                const rNeed = Math.sqrt(minXY2);
                if (xy > 1e-4) { relX *= rNeed / xy; relY *= rNeed / xy; }
                else { relX = fwdFlatA[0] * rNeed; relY = fwdFlatA[1] * rNeed; }
              }
            }
            as.rel[0] = relX; as.rel[1] = relY; as.rel[2] = relZ;
            if (as.vel[2] > 0) as.vel[2] = Math.max(0, as.vel[2] - 1.6 * kA);
            chx = arm.sh[0] + relX; chy = arm.sh[1] + relY; chz = arm.sh[2] + relZ;
          }
        }
        const clampedH = [chx, chy, chz];
        const u = unit(as.rel);
        const repelledPole = engage && avoidCaps.length
          ? clearPole(arm.sh, clampedH, l1, l2, wantPole, avoidCaps, rUp, rFore, null, isRusher ? spineA : null, isRusher ? rightA : null, sideA, kA)
          : wantPole;
        const prevN = as.hasElN ? transportN(as.elN, as.uPrev, u) : null;
        const wantN = orthoDir(repelledPole, u, prevN);
        let useN = wantN;
        if (prevN && dt > 0) {
          const ppx = u[1] * prevN[2] - u[2] * prevN[1];
          const ppy = u[2] * prevN[0] - u[0] * prevN[2];
          const ppz = u[0] * prevN[1] - u[1] * prevN[0];
          const err = Math.atan2(
            wantN[0] * ppx + wantN[1] * ppy + wantN[2] * ppz,
            wantN[0] * prevN[0] + wantN[1] * prevN[1] + wantN[2] * prevN[2]
          );
          const acc = clamp(15 * 15 * err - 2 * 15 * as.angV, -55, 55);
          const nv = clamp(as.angV + acc * dt, -9, 9);
          const dAng = (as.angV + nv) * 0.5 * dt;
          as.angV = nv;
          const c = Math.cos(dAng);
          const s = Math.sin(dAng);
          useN = unit3(prevN[0] * c + ppx * s, prevN[1] * c + ppy * s, prevN[2] * c + ppz * s);
        } else {
          as.angV = 0;
        }
        as.elN[0] = useN[0]; as.elN[1] = useN[1]; as.elN[2] = useN[2];
        as.uPrev[0] = u[0]; as.uPrev[1] = u[1]; as.uPrev[2] = u[2];
        as.hasElN = true;
        if (!engage) {
          const drx = as.rel[0] - rawRel[0], dry = as.rel[1] - rawRel[1], drz = as.rel[2] - rawRel[2];
          const eLim = 0.008 * kA;
          const vLim = 0.25 * kA;
          if (
            drx * drx + dry * dry + drz * drz < eLim * eLim &&
            as.vel[0] * as.vel[0] + as.vel[1] * as.vel[1] + as.vel[2] * as.vel[2] < vLim * vLim &&
            useN[0] * rawN[0] + useN[1] * rawN[1] + useN[2] * rawN[2] > 0.992 &&
            Math.abs(as.angV) < 1.2
          ) {
            as.active = false;
            continue;
          }
        }
        const solved = solveArmWithN(arm.sh, clampedH, l1, l2, useN);
        arm.elbow = solved.elbow;
        arm.hand = solved.hand;
      }
    };

    blockers.length = 0;
    rushers.length = 0;
    rest.length = 0;
    let owed = null;
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (!it.J) continue;
      const role = it.pose && it.pose.handTarget ? it.pose.handTarget.role : "";
      if (role === "block" || role === "runBlock") blockers.push(it);
      else if (role === "rush" || role === "fight" || role === "sackReach") rushers.push(it);
      else if (waits && waitingOf(it.J)) {
        const S = waitingOf(it.J), G = S.list[S.n - 1].G;
        if (S.at === now && G !== owed) { oweHands(G, now, ctx.playDt); G.live = live; owed = G; }
      } else if ((live && (it.pose.kind === "block" || it.pose.kind === "rush")) || handState.has(it.p.id)) rest.push(it);
    }
    for (let i = 0; i < blockers.length; i++) processOne(blockers[i], false);
    for (let i = 0; i < rushers.length; i++) processOne(rushers[i], true);
    for (let i = 0; i < rest.length; i++) processOne(rest[i], false);
    if (live)
      for (let i = 0; i < list.length; i++) {
        const it = list[i];
        if (!it.J || handState.has(it.p.id)) continue;
        if (waits && waitingOf(it.J)) continue;
        noteHands(it, now);
      }
    if (onPlayClock(ctx)) {
      keepArms(blockers);
      keepArms(rushers);
      keepArms(rest);
    }
  }
  function noteHands(it, now) {
    let was = lastHands.get(it.p.id);
    if (!was) lastHands.set(it.p.id, (was = { t: 0, rel: [[0, 0, 0], [0, 0, 0]], el: [[0, 0, 0], [0, 0, 0]] }));
    was.t = now;
    for (let h = 0; h < 2; h++) {
      const a = it.J.arms[h];
      subInto(was.rel[h], a.hand, a.sh);
      subInto(was.el[h], a.elbow, a.sh);
    }
  }
  function keepArms(group) {
    for (let i = 0; i < group.length; i++) {
      const it = group[i];
      const st = handState.get(it.p.id);
      if (!st) continue;
      if (!st.kept) st.kept = [[[0, 0, 0], [0, 0, 0]], [[0, 0, 0], [0, 0, 0]]];
      for (let h = 0; h < 2; h++) {
        const a = it.J.arms[h];
        subInto(st.kept[h][0], a.elbow, a.sh);
        subInto(st.kept[h][1], a.hand, a.sh);
      }
    }
  }

  // made(id): what the man was made of on his last frame (for tests and
  // tools): "pose", "throw", "fall", "ready", or whose arms and which stride
  // ("held:backLow", "free:fwd:catch").
  // down(id): he went down at the whistle and is not on his feet yet.
  // slid(id): how far a slide has carried him over the turf from where he
  // went down, [dx, dy] in yards (nothing, for anyone else): ground he
  // covers, as his stride's is.
  // surge(id): how far forward his fight tips him now, in radians.
  const surgeOf = (id) => {
    const r = recs.get(id), F = r ? r.fight : null;
    return F && fighting(F) ? F.trunk.pitch : 0;
  };
  return { joints, placeHands, ...(later ? { counts, settle: wakeId } : null), surge: surgeOf, made: (id) => { const r = recs.get(id); return r ? r.key : ""; }, down: isDown, slid: (id) => { const r = recs.get(id); return (r && r.slid) || NOWHERE; } };
}

const HAND_THICK = { upperArm: 0.065, foreArm: 0.055, hand: 0.045 };
const HAND_REACH = 0.91;

function setCapVec3(dst, vx, vy, vz, maxL) {
  const l2 = vx * vx + vy * vy + vz * vz;
  if (l2 > maxL * maxL && l2 > 1e-18) {
    const s = maxL / Math.sqrt(l2);
    dst[0] = vx * s;
    dst[1] = vy * s;
    dst[2] = vz * s;
  } else {
    dst[0] = vx;
    dst[1] = vy;
    dst[2] = vz;
  }
}

function stepTrack3Into(rel, vel, g, vgx, vgy, vgz, w, aMax, dt) {
  const steps = dt > 0.025 ? 2 : 1;
  const h = dt / steps;
  const w2 = w * w;
  const w2d = 2 * w;
  const aMax2 = aMax * aMax;
  let px = rel[0], py = rel[1], pz = rel[2];
  let vx = vel[0], vy = vel[1], vz = vel[2];
  for (let s = 0; s < steps; s++) {
    const ax = w2 * (g[0] - px) + w2d * (vgx - vx);
    const ay = w2 * (g[1] - py) + w2d * (vgy - vy);
    const az = w2 * (g[2] - pz) + w2d * (vgz - vz);
    const al2 = ax * ax + ay * ay + az * az;
    const sc = al2 > aMax2 ? aMax / Math.sqrt(al2) : 1;
    const nvx = vx + ax * sc * h;
    const nvy = vy + ay * sc * h;
    const nvz = vz + az * sc * h;
    px += (vx + nvx) * 0.5 * h;
    py += (vy + nvy) * 0.5 * h;
    pz += (vz + nvz) * 0.5 * h;
    vx = nvx;
    vy = nvy;
    vz = nvz;
  }
  rel[0] = px; rel[1] = py; rel[2] = pz;
  vel[0] = vx; vel[1] = vy; vel[2] = vz;
}

function bodyCaps(it, pool) {
  const J = it.J;
  const k = J.k;
  const b = it.build || buildOf(it.p, it.uni);
  const pid = it.p.id;
  let rec = pool.get(pid);
  if (!rec) {
    const hMid = [0, 0, 0];
    rec = {
      k,
      b,
      hMid,
      caps: [
        [null, null, 0],
        [null, null, 0],
        [null, null, 0],
        [hMid, hMid, 0],
        [null, null, 0],
      ],
    };
    pool.set(pid, rec);
  }
  rec.k = k;
  rec.b = b;
  const hFwd = J.headFwd;
  const hUp = J.headUp;
  const hMid = rec.hMid;
  hMid[0] = J.head[0] + (hFwd[0] * HELMET_AT[0] + hUp[0] * HELMET_AT[1]) * k;
  hMid[1] = J.head[1] + (hFwd[1] * HELMET_AT[0] + hUp[1] * HELMET_AT[1]) * k;
  hMid[2] = J.head[2] + (hFwd[2] * HELMET_AT[0] + hUp[2] * HELMET_AT[1]) * k;
  const c = rec.caps;
  c[0][0] = J.pelvis; c[0][1] = J.chest; c[0][2] = THICK.trunk * b.d * k;
  c[1][0] = J.arms[0].sh; c[1][1] = J.arms[1].sh; c[1][2] = THICK.shoulders * b.d * k;
  c[2][0] = J.legs[0].hip; c[2][1] = J.legs[1].hip; c[2][2] = THICK.hips * b.d * k;
  c[3][2] = HELMET_R * k;
  c[4][0] = J.head; c[4][1] = J.head; c[4][2] = HELMET_R * k;
  return rec;
}

function pushOutCaps(pt, rPt, caps, prefDir, rSh, rHelm, maxZ = Infinity) {
  let px = pt[0], py = pt[1], pz = maxZ < Infinity ? Math.min(pt[2], maxZ) : pt[2];
  const pdx = prefDir[0], pdy = prefDir[1], pdz = maxZ < Infinity ? Math.min(0, prefDir[2]) : prefDir[2];
  const hasPad = rSh >= 0;
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (let i = 0; i < caps.length; i++) {
      const cap = caps[i];
      const a = cap[0], b = cap[1];
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
      const len = dx * dx + dy * dy + dz * dz;
      const t = len > 1e-9 ? clamp(((px - a[0]) * dx + (py - a[1]) * dy + (pz - a[2]) * dz) / len, 0, 1) : 0;
      const qx = a[0] + dx * t, qy = a[1] + dy * t, qz = a[2] + dz * t;
      const rx = px - qx, ry = py - qy, rz = pz - qz;
      const need = cap[2] + (hasPad ? (i >= 3 ? rHelm : i === 1 ? rSh : rPt) : rPt);
      const d2 = rx * rx + ry * ry + rz * rz;
      if (d2 < need * need) {
        const d = Math.sqrt(d2);
        let nx, ny, nz;
        if (d > 1e-4 && rx * pdx + ry * pdy + rz * pdz >= -0.1 * d) {
          const s = need / d;
          nx = qx + rx * s;
          ny = qy + ry * s;
          nz = qz + rz * s;
        } else {
          nx = qx + pdx * need;
          ny = qy + pdy * need;
          nz = qz + pdz * need;
        }
        if (maxZ < Infinity && nz > maxZ) {
          nz = maxZ;
          const dzc = nz - qz;
          const rem2 = need * need - dzc * dzc;
          if (rem2 > 0) {
            const rXY = Math.sqrt(rem2);
            const hxy = hypot2(rx, ry);
            const pxy = hypot2(pdx, pdy);
            let hx, hy;
            if (hxy > 1e-4 && (pxy < 1e-4 || rx * pdx + ry * pdy >= -0.1 * hxy * pxy)) {
              hx = rx / hxy; hy = ry / hxy;
            } else if (pxy > 1e-4) {
              hx = pdx / pxy; hy = pdy / pxy;
            } else {
              hx = 1; hy = 0;
            }
            nx = qx + hx * rXY;
            ny = qy + hy * rXY;
          }
        }
        px = nx; py = ny; pz = nz;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return [px, py, pz];
}

// armPen: how far an arm is into the capsules, roughly where under -0.03.
function armPen(sh, el, hand, caps, rUp, rFore, rHand) {
  let worst = -9;
  for (let i = 0; i < caps.length; i++) {
    const cap = caps[i];
    const a = cap[0], b = cap[1], rCap = cap[2];
    // (Its one caller minds only what is over -0.025.)
    const pF = apartSegs(el, hand, a, b, 0, 0, rCap + rFore + 0.03) ? -9 : rCap + rFore - Math.sqrt(nearSegsSq(el, hand, a, b, 0, 0));
    const pU = apartSegs(sh, el, a, b, 0, 0, rCap + rUp + 0.03) ? -9 : rCap + rUp - Math.sqrt(nearSegsSq(sh, el, a, b, 0, 0));
    const pH = rHand && !apartSegs(hand, hand, a, b, 0, 0, rCap + rHand + 0.03) ? rCap + rHand - Math.sqrt(nearSegSq(hand, a, b, 0, 0)) : -9;
    if (pF > worst) worst = pF;
    if (pU > worst) worst = pU;
    if (pH > worst) worst = pH;
  }
  return worst;
}

function pointCapPen(pt, rPt, caps) {
  let worst = -9;
  for (let i = 0; i < caps.length; i++) {
    const cap = caps[i];
    const p = cap[2] + rPt - Math.sqrt(nearSegSq(pt, cap[0], cap[1], 0, 0));
    if (p > worst) worst = p;
  }
  return worst;
}

function clampRelLen(dv, minD, maxD, fallback) {
  const d2 = dv[0] * dv[0] + dv[1] * dv[1] + dv[2] * dv[2];
  if (d2 > maxD * maxD) {
    const s = maxD / Math.sqrt(d2);
    return [dv[0] * s, dv[1] * s, dv[2] * s];
  }
  if (d2 < minD * minD) {
    if (d2 > 1e-8) {
      const s = minD / Math.sqrt(d2);
      return [dv[0] * s, dv[1] * s, dv[2] * s];
    }
    return [fallback[0] * minD, fallback[1] * minD, fallback[2] * minD];
  }
  return dv;
}

function orthoDir(v, u, fallback) {
  const pd = v[0] * u[0] + v[1] * u[1] + v[2] * u[2];
  const nx = v[0] - u[0] * pd;
  const ny = v[1] - u[1] * pd;
  const nz = v[2] - u[2] * pd;
  const nl2 = nx * nx + ny * ny + nz * nz;
  if (nl2 >= 0.0036) {
    const inv = 1 / Math.sqrt(nl2);
    return [nx * inv, ny * inv, nz * inv];
  }
  if (fallback) return fallback;
  const ref = Math.abs(u[2]) < 0.8 ? [0, 0, -1] : [1, 0, 0];
  const rd = ref[0] * u[0] + ref[1] * u[1] + ref[2] * u[2];
  return unit3(ref[0] - u[0] * rd, ref[1] - u[1] * rd, ref[2] - u[2] * rd);
}

// An arm left to itself: what processOne() in placeHands() keeps of it.
const NBR = { sumX: 0.5, sumY: 0.5, sumN: 0 }, NO_NBR = { sumX: 0, sumY: 0, sumN: 0 };
const RAW_REL = v3(), RAW_U = v3(), RAW_POLE = v3(), RAW_N = v3();
function restArm(as, arm, dt, kA) {
  const sh = arm.sh, hd = arm.hand, el = arm.elbow;
  const rel = set3(RAW_REL, hd[0] - sh[0], hd[1] - sh[1], hd[2] - sh[2]);
  const u = unitInto(RAW_U, rel[0], rel[1], rel[2]);
  const v = unitInto(RAW_POLE, el[0] - sh[0], el[1] - sh[1], el[2] - sh[2]);
  const pd = v[0] * u[0] + v[1] * u[1] + v[2] * u[2];
  const nx = v[0] - u[0] * pd, ny = v[1] - u[1] * pd, nz = v[2] - u[2] * pd;
  const nl2 = nx * nx + ny * ny + nz * nz;
  let n = RAW_N;
  if (nl2 >= 0.0036) { const inv = 1 / Math.sqrt(nl2); set3(n, nx * inv, ny * inv, nz * inv); }
  else n = orthoDir(v, u, null);
  if (as.hasRel && dt > 0) {
    setCapVec3(as.vel, (rel[0] - as.rel[0]) / dt, (rel[1] - as.rel[1]) / dt, (rel[2] - as.rel[2]) / dt, 4.5 * kA);
    const pn = as.hasElN ? transportN(as.elN, as.uPrev, u) : null;
    if (pn) {
      const ppx = u[1] * pn[2] - u[2] * pn[1], ppy = u[2] * pn[0] - u[0] * pn[2], ppz = u[0] * pn[1] - u[1] * pn[0];
      as.angV = clamp(Math.atan2(n[0] * ppx + n[1] * ppy + n[2] * ppz, n[0] * pn[0] + n[1] * pn[1] + n[2] * pn[2]) / dt, -9, 9);
    } else as.angV = 0;
  } else {
    as.vel[0] = 0; as.vel[1] = 0; as.vel[2] = 0;
    as.angV = 0;
  }
  set3(as.rel, rel[0], rel[1], rel[2]);
  set3(as.gPrev, rel[0], rel[1], rel[2]);
  set3(as.elN, n[0], n[1], n[2]);
  set3(as.uPrev, u[0], u[1], u[2]);
  as.hasRel = true; as.hasGPrev = true; as.hasElN = true; as.wasEng = false;
}

// Parallel-transport a bend normal from previous arm axis u0 to current u1
// so sweeping hand-sh never flips or teleports the elbow reference plane.
function transportN(n, u0, u1) {
  if (!n) return null;
  if (!u0) return orthoDir(n, u1, null);
  const c = u0[0] * u1[0] + u0[1] * u1[1] + u0[2] * u1[2];
  if (c > 0.9999) return orthoDir(n, u1, n);
  if (c < -0.999) return orthoDir(n, u1, null);
  const vx = u0[1] * u1[2] - u0[2] * u1[1];
  const vy = u0[2] * u1[0] - u0[0] * u1[2];
  const vz = u0[0] * u1[1] - u0[1] * u1[0];
  const k = 1 / (1 + c);
  const tx = vy * n[2] - vz * n[1];
  const ty = vz * n[0] - vx * n[2];
  const tz = vx * n[1] - vy * n[0];
  return orthoDir([n[0] + tx + (vy * tz - vz * ty) * k, n[1] + ty + (vz * tx - vx * tz) * k, n[2] + tz + (vx * ty - vy * tx) * k], u1, null);
}

function solveArmWithN(sh, hand, l1, l2, n0) {
  const abx = hand[0] - sh[0], aby = hand[1] - sh[1], abz = hand[2] - sh[2];
  const dl = Math.sqrt(abx * abx + aby * aby + abz * abz) || 1e-6;
  const ux = abx / dl, uy = aby / dl, uz = abz / dl;
  const on = (l1 * l1 - l2 * l2 + dl * dl) / (2 * dl);
  const out = Math.sqrt(Math.max(0, l1 * l1 - on * on));
  const elbow = [sh[0] + ux * on + n0[0] * out, sh[1] + uy * on + n0[1] * out, sh[2] + uz * on + n0[2] * out];
  return { elbow, hand };
}

const POLE_SCAN = [0, 0.43, -0.43, 0.86, -0.86, 1.29, -1.29, 1.72, -1.72].map((ang) => [ang, Math.cos(ang), Math.sin(ang), 0.04 * ang * ang]);
const POLE_NEAR = [];
const POLE_EL = v3();
const OWN_TRUNK = [[null, null, 0]];

function clearPole(sh, hand, l1, l2, basePole, caps, rUp, rFore, extraCaps, spineA, rightA, sideA, kA) {
  const abx = hand[0] - sh[0], aby = hand[1] - sh[1], abz = hand[2] - sh[2];
  const dl = Math.sqrt(abx * abx + aby * aby + abz * abz) || 1e-6;
  const ux = abx / dl, uy = aby / dl, uz = abz / dl;
  const u = [ux, uy, uz];
  const n0 = orthoDir(basePole, u, null);
  const n1x = uy * n0[2] - uz * n0[1];
  const n1y = uz * n0[0] - ux * n0[2];
  const n1z = ux * n0[1] - uy * n0[0];
  const on = (l1 * l1 - l2 * l2 + dl * dl) / (2 * dl);
  const out = Math.sqrt(Math.max(0, l1 * l1 - on * on));
  const midX = sh[0] + ux * on;
  const midY = sh[1] + uy * on;
  const midZ = sh[2] + uz * on;
  const reachLim = l1 + l2 + Math.max(rUp, rFore) + 0.02;
  POLE_NEAR.length = 0;
  for (let i = 0; i < caps.length; i++) {
    const cap = caps[i];
    const lim = reachLim + cap[2];
    if (nearSegSq(sh, cap[0], cap[1], 0, 0) <= lim * lim) POLE_NEAR.push(cap);
  }
  if (extraCaps) {
    for (let i = 0; i < extraCaps.length; i++) {
      const cap = extraCaps[i];
      const lim = reachLim + cap[2];
      if (nearSegSq(sh, cap[0], cap[1], 0, 0) <= lim * lim) POLE_NEAR.push(cap);
    }
  }
  let bestCa = 1;
  let bestSa = 0;
  let bestCost = Infinity;
  const el = POLE_EL;
  // Evaluate 9 candidate bend angles outward from basePole (-100..+100 deg);
  // stop as soon as the angle penalty alone exceeds bestCost (exact).
  for (let s = 0; s < POLE_SCAN.length; s++) {
    const row = POLE_SCAN[s];
    const angCost = row[3];
    if (angCost >= bestCost) break;
    const ca = row[1], sa = row[2];
    const nx = n0[0] * ca + n1x * sa;
    const ny = n0[1] * ca + n1y * sa;
    const nz = n0[2] * ca + n1z * sa;
    el[0] = midX + nx * out;
    el[1] = midY + ny * out;
    el[2] = midZ + nz * out;
    let cost = angCost;
    if (spineA) {
      const ex = el[0] - sh[0], ey = el[1] - sh[1], ez = el[2] - sh[2];
      const eUp = ex * spineA[0] + ey * spineA[1] + ez * spineA[2];
      const eOut = (ex * rightA[0] + ey * rightA[1] + ez * rightA[2]) * sideA;
      const hi = eUp + 0.15 * kA;
      const wi = eOut - 0.195 * kA;
      if (hi > 0 && wi > 0) cost += 2.5 + (hi + wi) * 20;
      else if (hi > 0) cost += hi * hi * 14;
      if (eOut > 0.22 * kA) {
        const w2 = eOut - 0.22 * kA;
        cost += w2 * w2 * 12;
      }
      if (cost >= bestCost) continue;
    }
    for (let i = 0; i < POLE_NEAR.length; i++) {
      const cap = POLE_NEAR[i];
      const a = cap[0], b = cap[1], rCap = cap[2];
      const limF = rCap + rFore + 0.015;
      const dF2 = apartSegs(el, hand, a, b, 0, 0, limF) ? Infinity : nearSegsSq(el, hand, a, b, 0, 0);
      if (dF2 < limF * limF) {
        const pF = limF - Math.sqrt(dF2);
        cost += pF * pF * 90 + pF * 6;
      }
      const limU = rCap + rUp + 0.01;
      const dU2 = apartSegs(sh, el, a, b, 0, 0, limU) ? Infinity : nearSegsSq(sh, el, a, b, 0, 0);
      if (dU2 < limU * limU) {
        const pU = limU - Math.sqrt(dU2);
        cost += pU * pU * 45 + pU * 3;
      }
      if (cost >= bestCost) break;
    }
    if (cost < bestCost) {
      bestCost = cost;
      bestCa = ca;
      bestSa = sa;
    }
  }
  return unit3(n0[0] * bestCa + n1x * bestSa, n0[1] * bestCa + n1y * bestSa, n0[2] * bestCa + n1z * bestSa);
}

function seatOnShoulderPad(p, sh0, sh1, padLim, minZ, maxZ, rSurf, capsB, nB, rShPad, rHelmPad) {
  const sx = sh1[0] - sh0[0], sy = sh1[1] - sh0[1], sz = sh1[2] - sh0[2];
  const sl = sx * sx + sy * sy + sz * sz;
  const t = sl > 1e-9 ? clamp(((p[0] - sh0[0]) * sx + (p[1] - sh0[1]) * sy + (p[2] - sh0[2]) * sz) / sl, 0, 1) : 0.5;
  const qx = sh0[0] + sx * t, qy = sh0[1] + sy * t, qz = sh0[2] + sz * t;
  const rx = p[0] - qx, ry = p[1] - qy, rz = p[2] - qz;
  const d2 = rx * rx + ry * ry + rz * rz;
  let q;
  if (d2 > padLim * padLim && d2 > 1e-8) {
    const s = padLim / Math.sqrt(d2);
    q = [qx + rx * s, qy + ry * s, clamp(qz + rz * s, minZ, maxZ)];
  } else {
    q = [p[0], p[1], clamp(p[2], minZ, maxZ)];
  }
  return pushOutCaps(q, rSurf, capsB, nB, rShPad, rHelmPad);
}

function handTargetOnMan(A, B, h, role, capsB, targetArmCaps, spineA, rightA, fwdFlatA, rSurf, rShClear, rUp, rFore, l1, l2, work = null) {
  const kA = A.J.k;
  const kB = B.J.k;
  const bA = A.build || buildOf(A.p, A.uni);
  const bB = B.build || buildOf(B.p, B.uni);
  const spineB = unit(B.J.spine);
  const rightB = unit(B.J.right);
  const fwdB = unit(cross(spineB, rightB));
  const toAx = A.J.chest[0] - B.J.chest[0], toAy = A.J.chest[1] - B.J.chest[1], toAz = A.J.chest[2] - B.J.chest[2];
  const dSp = toAx * spineB[0] + toAy * spineB[1] + toAz * spineB[2];
  const nfx = toAx - spineB[0] * dSp, nfy = toAy - spineB[1] * dSp, nfz = toAz - spineB[2] * dSp;
  const nB = nfx * nfx + nfy * nfy + nfz * nfz > 1e-8 ? unit3(nfx, nfy, nfz) : fwdB;
  const tB = unit(cross(spineB, nB));
  const sideA = h ? 1 : -1;
  const shHalfB = DIM.shHalf * bB.w * kB;
  const isInside = role === "block" || role === "runBlock";
  const isSack = role === "sackReach";
  const rShPad = isInside ? rShClear : rSurf;
  const rHelmPad = isInside ? rShClear : rFore + 0.035 * kA;
  const headOn = clamp(-(fwdFlatA[0] * nB[0] + fwdFlatA[1] * nB[1]), 0, 1);
  const fwdAlongT = fwdFlatA[0] * tB[0] + fwdFlatA[1] * tB[1];
  const baseLat = isInside ? 0.35 : isSack ? 0.65 : 0.86;
  const shA = A.J.arms[h].sh;
  const sh0 = B.J.arms[0].sh;
  const sh1 = B.J.arms[1].sh;
  const armLen = l1 + l2;
  const trunkSurf = THICK.trunk * bB.d * kB + rSurf;
  const padLim = THICK.shoulders * bB.d * kB + rShPad + 0.01 * kB;
  const minZ = B.J.pelvis[2] + 0.12 * kB;
  const foeShLine = Math.min(0.5 * (sh0[2] + sh1[2]) - 0.025 * kB, Math.min(sh0[2], sh1[2]) + 0.01 * kB);
  const maxZ = isInside
    ? Math.max(minZ, Math.min(foeShLine, B.J.head[2] - (HELMET_R + 0.035) * kB, shA[2] - 0.07 * kA))
    : Math.min(B.J.chest[2] + 0.06 * kB, B.J.head[2] - (HELMET_R - 0.01) * kB);
  const capMaxZ = isInside ? maxZ : Infinity;
  const nFlatB = nB[0] * nB[0] + nB[1] * nB[1] > 1e-8 ? unit3(nB[0], nB[1], 0) : nB;
  const nLowB = nB[2] > 0 ? nFlatB : nB;
  const pushDir = isInside ? nLowB : nB;
  let pt;
  let worked = 0;
  if (!isInside && !isSack) {
    const shVx = sh1[0] - sh0[0], shVy = sh1[1] - sh0[1], shVz = sh1[2] - sh0[2];
    const shSign = shVx * tB[0] + shVy * tB[1] + shVz * tB[2] >= 0 ? 1 : -1;
    const rawU = sideA * 0.84 * headOn + (1 - headOn) * fwdAlongT * 0.65;
    const tSh = 0.5 + 0.5 * clamp(rawU, -1, 1) * shSign;
    const shOn = [
      sh0[0] + shVx * tSh - spineB[0] * 0.06 * kB,
      sh0[1] + shVy * tSh - spineB[1] * 0.06 * kB,
      sh0[2] + shVz * tSh - spineB[2] * 0.06 * kB,
    ];
    const nFlatH = nB[0] * nB[0] + nB[1] * nB[1] > 1e-8 ? unit3(nB[0], nB[1], 0) : nB;
    const cornerSign = headOn > 0.25 ? sideA : fwdAlongT >= 0 ? 1 : -1;
    const sA = 0.18 * headOn;
    const cA = Math.sqrt(Math.max(0.01, 1 - sA * sA));
    const padDir = unit([
      nFlatH[0] * cA + tB[0] * cornerSign * sA,
      nFlatH[1] * cA + tB[1] * cornerSign * sA,
      nFlatH[2] * cA + tB[2] * cornerSign * sA,
    ]);
    const rOut = THICK.shoulders * bB.d * kB + rShPad;
    if (work) {
      worked = smooth(0.4, 0.8, headOn);
      shOn[0] += tB[0] * cornerSign * work[2] * kA * worked;
      shOn[1] += tB[1] * cornerSign * work[2] * kA * worked;
      shOn[2] -= work[1] * kA * worked;
    }
    pt = [shOn[0] + padDir[0] * rOut, shOn[1] + padDir[1] * rOut, clamp(shOn[2] + padDir[2] * rOut, minZ, maxZ)];
    pt = pushOutCaps(pt, rSurf, capsB, padDir, rShPad, rHelmPad);
  } else {
    const bSide = ((B.J.chest[0] - A.J.chest[0]) * rightA[0] + (B.J.chest[1] - A.J.chest[1]) * rightA[1]) * sideA;
    const farReach = isInside ? smooth(-0.20 * kA, -0.50 * kA, bSide) : 0;
    const nearSign = (shA[0] - B.J.chest[0]) * tB[0] + (shA[1] - B.J.chest[1]) * tB[1] >= 0 ? 1 : -1;
    const stdLat = (sideA * baseLat * headOn + (1 - headOn) * fwdAlongT * 0.3) * shHalfB;
    const nearLat = nearSign * 0.72 * shHalfB;
    worked = work ? (1 - smooth(-0.05 * kA, -0.25 * kA, bSide)) * smooth(0.3, 0.7, headOn) : 0;
    const lat = stdLat + (nearLat - stdLat) * farReach + (work ? sideA * work[2] * kA * worked : 0);
    const dz = (isInside ? (role === "runBlock" ? -0.19 : -0.17 - 0.04 * farReach) : -0.12) * kB - (work ? work[1] * kA * worked : 0);
    const outDepth = trunkSurf * (1 - 0.16 * farReach);
    const outDir = isInside ? nLowB : nB;
    const tZ = isInside ? Math.min(0, tB[2] * lat) : tB[2] * lat;
    pt = [
      B.J.chest[0] + spineB[0] * dz + tB[0] * lat + outDir[0] * outDepth,
      B.J.chest[1] + spineB[1] * dz + tB[1] * lat + outDir[1] * outDepth,
      clamp(B.J.chest[2] + spineB[2] * dz + tZ + outDir[2] * outDepth, minZ, maxZ),
    ];
    const pref = farReach > 0.05
      ? unit3(nLowB[0] + tB[0] * nearSign * 0.35 * farReach, nLowB[1] + tB[1] * nearSign * 0.35 * farReach, Math.min(0, nLowB[2]))
      : pushDir;
    pt = pushOutCaps(pt, rSurf, capsB, pref, rShPad, rHelmPad, capMaxZ);
  }
  const outSign = headOn > 0.25 ? sideA : fwdAlongT >= 0 ? 1 : -1;
  if (targetArmCaps) {
    const armPenNow = pointCapPen(pt, rSurf, targetArmCaps);
    const slide = Math.min(0.11 * kB, Math.max(0, armPenNow + 0.022 * kB) * 1.08);
    if (slide > 0) {
      pt = [
        pt[0] + tB[0] * outSign * slide * 0.5 + spineB[0] * slide * 0.72,
        pt[1] + tB[1] * outSign * slide * 0.5 + spineB[1] * slide * 0.72,
        pt[2] + tB[2] * outSign * slide * 0.5 + spineB[2] * slide * 0.72,
      ];
      pt = seatOnShoulderPad(pt, sh0, sh1, padLim, minZ, maxZ, rSurf, capsB, nB, rShPad, rHelmPad);
    }
  }
  const poleOut = (work ? work[3] * worked : 0) + (isInside ? 0.24 : isSack ? 0.42 : 0.22 * headOn + 0.12 * (1 - headOn));
  const poleDown = isInside ? 0.95 : isSack ? 0.82 : 0.94 + 0.04 * (1 - headOn);
  const poleBack = isInside ? 0.35 : isSack ? 0.35 : 0.34;
  const poleAway = isInside || isSack ? 0 : 0.14 * (1 - headOn);
  let pole = unit([
    rightA[0] * sideA * poleOut - spineA[0] * poleDown - fwdFlatA[0] * poleBack + nB[0] * poleAway,
    rightA[1] * sideA * poleOut - spineA[1] * poleDown - fwdFlatA[1] * poleBack + nB[1] * poleAway,
    rightA[2] * sideA * poleOut - spineA[2] * poleDown - fwdFlatA[2] * poleBack + nB[2] * poleAway,
  ]);
  const minD = Math.max(0.28 * armLen, Math.abs(l1 - l2) + 0.03);
  const maxD = HAND_REACH * armLen;
  if (!isSack) {
    const rel0 = clampRelLen([pt[0] - shA[0], pt[1] - shA[1], pt[2] - shA[2]], minD, maxD, pole);
    const h0 = [shA[0] + rel0[0], shA[1] + rel0[1], shA[2] + rel0[2]];
    const u0 = unit(rel0);
    let { elbow } = solveArmWithN(shA, h0, l1, l2, orthoDir(pole, u0, null));
    const tc = capsB[0], sc = capsB[1];
    let trPen = tc[2] + rFore - Math.sqrt(nearSegsSq(elbow, h0, tc[0], tc[1], 0, 0));
    let shPen = sc[2] + rFore - Math.sqrt(nearSegsSq(elbow, h0, sc[0], sc[1], 0, 0));
    let bodyPen = Math.max(trPen, shPen);
    let foreArmPen = -9;
    if (targetArmCaps) {
      for (let i = 0; i < targetArmCaps.length; i++) {
        const cap = targetArmCaps[i];
        if (apartSegs(elbow, h0, cap[0], cap[1], 0, 0, cap[2] + rFore + 0.03)) continue;
          const pF = cap[2] + rFore - Math.sqrt(nearSegsSq(elbow, h0, cap[0], cap[1], 0, 0));
        if (pF > foreArmPen) foreArmPen = pF;
      }
    }
    let p0 = null;
    if (bodyPen > -0.01 || foreArmPen > -0.01) {
      p0 = clearPole(
        shA,
        h0,
        l1,
        l2,
        pole,
        capsB,
        rUp,
        rFore,
        targetArmCaps,
        isInside ? null : spineA,
        isInside ? null : rightA,
        sideA,
        kA
      );
      elbow = solveArmWithN(shA, h0, l1, l2, orthoDir(p0, u0, null)).elbow;
      trPen = tc[2] + rFore - Math.sqrt(nearSegsSq(elbow, h0, tc[0], tc[1], 0, 0));
      shPen = sc[2] + rFore - Math.sqrt(nearSegsSq(elbow, h0, sc[0], sc[1], 0, 0));
      bodyPen = Math.max(trPen, shPen);
      if (targetArmCaps) {
        foreArmPen = -9;
        for (let i = 0; i < targetArmCaps.length; i++) {
          const cap = targetArmCaps[i];
          if (apartSegs(elbow, h0, cap[0], cap[1], 0, 0, cap[2] + rFore + 0.03)) continue;
          const pF = cap[2] + rFore - Math.sqrt(nearSegsSq(elbow, h0, cap[0], cap[1], 0, 0));
          if (pF > foreArmPen) foreArmPen = pF;
        }
      }
    }
    const nudge = Math.min((isInside ? 0.12 : 0.08) * kA, Math.max(0, bodyPen + 0.02 * kA) * 1.12);
    if (nudge > 0) {
      if (isInside) {
        pt = [
          pt[0] + nLowB[0] * nudge * 0.85 - spineB[0] * nudge * 0.55,
          pt[1] + nLowB[1] * nudge * 0.85 - spineB[1] * nudge * 0.55,
          clamp(pt[2] + nLowB[2] * nudge * 0.85 - spineB[2] * nudge * 0.55, minZ, maxZ),
        ];
        pt = pushOutCaps(pt, rSurf, capsB, nLowB, rShPad, rHelmPad, capMaxZ);
      } else {
        pt = [
          pt[0] + nB[0] * nudge * 0.5 + spineB[0] * nudge * 0.45 + tB[0] * outSign * nudge * 0.72,
          pt[1] + nB[1] * nudge * 0.5 + spineB[1] * nudge * 0.45 + tB[1] * outSign * nudge * 0.72,
          pt[2] + nB[2] * nudge * 0.5 + spineB[2] * nudge * 0.45 + tB[2] * outSign * nudge * 0.72,
        ];
        pt = seatOnShoulderPad(pt, sh0, sh1, padLim, minZ, maxZ, rSurf, capsB, nB, rShPad, rHelmPad);
      }
    }
    let slide2 = 0;
    if (targetArmCaps) {
      slide2 = Math.min(0.11 * kB, Math.max(0, foreArmPen + 0.022 * kB) * 1.1);
      if (slide2 > 0) {
        pt = [
          pt[0] + tB[0] * outSign * slide2 * 0.55 + spineB[0] * slide2 * 0.68,
          pt[1] + tB[1] * outSign * slide2 * 0.55 + spineB[1] * slide2 * 0.68,
          pt[2] + tB[2] * outSign * slide2 * 0.55 + spineB[2] * slide2 * 0.68,
        ];
        pt = seatOnShoulderPad(pt, sh0, sh1, padLim, minZ, maxZ, rSurf, capsB, nB, rShPad, rHelmPad);
      }
    }
  }
  const dvx = pt[0] - shA[0], dvy = pt[1] - shA[1], dvz = pt[2] - shA[2];
  const dGoal = Math.sqrt(dvx * dvx + dvy * dvy + dvz * dvz);
  const dXY = Math.sqrt(dvx * dvx + dvy * dvy);
  const fwdDot = dGoal > 1e-4 ? (dvx * fwdFlatA[0] + dvy * fwdFlatA[1]) / Math.max(1e-4, dXY) : 1;
  const sideOff = (dvx * rightA[0] + dvy * rightA[1] + dvz * rightA[2]) * sideA;
  // Keep a near arm fighting on the opponent even when turning the corner;
  // on an outside reach keep a blocker's far arm reaching onto the near pad
  // or ribs and tuck cleanly below the shoulder line when out of range.
  const wReach = 1 - smooth(armLen * 1.35, armLen * 1.8, dGoal);
  const wBack = sideOff >= -0.15 * kA ? smooth(-0.75, -0.35, fwdDot) : smooth(-0.15, 0.2, fwdDot);
  const wCross = isInside ? smooth(-0.68 * kA, -0.40 * kA, sideOff) : smooth(-0.48 * kA, -0.24 * kA, sideOff);
  const wOn = wReach * wBack * wCross;
  // Coming off the man to strike again, back toward his own shoulder. An
  // arm at full stretch, or reaching round, stays on him.
  if (worked > 0 && work[0] > 1e-4 && dGoal > 1e-4) {
    const from = isInside ? 1 : 0.75;
    const near = worked * (1 - smooth(from * maxD, (from + 0.2) * maxD, dGoal));
    const reachD = Math.min(dGoal, maxD);
    const pull = Math.min(work[0] * kA * near, Math.max(0, reachD - 0.45 * armLen));
    const q = (dGoal - (dGoal - reachD) * smooth(0, 0.03 * kA, pull) - pull) / dGoal, lat2 = isInside ? 0 : pull * 0.3;
    pt = [shA[0] + dvx * q + rightA[0] * sideA * lat2, shA[1] + dvy * q + rightA[1] * sideA * lat2, shA[2] + dvz * q];
  }
  if (wOn < 0.999) {
    const gPt = isInside
      ? [
          A.J.chest[0] + (fwdFlatA[0] * 0.28 + rightA[0] * sideA * 0.1 - nFlatB[0] * 0.14 - spineA[0] * 0.24) * kA,
          A.J.chest[1] + (fwdFlatA[1] * 0.28 + rightA[1] * sideA * 0.1 - nFlatB[1] * 0.14 - spineA[1] * 0.24) * kA,
          Math.min(maxZ, A.J.chest[2] + (fwdFlatA[2] * 0.28 + rightA[2] * sideA * 0.1 - spineA[2] * 0.24) * kA),
        ]
      : [
          A.J.chest[0] + (fwdFlatA[0] * 0.16 - nB[0] * 0.3 - spineA[0] * 0.16) * kA,
          A.J.chest[1] + (fwdFlatA[1] * 0.16 - nB[1] * 0.3 - spineA[1] * 0.16) * kA,
          A.J.chest[2] + (fwdFlatA[2] * 0.16 - nB[2] * 0.3 - spineA[2] * 0.16) * kA,
        ];
    let guard = pushOutCaps(gPt, rSurf, capsB, pushDir, rShPad, rHelmPad, capMaxZ);
    OWN_TRUNK[0][0] = A.J.pelvis; OWN_TRUNK[0][1] = A.J.chest; OWN_TRUNK[0][2] = THICK.trunk * bA.d * kA;
    if (pointCapPen(guard, rSurf, OWN_TRUNK) > 0) {
      guard = pushOutCaps(pushOutCaps(guard, rSurf, OWN_TRUNK, fwdFlatA, -1, -1, capMaxZ), rSurf, capsB, pushDir, rShPad, rHelmPad, capMaxZ);
    }
    pt = [guard[0] + (pt[0] - guard[0]) * wOn, guard[1] + (pt[1] - guard[1]) * wOn, guard[2] + (pt[2] - guard[2]) * wOn];
    if (wOn > 0.001) pt = pushOutCaps(pt, rSurf, capsB, pushDir, rShPad, rHelmPad, capMaxZ);
    if (!isInside) {
      const tuckPole = unit([
        rightA[0] * sideA * 0.16 - spineA[0] * 0.94 - fwdFlatA[0] * 0.34,
        rightA[1] * sideA * 0.16 - spineA[1] * 0.94 - fwdFlatA[1] * 0.34,
        rightA[2] * sideA * 0.16 - spineA[2] * 0.94 - fwdFlatA[2] * 0.34,
      ]);
      const t = 1 - wOn;
      pole = unit([
        pole[0] + (tuckPole[0] - pole[0]) * t,
        pole[1] + (tuckPole[1] - pole[1]) * t,
        pole[2] + (tuckPole[2] - pole[2]) * t,
      ]);
    }
  } else if (isInside && sideOff < -0.25 * kA) {
    OWN_TRUNK[0][0] = A.J.pelvis; OWN_TRUNK[0][1] = A.J.chest; OWN_TRUNK[0][2] = THICK.trunk * bA.d * kA;
    if (pointCapPen(pt, rSurf, OWN_TRUNK) > 0) {
      pt = pushOutCaps(pushOutCaps(pt, rSurf, OWN_TRUNK, fwdFlatA, -1, -1, capMaxZ), rSurf, capsB, pushDir, rShPad, rHelmPad, capMaxZ);
    }
  }
  return { pt, pole, maxZ: capMaxZ };
}

// A camera in a player's eyes. Bodies are drawn where the simulation's
// points are, and two men who meet are nearer than a face is to anything:
// the man who sacks him arrives helmet first, and a tick later the picture
// is the inside of that helmet, or of his own guard's leg as he goes down
// at the guard's feet. So nobody else's body is let on to the lens: a man
// whose helmet, trunk, arm or leg would be within `room` yards of it is
// drawn further off, straight away from the camera's player, by as little
// as takes all of him clear (the tackler is low, round the hips, a moment
// later, and comes back in). He comes back no faster than `back` yards a
// second.
//
// The lens is not quite where his eye is drawn: a game eases its camera's
// height, so through a fall it trails above his eye. What is kept clear is
// the whole of where his eye has been for the last `trails` seconds, at
// where it is now over the ground.
//
// Where a modeled player's helmet is, from the joints he is given, in his
// own height: [forward, up] of the middle of his head, and how far the
// helmet reaches from its own middle (its mask stands a quarter of its
// radius off the front of it). (The model's own neck puts it a little off
// this: that is in the room.)
const HELMET_AT = [0.038, 0.017];
const HELMET_R = 0.149 * 1.25;
// How thick each part of a man is, about the line through it (yards, for a
// quarterback's build).
const THICK = { trunk: 0.15, shoulders: 0.13, hips: 0.14, neck: 0.08, upperArm: 0.06, foreArm: 0.055, thigh: 0.095, shin: 0.065, foot: 0.05 };
// reach: how near the camera's player a man has to be to be looked at;
// step, most: how finely, and how far off, the least he has to go is
// looked for (yards). under, turns: a man being moved goes on the way he
// is being moved, which comes round to straight away from the lens at
// `turns` radians a second, and not at all while his hips are within
// `under` yards of the eye over the ground. (Straight away is from the eye
// to his hips. A tackler round the legs of the camera's player has his
// hips all but under that eye, and the bearing swung most of a quarter
// turn in a frame: moved along it, he was thrown half a yard across the
// picture.)
const LENS = { room: 0.14, trails: 0.3, reach: 3, back: 4, step: 0.04, most: 1.6, under: 0.25, turns: 6 };

// The squared distance from a point `p` to the segment a-b, moved by (ox, oy).
function nearSegSq(p, a, b, ox, oy) {
  const ax = a[0] + ox;
  const ay = a[1] + oy;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const len = dx * dx + dy * dy + dz * dz;
  const t = len > 1e-9 ? clamp(((p[0] - ax) * dx + (p[1] - ay) * dy + (p[2] - a[2]) * dz) / len, 0, 1) : 0;
  const rx = ax + dx * t - p[0];
  const ry = ay + dy * t - p[1];
  const rz = a[2] + dz * t - p[2];
  return rx * rx + ry * ry + rz * rz;
}
// The squared distance between segments p1-q1 and p2-q2 moved by (ox, oy).
function nearSegsSq(p1, q1, p2, q2, ox, oy) {
  const d1x = q1[0] - p1[0], d1y = q1[1] - p1[1], d1z = q1[2] - p1[2];
  const d2x = q2[0] - p2[0], d2y = q2[1] - p2[1], d2z = q2[2] - p2[2];
  const rx = p1[0] - p2[0] - ox, ry = p1[1] - p2[1] - oy, rz = p1[2] - p2[2];
  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  if (a < 1e-9) return nearSegSq(p1, p2, q2, ox, oy);
  const c = d1x * rx + d1y * ry + d1z * rz;
  let s = 0;
  let t = 0;
  if (e < 1e-9) s = clamp(-c / a, 0, 1);
  else {
    const f = d2x * rx + d2y * ry + d2z * rz;
    const b = d1x * d2x + d1y * d2y + d1z * d2z;
    const den = a * e - b * b;
    s = den > 1e-9 ? clamp((b * f - c * e) / den, 0, 1) : 0;
    t = (b * s + f) / e;
    if (t < 0) {
      t = 0;
      s = clamp(-c / a, 0, 1);
    } else if (t > 1) {
      t = 1;
      s = clamp((b - c) / a, 0, 1);
    }
  }
  const ex = rx + d1x * s - d2x * t;
  const ey = ry + d1y * s - d2y * t;
  const ez = rz + d1z * s - d2z * t;
  return ex * ex + ey * ey + ez * ez;
}

// One of these for each picture.
export function createEyeGuard() {
  // His eye's height lately: [when, how high].
  const lately = [];
  let who = null;
  let at = null;
  const lo = [0, 0, 0];
  const hi = [0, 0, 0];
  const parts = [];
  // How far each man was moved on the last frame, and which way: [x, y].
  const was = new Map();
  // How near the nearest other man's hips were to his eyes, over the
  // ground, on the last frame.
  let nearest = 0;
  // A man's parts as lines with a thickness: [from, to, how thick].
  function partsOf(it) {
    const J = it.J;
    const k = J.k;
    const b = it.build || buildOf(it.p, it.uni);
    const mid = [0, 1, 2].map((i) => J.head[i] + (J.headFwd[i] * HELMET_AT[0] + J.headUp[i] * HELMET_AT[1]) * k);
    parts.length = 0;
    parts.push([mid, mid, HELMET_R * k], [J.pelvis, J.chest, THICK.trunk * b.d * k], [J.arms[0].sh, J.arms[1].sh, THICK.shoulders * b.d * k], [J.legs[0].hip, J.legs[1].hip, THICK.hips * b.d * k], [J.chest, J.head, THICK.neck * k]);
    for (const A of J.arms) parts.push([A.sh, A.elbow, THICK.upperArm * b.limb * k], [A.elbow, A.hand, THICK.foreArm * b.limb * k]);
    for (const L of J.legs) parts.push([L.hip, L.knee, THICK.thigh * b.limb * k], [L.knee, L.ankle, THICK.shin * b.limb * k], [L.ankle, L.toe, THICK.foot * b.limb * k]);
    return parts;
  }
  // Whether he is on to the lens, moved (ox, oy): over 0, some part of him
  // is.
  function on(body, ox, oy) {
    for (let i = 0; i < body.length; i++) {
      const part = body[i], from = part[0], to = part[1], thick = part[2];
      if (!apartSegs(lo, hi, from, to, ox, oy, thick + LENS.room) && thick + LENS.room - Math.sqrt(nearSegsSq(lo, hi, from, to, ox, oy)) > 0) return 1;
    }
    return 0;
  }
  return {
    // list: the frame's players with their joints ({ p, x, y, J }); eyes:
    // the id of the player the camera sits in, and eye: where his eye is
    // drawn ([x, y, z], as the picture reports it); now: seconds. The men
    // in the way are moved: their joints, and x and y. Returns how many
    // (they are to be drawn again).
    clear(list, eyes, now, eye, cut = false) {
      const me = eyes === undefined || eyes === null || !eye ? null : list.find((it) => it.p.id === eyes);
      if (!me) {
        who = null;
        was.clear();
        nearest = 0;
        return 0;
      }
      nearest = Infinity;
      if (cut || who !== eyes || at === null || Math.abs(now - at) > LENS.trails) {
        lately.length = 0;
        was.clear();
      }
      const dt = at === null ? 0 : Math.max(0, now - at);
      who = eyes;
      at = now;
      lately.push([now, eye[2]]);
      while (lately.length > 1 && now - lately[0][0] > LENS.trails) lately.shift();
      [lo[0], lo[1], lo[2]] = eye;
      [hi[0], hi[1], hi[2]] = eye;
      for (const [, z] of lately) {
        lo[2] = Math.min(lo[2], z);
        hi[2] = Math.max(hi[2], z);
      }
      let moved = 0;
      for (const it of list) {
        if (it === me || !it.J) continue;
        // Straight away from the lens, over the ground: from where his
        // eye is to where the man's hips are. (Not from where each is put
        // to where the other is: a man lying on his back has his eyes a
        // yard from there, one who slid three, and a man on his feet again
        // after going down is put a step from where he was in one frame,
        // with no part of him moving.)
        settleNear(it.J, eye[0], eye[1], was.has(it.p.id) ? Infinity : LENS.reach + 1);
        const dx = it.J.pelvis[0] - eye[0], dy = it.J.pelvis[1] - eye[1];
        const far = hypot2(dx, dy);
        nearest = Math.min(nearest, far);
        const had = was.get(it.p.id);
        const before = had ? hypot2(had[0], had[1]) : 0;
        if (far > LENS.reach && !before) continue;
        let [ax, ay] = far > 1e-3 ? [dx / far, dy / far] : [0, 1];
        // (A man already being moved: the way he is being moved, coming
        // round to that.)
        if (before > 1e-3) {
          const way = Math.atan2(had[1], had[0]);
          const most = far > LENS.under ? LENS.turns * dt : 0;
          const to = way + clamp(angleDiff(Math.atan2(ay, ax), way), -most, most);
          ax = Math.cos(to); ay = Math.sin(to);
        }
        const body = partsOf(it);
        // The least he has to go that way to be clear of it. He comes
        // back no sooner than a man steps, and never across the lens: the
        // least is looked for from as far back as he may come this frame.
        let s = Math.max(0, before - LENS.back * dt);
        if (on(body, ax * s, ay * s) > 0) {
          let a = s;
          let b = s + LENS.step;
          while (b < s + LENS.most && on(body, ax * b, ay * b) > 0) [a, b] = [b, b + LENS.step];
          for (let i = 0; i < 6; i++) {
            const mid = (a + b) / 2;
            if (on(body, ax * mid, ay * mid) > 0) a = mid;
            else b = mid;
          }
          s = b;
        }
        if (s <= 0) {
          was.delete(it.p.id);
          continue;
        }
        const ox = ax * s;
        const oy = ay * s;
        if (had) [had[0], had[1]] = [ox, oy];
        else was.set(it.p.id, [ox, oy]);
        moved++;
        it.x += ox;
        it.y += oy;
        const Jo = it.J;
        for (const pt of [Jo.pelvis, Jo.chest, Jo.neck, Jo.head]) {
          pt[0] += ox;
          pt[1] += oy;
        }
        for (const L of Jo.legs)
          for (const pt of [L.hip, L.knee, L.ankle, L.toe]) {
            pt[0] += ox;
            pt[1] += oy;
          }
        for (const A of Jo.arms)
          for (const pt of [A.sh, A.elbow, A.hand]) {
            pt[0] += ox;
            pt[1] += oy;
          }
      }
      return moved;
    },
    // Nobody is near the player the camera sits in: no other man's hips
    // within SLOW_RISE.room yards of his eyes on the last frame. (He gets
    // up then.)
    alone: () => who !== null && nearest > SLOW_RISE.room,
  };
}
