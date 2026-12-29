// Every animated player on the field, fed the same arguments as
// `update(list, scale, args)` of characters.js in the render prototype.
// No three.js here; team.js draws the result.
import { createAnimator, FLAG } from "./animator.js";
import { smooth } from "./math.js";
import { createBreakHint, routeBreak } from "./hint.js";

export const buildFor = (pos) => (pos === "QB" ? "quarterback" : pos === "OL" || pos === "DL" || pos === "EDGE" ? "lineman" : "receiver");
export const BUILD_SCALE = { quarterback: 1.01, receiver: 0.98, lineman: 1.05 };
export const scaleFor = (pos) => BUILD_SCALE[buildFor(pos)];

// opts.actions: lay the throw and catch over the locomotion. Turn it off
// when the host plays those itself.
export function createSquad(lib, opts = {}) {
  const men = new Map(), actions = opts.actions ?? true, T = lib.byName.throw, C = lib.byName.catch;

  function make(p) {
    const a = createAnimator(lib, { ...opts, scale: scaleFor(p.pos), seed: (opts.seed || 1) + men.size * 7 });
    const m = { a, aim: null, aimT: -1, hint: createBreakHint(), inp: { x: 0, y: 0, vx: 0, vy: 0, face: 0, flags: 0, ahead: null, route: null, action: { clip: null, t: 0, w: 0 } } };
    men.set(p.id, m);
    return m;
  }

  function act(m, it, { state: s, lead = 0, holder, deadFor = 0, releaseIn }, inp) {
    const p = it.p, out = inp.action, ti = s.throwInfo, ball = s.ball;
    out.clip = null;
    if (p === s.qb) {
      let t = -1;
      const aimAt = (o) => (inp.face = Math.atan2(o.y - p.y, o.x - p.x));
      if (ti && s.phase !== "live" && s.phase !== "presnap" && ti.type !== "flip") {
        t = T.mark + s.t + lead + deadFor - ti.t;
        if (t < 1.2) {
          if (ball.target && ball.state === "air") { m.aim = aimAt(ball.target); m.aimT = ti.t; }
          else if (m.aimT === ti.t) inp.face = m.aim;
        }
      } else if (s.phase === "live" && releaseIn && releaseIn.t < T.mark) { t = T.mark - releaseIn.t; inp.face = releaseIn.aim; }
      else if (s.phase === "live" && s.throwQueue && !releaseIn) {
        t = Math.min(0.4, 0.1 + (s.t - s.throwQueue.t0) * 1.5);
        if (s.byId[s.throwQueue.id]) aimAt(s.byId[s.throwQueue.id]);
      }
      if (t >= 0 && t < 1.3) { out.clip = T; out.t = t; out.w = (ti ? 1 : smooth(0, 0.12, t)) * (1 - smooth(0.95, 1.3, t)); }
      return;
    }
    let t = -1;
    if (ball.state === "air" && ti && ti.targetId === p.id) t = C.mark - (ball.T - (s.t + lead - ball.releaseT));
    else if (holder === p && s.catchFrom && s.catchFrom.id === p.id && s.phase === "yac") t = C.mark + (s.t + lead - s.catchFrom.t);
    if (t > 0 && t < C.mark + 0.25) { out.clip = C; out.t = Math.min(t, C.mark + 0.05); out.w = smooth(0, 0.2, t) * (1 - smooth(C.mark, C.mark + 0.25, t)); }
  }

  function step(it, scale, args) {
    const p = it.p, o = it.pose, s = args.state, m = men.get(p.id) || make(p), inp = m.inp, a = m.a;
    const slow = s.phase === "dead" ? Math.max(0, 1 - (args.deadFor || 0) * 2.2) : 1, v = it.v || it.joltV;
    inp.x = it.x; inp.y = it.y;
    inp.vx = v ? v[0] : (p.vx || 0) * slow; inp.vy = v ? v[1] : (p.vy || 0) * slow;
    inp.face = Number.isFinite(o.face) ? o.face : p.facing;
    const held = s.ball.state === "held", live = s.phase === "live";
    inp.flags = (o.engaged || o.kind === "block" ? FLAG.ENGAGED : 0)
      | (args.holder === p && s.phase !== "presnap" && (held || s.ball.state === "carried") ? FLAG.BALL : 0)
      | (o.kind === "three" || o.kind === "two" ? FLAG.STANCE_LOW : 0)
      | (o.kind === "wr" ? FLAG.STANCE_WR : 0)
      | (p === s.qb && live && held && !s.qbRunner && (o.kind === "pocket" || o.kind === "load") ? FLAG.POCKET : 0);
    inp.route = it.v ? null : routeBreak(m.hint, p, s, !!args.replay);
    if (actions) act(m, it, args, inp);
    const k = scaleFor(p.pos) * scale;
    // Some hosts hold `cut` for as long as the play is dead. Only honor it
    // there if the body actually jumped.
    const stayed = s.phase === "dead" && Math.hypot(inp.x - a.x, inp.y - a.y) < 0.6;
    if ((args.cut && !stayed) || Math.abs(k - a.scale) > 0.02) { a.scale = k; a.reset(); }
    return a.update(inp, args.dt);
  }

  return { men, step, get: (id) => men.get(id)?.a };
}
