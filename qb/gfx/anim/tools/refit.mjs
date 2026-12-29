// Plays snaps on an altered skeleton beside the one it came from: longer
// legs, arms raised toward a T pose, bones in reverse order and the optional
// bones removed.
//   HARNESS=<dir> node --no-warnings tools/refit.mjs [--n 6] [--contact]
import { setup } from "./load.mjs";
import { loadContact } from "../bundled.js";
import { createCore, describeBuilds } from "../core.js";
import { B, P, SIDES, makeFK, fkOf, toWorld } from "../skeleton.js";
import { qa, qv, sub, len, FWD } from "../vec.js";

const T = await setup(), contact = process.argv.includes("--contact") ? await loadContact() : () => null;
const m0 = T.models.receiver.bones;
const W = {}, world = (i) => (m0[i].parent < 0 ? [...m0[i].at] : world(m0[i].parent).map((v, k) => v + m0[i].at[k]));
m0.forEach((b, i) => { const [x, y, z] = world(i), hip = world(m0.findIndex((o) => o.name === "thigh_l"))[1], a = world(m0.findIndex((o) => o.name === "foot_l"))[1]; W[b.name] = [x, y + 0.12 * Math.min(Math.max((y - a) / (hip - a), 0), 1), z]; });
SIDES.forEach((s, i) => {
  const o = W[`upperarm_${s}`], r = qa(FWD, (i ? -1 : 1) * 0.8);
  for (const n of ["lowerarm", "hand"]) W[`${n}_${s}`] = qv(r, sub(W[`${n}_${s}`], o)).map((v, k) => v + o[k]);
});
const keep = m0.map((_, i) => i).filter((i) => !/pad_|socket|fingers/.test(m0[i].name)).reverse();
const bones = keep.map((i) => {
  const b = m0[i], up = b.parent < 0 ? [0, 0, 0] : W[m0[b.parent].name];
  return { name: b.name, parent: keep.indexOf(b.parent), at: sub(W[b.name], up) };
});

const fk = makeFK();
const play = (builds) => {
  const sk = builds.receiver.sk;
  const out = { refitted: builds.receiver.lib !== T.lib, fit: +sk.fit.toFixed(3), playerFrames: 0, failures: 0, runners: 0, crouchedRunners: 0, ankleOverGround: 0, handBelowShoulder: 0, heldFrames: 0, maxBallFromPalmInBallLengths: 0 };
  for (const s of T.snaps) {
    const sim = T.sim(s), core = createCore({ clips: T.clips, theme: s.meta.theme, builds, contact: contact() });
    for (let i = 0; i < s.frames; i++) {
      const d = core.update({ state: sim.advance(), now: (i + 1) / 60, cut: i === 0, ballScale: 1.5 });
      for (const m of d.men) {
        out.playerFrames++;
        if (!m.fk.gp.every(Number.isFinite) || !m.pose.q.every(Number.isFinite)) { out.failures++; continue; }
        const z = (b) => toWorld(m.frame, P(m.fk, b))[2] / m.frame.k;
        if (process.argv.includes("--contact") && !core.contact) { out.failures++; continue; }
        if (m.owned > 0 && m.over && m.mix < 0.05) { out.lightOverlays = (out.lightOverlays || 0) + 1; out.handOffWithLightOverlay = Math.max(out.handOffWithLightOverlay || 0, len(sub(P(m.fk, B.hand_l), P(fkOf(sk, m.base, fk), B.hand_l)))); }
        if (m.wT === 1 && !m.arm && !m.grip.on) {
          out.runners++; out.ankleOverGround += Math.min(z(B.foot_l), z(B.foot_r));
          out.handBelowShoulder += z(B.upperarm_l) - z(B.hand_l);
          if (P(m.fk, 1)[1] < 0.6) out.crouchedRunners++;
        }
        if (m.grip.on === 1 && m.intent.ball.held) { const o = d.info.get(m.id); out.heldFrames++; out.maxBallFromPalmInBallLengths = Math.max(out.maxBallFromPalmInBallLengths, len(sub(o.ball, o.hands[1])) / o.ballSize); }
      }
    }
  }
  for (const k of ["ankleOverGround", "handBelowShoulder"]) out[k] /= out.runners;
  for (const k in out) if (typeof out[k] === "number") out[k] = +out[k].toFixed(3);
  return out;
};
const res = { snaps: T.snaps.length, same: play(describeBuilds({ receiver: T.models.receiver }, T.lib)), altered: play(describeBuilds({ receiver: { bones } }, T.lib)) };
console.log(JSON.stringify(res, null, 1));
if (res.altered.failures || res.same.failures || !res.altered.refitted) process.exitCode = 1;
