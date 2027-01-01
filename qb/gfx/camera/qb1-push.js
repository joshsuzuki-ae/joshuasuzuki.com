// Framing of QB1's read, from the snap to the throw.
//
// The shot pushes in after the snap as far as every eligible receiver
// allows, then follows them. It fits where the receivers will be a moment
// from now, about as far ahead as the director's follower lags, so the
// camera arrives with them. It closes in only as far as the next couple of
// seconds of routes allow, and once it has had to open again it stays open.
// Nothing here reads the defense after the snap: defenders count only where
// they stood before it.
import { FIELD_W, clamp, lerp, tanHalf, orient, slopes, extents, mergeExtents, closest, room, toView, fromView, addBody, rigPose, fovOf } from "./geom.js";
import { SIDELINE_OUTLET, scrambleTarget } from "../../js/sim/routes.js";
import { measured, shiftOf, dropPathAt, earlierLegs, onRoute, routeTrack } from "./measured.js";

const DOWNFIELD = Math.PI / 2;
const STEP = 0.2;      // seconds between looked-ahead moments
const EVERY = 0.05;    // seconds between looks
const END = 108.2;     // where routes settle at the back of the end zone
const BACK = -22;      // furthest back a camera stands, inside the end wall
const WIDEST = 80;     // widest lens used to hold the read from there

export const READ = {
  inset: 0.006,   // share of the screen kept inside the safe area
  top: 0.1,       // least share of the screen left above the play
  bar: 0.03,      // more room under the quarterback for the timing bar
  pad: 0.5,       // yards beside each receiver
  head: 2.2,
  above: 2.5,     // yards beyond each receiver for the man over him
  back: 0.4,      // yards behind the quarterback
  sit: 1,         // yards a settled receiver may slide either way
  shell: 8,       // yards either side of the ball within which the pre-snap depth of the defense is held
  anchor: 0.85,   // 1 seats the play on the bottom of the safe area
  most: 1.32,     // largest push over the pre-snap shot
  half: 8.25,     // the push stops once half the view's height at the ball is this many yards
  least: 0.02,    // smallest push worth making
  w: 8,           // follow rate
  lead: 0.4,      // seconds ahead the fitted stretch begins
  fore: 0.4,      // length of that stretch
  keep: 1.4,      // seconds the push must hold for
  later: 1.2,     // further seconds that hold the push back, less and less
  taper: 0.07,
  early: 0.25,    // how soon opening begins (log magnification per second ahead)
  slide: 3,       // yards the push may move the shot sideways
  pan: 1.4,       // seconds ahead a sideways move begins
  panRate: 4,
  until: 3,       // no pushing in after this many seconds
  relax: 2,       // yards of leeway for where receivers are now
  drift: 0.2,     // seconds of each receiver's present run also held
};

// Where a receiver will be over the next T seconds, every `h`, from his
// drawn route: [x, y, x he settles at or null].
export function track(r, s, T, h) {
  const n = Math.ceil(T / h - 1e-9);
  // On the measured movement the route runner's own step says where he goes.
  const body = measured(s);
  if (body && !s.scramble && !r.screenBlock && onRoute(r, s)) { const ahead = routeTrack(r, s, T, h); if (ahead) return ahead; }
  const R = r.route, A = body ? earlierLegs(r) : r.attrs || {};
  const vx = r.vx || 0, vy = r.vy || 0;
  let x = r.x, y = r.y, v = Math.hypot(vx, vy);
  const drill = !!(s.scramble && R && !R.block && !r.screenBlock);
  const sits = r.status === "settled" && !drill ? r.settleX ?? x : null;
  const out = [[x, y, sits]];
  if (!drill && (!R || !R.pts || !R.pts.length || r.status === "settled" || r.status === "blocking" || (r.screenBlock && s.t >= 0.3))) {
    const k = r.screenBlock ? 0.6 : 0.4;
    for (let i = 1; i <= n; i++) { const t = Math.min(i * h, 1) * k; out.push([clamp(x + vx * t, 0.6, FIELD_W - 0.6), Math.min(109, y + vy * t), sits]); }
    return out;
  }
  const top = (A.speed || 9) * (drill ? 0.9 : R.pace || 1), acc = A.accel || 9, dec = A.decel || 16;
  const pts = R.pts || [], wait = drill ? 0 : Math.max(0, (R.delay || 0) + (r.releaseDelay || 0) - s.t);
  // In a scramble drill his spot moves on with the quarterback.
  const sl = drill ? scrambleTarget(r, { x: s.qb.x + (s.qb.vx || 0) * 1.2, y: s.qb.y }, s.los, s.scramble.dir) : R.sideline || null;
  const outlet = !sl && !R.vertical && !R.block && !R.stalk;
  let i = R.idx || 0, done = false, hx = 0, hy = 1;
  if (!sl && i >= pts.length) { const a = pts[pts.length - 2] || r.home || r, b = pts[pts.length - 1], l = Math.hypot(b.x - a.x, b.y - a.y) || 1; hx = (b.x - a.x) / l; hy = (b.y - a.y) / l; }
  const sub = Math.max(1, Math.round(h / 0.05)), dt = h / sub;
  let t = 0;
  for (let k = 1; k <= n; k++) {
    for (let j = 0; j < sub; j++, t += dt) {
      if (done || t < wait) continue;
      let want = top, left = Infinity;
      if (sl) {
        const dx = sl.x - x, dy = sl.y - y; left = Math.hypot(dx, dy);
        if (left < 0.2) { done = true; continue; }
        hx = dx / left; hy = dy / left; want = Math.min(top, Math.sqrt(1.5 * dec * left) + 0.3);
      } else if (i < pts.length) {
        let q = pts[i], dx = q.x - x, dy = q.y - y;
        left = Math.hypot(dx, dy);
        if (left < (q.stop ? 0.35 : 0.8)) {
          if (q.stop) { done = true; continue; }
          i++;
          if (i >= pts.length) continue;
          q = pts[i]; dx = q.x - x; dy = q.y - y; left = Math.hypot(dx, dy) || 1e-3;
        }
        const nx = pts[i + 1];
        hx = dx / left; hy = dy / left;
        // He slows into a stop and plants for a sharp cut.
        if (q.stop) want = Math.min(top, Math.sqrt(1.5 * dec * left) + 0.3);
        else if (nx) {
          const ax = nx.x - q.x, ay = nx.y - q.y, l = Math.hypot(ax, ay) || 1;
          if ((nx.stop && nx.y < q.y) || (hx * ax + hy * ay) / l < 0.707) want = Math.min(top, Math.sqrt(1.5 * dec + 2 * dec * left));
        }
      } else if ((x < 2 && hx < 0) || (x > FIELD_W - 2 && hx > 0)) { hx = 0; hy = hy ? Math.sign(hy) : 1; }
      v = v < want ? Math.min(want, v + acc * dt) : Math.max(want, v - dec * dt);
      const st = Math.min(left, v * dt);
      x += hx * st; y += hy * st;
      if (outlet && Math.abs(hx) > 0.15 && ((x < SIDELINE_OUTLET && hx < 0) || (x > FIELD_W - SIDELINE_OUTLET && hx > 0))) done = true;
      x = clamp(x, 0.8, FIELD_W - 0.8);
      if (y > END) { y = Math.max(END, Math.min(y, r.y)); done = true; }
    }
    out.push([x, y, done && !drill ? x : null]);
  }
  return out;
}

const HERE = { x: 0, y: 0 }, THERE = { x: 0, y: 0 };
function qbTrack(s, qb, n) {
  if (measured(s) && !s.scramble && !s.free && dropPathAt(s, s.t, HERE)) {
    const d = s.drop || {}, out = [];
    const planned = (!s.qbSet || (d.boot && !s.bootPlanted && s.t < (d.setTime || 0) + 1.8)) && !s.steered;
    const hitch = !planned && s.hitch && s.t < s.hitch.t1 ? s.hitch : null;
    for (let i = 0; i <= n; i++) {
      let x = qb.x, y = qb.y;
      if (i > 0 && planned) { dropPathAt(s, s.t + i * STEP, THERE); x += THERE.x - HERE.x; y += THERE.y - HERE.y; }
      else if (i > 0 && hitch) {
        // What is left of a small step in the pocket.
        const u = clamp((s.t - hitch.t0) / Math.max(0.1, hitch.t1 - hitch.t0), 0, 1), left = 1 - u * u * (3 - 2 * u);
        x += hitch.dx * left; y += hitch.dy * left;
      } else if (i > 0) { const t2 = Math.min(0.6, i * STEP); x = clamp(x + (qb.vx || 0) * t2, Math.min(x, 0), Math.max(x, FIELD_W)); y += (qb.vy || 0) * t2; }
      out.push([x, y]);
    }
    return out;
  }
  const out = [], d = s.drop || {}, to = s.dropTarget, from = s.qbStart || qb, set = d.setTime || 1;
  for (let i = 0; i <= n; i++) {
    const t = s.t + i * STEP;
    let x = qb.x, y = qb.y;
    if (!s.qbSet && to && i > 0) {
      const k = clamp(t / set, 0, 1);
      x = lerp(from.x, to.x, k); y = lerp(from.y, to.y, Math.min(1, k * 1.15));
    } else if (i > 0) { const t2 = Math.min(s.scramble ? 1.2 : 0.6, i * STEP); x = clamp(x + (qb.vx || 0) * t2, Math.min(x, 0), Math.max(x, FIELD_W)); y += (qb.vy || 0) * t2; }
    // A boot keeps rolling after the drop.
    if (d.boot && s.bootSide && !s.qbSet && !s.bootPlanted) x += s.bootSide * clamp(t - set, 0, 1.8) * 3;
    out.push([x, y]);
  }
  return out;
}

// Starts the read of one snap.
//   view: { fov, pitch, aspect, safe, minHalf }   pre: the pre-snap rig
//   shell: [x, y] where defenders stood before the snap
// start() and step() return the rig to follow at rate `w`.
export function createRead(cfg, s, shell, view, scale, pre, eligible) {
  const C = { ...READ, ...cfg };
  C.until += shiftOf(s);   // routes break later on the measured clock
  const { fov, pitch, aspect, safe } = view, tv = tanHalf(fov), o = orient(DOWNFIELD, pitch);
  const top = Math.min(Math.max(safe.top, C.top), Math.max(safe.top, safe.bottom - 0.4));
  const rect = { left: safe.left + C.inset, right: safe.right - C.inset, top: top + C.inset, bottom: Math.max(top + 0.3, safe.bottom - C.inset) };
  const k = slopes(rect, tv, aspect);
  const kq = slopes({ ...rect, bottom: Math.max(top + 0.3, rect.bottom - C.bar) }, tv, aspect);
  // A rig on a wider lens stands for the eye further back that frames alike.
  const eye = (g) => { const p = rigPose(g), e = toView(o, p.x, p.y, p.z); e[2] -= g.d * (tanHalf(g.fov) / tv - 1); return e; };
  const v0 = eye(pre);
  // Closeness is kept as log magnification at the ball, 0 at the pre-snap shot.
  const ref = toView(o, s.ballX, s.los, 0)[2], D0 = Math.max(5, ref - v0[2]);
  const magOf = (f) => Math.log(D0 / Math.max(2, ref - f));
  const fOf = (m) => ref - D0 * Math.exp(-m);
  const nearest = (e) => magOf(Math.min(closest(e), e.fMax - view.minHalf / tv));
  const H = C.head * scale, pad = C.pad * scale;
  // Enlarged players on a small landscape screen need less of a push.
  const half = C.half * (aspect < 1.15 ? 1 : scale);
  const cap = Math.min(Math.log(C.most), Math.max(0, magOf(ref - half / tv)));
  const sh = shell.map(([x, y]) => [clamp(x, s.ballX - C.shell, s.ballX + C.shell), y, H * 0.9]);
  const shellE = sh.length ? extents(sh, o, k, 3) : null;

  const steps = (t) => Math.round(t / STEP);
  const a = steps(C.lead), b = a + Math.max(1, steps(C.fore)), c = Math.max(b, a + steps(C.keep)), n = c + steps(C.later);
  const reach = Math.min(n, b + steps(C.pan));
  let m = 0, goal = [...v0], closed = false, opened = false, age = 0;
  let E = [], win = null, lim = 0, want = 0, rig = null;
  // The window's points in view space, for when the end wall is in the way.
  let held = [];
  const hold = (pts, z, kk) => { for (const [x, y, h] of pts) { const v = toView(o, x, y, h); v.push(z, z * 0.6, kk); held.push(v); } };

  const box = (e, f) => {
    const q = room(e, f);
    if (q.r0 > q.r1) q.r0 = q.r1 = (q.r0 + q.r1) / 2;
    if (q.u0 > q.u1) q.u0 = q.u1 = (q.u0 + q.u1) / 2;
    return q;
  };

  function look(s, pos, free = false) {
    const list = eligible(s);
    const tr = list.map((r) => track(r, s, n * STEP, STEP));
    const q = qbTrack(s, pos(s.qb), n);
    const lift = (kq.B - k.B) * fOf(m);
    // Once the quarterback leaves the pocket nobody's path is known.
    const loose = s.scramble ? 1 : 0, side = pad + loose * 1.5, drift = C.drift + loose * 0.4;
    E = []; held = [];
    hold(sh, 0, k);
    for (let i = 0; i <= n; i++) {
      const pts = [];
      for (let j = 0; j < list.length; j++) {
        const [x, y, sit] = tr[j][i];
        addBody(pts, x, y, H, side);
        if (sit !== null) pts.push([Math.max(sit - C.sit, Math.min(sit, SIDELINE_OUTLET)) - pad, y, H * 0.5], [Math.min(sit + C.sit, Math.max(sit, FIELD_W - SIDELINE_OUTLET)) + pad, y, H * 0.5]);
        pts.push([x, Math.min(109, y + C.above), H * 0.8]);
      }
      // He may leave his drawn route.
      if (i === a) for (const r of list) {
        const t = pos(r);
        addBody(pts, clamp(t.x + (t.vx || 0) * drift, 0.5, FIELD_W - 0.5), t.y + (t.vy || 0) * drift * 0.7, H, side * 0.5);
      }
      const e = extents(pts, o, k, 3);
      const qp = addBody([], q[i][0], q[i][1] - C.back, H, loose * 1.5);
      const qe = extents(qp, o, kq, 3);
      qe.uHi += lift;
      mergeExtents(e, qe);
      // Moments sooner than the follower can answer count with leeway.
      const z = i < a && !free ? C.relax * (1 - i / a) : 0;
      if (z) { e.rLo -= z; e.rHi += z; e.uLo -= z * 0.6; e.uHi += z * 0.6; }
      if (i <= b) { hold(pts, z, k); hold(qp, z, kq); }
      if (shellE) mergeExtents(e, shellE);
      E.push(e);
    }
    win = mergeExtents(null, E[0]);
    for (let i = 1; i <= b; i++) mergeExtents(win, E[i]);
    lim = nearest(win);
    const far = mergeExtents(null, win);
    let extra = Infinity;
    for (let i = b + 1; i <= n; i++) {
      const one = nearest(mergeExtents(mergeExtents(null, E[i]), E[i - 1]));
      if (i <= c) {
        mergeExtents(far, E[i]);
        lim = Math.min(lim, one + C.early * (i - b) * STEP);   // begin opening before it is needed
      } else extra = Math.min(extra, one + C.taper * (i - c) * STEP);
    }
    want = Math.min(cap, lim, extra, nearest(far));
    if (!free && want > m) {
      // Close in only as far as keeps the shot near where it began.
      const ok = (mm) => { const bx = box(far, fOf(mm)); return Math.abs(clamp(v0[0], bx.r0, bx.r1) - v0[0]) <= C.slide; };
      if (!ok(want)) { let lo = m, hi = want; for (let i = 0; i < 6; i++) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid; } want = lo; }
    }
  }

  function solve() {
    const f = fOf(m), bx = box(win, f);
    // Hold still sideways, but set off early for a move coming up.
    let lo = bx.r0, hi = bx.r1;
    for (let i = b + 1; i <= reach; i++) {
      const q = box(E[i], f), g = C.panRate * (i - b) * STEP;
      const l2 = Math.max(lo, q.r0 - g), h2 = Math.min(hi, q.r1 + g);
      if (l2 > h2) break;
      lo = l2; hi = h2;
    }
    goal = [clamp(goal[0], lo, hi), lerp(bx.u0, bx.u1, C.anchor), f];
    return (rig = seat(goal[0], goal[1], f));
  }

  const rigAt = (r, u, f, lens) => {
    const [x, y, z] = fromView(o, r, u, f);
    const d = -z / o.fz;
    return { px: x + o.fx * d, py: y + o.fy * d, pz: 0, d, yaw: DOWNFIELD, pitch, fov: lens };
  };

  // Room for the eye at depth f on a lens `w` times as wide.
  function roomAt(f, w) {
    let r0 = -Infinity, r1 = Infinity, u0 = -Infinity, u1 = Infinity;
    for (let i = 0; i < held.length; i++) {
      const [r, u, pf, zr, zu, kk] = held[i], d = Math.max(1, pf - f) * w;
      r0 = Math.max(r0, r - kk.R * d - zr); r1 = Math.min(r1, r - kk.L * d + zr);
      u0 = Math.max(u0, u - kk.T * d - zu); u1 = Math.min(u1, u - kk.B * d + zu);
    }
    return { r0, r1, u0, u1 };
  }

  // Where the end wall is behind, come forward and widen the lens, enough
  // that the nearest receivers keep their place in the picture.
  function seat(r, u, f) {
    const [, y, z] = fromView(o, r, u, f);
    if (y >= BACK) return rigAt(r, u, f, fov);
    const f2 = f + (BACK - y) / o.fy, d = -z / o.fz;
    const most = Math.max(1, tanHalf(WIDEST) / tv);
    let w = Math.min(most, d / Math.max(1, d - (f2 - f)));
    const fits = (q) => q.r0 <= q.r1 && q.u0 <= q.u1;
    let q = roomAt(f2, w);
    if (!fits(q) && w < most) {
      let lo = w, hi = most;
      for (let i = 0; i < 10; i++) { const mid = (lo + hi) / 2; if (fits(roomAt(f2, mid))) hi = mid; else lo = mid; }
      w = hi; q = roomAt(f2, w);
    }
    if (q.r0 > q.r1) q.r0 = q.r1 = (q.r0 + q.r1) / 2;
    if (q.u0 > q.u1) q.u0 = q.u1 = (q.u0 + q.u1) / 2;
    return rigAt(clamp(r, q.r0, q.r1), clamp(u, q.u0, q.u1), f2, fovOf(tv * w));
  }

  return {
    w: C.w,
    // `from` is the rig the move starts at, or null to begin on the fit.
    // `still` is how many seconds that fit will be held before step().
    start(s, pos, from, still = 0) {
      if (from) { goal = eye(from); m = magOf(goal[2]); }
      look(s, pos, !from);
      if (!from) {
        // Begun on the fit, as after a resize, it opens no further than the
        // coming moments need and then opens gradually, as from a rig.
        const more = Math.ceil(still / STEP - 1e-6);
        if (more > n - b) lim = want;
        else if (more > 0) {
          for (let i = b + 1; i <= b + more; i++) mergeExtents(win, E[i]);
          lim = Math.min(lim, nearest(win));
          for (let i = b + more + 1; i <= Math.min(n, c + more); i++) lim = Math.min(lim, nearest(mergeExtents(mergeExtents(null, E[i]), E[i - 1])) + C.early * (i - b - more) * STEP);
        }
        m = Math.max(want, Math.min(0, lim));
        closed = true;
      }
      return solve();
    },
    step(s, pos, dt) {
      if (!(dt > 0)) return rig;
      age += dt;
      if (age >= EVERY - 1e-6) { age = 0; look(s, pos); }
      if (s.scramble) opened = true;
      if (lim < m) {
        if (closed && lim < m - 0.004) opened = true;
        m = lim;
      } else if (!opened && s.t < C.until && want > m + (closed ? 0 : C.least)) {
        m = want;
        closed = true;
      }
      return solve();
    },
  };
}
