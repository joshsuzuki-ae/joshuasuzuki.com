// Work the answer key (oracle.js) would otherwise do many times over. Nothing
// here changes a result: every snap handed out plays on exactly as the snap
// played from the start would have.
//
//   studySnap    the throws a key studies are the same snap until the ball
//                leaves (setup.throwSeed only names the throw's dice), so
//                that stretch is played once and each throw starts from a copy.
//   sameSack     snaps taken at different moments of the play clock often
//                start from the same state, and then the rush gets home at
//                the same time. That state is played once.
//   sackSnap     such a snap is known before its bodies are planned, so
//                they are not planned again. The key's own scan counts as
//                one played.
//   scanStep     moments of that scan are kept, and the studied throws start
//                from them.
//   unseen       what only the picture or the grade reads is not kept up.
//
// Anything in a snap's state that can't be copied or compared (a closure
// other than the dice, an object of an unknown kind) turns this off for that
// key, and its snaps are played from the start as before.

import { step, command, DT } from "./engine.js";
import { markStudied, markUnwatched, unwatched, askAtSnap } from "./unseen.js";
import { copyRng, rngStands } from "./rng.js";

// Switches and counts, for the tests that hold the fast way to the plain one.
// `windup`: the fewest throws of one study worth sharing the windup for.
export const REPLAY = { shared: true, sacks: true, early: true, scanned: true, fromScan: true, unseen: true, every: 60, windup: 4 };
export const replayed = { copies: 0, sacks: 0, windups: 0, unplanned: 0, fromScan: 0 };

const OBJ = Object.prototype;
const isRng = (v) => typeof v.next === "function" && rngStands(v) !== undefined;

// ------------------------------------------------------------ copying

// Objects two snaps built from one setup hold in common (the setup's own
// contents, the play tables) stay in common in a copy.
function heldInCommon(a, b) {
  const common = new Set();
  const seen = new Set();
  const walk = (x, y) => {
    if (x === null || y === null || typeof x !== "object" || typeof y !== "object" || seen.has(x)) return;
    seen.add(x);
    if (x === y) {
      common.add(x);
      return;
    }
    if (isRng(x)) return;
    if (Array.isArray(x)) {
      if (Array.isArray(y)) for (let i = 0; i < x.length && i < y.length; i++) walk(x[i], y[i]);
    } else if (x instanceof Map) {
      if (y instanceof Map) for (const [k, v] of x) walk(v, y.get(k));
    } else if (Object.getPrototypeOf(x) === OBJ) {
      for (const k of Object.keys(x)) walk(x[k], y[k]);
    }
  };
  walk(a, b);
  return common;
}

const UNCOPYABLE = {};

// A deep copy of a snap's state that keeps what refers to what. `setup`
// takes the place of state.setup. Returns null when it can't be copied.
export function copySnap(state, setup = state.setup, common = null) {
  const made = new Map();
  made.set(state.setup, setup);
  // A man's trail entries are written once and never changed (players.js
  // recordTrail), so copies share them.
  for (const side of [state.offense, state.defense]) {
    for (const p of side) if (Array.isArray(p.trail)) made.set(p.trail, p.trail.slice());
  }
  const copy = (v) => {
    const had = made.get(v);
    if (had !== undefined) return had;
    if (common !== null && common.has(v)) return v;
    let out;
    if (Array.isArray(v)) {
      out = v.slice();
      made.set(v, out);
      for (let i = 0; i < v.length; i++) {
        const x = v[i];
        if (x !== null && typeof x === "object") out[i] = copy(x);
        else if (typeof x === "function") throw UNCOPYABLE;
      }
      return out;
    }
    if (Object.getPrototypeOf(v) === OBJ) {
      if (typeof v.next === "function") {
        out = copyRng(v);
        if (!out) throw UNCOPYABLE;
        made.set(v, out);
        return out;
      }
      out = { ...v };
      made.set(v, out);
      for (const k in v) {
        const x = v[k];
        if (x !== null && typeof x === "object") out[k] = copy(x);
        else if (typeof x === "function") throw UNCOPYABLE;
      }
      return out;
    }
    if (v instanceof Map) {
      out = new Map();
      made.set(v, out);
      for (const [k, x] of v) out.set(any(k), any(x));
      return out;
    }
    if (v instanceof Set) {
      out = new Set();
      made.set(v, out);
      for (const x of v) out.add(any(x));
      return out;
    }
    if (ArrayBuffer.isView(v) && !(v instanceof DataView)) {
      out = v.slice();
      made.set(v, out);
      return out;
    }
    throw UNCOPYABLE;
  };
  const any = (v) => {
    if (v !== null && typeof v === "object") return copy(v);
    if (typeof v === "function") throw UNCOPYABLE;
    return v;
  };
  try {
    const c = copy(state);
    if (unwatched(state)) markUnwatched(c);
    return c;
  } catch (e) {
    if (e === UNCOPYABLE) return null;
    throw e;
  }
}

// ------------------------------------------------------------ shared start

// Nobody watches a key's snaps. p.kin (effort, braking, gait) is kept for
// the picture only: the engine writes it and never reads it back.
function unseen(s) {
  if (REPLAY.unseen) for (const side of [s.offense, s.defense]) for (const p of side) if (p.kin) p.kin = null;
  if (REPLAY.unseen) markUnwatched(s);
  return s;
}

// Which men the key's scan needs readSnapshot for: its reads, once their
// routes are ready. (state.reads is settled by the snap.)
export function scanOnly(scan, ready) {
  if (!REPLAY.unseen) return null;
  markUnwatched(scan);
  const ids = new Set(scan.reads.map((rd) => rd.id));
  return (r) => ids.has(r.id) && ready(r);
}

// What the answer key being made has worked out so far.
let key = null;
let watching = null;
export function newKey() {
  key = { start: undefined, setup: null, snapAt: null, sacks: sameSacks(), scan: null };
}

// freshSnap passes each setup through here. While a shared start is being
// built, its throwSeed reports being read.
export function watchSeed(setup) {
  if (!watching) return setup;
  const seen = watching;
  if (seen.scan) {
    // (The scan's own setup, which names no dice and reads as before.)
    Object.defineProperty(setup, "throwSeed", {
      enumerable: false,
      configurable: true,
      get() {
        seen.read = true;
        return undefined;
      },
    });
    return setup;
  }
  const throwSeed = setup.throwSeed;
  Object.defineProperty(setup, "throwSeed", {
    enumerable: true,
    configurable: true,
    get() {
      seen.read = true;
      return throwSeed;
    },
  });
  return setup;
}

// The key plays this snap out and reads only its outcome (unseen.js).
function studied(got, limit) {
  const [s, i] = got;
  if (REPLAY.unseen) markStudied(s, s.t + (limit - i - 10) * DT);
  return got;
}

// The snap a studied throw starts from and the steps already played on it:
// [s, i, pressed]. `fresh` is oracle.js freshSnap; `limit` the most steps
// the study plays; `acts(s)` says whether the study does anything but step.
// `act(s)` does that before a step and gives the throw's type once pressed.
export function studySnap(setup, throwSeed, snapAt, variants, fresh, limit, acts, act = null) {
  const make = (seed) => {
    const s = fresh(setup, { throwSeed: seed }, snapAt);
    if (s.reads[0] && !setup.auto) command(s, { type: "look", id: s.reads[0].id });
    return unseen(s);
  };
  if (key && REPLAY.shared && variants > 1) {
    if (key.start === undefined || key.setup !== setup || key.snapAt !== snapAt) {
      key.setup = setup;
      key.snapAt = snapAt;
      const scan = key.scan && key.scan.setup === setup && key.scan.snapAt === snapAt ? key.scan : null;
      key.scan = null;
      key.start = sharedStart(make, limit, scan);
      if (scan && key.start) replayed.fromScan++;
    }
    const got = key.start && key.start(acts, throwSeed, variants >= REPLAY.windup ? act : null);
    if (got) {
      replayed.copies++;
      return studied(got, limit);
    }
  }
  return studied([make(throwSeed), 0], limit);
}

// The most steps played on past the first `acts`.
const WINDUP_MOST = 120;

// `make(throwSeed)` builds the snap. Returns `(acts, throwSeed, act)` giving
// [s, i, pressed], or null when the snap has to be played from the start.
// `scan`: the same snap as the key's scan played it (scanSnap).
export function sharedStart(make, limit = 1500, scan = null) {
  const seen = scan ? scan.seen : { read: false };
  let head;
  if (scan) head = copySnap(scan.kept[scan.kept.length - 1].s, scan.watched, scan.common);
  else {
    watching = seen;
    try {
      head = make(1);
    } finally {
      watching = null;
    }
    if (seen.read) return null;
  }
  if (!head) return null;
  const twin = scan ? scan.twin : make(1);
  const common = scan ? scan.common : heldInCommon(head, twin);
  seen.read = false;
  // Kept moments in order, { s, i }. The head is the latest and moves on.
  const kept = scan ? scan.kept : [];
  let i = scan ? kept[kept.length - 1].i : 0;
  let over = false;
  let broken = false;
  let lastActs = null;
  let last = null;
  const copy = (s, setup = s.setup) => {
    const c = copySnap(s, setup, common);
    if (!c) broken = true;
    return c;
  };
  const keep = () => {
    const end = kept[kept.length - 1];
    if (end && end.i === i) return end;
    const c = copy(head);
    if (!c) return null;
    kept.push({ s: c, i });
    return kept[kept.length - 1];
  };
  const idle = (s, n, acts) => n < limit && s.phase !== "dead" && !acts(s);
  const advance = (acts) => {
    while (!over && idle(head, i, acts)) {
      if (i - kept[kept.length - 1].i >= REPLAY.every && !keep()) return;
      step(head);
      if (seen.read) {
        // A handoff or a tackle rolled the throw's dice on this step: the
        // shared stretch ends just before it.
        over = true;
        const stop = i;
        const end = kept[kept.length - 1];
        head = copy(end.s);
        if (!head) return;
        for (i = end.i; i < stop; i++) step(head);
      } else i++;
    }
  };
  const find = (acts) => {
    if (!acts(head)) {
      advance(acts);
      return broken ? null : keep();
    }
    let k = kept.length - 1;
    while (k > 0 && acts(kept[k].s)) k--;
    const from = kept[k];
    if (!idle(from.s, from.i, acts)) return from;
    // (No step before the head read the dice.)
    const c = copy(from.s);
    if (!c) return null;
    let n = from.i;
    while (idle(c, n, acts)) {
      step(c);
      n++;
    }
    kept.splice(k + 1, 0, { s: c, i: n });
    return kept[k + 1];
  };
  // From the first step the study acts on to the last before the throw's
  // dice are read: the look, the press and the windup.
  const watched = head.setup;
  const windUp = (from, act) => {
    let s = copy(from.s, watched);
    if (!s) return null;
    seen.read = false;
    let i = from.i;
    let pressed;
    let back = from;
    const end = Math.min(limit, from.i + WINDUP_MOST);
    while (i < end && s.phase !== "dead") {
      // (Kept where the ball is due to leave, to save playing it again.)
      const q = s.throwQueue;
      if (q && q.releaseT !== undefined && back === from && s.t + DT >= q.releaseT - 1e-6) {
        const c = copy(s);
        if (!c) return null;
        back = { s: c, i, pressed };
      }
      if (pressed === undefined) pressed = act(s);
      if (!seen.read) step(s);
      if (seen.read) {
        if (i === from.i) return from;
        s = back === from ? copy(from.s, watched) : back.s;
        if (!s) return null;
        pressed = back.pressed;
        for (let n = back.i; n < i; n++) {
          if (pressed === undefined) pressed = act(s);
          step(s);
        }
        break;
      }
      i++;
    }
    if (i === from.i) return from;
    replayed.windups++;
    return { s, i, pressed };
  };
  if (!keep()) return null;

  return (acts, throwSeed, act = null) => {
    if (broken) return null;
    if (acts !== lastActs) {
      last = find(acts);
      if (last && act) last = windUp(last, act);
      lastActs = acts;
    }
    if (!last) return null;
    const c = copy(last.s, { ...twin.setup, throwSeed });
    return c ? [c, last.i, last.pressed] : null;
  };
}

// ------------------------------------------------------------ same sacks

// What the time before the snap leaves on a snap's state and nothing reads
// once the ball is snapped (scripts/qb-polish-physics-cost.test.js holds the
// engine to that).
export const BEFORE_SNAP = ["playClock", "snapClock", "tellTick", "tell", "lastTellStepT", "queuedHuts", "huts", "events", "predictedFree", "revealUntil", "revealed"];
export const BEFORE_SNAP_MAN = ["lastTellStepT"];
const SKIP = new Set(BEFORE_SNAP);
const SKIP_MAN = new Set(BEFORE_SNAP_MAN);
const SETUP_SKIP = new Set(["playClock"]);

// Markers no value in a state can equal.
const [REF, LIST, DICE, REC, END, MAP, SET, TYPED] = [0, 1, 2, 3, 4, 5, 6, 7].map(() => ({}));

// Everything in a snapped state that the play can depend on, as a list of
// plain values. Null when some of it can't be written down.
export function snapPrint(state) {
  const out = [];
  const seen = new Map();
  const men = new Set([...state.offense, ...state.defense]);
  let ok = true;
  const w = (v, skip) => {
    const kind = typeof v;
    if (kind !== "object" || v === null) {
      if (kind === "function" || kind === "symbol") ok = false;
      out.push(v);
      return;
    }
    const at = seen.get(v);
    if (at !== undefined) {
      out.push(REF, at);
      return;
    }
    seen.set(v, seen.size);
    if (Array.isArray(v)) {
      out.push(LIST, v.length);
      for (let i = 0; i < v.length; i++) w(v[i], null);
      return;
    }
    if (Object.getPrototypeOf(v) === OBJ) {
      if (typeof v.next === "function") {
        const r = rngStands(v);
        if (r === undefined) ok = false;
        out.push(DICE, r);
        return;
      }
      if (men.has(v)) skip = SKIP_MAN;
      out.push(REC);
      for (const k in v) {
        if (skip !== null && skip.has(k)) continue;
        out.push(k);
        w(v[k], v === state && k === "setup" ? SETUP_SKIP : null);
      }
      out.push(END);
      return;
    }
    if (v instanceof Map) {
      out.push(MAP, v.size);
      for (const [k, x] of v) {
        w(k, null);
        w(x, null);
      }
      return;
    }
    if (v instanceof Set) {
      out.push(SET, v.size);
      for (const x of v) w(x, null);
      return;
    }
    if (ArrayBuffer.isView(v) && !(v instanceof DataView)) {
      out.push(TYPED, v.constructor.name, v.length);
      for (let i = 0; i < v.length; i++) out.push(v[i]);
      return;
    }
    ok = false;
  };
  w(state, SKIP);
  return ok ? out : null;
}

export function samePrint(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

// Where everyone stands: a quick first look before the whole state.
function stands(s) {
  let h = 0;
  for (const side of [s.offense, s.defense]) for (const p of side) h = (h * 31 + Math.round(p.x * 1024) * 7 + Math.round(p.y * 1024)) % 1000000007;
  return h;
}

// `run()` plays the snapped state `s` out to `horizon`. Each distinct
// starting state is played once.
function sameSacks() {
  const known = new Map();
  // What was found of a snap built by `build`, before its planning.
  let early = null;
  const look = (s, horizon, before) => {
    const print = snapPrint(s);
    if (print === null) return null;
    const h = stands(s);
    let group = known.get(h);
    if (!group) known.set(h, (group = []));
    for (const g of group) if (g.horizon === horizon && g.before === before && samePrint(g.print, print)) return { s, had: g };
    return { s, group, print, horizon, before };
  };
  const play = (s, horizon, run) => {
    if (s.phase !== "live") return run();
    const at = early && early.s === s && (early.had || early).horizon === horizon ? early : look(s, horizon, false);
    early = null;
    if (at === null || at.none) return run();
    if (at.had) {
      replayed.sacks++;
      return at.had.r;
    }
    const r = run();
    at.group.push({ print: at.print, horizon, before: at.before, r });
    return r;
  };
  // `build()` makes a snap for `play`. Everything done to it between the
  // snap and `play` has to be the same each time.
  const build = (horizon, make) => {
    early = null;
    askAtSnap((s) => {
      if (early) return false;
      early = look(s, horizon, true) || { s, none: true, horizon };
      if (early.had) replayed.unplanned++;
      return !!early.had;
    });
    try {
      return make();
    } finally {
      askAtSnap(null);
    }
  };
  // The scan was built before its horizon was known.
  const scanned = (s, horizon, r) => {
    const at = early;
    early = null;
    if (at && at.s === s && at.print) at.group.push({ print: at.print, horizon, before: true, r });
  };
  return { play, build, scanned };
}

// The snap `make()` builds for sameSack(s, horizon, ...).
export function sackSnap(horizon, make) {
  return key && REPLAY.sacks && REPLAY.early ? key.sacks.build(horizon, make) : make();
}

// The key's scan, built as a sack snap is: `scanSnap` builds it and
// `scannedSack` tells when the rush got home on it, played to `horizon`.
// Given the `setup` and `snapAt` it is built for and `fresh` (oracle.js
// freshSnap), moments of the scan are kept for the studied throws to start
// from, so that stretch isn't played again. Between `scanSnap` and
// `scanDone` the scan is only stepped, by `scanStep`, and read.
export function scanSnap(make, timed = true, setup = null, snapAt = null, fresh = null) {
  if (!key) return make();
  const build = () => (timed && REPLAY.sacks && REPLAY.early && REPLAY.scanned ? unseen(key.sacks.build(NaN, make)) : make());
  if (!setup || !REPLAY.shared || !REPLAY.fromScan || !setup.auto || "throwSeed" in setup) return build();
  const seen = { read: false, scan: true };
  let s;
  watching = seen;
  try {
    s = build();
  } finally {
    watching = null;
  }
  // (An RPO's scan keeps the ball and its throws don't.)
  if (seen.read || s.phase !== "live" || !s.reads.length || s.drop.rpo || s.drop.run) return s;
  unseen(s);
  const twin = unseen(fresh(setup, { throwSeed: 1 }, snapAt));
  const common = heldInCommon(s, twin);
  const c = copySnap(s, s.setup, common);
  if (!c) return s;
  key.scan = { s, setup, snapAt, seen, twin, common, watched: s.setup, kept: [{ s: c, i: 0 }], i: 0, on: true, feel: s.feel };
  if (s.feel) s.feel = { ...s.feel };
  return s;
}

// Reading the scan fills in state.feel (ball.js throwFeel). The steps keep
// one of their own, so a kept moment holds only what playing filled in.
function putFeel(s, feel) {
  if (feel === undefined) delete s.feel;
  else s.feel = feel;
}

// One step of the scan.
export function scanStep(s) {
  const scan = key && key.scan;
  if (!scan || !scan.on || scan.s !== s) return step(s);
  const read = s.feel;
  if (read !== scan.feel) putFeel(s, scan.feel);
  step(s);
  scan.feel = s.feel;
  if (scan.seen.read) scan.on = false;
  else if (++scan.i % REPLAY.every === 0) keepScan(scan);
  if (read !== undefined) s.feel = read;
  else if (s.feel) s.feel = { ...s.feel };
}

function keepScan(scan) {
  const c = copySnap(scan.s, scan.watched, scan.common);
  if (c) scan.kept.push({ s: c, i: scan.i });
  else key.scan = null;
}

// The scan is over.
export function scanDone(s) {
  const scan = key && key.scan;
  if (!scan) return;
  if (scan.on && scan.kept[scan.kept.length - 1].i < scan.i) {
    const read = s.feel;
    putFeel(s, scan.feel);
    keepScan(scan);
    putFeel(s, read);
  }
  scan.on = false;
  scan.s = null;
}

export function scannedSack(s, horizon, r) {
  if (key && REPLAY.sacks && REPLAY.early && REPLAY.scanned) key.sacks.scanned(s, horizon, r);
}

export function sameSack(s, horizon, run) {
  unseen(s);
  return key && REPLAY.sacks ? key.sacks.play(s, horizon, run) : run();
}
