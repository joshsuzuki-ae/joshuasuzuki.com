import { clamp, lerp } from "./geom.js";
import { FIELD_WIDTH as FIELD_W } from "./field.js";
import { steer, delayedState } from "./players.js";

function inZone(z, los, x, y, pad = 0) {
  const d = y - los;
  return x >= z.x0 - pad && x <= z.x1 + pad && d >= z.d0 - pad && d <= z.d1 + pad;
}

function project(p, t) {
  return { x: p.x + p.vx * t, y: p.y + p.vy * t };
}

// How hard this defender bites on the QB's eyes this tick (0..1).
function eyePull(state, d) {
  const eyes = state.qbEyes;
  if (!eyes || state.ball.state !== "held") return null;
  const k = state.knobs.eyeBite * (0.6 + Math.min(eyes.stare, 1.2));
  return { x: eyes.x, y: eyes.y, k: clamp(k * d.ai.eyeTrust, 0, 0.85) };
}

const MAX_ADD_ONS = 2; // defenders a snap who rush because their man stayed in

function manCover(state, d, dt, a = d.ai.assign) {
  const r = state.byId[a.targetId];
  if (!r) return zoneCover(state, d, dt, state.zones.hookMid);
  const los = state.los;
  const qb = state.qb;
  // Scramble drill: man defenders stay with their man but peel toward the QB
  // about half a second after he leaves the pocket.
  if (state.scramble && state.t - state.scramble.t0 > 0.5 && r.y - los < 6 && Math.hypot(qb.x - d.x, qb.y - d.y) < 9) {
    d.faceTarget = null;
    steer(d, qb.x, qb.y, dt, { arrive: false });
    return;
  }
  // His man stayed in to block. A linebacker on him adds on to the rush, at
  // most two of them a snap; anyone else (a safety or corner on a tight end,
  // a third linebacker) drops to help underneath and picks his man back up if
  // he releases. If he stepped up for a run fake he is stuck in his run fit
  // until he finds the ball.
  if (r.status === "blocking") {
    if (a.addOn === undefined) {
      a.addOn = !!a.hug && d.pos === "LB" && (state.addOns || 0) < MAX_ADD_ONS;
      if (a.addOn) state.addOns = (state.addOns || 0) + 1;
    }
    if (!a.addOn) return zoneCover(state, d, dt, state.zones.hookMid);
    if (d.ai.paBite && state.t < d.ai.addOnAt) {
      d.faceTarget = { x: qb.x, y: qb.y };
      steer(d, d.x, d.ai.biteY, dt, { speedFrac: 0.5 });
      return;
    }
    d.ai.rushConvert = true;
    return;
  }
  // Cushion is measured from the line for a man who starts behind it (a back),
  // or the defender drops to stay eight yards on top of a back in the backfield.
  if (a.cushion0 === undefined) a.cushion0 = Math.max(0, d.y - Math.max(r.y, los));
  const seen = delayedState(r, state.t, d.ai.react);
  const insideSign = r.x < state.ballX ? 1 : -1;
  const lead = 0.25;
  const vertical = seen.vy > 3.2 && Math.abs(seen.vx) < seen.vy * 0.8;
  const gained = Math.max(0, r.y - r.home.y);
  const trail = a.trail || a.press;
  let tx = seen.x + seen.vx * lead + insideSign * (trail ? 0.55 : 0.8);
  let ty;
  const seenSpeed = Math.hypot(seen.vx, seen.vy);
  if (!trail && gained < 2.5 && seenSpeed < 3.2) {
    // Read step: hold the cushion and leverage until the release declares.
    ty = r.y + Math.max(1.5, a.cushion0 - gained);
    d.faceTarget = { x: qb.x, y: qb.y };
    steer(d, seen.x + insideSign * 0.9, ty, dt, { speedFrac: 0.6 });
    return;
  }
  if (vertical) {
    // On a vertical stem: off-man keeps a shrinking cushion on top; press and
    // trail technique ride the hip.
    const cushion = trail ? -0.4 : Math.max(1.1, a.cushion0 - gained * 0.6);
    ty = r.y + cushion;
    const flip = cushion < 3 || r.y > d.y - 4;
    d.faceTarget = flip ? null : { x: qb.x, y: qb.y };
    if (!flip) tx = seen.x + insideSign * 0.9;
  } else {
    // Break or settle: drive on what he saw a reaction-time ago.
    ty = seen.y + seen.vy * lead + (trail ? -0.4 : 0.3);
    d.faceTarget = null;
  }
  steer(d, tx, ty, dt, { arrive: false });
}

// Third or fourth and a few: an underneath zone defender doesn't just wall a
// crosser in front of the sticks, he cuts him. The first defender the crosser
// runs at takes him: he steps into his path, gets his hands on him inside the
// five yards where that's legal, and carries him across the field. What it
// costs the defense is the zone that man left.
const CUT_REACH = 4; // yards: how close a crosser comes before the defender takes him
const CONTACT_REACH = 1.8; // yards: close enough to get hands on him
const CONTACT_DEPTH = 5; // yards past the line where contact is legal
const CONTACT_SPEED = 0.45; // the share of his speed a receiver keeps while he fights through it
const CONTACT_TIME = 0.6; // seconds a defender can hold him up

export function shortYardage(state) {
  return state.down >= 3 && state.togo <= 4;
}

// A crosser in front of the sticks, running flat across the field.
function crossing(state, r) {
  if (!r.crosser || r.status === "blocking") return false;
  const depth = r.y - state.los;
  return depth >= 0.5 && depth <= state.togo + 3 && Math.abs(r.vx) >= 4 && Math.abs(r.vx) >= 1.5 * Math.abs(r.vy);
}

function cutCrosser(state, d, dt) {
  let cut = d.ai.cut;
  if (!cut) {
    if (state.ball.state !== "held") return false;
    let best = null;
    let bestD = CUT_REACH;
    for (const r of state.receivers) {
      if (r.cutBy || !crossing(state, r)) continue;
      // He has to be in front of where the crosser is going, not chasing him.
      const ahead = (d.x - r.x) * Math.sign(r.vx);
      const dist = Math.hypot(d.x - r.x, d.y - r.y);
      if (ahead > -1 && dist < bestD) {
        bestD = dist;
        best = r;
      }
    }
    if (!best) return false;
    best.cutBy = d.id;
    cut = d.ai.cut = { targetId: best.id, trail: true, collided: false };
  }
  const r = state.byId[cut.targetId];
  // Contact is legal only until the ball is thrown.
  if (!cut.collided && r.y - state.los <= CONTACT_DEPTH && state.ball.state === "held") {
    if (Math.hypot(d.x - r.x, d.y - r.y) < CONTACT_REACH) {
      // The collision: the crosser has to fight through him.
      cut.collided = true;
      r.contact = { by: d.id, until: state.t + CONTACT_TIME };
      r.held = CONTACT_SPEED;
    } else if ((d.x - r.x) * Math.sign(r.vx) > 0) {
      // Leverage: into the crosser's path, square to him.
      d.faceTarget = { x: r.x, y: r.y };
      steer(d, r.x + r.vx * 0.25, r.y + r.vy * 0.25, dt, { arrive: false });
      return true;
    }
  }
  // The carry: on his hip across the field.
  manCover(state, d, dt, cut);
  return true;
}

// A receiver in a defender's hands gets free when the time is up, when he is
// past the five yards, when the defender has fallen off him, or when the ball
// is thrown (holding on after that is pass interference).
export function contactStep(state, r) {
  const c = r.contact;
  if (!c) return;
  const d = state.byId[c.by];
  if (state.t >= c.until || state.ball.state !== "held" || r.y - state.los > CONTACT_DEPTH + 1 || !d || Math.hypot(d.x - r.x, d.y - r.y) > CONTACT_REACH + 1) {
    r.contact = null;
    r.held = 1;
  }
}

function threatScore(z, los, r, d) {
  const depth = r.y - los;
  if (z.kind === "deep") return depth + (r.vy > 3 ? 6 : 0);
  // Underneath: closer to the defender and in front of him matters most.
  return 20 - Math.hypot(r.x - d.x, r.y - d.y) + (depth > 2 ? 2 : 0);
}

// With everybody kept in to block, the coverage outnumbers the routes by
// this many or more (seven in coverage on two routes), and a dropper with
// nobody in his zone finds work: an underneath man walls the nearest route,
// a deep man gets on top of the nearest vertical (with the safety who has
// it, a bracket on the post). A man defender whose man stays in and doesn't
// add on drops to the middle hook and does the same: he robs the nearest
// route. With a third route out (a back checking and releasing) they don't.
const HELP_EXCESS = 5;
const HELP_REACH_UNDER = 14; // yards from him to a route he'll help on underneath
const HELP_DEEP_MIN = 10; // a route this far downfield is a vertical for a deep man

function helping(state) {
  if (state.helpCount === undefined || state.helpCountT !== state.t) {
    let routes = 0;
    let cover = 0;
    for (const r of state.receivers) if (r.route && !r.route.block) routes++;
    for (const d of state.defense) if (!d.rush || d.rush.phase === "dropped") cover++;
    state.helpCount = cover - routes;
    state.helpCountT = state.t;
  }
  return state.helpCount >= HELP_EXCESS;
}

function helpTarget(state, d, z) {
  const los = state.los;
  let best = null;
  let bestD = Infinity;
  for (const r of state.receivers) {
    if (r.status === "blocking" || !r.route || r.route.block) continue;
    const pr = project(r, 0.5);
    const depth = pr.y - los;
    const dist = Math.hypot(pr.x - d.x, pr.y - d.y);
    if (z.kind === "deep" ? depth < HELP_DEEP_MIN : dist > HELP_REACH_UNDER) continue;
    if (dist < bestD) {
      bestD = dist;
      best = r;
    }
  }
  return best;
}

function zoneCover(state, d, dt, z) {
  const los = state.los;
  const qb = state.qb;
  const t = state.t;
  const land = { x: z.lx, y: los + z.ld };
  const rotateDelay = d.ai.rotateDelay || 0;
  // Disguised defenders spend the first beat rotating to their real landmark.
  if (t < rotateDelay) {
    d.faceTarget = { x: qb.x, y: qb.y };
    steer(d, land.x, land.y, dt, { speedFrac: 1 });
    return;
  }
  if (z.kind === "under" && shortYardage(state) && cutCrosser(state, d, dt)) return;
  const look = z.kind === "deep" ? 0.8 : 0.45;
  let best = null;
  let bestScore = -Infinity;
  for (const r of state.receivers) {
    if (r.status === "blocking") continue;
    const pr = project(r, look);
    if (!inZone(z, los, pr.x, pr.y, z.kind === "deep" ? 2 : 1.5) && !inZone(z, los, r.x, r.y, 0.5)) continue;
    let sc = threatScore(z, los, r, d) + d.ai.bias * (r.id.charCodeAt(r.id.length - 1) % 3);
    if (z.flat && r.y - los < 6) sc += 8;
    if (z.seamFlat && r.y - los > 5 && r.vy > 3 && Math.abs(r.x - z.lx) < 6) sc += 12;
    if (z.flatCurl) {
      const inFlat = r.y - los < 5 && Math.abs(r.x - state.ballX) > 8;
      sc += inFlat ? 4 + d.ai.expand * 8 : 6;
    }
    if (sc > bestScore) {
      bestScore = sc;
      best = r;
    }
  }
  let tx = land.x;
  let ty = land.y;
  const pull = eyePull(state, d);
  // Nobody in his zone, and nobody much to cover anywhere: he helps.
  const help = !best && helping(state) ? helpTarget(state, d, z) : null;
  if (help) {
    d.faceTarget = { x: qb.x, y: qb.y };
    const pr = project(help, 0.35);
    if (z.kind === "deep") {
      // On top of him: the throw has to go over two.
      tx = pr.x;
      ty = Math.max(land.y - 2, pr.y + 2.2);
    } else {
      // Under him, in the lane from the quarterback.
      const lx = pr.x - qb.x;
      const ly = pr.y - qb.y;
      const l = Math.hypot(lx, ly) || 1;
      tx = pr.x - (lx / l) * 2.4;
      ty = Math.max(pr.y - (ly / l) * 2.4, los + 2.5);
    }
    steer(d, tx, ty, dt, { speedFrac: 1 });
    return;
  }
  if (z.kind === "deep") {
    d.faceTarget = { x: qb.x, y: qb.y };
    if (z.quarter === "inside") best = quarterInsideRead(state, d, z) || best;
    if (z.quarter === "outside") {
      const side = d.x < state.ballX ? -1 : 1;
      const one = outsideMost(state, side);
      if (z.palms) {
        // Two-read corner: #2 out to the flat fast means drive on him.
        const two = secondFrom(state, side);
        if (two && two.y - los < 6 && Math.abs(two.vx) > 3 && Math.sign(two.vx) === side && state.t < 1.8) {
          d.faceTarget = { x: qb.x, y: qb.y };
          const pr = project(two, 0.3);
          steer(d, pr.x, pr.y, dt, { arrive: false });
          return;
        }
      }
      if (one && one.y - los > 7 && one.vy > 2) best = one;
    }
    if (best) {
      const pr = project(best, 0.35);
      const cushion = 2.2 + Math.max(0, 7 - (best.y - los)) * 0.25;
      tx = lerp(land.x, pr.x, z.quarter ? 0.9 : 0.72);
      ty = Math.max(land.y, pr.y + cushion);
      if (best.y > d.y - 3.5 && best.vy > 4) d.faceTarget = null; // flip hips and run
    } else if (pull) {
      const middle = z.x0 > 5 && z.x1 < FIELD_W - 5;
      const cap = middle ? 6 : 1.6;
      tx += clamp((pull.x - tx) * pull.k * (middle ? 0.6 : 0.25), -cap, cap);
    }
    tx = clamp(tx, z.x0 - 1, z.x1 + 1);
  } else {
    d.faceTarget = { x: qb.x, y: qb.y };
    if (best) {
      const pr = project(best, 0.3);
      if (z.flat && best.y - los > 9 && best.vy > 3) {
        // Cover 2 corner: squat, then sink under a vertical #1 to the hole.
        tx = pr.x;
        ty = Math.min(pr.y - 1.2, los + 12);
      } else if (z.seamFlat && best.vy > 3 && best.y - los > 5 && best.y - los < 16) {
        // Match: carry the vertical, staying on his inside hip.
        tx = pr.x + (pr.x < state.ballX ? 0.9 : -0.9);
        ty = pr.y - 0.4;
      } else if (z.robber) {
        tx = pr.x;
        ty = clamp(pr.y, los + 7, los + 13);
      } else {
        // Wall the receiver: get into the throwing lane in front of him.
        const lx = pr.x - qb.x;
        const ly = pr.y - qb.y;
        const l = Math.hypot(lx, ly) || 1;
        const wall = best.y - los < 4 ? 1.3 : 2.4;
        tx = pr.x - (lx / l) * wall;
        ty = pr.y - (ly / l) * wall;
        ty = Math.max(ty, los + 2.5);
      }
      if (pull) {
        tx = lerp(tx, pull.x, pull.k * 0.35);
        ty = lerp(ty, pull.y, pull.k * 0.2);
      }
    } else if (pull) {
      tx = lerp(tx, pull.x, pull.k * 0.75);
      ty = lerp(ty, clamp(pull.y, los + 4, los + 12), pull.k * 0.5);
    }
    tx = clamp(tx, z.x0 - 2.5, z.x1 + 2.5);
    ty = clamp(ty, los + 1.5, los + z.d1 + 2);
  }
  const far = Math.hypot(tx - d.x, ty - d.y) > 4;
  steer(d, tx, ty, dt, { speedFrac: far ? 1 : 0.85 });
}

function secondFrom(state, side) {
  const mine = state.receivers.filter((r) => (r.x < state.ballX ? -1 : 1) === side && r.status !== "blocking").sort((a, b) => Math.abs(b.x - state.ballX) - Math.abs(a.x - state.ballX));
  return mine[1] || null;
}

function outsideMost(state, side) {
  let best = null;
  for (const r of state.receivers) {
    if ((r.x < state.ballX ? -1 : 1) !== side || r.status === "blocking") continue;
    if (!best || Math.abs(r.x - state.ballX) > Math.abs(best.x - state.ballX)) best = r;
  }
  return best;
}

// Quarters safety: if #2 goes vertical, carry him; otherwise help over #1.
function quarterInsideRead(state, d, z) {
  const side = z.lx < state.ballX ? -1 : 1;
  const mine = state.receivers.filter((r) => (r.x < state.ballX ? -1 : 1) === side && r.status !== "blocking").sort((a, b) => Math.abs(b.x - state.ballX) - Math.abs(a.x - state.ballX));
  const two = mine[1];
  const one = mine[0];
  if (two && two.y - state.los > 7 && two.vy > 2.5) return two;
  if (state.t > 1.0 && one && one.y - state.los > 8) return one;
  return null;
}

// After the throw: break on the ball once the defender has read it.
export function reactToBall(state, d, dt) {
  const ball = state.ball;
  const tSince = state.t - ball.releaseT;
  const react = d.faceTarget ? d.ai.ballReact : d.ai.ballReact + 0.18;
  if (tSince < react) return false;
  const remain = Math.max(0.05, ball.T - (state.t - ball.releaseT));
  const dx = ball.target.x - d.x;
  const dy = ball.target.y - d.y;
  const dist = Math.hypot(dx, dy);
  const reach = d.attrs.speed * remain * 1.05 + 2;
  if (dist > reach + 6 && dist > 14) {
    // Out of the play: pursue the likely catch point for the tackle.
    steer(d, ball.target.x, ball.target.y + 2, dt, { arrive: false, speedFrac: 0.9 });
    d.faceTarget = null;
    return true;
  }
  d.faceTarget = null;
  // A throw at the line (a screen, a swing): he can't beat the ball there, so
  // he drives at full speed to where the receiver will be just after the
  // catch instead of pulling up on the spot.
  const r = ball.targetId ? state.byId[ball.targetId] : null;
  if (r && ball.target.y < state.los + 2 && dist > d.attrs.speed * remain) {
    const lead = Math.min(0.8, (dist - d.attrs.speed * remain) / d.attrs.speed);
    steer(d, ball.target.x + r.vx * lead, ball.target.y + r.vy * lead, dt, { arrive: false });
    return true;
  }
  steer(d, ball.target.x, ball.target.y, dt, { arrive: true });
  return true;
}

export function coverageStep(state, d, dt) {
  const a = d.ai.assign;
  if (state.ball.state === "air") {
    if (reactToBall(state, d, dt)) return;
  }
  if (a.t === "man") return manCover(state, d, dt);
  if (a.t === "zone") return zoneCover(state, d, dt, state.zones[a.zone] || state.zones.hookMid);
  if (a.t === "spy") {
    const qb = state.qb;
    d.faceTarget = { x: qb.x, y: qb.y };
    steer(d, qb.x, Math.max(state.los + 4, qb.y + 6), dt);
  }
}
