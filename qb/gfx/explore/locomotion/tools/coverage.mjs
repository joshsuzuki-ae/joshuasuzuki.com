// How often each system plays the matching move at the showcase moments.
//   HARNESS=<dir> node tools/coverage.mjs [blend] [match]
import fs from "node:fs";
import path from "node:path";
import { here } from "./common.mjs";
import { parseLibrary } from "../library.js";
import { createReplay } from "./replay.mjs";

const H = path.resolve(process.env.HARNESS || here("./harness"));
const { load } = await import(path.join(H, "load.mjs"));
const EV = JSON.parse(fs.readFileSync(path.join(H, "events.json"))).events;
const b = fs.readFileSync(here("../assets/locomotion.bin"));
const lib = parseLibrary(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
const WANT = { start: "start", cut: "cut", stop: "stop", backpedalTurn: "turn", shuffle: "shuffle" };
const modes = process.argv.slice(2);
for (const mode of modes.length ? modes : ["blend", "match"]) {
  console.log(mode);
  for (const [t, list] of Object.entries(EV)) {
    const hits = {};
    for (const e of list) {
      const { snap, paths } = load(e.snap, { joints: false }), R = createReplay(lib, snap, paths, { mode }, e.player), seen = new Set();
      for (let i = 0; i <= e.end; i++) { const a = R.step(i)[0]; if (i >= e.at - 40 && i <= e.at + 30 && i >= e.start) seen.add(a.state); }
      for (const s of seen) hits[s] = (hits[s] || 0) + 1;
    }
    const w = WANT[t];
    console.log(`  ${t.padEnd(14)} ${w ? `${hits[w] || 0}/${list.length}` : "  -  "}  `, JSON.stringify(hits));
  }
}
