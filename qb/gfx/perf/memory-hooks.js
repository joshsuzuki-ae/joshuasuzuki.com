// What memory.js does over the life of a world.
import { FULL } from "../../js/gameday/weight.js";
import { asked, createPacker, markedIn } from "../textures/index.js";

const STORED = ["players", "assets", "crowd", "sideline"];

// Calls this module takes in a world's life (hooks.js lists them).
export function hooks(world, make = createPacker) {
  // Only First Person hands its world a weight of its own.
  const first = asked(!!world.weight && world.weight !== FULL);
  if (first === null) return {};
  let packer;
  try { packer = make(world.renderer, { gpu: world.gpu, first }); } catch (e) { console.warn("[gfx] textures stay uncompressed:", e); return {}; }
  if (!packer.on) return { loaded(b) { b.textures = packer.report; } };
  const held = (data) => (world.shared.get(data) || { textures: [] }).textures;
  packer.warm();
  // Each set of assets is compressed as it arrives.
  for (const k of STORED) world.store.get(k).then((d) => packer.pack(held(d))).catch(() => {});
  return {
    // The build goes on meanwhile and waits for `job.packing` only once
    // its programs are compiling, before textures go up (stalls.js).
    loaded(b, job) {
      b.textures = packer.report;
      job.packing = packer.pack(STORED.flatMap((k) => [...held(job.data[k])]));
    },
    // What one build paints for itself.
    part(name, b, job) {
      if (name === "stadium") job.packing = Promise.all([job.packing, packer.pack(markedIn(b.stadium.group), job.alive)]);
    },
    // In case nothing was compiled ahead.
    compiled(b, job) { return job.packing; },
    ready() { packer.rest(); },
    failed() { packer.rest(); },
    dispose() { packer.dispose(); },
  };
}
