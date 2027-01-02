// Whether a low-risk checkdown (read-ladder.js safeCheckdown) is still there
// while the ball is held past his own window. Over the stretch where only
// that rule keeps a late throw to him from being a danger play, the engine
// notes how open he is (engine.js readSnapshot, the lane's risk included) at
// a fixed cadence, in `state.checkTrack`. The first time the picture, carried
// ahead to about when the ball would leave, says a defender has him, the
// lighter charge ends for good: a press from then on
// is graded as any late throw is, also if he comes open again. Only looks
// taken at or before the press count, and every press on one snap shares
// them, so a later press never grades higher. Nothing in the play or the
// keys reads this.
import { SAFE_CHECK, LATE_DANGER, safeCheckdown, dangerLateBy, keyView } from "./read-ladder.js";
import { unwatched } from "./unseen.js";

export const CHECK_TRACK = {
  on: true, // off: nothing is noted and every safe checkdown keeps the lighter charge
  every: 0.1, // seconds between looks
  cut: 0.74, // under this, carried ahead, a defender is about as near the catch as the ball (a dead heat is 0.7, engine.js OPEN_AT_HEAT)
  ahead: 0.15, // seconds the picture is carried along its trend, rising or falling: about the windup
  back: 0.1, // seconds over which the trend is measured
  // While the key is still being made: seconds before and after the drop's
  // last beat over which any back on such a route is watched.
  waitFrom: 1.0,
  waitTo: 1.6,
};
const EPS = 1e-6;

// The press times over which only the safe-checkdown rule spares read `rd`:
// after `from`, up to `to`. Null when there are none.
export function checkSpan(state, rd, view) {
  if (!safeCheckdown(state, rd)) return null;
  const from = rd.idealT + state.knobs.rhythmWidth + LATE_DANGER;
  const to = LATE_DANGER - dangerLateBy(state, rd, 0, view);
  return to > from + EPS ? { from, to } : null;
}

// The first look that counts for a stretch: the last one at or before it.
const firstLook = (from) => Math.floor(from / CHECK_TRACK.every + EPS);

// The first look taken for a stretch: `back` earlier, for the trend alone.
const leadLook = (from) => firstLook(from) - Math.round(CHECK_TRACK.back / CHECK_TRACK.every);

// Whether look `i` of `seen` ([index, t, open] in turn) ends the lighter
// charge. With no look before it the picture is taken as it stands.
function shutAt(seen, i) {
  const K = CHECK_TRACK;
  const open = seen[i + 2];
  let j = i;
  while (j > 0 && seen[i + 1] - seen[j + 1] < K.back - EPS) j -= 3;
  const dt = seen[i + 1] - seen[j + 1];
  return (dt > 0 ? open + ((open - seen[j + 2]) / dt) * K.ahead : open) < K.cut;
}

const startOf = (seen, from) => {
  const first = firstLook(from);
  let i = 0;
  while (i < seen.length && seen[i] < first) i += 3;
  return i;
};

// When the lighter charge on read `rd` ended, looking no further than a
// press at `t`. Null while it holds, and where nothing was noted for him
// over this stretch (a key put on the snap after the play).
export function checkShut(state, rd, t, view) {
  const track = state.checkTrack;
  if (!CHECK_TRACK.on || !track) return null;
  const man = track.men.find((m) => m.id === rd.id);
  if (!man) return null;
  const from = rd.idealT + state.knobs.rhythmWidth + LATE_DANGER;
  if (man.from !== null && Math.abs(man.from - from) > EPS) return null;
  const seen = man.seen;
  const start = startOf(seen, from);
  const to = Math.min(t + EPS, LATE_DANGER - dangerLateBy(state, rd, 0, view));
  for (let i = start; i < seen.length && seen[i + 1] <= to; i += 3) if (shutAt(seen, i)) return seen[i + 1];
  return null;
}

const NEVER = 1e9;
const blank = (wait) => ({ wait, key: null, beat: null, next: 0, men: [] });

// For a snap whose key may land after the ball is snapped (game.js startSnap).
export function awaitCheckKey(state) {
  if (CHECK_TRACK.on) state.checkTrack = blank(true);
}

// A number that tells one key from another on the same snap; -1 with none.
function keyMark(state) {
  const an = state.analysis;
  if (!an || !an.reads || state.callsAnalysisPromise) return -1;
  let sum = an.reads.length + (state.keyUnderCalls ? 100 : 0);
  for (const rd of an.reads) sum += (rd.idealT || 0) + (rd.value || 0) * 0.37;
  return sum;
}

const isBack = (p) => (p.pos === "RB" || p.pos === "FB") && SAFE_CHECK.routes.has((p.route && p.route.key) || p.routeKey);

function plan(state, track, key) {
  const K = CHECK_TRACK;
  const beat = Number.isFinite(state.lastBeat) ? state.lastBeat : 0;
  const men = [];
  const add = (id, from, lo, to) => {
    const was = track.men.find((m) => m.id === id);
    const seen = was ? was.seen : [];
    men.push({ id, from, lo, to, seen, done: false });
  };
  if (key < 0) {
    if (track.wait) for (const p of state.receivers) if (isBack(p)) add(p.id, null, leadLook(Math.max(0, beat - K.waitFrom)), beat + K.waitTo);
  } else {
    const an = state.analysis;
    // (The clock can make any read the last answer: clock-grade.js.)
    const view = state.clockCtx ? { last: { idealT: an.reads.reduce((m, rd) => Math.max(m, rd.idealT), 0) } } : keyView(state, an);
    for (const rd of an.reads) {
      const span = checkSpan(state, rd, view);
      if (span) add(rd.id, span.from, leadLook(span.from), span.to);
    }
  }
  track.key = key;
  track.beat = state.lastBeat;
  track.men = men;
  track.next = men.length ? Math.max(firstLook(state.t), Math.min(...men.map((m) => m.lo))) : NEVER;
}

// Called by engine.js step while the ball is held. `look(state, only)` is
// readSnapshot.
export function trackCheck(state, look) {
  const K = CHECK_TRACK;
  if (!K.on || state.physics !== 2) return;
  let track = state.checkTrack;
  if (track && !track.wait && track.beat === state.lastBeat && state.t < track.next * K.every - EPS) return;
  if (unwatched(state)) return;
  if (!track) track = state.checkTrack = blank(false);
  const key = track.wait || track.key === null ? keyMark(state) : track.key;
  if (key !== track.key || track.beat !== state.lastBeat) plan(state, track, key);
  if (track.next === NEVER || state.t < track.next * K.every - EPS) return;
  const i = firstLook(state.t);
  let more = false;
  for (const m of track.men) {
    if (m.done || state.t > m.to) continue;
    more = true;
    const seen = m.seen;
    if (i < m.lo || (seen.length && seen[seen.length - 3] >= i)) continue;
    const x = look(state, (r) => r.id === m.id)[0];
    if (!x) continue;
    seen.push(i, state.t, x.open);
    if (m.from !== null && i >= firstLook(m.from) && shutAt(seen, seen.length - 3)) m.done = true;
  }
  track.next = more ? i + 1 : NEVER;
}
