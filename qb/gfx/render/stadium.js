// The stadium each home team plays in. Its shape, signs and materials
// live in ../stadium/.
import { THREE, BAKED_SHADOW, lin } from "./shared.js";
import { weatherInputs } from "../weather/inputs.js";
import { BOWL } from "../stadium/bowl.js";
import { stadiumGeometry } from "../stadium/build.js";
import { LIVE } from "../stadium/parts.js";
import { DYES } from "../stadium/dye.js";
import { LAYERS, blankLayers } from "../stadium/load.js";
import { colorsOf } from "../stadium/paint.js";
import { createSigns } from "../stadium/signs.js";
import { createScoreboard } from "../scoreboard/board.js";
import { shellMaterial, signMaterial, glassMaterial, railMaterial, flagMesh } from "../stadium/materials.js";

export { BOWL, PERIMETER, at } from "../stadium/bowl.js";

// The finish every built surface shares.
export function surfaceMaterial(light, assets) {
  return light.shade(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), {
    tag: "built",
    vision: false,
    uniforms: { tConc: { value: assets.concrete }, tN: { value: assets.noise } },
    vPars: "attribute vec4 aFin; varying vec4 vFin; varying vec3 vWN;",
    vMain: "vFin = aFin; vWN = mat3(modelMatrix) * objectNormal;",
    fPars: "uniform sampler2D tConc, tN; varying vec4 vFin; varying vec3 vWN;",
    color: `{
      vec3 an = abs(vWN);
      vec2 guv = an.z > 0.6 ? vGxW.xy : vec2(vGxW.x + vGxW.y, vGxW.z);
      float g = texture2D(tConc, guv / 3.0).r - 0.5;
      float m = texture2D(tN, guv / 41.0).r - 0.5;
      diffuseColor.rgb *= 1.0 + (g * 0.9 + m * 0.35) * vFin.z;
    }`,
    surface: "gxAo = vFin.x; roughnessFactor = vFin.y; totalEmissiveRadiance += diffuseColor.rgb * vFin.w * 8.0;",
    light: "reflectedLight.directDiffuse *= mix(1.0, vFin.x, 0.45);",
  });
}

const attr = (a, n, norm = false) => new THREE.BufferAttribute(a, n, norm);
// Data made for this build alone may leave the CPU once uploaded.
const once = (o) => { o.userData.freeAfterUpload = true; return o; };
function shellGeometry(G) {
  const g = new THREE.BufferGeometry(), n = attr(G.nrm, 4, true);
  g.setAttribute("position", attr(G.pos, 3));
  g.setAttribute("normal", n);
  g.setAttribute("aNrm", n);
  g.setAttribute("aCol", attr(G.col, 4, true));
  g.setAttribute("aMat", attr(G.mat, 4, true));
  g.setAttribute("aSky", attr(G.sky, 1, true));
  g.setAttribute("uv", attr(G.uv, 2));
  g.setIndex(attr(G.idx, 1));
  g.computeBoundingSphere();
  return g;
}
function cardGeometry(C, uv = C.uv, ex = C.ex) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", attr(C.pos, 3));
  g.setAttribute("normal", attr(C.nrm, 3));
  g.setAttribute("uv", attr(uv, 2));
  g.setAttribute("aEx", attr(ex, 4));
  g.setAttribute("aLoc", attr(C.loc, 2));
  g.setIndex(attr(C.idx, 1));
  g.computeBoundingSphere();
  return g;
}
// Lays the live cards onto the regions of the board's texture.
function liveGeometry(C, regions) {
  const uv = new Float32Array(C.uv.length), ex = C.ex.slice();
  for (let i = 0; i < C.count; i++) {
    const r = regions[LIVE[ex[i * 4 + 2]]] || regions.screen;
    uv[i * 2] = r[0] + (r[2] - r[0]) * C.uv[i * 2];
    uv[i * 2 + 1] = r[1] + (r[3] - r[1]) * C.uv[i * 2 + 1];
    ex[i * 4 + 2] = 0;
  }
  return cardGeometry(C, uv, ex);
}

export function createStadium({ light, assets, theme, snap }) {
  const G = stadiumGeometry(theme), wx = weatherInputs(light);
  const aniso = Math.min(8, (assets.stadium && assets.stadium.aniso) || 8);
  const shared = !!(assets.surfaces && assets.surfaces.isDataArrayTexture && assets.surfaces.image.depth >= LAYERS);
  const layers = shared ? once(assets.surfaces) : blankLayers();
  const C = colorsOf(theme);
  const team = [lin(theme.home.primary || "#1d3557"), lin(theme.home.secondary || "#999999"), lin(C.hi)];
  const dyed = (c) => (c.fn ? c.fn(...team) : c);
  const dyes = Array.from({ length: DYES }, (_, i) => new THREE.Vector3(...(G.dyes[i] ? G.dyes[i](...team) : [1, 1, 1])));
  const U = {
    uAccent: { value: new THREE.Vector3(...team[2]) },
    uAccent2: { value: new THREE.Vector3(...lin(C.Q)) },
    uSt: { value: new THREE.Vector4(0, 0, 1, 0) },
    uStQ: { value: new THREE.Vector4(1, 1, 0, 0) },
  };
  const group = new THREE.Group();
  const add = (name, geo, mat, order = 3) => { const m = new THREE.Mesh(geo, mat); m.name = name; m.renderOrder = order; m.matrixAutoUpdate = false; group.add(m); return m; };

  const shellMat = shellMaterial(light, { layers, noise: assets.noise, U: { ...U, uDye: { value: dyes } } });
  const map = once(createSigns(theme, { seed: G.venue.seed, style: G.venue.style, venue: G.venue.name, pad: G.ext.pad }, aniso));
  const board = createScoreboard({ theme, snap, aniso });
  // Small bright things first, so the shell behind them is skipped.
  add("scoreboard", liveGeometry(G.live, board.uv), signMaterial(light, board.texture, { U }), 2);
  add("signs", cardGeometry(G.signs), signMaterial(light, map, { U }), 2);
  if (G.glass.count) add("glass", cardGeometry(G.glass), glassMaterial(light, { U }), 2);
  const shell = add("shell", shellGeometry(G.shell), shellMat);
  if (G.shell.cast === G.shell.idx.length) shell.layers.enable(BAKED_SHADOW);
  else {
    // Translucent roofs let the sun through: only the rest casts shade.
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", shell.geometry.attributes.position);
    g.setIndex(shell.geometry.index);
    g.setDrawRange(0, G.shell.cast);
    g.boundingSphere = shell.geometry.boundingSphere.clone();
    add("caster", g, shellMat).layers.set(BAKED_SHADOW);
  }
  if (G.far.count) add("scenery", shellGeometry(G.far), shellMat, 4);
  add("rails", cardGeometry(G.rails), railMaterial(light, { U }), 5);
  const flags = G.flags.map((f) => ({ ...f, color: dyed(f.color), trim: dyed(f.trim) }));
  if (!wx.active && flags.length) group.add(flagMesh(light, flags, U));

  const material = surfaceMaterial(light, assets);
  const st = U.uSt.value;
  return {
    group, seats: G.seats, screens: G.screens, material,
    board, venue: G.venue.kind, lamps: G.lamps, flags, banks: G.banks,
    bowl: { hw: BOWL.hw, hl: BOWL.hl, depth: G.ext.depth || 65, top: G.ext.top || 50 },
    // Redraws the scoreboard for another snap.
    setSnap(next) { board.setSnap(next); },
    quality(level) { U.uStQ.value.set(level >= 2 ? 0 : 1, level >= 1 ? 0 : 1, 0, 0); },
    watch(L) {
      st.x = L.now % 3600;
      // Accent lights answer a big home play: a slow swell where the
      // crowd is kept calm, a chase elsewhere.
      const w = L.won, on = w && w.home && !L.replay && w.size >= 0.7 && L.since < 6;
      const want = on ? w.size * (L.calm ? 0.5 : 1) : 0;
      st.z = L.calm ? 0 : 1;
      st.y = L.cut ? want : st.y + (want - st.y) * (1 - Math.exp(-L.dt * (L.calm ? 1.5 : 3)));
    },
    dispose() {
      group.removeFromParent();
      for (const o of group.children) { o.geometry.dispose(); o.material.dispose(); }
      map.dispose(); board.dispose(); material.dispose();
      if (!shared) layers.dispose();
    },
  };
}
