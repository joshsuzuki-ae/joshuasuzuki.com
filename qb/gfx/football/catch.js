// The end of a throw: bending into the hands that reach for it, coming
// down to held size, and carrying on into the grip of whoever took it.
// `c` is described in stage.js.
import { clamp, smooth, sub, mix, along } from "./flight.js";
import { growShare, eyesSize, reachBend, contestShare, bendShare } from "./handling.js";
import { contestAim, contestBend } from "./contest-aim.js";
import { LENGTH, gapOf, midOf } from "./stage.js";
import { heldLength, broadcastBall } from "./ball-size.js";
import { outsideFlight, eyesFlight, catchOver } from "./ball-size-ease.js";

export function createCatch() {
  return {
    reset() {},

    // Once a frame in flight, before the path is read. Sets shot.bend and
    // returns the seconds over which that bend comes in.
    // F: { since, t, tt, span, left, eyesThrow, flip, base(tt), tid, thrownAway, rh, end }
    aim(c, shot, F) {
      const { d, ctx, info, scale, dt } = c;
      const { left, span, tid, thrownAway, rh, end } = F;
      const duel = contestAim(c, shot, F);
      if (duel) return duel;
      const over = Math.min(0.22, span * 0.5);
      const velIt = (it) => (it.v ? [it.v[0], it.v[1], 0] : d.loose ? [0, 0, 0] : [it.p.vx || 0, it.p.vy || 0, 0]);
      const offEnd = (it, w, k) => Math.hypot(it.x + w[0] * left * k - end[0], it.y + w[1] * left * k - end[1]);
      // Into the hands reaching for it, whatever comes of it.
      if (left < over + 0.05 && tid && !thrownAway) {
        // Hands that go out late say ahead where they will meet it.
        const aimOf = (o) => (o && o.catcher && o.catcher.mode === "go" && o.catcher.aim) || null;
        const toward = (h, w, k, aim) => { const m = aim || midOf(h); return reachBend(sub([m[0] + w[0] * left * k, m[1] + w[1] * left * k, m[2]], end), 0.6 * scale); };
        const it = rh && rh.hands ? c.item(tid) : null, m = it && c.man(tid);
        let want = [0, 0, 0], mine = 3;
        const aim = aimOf(m);
        if (it && (aim || rh.kind === "catch" || (m && m.intent && String(m.intent.key || "").endsWith(":catch")) || gapOf(rh.hands[0], rh.hands[1]) < 0.4 * scale)) {
          const w = velIt(it);
          want = toward(rh, w, 1, aim); mine = offEnd(it, w, 1) / scale;
        }
        // A defender in the way, whom the viewer can see, takes a share.
        let his = 1.4, rival = null, rw = null;
        for (const q of d.list) {
          if (q.p.side !== "D" || !Number.isFinite(q.x) || (q.p.rush && q.p.rush.phase !== "dropped")) continue;
          const w = velIt(q), far = offEnd(q, w, 0.6) / scale;
          if (far < his && !(ctx.unseen && ctx.unseen(q.p))) { his = far; rival = q; rw = w; }
        }
        if (rival) {
          const dh = info.get(rival.p.id), dm = c.man(rival.p.id);
          const up = dh && dh.hands && ((dm && dm.reach && dm.reach.on) || gapOf(dh.hands[0], dh.hands[1]) < 0.4 * scale);
          want = mix(want, up ? toward(dh, rw, 0.8, aimOf(dm)) : [0, 0, 0], contestShare(mine, his));
        }
        shot.bend = shot.aiming ? mix(shot.bend, want, 1 - Math.exp(-dt * 28)) : want;
        shot.aiming = true;
      }
      return over;
    },

    // The drawn point `tt` seconds into the throw.
    path(c, shot, F, over, tt) {
      const p = along(F.base(tt), shot.bend, (shot.duel && !shot.duelLate ? contestBend : bendShare)(c.b.T - tt, over));
      p[2] = Math.max(0.12, p[2]);
      return p;
    },

    // Drawn length in flight. It comes down to held size only where
    // someone can take it.
    size(c, shot, F, over, at) {
      const { d, qb, scale, ballK, full, view, dt, away, readable } = c;
      const { tt, span, left, eyesThrow, tid, thrownAway, rh, end } = F;
      if (shot.old === undefined) shot.old = broadcastBall(ballK, scale);
      // From the eye it stays sized that way however far the camera follows.
      if (shot.inside === undefined) shot.inside = eyesThrow;
      const inside = !shot.old && shot.inside && c.eyesId !== null;
      let s1 = rh && rh.ballSize ? rh.ballSize : heldLength(eyesThrow ? scale : ballK, scale);
      // The hands waiting for it were sized while it was enlarged in flight.
      if (!shot.old && tid !== c.eyesId) s1 = Math.min(s1, heldLength(scale, scale));
      if (left < (shot.old ? over + 0.1 : Math.max(over + 0.1, 0.7))) {
        let near = 9;
        for (const it of d.list) {
          if (it.p === qb || !Number.isFinite(it.x)) continue;
          const w = it.v ? [it.v[0], it.v[1]] : d.loose ? [0, 0] : [it.p.vx || 0, it.p.vy || 0];
          near = Math.min(near, Math.hypot(it.x + w[0] * left - end[0], it.y + w[1] * left - end[1]));
        }
        const want = tid && !thrownAway ? 1 - smooth((near / scale - 1.6) / 0.8) : 0;
        if (!shot.old && shot.taken === undefined && !c.fresh && left < span - 0.05) shot.taken = 1;
        shot.taken = shot.taken === undefined ? want : shot.taken + (want - shot.taken) * (1 - Math.exp(-dt * (shot.old ? 20 : 8)));
      }
      const taken = shot.taken === undefined ? 1 : shot.taken;
      if (!shot.old) return inside ? eyesFlight(c, shot, F, at, s1, taken) : outsideFlight(c, shot, F, at, s1, taken);
      if (eyesThrow) {
        const top = Math.max(shot.s0, LENGTH * Math.max(ballK, 1.5 * scale));
        const d0 = away(at);
        const size = shot.s0 + (readable(eyesSize(shot.s0, top, d0), at, true) - shot.s0);
        // Far off it stays readable; the catch takes up the rest.
        const keep = 1 - taken * (1 - clamp((d0 - 5) / 15) * 0.75);
        const down = 1 - smooth(1 - left / Math.min(0.2, span * 0.6));
        const low = shot.s0 + (s1 - shot.s0) * smooth(tt / Math.min(span, 0.35)) * smooth(span / 0.5);
        return low + (size - low) * (keep + (1 - keep) * down);
      }
      // A true-size ball is a speck from far off.
      const fly = Math.max(full, LENGTH * scale * (1 + 0.3 * smooth((away(at) - 10) / 20)));
      const top = readable(fly, at, false);
      const g = growShare(tt, span);
      // Seen small, it keeps more of its size into the hands.
      const seenPx = (top * view.perYard) / Math.max(1, away(at));
      const keep = 0.7 * (1 - smooth((seenPx / view.pxH - 0.012) / 0.02));
      const low = tt < span / 2 ? shot.s0 : s1 + (Math.max(top, s1) - s1) * Math.max(keep, 1 - taken) * smooth((tt - span / 2) / (span / 2));
      return low + (Math.max(top, low) - low) * g;
    },

    // Every frame in flight, after the other stages. Returns `out` or a
    // replacement.
    fly(c, shot, F, out) { return out; },

    // The first frame in the catcher's hands. shot may be null.
    // Returns { take, entry } as hands.js describes.
    arrival(c, shot, out, hv) {
      const { last, dt, scale, inEyes } = c;
      // It met him partway through the frame, at the end of its flight.
      const met = shot && shot.end && shot.left <= dt + 0.02 && gapOf(last.at, shot.end) < 1.5;
      const from = met ? shot.end : last.at, gap = gapOf(from, out.at);
      const entry = { over: clamp(0.1 + gap * 0.12, 0.11, 0.2), sizeOver: 0.3, vel: sub(last.vel || [0, 0, 0], hv), give: 0.08 * scale, place: gap < 3.5, hv };
      if (shot && shot.old === false) entry.sizeOver = catchOver(last.size, out.size, 0.3);
      if (met) { entry.from = from; entry.ago = clamp(dt - shot.left, 0, dt); }
      return { take: { over: 0.22, wait: 0.05, keep: inEyes ? 0.6 : 1 }, entry };
    },

    // Every held frame after a catch, before it is settled.
    // h: { out, hv, changed, entry, taking }. May adjust them or c.o.
    after() {},
  };
}
