// The teach tape's camera path, baked once from the tape and its beats.
//
// Each beat gets a framing of its own, solved so that its men, its marks
// and their labels sit in the part of the picture the caption leaves open.
// The camera rests on every beat, where the tape stops, and eases from one
// framing to the next while the tape runs. After the last beat it follows
// the ball. High behind the offense, looking straight downfield.
import { CENTER_X, FIELD_WIDTH, DOWNFIELD, BODY, HZ, clamp, lerp, smooth, smoother, tanHalf, fovOf, blur, envelope, sampleAt, grid } from "./replay-tape.js";

// fov in degrees, pitch in radians down, distances in yards, times in
// seconds of tape (the tape runs at half speed).
export const TEACH_CAM = Object.freeze({
  fov: 44,
  pitch: 0.54,
  tallFov: 58,
  tallPitch: 0.8,
  mostFov: 72,
  pad: 1.8, // room beside the outside men of the look
  least: 12, // least half width of the look
  tallMost: 15, // most half width of the look on an upright screen
  ring: 1.7, // radius of a mark's ring
  close: 6.5, // least half height of the open view on Release and the catch
  closeWide: 9, // and least half width
  around: 6, // room around the men a beat is about
  move: 1.3, // longest move into a beat
  pace: 0.7, // most the picture travels per second between beats, in half heights
  share: 0.45, // beats nearer in time than this share one framing
  follow: 1.4, // time to leave the last beat for the ball
  hold: 50, // yards from the quarterback the backfield is kept after the last beat
  run: 15, // and at least this far past where the last beat left the ball
  back: -36,
  top: 46,
});

// The open part of the picture, as fractions from the left and the top.
export function teachArea({ under = 0, over = 0 } = {}) {
  const bottom = 1 - clamp(under || 0, 0, 0.6);
  return { left: 0, right: 1, top: Math.min(clamp(over || 0, 0, 0.2), bottom - 0.3), bottom };
}

// Size in pixels of a mark's label (hud/tags-model.js).
export function labelSize(label, w, h, touch = false) {
  const k = touch ? 1 : h > 900 && w >= 1400 ? Math.min(1.4, 1 + (h - 900) / 720) : h < 560 || w < 900 ? 0.9 : 1;
  const word = touch ? 24 : 22;
  return { w: (String(label).length * word * 0.34 + word * 1.6) * k, h: word * k, lift: (touch ? 10 : 9) * k, gap: (touch ? 12 : 6) * k };
}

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

// A set of points to hold inside the safe area, each with its own room in
// view slopes. For a camera at depth f the feasible camera positions are
// r in [rLo, rHi] and u in [uLo, uHi].
function createSet(K) {
  const pts = [];
  const S = {
    pts,
    add(x, y, z, l = 0, r = 0, t = 0, b = 0) {
      pts.push(x, K.U(y, z), K.F(y, z), K.L + l, K.R - r, K.B + b, K.T - t);
      return S;
    },
    body(x, y, pad = 0.7, below = 0.5) {
      return S.add(x - pad, y - below, 0).add(x + pad, y - below, 0).add(x, y, BODY + 0.25);
    },
    merge(o) {
      for (const v of o.pts) pts.push(v);
      return S;
    },
    box(f, o) {
      let rLo = -Infinity, rHi = Infinity, uLo = -Infinity, uHi = Infinity;
      for (let i = 0; i < pts.length; i += 7) {
        const d = pts[i + 2] - f;
        const a = pts[i] - pts[i + 4] * d, b = pts[i] - pts[i + 3] * d;
        const c = pts[i + 1] - pts[i + 6] * d, e = pts[i + 1] - pts[i + 5] * d;
        if (a > rLo) rLo = a;
        if (b < rHi) rHi = b;
        if (c > uLo) uLo = c;
        if (e < uHi) uHi = e;
      }
      o.rLo = rLo; o.rHi = rHi; o.uLo = uLo; o.uHi = uHi;
      return o;
    },
    // The nearest depth at which every point fits.
    closest() {
      if (!pts.length) return Infinity;
      let front = Infinity;
      for (let i = 2; i < pts.length; i += 7) front = Math.min(front, pts[i]);
      const o = {};
      const ok = (f) => {
        S.box(f, o);
        return o.rLo <= o.rHi && o.uLo <= o.uHi;
      };
      let hi = front - 1;
      if (ok(hi)) return hi;
      let step = 8;
      let lo = hi - step;
      while (!ok(lo) && step < 2000) {
        hi = lo;
        step *= 2;
        lo = hi - step;
      }
      for (let n = 0; n < 28; n++) {
        const m = (lo + hi) / 2;
        if (ok(m)) lo = m;
        else hi = m;
      }
      return lo;
    },
  };
  return S;
}

// `shape`: { aspect, w, h, under, over, calm, touch }. `beats` from teachBeats().
export function bakeTeach(play, beats, shape) {
  let fov = lerp(TEACH_CAM.fov, TEACH_CAM.tallFov, smooth((1.15 - (shape.aspect || 16 / 9)) / 0.6));
  // Where the camera would stand in the stands or too high, a wider lens
  // brings it in.
  let path = bakeWith(play, beats, shape, fov);
  for (let n = 0; n < 4 && path.over > 0.5 && fov < TEACH_CAM.mostFov; n++) {
    fov = Math.min(TEACH_CAM.mostFov, fovOf(tanHalf(fov) * Math.min(1.5, 1 + path.over / path.depth)));
    const next = bakeWith(play, beats, shape, fov);
    // Past some width a high ball is harder to hold, not easier.
    if (next.over / next.depth > (path.over / path.depth) * 0.9) break;
    path = next;
  }
  return path;
}

function bakeWith(play, beats, shape, fov) {
  const C = TEACH_CAM;
  const aspect = shape.aspect > 0 ? shape.aspect : 16 / 9;
  const H = shape.h > 0 ? shape.h : 720;
  const W = shape.w > 0 ? shape.w : H * aspect;
  const calm = !!shape.calm;
  const area = teachArea(shape);
  const openH = area.bottom - area.top;
  const tall = smooth((1.15 - aspect) / 0.6);
  const narrow = smooth((1.05 - aspect / openH) / 0.4);
  // A short, wide opening is looked at a little flatter, so depth costs less.
  const flat = smooth((aspect / openH - 2.2) / 1.4);
  const pitch = lerp(C.pitch, C.tallPitch, tall) - 0.06 * flat;
  const tv = tanHalf(fov);
  const th = tv * aspect;
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const mx = Math.max(0.025, 12 / W), my = Math.max(openH * 0.04, 10 / H);
  const sx = (2 * th) / W, sy = (2 * tv) / H; // slope per pixel
  const K = {
    L: (mx * 2 - 1) * th, R: (1 - mx * 2) * th,
    B: (1 - (area.bottom - my) * 2) * tv, T: (1 - (area.top + my) * 2) * tv,
    U: (y, z) => y * sp + z * cp,
    F: (y, z) => y * cp - z * sp,
  };
  const cR = (K.L + K.R) / 2, cU = (K.B + K.T) / 2;
  const spanU = (K.T - K.B) / 2, spanR = (K.R - K.L) / 2;
  const set = () => createSet(K);
  const P = {}, Q = {}, B = {}, box = {};

  // A framing: the spot (r, y) on the turf at the middle of the open area,
  // seen from distance d.
  const camOf = (fr) => ({ r: fr.r - cR * fr.d, u: K.U(fr.u, 0) - cU * fr.d, f: K.F(fr.u, 0) - fr.d });
  const frOf = (r, u, f) => {
    // Along the middle ray, height z = (u + cU*d)*cp - (f + d)*sp.
    const d = (u * cp - f * sp) / (sp - cU * cp);
    return { r: r + cR * d, u: (u + cU * d) * sp + (f + d) * cp, d };
  };
  const least = Math.max(C.close / spanU, (C.closeWide * lerp(1, 0.6, narrow)) / spanR);
  // The depth of the middle of what a set holds.
  const coreOf = (S) => {
    let a = Infinity, b = -Infinity;
    for (let i = 2; i < S.pts.length; i += 7) {
      a = Math.min(a, S.pts[i]);
      b = Math.max(b, S.pts[i]);
    }
    return S.pts.length ? (a + b) / 2 : K.F(play.los, 0);
  };
  // How far off the camera must stand to hold a set.
  const depthOf = (S) => coreOf(S) - S.closest();
  // `min`: least distance to what is held. `seat` moves the content down (-)
  // or up in spare height, as a share of it.
  function frame(S, { min = least, seat = 0, ax = null } = {}) {
    const core = coreOf(S);
    const f = Math.min(S.closest(), core - min);
    S.box(f, box);
    const u = (box.uLo + box.uHi) / 2 - (seat * (box.uHi - box.uLo)) / 2;
    let r = (box.rLo + box.rHi) / 2;
    if (ax !== null) r = clamp(ax - cR * (core - f), box.rLo, box.rHi);
    return frOf(r, u, f);
  }

  const man = (S, j, i, pad, below) => S.body(play.px(j, i), play.py(j, i), pad, below);
  function mark(S, m, all) {
    const R = C.ring;
    S.add(m.x - R, m.y, 0).add(m.x + R, m.y, 0).add(m.x, m.y - R, 0).add(m.x, m.y + R, 0);
    if (m.who >= 0) S.add(m.x, m.y, BODY + 0.2);
    if (!m.label) return;
    const z = labelSize(m.label, W, H, !!shape.touch);
    // Labels of men close together stack.
    const stacked = all.some((o) => o !== m && o.label && Math.abs(o.x - m.x) < 6 && Math.abs(o.y - m.y) < 6);
    const up = Math.min(H * openH * 0.3, z.lift + z.h + (stacked ? z.h + z.gap : 0));
    const side = Math.min(W * 0.2, z.w / 2) * sx;
    S.add(m.x, m.y, m.label === "ball" ? 0.55 : 2.1, side, side, up * sy, 0);
  }
  const marks = (S, b) => {
    for (const m of b.marks) mark(S, m, b.marks);
    return S;
  };
  const backfield = (S, i) => man(S, play.qb, i, 1, 1);

  // ---- The look: everyone at the snap.
  let x0 = Infinity, x1 = -Infinity;
  for (let j = 0; j < play.n; j++) {
    x0 = Math.min(x0, play.px(j, 0));
    x1 = Math.max(x1, play.px(j, 0));
  }
  let mid = (x0 + x1) / 2;
  let half = Math.max(C.least, (x1 - x0) / 2 + C.pad);
  const cap = lerp(40, C.tallMost, narrow);
  if (half > cap) {
    mid = clamp(lerp(mid, play.ballX, 0.6), x0 + cap - C.pad, x1 - cap + C.pad);
    half = cap;
  }
  const inX = (x) => (half < cap ? x : clamp(x, mid - half + 1, mid + half - 1));
  const pad = lerp(C.pad, 0.8, narrow);

  function lookSet(b) {
    const S = set();
    for (let j = 0; j < play.n; j++) S.body(inX(play.px(j, b.i)), play.py(j, b.i), pad, 1.2);
    S.add(mid - half, play.los, 0).add(mid + half, play.los, 0);
    const sticks = play.los + play.togo;
    if (play.togo <= 12 && sticks < 100) S.add(mid, sticks, 0);
    return marks(backfield(S, b.i), b);
  }
  function confirmSet(b) {
    const S = marks(backfield(set(), b.i), b);
    // The defense, and the receivers it is answering.
    for (let j = play.nO; j < play.n; j++) S.body(inX(play.px(j, b.i)), play.py(j, b.i), pad, 0.8);
    for (const j of play.routes) S.body(inX(play.px(j, b.i)), play.py(j, b.i), pad * 0.6, 0.8);
    return S;
  }
  const around = lerp(C.around, C.around * 0.6, narrow);
  function room(S, x, y, k = 1) {
    const a = around * k;
    S.add(clamp(x - a, -4, FIELD_WIDTH + 4), y, 0).add(clamp(x + a, -4, FIELD_WIDTH + 4), y, 0);
    S.add(x, y - a * 0.5, 0).add(x, y + a * 0.8, 0);
  }
  function releaseSet(b) {
    const S = marks(backfield(set(), b.i), b);
    for (const m of b.marks) room(S, m.x, m.y);
    // The pocket he throws from.
    const qx = play.px(play.qb, b.i), qy = play.py(play.qb, b.i);
    S.add(qx - around, qy - 1.5, 0).add(qx + around, qy - 1.5, 0);
    if (!b.marks.length) S.add(qx, play.los + 10, 0);
    return S;
  }
  const sub = play.subject;
  function catchSet(b) {
    const S = marks(backfield(set(), b.i), b);
    const m = b.marks[0] || play.land || { x: play.px(sub, b.i), y: play.py(sub, b.i) };
    room(S, m.x, m.y, 1.2);
    if (!play.away) {
      man(S, sub, b.i, 1, 0.8);
      if (play.other >= 0 && Math.hypot(play.px(play.other, b.i) - m.x, play.py(play.other, b.i) - m.y) < 10) man(S, play.other, b.i, 1, 0.8);
    }
    play.ball(b.t, B);
    if (B.air) S.add(B.x, B.y, B.z + 0.4);
    return S;
  }
  const setOf = (b) => (b.kind === "look" ? lookSet(b) : b.kind === "confirm" ? confirmSet(b) : b.kind === "release" ? releaseSet(b) : b.kind === "catch" ? catchSet(b) : marks(backfield(set(), b.i), b));

  // ---- Keys. Beats close together share one framing.
  const keys = [];
  for (const b of beats) {
    const S = setOf(b);
    const prev = keys[keys.length - 1];
    // The look and its confirmation are one picture unless far apart.
    const opening = prev && prev.kind === "look" && b.kind === "confirm";
    if (prev && b.t - prev.t1 < (opening ? 1 : C.share)) {
      prev.S.merge(S);
      prev.t1 = b.t;
      prev.beats.push(b);
    } else keys.push({ kind: b.kind, t0: b.t, t1: b.t, S, beats: [b] });
  }
  if (!keys.length) {
    const b = { kind: "look", i: 0, t: 0, marks: [] };
    keys.push({ kind: "look", t0: 0, t1: 0, S: lookSet(b), beats: [b] });
  }
  const wide = Math.max(least, depthOf(keys[0].S));
  for (const k of keys) {
    const open = k.kind === "look" || k.kind === "confirm";
    k.fr = open ? frame(k.S, { min: wide, seat: -0.3 }) : frame(k.S, { min: Math.max(least, wide * 0.55), seat: -0.1 });
  }

  // Where beats come close, a long way is not travelled: the later framing
  // stays nearer the one before, as far as what it holds allows.
  const blend = (a, b, w) => ({ r: lerp(a.r, b.r, w), u: lerp(a.u, b.u, w), d: Math.exp(lerp(Math.log(a.d), Math.log(b.d), w)) });
  const holds = (S, fr) => {
    const c = camOf(fr);
    if (c.f > S.closest() + 1e-6) return false;
    S.box(c.f, box);
    return c.r >= box.rLo - 1e-6 && c.r <= box.rHi + 1e-6 && c.u >= box.uLo - 1e-6 && c.u <= box.uHi + 1e-6;
  };
  // How far the picture travels, in half heights of the view.
  const travel = (a, b) => (Math.hypot(a.r - b.r, (a.u - b.u) * sp) / ((a.d + b.d) / 2) + Math.abs(Math.log(a.d / b.d)) * 0.5) / tv;
  for (let n = 1; n < keys.length; n++) {
    const a = keys[n - 1], b = keys[n];
    const most = (calm ? C.pace / 2 : C.pace) * Math.min(b.t0 - a.t1, C.move);
    const way = travel(a.fr, b.fr);
    if (way <= most) continue;
    const to = b.fr;
    for (let w = most / way; w < 1; w += 0.05) {
      const fr = blend(a.fr, to, w);
      if (holds(b.S, fr)) {
        b.fr = fr;
        break;
      }
    }
  }

  // A thrown-away ball has no receiver to frame at the release. The beat
  // after the throw takes in the whole arc, moving only as far as it must,
  // so one eased move keeps the ball in view.
  if (play.away) {
    const n = keys.findIndex((k, m) => m > 0 && k.t0 > play.release + 0.1 && keys[m - 1].t1 < play.arrive);
    if (n > 0) {
      const a = keys[n - 1], b = keys[n];
      const S = set().merge(b.S);
      for (let t = Math.max(play.release, a.t1); t < Math.min(play.arrive, b.t0); t += 3 / HZ) {
        play.ball(t, B);
        if (B.air) S.add(B.x, B.y, B.z + 0.5);
      }
      if (!holds(S, b.fr)) {
        const c = camOf(b.fr);
        const f = Math.min(c.f, S.closest() - 0.5);
        const back = c.f - f;
        S.box(f, box);
        b.fr = frOf(clamp(c.r - cR * back, box.rLo, box.rHi), clamp(c.u - cU * back, box.uLo, box.uHi), f);
      }
      b.bare = b.S;
      b.S = S;
      b.arc = true;
    }
  }

  // ---- What must stay in view between and after the beats.
  const lastKey = keys[keys.length - 1];
  const thrown = play.thrown;
  let go = thrown ? play.release : play.handed ? play.handoff : play.takeoff >= 0 ? play.takeoff : Infinity;
  if (!thrown && !play.handed) {
    // A sack, or a quarterback who leaves the pocket, is followed in good time.
    if (play.kind === "sack") go = Math.min(go, (play.met ?? play.end) - 1.8);
    if (play.left >= 0) go = Math.min(go, play.left);
    if (go < Infinity) go = Math.max(lastKey.t1, Math.min(go, play.len - 1.6));
  }
  const i0k = Math.round(lastKey.t1 * HZ);
  const qx0 = play.px(play.qb, i0k), qy0 = play.py(play.qb, i0k);
  // How much of the backfield is kept after the last beat: all of it but
  // on a long breakaway.
  const reach = Math.max(C.hold, Math.hypot(play.px(sub, i0k) - qx0, play.py(sub, i0k) - qy0) + C.run);
  const keepAfter = (t) => {
    if (t <= lastKey.t1 || !play.caught) return 1;
    play.at(sub, t, Q);
    return 1 - smooth((Math.hypot(Q.x - qx0, Q.y - qy0) - reach) / 16);
  };
  function mustAt(t, arc = true) {
    const S = set();
    play.at(play.qb, t, Q);
    const qx = Q.x, qy = Q.y;
    play.at(sub, t, P);
    play.ball(t, B);
    const keep = keepAfter(t);
    if (keep >= 1) S.body(qx, qy, 0.6, 0.4);
    else if (keep > 0) S.add(lerp(P.x, qx, keep), lerp(P.y, qy, keep), 0);
    if (thrown) {
      if (!play.away && t >= play.release - 0.5) S.body(P.x, P.y, 0.6, 0.4);
      if (B.air && (arc || !play.away)) S.add(B.x, B.y, B.z + 0.3);
    } else if (sub !== play.qb) S.body(P.x, P.y, 0.6, 0.4);
    return S;
  }

  // ---- The follow after the last beat.
  function followSet(t) {
    const S = mustAt(t);
    play.at(sub, t, P);
    const x = P.x, y = P.y;
    const speed = Math.hypot(P.vx || 0, P.vy || 0);
    const lead = Math.min(1, speed / 6);
    const lx = lead ? (P.vx / speed) * 3.5 * lead : 0, ly = lead ? (P.vy / speed) * 3.5 * lead : 0;
    room(S, x + lx, y + ly, 1.3);
    const other = play.tackler >= 0 ? play.tackler : play.other;
    if (other >= 0 && other !== sub) {
      play.at(other, t, Q);
      const w = 1 - smooth((Math.hypot(Q.x - x, Q.y - y) - 8) / 6);
      if (w > 0) S.body(lerp(x, Q.x, w), lerp(y, Q.y, w), 0.8, 0.5);
    }
    if (thrown && !play.caught && !play.away) for (const b of lastKey.beats) for (const m of b.marks) S.body(m.x, m.y, 1, 1);
    return S;
  }

  const G = grid(play.len, 20);
  const N = G.n;

  // Reduced motion: one held framing over the whole tape where that is not
  // far off the look.
  let still = false;
  if (calm) {
    const whole = (arc) => {
      const S = set();
      for (const k of keys) S.merge(arc ? k.S : k.bare || k.S);
      for (let i = 0; i < N; i += 2) S.merge(mustAt(G.t(i), arc));
      return S.merge(mustAt(play.len, arc));
    };
    const all = whole(true);
    const depth = depthOf(all);
    // A tape that would hold still but for a thrown-away arc may stand a
    // little further off to keep still.
    if (depth < wide * 1.5 || (play.away && depth < wide * 1.9 && depthOf(whole(false)) < wide * 1.5)) {
      const fr = frame(all, { min: wide, seat: -0.2 });
      for (const k of keys) k.fr = fr;
      still = true;
    }
  }

  // Moves between keys: [from, to] in tape time.
  for (let n = 1; n < keys.length; n++) {
    const a = keys[n - 1], b = keys[n];
    const gap = b.t0 - a.t1;
    const flight = b.kind === "catch" || b.arc;
    const len = flight || calm ? gap : Math.min(gap, C.move);
    // Leave and arrive at rest, with a few frames to spare for a beat the
    // flow reaches a frame late.
    const spare = Math.min(2 / HZ, gap * 0.1);
    b.m0 = b.t0 - len + (len === gap ? spare : 0);
    b.m1 = b.t0 - spare;
  }
  // Under a thrown-away arc the camera backs off ahead of the ball, only as
  // early as it takes to keep it in view.
  const arcBlend = (a, b, k, lead) => {
    const fr = blend(a, b, smoother(k));
    fr.d = Math.exp(lerp(Math.log(a.d), Math.log(b.d), smoother(1 - Math.pow(1 - clamp(k, 0, 1), lead))));
    return fr;
  };
  for (let n = 1; n < keys.length && !still; n++) {
    const a = keys[n - 1], b = keys[n];
    if (!b.arc || b.fr.d <= a.fr.d) continue;
    const len = Math.max(1e-3, b.m1 - b.m0);
    const sets = [];
    for (let t = Math.max(play.release, b.m0); t < Math.min(play.arrive, b.m1); t += 3 / HZ) sets.push([(t - b.m0) / len, mustAt(t)]);
    for (let lead = 1; lead < 2.25; lead += 0.1) {
      b.lead = lead;
      if (sets.every(([k, S]) => holds(S, arcBlend(a.fr, b.fr, k, lead)))) break;
    }
  }
  const base = (t) => {
    for (let n = 1; n < keys.length; n++) {
      const b = keys[n];
      if (t < b.t0 && b.lead > 1) return arcBlend(keys[n - 1].fr, b.fr, (t - b.m0) / Math.max(1e-3, b.m1 - b.m0), b.lead);
      if (t < b.t0) return blend(keys[n - 1].fr, b.fr, smoother((t - b.m0) / Math.max(1e-3, b.m1 - b.m0)));
    }
    return lastKey.fr;
  };

  const R = G.make(), V = G.make(), D = G.make();
  const put = (i, fr) => {
    R[i] = fr.r;
    V[i] = fr.u;
    D[i] = Math.log(fr.d);
  };
  for (let i = 0; i < N; i++) put(i, base(G.t(i)));

  // After the last beat.
  const tail = play.len - lastKey.t1;
  const follows = tail > 0.8 && go < Infinity && !(play.away || (thrown && !play.caught)) && !still;
  const leaveAt = Math.max(lastKey.t1 + 2 / HZ, Math.min(go - 0.3, play.len - 1.2));
  if (follows) {
    const i0 = Math.floor(G.at(leaveAt));
    const fr = G.make(), fu = G.make(), fd = G.make();
    const min = Math.max(least, wide * 0.55);
    for (let i = 0; i < N; i++) {
      const t = G.t(Math.max(i, i0));
      play.at(sub, t, P);
      const o = frame(followSet(t), { min, seat: -0.1, ax: lerp(lastKey.fr.r, P.x, 0.8) });
      fr[i] = o.r; fu[i] = o.u; fd[i] = o.d;
    }
    const sig = (calm ? 1.1 : 0.5) * G.hz;
    const sr = blur(fr, sig), su = blur(fu, sig), sd = envelope(fd, sig);
    const len = Math.min(C.follow * (calm ? 1.6 : 1), Math.max(0.4, play.len - leaveAt));
    // Come to rest with the tape.
    const stop = Math.min(0.8, (play.len - leaveAt) * 0.5);
    for (let i = i0; i < N; i++) {
      const t = G.t(i);
      let tt = t;
      const left = play.len - t;
      if (left < stop) {
        const k = 1 - left / stop;
        tt = play.len - stop + stop * (k - (k * k * k) / 3);
      }
      const g = G.at(tt);
      const w = smoother((t - leaveAt) / len);
      put(i, blend(lastKey.fr, { r: sampleAt(sr, g), u: sampleAt(su, g), d: sampleAt(sd, g) }, w));
    }
  }

  // ---- Keep what must be seen inside between the beats.
  // Each stretch between rests gets its own correction, zero at both rests.
  const fix = (t0, t1, freeEnd) => {
    const i0 = Math.ceil(G.at(t0) - 1e-6), i1 = Math.floor(G.at(t1) + 1e-6);
    const n = i1 - i0 + 1;
    if (n < 4) return;
    const sets = [];
    for (let i = 0; i < n; i++) sets.push(mustAt(G.t(i0 + i)));
    const sig = Math.min((calm ? 0.8 : 0.35) * G.hz, n / 5);
    const far = sets.map((S) => S.closest());
    // Holds each correction out to either side and lets it fall away gently.
    const fall = (calm ? 0.5 : 0.9) / G.hz; // per sample, in half heights of the view
    const spread = (a, unit) => {
      const o = new Float64Array(n);
      const rad = Math.round(sig * 1.2);
      const step = fall * unit;
      for (let i = 0; i < n; i++) {
        let m = 0;
        for (let j = Math.max(0, i - rad); j <= Math.min(n - 1, i + rad); j++) if (Math.abs(a[j]) > Math.abs(m)) m = a[j];
        o[i] = m;
      }
      const ease = (x, y) => (Math.abs(x) > Math.abs(y) + step ? x - Math.sign(x) * step : y);
      for (let i = 1; i < n; i++) o[i] = ease(o[i - 1], o[i]);
      for (let i = n - 2; i >= 0; i--) o[i] = ease(o[i + 1], o[i]);
      let top = 0;
      for (let i = 0; i < n; i++) top = Math.max(top, Math.abs(o[i]));
      const ramp = Math.max(2, Math.min(n * 0.4, Math.max(Math.min(n * 0.25, 0.5 * G.hz), (1.5 * top) / step)));
      const out = blur(o, sig);
      for (let i = 0; i < n; i++) out[i] *= smooth(i / ramp) * (freeEnd ? 1 : smooth((n - 1 - i) / ramp));
      return out;
    };
    const unit = Math.exp(D[i0]) * tv;
    for (let pass = 0; pass < 5; pass++) {
      const dr = new Float64Array(n), du = new Float64Array(n), dd = new Float64Array(n);
      let any = false;
      for (let i = 0; i < n; i++) {
        const g = i0 + i;
        const fr = { r: R[g], u: V[g], d: Math.exp(D[g]) };
        const c = camOf(fr);
        // Back off along the middle ray until the set fits, then slide in.
        const f = Math.min(c.f, far[i] - 1);
        const back = c.f - f;
        const r0 = c.r - cR * back, u0 = c.u - cU * back;
        sets[i].box(f, box);
        const r = box.rLo > box.rHi ? r0 : clamp(r0, box.rLo, box.rHi);
        const u = box.uLo > box.uHi ? u0 : clamp(u0, box.uLo, box.uHi);
        const o = frOf(r, u, f);
        dr[i] = o.r - fr.r; du[i] = o.u - fr.u; dd[i] = Math.log(o.d / fr.d);
        if (Math.abs(dr[i]) + Math.abs(du[i]) + Math.abs(dd[i]) * 20 > 0.05) any = true;
      }
      if (!any) break;
      const a = spread(dr, unit), b = spread(du, unit / sp), c = spread(dd, tv * 2);
      for (let i = 0; i < n; i++) {
        R[i0 + i] += a[i]; V[i0 + i] += b[i]; D[i0 + i] += c[i];
      }
    }
  };
  if (!still) {
    for (let n = 1; n < keys.length; n++) fix(keys[n - 1].t1 + 2 / HZ, keys[n].t0 - 2 / HZ, false);
    if (tail > 0.3) fix(lastKey.t1 + 2 / HZ, play.len, true);
  }

  // ---- Into the world.
  const X = G.make(), Y = G.make(), Z = G.make(), L = G.make(), fx = G.make(), fy = G.make();
  let over = 0, depthAt = 40;
  for (let i = 0; i < N; i++) {
    const c = camOf({ r: R[i], u: V[i], d: Math.exp(D[i]) });
    let y = c.u * sp + c.f * cp;
    let z = c.u * cp - c.f * sp;
    let lens = tv;
    const depth = Math.max(10, z / sp);
    fx[i] = c.r + cR * depth;
    fy[i] = y + (cp + cU * sp) * depth;
    const o = Math.max((C.back - y) / cp, (z - C.top) / sp);
    if (o > over) {
      over = o;
      depthAt = depth;
    }
    if (o > 0) {
      const s = Math.min(depth * 0.5, o);
      y += s * cp;
      z -= s * sp;
      lens = (tv * depth) / (depth - s);
    }
    const fl = floorAt(c.r, y);
    if (z < fl) {
      const s = (fl - z) / sp;
      y -= s * cp;
      z += s * sp;
      lens = (lens * depth) / (depth + s);
    }
    X[i] = c.r; Y[i] = y; Z[i] = z; L[i] = Math.log(lens);
  }
  return {
    over,
    depth: depthAt,
    at(t, out = {}) {
      const g = G.at(t);
      out.x = sampleAt(X, g);
      out.y = sampleAt(Y, g);
      out.z = sampleAt(Z, g);
      out.yaw = DOWNFIELD;
      out.pitch = -pitch;
      out.roll = 0;
      out.fov = fovOf(Math.exp(sampleAt(L, g)));
      out.fx = sampleAt(fx, g);
      out.fy = sampleAt(fy, g);
      return out;
    },
  };
}
