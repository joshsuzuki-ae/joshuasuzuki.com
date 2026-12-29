// Scores the cuts each system chooses against the turns the players go on to make.
//   HARNESS=<dir> node tools/cuts.mjs blend blend,route=0 [--n 60] [--out file.json]
//
// For every cut played, the turn made runs from 0.4 s before to 0.5 s after
// the hardest push of the path near it, the same span that finds sharp
// breaks. The choice is right when the clip bends the same way and into the
// same class (45, 90 or 135 degrees and beyond).
//   soft    cuts played where the path never accelerated at 11 yd/s² or more
//           over 0.3 s, or turned less than 30 degrees: a sweep, not a break
//   caught  share of sharp breaks (55 degrees or more at 13 yd/s² or more,
//           never below 2 yd/s) that got a cut
//   curves  showcase curves on which a cut was played
//   drop    how far the hips sank through the cut played
import fs from "node:fs";
import { loadHarness, loadSystem } from "./systems.mjs";
import { wrap } from "../math.js";

const H = await loadHarness();
const args = process.argv.slice(2), flag = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : args.splice(i, 2)[1]; };
const snaps = H.pick(+flag("--n", 60)), out = flag("--out", null), EV = H.events();
const DEG = 180 / Math.PI, CM = 91.44;
const classOf = (t) => { const d = (Math.abs(t) * DEG); return d < 67.5 ? 45 : d < 115 ? 90 : 135; };
const total = (t) => (Math.sign(t) || 1) * Math.min(Math.abs(t), Math.PI);

function track({ snap, paths: P }) {
  const N = snap.frames, ph = H.phaseFrames(snap);
  return snap.players.map((_, p) => {
    const v = new Float32Array(N), d = new Float64Array(N), acc = new Float32Array(N), ok = new Uint8Array(N), o = (f) => (f * 22 + p) * 10;
    let u = 0, prev = 0;
    for (let f = 0; f < N; f++) {
      const k = o(f); v[f] = Math.hypot(P[k + 2], P[k + 3]);
      if (v[f] > 0.8) { const a = Math.atan2(P[k + 3], P[k + 2]); if (f) u += wrap(a - prev); else u = a; prev = a; }
      d[f] = f && v[f] <= 0.8 ? d[f - 1] : u;
      ok[f] = (ph[f] === "live" || ph[f] === "air" || ph[f] === "yac") && !(P[k + 5] & (1 | 4 | 32 | 64)) && Math.abs(wrap(Math.atan2(P[k + 3], P[k + 2]) - P[k + 4])) < 1 ? 1 : 0;
    }
    for (let f = 9; f < N - 9; f++) acc[f] = (Math.hypot(P[o(f + 9) + 2] - P[o(f - 9) + 2], P[o(f + 9) + 3] - P[o(f - 9) + 3]) * 10) / 3;
    // Sharp breaks, found from the path alone.
    const breaks = [];
    for (let f = 40; f < N - 45; f++) {
      if (!ok[f - 24] || !ok[f + 30] || v[f - 20] < 4 || v[f + 30] < 3 || acc[f] < 13) continue;
      if (Math.abs(d[f + 30] - d[f - 24]) * DEG < 55) continue;
      let low = 99; for (let g = f - 15; g <= f + 25; g++) low = Math.min(low, v[g]);
      if (low < 2) continue; // stopped and set off again
      let peak = true; for (let g = f - 24; g <= f + 24; g++) if (acc[g] > acc[f] || (acc[g] === acc[f] && g < f)) { peak = false; break; }
      if (peak && (!breaks.length || f - breaks.at(-1) > 40)) breaks.push(f);
    }
    return { v, d, acc, ok, brk: breaks, p, ph };
  });
}

const blank = () => ({ cuts: 0, right: 0, wrongSide: 0, errSum: 0, soft: 0, guided: 0, breaks: 0, caught: 0, leadSum: 0, dropSum: 0, chosen: {} });
const corpus = snaps.map((s) => { const d = H.load(s.id, { joints: false }); d.T = track(d); return d; });

const res = {};
for (const spec of args) {
  const S = await loadSystem(spec), G = { all: blank(), offense: blank(), defense: blank() };
  for (const { snap, paths, T } of corpus) {
    const R = S.replay(snap, paths), N = snap.frames, shots = [], Z = T.map(() => new Float32Array(N)), hinted = T.map(() => new Uint8Array(N));
    for (let f = 0; f < N; f++) R.step(f).forEach((a, p) => {
      Z[p][f] = a.body.fk.gp[4];
      if (R.rows[p].inp.route && a.opt.route !== false) hinted[p][f] = 1;
      if (a.switches && a.state === "cut") shots.push({ f, p, yaw: a.sel.st.c.yaw, name: a.clip.replace(/~|_right|_left/, ""), guided: !!hinted[p][f] });
      a.switches = 0;
    });
    const groups = (p) => [G.all, p < 11 ? G.offense : G.defense];
    for (const c of shots) {
      const t = T[c.p], f = c.f;
      if (!["live", "air", "yac"].includes(t.ph[f]) || N - f < 30 || (paths[(f * 22 + c.p) * 10 + 5] & 4)) continue;
      let peak = 0, mid = f, hi = 0, lo = 9;
      for (let g = Math.max(0, f - 15); g <= Math.min(N - 1, f + 30); g++) if (t.acc[g] > peak) { peak = t.acc[g]; mid = g; }
      const made = total(t.d[Math.min(N - 1, mid + 30)] - t.d[Math.max(0, mid - 24)]);
      for (let g = Math.max(0, f - 40); g < Math.max(1, f - 15); g++) hi += Z[c.p][g] / 25;
      for (let g = Math.max(0, f - 10); g <= Math.min(N - 1, f + 30); g++) lo = Math.min(lo, Z[c.p][g]);
      for (const o of groups(c.p)) {
        o.cuts++; o.errSum += Math.abs(Math.abs(made) - Math.abs(c.yaw)) * DEG; o.guided += c.guided; o.dropSum += (hi - lo) * CM;
        o.chosen[c.name] = (o.chosen[c.name] || 0) + 1;
        if (peak < 11 || Math.abs(made) * DEG < 30) o.soft++;
        if (made * c.yaw < 0 && Math.abs(made) < 2.6) o.wrongSide++;
        else if (classOf(made) === classOf(c.yaw)) o.right++;
      }
    }
    for (const t of T) for (const f of t.brk) {
      const c = shots.find((s) => s.p === t.p && s.f > f - 36 && s.f < f + 24);
      for (const o of groups(t.p)) { o.breaks++; if (c) { o.caught++; o.leadSum += (c.f - f) / 60; } }
    }
  }
  const cover = (list) => list.filter((e) => {
    const { snap, paths } = H.load(e.snap, { joints: false }), R = S.replay(snap, paths, e.player);
    let hit = false;
    // The same window as tools/coverage.mjs.
    for (let i = 0; i <= e.end; i++) if (R.step(i)[0].state === "cut" && i >= e.at - 40 && i <= e.at + 30 && i >= e.start) hit = true;
    return hit;
  }).length;
  const name = spec.includes("==") ? S.label : spec, r = (res[name] = { showcaseCuts: cover(EV.cut), showcaseCurves: cover(EV.curve) });
  console.log(`${name}: showcase cuts ${r.showcaseCuts}/${EV.cut.length}, curves ${r.showcaseCurves}/${EV.curve.length}`);
  for (const [k, o] of Object.entries(G)) {
    const n = o.cuts || 1;
    const row = (r[k] = { cuts: o.cuts, guided: o.guided, rightPct: Math.round((100 * o.right) / n), wrongSide: o.wrongSide, meanErrDeg: +(o.errSum / n).toFixed(1), soft: o.soft,
      breaks: o.breaks, caughtPct: Math.round((100 * o.caught) / (o.breaks || 1)), startAfterPeakS: +(o.leadSum / (o.caught || 1)).toFixed(2), hipDropCm: +(o.dropSum / n).toFixed(1), chosen: o.chosen });
    if (o.cuts || o.breaks) { const { chosen, ...nums } = row; console.log(`  ${k.padEnd(10)}`, Object.entries(nums).map(([a, b]) => `${a} ${b}`).join("  "), JSON.stringify(chosen)); }
  }
}
if (out) fs.writeFileSync(out, JSON.stringify({ snaps: snaps.length, systems: res }, null, 1));
