// Reads CMU (cgspeed) and ACCAD BVH files into world-space joints at 60 Hz.
import fs from "node:fs";

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mulv = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a) => mulv(a, 1 / (len(a) || 1));
export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function parse(file) {
  const tok = fs.readFileSync(file, "utf8").split(/\s+/).filter(Boolean);
  let i = 0, ch = 0;
  const J = [], st = [];
  while (tok[i] !== "MOTION") {
    const t = tok[i++];
    if (t === "ROOT" || t === "JOINT") { J.push({ name: tok[i++], parent: st.length ? st.at(-1) : -1, off: [0, 0, 0], ch: [], at: ch, end: null }); st.push(J.length - 1); }
    else if (t === "End") { i += 3; J[st.at(-1)].end = [+tok[i++], +tok[i++], +tok[i++]]; i++; }
    else if (t === "OFFSET") J[st.at(-1)].off = [+tok[i++], +tok[i++], +tok[i++]];
    else if (t === "CHANNELS") { const n = +tok[i++], j = J[st.at(-1)]; j.at = ch; for (let k = 0; k < n; k++) j.ch.push(tok[i++]); ch += n; }
    else if (t === "}") st.pop();
  }
  const frames = +tok[i + 2], dt = +tok[i + 5];
  i += 6;
  const data = new Float64Array(frames * ch);
  for (let k = 0; k < data.length; k++) data[k] = +tok[i + k];
  return { J, ch, frames, dt, data };
}
const mm = (a, b) => { const o = new Array(9); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]; return o; };
export const mv = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
export const tv = (m, v) => [m[0] * v[0] + m[3] * v[1] + m[6] * v[2], m[1] * v[0] + m[4] * v[1] + m[7] * v[2], m[2] * v[0] + m[5] * v[1] + m[8] * v[2]];
function ax(a, d) {
  const r = (d * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return a === "X" ? [1, 0, 0, 0, c, -s, 0, s, c] : a === "Y" ? [c, 0, s, 0, 1, 0, -s, 0, c] : [c, -s, 0, s, c, 0, 0, 0, 1];
}

// legLen: target thigh + shin in yards.
export function readBvh(file, legLen) {
  const b = parse(file);
  const id = Object.fromEntries(b.J.map((j, i) => [j.name, i]));
  const cmu = id.LowerBack !== undefined;
  const L = (len(b.J[id.LeftLeg].off) + len(b.J[id.LeftFoot].off) + len(b.J[id.RightLeg].off) + len(b.J[id.RightFoot].off)) / 2;
  const s = legLen / L;
  const srcFps = 1 / b.dt, first = cmu ? 2 : 0;
  const raw = [];
  const pose = (f) => {
    const P = [], R = [];
    b.J.forEach((j, n) => {
      let p = [...j.off], r = [1, 0, 0, 0, 1, 0, 0, 0, 1];
      j.ch.forEach((c, k) => { const v = b.data[f * b.ch + j.at + k]; if (c[1] === "p") p["XYZ".indexOf(c[0])] = v; else r = mm(r, ax(c[0], v)); });
      if (j.parent < 0) { P[n] = mulv(p, s); R[n] = r; } else { P[n] = add(P[j.parent], mulv(mv(R[j.parent], p), s)); R[n] = mm(R[j.parent], r); }
    });
    return { P, R };
  };
  // Source samples as a flat list of points; directions are kept as points too.
  const keys = ["lh", "lk", "la", "lt", "rh", "rk", "ra", "rt", "ls", "le", "lw", "rs", "re", "rw", "neck", "head", "hipUp", "hipFw", "chUp", "chFw", "hdUp", "hdFw", "spUp", "lfU", "rfU"];
  const chest = id.Spine1, hips = id.Hips, head = id.Head;
  for (let f = first; f < b.frames; f++) {
    const { P, R } = pose(f);
    const g = (n) => P[id[n]];
    const o = [g("LeftUpLeg"), g("LeftLeg"), g("LeftFoot"), g("LeftToeBase"), g("RightUpLeg"), g("RightLeg"), g("RightFoot"), g("RightToeBase"),
      g("LeftArm"), g("LeftForeArm"), g("LeftHand"), g("RightArm"), g("RightForeArm"), g("RightHand"), g("Neck"), g("Head")];
    for (const n of [hips, chest, head]) o.push(mv(R[n], [0, 1, 0]), mv(R[n], [0, 0, 1]));
    o.push(mv(R[id.Spine], [0, 1, 0]), mv(R[id.LeftFoot], [0, 1, 0]), mv(R[id.RightFoot], [0, 1, 0]));
    raw.push(o.flat());
  }
  // Resample to 60 Hz with Catmull-Rom (and prefilter 120 Hz).
  const N = keys.length * 3;
  let src = raw;
  if (srcFps > 90) src = raw.map((r, i) => r.map((v, k) => (raw[Math.max(0, i - 1)][k] + 2 * v + raw[Math.min(raw.length - 1, i + 1)][k]) / 4));
  const n = Math.floor(((src.length - 1) / srcFps) * 60) + 1;
  const out = [];
  const at = (i) => src[Math.min(src.length - 1, Math.max(0, i))];
  for (let i = 0; i < n; i++) {
    const x = (i / 60) * srcFps, k = Math.min(Math.floor(x + 1e-6), src.length - 1), t = Math.max(0, x - k);
    const a = at(k - 1), c = at(k), d = at(k + 1), e = at(k + 2), row = {};
    keys.forEach((key, q) => {
      row[key] = [0, 1, 2].map((m) => {
        const j = q * 3 + m, p0 = a[j], p1 = c[j], p2 = d[j], p3 = e[j];
        return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);
      });
    });
    out.push(row);
  }
  return { frames: out, cmu, scale: s };
}
