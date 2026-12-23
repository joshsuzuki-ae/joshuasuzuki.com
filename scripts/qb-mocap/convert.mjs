// Builds the players' motion clips (qb/js/gameday/assets/mocap.bin) from
// Carnegie Mellon motion-capture files (BVH, see fetch-sources.sh):
//
//   node scripts/qb-mocap/convert.mjs <dir of .bvh files> <out .bin>
//
// Each clip is a run of frames at 30 a second; a frame is the 22 points of
// bvh.mjs in the player's own space (forward, right, up, in yards, for the
// rig's standard size). Loops are cut to one stride and closed; one-off
// moves (the throw, the catch) are placed on the moment that matters.
import fs from "node:fs";
import path from "node:path";
import { parseBvh, track, POINTS } from "./bvh.mjs";

const FPS = 30;
const [dir, out] = process.argv.slice(2);
if (!dir || !out) {
  console.error("usage: convert.mjs <bvh dir> <out.bin>");
  process.exit(1);
}

// A take, stood on the floor: the captures don't agree on where the floor
// is (some subjects' feet ride a hand above it), so each is lowered until
// the lower ankle's resting height is the rig's.
const ANKLE = 0.085;
const taken = new Map();
function load(name) {
  if (taken.has(name)) return taken.get(name);
  const tr = track(parseBvh(path.join(dir, `${name}.bvh`)));
  // (The first frame is a T pose added by the conversion, not the capture.)
  const lows = tr.frames.slice(1).map((f) => Math.min(f.pts[POINTS.indexOf("lAnkle")][2], f.pts[POINTS.indexOf("rAnkle")][2])).sort((a, b) => a - b);
  const lift = lows[Math.floor(lows.length * 0.1)] - ANKLE;
  for (const f of tr.frames) for (const p of f.pts) p[2] -= lift;
  tr.lift = lift;
  taken.set(name, tr);
  return tr;
}
const lerp3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

// The capture at time t (seconds), between its frames.
function at(tr, t) {
  const f = Math.max(0, Math.min(tr.frames.length - 1.001, t / tr.dt));
  const i = Math.floor(f);
  const k = f - i;
  const a = tr.frames[i];
  const b = tr.frames[i + 1];
  let d = b.facing - a.facing;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  return { pts: a.pts.map((p, n) => lerp3(p, b.pts[n], k)), facing: a.facing + d * k };
}

// Room points to the player's own space: origin on the turf at (ox, oy),
// facing `ang`.
function local(pts, ox, oy, ang) {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  return pts.map((p) => {
    const dx = p[0] - ox;
    const dy = p[1] - oy;
    return [dx * c + dy * s, dx * s - dy * c, p[2]];
  });
}

const dist = (A, B) => {
  let d = 0;
  for (let n = 0; n < A.length; n++) d += (A[n][0] - B[n][0]) ** 2 + (A[n][1] - B[n][1]) ** 2 + (A[n][2] - B[n][2]) ** 2;
  return d;
};
const meanAngle = (list) => Math.atan2(list.reduce((a, v) => a + Math.sin(v), 0), list.reduce((a, v) => a + Math.cos(v), 0));

// One stride of a steady gait starting near t0: the later moment within
// [minT, maxT] seconds whose pose (about its own pelvis) is closest to the
// start's. The stride is then closed by spreading what mismatch is left
// across it, so it repeats without a jump.
function loop(name, src, t0, minT, maxT) {
  const tr = load(src);
  const pose = (t) => {
    const a = at(tr, t);
    return local(a.pts, a.pts[0][0], a.pts[0][1], a.facing);
  };
  const start = pose(t0);
  let best = minT;
  let bd = Infinity;
  for (let T = minT; T <= maxT; T += tr.dt) {
    const d = dist(start, pose(t0 + T));
    if (d < bd) {
      bd = d;
      best = T;
    }
  }
  const T = best;
  const n = Math.round(T * FPS);
  const a0 = at(tr, t0);
  const a1 = at(tr, t0 + T);
  const vx = (a1.pts[0][0] - a0.pts[0][0]) / T;
  const vy = (a1.pts[0][1] - a0.pts[0][1]) / T;
  const face = meanAngle(Array.from({ length: n }, (_, i) => at(tr, t0 + (i / n) * T).facing));
  const raw = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * T;
    const a = at(tr, t0 + t);
    raw.push(local(a.pts, a0.pts[0][0] + vx * t, a0.pts[0][1] + vy * t, face));
  }
  const frames = [];
  for (let i = 0; i < n; i++) {
    const k = i / n;
    frames.push(raw[i].map((p, j) => [p[0] - (raw[n][j][0] - raw[0][j][0]) * k, p[1] - (raw[n][j][1] - raw[0][j][1]) * k, p[2] - (raw[n][j][2] - raw[0][j][2]) * k]));
  }
  // How fast he covers ground, and which way relative to where he faces.
  const c = Math.cos(face);
  const s = Math.sin(face);
  const clip = { name, src, loop: true, frames, speed: Math.hypot(vx, vy), dirF: (vx * c + vy * s) / Math.hypot(vx, vy), dirR: (vx * s - vy * c) / Math.hypot(vx, vy) };
  console.log(`${name}: ${src} (floor ${tr.lift >= 0 ? "-" : "+"}${Math.abs(tr.lift).toFixed(3)}) from ${t0.toFixed(2)} s, stride ${T.toFixed(2)} s, ${clip.speed.toFixed(1)} yd/s, heading forward ${clip.dirF.toFixed(2)} right ${clip.dirR.toFixed(2)}, closing error ${Math.sqrt(bd / POINTS.length).toFixed(3)} yd a point`);
  return clip;
}

// A move played once, from t0 to t1, placed where the pelvis is at `key`
// seconds and turned to face `ang` there. `mark` is the key moment's time
// within the clip.
function shot(name, src, t0, t1, key, ang, flip = false) {
  const tr = load(src);
  const k = at(tr, key);
  const a = ang(tr, k);
  const frames = [];
  const n = Math.round((t1 - t0) * FPS);
  for (let i = 0; i <= n; i++) frames.push(local(at(tr, t0 + i / FPS).pts, k.pts[0][0], k.pts[0][1], a));
  const clip = { name, src, loop: false, frames: flip ? frames.map(mirror) : frames, mark: key - t0 };
  console.log(`${name}: ${src} ${t0.toFixed(2)} to ${t1.toFixed(2)} s, key moment at ${clip.mark.toFixed(2)} s${flip ? ", mirrored" : ""}`);
  return clip;
}

// The end of a fall onto his front, from t0 (coming down, hands first) to
// t1 (lying still), set down so that he lies along the way the player
// faces with his feet where the player stood. The take itself is no use for
// that: its man jumps, turns half round in the air and lands on the spot.
function lying(name, src, t0, t1) {
  const tr = load(src);
  const end = at(tr, t1).pts;
  const [head, lAnkle, rAnkle] = ["head", "lAnkle", "rAnkle"].map((n) => end[POINTS.indexOf(n)]);
  const ang = Math.atan2(head[1] - end[0][1], head[0] - end[0][0]);
  const frames = [];
  const n = Math.round((t1 - t0) * FPS);
  for (let i = 0; i <= n; i++) frames.push(local(at(tr, t0 + i / FPS).pts, (lAnkle[0] + rAnkle[0]) / 2, (lAnkle[1] + rAnkle[1]) / 2, ang));
  console.log(`${name}: ${src} ${t0.toFixed(2)} to ${t1.toFixed(2)} s, laid along the way he faces from his feet`);
  return { name, src, loop: false, frames, mark: 0 };
}

// A man getting up, from t0 (lying) to t1 (on his feet), set down where
// the fall before it left him (`onto`, a clip that ends lying): his hips
// where its last frame has them, his body lying the same way.
function rise(name, src, t0, t1, onto) {
  const tr = load(src);
  const H = POINTS.indexOf("head");
  const a = at(tr, t0).pts;
  const last = onto.frames[onto.frames.length - 1];
  // The way he lies, hips to head: on the floor of the take, and as the
  // fall has it by the way the player faces.
  const ang = Math.atan2(a[H][1] - a[0][1], a[H][0] - a[0][0]);
  const face = ang + Math.atan2(last[H][1] - last[0][1], last[H][0] - last[0][0]);
  const [c, s] = [Math.cos(face), Math.sin(face)];
  const ox = a[0][0] - (last[0][0] * c + last[0][1] * s);
  const oy = a[0][1] - (last[0][0] * s - last[0][1] * c);
  const frames = [];
  const n = Math.round((t1 - t0) * FPS);
  for (let i = 0; i <= n; i++) frames.push(local(at(tr, t0 + i / FPS).pts, ox, oy, face));
  console.log(`${name}: ${src} ${t0.toFixed(2)} to ${t1.toFixed(2)} s, from where ${onto.name} leaves him lying`);
  return { name, src, loop: false, frames, mark: 0 };
}

// Left for right.
const SWAP = POINTS.map((p) => POINTS.indexOf(p[0] === "l" && p[1] === p[1].toUpperCase() ? `r${p.slice(1)}` : p[0] === "r" && p[1] === p[1].toUpperCase() ? `l${p.slice(1)}` : p));
const mirror = (pts) => SWAP.map((j) => [pts[j][0], -pts[j][1], pts[j][2]]);

// Which way a hand is moving across the floor at time t.
const handHeading = (point) => (tr, _k, t) => {
  const a = at(tr, t - 0.03).pts[point];
  const b = at(tr, t + 0.03).pts[point];
  return Math.atan2(b[1] - a[1], b[0] - a[0]);
};

const clips = [
  loop("run", "143_01", 0.08, 0.45, 0.74),
  loop("jog", "16_35", 0.3, 0.55, 1.0),
  loop("back", "141_31", 1.2, 0.7, 1.5),
  loop("side", "141_33", 3.0, 0.7, 1.6),
  loop("idle", "140_06", 6.0, 2.6, 4.0),
  // Backward in a deep crouch: a defensive back's backpedal, a lineman's
  // pass set.
  loop("backLow", "136_11", 3.0, 1.2, 1.8),
  // Leaning into something heavy and driving it: a block, a bull rush.
  loop("push", "81_06", 5.0, 2.2, 4.2),
  // Set and waiting on the balls of his feet, weight shifting.
  loop("ready", "77_03", 2.2, 3.0, 5.2),
  // An overhand throw, right-handed, facing where the ball goes.
  shot("throw", "79_91", 1.15, 2.85, 2.06, (tr) => handHeading(POINTS.indexOf("rWrist"))(tr, null, 2.04)),
  // A catch at head height with both hands, facing the ball.
  shot("catch", "143_22", 3.85, 4.95, 4.5, (_tr, k) => k.facing),
  // Coming down on his front and lying there; going down backward onto his
  // back, from standing; and leaving his feet to dive at a man.
  lying("fallFront", "90_16", 3.66, 4.1),
  shot("fallBack", "90_18", 0.56, 1.5, 0.56, (_tr, k) => k.facing),
  shot("dive", "127_23", 0.22, 0.58, 0.22, (_tr, k) => k.facing),
  // An easy walk: a man heading back to the huddle.
  // (Started in step with the jog: under it, the two are mixed.)
  loop("walk", "16_15", 1.63, 0.8, 1.4),
];
// Getting up after the whistle: from his front (a push-up, a knee, his
// feet) and from his back (sitting up, rolling to a knee), each from where
// its fall leaves him lying.
const lain = (name) => clips.find((c) => c.name === name);
clips.push(rise("upFront", "139_16", 1.05, 3.75, lain("fallFront")), rise("upBack", "140_09", 0.5, 4.7, lain("fallBack")));
// After a score or a takeaway, from three acted takes ("very happy",
// "happy" and "sad"): arms flung wide, fists pumped, and flung wide again,
// ending with his hands down; clapping; and a hand to his head, looking
// down.
clips.push(
  shot("celebrate", "79_69", 0.95, 4.2, 0.95, (_tr, k) => k.facing),
  loop("clap", "80_43", 2.0, 1.6, 2.8),
  shot("dejected", "79_71", 0.85, 4.9, 0.85, (_tr, k) => k.facing)
);
// The sidestep the other way.
const side = clips.find((c) => c.name === "side");
clips.push({ ...side, name: "sideOther", frames: side.frames.map(mirror), dirR: -side.dirR });

// File: a JSON header, then every frame's 66 numbers as 16-bit integers
// (thousandths of a yard... half-millimetres would overflow; a 2000th of a
// yard is 0.46 mm and reaches 16 yards).
const Q = 2000;
let total = 0;
const meta = clips.map((c) => {
  const m = { name: c.name, loop: c.loop, frames: c.frames.length, at: total };
  if (c.loop) Object.assign(m, { speed: +c.speed.toFixed(3), dirF: +c.dirF.toFixed(3), dirR: +c.dirR.toFixed(3) });
  else m.mark = +c.mark.toFixed(3);
  total += c.frames.length;
  return m;
});
const header = Buffer.from(JSON.stringify({ fps: FPS, points: POINTS, scale: Q, clips: meta, source: "Carnegie Mellon University motion capture database, mocap.cs.cmu.edu (NSF EIA-0196217), as converted to BVH by B. Hahne" }));
const pad = (4 - ((4 + header.length) % 4)) % 4;
const body = new Int16Array(total * POINTS.length * 3);
let o = 0;
for (const c of clips) for (const f of c.frames) for (const p of f) for (const v of p) body[o++] = Math.max(-32767, Math.min(32767, Math.round(v * Q)));
const buf = Buffer.alloc(4 + header.length + pad + body.byteLength);
buf.writeUInt32LE(header.length + pad, 0);
header.copy(buf, 4);
buf.fill(0x20, 4 + header.length, 4 + header.length + pad);
Buffer.from(body.buffer).copy(buf, 4 + header.length + pad);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, buf);
console.log(`${out}: ${clips.length} clips, ${total} frames, ${buf.length} bytes`);
