// The live scoreboard of the new renderer: one small texture of its own,
// repainted only when what it shows changes, and the material that lights it.
import { THREE } from "../render/shared.js";
import { FONT } from "../turf/marks.js";
import { boardContent, boardKey, paintScreen, paintRibbon } from "../../js/gameday/scoreboard.js";

// Boxes in pixels from the canvas's top left. The gaps between them keep
// the mip levels of one from bleeding into the next.
export const BOARD_LAYOUT = Object.freeze({
  width: 1024,
  height: 768,
  regions: {
    screen: { box: [0, 0, 1024, 512], kind: "screen" },
    ribbon: { box: [0, 544, 1024, 64], kind: "ribbon" },
    strip: { box: [0, 640, 1024, 128], kind: "strip" },
  },
});

// Moves a card's depth toward the eye and leaves it where it is on screen,
// so a card laid close over another face never fights it. For `vMain`.
export const DEPTH_PULL = `{
  float sbFar = max(-mvPosition.z, 1e-3);
  float sbPull = min(0.08 + 0.002 * sbFar, 0.5);
  vec4 sbNear = projectionMatrix * vec4(mvPosition.xyz * (1.0 - min(sbPull / sbFar, 0.5)), 1.0);
  gl_Position.z = sbNear.z / sbNear.w * gl_Position.w;
}`;

export function createScoreboard({ theme, snap, aniso = 8, layout = BOARD_LAYOUT } = {}) {
  const { width, height, regions } = layout;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d");
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = aniso;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;

  const list = Object.entries(regions);
  const uv = {};
  for (const [name, { box: [x, y, w, h] }] of list) uv[name] = [x / width, 1 - (y + h) / height, (x + w) / width, 1 - y / height];

  let key = null, gone = false;
  const board = {
    canvas, texture, uv, content: null,
    // Repaints when the snap changes what is shown. True when it did.
    setSnap(next) {
      const k = boardKey(next);
      if (gone || k === key) return false;
      key = k;
      board.content = boardContent(next, theme);
      paint();
      return true;
    },
    dispose() { gone = true; texture.dispose(); },
  };

  function paint() {
    g.fillStyle = "#0a0e15";
    g.fillRect(0, 0, width, height);
    for (const [, { box: [x, y, w, h], kind }] of list) {
      (kind === "screen" ? paintScreen : paintRibbon)(g, board.content, x, y, w, h, { font: FONT });
    }
    texture.needsUpdate = true;
  }

  board.setSnap(snap);
  return board;
}

// An even glow, held a little under the other panels so white figures
// stay crisp. Weather looks scale it through the `* 1.9;` they look for.
export function scoreboardMaterial(light, texture, { pull = true } = {}) {
  const m = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.6 });
  m.customProgramCacheKey = () => (pull ? "scoreboard" : "scoreboard-flat");
  return light.shade(m, {
    tag: "led", vision: false,
    vMain: pull ? DEPTH_PULL : "",
    fPars: "vec3 gLed;",
    color: "gLed = diffuseColor.rgb; diffuseColor.rgb = vec3(0.02);",
    surface: "totalEmissiveRadiance += gLed * 0.72 * 1.9;",
  });
}

// Splits the cards of a stadium's lit set (`{ pos, uv, ex, idx }`, four
// corners a card) whose coordinates lie in one of `moves` into a set of
// their own. Each move is { from: [u0, v0, u1, v1], to: [...] }.
export function splitCards(C, moves) {
  const make = () => ({ pos: [], uv: [], ex: [], idx: [] });
  const rest = make(), taken = make(), e = 1e-5;
  for (let i = 0; i < C.pos.length / 3; i += 4) {
    const u = (C.uv[i * 2] + C.uv[i * 2 + 4]) / 2, v = (C.uv[i * 2 + 1] + C.uv[i * 2 + 5]) / 2;
    const hit = moves.find(({ from: f }) => u >= f[0] - e && u <= f[2] + e && v >= f[1] - e && v <= f[3] + e);
    const out = hit ? taken : rest, at = out.pos.length / 3;
    for (let k = 0; k < 4; k++) {
      const j = i + k;
      out.pos.push(C.pos[j * 3], C.pos[j * 3 + 1], C.pos[j * 3 + 2]);
      out.ex.push(C.ex[j * 4], C.ex[j * 4 + 1], C.ex[j * 4 + 2], C.ex[j * 4 + 3]);
      let a = C.uv[j * 2], b = C.uv[j * 2 + 1];
      if (hit) {
        const { from: f, to: t } = hit;
        a = t[0] + ((a - f[0]) / (f[2] - f[0])) * (t[2] - t[0]);
        b = t[1] + ((b - f[1]) / (f[3] - f[1])) * (t[3] - t[1]);
      }
      out.uv.push(a, b);
    }
    out.idx.push(at, at + 1, at + 2, at, at + 2, at + 3);
  }
  return { rest, taken };
}
