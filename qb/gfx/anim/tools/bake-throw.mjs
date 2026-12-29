// Bakes one throw clip from a glTF library into the module throw.js reads.
//   node tools/bake-throw.mjs <glb> <clip> [--release s] [--cock s] [--from s] [--end s] [--out throw-clip.js]
// Times other than --release are seconds from the release.
import fs from "node:fs";
import { bytes, here } from "./load.mjs";
import { parseGlb } from "../gltf.js";
import { parseLibrary } from "../locomotion/library.js";
import { makePose } from "../locomotion/rig.js";
import { B } from "../skeleton.js";
import { qs, mix } from "../vec.js";

const [file, name] = process.argv.slice(2);
const flag = (k, d) => { const i = process.argv.indexOf(k); return i < 0 ? d : process.argv[i + 1]; };
const c = (await parseGlb(bytes(file), false)).clips[name];
if (!c) throw new Error(`no clip ${name} in ${file}`);
const lib = parseLibrary(bytes(here("../locomotion/assets/locomotion.bin")));
const rest = Array.from(lib.rig.rest);

const at = (tr, t, n) => {
  const T = tr.times, get = (i) => Array.from(tr.values.subarray(i * n, i * n + n));
  let i = 0; while (i < T.length - 1 && T[i + 1] <= t) i++;
  if (i >= T.length - 1) return get(i);
  const f = Math.max(0, (t - T[i]) / (T[i + 1] - T[i]));
  return n === 4 ? qs(get(i), get(i + 1), f) : mix(get(i), get(i + 1), f);
};
const dur = c.tracks[0].times.at(-1), N = Math.round(dur * 30) + 1, release = +flag("--release", c.release);
const frames = Array.from({ length: N }, (_, i) => {
  const t = (i / (N - 1)) * dur, f = makePose();
  for (const tr of c.tracks) {
    const b = B[tr.bone];
    if (!(b > 0) || b === 27) continue;
    if (tr.path === "rotation") f.q.set(at(tr, t, 4), b * 4);
    else if (tr.path === "translation" && b === 1) f.p.set(at(tr, t, 3));
  }
  return f;
});
const from = Math.max(0, release + +flag("--from", -release));
// Travelling clips: stand them over the origin where they are picked up,
// which keeps them in range of the stored numbers.
const o = Array.from(frames[Math.round((from / dur) * (N - 1))].p);
if (Math.hypot(o[0], o[2]) > 0.3) for (const f of frames) { f.p[0] -= o[0]; f.p[2] -= o[2]; }
const meta = { dur, src: `${name}: ${c.source}`, mark: release,
  cock: release + +flag("--cock", -0.13), from, end: Math.min(dur, release + +flag("--end", dur)) };
const sock = c.tracks.find((tr) => tr.bone === "socket_ball" && tr.path === "rotation");
if (sock) meta.hold = at(sock, release, 4).map((v) => +v.toFixed(4));
// Per frame 26 rotations then the pelvis, as 16-bit numbers.
const A = new Int16Array(N * 107);
frames.forEach((f, i) => {
  for (let k = 0; k < 104; k++) A[i * 107 + k] = Math.round(f.q[4 + k] * 32767);
  for (let k = 0; k < 3; k++) A[i * 107 + 104 + k] = Math.max(-32767, Math.min(32767, Math.round(f.p[k] * 8192)));
});
const head = JSON.stringify({ ...meta, n: N, rest: rest.map((v) => +v.toFixed(5)) });
fs.writeFileSync(flag("--out", here("../throw-clip.js")), `// Written by tools/bake-throw.mjs.\nexport default { ...${head}, frames: "${Buffer.from(A.buffer).toString("base64")}" };\n`);
