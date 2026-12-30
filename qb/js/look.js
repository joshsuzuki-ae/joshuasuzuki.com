// The game's picture, behind one door. main.js imports its camera and draw
// functions from here. They go to Gameday (the 3D broadcast look, in
// ./gameday/), which is the game's look, and to the 2D renderer (./render/)
// when Gameday can't be used: the browser has no WebGL 2 or only draws it in
// software, the frame times measured in the page say 3D can't hold a smooth
// rate even at its lowest quality, or the player chose 2D in the settings.
// On the way down Gameday gives up pixels, then shadows, then the modeled
// players for the ones drawn in code (the rungs in ./gameday/scene.js), and
// only then the 3D picture.
//
// Any game that draws with QB1's 2D renderer (HC1 does) can take the same
// door: import these names instead of the renderer's and call initLook()
// once. A game with its own camera mounts ./gameday/world.js instead.
import * as cam2d from "./render/camera.js";
import * as r2d from "./render/renderer.js";
import { createFrameClock } from "./gameday/interpolate.js";
import { CREDITS as BASE_CREDITS, GFX_CREDITS } from "./gameday/credits.js";
import { LOOKS, BOTTOM, gfxAsked, chooseLook, createWatch, createScaler, summarize, isSoftwareRenderer, screenPace } from "./gameday/policy.js";

// The credit lines the players' model and motion ask for: show them
// somewhere in the game (QB1's are on its How to play screen). A game
// that can draw with the new renderer gets that one's too (initLook).
export const CREDITS = [...BASE_CREDITS];

export const cheer = r2d.cheer;
export const createCamera = cam2d.createCamera;

const params = new URLSearchParams(location.search);
const L = {
  name: "classic",
  setting: "auto",
  reason: "",
  gameday: null,
  pending: false,
  stage: null,
  hud: null,
  prefs: null,
  savePrefs: () => {},
  theme: null,
  snap: false,
  boost: 0,
  // ?quality=4..0 holds one quality rung for benchmarks and captures: 4 is
  // the best, 1 is half size with everyone's far copy, 0 is that with the
  // players drawn in code.
  pin: params.has("quality") ? BOTTOM - Math.max(0, Math.min(BOTTOM, Number.isFinite(Number(params.get("quality"))) ? Math.round(Number(params.get("quality"))) : BOTTOM)) : -1,
  watch: createWatch(),
  overlay: null,
  // After an automatic fall back: the frame time 3D had, and what 2D gets.
  fell: null,
  // Gameday was brought back once this visit after such a fall.
  returned: false,
  // Frame intervals on the start screen, for the screen's own pace (ms a
  // frame; 0 until it is known).
  idle: [],
  waited: 0,
  pace: 0,
  frames: [],
  lastNow: 0,
  select: null,
  gfx: null,
};
const on3d = () => L.gameday !== null;

// What this browser can do: WebGL 2 at all, and WebGL 2 on real graphics
// hardware (the browser doesn't flag it as slow, and the renderer isn't a
// software one).
function probe() {
  const flags = (o) => {
    try {
      const c = document.createElement("canvas");
      const gl = c.getContext("webgl2", o);
      if (!gl) return false;
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      const software = isSoftwareRenderer(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "");
      const lose = gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();
      return !software || !o.failIfMajorPerformanceCaveat;
    } catch {
      return false;
    }
  };
  const webgl = flags({});
  return { webgl, hardware3d: webgl && flags({ failIfMajorPerformanceCaveat: true }) };
}

let skin = null;
function skinOn(on) {
  if (on && !skin) {
    skin = document.createElement("link");
    skin.rel = "stylesheet";
    skin.href = new URL("../gameday.css", import.meta.url).href;
    // Nothing is shown until the skin is in, so the page doesn't flash the
    // 2D look's styling first.
    const root = document.documentElement;
    const show = () => (root.style.opacity = "");
    root.style.opacity = "0";
    skin.addEventListener("load", show);
    skin.addEventListener("error", show);
    setTimeout(show, 1500);
    document.head.append(skin);
  }
  if (on) document.documentElement.dataset.look = "gameday";
  else delete document.documentElement.dataset.look;
}

function note(text) {
  const el = document.createElement("div");
  el.textContent = text;
  el.setAttribute("role", "status");
  Object.assign(el.style, { position: "fixed", left: "50%", top: "14px", transform: "translateX(-50%)", zIndex: "70", maxWidth: "min(560px, 92vw)", padding: "10px 14px", borderRadius: "8px", background: "rgba(10,14,22,0.94)", color: "#fff", font: "600 14px/1.35 system-ui, sans-serif", boxShadow: "0 10px 30px rgba(0,0,0,0.5)" });
  document.body.append(el);
  setTimeout(() => el.remove(), 7000);
}

function toClassic(reason) {
  const left = on3d();
  if (L.gameday) L.gameday.dispose();
  L.gameday = null;
  // Only on leaving 3D: initLook() comes here while the game is starting.
  if (L.gfx && left) L.gfx.changed();
  L.pending = false;
  L.name = "classic";
  L.reason = reason;
  L.snap = true;
  skinOn(false);
  if (L.theme) r2d.prepareTheme(L.theme);
}

async function toGameday(strict) {
  if (L.gameday) L.reason = strict ? "auto" : "setting";
  if (L.gameday || L.pending) return;
  L.pending = true;
  skinOn(true);
  try {
    const mod = await import("./gameday/index.js");
    if (!L.pending) return;
    // The browser can take the 3D context away (a driver reset, a phone
    // under memory pressure): carry on in 2D for this visit.
    L.gameday = mod.createGameday(L.stage, { strict, hud: L.hud, onLost: () => toClassic("The browser stopped 3D on this page."), ...(L.gfx ? { gfx: L.gfx, screen: () => L.pace } : null) });
    L.name = "gameday";
    L.reason = strict ? "auto" : "setting";
    L.boost = 0;
    L.watch.reset();
    L.snap = true;
  } catch (e) {
    console.warn("Gameday could not start; using the 2D look.", e);
    toClassic("3D could not start in this browser.");
  }
  L.pending = false;
  if (L.follow && L.gameday && L.gameday.follow) L.gameday.follow(L.follow);
}

function apply() {
  const want = chooseLook({ setting: L.setting, ...probe(), fellAt: (L.prefs && L.prefs.lookFell) || 0 });
  if (want.look === "gameday") toGameday(want.strict);
  else toClassic(want.reason);
  if (L.select) L.select.value = L.setting;
}

// Called once by the game. stage: the element holding the game's canvas
// ([data-canvas]). prefs and savePrefs: the game's saved settings; prefs.look
// is the saved choice, and ?look= overrides it for one visit (gameday,
// classic or auto). Optional, for a page that isn't laid out like QB1's:
// overlay (the element shown over the game for menus and summaries; frames
// under it don't count toward the frame rate) and hud (CSS selectors of the
// graphics laid over the stage, which the camera keeps the play clear of).
// gfx: what a game lends the new renderer under ?gfx=new; without it a
// game keeps today's.
export function initLook({ stage, prefs, savePrefs, overlay, hud, gfx }) {
  L.gfx = gfx && gfxAsked(params.get("gfx")) ? gfx : null;
  if (L.gfx) CREDITS.splice(BASE_CREDITS.length, GFX_CREDITS.length, ...GFX_CREDITS);
  L.stage = stage;
  L.hud = hud;
  L.overlay = overlay || document.querySelector("[data-overlay]");
  L.prefs = prefs;
  L.savePrefs = savePrefs;
  const q = params.get("look");
  L.setting = LOOKS[q] ? q : LOOKS[prefs.look] ? prefs.look : "auto";
  apply();
  // The screen's own frame interval, timed over the first frames, before
  // the game's picture is drawn (see render): frame times in play are
  // judged against it.
  let before = 0;
  const idle = (t) => {
    if (L.idle === null) return;
    if (before && !document.hidden) L.idle.push(t - before);
    before = document.hidden ? 0 : t;
    if (L.idle.length < 60) requestAnimationFrame(idle);
  };
  requestAnimationFrame(idle);
  if (params.has("perf")) togglePerf();
  window.addEventListener("keydown", (ev) => {
    if (ev.code === "Backquote" && !ev.ctrlKey && !ev.metaKey && !ev.altKey) togglePerf();
  });
}

export function lookValue() {
  return L.setting;
}

export function setLook(value) {
  if (!LOOKS[value]) return;
  L.setting = value;
  L.prefs.look = value;
  // Choosing 3D by hand clears an earlier automatic fall back.
  if (value !== "classic") delete L.prefs.lookFell;
  L.savePrefs();
  apply();
}

// The choice between enhanced and standard graphics (gfx-gate.js,
// gfxSetting()), or null where the new renderer is not on offer.
export function lookGraphics() {
  return L.gfx && L.gameday && L.gameday.setting ? L.gameday.setting() : null;
}
// Keeps that row current in the settings sheet just opened in `overlay`,
// also once 3D arrives after it opened (gameday/gfx-row.js).
export function followGraphics(overlay, choice, resized) {
  if (!L.gfx) return;
  const ask = (L.follow = { sheet: [...overlay.querySelectorAll(".tv-sheet")].pop(), choice, resized, closed: () => L.follow === ask && (L.follow = null) });
  if (L.gameday && L.gameday.follow) L.gameday.follow(ask);
}

// The Look control for the settings row.
export function lookSetting() {
  const sel = document.createElement("select");
  sel.setAttribute("aria-label", "Look");
  for (const [v, t] of Object.entries(LOOKS)) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = `Look: ${t}`;
    sel.append(o);
  }
  sel.value = L.setting;
  sel.addEventListener("change", () => setLook(sel.value));
  L.select = sel;
  return sel;
}

export function prepareTheme(theme) {
  L.theme = theme;
  if (!on3d() && !L.pending) r2d.prepareTheme(theme);
}

export function cameraGoal(cam, state, aspect, replay, opts) {
  return on3d() ? L.gameday.cameraGoal(cam, state, aspect, replay, opts) : cam2d.cameraGoal(cam, state, aspect, replay, opts);
}

export function easeCamera(cam, goal, dt, snap) {
  const jump = snap || L.snap;
  L.snap = false;
  return on3d() ? L.gameday.ease(cam, goal, dt, jump) : cam2d.easeCamera(cam, goal, dt, jump);
}

export function updateBasis(cam, W, H) {
  if (on3d()) {
    cam.W = W;
    cam.H = H;
  } else cam2d.updateBasis(cam, W, H);
}

export function project(cam, x, y, z = 0) {
  return on3d() ? L.gameday.project(x, y, z) : cam2d.project(cam, x, y, z);
}

export function unproject(cam, sx, sy) {
  return on3d() ? L.gameday.unproject(sx, sy) : cam2d.unproject(cam, sx, sy);
}

export function render(ctx, cam, state, view, W, H, now) {
  const dt = (now - L.lastNow) * 1000;
  L.lastNow = now;
  if (dt > 0 && dt < 1500 && !document.hidden) {
    L.frames.push(dt);
    if (L.frames.length > 240) L.frames.shift();
  }
  if (L.idle) {
    // The page draws a field behind its start screen from the first frame.
    // When the look is the game's to choose, the first half second of
    // frames is left undrawn, so what is timed there is the screen itself.
    if (L.setting === "auto" && (L.pending || on3d()) && L.idle.length < 30 && ++L.waited < 120) return;
    L.pace = screenPace(L.idle);
    L.watch.setPace(L.pace);
    L.idle = null;
  }
  if (L.pending) return;
  // Frames under a menu or a summary say little about how the game plays.
  const playing = !document.hidden && (!L.overlay || L.overlay.hidden);
  if (!on3d()) {
    r2d.render(ctx, cam, state, view, W, H, now);
    if (L.fell && playing && dt > 0 && dt < 1500) {
      // If 2D is no smoother than 3D was, the screen is holding the frame
      // rate down (a low-power mode, say), not the 3D picture: don't hold
      // it against this device next time.
      L.fell.frames.push(dt);
      if (L.fell.frames.length >= 150) {
        const p50 = summarize(L.fell.frames).p50;
        const same = p50 > L.fell.p50 * 0.8;
        L.fell = null;
        if (same) {
          delete L.prefs.lookFell;
          L.savePrefs();
          if (!L.returned && L.setting === "auto") {
            // Once a visit, 3D comes back, judged from here on against the
            // pace 2D just showed this screen has.
            L.returned = true;
            L.pace = p50;
            L.watch.setPace(p50);
            toGameday(true);
            note("Back to the 3D picture: the screen, not the picture, was holding the frame rate down.");
          }
        }
      }
    }
    return;
  }
  const base = view.quality || 0;
  const rung = L.pin >= 0 ? L.pin : Math.min(BOTTOM, base + L.boost);
  L.gameday.render(cam, state, rung === base ? view : { ...view, quality: rung }, W, H, now, cheer.level || 0);
  if (!playing || L.pin >= 0 || L.gameday.paced) return;
  const verdict = L.watch.push(dt, rung, typeof L.live === "boolean" ? { canRaise: L.boost > 0, live: L.live } : { canRaise: L.boost > 0 });
  if (verdict === "lower") L.boost = Math.min(Math.max(0, BOTTOM - base), L.boost + 1);
  else if (verdict === "floor") L.boost = Math.max(0, BOTTOM - base);
  else if (verdict === "raise") L.boost = Math.max(0, L.boost - 1);
  else if (verdict === "fall" && L.setting === "auto") {
    // The lowest quality still can't keep up: no laggy game, go back to 2D.
    L.fell = { p50: summarize(L.frames.slice(-90)).p50, frames: [] };
    L.prefs.lookFell = Date.now();
    L.savePrefs();
    toClassic("3D did not run smoothly on this device.");
    note("Switched to the lighter 2D picture to keep the game smooth. You can change this under Menu, Settings, Look.");
  }
}

// ---------------------------------------------------------------- readout

let perf = null;
let perfTimer = 0;
function togglePerf() {
  if (perf) {
    clearInterval(perfTimer);
    perf.remove();
    perf = null;
    return;
  }
  perf = document.createElement("pre");
  Object.assign(perf.style, { position: "fixed", left: "8px", top: "8px", zIndex: "80", margin: "0", padding: "6px 9px", borderRadius: "6px", background: "rgba(0,0,0,0.78)", color: "#d7f7df", font: "11px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", pointerEvents: "none", whiteSpace: "pre" });
  document.body.append(perf);
  const paint = () => {
    const s = summarize(L.frames.slice(-120));
    const lines = [`${L.name === "gameday" ? "Gameday 3D" : "Classic 2D"} (${L.setting}${L.reason && L.reason !== L.setting ? `: ${L.reason}` : ""})`, `${s.fps.toFixed(0)} fps   frame ${s.p50.toFixed(1)} ms, 95% ${s.p95.toFixed(1)} ms${L.pace ? `   screen ${Math.round(1000 / L.pace)} Hz` : ""}`];
    if (on3d()) {
      const st = L.gameday.stats();
      const pl = st.players;
      const who = pl.as === "skinned" ? `modeled (${pl.near} from the whole body)` : pl.as === "far" ? "modeled, far copies" : pl.ready && !pl.error && st.rung < BOTTOM ? "drawn in code (asked for)" : pl.ready ? "drawn in code" : "drawn in code (model loading)";
      const most = st.levels ? st.levels - 1 : BOTTOM;
      if (st.why) lines.push(`renderer ${st.renderer} (${st.why})${st.look ? `   ${st.look}   shot ${st.shot || "-"}` : ""}${st.loading ? "   loading" : ""}`);
      lines.push(`quality ${most - st.rung}/${most}   ${st.width}x${st.height}   shadows ${st.shadow || "off"}`, `players ${who}   motion ${pl.motion}${pl.error ? `   (${pl.error})` : ""}`, `${st.calls} draw calls   ${Math.round(st.triangles / 1000)}k triangles`, st.gpu || "GPU: unknown");
    }
    perf.textContent = lines.join("\n");
  };
  paint();
  perfTimer = setInterval(paint, 500);
}

// The game's own quality scaler, judged against this screen's pace.
export function qualityScaler(opts) {
  const scaler = createScaler(opts);
  return (dtMs, now, live = null) => {
    L.live = live;
    if (L.gameday && L.gameday.paced) return scaler.push(dtMs, now, null, live);
    return scaler.push(dtMs, now, L.idle ? null : L.pace, live);
  };
}

// The frame gap the game advances by (ms): evened out for the 3D picture
// (gameday/interpolate.js, createFrameClock) and as it came for 2D.
const frameClock = createFrameClock();
export function pacedGap(ms) {
  return on3d() && ms > 0 ? frameClock.next(ms) : ms;
}

// The new renderer under ?gfx=new. Each is a no-op without it.
export function lookHolds() {
  return !!(L.gameday && L.gameday.holding);
}
export const lookReplay = {
  offered: (s) => !!(L.gfx && L.gameday && L.gameday.canReplay) && L.gameday.canReplay(s),
  start: (s) => !!(L.gfx && L.gameday && L.gameday.replay) && L.gameday.replay(s),
  stop: () => !!(L.gfx && L.gameday && L.gameday.skip) && L.gameday.skip(),
};

// For the bench page and tests.
export function lookState() {
  return { name: L.name, setting: L.setting, reason: L.reason, pending: L.pending, frames: L.frames, pace: L.pace, stats: on3d() ? L.gameday.stats() : null, drawn: on3d() ? L.gameday.drawn() : null };
}
