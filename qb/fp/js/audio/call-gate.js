// The coach's first call is asked for while the field is still loading, or
// before the browser lets sound start. The gate keeps that call until the
// player can see the game and hear it, and tells the flow how long the call
// phase should last counting only the time the game itself has run.

// `raw` is the engine's { playCall, stopCall, cutRadio, callDuration, calling }.
// `ready()` says whether a call may start now; `possible()` whether it ever may.
export function createCallGate(raw, { ready, possible, patience = 4, log = () => {} }) {
  let held = null;

  function release() {
    const h = held;
    if (!h) return;
    held = null;
    const c = raw.playCall(h.call, h.opts);
    h.inner = c;
    h.handle.pending = false;
    h.handle.played = c.played;
    h.handle.missing = c.missing;
    log(c.played || c.pending ? "call" : "call.skipped", { waited: +h.waited.toFixed(2) });
    const before = h.waited;
    Promise.resolve(c.duration).then((d) => h.size(before + d));
    c.ended.then(h.end);
  }

  function drop(how) {
    const h = held;
    if (!h) return false;
    held = null;
    h.handle.pending = false;
    h.size(h.guess);
    h.end(how);
    return true;
  }

  return {
    playCall(call, opts = {}) {
      drop("stopped");
      if (!possible()) return raw.playCall(call, opts);
      if (ready()) {
        const c = raw.playCall(call, opts);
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
      if (!possible()) drop("skipped");
      else if (ready()) release();
      // Too far into the captions to start the voice from the top.
      else if (held.waited > patience) drop("skipped");
    },
  };
}
