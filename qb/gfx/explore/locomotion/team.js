// Drop-in players for the render prototype: the same exports and arguments
// as its characters.js. To keep that file's materials, numbers and falls,
// use squad.js there instead (see README.md).
import * as THREE from "../../../js/gameday/vendor/three.module.min.js";
import { loadLibrary } from "./library.js";
import { createBody, loadModel, applyPose, KITS } from "./character.js";
import { createSquad, buildFor, BUILD_SCALE } from "./squad.js";
import { B } from "./rig.js";

export async function loadCharacters() {
  const names = Object.keys(BUILD_SCALE);
  const [lib, ...models] = await Promise.all([loadLibrary(), ...names.map(loadModel)]);
  return { lib, models: Object.fromEntries(names.map((n, i) => [n, models[i]])) };
}

function kitFor(u) {
  if (!u) return null;
  return { jersey: u.jersey, trim: u.number || u.trim, trim2: u.outline || u.trim, pants: u.pants, pants_trim: u.jersey, pants_trim2: u.trim, belt: "#1b1c20",
    socks: u.socks, socks_low: u.socks, sleeves: u.socks, gloves: "#1b1c20", cleats: "#202226",
    helmet: u.helmet, helmet_stripe: u.stripe, helmet_stripe2: u.trim && u.trim !== u.stripe ? u.trim : u.stripe, facemask: u.mask };
}

// options: animator options, e.g. { mode: "match" }.
export function createCharacters({ light, theme, data, options = {} }) {
  const group = new THREE.Group(), squad = createSquad(data.lib, options), bodies = new Map();
  const info = new Map(), drawn = { near: 0 }, v = new THREE.Vector3(), q = new THREE.Quaternion();
  const kits = { O: kitFor(theme?.offense) || KITS.O, D: kitFor(theme?.defense) || KITS.D };
  const material = light ? (p) => light.std(p, { player: true, tag: "gear" }) : undefined;
  const at = (b, n, x = 0, y = 0, z = 0) => b.bones[B[n]].localToWorld(v.set(x, y, z)).toArray();

  function update(list, scale, args) {
    info.clear(); drawn.near = 0;
    for (const b of bodies.values()) b.root.visible = false;
    let full = 0;
    for (const it of list) {
      const p = it.p;
      let b = bodies.get(p.id);
      if (!b) {
        b = createBody(data.models[buildFor(p.pos)], { kit: kits[p.side], lod: 2, material, shadowLayer: light ? 1 : 0 });
        bodies.set(p.id, b); group.add(b.root);
      }
      applyPose(b, squad.step(it, scale, args));
      b.root.visible = true;
      if (it.near) drawn.near++;
      b.setLod(!it.near ? 2 : it.tall > 300 && full++ < 4 ? 0 : 1);
      b.root.updateMatrixWorld(true);
      const look = v.set(0, 0, 1).applyQuaternion(b.bones[B.head].getWorldQuaternion(q)).toArray();
      info.set(p.id, { head: at(b, "head", 0, 0.2, 0.02), eye: at(b, "head", 0, 0.05, 0.1), look, chest: at(b, "spine_03", 0, 0.2, 0),
        hands: [at(b, "hand_r"), at(b, "hand_l")], ball: at(b, "socket_ball"), kind: it.pose.kind });
    }
    return info;
  }
  return { group, update, drawn, squad };
}
