// Seen from the quarterback's eyes on an under-center play fake, a back
// the simulation runs through him goes round instead. He bends out to one
// side well before they meet and drifts back onto his line once past. He
// turns a little into the bend while his legs keep the stride of his own
// path (see carry()), so that it never reads as a cut. The bend is laid
// out over the ground about the camera, so a cut into the middle of a
// tape finds him where he belongs.
// It moves the same backs, and no further, than clearNearLens() does for
// the standard renderer (qb/fp/js/view.js). Handoffs and plain dropbacks
// stay true to the simulation, a back the ball is thrown to is back on
// his line when it arrives, and a blocker is never drawn far off a rusher.
import { aheadX, aheadY } from "../../js/gameday/motion.js";
import { snapDuration, SNAP_TIME } from "../../js/gameday/ball.js";
import { spareSide } from "../../js/gameday/laid-lane.js";
import { clamp, smooth, wrap, damp } from "./locomotion/math.js";
import { withTurnRoom, laidSide, leftFake } from "../camera/turn-room.js";
import { withMeshRoom } from "./mesh/room.js";

// Yards between the camera and his middle as he passes, and the furthest
// he is moved.
export const PASS = { free: 1.42, block: 0.8 };
export const MOST = { free: 0.85, block: 0.78 };
const BESIDE = 0.45; // either side of the camera that is kept whole
const AHEAD = 3.6, PAST = { free: 2.2, block: 1.6 }; // where the bend starts and where it ends
const OUT = 4.5, HOME = 2.2, BACK = 4.5, SOON = 6, HURRY = 6; // yards a second out, back, back for a blocker, back off a rusher, and back in a hurry
const GRIP = 30, EASY = 11; // yards a second each second, out or hurried and drifting back
const WIDEN = 0.32; // most a blocker's gap to a rusher may grow
const NEAR = 1.8; // rushers this close count for any blocker
const TURN = 0.5, TURN_MOST = 0.2; // share of the bend he turns into, and the most radians
const BUSY = new Set(["carry", "catch", "down", "mesh", "ride", "flip"]);

const faking = (s) => {
  const d = s.drop;
  return !!d && d.fake > 0 && !(d.mesh || d.run || d.rpo || d.option || d.shovel) && snapDuration(s) <= SNAP_TIME.center;
};

// Whether this player may go round.
export function mayBend(s, p) {
  if (p.side !== "O" || (p.pos !== "RB" && p.pos !== "FB") || p.jetSnap || (s.motion && s.motion.id === p.id)) return false;
  return p.routeKey !== "mesh" && p.routeKey !== "shovel";
}

// How far aside to move a man `l` toward his side and `a` upfield of the camera.
export function bendAt(l, a, room, most, past = PAST.free) {
  if (l >= room) return 0;
  const near = 1 - smooth(BESIDE, a < 0 ? AHEAD : past, Math.abs(a));
  if (near <= 0) return 0;
  // Well over on the other side he stays there.
  const mine = 1 - smooth(0.5 * room, 1.2 * room, -l);
  return Math.min(most, room - l) * near * mine;
}

// The furthest he may move toward `nx` before his gap to a man at (x, y)
// from him grows by `more`.
export function reach(x, y, nx, more) {
  const d = Math.hypot(x, y) + more, u = -x * nx;
  return -u + Math.sqrt(Math.max(0, d * d - y * y));
}

// A rusher who came at the snap. One who joins later has no `freeAt`.
const early = (d) => d.side === "D" && !!d.rush && d.rush.freeAt !== undefined;

// The side he takes, read off what the play fixed at the snap.
export function sideFor(s, p, list) {
  const laid = laidSide(s, p);
  if (laid) return laid;
  const spare = s.qbStart ? spareSide(s, p) : 0;
  if (spare) return spare;
  const from = s.qbStart || s.qb, to = s.dropTarget || from, home = p.home || p, route = p.route || {};
  const mid = s.bootSide ? from.x : to.x;
  let aim = Math.abs(home.x - mid) > 0.5 ? home.x - mid : 0;
  if (!aim && p.block) {
    // Toward the man he picks up, or else the blitz, if those men are drawn.
    let blitz = 0, chase = 0;
    for (const { p: d } of list) {
      if (!early(d)) continue;
      if (d.id === p.block.rusherId) { aim = d.rush.side || 0; break; }
      if (d.pos !== "DL" && d.pos !== "EDGE") blitz += d.rush.side || 0;
      if (d.rush.chaseFake) chase = d.rush.side || 0;
    }
    // On a boot he slips behind the quarterback, unless the fake still
    // holds when they meet and a spare back goes after the end who bit.
    const meets = 0.45 + Math.max(0, from.y - 1 - home.y) / 8;
    if (!aim && s.bootSide) aim = chase && s.drop.fake > meets - 0.2 ? chase : -s.bootSide;
    aim = aim || blitz;
  }
  if (!aim) for (const w of route.pts || []) if (!w.window && Math.abs(w.x - home.x) > 0.2) { aim = w.x - home.x; break; }
  if (!aim && s.bootSide) aim = -s.bootSide;
  return Math.sign(aim || route.side || p.alignSide || 1);
}

function follow(L, to, most, grip, dt) {
  const n = Math.max(1, Math.ceil(dt * 120 - 1e-6)), h = dt / n;
  for (let i = 0; i < n; i++) {
    const d = to - L.off, w = Math.sign(d) * Math.min(most, Math.sqrt(2 * grip * 0.8 * Math.abs(d)), Math.abs(d) * grip * 0.5);
    const m = grip * (d * L.v < 0 || Math.abs(w) < Math.abs(L.v) ? 1.6 : 1) * h;
    L.v += clamp(w - L.v, -m, m);
    L.off += L.v * h;
    if (L.off <= 0) { L.off = 0; L.v = Math.max(0, L.v); }
  }
}

// How far to take off where locomotion has a player so that it runs his
// own path. `C` is kept for him from one start of his locomotion to the
// next; `lane` is it.lane, how far he was moved, or undefined.
export function carry(C, lane, fresh) {
  if (fresh) C[0] = C[1] = 0;
  else if (lane) { C[0] += lane[0] - C[2]; C[1] += lane[1] - C[3]; }
  // Gone all at once, it was handed on to whatever moves him after the whistle.
  C[2] = lane ? lane[0] : 0; C[3] = lane ? lane[1] : 0;
  return C;
}
export const createCarry = () => [0, 0, 0, 0];

// How far a blocker may be drawn off his line: `soft` looks a moment
// ahead so that he comes back in time, `hard` holds now.
const lim = { soft: 0, hard: 0 };
function holdTo(list, it, nx, vx, vy, k, late) {
  lim.soft = lim.hard = 9;
  const own = it.p.block.rusherId, more = WIDEN * k, near = NEAR * k;
  for (const o of list) {
    const d = o.p;
    if (d.side !== "D" || !d.rush) continue;
    const x = o.x - it.x, y = o.y - it.y, mine = d.id === own && (early(d) || !late);
    if (!mine && (Math.abs(x) > 8 || Math.abs(y) > 8)) continue;
    const far = Math.hypot(x, y);
    if (mine || far < near) lim.hard = Math.min(lim.hard, reach(x, y, nx, more));
    // Others begin to count a little before they are near.
    const rx = (d.vx || 0) - vx, ry = (d.vy || 0) - vy, rr = rx * rx + ry * ry;
    const h = rr > 1e-3 ? clamp(-(x * rx + y * ry) / rr, 0, 0.06) : 0;
    const ax = x + rx * h, ay = y + ry * h, spare = mine ? 0 : Math.max(0, Math.hypot(ax, ay) - near) * 2;
    if (spare < 1) lim.soft = Math.min(lim.soft, reach(ax, ay, nx, more * 0.9) + spare);
  }
  return lim;
}

// One for each picture. update() moves backs in `list` before they are
// spaced and posed; get(id) is how far one was moved.
// On a fake he turns his head for, backs keep a little further off (turn-room.js).
// Handoffs, options and screens out of the gun get room of their own (mesh/room.js).
export const createLanes = () => withMeshRoom(withTurnRoom(plainLanes(), (s) => snapDuration(s) <= SNAP_TIME.center));
function plainLanes() {
  const lanes = new Map(), off = [0, 0];
  let of = null, fresh = true, tick = 0;
  const reset = () => { lanes.clear(); off[0] = off[1] = 0; fresh = true; };
  return {
    reset,
    // What it carries from frame to frame, for tape-kept-lanes.js to keep.
    carried: () => ({ lanes, off, tick: () => tick, take(offense) { lanes.clear(); of = offense; fresh = false; return tick; } }),
    get(id) { const L = lanes.get(id); return L && L.off > 0 ? [L.nx * L.off, 0] : null; },
    // lens: the camera, or null. dt: seconds of play.
    update(list, s, { eyes, lens = null, scale = 1, dt = 0, lead = 0, cut = false, pass = null, room = null }) {
      const q = s.qb;
      if (!q || eyes !== q.id || s.phase === "presnap" || !faking(s)) { if (of || lanes.size) { reset(); of = null; } return; }
      if (cut || of !== s.offense) reset();
      of = s.offense;
      const k = 1 + (scale - 1) * 0.6, t = s.t + lead, el = Math.max(0, Math.min(0.1, dt));
      const qx = aheadX(q, lead), qy = aheadY(q, lead);
      // The camera may trail him or sit ahead of his middle.
      let lx = lens ? lens.x - qx : 0, ly = lens ? lens.y - qy : 0;
      if (!(Math.hypot(lx, ly) < 2.5)) lx = ly = 0;
      const e = fresh ? 1 : damp(0.12, el);
      off[0] += (lx - off[0]) * e; off[1] += (ly - off[1]) * e;
      const cx = qx + off[0], cy = qy + off[1];

      const b = s.ball || {}, ti = s.throwInfo, thrown = !!ti && !!ti.targetId && b.T > 0 && s.phase !== "live";
      const runs = !!s.qbRunner || (!!s.scramble && t >= (s.scramble.t0 || 0));
      const steer = s.steered && t >= s.steered.since ? smooth(0, 0.4, t - s.steered.since) : 0;
      // The crossing that matters is the one in the drop.
      const until = (s.drop.setTime || 1.5) + 0.4;
      let on = smooth(0, 0.25, t) * (1 - smooth(until, until + 0.6, t));
      if (runs || s.phase === "yac" || s.phase === "dead") on = 0;

      tick++;
      for (const it of list) {
        const p = it.p;
        if (p.id === q.id || it.fixed || !mayBend(s, p)) continue;
        let L = lanes.get(p.id);
        const dx = it.x - cx, a = (it.y - cy) / k;
        if (!L) {
          if (on <= 0 || Math.abs(dx) > 8 || Math.abs(a) > 8) continue;
          lanes.set(p.id, (L = { nx: sideFor(s, p, list), off: 0, v: 0, turn: 0, took: false, tick }));
        }
        // Back in view after being hidden: start over.
        if (L.tick < tick - 1) { L.off = L.v = L.turn = 0; L.took = false; }
        L.tick = tick;
        const pose = it.pose || {}, blocks = !!p.block, kind = blocks ? "block" : "free";
        const busy = s.carrier === p.id || BUSY.has(pose.kind) || !!pose.engaged || (blocks && !s.tape && !!p.block.engaged) || !!(pose.handTarget && pose.handTarget.role !== "sackReach") || !!pose.beaten || !!it.v;
        const aimed = thrown && ti.targetId === p.id;
        let w = busy ? 0 : on;
        // The ball is thrown to where the simulation has him.
        if (aimed) w *= 1 - smooth(0, Math.max(0.1, Math.min(0.5, b.T * 0.6)), t - ti.t);
        const pvx = p.vx || 0, pvy = p.vy || 0, sp = Math.hypot(pvx, pvy);
        const rvx = (pvx - (q.vx || 0)) / k, rvy = (pvy - (q.vy || 0)) / k;
        let l = (dx * L.nx) / k;
        // On the path the simulation laid for the fake he keeps its side.
        // Off it, and back on his own line, he may take the other.
        const laid = s.playAction ? laidSide(s, p) : 0, past = !!laid && leftFake(s, t);
        const free = past && L.off <= 0;
        if (laid && !past) { if (L.off <= 0) { L.nx = laid; l = (dx * L.nx) / k; } }
        else if (free && a >= 0.5) { if (l < -0.5) { L.nx = -L.nx; l = -l; } }
        else if (!laid && pass && pass.id === p.id && !L.took) { L.nx = pass.nx; l = (dx * L.nx) / k; }
        else if ((!L.took || free) && a < 0.5) {
          // Until he has moved aside he may take the side he is headed for.
          // Judged by the quarterback's middle, so that eyes off to one
          // side of it do not turn him.
          const j = fresh ? ((it.x - qx) * L.nx) / k : l;
          const meet = j + (rvy > 1 && a < 0 ? rvx * L.nx * Math.min(0.6, -a / rvy) : 0);
          if ((meet < -0.3 && j < 0.1) || (j < -0.15 && meet < -0.1)) { L.nx = -L.nx; l = -l; }
        }
        // Closing fast, he starts out sooner, unless he is already headed clear.
        const closing = a < 0 ? Math.max(0, rvy) : 0;
        const clear = closing > 1 ? Math.max(0, rvx * L.nx) * Math.min(0.5, -a / closing) * smooth(2, 3.5, -a) : 0;
        let most = MOST[kind] * k;
        let want = w > 0 ? w * k * bendAt(l + clear, a < 0 ? Math.min(0, a + Math.min(2.5, closing * 0.2)) : a, PASS[kind], MOST[kind], PAST[kind]) : 0;
        const W = room && room.lay(p, L, l + clear, a, rvx, rvy, w, want, most, k, el);
        if (W) ({ want, most } = W);
        // Past the camera he only comes back.
        if (a > BESIDE && !fresh) want = Math.min(want, L.off);
        // Gone over to the other side after a laid fake, he is let go there.
        const over = past && l < -0.3;
        if (over) want = 0;
        let hard = most, press = over ? 0.6 : 0;
        if (blocks && (L.off > 0 || want > 0)) {
          holdTo(list, it, L.nx, pvx, pvy, k, !!s.tape);
          hard = Math.min(most, lim.hard);
          if (lim.soft < Math.max(want, L.off)) { press = 1; want = Math.min(want, lim.soft); }
        }
        if (fresh) { L.off = want; L.v = 0; }
        else if (el > 0) {
          const hurry = busy || aimed || runs;
          // He comes back as he runs; standing, he drifts back slowly.
          const left = aimed ? ti.t + b.T - t : 1;
          const easy = W ? W.back : blocks ? BACK : clamp(1 + 0.25 * sp, 1, HOME);
          const home = hurry ? Math.max(HURRY, Math.min(9, L.off / Math.max(0.06, left))) : easy + (SOON - easy) * press;
          if (want > L.off) follow(L, want, ((W ? W.out : OUT) - 1.5 * steer) * k, GRIP * k, el);
          else follow(L, want, home * k, (hurry ? 60 : (blocks ? 50 : EASY) + 30 * press) * k, el);
        }
        if (L.off > hard) {
          // A rusher only just given to him is eased to.
          L.off = hard >= most || fresh ? hard : Math.max(hard, L.off - 9 * k * el);
          L.v = Math.min(L.v, 0);
        }
        if (L.off < 1e-4 && want <= 0) { L.off = L.v = 0; }
        if (L.off > 0) L.took = true;
        it.x += L.nx * L.off;
        if (L.took) it.lane = [L.nx * L.off, 0];
        let turn = 0;
        if (L.v && sp > 2 && pose.kind === "run" && !busy && !aimed) {
          const way = Math.atan2(pvy, pvx), face = pose.face ?? p.facing;
          const bent = clamp(TURN * wrap(Math.atan2(pvy, pvx + L.nx * L.v) - way), -TURN_MOST, TURN_MOST);
          turn = bent * (1 - smooth(0.3, 0.7, Math.abs(wrap(way - face)))) * smooth(2, 4, sp);
        }
        L.turn = fresh ? turn : L.turn + clamp((turn - L.turn) * damp(0.1, el), -1.2 * el, 1.2 * el);
        if (Math.abs(L.turn) > 1e-3) it.bend = L.turn;
      }
      fresh = false;
    },
  };
}
