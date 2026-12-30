// The coach's first call is asked for while the field is still loading, or
// before the browser lets sound start. The gate keeps that call until the
// player can see the game and hear it, and tells the flow how long the call
// phase should last counting only the time the game itself has run.
//
// A call that comes a moment late starts from the top. One that comes later
// is joined where its captions are, so the phase keeps its length.

const LEAST = 2; // seconds of a call worth joining for

// How far into a call of `length` seconds to start after waiting `waited`,
// or null when too little of it is left. `room`: the longest the phase may
// last before the radio cuts out.
export function joinAt(waited, length, { grace = 1, room = Infinity } = {}) {
  const shift = waited <= grace ? Math.min(waited, Math.max(0, room - length)) : 0;
  const from = waited - shift;
  if (from <= 0.01) return 0;
  return length - from < LEAST ? null : from;
}

// Time spent decoding a call's clips may stretch the phase only so far.
const bounded = (opts, slack) => (slack < Infinity ? { ...opts, slack: Math.max(0, slack) } : opts);

// `raw` is the engine's { playCall, stopCall, cutRadio, callDuration, calling }.
// `ready()` says whether a call may start now; `possible()` whether it ever may.
// `phase()` (optional): { t, room } of the call phase under way, or null once
// it is over. `t` is how far in it is.
export function createCallGate(raw, { ready, possible, grace = 1, phase = null, log = () => {} }) {
  let held = null;

  function release() {
    const h = held;
    if (!h) return;
    const now = phase ? phase() : null;
    const before = now ? now.t : h.waited;
    const length = raw.callDuration(h.call, h.opts);
    const room = now ? now.room : Infinity;
    const from = joinAt(before, length, { grace, room });
    if (from === null) {
      log("call.skipped", { waited: +before.toFixed(2) });
      drop("skipped");
      return;
    }
    held = null;
    const c = raw.playCall(h.call, from ? { ...h.opts, from } : bounded(h.opts, room - length - before));
    h.inner = c;
    h.handle.pending = false;
    h.handle.played = c.played;
    h.handle.missing = c.missing;
    log(c.played || c.pending ? "call" : "call.skipped", { waited: +before.toFixed(2), ...(from ? { from: +from.toFixed(2) } : null) });
    Promise.resolve(c.duration).then((d) => h.size(before - from + d));
    c.ended.then(h.end);
  }

  function drop(how) {
    const h = held;
    if (!h) return false;
    held = null;
    h.handle.pending = false;
    // (The call's true length may be known by now.)
    h.size(raw.callDuration(h.call, h.opts));
    h.end(how);
    return true;
  }

  return {
    playCall(call, opts = {}) {
      drop("stopped");
      if (!possible()) return raw.playCall(call, opts);
      if (ready()) {
        const now = phase ? phase() : null;
        const c = raw.playCall(call, now && now.room < Infinity ? bounded(opts, now.room - now.t - raw.callDuration(call, opts)) : opts);
        log(c.played || c.pending ? "call" : "call.skipped");
        return c;
      }
      raw.stopCall("stopped");
      const h = { call, opts, waited: 0, inner: null, guess: raw.callDuration(call, opts) };
      const ended = new Promise((r) => (h.end = r));
      const duration = new Promise((r) => (h.size = r));
      h.handle = {
        duration,
        missing: [],
        played: false,
        pending: true,
        ended,
        cut: () => (h.inner ? h.inner.cut() : held === h && drop("cut")),
        stop: () => (h.inner ? h.inner.stop() : held === h && drop("stopped")),
      };
      held = h;
      log("call.held");
      return h.handle;
    },
    stopCall(how) {
      return drop(how || "stopped") || raw.stopCall(how);
    },
    cutRadio() {
      return drop("cut") || raw.cutRadio();
    },
    get calling() {
      return !!held || raw.calling();
    },
    get holding() {
      return !!held;
    },
    // Each frame. `running` is the game time that passed in it.
    tick(running = 0) {
      if (!held) return;
      held.waited += running;
      const now = phase ? phase() : undefined;
      if (!possible() || now === null) drop("skipped");
      else if (ready()) release();
      // Too little of the call is left to join it.
      else if ((now ? now.t : held.waited) > Math.max(grace, held.guess - LEAST)) drop("skipped");
    },
  };
}
