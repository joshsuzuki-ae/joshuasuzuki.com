// What a camera on a catch shows of the catch itself in First Person's
// broadcast replay: whether the hands and the ball coming into them are
// in view, whether the ball seems to skim the turf on its way, and
// whether the shot opens looking through traffic.
import { clamp, lerp, smooth, wrap } from "./geom.js";
import { aloft, drawnAt } from "./fp-edit-frame.js";
import { everyoneAt } from "./fp-edit-judge.js";


// Which way the man taking the ball turns his chest, as the animation
// turns him: to the passer when slow, part of the way at a run, and only
// a little when it comes over his shoulder.
export function chestOf(p, src, T, { defender = false, screen = false, foe = 99 } = {}) {
  const speed = Math.hypot(p.vx || 0, p.vy || 0);
  if (defender) {
    const off = wrap(src - p.f);
    return { chest: p.f + off * 0.8, over: false, speed };
  }
  const way = speed > 2.5 ? Math.atan2(p.vy, p.vx) : p.f;
  const line = way + wrap(src - way) * clamp((5.5 - speed) / 2, 0, 1);
  const off = wrap(src - line), a = Math.abs(off);
  const over = !screen && speed > 4.2 && a > 2.05 && T > 0.8;
  // Dead behind him, or with a defender on him, either shoulder may be
  // the one: count both.
  if (over && a > (foe < 1.3 ? 2.6 : 3.05)) return { chest: line, over, either: true, speed };
  return { chest: line + off * (over ? 0.52 : 0.8), over, speed };
}

// How much a body at (x, y) hides the point (px, py, pz) from the eye.
function hides(ex, ey, ez, px, py, pz, x, y, rad, top) {
  const dx = px - ex, dy = py - ey, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
  const qx = x - ex, qy = y - ey, along = qx * ux + qy * uy;
  if (along < 0.5 || along > len - 0.08) return 0;
  const k = len / along, off = Math.abs(qx * uy - qy * ux) * k;
  if (off > rad * 1.5) return 0;
  const over = ez + (top - ez) * k - pz;
  return (1 - smooth((off - rad * 0.6) / (rad * 0.9))) * clamp((over + 0.1) / 0.4, 0, 1) * smooth((len - along - 0.08) / 0.2);
}

// Everything about one catch that its cameras are judged on. `t0` is when
// the shot opens. `who` is the man the ball goes to.
export function sightOf(tape, A, t0, { who = A.subject, tip = false } = {}) {
  const s = tape.s || {}, me = tape.idx.get(who), key = A.keyT;
  const last = Math.max(A.airT, key - 1 / 60);
  const p = tape.P(who, last), b = aloft(tape, A, last);
  const src = Math.atan2(A.from.y - p.y, A.from.x - p.x);
  const man = tape.all[me] || {};
  const sc = s.screen, screen = !!(sc && sc.targetId === who);
  const defender = A.kind === "int" || tip || man.side === "D";
  let foe = 99;
  for (const d of s.defense || []) { const q = tape.P(d.id, last); foe = Math.min(foe, Math.hypot(q.x - b.x, q.y - b.y)); }
  const body = tip ? { chest: src, over: false } : chestOf(p, src, A.T, { defender, screen, foe });
  const z = clamp(b.z, 1.0, 2.2);
  // A ball that comes down well away from him is judged where it lands.
  const astray = Math.hypot(b.x - p.x, b.y - p.y) > 1.6;
  const reach = body.over ? 0.45 : 0.5;
  const hands = astray ? [[b.x, b.y, z]]
    : body.either ? [-1.5, 1.5].map((d) => [p.x + Math.cos(body.chest + d) * reach, p.y + Math.sin(body.chest + d) * reach, Math.max(z, 1.7)])
    : [[p.x + Math.cos(body.chest) * reach, p.y + Math.sin(body.chest) * reach, tip ? Math.max(z, 2.1) : z]];

  const around = (t, x, y, r) => everyoneAt(tape, t).filter((q, j) => j !== me && Math.abs(q.x - x) < r && Math.abs(q.y - y) < r);
  const others = around(last, p.x, p.y, 9);
  // The last yards of the flight.
  const coming = [];
  for (const [dt, w] of [[0.16, 0.6], [0.09, 1], [0.04, 1.2]]) {
    const t = last - dt;
    if (t < A.airT) continue;
    const q = aloft(tape, A, t), m = tape.P(who, t);
    coming.push({ q, m, w, others: around(t, q.x, q.y, 9) });
  }
  // The flight as this shot shows it.
  const flight = [], from = Math.max(t0, A.airT + 0.12), to = last - 0.08;
  if (to > from) for (let i = 0; i < 6; i++) {
    const t = lerp(from, to, (i + 0.5) / 6), q = aloft(tape, A, drawnAt(A, t)), m = tape.P(who, t);
    if (Math.hypot(q.x - m.x, q.y - m.y) > 3) flight.push({ q, m });
  }
  // Who stands about as the shot opens.
  const opening = [0.03, 0.2, 0.4].map((dt) => {
    const t = Math.min(t0 + dt, Math.max(t0 + 0.03, key)), all = everyoneAt(tape, t);
    return { all, p: all[me] };
  });
  const line = A.dist > 3 ? A.heading : src + Math.PI;
  return { p, line, chest: body.chest, over: !!body.over, either: !!body.either, astray, tip, hands, others, coming, flight, opening, memo: new Map() };
}

// 0 with the hands in plain view, 1 with them hidden behind him or
// another man.
export function hiddenHands(G, ex, ey, ez) {
  const { p } = G, toEye = Math.atan2(ey - p.y, ex - p.x);
  let own = 0;
  if (!G.astray) {
    const off = Math.abs(wrap(toEye - G.chest));
    // From behind, his body covers them. With either side possible the
    // passer's side sees both.
    own = G.either ? 0.5 * (1 - smooth((off - 1.2) / 1.4)) : smooth((off - 1.3) / 1.1);
  }
  let at = 0;
  for (const h of G.hands) {
    let c = 0;
    for (const q of G.others) c = Math.max(c, hides(ex, ey, ez, h[0], h[1], h[2], q.x, q.y, 0.42, q.down > 0 ? 0.6 : 2.1));
    at += c / G.hands.length;
  }
  let way = 0, ws = 0;
  for (const { q, m, w, others } of G.coming) {
    let c = hides(ex, ey, ez, q.x, q.y, q.z, m.x, m.y, 0.34, 2.0);
    for (const o of others) c = Math.max(c, hides(ex, ey, ez, q.x, q.y, q.z, o.x, o.y, 0.4, o.down > 0 ? 0.6 : 2.1));
    way += w * c; ws += w;
  }
  way = ws ? way / ws : 0;
  // From beyond him the ball comes in behind his body.
  const axis = G.astray ? 0 : 1 - smooth((Math.abs(wrap(toEye - G.line)) - 0.6) / 1.4);
  return clamp(Math.max(own, at, 0.8 * way) + 0.4 * axis, 0, 1.4);
}

// 0 when the ball crosses the picture or drops into his hands, 1 when it
// comes up from under his feet as if it skimmed the turf.
export function skims(G, ex, ey, ez) {
  if (!G.flight.length) return 0;
  let sum = 0;
  for (const { q, m } of G.flight) {
    const dm = Math.hypot(m.x - ex, m.y - ey) || 1, db = Math.hypot(q.x - ex, q.y - ey) || 1;
    const foot = Math.atan2(ez, dm), head = Math.atan2(ez - 2, dm), tall = Math.max(1e-3, foot - head);
    // Height of the ball against the man, in his heights above his feet.
    const up = (foot - Math.atan2(ez - q.z, db)) / tall;
    const across = (Math.abs(wrap(Math.atan2(q.y - ey, q.x - ex) - Math.atan2(m.y - ey, m.x - ex))) * Math.cos((foot + head) / 2)) / tall;
    const low = 1 - smooth((up - 0.2) / 0.35);
    const under = 1 - smooth((across - 1.2 - Math.max(0, -up)) / 1.5);
    sum += low * under;
  }
  return clamp((sum / G.flight.length) * 2.2, 0, 1);
}

// How crowded the opening of a shot is from the eye: bodies across the
// man, and bodies packed in front of and about him.
export function traffic(G, ex, ey, ez) {
  let sum = 0;
  for (const { all, p } of G.opening) {
    const vx = p.x - ex, vy = p.y - ey, len = Math.hypot(vx, vy) || 1, ux = vx / len, uy = vy / len;
    let hid = 0, crowd = 0;
    for (let i = 0; i < all.length; i++) {
      const q = all[i];
      if (q === p) continue;
      const qx = q.x - ex, qy = q.y - ey, along = qx * ux + qy * uy;
      if (along < 0.5 || along > len + 4) continue;
      const k = len / along, off = Math.abs(qx * uy - qy * ux) * k;
      if (off > 3.5) continue;
      const top = ez + ((q.down > 0 ? 0.6 : 2.0) - ez) * k, foot = ez - ez * k;
      const tall = clamp((Math.min(2, top) - Math.max(0, foot)) / 2, 0, 1);
      if (tall <= 0) continue;
      if (along < len - 0.2) {
        hid = Math.max(hid, (1 - smooth((off - 0.3) / 0.6)) * tall);
        crowd += (1 - smooth((off - 0.8) / 2.4)) * tall;
      } else crowd += 0.35 * (1 - smooth((off - 0.6) / 1.6)) * tall;
    }
    sum += hid + 0.3 * clamp(crowd - 0.8, 0, 3);
  }
  return sum / G.opening.length;
}

// The three together, as one cost for choosing where a camera stands.
export function sightCost(G, ex, ey, ez) {
  const k = `${Math.round(ex * 4)},${Math.round(ey * 4)},${Math.round(ez * 4)}`;
  let c = G.memo.get(k);
  if (c === undefined) {
    c = hiddenHands(G, ex, ey, ez) * 1.6 + skims(G, ex, ey, ez) * 1.4 + Math.min(1.6, traffic(G, ex, ey, ez)) * 0.9;
    G.memo.set(k, c);
  }
  return c;
}

// Of `steps` bearings from a0 to a1 about the man, the one that shows the
// catch best. `more(ex, ey, ez)` adds any other cost.
export function bestBearing(G, a0, a1, d, z, like, pull = 0.3, more = null, steps = 9) {
  let best = like, least = Infinity;
  for (let i = 0; i < steps; i++) {
    const a = lerp(a0, a1, i / (steps - 1)), ex = G.p.x + Math.cos(a) * d, ey = G.p.y + Math.sin(a) * d;
    const c = sightCost(G, ex, ey, z) + pull * Math.abs(a - like) + (more ? more(ex, ey, z) : 0);
    if (c < least - 1e-9) { least = c; best = a; }
  }
  return wrap(best);
}

// How many men stand close about the catch and the way into it.
export function crowding(tape, id, t0, key) {
  const me = tape.idx.get(id);
  let most = 0;
  for (const t of [t0, (t0 + key) / 2, key]) {
    const all = everyoneAt(tape, t), p = all[me];
    let c = 0;
    for (const q of all) if (q !== p) c += 1 - smooth((Math.hypot(q.x - p.x, q.y - p.y) - 2) / 4);
    most = Math.max(most, c);
  }
  return most;
}

// What a baked candidate loses for hiding the catch, skimming the ball or
// opening in traffic. It stands outside the other costs' ceiling, so that
// a hidden catch is not taken for being a little larger or calmer.
export function sightLean(G) {
  return (shot, beat) => {
    const dur = Math.max(0.1, Math.min(shot.dur, beat.t1 - beat.t0)), e = {};
    shot.poseAt(clamp(beat.key - shot.t0, 0, dur), e);
    const hid = hiddenHands(G, e.x, e.y, e.z);
    shot.poseAt(clamp((beat.key - shot.t0) * 0.5, 0, dur), e);
    const low = skims(G, e.x, e.y, e.z);
    shot.poseAt(Math.min(dur, 0.1), e);
    const jam = Math.min(1.8, traffic(G, e.x, e.y, e.z));
    return -Math.min(2.6, hid * 3 + low * 2.5 + jam * 2);
  };
}

// How much better the catch is seen from one side of the field than the
// other: positive when looking toward +x (from the left sideline) is
// clearer, as the director counts sides.
export function sideFor(G) {
  const best = [Infinity, Infinity];
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2, look = -Math.cos(a);
    if (Math.abs(look) < 0.4) continue;
    for (const z of [7, 14]) {
      const k = look > 0 ? 0 : 1;
      best[k] = Math.min(best[k], sightCost(G, G.p.x + Math.cos(a) * 30, G.p.y + Math.sin(a) * 30, z));
    }
  }
  return best[1] - best[0];
}

// Leans the shots before a catch to the side it is best seen from, so the
// cut to it need not cross the line. `by` is sideFor()'s answer.
export function sideLean(by) {
  const w = Math.min(2.5, Math.abs(by) * 2.5), want = Math.sign(by);
  return (shot) => {
    const c = Math.cos(shot.j.view);
    return Math.abs(c) > 0.35 && Math.sign(c) !== want ? -w : 0;
  };
}
