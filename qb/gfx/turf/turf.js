// Football turf. createTurf({ light, assets, theme, aniso, bounds, wear })
// -> { mesh, ready, quality, contact, lines, wear, ball, clearWear }.
import { THREE, CENTER_X } from "../render/shared.js";
import { progressed } from "../render/progress.js";
import { editLast } from "../render/lighting.js";
import { endZoneColors } from "../../js/gameday/field-paint.js";
import { numerals, endZone } from "./marks.js";
import { CAN } from "./canopy-meta.js";
import { lightIn, groundPars, groundBody, SHADE_AT_VERTEX } from "./ground.js";
import { createContact } from "./contact.js";
import { createSward } from "./sward.js";

export { FONT } from "./marks.js";

// Tiers by the share world.js passes: 1, 0.6, 0. They differ only in
// uniforms and instance counts, so a change compiles nothing.
export const TIERS = {
  high: { steps: 10, reach: 12, detail: 2, grad: 1, near: 1 },
  medium: { steps: 5, reach: 7, detail: 1, grad: 1.3, near: 0.45 },
  low: { steps: 0, reach: 0, detail: 0, grad: 1.6, near: 0 },
};

// How hard the field has been played on. 0 is a fresh broadcast field;
// `light`, the default, keeps it mainly green with some natural variation.
export const WEAR = { lush: 0, light: 0.3, worn: 1 };
const wearOf = (w) => Math.min(1.5, Math.max(0, Number.isFinite(w) ? w : WEAR[w] ?? WEAR.light));

const MAPS = { canopy: CAN.mean, "canopy-n": [0.5, 0.5, CAN.ao], meso: [0.5, 0.5, 0.5], clumps: [0.5, 0.5, 0.5], wear: [0, 0.5, 0], field: [0.2, 0.5, 0], soil: [0.33, 0.29, 0.23] };
function flat([r, g, b]) {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, 1].map((v) => Math.round(v * 255))), 1, 1);
  t.needsUpdate = true;
  return t;
}
export function loadTurfMaps(aniso = 8, names = Object.keys(MAPS)) {
  const maps = {};
  const loader = new THREE.TextureLoader();
  maps.ready = Promise.all(names.map(async (n) => {
    const t = await loader.loadAsync(new URL(`./assets/${n}.jpg`, import.meta.url).href).catch(() => {
      throw new Error(`could not load ${n}.jpg`);
    });
    progressed();
    t.flipY = false;
    t.colorSpace = n === "soil" ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    if (n !== "field") t.wrapS = THREE.RepeatWrapping;
    if (n !== "field") t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    t.needsUpdate = true;
    maps[n] = t;
  })).then(() => { maps.loaded = true; return maps; });
  return maps;
}
// Start fetching with the module, so the maps tend to be in before the
// world captures its light.
let shared = null;
export const sharedTurfMaps = (aniso) => {
  if (!shared) {
    const maps = (shared = loadTurfMaps(aniso));
    // A failed load is asked for again by whoever asks next.
    maps.ready.catch(() => { if (shared === maps) shared = null; });
  }
  return shared;
};
const sharedMaps = sharedTurfMaps;
if (typeof document !== "undefined") sharedMaps(8).ready.catch(() => {});
let numberMap = null; // the same for every team

// Swaps three's standard lighting for the turf's own, keeping shadow maps,
// image light, haze and the vision cone.
function material(light, params, o) {
  const m = light.std(params, o);
  let perVertex = false;
  if (o.atVertex) {
    const before = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => {
      before.call(m, sh, r);
      const v = sh.vertexShader;
      perVertex = sh.fragmentShader.includes("vec3 gxGround(") && v.includes("#include <shadowmap_pars_vertex>") && v.includes("#include <shadowmap_vertex>");
      if (perVertex) sh.vertexShader = v.replace("#include <shadowmap_pars_vertex>", () => `#include <shadowmap_pars_vertex>\n${SHADE_AT_VERTEX}`).replace("#include <shadowmap_vertex>", () => o.atVertex);
    };
  }
  editLast(m, `xt-${o.tag}`, (src) => {
    // Everything lighting.js puts ahead of three's own lights stays.
    const a = src.indexOf("vec3 geometryPosition = - vViewPosition;"), c = src.indexOf("vec3 totalDiffuse");
    if (a < 0 || c < a) throw new Error("turf: unexpected lighting chunk");
    const head = perVertex ? src.slice(0, a).replace(/gxSun = gxFieldSun\([^\n]*\);/, "") : src.slice(0, a);
    return (head + `${o.body}\n` + src.slice(c)).replace("void main() {", `${lightIn(src.includes("vec3 gxGround("), perVertex)}\n${o.lit || ""}\nvoid main() {`);
  });
  return m;
}

const U = (value) => ({ value });
export function createTurf({ light, assets, theme, aniso = 8, bounds, tier, maps, wear = "light" }) {
  const mode = "flat";
  const tex = maps || sharedMaps(aniso);
  const z = endZoneColors(theme.home);
  const muted = (hex, k = 0.7) => { const c = new THREE.Color(hex); const l = c.r * 0.3 + c.g * 0.6 + c.b * 0.1; return c.lerp(new THREE.Color(l, l, l), 0.12).multiplyScalar(k); };
  const nums = (numberMap ||= numerals()), zone = endZone(theme.home.label);
  nums.anisotropy = zone.anisotropy = aniso;
  const touch = createContact(CENTER_X);
  const slots = { tCan: "canopy", tCanN: "canopy-n", tMeso: "meso", tClump: "clumps", tWear: "wear", tFld: "field", tSoil: "soil" };
  const u = {
    tNums: U(nums), tZone: U(zone), tDyn: U(touch.map), tLive: U(touch.liveMap), uDyn: U(touch.box), uLive: U(touch.liveBox),
    uZone: U(muted(z.ground, 0.5)), uText: U(muted(z.fill)), uEdge: U(muted(z.edge)), uTrim: U(muted(z.trim, 0.65)),
    uLines: U(new THREE.Vector4(0, 0, 0, 0)), uLosC: U(new THREE.Color(0.04, 0.16, 0.7)), uGainC: U(new THREE.Color(0.8, 0.55, 0.02)),
    uSunW: light.U.uSunDir, uQ: U(new THREE.Vector4()), uLook: U(new THREE.Vector4()),
    uBall: U(touch.ballC), uBallA: U(touch.ballA),
    uSward: U(new THREE.Vector4(1, 1, 0, 1)), uSwardCalm: U(new THREE.Vector2()),
    uRing: U(new THREE.Vector4(0, 0, 1, 1)), uRing2: U(new THREE.Vector4(0, 0, 1, 0)), uPxK: U(0.001),
  };
  for (const [k, n] of Object.entries(slots)) u[k] = U(tex[n] || flat(MAPS[n] || [0.5, 0, 0.5]));
  let dressed = false;
  const ready = tex.ready.then(() => {
    for (const [k, n] of Object.entries(slots)) { tex[n].anisotropy = aniso; u[k].value = tex[n]; }
    dressed = true;
  });
  ready.catch((e) => console.warn(e));

  const size = new THREE.Vector2(), dir = new THREE.Vector3(), eye = new THREE.Vector3(), mid = new THREE.Vector2();
  let T = TIERS[tier] || TIERS.high, around = null;
  const sward = createSward((p, o) => material(light, p, o), u);

  // Runs once the frame's camera and rigs are final.
  const before = (renderer, scene, camera) => {
    const rt = renderer.getRenderTarget();
    const h = rt ? rt.height : renderer.getDrawingBufferSize(size).y;
    u.uPxK.value = 2 / camera.projectionMatrix.elements[5] / Math.max(1, h);
    camera.getWorldPosition(eye);
    camera.getWorldDirection(dir);
    const l = Math.hypot(dir.x, dir.y);
    const fx = l > 1e-3 ? dir.x / l : 0, fy = l > 1e-3 ? dir.y / l : 1;
    const ahead = (Math.max(0, eye.z) / Math.max(0.05, -dir.z)) * l;
    // Contacts cover the 40 yards around what the shot is about, or else
    // where the eye is on.
    const c = Math.min(Math.max(ahead, 10 * l), 34);
    if (around) mid.set(around[0], around[1]); else mid.set(eye.x + fx * c, eye.y + fy * c);
    touch.paint(scene, mid.x, mid.y, T.detail > 1);
    touch.placeBall(scene);
    sward.place(camera, fx, fy, dressed);
  };

  const mat = material(light, { roughness: 0.9 }, { tag: `g-${mode}`, uniforms: u, fPars: groundPars(mode), body: groundBody });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(bounds.w, bounds.h), mat);
  mesh.position.set(CENTER_X, 50, 0);
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  mesh.onBeforeRender = before;

  for (const m of sward.meshes) { m.position.set(-CENTER_X, -50, 0); mesh.add(m); }
  const setWear = (w) => { const k = wearOf(w); u.uLook.value.set(Math.min(1, k), Math.min(1, 0.28 + 0.6 * k), Math.min(1, 0.03 + 0.9 * k), 0); };
  setWear(wear);
  const apply = () => {
    sward.set(T.near, T.near < 0.6 ? 0.7 : 1);
    u.uQ.value.set(T.steps, Math.max(T.reach, 0.001), T.detail, T.grad);
  };
  apply();

  return {
    mesh, ready, uniforms: u, clearWear: () => touch.clear(), wear: setWear, ball: (b) => touch.ball(b),
    quality(k) {
      if (typeof k === "string") { T = TIERS[k] || TIERS.high; apply(); return; }
      // world.js turns this off while it captures light, even for a fixed tier.
      T = k <= 0 && tier ? TIERS.low : TIERS[tier] || (k >= 0.9 ? TIERS.high : k > 0 ? TIERS.medium : TIERS.low);
      apply();
    },
    // `at`: [x, y] the shot is about, for eyes on the field and long lenses.
    contact(list, scale = 1, ball, at = null) { around = at; touch.set(list, scale); if (ball !== undefined) touch.ball(ball); },
    // The shared maps and numerals stay for the next field.
    dispose() {
      mesh.removeFromParent();
      mesh.traverse((o) => { o.geometry.dispose(); o.material.dispose(); });
      for (const t of [zone, touch.map, touch.liveMap]) t.dispose();
    },
    lines(s, on) { u.uLines.value.set(s.los, s.los + s.togo, on ? 1 : 0, s.los + s.togo < 100 ? 1 : 0); },
  };
}
