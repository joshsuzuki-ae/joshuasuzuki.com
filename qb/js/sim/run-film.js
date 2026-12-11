import { GOAL_OPP, FIELD_WIDTH } from "./field.js";
import { steer, integrate, brake } from "./players.js";
import { clamp } from "./geom.js";
import { RUN_TYPES } from "./run-game.js";

// The picture of a run, after the handoff's result is in (state.run, from
// run-game.js): the back follows his path to the spot the result gave him,
// the line moves with the run, the defense rallies and one man makes the
// tackle. It decides nothing: the yards are already settled, and nothing
// here feeds back into them. It writes players' positions straight into the
// snap, so a game steps it only for something to show.
export function createRunFilm(state, run = state.run) {
  const rb = state.byRole.rb;
  if (!rb || !run) return null;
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
    const dd = Math.hypot(d.x - endX, d.y - endY);
    if (dd < best) {
      best = dd;
      tackler = d;
    }
  }
  const line = state.offense.filter((p) => p.pos === "OL" || p.pos === "TE" || p.pos === "FB");
  const film = { t: 0, idx: 0, done: false, tackler: tackler ? tackler.id : null };
  film.step = (dt) => {
    if (film.done) return true;
    film.t += dt;
    state.t += dt;
    const wp = path[film.idx];
    const lastPt = film.idx === path.length - 1;
    steer(rb, wp.x, wp.y, dt, { arrive: lastPt && !td, speedFrac: film.idx === 0 ? 0.8 : 0.95 });
    if (!lastPt && Math.hypot(wp.x - rb.x, wp.y - rb.y) < 0.9) film.idx += 1;
    for (const b of line) {
      if (b.id === rb.id) continue;
      const tx = b.home.x + side * (runType === "wideZone" ? 2.6 : 0.5);
      steer(b, tx, Math.max(b.y, los + (b.pos === "OL" ? 1.1 : 1.8)), dt, { speedFrac: 0.55 });
      integrate(b, dt);
    }
    state.qb.faceTarget = { x: rb.x, y: rb.y };
    brake(state.qb, dt);
    integrate(state.qb, dt);
    for (const d of state.defense) {
      d.faceTarget = null;
      if (d.pos === "DL" || d.pos === "EDGE") {
        if (d.id === film.tackler) steer(d, rb.x, rb.y, dt, { speedFrac: 0.8, arrive: false });
        else steer(d, d.x + side * 0.6, los + 0.2, dt, { speedFrac: 0.3 });
      } else if (d.id === film.tackler) {
        steer(d, endX, endY + (td ? 0 : 0.4), dt, { speedFrac: 0.95 });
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
    const there = td ? rb.y >= GOAL_OPP + 0.5 : Math.hypot(rb.x - endX, rb.y - endY) < 0.45 || (yards > 0 && rb.y >= endY);
    if (there || film.t > 9) {
      film.done = true;
      rb.vx *= 0.3;
      rb.vy *= 0.3;
      state.phase = "dead";
    }
    return film.done;
  };
  return film;
}
