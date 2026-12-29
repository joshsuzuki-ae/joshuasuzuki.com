// Records poses of several systems over the same moments for capture/view.js.
//   HARNESS=... OUT=/tmp/loc node tools/film.mjs <name> <systems> <events> [--every n] [--notes] [--group]
// systems: "base;blend;match,lock=0"   events: "cut:0,start:1" or "s13/15/90/180"; "@1.2" turns the camera.
import fs from "node:fs";
import path from "node:path";
import { here, loadRig, loadClips } from "./common.mjs";
import { parseLibrary } from "../library.js";
import { makeCtx, retarget, clone, blur } from "./retarget.mjs";
import { createReplay } from "./replay.mjs";

const H = path.resolve(process.env.HARNESS || here("./harness")), OUT = process.env.OUT || "/tmp/loc";
const { load } = await import(path.join(H, "load.mjs"));
const EV = JSON.parse(fs.readFileSync(path.join(H, "events.json"))).events;
const args = process.argv.slice(2), flag = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : args.splice(i, 2)[1]; };
const has = (k) => { const i = args.indexOf(k); return i >= 0 && !!args.splice(i, 1); };
const every = +flag("--every", 1), W = +flag("--w", 640), Hh = +flag("--h", 540), maxLen = +flag("--len", 150), dist0 = +flag("--dist", 6.2), ang = flag("--ang", null);
const notes = has("--notes"), group = has("--group"), cols = +flag("--cols", 0);
const [name, systems, events] = args;
const b = fs.readFileSync(here("../assets/locomotion.bin"));
const lib = parseLibrary(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
const rig = loadRig(), ctx = makeCtx(rig, loadClips());
const LABEL = { base: "Current motion.js", blend: "Blend space", match: "Motion matching" };

// Puts the recorded baseline joints onto the same mesh.
function baseTrack({ snap, joints }, j, f0, f1) {
  const a0 = Math.max(0, f0 - 20), a1 = Math.min(snap.frames, f1 + 20), o0 = (a0 * 22 + j) * 57, ox = joints[o0], oy = joints[o0 + 1];
  const g = (i, k) => { const o = (i * 22 + j) * 57 + k * 3; return [joints[o] - ox, joints[o + 2], -(joints[o + 1] - oy)]; };
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const k = rig.legs[0].reach / (dist(g(a0, 5), g(a0, 6)) + dist(g(a0, 6), g(a0, 7)));
  const M = { lh: 5, lk: 6, la: 7, lt: 8, rh: 9, rk: 10, ra: 11, rt: 12, ls: 13, le: 14, lw: 15, rs: 16, re: 17, rw: 18 };
  const F = [];
  for (let i = a0; i < a1; i++) { const r = {}; for (const n in M) r[n] = g(i, M[n]).map((v) => v * k); F.push(r); }
  const P = retarget(ctx, F, { neutral: ctx.torsoRest });
  return (i) => { const f = P[i - a0]; return { pose: f, x: ox + f.root[0] / k, y: oy - f.root[1] / k, heading: f.root[2] - Math.PI / 2, scale: 1 / k, note: "" }; };
}
function sysTrack({ snap, paths }, opts, ids, f0, f1) {
  const R = createReplay(lib, snap, paths, opts, ids), rec = ids.map(() => []);
  for (let i = 0; i < f1; i++) R.step(i).forEach((a, n) => { if (i >= f0) rec[n][i] = { pose: clone(a.pose), x: a.x, y: a.y, heading: a.heading, scale: a.scale, note: `${a.state} ${a.clip}` }; });
  return rec.map((r) => (i) => r[i]);
}
const parse = (s) => {
  const [spec, label] = s.split("=".repeat(2)), [mode, ...kv] = spec.split(","), o = { mode };
  for (const e of kv) { const [k, v] = e.split("="); o[k] = v === "0" ? false : v === "1" ? true : +v; }
  return { o, label: label || LABEL[spec] || spec };
};
const SYS = systems.split(";").map(parse);
const CAP = { start: "Start", sprint: "Sprint", cut: "Cut", stop: "Stop", backpedalTurn: "Backpedal into a turn", shuffle: "Shuffle", curve: "Curved run" };
const frames = SYS.map(() => []), cams = [], cap = [], note = SYS.map(() => []);
let actors;
const model = (p) => (p === "QB" ? "quarterback" : /OL|DL|EDGE/.test(p) ? "lineman" : "receiver");
for (const spec of events.split(",")) {
  const [e, off] = spec.split("@");
  let [id, j, f0, f1] = e.split("/"), title = "", kind = "", at;
  if (e.includes(":")) { const [t, n] = e.split(":"); const ev = EV[t][+n]; ({ snap: id, player: j, start: f0, end: f1, at } = ev); kind = t; title = CAP[t]; }
  j = +j; f0 = +f0; f1 = +f1; at ??= (f0 + f1) >> 1;
  if (f1 - f0 > maxLen) { f0 = clamp0(kind === "start" ? f0 : at - maxLen / 2, maxLen, f1); f1 = f0 + maxLen; }
  const D = load(id), P = (i, c, jj = j) => D.paths[(i * 22 + jj) * 10 + c];
  f1 = Math.min(f1, D.snap.frames - 1);
  const ids = group ? D.snap.players.map((_, i) => i) : [j];
  actors = ids.map((i) => ({ model: model(D.snap.players[i].pos), kit: D.snap.players[i].side, lod: group ? 2 : 1 }));
  const T = SYS.map((s) => (s.o.mode === "base" ? ids.map((i) => baseTrack(D, i, f0, f1)) : sysTrack(D, s.o, ids, f0, f1)));
  const idx = Array.from({ length: f1 - f0 }, (_, i) => f0 + i);
  const cx = blur(idx.map((i) => P(i, 0)), 14, true), cy = blur(idx.map((i) => P(i, 1)), 14, true);
  const d1 = Math.atan2(P(at, 1) - P(f0, 1) + (P(f1 - 1, 1) - P(at, 1)) * 0.3, P(at, 0) - P(f0, 0) + (P(f1 - 1, 0) - P(at, 0)) * 0.3);
  const d2 = Math.atan2(P(f1 - 1, 1) - P(at, 1), P(f1 - 1, 0) - P(at, 0));
  // Look side-on to the approach; for cuts, from inside the turn.
  const turn = Math.atan2(Math.sin(d2 - d1), Math.cos(d2 - d1));
  const view = d1 + (kind === "cut" ? Math.sign(turn || 1) * 1.3 : kind === "shuffle" ? 1.3 * Math.sign(Math.atan2(Math.sin(P(at, 4) - d1), Math.cos(P(at, 4) - d1))) : -1.25) + (+(off ?? ang) || 0);
  const dist = dist0, hi = kind === "cut" || kind === "curve" ? 2.6 : 1.7;
  idx.forEach((i, n) => {
    if (n % every) return;
    if (group) { const lx = D.snap.setup.ballX, ly = D.snap.setup.los, dr = D.snap.setup.dir || 1; cams.push([lx + 8 + n * 0.03, ly - dr * 13 + n * 0.04 * dr, 7.5, lx + 4 + n * 0.03, ly + dr * 2 + n * 0.04 * dr, 0.5, 44, 24]); }
    else cams.push([cx[n] + Math.cos(view) * dist, cy[n] + Math.sin(view) * dist, hi, cx[n] * 0.6 + P(i, 0) * 0.4, cy[n] * 0.6 + P(i, 1) * 0.4, 1.0, 30, 5]);
    cap.push(`${title ? title + "  ·  " : ""}${Math.hypot(P(i, 2), P(i, 3)).toFixed(1)} yd/s`);
    T.forEach((t, s) => { frames[s].push(t.map((f) => f(i))); note[s].push(t[0](i).note); });
  });
}
function clamp0(s, len) { return Math.max(0, Math.round(s)); }
fs.mkdirSync(OUT, { recursive: true });
const F_ = 119, panels = SYS.map((s, k) => {
  const N = actors.length, d = new Float32Array(frames[k].length * N * F_);
  frames[k].forEach((fr, i) => fr.forEach((a, n) => { const o = (i * N + n) * F_; d.set([a.x, a.y, a.heading, a.scale], o); d.set(a.pose.p, o + 4); d.set(a.pose.q, o + 7); }));
  fs.writeFileSync(`${OUT}/${name}${k}.bin`, d);
  return { file: `${name}${k}.bin`, actors, label: s.label, cams, notes: notes && s.o.mode !== "base" && !group ? note[k] : null };
});
fs.writeFileSync(`${OUT}/${name}.json`, JSON.stringify({ w: W, h: Hh, count: cams.length, cols: cols || panels.length, panels, caption: group ? null : cap }));
if (notes) SYS.forEach((s, k) => console.log(s.label, note[k].filter((n, i) => !i || n !== note[k][i - 1]).join(" > ")));
