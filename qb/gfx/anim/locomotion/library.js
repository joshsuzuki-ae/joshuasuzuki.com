// The baked motion library: clips sampled on a uniform grid.
import { NB, makeRig, makePose, makeFK, forwardLegs } from "./rig.js";
import { hypot2 } from "./hypot.js";
import { packBody, unpackBody } from "./pack.js";

// Stored per frame: 26 rotations (root and socket_ball stay at identity),
// pelvis position, contacts, root.
const KEPT = [];
for (let i = 1; i < 27; i++) KEPT.push(i);
export const STRIDE = 3 + 2 + 5; // p, c, root x, z, yaw, vx, vz (local)

export async function loadLibrary(url = new URL("./assets/locomotion.bin", import.meta.url).href) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return parseLibrary(await res.arrayBuffer());
}

// Library file: "LOCO", u32 header length, JSON header, then float32 extras
// and int16 rotations, or the compact body of pack.js when the header says
// `pack`.
function open(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0) !== 0x4c4f434f) throw new Error("not a locomotion library");
  const hl = dv.getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl)));
  let at = 8 + hl;
  at += (4 - (at % 4)) % 4;
  return { head, at };
}
export function parseLibrary(buf) {
  const file = open(buf), head = file.head;
  let at = file.at;
  const N = head.frames;
  if (head.pack) {
    if (head.pack !== 1) throw new Error(`unknown locomotion packing ${head.pack}`);
    const { Q, X } = unpackBody(buf, at, head);
    return build(head, Q, X);
  }
  const X = new Float32Array(buf, at, N * STRIDE);
  at += N * STRIDE * 4;
  const K = KEPT.length * 4, Qs = new Int16Array(buf, at, N * K);
  const Q = new Float32Array(N * NB * 4);
  for (let f = 0; f < N; f++) {
    const o = f * NB * 4;
    Q[o + 3] = 1; Q[o + 27 * 4 + 3] = 1;
    for (let k = 0; k < K; k++) Q[o + 4 + k] = Qs[f * K + k] / 32767;
    // Renormalize.
    for (let b = 4; b < 108; b += 4) {
      const i = o + b, l = 1 / Math.hypot(Q[i], Q[i + 1], Q[i + 2], Q[i + 3]);
      Q[i] *= l; Q[i + 1] *= l; Q[i + 2] *= l; Q[i + 3] *= l;
    }
  }
  return build(head, Q, X);
}
// The same library as a plain file holds, in the compact form.
export function compactLibrary(buf) {
  const { head, at } = open(buf);
  if (head.pack) return buf;
  const N = head.frames, X = new Float32Array(buf, at, N * STRIDE), Qs = new Int16Array(buf, at + N * STRIDE * 4, N * KEPT.length * 4);
  const body = packBody(head.clips, X, Qs);
  const json = new TextEncoder().encode(JSON.stringify({ ...head, pack: 1 })), hl = json.length, start = 8 + hl + ((4 - (hl % 4)) % 4);
  const out = new ArrayBuffer(start + body.length), dv = new DataView(out);
  dv.setUint32(0, 0x4c4f434f); dv.setUint32(4, hl, true);
  new Uint8Array(out, 8, hl).set(json); new Uint8Array(out, start).set(body);
  return out;
}
function build(head, Q, X) {
  const N = head.frames;
  const lib = { Q, X, N, rig: makeRig(head.rest), clips: head.clips, byName: {}, sources: head.sources };
  for (const [i, c] of head.clips.entries()) { c.index = i; c.dt = c.loop ? c.dur / c.n : c.dur / (c.n - 1); lib.byName[c.name] = c; }
  lib.sets = groupClips(lib);
  return lib;
}

// Sorts the clips into what the selectors play. Nothing here depends on a
// gait's name, so swapped-in clips join by their metadata:
//   role   "gait" (default for cycles), "drive", "kick" or "off"
//   dir    travel direction of a cycle, which picks its ladder
//   use    a one-shot the state machine may play
//   alt    on a start or cut: the name of the one-shot it is a second
//          version of; each player keeps to one version
const SECTOR = ["forward", "left", "right", "backward"];
export const sectorOf = (dir = 0) => (Math.abs(dir) < 0.8 ? 0 : Math.abs(dir) > 2.35 ? 3 : dir > 0 ? 1 : 2);
export const roleOf = (c) => c.role || (c.type === "alt" ? "off" : c.name === "drive" ? "drive" : c.name === "kick_slide" ? "kick" : "gait");
export function groupClips(lib) {
  const sets = { ladders: [[], [], [], []], drive: [], kick: [], start: [], stop: [], cut: [], turn: [] };
  for (const c of lib.clips) {
    if (c.loop && c.speed > 0 && (c.type === "cycle" || c.type === "alt")) {
      const role = roleOf(c);
      if (role === "gait") sets.ladders[sectorOf(c.dir)].push(c);
      else if (role === "drive" || role === "kick") sets[role].push(c);
      c.win ||= findWindow(lib, c);
    } else if (!c.loop && c.use && sets[c.type]) sets[c.type].push(c);
  }
  const bySpeed = (a, b) => a.speed - b.speed;
  for (const l of [...sets.ladders, sets.drive]) l.sort(bySpeed);
  sets.ladders.forEach((l, i) => { if (!l.length) throw new Error(`no gait cycles for direction ${SECTOR[i]}`); });
  return sets;
}

// Left and right contact windows of a cycle, [start, length] each, in cycles.
function findWindow(lib, c) {
  const w = [], on = (i, s) => lib.X[(c.at + ((i + c.n) % c.n)) * STRIDE + 3 + s] > 0.5;
  for (let s = 0; s < 2; s++) {
    let a = 0, n = 0;
    for (let i = 0; i < c.n; i++) { if (on(i, s)) n++; if (on(i, s) && !on(i - 1, s)) a = i; }
    w.push(a / c.n, Math.min(0.9, n / c.n));
  }
  return w;
}

// Where in cycle c to read foot s (0 left, 1 right) at shared gait phase `ph`.
// The shared phase lands that foot at s/2 and lifts it `duty` later, so any
// two blended cycles touch down and lift off together.
export function syncTime(c, ph, duty, s) {
  const d = c.win[s * 2 + 1], u = (ph - s * 0.5 + 2) % 1;
  if (d <= 0.02 || d >= 0.98) return ph * c.dur;
  return ((c.win[s * 2] + (u < duty ? (u * d) / duty : d + ((u - duty) * (1 - d)) / (1 - duty))) % 1) * c.dur;
}
export const dutyOf = (c) => (c.win[1] + c.win[3]) / 2;

// Gait phase (0 = left touchdown, 0.5 = right) of a clip with a `clock`.
export function clockPhase(c, t) {
  const k = c.clock; let i = 0;
  while (i < k.length - 2 && t > k[i + 1][0]) i++;
  const v = (k[i][1] + ((k[i + 1][1] - k[i][1]) * (t - k[i][0])) / (k[i + 1][0] - k[i][0])) / 2;
  return v - Math.floor(v);
}

export function packLibrary(head, frames) {
  const N = frames.length;
  head.frames = N;
  const json = new TextEncoder().encode(JSON.stringify(head));
  const hl = json.length, pad = (4 - (hl % 4)) % 4, K = KEPT.length * 4;
  const buf = new ArrayBuffer(8 + hl + pad + N * STRIDE * 4 + N * K * 2);
  const dv = new DataView(buf);
  dv.setUint32(0, 0x4c4f434f); dv.setUint32(4, hl, true);
  new Uint8Array(buf, 8, hl).set(json);
  const X = new Float32Array(buf, 8 + hl + pad, N * STRIDE), Qs = new Int16Array(buf, 8 + hl + pad + N * STRIDE * 4, N * K);
  frames.forEach((f, i) => {
    X.set(f.p, i * STRIDE); X.set(f.c, i * STRIDE + 3); X.set(f.root, i * STRIDE + 5); X.set(f.v || [0, 0], i * STRIDE + 8);
    for (let k = 0; k < KEPT.length; k++) for (let m = 0; m < 4; m++) Qs[i * K + k * 4 + m] = Math.round(f.q[KEPT[k] * 4 + m] * 32767);
  });
  return buf;
}

// Sample clip c at time t (seconds). With w < 1 blends into `out`.
export function sample(lib, c, t, out, w = 1, mask = null) {
  sampleIn[0] = t; sampleIn[1] = w;
  return sampleNow(lib, c, out, mask);
}
// sample() with its time and weight laid in `sampleIn`.
export const sampleIn = new Float64Array(2);
export function sampleNow(lib, c, out, mask) {
  const t = sampleIn[0], w = sampleIn[1];
  let x = t / c.dt, a, b;
  if (c.loop) { x = ((x % c.n) + c.n) % c.n; a = Math.floor(x); if (a >= c.n) a = x = 0; b = a + 1 === c.n ? 0 : a + 1; }
  else { if (x < 0) x = 0; if (x > c.n - 1) x = c.n - 1; a = Math.min(Math.floor(x), c.n - 2); b = a + 1; }
  const f = x - a;
  a += c.at; b += c.at;
  const Q = lib.Q, X = lib.X, qa = a * 112, qb = b * 112, q = out.q;
  if (w >= 1) {
    const u = 1 - f;
    for (let i = 4; i < 108; i += 4) {
      if (mask && !mask[i >> 2]) continue;
      const A = qa + i, B = qb + i, ax = Q[A], ay = Q[A + 1], az = Q[A + 2], aw = Q[A + 3], bx = Q[B], by = Q[B + 1], bz = Q[B + 2], bw = Q[B + 3];
      const s = ax * bx + ay * by + az * bz + aw * bw < 0 ? -f : f;
      const x0 = ax * u + bx * s, x1 = ay * u + by * s, x2 = az * u + bz * s, x3 = aw * u + bw * s;
      const l = 1 / Math.sqrt(x0 * x0 + x1 * x1 + x2 * x2 + x3 * x3);
      q[i] = x0 * l; q[i + 1] = x1 * l; q[i + 2] = x2 * l; q[i + 3] = x3 * l;
    }
  } else {
    for (let i = 4; i < 108; i += 4) {
      if (mask && !mask[i >> 2]) continue;
      const A = qa + i, B = qb + i, ax = Q[A], ay = Q[A + 1], az = Q[A + 2], aw = Q[A + 3], bx = Q[B], by = Q[B + 1], bz = Q[B + 2], bw = Q[B + 3];
      let d = ax * bx + ay * by + az * bz + aw * bw;
      let s = d < 0 ? -f : f, u = 1 - f;
      let x0 = ax * u + bx * s, x1 = ay * u + by * s, x2 = az * u + bz * s, x3 = aw * u + bw * s;
      const q0 = q[i], q1 = q[i + 1], q2 = q[i + 2], q3 = q[i + 3];
      d = q0 * x0 + q1 * x1 + q2 * x2 + q3 * x3;
      const ww = mask ? w * mask[i >> 2] : w;
      s = (d < 0 ? -ww : ww) / Math.sqrt(x0 * x0 + x1 * x1 + x2 * x2 + x3 * x3); u = 1 - ww;
      x0 = q0 * u + x0 * s; x1 = q1 * u + x1 * s; x2 = q2 * u + x2 * s; x3 = q3 * u + x3 * s;
      const l = 1 / Math.sqrt(x0 * x0 + x1 * x1 + x2 * x2 + x3 * x3);
      q[i] = x0 * l; q[i + 1] = x1 * l; q[i + 2] = x2 * l; q[i + 3] = x3 * l;
    }
  }
  if (mask) return out;
  const xa = a * STRIDE, xb = b * STRIDE;
  for (let k = 0; k < 3; k++) out.p[k] += (X[xa + k] + (X[xb + k] - X[xa + k]) * f - out.p[k]) * w;
  for (let k = 0; k < 2; k++) out.c[k] += (X[xa + 3 + k] + (X[xb + 3 + k] - X[xa + 3 + k]) * f - out.c[k]) * w;
  return out;
}

// One extra channel (3,4 contact; 5..7 root; 8,9 local velocity).
export function channel(lib, c, t, k) {
  let x = t / c.dt, a, b;
  if (c.loop) { x = ((x % c.n) + c.n) % c.n; a = Math.min(Math.floor(x), c.n - 1); b = (a + 1) % c.n; }
  else { x = x < 0 ? 0 : x > c.n - 1 ? c.n - 1 : x; a = Math.min(Math.floor(x), c.n - 2); b = a + 1; }
  const f = x - a, X = lib.X, va = X[(c.at + a) * STRIDE + k];
  return va + (X[(c.at + b) * STRIDE + k] - va) * f;
}
export function clipSpeed(lib, c, t) {
  let x = t / c.dt, a, b;
  if (c.loop) { x = ((x % c.n) + c.n) % c.n; a = Math.min(Math.floor(x), c.n - 1); b = (a + 1) % c.n; }
  else { x = x < 0 ? 0 : x > c.n - 1 ? c.n - 1 : x; a = Math.min(Math.floor(x), c.n - 2); b = a + 1; }
  const f = x - a, X = lib.X, xa = (c.at + a) * STRIDE + 8, xb = (c.at + b) * STRIDE + 8, va = X[xa], vb = X[xa + 1];
  return hypot2(va + (X[xb] - va) * f, vb + (X[xb + 1] - vb) * f);
}

// Leg layout of a frame relative to the pelvis, for matching steps.
function legKey(lib, c, t, out, o) {
  const tmp = (lib.tmp ||= { pose: makePose(), fk: makeFK() }), g = forwardLegs(lib.rig, sample(lib, c, t, tmp.pose), tmp.fk).gp;
  for (const b of [13, 14, 23, 24]) { out[o++] = g[b * 3] - g[3]; out[o++] = g[b * 3 + 1] - g[4]; out[o++] = g[b * 3 + 2] - g[5]; }
}
// The gait phase of clip c at time t: from its footfalls when known, else the
// phase of a run cycle whose legs match best.
export function phaseAt(lib, c, t) {
  if (c.clock) return clockPhase(c, t);
  if (!lib.keys) {
    lib.keys = new Float32Array(36 * 12); lib.key = new Float32Array(12);
    const run = lib.sets.ladders[0].reduce((a, b) => (Math.abs(b.speed - 5.8) < Math.abs(a.speed - 5.8) ? b : a));
    for (let i = 0; i < 36; i++) legKey(lib, run, (i / 36) * run.dur, lib.keys, i * 12);
  }
  const k = Math.round(t * 20);
  c.phases ||= [];
  if (c.phases[k] !== undefined) return c.phases[k];
  legKey(lib, c, k / 20, lib.key, 0);
  let best = 0, be = 1e9;
  for (let i = 0; i < 36; i++) { let e = 0; for (let m = 0; m < 12; m++) e += (lib.keys[i * 12 + m] - lib.key[m]) ** 2; if (e < be) { be = e; best = i; } }
  return (c.phases[k] = best / 36);
}
export function leftFootBack(lib, c) {
  if (c.lBack === undefined) { const k = new Float32Array(12); legKey(lib, c, 0.1, k, 0); c.lBack = k[5] < k[11]; }
  return c.lBack;
}

// The reverse of packLibrary, for tools that edit a baked library.
export function unpackLibrary(lib) {
  return lib.clips.map(({ index, dt, at, n, phases, lBack, yaw, pivot, low, ...meta }) => ({
    meta,
    frames: Array.from({ length: n }, (_, i) => {
      const f = makePose(), o = (at + i) * STRIDE;
      f.q.set(lib.Q.subarray((at + i) * 112, (at + i + 1) * 112));
      f.p.set(lib.X.subarray(o, o + 3)); f.c.set(lib.X.subarray(o + 3, o + 5));
      f.root = Array.from(lib.X.subarray(o + 5, o + 8)); f.v = Array.from(lib.X.subarray(o + 8, o + 10));
      return f;
    }),
  }));
}
export function repackLibrary(list, rest) {
  const frames = [], clips = list.map(({ meta, frames: F }) => { const c = { ...meta, at: frames.length, n: F.length }; for (const f of F) frames.push(f); return c; });
  return packLibrary({ rest: Array.from(rest, (v) => +v.toFixed(5)), clips, sources: [...new Set(clips.map((c) => c.src))] }, frames);
}

// What each selector will play, for tools.
export function describeSets(lib) {
  const cyc = (l) => l.map((c) => `${c.name} ${c.speed}`).join(", ") || "(none)", shot = (l) => l.map((c) => c.name).join(", ") || "(none)", S = lib.sets;
  return [...S.ladders.map((l, i) => `${SECTOR[i].padEnd(9)}${cyc(l)}`), ...["drive", "kick"].map((k) => `${k.padEnd(9)}${cyc(S[k])}`), ...["start", "stop", "cut", "turn"].map((k) => `${k.padEnd(9)}${shot(S[k])}`)].join("\n");
}
