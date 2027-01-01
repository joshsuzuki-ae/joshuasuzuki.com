// What a defender in coverage is doing, read from the simulation's own
// record (d.cover) where there is one and otherwise from where he lined
// up and how he and the receiver in front of him move. Everything is
// judged at the moment drawn, so a replay reads the same as live play.
import { clamp, wrap, smooth } from "../../locomotion/math.js";
import { ASK, createTech } from "../../locomotion/steer.js";
import { coverGait, shiftOf, createKin, trackKin, replayed } from "../../sim-read.js";

const DOWN = -Math.PI / 2, UP = Math.PI / 2;
export const TECHS = ["press", "off", "catch", "bail", "zone"];
const ASKS = { pedal: ASK.pedal, backpedal: ASK.pedal, back: ASK.pedal, shuffle: ASK.shuffle, slide: ASK.shuffle, bail: ASK.shuffle, cross: ASK.shuffle, crossover: ASK.shuffle, run: ASK.run, turn: ASK.run, drive: ASK.run, sprint: ASK.run, still: ASK.still, hold: ASK.still, wait: ASK.still };

export function createRead() {
  return {
    K: createTech(), kin: createKin(), fresh: true,
    tech: "", told: false, kind: 0, // kind 0 corner, 1 safety, 2 linebacker
    sx: 0, sy: 0, depth: 0, inside: 1, opened: false, done: false, moved: -1, still: 0, square: DOWN,
    man: "", has: false, gap: 9, lat: 0, far: 99, toMan: DOWN, mvy: 0, mvx: 0, mdepth: 0, closing: 0,
    toQb: DOWN, hasQb: false, since: 0, deep: 0, gait: "", drive: 0, jam: 0, wait: 0, watch: DOWN,
  };
}
export function resetRead(R) {
  R.fresh = true; R.tech = ""; R.told = false; R.opened = R.done = false; R.moved = -1; R.still = 0; R.man = ""; R.has = false;
  R.gait = ""; R.drive = R.jam = R.wait = 0; R.kin.seen = false;
  const K = R.K; K.on = false; K.ask = 0; K.hold = K.go = false; K.bail = 0; K.open = 0;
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
// The gait d.cover logs for `t`, as an ASK.
export function askOf(d, t) {
  const c = d && d.cover;
  if (!c || !Array.isArray(c.gaits)) return ASK.none;
  for (let i = 0; i < c.gaits.length; i++) if (!c.gaits[i] || typeof c.gaits[i] !== "object") return ASK.none;
  return ASKS[coverGait(d, t)] || ASK.none;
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

// R: createRead(). m: the man. T: inp.steer. men, qb: driver items.
export function readCover(R, m, F, T, men, qb, dt) {
  const I = m.intent, p = m.it.p, s = F.play, K = R.K, S = m.anim.steer, t = s.t || 0;
  const fresh = R.fresh, air = s.phase === "air";
  const since = (R.since = t - shiftOf(s));
  const v = I.speed, dir = Math.atan2(I.vy, I.vx);
  trackKin(R.kin, p, s, I.vx, I.vy, dt, fresh, F.ctx);
  const told = techOf(p);
  if (fresh) {
    spot(R, p, s, I);
    R.kind = p.pos === "LB" ? 2 : p.pos === "S" ? 1 : 0;
    R.tech = told || guessTech(p.pos, R.depth);
    R.square = DOWN;
  }
  R.told = !!told;
  if (told) R.tech = told;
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
  const back = I.vy, ask = told ? askOf(p, t) : ASK.none;
  const flipAt = p.hipFlipAt, flipped = typeof flipAt === "number" && Number.isFinite(flipAt) && t >= flipAt;
  const away = Math.abs(wrap(T.watch - DOWN));

  // ---- Without a record, what he does next tells the technique.
  if (!told) {
    if (R.tech === "press" && !R.opened) {
      // Gone backward at once from the line: a bail.
      const early = fresh ? since > 0.3 && since < 1.6 && I.y - R.sy > 4 * since - 0.6 && back > 3 : since < 0.45 && back > 1.3 && back > Math.abs(I.vx) * 0.8;
      if (early && R.kind !== 2) R.tech = "bail";
    } else if (R.tech === "off" && !R.opened && R.moved < 0 && since > 0.4 && R.depth < 7 && R.has && R.mvy > 2) R.tech = "catch";
  }
  const tech = R.tech, press = tech === "press", ketch = tech === "catch", bail = tech === "bail", off = tech === "off";
  const corner = press || ketch || off;

  // ---- Square: to the line, a little toward his man or the quarterback.
  let sq = DOWN;
  const scramble = s.free && s.scramble && (!replayed(s, F.ctx) || t >= (s.scramble.t0 || 0));
  if (scramble || air) sq = DOWN + clamp(wrap(T.watch - DOWN), -1.6, 1.6) * (scramble ? 1 : 0.6);
  else if (corner && R.has && R.gap > 0.3) sq = DOWN + clamp(wrap(R.toMan - DOWN), -0.6, 0.6) * (press ? 0.5 : 0.4) + clamp(wrap(T.watch - DOWN), -1.2, 1.2) * (press ? 0 : 0.12);
  else if (!corner) sq = DOWN + clamp(wrap(T.watch - DOWN), -1.3, 1.3) * (away > 1.5 ? 0.3 : 0.45);
  if (fresh) R.square = sq; else R.square += clamp(wrap(sq - R.square), -3 * dt, 3 * dt);
  K.square = R.square;

  // ---- What his hips are asked.
  K.on = true; K.ask = ask; K.hold = K.go = false; K.bail = 0;
  K.back = told ? 8 : 7.6; K.side = told ? 7.2 : 6.6;
  K.quick = press || ketch ? 1.1 : 0.95;
  K.slide = R.kind === 2 ? 1 : R.kind === 1 ? 0.8 : 0.4;
  if (air) { K.back = 4.5; K.side = 4; }

  const isOpen = !fresh && S.tech && S.opened;
  if (isOpen && back > 0.5) R.opened = true;

  // Which way to open: toward his man, else inside.
  K.open = 0;
  if (R.has && Math.abs(R.lat) > 0.3 && R.far < 10) K.open = R.lat > 0 ? 1 : -1;
  else if (Math.abs(I.vx) > 0.8) K.open = I.vx > 0 ? 1 : -1;
  else K.open = R.inside;

  if (told) {
    const opened = openedAt(p, t);
    if (opened) R.opened = true;
    if (bail) {
      // Side-on until he commits to a run. A bail opens at the snap, so an
      // opening logged then is the bail itself and a later one the commit.
      const late = opened && p.cover.openT > 0.4;
      const commit = late || (ask === ASK.run && (v > 7.3 || (R.has && R.gap < 1 && v > 5) || R.gait === "side")) || (ask === ASK.pedal && since > 0.6) || air || (since > 1 && v > 2 && back < 0.5);
      if (commit) R.done = true;
      if (ask === ASK.shuffle) R.gait = "side";
      if (!R.done && (back > 0.8 || (isOpen && back > 0) || (v < 1 && !isOpen))) K.bail = 1;
      if (K.bail) K.ask = ASK.none;
    } else if (opened && !ask) K.go = true;
    else if (!opened && !ask && corner && !R.opened && v < 5) K.hold = true;
  } else if (!air && !scramble) {
    if (bail) {
      if (!R.done && ((flipped && v > 7.4) || v > 7.8 || (R.has && R.gap < 0.3 && since > 0.8 && v > 6) || (since > 1 && back < 1.5) || since > 2.4)) R.done = true;
      if (!R.done && back > 0.8) K.bail = 1;
    } else if ((press || ketch) && !R.opened && R.has && R.far < 7) {
      // Patient: square until his man is on him or he has to run.
      const near = press ? -0.3 : 1.8, most = press ? 3.3 : 3.2;
      if (R.gap > near && v < most && Math.abs(R.lat) < 3) K.hold = true;
      else if (press && R.gap < 0.6 && back > 1.2) K.go = true;
    }
  }
  if (K.bail) {
    // Hips open toward the middle of the field.
    const d = v > 0.6 ? dir : UP;
    K.inside = Math.sign(wrap((R.inside > 0 ? 0 : Math.PI) - d)) || 1;
    K.angle = 1.2 - 0.3 * smooth(4, 7.5, v);
    K.open = -K.inside;
    if (v <= 0.6) { K.bail = 0; K.square = DOWN + R.inside * 0.9; }
  }
  if (fresh && !told && !K.bail && v > 1.5 && away > 1.6 && Math.abs(wrap(T.watch - dir)) < 1) R.opened = true;

  // ---- Driving forward out of a plant or on the ball.
  const push = smooth(1.5, 6, R.kin.accel);
  const fwd = v > 0.5 ? smooth(0.3, 0.8, Math.cos(dir - R.square)) : 0;
  const want = Math.max(push * fwd, air && v > 1.5 ? 0.5 + 0.5 * push : 0) * (1 - smooth(6.5, 9, v));
  R.drive = fresh ? want : R.drive + (want - R.drive) * (1 - Math.exp(-dt / (want > R.drive ? 0.06 : 0.35)));

  // ---- Hands ready to strike in press, and the patience of a catch.
  const jam = press && !air && R.has && R.mdepth < 6 ? (1 - smooth(1.6, 2.8, R.far)) * (R.opened && isOpen ? 1 - smooth(0.3, 0.7, S.openT) : 1) : 0;
  R.jam = fresh ? jam : R.jam + (jam - R.jam) * (1 - Math.exp(-dt / 0.08));
  const wait = ketch && !isOpen && R.has ? 1 - smooth(2, 5, R.gap) : 0;
  R.wait = fresh ? wait : R.wait + (wait - R.wait) * (1 - Math.exp(-dt / 0.12));
  R.fresh = false;
  return R;
}
