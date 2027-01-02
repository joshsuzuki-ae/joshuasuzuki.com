// The strip sack as a replay shows it, held on the tape's last frame with
// every body standing still. The path is laid out once and is a plain
// function of time, so a paused frame holds and a cut resumes mid-way.
import { clamp, smooth, dot, sub, mix, along, unit, turn, cross, flipped, blendPose, pose as poseOf } from "./flight.js";
import { floorSize } from "./handling.js";
import { restHeight } from "./loose.js";
import { GRAVITY, UP, plainPose } from "./stage.js";
import { heldLength, broadcastBall } from "./ball-size.js";

// Seconds after the whistle: first bounce, second bounce, gathered in.
// The bounces fall where the sound of a strip sack puts them.
export const TOUCH = 0.45, KICK = 0.75, GATHERED = 1.15;
export const REST = 1.5;

const level = (v, fb = [0, 1, 0]) => unit([v[0], v[1], 0], fb);
const flat = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const bodyOf = (h, p) => h.chest || h.root || [p.x, p.y, 1.3];
// An arc from z0 to z1, lifted `lift` above the chord.
const arc = (z0, z1, u, lift) => z0 + (z1 - z0) * u + 4 * lift * u * (1 - u);
const bez = (a, m, b, w) => mix(mix(a, m, w), mix(m, b, w), w);
const STILL = [0, 0, 0];
// From a to b over T seconds, leaving at va and arriving at vb.
function hermite(a, va, b, vb, u, T) {
  const u2 = u * u, u3 = u2 * u;
  const p = 2 * u3 - 3 * u2 + 1, q = (u3 - 2 * u2 + u) * T, r = 3 * u2 - 2 * u3, s = (u3 - u2) * T;
  return [0, 1, 2].map((i) => a[i] * p + va[i] * q + b[i] * r + vb[i] * s);
}
const spinAt = (t) => 11 * (t < TOUCH ? t : TOUCH + 0.22 * (1 - Math.exp(-(t - TOUCH) * 4)));

// How far off the camera is (0 close up, 1 from the All-22 camera), by
// the share of the picture a true-size ball would fill.
export const farness = (c, p) => 1 - smooth(((c.full * c.view.perYard) / Math.max(1, c.away(p)) / c.view.pxH - 0.012) / 0.018);
// How large a loose ball is drawn from far off.
export const looseSize = (c, p) => Math.max(floorSize(c.full, c.away(p), c.view.perYard, c.view.pxH * 0.02, 1.9, 0.15), c.full * (1 + 0.5 * farness(c, p)));

// Where the recoverer holds the ball once it is his: { at, pose, size }.
export function gripFor(c, id, p, h) {
  const size = h.ballSize || heldLength(c.ballK, c.scale);
  if (h.ballPose) return { at: h.ball, pose: poseOf(h.ballPose.nose, h.ballPose.lace), size };
  const own = id === c.eyesId, face = Number.isFinite(p.facing) ? p.facing : Math.PI / 2;
  return { at: own ? [h.ball[0], h.ball[1], h.ball[2] - 0.025] : h.ball, pose: plainPose(face, own, true), size };
}

// Open turf beside the recoverer, in view of the camera.
function spotFor(c, { from, to, me, other, seed }) {
  const k = c.scale;
  const toward = level(sub(c.view.at, me), [0, -1, 0]);
  const side = level(sub(me, other), turn(toward, UP, seed % 2 ? 1.57 : -1.57));
  const near = [];
  for (const h of c.info.values()) {
    const b = h && (h.chest || h.ball);
    if (b && flat(b, me) < 4 * k) near.push({ b, hd: h.head || b });
  }
  let best = null, top = -Infinity;
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2 + (seed % 7) * 0.04, d = [Math.cos(a), Math.sin(a), 0];
    for (const reach of [1.15, 1.4]) {
      const p = [me[0] + d[0] * reach * k, me[1] + d[1] * reach * k, 0];
      let room = 2, hid = 0;
      for (const n of near) {
        room = Math.min(room, Math.min(flat(p, n.b), flat(p, n.hd)) / k);
        // A body between the spot and the camera hides it.
        const v = sub(n.b, p), on = (v[0] * toward[0] + v[1] * toward[1]) / k, off = Math.abs(v[0] * toward[1] - v[1] * toward[0]) / k;
        if (on > 0 && on < 2.6) hid += (1 - smooth((off - 0.25) / 0.4)) * (1 - on / 3.2);
      }
      let s = 2.2 * Math.min(room, 1) - 1.6 * hid;
      s += 1.1 * dot(d, side) + 0.5 * dot(d, toward) + 0.45 * Math.abs(d[0] * toward[1] - d[1] * toward[0]);
      s -= (0.4 * flat(p, from)) / k + (0.8 * flat(p, to)) / k + (reach > 1.2 ? 0.3 : 0);
      if (s > top) { top = s; best = p; }
    }
  }
  return best;
}

// The shared shape of a laid-out strip. place(t, end) -> point; the ball
// is gathered in from `gather` on.
function runner({ place, pose0, size0, big, end, across, gather, guard }) {
  const spun = (t) => ({ nose: turn(pose0.nose, across, spinAt(t)), lace: turn(pose0.lace, across, spinAt(t)) });
  const flip = dot(spun(gather).nose, end.nose) < 0;
  return {
    back: (t, grip) => place(Math.max(0, t), grip.at),
    // grip: gripFor() now. endSize: how large it rests.
    at(t, grip, endSize = grip.size) {
      const share = smooth((t - gather) / (GATHERED - gather));
      const raw = place(t, grip.at);
      const at = guard ? guard(raw, Math.max(1 - smooth(t / 0.15), share)) : raw;
      let pose = spun(t);
      if (share > 0) pose = blendPose(flip ? flipped(pose) : pose, grip.pose, share);
      const grow = size0 + (big - size0) * smooth(t / 0.25);
      const vel = along(STILL, sub(raw, place(Math.max(0, t - 0.02), grip.at)), 50);
      return { at, pose, size: grow + (endSize - grow) * share, share, vel, landed: t >= TOUCH };
    },
  };
}

// Through the quarterback's eyes the turf at his feet is out of sight, so
// the ball is knocked up in front of him. Lost, it is swept out of the
// picture on the rusher's side; kept, it bobs in front of him and drops
// back into his hands.
function laySeen(c, { from, pose0, size0, to, me, other, lost, seed }) {
  const { at: cam, f, r, u: up, half } = c.view;
  const lean = dot(sub(lost ? me : other, cam), r);
  const sgn = (Math.abs(lean) > 0.1 ? Math.sign(lean) : seed % 2 ? 1 : -1) * (lost ? 1 : -1);
  // A point `d` ahead, x and y in half-heights of the picture.
  const seen = (d, x, y) => along(along(along(cam, f, d), r, x * sgn * d * half), up, y * d * half);
  // It keeps the size it had in his hands.
  const big = broadcastBall(c.ballK, c.scale) ? c.full * 0.62 : size0;
  const across = unit(cross(level(f), UP), [1, 0, 0]);
  const guard = (at, free) => {
    const v = sub(at, cam);
    return Math.hypot(v[0], v[1], v[2]) < 0.45 ? mix(along(cam, unit(v, f), 0.45), at, free) : at;
  };
  const shared = { pose0, size0, big, end: to.pose, across, guard };
  if (lost) {
    const top = seen(1.5, 0.6, 0.35), out = seen(1.3, 2.5, -0.75), leave = 0.5;
    const mid = along(cam, unit(sub(mix(out, to.at, 0.5), cam), r), 1.1), round = [mid[0], mid[1], 0.5];
    const place = (t, end) => (t < leave ? bez(from, top, out, clamp(t / leave)) : bez(out, round, end, smooth((t - leave) / (GATHERED - leave))));
    return runner({ ...shared, place, gather: leave });
  }
  const top = seen(1.5, 0.3, 0.4), A = seen(1.5, 0.4, -0.38), B = seen(1.3, 0.2, -0.42);
  const T2 = KICK - TOUCH, vB = along(STILL, sub(B, A), 0.6 / T2), vA = along(STILL, vB, 1.5);
  const place = (t, end) => {
    if (t < TOUCH) return bez(from, top, A, clamp(t / TOUCH));
    if (t < KICK) {
      const w = (t - TOUCH) / T2;
      return along(hermite(A, vA, B, vB, w, T2), up, arc(0, 0, w, 0.45 * half));
    }
    return hermite(B, vB, end, STILL, clamp((t - KICK) / (GATHERED - KICK)), GATHERED - KICK);
  };
  return runner({ ...shared, place, gather: KICK });
}

// Lays out one strip.
// from, pose0, size0: the ball as it is knocked loose.
// to: gripFor() of the recoverer. me, other: the recoverer's body and the
// other man's in the hit. eyes: through the quarterback's eyes.
// Returns { at, back }.
export function layStrip(c, { from, pose0, size0, to, me, other, lost, eyes, seed }) {
  if (eyes) return laySeen(c, { from, pose0, size0, to, me, other, lost, seed });
  const k = c.scale;
  const A = spotFor(c, { from, to: to.at, me, other, seed });
  const far = farness(c, A);
  // The second bounce comes part of the way back in and off to the side
  // the camera sees, so the ball comes round without stopping dead.
  const home = level(sub(to.at, A), level(sub(me, A)));
  const run = level(sub(A, from), home), gap = flat(A, to.at);
  const swing = Math.min(0.3 * k, 0.3 * gap) * ((c.view.at[1] - A[1]) * home[0] - (c.view.at[0] - A[0]) * home[1] >= 0 ? 1 : -1);
  const B = [A[0] + home[0] * gap * 0.35 - home[1] * swing, A[1] + home[1] * gap * 0.35 + home[0] * swing, 0];
  const T2 = KICK - TOUCH, T3 = GATHERED - KICK;
  const pace = (a, b, T) => [(b[0] - a[0]) / T, (b[1] - a[1]) / T, 0];
  const v0 = pace(from, A, TOUCH / 1.3), vA = pace(from, B, KICK / 0.7), vB = pace(A, to.at, T2 + T3);
  const big = looseSize(c, A);
  const lift1 = ((GRAVITY * TOUCH * TOUCH) / 8) * k * (1 + 0.2 * far);
  const lift2 = ((GRAVITY * T2 * T2) / 8) * k * (1.3 + 0.4 * far);
  const lift3 = 0.12 * k;
  const across = unit(cross(run, UP), [1, 0, 0]);
  const floor = restHeight(turn(pose0.nose, across, spinAt(TOUCH)), big), floor2 = restHeight(turn(pose0.nose, across, spinAt(KICK)), big);
  const place = (t, end) => {
    let p, z;
    if (t < TOUCH) {
      const u = clamp(t / TOUCH);
      p = hermite(from, v0, A, vA, u, TOUCH);
      z = arc(from[2], floor, u, lift1);
    } else if (t < KICK) {
      const u = (t - TOUCH) / T2;
      p = hermite(A, vA, B, vB, u, T2);
      z = arc(floor, floor2, u, lift2);
    } else {
      const u = clamp((t - KICK) / T3);
      p = hermite(B, vB, end, STILL, u, T3);
      z = arc(floor2, end[2], smooth(u), lift3);
    }
    return [p[0], p[1], z];
  };
  return runner({ place, pose0, size0, big, end: to.pose, across, gather: KICK });
}
