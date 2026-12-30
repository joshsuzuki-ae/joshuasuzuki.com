// How a play called back by a penalty is shown and heard. The catch and the
// run happened, so bodies, cameras and the sounds of contact follow the
// completion kept in `result.calledBack` (js/sim/screen-rules.js). Whoever
// celebrates or marks yardage keeps reading `result` itself.
// Only snaps with setup.screenRules carry any of this. No imports here.

const played = new WeakMap();

// Whether `r` is a penalty that wiped out a completion.
export const calledBack = (r) => !!r && r.kind === "penalty" && !!r.calledBack;

// The play as it ran on the field. Every other result comes back as it is.
// The copy keeps `td`, `oob` and `yards` for where and how the run ended,
// and carries `penalty` so that nothing marks or cheers it.
export function asPlayed(r) {
  if (!calledBack(r)) return r;
  const was = r.calledBack;
  let out = played.get(r);
  // (The flow may still mark a catch on the goal line as a touchdown.)
  if (!out || out.td !== was.td || out.yards !== was.yards) {
    out = { ...was, t: r.t, timeToThrow: r.timeToThrow, penalty: r.penalty || { foul: r.why } };
    played.set(r, out);
  }
  return out;
}

// The judgment on a flagged throw, or null.
export function flagCall(s) {
  const call = s && s.throwInfo && s.throwInfo.screen;
  return call && call.flag ? call : null;
}

// When the flag came down, in seconds since the snap, or null.
export function flagTime(s) {
  if (!flagCall(s)) return null;
  const events = s.events || [];
  for (let i = events.length - 1; i >= 0; i--) if (events[i].kind === "flag") return events[i].t;
  if (Number.isFinite(s.yacStart)) return s.yacStart;
  const b = s.ball;
  return b && Number.isFinite(b.releaseT) && Number.isFinite(b.T) ? b.releaseT + b.T : null;
}

const WIDTH = 160 / 3;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const FLAG_CLOTH = Object.freeze({ color: "#ffd21f", fold: "#d9a400", knot: "#ffe866", ink: "#1a1400" });
const LANDS = 0.3; // seconds the thrown flag takes to come to rest
const RINGS = 1.1; // seconds the ring round it takes to fade

// Where the flag lies: beside the block that drew it, a step toward the
// nearer sideline and back toward the line, clear of the two men. Field
// yards, so a later line of scrimmage laid over `s` leaves it be.
export function flagSpot(s) {
  const call = flagCall(s);
  if (!call) return null;
  const R = s.screen && s.screen.rules;
  const c = R && R.contacts && R.contacts[call.by];
  let x, y;
  if (c && Number.isFinite(c.x) && Number.isFinite(c.y)) ({ x, y } = c);
  else {
    const at = s.catchPoint || (s.ball && s.ball.target);
    if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return null;
    x = at.x;
    y = at.y - (call.pass || 0) + (call.contact || 0);
  }
  const out = x < WIDTH / 2 ? -1 : 1;
  return { x: clamp(x + out * 1.5, 1.2, WIDTH - 1.2), y: clamp(y - 1.1, -8, 108), out };
}

// The flag as it shows at one moment, or null. `phase` and `t` are the
// moment shown: a replay carries the finished play's judgment.
// { x, y, out, size (0..1 as it lands), ring (0..1 as it fades, 1 done) }
export function flagAt(s, phase = s && s.phase, t = s && s.t) {
  if (phase !== "yac" && phase !== "dead") return null;
  const spot = flagSpot(s);
  if (!spot) return null;
  const t0 = flagTime(s);
  const age = phase === "dead" || t0 === null || !Number.isFinite(t) ? RINGS : Math.max(0, t - t0);
  const k = clamp(age / LANDS, 0, 1);
  // It slides the last yard in from the sideline.
  const left = (1 - k) * (1 - k);
  return { x: spot.x + spot.out * 1.2 * left, y: spot.y, out: spot.out, size: 0.55 + 0.45 * (1 - left), ring: clamp(age / RINGS, 0, 1) };
}

// The cloth's outline in yards: a knotted end and a tail fanned out from
// it, lying at a slant. Larger than life so that it reads from the pocket.
export function flagShape(f, scale = 1) {
  const k = 1.25 * f.size * clamp(scale, 1, 2);
  const a = f.out > 0 ? 2.75 : 0.39;
  const ux = Math.cos(a), uy = Math.sin(a);
  const at = (u, v) => ({ x: f.x + (ux * u - uy * v) * k, y: f.y + (uy * u + ux * v) * k });
  return {
    k,
    knot: { ...at(-0.55, 0), r: 0.2 * k },
    neck: [at(-0.5, 0), at(-0.15, 0.02)],
    neckW: 0.16 * k,
    tail: [at(-0.2, 0), at(0.25, 0.08), at(0.7, -0.02)],
    tailW: 0.56 * k,
    fold: [at(0.0, -0.08), at(0.3, 0.0), at(0.58, -0.1)],
    foldW: 0.1 * k,
  };
}

// Lays the flag down through the calls of turf-art.js.
export function drawFlag(art, s, scale = 1) {
  const f = flagAt(s);
  if (!f) return false;
  const g = flagShape(f, scale), C = FLAG_CLOTH, edge = 0.12 * g.k;
  if (f.ring < 1) art.ring(f.x, f.y, (0.8 + 1.6 * f.ring) * g.k, 0.12 * g.k, C.color, 0.8 * (1 - f.ring), 28);
  art.line(g.tail, C.ink, g.tailW + edge, 0.55);
  art.line(g.neck, C.ink, g.neckW + edge, 0.55);
  art.disc(g.knot.x, g.knot.y, g.knot.r + edge / 2, C.ink, 0.55, 14);
  art.line(g.tail, C.color, g.tailW, 1);
  art.line(g.neck, C.color, g.neckW, 1);
  art.line(g.fold, C.fold, g.foldW, 0.9);
  art.disc(g.knot.x, g.knot.y, g.knot.r, C.knot, 1, 14);
  return true;
}

// How long the live view stays on a called-back play (fp/js/view.js
// postPlayTiming). The flag's banner comes with the grade, so the cut
// waits long enough to read it.
export const FLAG_TIMING = Object.freeze({ whistle: 0.5, replay: 1.6 });
export const FLAG_READ = 1.1; // seconds the banner stays up at least

// Called as the whistle blows on a post-play hold `pp`: the cut waits for
// the banner, even with a body in the way.
export function holdForFlag(pp, r) {
  if (!calledBack(r) || pp.elapsed >= pp.replayAt) return false;
  pp.holdForBanner = true;
  pp.replayAt = Math.max(pp.replayAt, pp.elapsed + FLAG_READ);
  return true;
}
