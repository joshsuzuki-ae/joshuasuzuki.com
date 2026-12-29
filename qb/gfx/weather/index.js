// Looks for night, rain, snow and wind. render/looks/index.js asks for
// them by name; clear daylight never builds any of this. Nothing here is
// downloaded: sky, weather and cloth are all drawn in code.
import { THREE } from "../render/shared.js";
import { SKY } from "../render/assets.js";
import * as lighting from "../render/lighting.js";
import { shadowTarget } from "../render/lighting-shadows.js";
import { BANKS, weatherFor, fieldsFor } from "./looks.js";
import { wrap, swap } from "./glsl.js";
import { skyFields } from "./sky.js";
import { turfMaterial } from "./turf.js";
import { specFor, rigFor } from "./spec.js";
import { createWeatherInputs, blowInputs, ownsWeather } from "./inputs.js";
import { sharedGlsl, dress, rawGlsl } from "./surfaces.js";
import { createCrossShadows } from "./cross.js";
import { createFall } from "./fall.js";
import { createCloth, streamerVertex, findFlags, flagGeometry, flagOptions } from "./cloth.js";
import { createGlow } from "./lamps.js";

let unnamed = 0;
const isTurf = (o) => o.body !== undefined;
const unshaded = (src) => (/\w+\s+gxGround\s*\([^)]*\)\s*\{/.test(src) ? wrap(src, "gxGround", "return vec3(1.0);") : src);
const isRibbon = (tag) => !!tag && tag.startsWith("xs-props");

// `base` is the clear-weather look a windy day is laid over.
export function weatherLook(name, base = {}) {
  const L = weatherFor(name);
  if (!L) throw new Error(`weather: no look "${name}"`);
  const make = (ctx = {}) => prepare(L, ctx.options || {}, L.relit ? {} : ctx.look || base, name);
  if (L.relit) return { id: name, ...fieldsFor(L, SKY.avg), ...skyFields(L), setup: make };
  const setup = async (ctx) => {
    const more = base.setup ? await base.setup(ctx) : {};
    return { ...more, ...make({ ...ctx, look: { ...base, ...more } }) };
  };
  return { ...base, id: name, setup };
}

// The older turf adapter reads one combined shadow over a square.
const LEGACY_CROSS = /uniform vec4 uWxBox;\s*float wxCross\(vec2 p\)\{[^}]*\}/;
const withCross = (src, W) => (src && LEGACY_CROSS.test(src) ? src.replace(LEGACY_CROSS, () => `${W.glsl}\nfloat wxCross(vec2 p){ return 1.0 - wxAddVisible(p); }`) : src);

function prepare(L, { precipitation = true }, base, name) {
  const under = base.hook || {};
  const cloth = createCloth();
  const rigged = !!L.relit && (lighting.LIGHT_VERSION || 1) >= 2;
  const W = createWeatherInputs({ ...specFor(L, name), rigged });
  const uniforms = { ...(under.uniforms || {}), ...cloth.U, ...W.uniforms };
  let reads = !rigged; // whether anything reads this folder's cross shadows
  if (L.relit) Object.assign(uniforms, { tWxN: { value: null }, uWxProbe: { value: 1 } });
  if (L.relit && !rigged) Object.assign(uniforms, {
    // Outside the stadium's shadow map, for shaders not rewritten here.
    uBakedM: { value: new THREE.Matrix4().set(0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0, 1) },
    uBaked: { value: null },
    uGxAmb: { value: new THREE.Vector2(1, 0) },
  });

  let shell = null;
  const bodies = new WeakMap(), made = new Map(), own = new WeakSet();
  const hook = {
    key: `wx-${name}${base.hook ? `|${under.key ?? ++unnamed}` : ""}`,
    uniforms,
    glsl: (src) => { const g = under.glsl ? under.glsl(src) : src; return L.relit && !rigged ? sharedGlsl(g, L) : g; },
    shade(o, material) {
      if (under.shade) o = under.shade(o, material) || o;
      if (ownsWeather(o, material)) {
        if (material) own.add(material);
        if (!L.relit) return o;
        if (!rigged) return { ...o, noBaked: true };
        const src = [o.vMain, o.color, o.surface, o.normal, o.light, o.body, o.post, o.fPars, o.vPars].join("\n").split(W.glsl).join("");
        if (/wx(Visible|AddVisible)\s*\(/.test(src)) reads = true;
        return /wx(AddLight|AddShade|Falloff)\s*\(/.test(src) && (o.role === "field" || isTurf(o)) ? { ...o, ownFloods: true } : o;
      }
      if (o.tag === "shell") shell = o;
      if (!L.relit) return o;
      if (!isTurf(o)) return dress(o, L, rigged);
      reads = true;
      // Turf passes the same strings for every tile of blades.
      if (!made.has(o.tag)) { const t = turfMaterial(o, L, BANKS); made.set(o.tag, { ...t, fPars: withCross(t.fPars, W) }); }
      const t = made.get(o.tag);
      bodies.set(material, [o.body, t.body]);
      return { ...o, noBaked: true, ...(rigged ? { ownFloods: true } : {}), fPars: t.fPars, vPars: t.vPars, vMain: t.vMain };
    },
    edit(sh, tag, material) {
      if (under.edit) under.edit(sh, tag, material);
      if (own.has(material) || ownsWeather(null, material)) {
        if (rigged && /wx(Visible|AddVisible)\s*\(/.test((sh.fragmentShader + sh.vertexShader).split(W.glsl).join(""))) reads = true;
        if (L.relit && !rigged) { sh.fragmentShader = unshaded(sh.fragmentShader); sh.vertexShader = unshaded(sh.vertexShader); }
        return;
      }
      if (isRibbon(tag)) sh.vertexShader = streamerVertex(sh.vertexShader);
      if (!L.relit) return;
      if (tag === "crowd" || tag === "rails") {
        [sh.vertexShader, sh.fragmentShader] = rawGlsl(tag, sh.vertexShader, sh.fragmentShader, L);
        return;
      }
      const body = bodies.get(material);
      if (body) sh.fragmentShader = swap(sh.fragmentShader, body[0], body[1]);
      // The map the stadium's shade lay in holds other things now.
      if (rigged) return;
      sh.fragmentShader = unshaded(sh.fragmentShader);
      sh.vertexShader = unshaded(sh.vertexShader);
    },
  };

  async function build(ctx) {
    const { renderer, light, parts } = ctx;
    const first = (base.build && (await base.build(ctx))) || {};
    const group = new THREE.Group();
    group.name = "weather";
    if (first.group) group.add(first.group);
    const hide = [...(first.hide || [])], owned = [];
    let fall = null, cross = null;
    const addTo = (m) => { group.add(m); hide.push(m); };
    const free = (m) => owned.push(m.geometry, m.material);

    if (L.relit) {
      uniforms.tWxN.value = parts.assets.noise;
      // Nothing casts the stadium's shadow here. Its map is never drawn,
      // yet a shadow sampler still needs one that has been.
      if (!rigged) {
        const none = shadowTarget(renderer, 1), was = renderer.getRenderTarget();
        renderer.setRenderTarget(none); renderer.clear(); renderer.setRenderTarget(was);
        uniforms.uBaked.value = none.depthTexture;
        owned.push(none, none.depthTexture);
        light.bake = () => {};
        light.sun.shadow.intensity = L.shadow;
      }
      // The dome seen on screen leaves out the probe's extra light.
      light.sky.material.uniforms.uWxProbe = { value: 0 };
      if (L.cross) {
        const dirs = W.banks.map(({ dir: [x, y, z] }) => ({ x, y, z }));
        cross = createCrossShadows(renderer, dirs, W.banks.map((b) => Math.min(1, (b.key ? L.shadow : L.bankShadow * 0.85))));
        cross.draw([]);
        W.uniforms.tWxShade.value = cross.texture;
        W.uniforms.uWxShadeBox.value = cross.box;
        owned.push(cross);
      }
      if ((L.rain || L.snow) && precipitation) { fall = createFall(L); addTo(fall.mesh); owned.push(fall); }
    }

    cloth.tie(parts.sideline.items);
    const st = parts.stadium;
    if (st.bowl && W.uniforms.uWxBowlK) {
      const B = { ...W.bowl, ...st.bowl };
      W.uniforms.uWxBowl.value.z = B.hw; W.uniforms.uWxBowl.value.w = B.hl;
      W.uniforms.uWxBowlK.value.set(B.depth, B.top, 0, 0);
    }
    const main = shell && st.group.children.find((m) => m.geometry && m.geometry.attributes.aFin);
    if (L.relit && L.night && (st.lamps || main)) { const glow = createGlow(st.lamps || main.geometry, L); addTo(glow); free(glow); }
    if (st.flags) {
      const found = st.flags.map((f) => ({ root: f.at, len: f.len ?? 2.4, tall: f.tall ?? 1.6, col: f.color || [0.6, 0.6, 0.6] }));
      if (found.length) {
        const o = { tag: "shell", vPars: "attribute vec4 aFin; varying vec4 vFin; varying vec3 vWN; flat varying float vSurf;", vMain: "vFin = aFin; vSurf = aFin.z; vWN = objectNormal;", fPars: "varying vec4 vFin; varying vec3 vWN; flat varying float vSurf;", surface: "totalEmissiveRadiance += diffuseColor.rgb * vFin.w * 8.0;", normal: "normal = normalize((viewMatrix * vec4(vWN, 0.0)).xyz);" };
        const flags = new THREE.Mesh(flagGeometry(found), light.std({ vertexColors: true, side: THREE.DoubleSide }, flagOptions(o, cloth.U)));
        flags.frustumCulled = false; flags.name = "flags"; group.add(flags); free(flags);
      }
    } else if (main) {
      const found = findFlags(main.geometry);
      if (found.length) {
        const flags = new THREE.Mesh(flagGeometry(found), light.std({ vertexColors: true, side: THREE.DoubleSide }, flagOptions(shell, cloth.U)));
        flags.frustumCulled = false;
        flags.name = "flags";
        group.add(flags);
        free(flags);
      }
    }

    return {
      group, hide,
      quality(level, Q) { if (first.quality) first.quality(level, Q); if (fall) fall.quality(level); },
      update(frame, camera, ctx) {
        if (first.update) first.update(frame, camera, ctx);
        const s = frame.state, now = frame.now || 0, wind = (s.weather && s.weather.wind) || null;
        cloth.blow(now, wind);
        blowInputs(W, now, wind);
        if (fall) fall.move(now, wind);
        if (!cross || !reads || frame.blind) return;
        cross.draw(ctx.out.list);
      },
      dispose() { for (const o of owned) o.dispose(); if (first.dispose) first.dispose(); },
    };
  }
  return rigged ? { hook, build, weather: W, rig: rigFor(L, W) } : { hook, build, weather: W };
}
