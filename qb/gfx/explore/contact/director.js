// Runs every contact in a live play. Call once per drawn frame, after the
// renderer has posed its men and before drawing:
//
//   const dir = createDirector(APPROACHES.ik, { clips: loadClips(data.clips) });
//   for (const [id, pose] of dir.update(dt, state, (id) => readPose(men.get(id)))) apply(men.get(id), pose);
import { createContact } from "./index.js";
import { hash } from "./math.js";
import { buildOf, findBlocks, blockOutcome, findTackle } from "./sim-adapter.js";

const man = (p) => ({ x: p.x, y: p.y, vx: p.vx || 0, vy: p.vy || 0, yaw: p.facing });

export function createDirector(approach, { clips, seed = "" }) {
  const pairs = new Map(), last = new Map(), shown = new Map();
  let tackled = false;

  function start(key, kind, a, b, poseOf) {
    // A man still easing out of an earlier block carries that pose into this one.
    for (const [k, o] of pairs) if ([o.a, o.b].some((p) => p.id === a.id || p.id === b.id)) drop(k, o);
    const A = kind === "block" ? man(a) : last.get(a.id) || man(a), Bm = kind === "block" ? man(b) : last.get(b.id) || man(b);
    const enter = poseOf ? [a, b].map((p) => (shown.get(p.id) || poseOf(p.id)).clone()) : null;
    const c = createContact(approach, { kind, builds: [buildOf(a), buildOf(b)], seed: hash(seed + key), clips, a: A, b: Bm, enter });
    pairs.set(key, { kind, a, b, c });
  }
  function drop(k, o) { o.c.dispose(); pairs.delete(k); }

  return {
    pairs,
    // `poseOf(id)` gives the renderer's own pose for a man. Returns id -> pose.
    update(dt, s, poseOf) {
      if (s.phase !== "dead") for (const p of [...s.offense, ...s.defense]) last.set(p.id, man(p));
      const now = new Set();
      for (const { a, b } of findBlocks(s)) {
        const key = `${a.id}|${b.id}`;
        now.add(key);
        if (!pairs.has(key)) start(key, "block", a, b, poseOf);
        else if (pairs.get(key).c.outcome) { drop(key, pairs.get(key)); start(key, "block", a, b, poseOf); }
      }
      if (s.phase === "dead" && !tackled) {
        tackled = true;
        const t = findTackle(s);
        if (t) {
          // Keep the momentum they had just before the whistle.
          for (const p of [t.a, t.b]) if (last.has(p.id) && Math.hypot(p.vx || 0, p.vy || 0) > Math.hypot(last.get(p.id).vx, last.get(p.id).vy)) last.set(p.id, man(p));
          start(`${t.a.id}|${t.b.id}|down`, t.kind, t.a, t.b, poseOf);
        }
      }
      shown.clear();
      for (const [k, o] of pairs) {
        if (o.kind === "block" && !now.has(k)) o.c.end(blockOutcome(s, o.a, o.b));
        const exit = o.c.leaving && poseOf ? [poseOf(o.a.id), poseOf(o.b.id)] : null;
        const [pa, pb] = o.c.update(dt, man(o.a), man(o.b), exit);
        if (o.c.done) { drop(k, o); continue; }
        shown.set(o.a.id, pa); shown.set(o.b.id, pb);
      }
      return shown;
    },
    reset() { for (const [k, o] of [...pairs]) drop(k, o); last.clear(); shown.clear(); tackled = false; },
  };
}
