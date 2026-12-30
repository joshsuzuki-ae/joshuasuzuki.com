// Football turf. createTurf({ light, assets, theme, aniso, bounds, wear })
// -> { mesh, ready, quality, contact, lines, wear, ball, clearWear }.
import { THREE, CENTER_X } from "../render/shared.js";
import { progressed } from "../render/progress.js";
import { editLast } from "../render/lighting.js";
import { endZoneColors } from "../../js/gameday/field-paint.js";
import { weatherInputs } from "../weather/inputs.js";
import { turfWeather } from "../weather/turf.js";
import { paintGlyphs, drawDigits } from "./glyphs.js";
import { lightIn, groundPars, groundBody, SHADE_AT_VERTEX } from "./ground.js";
import { createContact } from "./contact.js";
import { createSward } from "./sward.js";
import { PARTS, common, overlayOnly } from "./glsl.js";
import { TIERS, tramples, tierW } from "./tiers.js";
import { wearLook } from "./wear.js";
import { createLean } from "./lean.js";
import { createShelf } from "./shelf.js";
import { createStamp } from "./stamp.js";

export { FONT } from "./marks.js";
export { TIERS } from "./tiers.js";
export { WEAR } from "./wear.js";

// Each map and the flat color that stands in until it loads.
export const MAPS = {
  canopy: [new URL("./assets/canopy.jpg", import.meta.url), [0.5, 0.5, 0.5]],
  tuft: [new URL("./assets/tuft.jpg", import.meta.url), [0.5, 0.5, 0.5]],
  macro: [new URL("./assets/macro.jpg", import.meta.url), [0.5, 0.5, 0.5]],
  scars: [new URL("./assets/scars.jpg", import.meta.url), [0, 0, 0.5]],
  field: [new URL("./assets/field.jpg", import.meta.url), [0.2, 0.5, 0]],
  drift: [new URL("./assets/drift.jpg", import.meta.url), [0.5, 0.5, 0.5]],
};
function flat([r, g, b]) {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, 1].map((v) => Math.round(v * 255))), 1, 1);
  t.needsUpdate = true;
  return t;
}
// Maps only some weather uses, fetched when a field first needs them.
const LATER = { drift: (look) => /snow/i.test(look) };
const needs = new WeakMap(), shelves = new WeakMap();
export function loadTurfMaps(aniso = 8, names = Object.keys(MAPS)) {
  const maps = {}, asked = {};
  const loader = new THREE.TextureLoader();
  const one = (n) => (asked[n] ||= (async () => {
    const t = await loader.loadAsync(MAPS[n][0].href).catch(() => {
      throw new Error(`could not load ${n}.jpg`);
    });
    progressed();
    t.flipY = false;
    t.colorSpace = THREE.NoColorSpace;
    if (n !== "field") t.wrapS = THREE.RepeatWrapping;
    if (n !== "field") t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    t.needsUpdate = true;
    t.userData.freeAfterUpload = true;
    maps[n] = t;
  })().catch((e) => { delete asked[n]; throw e; }));
  maps.ready = Promise.all(names.map(one)).then(() => { drawDigits(); maps.loaded = true; return maps; });
  needs.set(maps, (more) => Promise.all([maps.ready, ...more.map(one)]).then(() => maps));
  shelves.set(maps, createShelf(maps, asked));
  return maps;
}
// Start fetching with the module, so the maps tend to be in before the
// world captures its light.
// `key` ends in the name of the look about to be built (buildKey in
// ../render/follow.js), so maps only that look uses come too.
let shared = null;
export const sharedTurfMaps = (aniso, key) => {
  if (!shared) {
    const maps = (shared = loadTurfMaps(aniso, Object.keys(MAPS).filter((n) => !LATER[n])));
    // A failed load is asked for again by whoever asks next.
    maps.ready.catch(() => { if (shared === maps) shared = null; });
    maps.onWorldGone = () => { if (shared === maps) shared = null; };
  }
  const look = key ? String(key).split("|").pop() : "";
  const more = key ? [...Object.keys(LATER).filter((n) => LATER[n](look)), ...shelves.get(shared).back(LATER.drift(look))] : [];
  if (!more.length) return shared;
  return { ready: needs.get(shared)(more), onWorldGone: shared.onWorldGone };
};
const sharedMaps = sharedTurfMaps;
if (typeof document !== "undefined") sharedMaps(8).ready.catch(() => {});

// Swaps three's standard lighting for the turf's own, keeping shadow maps,
// image light, haze and the vision cone.
function material(light, params, o, W) {
  o = { ...o, weather: "own", role: "field", ...(W.ownFloods ? { ownFloods: true } : {}) };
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
  editLast(m, `xt-${o.tag}${W.key}`, (src) => {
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
  const wx = weatherInputs(light), W = turfWeather(wx, light);
  W.key = wx.active || W.rig ? `-${wx.id}${W.rig ? "r" : ""}` : "";
  const tex = maps || sharedMaps(aniso);
  const z = endZoneColors(theme.home);
  const muted = (hex, k = 0.7) => { const c = new THREE.Color(hex); const l = c.r * 0.3 + c.g * 0.6 + c.b * 0.1; return c.lerp(new THREE.Color(l, l, l), 0.12).multiplyScalar(k); };
  const glyphs = paintGlyphs(theme.home.label);
  glyphs.texture.anisotropy = aniso;
  const touch = createContact(CENTER_X);
  // Under snow the tufts give way to trodden relief.
  const slots = { tCan: "canopy", tTuft: W.snow ? "drift" : "tuft", tMacro: "macro", tScar: "scars", tFld: "field" };
  const u = {
    ...W.uniforms,
    tGlyph: U(glyphs.texture), uWord: U(new THREE.Vector4(...glyphs.box)), uWordK: U(new THREE.Vector4(glyphs.half, glyphs.tall, 0, 0)), tDyn: U(touch.map), tLive: U(touch.liveMap), uDyn: U(touch.box), uLive: U(touch.liveBox),
    uZone: U(muted(z.ground, 0.55)), uText: U(muted(z.fill)), uEdge: U(muted(z.edge)), uTrim: U(muted(z.trim, 0.65)),
    uLines: U(new THREE.Vector4(0, 0, 0, 0)), uLosC: U(new THREE.Color(0.04, 0.16, 0.7)), uGainC: U(new THREE.Color(0.8, 0.55, 0.02)),
    uSunW: light.U.uSunDir, uQ: U(new THREE.Vector4()), uLook: U(new THREE.Vector4()),
    uBall: U(touch.ballC), uBallA: U(touch.ballA),
    uSward: U(new THREE.Vector4(1, 1, 0, 1)), uSwardCalm: U(new THREE.Vector2()),
    uPxK: U(0.001),
  };
  for (const [k, n] of Object.entries(slots)) u[k] = U(tex[n] || flat(MAPS[n][1]));
  let dressed = false;
  const need = needs.get(tex);
  const shelf = shelves.get(tex), used = Object.values(slots).filter((n) => !(W.snow && n === "scars"));
  let dropped = false;
  if (shelf) shelf.hold(used);
  const ready = (need ? need(shelf ? used : Object.values(slots)) : tex.ready).then(() => {
    for (const [k, n] of Object.entries(slots)) { if (!tex[n] && !used.includes(n)) continue; tex[n].anisotropy = aniso; u[k].value = tex[n]; }
    dressed = true;
  });
  ready.catch((e) => console.warn(e));

  const size = new THREE.Vector2(), dir = new THREE.Vector3(), eye = new THREE.Vector3(), mid = new THREE.Vector2();
  let T = TIERS[tier] || TIERS.high, around = null, still = false;
  const make = (p, o) => material(light, p, o, W);
  const sward = createSward(make, u, W);
  // Runtime state of each part in glsl.js. part(ctx) returns null or any of
  // { meshes, frame(frame, camera, out), place(renderer, scene, camera),
  //   quality(T, still), clear(), dispose() }. Meshes are in world space.
  const ctx = { make, uniforms: u, W, wx, light, theme, touch, sward, common: () => common(W), overlayOnly: () => overlayOnly(W) };
  const parts = PARTS.map((p) => p.part(ctx)).filter(Boolean);

  // Contacts cover the 40 yards around what the shot is about, or else
  // where the eye is on. Leaves the camera's heading in `way`.
  const way = new THREE.Vector2();
  const aim = (camera) => {
    camera.getWorldPosition(eye);
    camera.getWorldDirection(dir);
    const l = Math.hypot(dir.x, dir.y);
    const fx = l > 1e-3 ? dir.x / l : 0, fy = l > 1e-3 ? dir.y / l : 1;
    const ahead = (Math.max(0, eye.z) / Math.max(0.05, -dir.z)) * l;
    const c = Math.min(Math.max(ahead, 10 * l), 34);
    if (around) mid.set(around[0], around[1]); else mid.set(eye.x + fx * c, eye.y + fy * c);
    way.set(fx, fy);
  };
  // Runs once the frame's camera and rigs are final.
  const before = (renderer, scene, camera) => {
    const rt = renderer.getRenderTarget();
    const h = rt ? rt.height : renderer.getDrawingBufferSize(size).y;
    u.uPxK.value = 2 / camera.projectionMatrix.elements[5] / Math.max(1, h);
    aim(camera);
    const fx = way.x, fy = way.y;
    touch.paint(scene, mid.x, mid.y, u.uQ.value.z > 0.5);
    touch.placeBall(scene);
    sward.place(camera, fx, fy, dressed);
    for (const p of parts) if (p.place) p.place(renderer, scene, camera);
    lean.place(camera, fx, fy);
  };

  const mat = make({ roughness: 0.9 }, { tag: "g-flat", uniforms: u, fPars: groundPars(W), body: groundBody(W) });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(bounds.w, bounds.h), mat);
  mesh.position.set(CENTER_X, 50, 0);
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  mesh.onBeforeRender = before;

  for (const m of [...sward.meshes, ...parts.flatMap((p) => p.meshes || [])]) { m.position.set(-CENTER_X, -50, 0); mesh.add(m); }
  const setWear = (w) => wearLook(u.uLook.value, w);
  setWear(wear);
  let lean = null;
  const apply = () => {
    sward.set(still ? 0 : T.near, T.reach);
    u.uQ.value.set(T.detail, T.grad, tramples(T, W) ? 1 : 0, tierW(T, W));
    for (const p of parts) if (p.quality) p.quality(T, still);
    if (lean) lean.quality(T, still);
  };
  lean = createLean({ mesh, uniforms: u, W, sward, ready, apply });
  apply();

  // Contacts stamped on the GPU (stamp.js), once stamp() asks for it.
  let stamp = null, next = null;
  const stampNow = (then) => {
    let top = mesh; while (top.parent) top = top.parent;
    aim(next); touch.paint(top, mid.x, mid.y, u.uQ.value.z > 0.5, then || null);
  };

  return {
    mesh, ready, uniforms: u, clearWear: () => { touch.clear(); for (const p of parts) if (p.clear) p.clear(); lean.clear(); },
    // The lighter turf (lean.js): attach() before programs compile, then
    // lean(on) at any time.
    attach: (renderer, now) => lean.attach(renderer, now), lean: (on) => lean.set(on), lighter: lean,
    // stamp() before programs compile; ahead() each frame before it is drawn.
    stamp(renderer) {
      if (stamp) return stamp;
      stamp = createStamp(renderer);
      stamp.warm();
      touch.stampWith(stamp, (t) => { u.tDyn.value = t; });
      return stamp;
    },
    ahead(camera) { if (stamp) { next = camera; stamp.ahead(stampNow); } },
    // Lets go of shared maps this field never reads. Returns them.
    shed() {
      if (!shelf) return [];
      const gone = shelf.shed();
      if (gone.includes(u.tScar.value)) u.tScar.value = flat(MAPS.scars[1]);
      return gone;
    },
    // The frame world.js is about to draw.
    frame(frame, camera, out) { for (const p of parts) if (p.frame) p.frame(frame, camera, out); },
    wear: (w) => { setWear(w); lean.wear(); }, ball: (b) => touch.ball(b),
    quality(k) {
      still = typeof k !== "string" && k <= 0;
      if (typeof k === "string") { T = TIERS[k] || TIERS.high; apply(); return; }
      // world.js turns this off while it captures light, even for a fixed tier.
      T = k <= 0 && tier ? TIERS.low : TIERS[tier] || (k >= 0.9 ? TIERS.high : k > 0 ? TIERS.medium : TIERS.low);
      apply();
    },
    // `at`: [x, y] the shot is about, for eyes on the field and long lenses.
    contact(list, scale = 1, ball, at = null) { around = at; touch.set(list, scale); if (ball !== undefined) touch.ball(ball); },
    // The shared maps stay for the next field.
    dispose() {
      mesh.removeFromParent();
      mesh.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
      sward.dispose();
      lean.dispose();
      if (stamp) { stamp.dispose(); stamp = next = null; }
      if (shelf && !dropped) { dropped = true; shelf.drop(used); }
      for (const p of parts) if (p.dispose) p.dispose();
      for (const t of [glyphs.texture, touch.map, touch.liveMap]) t.dispose();
    },
    lines(s, on) { u.uLines.value.set(s.los, s.los + s.togo, on ? 1 : 0, s.los + s.togo < 100 ? 1 : 0); },
  };
}
