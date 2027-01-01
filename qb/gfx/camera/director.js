// QB1 gameplay camera director.
//
//   const dir = createDirector({ preset: "director" });
//   // every display frame
//   const pose = dir.update(state, frame, { dt, aspect, safe });
//   applyPose(camera, pose);
//
// More options per frame: `safe` (screen fractions left clear by the HUD),
// `mode: "all22"`, `huddle`, `routes` (drawn routes to frame pre-snap),
// `scale` (players drawn larger than life) and `cut`.
// After the whistle the shot moves clear when `safe` changes, as it does
// when the result card opens beside the field.
// `walk` ({ k, seconds, safe, routes }) is given while the offense walks up
// from the huddle: k runs from 0 to 1 over `seconds` and `safe` is the room
// expected at the line. The shot then glides to its pre-snap framing with
// the offense.
// `frame` is the { t, dt, cut, players, ball } frame from
// js/gameday/interpolate.js; pass null to have the director sample its own.
// The director only reads the simulation.
import { createInterpolator, createFollow, followSet, followTo, arcAt, hermite } from "./interpolate.js";
import { FIELD_W, MID_X, clamp, lerp, tanHalf, fovOf, orient, basis, project, slopes, extents, mergeExtents, solveRig, addBody, fitRig, rigPose, floorAt, quintic, closest, room, toView, fromView, smoother } from "./geom.js";
import { presetOf } from "./presets.js";
import { createRead } from "./qb1-push.js";
import { measured, tackleOf, struggleAt, strideOn, earlierLegs, onRoute, routeTrack, coverIn } from "./measured.js";

const DOWNFIELD = Math.PI / 2;
// The glide out of the huddle begins once the walk is `from` along, as the
// huddle's panel stays up until its end, and stops `tail` seconds after the
// offense arrives. Without a walk it takes `alone`. A correction to where
// it ends takes at least `fix`.
export const GLIDE = { from: 0.35, tail: 0.8, alone: 1.05, fix: 0.75 };
const KEYS = ["px", "py", "d", "pitch", "yaw", "fov"];
export const defaultSafe = (aspect) => (aspect < 1 ? { left: 0.04, right: 0.96, top: 0.12, bottom: 0.8 } : { left: 0.03, right: 0.97, top: 0.07, bottom: 0.9 });

// Men the quarterback can throw to.
export function eligible(s) {
  const list = s.receivers && s.receivers.length ? s.receivers : s.offense.filter((o) => o.pos !== "OL" && o.pos !== "QB");
  return list.filter((r) => r.status !== "blocking" && !(r.route && r.route.block && s.phase !== "presnap"));
}

// Where a route takes him in `T` seconds, walked along its drawn path.
// Unlike the simulation's predictor this reads nothing about the defense.
export function alongRoute(r, s, T) {
  const path = r.route;
  if (!path || !path.pts || r.status === "settled" || r.status === "blocking") return [r.x + (r.vx || 0) * T * 0.3, r.y + (r.vy || 0) * T * 0.3];
  const body = measured(s);
  if (body && T > 0 && !s.scramble && onRoute(r, s)) {
    const ahead = routeTrack(r, s, T, T / Math.max(1, Math.ceil(T / 0.2)));
    if (ahead) { const [ax, ay] = ahead[ahead.length - 1]; return [clamp(ax, 1, FIELD_W - 1), clamp(ay, -8, 108)]; }
  }
  T -= Math.max(0, (path.delay || 0) + (r.releaseDelay || 0) - s.t);
  if (T <= 0) return [r.x, r.y];
  const legs = body ? earlierLegs(r) : r.attrs;
  const v = Math.hypot(r.vx || 0, r.vy || 0), top = ((legs && legs.speed) || 9) * (path.pace || 1);
  const up = Math.min(T, Math.max(0, (top - v) / 6));
  let left = ((v + Math.min(top, v + 6 * up)) / 2) * up + top * (T - up);
  if (body && legs && legs.accel > 0 && legs.speed > 0) left = coverIn(legs, v, T, top);
  let x = r.x, y = r.y, hx = 0, hy = 1;
  const pts = path.pts;
  for (let i = path.idx || 0; i < pts.length; i++) {
    const q = pts[i], dx = q.x - x, dy = q.y - y, l = Math.hypot(dx, dy);
    if (l < 1e-3) { if (q.stop) return [x, y]; continue; }
    hx = dx / l; hy = dy / l;
    if (l >= left) return [x + hx * left, y + hy * left];
    x = q.x; y = q.y; left -= l;
    if (q.stop) return [x, y];
  }
  return [clamp(x + hx * left, 1, FIELD_W - 1), clamp(y + hy * left, -8, 108)];
}

// Keep a rig out of the stands by widening the lens and coming in, which
// holds the framing at the pivot.
function legal(g) {
  const sp = Math.sin(g.pitch), cp = Math.cos(g.pitch), cy = Math.cos(g.yaw) * cp, sy = Math.sin(g.yaw) * cp;
  const bad = (d) => { const x = g.px - cy * d, y = g.py - sy * d, z = g.pz + sp * d; return z < Math.max(2.5, floorAt(x, y)) || Math.abs(y - 50) > 72; };
  if (!bad(g.d)) return g;
  let d = g.d;
  const lim = (g.d * tanHalf(g.fov)) / tanHalf(68);
  while (d > lim && bad(d)) d -= 0.5;
  return { ...g, d, fov: fovOf((g.d * tanHalf(g.fov)) / d) };
}

export function createDirector(opts = {}) {
  let P = presetOf(opts.preset || "director");
  const own = createInterpolator();
  const F = Object.fromEntries(KEYS.map((k) => [k, createFollow()]));
  const acc = Object.fromEntries(KEYS.map((k) => [k, 0]));
  const cur = Object.fromEntries(KEYS.map((k) => [k, 0]));
  const pose = { x: 0, y: 0, z: 10, lx: 0, ly: 20, lz: 0, fov: 40, roll: 0, cut: true, shot: "presnap", focus: [MID_X, 50], subject: null };
  const b = {};
  const q = {};
  let M = null;          // what this snap remembers
  let of = null;
  let aspect = 16 / 9, safe = defaultSafe(16 / 9), scale = 1, veiled = false;
  const vel = { x: 0, y: 0 };
  const ball2 = {};

  const tall = () => aspect < 1.15;
  const lens = (fov, pitch) => (tall() ? { fov: Math.max(fov, 40), pitch: Math.max(pitch, 0.62) } : { fov, pitch });
  const shrink = (r, k) => ({ left: r.left + k, right: r.right - k, top: r.top + k, bottom: r.bottom - k });

  function setRig(g, v) {
    for (const k of KEYS) { cur[k] = followSet(F[k], g[k], v ? v[k] || 0 : 0); acc[k] = 0; }
  }
  function follow(g, w, dt) {
    for (const k of KEYS) {
      const v0 = F[k].out.v;
      cur[k] = followTo(F[k], g[k], w, dt);
      if (dt > 0) acc[k] = (F[k].out.v - v0) / dt;
    }
  }
  // follow() for a goal already pushed 4/w ahead of where it should be.
  function followLead(g, w, dt) {
    if (M.hand !== false) {
      // Coming off a planned move, seat the inner springs where a steady chase has them.
      for (const k of KEYS) F[k].mid.x = F[k].out.x + (F[k].out.v * 2) / w;
      M.hand = false;
    }
    follow(g, w, dt);
  }
  function plan(g, T, v = {}) {
    const move = {};
    for (const k of KEYS) {
      const v0 = F[k].out.v, a0 = clamp(acc[k], -80, 80), v1 = v[k] || 0;
      move[k] = quintic(cur[k], v0, a0, g[k], v1, T);
    }
    return { move, T, t: 0, end: g };
  }
  // Advances a planned move. False once it has run out, with `over` holding
  // the part of this frame left after its end.
  let over = 0;
  function play(pl, dt) {
    if (pl.t >= pl.T) { over = dt; return false; }
    const t = Math.min(pl.T, pl.t + dt), used = t - pl.t;
    over = dt - used;
    for (const k of KEYS) {
      const m = pl.move[k], v = m.vel(t);
      cur[k] = followSet(F[k], m.at(t), v);
      acc[k] = (v - m.vel(Math.max(0, t - 0.01))) / 0.01;
    }
    pl.t = t;
    return t < pl.T;
  }

  const pos = (p, fr) => { const i = M.index.get(p.id); return fr && i !== undefined && fr.players[i] ? fr.players[i] : p; };

  function readOpts() {
    const r = shrink({ ...safe, top: Math.min(Math.max(safe.top, P.top), Math.max(safe.top, safe.bottom - 0.4)) }, 0.012);
    return { aspect, safe: r, minHalf: P.minHalf * 0.6, anchorV: P.anchor, ...(M.lock || lens(P.fov, P.pitch)) };
  }
  const measure = (pts) => { const R = M.R; return extents(pts, orient(DOWNFIELD, R.pitch), slopes(R.safe, tanHalf(R.fov), R.aspect), 3); };
  // Choose one lens per snap: the preset's, or a wider one nearer the play
  // where the stands are in the way.
  function lockLens(pts) {
    M.lock = null;
    M.R = readOpts();
    const g = legal(solveRig(mergeExtents(null, measure(pts)), M.R));
    M.lock = { fov: g.fov, pitch: g.pitch };
    M.R = readOpts();
  }

  function preFit(s) {
    const pts = [];
    const h = P.head * scale;
    for (const p of M.all) addBody(pts, p.x, p.y, h, P.pad);
    // Room for the drop that follows, so the snap itself need not move the shot.
    const drop = s.drop ? s.drop.setDepth || 7 : 7;
    addBody(pts, s.ballX, s.los - Math.max(drop, s.los - s.qb.y) - 0.6, h, P.pad);
    // The first breaks of routes drawn on the turf (gameday's view.routes).
    if (M.routes && !tall()) {
      const xs = M.all.map((p) => p.x), xa = Math.min(...xs) - 1, xb = Math.max(...xs) + 1;
      for (const r of M.routes) if (!r.block && r.readNum) for (const q of r.pts.slice(0, 4)) pts.push([clamp(q.x, xa, xb), Math.min(q.y, s.los + 13), 0]);
    }
    // A held read frames the first stretch of every route now, so the snap
    // moves nothing.
    if (P.track === "held") for (const r of eligible(s)) {
      if (r.route && r.route.block) continue;
      // A drop timed later than it was leaves the read that much longer.
      const [ax, ay] = alongRoute(r, s, P.ahead + (s.drop && s.drop.was !== undefined ? Math.max(0, s.drop.setTime - s.drop.was) : 0));
      addBody(pts, ax, ay, h, P.pad);
      if (P.above) pts.push([ax, Math.min(109, ay + P.above), h * 0.8]);
    }
    return pts;
  }

  function outside(pts, g, r = safe) {
    basis(rigPose(g), aspect, b);
    for (const p of pts) {
      project(b, p[0], p[1], p[2], q);
      if (q.d < 1 || q.u < r.left || q.u > r.right || q.v < r.top || q.v > r.bottom) return true;
    }
    return false;
  }

  // The points the read must hold. Defenders count only where they stood
  // before the snap: the camera never follows a man the QB cannot see.
  function liveFit(s, fr, ahead) {
    const pts = [...M.shellPts];
    const h = P.head * scale, qb = pos(s.qb, fr);
    addBody(pts, qb.x, qb.y - 0.4, h, P.pad);
    if (s.dropTarget) addBody(pts, s.dropTarget.x, s.dropTarget.y - 0.6, h, P.pad);
    for (const r of eligible(s)) {
      const t = pos(r, fr);
      addBody(pts, t.x, t.y, h, P.pad);
      const [ax, ay] = alongRoute(r, s, ahead);
      // He may run past the end of his drawn route.
      addBody(pts, clamp(t.x + (t.vx || 0) * 0.6, -1, FIELD_W + 1), t.y + (t.vy || 0) * 0.4, h, P.pad);
      addBody(pts, ax, ay, h, P.pad);
      if (P.above) pts.push([ax, Math.min(109, ay + P.above), h * 0.8]);
    }
    return pts;
  }

  // How much wider a close shot opens for enlarged players, or for the
  // narrow strip left beside a panel.
  const openness = (r = safe) => (1 + Math.max(0, scale - 1) * 0.5) * (Math.abs((r.left + r.right) / 2 - 0.5) > 0.03 ? 1 + Math.max(0, 1.1 - aspect * (r.right - r.left)) * 0.6 : 1);
  // A shot of one moment around (x, y).
  function closeRig(x, y, half, fov, pitch, at, yaw = DOWNFIELD, side = P.cutSide) {
    const L = lens(fov, pitch);
    // A panel down one side moves the middle of the room over.
    const wide = safe.right - safe.left, across = (safe.left + safe.right) / 2 - 0.5;
    const aside = Math.abs(across) > 0.03;
    const widen = openness();
    half = half * (1 + Math.max(0, 1.5 - aspect) * 0.6 + Math.max(0, 0.83 - (safe.bottom - safe.top)) * 0.6);
    if (widen !== 1) half *= widen;
    const tv = tanHalf(L.fov);
    const px = MID_X + (x - MID_X) * side;
    // Put (px, y) at screen height `at`.
    const mid = (safe.top + safe.bottom) / 2;
    const v = clamp(mid + (at - 0.5), safe.top + 0.15, safe.bottom - 0.12);
    const off = Math.atan((v * 2 - 1) * tv);   // angle below centre
    const d = half / tv;
    const camZ = d * Math.sin(L.pitch);
    const ahead = camZ / Math.tan(L.pitch) - camZ / Math.tan(L.pitch + off);
    const g = { px: px + Math.cos(yaw) * ahead, py: y + Math.sin(yaw) * ahead, pz: 0, d, yaw, pitch: L.pitch, fov: L.fov };
    // Keep the subject itself well inside the sides even when held toward the middle.
    const maxOff = half * aspect * 0.45 * (aside ? Math.min(1, wide) : 1);
    g.px += (x - px) - clamp(x - px, -maxOff, maxOff);
    if (aside) {
      // Moving the rig right moves the subject left.
      const k = -across * 2 * half * aspect;
      g.px += Math.sin(yaw) * k; g.py -= Math.cos(yaw) * k;
    }
    return legal(g);
  }

  // A closer read can leave the target near the edge at release. He keeps
  // the room he has there, which narrows to the usual guard as the move to
  // the catch gets going.
  function releaseGuard(guard, now, left, ball, tg, N, h) {
    basis(rigPose(cur), aspect, b);
    const g = { ...guard }, pts = [];
    if (arcAt(ball, now, ball2)) pts.push([ball2.x, ball2.y, ball2.z]);
    if (tg) addBody(pts, tg.x, tg.y, 2.5 * scale, 1);
    for (const [x, y, z] of pts) {
      project(b, x, y, z, q);
      if (q.d < 1) continue;
      g.left = clamp(q.u - 0.01, -0.02, g.left); g.right = clamp(q.u + 0.01, g.right, 1.02);
      g.top = clamp(q.v - 0.01, -0.02, g.top); g.bottom = clamp(q.v + 0.01, g.bottom, 1.02);
    }
    const T = Math.min(0.8, Math.max(0.3, left)), out = [];
    for (let i = 0; i <= N; i++) {
      const k = smoother((i * h) / T);
      out.push(k >= 1 ? guard : { left: lerp(g.left, guard.left, k), right: lerp(g.right, guard.right, k), top: lerp(g.top, guard.top, k), bottom: lerp(g.bottom, guard.bottom, k) });
    }
    return out;
  }

  // The whole arc is known at release, so the move to the catch is planned
  // once: an eased path from here to the catch, then bent just enough,
  // smoothly, to keep the ball and its target in the picture.
  function startThrow(s, fr) {
    const ball = s.ball, tgt = s.byId[ball.targetId];
    const now = fr.t;
    const left = Math.max(0.05, ball.releaseT + ball.T - now);
    // Mostly the aim, so the move gives little of a miss away.
    const c = ball.aim && !ball.throwaway ? { x: lerp(ball.aim.x, ball.target.x, 0.5), y: lerp(ball.aim.y, ball.target.y, 0.5) } : ball.target;
    const ang = Math.atan2(c.y - ball.from.y, c.x - ball.from.x) - DOWNFIELD;
    const yaw = DOWNFIELD + clamp(ang, -1.2, 1.2) * (tall() ? 0 : P.yaw);
    const tg = tgt ? pos(tgt, fr) : null;
    const rx = tg ? (c.x - tg.x) / left : 0, ry = tg ? (c.y - tg.y) / left : 0;
    const moving = !!tg && tgt.status !== "settled" && Math.hypot(rx, ry) > 2.5;
    let vx = moving ? clamp(rx * P.carry * P.cutSide, -6, 6) : 0, vy = moving ? clamp(ry * P.carry, -2, 8) : 0;
    // Caught in stride on the measured movement he holds his line and
    // nearly all his speed, across the field too.
    const on = moving && measured(s) && !ball.throwaway ? strideOn(rx, ry) : null;
    if (on) { vx = clamp(on[0] * Math.min(1, P.carry * 1.4) * P.runSide, -7.5, 7.5); vy = clamp(on[1] * Math.min(1, P.carry * 1.25), -2, 8); }
    const half = P.catchHalf * (ball.throwaway ? 1.6 : 1);
    const g0 = closeRig(c.x, c.y, half, P.catchFov, P.catchPitch, P.catchAt, yaw);
    const span = (Math.hypot(g0.px - cur.px, g0.py - cur.py) / (half * 2)) * 0.32 + 0.7;
    const T = Math.max(clamp(Math.max(P.minMove, Math.min(span, 1.7) * P.ease), 0, 2.2), left * P.arrive * (0.5 + 0.5 * P.ease) + clamp((ball.apex || 0) - 6, 0, 14) * 0.035);
    const ex = c.x + vx * (T - left), ey = c.y + vy * (T - left);
    const g = closeRig(ex, ey, half, P.catchFov, P.catchPitch, P.catchAt, yaw);
    const pl = plan(g, T, { px: vx, py: vy });
    if (on) pl.on = { x: c.x, y: c.y, vx: on[0], vy: on[1], left };
    if (P.close > 0) {
      // Stay wide in flight and close in near the catch.
      const wait = left * P.close;
      pl.move.d = delayed(cur.d, F.d.out.v, g.d, wait, T);
      pl.move.fov = delayed(cur.fov, F.fov.out.v, g.fov, wait, T);
    }
    const N = Math.ceil(T * 30), h = T / N;
    // On a very long throw the receiver lingers low in the picture, where
    // the timing bar rises above the room measured before the snap.
    const far = clamp((Math.hypot(c.x - ball.from.x, c.y - ball.from.y) - 35) / 15, 0, 1);
    const guard = { left: 0.07, right: 0.93, top: 0.05, bottom: Math.min(0.94, safe.bottom + 0.02 - 0.06 * far) };
    const base = [], sets = [];
    for (let i = 0; i <= N; i++) {
      const t = i * h, here = { pz: 0 };
      for (const k of KEYS) here[k] = pl.move[k].at(t);
      here.o = orient(here.yaw, here.pitch);
      here.tv = tanHalf(here.fov);
      here.eye = [here.px - here.o.fx * here.d, here.py - here.o.fy * here.d, -here.o.fz * here.d];
      const pts = [];
      if (t <= left + 1e-6 && i > 0) {
        arcAt(ball, now + t, ball2);
        pts.push([ball2.x, ball2.y, ball2.z]);
        if (tg) { const k = t / left; addBody(pts, lerp(tg.x, c.x, k), lerp(tg.y, c.y, k), 2.5 * scale, 1, here.o); }
      }
      base.push(here); sets.push(pts);
    }
    const guards = P.read && M.read ? releaseGuard(guard, now, left, ball, tg, N, h) : null;
    const ext = (i, o) => extents(sets[i], o, slopes(guards ? guards[i] : guard, base[i].tv, aspect), 5);
    const fits = (i, o, eye) => {
      if (!sets[i].length) return true;
      const e = ext(i, o), [r, u, f] = toView(o, ...eye), m = room(e, f);
      return f <= e.fMax && r >= m.r0 && r <= m.r1 && u >= m.u0 && u <= m.u1;
    };
    if (base.every((q0, i) => fits(i, q0.o, q0.eye))) return pl;

    const sig = guards ? clamp(N * 0.2, 4, 30) : clamp(N * 0.14, 4, 14);
    // 1. Tilt up about the eye on high arcs, as an operator lifts the lens.
    const lift = new Float64Array(N + 1), back = new Float64Array(N + 1);
    const cost = (i, th) => {
      const q0 = base[i], o = orient(q0.yaw, q0.pitch - th), e = ext(i, o);
      const [r, u, f] = toView(o, ...q0.eye), f2 = Math.min(f, closest(e)), m = room(e, f2);
      const du = clamp(u, m.u0, Math.max(m.u0, m.u1)) - u;
      return (f - f2) * 1.5 + Math.abs(du) + th * 12;
    };
    for (let i = 1; i < N; i++) {
      const q0 = base[i];
      if (fits(i, q0.o, q0.eye)) continue;
      let best = cost(i, 0), th = 0;
      for (let a2 = 0.03; a2 <= Math.min(0.3, q0.pitch - 0.06); a2 += 0.03) { const cc = cost(i, a2); if (cc < best - 0.5) { best = cc; th = a2; } }
      lift[i] = th;
    }
    const LIFT = envelope(lift, sig, 0.8);
    // 2. Pull back where tilting is not enough.
    const os = base.map((q0, i) => orient(q0.yaw, q0.pitch - LIFT[i]));
    for (let i = 1; i < N; i++) if (sets[i].length) {
      const e = ext(i, os[i]), f = toView(os[i], ...base[i].eye)[2];
      back[i] = Math.max(0, f - closest(e) + (f > closest(e) ? 0.5 : 0));
    }
    const BACK = envelope(back, sig, 1.1);
    // 3. Slide into the allowed room.
    const cams = base.map((q0, i) => { const v = toView(os[i], ...q0.eye); v[2] -= BACK[i]; return v; });
    const moves = [0, 1].map((axis) => {
      const up = new Float64Array(N + 1), dn = new Float64Array(N + 1);
      for (let i = 1; i < N; i++) if (sets[i].length) {
        const m = room(ext(i, os[i]), cams[i][2]);
        let lo = axis ? m.u0 : m.r0, hi = axis ? m.u1 : m.r1;
        if (lo > hi) lo = hi = (lo + hi) / 2;
        const d = clamp(cams[i][axis], lo, hi) - cams[i][axis];
        up[i] = Math.max(0, d); dn[i] = Math.max(0, -d);
      }
      const A = envelope(up, sig, 1.05), B = envelope(dn, sig, 1.05);
      return A.map((v, i) => v - B[i]);
    });
    const tr = { px: [], py: [], d: [], pitch: [] };
    for (let i = 0; i <= N; i++) {
      const o = os[i], [x, y, z] = fromView(o, cams[i][0] + moves[0][i], cams[i][1] + moves[1][i], cams[i][2]);
      const d = Math.max(4, -z / o.fz);
      tr.d.push(d); tr.px.push(x + o.fx * d); tr.py.push(y + o.fy * d); tr.pitch.push(base[i].pitch - LIFT[i]);
    }
    for (const k in tr) pl.move[k] = track(pl.move[k], base.map((q0) => q0[k]), tr[k], h);
    return pl;
  }

  function runRig(c, dt, w) {
    // Smoothed carrier speed for feed-forward.
    const k = 1 - Math.exp(-dt * 8);
    vel.x += (c.vx - vel.x) * k; vel.y += (c.vy - vel.y) * k;
    const lag = 4 / w;
    // A runner coming back toward the camera needs his room below him.
    const lx = c.x + clamp(vel.x, -10, 10) * (lag + P.lead * 0.6);
    const ly = c.y + clamp(vel.y, -10, 10) * (lag + P.lead * (vel.y > 0 ? 0.8 : 1.6));
    return closeRig(lx, ly, P.runHalf, P.catchFov, P.runPitch, P.runAt, M.runYaw ?? DOWNFIELD, P.runSide);
  }

  // Film view, as QB1's All-22 toggle.
  function filmRig(s, fr) {
    const pts = [[1, s.los, 0], [FIELD_W - 1, s.los, 0], [MID_X, s.los + 26, 0]];
    const blind = veiled && (s.phase === "live" || s.phase === "air");
    for (const p of blind ? s.offense : M.all) { const t = pos(p, fr); addBody(pts, t.x, t.y, 2, 1); }
    // While defenders are hidden the film view holds where they lined up.
    if (blind) for (const [x, y] of M.shell || []) addBody(pts, x, y, 2, 1);
    return fitRig(pts, { aspect, safe, fov: 40, pitch: tall() ? 1.0 : 0.85, minHalf: 14 });
  }

  function huddleRig(s) {
    const pts = [];
    addBody(pts, s.ballX - 3.6, s.los - 11.6, 2.2 * scale, 0.5); addBody(pts, s.ballX + 3.6, s.los - 6.4, 2.2 * scale, 0.5);
    for (const d of s.defense) addBody(pts, d.x, d.y, 2.2 * scale, 1);
    return legal(fitRig(pts, { ...readOpts(), anchorV: 0.6 }));
  }

  // One eased move to the pre-snap framing. A later change of that framing
  // is laid over it as an eased offset, so the path never kinks.
  const startGlide = (g, T) => { M.glide = { pl: plan(g, T), fixes: [], end: g }; };
  function glide(g, w, dt) {
    const G = M.glide;
    if (!G) return follow(g, w, dt);
    const pl = G.pl;
    if (g !== G.end) {
      const T = Math.max(GLIDE.fix, pl.T - pl.t), move = {};
      for (const k of KEYS) if (Math.abs(g[k] - G.end[k]) > 1e-4) move[k] = quintic(0, 0, 0, g[k] - G.end[k], 0, T);
      if (Object.keys(move).length) { G.fixes.push({ move, T, t: 0 }); G.end = g; }
    }
    const t = Math.min(pl.T, pl.t + dt), on = t < pl.T;
    for (const f of G.fixes) f.t = Math.min(f.T, f.t + dt);
    pl.t = t;
    for (const k of KEYS) {
      const m = pl.move[k];
      let x = m.at(t), v = on ? m.vel(t) : 0;
      acc[k] = on && t > 0.01 ? (v - m.vel(t - 0.01)) / 0.01 : 0;
      for (const f of G.fixes) {
        const c = f.move[k];
        if (!c) continue;
        x += c.at(f.t);
        if (f.t < f.T) v += c.vel(f.t);
      }
      cur[k] = followSet(F[k], x, v);
    }
    if (!on && G.fixes.every((f) => f.t >= f.T) && M.phase !== "huddle") { M.glide = null; setRig(g); }
  }
  // While walking up. False while the shot still holds on the huddle.
  function walkOn(s, fr, walk, film, dt) {
    if (!walk || (!M.glide && walk.k < GLIDE.from)) return false;
    if (M.walkFor !== walk.safe) {
      const was = safe;
      safe = walk.safe;
      if (film) M.walkTo = filmRig(s, fr);
      else {
        M.routes = walk.routes || null;
        const pts = preFit(s);
        lockLens(pts);
        M.walkTo = solveRig(measure(pts), M.R);
        M.lock = M.R = null; // chosen again at the line; the huddle keeps its own
      }
      safe = was;
      M.walkFor = walk.safe;
      if (!M.glide) startGlide(M.walkTo, Math.max(0, (1 - walk.k) * walk.seconds) + GLIDE.tail);
    }
    glide(M.walkTo, P.w, dt);
    return true;
  }

  const update = (s, fr, o = {}) => {
    const dt = clamp(o.dt ?? (fr ? fr.dt : 1 / 60) ?? 0, 0, 0.25);
    if (!fr) fr = own.sample(s, o.lead || 0, { cut: !!o.cut });
    const A = o.aspect || aspect;
    const nextSafe = o.safe || opts.safe || defaultSafe(A);
    const mode = o.mode || "broadcast";
    // The clock starts over when the offense reaches the line from its
    // huddle. That is the same down, so the shot glides on.
    const arrives = !!M && M.phase === "huddle" && !o.huddle && s.phase === "presnap";
    const fresh = !!o.cut || of !== s.offense || !M || (fr.cut && M.phase !== "presnap" && !arrives && s.phase === "presnap");
    const resized = Math.abs(A - aspect) > 1e-3;
    aspect = A; scale = o.scale || opts.scale || 1; veiled = !!o.veiled;
    if (fresh || resized || s.phase === "presnap" || o.huddle || mode === "all22") safe = { ...nextSafe };
    const snap = fresh || (M && M.mode !== mode) || !!o.snap;
    if (fresh) {
      of = s.offense;
      M = { all: [...s.offense, ...s.defense], index: new Map(fr.players.map((p, i) => [p.id, i])), phase: null, mode, dead: 0 };
    }
    if (resized || (M.scale !== undefined && M.scale !== scale && s.phase === "presnap")) { M.pre = null; M.huddle = null; M.walkFor = null; }
    const walk = o.huddle && s.phase === "presnap" ? o.walk || null : null;
    // A snap taken during the glide lets it finish on the shot of the read.
    const reading = mode !== "all22" && s.phase === "live" && !s.qbRunner;
    if (snap || (s.phase !== "presnap" && !reading) || (o.huddle && !walk)) M.glide = M.walkTo = M.walkFor = null;
    M.scale = scale;
    if (M.mode === "all22" && mode !== "all22" && s.phase !== "presnap") { M.move = M.live = M.rest = M.R = null; M.runYaw = undefined; }
    M.mode = mode;
    let phase = s.phase;
    if (phase === "dead" && s.runAwaitingFilm) phase = "live";
    // Contact decides the play, so the closing shot sets off then, for the
    // spot he will go down on, and carries on through the whistle.
    if (phase === "live" || phase === "yac") {
      const held = M.held || struggleAt(s);
      if (held && held.spot) { M.held = held; if (mode !== "all22") phase = "dead"; }
    }
    if (o.huddle) phase = "huddle";
    const entered = phase !== M.phase;
    M.phase = phase;
    cur.pz = 0;
    let subject = s.qb.id;

    if (mode === "all22") {
      if (phase === "presnap") M.shell = s.defense.map((d) => [d.x, d.y]);
      else if (!M.shell && phase === "live" && s.t < 0.3) M.shell = s.defense.map((d) => [d.x, d.y]);
      if (snap || entered || resized || !same(M.filmSafe, safe) || (M.filmT = (M.filmT || 0) + dt) > 0.5) { M.film = filmRig(s, fr); M.filmT = 0; M.filmSafe = { ...safe }; }
      pose.shot = "all22";
      if (snap) setRig(M.film);
      else if (!walkOn(s, fr, walk, true, dt)) {
        if (arrives && !M.glide) startGlide(M.film, GLIDE.alone);
        glide(M.film, 4, dt);
      }
    } else if (phase === "huddle") {
      pose.shot = "huddle";
      if (!M.huddle || resized || !same(M.hSafe, safe)) { M.hSafe = { ...safe }; M.huddle = huddleRig(s); }
      if (snap) setRig(M.huddle);
      else if (!walkOn(s, fr, walk, false, dt)) follow(M.huddle, P.w, dt);
    } else if (phase === "presnap") {
      pose.shot = "presnap";
      if (!M.pre || !same(M.preSafe, safe) || M.routes !== (o.routes || null)) {
        M.preSafe = { ...safe };
        M.routes = o.routes || null;
        const pts = preFit(s);
        lockLens(pts);
        M.ext = measure(pts);
        M.pre = solveRig(M.ext, M.R);
      } else {
        // Motion and shifts: open the shot only when someone heads out of it.
        let grown = false;
        const grownPts = [];
        for (const p of M.all) {
          const ax = p.x + (p.vx || 0) * 0.8, ay = p.y + (p.vy || 0) * 0.5;
          const body = addBody([], ax, ay, P.head * scale * 0.85, P.pad * 0.5);
          if (outside(body, M.pre)) { addBody(grownPts, ax, ay, P.head * scale, P.pad * 1.5); grown = true; }
        }
        if (grown) M.pre = solveRig(mergeExtents(M.ext, measure(grownPts)), M.R);
      }
      M.shell = s.defense.map((d) => [d.x, d.y]);
      if (arrives && !snap && !M.glide) startGlide(M.pre, GLIDE.alone);
      if (snap) setRig(M.pre); else glide(M.pre, P.w, dt);
    } else if (phase === "live" && !s.qbRunner && P.read) {
      // Push in after the snap and follow the receivers (qb1-push.js).
      pose.shot = s.qbSet ? "pocket" : "dropback";
      const at = (p) => pos(p, fr);
      if (!M.live || resized) {
        const shell = M.shell || (s.t < 0.3 ? s.defense.map((d) => [d.x, d.y]) : []);
        let pre = M.pre;
        if (!M.R || resized || !pre) {
          M.shellPts = [];
          for (const [x, y] of shell) addBody(M.shellPts, x, y, P.head * scale, P.pad * 0.5);
          const pts = liveFit(s, fr, P.ahead);
          if (!M.R || resized) { lockLens(pts); M.ext = null; }
          pre = solveRig(measure(pts), M.R);
        }
        M.read = createRead(P.read, s, shell, { ...M.R, safe }, scale, pre, eligible);
        // A glide still under way finishes on one fixed shot of the read.
        const still = M.glide ? Math.max(GLIDE.fix, M.glide.pl.T - M.glide.pl.t) : 0;
        M.live = M.read.start(s, at, snap || resized || M.glide ? null : cur, still);
      } else if (!M.glide && dt > 0) M.live = M.read.step(s, at, dt);
      if (snap) setRig(M.live); else glide(M.live, M.read.w, dt);
    } else if (phase === "live" && !s.qbRunner) {
      pose.shot = s.qbSet ? "pocket" : "dropback";
      if (!M.live || resized) {
        const shell = M.shell || (s.t < 0.3 ? s.defense.map((d) => [d.x, d.y]) : []);
        M.shellPts = [];
        for (const [x, y] of shell) addBody(M.shellPts, x, y, P.head * scale, P.pad * 0.5);
        const pts = liveFit(s, fr, P.ahead);
        if (!M.R || resized) { lockLens(pts); M.ext = null; }
        if (P.track === "held" && M.pre && !resized) M.live = M.pre;
        else { M.ext = measure(pts); M.live = solveRig(M.ext, M.R); }
      } else if (P.track === "open") {
        M.live = solveRig(mergeExtents(M.ext, measure(liveFit(s, fr, P.ahead))), M.R);
      } else if (P.track === "free") {
        M.live = solveRig(measure(liveFit(s, fr, P.ahead)), M.R);
      } else if (outside(liveFit(s, fr, 0.3), M.live)) {
        M.live = solveRig(mergeExtents(M.ext, measure(liveFit(s, fr, 1.2))), M.R);
      }
      if (snap) setRig(M.live); else glide(M.live, P.w, dt);
    } else if (phase === "air" && s.ball && s.ball.target) {
      pose.shot = "throw";
      subject = s.ball.targetId || s.qb.id;
      if (snap) {
        const c = s.ball.target;
        setRig(closeRig(lerp(fr.ball.x, c.x, 0.6), lerp(fr.ball.y, c.y, 0.6), Math.max(P.catchHalf, Math.hypot(c.x - fr.ball.x, c.y - fr.ball.y) * 0.4), P.catchFov, P.catchPitch, P.catchAt));
        M.move = startThrow(s, fr);
      } else if (!M.move) M.move = startThrow(s, fr);
      if (s.ball.releaseT + s.ball.T - fr.t < 0.25) pose.shot = "catch";
      if (!play(M.move, dt)) coast(over, M.move);
      M.thrown = true;
    } else if ((phase === "yac" && s.carrier && s.byId[s.carrier]) || (phase === "live" && s.qbRunner)) {
      const c = pos(s.qbRunner && phase === "live" ? s.qb : s.byId[s.carrier], fr);
      subject = c.id;
      if (entered || snap || M.runT === undefined) { M.runT = 0; vel.x = c.vx; vel.y = c.vy; }
      M.runT += dt;
      pose.shot = M.thrown && M.runT < 0.35 ? "catch" : "run";
      if (snap) { M.move = null; setRig(closeRig(c.x, c.y, P.runHalf, P.catchFov, P.runPitch, P.runAt)); }
      const goal = runRig(c, dt, P.runW);
      let left = dt;
      if (M.move) {
        // Off the line the move was planned for, the follow takes over early.
        const on = M.move.on;
        if (on && M.move.t > on.left + 0.1) {
          const t = M.move.t - on.left, off = Math.hypot(c.x - (on.x + on.vx * t), c.y - (on.y + on.vy * t));
          if (off > 2.5) M.move = null;
        }
      }
      if (M.move) {
        if (play(M.move, dt)) left = 0;
        else { left = over; M.move = null; }
      }
      if (left > 0 || (!M.move && dt === 0)) {
        if (M.runYaw === undefined) { M.runYaw = lerp(cur.yaw, DOWNFIELD, 0.5); goal.yaw = M.runYaw; }
        followLead(goal, P.runW, left);
      }
    } else {
      // Whistle.
      const tk = tackleOf(s), r = s.result || (tk ? { kind: tk.kind === "sack" ? "sack" : "", by: tk.by } : {});
      const spot = tk && tk.spot;
      const again = !entered && M.rest;
      const moved = again && (resized || !same(M.restSafe, nextSafe));
      if (!again || snap || moved) {
        if (!again) M.g0Safe = { ...safe };
        safe = { ...nextSafe };
        M.restSafe = { ...safe };
        const c = s.carrier && s.byId[s.carrier];
        if (!again) { M.dead = 0; M.g0 = snap ? null : M.move ? { ...M.move.end } : { ...cur }; } // none after a cut
        // He won't run on through the catch now, so neither does the move.
        if (!again && spot && M.move && M.move.on) M.move = null;
        else if (snap) M.g0 = null;
        const g0 = snap ? null : M.g0;
        M.after = null;
        if (again) M.move = null;
        let T = 1.6;
        if (r.kind === "delay") {
          M.rest = g0 && !moved ? g0 : closeRig(s.qb.x, s.qb.y + 8, 10, P.fov, P.pitch, 0.6);
          M.move = moved && !snap ? plan(M.rest, 1) : null; M.deadShot = "whistle";
        } else if (!c && !(s.ball && s.ball.target)) {
          const qb = pos(s.qb, fr), by = s.byId[r.by];
          let x = by ? (qb.x + by.x) / 2 : qb.x, y = by ? (qb.y + by.y) / 2 : qb.y;
          if (spot) { x += spot.x - s.qb.x; y += spot.y - s.qb.y; }
          M.rest = closeRig(x, y, P.sackHalf, P.catchFov, Math.max(P.catchPitch, 0.36), 0.56, DOWNFIELD, 1);
          if (again) T = 1;
          M.move = snap ? null : plan(M.rest, T);
          M.deadShot = r.kind === "sack" ? "sack" : "whistle";
        } else {
          const at = c ? (spot && c.id === tk.carrier ? spot : pos(c, fr)) : s.ball.target;
          const base = g0 || closeRig(at.x, at.y, P.catchHalf, P.catchFov, P.catchPitch, 0.56);
          const half = clamp((base.d * tanHalf(base.fov)) / (g0 ? openness(M.g0Safe || safe) : openness()), P.runHalf, P.catchHalf * 1.3);
          M.rest = closeRig(at.x, at.y, half * P.push, base.fov, base.pitch, M.runT > 1 ? P.runAt : 0.57, base.yaw, P.runSide);
          // An unfinished move to the catch plays out before the push-in.
          if (snap) M.move = null;
          else if (M.move && M.move.t < M.move.T) M.after = M.rest;
          else M.move = plan(M.rest, again ? 1.1 : 1.4);
          if (!again) M.deadShot = M.thrown && !(M.runT > 0.35) ? "catch" : "whistle";
        }
        M.deadSubject = c ? c.id : (s.ball && s.ball.targetId) || s.qb.id;
        if (snap) setRig(M.rest);
      }
      M.dead += dt;
      subject = M.deadSubject;
      pose.shot = M.deadShot === "catch" && M.dead > 0.6 ? "whistle" : M.deadShot;
      if (M.move && !play(M.move, dt)) {
        const rest = over;
        if (M.after) {
          // Settle a little way along the direction of travel.
          for (const k of ["px", "py"]) M.after[k] = lerp(M.after[k], cur[k] + F[k].out.v * 0.4, k === "px" && Math.abs(safe.left + safe.right - 1) > 0.06 ? 0 : 0.6);
          M.move = plan(M.after, 1.6); M.after = null; play(M.move, rest);
        } else M.move = null;
      }
    }
    rigPose(cur, pose);
    pose.cut = snap;
    pose.subject = subject;
    // Shadow focus stays near the subject even when the view tilts up.
    const who = M.index.get(subject), at = who !== undefined ? fr.players[who] : null;
    pose.focus[0] = pose.lx;
    pose.focus[1] = at ? clamp(pose.ly, at.y - 14, at.y + 22) : pose.ly;
    return pose;
  };

  // After a planned move with speed left over, shed it smoothly.
  function coast(dt, pl) {
    const w = 8;
    pl.rest ||= Object.fromEntries(KEYS.map((k) => [k, cur[k] + F[k].out.v * (2 / w)]));
    follow(pl.rest, w, dt);
  }

  return {
    update,
    pose,
    get rig() { return { ...cur }; },
    reset() { of = null; M = null; own.reset(); },
    setPreset(p) { P = presetOf(p); of = null; M = null; },
  };
}
const same = (a, b) => a && Math.abs(a.left - b.left) + Math.abs(a.right - b.right) + Math.abs(a.top - b.top) + Math.abs(a.bottom - b.bottom) < 0.01;

// A smooth bump over a series of needs, starting and ending at rest with
// zero slope. Each need spreads as a raised cosine; the result covers it.
function envelope(need, sigma, gain) {
  const n = need.length - 1, R = sigma * 2.6, raw = new Float64Array(n + 1);
  let anyNeed = false;
  for (let j = 1; j < n; j++) {
    const v = need[j] * gain;
    if (v <= 0) continue;
    anyNeed = true;
    const A = Math.min(R, j), B = Math.min(R, n - j);
    for (let i = 1; i < n; i++) {
      const x = i < j ? (j - i) / A : (i - j) / B;
      if (x < 1) { const w = v * (0.5 + 0.5 * Math.cos(Math.PI * x)); if (w > raw[i]) raw[i] = w; }
    }
  }
  if (!anyNeed) return raw;
  // Round off the creases, keeping both ends pinned.
  const k = Math.max(2, sigma * 0.6), W = Math.ceil(k * 2.5), out = new Float64Array(n + 1), wts = [];
  for (let i = 0; i <= W; i++) wts.push(Math.exp((-i * i) / (2 * k * k)));
  const at = (i) => (i < 0 ? -raw[Math.min(n, -i)] : i > n ? -raw[Math.max(0, 2 * n - i)] : raw[i]);
  for (let i = 1; i < n; i++) {
    let sum = 0, tot = 0;
    for (let j = -W; j <= W; j++) { const w = wts[Math.abs(j)]; sum += w * at(i + j); tot += w; }
    const edge = smoother(Math.min(i, n - i) / (k * 1.5));
    out[i] = Math.max(0, (sum / tot) * edge * 1.15);
  }
  return out;
}
// A channel that starts late in a move of T seconds.
function delayed(p0, v0, p1, wait, T) {
  if (Math.abs(v0) > 1) wait = 0;
  const m = quintic(p0, wait ? 0 : v0, 0, p1, 0, T - wait);
  return { T, at: (t) => (t <= wait ? p0 : m.at(t - wait)), vel: (t) => (t <= wait ? 0 : m.vel(t - wait)) };
}

// A planned channel plus sampled corrections, which are zero at both ends.
function track(baseMove, from, to, h) {
  const n = to.length - 1, c = to.map((v, i) => (i === 0 || i === n ? 0 : v - from[i]));
  const v = c.map((_, i) => (i === 0 || i === n ? 0 : (c[i + 1] - c[i - 1]) / (2 * h)));
  const extra = (t) => { const x = clamp(t / h, 0, n), i = Math.min(n - 1, Math.floor(x)); return hermite(c[i], v[i], c[i + 1], v[i + 1], h, x - i); };
  return { T: baseMove.T, at: (t) => baseMove.at(t) + extra(t), vel: (t) => { const a = Math.max(0, t - 0.004), b = Math.min(baseMove.T, t + 0.004); return baseMove.vel(t) + (extra(b) - extra(a)) / (b - a); } };
}
