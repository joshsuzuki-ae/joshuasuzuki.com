// How often each system plays the matching move at the showcase moments.
//   HARNESS=<dir> node tools/coverage.mjs [blend] [match,lib=swapped.bin]
import { loadHarness, loadSystem } from "./systems.mjs";

const { load, events } = await loadHarness(), EV = events();
const WANT = { start: "start", cut: "cut", stop: "stop", backpedalTurn: "turn", shuffle: "shuffle" };
const modes = process.argv.slice(2);
for (const mode of modes.length ? modes : ["blend", "match"]) {
  const S = await loadSystem(mode);
  console.log(mode.includes("==") ? S.label : mode);
  for (const [t, list] of Object.entries(EV)) {
    const hits = {};
    for (const e of list) {
      const { snap, paths } = load(e.snap, { joints: false }), R = S.replay(snap, paths, e.player), seen = new Set();
      for (let i = 0; i <= e.end; i++) { const a = R.step(i)[0]; if (i >= e.at - 40 && i <= e.at + 30 && i >= e.start) seen.add(a.state); }
      for (const s of seen) hits[s] = (hits[s] || 0) + 1;
    }
    const w = WANT[t];
    console.log(`  ${t.padEnd(14)} ${w ? `${hits[w] || 0}/${list.length}` : "  -  "}  `, JSON.stringify(hits));
  }
}
