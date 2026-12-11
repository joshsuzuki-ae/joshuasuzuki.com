import { GOAL_OPP, FIELD_WIDTH } from "../../qb/js/sim/field.js";
import { COVERAGES } from "../../qb/js/sim/defense.js";
import { steer, integrate, brake } from "../../qb/js/sim/players.js";
import { clamp } from "../../qb/js/sim/geom.js";
import { RUN_TYPES } from "./install.js";

// HC1's run game. QB1's engine lines everyone up and runs the mesh; what the
// run gains is decided here, from the box the defense actually lined up in,
// the side and type of run, what the coordinator was expecting, and the back.

const HAT = { DL: 1, EDGE: 1, LB: 1, S: 0.85, CB: 0.55 };

// Defenders who can fit the run and the men who can block them, by side.
// `side` is +1 for a run to the right.
export function runBox(state, side) {
  const hats = { play: 0, back: 0, count: 0 };
  for (const d of state.defense) {
    const dx = d.x - state.ballX;
    const depth = d.y - state.los;
    // A defensive back counts only if he is really in the box, not over a slot.
    const back = d.pos === "CB" || d.pos === "S";
    let w = 0;
    if (Math.abs(dx) <= (back ? 4.6 : 6.5) && depth <= 6.5) w = HAT[d.pos] ?? 0.6;
    else if (Math.abs(dx) <= (back ? 6 : 7.5) && depth <= 9.5) w = d.pos === "S" ? 0.45 : d.pos === "LB" ? 0.6 : 0;
    if (!w) continue;
    if (w >= 0.55) hats.count += 1;
    if (dx * side > -0.6) hats.play += w;
    else hats.back += w;
  }
  const blk = { play: 2.5, back: 2.5, count: 5 };
  for (const p of state.offense) {
    if (p.pos !== "TE" && p.pos !== "FB") continue;
    const dx = p.x - state.ballX;
    const skill = p.hc ? p.hc.block : 1;
    if (p.pos === "FB" || Math.abs(dx) < 1.5) {
      blk.play += 0.8 * skill; // a lead blocker goes where the ball goes
      blk.count += 1;
    } else if (Math.abs(dx) < 5.6) {
      if (dx * side > 0) blk.play += 0.75 * skill;
      else blk.back += 0.75 * skill;
      blk.count += 1;
    }
  }
  return { hats, blk, edge: blk.play - hats.play + 0.5 * (blk.back - hats.back) };
}

// Mean and spread of the run, with the reasons that moved it.
export function runOutlook(state, { runType, side, defense, sit }) {
  const type = RUN_TYPES[runType];
  const box = runBox(state, side);
  const back = state.byRole.rb;
  const factors = [];
  let mean = type.base;
  const push = (label, v) => {
    mean += v;
    if (Math.abs(v) >= 0.35) factors.push({ label, v });
  };
  push(box.edge >= 0 ? "numbers" : "outnumbered", type.box * box.edge);
  const pRun = defense.pRun ?? 0.5;
  const lean = runType === "draw" ? (pRun < 0.5 ? "drawVsPass" : "drawVsRun") : type.key < 0 ? "flowed" : pRun > 0.5 ? "keyed" : "unexpected";
  push(lean, -type.key * (pRun - 0.5) * 10 - ((defense.mods && defense.mods.runKey) || 0) * 6);
  const cov = COVERAGES[defense.coverage];
  let sd = type.sd;
  if (cov.pressure) {
    push(type.blitz >= 0 ? "blitzVacated" : "blitzHit", type.blitz);
    sd *= 1.3;
  }
  if (type.lead && !state.offense.some((p) => p.pos === "FB") && box.blk.count < 7) push("noLead", -0.5);
  if (back && back.hc) {
    push("back", (back.hc.run - 1) * 4);
    if (back.hc.energy < 55) push("tiredBack", -0.6);
  }
  const short = sit.togo <= 2 || sit.los >= 97;
  if (short) {
    push(back && back.hc && back.hc.power ? "powerBack" : "shortYardage", back && back.hc && back.hc.power ? 0.4 : -0.5);
    sd *= 0.8;
  }
  const bust = clamp(type.bust + 0.025 * Math.max(0, box.edge) + (pRun < 0.3 ? 0.02 : 0) - (back && back.hc && back.hc.energy < 55 ? 0.02 : 0), 0.01, 0.2);
  return { mean, sd, bust, box, factors, pRun };
}

export function rollRun(rng, outlook, los) {
  let yards = rng.gauss(outlook.mean, outlook.sd);
  const broke = rng.chance(outlook.bust);
  if (broke) yards = Math.max(yards, 4) + rng.range(8, 30);
  yards = clamp(Math.round(yards), -4, GOAL_OPP - los);
  return { yards, broke, td: los + yards >= GOAL_OPP };
}

// The run's expected yards and how often it "succeeds" for the situation.
export function runOdds(rng, outlook, sit, need, n = 200) {
  let sum = 0;
  let ok = 0;
  for (let i = 0; i < n; i++) {
    const r = rollRun(rng, outlook, sit.los);
    sum += r.yards;
    if (r.yards >= need || r.td) ok += 1;
  }
  return { yards: sum / n, success: ok / n };
}

// Screens: the engine runs the throw and the catch; what the back or
// receiver gets behind his blockers is decided here, like a run.
export function screenOutlook(state, { defense }) {
  const cov = COVERAGES[defense.coverage];
  const factors = [];
  const back = state.concept === "rbScreen";
  let mean = back ? 4.6 : 3.8;
  const push = (label, v) => {
    mean += v;
    if (Math.abs(v) >= 0.35) factors.push({ label, v });
  };
  if (cov.pressure) push("screenVsBlitz", 4.2);
  else if (cov.fake) push("screenVsDroppers", -1.2);
  const man = cov.family === "C0" || cov.family === "C1" || defense.coverage === "twoMan";
  if (!cov.pressure) push(man ? "screenVsMan" : "screenVsZone", man ? 1.4 : -0.6);
  const pRun = defense.pRun ?? 0.5;
  push(pRun < 0.5 ? "rushUpfield" : "rushStayedHome", (0.5 - pRun) * 4.5);
  if (defense.mods && defense.mods.defReact < 1) push("screenSeen", -2.2);
  const catcher = state.carrier ? state.byId[state.carrier] : null;
  if (catcher && catcher.hc && catcher.hc.energy < 55) push("tiredBack", -0.6);
  return { mean, sd: 4.4, bust: clamp(0.07 + (cov.pressure ? 0.07 : 0), 0.02, 0.2), factors, pRun, screen: true };
}

// ---------------------------------------------------------------- the picture

const GAP = { insideZone: 1.5, duo: 1.1, power: 2.7, wideZone: 6.2, counter: 2.8, draw: 0.6 };

// Plays the run out on the field after the engine's mesh: the back follows
// his path to the spot the model gave him, the line moves with the run, the
// defense rallies and one man makes the tackle. Picture only.
export function createRunFilm(state, { runType, side, yards, carrierId = null }) {
  const rb = carrierId ? state.byId[carrierId] : state.byRole.rb;
  if (!rb) return null;
  const los = state.los;
  const endY = los + yards;
  let path;
  let endX;
  if (carrierId) {
    // After a screen catch: upfield from where he caught it, bending inside.
    const inward = Math.sign(state.ballX - rb.x) || 1;
    endX = clamp(rb.x + inward * clamp(yards / 5, 0, 3), 2, FIELD_WIDTH - 2);
    path = [{ x: endX, y: endY }];
  } else {
    const gapX = state.ballX + side * (GAP[runType] ?? 1.5);
    const drift = runType === "wideZone" ? 4 : 1.5;
    endX = clamp(gapX + side * drift * clamp(yards / 6, 0, 2.5), 2, FIELD_WIDTH - 2);
    path = yards > 0 ? [{ x: gapX, y: los - 0.3 }, { x: endX, y: endY }] : [{ x: gapX, y: Math.min(los - 0.5, endY) }];
    if (runType === "counter") path.unshift({ x: rb.x - side * 1.2, y: rb.y + 0.6 });
  }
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
    steer(rb, wp.x, wp.y, dt, { arrive: lastPt && !td, speedFrac: film.idx === 0 && !carrierId ? 0.8 : 0.95 });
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
