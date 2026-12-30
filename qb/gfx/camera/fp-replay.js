// First Person's broadcast replay angle. fp/js/camera/replay.js finds
// `world.fpReplay(s, frames, { calm })` on the new renderer's world and
// drives what it returns:
//
//   work(ms, shape)   builds the edit a few milliseconds at a time
//   ready, failed
//   shotAt(t)         the name of the shot at tape second t
//   at(t, shape, dt, cut, out)   the camera there, as { x, y, z, yaw,
//                     pitch, roll, fov, fx, fy, cut, shot, hideNearPost, lens }
//   hide(t, set)      men left out of the shot
//   tail              seconds the last shot runs on past the tape's end,
//                     for which `t` may go that far past it (fp-after.js)
//   after()           what to draw then: a fresh object each time
//
// t counts from the first frame. `shape` is { aspect, under, over, side,
// calm }: the shares of the picture the interface covers. The director
// (replay.js) chooses the shots once; each is then fitted to the open part
// of the picture, so opening a panel moves the framing and keeps the shots.
import { replayJob, readTape } from "./replay.js";
import { forwardEdit, candidates, lean, CROWD } from "./fp-edit.js";
import { afterOptions, tailFor, endBeat, endLean, endClock, endPoints, afterFrame } from "./fp-after.js";
import { stageFor } from "./venue.js";
import { operate, samples, bodyOf, steadyLens } from "./fp-edit-frame.js";
import { MID_X, BODY, clamp, lerp, smooth, smoother, wrap, tanHalf, fovOf, orient, basis, blur, postBlocks } from "./geom.js";

const HZ = 60, FIT = 15;
export const SHORTEST = 45; // frames of tape
const EASE = 0.55;
const WIDEST = tanHalf(78);
const NEAR_POST = -10;

// The open part of the picture, as fp/js/camera/replay-tape.js reads it.
export function openArea({ under = 0, over = 0, side = 0 } = {}) {
  const bottom = 1 - clamp(under || 0, 0, 0.5);
  return { left: 0, right: 1 - clamp(side || 0, 0, 0.55), top: Math.min(clamp(over || 0, 0, 0.2), bottom - 0.3), bottom };
}
// The shape of frame the director shoots for. It widens tall frames
// itself, so those are shot a little squarer and cropped at the sides.
const shotAspect = (sh) => {
  const a = openArea(sh);
  return clamp((sh.aspect * (a.right - a.left)) / (a.bottom - a.top), 0.95, 2.6);
};

function widen(a, R) {
  const n = a.length, out = new Float64Array(n), r = Math.round(R);
  for (let i = 0; i < n; i++) { let m = a[i]; for (let j = Math.max(0, i - r); j <= Math.min(n - 1, i + r); j++) if (a[j] > m) m = a[j]; out[i] = m; }
  return out;
}
const envelope = (a, sg) => blur(widen(a, sg * 1.6), sg);
const pick = (a, x) => { const i = Math.min(a.length - 2, Math.floor(x)); return a[i] + (a[i + 1] - a[i]) * (x - i); };

// Catmull-Rom through fitted samples, so the aim has no corners between them.
const glide = (a, x) => {
  const n = a.length - 1, i = Math.min(n - 1, Math.floor(x)), k = x - i, p1 = a[i], p2 = a[i + 1];
  const p0 = i > 0 ? a[i - 1] : 2 * p1 - p2, p3 = i + 2 <= n ? a[i + 2] : 2 * p2 - p1;
  return 0.5 * (2 * p1 + (p2 - p0) * k + (2 * p0 - 5 * p1 + 4 * p2 - p3) * k * k + (3 * p1 - p0 - 3 * p2 + p3) * k * k * k);
};

// The director's pose as yaw, pitch (down positive) and half-height.
function read(shot, u, e, out) {
  shot.poseAt(u, e);
  const dx = e.lx - e.x, dy = e.ly - e.y, dz = e.lz - e.z;
  out.x = e.x; out.y = e.y; out.z = e.z;
  out.yaw = Math.atan2(dy, dx); out.pitch = Math.atan2(-dz, Math.hypot(dx, dy));
  out.tv = tanHalf(e.fov);
  return out;
}
// Turns the camera so that what lay at its middle lies at slopes (r, u).
function seat(yaw, pitch, r, u, out) {
  const p = pitch + Math.atan(u), c = Math.max(0.3, Math.cos(pitch));
  out.pitch = p;
  out.yaw = yaw + Math.atan((r * (c * Math.cos(p) + Math.sin(pitch) * Math.sin(p))) / c);
  return out;
}

// A shot that carries the ball is framed afresh for the open part of the
// picture, so the ball stays in it whatever its shape.
function refit(S, tape, A, { grow, L, R, T, B }) {
  const { shot, clock, tail } = S, own = shot.own, C = own.carry;
  const len = clock ? clock(shot.dur) : shot.dur;
  const N = Math.max(2, Math.ceil(len * FIT)), du = len / N;
  const e = {}, k = {};
  const cams = [], ts = [];
  for (let i = 0; i <= N; i++) {
    const u = i * du;
    cams.push(read(shot, u, e, {}));
    ts.push(shot.t0 + (clock ? clock.back(u) : u));
  }
  const past = (t) => smooth((t - C.key) / 0.5);
  const nom = (i) => {
    const x = clamp((i * du) / own.du, 0, own.N), v = pick(own.nom, x);
    // Past the catch, keep whatever room the baked shot was given.
    return lerp(v, Math.max(v, cams[i].tv), past(ts[i])) * grow;
  };
  const F = samples(C, tape, A, ts, (i) => [cams[i].x, cams[i].y, cams[i].z], (i, t) => {
    const p = tape.P(shot.subject, t), list = bodyOf(p, 0.4);
    if (S.last) endPoints(list, shot, tape, A, t, { tail, stopped: !!clock && i === N });
    let aim = [p.x, p.y, 1.15];
    const w = past(t);
    if (w > 0) {
      // And aim where it aimed.
      const m = cams[i], d = Math.max(2, Math.hypot(p.x - m.x, p.y - m.y, m.z - 1.15)), cp = Math.cos(m.pitch);
      aim = [lerp(aim[0], m.x + Math.cos(m.yaw) * cp * d, w), lerp(aim[1], m.y + Math.sin(m.yaw) * cp * d, w), lerp(aim[2], m.z - Math.sin(m.pitch) * d, w)];
    }
    return { man: list, aim };
  }, nom);
  const w = (R - L) / 2, h = (T - B) / 2;
  const o = operate(F, { w: w * 0.95, h: h * 0.94, mw: w * 1.03, mh: h * 1.04 }, { ...own.o, du, widest: WIDEST });
  const mx = (L + R) / 2, my = (T + B) / 2;
  const Y = new Float64Array(N + 1), P = new Float64Array(N + 1), TV = new Float64Array(N + 1);
  for (let i = 0; i <= N; i++) {
    TV[i] = Math.min(WIDEST, Math.exp(o.W[i]));
    seat(o.Y[i], o.P[i], mx * TV[i], my * TV[i], k);
    Y[i] = k.yaw; P[i] = k.pitch;
  }
  const at = (u, out) => {
    if (clock) u = clock(u);
    shot.poseAt(u, e);
    const x = clamp(u / du, 0, N);
    out.x = e.x; out.y = e.y; out.z = e.z;
    out.yaw = glide(Y, x);
    out.pitch = -glide(P, x);
    out.roll = 0;
    out.fov = fovOf(glide(TV, x));
    return out;
  };
  at.held = o.from > shot.t0 + 1e-6 ? o.from : 0;
  return at;
}

// How far to tilt up at each sample so the subject sinks by `share` of the
// half height, never so far that his feet leave the open picture.
function lowered(spans, TV, h, B, share, sg) {
  const room = Float64Array.from(spans, (s, i) => {
    const tv = TV[i], under = Math.atan(s.b) - Math.atan(B * tv);
    return -Math.max(0, Math.min(Math.atan(share * h * tv), under - Math.atan(0.14 * h * tv)));
  });
  return blur(widen(room, sg * 1.6), sg).map((v) => -v);
}

// Fits one shot to a shape of picture.
function fit(S, tape, A, baked, sh) {
  const { shot, clock, tail } = S;
  const a = openArea(sh), aspect = sh.aspect;
  const fw = a.right - a.left, fh = a.bottom - a.top;
  // Where the open part's middle lies, in half-heights and half-widths.
  const cx = a.left + a.right - 1, cy = 1 - (a.top + a.bottom);
  // A narrower opening than the shot was made for crops part of its sides.
  // Close shots let a little of their margin run under the interface.
  const across = baked / (aspect * fw), tall = shot.beat === "wide" ? 1 / fh : 1 / (fh + (1 - fh) * 0.3);
  const grow = across > tall ? tall * (across / tall) ** (shot.beat === "wide" ? 0.6 : 0.45) : tall;
  // Limits in slopes per unit of half-height, a little inside the edges.
  const padX = 0.05 * fw, padY = 0.06 * fh;
  const L = (2 * (a.left + padX) - 1) * aspect, R = (2 * (a.right - padX) - 1) * aspect;
  const T = 1 - 2 * (a.top + padY), B = 1 - 2 * (a.bottom - padY);

  if (shot.own && shot.own.carry) return refit(S, tape, A, { grow, L, R, T, B });

  const len = clock ? clock(shot.dur) : shot.dur;
  const N = Math.max(2, Math.ceil(len * FIT)), du = len / N;
  const e = {}, c = {}, o = {}, k = {};
  const cams = [], pts = [];
  const thrown = A.relT !== null && A.kind !== "away";
  for (let i = 0; i <= N; i++) {
    const u = i * du, t = shot.t0 + (clock ? clock.back(u) : u);
    cams.push(read(shot, u, e, {}));
    // Before the throw a wide shot is about the quarterback.
    const id = shot.beat === "wide" && thrown && t < A.relT ? A.qb : shot.subject;
    const p = tape.P(id, t), list = [[p.x, p.y, 0.05], [p.x, p.y, BODY]];
    if (thrown && t >= A.relT && t < A.keyT && (shot.beat === "wide" || (shot.beat === "catch" && t > A.keyT - 0.4))) {
      const b = tape.B(t);
      if (b.air && (shot.beat === "wide" || Math.hypot(b.x - p.x, b.y - p.y, b.z - 1.5) < 6)) list.push([b.x, b.y, b.z]);
    }
    if (S.last) endPoints(list, shot, tape, A, t, { tail, stopped: !!clock && i === N });
    pts.push(list);
  }
  // Slopes of the points from camera i turned by (dy, dp).
  const span = (i, dy, dp) => {
    const m = cams[i];
    orient(m.yaw + dy, m.pitch + dp, o);
    let l = Infinity, r = -Infinity, b = Infinity, t = -Infinity;
    for (const p of pts[i]) {
      const x = p[0] - m.x, y = p[1] - m.y, z = p[2] - m.z;
      const f = Math.max(0.5, x * o.fx + y * o.fy + z * o.fz);
      const sr = (x * o.rx + y * o.ry) / f, su = (x * o.ux + y * o.uy + z * o.uz) / f;
      l = Math.min(l, sr); r = Math.max(r, sr); b = Math.min(b, su); t = Math.max(t, su);
    }
    return { l, r, b, t };
  };
  const base = cams.map((m) => {
    seat(m.yaw, m.pitch, cx * aspect * m.tv * grow, cy * m.tv * grow, k);
    return [k.yaw - m.yaw, k.pitch - m.pitch];
  });
  // Widen where the points cannot fit at all.
  const W = new Float64Array(N + 1);
  const spans = base.map(([dy, dp], i) => span(i, dy, dp));
  for (let i = 0; i <= N; i++) {
    const s = spans[i], need = Math.max((s.r - s.l) / (R - L), (s.t - s.b) / (T - B));
    W[i] = Math.log(Math.max(1, need / (cams[i].tv * grow)));
  }
  const sg = (sh.calm ? 0.6 : 0.35) * FIT, SW = envelope(W, sg);
  let lens = Float64Array.from(cams, (m, i) => Math.log(m.tv * grow) + SW[i]);
  if (!sh.calm && shot.beat !== "wide") lens = steadyLens(lens, du, 0.3, 0.35);
  // Then turn just far enough to bring them in.
  const turns = [0, 1, 2, 3].map(() => new Float64Array(N + 1));
  for (let i = 0; i <= N; i++) {
    const s = spans[i], tv = Math.min(WIDEST, Math.exp(lens[i]));
    // Positive yaw turns left, which moves the picture right.
    turns[0][i] = Math.max(0, Math.atan(L * tv) - Math.atan(s.l));
    turns[1][i] = Math.max(0, Math.atan(s.r) - Math.atan(R * tv));
    // Positive pitch looks down, which moves the picture up.
    turns[2][i] = Math.max(0, Math.atan(B * tv) - Math.atan(s.b));
    turns[3][i] = Math.max(0, Math.atan(s.t) - Math.atan(T * tv));
  }
  const [yl, yr, pu, pd] = turns.map((v) => envelope(v, sg));
  const DY = new Float64Array(N + 1), DP = new Float64Array(N + 1), TV = new Float64Array(N + 1);
  // A shot placed for the venue seats its subject lower, in the room
  // under his feet, to show what stands behind him.
  const drop = shot.drop > 0 ? lowered(spans, Float64Array.from(lens, (v) => Math.min(WIDEST, Math.exp(v))), (T - B) / 2, B, shot.drop, sg) : null;
  for (let i = 0; i <= N; i++) {
    const tv = (TV[i] = Math.min(WIDEST, Math.exp(lens[i])));
    seat(cams[i].yaw, cams[i].pitch, cx * aspect * tv, cy * tv, k);
    DY[i] = k.yaw - cams[i].yaw + yl[i] - yr[i];
    DP[i] = k.pitch - cams[i].pitch + pu[i] - pd[i];
    if (drop) DP[i] -= drop[i];
  }
  return (u, out) => {
    if (clock) u = clock(u);
    read(shot, u, e, c);
    const x = clamp(u / du, 0, N);
    out.x = c.x; out.y = c.y; out.z = c.z;
    out.yaw = c.yaw + pick(DY, x);
    out.pitch = -(c.pitch + pick(DP, x));
    out.roll = 0;
    out.fov = fovOf(glide(TV, x));
    return out;
  };
}

// How a candidate will look once fitted to `sh`, for the venue to judge.
function preview(shot, beat, tape, A, baked, sh) {
  const last = !!beat.last, tail = last ? beat.tail || 0 : 0, c = {}, pose = {};
  const was = shot.of;
  shot.of = beat;
  let at;
  try {
    const clock = last ? endClock(shot, { calm: !!sh.calm, tail, tape, A }) : null;
    at = fit({ shot, last, tail, clock }, tape, A, baked, sh);
  } finally { if (was === undefined) delete shot.of; else shot.of = was; }
  const a = openArea(sh), mx = 0.02 * (a.right - a.left), my = 0.02 * (a.bottom - a.top);
  const area = { left: a.left + mx, right: a.right - mx, top: a.top + my, bottom: a.bottom - my };
  return (u, b) => {
    at(u, c);
    const cp = Math.cos(c.pitch);
    pose.x = c.x; pose.y = c.y; pose.z = c.z; pose.fov = c.fov;
    pose.lx = c.x + Math.cos(c.yaw) * cp; pose.ly = c.y + Math.sin(c.yaw) * cp; pose.lz = c.z + Math.sin(c.pitch);
    basis(pose, sh.aspect, b);
    return area;
  };
}

// What holds for the whole of a shot.
function traits(shot, tape) {
  const e = {}, c = {}, hide = new Set();
  let post = false;
  const M = clamp(Math.ceil(shot.dur * 10), 6, 60);
  for (let m = 0; m <= M; m++) {
    const u = (shot.dur * m) / M, t = shot.t0 + u;
    read(shot, u, e, c);
    const p = tape.P(shot.subject, t);
    if (!post && c.y < NEAR_POST) {
      post = postBlocks(c.x, c.y, c.z, p.x, p.y, 1.2) || postBlocks(c.x, c.y, c.z, p.x, p.y, 0.3);
      // Or standing large in the foreground.
      for (const dx of [-3.1, 0, 3.1]) {
        const to = Math.atan2(NEAR_POST - c.y, MID_X + dx - c.x);
        if (Math.abs(wrap(to - c.yaw)) < Math.atan(c.tv * 1.8) + 0.05 && Math.hypot(MID_X + dx - c.x, NEAR_POST - c.y) < 30) post = true;
      }
    }
    if (c.z < 3.5) for (const a of tape.all) {
      if (a.id === shot.subject || a.id === shot.beatInfo.other || hide.has(a.id)) continue;
      const o = tape.P(a.id, t);
      if (Math.hypot(o.x - c.x, o.y - c.y) < CROWD * 0.7) hide.add(a.id);
    }
  }
  return { post, hide: [...hide] };
}

// Depth of field and motion blur for a shot. Wide shots stay sharp.
function lensOf(shot) {
  if (shot.beat === "wide") return null;
  const dof = shot.beat === "catch" || shot.beat === "hit" ? 1 : shot.beat === "release" ? 0.8 : 0.6;
  return { dof, lens: { focus: [0, 0, 1.3], dof, motion: 0 } };
}
// Full on a long lens, a little on a wide one, none looking steeply down.
// `fov` is read as it would be on a wide screen.
function longness(c, aspect) {
  const fov = aspect < 1.2 ? fovOf((tanHalf(c.fov) * aspect) / 1.2) : c.fov;
  return (1 - 0.7 * smooth((fov - 16) / 28)) * (1 - smooth((-c.pitch - 0.5) / 0.2));
}

let recent = [];

// The edit, with its last beat ended as fp-after.js has it.
function ended(edit, o) {
  return (tape, A, kit) => {
    const tail = tailFor(tape, A, o);
    edit(tape, A, kit, { tail });
    const E = kit.beats, last = E[E.length - 1];
    if (!last) return;
    last.last = true;
    E[E.length - 1] = endBeat(last, tape, A, kit, { ...o, tail }) || last;
  };
}

// world: { staging }. Returns null when the tape is too short to cut.
export function createFpReplay(world, s, frames, { calm = false, clock = () => performance.now(), job = replayJob } = {}) {
  if (!s || !s.qb || !s.result || !frames || frames.length < SHORTEST) return null;
  if (frames[0].length !== (s.offense.length + s.defense.length) * 7 + 5) return null;
  if (s.result.kind === "delay") return null;

  let work = null, replay = null, tape = null, failed = false, baked = 16 / 9, shots = [];
  const fits = new Map();
  let shape = null, from = null, k = 1, index = -1, was = -1;
  const A = {}, B = {};

  const fail = (err) => {
    if (err) console.warn("[gfx] the broadcast replay could not be made.", err);
    failed = true; work = null; replay = null;
  };
  function* build(sh) {
    baked = shotAspect(sh);
    const st = (world && world.staging) || { sun: null, clear: null };
    const stage = stageFor(world, s);
    if (stage && stage.fitWith) { const own = { ...sh, calm }; stage.fitWith((shot, beat, tp, a) => preview(shot, beat, tp, a, baked, own)); }
    const r = yield* job(s, frames, {
      sun: st.sun ?? null, clear: (stage && stage.clear) || st.clear || null, stage, aspect: baked, aftermath: false, ...afterOptions(world, s, frames, { calm }), steady: calm, recent,
      whistle: true, edit: ended(forwardEdit({ calm, aspect: baked }), { calm }), cands: candidates,
      lean: (c, beat, tp) => lean(c, beat, tp) + (beat.last ? endLean(c, beat, tp) : 0), split: true,
    });
    if (!r || !r.shots.length) return null;
    tape = r.tape || readTape(s, frames);
    const list = [];
    for (const [i, sh2] of r.shots.entries()) {
      yield;
      const last = i === r.shots.length - 1, tail = last && sh2.of ? sh2.of.tail || 0 : 0;
      list.push({ shot: sh2, last, tail, clock: last ? endClock(sh2, { calm, tail, tape, A: r.play }) : null, ...traits(sh2, tape), glass: lensOf(sh2) });
    }
    shots = list;
    return r;
  }
  const indexAt = (t) => {
    let i = 0;
    while (i < shots.length - 1 && t + 1 / HZ >= shots[i + 1].shot.t0 - 1e-6) i++;
    return i;
  };
  const local = (i, t) => clamp(t + 1 / HZ - shots[i].shot.t0, 0, shots[i].shot.dur);
  const keyOf = (sh) => [sh.aspect, sh.under, sh.over, sh.side].map((v) => Math.round((v || 0) * 250)).join("|");
  const differs = (a, b) => Math.abs(a.aspect - b.aspect) > 0.002 || ["under", "over", "side"].some((f) => Math.abs((a[f] || 0) - (b[f] || 0)) > 0.006);

  // The fitted shots for a shape, each made when first seen.
  function fitted(sh) {
    const key = keyOf(sh);
    let f = fits.get(key);
    if (!f) {
      const made = [], own = { ...sh, calm };
      f = (i, u, out) => (made[i] ||= fit(shots[i], tape, replay.play, baked, own))(u, out);
      f.held = (i) => (made[i] && made[i].held) || 0;
      if (fits.size > 6) fits.delete(fits.keys().next().value);
      fits.set(key, f);
    }
    return f;
  }
  const mix = (a, b, w, out) => {
    out.x = b.x; out.y = b.y; out.z = b.z; out.roll = 0;
    out.yaw = a.yaw + wrap(b.yaw - a.yaw) * w;
    out.pitch = lerp(a.pitch, b.pitch, w);
    out.fov = fovOf(Math.exp(lerp(Math.log(tanHalf(a.fov)), Math.log(tanHalf(b.fov)), w)));
    return out;
  };
  let now = null;

  return {
    get ready() { return !!replay; },
    get failed() { return failed; },
    get built() { return replay; },
    get tail() { return replay ? shots[shots.length - 1].tail : 0; },
    after() {
      const S = replay && shots[shots.length - 1];
      return S && S.tail > 0 ? afterFrame(world, s, tape, S.shot) : null;
    },
    work(ms, sh = { aspect: 16 / 9, under: 0.2, over: 0.08 }) {
      if (replay || failed) return;
      try {
        if (!work) { work = build(sh); return; }
        const t0 = clock();
        // The count holds where the clock stands still.
        for (let n = 0, most = Math.max(2, Math.round(ms * 6)); n < most; n++) {
          const r = work.next();
          if (r.done) {
            work = null;
            if (!r.value) return fail();
            replay = r.value;
            recent = [...replay.shots.map((x) => x.kind), ...recent].slice(0, 4);
            return;
          }
          if (clock() - t0 >= ms) return;
        }
      } catch (err) { fail(err); }
    },
    shotAt: (t) => (replay ? shots[indexAt(t)].shot.label : ""),
    at(t, sh, dt, cut, out = {}) {
      const i = indexAt(t), u = local(i, t), S = shots[i];
      const fresh = cut || i !== index;
      if (!shape) { shape = { ...sh }; now = fitted(shape); }
      else if (differs(shape, sh)) {
        const next = fitted(sh);
        const snap = fresh || calm || sh.calm || Math.abs(shape.aspect - sh.aspect) > 0.002;
        if (snap) from = null;
        else if (from) {
          const a = from, b = now, w = smoother(k), X = {}, Y = {};
          from = (j, v, o) => mix(a(j, v, X), b(j, v, Y), w, o);
        } else from = now;
        k = snap ? 1 : 0;
        shape = { ...sh }; now = next;
      }
      if (fresh) from = null;
      if (from) { k = Math.min(1, k + Math.max(0, dt) / EASE); if (k >= 1) from = null; }
      if (from) mix(from(i, u, A), now(i, u, B), smoother(k), out);
      else now(i, u, out);

      const f = S.shot.focusAt(S.clock ? S.clock(u) : u);
      out.fx = f[0]; out.fy = f[1];
      out.cut = index >= 0 && i !== index;
      out.shot = S.shot.label;
      out.hideNearPost = S.post;
      out.lens = false;
      if (S.glass) {
        const p = tape.P(S.shot.subject, t + 1 / HZ), L = S.glass.lens;
        let w = longness(out, sh.aspect);
        L.focus[0] = p.x; L.focus[1] = p.y;
        if (S.shot.own && S.shot.own.carry) {
          // While only the ball is in the picture the focus rides with it,
          // and the blur eases off until the man comes in.
          const held = now.held(i), ride = held ? 1 - smooth((t + 1 / HZ - (held - 0.5)) / 0.5) : 0;
          if (ride > 0) {
            const b = tape.B(t + 1 / HZ);
            L.focus[0] = lerp(p.x, b.x, ride); L.focus[1] = lerp(p.y, b.y, ride);
          }
          w = Math.max(0.05, w * (1 - 0.6 * ride));
        }
        L.dof = S.glass.dof * w;
        L.motion = calm || fresh || !(dt > 0) ? 0 : 0.6 * w * smooth(Math.abs(t - was) / dt / 0.5);
        out.lens = L;
      }
      index = i; was = t;
      return out;
    },
    hide(t, into) {
      if (replay) for (const id of shots[indexAt(t)].hide) into.add(id);
      return into;
    },
  };
}
