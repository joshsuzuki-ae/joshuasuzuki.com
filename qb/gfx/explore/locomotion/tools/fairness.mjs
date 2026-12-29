// Checks whether the foot-slide comparison depends on how contact is decided,
// and measures the stride each system shows in play.
//   HARNESS=<dir> node tools/fairness.mjs base blend [--n 20] [--out file.json]
import fs from "node:fs";
import { loadHarness, loadSystem } from "./systems.mjs";
import { published } from "./kinematics.mjs";

const H = await loadHarness();
const args = process.argv.slice(2), flag = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : args.splice(i, 2)[1]; };
const snaps = H.pick(+flag("--n", 20)), out = flag("--out", null);
const CM = 91.44, DEG = 180 / Math.PI, D = 22 * 57, FPS = 60, BANDS = ["lt1", "1to3", "3to6", "gt6"];
const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);

// The same mask metrics.mjs uses.
function maskOf(snap, P, p) {
  const ph = H.phaseFrames(snap), ok = new Uint8Array(snap.frames);
  let until = -1;
  for (let f = 0; f < snap.frames; f++) {
    const fl = P[(f * 22 + p) * 10 + 5];
    if (fl & 64) until = f + 10;
    ok[f] = (ph[f] === "live" || ph[f] === "air" || ph[f] === "yac") && !(fl & 4) && f > until ? 1 : 0;
  }
  return ok;
}

const runs = await Promise.all(args.map(async (s) => ({ S: await loadSystem(s), data: [] })));
const corpus = snaps.map((s) => { const d = H.load(s.id); d.ok = d.snap.players.map((_, p) => maskOf(s, d.paths, p)); return d; });
for (const r of runs) for (const d of corpus) r.data.push(r.S.record(d));

// Hands metrics.mjs a lifted and a grounded stand-in for each foot, so any
// contact definition is scored with the same speed bands and trimming.
function rescored(r, define) {
  const m = H.metrics({ fps: FPS });
  m.setFloor("x", { ankle: 0, toe: 0 });
  corpus.forEach((d, i) => {
    const { J, K } = r.data[i], N = d.snap.frames, O = new Float32Array(J);
    for (let p = 0; p < 22; p++) for (let s = 0; s < 2; s++) {
      const o = p * 57 + (7 + s * 4) * 3, k = K[p], F = r.S.floor;
      const ca = new Float32Array(N), ct = new Float32Array(N), clr = new Float32Array(N);
      for (let f = 0; f < N; f++) { const b = f * D + o; ca[f] = (J[b + 2] / k - F.ankle) * CM; ct[f] = (J[b + 5] / k - F.toe) * CM; clr[f] = Math.min(ca[f], ct[f]); }
      const c = define({ d, J, p, s, o, N, clr, ca, ct });
      for (let f = 0; f < N; f++) {
        const b = f * D + o;
        if (c.only) { const q = c.only(f), t = 3 - q; O[b + t] = O[b + q]; O[b + t + 1] = O[b + q + 1]; }
        O[b + 2] = O[b + 5] = c.on[f] ? 0 : k;
      }
    }
    m.addSnap(d.snap, d.paths, O, K);
  });
  return m.report();
}
function scored(r, cfg, floor) {
  const m = H.metrics({ fps: FPS, ...cfg });
  if (floor) m.setFloor("x", floor);
  corpus.forEach((d, i) => m.addSnap(d.snap, d.paths, r.data[i].J, r.data[i].K));
  return m.report();
}

// Each foot spends the same share of every moving span "down": its lowest frames.
const quota = (clr0, ok, share) => {
  const on = new Uint8Array(clr0.length), W = 30;
  // Blurring ranks the middle of a flat stretch lowest.
  const clr = clr0.map((_, f) => { let s = 0, n = 0; for (let g = Math.max(0, f - 6); g <= Math.min(clr0.length - 1, f + 6); g++) { s += clr0[g]; n++; } return s / n; });
  for (let f = 0; f < clr.length; f++) {
    if (!ok[f]) continue;
    let below = 0, n = 0;
    for (let g = Math.max(0, f - W); g < Math.min(clr.length, f + W); g++) { n++; if (clr[g] < clr[f]) below++; }
    on[f] = below < share * n ? 1 : 0;
  }
  return on;
};
// No heights at all: a foot is in stance while it travels backward past the body.
const backward = ({ d, J, p, o, N }) => {
  const on = new Uint8Array(N);
  for (let f = 1; f < N; f++) {
    const a = (f * 22 + p) * 10, vx = d.paths[a + 2], vy = d.paths[a + 3], v = Math.hypot(vx, vy), b = f * D + o, r = f * D + p * 57 + 3;
    if (v < 1) continue;
    on[f] = ((J[b + 3] - J[b + 3 - D]) - (J[r] - J[r - D])) * vx + ((J[b + 4] - J[b + 4 - D]) - (J[r + 1] - J[r + 1 - D])) * vy < -0.5 * v * (v / FPS) ? 1 : 0;
  }
  return { on };
};

const rows = [
  ["as benchmarked", (r) => scored(r, {}, r.S.base ? null : r.S.floor)],
  ["floor inferred for all", (r) => scored(r, {}, null)],
  ["floor declared for all", (r) => scored(r, {}, r.S.floor)],
  ["contact within 1.5 cm", (r) => scored(r, { contactTol: 1.5 }, r.S.floor)],
  ["contact within 5 cm", (r) => scored(r, { contactTol: 5 }, r.S.floor)],
  ["contact within 8 cm", (r) => scored(r, { contactTol: 8 }, r.S.floor)],
  ["around each low point up to 15 cm", (r) => { const x = scored(r, { dipMax: 15 }, r.S.floor); for (const g of [x.overall, ...Object.values(x.bySpeed)]) Object.assign(g.slide, g.slide.dip, { core: g.slide.dip, groundedShare: NaN }); return x; }],
  ["the touching joint alone", (r) => rescored(r, ({ clr, ca, ct }) => ({ on: clr.map((c) => c <= 3), only: (f) => (ct[f] <= 3 ? 3 : 0) }))],
  ["lowest 20% of each foot's motion", (r) => rescored(r, ({ d, p, clr }) => ({ on: quota(clr, d.ok[p], 0.2) }))],
  ["lowest 30% of each foot's motion", (r) => rescored(r, ({ d, p, clr }) => ({ on: quota(clr, d.ok[p], 0.3) }))],
  ["foot moving back past the body", (r) => rescored(r, backward)],
];

const brief = (x) => ({ mean: x.slide.meanCmS, p50: x.slide.p50CmS, core: x.slide.core.meanCmS, perSec: x.slide.cmPerPlayerSec, grounded: x.slide.groundedShare });
const report = { snaps: snaps.length, slide: {}, stride: {} };
const col = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : "-").padStart(8);
console.log("slide cm/s (mean, total per player-second, grounded %)\n" + "".padEnd(36) + runs.map((r) => r.S.label.slice(-22).padStart(24)).join(""));
const line = (name, list) => {
  report.slide[name] = Object.fromEntries(runs.map((r, i) => [r.S.label, { ...brief(list[i].overall), bySpeed: Object.fromEntries(BANDS.map((b) => [b, brief(list[i].bySpeed[b])])), pick: list[i].pick }]));
  console.log(name.padEnd(36) + list.map((x) => col(x.overall.slide.meanCmS) + col(x.overall.slide.cmPerPlayerSec) + col(x.overall.slide.groundedShare * 100, 0)).join(""));
};
for (const [name, fn] of rows) line(name, runs.map(fn));
// The most flattering floor shift and tolerance that keeps a foot down nearly as often.
const best = runs.map((r) => {
  const keep = scored(r, {}, r.S.floor).overall.slide.groundedShare * 0.9;
  return [-1, 0, 1, 2].flatMap((s) => [1.5, 2, 3, 4].map((t) => ({ ...scored(r, { contactTol: t }, { ankle: r.S.floor.ankle + s / CM, toe: r.S.floor.toe + s / CM }), pick: `floor ${s >= 0 ? "+" : ""}${s} cm, within ${t} cm` })))
    .filter((x) => x.overall.slide.groundedShare >= keep).sort((a, b) => a.overall.slide.meanCmS - b.overall.slide.meanCmS)[0];
});
line("kindest floor and tolerance", best);
console.log("    chosen:", best.map((x) => x.pick).join("; "));
for (const b of BANDS) {
  console.log(`  ${b}`);
  for (const name of ["as benchmarked", "contact within 8 cm", "around each low point up to 15 cm", "lowest 20% of each foot's motion", "foot moving back past the body"])
    console.log(("    " + name).padEnd(36) + runs.map((r) => { const x = report.slide[name][r.S.label].bySpeed[b]; return col(x.mean) + col(x.perSec) + col(x.grounded * 100, 0); }).join(""));
}

// ---- Stride in play, from the joints alone. One-second windows of forward,
// nearly straight running. Excludes linemen and players with the ball.
function stride(r, lo, hi) {
  const acc = {}, add = (k, v) => (acc[k] ||= []).push(v);
  corpus.forEach(({ snap, paths: P, ok }, i) => {
    const { J, K } = r.data[i];
    for (let p = 0; p < 22; p++) {
      if (/OL|DL|EDGE/.test(snap.players[p].pos)) continue;
      for (let f0 = 0; f0 + 60 <= snap.frames; f0 += 30) {
        let sp = 0, good = true;
        const at = (f) => (f * 22 + p) * 10, dir = (f) => Math.atan2(P[at(f) + 3], P[at(f) + 2]);
        for (let f = f0; f < f0 + 60 && good; f++) { const a = at(f), v = Math.hypot(P[a + 2], P[a + 3]); sp += v / 60; good = ok[p][f] && !(P[a + 5] & 35) && v > lo - 0.7 && Math.abs(Math.atan2(Math.sin(dir(f) - P[a + 4]), Math.cos(dir(f) - P[a + 4]))) < 0.5; }
        if (!good || sp < lo || sp >= hi || Math.abs(Math.atan2(Math.sin(dir(f0 + 59) - dir(f0)), Math.cos(dir(f0 + 59) - dir(f0)))) > 0.4) continue;
        const k = K[p], F = r.S.floor;
        const th = [[], []], kn = [[], []], down = [[], []], z = [], tr = [];
        let air = 0, steps = 0;
        for (let f = f0; f < f0 + 60; f++) {
          const b = f * D + p * 57, dx = Math.cos(dir(f)), dy = Math.sin(dir(f)), j = (n) => b + n * 3;
          const fw = (a, c) => (J[j(c)] - J[j(a)]) * dx + (J[j(c) + 1] - J[j(a) + 1]) * dy;
          for (let s = 0; s < 2; s++) {
            const h = 5 + s * 4, A = j(h), B = j(h + 1), C = j(h + 2);
            const u = [0, 1, 2].map((m) => J[B + m] - J[A + m]), w = [0, 1, 2].map((m) => J[C + m] - J[B + m]);
            kn[s].push(Math.acos(Math.min(1, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / Math.hypot(...u) / Math.hypot(...w))) * DEG);
            th[s].push(Math.atan2(fw(h, h + 1), J[A + 2] - J[B + 2]) * DEG);
            down[s].push(Math.min(J[C + 2] / k - F.ankle, J[C + 5] / k - F.toe) * CM <= 3);
          }
          if (!down[0].at(-1) && !down[1].at(-1)) air++;
          z.push(J[b + 5] / k * CM); tr.push(Math.atan2(fw(1, 2), J[b + 8] - J[b + 5]) * DEG);
        }
        // One step per swing of the thigh, counted with hysteresis.
        for (let s = 0; s < 2; s++) { const mid = mean(th[s]); let fwd = th[s][0] > mid; for (const t of th[s]) { if (!fwd && t > mid + 10) { fwd = true; steps++; } else if (fwd && t < mid - 10) fwd = false; } }
        if (!steps) continue;
        z.sort((a, b) => a - b);
        add("speed", sp); add("cad", steps); add("contact", down.flat().filter(Boolean).length / FPS / steps); add("flight", air / FPS / steps); add("airShare", air / 60);
        add("thighPeak", mean(th.map((t) => Math.max(...t)))); add("thighMin", mean(th.map((t) => Math.min(...t)))); add("kneeMax", mean(kn.map((t) => Math.max(...t))));
        add("bobCm", z[57] - z[2]); add("trunk", mean(tr));
      }
    }
  });
  return { windows: acc.speed?.length || 0, ...Object.fromEntries(Object.entries(acc).map(([k, v]) => [k, mean(v)])) };
}
const keys = ["windows", "speed", "cad", "contact", "flight", "airShare", "thighPeak", "thighMin", "kneeMax", "bobCm", "trunk"];
for (const [lo, hi] of [[5, 7.5], [7.5, 11]]) {
  console.log(`\nstride in play, ${lo}-${hi} yd/s\n` + "".padEnd(24) + keys.map((k) => k.slice(0, 8).padStart(9)).join(""));
  const g = (report.stride[`${lo}-${hi}`] = {});
  for (const r of runs) g[r.S.label] = stride(r, lo, hi);
  const v = g[runs[0].S.label].speed;
  if (lo > 7 && v) { const q = published(v); g.published = { speed: v, cad: q.cad, contact: q.contact, flight: 1 / q.cad - q.contact, airShare: 1 - q.contact * q.cad, thighPeak: q.thighPeak, thighMin: -32, kneeMax: q.kneeMax, bobCm: q.bobCm, trunk: q.trunk }; }
  for (const [n, x] of Object.entries(g)) console.log(n.slice(-23).padEnd(24) + keys.map((k) => (x[k] === undefined ? "" : x[k].toFixed(k === "windows" ? 0 : Math.abs(x[k]) < 1 ? 3 : 1)).padStart(9)).join(""));
}
if (out) fs.writeFileSync(out, JSON.stringify(report, null, 1));
