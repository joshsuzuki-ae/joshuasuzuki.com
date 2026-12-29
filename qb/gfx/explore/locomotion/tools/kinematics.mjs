// Measures the kinematics of every forward cycle, start and cut in a baked
// library, beside the published values in KINEMATICS.md.
//   node tools/kinematics.mjs [lib.bin] [--json out.json]
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { here } from "./common.mjs";
import { parseLibrary, sample, channel, dutyOf, roleOf, sectorOf, clipSpeed } from "../library.js";
import { makePose, makeFK, forward } from "../rig.js";

const DEG = 180 / Math.PI, CM = 91.44;
// Published values, in yd/s. Cadence and contact follow the fitted lines of
// C20; peak thigh angle interpolates its group means.
export const published = (v) => {
  const m = v * 0.9144, T = [[6.94, 56], [8.23, 60], [9.5, 70]];
  const i = m > T[1][0] ? 1 : 0, u = Math.max(0, Math.min(1, (m - T[i][0]) / (T[i + 1][0] - T[i][0])));
  const cad = 0.3 * m + 1.78, contact = 0.23 - 0.013 * m;
  return { cad, stepM: 0.1 * m + 1.14, contact, flight: 1 / cad - contact, thighPeak: T[i][1] + (T[i + 1][1] - T[i][1]) * u, kneeMax: 135, kneeTd: 25, kneeMid: 45, kneeTo: 23, bobCm: 5.5, trunk: 9 };
};

function frame(lib, c, t) {
  const p = sample(lib, c, t, makePose()), g = forward(lib.rig, p, makeFK()).gp.slice();
  const at = (b) => [g[b * 3], g[b * 3 + 1], g[b * 3 + 2]];
  const legs = [12, 22].map((o) => {
    const h = at(o), k = at(o + 1), a = at(o + 2);
    return { h, k, a, b: at(o + 3), thigh: Math.atan2(k[2] - h[2], h[1] - k[1]) * DEG, knee: bend(h, k, a) };
  });
  const sh = at(8), el = at(9), wr = at(10), pel = at(1), nk = at(5), ch = [(g[24] + g[54]) / 2, (g[25] + g[55]) / 2, (g[26] + g[56]) / 2];
  const trunk = Math.atan2(ch[2] - pel[2], ch[1] - pel[1]) * DEG;
  const arm = Math.atan2(el[2] - sh[2], sh[1] - el[1]) * DEG + trunk; // relative to the trunk
  const hl = at(22), yaw = Math.atan2(hl[2] - g[38], g[36] - hl[0]) * DEG;
  return { t, legs, c: [p.c[0], p.c[1]], pel, nk, ch, trunk, arm, elbow: bend(sh, el, wr), hipYaw: yaw };
}
function bend(a, b, c) {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
  return Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v))))) * DEG;
}
const range = (x) => [Math.min(...x), Math.max(...x)];
const mean = (x) => x.reduce((a, b) => a + b, 0) / x.length;

export function measureCycle(lib, c) {
  const n = 120, a = c.win[0], d = c.win[1], at = (u) => frame(lib, c, ((a + u) % 1) * c.dur);
  const F = Array.from({ length: n }, (_, i) => at(i / n)), duty = dutyOf(c);
  const td = F[0], to = at(d), st = F.filter((_, i) => i / n <= d);
  const pk = F.reduce((x, y) => (y.legs[0].thigh > x.legs[0].thigh ? y : x));
  const [lo, hi] = range(F.map((f) => f.pel[1])), arms = range(F.map((f) => f.arm)), el = range(F.map((f) => f.elbow)), hy = range(F.map((f) => f.hipYaw));
  const ahead = (f) => ((f.legs[0].a[2] + f.legs[0].b[2]) / 2 - f.pel[2]) * CM;
  return {
    name: c.name, role: roleOf(c), speed: c.speed, cad: 2 / c.dur, stepM: (c.speed * c.dur) / 2 * 0.9144, contact: duty * c.dur, flight: Math.max(0, (0.5 - duty) * c.dur), duty,
    thighTd: td.legs[0].thigh, thighTo: to.legs[0].thigh, thighMin: Math.min(...F.map((f) => f.legs[0].thigh)), thighPeak: pk.legs[0].thigh,
    kneeTd: td.legs[0].knee, kneeMid: Math.max(...st.map((f) => f.legs[0].knee)), kneeTo: to.legs[0].knee, kneeMax: Math.max(...F.map((f) => f.legs[0].knee)), kneePeak: pk.legs[0].knee,
    tdCm: ahead(td), toCm: -ahead(to), bobCm: (hi - lo) * CM, trunk: mean(F.map((f) => f.trunk)), pelvisRot: hy[1] - hy[0], armBack: -arms[0], armFwd: arms[1], elbowMin: el[0], elbowMax: el[1],
  };
}

export function measureShot(lib, c) {
  const F = Array.from({ length: c.n }, (_, i) => frame(lib, c, i * c.dt)), steps = [];
  for (let s = 0; s < 2; s++) {
    let a = -1;
    for (let i = 1; i < F.length; i++) {
      if (F[i].c[s] > 0.5 && F[i - 1].c[s] <= 0.5) a = i;
      if (a >= 0 && F[i].c[s] <= 0.5) {
        const f = F[a], l = f.legs[s], tdYaw = channel(lib, c, f.t, 7) - channel(lib, c, 0, 7);
        steps.push({ s, t: f.t, contact: (i - a) * c.dt, v: clipSpeed(lib, c, f.t), trunk: f.trunk, kneeTd: l.knee, kneeMax: Math.max(...F.slice(a, i).map((q) => q.legs[s].knee)), kneeTo: F[i].legs[s].knee,
          sideCm: Math.abs(l.b[0] - f.pel[0]) * CM, aheadCm: (l.b[2] - f.pel[2]) * CM, turnTd: Math.abs(tdYaw) * DEG, lowCm: Math.min(...F.slice(a, i).map((q) => q.pel[1])) * CM,
          shin: Math.max(...F.slice(a, i).map((q) => Math.atan2(Math.abs(q.legs[s].k[0] - q.legs[s].a[0]), q.legs[s].k[1] - q.legs[s].a[1]) * DEG)) });
        a = -1;
      }
    }
  }
  steps.sort((x, y) => x.t - y.t);
  steps.forEach((s, i) => { if (steps[i + 1]) s.cad = 1 / (steps[i + 1].t - s.t); });
  return { name: c.name, type: c.type, mid: c.mid, startCm: F[0].pel[1] * CM, steps };
}

export function measureLibrary(lib) {
  return {
    cycles: lib.clips.filter((c) => c.loop && c.win && c.speed > 0 && sectorOf(c.dir) === 0 && !["kick", "off"].includes(roleOf(c))).map((c) => measureCycle(lib, c)),
    shots: lib.clips.filter((c) => c.use && !c.loop && !c.name.endsWith("~") && (c.type === "start" || c.type === "cut")).map((c) => measureShot(lib, c)),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), j = args.indexOf("--json"), out = j < 0 ? null : args.splice(j, 2)[1];
  const b = fs.readFileSync(args[0] || here("../assets/locomotion.bin")), r = measureLibrary(parseLibrary(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
  const cols = ["speed", "cad", "stepM", "contact", "flight", "thighTd", "thighTo", "thighMin", "thighPeak", "kneeTd", "kneeMid", "kneeTo", "kneeMax", "kneePeak", "tdCm", "toCm", "bobCm", "trunk", "pelvisRot", "armBack", "armFwd", "elbowMin", "elbowMax"];
  const fixed = { contact: 3, flight: 3, t: 2, speed: 2, cad: 2, stepM: 2, v: 1, bobCm: 1 };
  const show = (rows, cols, label) => {
    console.log("".padEnd(14) + cols.map((k) => k.slice(0, 7).padStart(8)).join(""));
    for (const m of rows) console.log(label(m).padEnd(14) + cols.map((k) => (m[k] === undefined ? "" : m[k].toFixed(fixed[k] ?? 0)).padStart(8)).join(""));
  };
  show(r.cycles.flatMap((m) => (m.speed > 7 && m.role === "gait" ? [m, { name: "  published", speed: m.speed, ...published(m.speed) }] : [m])), cols, (m) => m.name);
  for (const s of r.shots) show(s.steps, ["t", "v", "contact", "cad", "trunk", "kneeTd", "kneeMax", "kneeTo", "sideCm", "aheadCm", "turnTd", "shin", "lowCm"], (m) => `${s.name} ${m.s ? "R" : "L"}`);
  if (out) fs.writeFileSync(out, JSON.stringify(r, null, 1));
}
