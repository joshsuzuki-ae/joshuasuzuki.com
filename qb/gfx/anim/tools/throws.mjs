// Compares throws over the recorded snaps: the game's own, the
// quarterback's styled throws (qb-throw.js), and each baked clip given (the
// shipped one when none is).
//   HARNESS=<dir> node --no-warnings tools/throws.mjs [--n 60] [--no-game] [--load s] [--out r.json] [clip.js ...]
// --load shows each throw queued for that long before it, as when the
// quarterback has to turn to his receiver first.
import fs from "node:fs";
import path from "node:path";
import { setup, imp } from "./load.mjs";
import { P, Q, toWorld, toLocal } from "../skeleton.js";
import { sub, dist, qv, LEFT } from "../vec.js";
import { releaseLag, isFlip } from "../../../js/gameday/motion.js";
import BAKED from "../throw-clip.js";

const T = await setup();
const files = process.argv.slice(2).filter((a) => a.endsWith(".js"));
const cands = [...(process.argv.includes("--no-game") ? [] : [["game", false]]), ["qb", true], ...(files.length ? await Promise.all(files.map(async (f) => [path.basename(f, ".js"), (await imp(f)).default])) : [["clip", BAKED]])];
const lead = +T.flag("--load", 0);
const CM = 91.44, say = (r) => (r * 180) / Math.PI, wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const ends = [10, 20, 14, 24];
const out = {};
for (const [name, passer] of cands) {
  const R = { throws: 0, played: 0, cutShort: 0, early: 0, loaded: 0, markMissMs: 0, entry: 0, follow: 0, popsIn: 0, popsOut: 0, frozen: 0, twist: 0, heldOut: 0, down: 0, held: 0, slid: 0, steps: 0, gap: 0, atHand: 0 };
  const why = {}, kinds = {};
  for (const s of T.snaps) {
    const sim = T.sim(s), core = T.core(s, { passer }), cmd = lead > 0 && (s.commands || []).find((c) => c.type === "throw" && c.id);
    let h = [], lag = -1, aim = 0, low = null, last = null, frozen = 0, run = 0, done = false, twist = 0, outT = 0, active = false, hit = false, trail = [], loaded = false;
    for (let i = 0; i < s.frames + 90; i++) {
      const st = sim.advance();
      const fake = cmd && st.phase === "live" && !st.throwQueue && i < cmd.frame && i >= cmd.frame - lead * 60;
      if (fake) st.throwQueue = { id: cmd.id, t0: st.t - (i - cmd.frame) / 60 - lead };
      const d = core.update({ state: st, now: (i + 1) / 60, cut: i === 0, ballScale: 1.5 });
      if (fake) st.throwQueue = null;
      const m = core.men.get(st.qb.id), I = m.intent, W = (b) => toWorld(m.frame, P(m.fk, b)), now = ends.map(W);
      const ti = st.throwInfo, gone = ti && st.phase !== "live" && !isFlip(st);
      let j = 0, ja = 0;
      if (h.length === 2) for (let k = 0; k < 4; k++) {
        const e = Math.hypot(...[0, 1, 2].map((c) => now[k][c] - 2 * h[1][k][c] + h[0][k][c])) * CM;
        j = Math.max(j, e); if (k < 2) ja = Math.max(ja, e);
      }
      const before = h.at(-1);
      h.push(now); if (h.length > 2) h.shift();
      const info = d.info.get(m.id);
      if (!gone) {
        if (m.pass && m.pass.on && I.kind !== "load") R.early++;
        if (I.kind === "load" && m.pass && m.pass.on && !loaded) { loaded = true; R.loaded++; }
        if (I.kind === "load") R.gap = Math.max(R.gap, dist(info.ball, info.hands[1]) / info.ballSize);
        trail.push(j); if (trail.length > Math.max(8, lead * 60 + 2)) trail.shift();
        continue;
      }
      if (lag < 0) {
        lag = releaseLag(st.ball); const to = st.ball.target || ti.aim || st.byId[ti.targetId];
        aim = Math.atan2(to.y - m.frame.y, to.x - m.frame.x); R.throws++;
        for (const e of trail) { R.entry = Math.max(R.entry, e); if (e > 12) R.popsIn++; }
      }
      const t = st.t - ti.t - lag + d.ctx.deadFor;
      if (t < 0.02) R.gap = Math.max(R.gap, dist(info.ball, info.hands[1]) / info.ballSize);
      if (m.qb && active && (m.pass.spent || (!m.qb.want && m.qb.th && !m.qb.th.done)) && !done) { done = true; R.cutShort++; why[I.kind] = (why[I.kind] || 0) + 1; }
      if (m.pass && m.pass.on && m.pass.gone) {
        if (!active) { active = true; R.played++; if (m.qb && m.pass.kind) kinds[m.pass.kind] = (kinds[m.pass.kind] || 0) + 1; }
        if (t >= 0 && t < 0.02) R.markMissMs = Math.max(R.markMissMs, Math.abs(m.pass.t - m.pass.clip.mark - t) * 1000);
        if (m.pass.spent && !done) { done = true; R.cutShort++; why[I.kind] = (why[I.kind] || 0) + 1; }
      }
      if (t < 0.08) { R.entry = Math.max(R.entry, ja); if (j > 12) R.popsIn++; } else { R.follow = Math.max(R.follow, j); if (j > 12) R.popsOut++; }
      const F = { x: m.frame.x, y: m.frame.y, face: aim, k: 1 }, rel = sub(toLocal(F, now[1]), toLocal(F, W(18)));
      if (!hit && t > -1e-4) {
        hit = true; R.atHand += now[1][2];
      }
      if (last && t > 0) {
        const v = dist(rel, last) * 60;
        if (v < 0.25 && t < 0.9) { run += 1 / 60; frozen = Math.max(frozen, run); } else run = 0;
        if (low === null && rel[1] < -0.2) low = t;
        if (rel[1] > -0.35 && Math.hypot(rel[0], rel[2]) > 0.4 && t < 0.8) outT += 1 / 60;
      }
      if (t > 0) {
        const l = qv(Q(m.fk, 4), LEFT), yaw = say(wrap(m.frame.face - Math.atan2(l[2], l[0]) - aim));
        twist = Math.max(twist, Math.abs(yaw));
        // Travel of a foot while it is down.
        for (let k = 2; k < 4; k++) if (now[k][2] < m.sk.sides[0].ankle * m.frame.k + 0.03) { R.slid += Math.hypot(now[k][0] - before[k][0], now[k][1] - before[k][1]) * 60 * CM; R.steps++; }
      }
      last = rel;
      if (t > 1.2) break;
    }
    if (lag >= 0) { R.frozen += frozen; R.twist += twist; R.heldOut += outT; if (low !== null) { R.down += low; R.held++; } }
  }
  const n = R.throws || 1, r1 = (x, k = 1) => +(x).toFixed(k);
  out[name] = {
    throws: R.throws, played: R.played, cutShort: R.cutShort, ...(Object.keys(why).length ? { why } : {}), ...(Object.keys(kinds).length ? { styles: kinds } : {}), loaded: R.loaded, startedEarly: R.early, releaseMissMs: r1(R.markMissMs, 2),
    entryJerkMaxCm: r1(R.entry), entryPops12: R.popsIn, followJerkMaxCm: r1(R.follow), followPops12: R.popsOut,
    handAtReleaseYd: r1(R.atHand / n, 2), ballToPalmMax: r1(R.gap, 2),
    handDownAfterS: r1(R.down / (R.held || 1), 2), handHeldOutS: r1(R.heldOut / n, 2), stillestStretchS: r1(R.frozen / n, 2), chestTurnMaxDeg: r1(R.twist / n, 0), footSlideCmS: r1(R.slid / (R.steps || 1)),
  };
  console.log(name, JSON.stringify(out[name]));
}
if (T.flag("--out")) fs.writeFileSync(T.flag("--out"), JSON.stringify(out, null, 1));
