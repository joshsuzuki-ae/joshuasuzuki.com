// Bakes assets/locomotion.bin from the retargeted takes.
//   MOCAP=/path/to/mocap node --no-warnings tools/bake.mjs
import fs from "node:fs";
import { here, loadRig, loadClips, sampleGlb, inContact } from "./common.mjs";
import { makeCtx, clone, mirrorFrame } from "./retarget.mjs";
import { findLoop, makeLoop, makeHalfLoop, smoothLoop, labelContacts, style, makeShuffle, resampleLoop } from "./cycle.mjs";
import { take, sourceName } from "./sources.mjs";
import { CYCLES } from "./recipes.mjs";
import { TAKES, prepare, dressTake, quicken, mirrorTake, turnCenter, bestPhase, resample } from "./oneshot.mjs";
import { packLibrary } from "../library.js";

const rig = loadRig(), clips = loadClips(), ctx = makeCtx(rig, clips);
const frames = [], meta = [], sources = new Set();
const r3 = (v) => Math.round(v * 1000) / 1000;

function add(m, F) {
  if (F.some((f) => !Number.isFinite(f.p[1] + f.q[20] + f.q[50]))) throw new Error("bad pose in " + m.name);
  const o = { ...m, at: frames.length, n: F.length };
  for (const k in o) if (typeof o[k] === "number") o[k] = r3(o[k]);
  meta.push(o); frames.push(...F); sources.add(m.src);
  return o;
}

function fromGlb(name, type, as = name, fps = 20) {
  const c = clips[name], n = Math.max(4, Math.round(c.duration * fps)), F = [];
  const ph = c.speed > 0 ? c.contact.l[0] : 0;
  for (let i = 0; i < (c.loop ? n : n + 1); i++) {
    let u = i / n + ph; if (c.loop) u %= 1;
    const f = clone(sampleGlb(c, rig, u * c.duration));
    f.c[0] = c.contact ? +inContact(c.contact.l, u) : 1; f.c[1] = c.contact ? +inContact(c.contact.r, u) : 1;
    f.root = [0, 0, 0];
    f.v = [Math.sin(c.heading || 0) * (c.speed || 0), Math.cos(c.heading || 0) * (c.speed || 0)];
    F.push(f);
  }
  return add({ name: as, type, loop: !!c.loop, dur: c.duration, speed: c.speed || 0, dir: c.heading || 0, src: "characters/" + name }, F);
}
for (const n of ["idle", "ready", "stance_receiver", "stance_lineman", "qb_set", "block"]) fromGlb(n, "idle", n, 10);
// Arm layers laid over any gait.
for (const n of ["run_carry", "jog_hold", "throw", "catch"]) fromGlb(n, "layer", n, clips[n].loop ? 4 : 30);
meta.find((m) => m.name === "throw").mark = clips.throw.release;
meta.find((m) => m.name === "catch").mark = clips.catch.catch;

function glbCycle(name, as) {
  fromGlb(name, "cycle", as, 40);
}

function addCycle(name, c, src, type = "cycle") {
  const F = resampleLoop(c.frames, 36);
  for (const f of F) { f.root = [0, 0, 0]; f.v = [Math.sin(c.heading) * c.speed, Math.cos(c.heading) * c.speed]; }
  add({ name, type, loop: true, dur: c.dur, speed: c.speed, dir: c.heading, duty: c.duty, src }, F);
  console.log(name.padEnd(22), c.speed.toFixed(2), "yd/s", c.dur.toFixed(2), "s");
}
const loops = {};
for (const r of CYCLES) {
  let c;
  if (r.shuffle) c = makeShuffle(ctx, sampleGlb(clips.ready, rig, 0), r.shuffle);
  else {
    const F = take(ctx, r.src), o = { ...r, to: Math.min(r.to ?? 1e9, F.length - 1) };
    c = r.half ? makeHalfLoop(ctx, F, r.heading || 0, o) : makeLoop(ctx, F, findLoop(rig, F, o), r.heading || 0);
    smoothLoop(c, 1); labelContacts(ctx, c); style(ctx, c, r.style);
  }
  loops[r.name] = c;
  addCycle(r.name, c, r.src ? sourceName(r.src) : "authored", r.alt ? "alt" : "cycle");
  if (r.shuffle) {
    // Mirror and shift half a cycle so phase 0 stays the left strike.
    const M = c.frames.map(mirrorFrame), h = M.length / 2;
    addCycle(r.name.replace("_l", "_r"), { ...c, heading: -c.heading, frames: [...M.slice(h), ...M.slice(0, h)] }, "authored");
  }
}
glbCycle("kick_slide", "kick_slide");

const fwd = Object.entries(loops).filter(([k, c]) => c.heading === 0 && k !== "sprint_alt" && k !== "drive").map(([, c]) => c);
const nearest = (v) => fwd.reduce((a, b) => (Math.abs(b.speed - v) < Math.abs(a.speed - v) ? b : a));
const sp = (f) => Math.hypot(f.v[0], f.v[1]);

for (const t of TAKES) {
  let c = dressTake(ctx, prepare(take(ctx, t.src), t), t);
  const base = t.rate ?? (t.type === "free" ? 1.05 : 1.12);
  c = quicken(ctx, c, { stretch: 1.08, rate: base });
  const variants = [[t.src, c]];
  if (t.type !== "start" && t.type !== "stop" || t.use) variants.push([t.src + "~", mirrorTake(c)]);
  for (const [name, v] of variants) {
    const F = v.frames, n = F.length;
    const m = { name, type: t.type, loop: false, dur: v.dur, peak: v.peak, src: sourceName(t.src) };
    if (t.use) m.use = true;
    if (t.low) m.low = true;
    if (t.type !== "free") {
      const mid = t.type === "cut" || t.type === "turn" ? turnCenter(v) : t.type === "start" ? F.findIndex((f) => sp(f) > 1) : Math.max(0, F.findIndex((f) => sp(f) < 1));
      const exit = Math.round(n * 0.85), entry = Math.round(n * 0.1);
      m.mid = mid / v.fps; m.turn = F[n - 1].root[2];
      m.exitPhase = bestPhase(ctx, F[exit], nearest(sp(F[exit])));
      m.entryPhase = bestPhase(ctx, F[entry], nearest(sp(F[entry])));
      m.vin = sp(F[entry]); m.vout = sp(F[exit]);
      if (t.use) console.log(name.padEnd(14), t.type.padEnd(6), v.dur.toFixed(2), "mid", m.mid.toFixed(2), "turn", Math.round(m.turn * 57.3), "v", sp(F[0]).toFixed(1), m.vin.toFixed(1), sp(F[mid]).toFixed(1), m.vout.toFixed(1));
    }
    add(m, resample(v, t.use ? 40 : 30).frames);
  }
}

const buf = packLibrary({ rest: Array.from(rig.rest, (v) => +v.toFixed(5)), clips: meta, sources: [...sources] }, frames);
fs.writeFileSync(here("../assets/locomotion.bin"), Buffer.from(buf));
console.log(`${meta.length} clips, ${frames.length} frames, ${(buf.byteLength / 1e6).toFixed(2)} MB`);
