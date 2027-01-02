// Room between players going for the same pass. Each would step to where
// the ball comes down in front of him, which is often where another
// steps too. This works out how far apart each pair's chests should be
// when the ball arrives and on the way there, and moves them apart along
// one shared line. Whoever may well take it only slides round the ball,
// so that his hands still reach it; the man less likely to gives the
// rest. Afterwards whoever came away without it steps clear. The
// correction rides on top of the catcher's own offset.
import { clamp, lerp, smooth, damp } from "../../locomotion/math.js";
import { sizeOf } from "./body.js";
import { arrival, itemOf, breaks } from "./flight.js";
import { trims, trimApart } from "./apart-solid.js";

const ROOM = 1.42; // between chests, in half widths of the two trunks
const LATER = 1.5; // and once the ball has come down
const MOST = 0.7; // furthest one man is moved, in yards at scale 1
const SEEN = 5; // most players kept track of on one flight

const flights = new WeakMap();
// Those going for this pass, so that each finds the others at once.
function crowdOf(f) {
  let G = flights.get(f);
  if (!G) flights.set(f, (G = { key: NaN, of: null, ids: [] }));
  if (G.key !== f.key || G.of !== f.of) { G.key = f.key; G.of = f.of; G.ids.length = 0; }
  return G;
}
// Once a frame: after a cut the crowd gathers afresh.
export function clearCrowd(f) { const G = flights.get(f); if (G) G.ids.length = 0; }

export function createApart() {
  return {
    x: 0, y: 0, vx: 0, vy: 0, // the correction and how fast it moves
    gx: 0, gy: 0, ramp: 0, // his own offset when it arrives, and how far along it is
    cx: 0, cy: 0, // his chest from his root
    id: "", ax: 0, ay: 0, // the man he keeps off and the way out
    give: 0, on: 0, // how much of the way he gives; how crowded they are
    tx: 0, ty: 0, took: false,
  };
}
export function resetApart(A) {
  A.x = A.y = A.vx = A.vy = A.gx = A.gy = A.ramp = A.cx = A.cy = A.ax = A.ay = A.give = A.on = A.tx = A.ty = 0;
  A.id = ""; A.took = false;
}

const free = (I) => !I.eyes && !I.down && (!I.why || (I.why === "catch" && I.legs && !I.hands.press));
const hit = (m) => m.owned > 0 && !m.over;
const halfOf = (m) => sizeOf(m.sk).wide * m.frame.k;

// Chest from the root, over the ground, as last posed.
const off = [0, 0];
function chestOff(m) {
  const g = m.fk.gp, f = m.frame, c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k;
  const X = (g[24] + g[54]) / 2, Z = (g[26] + g[56]) / 2;
  off[0] = Z * c - X * s; off[1] = Z * s + X * c;
  const n = Math.hypot(off[0], off[1]), most = 0.35 * f.k;
  if (n > most) { off[0] *= most / n; off[1] *= most / n; }
  return off;
}

// One of a pair while the ball is in the air.
const man = () => ({ x: 0, y: 0, ux: 0, uy: 0, nx: 0, ny: 0, gx: 0, gy: 0, ramp: 0, claim: 0, hold: 0, arm: 0.6, px: 0, py: 0 });
const P1 = man(), P2 = man(), Q0 = man();

function rate(Q, def, swat, target, far, k) {
  far /= k;
  const c = 1 - smooth(0.15, 1.7, far);
  Q.claim = !def ? 0.4 + c + (target ? 0.15 : -0.1) : swat ? 0.4 * c : 0.25 + c;
  // How much his reach to the ball matters.
  Q.hold = !def ? 1 - smooth(0.8, 1.6, far) : swat ? 0.6 * (1 - smooth(0.2, 0.6, far)) : 0.8 * (1 - smooth(0.5, 1.2, far));
}

const holdOf = (C, m, f, k) => { rate(Q0, C.def, C.style === "swat", m.id === f.id, C.far, k); return Q0.hold; };

// How far along (ax, ay) the point (dx, dy) must go to be R from the origin.
function clear(dx, dy, ax, ay, R) {
  const d2 = dx * dx + dy * dy;
  if (d2 >= R * R) return 0;
  const b = dx * ax + dy * ay;
  return -b + Math.sqrt(Math.max(0, b * b - d2 + R * R));
}

// Moves Q by (px, py) as far as his reach to the ball allows. What he
// cannot give straight away from it he gives round it, toward `side`.
function place(Q, px, py, bx, by, k, side) {
  const rx = Q.x - bx, ry = Q.y - by, r = Math.hypot(rx, ry), h = Q.hold;
  if (r > 0.05 && h > 0.01) {
    const ux = rx / r, uy = ry / r;
    let out = px * ux + py * uy, t = -px * uy + py * ux;
    const most = lerp(MOST * k, clamp(1.0 * Q.arm - r, 0.06 * k, 0.22 * k), h);
    const least = -lerp(MOST * k, 0.12 * k, h), wide = lerp(MOST * k, 0.34 * k, h);
    const kept = clamp(out, least, most);
    // Round the way the push already leans, or the pair's own way.
    if (kept !== out) t += clamp(t / (0.08 * k) + 0.5 * side, -1, 1) * Math.abs(out - kept);
    out = kept;
    t = clamp(t, -wide, wide);
    px = ux * out - uy * t; py = uy * out + ux * t;
  }
  const n = Math.hypot(px, py), lim = lerp(MOST, 0.36, h) * k;
  if (n > lim) { px *= lim / n; py *= lim / n; }
  Q.px = px; Q.py = py;
}

const sol = { ax: 0, ay: 0, need: 0, give: 0.5 };
// Parts P1 from P2. Both men run the same sum, P1 always the same one.
// (hx, hy): the line held from before, or 0.
// `fixed`: the one of them already placed on this frame, whose push stands.
function part(R, bx, by, fx, fy, left, k, hx, hy, dt, fixed) {
  const give = lerp(0.25, 0.8, smooth(-0.8, 0.8, P2.claim - P1.claim));
  // Where both will be, as far in as their steps have come.
  const ra = Math.min(1, P1.ramp + 0.4), rb = Math.min(1, P2.ramp + 0.4);
  const dx = P1.x - P1.gx * (1 - ra) - (P2.x - P2.gx * (1 - rb)), dy = P1.y - P1.gy * (1 - ra) - (P2.y - P2.gy * (1 - rb));
  const nx = P1.nx - P2.nx, ny = P1.ny - P2.ny;
  const lead = 1 - smooth(0.55, 0.95, left);
  sol.need = 0; sol.give = give;
  if ((dx * dx + dy * dy >= R * R || lead <= 0) && nx * nx + ny * ny >= R * R) return sol;
  // Out the way they already lie, and round the ball where they stand
  // one behind the other.
  const soon = smooth(0.6, 0.2, left);
  let lx = lerp(nx, dx, 0.4 + 0.6 * soon) + 0.7 * (P1.ux - P2.ux), ly = lerp(ny, dy, 0.4 + 0.6 * soon) + 0.7 * (P1.uy - P2.uy);
  const mx = (P1.x + P2.x) / 2 - bx, my = (P1.y + P2.y) / 2 - by, mr = Math.hypot(mx, my);
  let side = 1;
  if (mr > 0.05) {
    const qx = -my / mr, qy = mx / mr, along = hx || hy ? hx * qx + hy * qy : lx * qx + ly * qy;
    side = along < 0 ? -1 : 1;
    const bias = 0.3 * k * smooth(0.1, 0.3, mr / k) * side;
    lx += qx * bias; ly += qy * bias;
  }
  lx -= fy * 0.03; ly += fx * 0.03;
  let l = Math.hypot(lx, ly) || 1, ax = lx / l, ay = ly / l;
  if (hx || hy) {
    // Hold to the side taken.
    if (fixed || ax * hx + ay * hy < 0.3) { ax = hx; ay = hy; }
    else { const e = damp(0.1, dt); ax = hx + (ax - hx) * e; ay = hy + (ay - hy) * e; l = Math.hypot(ax, ay) || 1; ax /= l; ay /= l; }
  }
  const need = Math.min(Math.max(clear(dx, dy, ax, ay, R) * lead, clear(nx, ny, ax, ay, R)), 1.1 * k);
  sol.ax = ax; sol.ay = ay; sol.need = need;
  // The one who gives less is placed first; the other makes up the rest.
  if (fixed) {
    const O = fixed === P1 ? P2 : P1, s = fixed === P1 ? 1 : -1, rest = clamp(need - s * (fixed.px * ax + fixed.py * ay), 0, 1.1 * k);
    O.hold *= 0.75;
    place(O, -s * ax * rest, -s * ay * rest, bx, by, k, -s * side);
    return sol;
  }
  const A = give <= 0.5 ? P1 : P2, B = A === P1 ? P2 : P1, s = A === P1 ? 1 : -1, g = A === P1 ? give : 1 - give;
  place(A, s * ax * need * g, s * ay * need * g, bx, by, k, s * side);
  const got = s * (A.px * ax + A.py * ay);
  const rest = clamp(need - got, 0, 1.1 * k);
  place(B, -s * ax * rest, -s * ay * rest, bx, by, k, -s * side);
  // And what he could not give comes back to the first.
  const got2 = -s * (B.px * ax + B.py * ay);
  if (got + got2 < need - 0.01) { const more = need - got2; place(A, s * ax * more, s * ay * more, bx, by, k, s * side); }
  return sol;
}

function fill(Q, C, m, f, x, y, vx, vy, h, k) {
  const A = C.apart;
  Q.ux = C.pred.x; Q.uy = C.pred.y; Q.gx = A.gx; Q.gy = A.gy; Q.ramp = A.ramp;
  Q.x = C.pred.x + A.gx + A.cx; Q.y = C.pred.y + A.gy + A.cy;
  Q.nx = x + C.ox + A.cx + vx * h; Q.ny = y + C.oy + A.cy + vy * h;
  Q.arm = sizeOf(m.sk).arm * m.frame.k;
  rate(Q, C.def, C.style === "swat", m.id === f.id, C.far, k);
}

const ghost = { x: 0, y: 0, vx: 0, vy: 0, face: 0 };

// Adds a push to the sum without doubling what is already there.
const sum = [0, 0];
function join(px, py) {
  const n = Math.hypot(px, py);
  if (n < 1e-5) return;
  const have = (sum[0] * px + sum[1] * py) / n;
  if (have < n) { const a = (n - Math.max(0, have)) / n; sum[0] += px * a; sum[1] += py * a; }
}

// Steps his correction. Called once his own offset for the frame is set.
export function stepApart(C, m, F, f, dt, cut) {
  if (C.lane || f.flip) return;
  if (trims(f)) return trimApart(C, m, F, f, dt, cut);
  const A = C.apart, I = m.intent, s = F.play, going = C.mode === "go";
  if (!going && (C.mode === "held" || (!f.air && f.taker === m.id))) A.took = true;
  const G = crowdOf(f), ids = G.ids;
  if (ids.length < SEEN && !ids.includes(m.id)) ids.push(m.id);
  // Just cut in, the other man may not have been stepped yet.
  let extra = null;
  if (going && cut) {
    extra = C.def ? f.rec : f.foe && f.foeD < (breaks(s, f.foe.p) ? 1.7 + (f.wide || 0) : 1.5) ? f.foe : null;
    if (extra && (extra.p.id === m.id || F.man(extra.p.id))) extra = null;
  }
  const k = Math.max(1, F.scale || 1);
  if (!cut) {
    chestOff(m);
    const e = damp(0.08, dt);
    A.cx += (off[0] - A.cx) * e; A.cy += (off[1] - A.cy) * e;
  }
  if (ids.length < 2 && !extra && !A.x && !A.y && !A.on) return;

  let w = 1;
  if (!going) {
    // A completion run on with belongs to the chase and the tackle.
    const live = !!f.taker && s.phase !== "dead" && !(F.holder && F.holder.side === "D");
    w = live ? 1 - smooth(0.25, 0.6, C.t) : 1 - smooth(1.1, 1.9, C.t);
    // Once he has settled back, he is not moved off again.
    if (C.mode === "out" && !A.x && !A.y) w = 0;
    if (hit(m) || I.hands.press) w = 0;
    else if (!free(I)) w *= 0.5;
  }
  sum[0] = sum[1] = 0;
  let best = 0, bid = "", bax = 0, bay = 0, bgive = 0;
  if (w > 0) for (let i = 0; i <= ids.length; i++) {
    const guess = i === ids.length;
    if (guess && !extra) break;
    const id = guess ? extra.p.id : ids[i];
    if (id === m.id) continue;
    // Only someone drawn this frame.
    let o = guess ? null : F.man(id);
    const it = guess ? extra : o ? o.it : cut ? null : itemOf(F, id);
    if (!it) continue;
    if (!o && !guess) o = F.last(id);
    if (!guess && (!o || o.intent.eyes)) continue;
    const O = o && o.catcher && o.catcher.mode && o.catcher.key === f.key && o.catcher.of === f.of && !o.catcher.lane ? o.catcher : null;
    if (!O && !guess && (going || id !== A.id)) continue;
    if (Math.abs(it.x - I.x) > 12 || Math.abs(it.y - I.y) > 12) continue;
    if (o && !cut && hit(o)) continue;
    const B = O ? O.apart : null, def = it.p.side === "D";
    const R = (halfOf(m) + halfOf(o || m)) * (going ? ROOM : LATER);
    const first = C.def !== def ? !C.def : m.id < id, sg = first ? 1 : -1;
    const ovx = o ? o.intent.vx : it.p.vx || 0, ovy = o ? o.intent.vy : it.p.vy || 0;
    const held = A.id === id && !cut, set = cut && B && B.id === m.id;
    let need, give, ax, ay;
    if (going) {
      const h = Math.min(0.15, C.left), me = first ? P1 : P2, he = first ? P2 : P1;
      fill(me, C, m, f, I.x, I.y, I.vx, I.vy, h, k);
      if (O) fill(he, O, o, f, it.x, it.y, ovx, ovy, h, k);
      else {
        arrival(f, s, it.p, ghost, def);
        he.ux = ghost.x; he.uy = ghost.y; he.ramp = A.ramp; he.arm = me.arm;
        // He will stand about an arm's reach short of it, facing the passer.
        const far = Math.hypot(f.meet[0] - ghost.x, f.meet[1] - ghost.y), back = 0.7 * he.arm;
        let gx = f.meet[0] + f.ux * back - ghost.x, gy = f.meet[1] + f.uy * back - ghost.y;
        const gl = Math.hypot(gx, gy), cap = (def ? 0.4 : 0.6) * k;
        if (gl > cap) { gx *= cap / gl; gy *= cap / gl; }
        he.gx = gx; he.gy = gy; he.x = ghost.x + gx; he.y = ghost.y + gy;
        he.nx = it.x + gx * A.ramp + ovx * h; he.ny = it.y + gy * A.ramp + ovy * h;
        rate(he, def, def && far > C.far, id === f.id, far, k);
      }
      if (set) { he.px = B.x; he.py = B.y; }
      const hx = held ? A.ax : set ? -B.ax : 0, hy = held ? A.ay : set ? -B.ay : 0;
      part(R, f.meet[0], f.meet[1], f.ux, f.uy, C.left, k, hx * sg, hy * sg, dt, set ? he : null);
      need = sol.need;
      if (need <= 0) continue;
      ax = sol.ax * sg; ay = sol.ay * sg; give = first ? sol.give : 1 - sol.give;
      join(me.px, me.py);
    } else {
      let hcx, hcy;
      if (B) { hcx = B.cx; hcy = B.cy; } else { chestOff(o); hcx = off[0]; hcy = off[1]; }
      const able = !!O && free(o.intent), his = !!O && (B.took || f.taker === id);
      give = !able ? 1 : A.took ? 0.15 : his ? 0.85 : 0.5;
      const dx = I.x + C.ox + A.cx - (it.x + (O ? O.ox : 0) + hcx), dy = I.y + C.oy + A.cy - (it.y + (O ? O.oy : 0) + hcy);
      const rvx = I.vx - ovx, rvy = I.vy - ovy, vv = rvx * rvx + rvy * rvy;
      // Their nearest in the next moment.
      const h = vv > 1e-4 ? clamp(-(dx * rvx + dy * rvy) / vv, 0, 0.15) : 0;
      const ex = dx + rvx * h, ey = dy + rvy * h;
      if (dx * dx + dy * dy >= R * R && ex * ex + ey * ey >= R * R) continue;
      let lx = 0.7 * (I.x - it.x) + dx - f.uy * 0.03 * sg, ly = 0.7 * (I.y - it.y) + dy + f.ux * 0.03 * sg;
      let l = Math.hypot(lx, ly) || 1;
      ax = lx / l; ay = ly / l;
      if (held) {
        if (ax * A.ax + ay * A.ay < 0.3) { ax = A.ax; ay = A.ay; }
        else { const e = damp(0.15, dt); ax = A.ax + (ax - A.ax) * e; ay = A.ay + (ay - A.ay) * e; l = Math.hypot(ax, ay) || 1; ax /= l; ay /= l; }
      }
      need = Math.min(Math.max(clear(dx, dy, ax, ay, R), clear(ex, ey, ax, ay, R)), 1.1 * k);
      // What the other already gives counts.
      const got = B ? Math.max(0, -(B.x * ax + B.y * ay)) : 0;
      const t = clamp(give > 0.5 ? need - got : Math.min(need * give, need - got), 0, (A.took ? 0.15 : MOST) * k) * w;
      join(ax * t, ay * t);
    }
    if (need > best) { best = need; bid = id; bax = ax; bay = ay; bgive = give; }
  }
  if (best > 0) { A.give = cut || A.on < 0.01 ? bgive : A.give + (bgive - A.give) * damp(0.08, dt); A.id = bid; A.ax = bax; A.ay = bay; }
  let tx = sum[0], ty = sum[1];
  const n = Math.hypot(tx, ty), most = (going && n > 0 ? lerp(MOST, 0.36, holdOf(C, m, f, k) * (cut ? 0.75 : 1)) : MOST) * k;
  if (n > most) { tx *= most / n; ty *= most / n; }
  // Just after it comes down, what he gave on the way holds a moment.
  if (!going && C.t < 0.12 && w > 0) {
    const was = A.tx * A.ax + A.ty * A.ay, want = tx * A.ax + ty * A.ay;
    if (was > want) { tx += A.ax * (was - want); ty += A.ay * (was - want); }
  } else { A.tx = tx; A.ty = ty; }

  const crowd = best > 0 ? smooth(0, 0.25 * k, best) * w : 0;
  if (cut) { A.x = tx; A.y = ty; A.vx = A.vy = 0; A.on = crowd; return; }
  A.on += (crowd - A.on) * damp(0.08, dt);
  if (!tx && !ty && !A.x && !A.y) { if (A.on < 0.01) { A.on = 0; A.id = ""; A.ax = A.ay = 0; } return; }
  if (!(dt > 0)) return;
  // Out briskly, back gently, gathering and shedding speed gradually.
  const out = Math.hypot(tx, ty) > Math.hypot(A.x, A.y);
  const pull = out ? (going ? lerp(14, 20, smooth(0.4, 0.1, C.left)) : 14) : 8;
  const lim = (out ? 3 : 1.8) * k + 0.15 * I.speed, grip = 40 * k;
  const steps = Math.ceil(dt / 0.02), h = dt / steps;
  for (let i = 0; i < steps; i++) {
    const ex = tx - A.x, ey = ty - A.y, e = Math.hypot(ex, ey);
    // No faster than he can still stop from.
    const want = Math.min(e * pull, lim, Math.sqrt(1.6 * grip * e)), q = e > 1e-6 ? want / e : 0;
    let dvx = ex * q - A.vx, dvy = ey * q - A.vy;
    const dv = Math.hypot(dvx, dvy), most = grip * h;
    if (dv > most) { dvx *= most / dv; dvy *= most / dv; }
    A.vx += dvx; A.vy += dvy; A.x += A.vx * h; A.y += A.vy * h;
  }
  if (!tx && !ty && Math.hypot(A.x, A.y) < 0.005 && Math.hypot(A.vx, A.vy) < 0.15) A.x = A.y = A.vx = A.vy = 0;
}

// Whether a correction still holds him off his spot.
export const apartOn = (A) => A.x !== 0 || A.y !== 0;

// How much faster his own offset goes home after the catch, where it
// carries him into the other man.
export function shedRate(C) {
  const A = C.apart;
  if (A.on < 0.05 || A.took) return 0;
  const n = Math.hypot(C.ox, C.oy);
  if (n < 1e-3) return 0;
  return A.on * clamp(-(C.ox * A.ax + C.oy * A.ay) / n, 0, 1);
}
