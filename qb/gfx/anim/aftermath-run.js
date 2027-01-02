// Endings in which the man with the ball is still on his feet at the
// whistle: run out of bounds, or over the goal line. Everyone is in full
// stride there, and a replay stopped dead on its last frame freezes the
// whole field at once. On snaps with solid bodies the All-22 replay plays
// on into the aftermath live play shows (aftermath.js).
import { FIELD_WIDTH } from "../../js/sim/field.js";
import { whoFalls, downedWith, holdSpot } from "../../js/gameday/motion.js";
import { asPlayed } from "../../js/gameday/screen-picture.js";
import { isSolid, gapOf } from "./solid-read.js";
import { sidelineTaker } from "./layers/catch/sideline.js";

export const RUN_ON = {
  on: true,
  out: 1.3, // seconds shown after a man is run out of bounds
  score: 1.4, // and after a touchdown
  over: 0.6, // yards past the sideline the carrier pulls up
  furthest: 1.6, // and at most, when he crosses it at speed
  short: 0.4, // yards inside it the man who ran him out stops
  pace: 5.5, // yards a second across the field at most, about
  quick: 0.6, slow: 1.1, // seconds the way out takes
  along: 1.1, // yards downfield he carries on at most, to stay by the mark
  brake: 9, // yards a second each second he sheds downfield
  hardest: 24, // and at most, to stay near the mark
};

const KINDS = new Set(["complete", "run", "scramble", "sack"]);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Seconds of aftermath for a finished play that ends with nobody brought
// down, or 0.
export function runsOn(s) {
  if (!RUN_ON.on || !isSolid(s) || s.phase !== "dead" || s.incompleteTail || !s.byId || !s.qb || !s.offense || !s.defense) return 0;
  const r = asPlayed(s.result);
  if (!r || !KINDS.has(r.kind) || r.fumble || !(r.oob || r.td)) return 0;
  if (!downedWith(s) && !sidelineTaker(s)) return 0;
  if (whoFalls(s).size) return 0;
  return r.td ? RUN_ON.score : RUN_ON.out;
}

// One axis of a way that leaves at speed `v` and comes to rest `far` on
// after `T` seconds, without turning back at its end.
const way = (v, far, T) => ({ v, far, T });
function along(w, t, o, i) {
  const u = clamp(t / w.T, 0, 1), a = w.v * w.T;
  o[i] = a * u * (1 - u) * (1 - u) + w.far * u * u * (3 - 2 * u);
  o[i + 2] = (a * (1 - u) * (1 - 3 * u) + w.far * 6 * u * (1 - u)) / w.T;
}
// Sheds speed `v` evenly, within `most` yards where that can be done.
function braking(v, most) {
  const R = RUN_ON, sp = Math.abs(v);
  if (sp < 0.05) return way(0, 0, R.quick);
  const decel = clamp((sp * sp) / (2 * most), R.brake, R.hardest);
  const T = Math.min(R.slow, sp / decel);
  return way(v, (v * T) / 2, T);
}

// Across the field, outward positive.
function across(v, far, most, T) {
  // At speed he needs room to stop in.
  if (v > 0 && far < (v * T) / 3) {
    const want = Math.max(far, Math.min(most, (v * v) / (2 * RUN_ON.brake)));
    const t = clamp((2 * want) / v, 0.3, T);
    return want >= (v * t) / 3 ? way(v, want, t) : way(v, (v * t) / 3, t);
  }
  return way(v, far, T);
}

// The way out of bounds for the carrier and the man who ran him out,
// starting from the pace each had. Returns what shoveEase() returns.
function runOut(s) {
  const R = RUN_ON, r = asPlayed(s.result);
  const c = downedWith(s);
  if (!c) return null;
  const by = r.by ? s.byId[r.by] : null;
  const d = by && by !== c && by.side !== c.side && !(by.down > 0) ? by : null;
  const edge = c.x < FIELD_WIDTH / 2 ? -1 : 1, line = edge < 0 ? 0 : FIELD_WIDTH;
  const inside = (line - c.x) * edge;
  const far = Math.max(0, inside + R.over);
  const T = clamp((1.5 * far) / R.pace, R.quick, R.slow);
  const cx = across((c.vx || 0) * edge, far, Math.max(0, inside + R.furthest), T);
  const cy = braking(c.vy || 0, R.along);
  const men = [{ id: c.id, x: cx, y: cy }];
  if (d) {
    const gap = (c.x - d.x) * edge;
    // He goes with him and stays inside him.
    const room = Math.max(0, (line - d.x) * edge - R.short);
    const keep = Math.max(0, gap + cx.far - Math.max(gapOf(c, d), Math.min(gap, 1.2)));
    const go = Math.min(room, keep, cx.far);
    men.push({ id: d.id, x: across((d.vx || 0) * edge, go, Math.max(go, Math.min(keep, go + 0.5)), T), y: braking(d.vy || 0, R.along) });
  }
  const out = men.map((m) => ({ id: m.id, dx: 0, dy: 0, vx: 0, vy: 0 })), o = [0, 0, 0, 0];
  return {
    ids: men.map((m) => m.id),
    at(t) {
      for (let i = 0; i < men.length; i++) {
        along(men[i].x, t, o, 0); along(men[i].y, t, o, 1);
        const e = out[i];
        e.dx = o[0] * edge; e.vx = o[2] * edge; e.dy = o[1]; e.vy = o[3];
      }
      return out;
    },
  };
}

// Sets up one showing on `state`, the aftermath's own copy. A man run out
// of bounds pulls up beside the yardage mark and stays there. `lag`:
// seconds of that showing already spent reaching the whistle.
export function setRunOn(state, lag = 0) {
  const r = asPlayed(state.result);
  if (!r || !r.oob || r.td) return;
  // Worked out from the play as drawn, which names the man who caught a
  // ball on the sideline.
  let plan;
  const ask = {
    oob: true, stays: new Set(),
    runOut(s, t) {
      if (plan === undefined) {
        plan = runOut(s);
        if (plan) for (const id of plan.ids) ask.stays.add(id);
      }
      return plan ? plan.at(Math.max(0, t - lag)) : null;
    },
  };
  holdSpot(state.result, ask);
}
