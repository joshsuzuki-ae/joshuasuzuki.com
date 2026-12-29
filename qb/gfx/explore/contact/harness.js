// Runs one scenario through one approach at a fixed 60 Hz and measures it.
import { createLoco } from "./loco.js";
import { createContact } from "./index.js";
import { measure } from "./metrics.js";
import { STEP } from "./scenarios.js";

export function* play(sc, approach, clips, opts = {}) {
  const carry = sc.kind === "block" ? "" : sc.kind === "sack" ? "_hold" : "_carry";
  let ia = 0;
  const face = (other) => (sc.kind === "block" ? (m) => (ia < sc.end ? Math.atan2(other[ia].y - m.y, other[ia].x - m.x) : m.yaw) : undefined);
  const L = [createLoco(clips, sc.builds[0], { carry, phase: 0.1, faceFn: face(sc.b) }), createLoco(clips, sc.builds[1], { phase: 0.45, faceFn: face(sc.a) })];
  let c = null, after = 0, was = null;
  for (let i = 0; i < sc.a.length; i++) {
    ia = i;
    const A = sc.a[i], Bm = sc.b[i];
    let poses = null, ms = 0, inside = false;
    const needLoco = !c || c.leaving || c.done || i >= sc.end;
    if (!c && i === sc.start) {
      was = i === 0 ? null : L.map((l) => l.pose.clone());
      const enter = [L[0].update(A, STEP).clone(), L[1].update(Bm, STEP).clone()];
      const t0 = performance.now();
      c = createContact(approach, { kind: sc.kind, builds: sc.builds, seed: sc.seed, clips, a: A, b: Bm, enter, enterWas: was, ...sc.opts, ...opts });
      ms = performance.now() - t0;
    }
    if (needLoco && i !== sc.start) { L[0].update(A, STEP); L[1].update(Bm, STEP); }
    const wasIn = !!c && c.done;
    if (c && !c.done) {
      const t0 = performance.now();
      if (i === sc.end) c.end(sc.outcome);
      c.step(A, Bm, c.leaving ? [L[0].pose, L[1].pose] : null);
      ms += performance.now() - t0;
      poses = c.poses; inside = true;
    } else poses = [L[0].pose, L[1].pose];
    if (c && c.done) after++;
    yield { i, t: (i - sc.start) * STEP, poses, inside, wasIn: wasIn && after < 4, ms, c };
  }
  if (c && c.dispose) c.dispose();
}

export function run(sc, approach, clips, { keep = false, ...opts } = {}) {
  const frames = [];
  for (const f of play(sc, approach, clips, opts)) if (keep || f.i >= sc.start - 3) frames.push({ i: f.i, t: f.t, inside: f.inside, wasIn: f.wasIn, ms: f.ms, poses: f.poses.map((p) => p.clone()) });
  return { frames, stats: measure(sc, frames) };
}
