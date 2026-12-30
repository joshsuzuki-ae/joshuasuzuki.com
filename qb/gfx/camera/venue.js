// Fitting replay cameras to the stadium they stand in. Each venue the new
// renderer builds has its own stands, roofs and scenery (stadium.venue).
// Every hook here is optional; null leaves the cameras as they are.
import { FIELD_W, MID_X, clamp, lerp, smooth, wrap, tanHalf, basis, occlusion, floorAt, postBlocks } from "./geom.js";
import { pointIn, sizeOf } from "./metrics.js";
import { backdropOf, lightOf, look, glare, worth } from "./venue-backdrop.js";
import { everyoneAt, buried } from "./fp-edit-judge.js";
import { roomFor } from "./fp-edit-frame.js";
import { endLean } from "./fp-after.js";

// Variants from here up are cameras placed for the venue.
const OWN = 3;
const sideOf = (view) => (Math.abs(Math.cos(view)) > 0.35 ? Math.sign(Math.cos(view)) : 0);

// Where a camera placed for the venue stands for each beat. Close in on a
// wider lens, the man keeps his size and more of the venue rises behind
// him. `kind` is the director's shot it goes under, `d` yards off, `z`
// high, `half` the half height at the man, `drop` how far below the
// middle he sits, `push` how far it creeps in, `weight` what the view adds.
// `more` are further [d, z] tried when those are all blocked.
const PLACES = {
  wide: { kind: "skycam", label: "Low crane", d: [12.5, 15.5], z: [2.8, 3.9], more: [[11.5, 4.8]], half: 7.4, drop: 0.6, push: 0.1, weight: 1.5 },
  release: { kind: "shoulder", label: "Over the shoulder", d: [6.4, 8.2], z: [1.8, 2.6], more: [[5.4, 2.2], [7, 3.3]], half: 2.35, drop: 0.45, push: 0.08, weight: 1.4 },
  carry: { kind: "shoulder", label: "Over the shoulder", d: [9, 11], z: [3.2, 4.2], half: 3.2, drop: 0.5, push: 0.06, weight: 1.1 },
  run: { kind: "chase", label: "Chase", d: [9, 11.5], z: [2.6, 3.6], half: 2.85, drop: 0.45, push: 0.06, weight: 1.0 },
};
// How much the backdrop counts among the usual cameras.
const WEIGHT = { wide: 0.5, release: 0.5, run: 0.4, hit: 0.2 };

// A tall picture has room over the man already: stand further back and
// seat him nearer the middle.
const TALL = new Map(Object.values(PLACES).map((P) => [P, { ...P, d: P.d.map((d) => d * 1.3), more: null, drop: P.drop * 0.6, half: P === PLACES.wide ? P.half * 0.85 : P.half }]));

function placeFor(beat, A) {
  // Reduced motion keeps its still, high cameras.
  // Shots that carry the ball keep the cameras made for them.
  if (!beat.prefer || beat.calm || beat.carry || beat.operate || !Number.isFinite(beat.aspect)) return null;
  const P = kindFor(beat, A);
  return P && beat.aspect < 1.3 ? TALL.get(P) : P;
}
function kindFor(beat, A) {
  if (beat.type === "wide") return A.kind === "away" ? null : PLACES.wide;
  if (beat.type === "release") return A.relT === null ? PLACES.carry : PLACES.release;
  if (beat.type === "run") return PLACES.run;
  return null;
}

// How far back from (x, y) along (-cx, -cy) a camera at height z may stand.
function room(x, y, cx, cy, z, most) {
  const low = z < 4, x0 = low ? -1.2 : -6, x1 = FIELD_W + (low ? 0.8 : 6), y0 = low ? -11.5 : -16, y1 = low ? 111.5 : 116;
  let r = most;
  if (cx > 1e-6) r = Math.min(r, (x - x0) / cx); else if (cx < -1e-6) r = Math.min(r, (x - x1) / cx);
  if (cy > 1e-6) r = Math.min(r, (y - y0) / cy); else if (cy < -1e-6) r = Math.min(r, (y - y1) / cy);
  return Math.max(0, r);
}

// What a flawed picture costs, near the director's own reckoning.
function flaws(j, beat) {
  const want = beat.want || 0.33;
  return (1 - j.vis) * 6 + j.lost * 3 + j.occ * 3.2 + j.worst * 0.6 + Math.min(2, j.crowd) * 1.2 + j.post * 4
    + Math.max(0, Math.log(want / Math.max(0.02, j.size)) - 0.2) * 1.2;
}

// What the replay director should know of the venue in `world` (the new
// renderer's, with `parts.stadium`, `parts.theme`, `parts.look` and
// `staging`). Null, or an object with any of:
//   clear                    in place of staging.clear (clearance.js)
//   home(home, tape, A)      the side of the field to open from, -1 or 1
//   shot(kind, S, ctx, def)  amends one candidate before it is baked and
//                            returns { S, def } or null to keep it. S is
//                            what def.make(ctx) gave; ctx adds `tape`,
//                            `kind`, `t0`, `t1`, `aspect` and `of`, the beat.
//   cands(list, beat, kinds, home)   the candidates to try
//   lean(shot, beat, tape)   added to a candidate's score
//   fitWith(f)               tells it how shots will be fitted. f(shot,
//                            beat, tape, A) gives (u, basis) => the open
//                            area, having filled `basis` for second u.
export function stageFor(world, s) {
  const st = world && world.parts && world.parts.stadium;
  if (!st || typeof st.venue !== "string" || !st.venue) return null;
  let V, L;
  try { V = backdropOf(st); L = lightOf(world); } catch { return null; }
  const C = world.staging && world.staging.clear, clear = C && typeof C.floorAt === "function" ? C : null;
  let tape = null, A = null, fitted = null, prev = null, last = null, line = 0, shown = 0;
  const plans = new Map(), o = {}, e = {}, b = {};

  const passing = () => A && A.relT !== null && A.kind !== "away";
  // Before the throw a wide shot is about the passer.
  const whoAt = (beat, t) => (beat.type === "wide" && passing() && t < A.relT ? A.qb : beat.subject);
  const early = (beat) => beat.type === "wide" && passing() && !beat.carry && beat.subject !== A.qb && beat.t0 < A.relT - 0.3;

  // The moments a beat is judged at, with where its frame is centred.
  function moments(beat) {
    const from = beat.t0, out = [], n = 5, to = early(beat) && beat.t1 < A.relT + 0.6 ? A.relT - 0.05 : beat.t1;
    for (let i = 0; i < n; i++) {
      const t = lerp(from, to, 0.04 + (0.92 * i) / (n - 1)), all = everyoneAt(tape, t), ball = tape.B(t);
      const p = all[tape.idx.get(whoAt(beat, t))];
      if (!p) continue;
      const f = typeof beat.frame === "function" ? beat.frame(t, ball) : null;
      out.push({ t, all, p, b: ball, c: f && f.c ? { x: f.c[0], y: f.c[1] } : p });
    }
    return out;
  }

  // The side of the line the shot before this beat left play on.
  function follow() {
    if (!prev || !prev.tried) return;
    let best = null;
    for (const c of prev.tried) if (c.sideOf !== undefined) { best = c; break; } else if (!best || c.score > best.score) best = c;
    last = best && best.j ? best : null;
    if (last) {
      line = best.sideOf ?? (sideOf(best.j.view) || line);
      if (best.venue) shown = Math.max(shown, best.venue.sig);
    }
  }

  // Up to two places to film the beat from with the venue behind it.
  function plan(beat) {
    const P = placeFor(beat, A);
    if (!P || !tape.idx.has(beat.subject)) return [];
    const M = moments(beat);
    if (!M.length) return [];
    const aspect = beat.aspect, port = aspect < 1.2 ? 1.2 / aspect : 1;
    const half = P.half * (beat.scale || 1) * port;
    const mid = M[M.length >> 1].c, wide = beat.type === "wide";
    const flies = wide && passing() && beat.t1 > A.relT + 0.2;
    const tries = [];
    const seek = (spots) => V.views.forEach((view, rank) => {
      // Toward the stretch of bowl that bearing names, seen from here.
      const tx = MID_X + Math.cos(view) * 80, ty = 50 + Math.sin(view) * 110;
      const yaw = Math.atan2(ty - mid.y, tx - mid.x), cx = Math.cos(yaw), cy = Math.sin(yaw);
      if (line * sideOf(yaw) < 0) return;
      for (const [far, z] of spots) {
        // Step in where the edge of the field is near.
        let d = far;
        for (const { c } of M) { d = Math.min(d, room(c.x, c.y, cx, cy, z, far)); }
        if (d < P.d[0] * 0.8) continue;
        const c0 = mid, tv = half / d;
        const up = -Math.atan2(z - 1.15, d) + Math.atan(tv * P.drop);
        look(V, L, c0.x - cx * d, c0.y - cy * d, z, yaw, up, tv, aspect, o);
        if (o.sig < 0.3) continue;
        let w = worth(V, L, o, yaw) - rank * 0.05 - (z - P.z[0]) * 0.08;
        let bad = 0;
        for (const m of M) {
          const c = m.c, ex = c.x - cx * d, ey = c.y - cy * d;
          if (floorAt(ex, ey, clear) > z + 0.3) bad += 0.6;
          if (postBlocks(ex, ey, z, m.p.x, m.p.y, 1.2)) bad += 1;
          bad += buried(m.all, m.p, ex, ey, z, beat.other) * (wide ? 0.4 : 0.7);
          const len = Math.hypot(m.p.x - ex, m.p.y - ey) || 1, ux = (m.p.x - ex) / len, uy = (m.p.y - ey) / len;
          let near = 0;
          for (const q of m.all) {
            if (q === m.p) continue;
            const dx = q.x - ex, dy = q.y - ey, r = Math.hypot(dx, dy);
            if (r < 3.2) { near = 1; break; }
            if (z <= 4.5 && r < len * 0.6 && dx * ux + dy * uy > r * 0.6) near = Math.max(near, 0.3);
          }
          bad += near;
          bad += glare(V, L, ex, ey, z, m.p.x, m.p.y, 1.8) * 0.3;
          if (m.b.air && beat.ball) {
            bad += glare(V, L, ex, ey, z, m.b.x, m.b.y, m.b.z) * 0.3;
            const fits = roomFor([ex, ey, z], [m.p.x, m.p.y], [m.b.x, m.b.y, m.b.z], aspect);
            bad += Math.max(0, Math.log((beat.want || 0.3) / Math.max(0.02, fits))) * 0.8;
          }
        }
        w -= bad;
        // Keep behind a runner and behind a throw.
        if (beat.type === "run" && beat.line !== undefined) w -= Math.max(0, Math.abs(wrap(yaw - beat.line)) - 1.2) * 0.8;
        if (flies) w -= Math.max(0, Math.abs(wrap(yaw - A.heading)) - 0.8) * 0.6;
        // A second look along the same line reads as a jump.
        if (last && last.v >= OWN) w -= (1 - smooth((Math.abs(wrap(yaw - last.j.view)) - 0.2) / 0.3)) * 0.8;
        // Opening down the axis leaves the next shot either side.
        if (!prev) w -= Math.abs(sideOf(yaw)) * 0.15 + smooth((Math.abs(Math.cos(yaw)) - 0.6) / 0.3) * 0.4;
        tries.push({ yaw, d, z, w, like: rank * 0.06 });
      }
    });
    seek(P.d.flatMap((d) => P.z.map((z) => [d, z])));
    if (P.more && !tries.some((t) => t.w > 0.3)) seek(P.more);
    tries.sort((p, q) => q.w - p.w);
    const out = [];
    for (const t of tries) {
      if (t.w < (out.length ? -0.3 : -1.2)) break;
      if (out.some((q) => Math.abs(wrap(q.yaw - t.yaw)) < 0.15)) continue;
      out.push({ ...t, P });
      if (out.length === 2) break;
    }
    return out;
  }

  // The director judges an opening wide shot on the receiver throughout.
  // Read it again on whoever the shot is about at each moment.
  function rejudge(shot, beat) {
    const j = shot.j, aspect = beat.aspect || 16 / 9, skip = new Set([beat.subject, beat.other, A.qb].filter(Boolean));
    let vis = 0, occ = 0, worst = 0, size = 0, crowd = 0, sum = 0;
    const dur = Math.max(0.1, Math.min(shot.dur, beat.t1 - beat.t0));
    for (let i = 0; i < 7; i++) {
      const u = (dur * (i + 0.5)) / 7, t = shot.t0 + u > A.relT && beat.t1 < A.relT + 0.6 ? A.relT - 0.05 : shot.t0 + u, all = everyoneAt(tape, t), p = all[tape.idx.get(whoAt(beat, t))];
      basis(shot.poseAt(u, e), aspect, b);
      vis += (pointIn(b, p.x, p.y, 0.2) ? 0.5 : 0) + (pointIn(b, p.x, p.y, 1.9) ? 0.5 : 0);
      const h = occlusion(e.x, e.y, e.z, p.x, p.y, all, p.id, 1, skip);
      occ += h; worst = Math.max(worst, h * 0.6);
      size += sizeOf(b, p.x, p.y);
      const far = Math.hypot(p.x - e.x, p.y - e.y);
      if (e.z < 6) for (const q of all) {
        if (q === p) continue;
        const d = Math.hypot(q.x - e.x, q.y - e.y);
        if (d < 3 && e.z < 4) crowd += 1;
        else if (d < far * 0.45 && pointIn(b, q.x, q.y, 1.2)) crowd += 0.5;
      }
      sum++;
    }
    return { ...j, vis: vis / sum, occ: occ / sum, worst, size: size / sum, crowd: crowd / sum };
  }

  // How much of a close shot's subject others hide, read more often than
  // the director reads it.
  function hiddenIn(shot, beat) {
    const dur = Math.max(0.1, Math.min(shot.dur, beat.t1 - beat.t0)), n = clamp(Math.ceil(dur * 8), 8, 24);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const u = (dur * (i + 0.5)) / n, all = everyoneAt(tape, shot.t0 + u), p = all[tape.idx.get(beat.subject)];
      shot.poseAt(u, e);
      sum += occlusion(e.x, e.y, e.z, p.x, p.y, all, p.id);
    }
    return sum / n;
  }

  // Whether the shot, as it will be fitted to the screen, holds the passer
  // up to the throw and the ball from then on. A close shot on the passer
  // lets the ball go just before it cuts.
  function holdsThrow(shot, beat) {
    const view = fitted ? fitted(shot, beat, tape, A) : null;
    const aspect = beat.aspect || 16 / 9, end = Math.min(beat.t1, shot.t0 + shot.dur, A.keyT);
    const from = Math.max(beat.t0, A.relT - 1), to = beat.type === "wide" ? end : Math.min(end, A.relT + 0.05);
    const n = Math.max(1, Math.ceil((to - from) * 30));
    const seen = (t) => {
      const u = t - shot.t0;
      let area;
      if (view) area = view(u, b); else basis(shot.poseAt(u, e), aspect, b);
      if (t <= A.relT) { const q = tape.P(A.qb, t); if (!pointIn(b, q.x, q.y, 1.1, area)) return false; }
      if (t >= A.relT) { const q = tape.B(t); if (!pointIn(b, q.x, q.y, q.z, area)) return false; }
      return true;
    };
    if (A.relT >= from && A.relT <= to && !seen(A.relT)) return false;
    for (let i = 0; i <= n; i++) if (!seen(lerp(from, to, i / n))) return false;
    return true;
  }

  const hooks = {
    fitWith(f) { fitted = f; },

    home(h, tp, a) {
      tape = tp; A = a;
      // With no sun to keep behind the lens, open from across the signature.
      if (L.sun === null) {
        let across = 0;
        for (const v of V.views.slice(0, 3)) across += Math.cos(v);
        if (Math.abs(across) > 0.5) return across > 0 ? -1 : 1;
      }
      return h;
    },

    cands(list, beat, kinds, h) {
      if (!tape || !tape.idx || !A || !Array.isArray(list) || !beat) return null;
      follow();
      prev = beat;
      const mine = plan(beat);
      plans.set(beat, mine);
      if (!mine.length) return null;
      // Make room by leaving out the least likely of the usual cameras.
      const keep = list.slice();
      for (let i = keep.length - 1, n = mine.length; i >= 6 && n > 0; i--) {
        const [k, side] = keep[i];
        if (side !== h || i === keep.length - 1) { if (k !== "broadcast") { keep.splice(i, 1); n--; } }
      }
      mine.forEach((m, i) => keep.push([m.P.kind, Math.cos(m.yaw) > 0 ? -1 : 1, OWN + i]));
      return keep;
    },

    shot(kind, S, ctx, def) {
      if (!S || !ctx || !ctx.of || !(ctx.v >= OWN)) return null;
      const m = (plans.get(ctx.of) || [])[ctx.v - OWN];
      if (!m || m.P.kind !== kind) return null;
      const { P, yaw, d, z } = m, cx = Math.cos(yaw), cy = Math.sin(yaw);
      const eye = (k, c) => { const r = d * (1 - P.push * k); return [c.x - cx * r, c.y - cy * r, z]; };
      return { S: { eye, half: P.half, follow: 0.7, drop: P.drop }, def: { ...def, label: P.label, fixed: false, handheld: 0 } };
    },

    lean(shot, beat, tp) {
      if (!A || !tape || !tape.idx || !shot || !shot.j || typeof shot.poseAt !== "function" || !beat || beat.calm || !tp || !tp.idx || !tp.idx.has(beat.subject)) return 0;
      const aspect = beat.aspect || 16 / 9;
      const mine = shot.v >= OWN ? (plans.get(beat) || [])[shot.v - OWN] : null;
      const j = early(beat) ? rejudge(shot, beat) : shot.j;
      const dur = Math.max(0.1, Math.min(shot.dur, beat.t1 - beat.t0));
      const drop = mine ? mine.P.drop : 0;
      let w = 0, sig = 0, g = 0, built = 0, widest = 0;
      const n = 3;
      for (let i = 0; i < n; i++) {
        const u = dur * (0.2 + 0.3 * i), t = shot.timeAt ? shot.timeAt(u)[0] : shot.t0 + u;
        shot.poseAt(u, e);
        const dx = e.lx - e.x, dy = e.ly - e.y, flat = Math.hypot(dx, dy) || 1, tv = tanHalf(e.fov);
        widest = Math.max(widest, e.fov);
        const yaw = Math.atan2(dy, dx), up = Math.atan2(e.lz - e.z, flat) + Math.atan(tv * drop);
        look(V, L, e.x, e.y, e.z, yaw, up, tv, aspect, o);
        w += worth(V, L, o, yaw) / n; sig += o.sig / n; built += o.built / n;
        const p = tp.P(whoAt(beat, t), t);
        let gl = glare(V, L, e.x, e.y, e.z, p.x, p.y, 1.7);
        const ball = tp.B(t);
        if (ball.air && beat.ball) gl = Math.max(gl, glare(V, L, e.x, e.y, e.z, ball.x, ball.y, ball.z));
        g += gl / n;
      }
      shot.venue = { sig, worth: w, glare: g, built, j };
      if (mine) shot.drop = drop;

      // The play comes first: a backdrop only lifts a clean shot.
      const again = shown > 0.5 ? 0.5 : 1;
      const weight = (WEIGHT[beat.type] ?? 0.3) * again;
      const want = beat.want || 0.33;
      const small = Math.max(0, Math.log(want / Math.max(0.02, j.size)) - 0.15);
      const flaw = j.occ * 4 + (1 - j.vis) * 6 + j.lost * 6 + j.post * 4 + Math.max(0, j.held - 0.3) * 3 + Math.max(0, j.covered - 0.2) * 2 + small * 1.5 + Math.max(0, j.crowd - 0.2);
      let v = -g * 0.6;
      if (mine) {
        // Weighed against the best of the usual cameras tried before it.
        let rival = null;
        for (const c of beat.tried || []) if (c.v < OWN && c.venue && (!rival || c.score > rival.score)) rival = c;
        const r = rival ? rival.venue.j : null;
        let hid = 0;
        if (r && beat.type !== "wide") {
          rival.venue.hid ??= hiddenIn(rival, beat);
          hid = Math.max(0, hiddenIn(shot, beat) - rival.venue.hid - 0.01) * 8;
        }
        // Nor may the ending be harder to see.
        if (r && beat.tail > 0) {
          rival.venue.end ??= endLean(rival, beat, tp);
          hid += Math.max(0, rival.venue.end - endLean(shot, beat, tp) - 0.1);
        }
        const worse = r
          ? Math.max(hid, Math.max(0, j.occ - r.occ - 0.01) * 6) + Math.max(0, j.worst - Math.max(0.2, r.worst)) * 0.8 + Math.max(0, r.vis - j.vis) * 6 + Math.max(0, j.lost - r.lost) * 6 + j.post * 4
            + Math.max(0, j.held - Math.max(0.3, r.held)) * 3 + Math.max(0, j.covered - Math.max(0.2, r.covered)) * 2
            + Math.max(0, Math.log(Math.min(r.size, want * 1.1) / Math.max(0.02, j.size)) - 0.12) * 3 + Math.max(0, j.crowd - 0.3)
          : flaw;
        // Never a shot that loses the throw, however poor the others are.
        if (passing() && beat.t0 <= A.relT && beat.t1 > A.relT && !holdsThrow(shot, beat)) return -20;
        // A lens opened all the way may not hold the ball once fitted,
        // even when a wide shot cuts just after the throw.
        if (beat.ball && passing() && beat.t1 > A.relT && (beat.type === "wide" || beat.t1 > A.relT + 0.25) && (widest > 62 || shot.poseAt(dur, e).fov > 62)) return -1;
        const clean = 1 - smooth((worse - 0.1) / 0.5);
        let top = 0;
        for (const k in beat.prefer) top = Math.max(top, beat.prefer[k]);
        // Stand level with the beat's favourite kind, judged on who is in view.
        v += top - (beat.prefer[shot.kind] ?? 0.5);
        if (j !== shot.j) v += clamp(flaws(shot.j, beat) - flaws(j, beat), -1.5, 5);
        const shows = smooth((sig - 0.15) / 0.3);
        v += mine.P.weight * again * Math.max(0, w) * clean * shows + Math.min(0, w) - mine.like;
        v -= Math.min(1.2, worse) + (1 - shows);
        if (last && last.v >= OWN && Math.abs(wrap(j.view - last.j.view)) < 0.3) v -= 0.6;
        if (!last) v -= smooth((Math.abs(Math.cos(j.view)) - 0.6) / 0.3) * 0.4;
      } else if (!beat.carry) {
        // A shot carrying the ball is left as chosen unless something glares.
        const clean = 1 - smooth((flaw - 0.15) / 0.6);
        v += w > 0 ? w * weight * clean : w * weight;
        if (beat.type === "wide" || beat.type === "release") v -= Math.min(0.4, flaw * 0.4);
      }
      // Never across the line for the sake of a backdrop.
      if (line * sideOf(shot.j.view) < 0) v = Math.min(v, 0) - (last && last.v >= OWN ? 1.5 : 0.4);
      else if (line && v < -0.4) v = -0.4;
      return Number.isFinite(v) ? v : 0;
    },
  };
  // A beat or shot these hooks cannot read is filmed as it would be anywhere.
  const safe = (f, none) => (...a) => { try { return f(...a); } catch { return none; } };
  return { fitWith: hooks.fitWith, home: hooks.home, cands: safe(hooks.cands, null), shot: safe(hooks.shot, null), lean: safe(hooks.lean, 0) };
}
