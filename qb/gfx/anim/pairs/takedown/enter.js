// How a man comes into a tackle. The simulation jolts both men as contact
// is made, and whatever posed them before lets go, so each one carries on
// from the pose he was last drawn in, at the speed he had, and works off
// the difference to the tackle's pose.
import { createInertia } from "../inertia.js";
import { Pose, blankPose, blendPose } from "../rig.js";
import { clamp, len, sub, mul, sat, qangle, wrap, lerp, qm, qi, qrv, rv, smooth, clampLen } from "../math.js";
import { createFeet } from "./feet.js";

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
function spanOf(P, m, far, turn) {
  const base = !m.i ? (P.kind === "hit" ? 0.24 : 0.3) : m.lead ? (P.kind === "hit" || P.kind === "dive" ? 0.24 : 0.26) : 0.34;
  const more = 0.14 * smooth((far - 0.15) / 0.8) + 0.14 * smooth((turn - 0.6) / 1.6);
  // Done before he is well on his way down, where there is room for it.
  const room = Math.max(0.3, P.t1 - m.from - 0.12);
  return clamp(base + more, base, Math.min(0.55, Math.max(base, room)));
}
// Seconds his body takes to cover the ground between. A tackler closes
// the last of the gap at once.
function closeOf(P, m, far) {
  if (!m.i) return clamp(0.24 + 0.2 * far, 0.24, 0.45);
  return m.lead ? clamp(0.11 + 0.13 * far, 0.14, 0.4) : clamp(0.22 + 0.18 * far, 0.26, 0.5);
}

export const canEnter = (m, t) => t - m.from < LATE;

// The pose a step before `Q`, carried back from the step on to `Q1`, so
// that a turn already under way is not added on top of the one he had.
export function stepBack(Q, Q1) {
  const T = Q.clone().shift([Q.p[1][0] - Q1.p[1][0], Q.p[1][1] - Q1.p[1][1], 0]);
  for (let i = 1; i < T.q.length; i++) T.q[i] = qm(qrv(clampLen(rv(qm(Q.q[i], qi(Q1.q[i]))), 0.15)), Q.q[i]);
  return T;
}

// `seen.now` was drawn `h` seconds before `Q`. `T` is the tackle's pose at
// that moment and `Q1` its pose `h` seconds on. `C` is where the carrier
// is, for a man who has to go round him.
export function createEntry(P, m, seen, T, Q, Q1, h, scale, C = null) {
  const E = seen.now;
  let E0 = seen.then;
  if (E0 && len(sub(E0.p[1], E.p[1])) > 0.5 * Math.max(1, scale) + 12 * seen.gap) E0 = null;
  if (E0 && Math.abs(seen.gap - h) > 1e-4) E0 = blendPose(blankPose(E.build), E, E0, Math.min(3, h / seen.gap));
  const x0 = sub(E.p[1], T.p[1]), far = Math.hypot(x0[0], x0[1]) / scale;
  // Coming in from another side, he goes round the carrier.
  let round = null;
  if (C && m.i) {
    const ex = E.p[1][0] - C[0], ey = E.p[1][1] - C[1], tx = T.p[1][0] - C[0], ty = T.p[1][1] - C[1];
    const r0 = Math.hypot(ex, ey), r1 = Math.hypot(tx, ty), by = wrap(Math.atan2(ey, ex) - Math.atan2(ty, tx));
    const w = smooth((Math.abs(by) - 0.4) / 0.5) * smooth((Math.min(r0, r1) / scale - 0.2) / 0.2);
    if (w > 0) round = { by, dr: r0 - r1, w, out: 0.25 * scale * sat((Math.abs(by) - 0.5) / 1.2) };
  }
  const dur = spanOf(P, m, far, qangle(E.q[4], T.q[4])), close = round ? Math.max(closeOf(P, m, far), Math.min(0.5, 0.2 + 0.16 * Math.abs(round.by) * round.w)) : closeOf(P, m, far);
  const I = createInertia(dur, { maxV: 10, maxLin: 9 * scale, wide: m.i ? 1.4 : 1.8, soft: 0.5 });
  I.start(E, T, { fromV: E0 ? [E0, E] : null, toV: E0 ? [Q, Q1] : null, ahead: true, h });
  // The ground between is worked off along one even curve that sets off
  // at the speed he had.
  const tv = mul(sub(Q1.p[1], Q.p[1]), 1 / h);
  const v0 = E0 ? clampLen(sub(mul(sub(E.p[1], E0.p[1]), 1 / h), tv), 9 * scale) : [0, 0, 0];
  const v1 = clampLen(v0, Math.max(3 * scale, (2.5 * len(x0)) / close));
  const go = [tv[0] * dur - x0[0], tv[1] * dur - x0[1]];
  // Going down soon, his feet come along with him at once.
  const left = (m.goes ? m.goes[1] : P.t1) - m.from, soon = !m.stays && (left < 0.8 || (!m.i && P.kind === "hit") || (m.lead && P.kind === "dive"));
  const feet = createFeet(E, E0, h, Q, soon ? clamp(left * 0.8, 0.36, 0.5) : Math.max(dur + 0.06, close + 0.12, 0.36), go, soon);
  const out = new Pose(Q.build);
  let first = true, t = h;
  return {
    dur,
    get on() { return I.on || t < close || feet.on; },
    apply(Q, dt, C = null) {
      if (!first) { I.advance(dt); t += dt; }
      first = false;
      I.apply(out, Q, 0);
      // A tackler covers most of it at once.
      const u = sat(t / close), q = m.lead ? u + 0.5 * u * (1 - u) : u, a = 1 - q * q * (3 - 2 * q), b = t * (1 - u) * (1 - u);
      const c = sat(t / dur), az = 1 - c * c * (3 - 2 * c), bz = t * (1 - c) * (1 - c);
      const want = [Q.p[1][0] + x0[0] * a + v1[0] * b, Q.p[1][1] + x0[1] * a + v1[1] * b, Q.p[1][2] + x0[2] * az + v1[2] * bz];
      if (round && C && u < 1) {
        const tx = Q.p[1][0] - C[0], ty = Q.p[1][1] - C[1];
        const th = Math.atan2(ty, tx) + round.by * a, r = Math.max(0, Math.hypot(tx, ty) + round.dr * a) + round.out * Math.sin(Math.PI * u);
        want[0] = lerp(want[0], C[0] + Math.cos(th) * r + v1[0] * b, round.w);
        want[1] = lerp(want[1], C[1] + Math.sin(th) * r + v1[1] * b, round.w);
      }
      const d = sub(want, out.p[1]);
      if (d[0] || d[1] || d[2]) { out.shift(d); out.root[2] = 0; out.p[0] = out.root.slice(); }
      feet.apply(out, Q, dt);
      return out;
    },
  };
}
