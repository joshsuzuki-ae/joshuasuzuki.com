// Route running, cuts and coverage.
// See index.js for the hooks a layer may have.
import { clamp, wrap, smooth, qaxis, damp, qrot } from "../locomotion/math.js";
import { forwardBone, rotateGlobal } from "../locomotion/rig.js";
import { createSteerInput } from "../locomotion/steer.js";

const LINE = new Set(["OL", "DL", "EDGE", "QB"]);
const toward = (v, goal, up, down) => clamp(goal, v - down, v + up);

// Whether this layer has a say in how he moves.
function mine(m, F) {
  const p = m.it.p, s = F.play;
  if (!m.anim || m.intent.eyes || p === s.qb || LINE.has(p.pos)) return false;
  if (p.side === "D") return !(p.rush && p.rush.phase !== "dropped") || s.phase === "yac" || s.phase === "dead";
  const r = p.route;
  return !(p.block || p.screenBlock || (r && (r.block || r.stalk)) || p.status === "blocking") || s.carrier === p.id;
}

export default function create() {
  const men = new WeakMap();
  const of = (m) => {
    let o = men.get(m);
    if (!o) men.set(m, (o = { inp: createSteerInput(), give: 0, side: 0, look: 0, watch: 0, fresh: true, chest: 0, head: 0, cv: 0, hv: 0, snap: false, set0: 0, set1: 0 }));
    return o;
  };
  return {
    intent(m, F, dt, cut) {
      if (!mine(m, F)) return;
      const o = of(m);
      if (cut) o.fresh = true;
      if (m.intent.legs && !m.layer && m.intent.speed > 0.8) m.layer = "loco";
    },
    loco(m, inp, F, dt) {
      const o = of(m), T = o.inp, I = m.intent, p = m.it.p, s = F.play, a = m.anim;
      inp.steer = T;
      if (!mine(m, F) || s.phase === "presnap") { T.on = false; o.fresh = true; return; }
      const fresh = o.fresh || !a.started || !T.on;
      o.fresh = false;
      const cover = p.side === "D", dead = s.phase === "dead", R = m.reach;
      T.on = true; T.cover = cover;
      T.hold = dead && !m.it.v;
      const game = R ? wrap(I.face - R.turned) : I.face;
      // What he watches: where the simulation looks, for a defender.
      let watch = cover && Number.isFinite(p.facing) ? p.facing : game;
      if (dead) watch = fresh ? game + (m.it.pose.look || 0) : o.watch;
      o.watch = T.watch = watch;

      // Hand him back to the game's facing wherever another body meets his.
      const ti = s.throwInfo;
      const target = !cover && ti && ti.targetId === p.id && !ti.throwaway && (s.phase === "air" || dead);
      const yieldTo = !I.legs || !!I.over || !!m.it.v || target || (m.owned > 0 && !m.over) || m.leaving > 0 || (I.ball.on && I.hands.world > 0);
      let give = yieldTo ? 1 : 0;
      if (R && (R.on || R.open > 0 || R.took >= 0)) give = Math.max(give, R.on ? 1 : smooth(0, 0.6, R.open));
      o.give = fresh ? give : toward(o.give, give, dt / 0.2, dt / 0.35);
      T.give = smooth(0, 1, o.give);
      T.press = cover && s.phase === "air" ? 1 : 0;

      // Open toward the nearest man he may be covering.
      T.open = 0;
      if (cover && !dead && a.steer.way !== 0) {
        let best = 12 * 12, bx = 0, by = 0;
        for (let i = 0; i < F.items.length; i++) {
          const it = F.items[i], q = it.p;
          if (q.side !== "O" || q === s.qb || q.pos === "OL") continue;
          const dx = it.x - I.x, dy = it.y - I.y, d = dx * dx + dy * dy;
          if (d < best) { best = d; bx = dx; by = dy; }
        }
        if (best < 144) { const to = wrap(Math.atan2(by, bx) - a.heading); if (Math.abs(to) > 0.15 && Math.abs(to) < 2.9) T.open = Math.sign(to); }
        if (!T.open) T.open = Math.sign(wrap(Math.atan2(0, 26.65 - I.x) - a.heading)) || 0;
      }

      // Shoulders and head stay on what he watches.
      const S = a.steer;
      const own = cover ? 1 - T.give : S.live && !S.own ? 1 - T.give : 0;
      o.look = fresh ? own : toward(o.look, own, dt / 0.25, dt / 0.2);
      if (o.look <= 0) { o.side = 0; o.chest = I.chest; o.head = I.look; o.cv = 0; o.hv = 0; return; }
      o.snap = fresh && !a.started;
      if (!o.snap) aim(o, m, a.heading + a.face.v * Math.min(dt, 0.05), dt, fresh);
      const k = smooth(0, 1, o.look);
      o.set0 = I.chest += (o.chest - I.chest) * k; o.set1 = I.look += (o.head - I.look) * k;
      // These turns are eased here already, so the core's own easing (half
      // life 0.05 s) is taken out: it would leave the shoulders behind a flip.
      if (m.dressed && !m.fresh && dt > 0) {
        const e = damp(0.05, dt);
        m.chest += (o.chest - (m.chest + (I.chest - m.chest) * e)) * k;
        m.look += (o.head - (m.look + (clamp(I.look, -1.3, 1.3) - m.look) * e)) * k;
      }
    },
    run(m, F, dt) {
      const o = men.get(m);
      if (!o || !o.snap) return;
      // Cut in mid-play: the heading was only chosen as he was stepped.
      o.snap = false;
      const I = m.intent;
      aim(o, m, m.anim.heading, dt, true);
      if (I.chest !== o.set0 || I.look !== o.set1) return; // a later layer has them
      const k = smooth(0, 1, o.look);
      const dc = (o.chest - m.chest) * k, dl = (o.head - m.look) * k;
      if (Math.abs(dc) + Math.abs(dl) < 2e-3) return;
      m.chest += dc; m.look += dl;
      const q = m.run.q, rig = m.sk.rig, fk = m.runFk, s = m.run.s;
      for (let b = 2; b < 28; b++) {
        forwardBone(rig, q, fk, b);
        if (b <= 6) { qaxis(R, 0, 0, 1, 0, b <= 4 ? dc / 3 : dl * (b === 5 ? 0.4 : 0.6)); rotateGlobal(m.run, fk, b, R); forwardBone(rig, q, fk, b); }
      }
      if (s) { qrot(fk.gp, 81, fk.gq, 80, s[0], s[1], s[2]); fk.gp[81] += fk.gp[60]; fk.gp[82] += fk.gp[61]; fk.gp[83] += fk.gp[62]; }
    },
  };
}

const R = new Float64Array(4);
// Eases how far chest and head turn from heading `head` toward what he watches.
function aim(o, m, head, dt, snap) {
  const a = m.anim, S = a.steer, T = o.inp, v = m.intent.speed / m.frame.k;
  let round = wrap(o.watch - head);
  if (snap) o.side = 0;
  // Over the same shoulder while it stays behind him.
  if (S.live && S.flip && !snap) o.side = -S.flip;
  if (o.side && round * o.side < -2.0) round += o.side * 2 * Math.PI;
  else if (Math.abs(round) > 0.4 && !(S.flip && !snap)) o.side = Math.sign(round);
  const on = smooth(0.8, 1.8, v), fast = smooth(6, 9, v);
  // At a full sprint he looks where he runs more than behind him.
  const most = (T.cover ? 0.55 : 0.45) * (1 - 0.4 * fast);
  const twist = a.body.warp.x * a.body.keep.x; // what the warp already turns the chest back
  const chest = clamp(clamp(round * 0.45, -most, most) + twist * 0.4, -0.6, 0.6) * on;
  const look = clamp(round - chest, -1.05, 1.05) * on * (1 - 0.15 * fast);
  if (snap) { o.chest = chest; o.head = look; o.cv = o.hv = 0; return; }
  // The shoulders and head hold their line in the world as the hips turn
  // under them; any other change, such as to the other shoulder, is eased.
  const h = Math.min(dt, 0.05);
  if (!(h > 0)) return;
  const under = -a.face.v * h;
  o.chest += clamp(under, Math.min(0, chest - o.chest), Math.max(0, chest - o.chest));
  o.head += clamp(under, Math.min(0, look - o.head), Math.max(0, look - o.head));
  o.cv += clamp(clamp((chest - o.chest) * 14, -5, 5) - o.cv, -50 * h, 50 * h); o.chest += o.cv * h;
  o.hv += clamp(clamp((look - o.head) * 16, -9, 9) - o.hv, -90 * h, 90 * h); o.head += o.hv * h;
}
