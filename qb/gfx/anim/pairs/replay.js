// Everything contact did in one play, kept tick by tick so that any
// moment can be shown again in any order. The simulation's replay tape
// carries no block history, so this is what replays and scrubbing read.
import { Pose, B, NB, SIDES, toLocal, fromLocal, blendPose, fwdOf, blendWay } from "./rig.js";
import { lerp, smoother } from "./math.js";
import { own3 } from "./scratch.js";

const HZ = 60, ROW = NB * 4 + 9;
const INTO = 24, MIDWAY = 9; // ticks a takeover may be eased in over, and halfway
const NONE = [0, 0];
const TAIL = 24; // ticks given to an ending that was cut short
const FIELDS = ["w", "tx", "ty", "tz", "reach", "dx", "dy"];

// Where a body is drawn, in world yards.
const HEAD_AT = [0, 0.06, 0.04], CHEST_AT = [0, 0.2, 0], SL = SIDES[0], SR = SIDES[1];
const flat = (p, c) => Math.hypot(p[0] - c[0], p[1] - c[1]);
// `e`, if given, lends its kind, role and partner.
export function bodyOf(P, o = null, e = null) {
  const l = own3(P.p[SL.foot]), rt = own3(P.p[SR.foot]);
  const head = P.at(B.head, HEAD_AT), pelvis = own3(P.p[1]);
  let r = 0;
  r = Math.max(r, flat(head, pelvis)); r = Math.max(r, flat(pelvis, pelvis));
  r = Math.max(r, flat(l, pelvis)); r = Math.max(r, flat(rt, pelvis));
  r = Math.max(r, flat(P.p[SL.hand], pelvis)); r = Math.max(r, flat(P.p[SR.hand], pelvis));
  const b = {
    x: pelvis[0], y: pelvis[1], yaw: P.yaw, head, pelvis, feet: [l, rt], hands: [P.at(SL.hand, SL.palmAt), P.at(SR.hand, SR.palmAt)],
    chest: P.at(B.spine_03, CHEST_AT), look: fwdOf(P.q[B.head]), ball: own3(P.p[B.socket_ball]),
    radius: r + 0.15 * P.k, down: pelvis[2] < 0.55 * P.k,
  };
  if (e) { b.kind = e.kind; b.role = e.role; b.partner = e.partner; }
  return o ? Object.assign(b, o) : b;
}
// The flat [head x, y, hips x, y, feet x, y, ...] of men on the ground that
// after-whistle code walks others round.
export function lyingPoints(bodies, out = []) {
  for (const b of bodies.values()) if (b.down) out.push(b.head[0], b.head[1], b.pelvis[0], b.pelvis[1], (b.feet[0][0] + b.feet[1][0]) / 2, (b.feet[0][1] + b.feet[1][1]) / 2);
  return out;
}

// One man's stretch of recorded frames.
function makeTrack(id, from, meta) { return { id, from, n: 0, rows: [], holds: false, ...meta }; }

export function createRecording(scale = 1) {
  const tracks = [], open = new Map(), L = { rot: new Float32Array(NB * 4), pelvis: [0, 0, 0], socket: [0, 0, 0] };
  let last = -1;
  const begin = (id, meta, tick) => {
    let tr = open.get(id);
    if (tr && (tr.key !== meta.key || tr.from + tr.n !== tick)) tr = null;
    if (!tr) {
      const prev = open.get(id);
      tr = makeTrack(id, tick, meta); tracks.push(tr); open.set(id, tr);
      // When he was first taken over, across stretches that join.
      const joined = prev && prev.n && prev.from + prev.n === tick;
      tr.since = tick;
      if (joined && prev.k && prev.rows[prev.n - 1][ROW] >= 0.99) { tr.since = prev.since; tr.wayIn = prev.wayIn; }
      // A stretch that was only partly his stays underneath the new one.
      else if (joined) tr.over = prev;
    }
    return tr;
  };
  const cache = new Map();
  const buf = (tr) => { let c = cache.get(tr); if (!c) cache.set(tr, (c = { a: new Pose(tr.build), b: new Pose(tr.build) })); return c; };
  const D = { rot: new Float32Array(NB * 4), pelvis: [0.5, 0.5, 0.5], socket: [0.5, 0.5, 0.5] }, at0 = [0.5, 0.5, 0];
  const decode = (tr, row, P) => {
    P.k = tr.k;
    for (let i = 0; i < NB * 4; i++) D.rot[i] = row[i];
    for (let i = 0; i < 3; i++) { D.pelvis[i] = row[112 + i]; D.socket[i] = row[115 + i]; }
    at0[0] = row[118]; at0[1] = row[119];
    fromLocal(P, D, at0, row[120]);
    return P;
  };
  return {
    scale, tracks, deadAt: null,
    get end() { return last / HZ; },
    tick(i) { last = Math.max(last, i); },
    // meta: { key, kind, role, partner }. `share` is the weight left on the way out.
    // `under()`, if given, is the pose underneath. It is read now and then
    // on the way in and out to settle which way round each bone blends.
    pose(tick, id, meta, P, share = 1, under = null) {
      const tr = begin(id, meta, tick), j = tr.n;
      tr.build = P.build; tr.k = P.k;
      toLocal(P, L);
      const row = new Float32Array(ROW + 1);
      row.set(L.rot); row.set(L.pelvis, 112); row.set(L.socket, 115); row[118] = L.x; row[119] = L.y; row[120] = L.yaw; row[121] = share;
      if (under) {
        const age = tick - tr.since, U = (age === 0 || age === MIDWAY) && j < INTO ? under() : null;
        if (U) tr.wayIn = blendWay(U, P);
        if (share < 1 && !tr.settled && !(tr.wayIn && age < INTO)) {
          tr.wayOut ??= j;
          if (!tr.way || share <= 0.5) { const V = under(); if (V) { tr.way = blendWay(V, P); tr.settled = share <= 0.5; } }
        }
      }
      tr.rows.push(row); tr.n++;
      return tr;
    },
    // Holds the pose just recorded for `id`, and whatever it is blended
    // with, `dx, dy` off its spot.
    aside(id, dx, dy) {
      const tr = open.get(id);
      if (tr && !tr.edit && tr.n) (tr.aside ||= [])[tr.n - 1] = [dx, dy];
    },
    edit(tick, id, meta, e) {
      const tr = begin(id, meta, tick);
      tr.edit = e.role; tr.kind = meta.kind; tr.partner = meta.partner;
      tr.rows.push(Float32Array.from(FIELDS, (f) => e[f] ?? (f === "tz" ? 1.15 : 0))); tr.n++;
    },
    // Map id -> { pose | edit, w, kind, role, partner } at `sec` seconds,
    // blended between the two ticks around it. `over` is what was on him
    // before and is still fading from under a fresh takeover. With `soft`,
    // an ending cut short at full weight eases away.
    at(sec, soft = false, cross = 18) {
      const out = new Map(), x = sec * HZ, i = Math.floor(x + 1e-6), f = Math.max(0, x - i);
      const editOf = (tr, A, C = A, g = 0) => { const e = { role: tr.edit }; FIELDS.forEach((k, n) => { e[k] = lerp(A[n], C[n], g); }); return e; };
      const following = (tr) => {
        if (tr.next === undefined) { const u = tracks.find((q) => q.id === tr.id && q.from === tr.from + tr.n); if (u || open.get(tr.id) !== tr) tr.next = u || null; return u; }
        return tr.next;
      };
      for (const tr of tracks) {
        let j = i - tr.from;
        if (j < 0) continue;
        let tail = 1;
        if (j >= tr.n && !tr.holds) {
          if (!soft || j >= tr.n + TAIL || tr.from + tr.n > last || following(tr)) continue;
          const Z = tr.rows[tr.n - 1];
          if (tr.edit ? Z[0] < 0.05 && Math.hypot(Z[5], Z[6]) < 0.05 : Z[ROW] < 0.05) continue;
          tail = 1 - smoother((x - tr.from - tr.n + 1) / TAIL);
        }
        if (out.has(tr.id) && out.get(tr.id).from > tr.from) continue;
        j = Math.min(j, tr.n - 1);
        const end = j === tr.n - 1 && !tr.holds;
        const next = end && tail === 1 ? following(tr) : null;
        const A = tr.rows[j];
        // Blend on into the stretch that follows where the two agree.
        const C = next && !!next.edit === !!tr.edit && (tr.edit ? next.edit === tr.edit : !next.over && next.k === tr.k && next.build === tr.build) ? next.rows[0] : tr.rows[Math.min(j + 1, tr.n - 1)];
        const g = C === A || f < 1e-6 ? 0 : f;
        const lone = end && !next && !soft;
        const o = { age: (x - tr.since) / HZ, from: tr.from, kind: tr.kind, role: tr.role, partner: tr.partner, clip: tr.clip || null, w: 1 };
        if (tr.edit) {
          o.edit = editOf(tr, A, C, g);
          // Fade across the ends of the stretch.
          const fade = lone ? 1 - f : tail;
          if (fade < 1) for (const k of ["w", "reach", "dx", "dy"]) o.edit[k] *= fade;
        } else {
          const c = buf(tr);
          decode(tr, A, c.a);
          o.pose = g ? blendPose(c.a, c.a, decode(tr, C, c.b), g) : c.a;
          o.w = lerp(A[ROW], C[ROW], g) * tail;
          o.way = tr.way && j + (g ? 1 : 0) >= tr.wayOut ? tr.way : tr.wayIn;
          if (tr.aside) {
            // Carries on into whatever follows, an edit included.
            const P0 = tr.aside[j] || NONE;
            const P1 = (!end ? tr.aside[j + 1] : !next ? P0 : next.edit ? [next.rows[0][5], next.rows[0][6]] : next.aside && next.aside[0]) || NONE;
            const h = end && !next ? 0 : f;
            if (P0 !== NONE || P1 !== NONE) o.aside = [lerp(P0[0], P1[0], h) * tail, lerp(P0[1], P1[1], h) * tail, 0];
          }
          if (lone) o.w *= 1 - f;
          if (tr.over && x - tr.from < cross) {
            const u = tr.over, Z = u.rows[u.n - 1];
            o.over = u.edit ? { edit: editOf(u, Z) } : { from: u.from, pose: decode(u, Z, buf(u).a), w: Z[ROW], age: (u.from + u.n - 1 - u.since) / HZ, way: u.way || u.wayIn };
          }
        }
        out.set(tr.id, o);
      }
      return out;
    },
    clear() { this.deadAt = null; tracks.length = 0; open.clear(); cache.clear(); last = -1; },
  };
}
