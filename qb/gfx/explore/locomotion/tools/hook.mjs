// Rewires a checkout of the render prototype so its characters.js takes
// locomotion from this runtime and keeps its own materials, throws, catches
// and falls. Copy this folder to qb/gfx/explore/locomotion first.
//   node tools/hook.mjs <checkout>/qb/gfx/render/characters.js
import fs from "node:fs";

const file = process.argv[2];
let s = fs.readFileSync(file, "utf8");
const swap = (a, b) => { if (!s.includes(a)) throw new Error("characters.js changed near: " + a); s = s.replace(a, b); };

swap('import { readGlb } from "./gltf.js";', `import { readGlb } from "./gltf.js";
import { loadLibrary } from "../explore/locomotion/library.js";
import { createSquad } from "../explore/locomotion/squad.js";`);
swap("return { clips: anims.clips,", "return { motion: await loadLibrary(), clips: anims.clips,");
swap("  const group = new THREE.Group();", "  const group = new THREE.Group(), squad = createSquad(data.motion, { actions: false });");
swap("      me.root.position.set(it.x, it.y, 0);", `      const anim = squad.step(it, scale, { state: s, dt, cut: fresh, lead, holder, deadFor, releaseIn });
      me.root.position.set(it.x, it.y, 0);`);
swap("const name = choose(it, me, s, holding);", 'let name = choose(it, me, s, holding);\n      if (name !== "throw" && name !== "joints") { name = "loco"; me.face = anim.heading; me.root.rotation.z = me.face + Math.PI / 2; }');
swap("      const c = clips[name];\n      const out = me.cur;\n      if (c) {", `      const c = name === "loco" ? clips.ready : clips[name];
      const out = me.cur;
      if (name === "loco") {
        const q = anim.pose.q;
        out[0].identity();
        for (let i = 1; i < 27; i++) out[i].fromArray(q, i * 4);
        const gait = holding ? clips[s.phase === "live" && !s.qbRunner ? "jog_hold" : "run_carry"] : clips.ready;
        sample(gait, 0, out, me.curP, 1, socket);
        me.curP[id.pelvis].fromArray(anim.pose.p);
        reach(out, p, me, s, holding, lead);
      } else if (c) {`);
// Lift the catch overlay out so both paths share it.
const from = s.indexOf("        // Reaching for the ball with the upper body."), to = s.indexOf("      } else {\n        me.root.updateMatrixWorld(true);");
if (from < 0 || to < 0) throw new Error("characters.js changed near the catch overlay");
const body = s.slice(from, to);
s = s.slice(0, from) + "        reach(out, p, me, s, holding, lead);\n" + s.slice(to);
swap("  function choose(", `  function reach(out, p, me, s, holding, lead) {\n${body}  }
  const socket = rig.map((_, i) => i === id.socket_ball);
  function choose(`);
fs.writeFileSync(file, s);
