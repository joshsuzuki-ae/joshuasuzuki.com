// Checks the director on whole simulated snaps: the same play gives the
// same recording, held frames change nothing, any recorded moment can be
// shown again in any order, handovers into a fall do not jump, and the
// ball stays on the side of each line the result put it.
//   node --no-warnings qb/gfx/explore/contact/tools/director.mjs
import fs from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { clips as load } from "./load.mjs";
import { createReplay, DT } from "./shipped/replay.mjs";
import { createDirector, rescale } from "../director.js";
import { createLoco } from "../loco.js";
import { createContact } from "../index.js";
import { Pose, B } from "../rig.js";
import { buildOf, findTackle, snapSeed } from "../sim-adapter.js";
import { createAnticipation, anticipate, threat, applyEdit } from "../overlay.js";
import { lyingPoints } from "../replay.js";
import { APPROACHES, init } from "../approaches/index.js";

const clips = await load();
await init();
const keyed = APPROACHES.keyed, memory = {};
const JOINTS = [1, 4, 6, 9, 10, 13, 14, 19, 20, 23, 24];
const total = { snaps: 0, falls: 0, kinds: {}, clips: {}, jump: 0, pops: 0, worstSeek: 0, ms: 0, frames: 0, worstMs: 0, rows: 0 };

const digest = (rec) => { const h = createHash("sha1"); for (const tr of rec.tracks) { h.update(`${tr.id}${tr.from}${tr.kind}`); for (const r of tr.rows) h.update(new Uint8Array(r.buffer)); } return h.digest("hex"); };

function play(key, { pause = false, watch = false } = {}) {
  const R = createReplay(key), s = R.s, men = new Map();
  for (const p of [...s.offense, ...s.defense]) men.set(p.id, { L: createLoco(clips, buildOf(p)), h: [] });
  const dir = createDirector(keyed, { clips, clock: true });
  let dead = 0, n = 0, hit = null;
  const poseOf = (id, o) => { const h = men.get(id).h; return h[(o.prior ? 1 : 0) + (o.ago ? 1 : 0)] || h[0]; };
  const drawn = [];
  while (dead < 2 && (!R.done || s.phase === "dead")) {
    const wasDead = s.phase === "dead";
    if (wasDead) dead += DT; else R.step();
    if (s.phase === "presnap") continue;
    for (const [id, m] of men) { const p = s.byId[id]; m.h = [m.L.update({ x: p.x, y: p.y, vx: p.vx || 0, vy: p.vy || 0, yaw: p.facing }, DT).clone(), m.h[0], m.h[1]]; }
    if (s.phase === "dead" && !wasDead) hit = findTackle(s);
    const t0 = performance.now(), out = dir.update(DT, s, poseOf, { deadFor: dead }), ms = performance.now() - t0;
    if (pause && n % 17 === 0) {
      const a = [...out.values()].map((P) => P.p[1].join());
      const again = dir.update(0, s, poseOf, { deadFor: dead });
      assert.deepEqual([...again.values()].map((P) => P.p[1].join()), a, "a held frame moved");
    }
    if (watch) {
      total.ms += ms; total.frames++; total.worstMs = Math.max(total.worstMs, ms);
      for (const P of out.values()) assert(P.p.every((v) => v.every(Number.isFinite)), `${key}: bad pose`);
      const now = new Map([...men].map(([id, m]) => [id, (out.get(id) || m.h[0]).clone()]));
      drawn.push({ t: dir.time, now, ids: [...out.keys()].filter((id) => dir.slots.get(id).mix > 0.999 || dir.slots.get(id).edit) });
      drawn[drawn.length - 1].base = new Map([...men].map(([id, m]) => [id, m.h[0]]));
      if (hit && dead < 0.5 && drawn.length > 2) for (const id of [hit.a.id, hit.b.id]) {
        const [a, b, c] = drawn.slice(-3).map((d) => d.now.get(id));
        for (const j of JOINTS) { const q = Math.hypot(...[0, 1, 2].map((k) => c.p[j][k] - 2 * b.p[j][k] + a.p[j][k])) * 91.44; total.jump = Math.max(total.jump, q); if (q > 4.6) total.pops++; }
      }
    }
    n++;
  }
  if (watch) {
    total.snaps++;
    for (const tr of dir.recording.tracks) { total.kinds[tr.kind] = (total.kinds[tr.kind] || 0) + 1; total.rows += tr.n; if (tr.role === "carrier") { total.falls++; total.clips[tr.clip] = (total.clips[tr.clip] || 0) + 1; } }
    if (hit) assert.equal(lyingPoints(dir.bodies).length, 12, `${key}: both bodies are reported down`);
    // Backwards, then in strides.
    const order = drawn.map((_, i) => i).reverse().filter((_, i) => i % 3 === 0).concat(drawn.map((_, i) => (i * 97) % drawn.length).slice(0, 40));
    for (const i of order) {
      const d = drawn[i], got = dir.slotsAt(d.t, (id) => d.base.get(id));
      for (const id of d.ids) {
        const g = got.get(id);
        assert(g, `${key}: ${id} missing at ${d.t}`);
        for (const j of JOINTS) total.worstSeek = Math.max(total.worstSeek, Math.hypot(...[0, 1, 2].map((k) => g.shown.p[j][k] - d.now.get(id).p[j][k])));
      }
    }
  }
  return { sum: digest(dir.recording), end: JSON.stringify([s.result, s.offense.map((p) => [p.x, p.y])]) };
}

const keys = ["2027-01-10/mcvay/0/hold", "2027-01-03/reid/0/throw", "2026-12-28/johnson/0/throw", "2027-01-04/shanahan/0/hold"];
const first = keys.map((k) => play(k, { watch: true }));
keys.slice(0, 2).forEach((k, i) => {
  const again = play(k, { pause: true });
  assert.equal(again.sum, first[i].sum, `${k}: not repeatable`);
  const R = createReplay(k);
  while (!R.done) R.step();
  assert.equal(JSON.stringify([R.s.result, R.s.offense.map((p) => [p.x, p.y])]), first[i].end, "simulation changed");
});
assert(total.worstSeek < 0.02, `replay differs by ${total.worstSeek}`);

// Mid-tick frames stay finite, with enlarged figures.
{
  const R = createReplay(keys[0]), dir = createDirector(keyed, { clips, scale: 1.14, memory: {}, between: true });
  const men = new Map([...R.s.offense, ...R.s.defense].map((p) => [p.id, createLoco(clips, buildOf(p))]));
  let n = 0;
  while (!R.done) {
    R.step();
    if (R.s.phase === "presnap") continue;
    for (const [id, L] of men) { const p = R.s.byId[id]; L.update({ x: p.x, y: p.y, vx: p.vx, vy: p.vy, yaw: p.facing }, DT); }
    for (const dt of n++ % 2 ? [DT * 0.6, DT * 0.4] : [DT]) for (const P of dir.update(dt, R.s, (id, o) => (o.ago ? null : rescale(men.get(id).pose, 1.14))).values()) assert(P.p[10].every(Number.isFinite) && P.k > 1.1);
  }
  // Easing into a recorded moment keeps their size.
  const under = (id) => rescale(men.get(id).pose, 1.14), tr = dir.recording.tracks.find((t) => t.k && t.n > 12);
  const eased = dir.slotsAt((tr.from + 9) * DT, under, 0.3).get(tr.id);
  assert(eased.w > 0 && eased.w < 1 && eased.shown.k === eased.pose.k, "an eased replay changes size");
  dir.reset();
  assert.equal(dir.recording.tracks.length, 0);
}

// Anticipation comes on for a hit that is coming and lets go when it is not.
{
  const c = { x: 0, y: 0, vx: 0, vy: 6 }, a = createAnticipation();
  let peak = 0, w = 0;
  for (let i = 0; i < 90; i++) {
    const t = i * DT, d = i < 30 ? { x: 0.3, y: 3.2 - t * 4, vx: 0, vy: 2 } : { x: 0.3 + t * 8, y: 1.5, vx: 8, vy: 2 };
    w = anticipate(a, threat(c, d), DT); peak = Math.max(peak, w);
  }
  assert(peak > 0.6 && w < 0.02, `anticipation ${peak} -> ${w}`);
  const P = createLoco(clips, "receiver").update({ x: 0, y: 0, vx: 0, vy: 5, yaw: 1.5 }, DT);
  for (const role of ["rush", "brace"]) {
    const Q = applyEdit(new Pose("receiver"), P, { role, w: 0.01, tx: 0.5, ty: 2, reach: role === "rush" ? 0.01 : 0 });
    assert(Q.p.every((v, i) => Math.hypot(v[0] - P.p[i][0], v[1] - P.p[i][1], v[2] - P.p[i][2]) < 0.02), "a faint edit moves the body");
  }
}

// Lines: move each recorded fall so that a line lies just beyond where the
// carrier was hit, or just behind him.
const recs = JSON.parse(fs.readFileSync(new URL("./recorded.json", import.meta.url))).tackles;
const m = (v) => ({ x: v[0], y: v[1], vx: v[2], vy: v[3], yaw: v[4] });
const far = (r, bounds, seed) => {
  const a = m(r.a.at(-1)), b = m(r.b.at(-1));
  const c = createContact(keyed, { kind: r.kind, builds: r.builds, seed, a, b, bounds });
  let lo = Infinity, hi = -Infinity; const late = [Infinity, -Infinity];
  for (let i = 0; i < 170; i++) {
    const y = c.step(a, b)[0].p[B.socket_ball][1];
    lo = Math.min(lo, y); hi = Math.max(hi, y);
    if (i > 24) { late[0] = Math.min(late[0], y); late[1] = Math.max(late[1], y); }
  }
  return { lo, hi, late };
};
const lines = { cases: 0, crossedBefore: 0, crossedAfter: 0, crossedAnyTime: 0 };
for (const r of recs) {
  const y = r.a.at(-1)[1], free = far(r, null, 3);
  for (const bounds of [0.3, 0.8, 1.5].flatMap((d) => [{ lo: -Infinity, hi: y + d }, { lo: y - d, hi: Infinity }])) {
    const edge = (q) => q[0] - 0.16 < bounds.lo || q[1] + 0.16 > bounds.hi;
    lines.cases++;
    if (edge(free.late)) lines.crossedBefore++;
    const got = far(r, bounds, 3);
    if (edge(got.late)) lines.crossedAfter++;
    if (edge([got.lo, got.hi])) lines.crossedAnyTime++;
  }
}
assert(snapSeed({ setup: { seed: 1 }, los: 20, togo: 10 }) !== snapSeed({ setup: { seed: 2 }, los: 20, togo: 10 }));
const { jump, ...rest } = total;
console.log(JSON.stringify({ ...rest, ms: +(total.ms / total.frames).toFixed(3), worstMs: +total.worstMs.toFixed(1), jumpCm: +jump.toFixed(1), lines }, null, 1));
assert.equal(lines.crossedAfter, 0);
