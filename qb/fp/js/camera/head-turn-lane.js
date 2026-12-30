// Backs going by the quarterback's helmet on a play fake he turns his head
// for (head-turn.js). With his back to the field he watches them come, so
// each bends out early onto the side passSide() gives him, passes well
// clear of the lens and drifts back onto his own line. This stands in for
// clearNearLens() in view.js from the first frame a turn is drawn until
// the snap is over. Snaps without a turn never come here.
import { clamp, smooth } from "./track.js";
import { fakes, passSide } from "./head-turn.js";

// Yards, and yards a second.
export const LANE = Object.freeze({
  room: 1.65, // between the lens and his middle as he passes
  gun: 1.7, // the same from the gun, where he starts beside it
  most: 2.1, // the furthest he is moved
  hold: 2.4, // and when his own path crosses to the other side
  beside: 0.7, // either side of the lens that the whole room is kept
  before: 4.6, // where the bend starts behind the lens
  after: 3.4, // and where it ends past it
  out: 6.5, // fastest out
  home: 3.2, // fastest back
  hurry: 6, // fastest back for a catch or a block
  grip: 45, // yards a second each second
  core: 1.3, // kept even while he blocks
  widen: 0.5, // most a blocker's gap to his rusher grows
  near: 1.8, // other rushers this close count too
});

const KEY = "head-turn-lane";
const span = (v, a, b) => smooth((v - a) / (b - a));
const backOf = (s) => (s.byRole && s.byRole.rb) || (s.offense || []).find((p) => p.pos === "RB") || null;

// Whether this snap's backs take these lanes. `mem` is the map
// clearNearLens() keeps; `turn` is headTurn(view).
export function laneOn(mem, s, turn) {
  if (!mem || !s || !s.qb || !s.offense) return false;
  const L = mem.get(KEY);
  if (L && L.of === s.offense && (s.t || 0) >= L.t - 0.05) return s.phase === "live" || laneKeeps(mem, s);
  if (L) mem.clear();
  if (!turn || s.phase !== "live" || !fakes(s)) return false;
  const under = s.formDef && s.formDef.qb ? s.formDef.qb === "center" : (s.qbStart || s.qb).y > s.los - 2.2;
  mem.set(KEY, { of: s.offense, t: s.t || 0, from: s.t || 0, side: turn.side ? -Math.sign(turn.side) : 0, under });
  return true;
}

// Whether lanes outlive the throw and the whistle, so that nobody jumps
// back then.
export function laneKeeps(mem, s) {
  const L = mem.get(KEY);
  return !!L && !!s && L.of === s.offense && (s.phase === "air" || s.phase === "yac" || s.phase === "dead");
}

// Whether a man is too near the camera to draw once the ball is gone.
// One held aside is judged where he is drawn, with some slack.
export function laneHides(mem, p, cam) {
  const r = mem.size ? mem.get(p.id) : null;
  if (!r || !r.lane || r.shift + r.deep.shift < 0.05) return Math.hypot(p.x - cam.x, p.y - cam.y) < 1.3;
  return Math.hypot(p.x + r.side * r.shift - cam.x, p.y + r.cross * r.deep.shift - cam.y) < LANE.core - 0.25;
}

// The side, in x, that `p` goes by on.
export function laneSide(s, p, mem) {
  const L = mem && mem.get(KEY);
  if (L && L.side && p === backOf(s)) return L.side;
  return Math.sign(passSide(s, p)) || 1;
}

// How far aside to draw a man `l` toward his side and `a` upfield.
export function laneBend(l, a, room = LANE.room, most = LANE.most) {
  if (l >= room) return 0;
  const k = 1 - span(Math.abs(a), LANE.beside, a < 0 ? LANE.before : LANE.after);
  if (k <= 0) return 0;
  return Math.min(most, room - l) * k;
}

// The least he is moved to stay `core` off the lens, round about it.
function coreBend(l, a, core = LANE.core) {
  const m = Math.abs(a);
  if (m >= core + 1.2) return 0;
  const need = m < core ? Math.sqrt(core * core - m * m) : 0;
  return Math.max(0, Math.max(need, core * 0.8 * (1 - span(m, core * 0.6, core + 1.2))) - l) * (1 - span(m, core, core + 1.2));
}

// The furthest he may move toward `nx` before the gap to a man at (x, y)
// from him grows by `more`.
function reach(x, y, nx, more) {
  const d = Math.hypot(x, y) + more, u = -x * nx;
  return Math.max(0, -u + Math.sqrt(Math.max(0, d * d - y * y)));
}

function blockRoom(s, p, px, py, nx) {
  let most = Infinity;
  const own = p.block && p.block.rusherId;
  for (const d of s.rushers || []) {
    const x = d.x - px, y = d.y - py, far = Math.hypot(x, y);
    if (d.id === own) most = Math.min(most, reach(x, y, nx, LANE.widen) + Math.max(0, far - 3) * 0.5);
    else if (far < LANE.near + 1.5) most = Math.min(most, reach(x, y, nx, LANE.widen) + Math.max(0, far - LANE.near));
  }
  return most;
}

function follow(r, to, top, grip, dt) {
  const n = Math.max(1, Math.ceil(dt * 120 - 1e-6)), h = dt / n;
  for (let i = 0; i < n; i++) {
    const d = to - r.shift;
    const w = Math.sign(d) * Math.min(top, Math.sqrt(1.6 * grip * Math.abs(d)), Math.abs(d) * 14);
    const m = grip * (w * r.v < 0 || Math.abs(w) < Math.abs(r.v) ? 1.8 : 1) * h;
    r.v += clamp(w - r.v, -m, m);
    r.shift += r.v * h;
    if (r.shift <= 0) { r.shift = 0; r.v = Math.max(0, r.v); }
  }
}

// As clearNearLens(). `pick(s, p, px, py, dx, mem)` gives the side.
export function clearLane(s, cam, mem, lead, dt, pick) {
  const L = mem.get(KEY);
  const el = clamp(dt || 0, 0, 0.1), dead = s.phase === "dead";
  // (The simulation's clock may stop at the whistle.)
  L.since = dead ? (L.since || 0) + el : 0;
  const t = (s.t || 0) + lead + L.since;
  L.t = s.t || 0;
  const q = s.qb, b = s.ball || {}, ti = s.throwInfo;
  const room = L.under ? LANE.room : LANE.gun;
  const f = s.free, mv = s.moveInput;
  const runs = !!s.qbRunner || !!s.scramble;
  const broke = runs || !!s.tucked || !!(f && (f.broke != null || Number.isFinite(f.firstBroke)));
  // Which way across the player is taking him.
  const steer = mv && mv.manual && t >= s.drop.fake - 0.05 && !(s.drop.boot && mv.x * s.bootSide > 0 && mv.y >= -0.2) ? mv.x || 0 : 0;
  const until = Math.max(s.drop.setTime || 1.5, s.drop.fake + 1) + 0.4;
  const on = span(t, L.from, L.from + (L.under ? 0.3 : 0.12)) * (1 - span(t, until, until + 0.6));
  const stays = dead ? 1 : on;
  let shifts = null;
  for (const p of s.offense) {
    if (p === q || (p.pos !== "RB" && p.pos !== "FB")) continue;
    if ((s.motion && p.id === s.motion.id) || p.jetSnap) continue;
    const px = p.x + (p.vx || 0) * lead, py = p.y + (p.vy || 0) * lead;
    const dx = px - cam.x, a = py - cam.y;
    let r = mem.get(p.id);
    if (!r || !r.lane) {
      const side = pick(s, p, px, py, dx, mem);
      // (One the plain rule had already moved the other way comes round.)
      const kept = r && r.side === side;
      r = { lane: true, side, shift: kept ? r.shift : 0, v: 0, took: !!kept, past: false, cross: 0, deep: { shift: 0, v: 0 }, owed: r && !kept ? -r.shift : 0, fixed: !!L.side && p === backOf(s) };
      mem.set(p.id, r);
    }
    const rvx = (p.vx || 0) - (q.vx || 0), rvy = (p.vy || 0) - (q.vy || 0);
    let l = dx * r.side;
    if (!r.took && !r.fixed) {
      // The back the turn names keeps his side. Another, plainly headed
      // across the other way, changes sides.
      const meet = l + (rvy > 1 && a < 0 ? rvx * r.side * Math.min(0.5, -a / rvy) : 0);
      if (l < -0.6 || (meet < -0.9 && l < -0.1)) { r.side = -r.side; l = -l; }
    }
    if (a > LANE.beside) r.past = true;
    const closing = a < 0 ? Math.max(0, rvy) : 0;
    const ahead = a < 0 ? Math.min(0, a + Math.min(2, closing * 0.15)) : a;
    // Where he is headed across, a moment on.
    const soon = l + Math.min(0, rvx * r.side) * 0.2;
    // Well clear on the other side, there is nothing to pull him across for.
    const far = 1 - span(-l, 1.6, 2.8);
    const core = Math.min(LANE.hold, coreBend(soon, a)) * stays * far;
    let want = Math.max(core, laneBend(l, ahead, room) * on * far);
    const engaged = !!(p.block && p.block.engaged);
    const aimed = s.phase === "air" && !!ti && ti.targetId === p.id;
    let hurry = false;
    if (p.id === s.carrier || p.down > 0) { want = 0; hurry = true; }
    else if (aimed) {
      const over = Math.max(0.1, Math.min(0.6, (b.T || 0.5) * 0.8));
      want *= 1 - span(t - ti.t, 0, over);
      hurry = true;
    } else {
      if (p.block || p.status === "blocking") {
        // A blocker stays by his man, but never on the lens.
        const lim = engaged ? 0 : want > 0 || r.shift > 0 ? blockRoom(s, p, px, py, r.side) : Infinity;
        if (lim < want) { want = Math.max(core, lim); hurry = !engaged && r.shift > want + 0.3; }
      }
      // Once past, or once the quarterback runs, he only comes back.
      if (r.past || runs) want = Math.max(core, Math.min(want, r.shift));
    }
    // Run at by the quarterback, he gives way and goes round.
    if (!dead && !r.cross && r.took && !aimed && l < 0.4 && Math.abs(a) < 3.2 && (steer * r.side > 0.3 || (broke && rvx * r.side < -2 && soon < -0.3))) {
      r.cross = a + rvy * 0.15 < 0 ? -1 : 1;
      r.gives = true;
    }
    // Pulled well across to the other side, he goes round in front or
    // behind rather than through the lens.
    if (!dead && !r.cross && r.took && l < -0.6 && Math.abs(a) < LANE.core + 0.6 && !aimed) r.cross = a < 0.4 ? -1 : 1;
    if (r.gives) {
      const clear = span(a * r.cross + r.deep.shift, LANE.core - 0.2, LANE.core + 0.15);
      const gone = aimed || p.id === s.carrier || p.down > 0;
      want = gone ? 0 : Math.max(Math.min(want, r.shift), core) * (1 - clear);
      hurry = true;
    } else if (r.cross) {
      // (Held on his side until there is room to go round.)
      const clear = span(a * r.cross + r.deep.shift, LANE.core - 0.4, LANE.core);
      want = Math.max(want * (1 - span(-l, 0.8, 1.8) * clear), Math.min(LANE.hold, coreBend(l, a)) * stays * far * (1 - clear));
      if (clear < 0.5) hurry = false;
    }
    // After the whistle he only comes back, as far as leaves room.
    if (dead) want = Math.min(want, r.shift);
    if (el > 0) {
      if (want > r.shift) follow(r, want, LANE.out, LANE.grip, el);
      else follow(r, want, hurry ? LANE.hurry : LANE.home, hurry ? 70 : 25, el);
    }
    if (r.shift > 0.05) r.took = true;
    let deep = 0;
    if (r.gives) {
      const x0 = l + r.shift, x1 = x0 + rvx * r.side * 0.35;
      const x = x0 * x1 < 0 ? 0 : Math.min(Math.abs(x0), Math.abs(x1));
      const over = Math.max(0, LANE.core + 0.45 - (a + rvy * 0.15) * r.cross, LANE.core + 0.45 - a * r.cross);
      deep = aimed || p.id === s.carrier || p.down > 0 ? 0 : Math.min(3, over) * stays * (1 - span(x, LANE.core, LANE.core + 1.5));
      if (dead) deep = Math.min(deep, r.deep.shift);
      if (el > 0) follow(r.deep, deep, deep > r.deep.shift ? 7 : 4, deep > r.deep.shift ? 60 : LANE.grip, el);
      deep = r.deep.shift;
    } else if (r.cross) {
      const x = Math.min(Math.abs(l + r.shift), Math.abs(l));
      const round = LANE.core + 0.3;
      const over = Math.max(0, round - a * r.cross) * (1 - span(-a * r.cross, 0.6, 1.8));
      deep = aimed || p.id === s.carrier || p.down > 0 ? 0 : Math.min(LANE.most, over) * stays * (1 - span(Math.abs(x), LANE.core * 0.7, LANE.core + 1));
      if (dead) deep = Math.min(deep, r.deep.shift);
      if (el > 0) follow(r.deep, deep, deep > r.deep.shift ? LANE.out : LANE.home, LANE.grip, el);
      deep = r.deep.shift;
    }
    if (r.owed) r.owed = Math.min(0, r.owed + LANE.out * el);
    if (r.shift <= 1e-4 && deep <= 1e-4 && !r.owed) continue;
    if (!shifts) shifts = [];
    if (deep > 1e-4) {
      shifts.push([p, p.x, p.y]);
      p.y += r.cross * deep;
    } else shifts.push([p, p.x]);
    p.x += r.side * (r.shift + r.owed);
  }
  return shifts;
}
