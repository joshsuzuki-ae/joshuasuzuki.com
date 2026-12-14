import { DIM, solve, buildOf, hashId, basePose } from "./rig.js";
import { releaseLag, overShoulder, glideAhead, PIVOTS, POCKET_HIPS, FALL, FALL_BACK, upTimes, tacklePlan, tackleCarry } from "./motion.js";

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
const UPPER = [CHEST, NECK, HEAD, HEAD_TOP, HEAD_FRONT, 14, 15, 16, 17, 18, 19, 20, 21];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

export async function loadClips(url) {
  const t0 = performance.now();
  const res = await fetch(url);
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
  if (d > 0.9995) return unit([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]);
  if (d < -0.9995) {
    let ax = cross(a, fb);
    if (Math.hypot(ax[0], ax[1], ax[2]) < 1e-4) ax = cross(a, [1, 0, 0]);
    ax = unit(ax);
    const ang = Math.PI * k;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const t = cross(ax, a);
    return unit([a[0] * c + t[0] * s, a[1] * c + t[1] * s, a[2] * c + t[2] * s]);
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
    const [cy, sy, cp, sp] = [Math.cos(dy), Math.sin(dy), Math.cos(dp), Math.sin(dp)];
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
        const l = Math.hypot(df, dr, dz) || 1e-6;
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
  for (const i of UPPER) {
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
  for (const sh of [L_SH, R_SH])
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
  const [cf, sf, cr, sr, ct, st] = [Math.cos(fwd), Math.sin(fwd), Math.cos(right), Math.sin(right), Math.cos(turn), Math.sin(turn)];
  const [f0, r0, z0] = [P[PELVIS * 3], P[PELVIS * 3 + 1], P[PELVIS * 3 + 2]];
  for (const i of UPPER) {
    let f = P[i * 3] - f0;
    let r = P[i * 3 + 1] - r0;
    let z = P[i * 3 + 2] - z0;
    [f, r] = [f * ct + r * st, -f * st + r * ct];
    [f, z] = [f * cf + z * sf, -f * sf + z * cf];
    [r, z] = [r * cr + z * sr, -r * sr + z * cr];
    [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]] = [f0 + f, r0 + r, z0 + z];
  }
  return P;
}
// A shoulder goes up with an arm that is up: by SHRUG (of his size) with
// his hand `SHRUGS[1]` above it, not at all with it `SHRUGS[0]` above.
const SHRUG = 0.045;
const SHRUGS = [0.1, 0.5];
function shrug(P) {
  for (const sh of [L_SH, R_SH]) {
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
  for (const [hip, ...rest] of LEGS) for (const i of rest) P[i * 3 + axis] = P[hip * 3 + axis] + (P[i * 3 + axis] - P[hip * 3 + axis]) * k;
  return P;
}

const ORIGIN = { x: 0, y: 0, facing: 0 };

// A pose from motion.js as the same 22 points.
function fromPose(pose, build, out) {
  const face = pose.face;
  pose.face = 0;
  const J = solve(pose, ORIGIN, { ...build, h: 1 }, 1);
  pose.face = face;
  const put = (i, p) => {
    out[i * 3] = p[0];
    out[i * 3 + 1] = -p[1];
    out[i * 3 + 2] = p[2];
  };
  put(PELVIS, J.pelvis);
  put(CHEST, J.chest);
  put(NECK, J.neck);
  put(HEAD, J.head);
  put(HEAD_TOP, [J.head[0] + J.headUp[0] * 0.15, J.head[1] + J.headUp[1] * 0.15, J.head[2] + J.headUp[2] * 0.15]);
  put(HEAD_FRONT, [J.head[0] + J.headFwd[0] * 0.1, J.head[1] + J.headFwd[1] * 0.1, J.head[2] + J.headFwd[2] * 0.1]);
  for (let s = 0; s < 2; s++) {
    const L = J.legs[s];
    const b = s ? R_HIP : L_HIP;
    put(b, L.hip);
    put(b + 1, L.knee);
    put(b + 2, L.ankle);
    put(b + 3, L.toe);
    const A = J.arms[s];
    const a = s ? R_SH : L_SH;
    put(a, A.sh);
    put(a + 1, A.elbow);
    put(a + 2, A.hand);
    put(a + 3, [A.hand[0] + (A.hand[0] - A.elbow[0]) * 0.3, A.hand[1] + (A.hand[1] - A.elbow[1]) * 0.3, A.hand[2] + (A.hand[2] - A.elbow[2]) * 0.3]);
  }
  return out;
}

const unit = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const along = (a, d, l) => [a[0] + d[0] * l, a[1] + d[1] * l, a[2] + d[2] * l];
// `v` with what lies along unit `n` taken out.
const square = (v, n) => {
  const d = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
  return unit([v[0] - n[0] * d, v[1] - n[1] * d, v[2] - n[2] * d]);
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
    const flat = Math.hypot(f[0], f[1]);
    if (flat > 0.3) [aim.yaw, aim.tip] = [Math.atan2(f[1], f[0]), Math.atan2(f[2], flat)];
    else {
      // (His face to the sky: the way his body faces, a quarter turn from
      // the line of his shoulders and hips.)
      const [rx, ry] = [J.right[0] + J.hipRight[0], J.right[1] + J.hipRight[1]];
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
  const [cy, sy, ct, st] = [Math.cos(aim.yaw), Math.sin(aim.yaw), Math.cos(tip), Math.sin(tip)];
  // (Over the first tenth of a second, from exactly how it was.)
  const was = 1 - smooth(0, 0.1, since);
  const fwd = unit([cy * ct * (1 - was) + aim.from[0] * was, sy * ct * (1 - was) + aim.from[1] * was, st * (1 - was) + aim.from[2] * was]);
  const up = unit([-st * cy * (1 - was) + aim.up[0] * was, -st * sy * (1 - was) + aim.up[1] * was, ct * (1 - was) + aim.up[2] * was]);
  const d = up[0] * fwd[0] + up[1] * fwd[1] + up[2] * fwd[2];
  J.headUp = unit([up[0] - fwd[0] * d, up[1] - fwd[1] * d, up[2] - fwd[2] * d]);
  J.headFwd = fwd;
  J.head = along(J.neck, J.headUp, DIM.head * k);
  return J;
}

export function place(P, x, y, face, k, build) {
  const cf = Math.cos(face);
  const sf = Math.sin(face);
  const W = (i) => [x + (P[i * 3] * cf + P[i * 3 + 1] * sf) * k, y + (P[i * 3] * sf - P[i * 3 + 1] * cf) * k, P[i * 3 + 2] * k];
  const pelvis = W(PELVIS);
  const T = unit(sub(W(CHEST), pelvis));
  const hipRight = unit(sub(W(R_HIP), W(L_HIP)));
  const right = square(sub(W(R_SH), W(L_SH)), T);
  const chest = along(pelvis, T, DIM.torso * k);
  const neck = along(chest, T, DIM.neck * k);
  const headUp = unit(sub(W(HEAD_TOP), W(HEAD)));
  const head = along(neck, headUp, DIM.head * k);
  const headFwd = square(sub(W(HEAD_FRONT), W(HEAD)), headUp);
  const J = { pelvis, chest, neck, head, headUp, headFwd, spine: T, right, hipRight, legs: [], arms: [], k };
  const hipW = DIM.hipHalf * (0.9 + build.w * 0.1) * k;
  const shW = DIM.shHalf * build.w * k;
  let low = Infinity;
  let was = Infinity;
  for (let s = 0; s < 2; s++) {
    const side = s ? 1 : -1;
    const b = s ? R_HIP : L_HIP;
    const hip = [pelvis[0] + hipRight[0] * side * hipW, pelvis[1] + hipRight[1] * side * hipW, pelvis[2] - 0.02 * k];
    const knee = along(hip, unit(sub(W(b + 1), W(b))), DIM.thigh * k);
    const ankle = along(knee, unit(sub(W(b + 2), W(b + 1))), DIM.shin * k);
    const toe = along(ankle, unit(sub(W(b + 3), W(b + 2))), 0.16 * k);
    J.legs.push({ hip, knee, ankle, toe });
    low = Math.min(low, ankle[2]);
    was = Math.min(was, P[(b + 2) * 3 + 2] * k);
    const a = s ? R_SH : L_SH;
    const sh = [chest[0] + right[0] * side * shW - T[0] * 0.03 * k, chest[1] + right[1] * side * shW - T[1] * 0.03 * k, chest[2] + right[2] * side * shW - T[2] * 0.03 * k];
    const elbow = along(sh, unit(sub(W(a + 1), W(a))), DIM.upperArm * k);
    const hand = along(elbow, unit(sub(W(a + 2), W(a + 1))), DIM.foreArm * k);
    J.arms.push({ sh, elbow, hand });
  }
  const dz = Math.max(was, 0.05 * k) - low;
  for (const p of [pelvis, chest, neck, head]) p[2] += dz;
  for (const L of J.legs) for (const p of [L.hip, L.knee, L.ankle, L.toe]) p[2] = Math.max(0.03 * k, p[2] + dz);
  for (const A of J.arms) for (const p of [A.sh, A.elbow, A.hand]) p[2] = Math.max(0.03 * k, p[2] + dz);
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
  const ab = sub(b, a);
  const far = Math.hypot(ab[0], ab[1], ab[2]) || 1e-6;
  const d = clamp(far, Math.abs(l1 - l2) + 1e-4, l1 + l2 - 1e-4);
  const u = [ab[0] / far, ab[1] / far, ab[2] / far];
  const on = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const out = Math.sqrt(Math.max(0, l1 * l1 - on * on));
  const am = sub(m, a);
  const dot = am[0] * u[0] + am[1] * u[1] + am[2] * u[2];
  let n = [am[0] - u[0] * dot, am[1] - u[1] * dot, am[2] - u[2] * dot];
  // (A limb that was straight bends the way a knee or an elbow does not
  // matter much: it is nearly straight still.)
  if (Math.hypot(n[0], n[1], n[2]) < 1e-5) n = Math.abs(u[2]) < 0.9 ? cross(u, [0, 0, 1]) : [1, 0, 0];
  n = unit(n);
  return [[a[0] + u[0] * on + n[0] * out, a[1] + u[1] * on + n[1] * out, a[2] + u[2] * on + n[2] * out], along(a, u, d)];
}
// J's hands and feet held to FASTEST since they were at `was` ([left hand,
// right hand, left ankle, right ankle], each from where he stands), `dt`
// seconds ago (his feet only, while he is `throwing`). Returns where they
// are now, to keep for the next frame.
function heldTo(J, was, x, y, dt, throwing) {
  const k = J.k;
  const ends = [];
  for (let i = 0; i < 4; i++) {
    const arm = i < 2;
    const limb = arm ? J.arms[i] : J.legs[i - 2];
    const end = arm ? limb.hand : limb.ankle;
    const at = [end[0] - x, end[1] - y, end[2]];
    const w = was && was[i];
    const most = (arm ? FASTEST.hand : FASTEST.foot) * dt * k;
    const far = w && !(arm && throwing) ? Math.hypot(at[0] - w[0], at[1] - w[1], at[2] - w[2]) : 0;
    if (far > most && dt > 0) {
      const f = most / far;
      const to = [x + w[0] + (at[0] - w[0]) * f, y + w[1] + (at[1] - w[1]) * f, Math.max(0.03 * k, w[2] + (at[2] - w[2]) * f)];
      const [mid, got] = arm ? jointed(limb.sh, to, limb.elbow, DIM.upperArm * k, DIM.foreArm * k) : jointed(limb.hip, to, limb.knee, DIM.thigh * k, DIM.shin * k);
      if (arm) [limb.elbow, limb.hand] = [mid, got];
      else {
        limb.toe = [limb.toe[0] + got[0] - end[0], limb.toe[1] + got[1] - end[1], Math.max(0.03 * k, limb.toe[2] + got[2] - end[2])];
        [limb.knee, limb.ankle] = [mid, got];
      }
      [at[0], at[1], at[2]] = [got[0] - x, got[1] - y, got[2]];
    }
    ends.push(at);
  }
  return ends;
}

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
function stepsRound(J, r, on, dt, k, jump, goes, { turns = false, look = 0, glide = null, strides = false } = {}) {
  // (From the frame he sets: his feet are where they are. Not in protection
  // (strides: out in front of a screen, or run-blocking), his stride has
  // his legs once he goes faster than a man steps, and at once.)
  const most = strides ? 1 - smooth(PIVOT.strides[0], PIVOT.strides[1], r.sp) : 1;
  const holds = on ? most : 0;
  if (jump || (holds < 0.02 && !r.feet)) {
    r.feet = null;
    return;
  }
  const want = J.legs.map((L) => [L.ankle[0], L.ankle[1], L.toe[0] - L.ankle[0], L.toe[1] - L.ankle[1]]);
  const [h0, h1] = [J.legs[0].hip, J.legs[1].hip];
  const hips = [(h0[0] + h1[0]) / 2, (h0[1] + h1[1]) / 2];
  const a = Math.atan2(h1[1] - h0[1], h1[0] - h0[0]);
  const [ca, sa] = [Math.cos(a), Math.sin(a)];
  const from = (w) => [(w[0] - hips[0]) * ca + (w[1] - hips[1]) * sa, -(w[0] - hips[0]) * sa + (w[1] - hips[1]) * ca];
  if (!r.feet) r.feet = { hold: holds, hips, a, moves: [0, 0, 0], at: want.map((w) => ({ x: w[0], y: w[1], tx: w[2], ty: w[3], t: -1, from: [0, 0, 0, 0], was: [] })) };
  const F = r.feet;
  F.hold = Math.min(most, F.hold + (holds - F.hold) * (1 - Math.exp(-dt * PIVOT.eases)));
  if (holds < 0.02 && F.hold < 0.02) {
    r.feet = null;
    return;
  }
  if (dt > 0) {
    const now = [(hips[0] - F.hips[0]) / dt, (hips[1] - F.hips[1]) / dt, angleDiff(a, F.a) / dt];
    for (let n = 0; n < 3; n++) F.moves[n] += (now[n] - F.moves[n]) * (1 - Math.exp(-dt * 12));
  }
  [F.hips, F.a] = [hips, a];
  const phase = Math.floor((((r.ph % 1) + 1) % 1) * PIVOT.phases);
  const belongs = F.at.map((f, i) => {
    f.was[phase] = from(want[i]);
    const seen = f.was.filter(Boolean);
    const [u, v] = [seen.reduce((s, w) => s + w[0], 0) / seen.length, seen.reduce((s, w) => s + w[1], 0) / seen.length];
    return [hips[0] + u * ca - v * sa, hips[1] + u * sa + v * ca];
  });
  // (legs[0] is his left: turning left, to positive angles, it is his left foot.)
  const opening = turns && !F.opened && Math.abs(look) > PIVOT.looks ? (look > 0 ? 0 : 1) : -1;
  const spins = opening >= 0 ? opening : Math.abs(F.moves[2]) > PIVOT.opens ? (F.moves[2] > 0 ? 0 : 1) : -1;
  // (Which way he goes: as the simulation has him going, or, stopped
  // there, as he is drawn going, given way.)
  const way = Math.hypot(goes[0], goes[1]) > PIVOT.moving ? goes : F.moves;
  const ahead = spins >= 0 ? [spins, 1 - spins] : (belongs[1][0] - belongs[0][0]) * way[0] + (belongs[1][1] - belongs[0][1]) * way[1] > 0 ? [1, 0] : [0, 1];
  const offs = F.at.map((f, i) => Math.hypot(belongs[i][0] - f.x, belongs[i][1] - f.y));
  const gap = PIVOT.apart * k;
  // (How far his right foot is to the right of his left, across his hips.)
  const across = from([F.at[1].x, F.at[1].y])[0] - from([F.at[0].x, F.at[0].y])[0];
  for (const i of ahead) {
    const [f, o, L, w] = [F.at[i], F.at[1 - i], J.legs[i], want[i]];
    const off = offs[i];
    // (The feet take turns, unless the other one is where it belongs or
    // he is opening to this one's side.)
    const turn = F.last !== i || offs[1 - i] < off / 2 || i === spins;
    const crossing = turns && across < gap / 2 && (o.t < 0 || o.t >= PIVOT.lands);
    const waits = opening >= 0 && i !== opening && off <= PIVOT.far * k;
    if (f.t < 0 && !waits && ((off > PIVOT.reach * k && turn && (o.t < 0 || o.t >= PIVOT.lands)) || off > PIVOT.far * k || crossing)) {
      F.last = i;
      if (i === opening) F.opened = true;
      const [T, M] = [PIVOT.takes, F.moves];
      const lead = Math.min(PIVOT.leads, (PIVOT.reach * k) / Math.max(1e-6, Math.hypot(goes[0], goes[1])));
      const by = turns && glide ? glideAhead(glide, T) : null;
      const [gx, gy] = turns ? [goes[0] * T + (by ? by[0] : 0), goes[1] * T + (by ? by[1] : 0)] : [M[0] * T, M[1] * T];
      const spin = i === opening ? Math.sign(look) * Math.max(Math.abs(M[2]), PIVOTS) : M[2];
      const [u, v, cw, sw] = [belongs[i][0] - hips[0], belongs[i][1] - hips[1], Math.cos(spin * T), Math.sin(spin * T)];
      const to = [hips[0] + gx + u * cw - v * sw + goes[0] * lead, hips[1] + gy + u * sw + v * cw + goes[1] * lead];
      if (turns)
        for (const w of new Set([spin, M[2]])) {
          const [cb, sb] = [Math.cos(a + w * T), Math.sin(a + w * T)];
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
      const [u, R] = [smooth(0, 1, f.t), (1 - Math.min(1, f.t)) * PIVOT.takes];
      const ot = o.t >= 0 ? o.t + 1 - f.t : -1;
      const there = ot < 0 ? [o.x, o.y] : ot >= 1 ? o.to : [0, 1].map((n) => o.from[n] + (o.to[n] - o.from[n]) * smooth(0, 1, ot));
      let d = 0;
      const [cb, sb] = [Math.cos(a), Math.sin(a)];
      for (const w of new Set([f.spin, F.moves[2]])) {
        const [cw, sw] = [Math.cos(a + w * R), Math.sin(a + w * R)];
        const side = (q) => q[0] * cw + q[1] * sw;
        const to = [f.to[0] + d * cb, f.to[1] + d * sb];
        const over = i === 0 ? side(to) - side(there) + gap : side(there) + gap - side(to);
        if (over > 0) d += ((i === 0 ? -over : over) / Math.max(0.5, cb * cw + sb * sw));
      }
      if (d && u < 0.95) {
        const [dx, dy] = [d * cb, d * sb];
        [f.to[0], f.to[1]] = [f.to[0] + dx, f.to[1] + dy];
        [f.from[0], f.from[1]] = [f.from[0] - (dx * u) / (1 - u), f.from[1] - (dy * u) / (1 - u)];
      }
    }
    if (f.t >= 0) {
      f.t += dt / PIVOT.takes;
      const u = smooth(0, 1, f.t);
      [f.x, f.y, f.tx, f.ty] = f.from.map((v, n) => v + ([...f.to, w[2], w[3]][n] - v) * u);
      up = PIVOT.lifts * k * Math.sin(Math.PI * Math.min(1, f.t));
      if (f.t >= 1) f.t = -1;
    }
    const to = [w[0] + (f.x - w[0]) * F.hold, w[1] + (f.y - w[1]) * F.hold, L.ankle[2] + (DIM.ankleZ * k + up - L.ankle[2]) * F.hold];
    const [mid, got] = jointed(L.hip, to, L.knee, DIM.thigh * k, DIM.shin * k);
    L.toe = [got[0] + w[2] + (f.tx - w[2]) * F.hold, got[1] + w[3] + (f.ty - w[3]) * F.hold, Math.max(0.03 * k, L.toe[2] + got[2] - L.ankle[2])];
    [L.knee, L.ankle] = [mid, got];
  }
}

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
// How far above the height he stands at in the pocket recorded legs may
// carry a quarterback (yards).
const TALLER = 0.02;
// How high a lineman's hips are in his pass set, of his size, on whatever
// legs he is drawn (the low pedal's are 0.85).
const SET_HIPS = 0.86;
// How long a change of what a man is made of takes to ease in (seconds).
const BLEND = 0.2;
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
  const far = Math.hypot(ux, uy, uz) || 1e-6;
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
  let pl = Math.hypot(px, py, pz);
  if (pl < 1e-4) {
    px = Math.abs(uz) < 0.9 ? -uy : 0;
    py = Math.abs(uz) < 0.9 ? ux : -uz;
    pz = Math.abs(uz) < 0.9 ? 0 : uy;
    pl = Math.hypot(px, py, pz) || 1;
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
  for (const i of [PELVIS, ...UPPER]) P[i * 3 + 2] -= d;
  // (His legs are drawn from just under his hips' middle, wherever the
  // take had its hip joints: the knees are bent from there.)
  for (const [hip, knee, ankle] of LEGS) {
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
  const d = Math.hypot(ux, uy, uz) || 1e-6;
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
  const pl = Math.hypot(px, py, pz) || 1e-6;
  px /= pl;
  py /= pl;
  pz /= pl;
  const K = knee * 3;
  P[K] += (P[H] + ux * along + px * out - P[K]) * k;
  P[K + 1] += (P[H + 1] + uy * along + py * out - P[K + 1]) * k;
  P[K + 2] += (P[H + 2] + uz * along + pz * out - P[K + 2]) * k;
}

export function createCaptured(lib) {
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
    const g = gait(clips[name], r.sp);
    if (!jump) r.ph += moved / scale / g.stride;
    const at = r.ph * clips[name].seconds;
    reachOut(sample(name, at, out), g.reach, name.startsWith("side") ? 1 : 0);
    return name.startsWith("side") ? stepUp(out, name, at, r.sp) : out;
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
      const [f0, z0] = [P[about * 3], P[about * 3 + 2]];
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
  function joints(it, ctx, now, scale) {
    const { p, pose } = it;
    const state = ctx.state;
    const build = it.build || (it.build = buildOf(p, it.uni));
    let r = recs.get(p.id);
    if (!r) {
      r = { t: now, x: it.x, y: it.y, ph: (hashId(p.id) % 97) / 97, idle: (hashId(p.id) % 53) / 13, sp: 0, drive: 0, hold: null, holdV: 0, fast: null, steps: 0, key: "", w: 0, off: new Float32Array(N * 3), fade: 1, out: new Float32Array(N * 3), prev: new Float32Array(N * 3), has: false, hasPrev: false, stood: null, vel: null, over0: 0, lead: 1, gait: "", floored: 0, rise: -1, turn: 0, turned: -9, over: BLEND, down: null, rose: null, bow: 0 };
      recs.set(p.id, r);
    }
    const dt = clamp(now - r.t, 0, 0.1);
    const moved = Math.hypot(it.x - r.x, it.y - r.y);
    const jump = moved > 1.5 || ctx.snap;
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
    const vx = it.v ? it.v[0] : (p.vx || 0) * after;
    const vy = it.v ? it.v[1] : (p.vy || 0) * after;
    const speed = Math.hypot(vx, vy);
    // (After the whistle his legs lose their speed no faster than a man
    // can, STOPS: see it.)
    r.sp = jump ? speed : Math.max(r.sp + (speed - r.sp) * (1 - Math.exp(-dt * 12)), state.phase === "dead" && !ctx.replay ? r.sp - STOPS * dt : 0);
    const face = pose.face ?? p.facing;
    const cf = Math.cos(face);
    const sf = Math.sin(face);
    const dF = speed > 0.3 ? (vx * cf + vy * sf) / speed : 1;
    const dR = speed > 0.3 ? (vx * sf - vy * cf) / speed : 0;
    const kind = pose.kind;
    const live = state.phase !== "presnap" || r.sp > 0.6;

    // What motion.js has him doing: the base, and all of it for what was
    // never recorded.
    const P = fromPose(pose, build, A);
    // What he is made of this frame (which take, whose arms). A change of
    // it is eased in below.
    let key = "pose";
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
          const [ef, er] = [end[PELVIS * 3], end[PELVIS * 3 + 1]];
          for (let i = 0; i < N; i++) {
            r.out[i * 3] -= ef;
            r.out[i * 3 + 1] -= er;
          }
          const [c, s2] = [Math.cos(r.down.face), Math.sin(r.down.face)];
          rel = [r.down.x + r.down.hx + (ef * c + er * s2) * k - it.x, r.down.y + r.down.hy + (ef * s2 - er * c) * k - it.y];
        }
        r.down = null;
        r.rose = null;
      }
    }
    if (fell) {
      const was = r.down && !r.down.kept ? r.down : { hx: 0, hy: 0, tOff: 0 };
      // (A quarterback who slides: the way he was running, and how fast.)
      const sp = Math.hypot(p.vx || 0, p.vy || 0);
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
      if (r.has && r.hasPrev && !jump && dt > 1e-4) {
        r.vel = new Float32Array(N * 3);
        for (let i = 0; i < N * 3; i++) {
          let v = clamp((r.out[i] - r.prev[i]) / dt, -6, 6);
          const j = (i / 3) | 0;
          if (i % 3 === 2 && v > 0 && (j === PELVIS || UPPER.includes(j))) v = 0;
          r.vel[i] = v;
        }
      } else r.vel = null;
      r.over0 = d && d.back ? Math.max(0, sample("fallBack", BACK_TRIM, B)[PELVIS * 3 + 2] - r.stood[PELVIS * 3 + 2]) : 0;
      r.lead = d && d.role === "tackler" ? (d.plan && d.plan.carry ? 0 : 1) : clamp(0.7 + r.sp / 4, 1, 2);
      r.floored = 0;
    }
    if (kind === "throw" || kind === "load") {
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
        const since = ti ? Math.max(0, state.t - ti.t) : 0;
        at = since >= lag || jump ? c.mark + FULL_REACH + since - lag : c.mark - COCKED + (COCKED + FULL_REACH) * (since / lag);
      }
      sample("throw", at, P);
      key = "throw";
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
        const [f, rt] = [d.lay[PELVIS * 3], d.lay[PELVIS * 3 + 1]];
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
          const [f0, r0] = [P[PELVIS * 3] - B[PELVIS * 3], P[PELVIS * 3 + 1] - B[PELVIS * 3 + 1]];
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
      for (let i = 0; i < N * 3; i++) P[i] += (B[i] - settle[i]) * SHIFT * (LEG_POINT[(i / 3) | 0] ? 1 - r.steps : 1);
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
      w = close || pose.walks ? smooth(0.25, 0.9, r.sp) : smooth(0.5, 1.5, r.sp);
      if (w > 0) {
        // Sideways, backward or forward, by where he is going against the
        // way he faces. Near the line between two of them he keeps the legs
        // he has (a blocker's or a shuffling defender's heading wanders
        // across it many times a second).
        const keep = (name) => (r.gait.startsWith(name) ? 0.12 : 0);
        let g = r.gait;
        if (speed > 0.3 || !g) {
          if (Math.abs(dR) > 0.72 - keep("side") && dF > -0.5 - keep("side")) g = dR > 0 === clips.side.dirR > 0 ? "side" : "sideOther";
          else if (dF < -0.35 + keep("fwd") - keep("back")) g = p.side === "D" || kind === "block" ? "backLow" : "back";
          else g = "fwd";
          // (From one side to the other he passes through forward or back.)
          if (g.startsWith("side") && r.gait.startsWith("side") && Math.abs(dR) < 0.9) g = r.gait;
        }
        r.gait = g;
        key += `:${g}`;
        let L;
        // (How much of his legs is the pushing take's: a man driving another.)
        let driven = 0;
        if (g !== "fwd") L = step(r, g, moved, scale, jump, B);
        else {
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
          if (!jump) r.ph += moved / scale / (drive > 0.5 ? gait(clips.push, r.sp).stride : stride);
          L = sample("jog", r.ph * clips.jog.seconds, B);
          if (fast > 0) mix(L, sample("run", r.ph * clips.run.seconds, C), fast);
          if (slow > 0) mix(L, sample("walk", r.ph * clips.walk.seconds, C), slow);
          if (drive > 0) mix(L, reachOut(sample("push", r.ph * clips.push.seconds, C), gait(clips.push, r.sp).reach), drive);
        }
        // The ball stays where he carries it, and his hands on the man he
        // has: his own upper body on the recorded legs. A free pass rusher
        // keeps his rush torso and eases his arms smoothly into the sprint.
        if (HELD[kind]) wear(L, P, 0, 1, kind === "rush" ? r.hold : 1);
        else if (Math.abs(pose.look || 0) > 0.01 || pose.chest != null) lookRound(L, pose.look || 0, pose.chest ?? null);
        if (kind === "pocket") {
          // A quarterback with the ball keeps one height, dropping, set and
          // hitching. The takes were walked upright, their hips a sixth of
          // a yard above his when he is set: on them he stood up every time
          // he moved and sat down every time he stopped, and from his own
          // helmet the ball went up and down the picture with him. His
          // knees bend instead.
          const over = L[PELVIS * 3 + 2] - POCKET_HIPS - TALLER;
          if (over > 0) crouch(L, over);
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
        mix(P, L, w);
        const kbMix = riseLow > 0 ? riseLow * 4 * w * (1 - w) : 0;
        if (kbMix > 0) mix(P, crouch(D.set(P) || D, 0), kbMix);
      }
      // The catch: recorded hands to the ball, turned toward it, landing on
      // the moment it arrives.
      const ball = state.ball;
      if (kind === "catch" && ball.state === "air" && ball.T) {
        const tta = ball.T - (state.t - ball.releaseT);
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
        if (!jump && now - r.turned < 0.1 && k > CATCH_SET) turn = r.turn + clamp(turn - r.turn, -CATCH_TURNS * dt, CATCH_TURNS * dt);
        wear(P, sample("catch", clips.catch.mark - Math.max(0, tta), B), turn, k);
        r.turn = turn;
        r.turned = now;
        if (k > 0) key += ":catch";
      } else if (state.catchFrom && state.catchFrom.id === p.id && state.carrier === p.id) {
        // And bringing it in: the recorded hands go on for a quarter of a
        // second after the catch, letting go to the way he carries it.
        const since = state.t - state.catchFrom.t;
        const k = 1 - smooth(TUCK[0], TUCK[1], since);
        if (k > 0) {
          wear(P, sample("catch", clips.catch.mark + since, B), r.turn, k);
          key += ":catch";
        }
      }
      if (up) armOn(P, up, (hand = smooth(ARM_BY[0], ARM_BY[1], pose.reach)));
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

    // A change of what he is made of is eased, never cut: the difference
    // between how he was drawn and what he is now is kept, and let go over a
    // fifth of a second. (What he is now goes on moving under it.)
    // Moving between a posed stance and a still/held/free pose (all pure
    // fromPose while rising), or easing into or out of a stride at w near
    // zero, has no jump in P; resetting the fade there only froze a rising
    // lineman for a frame and popped him forward on the next.
    const riseBase = (k) => k === "pose" || k === "held" || k === "still" || k === "free";
    const riseGait = (k) => (k.startsWith("held:") || k.startsWith("still:") || k.startsWith("free:")) && !k.endsWith(":catch");
    const snapSmooth = pose.rise < 1 && ((riseBase(r.key) && riseBase(key)) || (riseBase(r.key) && riseGait(key) && w < 0.15) || (riseGait(r.key) && riseBase(key) && r.w < 0.15));
    const riseLegsOnly = pose.rise < 0.5 && r.key.startsWith("held:") && key.startsWith("held:") && !r.key.endsWith(":catch") && !key.endsWith(":catch");
    if (key !== r.key) {
      // (A fall starts from how he stood: there is nothing to ease.)
      if (r.has && !jump && key !== "fall" && key !== "fallBack" && !snapSmooth) {
        for (let i = 0; i < N * 3; i++) r.off[i] = !riseLegsOnly || LEG_POINT[(i / 3) | 0] || i % 3 !== 2 ? r.out[i] - P[i] : 0;
        r.fade = 0;
        r.over = key === "throw" || (p.side === "D" && riseLegsOnly) ? QUICK : REACTS[key] || REACTS[r.key] || CHEERS[key] || CHEERS[r.key] ? TURNS_TO : BLEND;
      } else if (!snapSmooth) r.fade = 1;
      r.key = key;
    }
    r.w = w;
    if (jump) r.fade = 1;
    if (r.has && !jump) {
      r.prev.set(r.out);
      r.hasPrev = true;
    } else if (jump) r.hasPrev = false;
    if (r.fade < 1) {
      r.fade = Math.min(1, r.fade + dt / r.over);
      const k = 1 - smooth(0, 1, r.fade);
      for (let i = 0; i < N * 3; i++) r.out[i] = P[i] + r.off[i] * k;
      // (An arm up for the ball is not held back by it. A defender who
      // has just pulled up, or who sets off as the ball gets there, had
      // his hand half his size under where the pose had it while how he
      // stood, his arms hanging, was let go: up after the ball.)
      if (hand > 0) for (let i = (R_SH + 1) * 3; i < (R_SH + 4) * 3; i++) r.out[i] = P[i] + r.off[i] * k * (1 - hand);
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
            const p0 = Math.hypot(rx0, ry0);
            const cx0 = d.x + bx + (r.out[CHEST * 3] * cf + r.out[CHEST * 3 + 1] * sf) * k;
            const cy0 = d.y + by + (r.out[CHEST * 3] * sf - r.out[CHEST * 3 + 1] * cf) * k;
            const cz0 = r.out[CHEST * 3 + 2] * k;
            const c0 = hip.cx !== undefined ? Math.hypot(cx0 - hip.cx, cy0 - hip.cy, cz0 - hip.cz) : p0;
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
        [d.hx, d.hy] = [carried.dx, carried.dy];
      }
      // A slide: feet first, on over the turf the way he was running until
      // it stops him.
      if (d.slide) {
        const far = slideFar(d.slide.v, u);
        [d.hx, d.hy] = [d.slide.ux * far * k, d.slide.uy * far * k];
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
          [h.x, h.y, h.z, h.cx, h.cy, h.cz, h.t] = [J.pelvis[0], J.pelvis[1], J.pelvis[2], J.chest[0], J.chest[1], J.chest[2], now];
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
    const [x, y] = rel ? [it.x + rel[0], it.y + rel[1]] : [it.x, it.y];
    const J = place(r.out, x, y, face, k, build);
    stepsRound(J, r, kind === "block" && !!(pose.sets || pose.pivots) && !floored && !going, dt, k, jump, [vx, vy], { turns: !!pose.beaten, look: pose.look || 0, glide: it.glide || null, strides: !!pose.strides });
    r.ends = heldTo(J, ends, x, y, dt, threw || key === "throw");
    if (!rel) return J;
    J.release = rel;
    // (From the next frame he is put there. That step is not ground his
    // legs cover: his stride goes on from where it was.)
    r.x += rel[0];
    r.y += rel[1];
    return J;
  }

  const handState = new Map();
  const isDown = (id) => !!(recs.has(id) && recs.get(id).down);

  function placeHands(list, ctx, now) {
    if (!list || !list.length) return;
    if (ctx.snap) handState.clear();
    const live = !ctx.huddle && ctx.state.phase !== "presnap" && ctx.state.phase !== "dead";
    const byId = new Map();
    for (const it of list) if (it.J) byId.set(it.p.id, it);
    const capsCache = new Map();
    const capsOf = (it) => {
      let c = capsCache.get(it.p.id);
      if (!c) {
        c = bodyCaps(it);
        capsCache.set(it.p.id, c);
      }
      return c;
    };
    const stateOf = (id) => {
      let st = handState.get(id);
      if (!st) {
        st = {
          t: now,
          arms: [
            { active: false, wasEng: false, rel: null, vel: [0, 0, 0], gPrev: null, elN: null, uPrev: null, angV: 0 },
            { active: false, wasEng: false, rel: null, vel: [0, 0, 0], gPrev: null, elN: null, uPrev: null, angV: 0 },
          ],
        };
        handState.set(id, st);
      }
      return st;
    };

    const gatherNeighbors = (it, htId, locked) => {
      const caps = [];
      let sumX = 0;
      let sumY = 0;
      let sumN = 0;
      for (const other of list) {
        if (other === it || !other.J || isDown(other.p.id) || other.pose.kind === "down") continue;
        if (other.p.id === htId) continue;
        const d2d = Math.hypot(other.x - it.x, other.y - it.y);
        const sameBlock = it.pose.kind === "block" && other.pose.kind === "block";
        if (d2d > (sameBlock ? 1.25 : 1.6)) continue;
        const cO = capsOf(other);
        for (const cap of cO.caps) caps.push(cap);
        if (!locked && sameBlock && d2d < 1.2) {
          caps.push(
            [other.J.arms[0].sh, other.J.arms[0].elbow, HAND_THICK.upperArm * cO.b.d * cO.k],
            [other.J.arms[0].elbow, other.J.arms[0].hand, HAND_THICK.foreArm * cO.b.d * cO.k],
            [other.J.arms[1].sh, other.J.arms[1].elbow, HAND_THICK.upperArm * cO.b.d * cO.k],
            [other.J.arms[1].elbow, other.J.arms[1].hand, HAND_THICK.foreArm * cO.b.d * cO.k],
          );
        }
        sumX += other.J.chest[0];
        sumY += other.J.chest[1];
        sumN++;
      }
      return { caps, sumX, sumY, sumN };
    };

    const processOne = (it, withTargetArms) => {
      const id = it.p.id;
      const J = it.J;
      const pose = it.pose;
      const st = stateOf(id);
      const jump = now < st.t || now - st.t > 0.25;
      const dt = jump ? 0 : Math.min(now - st.t, 0.05);
      st.t = now;
      if (jump || ctx.state.phase === "presnap" || ctx.huddle) {
        for (const a of st.arms) {
          a.active = false;
          a.wasEng = false;
          a.rel = null;
          a.vel = [0, 0, 0];
          a.gPrev = null;
          a.elN = null;
          a.uPrev = null;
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
      const fwdFlatA = Math.hypot(fwdA[0], fwdA[1]) > 1e-4 ? unit([fwdA[0], fwdA[1], 0]) : fwdA;
      const nbr = isLine ? gatherNeighbors(it, cB ? B.p.id : null, !!(cB && ht)) : { caps: [], sumX: 0, sumY: 0, sumN: 0 };
      const targetArmCaps = [];
      const avoidCaps = [];
      if (cB) {
        for (const cap of cB.caps) avoidCaps.push(cap);
        if (withTargetArms && ht && (ht.role === "rush" || ht.role === "fight")) {
          const bB = cB.b;
          const kB = cB.k;
          targetArmCaps.push(
            [B.J.arms[0].sh, B.J.arms[0].elbow, HAND_THICK.upperArm * bB.d * kB],
            [B.J.arms[0].elbow, B.J.arms[0].hand, HAND_THICK.foreArm * bB.d * kB],
            [B.J.arms[1].sh, B.J.arms[1].elbow, HAND_THICK.upperArm * bB.d * kB],
            [B.J.arms[1].elbow, B.J.arms[1].hand, HAND_THICK.foreArm * bB.d * kB],
          );
          for (const cap of targetArmCaps) avoidCaps.push(cap);
        }
      }
      for (const cap of nbr.caps) avoidCaps.push(cap);
      const awayNbr = nbr.sumN ? unit([J.chest[0] - nbr.sumX / nbr.sumN, J.chest[1] - nbr.sumY / nbr.sumN, 0]) : fwdFlatA;

      for (let h = 0; h < 2; h++) {
        const as = st.arms[h];
        const arm = J.arms[h];
        const sideA = h ? 1 : -1;
        const rawHand = arm.hand;
        const rawRel = sub(rawHand, arm.sh);
        const rawU = unit(rawRel);
        const rawPole = unit(sub(arm.elbow, arm.sh));
        const rawN = orthoDir(rawPole, rawU, null);
        const minD = Math.max(0.28 * (l1 + l2), Math.abs(l1 - l2) + 0.03);
        const maxD = HAND_REACH * (l1 + l2);

        let wantHand = rawHand;
        let wantPole = rawPole;
        let engage = false;

        if (cB && ht) {
          const tgt = handTargetOnMan(it, B, h, ht.role, cB.caps, targetArmCaps, spineA, rightA, fwdFlatA, rSurf, rShClear, rUp, rFore, l1, l2);
          wantHand = tgt.pt;
          wantPole = tgt.pole;
          engage = true;
        }
        if (nbr.caps.length) {
          if (cB && ht) {
            const hPen = pointCapPen(wantHand, rSurf, nbr.caps);
            if (hPen > 0) wantHand = pushOutCaps(wantHand, rSurf, nbr.caps, awayNbr);
          } else {
            const pen = armPen(arm.sh, arm.elbow, wantHand, nbr.caps, rUp, rFore, rClear);
            if (pen > -0.025) {
              const blend = smooth(-0.025, 0.03, pen);
              const compact = [
                J.chest[0] + (fwdFlatA[0] * 0.24 + rightA[0] * sideA * 0.16 - spineA[0] * 0.14) * kA,
                J.chest[1] + (fwdFlatA[1] * 0.24 + rightA[1] * sideA * 0.16 - spineA[1] * 0.14) * kA,
                J.chest[2] + (fwdFlatA[2] * 0.24 + rightA[2] * sideA * 0.16 - spineA[2] * 0.14) * kA,
              ];
              const tucked = pushOutCaps(compact, rClear, nbr.caps, awayNbr);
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

        const wantRel = engage ? clampRelLen(sub(wantHand, arm.sh), minD, maxD, wantPole) : rawRel;
        if (!engage && !as.active) {
          if (as.rel && dt > 0) {
            as.vel = capVec3([(rawRel[0] - as.rel[0]) / dt, (rawRel[1] - as.rel[1]) / dt, (rawRel[2] - as.rel[2]) / dt], 4.5 * kA);
            const pn = transportN(as.elN, as.uPrev, rawU);
            if (pn) {
              const pp = cross(rawU, pn);
              as.angV = clamp(
                Math.atan2(
                  rawN[0] * pp[0] + rawN[1] * pp[1] + rawN[2] * pp[2],
                  rawN[0] * pn[0] + rawN[1] * pn[1] + rawN[2] * pn[2]
                ) / dt,
                -9,
                9
              );
            } else {
              as.angV = 0;
            }
          } else {
            as.vel = [0, 0, 0];
            as.angV = 0;
          }
          as.rel = [...rawRel];
          as.gPrev = [...rawRel];
          as.elN = rawN;
          as.uPrev = rawU;
          as.wasEng = false;
          continue;
        }
        const flipped = engage !== !!as.wasEng;
        as.wasEng = engage;
        if (engage) as.active = true;

        if (!as.rel || dt === 0) {
          as.rel = [...wantRel];
          as.vel = [0, 0, 0];
          as.gPrev = [...wantRel];
          as.elN = null;
          as.uPrev = null;
          as.angV = 0;
        } else {
          const vg = as.gPrev && !flipped
            ? capVec3([(wantRel[0] - as.gPrev[0]) / dt, (wantRel[1] - as.gPrev[1]) / dt, (wantRel[2] - as.gPrev[2]) / dt], 4.2 * kA)
            : [0, 0, 0];
          as.gPrev = [...wantRel];
          const [nRel, nVel] = stepTrack3(as.rel, as.vel, wantRel, vg, 18, 55 * kA, dt);
          const rawD = Math.hypot(rawRel[0], rawRel[1], rawRel[2]);
          const dMin = engage ? minD : Math.abs(l1 - l2) * 1.01 + 0.005;
          const dMax = engage ? maxD : Math.min((l1 + l2) * 0.985, Math.max(maxD, rawD + 0.01 * kA));
          const nl = Math.hypot(nRel[0], nRel[1], nRel[2]);
          if (nl < dMin) {
            const dir = nl > 1e-4 ? [nRel[0] / nl, nRel[1] / nl, nRel[2] / nl] : as.uPrev || rawU;
            as.rel = [dir[0] * dMin, dir[1] * dMin, dir[2] * dMin];
            const vr = nVel[0] * dir[0] + nVel[1] * dir[1] + nVel[2] * dir[2];
            as.vel = vr < 0 ? [nVel[0] - dir[0] * vr, nVel[1] - dir[1] * vr, nVel[2] - dir[2] * vr] : nVel;
          } else if (nl > dMax) {
            const dir = [nRel[0] / nl, nRel[1] / nl, nRel[2] / nl];
            as.rel = [dir[0] * dMax, dir[1] * dMax, dir[2] * dMax];
            const vr = nVel[0] * dir[0] + nVel[1] * dir[1] + nVel[2] * dir[2];
            as.vel = vr > 0 ? [nVel[0] - dir[0] * vr, nVel[1] - dir[1] * vr, nVel[2] - dir[2] * vr] : nVel;
          } else {
            as.rel = nRel;
            as.vel = nVel;
          }
          as.vel = capVec3(as.vel, 4.5 * kA);
        }

        const clampedH = [arm.sh[0] + as.rel[0], arm.sh[1] + as.rel[1], arm.sh[2] + as.rel[2]];
        const u = unit(as.rel);
        const repelledPole = engage && avoidCaps.length ? clearPole(arm.sh, clampedH, l1, l2, wantPole, avoidCaps, rUp, rFore) : wantPole;
        const prevN = transportN(as.elN, as.uPrev, u);
        const wantN = orthoDir(repelledPole, u, prevN);
        let useN = wantN;
        if (prevN && dt > 0) {
          const perp = cross(u, prevN);
          const err = Math.atan2(
            wantN[0] * perp[0] + wantN[1] * perp[1] + wantN[2] * perp[2],
            wantN[0] * prevN[0] + wantN[1] * prevN[1] + wantN[2] * prevN[2]
          );
          const acc = clamp(15 * 15 * err - 2 * 15 * as.angV, -55, 55);
          const nv = clamp(as.angV + acc * dt, -9, 9);
          const dAng = (as.angV + nv) * 0.5 * dt;
          as.angV = nv;
          const c = Math.cos(dAng);
          const s = Math.sin(dAng);
          useN = unit([prevN[0] * c + perp[0] * s, prevN[1] * c + perp[1] * s, prevN[2] * c + perp[2] * s]);
        } else {
          as.angV = 0;
        }
        as.elN = useN;
        as.uPrev = u;
        if (
          !engage &&
          Math.hypot(as.rel[0] - rawRel[0], as.rel[1] - rawRel[1], as.rel[2] - rawRel[2]) < 0.008 * kA &&
          Math.hypot(as.vel[0], as.vel[1], as.vel[2]) < 0.25 * kA &&
          useN[0] * rawN[0] + useN[1] * rawN[1] + useN[2] * rawN[2] > 0.992 &&
          Math.abs(as.angV) < 1.2
        ) {
          as.active = false;
          continue;
        }
        const solved = solveArmWithN(arm.sh, clampedH, l1, l2, useN);
        arm.elbow = solved.elbow;
        arm.hand = solved.hand;
      }
    };

    const blockers = [];
    const rushers = [];
    const rest = [];
    for (const it of list) {
      if (!it.J) continue;
      const role = it.pose && it.pose.handTarget ? it.pose.handTarget.role : "";
      if (role === "block" || role === "runBlock") blockers.push(it);
      else if (role === "rush" || role === "fight" || role === "sackReach") rushers.push(it);
      else if ((live && (it.pose.kind === "block" || it.pose.kind === "rush")) || handState.has(it.p.id)) rest.push(it);
    }
    for (const it of blockers) processOne(it, false);
    for (const it of rushers) processOne(it, true);
    for (const it of rest) processOne(it, false);
  }

  // made(id): what the man was made of on his last frame (for tests and
  // tools): "pose", "throw", "fall", "ready", or whose arms and which stride
  // ("held:backLow", "free:fwd:catch").
  // down(id): he went down at the whistle and is not on his feet yet.
  // slid(id): how far a slide has carried him over the turf from where he
  // went down, [dx, dy] in yards (nothing, for anyone else): ground he
  // covers, as his stride's is.
  return { joints, placeHands, made: (id) => (recs.has(id) ? recs.get(id).key : ""), down: isDown, slid: (id) => (recs.has(id) && recs.get(id).slid) || NOWHERE };
}

const HAND_THICK = { upperArm: 0.065, foreArm: 0.055, hand: 0.045 };
const HAND_REACH = 0.91;

function capVec3(v, maxL) {
  const l = Math.hypot(v[0], v[1], v[2]);
  if (l <= maxL || l < 1e-9) return v;
  const s = maxL / l;
  return [v[0] * s, v[1] * s, v[2] * s];
}

function stepTrack3(x, v, g, vg, w, aMax, dt) {
  const steps = dt > 0.025 ? 2 : 1;
  const h = dt / steps;
  let px = x[0], py = x[1], pz = x[2];
  let vx = v[0], vy = v[1], vz = v[2];
  for (let s = 0; s < steps; s++) {
    const ax = w * w * (g[0] - px) + 2 * w * (vg[0] - vx);
    const ay = w * w * (g[1] - py) + 2 * w * (vg[1] - vy);
    const az = w * w * (g[2] - pz) + 2 * w * (vg[2] - vz);
    const al = Math.hypot(ax, ay, az);
    const sc = al > aMax ? aMax / al : 1;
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
  return [[px, py, pz], [vx, vy, vz]];
}

function bodyCaps(it) {
  const J = it.J;
  const k = J.k;
  const b = it.build || buildOf(it.p, it.uni);
  const hFwd = J.headFwd;
  const hUp = J.headUp;
  const hMid = [
    J.head[0] + (hFwd[0] * HELMET_AT[0] + hUp[0] * HELMET_AT[1]) * k,
    J.head[1] + (hFwd[1] * HELMET_AT[0] + hUp[1] * HELMET_AT[1]) * k,
    J.head[2] + (hFwd[2] * HELMET_AT[0] + hUp[2] * HELMET_AT[1]) * k,
  ];
  return {
    k,
    b,
    caps: [
      [J.pelvis, J.chest, THICK.trunk * b.d * k],
      [J.arms[0].sh, J.arms[1].sh, THICK.shoulders * b.d * k],
      [J.legs[0].hip, J.legs[1].hip, THICK.hips * b.d * k],
      [hMid, hMid, HELMET_R * k],
      [J.head, J.head, HELMET_R * k],
    ],
  };
}

function closestOnSeg(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const len = dx * dx + dy * dy + dz * dz;
  const t = len > 1e-9 ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy + (p[2] - a[2]) * dz) / len, 0, 1) : 0;
  const q = [a[0] + dx * t, a[1] + dy * t, a[2] + dz * t];
  return [q, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])];
}

function pushOutCaps(pt, rPt, caps, prefDir, rByIdx) {
  let p = [pt[0], pt[1], pt[2]];
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < caps.length; i++) {
      const [a, b, rCap] = caps[i];
      const [q, d] = closestOnSeg(p, a, b);
      const need = rCap + (rByIdx ? rByIdx(i, rPt) : rPt);
      if (d < need) {
        const dv = sub(p, q);
        const aligned = d > 1e-4 && dv[0] * prefDir[0] + dv[1] * prefDir[1] + dv[2] * prefDir[2] >= -0.1 * d;
        const dir = aligned ? [dv[0] / d, dv[1] / d, dv[2] / d] : prefDir;
        p = along(q, dir, need);
      }
    }
  }
  return p;
}

function armPen(sh, el, hand, caps, rUp, rFore, rHand) {
  let worst = -9;
  for (let i = 0; i < caps.length; i++) {
    const [a, b, rCap] = caps[i];
    const pF = rCap + rFore - nearSegs(el, hand, a, b, 0, 0);
    const pU = rCap + rUp - nearSegs(sh, el, a, b, 0, 0);
    const pH = rHand ? rCap + rHand - nearSeg(hand, a, b, 0, 0) : -9;
    if (pF > worst) worst = pF;
    if (pU > worst) worst = pU;
    if (pH > worst) worst = pH;
  }
  return worst;
}

function pointCapPen(pt, rPt, caps) {
  let worst = -9;
  for (let i = 0; i < caps.length; i++) {
    const [a, b, rCap] = caps[i];
    const p = rCap + rPt - nearSeg(pt, a, b, 0, 0);
    if (p > worst) worst = p;
  }
  return worst;
}

function clampRelLen(dv, minD, maxD, fallback) {
  const d = Math.hypot(dv[0], dv[1], dv[2]);
  if (d > maxD) return [(dv[0] / d) * maxD, (dv[1] / d) * maxD, (dv[2] / d) * maxD];
  if (d < minD) {
    const dir = d > 1e-4 ? [dv[0] / d, dv[1] / d, dv[2] / d] : fallback;
    return [dir[0] * minD, dir[1] * minD, dir[2] * minD];
  }
  return dv;
}

function orthoDir(v, u, fallback) {
  const pd = v[0] * u[0] + v[1] * u[1] + v[2] * u[2];
  const nx = v[0] - u[0] * pd;
  const ny = v[1] - u[1] * pd;
  const nz = v[2] - u[2] * pd;
  const nl = Math.hypot(nx, ny, nz);
  if (nl >= 0.06) return [nx / nl, ny / nl, nz / nl];
  if (fallback) return fallback;
  const ref = Math.abs(u[2]) < 0.8 ? [0, 0, -1] : [1, 0, 0];
  const rd = ref[0] * u[0] + ref[1] * u[1] + ref[2] * u[2];
  return unit([ref[0] - u[0] * rd, ref[1] - u[1] * rd, ref[2] - u[2] * rd]);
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
  const ab = sub(hand, sh);
  const dl = Math.hypot(ab[0], ab[1], ab[2]) || 1e-6;
  const u = [ab[0] / dl, ab[1] / dl, ab[2] / dl];
  const on = (l1 * l1 - l2 * l2 + dl * dl) / (2 * dl);
  const out = Math.sqrt(Math.max(0, l1 * l1 - on * on));
  const elbow = [sh[0] + u[0] * on + n0[0] * out, sh[1] + u[1] * on + n0[1] * out, sh[2] + u[2] * on + n0[2] * out];
  return { elbow, hand };
}

const POLE_SCAN = [0, 0.43, -0.43, 0.86, -0.86, 1.29, -1.29, 1.72, -1.72].map((ang) => [ang, Math.cos(ang), Math.sin(ang), 0.04 * ang * ang]);

function clearPole(sh, hand, l1, l2, basePole, caps, rUp, rFore, extraCaps) {
  const ab = sub(hand, sh);
  const dl = Math.hypot(ab[0], ab[1], ab[2]) || 1e-6;
  const u = [ab[0] / dl, ab[1] / dl, ab[2] / dl];
  const n0 = orthoDir(basePole, u, null);
  const n1 = cross(u, n0);
  const on = (l1 * l1 - l2 * l2 + dl * dl) / (2 * dl);
  const out = Math.sqrt(Math.max(0, l1 * l1 - on * on));
  const midX = sh[0] + u[0] * on;
  const midY = sh[1] + u[1] * on;
  const midZ = sh[2] + u[2] * on;
  let bestCa = 1;
  let bestSa = 0;
  let bestCost = Infinity;
  const el = [0, 0, 0];
  // Evaluate 9 candidate bend angles outward from basePole (-100..+100 deg);
  // stop as soon as the angle penalty alone exceeds bestCost (exact).
  for (let s = 0; s < POLE_SCAN.length; s++) {
    const [, ca, sa, angCost] = POLE_SCAN[s];
    if (angCost >= bestCost) break;
    const nx = n0[0] * ca + n1[0] * sa;
    const ny = n0[1] * ca + n1[1] * sa;
    const nz = n0[2] * ca + n1[2] * sa;
    el[0] = midX + nx * out;
    el[1] = midY + ny * out;
    el[2] = midZ + nz * out;
    let cost = angCost;
    for (let i = 0; i < caps.length; i++) {
      const [a, b, rCap] = caps[i];
      const pF = rCap + rFore + 0.015 - nearSegs(el, hand, a, b, 0, 0);
      if (pF > 0) cost += pF * pF * 90 + pF * 6;
      const pU = rCap + rUp + 0.01 - nearSegs(sh, el, a, b, 0, 0);
      if (pU > 0) cost += pU * pU * 45 + pU * 3;
      if (cost >= bestCost) break;
    }
    if (extraCaps && cost < bestCost) {
      for (let i = 0; i < extraCaps.length; i++) {
        const [a, b, rCap] = extraCaps[i];
        const pF = rCap + rFore + 0.015 - nearSegs(el, hand, a, b, 0, 0);
        if (pF > 0) cost += pF * pF * 90 + pF * 6;
        const pU = rCap + rUp + 0.01 - nearSegs(sh, el, a, b, 0, 0);
        if (pU > 0) cost += pU * pU * 45 + pU * 3;
        if (cost >= bestCost) break;
      }
    }
    if (cost < bestCost) {
      bestCost = cost;
      bestCa = ca;
      bestSa = sa;
    }
  }
  return unit([n0[0] * bestCa + n1[0] * bestSa, n0[1] * bestCa + n1[1] * bestSa, n0[2] * bestCa + n1[2] * bestSa]);
}

function handTargetOnMan(A, B, h, role, capsB, targetArmCaps, spineA, rightA, fwdFlatA, rSurf, rShClear, rUp, rFore, l1, l2) {
  const kA = A.J.k;
  const kB = B.J.k;
  const bB = B.build || buildOf(B.p, B.uni);
  const spineB = unit(B.J.spine);
  const rightB = unit(B.J.right);
  const fwdB = unit(cross(spineB, rightB));
  const toA = sub(A.J.chest, B.J.chest);
  const dSp = toA[0] * spineB[0] + toA[1] * spineB[1] + toA[2] * spineB[2];
  const nFlat = [toA[0] - spineB[0] * dSp, toA[1] - spineB[1] * dSp, toA[2] - spineB[2] * dSp];
  const nB = Math.hypot(nFlat[0], nFlat[1], nFlat[2]) > 1e-4 ? unit(nFlat) : fwdB;
  const tB = unit(cross(spineB, nB));
  const sideA = h ? 1 : -1;
  const shHalfB = DIM.shHalf * bB.w * kB;
  const isInside = role === "block" || role === "runBlock";
  const isSack = role === "sackReach";
  const capPad = (idx, r) => (idx >= 3 || idx === 1 ? (isInside ? rShClear : rFore + 0.014 * kA) : r);
  // Disjoint trench lanes: blockers shoot low and inside on the rusher's chest
  // plate; rushers fight high and outside on the blocker's shoulder pads. When
  // an edge rusher turns the corner sideways to his blocker (`headOn -> 0`),
  // shift the target forward along his facing direction onto the blocker's near
  // shoulder instead of aiming behind his own back.
  const headOn = clamp(-(fwdFlatA[0] * nB[0] + fwdFlatA[1] * nB[1]), 0, 1);
  const fwdAlongT = fwdFlatA[0] * tB[0] + fwdFlatA[1] * tB[1];
  const baseLat = isInside ? 0.35 : isSack ? 0.65 : 0.92;
  const lat = (sideA * baseLat * headOn + (1 - headOn) * fwdAlongT * (isInside ? 0.3 : 0.7)) * shHalfB;
  const dz = (isInside ? (role === "runBlock" ? -0.19 : -0.17) : isSack ? -0.12 : 0.02) * kB;
  const base = along(B.J.chest, spineB, dz);
  let pt = along(along(base, tB, lat), nB, THICK.trunk * bB.d * kB + rSurf);
  const maxZ = Math.min(B.J.chest[2] + (isInside ? 0.02 : 0.08) * kB, B.J.head[2] - (HELMET_R - 0.01) * kB);
  const minZ = B.J.pelvis[2] + 0.12 * kB;
  pt[2] = clamp(pt[2], minZ, maxZ);
  pt = pushOutCaps(pt, rSurf, capsB, nB, capPad);
  const outSign = headOn > 0.25 ? sideA : fwdAlongT >= 0 ? 1 : -1;
  if (targetArmCaps.length) {
    // Slide a rusher's hand smoothly up/outward along B's shoulder pad when
    // B's arm occupies the spot, rather than floating off into air.
    const armPenNow = pointCapPen(pt, rSurf, targetArmCaps);
    const slide = Math.min(0.16 * kB, Math.max(0, armPenNow + 0.025 * kB) * 1.1);
    if (slide > 0) {
      pt = along(along(pt, tB, outSign * slide * 0.85), spineB, slide * 0.55);
      pt[2] = clamp(pt[2], minZ, maxZ);
      pt = pushOutCaps(pt, rSurf, capsB, nB, capPad);
    }
  }
  const poleOut = isInside ? 0.24 : isSack ? 0.65 : 0.96 * headOn;
  const poleDown = isInside ? 0.95 : isSack ? 0.6 : 0.18 + 0.72 * (1 - headOn);
  const poleBack = isInside ? 0.35 : isSack ? 0.34 : 0.24 + 0.35 * (1 - headOn);
  const poleAway = isInside || isSack ? 0 : 0.55 * (1 - headOn);
  const pole = unit([
    rightA[0] * sideA * poleOut - spineA[0] * poleDown - fwdFlatA[0] * poleBack + nB[0] * poleAway,
    rightA[1] * sideA * poleOut - spineA[1] * poleDown - fwdFlatA[1] * poleBack + nB[1] * poleAway,
    rightA[2] * sideA * poleOut - spineA[2] * poleDown - fwdFlatA[2] * poleBack + nB[2] * poleAway,
  ]);
  const shA = A.J.arms[h].sh;
  const armLen = l1 + l2;
  const minD = Math.max(0.28 * armLen, Math.abs(l1 - l2) + 0.03);
  const maxD = HAND_REACH * armLen;
  // Preview the arm against B's trunk and shoulders (plus B's arms for
  // rushers): ramp any clearance nudge smoothly from zero so steady-drive
  // contact never jolts when a forearm grazes a shoulder pad.
  if (!isSack) {
    const rel0 = clampRelLen(sub(pt, shA), minD, maxD, pole);
    const h0 = [shA[0] + rel0[0], shA[1] + rel0[1], shA[2] + rel0[2]];
    const p0 = clearPole(shA, h0, l1, l2, pole, capsB, rUp, rFore, targetArmCaps.length ? targetArmCaps : null);
    const { elbow } = solveArmWithN(shA, h0, l1, l2, orthoDir(p0, unit(rel0), null));
    const [ta, tb, tr] = capsB[0];
    const [sa, sb, sr] = capsB[1];
    const trPen = tr + rFore - nearSegs(elbow, h0, ta, tb, 0, 0);
    const shPen = sr + rFore - nearSegs(elbow, h0, sa, sb, 0, 0);
    const bodyPen = Math.max(trPen, shPen);
    const nudge = Math.min(0.12 * kA, Math.max(0, bodyPen + 0.02 * kA) * 1.15);
    if (nudge > 0) {
      if (isInside) {
        pt = along(along(pt, nB, nudge * 0.85), spineB, -nudge * 0.55);
      } else {
        pt = along(along(pt, nB, nudge * 0.58), tB, outSign * nudge * 0.82);
      }
      pt[2] = clamp(pt[2], minZ, maxZ);
      pt = pushOutCaps(pt, rSurf, capsB, nB, capPad);
    }
    if (targetArmCaps.length) {
      let foreArmPen = -9;
      for (let i = 0; i < targetArmCaps.length; i++) {
        const [a, b, rCap] = targetArmCaps[i];
        const pF = rCap + rFore - nearSegs(elbow, h0, a, b, 0, 0);
        if (pF > foreArmPen) foreArmPen = pF;
      }
      const slide = Math.min(0.14 * kB, Math.max(0, foreArmPen + 0.022 * kB) * 1.1);
      if (slide > 0) {
        pt = along(along(pt, tB, outSign * slide * 0.82), spineB, slide * 0.58);
        pt[2] = clamp(pt[2], minZ, maxZ);
        pt = pushOutCaps(pt, rSurf, capsB, nB, capPad);
      }
    }
  }
  const dv = sub(pt, shA);
  const dGoal = Math.hypot(dv[0], dv[1], dv[2]);
  const fwdDot = dGoal > 1e-4 ? (dv[0] * fwdFlatA[0] + dv[1] * fwdFlatA[1]) / Math.max(1e-4, Math.hypot(dv[0], dv[1])) : 1;
  const sideOff = (dv[0] * rightA[0] + dv[1] * rightA[1] + dv[2] * rightA[2]) * sideA;
  // Keep a near arm fighting on the opponent even when turning the corner;
  // only ease a far arm back to a compact guard when it would have to cross
  // behind the torso or stretch far beyond arm length.
  const wReach = 1 - smooth(armLen * 1.25, armLen * 1.65, dGoal);
  const wBack = sideOff >= -0.15 * kA ? smooth(-0.65, -0.25, fwdDot) : smooth(-0.15, 0.2, fwdDot);
  const wCross = smooth(-0.42 * kA, -0.18 * kA, sideOff);
  const wOn = wReach * wBack * wCross;
  if (wOn < 0.999) {
    const guard = pushOutCaps(
      [
        A.J.chest[0] + (fwdFlatA[0] * 0.34 + rightA[0] * sideA * 0.24 - spineA[0] * 0.1) * kA,
        A.J.chest[1] + (fwdFlatA[1] * 0.34 + rightA[1] * sideA * 0.24 - spineA[1] * 0.1) * kA,
        A.J.chest[2] + (fwdFlatA[2] * 0.34 + rightA[2] * sideA * 0.24 - spineA[2] * 0.1) * kA,
      ],
      rSurf,
      capsB,
      nB,
      capPad
    );
    pt = [guard[0] + (pt[0] - guard[0]) * wOn, guard[1] + (pt[1] - guard[1]) * wOn, guard[2] + (pt[2] - guard[2]) * wOn];
  }
  return { pt, pole };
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

// The nearest a point `p` comes to the segment a-b, the segment moved by
// (ox, oy) over the ground.
function nearSeg(p, a, b, ox, oy) {
  const ax = a[0] + ox;
  const ay = a[1] + oy;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const len = dx * dx + dy * dy + dz * dz;
  const t = len > 1e-9 ? clamp(((p[0] - ax) * dx + (p[1] - ay) * dy + (p[2] - a[2]) * dz) / len, 0, 1) : 0;
  return Math.hypot(ax + dx * t - p[0], ay + dy * t - p[1], a[2] + dz * t - p[2]);
}
// And the nearest two segments come to each other: p1-q1, and p2-q2 moved
// by (ox, oy) over the ground.
function nearSegs(p1, q1, p2, q2, ox, oy) {
  const d1 = sub(q1, p1);
  const d2 = sub(q2, p2);
  const r = [p1[0] - p2[0] - ox, p1[1] - p2[1] - oy, p1[2] - p2[2]];
  const a = d1[0] * d1[0] + d1[1] * d1[1] + d1[2] * d1[2];
  const e = d2[0] * d2[0] + d2[1] * d2[1] + d2[2] * d2[2];
  if (a < 1e-9) return nearSeg(p1, p2, q2, ox, oy);
  const c = d1[0] * r[0] + d1[1] * r[1] + d1[2] * r[2];
  let s = 0;
  let t = 0;
  if (e < 1e-9) s = clamp(-c / a, 0, 1);
  else {
    const f = d2[0] * r[0] + d2[1] * r[1] + d2[2] * r[2];
    const b = d1[0] * d2[0] + d1[1] * d2[1] + d1[2] * d2[2];
    const den = a * e - b * b;
    s = den > 1e-9 ? clamp((b * f - c * e) / den, 0, 1) : 0;
    t = (b * s + f) / e;
    if (t < 0) [t, s] = [0, clamp(-c / a, 0, 1)];
    else if (t > 1) [t, s] = [1, clamp((b - c) / a, 0, 1)];
  }
  return Math.hypot(r[0] + d1[0] * s - d2[0] * t, r[1] + d1[1] * s - d2[1] * t, r[2] + d1[2] * s - d2[2] * t);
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
  // How far on to the lens he is, moved (ox, oy): over 0, some part of him
  // is.
  function on(body, ox, oy) {
    let most = -Infinity;
    for (const [from, to, thick] of body) most = Math.max(most, thick + LENS.room - nearSegs(lo, hi, from, to, ox, oy));
    return most;
  }
  return {
    // list: the frame's players with their joints ({ p, x, y, J }); eyes:
    // the id of the player the camera sits in, and eye: where his eye is
    // drawn ([x, y, z], as the picture reports it); now: seconds. The men
    // in the way are moved: their joints, and x and y. Returns how many
    // (they are to be drawn again).
    clear(list, eyes, now, eye) {
      const me = eyes === undefined || eyes === null || !eye ? null : list.find((it) => it.p.id === eyes);
      if (!me) {
        who = null;
        was.clear();
        nearest = 0;
        return 0;
      }
      nearest = Infinity;
      if (who !== eyes || at === null || Math.abs(now - at) > LENS.trails) {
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
        const [dx, dy] = [it.J.pelvis[0] - eye[0], it.J.pelvis[1] - eye[1]];
        const far = Math.hypot(dx, dy);
        nearest = Math.min(nearest, far);
        const had = was.get(it.p.id);
        const before = had ? Math.hypot(had[0], had[1]) : 0;
        if (far > LENS.reach && !before) continue;
        let [ax, ay] = far > 1e-3 ? [dx / far, dy / far] : [0, 1];
        // (A man already being moved: the way he is being moved, coming
        // round to that.)
        if (before > 1e-3) {
          const way = Math.atan2(had[1], had[0]);
          const most = far > LENS.under ? LENS.turns * dt : 0;
          const to = way + clamp(angleDiff(Math.atan2(ay, ax), way), -most, most);
          [ax, ay] = [Math.cos(to), Math.sin(to)];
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
