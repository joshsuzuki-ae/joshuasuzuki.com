// Route running, cuts and coverage.
// See index.js for the hooks a layer may have.
import { clamp, wrap, smooth, qaxis, damp, qrot } from "../locomotion/math.js";
import { forwardBone, rotateGlobal } from "../locomotion/rig.js";
import { createSteerInput } from "../locomotion/steer.js";
import { createBreakHint, routeBreak } from "../route.js";
import { createFreeMind, freeMind } from "../free-animation.js";
import { measured } from "../sim-read.js";

const LINE = new Set(["OL", "DL", "EDGE", "QB"]);
const HEAVY = { TE: 1, FB: 1, LB: 0.8, RB: 0.5, S: 0.3, WR: 0.1, CB: 0 };
const SLOT = { X: 0, Z: 1, H: 2, Y: 3, RB: 4, F: 5, LCB: 6, RCB: 7, FS: 8, SS: 9, MIKE: 10, WILL: 11, NB: 12, SAM: 13, DIME: 14 };
// The way of running this layer gives `p`, for a layer that takes him over in mid-stride.
export function keepStyle(T, p) { T.heavy = HEAVY[p.pos] ?? 0.3; T.slot = SLOT[p.label] ?? -1; }
// Whether a screen or stalk route, which has no planned breaks, runs on the
// measured body too (sim/screen-play.js). Option screens, RPOs, zone reads
// and shovels keep the earlier legs.
function screenLegs(r, s) {
  if (s.screen && s.screen.option) return false;
  if (r.legal) return !!(s.screen && s.screen.kind);
  if (r.block || (r.key !== "screen" && r.key !== "bubble" && r.key !== "stalk")) return false;
  const d = s.drop;
  return !d || !!d.run || !(d.rpo || d.option || d.shovel);
}
// Whether he moves on the measured body, which slows and turns more gently.
// Option screens, the scramble drill and a chase after the quarterback keep
// the earlier legs inside such a snap.
function softLegs(p, s) {
  if (!measured(s)) return false;
  const A = p.attrs;
  if (A && A.body !== undefined && A.body !== 2) return false;
  // After the whistle the run-out brakes as it always did.
  if (s.phase === "dead") return false;
  if (s.phase === "yac") return !(s.carrier && s.qb && s.carrier === s.qb.id);
  const sc = s.scramble, drill = !!sc && (!Number.isFinite(sc.t0) || s.t - sc.t0 > 0.3);
  if (p.side === "D") return !(drill && (s.free || s.qbRunner));
  if (drill) return false;
  const r = p.route;
  return !(r && A && A.was && !r.run && !p.breaks) || screenLegs(r, s);
}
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
    if (!o) men.set(m, (o = { inp: createSteerInput(), give: 0, side: 0, look: 0, watch: 0, fresh: true, chest: 0, head: 0, cv: 0, hv: 0, snap: false, set0: 0, set1: 0, far: createBreakHint(), lead: 0, was: 0, owed: null }));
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
      // How far a catch has his body, where that layer keeps its own account.
      const C = m.catcher && m.catcher.mode ? m.catcher : null, live = C ? C.live ?? 1 : 0;
      const taken = C ? clamp(Math.max(C.body || 0, C.hands || 0) * live, 0, 1) : 0;
      T.on = true; T.cover = cover; T.soft = softLegs(p, s);
      // Whoever turns him after the whistle has his heading.
      const led = dead && !!(m.react && m.react.mode && m.react.steer) && !I.why;
      T.hold = dead && !m.it.v && !led;
      const game = R ? wrap(I.face - R.turned) : I.face;
      // What he watches: where the simulation looks, for a defender.
      let watch = cover && Number.isFinite(p.facing) ? p.facing : game;
      if (dead) watch = fresh ? game + (m.it.pose.look || 0) : o.watch;
      // A freely scrambled quarterback draws defenders' eyes, and a
      // receiver who has slowed turns back toward him.
      let minds = 0;
      if (s.free && !dead) {
        const mind = (o.mind ||= createFreeMind());
        const turn = freeMind(mind, s, p, watch, dt, fresh);
        if (mind.w > 0) {
          minds = smooth(0, 1, mind.w);
          if (cover) watch += turn;
          else {
            const v = I.speed / m.frame.k, most = 2.4 - 2.0 * smooth(1.5, 5, v);
            const slow = 1 - smooth(4, 7, v);
            inp.face += clamp(turn * 0.8, -most, most) * slow * (1 - o.give);
            watch += turn;
          }
        }
      }
      o.watch = T.watch = watch;

      // Hand him back to the game's facing wherever another body meets his.
      const ti = s.throwInfo;
      const target = !cover && ti && ti.targetId === p.id && !ti.throwaway && (s.phase === "air" || dead);
      const yieldTo = !I.legs || !!I.over || !!m.it.v || target || (m.owned > 0 && !m.over) || m.leaving > 0 || (I.ball.on && I.hands.world > 0);
      let give = yieldTo ? 1 : 0;
      if (R && (R.on || R.open > 0 || R.took >= 0)) give = Math.max(give, R.on || R.took >= 0 ? 1 : smooth(0, 0.6, R.open));
      if (C) give = Math.max(give, C.mode === "go" && !C.lane && C.left >= 0 ? 1 - smooth(0.45, 0.8, C.left) : C.mode === "held" ? 1 : smooth(0, 0.5, taken));
      o.give = led ? 1 : fresh ? give : toward(o.give, give, dt / 0.2, dt / 0.35);
      T.give = smooth(0, 1, o.give);
      T.close = led || !!C || !!(R && (R.on || R.open > 0 || R.took >= 0));
      T.press = cover && s.phase === "air" ? 1 : 0;
      strive(o, m, inp, F, dt, fresh, cover, dead, yieldTo, taken);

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
      const own = cover ? 1 - T.give : S.live && !S.own ? 1 - T.give : minds ? minds * (1 - T.give) : 0;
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

// How much effort and style he shows, and what he shows it for.
function strive(o, m, inp, F, dt, fresh, cover, dead, yieldTo, taken) {
  const T = o.inp, I = m.intent, p = m.it.p, s = F.play, R = m.reach, a = m.anim;
  const carry = !!I.ball.on;
  // The first steps belong to the stance, though a defender's backpedal is
  // mostly over by then; a catch, a block and the whistle belong to others.
  let w = dead || !I.legs || m.it.v || (m.owned > 0 && !m.over) || m.leaving > 0 ? 0 : cover ? smooth(0.2, 0.6, s.t) : smooth(0.5, 0.9, s.t);
  if (R && (R.on || R.open > 0 || R.took >= 0)) w *= R.on || R.took >= 0 ? 0 : 1 - smooth(0, 0.5, R.open);
  if (taken > 0) w *= 1 - smooth(0.1, 0.6, taken);
  if (I.over === "upper" && !carry) w *= 0.5;
  // Bracing for a hit, or reaching for one, has its own posture.
  const brace = m.owned > 0 && m.over && m.took && m.took.kind !== "space" ? smooth(0.3, 0.8, m.mix) : 0;
  T.effort = w * (1 - 0.3 * brace);
  T.arms = I.over || I.hands.meet > 0 || I.hands.world > 0 || I.hands.pin > 0 || I.ball.both > 0.2 || (R && R.w > 0) || taken > 0.02 ? 0 : 1 - 0.8 * brace;
  T.carry = carry;
  T.style = (m.seed * 131 + (p.num | 0) * 7919) | 0 || 1;
  keepStyle(T, p);
  T.threat = 0;
  if (carry && w > 0) {
    let best = 36;
    for (let i = 0; i < F.items.length; i++) {
      const it = F.items[i];
      if (it.p.side === p.side) continue;
      const dx = it.x - I.x, dy = it.y - I.y, d = dx * dx + dy * dy;
      if (d < best) best = d;
    }
    T.threat = 1 - smooth(2, 6, Math.sqrt(best));
  }
  const far = !cover && w > 0 && !carry, leads = !cover && !yieldTo && w > 0, snap = fresh || !a.started;
  if (m.bend && m.bend.later === 2) {
    // The hint waits on the routes layer, which calls this if it is kept.
    const H = o.owed || (o.owed = { o, w: 0, dt: 0, face: 0, far: false, leads: false, snap: false, replay: false });
    H.w = w; H.dt = dt; H.face = inp.face; H.far = far; H.leads = leads; H.snap = snap; H.replay = !!F.ctx.replay;
    T.owed = H; T.far = null;
    leadInto(o, null, H.face, w, dt, snap);
    return;
  }
  if (o.owed) T.owed = null;
  T.far = far && !inp.route ? routeBreak(o.far, p, s, !!F.ctx.replay, 10) : null;
  leadInto(o, leads ? inp.route : null, inp.face, w, dt, snap);
}
// Into a known break his hips come round a little ahead of his path.
function leadInto(o, B, face, w, dt, snap) {
  let lead = 0;
  if (B && B.sure !== false && B.ahead < 1) {
    const sg = B.turn < 0 ? -1 : 1, left = wrap(B.out - face) * sg;
    lead = sg * clamp(left * 0.3, 0, 0.25) * w * (1 - smooth(0, 1, B.ahead));
  }
  o.was = o.lead;
  o.lead = snap ? lead : o.lead + (lead - o.lead) * damp(0.07, dt);
  o.inp.lead = Math.abs(o.lead) > 1e-3 ? o.lead : 0;
}
// Fills in what this layer left out while the hint `B` (inp.route) waited.
export function oweHint(T, B, p, s) {
  const H = T.owed, o = H.o;
  T.owed = null;
  T.far = H.far && !B ? routeBreak(o.far, p, s, H.replay, 10) : null;
  if (B && H.leads) { o.lead = o.was; leadInto(o, B, H.face, H.w, H.dt, H.snap); }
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
