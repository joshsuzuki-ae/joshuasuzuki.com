// Looks for night, rain, snow and wind. render/looks/index.js asks for
// them by name; clear daylight never builds any of this. Each look
// downloads one cloud picture; everything else is drawn in code.
import { THREE } from "../render/shared.js";
import { SKY } from "../render/assets.js";
import * as lighting from "../render/lighting.js";
import { shadowTarget } from "../render/lighting-shadows.js";
import { BANKS, weatherFor, fieldsFor, groupOf } from "./looks.js";
import { forVenue } from "./venues.js";
import { sharesGlsl, venueUniforms, shareCloth } from "./venue-uniforms.js";
import { EFFECTS, createEffects } from "./effects.js";
import { wrap, swap, num } from "./glsl.js";
import { skyFields, createWindClouds, loadClouds, flatSky, createSkyDrift } from "./sky.js";
import { withAirIf } from "./air.js";
import { turfMaterial } from "./turf.js";
import { specFor, rigFor, dirOf } from "./spec.js";
import { createWeatherInputs, blowInputs, ownsWeather } from "./inputs.js";
import { sharedGlsl, dress, rawGlsl } from "./surfaces.js";
import { createCrossShadows, weightsFor } from "./cross.js";
import { createFall } from "./fall.js";
import { createCloth, streamerVertex, findFlags, flagGeometry, flagOptions } from "./cloth.js";
import { createGlow, createFaces, createBeams, fixturesOf } from "./lamps.js";

let unnamed = 0;
const isTurf = (o) => o.body !== undefined;
const unshaded = (src) => (/\w+\s+gxGround\s*\([^)]*\)\s*\{/.test(src) ? wrap(src, "gxGround", "return vec3(1.0);") : src);
const isRibbon = (tag) => !!tag && tag.startsWith("xs-props");
// Whether a shell's geometry can still be read as plain floats.
const readable = (geo) => ["position", "normal", "color", "aFin"].every((k) => geo.attributes[k] && geo.attributes[k].array instanceof Float32Array);

// `base` is the clear-weather look a windy day is laid over.
export function weatherLook(name, base = {}) {
  const L = weatherFor(name);
  if (!L) throw new Error(`weather: no look "${name}"`);
  const clouds = () => loadClouds(L.skyLook.pic);
  const make = (ctx = {}) => {
    const V = forVenue(L, ctx.theme);
    const out = prepare(V, ctx.options || {}, L.relit ? {} : ctx.look || base, name, ctx.clouds);
    return L.relit && V.tuned ? { ...fieldsFor(V, SKY.avg), ...skyFields(V), ...out } : out;
  };
  if (L.relit) return { id: name, ...fieldsFor(L, SKY.avg), ...skyFields(L), load: clouds, setup: (ctx = {}) => make({ ...ctx, clouds: ctx.loaded && ctx.loaded.isTexture ? ctx.loaded : null }) };
  // What the base look loads is handed on to it untouched.
  let coming = null;
  const load = async (ctx) => {
    coming = clouds();
    return base.load ? base.load(ctx) : null;
  };
  const setup = async (ctx = {}) => {
    const mine = coming;
    coming = null;
    const more = base.setup ? await base.setup(ctx) : {};
    return { ...more, ...make({ ...ctx, clouds: mine ? await mine : null, look: { ...base, ...more } }) };
  };
  return { ...base, id: name, load, setup };
}

// The older turf adapter reads one combined shadow over a square.
const LEGACY_CROSS = /uniform vec4 uWxBox;\s*float wxCross\(vec2 p\)\{[^}]*\}/;
// It lights with all extra banks as one.
const withCross = (src, W, k) => (src && LEGACY_CROSS.test(src) ? src.replace(LEGACY_CROSS, () => `${W.glsl}\nfloat wxCross(vec2 p){ return min((1.0 - wxAddVisible(p)) * ${num(k)}, 1.0); }`) : src);

// The older turf adapter mirrors the sky's colors as given; `sheen`
// scales how strongly wet grass shows them.
function forTurf(L) {
  if (!L.sheen) return L;
  const S = L.skyLook, k = (c) => c.map((v) => v * L.sheen);
  return { ...L, skyLook: { ...S, horizon: k(S.horizon), zenith: k(S.zenith), glow: k(S.glow) }, ...(L.night ? { stands: k(L.stands) } : { skyAvg: k(L.skyAvg) }) };
}

function prepare(L, { precipitation = true }, base, name, clouds) {
  const under = base.hook || {};
  const cloth = createCloth();
  const rigged = !!L.relit && (lighting.LIGHT_VERSION || 1) >= 2;
  const W = createWeatherInputs({ ...specFor(L, name), rigged });
  const shared = sharesGlsl(L);
  const uniforms = { ...(under.uniforms || {}), ...cloth.U, ...W.uniforms, ...(shared ? venueUniforms(L) : {}) };
  let reads = !rigged; // whether anything reads this folder's cross shadows
  Object.assign(uniforms, { tWxN: { value: null }, tWxSky: { value: clouds || flatSky() }, uWxProbe: { value: 1 }, uWxSky: { value: new THREE.Vector4(0, 0, 0, clouds ? 1 : 0) } });
  if (L.relit && !rigged) Object.assign(uniforms, {
    // Outside the stadium's shadow map, for shaders not rewritten here.
    uBakedM: { value: new THREE.Matrix4().set(0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0, 1) },
    uBaked: { value: null },
    uGxAmb: { value: new THREE.Vector2(1, 0) },
  });

  let shell = null;
  const bodies = new WeakMap(), made = new Map(), own = new WeakSet();
  const hook = {
    key: `wx-${name}${L.tuned && !shared ? `@${L.tuned}` : ""}${base.hook ? `|${under.key ?? ++unnamed}` : ""}`,
    uniforms,
    glsl: (src) => {
      const g = under.glsl ? under.glsl(src) : src;
      if (!L.relit) return g;
      return rigged ? withAirIf(g, L) : sharedGlsl(g, L);
    },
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
      if (!made.has(o.tag)) { const t = turfMaterial(o, forTurf(L), BANKS); made.set(o.tag, { ...t, fPars: withCross(t.fPars, W, 1.45 * L.bankShadow) }); }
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
    let fall = null, cross = null, beams = null, level = 0;
    if (clouds) owned.push(clouds);
    const addTo = (m) => { group.add(m); hide.push(m); };
    const free = (m) => owned.push(m.geometry, m.material);

    uniforms.tWxN.value = parts.assets.noise;
    // The dome seen on screen leaves out the probe's extra light.
    if (L.relit) light.sky.material.uniforms.uWxProbe = { value: 0 };
    const drift = createSkyDrift(uniforms, L.skyLook.drift ?? 1);
    if (!L.relit) {
      const over = createWindClouds(L, { ...base, ...light.look }, uniforms, light.U && light.U.uSunDir);
      over.renderOrder = (light.sky.renderOrder ?? 100) + 1;
      addTo(over); free(over);
    }
    if (L.relit) {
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
      if (L.cross) {
        const dirs = W.banks.map(({ dir: [x, y, z] }) => ({ x, y, z }));
        cross = createCrossShadows(renderer, dirs, weightsFor(L, W.banks), L);
        cross.warm();
        W.uniforms.tWxShade.value = cross.texture;
        W.uniforms.uWxShadeBox.value = cross.box;
        owned.push(cross);
      }
      if ((L.rain || L.snow) && precipitation) { fall = createFall(L, parts.assets.noise); addTo(fall.mesh); owned.push(fall); }
    }

    cloth.tie(parts.sideline && parts.sideline.items);
    const st = parts.stadium;
    if (st.bowl && W.uniforms.uWxBowlK) {
      const B = { ...W.bowl, ...st.bowl };
      W.uniforms.uWxBowl.value.z = B.hw; W.uniforms.uWxBowl.value.w = B.hl;
      W.uniforms.uWxBowlK.value.set(B.depth, B.top, 0, 0);
    }
    if (Array.isArray(st.banks) && W.banks.length) {
      // Each bank hangs where the venue built the nearest one.
      for (const [i, b] of W.banks.entries()) {
        let best = null, most = 0.8;
        for (const v of st.banks) {
          if (!v || !v.at) continue;
          const d = v.yaw !== undefined && v.elev !== undefined ? dirOf(v) : null;
          const k = d ? d[0] * b.dir[0] + d[1] * b.dir[1] + d[2] * b.dir[2] : st.banks[i] === v ? 1 : 0;
          if (k > most) { most = k; best = v; }
        }
        if (best) { b.at = [...best.at]; W.uniforms.uWxBankAt.value[i].set(...b.at, 1); }
      }
    }
    const found_ = shell && st.group.children.find((m) => m.geometry && m.geometry.attributes.aFin);
    const main = found_ && readable(found_.geometry) ? found_ : null;
    const fixtures = st.lamps || main ? fixturesOf(st.lamps || main.geometry) : [];
    if (L.relit) {
      if (fixtures.length) {
        const faces = createFaces(fixtures, L);
        if (faces) { group.add(faces); free(faces); }
        const glow = createGlow(fixtures, L, st);
        // Glare off the day's floodlights is faint, and named apart.
        if (!L.night) glow.name = "lamp glare";
        addTo(glow); free(glow);
        beams = createBeams(fixtures, L, parts.assets.noise, st.screens, st);
        if (beams) { addTo(beams); free(beams); }
      }
    }
    const found = st.flags
      ? st.flags.map((f) => ({ root: f.at, len: f.len ?? 2.4, tall: f.tall ?? 1.6, col: f.color || [0.6, 0.6, 0.6], trim: f.trim, kind: f.kind || "flag" }))
      : main ? findFlags(main.geometry) : [];
    if (found.length) {
      const flags = new THREE.Mesh(flagGeometry(found), light.std({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.8 }, shareCloth(flagOptions(cloth.U, L, st), L)));
      flags.frustumCulled = false;
      flags.name = "flags";
      group.add(flags);
      free(flags);
    }

    const effects = createEffects([groupOf(L).effect, ...EFFECTS.map((m) => m.effect)], {
      L, W, uniforms, renderer, scene: ctx.scene, light, parts, stadium: st, venue: st.venue || null, theme: ctx.theme || {},
      noise: parts.assets.noise, precipitation, rigged, fixtures, base,
    }, group, hide, owned);

    return {
      group, hide,
      quality(to, Q) { level = to; if (first.quality) first.quality(to, Q); if (fall) fall.quality(to); if (beams) beams.visible = to < 2; effects.quality(to); },
      update(frame, camera, ctx) {
        if (first.update) first.update(frame, camera, ctx);
        const s = frame.state, now = frame.now || 0, wind = (s.weather && s.weather.wind) || null;
        cloth.blow(now, wind);
        blowInputs(W, now, wind);
        drift(now, wind);
        if (fall) fall.move(now, wind);
        effects.update(frame, camera, ctx, wind);
        if (beams) {
          beams.material.uniforms.uT.value = now % 3600;
          // Shafts of light would wash over QB1's vision cone.
          beams.visible = level < 2 && !(frame.vision && frame.vision.v);
        }
        if (!cross || !reads || frame.blind) return;
        cross.draw(ctx.out.list);
      },
      dispose() { for (const o of owned) o.dispose(); if (first.dispose) first.dispose(); },
    };
  }
  if (!L.relit) return { hook, build, weather: W };
  if (!rigged) return { hook, build, weather: W };
  const rig = rigFor(L, W);
  if (shared && rig.floods) rig.floods = { ...rig.floods, sharedSpill: true };
  return { hook, build, weather: W, rig };
}
