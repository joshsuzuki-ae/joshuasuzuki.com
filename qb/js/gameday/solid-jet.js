// A man snapped in jet motion under center crosses close behind the
// quarterback a third of a second in, too soon and too fast for the
// simulation to give him much room. Drawn, and above all drawn larger, he
// bends a little deeper behind him. The bend is read off where the two
// stand and the play's clock alone, so a held frame, a seek and a replay
// draw what live play drew.

export const JET = {
  on: true,
  clear: 0.7, // yards between their middles at scale 1
  tilt: 0.45, // how steeply he climbs as the dropping quarterback sees him
  beside: 0.3, // yards either side of him, at scale 1, that the room is kept whole
  reach: 3.4, // yards before him that the bend starts
  back: 3, // and past him that it ends
  most: 0.75, // furthest he is moved at scale 1
  knee: 0.25, // yards over which the bend comes in
  behind: 0.4, // how far behind his spot a larger quarterback is drawn off the center, per unit of extra size
  ramp: 0.25, // seconds after the snap over which it comes in
  until: 0.5, // seconds after the snap from which it goes
  gone: 0.9, // and by which it has
  lets: 0.5, // seconds before a pass to him arrives over which it goes
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// The man who bends behind the quarterback on this snap, or null.
export function jetMan(s) {
  if (!JET.on || !s || !s.snapInMotion || !s.motion || !s.qb || !s.clock || s.clock.kind !== "center") return null;
  const id = s.motion.id, M = s.mesh;
  if (id == null || (M && typeof M === "object" && M.rb === id)) return null;
  // On a read out of the I the fullback fills the room behind him.
  if (M && (M.kind === "rpo" || M.kind === "option") && s.qbStart && s.offense) {
    for (const o of s.offense) {
      if (o === s.qb || o.id === id || o.id === M.rb || !o.home) continue;
      const back = s.qbStart.y - o.home.y;
      if (back > 1.5 && back < 5 && Math.abs(o.home.x - s.qbStart.x) < 1.5) return null;
    }
  }
  return id;
}

// How far to move him when he stands (dx, dy) from the quarterback.
function depth(dx, dy, way, t, k) {
  const J = JET, l = Math.sqrt(1 + J.tilt * J.tilt), ux = 1 / l, uy = J.tilt / l;
  dy += J.behind * (k - 1) * (1 - smooth(0.2, 0.6, t));
  const x = dx * way, a = x * ux + dy * uy, b = x * uy - dy * ux;
  const env = 1 - smooth(J.beside * k, a < 0 ? J.reach : J.back, Math.abs(a));
  if (env <= 0) return 0;
  const w = J.knee, lack = J.clear * k - b;
  let need = lack < -w ? 0 : lack < w ? ((lack + w) * (lack + w)) / (4 * w) : lack;
  const most = J.most * k, h = most * 0.6;
  if (need > h) need = h + (most - h) * Math.tanh((need - h) / (most - h));
  return need * env * smooth(0, J.ramp, t) * (1 - smooth(J.until, J.gone, t));
}

const OUT = { dx: 0, dy: 0, vx: 0, vy: 0 };

// The bend of man `p` at `t`, with `lead` seconds run on from his spot:
// { dx, dy, vx, vy }, or null for none. The same object each time.
export function jetBend(s, p, t, lead, scale) {
  const J = JET, q = s.qb;
  if (t >= J.gone || !p.jetSnap || p.down > 0) return null;
  const way = s.motion.dir || 1, k = Math.max(1, scale);
  let keep = 1;
  const ti = s.throwInfo, b = s.ball;
  if (ti && ti.targetId === p.id && b && b.T > 0 && s.phase !== "live" && t >= ti.t - 1e-6) {
    const left = ti.t + b.T - t;
    keep = smooth(0, Math.min(J.lets, b.T), left);
    if (keep <= 0) return null;
  } else if (s.carrier === p.id) return null;
  const wx = (p.vx || 0) - (q.vx || 0), wy = (p.vy || 0) - (q.vy || 0);
  const dx = p.x - q.x + wx * lead, dy = p.y - q.y + wy * lead;
  const d = depth(dx, dy, way, t, k) * keep;
  if (d < 1e-4) return null;
  const h = 1 / 60, v = ((depth(dx + wx * h, dy + wy * h, way, t + h, k) - depth(dx - wx * h, dy - wy * h, way, t - h, k)) * keep) / (2 * h);
  const l = Math.sqrt(1 + J.tilt * J.tilt), nx = (J.tilt / l) * way, ny = -1 / l;
  OUT.dx = nx * d; OUT.dy = ny * d; OUT.vx = nx * v; OUT.vy = ny * v;
  return OUT;
}
