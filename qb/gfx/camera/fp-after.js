// How First Person's broadcast replay ends: the last shot coming to rest,
// and the seconds it may run on past the end of the tape while the hit or
// the catch plays out. fp-replay.js calls these in order.
import { castOf, driftOf, fallOf, SPAN } from "./fp-after-drift.js";
import { waitForFall } from "./fp-after-fall.js";
import { BODY, clamp, lerp, smooth, wrap, postBlocks } from "./geom.js";

export const TAIL = 1.2; // seconds shown past the whistle
export const CHEER = 1.6; // and past a touchdown or a takeaway
const BRAKE = 0.7; // seconds a shot that ends with the tape takes to stop
const REST = 0.4; // seconds past the tail the picture may stay
const OPENS = 0.6; // seconds before the whistle that room starts to open
// When the view of the ending is judged, as shares of the tail, and how
// much each counts: most once the camera rests on it.
const WATCHED = [[0.3, 0.6], [0.55, 1], [0.8, 1.3], [1.05, 1.5]];
const HIDDEN = 2.2; // what a view wholly blocked costs a candidate
const CRAMPED = 6; // and what one too close to hold them all costs
const KINDS = ["complete", "sack", "scramble", "run", "int", "fumble"];

// What afterOptions() was given, by the tape's first frame.
const asked = new WeakMap();
// The ending worked out for a tape, by that tape and by its last beat.
const endings = new WeakMap();
const endingOf = (shot, tape) => (shot && shot.of && endings.get(shot.of)) || (tape && endings.get(tape)) || null;

// Whether the tape stops on the whistle of a play with more to show.
function runsOn(s, frames) {
  const r = s && s.result;
  if (!r || s.phase !== "dead" || s.incompleteTail || !KINDS.includes(r.kind) || !s.byId || !s.ball || !s.qb) return false;
  // A tape that already runs on past the whistle needs no more.
  const i = frames.length - 13;
  return i < 0 || frames[i][frames[0].length - 1] !== 3;
}

// Options for replayJob() beyond fp-replay's own, such as `aftermath` and
// `fall`. `world` is the renderer's, `s` the finished state. The aftermath
// is read in endBeat(), which costs less and covers a man run out of
// bounds, so this only keeps the world for then.
export function afterOptions(world, s, frames, { calm }) {
  if (runsOn(s, frames)) asked.set(frames[0], world || null);
  return {};
}

// Holds the build back while the fall is still being recorded: (ms) =>
// whether to wait this frame, or null.
export function afterWait(world, s, frames, o) {
  return runsOn(s, frames) ? waitForFall(world, s, frames, o) : null;
}

function ending(tape, A) {
  let E = endings.get(tape);
  if (E !== undefined) return E;
  E = null;
  const { s, frames } = tape, f = frames[frames.length - 1];
  if (runsOn(s, frames) && A.end - (A.whistle ?? A.end) <= 0.2) {
    try {
      const cast = castOf(s, f);
      if (cast.hero) {
        const world = asked.get(frames[0]) || null;
        const tail = cast.won ? CHEER : TAIL;
        E = { ...cast, tail, end: tape.len, brake: cast.won ? 1.2 : 1.0, P: tape.P, everyone: tape.everyone, ids: null, drift: null };
        // Worked out when first wanted, a step of the build later.
        E.read = () => {
          if (!E.drift) {
            const theme = world && world.parts && world.parts.theme;
            try {
              const fall = cast.fallers.size ? fallOf(world, s, f) : null;
              E.drift = driftOf(s, f, { fall, cast, home: theme && theme.road ? "D" : "O" });
            } catch (err) {
              console.warn("[gfx] the end of the replay could not be read.", err);
              E.drift = still(E.P, tape);
            }
          }
          return E.drift;
        };
      }
    } catch (err) {
      console.warn("[gfx] the end of the replay could not be read.", err);
    }
  }
  endings.set(tape, E);
  return E;
}
// Everyone left where the tape has them.
function still(P, tape) {
  const at = (id) => { const p = P(id, tape.len); return { ...p, pts: [[p.x, p.y, 1.9], [p.x, p.y, 1], [p.x, p.y, 0.05]] }; };
  return { mate: null, known: false, falls: false, fell: () => false, at, all: () => tape.all.map((p) => at(p.id)) };
}

// Seconds the last shot runs on past the tape's end. The edit may shorten
// that shot on the tape by part of it.
export function tailFor(tape, A, { calm }) {
  const E = ending(tape, A);
  return E ? E.tail : 0;
}

// A few points around a body, `pad` yards out.
function around(out, q, pad, lying) {
  const [h, m] = q.pts;
  if (!lying) {
    out.push([q.x, q.y, 0], [q.x, q.y, h[2] + 0.15], [q.x + pad, q.y, 1], [q.x - pad, q.y, 1], [q.x, q.y + pad, 1], [q.x, q.y - pad, 1]);
    return out;
  }
  let fx = 0, fy = 0;
  for (let i = 2; i < q.pts.length; i++) { fx += q.pts[i][0] / (q.pts.length - 2); fy += q.pts[i][1] / (q.pts.length - 2); }
  const dx = h[0] - fx, dy = h[1] - fy, d = Math.hypot(dx, dy), ux = d > 0.2 ? dx / d : 0, uy = d > 0.2 ? dy / d : 0;
  out.push([h[0] + ux * pad, h[1] + uy * pad, h[2] + 0.3], [fx - ux * pad, fy - uy * pad, 0], [m[0], m[1], 0], [m[0], m[1], m[2] + 0.4]);
  out.push([m[0] + pad, m[1], m[2]], [m[0] - pad, m[1], m[2]], [m[0], m[1] + pad, m[2]], [m[0], m[1] - pad, m[2]]);
  return out;
}

// Everything about the ending that waits on the drift.
function settle(E, tape, beat, frame, tail) {
  if (E.ids) return E;
  const D = E.read(), end = E.end, from = E.P(beat.subject, end);
  const ids = [beat.subject];
  for (const id of [E.hero, D.mate]) {
    if (!id || ids.includes(id) || !tape.idx.has(id)) continue;
    const q = E.P(id, end);
    if (Math.hypot(q.x - from.x, q.y - from.y) < 4) ids.push(id);
  }
  const rest = Math.min(SPAN, tail + REST);
  const middle = (t) => {
    let x = 0, y = 0, w = 0;
    ids.forEach((id, i) => { const q = D.at(id, t), k = i ? 0.6 : 1; x += q.x * k; y += q.y * k; w += k; });
    return [x / w, y / w];
  };
  const pad = D.known ? 0.5 : D.falls ? 0.8 : 0.9;
  const bodies = (out, t) => { for (const id of ids) around(out, D.at(id, t), pad, D.fell(id)); return out; };
  const last = frame(end, tape.B(end));
  // The camera stops short of the baked path's end, so that path is on
  // the resting place early.
  const stops = Math.max(0.3, tail - E.brake / 2);
  Object.assign(E, { ids, rest, from, middle, bodies, last, stops, low: D.fell(beat.subject), settled: bodies([], rest), m0: middle(0) });
  return E;
}

// Amends the last beat before it is shot. `tail` is tailFor()'s answer.
// Whatever is set as beat.tail is how long the shot runs on.
export function endBeat(beat, tape, A, kit, { calm, tail }) {
  const E = tail > 0 ? ending(tape, A) : null;
  const framed = E && tape.idx.has(beat.subject) && typeof beat.frame === "function" ? beat.frame(tape.len, tape.B(tape.len)) : null;
  if (!framed || !framed.c || !Array.isArray(framed.pts) || beat.t1 < tape.len - 0.5) {
    if (beat.tail) beat.tail = 0;
    return beat;
  }
  // The tail counts from the tape's end.
  beat.t1 = tape.len;
  const end = tape.len, frame = beat.frame, { P, everyone } = E, B = tape.B;
  const opens = Math.min(OPENS, Math.max(0.2, beat.t1 - beat.t0));
  E.settle = () => settle(E, tape, beat, frame, tail);
  // Whoever asks where a man is past the tape's end is told where he is drawn.
  tape.P = (id, t) => (t > end && tape.idx.has(id) ? E.read().at(id, t - end) : P(id, t));
  tape.everyone = (t) => (t > end ? E.read().all(t - end) : everyone(t));
  tape.B = (t) => {
    if (t <= end || !tape.idx.has(E.hero)) return B(t);
    const q = E.read().at(E.hero, t - end);
    return { x: q.x, y: q.y, z: q.pts[1][2] + 0.3, air: false };
  };

  const made = new Map();
  const make = (t, ball) => {
    const late = t - end;
    E.settle();
    const { from, last, settled } = E;
    if (late <= 0) {
      // Room opens toward where they will come to rest.
      const r = frame(t, ball), k = smooth(1 + late / opens), pts = r.pts.slice();
      for (const q of settled) pts.push([lerp(from.x, q[0], k), lerp(from.y, q[1], k), lerp(1, q[2], k)]);
      return { ...r, pts };
    }
    const k = smooth(late / E.stops);
    const [mx, my] = E.middle(lerp(late, E.rest, k));
    const dx = mx - E.m0[0], dy = my - E.m0[1];
    // From the shot's own aim to the middle of the men it holds.
    const c = [lerp(last.c[0] + dx, mx, 0.7 * k), lerp(last.c[1] + dy, my, 0.7 * k), E.low ? lerp(last.c[2], Math.min(last.c[2], 0.7), k) : last.c[2]];
    const pts = last.pts.map((q) => {
      const x = q[0] + dx, y = q[1] + dy, z = E.low ? q[2] * lerp(1, 0.6, k) : q[2];
      // What lay far off him at the whistle is let go.
      const far = E.low || Math.hypot(q[0] - from.x, q[1] - from.y) > 3.5 ? k : 0;
      return [lerp(x, mx, far * 0.6), lerp(y, my, far * 0.6), z];
    });
    E.bodies(pts, late);
    for (const q of settled) pts.push(q);
    return { ...last, c, pts };
  };
  beat.tail = tail;
  // Every candidate for the shot asks for the same moments.
  beat.frame = (t, ball) => {
    if (t - end <= -opens) return frame(t, ball);
    let r = made.get(t);
    if (!r) made.set(t, (r = make(t, ball)));
    return r;
  };
  endings.set(beat, E);
  return beat;
}

// How much of a point others on their feet hide from the eye `e`, 0 to 1.
// Wider than a man, as where bystanders stop is only roughly known.
function hidden(e, x, y, z, others) {
  const dx = x - e.x, dy = y - e.y, len = Math.hypot(dx, dy) || 1;
  let c = 0;
  for (const o of others) {
    const ox = o.x - e.x, oy = o.y - e.y, along = (ox * dx + oy * dy) / len;
    if (along <= 0.5 || along > len - 0.3) continue;
    const k = len / along, off = (Math.abs(ox * dy - oy * dx) / len) * k;
    if (off >= 1.3) continue;
    const over = e.z + (2 - e.z) * k - z;
    c = Math.max(c, (1 - smooth((off - 0.3) / 1)) * clamp((over + 0.1) / 0.8, 0, 1));
  }
  return c;
}

// The moments of the ending a candidate is judged at.
function watched(E, tail) {
  const D = E.read(), skip = new Set(E.ids), all = 1 + 0.5 * (E.ids.length - 1);
  return WATCHED.map(([share, w]) => {
    const at = Math.min(E.rest, share * tail), pts = [];
    E.ids.forEach((id, j) => {
      const b = D.at(id, at), k = (j ? 0.5 : 1) / (3 * all);
      for (let i = 0; i < 3; i++) pts.push([b.pts[i][0], b.pts[i][1], i < 2 ? Math.max(0.3, b.pts[i][2]) : D.fell(id) ? 0.3 : 0.6, k]);
    });
    return { at, w, q: D.at(E.ids[0], at), others: D.all(at).filter((o) => !skip.has(o.id) && !o.down), pts };
  });
}

// What the camera has to hold at once as it comes to rest.
function held(E, tail) {
  const D = E.read(), pts = [], mid = [0, 0, 0], w = Math.max(0, tail - E.brake);
  for (let i = 0; i <= 4; i++) for (const id of E.ids) {
    const q = D.at(id, lerp(w, E.rest, i / 4));
    pts.push(...q.pts, [q.x, q.y, 0.05], [q.x, q.y, BODY]);
  }
  for (const p of pts) for (let j = 0; j < 3; j++) mid[j] += p[j] / pts.length;
  return { pts, mid };
}

// How far past what a lens can hold those points spread from the eye `e`,
// 0 to 1, as when a man walks up to the lens after the whistle.
function cramped(e, { pts, mid }) {
  const y0 = Math.atan2(mid[1] - e.y, mid[0] - e.x);
  let lo = Infinity, hi = -Infinity, b = Infinity, t = -Infinity, near = Infinity;
  for (const p of pts) {
    const x = p[0] - e.x, y = p[1] - e.y, z = p[2] - e.z, d = Math.hypot(x, y);
    const a = wrap(Math.atan2(y, x) - y0), v = Math.atan2(z, d);
    lo = Math.min(lo, a); hi = Math.max(hi, a); b = Math.min(b, v); t = Math.max(t, v);
    near = Math.min(near, Math.hypot(d, z));
  }
  return Math.max(smooth((hi - lo - 0.75) / 0.5), smooth((t - b - 0.6) / 0.4), 1 - smooth((near - 2) / 2));
}

// Added to the score of a candidate for the last shot.
export function endLean(shot, beat, tape) {
  const E = endings.get(beat) || endings.get(tape);
  if (!E || !E.settle || !(beat.tail > 0)) return 0;
  E.settle();
  const clock = brake(shot.dur, Math.min(beat.tail, E.brake)), u0 = Math.max(0, shot.dur - beat.tail), e = {};
  E.watched ||= watched(E, beat.tail);
  let cost = 0, sum = 0;
  for (const { at, w, q, others, pts } of E.watched) {
    shot.poseAt(clock ? clock(Math.min(shot.dur, u0 + at)) : shot.dur, e);
    const far = Math.hypot(q.x - e.x, q.y - e.y);
    let hid = 0;
    for (const p of pts) hid += p[3] * hidden(e, p[0], p[1], p[2], others);
    sum += w;
    cost += w * HIDDEN * clamp((hid - 0.1) / 0.7, 0, 1);
    if (postBlocks(e.x, e.y, e.z, q.x, q.y, q.pts[1][2])) cost += w * 2;
    if (e.z < 6) for (const o of others) {
      const d = Math.hypot(o.x - e.x, o.y - e.y);
      if (d < 3 || (d < far * 0.5 && hidden(e, q.x, q.y, 1, [o]) > 0.5)) { cost += w * 0.8; break; }
    }
  }
  E.held ||= held(E, beat.tail);
  return -cost / sum - CRAMPED * cramped(e, E.held);
}

// A clock that slows to a stop over the last `over` seconds before `dur`.
export function brake(dur, over) {
  const w = Math.min(over, dur * 0.7), u0 = dur - w;
  if (!(w > 1e-3)) return null;
  // The integral of 1 - smooth(k).
  const at = (u) => {
    if (u <= u0) return u;
    const k = Math.min(1, (u - u0) / w);
    return u0 + w * (k - k * k * k + (k * k * k * k) / 2);
  };
  at.back = (v) => {
    if (v <= u0) return v;
    let a = u0, b = dur;
    for (let i = 0; i < 20; i++) { const m = (a + b) / 2; if (at(m) < v) a = m; else b = m; }
    return b;
  };
  return at;
}

// The last shot's own clock: (u) => the second of the baked shot shown `u`
// seconds into it, with `.back(v)` the reverse. Null keeps time as it is.
// `tail` is the seconds the baked shot runs on.
export function endClock(shot, { calm, tail, tape, A }) {
  const E = tail > 0 ? endingOf(shot, tape) : null;
  if (tail > 0) return brake(shot.dur, Math.min(tail, E ? E.brake : 1));
  return brake(shot.dur, Math.min(BRAKE, shot.dur * 0.6));
}

// Adds to `list` the points the last shot must hold at tape second `t`.
// `stopped` is true for the last sample of a shot with a clock.
export function endPoints(list, shot, tape, A, t, { tail, stopped }) {
  const E = tail > 0 ? endingOf(shot, tape) : null;
  if (!E || !E.settle) {
    if (!stopped) return;
    // Where he is once the camera has stopped.
    const p = tape.P(shot.subject, shot.t0 + shot.dur);
    list.push([p.x, p.y, 0.05], [p.x, p.y, BODY]);
    return;
  }
  E.settle();
  const D = E.read(), late = t - E.end, { from, rest } = E;
  const hold = (when, k = 1) => {
    for (const id of E.ids) {
      const q = D.at(id, when);
      for (let i = 0; i < q.pts.length; i++) {
        const [x, y, z] = q.pts[i];
        list.push([lerp(from.x, x, k), lerp(from.y, y, k), lerp(1, i ? Math.max(0.05, z) : z + 0.2, k)]);
      }
      if (D.fell(id)) list.push([lerp(from.x, q.x, k), lerp(from.y, q.y, k), lerp(1, 0.05, k)]);
    }
  };
  if (stopped) {
    for (let w = Math.max(0, late); w < rest; w += 0.25) hold(w);
    hold(rest);
  } else if (late > 0) hold(late);
  else if (late > -0.4) hold(rest, smooth(1 + late / 0.4));
}

// What the page draws with past the tape's end, made afresh each time it
// is played: fields for picture.draw(). Null plays nothing.
// Drawn as live play on a copy of the state. A new result each time
// starts the aftermath over.
export function afterFrame(world, s, tape, shot) {
  const E = endingOf(shot, tape);
  if (!E || !s.result) return null;
  return { state: { ...s, result: { ...s.result } }, replay: false, tape: null, lead: 0, contactReplay: true, fallers: new Set(E.fallers), deadFor: 0 };
}
