// Lays a recorded tackle across the end of First Person's yardage mark.
// When the game asks for it (holdSpot in motion.js, from
// qb/fp/js/camera/hold-mark.js), the two men in the fall are moved and
// turned together, a little more with every yard the fall covers, so the
// carrier comes to rest on the mark. The recording itself is left alone.
import { spotHeld } from "../../js/gameday/motion.js";

const HEAD = 6; // the head's bone in pairs/rig.js
// Least and greatest share of the fall's travel (`floor` once pushed),
// radians it may turn, yards it may be moved besides, and the seconds over
// which a fall that hardly travels is moved.
export const HOLD_FALL = Object.freeze({ least: 0.25, most: 1.25, bend: 0.7, push: 0.5, floor: 0.15, over: 0.8, done: [0.9, 1.4] });

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};

// `from` is where the carrier's hips are as the fall begins, `hip` and
// `head` where he comes to rest. `restOn` is the request's own planner.
export function planFall(from, hip, head, toY, restOn) {
  const F = HOLD_FALL;
  const tx = hip[0] - from[0], ty = hip[1] - from[1], far = Math.hypot(tx, ty);
  const moves = far > 0.3;
  const way = moves ? Math.atan2(ty, tx) : 0;
  const wx = Math.cos(way), wy = Math.sin(way);
  const hx = head[0] - hip[0], hy = head[1] - hip[1];
  const to = restOn({
    x: from[0], y: from[1], toY, way, far: moves ? far : 0,
    least: moves ? far * F.least : 0, most: moves ? far * F.most : 0,
    along: hx * wx + hy * wy + (moves ? 0 : tx), across: hy * wx - hx * wy + (moves ? 0 : ty),
    bend: F.bend, push: F.push, floor: moves ? far * F.floor : 0,
  });
  return { x: from[0], y: from[1], wx, wy, far: moves ? far : 0, share: moves ? to.far / far : 1, turn: to.turn, push: to.push };
}

// How the pair is moved with the carrier's hips at (x, y), `t` seconds in.
export function fallMove(P, x, y, t) {
  const F = HOLD_FALL;
  const late = smooth((t - F.done[0]) / (F.done[1] - F.done[0]));
  const gone = P.far ? clamp(((x - P.x) * P.wx + (y - P.y) * P.wy) / P.far, 0, 1) : smooth(t / F.over);
  const u = gone + (1 - gone) * late;
  // The turn is spread evenly, so the tackler is never swung round fast.
  const a = P.turn * smooth(t / F.over), c = Math.cos(a), s = Math.sin(a);
  const back = (P.share - 1) * P.far * u;
  const dx = x - P.x + P.wx * back, dy = y - P.y + P.wy * back;
  const ox = P.x + c * dx - s * dy, oy = P.y + s * dx + c * dy + P.push * u;
  return {
    turn: a,
    at: (px, py) => [ox + c * (px - x) - s * (py - y), oy + s * (px - x) + c * (py - y)],
    dir: (v) => [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]],
  };
}

function moved(b, M) {
  const pt = (p) => [...M.at(p[0], p[1]), p[2]];
  const [x, y] = M.at(b.x, b.y);
  return { ...b, x, y, yaw: b.yaw + M.turn, head: pt(b.head), pelvis: pt(b.pelvis), feet: b.feet.map(pt), hands: b.hands && b.hands.map(pt), chest: b.chest && pt(b.chest), ball: b.ball && pt(b.ball), look: b.look && M.dir(b.look) };
}

function planOf(ask, slot, c, scale) {
  if (ask.recorded !== undefined) return ask.recorded;
  for (const o of (slot.pairs && slot.pairs.values()) || []) {
    if (o.kind !== "tackle" || o.a.id !== ask.id) continue;
    const rest = o.c && o.c.core && o.c.core.rest;
    const R = rest && rest[0];
    if (!R || !R.p || !R.at) break;
    const w = (p) => [p[0] * scale, p[1] * scale];
    ask.recorded = planFall([c.body.x, c.body.y], w(R.p[1]), w(R.at(HEAD, [0, 0.06, 0.04])), ask.toY, ask.restOn);
    return ask.recorded;
  }
  return (ask.recorded = null);
}

// What the contact slot returned for `view`, with the fall moved onto the
// mark if that was asked for. The moved bodies are on the result's `bodies`.
export function holdFall(out, slot, view) {
  const s = view.state;
  if (!out || !s || s.phase !== "dead" || view.replay || view.tape) return out;
  const ask = spotHeld(s.result);
  if (!ask || ask.oob || !ask.restOn) return out;
  const c = out.get(ask.id);
  if (!c || c.kind !== "tackle" || !c.body || !c.local) return out;
  const P = planOf(ask, slot, c, view.scale || 1);
  if (!P) return out;
  if (P.t0 === undefined) P.t0 = view.deadFor || 0;
  const M = fallMove(P, c.body.x, c.body.y, (view.deadFor || 0) - P.t0);
  const res = new Map(out);
  res.bodies = new Map(slot.bodies || []);
  for (const id of [ask.id, c.partner]) {
    const o = out.get(id);
    if (!o || o.kind !== "tackle" || !o.local || !o.body) continue;
    const [x, y] = M.at(o.local.x, o.local.y);
    const body = moved(o.body, M);
    res.set(id, { ...o, local: { ...o.local, x, y, yaw: o.local.yaw + M.turn }, body });
    res.bodies.set(id, body);
  }
  return res;
}
