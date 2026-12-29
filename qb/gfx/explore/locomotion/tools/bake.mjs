// Bakes assets/locomotion.bin from the authored gaits, the retargeted takes
// and a few generated ones (tools/generated.mjs).
//   MOCAP=/path/to/mocap node --no-warnings tools/bake.mjs [out.bin]
import fs from "node:fs";
import { here, loadRig, loadClips, sampleGlb, inContact } from "./common.mjs";
import { makeCtx, clone } from "./retarget.mjs";
import { importCycle, cycleEntry, mirrorCycle, shotEntries } from "./clips.mjs";
import { findLoop, makeLoop, smoothLoop, labelContacts, style, makeShuffle } from "./cycle.mjs";
import { take, sourceName } from "./sources.mjs";
import { CYCLES } from "./recipes.mjs";
import { TAKES, prepare, dressTake, quicken, resample } from "./oneshot.mjs";
import { makeRun, makeStart, makeCut } from "./author.mjs";
import { RUN, DRIVE, STARTS, CUTS } from "./params.mjs";
import { generatedEntries } from "./generated.mjs";
import { repackLibrary } from "../library.js";

const out = process.argv[2] || here("../assets/locomotion.bin");
const rig = loadRig(), clips = loadClips(), ctx = makeCtx(rig, clips), list = [];
function add(e) {
  if (e.frames.some((f) => !Number.isFinite(f.q.reduce((x, y) => x + y, f.p[0] + f.p[1] + f.p[2])))) throw new Error("bad pose in " + e.meta.name);
  list.push(e); return e.meta;
}

function fromGlb(name, type, as = name, fps = 20) {
  const c = clips[name], n = Math.max(4, Math.round(c.duration * fps)), F = [];
  for (let i = 0; i < (c.loop ? n : n + 1); i++) {
    const u = i / n, f = clone(sampleGlb(c, rig, u * c.duration));
    f.c[0] = c.contact ? +inContact(c.contact.l, u) : 1; f.c[1] = c.contact ? +inContact(c.contact.r, u) : 1;
    f.root = [0, 0, 0];
    f.v = [Math.sin(c.heading || 0) * (c.speed || 0), Math.cos(c.heading || 0) * (c.speed || 0)];
    F.push(f);
  }
  return add({ meta: { name: as, type, loop: !!c.loop, dur: c.duration, speed: c.speed || 0, dir: c.heading || 0, src: "characters/" + name }, frames: F });
}
for (const n of ["ready", "stance_receiver", "stance_lineman", "qb_set", "block"]) fromGlb(n, "idle", n, 10);
// Arm layers over any gait, and the throw and catch timed around `mark`.
for (const n of ["run_carry", "jog_hold", "throw", "catch"]) fromGlb(n, "layer", n, clips[n].loop ? 4 : 30);
const find = (n) => list.find((e) => e.meta.name === n).meta;
find("throw").mark = clips.throw.release;
find("catch").mark = clips.catch.catch;

function addCycle(...args) {
  const m = add(cycleEntry(...args));
  console.log(m.name.padEnd(22), m.speed.toFixed(2), "yd/s", (2 / m.dur).toFixed(2), "steps/s");
}
for (const r of CYCLES) {
  let c;
  if (r.shuffle) c = makeShuffle(ctx, sampleGlb(clips.ready, rig, 0), r.shuffle);
  else {
    const F = take(ctx, r.src), o = { ...r, to: Math.min(r.to ?? 1e9, F.length - 1) };
    c = makeLoop(ctx, F, findLoop(rig, F, o), r.heading || 0);
    smoothLoop(c, 1); labelContacts(ctx, c); style(ctx, c, r.style);
  }
  addCycle(r.name, c, r.src ? sourceName(r.src) : "authored");
  if (r.shuffle) addCycle(r.name.replace("_l", "_r"), mirrorCycle(c), "authored");
}
const authored = (row) => { const c = makeRun(ctx, row), n = c.frames.length; c.wins = [[0, c.duty * n], [n / 2, c.duty * n]]; return c; };
RUN.forEach((g, i) => addCycle(["trot", "jog", "run", "run_fast", "sprint8", "sprint", "sprint10"][i] ?? `run_${g.v}`, authored(g), "authored gait", "gait", 0));
DRIVE.forEach((g, i) => addCycle(i === 1 ? "drive" : `drive_${g.v}`, authored(g), "authored gait", "drive", 0));
addCycle("kick_slide", importCycle(ctx, clips.kick_slide), "characters/kick_slide", "kick");

function addShot(name, c, type, src, o) {
  for (const e of shotEntries(name, c, type, src, o)) {
    const m = add(e);
    if (m.use && !m.name.endsWith("~")) console.log(m.name.padEnd(22), type.padEnd(6), m.dur.toFixed(2), "s mid", m.mid, "turn", Math.round(m.turn * 57.3), "v", m.vin, "->", m.vout);
  }
}
for (const n in STARTS) addShot(n, { ...makeStart(ctx, n), full: true }, "start", "authored gait", { use: true });
for (const n in CUTS) addShot(n, { ...makeCut(ctx, n), full: true, vin: CUTS[n].vin }, "cut", "authored gait", { use: true });

// A few generated takes, as second versions for some players.
for (const e of generatedEntries(ctx, list)) { const m = add(e); if (!m.name.endsWith("~")) console.log(m.name.padEnd(22), m.type.padEnd(6), "alternate of", m.alt); }

// Captured one-shots. Stops and turns drive the state machine; the rest only
// feed motion matching.
for (const t of TAKES) {
  let c = dressTake(ctx, prepare(take(ctx, t.src), t), t);
  c = resample(quicken(ctx, c, { stretch: 1.08, rate: t.rate ?? (t.type === "free" ? 1.05 : 1.12) }), t.use ? 40 : 30);
  addShot(t.src, c, t.type, sourceName(t.src), { use: t.use, mirror: t.type !== "start" && (t.type !== "stop" || t.use) });
}

const buf = repackLibrary(list, rig.rest);
fs.writeFileSync(out, Buffer.from(buf));
console.log(`${list.length} clips, ${(buf.byteLength / 1e6).toFixed(2)} MB`);
