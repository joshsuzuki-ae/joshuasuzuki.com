// Reads a BVH motion-capture file (the Carnegie Mellon database as converted
// by B. Hahne) into the 22 points the Gameday players are posed from, in the
// game's own space: yards, z up, for a player of the rig's standard size.
import fs from "node:fs";

// The order every clip stores its points in.
export const POINTS = ["pelvis", "chest", "neck", "head", "headTop", "headFront", "lHip", "lKnee", "lAnkle", "lToe", "rHip", "rKnee", "rAnkle", "rToe", "lShoulder", "lElbow", "lWrist", "lHand", "rShoulder", "rElbow", "rWrist", "rHand"];
const LEG = 0.47 + 0.47; // the rig's thigh plus shin, in yards (qb/js/gameday/rig.js)

export function parseBvh(file) {
  const tok = fs.readFileSync(file, "utf8").split(/\s+/).filter(Boolean);
  let i = 0;
  const joints = [];
  const stack = [];
  let channels = 0;
  while (tok[i] !== "MOTION") {
    const t = tok[i++];
    if (t === "ROOT" || t === "JOINT") {
      const j = { name: tok[i++], parent: stack.length ? stack[stack.length - 1] : -1, offset: [0, 0, 0], chan: [], at: 0, end: null };
      joints.push(j);
      stack.push(joints.length - 1);
    } else if (t === "End") {
      i++; // Site
      i++; // {
      i++; // OFFSET
      joints[stack[stack.length - 1]].end = [Number(tok[i++]), Number(tok[i++]), Number(tok[i++])];
      i++; // }
    } else if (t === "OFFSET") {
      joints[stack[stack.length - 1]].offset = [Number(tok[i++]), Number(tok[i++]), Number(tok[i++])];
    } else if (t === "CHANNELS") {
      const n = Number(tok[i++]);
      const j = joints[stack[stack.length - 1]];
      j.at = channels;
      for (let k = 0; k < n; k++) j.chan.push(tok[i++]);
      channels += n;
    } else if (t === "}") stack.pop();
  }
  i++; // MOTION
  i++; // Frames:
  const frames = Number(tok[i++]);
  i += 2; // Frame Time:
  const dt = Number(tok[i++]);
  const data = new Float64Array(frames * channels);
  for (let k = 0; k < data.length; k++) data[k] = Number(tok[i++]);
  return { joints, channels, frames, dt, data };
}

const mul = (a, b) => [
  a[0] * b[0] + a[1] * b[3] + a[2] * b[6], a[0] * b[1] + a[1] * b[4] + a[2] * b[7], a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
  a[3] * b[0] + a[4] * b[3] + a[5] * b[6], a[3] * b[1] + a[4] * b[4] + a[5] * b[7], a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
  a[6] * b[0] + a[7] * b[3] + a[8] * b[6], a[6] * b[1] + a[7] * b[4] + a[8] * b[7], a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
];
const apply = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
function rot(axis, deg) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  if (axis === "X") return [1, 0, 0, 0, c, -s, 0, s, c];
  if (axis === "Y") return [c, 0, s, 0, 1, 0, -s, 0, c];
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

// World position and rotation of every joint (and end site) on one frame, in
// the file's own space (y up, units as captured).
function pose(bvh, f) {
  const row = f * bvh.channels;
  const out = {};
  const R = [];
  const P = [];
  bvh.joints.forEach((j, n) => {
    let p = j.offset;
    let r = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    j.chan.forEach((c, k) => {
      const v = bvh.data[row + j.at + k];
      if (c.endsWith("position")) {
        if (c[0] === "X") p = [v, p[1], p[2]];
        else if (c[0] === "Y") p = [p[0], v, p[2]];
        else p = [p[0], p[1], v];
      } else r = mul(r, rot(c[0], v));
    });
    if (j.parent >= 0) {
      const q = apply(R[j.parent], p);
      P[n] = [P[j.parent][0] + q[0], P[j.parent][1] + q[1], P[j.parent][2] + q[2]];
      R[n] = mul(R[j.parent], r);
    } else {
      P[n] = p;
      R[n] = r;
    }
    out[j.name] = { p: P[n], r: R[n] };
    if (j.end) {
      const e = apply(R[n], j.end);
      out[`${j.name}.end`] = { p: [P[n][0] + e[0], P[n][1] + e[1], P[n][2] + e[2]], r: R[n] };
    }
  });
  return out;
}

// The file's space to the game's: x stays, the file's forward (z) becomes -y,
// up (y) becomes z. A turn, not a mirror, so left stays left.
const turn = (p) => [p[0], -p[2], p[1]];

// Every frame as the 22 points in the capture room (yards, z up), plus the
// way the hips face, in radians.
export function track(bvh) {
  const first = pose(bvh, 0);
  const d = (a, b) => Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]);
  const leg = d(first.LeftUpLeg, first.LeftLeg) + d(first.LeftLeg, first.LeftFoot);
  const s = LEG / leg;
  const frames = [];
  for (let f = 0; f < bvh.frames; f++) {
    const j = pose(bvh, f);
    const at = (name) => turn(j[name].p).map((v) => v * s);
    const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
    const head = lerp(at("Head"), at("Head.end"), 0.45);
    const fwd = turn(apply(j.Head.r, [0, 0, 1]));
    const pts = [
      at("Hips"), at("Neck"), at("Neck1"), head, at("Head.end"), [head[0] + fwd[0] * 0.1, head[1] + fwd[1] * 0.1, head[2] + fwd[2] * 0.1],
      at("LeftUpLeg"), at("LeftLeg"), at("LeftFoot"), at("LeftToeBase.end"),
      at("RightUpLeg"), at("RightLeg"), at("RightFoot"), at("RightToeBase.end"),
      at("LeftArm"), at("LeftForeArm"), at("LeftHand"), at("LeftHandIndex1.end"),
      at("RightArm"), at("RightForeArm"), at("RightHand"), at("RightHandIndex1.end"),
    ];
    // Facing: square to the line through the hips.
    const rx = pts[10][0] - pts[6][0];
    const ry = pts[10][1] - pts[6][1];
    frames.push({ pts, facing: Math.atan2(rx, -ry) });
  }
  return { frames, dt: bvh.dt };
}
