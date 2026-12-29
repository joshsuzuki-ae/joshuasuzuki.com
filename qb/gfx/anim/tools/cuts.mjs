// How well the cut locomotion picks matches the turn the player goes on to
// make, with and without reading receivers' routes. Drives the locomotion
// runtime straight from the simulated paths.
//   HARNESS=<dir> node --no-warnings tools/cuts.mjs [--n 60]
import fs from "node:fs";
import { setup } from "./load.mjs";
import { createAnimator } from "../locomotion/animator.js";
import { routeBreak } from "../route.js";
import { wrap } from "../locomotion/math.js";

const T = await setup();
const classOf = (t) => { const d = (Math.abs(t) * 180) / Math.PI; return d < 67.5 ? 45 : d < 115 ? 90 : 135; };
const res = {};
const tally = (k) => (res[k] ||= { cuts: 0, stops: 0, right: 0, always90: 0, wrongSide: 0, chosen: { 45: 0, 90: 0, 135: 0 }, made: { 45: 0, 90: 0, 135: 0 }, guided: 0, meanErrorDeg: 0 });

for (const s of T.snaps) {
  const sim = T.sim(s), men = new Map();
  for (let i = 0; i < s.frames; i++) {
    const st = sim.advance();
    if (st.phase !== "live" && st.phase !== "air") continue;
    for (const p of st.receivers || []) {
      let m = men.get(p.id);
      if (!m) men.set(p.id, (m = { dirs: [], shots: [], bend: {}, on: { yes: createAnimator(T.lib), no: createAnimator(T.lib, { route: false }), tape: createAnimator(T.lib) } }));
      m.dirs.push(Math.atan2(p.vy, p.vx));
      for (const k in m.on) {
        const a = m.on[k], was = a.state, route = k === "no" ? null : routeBreak(m.bend, p, st, k === "tape");
        a.update({ x: p.x, y: p.y, vx: p.vx, vy: p.vy, face: p.facing, flags: 0, route }, 1 / 60);
        if (a.state !== was && (a.state === "cut" || a.state === "stop")) m.shots.push({ k, at: m.dirs.length - 1, mode: a.state, yaw: a.sel.st.c.yaw, guided: !!route });
      }
    }
  }
  for (const m of men.values()) for (const c of m.shots) {
    const o = tally(c.k);
    if (c.mode === "stop") { o.stops++; continue; }
    const a = Math.max(0, c.at - 18), b = Math.min(m.dirs.length - 1, c.at + 36);
    if (b - c.at < 18) continue;
    const made = wrap(m.dirs[b] - m.dirs[a]), want = classOf(made), got = classOf(c.yaw);
    o.cuts++; o.meanErrorDeg += (Math.abs(Math.abs(made) - Math.abs(c.yaw)) * 180) / Math.PI; o.chosen[got]++; o.made[want]++;
    if (c.guided) o.guided++;
    if (want === 90) o.always90++;
    if (made * c.yaw < 0 && Math.abs(made) < 2.6) o.wrongSide++;
    else if (want === got) o.right++;
  }
}
const out = { snaps: T.snaps.length, withoutRoute: res.no, withRoute: res.yes, withRouteReadAsOnReplay: res.tape };
for (const o of Object.values(res)) o.meanErrorDeg = +(o.meanErrorDeg / Math.max(1, o.cuts)).toFixed(1);
console.log(JSON.stringify(out, null, 1));
if (T.flag("--out")) fs.writeFileSync(T.flag("--out"), JSON.stringify(out, null, 1));
