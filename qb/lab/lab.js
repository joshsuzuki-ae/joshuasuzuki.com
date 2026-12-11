// QB1 art-direction lab. Loads the real game (same page, same modules) and
// draws its live sim state with a candidate look instead of the shipped
// renderer: a field renderer mounted over the game's canvas plus a skin for
// the whole screen. Nothing here is linked from the game.
//
//   /qb/lab/?look=a   Gameday      (WebGL, full stadium, TV broadcast UI)
//   /qb/lab/?look=b   Prime Time   (WebGL, night stage, letterbox UI)
//   /qb/lab/?look=c   Film Room    (Canvas 2D, coaches' tape, clipboard UI)
//   /qb/lab/          the shipped look, for comparison
import { app } from "../js/main.js?v=2";
import { KNOBS } from "../js/sim/knobs.js";
import { step } from "../js/sim/engine.js";
import { visionFor, updateMemory } from "../js/sim/vision.js";
import { lineProgress } from "../js/app/call-flow.js";

const LOOKS = {
  a: { name: "A · Gameday", load: () => import("./looks/a-gameday.js") },
  b: { name: "B · Prime Time", load: () => import("./looks/b-primetime.js") },
  c: { name: "C · Film Room", load: () => import("./looks/c-filmroom.js") },
};

const stage = document.querySelector("[data-stage]");
const gameCanvas = document.querySelector("[data-canvas]");
const params = new URLSearchParams(location.search);
const lab = { look: "current", active: null, host: null, frames: 0, stats: { ms: 0, n: 0, max: 0, samples: [] }, error: null, pending: null };

function huddleSpot(state, p) {
  const c = { x: state.ballX, y: state.los - 9 };
  if (p.pos === "QB") return { x: c.x, y: c.y + 1.7, facing: -Math.PI / 2 };
  const ol = state.offense.filter((q) => q.pos === "OL");
  const skill = state.offense.filter((q) => q.pos !== "OL" && q.pos !== "QB");
  const row = p.pos === "OL" ? ol : skill;
  const k = row.indexOf(p);
  const n = row.length;
  const x = (k - (n - 1) / 2) * (p.pos === "OL" ? 1.25 : 1.05);
  const y = p.pos === "OL" ? c.y - 1.1 - Math.abs(x) * 0.12 : c.y + 0.1 - Math.abs(x) * 0.18;
  return { x: c.x + x, y, facing: Math.PI / 2 };
}

const smooth = (t) => t * t * (3 - 2 * t);

// The sim keeps the real alignment during the huddle; the picture puts the
// offense in the huddle (k = 0) and jogs it to the line (k = 1), exactly as
// the game's own loop does.
function placeHuddle(state, k) {
  const saved = [];
  const jog = (app.plan && app.plan.jog) || 1;
  state.offense.forEach((p, i) => {
    saved.push([p, p.x, p.y, p.facing, p.vx, p.vy]);
    const hs = huddleSpot(state, p);
    const delay = p.pos === "OL" ? 0 : 0.08 + (i % 5) * 0.04;
    const kk = Math.max(0, Math.min(1, (k - delay) / (1 - 0.28)));
    const e = smooth(kk);
    const dx = p.x - hs.x;
    const dy = p.y - hs.y;
    p.x = hs.x + dx * e;
    p.y = hs.y + dy * e;
    const moving = kk > 0 && kk < 1;
    const speed = moving ? (Math.hypot(dx, dy) / (jog * 0.72)) * 1.5 * (6 * kk * (1 - kk)) : 0;
    const ang = Math.atan2(dy, dx);
    p.vx = Math.cos(ang) * speed;
    p.vy = Math.sin(ang) * speed;
    if (moving) p.facing = ang;
    else if (kk <= 0) p.facing = hs.facing;
  });
  return saved;
}

function restorePlayers(saved) {
  for (const [p, x, y, f, vx, vy] of saved) {
    p.x = x;
    p.y = y;
    p.facing = f;
    p.vx = vx;
    p.vy = vy;
  }
}

// How much of the stage the skin's HUD covers on each edge, in CSS pixels,
// so each look can keep the play clear of it.
function measureInsets(rect) {
  const inset = { top: 0, bottom: 0, left: 0, right: 0 };
  const sel = [".topbar", ".scorebug", ".clockbug", ".radio", ".lower-third", ".tape-caption", ".hint", ".keyline", ".dock", ".side", ".rhythm"];
  for (const s of sel) {
    const el = document.querySelector(s);
    if (!el || el.hidden) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const x0 = Math.max(r.left, rect.left);
    const x1 = Math.min(r.right, rect.right);
    const y0 = Math.max(r.top, rect.top);
    const y1 = Math.min(r.bottom, rect.bottom);
    if (x1 - x0 < 2 || y1 - y0 < 2) continue;
    const wide = x1 - x0 > rect.width * 0.45;
    const tall = y1 - y0 > rect.height * 0.45;
    if (tall && !wide) {
      if ((x0 + x1) / 2 > rect.left + rect.width / 2) inset.right = Math.max(inset.right, rect.right - x0);
      else inset.left = Math.max(inset.left, x1 - rect.left);
    } else if ((y0 + y1) / 2 < rect.top + rect.height / 2) inset.top = Math.max(inset.top, y1 - rect.top);
    else inset.bottom = Math.max(inset.bottom, rect.bottom - y0);
  }
  return inset;
}

function viewFor(now) {
  const s = app.state || app.preview;
  if (!s) return null;
  const live = s === app.state;
  const presnap = s.phase === "presnap";
  const huddleK = live && app.flow && presnap ? lineProgress(app.flow) : 1;
  let vision = null;
  if (live && !app.replay && !app.huddle && (s.phase === "live" || s.phase === "air") && app.mem) {
    const v = visionFor(s, KNOBS);
    if (v) vision = { v, mem: app.mem, now };
  }
  return {
    state: s,
    live,
    huddleK,
    huddle: huddleK < 1,
    vision,
    theme: app.theme,
    // The game's own route lists: the called play at the line (with any
    // motion still to come), and the routes as run once the ball is snapped.
    routes: presnap && live && huddleK >= 1 && app.routeCache ? app.routeCache.list : null,
    knownRoutes: live && !presnap && app.known && app.known.state === s ? app.known.list : null,
    focusId: !live ? null : presnap ? app.hoverId : s.qbEyes && s.qbEyes.id,
    reveal: s.phase === "dead" && live,
    replay: !!app.replay,
    tele: app.replay ? app.replay.tele : null,
    now,
    snap: lab.snapCam > 0,
  };
}

function frame(t) {
  requestAnimationFrame(frame);
  const L = lab.active;
  if (!L) return;
  const rect = stage.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (rect.width !== lab.W || rect.height !== lab.H || dpr !== lab.dpr) {
    lab.W = rect.width;
    lab.H = rect.height;
    lab.dpr = dpr;
    L.resize(rect.width, rect.height, dpr);
    lab.snapCam = 3;
  }
  const view = viewFor(t / 1000);
  if (!view) return;
  view.W = rect.width;
  view.H = rect.height;
  view.insets = measureInsets(rect);
  const s = view.state;
  const saved = view.huddle ? placeHuddle(s, view.huddleK) : null;
  const ballState = s.ball.state;
  if (app.replay) s.ball.state = s._replayBallAir ? "air" : "carried";
  const t0 = performance.now();
  try {
    L.render(view);
  } catch (e) {
    if (!lab.error) console.error(e);
    lab.error = String((e && e.stack) || e);
  }
  const ms = performance.now() - t0;
  if (app.replay) s.ball.state = ballState;
  if (saved) restorePlayers(saved);
  lab.frames++;
  if (lab.snapCam > 0) lab.snapCam--;
  const st = lab.stats;
  st.ms += ms;
  st.n++;
  st.max = Math.max(st.max, ms);
  if (st.samples.length < 4000) st.samples.push(ms);
}

async function setLook(name) {
  if (!LOOKS[name]) name = "current";
  if (lab.active) {
    lab.active.dispose();
    lab.active = null;
  }
  if (lab.host) {
    lab.host.remove();
    lab.host = null;
  }
  lab.look = name;
  lab.error = null;
  document.documentElement.dataset.look = name;
  for (const b of document.querySelectorAll("[data-lab-look]")) b.classList.toggle("on", b.dataset.labLook === name);
  if (name === "current") return;
  const mod = await LOOKS[name].load();
  if (lab.look !== name) return;
  const host = document.createElement("div");
  host.className = "lab-view";
  gameCanvas.after(host);
  lab.host = host;
  lab.W = 0;
  lab.active = await mod.create(host);
  lab.snapCam = 3;
  lab.frames = 0;
  lab.stats = { ms: 0, n: 0, max: 0, samples: [] };
}

function buildSwitcher() {
  const bar = document.createElement("div");
  bar.className = "lab-switch";
  const label = document.createElement("span");
  label.textContent = "Look";
  bar.append(label);
  for (const [id, name] of [["current", "Shipped"], ...Object.entries(LOOKS).map(([k, v]) => [k, v.name])]) {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.labLook = id;
    b.textContent = name;
    b.addEventListener("click", () => {
      const u = new URL(location.href);
      u.searchParams.set("look", id);
      history.replaceState(null, "", u);
      setLook(id);
    });
    bar.append(b);
  }
  document.body.append(bar);
  if (params.has("shots")) bar.hidden = true;
}

// Hooks for the capture and perf scripts.
window.qbLab = {
  app,
  lab,
  setLook,
  freeze() {
    lab.wasPaused = app.paused;
    app.paused = true;
  },
  unfreeze() {
    app.paused = !!lab.wasPaused;
  },
  // Wait until the mounted look has drawn `n` more frames.
  async settled(n = 4) {
    await document.fonts.ready;
    const target = lab.frames + n;
    await new Promise((resolve) => {
      const tick = () => (lab.look === "current" || lab.frames >= target || lab.error ? resolve() : requestAnimationFrame(tick));
      requestAnimationFrame(tick);
    });
    return lab.error;
  },
  snapCamera() {
    lab.snapCam = 3;
  },
  // With the sim frozen, advance it tick by tick to an exact play time, so a
  // capture run throws on the same tick every time. The QB's memory of the
  // defense ages as it would have in real time.
  stepTo(t) {
    const s = app.state;
    if (!s || !app.paused) return null;
    const now = performance.now() / 1000;
    const span = Math.max(0, t - s.t);
    if (app.mem) for (const m of app.mem.values()) m.t -= span;
    while (s.phase === "live" && s.t < t - 1e-9) {
      step(s);
      const v = app.mem && visionFor(s, KNOBS);
      if (v) updateMemory(app.mem, s, v, now - Math.max(0, t - s.t));
    }
    return s.t;
  },
  info() {
    return lab.active && lab.active.info ? lab.active.info() : null;
  },
};

buildSwitcher();
requestAnimationFrame(frame);
setLook(params.get("look") || "current");
