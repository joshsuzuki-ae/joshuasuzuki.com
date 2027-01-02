// Making way for a man who runs past an engaged pair and cannot step
// aside himself, such as a back on his route. His path is read ahead,
// along his route where that is known and else along his velocity. One
// side is chosen for the whole pass, the pair turns to lie more nearly
// along that path and steps off it before he arrives.
import { clamp, lerp, sat, ramp, wrap } from "../../math.js";
import { hypot2 } from "../../../../../js/gameday/hypot.js";
import { AHEAD } from "./read.js";

const DT = 1 / 60;
// room   yards kept between his path and each trunk
// most   furthest either man is moved
// lead   seconds ahead of him that the pair starts to move
// early  seconds before he arrives that it is all the way over
// back   seconds it takes to come back once he is past
// least  depth in his path needed before a pass is begun
// soon   seconds he must still be off for one to be begun
// jog    speed he must have for one to be begun
// turn   furthest the pair turns, in radians
// own    how much further one man may go than the other
// share  least share of the larger shift the other man takes
// speed, acc, spin, stiff  how quickly the shift and the turn change
// lock   seconds before he arrives after which the side is kept
// flip   gain needed to change sides, and `sunk` more per yard moved
// crowd, first, spot  weights in choosing a side
// ease   share of the easing the picture gives him that is allowed for
// now    how far the turn reached so far counts as he comes close
// keep   seconds before he arrives from which the shift only grows
// drift  share of the pair's sideways speed carried ahead
// calm   how much of its own sideways work the pair gives up meanwhile
// full   depth in his path at which it gives up all of that
const WAY = {
  room: 0.5, most: 0.85, lead: 0.8, early: 0.18, back: 0.5, least: 0.12, soon: 0.12, jog: 3, turn: 0.6, own: 0.2, share: 0.8,
  speed: 3.2, acc: 40, spin: 4, stiff: 16, lock: 0.3, flip: 0.25, sunk: 1.5, crowd: 0.5, first: 0.3, spot: 0.3,
  ease: 0.6, now: 0.5, keep: 0.3, drift: 0.5, calm: 0.6, full: 0.4,
};

// `size` scales the room to the bodies.
export function createWay(size = 1) {
  const seen = new Map();
  const goal = [0, 0, 0, 0], at = [0, 0, 0, 0], vel = [0, 0, 0, 0];
  const lo = [0, 0], hi = [0, 0], on = [0, 0], due = [0, 0], need = [0, 0];
  const T = new Float64Array(8), rel = new Float64Array(2 * (AHEAD.n + 1));
  const taken = [];
  // `lo`, `hi` bound the turn further.
  const api = { step, drop, at, vel, taken, turn: 0, on: 0, calm: WAY.calm, lo: -WAY.turn, hi: WAY.turn };
  const R = WAY.room * size;
  let tick = 0, spin = 0, wideLo = 0, wideHi = 0;

  // The entry of `around` that shows this man, if any.
  function match(around, x, y) {
    let best = null, bd = 1.1;
    for (const n of around) {
      if (taken.includes(n)) continue;
      // A man seen close by who may step aside himself is someone else.
      if (n.gain < 1.1 && n.span && (n.span.a[0] !== n.span.b[0] || n.span.a[1] !== n.span.b[1]) && !n.feet) continue;
      const d = hypot2(n.x - x, n.y - y) + (n.feet ? 0.3 : 0);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  // How much more crowded the pair would be, moved by (dx, dy).
  function crowd(around, S, dx, dy) {
    let c = 0;
    for (const n of around) {
      if (taken.includes(n)) continue;
      for (let k = 0; k < 8; k += 4) {
        const mx = (S[k] + S[k + 2]) / 2 - n.x, my = (S[k + 1] + S[k + 3]) / 2 - n.y;
        c += Math.max(0, 0.8 - hypot2(mx + dx, my + dy)) - Math.max(0, 0.8 - hypot2(mx, my));
      }
    }
    return c;
  }

  // The straight line he passes the point (cx, cy) on, as seen from the
  // pair: a spot on it, its way, his speed and the seconds until then.
  const L = { x: 0, y: 0, ux: 0, uy: 0, v: 0, t: 0, ahead: false };
  function lineOf(p, cx, cy, vx, vy) {
    const K = p.track;
    L.ahead = false;
    if (K) {
      const n = AHEAD.n, h = AHEAD.h;
      for (let i = 0; i <= n; i++) { rel[i * 2] = K[i * 2] - vx * WAY.drift * i * h; rel[i * 2 + 1] = K[i * 2 + 1] - vy * i * h; }
      let best = Infinity, bi = 0, bu = 0;
      for (let i = 0; i < n; i++) {
        const ax = rel[i * 2], ay = rel[i * 2 + 1], dx = rel[i * 2 + 2] - ax, dy = rel[i * 2 + 3] - ay, l2 = dx * dx + dy * dy;
        const u = l2 > 1e-8 ? sat(((cx - ax) * dx + (cy - ay) * dy) / l2) : 0;
        const d = hypot2(ax + dx * u - cx, ay + dy * u - cy);
        if (d < best - 1e-6) { best = d; bi = i; bu = u; }
      }
      // The way he is going there, over a fifth of a second.
      const i0 = Math.max(0, Math.min(n - 2, bu < 0.5 ? bi - 1 : bi));
      const dx = rel[i0 * 2 + 4] - rel[i0 * 2], dy = rel[i0 * 2 + 5] - rel[i0 * 2 + 1], l = hypot2(dx, dy);
      if (l / (2 * h) > 1) {
        L.ux = dx / l; L.uy = dy / l; L.v = l / (2 * h); L.t = (bi + bu) * h; L.ahead = true;
        L.x = lerp(rel[bi * 2], rel[bi * 2 + 2], bu); L.y = lerp(rel[bi * 2 + 1], rel[bi * 2 + 3], bu);
        return true;
      }
    }
    const rx = p.vx - vx, ry = p.vy - vy, v = hypot2(rx, ry);
    L.x = p.x; L.y = p.y; L.v = v;
    if (v < 1e-3) return false;
    L.ux = rx / v; L.uy = ry / v;
    L.t = Math.max(0, ((cx - p.x) * L.ux + (cy - p.y) * L.uy) / v);
    return true;
  }

  // Where each trunk lies across the line through (px, py), and when he
  // reaches it.
  function measure(S, px, py, ux, uy, v) {
    const nx = -uy, ny = ux;
    let any = 0;
    for (let k = 0; k < 2; k++) {
      const ax = S[k * 4] - px, ay = S[k * 4 + 1] - py, bx = S[k * 4 + 2] - px, by = S[k * 4 + 3] - py;
      const a0 = ax * ux + ay * uy, a1 = bx * ux + by * uy, l0 = ax * nx + ay * ny, l1 = bx * nx + by * ny;
      lo[k] = Math.min(l0, l1) - wideLo; hi[k] = Math.max(l0, l1) + wideHi;
      const tIn = (Math.min(a0, a1) - R * 0.6) / v, tOut = (-Math.max(a0, a1) - R * 0.6) / v;
      due[k] = tIn;
      on[k] = (1 - ramp(tIn, WAY.early, WAY.lead)) * (1 - ramp(tOut, 0, WAY.back));
      any = Math.max(any, on[k]);
    }
    return any;
  }
  // How far man k must go to side `sd` to be clear.
  const cost = (k, sd) => Math.max(0, sd > 0 ? R - lo[k] : R + hi[k]);
  const both = (sd) => Math.max(cost(0, sd), cost(1, sd));
  function turned(S, a, cx, cy) {
    const c = Math.cos(a), s = Math.sin(a);
    for (let i = 0; i < 8; i += 2) { const x = S[i] - cx, y = S[i + 1] - cy; T[i] = cx + x * c - y * s; T[i + 1] = cy + x * s + y * c; }
    return T;
  }
  function forget(W) { W.held = false; W.side = 0; W.own[0] = W.own[1] = 0; W.way = 0; W.deep = 0; W.keep[0] = W.keep[1] = 0; W.ease = 0; }

  // list: [{ id, x, y, vx, vy, girth, track }] in the pair's yards.
  // S: for each man [hip x, hip y, neck x, neck y] where he would stand
  // unmoved. V: how each travels. `apart` once the two have let go. The
  // pair turns about (cx, cy). G: the spots the simulation has the two
  // on, then their girths.
  function step(list, around, S, V, apart, cx, cy, G) {
    tick++;
    goal[0] = goal[1] = goal[2] = goal[3] = 0;
    taken.length = 0;
    let most = 0, busy = 0, aim = 0;
    const mx = (S[0] + S[2] + S[4] + S[6]) / 4, my = (S[1] + S[3] + S[5] + S[7]) / 4;
    const vx = apart ? (V[0] + V[2]) / 2 : V[0], vy = apart ? (V[1] + V[3]) / 2 : V[1];
    for (const p of list) {
      let W = seen.get(p.id);
      const n = match(around, p.x, p.y);
      if (n && n.feet) continue;
      const ok = lineOf(p, mx, my, vx, vy);
      // Slower than a run he is a neighbour like any other, unless he is
      // already going by.
      if ((!ok || L.v < WAY.jog) && !(W && W.held)) continue;
      if (!W) seen.set(p.id, (W = { ux: L.ux, uy: L.uy, side: 0, own: [0, 0], ox: 0, oy: 0, tick, held: false, way: 0, deep: 0, keep: [0, 0], ease: 0 }));
      W.tick = tick;
      if (n) { W.ox += (n.x - p.x - W.ox) * 0.3; W.oy += (n.y - p.y - W.oy) * 0.3; }
      else { W.ox *= 0.9; W.oy *= 0.9; }
      if (ok && L.v > 0.8) {
        const k = W.held ? 0.2 : 1;
        W.ux += (L.ux - W.ux) * k; W.uy += (L.uy - W.uy) * k;
        const l = hypot2(W.ux, W.uy) || 1; W.ux /= l; W.uy /= l;
      }
      const ux = W.ux, uy = W.uy, nx = -uy, ny = ux, v = Math.max(L.v, 1.5);
      // Set back along that line, so that he reaches the spot when he does.
      let px = L.x, py = L.y;
      if (L.ahead) { px -= ux * v * L.t; py -= uy * v * L.t; }

      // The picture eases him off the spots the two men stand on.
      const g0x = G[0] - px, g0y = G[1] - py, g1x = G[2] - px, g1y = G[3] - py;
      const lead = g0x * ux + g0y * uy <= g1x * ux + g1y * uy ? 0 : 1;
      let ease = 0, lean = 0;
      for (let j = 0; j < 2; j++) {
        const k = lead ^ j, l = (k ? g1x * nx + g1y * ny : g0x * nx + g0y * ny) - ease, gap = p.girth + G[4 + k] - Math.abs(l);
        if (gap > 0) ease -= (l >= 0 ? 1 : -1) * gap * 0.5 * WAY.ease;
        lean += clamp(l, -0.4, 0.4);
      }
      if (L.t > 0.25 || !W.held) W.ease += (ease - W.ease) * (W.held ? 0.2 : 1);
      // Where he is drawn counts as he comes close; further off, a detour
      // round the quarterback is about to end. Until then he may be
      // anywhere between his path and where that easing would put him.
      const near = 1 - ramp(L.t, 0, 0.2), off = (W.ox * nx + W.oy * ny) * near;
      const wide = (W.ease - off) * (1 - near);
      wideLo = Math.max(0, wide); wideHi = Math.max(0, -wide);
      px += nx * off; py += ny * off;

      let any = measure(S, px, py, ux, uy, v);
      // Already abreast of them, he is past before they could move.
      if (!W.held && L.t < WAY.soon) any = 0;
      if (any <= 0) { forget(W); continue; }
      if (apart) {
        for (let k = 0; k < 2; k++) {
          const c1 = cost(k, 1), c2 = cost(k, -1);
          if (!W.own[k] && Math.min(c1, c2) > WAY.least && on[k] > 0) W.own[k] = c1 <= c2 ? 1 : -1;
          need[k] = W.own[k] ? Math.min(cost(k, W.own[k]), WAY.most) * on[k] : 0;
        }
        if (!W.own[0] && !W.own[1]) continue;
      } else {
        let deep = Math.min(both(1), both(-1));
        if (deep <= WAY.least && !W.held) continue;
        deep = W.deep = Math.max(W.deep, deep);
        // Turned to lie along his path, the more the deeper in it they stand.
        const dx = (S[4] + S[6] - S[0] - S[2]) / 2, dy = (S[5] + S[7] - S[1] - S[3]) / 2;
        let d = wrap(Math.atan2(uy, ux) - Math.atan2(dy, dx));
        if (d > Math.PI / 2) d -= Math.PI; else if (d < -Math.PI / 2) d += Math.PI;
        // Square across it, keep turning the way begun.
        if (W.way && Math.sign(d) !== W.way && Math.abs(d) > 1.2) d += W.way * Math.PI;
        const turn = clamp(d, Math.max(-WAY.turn, api.lo), Math.min(WAY.turn, api.hi)) * ramp(deep, 0, 0.4);
        measure(turned(S, turn, cx, cy), px, py, ux, uy, v);
        const soon = Math.min(due[0], due[1]);
        let sd = W.side;
        if (!sd || soon > WAY.lock) {
          const f = due[0] <= due[1] ? 0 : 1, k1 = both(1), k2 = both(-1), m1 = Math.min(k1, WAY.most), m2 = Math.min(k2, WAY.most);
          const e1 = k1 + WAY.first * cost(f, 1) + WAY.crowd * crowd(around, T, nx * m1, ny * m1) - WAY.spot * lean;
          const e2 = k2 + WAY.first * cost(f, -1) + WAY.crowd * crowd(around, T, -nx * m2, -ny * m2) + WAY.spot * lean;
          const pick = e1 <= e2 ? 1 : -1;
          // Ground already covered counts against changing sides.
          const gone = sd ? Math.max(0, (((at[0] + at[2]) * nx + (at[1] + at[3]) * ny) / 2) * sd) : 0;
          if (!sd || (sd !== pick && Math.abs(e1 - e2) > WAY.flip + WAY.sunk * gone)) { sd = pick; W.keep[0] = W.keep[1] = 0; }
        }
        // Close by, what the turn has not yet given is made up by moving.
        const mix = WAY.now * (1 - ramp(soon, 0.1, 0.5));
        if (mix > 0) measure(turned(S, lerp(turn, api.turn, mix), cx, cy), px, py, ux, uy, v);
        W.side = W.own[0] = W.own[1] = sd;
        const w = Math.max(on[0], on[1]), held = Math.min(due[0], due[1]) < WAY.keep;
        for (let k = 0; k < 2; k++) {
          const q = Math.min(cost(k, sd), WAY.most);
          need[k] = held ? (W.keep[k] = Math.max(W.keep[k], q)) : q;
        }
        const big = Math.max(need[0], need[1]);
        for (let k = 0; k < 2; k++) need[k] = Math.max(need[k], big * WAY.share, big - WAY.own) * w;
        if (Math.abs(turn) > 0.05) W.way = Math.sign(turn);
        if (deep * w >= most) { most = deep * w; aim = turn * w; }
        busy = Math.max(busy, w * ramp(deep, WAY.least, WAY.full));
      }
      W.held = true;
      if (n) taken.push(n);
      for (let k = 0; k < 2; k++) { goal[k * 2] += nx * W.own[k] * need[k]; goal[k * 2 + 1] += ny * W.own[k] * need[k]; }
    }
    if (seen.size && tick % 30 === 0) for (const [id, W] of seen) if (tick - W.tick > 20) seen.delete(id);

    for (let k = 0; k < 4; k += 2) {
      const g = hypot2(goal[k], goal[k + 1]);
      if (g > WAY.most) { goal[k] *= WAY.most / g; goal[k + 1] *= WAY.most / g; }
      const w = g > hypot2(at[k], at[k + 1]) ? WAY.stiff : 8;
      let ax = (goal[k] - at[k]) * w * w - 2 * w * vel[k], ay = (goal[k + 1] - at[k + 1]) * w * w - 2 * w * vel[k + 1];
      const a = hypot2(ax, ay);
      if (a > WAY.acc) { ax *= WAY.acc / a; ay *= WAY.acc / a; }
      vel[k] += ax * DT; vel[k + 1] += ay * DT;
      const s = hypot2(vel[k], vel[k + 1]);
      if (s > WAY.speed) { vel[k] *= WAY.speed / s; vel[k + 1] *= WAY.speed / s; }
      at[k] += vel[k] * DT; at[k + 1] += vel[k + 1] * DT;
    }
    if (!apart) {
      const w = Math.abs(aim) > Math.abs(api.turn) ? WAY.stiff : 8;
      spin = clamp(spin + ((aim - api.turn) * w * w - 2 * w * spin) * DT, -WAY.spin, WAY.spin);
      api.turn += spin * DT;
    }
    api.on += (busy - api.on) * 0.15;
    return at;
  }
  // The turn has been taken into where the men stand.
  function drop() { api.turn = 0; spin = 0; }
  return api;
}

// How far each rusher is drawn off his place for such a man, by his
// simulated self, for those who watch him.
const moved = new WeakMap();
export function tellMoved(man, by) { if (by) moved.set(man, by); else moved.delete(man); }
// [x, y] in the pair's yards, or null.
export const movedBy = (man) => moved.get(man) || null;
