// Records the break hints of hint.js for every snap of a benchmark corpus,
// by running each snap's simulation again. The other tools read them from
// HINTS=<dir>, or from <harness>/hints when that folder exists.
//   HARNESS=<dir> node --no-warnings tools/hints.mjs [--out dir] [--repo dir]
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { here } from "./common.mjs";
import { loadHarness } from "./systems.mjs";
import { createBreakHint, routeBreak } from "../hint.js";

const H = await loadHarness();
const flag = (k, d) => { const i = process.argv.indexOf(k); return i < 0 ? d : process.argv[i + 1]; };
const out = path.resolve(flag("--out", path.join(H.dir, "hints"))), repo = path.resolve(flag("--repo", here("../../../../..")));
const { createSimReplay } = await import(pathToFileURL(path.join(H.dir, "baseline-driver.mjs")).href);
const sim = (f) => import(pathToFileURL(path.join(repo, "qb/js/sim", f)).href);
const engine = await sim("engine.js"), knobs = await sim("knobs.js");
fs.mkdirSync(out, { recursive: true });

const FIELDS = ["out", "turn", "ahead", "run"], hint = createBreakHint();
let worst = 0, count = 0;
for (const s of H.loadIndex().snaps) {
  const { snap, paths } = H.load(s.id, { joints: false }), R = createSimReplay(engine, knobs, snap);
  // Receivers only: the offense's first eleven rows. turn = 0 means no hint.
  const D = new Float32Array(s.frames * 11 * FIELDS.length);
  for (let f = 0; f < s.frames; f++) {
    const st = R.advance();
    for (let j = 0; j < 11; j++) {
      const p = st.byId[snap.players[j].id], k = (f * 22 + j) * 10;
      worst = Math.max(worst, Math.hypot(p.x - paths[k + 7], p.y - paths[k + 8]));
      const h = routeBreak(hint, p, st);
      if (h) { FIELDS.forEach((n, m) => (D[(f * 11 + j) * 4 + m] = h[n])); count++; }
    }
  }
  fs.writeFileSync(path.join(out, `${s.id}.f32`), new Uint8Array(D.buffer));
}
console.log(`${count} player-frames with a hint in ${out}; largest drift from the corpus ${worst.toFixed(4)} yd`);
if (worst > 0.05) console.warn("This simulation no longer follows the corpus. Pass --repo with the checkout it was recorded from.");
