// Loads the benchmark harness and the systems it compares.
// A system is "base" or "mode,key=value,...". Besides animator options:
//   lib=file.bin   play another baked library (see swap.mjs)
//   rt=folder      run another copy of the runtime, such as an older checkout
// "spec==Label" names the system in output.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { here } from "./common.mjs";

let hintDir = null;
const hintCache = new Map();
// Break hints recorded by tools/hints.mjs, when there are any.
export function hintsFor(id) {
  if (!hintDir) return null;
  if (!hintCache.has(id)) {
    const f = path.join(hintDir, `${id}.f32`), b = fs.existsSync(f) ? fs.readFileSync(f) : null;
    hintCache.set(id, b && new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
  }
  return hintCache.get(id);
}

export async function loadHarness() {
  const dir = path.resolve(process.env.HARNESS || here("./harness"));
  const mod = (f) => import(pathToFileURL(path.join(dir, f)).href);
  const h = await mod("load.mjs");
  hintDir = path.resolve(process.env.HINTS || path.join(dir, "hints"));
  return {
    ...h, dir,
    metrics: (await mod("metrics.mjs")).createMetrics,
    events: () => JSON.parse(fs.readFileSync(path.join(dir, "events.json"))).events,
    pick(n) { const all = h.loadIndex().snaps, every = Math.max(1, Math.floor(all.length / n)); return all.filter((_, i) => i % every === 0).slice(0, n); },
  };
}

export function readLibrary(file, parse) {
  const b = fs.readFileSync(file);
  return parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}

const LABEL = { base: "Current motion.js", blend: "Blend space", match: "Motion matching" };
// Resting ankle and toe height of the baseline rig (DIM.ankleZ in qb/js/gameday/rig.js).
export const BASE_FLOOR = { ankle: 0.085, toe: 0.035 };

export async function loadSystem(text) {
  const [spec, label] = text.split("=="), [mode, ...kv] = spec.split(","), opts = { mode };
  for (const e of kv) {
    const [k, v] = e.split("=");
    if (k.startsWith("w.")) (opts.weights ||= {})[k.slice(2)] = +v;
    else opts[k] = k === "lib" || k === "rt" || isNaN(+v) ? v : v === "0" ? false : v === "1" ? true : +v;
  }
  const S = { spec, label: label || LABEL[spec] || spec, opts, base: mode === "base" };
  if (S.base) return Object.assign(S, { floor: BASE_FLOOR, record: ({ snap, joints }) => ({ J: joints, K: snap.players.map((p) => p.k) }) });
  const root = path.resolve(opts.rt || here("..")), mod = (f) => import(pathToFileURL(path.join(root, f)).href);
  const { parseLibrary } = await mod("library.js"), { createReplay } = await mod("tools/replay.mjs");
  const lib = readLibrary(opts.lib || path.join(root, "assets/locomotion.bin"), parseLibrary), L = lib.rig.legs[0];
  delete opts.lib; delete opts.rt;
  return Object.assign(S, {
    lib, floor: { ankle: L.ankleH, toe: L.ballH },
    replay: (snap, paths, only) => createReplay(lib, snap, paths, opts, only, hintsFor(snap.id)),
    // Joints of every player over a snap, in the corpus layout.
    record({ snap, paths }) {
      const R = createReplay(lib, snap, paths, opts, null, hintsFor(snap.id)), J = new Float32Array(snap.frames * 22 * 57);
      for (let i = 0; i < snap.frames; i++) R.step(i).forEach((a, j) => a.joints(J, (i * 22 + j) * 57));
      return { J, K: R.animators.map((a) => a.scale) };
    },
  });
}
