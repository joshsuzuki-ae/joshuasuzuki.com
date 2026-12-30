// The way from a game to the new renderer (qb/gfx/render/world.js). This
// file holds the only import of it, and runs that import only once
// chooseRenderer() has picked the new renderer. While gfxAsked() says no
// (?gfx=old, or no flag with GFX_DEFAULT off) nothing here is called,
// probed or fetched.
import { GFX_DEFAULT, GFX_FORGET_MS, chooseRenderer, gfxAsked, gfxSide, isSoftwareRenderer } from "./policy.js";

export { chooseRenderer, gfxAsked };
export { GFX_CREDITS } from "./credits.js";

const FELL_KEY = "qb.gfx.fell";
const FALLS_KEY = "qb.gfx.falls";
export const GFX_TIMEOUT_MS = 45000; // for the module and the first world
export const GFX_PATIENT_MS = 180000; // the most a load still progressing gets
export const GFX_IDLE_MS = 20000; // without progress, past GFX_TIMEOUT_MS
export const GFX_FORCED_TIMEOUT_MS = 300000; // software renderers under ?gfx=force

// The ?gfx= value of a query string.
export const gfxFlag = (search = globalThis.location ? globalThis.location.search : "") => new URLSearchParams(search).get("gfx");

const store = () => {
  try { return globalThis.localStorage || null; } catch { return null; }
};
// When the new renderer last proved too slow on this device, or 0.
const read = (storage, key) => {
  try { return Number(storage && storage.getItem(key)) || 0; } catch { return 0; }
};
const keep = (storage, key, v) => {
  try { if (storage) storage.setItem(key, String(v)); } catch { /* kept for this visit only */ }
};
export function gfxFellAt(storage = store()) {
  return read(storage, FELL_KEY);
}
// How many times it has, counting only falls that still matter at `now`.
export function gfxFalls(storage = store(), now = Date.now()) {
  const at = gfxFellAt(storage);
  return at && now - at < GFX_FORGET_MS ? Math.max(1, read(storage, FALLS_KEY)) : 0;
}
export function rememberGfxFall(now = Date.now(), storage = store()) {
  keep(storage, FALLS_KEY, gfxFalls(storage, now) + 1);
  keep(storage, FELL_KEY, now);
}
export function forgetGfxFalls(storage = store()) {
  if (!gfxFellAt(storage)) return;
  keep(storage, FELL_KEY, 0);
  keep(storage, FALLS_KEY, 0);
}

// The side chooseRenderer() judges, as the window is now.
export function deviceSide() {
  const w = globalThis.window || {}, s = w.screen || {};
  return gfxSide([w.innerWidth, w.innerHeight], [s.width, s.height]);
}

// What this device offers, in the terms chooseRenderer() takes.
export function probeDevice() {
  const out = { side: deviceSide(), memory: globalThis.navigator ? globalThis.navigator.deviceMemory : undefined, webgl: false, hardware3d: false, halfFloat: false, gpu: "" };
  try {
    const open = (o) => document.createElement("canvas").getContext("webgl2", { powerPreference: "high-performance", ...o });
    let gl = open({ failIfMajorPerformanceCaveat: true });
    const fast = !!gl;
    gl ||= open({});
    if (!gl) return out;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    out.gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "");
    out.webgl = true;
    out.hardware3d = fast && !isSoftwareRenderer(out.gpu);
    out.halfFloat = !!(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
    const lose = gl.getExtension("WEBGL_lose_context");
    if (lose) lose.loseContext();
  } catch { /* treated as no WebGL */ }
  return out;
}

export function withTimeout(promise, ms) {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error(`the new renderer took over ${ms} ms`)), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// As withTimeout(), but past `ms` it waits on for as long as progress()
// keeps changing, `idle` ms after the last change and `most` ms in all.
export function withPatience(promise, ms, { progress = null, most = GFX_PATIENT_MS, idle = GFX_IDLE_MS, every = 1000 } = {}) {
  if (!progress || most <= ms) return withTimeout(promise, ms);
  let timer, spent = 0, quiet = 0, seen = progress();
  const late = new Promise((_, no) => {
    const look = (dt) => {
      const now = progress();
      spent += dt;
      quiet = now === seen ? quiet + dt : 0;
      seen = now;
      if (spent >= most || (spent >= ms && quiet >= idle)) no(new Error(`the new renderer took over ${spent} ms`));
      else timer = setTimeout(() => look(every), every);
    };
    timer = setTimeout(() => look(every), every);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// Why it failed, in words. A texture that did not load rejects with an Event.
export function gfxWhy(why) {
  if (why && why.message) return String(why.message);
  if (why && typeof why === "object" && typeof why.type === "string") {
    const t = why.target || why.srcElement, src = t && String(t.src || t.href || "");
    return src ? `could not load ${src.split(/[?#]/)[0].split("/").pop() || src}` : `${why.type} event`;
  }
  return String(why || "failed");
}

const loadWorld = () => import("../../gfx/render/world.js");

// The rules and the loader for one visit. A failure keeps the current
// renderer for the rest of the visit.
//   load     returns the entry module, for a game with an entry of its own
//   device   what chooseRenderer() is told about the device (probed once,
//            and only when a theme has a look)
//   side     reads the window's side again for each game, where `probe`
//            is one of a caller's own
//   patient  for a host that offers a way out of a long wait: a load still
//            making progress, as the entry module's loadProgress() counts
//            it, gets up to patientMs
export function createGate({ flag = null, byDefault = GFX_DEFAULT, load = loadWorld, device = null, probe = probeDevice, side = probe === probeDevice ? deviceSide : null, storage = store(), timeoutMs = flag === "force" ? GFX_FORCED_TIMEOUT_MS : GFX_TIMEOUT_MS, patient = false, patientMs = GFX_PATIENT_MS, idleMs = GFX_IDLE_MS, now = Date.now } = {}) {
  let known = device, failed = null, slow = 0, mod = null, progress = null;
  const gate = {
    flag,
    forced: flag === "force",
    timeoutMs,
    get failed() { return failed; },
    choose(theme, { quality = "auto" } = {}) {
      const t = now();
      // A fall in this visit lasts the whole visit.
      const ask = { flag, byDefault, theme, quality, fellAt: slow ? t : gfxFellAt(storage), falls: slow ? 1 : gfxFalls(storage, t), now: t };
      // Rules that need no probe come first.
      const early = chooseRenderer(ask);
      if (early.renderer !== "new") return early;
      if (failed) return { renderer: "current", look: null, reason: "failed" };
      known ||= probe();
      return chooseRenderer({ ...ask, ...known, ...(side && !device ? { side: side() } : null) });
    },
    // The entry module. Call only after choose() said "new".
    load() {
      if (!mod) {
        mod = withTimeout(Promise.resolve().then(load), timeoutMs);
        if (patient && !gate.forced) mod.then((m) => { if (m && typeof m.loadProgress === "function") progress = m.loadProgress; }, () => {});
      }
      return mod;
    },
    // Waits for a world being built.
    wait(promise) {
      if (!patient || gate.forced) return withTimeout(promise, timeoutMs);
      return withPatience(promise, timeoutMs, { progress: () => (progress ? progress() : -1), most: patientMs, idle: idleMs, every: Math.min(1000, idleMs / 4) });
    },
    fail(why) {
      failed = gfxWhy(why);
      console.warn(`[gfx] back to the current renderer: ${failed}`);
    },
    // The lowest level was still too slow: the next game gets the current
    // renderer, here for the visit and on this device for gfxRest().
    tooSlow() {
      if (slow) return;
      slow = now();
      if (!gate.forced) rememberGfxFall(slow, storage);
    },
    // For createNextPacer({ past }).
    past: {
      get retry() { return !gate.forced && !slow && gfxFalls(storage, now()) > 0; },
      held() { if (!gate.forced && !slow) forgetGfxFalls(storage); },
    },
  };
  return gate;
}

// An empty canvas in place of `old`, which may already hold a context.
export function swapCanvas(old) {
  const next = old.cloneNode(false);
  old.replaceWith(next);
  return next;
}

// One world, as js/gameday/world.js makes them, that draws each game with
// the renderer chooseRenderer() picks. Each swap puts a fresh canvas in
// place of the last. Whichever world is in use, the same camera works.
//   mount(canvas)   makes today's world on a canvas
//   options         passed to the new createWorld()
//   quality()       the game's quality setting
//   first           "current" mounts today's world at once; null waits for
//                   the first change()
//   camera(o)       makes a camera while nothing is mounted
//   onSwap(which, choice)   after each change of renderer
// change(theme, snap) decides for a new game. The canvas is swapped before
// it returns; its promise settles when the world is ready or has fallen back.
export function createSwitchingWorld(canvas, { gate, mount, options = () => ({}), quality = () => "auto", first = "current", camera: makeCamera = null, swap = swapCanvas, onSwap = null, later = (fn) => setTimeout(fn, 0) }) {
  let el = canvas, used = false, cur = null, kind = null, choice = { renderer: "current", look: null, reason: "pending" };
  let quit = null, size = null, rung = 0, newLevel = 0, lost = null, gone = false, turn = 0, building = null, cut = false;
  const game = { theme: null, snap: null };

  const drop = () => {
    if (cur) {
      cur.world.onLost(null);
      try { cur.world.dispose(); } catch (e) { console.warn(e); }
    }
    cur = null;
  };
  // Clears the way for another world.
  const clear = () => {
    drop();
    if (used) el = swap(el);
    used = false;
  };

  function use(world, which) {
    if (size) world.resize(size[0], size[1], size[2]);
    world.setQuality(which === "new" ? newLevel : rung);
    cur = { world, which };
    kind = which;
    cut = true;
    world.onLost(() => {
      if (gone || !cur || cur.world !== world) return;
      if (which === "new") fall("context-lost", "the WebGL context was lost");
      else if (lost) lost();
    });
  }
  function toCurrent(reason) {
    turn++;
    choice = { renderer: "current", look: null, reason };
    building = null;
    if (kind === "current") return;
    clear();
    used = true;
    use(mount(el), "current");
    if (onSwap) onSwap("current", choice);
  }
  function fall(reason, why) {
    if (gone) return;
    if (gate.failed) return;
    gate.fail(why);
    if (quit) quit();
    // (Never tear a world down from inside its own draw.)
    if (reason !== "draw-failed") return toCurrent(reason);
    const mine = ++turn;
    later(() => { if (!gone && mine === turn) toCurrent(reason); });
  }
  function wait(promise, mine) {
    const left = new Promise((ok) => (quit = ok));
    const p = (gate.wait ? gate.wait(Promise.race([promise, left])) : withTimeout(Promise.race([promise, left]), gate.timeoutMs)).then(
      () => { if (mine === turn && building === p) building = null; return choice; },
      (e) => { if (mine === turn) fall("load-failed", e); return choice; },
    );
    building = p;
    return p;
  }

  function toNew(next, t, snap) {
    const mine = ++turn;
    choice = next;
    game.theme = t;
    game.snap = snap;
    clear();
    kind = "new";
    if (onSwap) onSwap("new", choice);
    return wait(gate.load().then((mod) => {
      if (gone || mine !== turn) return null;
      used = true;
      const world = mod.createWorld(el, { ...options(), strict: !gate.forced });
      use(world, "new");
      return world.prepare(game.theme, game.snap);
    }), mine);
  }

  if (first === "current") { used = true; use(mount(el), "current"); }

  const empty = () => ({ players: new Map(), ball: null });
  return {
    get canvas() { return el; },
    get renderer() { return kind; },
    get choice() { return choice; },
    get building() { return !!building; },
    get world() { return cur ? cur.world : null; },
    // Decides for a new game and gets that renderer ready for it. `snap`
    // is the state of a snap in it, when known.
    change(t, snap = null) {
      if (gate.failed && choice.renderer === "new") toCurrent("draw-failed");
      const next = gate.choose(t, { quality: quality() });
      if (next.renderer !== "new") { toCurrent(next.reason); return Promise.resolve(choice); }
      if (kind !== "new") return toNew(next, t, snap);
      choice = next;
      game.theme = t;
      game.snap = snap;
      if (!cur) return building;
      return wait(Promise.resolve().then(() => cur.world.prepare(t, snap)), turn);
    },
    // Settles when what change() started is over.
    settled: () => building || Promise.resolve(choice),
    fall,
    tooSlow: () => gate.tooSlow(),
    camera(o) { return cur ? cur.world.camera(o) : makeCamera(o); },
    resize(w, h, r = 1) { size = [w, h, r]; if (cur) cur.world.resize(w, h, r); },
    // Today's rung; the new world has its own.
    setQuality(i) { rung = i; if (cur && cur.which === "current") cur.world.setQuality(i); },
    setLevel(i) { newLevel = i; if (cur && cur.which === "new") cur.world.setQuality(i); },
    draw(frame, camera) {
      if (!cur) return empty();
      const w = cur.world;
      if (cut) {
        if (cur.which === "new" && !w.isReady) return w.error ? (fall("draw-failed", w.error), empty()) : empty();
        cut = false;
        frame = { ...frame, cut: true };
      }
      if (cur.which === "current") return w.draw(frame, camera);
      if (w.error) { fall("draw-failed", w.error); return empty(); }
      try {
        return w.draw(frame, camera);
      } catch (e) {
        fall("draw-failed", e);
        return empty();
      }
    },
    screen: (c, x, y, z) => (cur ? cur.world.screen(c, x, y, z) : null),
    ground: (c, x, y) => (cur ? cur.world.ground(c, x, y) : null),
    onLost(fn) { lost = fn; },
    retryPlayers() { if (cur) cur.world.retryPlayers(); },
    stats: () => (cur ? { ...cur.world.stats(), renderer: cur.which } : { calls: 0, triangles: 0, rung: newLevel, scale: 1, shadow: 0, renderer: "new", players: { ready: false, error: "", near: 0 } }),
    gpu: () => (cur ? cur.world.gpu() : ""),
    dispose() { gone = true; turn++; drop(); },
  };
}
