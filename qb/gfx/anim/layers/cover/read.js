// What a defender in coverage is doing, read from the simulation's own
// record (d.cover) where there is one and otherwise from where he lined
// up and how he and the receiver in front of him move. Everything is
// judged at the moment drawn, so a replay reads the same as live play.
import { clamp, wrap, smooth } from "../../locomotion/math.js";
import { ASK, createTech } from "../../locomotion/steer.js";
import { createKin, trackKin, replayed } from "../../sim-read.js";

const DOWN = -Math.PI / 2, UP = Math.PI / 2;
export const TECHS = ["press", "off", "catch", "bail", "zone"];
const ASKS = { pedal: ASK.pedal, backpedal: ASK.pedal, back: ASK.pedal, shuffle: ASK.shuffle, slide: ASK.shuffle, bail: ASK.shuffle, cross: ASK.shuffle, crossover: ASK.shuffle, run: ASK.run, turn: ASK.run, drive: ASK.run, sprint: ASK.run, still: ASK.still, hold: ASK.still, wait: ASK.still };

export function createRead() {
  return {
    K: createTech(), kin: createKin(), fresh: true,
    tech: "", told: false, kind: 0, // kind 0 corner, 1 safety, 2 linebacker
    sx: 0, sy: 0, depth: 0, inside: 1, opened: false, done: false, moved: -1, still: 0, square: DOWN,
    man: "", has: false, gap: 9, lat: 0, far: 99, toMan: DOWN, mvy: 0, mvx: 0, mdepth: 0, closing: 0,
    toQb: DOWN, hasQb: false, since: 0, deep: 0, gait: "", drive: 0, jam: 0, wait: 0, watch: DOWN, asked: 0, askedT: 0, rash: false, fickle: 0, marks: false, judged: false, early: false, doubt: false,
  };
}
export function resetRead(R) {
  R.fresh = true; R.tech = ""; R.told = false; R.opened = R.done = false; R.moved = -1; R.still = 0; R.man = ""; R.has = false;
  R.rash = R.marks = R.judged = R.early = R.doubt = false; R.fickle = 0;
  R.gait = ""; R.drive = R.jam = R.wait = 0; R.kin.seen = false;
  const K = R.K; K.on = false; K.ask = 0; K.hold = K.go = false; K.bail = 0; K.open = 0; K.calm = 0;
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

// How far the log before `t` can be taken at its word. `R.rash`: he was
// told to run almost at the snap. `R.fickle`: how many changes of gait
// lately came hard on one another. `R.marks`: the record keeps an openT.
function weigh(R, d, t) {
  const c = d.cover, L = c.gaits;
  R.rash = openedAt(d, t) && c.openT < 0.65;
  R.marks = c.openT === null || typeof c.openT === "number";
  let n = 0;
  if (Array.isArray(L)) for (let i = L.length - 1; i > 0; i--) {
    const g = L[i], h = L[i - 1];
    if (!g || !h || !(g.t <= t)) continue;
    if (t - g.t > 2.5) break;
    if (g.t - h.t < 0.33) n++;
  }
  R.fickle = n;
}

// The technique his alignment suggests.
export function guessTech(pos, depth) {
  if (pos === "LB") return "zone";
  if (depth < 3) return pos === "S" && depth > 2.4 ? "zone" : "press";
  if (pos === "S") return "zone";
  return depth > 11 ? "zone" : "off";
}
// The technique shown for the one named. A man defender told to catch
// from right on the line is pressing.
function shown(told, kind, depth) {
  return told === "catch" && kind === 0 && depth < 2.6 ? "press" : told;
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
  const told = techOf(p);
  if (fresh) {
    spot(R, p, s, I);
    R.kind = p.pos === "LB" ? 2 : p.pos === "S" ? 1 : 0;
    R.tech = told ? shown(told, R.kind, R.depth) : guessTech(p.pos, R.depth);
    R.square = DOWN;
  } else if (told && !R.told) R.tech = shown(told, R.kind, R.depth);
  R.told = !!told;
  R.deep = Number.isFinite(s.los) ? I.y - s.los : R.depth;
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
  // The log stops once he breaks on the ball.
  const logged = !!told && !air && !scramble;
  const ask = (R.asked = logged ? askOf(p, t, R) : ASK.none);
  if (logged) weigh(R, p, t);
  const flipAt = p.hipFlipAt, flipped = typeof flipAt === "number" && Number.isFinite(flipAt) && t >= flipAt;
  const away = Math.abs(wrap(T.watch - DOWN));

  // ---- What he does first tells a bail, and without a record a catch.
  if (!R.opened && R.kind !== 2) {
    if ((told ? R.tech === "zone" && R.kind === 0 && R.depth < 3.2 : R.tech === "press")) { if (leaves(R, I, fresh)) R.tech = "bail"; }
    else if (!told && R.tech === "off" && R.moved < 0 && since > 0.4 && R.depth < 7 && R.has && R.mvy > 2) R.tech = "catch";
  }
  const tech = R.tech, press = tech === "press", ketch = tech === "catch", bail = tech === "bail", off = tech === "off";
  const corner = (press || ketch || off) && R.kind !== 2;

  // ---- Square: to the line, a little toward his man or the quarterback.
  let sq = DOWN;
  if (scramble || air) sq = DOWN + clamp(wrap(T.watch - DOWN), -1.6, 1.6) * (scramble ? 1 : 0.6);
  else if (corner && R.has && R.gap > 0.3) sq = DOWN + clamp(wrap(R.toMan - DOWN), -0.6, 0.6) * (press ? 0.5 : 0.4) + clamp(wrap(T.watch - DOWN), -1.2, 1.2) * (press ? 0 : 0.12);
  else if (!corner) sq = DOWN + clamp(wrap(T.watch - DOWN), -1.3, 1.3) * (away > 1.5 ? 0.3 : 0.45);
  if (fresh) R.square = sq; else R.square += clamp(wrap(sq - R.square), -3 * dt, 3 * dt);
  K.square = R.square;

  // ---- What his hips are asked.
  K.on = true; K.ask = ask; K.hold = K.go = false; K.bail = 0; K.calm = 0; R.doubt = false;
  K.back = told ? 6.4 : 7.6; K.side = told ? 6.6 : 6.6;
  K.quick = press || ketch ? 1.05 : 0.9;
  K.slide = R.kind === 2 ? 1 : R.kind === 1 ? 0.8 : 0.4;
  if (air) { K.back = 4.5; K.side = 4; }

  const isOpen = !fresh && S.tech && S.opened;
  if (isOpen && (back > 0.5 || S.from !== 0)) R.opened = true;

  // Which way to open: toward his man, else inside.
  if (R.has && Math.abs(R.lat) > 0.3 && R.far < 10) K.open = R.lat > 0 ? 1 : -1;
  else if (Math.abs(I.vx) > 0.8) K.open = I.vx > 0 ? 1 : -1;
  else K.open = R.inside;

  const opened = told && openedAt(p, t);
  if (opened && fresh) R.opened = true;
  // Where his speed is heading, and the cushion a moment on.
  const soon = v > 0.4 ? v + clamp(R.kin.accel, -3, 5) * 0.2 : v;
  const threat = R.has && R.mvy > 3 && Math.abs(R.lat) < 4;
  const cushion = R.gap - Math.max(0, R.closing) * 0.2;

  if (bail && !air && !scramble) {
    if (!R.done) {
      if (told === "bail") {
        // Side-on until he commits to a run. A bail opens at the snap, so an
        // opening logged then is the bail itself and a later one the commit.
        const late = opened && p.cover.openT > 0.4;
        if (late || (ask === ASK.run && (v > 7.3 || (R.has && R.gap < 1 && v > 5) || R.gait === "side")) || (ask === ASK.pedal && since > 0.6)) R.done = true;
        if (ask === ASK.shuffle) R.gait = "side";
      } else if (told) {
        if (v > 7.6 || (since > 1.3 && R.has && R.gap < 1.2 && v > 5) || (since > 0.8 && (ask === ASK.pedal || ask === ASK.shuffle) && v < 4.5 && t - R.askedT > 0.1)) R.done = true;
      } else if ((flipped && v > 7.4) || v > 7.8 || (R.has && R.gap < 0.3 && since > 0.8 && v > 6)) R.done = true;
      if ((since > 1 && back < 1.5) || since > 2.4) R.done = true;
    }
    if (!R.done && (back > 0.8 || (isOpen && back > 0) || (told === "bail" && v < 1 && !isOpen))) { K.bail = 1; K.ask = ASK.none; }
  }
  if (K.bail) {
    // Hips open toward the middle of the field.
    const d = v > 0.6 ? dir : UP;
    K.inside = Math.sign(wrap((R.inside > 0 ? 0 : Math.PI) - d)) || 1;
    K.angle = 1.2 - 0.35 * smooth(3.5, 7, v);
    K.open = -K.inside;
    if (v <= 0.6) { K.bail = 0; K.square = DOWN + R.inside * 0.9; }
  } else if (logged) {
    // The log is followed as it stands while it reads sensibly. Where it
    // has him run at the snap, flickers, or turns him with room to spare,
    // his legs decide.
    const offMan = off && R.kind !== 2;
    if (opened && !R.judged) {
      R.judged = true;
      R.early = offMan && !fresh && p.cover.openT < 1.3 && R.has && R.gap > 4.5 && R.mvy > 2.5;
    }
    if (R.early && (isOpen || t - p.cover.openT > 0.6)) R.early = false;
    const doubt = R.rash || R.fickle > 1 || R.early || (press && told !== "press");
    R.doubt = doubt;
    K.calm = doubt ? 1 : 0;
    // A run logged before he has opened at all is only ground given up
    // or taken forward.
    const unopened = ask === ASK.run && R.marks && !opened;
    if (!ask) {
      // Nothing logged yet: he waits. A log with no gaits at all goes by openT.
      const L = p.cover.gaits;
      if (opened) { K.go = true; K.ask = ASK.run; }
      else if (Array.isArray(L)) K.ask = ASK.still;
    } else if (unopened && !isOpen) {
      if (soon < 3.6) K.hold = true;
      if (corner && (press || ketch) && R.has && R.mvy > 3 && Math.abs(R.lat) < 2.5 && cushion < (doubt ? 1.5 : 0.4) && since > 0.5) { K.hold = false; K.go = true; }
    } else if (ask === ASK.run && !isOpen) {
      if (!doubt) {
        // Told to run, he turns as he sets off.
        if (soon < 1.3 && !(threat && cushion < 2.5 && v > 0.7)) K.hold = true;
      } else if (press || ketch) {
        if (R.has && cushion > (press ? 1.2 : 2) && soon < 3.4 && Math.abs(R.lat) < 3) K.hold = true;
        else if (R.has && R.kind !== 2 && cushion < 1.5 && R.mvy > 3 && Math.abs(R.lat) < 2.5) K.go = true;
        else if (soon < 1.6) K.hold = true;
      } else if (offMan) {
        if (R.has && cushion > 4.1 && soon < 5) K.hold = true;
        else if (soon < 3.2 && !(threat && cushion < 3)) K.hold = true;
      } else {
        // A drop told to run at once keeps pedaling or sliding while legs can.
        let lim = back > Math.abs(I.vx) * 0.8 ? (R.kind === 2 ? 4.8 : 5.4) : 5.3;
        // Having run once already, or come upon well into a run, he runs sooner.
        if (R.opened) lim = fresh ? (t - R.askedT > 0.9 ? 3.6 : lim - 0.6) : Math.min(lim, 4);
        if (soon < lim && !(threat && R.kind !== 2 && cushion < 3.2 && soon > 2.5)) K.hold = true;
      }
    } else if ((press || ketch) && R.kind !== 2 && !isOpen && !R.opened && R.has && R.mvy > 3.5 && cushion < (doubt ? 0.8 : 0.1) && Math.abs(R.lat) < 2.5 && since > 0.5) K.go = true;
    if (isOpen && doubt) {
      // A doubtful log's latest change waits its turn, and he squares up
      // again only once he has come down to a speed legs pedal at.
      if ((ask === ASK.pedal || ask === ASK.shuffle) && (t - R.askedT < 0.25 || v > 3 || R.kin.accel > 1.5)) K.ask = ASK.run;
    }
  } else if (!air && !scramble && !bail) {
    if ((press || ketch) && !R.opened && R.has && R.far < 7) {
      // Patient: square until his man is on him or he has to run.
      const near = press ? 0.4 : 1.8, most = press ? 3.3 : 3.2;
      if (R.gap > near && v < most && Math.abs(R.lat) < 3) K.hold = true;
      else if (press && R.gap < 0.8 && back > 1.2) K.go = true;
    }
  }
  if (fresh && !told && !K.bail && v > 1.5 && away > 1.6 && Math.abs(wrap(T.watch - dir)) < 1) R.opened = true;

  // ---- Driving forward out of a plant or on the ball.
  const push = smooth(1.5, 6, R.kin.accel);
  const fwd = v > 0.5 ? smooth(0.3, 0.8, Math.cos(dir - R.square)) : 0;
  // Creeping up to meet his man is no drive.
  const want = Math.max(push * fwd * smooth(1.2, 3, v), air && v > 1.5 ? 0.5 + 0.5 * push : 0) * (1 - smooth(6.5, 9, v));
  R.drive = fresh ? want : R.drive + (want - R.drive) * (1 - Math.exp(-dt / (want > R.drive ? 0.06 : 0.35)));

  // ---- Hands ready to strike in press, and the patience of a catch.
  const jam = (press || (ketch && R.kind === 0)) && !air && R.has && R.mdepth < (press ? 6 : 9) ? (1 - smooth(1.6, 2.8, R.far)) * (press ? 1 : 0.6) * (R.opened && isOpen ? 1 - smooth(0.3, 0.7, S.openT) : 1) : 0;
  R.jam = fresh ? jam : R.jam + (jam - R.jam) * (1 - Math.exp(-dt / 0.08));
  const wait = ketch && !isOpen && R.has ? 1 - smooth(2, 5, R.gap) : 0;
  R.wait = fresh ? wait : R.wait + (wait - R.wait) * (1 - Math.exp(-dt / 0.12));
  R.fresh = false;
  return R;
}
