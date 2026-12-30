// How the head turns through a play-action fake (see head-turn.js).
//
// Comfort first. Under center he opens toward the back and turns only as
// far as takes the defense out of the picture. He uses the time the play
// allows, so the turn stays slow, and comes home the way he went. Quick
// fakes and fakes from the gun get a glance. The look the player held at
// the snap is taken into the turn, and whatever he does with the look
// after that still moves the head.
import { DEG, clamp, lerp, smooth, tanOf } from "./track.js";

// far    degrees off downfield at full strength. With `away` (turning his
//        back on the defense) it is fitted to the defense and the lens,
//        up to `most`.
// top    degrees a second aimed for, at most
// fake   seconds the fake usually lasts; a longer one is shared out
// from   seconds after the snap the turn starts
// out    seconds to get round
// leave  seconds after the snap he starts back
// back   seconds to come back
// nod    degrees down at the top of the turn
const row = (o) => Object.freeze(o);
export const TURNS = Object.freeze({
  center: Object.freeze({
    boot: row({ away: true, far: 124, most: 134, top: 310, fake: 0.75, from: 0.02, out: 0.72, leave: 0.76, back: 0.9, nod: 4 }),
    deep: row({ away: true, far: 116, most: 122, top: 265, fake: 0.75, from: 0.02, out: 0.76, leave: 0.8, back: 0.94, nod: 4 }),
    long: row({ away: true, far: 118, most: 124, top: 265, fake: 1, from: 0.03, out: 0.86, leave: 0.96, back: 0.96, nod: 4 }),
    quick: row({ far: 50, fake: 0.45, from: 0.02, out: 0.4, leave: 0.43, back: 0.52, nod: 2.5 }),
  }),
  gun: Object.freeze({
    boot: row({ far: 45, fake: 0.75, from: 0.06, out: 0.42, leave: 0.54, back: 0.62, nod: 3.5 }),
    deep: row({ far: 35, fake: 0.75, from: 0.06, out: 0.38, leave: 0.48, back: 0.58, nod: 3.5 }),
    long: row({ far: 40, fake: 1, from: 0.06, out: 0.46, leave: 0.6, back: 0.64, nod: 3.5 }),
    quick: row({ far: 25, fake: 0.45, from: 0.04, out: 0.32, leave: 0.38, back: 0.44, nod: 3 }),
  }),
});

// Throws earn credit from this long before he is set, and the earliest
// recommended one comes this long before.
const CREDIT = 0.58, THROW = 0.18;
// The furthest round the turn takes the head, and with the player's look.
const FAR = 138 * DEG, MOST = 160 * DEG;
// Top speed of a glance, and how far past its aim a squeezed turn may go.
const GLANCE = 220 * DEG, SQUEEZE = 1.1;
// The shares of a move spent gathering speed and losing it.
const UP = 0.33, DOWN = 0.43;
const PEAK = 1 / (1 - (UP + DOWN) / 2);

const ramp = (x) => x * x * x * (1 - x / 2);
// A move from rest to rest: eased up to an even speed, then eased down
// a little longer.
export function glide(u) {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  if (u < UP) return PEAK * UP * ramp(u / UP);
  if (u > 1 - DOWN) return 1 - PEAK * DOWN * ramp((1 - u) / DOWN);
  return PEAK * (u - UP / 2);
}
// How far through a move it has covered the share `k`.
function through(k) {
  let lo = 0, hi = 1;
  for (let n = 0; n < 16; n++) { const m = (lo + hi) / 2; if (glide(m) < k) lo = m; else hi = m; }
  return hi;
}

// Half the width of the picture, in radians, through the lens view.js
// gives a picture of this shape (lensFor there).
export function halfWidth(aspect, fov = 66) {
  const a = aspect > 0 ? aspect : 16 / 9;
  let t = tanOf(fov);
  if (a < 1) {
    const wider = tanOf(54) / (tanOf(66) * a);
    if (wider > 1) t = Math.max(t, Math.min(tanOf(98), t * wider));
  }
  return Math.atan(t * a);
}
const upright = (a) => (a > 0 ? clamp((0.95 - a) / 0.4, 0, 1) : 0);

// How far round `way` the widest defender will be as the turn tops out.
// Edge rushers end near 66 degrees; a corner lined up wide can be further.
function widest(s, way, late) {
  const list = s && s.defense, q = s && (s.qbStart || s.qb);
  if (!list || !list.length || !q || !Number.isFinite(s.los) || !Number.isFinite(q.x)) return NaN;
  const y0 = s.los - 2;
  let most = 66 * DEG;
  for (const d of list) {
    if (!d || d.rush || !Number.isFinite(d.x) || !Number.isFinite(d.y)) continue;
    const b = Math.atan2((q.x - d.x) * way, Math.max(d.y - y0 - late, 1));
    if (b > most) most = b;
  }
  return most;
}

// Lets `x` through whole up to `knee`, then eases it toward `knee + room`.
function give(x, knee, room) {
  if (x <= knee) return x;
  if (room <= 1e-6) return knee;
  return knee + room * Math.tanh((x - knee) / room);
}
// max(x, 0) with the corner rounded over `w`.
const above = (x, w) => (x >= w ? x : x <= -w ? 0 : ((x + w) * (x + w)) / (4 * w));

const finite = (v, or = 0) => (Number.isFinite(v) ? v : or);
const pick = (o, key) => (o && Object.prototype.hasOwnProperty.call(o, key) ? o[key] : null);

// Whether there is a back close enough to fake to.
function near(play) {
  const rb = play.rb, s = play.s;
  if (!rb) return false;
  const q = s && (s.qbStart || s.qb), h = rb.home || rb;
  if (!q || !Number.isFinite(h.x) || !Number.isFinite(h.y) || !Number.isFinite(q.x)) return true;
  return Math.hypot(h.x - q.x, h.y - q.y) < 9;
}

// Which way the head opens, + left.
export function wayOf(play) {
  const look = finite(play.look), read = finite(play.read);
  const side = Math.sign(finite(play.side)) || Math.sign(finite(play.boot)) || 1;
  const reads = Math.abs(read) > 8 * DEG ? Math.sign(read) : 0;
  // Already looking well off to one side, he carries on that way.
  if (Math.abs(look) > 15 * DEG) return Math.sign(look);
  // An upright screen is about to be turned toward the reads.
  if (reads && upright(play.aspect) > 0.5) return reads;
  // On a quick fake the glance goes toward the man he will throw to.
  if (reads && play.stance === "center" && play.kind === "quick") return reads;
  if (play.stance === "gun" && !near(play)) return Math.sign(finite(play.boot)) || reads || side;
  return side;
}

// Everything decided at the snap. Angles are in the turn's own sense:
// positive the way the head opens.
export function planOf(play) {
  const T = play && pick(pick(TURNS, play.stance), play.kind);
  if (!T) return null;
  const gain = clamp(finite(play.gain, 1), 0, 1);
  if (!(gain > 0)) return null;
  const fake = clamp(finite(play.fake, T.fake) || T.fake, 0.2, 2);
  const set = clamp(finite(play.setTime, fake + 1.25) || fake + 1.25, fake + 0.5, 4);
  const aspect = play.aspect > 0 && Number.isFinite(play.aspect) ? play.aspect : 16 / 9;
  const tall = upright(aspect);
  const way = wayOf(play);
  const held = clamp(finite(play.look), -1.4, 1.4) * way;

  // Timing. Time a longer fake adds goes mostly into slower moves.
  const extra = clamp(fake - T.fake, 0, 0.6);
  const short = clamp(fake / T.fake, 0.6, 1);
  const from = T.from;
  let out = T.out * short + extra * 0.3;
  let back = T.back * short + extra * 0.2;
  let leave = from + (T.leave - from) * short + extra * (T.away ? 0.8 : 0.4);

  let full = T.far * DEG;
  if (T.away) {
    // The lens is still closing from 78 to 66 degrees under center.
    const fov = lerp(78, 66, smooth((from + out - 0.25) / 0.9));
    const edge = widest(play.s, way, play.kind === "long" ? 1.5 : 0.5);
    const half = halfWidth(aspect, fov);
    full = Number.isFinite(edge) ? edge + half + 4 * DEG : full + half - halfWidth(16 / 9, fov);
    full = clamp(full, lerp(110, 104, tall) * DEG, T.most * DEG);
  } else {
    // A glance covers about the same share of a narrower picture.
    full *= lerp(1, 0.7, tall);
    if (play.stance === "gun" && !near(play) && play.kind !== "boot") full *= 0.6;
  }

  // A full turn away ends at a place on the field. Anything less is a
  // swing from wherever the player looks.
  const fixed = T.away ? smooth((gain - 0.5) / 0.5) : 0;
  // At reduced strength straight downfield stays near the edge of the picture.
  const swing = full * (T.away ? gain * lerp(0.75, 1, fixed) : gain);
  const rel = held + swing * (1 - 0.4 * clamp(held / 1.2, 0, 1));
  let top = lerp(rel, Math.max(full, held + 0.6 * swing), fixed);
  top = Math.min(top, Math.max(held, FAR));
  let travel = top - held;

  const aim = T.away ? lerp(Math.min(T.top, 125), T.top, fixed) * DEG : GLANCE;
  const need = (PEAK * travel) / aim;
  out = Math.max(out, need);
  back = Math.max(back, need);
  leave = Math.max(leave, from + out);
  // A smaller turn takes a little less time, so it doesn't drift.
  if (T.away && fixed < 1) {
    const less = lerp(0.9, 1, fixed);
    leave -= out * (1 - less) * 0.5;
    out *= less; back *= less;
  }

  // The field is back in view before throws earn credit, and he is home
  // before the earliest recommended throw.
  const credit = Math.max(from + 0.4, set - CREDIT - 0.06);
  const home = Math.min(3, Math.max(from + 0.6, set - THROW - 0.12));
  const u = travel > 30 * DEG ? through(1 - (30 * DEG) / travel) : 0;
  const late = () => Math.max(leave + back - home, u ? leave + back * u - credit : -1);
  if (late() > 0) {
    leave = Math.max(from + out, leave - late());
    if (late() > 0) {
      const k = Math.min((home - from) / (out + back), u ? (credit - from) / (out + back * u) : 1);
      out *= k; back *= k;
      leave = from + out;
    }
  }
  // Squeezed for time, he turns less far.
  const reach = (aim * SQUEEZE * Math.min(out, back)) / PEAK;
  if (travel > reach) { travel = reach; top = held + travel; }

  // Through a pause at the top the head eases a few degrees back.
  const idle = Math.max(0, leave - from - out);
  const creep = Math.min(0.08, idle * 0.3);
  return {
    way, held, top, travel, fixed, tall, aim, from, out, leave, back, end: leave + back,
    creep, creepFrom: from + out - 0.12, creepFor: idle + 0.42,
    nod: T.nod * DEG * gain,
    release: play.stance === "center" ? 0.6 : 0.42,
  };
}

// Early returns: the top speed aimed for, the bounds in seconds and about
// how far the head may run on.
const HURRIES = {
  throw: { top: 450 * DEG, least: 0.24, most: 0.54, on: 12 * DEG },
  move: { top: 370 * DEG, least: 0.28, most: 0.66, on: 15 * DEG },
  choose: { top: 390 * DEG, least: 0.28, most: 0.6, on: 15 * DEG },
  down: { top: 320 * DEG, least: 0.3, most: 0.75, on: 18 * DEG },
  off: { top: 350 * DEG, least: 0.28, most: 0.7, on: 15 * DEG },
};
// Top speed of the host's settle over T, as a multiple of far / T, when
// it starts homeward at `r` times far / T.
const settlePeak = (r) => (r < 0 ? 1.875 - 0.47 * r : r < 1 ? 1.875 - 0.37 * r : Math.max(1.5, r));

export function createModel() {
  let P = null, was = 0, own = 0, drift = 0, now = 0;
  return {
    begin(play) {
      P = planOf(play);
      if (!P) return false;
      was = finite(play.look);
      own = drift = now = 0;
      return true;
    },
    step(i, out) {
      if (!P || !(i.t < P.end)) { out.done = true; return; }
      now = i.t;
      const look = finite(i.look, was);
      const moved = (look - was) * P.way;
      was = look;
      // On an upright screen a soft look is the game turning toward the
      // reads. Anywhere else it is the player's arrow keys.
      if (i.byHand === false && P.tall > 0.5) drift += moved; else own += moved;

      const ret = P.creep * smooth((i.t - P.creepFrom) / P.creepFor);
      const home = ret + (1 - ret) * glide((i.t - P.leave) / P.back);
      const k = glide((i.t - P.from) / P.out) * (1 - home);
      // The player's own look passes through whole, except that it eases
      // off before the head comes all the way round.
      const room = Math.max(0, MOST - P.top - Math.max(0, drift));
      const kept = own > 0 ? give(own, room * 0.5, room * 0.5) - own : 0;
      let off = k * P.travel;
      if (drift > 0) {
        // The game turning the same way is folded in: going out the head
        // follows whichever is further on, coming back it lands on the look.
        const w = Math.min(P.travel, 14 * DEG, drift * 2) + 1e-9;
        off = lerp(above(off - drift, w), k * above(P.travel - drift, w), smooth(home * 4));
      } else if (drift < 0) {
        // Turning the other way, part of it shows so the way home stays short.
        const most = Math.max(P.travel, (P.aim * P.back) / PEAK);
        off = k * give(P.travel - drift * 0.6, most, 8 * DEG);
      }
      out.yaw = (off + k * kept) * P.way;
      out.look = 1; // any share kept back is already in `yaw`
      out.on = k;
      out.pitch = -P.nod * smooth(k);
    },
    hurry(why, left, speed) {
      const H = pick(HURRIES, why) || HURRIES.off;
      const far = Math.abs(finite(left));
      if (!(far > 1e-3)) return H.least;
      const v = -clamp(finite(speed), -12, 12) * Math.sign(left); // + homeward
      let T = clamp((1.875 * far) / H.top, H.least, H.most);
      for (let n = 0; n < 4; n++) T = clamp((settlePeak((v * T) / far) * far) / H.top, H.least, H.most);
      // A press held until he may throw can take that long.
      if (why === "throw" && P && now < P.release) T = Math.max(T, Math.min(H.most, P.release - now + 0.15));
      if (v > 0) {
        // Already going home: never so slow that he runs past it.
        T = Math.min(T, (1.9 * far) / v);
      } else if (v < 0) {
        // Still going out: pull up before he runs on far.
        const soon = Math.max(0.2, H.on / (0.13 * -v));
        if (soon < T) {
          // Not at the price of a whip back.
          let lo = soon, hi = T;
          for (let n = 0; n < 10; n++) { const m = (lo + hi) / 2; if ((settlePeak((v * m) / far) * far) / m > H.top * 1.1) lo = m; else hi = m; }
          T = hi;
        }
      }
      return Math.max(0.1, T);
    },
  };
}
