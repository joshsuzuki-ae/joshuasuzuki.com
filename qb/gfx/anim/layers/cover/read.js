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
    // A break: the way he was going, how fast, and the drive back out of it.
    wasX: 0, wasY: 1, was: 0, wasT: 0, gather: 0, brkT: 9, brkWay: DOWN, brk: 0, ax: 0, ay: 0, pvx: 0, pvy: 0,
    // The way round he comes back, settled as he gathers, and how near the break is.
    round: 0, soon: 0, calm: 0, mtop: 0, mwho: "", seen: 0, out: NaN, aim: DOWN, aimed: false, carried: false,
    // Biting on a fake: how far he has bought it, how settled he is in his fit, and where he looks.
    bite: 0, fit: 0, toFake: DOWN, bites: false,
  };
}
export function resetRead(R) {
  R.fresh = true; R.tech = ""; R.told = false; R.opened = R.done = false; R.moved = -1; R.man = ""; R.has = false;
  R.asked = 0; R.coming = false; R.was = R.gather = R.brk = R.round = R.soon = R.mtop = 0; R.mwho = ""; R.out = NaN; R.carried = R.bites = false; R.bite = R.fit = 0; R.brkT = 9; R.retreat = 0; R.drive = R.jam = R.wait = 0; R.kin.seen = false;
  const K = R.K; K.on = false; K.ask = 0; K.hold = K.go = false; K.bail = 0; K.open = 0; K.chase = false; K.toward = NaN; K.led = false; K.since = 9; K.lane = NaN; K.bailed = 9; K.round = 0; K.steady = 0;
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

// The bite d.ai plans for a linebacker on a fake, or null.
export function biteOf(d, s) {
  const b = s && s.playAction && d && d.ai && d.ai.bite;
  return b && typeof b === "object" && b.on === true && Number.isFinite(b.t0) && Number.isFinite(b.peak) && Number.isFinite(b.t1) ? b : null;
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
  // The log goes on through a scramble and through the ball's flight,
  // where breaking on it is a run.
  const faces = Number.isFinite(p.facing);
  const ask = (R.asked = told && (!scramble || (faces && Array.isArray(p.cover.gaits))) ? meant(p, t, R) : ASK.none);
  const logged = ask !== ASK.none;
  // A scrambling quarterback draws his eyes; his hips keep to the simulation's.
  if (logged && faces && s.free) T.watch = p.facing;
  const flipAt = p.hipFlipAt, flipped = typeof flipAt === "number" && Number.isFinite(flipAt) && t >= flipAt;
  const away = Math.abs(wrap(T.watch - DOWN));
  const astray = Math.abs(wrap(T.watch - dir));
  const isOpen = !fresh && S.tech && S.opened;
  const aside = logged && ask !== ASK.run && !(R.tech === "bail" && !scramble && openedAt(p, t) && !bailOver(p, t));
  // Going fast across his chest, the simulation turns him into his run
  // without logging it.
  const into = aside && faces && !scramble && !s.rpoRun && v > 4.2 && away > 0.45 && astray < 0.7 && Math.abs(wrap(dir - DOWN)) > 1;
  // Scrambles and RPOs log a shuffle or a pedal however fast he goes, so
  // past a shuffle's pace he runs.
  const fast = aside && (scramble || !!s.rpoRun) && (isOpen ? v > 3.4 : v > 5 && Math.abs(wrap(dir - R.square)) > 0.9);
  const runs = ask === ASK.run || into || fast;
  // Biting on a fake, until he has backed out of his fit or the ball is gone.
  const B = logged && !air && !scramble && !openedAt(p, t) ? biteOf(p, s) : null;
  const bites = (R.bites = !!B && t >= B.t0 && t < B.t1 + 0.35);

  // ---- Without a record, what he does first tells a bail or a catch.
  if (!told && !R.opened && R.kind !== 2) {
    if (R.tech === "press") { if (leaves(R, I, fresh)) R.tech = "bail"; }
    else if (R.tech === "off" && R.moved < 0 && since > 0.4 && R.depth < 7 && R.has && R.mvy > 2) R.tech = "catch";
  }
  const tech = R.tech, press = tech === "press", ketch = tech === "catch", bail = tech === "bail", off = tech === "off";
  const corner = (press || ketch || off) && R.kind !== 2;

  // ---- Square: to the line, a little toward his man or the quarterback.
  let sq = DOWN;
  // In a scramble he squares to the quarterback wherever that one has gone.
  if (scramble && logged && !air) sq = DOWN + clamp(wrap(((runs || away > 1.6) && R.hasQb ? R.toQb : T.watch) - DOWN), -1.6, 1.6);
  else if (scramble || air) sq = DOWN + clamp(wrap(T.watch - DOWN), -1.6, 1.6) * (scramble && !logged ? 1 : 0.6);
  else if (corner && R.has && R.gap > 0.3) sq = DOWN + clamp(wrap(R.toMan - DOWN), -0.6, 0.6) * (press ? 0.5 : 0.4) + clamp(wrap(T.watch - DOWN), -1.2, 1.2) * (press ? 0 : 0.12);
  else if (!corner) sq = DOWN + clamp(wrap(T.watch - DOWN), -1.3, 1.3) * (away > 1.5 ? 0.3 : logged ? 0.9 : 0.45);
  // Once the simulation opens his hips, square stays where it was.
  const keeps = logged && !air && !scramble;
  if (keeps && !fresh && runs && (away > 0.65 || openedAt(p, t))) sq = R.square;
  else if (keeps && !corner && away > 0.65) sq = fresh ? DOWN + clamp(wrap(T.watch - DOWN), -0.6, 0.6) * (away > 1.5 ? 0.5 : 0.9) : R.square;
  if (fresh) R.square = since < 0.3 ? DOWN : sq; else R.square += clamp(wrap(sq - R.square), -3 * dt, 3 * dt);
  K.square = R.square;

  // ---- What his hips are asked.
  K.on = true; K.ask = ask; K.hold = K.go = false; K.bail = 0; K.chase = false; K.toward = NaN;
  // The simulation's own facing reads the same however the play is shown.
  K.led = logged && faces; K.since = 9; K.lane = NaN; K.bailed = 9; K.round = 0; K.steady = 0; K.held = 1;
  if (!logged) R.coming = false;
  K.back = told ? 6.4 : 7.6; K.side = 6.6;
  // Out of a pedal the hips take a little longer than out of press.
  K.quick = press ? 1.05 : ketch ? 0.9 : bail ? 0.8 : 0.8;
  K.slide = R.kind === 2 ? 1 : R.kind === 1 ? 0.8 : 0.4;
  if (air && !logged) { K.back = 4.5; K.side = 4; }

  if (isOpen && (back > 0.5 || S.from !== 0)) R.opened = true;

  // Which way to open: toward his man, else inside.
  if (R.has && Math.abs(R.lat) > 0.3 && R.far < 10) K.open = R.lat > 0 ? 1 : -1;
  else if (Math.abs(I.vx) > 0.8) K.open = I.vx > 0 ? 1 : -1;
  else K.open = R.inside;

  const opened = told && openedAt(p, t);
  if (opened && fresh) R.opened = true;
  // Carried through the snap at a run, as when following motion across
  // the field, he runs on until he has slowed.
  if (fresh) R.carried = since < 0.25 && v > 4 && !bail;
  else if (R.carried && (v < 3 || opened || since > 1.5 || air)) R.carried = false;
  if (R.carried) { K.ask = ASK.run; K.chase = true; K.toward = dir; }
  else if (into || fast) { K.ask = ASK.run; K.chase = true; }
  else if (logged) {
    if (bail && opened && !scramble && !bailOver(p, t) && ask === ASK.shuffle) K.bail = 1;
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
        // Unless the simulation has turned him into it, as RPOs do.
        const swung = K.led && v > 2.5 && away > (s.rpoRun ? 0.6 : 0.8) && astray < (s.rpoRun ? 1.3 : 1);
        if (Math.abs(wrap(dir - R.square)) > 1.5 && v < 5.5 && !swung) K.hold = true;
        else K.chase = true;
      } else if (opened && t - p.cover.openT < 0.6) K.go = true;
      // The entry that follows openT only notes the turn begun there.
      if (!(to && Number.isFinite(to.x) && Number.isFinite(to.y))) K.since = t - (opened && R.askedT - p.cover.openT < LAG ? p.cover.openT : R.askedT);
      if (bail && opened && !scramble && t - R.askedT < 0.6 && !bailOver(p, R.askedT - 0.02)) { K.since = 9; K.bailed = t - R.askedT; }
    }
    if (bail && opened && !scramble && !K.bail && ask !== ASK.run && bailOver(p, t) && t - R.askedT < 1 && !bailOver(p, R.askedT - 0.02)) K.bailed = t - R.askedT;
    // Pulling up out of a run to come back the way the simulation looks,
    // his hips come round with the plant. Kept until he is going again.
    if (K.led) R.coming = isOpen && ask === ASK.run && v < 3 && astray > 1.2;
    else if (isOpen && ask === ASK.run && (R.coming ? v < 2.5 && (astray > 0.8 || v < 1) : v < 3.2 && astray > 1.6 && R.kin.accel < -1.5)) { R.coming = true; K.toward = T.watch; }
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
  if (K.bail) K.quick = 0.62;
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
  let want = Math.max(push * fwd * smooth(1.2, 3, v), 0.9 * broke, chase && v > 1.5 ? 0.5 + 0.5 * push : 0) * (1 - smooth(6.5, 9, v));
  // He comes downhill hard on the fake, then sinks into his fit with his
  // eyes on the mesh until he lets go of it.
  let bought = 0, fit = 0;
  if (bites) {
    const u = (t - B.t0) / Math.max(0.3, B.peak - B.t0);
    bought = smooth(B.t0, B.t0 + 0.2, t) * (1 - smooth(B.t1, B.t1 + 0.3, t));
    want = Math.max(want, 0.85 * smooth(0.8, 2.4, v) * (1 - smooth(0.45, 0.8, u)) * smooth(-0.2, 0.3, -Math.sin(dir)));
    fit = smooth(0.35, 0.6, u) * (1 - smooth(1.8, 3.4, v)) * (1 - smooth(B.t1 + 0.05, B.t1 + 0.35, t));
    const P = s.playAction, at = P.at || P.qb;
    R.toFake = at && Number.isFinite(at.x) && Number.isFinite(at.y) ? Math.atan2(at.y - I.y, at.x - I.x) : R.hasQb ? R.toQb : R.watch;
  }
  R.bite = fresh ? bought : R.bite + (bought - R.bite) * (1 - Math.exp(-dt / 0.08));
  R.fit = fresh ? fit : R.fit + (fit - R.fit) * (1 - Math.exp(-dt / 0.1));
  R.drive = fresh ? want : R.drive + (want - R.drive) * (1 - Math.exp(-dt / (want > R.drive ? 0.06 : 0.35)));

  // Whether his man has come back toward the line, or is visibly sinking to.
  R.out = NaN;
  R.seen = who ? stops(R, who.p, t, dt, fresh) : 0;
  const runner = isOpen && !air;
  // Still opening his hips out of a pedal, he is turning away, however
  // his path bends.
  const opening = runner && opened && t - p.cover.openT < 0.5;
  // A run logged with his man far off may be a turn away about to come.
  const sure = runner ? (R.has && R.far < 7 && R.gap > -0.5 && (R.seen > 0 || (R.seen === 0 && R.mvy < 2.5 && R.far < 6)) ? 1 : 0) : air || (R.has && R.far < 5.5) ? 1 : 0;
  readBreak(R, I, v, dt, fresh, (press && !R.opened) || K.bail > 0 || since < 0.6 || (scramble && !(air && logged)) || opening, air ? s.ball && s.ball.target : null, logged ? (ask === ASK.run ? sure : -1) : 0, runner);
  comeRound(R, m.anim, S, T, I, isOpen && K.bail <= 0);

  // ---- Hands ready to strike in press, and the patience of a catch.
  const jam = (press || (ketch && R.kind === 0)) && !air && R.has && R.mdepth < (press ? 6 : 9) ? (1 - smooth(press ? 1.9 : 1.6, press ? 3 : 2.8, R.far)) * (press ? 1 : 0.6) * (R.opened && isOpen ? 1 - smooth(0.3, 0.7, S.openT) : 1) : 0;
  R.jam = fresh ? jam : R.jam + (jam - R.jam) * (1 - Math.exp(-dt / 0.08));
  const wait = ketch && !isOpen && R.has ? 1 - smooth(2, 5, R.gap) : 0;
  R.wait = fresh ? wait : R.wait + (wait - R.wait) * (1 - Math.exp(-dt / 0.12));
  R.fresh = false;
  return R;
}

// What his man's route shows of a break back: 1 he is coming back or has
// begun to sink for it, -1 he is doing something else, 0 nothing is known.
// A break coverage decides counts only once he has made it.
function stops(R, q, t, dt, fresh) {
  const sp = Math.sqrt(R.mvx * R.mvx + R.mvy * R.mvy);
  if (fresh || R.mwho !== R.man) { R.mwho = R.man; R.mtop = R.mvy; }
  R.mtop = Math.max(R.mvy, R.mtop - 1.2 * dt);
  const L = q.breaks;
  if (!Array.isArray(L)) return R.mvy < 0.5 && R.mtop > 3 && R.mvy < R.mtop - 2.5 ? 1 : 0;
  for (let i = L.length - 1; i >= 0; i--) {
    const b = L[i];
    if (!b || !Number.isFinite(b.t) || (b.off != null && t >= b.off)) continue;
    const from = b.covert || !Number.isFinite(b.brakeT) ? b.t : Math.min(b.t, b.brakeT + 0.1);
    if (t < from || (b.covert && b.made === false)) continue;
    if (t - b.t > 1.6) break;
    if (b.kind === "stop") { if (Number.isFinite(b.out)) R.out = b.out; return 1; }
    if (b.kind === "square") return R.mvy < 1 ? 0 : -1;
    break;
  }
  // Sinking for a break not yet made, or sitting down.
  if (R.mtop > 3.5 && R.mvy < R.mtop - 2 && Math.abs(R.mvx) < 3.5) return 1;
  return R.mvy < 1.5 && sp < 3.5 ? 0 : -1;
}

// A break back the way he came: he gathers as he pulls up out of his
// retreat, plants, and drives out against it.
// `told`: 1 the record has him run, -1 has him do otherwise, 0 says nothing.
// `runner`: he is running away from the line with his hips open.
function readBreak(R, I, v, dt, fresh, off, to, told, runner) {
  if (fresh) { R.was = R.gather = R.brk = R.ax = R.ay = R.wasT = R.soon = R.calm = R.round = 0; R.brkT = 9; R.pvx = I.vx; R.pvy = I.vy; }
  if (dt > 1e-4) {
    const k = 1 - Math.exp(-dt / 0.06);
    R.ax += (clamp((I.vx - R.pvx) / dt, -20, 20) - R.ax) * k; R.ay += (clamp((I.vy - R.pvy) / dt, -20, 20) - R.ay) * k;
    R.pvx = I.vx; R.pvy = I.vy;
  }
  R.brkT += dt;
  const along = I.vx * R.wasX + I.vy * R.wasY, slowing = R.ax * R.wasX + R.ay * R.wasY < -1.2;
  // The fastest he went lately, remembered all through the stop.
  R.calm = slowing ? 0 : R.calm + dt;
  if (v > 1.4 && R.brkT > 0.8 && (v >= R.was || R.was < 0.5 || (along > v * 0.8 && R.wasT > 0.9 && (R.calm > 0.25 || R.wasT > 2.2)))) { R.wasX = I.vx / v; R.wasY = I.vy / v; R.was = v; R.wasT = 0; R.calm = 0; }
  else {
    R.wasT += dt;
    if (R.wasT > 1 && (R.calm > 0.3 || R.wasT > 2.2)) R.was = Math.max(0, R.was - dt * 4);
    // Curving on, the old way follows.
    if (v > 1.6 && along > v * 0.7 && along > R.was * 0.75) { const e = 1 - Math.exp(-dt / 0.15); R.wasX += (I.vx / v - R.wasX) * e; R.wasY += (I.vy / v - R.wasY) * e; const n = Math.hypot(R.wasX, R.wasY) || 1; R.wasX /= n; R.wasY /= n; }
  }
  const now = I.vx * R.wasX + I.vy * R.wasY, acc = R.ax * R.wasX + R.ay * R.wasY;
  // Only a retreat turned into a drive forward counts.
  const ready = !off && R.was > 1.5 && R.wasY > 0.55 && R.brkT > 1;
  // Where he means to go: at the ball, else back against his old way.
  let way = Math.atan2(-R.wasY, -R.wasX), aimed = false;
  if (to && Number.isFinite(to.x) && Number.isFinite(to.y)) {
    const aim = Math.atan2(to.y - I.y, to.x - I.x);
    if (Math.abs(wrap(aim - way)) < 1.3) { way = aim; aimed = true; }
  } else if (runner && told > 0 && R.has && R.gap > 1) {
    if (Number.isFinite(R.out)) {
      // At his man, a little on along the way that one comes back.
      way += clamp(wrap(Math.atan2(3 * Math.sin(R.out) - R.gap, R.lat + 3 * Math.cos(R.out)) - way), -0.8, 0.8) * 0.7;
      aimed = true;
    } else {
      way += clamp(wrap(R.toMan - way), -0.5, 0.5) * 0.6;
      // Where his slowing is carrying him says more than the way he came.
      if (acc < -2) way += clamp(wrap(Math.atan2(R.ay, R.ax) - way), -0.6, 0.6) * 0.5;
    }
  }
  R.aim = way; R.aimed = aimed;
  // The log notes a break on the ball at once, so until then he waits.
  const means = (aimed && told >= 0) || told > 0;
  const gather = ready ? smooth(1.5, 1.9, R.was) * (1 - smooth(Math.min(1.3, R.was * 0.65), Math.min(3, R.was), now)) * (means ? 1 : smooth(0.8, 2.2, -acc)) : 0;
  R.gather = fresh ? gather : R.gather + (gather - R.gather) * (1 - Math.exp(-dt / (gather > R.gather ? 0.05 : 0.12)));
  // A runner sure to come back takes his own feet a stride sooner.
  const sure = ready && means && (!runner || R.seen > 0) && now < R.was - 1;
  R.soon = sure ? (1 - smooth(2.6, 4.2, now)) * smooth(2, 3.5, -acc) : 0;
  const late = runner && !means ? now < -0.6 && acc < -2 : now < -0.3 && acc < -1 && (told >= 0 || now < -0.8);
  if (ready && (late || (now < (told > 0 ? 0.9 : 0.6) && acc < -2 && means))) {
    R.brkT = 0; R.brkWay = v > 1 && now < -0.6 ? Math.atan2(I.vy, I.vx) : way; R.was = 0; R.soon = 0;
  }
  // Slow, his path says little of where he is going. Coming round, he
  // looks a moment along it, so his hips lead his feet.
  if (R.brkT < 1 && R.round) {
    const px = I.vx + 0.15 * R.ax, py = I.vy + 0.15 * R.ay, sp = Math.hypot(px, py);
    if (sp > 0.8 && px * Math.cos(R.brkWay) + py * Math.sin(R.brkWay) > 0) R.brkWay += wrap(Math.atan2(py, px) - R.brkWay) * (1 - Math.exp(-dt / (0.06 + 0.12 * (1 - smooth(1, 2.2, sp)))));
  } else if (R.brkT < 1 && v > 0.8 && (I.vx * Math.cos(R.brkWay) + I.vy * Math.sin(R.brkWay)) > 0) R.brkWay += wrap(Math.atan2(I.vy, I.vx) - R.brkWay) * (1 - Math.exp(-dt / (0.08 + 0.2 * (1 - smooth(1, 2.5, v)))));
  R.brk = R.brkT < 1.2 ? 1 - smooth(0.5, 1.1, R.brkT) : 0;
  if (R.brk > 0) R.drive = Math.max(R.drive, 0.9 * R.brk * smooth(0, 0.12, R.brkT) * (1 - smooth(6.5, 9, v)));
}

// Coming back out of a run, he settles which way round as he gathers, so
// the outside foot can plant and the inside one drive. Out of a pedal
// his hips stay steady through the slow moment of the plant.
function comeRound(R, a, S, T, I, open) {
  const K = R.K;
  if (!open) {
    if (R.brkT > 0.6) R.round = 0;
    if (R.brkT < 0.6 || R.gather > 0.3) K.steady = 1;
    return;
  }
  const h = a.heading;
  if (R.brkT < 0.7) {
    let d = wrap(R.brkWay - h);
    if (R.brkT === 0) R.round = Math.abs(d) <= 1.3 ? 0 : sideFor(R, S, T, I, h, R.brkWay);
    if (R.round) {
      if (d * R.round < 0 && Math.abs(d) > 1.8 && R.brkT < 0.4) d += R.round * 2 * Math.PI;
      K.toward = R.brkWay; K.round = R.round;
      K.held = 1 - smooth(0.45, 0.7, R.brkT);
    }
    K.steady = 1 - smooth(0.4, 0.7, R.brkT);
    return;
  }
  if (R.gather > 0.4 || R.soon > 0.5) R.round = Math.abs(wrap(R.aim - h)) > 1.3 ? sideFor(R, S, T, I, h, R.aim) : 0;
  else if (R.gather < 0.1) R.round = 0;
}
// The way round from heading `h` to `way`. Each sign of where he will go
// leans him one way or the other, so that nearly the same moment read at
// another frame rate comes out the same.
function sideFor(R, S, T, I, h, way) {
  if (S.flip) return S.flip;
  // How far `at` lies past dead astern, positive for turning left.
  const back = h + Math.PI, lean = (at, most) => -clamp(wrap(at - back), -most, most);
  const d = wrap(way - h);
  if (Math.abs(d) < 2.4) return Math.sign(d);
  let x = lean(way, 0.8) * (R.aimed ? 1.5 : 0.6);
  // The simulation has already begun to turn.
  const to = wrap(T.watch - h);
  if (Math.abs(to) < 2.9) x += Math.sign(to) * smooth(0.2, 0.8, Math.abs(to)) * smooth(1, 4, S.watchV * Math.sign(to)) * 1.5;
  // Where his slowing carries him.
  const sp = Math.hypot(R.ax, R.ay);
  if (sp > 1.5) x += lean(Math.atan2(R.ay, R.ax), 0.5) * (R.aimed ? 0.5 : 1);
  x += clamp(to, -0.5, 0.5) * 0.5;
  if (R.has && !R.aimed) x += lean(R.toMan, 0.6) * 0.6;
  // Nothing to choose between them: inside.
  x += (Math.sign(wrap((R.inside > 0 ? 0 : Math.PI) - h)) || 1) * 0.08;
  // A choice made a moment ago holds against a hair's difference.
  x += R.round * 0.06;
  return x > 0 ? 1 : -1;
}
