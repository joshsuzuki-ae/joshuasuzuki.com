// What a defender in coverage is doing, read from the simulation's own
// record (d.cover) where there is one and otherwise from where he lined
// up and how he and the receiver in front of him move. Everything is
// judged at the moment drawn, so a replay reads the same as live play.
import { clamp, wrap, smooth } from "../../locomotion/math.js";
import { ASK, createTech } from "../../locomotion/steer.js";
import { createKin, trackKin, replayed } from "../../sim-read.js";

const DOWN = -Math.PI / 2, UP = Math.PI / 2;
export const TECHS = ["press", "off", "catch", "bail", "zone"];
const ASKS = { pedal: ASK.pedal, shuffle: ASK.shuffle, run: ASK.run, still: ASK.still };

export function createRead() {
  return {
    K: createTech(), kin: createKin(), fresh: true,
    tech: "", told: false, kind: 0, // kind 0 corner, 1 safety, 2 linebacker
    sx: 0, sy: 0, depth: 0, inside: 1, opened: false, done: false, moved: -1, square: DOWN,
    man: "", has: false, gap: 9, lat: 0, far: 99, toMan: DOWN, mvy: 0, mvx: 0, mdepth: 0, closing: 0,
    toQb: DOWN, hasQb: false, since: 0, drive: 0, jam: 0, wait: 0, watch: DOWN, asked: 0, askedT: 0, coming: false, retreat: 0,
  };
}
export function resetRead(R) {
  R.fresh = true; R.tech = ""; R.told = false; R.opened = R.done = false; R.moved = -1; R.man = ""; R.has = false;
  R.asked = 0; R.coming = false; R.retreat = 0; R.drive = R.jam = R.wait = 0; R.kin.seen = false;
  const K = R.K; K.on = false; K.ask = 0; K.hold = K.go = false; K.bail = 0; K.open = 0; K.chase = false; K.toward = NaN; K.led = false; K.since = 9; K.lane = NaN; K.bailed = 9;
}

// The technique d.cover names, or "".
export function techOf(d) {
  const c = d && d.cover;
  return c && typeof c === "object" && TECHS.includes(c.tech) ? c.tech : "";
}
// Whether d.cover has him opened by `t`.
export function openedAt(d, t) {
  const c = d && d.cover;
  return !!c && typeof c.openT === "number" && Number.isFinite(c.openT) && t >= c.openT;
}
// The gait d.cover logs for `t`, as an ASK. `R`, if given, learns when it began.
export function askOf(d, t, R = null) {
  const c = d && d.cover, L = c && c.gaits;
  if (R) R.askedT = 0;
  if (!Array.isArray(L)) return ASK.none;
  for (let i = L.length - 1; i >= 0; i--) {
    const g = L[i];
    if (!g || typeof g !== "object" || !(g.t <= t)) continue;
    if (R) R.askedT = g.t;
    return (typeof g.gait === "string" && Object.hasOwn(ASKS, g.gait) && ASKS[g.gait]) || ASK.none;
  }
  return ASK.none;
}

const LAG = 0.5, FULL = 40;
// The gait d.cover means at `t`, as an ASK. The log waits a moment before
// it notes a change, so from openT until the next entry he is opening.
// `R`, if given, learns when that began.
function meant(d, t, R) {
  let ask = askOf(d, t, R);
  const c = d.cover, L = c.gaits, logged = Array.isArray(L);
  // A full log has stopped noting changes.
  if (logged && L.length >= FULL && t - R.askedT > 1) return ASK.none;
  if (openedAt(d, t)) {
    const since = t - c.openT;
    if (!logged) { R.askedT = c.openT; return ASK.run; }
    if (c.tech === "bail") {
      // Side-on from openT until the log next says anything but shuffle.
      if (R.askedT <= c.openT && (ask === ASK.none || since < LAG)) { R.askedT = c.openT; return ASK.shuffle; }
      return ask;
    }
    if (ask !== ASK.run && R.askedT <= c.openT && since < LAG) { R.askedT = c.openT; return ASK.run; }
    if (ask === ASK.run && R.askedT < c.openT) R.askedT = c.openT;
    return ask || ASK.still;
  }
  return ask || (logged ? ASK.still : ASK.none);
}

// Whether a bail defender has left his side-on run by `t`.
function bailOver(d, t) {
  const c = d.cover, L = c.gaits;
  if (!Array.isArray(L)) return false;
  for (let i = L.length - 1; i >= 0; i--) {
    const g = L[i];
    if (!g || typeof g !== "object" || !(g.t <= t)) continue;
    if (g.t <= c.openT) break;
    if (g.gait !== "shuffle") return true;
  }
  return false;
}

// Whether the record has him already running, hips open, before `t0`.
function ranBefore(d, t0) {
  const c = d.cover, L = c.gaits;
  if (!openedAt(d, t0)) return false;
  if (!Array.isArray(L)) return true;
  let g = null;
  for (let i = L.length - 1; i >= 0; i--) if (L[i] && typeof L[i] === "object" && L[i].t < t0 - 0.02) { g = L[i]; break; }
  if (c.tech === "bail") return true;
  return !g || g.t <= c.openT || g.gait === "run";
}

// The technique his alignment suggests.
export function guessTech(pos, depth) {
  if (pos === "LB") return "zone";
  if (depth < 3) return pos === "S" && depth > 2.4 ? "zone" : "press";
  if (pos === "S") return "zone";
  return depth > 11 ? "zone" : "off";
}

function spot(R, p, s, I) {
  let x = I.x - I.vx * Math.min(s.t, 1) * 0.5, y = I.y - I.vy * Math.min(s.t, 1) * 0.5;
  if (s.t > 0.1) {
    const h = p.truePre || p.show;
    if (h && Number.isFinite(h.x) && Number.isFinite(h.y)) { x = h.x; y = h.y; }
  }
  R.sx = x; R.sy = y; R.depth = Number.isFinite(s.los) ? y - s.los : 6;
  const mid = Number.isFinite(s.ballX) ? s.ballX : 26.65;
  // Facing the backfield, the middle lies to his left when he is left of it.
  R.inside = x < mid ? 1 : -1;
}

// The receiver he plays: the one in his lane, kept once found.
function findMan(R, I, men, wide) {
  let best = 1e9, who = null;
  for (let i = 0; i < men.length; i++) {
    const it = men[i], dx = it.x - I.x, dy = I.y - it.y;
    if (dy < -6 || dy > 16 || Math.abs(dx) > wide) continue;
    let c = Math.abs(dx) * 1.6 + Math.abs(dy) * 0.5;
    if (it.p.id === R.man) c -= 2.5;
    if (c < best) { best = c; who = it; }
  }
  return who;
}

// Gone backward at once from the line.
function leaves(R, I, fresh) {
  const back = I.vy, t = R.since;
  return fresh ? t > 0.3 && t < 2 && I.y - R.sy > 3 * t - 0.5 && back > 2.5 : t < 0.5 && back > 1.1 && back > Math.abs(I.vx) * 0.8;
}

// R: createRead(). m: the man. T: inp.steer. men, qb: driver items.
export function readCover(R, m, F, T, men, qb, dt) {
  const I = m.intent, p = m.it.p, s = F.play, K = R.K, S = m.anim.steer, t = s.t || 0;
  const fresh = R.fresh, air = s.phase === "air";
  const since = (R.since = t);
  const v = I.speed, dir = Math.atan2(I.vy, I.vx);
  trackKin(R.kin, p, s, I.vx, I.vy, dt, fresh, F.ctx);
  // The record is written at the snap; nothing of it shows before.
  const told = s.phase === "presnap" ? "" : techOf(p);
  if (fresh) {
    spot(R, p, s, I);
    R.kind = p.pos === "LB" ? 2 : p.pos === "S" ? 1 : 0;
    R.tech = told || guessTech(p.pos, R.depth);
    R.square = DOWN;
  } else if (told && !R.told) { R.tech = told; R.done = false; }
  R.told = !!told;
  R.watch = T.watch;

  // ---- Whom he plays.
  const who = findMan(R, I, men, R.kind === 0 ? 6 : 5);
  R.has = !!who;
  if (who) {
    const q = who.p, dx = who.x - I.x, dy = who.y - I.y;
    R.man = q.id; R.gap = -dy; R.lat = dx; R.far = Math.sqrt(dx * dx + dy * dy);
    R.toMan = Math.atan2(dy, dx); R.mvx = q.vx || 0; R.mvy = q.vy || 0;
    R.mdepth = Number.isFinite(s.los) ? who.y - s.los : 0;
    R.closing = R.mvy - I.vy;
  } else { R.gap = 9; R.lat = 0; R.far = 99; R.mvx = R.mvy = R.closing = 0; }
  R.hasQb = !!qb;
  if (qb) R.toQb = Math.atan2(qb.y - I.y, qb.x - I.x);

  if (R.moved < 0 && v > 1) R.moved = since;
  const back = I.vy;
  const scramble = !!(s.free && s.scramble && (!replayed(s, F.ctx) || t >= (s.scramble.t0 || 0)));
  // The log goes on through the ball's flight: breaking on it is a run.
  const ask = (R.asked = told && !scramble ? meant(p, t, R) : ASK.none);
  const logged = ask !== ASK.none;
  const flipAt = p.hipFlipAt, flipped = typeof flipAt === "number" && Number.isFinite(flipAt) && t >= flipAt;
  const away = Math.abs(wrap(T.watch - DOWN));

  // ---- Without a record, what he does first tells a bail or a catch.
  if (!told && !R.opened && R.kind !== 2) {
    if (R.tech === "press") { if (leaves(R, I, fresh)) R.tech = "bail"; }
    else if (R.tech === "off" && R.moved < 0 && since > 0.4 && R.depth < 7 && R.has && R.mvy > 2) R.tech = "catch";
  }
  const tech = R.tech, press = tech === "press", ketch = tech === "catch", bail = tech === "bail", off = tech === "off";
  const corner = (press || ketch || off) && R.kind !== 2;

  // ---- Square: to the line, a little toward his man or the quarterback.
  let sq = DOWN;
  if (scramble || air) sq = DOWN + clamp(wrap(T.watch - DOWN), -1.6, 1.6) * (scramble ? 1 : 0.6);
  else if (corner && R.has && R.gap > 0.3) sq = DOWN + clamp(wrap(R.toMan - DOWN), -0.6, 0.6) * (press ? 0.5 : 0.4) + clamp(wrap(T.watch - DOWN), -1.2, 1.2) * (press ? 0 : 0.12);
  else if (!corner) sq = DOWN + clamp(wrap(T.watch - DOWN), -1.3, 1.3) * (away > 1.5 ? 0.3 : 0.45);
  if (fresh) R.square = since < 0.3 ? DOWN : sq; else R.square += clamp(wrap(sq - R.square), -3 * dt, 3 * dt);
  K.square = R.square;

  // ---- What his hips are asked.
  K.on = true; K.ask = ask; K.hold = K.go = false; K.bail = 0; K.chase = false; K.toward = NaN;
  // The simulation's own facing reads the same however the play is shown.
  K.led = logged && Number.isFinite(p.facing); K.since = 9; K.lane = NaN; K.bailed = 9;
  if (!logged) R.coming = false;
  K.back = told ? 6.4 : 7.6; K.side = 6.6;
  // Out of a pedal the hips take a little longer than out of press.
  K.quick = press ? 1.05 : ketch ? 0.95 : 0.8;
  K.slide = R.kind === 2 ? 1 : R.kind === 1 ? 0.8 : 0.4;
  if (air && !logged) { K.back = 4.5; K.side = 4; }

  const isOpen = !fresh && S.tech && S.opened;
  if (isOpen && (back > 0.5 || S.from !== 0)) R.opened = true;

  // Which way to open: toward his man, else inside.
  if (R.has && Math.abs(R.lat) > 0.3 && R.far < 10) K.open = R.lat > 0 ? 1 : -1;
  else if (Math.abs(I.vx) > 0.8) K.open = I.vx > 0 ? 1 : -1;
  else K.open = R.inside;

  const opened = told && openedAt(p, t);
  if (opened && fresh) R.opened = true;
  if (logged) {
    if (bail && opened && !bailOver(p, t) && ask === ASK.shuffle) K.bail = 1;
    else if (ask === ASK.run) {
      const marks = p.cover.openT === null || typeof p.cover.openT === "number";
      const B = air ? s.ball : null, to = B && B.target;
      if (to && Number.isFinite(to.x) && Number.isFinite(to.y)) {
        // Breaking on the ball, he plants out of what carries him away from it.
        const aim = Math.atan2(to.y - I.y, to.x - I.x), off = Math.abs(wrap(dir - aim));
        const rel = Number.isFinite(B.releaseT) ? B.releaseT : 0, gone = t - Math.max(R.askedT, rel);
        K.since = gone;
        if (K.led) {
          // Whether he was square as the ball left is in the record, so a
          // cut into the flight finds him as playing through would.
          const ran = ranBefore(p, rel);
          if (ran) K.since = 9;
          if (!isOpen) {
            if (!ran && off > 1.3 && gone < 0.9 && (v < 2 || (v < 4.5 && R.kin.accel < 0.5))) K.hold = true;
            else K.chase = true;
          }
        } else if (!isOpen) {
          if (off > 1.3 && gone < 0.9 && (R.kin.accel < 0.5 || v < 2)) K.hold = true;
          else K.chase = true;
        }
      } else if (isOpen) K.chase = true;
      else if (marks && !opened) {
        // A run with his hips never opened is ground taken forward.
        if (Math.abs(wrap(dir - R.square)) > 1.5 && v < 5.5) K.hold = true;
        else K.chase = true;
      } else if (opened && t - p.cover.openT < 0.6) K.go = true;
      // The entry that follows openT only notes the turn begun there.
      if (!(to && Number.isFinite(to.x) && Number.isFinite(to.y))) K.since = t - (opened && R.askedT - p.cover.openT < LAG ? p.cover.openT : R.askedT);
      if (bail && opened && t - R.askedT < 0.6 && !bailOver(p, R.askedT - 0.02)) { K.since = 9; K.bailed = t - R.askedT; }
    }
    // Pulling up out of a run to come back the way the simulation looks,
    // his hips come round with the plant. Kept until he is going again.
    const round = Math.abs(wrap(T.watch - dir));
    if (K.led) R.coming = isOpen && ask === ASK.run && v < 3 && round > 1.2;
    else if (isOpen && ask === ASK.run && (R.coming ? v < 2.5 && (round > 0.8 || v < 1) : v < 3.2 && round > 1.6 && R.kin.accel < -1.5)) { R.coming = true; K.toward = T.watch; }
    else R.coming = false;
  } else if (bail && !told && !air && !scramble) {
    if (!R.done) {
      if ((flipped && v > 7.4) || v > 7.8 || (R.has && R.gap < 0.3 && since > 0.8 && v > 6)) R.done = true;
      if ((since > 1 && back < 1.5) || since > 2.4) R.done = true;
    }
    if (!R.done && (back > 0.8 || (isOpen && back > 0))) K.bail = 1;
  } else if (!air && !scramble && !bail) {
    if ((press || ketch) && !R.opened && R.has && R.far < 7) {
      // Patient: square until his man is on him or he has to run.
      const near = press ? 0.4 : 1.8, most = press ? 3.3 : 3.2;
      if (R.gap > near && v < most && Math.abs(R.lat) < 3) K.hold = true;
      else if (press && R.gap < 0.8 && back > 1.2) K.go = true;
    }
  }
  K.angle = 1.2 - 0.35 * smooth(3.5, 7, v);
  if (K.bailed < 1) K.inside = Math.sign(wrap((R.inside > 0 ? 0 : Math.PI) - UP));
  if (K.bail) {
    // Hips open toward the middle of the field.
    const d = v > 0.6 ? dir : UP;
    // A bail goes down the field; his first slow steps say little of where.
    K.lane = told ? UP + clamp(wrap(d - UP), -0.9, 0.9) * smooth(0.8, 3.5, v) : NaN;
    if (told) K.since = t - p.cover.openT;
    K.inside = Math.sign(wrap((R.inside > 0 ? 0 : Math.PI) - (told ? K.lane : d))) || 1;
    K.open = -K.inside;
    if (v <= 0.6 && !K.led && !(isOpen && S.bail > 0)) { K.bail = 0; K.ask = ASK.none; K.square = DOWN + R.inside * 0.9; }
  }
  if (fresh && !told && !K.bail && v > 1.5 && away > 1.6 && Math.abs(wrap(T.watch - dir)) < 1) R.opened = true;

  // ---- Driving forward out of a plant or on the ball.
  const push = smooth(1.5, 6, R.kin.accel);
  const fwd = v > 0.5 ? smooth(0.3, 0.8, Math.cos(dir - R.square)) : 0;
  // Stopping his retreat to come forward, he breaks on it.
  const backNow = v * -Math.cos(dir - R.square);
  R.retreat = fresh ? Math.max(0, backNow) : Math.max(backNow, R.retreat - dt * 2.5);
  const broke = smooth(1.2, 2.4, R.retreat) * smooth(0.2, 1.2, -backNow) * (R.tech === "press" && !R.opened ? 0 : 1);
  // Creeping up to meet his man is no drive.
  const chase = air && (!logged || ask === ASK.run);
  const want = Math.max(push * fwd * smooth(1.2, 3, v), 0.9 * broke, chase && v > 1.5 ? 0.5 + 0.5 * push : 0) * (1 - smooth(6.5, 9, v));
  R.drive = fresh ? want : R.drive + (want - R.drive) * (1 - Math.exp(-dt / (want > R.drive ? 0.06 : 0.35)));

  // ---- Hands ready to strike in press, and the patience of a catch.
  const jam = (press || (ketch && R.kind === 0)) && !air && R.has && R.mdepth < (press ? 6 : 9) ? (1 - smooth(press ? 1.9 : 1.6, press ? 3 : 2.8, R.far)) * (press ? 1 : 0.6) * (R.opened && isOpen ? 1 - smooth(0.3, 0.7, S.openT) : 1) : 0;
  R.jam = fresh ? jam : R.jam + (jam - R.jam) * (1 - Math.exp(-dt / 0.08));
  const wait = ketch && !isOpen && R.has ? 1 - smooth(2, 5, R.gap) : 0;
  R.wait = fresh ? wait : R.wait + (wait - R.wait) * (1 - Math.exp(-dt / 0.12));
  R.fresh = false;
  return R;
}
