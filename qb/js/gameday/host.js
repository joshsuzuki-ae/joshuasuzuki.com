import * as THREE from "./vendor/three.module.min.js";
import { momentOf } from "./motion.js";
import { drawOverlay } from "./overlay.js";
import { bannerY } from "./banner.js";

// The part of Gameday that belongs to the page whichever renderer draws the
// picture: the canvases over the game's own, the room the graphics take,
// the camera that projection and clicks share, where the banner goes and
// the labels laid over the field.

// QB1's graphics over the stage. The camera keeps the play clear of them.
const HUD = [".topbar", ".scorebug", ".clockbug", ".radio", ".lower-third", ".tape-caption", ".hint", ".keyline", ".dock", ".side", ".rhythm"];

// makeBackend(canvas) builds the renderer on a fresh canvas. If it throws,
// nothing has been added to the page. What it returns has:
//   figScale(aspect, w)        how much larger than life players are drawn
//   goal(mode, state, shot)    where the camera should be (shot as in rigs.js)
//   ease(cam, goal, dt, snap)  moves cam on by one frame
//   resize(w, h, dpr), setQuality(q), dispose()
//   update({ state, view, now, figScale, ballScale, focus, camera, cut, lead, cheer })
//                              poses the frame and returns { info }, as scene.js does
//   render(camera)             draws it
//   stats(w, h, dpr)           the figures for the readout
//   shake                      false to leave the camera still on a hit
//   layout(state)              optional: a key that changes with the layout
//                              over the stage, to measure it at once
// update() may also return a `view` of its own; on a view that is not
// the game's (a replay it runs) the labels follow it and the banner rests.
export function createHost(stage, opts, makeBackend) {
  const host = document.createElement("div");
  host.className = "gameday-view";
  const canvas = document.createElement("canvas");
  const flat = document.createElement("canvas");
  host.append(canvas, flat);
  const backend = makeBackend(canvas);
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
  let lastState = null;
  let lastReplay = false;
  let lastView = null;
  let lastInfo = null;
  let lastNow = 0;
  let insets = { top: 0, bottom: 0, left: 0, right: 0 };
  let insetsAt = -1;
  let layoutOf = null;
  let layoutPlay = null;

  // How much of the stage the graphics cover on each edge, in CSS pixels, so
  // the camera keeps the play clear of them. Measured a few times a second.
  function measure(now) {
    if (now - insetsAt < 0.2) return;
    insetsAt = now;
    const rect = stage.getBoundingClientRect();
    const out = { top: 0, bottom: 0, left: 0, right: 0 };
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
      const wide = x1 - x0 > rect.width * 0.45;
      const tall = y1 - y0 > rect.height * 0.45;
      if (tall && !wide) {
        if ((x0 + x1) / 2 > rect.left + rect.width / 2) out.right = Math.max(out.right, rect.right - x0);
        else out.left = Math.max(out.left, x1 - rect.left);
      } else if ((y0 + y1) / 2 < rect.top + rect.height / 2) out.top = Math.max(out.top, y1 - rect.top);
      else out.bottom = Math.max(out.bottom, rect.bottom - y0);
    }
    insets = out;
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
        // (QB1 places its own clear of the dock.)
        if (!el.dataset.placed) {
          insetsAt = -1;
          measure(0);
          const sh = stage.clientHeight;
          const floor = sh - insets.bottom - 10;
          const ceil = insets.top + 8;
          el.style.maxHeight = `${Math.max(120, floor - ceil)}px`;
          el.style.overflowY = "auto";
          const top = parseFloat(el.style.top) || 0;
          el.style.top = `${Math.max(ceil, Math.min(top, floor - el.offsetHeight))}px`;
        }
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
  let bannerAt = null;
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
    const want = bannerY({ h: banner.clientHeight, top: insets.top, bottom: insets.bottom, size, keep });
    bannerAt = bannerAt === null ? want : bannerAt + (want - bannerAt) * (1 - Math.exp(-dt * 10));
    banner.style.placeItems = "start center";
    big.style.marginTop = `${Math.round(bannerAt - size / 2)}px`;
  }

  // Players are drawn a little beyond true size so they read at a glance;
  // more on a narrow screen, where the formation's width sets the scale.
  const figScale = (aspect, w) => backend.figScale(aspect, w);

  function resize(w, h, r) {
    W = w;
    H = h;
    dpr = r;
    backend.resize(w, h, r);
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
      if (backend.layout) {
        const key = `${backend.layout(state)}|${!!o.huddle}|${!!replay}|${w}x${h}`;
        if (key !== layoutOf || state.offense !== layoutPlay) {
          layoutOf = key;
          layoutPlay = state.offense;
          insetsAt = -Infinity;
          measure(lastNow);
        }
      }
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
      const tape = replay && lastView ? lastView.tape : null;
      const shown = tape && lastState && lastState.byId === state.byId ? momentOf(lastState, tape) : state;
      return backend.goal(cam.mode === "all22" ? "all22" : "broadcast", shown, { aspect, huddle: !!o.huddle, replay: !!replay, routes, safe, figScale: figScale(aspect, w), holdBottom: !!o.holdBottom });
    },
    ease: backend.ease,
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
      backend.setQuality(view.quality || 0);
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
      if (view.shake && backend.shake !== false) {
        // A hit: the picture jolts, at the same pace on any screen.
        camera.position.x += (Math.sin(now * 47) * 0.7 + Math.sin(now * 29 + 1) * 0.3) * view.shake * 0.4;
        camera.position.z += (Math.sin(now * 53 + 2) * 0.7 + Math.sin(now * 37) * 0.3) * view.shake * 0.28;
      }
      camera.lookAt(cam.lx, cam.ly, cam.lz);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);

      const scale = cam.mode === "all22" ? 1 : figScale(w / h, w);
      // view.lead: seconds since the simulation's last step, so the players
      // and the ball move on frames that fall between steps.
      const { info, view: own } = backend.update({ state, view, now, figScale: scale, ballScale: 1.7 * scale, focus: [cam.lx, cam.ly], camera, cut, lead: view.lead || 0, cheer });
      lastInfo = info;
      backend.render(camera);
      if (!own) placeBanner(state, info, dt);

      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      drawOverlay({ g, W: w, H: h, state, view: own || view, now, project, info, small: w < 600, insetRight: insets.right });
    },
    // What each player was drawn doing on the last frame (the pose's kind),
    // for tests and tools.
    drawn() {
      return lastInfo ? Object.fromEntries([...lastInfo].map(([id, v]) => [id, v.kind])) : {};
    },
    stats() {
      return backend.stats(W, H, dpr);
    },
    dispose() {
      disposed = true;
      menus.disconnect();
      if (banner) banner.style.placeItems = "";
      stage.removeEventListener("pointerdown", onPointer, true);
      backend.dispose();
      host.remove();
    },
  };
}
