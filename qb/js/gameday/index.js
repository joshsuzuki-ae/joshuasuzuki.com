import * as THREE from "./vendor/three.module.min.js";
import { createScene, RUNGS } from "./scene.js";
import { cameraGoal as rigGoal, easePose } from "./rigs.js";
import { momentOf } from "./motion.js";
import { drawOverlay } from "./overlay.js";
import { bannerY } from "./banner.js";

// Gameday: the 3D look. One instance owns a WebGL canvas and a flat canvas
// for labels, stacked over the game's own canvas (which keeps taking the
// pointer underneath). look.js decides when it is used and feeds it the same
// camera, state and view the 2D renderer gets.

// QB1's graphics over the stage. The camera keeps the play clear of them.
const HUD = [".topbar", ".scorebug", ".clockbug", ".radio", ".lower-third", ".tape-caption", ".hint", ".keyline", ".dock", ".side", ".rhythm"];

// opts.strict: refuse a software-only WebGL (used when the look is automatic).
// opts.hud: another page's selectors for the graphics over its stage.
// opts.onLost: called if the browser takes the WebGL context away.
export function createGameday(stage, opts = {}) {
  const host = document.createElement("div");
  host.className = "gameday-view";
  const canvas = document.createElement("canvas");
  const flat = document.createElement("canvas");
  host.append(canvas, flat);
  const small = Math.min(window.innerWidth, window.innerHeight) < 600;
  // ?players=drawn and ?motion=eased hold the players the game falls back
  // to (drawn in code, moved by eased poses), to compare them with.
  // (?bodyshadows=on is the scene's own: scene.js, bodyShadowsAsked.)
  const q = new URLSearchParams(location.search);
  // Multisampling where pixels are large; dense screens don't need it.
  const antialias = (window.devicePixelRatio || 1) < 2;
  const scene = createScene({ canvas, antialias, finePoles: !antialias, small, strict: !!opts.strict, players: q.get("players") === "drawn" ? "drawn" : "skinned", motion: q.get("motion") === "eased" ? "eased" : "captured" });
  stage.querySelector("[data-canvas]").after(host);
  let disposed = false;
  canvas.addEventListener("webglcontextlost", (ev) => {
    ev.preventDefault();
    if (!disposed && opts.onLost) opts.onLost();
  });

  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 1700);
  camera.up.set(0, 0, 1);
  const v = new THREE.Vector3();
  const g = flat.getContext("2d");
  let W = 0;
  let H = 0;
  let dpr = 1;
  let rung = 0;
  let lastState = null;
  let lastReplay = false;
  let lastView = null;
  let lastInfo = null;
  let lastNow = 0;
  let insets = { top: 0, bottom: 0, left: 0, right: 0 };
  let insetsAt = -1;
  let boxes = [];

  // How much of the stage the graphics cover on each edge, in CSS pixels, so
  // the camera keeps the play clear of them. Measured a few times a second.
  function measure(now) {
    if (now - insetsAt < 0.2) return;
    insetsAt = now;
    const rect = stage.getBoundingClientRect();
    const out = { top: 0, bottom: 0, left: 0, right: 0 };
    const seen = [];
    for (const sel of opts.hud || HUD) {
      const el = document.querySelector(sel);
      if (!el || el.hidden) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) continue;
      const x0 = Math.max(r.left, rect.left);
      const x1 = Math.min(r.right, rect.right);
      const y0 = Math.max(r.top, rect.top);
      const y1 = Math.min(r.bottom, rect.bottom);
      if (x1 - x0 < 2 || y1 - y0 < 2) continue;
      seen.push({ x1: x0 - rect.left, x2: x1 - rect.left, y1: y0 - rect.top, y2: y1 - rect.top });
      const wide = x1 - x0 > rect.width * 0.45;
      const tall = y1 - y0 > rect.height * 0.45;
      if (tall && !wide) {
        if ((x0 + x1) / 2 > rect.left + rect.width / 2) out.right = Math.max(out.right, rect.right - x0);
        else out.left = Math.max(out.left, x1 - rect.left);
      } else if ((y0 + y1) / 2 < rect.top + rect.height / 2) out.top = Math.max(out.top, y1 - rect.top);
      else out.bottom = Math.max(out.bottom, rect.bottom - y0);
    }
    insets = out;
    boxes = seen;
  }

  // The game places its popovers (audible, hot routes, More) against the
  // bottom of the stage, where this look has its graphics. Lift each one
  // clear of them as it opens. A popover opened by a finger can land under
  // that finger, and the click the browser sends when the finger lifts would
  // pick whatever item is there: it takes no clicks for a moment.
  let lastPointer = "mouse";
  const onPointer = (ev) => (lastPointer = ev.pointerType || "mouse");
  stage.addEventListener("pointerdown", onPointer, true);
  const menus = new MutationObserver((records) => {
    for (const rec of records)
      for (const el of rec.addedNodes) {
        if (!(el instanceof HTMLElement) || !el.classList.contains("menu")) continue;
        insetsAt = -1;
        measure(0);
        const sh = stage.clientHeight;
        let floor = sh - insets.bottom - 10;
        let ceil = insets.top + 8;
        // On a sideways phone the hint sits at the top, above the stage's graphics.
        const tip = !opts.hud && stage.parentElement.querySelector(":scope > .hint:not(:empty)");
        const tb = tip && tip.getBoundingClientRect();
        const st = tb ? stage.getBoundingClientRect().top : 0;
        const tipEnd = tb && tb.height && tb.bottom > st && tb.top - st < sh / 2 ? tb.bottom - st + 6 : 0;
        // A short screen: two columns, over the stage's own graphics but
        // never under the bar and the dock that stand above the stage.
        if (el.getAttribute("role") === "menu" && floor - ceil < el.scrollHeight) {
          const r = stage.getBoundingClientRect();
          const edge = (sel) => {
            const o = document.querySelector(sel);
            const b = o && o.getBoundingClientRect();
            return b && b.height && b.bottom > r.top && b.top < r.bottom ? b : null;
          };
          const bar = edge(".topbar");
          const dock = edge(".dock");
          ceil = bar ? bar.bottom - r.top + 6 : 8;
          floor = dock ? Math.min(sh - 8, dock.top - r.top - 6) : sh - 8;
          if (floor - ceil < el.scrollHeight && r.width >= 480) el.classList.add("wide");
        }
        ceil = Math.max(ceil, tipEnd);
        if (tipEnd && el.getAttribute("role") === "menu" && floor - ceil < el.scrollHeight && stage.clientWidth >= 480) el.classList.add("wide");
        el.style.maxHeight = `${Math.max(120, floor - ceil)}px`;
        el.style.overflowY = "auto";
        const top = parseFloat(el.style.top) || 0;
        el.style.top = `${Math.max(ceil, Math.min(top, floor - el.offsetHeight))}px`;
        let left = parseFloat(el.style.left) || 0;
        if (el.dataset.beside) {
          const [bx, side] = el.dataset.beside.split(",").map(Number);
          left = side > 0 ? bx : bx - el.offsetWidth;
          el.style.left = `${Math.max(8, left)}px`;
        }
        const right = stage.clientWidth - insets.right - el.offsetWidth - 8;
        if (right > insets.left + 8) el.style.left = `${Math.max(insets.left + 8, Math.min(left, right))}px`;
        if (lastPointer !== "mouse") {
          el.style.pointerEvents = "none";
          setTimeout(() => (el.style.pointerEvents = ""), 350);
        }
      }
  });
  menus.observe(stage, { childList: true });

  // The game sets its big result lettering in the middle of the stage, which
  // at the whistle is where the camera has put the ball carrier. Here it goes
  // in the band of stadium above the play (banner.js), clear of him and of
  // the man who got him, and follows if the camera brings them under it.
  const banner = stage.querySelector(".banner");
  const toast = stage.querySelector(".toast");
  let bannerAt = null;
  // The REPLAY bug goes under the toast while one is up.
  function replayInsets() {
    if (!toast || toast.hidden || !lastReplay) return insets;
    const t = toast.getBoundingClientRect();
    const r = stage.getBoundingClientRect();
    const x1 = r.width - insets.right - 16;
    if (t.right - r.left < x1 - 124 || t.left - r.left > x1) return insets;
    return { ...insets, top: Math.max(insets.top, t.bottom - r.top) };
  }
  function placeBanner(state, info, dt) {
    const big = banner && !banner.hidden ? banner.querySelector(".big") : null;
    if (!big) {
      bannerAt = null;
      return;
    }
    const size = big.offsetHeight;
    const wide = big.offsetWidth;
    const mid = banner.clientWidth / 2;
    const r = state.result;
    const ids = [r && r.kind === "sack" ? state.qb.id : state.carrier, r && r.by].filter(Boolean);
    const keep = [];
    for (const id of ids) {
      const p = state.byId[id];
      const at = info && info.get(id);
      if (!p || !at) continue;
      const pts = [project(at.head[0], at.head[1], at.head[2]), project(at.chest[0], at.chest[1], at.chest[2]), project(at.chest[0], at.chest[1], 0), project(p.x, p.y, 0)].filter(Boolean);
      if (!pts.length) continue;
      // His body, with half a yard round it; only if it is under the
      // lettering's width.
      const pad = 0.5 * Math.max(...pts.map((q) => q.scale));
      const xs = pts.map((q) => q.x);
      if (Math.max(...xs) + pad < mid - wide / 2 || Math.min(...xs) - pad > mid + wide / 2) continue;
      const ys = pts.map((q) => q.y);
      keep.push({ top: Math.min(...ys) - pad, bottom: Math.max(...ys) + pad });
    }
    let roof = insets.top;
    if (toast && !toast.hidden) {
      const t = toast.getBoundingClientRect();
      const b = banner.getBoundingClientRect();
      if (t.height && t.right > b.left + mid - wide / 2 && t.left < b.left + mid + wide / 2) {
        const span = { top: t.top - b.top, bottom: t.bottom - b.top };
        if (span.top < b.height / 2) roof = Math.max(roof, span.bottom);
        else keep.push(span);
      }
    }
    const want = bannerY({ h: banner.clientHeight, top: roof, bottom: insets.bottom, size, keep });
    bannerAt = bannerAt === null ? want : bannerAt + (want - bannerAt) * (1 - Math.exp(-dt * 10));
    banner.style.placeItems = "start center";
    big.style.marginTop = `${Math.round(bannerAt - size / 2)}px`;
  }

  // Players are drawn a little beyond true size so they read at a glance;
  // more on a narrow screen, where the formation's width sets the scale.
  const figScale = (aspect, w) => (aspect < 1 ? 1.75 : w < 900 ? 1.3 : 1.14);
  const shortScreen = (w, h) => w > h && h <= 520;
  const SHORT_ALL22 = 1.6;

  function resize(w, h, r) {
    W = w;
    H = h;
    dpr = r;
    scene.resize(w, h, r);
    flat.width = Math.round(w * r);
    flat.height = Math.round(h * r);
  }

  function project(x, y, z = 0) {
    v.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
    const depth = -v.z;
    if (depth < 0.4) return null;
    v.applyMatrix4(camera.projectionMatrix);
    return { x: (v.x * 0.5 + 0.5) * W, y: (0.5 - v.y * 0.5) * H, depth, scale: H / 2 / Math.tan((camera.fov * Math.PI) / 360) / depth };
  }

  return {
    // Where the camera wants to be: the rig for this moment of the play,
    // kept clear of the graphics.
    cameraGoal(cam, state, aspect, replay, o = {}) {
      const w = W || stage.clientWidth || 1280;
      const h = H || stage.clientHeight || 720;
      const pad = { top: 20, bottom: 22, left: 30, right: 30 };
      const safe = o.safe || {
        left: (insets.left + pad.left) / w,
        right: 1 - (insets.right + pad.right) / w,
        top: (insets.top + pad.top) / h,
        bottom: 1 - (insets.bottom + pad.bottom) / h,
      };
      const routes = o.routes !== undefined ? o.routes : lastView && state.phase === "presnap" && !o.huddle ? lastView.routes : null;
      // On the teach tape the game asks for the pocket, or the ball in the
      // air. The tape says what it is showing (as of the last frame), so the
      // run after a catch and a handoff's run are followed there too.
      const tape = replay && o.tape ? o.tape : replay && lastView ? lastView.tape : null;
      const shown = tape && lastState && lastState.byId === state.byId ? momentOf(lastState, tape) : state;
      const short = !!o.follow && shortScreen(w, h);
      const mode = cam.mode === "all22" ? "all22" : "broadcast";
      return rigGoal(mode, shown, { aspect, huddle: !!o.huddle, replay: !!replay, routes, safe, figScale: mode === "all22" && short ? SHORT_ALL22 : figScale(aspect, w), holdBottom: !!o.holdBottom, follow: !!o.follow, short });
    },
    ease: easePose,
    project,
    // Screen point to the point on the turf under it.
    unproject(sx, sy) {
      v.set((sx / W) * 2 - 1, 1 - (sy / H) * 2, 0.5).unproject(camera);
      const dx = v.x - camera.position.x;
      const dy = v.y - camera.position.y;
      const dz = v.z - camera.position.z;
      if (dz >= -1e-4) return null;
      const t = -camera.position.z / dz;
      return { x: camera.position.x + dx * t, y: camera.position.y + dy * t };
    },
    // cheer: how loud the crowd is, 0 to 1.
    render(cam, state, view, w, h, now, cheer = 0) {
      const r = Math.min(window.devicePixelRatio || 1, 2);
      if (w !== W || h !== H || r !== dpr) resize(w, h, r);
      const q = Math.max(0, Math.min(RUNGS.length - 1, view.quality || 0));
      if (q !== rung) rung = q;
      scene.setQuality(rung);
      measure(now);
      const cut = state !== lastState || !!view.replay !== lastReplay;
      const dt = Math.max(0, Math.min(0.1, now - lastNow));
      lastNow = now;
      lastState = state;
      lastReplay = !!view.replay;
      lastView = view;

      camera.fov = cam.fov;
      camera.aspect = w / h;
      camera.position.set(cam.x, cam.y, cam.z);
      if (view.shake) {
        // A hit: the picture jolts.
        camera.position.x += (Math.random() - 0.5) * view.shake * 0.9;
        camera.position.z += (Math.random() - 0.5) * view.shake * 0.6;
      }
      camera.lookAt(cam.lx, cam.ly, cam.lz);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);

      const scale = cam.mode === "all22" ? (view.chips && shortScreen(w, h) ? SHORT_ALL22 : 1) : figScale(w / h, w);
      // view.lead: seconds since the simulation's last step, so the players
      // and the ball move on frames that fall between steps.
      const { info } = scene.update({ state, view, now, figScale: scale, ballScale: 1.7 * scale, focus: [cam.lx, cam.ly], camera, cut, lead: view.lead || 0, cheer });
      lastInfo = info;
      scene.render(camera);
      placeBanner(state, info, dt);

      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      drawOverlay({ g, W: w, H: h, state, view, now, project, info, small: w < 600, hud: view.chips ? boxes : null, insets: view.chips ? replayInsets() : null });
    },
    // The box a player was drawn in on the last frame, in CSS pixels.
    body(id) {
      const at = lastInfo && lastInfo.get(id);
      if (!at) return null;
      const head = project(at.head[0], at.head[1], at.head[2] + 0.15);
      const foot = project(at.chest[0], at.chest[1], 0);
      return head && foot ? { head, foot } : null;
    },
    // What each player was drawn doing on the last frame (the pose's kind),
    // for tests and tools.
    drawn() {
      return lastInfo ? Object.fromEntries([...lastInfo].map(([id, v]) => [id, v.kind])) : {};
    },
    stats() {
      return { ...scene.stats(), width: Math.round(W * dpr * RUNGS[rung].scale), height: Math.round(H * dpr * RUNGS[rung].scale), gpu: scene.gpu() };
    },
    dispose() {
      disposed = true;
      menus.disconnect();
      if (banner) banner.style.placeItems = "";
      stage.removeEventListener("pointerdown", onPointer, true);
      scene.dispose();
      host.remove();
    },
  };
}
