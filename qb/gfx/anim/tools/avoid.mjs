// How near teammates come to the quarterback with and without avoid.js,
// over the Daily first snaps or, with --harness, the recorded ones.
//   node --no-warnings tools/avoid.mjs [--n 225] [--part 0/3] [--hold] [--core] [--scale 1] [--list] [--json file] [--until 99]
//   HARNESS=<dir> node --no-warnings tools/avoid.mjs --harness [--n 12]
// --part takes a share of the snaps. --hold keeps the ball instead of
// throwing it on time. --core measures
// between the drawn hips and counts pops in the poses, which takes longer.
import fs from "node:fs";
import { setup, bytes, here, model } from "./load.mjs";
import { createDriver } from "../driver.js";
import { createCore, describeBuilds } from "../core.js";
import { fakeMate, fakeAt, onPurpose } from "../avoid.js";
import { parseLibrary } from "../locomotion/library.js";
import { P, toWorld } from "../skeleton.js";
import { parseClips } from "../../../js/gameday/captured.js";
import * as E from "../../../js/sim/engine.js";
import { KNOBS } from "../../../js/sim/knobs.js";
import { createGame, snapSetup } from "../../../js/sim/game.js";
import { resolveTheme } from "../../../js/render/teams.js";

const argv = process.argv.slice(2), has = (k) => argv.includes(k), flag = (k, d) => (has(k) ? argv[argv.indexOf(k) + 1] : d);
const [part, parts] = flag("--part", "0/1").split("/").map(Number);
const DT = E.DT, scale = +flag("--scale", 1), full = has("--core");
const r2 = (x) => +x.toFixed(2);

let clips, builds = null;
async function* dailies() {
  clips = parseClips(bytes(here("../../../js/gameday/assets/mocap.bin")));
  if (full) { const m = {}; for (const n of ["quarterback", "receiver", "lineman"]) m[n] = await model(n); builds = describeBuilds(m, parseLibrary(bytes(here("../locomotion/assets/locomotion.bin")))); }
  const dir = here("../../../data/first-snaps/"), all = [];
  for (const f of fs.readdirSync(dir).sort()) { const j = JSON.parse(fs.readFileSync(dir + f)); for (const book of Object.keys(j.books)) all.push({ date: f.replace(".json", ""), book, b: j.books[book] }); }
  const n = Math.min(all.length, +flag("--n", all.length));
  for (let k = part; k < n; k += parts) {
    const { date, book, b } = all[Math.floor((k * all.length) / n)], g = createGame("daily", KNOBS, { dateKey: date, prebuilt: b, playbook: book }), sc = b.scenarios[0], A = sc.analysis;
    const s = E.createSnap({ ...snapSetup(g, sc), playClock: 20 }); s.analysis = A; E.command(s, { type: "set" });
    const r = A.reads.find((x) => x.id === A.bestId) || A.reads[0];
    let i = 0, thrown = has("--hold");
    yield { id: `${date}~${book}`, theme: resolveTheme({ playbook: book, seedKey: g.seedKey, weather: g.weather, road: g.road }), frames: 480, next() {
      if (i++ === 12) E.command(s, { type: "snap" });
      if (!thrown && r && s.phase === "live" && s.t >= r.idealT - 1e-6) { thrown = true; E.command(s, { type: "throw", id: r.id, throwType: E.autoThrowType(s, s.byId[r.id]) }); }
      E.step(s, DT); return s;
    } };
  }
}
async function* recorded() {
  const T = await setup(); ({ clips, builds } = T);
  for (const s of T.snaps) { const sim = T.sim(s); yield { id: s.id, theme: s.meta.theme, frames: s.frames + 90, next: () => sim.advance() }; }
}

// The core has no switch of its own for this, so there it is compared
// with `clear` off, which differs from it otherwise only after the whistle.
const make = (theme, on) => (full ? createCore({ clips, theme, builds, clear: on }) : createDriver(clips, theme, true, on));
const PROBE = [4, 13, 23, 14, 24, 10, 20], NONE = [0, 0, 0, 0];
function pops(hist, m) {
  const h = hist.get(m.id) || []; hist.set(m.id, h);
  if (m.cut) h.length = 0;
  h.push(PROBE.map((b) => toWorld(m.frame, P(m.fk, b)))); if (h.length > 3) h.shift();
  if (h.length < 3) return [0, 0];
  const j = h[0].map((_, i) => 91.44 * Math.hypot(...[0, 1, 2].map((k) => h[2][i][k] - 2 * h[1][i][k] + h[0][i][k])));
  return [j[0] > 4.6 ? 1 : 0, Math.max(...j.slice(1)) > 12 ? 1 : 0];
}

const rows = [], T = { snaps: 0, moved: 0, men: 0, most: 0, fastest: 0, fed: 0, jolt: [0, 0], joltAt: "", wrong: 0, crowded: 0, relieved: 0, pops: { off: [0, 0], on: [0, 0] } };
for await (const S of has("--harness") ? recorded() : dailies()) {
  const off = make(S.theme, false), on = make(S.theme, true), men = new Map(), H = [new Map(), new Map()];
  let dead = 0;
  for (let i = 0; i < S.frames && dead < (full ? DT : 1.2); i++) {
    const s = S.next();
    if (s.t > +flag("--until", 99)) break;
    if (s.phase === "dead") dead += DT;
    const f = { state: s, theme: S.theme, now: (i + 1) * DT, lead: 0, cut: i === 0, scale, ballScale: 1.5 * scale };
    const a = off.update(f), b = on.update(f), A = a.list, B = b.list, live = b.play.phase !== "presnap" && b.play.phase !== "dead";
    const at = (d, it) => (full ? d.info.get(it.p.id).root : [it.x, it.y]);
    const gap = (d, x, y) => { const u = at(d, x), w = at(d, y); return Math.hypot(u[0] - w[0], u[1] - w[1]) / scale; };
    const qi = B.findIndex((it) => it.p === s.qb), mate = fakeMate(s);
    B.forEach((it, k) => {
      const p = it.p, o = A[k], v = it.avoid || NONE;
      // After the whistle clear.js may move others round where he is drawn.
      if ((p.side !== "O" || k === qi || p.pos === "OL" || p.routeKey === "mesh" || p.routeKey === "shovel") && (it.avoid || (live && Math.abs(it.x - o.x) + Math.abs(it.y - o.y) > 1e-9))) T.wrong++;
      if (p.side !== "O" || k === qi || p.pos === "OL") return;
      let m = men.get(p.id); if (!m) men.set(p.id, (m = { who: `${S.id} ${s.dropKey} ${p.id} ${p.routeKey}`, fake: false, kept: false, off: 99, on: 99, offT: 0, onT: 0, most: 0, crowded: 0, last: NONE, way: null, pops: [[0, 0], [0, 0]] }));
      if (live) {
        const g0 = gap(a, o, A[qi]), g1 = gap(b, it, B[qi]);
        if (g0 < m.off) { m.off = g0; m.offT = s.t; m.kept = onPurpose(p, s); m.fake = p === mate && fakeAt(s); m.kind = `${s.phase} ${o.pose.engaged || o.pose.handTarget ? "engaged" : o.pose.kind} ${p.status}`; }
        if (g1 < m.on) { m.on = g1; m.onT = s.t; m.now = `${s.phase} ${it.pose.engaged || it.pose.handTarget ? "engaged" : it.pose.kind} ${p.status}`; }
      }
      const l = Math.hypot(v[0], v[1]) / scale, st = [(v[0] - m.last[0]) / scale, (v[1] - m.last[1]) / scale];
      m.most = Math.max(m.most, l); T.most = Math.max(T.most, l); T.fastest = Math.max(T.fastest, Math.hypot(st[0], st[1]) / DT); T.fed = Math.max(T.fed, Math.hypot(v[2], v[3]) / scale);
      // Jolt: change in cm of a frame's step in all that moves him off
      // where the simulation has him from the quarterback, [off, on].
      const way = [o, it].map((x, w) => { const q = (w ? B : A)[qi]; return [(x.x - q.x - p.x + s.qb.x) / scale, (x.y - q.y - p.y + s.qb.y) / scale]; });
      if (live && !b.cut && (l > 0 || m.way)) {
        const W = (m.way ||= []); W.push(way); if (W.length > 3) W.shift();
        if (W.length === 3 && l > 0) for (let w = 0; w < 2; w++) { const j = 91.44 * Math.hypot(...[0, 1].map((c) => W[2][w][c] - 2 * W[1][w][c] + W[0][w][c])); if (j > T.jolt[w]) { T.jolt[w] = j; if (w) T.joltAt = `${m.who} ${r2(s.t)}`; } }
      } else m.way = null;
      m.last = v;
      if (l > 0.05 && live) for (let j = 0; j < B.length; j++) {
        if (j === k || j === qi || Math.abs(B[j].x - it.x) > 2) continue;
        const was = gap(a, o, A[j]) < 0.55, is = gap(b, it, B[j]) < 0.55;
        if (is && !was) { T.crowded++; m.crowded++; m.near = B[j].p.id; } else if (was && !is) T.relieved++;
      }
      if (full && live) [a, b].forEach((d, w) => { const c = pops(H[w], d.men.find((x) => x.id === p.id)); m.pops[w][0] += c[0]; m.pops[w][1] += c[1]; });
    });
  }
  T.snaps++;
  const all = [...men.values()], moved = all.filter((m) => m.most > 0.05);
  if (moved.length) T.moved++;
  T.men += moved.length;
  for (const m of moved) for (let c = 0; c < 2; c++) { T.pops.off[c] += m.pops[0][c]; T.pops.on[c] += m.pops[1][c]; }
  for (const m of all) if (m.off < 1.5 || m.most > 0.05) { delete m.last; delete m.way; rows.push(m); }
}
function spread(name, L) {
  const out = { n: L.length };
  for (const k of ["off", "on"]) {
    const v = L.map((m) => m[k]).sort((x, y) => x - y), q = (f) => r2(v[Math.min(v.length - 1, Math.floor(f * v.length))]);
    out[k] = v.length ? { min: q(0), p10: q(0.1), p25: q(0.25), p50: q(0.5), p90: q(0.9), "<0.5": v.filter((x) => x < 0.5).length, "<0.7": v.filter((x) => x < 0.7).length, "<0.85": v.filter((x) => x < 0.85).length } : {};
  }
  console.log(name, JSON.stringify(out));
}
const free = rows.filter((m) => !m.kept && m.off < 1.1);
spread("all within 1.1", free); spread("passing", free.filter((m) => !m.fake)); spread("fake", free.filter((m) => m.fake)); spread("on purpose", rows.filter((m) => m.kept));
if (!full) delete T.pops;
console.log(JSON.stringify({ ...T, most: r2(T.most), fastest: r2(T.fastest), fed: r2(T.fed), jolt: T.jolt.map(r2), movedButClear: rows.filter((m) => m.off >= 1.05 && m.most > 0.2).length }));
if (has("--json")) fs.writeFileSync(flag("--json"), JSON.stringify({ T, rows }));
if (has("--list")) for (const m of rows.filter((m) => !m.kept && (m.off < 1.1 || m.most > 0.05))) console.log(m.who, m.fake ? "FAKE" : "", r2(m.off), "@", r2(m.offT), m.kind, "->", r2(m.on), "@", r2(m.onT), m.now, "most", r2(m.most), m.crowded ? `${m.near}:${m.crowded}` : "");
