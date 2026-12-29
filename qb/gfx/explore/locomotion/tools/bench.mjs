// Measures systems against the recorded baseline.
//   HARNESS=<dir with load.mjs, metrics.mjs, corpus/> node tools/bench.mjs 'base' 'blend' 'match' [--n 60] [--out file.json] [--full]
// A system is "mode,key=value,..." e.g. "blend,lock=0".
import fs from "node:fs";
import path from "node:path";
import { here } from "./common.mjs";
import { parseLibrary } from "../library.js";
import { createReplay } from "./replay.mjs";

const H = path.resolve(process.env.HARNESS || here("./harness"));
const { load, loadIndex, phaseFrames } = await import(path.join(H, "load.mjs"));
const { createMetrics } = await import(path.join(H, "metrics.mjs"));
const args = process.argv.slice(2), flag = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : args.splice(i, 2)[1]; };
const n = +flag("--n", 60), out = flag("--out", null), group = flag("--g", "overall");
const fi = args.indexOf("--full"), full = fi >= 0 && args.splice(fi, 1);
const b = fs.readFileSync(here("../assets/locomotion.bin"));
const all = loadIndex().snaps, snaps = all.filter((_, i) => i % Math.max(1, Math.floor(all.length / n)) === 0).slice(0, n);
const parseSys = (s) => { const [mode, ...kv] = s.split(","); const o = { mode }; for (const e of kv) { const [k, v] = e.split("="); if (k.startsWith("w.")) (o.weights ||= {})[k.slice(2)] = +v; else o[k] = v === "0" ? false : v === "1" ? true : isNaN(+v) ? v : +v; } return o; };
const pick = (r, g) => g.split(".").reduce((o, k) => o[k], r);
const report = {};
const f = (v, d = 1) => (v ?? NaN).toFixed(d).padStart(6);
console.log("system".padEnd(26), " slide  core   dip  gnd%  chJ   limJ  chPop l8Pop l12   hdgJ stride  hand  knee   cad   sw/s  ms    p99");
for (const sys of args) {
  const lib = parseLibrary(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), o = parseSys(sys), m = createMetrics({ fps: 60 });
  const times = [], states = {};
  let sw = 0, secs = 0;
  if (o.mode !== "base") m.setFloor(sys, { ankle: lib.rig.legs[0].ankleH, toe: lib.rig.legs[0].ballH });
  const run = (snap, P, J, timed) => {
    const R = createReplay(lib, snap, P, o), ph = phaseFrames(snap);
    for (let i = 0; i < snap.frames; i++) {
      R.fill(i);
      const t0 = performance.now(); R.run(); const dt = performance.now() - t0;
      const live = ph[i] === "live" || ph[i] === "air" || ph[i] === "yac";
      if (!J) continue;
      if (live && timed) times.push(dt);
      R.animators.forEach((a, j) => {
        a.joints(J, (i * 22 + j) * 57);
        if (live) { states[a.state] = (states[a.state] || 0) + 1; sw += a.switches; secs += 1 / 60; }
        a.switches = 0;
      });
    }
    return R.animators.map((a) => a.scale);
  };
  if (o.mode !== "base") run(snaps[0], load(snaps[0].id, { joints: false }).paths, null); // warm up
  for (const s of snaps) {
    const { paths, joints } = load(s.id, { joints: o.mode === "base" });
    if (o.mode === "base") m.addSnap(s, paths, joints, s.players.map((p) => p.k));
    else { const J = new Float32Array(s.frames * 22 * 57); const k = run(s, paths, J, true); if (!Number.isFinite(J.reduce((x, y) => x + y, 0))) throw new Error("NaN in " + s.id); m.addSnap(s, paths, J, k); }
  }
  const r = m.report();
  times.sort((x, y) => x - y);
  const cpu = times.length ? { mean: times.reduce((x, y) => x + y, 0) / times.length, median: times[times.length >> 1], p99: times[(times.length * 0.99) | 0], max: times.at(-1) } : null;
  for (const k in states) states[k] = +(states[k] / 60 / secs).toFixed(4);
  report[sys] = { ...(full ? r : { overall: r.overall, skill: r.skill, linemen: r.linemen, bySpeed: r.bySpeed }), cpuMs: cpu, switchesPerSec: secs ? sw / secs : null, states, dbFrames: lib.db?.n };
  const row = (name, g) => console.log(name.slice(0, 26).padEnd(26), f(g.slide.meanCmS), f(g.slide.core.meanCmS), f(g.slide.dip.meanCmS), f(g.slide.groundedShare * 100, 0), f(g.jerk.chest.rms, 2), f(g.jerk.limbs.rms, 2), f(g.pops.chestPerSec, 2), f(g.pops.limb8PerSec, 2), f(g.pops.limb12PerSec, 2), f(g.jerk.headingDeg.rms, 2), f(g.energy.strideRangeCm, 0), f(g.energy.handSwingCm, 0), f(g.energy.kneeLiftCm, 0), f(g.energy.cadenceStepsS), f(secs ? sw / secs : NaN, 2), f(cpu?.mean, 2), f(cpu?.p99, 2));
  for (const gg of group.includes(",") ? group.split(",") : [group]) row(group.includes(",") ? sys + ":" + gg.split(".").pop() : sys, pick(r, gg));
  if (secs) console.log("  ", JSON.stringify(states), lib.db ? `db=${lib.db.n}` : "");
}
if (out) fs.writeFileSync(out, JSON.stringify({ snaps: snaps.length, systems: report }, null, 1));
