// Reduces triangles in a batch of meshes with meshoptimizer, keeping vertices in place.
// Usage: node simplify.mjs <job.json>. Expects meshoptimizer under $GFX_SRC/node_modules.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const from = createRequire(path.resolve(process.env.GFX_SRC || ".", "index.js"));
const { MeshoptSimplifier: S } = await import(pathToFileURL(from.resolve("meshoptimizer")).href);
await S.ready;
const read = (p, T) => { const b = fs.readFileSync(p); return new T(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
for (const m of JSON.parse(fs.readFileSync(process.argv[2], "utf8"))) {
  const pos = read(m.pos, Float32Array), idx = read(m.idx, Uint32Array);
  const target = Math.floor((idx.length / 3) * m.ratio) * 3;
  const [out] = S.simplifyWithAttributes(idx, pos, 3, read(m.attr, Float32Array), m.weights.length, m.weights,
    read(m.lock, Uint8Array), target, m.error, m.flags);
  fs.writeFileSync(m.out, new Uint8Array(out.buffer, out.byteOffset, out.byteLength));
}
