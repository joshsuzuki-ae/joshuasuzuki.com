// A strip sack: the ball is knocked out, drops and is gathered in off the
// turf by the man the simulation gives it to. `c` is described in stage.js.
import { clamp, smooth, dot, sub, mix, unit, turn, cross, flipped, blendPose } from "./flight.js";
import { seedOf } from "./spiral.js";
import { restHeight } from "./loose.js";
import { GRAVITY, UP, TINTS, game } from "./stage.js";
import { TOUCH, GATHERED, REST, layStrip, gripFor, looseSize, farness, bodyOf } from "./fumble-replay.js";

// A ball stripped loose. It is knocked out of the hand, drops to the turf
// just beyond where the man who recovers it comes down, hops once and is
// gathered in. Laid out about his hand, so it never has far to come back.
// from: where it was knocked loose. dir: level direction it goes.
// at(t, hand, size, scale) -> { at, pose, share, landed }; `share` runs to
// 1 as it is gathered back in. Call it in order of time.
export const STRIP = 0.85;
export function createStrip(from, dir, pose0, hand0, g = 10.73) {
  const off = sub(from, hand0), drop = 0.4, hop = 0.26;
  let lead = [from[0], from[1]], was = 0;
  const across = unit(cross(dir, [0, 0, 1]), [1, 0, 0]);
  return {
    at(t, hand, size, scale = 1) {
      const out = 0.45 * scale * (1 - Math.exp(-t / 0.1));
      const spin = 13 * (t < drop ? t : drop + 0.15 * (1 - Math.exp(-(t - drop) * 5)));
      const nose = turn(pose0.nose, across, spin), lace = turn(pose0.lace, across, spin);
      const floor = restHeight(nose, size);
      const carryOn = 1 - smooth(t / drop);
      let z;
      if (t < drop) {
        const u = t / drop;
        z = from[2] + (floor - from[2]) * u * u + 0.5 * g * drop * drop * u * (1 - u) * 0.9;
      } else {
        const u = clamp((t - drop) / hop);
        z = floor + 0.5 * g * hop * hop * u * (1 - u);
      }
      const share = smooth((t - 0.45) / (STRIP - 0.45));
      // Smoothed, so a jerking hand does not jerk the loose ball.
      const goal = [hand[0] + off[0] * carryOn + dir[0] * out, hand[1] + off[1] * carryOn + dir[1] * out];
      const f = 1 - Math.exp(-Math.max(0, t - was) * 18);
      was = Math.max(was, t);
      lead = [lead[0] + (goal[0] - lead[0]) * f, lead[1] + (goal[1] - lead[1]) * f];
      const p = [lead[0], lead[1], z];
      return { at: mix(p, hand, share), pose: { nose, lace }, share, landed: t >= drop };
    },
  };
}

// The tape's last frame. A frame still marked live counts only once held there.
const atEnd = (c, tape) => c.s.phase === "dead" || (!!tape.holding && tape.duration > 0 && tape.t >= tape.duration - 1e-4);

export function createFumble() {
  let loose = null;
  // What this play has shown. Outlives reset(), which every cut calls.
  // spent: the live strip has had its turn. carry: how far the strip got
  // in the aftermath drawn just before (-1: none). end: the strip on the
  // tape's last frame.
  // field: the state the play was live on. again: a copy of it a replay
  // draws its own aftermath on. own: this frame is such an aftermath.
  // back: the first live frame after a replay.
  let mem = null, field = null, own = false, back = false;
  const memory = (s) => {
    const of = s.offense || s;
    if (!mem || mem.of !== of) mem = { of, spent: false, carry: -1, end: null, again: null, taped: false };
    return mem;
  };
  // An aftermath a replay draws for itself, on its own clock.
  const aftermath = (f, M) => {
    if (!f) return false;
    if (f.contactReplay !== undefined) return !!f.contactReplay;
    if (Number.isFinite(f.deadFor)) return true;
    const st = f.state;
    if (st && field && st !== field && st.offense === field.offense && (st === M.again || M.taped)) { M.again = st; return true; }
    return false;
  };

  function recoverer(c, r) {
    const base = (c.f && c.f.state) || c.s;
    const st = Object.create(base);
    st.result = r; st.phase = "dead"; st.carrier = base.carrier || null;
    return (game.ballHolder && base.byId ? game.ballHolder(st) : null) || c.qb;
  }

  function replayed(c, r, M, tape) {
    const { f, d, o, qb, eyesId, last } = c;
    const eyes = eyesId !== null && eyesId === qb.id;
    const wall = clamp(d.wall ?? c.dt ?? 0, 0, 0.1);
    let E = M.end;
    if (!E) {
      // Scrubbed here, it has already happened. Straight from an
      // aftermath, it carries on from where that one was.
      let t = 0;
      if (tape.paused) t = GATHERED;
      else if (M.carry >= 0) t = M.carry >= STRIP ? GATHERED : (M.carry / STRIP) * GATHERED;
      E = M.end = { t, run: null, who: recoverer(c, r) };
      M.carry = -1;
    } else if (!tape.paused) E.t = Math.min(GATHERED, E.t + wall);
    if (Number.isFinite(f.deadFor)) E.t = clamp(f.deadFor, 0, GATHERED);

    const p = E.who, id = p.id, lost = id !== qb.id;
    const h = c.info.get(id), q = c.info.get(qb.id);
    if (!h || !h.ball) return lost ? "hide" : null;
    const cut = c.fresh || E.eyes !== eyesId;
    if (cut || !E.run) {
      E.eyes = eyesId;
      const seen = !cut && last && last.stage === `hold:${qb.id}`;
      const g0 = q && q.ball ? gripFor(c, qb.id, qb, q) : gripFor(c, id, p, h);
      const v = c.view;
      const from = seen ? last.at : q && q.ball ? g0.at : eyes ? [v.at[0] + v.f[0] * 0.4, v.at[1] + v.f[1] * 0.4, v.at[2] - 0.35] : [qb.x, qb.y, 1.2 * c.scale];
      const me = bodyOf(h, p);
      const by = !lost && r.by ? c.info.get(r.by) : null;
      const other = lost ? (q ? bodyOf(q, qb) : [qb.x, qb.y, 1.3]) : by ? bodyOf(by, qb) : me;
      E.run = layStrip(c, { from, pose0: seen ? last.pose : g0.pose, size0: seen ? last.size : g0.size, to: gripFor(c, id, p, h), me, other, lost, eyes, seed: seedOf(c.s.t, qb.x, qb.y) });
      E.far = eyes ? 0 : farness(c, me);
    }
    const grip = gripFor(c, id, p, h), far = E.far;
    // Far off, a ball in a defender's open palm keeps some of its help.
    const open = lost && !h.ballPose;
    const endSize = open ? grip.size + (looseSize(c, grip.at) - grip.size) * 0.6 * far : grip.size;
    const endFar = lost ? far : 0.4 * far;
    if (lost && h.hands) o.hands = h.hands;

    if (E.t < GATHERED) {
      const t = E.t, run = E.run, m = run.at(t, grip, endSize);
      o.grip = m.share; o.vel = tape.paused ? null : m.vel;
      o.far = eyes ? 0 : 1 + (endFar - 1) * m.share;
      if (eyes) o.eyes = Math.max(1 - smooth(t / 0.12), lost ? 0 : m.share);
      if (m.landed) c.dirt = 0.4;
      if (!eyes && far > 0.05 && t > 0.06) {
        const strength = 0.45 * far * smooth((t - 0.06) / 0.1) * (1 - smooth((t - TOUCH) / 0.25));
        const back = Math.min(0.14, t);
        if (strength > 0.02) o.trail = { at: (k) => run.back(t - 0.03 - back * (1 - k), grip), strength, tint: TINTS.bullet };
      }
      return { stage: "fumble", out: { at: m.at, pose: m.pose, size: m.size } };
    }
    c.dirt = 0.4;
    o.grip = 1; o.far = endFar; o.eyes = eyes && !lost ? 1 : 0; o.vel = [0, 0, 0];
    return { stage: `hold:${id}`, out: { at: grip.at, pose: grip.pose, size: endSize } };
  }

  return {
    reset() { loose = null; },
    hidden() { loose = null; },

    // Asked first on every frame of play. Returns a stage to draw in place
    // of all others, "hide" to draw nothing, or null to carry on.
    // In a First Person replay `c.r` is null; `c.outcome` is then the
    // finished play's result and `c.f.tape` its tape. While the tape is
    // held at its end `c.dt` is 0; `c.d.wall` and `c.f.now` run on.
    before(c) {
      const { s, f, ctx, b } = c;
      const r = c.r || (ctx.replay ? c.outcome : null);
      own = back = false;
      if (!ctx.replay && s.phase !== "dead" && f) field = f.state;
      if (!r || !r.fumble) {
        if (mem) {
          if (mem.of !== (s.offense || s) || s.phase === "presnap") mem = null;
          else if (s.phase !== "dead") { mem.end = null; mem.carry = -1; }
        }
        return null;
      }
      const M = memory(s);
      if (!ctx.replay) {
        own = aftermath(f, M);
        back = M.taped;
        M.taped = false;
        M.end = null;
        if (s.phase !== "dead") { M.carry = -1; return null; }
        if (own) { M.spent = true; M.carry = c.deadFor; }
        else if (loose) M.carry = c.deadFor - loose.t0;
        else if (M.spent || c.deadFor >= 0.2) { M.spent = true; M.carry = STRIP; }
        return null;
      }
      // Back in live view after this, the strip has been and gone.
      M.spent = M.taped = true;
      // QB1's tapes carry their result and end on the whistle.
      const clocked = !!f && Number.isFinite(f.deadFor);
      const tape = (c.outcome || clocked) && ((f && f.tape) || c.d.tape || {});
      if (!tape || !c.qb || b.state === "air" || b.state === "dead") { M.end = null; M.carry = -1; return null; }
      if (!atEnd(c, tape)) { M.end = null; M.carry = -1; return null; }
      return replayed(c, r, M, tape);
    },

    // Asked once each time First Person's looping replay comes to rest on
    // its last frame. outcome: the result. hold: seconds it would rest.
    // state: the finished snap. Returns more seconds (3 at most), or 0.
    hold(outcome) { return outcome && outcome.fumble ? REST : 0; },

    // Every held frame, after the hold is worked out.
    // h: { stage, out, entry, taking, hv, changed }. Change h in place and
    // return true to drop any settle and turn under way.
    held(c, h) {
      const { s, r, ctx, inEyes, fresh, deadFor, hi, holder, last, dt, scale, o } = c;
      const out = h.out;
      const stripped = s.phase === "dead" && r && r.fumble && !ctx.replay && !inEyes;
      if (stripped && !loose && !fresh && deadFor < 0.2 && (own || !memory(s).spent)) {
        memory(s).spent = true;
        const m = hi.chest || [holder.x, holder.y, 1];
        const dir = turn(unit([out.at[0] - m[0], out.at[1] - m[1], 0], [0, 1, 0]), UP, seedOf(s.t, last.at[0]) % 2 ? 0.5 : -0.5);
        loose = { run: createStrip(last.at, dir, last.pose, out.at, GRAVITY), t0: deadFor - dt };
      }
      if (!(loose && stripped && deadFor - loose.t0 < STRIP)) {
        // Out of a replay left early, the ball is simply back with its man.
        if (stripped && back && h.changed && !own) { h.entry = h.taking = null; return true; }
        return false;
      }
      const q = loose.run.at(deadFor - loose.t0, out.at, out.size, scale);
      let qp = q.pose;
      if (q.share > 0) {
        // Whichever end is nearer goes into the grip.
        if (loose.flip === undefined) loose.flip = dot(qp.nose, out.pose.nose) < 0;
        qp = blendPose(loose.flip ? flipped(qp) : qp, out.pose, q.share);
      }
      h.stage = "fumble";
      h.out = { at: q.at, pose: qp, size: out.size };
      o.grip = q.share; o.far = 0.6 * (1 - q.share);
      if (q.landed) c.dirt = 0.4;
      h.entry = h.taking = null;
      return true;
    },
  };
}
