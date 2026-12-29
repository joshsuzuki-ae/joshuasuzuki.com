// CPU time per frame for all 22 players, in milliseconds.
//   HARNESS=<dir> node --no-warnings tools/cost.mjs [--n 20] [--out cost.json]
import fs from "node:fs";
import { setup } from "./load.mjs";
import { createDriver } from "../driver.js";
import { describeBuilds } from "../core.js";
import { loadContact } from "../bundled.js";

const T = await setup();
const t0 = performance.now(); describeBuilds(T.models, T.lib); const setupMs = performance.now() - t0;
const sum = (a) => {
  const s = Float64Array.from(a).sort(), r = (v) => +v.toFixed(3);
  return { mean: r(s.reduce((x, y) => x + y, 0) / s.length), p50: r(s[s.length >> 1]), p95: r(s[(s.length * 0.95) | 0]), p99: r(s[(s.length * 0.99) | 0]), max: r(s[s.length - 1]) };
};
const t1 = performance.now(), contact = await loadContact(), contactMs = performance.now() - t1;
const kinds = {
  // The game's own motion, which the layer runs underneath.
  driver: (s) => createDriver(T.clips, s.meta.theme),
  bridgeOnly: (s) => T.core(s, { locomotion: false }),
  full: (s) => T.core(s),
  fullInEyes: (s) => T.core(s),
  fullWithContact: (s) => T.core(s, { contact: contact() }),
};
const out = { snaps: T.snaps.length, setupMs: +setupMs.toFixed(1), contactSetupMs: +contactMs.toFixed(1) };
const acc = Object.fromEntries(Object.keys(kinds).map((k) => [k, { pre: [], live: [], dead: [], first: [], inside: [] }]));
function pass(s, k, keep) {
  const sim = T.sim(s), c = kinds[k](s), A = acc[k];
  let inner = 0;
  if (c.driver) { const u = c.driver.update; c.driver.update = (f) => { const a = performance.now(); const d = u(f); inner = performance.now() - a; return d; }; }
  for (let i = 0; i < s.frames; i++) {
    const st = sim.advance(), f = { state: st, now: (i + 1) / 60, cut: i === 0, eyes: k === "fullInEyes" ? st.qb.id : undefined };
    const a = performance.now(); c.update(f); const ms = performance.now() - a;
    if (!keep) continue;
    if (i === 0) { A.first.push(ms); continue; }
    A[st.phase === "presnap" ? "pre" : st.phase === "dead" ? "dead" : "live"].push(ms);
    if (st.phase !== "presnap" && st.phase !== "dead") A.inside.push(ms - inner);
  }
}
for (const k in kinds) { pass(T.snaps[0], k); pass(T.snaps[1] || T.snaps[0], k); }
for (const s of T.snaps) for (const k in kinds) pass(s, k, true);
for (const k in kinds) {
  const A = acc[k];
  out[k] = { presnap: sum(A.pre), live: sum(A.live), dead: sum(A.dead), firstFrame: sum(A.first), ...(k === "driver" ? {} : { liveBeyondDriver: sum(A.inside) }) };
}
console.log(JSON.stringify(out, null, 1));
if (T.flag("--out")) fs.writeFileSync(T.flag("--out"), JSON.stringify(out, null, 1));
