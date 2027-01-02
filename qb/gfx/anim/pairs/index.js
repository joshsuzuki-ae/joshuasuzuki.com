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
import { smoother, ramp } from "./math.js";
import { createInertia } from "./inertia.js";
import { createParting } from "./space.js";
import { driveCut } from "./drive/handover.js";

export const DT = 1 / 60;

// Carries a frozen pose along with a moving anchor.
function carry(out, P, from, to) { return out.copy(P).shift([to[0] - from[0], to[1] - from[1], 0]); }

export function createContact(approach, spec) {
  const core = approach(spec);
  if (core.inertia) return inertial(core, spec);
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

// The same exchange with inertialized handovers. The core runs one step
// ahead, so its speed is known when a handover begins. `enterWas` holds
// the entry poses one step earlier; without them only the simulated
// velocity carries over.
function inertial(core, spec) {
  const make = () => spec.builds.map((b) => new Pose(b));
  const out = make(), prev = make(), now = make(), seen = [{}, {}];
  const blendIn = core.blendIn ?? 0.3;
  let blendOut = core.blendOut ?? 0.4, most = Infinity;
  const ease = (d, o) => (core.steps ? core.steps.live(createInertia(d, o), d) : createInertia(d, o));
  const inn = [0, 1].map((k) => ease((core.blendEach && core.blendEach[k]) || blendIn, core.inertia.in));
  const gone = [0, 1].map(() => ease(blendOut, core.inertia.out));
  let hold = core.holdOut ?? 0, n = 0, acc = 0, outcome = null, left = 0, phase = 0, shown = null, off = 0;
  const into = core.part && spec.enter && spec.enter[0] && spec.enter[1] ? createParting({ most: 0.3, rate: 3 }) : null;
  const going = core.part ? createParting({ most: 0.8, share: 0.65, rate: 3.5 }) : null;
  const cut = spec.kind === "block" && spec.enter ? driveCut(spec, inn, into, blendIn) : null;
  const api = {
    core, poses: out, done: false, leaving: false, outcome: null,
    // The same poses without the way out baked in, and how much of them
    // is left: for playback over some other pose.
    kept: (k) => (phase < 2 ? out[k] : cut && cut.on ? cut.pose(k) : now[k]), get share() { return phase >= 2 ? gone[0].left : 1; },
    get t() { return (n - 1) * DT; },
    end(how = "release") { if (outcome || spec.kind !== "block") return; outcome = how; api.outcome = how; if (core.holdFor) hold = core.holdFor[how] ?? hold; hold = Math.min(hold, most); api.leaving = hold <= 0; },
    // Before end(): hands back within `wait` seconds and over `dur`.
    ease(dur, wait, o) { if (outcome) return; blendOut = dur; most = wait; for (let k = 0; k < 2; k++) gone[k] = ease(dur, { ...core.inertia.out, ...o }); },
    // Whether hand-back is near, so that the exit poses are worth knowing.
    get soon() { return !!outcome && left + DT >= hold; },
    step(a, b, exit) {
      if (n === 0 && spec.enter) {
        core.step(a, b, outcome);
        for (let k = 0; k < 2; k++) now[k].take(core.poses[k]);
        core.step(a, b, outcome);
        // A man nobody saw starts where the exchange has him.
        const [A, Z] = now.map((P) => P.p[1]), gap = Math.hypot(Z[0] - A[0], Z[1] - A[1]);
        const toward = core.inertia.in && core.inertia.in.brake && gap > 0.1 ? [(Z[0] - A[0]) / gap, (Z[1] - A[1]) / gap] : null;
        for (let k = 0; k < 2; k++) {
          const E = spec.enter[k] || now[k], m = k ? b : a;
          const E0 = !spec.enter[k] ? E : (spec.enterWas && spec.enterWas[k]) || E.clone().shift([-m.vx * DT, -m.vy * DT, 0]);
          // `enterLate`: the entry pose was on screen a step ago.
          inn[k].start(E, now[k], { fromV: [E0, E], toV: [now[k], core.poses[k]], ahead: !!spec.enterLate, toward: toward && (k ? [-toward[0], -toward[1]] : toward) });
        }
        if (spec.enterLate) { for (let k = 0; k < 2; k++) now[k].take(core.poses[k]); core.step(a, b, outcome); }
      } else {
        if (n === 0) core.step(a, b, outcome);
        for (let k = 0; k < 2; k++) now[k].take(core.poses[k]);
        core.step(a, b, outcome);
      }
      if (outcome) {
        left += DT;
        // They stay held while the poses underneath would run together.
        if (left >= hold && !api.leaving) api.leaving = !(exit && core.holds && (most === Infinity || left - hold < 0.1) && core.holds(left - hold, exit));
      }
      // Watch the exit poses for one step to learn their speed.
      if (api.leaving && exit && n > 0) phase = Math.min(3, phase + 1);
      else if (phase > 0 && !exit) phase = 3;
      if (cut && phase === 2) cut.begin(out);
      for (let k = 0; k < 2; k++) {
        // Only a handover reads it, or update().
        if (shown || phase === 1 || phase === 2) prev[k].take(out[k]);
        if (phase < 2) {
          inn[k].apply(out[k], now[k]);
          if (phase === 1) {
            // Remembered until the next step: the exit pose and this one.
            seen[k].exit = exit[k].twin();
            seen[k].older = prev[k].twin();
          }
        } else {
          const to = exit ? exit[k] : now[k];
          if (phase === 2) {
            gone[k].start(prev[k], seen[k].exit, { fromV: [seen[k].older, prev[k]], toV: [seen[k].exit, to], ahead: true });
            seen[k].exit = seen[k].older = null;
          }
          gone[k].apply(out[k], to);
        }
        if (n === 0) prev[k].copy(out[k]);
      }
      if (core.part) {
        if (into && phase < 2 && n * DT < blendIn) into.apply(out[0], out[1], 1 - ramp(n * DT, blendIn * 0.6, blendIn));
        else if (phase >= 2 && exit && gone[0].on) {
          if (phase === 2) going.aim(core.part.way());
          off += DT;
          going.apply(out[0], out[1], 1 - ramp(off, blendOut * 0.55, blendOut - 2 * DT));
        }
      }
      if (cut && cut.on) cut.step(now, n);
      n++;
      if ((phase === 3 && !gone[0].on) || (api.leaving && !exit && left >= hold + blendOut) || core.done) api.done = true;
      return out;
    },
    update(dt, a, b, exit) {
      acc += dt;
      if (n === 0) api.step(a, b, exit);
      let k = 0;
      while (acc >= DT - 1e-9 && k++ < 6 && !api.done) { acc -= DT; api.step(a, b, exit); }
      if (acc > DT) acc = 0;
      if (!shown) { shown = make(); for (let i = 0; i < 2; i++) prev[i].take(out[i]); }
      for (let i = 0; i < 2; i++) blendPose(shown[i], prev[i], out[i], Math.min(1, acc / DT));
      return shown;
    },
    get weight() { return api.leaving ? 1 - smoother((left - hold) / blendOut) : 1; },
    dispose() { if (core.dispose) core.dispose(); },
  };
  return api;
}
