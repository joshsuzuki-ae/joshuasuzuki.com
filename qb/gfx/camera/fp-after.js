// How First Person's broadcast replay ends: the last shot coming to rest,
// and the seconds it may run on past the end of the tape while the hit or
// the catch plays out. fp-replay.js calls these in order.
import { driftOf, fallOf } from "./fp-after-drift.js";
import { BODY, clamp, lerp, smooth, blocked, postBlocks } from "./geom.js";

export const TAIL = 1.2; // seconds shown past the whistle
const CHEER = 1.6; // and past a touchdown or a takeaway
const BRAKE = 0.7; // seconds a shot that ends with the tape takes to stop
const REST = 0.4; // seconds past the tail the picture may stay
const KINDS = ["complete", "sack", "scramble", "run", "int", "fumble"];

// What afterOptions() learned of the world, by the tape's first frame.
const asked = new WeakMap();
// The ending worked out for a tape, by that tape and by its last beat.
const endings = new WeakMap();
const endingOf = (shot, tape) => (shot && shot.of && endings.get(shot.of)) || (tape && endings.get(tape)) || null;

// Whether the tape stops on the whistle of a play with more to show.
function runsOn(s, frames) {
  const r = s && s.result;
  if (!r || s.phase !== "dead" || s.incompleteTail || !KINDS.includes(r.kind) || !s.byId || !s.ball) return false;
  const o = frames[0].length - 1, i = frames.length - 13;
  // A tape that already runs on past the whistle needs no more.
  return i < 0 || frames[i][o] !== 3;
}

// Options for replayJob() beyond fp-replay's own, such as `aftermath` and
// `fall`. `world` is the renderer's, `s` the finished state.
export function afterOptions(world, s, frames, { calm }) {
  if (runsOn(s, frames)) asked.set(frames[0], { world, calm });
  return {};
}

function ending(tape, A) {
  let E = endings.get(tape);
  if (E !== undefined) return E;
  E = null;
  const { s, frames } = tape, f = frames[frames.length - 1];
  if (runsOn(s, frames) && A.end - (A.whistle ?? A.end) <= 0.2) {
    const { world = null, calm = false } = asked.get(frames[0]) || {};
    try {
      const theme = world && world.parts && world.parts.theme;
      const fall = s.result.oob || s.result.td ? null : fallOf(world, s, f);
      const drift = driftOf(s, f, { fall, home: theme && theme.road ? "D" : "O" });
      if (drift.hero) {
        const tail = drift.won ? CHEER : drift.known ? clamp(drift.still + 0.25, TAIL, 1.4) : TAIL;
        E = { ...drift, tail, calm: !!calm, end: tape.len, brake: Math.min(tail, drift.won ? 1.2 : 1.0) };
      }
    } catch (err) {
      console.warn("[gfx] the end of the replay could not be read.", err);
    }
  }
  endings.set(tape, E);
  return E;
}

// Seconds the last shot runs on past the tape's end. The edit may shorten
// that shot on the tape by part of it.
export function tailFor(tape, A, { calm }) {
  const E = ending(tape, A);
  if (E) E.calm = !!calm;
  return E ? E.tail : 0;
}

// The men the last shot holds past the whistle.
function cast(E, tape, subject) {
  const ids = [subject];
  const p = tape.P(subject, tape.len);
  for (const id of [E.hero, E.mate]) {
    if (!id || ids.includes(id) || !tape.idx.has(id)) continue;
    const q = tape.P(id, tape.len);
    if (Math.hypot(q.x - p.x, q.y - p.y) < 4) ids.push(id);
  }
  return ids;
}

// The middle of those men `t` seconds on.
function middle(E, t) {
  let x = 0, y = 0, w = 0;
  E.cast.forEach((id, i) => {
    const q = E.at(id, t), k = i ? 0.6 : 1;
    x += q.x * k; y += q.y * k; w += k;
  });
  return [x / w, y / w];
}

// Points around a body, `pad` yards out.
function around(out, q, pad, tall) {
  for (const [x, y, z] of q.pts) {
    out.push([x, y, Math.max(0, z - 0.1)], [x, y, z + 0.3]);
    if (pad) out.push([x + pad, y, z], [x - pad, y, z], [x, y + pad, z], [x, y - pad, z]);
  }
  if (tall) out.push([q.x, q.y, 0.05]);
}

// Amends the last beat before it is shot. `tail` is tailFor()'s answer.
// Whatever is set as beat.tail is how long the shot runs on.
export function endBeat(beat, tape, A, kit, { calm, tail }) {
  const E = tail > 0 ? ending(tape, A) : null;
  if (!E || beat.t1 < tape.len - 0.05 || !tape.idx.has(beat.subject) || typeof beat.frame !== "function") {
    if (beat.tail) beat.tail = 0;
    return beat;
  }
  E.cast = cast(E, tape, beat.subject);
  E.calm = !!calm;
  const end = tape.len, frame = beat.frame, from = tape.P(beat.subject, end);
  const low = E.fell(beat.subject);
  // How far the shot's own aim lay off him at the whistle.
  const last = frame(end, tape.B(end));
  const off = [last.c[0] - from.x, last.c[1] - from.y];
  const pad = E.known || !E.falls ? 0.5 : 0.8;
  // The camera stops short of the baked path's end, so that path has to
  // be on the resting place early.
  const rest = tail + REST, lead = (t) => clamp(t * 1.6 + 0.15, 0, rest);
  const final = E.cast.map((id) => E.at(id, rest));
  const settled = [];
  for (const q of final) around(settled, q, pad, true);

  beat.tail = tail;
  beat.frame = (t, ball) => {
    const late = t - end;
    if (late <= 0) {
      const r = frame(t, ball), k = smooth(1 + late / 0.6);
      if (k <= 0) return r;
      // Room opens toward where they will come to rest.
      const pts = r.pts.slice();
      for (const q of settled) pts.push([lerp(from.x, q[0], k), lerp(from.y, q[1], k), lerp(1, q[2], k)]);
      return { ...r, c: r.c, pts };
    }
    const r = frame(t, ball), now = tape.P(beat.subject, t);
    const [mx, my] = middle(E, lead(late)), k = smooth(late / 0.5);
    const dx = mx - now.x, dy = my - now.y;
    const keep = 1 - 0.6 * k;
    const c = [r.c[0] + dx - off[0] * (1 - keep), r.c[1] + dy - off[1] * (1 - keep), low ? lerp(r.c[2], Math.min(r.c[2], 0.7), k) : r.c[2]];
    const pts = r.pts.map((q) => [q[0] + dx, q[1] + dy, low ? q[2] * lerp(1, 0.6, k) : q[2]]);
    for (const id of E.cast) around(pts, E.at(id, late), pad, true);
    for (const q of settled) pts.push(q);
    return { ...r, c, pts };
  };
  endings.set(beat, E);
  return beat;
}

// Added to the score of a candidate for the last shot.
export function endLean(shot, beat, tape) {
  const E = endings.get(beat);
  if (!E || !E.cast || !(beat.tail > 0)) return 0;
  const clock = brake(shot.dur, E.brake), u0 = shot.dur - beat.tail;
  const skip = new Set(E.cast), e = {};
  let cost = 0;
  const M = 4;
  for (let m = 1; m <= M; m++) {
    const t = ((E.tail + REST) * m) / M;
    shot.poseAt(clock(Math.min(shot.dur, u0 + t)), e);
    const all = E.all(t), q = E.at(E.cast[0], t), [x, y, z] = q.pts[1];
    const far = Math.hypot(x - e.x, y - e.y);
    let hid = 0;
    for (const p of q.pts.slice(0, 3)) if (blocked(e.x, e.y, e.z, p[0], p[1], Math.max(0.3, p[2]), all, q.id, 1, skip)) hid += 1 / 3;
    cost += (1.6 * hid) / M;
    if (postBlocks(e.x, e.y, e.z, x, y, z)) cost += 2 / M;
    if (e.z < 6) for (const o of all) {
      if (skip.has(o.id)) continue;
      const d = Math.hypot(o.x - e.x, o.y - e.y);
      if (d < 3 || (d < far * 0.5 && blocked(e.x, e.y, e.z, x, y, 1, [o], null))) { cost += 0.8 / M; break; }
    }
  }
  return -cost;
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
  const clock = brake(shot.dur, E ? E.brake : tail > 0 ? Math.min(tail, 1) : Math.min(BRAKE, shot.dur * 0.6));
  if (E && clock) E.clock = clock;
  return clock;
}

// Adds to `list` the points the last shot must hold at tape second `t`.
// `stopped` is true for the last sample of a shot with a clock.
export function endPoints(list, shot, tape, A, t, { tail, stopped }) {
  const E = tail > 0 ? endingOf(shot, tape) : null;
  if (!E || !E.cast) {
    if (!stopped) return;
    // Where he is once the camera has stopped.
    const p = tape.P(shot.subject, shot.t0 + shot.dur);
    list.push([p.x, p.y, 0.05], [p.x, p.y, BODY]);
    return;
  }
  const late = t - E.end, rest = tail + REST;
  const hold = (when, k = 1) => {
    const from = tape.P(E.cast[0], E.end);
    for (const id of E.cast) {
      const q = E.at(id, when);
      for (const [x, y, z] of q.pts) list.push([lerp(from.x, x, k), lerp(from.y, y, k), lerp(1, z + 0.15, k)]);
      list.push([lerp(from.x, q.x, k), lerp(from.y, q.y, k), lerp(1, 0.05, k)]);
    }
  };
  if (stopped) {
    for (let w = Math.max(0, late); w < rest; w += 0.2) hold(w);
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
