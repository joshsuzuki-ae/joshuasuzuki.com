// Compares the shipped Gameday animation with a contact approach on the
// same recorded snaps, at scale 1 and 60 Hz.
//
//   node qb/gfx/explore/contact/tools/shipped.mjs [approach=keyed] [--rec file] [--json out]
//     [--other <repo checkout with another Gameday>]
//     [--only falls|blocks] [--meter meter.js] [--vision]
//
// Each snap is re-simulated as record.mjs played it (any mismatch stops the
// run) and animated from its first frame. --vision hides defenders outside
// the quarterback's sight as the game does; the recordings never turn that
// sight, so by default everyone stays drawn.
//
// The main table reads both systems onto one set of joints and scores them
// the same way (shipped/neutral.mjs) over the approach's window. "On the
// ground" means the middle of the trunk is within 50 cm (carrier) or 60 cm
// (tackler) of the turf; travel is how far the hips end from where they were
// at contact. `other` is Gameday from another checkout, on this one's
// simulation. --meter feeds an outside activity meter.
//
// Read with care: one set of capsule sizes cannot fit both meshes exactly;
// the approaches were tuned against the new rig's capsules, so they gain
// from any similar overlap measure; Gameday normally draws men at 1.14x and
// solves all 22 together; its per-pair cost includes a share of that work.
import fs from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import * as Harness from "../harness.js";
import { fromRecording } from "../scenarios.js";
import * as Approaches from "../approaches/index.js";
// The harness needs its clips; this is the one other module of the prototype used.
import { clips as loadClips } from "./load.mjs";
import { DT, snapKey, createReplay, locate, align } from "./shipped/replay.mjs";
import { loadGameday, createDriver } from "./shipped/gameday.mjs";
import { EARLY, rigKnown, fromRig, fromSkin, neutral } from "./shipped/neutral.mjs";
import { mapped, playbackWorks } from "./shipped/mapped.mjs";
import { loadMeter, meterRig } from "./shipped/activity.mjs";

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i < 0 ? null : args.splice(i, 2)[1]; };
const recFile = opt("--rec"), jsonOut = opt("--json"), other = opt("--other"), only = opt("--only"), meterFile = opt("--meter");
const vision = args.includes("--vision");
if (vision) args.splice(args.indexOf("--vision"), 1);
const name = args[0] || "keyed";
if (!Approaches.APPROACHES[name] || args.length > 1 || (only && !["falls", "blocks"].includes(only))) {
  console.error(`usage: shipped.mjs [${Object.keys(Approaches.APPROACHES).join("|")}] [--rec file] [--json out] [--other dir] [--only falls|blocks] [--meter meter.js] [--vision]`);
  process.exit(2);
}
const approach = Approaches.APPROACHES[name];

const rec = JSON.parse(fs.readFileSync(recFile || new URL("./recorded.json", import.meta.url)));
const recs = [...rec.blocks, ...rec.tackles], scs = fromRecording(rec);
assert.equal(scs.length, recs.length, "fromRecording() no longer gives one scenario per recording");

const games = [{ name: "shipped", G: await loadGameday(fileURLToPath(new URL("../../../../../", import.meta.url))) }];
if (other) games.push({ name: "other", G: await loadGameday(other) });
const clips = await loadClips();
if (Approaches.init) await Approaches.init();
const systems = [name, ...games.map((g) => g.name)];

const snaps = new Map();
recs.forEach((r, i) => {
  const c = { r, sc: scs[i], fall: !r.lead, res: {} };
  if ((only === "falls" && !c.fall) || (only === "blocks" && c.fall)) return;
  const k = snapKey(r.key);
  if (!snaps.has(k)) snaps.set(k, []);
  snaps.get(k).push(c);
});
assert(snaps.size, "no recordings to run");
const cases = [...snaps.values()].flat(), meters = {};
const meterFor = (n, mode = "pair") => (meters[`${n} ${mode}`] ||= loadMeter(meterFile));
const metered = (c) => meterFile && !c.fall && c.sc.builds.every((b) => b === "lineman");
const score = (c, frames, existing, more = {}) => ({
  neutral: neutral(c.sc, frames), ...(c.fall ? { early: neutral(c.sc, frames, { until: EARLY }) } : {}), existing, ...more,
});

// Warm up timing.
for (const kind of ["block", "tackle", "sack"]) { const c = cases.find((c) => c.sc.kind === kind); if (c) Harness.run(c.sc, approach, clips); }
let canMap = true, samples = 0;
const tried = new Set();

// Animates one snap from its start and records every case on it.
function animate(G, sys, key, L, loc) {
  const R = createReplay(key), s = R.s;
  const D = createDriver(G, R, { scale: 1, vision, watch: L.flatMap((c) => c.r.ids) });
  for (const c of L) Object.assign(c, { out: [], feed: metered(c) ? meterFor(sys).pair() : null, facts: {} });
  const whole = meterFile && L.some((c) => !c.fall) ? meterFor(sys, "whole snaps") : null;
  if (whole) whole.native.start(key);
  const stop = Math.max(whole ? loc.total - 1 : 0, ...L.map((c) => c.off + c.frames.at(-1).i));
  let n = -1, tick = 0;
  D.update(s, 1);
  while (n < stop) {
    if (!R.done) R.step();
    const now = 1 + ++tick * DT, F = D.update(s, now);
    if (whole) whole.native.frame(F);
    if (s.phase === "presnap") continue;
    n++;
    const byId = new Map(F.list.map((it) => [it.p.id, it]));
    for (const c of L) {
      const f = c.frames[n - c.off - c.frames[0].i];
      if (!f) continue;
      const it = c.r.ids.map((id) => byId.get(id));
      const live = f.i < c.sc.end;
      // The simulation did what it did when first replayed.
      c.r.ids.forEach((id, k) => {
        const m = (k ? c.sc.b : c.sc.a)[f.i];
        assert(Math.abs(m.x - s.byId[id].x) < 0.002 && Math.abs(m.y - s.byId[id].y) < 0.002, `${c.r.key}: animated replay left the recording`);
      });
      // The two men's own posing plus their share of what is done for all.
      const ms = c.r.ids.reduce((a, id) => a + (F.each.get(id) || 0), 0) + (2 * (F.ms - F.own)) / F.list.length;
      const g = { i: f.i, t: f.t, inside: f.inside, wasIn: f.wasIn, ms, all: F.ms, bodies: null, skins: null };
      c.out.push(g);
      if (c.fall && f.i === c.sc.start) {
        const plan = G.M.tacklePlan ? G.M.tacklePlan(s, F.ctx.fallers) : null, fallers = [...(F.ctx.fallers || [])];
        Object.assign(c.facts, { result: s.result.kind, fallers, tackler: plan ? plan.tackler : fallers[1] || null, planned: !!plan, back: plan ? !!plan.back : null, rise: it.map((x) => (x && G.M.upTimes && fallers.includes(x.p.id) ? G.M.upTimes(x.pose, x.p.id).rise : null)) });
      }
      if (!it[0] || !it[1]) continue;
      if (c.feed && f.inside && live) c.feed(it.map((x) => x.J), f.t);
      const sk = G.skin.pose(it, 1);
      g.skins = c.r.ids.map((id) => sk.get(id));
      g.bodies = g.skins.map(fromSkin);
      if (c.fall && f.i === c.sc.start + 27) c.facts.made = c.r.ids.map((id) => D.captured.made(id));
    }
  }
  for (const c of L) {
    const inside = c.out.filter((f) => f.inside), hidden = inside.filter((f) => !f.bodies).length;
    const existing = canMap && !hidden ? mapped(c.sc, c.out, c.template, clips) : null;
    c.res[sys] = score(c, c.out, existing, { hidden, msAll: inside.reduce((a, f) => a + f.all, 0) / Math.max(1, inside.length) });
    if (c.fall) {
      const F = (c.res[sys].fall = c.facts), m = c.res[sys].neutral;
      F.status = !F.fallers.includes(c.r.ids[0]) || m.downTime === null ? "no fall" : !F.tackler ? "falls alone" : F.tackler !== c.r.ids[1] ? "other tackler" : "same pair";
    }
    c.out = null;
  }
}

let done = 0;
for (const [key, L] of snaps) {
  const loc = locate(key, L.map((c) => c.r));
  samples += loc.samples;
  for (const c of L) {
    c.off = align(c.sc, c.r, loc.at.get(c.r));
    const r = Harness.run(c.sc, approach, clips);
    if (canMap && !tried.has(c.fall)) {
      tried.add(c.fall);
      assert(rigKnown(r.frames[0].poses[0]), "the contact rig has changed; update RIG in tools/shipped/neutral.mjs");
      canMap = playbackWorks(c.sc, r, clips);
      if (!canMap) { console.error("note: the harness alters played-back poses; leaving out its metrics on shipped poses"); for (const o of cases) for (const g of games) if (o.res[g.name]) o.res[g.name].existing = null; }
    }
    c.res[name] = score(c, r.frames.map((f) => ({ ...f, bodies: f.poses.map(fromRig) })), r.stats);
    c.frames = r.frames.map(({ poses, ...f }) => f);
    c.template = r.frames[0].poses;
    if (metered(c)) meterRig(meterFor(name), c.sc, approach, clips);
  }
  for (const g of games) animate(g.G, g.name, key, L, loc);
  if (++done % 10 === 0) console.error(`${done}/${snaps.size} snaps`);
}

// ---- Report.
const avg = (L, f) => { const v = L.map(f).filter((x) => typeof x === "number" && Number.isFinite(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const mean = (L, part) => { const K = new Set(L.flatMap((x) => Object.keys(x[part] || {}))); return Object.fromEntries([...K].map((k) => [k, avg(L, (x) => x[part] && x[part][k])]).filter(([, v]) => v !== null)); };
const summary = {};
for (const kind of ["tackle", "sack", "block"]) {
  const L = cases.filter((c) => c.sc.kind === kind);
  if (!L.length) continue;
  summary[kind] = {};
  for (const sys of systems) {
    const R = L.map((c) => c.res[sys]);
    const o = (summary[kind][sys] = { n: R.length, neutral: mean(R, "neutral") });
    if (kind !== "block") o.early = mean(R, "early");
    if (R.some((x) => x.existing)) o.existing = mean(R, "existing");
    if (sys === name) continue;
    o.msAll = avg(R, (x) => x.msAll);
    o.hiddenFrames = R.reduce((a, x) => a + x.hidden, 0);
    if (kind !== "block") { o.status = {}; for (const x of R) o.status[x.fall.status] = (o.status[x.fall.status] || 0) + 1; }
  }
}

const pct = (v) => (v * 100).toFixed(1) + "%", d0 = (v) => v.toFixed(0), d1 = (v) => v.toFixed(1), d2 = (v) => v.toFixed(2), d3 = (v) => v.toFixed(3);
const COMMON = [["coreDeep", "trunk overlap >5cm", pct], ["coreMax", "trunk max cm", d1], ["heldCore", "trunk, from .25s", pct], ["limbDeep", "limb overlap >6cm", pct], ["heldLimb", "limb, from .25s", pct], ["limbMax", "limb max cm", d1], ["pops", "pops/s", d1], ["popMax", "largest pop cm", d1], ["touch", "hands on", pct], ["drift", "drift cm", d0], ["driftMax", "drift max cm", d0]];
const LATE = ["popsLate", "pops/s from .25s", d1];
const FALLS = [["bothDown", "both went down", pct], ["downTime", "carrier down at s", d2], ["downTimeB", "tackler down at s", d2], ["travel", "carrier travel cm", d0], ["travelB", "tackler travel cm", d0], ["bothDownEnd", "both down at end", pct]];
const COST = [["ms", "ms per frame", d3], ["msP95", "ms p95", d3], ["msFirst", "ms first frame", d2]];
const table = (title, o, part, cols) => {
  if (!systems.some((s) => o[s][part])) return;
  console.log(`\n${title}\n${"".padEnd(20)}${systems.map((s) => s.padStart(10)).join("")}`);
  for (const [k, label, f] of cols) console.log(label.padEnd(20) + systems.map((s) => { const v = o[s][part]?.[k]; return (v === undefined ? "-" : f(v)).padStart(10); }).join(""));
};
console.log(`${snaps.size} snaps replayed, ${samples} recorded samples matched.`);
for (const [kind, o] of Object.entries(summary)) {
  const n = o[name].n, fall = kind !== "block";
  table(`== ${kind} (${n}), shared joints and capsules, whole window`, o, "neutral", [...COMMON.slice(0, 3), ["thinCore", "trunk, 85% girth", pct], ["axisMin", "closest spines cm", d0], ...COMMON.slice(3, 6), ["thinLimb", "limb, 85% girth", pct], COMMON[6], LATE, ...COMMON.slice(7), ...(fall ? FALLS : []), ...COST]);
  for (const g of games) console.log(`${g.name}: ${d2(o[g.name].msAll)} ms for all 22 men` + (fall ? "; " + Object.entries(o[g.name].status).map(([k, v]) => `${k} ${v}`).join(", ") : "") + (o[g.name].hiddenFrames ? `; ${o[g.name].hiddenFrames} frames with a man hidden` : ""));
  if (fall) table(`-- ${kind}, first ${EARLY} s (before shipped men get up)`, o, "early", [...COMMON.slice(0, 7), LATE, ...COMMON.slice(7), ...FALLS.slice(0, 5)]);
  // Pops on played-back poses would count the cut from the harness's run-up, so they are left to the shared table.
  table(`-- ${kind}, metrics.js (Gameday joints placed on this rig)`, o, "existing", [...COMMON.filter((c) => !c[0].startsWith("pop")), ["floor", "below floor cm", d1], ...(fall ? [["down", "carrier hips at end", d0], ["downB", "tackler hips at end", d0]] : [])]);
}
const meterOut = {};
for (const k of [...systems.map((s) => `${s} pair`), ...systems.map((s) => `${s} whole snaps`)].filter((k) => meters[k])) {
  const m = meters[k];
  const o = (meterOut[k] = m.out());
  for (const g of ["OL", "DL"]) if (o[g]) console.log(`meter ${k.padEnd(20)} ${g} ` + Object.entries(o[g]).map(([a, v]) => `${a}=${v.toFixed(a === "secs" ? 1 : 3)}`).join(" "));
  console.log(`meter ${k.padEnd(20)} pops=${o.pops} closestHeads=${d2(o.minHead)} closestChests=${d2(o.minChest)}`);
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ approach: name, other, vision, summary, meter: meterOut, cases: cases.map((c) => ({ key: c.r.key, kind: c.sc.kind, ids: c.r.ids, builds: c.sc.builds, ...c.res })) }, (k, v) => (typeof v === "number" ? +v.toFixed(4) : v), 1));
