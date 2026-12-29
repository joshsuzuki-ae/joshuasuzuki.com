// Runs every contact in a live play.
//
//   const dir = createDirector(approach, { clips });
//   const poses = dir.update(dt, state, (id, { prior }) => poseNow(id)); // Map id -> Pose
import { createContact } from "./index.js";
import { hash } from "./math.js";
import { buildOf, findBlocks, blockOutcome, findTackle } from "./sim-adapter.js";

// Poses are moved between two uniformly scaled copies of the same world, so
// that enlarged figures still meet without overlapping.
export function rescale(P, k, out = P.clone()) {
  const m = (v) => [v[0] * k, v[1] * k, v[2] * k];
  if (out !== P) out.copy(P);
  out.k *= k; out.root = m(out.root); out.p = out.p.map(m);
  return out;
}

export function createDirector(approach, { clips, seed = "", scale = 1 }) {
  const pairs = new Map(), last = new Map(), shown = new Map(), out = new Map();
  let tackled = false;
  const man = (p) => ({ x: p.x / scale, y: p.y / scale, vx: (p.vx || 0) / scale, vy: (p.vy || 0) / scale, yaw: p.facing });

  function start(key, kind, a, b, poseOf) {
    // A man still easing out of an earlier block carries that pose into this one.
    for (const [k, o] of pairs) if ([o.a, o.b].some((p) => p.id === a.id || p.id === b.id)) drop(k, o);
    const block = kind === "block", inp = (p) => (block ? man(p) : last.get(p.id) || man(p));
    // After the whistle the renderer may already show its own fall, so
    // tackles start from the pose before it.
    let enter = poseOf ? [a, b].map((p) => shown.get(p.id) || poseOf(p.id, { prior: !block })) : null;
    enter = enter && enter.every(Boolean) ? enter.map((P) => P.clone()) : null;
    const c = createContact(approach, { kind, builds: [buildOf(a), buildOf(b)], seed: hash(seed + key), clips, a: inp(a), b: inp(b), enter });
    pairs.set(key, { kind, a, b, c });
  }
  function drop(k, o) { o.c.dispose(); pairs.delete(k); }

  return {
    pairs,
    // `poseOf(id, { prior })` gives the renderer's own pose for a man.
    update(dt, s, get) {
      const poseOf = get && scale !== 1 ? (id, o) => { const P = get(id, o); return P && rescale(P, 1 / scale); } : get;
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
          for (const p of [t.a, t.b]) { const m = man(p), o = last.get(p.id); if (o && Math.hypot(m.vx, m.vy) > Math.hypot(o.vx, o.vy)) last.set(p.id, m); }
          start(`${t.a.id}|${t.b.id}|down`, t.kind, t.a, t.b, poseOf);
        }
      }
      shown.clear(); out.clear();
      for (const [k, o] of pairs) {
        if (o.kind === "block" && !now.has(k)) o.c.end(blockOutcome(s, o.a, o.b));
        let exit = o.c.leaving && poseOf ? [poseOf(o.a.id, {}), poseOf(o.b.id, {})] : null;
        if (exit && !exit.every(Boolean)) exit = null;
        const poses = o.c.update(dt, man(o.a), man(o.b), exit);
        if (o.c.done) { drop(k, o); continue; }
        [o.a, o.b].forEach((p, i) => { shown.set(p.id, poses[i]); out.set(p.id, scale === 1 ? poses[i] : rescale(poses[i], scale)); });
      }
      return out;
    },
    reset() { for (const [k, o] of [...pairs]) drop(k, o); last.clear(); shown.clear(); out.clear(); tackled = false; },
  };
}
