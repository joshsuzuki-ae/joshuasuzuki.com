// Looks for night, rain, snow and wind. render/looks/index.js asks for
// them by name; clear daylight never builds any of this. Nothing here is
// downloaded: sky, weather and cloth are all drawn in code.
import { THREE } from "../render/shared.js";
import { SKY } from "../render/assets.js";
import { shadowTarget } from "../render/lighting-shadows.js";
import { BANKS, weatherFor, fieldsFor } from "./looks.js";
import { wrap, swap } from "./glsl.js";
import { skyFields } from "./sky.js";
import { dirOf, turfMaterial } from "./turf.js";
import { sharedGlsl, dress, rawGlsl } from "./surfaces.js";
import { createCrossShadows, SPAN } from "./cross.js";
import { createFall } from "./fall.js";
import { createCloth, streamerVertex, findFlags, flagGeometry, flagOptions } from "./cloth.js";
import { createGlow } from "./lamps.js";

let unnamed = 0;
const isTurf = (o) => o.body !== undefined;
const isRibbon = (tag) => !!tag && tag.startsWith("xs-props");

// `base` is the clear-weather look a windy day is laid over.
export function weatherLook(name, base = {}) {
  const L = weatherFor(name);
  if (!L) throw new Error(`weather: no look "${name}"`);
  const make = (ctx = {}) => prepare(L, ctx.options || {}, L.relit ? {} : ctx.look || base);
  if (L.relit) return { id: name, ...fieldsFor(L, SKY.avg), ...skyFields(L), setup: make };
  const setup = async (ctx) => {
    const more = base.setup ? await base.setup(ctx) : {};
    return { ...more, ...make({ ...ctx, look: { ...base, ...more } }) };
  };
  return { ...base, id: name, setup };
}

function prepare(L, { precipitation = true }, base) {
  const under = base.hook || {};
  const cloth = createCloth(), box = new THREE.Vector4();
  const uniforms = { ...(under.uniforms || {}), ...cloth.U };
  if (L.relit) Object.assign(uniforms, {
    tWxN: { value: null }, uWxProbe: { value: 1 },
    // Outside the stadium's shadow map, for shaders not rewritten here.
    uBakedM: { value: new THREE.Matrix4().set(0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0, 1) },
    uBaked: { value: null },
    uGxAmb: { value: new THREE.Vector2(1, 0) },
    ...(L.cross ? { uGxGround: { value: null }, uWxBox: { value: box } } : {}),
  });

  let shell = null;
  const bodies = new WeakMap(), made = new Map();
  const hook = {
    key: `wx-${L.key}${base.hook ? `|${under.key ?? ++unnamed}` : ""}`,
    uniforms,
    glsl: (src) => { const g = under.glsl ? under.glsl(src) : src; return L.relit ? sharedGlsl(g, L) : g; },
    shade(o, material) {
      if (under.shade) o = under.shade(o, material) || o;
      if (o.tag === "shell") shell = o;
      if (!L.relit) return o;
      if (!isTurf(o)) return dress(o, L);
      // Turf passes the same strings for every tile of blades.
      if (!made.has(o.tag)) made.set(o.tag, turfMaterial(o, L, BANKS));
      const t = made.get(o.tag);
      bodies.set(material, [o.body, t.body]);
      return { ...o, noBaked: true, fPars: t.fPars, vPars: t.vPars, vMain: t.vMain };
    },
    edit(sh, tag, material) {
      if (under.edit) under.edit(sh, tag, material);
      if (isRibbon(tag)) sh.vertexShader = streamerVertex(sh.vertexShader);
      if (!L.relit) return;
      if (tag === "crowd" || tag === "rails") {
        [sh.vertexShader, sh.fragmentShader] = rawGlsl(sh.vertexShader, sh.fragmentShader, L);
        return;
      }
      const body = bodies.get(material);
      if (body) sh.fragmentShader = swap(sh.fragmentShader, body[0], body[1]);
      // The map the stadium's shade lay in holds other things now.
      if (sh.fragmentShader.includes("vec3 gxGround(")) sh.fragmentShader = wrap(sh.fragmentShader, "gxGround", "return vec3(1.0);");
      if (sh.vertexShader.includes("vec3 gxGround(")) sh.vertexShader = wrap(sh.vertexShader, "gxGround", "return vec3(1.0);");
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
      const none = shadowTarget(renderer, 1), was = renderer.getRenderTarget();
      renderer.setRenderTarget(none); renderer.clear(); renderer.setRenderTarget(was);
      uniforms.uBaked.value = none.depthTexture;
      owned.push(none, none.depthTexture);
      light.bake = () => {};
      light.sun.shadow.intensity = L.shadow;
      // The dome seen on screen leaves out the probe's extra light.
      light.sky.material.uniforms.uWxProbe = { value: 0 };
      if (L.cross) {
        const dirs = BANKS.slice(1).map((b) => { const [x, y, z] = dirOf(b); return { x, y, z }; });
        const each = L.banks.map((b, i) => b * dirs[i].z), total = each.reduce((s, v) => s + v, 0);
        cross = createCrossShadows(renderer, dirs, each.map((v) => Math.min(1, (v / total) * L.bankShadow * 2.2)));
        cross.draw([], 0, 0);
        uniforms.uGxGround.value = cross.texture;
        owned.push(cross);
      }
      if ((L.rain || L.snow) && precipitation) { fall = createFall(L); addTo(fall.mesh); owned.push(fall); }
    }

    cloth.tie(parts.sideline.items);
    const main = shell && parts.stadium.group.children.find((m) => m.geometry && m.geometry.attributes.aFin);
    if (main) {
      if (L.relit && L.night) { const glow = createGlow(main.geometry, L); addTo(glow); free(glow); }
      const found = findFlags(main.geometry);
      if (found.length) {
        const flags = new THREE.Mesh(flagGeometry(found), light.std({ vertexColors: true, side: THREE.DoubleSide }, flagOptions(shell, cloth.U)));
        flags.frustumCulled = false;
        flags.name = "flags";
        group.add(flags);
        free(flags);
      }
    }

    const eye = new THREE.Vector3(), way = new THREE.Vector3();
    return {
      group, hide,
      quality(level, Q) { if (first.quality) first.quality(level, Q); if (fall) fall.quality(level); },
      update(frame, camera, ctx) {
        if (first.update) first.update(frame, camera, ctx);
        const s = frame.state, now = frame.now || 0, wind = (s.weather && s.weather.wind) || null;
        cloth.blow(now, wind);
        if (fall) fall.move(now, wind);
        if (!cross || frame.blind) return;
        // The same ground the turf's contact shade covers.
        let cx, cy;
        if (frame.focus && (frame.eyes !== undefined || frame.replay || frame.contactReplay)) [cx, cy] = frame.focus;
        else {
          eye.setFromMatrixPosition(camera.matrixWorld);
          camera.getWorldDirection(way);
          const l = Math.hypot(way.x, way.y), c = Math.min(Math.max((Math.max(0, eye.z) / Math.max(0.05, -way.z)) * l, 10 * l), 34);
          cx = eye.x + (l > 1e-3 ? (way.x / l) * c : 0); cy = eye.y + (l > 1e-3 ? (way.y / l) * c : c);
        }
        box.set(Math.round(cx - SPAN / 2), Math.round(cy - SPAN / 2), 1 / SPAN, 0);
        cross.draw(ctx.out.list, box.x, box.y);
      },
      dispose() { for (const o of owned) o.dispose(); if (first.dispose) first.dispose(); },
    };
  }
  return { hook, build };
}
