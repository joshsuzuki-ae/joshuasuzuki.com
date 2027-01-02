// How fast the helmet camera may turn onto a throw, and how far off the
// middle a quick one is left (see watch.js and watch-open.js). Angles across
// the picture are shares of its half width, `room`.
import { DEG, clamp, lerp, smooth } from "./track.js";

// `top` radians a second is the fastest an ordinary turn goes and `push`
// how quickly it gathers and sheds that. Only a catch that would otherwise
// land outside the picture is turned to faster, up to `most`. A turn
// leaves a quick target up to `slack` off the middle, and up to `far` when
// the flight is too short to come round further.
export const TURN = Object.freeze({ top: 115 * DEG, most: 190 * DEG, narrow: 300 * DEG, push: 10, gain: 8, slack: 0.42, share: 0.6, far: 0.62, quick: 0.9, slow: 1.8, due: 0.9 });

// How far off the catch point to aim a throw `off` radians from where the
// head points (positive when the head is left of it), with `left` seconds
// until the catch and `flight` seconds in the air.
// How far off the middle a catch may be left at the most.
export const farFor = (room) => TURN.far * room * lerp(0.75, 1, smooth((room - 0.45) / 0.25));

export function leaveFor(off, left, flight, room, calm = false) {
  const a = Math.abs(off);
  const quick = 1 - smooth((flight - TURN.quick) / (TURN.slow - TURN.quick));
  const easy = Math.min(a * TURN.share, TURN.slack * room * quick * (calm ? 1.15 : 1));
  // What an unhurried turn covers before the ball comes down.
  const t = Math.max(0, left * TURN.due);
  const reach = TURN.top * Math.max(0, t - TURN.top / TURN.push);
  const need = clamp(a - reach, 0, farFor(room));
  return (off < 0 ? -1 : 1) * Math.max(easy, need);
}

// The fastest to turn through `a` radians so that `must` of them are
// covered in `left` seconds.
// A narrow picture (`room` under `wide`) has less of the field in it to
// begin with, so its ceiling is higher.
export function topFor(must, left, calm = false, room = 0.8) {
  const t = Math.max(0.25, left);
  const narrow = 1 - smooth((room - 0.45) / 0.25);
  const need = (Math.max(0, must) / t) * lerp(1.35, 2, narrow);
  const most = lerp(TURN.most, TURN.narrow, narrow);
  return clamp(need, TURN.top * (calm ? 0.85 : 1), most);
}

// The speed a turn toward `off` may set off with: little of one going the
// other way.
export const setOff = (v, off) => (v * off < 0 ? clamp(v, -0.8, 0.8) : clamp(v, -TURN.narrow, TURN.narrow));

// One step of a turn toward `goal` (moving at `gv`), no faster than `top`.
// `k` has x and v. It gathers speed gently and sheds it in time to arrive.
export function swing(k, goal, gv, dt, top, push = TURN.push) {
  if (!(dt > 0)) return k.x;
  const n = Math.max(1, Math.ceil(dt * 120 - 1e-6));
  const h = dt / n;
  const acc = push * Math.max(1, top / TURN.top) ** 1.5;
  const gain = TURN.gain * Math.max(1, top / TURN.top);
  const was = k.v;
  for (let i = 1; i <= n; i++) {
    const e = goal - gv * (dt - i * h) - k.x;
    const a = Math.abs(e);
    // (Braking at a little under the push leaves room to round off.)
    const brake = acc * 0.7;
    const lag = brake / gain;
    const sp = Math.min(top, gain * a, Math.sqrt(lag * lag + 2 * brake * a) - lag);
    const want = clamp(gv + (e < 0 ? -sp : sp), -top, top);
    // (Going the wrong way, it pulls up harder.)
    const lim = (k.v * want < 0 ? 2 * acc : acc) * h;
    const dv = clamp(want - k.v, -lim, lim);
    k.v += dv;
    k.x += k.v * h;
  }
  k.a = (k.v - was) / dt;
  return k.x;
}

// The lens a wide turn is watched through: held open while the target is
// still well off the middle.
export const openFor = (fov, was, off, room) => lerp(fov, Math.max(fov, Math.min(was, 72)), smooth((Math.abs(off) / room - 0.25) / 0.4));
