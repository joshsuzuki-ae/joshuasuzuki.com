// How the football's drawn size moves between the hands and the air.
// Close up it stays one object of one size. Only a ball that looks small
// in the picture grows in flight, and slowly enough to go unnoticed.
// Held sizes come in from the caller or from ball-size.js.
import { clamp, smooth } from "./flight.js";
import { TRUE_LENGTH, heldLength } from "./ball-size.js";

// From `a` to `b` at an even rate of growth.
export const between = (a, b, k) => (k <= 0 ? a : k >= 1 ? b : a * Math.pow(b / a, k));
// An ease that spends most of its time at a steady pace.
const even = (t) => { const u = clamp(t); return 0.4 * u + 0.6 * u * u * (3 - 2 * u); };

// ------------------------------------------------------------------- snap

// Size of a long snap coming at the eye, `k` (0..1) of the way from the
// center to the hands. It keeps nearly all its size on the way and takes
// up the held size over the last stretch, where it grows fastest on
// screen, so that growth is spread more evenly. A large change starts
// sooner, which bounds how much it changes in one frame.
export function snapSize(from, held, k) {
  const late = clamp(0.9 / Math.max(1e-6, Math.abs(Math.log(held / from))), 1, 5);
  return between(from, held, Math.pow(clamp(k), late));
}

// ---------------------------------------------------------------- handoff

// Seconds over which a ball passed from hand to hand takes up the size
// its new holder has for it.
export function passOver(from, to, least) {
  const by = Math.abs(Math.log(to / from));
  return by < 1e-3 ? least : Math.max(least, clamp(0.25 + 1.6 * by, 0.35, 0.7));
}
// The same for a caught ball, which the hands close on sooner.
export const catchOver = (from, to, least) => Math.max(least, Math.min(0.45, 0.25 + 0.6 * Math.abs(Math.log(to / from))));

// ----------------------------------------------------------------- flight

// What First Person asks for at the top of a flight (flightScale in
// fp/js/view.js), and its ramp `since` seconds into a throw of `T`.
const ASKED = 1.5;
function askedAt(since, T) {
  const ramp = Math.min(0.25, T / 3);
  return 1 + (ASKED - 1) * smooth(since / ramp) * smooth((T - since) / ramp);
}

// The most this throw asks to be enlarged by. A caller that ramps its
// request up and down is read for the top of that ramp. Until the ramp
// has risen far enough to tell, it is taken for First Person's.
function peakOf(c, shot, since) {
  if (shot.peak !== undefined) return shot.peak;
  const k = c.ballK / c.scale, want = askedAt(since, c.b.T);
  if (Math.abs(k - want) > 0.03) return (shot.peak = Math.max(1, k));
  if (want > 1.04) return (shot.peak = ASKED);
  return ASKED;
}

const reachOf = (shot) => {
  if (shot.reach === undefined) { const a = shot.arc.at(0), b = shot.arc.at(shot.arc.T); shot.reach = Math.hypot(b[0] - a[0], b[1] - a[1]); }
  return shot.reach;
};

// A very short throw gets none of the help; it fades in from there.
const longEnough = (span, far) => smooth((span - 0.18) / 0.17) * smooth((far - 4.5) / 4);
// 1 on a quick throw, 0 on one long enough to take its time.
const quickness = (span) => 1 - smooth((span - 0.5) / 0.3);

// Share of the picture's height a ball `size` long fills `away` yards off.
const shareOf = (view, size, away) => (view.perYard > 0 && view.pxH > 0 ? (size * view.perYard) / Math.max(away, 0.5) / view.pxH : 1);

// How much a flying ball seen from outside is helped, 0..1, by how large
// its true size looks. Below FAR of the picture's height, as in the wide
// All-22 view, it gets all the help. Above NEAR, where a player fills a
// fifth of the picture, it gets none.
const FAR = 0.019, NEAR = 0.032;
export const helpFor = (share) => 1 - smooth((share - FAR) / (NEAR - FAR));

// Seconds a thrown ball keeps its held size out of the hand, the pace at
// which it grows and shrinks (log size a second), and the longest either
// takes.
const CLEAR = 0.04, PACE = 1.1, LONGEST = 0.5;

// Log growth of a ball `t` seconds into a flight of `span` that would
// like to grow by `by` and give `back` (0..1) of that up again before it
// arrives. A flight too short for all of it gets what fits at that pace.
export function flightGrowth(t, span, by, back = 1) {
  const room = span - CLEAR;
  if (room <= 0 || by <= 1e-6) return 0;
  // A quick throw seen small may grow faster.
  const pace = PACE * (1 + quickness(span));
  const both = 1 + back, most = (pace * room) / both, g = Math.min(by, most);
  const up = Math.min(Math.max(0.3, g / pace), LONGEST, room / both), down = Math.min(Math.max(0.3 * back, (g * back) / pace), LONGEST, room - up);
  const rise = even((t - CLEAR) / up), fall = down > 1e-4 ? even((span - t) / down) : 1;
  return g * rise * (1 - back * (1 - fall));
}

// Drawn length in flight seen from outside. `s1`: its size in the hands
// that wait for it. `taken`: 0..1, whether anyone is there to take it.
export function outsideFlight(c, shot, F, at, s1, taken) {
  const { scale, view, away, readable } = c, { since, tt, span, flip, end } = F;
  const base = between(shot.s0, s1, even(tt / span)), peak = peakOf(c, shot, since);
  if (flip) return base;
  const long = longEnough(span, reachOf(shot) / scale);
  if (long <= 0) return base;
  const truth = heldLength(scale, scale), there = shareOf(view, truth, away(end));
  // Judged by the nearer of the ball and the place it comes down, so a
  // shot framed on the receiver shows a true-size ball all the way in.
  const help = helpFor(Math.max(shareOf(view, truth, away(at)), there));
  if (help <= 0) return base;
  // Far off, even a ball asked for at true size gets some help.
  const ask = Math.max(peak, 1.3);
  const top = readable(Math.max(base, truth * (1 + (ask - 1) * help)), at, false);
  const by = Math.log(Math.max(1, top / base)) * long;
  // Seen small where it arrives, it keeps some of its help into the hands.
  const keep = Math.max(0.5 * (1 - smooth((there - 0.012) / 0.012)), 0.65 * quickness(span) * help);
  return base * Math.exp(flightGrowth(tt, span, by, taken * (1 - keep)));
}

// Yards from the eye at which a thrown ball starts to grow, and how fast
// it may grow with distance after that: at 0.7 it shrinks on screen at
// no less than three tenths of the true rate.
const LEAVE = 0.8, RATE = 0.7;
// Seconds it keeps its held size out of the hand, and over which it then
// takes up its flying size, however fast it leaves.
const EYES_CLEAR = 0.03, EYES_RISE = 0.33;
// From the eyes a throw is ordinary sooner than seen from outside.
const eyesLong = (span, far) => smooth((span - 0.16) / 0.2) * smooth((far - 4.8) / 4);

// Log growth allowed `away` yards from the eye, easing in.
function recede(away) {
  const x = RATE * Math.log(Math.max(away, LEAVE) / LEAVE), e = 0.06;
  return x < 2 * e ? (x * x) / (4 * e) : x - e;
}
// The lesser of two growths, rounded where they meet.
function lesser(a, b, k = 0.1) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(0, Math.min(a, b) - h * h * k * 0.25);
}

// How far (0..1) a ball thrown from the eye has gone from its held size
// to the size in the hands that wait for it. A long throw waits until it
// is clear of the hand. A short throw spends most of the change early, in
// step with how fast it recedes, which softens how abruptly it shrinks on
// screen, and is done by the catch.
function settleShare(tt, span, grows, long) {
  const over = Math.max(span, 0.25), late = even((tt - EYES_CLEAR) / over);
  if (long >= 1) return late;
  const u = clamp(tt / over);
  // The share of its shrinking on screen a ball has done `u` of the way
  // out to three and a half times its distance at release.
  const early = grows ? Math.log(1 + 2.5 * u) / Math.log(3.5) : even(u);
  return early + (late - early) * long;
}

// The same for a shovel, which stays close to the eye all the way. It
// keeps the size it was let go at, takes up part of the change late in
// the flight and leaves the rest to the catch.
const SHOVEL_HOLD = 0.35, SHOVEL_FLOWN = 0.5;
function shovelShare(tt, span) {
  const u = clamp((tt / Math.max(span, 0.2) - SHOVEL_HOLD) / (1 - SHOVEL_HOLD));
  return SHOVEL_FLOWN * u * u * (2 - u);
}

// Seconds a throw from the eye waits before it grows: until its path has
// carried it clear of where it was let go. Found once, at release.
function waitOf(c, shot, span) {
  if (shot.wait !== undefined) return shot.wait;
  const d0 = c.away(shot.path.at(shot.lag)), n = 32, at = (i) => c.away(shot.path.at(shot.lag + (span * i) / n));
  let i = 1;
  while (i < n && at(i) < d0 * 1.02) i++;
  // A path that sets off outward is clear at once.
  const t = (span * (i - 1)) / n;
  return (shot.wait = t < 0.02 ? 0 : t);
}

// Drawn length in flight of a ball thrown from the viewer's own hand.
export function eyesFlight(c, shot, F, at, s1, taken) {
  const { scale, away, readable } = c, { since, tt, span, left, flip, end } = F;
  const peak = Math.max(ASKED, peakOf(c, shot, since)), long = flip ? 0 : eyesLong(span, reachOf(shot) / scale);
  const grows = s1 > shot.s0;
  // What a delayed start leaves over goes to the catch.
  const wait = grows && long < 1 && !flip ? waitOf(c, shot, span) : 0;
  if (flip && grows) return between(shot.s0, s1, shovelShare(tt, span));
  const base = between(shot.s0, s1, settleShare(tt - wait * (1 - long), span - wait * (1 - long), grows, long));
  if (long <= 0) return base;
  const full = TRUE_LENGTH * scale * peak, by = Math.log(Math.max(1, full / base)) * long;
  // Eases in, so nothing is added while it is still large on screen. A
  // quick throw sets off sooner.
  const quick = quickness(span), clear = EYES_CLEAR * (1 - 0.5 * quick);
  const u = clamp((tt - clear) / Math.min(EYES_RISE, Math.max(0.24, span * 0.55))), rise = 0.25 * u + 0.75 * smooth(u) + quick * 0.4 * (u - smooth(u));
  // Past that it grows only as far as staying readable asks.
  const more = Math.log(readable(full, at, true) / full) * long * rise;
  const g = lesser(recede(away(at) / scale), by) * rise + more;
  // Far off it stays readable; the catch takes up the rest.
  const far = away(end) / scale, keep = Math.max(0.8 * clamp((far - 5) / 15), 0.5 * quick * clamp((far - 4) / 6));
  const back = taken * (1 - keep);
  return base * Math.exp(g * (1 - back * (1 - even(left / Math.min(0.3, span * 0.4)))));
}

// Drawn length of a missed ball seen from the eye: true size close by,
// a little larger far off.
export const eyesLoose = (scale, away) => TRUE_LENGTH * scale * (1 + 0.25 * smooth((away / scale - 4) / 10));

// A very short throw from a hand held out ahead of where the arc starts
// would first come back toward the eye and swell on screen. Its path is
// kept no nearer the eye than it was let go, along the same line of
// sight. `path` as drawnPath() gives.
const HOLD_OFF = 0.3;
export function outward(c, path) {
  const E = c.view.at.slice(), { lag, span, T } = path;
  const off = (p) => Math.hypot(p[0] - E[0], p[1] - E[1], p[2] - E[2]);
  const r0 = off(path.at(lag)), r1 = off(path.at(T));
  if (r0 < 0.2 || r1 < r0 * 1.3) return path;
  let near = r0;
  for (let i = 1; i < 16; i++) near = Math.min(near, off(path.at(lag + (span * i) / 16)));
  if (near > r0 - 0.005) return path;
  const most = HOLD_OFF * c.scale;
  return {
    ...path,
    at(t) {
      const p = path.at(t), u = clamp((t - lag) / span), r = off(p);
      if (u <= 0 || u >= 1 || r >= r0 || r < 1e-3) return p;
      const k = 1 + (Math.min(r0 - r, most) * (1 - smooth((u - 0.6) / 0.4))) / r;
      return [E[0] + (p[0] - E[0]) * k, E[1] + (p[1] - E[1]) * k, E[2] + (p[2] - E[2]) * k];
    },
  };
}

// A shovel from a hand held out ahead of where the arc starts would hang
// near the eye while that lead melts away. The lead along the flight is
// given up evenly over the whole flight instead, so the ball travels at
// one pace from hand to hand. It leaves and arrives at the same points.
// `path` as drawnPath() gives, with `offset` melting over `over` seconds.
export function leadOn(path, arc, offset, over) {
  const { lag, span } = path, v = arc.vel(0), speed = Math.hypot(v[0], v[1]);
  if (speed < 1e-3 || span < 1e-3) return path;
  const dx = v[0] / speed, dy = v[1] / speed;
  const lead = Math.min(offset[0] * dx + offset[1] * dy, 0.5 * speed * arc.T);
  if (lead <= 0) return path;
  const melt = Math.max(1e-6, Math.min(span, over));
  // What is added to the lead drawnPath() leaves, and its rate.
  const more = (f) => { const w = 1 - clamp(f / melt); return lead * (1 - clamp(f / span) - w * w); };
  const rate = (f) => { const w = 1 - clamp(f / melt); return f >= span ? 0 : lead * ((2 * w) / melt - 1 / span); };
  const flown = (t) => clamp(t - lag, 0, span);
  return {
    ...path,
    at(t) { const p = path.at(t), f = flown(t); if (f > 0 && f < span) { const m = more(f); p[0] += dx * m; p[1] += dy * m; } return p; },
    vel(t) { const q = path.vel(t), r = rate(flown(t)); return [q[0] + dx * r, q[1] + dy * r, q[2]]; },
  };
}
