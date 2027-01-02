// Hand fighting in a run block. Each man keeps one hand locked on the
// other while the second punches, swats, clubs or swims to a new hold.
// Holds are spots on the opponent's trunk and pads, so a hand that is on
// stays on however the two move.
import { SIDES } from "../../rig.js";
import { clamp, lerp, sat, smooth } from "../../math.js";
import { v3, normTo } from "../../scratch.js";
import { gripAt, topAt, rimAt } from "./room.js";

const DT = 1 / 60;
// Holds: [height, angle out from the line between them, share on top of the pad].
const HOLDS = [
  // Blocker: inside on the chest, up under the pads, round the ribs.
  [[1.5, 0.45, 0], [1.64, 0.7, 0], [1.42, 0.8, 0], [1.6, 1.0, 0], [1.68, 0.8, 0.7], [1.46, 0.35, 0]],
  // Defender: on the front, the outside and the top of the pads.
  [[1.64, 0.8, 0], [1.66, 1.2, 0.3], [1.68, 1.0, 1], [1.56, 0.7, 0], [1.62, 1.35, 0], [1.68, 0.75, 0.9]],
];
// Holds that show from behind the blocker, on the outline of the pads:
// [0 top .. 1 side, toward the front]. The blocker clamps the outside of
// the defender's shoulder; the defender reaches over the blocker's pads.
const SHOW = [
  [[0.75, 0.4], [1, 0.2], [0.6, 0.5]],
  [[0.1, -0.3], [0.4, -0.4], [0.7, -0.2]],
];
// off: how far the hand leaves the body. up, wide: its arc. dur: seconds.
// both: the locked hand slides to a new hold too.
const MOVES = {
  hold: null,
  punch: { dur: 0.26, off: 0.13, up: -0.06, wide: 0.12 },
  swat: { dur: 0.26, off: 0.13, up: 0.12, wide: 0.18 },
  club: { dur: 0.32, off: 0.12, up: 0.18, wide: 0.1, to: 2 },
  swim: { dur: 0.34, off: 0.1, up: 0.2, wide: 0.08, to: 5 },
  slide: { dur: 0.28, off: 0, up: 0, wide: 0 },
  ride: { dur: 0.22, off: 0.04, up: -0.06, wide: 0.06 },
  wrench: { dur: 0.22, off: 0, up: 0, wide: 0, both: true },
};

const p2 = v3(), n2 = v3();

// `k`: 0 blocker, 1 defender.
export function createHands(k, R) {
  const H = HOLDS[k];
  const hands = [0, 1].map((i) => ({ i, h: 0, a: 0, top: 0, h0: 0, a0: 0, t0p: 0, h1: 0, a1: 0, t1p: 0, u: 0.5, f: 0, u0: 0.5, f0: 0, u1: 0.5, f1: 0, rim: 0, at: -9, M: null, spot: -1, near: 0, p: [0, 0, 0], n: [0, 0, 1], off: 0, up: 0, wide: 0, busy: 0 }));
  const S = { hands, seen: 0, lock: 0, t: 0, idle: 0.3 + R() * 0.3, sx: 1, sy: 0, init, step, place };
  function set(h, j) {
    const G = H[j], V = SHOW[k][j % 3];
    h.spot = j; h.h0 = h.h; h.a0 = h.a; h.t0p = h.top; h.u0 = h.u; h.f0 = h.f;
    h.h1 = G[0] + (R() - 0.5) * 0.04; h.a1 = G[1] + (R() - 0.5) * 0.15; h.t1p = G[2];
    h.u1 = V[0] + (R() - 0.5) * 0.15; h.f1 = V[1] + (R() - 0.5) * 0.15;
  }
  // `lock`: the hand that holds on. `show`: the hand in view, or -1.
  function init(lock, show, view) {
    S.lock = lock;
    for (const h of hands) {
      set(h, h.i === lock ? 0 : 1 + Math.floor(R() * 2));
      h.h = h.h0 = h.h1; h.a = h.a0 = h.a1; h.top = h.t0p = h.t1p; h.u = h.u0 = h.u1; h.f = h.f0 = h.f1;
      h.rim = h.i === show ? view : 0;
    }
  }
  function go(h, M, delay, to) {
    let j = to ?? Math.floor(R() * H.length);
    if (j === h.spot) j = (j + 1 + Math.floor(R() * (H.length - 1))) % H.length;
    set(h, j);
    h.M = M; h.at = S.t + delay;
  }
  function begin(kind, delay = 0) {
    const M = MOVES[kind];
    if (!M) return;
    const free = hands[S.lock ^ 1], held = hands[S.lock];
    // Never both in the air: the locked hand only slides.
    if (M.both) { go(free, M, delay); go(held, MOVES.slide, delay + 0.03); return; }
    if (free.M && S.t - free.at < free.M.dur * 0.6) return;
    go(free, M, delay, k && M.to !== undefined ? M.to : undefined);
    if (R() < 0.6) go(held, MOVES.slide, delay + 0.12);
  }
  // `show`, `view`: the hand in view now and how much it should show.
  function step(cmd, lock, show, view) {
    if (lock !== S.lock && !(hands[0].off > 0.01 || hands[1].off > 0.01)) S.lock = lock;
    if (cmd.n !== S.seen) { S.seen = cmd.n; begin(cmd.kind, Math.max(0, cmd.t - S.t)); S.idle = 0.35 + R() * 0.3; }
    S.idle -= DT;
    if (S.idle <= 0) { S.idle = 0.3 + R() * 0.3; begin(R() < 0.3 ? "punch" : "slide"); }
    for (const h of hands) {
      h.off = h.up = h.wide = 0; h.busy = 0;
      h.rim += clamp((h.i === show ? view : 0) - h.rim, -0.06, 0.06);
      if (!h.M) continue;
      const M = h.M, u = sat((S.t - h.at) / M.dur), e = smooth(u * 1.15 - 0.1), arc = Math.sin(Math.PI * u) ** 2;
      h.h = lerp(h.h0, h.h1, e); h.a = lerp(h.a0, h.a1, e); h.top = lerp(h.t0p, h.t1p, e);
      h.u = lerp(h.u0, h.u1, e); h.f = lerp(h.f0, h.f1, e);
      const lift = h.i === S.lock ? 0 : 1;
      h.off = M.off * arc * lift; h.up = M.up * arc * (lift || 0.3); h.wide = M.wide * arc * (lift || 0.3); h.busy = arc * lift;
      if (u >= 1) h.M = null;
    }
    S.t += DT;
  }
  // Where hand `i` holds on `O`. `face`: the angle round O's trunk at
  // which this man stands.
  function spot(h, O, face, near, lift) {
    const sg = SIDES[h.i].sg;
    const ang = clamp(face - sg * h.a * (1 - 0.8 * near), -1.9, 1.9);
    gripAt(O, lerp(h.h, 1.56, near * 0.5), ang, lift, h.p, h.n);
    const top = h.top * (1 - 0.6 * near);
    if (top > 0.01) { topAt(O, h.i ^ 1, 0.6 + 0.4 * sat(h.a - 0.7), 0.3, lift, p2, n2); blend(h, top); }
    if (h.rim > 0.01) {
      // Out of reach, the hold comes forward round the pad.
      rimAt(O, S.sx, S.sy, h.u, lerp(h.f, 0.7, near), lift, p2, n2);
      blend(h, h.rim * (1 - 0.15 * near));
    }
    return h;
  }
  function blend(h, w) {
    for (let c = 0; c < 3; c++) { h.p[c] = lerp(h.p[c], p2[c], w); h.n[c] = lerp(h.n[c], n2[c], w); }
    normTo(h.n, h.n);
  }
  // `so`: his shoulder; `reach`: how far it holds.
  function place(i, O, face, so, reach, lift) {
    const h = hands[i];
    // Out of reach, the hold comes round toward him.
    spot(h, O, face, 0, lift);
    const d = Math.sqrt((h.p[0] - so[0]) ** 2 + (h.p[1] - so[1]) ** 2 + (h.p[2] - so[2]) ** 2);
    const want = sat((d - reach * 0.85) / (reach * 0.22));
    h.near = S.t <= DT ? want : h.near + clamp(want - h.near, -0.05, 0.1);
    return h.near > 0.001 ? spot(h, O, face, h.near, lift) : h;
  }
  return S;
}
