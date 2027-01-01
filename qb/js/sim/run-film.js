import { GOAL_OPP, FIELD_WIDTH } from "./field.js";
import { steer, integrate, brake } from "./players.js";
import { clamp } from "./geom.js";
import { RUN_TYPES } from "./run-game.js";
import { hypot } from "./math.js";
import { startTackle, struggleStep } from "./contact.js";
import { createCarry } from "./run-carry.js";

// The picture of a run, after the handoff's result is in (state.run, from
// run-game.js): the back follows his path to the spot the result gave him,
// the line moves with the run, the defense rallies and one man makes the
// tackle. It decides nothing: the yards are already settled, and nothing
// here feeds back into them. It writes players' positions straight into the
// snap, so a game steps it only for something to show.
const TACKLE_REACH = 1; // yards: a defender this close at the whistle
const HOLD_UP = 2.5; // seconds he can be held up at his spot waiting for one

function nearestDefender(state, rb) {
  let best = null;
  let bd = Infinity;
  for (const d of state.defense) {
    const dd = hypot(d.x - rb.x, d.y - rb.y);
    if (dd < bd) {
      bd = dd;
      best = d;
    }
  }
  return best ? best.id : null;
}

export function createRunFilm(state, run = state.run) {
  const rb = state.byRole.rb;
  if (!rb || !run) return null;
  if (state.physics === 2 && rb.attrs.body === 2) return createCarry(state, run);
  const { runType, side } = run;
  const yards = run.yards ?? run.roll.yards;
  const los = state.los;
  const endY = los + yards;
  const gapX = state.ballX + side * (RUN_TYPES[runType]?.gap ?? 1.5);
  const drift = runType === "wideZone" ? 4 : 1.5;
  const endX = clamp(gapX + side * drift * clamp(yards / 6, 0, 2.5), 2, FIELD_WIDTH - 2);
  const path = yards > 0 ? [{ x: gapX, y: los - 0.3 }, { x: endX, y: endY }] : [{ x: gapX, y: Math.min(los - 0.5, endY) }];
  if (runType === "counter") path.unshift({ x: rb.x - side * 1.2, y: rb.y + 0.6 });
  state.phase = "yac";
  state.carrier = rb.id;
  state.ball = { ...state.ball, state: "carried" };
  state.yacStart = state.t;
  rb.status = "run";
  rb.faceTarget = null;
  const td = endY >= GOAL_OPP;
  // The man nearest the end of the run makes the tackle.
  let tackler = null;
  let best = Infinity;
  for (const d of state.defense) {
    if (d.pos === "DL" && yards > 2) continue;
    const dd = hypot(d.x - endX, d.y - endY);
    if (dd < best) {
      best = dd;
      tackler = d;
    }
  }
  const line = state.offense.filter((p) => p.pos === "OL" || p.pos === "TE" || p.pos === "FB");
  const film = { t: 0, idx: 0, done: false, tackler: tackler ? tackler.id : null, arrivedT: null };
  const body = state.physics === 2;
  const spot = yards > 0 ? { x: endX, y: endY } : path[path.length - 1];
  if (body) {
    for (const b of line) {
      const r = b.block && b.block.rusherId ? state.byId[b.block.rusherId] : null;
      if (r && b.id !== rb.id) state.blocks.push({ by: b.id, on: r.id, t0: state.t, t1: null, kind: "run" });
    }
  }
  film.step = (dt) => {
    if (film.done) return true;
    film.t += dt;
    state.t += dt;
    if (state.struggle) {
      const over = struggleStep(state, dt);
      for (const p of state.offense) integrate(p, dt);
      for (const p of state.defense) integrate(p, dt);
      if (over) {
        film.done = true;
        state.phase = "dead";
        for (const b of state.blocks) if (b.t1 === null) b.t1 = state.t;
      }
      return film.done;
    }
    const wp = path[film.idx];
    const lastPt = film.idx === path.length - 1;
    if (body) {
      if (film.arrivedT === null) steer(rb, wp.x, wp.y, dt, { speed: rb.attrs.speed * (film.idx === 0 ? 0.5 : 0.78), vEnd: lastPt && !td ? 2.5 : 6 });
      else brake(rb, dt);
      if (!lastPt && (hypot(wp.x - rb.x, wp.y - rb.y) < 1.6 || (runType !== "counter" && rb.y > wp.y))) film.idx += 1;
    } else {
      if (film.arrivedT === null) steer(rb, wp.x, wp.y, dt, { arrive: lastPt && !td, speedFrac: film.idx === 0 ? 0.8 : 0.95 });
      else brake(rb, dt);
      if (!lastPt && hypot(wp.x - rb.x, wp.y - rb.y) < 0.9) film.idx += 1;
    }
    for (const b of line) {
      if (b.id === rb.id) continue;
      const tx = b.home.x + side * (runType === "wideZone" ? 2.6 : 0.5);
      steer(b, tx, Math.max(b.y, los + (b.pos === "OL" ? 1.1 : 1.8)), dt, { speedFrac: 0.55 });
      integrate(b, dt);
    }
    const out = body && state.carryOut;
    if (out && state.t < out.t1) {
      state.qb.faceTarget = null;
      steer(state.qb, out.x, out.y, dt, { speed: 4.5 });
    } else {
      state.qb.faceTarget = { x: rb.x, y: rb.y };
      brake(state.qb, dt);
    }
    integrate(state.qb, dt);
    for (const d of state.defense) {
      d.faceTarget = null;
      if (d.pos === "DL" || d.pos === "EDGE") {
        if (d.id === film.tackler) steer(d, rb.x, rb.y, dt, { speedFrac: film.arrivedT === null ? 0.8 : 1, arrive: false });
        else steer(d, d.x + side * 0.6, los + 0.2, dt, { speedFrac: 0.3 });
      } else if (d.id === film.tackler) {
        if (film.arrivedT === null && body && !td && hypot(spot.x - rb.x, spot.y - rb.y) < 6) steer(d, rb.x + rb.vx * 0.3, rb.y + rb.vy * 0.3, dt, { arrive: false });
        else if (film.arrivedT === null) steer(d, endX, endY + (td ? 0 : 0.4), dt, { speedFrac: 0.95 });
        else steer(d, rb.x, rb.y, dt, { arrive: false });
      } else if (film.t > 0.35) {
        const far = Math.abs(d.x - state.ballX) > 12 || d.y - los > 10;
        steer(d, rb.x + rb.vx * 0.4, rb.y + rb.vy * 0.4 + 1, dt, { speedFrac: far ? 0.6 : 0.78, arrive: false });
      } else brake(d, dt);
      integrate(d, dt);
    }
    for (const r of state.offense) {
      if (r.pos !== "WR" || r.id === rb.id) continue;
      steer(r, r.x, Math.max(r.y, los + 3), dt, { speedFrac: 0.6 });
      integrate(r, dt);
    }
    integrate(rb, dt);
    // (A run for no gain or a loss stops where its path ends, just behind the line.)
    if (body && !td && film.tackler) {
      // Contact comes a little short of the spot, and he is brought down on it.
      const by = state.byId[film.arrivedT === null ? nearestDefender(state, rb) : film.tackler];
      const left = hypot(spot.x - rb.x, spot.y - rb.y);
      const near = left < 2.2 || (yards > 0 && rb.y >= endY - 1.2);
      if (near && hypot(by.x - rb.x, by.y - rb.y) < 1.3) {
        film.tackler = by.id;
        const T = startTackle(state, rb, by, true);
        T.spot = { x: spot.x, y: spot.y };
        return false;
      }
    }
    const there = td ? rb.y >= GOAL_OPP + 0.5 : hypot(rb.x - spot.x, rb.y - spot.y) < (body ? 0.8 : 0.45) || (yards > 0 && rb.y >= endY);
    // Short of the end zone the run ends in a tackle: at his spot he's held
    // up until the nearest man is on him.
    if (there && !td && film.arrivedT === null) {
      film.arrivedT = film.t;
      film.tackler = nearestDefender(state, rb);
    }
    const tackled = film.arrivedT !== null && (!film.tackler || hypot(state.byId[film.tackler].x - rb.x, state.byId[film.tackler].y - rb.y) < TACKLE_REACH || film.t - film.arrivedT > HOLD_UP);
    if ((td && there) || tackled || film.t > 9) {
      film.done = true;
      if (body) for (const b of state.blocks) if (b.t1 === null) b.t1 = state.t;
      rb.vx *= 0.3;
      rb.vy *= 0.3;
      state.phase = "dead";
    }
    return film.done;
  };
  return film;
}
