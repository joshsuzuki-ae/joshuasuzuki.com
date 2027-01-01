// How a man comes into a tackle. The simulation jolts both men as contact
// is made, and whatever posed them before lets go, so each one carries on
// from the pose he was last drawn in, at the speed he had, and works off
// the difference to the tackle's pose.
import { createInertia } from "../inertia.js";
import { Pose, blankPose, blendPose } from "../rig.js";
import { clamp, len, sub, qangle, qm, qi, smooth } from "../math.js";

const NEAR = 3.2; // yards from the carrier within which a chaser is remembered
const LATE = 0.12; // seconds into his part after which he is no longer eased in this way

// What the men who may soon be in a tackle showed one frame before the
// last. `read(m, pose, frame)` turns a layer pose into a world pose.
export function createSeen(read) {
  const kept = new Map();
  let v = null, n = 0, gap = 0;
  const raw = (id) => (v.peek ? v.peek(id) : v.get(id));
  const api = {
    // Seconds between the last frame and this one.
    get h() { return v && !v.cut && v.dt > 1e-4 ? v.dt : 0; },
    begin(view) {
      v = view;
      if (v.cut || v.rewound) kept.clear();
    },
    // { now, then, gap }: as last drawn, and a frame before that.
    of(id) {
      const m = v && !v.cut ? v.get(id) : null;
      if (!m || m.cut || !m.prev || !m.before) return null;
      const r = raw(id), K = kept.get(id);
      const now = read(m, m.prev, m.before);
      // As drawn, with whatever kept him off the eye camera.
      let off = null;
      if (r && (r.offX || r.offZ)) {
        const f = r.before, c = Math.cos(f.face) * f.k, n = Math.sin(f.face) * f.k;
        off = [r.offZ * c - r.offX * n, r.offZ * n + r.offX * c, 0];
        now.shift(off);
      }
      if (!K || K.n !== n || !(gap > 1e-4) || !r || r.prev.q.length !== K.q.length) return { now, then: null, gap: 0 };
      let pose = K;
      if (m.prev !== r.prev) {
        // Carried onto another skeleton: the same turn of each joint.
        const q = Float32Array.from(m.prev.q), a = r.prev.q, b = K.q;
        for (let j = 4; j < q.length; j += 4) {
          const d = qm(qi([a[j], a[j + 1], a[j + 2], a[j + 3]]), [b[j], b[j + 1], b[j + 2], b[j + 3]]);
          q.set(qm([q[j], q[j + 1], q[j + 2], q[j + 3]], d), j);
        }
        pose = { q, p: [0, 1, 2].map((i) => m.prev.p[i] + K.p[i] - r.prev.p[i]), s: m.prev.s };
      }
      const then = read(m, pose, { x: K.x, y: K.y, face: K.face, k: m.before.k });
      return { now, then: off ? then.shift(off) : then, gap };
    },
    // After the frame's contact: remember this frame's last poses.
    end() {
      const s = v.state, list = v.list;
      n++;
      gap = v.dt > 1e-4 ? v.dt : 0;
      if (!list || !s || s.physics === 1 || s.phase === "presnap" || s.phase === "dead" || !(gap > 0)) { if (kept.size) kept.clear(); v = null; return; }
      const T = s.tackle;
      let c = null;
      if (T && s.t >= T.t0 && s.byId) c = s.byId[T.carrier];
      else if (s.phase === "yac" || s.phase === "live") c = v.holder;
      else if (s.phase === "air" && s.throwInfo && s.byId) c = s.byId[s.throwInfo.targetId];
      if (!c) { if (kept.size) kept.clear(); v = null; return; }
      const R = NEAR * Math.max(1, v.scale || 1);
      let any = false;
      for (let i = 0; i < list.length; i++) {
        const m = list[i], p = m.it && m.it.p;
        if (!p || p.side === c.side || Math.abs(p.x - c.x) > R || Math.abs(p.y - c.y) > R) continue;
        if (m.cut || m.intent.eyes || (m.owned >= 1 && m.took && m.took.kind === "tackle")) continue;
        note(m); any = true;
      }
      if (any || T) { const m = raw(c.id); if (m && !m.cut && !m.intent.eyes) note(m); }
      if (kept.size > 12) for (const [id, K] of kept) if (K.n !== n) kept.delete(id);
      v = null;
    },
    clear() { kept.clear(); gap = 0; },
  };
  function note(m) {
    const P = m.prev, f = m.before;
    if (!P || !f || !P.s) return;
    let K = kept.get(m.id);
    if (!K || K.q.length !== P.q.length) kept.set(m.id, (K = { q: new Float32Array(P.q.length), p: [0, 0, 0], s: [0, 0, 0], x: 0, y: 0, face: 0, n: 0 }));
    K.q.set(P.q);
    for (let i = 0; i < 3; i++) { K.p[i] = P.p[i]; K.s[i] = P.s[i]; }
    K.x = f.x; K.y = f.y; K.face = f.face; K.n = n;
  }
  return api;
}

// Seconds the way in takes: longer the further he has to come or turn.
function spanOf(P, m, E, T, scale) {
  const far = len(sub(E.p[1], T.p[1])) / scale, turn = qangle(E.q[4], T.q[4]);
  const base = !m.i ? 0.3 : m.lead ? (P.kind === "hit" || P.kind === "dive" ? 0.26 : 0.3) : 0.34;
  const more = 0.16 * smooth((far - 0.15) / 0.8) + 0.14 * smooth((turn - 0.6) / 1.6);
  // Done before he is well on his way down, where there is room for it.
  const room = Math.max(0.3, P.t1 - m.from - 0.12);
  return clamp(base + more, base, Math.min(0.55, Math.max(base, room)));
}

export const canEnter = (m, t) => t - m.from < LATE;

// `seen.now` was drawn `h` seconds before `Q`. `T` is the tackle's pose at
// that moment and `Q1` its pose `h` seconds on.
export function createEntry(P, m, seen, T, Q, Q1, h, scale) {
  const E = seen.now;
  let E0 = seen.then;
  if (E0 && len(sub(E0.p[1], E.p[1])) > 0.5 * Math.max(1, scale) + 12 * seen.gap) E0 = null;
  if (E0 && Math.abs(seen.gap - h) > 1e-4) E0 = blendPose(blankPose(E.build), E, E0, Math.min(3, h / seen.gap));
  const dur = spanOf(P, m, E, T, scale);
  const I = createInertia(dur, { maxV: 12, maxLin: 9 * scale, wide: m.i ? 1.4 : 1.7, soft: 0.5 });
  I.start(E, T, { fromV: E0 ? [E0, E] : null, toV: E0 ? [Q, Q1] : null, ahead: true, h });
  const out = new Pose(Q.build);
  let first = true;
  return {
    dur,
    get on() { return I.on; },
    apply(Q, dt) {
      if (!first) I.advance(dt);
      first = false;
      return I.apply(out, Q, 0);
    },
  };
}
