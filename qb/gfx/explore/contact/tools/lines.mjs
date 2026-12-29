// Plays simulated snaps and checks each fall against the lines the result
// depends on, with and without the limits.
//   node --no-warnings qb/gfx/explore/contact/tools/lines.mjs [days=12] [from=0]
import fs from "node:fs";
import { createReplay } from "./shipped/replay.mjs";
import { createContact } from "../index.js";
import { keyed, warmUp } from "../approaches/keyed.js";
import { LIB } from "../approaches/keyed/store.js";
import { buildOf, findTackle, boundsOf, snapSeed } from "../sim-adapter.js";
import { hash } from "../math.js";
import { B } from "../rig.js";

warmUp();
const dir = new URL("../../../../data/first-snaps/", import.meta.url);
const days = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).slice(+(process.argv[3] || 0)).slice(0, +(process.argv[2] || 12));
const m = (p) => ({ x: p.x, y: p.y, vx: p.vx || 0, vy: p.vy || 0, yaw: p.facing });
const T = { falls: 0, near: 0, fitted: 0, pushed: 0, maxPush: 0, before: 0, after: 0, restBefore: 0, restAfter: 0, worstMs: 0, used: {} };
let avoid;
for (const day of days) for (const [book, B0] of Object.entries(JSON.parse(fs.readFileSync(new URL(day, dir))).books)) for (let i = 0; i < B0.scenarios.length; i++) for (const mode of ["throw", "hold"]) {
  const key = `${day.slice(0, 10)}/${book}/${i}/${mode}`, R = createReplay(key), s = R.s;
  let last;
  while (!R.done) { last = new Map([...s.offense, ...s.defense].map((p) => [p.id, m(p)])); R.step(); }
  const t = findTackle(s);
  if (!t) continue;
  const L = boundsOf(s), spec = { kind: t.kind, builds: [buildOf(t.a), buildOf(t.b)], seed: hash(snapSeed(s) + key), a: last.get(t.a.id), b: last.get(t.b.id), avoid };
  const out = (y) => y - 0.16 < L.lo || y + 0.16 > L.hi;
  const play = (bounds) => {
    const t0 = performance.now(), c = createContact(keyed, { ...spec, bounds }), ms = performance.now() - t0;
    let any = false;
    for (let n = 0; n < 150; n++) { c.step(spec.a, spec.b); if (n >= 24 && out(c.poses[0].p[B.socket_ball][1])) any = true; }
    return { c: c.core, ms, any, rest: out(c.poses[0].p[B.socket_ball][1]) };
  };
  const A = play(null), Z = play(L);
  avoid = Z.c.clip;
  T.falls++; if (spec.a.y - L.lo < 3 || L.hi - spec.a.y < 3) T.near++;
  T.before += A.any; T.after += Z.any; T.restBefore += A.rest; T.restAfter += Z.rest;
  if (A.c.clip !== Z.c.clip || A.c.scale !== Z.c.scale || A.c.mirrored !== Z.c.mirrored || Z.c.push) T.fitted++;
  if (Z.c.push) { T.pushed++; T.maxPush = Math.max(T.maxPush, +Math.abs(Z.c.push).toFixed(2)); if (Math.abs(Z.c.push) > 0.8 || process.env.V) console.log(key, Z.c.clip, Z.c.push.toFixed(2), s.los, s.togo, s.result.yards, spec.a.y.toFixed(2)); }
  T.worstMs = Math.max(T.worstMs, +Z.ms.toFixed(1));
  if (LIB[Z.c.clip].family) T.used[Z.c.clip] = (T.used[Z.c.clip] || 0) + 1;
}
console.log(JSON.stringify(T));
