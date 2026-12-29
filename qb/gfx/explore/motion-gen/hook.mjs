// Rewires a copy of the renderer prototype so characters.js plays generated
// clips. Copy this folder to <copy>/qb/gfx/explore/motion-gen first.
//   node hook.mjs <copy>/qb/gfx/render/characters.js [--all]
import fs from "node:fs";
import process from "node:process";

const [file, flag] = process.argv.slice(2);
const slots = flag === "--all" ? "ALL_SLOTS" : "SLOTS";
let s = fs.readFileSync(file, "utf8");
const swap = (a, b) => {
  if (!s.includes(a)) throw new Error("characters.js changed near: " + a);
  s = s.replace(a, b);
};
swap('import { readGlb } from "./gltf.js";', `import { readGlb } from "./gltf.js";\nimport { withGenerated, ${slots} } from "../explore/motion-gen/clips.js";`);
swap("return { clips: anims.clips,", `return { clips: await withGenerated(anims.clips, readGlb, ${slots}),`);
fs.writeFileSync(file, s);
