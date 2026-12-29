// Two-player contact for the glTF football players.
//
//   const c = createContact(approach, { kind: "block" | "tackle" | "sack",
//     builds: ["lineman", "lineman"], seed, clips, a, b, enter: [poseA, poseB] });
//   // a, b: { x, y, vx, vy, yaw } from the simulation
//   c.end("shed" | "release");   // blocks only
//   const [pa, pb] = c.update(dt, a, b, exitPoses); // exit poses only matter after end()
//   apply(body, pa);             // bind.js; any { root, bones } in the renderer's layout
//
// `a` is the blocker or ball carrier, `b` the defender or tackler. The
// solver advances in fixed 1/60 s steps whatever the frame rate, so the
// same inputs always give the same motion.
import { Pose, blendPose } from "./rig.js";
import { smoother } from "./math.js";

export const DT = 1 / 60;

// Carries a frozen pose along with a moving anchor.
function carry(out, P, from, to) { return out.copy(P).shift([to[0] - from[0], to[1] - from[1], 0]); }

export function createContact(approach, spec) {
  const core = approach(spec);
  const blendIn = core.blendIn ?? 0.2, blendOut = core.blendOut ?? 0.35;
  const out = spec.builds.map((b) => new Pose(b)), prev = spec.builds.map((b) => new Pose(b)), tmp = new Pose(spec.builds[0]);
  const enter = spec.enter || null, e0 = enter && enter.map((p) => p.root.slice());
  const memIn = [[], []], memOut = [[], []];
  let hold = core.holdOut ?? 0, n = 0, acc = 0, outcome = null, left = 0, shown = null;

  const api = {
    core, poses: out, done: false, leaving: false, outcome: null,
    get t() { return (n - 1) * DT; },
    end(how = "release") { if (outcome || spec.kind !== "block") return; outcome = how; api.outcome = how; if (core.holdFor) hold = core.holdFor[how] ?? hold; api.leaving = hold <= 0; },
    // One fixed step.
    step(a, b, exit) {
      core.step(a, b, outcome);
      const t = n * DT;
      if (outcome) { left += DT; if (left >= hold) api.leaving = true; }
      const wi = enter && blendIn > 0 ? smoother(t / blendIn) : 1;
      const wo = api.leaving && exit ? smoother((left - hold) / blendOut) : 0;
      const inp = [a, b];
      for (let k = 0; k < 2; k++) {
        prev[k].copy(out[k]);
        const P = core.poses[k];
        if (wi < 1) {
          const to = core.carryEnter === false ? e0[k] : core.enterAt ? core.enterAt[k] : [inp[k].x, inp[k].y, 0];
          carry(tmp, enter[k], e0[k], to);
          blendPose(out[k], tmp, P, wi, memIn[k]);
        } else out[k].copy(P);
        if (wo > 0) blendPose(out[k], out[k].clone(), exit[k], wo, memOut[k]);
        if (n === 0) prev[k].copy(out[k]);
      }
      n++;
      if (wo >= 1 || (api.leaving && !exit && left >= hold + blendOut) || core.done) api.done = true;
      return out;
    },
    // Variable frame time: steps at 60 Hz and shows the blend between the last two.
    update(dt, a, b, exit) {
      acc += dt;
      if (n === 0) api.step(a, b, exit);
      let k = 0;
      while (acc >= DT - 1e-9 && k++ < 6 && !api.done) { acc -= DT; api.step(a, b, exit); }
      if (acc > DT) acc = 0;
      shown = shown || spec.builds.map((x) => new Pose(x));
      for (let i = 0; i < 2; i++) blendPose(shown[i], prev[i], out[i], Math.min(1, acc / DT));
      return shown;
    },
    // 0..1: how much the exchange owns the bodies.
    get weight() { return api.leaving ? 1 - smoother((left - hold) / blendOut) : 1; },
    dispose() { if (core.dispose) core.dispose(); },
  };
  return api;
}
