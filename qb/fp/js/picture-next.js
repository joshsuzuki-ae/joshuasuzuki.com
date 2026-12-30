// First person's picture with the new renderer (?gfx=new, or no flag once
// GFX_DEFAULT is on): the same surface as picture.js, drawn by the new
// renderer wherever chooseRenderer() allows it and by today's otherwise.
// Nothing here runs while gfxAsked() says no.
import { createPicture } from "./picture.js";
import { createWorld, THREE } from "../../js/gameday/world.js";
import { isSoftwareRenderer } from "../../js/gameday/policy.js";
import { createGate, createSwitchingWorld, probeDevice, deviceSide, gfxFlag, gfxAsked, GFX_CREDITS, GFX_CHOICES } from "../../js/gameday/gfx-gate.js";
import { NEXT_LEVELS, createNextPacer, gameOver } from "../../js/gameday/gfx-pace.js";
import { h } from "../../js/ui/dom.js";

export { NEXT_LEVELS, createNextPacer };
const NEXT_FIXED = { high: 0, medium: 1, low: 2 };
const FIELD_W = 160 / 3;
// About the pixels of a 1920 x 1200 picture at 1.5x. Beyond that the cost
// grows with little to see.
const MOST_PIXELS = 4.2e6;

// The gate for this visit, or null where the new renderer is not asked for.
export function nextGate(search, opts = {}) {
  const flag = gfxFlag(search);
  if (!gfxAsked(flag, opts.byDefault)) return null;
  let device = opts.device || null;
  const probe = () => (device ||= (opts.probe || probeDevice)());
  const gate = Object.assign(createGate({ patient: true, side: opts.probe ? null : deviceSide, ...opts, flag, probe }), { hasWebgl: () => !!probe().webgl });
  const page = opts.page || globalThis.window;
  offerChoice(gate, page);
  // The picture is made a few frames from now; fetch its code meanwhile.
  // Probing the GPU takes a while, so the page paints first.
  if (opts.early ?? (!!page && typeof page.requestAnimationFrame === "function" && !opts.load && !opts.probe && !opts.device)) {
    const go = () => gate.early({ quality: savedQuality(search, page) });
    const soon = () => (opts.early ? go() : page.requestAnimationFrame(() => setTimeout(go, 0)));
    // On the page the probe waits behind the menu's first frame, so a
    // worker asks. `probed` settles once it has answered. Whoever needs
    // the answer sooner probes on the page.
    const ahead = opts.aside || !opts.early ? gate.ahead({ quality: savedQuality(search, page), ask: opts.aside }) : null;
    if (ahead) gate.probed = ahead.then((d) => { device ||= d; if (d) go(); else soon(); return !!d; });
    else soon();
  }
  return gate;
}

// The quality setting as main.js will read it.
function savedQuality(search, page) {
  const asked = new URLSearchParams(search).get("quality");
  if (asked) return asked;
  try { return (JSON.parse(page.localStorage.getItem("qb-fp:v1")) || {}).quality || "auto"; } catch { return "auto"; }
}

// Offers the choice between enhanced and standard graphics to menus that
// take settings from window.fpMenusQueue. Menus without it ignore this.
function offerChoice(gate, page) {
  if (!page || typeof page.addEventListener !== "function") return;
  const id = "graphics.renderer";
  gate.moved = () => { if (page.fpMenus && page.fpMenus.changed) page.fpMenus.changed(id); };
  (page.fpMenusQueue ||= []).push({
    id, group: "Graphics", order: 5, type: "choice", label: "Graphics mode",
    options: Object.entries(GFX_CHOICES), default: "enhanced",
    about: "Enhanced draws a more detailed stadium and players. Standard is lighter on your device.",
    hint: () => { const row = gate.setting(); return row ? row.note : ""; },
    when: () => !!gate.setting(),
    get: () => { const row = gate.setting(); return row ? row.value : "standard"; },
    set: (v) => { const row = gate.setting(); if (row) row.set(v); },
  });
}
export const creditsWith = (gate, credits) => (gate ? [...credits, ...GFX_CREDITS] : credits);

export const nextLevel = (quality, fixed = null) => (fixed !== null ? Math.max(0, Math.min(NEXT_LEVELS - 1, Math.round(fixed) || 0)) : NEXT_FIXED[quality] ?? null);

// Stands in for perf.js's governor while either renderer may draw. Each
// keeps its own level. `still()` says whether a held frame draws and
// builds nothing.
export function createSplitGovernor(today, next, isNext, still = () => true) {
  const on = () => (isNext() ? next : today);
  let rested = 0, open = null, judged = null;
  return {
    today, next,
    get level() { return on().level; },
    set level(v) { on().level = v; },
    get enabled() { return on().enabled; },
    set enabled(v) { today.enabled = next.enabled = v; },
    get cap() { return on().cap; },
    // `snap`: the state of the snap on screen. Its play and the replay
    // after it are one play to the new renderer's pacer, however they
    // pause in between, so each snap gets one verdict.
    tick(ms, live, snap = null) {
      rested = 0;
      if (!isNext()) { open = null; return today.tick(ms, live); }
      if (judged) {
        // Back on the card of a snap already judged: its replay is over too.
        if (snap === judged) live = false;
        else if (snap) judged = null;
      }
      if (live) open = snap;
      else if (open && snap === open && snap.phase === "dead") return false;
      else open = null;
      return next.tick(ms, live);
    },
    // A frame while `game` is held under a menu or its summary. The last
    // play of a finished game is judged here, once.
    rest(ms, game) {
      if (!isNext()) return false;
      rested = still() ? rested + 1 : 0;
      if (rested > 10) next.idle(ms);
      if (!gameOver(game)) return false;
      if (open) { judged = open; open = null; }
      return next.finish();
    },
    // Before another game's renderer is chosen.
    end: () => isNext() && next.finish(),
  };
}

// What the shadows and contact shade center on.
export function focusFor(frame, cam, out = [0, 0]) {
  const s = frame.state;
  let b = s.ball || {};
  // The tape writes (0, 0, 0) for a ball never thrown: held, handed off,
  // or dead after a sack or scramble. Stopping the tape leaves it there.
  const untaped = b.x === 0 && b.y === 0 && !b.z;
  // Whoever has that ball in a replay: the back after a handoff, else the quarterback.
  const holder = untaped && frame.replay ? (s.carrier && s.byId && s.byId[s.carrier]) || s.qb || null : null;
  let away = !untaped && (s.phase === "air" || s.phase === "yac" || s.phase === "dead" || frame.replay) && Number.isFinite(b.x) && b.x > -50 && b.y > -30 && b.y < 130;
  if (frame.eyes !== undefined) {
    // Twelve yards downfield of the eye, leaning toward a ball gone far.
    out[0] = cam.x + Math.cos(cam.yaw) * 4;
    out[1] = cam.y + 10 + Math.sin(cam.yaw) * 2;
    if (holder && holder !== s.qb) { b = holder; away = true; }
    if (away) { out[0] += (b.x - out[0]) * 0.3; out[1] += Math.max(0, Math.min(14, (b.y - out[1]) * 0.5)); }
    return out;
  }
  if (away) { out[0] = b.x; out[1] = b.y; return out; }
  // Ten yards ahead of him, as world.js centers by default.
  if (holder) { out[0] = holder.x; out[1] = holder.y + 10; return out; }
  const d = cam.pitch < -0.05 ? Math.min(60, cam.z / Math.tan(-cam.pitch)) : 20;
  out[0] = cam.x + Math.cos(cam.yaw) * d;
  out[1] = cam.y + Math.sin(cam.yaw) * d;
  return out;
}

// The view from the sideline between possessions, in the new stadium:
// from `cam` as sidelineCamera() left it to a clear spot aimed at the
// new main screen. `clear` is world.staging.clear.
export function nextSideline(cam, board, clear) {
  const [bx, by, bz] = board.at;
  const inward = cam.x < FIELD_W / 2 ? 1 : -1;
  const things = (clear && clear.things) || [];
  const room = (x, y) => {
    let r = 99;
    const yaw = Math.atan2(by - y, bx - x);
    for (const o of things) {
      const dx = o.x - x, dy = o.y - y, d = Math.hypot(dx, dy) - o.r;
      if (d > 14) continue;
      const a = Math.abs(Math.atan2(Math.sin(Math.atan2(dy, dx) - yaw), Math.cos(Math.atan2(dy, dx) - yaw)));
      // Something in view needs more room than something behind.
      r = Math.min(r, a < 1.3 ? d / 3 : d);
    }
    return r;
  };
  let best = [cam.x, cam.y], score = -Infinity;
  for (const k of [1, 2, 3, 4.5]) {
    for (const j of [0, 3, -3, 6, -6, 10, -10]) {
      const x = cam.x + inward * k, y = cam.y + j;
      const sc = Math.min(room(x, y), 3) - 0.04 * k - 0.01 * Math.abs(j);
      if (sc > score) { score = sc; best = [x, y]; }
    }
  }
  [cam.x, cam.y] = best;
  const dx = bx - cam.x, dy = by - cam.y, d = Math.hypot(dx, dy);
  cam.yaw = Math.atan2(dy, dx);
  // Field along the bottom, the screen in the upper half.
  const up = Math.atan2(bz - cam.z, d);
  cam.fov = 58;
  cam.pitch = Math.max(up * 0.7, up - (cam.fov * Math.PI) / 180 / 2 + Math.atan2(board.h * 0.75, d));
  cam.roll = 0;
  return cam;
}

// What the slow-loading sheet says while the new renderer loads.
export const WAY_OUT = Object.freeze({
  say: "The new graphics are still loading. The game starts by itself when they're ready, or you can play now with the standard graphics.",
  leave: "Use standard graphics",
  wait: "Keep waiting",
});

const STEADY_MS = 900; // how long a choice in a list rests before its stadium is built

// `host`: { gate, quality(), live?(), swap(canvas), onSwap(which, choice), onReady(), onBroken(error), mount? }
// Null when the browser has no WebGL 2, as createPicture().
export function createNextPicture(canvas, opts, host) {
  if (host.gate.hasWebgl && !host.gate.hasWebgl()) return null;
  const cam = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
  const focus = [0, 0];
  let side = null, asked = null, soon = 0;
  const world = createSwitchingWorld(canvas, {
    gate: host.gate,
    first: null,
    quality: host.quality,
    swap: host.swap,
    mount: (el) => {
      try {
        return (host.mount || createWorld)(el, { ...opts, finePoles: !opts.antialias, ...(host.weight ? { weight: host.weight } : {}) });
      } catch (e) {
        setTimeout(() => host.onBroken && host.onBroken(e));
        return idleWorld();
      }
    },
    // `live` gives the snap about to be drawn, which a build dresses ahead.
    options: () => ({ cheerCrowd: opts.cheerCrowd, live: host.live || null, ...(host.weight ? { weight: host.weight } : {}) }),
    camera: ({ fov, near }) => { const c = new THREE.PerspectiveCamera(fov, 1, near, 1700); c.up.set(0, 0, 1); return c; },
    onSwap: (which, choice) => {
      side = null;
      host.onSwap(which, choice);
      if (host.gate.moved) queueMicrotask(host.gate.moved);
    },
  });
  const outer = createPicture(canvas, { world });
  const isNew = () => world.renderer === "new";
  let last = null;
  const stop = () => { clearTimeout(soon); soon = 0; };
  const change = (theme, snap) => {
    stop();
    side = null;
    asked = theme;
    const p = world.change(theme, snap);
    p.then(() => host.onReady && host.onReady());
    return p;
  };
  return {
    world,
    get gpu() { return String(world.gpu() || ""); },
    get software() { return !isNew() && isSoftwareRenderer(world.gpu()); },
    get isNew() { return isNew(); },
    get levels() { return isNew() ? NEXT_LEVELS : null; },
    get building() { return world.building; },
    // { stage, share } for a loading bar, or null when nothing loads.
    get progress() { return world.progress; },
    get choice() { return world.choice; },
    // Extra time before the loading sheet offers a way out. ?gfx=force is
    // for test machines, whose builds may take minutes.
    get patience() { return world.building && host.gate.forced ? host.gate.timeoutMs : 0; },
    // While the new renderer loads, offers today's renderer on the
    // slow-loading sheet in place of Try again, which then keeps waiting.
    // Returns { button, go } for it, or null when nothing is loading.
    wayOut({ sheet, again }) {
      if (!world.building) return null;
      const wait = () => again.click();
      const fit = { flex: "1 1 auto", padding: "0 12px", whiteSpace: "nowrap" };
      const out = h("button", { class: "tv-slow-primary", type: "button", style: fit, onclick: () => { world.fall("skipped", "the player chose today's renderer"); wait(); } }, WAY_OUT.leave);
      const back = h("button", { type: "button", style: fit, onclick: wait }, WAY_OUT.wait);
      sheet.querySelector(".tv-slow-copy").textContent = WAY_OUT.say;
      again.after(out, back);
      again.remove();
      return { button: out, go: () => out.click() };
    },
    get size() { return last || outer.size; },
    stats: outer.stats,
    retryPlayers: outer.retryPlayers,
    onLost: outer.onLost,
    dispose() { stop(); return outer.dispose(); },
    // Decides which renderer draws a game, before any of it is shown.
    // `list`: chosen in passing from a list, where building a stadium
    // for each row crossed would hold the page up.
    prepare(theme, snap = null, list = false) {
      if (!list || !isNew()) return change(theme, snap);
      stop();
      soon = setTimeout(() => change(theme, snap), STEADY_MS);
      return Promise.resolve(world.choice);
    },
    resize(w, h, dpr, level) {
      if (!isNew()) { last = null; return outer.resize(w, h, dpr, level); }
      const ratio = Math.min(dpr, Math.max(1, Math.sqrt(MOST_PIXELS / Math.max(1, w * h))));
      last = { w, h, ratio };
      world.setLevel(level);
      world.resize(w, h, ratio);
    },
    aim(c) { if (isNew()) Object.assign(cam, { x: c.x, y: c.y, z: c.z, yaw: c.yaw, pitch: c.pitch }); outer.aim(c); },
    // Adjusts the sideline view for the new stadium.
    sideline(c, spot) {
      const w = isNew() && world.world;
      if (!w || !w.board) return c;
      w.setSnap(spot);
      const key = `${c.x}|${c.y}|${spot.los}|${spot.togo}`;
      if (!side || side.key !== key) side = { key, cam: nextSideline({ x: c.x, y: c.y, z: c.z }, w.board, w.staging.clear) };
      return Object.assign(c, side.cam);
    },
    draw(frame) {
      if (isNew()) {
        if (!frame.focus) frame.focus = focusFor(frame, cam, focus);
        // Until its turn the stadium in hand stays.
        if (soon) frame.theme = asked;
      }
      return outer.draw(frame);
    },
    screen: outer.screen,
    ground: outer.ground,
    instead: outer.instead,
  };
}

// Holds the place of a world that could not be made.
function idleWorld() {
  return {
    camera: () => new THREE.PerspectiveCamera(), resize() {}, setQuality() {}, onLost() {}, dispose() {}, retryPlayers() {},
    draw: () => ({ players: new Map(), ball: null }), screen: () => null, ground: () => null, gpu: () => "",
    stats: () => ({ calls: 0, triangles: 0, rung: 0, scale: 1, shadow: 0, players: { ready: false, error: "" } }),
  };
}
