// Validates the built glTF files against the shared interface described in
// README.md, and prints each clip's facts. With --skeleton it prints the
// skeleton as JSON.
//   GFX_SRC=/some/dir node check.mjs [assets dir] [--skeleton]
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith("--")) || path.join(here, "../../qb/gfx/characters/assets");

function read(file) {
  const b = fs.readFileSync(file);
  const n = b.readUInt32LE(12);
  return { bytes: new Uint8Array(b), json: JSON.parse(b.subarray(20, 20 + n).toString()) };
}

function skeleton(j) {
  const parent = {};
  j.nodes.forEach((n, i) => (n.children || []).forEach((c) => (parent[c] = i)));
  const ids = j.skins ? j.skins[0].joints : j.nodes.map((_, i) => i);
  const world = {};
  return ids.map((i, index) => {
    const n = j.nodes[i];
    const p = ids.includes(parent[i]) ? parent[i] : -1;
    const local = n.translation || [0, 0, 0];
    world[i] = local.map((v, k) => v + (p < 0 ? 0 : world[p][k]));
    return { index, name: n.name, parent: p < 0 ? null : j.nodes[p].name, offset: local, rest: world[i].map((v) => +v.toFixed(6)) };
  });
}

const files = fs.readdirSync(dir).filter((f) => f.endsWith(".glb")).sort();
const glbs = Object.fromEntries(files.map((f) => [f, read(path.join(dir, f))]));
const bones = skeleton(glbs["animations.glb"].json);

if (args.includes("--skeleton")) {
  console.log(JSON.stringify({ units: "yards", up: "+Y", forward: "+Z", left: "+X", restRotation: [0, 0, 0, 1], bones }, null, 1));
  process.exit(0);
}

const require = createRequire(path.join(process.env.GFX_SRC || dir, "/"));
const validator = require("gltf-validator");
let bad = 0;
const fail = (f, m) => {
  bad++;
  console.error(`${f}: ${m}`);
};
for (const [f, { bytes, json }] of Object.entries(glbs)) {
  const { issues } = await validator.validateBytes(bytes, { maxIssues: 10 });
  if (issues.numErrors) fail(f, issues.messages.map((m) => `${m.code} ${m.pointer}`).join("; "));
  if (JSON.stringify(skeleton(json)) !== JSON.stringify(bones)) fail(f, "skeleton differs");
  const tris = (json.meshes?.[0].primitives || []).reduce((s, p) => s + json.accessors[p.indices].count / 3, 0);
  console.log(`${f}\t${(bytes.length / 1e6).toFixed(2)} MB${tris ? `\t${tris} triangles` : ""}`);
}
for (const a of glbs["animations.glb"].json.animations) console.log(`${a.name}\t${JSON.stringify(a.extras)}`);
process.exit(bad ? 1 : 0);
