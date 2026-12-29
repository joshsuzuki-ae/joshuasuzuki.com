// node tools/eval.mjs [approach,approach|all] [scenarioFilter] [--json out] [--bench] [--rec file]
// With --rec only the recordings in that file are run.
import fs from "node:fs";
import { clips as load } from "./load.mjs";
import { run } from "../harness.js";
import { createContact } from "../index.js";
import { SCENARIOS, fromRecording } from "../scenarios.js";
import { APPROACHES, init } from "../approaches/index.js";

const args = process.argv.slice(2), ji = args.indexOf("--json"), jsonOut = ji >= 0 ? args.splice(ji, 2)[1] : null;
const ri = args.indexOf("--rec"), rec = ri >= 0 ? args.splice(ri, 2)[1] : null;
const bench = args.includes("--bench"); if (bench) args.splice(args.indexOf("--bench"), 1);
const names = args[0] && args[0] !== "all" ? args[0].split(",") : Object.keys(APPROACHES);
const filt = args[1] && args[1] !== "all" ? new RegExp(args[1]) : null;
const clips = await load();
await init();
const all = [...(rec ? [] : Object.values(SCENARIOS).map((f) => f())), ...fromRecording(JSON.parse(fs.readFileSync(rec || new URL("./recorded.json", import.meta.url))))].filter((s) => !filt || filt.test(s.name) || filt.test(s.kind));
const KEYS = ["coreMax", "coreDeep", "limbMax", "limbDeep", "heldCore", "heldLimb", "floor", "pops", "twist", "popMax", "jerk", "slide", "touch", "drift", "driftMax", "down", "downB", "msFirst", "ms", "msP95"];
const res = {};
const sig = (fr) => { let h = 0; for (let i = 0; i < fr.length; i += 7) for (const p of fr[i].poses) for (const v of p.p) h = (h * 31 + Math.round((v[0] + v[1] * 3 + v[2] * 7) * 1e6)) % 1e12; return h; };
for (const n of names) {
  res[n] = {};
  run(all[0], APPROACHES[n], clips);
  for (const sc of all) {
    const r = run(sc, APPROACHES[n], clips);
    r.stats.valid = r.frames.every((f) => f.poses.every((p) => p.p.every((v) => v.every(Number.isFinite))));
    if (jsonOut) r.stats.repeat = sig(r.frames) === sig(run(sc, APPROACHES[n], clips).frames);
    res[n][sc.name] = { kind: sc.kind, ...r.stats };
    if (!jsonOut) console.log(n, sc.name.padEnd(34), KEYS.map((k) => `${k}=${r.stats[k].toFixed(2)}`).join(" "), "|", r.stats.worst, "|", r.stats.popWorst);
  }
  const rows = Object.values(res[n]);
  console.log(`== ${n} valid ${rows.filter((s) => s.valid).length}/${rows.length}` + (jsonOut ? ` repeatable ${rows.filter((s) => s.repeat).length}/${rows.length}` : ""));
  for (const kind of ["block", "tackle", "sack"]) {
    const L = Object.values(res[n]).filter((s) => s.kind === kind);
    if (!L.length) continue;
    console.log(`== ${n} ${kind} (${L.length})`, KEYS.map((k) => `${k}=${(L.reduce((a, s) => a + s[k], 0) / L.length).toFixed(2)}`).join(" "), `worstCore=${Math.max(...L.map((s) => s.coreMax)).toFixed(1)} worstLimb=${Math.max(...L.map((s) => s.limbMax)).toFixed(1)}`);
  }
}
// Eleven pairs at once.
if (bench) for (const n of names) {
  const out = {};
  for (const scene of ["block", "tackle"]) {
    const scs = Array.from({ length: 11 }, (_, i) => SCENARIOS[scene]({ at: [i * 3, 0], seed: i + 1 }));
    const ms = [], make = [];
    for (let rep = 0; rep < 4; rep++) {
      const c0 = performance.now();
      const cs = scs.map((s) => createContact(APPROACHES[n], { kind: s.kind, builds: s.builds, seed: s.seed, clips, a: s.a[s.start], b: s.b[s.start] }));
      if (rep) make.push((performance.now() - c0) / 11);
      for (let i = scs[0].start; i < scs[0].start + 90; i++) { const t0 = performance.now(); cs.forEach((c, k) => c.step(scs[k].a[i], scs[k].b[i])); if (rep) ms.push(performance.now() - t0); }
      cs.forEach((c) => c.dispose());
    }
    ms.sort((a, b) => a - b); out[scene] = { median: +ms[135].toFixed(2), p95: +ms[256].toFixed(2), startPerPair: +Math.min(...make).toFixed(2) };
  }
  console.log(`== 11 pairs ${n}`, JSON.stringify(out));
  res[n]._eleven = out;
}

if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(res));
