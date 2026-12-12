import { DIM, solve, buildOf, hashId } from "./rig.js";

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
//   throw, catch       on the release, and on the ball's arrival
//   dive               the tackler leaving his feet at the whistle
//   fallFront          the man tackled and his tackler coming down on their
//                      fronts, and lying there
//   fallBack           the quarterback sacked, onto his back
//
// What nobody has recorded for free, and so stays the eased pose alone: the
// stances with a hand on the ground, the snap, the handoff and the mesh, a
// man knocked down and back up within the play, and everything a blocker's
// or a rusher's arms do (they are aimed at the man in front of him, which
// no recording could know). A take played faster than it was walked is
// given a longer step instead of quicker feet (see gait).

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

// The upper body of `up` (turned `twist` radians to his left) set on the hips
// of `low`, mixed in by `k`.
function wear(low, up, twist, k) {
  const c = Math.cos(twist);
  const s = Math.sin(twist);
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
  return low;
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

// Legs swinging `k` times as far from under the hips, fore and aft.
function reachOut(P, k) {
  if (k <= 1.001) return P;
  for (const [hip, ...rest] of LEGS) for (const i of rest) P[i * 3] = P[hip * 3] + (P[i * 3] - P[hip * 3]) * k;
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

const STILL = { stand: 1, wait: 1 };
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
const FIXED = { down: 1, load: 1, ride: 1, mesh: 1, flip: 1, three: 1, huddle: 1, huddleQb: 1, qbUnder: 1, qbGun: 1, rb: 1, wr: 1, lb: 1, db: 1 };
// How long the tackler's dive lasts, and how long a man takes to go from
// his feet to the turf: a little over half a second, picking up speed.
const DIVE = 0.3;
const FALL = 0.56;

// The points pitched forward by `angle` about the line across his ankles,
// on the turf: a man going over his own feet.
function topple(P, angle) {
  const ax = (P[8 * 3] + P[12 * 3]) / 2;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  for (let i = 0; i < N; i++) {
    const x = P[i * 3] - ax;
    const z = P[i * 3 + 2];
    P[i * 3] = ax + x * c + z * s;
    P[i * 3 + 2] = Math.max(0, z * c - x * s);
  }
  return P;
}

export function createCaptured(lib) {
  const { clips, sample } = lib;
  const recs = new Map();
  const A = new Float32Array(N * 3);
  const B = new Float32Array(N * 3);
  const C = new Float32Array(N * 3);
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
    return reachOut(sample(name, r.ph * clips[name].seconds, out), g.reach);
  }

  // it: { p, pose, x, y, build, v } from the scene; ctx: { state, deadFor,
  // replay, fallers, snap }. Returns the joints to draw him from.
  function joints(it, ctx, now, scale) {
    const { p, pose } = it;
    const state = ctx.state;
    const build = it.build || (it.build = buildOf(p));
    let r = recs.get(p.id);
    if (!r) {
      r = { t: now, x: it.x, y: it.y, ph: (hashId(p.id) % 97) / 97, idle: (hashId(p.id) % 53) / 13, sp: 0, drive: 0, key: "", from: new Float32Array(N * 3), fade: 1, out: new Float32Array(N * 3), has: false, stood: null };
      recs.set(p.id, r);
    }
    const dt = clamp(now - r.t, 0, 0.1);
    const moved = Math.hypot(it.x - r.x, it.y - r.y);
    const jump = moved > 1.5 || ctx.snap;
    r.t = now;
    r.x = it.x;
    r.y = it.y;
    // How fast he is going, and which way. The simulation stops at the
    // whistle and leaves everyone the speed he had: drawn, he comes to a
    // stand in under half a second, as motion.js has him. A man the picture
    // runs on after it (it.v, yards a second) goes as he is drawn.
    const after = state.phase === "dead" && !ctx.replay ? Math.max(0, 1 - (ctx.deadFor || 0) * 2.2) : 1;
    const vx = it.v ? it.v[0] : (p.vx || 0) * after;
    const vy = it.v ? it.v[1] : (p.vy || 0) * after;
    const speed = Math.hypot(vx, vy);
    r.sp += (speed - r.sp) * (jump ? 1 : 1 - Math.exp(-dt * 12));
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
    let key = "base";

    const ti = state.throwInfo;
    const going = kind === "down" && pose.role !== "floored" && ctx.fallers && ctx.fallers.has(p.id);
    if (!going) r.stood = null;
    if (kind === "throw" || kind === "load") {
      // The throw, with its release on the simulation's.
      const c = clips.throw;
      const since = kind === "throw" && ti ? state.t - ti.t : -0.14;
      sample("throw", c.mark + since, P);
      key = "throw";
    } else if (going) {
      // Going to the ground at the whistle, timed from it.
      const u = Math.max(0, ctx.deadFor || 0);
      if (!r.stood) r.stood = new Float32Array(r.has ? r.out : P);
      if (pose.role === "sacked") {
        // The quarterback sacked sits down where he stands and goes onto
        // his back.
        sample("fallBack", u, P);
        key = "fallBack";
      } else {
        // The man tackled is toppled forward off his feet from however he
        // stood, and the man who tackled him from a dive at him. Both come
        // down the way the recorded fall's man does, and lie as he lay.
        // (Only the end of a forward fall is recorded: its man jumped.)
        const tackler = pose.role === "tackler";
        if (tackler) {
          sample("dive", (Math.min(u, DIVE) / DIVE) * clips.dive.seconds, P);
          // The dive was run at full speed and carries its man a yard and
          // more. He is on his man already: he keeps little of it.
          const dx = P[PELVIS * 3] * 0.85;
          const dy = P[PELVIS * 3 + 1] * 0.85;
          for (let i = 0; i < N; i++) {
            P[i * 3] -= dx;
            P[i * 3 + 1] -= dy;
          }
        } else P.set(r.stood);
        topple(P, (tackler ? 0.9 : 1.46) * Math.pow(clamp(u / FALL, 0, 1), 1.6));
        const w = smooth(FALL - 0.26, FALL - 0.02, u);
        if (w > 0) mix(P, sample("fallFront", Math.max(0, u - (FALL - 0.2)), B), w);
        key = "fall";
      }
    } else if (SHIFTS[kind] && state.phase === "presnap") {
      // Set, and alive: the recorded stance's shifting laid over his own.
      r.idle += dt;
      sample("ready", r.idle, B);
      for (let i = 0; i < N * 3; i++) P[i] += (B[i] - settle[i]) * SHIFT;
      key = "ready";
    } else if (!FIXED[kind] && live) {
      // A standing man breathes and shifts his weight.
      if (STILL[kind]) {
        r.idle += dt;
        mix(P, sample("idle", r.idle, B), 1 - smooth(0.3, 1.0, r.sp));
      }
      // Strides: the clip for the way he is moving, advanced by the ground
      // he covers, so a slowed or frozen play slows or freezes his legs.
      const close = !!CLOSE[kind];
      const w = close ? smooth(0.25, 0.9, r.sp) : smooth(0.5, 1.5, r.sp);
      if (w > 0) {
        let L;
        if (Math.abs(dR) > 0.72 && dF > -0.5) L = step(r, dR > 0 === clips.side.dirR > 0 ? "side" : "sideOther", moved, scale, jump, B);
        else if (dF < -0.35) L = step(r, p.side === "D" || kind === "block" ? "backLow" : "back", moved, scale, jump, B);
        else {
          const fast = smooth(3.4, 6.6, r.sp);
          const stride = strideOf(clips.jog) + (strideOf(clips.run) - strideOf(clips.jog)) * fast;
          // A man with his hands on another, driving him, goes on the legs
          // of a man pushing; free of him, or running, on a runner's.
          r.drive += ((close && pose.engaged ? 1 : 0) - r.drive) * (jump ? 1 : 1 - Math.exp(-dt * 8));
          const drive = r.drive * (1 - smooth(1.8, 3.2, r.sp));
          if (!jump) r.ph += moved / scale / (drive > 0.5 ? gait(clips.push, r.sp).stride : stride);
          L = sample("jog", r.ph * clips.jog.seconds, B);
          if (fast > 0) mix(L, sample("run", r.ph * clips.run.seconds, C), fast);
          if (drive > 0) mix(L, reachOut(sample("push", r.ph * clips.push.seconds, C), gait(clips.push, r.sp).reach), drive);
        }
        // The ball stays where he carries it, and his hands on the man he
        // has: his own upper body on the recorded legs.
        if (HELD[kind]) wear(L, P, 0, 1);
        mix(P, L, w);
      }
      // The catch: recorded hands to the ball, turned toward it, landing on
      // the moment it arrives.
      const ball = state.ball;
      if (kind === "catch" && ball.state === "air" && ball.T) {
        const tta = ball.T - (state.t - ball.releaseT);
        const k = smooth(0, 1, 1 - (tta - 0.04) / 0.42);
        const turn = clamp(angleDiff(Math.atan2(ball.y - p.y, ball.x - p.x), face), -1.2, 1.2);
        wear(P, sample("catch", clips.catch.mark - Math.max(0, tta), B), turn, k);
      }
    }

    // A change of what is playing is faded, not cut.
    if (key !== r.key) {
      if (r.has && !jump) {
        r.from.set(r.out);
        r.fade = 0;
      }
      r.key = key;
    }
    if (jump) r.fade = 1;
    if (r.fade < 1) {
      r.fade = Math.min(1, r.fade + dt / 0.16);
      mix(r.from, P, smooth(0, 1, r.fade), r.out);
    } else r.out.set(P);
    r.has = true;
    return place(r.out, it.x, it.y, face, scale * build.h, build);
  }

  return { joints };
}
