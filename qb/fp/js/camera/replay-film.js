// The All-22 replay camera: high behind the offense, looking straight
// downfield. The whole path is baked from the tape, so where it stands
// depends only on the moment shown.
//
// It opens on the whole formation, follows it as the routes develop, and
// once the ball is thrown (or handed off, or carried out of the pocket)
// closes gently on the ball and whoever has it, holds a steady line across
// the field through his cuts and comes to rest as the tape ends. Every
// moment is solved so that what matters sits inside the part of the
// picture the replay bar and the side panel leave open.
import { CENTER_X, FIELD_WIDTH, DOWNFIELD, BODY, clamp, lerp, smooth, smoother, tanHalf, fovOf, openArea, blur, envelope, sampleAt, grid } from "./replay-tape.js";
import { steady, settle, sampleTo } from "./film-settle.js";
import { postInWay } from "./film-post.js";
import { freeSpan, roamRoom, softOver } from "./free-scramble-tape.js";

// fov in degrees, pitch in radians down. Distances are yards.
export const FILM_CAM = Object.freeze({
  fov: 40,
  pitch: 0.56,
  tallFov: 58, // on a phone held upright
  tallPitch: 0.86,
  pad: 2.2, // room beside the outside men
  least: 13, // least half width of the opening
  tallMost: 12, // most half width on an upright screen
  near: 0.62, // closest the follow comes, as a share of the opening's distance
  half: 8.5, // and never closer than this half height of view at the subject
  around: 7, // room kept around the man with the ball
  edge: 5, // most of the bench beside a sideline the follow takes in
  lean: 0.85, // share of the way across the field the follow goes
  mark: 16, // longest stretch of the yardage mark kept whole
  move: 1.7, // seconds the close-in takes
  back: -36, // furthest back it stands
  top: 46, // and highest
  slack: 0.3, // share of the half width a cutback may carry him off his place
  settle: 4, // seconds over which the path is eased to a stop
  gain: 4, // most ground it gains early to stop where it would have
});

// How far outside the inner wall of the stands (x, y) is.
function outside(x, y) {
  const hw = CENTER_X + 13;
  const r = 24;
  const qx = Math.abs(x - CENTER_X) - (hw - r);
  const qy = Math.abs(y - 50) - (73.5 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
const floorAt = (x, y) => {
  const d = outside(x, y);
  return d < 0 ? 0 : 8 + d * 0.6;
};

// Extents of points in the view of a camera looking downfield.
function extents(k) {
  const e = { rLo: -Infinity, rHi: Infinity, uLo: -Infinity, uHi: Infinity };
  e.add = (x, y, z) => {
    const u = y * k.sp + z * k.cp;
    const f = y * k.cp - z * k.sp;
    if (x - k.R * f > e.rLo) e.rLo = x - k.R * f;
    if (x - k.L * f < e.rHi) e.rHi = x - k.L * f;
    if (u - k.T * f > e.uLo) e.uLo = u - k.T * f;
    if (u - k.B * f < e.uHi) e.uHi = u - k.B * f;
    return e;
  };
  e.body = (x, y, pad = 0.6, below = 0) => e.add(x - pad, y - below, 0).add(x + pad, y - below, 0).add(x, y, BODY + 0.3);
  e.merge = (o) => {
    e.rLo = Math.max(e.rLo, o.rLo);
    e.rHi = Math.min(e.rHi, o.rHi);
    e.uLo = Math.max(e.uLo, o.uLo);
    e.uHi = Math.min(e.uHi, o.uHi);
    return e;
  };
  e.closest = () => Math.min((e.rHi - e.rLo) / (k.R - k.L), (e.uHi - e.uLo) / (k.T - k.B));
  return e;
}

// `shape`: { aspect, under, over, side, calm }.
export function bakeFilm(play, shape) {
  const C = FILM_CAM;
  const aspect = shape.aspect > 0 ? shape.aspect : 16 / 9;
  const area = openArea(shape);
  const openW = area.right - area.left;
  const openH = area.bottom - area.top;
  // The shape of the open part decides the lens and the angle.
  const tall = smooth((1.15 - aspect) / 0.6);
  const fov = lerp(C.fov, C.tallFov, tall);
  const pitch = lerp(C.pitch, C.tallPitch, tall);
  const tv = tanHalf(fov);
  const th = tv * aspect;
  const mx = openW * 0.035;
  const my = openH * 0.045;
  const safe = { left: area.left + mx, right: area.right - mx, top: area.top + my, bottom: area.bottom - my };
  const k = { cp: Math.cos(pitch), sp: Math.sin(pitch), L: (safe.left * 2 - 1) * th, R: (safe.right * 2 - 1) * th, B: (1 - safe.bottom * 2) * tv, T: (1 - safe.top * 2) * tv };
  const cR = (k.L + k.R) / 2;
  const cU = (k.B + k.T) / 2;
  const spanU = (k.T - k.B) / 2;
  const spanR = (k.R - k.L) / 2;
  const U = (y, z) => y * k.sp + z * k.cp;
  const F = (y, z) => y * k.cp - z * k.sp;

  const G = grid(play.len, 15);
  const N = G.n;
  const P = {};
  const Q = {};
  const B = {};
  const calm = !!shape.calm;

  // ---- The opening: everyone at the snap.
  let x0 = Infinity;
  let x1 = -Infinity;
  for (let j = 0; j < play.n; j++) {
    x0 = Math.min(x0, play.px(j, 0));
    x1 = Math.max(x1, play.px(j, 0));
  }
  let mid = (x0 + x1) / 2;
  let half = Math.max(C.least, (x1 - x0) / 2 + C.pad);
  // An upright screen cannot hold the whole width without losing the men in
  // it: it keeps the middle and leans toward where the ball goes.
  const narrow = smooth((1.0 - (aspect * openW) / openH) / 0.35);
  const cap = lerp(34, C.tallMost, narrow);
  const goes = play.thrown && !play.away ? play.land.x : play.px(play.subject, play.last);
  if (half > cap) {
    const want = lerp(mid, goes, 0.45);
    mid = clamp(want, x0 + cap - C.pad, x1 - cap + C.pad);
    half = cap;
  }
  const lo = mid - half;
  const hi = mid + half;
  const inX = (x) => clamp(x, lo + C.pad * 0.6, hi - C.pad * 0.6);

  // A quarterback the player ran himself stays in the picture wherever he goes.
  const roam = freeSpan(play);
  const roams = (t) => !!roam && t >= roam.from && t <= roam.to;
  const room = roam && roamRoom(play, roam, G, envelope);
  // When the camera leaves the formation for the ball.
  let go = Infinity;
  if (play.thrown && !play.away) go = play.release;
  else if (play.away) go = play.release + 0.1;
  else if (play.handed) go = play.handoff;
  else if (play.takeoff >= 0) go = roam && play.left >= 0 ? Math.min(play.left, play.takeoff) : play.takeoff;
  else if (play.kind === "sack") go = Math.max(0.4, (play.met ?? play.end) - 1.5);
  const travel = play.thrown && !play.away ? Math.max(0, play.land.y - play.los - 8) : 0;
  const move = play.thrown ? clamp(Math.max((play.arrive - play.release) * 1.3, 1.3 + travel * 0.07), 1.3, C.move + 1.3) : C.move;
  const goFrom = go - (play.thrown ? 0.25 + Math.min(0.35, travel * 0.02) : 0.35);

  // ---- The formation as it develops.
  const wide = [];
  const first = extents(k);
  for (let j = 0; j < play.n; j++) first.body(inX(play.px(j, 0)), play.py(j, 0), C.pad * lerp(1, 0.5, narrow), 1.5);
  first.add(lo, play.los, 0).add(hi, play.los, 0);
  // The line to gain belongs in the opening when it is near.
  const sticks = play.los + play.togo;
  if (play.togo <= 15 && sticks < 100) first.add(mid, sticks, 0);
  const lastWide = Math.min(play.len, go + move);
  let held = null;
  for (let i = 0; i < N; i++) {
    const t = G.t(i);
    if (t > lastWide && held) {
      wide.push(held);
      continue;
    }
    const e = extents(k).merge(first);
    for (let j = 0; j < play.n; j++) {
      play.at(j, t, P);
      // Deep men may run a little way off the top before the throw, and a
      // quarterback who runs far across may leave the side.
      e.body(inX(P.x), clamp(P.y, Math.min(play.los - 12, play.py(j, 0)), play.los + 30), C.pad * lerp(0.8, 0.4, narrow), 1.2);
    }
    if (room) e.body(room.left[i], room.low[i], 1.6, 1.6).body(room.right[i], room.low[i], 1.6, 1.6);
    wide.push((held = e));
  }

  // ---- The follow: the ball, the man it goes to, and room around them.
  const tight = [];
  const must = [];
  const kept = [];
  const sub = play.subject;
  const around = lerp(C.around, C.around * 0.75, tall);
  for (let i = 0; i < N; i++) {
    const t = G.t(i);
    const e = extents(k);
    const m = extents(k);
    play.at(sub, t, P);
    play.ball(t, B);
    m.body(P.x, P.y, 1, 0.6);
    e.body(P.x, P.y, 1, 1);
    if (play.thrown && !play.away && t < play.arrive) {
      const u = clamp((t - play.release) / Math.max(0.1, play.arrive - play.release), 0, 1);
      // The passer leaves the picture over the first part of the flight.
      const leave = smooth(u / 0.6);
      e.add(lerp(play.from.x, B.x, leave), lerp(play.from.y, B.y, leave) - 1, 0);
      e.add(B.x, B.y, B.z + 0.6).add(B.x, B.y, 0);
      // An upright screen lets a ball thrown across it in from the side.
      const bx = lerp(B.x, clamp(B.x, play.land.x - 14, play.land.x + 14), narrow);
      m.add(bx, B.y, B.z + 0.3);
      e.body(play.land.x, play.land.y, 2, 1);
      m.body(play.land.x, play.land.y, 1, 0.5);
    }
    if (play.away && t >= play.release) {
      // A throwaway is followed part of the way out.
      const u = clamp((t - play.release) / Math.max(0.1, play.arrive - play.release), 0, 1);
      const far = Math.min(1, 16 / Math.max(1, play.flight));
      const bx = lerp(play.from.x, play.land.x, far * u);
      const by = lerp(play.from.y, play.land.y, far * u);
      e.add(bx, by, 0).add(bx, by, 3);
    }
    if (play.handed && t < play.handoff + 0.6) {
      play.at(play.qb, t, Q);
      const w = 1 - smooth((t - play.handoff) / 0.6);
      e.add(lerp(P.x, Q.x, w), lerp(P.y, Q.y, w), 0);
    }
    // Room around him, more of it the way he is going.
    const speed = Math.hypot(P.vx || 0, P.vy || 0);
    const lead = play.thrown && t < play.arrive ? 0 : Math.min(1, speed / 6);
    const lx = lead ? ((P.vx || 0) / speed) * 4 * lead : 0;
    const ly = lead ? ((P.vy || 0) / speed) * 4 * lead : 0;
    const side = around;
    e.add(clamp(P.x - side + lx, -3, FIELD_WIDTH + 3), P.y + ly, 0).add(clamp(P.x + side + lx, -3, FIELD_WIDTH + 3), P.y + ly, 0);
    e.add(P.x, P.y - around * 0.7 + ly, 0).add(P.x, P.y + around * 1.2 + ly, 0.5);
    // Whoever contests it, while he is near.
    const other = play.thrown && t < play.arrive + 0.5 ? play.other : play.tackler >= 0 ? play.tackler : play.other;
    if (other >= 0 && other !== sub) {
      play.at(other, t, Q);
      const d = Math.hypot(Q.x - P.x, Q.y - P.y);
      const w = 1 - smooth((d - 9) / 6);
      if (w > 0) e.body(lerp(P.x, Q.x, w), lerp(P.y, Q.y, w), 1, 0.5);
    }
    if (play.thrown && !play.caught && !play.away && t >= play.arrive) {
      // The loose ball, as far as it stays near the play.
      const d = Math.hypot(B.x - play.land.x, B.y - play.land.y);
      const w = d > 6 ? 6 / d : 1;
      e.add(lerp(play.land.x, B.x, w), lerp(play.land.y, B.y, w) - 1, 0);
      e.body(play.land.x, play.land.y, 2, 1);
    }
    // The yardage mark, from the line to the spot.
    const mk = play.mark;
    if (mk && t >= mk.t - 0.4) {
      const done = t >= play.end - 1e-6 || i === N - 1;
      const to = done || mk.back ? mk.to : clamp(play.kind === "sack" ? Math.min(P.y, mk.from) : P.y, 0, 100);
      const x = done ? mk.x : clamp(P.x, 2, FIELD_WIDTH - 2);
      // A short gain is held whole. Of a long one the last stretch is held,
      // so the man with the ball stays large and near the middle.
      const most = lerp(C.mark, C.mark * 1.5, tall);
      const span = mk.from - to;
      const keep = lerp(most, most * 0.45, smooth((Math.abs(span) - most) / 12));
      const from = to + clamp(span, -keep, keep);
      e.add(x, from - 1.2, 0).add(x, to - 1.2, 0).add(x, to + 1.5, 0);
      if (done || t > play.end - 0.6) m.add(x, to - 0.9, 0).add(x, to + 0.9, 0).add(x, to + clamp(mk.from - to, -6, 6), 0);
    }
    tight.push(e);
    must.push(m);
    if (roam) {
      const q = roams(t) ? extents(k) : null;
      if (q) {
        play.at(play.qb, t, Q);
        q.body(Q.x, Q.y, 1, 0.8);
        if (t >= go - 0.3) m.merge(q);
      }
      kept.push(q);
    }
  }

  // ---- Solve: depth first, then where in that depth the camera sits.
  // Depths are kept as the distance from the subject's plane, in logs, so
  // that zooming feels even.
  const refF = F(play.los, 0);
  const f0 = first.closest();
  const d0 = refF - f0;
  const place = (e, f, ax, ay, seat, out) => {
    const r0 = e.rLo + k.R * f;
    const r1 = e.rHi + k.L * f;
    const u0 = e.uLo + k.T * f;
    const u1 = e.uHi + k.B * f;
    const depth = F(ay, 1) - f;
    const r = ax - cR * depth;
    const u = U(ay, 1) - (cU + seat * spanU) * depth;
    out.r = r0 > r1 ? (r0 + r1) / 2 : clamp(r, r0, r1);
    out.u = u0 > u1 ? (u0 + u1) / 2 : clamp(u, u0, u1);
    return out;
  };
  const nearest = Math.max(d0 * C.near, (C.half * (1 + tall * 0.6)) / spanU, 6 / spanR);
  const nearestCap = Math.min(nearest, d0);

  const R = G.make();
  const V = G.make();
  const D = G.make();
  const a = {};
  const b = {};
  // The formation's own path only ever widens.
  let widest = d0;
  const wideD = G.make();
  for (let i = 0; i < N; i++) wideD[i] = widest = Math.max(widest, refF - wide[i].closest());
  const wideS = envelope(wideD, 0.4 * G.hz);
  // The follow's distance is measured from the subject.
  const subF = G.make();
  const need = G.make();
  for (let i = 0; i < N; i++) {
    play.at(sub, G.t(i), P);
    subF[i] = F(P.y, 1);
    need[i] = Math.max(nearestCap, subF[i] - tight[i].closest());
  }
  const tightS = envelope(need, 0.55 * G.hz);
  const slack = G.make();
  for (let i = 0; i < N; i++) {
    const t = G.t(i);
    const fw = refF - wideS[i];
    // Seat the formation a little low, with the field ahead above it.
    place(wide[i], fw, mid, play.los + 4, -0.25, a);
    play.at(sub, t, P);
    const ft = subF[i] - tightS[i];
    // Across the field it goes most of the way and stops short of the
    // benches, so a catch on the sideline sits off center with the field
    // beside it.
    const reach = Math.max(0, spanR * tightS[i] - C.edge);
    slack[i] = C.slack * spanR * tightS[i];
    const ax = reach >= CENTER_X ? CENTER_X : clamp(lerp(mid, P.x, C.lean), reach, FIELD_WIDTH - reach);
    place(tight[i], ft, ax, P.y, -0.12, b);
    const w = go === Infinity ? 0 : smoother((t - goFrom) / move);
    R[i] = lerp(a.r, b.r, w);
    V[i] = lerp(a.u, b.u, w);
    D[i] = lerp(fw, ft, w);
  }

  let Rs;
  let Vs;
  let Ds;
  if (calm) {
    // Reduced motion: one held frame over the whole play where that is not
    // much further off than the opening, else a slow drift.
    const all = extents(k).merge(first);
    for (let i = 0; i < N; i++) if (G.t(i) >= go - 0.3 || go === Infinity) all.merge(must[i]);
    else if (kept[i]) all.merge(kept[i]);
    const fa = all.closest();
    if (refF - fa < d0 * 1.45) {
      place(all, fa, mid, play.los + 4, -0.2, a);
      Rs = G.make().fill(a.r);
      Vs = G.make().fill(a.u);
      Ds = G.make().fill(fa);
    } else {
      const back = G.make();
      for (let i = 0; i < N; i++) back[i] = -Math.min(D[i], subF[i] - d0 * 0.85);
      const bs = envelope(back, 1.2 * G.hz);
      Rs = blur(R, 1.1 * G.hz);
      Vs = blur(V, 1.1 * G.hz);
      Ds = bs.map((v) => -v);
    }
  } else {
    // Steadied from the throw, or on a narrow picture, which has to follow
    // the flight itself, from just before the catch.
    const from = go === Infinity ? -1 : Math.ceil(G.at(play.thrown ? lerp(goFrom, Math.max(goFrom, play.arrive - 0.6), narrow) : goFrom));
    [Rs, Vs, Ds] = settle([blur(steady(R, from, slack), 0.42 * G.hz), blur(V, 0.42 * G.hz), blur(D, 0.5 * G.hz)], G.hz, C.settle, C.gain);
  }

  // Smoothing cuts corners. Pull back just enough that the subject, the
  // ball and the mark stay inside, and shift toward them first.
  const guard = (i) => {
    const t = G.t(i);
    if (kept[i] && t < go) return kept[i];
    if (t < 0.05 || (go === Infinity && !calm)) return i === 0 || go === Infinity ? first : null;
    return t >= go ? must[i] : null;
  };
  let pulled = false;
  for (let pass = 0; pass < 2; pass++) {
    const pull = G.make();
    let any = false;
    for (let i = 0; i < N; i++) {
      const e = guard(i);
      if (!e) continue;
      // The furthest forward this camera can be on its own line.
      const f = Ds[i];
      const r = Rs[i];
      const u = Vs[i];
      // Moving back along the middle of the open area.
      let lim = f;
      const tryLim = (num, den) => {
        if (Math.abs(den) > 1e-6) lim = Math.min(lim, f + num / den);
      };
      // r' = r - cR*s, u' = u - cU*s, f' = f - s
      tryLim(e.rLo + k.R * f - r, cR - k.R);
      tryLim(e.rHi + k.L * f - r, cR - k.L);
      tryLim(e.uLo + k.T * f - u, cU - k.T);
      tryLim(e.uHi + k.B * f - u, cU - k.B);
      if (lim < f - 0.02) {
        pull[i] = Math.min(f - lim, 30);
        any = true;
      }
    }
    if (!any) break;
    pulled = true;
    const ps = envelope(pull, (calm ? 1.0 : 0.4) * G.hz);
    for (let i = 0; i < N; i++) {
      Ds[i] -= ps[i];
      Rs[i] -= cR * ps[i];
      Vs[i] -= cU * ps[i];
    }
  }

  // What the pull back moved comes to rest too.
  if (pulled && !calm) [Rs, Vs, Ds] = settle([Rs, Vs, Ds], G.hz, C.settle / 2, C.gain / 2);

  // ---- Into the world, clear of the stands.
  const X = G.make();
  const Y = G.make();
  const Z = G.make();
  const L = G.make();
  const fx = G.make();
  const fy = G.make();
  for (let i = 0; i < N; i++) {
    let x = Rs[i];
    let y = Vs[i] * k.sp + Ds[i] * k.cp;
    let z = Vs[i] * k.cp - Ds[i] * k.sp;
    let lens = tv;
    // Behind the south stands it comes forward along its own line of sight
    // and opens the lens to match.
    if (roam || y < C.back || z > C.top) {
      const depth = Math.max(10, z / k.sp);
      const past = Math.max((C.back - y) / k.cp, (z - C.top) / k.sp);
      const s = Math.min(depth * 0.5, roam ? softOver(past) : past);
      y += s * k.cp;
      z -= s * k.sp;
      lens = (tv * depth) / (depth - s);
    }
    const fl = floorAt(x, y);
    if (z < fl) {
      const depth = Math.max(10, z / k.sp);
      const s = (fl - z) / k.sp;
      y -= s * k.cp;
      z += s * k.sp;
      lens = (tv * depth) / (depth + s);
    }
    X[i] = x;
    Y[i] = y;
    Z[i] = z;
    L[i] = Math.log(lens);
    const depth = z / k.sp;
    fx[i] = x + cR * depth;
    fy[i] = y + (k.cp + cU * k.sp) * depth;
  }
  const Ls = calm ? blur(L, 2) : settle([blur(L, 2)], G.hz, C.settle / 2)[0];
  const read = calm ? sampleAt : sampleTo;

  // Writes the camera at `t` seconds into `out`.
  const at = (t, out = {}) => {
    const g = G.at(t);
    out.x = read(X, g);
    out.y = read(Y, g);
    out.z = read(Z, g);
    out.yaw = DOWNFIELD;
    out.pitch = -pitch;
    out.roll = 0;
    out.fov = fovOf(Math.exp(read(Ls, g)));
    out.fx = read(fx, g);
    out.fy = read(fy, g);
    return out;
  };
  return { fov, at, hideNearPost: postInWay(play, at, aspect, area) };
}
