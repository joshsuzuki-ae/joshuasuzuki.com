// Drop-in for qb/gfx/render/players.js: the same two functions, with every
// player, the one the camera sits in too, animated by this layer.
//
//   import { createPlayers, loadPlayers } from "../anim/players.js";
import { THREE } from "../render/shared.js";
import * as old from "../render/players.js";
import { numberColorsFor } from "../../js/gameday/looks.js";
import { paintNumber } from "../../js/gameday/field-paint.js";
import { loadClips } from "../../js/gameday/captured.js";
import { createBodies } from "../../js/gameday/bodies.js";
import { loadLibrary } from "./locomotion/library.js";
import { loadModels, createSquad, adoptSculpted } from "./body.js";
import { createCore, describeBuilds } from "./core.js";
import { createAnimBall, loadAnimBall } from "./ball.js";
import { createUnderHands } from "./under/hands.js";

export { adoptSculpted };

const asset = (n) => new URL(`../../js/gameday/assets/${n}`, import.meta.url).href;

// opts.models: see loadModels(). opts.kit(ctx) or opts.kit: see createSquad().
const noContact = (err) => { console.warn("[anim] contact failed and is off:", err); return null; };
// Loaded apart so that players still load if the contact files do not.
const bundledContact = () => import("./bundled.js").then((m) => m.loadContact()).catch(noContact);

// opts.data: { models, low?, kit? } already loaded. opts.contact: left out
// or true for the bundled contact; false or null for none; or another
// system for the contact slot, or a function returning one. The rest goes
// to createCore().
export async function loadPlayers(standIn, opts = {}) {
  if (standIn) return old.loadPlayers(true);
  loadAnimBall();
  const bundled = opts.contact === undefined || opts.contact === true;
  const [clips, lib, data, pairs] = await Promise.all([loadClips(asset("mocap.bin")), loadLibrary(), opts.data || loadModels(opts.models), bundled ? bundledContact() : null]);
  return { model: null, clips, anim: { lib, data, builds: describeBuilds(data.models, lib), opts, pairs } };
}

function plates(light, theme, aniso) {
  const cell = 256, across = 8, down = 4;
  const cv = document.createElement("canvas");
  cv.width = cell * across; cv.height = cell * down;
  const g = cv.getContext("2d", { willReadFrequently: true });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = aniso;
  const material = light.std({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.12, alphaTest: 0.4, alphaToCoverage: true, roughness: 0.62, polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -1.5 }, { player: true, tag: "plates" });
  const look = { O: numberColorsFor(theme.offense), D: numberColorsFor(theme.defense) };
  const taken = new Map();
  return {
    material, version: 1,
    cell(side, num) {
      const key = `${side}${num}`;
      let at = taken.get(key);
      if (at === undefined) {
        at = Math.min(taken.size, across * down - 1);
        taken.set(key, at);
        const L = look[side] || look.O;
        paintNumber(g, num, (at % across) * cell, Math.floor(at / across) * cell, cell, L.fill, L.outline || null, L.outlineWeight || 0.08);
        tex.needsUpdate = true;
      }
      return [(at % across) / across, 1 - (Math.floor(at / across) + 1) / down, 1 / across, 1 / down];
    },
  };
}

export function createPlayers(args) {
  const { light, theme, loaded, aniso = 8 } = args, A = loaded.anim;
  if (!A) return old.createPlayers(args);
  const { kit, contact, ...opts } = A.opts;
  const numbers = plates(light, theme, aniso);
  const shelf = kit || A.data.kit;
  const squad = createSquad({ light, theme, data: A.data, numbers, kit: typeof shelf === "function" ? shelf({ light, theme, data: A.data, numbers }) : shelf });
  let slot = null;
  try { const c = contact === undefined || contact === true ? A.pairs : contact; slot = (typeof c === "function" ? c() : c) || null; } catch (err) { noContact(err); }
  const core = createCore({ ...opts, clips: loaded.clips, theme, builds: A.builds, contact: slot });
  const ball = createAnimBall(THREE, { light, aniso, core });
  const under = A.data.pack && !shelf ? createUnderHands({ builds: A.builds, theme, core, opts }) : null;
  const gm = new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.3, side: THREE.DoubleSide, emissive: "#556070" });
  const ghosts = createBodies({ capacity: 11, ghost: true, shadows: false, materials: { body: new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: true }), helmet: gm, skin: gm, shoe: gm } });
  ghosts.group.traverse((o) => o.isInstancedMesh && o.setColorAt(0, new THREE.Color("#fff")));
  const group = new THREE.Group();
  group.add(squad.group, ball.group, ghosts.group);
  const fwd = new THREE.Vector3();
  let maxNear = 10, last = null, ms = 0;
  const wasNear = new Set();
  const lens = { x: 0, y: 0, z: 0, fwd: [0, 1, 0], fov: 60, aspect: 1 };

  function detail(list, frame, camera, pxH, scale) {
    const perYard = pxH / (2 * Math.tan((camera.fov * Math.PI) / 360));
    camera.getWorldDirection(fwd);
    for (const it of list) {
      const dx = it.x - camera.position.x, dy = it.y - camera.position.y, dz = 1 - camera.position.z, d = Math.max(0.5, Math.hypot(dx, dy, dz));
      it.tall = it.hideBody || (it.p.id !== frame.eyes && (dx * fwd.x + dy * fwd.y + dz * fwd.z) / d <= 0.22) ? 0 : (2 * scale * perYard) / d;
      if (it.p.id === frame.eyes) it.tall = 1e6;
    }
    const bar = frame.nearPx || 140;
    [...list].sort((a, b) => b.tall - a.tall).forEach((it, i) => (it.near = i < maxNear && it.tall > bar * (wasNear.has(it.p.id) ? 0.85 : 1)));
    wasNear.clear();
    for (const it of list) if (it.near) wasNear.add(it.p.id);
  }

  function drawBall(f, d, camera, pxH) {
    return ball.update(f, d, camera, pxH);
  }

  return {
    group, core, squad,
    get frame() { return last; },
    get ms() { return ms; },
    update(frame, camera, pxH) {
      const t0 = performance.now(), scale = frame.scale || 1;
      camera.getWorldDirection(fwd);
      lens.x = camera.position.x; lens.y = camera.position.y; lens.z = camera.position.z;
      fwd.toArray(lens.fwd); lens.fov = camera.fov; lens.aspect = camera.aspect;
      core.look(lens);
      const d = (last = core.update(frame));
      detail(d.list, frame, camera, pxH, scale);
      const shown = under ? under.draw(squad, core.drawn || frame, d, lens) : (squad.update(d.men), d);
      ghosts.update(d.ghostList, scale);
      const ballAt = drawBall(core.drawn || frame, shown, camera, pxH);
      ms = performance.now() - t0;
      return { info: d.info, ballAt, list: d.list, deadFor: d.ctx.deadFor };
    },
    setNear: (n) => { maxNear = n; ball.setNear(n); },
    near: () => squad.drawn.near,
  };
}
