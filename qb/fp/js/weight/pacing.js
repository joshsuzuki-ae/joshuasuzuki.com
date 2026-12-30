// When First Person's frame loop runs and when it draws.
//
// Always: about 60 frames a second at most on faster screens, and no
// per-frame loop while a menu or a sheet holds a still picture. Whatever
// needs a frame wakes the loop, and a slow heartbeat covers the rest.
// Under a lighter weight, calm moments show about 30 frames a second, and
// about 20 where almost nothing moves. The game and its input go on
// ticking at their usual rate; the frames between
// leave out the camera, the labels, the HUD and the drawing. A replay
// left alone comes to rest, and the loop rests with it.
//
// ?fps=off turns all of it off, ?fps=cap keeps only the cap and the idle
// stop, ?fps=on turns it on under ?bench, where it is otherwise off.
import { createCap, calmDivisor, slowDivisor } from "./refresh.js";
import { createCalm } from "./calm.js";
import { guardGovernor, createOverrun } from "./guard.js";
import { findPad } from "../controls/gamepad/pad.js";

export const IDLE = Object.freeze({
  frames: 48, // idle frames before the loop sleeps (the pacer learns the screen from 40)
  ms: 750,
  beat: 250, // ms between heartbeats while asleep
  load: 30000, // ms the loop waits awake for players that never come
  slow: 1.25, // frames this much slower than the screen's are not thinned
  step: 0.056, // s: the longest step the slowest rate hands on (animation resets past 0.06)
});

// "on", "cap" or "off".
export function pacingMode(asked, bench = false) {
  if (asked === "off" || asked === "0") return "off";
  if (asked === "cap") return "cap";
  if (asked === "on" || asked === "1") return "on";
  return bench ? "off" : "on";
}

const PRESSES = ["keydown", "keyup", "pointerdown", "pointerup", "pointercancel", "touchstart", "touchend", "click", "input", "change", "wheel"];
const WAKES = ["resize", "focus", "blur", "pageshow", "orientationchange", "fullscreenchange", "gamepadconnected", "gamepaddisconnected", "fp-input-device"];

// Calls `fn` after each write to obj[key].
function watch(obj, key, fn) {
  let v = obj[key];
  Object.defineProperty(obj, key, {
    configurable: true,
    enumerable: true,
    get: () => v,
    set(x) { v = x; fn(x); },
  });
}

// host: { mode, app, view, flow, clock, ui, overlay, weight, governor, meter,
//   frame(now), picture(), dirty(), waiting() (a held game about to show),
//   lost(), busy(), gliding(s), kick(), driving(), win }
export function createPacing(host) {
  const { app, clock, ui } = host;
  const win = host.win || window;
  const doc = win.document;
  const mode = host.mode || "on";
  const raf = (fn) => win.requestAnimationFrame(fn);
  const now = () => win.performance.now();

  if (mode === "off") {
    return {
      mode, dt: 0, asleep: false,
      next: () => raf(host.frame),
      gap: (g) => g,
      draws: (s, k, dt) => true,
      done() {}, wake() {}, check() {}, stop() {}, scrubbed() {},
      text: () => "",
      state: () => ({ mode }),
    };
  }

  const cap = createCap();
  const aspect = () => { const p = host.picture(), z = p && p.size; return z && z.w > 1 && z.h > 1 ? z.w / z.h : 0; };
  const calm = createCalm({ aspect, ...host });
  const over = createOverrun();
  const guard = guardGovernor(host.governor, () => { const p = host.picture(); return !!(p && p.isNew); });

  let id = 0, asleep = false, stopped = false, beat = 0, beating = false, checking = false;
  let woken = false, offset = 0, stamp = 0;
  let idleFrames = 0, idleMs = 0, loadMs = 0, pad = false;
  let gapNow = 0, avg = 0;
  let every = 1, count = 0, owed = 0, thinned = false, drewThin = false, judged = false, camDt = 0;
  let px = null, py = null;
  const tally = { ticks: 0, drawn: 0, skipped: 0, sleeps: 0, wakes: 0, beats: 0 };

  const hasPad = () => {
    try { return !!(win.navigator && win.navigator.getGamepads && findPad(win.navigator.getGamepads())); } catch { return false; }
  };
  pad = hasPad();

  // Whether a replay at rest holds its picture.
  const resting = () => every === 0 && !!host.weight && host.weight.lean && !host.dirty() && calm.holds();

  // Whether a frame is needed now.
  function needed() {
    if (ui.dirty) return true;
    if (host.lost()) return false;
    if (host.waiting()) return true;
    if (app.state && !app.paused) return !resting();
    const p = host.picture();
    if (!p) return false;
    if (p.building) return true;
    if (!host.dirty() || !(app.state || app.preview)) return false;
    return loadMs < IDLE.load;
  }

  function queue() {
    id = raf(host.frame);
    return id;
  }
  function wake() {
    idleFrames = idleMs = 0;
    if (!asleep || stopped || clock.manual) return;
    asleep = false;
    woken = true;
    win.clearTimeout(beat);
    beat = 0;
    cap.reset();
    tally.wakes++;
    queue();
  }
  function sleep() {
    win.cancelAnimationFrame(id);
    asleep = true;
    tally.sleeps++;
    arm();
  }
  function arm(ms = IDLE.beat) {
    win.clearTimeout(beat);
    beat = doc.hidden ? 0 : win.setTimeout(heartbeat, ms);
  }
  // One frame off the display's clock, so that whatever only the loop
  // looks after still gets its turn.
  function heartbeat() {
    beat = 0;
    if (!asleep || stopped || clock.manual) return;
    if (pad || needed()) return wake();
    beating = true;
    tally.beats++;
    try { host.frame(now() + offset); } finally {
      beating = false;
      if (asleep && needed()) wake();
      else if (asleep) arm();
    }
  }
  // After a timer of the game's: wake if it left something to do.
  function check() {
    if (!asleep || checking) return;
    checking = true;
    queueMicrotask(() => { checking = false; if (asleep && needed()) wake(); });
  }

  for (const key of ["paused", "state", "preview", "game"]) watch(app, key, () => { loadMs = 0; wake(); });
  watch(ui, "dirty", (v) => { if (v) { wake(); calm.nudge(); } });

  const opts = { capture: true, passive: true };
  const onPress = () => { calm.press(); wake(); };
  for (const e of PRESSES) win.addEventListener(e, onPress, opts);
  for (const e of WAKES) win.addEventListener(e, () => { pad = hasPad(); calm.nudge(); wake(); }, opts);
  win.addEventListener("pointermove", (e) => {
    const d = e.movementX || e.movementY ? Math.hypot(e.movementX || 0, e.movementY || 0) : px === null ? 0 : Math.hypot(e.clientX - px, e.clientY - py);
    px = e.clientX; py = e.clientY;
    if (d > 0) calm.point(d);
  }, opts);
  doc.addEventListener("visibilitychange", () => {
    if (doc.hidden) { if (asleep) arm(); } else wake();
  });
  if (host.overlay && win.MutationObserver) new win.MutationObserver(wake).observe(host.overlay, { attributes: true, attributeFilter: ["hidden"], childList: true });
  if (host.weight && host.weight.on) host.weight.on(() => { if (!host.weight.lean) calm.release(); calm.reset(); wake(); });

  let synthetic = false;
  if (host.meter) {
    const add = host.meter.add.bind(host.meter);
    host.meter.add = (g, cpu) => { if (!beating && !synthetic) add(g, cpu); };
  }

  const api = {
    mode,
    dt: 0, // seconds since the last drawn frame
    get asleep() { return asleep; },
    get still() { return every === 0; },
    wake,
    check,
    // The replay's timeline was taken hold of, or `byKey` stepped along.
    scrubbed(byKey = false) { if (byKey) calm.jog(); else calm.grab(); wake(); },
    stop() {
      stopped = true;
      asleep = false;
      win.cancelAnimationFrame(id);
      win.clearTimeout(beat);
      guard.hush(false);
      synthetic = false;
      thinned = false;
    },

    // At the top of each frame. Returns the handle of the next, or 0 when
    // this animation frame is to be passed over.
    next(t) {
      if (beating) return id || 1;
      if (!cap.due(t)) { queue(); return 0; }
      offset = t - now();
      stamp = t;
      return queue();
    },

    // The gap to run this frame on.
    gap(g) {
      judged = false;
      synthetic = woken;
      if (beating) {
        guard.hush(true);
        return (gapNow = g);
      }
      if (woken) {
        woken = false;
        g = Math.min(g, cap.refresh.frame);
        avg = 0;
        if (every === 0 && calm.rested) thinned = true;
        else { calm.reset(); thinned = false; }
        drewThin = false;
      } else if (g > 0 && g < 250) avg = avg ? avg + (g - avg) * 0.1 : g;
      over.see(g, cap.refresh.frame, drewThin);
      guard.hush(synthetic || thinned);
      drewThin = false;
      gapNow = g;
      tally.ticks++;
      return g;
    },

    // Whether this frame of a running game is shown: asked after the game
    // has moved and before the camera does. Sets `dt`.
    draws(s, k, dt, asked) {
      judged = true;
      owed += dt;
      let m = 1, still = false, soon = false;
      if (mode === "on" && host.weight && host.weight.lean) {
        const c = calm.judge(s, k, dt, asked, camDt);
        soon = c.now;
        if (c.rate !== "full" && !cap.refresh.free) {
          const frame = cap.refresh.frame;
          const live = c.where === "replay";
          if (c.rate === "still") still = true;
          else if (!over.off && avg <= frame * IDLE.slow && !guard.needs(live)) m = c.rate === "slow" ? slowDivisor(frame) : calmDivisor(frame);
        }
      }
      if (still) {
        every = 0; count = 0; owed = 0; thinned = true; camDt = 0;
        tally.skipped++;
        return false;
      }
      if (m !== every) {
        // Slowing down starts after a drawn frame; speeding up draws now.
        count = m > 1 && every === 1 ? 1 : 0;
        every = m;
      }
      thinned = m > 1;
      if (soon) count = 0;
      // A late frame: show this one before the step grows too long.
      else if (m > 2 && count % m !== 0 && owed + dt > IDLE.step) count = 0;
      if (m > 1 && count++ % m !== 0) { tally.skipped++; camDt = 0; return false; }
      api.dt = camDt = Math.min(0.1, owed);
      owed = 0;
      drewThin = m > 1;
      tally.drawn++;
      return true;
    },

    // At the end of each frame.
    done() {
      if (!judged) { thinned = false; every = 1; owed = 0; count = 0; camDt = 0; }
      if (beating || stopped) return;
      const p = host.picture();
      if (p && host.dirty() && (app.state || app.preview) && !p.building) {
        const st = p.stats && p.stats();
        const pl = st && st.players;
        if (pl && !pl.ready) loadMs = pl.error ? IDLE.load : loadMs + gapNow;
        else loadMs = 0;
      } else loadMs = 0;
      if (pad || needed()) { idleFrames = idleMs = 0; return; }
      idleFrames++;
      idleMs += gapNow;
      if (idleFrames >= IDLE.frames && idleMs >= IDLE.ms) sleep();
    },

    text() {
      const r = cap.refresh;
      const hz = r.ms ? `${Math.round(1000 / r.ms)} Hz` : "? Hz";
      const shown = asleep ? "idle" : every === 0 ? "still" : `${Math.round(1000 / (r.frame * every))} fps drawn`;
      return `pacing ${shown} of ${hz}${calm.out.where ? `  ${calm.out.where}${calm.out.why ? ` ${calm.out.why}` : ""}` : ""}`;
    },
    state: () => ({ mode, asleep, hz: cap.refresh.ms ? 1000 / cap.refresh.ms : 0, divisor: cap.refresh.divisor, every, rate: calm.out.rate, where: calm.out.where, why: calm.out.why, resting: over.off, rested: calm.rested, at: stamp, ...tally }),
  };
  return api;
}
