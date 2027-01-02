// How First Person's broadcast replay shows the throw: when it may cut
// away from the passer, and how a shot on him holds him through it.
import { FIELD_W, MID_X, clamp, lerp, smooth } from "./geom.js";
import { everyoneAt } from "./fp-edit-judge.js";

// Seconds the passer stays on screen after the ball leaves, at the least
// and as liked, and the least a catch shot has before the ball arrives.
export const FOLLOW = { least: 0.22, most: 0.4, lead: 0.3 };

// When to cut from the passer to the catch, or null when the flight is
// too short to show both the follow-through and the catch in shots of
// their own. `lo` and `hi` bound where a cut may fall.
export function cutAfterThrow(A, lo, hi) {
  const first = Math.max(lo, A.relT + FOLLOW.least), last = Math.min(hi, A.keyT - FOLLOW.lead);
  if (first > last) return null;
  return clamp(A.relT + clamp(A.T * 0.36, FOLLOW.least, FOLLOW.most), first, last);
}

// A number 0..1 fixed for the play, for variety that repeats.
export function diceOf(A, salt = 0) {
  const x = Math.sin(A.relT * 12.9898 + A.from.x * 78.233 + A.to.y * 37.719 + salt * 4.1) * 43758.5453;
  return x - Math.floor(x);
}

// The passer with room about him, held near the middle. The ball is held
// only as it leaves his hand.
export function passerFrame(kit, A) {
  const ux = Math.cos(A.heading), uy = Math.sin(A.heading);
  return (t, ball) => {
    const pts = [], q = kit.body(pts, A.qb, t, 1.3);
    const k = 0.4 * smooth(1 - (A.relT - t) / 0.8);
    pts.push([q.x, q.y, 2.7]);
    if (t > A.relT) {
      const dx = ball.x - q.x, dy = ball.y - q.y, d = Math.hypot(dx, dy) || 1, r = Math.min(1, 1.6 / d);
      pts.push([q.x + dx * r, q.y + dy * r, lerp(1.5, Math.min(ball.z, 3.5), r)]);
    }
    return { c: [q.x + ux * k, q.y + uy * k, 1.25], pts };
  };
}

// How hard the passer is to pick out from the eye (ex, ey, ez): bodies
// across him or right behind him on screen, and large bodies cut by the
// edges of a picture `half` yards high either side of him.
export function muddle(all, p, ex, ey, ez, half = 2.6, aspect = 2.2) {
  const vx = p.x - ex, vy = p.y - ey, len = Math.hypot(vx, vy) || 1, ux = vx / len, uy = vy / len;
  let across = 0, behind = 0, edge = 0;
  for (let i = 0; i < all.length; i++) {
    const q = all[i];
    if (q === p || q.id === p.id) continue;
    const qx = q.x - ex, qy = q.y - ey, along = qx * ux + qy * uy;
    if (along < 0.5 || along > len + 14) continue;
    const k = len / along, off = Math.abs(qx * uy - qy * ux) * k;
    const top = ez + (2 - ez) * k, foot = ez - ez * k, lap = clamp((Math.min(2, top) - Math.max(0, foot)) / 2, 0, 1);
    const on = (1 - smooth((off - 0.4) / 0.7)) * lap;
    if (along < len) across = Math.max(across, on);
    else behind += on * (1 - smooth((along - len - 4) / 8));
    if (k > 0.7 && lap > 0) edge += (1 - smooth((Math.abs(off - half * aspect) - 0.3) / 1.2)) * Math.min(1.5, k);
  }
  return across * 1.5 + Math.min(2, behind) * 0.6 + Math.min(2, edge) * 0.3;
}

// Where each close camera on the throw may stand: bearings round from
// straight behind the passer, distance, and a height for each variant.
const LOOKS = {
  shoulder: { as: [0.45, 0.65, 0.85, 1.05], d: 11, z: [3.6, 4.6] },
  pocket: { as: [1.2, 1.45, 1.7, 1.95, 2.2], d: 15, z: [4.2, 5.4] },
  chase: { as: [0.5, 0.8, 1.1, 1.4], d: 15, z: [6.5, 8] },
};

// Where the close cameras on the passer stand: far enough back and high
// enough that he stands clear of his line.
export function throwRig(tape, A, aspect) {
  const me = tape.idx.get(A.qb), at = [A.relT - 0.5, A.relT - 0.1, A.relT + 0.15].map((t) => everyoneAt(tape, Math.max(tape.t0, t)));
  const K = at[1][me], back = A.heading + Math.PI;
  const cost = (x, y, z) => at.reduce((c, all) => c + muddle(all, all[me], x, y, z, 2.6, aspect), 0) / at.length;
  return (kind, S, ctx, def) => {
    const { side, v, turn } = ctx, alt = v >= 1 ? 1 : 0, L = LOOKS[kind];
    if (kind === "hard") {
      const x = MID_X + side * 48;
      let y = clamp(K.y, 12, 88), least = Infinity;
      for (const d of [-24, -12, 0, 12, 24]) { const q = clamp(K.y + d, 12, 88), c = cost(x, q, 16) + Math.abs(d - (alt ? -18 : 12)) * 0.03; if (c < least) { least = c; y = q; } }
      return { S: { ...S, eye: () => [x, y, 16], push: 0, half: 2.6 } };
    }
    if (!L) return null;
    let g = back, least = Infinity;
    const z = L.z[alt];
    for (const a of L.as) {
      const b = back + turn * a, x = clamp(K.x + Math.cos(b) * L.d, -4, FIELD_W + 4), y = clamp(K.y + Math.sin(b) * L.d, -14, 114);
      const c = cost(x, y, z) + Math.abs(a - L.as[alt ? 2 : 1]) * 0.3;
      if (c < least) { least = c; g = b; }
    }
    const d = L.d;
    const eye = (k, c) => { const a = g + turn * 0.08 * k, r = d * (1 - 0.08 * k); return [c.x + Math.cos(a) * r, c.y + Math.sin(a) * r, z]; };
    const out = { S: { eye, half: 2.6, follow: 0.5 } };
    if (kind === "chase") out.def = { ...def, label: "High pocket" };
    return out;
  };
}

// The looks a close shot of the throw leans to, one chosen for each play.
const LEADS = ["shoulder", "pocket", "chase", "hard"];
export const THROW = { shoulder: 0.9, pocket: 1.3, chase: 0.8, hard: 1.4 };
export const leadOf = (A) => LEADS[Math.floor(diceOf(A, 1) * LEADS.length) % LEADS.length];

// What a candidate for the throw loses for a muddled view of the passer
// or a lens opened wide close behind him, and gains for being the look
// this play leans to. The venue's own cameras (variant 3 up) all go under
// "shoulder" and bring a bonus of their own.
export function throwLean(tape, A, aspect) {
  const me = tape.idx.get(A.qb), lead = leadOf(A);
  const at = [-0.4, -0.1, 0.15].map((dt) => [A.relT + dt, everyoneAt(tape, Math.max(tape.t0, A.relT + dt))]);
  return (shot, beat) => {
    const e = {};
    let c = 0;
    for (const [t, all] of at) {
      shot.poseAt(clamp(t, shot.t0, beat.t1) - shot.t0, e);
      c += muddle(all, all[me], e.x, e.y, e.z, 2.6, aspect) / at.length;
    }
    const tall = aspect < 1.3 ? 1.5 : 1;
    const own = shot.v >= 3, liked = own && lead === "shoulder";
    let w = (liked ? 0.5 : 1) * (-Math.min(2, c * 1.5) - Math.min(1, Math.max(0, e.fov - 42 * tall) * 0.06));
    if (own) w += liked ? 0.6 : -1.0;
    else if (shot.kind === lead) w += 1.0;
    return w;
  };
}

// A wider shot that stays with the passer through his throw and takes in
// the ball as it leaves.
export function pocketFrame(kit, A) {
  const ux = Math.cos(A.heading), uy = Math.sin(A.heading);
  return (t, ball) => {
    const pts = [], q = kit.body(pts, A.qb, t, 3);
    const k = 1.5 * smooth(1 - (A.relT - t) / 1.0);
    for (const dx of [-3.5, 3.5]) pts.push([q.x + dx, q.y + 4, 1]);
    let cx = q.x + ux * k, cy = q.y + 1.5 + uy * k;
    if (t > A.relT) {
      pts.push([ball.x, ball.y, ball.z + 0.4]);
      const w = 0.3 * smooth((t - A.relT) / 0.5);
      cx = lerp(cx, ball.x, w); cy = lerp(cy, ball.y, w);
    }
    return { c: [cx, cy, 1.1], pts };
  };
}
