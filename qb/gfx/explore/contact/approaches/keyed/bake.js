// Bakes hand-authored paired keyframes into a clip table. Runs offline
// from build.mjs and is never loaded for playback.
//
// Clip space: yards, x forward along the carrier's or blocker's heading
// at contact, y to his left, z up. Angles in degrees.
//
// An actor:
//   pos    [[t, x, y, z]]               pelvis (with rel: x, y from the
//                                       first man's pelvis)
//   rot    [[t, yaw, tilt, spin]]       tip forward by `tilt` toward `yaw`,
//                                       then turn about the spine by `spin`
//                                       (upright facing = yaw + spin)
//   chest  [[t, twist, bend, lean]]     relative to the hips: turn left,
//                                       fold forward, lean left
//   head   [[t, twist, nod, lean]]      relative to the chest
//   face   [[t, deg]]                   heading of the ground frame
//   hands, feet  [left track, right track]
// Limb keys: [t, space, a, b, c, { ... }]. In body frames a, b, c are
// forward, outward (toward that limb's side) and up.
//   W  clip world x, y, z          G  ground frame under the pelvis
//   H  hip frame from the pelvis   C  chest frame from spine_03
//   S  on the partner's trunk: height up the spine from the pelvis,
//      azimuth (0 front, 90 his left), gap off the surface
//   F  on the partner's trunk facing this limb's root: height, turn
//      (0 straight at the root, + toward this limb's outer side), gap
//   N  beside the ball, in the chest frame
//   L1 L2 A1 A2  on the partner's left/right thigh or upper arm:
//      fraction along it, then forward and left offsets in his frame
//   K1 K2  on the partner's left/right leg, on the side facing this
//      man: fraction hip (0) to knee (1) to ankle (2), turn in degrees
//      (0 straight at the chest, + toward this limb's outer side), gap
//   B  the ball in the carrier's chest frame (opts.ax its long axis)
import { add, sub, mul, madd, dot, cross, len, norm, mix, clamp, lerp, sat, smooth, qm, qi, qa, qrot, qn, slerp, qbetween, qbasis, reject, dist, wrap } from "../../math.js";
import { Pose, B, BONES, NB, SIDES, BUILDS, upright, fwdOf, leftOf, upOf, handFrame, finish, solveLimb } from "../../rig.js";
import { setTrunk, setLeg, ANKLE } from "../../poser.js";
import { SHAPES, capsules, overlap } from "../../body.js";
import { track, tangent, hermite, ease } from "./track.js";
import { makeClip, mirrorClip, STRIDE, HEAD } from "./clip.js";

export const D2R = Math.PI / 180;
const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];

// Hand-to-ball transforms taken from the game's own carry and hold clips.
export const SOCKETS = {
  carry: [0.02626, -0.10859, 0.06971, ...qn([-0.3736, -0.1454, 0.8364, -0.3738])],
  hold: [0.01779, -0.10168, 0.06994, ...qn([-0.1639, -0.1109, 0.8847, -0.4221])],
};

const bodyRot = (yaw, tilt, spin) => qm(qm(upright(yaw * D2R), qa(X, tilt * D2R)), qa(Y, spin * D2R));
const relRot = (tw, bend, lean) => qm(qm(qa(Y, tw * D2R), qa(X, bend * D2R)), qa(Z, -lean * D2R));
const gl = (f, l, u) => [l, u, f];

// ---- trunk surface, in rest space around (0, 1.13 + h, 0.02)
const SURF = {};
function surface(build) {
  if (SURF[build]) return SURF[build];
  const rest = BONES.map(() => null);
  BONES.forEach((b, i) => (rest[i] = b.parent < 0 ? b.at : add(rest[b.parent], b.at)));
  const caps = SHAPES[build].filter((c) => c.group === "core").map((c) => ({ a: add(rest[c.bone], c.a), b: add(rest[c.bone], c.b), r: c.r }));
  const NH = 31, NA = 72, tab = new Float32Array(NH * NA);
  const gap = (p) => { let g = 9; for (const c of caps) g = Math.min(g, -overlap({ a: p, b: p, r: 0 }, c).depth); return g; };
  for (let i = 0; i < NH; i++) for (let j = 0; j < NA; j++) {
    const h = -0.1 + i * 0.025, az = (j / NA) * Math.PI * 2, d = [Math.sin(az), 0, Math.cos(az)];
    let r = 0.6;
    const at = (r) => [d[0] * r, 1.13 + h, 0.02 + d[2] * r];
    for (let it = 0; it < 40 && r > 0; it++) { const g = gap(at(r)); if (g < 0.002) break; r -= Math.max(g, 0.004); }
    tab[i * NA + j] = Math.max(r, 0.08);
  }
  return (SURF[build] = (h, az) => {
    const x = clamp((h + 0.1) / 0.025, 0, NH - 1.001), y = ((((az / (Math.PI * 2)) % 1) + 1) % 1) * NA;
    const i = Math.floor(x), j = Math.floor(y) % NA, j2 = (j + 1) % NA, fx = x - i, fy = y - Math.floor(y);
    return lerp(lerp(tab[i * NA + j], tab[i * NA + j2], fy), lerp(tab[(i + 1) * NA + j], tab[(i + 1) * NA + j2], fy), fx);
  });
}
// Frame on the spine at height h.
function spineAt(P, h) {
  // Follow the posed spine: blend hips into chest.
  const w = sat((h + 0.02) / 0.3);
  const lo = P.at(1, [0, h - 0.005, 0.02]), hi = P.at(4, [0, h - 0.253, 0.056]);
  return { o: mix(lo, hi, w), q: slerp(P.q[1], P.q[4], w) };
}

function parseLimb(keys) {
  return keys.map(([t, s, a, b, c, o = {}]) => ({ t, s, v: [a, b, c], o }));
}

function limbTrack(keys, period) {
  let K = parseLimb(keys);
  if (period > 0 && K.length > 1) {
    if (K[K.length - 1].t >= period - 1e-6) K = K.slice(0, -1);
    const n = K.length, sh = (k, d) => ({ ...k, t: k.t + d });
    K = [sh(K[n - 2] || K[n - 1], -period), sh(K[n - 1], -period), ...K, sh(K[0], period), sh(K[1] || K[0], period)];
  }
  return K;
}
const same = (p, q) => p.s === q.s && p.v[0] === q.v[0] && p.v[1] === q.v[1] && p.v[2] === q.v[2];

function seg(K, t) {
  if (K.length === 1 || t <= K[0].t) return { i: 0, j: 0, u: 0, h: 1 };
  if (t >= K[K.length - 1].t) return { i: K.length - 1, j: K.length - 1, u: 0, h: 1 };
  let i = 0;
  while (K[i + 1].t < t) i++;
  const h = K[i + 1].t - K[i].t;
  return { i, j: i + 1, h, u: ease((t - K[i].t) / h, K[i + 1].o.ease) };
}
// Vector through the keys, each evaluated now by `get`.
function along(K, g, get) {
  const a = K[g.i], b = K[g.j], va = get(a);
  if (g.i === g.j || same(a, b)) return va;
  const vb = get(b), p = K[g.i - 1], n = K[g.j + 1];
  const vp = p && !same(p, a) ? get(p) : null, vn = n && !same(n, b) ? get(n) : null;
  const out = [0, 0, 0];
  for (let d = 0; d < 3; d++) {
    // Passing into a sliding hold keeps some speed.
    const sl = (vb[d] - va[d]) / g.h;
    const m1 = g.through && g.through[0] ? sl : vp ? tangent(p.t, vp[d], a.t, va[d], b.t, vb[d], true, true) * (a.o.k ?? 1) : 0;
    const m2 = g.through && g.through[1] ? sl : vn ? tangent(a.t, va[d], b.t, vb[d], n.t, vn[d], true, true) * (b.o.k ?? 1) : 0;
    out[d] = hermite(va[d], m1, vb[d], m2, g.h, g.u);
  }
  return out;
}
function scalar(K, g, f) {
  const a = f(K[g.i]);
  if (g.i === g.j) return a;
  const b = f(K[g.j]), p = K[g.i - 1], n = K[g.j + 1], A = K[g.i].t, Bt = K[g.j].t;
  return hermite(a, p ? tangent(p.t, f(p), A, a, Bt, b, true, true) : 0, b, n ? tangent(A, a, Bt, b, n.t, f(n), true, true) : 0, g.h, g.u);
}
function vector(K, g, f) {
  const a = f(K[g.i]);
  if (g.i === g.j) return a;
  const b = f(K[g.j]), p = K[g.i - 1], n = K[g.j + 1], A = K[g.i].t, Bt = K[g.j].t, vp = p && f(p), vn = n && f(n);
  const v = [0, 1, 2].map((d) => hermite(a[d], p ? tangent(p.t, vp[d], A, a[d], Bt, b[d], true, true) : 0, b[d], n ? tangent(A, a[d], Bt, b[d], n.t, vn[d], true, true) : 0, g.h, g.u));
  return v;
}
// Slides around a surface when both keys sit on it.
function target(K, g, get) {
  const a = K[g.i], b = K[g.j];
  if (g.i !== g.j && a.s === b.s && (a.s === "S" || a.s === "F" || a.s.length === 2)) {
    const nb = (k, d) => (k && k.s === a.s ? k.v[d] : null);
    const p = K[g.i - 1], n = K[g.j + 1];
    const v = [0, 1, 2].map((d) => {
      const vp = nb(p, d), vn = nb(n, d);
      const sl = (b.v[d] - a.v[d]) / g.h;
      return hermite(a.v[d], vp === null ? (p ? sl : 0) : tangent(p.t, vp, a.t, a.v[d], b.t, b.v[d], true, true), b.v[d], vn === null ? (n ? sl : 0) : tangent(a.t, a.v[d], b.t, b.v[d], n.t, vn, true, true), g.h, g.u);
    });
    get(a);
    return get({ s: a.s, v, o: a.o, sgn: a.sgn });
  }
  const slide = (x, y) => !!x && !!y && x.s === y.s && (x.s === "S" || x.s === "F" || x.s.length === 2) && !same(x, y);
  return along(K, { ...g, through: [slide(K[g.i - 1], a), slide(b, K[g.j + 1])] }, get);
}

function actor(A, def, build) {
  const per = def.loop ? def.dur : 0;
  const tr = (k, d) => track(k || d, per);
  const pos = tr(A.pos), chest = tr(A.chest, [0, 0, 0]), head = tr(A.head, [0, 0, 0]);
  const raw = tr(A.rot), rot = (t) => { const v = raw(t); return bodyRot(v[0], v[1], v[2]); };
  const face = A.face ? tr(A.face) : (t) => { const v = raw(t); return [v[0] + v[2]]; };
  const L = (k) => (typeof k === "function" ? k : limbTrack(k, per));
  return { A, P: new Pose(build), pos, rot, chest, head, face, shrug: tr(A.shrug, [0]), hands: A.hands.map(L), feet: A.feet.map(L) };
}

// Bakes `def` for `builds`. With `mirror`, the clip is authored through the
// mirror so that the carrier keeps the ball in his right hand.
export function bake(def, builds = def.builds, mirror = false) {
  const src = def.make ? { ...def, ...def.make(builds) } : def;
  const S = (BUILDS[builds[0]].scale + BUILDS[builds[1]].scale) / (BUILDS[def.builds[0]].scale + BUILDS[def.builds[1]].scale);
  const fps = def.fps || 30, loop = !!def.loop, n = loop ? Math.round(def.dur * fps) : Math.round(def.dur * fps) + 1;
  const sock = def.ball ? SOCKETS[def.ball] : null;
  const men = [0, 1].map((m) => {
    let A = src.men[m];
    if (mirror && m === 0 && A.ballSide) {
      // In the mirror world the physical right hand is the left one.
      const alt = A.alt || [A.hands[1], A.hands[0]];
      A = { ...A, hands: alt, chest: A.altChest || A.chest, head: A.altHead || A.head };
    }
    const M = actor(A, def, builds[m]); M.P.slot = m; return M;
  });
  const ctx = { def, men, S, sock, ballSide: mirror ? 0 : 1, mirror, frames: [], memo: {} };
  const travel = def.travel ? track(def.travel) : () => [0, 0];
  const clip = makeClip(def.name, n, fps, loop);
  clip.def = def; clip.socket = sock; clip.builds = builds.slice();

  for (let i = 0; i < n; i++) {
    const t = i / fps, tv = travel(t);
    ctx.frames.push({ t, tv: [tv[0] * S, tv[1] * S], fix: [[0, 0, 0], [0, 0, 0]], limb: [0, 1].map(() => [0, 1, 2, 3].map(() => [0, 0, 0])), swing: [[0, 0, 0, 0], [0, 0, 0, 0]] });
  }
  ctx.bind = def.bind ? track(def.bind) : null;
  ctx.order = men[0].hands.some((K) => K.some((k) => k.s[0] === "A")) ? [1, 0] : [0, 1];
  settle(ctx);
  // Fix which way each hold wraps, at the moment it first lands.
  men.forEach((M, m) => M.hands.forEach((K, i) => {
    const k = K.find((q) => q.s === "F" && q.t >= 0);
    if (k) { trunks(ctx, ctx.frames[Math.min(n - 1, Math.round(k.t * fps))], k.t); keyAt(ctx, m, i, k); }
    const kg = K.find((q) => q.s[0] === "K");
    if (kg) {
      const F = ctx.frames[Math.min(n - 1, Math.round(kg.t * fps))];
      trunks(ctx, F, kg.t); F.L = [[], []]; legs(ctx, F, kg.t, 1 - m); keyAt(ctx, m, i, kg);
    }
  }));
  if (def.fit !== false) fit(ctx);
  TRACK = null;
  if (def.soften !== false) {
    TRACK = { rec: [], mem: {} };
    ctx.frames.forEach((F) => poseFrame(ctx, F));
    const r = Math.max(1, Math.round(fps * 0.08));
    let play = TRACK.rec.map((v) => blur(v, r, loop, false).map((x) => norm(x)));
    // Lift back out whatever the smoothing let under the turf.
    for (let pass = 0; pass < 2; pass++) {
      TRACK = { rec: [], mem: {}, prior: play, i: 0 };
      ctx.frames.forEach((F, i) => { TRACK.i = i; poseFrame(ctx, F); });
      play = TRACK.rec.map((v) => blur(v, 1, loop, false).map((x) => norm(x)));
    }
    TRACK = { play, i: 0 };
    WRIST = { rec: [] };
    ctx.frames.forEach((F, i) => { TRACK.i = i; poseFrame(ctx, F); });
    WRIST = { play: smoothWrists(WRIST.rec, r, loop), i: 0 };
  }
  for (let i = 0; i < n; i++) {
    const F = ctx.frames[i];
    if (TRACK) TRACK.i = WRIST.i = i;
    poseFrame(ctx, F);
    clip.travel[i * 2] = F.tv[0]; clip.travel[i * 2 + 1] = F.tv[1];
    men.forEach((M, m) => store(clip.man[m], i * STRIDE, M.P, F.tv));
  }
  TRACK = WRIST = null;
  if (def.soften !== false || loop) soften(clip, loop);
  // Keep facing continuous across half a turn.
  for (const D of clip.man) for (let o = STRIDE + 3; o < D.length; o += STRIDE) D[o] = D[o - STRIDE] + wrap(D[o] - D[o - STRIDE]);
  clip.start = startOf(clip);
  if (!mirror) return clip;
  const out = mirrorClip(clip);
  out.start = startOf(out); out.mirrored = true;
  return out;
}
function startOf(c) { return c.man.map((D) => ({ x: D[0] + c.travel[0], y: D[1] + c.travel[1], yaw: D[3] })); }

const INV0 = qi(upright(0));
function store(D, o, P, tv) {
  D[o] = P.p[1][0] - tv[0]; D[o + 1] = P.p[1][1] - tv[1]; D[o + 2] = P.p[1][2]; D[o + 3] = P.yaw;
  D[o + 4] = P.curl[0]; D[o + 5] = P.curl[1]; D[o + 6] = +P.planted[0]; D[o + 7] = +P.planted[1];
  D[o + HEAD + 3] = 1;
  for (let b = 1; b < NB; b++) D.set(b === 1 ? qm(INV0, P.q[1]) : qm(qi(P.q[BONES[b].parent]), P.q[b]), o + HEAD + b * 4);
}

function trunks(ctx, F, t) {
  for (let m = 0; m < 2; m++) {
    const M = ctx.men[m], p = M.pos(t), hip = M.rot(t), c = M.chest(t), h = M.head(t);
    const chest = qm(hip, relRot(c[0], c[1], c[2]));
    M.face0 = M.face(t)[0] * D2R;
    const base = m === 1 && M.A.rel ? [ctx.men[0].fig.pos[0] - F.fix[0][0], ctx.men[0].fig.pos[1] - F.fix[0][1], 0] : [0, 0, 0];
    M.fig = { pos: add(add(base, [p[0] * ctx.S, p[1] * ctx.S, p[2] * (M.P.k / BUILDS[ctx.def.builds[m]].scale)]), F.fix[m]), hip, chest, head: qm(chest, relRot(h[0], h[1], h[2])), yaw: M.face0, shrug: M.shrug(t)[0] };
    setTrunk(M.P, M.fig);
  }
}
const ATTACHED = new Set(["S", "F", "L1", "L2", "K1", "K2", "A1", "A2"]);

// World point and outward normal of one key for limb `side` of man m.
function keyAt(ctx, m, side, k) {
  const M = ctx.men[m], O = ctx.men[1 - m], P = M.P, Q2 = O.P, sg = SIDES[side].sg, [a, b, c] = k.v;
  switch (k.s) {
    case "W": return { p: [a * ctx.S, b * ctx.S, c * (P.k / BUILDS[ctx.def.builds[m]].scale)] };
    case "G": {
      const co = Math.cos(M.face0), si = Math.sin(M.face0), f = a * P.k, l = b * sg * P.k;
      return { p: [P.p[1][0] + co * f - si * l, P.p[1][1] + si * f + co * l, c * P.k] };
    }
    case "N": {
      const K = M.hands[ctx.ballSide];
      return { p: add(along(K, seg(K, ctx.t), (q) => keyAt(ctx, m, ctx.ballSide, q).p), qrot(P.q[4], mul(gl(a, b * sg, c), P.k))) };
    }
    case "H": return { p: P.at(1, gl(a, b * sg, c)) };
    case "C": case "B": return { p: P.at(4, gl(a, b * sg, c)) };
    case "S": case "F": {
      const fr = spineAt(Q2, a);
      let az = b * D2R;
      if (k.s === "F") {
        // Measure from the side of the trunk that faces this man.
        const d = qrot(qi(fr.q), sub(chestMid(P), fr.o));
        const l = qrot(qi(fr.q), mul(leftOf(P.q[4]), sg));
        const base = Math.atan2(d[0], d[2]);
        // Which way round the trunk leads toward this limb's outer side.
        const tang = [Math.cos(base), 0, -Math.sin(base)];
        // Decided once per run of keys so a hold never flips sides.
        const id = m * 2 + side;
        if (k.sgn === undefined) k.sgn = ctx.memo[id] ?? (ctx.memo[id] = dot(tang, l) < 0 ? -1 : 1);
        az = base + k.sgn * b * D2R;
      }
      const nrm = qrot(fr.q, [Math.sin(az), 0, Math.cos(az)]);
      return { p: madd(fr.o, nrm, (surface(Q2.build)(a, az) + c) * Q2.k), n: nrm, up: upOf(fr.q) };
    }
    case "K1": case "K2": {
      const L = SIDES[k.s[1] === "1" ? 0 : 1].leg, low = clamp((a - 0.8) / 0.4, 0, 1);
      const top = sub(Q2.p[L.b], Q2.p[L.a]), bot = sub(Q2.p[L.c], Q2.p[L.b]);
      const on = a <= 1 ? madd(Q2.p[L.a], top, a) : madd(Q2.p[L.b], bot, a - 1);
      const ax = norm(mix(norm(top), norm(bot), low));
      const to = norm(reject(sub(chestMid(P), on), ax), norm(reject(Z, ax), fwdOf(Q2.q[1])));
      // Which way round the leg leads outward, fixed per clip like F.
      const tang = cross(ax, to), id = `k${m * 2 + side}`;
      if (k.sgn === undefined) k.sgn = ctx.memo[id] ?? (ctx.memo[id] = dot(tang, mul(leftOf(P.q[4]), sg)) < 0 ? -1 : 1);
      const nrm = qrot(qa(ax, k.sgn * b * D2R), to), i = SIDES[k.s[1] === "1" ? 0 : 1].i;
      const r = lerp(SHAPES[Q2.build][8 + i * 6].r, SHAPES[Q2.build][9 + i * 6].r, low) + c;
      return { p: madd(on, nrm, r * Q2.k), n: nrm, up: mul(ax, -1) };
    }
    default: {
      const T = SIDES[k.s[1] === "1" ? 0 : 1], L = k.s[0] === "L" ? T.leg : T.arm, fr = k.s[0] === "L" ? Q2.q[1] : Q2.q[4];
      const on = mix(Q2.p[L.a], Q2.p[L.b], a), dirv = norm(reject(qrot(fr, gl(b, c, 0)), norm(sub(Q2.p[L.b], Q2.p[L.a]))), fwdOf(fr));
      const r = (k.s[0] === "L" ? (Q2.build === "lineman" ? 0.14 : 0.11) : Q2.build === "lineman" ? 0.105 : 0.072) + 0.035;
      return { p: madd(on, dirv, r * Q2.k), n: dirv, up: norm(sub(Q2.p[L.a], Q2.p[L.b])) };
    }
  }
}
const chestMid = (P) => P.at(4, [0, 0.15, 0.05]);

function legs(ctx, F, t, m) {
  const M = ctx.men[m], P = M.P;
  for (const S of SIDES) {
    const K = M.feet[S.i];
    if (typeof K === "function") {
      // A generated gait: exact ankle path for feet that must not slip.
      const st = K(t, P.k), pole = norm(qrot(P.q[1], gl(1, 0.25 * S.sg, 0)));
      F.L[m][S.i] = { at: st.at, pole, planted: true };
      setLeg(P, S, { at: st.at, pole, soft: 0.015, q: qm(upright(M.face0 + st.turn * S.sg), qa(X, st.pitch)), pitch: st.pitch, flat: true, limit: 1.3 });
      P.planted[S.i] = st.down;
      continue;
    }
    const g = seg(K, t);
    let at = along(K, g, (k) => keyAt(ctx, m, S.i, k).p).slice();
    const lift = K[g.j].o.arc;
    if (lift && g.i !== g.j) at[2] += lift * P.k * (0.5 - 0.5 * Math.cos(2 * Math.PI * g.u));
    at = add(at, F.limb[m][2 + S.i]);
    const pitch = scalar(K, g, (k) => k.o.pitch || 0) * D2R, turn = scalar(K, g, (k) => k.o.turn || 0) * D2R * S.sg;
    const free = scalar(K, g, (k) => k.o.free ?? (k.s === "G" || k.s === "W" ? 0 : 1));
    at[2] = Math.max(at[2], lerp(ANKLE + 0.15 * Math.max(0, Math.sin(pitch)), 0.11, sat(free)) * P.k);
    const kv = vector(K, g, (k) => k.o.p || [1, 0.25, 0]);
    const pole = norm(qrot(P.q[1], gl(kv[0], kv[1] * S.sg, kv[2])));
    const a0 = K[g.i], b0 = K[g.j], planted = a0.s === "W" && (g.i === g.j || same(a0, b0)) && free < 0.5;
    (F.L[m] = F.L[m] || [])[S.i] = { at, pole, planted };
    const sw = F.swing[m][2 + S.i];
    const bendTo = settleMid(P, S.leg, at, sw ? qrot(qa(norm(sub(at, P.p[S.leg.a])), sw), pole) : pole, limbR(P, 3) * 0.9, mul(leftOf(P.q[1]), S.sg));
    solveLimb(P, S.leg, at, bendTo, 0.03);
    const shinQ = P.q[S.leg.b];
    const loose = qm(qm(shinQ, qa(X, pitch + 0.35 * free)), qa(Y, turn));
    const set = qm(upright(M.face0 + turn), qa(X, pitch));
    setLeg(P, S, { at, pole: bendTo, soft: 0.03, q: slerp(set, loose, sat(free)), pitch: pitch * (1 - free), flat: free < 0.5, limit: 1.3 });
    P.planted[S.i] = planted;
  }
}

function arms(ctx, F, t, m) {
  const M = ctx.men[m], P = M.P, ch = P.q[4];
  const local = (S, v) => qrot(ch, gl(v[0], v[1] * S.sg, v[2]));
  const H = SIDES.map((S) => {
    const K = M.hands[S.i], g = seg(K, t);
    const cache = new Map();
    const ev = (k) => cache.get(k) || (cache.set(k, keyAt(ctx, m, S.i, k)), cache.get(k));
    let at = target(K, g, (k) => ev(k).p);
    const sw = K[g.j].o.via;
    if (sw && g.i !== g.j) at = madd(at, local(S, sw), P.k * (0.5 - 0.5 * Math.cos(2 * Math.PI * g.u)));
    at = add(at, F.limb[m][S.i]);
    const hold = scalar(K, g, (k) => (ATTACHED.has(k.s) ? 1 : 0));
    at = [at[0], at[1], floorSoft(at[2], (K[g.i].s === "B" ? 0.12 : 0.08) * P.k)];
    const pole = norm(local(S, vector(K, g, (k) => k.o.p || [-0.3, 0.7, -1])));
    const curl = scalar(K, g, (k) => k.o.c ?? (k.s === "B" ? 0.15 : ATTACHED.has(k.s) ? 0.45 : 0.4));
    const root = P.at(S.clav, BONES[S.arm.a].at);
    const A = K[g.i], Bk = K[g.j], u = smooth(g.u), ball = A.s === "B";
    const reach = norm(sub(at, root));
    const off = (k) => (ball ? qrot(ballHand(ctx, S, local, k), mul(sockFor(ctx, S).p, P.k)) : mul(reach, 0.08 * P.k));
    let wrist = sub(at, g.i === g.j ? off(A) : mix(off(A), off(Bk), u));
    // Never fold the wrist into the shoulder.
    const dv = sub(wrist, root), dl = len(dv), min = 0.2 * P.k;
    if (!ball && dl < min) wrist = madd(root, norm(add(dv, mul(local(S, [1, 0.5, -0.5]), (min - dl) * 2))), min);
    if (wrist[2] < 0.07) wrist = [wrist[0], wrist[1], 0.07];
    const orient = (k, fore) => {
      const e = ev(k);
      if (ball) return ballHand(ctx, S, local, k);
      if (k.o.f) return handFrame(S, local(S, k.o.f), local(S, k.o.n || [0, -1, 0]));
      if (e.n) {
        const want = madd(madd(fore, e.up, k.o.up ?? 0.25), local(S, [0, -0.3, 0]), 1), fl = reject(want, e.n);
        return handFrame(S, norm(madd(fl, fore, 0.2), fore), mul(e.n, -1));
      }
      return handFrame(S, fore, local(S, k.o.n || [0.1, -1, -0.35]));
    };
    return { at: wrist, orient: (fore) => (g.i === g.j ? orient(A, fore) : slerp(orient(A, fore), orient(Bk, fore), u)), pole, curl, hold, ball, limit: ball ? 1.7 : 0.95 };
  });
  M.fig.hands = H; M.fig.reach = M.A.reach ?? 0.4;
  setTrunk(P, M.fig);
  for (const S of SIDES) { poseArm(P, S, H[S.i], F.swing[m][S.i]); P.curl[S.i] = H[S.i].curl; }
  return H;
}
const limbR = (P, i) => SHAPES[P.build][5 + i].r * P.k;
// Holds a height above the turf, rounding off the approach.
// Ankles keep a hard limit so planted feet sit exactly.
function floorSoft(z, lo, e = 0.05) { const d = z - lo; return d >= e ? z : d <= -e ? lo : lo + ((d + e) * (d + e)) / (4 * e); }
// Final pass: each limb's bend direction is recorded over the whole clip,
// smoothed there, and played back.
let TRACK = null;
function settleMid(P, L, at, pole, lo, out) {
  if (TRACK && TRACK.prior) pole = qrot(P.q[BONES[L.a].parent], TRACK.prior[P.slot * 4 + (L === SIDES[0].leg ? 2 : L === SIDES[1].leg ? 3 : L === SIDES[0].arm ? 0 : 1)][TRACK.i]);
  const p = clearMid(P, L, at, pole, lo, out);
  if (!TRACK) return p;
  const par = P.q[BONES[L.a].parent], ax = norm(sub(at, P.p[L.a])), id = P.slot * 4 + (L === SIDES[0].leg ? 2 : L === SIDES[1].leg ? 3 : L === SIDES[0].arm ? 0 : 1);
  if (TRACK.rec) { (TRACK.rec[id] = TRACK.rec[id] || []).push(qrot(qi(par), norm(reject(p, ax), out))); return p; }
  return qrot(par, TRACK.play[id][TRACK.i]);
}
// Bends a knee or elbow around its reach until it clears the turf.
function clearMid(P, L, at, pole, lo, out) {
  solveLimb(P, L, at, pole, 0.03);
  if (P.p[L.b][2] >= lo) return pole;
  const root = P.p[L.a], ax = norm(sub(P.p[L.c], root)), mid = madd(root, ax, dot(sub(P.p[L.b], root), ax));
  const r = sub(P.p[L.b], mid), hr = len(r), up = reject(Z, ax), ul = len(up);
  if (hr < 1e-4 || ul < 0.05) return pole;
  const U = mul(up, 1 / ul), V = cross(ax, U), bn = mul(r, 1 / hr);
  const want = clamp((lo - mid[2]) / (hr * ul), -1, 0.8), cu = dot(bn, U);
  if (cu >= want) return pole;
  let cv = dot(bn, V) + 0.4 * dot(out, V);
  if (TRACK && TRACK.rec) { const prev = TRACK.mem[L.a + P.slot * 32]; if (prev && P.p[L.b][2] < lo - 0.02) cv += 1.2 * dot(qrot(P.q[BONES[L.a].parent], prev), V); }
  const res = madd(mul(U, want), V, (cv >= 0 ? 1 : -1) * Math.sqrt(1 - want * want));
  if (TRACK && TRACK.rec) TRACK.mem[L.a + P.slot * 32] = qrot(qi(P.q[BONES[L.a].parent]), res);
  return res;
}
function poseArm(P, S, h, sw) {
  const pole = settleMid(P, S.arm, h.at, sw ? qrot(qa(norm(sub(h.at, P.p[S.arm.a])), sw), h.pole) : h.pole, limbR(P, 0) * 0.8, mul(leftOf(P.q[4]), S.sg));
  solveLimb(P, S.arm, h.at, pole, 0.04);
  const fore = norm(sub(P.p[S.hand], P.p[S.arm.b]));
  let q = h.orient(fore);
  const fd = qrot(q, S.handDir), bend = Math.acos(clamp(dot(fd, fore), -1, 1));
  if (bend > h.limit) q = slerp(q, qm(qbetween(fd, fore), q), 1 - h.limit / bend);
  // Keep the fingertips out of the turf.
  const tip = P.p[S.hand][2] + qrot(q, S.handDir)[2] * 0.16 * P.k;
  if (tip < 0.035) {
    const f0 = qrot(q, S.handDir), z = clamp((0.035 - P.p[S.hand][2]) / (0.16 * P.k), -1, 0.9), fl = norm([f0[0], f0[1], 0], norm([fore[0], fore[1], 0], X)), k = Math.sqrt(1 - z * z);
    q = qm(qbetween(f0, [fl[0] * k, fl[1] * k, z]), q);
  }
  const L = S.arm.L;
  let rel = qm(qi(P.q[S.arm.b]), q);
  if (rel[3] < 0) rel = rel.map((x) => -x);
  let tw = 2 * Math.atan2(dot(rel, L), rel[3]);
  const id = P.slot * 2 + S.i;
  if (WRIST && WRIST.play) { rel = WRIST.play[id].q[WRIST.i]; tw = WRIST.play[id].tw[WRIST.i]; }
  else {
    // Keep the wrist inside a comfortable twist.
    const lim = h.ball ? 2.4 : 1.8, keepT = tw * lerp(1, 0.4, smooth((Math.abs(tw) - 2.3) / 0.84)), ct = h.ball ? tw : lim * Math.tanh(keepT / lim);
    if (ct !== tw) rel = qm(qa(L, ct - tw), rel);
    tw = ct;
    if (WRIST) { const R = (WRIST.rec[id] = WRIST.rec[id] || { q: [], tw: [] }); R.q.push(rel); R.tw.push([tw]); }
    tw = [tw];
  }
  q = qm(P.q[S.arm.b], rel);
  P.q[S.hand] = q;
  // Share wrist twist with the forearm.
  P.q[S.arm.b] = qm(P.q[S.arm.b], qa(L, tw[0] * 0.5));
}
let WRIST = null;
function smoothWrists(rec, r, loop) {
  return rec.map(({ q, tw }) => {
    const ref = q[Math.floor(q.length / 2)], sg = q.map((v) => (v[0] * ref[0] + v[1] * ref[1] + v[2] * ref[2] + v[3] * ref[3] < 0 ? v.map((x) => -x) : v));
    return { q: blur(sg, r, loop, false).map(qn), tw: blur(tw, r, loop, false) };
  });
}

function sockFor(ctx, S) {
  const s = ctx.sock || SOCKETS.carry;
  return S.i === 1 ? { p: s.slice(0, 3), q: s.slice(3) } : { p: [-s[0], s[1], s[2]], q: [s[3], -s[4], -s[5], s[6]] };
}
// Hand rotation that seats the ball along k.o.ax, its lace side toward k.o.lace.
function ballHand(ctx, S, local, k) {
  const hold = ctx.def.ball === "hold";
  const z = norm(local(S, k.o.ax || (hold ? [0.3, -0.05, 0.95] : [0.74, -0.45, 0.5])));
  const y = norm(reject(local(S, k.o.lace || (hold ? [0.46, -0.87, -0.19] : [-0.67, -0.52, 0.54])), z), [0, 0, 1]);
  return qm(qbasis(cross(y, z), y, z), qi(sockFor(ctx, S).q));
}

function poseFrame(ctx, F) {
  const t = (ctx.t = F.t);
  trunks(ctx, F, t);
  F.L = [[], []];
  legs(ctx, F, t, 0); legs(ctx, F, t, 1);
  F.H = [];
  for (const m of ctx.order) F.H[m] = arms(ctx, F, t, m);
  for (const M of ctx.men) finish(M.P);
}

// ---- Fitting. Clears the authored motion of the worst intersections:
// measures corrections on every frame, smooths them over time, and bakes
// them in. The result is still plain clip data.
const hard = (c) => c.group === "core" || c.group === "head";
function floorOf(caps, keep) { let d = 0; for (const c of caps) if (!c.name.startsWith("foot") && keep(c)) d = Math.max(d, c.r * 0.92 - Math.min(c.a[2], c.b[2])); return d; }

function blur(vals, r, loop, keepMag) {
  const n = vals.length, at = (i) => (loop ? vals[((i % n) + n) % n] : vals[clamp(i, 0, n - 1)]);
  let src = vals;
  if (keepMag) {
    src = vals.map((v, i) => v.map((_, d) => { let best = 0; for (let j = -r; j <= r; j++) { const w = at(i + j)[d]; if (Math.abs(w) > Math.abs(best)) best = w; } return best; }));
  }
  let cur = src;
  for (let pass = 0; pass < 2; pass++) {
    const g = (i) => (loop ? cur[((i % n) + n) % n] : cur[clamp(i, 0, n - 1)]);
    cur = cur.map((v, i) => v.map((_, d) => { let s = 0; for (let j = -r; j <= r; j++) s += g(i + j)[d]; return s / (2 * r + 1); }));
  }
  return cur;
}

function coreCaps(P, d) { return capsules(P).slice(0, 5).map((c) => (d ? { a: add(c.a, d), b: add(c.b, d), r: c.r, name: c.name, group: c.group } : c)); }
function coreGap(A, Bc) {
  let best = { depth: -9, n: X };
  for (const x of A) for (const y of Bc) { const v = overlap(x, y); if (v.depth > best.depth) best = v; }
  return best;
}
const shiftCaps = (caps, d) => caps.map((c) => ({ ...c, a: add(c.a, d), b: add(c.b, d) }));

// Keeps both trunks off the floor and, where `bind` asks for it, seats
// the second man against the first along the line between their chests.
function settle(ctx) {
  const { def, men, frames } = ctx, loop = !!def.loop, r = Math.max(1, Math.round((def.fps || 30) * 0.06));
  const tol = (def.fit && def.fit.tol) ?? 0.015, give = (def.fit && def.fit.give) ?? 0.3;
  for (let round = 0; round < 3; round++) {
  const raw = frames.map((F) => {
    trunks(ctx, F, F.t);
    const c0 = coreCaps(men[0].P), c1 = coreCaps(men[1].P);
    let f0 = [0, 0, floorOf(c0, hard)], f1 = [0, 0, floorOf(c1, hard)];
    const gap = coreGap(shiftCaps(c0, f0), shiftCaps(c1, f1));
    const w = ctx.bind ? ctx.bind(F.t) : [0, 0];
    const up = smooth((Math.min(men[0].P.p[1][2], men[1].P.p[1][2]) - 0.35) / 0.35);
    if (w[0] > 0 || gap.depth > tol) {
      let dirv = sub(add(chestMid(men[1].P), f1), add(chestMid(men[0].P), f0));
      dirv = norm([dirv[0], dirv[1], dirv[2] * lerp(1, 0.25, up)], X);
      const A = shiftCaps(c0, f0), Bc = shiftCaps(c1, f1);
      const depth = (x) => coreGap(A, shiftCaps(Bc, mul(dirv, x))).depth;
      const want = tol - (w[1] || 0);
      // Search outward/inward for the seating distance.
      let x = 0;
      const inside = depth(0) > want;
      if (inside || (round === 0 && w[0] > 0)) {
        let lo = inside ? 0 : -0.6, hi = inside ? 0.9 : 0;
        if (depth(lo) > want) { for (let it = 0; it < 9; it++) { const mid = (lo + hi) / 2; if (depth(mid) > want) lo = mid; else hi = mid; } x = hi; }
      }
      x *= x > 0 ? 1 : sat(w[0]);
      f1 = madd(f1, dirv, x * (1 - give)); f0 = madd(f0, dirv, -x * give);
      f0[2] += floorOf(shiftCaps(c0, f0), hard); f1[2] += floorOf(shiftCaps(c1, f1), hard);
    }
    return [f0, f1];
  });
  for (let m = 0; m < 2; m++) blur(raw.map((f) => f[m]), r, loop, round > 0).forEach((v, i) => (frames[i].fix[m] = add(frames[i].fix[m], v)));
  }
}

const limbCaps = (P, S, leg) => {
  const sh = SHAPES[P.build], i = 5 + S.i * 6, k = P.k;
  if (leg) return [{ a: mix(P.p[S.leg.a], P.p[S.leg.b], 0.2), b: P.p[S.leg.b], r: sh[i + 3].r * k }, { a: P.p[S.leg.b], b: P.p[S.leg.c], r: sh[i + 4].r * k }];
  return [{ a: mix(P.p[S.arm.a], P.p[S.arm.b], 0.3), b: P.p[S.arm.b], r: sh[i].r * k }, { a: P.p[S.arm.b], b: mix(P.p[S.arm.b], P.p[S.arm.c], 0.92), r: sh[i + 1].r * k }];
};

function fit(ctx) {
  const { def, men, frames } = ctx, o = def.fit || {}, loop = !!def.loop, r = Math.max(1, Math.round((def.fps || 30) * 0.07));
  if (o.limbs === false) return;
  const ltol = o.ltol ?? 0.02, prevSw = [[0, 0, 0, 0], [0, 0, 0, 0]];
  for (let round = 0; round < 3; round++) {
    const pushL = frames.map(() => [0, 1].map(() => [0, 1, 2, 3].map(() => [0, 0, 0])));
    const swing = frames.map(() => [[0, 0, 0, 0], [0, 0, 0, 0]]);
    for (const s of prevSw) s.fill(0);
    frames.forEach((F, i) => {
      poseFrame(ctx, F);
      const caps = men.map((M) => capsules(M.P));
      for (const m of ctx.order) for (let l = 3; l >= 0; l--) {
        const P = men[m].P, leg = l >= 2, S = SIDES[l & 1], L = leg ? S.leg : S.arm, h = leg ? F.L[m][S.i] : F.H[m][S.i];
        if (leg && (h.planted || o.legs === false)) continue;
        // The second man's limbs also yield to the limbs already fitted.
        const done = m !== ctx.order[0];
        const others = caps[1 - m].filter((c) => c.group !== "hand" && (c.group !== "arm" || (!leg && done)) && dist(mix(c.a, c.b, 0.5), P.p[L.b]) < (leg ? 1.3 : 1.0));
        const share = (c) => (c.group === "leg" && leg ? 0.6 : c.group === "arm" ? 0.7 : 1);
        const soft = leg ? 0.03 : 0.04, root = P.p[L.a], base = F.swing[m][l];
        let end = h.at.slice();
        const measure = (ang) => {
          const ax = norm(sub(end, root));
          solveLimb(P, L, end, clearMid(P, L, end, ang ? qrot(qa(ax, ang), h.pole) : h.pole, limbR(P, leg ? 3 : 0) * (leg ? 0.9 : 0.75), mul(leftOf(P.q[leg ? 1 : 4]), S.sg)), soft);
          let cost = 0, push = [0, 0, 0];
          limbCaps(P, S, leg).forEach((me, j) => {
            for (const c of others) {
              if (Math.abs(c.a[0] - me.b[0]) > 1.1 || Math.abs(c.a[1] - me.b[1]) > 1.1 || Math.abs(c.a[2] - me.b[2]) > 1.1) continue;
              const v = overlap(me, c), d = v.depth - ltol;
              if (d <= 0) continue;
              cost += d * d * 500 * share(c);
              const gain = j ? 0.5 + 0.6 * v.s : 0.8 + v.s;
              push = madd(push, v.n, d * share(c) * gain * 0.7);
            }
            const fl = me.r * 0.85 - Math.min(me.a[2], me.b[2]);
            if (fl > 0) { cost += fl * fl * 800; push[2] += fl * (j ? 0.8 : 1.5); }
          });
          const tot = base + ang, cont = ang - prevSw[m][l];
          return { cost: cost + (leg ? 0.5 : 0.15) * tot * tot + 0.5 * cont * cont, push };
        };
        let best = 0, bm = measure(0);
        if (bm.cost > 0.03 || prevSw[m][l]) {
          const span = leg ? 0.8 : 1.5;
          for (let j = -5; j <= 5; j++) {
            const ang = (j / 5) * span * (round ? 0.4 : 1);
            if (!j || Math.abs(base + ang) > span + 0.01) continue;
            const q = measure(ang);
            if (q.cost < bm.cost - 1e-3) { bm = q; best = ang; }
          }
        }
        prevSw[m][l] = best; swing[i][m][l] = best;
        {
          let acc = [0, 0, 0];
          const cap = leg ? 0.22 : h.ball ? 0.07 : h.hold > 0.5 ? 0.08 : 0.16;
          for (let it = 0; it < 3; it++) {
            acc = add(acc, (it ? measure(best) : bm).push);
            if (len(acc) > cap) acc = mul(acc, cap / len(acc));
            end = add(h.at, acc);
            if (len(acc) < 0.005) break;
          }
          pushL[i][m][l] = acc;
        }
        measure(best);
      }
    });
    for (let m = 0; m < 2; m++) {
      for (let l = 0; l < 4; l++) blur(pushL.map((p) => p[m][l]), r, loop, round < 2).forEach((v, i) => (frames[i].limb[m][l] = add(frames[i].limb[m][l], v)));
      blur(swing.map((s) => s[m]), r + 1, loop, round === 0).forEach((v, i) => { frames[i].swing[m] = frames[i].swing[m].map((x, l) => x + v[l]); });
    }
  }
}

// Takes the edge off single-frame kinks left by the fitting.
function soften(c, armsOnly) {
  const arm = new Set(SIDES.flatMap((S) => [S.clav, S.pad, S.arm.a, S.arm.b, S.hand].map((b) => HEAD + b * 4)));
  for (const D of c.man) {
    const src = D.slice(), n = c.n, idx = (i) => (c.loop ? (i + n) % n : clamp(i, 0, n - 1)) * STRIDE;
    for (let i = 0; i < n; i++) {
      if (!c.loop && (i === 0 || i === n - 1)) continue;
      const o = i * STRIDE, a = idx(i - 1), b = idx(i + 1);
      if (!armsOnly) for (let k = 0; k < 3; k++) D[o + k] = 0.2 * src[a + k] + 0.6 * src[o + k] + 0.2 * src[b + k];
      for (let k = HEAD + 4; k < STRIDE; k += 4) {
        if (armsOnly && !arm.has(k)) continue;
        const sg = (j) => (src[j] * src[o + k] + src[j + 1] * src[o + k + 1] + src[j + 2] * src[o + k + 2] + src[j + 3] * src[o + k + 3] < 0 ? -0.22 : 0.22);
        const sa = sg(a + k), sb = sg(b + k);
        D.set(qn([0, 1, 2, 3].map((d) => sa * src[a + k + d] + 0.56 * src[o + k + d] + sb * src[b + k + d])), o + k);
      }
    }
  }
}
