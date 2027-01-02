// Everything contact did in one play, kept tick by tick so that any
// moment can be shown again in any order. The simulation's replay tape
// carries no block history, so this is what replays and scrubbing read.
import { Pose, B, NB, SIDES, toLocal, fromLocal, blendPose, fwdOf, blendWay } from "./rig.js";
import { lerp, smoother } from "./math.js";
import { own3 } from "./scratch.js";
import { createTape } from "./tape.js";
import { hypot2 } from "../../../js/gameday/hypot.js";

const HZ = 60;
const FADES = ["w", "reach", "dx", "dy"];
const INTO = 24, MIDWAY = 9; // ticks a takeover may be eased in over, and halfway
const NONE = [0, 0];
const TAIL = 24; // ticks given to an ending that was cut short
const FIELDS = ["w", "tx", "ty", "tz", "reach", "dx", "dy"];

// Where a body is drawn, in world yards.
const HEAD_AT = [0, 0.06, 0.04], CHEST_AT = [0, 0.2, 0], SL = SIDES[0], SR = SIDES[1];
const flat = (p, c) => hypot2(p[0] - c[0], p[1] - c[1]);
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
function editOf(tr, A, C = A, g = 0) {
  const e = { role: tr.edit, w: 0.5, tx: 0.5, ty: 0.5, tz: 0.5, reach: 0.5, dx: 0.5, dy: 0.5 };
  e.w = lerp(A[0], C[0], g); e.tx = lerp(A[1], C[1], g); e.ty = lerp(A[2], C[2], g); e.tz = lerp(A[3], C[3], g);
  e.reach = lerp(A[4], C[4], g); e.dx = lerp(A[5], C[5], g); e.dy = lerp(A[6], C[6], g);
  return e;
}

export function createRecording(scale = 1) {
  const tracks = [], open = new Map(), L = { rot: new Float32Array(NB * 4), pelvis: [0, 0, 0], socket: [0, 0, 0] };
  let last = -1;
  const tape = createTape(); // a pose track's rows are places on it
  const begin = (id, meta, tick) => {
    let tr = open.get(id);
    if (tr && (tr.key !== meta.key || tr.from + tr.n !== tick)) tr = null;
    if (!tr) {
      const prev = open.get(id);
      tr = makeTrack(id, tick, meta); tracks.push(tr); open.set(id, tr);
      // When he was first taken over, across stretches that join.
      const joined = prev && prev.n && prev.from + prev.n === tick;
      tr.since = tick;
      if (joined && prev.k && tape.weight(prev.rows[prev.n - 1]) >= 0.99) { tr.since = prev.since; tr.wayIn = prev.wayIn; }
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
    const yaw = tape.get(row, D, at0);
    fromLocal(P, D, at0, yaw);
    return P;
  };
  const following = (tr) => {
    if (tr.next === undefined) { const u = tracks.find((q) => q.id === tr.id && q.from === tr.from + tr.n); if (u || open.get(tr.id) !== tr) tr.next = u || null; return u; }
    return tr.next;
  };
  return {
    scale, tracks, deadAt: null,
    // With `layer`, a sidestep begun while a cut-short set eases away is
    // handed on with that pose as `onto`, and does not cut the ease short.
    layer: false,
    get end() { return last / HZ; },
    get bytes() { return tape.bytes; },
    tick(i) { last = Math.max(last, i); },
    // meta: { key, kind, role, partner }. `share` is the weight left on the way out.
    // `under()`, if given, is the pose underneath. It is read now and then
    // on the way in and out to settle which way round each bone blends.
    pose(tick, id, meta, P, share = 1, under = null) {
      const tr = begin(id, meta, tick), j = tr.n;
      tr.build = P.build; tr.k = P.k;
      toLocal(P, L);
      const row = tape.put(L, share, j ? tr.rows[j - 1] : -1);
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
    // `carried`: the same offset runs on through whatever comes before and after.
    aside(id, dx, dy, carried = false) {
      const tr = open.get(id);
      if (tr && !tr.edit && tr.n) { (tr.aside ||= [])[tr.n - 1] = [dx, dy]; if (carried) tr.carried = true; }
    },
    // Moves the edit just recorded for `id` further off.
    nudge(id, tick, dx, dy) {
      const tr = open.get(id);
      if (tr && tr.edit && tr.from + tr.n === tick + 1) { const r = tr.rows[tr.n - 1]; r[5] += dx; r[6] += dy; tr.carried = true; }
    },
    edit(tick, id, meta, e) {
      const tr = begin(id, meta, tick);
      if (tr.n && (tr.kind !== meta.kind || tr.partner !== meta.partner)) (tr.kinds ||= [{ j: 0, kind: tr.kind, partner: tr.partner }]).push({ j: tr.n, kind: meta.kind, partner: meta.partner });
      tr.edit = e.role; tr.kind = meta.kind; tr.partner = meta.partner;
      const row = new Float32Array(7);
      for (let i = 0; i < 7; i++) row[i] = e[FIELDS[i]] ?? (i === 3 ? 1.15 : 0);
      tr.rows.push(row); tr.n++;
    },
    // Map id -> { pose | edit, w, kind, role, partner } at `sec` seconds,
    // blended between the two ticks around it. `over` is what was on him
    // before and is still fading from under a fresh takeover. With `soft`,
    // an ending cut short at full weight eases away.
    at(sec, soft = false, cross = 18) {
      const out = new Map(), x = sec * HZ, i = Math.floor(x + 1e-6), f = Math.max(0, x - i);
      for (const tr of tracks) {
        let j = i - tr.from;
        if (j < 0) continue;
        let tail = 1;
        if (j >= tr.n && !tr.holds) {
          if (!soft || j >= tr.n + TAIL || tr.from + tr.n > last || (following(tr) && !(tr.carried && tr.aside && following(tr).edit))) continue;
          const Z = tr.rows[tr.n - 1];
          if (tr.edit ? Z[0] < 0.05 && hypot2(Z[5], Z[6]) < 0.05 : tape.weight(Z) < 0.05) continue;
          tail = 1 - smoother((x - tr.from - tr.n + 1) / TAIL);
        }
        const was = out.get(tr.id);
        if (was && was.from > tr.from) continue;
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
          // What the edit was for at that moment, where the play asks for it.
          if (tr.kinds && this.asWas) {
            let K = tr.kinds[0];
            for (const q of tr.kinds) if (q.j <= j) K = q;
            o.kind = K.kind; o.partner = K.partner;
          }
          // Fade across the ends of the stretch.
          const fade = lone ? 1 - f : tail;
          if (fade < 1) for (const k of FADES) o.edit[k] *= fade;
        } else {
          const c = buf(tr);
          decode(tr, A, c.a);
          o.pose = g ? blendPose(c.a, c.a, decode(tr, C, c.b), g) : c.a;
          o.w = lerp(tape.weight(A), tape.weight(C), g) * tail;
          o.way = tr.way && j + (g ? 1 : 0) >= tr.wayOut ? tr.way : tr.wayIn;
          if (tr.steps) o.steps = tr.steps;
          if (tr.fade) o.fade = tr.fade;
          if (tr.aside) {
            // Carries on into whatever follows, an edit included.
            const P0 = tr.aside[j] || NONE;
            const P1 = (!end ? tr.aside[j + 1] : !next ? P0 : next.edit ? [next.rows[0][5], next.rows[0][6]] : next.aside && next.aside[0]) || NONE;
            const h = end && !next ? 0 : f;
            if (P0 !== NONE || P1 !== NONE) o.aside = [lerp(P0[0], P1[0], h) * tail, lerp(P0[1], P1[1], h) * tail, 0];
            if (tr.carried && next && next.edit) o.aside = [P0[0], P0[1], 0];
          }
          if (lone) o.w *= 1 - f;
          if (tr.over && x - tr.from < cross) {
            const u = tr.over, Z = u.rows[u.n - 1];
            o.over = u.edit ? { edit: editOf(u, Z) } : { from: u.from, pose: decode(u, Z, buf(u).a), w: tape.weight(Z), age: (u.from + u.n - 1 - u.since) / HZ, way: u.way || u.wayIn };
            if (tr.carried && u.edit && tr.aside[0]) o.over.edit.dx = o.over.edit.dy = 0;
          }
        }
        if (this.layer) {
          if (was && was.tail && o.edit && (tr.kind === "space" || was.carried)) { was.onto = o.edit; continue; }
          if (o.pose && tail < 1 && (tr.kind === "set" || (tr.carried && following(tr)))) { o.tail = true; if (tr.carried && following(tr)) { o.carried = true; o.aside = null; } }
        }
        out.set(tr.id, o);
      }
      return out;
    },
    clear() { this.deadAt = null; this.layer = false; this.asWas = false; tracks.length = 0; open.clear(); cache.clear(); tape.clear(); last = -1; },
  };
}
