// Fitting replay cameras to the stadium they stand in. Each venue the new
// renderer builds has its own stands, roofs and scenery (stadium.venue).
// Every hook here is optional; null leaves the cameras as they are.
import { FIELD_W, MID_X, clamp, lerp, smooth, wrap, tanHalf, floorAt, postBlocks } from "./geom.js";
import { backdropOf, lightOf, look, glare, worth } from "./venue-backdrop.js";
import { everyoneAt, buried, overlap } from "./fp-edit-judge.js";

// Variants from here up are cameras placed for the venue.
const OWN = 3;
const sideOf = (view) => (Math.abs(Math.cos(view)) > 0.35 ? Math.sign(Math.cos(view)) : 0);

// Where a camera placed for the venue stands for each beat: the kind it
// goes under, how far off and how high, its half height, and how far the
// subject sits below the middle of the picture.
const PLACES = {
  wide: { kind: "skycam", label: "Low crane", d: [15, 19], z: [3.2, 4.4], half: 6.6, drop: 0.45, push: 0.1, weight: 1.5 },
  release: { kind: "shoulder", label: "Over the shoulder", d: [7, 8.5], z: [2.1, 2.8], half: 2.4, drop: 0.35, push: 0.08, weight: 1.4 },
  carry: { kind: "chase", label: "Chase", d: [10, 12], z: [3.6, 4.6], half: 3.2, drop: 0.35, push: 0.06, weight: 1.0 },
  run: { kind: "chase", label: "Chase", d: [10, 12.5], z: [2.8, 3.8], half: 2.9, drop: 0.35, push: 0.08, weight: 1.1 },
  catch: { kind: "iso", label: "Low iso", d: [13, 16], z: [2.2, 3.2], half: 2.5, drop: 0.3, push: 0, weight: 0.8 },
};
// How much the backdrop counts among the usual cameras.
const WEIGHT = { wide: 0.7, release: 0.7, run: 0.6, catch: 0.35, hit: 0.3 };

function placeFor(beat, A) {
  if (!beat || !beat.prefer) return null;
  if (beat.type === "wide") return beat.carry || A.kind === "away" ? null : PLACES.wide;
  if (beat.type === "release") return A.relT === null ? PLACES.carry : PLACES.release;
  if (beat.type === "run") return PLACES.run;
  if (beat.type === "catch") return beat.carry && !beat.far ? PLACES.catch : null;
  return null;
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
export function stageFor(world, s) {
  const st = world && world.parts && world.parts.stadium;
  if (!st || typeof st.venue !== "string" || !st.venue) return null;
  let V, L;
  try { V = backdropOf(st); L = lightOf(world); } catch { return null; }
  const clear = (world.staging && world.staging.clear) || null;
  let tape = null, A = null, home = -1, prev = null, line = 0, beats = 0, shown = 0;
  const plans = new Map(), o = {};

  // The moments a beat is judged at.
  function moments(beat) {
    const thrown = A.relT !== null && A.kind !== "away";
    const from = beat.carry ? clamp(beat.carry.must ?? beat.t0, beat.t0, beat.t1) : beat.t0;
    const out = [];
    for (let i = 0; i < 4; i++) {
      const t = lerp(from, beat.t1, 0.1 + (0.8 * i) / 3), all = everyoneAt(tape, t);
      const id = beat.type === "wide" && thrown && t < A.relT ? A.qb : beat.subject;
      const p = all[tape.idx.get(id)];
      if (p) out.push({ t, all, p, b: tape.B(t) });
    }
    return out;
  }

  // The side of the line the shot before this beat left play on.
  function follow() {
    if (!prev || !prev.tried) return;
    let best = null;
    for (const c of prev.tried) if (c.sideOf !== undefined) { best = c; break; } else if (!best || c.score > best.score) best = c;
    if (best && best.j) {
      line = sideOf(best.j.view) || line;
      if (best.venue) shown = Math.max(shown, best.venue.sig);
    }
  }

  // Up to two places to film the beat from with the venue behind it.
  function plan(beat) {
    const P = placeFor(beat, A);
    if (!P || !tape.idx.has(beat.subject)) return [];
    const M = moments(beat);
    if (!M.length) return [];
    const aspect = beat.aspect || 16 / 9, port = aspect < 1.2 ? 1.2 / aspect : 1;
    const half = P.half * (beat.scale || 1) * port;
    const mid = M[1] || M[0], c = mid.p;
    const tries = [];
    for (const view of V.views) {
      // Toward the stretch of bowl that bearing names, seen from here.
      const tx = MID_X + Math.cos(view) * 80, ty = 50 + Math.sin(view) * 110;
      const yaw = Math.atan2(ty - c.y, tx - c.x);
      if (line * sideOf(yaw) < 0) continue;
      for (const d of P.d) for (const z of P.z) {
        const tv = half / d, pitch = Math.atan2(z - 1.15, d), up = -pitch + Math.atan(tv * P.drop);
        look(V, L, c.x - Math.cos(yaw) * d, c.y - Math.sin(yaw) * d, z, yaw, up, tv, aspect, o);
        let w = worth(V, L, o, yaw);
        if (o.sig < 0.25) continue;
        let bad = 0;
        for (const m of M) {
          const ex = m.p.x - Math.cos(yaw) * d, ey = m.p.y - Math.sin(yaw) * d;
          if (ex < -1.5 || ex > FIELD_W + 1 || ey < -12 || ey > 112) { bad += 0.5; }
          if (floorAt(ex, ey, clear) > z + 0.3) bad += 0.5;
          if (postBlocks(ex, ey, z, m.p.x, m.p.y, 1.2)) bad += 1;
          bad += buried(m.all, m.p, ex, ey, z, beat.other) * (beat.type === "wide" ? 0.5 : 0.8);
          for (const q of m.all) {
            if (q === m.p) continue;
            const dx = q.x - ex, dy = q.y - ey, r = Math.hypot(dx, dy);
            if (r < 3.2) { bad += 1; break; }
            if (r < d * 0.6 && (dx * Math.cos(yaw) + dy * Math.sin(yaw)) > r * 0.8) bad += 0.3;
          }
          bad += glare(V, L, ex, ey, z, m.p.x, m.p.y, 1.8) * 0.4;
          if (m.b.air) bad += glare(V, L, ex, ey, z, m.b.x, m.b.y, m.b.z) * 0.4;
        }
        w -= bad;
        if (beat.company) w -= overlap(beat.company, c.x - Math.cos(yaw) * d, c.y - Math.sin(yaw) * d, z) * 1.5;
        // A runner is better seen from off his line than dead behind.
        if (beat.type === "run" && beat.line !== undefined) w -= Math.max(0, Math.abs(wrap(yaw - beat.line)) - 1.3) * 0.8;
        if (beat.type === "wide" && A.relT !== null && beat.t1 > A.relT + 0.3) w -= Math.max(0, Math.abs(wrap(yaw - A.heading)) - 0.8) * 0.8;
        tries.push({ yaw, d, z, w });
      }
    }
    tries.sort((a, b) => b.w - a.w);
    const out = [];
    for (const t of tries) {
      if (t.w < -0.2) break;
      if (out.some((q) => Math.abs(wrap(q.yaw - t.yaw)) < 0.15)) continue;
      out.push({ ...t, P });
      if (out.length === 2) break;
    }
    return out;
  }

  return {
    home(h, tp, a) {
      tape = tp; A = a;
      home = h;
      // With no sun to keep behind the lens, open from across the signature.
      if (L.sun === null) {
        let lean = 0;
        for (const v of V.views.slice(0, 3)) lean += Math.cos(v);
        if (Math.abs(lean) > 0.5) home = lean > 0 ? -1 : 1;
      }
      return home;
    },

    cands(list, beat, kinds, h) {
      if (!tape || !A || !Array.isArray(list) || !beat) return null;
      follow();
      prev = beat;
      beats++;
      const mine = plan(beat);
      plans.set(beat, mine);
      if (!mine.length) return null;
      // Make room by leaving out the least likely of the usual cameras.
      const keep = list.length > 8 ? list.filter((c, i) => i < 6 || !(c[1] !== h && c[0] === list[list.length - 1][0])) : list.slice();
      if (keep.length > 10) keep.splice(keep.length - 1, 1);
      mine.forEach((m, i) => keep.push([m.P.kind, Math.cos(m.yaw) > 0 ? -1 : 1, OWN + i]));
      return keep;
    },

    shot(kind, S, ctx, def) {
      if (!S || !ctx || !ctx.of) return null;
      const beat = ctx.of;
      if (ctx.v >= OWN) {
        const m = (plans.get(beat) || [])[ctx.v - OWN];
        if (!m || m.P.kind !== kind) return null;
        const { P, yaw, d, z } = m, cx = Math.cos(yaw), cy = Math.sin(yaw);
        const still = !!beat.calm || P.push === 0;
        const at = beat.carry ? ctx.key : ctx.mid;
        const eye = still
          ? () => [at.x - cx * d, at.y - cy * d, z]
          : (k, c) => { const r = d * (1 - P.push * k); return [c.x - cx * r, c.y - cy * r, z]; };
        return { S: { eye, half: P.half, follow: 0.7, drop: P.drop }, def: { ...def, label: P.label, fixed: false, handheld: 0 } };
      }
      return null;
    },

    lean(shot, beat, tp) {
      if (!shot || !shot.j || !beat || !tp || !tp.idx || !tp.idx.has(beat.subject)) return 0;
      const j = shot.j, aspect = beat.aspect || 16 / 9;
      const mine = shot.v >= OWN ? (plans.get(beat) || [])[shot.v - OWN] : null;
      const dur = Math.max(0.1, Math.min(shot.dur, beat.t1 - beat.t0));
      const thrown = A && A.relT !== null && A.kind !== "away";
      const e = {};
      let w = 0, sig = 0, g = 0, low = 0, n = 0;
      const drop = mine ? mine.P.drop : 0;
      for (let i = 0; i < 3; i++) {
        const u = dur * (0.2 + 0.3 * i), t = shot.timeAt ? shot.timeAt(u)[0] : shot.t0 + u;
        shot.poseAt(u, e);
        const dx = e.lx - e.x, dy = e.ly - e.y, flat = Math.hypot(dx, dy) || 1, tv = tanHalf(e.fov);
        const yaw = Math.atan2(dy, dx), up = Math.atan2(e.lz - e.z, flat) + (shot.own ? 0 : Math.atan(tv * drop));
        look(V, L, e.x, e.y, e.z, yaw, up, tv, aspect, o);
        w += worth(V, L, o, yaw); sig += o.sig; low += o.built; n++;
        const p = tp.P(beat.type === "wide" && thrown && t < A.relT ? A.qb : beat.subject, t);
        let gl = glare(V, L, e.x, e.y, e.z, p.x, p.y, 1.7);
        const b = tp.B(t);
        if (b.air && beat.ball) gl = Math.max(gl, glare(V, L, e.x, e.y, e.z, b.x, b.y, b.z));
        g += gl;
      }
      w /= n; sig /= n; g /= n;
      shot.venue = { sig, worth: w, glare: g, built: low / n };
      if (mine) shot.drop = drop;

      // The play comes first: a backdrop only lifts a clean shot.
      const want = beat.want || 0.33;
      const small = Math.max(0, Math.log(want / Math.max(0.02, j.size)) - 0.1);
      const flaw = j.occ * 4 + (1 - j.vis) * 6 + j.lost * 6 + j.post * 4 + Math.max(0, j.held - 0.3) * 3 + Math.max(0, j.covered - 0.2) * 2 + small * 1.5 + Math.max(0, j.crowd - 0.2);
      const clean = 1 - smooth((flaw - 0.1) / 0.5);
      const weight = (WEIGHT[beat.type] ?? 0.3) * (shown > 0.5 ? 0.6 : 1);
      let v = w > 0 ? w * weight * clean : w * weight;
      v -= g * 0.6;
      v -= Math.min(0.8, flaw * 0.6);
      if (mine) {
        // Stand level with the beat's favourite kind, and lead with the venue.
        let top = 0;
        for (const k in beat.prefer) top = Math.max(top, beat.prefer[k]);
        v += (top - (beat.prefer[shot.kind] ?? 0.5)) + (mine.P.weight - weight) * Math.max(0, w) * clean * (shown > 0.5 ? 0.4 : 1);
      }
      // Never across the line for the sake of a backdrop.
      if (line * sideOf(j.view) < 0) v = Math.min(v, 0) - 0.3;
      else if (line && v < -0.5) v = -0.5;
      return Number.isFinite(v) ? v : 0;
    },
  };
}
