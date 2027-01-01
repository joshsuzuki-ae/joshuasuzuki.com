// Work the answer key (oracle.js) would otherwise do many times over. Nothing
// here changes a result: every snap handed out is, value for value, the snap
// that playing it from the start would have given.
//
//   sharedStart  the throws a key studies are the same snap until the press
//                (setup.throwSeed only names the throw's dice), so that
//                stretch is played once and each throw starts from a copy.
//   sameSacks    snaps taken at different moments of the play clock often
//                start from the same state, and then the rush gets home at
//                the same time. That state is played once.
//
// Anything in a snap's state that can't be copied or compared (a closure
// other than the dice, an object of an unknown kind) turns this off for that
// key, and its snaps are played from the start as before.

import { step } from "./engine.js";
import { copyRng, rngStands } from "./rng.js";

// Switches, for the tests that hold the fast way to the plain one.
export const REPLAY = { shared: true, sacks: true };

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
    return copy(state);
  } catch (e) {
    if (e === UNCOPYABLE) return null;
    throw e;
  }
}

// ------------------------------------------------------------ shared start

const LIMIT = 1500; // steps a studied throw may take (oracle.js study)
const EVERY = 40; // steps between kept moments

// `make(seen)` builds the snap the studies start from; given `seen`, its
// setup's throwSeed reports being read (watched). `times`: moments studies
// are known to start at, so the stretch before them is played once.
// Returns `at(until)` for a study that only steps while `until(s)` is false.
// `at` gives `take(throwSeed)`, which gives { s, i }: the snap after those
// `i` steps. Either is null when the snap has to be played from the start.
export function sharedStart(make, times = []) {
  if (!REPLAY.shared) return null;
  const seen = { read: false };
  let head = make(seen);
  if (seen.read) return null;
  const twin = make(null);
  const common = heldInCommon(head, twin);
  seen.read = false;
  // Kept moments in order, { s, i }. The head is the latest and moves on.
  const kept = [];
  let i = 0;
  let over = false;
  let broken = false;
  const ahead = [...new Set(times)].sort((a, b) => a - b);
  let next = 0;
  const copy = (s, setup = s.setup) => {
    const c = copySnap(s, setup, common);
    if (!c) broken = true;
    return c;
  };
  const keep = () => {
    const last = kept[kept.length - 1];
    if (last && last.i === i) return last;
    const c = copy(head);
    if (!c) return null;
    kept.push({ s: c, i });
    return kept[kept.length - 1];
  };
  const idle = (s, n, until) => n < LIMIT && s.phase !== "dead" && !until(s);
  const advance = (until) => {
    while (!over && idle(head, i, until)) {
      if ((next < ahead.length && head.t >= ahead[next]) || i - kept[kept.length - 1].i >= EVERY) {
        while (next < ahead.length && head.t >= ahead[next]) next++;
        if (!keep()) return;
      }
      step(head);
      if (seen.read) {
        // A handoff or a tackle rolled the throw's dice on this step: the
        // shared stretch ends just before it.
        over = true;
        const stop = i;
        const last = kept[kept.length - 1];
        head = copy(last.s);
        if (!head) return;
        for (i = last.i; i < stop; i++) step(head);
      } else i++;
    }
  };
  if (!keep()) return null;

  return function at(until) {
    if (broken) return null;
    let from;
    if (until(head)) {
      let k = kept.length - 1;
      while (k > 0 && until(kept[k].s)) k--;
      from = kept[k];
      if (idle(from.s, from.i, until)) {
        // (No step before the head read the dice.)
        const c = copy(from.s);
        if (!c) return null;
        let n = from.i;
        while (idle(c, n, until)) {
          step(c);
          n++;
        }
        from = { s: c, i: n };
        kept.splice(k + 1, 0, from);
      }
    } else {
      advance(until);
      if (broken) return null;
      from = keep();
      if (!from) return null;
    }
    return (throwSeed) => {
      if (broken) return null;
      const c = copy(from.s, { ...twin.setup, throwSeed });
      return c ? { s: c, i: from.i } : null;
    };
  };
}

// A setup whose throwSeed tells `seen` when it is read.
export function watched(setup, seen) {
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

// ------------------------------------------------------------ same sacks

// What the time before the snap leaves on a snap's state and nothing reads
// once the ball is snapped (scripts/qb-polish-physics-cost.test.js holds the
// engine to that).
export const BEFORE_SNAP = ["playClock", "snapClock", "tellTick", "tell", "lastTellStepT", "queuedHuts", "huts", "events", "predictedFree", "revealUntil", "revealed"];
export const BEFORE_SNAP_MAN = ["lastTellStepT"];
const SKIP = new Set(BEFORE_SNAP);
const SKIP_MAN = new Set(BEFORE_SNAP_MAN);
const SETUP_SKIP = new Set(["playClock"]);

// Everything in a snapped state that the play can depend on, as a list of
// plain values. Null when some of it can't be written down.
export function snapPrint(state) {
  const out = [];
  const seen = new Map();
  const men = new Set([...state.offense, ...state.defense]);
  let ok = true;
  const w = (v, skip) => {
    const kind = typeof v;
    if (kind === "number" || kind === "boolean" || kind === "undefined" || v === null) {
      out.push(v);
      return;
    }
    if (kind === "string") {
      out.push(v);
      return;
    }
    if (kind !== "object") {
      ok = false;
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
const [REF, LIST, DICE, REC, END, MAP, SET, TYPED] = [0, 1, 2, 3, 4, 5, 6, 7].map(() => ({}));

export function samePrint(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

// Where everyone stands: a quick first look before the whole state.
function stands(s) {
  let h = s.offense.length;
  for (const side of [s.offense, s.defense]) for (const p of side) h = (Math.imul(h, 31) + Math.round(p.x * 1024) + Math.imul(Math.round(p.y * 1024), 7919)) | 0;
  return h;
}

// `run(s)` plays a snapped state out. The function returned gives the same
// answer, playing each distinct starting state once.
export function sameSacks(run) {
  if (!REPLAY.sacks) return run;
  const known = new Map();
  return (s) => {
    if (s.phase !== "live") return run(s);
    const print = snapPrint(s);
    if (print === null) return run(s);
    const h = stands(s);
    let group = known.get(h);
    if (!group) known.set(h, (group = []));
    for (const g of group) if (samePrint(g.print, print)) return g.r;
    const r = run(s);
    group.push({ print, r });
    return r;
  };
}
