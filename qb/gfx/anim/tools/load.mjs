// Node-side loading for the tools. HARNESS is the benchmark harness folder,
// which lives outside this repo, so its modules are imported when needed.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseClips } from "../../../js/gameday/captured.js";
import { parseGlb } from "../gltf.js";
import { parseLibrary } from "../locomotion/library.js";
import * as engine from "../../../js/sim/engine.js";
import * as knobs from "../../../js/sim/knobs.js";
import { createCore, describeBuilds } from "../core.js";

export const here = (f) => new URL(f, import.meta.url).pathname;
export const bytes = (f) => { const b = fs.readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
export const model = (f) => parseGlb(bytes(/[./]/.test(f) ? path.resolve(f) : here(`../../render/assets/characters/${f}.glb`)), false);
export const imp = (f) => import(pathToFileURL(path.resolve(f)).href);

export async function setup() {
  const H = path.resolve(process.env.HARNESS || ".");
  if (!fs.existsSync(path.join(H, "load.mjs"))) throw new Error("Set HARNESS to the locomotion benchmark harness folder");
  const load = await imp(path.join(H, "load.mjs")), drive = await imp(path.join(H, "baseline-driver.mjs")), metrics = await imp(path.join(H, "metrics.mjs"));
  const clips = parseClips(bytes(here("../../../js/gameday/assets/mocap.bin")));
  const lib = parseLibrary(bytes(here("../locomotion/assets/locomotion.bin")));
  const models = {};
  for (const n of ["quarterback", "receiver", "lineman"]) models[n] = await model(process.env.MODEL || n);
  const builds = describeBuilds(models, lib);
  const names = load.loadIndex().snaps;
  const args = process.argv.slice(2);
  const flag = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : args[i + 1]; };
  const n = +flag("--n", 12);
  return {
    ...load, ...drive, ...metrics, clips, lib, models, builds, all: names, flag,
    snaps: names.filter((_, i) => i % Math.max(1, Math.floor(names.length / n)) === 0).slice(0, n),
    sim: (s) => drive.createSimReplay(engine, knobs, s),
    core: (s, o = {}) => createCore({ clips, theme: s.meta.theme, builds, ...o }),
  };
}
