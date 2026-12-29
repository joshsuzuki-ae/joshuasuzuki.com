// Generated takes kept beside the authored ones. Each plays in place of its
// authored counterpart for some of the players (`alt`), so that a team does
// not all move alike.
//   tools/generated.glb holds the three takes below, cut from motion-gen.glb
//   of branch cursor/motion-gen-4f04 at e942b067. To cut them again:
//   node tools/generated.mjs path/to/motion-gen.glb
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { here, readGlb } from "./common.mjs";
import { foldRoot, importShot, shotEntries } from "./clips.mjs";

export const GENERATED_FILE = here("./generated.glb");
// source clip -> { name, type, alt }
export const GENERATED = {
  gen_comeback_left: { name: "gen_comeback", type: "cut", alt: "cut135" },
  gen_start_receiver: { name: "gen_start_wr", type: "start", alt: "start_wr" },
  gen_start_ready: { name: "gen_start_ready", type: "start", alt: "start_ready" },
};

// `authored` is the list of library entries the takes stand in for.
export function generatedEntries(ctx, authored, file = GENERATED_FILE) {
  const { clips } = readGlb(file), out = [];
  for (const [key, g] of Object.entries(GENERATED)) {
    if (!clips[key]) throw new Error(`${file} has no clip ${key}`);
    const c = foldRoot(clips[key], ctx.rig);
    const k = importShot(ctx, c, { type: g.type });
    Object.assign(k, { full: true, from: g.type === "start" ? c.from : undefined });
    if (g.type === "cut") k.swing = c.turn;
    for (const e of shotEntries(g.name, k, g.type, c.source, { use: true })) {
      // Pair by the side turned to, or for a start by the foot that lands first.
      const same = (m) => (g.type === "cut" ? m.turn * e.meta.turn > 0 : (m.clock[0][1] - e.meta.clock[0][1]) % 2 === 0);
      e.meta.alt = authored.map((o) => o.meta).find((m) => m.name.replace("~", "") === g.alt && same(m)).name;
      out.push(e);
    }
  }
  return out;
}

// Copies only the named animations of an animation-only glb.
function extract(src, dst, names) {
  const b = fs.readFileSync(src), jl = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + jl).toString()), bin = b.subarray(28 + jl);
  const out = { asset: j.asset, scene: j.scene, scenes: j.scenes, nodes: j.nodes, accessors: [], bufferViews: [], buffers: [], animations: [] }, parts = [], seen = new Map();
  let size = 0;
  const take = (i) => {
    if (seen.has(i)) return seen.get(i);
    const a = j.accessors[i], v = j.bufferViews[a.bufferView], at = v.byteOffset || 0;
    parts.push(bin.subarray(at, at + v.byteLength), Buffer.alloc((4 - (v.byteLength % 4)) % 4));
    out.bufferViews.push({ ...v, buffer: 0, byteOffset: size }); size += Math.ceil(v.byteLength / 4) * 4;
    out.accessors.push({ ...a, bufferView: out.bufferViews.length - 1 });
    seen.set(i, out.accessors.length - 1);
    return seen.get(i);
  };
  for (const a of j.animations) if (names.includes(a.name)) out.animations.push({ ...a, samplers: a.samplers.map((s) => ({ ...s, input: take(s.input), output: take(s.output) })) });
  out.buffers.push({ byteLength: size });
  let json = Buffer.from(JSON.stringify(out)); json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)]);
  const chunk = (type, d) => { const h = Buffer.alloc(8); h.writeUInt32LE(d.length); h.writeUInt32LE(type, 4); return Buffer.concat([h, d]); };
  const body = Buffer.concat([chunk(0x4e4f534a, json), chunk(0x004e4942, Buffer.concat(parts))]), head = Buffer.alloc(12);
  head.write("glTF"); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + body.length, 8);
  fs.writeFileSync(dst, Buffer.concat([head, body]));
}
if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2]) extract(process.argv[2], GENERATED_FILE, Object.keys(GENERATED));
