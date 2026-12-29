// First person's picture with ?gfx=new: the same surface as picture.js,
// drawn by the new renderer wherever chooseRenderer() allows it and by
// today's otherwise. Nothing here runs without the flag.
import { createPicture } from "./picture.js";
import { createWorld, THREE } from "../../js/gameday/world.js";
import { isSoftwareRenderer } from "../../js/gameday/policy.js";
import { createGate, createSwitchingWorld, probeDevice, gfxFlag, gfxAsked, GFX_CREDITS } from "../../js/gameday/gfx-gate.js";

export const NEXT_LEVELS = 3;
const NEXT_FIXED = { high: 0, medium: 1, low: 2 };
const FIELD_W = 160 / 3;
// About the pixels of a 1920 x 1200 picture at 1.5x. Beyond that the cost
// grows with little to see.
const MOST_PIXELS = 4.2e6;

// The gate for this visit, or null without the flag.
export function nextGate(search, opts = {}) {
  const flag = gfxFlag(search);
  if (!gfxAsked(flag)) return null;
  let device = opts.device || null;
  const probe = () => (device ||= (opts.probe || probeDevice)());
  return Object.assign(createGate({ ...opts, flag, probe }), { hasWebgl: () => !!probe().webgl });
}
export const creditsWith = (gate, credits) => (gate ? [...credits, ...GFX_CREDITS] : credits);

export const nextLevel = (quality, fixed = null) => (fixed !== null ? Math.max(0, Math.min(NEXT_LEVELS - 1, Math.round(fixed) || 0)) : NEXT_FIXED[quality] ?? null);

// Chooses among the new renderer's levels, one verdict a snap. Levels
// change only when a snap ends. A rate that a step down does not improve
// and that may be a capped display is accepted. When the lowest level
// misses 60 fps over several snaps, `onTooSlow` hears of it once.
const PACE = { target: 1000 / 60, slow: 1.15, crawl: 36, least: 1200, give: 3, gain: 0.92, patience: 6, most: 40 };
export function createNextPacer({ enabled = true, start = 0, onTooSlow = null } = {}) {
  let seen = [], sum = 0, skip = 0, stalls = 0, trial = null, strikes = 0, calm = 0, patience = PACE.patience, raised = -1, snaps = 0, told = false;
  const p = {
    level: start,
    enabled,
    cap: 0,
    mean: PACE.target,
    changes: 0,
    tick(ms, live) {
      if (!p.enabled || !(ms > 0)) return false;
      if (live) {
        // The first frames of a play and one long stall say little.
        if (skip++ < 8 || ms > 2000) return false;
        stalls = ms > 250 ? stalls + 1 : 0;
        if (stalls && stalls < 4 && seen.length > 20) return false;
        const m = Math.min(ms, 1000);
        seen.push(m);
        sum += m;
        return false;
      }
      skip = 0;
      if (sum < PACE.least || seen.length < 12) return false;
      const mean = (p.mean = sum / seen.length);
      seen = [];
      sum = 0;
      return settle(mean);
    },
    // Drops what was measured, as when the renderer changes.
    clear() { seen = []; sum = skip = 0; trial = null; },
  };
  const go = (level) => { p.level = level; p.changes++; calm = strikes = 0; return true; };
  function settle(mean) {
    snaps++;
    if (p.cap && mean < p.cap * 0.8) p.cap = 0;
    if (trial) {
      const t = trial;
      trial = null;
      if (mean > t.mean * PACE.gain) {
        if (p.level < NEXT_LEVELS - 1) { trial = t; return go(p.level + 1); }
        if (mean <= PACE.crawl) { p.cap = Math.max(mean, t.mean); return go(t.from); }
      }
    }
    const budget = Math.max(PACE.target, p.cap);
    if (mean > budget * PACE.slow) {
      calm = 0;
      strikes++;
      if (p.level < NEXT_LEVELS - 1) {
        if (mean <= PACE.crawl && strikes < 2 && (raised < 0 || snaps - raised > 3)) return false;
        if (raised >= 0 && snaps - raised <= 3) patience = Math.min(PACE.most, patience * 2);
        if (mean <= PACE.crawl) trial = { from: p.level, mean };
        return go(mean > 70 ? NEXT_LEVELS - 1 : p.level + 1);
      }
      if (strikes >= PACE.give && !told) { told = true; if (onTooSlow) onTooSlow(mean); }
      return false;
    }
    strikes = 0;
    calm = mean < budget * 1.06 ? calm + 1 : 0;
    if (p.level > 0 && calm >= patience) { raised = snaps; return go(p.level - 1); }
    return false;
  }
  return p;
}

// Stands in for perf.js's governor while either renderer may draw. Each
// keeps its own level.
export function createSplitGovernor(today, next, isNext) {
  const on = () => (isNext() ? next : today);
  return {
    today, next,
    get level() { return on().level; },
    set level(v) { on().level = v; },
    get enabled() { return on().enabled; },
    set enabled(v) { today.enabled = next.enabled = v; },
    get cap() { return on().cap; },
    tick: (ms, live) => on().tick(ms, live),
  };
}

// What the shadows and contact shade center on.
export function focusFor(frame, cam, out = [0, 0]) {
  const s = frame.state, b = s.ball || {};
  const away = (s.phase === "air" || s.phase === "yac" || s.phase === "dead" || frame.replay) && Number.isFinite(b.x) && b.x > -50 && b.y > -30 && b.y < 130;
  if (frame.eyes !== undefined) {
    // Twelve yards downfield of the eye, leaning toward a ball gone far.
    out[0] = cam.x + Math.cos(cam.yaw) * 4;
    out[1] = cam.y + 10 + Math.sin(cam.yaw) * 2;
    if (away) { out[0] += (b.x - out[0]) * 0.3; out[1] += Math.max(0, Math.min(14, (b.y - out[1]) * 0.5)); }
    return out;
  }
  if (away) { out[0] = b.x; out[1] = b.y; return out; }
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

const STEADY_MS = 900; // how long a choice in a list rests before its stadium is built

// `host`: { gate, quality(), swap(canvas), onSwap(which, choice), onReady(), onBroken(error), mount? }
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
        return (host.mount || createWorld)(el, { ...opts, finePoles: !opts.antialias });
      } catch (e) {
        setTimeout(() => host.onBroken && host.onBroken(e));
        return idleWorld();
      }
    },
    options: () => ({ calmCrowd: opts.calmCrowd, cheerCrowd: opts.cheerCrowd }),
    camera: ({ fov, near }) => { const c = new THREE.PerspectiveCamera(fov, 1, near, 1700); c.up.set(0, 0, 1); return c; },
    onSwap: (which, choice) => { side = null; host.onSwap(which, choice); },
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
    get choice() { return world.choice; },
    // Extra time before the loading sheet offers a way out: a build past
    // the gate's own limit falls back by itself.
    get patience() { return world.building && host.gate.timeoutMs ? host.gate.timeoutMs : 0; },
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
