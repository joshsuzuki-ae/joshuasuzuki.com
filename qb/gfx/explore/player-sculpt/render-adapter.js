// Puts sculpted players into the renderer prototype's characters.js (apply
// characters.patch). That file keeps choosing placement, clips, team colors
// and numbers; this one loads the models and builds each player's mesh.
//
// Which models: configureSculpted({ models, clips, ... }), the same object
// in globalThis.sculptedPlayers, or `?sculpted=<folder>` on the page URL
// (a folder holding receiver.glb and lineman.glb, optionally quarterback.glb).
// With none of them the prototype keeps its own players.
import * as THREE from "../../../js/gameday/vendor/three.module.min.js";
import { loadSculpted, loadClips, createSculptedMaterial, BUILD_SCALE, WORLD_LOOK, WORLD_SKIN_GAIN } from "./sculpted-players.js";

let config = null;
// { models: { receiver, lineman?, quarterback? }, clips?, look?, gain?, skinGain?, lod? }
// Each model is anything loadSculpted() takes.
export function configureSculpted(c) { config = c; }

function wanted() {
  const c = config || globalThis.sculptedPlayers;
  if (c) return c;
  const q = typeof location === "undefined" ? null : new URLSearchParams(location.search);
  const dir = q && q.get("sculpted");
  if (!dir) return null;
  const base = new URL(dir.endsWith("/") ? dir : `${dir}/`, location.href).href;
  return { models: { receiver: `${base}receiver.glb`, lineman: `${base}lineman.glb`, quarterback: `${base}quarterback.glb` }, optional: ["lineman", "quarterback"] };
}

// Returns data for createCharacters(), or null to leave the prototype alone.
export async function loadSculptedCharacters(defaultClips) {
  const c = wanted();
  if (!c || !c.models) return null;
  const names = Object.keys(c.models).filter((k) => c.models[k]);
  const [clips, ...got] = await Promise.all([
    loadClips(c.clips ? [defaultClips, c.clips] : defaultClips),
    ...names.map((k) => loadSculpted(c.models[k], { maxAtlas: c.maxAtlas || 4096, anisotropy: c.anisotropy || 8, build: k }).catch((e) => { if ((c.optional || []).includes(k)) return null; throw e; })),
  ]);
  const first = got.find(Boolean);
  if (!first) throw new Error("sculpted players: no models");
  const have = Object.fromEntries(names.map((k, i) => [k, got[i]]).filter(([, a]) => a));
  const rig = have.receiver || first, models = {}, assets = {}, scales = {};
  for (const k of Object.keys(BUILD_SCALE)) {
    const a = have[k] || (k === "quarterback" && have.receiver) || rig;
    if (!a.rigged || a.bones.length !== rig.bones.length || a.bones.some((b, i) => b.name !== rig.bones[i].name)) throw new Error(`sculpted players: ${k} needs the same skeleton as the other models`);
    assets[k] = a;
    scales[k] = have[k] && a.hasScale ? a.scale : BUILD_SCALE[k];
    models[k] = { bones: rig.bones, inverse: Float32Array.from(rig.inverse.flatMap((m) => m.elements)), prims: [],
      // Splay belongs to the mesh, so a borrowed model keeps it.
      extras: { ...(have[k] ? a.extras : {}), splay: a.splay } };
  }
  return { clips, models, sculpted: { assets, scales, config: c } };
}

export function createSculptedKit({ light, data, numbers, shadowLayer = 1 }) {
  const { assets, scales, config } = data.sculpted;
  const look = { ...WORLD_LOOK, gain: config.gain ?? WORLD_LOOK.gain, ...(config.look || {}) };
  const caster = new THREE.MeshBasicMaterial();
  return {
    scale: (name) => scales[name],
    // Fills me.lods with the same mesh shape characters.js drives.
    dress(me, { name, tilt, skeleton, colors, dress, number }) {
      const a = assets[name];
      // The prototype paints gloves in the color dressOf() picked for this player.
      const kit = { ...colors, gloves: dress.gloveR || dress.skin };
      const m = createSculptedMaterial(a, { std: light.std, kit, skin: dress.skin, skinGain: config.skinGain ?? WORLD_SKIN_GAIN, look, number: { map: numbers.material.map, cell: number } });
      const add = (g, mat) => { const s = new THREE.SkinnedMesh(g, mat); s.bind(skeleton, new THREE.Matrix4()); s.boundingSphere = a.bound.clone(); tilt.add(s); return s; };
      a.geometries.forEach((_, l) => {
        const g = a.geometries[config.lod ?? l];
        if (!g.index.count) return;
        const s = add(g, m.material); s.receiveShadow = true; s.name = "sculpted player"; s.userData.lod = config.lod ?? l; me.lods[l].push(s);
      });
      const sh = add(a.geometries[2].index.count ? a.geometries[2] : a.geometries[0], caster);
      sh.layers.set(shadowLayer); sh.castShadow = true;
    },
  };
}
