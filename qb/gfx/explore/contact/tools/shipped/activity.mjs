// Hosts an outside browser meter (a linemen activity meter: a script that
// sets window.__M and hooks __A.frame) under Node.
import fs from "node:fs";
import vm from "node:vm";
import { play } from "../../harness.js";
import { RIG, HEAD_AT, PALM_AT, onRig } from "./neutral.mjs";

export function loadMeter(file) {
  const box = { __A: { frame() {} }, console };
  box.window = box;
  vm.runInNewContext(fs.readFileSync(file, "utf8"), box);
  const M = box.__M;
  M.on = true;
  return {
    // The meter on whole frames, as it runs in its own lab.
    native: { start: (tag) => { M.reset(); M.tag = tag; }, frame: (F) => M.frame(F) },
    // One recorded pair, fed the same way for every system: engagement is
    // the recorded span and facing is the smoothed line between the two.
    pair() {
      let face = null, st = { men: {}, last: null, clock: 0 };
      return (J, t) => {
        const [A, B] = [J[0].pelvis, J[1].pelvis], raw = Math.atan2(B[1] - A[1], B[0] - A[0]);
        face = face === null ? raw : face + Math.atan2(Math.sin(raw - face), Math.cos(raw - face)) * 0.15;
        const list = J.map((j, k) => ({ p: { id: k ? "d" : "o", pos: k ? "DL" : "OL", side: k ? "D" : "O" }, J: j, pose: { face: face + k * Math.PI, engaged: true }, x: j.pelvis[0], y: j.pelvis[1] }));
        // Several pairs of one snap can be in progress together.
        Object.assign(M, st);
        M.frame({ ctx: { state: { phase: "live" }, playDt: 1 / 60 }, now: t, list });
        st = { men: M.men, last: M.last, clock: M.clock };
      };
    },
    out() {
      const o = {};
      for (const [key, a] of Object.entries(M.acc)) {
        const [game, g, ph] = key.split("|");
        if (game !== "pass" || ph !== "engage" || !a.t) continue;
        const w = Math.max(1, a.w);
        o[g] = { secs: a.t, hand: a.hand / a.t, foot: a.foot / a.t, chest: a.rt / w, lift: a.rz / w, slide: a.slide / Math.max(1e-9, a.slideT), stillHands: a.stillH / w };
      }
      return { ...o, pops: M.pops.length, minHead: M.near.minHead, minChest: M.near.minChest };
    },
  };
}

const rigJ = (P) => ({
  k: P.k, pelvis: P.p[1], chest: onRig(P, 4, [0, 0.25, 0]), head: onRig(P, 6, HEAD_AT),
  arms: RIG.map((b, n) => ({ hand: onRig(P, b.wr, PALM_AT[n]), elbow: P.p[b.el] })),
  // The rig's ankle rises on a pivot; the ball of the foot is shifted to the meter's ankle height.
  legs: RIG.map((b) => { const v = P.p[b.ft + 1]; return { knee: P.p[b.kn], ankle: [v[0], v[1], v[2] + 0.07 * P.k] }; }),
});
export function meterRig(meter, sc, approach, clips) {
  const feed = meter.pair();
  for (const f of play(sc, approach, clips)) if (f.inside && f.i < sc.end) feed(f.poses.map(rigJ), f.t);
}
