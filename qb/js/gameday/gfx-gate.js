// The way from a game to the new renderer (qb/gfx/render/world.js). This
// file holds the only import of it, and runs that import only once
// chooseRenderer() has picked the new renderer. While gfxAsked() says no
// (?gfx=old, or no flag with GFX_DEFAULT off) nothing here is called,
// probed or fetched.
import { GFX_DEFAULT, GFX_FORGET_MS, GFX_LOOKS, chooseRenderer, gfxAsked, gfxLook, gfxRest, gfxSide, isSoftwareRenderer } from "./policy.js";

export { chooseRenderer, gfxAsked };
export { GFX_CREDITS } from "./credits.js";

const FELL_KEY = "qb.gfx.fell";
const FALLS_KEY = "qb.gfx.falls";
const CHOICE_KEY = "qb.gfx.choice";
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

// The player's own choice between the new renderer and today's, kept for
// every game on this device. "standard" holds on any page. "enhanced" only
// lets the new renderer in where gfxAsked() says yes.
export const GFX_CHOICES = Object.freeze({ enhanced: "Enhanced", standard: "Standard" });
const NOTES = {
  "too-slow-before": "Enhanced graphics ran slowly on this device. Choose Enhanced to try them again.",
  failed: "Enhanced graphics stopped working. Choose Enhanced to try them again.",
  skipped: "You switched to standard graphics for this visit.",
  "quality-low": "Enhanced graphics are off while Quality is Low.",
};
const ANY_THEME = (([time, weather]) => ({ time, weather }))(Object.keys(GFX_LOOKS)[0].split("/"));
// What could not be stored, and the gate this page's game made.
const unstored = new WeakMap(), nowhere = {};
let pageGate = null;
const listeners = new Set();

function choiceIn(storage) {
  let v = unstored.get(storage || nowhere);
  if (!v) try { v = storage && storage.getItem(CHOICE_KEY); } catch { /* as if unset */ }
  return Object.hasOwn(GFX_CHOICES, v) ? v : "enhanced";
}
function keepChoice(storage, v) {
  try {
    if (!storage) throw new Error("no storage");
    storage.setItem(CHOICE_KEY, v);
    unstored.delete(storage);
  } catch { unstored.set(storage || nowhere, v); }
}
// The stored choice, "enhanced" until the player makes one.
export function gfxChoice(storage) {
  return choiceIn(storage !== undefined ? storage : pageGate ? pageGate.storage : store());
}
// Stores a choice and applies it to the picture on this page. "enhanced"
// also ends the rest after a too-slow fall and retries after a failure.
export function setGfxChoice(value) {
  if (!Object.hasOwn(GFX_CHOICES, value)) return false;
  if (pageGate) pageGate.apply(value);
  else keepChoice(store(), value);
  for (const fn of [...listeners]) fn(value);
  return true;
}
// Calls fn(value) after each choice. Returns a function that stops it.
export function onGfxChoice(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
// The settings row for this page's game, or null where there is nothing to
// choose: { label, value, options, note, set(value) }.
export function gfxSetting() {
  const row = pageGate && pageGate.gate.setting();
  return row || null;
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

const ASIDE_MS = 4000; // the most a worker's probe is waited for
const deviceMemory = () => (globalThis.navigator ? globalThis.navigator.deviceMemory : undefined);
// A worker to probe in, or null. Where a test harness has replaced how
// WebGL names the GPU on the page, only the page's own answer counts.
function asideWorker() {
  if (typeof Worker !== "function" || typeof OffscreenCanvas !== "function" || typeof WebGL2RenderingContext !== "function") return null;
  if (!/\[native code\]/.test(Function.prototype.toString.call(WebGL2RenderingContext.prototype.getParameter))) return null;
  return new Worker(new URL("./probe-worker.js", import.meta.url), { type: "module" });
}

// probeDevice() without holding up the page. Resolves to the same facts,
// or to null where the worker fails, stays silent or finds no WebGL and
// probeDevice() has to answer. Null at once where there is no worker.
export function probeAside(make = asideWorker, ms = ASIDE_MS) {
  let worker = null;
  try { worker = make(); } catch { /* asked on the page */ }
  if (!worker) return null;
  return new Promise((ok) => {
    let over = false;
    const end = (d) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      worker.terminate();
      const gpu = d ? String(d.gpu || "") : "";
      ok(d ? { side: deviceSide(), memory: deviceMemory(), webgl: true, hardware3d: !!d.fast && !isSoftwareRenderer(gpu), halfFloat: !!d.halfFloat, gpu } : null);
    };
    const timer = setTimeout(end, ms, null);
    worker.onmessage = (e) => end(e.data);
    worker.onerror = worker.onmessageerror = (e) => { if (e && e.preventDefault) e.preventDefault(); end(null); };
    try { worker.postMessage(null); } catch { end(null); }
  });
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
  let known = device, failed = null, slow = 0, mod = null, progress = null, loaded = false, host = null, skipped = false;
  const asked = gfxAsked(flag, byDefault);
  const facts = () => { known ||= probe(); return { ...known, ...(side && !device ? { side: side() } : null) }; };
  const apply = (value) => {
    keepChoice(storage, value);
    if (value === "enhanced") {
      failed = null;
      slow = 0;
      if (!loaded) mod = null;
      const t = now(), falls = gfxFalls(storage, t);
      // The rest ends; the count stays, so another fall rests longer.
      if (falls && t - gfxFellAt(storage) < gfxRest(falls)) keep(storage, FELL_KEY, t - gfxRest(falls));
    }
    if (host) host.apply(value);
  };
  const gate = {
    flag,
    forced: flag === "force",
    timeoutMs,
    get failed() { return failed; },
    choose(theme, { quality = "auto" } = {}) {
      const t = now();
      if (asked && choiceIn(storage) === "standard") return { renderer: "current", look: null, reason: "setting" };
      // A fall in this visit lasts the whole visit.
      const ask = { flag, byDefault, theme, quality, fellAt: slow ? t : gfxFellAt(storage), falls: slow ? 1 : gfxFalls(storage, t), now: t };
      // Rules that need no probe come first.
      const early = chooseRenderer(ask);
      if (early.renderer !== "new") return early;
      if (failed) return { renderer: "current", look: null, reason: "failed" };
      return chooseRenderer({ ...ask, ...facts() });
    },
    // The settings row for this gate (gfxSetting()). After a fall it shows
    // "standard", so that choosing "enhanced" tries again.
    setting() {
      if (!asked) return null;
      const at = host ? host.now() : {};
      const theme = gfxLook(at.theme) ? at.theme : ANY_THEME;
      if (chooseRenderer({ flag, byDefault, theme, ...facts() }).renderer !== "new") return null;
      const { reason } = at.drawing ? { reason: "" } : gate.choose(theme, { quality: at.quality || "auto" });
      const why = reason === "failed" && skipped ? "skipped" : reason;
      return {
        label: "Graphics",
        value: why === "setting" || NOTES[why] ? "standard" : "enhanced",
        options: Object.entries(GFX_CHOICES),
        note: NOTES[why] || "",
        set: (value) => (pageGate.gate === gate ? setGfxChoice(value) : Object.hasOwn(GFX_CHOICES, value) && (apply(value), true)),
      };
    },
    // For what draws with this gate: now() gives { theme, quality, drawing }
    // and apply(value) follows a choice. Returns a function that lets go.
    attach(h) {
      host = h;
      return () => { if (host === h) host = null; };
    },
    // The entry module. Call only after choose() said "new".
    load() {
      if (!mod) {
        const mine = (mod = withTimeout(Promise.resolve().then(load), timeoutMs));
        loaded = false;
        mine.then(() => { if (mod === mine) loaded = true; }, () => {});
        if (patient && !gate.forced) mod.then((m) => { if (m && typeof m.loadProgress === "function") progress = m.loadProgress; }, () => {});
      }
      return mod;
    },
    // Starts fetching the entry module before any game is chosen, if
    // this device and these settings would get the new renderer. For a
    // host that will ask for a world shortly whatever the game.
    early({ quality = "auto" } = {}) {
      if (!asked || gate.choose(ANY_THEME, { quality }).renderer !== "new") return false;
      // (A failure here reaches whoever asks for the module next.)
      gate.load().catch(() => {});
      return true;
    },
    // Starts asking a worker about the GPU ahead of early(). Null where
    // early() would not ask, or no worker can. The promise gives the
    // facts only where they let the new renderer in; otherwise null, and
    // the probe on the page decides, so that what a worker lacks never
    // costs a device the new renderer.
    ahead({ quality = "auto", ask = probeAside } = {}) {
      if (!asked || known || failed || choiceIn(storage) === "standard") return null;
      const t = now();
      const may = (d) => chooseRenderer({ flag, byDefault, theme: ANY_THEME, quality, fellAt: slow ? t : gfxFellAt(storage), falls: slow ? 1 : gfxFalls(storage, t), now: t, ...d }).renderer === "new";
      if (!may({ side: deviceSide(), memory: deviceMemory() })) return null;
      const p = ask();
      return p && p.then((d) => (d && may(d) && (d.gpu || gate.forced) ? d : null));
    },
    // Waits for a world being built.
    wait(promise) {
      if (!patient || gate.forced) return withTimeout(promise, timeoutMs);
      return withPatience(promise, timeoutMs, { progress: () => (progress ? progress() : -1), most: patientMs, idle: idleMs, every: Math.min(1000, idleMs / 4) });
    },
    fail(why, reason = "") {
      failed = gfxWhy(why);
      skipped = reason === "skipped";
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
  if (asked) pageGate = { gate, storage, apply };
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
  const game = { theme: null, snap: null, seen: null };
  let owed = false; // only the low quality kept the new renderer out
  let since = 0, shown = 0, pending = false; // for `progress`
  const rechoose = () => {
    owed = false;
    if (quit) quit();
    api.change(game.theme, game.seen || game.snap);
  };
  const detach = gate.attach ? gate.attach({
    now: () => ({ theme: game.theme, quality: quality(), drawing: kind === "new" && !gate.failed }),
    apply: (value) => {
      if (gone || !game.theme) return;
      if (value === "enhanced" && kind === "new" && !gate.failed) return;
      rechoose();
    },
  }) : () => {};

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
    gate.fail(why, reason);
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
    if (!building) { since = performance.now(); shown = 0; }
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
  const api = {
    get canvas() { return el; },
    get renderer() { return kind; },
    get choice() { return choice; },
    get building() { return !!building; },
    // How far the new renderer's load has come: { stage, share } with
    // share from 0 to 1, never going back, or null when nothing loads.
    get progress() {
      if (gone || kind !== "new") return null;
      const w = cur && cur.world, own = (w && w.progress) || null;
      if (!building && !own) { shown = 0; return null; }
      let p = own;
      if (!w) p = { stage: "code", share: 0.09 * (1 - Math.exp((since - performance.now()) / 1500)) };
      else if (!p) {
        // Asked again for the world in hand, or a world that tells nothing.
        if (!shown) return null;
        p = pending ? { stage: "assets", share: shown } : { stage: "ready", share: 1 };
      }
      shown = Math.max(shown, 0.001, Math.min(1, p.share || 0));
      return { stage: p.stage, share: shown };
    },
    get world() { return cur ? cur.world : null; },
    // Decides for a new game and gets that renderer ready for it. `snap`
    // is the state of a snap in it, when known.
    change(t, snap = null) {
      game.theme = t;
      game.snap = snap;
      game.seen = null;
      owed = false;
      if (gate.failed && choice.renderer === "new") toCurrent("draw-failed");
      const next = gate.choose(t, { quality: quality() });
      if (next.renderer !== "new") { owed = next.reason === "quality-low"; toCurrent(next.reason); return Promise.resolve(choice); }
      if (kind !== "new") return toNew(next, t, snap);
      choice = next;
      game.theme = t;
      game.snap = snap;
      if (!cur) return building;
      pending = true;
      return wait(Promise.resolve().then(() => { pending = false; return cur.world.prepare(t, snap); }), turn);
    },
    // Settles when what change() started is over.
    settled: () => building || Promise.resolve(choice),
    fall,
    tooSlow: () => gate.tooSlow(),
    camera(o) { return cur ? cur.world.camera(o) : makeCamera(o); },
    resize(w, h, r = 1) {
      size = [w, h, r];
      if (cur) cur.world.resize(w, h, r);
      if (owed && !gone && quality() !== "low") { owed = false; later(() => { if (!gone) rechoose(); }); }
    },
    // Today's rung; the new world has its own.
    setQuality(i) { rung = i; if (cur && cur.which === "current") cur.world.setQuality(i); },
    setLevel(i) { newLevel = i; if (cur && cur.which === "new") cur.world.setQuality(i); },
    draw(frame, camera) {
      if (!cur) return empty();
      if (frame.state) game.seen = frame.state;
      const w = cur.world;
      if (cut) {
        if (cur.which === "new" && !w.isReady) {
          if (w.error) fall("draw-failed", w.error);
          // The build dresses its players ahead of time from this snap.
          else if (w.seat && frame.state) w.seat(frame.state);
          return empty();
        }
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
    dispose() { gone = true; turn++; detach(); drop(); },
  };
  return api;
}
