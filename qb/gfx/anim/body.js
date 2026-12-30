// The skinned bodies that wear the poses: the patched character loader of
// the render prototype without its animation. It takes other models on the
// same rig, or a `kit` that builds the meshes itself.
import { THREE, LIVE_SHADOW } from "../render/shared.js";
import { readGlb } from "./gltf.js";
import { dressOf } from "../../js/gameday/looks.js";
import { B, NB, BONES, PARENT } from "./skeleton.js";
import { BUILDS } from "./core.js";
import { createPackedSquad, loadPlayerModels } from "../players/squad.js";

// The players' own loader: one pack of bodies, faces and gear.
export { loadPlayerModels };

// Finish of textured kit under this renderer's sun.
const FINISH = {
  white: 0.78, sat: 1.2, // albedo scale of pale kit, saturation
  sun: 0.8, // direct light on cloth, so sunlit colors hold their hue
  normal: 1.4, creases: 0.6, // creases: how far occlusion reaches into sunlight
  spec: 0.45, clothMin: 0.55, sheen: 0.3, // cloth: specular, least roughness, sheen
  shell: 0.8, gloss: 1.5, // helmet: roughness scale and reflection
  low: 0.97, // matches the light model's baked shading to the textured one
  skin: 1.3, skinMax: 0.6, cavity: 0.4, eye: 0.7, // skin brightness and cap, shade inside the helmet, eyes
};
// Textured kit: how many men at full detail and on the lighter textured
// mesh, and the least height in pixels for each. The rest are light models.
const DETAIL = { full: 4, fullPx: 60, mid: 6, midPx: 50 };
const CLOTH = /^(jersey|trim|pants|socks|sleeves|tape)/;
const K = FINISH, f3 = (v) => v.toFixed(3);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const FIXED = { hardware: "#1e1f22", padding: "#3b3d42", sole: "#26272a", tape: "#e8e6df" };
const BODY = new Set(["skin", "eyes", "brows"]);
const NO_CAST = /^(eyes|brows|metal|hardware|facemask|tape)$/;
const isBody = (p) => BODY.has(p.material.name) && !!p.material.map;
const mapped = (p) => !isBody(p) && !!(p.material.map && p.material.orm);
const atlasOf = (m) => (m.prims && (m.prims.find(mapped) || {}).material) || null;

// sources: { receiver, quarterback?, lineman?, ... }, each a URL, a parsed
// model, or { url, low?, scale?, calibration? }. A build left out borrows
// the receiver's model. Without sources: the players' pack, or the
// prototype's own characters if it cannot be read.
export async function loadModels(sources = null) {
  if (!sources) { const own = await loadPlayerModels().catch(() => null); if (own) return own; }
  const at = (n) => new URL(n, import.meta.url).href;
  sources ||= Object.fromEntries(Object.keys(BUILDS).map((n) => [n, { url: at(`../render/assets/characters/${n}.glb`), low: at(`./assets/${n}_lod1.glb`), skinSet: "characters" }]));
  const one = (s) => (typeof s === "string" || s instanceof URL ? readGlb(String(s)) : Promise.resolve(s));
  const models = {}, low = {}, cache = new Map();
  const once = (s) => { if (!cache.has(s)) cache.set(s, one(s)); return cache.get(s); };
  const got = await Promise.all(Object.entries(sources).filter(([, s]) => s).map(async ([n, s]) => {
    const { url, low: lite, ...more } = s.url ? s : { url: s };
    const [m, l] = await Promise.all([once(url), lite ? once(lite).catch(() => null) : null]);
    return [n, Object.keys(more).length ? { ...m, ...more } : m, l && atlasOf(m) ? l : null];
  }));
  for (const [n, m, l] of got) { models[n] = m; if (l) low[n] = l; }
  return { models, low };
}

// Takes the sculpted players' adapter (render-adapter.js) and what its
// loadSculptedCharacters() returned. The result goes to loadPlayers as `data`.
export function adoptSculpted(adapter, data) {
  const { assets, scales } = data.sculpted, models = {};
  for (const [n, m] of Object.entries(data.models)) {
    const A = assets[n].geometries[0].attributes;
    models[n] = { ...m, scale: scales[n], prims: [{ pos: A.position.array, joints: A.skinIndex.array }] };
  }
  return { ...data, models, kit: ({ light, numbers }) => adapter.createSculptedKit({ light, data, numbers, shadowLayer: LIVE_SHADOW }) };
}

// His number, projected onto chest and back in the rest pose.
const NUMBER = `if (vSurf.y > 0.5) {
        float back = step(vRestN.z, 0.0);
        vec2 q = vec2(mix(vRest.x, -vRest.x, back) / 0.30 + 0.5, (vRest.y - mix(1.47, 1.50, back)) / 0.30 + 0.5);
        if (abs(vRestN.z) > 0.3 && min(q.x, q.y) > 0.0 && max(q.x, q.y) < 1.0) {
          vec4 n = texture2D(tNum, uCell.xy + q * uCell.zw);`;

// Merges primitives into one geometry.
function merge(parts, extra) {
  const n = parts.reduce((a, p) => a + p.pos.length / 3, 0);
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), I = new Uint16Array(n * 4), W = new Float32Array(n * 4);
  const near = [], mid = [], far = [];
  const g = new THREE.BufferGeometry();
  const more = extra(n);
  let o = 0;
  for (const p of parts) {
    const c = p.pos.length / 3;
    P.set(p.pos, o * 3); N.set(p.nor, o * 3); I.set(p.joints, o * 4); W.set(p.weights, o * 4);
    for (const i of p.index) near.push(o + i);
    for (const i of p.mid || p.index) mid.push(o + i);
    for (const i of p.far || p.index) far.push(o + i);
    for (let k = 0; k < c; k++) more.fill(p, k, o + k);
    o += c;
  }
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  g.setAttribute("skinIndex", new THREE.BufferAttribute(I, 4));
  g.setAttribute("skinWeight", new THREE.BufferAttribute(W, 4));
  more.done(g);
  const level = (idx) => { const lo = new THREE.BufferGeometry(); for (const k in g.attributes) lo.setAttribute(k, g.attributes[k]); lo.setIndex(idx); return lo; };
  g.setIndex(near);
  return [g, level(mid), level(far)];
}

export function colorsFor(u, team) {
  return {
    jersey: u.jersey, trim: u.number || u.trim, trim2: u.outline || u.trim, pants: u.pants, pants_trim: Math.abs(lum(u.pants) - lum(u.jersey)) < 0.1 ? team.primary : u.jersey,
    pants_trim2: u.trim, belt: "#1b1c20", socks: u.socks, socks_low: u.socks, sleeves: u.socks, gloves: "#1b1c20", cleats: "#202226",
    helmet: u.helmet, helmet_stripe: u.stripe, helmet_stripe2: u.trim && u.trim !== u.stripe ? u.trim : u.stripe, facemask: u.mask,
  };
}
const lum = (h) => { const c = new THREE.Color(h); return c.r * 0.3 + c.g * 0.59 + c.b * 0.11; };

// Mean linear color of an image, to retint skin.
function meanOf(img) {
  const cv = document.createElement("canvas"); cv.width = cv.height = 32;
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, 32, 32);
  const d = g.getImageData(0, 0, 32, 32).data, c = new THREE.Color(), out = new THREE.Color(0, 0, 0);
  for (let i = 0; i < d.length; i += 4) { c.setRGB(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, THREE.SRGBColorSpace); out.r += c.r / 1024; out.g += c.g / 1024; out.b += c.b / 1024; }
  return out;
}

// The same over the part of the image a primitive uses, leaving out its
// darkest quarter (beard, hair, paint).
function meanOver(p) {
  const sm = p.material.skinMean;
  if (sm) return Array.isArray(sm) ? new THREE.Color(sm[0], sm[1], sm[2]) : new THREE.Color(sm, sm, sm);
  const n = 128, cv = document.createElement("canvas"); cv.width = cv.height = n;
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.drawImage(p.material.map.image, 0, 0, n, n);
  const d = g.getImageData(0, 0, n, n).data, seen = [], at = (v) => clamp(Math.floor(v * n), 0, n - 1);
  for (let i = 0; i < p.index.length; i += 3) {
    let u = 0, v = 0;
    for (let k = 0; k < 3; k++) { u += p.uv[p.index[i + k] * 2] / 3; v += p.uv[p.index[i + k] * 2 + 1] / 3; }
    const o = (at(v) * n + at(u)) * 4;
    seen.push(new THREE.Color().setRGB(d[o] / 255, d[o + 1] / 255, d[o + 2] / 255, THREE.SRGBColorSpace));
  }
  seen.sort((a, b) => a.g - b.g);
  const use = seen.slice(seen.length >> 2), out = new THREE.Color(0, 0, 0);
  for (const c of use) out.add(c);
  return out.multiplyScalar(1 / Math.max(1, use.length));
}

// Joint indices of a model in the canonical order. A bone the layer does
// not drive follows its nearest known ancestor.
function retag(model) {
  const rig = model.bones, to = rig.map((b) => B[b.name === "Head" ? "head" : b.name] ?? -1);
  const exact = to.every((c, i) => c === i);
  const map = rig.map((_, i) => { while (i >= 0 && to[i] < 0) i = rig[i].parent; return i < 0 ? 0 : to[i]; });
  const inv = new Array(NB).fill(null), I = model.inverse;
  to.forEach((c, i) => { if (c >= 0 && I) inv[c] = I[i] && I[i].isMatrix4 ? I[i].clone() : new THREE.Matrix4().fromArray(I, i * 16); });
  return {
    inv,
    prim: (p) => (exact ? p : { ...p, joints: Uint16Array.from(p.joints, (j) => map[j]) }),
    complete(sk) {
      const w = sk.rig.world;
      for (let c = 0; c < NB; c++) inv[c] ||= new THREE.Matrix4().makeTranslation(-w[c * 3], -w[c * 3 + 1], -w[c * 3 + 2]);
      return inv;
    },
  };
}

// The same geometry without what the head and neck carry, for the view
// from inside.
function headless(geo, cut = [B.neck_01, B.head]) {
  const A = geo.attributes, J = A.skinIndex, W = A.skinWeight, keep = [];
  const w = (attr, i, c) => attr.getComponent(i, c);
  const gone = (i) => { let s = 0; for (let c = 0; c < 4; c++) if (cut.includes(w(J, i, c))) s += w(W, i, c); return s > 0.4; };
  const I = geo.index.array;
  for (let t = 0; t < I.length; t += 3) if (!gone(I[t]) && !gone(I[t + 1]) && !gone(I[t + 2])) keep.push(I[t], I[t + 1], I[t + 2]);
  const g = new THREE.BufferGeometry();
  for (const k in A) g.setAttribute(k, A[k]);
  for (const gr of geo.groups) {
    // Keep material groups in step.
    let n = 0;
    for (let t = gr.start; t < gr.start + gr.count; t += 3) if (!gone(I[t]) && !gone(I[t + 1]) && !gone(I[t + 2])) n += 3;
    const last = g.groups[g.groups.length - 1];
    g.addGroup(last ? last.start + last.count : 0, n, gr.materialIndex);
  }
  g.setIndex(keep);
  return g;
}

// Writes a pose onto three.js bones, in any order or as a map by name.
export function writeBones(bones, pose) {
  const list = Array.isArray(bones) ? bones : Object.values(bones);
  for (let i = 0; i < list.length; i++) {
    const b = list[i], c = b.name === BONES[i] ? i : B[b.name === "Head" ? "head" : b.name];
    if (!(c > 0)) continue;
    b.quaternion.fromArray(pose.q, c * 4);
    if (c === 1) b.position.fromArray(pose.p);
    else if (c === 27 && pose.s) b.position.fromArray(pose.s);
  }
}
// Places a root Group (z up, child turned a quarter about x) at a frame.
export function placeRoot(root, f) {
  root.position.set(f.x, f.y, 0);
  root.rotation.set(0, 0, f.face + Math.PI / 2);
  root.scale.setScalar(f.k);
}

// data: from loadModels(). kit: optional { dress(me, { name, tilt, skeleton,
// colors, dress, number, light, player }) } that fills me.lods[0..2] with
// meshes, as the sculpted players' adapter does.
export function createSquad({ light, theme, data, numbers, kit = null }) {
  if (data.pack && !kit) {
    // Packed players draw their own numbers; the old sheet of them would
    // still be uploaded whole.
    const sheet = numbers && numbers.material && numbers.material.map && numbers.material.map.image;
    if (sheet && sheet.getContext) sheet.width = sheet.height = 1;
    return createPackedSquad({ light, theme, data });
  }
  const group = new THREE.Group();
  group.name = "players";
  const all = kit ? [] : [...new Set(Object.values(data.models))];
  const first = data.models.receiver || Object.values(data.models)[0];
  const sourceOf = (n) => (data.models[n] ? n : data.models.receiver ? "receiver" : Object.keys(data.models)[0]);
  // All of a man's textured gear in one draw: the slot's color per vertex
  // over the build's shared atlas. vSurf: x roughness factor, y where the
  // number goes, z his own gloves (1) or skin (2), w cloth (1) or shell (-1).
  // With no atlas it draws a light model's shaded vertex colors.
  const tNum = { value: numbers.material.map };
  const kitFor = (m, u) => light.std(m ? { vertexColors: true, map: m.map, roughnessMap: m.orm, metalnessMap: m.orm, metalness: 1, roughness: 1, normalMap: m.normal || null, normalScale: new THREE.Vector2(m.bump, -m.bump).multiplyScalar(K.normal) } : { vertexColors: true }, {
    player: true, tag: m ? (m.mask ? "gear-mask" : "gear-pbr") : "gear-low", uniforms: m && m.mask ? { tNum, tMask: { value: m.mask }, ...u } : { tNum, ...u },
    vPars: "attribute vec4 aSurf; attribute float aShade; varying vec4 vSurf; varying float vShade; varying vec3 vRest; varying vec3 vRestN;" + (m && m.mask ? "\nattribute vec3 aT0; attribute vec3 aT1; attribute vec3 aT2; varying vec3 vT0; varying vec3 vT1; varying vec3 vT2;" : ""),
    vMain: "vSurf = aSurf; vShade = aShade; vRest = position; vRestN = normal;" + (m && m.mask ? " vT0 = aT0; vT1 = aT1; vT2 = aT2;" : ""),
    fPars: "uniform sampler2D tNum; uniform vec4 uCell; uniform vec3 uGlove; uniform vec3 uSkin; varying vec4 vSurf; varying float vShade; varying vec3 vRest; varying vec3 vRestN;" + (m && m.mask ? "\nuniform sampler2D tMask; varying vec3 vT0; varying vec3 vT1; varying vec3 vT2;" : ""),
    color: `vec3 kBase = vSurf.z > 1.5 ? uSkin : mix(vColor.rgb, uGlove, vSurf.z);
      ${NUMBER} kBase = mix(kBase, n.rgb, n.a); } }
      // Hold back white and deepen colors, which the strong sun bleaches.
      if (vSurf.z < 1.5) kBase = max(mix(vec3(dot(kBase, vec3(0.2126, 0.7152, 0.0722))), kBase, ${f3(K.sat)}), 0.0) * mix(1.0, ${f3(K.white)}, smoothstep(0.35, 0.8, min(min(kBase.r, kBase.g), kBase.b)))${m ? "" : ` * ${f3(K.low)}`};
      diffuseColor.rgb = kBase * ${m ? "sampledDiffuseColor.rgb" : "vShade"};`,
    surface: `roughnessFactor = clamp(${m ? "roughnessFactor * " : ""}vSurf.x, 0.05, 1.0);
      if (vSurf.w < -0.5) roughnessFactor *= ${f3(K.shell)};
      else if (vSurf.w > 0.5) roughnessFactor = max(roughnessFactor, ${f3(K.clothMin)});${m ? "\n      gxAo = texelRoughness.r;" : ""}`,
    ...(m ? { normal: "metalnessFactor *= vShade;" } : {}),
    light: `{ float cloth = saturate(vSurf.w), shell = saturate(-vSurf.w), kv = saturate(dot(normal, geometryViewDir));
      float occ = ${m ? "texelRoughness.r" : "1.0"};
      reflectedLight.directDiffuse *= mix(1.0, occ, ${f3(K.creases)}) * mix(1.0, ${f3(K.sun)}, cloth);
      reflectedLight.directSpecular *= mix(1.0, ${f3(K.spec)}, cloth) * mix(1.0, occ, 0.5);
      reflectedLight.indirectSpecular *= mix(mix(1.0, ${f3(K.spec)}, cloth), ${f3(K.gloss)}, shell);
      // Sheen in the cloth's own hue, fed by the light already on it.
      vec3 W = vec3(0.2126, 0.7152, 0.0722), alb = material.diffuseContribution;
      float lit = min(dot(reflectedLight.directDiffuse + 1.6 * reflectedLight.indirectDiffuse, W) / max(dot(alb, W), 0.01), 2.5);
      reflectedLight.indirectDiffuse += cloth * ${f3(K.sheen)} * pow(1.0 - kv, 3.0) * lit * (mix(alb, vec3(dot(alb, W)), 0.25) + 0.03); }`,
  });
  // The same for the early, untextured files.
  const gearFor = (cell, glove) => {
    return light.std({ vertexColors: true }, {
          player: true, tag: "gear", uniforms: { tNum, uCell: { value: cell }, uGlove: { value: glove } },
          vPars: "attribute vec3 aSurf; varying vec3 vSurf; varying vec3 vRest; varying vec3 vRestN;",
          vMain: "vSurf = aSurf; vRest = position; vRestN = normal;",
          fPars: "uniform sampler2D tNum; uniform vec4 uCell; uniform vec3 uGlove; varying vec3 vSurf; varying vec3 vRest; varying vec3 vRestN;",
          color: `diffuseColor.rgb = mix(diffuseColor.rgb, uGlove, vSurf.z);
      ${NUMBER} diffuseColor.rgb = mix(diffuseColor.rgb, n.rgb, n.a); } }
      diffuseColor.rgb *= 0.88;`,
          surface: "roughnessFactor = vSurf.x;",
          light: "if (vSurf.x < 0.32) reflectedLight.indirectSpecular *= 1.5;",
        });
  };
  // Each man's skin is tinted to his tone. Models of one `skinSet` share a
  // UV layout, and he wears whichever of their images is nearest.
  const pbr = all.some(atlasOf);
  const tones = new Map();
  for (const md of all) {
    const p = md.prims.find((q) => q.material.name === "skin" && q.material.map);
    if (!p) continue;
    const mean = pbr ? meanOver(p) : meanOf(p.material.map.image);
    tones.set(md, { m: p.material, mean, l: mean.r * 0.3 + mean.g * 0.59 + mean.b * 0.11 });
  }
  const skinLight = !pbr ? {} : {
    tag: "skin-pbr", vPars: "varying float vIn;", fPars: "varying float vIn;",
    // The shadow map is too coarse for the brim of a helmet.
    vMain: "vIn = smoothstep(1.76, 1.86, position.y) * (1.0 - smoothstep(0.14, 0.2, abs(position.x))) * (0.55 + 0.45 * max(smoothstep(1.88, 2.0, position.y), smoothstep(0.17, 0.1, position.z)));",
    light: `{ vec3 L = (viewMatrix * vec4(uSunDir, 0.0)).xyz; float d = dot(normal, L), h = vIn * ${f3(K.cavity)};
      // A little warmth where the light turns away.
      reflectedLight.directDiffuse += material.diffuseContribution * uSunCol * gxSun * vec3(0.05, 0.018, 0.008) * saturate(1.0 - abs(d) * 2.5);
      reflectedLight.directDiffuse *= 1.0 - h; reflectedLight.directSpecular *= 1.0 - h;
      reflectedLight.indirectDiffuse *= 1.0 - 0.6 * h; reflectedLight.indirectSpecular *= 1.0 - 0.8 * h; }`,
  };
  const skinFor = (tone, md) => {
    const pool = md.skinSet ? all.filter((o) => o.skinSet === md.skinSet && tones.has(o)).map((o) => tones.get(o)) : [tones.get(md)];
    const want = tone.clone().multiplyScalar(pbr ? Math.min(K.skin, K.skinMax / Math.max(tone.r, 0.01)) : 1.5), l = Math.max(1e-3, want.r * 0.3 + want.g * 0.59 + want.b * 0.11);
    const src = pool.reduce((a, b) => (Math.abs(Math.log(b.l / l)) < Math.abs(Math.log(a.l / l)) ? b : a));
    const r = (c) => clamp(want[c] / Math.max(1e-3, src.mean[c]), pbr ? 0.15 : 0.3, 2.2);
    return light.std({ map: src.m.map, roughnessMap: src.m.orm || null, normalMap: src.m.normal || null, normalScale: new THREE.Vector2(1, -1), roughness: src.m.rough, color: new THREE.Color(r("r"), r("g"), r("b")) }, { tag: "skin", player: true, ...skinLight });
  };
  const textured = new Map();
  const texMat = (m) => {
    if (!textured.has(m)) textured.set(m, light.std({ map: m.map, color: new THREE.Color().setScalar(pbr ? K.eye : 1), roughness: m.rough, alphaTest: m.blend ? 0.35 : 0, alphaToCoverage: m.blend }, { tag: "eyes" }));
    return textured.get(m);
  };
  const shadowMat = new THREE.MeshBasicMaterial();
  const shadowOnly = (geo, sk) => { const s = new THREE.SkinnedMesh(geo, shadowMat); s.layers.set(LIVE_SHADOW); dressMesh(s, sk); s.castShadow = true; s.receiveShadow = false; return s; };
  const bound = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 2.6);
  const dressMesh = (m, sk) => { m.bind(sk, new THREE.Matrix4()); m.boundingSphere = bound; m.receiveShadow = true; };
  const withUv = (n) => { const uv = new Float32Array(n * 2); return { fill: (q, k, o) => { if (q.uv) { uv[o * 2] = q.uv[k * 2]; uv[o * 2 + 1] = q.uv[k * 2 + 1]; } }, done: (g) => g.setAttribute("uv", new THREE.BufferAttribute(uv, 2)) }; };

  const tagOf = new Map(), skins = new Map(), casters = new Map(), kits = new Map(), cutGeos = new Map();
  const slots = (side) => { const O = side === "O"; return colorsFor(O ? theme.offense : theme.defense, O !== !!theme.road ? theme.home : theme.away); };
  const prepare = (name) => {
    const md = data.models[name] || first;
    if (tagOf.has(md)) return tagOf.get(md);
    const T = retag(md);
    tagOf.set(md, T);
    if (kit) return T;
    const prims = md.prims.map(T.prim), lite = (data.low && data.low[name]) || null;
    const lowPrims = lite && lite.prims.map(retag(lite).prim);
    T.prims = prims; T.low = lowPrims;
    skins.set(md, prims.filter(isBody).map((p) => ({ mat: p.material, geos: merge([p], withUv) })));
    casters.set(md, merge((lowPrims || prims).filter((p) => !NO_CAST.test(p.material.name) && p.joints), () => ({ fill() {}, done() {} }))[2]);
    return T;
  };
  const takes = (m, col) => m.recolor !== false && !!col[m.name];
  const gearOf = (md, side) => {
    let bySide = kits.get(md);
    if (!bySide) kits.set(md, (bySide = {}));
    if (bySide[side]) return bySide[side];
    const T = tagOf.get(md), col = slots(side), parts = T.prims.filter((p) => !isBody(p));
    const sets = new Map();
    for (const p of parts) { const key = mapped(p) ? p.material.map : null; if (!sets.has(key)) sets.set(key, []); sets.get(key).push(p); }
    const pick = (c, m) => (takes(m, col) ? c.set(col[m.name]) : c.setRGB(m.color[0], m.color[1], m.color[2]));
    const target = (n, c) => {
      const m = (md.prims.find((p) => p.material.name === n) || {}).material;
      if (m) return pick(c, m).clone();
      return col[n] || FIXED[n] ? new THREE.Color(col[n] || FIXED[n]) : c.clone();
    };
    const out = [];
    for (const [key, list] of sets) {
      if (key) {
        const atlas = { ...list[0].material, mask: (list.find((p) => p.material.mask) || list[0]).material.mask };
        const dressed = (ps, masked, textured) => merge(ps, (n) => {
          const C = new Float32Array(n * 3), S = new Float32Array(n * 4), A = new Float32Array(n), c = new THREE.Color(), uv = withUv(n);
          const TR = masked ? [0, 1, 2].map(() => new Float32Array(n * 3)) : null;
          let tr = null;
          return {
            fill: (p, i, o) => {
              const m = p.material;
              if (i === 0) {
                pick(c, m);
                if (TR) tr = ["r", "g", "b"].map((ch) => (m.mask && m.trims[ch] ? target(m.trims[ch], c) : c.clone()));
              }
              c.toArray(C, o * 3); uv.fill(p, i, o);
              if (TR) for (let k = 0; k < 3; k++) tr[k].toArray(TR[k], o * 3);
              // Textured: the share of the metalness map; light: baked shade.
              A[o] = textured ? m.metal : p.col ? p.col[i * p.colN] : 1;
              const cloth = m.coat || /^helmet/.test(m.name) ? -1 : m.cloth ?? (CLOTH.test(m.name) ? 1 : 0);
              S.set([m.rough, m.name === "jersey" ? 1 : 0, m.name === "gloves" ? 1 : m.name === "skin" ? 2 : 0, cloth], o * 4);
            },
            done: (g) => {
              uv.done(g); g.setAttribute("color", new THREE.BufferAttribute(C, 3)); g.setAttribute("aSurf", new THREE.BufferAttribute(S, 4)); g.setAttribute("aShade", new THREE.BufferAttribute(A, 1));
              if (TR) TR.forEach((a, k) => g.setAttribute(`aT${k}`, new THREE.BufferAttribute(a, 3)));
            },
          };
        });
        const g = dressed(list, !!atlas.mask, true);
        if (T.low && !out.length) g[2] = dressed(T.low, false, false)[0];
        out.push(Object.assign(g, { atlas, low: !!T.low, carrier: !!T.low && out.length === 0 }));
      } else out.push(merge(list, (n) => {
        const C = new Float32Array(n * 3), S = new Float32Array(n * 3), c = new THREE.Color(), uv = withUv(n);
        return {
          fill: (p, i, o) => {
            const m = p.material;
            if (i === 0) pick(c, m);
            c.toArray(C, o * 3); uv.fill(p, i, o);
            S[o * 3] = m.rough; S[o * 3 + 1] = m.name === "jersey" ? 1 : 0; S[o * 3 + 2] = m.name === "gloves" ? 1 : 0;
          },
          done: (g) => { uv.done(g); g.setAttribute("color", new THREE.BufferAttribute(C, 3)); g.setAttribute("aSurf", new THREE.BufferAttribute(S, 3)); },
        };
      }));
    }
    return (bySide[side] = out);
  };

  const men = new Map(), drawn = { near: 0 };
  function make(man) {
    const { p, uni } = man.it, name = sourceOf(man.build), md = data.models[name], T = prepare(name), d = dressOf(p, uni);
    const root = new THREE.Group(), tilt = new THREE.Group();
    tilt.rotation.x = Math.PI / 2;
    root.add(tilt);
    const rig = kit ? md.bones : BONES.map((n, i) => ({ name: n, parent: PARENT[i], at: Array.from(man.sk.rest.subarray(i * 3, i * 3 + 3)) }));
    const bones = rig.map((b) => { const o = new THREE.Bone(); o.name = b.name; o.position.fromArray(b.at); return o; });
    rig.forEach((b, i) => (b.parent < 0 ? tilt : bones[b.parent]).add(bones[i]));
    const inv = kit ? md.bones.map((_, i) => (md.inverse[i] && md.inverse[i].isMatrix4 ? md.inverse[i] : new THREE.Matrix4().fromArray(md.inverse, i * 16))) : T.complete(man.sk);
    const sk = new THREE.Skeleton(bones, inv), tone = new THREE.Color(d.skin);
    const cell = numbers.cell(p.side, p.num || 0), glove = new THREE.Color(d.gloveR || d.gloveL || d.skin);
    const me = { id: p.id, name, build: man.build, root, tilt, bones, skeleton: sk, lods: [[], [], []], lod: -1, atlas: false, inner: null, inside: false, shown: null };
    // A kit whose hierarchy differs takes each bone's turn from the pose.
    me.slots = rig.map((b) => B[b.name === "Head" ? "head" : b.name] ?? -1);
    me.odd = rig.some((b, i) => me.slots[i] > 0 && (b.parent < 0 ? -1 : me.slots[b.parent]) !== PARENT[me.slots[i]]);
    const add = (geos, mat) => geos.forEach((geo, l) => {
      if (!geo || !geo.index.count) return;
      const m = new THREE.SkinnedMesh(geo, mat);
      dressMesh(m, sk);
      tilt.add(m); me.lods[l].push(m);
    });
    if (kit) kit.dress(me, { name: man.build, tilt, skeleton: sk, colors: slots(p.side), dress: d, number: cell, light, player: p });
    else {
      const gear = gearOf(md, p.side), low = !!T.low && gear.some((g) => g.atlas);
      me.atlas = gear.some((g) => g.atlas);
      const u = { uCell: { value: new THREE.Vector4(...cell) }, uGlove: { value: glove }, uSkin: { value: tone.clone().multiplyScalar(1.1 * Math.min(K.skin, K.skinMax / Math.max(tone.r, 0.01))) } };
      const level = low ? 2 : 3, none = { index: { count: 0 } };
      for (const g of gear) {
        if (g.atlas) { add(g.slice(0, level), kitFor(g.atlas, u)); if (g.carrier) add([none, none, g[2]], kitFor(null, u)); }
        else add(g.slice(0, level), gearFor(u.uCell.value, glove));
      }
      for (const s of skins.get(md)) {
        const skin = s.mat.name === "skin";
        if (!me.atlas) add(s.geos, skin ? skinFor(tone, md) : texMat(s.mat));
        else add(s.geos.slice(0, skin ? level : 1), skin ? skinFor(tone, md) : texMat(s.mat));
      }
      tilt.add(shadowOnly(casters.get(md), sk));
    }
    group.add(root);
    men.set(p.id, me);
    return me;
  }

  function insideOf(me) {
    if (me.inner) return me.inner;
    const cut = [B.neck_01, B.head].map((c) => me.slots.indexOf(c));
    me.inner = [];
    for (const m of me.lods[0]) {
      if (!m.isSkinnedMesh) continue;
      if (!cutGeos.has(m.geometry)) cutGeos.set(m.geometry, headless(m.geometry, cut));
      const g = cutGeos.get(m.geometry);
      if (!g.index.count) continue;
      const c = new THREE.SkinnedMesh(g, m.material);
      c.bind(m.skeleton, m.bindMatrix); c.frustumCulled = false; c.receiveShadow = m.receiveShadow; c.visible = false;
      me.tilt.add(c); me.inner.push(c);
    }
    return me.inner;
  }

  const iq = new THREE.Quaternion();
  function wear(me, man) {
    const { pose, fk, frame: f } = man;
    // A body far from its root stays inside its culling sphere by moving
    // the root under it.
    const drift = Math.hypot(pose.p[0], pose.p[2]) > 1;
    let ox = 0, oz = 0;
    if (drift) {
      ox = pose.p[0]; oz = pose.p[2];
      const c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k;
      placeRoot(me.root, { x: f.x + oz * c - ox * s, y: f.y + oz * s + ox * c, face: f.face, k: f.k });
    } else placeRoot(me.root, f);
    for (let i = 0; i < me.bones.length; i++) {
      const c = me.slots[i], b = me.bones[i];
      if (c < 1) continue;
      if (me.odd) {
        let par = i; const rig = data.models[sourceOf(man.build)].bones;
        do par = rig[par].parent; while (par >= 0 && me.slots[par] < 0);
        iq.fromArray(fk.gq, (par < 0 ? 0 : me.slots[par]) * 4).invert();
        b.quaternion.fromArray(fk.gq, c * 4).premultiply(iq);
      } else b.quaternion.fromArray(pose.q, c * 4);
      if (c === 1) b.position.set(pose.p[0] - ox, pose.p[1], pose.p[2] - oz);
      else if (c === 27) b.position.fromArray(pose.s);
    }
  }

  function update(list) {
    let full = 0, mid = 0;
    drawn.near = 0;
    for (const me of men.values()) me.root.visible = false;
    for (const man of [...list].sort((a, b) => b.it.tall - a.it.tall)) {
      let me = men.get(man.id);
      if (me && me.build !== man.build) { group.remove(me.root); me.skeleton.dispose(); me = null; }
      me ||= make(man);
      wear(me, man);
      me.root.visible = true;
      const it = man.it;
      let lod = 2;
      if (man.intent.eyes) lod = -2;
      else if (me.atlas) {
        const over = (l, px) => it.tall * (me.lod <= l ? 1.15 : 1) > px;
        if (full < DETAIL.full && over(0, DETAIL.fullPx)) { lod = 0; full++; }
        else if (mid < DETAIL.mid && over(1, DETAIL.midPx)) { lod = 1; mid++; }
      } else lod = !it.near ? 2 : it.tall > 300 && full++ < 4 ? 0 : 1;
      if (lod < 2) drawn.near++;
      if (lod !== me.lod) {
        me.lod = lod;
        me.lods.forEach((ms, l) => ms.forEach((m) => (m.visible = l === lod)));
        if (lod === -2 || me.inner) for (const m of insideOf(me)) m.visible = lod === -2;
      }
      me.root.updateMatrixWorld(true);
    }
    return men;
  }
  return { group, update, drawn, men };
}
