import { createScene, RUNGS } from "./scene.js";
import { cameraGoal as rigGoal, easePose } from "./rigs.js";
import { createHost } from "./host.js";
import { createGate, gfxAsked, gfxFlag } from "./gfx-gate.js";
import { createGfxSwitch, createVeil } from "./gfx-switch.js";

// Gameday: the 3D look. One instance owns a WebGL canvas and a flat canvas
// for labels, stacked over the game's own canvas (which keeps taking the
// pointer underneath). look.js decides when it is used and feeds it the same
// camera, state and view the 2D renderer gets. host.js holds what every
// renderer shares; this file joins it to today's scene and cameras.

// opts.strict: refuse a software-only WebGL (used when the look is automatic).
// opts.hud: another page's selectors for the graphics over its stage.
// opts.onLost: called if the browser takes the WebGL context away.
// opts.gfx: from a game that can use the new renderer (gfxPage in main.js).
export function createGameday(stage, opts = {}) {
  const flag = opts.gfx ? gfxFlag() : "old";
  if (gfxAsked(flag)) {
    gate ||= createGate({ flag, load: () => import("../../gfx/qb1/index.js"), patient: !!opts.gfx.wayOut });
    return createGfxSwitch({ gate, page: opts.gfx, onLost: opts.onLost, veil: createVeil(stage), current: (more) => createToday(stage, { ...opts, ...more }), options: { stage, hud: opts.hud, screen: opts.screen } });
  }
  return createToday(stage, opts);
}
// One for the visit: a failure keeps today's renderer until the page reloads.
let gate = null;

function createToday(stage, opts) {
  return createHost(stage, opts, (canvas) => createBackend(canvas, opts));
}

function createBackend(canvas, opts) {
  const small = Math.min(window.innerWidth, window.innerHeight) < 600;
  // ?players=drawn and ?motion=eased hold the players the game falls back
  // to (drawn in code, moved by eased poses), to compare them with.
  // (?bodyshadows=on is the scene's own: scene.js, bodyShadowsAsked.)
  const q = new URLSearchParams(location.search);
  // Multisampling where pixels are large; dense screens don't need it.
  const antialias = (window.devicePixelRatio || 1) < 2;
  const scene = createScene({ canvas, antialias, finePoles: !antialias, small, strict: !!opts.strict, players: q.get("players") === "drawn" ? "drawn" : "skinned", motion: q.get("motion") === "eased" ? "eased" : "captured" });
  let rung = 0;
  return {
    figScale: (aspect, w) => (aspect < 1 ? 1.75 : w < 900 ? 1.3 : 1.14),
    goal: rigGoal,
    ease: easePose,
    resize: (w, h, r) => scene.resize(w, h, r),
    setQuality(quality) {
      rung = Math.max(0, Math.min(RUNGS.length - 1, quality));
      scene.setQuality(rung);
    },
    update: (frame) => scene.update(frame),
    render: (camera) => scene.render(camera),
    stats: (W, H, dpr) => ({ ...scene.stats(), width: Math.round(W * dpr * RUNGS[rung].scale), height: Math.round(H * dpr * RUNGS[rung].scale), gpu: scene.gpu() }),
    dispose: () => scene.dispose(),
  };
}
